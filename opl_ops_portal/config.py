from __future__ import annotations

import copy
import json
import os
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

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
    "snapshotCacheTtlSec": 2.5,
    "publicOverviewCacheTtlSec": 30.0,
}


class ConfigValidationError(ValueError):
    """Raised when declarative portal or capabilities JSON violates schema invariants."""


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

    out.setdefault("banner", {})
    out.setdefault("alerts", {})
    out.setdefault("kpiSection", {"cards": []})
    out.setdefault("serviceSection", {"cards": []})
    pub = out.setdefault("publicOverview", {})
    if not isinstance(pub, dict):
        raise ConfigValidationError("'publicOverview' must be an object.")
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
    merged["publicOverview"] = bool(merged.get("publicOverview", True))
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

    portal_cfg = validate_portal_config(_read_json_file(resolved_cfg_path))
    raw_caps = _read_json_file(resolved_cap_path) if resolved_cap_path else None
    capabilities = validate_capabilities(raw_caps)

    prom_override = os.environ.get("OPL_PORTAL_PROM_BASE")
    if prom_override:
        portal_cfg["providers"]["prometheus"]["baseUrl"] = prom_override
        portal_cfg["providers"]["prometheus"]["enabled"] = True

    am_override = os.environ.get("OPL_PORTAL_ALERTMANAGER_BASE")
    if am_override:
        portal_cfg["providers"]["alertmanager"]["baseUrl"] = am_override
        portal_cfg["providers"]["alertmanager"]["enabled"] = True

    return portal_cfg, capabilities
