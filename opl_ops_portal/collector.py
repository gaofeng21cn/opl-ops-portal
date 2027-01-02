from __future__ import annotations

import concurrent.futures
import copy
import datetime
import gzip
import hashlib
import json
import socket
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .cache import SnapshotCache
from .http_pool import BoundedHttpJsonPool
from .llm_projection import (
    normalize_llm_status_snapshot_v1,
    redact_llm_status_for_viewer,
)
from .metrics_dashboard import (
    evaluate_metrics_dashboard,
    filter_dashboard_for_viewer,
    parse_dashboard_definition,
    resolve_range_spec,
)
from .providers.alertmanager import AlertmanagerProvider, correlate_alerts
from .providers.prometheus import PrometheusProvider
from .providers.tcp_probe import probe_upstreams

_COST_STRIP_CONFIG_KEYS = (
    "infraMap",
    "infraMapPath",
    "kpiSection",
    "serviceSection",
    "publicOverview",
    "agentStatus",
    "llmStatus",
    "alerts",
    "banner",
    "upstreams",
    "views",
    "viewRedirects",
)


from .compute_projection import (
    _IPV4_PORT_RE,
    normalize_compute_snapshot_v2,
    project_compute_live_payload,
    project_cost_ledger_payload,
    redact_compute_snapshot_for_viewer,
)
from .disk_projection import (
    normalize_disk_fleet_snapshot_v1,
    redact_disk_fleet_for_viewer,
)
from .optical_projection import (
    normalize_optical_fleet_snapshot_v1,
    redact_optical_fleet_for_viewer,
)


