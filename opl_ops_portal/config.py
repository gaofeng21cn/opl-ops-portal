from __future__ import annotations

import copy
import json
import os
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

from .metrics_dashboard import parse_dashboard_definition

PACKAGE_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CONFIG_PATH = PACKAGE_ROOT / "config" / "portal.config.json"
FALLBACK_EXAMPLE_PATH = PACKAGE_ROOT / "config" / "portal.example.json"
DEFAULT_CAPABILITIES_PATH = PACKAGE_ROOT / "config" / "capabilities.config.json"
FALLBACK_CAPABILITIES_EXAMPLE = PACKAGE_ROOT / "config" / "capabilities.example.json"

DEFAULT_CAPABILITIES: Dict[str, Any] = {
    "appSwitcher": True,
    "nativeAlertDrawer": True,
    "kpiSection": True,
    "serviceMatrix": True,
    "alertDeduplication": True,
    "knownIssueAnnotations": True,
    "offlineFrameGuard": True,
    "publicOverview": True,
    "agentStatus": True,
    "infraMap": True,
    "computeStatus": True,
    "llmStatus": True,
    "diskFleet": True,
    "opticalFleet": True,
    "metricsDashboards": True,
    "alertsConsole": True,
    "promqlConsole": True,
    "snapshotCacheTtlSec": 2.5,
    "publicOverviewCacheTtlSec": 30.0,
    "agentStatusCacheTtlSec": 30.0,
    "computeStatusCacheTtlSec": 15.0,
    "llmStatusCacheTtlSec": 10.0,
    "costLedgerCacheTtlSec": 30.0,
    "diskFleetCacheTtlSec": 10.0,
    "opticalFleetCacheTtlSec": 10.0,
    "metricsDashboardCacheTtlSec": 15.0,
}

VALID_VIEW_KINDS = {
    "native",
    "iframe",
    "infra-map",
    "compute-status",
    "llm-status",
    "metrics-dashboard",
    "alerts-console",
    "promql-console",
}


class ConfigValidationError(ValueError):
    """Raised when declarative portal or capabilities JSON violates schema invariants."""


def validate_infra_map(infra: Any) -> Dict[str, Any]:
    if not isinstance(infra, dict):
        raise ConfigValidationError("'infraMap' must be a JSON object.")
    if not infra:
        return {}

    out = copy.deepcopy(infra)
    for list_key in ("racks", "switches", "nodes", "groups", "planes"):
        if list_key in out and not isinstance(out[list_key], list):
            raise ConfigValidationError(f"'infraMap.{list_key}' must be an array when provided.")

    seen_racks: Dict[str, int] = {}
    for rack in out.get("racks") or []:
        if not isinstance(rack, dict) or not rack.get("id"):
            raise ConfigValidationError("Each entry in 'infraMap.racks' must be an object with a non-empty 'id'.")
        rid = str(rack["id"])
        if rid in seen_racks:
            raise ConfigValidationError(f"Duplicate rack id '{rid}' in 'infraMap.racks'.")
        total_u = rack.get("totalU", 42)
        if not isinstance(total_u, int) or isinstance(total_u, bool) or not (1 <= total_u <= 60):
            raise ConfigValidationError(f"Rack '{rid}' totalU must be an integer between 1 and 60.")
        rack["totalU"] = total_u
        seen_racks[rid] = total_u

    rack_occupancy: Dict[Tuple[str, int, str], str] = {}

    def _check_rack_u_placement(entity_id: str, item: Dict[str, Any]) -> Tuple[Optional[int], Optional[int]]:
        if "uStart" not in item and "uEnd" not in item:
            return None, None
        raw_u_start = item.get("uStart")
        raw_u_end = item.get("uEnd", raw_u_start)
        if (
            not isinstance(raw_u_start, int)
            or isinstance(raw_u_start, bool)
            or not isinstance(raw_u_end, int)
            or isinstance(raw_u_end, bool)
        ):
            raise ConfigValidationError(f"Device '{entity_id}' uStart/uEnd must be integers when provided.")
        if raw_u_start == 0 and raw_u_end == 0:
            return 0, 0
        if raw_u_start < 1 or raw_u_end < raw_u_start:
            raise ConfigValidationError(
                f"Device '{entity_id}' has invalid U range {raw_u_start}..{raw_u_end} (expected 1 <= uStart <= uEnd)."
            )
        rack_id = str(item.get("rackId") or "").strip()
        if rack_id and rack_id in seen_racks:
            max_u = seen_racks[rack_id]
            if raw_u_end > max_u:
                raise ConfigValidationError(
                    f"Device '{entity_id}' U range {raw_u_start}..{raw_u_end} exceeds rack '{rack_id}' totalU ({max_u})."
                )
            if not item.get("provisionalU"):
                side = str(item.get("slotSide") or "").strip().lower()
                sides = (side,) if side in ("left", "right") else ("left", "right")
                for u_pos in range(raw_u_start, raw_u_end + 1):
                    for s_key in sides:
                        occ_key = (rack_id, u_pos, s_key)
                        prev = rack_occupancy.get(occ_key)
                        if prev and prev != entity_id:
                            raise ConfigValidationError(
                                f"Rack '{rack_id}' U{u_pos} ({s_key}) collision between '{prev}' and '{entity_id}'."
                            )
                        rack_occupancy[occ_key] = entity_id
        return raw_u_start, raw_u_end

    seen_entities = set()
    for sw in out.get("switches") or []:
        if not isinstance(sw, dict) or not sw.get("id"):
            raise ConfigValidationError("Each entry in 'infraMap.switches' must be an object with a non-empty 'id'.")
        sid = str(sw["id"])
        if sid in seen_entities:
            raise ConfigValidationError(f"Duplicate switch/device id '{sid}' in 'infraMap'.")
        seen_entities.add(sid)
        _check_rack_u_placement(sid, sw)

    for node in out.get("nodes") or []:
        if not isinstance(node, dict) or not node.get("id"):
            raise ConfigValidationError("Each entry in 'infraMap.nodes' must be an object with a non-empty 'id'.")
        nid = str(node["id"])
        if nid in seen_entities:
            raise ConfigValidationError(f"Duplicate node/device id '{nid}' in 'infraMap'.")
        seen_entities.add(nid)
        n_u_start, n_u_end = _check_rack_u_placement(nid, node)

        if "enclosures" in node and node["enclosures"] is not None:
            encs = node["enclosures"]
            if not isinstance(encs, list):
                raise ConfigValidationError(f"Node '{nid}' enclosures must be an array when provided.")
            enc_occupied_u: Dict[int, str] = {}
            for idx, enc in enumerate(encs):
                if not isinstance(enc, dict) or not str(enc.get("id") or "").strip():
                    raise ConfigValidationError(
                        f"Node '{nid}' enclosures[{idx}] must be an object with a non-empty 'id'."
                    )
                eid = str(enc["id"]).strip()
                if eid in seen_entities:
                    raise ConfigValidationError(f"Duplicate enclosure/device id '{eid}' on node '{nid}'.")
                seen_entities.add(eid)
                eu_start = enc.get("uStart")
                eu_end = enc.get("uEnd", eu_start)
                if (
                    not isinstance(eu_start, int)
                    or isinstance(eu_start, bool)
                    or not isinstance(eu_end, int)
                    or isinstance(eu_end, bool)
                    or eu_start < 1
                    or eu_end < eu_start
                ):
                    raise ConfigValidationError(
                        f"Enclosure '{eid}' on node '{nid}' requires valid integers 1 <= uStart <= uEnd."
                    )
                if n_u_start and n_u_end and (eu_start < n_u_start or eu_end > n_u_end):
                    raise ConfigValidationError(
                        f"Enclosure '{eid}' U range {eu_start}..{eu_end} falls outside parent node '{nid}' ({n_u_start}..{n_u_end})."
                    )
                for u_pos in range(eu_start, eu_end + 1):
                    prev_enc = enc_occupied_u.get(u_pos)
                    if prev_enc:
                        raise ConfigValidationError(
                            f"Node '{nid}' sub-enclosure U{u_pos} overlap between '{prev_enc}' and '{eid}'."
                        )
                    enc_occupied_u[u_pos] = eid
                enc["id"] = eid
                enc["uStart"] = eu_start
                enc["uEnd"] = eu_end
                if "gpuRange" in enc and enc["gpuRange"] is not None:
                    gr = enc["gpuRange"]
                    if (
                        not isinstance(gr, list)
                        or len(gr) != 2
                        or not all(isinstance(v, int) and not isinstance(v, bool) for v in gr)
                        or gr[0] < 0
                        or gr[1] < gr[0]
                    ):
                        raise ConfigValidationError(
                            f"Enclosure '{eid}' gpuRange must be [startIdx, endIdx] with 0 <= startIdx <= endIdx."
                        )

    telem = out.setdefault("telemetry", {})
    if not isinstance(telem, dict):
        raise ConfigValidationError("'infraMap.telemetry' must be an object.")
    return out


