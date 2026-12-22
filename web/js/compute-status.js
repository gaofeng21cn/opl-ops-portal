import { renderUnifiedAcceleratorStage } from "./compute/accel-stage.js?v=20261223v1";
import { renderCpuPartitionsSection } from "./compute/cpu-partitions.js?v=20261223v1";
import {
  renderCollapsibleFoundationStrip,
  renderHeaderBar,
  renderPersonalSpotlight,
  renderTopMetricRail,
} from "./compute/services-strip.js?v=20261223v1";
import {
  analyzeCluster,
  computePayloadSig,
  dedupeVolumes,
  normalizeUserKey,
} from "./compute/state.js?v=20261223v1";
import { renderStorageGuidanceSection } from "./compute/storage-panel.js?v=20261223v1";
import { el } from "./cost/format.js?v=20261223v1";
import { formatDurationSince } from "./format.js?v=20261223v1";
import { effectiveTheme, onThemeChange } from "./theme.js?v=20261223v1";

const COMPUTE_VIEW_STORAGE_KEY = "opl_compute_view_mode";
const COMPUTE_3D_ENTRY_SRC = "web/compute-3d/index.html?v=20261223v1";

function resolveInitialComputeViewMode() {
  try {
    const qs = new URLSearchParams(window.location.search);
    const qView = (qs.get("computeView") || qs.get("view") || "").trim().toLowerCase();
    if (qView === "3d" || qView === "2d") return qView;
    const saved = (localStorage.getItem(COMPUTE_VIEW_STORAGE_KEY) || "").trim().toLowerCase();
    if (saved === "3d") return "3d";
  } catch (_e) {
    // ignore storage/URL errors
  }
  return "2d";
}