class PortalCollector:
    """Three-axis decoupled telemetry & alert state-machine aggregator (SM-R1)."""

    def __init__(
        self,
        portal_config: Dict[str, Any],
        capabilities: Dict[str, Any],
        http_pool: Optional[BoundedHttpJsonPool] = None,
    ) -> None:
        self._config = portal_config
        self._capabilities = capabilities
        self._client_configs = self._compile_client_configs(portal_config)
        self._http_pool = http_pool or BoundedHttpJsonPool()
        self._prom = PrometheusProvider(self._http_pool)
        self._am = AlertmanagerProvider(self._http_pool)
        self._cache = SnapshotCache(
            ttl_sec=float(capabilities.get("snapshotCacheTtlSec", 2.5)),
            max_entries=16,
        )
        self._public_cache = SnapshotCache(
            ttl_sec=float(capabilities.get("publicOverviewCacheTtlSec", 30.0)),
            max_entries=4,
        )
        self._agent_cache = SnapshotCache(
            ttl_sec=float(capabilities.get("agentStatusCacheTtlSec", 30.0)),
            max_entries=4,
        )
        self._compute_cache = SnapshotCache(
            ttl_sec=float(capabilities.get("computeStatusCacheTtlSec", 15.0)),
            max_entries=12,
        )
        self._llm_status_cache = SnapshotCache(
            ttl_sec=float(capabilities.get("llmStatusCacheTtlSec", 10.0)),
            max_entries=6,
        )
        self._cost_cache = SnapshotCache(
            ttl_sec=float(capabilities.get("costLedgerCacheTtlSec", 30.0)),
            max_entries=8,
        )
        self._disk_fleet_cache = SnapshotCache(
            ttl_sec=float(capabilities.get("diskFleetCacheTtlSec", 10.0)),
            max_entries=6,
        )
        self._optical_fleet_cache = SnapshotCache(
            ttl_sec=float(capabilities.get("opticalFleetCacheTtlSec", 10.0)),
            max_entries=6,
        )
        self._metrics_cache = SnapshotCache(
            ttl_sec=float(capabilities.get("metricsDashboardCacheTtlSec", 15.0)),
            max_entries=16,
        )
        self._metric_names_cache = SnapshotCache(ttl_sec=300.0, max_entries=2)
        self._dashboard_defs = self._compile_dashboard_defs(portal_config)
        self._bundle_lock = threading.Lock()
        self._cost_bundles: Dict[bool, Tuple[Tuple[Any, ...], Dict[str, Any]]] = {}
        self._compute_bundles: Dict[bool, Tuple[Tuple[Any, ...], Dict[str, Any]]] = {}
        self._compute_live_bundles: Dict[bool, Tuple[Tuple[Any, ...], Dict[str, Any]]] = {}
        self._llm_status_bundles: Dict[bool, Tuple[Tuple[Any, ...], Dict[str, Any]]] = {}
        self._disk_fleet_bundles: Dict[bool, Tuple[Tuple[Any, ...], Dict[str, Any]]] = {}
        self._optical_fleet_bundles: Dict[bool, Tuple[Tuple[Any, ...], Dict[str, Any]]] = {}
        self._metrics_bundles: Dict[Tuple[str, str, bool], Tuple[int, Dict[str, Any]]] = {}
        self._summary_bundle: Optional[Tuple[int, Dict[str, Any]]] = None
        self._alerts_bundle: Optional[Tuple[int, Dict[str, Any]]] = None
        self._infra_telemetry_bundle: Optional[Tuple[int, Dict[str, Any]]] = None
        self._public_overview_bundle: Optional[Tuple[int, Dict[str, Any]]] = None
        self._agent_status_bundle: Optional[Tuple[int, Dict[str, Any]]] = None
        self._infra_map_bundle: Optional[Dict[str, Any]] = None

    @staticmethod
    def _compile_dashboard_defs(raw_cfg: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
        defs: Dict[str, Dict[str, Any]] = {}
        pre = raw_cfg.get("_metricsDashboards")
        if isinstance(pre, dict):
            for k, v in pre.items():
                if isinstance(v, dict) and isinstance(v.get("sections"), list):
                    defs[str(k)] = v
        for v in raw_cfg.get("views") or []:
            if not isinstance(v, dict) or v.get("kind") not in ("metrics-dashboard", "llm-status"):
                continue
            vid = str(v["id"])
            if vid in defs:
                continue
            inline_def = v.get("dashboard")
            if isinstance(inline_def, dict):
                parsed = parse_dashboard_definition(inline_def)
                if v.get("title"):
                    parsed["title"] = str(v["title"]).strip()
                if v.get("defaultRange"):
                    parsed["defaultRange"] = str(v["defaultRange"]).strip().lower()
                if v.get("refreshSec"):
                    parsed["refreshSec"] = int(v["refreshSec"])
                defs[vid] = parsed
        return defs

    @staticmethod
    def _compile_client_configs(raw_cfg: Dict[str, Any]) -> Dict[Tuple[bool, str], Dict[str, Any]]:
        out: Dict[Tuple[bool, str], Dict[str, Any]] = {}
        for is_admin in (True, False):
            full = copy.deepcopy(raw_cfg)
            full.pop("adminUsers", None)
            full.pop("_metricsDashboards", None)
            full.pop("agentStatus", None)
            if isinstance(full.get("views"), list):
                for v_obj in full["views"]:
                    if isinstance(v_obj, dict):
                        v_obj.pop("dashboardPath", None)
                        v_obj.pop("dashboard", None)
            if isinstance(full.get("providers"), dict):
                for priv_prov in ("computeStatus", "costLedger", "diskFleet", "opticalFleet", "llmStatus"):
                    p_obj = full["providers"].get(priv_prov)
                    if isinstance(p_obj, dict):
                        p_obj.pop("filePath", None)
                        p_obj.pop("url", None)
            if not is_admin:
                if isinstance(full.get("views"), list):
                    full["views"] = [v for v in full["views"] if not (isinstance(v, dict) and v.get("adminOnly"))]
                if isinstance(full.get("serviceSection"), dict) and isinstance(
                    full["serviceSection"].get("cards"), list
                ):
                    full["serviceSection"]["cards"] = [
                        c for c in full["serviceSection"]["cards"] if not (isinstance(c, dict) and c.get("adminOnly"))
                    ]
                if isinstance(full.get("switcher"), dict) and isinstance(full["switcher"].get("items"), list):
                    full["switcher"]["items"] = [
                        it for it in full["switcher"]["items"] if not (isinstance(it, dict) and it.get("adminOnly"))
                    ]
                has_public_infra_view = any(
                    isinstance(v, dict) and v.get("kind") == "infra-map"
                    for v in (full.get("views") or [])
                )
                if not has_public_infra_view:
                    full.pop("infraMap", None)
                    full.pop("infraMapPath", None)
            out[(is_admin, "full")] = full

            index_cfg = copy.deepcopy(full)
            im = index_cfg.get("infraMap")
            if isinstance(im, dict) and (im.get("racks") or im.get("switches") or im.get("nodes")):
                entity_ids: List[str] = []
                seen_ids = set()
                for group_key in ("switches", "nodes"):
                    for item in im.get(group_key) or []:
                        if not isinstance(item, dict):
                            continue
                        eid = str(item.get("id") or "").strip()
                        if eid and eid not in seen_ids:
                            seen_ids.add(eid)
                            entity_ids.append(eid)
                index_cfg.pop("infraMap", None)
                index_cfg.pop("infraMapPath", None)
                index_cfg["infraMapMeta"] = {
                    "enabled": True,
                    "entityIds": entity_ids,
                }
            out[(is_admin, "index")] = index_cfg

            slim = copy.deepcopy(full)
            for k in _COST_STRIP_CONFIG_KEYS:
                slim.pop(k, None)
            if isinstance(slim.get("computeStatus"), dict):
                slim["computeStatus"].pop("nodePartitions", None)
                slim["computeStatus"].pop("quickLaunch", None)
            out[(is_admin, "cost")] = slim
        return out

    def get_client_config(
        self,
        is_admin: bool = True,
        slim_cost: bool = False,
        slim_index: bool = False,
    ) -> Dict[str, Any]:
        mode = "cost" if slim_cost else ("index" if slim_index else "full")
        return self._client_configs[(bool(is_admin), mode)]

    @property
    def public_overview_enabled(self) -> bool:
        pub = self._config.get("publicOverview")
        return bool(self._capabilities.get("publicOverview", True) and isinstance(pub, dict) and pub)

    @property
    def agent_status_enabled(self) -> bool:
        if not self._capabilities.get("agentStatus", True):
            return False
        ag = self._config.get("agentStatus")
        pub = self._config.get("publicOverview")
        return bool((isinstance(ag, dict) and ag) or (isinstance(pub, dict) and pub))

    @property
    def infra_map_enabled(self) -> bool:
        im = self._config.get("infraMap")
        if not self._capabilities.get("infraMap", True) or not isinstance(im, dict):
            return False
        return bool(im.get("racks") or im.get("switches") or im.get("nodes"))

    @property
    def disk_fleet_enabled(self) -> bool:
        if not self._capabilities.get("diskFleet", True):
            return False
        provs = self._config.get("providers") or {}
        df_prov = provs.get("diskFleet") or {}
        return bool(
            isinstance(df_prov, dict)
            and df_prov.get("enabled")
            and (df_prov.get("url") or df_prov.get("filePath"))
        )

    @property
    def optical_fleet_enabled(self) -> bool:
        if not self._capabilities.get("opticalFleet", True):
            return False
        provs = self._config.get("providers") or {}
        of_prov = provs.get("opticalFleet") or {}
        return bool(
            isinstance(of_prov, dict)
            and of_prov.get("enabled")
            and (of_prov.get("url") or of_prov.get("filePath"))
        )

    @property
    def compute_status_enabled(self) -> bool:
        if not self._capabilities.get("computeStatus", True):
            return False
        provs = self._config.get("providers") or {}
        cs_prov = provs.get("computeStatus") or {}
        if isinstance(cs_prov, dict) and cs_prov.get("enabled") and (cs_prov.get("url") or cs_prov.get("filePath")):
            return True
        cl_prov = provs.get("costLedger") or {}
        if isinstance(cl_prov, dict) and cl_prov.get("enabled") and (cl_prov.get("url") or cl_prov.get("filePath")):
            return True
        return any(
            isinstance(v, dict) and v.get("kind") == "compute-status"
            for v in (self._config.get("views") or [])
        )

    @property
    def llm_status_provider_configured(self) -> bool:
        if not self._capabilities.get("llmStatus", True):
            return False
        provs = self._config.get("providers") or {}
        llm_prov = provs.get("llmStatus") or {}
        return bool(
            isinstance(llm_prov, dict)
            and llm_prov.get("enabled")
            and (llm_prov.get("url") or llm_prov.get("filePath"))
        )

    @property
    def llm_status_enabled(self) -> bool:
        if not self._capabilities.get("llmStatus", True):
            return False
        if self.llm_status_provider_configured:
            return True
        return any(
            isinstance(v, dict) and v.get("kind") == "llm-status"
            for v in (self._config.get("views") or [])
        )

    @property
    def portal_config(self) -> Dict[str, Any]:
        return self._config

    @property
    def capabilities(self) -> Dict[str, Any]:
        return self._capabilities

    def close(self) -> None:
        self._http_pool.close_all()

    def can_access_infra_map(self, is_admin: bool = True) -> bool:
        if not self.infra_map_enabled:
            return False
        if is_admin:
            return True
        views = self._config.get("views")
        if not isinstance(views, list):
            return True
        infra_views = [v for v in views if isinstance(v, dict) and v.get("kind") == "infra-map"]
        if not infra_views:
            return True
        return any(not v.get("adminOnly") for v in infra_views)

    def get_infra_map_bundle(self) -> Dict[str, Any]:
        with self._bundle_lock:
            if self._infra_map_bundle is not None:
                return self._infra_map_bundle
        im = self._config.get("infraMap") if isinstance(self._config.get("infraMap"), dict) else {}
        payload = {"ok": True, "infraMap": im}
        bundle = self._encode_http_bundle(payload, im)
        with self._bundle_lock:
            self._infra_map_bundle = bundle
        return bundle

    def get_summary(self) -> Dict[str, Any]:
        snap = self._cache.get_or_compute("snapshot", self._collect_snapshot)
        return snap["summary"]

    def get_summary_bundle(self) -> Dict[str, Any]:
        snap_gen, snap = self._cache.get_or_compute_with_gen("snapshot", self._collect_snapshot)
        summary = snap["summary"]
        with self._bundle_lock:
            cached = self._summary_bundle
            if cached is not None and cached[0] == snap_gen:
                return cached[1]
        etag_basis = {k: v for k, v in summary.items() if k != "updated_at"}
        bundle = self._encode_http_bundle(summary, etag_basis)
        with self._bundle_lock:
            self._summary_bundle = (snap_gen, bundle)
        return bundle

    def get_alerts(self) -> Dict[str, Any]:
        snap = self._cache.get_or_compute("snapshot", self._collect_snapshot)
        return snap["alerts"]

    def get_alerts_bundle(self) -> Dict[str, Any]:
        snap_gen, snap = self._cache.get_or_compute_with_gen("snapshot", self._collect_snapshot)
        alerts = snap["alerts"]
        with self._bundle_lock:
            cached = self._alerts_bundle
            if cached is not None and cached[0] == snap_gen:
                return cached[1]
        etag_basis = {k: v for k, v in alerts.items() if k != "updated_at"}
        bundle = self._encode_http_bundle(alerts, etag_basis)
        with self._bundle_lock:
            self._alerts_bundle = (snap_gen, bundle)
        return bundle

    def get_infra_telemetry(self) -> Dict[str, Any]:
        return self._cache.get_or_compute("infra_telemetry", self._collect_infra_telemetry)

    def get_infra_telemetry_bundle(self) -> Dict[str, Any]:
        gen, infra = self._cache.get_or_compute_with_gen("infra_telemetry", self._collect_infra_telemetry)
        with self._bundle_lock:
            cached = self._infra_telemetry_bundle
            if cached is not None and cached[0] == gen:
                return cached[1]
        etag_basis = {k: v for k, v in infra.items() if k != "updated_at"}
        bundle = self._encode_http_bundle(infra, etag_basis)
        with self._bundle_lock:
            self._infra_telemetry_bundle = (gen, bundle)
        return bundle

    def get_public_overview(self) -> Dict[str, Any]:
        return self._public_cache.get_or_compute("public_overview", self._collect_public_overview)

    def get_public_overview_bundle(self) -> Dict[str, Any]:
        gen, pub = self._public_cache.get_or_compute_with_gen("public_overview", self._collect_public_overview)
        with self._bundle_lock:
            cached = self._public_overview_bundle
            if cached is not None and cached[0] == gen:
                return cached[1]
        etag_basis = {k: v for k, v in pub.items() if k != "updated_at"}
        bundle = self._encode_http_bundle(pub, etag_basis)
        with self._bundle_lock:
            self._public_overview_bundle = (gen, bundle)
        return bundle

    def get_agent_status(self) -> Dict[str, Any]:
        return self._agent_cache.get_or_compute("agent_status", self._collect_agent_status)

    def get_agent_status_bundle(self) -> Dict[str, Any]:
        gen, payload = self._agent_cache.get_or_compute_with_gen("agent_status", self._collect_agent_status)
        with self._bundle_lock:
            cached = self._agent_status_bundle
            if cached is not None and cached[0] == gen:
                return cached[1]
        etag_basis = {k: v for k, v in payload.items() if k != "updated_at"}
        bundle = self._encode_http_bundle(payload, etag_basis)
        with self._bundle_lock:
            self._agent_status_bundle = (gen, bundle)
        return bundle

    def get_compute_status(self) -> Dict[str, Any]:
        return self._compute_cache.get_or_compute("compute_status", self._collect_compute_status)

    @staticmethod
    def _encode_http_bundle(payload: Dict[str, Any], etag_basis: Dict[str, Any]) -> Dict[str, Any]:
        basis_bytes = json.dumps(etag_basis, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
        digest = hashlib.sha256(basis_bytes).hexdigest()[:20]
        etag = f'"{digest}"'
        json_str = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        raw_bytes = json_str.encode("utf-8")
        gzip_bytes = gzip.compress(raw_bytes, compresslevel=6)
        return {
            "payload": payload,
            "json_str": json_str,
            "raw_bytes": raw_bytes,
            "gzip_bytes": gzip_bytes,
            "etag": etag,
        }

    def get_compute_status_bundle(self, is_admin: bool = True) -> Dict[str, Any]:
        gen, base_payload = self._compute_cache.get_or_compute_with_gen("compute_status", self._collect_compute_status)
        admin_flag = bool(is_admin)
        cs_ui = self._config.get("computeStatus") or {}
        hide_ip = bool(isinstance(cs_ui, dict) and cs_ui.get("hideIpForViewers", False))
        eff_admin = True if not hide_ip else admin_flag

        cache_sig = (
            gen,
            base_payload.get("available"),
            base_payload.get("collected_at"),
            base_payload.get("is_stale"),
            base_payload.get("error"),
        )
        with self._bundle_lock:
            cached = self._compute_bundles.get(eff_admin)
            if cached is not None and cached[0] == cache_sig:
                return cached[1]

        if eff_admin or not base_payload.get("snapshot"):
            target_payload = base_payload
        else:
            target_payload = dict(base_payload)
            target_payload["snapshot"] = redact_compute_snapshot_for_viewer(base_payload["snapshot"])

        etag_basis = {
            "role": "a" if eff_admin else "v",
            "available": target_payload.get("available"),
            "collected_at": target_payload.get("collected_at"),
            "is_stale": target_payload.get("is_stale"),
            "error": target_payload.get("error"),
            "snapshot": target_payload.get("snapshot"),
        }
        bundle = self._encode_http_bundle(target_payload, etag_basis)
        with self._bundle_lock:
            self._compute_bundles[eff_admin] = (cache_sig, bundle)
        return bundle

    def get_compute_live_bundle(self, is_admin: bool = True) -> Dict[str, Any]:
        gen, base_payload = self._compute_cache.get_or_compute_with_gen("compute_status", self._collect_compute_status)
        admin_flag = bool(is_admin)
        cs_ui = self._config.get("computeStatus") or {}
        hide_ip = bool(isinstance(cs_ui, dict) and cs_ui.get("hideIpForViewers", False))
        eff_admin = True if not hide_ip else admin_flag

        cache_sig = (
            gen,
            base_payload.get("available"),
            base_payload.get("collected_at"),
            base_payload.get("is_stale"),
            base_payload.get("error"),
        )
        with self._bundle_lock:
            cached = self._compute_live_bundles.get(eff_admin)
            if cached is not None and cached[0] == cache_sig:
                return cached[1]

        redacted_full = self.get_compute_status_bundle(is_admin=admin_flag)["payload"]
        slim_payload = project_compute_live_payload(redacted_full)
        etag_basis = {
            "role": "a" if eff_admin else "v",
            "available": slim_payload.get("available"),
            "collected_at": slim_payload.get("collected_at"),
            "is_stale": slim_payload.get("is_stale"),
            "error": slim_payload.get("error"),
            "snapshot": slim_payload.get("snapshot"),
        }
        bundle = self._encode_http_bundle(slim_payload, etag_basis)
        with self._bundle_lock:
            self._compute_live_bundles[eff_admin] = (cache_sig, bundle)
        return bundle

    def get_cost_ledger_raw(self) -> Dict[str, Any]:
        return self._cost_cache.get_or_compute("cost_ledger", self._collect_cost_ledger_source)

    def get_cost_ledger_bundle(self, is_admin: bool = True) -> Dict[str, Any]:
        providers_cfg = self._config.get("providers") or {}
        cl_prov = providers_cfg.get("costLedger") or {}
        cl_configured = bool(isinstance(cl_prov, dict) and cl_prov.get("enabled") and (cl_prov.get("url") or cl_prov.get("filePath")))

        if cl_configured:
            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                fut_live = pool.submit(self._compute_cache.get_or_compute_with_gen, "compute_status", self._collect_compute_status)
                fut_cost = pool.submit(self._cost_cache.get_or_compute_with_gen, "cost_ledger", self._collect_cost_ledger_source)
                live_gen, live_payload = fut_live.result()
                ledger_gen, ledger_source = fut_cost.result()
            ledger_key: Tuple[str, int] = ("cost", ledger_gen)
            # Transition fallback: if independent cost-ledger.json is not yet generated, fall back to embedded cloudCost if present
            if not ledger_source.get("available"):
                live_snap = live_payload.get("snapshot")
                if live_payload.get("available") and isinstance(live_snap, dict) and isinstance(live_snap.get("cloudCost"), dict):
                    ledger_source = live_payload
                    ledger_key = ("live", live_gen)
        else:
            live_gen, live_payload = self._compute_cache.get_or_compute_with_gen("compute_status", self._collect_compute_status)
            ledger_source = live_payload
            ledger_key = ("live", live_gen)

        admin_flag = bool(is_admin)
        cache_sig = (
            ledger_key,
            ledger_source.get("available"),
            ledger_source.get("collected_at"),
            ledger_source.get("is_stale"),
            ledger_source.get("error"),
            live_gen,
        )
        with self._bundle_lock:
            cached = self._cost_bundles.get(admin_flag)
            if cached is not None and cached[0] == cache_sig:
                return cached[1]

        slim_payload = project_cost_ledger_payload(ledger_source, live_compute_payload=live_payload)
        etag_basis = {
            "available": slim_payload.get("available"),
            "collected_at": slim_payload.get("collected_at"),
            "is_stale": slim_payload.get("is_stale"),
            "error": slim_payload.get("error"),
            "snapshot": slim_payload.get("snapshot"),
        }
        bundle = self._encode_http_bundle(slim_payload, etag_basis)
        with self._bundle_lock:
            self._cost_bundles[admin_flag] = (cache_sig, bundle)
        return bundle

    def get_cost_ledger(self, is_admin: bool = True) -> Dict[str, Any]:
        return self.get_cost_ledger_bundle(is_admin=is_admin)["payload"]

    def get_llm_status(self) -> Dict[str, Any]:
        return self._llm_status_cache.get_or_compute("llm_status", self._collect_llm_status)

    def get_llm_status_bundle(self, is_admin: bool = True) -> Dict[str, Any]:
        gen, base_payload = self._llm_status_cache.get_or_compute_with_gen("llm_status", self._collect_llm_status)
        admin_flag = bool(is_admin)
        cache_sig = (
            gen,
            base_payload.get("available"),
            base_payload.get("collected_at"),
            base_payload.get("is_stale"),
            base_payload.get("error"),
        )
        with self._bundle_lock:
            cached = self._llm_status_bundles.get(admin_flag)
            if cached is not None and cached[0] == cache_sig:
                return cached[1]

        if admin_flag or not base_payload.get("snapshot"):
            target_payload = base_payload
        else:
            target_payload = dict(base_payload)
            target_payload["collector_host"] = ""
            target_payload["snapshot"] = redact_llm_status_for_viewer(base_payload["snapshot"])

        etag_basis = {
            "role": "a" if admin_flag else "v",
            "available": target_payload.get("available"),
            "collected_at": target_payload.get("collected_at"),
            "is_stale": target_payload.get("is_stale"),
            "error": target_payload.get("error"),
            "snapshot": target_payload.get("snapshot"),
        }
        bundle = self._encode_http_bundle(target_payload, etag_basis)
        with self._bundle_lock:
            self._llm_status_bundles[admin_flag] = (cache_sig, bundle)
        return bundle

    def get_disk_fleet(self) -> Dict[str, Any]:
        return self._disk_fleet_cache.get_or_compute("disk_fleet", self._collect_disk_fleet)

    def get_disk_fleet_bundle(self, is_admin: bool = True) -> Dict[str, Any]:
        gen, base_payload = self._disk_fleet_cache.get_or_compute_with_gen("disk_fleet", self._collect_disk_fleet)
        admin_flag = bool(is_admin)
        cache_sig = (
            gen,
            base_payload.get("available"),
            base_payload.get("collected_at"),
            base_payload.get("is_stale"),
            base_payload.get("error"),
        )
        with self._bundle_lock:
            cached = self._disk_fleet_bundles.get(admin_flag)
            if cached is not None and cached[0] == cache_sig:
                return cached[1]

        if admin_flag or not base_payload.get("snapshot"):
            target_payload = base_payload
        else:
            target_payload = dict(base_payload)
            target_payload["collector_host"] = ""
            target_payload["snapshot"] = redact_disk_fleet_for_viewer(base_payload["snapshot"], mask_serials=True)

        etag_basis = {
            "role": "a" if admin_flag else "v",
            "available": target_payload.get("available"),
            "collected_at": target_payload.get("collected_at"),
            "is_stale": target_payload.get("is_stale"),
            "error": target_payload.get("error"),
            "snapshot": target_payload.get("snapshot"),
        }
        bundle = self._encode_http_bundle(target_payload, etag_basis)
        with self._bundle_lock:
            self._disk_fleet_bundles[admin_flag] = (cache_sig, bundle)
        return bundle

    def get_optical_fleet(self) -> Dict[str, Any]:
        return self._optical_fleet_cache.get_or_compute("optical_fleet", self._collect_optical_fleet)

    def get_optical_fleet_bundle(self, is_admin: bool = True) -> Dict[str, Any]:
        gen, base_payload = self._optical_fleet_cache.get_or_compute_with_gen("optical_fleet", self._collect_optical_fleet)
        admin_flag = bool(is_admin)
        cache_sig = (
            gen,
            base_payload.get("available"),
            base_payload.get("collected_at"),
            base_payload.get("is_stale"),
            base_payload.get("error"),
        )
        with self._bundle_lock:
            cached = self._optical_fleet_bundles.get(admin_flag)
            if cached is not None and cached[0] == cache_sig:
                return cached[1]

        if admin_flag or not base_payload.get("snapshot"):
            target_payload = base_payload
        else:
            target_payload = dict(base_payload)
            target_payload["collector_host"] = ""
            target_payload["snapshot"] = redact_optical_fleet_for_viewer(base_payload["snapshot"], mask_serials=True)

        etag_basis = {
            "role": "a" if admin_flag else "v",
            "available": target_payload.get("available"),
            "collected_at": target_payload.get("collected_at"),
            "is_stale": target_payload.get("is_stale"),
            "error": target_payload.get("error"),
            "snapshot": target_payload.get("snapshot"),
        }
        bundle = self._encode_http_bundle(target_payload, etag_basis)
        with self._bundle_lock:
            self._optical_fleet_bundles[admin_flag] = (cache_sig, bundle)
        return bundle

    @staticmethod
    def _compute_snapshot_clock_fields(
        raw_payload: Dict[str, Any],
        now_utc: datetime.datetime,
        stale_threshold_sec: float,
    ) -> Tuple[Optional[float], Optional[float], Optional[float], bool, bool]:
        """Returns (age_sec, signed_age_sec, clock_skew_sec, clock_skew_alert, is_stale)."""
        collected_at_raw = str(raw_payload.get("collectedAt") or "").strip()
        if not collected_at_raw:
            return None, None, None, False, False
        try:
            iso_norm = collected_at_raw[:-1] + "+00:00" if collected_at_raw.endswith("Z") else collected_at_raw
            dt_parsed = datetime.datetime.fromisoformat(iso_norm)
            if dt_parsed.tzinfo is None:
                dt_parsed = dt_parsed.replace(tzinfo=datetime.timezone.utc)
            signed_age_sec = round((now_utc - dt_parsed.astimezone(datetime.timezone.utc)).total_seconds(), 1)
            clock_skew_sec = round(-signed_age_sec, 1)
            age_sec = max(0.0, signed_age_sec)
            clock_skew_alert = clock_skew_sec > 300.0
            is_stale = (signed_age_sec > stale_threshold_sec) or clock_skew_alert
            return age_sec, signed_age_sec, clock_skew_sec, clock_skew_alert, is_stale
        except ValueError:
            return None, None, None, False, False

    def _fetch_provider_json_snapshot(
        self,
        prov_cfg: Dict[str, Any],
        *,
        default_timeout: float,
        default_stale: float,
        label: str,
    ) -> Tuple[Optional[Dict[str, Any]], str, str, str, Optional[float], float, bool]:
        url = str(prov_cfg.get("url") or "").strip()
        file_path = str(prov_cfg.get("filePath") or "").strip()
        timeout_sec = float(prov_cfg.get("timeoutSec", default_timeout))
        stale_threshold_sec = float(prov_cfg.get("staleThresholdSec", default_stale))
        now_utc = datetime.datetime.now(datetime.timezone.utc)
        updated_at = now_utc.replace(microsecond=0).isoformat()

        raw_payload: Optional[Dict[str, Any]] = None
        source_kind = "none"
        last_error = ""

        if prov_cfg.get("enabled", bool(url or file_path)):
            if url:
                try:
                    fetched = self._http_pool.get_json(url, timeout=timeout_sec)
                    if isinstance(fetched, dict):
                        raw_payload = fetched
                        source_kind = "url"
                    else:
                        last_error = f"Upstream {label} root is not a JSON object"
                except Exception as exc:
                    last_error = str(exc)[:160]

            if raw_payload is None and file_path:
                try:
                    p = Path(file_path)
                    if p.is_file():
                        st_size = p.stat().st_size
                        if st_size > 8 * 1024 * 1024:
                            last_error = f"Local {label} file exceeds 8 MiB limit"
                        else:
                            parsed = json.loads(p.read_text(encoding="utf-8"))
                            if isinstance(parsed, dict):
                                raw_payload = parsed
                                source_kind = "file"
                            else:
                                last_error = f"Local {label} root is not a JSON object"
                    elif not last_error:
                        last_error = f"{label.capitalize()} file not yet generated"
                except Exception as exc:
                    if not last_error:
                        last_error = str(exc)[:160]
        else:
            last_error = f"{label.capitalize()} provider not configured"

        if raw_payload is None:
            return None, source_kind, updated_at, last_error, None, stale_threshold_sec, False

        age_sec, _signed_age_sec, _clock_skew_sec, _clock_skew_alert, is_stale = (
            self._compute_snapshot_clock_fields(raw_payload, now_utc, stale_threshold_sec)
        )
        return raw_payload, source_kind, updated_at, last_error, age_sec, stale_threshold_sec, is_stale

    def _collect_compute_status(self) -> Dict[str, Any]:
        providers_cfg = self._config.get("providers") or {}
        cs_prov = providers_cfg.get("computeStatus") or {}
        raw_payload, source_kind, updated_at, last_error, age_sec, stale_threshold_sec, is_stale = (
            self._fetch_provider_json_snapshot(
                cs_prov,
                default_timeout=3.5,
                default_stale=600.0,
                label="compute snapshot",
            )
        )
        if raw_payload is None:
            return {
                "ok": True,
                "schemaVersion": 2,
                "available": False,
                "source": "none",
                "updated_at": updated_at,
                "collected_at": None,
                "collector_host": "",
                "age_sec": None,
                "signedAgeSec": None,
                "clockSkewSec": None,
                "clockSkewAlert": False,
                "stale_threshold_sec": stale_threshold_sec,
                "is_stale": False,
                "error": last_error or "Compute snapshot temporarily unavailable",
                "snapshot": None,
            }

        now_utc = datetime.datetime.fromisoformat(updated_at)
        age_sec2, signed_age_sec, clock_skew_sec, clock_skew_alert, is_stale2 = (
            self._compute_snapshot_clock_fields(raw_payload, now_utc, stale_threshold_sec)
        )
        if age_sec2 is not None:
            age_sec = age_sec2
            is_stale = is_stale2
        norm_snap = normalize_compute_snapshot_v2(
            raw_payload,
            age_sec=age_sec,
            is_stale=is_stale,
            signed_age_sec=signed_age_sec,
            clock_skew_sec=clock_skew_sec,
            clock_skew_alert=clock_skew_alert,
        )
        return {
            "ok": True,
            "schemaVersion": 2,
            "available": True,
            "source": source_kind,
            "updated_at": updated_at,
            "collected_at": norm_snap.get("collectedAt"),
            "collector_host": norm_snap.get("collectorHost", ""),
            "age_sec": age_sec,
            "signedAgeSec": signed_age_sec,
            "clockSkewSec": clock_skew_sec,
            "clockSkewAlert": clock_skew_alert,
            "stale_threshold_sec": stale_threshold_sec,
            "is_stale": is_stale,
            "domains": norm_snap.get("domains"),
            "snapshot": norm_snap,
        }

    def _collect_cost_ledger_source(self) -> Dict[str, Any]:
        providers_cfg = self._config.get("providers") or {}
        cl_prov = providers_cfg.get("costLedger") or {}
        raw_payload, source_kind, updated_at, last_error, age_sec, stale_threshold_sec, is_stale = (
            self._fetch_provider_json_snapshot(
                cl_prov,
                default_timeout=4.0,
                default_stale=1800.0,
                label="cost ledger",
            )
        )
        if raw_payload is None:
            return {
                "ok": True,
                "schemaVersion": 2,
                "available": False,
                "source": "none",
                "updated_at": updated_at,
                "collected_at": None,
                "collector_host": "",
                "age_sec": None,
                "stale_threshold_sec": stale_threshold_sec,
                "is_stale": False,
                "error": last_error or "Cost ledger temporarily unavailable",
                "snapshot": None,
            }
        collected_at_raw = str(raw_payload.get("collectedAt") or "").strip() or None
        return {
            "ok": True,
            "schemaVersion": 2,
            "available": True,
            "source": source_kind,
            "updated_at": updated_at,
            "collected_at": collected_at_raw,
            "collector_host": str(raw_payload.get("collectorHost") or ""),
            "age_sec": age_sec,
            "stale_threshold_sec": stale_threshold_sec,
            "is_stale": is_stale,
            "domains": raw_payload.get("domains") if isinstance(raw_payload.get("domains"), dict) else {},
            "snapshot": raw_payload,
        }

    def _collect_disk_fleet(self) -> Dict[str, Any]:
        providers_cfg = self._config.get("providers") or {}
        df_prov = providers_cfg.get("diskFleet") or {}
        raw_payload, source_kind, updated_at, last_error, age_sec, stale_threshold_sec, is_stale = (
            self._fetch_provider_json_snapshot(
                df_prov,
                default_timeout=4.0,
                default_stale=1200.0,
                label="disk fleet snapshot",
            )
        )
        if raw_payload is None:
            return {
                "ok": True,
                "schemaVersion": 1,
                "available": False,
                "source": "none",
                "updated_at": updated_at,
                "collected_at": None,
                "collector_host": "",
                "age_sec": None,
                "stale_threshold_sec": stale_threshold_sec,
                "is_stale": False,
                "error": last_error or "Disk fleet snapshot temporarily unavailable",
                "snapshot": None,
            }

        norm_snap = normalize_disk_fleet_snapshot_v1(raw_payload, age_sec=age_sec, is_stale=is_stale)
        return {
            "ok": True,
            "schemaVersion": 1,
            "available": True,
            "source": source_kind,
            "updated_at": updated_at,
            "collected_at": norm_snap.get("collectedAt"),
            "collector_host": norm_snap.get("collectorHost", ""),
            "age_sec": age_sec,
            "stale_threshold_sec": stale_threshold_sec,
            "is_stale": is_stale,
            "snapshot": norm_snap,
        }

    def _collect_optical_fleet(self) -> Dict[str, Any]:
        providers_cfg = self._config.get("providers") or {}
        of_prov = providers_cfg.get("opticalFleet") or {}
        raw_payload, source_kind, updated_at, last_error, age_sec, stale_threshold_sec, is_stale = (
            self._fetch_provider_json_snapshot(
                of_prov,
                default_timeout=4.0,
                default_stale=1200.0,
                label="optical fleet snapshot",
            )
        )
        if raw_payload is None:
            return {
                "ok": True,
                "schemaVersion": 1,
                "available": False,
                "source": "none",
                "updated_at": updated_at,
                "collected_at": None,
                "collector_host": "",
                "age_sec": None,
                "stale_threshold_sec": stale_threshold_sec,
                "is_stale": False,
                "error": last_error or "Optical fleet snapshot temporarily unavailable",
                "snapshot": None,
            }

        norm_snap = normalize_optical_fleet_snapshot_v1(raw_payload, age_sec=age_sec, is_stale=is_stale)
        return {
            "ok": True,
            "schemaVersion": 1,
            "available": True,
            "source": source_kind,
            "updated_at": updated_at,
            "collected_at": norm_snap.get("collectedAt"),
            "collector_host": norm_snap.get("collectorHost", ""),
            "age_sec": age_sec,
            "stale_threshold_sec": stale_threshold_sec,
            "is_stale": is_stale,
            "snapshot": norm_snap,
        }

    def _collect_llm_status(self) -> Dict[str, Any]:
        providers_cfg = self._config.get("providers") or {}
        llm_prov = providers_cfg.get("llmStatus") or {}
        raw_payload, source_kind, updated_at, last_error, age_sec, stale_threshold_sec, is_stale = (
            self._fetch_provider_json_snapshot(
                llm_prov,
                default_timeout=4.0,
                default_stale=300.0,
                label="llm status snapshot",
            )
        )
        if raw_payload is None:
            return {
                "ok": True,
                "schemaVersion": 1,
                "available": False,
                "source": "none",
                "updated_at": updated_at,
                "collected_at": None,
                "collector_host": "",
                "age_sec": None,
                "stale_threshold_sec": stale_threshold_sec,
                "is_stale": False,
                "error": last_error or "LLM status snapshot temporarily unavailable",
                "snapshot": None,
            }

        norm_snap = normalize_llm_status_snapshot_v1(raw_payload, age_sec=age_sec, is_stale=is_stale)
        return {
            "ok": True,
            "schemaVersion": 1,
            "available": True,
            "source": source_kind,
            "updated_at": updated_at,
            "collected_at": norm_snap.get("collectedAt"),
            "collector_host": norm_snap.get("collectorHost", ""),
            "age_sec": age_sec,
            "stale_threshold_sec": stale_threshold_sec,
            "is_stale": is_stale,
            "snapshot": norm_snap,
        }

    def _collect_infra_telemetry(self) -> Dict[str, Any]:
        im = self._config.get("infraMap") or {}
        telem_cfg = im.get("telemetry") if isinstance(im.get("telemetry"), dict) else {}
        node_lbl = str(telem_cfg.get("nodeLabel") or "node")
        dev_lbl = str(telem_cfg.get("deviceLabel") or "device")
        bond_lbl = str(telem_cfg.get("bondLabel") or "bond")
        oob_lbl = str(telem_cfg.get("oobIpLabel") or "oob_ip")

        upstreams_cfg = self._config.get("upstreams") or {}
        prom_probe = (
            probe_upstreams({"prometheus": upstreams_cfg["prometheus"]})
            if isinstance(upstreams_cfg.get("prometheus"), dict)
            else {}
        )
        providers_cfg = self._config.get("providers") or {}
        prom_cfg = providers_cfg.get("prometheus") or {}
        prom_enabled = bool(prom_cfg.get("enabled") and prom_cfg.get("baseUrl"))
        if "prometheus" in prom_probe and not prom_probe["prometheus"].get("up"):
            prom_reachable = False
        else:
            prom_reachable = prom_enabled

        q_keys = (
            "nodeUpQuery",
            "linkRxBpsQuery",
            "linkTxBpsQuery",
            "bondActiveQuery",
            "bondTotalQuery",
            "bmcReachableQuery",
            "bmcHealthQuery",
            "nodePowerWattsQuery",
            "nodeInletTempQuery",
            "nodeExhaustTempQuery",
            "bmcPsuPresentQuery",
            "bmcPsuHealthyQuery",
            "bmcEnclosureReachableQuery",
            "bmcEnclosureHealthQuery",
            "bmcEnclosurePowerWattsQuery",
            "bmcEnclosureInletTempQuery",
            "bmcEnclosurePsuPresentQuery",
            "bmcEnclosurePsuHealthyQuery",
        )
        exprs = [str(telem_cfg[k]) for k in q_keys if telem_cfg.get(k)] if prom_reachable else []
        vectors: Dict[str, Optional[List[Dict[str, Any]]]] = {}
        telemetry_ok = False
        if prom_reachable and exprs:
            try:
                vectors = self._prom.query_vectors_many(
                    str(prom_cfg["baseUrl"]),
                    exprs,
                    float(prom_cfg.get("timeoutSec", 3.0)),
                )
                telemetry_ok = any(v is not None for v in vectors.values())
            except Exception:
                vectors = {}
                telemetry_ok = False

        nodes_out: Dict[str, Dict[str, Any]] = {}

        def ensure_node(nid: str) -> Dict[str, Any]:
            return nodes_out.setdefault(
                nid,
                {
                    "up": None,
                    "bmc_reachable": None,
                    "bmc_health": None,
                    "power_watts": None,
                    "inlet_temp_c": None,
                    "exhaust_temp_c": None,
                    "psu_present": None,
                    "psu_healthy": None,
                    "enclosures": {},
                    "interfaces": {},
                },
            )

        def ensure_enclosure(nid: str, oob_ip: str, role_hint: Optional[str] = None) -> Dict[str, Any]:
            nrec = ensure_node(nid)
            erec = nrec["enclosures"].setdefault(
                oob_ip,
                {
                    "reachable": None,
                    "health": None,
                    "power_watts": None,
                    "inlet_temp_c": None,
                    "psu_present": None,
                    "psu_healthy": None,
                    "role": None,
                },
            )
            if role_hint and not erec.get("role"):
                erec["role"] = role_hint
            return erec

        def ensure_iface(nid: str, if_name: str) -> Dict[str, Any]:
            nrec = ensure_node(nid)
            return nrec["interfaces"].setdefault(
                if_name,
                {
                    "rx_bps": None,
                    "tx_bps": None,
                    "active_slaves": None,
                    "total_slaves": None,
                    "degraded": False,
                },
            )

        def samples_for(key: str) -> List[Dict[str, Any]]:
            q = telem_cfg.get(key)
            if not q:
                return []
            return vectors.get(str(q)) or []

        for s in samples_for("nodeUpQuery"):
            nid = s["metric"].get(node_lbl)
            if nid:
                ensure_node(nid)["up"] = s["value"] >= 1.0

        for s in samples_for("bmcReachableQuery"):
            nid = s["metric"].get(node_lbl)
            if nid:
                ensure_node(nid)["bmc_reachable"] = s["value"] >= 1.0

        for s in samples_for("bmcHealthQuery"):
            nid = s["metric"].get(node_lbl)
            if nid:
                ensure_node(nid)["bmc_health"] = int(round(s["value"]))

        for s in samples_for("nodePowerWattsQuery"):
            nid = s["metric"].get(node_lbl)
            val = s["value"]
            if nid and val >= 0.0:
                ensure_node(nid)["power_watts"] = round(float(val), 1)

        for s in samples_for("nodeInletTempQuery"):
            nid = s["metric"].get(node_lbl)
            val = s["value"]
            if nid and -10.0 <= val <= 115.0:
                ensure_node(nid)["inlet_temp_c"] = round(float(val), 1)

        for s in samples_for("nodeExhaustTempQuery"):
            nid = s["metric"].get(node_lbl)
            val = s["value"]
            if nid and -10.0 <= val <= 125.0:
                ensure_node(nid)["exhaust_temp_c"] = round(float(val), 1)

        for s in samples_for("bmcPsuPresentQuery"):
            nid = s["metric"].get(node_lbl)
            if nid and s["value"] >= 0.0:
                ensure_node(nid)["psu_present"] = int(round(s["value"]))

        for s in samples_for("bmcPsuHealthyQuery"):
            nid = s["metric"].get(node_lbl)
            if nid and s["value"] >= 0.0:
                ensure_node(nid)["psu_healthy"] = int(round(s["value"]))

        for s in samples_for("bmcEnclosureReachableQuery"):
            nid = s["metric"].get(node_lbl)
            oob_ip = s["metric"].get(oob_lbl)
            if nid and oob_ip:
                erec = ensure_enclosure(nid, str(oob_ip), s["metric"].get("oob_role"))
                erec["reachable"] = s["value"] >= 1.0

        for s in samples_for("bmcEnclosureHealthQuery"):
            nid = s["metric"].get(node_lbl)
            oob_ip = s["metric"].get(oob_lbl)
            if nid and oob_ip:
                erec = ensure_enclosure(nid, str(oob_ip), s["metric"].get("oob_role"))
                erec["health"] = int(round(s["value"]))

        for s in samples_for("bmcEnclosurePowerWattsQuery"):
            nid = s["metric"].get(node_lbl)
            oob_ip = s["metric"].get(oob_lbl)
            if nid and oob_ip and s["value"] >= 0.0:
                erec = ensure_enclosure(nid, str(oob_ip), s["metric"].get("oob_role"))
                erec["power_watts"] = round(float(s["value"]), 1)

        for s in samples_for("bmcEnclosureInletTempQuery"):
            nid = s["metric"].get(node_lbl)
            oob_ip = s["metric"].get(oob_lbl)
            val = s["value"]
            if nid and oob_ip and -10.0 <= val <= 115.0:
                erec = ensure_enclosure(nid, str(oob_ip), s["metric"].get("oob_role"))
                erec["inlet_temp_c"] = round(float(val), 1)

        for s in samples_for("bmcEnclosurePsuPresentQuery"):
            nid = s["metric"].get(node_lbl)
            oob_ip = s["metric"].get(oob_lbl)
            if nid and oob_ip and s["value"] >= 0.0:
                erec = ensure_enclosure(nid, str(oob_ip), s["metric"].get("oob_role"))
                erec["psu_present"] = int(round(s["value"]))

        for s in samples_for("bmcEnclosurePsuHealthyQuery"):
            nid = s["metric"].get(node_lbl)
            oob_ip = s["metric"].get(oob_lbl)
            if nid and oob_ip and s["value"] >= 0.0:
                erec = ensure_enclosure(nid, str(oob_ip), s["metric"].get("oob_role"))
                erec["psu_healthy"] = int(round(s["value"]))

        for s in samples_for("linkRxBpsQuery"):
            nid = s["metric"].get(node_lbl)
            if_name = s["metric"].get(dev_lbl)
            if nid and if_name:
                irec = ensure_iface(nid, if_name)
                irec["rx_bps"] = round(max(0.0, s["value"]), 1)

        for s in samples_for("linkTxBpsQuery"):
            nid = s["metric"].get(node_lbl)
            if_name = s["metric"].get(dev_lbl)
            if nid and if_name:
                irec = ensure_iface(nid, if_name)
                irec["tx_bps"] = round(max(0.0, s["value"]), 1)

        for s in samples_for("bondActiveQuery"):
            nid = s["metric"].get(node_lbl)
            b_name = s["metric"].get(bond_lbl) or s["metric"].get(dev_lbl)
            if nid and b_name:
                irec = ensure_iface(nid, b_name)
                irec["active_slaves"] = int(round(max(0.0, s["value"])))

        for s in samples_for("bondTotalQuery"):
            nid = s["metric"].get(node_lbl)
            b_name = s["metric"].get(bond_lbl) or s["metric"].get(dev_lbl)
            if nid and b_name:
                irec = ensure_iface(nid, b_name)
                irec["total_slaves"] = int(round(max(0.0, s["value"])))

        nodes_online = 0
        nodes_monitored = 0
        bonds_degraded = 0
        total_rx_bps = 0.0
        total_tx_bps = 0.0
        total_power_watts = 0.0
        power_nodes = 0
        sum_inlet_temp = 0.0
        max_inlet_temp = -999.0
        inlet_nodes = 0
        psu_fault_nodes = 0

        for nrec in nodes_out.values():
            if nrec["up"] is not None:
                nodes_monitored += 1
                if nrec["up"]:
                    nodes_online += 1
            if isinstance(nrec.get("power_watts"), (int, float)) and nrec["power_watts"] > 0:
                total_power_watts += float(nrec["power_watts"])
                power_nodes += 1
            if isinstance(nrec.get("inlet_temp_c"), (int, float)):
                t_val = float(nrec["inlet_temp_c"])
                sum_inlet_temp += t_val
                if t_val > max_inlet_temp:
                    max_inlet_temp = t_val
                inlet_nodes += 1
            has_psu_fault = False
            p_pres = nrec.get("psu_present")
            p_ok = nrec.get("psu_healthy")
            if isinstance(p_pres, int) and p_pres > 0 and isinstance(p_ok, int) and p_ok < p_pres:
                has_psu_fault = True
            for erec in (nrec.get("enclosures") or {}).values():
                ep_pres = erec.get("psu_present")
                ep_ok = erec.get("psu_healthy")
                if isinstance(ep_pres, int) and ep_pres > 0 and isinstance(ep_ok, int) and ep_ok < ep_pres:
                    has_psu_fault = True
            if has_psu_fault:
                psu_fault_nodes += 1

            for irec in nrec["interfaces"].values():
                if irec["rx_bps"] is not None:
                    total_rx_bps += irec["rx_bps"]
                if irec["tx_bps"] is not None:
                    total_tx_bps += irec["tx_bps"]
                act = irec["active_slaves"]
                tot = irec["total_slaves"]
                if act is not None and tot is not None and tot > 0 and act < tot:
                    irec["degraded"] = True
                    bonds_degraded += 1

        updated_at = (
            datetime.datetime.now(datetime.timezone.utc)
            .astimezone()
            .isoformat(timespec="seconds")
        )
        return {
            "ok": True,
            "telemetry_ok": telemetry_ok,
            "updated_at": updated_at,
            "totals": {
                "nodes_online": nodes_online if nodes_monitored > 0 else None,
                "nodes_monitored": nodes_monitored if nodes_monitored > 0 else None,
                "bonds_degraded": bonds_degraded,
                "rx_bps": round(total_rx_bps, 1) if telemetry_ok else None,
                "tx_bps": round(total_tx_bps, 1) if telemetry_ok else None,
                "power_watts": round(total_power_watts, 1) if power_nodes > 0 else None,
                "power_nodes": power_nodes if power_nodes > 0 else None,
                "avg_inlet_temp_c": round(sum_inlet_temp / inlet_nodes, 1) if inlet_nodes > 0 else None,
                "max_inlet_temp_c": round(max_inlet_temp, 1) if inlet_nodes > 0 else None,
                "psu_fault_nodes": psu_fault_nodes,
            },
            "nodes": nodes_out,
        }

    def _gather_public_expressions(self, pub_cfg: Dict[str, Any]) -> List[str]:
        exprs: List[str] = []
        cluster_cfg = pub_cfg.get("cluster") or {}
        if isinstance(cluster_cfg, dict):
            for key in (
                "nodesOnlineQuery",
                "nodesTotalQuery",
                "cpuCoresTotalQuery",
                "cpuUtilPctQuery",
                "memTotalBytesQuery",
                "memAvailBytesQuery",
                "jobsRunningQuery",
                "jobsPendingQuery",
            ):
                if cluster_cfg.get(key):
                    exprs.append(str(cluster_cfg[key]))

        for gpu in pub_cfg.get("gpus") or []:
            if not isinstance(gpu, dict):
                continue
            for key in ("totalQuery", "freeQuery", "utilPctQuery", "vramUsedPctQuery", "inferenceActiveQuery"):
                if gpu.get(key):
                    exprs.append(str(gpu[key]))

        for store in pub_cfg.get("storage") or []:
            if not isinstance(store, dict):
                continue
            for key in ("ratioQuery", "availBytesQuery", "totalBytesQuery"):
                if store.get(key):
                    exprs.append(str(store[key]))

        for svc in pub_cfg.get("services") or []:
            if isinstance(svc, dict) and svc.get("query"):
                exprs.append(str(svc["query"]))
        return exprs

    @staticmethod
    def _opt_int(val: Optional[float], minimum: Optional[int] = 0) -> Optional[int]:
        if val is None:
            return None
        rounded = round(val)
        if minimum is not None and rounded < minimum:
            return minimum
        return int(rounded)

    @staticmethod
    def _opt_round(val: Optional[float], digits: int = 1, low: Optional[float] = None, high: Optional[float] = None) -> Optional[float]:
        if val is None:
            return None
        if low is not None and val < low:
            val = low
        if high is not None and val > high:
            val = high
        return round(float(val), digits)

    @staticmethod
    def _bytes_to_tib(val: Optional[float], digits: int = 1) -> Optional[float]:
        if val is None or val < 0:
            return None
        return round(float(val) / 1099511627776.0, digits)

    def _collect_public_overview(self) -> Dict[str, Any]:
        pub_cfg = self._config.get("publicOverview") or {}
        if not isinstance(pub_cfg, dict):
            pub_cfg = {}

        upstreams_cfg = self._config.get("upstreams") or {}
        needed_upstream_ids = set()
        if "prometheus" in upstreams_cfg:
            needed_upstream_ids.add("prometheus")
        for svc in pub_cfg.get("services") or []:
            if isinstance(svc, dict) and svc.get("upstream"):
                uid = str(svc["upstream"])
                if uid in upstreams_cfg:
                    needed_upstream_ids.add(uid)
        subset_upstreams = {uid: upstreams_cfg[uid] for uid in needed_upstream_ids if isinstance(upstreams_cfg.get(uid), dict)}
        services_probe = probe_upstreams(subset_upstreams) if subset_upstreams else {}

        providers_cfg = self._config.get("providers") or {}
        prom_cfg = providers_cfg.get("prometheus") or {}
        prom_enabled = bool(prom_cfg.get("enabled") and prom_cfg.get("baseUrl"))
        if "prometheus" in services_probe and not services_probe["prometheus"].get("up"):
            prom_reachable = False
        else:
            prom_reachable = prom_enabled

        exprs = self._gather_public_expressions(pub_cfg) if prom_reachable else []
        prom_values: Dict[str, Optional[float]] = {}
        prom_query_ok = False
        needs_live_nodes = any(
            isinstance(g, dict) and (g.get("nodeId") or str(g.get("mode") or "slurm").strip().lower() in ("auto", "inference"))
            for g in (pub_cfg.get("gpus") or [])
        )
        fetch_live = needs_live_nodes and self.compute_status_enabled
        cs_payload: Optional[Dict[str, Any]] = None

        if prom_reachable and exprs and fetch_live:
            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                fut_prom = pool.submit(
                    self._prom.query_many,
                    str(prom_cfg["baseUrl"]),
                    exprs,
                    float(prom_cfg.get("timeoutSec", 2.5)),
                )
                fut_cs = pool.submit(self.get_compute_status)
                try:
                    prom_values = fut_prom.result()
                    prom_query_ok = any(v is not None for v in prom_values.values())
                except Exception:
                    prom_values = {}
                    prom_query_ok = False
                try:
                    cs_payload = fut_cs.result()
                except Exception:
                    cs_payload = None
        else:
            if prom_reachable and exprs:
                try:
                    prom_values = self._prom.query_many(
                        str(prom_cfg["baseUrl"]),
                        exprs,
                        float(prom_cfg.get("timeoutSec", 2.5)),
                    )
                    prom_query_ok = any(v is not None for v in prom_values.values())
                except Exception:
                    prom_values = {}
                    prom_query_ok = False
            elif prom_reachable and not exprs:
                prom_query_ok = True
            if fetch_live:
                try:
                    cs_payload = self.get_compute_status()
                except Exception:
                    cs_payload = None

        def qval(query: Optional[str]) -> Optional[float]:
            if not query:
                return None
            return prom_values.get(str(query))

        # 1. Cluster summary
        c_cfg = pub_cfg.get("cluster") if isinstance(pub_cfg.get("cluster"), dict) else {}
        nodes_online = self._opt_int(qval(c_cfg.get("nodesOnlineQuery")))
        nodes_total_raw = qval(c_cfg.get("nodesTotalQuery"))
        if nodes_total_raw is not None and nodes_total_raw > 0:
            nodes_total: Optional[int] = round(nodes_total_raw)
        elif isinstance(c_cfg.get("fallbackNodesTotal"), int):
            nodes_total = int(c_cfg["fallbackNodesTotal"])
        else:
            nodes_total = None

        cluster_out = {
            "nodes_online": nodes_online,
            "nodes_total": nodes_total,
            "cpu_cores_total": self._opt_int(qval(c_cfg.get("cpuCoresTotalQuery"))),
            "cpu_util_pct": self._opt_round(qval(c_cfg.get("cpuUtilPctQuery")), 1, 0.0, 100.0),
            "mem_total_tib": self._bytes_to_tib(qval(c_cfg.get("memTotalBytesQuery")), 2),
            "mem_avail_tib": self._bytes_to_tib(qval(c_cfg.get("memAvailBytesQuery")), 2),
            "jobs_running": self._opt_int(qval(c_cfg.get("jobsRunningQuery"))),
            "jobs_pending": self._opt_int(qval(c_cfg.get("jobsPendingQuery"))),
        }

        # 2. GPU summary (supports dynamic mode="auto" + redacted service_summary)
        live_nodes_by_id: Dict[str, Dict[str, Any]] = {}
        if cs_payload is not None:
            try:
                cs_snap = cs_payload.get("snapshot") if isinstance(cs_payload, dict) else None
                for raw_n in (cs_snap.get("nodes") or []) if isinstance(cs_snap, dict) else []:
                    if not isinstance(raw_n, dict):
                        continue
                    nid_val = str(raw_n.get("nodeId") or raw_n.get("id") or raw_n.get("hostName") or "").strip()
                    if not nid_val:
                        continue
                    raw_sum = str(raw_n.get("serviceSummary") or "").strip()
                    if raw_sum:
                        clean_sum = _IPV4_PORT_RE.sub("", raw_sum)
                        clean_sum = clean_sum.replace("()", "").replace("  ", " ").strip(" ·-:")
                    else:
                        clean_sum = ""
                    live_nodes_by_id[nid_val] = {
                        "nodeMode": str(raw_n.get("nodeMode") or "interactive"),
                        "serviceSummary": clean_sum,
                    }
            except Exception:
                live_nodes_by_id = {}

        gpus_out: List[Dict[str, Any]] = []
        for g in pub_cfg.get("gpus") or []:
            if not isinstance(g, dict) or not g.get("id"):
                continue
            cfg_mode = str(g.get("mode") or "slurm").strip().lower()
            node_id = str(g.get("nodeId") or "").strip()
            live_node = live_nodes_by_id.get(node_id) if node_id else None
            if cfg_mode == "auto":
                inf_val = qval(g.get("inferenceActiveQuery"))
                if inf_val is not None:
                    is_inf = inf_val >= 0.5
                else:
                    is_inf = bool(live_node and live_node.get("nodeMode") == "inference_service")
                mode = "inference" if is_inf else "slurm"
            else:
                mode = cfg_mode
            total = self._opt_int(qval(g.get("totalQuery")))
            service_summary: Optional[str] = None
            if mode == "inference":
                free = None
                busy = None
                svc_sum_val = str((live_node or {}).get("serviceSummary") or "").strip()
                service_summary = svc_sum_val or None
            else:
                raw_free = self._opt_int(qval(g.get("freeQuery")))
                if raw_free is not None and total is not None:
                    free = min(max(raw_free, 0), total)
                    busy = max(total - free, 0)
                else:
                    free = raw_free
                    busy = None
            gpus_out.append(
                {
                    "id": str(g["id"]),
                    "label": str(g.get("label") or g["id"]),
                    "partition": str(g.get("partition") or ""),
                    "mode": mode,
                    "total": total,
                    "free": free,
                    "busy": busy,
                    "util_pct": self._opt_round(qval(g.get("utilPctQuery")), 1, 0.0, 100.0),
                    "vram_used_pct": self._opt_round(qval(g.get("vramUsedPctQuery")), 1, 0.0, 100.0),
                    "service_summary": service_summary,
                }
            )

        # 3. Storage pool watermarks
        storage_out: List[Dict[str, Any]] = []
        any_storage_danger = False
        for s in pub_cfg.get("storage") or []:
            if not isinstance(s, dict) or not s.get("id"):
                continue
            ratio = qval(s.get("ratioQuery"))
            used_pct = self._opt_round(ratio * 100.0, 1, 0.0, 100.0) if ratio is not None else None
            warn_pct = float(s.get("warnPct", 80))
            danger_pct = float(s.get("dangerPct", 90))
            if used_pct is None:
                level = "unknown"
            elif used_pct >= danger_pct:
                level = "danger"
                any_storage_danger = True
            elif used_pct >= warn_pct:
                level = "warn"
            else:
                level = "ok"
            storage_out.append(
                {
                    "id": str(s["id"]),
                    "label": str(s.get("label") or s["id"]),
                    "path_hint": str(s.get("pathHint") or ""),
                    "used_pct": used_pct,
                    "avail_tib": self._bytes_to_tib(qval(s.get("availBytesQuery")), 1),
                    "total_tib": self._bytes_to_tib(qval(s.get("totalBytesQuery")), 1),
                    "level": level,
                }
            )

        # 4. Core service health indicators
        services_out: List[Dict[str, Any]] = []
        req_not_up = False
        any_svc_up = False
        for svc in pub_cfg.get("services") or []:
            if not isinstance(svc, dict) or not svc.get("id"):
                continue
            req = bool(svc.get("required", True))
            if svc.get("upstream"):
                uid = str(svc["upstream"])
                probe = services_probe.get(uid)
                status_val = "up" if (probe and probe.get("up")) else "down"
            elif svc.get("query"):
                val = qval(svc.get("query"))
                if val is None:
                    status_val = "unknown"
                elif val >= 1.0:
                    status_val = "up"
                else:
                    status_val = "down"
            else:
                status_val = "unknown"
            if status_val == "up":
                any_svc_up = True
            if req and status_val != "up":
                req_not_up = True
            services_out.append(
                {
                    "id": str(svc["id"]),
                    "label": str(svc.get("label") or svc["id"]),
                    "status": status_val,
                }
            )

        # Explicit 3-state public status machine: operational | degraded | unavailable
        if not prom_query_ok and not any_svc_up:
            pub_status = "unavailable"
        elif req_not_up or any_storage_danger or not prom_query_ok:
            pub_status = "degraded"
        else:
            pub_status = "operational"

        status_labels = pub_cfg.get("statusLabels") if isinstance(pub_cfg.get("statusLabels"), dict) else {}
        default_labels = {
            "operational": "Core compute, storage, and research services operational",
            "degraded": "Partial service degradation or high storage usage",
            "unavailable": "Live telemetry temporarily unavailable",
        }
        status_label = str(status_labels.get(pub_status) or default_labels[pub_status])

        updated_at = (
            datetime.datetime.now(datetime.timezone.utc)
            .astimezone()
            .isoformat(timespec="seconds")
        )
        return {
            "ok": True,
            "status": pub_status,
            "status_label": status_label,
            "cache_ttl_sec": int(round(self._public_cache.ttl_sec)),
            "updated_at": updated_at,
            "cluster": cluster_out,
            "gpus": gpus_out,
            "storage": storage_out,
            "services": services_out,
        }

    def _collect_agent_status(self) -> Dict[str, Any]:
        ag_cfg = self._config.get("agentStatus") if isinstance(self._config.get("agentStatus"), dict) else {}
        if self.public_overview_enabled:
            pub = self.get_public_overview()
        else:
            pub = {
                "status": "operational",
                "status_label": "Agent telemetry endpoint active",
                "cluster": {},
                "gpus": [],
                "storage": [],
                "services": [],
            }

        gpus_list = copy.deepcopy(pub.get("gpus") or [])
        gpu_by_part: Dict[str, Dict[str, int]] = {}
        for g in gpus_list:
            if not isinstance(g, dict) or g.get("mode") != "slurm":
                continue
            pid = str(g.get("partition") or "").strip()
            if not pid:
                continue
            rec = gpu_by_part.setdefault(pid, {"total": 0, "free": 0, "busy": 0})
            if isinstance(g.get("total"), int):
                rec["total"] += int(g["total"])
            if isinstance(g.get("free"), int):
                rec["free"] += int(g["free"])
            if isinstance(g.get("busy"), int):
                rec["busy"] += int(g["busy"])

        partitions_out: List[Dict[str, Any]] = []
        if self.compute_status_enabled:
            try:
                cs_payload = self.get_compute_status()
                cs_snap = cs_payload.get("snapshot") if isinstance(cs_payload, dict) else None
                sched = (
                    cs_snap.get("scheduler")
                    if isinstance(cs_snap, dict) and isinstance(cs_snap.get("scheduler"), dict)
                    else {}
                )
                for p in sched.get("partitions") or []:
                    if not isinstance(p, dict) or not p.get("id"):
                        continue
                    pid = str(p["id"])
                    tot_nodes = int(p.get("totalNodes") or 0)
                    on_nodes = int(p.get("onlineNodes") or 0)
                    tot_gpus = int(p.get("totalGpus") or 0)
                    idle_gpus = int(p.get("idleGpus") or 0)
                    alloc_gpus = int(p.get("allocGpus") or 0)
                    if tot_gpus == 0 and pid in gpu_by_part:
                        tot_gpus = gpu_by_part[pid]["total"]
                        idle_gpus = gpu_by_part[pid]["free"]
                        alloc_gpus = gpu_by_part[pid]["busy"]
                    raw_p_state = str(p.get("state") or "").strip().lower()
                    if raw_p_state in ("drain", "drained", "down", "inactive"):
                        p_state = raw_p_state
                    else:
                        p_state = "operational" if (tot_nodes == 0 or on_nodes > 0) else "unavailable"
                    partitions_out.append(
                        {
                            "id": pid,
                            "label": str(p.get("label") or pid),
                            "is_default": bool(p.get("isDefault", False)),
                            "is_subset_of": str(p["isSubsetOf"]) if p.get("isSubsetOf") else None,
                            "state": p_state,
                            "nodes_total": tot_nodes,
                            "nodes_online": on_nodes,
                            "cores_total": int(p.get("totalCores") or 0),
                            "cores_idle": int(p.get("idleCores") or 0),
                            "cores_alloc": int(p.get("allocCores") or 0),
                            "gpus_total": tot_gpus,
                            "gpus_idle": idle_gpus,
                            "gpus_alloc": alloc_gpus,
                            "jobs_running": int(p.get("runningJobs") or 0),
                            "jobs_pending": int(p.get("pendingJobs") or 0),
                        }
                    )
            except Exception:
                partitions_out = []

        default_cpu_part = str(ag_cfg.get("defaultCpuPartition") or "cpu").strip()
        bigmem_cpu_part = str(ag_cfg.get("bigmemCpuPartition") or "").strip() or None
        default_gpu_part = str(ag_cfg.get("defaultGpuPartition") or "gpu").strip()
        primary_gpu_parts = [
            str(x).strip()
            for x in (ag_cfg.get("primaryGpuPartitions") or [])
            if isinstance(x, str) and str(x).strip()
        ]
        specialized_gpu_parts = {
            str(x).strip()
            for x in (ag_cfg.get("specializedGpuPartitions") or [])
            if isinstance(x, str) and str(x).strip()
        }

        slurm_gpu_pools = [
            g for g in gpus_list if isinstance(g, dict) and g.get("mode") == "slurm" and g.get("partition")
        ]
        pools_with_free = [
            {
                "id": str(g["id"]),
                "label": str(g.get("label") or g["id"]),
                "partition": str(g["partition"]),
                "free": int(g.get("free") or 0),
                "total": int(g.get("total") or 0),
            }
            for g in slurm_gpu_pools
            if int(g.get("free") or 0) > 0
        ]
        pools_with_free.sort(key=lambda item: (item["partition"] in specialized_gpu_parts, -item["free"]))

        if primary_gpu_parts:
            primary_free = [p for p in pools_with_free if p["partition"] in primary_gpu_parts]
        else:
            primary_free = [p for p in pools_with_free if p["partition"] not in specialized_gpu_parts]

        best_specific_gpu: Optional[str] = None
        if primary_free:
            best_specific_gpu = max(primary_free, key=lambda item: item["free"])["partition"]
            recommended_gpu: Optional[str] = default_gpu_part or best_specific_gpu
        elif pools_with_free:
            best_specific_gpu = pools_with_free[0]["partition"]
            recommended_gpu = best_specific_gpu
        else:
            recommended_gpu = default_gpu_part or None

        storage_list = copy.deepcopy(pub.get("storage") or [])
        storage_warnings = [
            {
                "id": str(s.get("id") or ""),
                "label": str(s.get("label") or ""),
                "path_hint": str(s.get("path_hint") or ""),
                "used_pct": s.get("used_pct"),
                "avail_tib": s.get("avail_tib"),
                "level": str(s.get("level") or "warn"),
            }
            for s in storage_list
            if isinstance(s, dict) and s.get("level") in ("warn", "danger")
        ]

        contract_out: Dict[str, Any] = {}
        for key in (
            "portalUrl",
            "discovery",
            "entrypoints",
            "scheduler",
            "paths",
            "cliTools",
            "inferenceApi",
            "resourcePolicy",
            "guardrails",
        ):
            if key in ag_cfg and ag_cfg[key] is not None:
                contract_out[key] = copy.deepcopy(ag_cfg[key])

        raw_default_gpus = ag_cfg.get("defaultGpusPerJob", 1)
        default_gpus_per_job = (
            int(raw_default_gpus)
            if isinstance(raw_default_gpus, int) and not isinstance(raw_default_gpus, bool) and raw_default_gpus >= 1
            else 1
        )
        scale_out_policy = str(
            ag_cfg.get("scaleOutPolicy")
            or "Request minimum necessary resources (start with 0 GPU on cpu or 1 GPU smoke/benchmark; scale >1 GPU only when VRAM or measured >=75% scaling efficiency requires it) and release allocations immediately upon completion."
        ).strip()

        updated_at = (
            datetime.datetime.now(datetime.timezone.utc)
            .astimezone()
            .isoformat(timespec="seconds")
        )
        return {
            "ok": True,
            "schema_version": "opl-agent-status.v1",
            "status": str(pub.get("status") or "operational"),
            "status_label": str(pub.get("status_label") or ""),
            "cache_ttl_sec": int(round(self._agent_cache.ttl_sec)),
            "updated_at": updated_at,
            "recommendations": {
                "cpu_partition": default_cpu_part or None,
                "bigmem_cpu_partition": bigmem_cpu_part,
                "gpu_partition": recommended_gpu,
                "best_specific_gpu_partition": best_specific_gpu,
                "default_gpus_per_job": default_gpus_per_job,
                "scale_out_policy": scale_out_policy,
                "free_gpu_pools": pools_with_free,
                "storage_warnings": storage_warnings,
            },
            "cluster": copy.deepcopy(pub.get("cluster") or {}),
            "gpus": gpus_list,
            "partitions": partitions_out,
            "storage": storage_list,
            "services": copy.deepcopy(pub.get("services") or []),
            "contract": contract_out,
        }

    def _gather_promql_expressions(self) -> List[str]:
        exprs: List[str] = []
        banner = self._config.get("banner") or {}
        if banner.get("onlineNodesQuery"):
            exprs.append(str(banner["onlineNodesQuery"]))
        if banner.get("totalNodesQuery"):
            exprs.append(str(banner["totalNodesQuery"]))

        if self._capabilities.get("kpiSection", True):
            kpi_sec = self._config.get("kpiSection") or {}
            for card in kpi_sec.get("cards") or []:
                if not isinstance(card, dict):
                    continue
                hl = card.get("headline") or {}
                if hl.get("query"):
                    exprs.append(str(hl["query"]))
                cap = card.get("capacity") or {}
                if cap.get("query"):
                    exprs.append(str(cap["query"]))
                rw = card.get("rwSplit") or {}
                if rw.get("readQuery"):
                    exprs.append(str(rw["readQuery"]))
                if rw.get("writeQuery"):
                    exprs.append(str(rw["writeQuery"]))
                for pill in card.get("pills") or []:
                    if isinstance(pill, dict) and pill.get("query"):
                        exprs.append(str(pill["query"]))
        return exprs

    def _collect_snapshot(self) -> Dict[str, Any]:
        upstreams_cfg = self._config.get("upstreams") or {}
        services = probe_upstreams(upstreams_cfg)

        providers_cfg = self._config.get("providers") or {}
        prom_cfg = providers_cfg.get("prometheus") or {}
        am_cfg = providers_cfg.get("alertmanager") or {}

        prom_enabled = bool(prom_cfg.get("enabled") and prom_cfg.get("baseUrl"))
        am_enabled = bool(am_cfg.get("enabled") and am_cfg.get("baseUrl"))

        if "prometheus" in services and not services["prometheus"]["up"]:
            prom_reachable = False
        else:
            prom_reachable = prom_enabled

        if "alertmanager" in services and not services["alertmanager"]["up"]:
            am_reachable = False
        else:
            am_reachable = am_enabled

        exprs = self._gather_promql_expressions() if prom_reachable else []
        prom_values: Dict[str, Optional[float]] = {}
        prom_alerts: Optional[List[Dict[str, Any]]] = None
        am_alerts: Optional[List[Dict[str, Any]]] = None
        prom_timeout = float(prom_cfg.get("timeoutSec", 2.5))
        am_timeout = float(am_cfg.get("timeoutSec", 2.5))
        prom_abort = threading.Event()

        def _fetch_prom_alerts() -> Optional[List[Dict[str, Any]]]:
            try:
                return self._prom.fetch_firing_alerts(str(prom_cfg["baseUrl"]), prom_timeout)
            except (socket.timeout, TimeoutError, ConnectionRefusedError):
                prom_abort.set()
                return None
            except Exception:
                return None

        tasks: List[Tuple[str, Any]] = []
        if prom_reachable and exprs:
            tasks.append(
                (
                    "metrics",
                    lambda: self._prom.query_many(
                        str(prom_cfg["baseUrl"]),
                        exprs,
                        prom_timeout,
                        abort_event=prom_abort,
                    ),
                )
            )
        if prom_reachable:
            tasks.append(("prom_alerts", _fetch_prom_alerts))
        if am_reachable:
            tasks.append(
                ("am_alerts", lambda: self._am.fetch_alerts(str(am_cfg["baseUrl"]), am_timeout))
            )

        results_map: Dict[str, Any] = {}
        if len(tasks) == 1:
            key, fn = tasks[0]
            try:
                results_map[key] = fn()
            except Exception:
                results_map[key] = None
        elif len(tasks) > 1:
            with concurrent.futures.ThreadPoolExecutor(max_workers=len(tasks)) as pool:
                futs = {pool.submit(fn): key for key, fn in tasks}
                for fut in concurrent.futures.as_completed(futs):
                    key = futs[fut]
                    try:
                        results_map[key] = fut.result()
                    except Exception:
                        results_map[key] = None

        if isinstance(results_map.get("metrics"), dict):
            prom_values = results_map["metrics"]
        if results_map.get("prom_alerts") is not None:
            prom_alerts = results_map["prom_alerts"]
        if results_map.get("am_alerts") is not None:
            am_alerts = results_map["am_alerts"]

        alerts_payload = correlate_alerts(
            prom_alerts=prom_alerts,
            am_alerts=am_alerts,
            alerts_cfg=self._config.get("alerts") or {},
            capabilities=self._capabilities,
        )
        updated_at = (
            datetime.datetime.now(datetime.timezone.utc)
            .astimezone()
            .isoformat(timespec="seconds")
        )
        alerts_payload["updated_at"] = updated_at

        kpis = self._evaluate_kpis(prom_values)
        nodes = self._evaluate_nodes(prom_values)
        portal_state, tunnel_ok, banner_title = self._evaluate_state_machine(
            services, alerts_payload["counts"], prom_alerts is not None or am_alerts is not None
        )

        counts = alerts_payload["counts"]
        firing_count = counts["total"] if (prom_alerts is not None or am_alerts is not None) else None

        summary = {
            "ok": True,
            "portal_state": portal_state,
            "tunnel_ok": tunnel_ok,
            "banner_title": banner_title,
            "services": services,
            "nodes": nodes,
            "alert_counts": counts,
            "kpis": kpis,
            "metrics": {
                "online_nodes": nodes["online"],
                "total_nodes": nodes["total"],
                "firing_alerts": firing_count,
            },
            "updated_at": updated_at,
        }
        return {"summary": summary, "alerts": alerts_payload}

    def _evaluate_nodes(
        self, prom_values: Dict[str, Optional[float]]
    ) -> Dict[str, Optional[int]]:
        banner = self._config.get("banner") or {}
        online_q = banner.get("onlineNodesQuery")
        total_q = banner.get("totalNodesQuery")
        fallback_tot = banner.get("fallbackTotalNodes")

        online_raw = prom_values.get(str(online_q)) if online_q else None
        total_raw = prom_values.get(str(total_q)) if total_q else None

        online = round(online_raw) if online_raw is not None else None
        if total_raw is not None and total_raw > 0:
            total: Optional[int] = round(total_raw)
        elif isinstance(fallback_tot, int):
            total = fallback_tot
        else:
            total = None
        return {"online": online, "total": total}

    def _evaluate_kpis(
        self, prom_values: Dict[str, Optional[float]]
    ) -> Dict[str, Dict[str, Any]]:
        out: Dict[str, Dict[str, Any]] = {}
        if not self._capabilities.get("kpiSection", True):
            return out
        kpi_sec = self._config.get("kpiSection") or {}
        for card in kpi_sec.get("cards") or []:
            if not isinstance(card, dict) or not card.get("id"):
                continue
            cid = str(card["id"])
            rw = card.get("rwSplit") or {}
            r_val = prom_values.get(str(rw["readQuery"])) if rw.get("readQuery") else None
            w_val = prom_values.get(str(rw["writeQuery"])) if rw.get("writeQuery") else None

            hl = card.get("headline") or {}
            if hl.get("query"):
                headline_val = prom_values.get(str(hl["query"]))
            elif hl.get("mode") == "sum_rw":
                if r_val is None and w_val is None:
                    headline_val = None
                else:
                    headline_val = (r_val or 0.0) + (w_val or 0.0)
            else:
                headline_val = None

            cap = card.get("capacity") or {}
            cap_val = prom_values.get(str(cap["query"])) if cap.get("query") else None

            pills_out: Dict[str, Optional[float]] = {}
            for pill in card.get("pills") or []:
                if isinstance(pill, dict) and pill.get("id") and pill.get("query"):
                    pills_out[str(pill["id"])] = prom_values.get(str(pill["query"]))

            out[cid] = {
                "headline": headline_val,
                "capacity": cap_val,
                "read": r_val,
                "write": w_val,
                "pills": pills_out,
            }
        return out

    def _evaluate_state_machine(
        self,
        services: Dict[str, Dict[str, Any]],
        counts: Dict[str, int],
        has_alert_source: bool,
    ) -> tuple[str, bool, str]:
        banner = self._config.get("banner") or {}
        all_svcs = list(services.values())
        any_up = any(s.get("up") for s in all_svcs) if all_svcs else True
        req_down = [s for s in all_svcs if s.get("required", True) and not s.get("up")]

        if all_svcs and not any_up:
            title = str(
                banner.get("outageTitle") or "上游隧道重连中（请检查 VPN 或 SSH 转发）"
            )
            return "outage", False, title

        if req_down:
            down_names = ", ".join(f"{s['label']}(:{s['port']})" for s in req_down)
            tpl = str(
                banner.get("partialTunnelTitle")
                or "部分上游转发端口未连通：{downList}"
            )
            title = tpl.replace("{downCount}", str(len(req_down))).replace(
                "{downList}", down_names
            )
            return "partial_tunnel", True, title

        if has_alert_source and counts["total"] > 0:
            total = counts["total"]
            act = counts["actionable"]
            act_crit = counts["actionableCritical"]
            acked = counts["acknowledged"]

            if act_crit > 0:
                tpl = str(
                    banner.get("criticalAlertTitle")
                    or "检测到 {total} 项活跃告警（含 {actionableCritical} 项待处置严重故障）"
                )
                return "critical", True, self._fmt_alert_title(tpl, counts)

            if act > 0 and acked > 0:
                tpl = str(
                    banner.get("mixedAlertTitle")
                    or "检测到 {total} 项活跃告警（{actionable} 项待处置 · {acknowledged} 项已知维保/维护）"
                )
            elif act == 0:
                tpl = str(
                    banner.get("allAckedAlertTitle")
                    or "当前 {total} 项活跃告警均已纳入已知维保/维护跟踪"
                )
            else:
                tpl = str(
                    banner.get("warningAlertTitle")
                    or "检测到 {total} 项活跃集群告警"
                )
            return "degraded", True, self._fmt_alert_title(tpl, counts)

        ok_title = str(banner.get("operationalTitle") or "集群与存储通道运行正常")
        return "operational", True, ok_title

    @staticmethod
    def _fmt_alert_title(tpl: str, counts: Dict[str, int]) -> str:
        out = tpl
        for k, v in counts.items():
            out = out.replace("{" + k + "}", str(v))
        return out

    def _find_view(self, view_id: str) -> Optional[Dict[str, Any]]:
        for v in self._config.get("views") or []:
            if isinstance(v, dict) and str(v.get("id")) == view_id:
                return v
        return None

    def get_metrics_dashboard_bundle(
        self,
        view_id: str,
        range_key: Optional[str] = None,
        is_admin: bool = True,
    ) -> Tuple[int, Optional[Dict[str, Any]], str]:
        view = self._find_view(view_id)
        vkind = str(view.get("kind") or "") if isinstance(view, dict) else ""
        if not view or vkind not in ("metrics-dashboard", "llm-status"):
            return 404, None, "dashboard not found"
        if vkind == "metrics-dashboard" and not self._capabilities.get("metricsDashboards", True):
            return 404, None, "metrics dashboards disabled"
        if vkind == "llm-status" and not self._capabilities.get("llmStatus", True):
            return 404, None, "llm status disabled"
        admin_flag = bool(is_admin)
        if view.get("adminOnly") and not admin_flag:
            return 403, None, "admin required"
        defn = self._dashboard_defs.get(view_id)
        if defn is None:
            return 404, None, "dashboard definition not loaded"
        prom_cfg = (self._config.get("providers") or {}).get("prometheus") or {}
        if not (prom_cfg.get("enabled") and prom_cfg.get("baseUrl")):
            return 503, None, "prometheus provider unavailable"

        resolved_range, _, _ = resolve_range_spec(
            range_key, fallback=str(defn.get("defaultRange") or "1h")
        )
        cache_key = f"md:{view_id}:{resolved_range}"
        base_url = str(prom_cfg["baseUrl"])
        timeout = max(5.0, float(prom_cfg.get("timeoutSec", 4.0)))

        def _compute() -> Dict[str, Any]:
            payload = evaluate_metrics_dashboard(
                defn, self._prom, base_url, range_key=resolved_range, timeout=timeout
            )
            payload["viewId"] = view_id
            payload["updated_at"] = (
                datetime.datetime.now(datetime.timezone.utc)
                .astimezone()
                .isoformat(timespec="seconds")
            )
            return payload

        raw_gen, raw_payload = self._metrics_cache.get_or_compute_with_gen(cache_key, _compute)
        bkey = (view_id, resolved_range, admin_flag)
        with self._bundle_lock:
            cached = self._metrics_bundles.get(bkey)
            if cached is not None and cached[0] == raw_gen:
                return 200, cached[1], ""
        projected = filter_dashboard_for_viewer(raw_payload, is_admin=admin_flag)
        etag_basis = {
            "role": "a" if admin_flag else "v",
            **{k: v for k, v in projected.items() if k not in ("updated_at", "start", "end")},
        }
        bundle = self._encode_http_bundle(projected, etag_basis)
        with self._bundle_lock:
            if len(self._metrics_bundles) >= 36:
                self._metrics_bundles.clear()
            self._metrics_bundles[bkey] = (raw_gen, bundle)
        return 200, bundle, ""

    def _invalidate_snapshot_cache(self) -> None:
        self._cache.invalidate("snapshot")
        with self._bundle_lock:
            self._summary_bundle = None
            self._alerts_bundle = None

    def get_silences_payload(self) -> Tuple[int, Dict[str, Any]]:
        if not self._capabilities.get("alertsConsole", True):
            return 404, {"ok": False, "error": "alerts console disabled"}
        am_cfg = (self._config.get("providers") or {}).get("alertmanager") or {}
        if not (am_cfg.get("enabled") and am_cfg.get("baseUrl")):
            return 503, {"ok": False, "error": "alertmanager provider unavailable"}
        try:
            raw_list = self._am.fetch_silences(
                str(am_cfg["baseUrl"]), timeout=float(am_cfg.get("timeoutSec", 4.0))
            )
        except Exception as exc:
            return 502, {"ok": False, "error": f"failed to fetch silences: {exc}"}

        state_order = {"active": 0, "pending": 1, "expired": 2}
        raw_list.sort(
            key=lambda s: (
                state_order.get(str((s.get("status") or {}).get("state") or "expired"), 3),
                str(s.get("endsAt") or ""),
            )
        )
        return 200, {
            "ok": True,
            "silences": raw_list,
            "updated_at": (
                datetime.datetime.now(datetime.timezone.utc)
                .astimezone()
                .isoformat(timespec="seconds")
            ),
        }

    def create_silence(self, body: Any, actor: str = "admin") -> Tuple[int, Dict[str, Any]]:
        if not self._capabilities.get("alertsConsole", True):
            return 404, {"ok": False, "error": "alerts console disabled"}
        am_cfg = (self._config.get("providers") or {}).get("alertmanager") or {}
        if not (am_cfg.get("enabled") and am_cfg.get("baseUrl")):
            return 503, {"ok": False, "error": "alertmanager provider unavailable"}
        if not isinstance(body, dict):
            return 400, {"ok": False, "error": "request body must be a JSON object"}

        raw_matchers = body.get("matchers")
        if not isinstance(raw_matchers, list) or len(raw_matchers) == 0:
            return 400, {"ok": False, "error": "at least one matcher is required"}
        norm_matchers: List[Dict[str, Any]] = []
        for idx, m in enumerate(raw_matchers):
            if not isinstance(m, dict):
                return 400, {"ok": False, "error": f"matcher[{idx}] must be an object"}
            name = str(m.get("name") or "").strip()
            value = str(m.get("value") if m.get("value") is not None else "")
            if not name:
                return 400, {"ok": False, "error": f"matcher[{idx}].name is required"}
            is_regex = bool(m.get("isRegex", False))
            is_equal = bool(m.get("isEqual", True))
            norm_matchers.append(
                {
                    "name": name,
                    "value": value,
                    "isRegex": is_regex,
                    "isEqual": is_equal,
                }
            )

        comment = str(body.get("comment") or "").strip()
        if not comment:
            return 400, {"ok": False, "error": "comment is required"}
        created_by = str(body.get("createdBy") or actor or "admin").strip() or "admin"

        now_utc = datetime.datetime.now(datetime.timezone.utc)
        raw_starts = str(body.get("startsAt") or "").strip()
        raw_ends = str(body.get("endsAt") or "").strip()
        duration_sec = body.get("durationSec")

        def _parse_iso(val: str) -> Optional[datetime.datetime]:
            text = val.strip()
            if text.endswith("Z"):
                text = text[:-1] + "+00:00"
            try:
                dt = datetime.datetime.fromisoformat(text)
                return dt if dt.tzinfo else dt.replace(tzinfo=datetime.timezone.utc)
            except ValueError:
                return None

        starts_dt = _parse_iso(raw_starts) if raw_starts else now_utc
        if starts_dt is None:
            return 400, {"ok": False, "error": "invalid startsAt timestamp"}

        if raw_ends:
            ends_dt = _parse_iso(raw_ends)
            if ends_dt is None:
                return 400, {"ok": False, "error": "invalid endsAt timestamp"}
        elif isinstance(duration_sec, (int, float)) and not isinstance(duration_sec, bool) and duration_sec > 0:
            clamped = max(60.0, min(365 * 86400.0, float(duration_sec)))
            ends_dt = starts_dt + datetime.timedelta(seconds=clamped)
        else:
            ends_dt = starts_dt + datetime.timedelta(hours=2)

        if ends_dt <= starts_dt:
            return 400, {"ok": False, "error": "endsAt must be after startsAt"}

        am_payload: Dict[str, Any] = {
            "matchers": norm_matchers,
            "startsAt": starts_dt.astimezone(datetime.timezone.utc).isoformat().replace("+00:00", "Z"),
            "endsAt": ends_dt.astimezone(datetime.timezone.utc).isoformat().replace("+00:00", "Z"),
            "createdBy": created_by[:120],
            "comment": comment[:500],
        }
        try:
            resp = self._am.create_silence(
                str(am_cfg["baseUrl"]), am_payload, timeout=float(am_cfg.get("timeoutSec", 4.0))
            )
        except Exception as exc:
            return 502, {"ok": False, "error": f"failed to create silence: {exc}"}

        self._invalidate_snapshot_cache()
        return 200, {"ok": True, "silenceID": str(resp.get("silenceID") or "")}

    def delete_silence(self, silence_id: str) -> Tuple[int, Dict[str, Any]]:
        if not self._capabilities.get("alertsConsole", True):
            return 404, {"ok": False, "error": "alerts console disabled"}
        am_cfg = (self._config.get("providers") or {}).get("alertmanager") or {}
        if not (am_cfg.get("enabled") and am_cfg.get("baseUrl")):
            return 503, {"ok": False, "error": "alertmanager provider unavailable"}
        try:
            self._am.delete_silence(
                str(am_cfg["baseUrl"]), silence_id, timeout=float(am_cfg.get("timeoutSec", 4.0))
            )
        except ValueError as exc:
            return 400, {"ok": False, "error": str(exc)}
        except Exception as exc:
            return 502, {"ok": False, "error": f"failed to delete silence: {exc}"}

        self._invalidate_snapshot_cache()
        return 200, {"ok": True, "silenceID": str(silence_id).strip()}

    def run_promql_query(self, expr: str) -> Tuple[int, Dict[str, Any]]:
        if not self._capabilities.get("promqlConsole", True):
            return 404, {"ok": False, "error": "promql console disabled"}
        q = str(expr or "").strip()
        if not q:
            return 400, {"ok": False, "error": "expr is required"}
        if len(q) > 2048:
            return 400, {"ok": False, "error": "expr exceeds 2048 characters"}
        prom_cfg = (self._config.get("providers") or {}).get("prometheus") or {}
        if not (prom_cfg.get("enabled") and prom_cfg.get("baseUrl")):
            return 503, {"ok": False, "error": "prometheus provider unavailable"}
        try:
            res = self._prom.query_instant_raw(
                str(prom_cfg["baseUrl"]), q, timeout=max(5.0, float(prom_cfg.get("timeoutSec", 4.0)))
            )
        except Exception as exc:
            return 502, {"ok": False, "error": f"prometheus request failed: {exc}"}
        return 200, {"ok": res.get("status") == "success", "mode": "instant", "query": q, **res}

    def run_promql_range(self, expr: str, range_key: Optional[str] = None) -> Tuple[int, Dict[str, Any]]:
        if not self._capabilities.get("promqlConsole", True):
            return 404, {"ok": False, "error": "promql console disabled"}
        q = str(expr or "").strip()
        if not q:
            return 400, {"ok": False, "error": "expr is required"}
        if len(q) > 2048:
            return 400, {"ok": False, "error": "expr exceeds 2048 characters"}
        prom_cfg = (self._config.get("providers") or {}).get("prometheus") or {}
        if not (prom_cfg.get("enabled") and prom_cfg.get("baseUrl")):
            return 503, {"ok": False, "error": "prometheus provider unavailable"}
        import math as _math
        import time as _time

        resolved_range, duration_sec, step_sec = resolve_range_spec(range_key, fallback="1h")
        end_ts = _math.floor(_time.time() / step_sec) * step_sec
        start_ts = end_ts - duration_sec
        try:
            res = self._prom.query_range_raw(
                str(prom_cfg["baseUrl"]),
                q,
                start=start_ts,
                end=end_ts,
                step=step_sec,
                timeout=max(6.0, float(prom_cfg.get("timeoutSec", 4.0))),
            )
        except Exception as exc:
            return 502, {"ok": False, "error": f"prometheus range request failed: {exc}"}
        return 200, {
            "ok": res.get("status") == "success",
            "mode": "range",
            "query": q,
            "range": resolved_range,
            "start": start_ts,
            "end": end_ts,
            "step": step_sec,
            **res,
        }

    def get_metric_names(self) -> Tuple[int, Dict[str, Any]]:
        if not self._capabilities.get("promqlConsole", True):
            return 404, {"ok": False, "error": "promql console disabled"}
        prom_cfg = (self._config.get("providers") or {}).get("prometheus") or {}
        if not (prom_cfg.get("enabled") and prom_cfg.get("baseUrl")):
            return 503, {"ok": False, "error": "prometheus provider unavailable"}
        try:
            names = self._metric_names_cache.get_or_compute(
                "metric_names",
                lambda: self._prom.list_metric_names(
                    str(prom_cfg["baseUrl"]), timeout=max(3.0, float(prom_cfg.get("timeoutSec", 3.0)))
                ),
            )
        except Exception as exc:
            return 502, {"ok": False, "error": f"failed to list metric names: {exc}"}
        return 200, {"ok": True, "metrics": names}
