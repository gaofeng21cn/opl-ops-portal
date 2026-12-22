import {
  el,
  fmtStorageGib,
  getUserDisplayParts,
  parseOwnerToken,
  parseStorageVolumeDisplay,
} from "./cost-ledger.js?v=20261222v1";
import { formatDurationSince } from "./format.js?v=20261222v1";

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

function shortenAcceleratorModel(rawModel) {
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

function buildAcceleratorSpecSummary(discrete) {
  if (!Array.isArray(discrete) || discrete.length === 0) return "";
  const first = discrete[0] || {};
  const model = shortenAcceleratorModel(first.name || "Accelerator");
  const perCardGib =
    typeof first.vramTotalMib === "number" && first.vramTotalMib > 0
      ? `${Math.round(first.vramTotalMib / 1024)} GB`
      : "";
  return perCardGib ? `${discrete.length}× ${model} · ${perCardGib}` : `${discrete.length}× ${model}`;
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

function normalizeUserKey(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return "";
  return s.split("@")[0].trim();
}

function resolveNodeSchedulerInfo(host, rawSlurmFallback = "") {
  const sched = host && host.scheduler && typeof host.scheduler === "object" ? host.scheduler : null;
  if (sched && sched.managed) {
    const partitions = Array.isArray(sched.partitions) ? sched.partitions.filter(Boolean) : [];
    const state = String(sched.state || "idle").toLowerCase();
    const allocCores = typeof sched.allocCores === "number" ? sched.allocCores : null;
    const idleCores = typeof sched.idleCores === "number" ? sched.idleCores : null;
    const totalCores = typeof sched.totalCores === "number" ? sched.totalCores : null;
    return {
      raw: rawSlurmFallback || partitions.join(", "),
      partitions,
      primaryPartition: String(sched.primaryPartition || partitions[0] || ""),
      allocCores,
      idleCores,
      totalCores,
      state,
      isDrained: state.includes("drain") || state.includes("drng") || state.includes("down"),
    };
  }
  const s = String(rawSlurmFallback || "").trim();
  if (!s) return { raw: "", partitions: [], primaryPartition: "", allocCores: null, idleCores: null, totalCores: null, state: "", isDrained: false };
  const partSection = s.split("·")[0] || "";
  const partitions = [];
  for (const tok of partSection.split(/[\s,|/]+/)) {
    const cleaned = tok.replace(/\*+$/, "").trim();
    if (cleaned && /^[a-zA-Z0-9_-]+$/.test(cleaned) && !partitions.includes(cleaned)) {
      partitions.push(cleaned);
    }
  }
  const allocMatch = s.match(/已分配\s*(\d+)\s*\/\s*(\d+)\s*核/);
  const stateMatch = s.match(/\(([a-zA-Z0-9_+-]+)\)\s*$/);
  const state = stateMatch ? stateMatch[1].toLowerCase() : "";
  const allocC = allocMatch ? Number(allocMatch[1]) : null;
  const totalC = allocMatch ? Number(allocMatch[2]) : null;
  const isDrained = state.includes("drain") || state.includes("drng") || state.includes("down");
  return {
    raw: s,
    partitions,
    primaryPartition: partitions[0] || "",
    allocCores: allocC,
    idleCores: allocC !== null && totalC !== null ? (isDrained ? 0 : Math.max(0, totalC - allocC)) : null,
    totalCores: totalC,
    state,
    isDrained,
  };
}

function getUserScopeUsage(u, hostKeys) {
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
  const activeHit =
    Array.isArray(u?.activeHosts) && u.activeHosts.some((ah) => hostKeys.has(ah));
  if (!activeHit) {
    return { cpuCores: 0, memGib: 0, scoped: false, matched: false };
  }
  return {
    cpuCores: Number(u.cpuCoresUsed) || 0,
    memGib: Number(u.memUsedGib) || 0,
    scoped: false,
    matched: true,
  };
}

function formatScopedCores(val) {
  const n = Number(val) || 0;
  return n >= 10 ? String(Math.round(n)) : n.toFixed(1);
}

function resolveSchedulerOverview(snap) {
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
  const services = snap?.foundationServices;
  if (!Array.isArray(services)) return null;
  for (const svc of services) {
    const hay = `${svc?.id || ""} ${svc?.name || ""} ${svc?.summary || ""}`;
    if (!/slurm/i.test(hay)) continue;
    const summary = String(svc?.summary || "");
    const coresM = summary.match(/空闲\s*(\d+)\s*\/\s*(\d+)\s*核/);
    const jobsM = summary.match(/运行\s*(\d+)\s*\/\s*排队\s*(\d+)/);
    if (coresM || jobsM) {
      return {
        freeCores: coresM ? Number(coresM[1]) : null,
        totalCores: coresM ? Number(coresM[2]) : null,
        runningJobs: jobsM ? Number(jobsM[1]) : null,
        pendingJobs: jobsM ? Number(jobsM[2]) : null,
        state: svc?.state || "operational",
      };
    }
  }
  return null;
}

function computePayloadSig(p) {
  if (!p) return "null";
  if (!p.available || !p.snapshot) {
    return `0|${Boolean(p.available)}|${Boolean(p.is_stale)}|${p.error || ""}`;
  }
  const s = p.snapshot;
  const hosts = Array.isArray(s.nodes) ? s.nodes : Array.isArray(s.pveHosts) ? s.pveHosts : [];
  const vols = Array.isArray(s.storageVolumes) ? s.storageVolumes : [];
  const svcs = Array.isArray(s.foundationServices) ? s.foundationServices : [];
  const users = Array.isArray(s.userResources) ? s.userResources : [];
  const hSig = hosts
    .map(
      (h) =>
        `${h.id || h.nodeId}:${h.ok ? 1 : 0}:${h.cpuPct ?? ""}:${h.memAvailMib ?? ""}:${(h.gpus || [])
          .map((g) => `${g.utilPct ?? ""}/${g.vramUsedMib ?? ""}/${(g.owners || []).join("+")}`)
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
  let viewerOverride = null;
  let filterMode = "all"; // "all" | "free" | "hold"
  let lastRenderedSig = "";
  let dirtyWhileHidden = false;
  let ageTickTimer = null;
  const openDetailsIds = new Set();

  function resolveViewerUsername() {
    try {
      const qsMe = new URLSearchParams(window.location.search).get("me");
      if (qsMe && qsMe.trim()) return normalizeUserKey(qsMe);
    } catch (_e) {}
    if (viewerOverride && viewerOverride.username) {
      return normalizeUserKey(viewerOverride.username);
    }
    const bootViewer = window.__OPL_PORTAL_BOOT__?.viewer;
    if (bootViewer && bootViewer.username) {
      return normalizeUserKey(bootViewer.username);
    }
    return "";
  }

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
      return { cls: "badge badge-warn cost-sync-badge", text: "状态数据准备中", dot: "warn" };
    }
    const { isStale, ageSec } = computeLiveStaleState();
    if (isStale) {
      const mins = typeof ageSec === "number" ? Math.round(ageSec / 60) : "--";
      return { cls: "badge badge-bad cost-sync-badge", text: `数据延迟 ${mins} 分钟`, dot: "down" };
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

  function setViewer(v) {
    viewerOverride = v && typeof v === "object" ? v : null;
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

  function bindPersistentDetails(detailsEl, persistId, defaultOpen = false) {
    detailsEl.dataset.persistId = persistId;
    if (openDetailsIds.has(persistId) || defaultOpen) {
      detailsEl.open = true;
    }
    detailsEl.addEventListener("toggle", () => {
      if (detailsEl.open) {
        openDetailsIds.add(persistId);
      } else {
        openDetailsIds.delete(persistId);
      }
    });
  }

  function setFilterMode(nextMode) {
    if (filterMode === nextMode) return;
    filterMode = nextMode;
    render();
  }

  function renderHeaderBar(stats) {
    const bar = el("div", "compute-head-card");
    const left = el("div", "compute-head-left");

    const titleRow = el("div", "compute-head-title-row");
    titleRow.appendChild(
      el("h2", "compute-head-title", cfg.title || "计算与存储资源实时状态"),
    );

    const spec = getSyncBadgeSpec();
    const syncBadge = el("span", spec.cls);
    syncBadge.dataset.computeSyncBadge = "1";
    if (spec.dot) {
      syncBadge.appendChild(el("span", `dot ${spec.dot}`));
    }
    syncBadge.appendChild(el("span", "", spec.text));
    titleRow.appendChild(syncBadge);

    if (stats?.slurmQueue && stats.slurmQueue.runningJobs !== null) {
      const sq = stats.slurmQueue;
      const hasPending = (sq.pendingJobs || 0) > 0;
      const qBadge = el(
        "span",
        `badge ${hasPending ? "badge-accent" : "badge-ok"}`,
        `作业队列: ${sq.runningJobs} 运行 · ${sq.pendingJobs || 0} 排队`,
      );
      qBadge.title = hasPending
        ? "排队作业通常受指定分区等待或单用户并发配额上限约束；其余有空闲资源的分区仍可直接提交"
        : "当前调度队列无排队等待作业";
      titleRow.appendChild(qBadge);
    }
    left.appendChild(titleRow);

    left.appendChild(
      el(
        "p",
        "compute-head-sub",
        cfg.subtitle ||
          "实时汇总 GPU / PPU 加速节点、CPU 计算分区与共享存储可用余量，支持按空闲分区一键启动交互式工作台会话。",
      ),
    );
    bar.appendChild(left);

    const right = el("div", "compute-head-controls");

    if (stats) {
      const filterGroup = el("div", "alert-filter-bar compute-filter-seg");
      filterGroup.setAttribute("role", "tablist");
      filterGroup.setAttribute("aria-label", "筛选计算节点");
      const filterDefs = [
        { id: "all", label: "全部节点" },
        { id: "free", label: `有空闲卡 (${stats.dispatchCardsFree})` },
        { id: "hold", label: `低负载占卡 (${stats.dispatchCardsHold})` },
      ];
      for (const fd of filterDefs) {
        const btn = el(
          "button",
          `alert-filter-btn ${filterMode === fd.id ? "is-active" : ""}`.trim(),
          fd.label,
        );
        btn.type = "button";
        btn.setAttribute("role", "tab");
        btn.setAttribute("aria-selected", String(filterMode === fd.id));
        btn.addEventListener("click", () => setFilterMode(fd.id));
        filterGroup.appendChild(btn);
      }
      right.appendChild(filterGroup);
    }

    const actions = el("div", "compute-head-actions");
    const actionDefs = [
      { url: cfg.costLedgerUrl, label: cfg.costLedgerLabel || "资源账单" },
      { url: cfg.slurmDocUrl, label: cfg.slurmDocLabel || "Slurm 指南" },
      { url: cfg.llmDocUrl, label: cfg.llmDocLabel || "大模型 API" },
      { url: cfg.storageDocUrl, label: cfg.storageDocLabel || "存储规范" },
    ];
    for (const act of actionDefs) {
      if (!act.url) continue;
      const a = el("a", "btn btn-sm", act.label);
      a.href = act.url;
      if (String(act.url).startsWith("http://") || String(act.url).startsWith("https://")) {
        a.target = "_blank";
        a.rel = "noopener noreferrer";
      }
      actions.appendChild(a);
    }
    if (actions.childNodes.length > 0) {
      right.appendChild(actions);
    }
    bar.appendChild(right);
    return bar;
  }

  function analyzeCluster(snap) {
    const hosts = Array.isArray(snap.nodes) ? snap.nodes : Array.isArray(snap.pveHosts) ? snap.pveHosts : [];
    const users = Array.isArray(snap.userResources) ? snap.userResources : [];
    const nodeSlurm = snap.nodeSlurm && typeof snap.nodeSlurm === "object" ? snap.nodeSlurm : {};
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
    let dispatchVramUsedMib = 0;
    let dispatchVramTotalMib = 0;
    let serviceCardsTotal = 0;
    let serviceReservedIdleCardsTotal = 0;

    const viewerUid = resolveViewerUsername();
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
      const matchedUser = users.find(
        (u) => normalizeUserKey(u.userId || u.user) === viewerUid,
      );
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
        cfg.nodePartitions && typeof cfg.nodePartitions === "object" && cfg.nodePartitions[nodeKey]
          ? String(cfg.nodePartitions[nodeKey]).trim()
          : "";
      const rawSlurm = String(nodeSlurm[h.nodeId || h.id] || cfgPart || "").trim();
      const slurmInfo = resolveNodeSchedulerInfo(h, rawSlurm);
      const partitionId = cfgPart || slurmInfo.primaryPartition || (rawSlurm.split(/[\s,·|/]+/)[0] || "");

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
        const vu = typeof g.memUsedMib === "number" ? g.memUsedMib : (typeof g.vramUsedMib === "number" ? g.vramUsedMib : 0);
        const vt = typeof g.memTotalMib === "number" ? g.memTotalMib : (typeof g.vramTotalMib === "number" ? g.vramTotalMib : 0);
        const vpct = vt > 0 ? (vu / vt) * 100 : 0;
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
            const detailSvc = Array.isArray(g.ownerDetails)
              ? g.ownerDetails.map((d) => d.serviceName || d.displayName)
              : (g.owners || []);
            for (const rawOw of detailSvc) {
              const cleanOw = String(rawOw || "").trim();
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
        if (isFree) {
          freeCards += 1;
        } else if (isLowUtilHold) {
          holdCards += 1;
        }

        const structuredOwners = Array.isArray(g.ownerDetails) && g.ownerDetails.length > 0
          ? g.ownerDetails.map((od) => {
              const uid = String(od.userId || od.account || "").trim();
              const disp = String(od.displayName || uid).trim();
              return {
                userId: uid,
                displayName: disp,
                label: disp && uid && disp !== uid ? `${disp}·${uid}` : (disp || uid),
                gib: (Number(od.vramMib) || 0) / 1024,
              };
            })
          : (Array.isArray(g.owners) ? g.owners.map((ow) => parseOwnerToken(ow)) : []);

        if (!isFree && structuredOwners.length > 0) {
          for (const parsed of structuredOwners) {
            if (!parsed.userId) continue;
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

      const liveServiceSummary =
        liveServiceOwners.size > 0
          ? [...liveServiceOwners].join(" + ")
          : serviceCards > 0
            ? h.serviceSummary || "公共服务专用"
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
              : `预留空闲 ${discrete.length} 卡`;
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
        slurmText: rawSlurm,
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
      dispatchFreeVramGib: Math.max(0, (dispatchVramTotalMib - dispatchVramUsedMib) / 1024),
      dispatchTotalVramGib: dispatchVramTotalMib / 1024,
      vramPoolPct:
        dispatchVramTotalMib > 0 ? Math.round((dispatchVramUsedMib / dispatchVramTotalMib) * 100) : null,
      serviceCardsTotal,
      serviceReservedIdleCardsTotal,
      allCardsTotal: dispatchCardsTotal + serviceCardsTotal + serviceReservedIdleCardsTotal,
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

  function renderPersonalSpotlight(stats) {
    const me = stats.mySummary;
    if (!me || !me.userId) return null;
    const hasActivity = me.activeCards > 0 || me.holdCards > 0 || me.cpuCores >= 0.5;
    if (!hasActivity) return null;

    const card = el(
      "section",
      `compute-my-card ${me.holdCards > 0 ? "is-hold-warn" : ""}`.trim(),
    );
    card.setAttribute("aria-label", "我的当前活跃计算资源");

    const top = el("div", "compute-my-top");
    const who = el("div", "compute-my-who");
    who.appendChild(el("span", `dot ${me.holdCards > 0 ? "warn" : "up"}`));
    who.appendChild(el("strong", "", `我的当前活跃资源 · ${me.displayName}`));
    if (me.holdCards > 0) {
      who.appendChild(
        el("span", "badge badge-warn", `${me.holdCards} 张卡低负载占显存 (≤5%)`),
      );
    } else {
      who.appendChild(el("span", "badge badge-ok", "运行正常"));
    }
    top.appendChild(who);

    const actions = el("div", "compute-head-actions");
    if (cfg.workbenchUrl) {
      const wbLink = el("a", "compute-inline-btn", "管理工作台会话 →");
      wbLink.href = cfg.workbenchUrl;
      actions.appendChild(wbLink);
    }
    if (cfg.costLedgerUrl) {
      const costLink = el("a", "compute-inline-btn", "我的资源账单 →");
      costLink.href = cfg.costLedgerUrl;
      actions.appendChild(costLink);
    }
    top.appendChild(actions);
    card.appendChild(top);

    const statBits = [];
    if (me.activeCards > 0) statBits.push(`加速卡运行中 ${me.activeCards} 卡 (${me.activeSlots.join("、")})`);
    if (me.holdCards > 0) statBits.push(`低负载占卡 ${me.holdCards} 卡 (${me.holdSlots.join("、")})`);
    if (me.cpuCores >= 0.5) statBits.push(`CPU ${me.cpuCores.toFixed(1)} 核 · 内存 ${me.memGib.toFixed(0)} GiB`);
    if (me.nodes.size > 0 && me.activeCards === 0 && me.holdCards === 0) {
      statBits.push(`节点: ${[...me.nodes].join(", ")}`);
    }
    card.appendChild(el("div", "compute-my-stats", statBits.join("  |  ")));

    if (me.holdCards > 0) {
      card.appendChild(
        el(
          "div",
          "compute-my-advice",
          "提示：检测到你的交互式会话占用了加速卡显存但当前计算利用率 ≤ 5%；若已完成调试，建议及时结束会话以释放卡位。",
        ),
      );
    }
    return card;
  }

  function renderTopMetricRail(stats, volInfo) {
    const rail = el("section", "compute-kpi-rail");
    rail.setAttribute("aria-label", "核心计算与存储资源概览");

    // 1. GPU / PPU Accelerators
    const c1 = el("article", "compute-rail-card");
    const h1 = el("div", "compute-rail-head");
    h1.appendChild(el("span", "compute-rail-label", `GPU / PPU 加速卡 (${stats.allCardsTotal})`));
    const aiBadgeTone =
      stats.dispatchCardsFree > 0 ? "badge-ok" : stats.dispatchCardsHold > 0 ? "badge-warn" : "badge-neutral";
    const aiBadgeTxt =
      stats.dispatchCardsFree > 0
        ? "有空闲"
        : stats.dispatchCardsHold > 0
          ? `${stats.dispatchCardsHold} 卡低负载`
          : stats.vramPoolPct !== null
            ? `显存 ${stats.vramPoolPct}%`
            : "在线";
    h1.appendChild(el("span", `badge ${aiBadgeTone}`, aiBadgeTxt));
    c1.appendChild(h1);

    const aiHeadline =
      stats.dispatchCardsTotal > 0
        ? `空闲 ${stats.dispatchCardsFree} / ${stats.dispatchCardsTotal} 卡`
        : stats.serviceCardsTotal > 0
          ? `公共服务 ${stats.serviceCardsTotal} 卡`
          : "0 张加速卡";
    c1.appendChild(el("div", "compute-rail-val", aiHeadline));

    const aiSubBits = [];
    if (stats.dispatchTotalVramGib > 0) {
      aiSubBits.push(
        `可用显存 ${stats.dispatchFreeVramGib.toFixed(0)}/${stats.dispatchTotalVramGib.toFixed(0)} GiB`,
      );
    }
    if (stats.dispatchCardsHold > 0) {
      aiSubBits.push(`${stats.dispatchCardsHold} 卡低负载`);
    }
    if (stats.serviceCardsTotal > 0) {
      aiSubBits.push(`另 ${stats.serviceCardsTotal} 卡公共服务`);
    }
    c1.appendChild(el("div", "compute-rail-sub", aiSubBits.join(" · ") || "纳入 Slurm 统一调度"));
    rail.appendChild(c1);

    // 2. CPU Compute Queue
    const c2 = el("article", "compute-rail-card");
    const h2 = el("div", "compute-rail-head");
    h2.appendChild(el("span", "compute-rail-label", "CPU 计算队列"));
    const physPctTxt = stats.cpuPoolPct !== null ? `物理负载 ${stats.cpuPoolPct}%` : "在线";
    h2.appendChild(
      el(
        "span",
        `badge ${stats.cpuPoolPct !== null && stats.cpuPoolPct >= 88 ? "badge-warn" : "badge-ok"}`,
        physPctTxt,
      ),
    );
    c2.appendChild(h2);
    if (stats.slurmFreeCores !== null && stats.slurmTotalCores !== null) {
      c2.appendChild(
        el(
          "div",
          "compute-rail-val",
          `空闲 ${stats.slurmFreeCores} / ${stats.slurmTotalCores} 核`,
        ),
      );
    } else {
      c2.appendChild(
        el(
          "div",
          "compute-rail-val",
          stats.totalCpuCores > 0
            ? `空闲 ~${stats.freeCpuCores} / ${stats.totalCpuCores} 核`
            : `${stats.onlineHostsCount}/${stats.hosts.length} 台在线`,
        ),
      );
    }
    const cpuSubBits = [];
    if (stats.totalCpuCores > 0 && stats.slurmFreeCores !== null) {
      cpuSubBits.push(`物理空闲 ~${stats.freeCpuCores} 核`);
    }
    if (stats.totalMemMib > 0) {
      cpuSubBits.push(
        `可用内存 ${stats.freeMemGib.toFixed(0)}/${(stats.totalMemMib / 1024).toFixed(0)} GiB`,
      );
    }
    c2.appendChild(
      el("div", "compute-rail-sub", cpuSubBits.join(" · ") || `在线节点 ${stats.onlineHostsCount}/${stats.hosts.length} 台`),
    );
    rail.appendChild(c2);

    // 3. Shared Working Storage
    let writableUsedGib = 0;
    let writableTotalGib = 0;
    let writableFreeGib = 0;
    const perPoolFreeBits = [];
    for (const v of volInfo.writableVols) {
      const u = Number(v.usedGib) || 0;
      const t = Number(v.totalGib) || 0;
      const f = Math.max(0, t - u);
      writableUsedGib += u;
      writableTotalGib += t;
      writableFreeGib += f;
      const disp = parseStorageVolumeDisplay(v, v.mount || "");
      const compactName = disp.shortTitle.replace(/\s+(AI区|基因区)$/, "");
      perPoolFreeBits.push(`${compactName} 余 ${fmtStorageGib(f)}`);
    }
    const writablePct = writableTotalGib > 0 ? Math.round((writableUsedGib / writableTotalGib) * 100) : 0;

    const c3 = el("article", "compute-rail-card");
    const h3 = el("div", "compute-rail-head");
    h3.appendChild(el("span", "compute-rail-label", "共享工作存储"));
    h3.appendChild(
      el(
        "span",
        `badge ${writablePct >= 88 ? "badge-warn" : "badge-ok"}`,
        writableTotalGib > 0 ? `已用 ${writablePct}%` : "只读挂载",
      ),
    );
    c3.appendChild(h3);
    c3.appendChild(
      el(
        "div",
        "compute-rail-val",
        volInfo.writableVols.length > 0 ? `可用 ${fmtStorageGib(writableFreeGib)}` : "暂无可写存储池",
      ),
    );
    const storSubBits = [...perPoolFreeBits];
    if (volInfo.archiveVols.length > 0 && storSubBits.length < 2) {
      storSubBits.push(`含 ${volInfo.archiveVols.length} 组冷归档池`);
    }
    c3.appendChild(
      el("div", "compute-rail-sub", storSubBits.join(" · ") || "跨节点共享工作存储与冷归档池"),
    );
    rail.appendChild(c3);

    // 4. Active Users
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
    h4.appendChild(el("span", "compute-rail-label", "当前活跃用户"));
    h4.appendChild(
      el("span", `badge ${users.length > 0 ? "badge-ok" : "badge-neutral"}`, users.length > 0 ? "实时统计" : "待同步"),
    );
    c4.appendChild(h4);
    c4.appendChild(
      el(
        "div",
        "compute-rail-val",
        users.length > 0 ? `${activeUsers.length} 人运行中 / ${users.length} 人` : "暂无用户记录",
      ),
    );
    const topCompName = topComp ? getUserDisplayParts(topComp).displayName : "";
    const topStorName = topStor ? getUserDisplayParts(topStor).displayName : "";
    const uSub = [
      topComp && ((topComp.aiVramUsedGib || 0) > 0 || (topComp.cpuCoresUsed || 0) >= 0.1)
        ? `算力最高: ${topCompName}`
        : "",
      topStor ? `存储最高: ${topStorName} (${fmtStorageGib(topStor.storageUsedGib)})` : "",
    ].filter(Boolean);
    const subWrap = el("div", "compute-rail-sub");
    subWrap.appendChild(el("span", "", uSub.join(" · ") || "跨节点实时汇总算力与存储用量"));
    if (cfg.costLedgerUrl) {
      subWrap.appendChild(el("span", "", " · "));
      const ledgerLink = el("a", "compute-inline-link", "账单 →");
      ledgerLink.href = cfg.costLedgerUrl;
      subWrap.appendChild(ledgerLink);
    }
    c4.appendChild(subWrap);
    rail.appendChild(c4);

    return rail;
  }

  function shortenLaunchLabel(rawLabel) {
    return String(rawLabel || "")
      .replace(/^选此池启动\s*/, "")
      .replace(/^启动\s*/, "")
      .trim();
  }

  function buildQuickLaunchRow(row, { forceEnableCpu = false } = {}) {
    const actions = Array.isArray(cfg.quickLaunch?.actions) ? cfg.quickLaunch.actions : [];
    if (!actions.length || (!forceEnableCpu && (!row.host?.ok || !row.partitionId))) return null;
    if (row.isInferenceService && row.freeCards <= 0) return null;
    const isGpuNode = row.discrete && row.discrete.length > 0;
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

  function renderHostSystemMeters(h, row) {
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

    const nodeId = h.nodeId || h.id || h.hostName || "";
    if (typeof h.cpuPct === "number") {
      addMeter(
        "物理 CPU 负载",
        row.hostCores > 0 ? `1m ${(h.load1 || 0).toFixed(1)} / ${row.hostCores}核 (${h.cpuPct.toFixed(0)}%)` : `${h.cpuPct.toFixed(1)}%`,
        h.cpuPct,
      );
    }
    if (h.memTotalMib > 0) {
      const usedMib = Math.max(0, h.memTotalMib - (h.memAvailMib || 0));
      const mPct = Math.round((usedMib / h.memTotalMib) * 100);
      addMeter("物理内存占用", `${(usedMib / 1024).toFixed(0)} / ${(h.memTotalMib / 1024).toFixed(0)} GiB (${mPct}%)`, mPct);
    }
    if (typeof h.diskUsedPct === "number") {
      addMeter("系统根分区", `${h.diskUsedPct.toFixed(1)}%`, h.diskUsedPct, 85);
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
    return sysGrid;
  }

  function renderAcceleratorHostCard(row) {
    const h = row.host;
    const nodeId = h.nodeId || h.id || h.hostName;
    const card = el(
      "article",
      [
        "compute-host-card",
        row.isWideHost ? "is-wide-host" : "is-std-host",
        row.freeCards > 0 && !row.isInferenceService ? "has-free-gpu" : "",
        row.freeCards === 0 && row.holdCards > 0 ? "has-hold-gpu" : "",
      ]
        .filter(Boolean)
        .join(" "),
    );

    // Zone 1: Aligned 2-Line Header (Node ID + Hardware Spec + Status Badge | Partition Meta + Quick Launch)
    const head = el("div", "compute-host-head");

    const topLine = el("div", "compute-host-head-top");
    const titleGroup = el("div", "compute-node-top");
    titleGroup.appendChild(el("span", `dot ${stateDotTone(h.state)}`.trim()));
    const nodeTitleEl = el("strong", "compute-node-title compute-mono", nodeId);
    if (h.ip && h.ip !== MASKED_IP_LABEL) {
      nodeTitleEl.title = `${nodeId} · ${h.ip}`;
    }
    titleGroup.appendChild(nodeTitleEl);
    const hwSpec = buildAcceleratorSpecSummary(row.discrete);
    if (hwSpec) {
      titleGroup.appendChild(el("span", "compute-hw-spec", hwSpec));
    }
    topLine.appendChild(titleGroup);
    topLine.appendChild(el("span", `badge ${row.statusTone}`, row.statusText));
    head.appendChild(topLine);

    const metaBar = el("div", "compute-host-meta-bar");
    const metaLeft = el("div", "compute-node-sub");
    if (row.partitionId) {
      metaLeft.appendChild(el("span", "compute-mini-tag", row.partitionId));
    }
    if (row.slurmInfo.allocCores !== null && row.slurmInfo.totalCores !== null) {
      const drainSuffix = row.slurmInfo.isDrained
        ? row.isInferenceService
          ? " · 服务隔离"
          : " · 排空中"
        : "";
      metaLeft.appendChild(
        el(
          "span",
          "compute-mini-tag",
          `CPU ${row.slurmInfo.allocCores}/${row.slurmInfo.totalCores}核${drainSuffix}`,
        ),
      );
    }
    if (onLocateInfra && canLocateInfra && canLocateInfra(nodeId)) {
      const locBtn = el("button", "compute-inline-btn", "U位");
      locBtn.type = "button";
      locBtn.title = "在机房机柜物理立面图中定位该服务器";
      locBtn.addEventListener("click", () => onLocateInfra(nodeId));
      metaLeft.appendChild(locBtn);
    }
    metaBar.appendChild(metaLeft);

    const metaRight = el("div", "compute-host-actions-inline");
    const cardLaunchRow = buildQuickLaunchRow(row);
    if (cardLaunchRow) {
      metaRight.appendChild(cardLaunchRow);
    } else if (row.isInferenceService && cfg.llmDocUrl) {
      const apiBtn = el("a", "compute-inline-btn compute-launch-link", "API 文档 →");
      apiBtn.href = cfg.llmDocUrl;
      metaRight.appendChild(apiBtn);
    }
    if (metaRight.childNodes.length > 0) {
      metaBar.appendChild(metaRight);
    }
    head.appendChild(metaBar);
    card.appendChild(head);

    // Zone 2: Always-present Occupant / Workload Summary Strip (ensures slot matrices align across sibling cards)
    const occStrip = el("div", "compute-occupant-strip");
    const chips = el("div", "compute-chip-wrap");
    if (row.isInferenceService) {
      chips.appendChild(el("span", "badge badge-accent", row.liveServiceSummary));
    }
    const shownCpuForGpuOwner = new Set();
    for (const [uidKey, info] of row.holdByOwner.entries()) {
      const hasHostCpu = !row.activeByOwner.has(uidKey) && (info.cpuCores >= 0.5 || info.memGib >= 4);
      if (hasHostCpu) shownCpuForGpuOwner.add(uidKey);
      const cpuSuffix = hasHostCpu ? ` · CPU ${formatScopedCores(info.cpuCores)}核/${info.memGib.toFixed(0)}G` : "";
      const holdChip = el(
        "span",
        "badge badge-warn",
        `${info.label} · 低负载 ${info.cards}卡 / ${info.gib.toFixed(0)}G (${info.util.toFixed(0)}%)${cpuSuffix}`,
      );
      holdChip.title = "显存已分配但计算利用率 < 5%，可联系该用户确认是否释放";
      chips.appendChild(holdChip);
    }
    for (const [uidKey, info] of row.activeByOwner.entries()) {
      const hasHostCpu = !shownCpuForGpuOwner.has(uidKey) && (info.cpuCores >= 0.5 || info.memGib >= 4);
      const cpuSuffix = hasHostCpu ? ` · CPU ${formatScopedCores(info.cpuCores)}核/${info.memGib.toFixed(0)}G` : "";
      chips.appendChild(
        el(
          "span",
          "badge badge-neutral",
          `${info.label} · ${info.cards}卡 / ${info.gib.toFixed(0)}G (利用率 ${info.maxUtil.toFixed(0)}%)${cpuSuffix}`,
        ),
      );
    }
    for (const u of row.cpuHeavyUsers) {
      const uparts = getUserDisplayParts(u);
      const dispCores = typeof u.scopedCpuCores === "number" ? u.scopedCpuCores : u.cpuCoresUsed || 0;
      const dispMem = typeof u.scopedMemGib === "number" ? u.scopedMemGib : u.memUsedGib || 0;
      const uChip = el(
        "span",
        "badge badge-neutral",
        `${uparts.pairedLabel} · CPU ${formatScopedCores(dispCores)}核 / ${dispMem.toFixed(0)}G`,
      );
      if (u.usageScoped) {
        uChip.title = "仅统计本节点上的实时核数与内存（非全集群总计）";
      }
      chips.appendChild(uChip);
    }
    if (chips.childNodes.length > 0) {
      occStrip.appendChild(chips);
    } else {
      occStrip.appendChild(
        el("span", "compute-occupant-idle", "当前无活跃占用进程 · 全部卡位可直接申请"),
      );
    }
    card.appendChild(occStrip);

    // Zone 3: Single-line Summary + Crisp Evenly-Divisible Per-Slot Matrix
    const gpuBlock = el("div", "compute-gpu-block");
    const gHead = el("div", "compute-gpu-head");
    const vramUsedGib = (row.usedVramMib / 1024).toFixed(0);
    const vramTotGib = (row.totalVramMib / 1024).toFixed(0);
    const vramHostPct = row.totalVramMib > 0 ? Math.round((row.usedVramMib / row.totalVramMib) * 100) : 0;
    gHead.appendChild(
      el("span", "compute-mono-sub", `总显存 ${vramUsedGib} / ${vramTotGib} GiB (${vramHostPct}%)`),
    );
    gHead.appendChild(
      el(
        "span",
        "compute-mono-sub",
        `CPU ${typeof h.cpuPct === "number" ? `${h.cpuPct.toFixed(0)}%` : "--"} · 可用内存 ${row.freeMemGib.toFixed(0)}/${row.totalMemGib.toFixed(0)} GiB`,
      ),
    );
    gpuBlock.appendChild(gHead);

    const slotGrid = el("div", `compute-slot-grid ${row.isWideHost ? "is-slots-16" : "is-slots-8"}`);
    for (const g of row.discrete) {
      const rawVu = typeof g.memUsedMib === "number" ? g.memUsedMib : g.vramUsedMib;
      const rawVt = typeof g.memTotalMib === "number" ? g.memTotalMib : g.vramTotalMib;
      const hasVram = typeof rawVt === "number" && rawVt > 0 && typeof rawVu === "number";
      const vu = hasVram ? rawVu : 0;
      const vt = hasVram ? rawVt : 0;
      const vramPct = hasVram ? Math.min(100, Math.round((vu / vt) * 100)) : 0;
      const util = typeof g.utilPct === "number" ? Math.max(0, Math.min(100, g.utilPct)) : 0;
      const gState = g.state || "free";

      const hasLoadedService = gState === "service";
      const isReservedEmpty =
        gState === "reserved" || (row.isInferenceService && !hasLoadedService && row.slurmInfo.isDrained);
      const isIdle = gState === "free" && !isReservedEmpty;
      const isHold = gState === "hold";
      const isActiveRun = !hasLoadedService && !isReservedEmpty && !isIdle && !isHold;

      const prefix =
        g.vendor === "ppu" ? `PPU #${g.index}` : g.vendor === "ascend" ? `NPU #${g.index}` : `GPU #${g.index}`;
      const firstDetail = Array.isArray(g.ownerDetails) && g.ownerDetails.length > 0 ? g.ownerDetails[0] : null;
      const rawFirst = firstDetail
        ? String(firstDetail.serviceName || firstDetail.displayName || firstDetail.userId || "").trim()
        : (Array.isArray(g.owners) && g.owners.length > 0 ? String(g.owners[0]).trim() : "");
      const ownerParsed = firstDetail
        ? { displayName: rawFirst, label: rawFirst }
        : (rawFirst ? parseOwnerToken(rawFirst) : null);

      let tagTxt = "运行中";
      if (hasLoadedService) {
        tagTxt = rawFirst && !GENERIC_SERVICE_OWNERS.has(rawFirst) ? rawFirst : "公共服务";
      } else if (isReservedEmpty) {
        tagTxt = "预留空闲";
      } else if (isIdle) {
        tagTxt = "空闲";
      } else if (isHold) {
        tagTxt = ownerParsed?.displayName ? `${ownerParsed.displayName} · 低负载` : "低负载";
      } else if (ownerParsed?.displayName) {
        tagTxt = ownerParsed.displayName;
      }

      const tileTone = hasLoadedService
        ? "is-service"
        : isIdle
          ? "is-free"
          : isHold
            ? "is-hold"
            : isActiveRun
              ? "is-busy"
              : "is-reserved";

      const tile = el("div", `compute-slot-tile ${tileTone}`);

      const vramCompact = hasVram ? `${(vu / 1024).toFixed(1)}/${(vt / 1024).toFixed(0)}G` : "--";
      const utilCompact = typeof g.utilPct === "number" ? `${util.toFixed(0)}%` : "--";
      const tempTxt = typeof g.tempC === "number" ? `${g.tempC.toFixed(0)}°C` : "";

      const ownersFull = Array.isArray(g.ownerDetails) && g.ownerDetails.length > 0
        ? g.ownerDetails.map((d) => d.displayName || d.account).filter(Boolean)
        : Array.isArray(g.owners)
          ? g.owners.map((ow) => parseOwnerToken(ow).label).filter(Boolean)
          : [];
      tile.title = [
        `${prefix} · ${g.name || "Accelerator"}`,
        `显存 ${vramCompact} (${vramPct}%) · 利用率 ${utilCompact}${tempTxt ? ` · ${tempTxt}` : ""}`,
        !row.isInferenceService && ownersFull.length > 0 ? `占用: ${ownersFull.join(", ")}` : tagTxt,
      ].join(" | ");

      const sTop = el("div", "compute-slot-top");
      sTop.appendChild(el("span", "compute-slot-id", prefix));
      sTop.appendChild(el("span", "compute-slot-owner", tagTxt));
      tile.appendChild(sTop);

      const sMeta = el("div", "compute-slot-metrics");
      sMeta.appendChild(el("span", "", vramCompact));
      const utilChip = el(
        "span",
        `compute-slot-util ${isHold ? "is-hold" : isActiveRun ? "is-busy" : isIdle ? "is-free" : ""}`.trim(),
        `利用率 ${utilCompact}`,
      );
      sMeta.appendChild(utilChip);
      tile.appendChild(sMeta);

      const sBar = el("div", "cap-bar");
      const barFillCls = isHold ? "is-warn" : isIdle ? "is-ok" : "";
      const sFill = el("div", `cap-fill ${barFillCls}`.trim());
      sFill.style.width = `${isIdle ? 0 : Math.max(4, vramPct)}%`;
      sBar.appendChild(sFill);
      tile.appendChild(sBar);

      slotGrid.appendChild(tile);
    }
    gpuBlock.appendChild(slotGrid);
    card.appendChild(gpuBlock);

    // Zone 4: Bottom-aligned Collapsible Host OS & Local Storage Details
    const localVols = (h.storageVolumes || []).filter((v) => v.mount !== "/" && v.label !== ROOT_VOLUME_LABEL);
    const maxLocalPct = Math.max(
      Number(h.diskUsedPct) || 0,
      ...localVols.map((v) => Number(v.usedPct) || 0),
    );
    const hasHighDisk = maxLocalPct >= 85;
    const detailsEl = el("details", "compute-host-details");
    bindPersistentDetails(detailsEl, `host-meters-${nodeId}`, hasHighDisk);

    const uptimeStr = fmtUptime(h.uptimeSec);
    const ipPrefix = h.ip && h.ip !== MASKED_IP_LABEL ? h.ip : "";
    const summBits = [
      ipPrefix,
      `本地存储 ${1 + localVols.length} 卷${maxLocalPct > 0 ? ` (最高 ${maxLocalPct.toFixed(0)}%)` : ""}`,
      typeof h.tempC === "number" ? `${h.tempC.toFixed(0)}°C` : "",
      uptimeStr ? `在线 ${uptimeStr}` : "",
    ].filter(Boolean);
    const summ = el("summary", "compute-host-details-sum", summBits.join(" · "));
    if (hasHighDisk) {
      summ.appendChild(el("span", "badge badge-warn", "本地盘高水位"));
    }
    detailsEl.appendChild(summ);
    detailsEl.appendChild(renderHostSystemMeters(h, row));
    card.appendChild(detailsEl);

    return card;
  }

  function renderUnifiedAcceleratorStage(stats) {
    const allAccel = stats.hostRows.filter((r) => r.discrete.length > 0);
    if (allAccel.length === 0) return null;

    const filteredAccel = allAccel.filter((r) => {
      if (filterMode === "free") return r.freeCards > 0;
      if (filterMode === "hold") return r.holdCards > 0;
      return true;
    });

    const sec = el("section", "compute-card");
    const head = el("div", "compute-sec-head");
    const titleWrap = el("div", "");
    titleWrap.appendChild(
      el("h3", "section-title", `GPU / PPU 加速节点（${allAccel.length} 台 · ${stats.allCardsTotal} 卡）`),
    );
    titleWrap.appendChild(
      el(
        "p",
        "compute-sec-sub",
        "按可用卡数优先排列；单卡进度条表示显存占用率，右侧百分比为实时计算利用率。",
      ),
    );
    head.appendChild(titleWrap);

    const legend = el("div", "compute-slot-legend");
    const legItems = [
      { cls: "is-free", text: `空闲 (${stats.dispatchCardsFree})` },
      { cls: "is-busy", text: "运行中" },
      { cls: "is-hold", text: `低负载 ≤5% (${stats.dispatchCardsHold})` },
    ];
    if (stats.serviceCardsTotal > 0) {
      legItems.push({ cls: "is-service", text: `公共服务 (${stats.serviceCardsTotal})` });
    }
    for (const li of legItems) {
      const pill = el("span", "compute-legend-pill");
      pill.appendChild(el("span", `compute-legend-swatch ${li.cls}`));
      pill.appendChild(el("span", "", li.text));
      legend.appendChild(pill);
    }
    head.appendChild(legend);
    sec.appendChild(head);

    if (filteredAccel.length === 0) {
      const emptyBox = el(
        "div",
        "alert-empty",
        filterMode === "free"
          ? "当前暂无空闲加速卡，可切换至「低负载占卡」查看可协调释放的卡位，或使用下方 CPU 计算分区。"
          : "当前无低负载占显存卡位，所有已分配加速卡均处于正常计算状态。",
      );
      sec.appendChild(emptyBox);
      return sec;
    }

    const stdHosts = filteredAccel.filter((r) => !r.isWideHost);
    const wideHosts = filteredAccel.filter((r) => r.isWideHost);
    const stdColsClass =
      stdHosts.length >= 3 ? "has-std-3" : stdHosts.length === 2 ? "has-std-2" : "has-std-1";

    const grid = el("div", `compute-accel-hosts-grid ${stdColsClass}`);
    // Place standard 8-card hosts together so they form an exact aligned sibling row,
    // and place 16-card wide hosts in their own full-width 8x2 row (above if they have free cards, below otherwise).
    const wideWithFree = wideHosts.filter((r) => r.freeCards > 0);
    const wideWithoutFree = wideHosts.filter((r) => r.freeCards <= 0);
    for (const r of [...wideWithFree, ...stdHosts, ...wideWithoutFree]) {
      grid.appendChild(renderAcceleratorHostCard(r));
    }
    sec.appendChild(grid);
    return sec;
  }

  function renderCpuPartitionsSection(stats) {
    if (filterMode === "hold") return null;
    const cpuRows = stats.hostRows.filter((r) => r.discrete.length === 0);
    if (cpuRows.length === 0) return null;

    const groupsMap = new Map();
    for (const r of cpuRows) {
      const pid = r.partitionId || "cpu";
      if (!groupsMap.has(pid)) {
        groupsMap.set(pid, []);
      }
      groupsMap.get(pid).push(r);
    }

    const groupEntries = [...groupsMap.entries()].sort((a, b) => {
      const maxMemA = Math.max(...a[1].map((r) => r.totalMemGib || 0));
      const maxMemB = Math.max(...b[1].map((r) => r.totalMemGib || 0));
      return maxMemB - maxMemA;
    });

    const sec = el("section", "compute-card");
    const head = el("div", "compute-sec-head");
    const titleWrap = el("div", "");
    titleWrap.appendChild(
      el("h3", "section-title", `CPU 计算分区（${groupEntries.length} 个分区 · ${cpuRows.length} 台节点）`),
    );
    titleWrap.appendChild(
      el(
        "p",
        "compute-sec-sub",
        "按 Slurm 调度分区聚合展示队列可分配核数与节点物理可用内存；点击底部折叠栏可展开单机明细。",
      ),
    );
    head.appendChild(titleWrap);
    sec.appendChild(head);

    const partGrid = el("div", "compute-cpu-part-grid");
    for (const [pid, rows] of groupEntries) {
      const onlineRows = rows.filter((r) => r.host.ok);
      const totalCores = onlineRows.reduce((s, r) => s + r.hostCores, 0);
      const physFreeCores = onlineRows.reduce((s, r) => s + r.freeCores, 0);
      const totalMemGib = onlineRows.reduce((s, r) => s + r.totalMemGib, 0);
      const freeMemGib = onlineRows.reduce((s, r) => s + r.freeMemGib, 0);
      const usedMemGib = Math.max(0, totalMemGib - freeMemGib);
      const memUsedPct = totalMemGib > 0 ? Math.round((usedMemGib / totalMemGib) * 100) : 0;

      const coreCounts = rows.map((r) => r.hostCores).filter((n) => n > 0);
      const minNodeCores = coreCounts.length ? Math.min(...coreCounts) : 0;
      const maxNodeCores = coreCounts.length ? Math.max(...coreCounts) : 0;
      const maxNodeMemGib = Math.max(0, ...rows.map((r) => r.totalMemGib || 0));

      let slurmAlloc = 0;
      let slurmIdle = 0;
      let slurmTotal = 0;
      let hasSlurm = false;
      for (const r of onlineRows) {
        if (r.slurmInfo.allocCores !== null && r.slurmInfo.totalCores !== null) {
          slurmAlloc += r.slurmInfo.allocCores;
          slurmIdle += typeof r.slurmInfo.idleCores === "number"
            ? r.slurmInfo.idleCores
            : Math.max(0, r.slurmInfo.totalCores - r.slurmInfo.allocCores);
          slurmTotal += r.slurmInfo.totalCores;
          hasSlurm = true;
        }
      }
      const slurmFree = hasSlurm ? slurmIdle : null;
      const slurmAllocPct = hasSlurm && slurmTotal > 0 ? Math.round((slurmAlloc / slurmTotal) * 100) : 0;

      if (filterMode === "free" && physFreeCores < 4 && (slurmFree !== null && slurmFree < 4)) {
        continue;
      }

      const isHighMem = maxNodeMemGib >= 512 || pid.includes("epyc");
      const partTitle = isHighMem ? "大内存计算分区" : "标准并行计算分区";
      const coreRangeSpec =
        minNodeCores > 0 && maxNodeCores > 0
          ? minNodeCores === maxNodeCores
            ? `${maxNodeCores} 核`
            : `${minNodeCores}–${maxNodeCores} 核`
          : "";
      const memSpec =
        maxNodeMemGib >= 950 ? "1 TB 内存" : maxNodeMemGib > 0 ? `${Math.round(maxNodeMemGib)} GiB 内存` : "";

      const rowSet = new Set(rows);
      const extraRows = cpuRows.filter(
        (cand) => !rowSet.has(cand) && Array.isArray(cand.slurmInfo?.partitions) && cand.slurmInfo.partitions.includes(pid),
      );
      const sharedWithParts = [];
      for (const r of rows) {
        for (const pName of r.slurmInfo?.partitions || []) {
          if (pName && pName !== pid && !sharedWithParts.includes(pName)) {
            sharedWithParts.push(pName);
          }
        }
      }
      let overlapNote = "";
      if (extraRows.length > 0) {
        const allPartRows = [...rows, ...extraRows];
        const allOnline = allPartRows.filter((r) => r.host.ok);
        let fullSlurmAlloc = 0;
        let fullSlurmTotal = 0;
        let fullHasSlurm = allOnline.length > 0;
        for (const r of allOnline) {
          if (r.slurmInfo.allocCores !== null && r.slurmInfo.totalCores !== null) {
            fullSlurmAlloc += r.slurmInfo.allocCores;
            fullSlurmTotal += r.slurmInfo.totalCores;
          } else {
            fullHasSlurm = false;
          }
        }
        overlapNote = fullHasSlurm && fullSlurmTotal > 0
          ? `-p ${pid} 含全池 ${allPartRows.length} 台（空闲 ${Math.max(0, fullSlurmTotal - fullSlurmAlloc)} / ${fullSlurmTotal} 核）`
          : `-p ${pid} 含全池 ${allPartRows.length} 台节点`;
      } else if (sharedWithParts.length > 0) {
        overlapNote = `同时纳入 -p ${sharedWithParts.join("/")}`;
      }

      const specSummary = [
        extraRows.length > 0 ? `${onlineRows.length}/${rows.length} 台本组在线` : `${onlineRows.length}/${rows.length} 台在线`,
        coreRangeSpec ? `单机 ${coreRangeSpec}` : "",
        memSpec,
        overlapNote,
      ]
        .filter(Boolean)
        .join(" · ");

      const pCard = el("article", "compute-part-card");

      // Zone 1: Aligned Partition Header
      const pHead = el("div", "compute-host-head");
      const pTop = el("div", "compute-host-head-top");
      const pTitleRow = el("div", "compute-node-top");
      pTitleRow.appendChild(el("span", `dot ${onlineRows.length === rows.length ? "up" : "warn"}`));
      pTitleRow.appendChild(el("strong", "compute-node-title", partTitle));
      pTitleRow.appendChild(el("span", "compute-mini-tag", pid));
      pTop.appendChild(pTitleRow);

      const launchRow = buildQuickLaunchRow(
        { host: { ok: onlineRows.length > 0, nodeId: "" }, discrete: [], partitionId: pid, isInferenceService: false },
        { forceEnableCpu: onlineRows.length > 0 },
      );
      if (launchRow) {
        pTop.appendChild(launchRow);
      }
      pHead.appendChild(pTop);

      const pMetaBar = el("div", "compute-host-meta-bar");
      pMetaBar.appendChild(el("span", "compute-mono-sub", specSummary));
      pHead.appendChild(pMetaBar);
      pCard.appendChild(pHead);

      // Zone 2: Aligned 2-Column Capacity Metrics (Slurm Queue Cores vs Physical Available Memory)
      const metricsBox = el("div", "compute-part-metrics-grid");

      const m1 = el("div", "compute-part-metric-tile");
      const m1Top = el("div", "compute-meter-meta");
      m1Top.appendChild(el("span", "", "队列可分配核数"));
      m1Top.appendChild(
        el(
          "strong",
          "compute-mono",
          hasSlurm ? `空闲 ${slurmFree} / ${slurmTotal} 核` : `物理余 ~${physFreeCores} / ${totalCores} 核`,
        ),
      );
      m1.appendChild(m1Top);
      const m1Bar = el("div", "cap-bar");
      const m1Pct = hasSlurm ? slurmAllocPct : totalCores > 0 ? Math.round(((totalCores - physFreeCores) / totalCores) * 100) : 0;
      const m1Fill = el("div", `cap-fill ${m1Pct >= 92 ? "is-danger" : m1Pct >= 82 ? "is-warn" : ""}`.trim());
      m1Fill.style.width = `${Math.max(0, Math.min(100, m1Pct))}%`;
      m1Bar.appendChild(m1Fill);
      m1.appendChild(m1Bar);
      m1.appendChild(
        el(
          "div",
          "compute-mono-sub",
          hasSlurm
            ? `${extraRows.length > 0 ? `本组 ${rows.length} 台` : ""}已分配 ${slurmAlloc} 核 (${slurmAllocPct}%) · 物理空闲 ~${physFreeCores} 核`
            : `总计 ${totalCores} 物理核心`,
        ),
      );
      metricsBox.appendChild(m1);

      const m2 = el("div", "compute-part-metric-tile");
      const m2Top = el("div", "compute-meter-meta");
      m2Top.appendChild(el("span", "", "节点物理可用内存"));
      m2Top.appendChild(
        el("strong", "compute-mono", `可用 ${freeMemGib.toFixed(0)} / ${totalMemGib.toFixed(0)} GiB`),
      );
      m2.appendChild(m2Top);
      const m2Bar = el("div", "cap-bar");
      const m2Fill = el("div", `cap-fill ${memUsedPct >= 92 ? "is-danger" : memUsedPct >= 82 ? "is-warn" : ""}`.trim());
      m2Fill.style.width = `${Math.max(0, Math.min(100, memUsedPct))}%`;
      m2Bar.appendChild(m2Fill);
      m2.appendChild(m2Bar);
      m2.appendChild(
        el(
          "div",
          "compute-mono-sub",
          `${extraRows.length > 0 ? `本组 ${rows.length} 台` : ""}已用 ${usedMemGib.toFixed(0)} GiB (${memUsedPct}%)`,
        ),
      );
      metricsBox.appendChild(m2);

      pCard.appendChild(metricsBox);

      // Zone 3: Always-present Active Users Strip (scoped strictly to this node group)
      const occStrip = el("div", "compute-occupant-strip");
      const partHostKeys = new Set();
      for (const r of rows) {
        const nh = r.host || {};
        for (const k of [nh.nodeId, nh.id, nh.hostName, nh.collectorHost]) {
          if (k) partHostKeys.add(k);
        }
      }
      const scopedUsers = [];
      for (const u of stats.users || []) {
        const usage = getUserScopeUsage(u, partHostKeys);
        if (!usage.matched || (usage.cpuCores < 1 && usage.memGib < 8)) continue;
        scopedUsers.push({ user: u, cpuCores: usage.cpuCores, memGib: usage.memGib, scoped: usage.scoped });
      }
      scopedUsers.sort((a, b) => b.cpuCores - a.cpuCores || b.memGib - a.memGib);

      if (scopedUsers.length > 0) {
        const uChips = el("div", "compute-chip-wrap");
        for (const item of scopedUsers.slice(0, 5)) {
          const uparts = getUserDisplayParts(item.user);
          const chip = el(
            "span",
            "badge badge-neutral",
            `${uparts.pairedLabel} · ${formatScopedCores(item.cpuCores)}核 / ${Math.round(item.memGib)}G`,
          );
          chip.title = item.scoped
            ? "仅统计本组节点上的实时核数与内存（非全集群总计）"
            : "当前快照缺少单节点明细，暂展示全集群合计";
          uChips.appendChild(chip);
        }
        occStrip.appendChild(uChips);
      } else {
        occStrip.appendChild(el("span", "compute-occupant-idle", "当前无高负载作业进程"));
      }
      pCard.appendChild(occStrip);

      // Zone 4: Collapsible Per-Node Compact Table
      const sortedNodes = [...rows].sort((a, b) =>
        String(a.host.nodeId || a.host.id || "").localeCompare(String(b.host.nodeId || b.host.id || ""), "en", {
          numeric: true,
        }),
      );
      const anyNodeAlert = sortedNodes.some((r) => {
        if (!r.host.ok) return true;
        const maxDisk = Math.max(
          Number(r.host.diskUsedPct) || 0,
          ...(r.host.storageVolumes || []).map((v) => Number(v.usedPct) || 0),
        );
        return maxDisk >= 88;
      });

      const detailsEl = el("details", "compute-host-details");
      bindPersistentDetails(detailsEl, `cpu-part-${pid}`, anyNodeAlert);
      detailsEl.appendChild(
        el(
          "summary",
          "compute-host-details-sum",
          extraRows.length > 0
            ? `展开 ${rows.length} 台本组节点队列分配、物理负载与本地存储明细`
            : `展开 ${rows.length} 台节点队列分配、物理负载与本地存储明细`,
        ),
      );

      const tblWrap = el("div", "compute-table-scroll");
      const tbl = el("table", "compute-table compute-compact-node-table");
      const thead = el("thead");
      const hr = el("tr");
      for (const col of ["节点", "队列已分配", "物理 CPU 负载", "可用内存", "本地盘最高水位"]) {
        hr.appendChild(el("th", "", col));
      }
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tbody = el("tbody");
      for (const r of sortedNodes) {
        const nh = r.host;
        const nid = nh.nodeId || nh.id || nh.hostName;
        const tr = el("tr", "");

        const tdN = el("td", "");
        const nLine = el("div", "compute-node-top");
        nLine.appendChild(el("span", `dot ${stateDotTone(nh.state)}`.trim()));
        nLine.appendChild(el("strong", "compute-mono", nid));
        if (onLocateInfra && canLocateInfra && canLocateInfra(nid)) {
          const locBtn = el("button", "compute-inline-btn", "U位");
          locBtn.type = "button";
          locBtn.addEventListener("click", () => onLocateInfra(nid));
          nLine.appendChild(locBtn);
        }
        tdN.appendChild(nLine);
        tr.appendChild(tdN);

        const tdS = el("td", "compute-mono");
        tdS.textContent =
          r.slurmInfo.allocCores !== null && r.slurmInfo.totalCores !== null
            ? `${r.slurmInfo.allocCores}/${r.slurmInfo.totalCores} 核 (${r.slurmInfo.state || "online"})`
            : r.slurmText || pid;
        tr.appendChild(tdS);

        const tdC = el("td", "compute-mono");
        tdC.textContent =
          typeof nh.cpuPct === "number"
            ? `${nh.cpuPct.toFixed(0)}% (余 ~${r.freeCores}/${r.hostCores} 核)`
            : "--";
        tr.appendChild(tdC);

        const tdM = el("td", "compute-mono");
        tdM.textContent =
          r.totalMemGib > 0 ? `${r.freeMemGib.toFixed(0)} / ${r.totalMemGib.toFixed(0)} GiB` : "--";
        tr.appendChild(tdM);

        const localVols = (nh.storageVolumes || []).filter((v) => v.mount !== "/" && v.label !== ROOT_VOLUME_LABEL);
        let topDiskLabel = typeof nh.diskUsedPct === "number" ? `/ (${nh.diskUsedPct.toFixed(0)}%)` : "--";
        let topDiskPct = Number(nh.diskUsedPct) || 0;
        for (const lv of localVols) {
          const vp = Number(lv.usedPct) || 0;
          if (vp >= topDiskPct) {
            topDiskPct = vp;
            topDiskLabel = `${lv.mount || lv.label} (${vp.toFixed(0)}%)`;
          }
        }
        const tdD = el("td", "compute-mono");
        tdD.appendChild(
          el(
            "span",
            topDiskPct >= 85 ? "badge badge-warn" : "compute-mono-sub",
            topDiskLabel,
          ),
        );
        tr.appendChild(tdD);
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      tblWrap.appendChild(tbl);
      detailsEl.appendChild(tblWrap);
      pCard.appendChild(detailsEl);

      partGrid.appendChild(pCard);
    }

    if (partGrid.childNodes.length === 0) return null;
    sec.appendChild(partGrid);
    return sec;
  }

  function normalizeStorageGuidance(v, isHighActive) {
    const raw = String(v?.guidance || "").trim();
    if (raw) return raw;
    return isHighActive
      ? "当前容量水位较高：建议仅用于既有项目目录增量写入；大体积新增数据请优先存放至主工作存储池。"
      : "空间充裕（首选写入）：建议新建项目目录、大规模数据集与计算检查点优先存放于此。";
  }

  function renderStorageGuidanceSection(volInfo) {
    if (volInfo.poolVols.length === 0 && volInfo.highScratch.length === 0) return null;
    const sec = el("section", "compute-card");
    const head = el("div", "compute-sec-head");
    const titleWrap = el("div", "");
    titleWrap.appendChild(el("h3", "section-title", "共享存储与冷归档池"));
    titleWrap.appendChild(
      el(
        "p",
        "compute-sec-sub",
        "上方为跨节点可读写共享工作存储池，下方汇总全网只读挂载的冷归档存储池。",
      ),
    );
    head.appendChild(titleWrap);

    const writableFreeGib = volInfo.writableVols.reduce(
      (acc, v) => acc + Math.max(0, (Number(v.totalGib) || 0) - (Number(v.usedGib) || 0)),
      0,
    );
    if (writableFreeGib > 0) {
      head.appendChild(el("span", "badge badge-ok", `共享池可用总空间 ${fmtStorageGib(writableFreeGib)}`));
    }
    sec.appendChild(head);

    // 1. Aligned 2-Column Active Writable Storage Cards
    if (volInfo.writableVols.length > 0) {
      const grid = el("div", "compute-storage-grid is-writable-hero");
      for (const v of volInfo.writableVols) {
        const usedGib = Number(v.usedGib) || 0;
        const totalGib = Number(v.totalGib) || 0;
        const usedPct = Number(v.usedPct) || 0;
        const freeGib = Math.max(0, totalGib - usedGib);
        const isHighActive = v.poolRole === "bio_active" || usedPct >= 82;

        const disp = parseStorageVolumeDisplay(v, v.mount || "");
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
        if (displayMount) pMountRow.appendChild(el("span", "compute-mono-sub", `挂载路径 ${displayMount}`));
        if (disp.onlineTag) pMountRow.appendChild(el("span", "badge badge-neutral", disp.onlineTag));
        if (disp.healthTag) pMountRow.appendChild(el("span", "badge badge-warn", disp.healthTag));
        pLeft.appendChild(pMountRow);
        pHead.appendChild(pLeft);

        const roleBadge =
          v.poolRole === "ai_primary"
            ? ["badge-ok", "首选写入"]
            : isHighActive
              ? ["badge-warn", "高水位限写"]
              : ["badge-ok", "可读写"];
        pHead.appendChild(el("span", `badge ${roleBadge[0]}`, roleBadge[1]));
        card.appendChild(pHead);

        card.appendChild(el("div", "compute-pool-free", `可用空间 ${fmtStorageGib(freeGib)}`));

        const meterMeta = el("div", "compute-meter-meta");
        meterMeta.appendChild(el("span", "", `已用 ${fmtStorageGib(usedGib)} / ${fmtStorageGib(totalGib)}`));
        meterMeta.appendChild(el("strong", "", `${usedPct.toFixed(1)}%`));
        card.appendChild(meterMeta);

        const bar = el("div", "cap-bar");
        const isDanger = usedPct >= 92;
        const isWarn = isHighActive || usedPct >= 82 || Boolean(disp.healthTag);
        const fill = el("div", `cap-fill ${isDanger ? "is-danger" : isWarn ? "is-warn" : "is-ok"}`.trim());
        fill.style.width = `${Math.max(0, Math.min(100, usedPct)).toFixed(1)}%`;
        bar.appendChild(fill);
        card.appendChild(bar);

        card.appendChild(el("p", "compute-pool-guidance", normalizeStorageGuidance(v, isHighActive)));
        grid.appendChild(card);
      }
      sec.appendChild(grid);
    }

    // 2. Compact Read-Only Cold Archive Bar
    if (volInfo.archiveVols.length > 0) {
      const archBar = el("div", "compute-ro-archive-bar");
      const archLeft = el("div", "compute-ro-archive-left");
      archLeft.appendChild(el("span", "badge badge-neutral", "只读冷归档池"));
      for (const v of volInfo.archiveVols) {
        const usedGib = Number(v.usedGib) || 0;
        const totalGib = Number(v.totalGib) || 0;
        const usedPct = Number(v.usedPct) || 0;
        const freeGib = Math.max(0, totalGib - usedGib);
        const disp = parseStorageVolumeDisplay(v, v.mount || "");
        const chip = el("span", "compute-ro-chip");
        chip.title = `${disp.fullLabel} (${disp.mountPath || v.mount || ""}) · 已用 ${fmtStorageGib(usedGib)} / ${fmtStorageGib(totalGib)} · 剩余 ${fmtStorageGib(freeGib)}`;
        chip.appendChild(el("strong", "", disp.shortTitle));
        chip.appendChild(el("span", "compute-mono-sub", `${usedPct.toFixed(0)}% (余 ${fmtStorageGib(freeGib)})`));
        if (disp.onlineTag) chip.appendChild(el("span", "badge badge-neutral", disp.onlineTag));
        if (disp.healthTag) chip.appendChild(el("span", "badge badge-warn", disp.healthTag));
        archLeft.appendChild(chip);
      }
      archBar.appendChild(archLeft);

      const archLink = el("a", "compute-inline-link", "检索数据与归档目录 →");
      archLink.href = "/archive-search/";
      archBar.appendChild(archLink);
      sec.appendChild(archBar);
    }

    // 3. High-Watermark Node Local Scratch Warning Strip
    if (volInfo.highScratch.length > 0) {
      const strip = el("div", "compute-scratch-strip");
      strip.setAttribute("role", "status");
      strip.appendChild(el("span", "badge badge-warn", `节点本地盘高水位 (${volInfo.highScratch.length})`));
      for (const v of volInfo.highScratch) {
        const freeGib = Math.max(0, (Number(v.totalGib) || 0) - (Number(v.usedGib) || 0));
        const inner = stripRedundantHostPrefix(v.label, v.hostName);
        const rawTag =
          v.hostName && inner.startsWith("/")
            ? `${v.hostName}:${inner}`
            : v.hostName
              ? `${v.hostName}:${v.mount || inner}`
              : inner;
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
        el("span", "compute-muted", "请及时将长期留存数据迁移至共享存储池或提交冷归档，避免本地盘写满影响作业运行。"),
      );
      sec.appendChild(strip);
    }
    return sec;
  }

  function renderCollapsibleFoundationStrip(services) {
    if (!Array.isArray(services) || services.length === 0) return null;
    const okCnt = services.filter((s) => s.ok).length;
    const allOk = okCnt === services.length;

    const detailsEl = el("details", "compute-card compute-infra-details");
    bindPersistentDetails(detailsEl, "foundation-services-strip", !allOk);

    const summ = el("summary", "compute-infra-summary");
    const left = el("div", "compute-infra-sum-left");
    left.appendChild(el("span", `dot ${allOk ? "up" : "warn"}`));
    left.appendChild(el("strong", "", "集群基础服务状态"));
    left.appendChild(
      el("span", `badge ${allOk ? "badge-ok" : "badge-warn"}`, `${okCnt}/${services.length} 正常`),
    );
    for (const svc of services) {
      const shortName = String(svc.name || svc.id || "").split("(")[0].trim();
      const pill = el("span", "compute-mini-tag", shortName);
      left.appendChild(pill);
    }
    summ.appendChild(left);
    summ.appendChild(el("span", "compute-muted", "展开服务详情 ▾"));
    detailsEl.appendChild(summ);

    const grid = el("div", "compute-services-grid compute-infra-body");
    for (const svc of services) {
      const card = el("article", "compute-svc-item");
      const top = el("div", "compute-svc-top");
      const nWrap = el("div", "compute-svc-name-wrap");
      nWrap.appendChild(el("span", `dot ${stateDotTone(svc.state)}`.trim()));
      nWrap.appendChild(el("strong", "compute-svc-name", svc.name || svc.id));
      top.appendChild(nWrap);
      top.appendChild(el("span", `badge ${stateBadgeTone(svc.state)}`, stateLabelZh(svc.state)));
      card.appendChild(top);

      if (svc.summary) {
        card.appendChild(el("div", "compute-svc-summary", svc.summary));
      }

      const metrics = svc.metrics && typeof svc.metrics === "object" ? Object.entries(svc.metrics) : [];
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
    detailsEl.appendChild(grid);
    return detailsEl;
  }

  function render() {
    if (!rootEl || !enabled) return;
    const prevScrollLefts = Array.from(rootEl.querySelectorAll(".compute-table-scroll")).map(
      (n) => n.scrollLeft,
    );

    const container = el("div", "container compute-container");

    if (!payload || !payload.available || !payload.snapshot) {
      container.appendChild(renderHeaderBar(null));
      const emptyCard = el("section", "compute-card");
      emptyCard.appendChild(
        el(
          "div",
          "alert-empty",
          payload && payload.error
            ? `正在等待集群状态采集同步（${payload.error}）`
            : "正在加载计算与存储资源状态…",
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

    container.appendChild(renderHeaderBar(stats));

    const myEl = renderPersonalSpotlight(stats);
    if (myEl) container.appendChild(myEl);

    container.appendChild(renderTopMetricRail(stats, volInfo));

    const accelEl = renderUnifiedAcceleratorStage(stats);
    if (accelEl) container.appendChild(accelEl);

    const cpuPartEl = renderCpuPartitionsSection(stats);
    if (cpuPartEl) container.appendChild(cpuPartEl);

    const storEl = renderStorageGuidanceSection(volInfo);
    if (storEl) container.appendChild(storEl);

    const svcEl = renderCollapsibleFoundationStrip(snap.foundationServices);
    if (svcEl) container.appendChild(svcEl);

    rootEl.replaceChildren(container);
    const nextScrollEls = rootEl.querySelectorAll(".compute-table-scroll");
    nextScrollEls.forEach((n, idx) => {
      if (prevScrollLefts[idx] > 0) {
        n.scrollLeft = prevScrollLefts[idx];
      }
    });
    lastRenderedSig = `${computePayloadSig(payload)}|filter:${filterMode}`;
    dirtyWhileHidden = false;
  }

  return {
    configure,
    setViewer,
    updateData,
    touchSyncAge,
    notifyShown,
    isEnabled: () => enabled,
  };
}
