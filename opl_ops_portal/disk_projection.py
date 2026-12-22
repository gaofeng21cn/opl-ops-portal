from __future__ import annotations

import copy
import re
from typing import Any, Dict, List, Optional

VERDICT_RANK: Dict[str, int] = {
    "replace_now": 3,
    "replace_preventive": 2,
    "watch": 1,
    "healthy": 0,
}

VERDICT_LABELS_ZH: Dict[str, str] = {
    "replace_now": "立即更换",
    "replace_preventive": "预防性更换",
    "watch": "重点观察",
    "healthy": "健康在役",
}

VALID_MEDIA = frozenset({"HDD", "SSD", "NVMe", "BAY"})
_IPV4_PORT_RE = re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b")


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


def format_drive_bytes(cap_bytes: Optional[int]) -> str:
    if not isinstance(cap_bytes, int) or cap_bytes <= 0:
        return ""
    tb_dec = cap_bytes / 1_000_000_000_000.0
    if tb_dec >= 0.95:
        if tb_dec >= 9.95:
            return f"{tb_dec:.0f} TB"
        return f"{tb_dec:.2f} TB".rstrip("0").rstrip(".") + " TB" if False else f"{tb_dec:.2f}".rstrip("0").rstrip(".") + " TB"
    gb_dec = cap_bytes / 1_000_000_000.0
    if gb_dec >= 1.0:
        return f"{gb_dec:.0f} GB"
    return f"{cap_bytes / (1024.0 ** 2):.0f} MiB"


def mask_serial_for_viewer(serial: str) -> str:
    s = str(serial or "").strip()
    if not s:
        return ""
    if len(s) <= 4:
        return "****"
    if len(s) <= 7:
        return f"{s[:2]}***{s[-1:]}"
    return f"{s[:3]}****{s[-3:]}"


def _normalize_verdict(raw: Any) -> str:
    v = str(raw or "").strip().lower()
    return v if v in VERDICT_RANK else "healthy"


def _normalize_media(raw: Any) -> str:
    m = str(raw or "").strip()
    if m.upper() == "NVME":
        return "NVMe"
    if m.upper() in VALID_MEDIA:
        return m.upper()
    return "HDD"


