import { formatDurationSince } from "../format.js?v=20261222v4";

export const VERDICT_META = {
  replace_now: {
    rank: 3,
    label: "立即更换",
    shortLabel: "立即换",
    badgeCls: "badge-bad",
    tone: "bad",
    dotCls: "down",
    tileCls: "is-replace-now",
  },
  replace_preventive: {
    rank: 2,
    label: "预防性更换",
    shortLabel: "预防换",
    badgeCls: "badge-warn",
    tone: "warn",
    dotCls: "warn",
    tileCls: "is-replace-preventive",
  },
  watch: {
    rank: 1,
    label: "重点观察",
    shortLabel: "观察",
    badgeCls: "badge-accent",
    tone: "accent",
    dotCls: "warn",
    tileCls: "is-watch",
  },
  healthy: {
    rank: 0,
    label: "健康在役",
    shortLabel: "正常",
    badgeCls: "badge-ok",
    tone: "ok",
    dotCls: "up",
    tileCls: "is-healthy",
  },
};

export const DOMAIN_META = {
  storage: {
    id: "storage",
    order: 1,
    title: "分层存储底座",
    subtitle: "按存储池架构与机箱形态分区：高密 ZFS JBOD 冷池、24 盘 MegaRAID 冷归档组与 ICFS 双分布式温池独立成组",
  },
  compute: {
    id: "compute",
    order: 2,
    title: "异构算力集群",
    subtitle: "按加速卡与 CPU 微架构分区：GPU/PPU 加速节点、1TB 大内存 EPYC、通用标准 CPU 与双子星刀片节点分级陈列",
  },
  control: {
    id: "control",
    order: 3,
    title: "控制高可用与门户边界中枢",
    subtitle: "承载 Slurm / FreeIPA 主备控制面、Open OnDemand 门户与全网监控引擎的核心基础设施主机",
  },
};

export const COHORT_DEFS = [
  {
    id: "stor-zfs",
    domain: "storage",
    order: 10,
    filterGroup: "stor-zfs",
    title: "60 盘高密 ZFS 冷归档主池",
    archTag: "4U 60-Bay JBOD · OpenZFS RAIDZ2",
    gridCols: "single",
  },
  {
    id: "stor-dell",
    domain: "storage",
    order: 20,
    filterGroup: "stor-dell",
    title: "24 盘 RAID6 单机只读冷归档组",
    archTag: "2U R740xd2 · BOSS M.2 + 24×12TB MegaRAID",
    gridCols: "pair",
  },
  {
    id: "stor-icfs2p",
    domain: "storage",
    order: 30,
    filterGroup: "stor-icfs",
    title: "ICFS #2 基因区分布式温存储池",
    archTag: "4U AS13000G7 · NVMe 加速 + SSD 系统 + 50×20TB OSD",
    gridCols: "single",
  },
  {
    id: "stor-icfs1p",
    domain: "storage",
    order: 40,
    filterGroup: "stor-icfs",
    title: "ICFS #1 AI 区分布式温存储池",
    archTag: "2U SA5214M5 · NVMe 加速 + SSD 系统 + 24×16TB OSD",
    gridCols: "pair",
  },
  {
    id: "stor-general",
    domain: "storage",
    order: 45,
    filterGroup: "stor-general",
    title: "通用存储服务器组",
    archTag: "存储节点",
    gridCols: "pair",
  },
  {
    id: "comp-gpu",
    domain: "compute",
    order: 50,
    filterGroup: "comp-gpu",
    title: "GPU / PPU 异构加速计算池",
    archTag: "4U 加速服务器 · 本地 NVMe / ZFS 高速暂存",
    gridCols: "pair",
  },
  {
    id: "comp-epyc",
    domain: "compute",
    order: 60,
    filterGroup: "comp-cpu",
    title: "1TB 大内存并行 CPU 计算池 (EPYC)",
    archTag: "2U SR7520/R7525 · BOSS M.2 + 8×8TB SAS RAID6",
    gridCols: "triple",
  },
  {
    id: "comp-std",
    domain: "compute",
    order: 70,
    filterGroup: "comp-cpu",
    title: "通用标准 CPU 计算池 (Standard)",
    archTag: "2U SA5212M5 · 系统 SSD + 12 盘本地 ZFS",
    gridCols: "triple",
  },
  {
    id: "comp-xeon",
    domain: "compute",
    order: 80,
    filterGroup: "comp-cpu",
    title: "双子星高密刀片 CPU 计算池 (Xeon Blade)",
    archTag: "2U 四子星高密刀片 · 纯 NVMe / SSD 架构",
    gridCols: "quad",
  },
  {
    id: "comp-general",
    domain: "compute",
    order: 85,
    filterGroup: "comp-cpu",
    title: "通用计算节点组",
    archTag: "计算节点",
    gridCols: "triple",
  },
  {
    id: "ctrl-edge",
    domain: "control",
    order: 90,
    filterGroup: "ctrl-edge",
    title: "控制双机 HA 与门户边界网关",
    archTag: "SmartRAID 主备控制面 · R740 边界网关",
    gridCols: "triple",
  },
];

const COHORT_BY_ID = new Map(COHORT_DEFS.map((c) => [c.id, c]));

