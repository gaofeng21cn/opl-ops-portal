from __future__ import annotations

import copy
import datetime
import re
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

GPU_FREE_UTIL_MAX_PCT = 15.0
GPU_FREE_VRAM_MAX_PCT = 15.0
GPU_HOLD_UTIL_MAX_PCT = 5.0
GPU_HOLD_VRAM_MIN_MIB = 2048.0

STORAGE_ELEVATED_PCT = 75.0
STORAGE_HIGH_WATERMARK_PCT = 85.0
STORAGE_CRITICAL_PCT = 92.0
VALID_STORAGE_CAPACITY_STATES = frozenset({"healthy", "elevated", "high_watermark", "critical", "readonly"})


def classify_storage_capacity_state(
    *,
    used_pct: float,
    read_only: bool = False,
    pool_role: str = "",
    near_full_osds: int = 0,
    health_tag: str = "",
) -> str:
    """4-tier writable pool capacity state machine decoupled from poolRole mission identity."""
    if read_only or pool_role == "cold_archive":
        return "readonly"
    pct = float(used_pct or 0.0)
    if pct >= STORAGE_CRITICAL_PCT:
        return "critical"
    tag_l = str(health_tag or "").lower()
    if pct >= STORAGE_HIGH_WATERMARK_PCT or int(near_full_osds or 0) > 0 or "nearfull" in tag_l or "near_full" in tag_l:
        return "high_watermark"
    if pct >= STORAGE_ELEVATED_PCT:
        return "elevated"
    return "healthy"

_IPV4_PORT_RE = re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b")
_LIVE_EXCLUDED_USER_KEYS = frozenset({
    "billing",
    "storageBreakdown",
    "storageQuota",
    "storageQuotaGib",
    "storageQuotaPct",
    "budget",
    "governance",
})

HARDWARE_GROUP_SPECS = (
    ("hw-accel", "AI 加速服务器", "accelerator"),
    ("hw-cpu-bigmem", "大内存 CPU 节点", "cpu"),
    ("hw-cpu-std", "通用并行 CPU 节点", "cpu"),
)


def parse_legacy_owner_token(raw: Any) -> Tuple[str, str, float]:
    """Fallback parser for Phase 1 v1 string owner tokens like 'Name·uid (42.5G)'."""
    s = str(raw or "").strip()
    if not s:
        return "", "", 0.0
    gib = 0.0
    token = s
    lp = s.find("(")
    if lp > 0:
        token = s[:lp].strip()
        rp = s.find("G)", lp)
        if rp > lp:
            try:
                gib = max(0.0, float(s[lp + 1 : rp].strip()))
            except ValueError:
                gib = 0.0
    else:
        parts = s.split()
        if parts:
            token = parts[0].strip()
    if "·" in token:
        disp, uid = token.split("·", 1)
        uid_clean = uid.strip() or token
        return uid_clean, (disp.strip() or uid_clean), gib
    return token, token, gib


def format_capacity_label(total_gib: float) -> str:
    gib = max(0.0, float(total_gib or 0.0))
    if gib >= 1024.0 * 1024.0:
        return f"{gib / (1024.0 * 1024.0):.2f} PiB"
    if gib >= 1024.0:
        tib = gib / 1024.0
        if tib >= 500.0 and abs(tib - round(tib)) < 0.15:
            return f"{tib:.0f} TiB"
        return f"{tib:.1f} TiB"
    return f"{gib:.1f} GiB"


def classify_gpu_slot_state(
    *,
    node_ok: bool,
    is_inference_host: bool,
    util_pct: Optional[float],
    mem_used_mib: Optional[float],
    mem_total_mib: Optional[float] = None,
    util_10m_avg_pct: Optional[float] = None,
    has_owner: bool = False,
    is_drained: bool = False,
) -> str:
    if not node_ok:
        return "offline"
    u_val = float(util_pct) if isinstance(util_pct, (int, float)) else 0.0
    m_val = float(mem_used_mib) if isinstance(mem_used_mib, (int, float)) else 0.0
    t_val = float(mem_total_mib) if isinstance(mem_total_mib, (int, float)) and float(mem_total_mib) > 0 else 0.0
    vpct = (m_val / t_val * 100.0) if t_val > 0.0 else (100.0 if m_val >= GPU_HOLD_VRAM_MIN_MIB else 0.0)
    if is_inference_host:
        if m_val >= 1024.0 or vpct >= GPU_FREE_VRAM_MAX_PCT or u_val >= GPU_HOLD_UTIL_MAX_PCT or has_owner:
            return "service"
        if is_drained:
            return "reserved"
        return "free"
    is_free = (u_val < GPU_FREE_UTIL_MAX_PCT) and (vpct < GPU_FREE_VRAM_MAX_PCT) and (not has_owner)
    if is_free:
        return "free"
    eff_hold_util = float(util_10m_avg_pct) if isinstance(util_10m_avg_pct, (int, float)) else u_val
    if eff_hold_util <= GPU_HOLD_UTIL_MAX_PCT and (vpct >= GPU_FREE_VRAM_MAX_PCT or m_val >= GPU_HOLD_VRAM_MIN_MIB):
        return "hold"
    return "active"