export function createComputeStatusView({ onLocateInfra, canLocateInfra } = {}) {
  const rootEl = document.getElementById("view-compute");
  let cfg = {};
  let enabled = false;
  let payload = null;
  let viewerOverride = null;
  let filterMode = "all";
  let viewMode = resolveInitialComputeViewMode();
  let lastRenderedSig = "";
  let dirtyWhileHidden = false;
  let ageTickTimer = null;
  let unsubTheme = null;
  let msgBound = false;
  const openDetailsIds = new Set();

  // Persistent DOM shell so the 3D WebGL iframe is NEVER detached/reloaded across filter clicks or 15s polls
  let shellEl = null;
  let topSlotEl = null;
  let body2dSlotEl = null;
  let stage3dSlotEl = null;
  let iframe3dEl = null;
  let footerSlotEl = null;

  function ensurePersistentShell() {
    if (shellEl && rootEl && shellEl.parentElement === rootEl) return;
    shellEl = el("div", "container compute-container");
    topSlotEl = el("div", "compute-slot-stack");
    body2dSlotEl = el("div", "compute-slot-stack");
    stage3dSlotEl = el("section", "compute-card compute-3d-card");
    stage3dSlotEl.hidden = true;
    footerSlotEl = el("div", "compute-slot-stack");
    shellEl.append(topSlotEl, body2dSlotEl, stage3dSlotEl, footerSlotEl);
    if (rootEl) rootEl.replaceChildren(shellEl);
  }

  function resolveViewerUsername() {
    try {
      const qsMe = new URLSearchParams(window.location.search).get("me");
      if (qsMe && qsMe.trim()) return normalizeUserKey(qsMe);
    } catch (_e) {}
    if (viewerOverride && viewerOverride.username) return normalizeUserKey(viewerOverride.username);
    const bootViewer = window.__OPL_PORTAL_BOOT__?.viewer;
    return bootViewer && bootViewer.username ? normalizeUserKey(bootViewer.username) : "";
  }

  function collectLocatableNodeIds(snap) {
    if (typeof canLocateInfra !== "function" || !snap || !Array.isArray(snap.nodes)) return [];
    const ids = [];
    for (const h of snap.nodes) {
      const id = h && (h.nodeId || h.id || h.hostName);
      if (id && canLocateInfra(id)) ids.push(String(id));
    }
    return ids;
  }

  function build3dSyncState() {
    return {
      source: "opl-compute-portal",
      type: "opl-compute-sync",
      payload,
      cfg,
      viewer: { username: resolveViewerUsername() },
      theme: effectiveTheme(),
      filterMode,
      locatableNodeIds: collectLocatableNodeIds(payload?.snapshot),
    };
  }

  function sync3dFrameState() {
    const syncState = build3dSyncState();
    window.__OPL_COMPUTE_3D_BOOT__ = syncState;
    if (iframe3dEl && iframe3dEl.contentWindow) {
      try {
        iframe3dEl.contentWindow.postMessage(syncState, window.location.origin);
      } catch (_e) {
        // ignore pre-boot frame state
      }
    }
  }

  function ensure3dStageMounted() {
    ensurePersistentShell();
    sync3dFrameState();
    if (iframe3dEl) return;

    const head = el("div", "compute-3d-head");
    const left = el("div", "compute-3d-head-left");
    left.appendChild(el("h3", "section-title", "微缩超算科研大厅 · 3D 实时算力沙盘"));
    left.appendChild(
      el(
        "span",
        "compute-muted",
        "拖拽旋转 · 滚轮缩放 · 点击卡槽可一键启动工作台或定位物理 U位 · 点击小人查看跨节点资源星座连线",
      ),
    );
    head.appendChild(left);
    stage3dSlotEl.appendChild(head);

    const frameWrap = el("div", "compute-3d-frame-wrap");
    const frame = document.createElement("iframe");
    frame.className = "compute-3d-frame";
    frame.title = "微缩超算科研大厅 3D 算力沙盘";
    frame.loading = "eager";
    frame.src = COMPUTE_3D_ENTRY_SRC;
    frame.addEventListener("load", () => {
      sync3dFrameState();
    });
    frameWrap.appendChild(frame);
    stage3dSlotEl.appendChild(frameWrap);
    iframe3dEl = frame;
  }

  function ensureBridgeListeners() {
    if (!unsubTheme) {
      unsubTheme = onThemeChange(() => {
        if (iframe3dEl) sync3dFrameState();
      });
    }
    if (!msgBound) {
      msgBound = true;
      window.addEventListener("message", (ev) => {
        if (!enabled || ev.origin !== window.location.origin) return;
        const data = ev.data;
        if (!data || data.source !== "opl-compute-3d") return;
        if (data.type === "opl-compute-ready") {
          sync3dFrameState();
        } else if (data.type === "opl-locate-infra" && data.nodeId && typeof onLocateInfra === "function") {
          onLocateInfra(String(data.nodeId));
        } else if (
          data.type === "opl-set-filter" &&
          (data.filterMode === "all" || data.filterMode === "free" || data.filterMode === "hold")
        ) {
          setFilterMode(data.filterMode);
        }
      });
    }
  }

  function computeLiveStaleState() {
    if (!payload || !payload.available) return { isStale: false, ageSec: null };
    const domComp = payload.snapshot?.domains?.compute;
    if (domComp && domComp.status === "stale") {
      return { isStale: true, ageSec: typeof domComp.ageSec === "number" ? domComp.ageSec : payload.age_sec ?? null };
    }
    const threshold = Number(domComp?.staleAfterSec || payload.stale_threshold_sec) || 600;
    const tsRaw = domComp?.collectedAt || payload.collected_at;
    if (tsRaw) {
      const ts = Date.parse(tsRaw);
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
    if (!payload) return { cls: "badge badge-neutral cost-sync-badge", text: "正在读取快照…", dot: "" };
    if (!payload.available) return { cls: "badge badge-warn cost-sync-badge", text: "状态数据准备中", dot: "warn" };
    const { isStale, ageSec } = computeLiveStaleState();
    if (isStale) {
      const mins = typeof ageSec === "number" ? Math.round(ageSec / 60) : "--";
      return { cls: "badge badge-bad cost-sync-badge", text: `数据延迟 ${mins} 分钟`, dot: "down" };
    }
    const tsRaw = payload.snapshot?.domains?.compute?.collectedAt || payload.collected_at;
    const ageText = tsRaw ? formatDurationSince(tsRaw) : "";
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
    if (spec.dot) children.push(el("span", `dot ${spec.dot}`));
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

  function bindPersistentDetails(detailsEl, persistId, defaultOpen = false) {
    detailsEl.dataset.persistId = persistId;
    if (openDetailsIds.has(persistId) || defaultOpen) detailsEl.open = true;
    detailsEl.addEventListener("toggle", () => {
      if (detailsEl.open) openDetailsIds.add(persistId);
      else openDetailsIds.delete(persistId);
    });
  }

  function setFilterMode(nextMode) {
    if (filterMode === nextMode) return;
    filterMode = nextMode;
    render();
  }

  function setViewMode(nextMode) {
    if (nextMode !== "2d" && nextMode !== "3d") return;
    if (viewMode === nextMode) return;
    viewMode = nextMode;
    try {
      localStorage.setItem(COMPUTE_VIEW_STORAGE_KEY, nextMode);
    } catch (_e) {
      // ignore storage quota errors
    }
    render();
  }

  function render() {
    if (!rootEl || !enabled) return;
    ensurePersistentShell();
    ensureBridgeListeners();

    const prevScrollLefts = Array.from(body2dSlotEl.querySelectorAll(".compute-table-scroll")).map(
      (n) => n.scrollLeft,
    );
    const syncBadgeSpec = getSyncBadgeSpec();

    if (!payload || !payload.available || !payload.snapshot) {
      const topNodes = [
        renderHeaderBar({
          cfg,
          stats: null,
          filterMode,
          viewMode,
          syncBadgeSpec,
          onSetFilterMode: setFilterMode,
          onSetViewMode: setViewMode,
        }),
      ];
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
      topNodes.push(emptyCard);
      topSlotEl.replaceChildren(...topNodes);
      body2dSlotEl.replaceChildren();
      body2dSlotEl.hidden = true;
      stage3dSlotEl.hidden = true;
      footerSlotEl.replaceChildren();
      lastRenderedSig = `${computePayloadSig(payload)}|filter:${filterMode}|view:${viewMode}`;
      dirtyWhileHidden = false;
      return;
    }

    const snap = payload.snapshot;
    const stats = analyzeCluster(snap, cfg, resolveViewerUsername());
    const volInfo = dedupeVolumes(snap);
    const viewOpts = {
      cfg,
      filterMode,
      bindPersistentDetails,
      onLocateInfra,
      canLocateInfra,
    };

    const topNodes = [
      renderHeaderBar({
        cfg,
        stats,
        filterMode,
        viewMode,
        syncBadgeSpec,
        onSetFilterMode: setFilterMode,
        onSetViewMode: setViewMode,
      }),
    ];
    const myEl = renderPersonalSpotlight(stats, cfg);
    if (myEl) topNodes.push(myEl);
    topNodes.push(renderTopMetricRail(stats, volInfo, cfg));
    topSlotEl.replaceChildren(...topNodes);

    if (viewMode === "3d") {
      body2dSlotEl.hidden = true;
      body2dSlotEl.replaceChildren();
      stage3dSlotEl.hidden = false;
      ensure3dStageMounted();
      sync3dFrameState();
    } else {
      stage3dSlotEl.hidden = true;
      body2dSlotEl.hidden = false;
      const nodes2d = [];
      const accelEl = renderUnifiedAcceleratorStage(stats, viewOpts);
      if (accelEl) nodes2d.push(accelEl);
      const cpuPartEl = renderCpuPartitionsSection(stats, viewOpts);
      if (cpuPartEl) nodes2d.push(cpuPartEl);
      const storEl = renderStorageGuidanceSection(volInfo, snap.domains?.storage);
      if (storEl) nodes2d.push(storEl);
      body2dSlotEl.replaceChildren(...nodes2d);
      body2dSlotEl.querySelectorAll(".compute-table-scroll").forEach((n, idx) => {
        if (prevScrollLefts[idx] > 0) n.scrollLeft = prevScrollLefts[idx];
      });
      if (iframe3dEl) sync3dFrameState();
    }

    const svcEl = renderCollapsibleFoundationStrip(snap.foundationServices, bindPersistentDetails);
    footerSlotEl.replaceChildren(...(svcEl ? [svcEl] : []));

    lastRenderedSig = `${computePayloadSig(payload)}|filter:${filterMode}|view:${viewMode}`;
    dirtyWhileHidden = false;
  }

  return {
    configure(computeCfg = {}, isCapEnabled = true, hasViewEntry = false) {
      cfg = computeCfg && typeof computeCfg === "object" ? { ...computeCfg } : {};
      enabled = Boolean(isCapEnabled && hasViewEntry);
      lastRenderedSig = "";
      dirtyWhileHidden = false;
      if (!enabled) {
        if (ageTickTimer) {
          clearInterval(ageTickTimer);
          ageTickTimer = null;
        }
        if (unsubTheme) {
          unsubTheme();
          unsubTheme = null;
        }
        shellEl = null;
        iframe3dEl = null;
        if (rootEl) rootEl.textContent = "";
        return;
      }
      ensureAgeTicker();
      render();
    },
    setViewer(v) {
      viewerOverride = v && typeof v === "object" ? v : null;
    },
    updateData(nextPayload, { force = false } = {}) {
      if (!enabled) return;
      if (nextPayload) payload = nextPayload;
      const nextSig = `${computePayloadSig(payload)}|filter:${filterMode}|view:${viewMode}`;
      if (rootEl && rootEl.hidden) {
        if (nextSig !== lastRenderedSig || force) dirtyWhileHidden = true;
        return;
      }
      if (!force && lastRenderedSig && nextSig === lastRenderedSig) {
        updateSyncBadgeInPlace();
        return;
      }
      render();
    },
    touchSyncAge() {
      if (enabled && rootEl && !rootEl.hidden) updateSyncBadgeInPlace();
    },
    notifyShown() {
      if (!enabled || !rootEl || rootEl.hidden) return;
      const curSig = `${computePayloadSig(payload)}|filter:${filterMode}|view:${viewMode}`;
      if (dirtyWhileHidden || !lastRenderedSig || curSig !== lastRenderedSig) render();
      else {
        updateSyncBadgeInPlace();
        if (viewMode === "3d" && iframe3dEl) sync3dFrameState();
      }
    },
    isEnabled: () => enabled,
  };
}