def normalize_disk_fleet_snapshot_v1(
    raw_payload: Dict[str, Any],
    *,
    age_sec: Optional[float] = None,
    is_stale: bool = False,
) -> Dict[str, Any]:
    """Normalizes a disk-fleet.v1 collector JSON snapshot with deterministic counts & actionQueue ordering."""
    collected_at = str(raw_payload.get("collectedAt") or "").strip() or None
    collector_host = str(raw_payload.get("collectorHost") or "").strip()
    raw_cadence = raw_payload.get("cadence") if isinstance(raw_payload.get("cadence"), dict) else {}
    cadence = {
        "interval": str(raw_cadence.get("interval") or "weekly"),
        "scheduleLabel": str(raw_cadence.get("scheduleLabel") or "每周一定期巡检"),
        "notifyMode": str(raw_cadence.get("notifyMode") or "on_action_or_delta"),
    }

    raw_nodes = [n for n in (raw_payload.get("nodes") or []) if isinstance(n, dict)]
    nodes_out: List[Dict[str, Any]] = []
    synthesized_actions: List[Dict[str, Any]] = []

    total_drives = 0
    cnt_now = 0
    cnt_prev = 0
    cnt_watch = 0
    cnt_healthy = 0
    missing_hs_bays = 0
    media_counts = {"hdd": 0, "ssd": 0, "nvme": 0}
    nodes_scanned = 0

    for idx_n, rn in enumerate(raw_nodes):
        nid = str(rn.get("id") or rn.get("nodeId") or f"node-{idx_n + 1}").strip()
        if not nid:
            continue
        rack_id = str(rn.get("rackId") or "").strip()
        u_label = str(rn.get("uLabel") or "").strip()
        scan_ok = bool(rn.get("scanOk", True))
        if scan_ok:
            nodes_scanned += 1

        raw_drives = [d for d in (rn.get("drives") or []) if isinstance(d, dict)]
        drives_out: List[Dict[str, Any]] = []
        n_now = 0
        n_prev = 0
        n_watch = 0
        n_healthy = 0
        n_physical = 0
        worst_v = "healthy"

        for idx_d, rd in enumerate(raw_drives):
            slot = str(rd.get("slot") or f"Slot {idx_d}").strip()
            did = str(rd.get("id") or f"{nid}:{slot}").strip()
            media = _normalize_media(rd.get("media"))
            verdict = _normalize_verdict(rd.get("verdict"))
            verdict_label = str(rd.get("verdictLabel") or VERDICT_LABELS_ZH[verdict]).strip()
            cap_bytes = _clean_opt_int(rd.get("capacityBytes"))
            cap_label = str(rd.get("capacityLabel") or "").strip() or format_drive_bytes(cap_bytes)
            acked = bool(rd.get("acknowledged", False))
            reasons = [str(x).strip() for x in (rd.get("reasons") or []) if str(x).strip()]

            if VERDICT_RANK[verdict] > VERDICT_RANK[worst_v]:
                worst_v = verdict

            if media == "BAY":
                missing_hs_bays += 1
            else:
                n_physical += 1
                total_drives += 1
                if media == "HDD":
                    media_counts["hdd"] += 1
                elif media == "SSD":
                    media_counts["ssd"] += 1
                elif media == "NVMe":
                    media_counts["nvme"] += 1

            if verdict == "replace_now":
                n_now += 1
                cnt_now += 1
            elif verdict == "replace_preventive":
                n_prev += 1
                cnt_prev += 1
            elif verdict == "watch":
                n_watch += 1
                cnt_watch += 1
            else:
                n_healthy += 1
                if media != "BAY":
                    cnt_healthy += 1

            smart_passed_raw = rd.get("smartPassed")
            smart_passed = smart_passed_raw if isinstance(smart_passed_raw, bool) else None

            d_norm: Dict[str, Any] = {
                "id": did,
                "slot": slot,
                "device": str(rd.get("device") or "").strip(),
                "protocol": str(rd.get("protocol") or "").strip(),
                "media": media,
                "model": str(rd.get("model") or "").strip(),
                "serial": str(rd.get("serial") or "").strip(),
                "firmware": str(rd.get("firmware") or "").strip(),
                "capacityBytes": cap_bytes,
                "capacityLabel": cap_label,
                "role": str(rd.get("role") or "").strip(),
                "smartPassed": smart_passed,
                "tempC": _clean_opt_int(rd.get("tempC")),
                "powerOnHours": _clean_opt_int(rd.get("powerOnHours")),
                "wearPct": _clean_opt_int(rd.get("wearPct")),
                "availSparePct": _clean_opt_int(rd.get("availSparePct")),
                "reallocated": _clean_nonneg_int(rd.get("reallocated"), 0),
                "pendingUncorrectable": _clean_nonneg_int(rd.get("pendingUncorrectable"), 0),
                "mediaUnc": _clean_nonneg_int(rd.get("mediaUnc"), 0),
                "recentUnc7d": bool(rd.get("recentUnc7d", False)),
                "crcErrors": _clean_nonneg_int(rd.get("crcErrors"), 0),
                "verdict": verdict,
                "verdictLabel": verdict_label,
                "acknowledged": acked,
                "rmaBadge": str(rd.get("rmaBadge") or "").strip(),
                "partNumber": str(rd.get("partNumber") or "").strip(),
                "reasons": reasons,
                "sop": str(rd.get("sop") or "").strip(),
            }
            drives_out.append(d_norm)

            if verdict in ("replace_now", "replace_preventive"):
                synthesized_actions.append(
                    {
                        "nodeId": nid,
                        "rackId": rack_id,
                        "uLabel": u_label,
                        "driveId": did,
                        "slot": slot,
                        "device": d_norm["device"],
                        "model": d_norm["model"],
                        "serial": d_norm["serial"],
                        "media": media,
                        "capacityLabel": cap_label,
                        "role": d_norm["role"],
                        "reallocated": d_norm["reallocated"],
                        "pendingUncorrectable": d_norm["pendingUncorrectable"],
                        "mediaUnc": d_norm["mediaUnc"],
                        "recentUnc7d": d_norm["recentUnc7d"],
                        "wearPct": d_norm["wearPct"],
                        "verdict": verdict,
                        "verdictLabel": verdict_label,
                        "acknowledged": acked,
                        "rmaBadge": d_norm["rmaBadge"],
                        "partNumber": d_norm["partNumber"],
                        "reasons": reasons,
                        "sop": d_norm["sop"],
                    }
                )

        if not scan_ok and worst_v == "healthy":
            worst_v = "watch"

        hs_raw = rn.get("hotsparesReady")
        hs_val = _clean_opt_int(hs_raw) if hs_raw is not None else None

        nodes_out.append(
            {
                "id": nid,
                "rackId": rack_id,
                "uLabel": u_label,
                "group": str(rn.get("group") or "").strip(),
                "role": str(rn.get("role") or "").strip(),
                "serverModel": str(rn.get("serverModel") or "").strip(),
                "controllerSummary": str(rn.get("controllerSummary") or "").strip(),
                "scanOk": scan_ok,
                "scanError": str(rn.get("scanError") or "").strip(),
                "worstVerdict": worst_v,
                "hotsparesReady": hs_val,
                "counts": {
                    "total": n_physical,
                    "replaceNow": n_now,
                    "replacePreventive": n_prev,
                    "watch": n_watch,
                    "healthy": n_healthy if n_physical > 0 else 0,
                },
                "drives": drives_out,
            }
        )

    raw_actions = raw_payload.get("actionQueue")
    if isinstance(raw_actions, list) and len(raw_actions) > 0 and not synthesized_actions:
        action_queue = [copy.deepcopy(a) for a in raw_actions if isinstance(a, dict)]
    else:
        action_queue = synthesized_actions

    action_queue.sort(
        key=lambda a: (
            -VERDICT_RANK.get(str(a.get("verdict") or "healthy"), 0),
            1 if a.get("acknowledged") else 0,
            str(a.get("nodeId") or ""),
            str(a.get("slot") or ""),
        )
    )

    deltas_out = [copy.deepcopy(d) for d in (raw_payload.get("deltas") or []) if isinstance(d, dict)]
    raw_sum = raw_payload.get("summary") if isinstance(raw_payload.get("summary"), dict) else {}
    unacked_actions = sum(1 for a in action_queue if not a.get("acknowledged"))

    summary_out = {
        "nodesTotal": max(len(nodes_out), _clean_nonneg_int(raw_sum.get("nodesTotal"), len(nodes_out))),
        "nodesScanned": nodes_scanned,
        "drivesTotal": total_drives,
        "replaceNowCount": cnt_now,
        "replacePreventiveCount": cnt_prev,
        "watchCount": cnt_watch,
        "healthyCount": cnt_healthy,
        "missingHotspareBays": missing_hs_bays,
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
        "nodes": nodes_out,
    }


