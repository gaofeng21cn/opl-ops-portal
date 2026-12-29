import { el, getUserDisplayParts, parseStorageVolumeDisplay } from "../cost/format.js?v=20261229v21";

export const MASKED_IP_LABEL = "已隐藏";
export const ROOT_VOLUME_LABEL = "系统根盘";
export const GENERIC_SERVICE_OWNERS = new Set(["公共推理网关", "公共推理服务"]);

export function fmtUptime(seconds) {
  const sec = Number(seconds);
  if (!Number.isFinite(sec) || sec <= 0) return "";
  const days = Math.floor(sec / 86400);
  const hrs = Math.floor((sec % 86400) / 3600);
  return days > 0 ? `${days}天 ${hrs}小时` : `${hrs}小时`;
}

export function stripRedundantHostPrefix(rawLabel, ...hostNames) {
  let s = String(rawLabel || "").trim();
  for (const hostName of hostNames) {
    if (!hostName) continue;
    if (s.startsWith(`${hostName}:`) || s.startsWith(`${hostName} `)) {
      s = s.slice(hostName.length + 1).trim() || s;
    }
  }
  return s;
}

export function shortenAcceleratorModel(rawModel) {
  const s = String(rawModel || "").trim();
  if (!s) return "加速卡";
  return s
    .replace(/^NVIDIA\s+GeForce\s+/i, "")
    .replace(/^NVIDIA\s+/i, "")
    .replace(/^RTX\s+PRO\s+/i, "PRO ")
    .replace(/\s+Blackwell(\s+Server\s+Edition)?/i, "")
    .replace(/-SXM4(-\d+GB)?/i, "")
    .replace(/\s+\d+\s*GB$/i, "")
    .trim();
}

export function buildAcceleratorSpecSummary(discrete) {
  if (!Array.isArray(discrete) || discrete.length === 0) return "";
  const first = discrete[0] || {};
  const tMib = typeof first.memTotalMib === "number" ? first.memTotalMib : first.vramTotalMib;
  const model = shortenAcceleratorModel(first.name || "Accelerator");
  const perCardGib = typeof tMib === "number" && tMib > 0 ? `${Math.round(tMib / 1024)} GB` : "";
  return perCardGib ? `${discrete.length}× ${model} · ${perCardGib}` : `${discrete.length}× ${model}`;
}

export function stateBadgeTone(state) {
  if (state === "operational" || state === "ok") return "badge-ok";
  if (state === "degraded" || state === "warn") return "badge-warn";
  if (state === "outage" || state === "critical") return "badge-bad";
  return "badge-neutral";
}

export function stateLabelZh(state) {
  if (state === "operational" || state === "ok") return "运行正常";
  if (state === "degraded" || state === "warn") return "部分告警";
  if (state === "outage" || state === "critical") return "离线异常";
  return "待检测";
}

export function stateDotTone(state) {
  if (state === "operational" || state === "ok") return "up";
  if (state === "degraded" || state === "warn") return "warn";
  if (state === "outage" || state === "critical") return "down";
  return "";
}

export function normalizeUserKey(raw) {
  const s = String(raw || "").trim().toLowerCase();
  return s ? s.split("@")[0].trim() : "";
}

export function formatScopedCores(val) {
  const n = Number(val) || 0;
  return n >= 10 ? String(Math.round(n)) : n.toFixed(1);
}

export function shortenLaunchLabel(rawLabel) {
  return String(rawLabel || "")
    .replace(/^选此池启动\s*/, "")
    .replace(/^启动\s*/, "")
    .trim();
}

