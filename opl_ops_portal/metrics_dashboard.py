from __future__ import annotations

import math
import re
import time
from typing import Any, Dict, List, Optional, Tuple

RANGE_PRESETS: Dict[str, Tuple[int, int]] = {
    "15m": (900, 15),
    "1h": (3600, 30),
    "3h": (10800, 90),
    "6h": (21600, 180),
    "24h": (86400, 720),
    "7d": (604800, 5040),
}
RANGE_ORDER: Tuple[str, ...] = ("15m", "1h", "3h", "6h", "24h", "7d")
DEFAULT_RANGE_KEY = "1h"
MAX_SERIES_PER_PANEL = 20

_SUPPORTED_PANEL_TYPES = {"stat", "bargauge", "timeseries"}
_LABEL_TOKEN_RE = re.compile(r"\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}")
_GRAFANA_TIME_FROM_RE = re.compile(r"^now-(\d+)([mhdw])$")


def resolve_range_spec(raw_range: Optional[str], fallback: str = DEFAULT_RANGE_KEY) -> Tuple[str, int, int]:
    key = str(raw_range or "").strip().lower()
    if key in RANGE_PRESETS:
        dur, step = RANGE_PRESETS[key]
        return key, dur, step
    fb = str(fallback or DEFAULT_RANGE_KEY).strip().lower()
    if fb not in RANGE_PRESETS:
        fb = DEFAULT_RANGE_KEY
    dur, step = RANGE_PRESETS[fb]
    return fb, dur, step


def _parse_grafana_default_range(raw_time: Any) -> str:
    if not isinstance(raw_time, dict):
        return DEFAULT_RANGE_KEY
    frm = str(raw_time.get("from") or "").strip().lower()
    m = _GRAFANA_TIME_FROM_RE.fullmatch(frm)
    if not m:
        return DEFAULT_RANGE_KEY
    num = int(m.group(1))
    unit = m.group(2)
    seconds = num * {"m": 60, "h": 3600, "d": 86400, "w": 604800}[unit]
    best_key = DEFAULT_RANGE_KEY
    best_diff = float("inf")
    for rk, (dur, _) in RANGE_PRESETS.items():
        diff = abs(dur - seconds)
        if diff < best_diff:
            best_diff = diff
            best_key = rk
    return best_key


def _parse_refresh_sec(raw_refresh: Any) -> int:
    if isinstance(raw_refresh, (int, float)) and not isinstance(raw_refresh, bool):
        return max(10, min(300, int(raw_refresh)))
    text = str(raw_refresh or "").strip().lower()
    m = re.fullmatch(r"(\d+)\s*([smh]?)", text)
    if not m:
        return 30
    val = int(m.group(1))
    unit = m.group(2) or "s"
    sec = val * {"s": 1, "m": 60, "h": 3600}[unit]
    return max(10, min(300, sec))


def _normalize_span(raw_w: Any, panel_type: str) -> int:
    if isinstance(raw_w, (int, float)) and not isinstance(raw_w, bool):
        w = int(raw_w)
        if w <= 4:
            return 4
        if w <= 6:
            return 6
        if w <= 12:
            return 12
        return 24
    return 6 if panel_type == "stat" else 12


def _normalize_thresholds(field_cfg: Any) -> List[Dict[str, Any]]:
    if not isinstance(field_cfg, dict):
        return []
    defaults = field_cfg.get("defaults")
    if not isinstance(defaults, dict):
        return []
    th = defaults.get("thresholds")
    if not isinstance(th, dict):
        return []
    steps = th.get("steps")
    if not isinstance(steps, list):
        return []
    out: List[Dict[str, Any]] = []
    for step in steps:
        if not isinstance(step, dict):
            continue
        raw_val = step.get("value")
        val: Optional[float]
        if raw_val is None:
            val = None
        elif isinstance(raw_val, (int, float)) and not isinstance(raw_val, bool) and math.isfinite(float(raw_val)):
            val = float(raw_val)
        else:
            continue
        out.append({"value": val, "color": str(step.get("color") or "").strip()})
    return out


