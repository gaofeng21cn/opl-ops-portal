from __future__ import annotations

import concurrent.futures
import datetime
import json
from pathlib import Path
from typing import Any, Dict, List, Optional

from .cache import SnapshotCache
from .http_pool import BoundedHttpJsonPool
from .providers.alertmanager import AlertmanagerProvider, correlate_alerts
from .providers.prometheus import PrometheusProvider
from .providers.tcp_probe import probe_upstreams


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
        self._compute_cache = SnapshotCache(
            ttl_sec=float(capabilities.get("computeStatusCacheTtlSec", 15.0)),
            max_entries=4,
        )

    @property
    def public_overview_enabled(self) -> bool:
        pub = self._config.get("publicOverview")
        return bool(self._capabilities.get("publicOverview", True) and isinstance(pub, dict) and pub)

    @property
    def infra_map_enabled(self) -> bool:
        im = self._config.get("infraMap")
        if not self._capabilities.get("infraMap", True) or not isinstance(im, dict):
            return False
        return bool(im.get("racks") or im.get("switches") or im.get("nodes"))

    @property
    def compute_status_enabled(self) -> bool:
        if not self._capabilities.get("computeStatus", True):
            return False
        cs_prov = (self._config.get("providers") or {}).get("computeStatus") or {}
        if isinstance(cs_prov, dict) and cs_prov.get("enabled") and (cs_prov.get("url") or cs_prov.get("filePath")):
            return True
        return any(
            isinstance(v, dict) and v.get("kind") == "compute-status"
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

    def get_summary(self) -> Dict[str, Any]:
        snap = self._cache.get_or_compute("snapshot", self._collect_snapshot)
        return snap["summary"]

    def get_alerts(self) -> Dict[str, Any]:
        snap = self._cache.get_or_compute("snapshot", self._collect_snapshot)
        return snap["alerts"]

    def get_infra_telemetry(self) -> Dict[str, Any]:
        return self._cache.get_or_compute("infra_telemetry", self._collect_infra_telemetry)

    def get_public_overview(self) -> Dict[str, Any]:
        return self._public_cache.get_or_compute("public_overview", self._collect_public_overview)

    def get_compute_status(self) -> Dict[str, Any]:
        return self._compute_cache.get_or_compute("compute_status", self._collect_compute_status)

    def _collect_compute_status(self) -> Dict[str, Any]:
        providers_cfg = self._config.get("providers") or {}
        cs_prov = providers_cfg.get("computeStatus") or {}
        if not isinstance(cs_prov, dict):
            cs_prov = {}

        url = str(cs_prov.get("url") or "").strip()
        file_path = str(cs_prov.get("filePath") or "").strip()
        timeout_sec = float(cs_prov.get("timeoutSec", 3.5))
        stale_threshold_sec = float(cs_prov.get("staleThresholdSec", 600.0))

        now_utc = datetime.datetime.now(datetime.timezone.utc)
        updated_at = now_utc.astimezone().isoformat(timespec="seconds")

        raw_payload: Optional[Dict[str, Any]] = None
        source_kind = "none"
        last_error = ""

        if cs_prov.get("enabled", bool(url or file_path)):
            if url:
                try:
                    fetched = self._http_pool.get_json(url, timeout=timeout_sec)
                    if isinstance(fetched, dict):
                        raw_payload = fetched
                        source_kind = "url"
                    else:
                        last_error = "Upstream compute snapshot root is not a JSON object"
                except Exception as exc:
                    last_error = str(exc)[:160]

            if raw_payload is None and file_path:
                try:
                    p = Path(file_path)
                    if p.is_file():
                        st_size = p.stat().st_size
                        if st_size > 8 * 1024 * 1024:
                            last_error = "Local compute snapshot file exceeds 8 MiB limit"
                        else:
                            parsed = json.loads(p.read_text(encoding="utf-8"))
                            if isinstance(parsed, dict):
                                raw_payload = parsed
                                source_kind = "file"
                            else:
                                last_error = "Local compute snapshot root is not a JSON object"
                    elif not last_error:
                        last_error = "Compute snapshot file not yet generated"
                except Exception as exc:
                    if not last_error:
                        last_error = str(exc)[:160]
        else:
            last_error = "Compute status provider not configured"

        if raw_payload is None:
            return {
                "ok": True,
                "available": False,
                "source": "none",
                "updated_at": updated_at,
                "collected_at": None,
                "collector_host": "",
                "age_sec": None,
                "stale_threshold_sec": stale_threshold_sec,
                "is_stale": False,
                "error": last_error or "Compute snapshot temporarily unavailable",
                "snapshot": None,
            }

        collected_at_raw = str(raw_payload.get("collectedAt") or "").strip()
        age_sec: Optional[float] = None
        is_stale = False
        if collected_at_raw:
            try:
                iso_norm = (
                    collected_at_raw[:-1] + "+00:00"
                    if collected_at_raw.endswith("Z")
                    else collected_at_raw
                )
                dt_parsed = datetime.datetime.fromisoformat(iso_norm)
                if dt_parsed.tzinfo is None:
                    dt_parsed = dt_parsed.replace(tzinfo=datetime.timezone.utc)
                age_sec = round(max(0.0, (now_utc - dt_parsed.astimezone(datetime.timezone.utc)).total_seconds()), 1)
                is_stale = age_sec > stale_threshold_sec
            except ValueError:
                age_sec = None

        raw_hosts = raw_payload.get("pveHosts")
        pve_hosts = [h for h in raw_hosts if isinstance(h, dict)] if isinstance(raw_hosts, list) else []

        raw_vols = raw_payload.get("storageVolumes")
        storage_volumes = [v for v in raw_vols if isinstance(v, dict)] if isinstance(raw_vols, list) else []

        raw_users = raw_payload.get("userResources")
        user_resources = [u for u in raw_users if isinstance(u, dict)] if isinstance(raw_users, list) else []

        raw_cloud_cost = raw_payload.get("cloudCost")
        cloud_cost = raw_cloud_cost if isinstance(raw_cloud_cost, dict) else None

        raw_local_nodes = raw_payload.get("localNodes")
        local_nodes = [n for n in raw_local_nodes if isinstance(n, dict)] if isinstance(raw_local_nodes, list) else []

        foundation_services: List[Dict[str, Any]] = []
        node_slurm: Dict[str, str] = {}
        for ln in local_nodes:
            if ln.get("category") == "service":
                foundation_services.append(
                    {
                        "id": str(ln.get("id") or ""),
                        "name": str(ln.get("name") or ""),
                        "ip": str(ln.get("ip") or ""),
                        "ok": bool(ln.get("ok", True)),
                        "state": str(ln.get("state") or "operational"),
                        "summary": str(ln.get("summary") or ""),
                        "metrics": ln.get("metrics") if isinstance(ln.get("metrics"), dict) else {},
                    }
                )
            nid = str(ln.get("id") or "").strip()
            metrics = ln.get("metrics")
            if nid and isinstance(metrics, dict):
                slurm_val = metrics.get("Slurm 调度") or metrics.get("Slurm")
                if isinstance(slurm_val, str) and slurm_val.strip():
                    node_slurm[nid] = slurm_val.strip()

        return {
            "ok": True,
            "available": True,
            "source": source_kind,
            "updated_at": updated_at,
            "collected_at": collected_at_raw or None,
            "collector_host": str(raw_payload.get("collectorHost") or ""),
            "age_sec": age_sec,
            "stale_threshold_sec": stale_threshold_sec,
            "is_stale": is_stale,
            "snapshot": {
                "pveHosts": pve_hosts,
                "storageVolumes": storage_volumes,
                "userResources": user_resources,
                "foundationServices": foundation_services,
                "nodeSlurm": node_slurm,
                "cloudCost": cloud_cost,
            },
        }

    def _collect_infra_telemetry(self) -> Dict[str, Any]:
        im = self._config.get("infraMap") or {}
        telem_cfg = im.get("telemetry") if isinstance(im.get("telemetry"), dict) else {}
        node_lbl = str(telem_cfg.get("nodeLabel") or "node")
        dev_lbl = str(telem_cfg.get("deviceLabel") or "device")
        bond_lbl = str(telem_cfg.get("bondLabel") or "bond")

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
                    "interfaces": {},
                },
            )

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

        for nrec in nodes_out.values():
            if nrec["up"] is not None:
                nodes_monitored += 1
                if nrec["up"]:
                    nodes_online += 1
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
            for key in ("totalQuery", "freeQuery", "utilPctQuery", "vramUsedPctQuery"):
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

        # 2. GPU summary
        gpus_out: List[Dict[str, Any]] = []
        for g in pub_cfg.get("gpus") or []:
            if not isinstance(g, dict) or not g.get("id"):
                continue
            mode = str(g.get("mode") or "slurm")
            total = self._opt_int(qval(g.get("totalQuery")))
            if mode == "inference":
                free = None
                busy = None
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

        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            fut_metrics = (
                pool.submit(
                    self._prom.query_many,
                    str(prom_cfg["baseUrl"]),
                    exprs,
                    float(prom_cfg.get("timeoutSec", 2.5)),
                )
                if prom_reachable and exprs
                else None
            )
            fut_prom_alerts = (
                pool.submit(
                    self._prom.fetch_firing_alerts,
                    str(prom_cfg["baseUrl"]),
                    float(prom_cfg.get("timeoutSec", 2.5)),
                )
                if prom_reachable
                else None
            )
            fut_am_alerts = (
                pool.submit(
                    self._am.fetch_alerts,
                    str(am_cfg["baseUrl"]),
                    float(am_cfg.get("timeoutSec", 2.5)),
                )
                if am_reachable
                else None
            )

            if fut_metrics is not None:
                try:
                    prom_values = fut_metrics.result()
                except Exception:
                    prom_values = {}
            if fut_prom_alerts is not None:
                try:
                    prom_alerts = fut_prom_alerts.result()
                except Exception:
                    prom_alerts = None
            if fut_am_alerts is not None:
                try:
                    am_alerts = fut_am_alerts.result()
                except Exception:
                    am_alerts = None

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