def redact_disk_fleet_for_viewer(
    snapshot: Dict[str, Any],
    *,
    mask_serials: bool = True,
) -> Dict[str, Any]:
    """Masks private LAN IPv4s and optionally serial numbers for non-admin viewers."""
    snap = copy.deepcopy(snapshot)
    if isinstance(snap.get("collectorHost"), str):
        snap["collectorHost"] = _IPV4_PORT_RE.sub("已隐藏", snap["collectorHost"])

    for act in snap.get("actionQueue") or []:
        if not isinstance(act, dict):
            continue
        if mask_serials and act.get("serial"):
            act["serial"] = mask_serial_for_viewer(str(act["serial"]))
        if isinstance(act.get("sop"), str) and act["sop"]:
            act["sop"] = _IPV4_PORT_RE.sub("已隐藏", act["sop"])
        if isinstance(act.get("reasons"), list):
            act["reasons"] = [_IPV4_PORT_RE.sub("已隐藏", str(r)) for r in act["reasons"]]

    for node in snap.get("nodes") or []:
        if not isinstance(node, dict):
            continue
        if isinstance(node.get("controllerSummary"), str) and node["controllerSummary"]:
            node["controllerSummary"] = _IPV4_PORT_RE.sub("已隐藏", node["controllerSummary"])
        for drv in node.get("drives") or []:
            if not isinstance(drv, dict):
                continue
            if mask_serials and drv.get("serial"):
                drv["serial"] = mask_serial_for_viewer(str(drv["serial"]))
            if isinstance(drv.get("sop"), str) and drv["sop"]:
                drv["sop"] = _IPV4_PORT_RE.sub("已隐藏", drv["sop"])
            if isinstance(drv.get("reasons"), list):
                drv["reasons"] = [_IPV4_PORT_RE.sub("已隐藏", str(r)) for r in drv["reasons"]]

    return snap