export function buildQuickLaunchRow(cfg, row, { forceEnableCpu = false } = {}) {
  const actions = Array.isArray(cfg?.quickLaunch?.actions) ? cfg.quickLaunch.actions : [];
  if (!actions.length || (!forceEnableCpu && (!row.host?.ok || !row.partitionId))) return null;
  if (row.isInferenceService && row.freeCards <= 0) return null;
  const isGpuNode = Boolean(row.discrete && row.discrete.length > 0);
  const nodeId = row.host?.nodeId || row.host?.id || row.host?.hostName || "";
  const wrap = el("div", "compute-launch-row");
  for (const act of actions) {
    const scope = String(act.scope || "all").toLowerCase();
    if (scope === "gpu" && !isGpuNode) continue;
    if (scope === "cpu" && isGpuNode) continue;
    if (act.requireFreeGpu && isGpuNode && row.freeCards <= 0) continue;
    const tpl = String(act.urlTemplate || "").trim();
    if (!tpl) continue;
    const url = tpl
      .replaceAll("{partition}", encodeURIComponent(row.partitionId))
      .replaceAll("{node}", encodeURIComponent(nodeId));
    if (!(url.startsWith("/") && !url.startsWith("//")) && !url.startsWith("https://") && !url.startsWith("http://")) {
      continue;
    }
    const link = el("a", "compute-inline-btn compute-launch-link", shortenLaunchLabel(act.label));
    link.href = url;
    link.title = `按 Slurm 分区 ${row.partitionId} 预填参数并打开启动表单`;
    if (url.startsWith("http://") || url.startsWith("https://")) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    wrap.appendChild(link);
  }
  return wrap.childNodes.length > 0 ? wrap : null;
}

export function resolveNodeSchedulerInfo(host, cfgPartitionFallback = "") {
  const sched = host && host.scheduler && typeof host.scheduler === "object" ? host.scheduler : null;
  if (sched && (sched.managed !== false || Array.isArray(sched.partitions) || typeof sched.totalCores === "number")) {
    const partitions = Array.isArray(sched.partitions) ? sched.partitions.filter(Boolean) : [];
    const state = String(sched.state || "idle").toLowerCase();
    const allocCores = typeof sched.allocCores === "number" ? sched.allocCores : null;
    const idleCores = typeof sched.idleCores === "number" ? sched.idleCores : null;
    const totalCores = typeof sched.totalCores === "number" ? sched.totalCores : null;
    const isDrained =
      Boolean(sched.isDrained) || state.includes("drain") || state.includes("drng") || state.includes("down");
    return {
      partitions,
      primaryPartition: String(sched.primaryPartition || partitions[0] || cfgPartitionFallback || ""),
      allocCores,
      idleCores,
      totalCores,
      state,
      isDrained,
    };
  }
  return {
    partitions: cfgPartitionFallback ? [cfgPartitionFallback] : [],
    primaryPartition: cfgPartitionFallback || "",
    allocCores: null,
    idleCores: null,
    totalCores: null,
    state: "",
    isDrained: false,
  };
}

export function resolveSchedulerOverview(snap) {
  const sched = snap && snap.scheduler && typeof snap.scheduler === "object" ? snap.scheduler : null;
  if (sched && sched.ok && sched.summary && typeof sched.summary === "object") {
    const sum = sched.summary;
    return {
      freeCores: typeof sum.idleCores === "number" ? sum.idleCores : null,
      totalCores: typeof sum.totalCores === "number" ? sum.totalCores : null,
      runningJobs: typeof sum.runningJobs === "number" ? sum.runningJobs : null,
      pendingJobs: typeof sum.pendingJobs === "number" ? sum.pendingJobs : null,
      state: sched.state || "operational",
    };
  }
  return null;
}

export function getUserScopeUsage(u, hostKeys) {
  if (u && u.hostUsage && typeof u.hostUsage === "object" && !Array.isArray(u.hostUsage)) {
    let cpuCores = 0;
    let memGib = 0;
    let matched = false;
    const seen = new Set();
    for (const key of hostKeys) {
      if (!key || seen.has(key)) continue;
      const entry = u.hostUsage[key];
      if (!entry || typeof entry !== "object") continue;
      seen.add(key);
      matched = true;
      cpuCores += Number(entry.cpuCores) || 0;
      memGib += Number(entry.memGib) || 0;
    }
    return { cpuCores, memGib, scoped: true, matched };
  }
  const activeHit = Array.isArray(u?.activeHosts) && u.activeHosts.some((ah) => hostKeys.has(ah));
  if (!activeHit) return { cpuCores: 0, memGib: 0, scoped: false, matched: false };
  return {
    cpuCores: Number(u.cpuCoresUsed) || 0,
    memGib: Number(u.memUsedGib) || 0,
    scoped: false,
    matched: true,
  };
}