export const HARDWARE_TIER_META = {
  BOSS: {
    id: "BOSS",
    order: 1,
    chip: "M.2 BOSS",
    laneTitle: "BOSS M.2 引导卡",
    laneHint: "PCIe Riser 独立双 M.2 RAID1 系统盘",
    laneCls: "is-lane-boss",
    tileCls: "is-tier-boss",
  },
  NVMe: {
    id: "NVMe",
    order: 2,
    chip: "⚡ NVMe",
    laneTitle: "NVMe 高速闪存层",
    laneHint: "PCIe / U.2 低延迟元数据加速与高速暂存",
    laneCls: "is-lane-nvme",
    tileCls: "is-tier-nvme",
  },
  SSD: {
    id: "SSD",
    order: 3,
    chip: "◆ SSD",
    laneTitle: "企业级 SSD 固态层",
    laneHint: "2.5\" SATA/SAS 固态系统卷与热数据层",
    laneCls: "is-lane-ssd",
    tileCls: "is-tier-ssd",
  },
  HDD: {
    id: "HDD",
    order: 4,
    chip: "◎ HDD",
    laneTitle: "3.5\" 机械盘阵背板层",
    laneHint: "高容量 SAS/SATA 数据盘阵与全局热备槽位",
    laneCls: "is-lane-hdd",
    tileCls: "is-tier-hdd",
  },
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function getVerdictMeta(verdict) {
  return VERDICT_META[verdict] || VERDICT_META.healthy;
}

export function classifyDriveHardwareTier(drive) {
  if (!drive || typeof drive !== "object") return "HDD";
  const slot = String(drive.slot || "");
  const dev = String(drive.device || "");
  const role = String(drive.role || "");
  const model = String(drive.model || "");
  if (
    /^BOSS\b/i.test(slot) ||
    dev.toUpperCase().includes("DELLBOSS") ||
    role.toUpperCase().includes("DELLBOSS") ||
    model.toUpperCase().includes("DELLBOSS")
  ) {
    return "BOSS";
  }
  if (drive.media === "NVMe" || String(drive.protocol || "").toUpperCase() === "NVME") {
    return "NVMe";
  }
  if (drive.media === "SSD") {
    return "SSD";
  }
  return "HDD";
}

export function isHotspareDrive(drive) {
  if (!drive || drive.media === "BAY") return false;
  const role = String(drive.role || "");
  return role.includes("热备") || /\b(?:GHS|DHS|Hot\s*Spare)\b/i.test(role);
}

export function partitionNodeDriveLanes(drives = []) {
  const buckets = new Map([
    ["BOSS", []],
    ["NVMe", []],
    ["SSD", []],
    ["HDD", []],
  ]);

  for (const drv of drives) {
    const tier = classifyDriveHardwareTier(drv);
    buckets.get(tier).push(drv);
  }

  const lanes = [];
  for (const tierId of ["BOSS", "NVMe", "SSD", "HDD"]) {
    const list = buckets.get(tierId);
    if (!list || list.length === 0) continue;
    const meta = HARDWARE_TIER_META[tierId];
    const physDrives = list.filter((d) => d.media !== "BAY");
    const emptyBays = list.length - physDrives.length;
    const hotspares = physDrives.filter(isHotspareDrive).length;

    // Summarize distinct capacities cleanly (e.g. "2 × 480GB" or "24 × 12TB")
    const capCounts = new Map();
    for (const d of physDrives) {
      const cap = String(d.capacityLabel || "").replace(/\s+/g, "") || tierId;
      capCounts.set(cap, (capCounts.get(cap) || 0) + 1);
    }
    const specParts = [...capCounts.entries()]
      .slice(0, 2)
      .map(([cap, cnt]) => (cap === tierId ? `${cnt} 块` : `${cnt}×${cap}`));
    if (hotspares > 0) specParts.push(`含 ${hotspares} 热备`);
    if (emptyBays > 0) specParts.push(`缺 ${emptyBays} 热备槽`);

    // Extract concise mountpoint or RAID role tag
    const mountTags = new Set();
    for (const d of physDrives) {
      const r = String(d.role || "");
      for (const m of r.matchAll(/(\/[A-Za-z0-9._/-]*)/g)) {
        const mp = m[1];
        if (mp && !mp.startsWith("/c0") && !mp.startsWith("/c1") && !mp.startsWith("/dev")) {
          mountTags.add(mp);
        }
      }
      if (r.includes("ZFS ")) {
        const zm = r.match(/ZFS\s+([A-Za-z0-9_-]+)/);
        if (zm) mountTags.add(`ZFS:${zm[1]}`);
      } else if (r.includes("ICFS")) {
        mountTags.add("ICFS OSD");
      }
    }
    const mountSummary =
      mountTags.size > 3
        ? `${[...mountTags].slice(0, 2).join(", ")} 等 ${mountTags.size} 卷`
        : [...mountTags].slice(0, 3).join(", ");

    lanes.append
      ? null
      : lanes.push({
          tierId,
          meta,
          drives: list,
          physicalCount: physDrives.length,
          emptyBayCount: emptyBays,
          hotspareCount: hotspares,
          specLabel: specParts.join(" · "),
          mountSummary,
        });
  }
  return lanes;
}

export function classifyServerCohort(node) {
  const id = String(node?.id || "").toLowerCase();
  const grp = String(node?.group || "").toLowerCase();
  const role = String(node?.role || "");
  const model = String(node?.serverModel || "");

  if (id.startsWith("stor-arch-z") || grp === "grp-zfs" || (id.startsWith("stor-") && /60\s*盘|ZFS/i.test(role))) {
    return COHORT_BY_ID.get("stor-zfs");
  }
  if (id.startsWith("stor-arch-d") || grp === "grp-dell" || /R740xd2/i.test(model)) {
    return COHORT_BY_ID.get("stor-dell");
  }
  if (id.startsWith("stor-icfs2p")) {
    return COHORT_BY_ID.get("stor-icfs2p");
  }
  if (id.startsWith("stor-icfs1p") || grp === "grp-icfs") {
    return COHORT_BY_ID.get("stor-icfs1p");
  }
  if (id.startsWith("stor-") || id.includes("storage") || grp.includes("stor")) {
    return COHORT_BY_ID.get("stor-general");
  }
  if (id.startsWith("ai-") || grp === "grp-ai" || /GPU|PPU/i.test(role)) {
    return COHORT_BY_ID.get("comp-gpu");
  }
  if (id.startsWith("cpu-epyc")) {
    return COHORT_BY_ID.get("comp-epyc");
  }
  if (id.startsWith("cpu-std")) {
    return COHORT_BY_ID.get("comp-std");
  }
  if (id.startsWith("cpu-xeon")) {
    return COHORT_BY_ID.get("comp-xeon");
  }
  if (id.startsWith("cpu-") || grp === "grp-cpu" || /计算节点|Slurm/i.test(role)) {
    return COHORT_BY_ID.get("comp-general");
  }
  return COHORT_BY_ID.get("ctrl-edge");
}

const NATURAL_COLLATOR = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

function compareNodesInCohort(a, b, sortMode = "topology") {
  if (sortMode === "risk") {
    const ra = getVerdictMeta(a.worstVerdict).rank;
    const rb = getVerdictMeta(b.worstVerdict).rank;
    if (rb !== ra) return rb - ra;
    const actA = (Number(a.counts?.replaceNow) || 0) * 10 + (Number(a.counts?.replacePreventive) || 0);
    const actB = (Number(b.counts?.replaceNow) || 0) * 10 + (Number(b.counts?.replacePreventive) || 0);
    if (actB !== actA) return actB - actA;
  }
  return NATURAL_COLLATOR.compare(String(a.id || ""), String(b.id || ""));
}

function compactSlotLabel(slot, device = "", tier = "HDD") {
  const raw = String(slot || device || "").trim();
  if (!raw) return "盘位";
  if (tier === "BOSS") {
    const bm = raw.match(/(\d+)/);
    return bm ? `M.2 #${bm[1]}` : "BOSS M.2";
  }
  const bayMatch = raw.match(/^(?:Slot|Bay|RAID\s*Bay)\s*(\d+)$/i);
  if (bayMatch) return `S${bayMatch[1].padStart(2, "0")}`;
  const slotWithPath = raw.match(/^Slot\s*(\d+)\s*\(/i);
  if (slotWithPath) return `S${slotWithPath[1].padStart(2, "0")}`;
  const encSlot = raw.match(/\/e(\d+)\/s(\d+)$/i);
  if (encSlot) return `e${encSlot[1]}/s${encSlot[2]}`;
  const nvmeMatch = raw.match(/(nvme\d+n\d+|NVMe\s*\d+)/i);
  if (nvmeMatch) return nvmeMatch[1].replace(/\s+/g, "").toUpperCase();
  const diskSd = raw.match(/^Disk\s+(sd[a-z]+)$/i);
  if (diskSd) return diskSd[1];
  return raw.length > 10 ? raw.slice(0, 10) : raw;
}

function compactTileSpec(drive, tier) {
  if (drive.media === "BAY") return "空热备槽";
  const cap = String(drive.capacityLabel || "").replace(/\s+/g, "");
  if (tier === "BOSS") return cap ? `${cap} 引导` : "RAID1 引导";
  if (tier === "NVMe") return cap || "NVMe";
  if (tier === "SSD") return cap || "SSD";
  if (isHotspareDrive(drive)) return cap ? `${cap} 热备` : "全局热备";
  return cap || drive.protocol || "HDD";
}

function compactDriveMetricHint(drive, tier) {
  if (drive.media === "BAY") return "待补插";
  if (drive.pendingUncorrectable > 0) return `待决 ${drive.pendingUncorrectable}`;
  if (drive.mediaUnc > 0) return `UNC ${drive.mediaUnc}`;
  if (drive.reallocated > 0) return `缺陷 ${drive.reallocated}`;
  if ((tier === "BOSS" || tier === "NVMe" || tier === "SSD") && typeof drive.wearPct === "number") {
    if (typeof drive.tempC === "number" && drive.tempC > 0) {
      return `寿命${100 - Math.min(100, drive.wearPct)}%·${drive.tempC}°`;
    }
    return `已用 ${drive.wearPct}%`;
  }
  if (typeof drive.tempC === "number" && drive.tempC > 0) return `${drive.tempC}°C`;
  return drive.smartPassed === false ? "离线/故障" : "0 缺陷";
}

function compactTierBadgeText(drive, tier) {
  if (drive.media === "BAY") return "＋补位";
  if (tier === "BOSS") return "M.2";
  if (tier === "NVMe") return "NVMe";
  if (tier === "SSD") return "SSD";
  if (isHotspareDrive(drive)) return "★HS";
  return drive.protocol === "SAS" ? "SAS" : "HDD";
}

function formatPowerOnHours(poh) {
  if (typeof poh !== "number" || poh < 0) return "—";
  const years = (poh / 8760).toFixed(1);
  return `${poh.toLocaleString()} h (${years} 年)`;
}

function formatCollectedTimestamp(isoStr) {
  if (!isoStr) return "待首次巡检";
  const localTxt = String(isoStr).replace("T", " ").replace(/\.\d+/, "").slice(0, 16);
  const rel = formatDurationSince(isoStr);
  return rel ? `${localTxt} (${rel}前)` : localTxt;
}

export function computeDiskFleetSig(payload) {
  if (!payload || !payload.available || !payload.snapshot) {
    return `unavail:${payload?.error || ""}`;
  }
  const s = payload.snapshot.summary || {};
  return [
    payload.collected_at || payload.snapshot.collectedAt || "",
    payload.is_stale ? 1 : 0,
    s.nodesScanned ?? 0,
    s.drivesTotal ?? 0,
    s.replaceNowCount ?? 0,
    s.replacePreventiveCount ?? 0,
    s.watchCount ?? 0,
    s.healthyCount ?? 0,
    s.unacknowledgedActionCount ?? 0,
  ].join("|");
}

export function indexDiskFleet(payload) {
  const nodeMap = new Map();
  const driveMap = new Map();
  if (!payload || !payload.available || !payload.snapshot) {
    return {
      available: false,
      isStale: false,
      error: payload?.error || "",
      collectedAt: null,
      cadence: { interval: "weekly", scheduleLabel: "每周一定期巡检" },
      summary: {
        nodesTotal: 0,
        nodesScanned: 0,
        drivesTotal: 0,
        replaceNowCount: 0,
        replacePreventiveCount: 0,
        watchCount: 0,
        healthyCount: 0,
        missingHotspareBays: 0,
        unacknowledgedActionCount: 0,
        deltaCount: 0,
        byMedia: { hdd: 0, ssd: 0, nvme: 0 },
      },
      tierTotals: { BOSS: 0, NVMe: 0, SSD: 0, HDD: 0 },
      actionQueue: [],
      deltas: [],
      nodes: [],
      nodeMap,
      driveMap,
    };
  }

  const snap = payload.snapshot;
  const nodes = Array.isArray(snap.nodes) ? snap.nodes : [];
  const tierTotals = { BOSS: 0, NVMe: 0, SSD: 0, HDD: 0 };

  for (const nd of nodes) {
    if (!nd || !nd.id) continue;
    nodeMap.set(nd.id, nd);
    for (const drv of nd.drives || []) {
      const key = drv.id || `${nd.id}:${drv.slot}`;
      driveMap.set(key, { key, node: nd, drive: drv });
      if (drv.media !== "BAY") {
        const t = classifyDriveHardwareTier(drv);
        tierTotals[t] = (tierTotals[t] || 0) + 1;
      }
    }
  }

  return {
    available: true,
    isStale: Boolean(payload.is_stale || snap.isStale),
    error: "",
    collectedAt: snap.collectedAt || payload.collected_at || null,
    cadence: snap.cadence || { interval: "weekly", scheduleLabel: "每周一定期巡检" },
    summary: snap.summary || {},
    tierTotals,
    actionQueue: Array.isArray(snap.actionQueue) ? snap.actionQueue : [],
    deltas: Array.isArray(snap.deltas) ? snap.deltas : [],
    nodes,
    nodeMap,
    driveMap,
  };
}

export function renderDiskFleetOverviewCard(
  fleetIdx,
  { onOpenDisksMode, onSelectDrive } = {},
) {
  if (!fleetIdx || !fleetIdx.available) return null;
  const s = fleetIdx.summary || {};
  const nowCnt = Number(s.replaceNowCount) || 0;
  const prevCnt = Number(s.replacePreventiveCount) || 0;
  const watchCnt = Number(s.watchCount) || 0;
  const healthyCnt = Number(s.healthyCount) || 0;
  const totalDrives = Number(s.drivesTotal) || 0;

  const toneCls = nowCnt > 0 ? "has-urgent" : prevCnt > 0 ? "has-preventive" : "is-clean";
  const card = el("section", `disk-overview-banner ${toneCls}`);

  const topRow = el("div", "disk-overview-banner__top");
  const titleWrap = el("div", "disk-overview-banner__title-wrap");
  const dotCls = nowCnt > 0 ? "down" : prevCnt > 0 ? "warn" : "up";
  titleWrap.appendChild(el("span", `dot ${dotCls}`));
  titleWrap.appendChild(el("strong", "disk-overview-banner__title", "全集群物理硬盘健康与换盘巡检卡片"));
  const tt = fleetIdx.tierTotals || {};
  const mediaParts = [];
  if (tt.HDD) mediaParts.push(`${tt.HDD} HDD`);
  if (tt.SSD) mediaParts.push(`${tt.SSD} 企业SSD`);
  if (tt.NVMe) mediaParts.push(`${tt.NVMe} NVMe`);
  if (tt.BOSS) mediaParts.push(`${tt.BOSS} BOSS M.2`);
  const mediaTxt = mediaParts.length > 0 ? ` (${mediaParts.join(" · ")})` : "";
  titleWrap.appendChild(
    el(
      "span",
      "disk-overview-banner__meta",
      `${s.nodesScanned || 0}/${s.nodesTotal || 0} 台主机 · ${totalDrives} 块在位物理盘${mediaTxt} · ${
        fleetIdx.cadence?.scheduleLabel || "每周一定期巡检"
      } · 最近采集 ${formatCollectedTimestamp(fleetIdx.collectedAt)}`,
    ),
  );
  topRow.appendChild(titleWrap);

  const rightWrap = el("div", "disk-overview-banner__actions");
  const addStatBtn = (label, count, tone, filterVal) => {
    const b = el("button", `disk-stat-chip tone-${tone}`, `${label} ${count}`);
    b.type = "button";
    b.addEventListener("click", () => {
      if (typeof onOpenDisksMode === "function") onOpenDisksMode(filterVal);
    });
    rightWrap.appendChild(b);
  };
  addStatBtn("立即更换", nowCnt, nowCnt > 0 ? "bad" : "neutral", "replace_now");
  addStatBtn("预防性更换", prevCnt, prevCnt > 0 ? "warn" : "neutral", "replace_preventive");
  if (watchCnt > 0) addStatBtn("重点观察", watchCnt, "accent", "watch");
  addStatBtn("健康在役", healthyCnt, "ok", "all");

  const openBtn = el("button", "btn btn-sm disk-overview-open-btn", "打开分区机箱背板与换盘台账 →");
  openBtn.type = "button";
  openBtn.addEventListener("click", () => {
    if (typeof onOpenDisksMode === "function") onOpenDisksMode("all");
  });
  rightWrap.appendChild(openBtn);
  topRow.appendChild(rightWrap);
  card.appendChild(topRow);

  if (fleetIdx.actionQueue.length > 0) {
    const queueRow = el("div", "disk-overview-banner__queue");
    queueRow.appendChild(el("span", "disk-overview-banner__queue-lbl", "待处理盘位："));
    for (const act of fleetIdx.actionQueue.slice(0, 8)) {
      const vm = getVerdictMeta(act.verdict);
      const pnSuffix = act.partNumber ? ` · P/N ${act.partNumber}` : "";
      const chip = el(
        "button",
        `disk-action-pill tone-${vm.tone}`,
        `[${act.verdictLabel || vm.label}] ${act.nodeId} · ${act.slot}${pnSuffix}`,
      );
      chip.type = "button";
      chip.title = (act.reasons || []).join("；");
      chip.addEventListener("click", () => {
        if (typeof onSelectDrive === "function") {
          onSelectDrive(act.driveId || `${act.nodeId}:${act.slot}`, act.nodeId, true);
        }
      });
      queueRow.appendChild(chip);
    }
    card.appendChild(queueRow);
  }

  return card;
}

function driveMatchesMediaFilter(drive, mediaFilter) {
  if (!mediaFilter || mediaFilter === "all") return true;
  const tier = classifyDriveHardwareTier(drive);
  if (mediaFilter === "BOSS") return tier === "BOSS";
  if (mediaFilter === "NVMe") return tier === "NVMe";
  if (mediaFilter === "SSD") return tier === "SSD";
  if (mediaFilter === "HDD") return tier === "HDD";
  return drive.media === mediaFilter;
}

function nodeMatchesCohortFilter(cohort, cohortFilter) {
  if (!cohortFilter || cohortFilter === "all") return true;
  if (cohortFilter === "domain:storage") return cohort.domain === "storage";
  if (cohortFilter === "domain:compute") return cohort.domain === "compute";
  if (cohortFilter === "stor-icfs") return cohort.filterGroup === "stor-icfs";
  if (cohortFilter === "comp-cpu") return cohort.filterGroup === "comp-cpu";
  return cohort.id === cohortFilter || cohort.filterGroup === cohortFilter;
}

function driveMatchesQuery(node, drive, rawQuery) {
  const q = String(rawQuery || "").trim().toLowerCase();
  if (!q) return true;
  const tier = classifyDriveHardwareTier(drive);
  const hay = [
    node.id,
    node.rackId,
    node.uLabel,
    node.role,
    node.serverModel,
    node.controllerSummary,
    tier,
    drive.slot,
    drive.device,
    drive.protocol,
    drive.media,
    drive.model,
    drive.serial,
    drive.partNumber,
    drive.rmaBadge,
    drive.role,
    drive.verdictLabel,
    ...(drive.reasons || []),
  ];
  return hay.some((v) => v && String(v).toLowerCase().includes(q));
}

function renderDriveBayTile(nd, drv, selectedDriveKey, onSelectDrive) {
  const dvm = getVerdictMeta(drv.verdict);
  const tier = classifyDriveHardwareTier(drv);
  const tierMeta = HARDWARE_TIER_META[tier] || HARDWARE_TIER_META.HDD;
  const hotspare = isHotspareDrive(drv);
  const dKey = drv.id || `${nd.id}:${drv.slot}`;

  const tile = el(
    "button",
    [
      "disk-bay-tile",
      tierMeta.tileCls,
      dvm.tileCls,
      hotspare ? "is-hotspare" : "",
      drv.media === "BAY" ? "is-empty-bay" : "",
      selectedDriveKey === dKey ? "is-selected" : "",
    ]
      .filter(Boolean)
      .join(" "),
  );
  tile.type = "button";
  tile.dataset.driveCard = dKey;

  const topLine = el("span", "disk-bay-tile__top");
  topLine.appendChild(el("span", "disk-bay-tile__slot", compactSlotLabel(drv.slot, drv.device, tier)));
  topLine.appendChild(
    el(
      "span",
      `disk-bay-tile__tag tag-${tier.toLowerCase()} ${hotspare ? "is-hs" : ""}`,
      compactTierBadgeText(drv, tier),
    ),
  );
  tile.appendChild(topLine);

  tile.appendChild(el("span", "disk-bay-tile__cap", compactTileSpec(drv, tier)));
  tile.appendChild(el("span", "disk-bay-tile__hint", compactDriveMetricHint(drv, tier)));

  const tipLines = [
    `[${drv.verdictLabel || dvm.label}] ${nd.id} · ${drv.slot} (${tierMeta.laneTitle})`,
    [drv.model, drv.capacityLabel, drv.protocol || drv.media, drv.serial ? `SN:${drv.serial}` : ""]
      .filter(Boolean)
      .join(" · "),
    drv.partNumber ? `备件料号 P/N: ${drv.partNumber}` : "",
    drv.role ? `阵列/挂载: ${drv.role}` : "",
    ...(drv.reasons || []),
  ].filter(Boolean);
  tile.title = tipLines.join("\n");

  tile.addEventListener("click", () => {
    if (typeof onSelectDrive === "function") {
      onSelectDrive(dKey, nd.id, false);
    }
  });
  return tile;
}

function renderNodeChassisCard(nd, visibleDrives, { selectedNodeId, selectedDriveKey, onSelectDrive, onSelectNodeRack }) {
  const c = nd.counts || {};
  const nvm = getVerdictMeta(nd.worstVerdict);
  const lanes = partitionNodeDriveLanes(visibleDrives);
  const isDenseChassis = visibleDrives.length >= 36;

  const nCard = el(
    "article",
    [
      "disk-node-card",
      `worst-${nvm.tone}`,
      isDenseChassis ? "is-wide-chassis" : "",
      selectedNodeId === nd.id ? "is-node-selected" : "",
    ]
      .filter(Boolean)
      .join(" "),
  );
  nCard.dataset.diskNodeCard = nd.id;

  // Chassis Front-Bezel Header
  const nHead = el("header", "disk-node-card__head");
  const nLeft = el("div", "disk-node-card__title-wrap");
  const topLine = el("div", "disk-node-card__title-row");
  topLine.appendChild(el("span", `dot ${nvm.dotCls}`));
  topLine.appendChild(el("strong", "disk-node-card__name", nd.id));
  if (nd.rackId) {
    const rackBtn = el(
      "button",
      "rack-tag-bw is-rack-btn",
      `${nd.rackId}${nd.uLabel ? ` · ${nd.uLabel}` : ""}`,
    );
    rackBtn.type = "button";
    rackBtn.title = "点击在五机柜 42U 立面图中定位该机器";
    rackBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (typeof onSelectNodeRack === "function") onSelectNodeRack(nd.id);
    });
    topLine.appendChild(rackBtn);
  }
  if (nd.serverModel) {
    topLine.appendChild(el("span", "disk-node-card__model", nd.serverModel));
  }
  nLeft.appendChild(topLine);

  const subParts = [nd.role, nd.controllerSummary].filter(Boolean);
  if (subParts.length > 0) {
    nLeft.appendChild(el("div", "disk-node-card__sub", subParts.join(" · ")));
  }
  nHead.appendChild(nLeft);

  const nBadges = el("div", "disk-node-card__badges");
  if (c.replaceNow > 0) {
    nBadges.appendChild(el("span", "badge badge-bad", `立即换 ${c.replaceNow}`));
  }
  if (c.replacePreventive > 0) {
    nBadges.appendChild(el("span", "badge badge-warn", `预防换 ${c.replacePreventive}`));
  }
  if (c.watch > 0) {
    nBadges.appendChild(el("span", "badge badge-accent", `观察 ${c.watch}`));
  }
  if (typeof nd.hotsparesReady === "number") {
    nBadges.appendChild(
      el(
        "span",
        `badge ${nd.hotsparesReady > 0 ? "badge-ok" : c.total >= 20 ? "badge-warn" : "badge-neutral"}`,
        `热备 ${nd.hotsparesReady}`,
      ),
    );
  }
  nBadges.appendChild(el("span", "badge badge-neutral", `${c.total || visibleDrives.length} 盘`));
  nHead.appendChild(nBadges);
  nCard.appendChild(nHead);

  // Intra-Chassis Hardware Tier Sub-Lanes (BOSS M.2 -> NVMe -> SSD -> HDD Backplane)
  const lanesStack = el("div", "disk-lanes-stack");
  for (const lane of lanes) {
    const laneSec = el("div", `disk-tier-lane ${lane.meta.laneCls}`);
    const laneHead = el("div", "disk-tier-lane__head");

    const laneLeft = el("div", "disk-tier-lane__title-group");
    laneLeft.appendChild(el("span", `disk-tier-chip tier-${lane.tierId.toLowerCase()}`, lane.meta.chip));
    laneLeft.appendChild(el("strong", "disk-tier-lane__title", lane.meta.laneTitle));
    if (lane.mountSummary) {
      laneLeft.appendChild(el("span", "disk-tier-lane__mounts", lane.mountSummary));
    }
    laneHead.appendChild(laneLeft);

    if (lane.specLabel) {
      laneHead.appendChild(el("span", "disk-tier-lane__spec", lane.specLabel));
    }
    laneSec.appendChild(laneHead);

    const isDenseHdd = lane.tierId === "HDD" && lane.drives.length >= 36;
    const gridCls = [
      "disk-bays-grid",
      `is-grid-${lane.tierId.toLowerCase()}`,
      isDenseHdd ? "is-dense" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const baysGrid = el("div", gridCls);
    for (const drv of lane.drives) {
      baysGrid.appendChild(renderDriveBayTile(nd, drv, selectedDriveKey, onSelectDrive));
    }
    laneSec.appendChild(baysGrid);
    lanesStack.appendChild(laneSec);
  }

  nCard.appendChild(lanesStack);
  return nCard;
}

export function renderDiskFleetStage(
  fleetIdx,
  {
    verdictFilter = "all",
    mediaFilter = "all",
    cohortFilter = "all",
    sortMode = "topology",
    searchQuery = "",
    selectedDriveKey = "",
    selectedNodeId = "",
  } = {},
  {
    onVerdictFilterChange,
    onMediaFilterChange,
    onCohortFilterChange,
    onSortModeChange,
    onSelectDrive,
    onSelectNodeRack,
  } = {},
) {
  const wrap = el("div", "disk-fleet-wrap");
  if (!fleetIdx || !fleetIdx.available) {
    const emptyCard = el("section", "infra-ledger-card");
    emptyCard.appendChild(
      el(
        "div",
        "alert-empty",
        fleetIdx?.error
          ? `物理硬盘巡检快照暂未就绪：${fleetIdx.error}`
          : "正在等待控制面每周/按需硬盘全量巡检快照生成…",
      ),
    );
    wrap.appendChild(emptyCard);
    return wrap;
  }

  const s = fleetIdx.summary || {};
  const tt = fleetIdx.tierTotals || {};
  const nowCnt = Number(s.replaceNowCount) || 0;
  const prevCnt = Number(s.replacePreventiveCount) || 0;
  const watchCnt = Number(s.watchCount) || 0;
  const healthyCnt = Number(s.healthyCount) || 0;

  // 1. 4-Card Verdict KPI Summary Row
  const kpiGrid = el("div", "disk-kpi-grid");
  const kpiDefs = [
    {
      id: "replace_now",
      title: "立即更换 (高危故障 / 驻留坏块)",
      count: nowCnt,
      unit: "块物理盘",
      tone: nowCnt > 0 ? "danger" : "neutral",
      desc: "阵列成员掉线 UNAVAIL、SMART 自检失败、NVMe 严重告警或驻留不可纠正扇区 / 介质错误持续增长",
    },
    {
      id: "replace_preventive",
      title: "预防性更换 / 待补热备",
      count: prevCnt,
      unit: s.missingHotspareBays > 0 ? `项 (含 ${s.missingHotspareBays} 空热备槽)` : "块物理盘",
      tone: prevCnt > 0 ? "warn" : "neutral",
      desc: "依据 Backblaze / Scrutiny 经验阈值：SAS 未纠正校验错、重映射/增长缺陷偏高、近 7 天新发 UNC 或缺失全局热备",
    },
    {
      id: "watch",
      title: "重点观察 (历史静态缺陷 / 偏高温)",
      count: watchCnt,
      unit: "块物理盘",
      tone: watchCnt > 0 ? "accent" : "neutral",
      desc: "存在少量早期静态重映射扇区（近期零新增）或接口 CRC 历史记录，纳入每周巡检差量比对",
    },
    {
      id: "healthy",
      title: "健康在役 · 定期巡检状态",
      count: healthyCnt,
      unit: `/ ${s.drivesTotal || 0} 块在位盘`,
      tone: "ok",
      desc: `${fleetIdx.cadence?.scheduleLabel || "每周一 08:30 自动巡检"} · 最近采集 ${formatCollectedTimestamp(
        fleetIdx.collectedAt,
      )}${fleetIdx.isStale ? " · 快照已超期" : " · 异常自动告警"}`,
    },
  ];

  for (const kd of kpiDefs) {
    const targetFilter = kd.id;
    const isActive = verdictFilter === targetFilter;
    const kCard = el(
      "button",
      `disk-kpi-card is-${kd.tone} ${isActive ? "is-active" : ""}`,
    );
    kCard.type = "button";
    const head = el("div", "disk-kpi-card__head");
    head.appendChild(el("span", "disk-kpi-card__title", kd.title));
    kCard.appendChild(head);

    const valRow = el("div", "disk-kpi-card__val-row");
    valRow.appendChild(el("strong", "disk-kpi-card__num", String(kd.count)));
    valRow.appendChild(el("span", "disk-kpi-card__unit", kd.unit));
    kCard.appendChild(valRow);
    kCard.appendChild(el("div", "disk-kpi-card__desc", kd.desc));

    kCard.addEventListener("click", () => {
      if (typeof onVerdictFilterChange === "function") {
        onVerdictFilterChange(verdictFilter === targetFilter ? "all" : targetFilter);
      }
    });
    kpiGrid.appendChild(kCard);
  }
  wrap.appendChild(kpiGrid);

  // 2. Actionable Replacement Work-Order Deck
  if (fleetIdx.actionQueue.length > 0 && verdictFilter !== "healthy" && verdictFilter !== "watch") {
    const filteredActions = fleetIdx.actionQueue.filter((act) => {
      if (verdictFilter === "replace_now" && act.verdict !== "replace_now") return false;
      if (verdictFilter === "replace_preventive" && act.verdict !== "replace_preventive") return false;
      const nd = fleetIdx.nodeMap.get(act.nodeId) || { id: act.nodeId };
      if (cohortFilter !== "all" && !nodeMatchesCohortFilter(classifyServerCohort(nd), cohortFilter)) {
        return false;
      }
      if (!driveMatchesMediaFilter(act, mediaFilter)) return false;
      if (searchQuery.trim() && !driveMatchesQuery(nd, act, searchQuery)) return false;
      return true;
    });

    if (filteredActions.length > 0) {
      const orderSec = el("section", "disk-workorders-card");
      const orderHead = el("div", "disk-section-head");
      const orderTitleWrap = el("div", "disk-section-title-wrap");
      orderTitleWrap.appendChild(
        el("h3", "section-title", `待执行换盘与补盘工单 (${filteredActions.length} 项)`),
      );
      orderTitleWrap.appendChild(
        el(
          "span",
          "disk-section-sub",
          "已关联 docs/hardware-rma-list.md 专用备件号 (P/N) 与防拔错盘 SOP；点击任意工单可在右侧查看 SMART / Redfish 原始计数器",
        ),
      );
      orderHead.appendChild(orderTitleWrap);
      orderSec.appendChild(orderHead);

      const orderGrid = el("div", "disk-workorders-grid");
      for (const act of filteredActions) {
        const vm = getVerdictMeta(act.verdict);
        const dKey = act.driveId || `${act.nodeId}:${act.slot}`;
        const isSel = selectedDriveKey === dKey;
        const wCard = el(
          "article",
          `disk-workorder-item is-${vm.tone} ${isSel ? "is-selected" : ""}`,
        );

        const wTop = el("div", "disk-workorder-item__top");
        const wBadges = el("div", "disk-workorder-item__badges");
        wBadges.appendChild(el("span", `badge ${vm.badgeCls}`, act.verdictLabel || vm.label));
        if (act.rmaBadge) {
          wBadges.appendChild(
            el("span", `badge ${act.acknowledged ? "badge-neutral" : "badge-accent"}`, act.rmaBadge),
          );
        }
        if (act.partNumber) {
          wBadges.appendChild(el("span", "badge badge-accent", `P/N ${act.partNumber}`));
        }
        if (act.media && act.media !== "BAY") {
          const actTier = classifyDriveHardwareTier(act);
          wBadges.appendChild(
            el("span", "badge badge-neutral", [act.capacityLabel, actTier].filter(Boolean).join(" ")),
          );
        }
        wTop.appendChild(wBadges);

        if (typeof onSelectNodeRack === "function") {
          const rackBtn = el(
            "button",
            "btn btn-sm disk-rack-jump-btn",
            act.rackId ? `${act.rackId} ${act.uLabel || ""} 定位 →` : "机柜定位 →",
          );
          rackBtn.type = "button";
          rackBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            onSelectNodeRack(act.nodeId);
          });
          wTop.appendChild(rackBtn);
        }
        wCard.appendChild(wTop);

        const locTitle = el(
          "div",
          "disk-workorder-item__loc",
          `${act.nodeId} · ${act.slot}${act.device ? ` (${act.device})` : ""}`,
        );
        wCard.appendChild(locTitle);

        const hwMeta = [
          act.model ? `型号 ${act.model}` : "",
          act.serial ? `SN ${act.serial}` : "",
          act.role ? `归属 ${act.role}` : "",
        ]
          .filter(Boolean)
          .join(" · ");
        if (hwMeta) {
          wCard.appendChild(el("div", "disk-workorder-item__hw", hwMeta));
        }

        if (Array.isArray(act.reasons) && act.reasons.length > 0) {
          const reasonList = el("ul", "disk-workorder-item__reasons");
          for (const r of act.reasons) {
            reasonList.appendChild(el("li", "", r));
          }
          wCard.appendChild(reasonList);
        }

        if (act.sop) {
          const sopBox = el("div", "disk-workorder-item__sop");
          sopBox.appendChild(el("strong", "", "换盘 SOP："));
          sopBox.appendChild(el("span", "", act.sop));
          wCard.appendChild(sopBox);
        }

        wCard.addEventListener("click", () => {
          if (typeof onSelectDrive === "function") {
            onSelectDrive(dKey, act.nodeId, false);
          }
        });
        orderGrid.appendChild(wCard);
      }
      orderSec.appendChild(orderGrid);
      wrap.appendChild(orderSec);
    }
  }

  // 3. Hierarchical Domain -> Cohort -> Intra-Chassis Tiered Backplane Matrix
  const matrixSec = el("section", "infra-ledger-card disk-matrix-section");
  const matrixHead = el("div", "disk-matrix-head");
  const titleSide = el("div", "disk-section-title-wrap");
  titleSide.appendChild(
    el("h3", "section-title", `分区机箱物理盘位矩阵 (${fleetIdx.nodes.length} 台服务器 · 按架构分层陈列)`),
  );
  titleSide.appendChild(
    el(
      "span",
      "disk-section-sub",
      "色彩仅编码健康状态，机箱内按 BOSS M.2 引导卡 · NVMe 闪存 · 企业 SSD · 3.5\" HDD 背板独立泳道排布",
    ),
  );
  matrixHead.appendChild(titleSide);

  // Sort mode toggle ("按编号顺序" vs "异常节点置顶")
  const sortGroup = el("div", "infra-seg-group disk-sort-toggle");
  for (const [sid, slbl] of [
    ["topology", "按架构编号顺序"],
    ["risk", "异常节点置顶"],
  ]) {
    const sb = el("button", `infra-seg-btn ${sortMode === sid ? "is-active" : ""}`, slbl);
    sb.type = "button";
    sb.addEventListener("click", () => {
      if (typeof onSortModeChange === "function") onSortModeChange(sid);
    });
    sortGroup.appendChild(sb);
  }
  matrixHead.appendChild(sortGroup);
  matrixSec.appendChild(matrixHead);

  // Dual Filter Bar: Row A = Server Architecture Cohort Filter | Row B = Verdict + Hardware Tier Filter
  const controlsStack = el("div", "disk-controls-stack");

  // Compute cohort counts across all nodes for quick filter chips
  const cohortCounts = {
    all: fleetIdx.nodes.length,
    "domain:storage": 0,
    "stor-zfs": 0,
    "stor-dell": 0,
    "stor-icfs": 0,
    "comp-gpu": 0,
    "comp-cpu": 0,
    "ctrl-edge": 0,
  };
  for (const nd of fleetIdx.nodes) {
    const ch = classifyServerCohort(nd);
    if (ch.domain === "storage") cohortCounts["domain:storage"] += 1;
    if (ch.filterGroup in cohortCounts) cohortCounts[ch.filterGroup] += 1;
  }

  const cohortBar = el("div", "disk-filter-row");
  cohortBar.appendChild(el("span", "disk-filter-lbl", "服务器组："));
  const cohortPills = [
    ["all", `全部架构 (${cohortCounts.all})`],
    ["stor-zfs", `ZFS 高密冷池 (${cohortCounts["stor-zfs"]})`],
    ["stor-dell", `Dell RAID6 归档 (${cohortCounts["stor-dell"]})`],
    ["stor-icfs", `ICFS 双温池 (${cohortCounts["stor-icfs"]})`],
    ["comp-gpu", `GPU / PPU 加速 (${cohortCounts["comp-gpu"]})`],
    ["comp-cpu", `CPU 计算池 (${cohortCounts["comp-cpu"]})`],
    ["ctrl-edge", `控制与网关 (${cohortCounts["ctrl-edge"]})`],
  ].filter(([cid]) => cid === "all" || (cohortCounts[cid] || 0) > 0);

  for (const [cid, clbl] of cohortPills) {
    const b = el("button", `infra-pill-btn ${cohortFilter === cid ? "is-active" : ""}`, clbl);
    b.type = "button";
    b.addEventListener("click", () => {
      if (typeof onCohortFilterChange === "function") onCohortFilterChange(cid);
    });
    cohortBar.appendChild(b);
  }
  controlsStack.appendChild(cohortBar);

  const filterBar = el("div", "disk-filter-row");
  filterBar.appendChild(el("span", "disk-filter-lbl", "状态与介质："));
  const vFilters = [
    ["all", "全部状态"],
    ["actionable", "仅待换/补盘"],
    ["replace_now", "立即更换"],
    ["replace_preventive", "预防性更换"],
    ["watch", "重点观察"],
    ["healthy", "全健康主机"],
  ];
  for (const [fid, flbl] of vFilters) {
    const b = el("button", `infra-pill-btn ${verdictFilter === fid ? "is-active" : ""}`, flbl);
    b.type = "button";
    b.addEventListener("click", () => {
      if (typeof onVerdictFilterChange === "function") onVerdictFilterChange(fid);
    });
    filterBar.appendChild(b);
  }

  filterBar.appendChild(el("span", "disk-filter-sep", "|"));

  const mFilters = [
    ["all", "全部介质"],
    ...(tt.BOSS ? [["BOSS", `BOSS M.2 (${tt.BOSS})`]] : []),
    ...(tt.NVMe ? [["NVMe", `NVMe (${tt.NVMe})`]] : []),
    ...(tt.SSD ? [["SSD", `企业 SSD (${tt.SSD})`]] : []),
    ["HDD", tt.HDD ? `机械 HDD (${tt.HDD})` : "HDD"],
  ];
  for (const [mid, mlbl] of mFilters) {
    const b = el("button", `infra-pill-btn ${mediaFilter === mid ? "is-active" : ""}`, mlbl);
    b.type = "button";
    b.addEventListener("click", () => {
      if (typeof onMediaFilterChange === "function") onMediaFilterChange(mid);
    });
    filterBar.appendChild(b);
  }
  controlsStack.appendChild(filterBar);

  // Dual-Axis Visual Legend Strip (Color = Health, Silhouette/Tag = Hardware Form Factor)
  const legendBar = el("div", "disk-visual-legend");
  const healthLeg = el("div", "disk-visual-legend__group");
  healthLeg.appendChild(el("span", "disk-visual-legend__k", "健康色彩："));
  for (const [cls, txt] of [
    ["is-bad", "立即更换"],
    ["is-warn", "预防更换 / 缺热备"],
    ["is-watch", "重点观察"],
    ["is-ok", "健康在役"],
  ]) {
    const item = el("span", "disk-legend-item");
    item.appendChild(el("span", `disk-legend-swatch ${cls}`));
    item.appendChild(el("span", "", txt));
    healthLeg.appendChild(item);
  }
  legendBar.appendChild(healthLeg);

  const tierLeg = el("div", "disk-visual-legend__group");
  tierLeg.appendChild(el("span", "disk-visual-legend__k", "硬件分层铭牌："));
  for (const [tcls, tagTxt, descTxt] of [
    ["tier-boss", "M.2 BOSS", "系统引导卡 (双盘 RAID1)"],
    ["tier-nvme", "⚡ NVMe", "PCIe/U.2 高速闪存"],
    ["tier-ssd", "◆ SSD", "2.5\" 企业固态盘"],
    ["tier-hdd", "◎ HDD", "3.5\" 机械盘阵托架"],
    ["tier-hs", "★HS", "在位全局热备盘"],
  ]) {
    const item = el("span", "disk-legend-item");
    item.appendChild(el("span", `disk-tier-chip ${tcls}`, tagTxt));
    item.appendChild(el("span", "", descTxt));
    tierLeg.appendChild(item);
  }
  legendBar.appendChild(tierLeg);
  controlsStack.appendChild(legendBar);
  matrixSec.appendChild(controlsStack);

  // Filter nodes & bucket into Domain -> Cohort
  const cohortBuckets = new Map();
  let shownNodes = 0;

  for (const nd of fleetIdx.nodes) {
    const c = nd.counts || {};
    const cohort = classifyServerCohort(nd);
    if (!nodeMatchesCohortFilter(cohort, cohortFilter)) continue;
    if (verdictFilter === "actionable" && !(c.replaceNow > 0 || c.replacePreventive > 0)) continue;
    if (verdictFilter === "replace_now" && !(c.replaceNow > 0)) continue;
    if (verdictFilter === "replace_preventive" && !(c.replacePreventive > 0)) continue;
    if (verdictFilter === "watch" && !(c.watch > 0)) continue;
    if (verdictFilter === "healthy" && nd.worstVerdict !== "healthy") continue;

    const visibleDrives = (nd.drives || []).filter((drv) => {
      if (!driveMatchesMediaFilter(drv, mediaFilter)) return false;
      if (searchQuery.trim() && !driveMatchesQuery(nd, drv, searchQuery)) return false;
      return true;
    });
    if (visibleDrives.length === 0) continue;

    shownNodes += 1;
    if (!cohortBuckets.has(cohort.id)) {
      cohortBuckets.set(cohort.id, { cohort, items: [] });
    }
    cohortBuckets.get(cohort.id).items.push({ nd, visibleDrives });
  }

  if (shownNodes === 0) {
    matrixSec.appendChild(el("div", "alert-empty", "当前服务器分组、状态与搜索条件下无匹配主机或物理盘"));
    wrap.appendChild(matrixSec);
    return wrap;
  }

  // Group non-empty cohorts into their Macro Domains (Storage -> Compute -> Control)
  const domainBuckets = new Map();
  for (const bucket of cohortBuckets.values()) {
    bucket.items.sort((a, b) => compareNodesInCohort(a.nd, b.nd, sortMode));
    let worstRank = 0;
    let drivesSum = 0;
    let nowSum = 0;
    let prevSum = 0;
    let watchSum = 0;
    for (const { nd, visibleDrives } of bucket.items) {
      worstRank = Math.max(worstRank, getVerdictMeta(nd.worstVerdict).rank);
      const physVis = visibleDrives.filter((d) => d.media !== "BAY").length;
      drivesSum += mediaFilter === "all" && !searchQuery.trim() ? Number(nd.counts?.total) || physVis : physVis;
      nowSum += Number(nd.counts?.replaceNow) || 0;
      prevSum += Number(nd.counts?.replacePreventive) || 0;
      watchSum += Number(nd.counts?.watch) || 0;
    }
    bucket.stats = { worstRank, drivesSum, nowSum, prevSum, watchSum };

    const domId = bucket.cohort.domain;
    if (!domainBuckets.has(domId)) {
      domainBuckets.set(domId, {
        domain: DOMAIN_META[domId] || DOMAIN_META.control,
        cohorts: [],
        worstRank: 0,
        nodesSum: 0,
        drivesSum: 0,
      });
    }
    const db = domainBuckets.get(domId);
    db.cohorts.push(bucket);
    db.worstRank = Math.max(db.worstRank, worstRank);
    db.nodesSum += bucket.items.length;
    db.drivesSum += drivesSum;
  }

  const orderedDomains = [...domainBuckets.values()].sort((a, b) => {
    if (sortMode === "risk" && b.worstRank !== a.worstRank) return b.worstRank - a.worstRank;
    return a.domain.order - b.domain.order;
  });

  const domainsWrap = el("div", "disk-domains-stack");
  for (const db of orderedDomains) {
    db.cohorts.sort((a, b) => {
      if (sortMode === "risk" && b.stats.worstRank !== a.stats.worstRank) {
        return b.stats.worstRank - a.stats.worstRank;
      }
      return a.cohort.order - b.cohort.order;
    });

    const domSec = el("section", `disk-domain-block is-domain-${db.domain.id}`);
    const domHead = el("div", "disk-domain-head");
    const domTitleRow = el("div", "disk-domain-head__left");
    domTitleRow.appendChild(el("span", `disk-domain-marker is-${db.domain.id}`));
    domTitleRow.appendChild(el("h4", "disk-domain-title", db.domain.title));
    domTitleRow.appendChild(
      el("span", "badge badge-neutral", `${db.nodesSum} 台服务器 · ${db.drivesSum} 块物理盘`),
    );
    domHead.appendChild(domTitleRow);
    domHead.appendChild(el("span", "disk-domain-sub", db.domain.subtitle));
    domSec.appendChild(domHead);

    const cohortsStack = el("div", "disk-cohorts-stack");
    for (const cb of db.cohorts) {
      const { cohort, items, stats } = cb;
      const cohortSec = el("div", "disk-cohort-section");

      const cHead = el("div", "disk-cohort-head");
      const cLeft = el("div", "disk-cohort-head__left");
      cLeft.appendChild(el("strong", "disk-cohort-title", cohort.title));
      cLeft.appendChild(el("span", "disk-cohort-arch", cohort.archTag));
      cHead.appendChild(cLeft);

      const cRight = el("div", "disk-cohort-head__badges");
      if (stats.nowSum > 0) {
        cRight.appendChild(el("span", "badge badge-bad", `立即换 ${stats.nowSum}`));
      }
      if (stats.prevSum > 0) {
        cRight.appendChild(el("span", "badge badge-warn", `预防/补盘 ${stats.prevSum}`));
      }
      if (stats.watchSum > 0) {
        cRight.appendChild(el("span", "badge badge-accent", `重点观察 ${stats.watchSum}`));
      }
      if (stats.nowSum === 0 && stats.prevSum === 0) {
        cRight.appendChild(el("span", "badge badge-ok", "全组无待换盘"));
      }
      cRight.appendChild(
        el("span", "badge badge-neutral", `${items.length} 台 · ${stats.drivesSum} 盘`),
      );
      cHead.appendChild(cRight);
      cohortSec.appendChild(cHead);

      const nodesGrid = el("div", `disk-nodes-grid is-cols-${cohort.gridCols}`);
      for (const { nd, visibleDrives } of items) {
        nodesGrid.appendChild(
          renderNodeChassisCard(nd, visibleDrives, {
            selectedNodeId,
            selectedDriveKey,
            onSelectDrive,
            onSelectNodeRack,
          }),
        );
      }
      cohortSec.appendChild(nodesGrid);
      cohortsStack.appendChild(cohortSec);
    }

    domSec.appendChild(cohortsStack);
    domainsWrap.appendChild(domSec);
  }

  matrixSec.appendChild(domainsWrap);
  wrap.appendChild(matrixSec);
  return wrap;
}

