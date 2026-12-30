from __future__ import annotations

import copy
import math
import re
from typing import Any, Dict, List, Optional

_IPV4_PORT_RE = re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b")

VALID_DERIVED_STATES = frozenset({"operational", "degraded", "critical"})
VALID_DIAG_SEVERITIES = frozenset({"critical", "warning", "opportunity", "healthy"})
DIAG_SEVERITY_RANK: Dict[str, int] = {
    "critical": 3,
    "warning": 2,
    "opportunity": 1,
    "healthy": 0,
}
DIAG_STATUS_LABELS_ZH: Dict[str, str] = {
    "critical": "立即处置",
    "warning": "建议关注",
    "opportunity": "可调优空间",
    "healthy": "健康达标",
}


def _clean_int(val: Any, default: int = 0, minimum: Optional[int] = 0) -> int:
    if isinstance(val, bool) or val is None:
        return default
    try:
        num = float(val)
        if not math.isfinite(num):
            return default
        out = int(round(num))
        if minimum is not None and out < minimum:
            return minimum
        return out
    except (TypeError, ValueError):
        return default


def _clean_opt_float(
    val: Any,
    digits: int = 2,
    low: Optional[float] = None,
    high: Optional[float] = None,
) -> Optional[float]:
    if isinstance(val, bool) or val is None:
        return None
    try:
        num = float(val)
        if not math.isfinite(num):
            return None
        if low is not None and num < low:
            num = low
        if high is not None and num > high:
            num = high
        return round(num, digits)
    except (TypeError, ValueError):
        return None


def _clean_float(
    val: Any,
    default: float = 0.0,
    digits: int = 2,
    low: Optional[float] = 0.0,
    high: Optional[float] = None,
) -> float:
    res = _clean_opt_float(val, digits=digits, low=low, high=high)
    return default if res is None else res


def _clean_opt_bool(val: Any) -> Optional[bool]:
    if isinstance(val, bool):
        return val
    if isinstance(val, (int, float)) and math.isfinite(float(val)):
        return float(val) >= 0.5
    return None


