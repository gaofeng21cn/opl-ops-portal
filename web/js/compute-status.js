import {
  el,
  fmtStorageGib,
  getUserDisplayParts,
  parseOwnerToken,
  parseStorageVolumeDisplay,
} from "./cost-ledger.js";
import { formatDurationSince } from "./format.js";

const MASKED_IP_LABEL = "已隐藏";
const ROOT_VOLUME_LABEL = "系统根盘";
const GENERIC_SERVICE_OWNERS = new Set(["公共推理网关", "公共推理服务"]);

function fmtUptime(seconds) {
  const sec = Number(seconds);
  if (!Number.isFinite(sec) || sec <= 0) return "";
  const days = Math.floor(sec / 86400);
  const hrs = Math.floor((sec % 86400) / 3600);
  return days > 0 ? `${days}天 ${hrs}小时` : `${hrs}小时`;
}

function stripRedundantHostPrefix(rawLabel, ...hostNames) {
  let s = String(rawLabel || "").trim();
  for (const hostName of hostNames) {
    if (!hostName) continue;
    if (s.startsWith(`${hostName}:`)) {
      s = s.slice(hostName.length + 1).trim() || s;
    } else if (s.startsWith(`${hostName} `)) {
      s = s.slice(hostName.length + 1).trim() || s;
    }
  }
  return s;
}

function stateBadgeTone(state) {
  if (state === "operational" || state === "ok") return "badge-ok";
  if (state === "degraded" || state === "warn") return "badge-warn";
  if (state === "outage" || state === "critical") return "badge-bad";
  return "badge-neutral";
}

function stateLabelZh(state) {
  if (state === "operational" || state === "ok") return "运行正常";
  if (state === "degraded" || state === "warn") return "部分告警";
  if (state === "outage" || state === "critical") return "离线异常";
  return "待检测";
}

function stateDotTone(state) {
  if (state === "operational" || state === "ok") return "up";
  if (state === "degraded" || state === "warn") return "warn";
  if (state === "outage" || state === "critical") return "down";
  return "";
}

function computePayloadSig(p) {
  if (!p) return "null";
  if (!p.available || !p.snapshot) {
    return `0|${Boolean(p.available)}|${Boolean(p.is_stale)}|${p.error || ""}`;
  }
  const s = p.snapshot;
  const hosts = Array.isArray(s.pveHosts) ? s.pveHosts : [];
  const vols = Array.isArray(s.storageVolumes) ? s.storageVolumes : [];
  const svcs = Array.isArray(s.foundationServices) ? s.foundationServices : [];
  const users = Array.isArray(s.userResources) ? s.userResources : [];
  const hSig = hosts
    .map(
      (h) =>
        `${h.id || h.nodeId}:${h.ok ? 1 : 0}:${h.cpuPct ?? ""}:${h.memAvailMib ?? ""}:${(h.gpus || [])
          .map((g) => `${g.utilPct ?? ""}/${g.vramUsedMib ?? ""}`)
          .join(",")}`,
    )
    .join(";");
  const vSig = vols.map((v) => `${v.id || v.mount}:${v.usedGib ?? ""}`).join(";");
  const sSig = svcs.map((sv) => `${sv.id}:${sv.state || ""}:${sv.summary || ""}`).join(";");
  return `1|${p.collected_at || ""}|${p.is_stale ? 1 : 0}|${users.length}|${hSig}|${vSig}|${sSig}`;
}