def validate_portal_config(cfg: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(cfg, dict):
        raise ConfigValidationError("Portal configuration root must be a JSON object.")

    out = copy.deepcopy(cfg)
    brand = out.setdefault("brand", {})
    if not isinstance(brand, dict):
        raise ConfigValidationError("'brand' must be an object.")
    brand.setdefault("parentName", "OPL")
    brand.setdefault("productName", "Ops Console")
    brand.setdefault("homeView", "overview")

    upstreams = out.setdefault("upstreams", {})
    if not isinstance(upstreams, dict):
        raise ConfigValidationError("'upstreams' must be an object keyed by upstream ID.")
    for uid, ucfg in upstreams.items():
        if not isinstance(ucfg, dict):
            raise ConfigValidationError(f"Upstream '{uid}' must be an object.")
        port = ucfg.get("port")
        if not isinstance(port, int) or not (1 <= port <= 65535):
            raise ConfigValidationError(f"Upstream '{uid}' requires a valid integer port (1..65535).")
        ucfg.setdefault("host", "127.0.0.1")
        ucfg.setdefault("label", uid)
        ucfg.setdefault("timeoutSec", 0.4)
        ucfg.setdefault("required", True)

    providers = out.setdefault("providers", {})
    if not isinstance(providers, dict):
        raise ConfigValidationError("'providers' must be an object.")
    for pname in ("prometheus", "alertmanager"):
        p = providers.setdefault(pname, {"enabled": False})
        if not isinstance(p, dict):
            raise ConfigValidationError(f"Provider '{pname}' must be an object.")
        p.setdefault("enabled", bool(p.get("baseUrl")))
        p.setdefault("timeoutSec", 4.0)

    cs_prov = providers.setdefault("computeStatus", {"enabled": False})
    if not isinstance(cs_prov, dict):
        raise ConfigValidationError("Provider 'computeStatus' must be an object.")
    cs_url = cs_prov.get("url")
    if cs_url is not None:
        http_prefixes = ("ht" + "tp://", "ht" + "tps://")
        if not isinstance(cs_url, str) or (cs_url.strip() and not cs_url.strip().startswith(http_prefixes)):
            raise ConfigValidationError("Provider 'computeStatus.url' must be a valid HTTP(S) URL string.")
        cs_prov["url"] = cs_url.strip()
    cs_file = cs_prov.get("filePath")
    if cs_file is not None:
        if not isinstance(cs_file, str) or "\x00" in cs_file:
            raise ConfigValidationError("Provider 'computeStatus.filePath' must be a valid file path string.")
        cs_prov["filePath"] = cs_file.strip()
    cs_prov.setdefault("enabled", bool(cs_prov.get("url") or cs_prov.get("filePath")))
    cs_timeout = cs_prov.setdefault("timeoutSec", 3.5)
    if not isinstance(cs_timeout, (int, float)) or isinstance(cs_timeout, bool) or not (0.2 <= float(cs_timeout) <= 30.0):
        raise ConfigValidationError("Provider 'computeStatus.timeoutSec' must be a number between 0.2 and 30.")
    cs_prov["timeoutSec"] = float(cs_timeout)
    cs_stale = cs_prov.setdefault("staleThresholdSec", 600.0)
    if not isinstance(cs_stale, (int, float)) or isinstance(cs_stale, bool) or not (10.0 <= float(cs_stale) <= 86400.0):
        raise ConfigValidationError("Provider 'computeStatus.staleThresholdSec' must be a number between 10 and 86400.")
    cs_prov["staleThresholdSec"] = float(cs_stale)

    cl_prov = providers.setdefault("costLedger", {"enabled": False})
    if not isinstance(cl_prov, dict):
        raise ConfigValidationError("Provider 'costLedger' must be an object.")
    cl_url = cl_prov.get("url")
    if cl_url is not None:
        http_prefixes = ("ht" + "tp://", "ht" + "tps://")
        if not isinstance(cl_url, str) or (cl_url.strip() and not cl_url.strip().startswith(http_prefixes)):
            raise ConfigValidationError("Provider 'costLedger.url' must be a valid HTTP(S) URL string.")
        cl_prov["url"] = cl_url.strip()
    cl_file = cl_prov.get("filePath")
    if cl_file is not None:
        if not isinstance(cl_file, str) or "\x00" in cl_file:
            raise ConfigValidationError("Provider 'costLedger.filePath' must be a valid file path string.")
        cl_prov["filePath"] = cl_file.strip()
    cl_prov.setdefault("enabled", bool(cl_prov.get("url") or cl_prov.get("filePath")))
    cl_timeout = cl_prov.setdefault("timeoutSec", 4.0)
    if not isinstance(cl_timeout, (int, float)) or isinstance(cl_timeout, bool) or not (0.2 <= float(cl_timeout) <= 30.0):
        raise ConfigValidationError("Provider 'costLedger.timeoutSec' must be a number between 0.2 and 30.")
    cl_prov["timeoutSec"] = float(cl_timeout)
    cl_stale = cl_prov.setdefault("staleThresholdSec", 1800.0)
    if not isinstance(cl_stale, (int, float)) or isinstance(cl_stale, bool) or not (10.0 <= float(cl_stale) <= 86400.0):
        raise ConfigValidationError("Provider 'costLedger.staleThresholdSec' must be a number between 10 and 86400.")
    cl_prov["staleThresholdSec"] = float(cl_stale)

    llm_prov = providers.setdefault("llmStatus", {"enabled": False})
    if not isinstance(llm_prov, dict):
        raise ConfigValidationError("Provider 'llmStatus' must be an object.")
    llm_url = llm_prov.get("url")
    if llm_url is not None:
        http_prefixes = ("ht" + "tp://", "ht" + "tps://")
        if not isinstance(llm_url, str) or (llm_url.strip() and not llm_url.strip().startswith(http_prefixes)):
            raise ConfigValidationError("Provider 'llmStatus.url' must be a valid HTTP(S) URL string.")
        llm_prov["url"] = llm_url.strip()
    llm_file = llm_prov.get("filePath")
    if llm_file is not None:
        if not isinstance(llm_file, str) or "\x00" in llm_file:
            raise ConfigValidationError("Provider 'llmStatus.filePath' must be a valid file path string.")
        llm_prov["filePath"] = llm_file.strip()
    llm_prov.setdefault("enabled", bool(llm_prov.get("url") or llm_prov.get("filePath")))
    llm_timeout = llm_prov.setdefault("timeoutSec", 3.5)
    if not isinstance(llm_timeout, (int, float)) or isinstance(llm_timeout, bool) or not (0.2 <= float(llm_timeout) <= 30.0):
        raise ConfigValidationError("Provider 'llmStatus.timeoutSec' must be a number between 0.2 and 30.")
    llm_prov["timeoutSec"] = float(llm_timeout)
    llm_stale = llm_prov.setdefault("staleThresholdSec", 300.0)
    if not isinstance(llm_stale, (int, float)) or isinstance(llm_stale, bool) or not (10.0 <= float(llm_stale) <= 86400.0):
        raise ConfigValidationError("Provider 'llmStatus.staleThresholdSec' must be a number between 10 and 86400.")
    llm_prov["staleThresholdSec"] = float(llm_stale)

    for weekly_name in ("diskFleet", "opticalFleet"):
        wf_prov = providers.setdefault(weekly_name, {"enabled": False})
        if not isinstance(wf_prov, dict):
            raise ConfigValidationError(f"Provider '{weekly_name}' must be an object.")
        wf_url = wf_prov.get("url")
        if wf_url is not None:
            http_prefixes = ("ht" + "tp://", "ht" + "tps://")
            if not isinstance(wf_url, str) or (wf_url.strip() and not wf_url.strip().startswith(http_prefixes)):
                raise ConfigValidationError(f"Provider '{weekly_name}.url' must be a valid HTTP(S) URL string.")
            wf_prov["url"] = wf_url.strip()
        wf_file = wf_prov.get("filePath")
        if wf_file is not None:
            if not isinstance(wf_file, str) or "\x00" in wf_file:
                raise ConfigValidationError(f"Provider '{weekly_name}.filePath' must be a valid file path string.")
            wf_prov["filePath"] = wf_file.strip()
        wf_prov.setdefault("enabled", bool(wf_prov.get("url") or wf_prov.get("filePath")))
        wf_timeout = wf_prov.setdefault("timeoutSec", 4.0)
        if not isinstance(wf_timeout, (int, float)) or isinstance(wf_timeout, bool) or not (0.2 <= float(wf_timeout) <= 30.0):
            raise ConfigValidationError(f"Provider '{weekly_name}.timeoutSec' must be a number between 0.2 and 30.")
        wf_prov["timeoutSec"] = float(wf_timeout)
        wf_stale = wf_prov.setdefault("staleThresholdSec", 1200.0)
        if not isinstance(wf_stale, (int, float)) or isinstance(wf_stale, bool) or not (60.0 <= float(wf_stale) <= 2592000.0):
            raise ConfigValidationError(f"Provider '{weekly_name}.staleThresholdSec' must be a number between 60 and 2592000.")
        wf_prov["staleThresholdSec"] = float(wf_stale)

    views = out.setdefault("views", [{"id": "overview", "navLabel": "Overview", "kind": "native"}])
    if not isinstance(views, list) or len(views) == 0:
        raise ConfigValidationError("'views' must be a non-empty array.")
    seen_ids = set()
    for v in views:
        if not isinstance(v, dict) or not v.get("id"):
            raise ConfigValidationError("Each view entry must be an object with a non-empty 'id'.")
        vid = str(v["id"])
        if vid in seen_ids:
            raise ConfigValidationError(f"Duplicate view id '{vid}'.")
        seen_ids.add(vid)
        v.setdefault("kind", "iframe" if v.get("urlTemplate") else "native")
        if v["kind"] not in VALID_VIEW_KINDS:
            raise ConfigValidationError(
                f"View '{vid}' has unsupported kind '{v['kind']}' (expected one of {sorted(VALID_VIEW_KINDS)})."
            )
        if v["kind"] in ("metrics-dashboard", "llm-status"):
            dp = v.get("dashboardPath")
            if dp is not None and (not isinstance(dp, str) or not dp.strip() or "\x00" in dp):
                raise ConfigValidationError(f"View '{vid}' dashboardPath must be a non-empty relative path string.")
            if "refreshSec" in v and v["refreshSec"] is not None:
                rs = v["refreshSec"]
                if not isinstance(rs, (int, float)) or isinstance(rs, bool) or not (10 <= float(rs) <= 300):
                    raise ConfigValidationError(f"View '{vid}' refreshSec must be a number between 10 and 300.")
                v["refreshSec"] = int(rs)
        if v["kind"] == "promql-console" and v.get("presets") is not None:
            raw_presets = v.get("presets")
            if not isinstance(raw_presets, list):
                raise ConfigValidationError(f"View '{vid}' presets must be an array.")
            norm_presets = []
            for p_idx, item in enumerate(raw_presets):
                if not isinstance(item, dict):
                    raise ConfigValidationError(f"View '{vid}' presets[{p_idx}] must be an object.")
                label = str(item.get("label") or "").strip()
                expr = str(item.get("expr") or "").strip()
                if not label or not expr:
                    raise ConfigValidationError(f"View '{vid}' presets[{p_idx}] requires non-empty 'label' and 'expr'.")
                mode = str(item.get("mode") or "range").strip().lower()
                if mode not in ("range", "instant"):
                    mode = "range"
                norm_presets.append(
                    {
                        "category": str(item.get("category") or "").strip(),
                        "label": label,
                        "expr": expr,
                        "mode": mode,
                    }
                )
            v["presets"] = norm_presets

    view_redirects = out.get("viewRedirects")
    if view_redirects is not None:
        if not isinstance(view_redirects, dict):
            raise ConfigValidationError("'viewRedirects' must be an object mapping view IDs to redirect URLs.")
        norm_redirects: Dict[str, str] = {}
        http_prefixes = ("ht" + "tp://", "ht" + "tps://")
        for k, target_url in view_redirects.items():
            key_s = str(k or "").strip()
            val_s = str(target_url or "").strip() if isinstance(target_url, str) else ""
            if not key_s or not val_s:
                raise ConfigValidationError("Each 'viewRedirects' entry requires a non-empty view ID and target URL.")
            if not (val_s.startswith("/") and not val_s.startswith("//")) and not val_s.startswith(http_prefixes):
                raise ConfigValidationError(
                    f"'viewRedirects[{key_s}]' must be a root-relative path or http(s) URL."
                )
            norm_redirects[key_s] = val_s
        out["viewRedirects"] = norm_redirects

    admin_users = out.get("adminUsers")
    if admin_users is not None:
        if not isinstance(admin_users, list) or not all(isinstance(u, str) and u.strip() for u in admin_users):
            raise ConfigValidationError("'adminUsers' must be an array of non-empty username strings when provided.")
        out["adminUsers"] = [u.strip() for u in admin_users]

    allow_anon_admin = out.get("allowAnonymousAdmin")
    if allow_anon_admin is not None:
        if not isinstance(allow_anon_admin, bool):
            raise ConfigValidationError("'allowAnonymousAdmin' must be a boolean when provided.")
        out["allowAnonymousAdmin"] = allow_anon_admin

    banner_cfg = out.setdefault("banner", {})
    if not isinstance(banner_cfg, dict):
        raise ConfigValidationError("'banner' must be an object.")
    viewer_alert_title = banner_cfg.get("viewerAlertTitle")
    if viewer_alert_title is not None and not isinstance(viewer_alert_title, str):
        raise ConfigValidationError("'banner.viewerAlertTitle' must be a string when provided.")

    alerts_cfg = out.setdefault("alerts", {})
    if not isinstance(alerts_cfg, dict):
        raise ConfigValidationError("'alerts' must be an object.")
    if "collapseForViewers" in alerts_cfg:
        alerts_cfg["collapseForViewers"] = bool(alerts_cfg.get("collapseForViewers"))
    if "viewerSubtitle" in alerts_cfg and alerts_cfg["viewerSubtitle"] is not None:
        if not isinstance(alerts_cfg["viewerSubtitle"], str):
            raise ConfigValidationError("'alerts.viewerSubtitle' must be a string when provided.")
    svc_impact = alerts_cfg.get("serviceImpactAlerts")
    if svc_impact is not None:
        if not isinstance(svc_impact, list) or not all(isinstance(a, str) and a.strip() for a in svc_impact):
            raise ConfigValidationError("'alerts.serviceImpactAlerts' must be an array of non-empty alertname strings.")
        alerts_cfg["serviceImpactAlerts"] = [a.strip() for a in svc_impact]

    out.setdefault("kpiSection", {"cards": []})
    out.setdefault("serviceSection", {"cards": []})
    pub = out.setdefault("publicOverview", {})
    if not isinstance(pub, dict):
        raise ConfigValidationError("'publicOverview' must be an object.")
    agent_cfg = out.setdefault("agentStatus", {})
    if not isinstance(agent_cfg, dict):
        raise ConfigValidationError("'agentStatus' must be an object.")

    cs_ui = out.setdefault("computeStatus", {})
    if not isinstance(cs_ui, dict):
        raise ConfigValidationError("'computeStatus' must be an object.")
    cs_ui["hideIpForViewers"] = bool(cs_ui.get("hideIpForViewers", False))
    cs_ui["showSshCopy"] = bool(cs_ui.get("showSshCopy", False))

    node_parts = cs_ui.get("nodePartitions")
    if node_parts is not None:
        if not isinstance(node_parts, dict) or not all(
            isinstance(k, str) and k.strip() and isinstance(v, str) and v.strip()
            for k, v in node_parts.items()
        ):
            raise ConfigValidationError(
                "'computeStatus.nodePartitions' must be an object mapping node IDs to non-empty partition names."
            )
        cs_ui["nodePartitions"] = {k.strip(): v.strip() for k, v in node_parts.items()}

    quick_launch = cs_ui.get("quickLaunch")
    if quick_launch is not None:
        if not isinstance(quick_launch, dict):
            raise ConfigValidationError("'computeStatus.quickLaunch' must be an object when provided.")
        actions = quick_launch.get("actions", [])
        if not isinstance(actions, list):
            raise ConfigValidationError("'computeStatus.quickLaunch.actions' must be an array.")
        norm_actions = []
        http_prefixes = ("ht" + "tp://", "ht" + "tps://")
        for idx, act in enumerate(actions):
            if not isinstance(act, dict):
                raise ConfigValidationError(f"'computeStatus.quickLaunch.actions[{idx}]' must be an object.")
            label = str(act.get("label") or "").strip()
            url_tpl = str(act.get("urlTemplate") or "").strip()
            scope = str(act.get("scope") or "all").strip().lower()
            if not label or not url_tpl:
                raise ConfigValidationError(
                    f"'computeStatus.quickLaunch.actions[{idx}]' requires non-empty 'label' and 'urlTemplate'."
                )
            if not (url_tpl.startswith("/") and not url_tpl.startswith("//")) and not url_tpl.startswith(http_prefixes):
                raise ConfigValidationError(
                    f"'computeStatus.quickLaunch.actions[{idx}].urlTemplate' must be a root-relative path or http(s) URL."
                )
            if scope not in {"all", "gpu", "cpu"}:
                raise ConfigValidationError(
                    f"'computeStatus.quickLaunch.actions[{idx}].scope' must be one of 'all', 'gpu', or 'cpu'."
                )
            norm_actions.append(
                {
                    "id": str(act.get("id") or f"act-{idx}").strip(),
                    "label": label,
                    "urlTemplate": url_tpl,
                    "scope": scope,
                    "requireFreeGpu": bool(act.get("requireFreeGpu", False)),
                }
            )
        cs_ui["quickLaunch"] = {"actions": norm_actions}

    default_view = cs_ui.get("defaultView")
    if default_view is not None:
        if not isinstance(default_view, str) or not default_view.strip():
            raise ConfigValidationError("'computeStatus.defaultView' must be a non-empty string.")
        cs_ui["defaultView"] = default_view.strip().lower()

    view_plugins = cs_ui.get("viewPlugins")
    if view_plugins is not None:
        if not isinstance(view_plugins, list):
            raise ConfigValidationError("'computeStatus.viewPlugins' must be an array when provided.")
        seen_plugin_ids = set()
        norm_plugins = []
        http_prefixes = ("ht" + "tp://", "ht" + "tps://")
        for idx, raw_p in enumerate(view_plugins):
            if not isinstance(raw_p, dict):
                raise ConfigValidationError(f"'computeStatus.viewPlugins[{idx}]' must be an object.")
            pid = str(raw_p.get("id") or "").strip().lower()
            label = str(raw_p.get("label") or "").strip()
            kind = str(raw_p.get("kind") or "iframe").strip().lower()
            if not pid or not label:
                raise ConfigValidationError(
                    f"'computeStatus.viewPlugins[{idx}]' requires non-empty 'id' and 'label'."
                )
            if pid in seen_plugin_ids:
                raise ConfigValidationError(f"Duplicate computeStatus.viewPlugins id: '{pid}'.")
            seen_plugin_ids.add(pid)
            if kind not in {"native", "iframe"}:
                raise ConfigValidationError(
                    f"'computeStatus.viewPlugins[{idx}].kind' must be 'native' or 'iframe'."
                )
            entry = str(raw_p.get("entry") or "").strip()
            if kind == "iframe":
                if not entry or not (
                    (entry.startswith("/") and not entry.startswith("//"))
                    or entry.startswith(("web/", "./", *http_prefixes))
                ):
                    raise ConfigValidationError(
                        f"'computeStatus.viewPlugins[{idx}].entry' must be a relative path or http(s) URL."
                    )
            norm_p = dict(raw_p)
            norm_p["id"] = pid
            norm_p["label"] = label
            norm_p["kind"] = kind
            if kind == "iframe":
                norm_p["entry"] = entry
            if "enabled" in raw_p:
                norm_p["enabled"] = bool(raw_p.get("enabled"))
            if "order" in raw_p:
                try:
                    norm_p["order"] = int(raw_p.get("order"))
                except (TypeError, ValueError):
                    raise ConfigValidationError(f"'computeStatus.viewPlugins[{idx}].order' must be an integer.")
            if "aliases" in raw_p:
                aliases = raw_p.get("aliases")
                if not isinstance(aliases, list) or not all(isinstance(a, str) and a.strip() for a in aliases):
                    raise ConfigValidationError(
                        f"'computeStatus.viewPlugins[{idx}].aliases' must be an array of non-empty strings."
                    )
                norm_p["aliases"] = [a.strip().lower() for a in aliases]
            norm_plugins.append(norm_p)
        cs_ui["viewPlugins"] = norm_plugins

    llm_ui = out.setdefault("llmStatus", {})
    if not isinstance(llm_ui, dict):
        raise ConfigValidationError("'llmStatus' must be an object.")

    cost_ui = out.setdefault("costLedger", {})
    if not isinstance(cost_ui, dict):
        raise ConfigValidationError("'costLedger' must be an object.")

    infra_path = out.get("infraMapPath")
    if infra_path is not None:
        if not isinstance(infra_path, str) or not infra_path.strip() or "\x00" in infra_path:
            raise ConfigValidationError("'infraMapPath' must be a non-empty relative JSON file path.")

    out["infraMap"] = validate_infra_map(out.get("infraMap") or {})
    return out


def validate_capabilities(cap: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    merged = dict(DEFAULT_CAPABILITIES)
    if cap is not None:
        if not isinstance(cap, dict):
            raise ConfigValidationError("Capabilities configuration root must be a JSON object.")
        for k, v in cap.items():
            merged[k] = v
    ttl = merged.get("snapshotCacheTtlSec", 2.5)
    if not isinstance(ttl, (int, float)) or isinstance(ttl, bool) or ttl < 0 or ttl > 300:
        raise ConfigValidationError("'snapshotCacheTtlSec' must be a number between 0 and 300.")
    merged["snapshotCacheTtlSec"] = float(ttl)
    pub_ttl = merged.get("publicOverviewCacheTtlSec", 30.0)
    if not isinstance(pub_ttl, (int, float)) or isinstance(pub_ttl, bool) or pub_ttl < 0 or pub_ttl > 600:
        raise ConfigValidationError("'publicOverviewCacheTtlSec' must be a number between 0 and 600.")
    merged["publicOverviewCacheTtlSec"] = float(pub_ttl)
    ag_ttl = merged.get("agentStatusCacheTtlSec", 30.0)
    if not isinstance(ag_ttl, (int, float)) or isinstance(ag_ttl, bool) or ag_ttl < 0 or ag_ttl > 600:
        raise ConfigValidationError("'agentStatusCacheTtlSec' must be a number between 0 and 600.")
    merged["agentStatusCacheTtlSec"] = float(ag_ttl)
    cs_ttl = merged.get("computeStatusCacheTtlSec", 15.0)
    if not isinstance(cs_ttl, (int, float)) or isinstance(cs_ttl, bool) or cs_ttl < 0 or cs_ttl > 600:
        raise ConfigValidationError("'computeStatusCacheTtlSec' must be a number between 0 and 600.")
    merged["computeStatusCacheTtlSec"] = float(cs_ttl)
    llm_ttl = merged.get("llmStatusCacheTtlSec", 10.0)
    if not isinstance(llm_ttl, (int, float)) or isinstance(llm_ttl, bool) or llm_ttl < 0 or llm_ttl > 600:
        raise ConfigValidationError("'llmStatusCacheTtlSec' must be a number between 0 and 600.")
    merged["llmStatusCacheTtlSec"] = float(llm_ttl)
    cl_ttl = merged.get("costLedgerCacheTtlSec", 30.0)
    if not isinstance(cl_ttl, (int, float)) or isinstance(cl_ttl, bool) or cl_ttl < 0 or cl_ttl > 900:
        raise ConfigValidationError("'costLedgerCacheTtlSec' must be a number between 0 and 900.")
    merged["costLedgerCacheTtlSec"] = float(cl_ttl)
    df_ttl = merged.get("diskFleetCacheTtlSec", 10.0)
    if not isinstance(df_ttl, (int, float)) or isinstance(df_ttl, bool) or df_ttl < 0 or df_ttl > 900:
        raise ConfigValidationError("'diskFleetCacheTtlSec' must be a number between 0 and 900.")
    merged["diskFleetCacheTtlSec"] = float(df_ttl)
    of_ttl = merged.get("opticalFleetCacheTtlSec", 10.0)
    if not isinstance(of_ttl, (int, float)) or isinstance(of_ttl, bool) or of_ttl < 0 or of_ttl > 900:
        raise ConfigValidationError("'opticalFleetCacheTtlSec' must be a number between 0 and 900.")
    merged["opticalFleetCacheTtlSec"] = float(of_ttl)
    md_ttl = merged.get("metricsDashboardCacheTtlSec", 15.0)
    if not isinstance(md_ttl, (int, float)) or isinstance(md_ttl, bool) or md_ttl < 0 or md_ttl > 300:
        raise ConfigValidationError("'metricsDashboardCacheTtlSec' must be a number between 0 and 300.")
    merged["metricsDashboardCacheTtlSec"] = float(md_ttl)
    merged["publicOverview"] = bool(merged.get("publicOverview", True))
    merged["agentStatus"] = bool(merged.get("agentStatus", True))
    merged["infraMap"] = bool(merged.get("infraMap", True))
    merged["computeStatus"] = bool(merged.get("computeStatus", True))
    merged["llmStatus"] = bool(merged.get("llmStatus", True))
    merged["diskFleet"] = bool(merged.get("diskFleet", True))
    merged["opticalFleet"] = bool(merged.get("opticalFleet", True))
    merged["metricsDashboards"] = bool(merged.get("metricsDashboards", True))
    merged["alertsConsole"] = bool(merged.get("alertsConsole", True))
    merged["promqlConsole"] = bool(merged.get("promqlConsole", True))
    return merged


def _read_json_file(path: Path) -> Dict[str, Any]:
    try:
        raw = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise ConfigValidationError(f"Unable to read config file '{path}': {exc}") from exc
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ConfigValidationError(f"Invalid JSON in '{path}': {exc}") from exc
    if not isinstance(data, dict):
        raise ConfigValidationError(f"JSON root in '{path}' must be an object.")
    return data


def _resolve_companion_json(base_cfg_path: Path, rel_path_str: str) -> Dict[str, Any]:
    base_dir = base_cfg_path.parent.resolve()
    cand_raw = Path(rel_path_str)
    if cand_raw.is_absolute():
        raise ConfigValidationError(f"'infraMapPath' must be relative to '{base_dir}', got '{rel_path_str}'.")
    resolved = (base_dir / cand_raw).resolve()
    try:
        resolved.relative_to(base_dir)
    except ValueError as exc:
        raise ConfigValidationError(
            f"'infraMapPath' ('{rel_path_str}') escapes config directory '{base_dir}'."
        ) from exc
    return _read_json_file(resolved)


def _resolve_dashboard_json(base_cfg_path: Path, rel_path_str: str) -> Dict[str, Any]:
    cand_raw = Path(rel_path_str)
    if cand_raw.is_absolute():
        raise ConfigValidationError(f"'dashboardPath' must be relative, got '{rel_path_str}'.")
    base_dir = base_cfg_path.parent.resolve()
    resolved = (base_dir / cand_raw).resolve()
    try:
        resolved.relative_to(base_dir)
    except ValueError as exc:
        raise ConfigValidationError(
            f"'dashboardPath' ('{rel_path_str}') escapes config directory '{base_dir}'."
        ) from exc
    if resolved.is_file():
        return _read_json_file(resolved)
    env_dash_dir = os.environ.get("OPL_PORTAL_DASHBOARDS_DIR")
    if env_dash_dir:
        dash_base = Path(env_dash_dir).expanduser().resolve()
        alt = (dash_base / cand_raw.name).resolve()
        try:
            alt.relative_to(dash_base)
        except ValueError as exc:
            raise ConfigValidationError(
                f"'dashboardPath' ('{rel_path_str}') escapes OPL_PORTAL_DASHBOARDS_DIR '{dash_base}'."
            ) from exc
        if alt.is_file():
            return _read_json_file(alt)
    raise ConfigValidationError(
        f"Unable to locate dashboard JSON '{rel_path_str}' relative to '{base_dir}'"
        + (f" or OPL_PORTAL_DASHBOARDS_DIR '{env_dash_dir}'." if env_dash_dir else ".")
    )


def load_runtime_configs(
    config_path: Optional[str] = None,
    capabilities_path: Optional[str] = None,
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    cfg_env = config_path or os.environ.get("OPL_PORTAL_CONFIG")
    if cfg_env:
        resolved_cfg_path = Path(cfg_env).expanduser().resolve()
    elif DEFAULT_CONFIG_PATH.exists():
        resolved_cfg_path = DEFAULT_CONFIG_PATH
    else:
        resolved_cfg_path = FALLBACK_EXAMPLE_PATH

    cap_env = capabilities_path or os.environ.get("OPL_PORTAL_CAPABILITIES")
    if cap_env:
        resolved_cap_path: Optional[Path] = Path(cap_env).expanduser().resolve()
    elif DEFAULT_CAPABILITIES_PATH.exists():
        resolved_cap_path = DEFAULT_CAPABILITIES_PATH
    elif FALLBACK_CAPABILITIES_EXAMPLE.exists():
        resolved_cap_path = FALLBACK_CAPABILITIES_EXAMPLE
    else:
        resolved_cap_path = None

    raw_portal_cfg = _read_json_file(resolved_cfg_path)
    if raw_portal_cfg.get("infraMapPath") and not raw_portal_cfg.get("infraMap"):
        infra_path_val = raw_portal_cfg["infraMapPath"]
        if not isinstance(infra_path_val, str) or not infra_path_val.strip() or "\x00" in infra_path_val:
            raise ConfigValidationError("'infraMapPath' must be a non-empty relative JSON file path.")
        raw_portal_cfg["infraMap"] = _resolve_companion_json(resolved_cfg_path, infra_path_val.strip())

    portal_cfg = validate_portal_config(raw_portal_cfg)
    raw_caps = _read_json_file(resolved_cap_path) if resolved_cap_path else None
    capabilities = validate_capabilities(raw_caps)

    compiled_dashboards: Dict[str, Dict[str, Any]] = {}
    if isinstance(portal_cfg.get("_metricsDashboards"), dict):
        for dk, dv in portal_cfg["_metricsDashboards"].items():
            if isinstance(dv, dict):
                compiled_dashboards[str(dk)] = dv
    for v in portal_cfg.get("views") or []:
        if not isinstance(v, dict) or v.get("kind") not in ("metrics-dashboard", "llm-status"):
            continue
        vid = str(v["id"])
        raw_def: Optional[Dict[str, Any]] = None
        if isinstance(v.get("dashboard"), dict):
            raw_def = v["dashboard"]
        elif v.get("dashboardPath"):
            raw_def = _resolve_dashboard_json(resolved_cfg_path, str(v["dashboardPath"]).strip())
        if raw_def is not None:
            parsed_def = parse_dashboard_definition(raw_def)
            if v.get("title"):
                parsed_def["title"] = str(v["title"]).strip()
            if v.get("defaultRange"):
                parsed_def["defaultRange"] = str(v["defaultRange"]).strip().lower()
            if v.get("refreshSec"):
                parsed_def["refreshSec"] = int(v["refreshSec"])
            compiled_dashboards[vid] = parsed_def
    if compiled_dashboards:
        portal_cfg["_metricsDashboards"] = compiled_dashboards

    prom_override = os.environ.get("OPL_PORTAL_PROM_BASE")
    if prom_override:
        portal_cfg["providers"]["prometheus"]["baseUrl"] = prom_override
        portal_cfg["providers"]["prometheus"]["enabled"] = True

    am_override = os.environ.get("OPL_PORTAL_ALERTMANAGER_BASE")
    if am_override:
        portal_cfg["providers"]["alertmanager"]["baseUrl"] = am_override
        portal_cfg["providers"]["alertmanager"]["enabled"] = True

    cs_url_override = os.environ.get("OPL_PORTAL_COMPUTE_STATUS_URL")
    if cs_url_override:
        portal_cfg["providers"]["computeStatus"]["url"] = cs_url_override.strip()
        portal_cfg["providers"]["computeStatus"]["enabled"] = True

    cs_file_override = os.environ.get("OPL_PORTAL_COMPUTE_STATUS_FILE")
    if cs_file_override:
        portal_cfg["providers"]["computeStatus"]["filePath"] = cs_file_override.strip()
        portal_cfg["providers"]["computeStatus"]["enabled"] = True

    llm_url_override = os.environ.get("OPL_PORTAL_LLM_STATUS_URL")
    if llm_url_override:
        portal_cfg["providers"]["llmStatus"]["url"] = llm_url_override.strip()
        portal_cfg["providers"]["llmStatus"]["enabled"] = True

    llm_file_override = os.environ.get("OPL_PORTAL_LLM_STATUS_FILE")
    if llm_file_override:
        portal_cfg["providers"]["llmStatus"]["filePath"] = llm_file_override.strip()
        portal_cfg["providers"]["llmStatus"]["enabled"] = True

    cl_url_override = os.environ.get("OPL_PORTAL_COST_LEDGER_URL")
    if cl_url_override:
        portal_cfg["providers"]["costLedger"]["url"] = cl_url_override.strip()
        portal_cfg["providers"]["costLedger"]["enabled"] = True

    cl_file_override = os.environ.get("OPL_PORTAL_COST_LEDGER_FILE")
    if cl_file_override:
        portal_cfg["providers"]["costLedger"]["filePath"] = cl_file_override.strip()
        portal_cfg["providers"]["costLedger"]["enabled"] = True

    df_url_override = os.environ.get("OPL_PORTAL_DISK_FLEET_URL")
    if df_url_override:
        portal_cfg["providers"]["diskFleet"]["url"] = df_url_override.strip()
        portal_cfg["providers"]["diskFleet"]["enabled"] = True

    df_file_override = os.environ.get("OPL_PORTAL_DISK_FLEET_FILE")
    if df_file_override:
        portal_cfg["providers"]["diskFleet"]["filePath"] = df_file_override.strip()
        portal_cfg["providers"]["diskFleet"]["enabled"] = True

    of_url_override = os.environ.get("OPL_PORTAL_OPTICAL_FLEET_URL")
    if of_url_override:
        portal_cfg["providers"]["opticalFleet"]["url"] = of_url_override.strip()
        portal_cfg["providers"]["opticalFleet"]["enabled"] = True

    of_file_override = os.environ.get("OPL_PORTAL_OPTICAL_FLEET_FILE")
    if of_file_override:
        portal_cfg["providers"]["opticalFleet"]["filePath"] = of_file_override.strip()
        portal_cfg["providers"]["opticalFleet"]["enabled"] = True

    return portal_cfg, capabilities