def normalize_llm_status_snapshot_v1(
    raw_payload: Dict[str, Any],
    *,
    age_sec: Optional[float] = None,
    is_stale: bool = False,
) -> Dict[str, Any]:
    """Normalize an llm-status.v1 snapshot with deterministic types, bounds, and diagnostic ordering."""
    collected_at = str(raw_payload.get("collectedAt") or "").strip() or None
    collector_host = str(raw_payload.get("collectorHost") or "").strip()
    raw_state = str(raw_payload.get("derivedState") or "operational").strip().lower()
    derived_state = raw_state if raw_state in VALID_DERIVED_STATES else "operational"
    if is_stale and derived_state == "operational":
        derived_state = "degraded"

    default_state_labels = {
        "operational": "双实例在线 · 推理服务运行正常",
        "degraded": "推理队列繁忙或部分链路降级",
        "critical": "推理核心服务异常",
    }
    state_label = str(raw_payload.get("stateLabel") or default_state_labels[derived_state]).strip()

    raw_svc = raw_payload.get("service") if isinstance(raw_payload.get("service"), dict) else {}
    service_out = {
        "nodeId": str(raw_svc.get("nodeId") or "").strip(),
        "rackLabel": str(raw_svc.get("rackLabel") or "").strip(),
        "modelName": str(raw_svc.get("modelName") or "LLM Service").strip(),
        "modelId": str(raw_svc.get("modelId") or "").strip(),
        "engineName": str(raw_svc.get("engineName") or "").strip(),
        "topologyLabel": str(raw_svc.get("topologyLabel") or "").strip(),
        "internalEndpoint": str(raw_svc.get("internalEndpoint") or "").strip(),
        "docUrl": str(raw_svc.get("docUrl") or "").strip(),
        "docLabel": str(raw_svc.get("docLabel") or "API 调用教程").strip(),
        "probeUp": _clean_opt_bool(raw_svc.get("probeUp")),
        "probeLatencyMs": _clean_opt_float(raw_svc.get("probeLatencyMs"), digits=1, low=0.0),
    }

    raw_tp = raw_payload.get("throughput") if isinstance(raw_payload.get("throughput"), dict) else {}
    decode_tps = _clean_float(raw_tp.get("decodeTokPerSec"), 0.0, digits=1, low=0.0)
    prefill_tps = _clean_float(raw_tp.get("prefillTokPerSec"), 0.0, digits=1, low=0.0)
    total_tps_raw = _clean_opt_float(raw_tp.get("totalTokPerSec"), digits=1, low=0.0)
    total_tps = total_tps_raw if total_tps_raw is not None else round(decode_tps + prefill_tps, 1)
    throughput_out = {
        "decodeTokPerSec": decode_tps,
        "prefillTokPerSec": prefill_tps,
        "totalTokPerSec": total_tps,
        "perStreamDecodeTokPerSec": _clean_opt_float(raw_tp.get("perStreamDecodeTokPerSec"), digits=1, low=0.0),
        "tpotAvgMs": _clean_opt_float(raw_tp.get("tpotAvgMs"), digits=1, low=0.0),
        "perStreamSource": str(raw_tp.get("perStreamSource") or "").strip(),
        "peak24hTokPerSec": _clean_opt_float(raw_tp.get("peak24hTokPerSec"), digits=1, low=0.0),
        "offPeak24hAvgUtilPct": _clean_opt_float(raw_tp.get("offPeak24hAvgUtilPct"), digits=1, low=0.0, high=100.0),
        "runningRequests": _clean_int(raw_tp.get("runningRequests"), 0),
        "waitingRequests": _clean_int(raw_tp.get("waitingRequests"), 0),
        "goodputPct5m": _clean_opt_float(raw_tp.get("goodputPct5m"), digits=2, low=0.0, high=100.0),
        "requests5m": _clean_int(raw_tp.get("requests5m"), 0),
        "requests1h": _clean_int(raw_tp.get("requests1h"), 0),
    }

    raw_lat = raw_payload.get("latency") if isinstance(raw_payload.get("latency"), dict) else {}
    ttft_p50 = _clean_opt_float(raw_lat.get("streamingTtftP50Ms"), digits=1, low=0.0)
    ttft_p95 = _clean_opt_float(raw_lat.get("streamingTtftP95Ms"), digits=1, low=0.0)
    ttft_ratio = _clean_opt_float(raw_lat.get("streamingTtftTailRatio"), digits=2, low=0.0)
    if ttft_ratio is None and ttft_p50 and ttft_p50 > 0 and ttft_p95 is not None:
        ttft_ratio = round(ttft_p95 / ttft_p50, 2)

    e2e_p50 = _clean_opt_float(raw_lat.get("e2eP50Sec"), digits=2, low=0.0)
    e2e_p95 = _clean_opt_float(raw_lat.get("e2eP95Sec"), digits=2, low=0.0)
    e2e_ratio = _clean_opt_float(raw_lat.get("e2eTailRatio"), digits=2, low=0.0)
    if e2e_ratio is None and e2e_p50 and e2e_p50 > 0 and e2e_p95 is not None:
        e2e_ratio = round(e2e_p95 / e2e_p50, 2)

    latency_out = {
        "streamingTtftP50Ms": ttft_p50,
        "streamingTtftP95Ms": ttft_p95,
        "streamingTtftTailRatio": ttft_ratio,
        "streamingSampleCount5m": _clean_int(raw_lat.get("streamingSampleCount5m"), 0),
        "e2eP50Sec": e2e_p50,
        "e2eP95Sec": e2e_p95,
        "e2eTailRatio": e2e_ratio,
        "e2eSampleCount5m": _clean_int(raw_lat.get("e2eSampleCount5m"), 0),
        "disconnect499Count5m": _clean_int(raw_lat.get("disconnect499Count5m"), 0),
        "throttle429Count5m": _clean_int(raw_lat.get("throttle429Count5m"), 0),
        "error5xxCount5m": _clean_int(raw_lat.get("error5xxCount5m"), 0),
        "disconnect499Count1h": _clean_int(raw_lat.get("disconnect499Count1h"), 0),
        "throttle429Count1h": _clean_int(raw_lat.get("throttle429Count1h"), 0),
        "error5xxCount1h": _clean_int(raw_lat.get("error5xxCount1h"), 0),
    }

    raw_hw = raw_payload.get("hardware") if isinstance(raw_payload.get("hardware"), dict) else {}
    gpus_out: List[Dict[str, Any]] = []
    for idx, rg in enumerate(raw_hw.get("gpus") or []):
        if not isinstance(rg, dict):
            continue
        gpus_out.append(
            {
                "index": _clean_int(rg.get("index"), idx),
                "utilPct": _clean_float(rg.get("utilPct"), 0.0, digits=1, low=0.0, high=100.0),
                "vramUsedGib": _clean_float(rg.get("vramUsedGib"), 0.0, digits=1, low=0.0),
                "vramTotalGib": _clean_float(rg.get("vramTotalGib"), 0.0, digits=1, low=0.0),
                "tempC": _clean_opt_float(rg.get("tempC"), digits=1, low=0.0),
                "powerWatts": _clean_opt_float(rg.get("powerWatts"), digits=0, low=0.0),
            }
        )
    gpus_out.sort(key=lambda g: g["index"])

    hardware_out = {
        "gpuCount": _clean_int(raw_hw.get("gpuCount"), len(gpus_out)),
        "gpuModel": str(raw_hw.get("gpuModel") or "").strip(),
        "gpuUtilAvgPct": _clean_opt_float(raw_hw.get("gpuUtilAvgPct"), digits=1, low=0.0, high=100.0),
        "gpuUtilMaxPct": _clean_opt_float(raw_hw.get("gpuUtilMaxPct"), digits=1, low=0.0, high=100.0),
        "vramUsedGib": _clean_opt_float(raw_hw.get("vramUsedGib"), digits=1, low=0.0),
        "vramTotalGib": _clean_opt_float(raw_hw.get("vramTotalGib"), digits=1, low=0.0),
        "vramUsedPct": _clean_opt_float(raw_hw.get("vramUsedPct"), digits=1, low=0.0, high=100.0),
        "tempAvgC": _clean_opt_float(raw_hw.get("tempAvgC"), digits=1, low=0.0),
        "tempMaxC": _clean_opt_float(raw_hw.get("tempMaxC"), digits=1, low=0.0),
        "powerTotalWatts": _clean_opt_float(raw_hw.get("powerTotalWatts"), digits=0, low=0.0),
        "hostMemAvailGib": _clean_opt_float(raw_hw.get("hostMemAvailGib"), digits=1, low=0.0),
        "hostMemTotalGib": _clean_opt_float(raw_hw.get("hostMemTotalGib"), digits=1, low=0.0),
        "hostMemUsedPct": _clean_opt_float(raw_hw.get("hostMemUsedPct"), digits=1, low=0.0, high=100.0),
        "shmUsedGib": _clean_opt_float(raw_hw.get("shmUsedGib"), digits=1, low=0.0),
        "shmTotalGib": _clean_opt_float(raw_hw.get("shmTotalGib"), digits=1, low=0.0),
        "shmUsedPct": _clean_opt_float(raw_hw.get("shmUsedPct"), digits=1, low=0.0, high=100.0),
        "gpus": gpus_out,
    }

    raw_cm = raw_payload.get("cacheAndMemory") if isinstance(raw_payload.get("cacheAndMemory"), dict) else {}
    cache_out = {
        "kvUsageAvgPct": _clean_opt_float(raw_cm.get("kvUsageAvgPct"), digits=2, low=0.0, high=100.0),
        "kvUsageMaxPct": _clean_opt_float(raw_cm.get("kvUsageMaxPct"), digits=2, low=0.0, high=100.0),
        "kvTokensTotal": _clean_int(raw_cm.get("kvTokensTotal"), 0),
        "kvTokensCached": _clean_int(raw_cm.get("kvTokensCached"), 0),
        "kvTokensActive": _clean_int(raw_cm.get("kvTokensActive"), 0),
        "prefixHitPct": _clean_opt_float(raw_cm.get("prefixHitPct"), digits=1, low=0.0, high=100.0),
        "prefixRequestHitPct": _clean_opt_float(raw_cm.get("prefixRequestHitPct"), digits=1, low=0.0, high=100.0),
        "routerCacheHitPct": _clean_opt_float(raw_cm.get("routerCacheHitPct"), digits=1, low=0.0, high=100.0),
        "hostKvDramGib": _clean_opt_float(raw_cm.get("hostKvDramGib"), digits=1, low=0.0),
        "zkvCompressionRatio": _clean_opt_float(raw_cm.get("zkvCompressionRatio"), digits=2, low=0.0),
        "preemptionsTotal": _clean_int(raw_cm.get("preemptionsTotal"), 0),
        "preemptions1h": _clean_int(raw_cm.get("preemptions1h"), 0),
        "failedRequests1h": _clean_int(raw_cm.get("failedRequests1h"), 0),
        "engramDiskWaitRatioPct": _clean_opt_float(raw_cm.get("engramDiskWaitRatioPct"), digits=3, low=0.0, high=100.0),
        "engramDiskWaitSec1h": _clean_opt_float(raw_cm.get("engramDiskWaitSec1h"), digits=3, low=0.0),
        "seleneReady": _clean_opt_bool(raw_cm.get("seleneReady")),
        "seleneSessions": _clean_int(raw_cm.get("seleneSessions"), 0),
        "seleneMemoryUsedGib": _clean_opt_float(raw_cm.get("seleneMemoryUsedGib"), digits=2, low=0.0),
        "seleneMemoryCapGib": _clean_opt_float(raw_cm.get("seleneMemoryCapGib"), digits=0, low=0.0),
        "seleneDiskUsedGib": _clean_opt_float(raw_cm.get("seleneDiskUsedGib"), digits=2, low=0.0),
        "seleneDiskCapGib": _clean_opt_float(raw_cm.get("seleneDiskCapGib"), digits=0, low=0.0),
        "seleneTtlHours": _clean_int(raw_cm.get("seleneTtlHours"), 24),
        "selenePutsError1h": _clean_int(raw_cm.get("selenePutsError1h"), 0),
        "selenePutsBudget1h": _clean_int(raw_cm.get("selenePutsBudget1h"), 0),
    }

    replicas_out: List[Dict[str, Any]] = []
    for idx, rr in enumerate(raw_payload.get("replicas") or []):
        if not isinstance(rr, dict):
            continue
        rid = str(rr.get("id") or f"replica-{idx}").strip()
        replicas_out.append(
            {
                "id": rid,
                "label": str(rr.get("label") or rid).strip(),
                "numaNode": str(rr.get("numaNode") or "").strip(),
                "gpuRange": str(rr.get("gpuRange") or "").strip(),
                "up": bool(_clean_opt_bool(rr.get("up"))),
                "runningRequests": _clean_int(rr.get("runningRequests"), 0),
                "waitingRequests": _clean_int(rr.get("waitingRequests"), 0),
                "routerInflight": _clean_int(rr.get("routerInflight"), 0),
                "kvUsagePct": _clean_float(rr.get("kvUsagePct"), 0.0, digits=2, low=0.0, high=100.0),
                "kvTokensTotal": _clean_int(rr.get("kvTokensTotal"), 0),
                "kvTokensCached": _clean_int(rr.get("kvTokensCached"), 0),
                "prefixHitPct": _clean_float(rr.get("prefixHitPct"), 0.0, digits=1, low=0.0, high=100.0),
                "hostCacheGib": _clean_opt_float(rr.get("hostCacheGib"), digits=1, low=0.0),
                "decodeTokPerSec": _clean_float(rr.get("decodeTokPerSec"), 0.0, digits=1, low=0.0),
                "prefillTokPerSec": _clean_float(rr.get("prefillTokPerSec"), 0.0, digits=1, low=0.0),
                "perStreamDecodeTokPerSec": _clean_opt_float(rr.get("perStreamDecodeTokPerSec"), digits=1, low=0.0),
                "tpotAvgMs": _clean_opt_float(rr.get("tpotAvgMs"), digits=1, low=0.0),
                "routeCacheHits": _clean_int(rr.get("routeCacheHits"), 0),
                "routeLeastLoad": _clean_int(rr.get("routeLeastLoad"), 0),
                "routeSpillover": _clean_int(rr.get("routeSpillover"), 0),
            }
        )

    raw_qos = raw_payload.get("qos") if isinstance(raw_payload.get("qos"), dict) else {}
    tiers_out: List[Dict[str, Any]] = []
    for rt in raw_qos.get("scheduleTiers") or []:
        if not isinstance(rt, dict) or not rt.get("id"):
            continue
        tiers_out.append(
            {
                "id": str(rt["id"]).strip(),
                "label": str(rt.get("label") or rt["id"]).strip(),
                "window": str(rt.get("window") or "").strip(),
                "baseCap": _clean_int(rt.get("baseCap"), 0),
                "minCap": _clean_int(rt.get("minCap"), 0),
                "perIpCap": _clean_int(rt.get("perIpCap"), 0),
                "isCurrent": bool(rt.get("isCurrent", False)),
            }
        )
    tips_out = [str(t).strip() for t in (raw_qos.get("memberTips") or []) if str(t).strip()]
    qos_out = {
        "routerUp": _clean_opt_bool(raw_qos.get("routerUp")),
        "healthyWorkers": _clean_int(raw_qos.get("healthyWorkers"), 0),
        "totalWorkers": _clean_int(raw_qos.get("totalWorkers"), max(len(replicas_out), 2)),
        "activeTier": str(raw_qos.get("activeTier") or "").strip(),
        "activeTierLabel": str(raw_qos.get("activeTierLabel") or "").strip(),
        "scheduleSummary": str(raw_qos.get("scheduleSummary") or "").strip(),
        "asymmetricMode": bool(raw_qos.get("asymmetricMode", False)),
        "borrowState": str(raw_qos.get("borrowState") or "").strip(),
        "n0BatchCap": _clean_int(raw_qos.get("n0BatchCap"), 0),
        "n0BatchInflight": _clean_int(raw_qos.get("n0BatchInflight"), 0),
        "n1BatchCap": _clean_int(raw_qos.get("n1BatchCap"), 0),
        "n1BatchInflight": _clean_int(raw_qos.get("n1BatchInflight"), 0),
        "priorityInflight": _clean_int(raw_qos.get("priorityInflight"), 0),
        "batchInflight": _clean_int(raw_qos.get("batchInflight"), 0),
        "batchEffectiveCap": _clean_int(raw_qos.get("batchEffectiveCap"), 0),
        "batchBaseCap": _clean_int(raw_qos.get("batchBaseCap"), 0),
        "batchPerIpCap": _clean_int(raw_qos.get("batchPerIpCap"), 0),
        "batchActiveIps": _clean_int(raw_qos.get("batchActiveIps"), 0),
        "workConservingActive": bool(raw_qos.get("workConservingActive", False)),
        "batchQueued": _clean_int(raw_qos.get("batchQueued"), 0),
        "batchMaxQueued": _clean_int(raw_qos.get("batchMaxQueued"), 512),
        "queueTimeoutSec": _clean_int(raw_qos.get("queueTimeoutSec"), 240),
        "batchThrottled1h": _clean_int(raw_qos.get("batchThrottled1h"), 0),
        "batchRejected1h": _clean_int(raw_qos.get("batchRejected1h"), 0),
        "priorityReqs5m": _clean_int(raw_qos.get("priorityReqs5m"), 0),
        "batchReqs5m": _clean_int(raw_qos.get("batchReqs5m"), 0),
        "priorityBorrowN1Ready": _clean_opt_bool(raw_qos.get("priorityBorrowN1Ready")),
        "n1PriorityInflight": _clean_int(raw_qos.get("n1PriorityInflight"), 0),
        "priorityBorrowN1Reqs1h": _clean_int(raw_qos.get("priorityBorrowN1Reqs1h"), 0),
        "scheduleTiers": tiers_out,
        "memberTips": tips_out,
    }

    # Admin-only section 1: Deterministic SRE optimization advisor
    diagnostics_out: Optional[Dict[str, Any]] = None
    raw_diag = raw_payload.get("diagnostics")
    if isinstance(raw_diag, dict):
        diag_items: List[Dict[str, Any]] = []
        counts = {"critical": 0, "warning": 0, "opportunity": 0, "healthy": 0}
        for idx, rd in enumerate(raw_diag.get("items") or []):
            if not isinstance(rd, dict) or not rd.get("title"):
                continue
            sev_raw = str(rd.get("severity") or "healthy").strip().lower()
            sev = sev_raw if sev_raw in VALID_DIAG_SEVERITIES else "healthy"
            counts[sev] += 1
            pills = [str(p).strip() for p in (rd.get("metricPills") or []) if str(p).strip()]
            diag_items.append(
                {
                    "id": str(rd.get("id") or f"diag-{idx + 1}").strip(),
                    "severity": sev,
                    "statusLabel": str(rd.get("statusLabel") or DIAG_STATUS_LABELS_ZH[sev]).strip(),
                    "category": str(rd.get("category") or "性能巡检").strip(),
                    "title": str(rd.get("title") or "").strip(),
                    "evidence": str(rd.get("evidence") or "").strip(),
                    "action": str(rd.get("action") or "").strip(),
                    "benefit": str(rd.get("benefit") or "").strip(),
                    "metricPills": pills,
                }
            )
        diag_items.sort(key=lambda d: (-DIAG_SEVERITY_RANK[d["severity"]], d["id"]))
        diagnostics_out = {
            "summary": {
                "criticalCount": counts["critical"],
                "warningCount": counts["warning"],
                "opportunityCount": counts["opportunity"],
                "healthyCount": counts["healthy"],
                "actionableCount": counts["critical"] + counts["warning"] + counts["opportunity"],
            },
            "items": diag_items,
        }

    # Admin-only section 2: Per-source node call profile & latency/499 attribution
    sources_out: List[Dict[str, Any]] = []
    for idx, rs in enumerate(raw_payload.get("sources") or []):
        if not isinstance(rs, dict):
            continue
        sid = str(rs.get("sourceId") or rs.get("displayName") or f"src-{idx + 1}").strip()
        lane = str(rs.get("lane") or "batch").strip().lower()
        if lane not in ("priority", "batch"):
            lane = "batch"
        sources_out.append(
            {
                "sourceId": sid,
                "displayName": str(rs.get("displayName") or sid).strip(),
                "roleLabel": str(rs.get("roleLabel") or "").strip(),
                "ip": str(rs.get("ip") or "").strip(),
                "lane": lane,
                "liveInflight": _clean_int(rs.get("liveInflight"), 0),
                "reqs5m": _clean_int(rs.get("reqs5m"), 0),
                "reqs1h": _clean_int(rs.get("reqs1h"), 0),
                "share1hPct": _clean_float(rs.get("share1hPct"), 0.0, digits=1, low=0.0, high=100.0),
                "streamingTtftP50Ms": _clean_opt_float(rs.get("streamingTtftP50Ms"), digits=1, low=0.0),
                "streamingTtftP95Ms": _clean_opt_float(rs.get("streamingTtftP95Ms"), digits=1, low=0.0),
                "e2eP50Sec": _clean_opt_float(rs.get("e2eP50Sec"), digits=2, low=0.0),
                "e2eP95Sec": _clean_opt_float(rs.get("e2eP95Sec"), digits=2, low=0.0),
                "avgReqBytes": _clean_int(rs.get("avgReqBytes"), 0),
                "status2xx1h": _clean_int(rs.get("status2xx1h"), 0),
                "status429_1h": _clean_int(rs.get("status429_1h"), 0),
                "status499_1h": _clean_int(rs.get("status499_1h"), 0),
                "status5xx1h": _clean_int(rs.get("status5xx1h"), 0),
                "cacheHitPct1h": _clean_opt_float(rs.get("cacheHitPct1h"), digits=1, low=0.0, high=100.0),
                "activeUsers": [
                    {
                        "userId": str(au.get("userId") or "").strip(),
                        "displayName": str(au.get("displayName") or au.get("userId") or "").strip(),
                        "connections": _clean_int(au.get("connections"), 0),
                        "jobs": [str(j).strip() for j in (au.get("jobs") or []) if str(j).strip()][:3],
                    }
                    for au in (rs.get("activeUsers") or [])[:12]
                    if isinstance(au, dict) and (au.get("userId") or au.get("displayName"))
                ],
                "note": str(rs.get("note") or "").strip(),
            }
        )
    sources_out.sort(
        key=lambda s: (
            -s["liveInflight"],
            -s["status499_1h"],
            -s["reqs1h"],
            s["sourceId"],
        )
    )

    # Admin-only section 3: Cross-ocean WSS tunnel & external Gateway pool health
    gateway_out: Optional[Dict[str, Any]] = None
    raw_gw = raw_payload.get("gateway")
    if isinstance(raw_gw, dict):
        hops_out: List[Dict[str, Any]] = []
        for rh in raw_gw.get("hops") or []:
            if not isinstance(rh, dict) or not rh.get("label"):
                continue
            hops_out.append(
                {
                    "id": str(rh.get("id") or rh["label"]).strip(),
                    "label": str(rh["label"]).strip(),
                    "subLabel": str(rh.get("subLabel") or "").strip(),
                    "up": _clean_opt_bool(rh.get("up")),
                    "latencyMs": _clean_opt_float(rh.get("latencyMs"), digits=1, low=0.0),
                }
            )
        raw_ss = raw_gw.get("streamSpeed") if isinstance(raw_gw.get("streamSpeed"), dict) else None
        stream_speed_out: Optional[Dict[str, Any]] = None
        if raw_ss is not None:
            raw_loc = raw_ss.get("localDeepseek") if isinstance(raw_ss.get("localDeepseek"), dict) else {}
            raw_cld = raw_ss.get("cloudModels") if isinstance(raw_ss.get("cloudModels"), dict) else {}
            loc_win = str(raw_loc.get("window") or "").strip()
            cld_win = str(raw_cld.get("window") or "").strip()
            stream_speed_out = {
                "localDeepseek": {
                    "window": loc_win if loc_win in ("1h", "24h") else "",
                    "samples": _clean_int(raw_loc.get("samples"), 0),
                    "decodeTpsP50": _clean_opt_float(raw_loc.get("decodeTpsP50"), digits=1, low=0.0),
                    "decodeTpsP10": _clean_opt_float(raw_loc.get("decodeTpsP10"), digits=1, low=0.0),
                    "effectiveTpsP50": _clean_opt_float(raw_loc.get("effectiveTpsP50"), digits=1, low=0.0),
                    "ttftP50Ms": _clean_opt_float(raw_loc.get("ttftP50Ms"), digits=0, low=0.0),
                },
                "cloudModels": {
                    "window": cld_win if cld_win in ("1h", "24h") else "",
                    "samples": _clean_int(raw_cld.get("samples"), 0),
                    "effectiveTpsP50": _clean_opt_float(raw_cld.get("effectiveTpsP50"), digits=1, low=0.0),
                    "effectiveTpsP10": _clean_opt_float(raw_cld.get("effectiveTpsP10"), digits=1, low=0.0),
                    "ttftP50Ms": _clean_opt_float(raw_cld.get("ttftP50Ms"), digits=0, low=0.0),
                },
            }
        gateway_out = {
            "up": _clean_opt_bool(raw_gw.get("up")),
            "httpsProbeUp": _clean_opt_bool(raw_gw.get("httpsProbeUp")),
            "httpsLatencyMs": _clean_opt_float(raw_gw.get("httpsLatencyMs"), digits=1, low=0.0),
            "wstunnelUp": _clean_opt_bool(raw_gw.get("wstunnelUp")),
            "wstunnelLatencyMs": _clean_opt_float(raw_gw.get("wstunnelLatencyMs"), digits=1, low=0.0),
            "deepseekLocalHitPct1h": _clean_opt_float(raw_gw.get("deepseekLocalHitPct1h"), digits=1, low=0.0, high=100.0),
            "deepseekFallbackPct1h": _clean_opt_float(raw_gw.get("deepseekFallbackPct1h"), digits=1, low=0.0, high=100.0),
            "openaiProActive": _clean_int(raw_gw.get("openaiProActive"), 0),
            "openaiProTarget": _clean_int(raw_gw.get("openaiProTarget"), 2),
            "openaiProMax7dUsedPct": _clean_opt_float(raw_gw.get("openaiProMax7dUsedPct"), digits=1, low=0.0, high=100.0),
            "errorAccounts": _clean_int(raw_gw.get("errorAccounts"), 0),
            "fallbackCostUsd1h": _clean_opt_float(raw_gw.get("fallbackCostUsd1h"), digits=2, low=0.0),
            "deepseekFallbackCostUsd1h": _clean_opt_float(raw_gw.get("deepseekFallbackCostUsd1h"), digits=2, low=0.0),
            "stickyEscapes1h": _clean_int(raw_gw.get("stickyEscapes1h"), 0),
            "streamSpeed": stream_speed_out,
            "hops": hops_out,
        }

    # Unified Internal + External user attribution (viewer sees lab members only without USD cost)
    users_out: List[Dict[str, Any]] = []
    for idx, ru in enumerate((raw_payload.get("users") or [])[:64]):
        if not isinstance(ru, dict):
            continue
        uid = str(ru.get("userId") or ru.get("account") or f"user-{idx}").strip()
        if not uid:
            continue
        ch_raw = str(ru.get("channel") or "gateway").strip().lower()
        channel = ch_raw if ch_raw in ("internal", "gateway", "both") else "gateway"
        attr_raw = str(ru.get("attributionMode") or "exact").strip().lower()
        attr_mode = attr_raw if attr_raw in ("exact", "socket_live", "hybrid") else "exact"
        users_out.append(
            {
                "userId": uid,
                "displayName": str(ru.get("displayName") or uid).strip(),
                "account": str(ru.get("account") or uid).strip(),
                "roleTag": str(ru.get("roleTag") or "").strip(),
                "isExternal": bool(ru.get("isExternal", False)),
                "channel": channel,
                "isLive": bool(ru.get("isLive", False)),
                "liveConnections": _clean_int(ru.get("liveConnections"), 0),
                "internalNodes": [str(n).strip() for n in (ru.get("internalNodes") or []) if str(n).strip()][:6],
                "internalJobs": [str(j).strip() for j in (ru.get("internalJobs") or []) if str(j).strip()][:4],
                "internalReqs1hEst": _clean_int(ru.get("internalReqs1hEst"), 0),
                "internalActiveMins1h": _clean_int(ru.get("internalActiveMins1h"), 0),
                "internalActiveMins24h": _clean_int(ru.get("internalActiveMins24h"), 0),
                "gatewayReqs5m": _clean_int(ru.get("gatewayReqs5m"), 0),
                "gatewayReqs1h": _clean_int(ru.get("gatewayReqs1h"), 0),
                "gatewayReqs24h": _clean_int(ru.get("gatewayReqs24h"), 0),
                "gatewayLocalReqs1h": _clean_int(ru.get("gatewayLocalReqs1h"), 0),
                "gatewayLocalReqs24h": _clean_int(ru.get("gatewayLocalReqs24h"), 0),
                "gatewayTokens1h": _clean_int(ru.get("gatewayTokens1h"), 0),
                "gatewayTokens24h": _clean_int(ru.get("gatewayTokens24h"), 0),
                "gatewayCostUsd24h": _clean_opt_float(ru.get("gatewayCostUsd24h"), digits=4, low=0.0),
                "streamSpeedWindow": (
                    str(ru.get("streamSpeedWindow") or "").strip()
                    if str(ru.get("streamSpeedWindow") or "").strip() in ("1h", "24h")
                    else ""
                ),
                "streamSamples": _clean_int(ru.get("streamSamples"), 0),
                "effectiveTpsP50": _clean_opt_float(ru.get("effectiveTpsP50"), digits=1, low=0.0),
                "effectiveTpsP10": _clean_opt_float(ru.get("effectiveTpsP10"), digits=1, low=0.0),
                "localDecodeTpsP50": _clean_opt_float(ru.get("localDecodeTpsP50"), digits=1, low=0.0),
                "ttftP50Ms": _clean_opt_float(ru.get("ttftP50Ms"), digits=0, low=0.0),
                "models": [str(m).strip() for m in (ru.get("models") or []) if str(m).strip()][:4],
                "lastActiveAt": str(ru.get("lastActiveAt") or "").strip(),
                "attributionMode": attr_mode,
            }
        )
    users_out.sort(
        key=lambda u: (
            not u["isLive"],
            -u["liveConnections"],
            -u["gatewayReqs5m"],
            -(u["internalReqs1hEst"] + u["gatewayReqs1h"]),
            -u["gatewayTokens24h"],
            u["userId"],
        )
    )

    age_int = int(round(age_sec)) if isinstance(age_sec, (int, float)) else None
    return {
        "contract": "llm-status.v1",
        "schemaVersion": 1,
        "collectedAt": collected_at,
        "collectorHost": collector_host,
        "ageSec": age_int,
        "isStale": bool(is_stale),
        "adminRedacted": False,
        "derivedState": derived_state,
        "stateLabel": state_label,
        "service": service_out,
        "throughput": throughput_out,
        "latency": latency_out,
        "hardware": hardware_out,
        "cacheAndMemory": cache_out,
        "replicas": replicas_out,
        "qos": qos_out,
        "diagnostics": diagnostics_out,
        "sources": sources_out,
        "users": users_out,
        "gateway": gateway_out,
    }