export function createComputeStatusView({ onLocateInfra, canLocateInfra } = {}) {
  const rootEl = document.getElementById("view-compute");
  let cfg = {};
  let enabled = false;
  let payload = null;
  let lastRenderedSig = "";
  let dirtyWhileHidden = false;
  let ageTickTimer = null;

  function computeLiveStaleState() {
    if (!payload || !payload.available) return { isStale: false, ageSec: null };
    const threshold = Number(payload.stale_threshold_sec) || 600;
    if (payload.collected_at) {
      const ts = Date.parse(payload.collected_at);
      if (Number.isFinite(ts)) {
        const liveAgeSec = Math.max(0, (Date.now() - ts) / 1000);
        return { isStale: liveAgeSec > threshold, ageSec: liveAgeSec };
      }
    }
    return {
      isStale: Boolean(payload.is_stale),
      ageSec: typeof payload.age_sec === "number" ? payload.age_sec : null,
    };
  }

  function getSyncBadgeSpec() {
    if (!payload) {
      return { cls: "badge badge-neutral cost-sync-badge", text: "正在读取快照…", dot: "" };
    }
    if (!payload.available) {
      return { cls: "badge badge-warn cost-sync-badge", text: "采集快照暂未就绪", dot: "warn" };
    }
    const { isStale, ageSec } = computeLiveStaleState();
    if (isStale) {
      const mins = typeof ageSec === "number" ? Math.round(ageSec / 60) : "--";
      return { cls: "badge badge-bad cost-sync-badge", text: `快照延迟 ${mins} 分钟`, dot: "down" };
    }
    const ageText = payload.collected_at ? formatDurationSince(payload.collected_at) : "";
    return {
      cls: "badge badge-ok cost-sync-badge",
      text: ageText ? `实时同步 · ${ageText}前` : "实时同步",
      dot: "up",
    };
  }

  function updateSyncBadgeInPlace() {
    const badgeEl = rootEl?.querySelector("[data-compute-sync-badge]");
    if (!badgeEl) return;
    const spec = getSyncBadgeSpec();
    badgeEl.className = spec.cls;
    const children = [];
    if (spec.dot) {
      children.push(el("span", `dot ${spec.dot}`));
    }
    children.push(el("span", "", spec.text));
    badgeEl.replaceChildren(...children);
  }

  function ensureAgeTicker() {
    if (ageTickTimer) return;
    ageTickTimer = setInterval(() => {
      if (!document.hidden && enabled && rootEl && !rootEl.hidden && payload?.available) {
        updateSyncBadgeInPlace();
      }
    }, 15000);
  }

  function configure(computeCfg = {}, isCapEnabled = true, hasViewEntry = false) {
    cfg = computeCfg && typeof computeCfg === "object" ? { ...computeCfg } : {};
    enabled = Boolean(isCapEnabled && hasViewEntry);
    lastRenderedSig = "";
    dirtyWhileHidden = false;
    if (!enabled) {
      if (ageTickTimer) {
        clearInterval(ageTickTimer);
        ageTickTimer = null;
      }
      if (rootEl) rootEl.textContent = "";
      return;
    }
    ensureAgeTicker();
    render();
  }

  function updateData(nextPayload, { force = false } = {}) {
    if (!enabled) return;
    if (nextPayload) payload = nextPayload;
    const nextSig = computePayloadSig(payload);
    if (rootEl && rootEl.hidden) {
      if (nextSig !== lastRenderedSig || force) {
        dirtyWhileHidden = true;
      }
      return;
    }
    if (!force && lastRenderedSig && nextSig === lastRenderedSig) {
      updateSyncBadgeInPlace();
      return;
    }
    render();
  }

  function touchSyncAge() {
    if (!enabled || !rootEl || rootEl.hidden) return;
    updateSyncBadgeInPlace();
  }

  function notifyShown() {
    if (!enabled || !rootEl || rootEl.hidden) return;
    const curSig = computePayloadSig(payload);
    if (dirtyWhileHidden || !lastRenderedSig || curSig !== lastRenderedSig) {
      render();
    } else {
      updateSyncBadgeInPlace();
    }
  }

  function copyToClipboard(btn, text) {
    if (!text) return;
    const orig = btn.textContent;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard
        .writeText(text)
        .then(() => {
          btn.textContent = "已复制 ✓";
          setTimeout(() => {
            btn.textContent = orig;
          }, 1500);
        })
        .catch(() => {});
    }
  }

  function renderHeaderBar() {
    const bar = el("div", "compute-head-card");
    const left = el("div", "compute-head-left");

    const titleRow = el("div", "compute-head-title-row");
    titleRow.appendChild(
      el("h2", "compute-head-title", cfg.title || "实时算力空闲协调、分层存储准入与节点负载"),
    );

    const spec = getSyncBadgeSpec();
    const syncBadge = el("span", spec.cls);
    syncBadge.dataset.computeSyncBadge = "1";
    if (spec.dot) {
      syncBadge.appendChild(el("span", `dot ${spec.dot}`));
    }
    syncBadge.appendChild(el("span", "", spec.text));
    titleRow.appendChild(syncBadge);
    left.appendChild(titleRow);

    left.appendChild(
      el(
        "p",
        "compute-head-sub",
        cfg.subtitle ||
          "单源汇聚集群加速卡槽位归属、低算力占显存协调线索、分层存储池写盘红绿灯与 14 台计算节点实时负载；全员云计算成本台账已独立至资源账单专页。",
      ),
    );
    bar.appendChild(left);

    const actions = el("div", "compute-head-actions");
    const actionDefs = [
      { url: cfg.workbenchUrl, label: cfg.workbenchLabel || "进入计算工作台", primary: true },
      { url: cfg.costLedgerUrl, label: cfg.costLedgerLabel || "资源与成本账单" },
      { url: cfg.slurmDocUrl, label: cfg.slurmDocLabel || "Slurm 投递模板" },
      { url: cfg.llmDocUrl, label: cfg.llmDocLabel || "内网大模型 API" },
      { url: cfg.storageDocUrl, label: cfg.storageDocLabel || "存储目录规范" },
    ];
    for (const act of actionDefs) {
      if (!act.url) continue;
      const a = el("a", `btn btn-sm ${act.primary ? "btn-primary" : ""}`, act.label);
      a.href = act.url;
      if (String(act.url).startsWith("http://") || String(act.url).startsWith("https://")) {
        a.target = "_blank";
        a.rel = "noopener noreferrer";
      }
      actions.appendChild(a);
    }
    if (actions.childNodes.length > 0) {
      bar.appendChild(actions);
    }
    return bar;
  }

  function analyzeCluster(snap) {
    const hosts = Array.isArray(snap.pveHosts) ? snap.pveHosts : [];
    const users = Array.isArray(snap.userResources) ? snap.userResources : [];
    const nodeSlurm = snap.nodeSlurm && typeof snap.nodeSlurm === "object" ? snap.nodeSlurm : {};

    let totalCpuCores = 0;
    let usedCpuCores = 0;
    let totalMemMib = 0;
    let usedMemMib = 0;
    let dispatchCardsTotal = 0;
    let dispatchCardsFree = 0;
    let dispatchCardsHold = 0;
    let dispatchVramUsedMib = 0;
    let dispatchVramTotalMib = 0;
    let serviceCardsTotal = 0;

    const hostRows = hosts.map((h) => {
      const isInferenceService = h.nodeMode === "inference_service";
      const gpus = Array.isArray(h.gpus) ? h.gpus : [];
      const discrete = gpus.filter((g) => g.vendor !== "apple");

      let freeCards = 0;
      let holdCards = 0;
      let serviceCards = 0;
      let freeVramMib = 0;
      let usedVramMib = 0;
      let totalVramMib = 0;
      let utilSum = 0;

      const activeByOwner = new Map();
      const holdByOwner = new Map();

      for (const g of discrete) {
        const util = typeof g.utilPct === "number" ? g.utilPct : 0;
        const vu = typeof g.vramUsedMib === "number" ? g.vramUsedMib : 0;
        const vt = typeof g.vramTotalMib === "number" ? g.vramTotalMib : 0;
        const vpct = vt > 0 ? (vu / vt) * 100 : 0;
        totalVramMib += vt;
        usedVramMib += vu;
        freeVramMib += Math.max(0, vt - vu);
        utilSum += util;

        if (isInferenceService) {
          serviceCards += 1;
          continue;
        }

        const isFree = util < 15 && vpct < 15;
        const isLowUtilHold = !isFree && util <= 5 && (vpct >= 15 || vu >= 2048);
        if (isFree) {
          freeCards += 1;
        } else if (isLowUtilHold) {
          holdCards += 1;
        }

        if (!isFree && Array.isArray(g.owners) && g.owners.length > 0) {
          for (const rawOwner of g.owners) {
            const parsed = parseOwnerToken(rawOwner);
            if (!parsed.userId) continue;
            if (isLowUtilHold) {
              const cur = holdByOwner.get(parsed.userId) || {
                userId: parsed.userId,
                displayName: parsed.displayName,
                label: parsed.label,
                cards: 0,
                gib: 0,
                util,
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
        typeof h.cpuCoresTotal === "number" && h.cpuCoresTotal > 0 ? h.cpuCoresTotal : 0;
      const hostUsedCores =
        hostCores > 0 && typeof h.cpuPct === "number"
          ? (hostCores * Math.min(100, Math.max(0, h.cpuPct))) / 100
          : Math.max(0, Number(h.load1) || 0);
      const freeCores = Math.max(0, Math.round(hostCores - hostUsedCores));
      const freeMemGib = h.memTotalMib > 0 ? Math.max(0, h.memAvailMib / 1024) : 0;
      const totalMemGib = h.memTotalMib > 0 ? h.memTotalMib / 1024 : 0;

      if (h.ok) {
        totalCpuCores += hostCores;
        usedCpuCores += hostUsedCores;
        if (h.memTotalMib > 0) {
          totalMemMib += h.memTotalMib;
          usedMemMib += Math.max(0, h.memTotalMib - h.memAvailMib);
        }
        if (isInferenceService) {
          serviceCardsTotal += serviceCards;
        } else {
          dispatchCardsTotal += discrete.length;
          dispatchCardsFree += freeCards;
          dispatchCardsHold += holdCards;
          dispatchVramUsedMib += usedVramMib;
          dispatchVramTotalMib += totalVramMib;
        }
      }

      const hostKeys = new Set([h.nodeId, h.id, h.hostName, h.collectorHost].filter(Boolean));
      const cpuHeavyUsers = isInferenceService
        ? []
        : users
            .filter((u) => {
              const uk = u.userId || u.user;
              return (
                Array.isArray(u.activeHosts) &&
                u.activeHosts.some((ah) => hostKeys.has(ah)) &&
                !activeByOwner.has(uk) &&
                !holdByOwner.has(uk) &&
                ((u.cpuCoresUsed || 0) >= 1 || (u.memUsedGib || 0) >= 8)
              );
            })
            .slice(0, 3);

      let tierRank = 5;
      let statusTone = "badge-neutral";
      let statusText = "满载活跃运行中";
      if (!h.ok) {
        tierRank = 6;
        statusTone = "badge-bad";
        statusText = "节点离线";
      } else if (isInferenceService) {
        tierRank = 4;
        statusTone = "badge-accent";
        statusText = "当前承载内网推理 · 调 API 免抢卡";
      } else if (discrete.length > 0 && freeCards > 0) {
        tierRank = 1;
        statusTone = "badge-ok";
        statusText = `有空闲卡 · Slurm 可投递 (${freeCards}/${discrete.length})`;
      } else if (discrete.length > 0 && holdCards > 0) {
        tierRank = 2;
        statusTone = "badge-warn";
        statusText = `卡满 · ${holdCards} 卡低算力占显存可协调`;
      } else if (discrete.length === 0 && (freeCores >= 8 || (hostCores > 0 && freeCores / hostCores >= 0.25))) {
        tierRank = 3;
        statusTone = "badge-ok";
        statusText = "CPU 与大内存充裕";
      }

      const nodeKey = h.nodeId || h.id || h.hostName || "";
      const cfgPart =
        cfg.nodePartitions && typeof cfg.nodePartitions === "object" && cfg.nodePartitions[nodeKey]
          ? String(cfg.nodePartitions[nodeKey]).trim()
          : "";
      const rawSlurm = String(nodeSlurm[h.nodeId || h.id] || cfgPart || "").trim();
      const partitionId = cfgPart || (rawSlurm.split(/[\s,·|/]+/)[0] || "");

      return {
        host: h,
        discrete,
        isInferenceService,
        tierRank,
        statusTone,
        statusText,
        freeCards,
        holdCards,
        serviceCards,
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
        slurmText: rawSlurm,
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

    return {
      hosts,
      users,
      hostRows,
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
      dispatchFreeVramGib: Math.max(0, (dispatchVramTotalMib - dispatchVramUsedMib) / 1024),
      dispatchTotalVramGib: dispatchVramTotalMib / 1024,
      vramPoolPct:
        dispatchVramTotalMib > 0 ? Math.round((dispatchVramUsedMib / dispatchVramTotalMib) * 100) : null,
      serviceCardsTotal,
      allCardsTotal: dispatchCardsTotal + serviceCardsTotal,
    };
  }

  function dedupeVolumes(snap) {
    const rawVols =
      Array.isArray(snap.storageVolumes) && snap.storageVolumes.length > 0
        ? snap.storageVolumes
        : (snap.pveHosts || []).flatMap((h) =>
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
      if (isTiered) {
        poolVols.push(v);
      } else if (v.mount !== "/" && v.label !== ROOT_VOLUME_LABEL) {
        scratchVols.push(v);
      }
    }

    const roleRank = (v) => {
      if (v.poolRole === "ai_primary") return 1;
      if (v.poolRole === "bio_active") return 2;
      if (v.poolRole === "cold_archive" || v.readOnly) {
        const d = parseStorageVolumeDisplay(v.label || v.id || "", v.mount || "");
        if (d.shortTitle.startsWith("ZFS #1")) return 4;
        if (d.shortTitle.startsWith("ZFS #2")) return 5;
        if (d.shortTitle.startsWith("RAID6")) return 6;
        return 7;
      }
      return 3;
    };
    poolVols.sort((a, b) => roleRank(a) - roleRank(b) || (b.totalGib || 0) - (a.totalGib || 0));

    const highScratch = scratchVols
      .filter((v) => Number(v.usedPct) >= 85)
      .sort((a, b) => (b.usedPct || 0) - (a.usedPct || 0));

    return { poolVols, scratchVols, highScratch, allDedup: [...dedup.values()] };
  }

  function renderTopMetricRail(stats, volInfo) {
    const rail = el("section", "compute-kpi-rail");
    rail.setAttribute("aria-label", "四大资源总池空闲余量与实时活跃成员");

    // 1. General Accelerator Pool
    const c1 = el("article", "compute-rail-card");
    const h1 = el("div", "compute-rail-head");
    h1.appendChild(el("span", "compute-rail-label", `通用加速卡总池 (${stats.allCardsTotal} 卡)`));
    const aiBadgeTone =
      stats.dispatchCardsFree > 0 ? "badge-ok" : stats.dispatchCardsHold > 0 ? "badge-warn" : "badge-neutral";
    const aiBadgeTxt =
      stats.vramPoolPct !== null
        ? `可投递显存 ${stats.vramPoolPct}%`
        : stats.serviceCardsTotal > 0
          ? "承载推理中"
          : "在线";
    h1.appendChild(el("span", `badge ${aiBadgeTone}`, aiBadgeTxt));
    c1.appendChild(h1);

    const aiHeadline =
      stats.dispatchCardsTotal > 0
        ? `空闲 ${stats.dispatchCardsFree} / ${stats.dispatchCardsTotal} 可投递卡`
        : stats.serviceCardsTotal > 0
          ? `${stats.serviceCardsTotal} 卡承载内网推理`
          : "0 张加速卡";
    c1.appendChild(el("div", "compute-rail-val", aiHeadline));

    const aiSubBits = [];
    if (stats.dispatchTotalVramGib > 0) {
      aiSubBits.push(
        `显存余 ${stats.dispatchFreeVramGib.toFixed(0)} / ${stats.dispatchTotalVramGib.toFixed(0)} GiB`,
      );
    }
    if (stats.dispatchCardsHold > 0) {
      aiSubBits.push(`${stats.dispatchCardsHold} 卡低算力可协调`);
    }
    if (stats.serviceCardsTotal > 0) {
      aiSubBits.push(`另 ${stats.serviceCardsTotal} 卡当前承载推理 API`);
    }
    c1.appendChild(el("div", "compute-rail-sub", aiSubBits.join(" · ") || "统一纳入 Slurm 分区调度"));
    rail.appendChild(c1);

    // 2. General CPU & High-Memory Pool
    const c2 = el("article", "compute-rail-card");
    const h2 = el("div", "compute-rail-head");
    h2.appendChild(el("span", "compute-rail-label", "通用 CPU 与大内存总池"));
    h2.appendChild(
      el(
        "span",
        `badge ${stats.cpuPoolPct !== null && stats.cpuPoolPct >= 88 ? "badge-warn" : "badge-ok"}`,
        stats.cpuPoolPct !== null ? `负载 ${stats.cpuPoolPct}%` : "在线",
      ),
    );
    c2.appendChild(h2);
    c2.appendChild(
      el(
        "div",
        "compute-rail-val",
        stats.totalCpuCores > 0
          ? `余 ~${stats.freeCpuCores} / ${stats.totalCpuCores} 核`
          : `${stats.onlineHostsCount} / ${stats.hosts.length} 台在线`,
      ),
    );
    c2.appendChild(
      el(
        "div",
        "compute-rail-sub",
        stats.totalMemMib > 0
          ? `内存余 ${stats.freeMemGib.toFixed(0)} / ${(stats.totalMemMib / 1024).toFixed(0)} GiB (已用 ${stats.memPoolPct}%) · 在线 ${stats.onlineHostsCount}/${stats.hosts.length} 台`
          : `在线算力节点 ${stats.onlineHostsCount}/${stats.hosts.length} 台`,
      ),
    );
    rail.appendChild(c2);

    // 3. Tiered Shared & Archive Storage
    let usedStorageGib = 0;
    let totalStorageGib = 0;
    let writableFreeGib = 0;
    let writableCount = 0;
    let archiveCount = 0;
    for (const v of volInfo.poolVols) {
      usedStorageGib += Number(v.usedGib) || 0;
      totalStorageGib += Number(v.totalGib) || 0;
      if (v.readOnly || v.poolRole === "cold_archive") {
        archiveCount += 1;
      } else {
        writableCount += 1;
        writableFreeGib += Math.max(0, (Number(v.totalGib) || 0) - (Number(v.usedGib) || 0));
      }
    }
    const storPct = totalStorageGib > 0 ? Math.round((usedStorageGib / totalStorageGib) * 100) : 0;
    const c3 = el("article", "compute-rail-card");
    const h3 = el("div", "compute-rail-head");
    h3.appendChild(el("span", "compute-rail-label", "分层共享与冷归档存储"));
    h3.appendChild(el("span", `badge ${storPct >= 88 ? "badge-warn" : "badge-ok"}`, `总占 ${storPct}%`));
    c3.appendChild(h3);
    c3.appendChild(
      el(
        "div",
        "compute-rail-val",
        writableCount > 0 ? `可写余 ${fmtStorageGib(writableFreeGib)}` : `余 ${fmtStorageGib(totalStorageGib - usedStorageGib)}`,
      ),
    );
    c3.appendChild(
      el(
        "div",
        "compute-rail-sub",
        totalStorageGib > 0
          ? `总池已用 ${fmtStorageGib(usedStorageGib)} / ${fmtStorageGib(totalStorageGib)}${archiveCount > 0 ? `（含 ${archiveCount} 组只读归档池）` : ""}`
          : "分层共享存储与只读归档池",
      ),
    );
    rail.appendChild(c3);

    // 4. Active Members & Link to Standalone Cost Ledger
    const users = stats.users;
    const activeUsers = users.filter(
      (u) => (u.aiCardCount || 0) > 0 || (u.aiVramUsedGib || 0) > 0 || (u.cpuCoresUsed || 0) >= 0.1,
    );
    const topComp = [...users].sort(
      (a, b) => (b.aiVramUsedGib || 0) - (a.aiVramUsedGib || 0) || (b.cpuCoresUsed || 0) - (a.cpuCoresUsed || 0),
    )[0];
    const topStor = [...users]
      .filter((u) => (u.storageUsedGib || 0) > 0)
      .sort((a, b) => (b.storageUsedGib || 0) - (a.storageUsedGib || 0))[0];

    const c4 = el("article", "compute-rail-card");
    const h4 = el("div", "compute-rail-head");
    h4.appendChild(el("span", "compute-rail-label", "活跃成员与实时占用"));
    h4.appendChild(
      el("span", `badge ${users.length > 0 ? "badge-ok" : "badge-neutral"}`, users.length > 0 ? "实名归因" : "待采集"),
    );
    c4.appendChild(h4);
    c4.appendChild(
      el(
        "div",
        "compute-rail-val",
        users.length > 0 ? `${activeUsers.length} 人在跑 · ${users.length} 人在册` : "暂无在册台账",
      ),
    );
    const topCompName = topComp ? getUserDisplayParts(topComp).pairedLabel : "";
    const topStorName = topStor ? getUserDisplayParts(topStor).displayName : "";
    const uSub = [
      topComp && ((topComp.aiVramUsedGib || 0) > 0 || (topComp.cpuCoresUsed || 0) >= 0.1)
        ? `最高算力: ${topCompName}`
        : "",
      topStor ? `最高占盘: ${topStorName} (${fmtStorageGib(topStor.storageUsedGib)})` : "",
    ].filter(Boolean);
    const subWrap = el("div", "compute-rail-sub");
    if (uSub.length > 0) {
      subWrap.appendChild(el("span", "", uSub.join(" · ")));
    } else {
      subWrap.appendChild(el("span", "", "跨节点自动反查容器属主与多池个人目录"));
    }
    if (cfg.costLedgerUrl) {
      subWrap.appendChild(el("span", "", " · "));
      const ledgerLink = el("a", "compute-inline-link", "资源与成本账单 →");
      ledgerLink.href = cfg.costLedgerUrl;
      subWrap.appendChild(ledgerLink);
    }
    c4.appendChild(subWrap);
    rail.appendChild(c4);

    return rail;
  }

  function renderFoundationServicesStrip(services) {
    if (!Array.isArray(services) || services.length === 0) return null;
    const sec = el("section", "compute-card");
    const head = el("div", "compute-sec-head");
    const titleWrap = el("div", "");
    titleWrap.appendChild(el("h3", "section-title", "集群统一调度、身份认证与公共推理底座"));
    titleWrap.appendChild(
      el("p", "compute-sec-sub", "Slurm 作业调度与 QoS 抢占、FreeIPA 双主统一身份、边界代理及内网大模型逻辑入口实时状态"),
    );
    head.appendChild(titleWrap);
    const okCnt = services.filter((s) => s.ok).length;
    head.appendChild(
      el("span", `badge ${okCnt === services.length ? "badge-ok" : "badge-warn"}`, `${okCnt}/${services.length} 在线`),
    );
    sec.appendChild(head);

    const grid = el("div", "compute-services-grid");
    for (const svc of services) {
      const card = el("article", "compute-svc-item");
      const top = el("div", "compute-svc-top");
      const left = el("div", "compute-svc-name-wrap");
      left.appendChild(el("span", `dot ${stateDotTone(svc.state)}`.trim()));
      left.appendChild(el("strong", "compute-svc-name", svc.name || svc.id));
      top.appendChild(left);
      top.appendChild(el("span", `badge ${stateBadgeTone(svc.state)}`, stateLabelZh(svc.state)));
      card.appendChild(top);

      const metrics = svc.metrics && typeof svc.metrics === "object" ? Object.entries(svc.metrics) : [];
      const roleEntry = metrics.find(([k]) => k === "角色" || k === "Role");
      const metaRow = el("div", "compute-svc-meta");
      if (svc.ip) metaRow.appendChild(el("span", "compute-mono-sub", svc.ip));
      if (roleEntry) metaRow.appendChild(el("span", "badge badge-neutral", String(roleEntry[1])));
      card.appendChild(metaRow);

      if (svc.summary) {
        card.appendChild(el("div", "compute-svc-summary", svc.summary));
      }

      const detailPairs = metrics.filter(([k]) => k !== "角色" && k !== "Role").slice(0, 3);
      if (detailPairs.length > 0) {
        const kvList = el("div", "compute-svc-kv");
        for (const [k, v] of detailPairs) {
          const r = el("div", "compute-svc-kv-row");
          r.appendChild(el("span", "compute-svc-k", k));
          r.appendChild(el("strong", "compute-svc-v", String(v)));
          kvList.appendChild(r);
        }
        card.appendChild(kvList);
      }
      grid.appendChild(card);
    }
    sec.appendChild(grid);
    return sec;
  }

  function buildQuickLaunchRow(row) {
    const actions = Array.isArray(cfg.quickLaunch?.actions) ? cfg.quickLaunch.actions : [];
    if (!actions.length || !row.host?.ok || row.isInferenceService || !row.partitionId) return null;
    const isGpuNode = row.discrete.length > 0;
    const nodeId = row.host.nodeId || row.host.id || row.host.hostName || "";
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
      const link = el("a", "compute-inline-btn compute-launch-link", act.label);
      link.href = url;
      link.title = `按分区 ${row.partitionId} 预填参数并打开启动表单`;
      if (url.startsWith("http://") || url.startsWith("https://")) {
        link.target = "_blank";
        link.rel = "noopener noreferrer";
      }
      wrap.appendChild(link);
    }
    return wrap.childNodes.length > 0 ? wrap : null;
  }

  function renderCoordinationBoard(stats) {
    if (stats.hostRows.length === 0) return null;
    const sec = el("section", "compute-card");
    const head = el("div", "compute-sec-head");
    const titleWrap = el("div", "");
    titleWrap.appendChild(el("h3", "section-title", "算力空闲速查与同侪协调看板"));
    titleWrap.appendChild(
      el(
        "p",
        "compute-sec-sub",
        "按当前可投递空闲资源动态置顶排序；自动识别显存已占但算力利用率 ≤ 5% 的挂机卡位以便组内协调，当前承载内网推理的节点在释放后自动归队通用池。",
      ),
    );
    head.appendChild(titleWrap);

    const pills = el("div", "compute-head-pills");
    pills.appendChild(
      el(
        "span",
        `badge ${stats.dispatchCardsFree > 0 ? "badge-ok" : "badge-neutral"}`,
        `立即可投递 ${stats.dispatchCardsFree} 卡`,
      ),
    );
    if (stats.dispatchCardsHold > 0) {
      pills.appendChild(el("span", "badge badge-warn", `低算力占显存 ${stats.dispatchCardsHold} 卡（可协调）`));
    }
    if (stats.serviceCardsTotal > 0) {
      pills.appendChild(el("span", "badge badge-accent", `当前承载推理 ${stats.serviceCardsTotal} 卡`));
    }
    head.appendChild(pills);
    sec.appendChild(head);

    const tableWrap = el("div", "compute-table-scroll");
    const table = el("table", "compute-table");
    const thead = el("thead");
    const hr = el("tr");
    for (const col of [
      "算力节点与 Slurm 分区",
      "当前调度状态",
      "加速卡与显存余量",
      "空闲 CPU 与内存",
      "占用成员归属与协调线索",
    ]) {
      hr.appendChild(el("th", "", col));
    }
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = el("tbody");
    for (const row of stats.hostRows) {
      const h = row.host;
      const nodeId = h.nodeId || h.id || h.hostName;
      const trEl = el("tr", "");

      // Col 1: Node identity + Slurm partition + Rack U locator
      const td1 = el("td", "compute-td-node");
      const nameTop = el("div", "compute-node-top");
      nameTop.appendChild(el("span", `dot ${stateDotTone(h.state)}`.trim()));
      nameTop.appendChild(el("strong", "compute-node-title", h.displayName || nodeId));
      if (h.roleLabel) {
        nameTop.appendChild(
          el("span", `badge ${row.isInferenceService ? "badge-accent" : "badge-neutral"}`, h.roleLabel),
        );
      }
      td1.appendChild(nameTop);

      const subRow = el("div", "compute-node-sub");
      const ipText = h.ip && h.ip !== MASKED_IP_LABEL ? `${nodeId} · ${h.ip}` : nodeId;
      subRow.appendChild(el("span", "compute-mono-sub", ipText));
      if (row.slurmText) {
        subRow.appendChild(el("span", "compute-mini-tag", `Slurm: ${row.slurmText}`));
      }
      if (cfg.showSshCopy && h.sshCommand && h.ip !== MASKED_IP_LABEL && h.ok) {
        const copyBtn = el("button", "compute-inline-btn", h.sshCommand);
        copyBtn.type = "button";
        copyBtn.title = "复制节点命令";
        copyBtn.addEventListener("click", () => copyToClipboard(copyBtn, h.sshCommand));
        subRow.appendChild(copyBtn);
      }
      if (onLocateInfra && canLocateInfra && canLocateInfra(nodeId)) {
        const locBtn = el("button", "compute-inline-btn", "机柜 U 位 →");
        locBtn.type = "button";
        locBtn.title = "在五机柜物理立面图中定位该服务器";
        locBtn.addEventListener("click", () => onLocateInfra(nodeId));
        subRow.appendChild(locBtn);
      }
      td1.appendChild(subRow);
      trEl.appendChild(td1);

      // Col 2: Dispatch availability badge + 1-click partition launch
      const td2 = el("td", "compute-td-metric");
      td2.appendChild(el("span", `badge ${row.statusTone}`, row.statusText));
      const launchRow = buildQuickLaunchRow(row);
      if (launchRow) td2.appendChild(launchRow);
      trEl.appendChild(td2);

      // Col 3: GPUs / PPUs
      const td3 = el("td", "compute-td-metric compute-mono");
      if (row.isInferenceService && row.discrete.length > 0) {
        td3.appendChild(el("strong", "", `承载推理 (${row.discrete.length} 卡)`));
        td3.appendChild(
          el(
            "div",
            "compute-mono-sub",
            `均载 ${row.avgUtil.toFixed(0)}% · 显存 ${(row.usedVramMib / 1024).toFixed(0)}/${(row.totalVramMib / 1024).toFixed(0)} GiB`,
          ),
        );
      } else if (row.discrete.length > 0) {
        td3.appendChild(el("strong", "", `空闲 ${row.freeCards} / ${row.discrete.length} 卡`));
        td3.appendChild(
          el(
            "div",
            "compute-mono-sub",
            `余 ${(row.freeVramMib / 1024).toFixed(1)} / ${(row.totalVramMib / 1024).toFixed(0)} GiB 显存`,
          ),
        );
      } else {
        td3.appendChild(el("span", "compute-muted", "通用 CPU 节点"));
      }
      trEl.appendChild(td3);

      // Col 4: CPU & RAM
      const td4 = el("td", "compute-td-metric compute-mono");
      if (row.hostCores > 0) {
        td4.appendChild(el("strong", "", `余 ~${row.freeCores} / ${row.hostCores} 核`));
        td4.appendChild(
          el("div", "compute-mono-sub", `余 ${row.freeMemGib.toFixed(0)} / ${row.totalMemGib.toFixed(0)} GiB 内存`),
        );
      } else {
        td4.appendChild(el("span", "compute-muted", "--"));
      }
      trEl.appendChild(td4);

      // Col 5: Occupants & Coordination Chips
      const td5 = el("td", "compute-td-owners");
      const chips = el("div", "compute-chip-wrap");
      if (row.isInferenceService) {
        chips.appendChild(
          el("span", "badge badge-accent", h.serviceSummary || "当前承载内网大模型推理 API"),
        );
        if (cfg.llmDocUrl) {
          const apiLink = el("a", "compute-inline-link", "API 调用说明 →");
          apiLink.href = cfg.llmDocUrl;
          chips.appendChild(apiLink);
        }
      }
      for (const [_uid, info] of row.holdByOwner.entries()) {
        const holdChip = el(
          "span",
          "badge badge-warn",
          `${info.label} · 占${info.cards}卡 ${info.gib.toFixed(1)}G (算力${info.util.toFixed(0)}%·可协调)`,
        );
        holdChip.title = "显存占用 ≥ 15% 但算力利用率 ≤ 5%，可联系该成员确认是否释放卡位";
        chips.appendChild(holdChip);
      }
      for (const [_uid, info] of row.activeByOwner.entries()) {
        chips.appendChild(
          el(
            "span",
            "badge badge-neutral",
            `${info.label} · ${info.cards}卡 ${info.gib.toFixed(1)}G (算力${info.maxUtil.toFixed(0)}%)`,
          ),
        );
      }
      for (const u of row.cpuHeavyUsers) {
        const uparts = getUserDisplayParts(u);
        const cmdSuffix = u.topCommand ? ` (${u.topCommand})` : "";
        chips.appendChild(
          el(
            "span",
            "badge badge-neutral",
            `${uparts.pairedLabel} · ${(u.cpuCoresUsed || 0).toFixed(1)}核/${(u.memUsedGib || 0).toFixed(0)}G${cmdSuffix}`,
          ),
        );
      }
      if (chips.childNodes.length > 0) {
        td5.appendChild(chips);
      } else {
        td5.appendChild(el("span", "compute-muted", h.ok ? "当前无重度占用进程" : "心跳超时"));
      }
      trEl.appendChild(td5);

      tbody.appendChild(trEl);
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    sec.appendChild(tableWrap);
    return sec;
  }

  function renderStorageGuidanceSection(volInfo) {
    if (volInfo.poolVols.length === 0 && volInfo.highScratch.length === 0) return null;
    const sec = el("section", "compute-card");
    const head = el("div", "compute-sec-head");
    const titleWrap = el("div", "");
    titleWrap.appendChild(el("h3", "section-title", "分层存储池写盘准入指引与暂存盘水位"));
    titleWrap.appendChild(
      el("p", "compute-sec-sub", "统一按「架构代号 #序号 业务分区」标准标识各分层存储池可写余量与挂载路径，并对高水位本地盘提前预警"),
    );
    head.appendChild(titleWrap);

    const writablePools = volInfo.poolVols.filter((v) => !v.readOnly && v.poolRole !== "cold_archive");
    const writableFreeGib = writablePools.reduce(
      (acc, v) => acc + Math.max(0, (Number(v.totalGib) || 0) - (Number(v.usedGib) || 0)),
      0,
    );
    if (writableFreeGib > 0) {
      head.appendChild(el("span", "badge badge-ok", `共享池可写余量 ${fmtStorageGib(writableFreeGib)}`));
    }
    sec.appendChild(head);

    if (volInfo.poolVols.length > 0) {
      const grid = el("div", "compute-storage-grid");
      for (const v of volInfo.poolVols) {
        const usedGib = Number(v.usedGib) || 0;
        const totalGib = Number(v.totalGib) || 0;
        const usedPct = Number(v.usedPct) || 0;
        const freeGib = Math.max(0, totalGib - usedGib);
        const isReadOnly = Boolean(v.readOnly || v.poolRole === "cold_archive");
        const isHighActive = !isReadOnly && (v.poolRole === "bio_active" || usedPct >= 85);

        const disp = parseStorageVolumeDisplay(v.label || v.id || "", v.mount || "");
        const displayMount = disp.mountPath || v.mount || "";

        const card = el(
          "article",
          [
            "compute-pool-card",
            v.poolRole === "ai_primary" ? "is-primary" : "",
            isHighActive ? "is-restricted" : "",
          ]
            .filter(Boolean)
            .join(" "),
        );

        const pHead = el("div", "compute-pool-head");
        const pLeft = el("div", "compute-pool-title-wrap");
        pLeft.appendChild(el("strong", "compute-pool-title", disp.fullLabel));
        const pMountRow = el("div", "compute-pool-mount");
        if (displayMount) pMountRow.appendChild(el("span", "compute-mono-sub", displayMount));
        if (disp.onlineTag) pMountRow.appendChild(el("span", "badge badge-neutral", disp.onlineTag));
        if (disp.healthTag) pMountRow.appendChild(el("span", "badge badge-warn", disp.healthTag));
        pLeft.appendChild(pMountRow);
        pHead.appendChild(pLeft);

        const roleBadge =
          v.poolRole === "ai_primary"
            ? ["badge-ok", "主力池 · 推荐写入"]
            : isReadOnly
              ? ["badge-neutral", "只读冷归档"]
              : isHighActive
                ? ["badge-warn", "活跃池 · 高水位限写"]
                : ["badge-ok", "共享读写池"];
        pHead.appendChild(el("span", `badge ${roleBadge[0]}`, roleBadge[1]));
        card.appendChild(pHead);

        card.appendChild(
          el("div", "compute-pool-free", `${isReadOnly ? "归档余量" : "可写余量"} ${fmtStorageGib(freeGib)}`),
        );

        const meterMeta = el("div", "compute-meter-meta");
        meterMeta.appendChild(el("span", "", `已用 ${fmtStorageGib(usedGib)} / ${fmtStorageGib(totalGib)}`));
        meterMeta.appendChild(el("strong", "", `${usedPct.toFixed(1)}%`));
        card.appendChild(meterMeta);

        const bar = el("div", "cap-bar");
        const isDanger = (!isReadOnly && usedPct >= 92) || usedPct >= 96;
        const isWarn = (!isReadOnly && usedPct >= 85) || Boolean(disp.healthTag);
        const fill = el("div", `cap-fill ${isDanger ? "is-danger" : isWarn ? "is-warn" : ""}`.trim());
        fill.style.width = `${Math.max(0, Math.min(100, usedPct)).toFixed(1)}%`;
        bar.appendChild(fill);
        card.appendChild(bar);

        const defaultGuidance = isReadOnly
          ? "全网双层只读挂载归档卷，结题数据请投递至归档入口统一封存入库。"
          : isHighActive
            ? "水位较高，仅限在研活跃中间结果，大体积新数据集与模型权重请写入主力池。"
            : "多节点高速共享主力池，适合存放主力科研代码、活跃队列与训练权重。";
        card.appendChild(el("p", "compute-pool-guidance", v.guidance || defaultGuidance));
        grid.appendChild(card);
      }
      sec.appendChild(grid);
    }

    if (volInfo.highScratch.length > 0) {
      const strip = el("div", "compute-scratch-strip");
      strip.setAttribute("role", "status");
      strip.appendChild(el("span", "badge badge-warn", `本地盘高水位预警 (${volInfo.highScratch.length})`));
      for (const v of volInfo.highScratch) {
        const freeGib = Math.max(0, (Number(v.totalGib) || 0) - (Number(v.usedGib) || 0));
        const inner = stripRedundantHostPrefix(v.label, v.hostName);
        const rawTag = v.hostName && inner.startsWith("/") ? `${v.hostName}:${inner}` : v.hostName ? `${v.hostName}:${v.mount || inner}` : inner;
        const disp = parseStorageVolumeDisplay(rawTag, v.mount || "");
        strip.appendChild(
          el(
            "span",
            "badge badge-neutral",
            `${disp.fullLabel} · ${Number(v.usedPct).toFixed(0)}% (余 ${fmtStorageGib(freeGib)})`,
          ),
        );
      }
      strip.appendChild(
        el("span", "compute-muted", "请及时将冷权重与历史中间目录迁入主存储池或申请冷归档，避免满盘中断作业。"),
      );
      sec.appendChild(strip);
    }
    return sec;
  }

  function renderHostCard(row) {
    const h = row.host;
    const nodeId = h.nodeId || h.id || h.hostName;
    const card = el("article", "compute-host-card");

    const head = el("div", "compute-host-head");
    const left = el("div", "compute-host-title-block");
    const titleLine = el("div", "compute-node-top");
    titleLine.appendChild(el("span", `dot ${stateDotTone(h.state)}`.trim()));
    titleLine.appendChild(el("strong", "compute-node-title", h.displayName || nodeId));
    if (h.roleLabel) {
      titleLine.appendChild(
        el("span", `badge ${row.isInferenceService ? "badge-accent" : "badge-neutral"}`, h.roleLabel),
      );
    }
    left.appendChild(titleLine);

    const subBits = [nodeId, h.ip && h.ip !== MASKED_IP_LABEL ? h.ip : "", row.slurmText ? `Slurm ${row.slurmText}` : ""].filter(Boolean);
    const subRow = el("div", "compute-node-sub");
    subRow.appendChild(el("span", "compute-mono-sub", subBits.join(" · ")));
    if (onLocateInfra && canLocateInfra && canLocateInfra(nodeId)) {
      const locBtn = el("button", "compute-inline-btn", "机柜 U 位 →");
      locBtn.type = "button";
      locBtn.addEventListener("click", () => onLocateInfra(nodeId));
      subRow.appendChild(locBtn);
    }
    left.appendChild(subRow);
    const cardLaunchRow = buildQuickLaunchRow(row);
    if (cardLaunchRow) left.appendChild(cardLaunchRow);
    head.appendChild(left);
    head.appendChild(el("span", `badge ${stateBadgeTone(h.state)}`, stateLabelZh(h.state)));
    card.appendChild(head);

    const uptimeStr = fmtUptime(h.uptimeSec);
    const statPills = [
      row.hostCores > 0 ? `${row.hostCores} 核` : "",
      typeof h.cpuPct === "number" ? `CPU ${h.cpuPct.toFixed(1)}%` : "",
      typeof h.load1 === "number" ? `1m 负载 ${h.load1.toFixed(2)}` : "",
      typeof h.tempC === "number" ? `${h.tempC.toFixed(0)}°C` : "",
      uptimeStr ? `运行 ${uptimeStr}` : "",
    ].filter(Boolean);
    if (statPills.length > 0) {
      const stRow = el("div", "compute-host-stats");
      for (const s of statPills) {
        stRow.appendChild(el("span", "", s));
      }
      card.appendChild(stRow);
    }

    if (row.discrete.length > 0) {
      const gpuBlock = el("div", "compute-gpu-block");
      const gHead = el("div", "compute-gpu-head");
      const firstModel = row.discrete[0]?.name || "GPU";
      gHead.appendChild(
        el(
          "span",
          "compute-mono-sub",
          `${row.discrete.length}× ${firstModel} · 显存 ${(row.usedVramMib / 1024).toFixed(0)}/${(row.totalVramMib / 1024).toFixed(0)} GiB`,
        ),
      );
      if (row.isInferenceService) {
        gHead.appendChild(el("span", "badge badge-accent", `承载推理 · 均载 ${row.avgUtil.toFixed(0)}%`));
      } else if (row.freeCards > 0) {
        gHead.appendChild(el("span", "badge badge-ok", `空闲 ${row.freeCards}/${row.discrete.length} 卡`));
      } else if (row.holdCards > 0) {
        gHead.appendChild(el("span", "badge badge-warn", `${row.holdCards} 卡可协调`));
      } else {
        gHead.appendChild(el("span", "badge badge-neutral", "全部在跑"));
      }
      gpuBlock.appendChild(gHead);

      const slotGrid = el("div", "compute-slot-grid");
      for (const g of row.discrete) {
        const hasVram = typeof g.vramTotalMib === "number" && g.vramTotalMib > 0 && typeof g.vramUsedMib === "number";
        const vramPct = hasVram ? Math.min(100, Math.round((g.vramUsedMib / g.vramTotalMib) * 100)) : 0;
        const util = typeof g.utilPct === "number" ? Math.max(0, Math.min(100, g.utilPct)) : 0;
        const barPct = Math.max(util, vramPct);
        const isIdle = !row.isInferenceService && util < 15 && vramPct < 15;
        const isHold =
          !row.isInferenceService && !isIdle && util <= 5 && (vramPct >= 15 || (g.vramUsedMib || 0) >= 2048);
        const isBusy = !row.isInferenceService && (util >= 75 || vramPct >= 85);

        const prefix = g.vendor === "ppu" ? `PPU #${g.index}` : g.vendor === "ascend" ? `NPU #${g.index}` : `GPU #${g.index}`;
        const rawFirst = Array.isArray(g.owners) && g.owners.length > 0 ? String(g.owners[0]).trim() : "";
        const ownerParsed = rawFirst ? parseOwnerToken(rawFirst) : null;

        let tagTxt = "运行中";
        if (row.isInferenceService) {
          tagTxt = rawFirst && !GENERIC_SERVICE_OWNERS.has(rawFirst) ? rawFirst : "承载推理";
        } else if (isIdle) {
          tagTxt = "空闲可用";
        } else if (isHold) {
          tagTxt = ownerParsed?.displayName ? `${ownerParsed.displayName} · 可协调` : "低算力可协调";
        } else if (ownerParsed?.displayName) {
          tagTxt = ownerParsed.displayName;
        } else if (isBusy) {
          tagTxt = "满载训练";
        }

        const tile = el(
          "div",
          [
            "compute-slot-tile",
            row.isInferenceService ? "is-service" : isIdle ? "is-free" : isHold ? "is-hold" : "",
          ]
            .filter(Boolean)
            .join(" "),
        );

        const metricBits = [
          typeof g.utilPct === "number" ? `算力 ${g.utilPct.toFixed(0)}%` : "",
          hasVram ? `${(g.vramUsedMib / 1024).toFixed(1)}/${(g.vramTotalMib / 1024).toFixed(0)}G` : "",
          typeof g.tempC === "number" ? `${g.tempC.toFixed(0)}°C` : "",
        ].filter(Boolean);

        const ownersFull = Array.isArray(g.owners)
          ? g.owners.map((ow) => parseOwnerToken(ow).label).filter(Boolean)
          : [];
        tile.title = [
          `${prefix} · ${g.name || "Accelerator"}`,
          metricBits.join(" · "),
          !row.isInferenceService && ownersFull.length > 0
            ? `占用: ${ownersFull.join(", ")}`
            : tagTxt,
        ].join(" | ");

        const sTop = el("div", "compute-slot-top");
        sTop.appendChild(el("span", "compute-slot-id", prefix));
        sTop.appendChild(el("span", "compute-slot-owner", tagTxt));
        tile.appendChild(sTop);

        tile.appendChild(el("div", "compute-slot-metrics", metricBits.join(" · ")));
        const sBar = el("div", "cap-bar");
        const sFill = el("div", `cap-fill ${isHold || isBusy ? "is-warn" : ""}`.trim());
        sFill.style.width = `${barPct}%`;
        sBar.appendChild(sFill);
        tile.appendChild(sBar);

        slotGrid.appendChild(tile);
      }
      gpuBlock.appendChild(slotGrid);
      card.appendChild(gpuBlock);
    }

    // System meters (CPU, RAM, Root Disk, Extra Local Scratch)
    const sysGrid = el("div", "compute-sys-meters");
    const addMeter = (label, rightTxt, pct, warnThreshold = 88) => {
      const m = el("div", "compute-meter-item");
      const meta = el("div", "compute-meter-meta");
      meta.appendChild(el("span", "", label));
      meta.appendChild(el("span", "compute-mono", rightTxt));
      m.appendChild(meta);
      const b = el("div", "cap-bar");
      const f = el("div", `cap-fill ${pct >= 94 ? "is-danger" : pct >= warnThreshold ? "is-warn" : ""}`.trim());
      f.style.width = `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`;
      b.appendChild(f);
      m.appendChild(b);
      sysGrid.appendChild(m);
    };

    if (typeof h.cpuPct === "number") {
      addMeter(
        "CPU 负载",
        row.hostCores > 0 ? `${(h.load1 || 0).toFixed(1)} / ${row.hostCores}核 (${h.cpuPct.toFixed(0)}%)` : `${h.cpuPct.toFixed(1)}%`,
        h.cpuPct,
      );
    }
    if (h.memTotalMib > 0) {
      const usedMib = Math.max(0, h.memTotalMib - (h.memAvailMib || 0));
      const mPct = Math.round((usedMib / h.memTotalMib) * 100);
      addMeter("内存占用", `${(usedMib / 1024).toFixed(0)} / ${(h.memTotalMib / 1024).toFixed(0)} GiB (${mPct}%)`, mPct);
    }
    if (typeof h.diskUsedPct === "number") {
      addMeter("根分区", `${h.diskUsedPct.toFixed(1)}%`, h.diskUsedPct, 85);
    }
    for (const v of h.storageVolumes || []) {
      if (v.mount === "/" || v.label === ROOT_VOLUME_LABEL) continue;
      const cleanName = stripRedundantHostPrefix(v.label, h.hostName, nodeId, h.id);
      const mountLabel = v.mount && String(v.mount).startsWith("/") ? String(v.mount) : cleanName;
      const vPct = Number(v.usedPct) || 0;
      addMeter(
        `本地盘 ${mountLabel}`,
        `${fmtStorageGib(v.usedGib)} / ${fmtStorageGib(v.totalGib)} (${vPct.toFixed(0)}%)`,
        vPct,
        85,
      );
    }
    card.appendChild(sysGrid);
    return card;
  }

  function renderHostVitalsSection(stats) {
    if (stats.hostRows.length === 0) return null;
    const sec = el("section", "compute-card");
    const head = el("div", "compute-sec-head");
    const titleWrap = el("div", "");
    titleWrap.appendChild(el("h3", "section-title", "单机加速卡槽位与宿主机负载明细"));
    titleWrap.appendChild(
      el("p", "compute-sec-sub", "按通用加速卡节点与通用大内存 CPU 节点分组平铺，悬停任意卡槽可查看完整显存归属与实时温度"),
    );
    head.appendChild(titleWrap);
    head.appendChild(
      el(
        "span",
        `badge ${stats.onlineHostsCount === stats.hosts.length ? "badge-ok" : "badge-warn"}`,
        `${stats.onlineHostsCount}/${stats.hosts.length} 台正常`,
      ),
    );
    sec.appendChild(head);

    const byOriginalOrder = [...stats.hostRows].sort((a, b) =>
      String(a.host.nodeId || a.host.id || "").localeCompare(String(b.host.nodeId || b.host.id || ""), "en", {
        numeric: true,
      }),
    );
    const accelRows = byOriginalOrder.filter((r) => r.discrete.length > 0);
    const cpuRows = byOriginalOrder.filter((r) => r.discrete.length === 0);

    if (accelRows.length > 0) {
      const tier = el("div", "compute-host-tier");
      tier.appendChild(
        el("h4", "compute-tier-title", `通用 GPU / PPU 加速节点（${accelRows.length} 台 · ${stats.allCardsTotal} 卡）`),
      );
      const grid = el("div", "compute-accel-hosts-grid");
      for (const r of accelRows) grid.appendChild(renderHostCard(r));
      tier.appendChild(grid);
      sec.appendChild(tier);
    }

    if (cpuRows.length > 0) {
      const tier = el("div", "compute-host-tier");
      tier.appendChild(el("h4", "compute-tier-title", `通用与大内存 CPU 节点（${cpuRows.length} 台）`));
      const grid = el("div", "compute-cpu-hosts-grid");
      for (const r of cpuRows) grid.appendChild(renderHostCard(r));
      tier.appendChild(grid);
      sec.appendChild(tier);
    }

    return sec;
  }

  function render() {
    if (!rootEl || !enabled) return;
    const prevScrollLefts = Array.from(rootEl.querySelectorAll(".compute-table-scroll")).map(
      (n) => n.scrollLeft,
    );

    const container = el("div", "container compute-container");
    container.appendChild(renderHeaderBar());

    if (!payload || !payload.available || !payload.snapshot) {
      const emptyCard = el("section", "compute-card");
      emptyCard.appendChild(
        el(
          "div",
          "alert-empty",
          payload && payload.error
            ? `正在等待控制面采集器快照同步（${payload.error}）`
            : "正在加载算力协调与分层存储准入快照…",
        ),
      );
      container.appendChild(emptyCard);
      rootEl.replaceChildren(container);
      lastRenderedSig = computePayloadSig(payload);
      dirtyWhileHidden = false;
      return;
    }

    const snap = payload.snapshot;
    const stats = analyzeCluster(snap);
    const volInfo = dedupeVolumes(snap);

    container.appendChild(renderTopMetricRail(stats, volInfo));

    const coordEl = renderCoordinationBoard(stats);
    if (coordEl) container.appendChild(coordEl);

    const storEl = renderStorageGuidanceSection(volInfo);
    if (storEl) container.appendChild(storEl);

    const svcEl = renderFoundationServicesStrip(snap.foundationServices);
    if (svcEl) container.appendChild(svcEl);

    const vitalsEl = renderHostVitalsSection(stats);
    if (vitalsEl) container.appendChild(vitalsEl);

    rootEl.replaceChildren(container);
    const nextScrollEls = rootEl.querySelectorAll(".compute-table-scroll");
    nextScrollEls.forEach((n, idx) => {
      if (prevScrollLefts[idx] > 0) {
        n.scrollLeft = prevScrollLefts[idx];
      }
    });
    lastRenderedSig = computePayloadSig(payload);
    dirtyWhileHidden = false;
  }

  return {
    configure,
    updateData,
    touchSyncAge,
    notifyShown,
    isEnabled: () => enabled,
  };
}
