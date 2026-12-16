import { formatDurationSince } from "./format.js";

const MASKED_IP_LABEL = "已隐藏";
const ROOT_VOLUME_LABEL = "系统根盘";
const GENERIC_SERVICE_OWNERS = new Set(["公共推理网关", "公共推理服务"]);
const COST_WINDOW_LABELS = {
  "7d": "近 7 天",
  month: "本月",
  "30d": "近 30 天",
  all: "累计",
};
const SORT_COL_LABELS = {
  user: "成员姓名",
  cost: "云计算成本",
  ai: "加速卡与显存",
  cpu: "CPU 与内存",
  storage: "存储占盘",
};
const zhCollator = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function fmtStorageGib(gib) {
  const num = Number(gib);
  if (!Number.isFinite(num) || num < 0) return "--";
  if (num >= 1024) return `${(num / 1024).toFixed(2)} TiB`;
  if (num >= 100) return `${num.toFixed(0)} GiB`;
  return `${num.toFixed(1)} GiB`;
}

function fmtYuan(val, symbol = "¥") {
  const num = Number(val);
  if (!Number.isFinite(num)) return "--";
  if (num >= 1000) return `${symbol}${Math.round(num).toLocaleString("en-US")}`;
  if (num >= 100) return `${symbol}${num.toFixed(0)}`;
  if (num > 0 && num < 0.01) return `${symbol}0.01`;
  return `${symbol}${num.toFixed(2)}`;
}

function fmtWindowLabel(winKey) {
  return COST_WINDOW_LABELS[winKey] || "近 7 天";
}

function fmtUptime(seconds) {
  const sec = Number(seconds);
  if (!Number.isFinite(sec) || sec <= 0) return "";
  const days = Math.floor(sec / 86400);
  const hrs = Math.floor((sec % 86400) / 3600);
  return days > 0 ? `${days}天 ${hrs}小时` : `${hrs}小时`;
}