def redact_llm_status_for_viewer(snapshot: Dict[str, Any]) -> Dict[str, Any]:
    """Strip admin-only Gateway pool internals, per-node client IPs/attribution, and SRE diagnostics for members."""
    snap = copy.deepcopy(snapshot)
    snap["collectorHost"] = ""
    snap["adminRedacted"] = True
    snap["diagnostics"] = None
    snap["sources"] = []
    snap["gateway"] = None

    raw_users = snap.get("users")
    if isinstance(raw_users, list):
        safe_users: List[Dict[str, Any]] = []
        for u in raw_users:
            if not isinstance(u, dict) or u.get("isExternal"):
                continue
            su = dict(u)
            su["gatewayCostUsd24h"] = None
            for uk in ("userId", "account", "displayName"):
                uv = su.get(uk)
                if isinstance(uv, str) and "@" in uv:
                    su[uk] = uv.split("@", 1)[0]
            if isinstance(su.get("internalNodes"), list):
                su["internalNodes"] = [_IPV4_PORT_RE.sub("已隐藏", str(n)) for n in su["internalNodes"]]
            if isinstance(su.get("internalJobs"), list):
                su["internalJobs"] = [_IPV4_PORT_RE.sub("已隐藏", str(j)) for j in su["internalJobs"]]
            safe_users.append(su)
        snap["users"] = safe_users

    svc = snap.get("service")
    if isinstance(svc, dict):
        for key in ("topologyLabel", "internalEndpoint"):
            val = svc.get(key)
            if isinstance(val, str) and val:
                svc[key] = _IPV4_PORT_RE.sub("已隐藏", val)

    qos = snap.get("qos")
    if isinstance(qos, dict):
        if isinstance(qos.get("scheduleSummary"), str) and qos["scheduleSummary"]:
            qos["scheduleSummary"] = _IPV4_PORT_RE.sub("已隐藏", qos["scheduleSummary"])
        if isinstance(qos.get("memberTips"), list):
            qos["memberTips"] = [_IPV4_PORT_RE.sub("已隐藏", str(t)) for t in qos["memberTips"]]

    return snap