export function renderDriveInspector(
  fleetIdx,
  selectedDriveKey,
  { onJumpNodeRack, onSelectDrive } = {},
) {
  const aside = el("aside", "infra-inspector disk-inspector");
  if (!fleetIdx || !fleetIdx.available) {
    aside.appendChild(el("div", "alert-empty", "等待物理硬盘健康快照加载完成后展示单盘 SMART / Redfish 诊断详情"));
    return aside;
  }

  let hit = selectedDriveKey ? fleetIdx.driveMap.get(selectedDriveKey) : null;
  if (!hit && fleetIdx.actionQueue.length > 0) {
    const firstAct = fleetIdx.actionQueue[0];
    hit = fleetIdx.driveMap.get(firstAct.driveId || `${firstAct.nodeId}:${firstAct.slot}`);
  }
  if (!hit && fleetIdx.driveMap.size > 0) {
    hit = fleetIdx.driveMap.values().next().value;
  }
  if (!hit) {
    aside.appendChild(el("div", "alert-empty", "点击左侧任意硬盘槽位或换盘工单查看 SMART 原始指标与换盘指引"));
    return aside;
  }

  const { node, drive } = hit;
  const vm = getVerdictMeta(drive.verdict);
  const tier = classifyDriveHardwareTier(drive);
  const tierMeta = HARDWARE_TIER_META[tier] || HARDWARE_TIER_META.HDD;
  const cohort = classifyServerCohort(node);

  const head = el("div", "insp-head");
  const badges = el("div", "insp-badges");
  badges.appendChild(el("span", `badge ${vm.badgeCls}`, drive.verdictLabel || vm.label));
  badges.appendChild(el("span", `disk-tier-chip tier-${tier.toLowerCase()}`, tierMeta.chip));
  if (drive.rmaBadge) {
    badges.appendChild(el("span", "badge badge-accent", drive.rmaBadge));
  }
  if (drive.media && drive.media !== "BAY") {
    badges.appendChild(
      el("span", "badge badge-neutral", [drive.capacityLabel, drive.protocol].filter(Boolean).join(" · ")),
    );
  }
  head.appendChild(badges);
  head.appendChild(el("h3", "insp-title", `${node.id} · ${drive.slot}`));
  head.appendChild(
    el(
      "div",
      "insp-sub",
      [drive.model || "物理盘槽位", drive.serial ? `SN: ${drive.serial}` : "", drive.device || ""]
        .filter(Boolean)
        .join(" · "),
    ),
  );
  aside.appendChild(head);

  // Verdict & SOP Section
  if ((Array.isArray(drive.reasons) && drive.reasons.length > 0) || drive.sop) {
    const vSec = el("div", "insp-section");
    vSec.appendChild(el("div", "insp-sec-label", "健康判定依据与换盘防呆指引"));
    const boxCls =
      drive.verdict === "replace_now"
        ? "insp-alert-box is-active"
        : drive.verdict === "replace_preventive" || drive.verdict === "watch"
          ? "insp-alert-box"
          : "insp-note";
    const vBox = el("div", boxCls);
    if (Array.isArray(drive.reasons) && drive.reasons.length > 0) {
      for (const reason of drive.reasons) {
        vBox.appendChild(el("div", "insp-alert-title", `• ${reason}`));
      }
    }
    if (drive.sop) {
      vBox.appendChild(el("div", "insp-alert-desc", `操作 SOP：${drive.sop}`));
    }
    vSec.appendChild(vBox);
    aside.appendChild(vSec);
  }

  // Physical Location & Asset Identity
  const locSec = el("div", "insp-section");
  locSec.appendChild(el("div", "insp-sec-label", "机柜定位与硬件备件标识"));
  const idList = el("div", "insp-kv-list");
  const idPairs = [
    ["架构分组", cohort?.title || "—"],
    ["所属服务器", `${node.id}${node.serverModel ? ` (${node.serverModel})` : ""}`],
    ["机柜与 U 位", node.rackId ? `${node.rackId} · ${node.uLabel || "—"}` : "—"],
    ["机箱硬件层", `${tierMeta.laneTitle}${isHotspareDrive(drive) ? " · 全局热备盘" : ""}`],
    ["物理盘槽位", drive.slot || "—"],
    ["设备句柄", drive.device || "—"],
    ["阵列 / 用途", drive.role || node.role || "—"],
    ["控制器通路", node.controllerSummary || drive.protocol || "—"],
    ["硬盘型号", drive.model || "—"],
    ["序列号 (SN)", drive.serial || "—"],
    ["固件版本", drive.firmware || "—"],
    ["备件号 (P/N)", drive.partNumber || "—"],
  ];
  for (const [k, v] of idPairs) {
    if (!v || v === "—") continue;
    const row = el("div", "insp-kv-row");
    row.appendChild(el("span", "insp-kv-k", k));
    row.appendChild(el("span", "insp-kv-v", v));
    idList.appendChild(row);
  }
  locSec.appendChild(idList);

  if (typeof onJumpNodeRack === "function") {
    const jumpRackBtn = el("button", "btn btn-sm insp-jump-btn", "切换到五机柜立面定位该服务器 U 位 →");
    jumpRackBtn.type = "button";
    jumpRackBtn.addEventListener("click", () => onJumpNodeRack(node.id));
    locSec.appendChild(jumpRackBtn);
  }
  aside.appendChild(locSec);

  // SMART / NVMe / SAS Telemetry Counters
  if (drive.media !== "BAY") {
    const smSec = el("div", "insp-section");
    smSec.appendChild(el("div", "insp-sec-label", "SMART / NVMe / SAS 核心可靠性指标"));
    const smList = el("div", "insp-kv-list");

    const smartTxt =
      drive.smartPassed === true
        ? drive.verdict === "replace_now" || drive.verdict === "replace_preventive"
          ? "PASSED (底层错误日志超阈值)"
          : "PASSED"
        : drive.smartPassed === false
          ? "FAILED / 掉线不可达"
          : "未上报";

    const metricPairs = [
      ["SMART 自检总评", smartTxt],
      ["重映射 / 增长缺陷", String(drive.reallocated ?? 0)],
      ["待决 / 驻留不可纠正", String(drive.pendingUncorrectable ?? 0)],
      [
        "累计介质 UNC 错误",
        `${drive.mediaUnc ?? 0}${drive.recentUnc7d ? " (近 7 天活跃新增)" : ""}`,
      ],
      [
        "盘体当前温度",
        typeof drive.tempC === "number" && drive.tempC > 0 ? `${drive.tempC} °C` : "—",
      ],
      ["累计通电时长", formatPowerOnHours(drive.powerOnHours)],
    ];
    if (typeof drive.wearPct === "number") {
      metricPairs.push(["闪存寿命已用 (Wear)", `${drive.wearPct}% (剩余 ${Math.max(0, 100 - drive.wearPct)}%)`]);
    }
    if (typeof drive.availSparePct === "number") {
      metricPairs.push(["可用备用块 (Spare)", `${drive.availSparePct}%`]);
    }
    if ((drive.crcErrors || 0) > 0) {
      metricPairs.push(["接口 CRC 计数 (线缆/背板)", String(drive.crcErrors)]);
    }

    for (const [k, v] of metricPairs) {
      const row = el("div", "insp-kv-row");
      row.appendChild(el("span", "insp-kv-k", k));
      row.appendChild(el("span", "insp-kv-v", v));
      smList.appendChild(row);
    }
    smSec.appendChild(smList);
    aside.appendChild(smSec);
  }

  // Sibling drives with non-healthy status on same server
  const siblingIssues = (node.drives || []).filter(
    (d) => (d.id || `${node.id}:${d.slot}`) !== hit.key && d.verdict !== "healthy",
  );
  if (siblingIssues.length > 0 && typeof onSelectDrive === "function") {
    const sibSec = el("div", "insp-section");
    sibSec.appendChild(el("div", "insp-sec-label", `同机其他关注盘位 (${siblingIssues.length})`));
    for (const sd of siblingIssues) {
      const svm = getVerdictMeta(sd.verdict);
      const sKey = sd.id || `${node.id}:${sd.slot}`;
      const sBtn = el(
        "button",
        "disk-sibling-btn",
        `[${sd.verdictLabel || svm.label}] ${sd.slot} · ${sd.model || sd.media}`,
      );
      sBtn.type = "button";
      sBtn.addEventListener("click", () => onSelectDrive(sKey, node.id, false));
      sibSec.appendChild(sBtn);
    }
    aside.appendChild(sibSec);
  }

  return aside;
}