def normalize_storage_volume(vol: Dict[str, Any]) -> Dict[str, Any]:
    out = dict(vol)
    raw_label = str(out.get("label") or out.get("id") or out.get("mount") or "存储卷").strip()
    total_gib = float(out.get("totalGib") or 0.0)
    used_gib = float(out.get("usedGib") or 0.0)
    used_pct = float(
        out.get("usedPct") if isinstance(out.get("usedPct"), (int, float)) else ((used_gib / total_gib * 100.0) if total_gib > 0 else 0.0)
    )
    out["totalGib"] = round(total_gib, 1)
    out["usedGib"] = round(used_gib, 1)
    out["usedPct"] = round(used_pct, 1)

    health_tag = str(out.get("healthTag") or "").strip()
    if not health_tag:
        m_tag = re.search(r"\[([^\]]+)\]", raw_label)
        if m_tag:
            health_tag = m_tag.group(1).strip()

    online_nodes = out.get("onlineNodes")
    total_nodes = out.get("totalNodes")
    m_nodes = re.search(r"\((\d+)\s*/\s*(\d+)\s*台在线\)", raw_label)
    if m_nodes:
        if online_nodes is None:
            online_nodes = int(m_nodes.group(1))
        if total_nodes is None:
            total_nodes = int(m_nodes.group(2))

    clean_base = re.sub(r"\s*\[[^\]]+\]", "", raw_label)
    clean_base = re.sub(r"\s*\(\d+\s*/\s*\d+\s*台在线\)", "", clean_base)
    clean_base = re.sub(r"\s*\([^)]*(?:TiB|PiB|GiB|TB|GB|T\b|G\b)[^)]*\)", "", clean_base, flags=re.IGNORECASE).strip()

    short_title = str(out.get("shortTitle") or "").strip() or (clean_base or raw_label)
    full_title = str(out.get("fullTitle") or "").strip() or (clean_base or raw_label)
    cap_label = str(out.get("capacityLabel") or "").strip() or format_capacity_label(total_gib)
    pool_role = str(out.get("poolRole") or "").strip()
    if not pool_role:
        if out.get("hostName") and out.get("hostName") != "共享存储池":
            pool_role = "local_scratch"
        else:
            pool_role = "shared_pool"

    out["shortTitle"] = short_title
    out["fullTitle"] = full_title
    out["capacityLabel"] = cap_label
    out["healthTag"] = health_tag
    out["onlineNodes"] = int(online_nodes) if isinstance(online_nodes, (int, float)) else None
    out["totalNodes"] = int(total_nodes) if isinstance(total_nodes, (int, float)) else None
    out["poolRole"] = pool_role
    read_only = bool(out.get("readOnly", pool_role == "cold_archive"))
    out["readOnly"] = read_only

    mission_tag = str(out.get("missionTag") or "").strip()
    mission_summary = str(out.get("missionSummary") or "").strip()
    if mission_tag:
        out["missionTag"] = mission_tag
    if mission_summary:
        out["missionSummary"] = mission_summary

    near_full_raw = out.get("nearFullOsds")
    near_full_osds = int(near_full_raw) if isinstance(near_full_raw, (int, float)) and not isinstance(near_full_raw, bool) and int(near_full_raw) >= 0 else 0
    if near_full_raw is not None:
        out["nearFullOsds"] = near_full_osds

    incoming_state = str(out.get("capacityState") or "").strip()
    if incoming_state in VALID_STORAGE_CAPACITY_STATES:
        cap_state = incoming_state
    else:
        cap_state = classify_storage_capacity_state(
            used_pct=out["usedPct"],
            read_only=read_only,
            pool_role=pool_role,
            near_full_osds=near_full_osds,
            health_tag=health_tag,
        )
    out["capacityState"] = cap_state
    return out


def _parse_legacy_node_slurm_str(raw_str: str, fallback_cores: int = 0) -> Dict[str, Any]:
    s = str(raw_str or "").strip()
    if not s:
        return {
            "managed": False,
            "state": "unmanaged",
            "partitions": [],
            "primaryPartition": None,
            "allocCores": 0,
            "idleCores": fallback_cores,
            "downCores": 0,
            "totalCores": fallback_cores,
            "allocMemGib": 0.0,
            "totalMemGib": 0.0,
            "allocGpus": 0,
            "idleGpus": 0,
            "downGpus": 0,
            "totalGpus": 0,
            "runningJobs": 0,
        }
    part_sec = s.split("·", 1)[0]
    parts: List[str] = []
    for tok in re.split(r"[\s,|/]+", part_sec):
        cleaned = tok.rstrip("*").strip()
        if cleaned and re.match(r"^[a-zA-Z0-9_-]+$", cleaned) and cleaned not in ("已纳管", "支持", "sbatch", "srun"):
            if cleaned not in parts:
                parts.append(cleaned)
    m_alloc = re.search(r"已分配\s*(\d+)\s*/\s*(\d+)\s*核", s)
    m_state = re.search(r"\(([a-zA-Z0-9_+-]+)\)\s*$", s)
    st = m_state.group(1).lower() if m_state else "idle"
    tot_c = int(m_alloc.group(2)) if m_alloc else fallback_cores
    alloc_c = int(m_alloc.group(1)) if m_alloc else 0
    is_down = any(t in st for t in ("down", "drain", "drng", "fail"))
    down_c = max(0, tot_c - alloc_c) if is_down else 0
    idle_c = max(0, tot_c - alloc_c - down_c)
    return {
        "managed": True,
        "state": st,
        "partitions": parts,
        "primaryPartition": parts[0] if parts else None,
        "allocCores": alloc_c,
        "idleCores": idle_c,
        "downCores": down_c,
        "totalCores": tot_c,
        "allocMemGib": 0.0,
        "totalMemGib": 0.0,
        "allocGpus": 0,
        "idleGpus": 0,
        "downGpus": 0,
        "totalGpus": 0,
        "runningJobs": 0,
    }


def _infer_hardware_group(node: Dict[str, Any]) -> str:
    explicit = str(node.get("hardwareGroup") or "").strip()
    if explicit in ("hw-accel", "hw-cpu-bigmem", "hw-cpu-std"):
        return explicit
    gpus = node.get("gpus") or []
    nid = str(node.get("nodeId") or node.get("id") or "").lower()
    if len(gpus) > 0 or nid.startswith(("ai-", "gpu-")):
        return "hw-accel"
    if float(node.get("memoryTotalGib") or 0.0) >= 512.0 or "epyc" in nid or "bigmem" in nid:
        return "hw-cpu-bigmem"
    return "hw-cpu-std"


