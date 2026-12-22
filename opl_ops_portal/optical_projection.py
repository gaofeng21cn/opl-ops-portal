from __future__ import annotations

import copy
import re
from typing import Any, Dict, List, Optional

from .disk_projection import mask_serial_for_viewer

OPTICAL_VERDICT_RANK: Dict[str, int] = {
    "action_now": 3,
    "clean_or_replace": 2,
    "watch": 1,
    "healthy": 0,
}

OPTICAL_VERDICT_LABELS_ZH: Dict[str, str] = {
    "action_now": "立即处置",
    "clean_or_replace": "清洁或换件",
    "watch": "重点观察",
    "healthy": "健康在线",
}

VALID_OPTICAL_MEDIA = frozenset({"OPTICAL", "AOC", "DAC", "PENDING", "RJ45"})
VALID_COVERAGE_MODES = frozenset({"direct", "peer_mirror", "oob_copper"})
_IPV4_PORT_RE = re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b")
_PORT_PREFIX_RE = re.compile(
    r"^(?:HundredGigE|FortyGigE|Twenty-?FiveGigE|Ten-?GigabitEthernet|Ten-?GE|GigabitEthernet|XGE|FGE|HGE|GE)\s*",
    re.IGNORECASE,
)


def canonicalize_switch_port(raw_port: Any) -> str:
    s = str(raw_port or "").strip()
    if not s:
        return ""
    s = re.sub(r"\s*\([^)]*\)\s*$", "", s).strip()
    stripped = _PORT_PREFIX_RE.sub("", s).strip()
    return stripped.lower() if stripped else s.lower()


def _clean_nonneg_int(val: Any, default: int = 0) -> int:
    if isinstance(val, bool) or val is None:
        return default
    try:
        return max(0, int(round(float(val))))
    except (TypeError, ValueError):
        return default


def _clean_opt_int(val: Any) -> Optional[int]:
    if isinstance(val, bool) or val is None:
        return None
    try:
        return int(round(float(val)))
    except (TypeError, ValueError):
        return None


def _clean_opt_float(val: Any, digits: int = 2) -> Optional[float]:
    if isinstance(val, bool) or val is None:
        return None
    try:
        f = float(val)
        if f != f:  # NaN
            return None
        return round(f, digits)
    except (TypeError, ValueError):
        return None


def _clean_float_list(raw: Any, digits: int = 2) -> List[float]:
    if not isinstance(raw, list):
        return []
    out: List[float] = []
    for item in raw[:8]:
        v = _clean_opt_float(item, digits=digits)
        if v is not None:
            out.append(v)
    return out


def _normalize_verdict(raw: Any) -> str:
    v = str(raw or "").strip().lower()
    return v if v in OPTICAL_VERDICT_RANK else "healthy"


def _normalize_media(raw: Any) -> str:
    m = str(raw or "").strip().upper()
    return m if m in VALID_OPTICAL_MEDIA else "OPTICAL"


def _normalize_coverage(raw: Any) -> str:
    c = str(raw or "").strip().lower()
    return c if c in VALID_COVERAGE_MODES else "direct"