def _normalize_panel(raw_panel: Dict[str, Any], idx: int) -> Optional[Dict[str, Any]]:
    ptype = str(raw_panel.get("type") or "").strip().lower()
    if ptype not in _SUPPORTED_PANEL_TYPES:
        return None
    raw_targets = raw_panel.get("targets") or []
    targets: List[Dict[str, str]] = []
    if isinstance(raw_targets, list):
        for tg in raw_targets:
            if not isinstance(tg, dict):
                continue
            expr = str(tg.get("expr") or "").strip()
            if not expr:
                continue
            targets.append(
                {
                    "expr": expr,
                    "legend": str(tg.get("legendFormat") or tg.get("legend") or "").strip(),
                    "refId": str(tg.get("refId") or "").strip(),
                }
            )
    if not targets:
        return None

    field_cfg = raw_panel.get("fieldConfig") if isinstance(raw_panel.get("fieldConfig"), dict) else {}
    defaults = field_cfg.get("defaults") if isinstance(field_cfg.get("defaults"), dict) else {}
    unit = str(raw_panel.get("unit") or defaults.get("unit") or "none").strip() or "none"
    grid_pos = raw_panel.get("gridPos") if isinstance(raw_panel.get("gridPos"), dict) else {}
    span = _normalize_span(raw_panel.get("span", grid_pos.get("w")), ptype)
    pid = str(raw_panel.get("id") if raw_panel.get("id") is not None else f"panel-{idx}")
    title = str(raw_panel.get("title") or pid).strip()
    desc = str(raw_panel.get("description") or "").strip()
    thresholds = raw_panel.get("thresholds") if isinstance(raw_panel.get("thresholds"), list) else _normalize_thresholds(field_cfg)

    return {
        "id": pid,
        "type": ptype,
        "title": title,
        "description": desc,
        "span": span,
        "unit": unit,
        "thresholds": thresholds,
        "adminOnly": bool(raw_panel.get("adminOnly", False)),
        "targets": targets,
    }


def parse_dashboard_definition(raw: Dict[str, Any]) -> Dict[str, Any]:
    """Parse standard Grafana dashboard JSON or compact native sections JSON."""
    if not isinstance(raw, dict):
        raise ValueError("Dashboard definition must be a JSON object.")

    title = str(raw.get("title") or "Metrics Dashboard").strip()
    default_range = str(raw.get("defaultRange") or "").strip().lower()
    if default_range not in RANGE_PRESETS:
        default_range = _parse_grafana_default_range(raw.get("time"))
    refresh_sec = _parse_refresh_sec(raw.get("refreshSec") or raw.get("refresh"))

    sections: List[Dict[str, Any]] = []
    if isinstance(raw.get("sections"), list) and raw.get("sections"):
        for s_idx, sec in enumerate(raw["sections"]):
            if not isinstance(sec, dict):
                continue
            panels: List[Dict[str, Any]] = []
            for p_idx, rp in enumerate(sec.get("panels") or []):
                if not isinstance(rp, dict):
                    continue
                norm = _normalize_panel(rp, s_idx * 100 + p_idx)
                if norm is not None:
                    panels.append(norm)
            if panels:
                sections.append(
                    {
                        "id": str(sec.get("id") or f"sec-{s_idx}"),
                        "title": str(sec.get("title") or "").strip(),
                        "adminOnly": bool(sec.get("adminOnly", False)),
                        "panels": panels,
                    }
                )
    else:
        raw_panels = raw.get("panels") or []
        if not isinstance(raw_panels, list):
            raise ValueError("Dashboard 'panels' must be an array.")
        cur_sec: Dict[str, Any] = {"id": "sec-0", "title": "", "adminOnly": False, "panels": []}
        sec_idx = 0
        for p_idx, rp in enumerate(raw_panels):
            if not isinstance(rp, dict):
                continue
            ptype = str(rp.get("type") or "").strip().lower()
            if ptype == "row":
                if cur_sec["panels"]:
                    sections.append(cur_sec)
                sec_idx += 1
                cur_sec = {
                    "id": str(rp.get("id") or f"sec-{sec_idx}"),
                    "title": str(rp.get("title") or "").strip(),
                    "adminOnly": bool(rp.get("adminOnly", False)),
                    "panels": [],
                }
                nested = rp.get("panels")
                if isinstance(nested, list):
                    for np_idx, np_raw in enumerate(nested):
                        if not isinstance(np_raw, dict):
                            continue
                        norm = _normalize_panel(np_raw, sec_idx * 100 + np_idx)
                        if norm is not None:
                            cur_sec["panels"].append(norm)
                continue
            norm = _normalize_panel(rp, p_idx)
            if norm is not None:
                cur_sec["panels"].append(norm)
        if cur_sec["panels"]:
            sections.append(cur_sec)

    return {
        "title": title,
        "defaultRange": default_range,
        "refreshSec": refresh_sec,
        "sections": sections,
    }