def normalize_compute_snapshot_v2(
    raw_payload: Dict[str, Any],
    *,
    age_sec: Optional[float] = None,
    is_stale: bool = False,
    signed_age_sec: Optional[float] = None,
    clock_skew_sec: Optional[float] = None,
    clock_skew_alert: bool = False,
) -> Dict[str, Any]:
    """Normalizes v1 or v2 collector payloads into Contract v2 with pre-aggregated topUsers."""
    collected_at = str(raw_payload.get("collectedAt") or "").strip() or None
    collector_host = str(raw_payload.get("collectorHost") or "").strip()
    age_int = int(round(age_sec)) if isinstance(age_sec, (int, float)) else None

    raw_local_nodes = [n for n in (raw_payload.get("localNodes") or []) if isinstance(n, dict)]
    foundation_services: List[Dict[str, Any]] = []
    if isinstance(raw_payload.get("foundationServices"), list) and raw_payload["foundationServices"]:
        foundation_services = [copy.deepcopy(s) for s in raw_payload["foundationServices"] if isinstance(s, dict)]
    else:
        for ln in raw_local_nodes:
            if ln.get("category") == "service":
                foundation_services.append(
                    {
                        "id": str(ln.get("id") or ""),
                        "name": str(ln.get("name") or ""),
                        "ip": str(ln.get("ip") or ""),
                        "ok": bool(ln.get("ok", True)),
                        "state": str(ln.get("state") or "operational"),
                        "summary": str(ln.get("summary") or ""),
                        "metrics": copy.deepcopy(ln.get("metrics")) if isinstance(ln.get("metrics"), dict) else {},
                    }
                )

    legacy_slurm_strings: Dict[str, str] = {}
    for ln in raw_local_nodes:
        nid = str(ln.get("id") or "").strip()
        metrics = ln.get("metrics")
        if nid and isinstance(metrics, dict):
            sv = metrics.get("Slurm 调度") or metrics.get("Slurm")
            if isinstance(sv, str) and sv.strip():
                legacy_slurm_strings[nid] = sv.strip()
    if isinstance(raw_payload.get("nodeSlurm"), dict):
        for k, v in raw_payload["nodeSlurm"].items():
            if isinstance(v, str) and v.strip():
                legacy_slurm_strings.setdefault(str(k), v.strip())

    raw_sched = raw_payload.get("scheduler") if isinstance(raw_payload.get("scheduler"), dict) else None
    raw_sched_nodes = (raw_sched.get("nodes") if isinstance(raw_sched, dict) and isinstance(raw_sched.get("nodes"), dict) else {}) or {}

    raw_nodes_src = raw_payload.get("nodes") if isinstance(raw_payload.get("nodes"), list) else raw_payload.get("pveHosts")
    raw_nodes = [n for n in (raw_nodes_src or []) if isinstance(n, dict)]

    nodes_out: List[Dict[str, Any]] = []
    sched_nodes_out: Dict[str, Dict[str, Any]] = {}

    for rn in raw_nodes:
        n = copy.deepcopy(rn)
        nid = str(n.get("nodeId") or n.get("id") or n.get("hostName") or "").strip()
        if not nid:
            continue
        n["nodeId"] = nid
        n["id"] = str(n.get("id") or nid)
        n["hostName"] = str(n.get("hostName") or nid)
        n["displayName"] = str(n.get("displayName") or nid)
        n["roleLabel"] = str(n.get("roleLabel") or "计算节点")
        n["nodeMode"] = str(n.get("nodeMode") or "interactive")
        node_ok = bool(n.get("ok", True))
        n["ok"] = node_ok
        n["state"] = str(n.get("state") or ("operational" if node_ok else "outage"))

        cores = int(n.get("cpuCores") or n.get("cpuCoresTotal") or 0)
        cpu_util = float(n.get("cpuUtilPct1m") if isinstance(n.get("cpuUtilPct1m"), (int, float)) else (n.get("cpuPct") or 0.0))
        n["cpuCores"] = cores
        n["cpuCoresTotal"] = cores
        n["cpuUtilPct1m"] = round(cpu_util, 1)
        n["cpuPct"] = round(cpu_util, 1)

        mem_tot_mib = float(n.get("memTotalMib") or (float(n.get("memoryTotalGib") or 0.0) * 1024.0))
        mem_avail_mib = float(
            n.get("memAvailMib")
            if isinstance(n.get("memAvailMib"), (int, float))
            else max(0.0, mem_tot_mib - float(n.get("memoryUsedGib") or 0.0) * 1024.0)
        )
        mem_tot_gib = round(float(n.get("memoryTotalGib") if isinstance(n.get("memoryTotalGib"), (int, float)) else (mem_tot_mib / 1024.0)), 1)
        mem_used_gib = round(
            float(n.get("memoryUsedGib") if isinstance(n.get("memoryUsedGib"), (int, float)) else max(0.0, (mem_tot_mib - mem_avail_mib) / 1024.0)),
            1,
        )
        mem_pct = round(
            float(n.get("memoryPct") if isinstance(n.get("memoryPct"), (int, float)) else ((mem_used_gib / mem_tot_gib * 100.0) if mem_tot_gib > 0 else 0.0)),
            1,
        )
        n["memTotalMib"] = round(mem_tot_mib, 1)
        n["memAvailMib"] = round(mem_avail_mib, 1)
        n["memoryTotalGib"] = mem_tot_gib
        n["memoryUsedGib"] = mem_used_gib
        n["memoryPct"] = mem_pct
        n["swapUsedGib"] = round(float(n.get("swapUsedGib") or 0.0), 1)
        n["swapTotalGib"] = round(float(n.get("swapTotalGib") or 0.0), 1)

        # Normalize node scheduler info
        if isinstance(n.get("scheduler"), dict):
            n_sched = copy.deepcopy(n["scheduler"])
        elif nid in raw_sched_nodes and isinstance(raw_sched_nodes[nid], dict):
            n_sched = copy.deepcopy(raw_sched_nodes[nid])
        else:
            n_sched = _parse_legacy_node_slurm_str(legacy_slurm_strings.get(nid, ""), fallback_cores=cores)
        n_parts = [str(p) for p in (n_sched.get("partitions") or []) if p]
        n_sched["partitions"] = n_parts
        if not n_sched.get("primaryPartition"):
            n_sched["primaryPartition"] = n_parts[0] if n_parts else None
        st_l = str(n_sched.get("state") or "").lower()
        is_drained = any(t in st_l for t in ("drain", "drng", "down"))
        n["scheduler"] = n_sched
        if n_sched.get("managed"):
            sched_nodes_out[nid] = n_sched

        # Normalize GPUs with single-truth state & ownerDetails
        is_inf = n["nodeMode"] == "inference_service"
        norm_gpus: List[Dict[str, Any]] = []
        for idx_g, rg in enumerate(n.get("gpus") or []):
            if not isinstance(rg, dict):
                continue
            g = copy.deepcopy(rg)
            if g.get("vendor") == "apple":
                continue
            g["index"] = int(g.get("index", idx_g))
            vu = g.get("memUsedMib") if isinstance(g.get("memUsedMib"), (int, float)) else g.get("vramUsedMib")
            vt = g.get("memTotalMib") if isinstance(g.get("memTotalMib"), (int, float)) else g.get("vramTotalMib")
            vu_f = float(vu) if isinstance(vu, (int, float)) else 0.0
            vt_f = float(vt) if isinstance(vt, (int, float)) else 0.0
            g["memUsedMib"] = vu_f
            g["memTotalMib"] = vt_f
            g["vramUsedMib"] = vu_f
            g["vramTotalMib"] = vt_f

            raw_od_list = g.get("ownerDetails")
            owner_details: List[Dict[str, Any]] = []
            if isinstance(raw_od_list, list):
                for raw_od in raw_od_list:
                    if not isinstance(raw_od, dict):
                        continue
                    is_svc_od = bool(raw_od.get("serviceName")) or raw_od.get("source") == "service" or raw_od.get("kind") == "service" or raw_od.get("userId") == "service"
                    uid_val = "service" if is_svc_od else str(raw_od.get("userId") or raw_od.get("account") or raw_od.get("userKey") or "").strip()
                    disp_val = str(raw_od.get("displayName") or raw_od.get("serviceName") or uid_val).strip()
                    if not uid_val and not disp_val:
                        continue
                    norm_od: Dict[str, Any] = {
                        "userId": uid_val or disp_val,
                        "displayName": disp_val or uid_val,
                        "vramMib": round(float(raw_od.get("vramMib") or 0.0), 1),
                        "source": str(raw_od.get("source") or ("service" if is_svc_od else "procfs")),
                    }
                    if raw_od.get("jobId"):
                        norm_od["jobId"] = str(raw_od["jobId"])
                    svc_name = str(raw_od.get("serviceName") or (disp_val if is_svc_od else "")).strip()
                    if svc_name:
                        norm_od["serviceName"] = svc_name
                    owner_details.append(norm_od)
            else:
                for raw_ow in g.get("owners") or []:
                    uid_ow, disp_ow, gib_ow = parse_legacy_owner_token(raw_ow)
                    if not uid_ow:
                        continue
                    norm_od = {
                        "userId": "service" if is_inf else uid_ow,
                        "displayName": disp_ow,
                        "vramMib": round(gib_ow * 1024.0 if gib_ow > 0 else vu_f, 1),
                        "source": "service" if is_inf else "legacy_token",
                    }
                    if is_inf:
                        norm_od["serviceName"] = disp_ow
                    owner_details.append(norm_od)
            g["ownerDetails"] = owner_details

            raw_gst = str(g.get("state") or "").strip()
            if raw_gst == "idle":
                raw_gst = "free"
            elif raw_gst == "resident_service":
                raw_gst = "service"
            if raw_gst not in {"free", "active", "hold", "service", "reserved", "offline"}:
                g["state"] = classify_gpu_slot_state(
                    node_ok=node_ok,
                    is_inference_host=is_inf,
                    util_pct=g.get("utilPct"),
                    mem_used_mib=vu_f,
                    mem_total_mib=vt_f,
                    util_10m_avg_pct=g.get("utilPct10mAvg"),
                    has_owner=bool(owner_details),
                    is_drained=is_drained,
                )
            else:
                g["state"] = raw_gst
            if not isinstance(g.get("owners"), list):
                g["owners"] = [str(od.get("displayName") or od.get("userId") or "") for od in owner_details if od]
            norm_gpus.append(g)

        n["gpus"] = norm_gpus
        n["hardwareGroup"] = _infer_hardware_group(n)
        if isinstance(n.get("storageVolumes"), list):
            n["storageVolumes"] = [normalize_storage_volume(v) for v in n["storageVolumes"] if isinstance(v, dict)]
        nodes_out.append(n)

    # Normalize storageVolumes
    raw_vols = [v for v in (raw_payload.get("storageVolumes") or []) if isinstance(v, dict)]
    storage_volumes = [normalize_storage_volume(v) for v in raw_vols]

    # Normalize userResources & pre-aggregate topUsers per node
    raw_users = [u for u in (raw_payload.get("userResources") or []) if isinstance(u, dict)]
    users_out: List[Dict[str, Any]] = []
    per_node_users: Dict[str, Dict[str, Dict[str, Any]]] = {n["nodeId"]: {} for n in nodes_out}

    for ru in raw_users:
        u = copy.deepcopy(ru)
        acct = str(u.get("account") or u.get("userId") or u.get("userKey") or u.get("user") or "").strip()
        if not acct:
            continue
        disp = str(u.get("displayName") or u.get("user") or acct).strip()
        u["userKey"] = str(u.get("userKey") or acct)
        u["account"] = acct
        u["userId"] = str(u.get("userId") or acct)
        u["user"] = str(u.get("user") or disp)
        u["displayName"] = disp
        gpu_cards = int(u.get("gpuCards") if isinstance(u.get("gpuCards"), int) else (u.get("aiCardCount") or 0))
        gpu_vram_gib = float(u.get("gpuVramGib") if isinstance(u.get("gpuVramGib"), (int, float)) else (u.get("aiVramUsedGib") or 0.0))
        u["gpuCards"] = gpu_cards
        u["aiCardCount"] = gpu_cards
        u["gpuVramGib"] = round(gpu_vram_gib, 2)
        u["aiVramUsedGib"] = round(gpu_vram_gib, 2)
        hu_raw = u.get("hostUsage") if isinstance(u.get("hostUsage"), dict) else {}
        norm_hu: Dict[str, Dict[str, Any]] = {}
        for h_id, h_entry in hu_raw.items():
            if not isinstance(h_entry, dict):
                continue
            cpu_c = round(float(h_entry.get("cpuCores") or 0.0), 2)
            mem_g = round(float(h_entry.get("memGib") or 0.0), 2)
            g_cnt = int(h_entry.get("gpuCards") or 0)
            g_mib = round(float(h_entry.get("gpuVramMib") or 0.0), 1)
            p_cnt = int(h_entry.get("procCount") or 0)
            t_cmd = str(h_entry.get("topCommand") or u.get("topCommand") or "")
            src = str(h_entry.get("source") or "cgroup")
            norm_hu[str(h_id)] = {
                "cpuCores": cpu_c,
                "memGib": mem_g,
                "gpuCards": g_cnt,
                "gpuVramMib": g_mib,
                "procCount": p_cnt,
                "topCommand": t_cmd,
                "source": src,
            }
            if str(h_id) in per_node_users:
                per_node_users[str(h_id)][acct] = {
                    "userKey": u["userKey"],
                    "account": acct,
                    "displayName": disp,
                    "user": u["user"],
                    "roleTag": str(u.get("roleTag") or ""),
                    "tier": str(u.get("tier") or ""),
                    "cpuCores": cpu_c,
                    "memGib": mem_g,
                    "gpuCards": g_cnt,
                    "gpuVramMib": g_mib,
                    "holdCards": 0,
                    "activeCards": 0,
                    "maxUtilPct": 0.0,
                    "procCount": p_cnt,
                    "topCommand": t_cmd,
                    "source": src,
                }
        u["hostUsage"] = norm_hu
        users_out.append(u)

    users_by_acct = {u["account"]: u for u in users_out}

    # Merge per-slot GPU state/VRAM into per_node_users so GPU+CPU on the same node always appear together
    for n in nodes_out:
        nid = n["nodeId"]
        if n["nodeMode"] == "inference_service":
            n["topUsers"] = []
            continue
        nmap = per_node_users.setdefault(nid, {})
        per_user_cards: Dict[str, Set[int]] = {}
        per_user_hold: Dict[str, Set[int]] = {}
        per_user_active: Dict[str, Set[int]] = {}
        per_user_vram: Dict[str, float] = {}
        per_user_util: Dict[str, float] = {}
        per_user_disp: Dict[str, str] = {}

        for g in n.get("gpus") or []:
            gst = str(g.get("state") or "free")
            if gst not in ("active", "hold", "reserved"):
                continue
            gi = int(g.get("index", 0))
            g_util = float(g.get("utilPct") or 0.0)
            for od in g.get("ownerDetails") or []:
                if od.get("serviceName") or od.get("source") == "service" or od.get("userId") == "service":
                    continue
                acct = str(od.get("userId") or od.get("account") or od.get("userKey") or "").strip()
                if not acct:
                    continue
                per_user_disp[acct] = str(od.get("displayName") or acct)
                per_user_cards.setdefault(acct, set()).add(gi)
                if gst == "hold":
                    per_user_hold.setdefault(acct, set()).add(gi)
                else:
                    per_user_active.setdefault(acct, set()).add(gi)
                per_user_vram[acct] = per_user_vram.get(acct, 0.0) + float(od.get("vramMib") or 0.0)
                per_user_util[acct] = max(per_user_util.get(acct, 0.0), g_util)

        for acct, card_set in per_user_cards.items():
            u_ref = users_by_acct.get(acct) or {}
            rec = nmap.setdefault(
                acct,
                {
                    "userKey": str(u_ref.get("userKey") or acct),
                    "account": acct,
                    "displayName": str(u_ref.get("displayName") or per_user_disp.get(acct) or acct),
                    "user": str(u_ref.get("user") or per_user_disp.get(acct) or acct),
                    "roleTag": str(u_ref.get("roleTag") or ""),
                    "tier": str(u_ref.get("tier") or ""),
                    "cpuCores": 0.0,
                    "memGib": 0.0,
                    "gpuCards": 0,
                    "gpuVramMib": 0.0,
                    "holdCards": 0,
                    "activeCards": 0,
                    "maxUtilPct": 0.0,
                    "procCount": 0,
                    "topCommand": str(u_ref.get("topCommand") or ""),
                    "source": "gpu_pid",
                },
            )
            rec["gpuCards"] = max(int(rec.get("gpuCards") or 0), len(card_set))
            rec["gpuVramMib"] = round(max(float(rec.get("gpuVramMib") or 0.0), per_user_vram.get(acct, 0.0)), 1)
            rec["holdCards"] = len(per_user_hold.get(acct, set()))
            rec["activeCards"] = len(per_user_active.get(acct, set()))
            rec["maxUtilPct"] = round(per_user_util.get(acct, 0.0), 1)
            # Backfill hostUsage[nid] if v1 input lacked GPU fields in hostUsage
            if acct in users_by_acct:
                hu_entry = users_by_acct[acct]["hostUsage"].setdefault(
                    nid,
                    {
                        "cpuCores": rec["cpuCores"],
                        "memGib": rec["memGib"],
                        "gpuCards": rec["gpuCards"],
                        "gpuVramMib": rec["gpuVramMib"],
                        "procCount": rec["procCount"],
                        "topCommand": rec["topCommand"],
                        "source": rec["source"],
                    },
                )
                hu_entry["gpuCards"] = rec["gpuCards"]
                hu_entry["gpuVramMib"] = rec["gpuVramMib"]

        top_list = sorted(
            nmap.values(),
            key=lambda x: (x["gpuCards"], x["gpuVramMib"], x["cpuCores"], x["memGib"]),
            reverse=True,
        )
        n["topUsers"] = top_list

    # Normalize or synthesize scheduler
    if isinstance(raw_sched, dict) and isinstance(raw_sched.get("partitions"), list) and isinstance(raw_sched.get("summary"), dict):
        scheduler_out = copy.deepcopy(raw_sched)
        scheduler_out["nodes"] = sched_nodes_out or copy.deepcopy(raw_sched.get("nodes") or {})
    else:
        part_buckets: Dict[str, List[str]] = {}
        for nid, sn in sched_nodes_out.items():
            for pid in sn.get("partitions") or []:
                part_buckets.setdefault(pid, []).append(nid)
        part_sets = {pid: set(nids) for pid, nids in part_buckets.items()}
        parts_list: List[Dict[str, Any]] = []
        for pid, nids in sorted(part_buckets.items()):
            parent_id: Optional[str] = None
            nset = part_sets[pid]
            for oid, oset in part_sets.items():
                if oid != pid and nset < oset:
                    parent_id = oid
                    break
            alloc_c = sum(int(sched_nodes_out[n]["allocCores"]) for n in nids)
            idle_c = sum(int(sched_nodes_out[n]["idleCores"]) for n in nids)
            down_c = sum(int(sched_nodes_out[n]["downCores"]) for n in nids)
            tot_c = sum(int(sched_nodes_out[n]["totalCores"]) for n in nids)
            parts_list.append(
                {
                    "id": pid,
                    "label": pid,
                    "isDefault": pid == "cpu",
                    "isSubsetOf": parent_id,
                    "nodeIds": nids,
                    "totalNodes": len(nids),
                    "onlineNodes": len(nids),
                    "allocCores": alloc_c,
                    "idleCores": idle_c,
                    "downCores": down_c,
                    "totalCores": tot_c,
                    "allocGpus": 0,
                    "idleGpus": 0,
                    "downGpus": 0,
                    "totalGpus": 0,
                    "runningJobs": 0,
                    "pendingJobs": 0,
                }
            )
        pure_cpu_parts = [p for p in parts_list if p["isSubsetOf"] is None and p["totalGpus"] == 0]
        use_parts = pure_cpu_parts if pure_cpu_parts else [p for p in parts_list if p["isSubsetOf"] is None]
        scheduler_out = {
            "kind": "slurm" if sched_nodes_out else "none",
            "ok": bool(sched_nodes_out),
            "state": "operational" if sched_nodes_out else "outage",
            "summary": {
                "totalNodes": len(sched_nodes_out),
                "onlineNodes": len(sched_nodes_out),
                "allocCores": sum(p["allocCores"] for p in use_parts),
                "idleCores": sum(p["idleCores"] for p in use_parts),
                "downCores": sum(p["downCores"] for p in use_parts),
                "totalCores": sum(p["totalCores"] for p in use_parts),
                "runningJobs": 0,
                "pendingJobs": 0,
                "preemptibleJobs": 0,
                "userThrottledJobs": 0,
            },
            "partitions": parts_list,
            "nodes": sched_nodes_out,
        }

    # Normalize or synthesize hardwareGroups
    if isinstance(raw_payload.get("hardwareGroups"), list) and raw_payload["hardwareGroups"]:
        hw_groups = copy.deepcopy(raw_payload["hardwareGroups"])
    else:
        hw_groups = []
        for gid, glabel, gkind in HARDWARE_GROUP_SPECS:
            gnodes = [n for n in nodes_out if n.get("hardwareGroup") == gid]
            if not gnodes:
                continue
            st_cnt = {"active": 0, "hold": 0, "service": 0, "reserved": 0, "offline": 0, "free": 0}
            tot_g = 0
            for n in gnodes:
                for g in n.get("gpus") or []:
                    tot_g += 1
                    st_k = str(g.get("state") or "free")
                    st_cnt[st_k if st_k in st_cnt else "free"] += 1
            hw_groups.append(
                {
                    "id": gid,
                    "label": glabel,
                    "displayName": glabel,
                    "kind": gkind,
                    "nodeIds": [n["nodeId"] for n in gnodes],
                    "totalNodes": len(gnodes),
                    "onlineNodes": sum(1 for n in gnodes if n["ok"]),
                    "totalCores": sum(int(n["cpuCores"]) for n in gnodes),
                    "usedCores": round(sum(int(n["cpuCores"]) * float(n["cpuUtilPct1m"]) / 100.0 for n in gnodes if n["ok"]), 1),
                    "totalMemGib": round(sum(float(n["memoryTotalGib"]) for n in gnodes), 1),
                    "usedMemGib": round(sum(float(n["memoryUsedGib"]) for n in gnodes if n["ok"]), 1),
                    "totalGpus": tot_g,
                    "activeGpus": st_cnt["active"],
                    "holdGpus": st_cnt["hold"],
                    "serviceGpus": st_cnt["service"],
                    "residentGpus": st_cnt["service"],
                    "reservedGpus": st_cnt["reserved"],
                    "offlineGpus": st_cnt["offline"],
                    "freeGpus": st_cnt["free"],
                    "idleGpus": st_cnt["free"],
                }
            )

    # Pre-aggregate scoped topUsers onto hardwareGroups and scheduler.partitions
    def _aggregate_scope_top_users(scope_node_ids: Sequence[str]) -> List[Dict[str, Any]]:
        agg: Dict[str, Dict[str, Any]] = {}
        for snid in scope_node_ids:
            for tu in per_node_users.get(snid, {}).values():
                acct = tu["account"]
                cur = agg.get(acct)
                if cur is None:
                    agg[acct] = dict(tu)
                else:
                    cur["cpuCores"] = round(cur["cpuCores"] + tu["cpuCores"], 2)
                    cur["memGib"] = round(cur["memGib"] + tu["memGib"], 2)
                    cur["gpuCards"] = int(cur["gpuCards"] + tu["gpuCards"])
                    cur["gpuVramMib"] = round(cur["gpuVramMib"] + tu["gpuVramMib"], 1)
                    cur["holdCards"] = int(cur["holdCards"] + tu["holdCards"])
                    cur["activeCards"] = int(cur["activeCards"] + tu["activeCards"])
                    cur["maxUtilPct"] = max(cur["maxUtilPct"], tu["maxUtilPct"])
                    cur["procCount"] = int(cur["procCount"] + tu["procCount"])
        return sorted(
            agg.values(),
            key=lambda x: (x["gpuCards"], x["gpuVramMib"], x["cpuCores"], x["memGib"]),
            reverse=True,
        )[:12]

    for g in hw_groups:
        if isinstance(g, dict) and isinstance(g.get("nodeIds"), list):
            g["topUsers"] = _aggregate_scope_top_users(g["nodeIds"])
    for p in scheduler_out.get("partitions") or []:
        if isinstance(p, dict) and isinstance(p.get("nodeIds"), list):
            p["topUsers"] = _aggregate_scope_top_users(p["nodeIds"])

    def _norm_domain_obj(raw_d: Any, default_status: str, default_ts: Optional[str], default_age: Optional[int], default_stale_sec: int) -> Dict[str, Any]:
        d = copy.deepcopy(raw_d) if isinstance(raw_d, dict) else {}
        raw_st = str(d.get("status") or default_status)
        raw_health = str(d.get("healthSeverity") or "").strip()
        if raw_health not in ("ok", "degraded", "unavailable"):
            if raw_st == "unavailable":
                raw_health = "unavailable"
            elif raw_st == "degraded":
                raw_health = "degraded"
            else:
                raw_health = "ok"
        dom_ts = d.get("collectedAt", default_ts)
        raw_fresh = str(d.get("freshness") or "").strip()
        if clock_skew_alert:
            freshness = "clock_skew"
        elif is_stale or raw_st == "stale" or raw_fresh == "stale":
            freshness = "stale"
        elif raw_fresh in ("fresh", "clock_skew", "unknown"):
            freshness = raw_fresh
        else:
            freshness = "fresh" if dom_ts else "unknown"
        # Cross-repo severity rank: ok < stale < degraded < unavailable (stale never masks hard fault)
        if raw_health == "unavailable":
            st = "unavailable"
        elif raw_health == "degraded":
            st = "degraded"
        elif freshness in ("stale", "clock_skew"):
            st = "stale"
        else:
            st = raw_st
        err_s = str(d.get("error") if d.get("error") is not None else (d.get("reason") or ""))
        d.pop("reason", None)
        return {
            **d,
            "status": st,
            "freshness": freshness,
            "healthSeverity": raw_health,
            "collectedAt": dom_ts,
            "staleAfterSec": int(d.get("staleAfterSec") or default_stale_sec),
            "error": err_s,
            "ageSec": d.get("ageSec", default_age),
        }

    # Normalize domains
    raw_domains = raw_payload.get("domains") if isinstance(raw_payload.get("domains"), dict) else {}
    comp_status_default = "stale" if is_stale else ("ok" if nodes_out else "unavailable")
    domains_out = {
        "compute": _norm_domain_obj(raw_domains.get("compute"), comp_status_default, collected_at, age_int, 180),
        "scheduler": _norm_domain_obj(
            raw_domains.get("scheduler"),
            ("stale" if is_stale else "ok") if scheduler_out.get("ok") else "unavailable",
            collected_at if scheduler_out.get("ok") else None,
            age_int if scheduler_out.get("ok") else None,
            180,
        ),
        "storage": _norm_domain_obj(
            raw_domains.get("storage"),
            ("stale" if is_stale else "ok") if storage_volumes else "unavailable",
            collected_at if storage_volumes else None,
            age_int if storage_volumes else None,
            1200,
        ),
    }
    if (is_stale or clock_skew_alert) and domains_out["compute"].get("status") == "ok":
        domains_out["compute"]["status"] = "stale"

    online_cnt = sum(1 for n in nodes_out if n.get("ok"))
    derived_state = str(
        raw_payload.get("derivedState")
        or ("operational" if (nodes_out and online_cnt == len(nodes_out)) else ("outage" if online_cnt == 0 else "degraded"))
    )

    # Transition nodeSlurm map (supports both legacy string summary and structured lookup)
    node_slurm_compat: Dict[str, Any] = {}
    for nid, srec in sched_nodes_out.items():
        if nid in legacy_slurm_strings:
            node_slurm_compat[nid] = legacy_slurm_strings[nid]
        else:
            p_txt = ", ".join(srec.get("partitions") or []) or "cpu"
            node_slurm_compat[nid] = f"{p_txt} · 已分配 {srec.get('allocCores', 0)}/{srec.get('totalCores', 0)} 核 ({srec.get('state', 'idle')})"

    snap_out: Dict[str, Any] = {
        "schemaVersion": 2,
        "collectedAt": collected_at,
        "collectorHost": collector_host,
        "clusterName": str(raw_payload.get("clusterName") or ""),
        "derivedState": derived_state,
        "domains": domains_out,
        "scheduler": scheduler_out,
        "hardwareGroups": hw_groups,
        "nodes": nodes_out,
        "foundationServices": foundation_services,
        "storageVolumes": storage_volumes,
        "userResources": users_out,
        # Phase 1 transition aliases (retired in Phase 3)
        "pveHosts": nodes_out,
        "nodeSlurm": node_slurm_compat,
        "slurm": scheduler_out,
    }
    if signed_age_sec is not None:
        snap_out["signedAgeSec"] = signed_age_sec
    if clock_skew_sec is not None:
        snap_out["clockSkewSec"] = clock_skew_sec
    if clock_skew_alert:
        snap_out["clockSkewAlert"] = True
    if isinstance(raw_payload.get("cloudCost"), dict):
        snap_out["cloudCost"] = copy.deepcopy(raw_payload["cloudCost"])
    return snap_out