function parseOwnerToken(raw) {
  const s = String(raw || "").trim();
  const m = /^([^\s(]+)(?:\s*\(([\d.]+)G\))?/.exec(s);
  const rawToken = m ? m[1] : s;
  const gib = m && m[2] ? Number(m[2]) || 0 : 0;
  const dotIdx = rawToken.indexOf("·");
  if (dotIdx > 0) {
    const displayName = rawToken.slice(0, dotIdx).trim();
    const userId = rawToken.slice(dotIdx + 1).trim();
    return {
      user: userId || rawToken,
      userId: userId || rawToken,
      displayName: displayName || userId || rawToken,
      label: displayName && userId && displayName !== userId ? `${displayName} (${userId})` : rawToken,
      gib,
    };
  }
  return { user: rawToken, userId: rawToken, displayName: rawToken, label: rawToken, gib };
}

function getUserDisplayParts(u) {
  const userId = String(u?.userId || u?.user || "").trim();
  const rawDisplay = String(u?.displayName || "").trim();
  const rawUser = String(u?.user || userId).trim();
  const displayName = rawDisplay || rawUser.replace(/\s*\(PI\)|\s*\[休眠待归档\]/g, "").trim() || userId;
  const isDormant = Boolean(u?.isDormant || rawUser.includes("休眠"));
  const roleTag = String(u?.roleTag || (rawUser.includes("(PI)") ? "PI" : isDormant ? "休眠待归档" : "")).trim();
  const pairedLabel = displayName && userId && displayName !== userId ? `${displayName} (${userId})` : displayName || userId;
  return { userId, displayName, roleTag, isDormant, pairedLabel };
}

function stripRedundantHostPrefix(rawLabel, hostName) {
  const s = String(rawLabel || "").trim();
  if (!hostName) return s;
  if (s.startsWith(`${hostName}:`)) return s.slice(hostName.length + 1).trim() || s;
  if (s.startsWith(`${hostName} `)) return s.slice(hostName.length + 1).trim() || s;
  return s;
}

function compactVolumeLabel(rawLabel) {
  const s = String(rawLabel || "").trim();
  const parenIdx = s.indexOf("(");
  return (parenIdx > 0 ? s.slice(0, parenIdx).trim() : s) || "存储卷";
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

export function createComputeStatusView({ onLocateInfra, canLocateInfra } = {}) {
  const rootEl = document.getElementById("view-compute");
  let cfg = {};
  let enabled = false;
  let payload = null;
  let costWindow = "7d"; // "7d" | "month" | "30d" | "all"
  let userSortBy = "cost"; // "cost" | "user" | "ai" | "cpu" | "storage"
  let userSortDir = "desc"; // "desc" | "asc"
  let sortAnnouncement = "";
  let pendingSortFocusCol = "";
  let userFilter = "all"; // "all" | "active" | "dormant"
  let userSearch = "";
  let showAllUsers = false;

  function configure(computeCfg = {}, isCapEnabled = true, hasViewEntry = false) {
    cfg = computeCfg && typeof computeCfg === "object" ? { ...computeCfg } : {};
    enabled = Boolean(isCapEnabled && hasViewEntry);
    if (!enabled) {
      if (rootEl) rootEl.textContent = "";
      return;
    }
    render();
  }

  function updateData(nextPayload) {
    if (!enabled) return;
    if (nextPayload) payload = nextPayload;
    if (rootEl && !rootEl.hidden) {
      render();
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
      el("h2", "compute-head-title", cfg.title || "算力空闲协调、分层存储准入与成员资源台账"),
    );

    if (!payload) {
      titleRow.appendChild(el("span", "badge badge-neutral", "正在读取快照…"));
    } else if (!payload.available) {
      titleRow.appendChild(el("span", "badge badge-warn", "采集快照暂未就绪"));
    } else if (payload.is_stale) {
      const mins = typeof payload.age_sec === "number" ? Math.round(payload.age_sec / 60) : "--";
      titleRow.appendChild(el("span", "badge badge-bad", `快照延迟 ${mins} 分钟`));
    } else {
      const ageText = payload.collected_at ? formatDurationSince(payload.collected_at) : "";
      titleRow.appendChild(
        el("span", "badge badge-ok", ageText ? `实时同步 · ${ageText}前` : "实时同步"),
      );
    }
    left.appendChild(titleRow);

    left.appendChild(
      el(
        "p",
        "compute-head-sub",
        cfg.subtitle ||
          "单源汇聚集群加速卡槽位归属、低算力占显存协调线索、三大存储池写盘红绿灯与成员分卷存储账单；所有通用算力统一经计算工作台或 Slurm 申请。",
      ),
    );
    bar.appendChild(left);

    const actions = el("div", "compute-head-actions");
    const actionDefs = [
      { url: cfg.workbenchUrl, label: cfg.workbenchLabel || "进入计算工作台", primary: true },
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
        slurmText: nodeSlurm[h.nodeId || h.id] || "",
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
      if (v.poolRole === "cold_archive" || v.readOnly) return 4;
      return 3;
    };
    poolVols.sort((a, b) => roleRank(a) - roleRank(b) || (b.totalGib || 0) - (a.totalGib || 0));

    const highScratch = scratchVols
      .filter((v) => Number(v.usedPct) >= 85)
      .sort((a, b) => (b.usedPct || 0) - (a.usedPct || 0));

    return { poolVols, scratchVols, highScratch, allDedup: [...dedup.values()] };
  }

  function renderTopMetricRail(stats, volInfo, cloudCost) {
    const rail = el("section", "compute-kpi-rail");
    rail.setAttribute("aria-label", "四大资源总池空闲余量与活跃成员");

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

    // 4. Active Members & Cloud Cost Summary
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
    const ccWin = cloudCost?.windows?.[costWindow] || cloudCost?.windows?.[cloudCost?.defaultWindow || "7d"];
    const ccSum = ccWin?.summary || null;
    const sym = cloudCost?.currencySymbol || "¥";

    if (ccSum) {
      h4.appendChild(el("span", "compute-rail-label", "全员云计算成本"));
      h4.appendChild(el("span", "badge badge-accent", `${fmtWindowLabel(costWindow)}总计`));
      c4.appendChild(h4);
      c4.appendChild(el("div", "compute-rail-val", fmtYuan(ccSum.personalTotalYuan || 0, sym)));
      const compCost = (Number(ccSum.cpuYuan) || 0) + (Number(ccSum.gpuYuan) || 0);
      c4.appendChild(
        el(
          "div",
          "compute-rail-sub",
          `算力 ${fmtYuan(compCost, sym)} · 存储 ${fmtYuan(ccSum.storageYuan || 0, sym)} · 占盘 ${fmtYuan(ccSum.storageMonthlyYuan || 0, sym)}/月 · ${activeUsers.length} 人在跑`,
        ),
      );
    } else {
      h4.appendChild(el("span", "compute-rail-label", "活跃成员与三维归因"));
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
      const topCompName = topComp ? getUserDisplayParts(topComp).displayName : "";
      const topStorName = topStor ? getUserDisplayParts(topStor).displayName : "";
      const uSub = [
        topComp && ((topComp.aiVramUsedGib || 0) > 0 || (topComp.cpuCoresUsed || 0) >= 0.1)
          ? `最高算力: ${topCompName}`
          : "",
        topStor ? `最高占盘: ${topStorName} (${fmtStorageGib(topStor.storageUsedGib)})` : "",
      ].filter(Boolean);
      c4.appendChild(
        el("div", "compute-rail-sub", uSub.join(" · ") || "跨节点自动反查容器属主与多池个人目录"),
      );
    }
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

      // Col 2: Dispatch availability badge
      const td2 = el("td", "compute-td-metric");
      td2.appendChild(el("span", `badge ${row.statusTone}`, row.statusText));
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
      el("p", "compute-sec-sub", "直观标识各共享存储池当前可写余量与数据落位红绿灯，并对高水位本地暂存盘提前预警"),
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

        const rawLabel = String(v.label || v.id || "");
        const bracketMatch = /^(.*?)\s*\[([^\]]+)\]\s*$/.exec(rawLabel);
        const cleanTitle = bracketMatch ? bracketMatch[1].trim() : rawLabel;
        const healthTag = bracketMatch ? bracketMatch[2].trim() : "";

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
        pLeft.appendChild(el("strong", "compute-pool-title", cleanTitle));
        const pMountRow = el("div", "compute-pool-mount");
        if (v.mount) pMountRow.appendChild(el("span", "compute-mono-sub", v.mount));
        if (healthTag) pMountRow.appendChild(el("span", "badge badge-warn", healthTag));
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
        const isWarn = (!isReadOnly && usedPct >= 85) || Boolean(healthTag);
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
        const tag = v.hostName ? `${v.hostName}:${inner}` : inner;
        strip.appendChild(
          el("span", "badge badge-neutral", `${tag} · ${Number(v.usedPct).toFixed(0)}% (余 ${fmtStorageGib(freeGib)})`),
        );
      }
      strip.appendChild(
        el("span", "compute-muted", "请及时将冷权重与历史中间目录迁入主存储池或申请冷归档，避免满盘中断作业。"),
      );
      sec.appendChild(strip);
    }
    return sec;
  }

  function renderUserLedgerSection(users, cloudCost) {
    const sec = el("section", "compute-card");
    const head = el("div", "compute-sec-head");
    const titleWrap = el("div", "");
    const titleEl = el("h3", "section-title", "全员资源占用与云计算成本台账");
    titleEl.id = "compute-ledger-heading";
    titleWrap.appendChild(titleEl);
    titleWrap.appendChild(
      el(
        "p",
        "compute-sec-sub",
        "面向全组公开透明：按统一云计算按量单价折算每位成员的 CPU、加速卡（GPU/PPU）与分层存储（容量 × 时长）成本，姓名与账号绑定展示。",
      ),
    );
    head.appendChild(titleWrap);

    if (!Array.isArray(users) || users.length === 0) {
      sec.appendChild(head);
      sec.appendChild(el("div", "alert-empty", "当前快照暂无成员级算力与存储归因明细"));
      return sec;
    }

    const windowsObj = cloudCost?.windows || null;
    const hasCost = Boolean(windowsObj && (windowsObj[costWindow] || windowsObj[cloudCost?.defaultWindow || "7d"]));
    const activeWinKey = hasCost
      ? windowsObj[costWindow]
        ? costWindow
        : cloudCost?.defaultWindow || "7d"
      : "7d";
    const activeWin = hasCost ? windowsObj[activeWinKey] : null;
    const sym = cloudCost?.currencySymbol || "¥";

    const getBilling = (u) => {
      if (!hasCost) return null;
      const fromEntry = u?.billing?.[activeWinKey];
      if (fromEntry && typeof fromEntry === "object") return fromEntry;
      const uid = u?.userId || u?.user;
      return activeWin?.byUser?.[uid] || null;
    };

    const effectiveSortBy = !hasCost && userSortBy === "cost" ? "ai" : userSortBy;
    const activeCount = users.filter(
      (u) => (u.aiCardCount || 0) > 0 || (u.aiVramUsedGib || 0) > 0 || (u.cpuCoresUsed || 0) >= 0.05,
    ).length;
    const dormantCount = users.filter((u) => getUserDisplayParts(u).isDormant).length;

    const controls = el("div", "compute-ledger-controls");

    if (hasCost) {
      const winBar = el("div", "alert-filter-bar");
      winBar.setAttribute("role", "group");
      winBar.setAttribute("aria-label", "云计算成本统计周期");
      for (const wk of ["7d", "month", "30d", "all"]) {
        if (!windowsObj[wk]) continue;
        const b = el("button", `alert-filter-btn ${activeWinKey === wk ? "is-active" : ""}`, fmtWindowLabel(wk));
        b.type = "button";
        b.addEventListener("click", () => {
          costWindow = wk;
          render();
        });
        winBar.appendChild(b);
      }
      controls.appendChild(winBar);
    }

    // Filter pills
    const filterBar = el("div", "alert-filter-bar");
    const filterDefs = [
      { id: "all", label: `全员 (${users.length})` },
      { id: "active", label: `在跑算力 (${activeCount})` },
      ...(dormantCount > 0 ? [{ id: "dormant", label: `休眠待归档 (${dormantCount})` }] : []),
    ];
    for (const f of filterDefs) {
      const b = el("button", `alert-filter-btn ${userFilter === f.id ? "is-active" : ""}`, f.label);
      b.type = "button";
      b.addEventListener("click", () => {
        userFilter = f.id;
        render();
      });
      filterBar.appendChild(b);
    }
    controls.appendChild(filterBar);

    // Search input
    const searchWrap = el("div", "compute-search-wrap");
    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.className = "infra-search-input compute-user-search";
    searchInput.placeholder = "搜索姓名 / ID / 进程 / 存储卷 / 节点…";
    searchInput.value = userSearch;
    searchInput.addEventListener("input", (e) => {
      const caret = e.target.selectionStart;
      userSearch = e.target.value;
      render();
      const next = rootEl.querySelector(".compute-user-search");
      if (next) {
        next.focus();
        try {
          next.setSelectionRange(caret, caret);
        } catch (_e) {}
      }
    });
    searchWrap.appendChild(searchInput);
    controls.appendChild(searchWrap);

    head.appendChild(controls);
    sec.appendChild(head);

    // Cost summary strip & public pools collapsible section
    if (hasCost && activeWin?.summary) {
      const sum = activeWin.summary;
      const strip = el("div", "compute-cost-strip");
      const compCost = (Number(sum.cpuYuan) || 0) + (Number(sum.gpuYuan) || 0);

      const k1 = el("div", "compute-cost-kpi");
      k1.appendChild(el("div", "compute-cost-kpi-label", `${fmtWindowLabel(activeWinKey)}全员个人成本`));
      k1.appendChild(el("div", "compute-cost-kpi-val", fmtYuan(sum.personalTotalYuan || 0, sym)));
      k1.appendChild(
        el(
          "div",
          "compute-cost-kpi-sub",
          `算力 ${fmtYuan(compCost, sym)}（GPU ${fmtYuan(sum.gpuYuan || 0, sym)} · CPU ${fmtYuan(sum.cpuYuan || 0, sym)}）· 存储 ${fmtYuan(sum.storageYuan || 0, sym)}`,
        ),
      );
      strip.appendChild(k1);

      const k2 = el("div", "compute-cost-kpi");
      k2.appendChild(el("div", "compute-cost-kpi-label", "当前个人占盘月折算"));
      k2.appendChild(el("div", "compute-cost-kpi-val", `${fmtYuan(sum.storageMonthlyYuan || 0, sym)}/月`));
      k2.appendChild(
        el(
          "div",
          "compute-cost-kpi-sub",
          `计费成员 ${sum.totalBilledUsers || users.length} 人 · 本周期作业活跃 ${sum.activeBilledUsers || 0} 人`,
        ),
      );
      strip.appendChild(k2);

      const k3 = el("div", "compute-cost-kpi");
      k3.appendChild(el("div", "compute-cost-kpi-label", "低算力占显存折算"));
      k3.appendChild(el("div", "compute-cost-kpi-val", fmtYuan(sum.idleGpuWasteYuan || 0, sym)));
      k3.appendChild(
        el(
          "div",
          "compute-cost-kpi-sub",
          (Number(sum.idleGpuHours) || 0) > 0
            ? `累计 ${(Number(sum.idleGpuHours) || 0).toFixed(1)} 卡时低算力空占，可提示同侪释放`
            : "当前周期无显著低算力空占卡",
        ),
      );
      strip.appendChild(k3);

      const k4 = el("div", "compute-cost-kpi");
      k4.appendChild(el("div", "compute-cost-kpi-label", "计量精度与统计跨度"));
      const estDays = Number(activeWin.storageEstimatedDays) || 0;
      const trkDays = Number(activeWin.storageTrackedDays) || 0;
      k4.appendChild(el("div", "compute-cost-kpi-val", `约 ${(Number(activeWin.effectiveDays) || 0).toFixed(1)} 天`));
      k4.appendChild(
        el(
          "div",
          "compute-cost-kpi-sub",
          estDays > 0.05
            ? `实采积分 ${trkDays.toFixed(1)} 天 + 启用前基准按实存估算 ${estDays.toFixed(1)} 天`
            : `全时段逐日精确积分（Slurm 作业 + 存储定时快照）`,
        ),
      );
      strip.appendChild(k4);
      sec.appendChild(strip);

      const pub = cloudCost?.publicPools;
      if (pub && (Number(pub.totalMonthlyYuan) || 0) > 0) {
        const det = document.createElement("details");
        det.className = "compute-public-pools";
        const summ = document.createElement("summary");
        summ.textContent = `公共存储池与常驻推理服务（不计入个人榜）· 月折算 ${fmtYuan(pub.totalMonthlyYuan, sym)}/月`;
        const hintBadge = el(
          "span",
          "badge badge-neutral",
          `共享公共目录 ${fmtStorageGib(pub.sharedPublicGib || 0)} · 冷归档 ${fmtStorageGib(pub.coldArchiveGib || 0)} · 公共推理 ${pub.publicLlmCards || 0} 卡`,
        );
        summ.appendChild(hintBadge);
        det.appendChild(summ);

        const pGrid = el("div", "compute-public-grid");
        for (const pItem of pub.items || []) {
          const cardP = el("div", "compute-public-item");
          cardP.appendChild(el("span", "compute-public-label", pItem.label || pItem.id));
          const valStr =
            typeof pItem.usedGib === "number"
              ? `${fmtStorageGib(pItem.usedGib)} · ${fmtYuan(pItem.monthlyYuan || 0, sym)}/月`
              : `${pItem.cards || 0} 卡 · ${fmtYuan(pItem.monthlyYuan || 0, sym)}/月`;
          cardP.appendChild(el("strong", "compute-mono", valStr));
          pGrid.appendChild(cardP);
        }
        det.appendChild(pGrid);
        sec.appendChild(det);
      }
    }

    const q = userSearch.trim().toLowerCase();
    const filtered = users.filter((u) => {
      const parts = getUserDisplayParts(u);
      const hasCompute = (u.aiCardCount || 0) > 0 || (u.aiVramUsedGib || 0) > 0 || (u.cpuCoresUsed || 0) >= 0.05;
      if (userFilter === "active" && !hasCompute) return false;
      if (userFilter === "dormant" && !parts.isDormant) return false;
      if (!q) return true;
      const hay = [
        parts.displayName,
        parts.userId,
        parts.roleTag,
        u.user || "",
        u.topCommand || "",
        ...(u.activeHosts || []),
        ...((u.storageBreakdown || []).map((b) => b.label || "")),
      ];
      return hay.some((item) => String(item).toLowerCase().includes(q));
    });

    const dirSign = userSortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      if (effectiveSortBy === "user") {
        cmp = zhCollator.compare(getUserDisplayParts(a).displayName, getUserDisplayParts(b).displayName);
      } else if (effectiveSortBy === "cost") {
        const ba = getBilling(a);
        const bb = getBilling(b);
        cmp =
          (Number(ba?.totalYuan) || 0) - (Number(bb?.totalYuan) || 0) ||
          (Number(ba?.storageMonthlyYuan) || 0) - (Number(bb?.storageMonthlyYuan) || 0) ||
          (a.aiVramUsedGib || 0) - (b.aiVramUsedGib || 0) ||
          (a.storageUsedGib ?? 0) - (b.storageUsedGib ?? 0);
      } else if (effectiveSortBy === "cpu") {
        cmp =
          (a.cpuCoresUsed || 0) - (b.cpuCoresUsed || 0) ||
          (a.memUsedGib || 0) - (b.memUsedGib || 0) ||
          (a.aiVramUsedGib || 0) - (b.aiVramUsedGib || 0) ||
          (a.storageUsedGib ?? 0) - (b.storageUsedGib ?? 0);
      } else if (effectiveSortBy === "storage") {
        cmp =
          (a.storageUsedGib ?? -1) - (b.storageUsedGib ?? -1) ||
          (a.aiVramUsedGib || 0) - (b.aiVramUsedGib || 0) ||
          (a.cpuCoresUsed || 0) - (b.cpuCoresUsed || 0);
      } else {
        cmp =
          (a.aiVramUsedGib || 0) - (b.aiVramUsedGib || 0) ||
          (a.aiCardCount || 0) - (b.aiCardCount || 0) ||
          (a.cpuCoresUsed || 0) - (b.cpuCoresUsed || 0) ||
          (a.storageUsedGib ?? 0) - (b.storageUsedGib ?? 0);
      }
      if (cmp !== 0) return cmp * dirSign;
      return zhCollator.compare(getUserDisplayParts(a).userId, getUserDisplayParts(b).userId);
    });

    const maxCost = hasCost
      ? Math.max(1, ...users.map((u) => Number(getBilling(u)?.totalYuan) || 0))
      : 1;
    const maxVram = Math.max(1, ...users.map((u) => Number(u.aiVramUsedGib) || 0));
    const maxCpu = Math.max(1, ...users.map((u) => Number(u.cpuCoresUsed) || 0));
    const maxStor = Math.max(1, ...users.map((u) => Number(u.storageUsedGib) || 0));

    const LIMIT = 40;
    const canCollapse = !q && userFilter === "all" && filtered.length > 48;
    const visible = canCollapse && !showAllUsers ? filtered.slice(0, LIMIT) : filtered;

    const statusLive = el("p", "compute-sr-only", sortAnnouncement);
    statusLive.setAttribute("role", "status");
    statusLive.setAttribute("aria-live", "polite");
    sec.appendChild(statusLive);

    const tableWrap = el("div", "compute-table-scroll");
    tableWrap.setAttribute("role", "region");
    tableWrap.setAttribute("tabindex", "0");
    tableWrap.setAttribute("aria-labelledby", "compute-ledger-heading");

    const table = el("table", "compute-table");
    table.id = "compute-ledger-table";
    const cap = el("caption", "compute-sr-only", "全员资源占用与云计算成本台账（点击表头可升降序排列）");
    table.appendChild(cap);

    const thead = el("thead");
    const hr = el("tr");
    const colDefs = [
      { id: "user", label: "成员（姓名 / ID）", sortable: true },
      ...(hasCost ? [{ id: "cost", label: `${fmtWindowLabel(activeWinKey)}云计算成本`, sortable: true }] : []),
      { id: "ai", label: "加速卡与显存", sortable: true },
      { id: "cpu", label: "CPU 与内存", sortable: true },
      { id: "storage", label: hasCost ? "存储占盘（与月折算）" : "存储空间占用（分卷明细）", sortable: true },
      { id: "hosts", label: "当前活跃节点", sortable: false },
    ];
    for (const col of colDefs) {
      const th = document.createElement("th");
      th.setAttribute("scope", "col");
      if (col.sortable) {
        const isActive = effectiveSortBy === col.id;
        if (isActive) {
          th.setAttribute("aria-sort", userSortDir === "asc" ? "ascending" : "descending");
        }
        const btn = el("button", `compute-sort-btn ${isActive ? "is-active" : ""}`);
        btn.type = "button";
        btn.setAttribute("command", "--sort");
        btn.setAttribute("commandfor", "compute-ledger-table");
        btn.dataset.sortCol = col.id;
        btn.setAttribute("aria-description", "点击按此列排序");
        btn.appendChild(el("span", "", col.label));
        const arrow = isActive ? (userSortDir === "asc" ? "↑" : "↓") : "↕";
        const arrowEl = el("span", "compute-sort-arrow", arrow);
        arrowEl.setAttribute("aria-hidden", "true");
        btn.appendChild(arrowEl);
        th.appendChild(btn);
      } else {
        th.textContent = col.label;
      }
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    table.appendChild(thead);

    const handleSortCol = (colId) => {
      if (!colId) return;
      if (effectiveSortBy === colId) {
        userSortDir = userSortDir === "desc" ? "asc" : "desc";
      } else {
        userSortBy = colId;
        userSortDir = colId === "user" ? "asc" : "desc";
      }
      const labelTxt = SORT_COL_LABELS[colId] || colId;
      sortAnnouncement = `已按${labelTxt}${userSortDir === "desc" ? "降序" : "升序"}排列`;
      pendingSortFocusCol = colId;
      render();
    };
    if ("commandForElement" in HTMLButtonElement.prototype) {
      table.addEventListener("command", (e) => {
        if (e.command !== "--sort") return;
        const btn = e.source?.closest?.("button[data-sort-col]");
        if (btn) handleSortCol(btn.dataset.sortCol);
      });
    } else {
      thead.addEventListener("click", (e) => {
        const btn = e.target?.closest?.("button[data-sort-col]");
        if (btn) handleSortCol(btn.dataset.sortCol);
      });
    }

    const tbody = el("tbody");
    const colCount = colDefs.length;
    if (visible.length === 0) {
      const trEmpty = el("tr", "");
      const tdEmpty = el("td", "alert-empty", "当前筛选条件下无匹配成员");
      tdEmpty.colSpan = colCount;
      trEmpty.appendChild(tdEmpty);
      tbody.appendChild(trEmpty);
    } else {
      for (let rowIdx = 0; rowIdx < visible.length; rowIdx++) {
        const u = visible[rowIdx];
        const parts = getUserDisplayParts(u);
        const ub = getBilling(u);
        const trEl = el("tr", "");
        const hasAi = (u.aiCardCount || 0) > 0 || (u.aiVramUsedGib || 0) > 0;
        const hasCpu = (u.cpuCoresUsed || 0) >= 0.05 || (u.memUsedGib || 0) >= 0.2;
        const hasStor = typeof u.storageUsedGib === "number" && u.storageUsedGib > 0;

        // Col 1: Chinese Display Name + Paired ID
        const td1 = el("td", "compute-td-node");
        const top = el("div", "compute-node-top");
        top.appendChild(el("span", `dot ${hasAi || hasCpu ? "up" : ""}`.trim()));
        top.appendChild(el("strong", "compute-user-zh", parts.displayName));
        if (parts.userId && parts.userId !== parts.displayName) {
          top.appendChild(el("span", "compute-user-id", parts.userId));
        }
        if (parts.roleTag && (parts.roleTag === "PI" || parts.isDormant || parts.roleTag === "校外协作")) {
          const rTone = parts.isDormant ? "badge-warn" : parts.roleTag === "PI" ? "badge-accent" : "badge-neutral";
          top.appendChild(el("span", `badge ${rTone}`, parts.roleTag));
        }
        if (u.topCommand) {
          top.appendChild(el("span", "compute-mini-tag", u.topCommand));
        }
        td1.appendChild(top);
        const jobsCnt = Number(ub?.jobsCount) || 0;
        const subBits = [
          (u.procCount || 0) > 0 ? `${u.procCount} 个在跑进程` : "当前无在跑进程",
          hasCost && jobsCnt > 0 ? `${fmtWindowLabel(activeWinKey)} ${jobsCnt} 笔作业` : "",
        ].filter(Boolean);
        td1.appendChild(el("div", "compute-mono-sub", subBits.join(" · ")));
        trEl.appendChild(td1);

        // Col 2 (when hasCost): Cloud Cost breakdown
        if (hasCost) {
          const tdCost = el("td", "compute-td-metric compute-td-cost compute-mono");
          const totY = Number(ub?.totalYuan) || 0;
          const compY = (Number(ub?.cpuYuan) || 0) + (Number(ub?.gpuYuan) || 0);
          const storY = Number(ub?.storageYuan) || 0;
          const wasteY = Number(ub?.idleGpuWasteYuan) || 0;
          if (totY > 0 || (Number(ub?.storageMonthlyYuan) || 0) > 0) {
            tdCost.appendChild(el("div", "compute-cost-main", fmtYuan(totY, sym)));
            tdCost.appendChild(
              el("div", "compute-cost-split", `算 ${fmtYuan(compY, sym)} · 存 ${fmtYuan(storY, sym)}`),
            );
            if (wasteY >= 10) {
              const wp = el("span", "compute-waste-pill", `低算占卡 ${fmtYuan(wasteY, sym)}`);
              wp.title = `近 ${fmtWindowLabel(activeWinKey)} 累计 ${(Number(ub?.idleGpuHours) || 0).toFixed(1)} 卡时低算力占显存`;
              tdCost.appendChild(wp);
            }
            const cb = el("div", "cap-bar compute-mini-bar");
            const cf = el("div", "cap-fill");
            cf.style.width = `${Math.max(4, Math.min(100, Math.round((totY / maxCost) * 100)))}%`;
            cb.appendChild(cf);
            tdCost.appendChild(cb);
          } else {
            tdCost.appendChild(el("span", "compute-muted", `${sym}0.00`));
          }
          trEl.appendChild(tdCost);
        }

        // Col 3: AI & VRAM
        const td2 = el("td", "compute-td-metric compute-mono");
        if (hasAi) {
          td2.appendChild(
            el("div", "", `${u.aiCardCount || 0} 卡 · ${(Number(u.aiVramUsedGib) || 0).toFixed(1)} GiB`),
          );
          const b = el("div", "cap-bar compute-mini-bar");
          const f = el("div", "cap-fill");
          f.style.width = `${Math.max(4, Math.min(100, Math.round(((Number(u.aiVramUsedGib) || 0) / maxVram) * 100)))}%`;
          b.appendChild(f);
          td2.appendChild(b);
        } else {
          td2.appendChild(el("span", "compute-muted", "0 卡"));
        }
        trEl.appendChild(td2);

        // Col 4: CPU & RAM
        const td3 = el("td", "compute-td-metric compute-mono");
        if (hasCpu) {
          td3.appendChild(
            el("div", "", `${(Number(u.cpuCoresUsed) || 0).toFixed(1)} 核 · ${(Number(u.memUsedGib) || 0).toFixed(1)} GiB`),
          );
          const b = el("div", "cap-bar compute-mini-bar");
          const f = el("div", "cap-fill");
          f.style.width = `${Math.max(4, Math.min(100, Math.round(((Number(u.cpuCoresUsed) || 0) / maxCpu) * 100)))}%`;
          b.appendChild(f);
          td3.appendChild(b);
        } else {
          td3.appendChild(el("span", "compute-muted", "空闲"));
        }
        trEl.appendChild(td3);

        // Col 5: Storage Breakdown + Monthly Run-Rate
        const td4 = el("td", "compute-td-storage");
        if (hasStor) {
          const stHead = el("div", "compute-storage-head");
          stHead.appendChild(el("strong", "compute-mono", fmtStorageGib(u.storageUsedGib)));
          if (hasCost && (Number(ub?.storageMonthlyYuan) || 0) > 0) {
            stHead.appendChild(
              el("span", "compute-mono-sub", `≈ ${fmtYuan(ub.storageMonthlyYuan, sym)}/月`),
            );
          }
          td4.appendChild(stHead);
          const items = Array.isArray(u.storageBreakdown) ? u.storageBreakdown : [];
          if (items.length > 0) {
            const pills = el("div", "compute-vol-pills");
            for (const item of items.slice(0, 3)) {
              const p = el("span", "compute-vol-pill");
              p.title = `${item.label} · ${fmtStorageGib(item.usedGib)}`;
              p.appendChild(el("span", "", compactVolumeLabel(item.label)));
              p.appendChild(el("strong", "", fmtStorageGib(item.usedGib)));
              pills.appendChild(p);
            }
            if (items.length > 3) {
              const rest = items.slice(3);
              const more = el("span", "compute-vol-pill", `+${rest.length}`);
              more.title = rest.map((r) => `${compactVolumeLabel(r.label)} ${fmtStorageGib(r.usedGib)}`).join(" · ");
              pills.appendChild(more);
            }
            td4.appendChild(pills);
          }
          const b = el("div", "cap-bar compute-mini-bar");
          const f = el("div", "cap-fill");
          f.style.width = `${Math.max(4, Math.min(100, Math.round((u.storageUsedGib / maxStor) * 100)))}%`;
          b.appendChild(f);
          td4.appendChild(b);
        } else if (u.storageUsedGib === 0) {
          td4.appendChild(el("span", "compute-muted compute-mono", "小于 0.1 GiB"));
        } else {
          td4.appendChild(el("span", "compute-muted", "待统计"));
        }
        trEl.appendChild(td4);

        // Col 6: Active Hosts
        const td5 = el("td", "compute-td-owners");
        if (Array.isArray(u.activeHosts) && u.activeHosts.length > 0) {
          const hw = el("div", "compute-chip-wrap");
          for (const ah of u.activeHosts) {
            hw.appendChild(el("span", "badge badge-ok", ah));
          }
          td5.appendChild(hw);
        } else {
          td5.appendChild(el("span", "badge badge-neutral", hasCost && jobsCnt > 0 ? "本周期跑过作业" : "算力空闲 · 仅占存储"));
        }
        trEl.appendChild(td5);

        tbody.appendChild(trEl);
      }
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    sec.appendChild(tableWrap);

    if (canCollapse) {
      const foot = el("div", "compute-ledger-foot");
      const toggleBtn = el(
        "button",
        "btn btn-sm",
        showAllUsers
          ? `收起至前 ${LIMIT} 位成员 ▴`
          : `展开全部 ${filtered.length} 位在册成员（含休眠占盘台账）▾`,
      );
      toggleBtn.type = "button";
      toggleBtn.addEventListener("click", () => {
        showAllUsers = !showAllUsers;
        render();
      });
      foot.appendChild(toggleBtn);
      sec.appendChild(foot);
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
      const cleanName = stripRedundantHostPrefix(v.label, h.hostName);
      const vPct = Number(v.usedPct) || 0;
      addMeter(
        `本地卷 ${cleanName}`,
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
    rootEl.textContent = "";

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
            : "正在加载算力协调与成员存储账单快照…",
        ),
      );
      container.appendChild(emptyCard);
      rootEl.appendChild(container);
      return;
    }

    const snap = payload.snapshot;
    const stats = analyzeCluster(snap);
    const volInfo = dedupeVolumes(snap);

    container.appendChild(renderTopMetricRail(stats, volInfo, snap.cloudCost));

    const coordEl = renderCoordinationBoard(stats);
    if (coordEl) container.appendChild(coordEl);

    const storEl = renderStorageGuidanceSection(volInfo);
    if (storEl) container.appendChild(storEl);

    const ledgerEl = renderUserLedgerSection(stats.users, snap.cloudCost);
    if (ledgerEl) container.appendChild(ledgerEl);

    const svcEl = renderFoundationServicesStrip(snap.foundationServices);
    if (svcEl) container.appendChild(svcEl);

    const vitalsEl = renderHostVitalsSection(stats);
    if (vitalsEl) container.appendChild(vitalsEl);

    rootEl.appendChild(container);
    if (pendingSortFocusCol) {
      const targetCol = pendingSortFocusCol;
      pendingSortFocusCol = "";
      const focusBtn = rootEl.querySelector(`button[data-sort-col="${targetCol}"]`);
      if (focusBtn) focusBtn.focus();
    }
  }

  return {
    configure,
    updateData,
    isEnabled: () => enabled,
  };
}