def format_series_label(metric: Dict[str, str], legend_tpl: str) -> str:
    tpl = str(legend_tpl or "").strip()
    if tpl:
        rendered = _LABEL_TOKEN_RE.sub(lambda m: str(metric.get(m.group(1), "")), tpl)
        rendered = re.sub(r"\s+", " ", rendered).strip(" -:/")
        if rendered:
            return rendered
    clean = {k: v for k, v in metric.items() if k != "__name__"}
    if clean:
        for preferred in ("node", "pool", "service", "instance", "state", "device"):
            if preferred in clean and len(clean) == 1:
                return str(clean[preferred])
        return " · ".join(f"{k}={v}" for k, v in sorted(clean.items()))
    return ""


def _summarize_values(values: List[List[Any]]) -> Tuple[Optional[float], Optional[float], Optional[float]]:
    last_val: Optional[float] = None
    max_val: Optional[float] = None
    total = 0.0
    count = 0
    for pair in values:
        if len(pair) < 2:
            continue
        v = pair[1]
        if v is None or not isinstance(v, (int, float)) or not math.isfinite(float(v)):
            continue
        fv = float(v)
        last_val = fv
        if max_val is None or fv > max_val:
            max_val = fv
        total += fv
        count += 1
    avg_val = (total / count) if count > 0 else None
    return last_val, max_val, avg_val