def redact_compute_snapshot_for_viewer(snapshot: Dict[str, Any]) -> Dict[str, Any]:
    """Masks private LAN IPv4s and SSH commands across nodes[], pveHosts[], and foundationServices[]."""
    snap = copy.deepcopy(snapshot)

    def _mask_node_list(items: Any) -> None:
        if not isinstance(items, list):
            return
        for host in items:
            if not isinstance(host, dict):
                continue
            host["ip"] = "已隐藏"
            host.pop("sshCommand", None)
            if isinstance(host.get("serviceSummary"), str) and host["serviceSummary"]:
                host["serviceSummary"] = _IPV4_PORT_RE.sub("已隐藏", host["serviceSummary"])

    _mask_node_list(snap.get("nodes"))
    if snap.get("pveHosts") is not snap.get("nodes"):
        _mask_node_list(snap.get("pveHosts"))
    else:
        snap["pveHosts"] = snap.get("nodes")

    for svc in snap.get("foundationServices") or []:
        if isinstance(svc, dict):
            svc["ip"] = "已隐藏"
            if isinstance(svc.get("summary"), str) and svc["summary"]:
                svc["summary"] = _IPV4_PORT_RE.sub("已隐藏", svc["summary"])
    return snap


def project_compute_live_payload(redacted_bundle_payload: Dict[str, Any]) -> Dict[str, Any]:
    """Projects the real-time `/api/compute-live` payload (schemaVersion: 2, zero cloudCost)."""
    snap = redacted_bundle_payload.get("snapshot")
    if not redacted_bundle_payload.get("available") or not isinstance(snap, dict):
        return {
            "ok": bool(redacted_bundle_payload.get("ok", True)),
            "schemaVersion": 2,
            "available": False,
            "source": redacted_bundle_payload.get("source", "none"),
            "updated_at": redacted_bundle_payload.get("updated_at"),
            "collected_at": redacted_bundle_payload.get("collected_at"),
            "collector_host": redacted_bundle_payload.get("collector_host", ""),
            "age_sec": redacted_bundle_payload.get("age_sec"),
            "stale_threshold_sec": redacted_bundle_payload.get("stale_threshold_sec"),
            "is_stale": bool(redacted_bundle_payload.get("is_stale", False)),
            "error": redacted_bundle_payload.get("error", ""),
            "domains": {
                "compute": {"status": "unavailable", "collectedAt": None, "staleAfterSec": 180, "error": str(redacted_bundle_payload.get("error") or ""), "ageSec": None},
                "scheduler": {"status": "unavailable", "collectedAt": None, "staleAfterSec": 180, "error": str(redacted_bundle_payload.get("error") or ""), "ageSec": None},
                "storage": {"status": "unavailable", "collectedAt": None, "staleAfterSec": 1200, "error": str(redacted_bundle_payload.get("error") or ""), "ageSec": None},
            },
            "snapshot": None,
        }

    slim_users: List[Dict[str, Any]] = []
    for u in snap.get("userResources") or []:
        if not isinstance(u, dict):
            continue
        slim_users.append({k: v for k, v in u.items() if k not in _LIVE_EXCLUDED_USER_KEYS})

    live_nodes_raw = snap.get("nodes") if isinstance(snap.get("nodes"), list) else (snap.get("pveHosts") or [])
    live_nodes: List[Dict[str, Any]] = []
    for raw_n in live_nodes_raw:
        if not isinstance(raw_n, dict):
            continue
        n_copy = dict(raw_n)
        if isinstance(n_copy.get("gpus"), list):
            n_copy["gpus"] = [
                {gk: gv for gk, gv in g.items() if gk != "owners"} if isinstance(g, dict) else g
                for g in n_copy["gpus"]
            ]
        live_nodes.append(n_copy)

    live_snap = {
        "schemaVersion": 2,
        "collectedAt": snap.get("collectedAt") or redacted_bundle_payload.get("collected_at"),
        "collectorHost": snap.get("collectorHost") or redacted_bundle_payload.get("collector_host", ""),
        "clusterName": snap.get("clusterName", ""),
        "derivedState": snap.get("derivedState", "operational"),
        "domains": snap.get("domains") or {},
        "scheduler": snap.get("scheduler") or {},
        "hardwareGroups": snap.get("hardwareGroups") if isinstance(snap.get("hardwareGroups"), list) else [],
        "nodes": live_nodes,
        "foundationServices": snap.get("foundationServices") if isinstance(snap.get("foundationServices"), list) else [],
        "storageVolumes": snap.get("storageVolumes") if isinstance(snap.get("storageVolumes"), list) else [],
        "userResources": slim_users,
    }
    for key in ("signedAgeSec", "clockSkewSec", "clockSkewAlert"):
        if key in snap:
            live_snap[key] = snap[key]

    live_out = {
        "ok": bool(redacted_bundle_payload.get("ok", True)),
        "schemaVersion": 2,
        "available": True,
        "source": redacted_bundle_payload.get("source", "none"),
        "updated_at": redacted_bundle_payload.get("updated_at"),
        "collected_at": redacted_bundle_payload.get("collected_at"),
        "collector_host": redacted_bundle_payload.get("collector_host", ""),
        "age_sec": redacted_bundle_payload.get("age_sec"),
        "stale_threshold_sec": redacted_bundle_payload.get("stale_threshold_sec"),
        "is_stale": bool(redacted_bundle_payload.get("is_stale", False)),
        "domains": live_snap["domains"],
        "snapshot": live_snap,
    }
    for key in ("signedAgeSec", "clockSkewSec", "clockSkewAlert"):
        if key in redacted_bundle_payload:
            live_out[key] = redacted_bundle_payload[key]
    return live_out