def normalize_optical_fleet_snapshot_v1(
    raw_payload: Dict[str, Any],
    *,
    age_sec: Optional[float] = None,
    is_stale: bool = False,
) -> Dict[str, Any]:
    """Normalizes an optical-fleet.v1 collector snapshot with deterministic counts and actionQueue ordering."""
    collected_at = str(raw_payload.get("collectedAt") or "").strip() or None
    collector_host = str(raw_payload.get("collectorHost") or "").strip()
    raw_cadence = raw_payload.get("cadence") if isinstance(raw_payload.get("cadence"), dict) else {}
    cadence = {
        "interval": str(raw_cadence.get("interval") or "weekly"),
        "scheduleLabel": str(raw_cadence.get("scheduleLabel") or "每周一 08:35 自动巡检"),
        "notifyMode": str(raw_cadence.get("notifyMode") or "on_action_or_delta"),
    }

    raw_switches = [s for s in (raw_payload.get("switches") or []) if isinstance(s, dict)]
    switches_out: List[Dict[str, Any]] = []
    switches_direct = 0
    switches_mirror = 0
    aoc_exempt_ports = 0

    for idx_s, rs in enumerate(raw_switches):
        sid = str(rs.get("id") or f"sw-{idx_s + 1}").strip()
        if not sid:
            continue
        cov_mode = _normalize_coverage(rs.get("coverageMode"))
        if cov_mode == "direct":
            switches_direct += 1
        elif cov_mode == "peer_mirror":
            switches_mirror += 1

        scan_ok = bool(rs.get("scanOk", True))
        raw_ports = [p for p in (rs.get("ports") or []) if isinstance(p, dict)]
        ports_out: List[Dict[str, Any]] = []
        s_now = 0
        s_clean = 0
        s_watch = 0
        s_healthy = 0
        s_spare = 0
        worst_v = "healthy"

        for idx_p, rp in enumerate(raw_ports):
            port_name = str(rp.get("port") or f"port-{idx_p + 1}").strip()
            pid = str(rp.get("id") or f"{sid}:{port_name}").strip()
            oper_state = str(rp.get("operState") or "up").strip().lower()
            media = _normalize_media(rp.get("mediaKind"))
            verdict = _normalize_verdict(rp.get("verdict"))
            verdict_lbl = str(rp.get("verdictLabel") or OPTICAL_VERDICT_LABELS_ZH[verdict]).strip()
            tx_exempt = str(rp.get("txExemption") or "").strip()
            is_spare = bool(rp.get("isSpare", False))
            if tx_exempt:
                aoc_exempt_ports += 1

            if is_spare:
                s_spare += 1
            else:
                if OPTICAL_VERDICT_RANK[verdict] > OPTICAL_VERDICT_RANK[worst_v]:
                    worst_v = verdict
                if verdict == "action_now":
                    s_now += 1
                elif verdict == "clean_or_replace":
                    s_clean += 1
                elif verdict == "watch":
                    s_watch += 1
                else:
                    s_healthy += 1

            ports_out.append(
                {
                    "id": pid,
                    "port": port_name,
                    "canonicalPort": str(rp.get("canonicalPort") or canonicalize_switch_port(port_name)),
                    "agg": str(rp.get("agg") or "").strip(),
                    "plane": str(rp.get("plane") or "").strip(),
                    "operState": oper_state,
                    "isSpare": is_spare,
                    "mediaKind": media,
                    "transceiverType": str(rp.get("transceiverType") or "").strip(),
                    "vendor": str(rp.get("vendor") or "").strip(),
                    "model": str(rp.get("model") or "").strip(),
                    "serial": str(rp.get("serial") or "").strip(),
                    "speedGbps": _clean_nonneg_int(rp.get("speedGbps"), 0),
                    "peerId": str(rp.get("peerId") or "").strip(),
                    "peerLabel": str(rp.get("peerLabel") or "").strip(),
                    "peerIf": str(rp.get("peerIf") or "").strip(),
                    "rxDbm": _clean_opt_float(rp.get("rxDbm")),
                    "txDbm": _clean_opt_float(rp.get("txDbm")),
                    "rawTxDbm": _clean_opt_float(rp.get("rawTxDbm")),
                    "txExemption": tx_exempt,
                    "tempC": _clean_opt_float(rp.get("tempC"), digits=1),
                    "biasMa": _clean_opt_float(rp.get("biasMa")),
                    "lanesRxDbm": _clean_float_list(rp.get("lanesRxDbm")),
                    "lanesBiasMa": _clean_float_list(rp.get("lanesBiasMa")),
                    "peerRxDbm": _clean_opt_float(rp.get("peerRxDbm")),
                    "peerTxDbm": _clean_opt_float(rp.get("peerTxDbm")),
                    "legSkewDb": _clean_opt_float(rp.get("legSkewDb")),
                    "rxDelta7dDb": _clean_opt_float(rp.get("rxDelta7dDb")),
                    "crcErrors": _clean_opt_int(rp.get("crcErrors")),
                    "inputErrors": _clean_opt_int(rp.get("inputErrors")),
                    "outputErrors": _clean_opt_int(rp.get("outputErrors")),
                    "crcDelta7d": _clean_nonneg_int(rp.get("crcDelta7d"), 0),
                    "verdict": verdict,
                    "verdictLabel": verdict_lbl,
                    "acknowledged": bool(rp.get("acknowledged", False)),
                    "badge": str(rp.get("badge") or "").strip(),
                    "reasons": [str(x).strip() for x in (rp.get("reasons") or []) if str(x).strip()],
                    "sop": str(rp.get("sop") or "").strip(),
                }
            )

        if not scan_ok and worst_v == "healthy":
            worst_v = "watch"

        switches_out.append(
            {
                "id": sid,
                "name": str(rs.get("name") or sid).strip(),
                "rackId": str(rs.get("rackId") or "").strip(),
                "uLabel": str(rs.get("uLabel") or "").strip(),
                "coverageMode": cov_mode,
                "coverageLabel": str(rs.get("coverageLabel") or "").strip(),
                "scanOk": scan_ok,
                "scanError": str(rs.get("scanError") or "").strip(),
                "worstVerdict": worst_v,
                "counts": {
                    "total": s_now + s_clean + s_watch + s_healthy,
                    "actionNow": s_now,
                    "cleanOrReplace": s_clean,
                    "watch": s_watch,
                    "healthy": s_healthy,
                    "spareModules": s_spare,
                },
                "ports": ports_out,
            }
        )

    raw_links = [lk for lk in (raw_payload.get("links") or []) if isinstance(lk, dict)]
    links_out: List[Dict[str, Any]] = []
    synthesized_actions: List[Dict[str, Any]] = []

    cnt_now = 0
    cnt_clean = 0
    cnt_watch = 0
    cnt_healthy = 0
    media_counts = {"optical": 0, "aoc": 0, "dac": 0, "pending": 0}
    link_aoc_exempt = 0

    for idx_l, rl in enumerate(raw_links):
        nid = str(rl.get("nodeId") or rl.get("sourceId") or f"node-{idx_l + 1}").strip()
        nic = str(rl.get("nic") or f"eth{idx_l}").strip()
        lid = str(rl.get("id") or f"{nid}:{nic}").strip()
        sw_id = str(rl.get("switchId") or "").strip()
        sw_port = str(rl.get("switchPort") or "").strip()
        media = _normalize_media(rl.get("mediaKind"))
        verdict = _normalize_verdict(rl.get("verdict"))
        verdict_lbl = str(rl.get("verdictLabel") or OPTICAL_VERDICT_LABELS_ZH[verdict]).strip()
        acked = bool(rl.get("acknowledged", False))
        tx_exempt = str(rl.get("txExemption") or "").strip()
        if tx_exempt:
            link_aoc_exempt += 1

        if media == "AOC":
            media_counts["aoc"] += 1
        elif media == "DAC":
            media_counts["dac"] += 1
        elif media == "PENDING":
            media_counts["pending"] += 1
        else:
            media_counts["optical"] += 1

        if verdict == "action_now":
            cnt_now += 1
        elif verdict == "clean_or_replace":
            cnt_clean += 1
        elif verdict == "watch":
            cnt_watch += 1
        else:
            cnt_healthy += 1

        reasons = [str(x).strip() for x in (rl.get("reasons") or []) if str(x).strip()]
        l_norm: Dict[str, Any] = {
            "id": lid,
            "kind": str(rl.get("kind") or "server_uplink").strip(),
            "nodeId": nid,
            "rackId": str(rl.get("rackId") or "").strip(),
            "uLabel": str(rl.get("uLabel") or "").strip(),
            "bondIf": str(rl.get("bondIf") or "").strip(),
            "plane": str(rl.get("plane") or "biz207").strip(),
            "nic": nic,
            "switchId": sw_id,
            "switchPort": sw_port,
            "canonicalSwitchPort": str(rl.get("canonicalSwitchPort") or canonicalize_switch_port(sw_port)),
            "speedGbps": _clean_nonneg_int(rl.get("speedGbps"), 0),
            "operState": str(rl.get("operState") or "up").strip().lower(),
            "mediaKind": media,
            "coverageMode": _normalize_coverage(rl.get("coverageMode")),
            "vendor": str(rl.get("vendor") or "").strip(),
            "model": str(rl.get("model") or "").strip(),
            "serial": str(rl.get("serial") or "").strip(),
            "hostRxDbm": _clean_opt_float(rl.get("hostRxDbm")),
            "hostTxDbm": _clean_opt_float(rl.get("hostTxDbm")),
            "hostTempC": _clean_opt_float(rl.get("hostTempC"), digits=1),
            "switchRxDbm": _clean_opt_float(rl.get("switchRxDbm")),
            "switchTxDbm": _clean_opt_float(rl.get("switchTxDbm")),
            "switchTempC": _clean_opt_float(rl.get("switchTempC"), digits=1),
            "switchBiasMa": _clean_opt_float(rl.get("switchBiasMa")),
            "txExemption": tx_exempt,
            "legSkewDb": _clean_opt_float(rl.get("legSkewDb")),
            "rxDelta7dDb": _clean_opt_float(rl.get("rxDelta7dDb")),
            "hostErrsTotal": _clean_nonneg_int(rl.get("hostErrsTotal"), 0),
            "switchCrcTotal": _clean_opt_int(rl.get("switchCrcTotal")),
            "crcDelta7d": _clean_nonneg_int(rl.get("crcDelta7d"), 0),
            "verdict": verdict,
            "verdictLabel": verdict_lbl,
            "acknowledged": acked,
            "badge": str(rl.get("badge") or "").strip(),
            "reasons": reasons,
            "sop": str(rl.get("sop") or "").strip(),
        }
        links_out.append(l_norm)

        if verdict in ("action_now", "clean_or_replace"):
            synthesized_actions.append(
                {
                    "id": lid,
                    "nodeId": nid,
                    "rackId": l_norm["rackId"],
                    "uLabel": l_norm["uLabel"],
                    "bondIf": l_norm["bondIf"],
                    "nic": nic,
                    "switchId": sw_id,
                    "switchPort": sw_port,
                    "mediaKind": media,
                    "speedGbps": l_norm["speedGbps"],
                    "vendor": l_norm["vendor"],
                    "model": l_norm["model"],
                    "serial": l_norm["serial"],
                    "hostRxDbm": l_norm["hostRxDbm"],
                    "hostTxDbm": l_norm["hostTxDbm"],
                    "switchRxDbm": l_norm["switchRxDbm"],
                    "switchTxDbm": l_norm["switchTxDbm"],
                    "legSkewDb": l_norm["legSkewDb"],
                    "rxDelta7dDb": l_norm["rxDelta7dDb"],
                    "crcDelta7d": l_norm["crcDelta7d"],
                    "verdict": verdict,
                    "verdictLabel": verdict_lbl,
                    "acknowledged": acked,
                    "badge": l_norm["badge"],
                    "reasons": reasons,
                    "sop": l_norm["sop"],
                }
            )

    raw_actions = raw_payload.get("actionQueue")
    if isinstance(raw_actions, list) and len(raw_actions) > 0 and not synthesized_actions:
        action_queue = [copy.deepcopy(a) for a in raw_actions if isinstance(a, dict)]
    else:
        action_queue = synthesized_actions

    action_queue.sort(
        key=lambda a: (
            -OPTICAL_VERDICT_RANK.get(str(a.get("verdict") or "healthy"), 0),
            1 if a.get("acknowledged") else 0,
            str(a.get("nodeId") or a.get("switchId") or ""),
            str(a.get("nic") or a.get("switchPort") or ""),
        )
    )

    deltas_out = [copy.deepcopy(d) for d in (raw_payload.get("deltas") or []) if isinstance(d, dict)]
    raw_sum = raw_payload.get("summary") if isinstance(raw_payload.get("summary"), dict) else {}
    unacked_actions = sum(1 for a in action_queue if not a.get("acknowledged"))
    eff_aoc_exempt = max(aoc_exempt_ports, link_aoc_exempt, _clean_nonneg_int(raw_sum.get("aocExemptCount"), 0))

    summary_out = {
        "switchesTotal": max(len(switches_out), _clean_nonneg_int(raw_sum.get("switchesTotal"), len(switches_out))),
        "switchesDirectCount": switches_direct,
        "switchesPeerMirrorCount": switches_mirror,
        "linksTotal": len(links_out),
        "actionNowCount": cnt_now,
        "cleanOrReplaceCount": cnt_clean,
        "watchCount": cnt_watch,
        "healthyCount": cnt_healthy,
        "aocExemptCount": eff_aoc_exempt,
        "unacknowledgedActionCount": unacked_actions,
        "deltaCount": _clean_nonneg_int(raw_sum.get("deltaCount"), len(deltas_out)),
        "byMedia": media_counts,
    }

    age_int = int(round(age_sec)) if isinstance(age_sec, (int, float)) else None
    return {
        "schemaVersion": 1,
        "collectedAt": collected_at,
        "collectorHost": collector_host,
        "ageSec": age_int,
        "isStale": bool(is_stale),
        "cadence": cadence,
        "summary": summary_out,
        "actionQueue": action_queue,
        "deltas": deltas_out,
        "switches": switches_out,
        "links": links_out,
    }