def evaluate_metrics_dashboard(
    definition: Dict[str, Any],
    prom_provider: Any,
    base_url: str,
    range_key: Optional[str] = None,
    timeout: float = 5.0,
) -> Dict[str, Any]:
    """Evaluate parsed dashboard definition against Prometheus using bounded parallel calls."""
    resolved_range, duration_sec, step_sec = resolve_range_spec(
        range_key, fallback=str(definition.get("defaultRange") or DEFAULT_RANGE_KEY)
    )
    now_ts = time.time()
    end_ts = math.floor(now_ts / step_sec) * step_sec
    start_ts = end_ts - duration_sec

    vector_exprs: List[str] = []
    range_exprs: List[str] = []
    for sec in definition.get("sections") or []:
        for pan in sec.get("panels") or []:
            ptype = pan["type"]
            for tg in pan.get("targets") or []:
                expr = tg["expr"]
                if ptype in ("stat", "bargauge"):
                    vector_exprs.append(expr)
                elif ptype == "timeseries":
                    range_exprs.append(expr)

    vector_results: Dict[str, Optional[List[Dict[str, Any]]]] = {}
    range_results: Dict[str, Optional[List[Dict[str, Any]]]] = {}
    if vector_exprs and range_exprs:
        import concurrent.futures
        import threading

        abort_event = threading.Event()
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            fut_vec = pool.submit(
                prom_provider.query_vectors_many,
                base_url,
                vector_exprs,
                timeout=timeout,
                abort_event=abort_event,
            )
            fut_rng = pool.submit(
                prom_provider.query_ranges_many,
                base_url,
                range_exprs,
                start=start_ts,
                end=end_ts,
                step=step_sec,
                timeout=timeout,
                abort_event=abort_event,
            )
            vector_results = fut_vec.result()
            range_results = fut_rng.result()
    elif vector_exprs:
        vector_results = prom_provider.query_vectors_many(base_url, vector_exprs, timeout=timeout)
    elif range_exprs:
        range_results = prom_provider.query_ranges_many(
            base_url, range_exprs, start=start_ts, end=end_ts, step=step_sec, timeout=timeout
        )

    out_sections: List[Dict[str, Any]] = []
    panel_count = 0
    error_count = 0

    for sec in definition.get("sections") or []:
        out_panels: List[Dict[str, Any]] = []
        for pan in sec.get("panels") or []:
            panel_count += 1
            ptype = pan["type"]
            base_panel: Dict[str, Any] = {
                "id": pan["id"],
                "type": ptype,
                "title": pan["title"],
                "description": pan.get("description") or "",
                "span": pan["span"],
                "unit": pan["unit"],
                "thresholds": pan.get("thresholds") or [],
                "adminOnly": bool(pan.get("adminOnly", False)),
            }

            if ptype == "stat":
                items: List[Dict[str, Any]] = []
                had_err = False
                for tg in pan["targets"]:
                    samples = vector_results.get(tg["expr"])
                    if samples is None:
                        had_err = True
                        continue
                    for s in samples:
                        items.append(
                            {
                                "label": format_series_label(s.get("metric") or {}, tg["legend"]),
                                "value": s.get("value"),
                            }
                        )
                if had_err and not items:
                    error_count += 1
                    base_panel["error"] = "query_failed"
                base_panel["items"] = items
                base_panel["value"] = items[0]["value"] if items else None
                base_panel["subLabel"] = items[0]["label"] if len(items) == 1 else ""
            elif ptype == "bargauge":
                bars: List[Dict[str, Any]] = []
                had_err = False
                for tg in pan["targets"]:
                    samples = vector_results.get(tg["expr"])
                    if samples is None:
                        had_err = True
                        continue
                    for s in samples:
                        bars.append(
                            {
                                "label": format_series_label(s.get("metric") or {}, tg["legend"]),
                                "value": s.get("value"),
                            }
                        )
                if had_err and not bars:
                    error_count += 1
                    base_panel["error"] = "query_failed"
                bars.sort(key=lambda x: float(x["value"]) if x.get("value") is not None else float("-inf"), reverse=True)
                truncated = max(0, len(bars) - MAX_SERIES_PER_PANEL)
                base_panel["items"] = bars[:MAX_SERIES_PER_PANEL]
                base_panel["truncatedCount"] = truncated
            elif ptype == "timeseries":
                series_list: List[Dict[str, Any]] = []
                had_err = False
                for tg in pan["targets"]:
                    raw_series = range_results.get(tg["expr"])
                    if raw_series is None:
                        had_err = True
                        continue
                    for s in raw_series:
                        vals = s.get("values") or []
                        last_v, max_v, avg_v = _summarize_values(vals)
                        series_list.append(
                            {
                                "label": format_series_label(s.get("metric") or {}, tg["legend"]),
                                "values": vals,
                                "last": last_v,
                                "max": max_v,
                                "avg": avg_v,
                            }
                        )
                if had_err and not series_list:
                    error_count += 1
                    base_panel["error"] = "query_failed"
                series_list.sort(
                    key=lambda x: (
                        float(x["max"]) if x.get("max") is not None else float("-inf"),
                        float(x["last"]) if x.get("last") is not None else float("-inf"),
                    ),
                    reverse=True,
                )
                truncated = max(0, len(series_list) - MAX_SERIES_PER_PANEL)
                base_panel["series"] = series_list[:MAX_SERIES_PER_PANEL]
                base_panel["truncatedCount"] = truncated

            out_panels.append(base_panel)
        out_sections.append(
            {
                "id": sec["id"],
                "title": sec.get("title") or "",
                "adminOnly": bool(sec.get("adminOnly", False)),
                "panels": out_panels,
            }
        )

    return {
        "ok": True,
        "title": definition.get("title") or "",
        "range": resolved_range,
        "availableRanges": list(RANGE_ORDER),
        "defaultRange": definition.get("defaultRange") or DEFAULT_RANGE_KEY,
        "refreshSec": int(definition.get("refreshSec") or 30),
        "start": start_ts,
        "end": end_ts,
        "step": step_sec,
        "panelCount": panel_count,
        "errorCount": error_count,
        "sections": out_sections,
    }


def filter_dashboard_for_viewer(payload: Dict[str, Any], is_admin: bool = True) -> Dict[str, Any]:
    """Strip adminOnly sections and panels from an evaluated dashboard payload when is_admin=False."""
    if is_admin:
        return payload
    has_admin_item = any(
        sec.get("adminOnly") or any(pan.get("adminOnly") for pan in (sec.get("panels") or []))
        for sec in (payload.get("sections") or [])
    )
    if not has_admin_item:
        return payload

    filtered_sections: List[Dict[str, Any]] = []
    panel_count = 0
    error_count = 0
    for sec in payload.get("sections") or []:
        if sec.get("adminOnly"):
            continue
        vis_panels = [p for p in (sec.get("panels") or []) if not p.get("adminOnly")]
        if not vis_panels:
            continue
        for p in vis_panels:
            panel_count += 1
            if p.get("error"):
                error_count += 1
        filtered_sections.append(
            {
                "id": sec["id"],
                "title": sec.get("title") or "",
                "adminOnly": False,
                "panels": vis_panels,
            }
        )

    out = dict(payload)
    out["panelCount"] = panel_count
    out["errorCount"] = error_count
    out["sections"] = filtered_sections
    return out