export function computePayloadSig(p) {
  if (!p) return "null";
  if (!p.available || !p.snapshot) {
    return `0|${Boolean(p.available)}|${Boolean(p.is_stale)}|${p.error || ""}`;
  }
  const s = p.snapshot;
  const hosts = Array.isArray(s.nodes) ? s.nodes : [];
  const vols = Array.isArray(s.storageVolumes) ? s.storageVolumes : [];
  const svcs = Array.isArray(s.foundationServices) ? s.foundationServices : [];
  const users = Array.isArray(s.userResources) ? s.userResources : [];
  const domSig = s.domains
    ? Object.entries(s.domains)
        .map(([k, v]) => `${k}:${v?.status || ""}`)
        .join(",")
    : "";
  const hSig = hosts
    .map(
      (h) =>
        `${h.id || h.nodeId}:${h.ok ? 1 : 0}:${h.nodeMode || ""}:${h.serviceSummary || ""}:${h.cpuUtilPct1m ?? h.cpuPct ?? ""}:${h.memAvailMib ?? ""}:${(h.gpus || [])
          .map(
            (g) =>
              `${g.state || ""}/${g.utilPct ?? ""}/${g.vramUsedMib ?? ""}/${(g.ownerDetails || [])
                .map((od) => `${od.userId || ""}:${od.serviceName || ""}`)
                .join("+")}`,
          )
          .join(",")}`,
    )
    .join(";");
  const vSig = vols.map((v) => `${v.id || v.mount}:${v.usedGib ?? ""}`).join(";");
  const sSig = svcs.map((sv) => `${sv.id}:${sv.state || ""}:${sv.summary || ""}`).join(";");
  return `2|${p.collected_at || ""}|${p.is_stale ? 1 : 0}|${domSig}|${users.length}|${hSig}|${vSig}|${sSig}`;
}