def project_cost_ledger_payload(
    ledger_base_payload: Dict[str, Any],
    live_compute_payload: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Projects `/api/cost-ledger` (schemaVersion: 2) from dedicated costLedger or legacy embedded cloudCost."""
    snap = ledger_base_payload.get("snapshot")
    if not ledger_base_payload.get("available") or not isinstance(snap, dict):
        return {
            "ok": bool(ledger_base_payload.get("ok", True)),
            "schemaVersion": 2,
            "available": False,
            "source": ledger_base_payload.get("source", "none"),
            "updated_at": ledger_base_payload.get("updated_at"),
            "collected_at": ledger_base_payload.get("collected_at"),
            "collector_host": ledger_base_payload.get("collector_host", ""),
            "age_sec": ledger_base_payload.get("age_sec"),
            "stale_threshold_sec": ledger_base_payload.get("stale_threshold_sec"),
            "is_stale": bool(ledger_base_payload.get("is_stale", False)),
            "error": ledger_base_payload.get("error", ""),
            "domains": {
                "ledger": {"status": "unavailable", "collectedAt": None, "staleAfterSec": 1800, "error": str(ledger_base_payload.get("error") or ""), "ageSec": None},
            },
            "snapshot": None,
        }

    live_snap = (
        live_compute_payload.get("snapshot")
        if isinstance(live_compute_payload, dict) and isinstance(live_compute_payload.get("snapshot"), dict)
        else snap
    )
    live_nodes = (
        live_snap.get("nodes")
        if isinstance(live_snap.get("nodes"), list)
        else (live_snap.get("pveHosts") if isinstance(live_snap.get("pveHosts"), list) else [])
    )

    slots_by_uid: Dict[str, List[Dict[str, Any]]] = {}
    hold_cards_by_uid: Dict[str, int] = {}
    online_hosts = 0
    total_hosts = 0
    free_training_gpus = 0
    total_training_gpus = 0
    live_hold_gpus = 0

    for h in live_nodes:
        if not isinstance(h, dict):
            continue
        total_hosts += 1
        if not h.get("ok"):
            continue
        online_hosts += 1
        if h.get("nodeMode") == "inference_service":
            continue
        host_label = str(h.get("nodeId") or h.get("id") or h.get("hostName") or "").strip()
        for g in h.get("gpus") or []:
            if not isinstance(g, dict) or g.get("vendor") == "apple":
                continue
            total_training_gpus += 1
            gst = str(g.get("state") or "")
            util = float(g.get("utilPct") or 0.0)
            vu = float(g.get("memUsedMib") if isinstance(g.get("memUsedMib"), (int, float)) else (g.get("vramUsedMib") or 0.0))
            if gst in ("free", "idle"):
                free_training_gpus += 1
                continue
            is_hold = gst == "hold"
            if is_hold:
                live_hold_gpus += 1
            vendor = str(g.get("vendor") or "").lower()
            prefix = "PPU" if vendor == "ppu" else "NPU" if vendor == "ascend" else "GPU"
            slot_id = f"{prefix} #{g.get('index', 0)}"
            model_name = str(g.get("name") or prefix).strip()

            seen_owners_on_card: Set[str] = set()
            owner_details = g.get("ownerDetails") if isinstance(g.get("ownerDetails"), list) else []
            for od in owner_details:
                if not isinstance(od, dict) or od.get("serviceName") or od.get("source") == "service" or od.get("userId") == "service" or od.get("kind") == "service":
                    continue
                uid_norm = str(od.get("userId") or od.get("account") or od.get("userKey") or "").strip().lower()
                if not uid_norm or uid_norm in seen_owners_on_card:
                    continue
                seen_owners_on_card.add(uid_norm)
                if is_hold:
                    hold_cards_by_uid[uid_norm] = hold_cards_by_uid.get(uid_norm, 0) + 1
                slot_list = slots_by_uid.setdefault(uid_norm, [])
                if len(slot_list) < 16:
                    ow_mib = float(od.get("vramMib") or 0.0)
                    slot_list.append(
                        {
                            "host": host_label,
                            "slot": slot_id,
                            "model": model_name,
                            "utilPct": round(util, 1),
                            "vramGib": round((ow_mib if ow_mib > 0 else vu) / 1024.0, 1),
                            "isHold": is_hold,
                        }
                    )

    raw_users = snap.get("userResources") if isinstance(snap.get("userResources"), list) else []
    raw_cc = snap.get("cloudCost") if isinstance(snap.get("cloudCost"), dict) else None

    windows_raw = (raw_cc.get("windows") if isinstance(raw_cc, dict) else None) or {}
    present_uids_lower: Set[str] = set()
    slim_users: List[Dict[str, Any]] = []
    for u in raw_users:
        if not isinstance(u, dict):
            continue
        u_copy = dict(u)
        uid_str = str(u.get("account") or u.get("userId") or u.get("user") or "").strip()
        uid_low = uid_str.lower()
        if uid_low:
            present_uids_lower.add(uid_low)
        raw_billing = u.get("billing") if isinstance(u.get("billing"), dict) else {}
        merged_billing: Dict[str, Any] = dict(raw_billing)
        if uid_str and isinstance(windows_raw, dict):
            for wk, wobj in windows_raw.items():
                if wk not in merged_billing and isinstance(wobj, dict):
                    by_u = wobj.get("byUser")
                    if isinstance(by_u, dict) and uid_str in by_u:
                        merged_billing[wk] = by_u[uid_str]
        if merged_billing:
            u_copy["billing"] = merged_billing
        if uid_low in slots_by_uid:
            u_copy["liveGpuSlots"] = slots_by_uid[uid_low]
        if uid_low in hold_cards_by_uid:
            u_copy["liveHoldCards"] = hold_cards_by_uid[uid_low]
        slim_users.append(u_copy)

    slim_cc: Optional[Dict[str, Any]] = None
    if isinstance(raw_cc, dict):
        slim_cc = dict(raw_cc)
        if isinstance(windows_raw, dict):
            slim_windows: Dict[str, Any] = {}
            for wk, wobj in windows_raw.items():
                if not isinstance(wobj, dict):
                    continue
                w_copy = dict(wobj)
                by_u = wobj.get("byUser")
                if isinstance(by_u, dict):
                    orphans = {k: v for k, v in by_u.items() if str(k).strip().lower() not in present_uids_lower}
                    if orphans:
                        w_copy["byUser"] = orphans
                    else:
                        w_copy.pop("byUser", None)
                slim_windows[wk] = w_copy
            slim_cc["windows"] = slim_windows

    domains = snap.get("domains") if isinstance(snap.get("domains"), dict) else {}
    if "ledger" not in domains:
        domains = {
            **domains,
            "ledger": {
                "status": "stale" if ledger_base_payload.get("is_stale") else ("ok" if slim_cc else "unavailable"),
                "collectedAt": ledger_base_payload.get("collected_at"),
                "staleAfterSec": int(ledger_base_payload.get("stale_threshold_sec") or 1800),
                "error": str(ledger_base_payload.get("error") or ""),
                "ageSec": int(round(ledger_base_payload["age_sec"]))
                if isinstance(ledger_base_payload.get("age_sec"), (int, float))
                else None,
            },
        }

    return {
        "ok": True,
        "schemaVersion": 2,
        "available": True,
        "source": ledger_base_payload.get("source", "none"),
        "updated_at": ledger_base_payload.get("updated_at"),
        "collected_at": ledger_base_payload.get("collected_at"),
        "collector_host": ledger_base_payload.get("collector_host", ""),
        "age_sec": ledger_base_payload.get("age_sec"),
        "stale_threshold_sec": ledger_base_payload.get("stale_threshold_sec"),
        "is_stale": bool(ledger_base_payload.get("is_stale", False)),
        "domains": domains,
        "snapshot": {
            "schemaVersion": 2,
            "domains": domains,
            "clusterSummary": {
                "onlineHosts": online_hosts,
                "totalHosts": total_hosts,
                "freeTrainingGpus": free_training_gpus,
                "totalTrainingGpus": total_training_gpus,
                "liveHoldGpus": live_hold_gpus,
            },
            "userResources": slim_users,
            "cloudCost": slim_cc,
        },
    }