export function renderNodeDiskSummarySection(
  fleetIdx,
  nodeId,
  { onOpenNodeDisks, onSelectDrive } = {},
) {
  if (!fleetIdx || !fleetIdx.available || !nodeId) return null;
  const nd = fleetIdx.nodeMap.get(nodeId);
  if (!nd) return null;

  const c = nd.counts || {};
  const vm = getVerdictMeta(nd.worstVerdict);
  const lanes = partitionNodeDriveLanes(nd.drives || []);
  const sec = el("div", "insp-section");
  sec.appendChild(el("div", "insp-sec-label", `本机物理硬盘分层状态 (${c.total || 0} 块在位)`));

  const card = el("div", "insp-link-card");
  const head = el("div", "insp-link-head");
  head.appendChild(el("strong", "", nd.controllerSummary || "本地物理存储通路"));
  head.appendChild(el("span", `badge ${vm.badgeCls}`, vm.label));
  card.appendChild(head);

  if (lanes.length > 0) {
    const tierRow = el("div", "insp-tier-pills");
    for (const ln of lanes) {
      tierRow.appendChild(
        el(
          "span",
          `disk-tier-chip tier-${ln.tierId.toLowerCase()}`,
          `${ln.meta.chip} × ${ln.physicalCount}${ln.emptyBayCount ? ` (+${ln.emptyBayCount}空)` : ""}`,
        ),
      );
    }
    card.appendChild(tierRow);
  }

  const statLine = [
    c.replaceNow > 0 ? `立即更换 ${c.replaceNow}` : "",
    c.replacePreventive > 0 ? `预防更换 ${c.replacePreventive}` : "",
    c.watch > 0 ? `重点观察 ${c.watch}` : "",
    `健康 ${c.healthy || 0}`,
    typeof nd.hotsparesReady === "number" ? `热备 ${nd.hotsparesReady}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  card.appendChild(el("div", "insp-link-meta", statLine));

  const nonHealthy = (nd.drives || []).filter((d) => d.verdict !== "healthy");
  for (const d of nonHealthy.slice(0, 4)) {
    const dvm = getVerdictMeta(d.verdict);
    const dKey = d.id || `${nd.id}:${d.slot}`;
    const rowBtn = el(
      "button",
      "disk-sibling-btn",
      `[${d.verdictLabel || dvm.label}] ${d.slot} · ${d.model || d.capacityLabel || d.media}${
        d.serial ? ` (SN:${d.serial})` : ""
      }`,
    );
    rowBtn.type = "button";
    rowBtn.addEventListener("click", () => {
      if (typeof onSelectDrive === "function") onSelectDrive(dKey, nd.id, true);
    });
    card.appendChild(rowBtn);
  }

  if (typeof onOpenNodeDisks === "function") {
    const btn = el("button", "btn btn-sm insp-jump-btn", `查看该机全部 ${c.total || 0} 个分层硬盘槽位 →`);
    btn.type = "button";
    btn.addEventListener("click", () => onOpenNodeDisks(nd.id));
    card.appendChild(btn);
  }

  sec.appendChild(card);
  return sec;
}