export function analyzeCluster(snap, cfg, viewerUid = "") {
  const hosts = Array.isArray(snap.nodes) ? snap.nodes : [];
  const users = Array.isArray(snap.userResources) ? snap.userResources : [];
  const slurmQueue = resolveSchedulerOverview(snap);

  let totalCpuCores = 0;
  let usedCpuCores = 0;
  let slurmAllocCoresSum = 0;
  let slurmTotalCoresSum = 0;
  let totalMemMib = 0;
  let usedMemMib = 0;
  let dispatchCardsTotal = 0;
  let dispatchCardsFree = 0;
  let dispatchCardsHold = 0;
  let dispatchCardsReserved = 0;
  let dispatchVramUsedMib = 0;
  let dispatchVramTotalMib = 0;
  let serviceCardsTotal = 0;
  let serviceReservedIdleCardsTotal = 0;

  const mySummary = {
    userId: viewerUid,
    displayName: viewerUid,
    activeCards: 0,
    holdCards: 0,
    cpuCores: 0,
    memGib: 0,
    nodes: new Set(),
    holdSlots: [],
    activeSlots: [],
  };

  if (viewerUid) {
    const matchedUser = users.find((u) => normalizeUserKey(u.userId || u.account || u.user) === viewerUid);
    if (matchedUser) {
      mySummary.displayName = getUserDisplayParts(matchedUser).pairedLabel;
      mySummary.cpuCores = Number(matchedUser.cpuCoresUsed) || 0;
      mySummary.memGib = Number(matchedUser.memUsedGib) || 0;
      for (const ah of matchedUser.activeHosts || []) {
        if (ah) mySummary.nodes.add(ah);
      }
    }
  }

  const hostRows = hosts.map((h) => {
    const nodeKey = h.nodeId || h.id || h.hostName || "";
    const cfgPart =
      cfg?.nodePartitions && typeof cfg.nodePartitions === "object" && cfg.nodePartitions[nodeKey]
        ? String(cfg.nodePartitions[nodeKey]).trim()
        : "";
    const slurmInfo = resolveNodeSchedulerInfo(h, cfgPart);
    const partitionId = cfgPart || slurmInfo.primaryPartition || "";

    const isInferenceHost = h.nodeMode === "inference_service";
    const gpus = Array.isArray(h.gpus) ? h.gpus : [];
    const discrete = gpus.filter((g) => g.vendor !== "apple");

    let freeCards = 0;
    let holdCards = 0;
    let serviceCards = 0;
    let reservedIdleCards = 0;
    let freeVramMib = 0;
    let usedVramMib = 0;
    let totalVramMib = 0;
    let utilSum = 0;

    const activeByOwner = new Map();
    const holdByOwner = new Map();
    const liveServiceOwners = new Set();

    const hostKeys = new Set([h.nodeId, h.id, h.hostName, h.collectorHost].filter(Boolean));
    const hostUserLookup = new Map();
    if (Array.isArray(h.topUsers)) {
      for (const tu of h.topUsers) {
        const acct = String(tu.account || tu.userKey || "").trim();
        if (acct) hostUserLookup.set(acct, tu);
      }
    }
    for (const u of users) {
      const acct = String(u.account || u.userId || u.user || "").trim();
      if (!acct || hostUserLookup.has(acct)) continue;
      const usage = getUserScopeUsage(u, hostKeys);
      if (usage.matched) {
        hostUserLookup.set(acct, {
          account: acct,
          displayName: u.displayName || u.user || acct,
          cpuCores: usage.cpuCores,
          memGib: usage.memGib,
        });
      }
    }

    for (const g of discrete) {
      const util = typeof g.utilPct === "number" ? g.utilPct : 0;
      const vu = typeof g.memUsedMib === "number" ? g.memUsedMib : typeof g.vramUsedMib === "number" ? g.vramUsedMib : 0;
      const vt =
        typeof g.memTotalMib === "number" ? g.memTotalMib : typeof g.vramTotalMib === "number" ? g.vramTotalMib : 0;
      totalVramMib += vt;
      usedVramMib += vu;
      freeVramMib += Math.max(0, vt - vu);
      utilSum += util;

      const prefix =
        g.vendor === "ppu" ? `PPU #${g.index}` : g.vendor === "ascend" ? `NPU #${g.index}` : `GPU #${g.index}`;
      const gState = g.state || "free";

      if (isInferenceHost || gState === "service") {
        if (gState === "service") {
          serviceCards += 1;
          for (const d of g.ownerDetails || []) {
            const cleanOw = String(d?.serviceName || d?.displayName || "").trim();
            if (cleanOw && !GENERIC_SERVICE_OWNERS.has(cleanOw)) {
              liveServiceOwners.add(cleanOw);
            }
          }
        } else if (gState === "reserved" || slurmInfo.isDrained) {
          reservedIdleCards += 1;
        } else {
          freeCards += 1;
        }
        continue;
      }

      const isFree = gState === "free";
      const isLowUtilHold = gState === "hold";
      const isReservedAlloc = gState === "reserved";
      if (isFree) freeCards += 1;
      else if (isLowUtilHold) holdCards += 1;
      else if (isReservedAlloc) reservedIdleCards += 1;

      const structuredOwners = Array.isArray(g.ownerDetails)
        ? g.ownerDetails.map((od) => {
            const uid = String(od.userId || "").trim();
            const disp = String(od.displayName || uid).trim();
            return {
              userId: uid,
              displayName: disp,
              label: disp && uid && disp !== uid ? `${disp}·${uid}` : disp || uid,
              gib: (Number(od.vramMib) || 0) / 1024,
            };
          })
        : [];

      if (!isFree && structuredOwners.length > 0) {
        for (const parsed of structuredOwners) {
          if (!parsed.userId || parsed.userId === "service") continue;
          const ownerKey = normalizeUserKey(parsed.userId);
          if (viewerUid && ownerKey === viewerUid) {
            mySummary.nodes.add(nodeKey);
            if (parsed.label) mySummary.displayName = parsed.label;
            if (isLowUtilHold) {
              mySummary.holdCards += 1;
              mySummary.holdSlots.push(`${nodeKey} ${prefix} (${(vu / 1024).toFixed(0)}G · 利用率${util.toFixed(0)}%)`);
            } else {
              mySummary.activeCards += 1;
              mySummary.activeSlots.push(`${nodeKey} ${prefix} (利用率${util.toFixed(0)}%)`);
            }
          }
          const hostCpuRef = hostUserLookup.get(parsed.userId);
          if (isLowUtilHold) {
            const cur = holdByOwner.get(parsed.userId) || {
              userId: parsed.userId,
              displayName: parsed.displayName,
              label: parsed.label,
              cards: 0,
              gib: 0,
              util,
              cpuCores: Number(hostCpuRef?.cpuCores) || 0,
              memGib: Number(hostCpuRef?.memGib) || 0,
            };
            cur.cards += 1;
            cur.gib += parsed.gib || vu / 1024;
            cur.util = Math.max(cur.util, util);
            holdByOwner.set(parsed.userId, cur);
          } else {
            const cur = activeByOwner.get(parsed.userId) || {
              userId: parsed.userId,
              displayName: parsed.displayName,
              label: parsed.label,
              cards: 0,
              gib: 0,
              maxUtil: 0,
              cpuCores: Number(hostCpuRef?.cpuCores) || 0,
              memGib: Number(hostCpuRef?.memGib) || 0,
            };
            cur.cards += 1;
            cur.gib += parsed.gib || vu / 1024;
            cur.maxUtil = Math.max(cur.maxUtil, util);
            activeByOwner.set(parsed.userId, cur);
          }
        }
      }
    }

    const hostCores =
      typeof h.cpuCores === "number" && h.cpuCores > 0
        ? h.cpuCores
        : typeof h.cpuCoresTotal === "number" && h.cpuCoresTotal > 0
          ? h.cpuCoresTotal
          : 0;
    const hostCpuUtil =
      typeof h.cpuUtilPct1m === "number" ? h.cpuUtilPct1m : typeof h.cpuPct === "number" ? h.cpuPct : null;
    const hostUsedCores =
      hostCores > 0 && hostCpuUtil !== null
        ? (hostCores * Math.min(100, Math.max(0, hostCpuUtil))) / 100
        : Math.max(0, Number(h.load1) || 0);
    const freeCores = Math.max(0, Math.round(hostCores - hostUsedCores));
    const freeMemGib = h.memTotalMib > 0 ? Math.max(0, h.memAvailMib / 1024) : 0;
    const totalMemGib = h.memTotalMib > 0 ? h.memTotalMib / 1024 : 0;

    if (h.ok) {
      totalCpuCores += hostCores;
      usedCpuCores += hostUsedCores;
      if (discrete.length === 0 && slurmInfo.allocCores !== null && slurmInfo.totalCores !== null) {
        slurmAllocCoresSum += slurmInfo.allocCores;
        slurmTotalCoresSum += slurmInfo.totalCores;
      }
      if (h.memTotalMib > 0) {
        totalMemMib += h.memTotalMib;
        usedMemMib += Math.max(0, h.memTotalMib - h.memAvailMib);
      }
      if (isInferenceHost) {
        serviceCardsTotal += serviceCards;
        serviceReservedIdleCardsTotal += reservedIdleCards;
        if (freeCards > 0) {
          dispatchCardsTotal += freeCards;
          dispatchCardsFree += freeCards;
        }
      } else {
        dispatchCardsTotal += discrete.length;
        dispatchCardsFree += freeCards;
        dispatchCardsHold += holdCards;
        dispatchCardsReserved += reservedIdleCards;
        dispatchVramUsedMib += usedVramMib;
        dispatchVramTotalMib += totalVramMib;
      }
    }

    const cpuHeavyUsers = isInferenceHost
      ? []
      : users
          .map((u) => {
            const uk = u.account || u.userId || u.user;
            if (activeByOwner.has(uk) || holdByOwner.has(uk)) return null;
            const usage = getUserScopeUsage(u, hostKeys);
            if (!usage.matched || (usage.cpuCores < 0.5 && usage.memGib < 4)) return null;
            return { ...u, scopedCpuCores: usage.cpuCores, scopedMemGib: usage.memGib, usageScoped: usage.scoped };
          })
          .filter(Boolean)
          .sort((a, b) => b.scopedCpuCores - a.scopedCpuCores || b.scopedMemGib - a.scopedMemGib)
          .slice(0, 4);

    const trimmedSummary = typeof h.serviceSummary === "string" ? h.serviceSummary.trim() : "";
    const hasRichSummary = Boolean(trimmedSummary && !GENERIC_SERVICE_OWNERS.has(trimmedSummary));
    const liveServiceSummary =
      serviceCards > 0
        ? hasRichSummary
          ? trimmedSummary
          : liveServiceOwners.size > 0
            ? [...liveServiceOwners].join(" + ")
            : "公共服务专用"
        : liveServiceOwners.size > 0
          ? [...liveServiceOwners].join(" + ")
          : "当前无常驻服务加载";

    let tierRank = 5;
    let statusTone = "badge-neutral";
    let statusText = `运行中 (${discrete.length}/${discrete.length} 卡)`;
    if (!h.ok) {
      tierRank = 6;
      statusTone = "badge-bad";
      statusText = "节点离线";
    } else if (isInferenceHost) {
      tierRank = freeCards > 0 ? 1 : 4;
      statusTone = serviceCards > 0 ? "badge-accent" : "badge-neutral";
      statusText =
        serviceCards > 0 && reservedIdleCards > 0
          ? `公共服务 ${serviceCards} 卡 · 预留 ${reservedIdleCards} 卡`
          : serviceCards > 0
            ? `公共服务 ${serviceCards}/${discrete.length} 卡`
            : `服务预留 ${discrete.length} 卡`;
    } else if (discrete.length > 0 && freeCards > 0) {
      tierRank = 1;
      statusTone = "badge-ok";
      statusText = `空闲 ${freeCards}/${discrete.length} 卡`;
    } else if (discrete.length > 0 && holdCards > 0) {
      tierRank = 2;
      statusTone = "badge-warn";
      statusText = `低负载占卡 (${holdCards} 卡)`;
    } else if (discrete.length === 0 && (freeCores >= 8 || (hostCores > 0 && freeCores / hostCores >= 0.25))) {
      tierRank = 3;
      statusTone = "badge-ok";
      statusText = "资源充裕";
    }

    return {
      host: h,
      nodeId: nodeKey,
      discrete,
      isWideHost: discrete.length >= 12,
      isInferenceService: isInferenceHost,
      liveServiceSummary,
      tierRank,
      statusTone,
      statusText,
      freeCards,
      holdCards,
      serviceCards,
      reservedIdleCards,
      freeVramMib,
      usedVramMib,
      totalVramMib,
      avgUtil: discrete.length > 0 ? utilSum / discrete.length : 0,
      hostCores,
      freeCores,
      freeMemGib,
      totalMemGib,
      holdByOwner,
      activeByOwner,
      cpuHeavyUsers,
      slurmInfo,
      partitionId,
    };
  });

  hostRows.sort((a, b) => {
    if (a.tierRank !== b.tierRank) return a.tierRank - b.tierRank;
    if (b.freeCards !== a.freeCards) return b.freeCards - a.freeCards;
    if (b.holdCards !== a.holdCards) return b.holdCards - a.holdCards;
    if (b.freeVramMib !== a.freeVramMib) return b.freeVramMib - a.freeVramMib;
    return b.freeCores - a.freeCores;
  });

  const slurmFreeCores =
    slurmQueue && slurmQueue.freeCores !== null
      ? slurmQueue.freeCores
      : slurmTotalCoresSum > 0
        ? Math.max(0, slurmTotalCoresSum - slurmAllocCoresSum)
        : null;
  const slurmTotalCores =
    slurmQueue && slurmQueue.totalCores !== null
      ? slurmQueue.totalCores
      : slurmTotalCoresSum > 0
        ? slurmTotalCoresSum
        : null;

  return {
    snap,
    hosts,
    users,
    hostRows,
    slurmQueue,
    slurmFreeCores,
    slurmTotalCores,
    mySummary,
    onlineHostsCount: hosts.filter((h) => h.ok).length,
    totalCpuCores,
    freeCpuCores: Math.max(0, Math.round(totalCpuCores - usedCpuCores)),
    cpuPoolPct: totalCpuCores > 0 ? Math.round((usedCpuCores / totalCpuCores) * 100) : null,
    totalMemMib,
    freeMemGib: Math.max(0, (totalMemMib - usedMemMib) / 1024),
    memPoolPct: totalMemMib > 0 ? Math.round((usedMemMib / totalMemMib) * 100) : 0,
    dispatchCardsTotal,
    dispatchCardsFree,
    dispatchCardsHold,
    dispatchCardsReserved,
    dispatchFreeVramGib: Math.max(0, (dispatchVramTotalMib - dispatchVramUsedMib) / 1024),
    dispatchTotalVramGib: dispatchVramTotalMib / 1024,
    vramPoolPct:
      dispatchVramTotalMib > 0 ? Math.round((dispatchVramUsedMib / dispatchVramTotalMib) * 100) : null,
    serviceCardsTotal,
    serviceReservedIdleCardsTotal,
    allCardsTotal: dispatchCardsTotal + serviceCardsTotal + serviceReservedIdleCardsTotal,
  };
}