def redact_optical_fleet_for_viewer(
    snapshot: Dict[str, Any],
    *,
    mask_serials: bool = True,
) -> Dict[str, Any]:
    """Masks private LAN IPv4s and transceiver serial numbers for non-admin viewers."""
    snap = copy.deepcopy(snapshot)
    if isinstance(snap.get("collectorHost"), str):
        snap["collectorHost"] = _IPV4_PORT_RE.sub("已隐藏", snap["collectorHost"])

    def _scrub_entry(item: Dict[str, Any]) -> None:
        if mask_serials and item.get("serial"):
            item["serial"] = mask_serial_for_viewer(str(item["serial"]))
        for str_key in ("sop", "peerLabel", "coverageLabel"):
            if isinstance(item.get(str_key), str) and item[str_key]:
                item[str_key] = _IPV4_PORT_RE.sub("已隐藏", item[str_key])
        if isinstance(item.get("reasons"), list):
            item["reasons"] = [_IPV4_PORT_RE.sub("已隐藏", str(r)) for r in item["reasons"]]

    for act in snap.get("actionQueue") or []:
        if isinstance(act, dict):
            _scrub_entry(act)

    for dlt in snap.get("deltas") or []:
        if isinstance(dlt, dict):
            if mask_serials and dlt.get("serial"):
                dlt["serial"] = mask_serial_for_viewer(str(dlt["serial"]))
            if isinstance(dlt.get("detail"), str) and dlt["detail"]:
                dlt["detail"] = _IPV4_PORT_RE.sub("已隐藏", dlt["detail"])

    for sw in snap.get("switches") or []:
        if not isinstance(sw, dict):
            continue
        _scrub_entry(sw)
        for p in sw.get("ports") or []:
            if isinstance(p, dict):
                _scrub_entry(p)

    for lk in snap.get("links") or []:
        if isinstance(lk, dict):
            _scrub_entry(lk)

    return snap