export function dedupeVolumes(snap) {
  const nodes = Array.isArray(snap.nodes) ? snap.nodes : [];
  const rawVols =
    Array.isArray(snap.storageVolumes) && snap.storageVolumes.length > 0
      ? snap.storageVolumes
      : nodes.flatMap((h) =>
          (h.storageVolumes || []).map((v) => ({ ...v, hostName: v.hostName || h.hostName })),
        );
  const dedup = new Map();
  rawVols.forEach((v, idx) => {
    if (!v || !(Number(v.totalGib) > 0)) return;
    const key = v.sharedKey ? `shared:${v.sharedKey}` : `local:${v.hostName || ""}:${v.id || idx}`;
    if (!dedup.has(key)) dedup.set(key, v);
  });

  const poolVols = [];
  const scratchVols = [];
  for (const v of dedup.values()) {
    const isTiered = Boolean(v.sharedKey) || Boolean(v.poolRole && v.poolRole !== "local_scratch");
    if (isTiered) poolVols.push(v);
    else if (v.mount !== "/" && v.label !== ROOT_VOLUME_LABEL) scratchVols.push(v);
  }

  const roleRank = (v) => {
    if (v.poolRole === "ai_primary") return 1;
    if (v.poolRole === "bio_active") return 2;
    if (v.poolRole === "cold_archive" || v.readOnly) {
      const d = parseStorageVolumeDisplay(v, v.mount || "");
      if (d.shortTitle.startsWith("ZFS #1")) return 4;
      if (d.shortTitle.startsWith("ZFS #2")) return 5;
      if (d.shortTitle.startsWith("RAID6")) return 6;
      return 7;
    }
    return 3;
  };
  poolVols.sort((a, b) => roleRank(a) - roleRank(b) || (b.totalGib || 0) - (a.totalGib || 0));

  const writableVols = poolVols.filter((v) => !v.readOnly && v.poolRole !== "cold_archive");
  const archiveVols = poolVols.filter((v) => Boolean(v.readOnly || v.poolRole === "cold_archive"));
  const highScratch = scratchVols
    .filter((v) => Number(v.usedPct) >= 85)
    .sort((a, b) => (b.usedPct || 0) - (a.usedPct || 0));

  return { poolVols, writableVols, archiveVols, scratchVols, highScratch, allDedup: [...dedup.values()] };
}
