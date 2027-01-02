import { renderUnifiedAcceleratorStage } from "./compute/accel-stage.js?v=20261231v30";
import { renderCpuPartitionsSection } from "./compute/cpu-partitions.js?v=20261231v30";
import {
  renderCollapsibleFoundationStrip,
  renderHeaderBar,
  renderPersonalSpotlight,
  renderTopMetricRail,
} from "./compute/services-strip.js?v=20261231v30";
import {
  analyzeCluster,
  computePayloadSig,
  dedupeVolumes,
  normalizeUserKey,
} from "./compute/state.js?v=20261231v30";
import { renderStorageGuidanceSection } from "./compute/storage-panel.js?v=20261231v30";
import {
  installComputeViewRegistryGlobal,
  listComputeViewPlugins,
  persistComputeViewId,
  resolveComputeViewPlugin,
  resolveInitialComputeViewId,
} from "./compute/view-registry.js?v=20261231v30";
import { el } from "./cost/format.js?v=20261231v30";
import { formatDurationSince } from "./format.js?v=20261231v30";
import { effectiveTheme, onThemeChange } from "./theme.js?v=20261231v30";

const COMPUTE_VIEW_PROTOCOL = "opl-compute-view/v1";

export function createComputeStatusView({ onLocateInfra, canLocateInfra } = {}) {
  const rootEl = document.getElementById("view-compute");
  let cfg = {};
  let enabled = false;
  let payload = null;
  let viewerOverride = null;
  let filterMode = "all";
  let viewMode = resolveInitialComputeViewId({});
  let lastRenderedSig = "";
  let lastSyncBadgeSig = "";
  let dirtyWhileHidden = false;
  let ageTickTimer = null;
  let unsubTheme = null;
  let msgBound = false;
  const openDetailsIds = new Set();

  // Persistent DOM shell & lazy plugin host cache so WebGL / PixiJS canvases stay warm across mode switches
  let shellEl = null;
  let topSlotEl = null;
  let bodyPanelSlotEl = null;
  let stagePluginsSlotEl = null;
  let footerSlotEl = null;
  const pluginEntries = new Map(); // id -> { descriptor, cardEl, contentEl, iframeEl, unmountFn }

  installComputeViewRegistryGlobal(() => {
    if (enabled && rootEl && !rootEl.hidden) render();
  });

  function ensurePersistentShell() {
    if (shellEl && rootEl && shellEl.parentElement === rootEl) return;
    shellEl = el("div", "container compute-container");
    topSlotEl = el("div", "compute-slot-stack");
    bodyPanelSlotEl = el("div", "compute-slot-stack");
    stagePluginsSlotEl = el("div", "compute-slot-stack");
    stagePluginsSlotEl.hidden = true;
    footerSlotEl = el("div", "compute-slot-stack");
    shellEl.append(topSlotEl, bodyPanelSlotEl, stagePluginsSlotEl, footerSlotEl);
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

  function buildPluginSyncState(targetViewId, isVisible) {
    return {
      protocol: COMPUTE_VIEW_PROTOCOL,
      source: "opl-compute-portal",
      type: "opl-compute-sync",
      viewId: targetViewId,
      visible: Boolean(isVisible),
      payload,
      cfg,
      viewer: { username: resolveViewerUsername() },
      theme: effectiveTheme(),
      filterMode,
      locatableNodeIds: collectLocatableNodeIds(payload?.snapshot),
    };
  }

  function syncPluginEntry(entry, isVisible) {
    const syncState = buildPluginSyncState(entry.descriptor.id, isVisible);
    if (isVisible) {
      window.__OPL_COMPUTE_VIEW_BOOT__ = syncState;
      window.__OPL_COMPUTE_3D_BOOT__ = syncState;
    }
    if (entry.iframeEl && entry.iframeEl.contentWindow) {
      try {
        entry.iframeEl.contentWindow.postMessage(syncState, window.location.origin);
      } catch (_e) {
        // ignore pre-boot frame state
      }
    }
    if (typeof entry.updateFn === "function") {
      try {
        entry.updateFn(syncState);
      } catch (_e) {
        // ignore third-party module update failure
      }
    }
  }

  function syncAllMountedPlugins() {
    for (const [id, entry] of pluginEntries.entries()) {
      const isVisible = enabled && rootEl && !rootEl.hidden && viewMode === id;
      entry.cardEl.hidden = viewMode !== id;
      syncPluginEntry(entry, isVisible);
    }
  }

  function unmountAllPlugins() {
    for (const entry of pluginEntries.values()) {
      if (typeof entry.unmountFn === "function") {
        try {
          entry.unmountFn();
        } catch (_e) {}
      }
    }
    pluginEntries.clear();
  }

  function ensurePluginMounted(plugin) {
    ensurePersistentShell();
    const existing = pluginEntries.get(plugin.id);
    if (existing && existing.cardEl.parentElement === stagePluginsSlotEl) {
      existing.descriptor = plugin;
      return existing;
    }
    if (existing) {
      if (typeof existing.unmountFn === "function") {
        try {
          existing.unmountFn();
        } catch (_e) {}
      }
      pluginEntries.delete(plugin.id);
    }

    const cardEl = el(
      "section",
      `compute-card compute-plugin-card ${plugin.id === "3d" ? "compute-3d-card" : ""}`.trim(),
    );
    cardEl.dataset.computePluginCard = plugin.id;

    const head = el("div", "compute-plugin-head compute-3d-head");
    const left = el("div", "compute-plugin-head-left compute-3d-head-left");
    left.appendChild(el("h3", "section-title", plugin.fullTitle || plugin.label));
    if (plugin.description) {
      left.appendChild(el("span", "compute-muted", plugin.description));
    }
    head.appendChild(left);
    cardEl.appendChild(head);

    const frameWrap = el("div", "compute-plugin-frame-wrap compute-3d-frame-wrap");
    let iframeEl = null;
    let updateFn = null;
    let unmountFn = null;

    const bootState = buildPluginSyncState(plugin.id, true);
    window.__OPL_COMPUTE_VIEW_BOOT__ = bootState;
    window.__OPL_COMPUTE_3D_BOOT__ = bootState;

    if (plugin.kind === "iframe") {
      const frame = document.createElement("iframe");
      frame.className = `compute-plugin-frame ${plugin.id === "3d" ? "compute-3d-frame" : ""}`.trim();
      frame.title = plugin.fullTitle || plugin.label;
      frame.loading = "eager";
      frame.src = plugin.entry;
      frame.addEventListener("load", () => {
        const cur = pluginEntries.get(plugin.id);
        if (cur) syncPluginEntry(cur, enabled && rootEl && !rootEl.hidden && viewMode === plugin.id);
      });
      frameWrap.appendChild(frame);
      iframeEl = frame;
    } else if (plugin.kind === "module" && typeof plugin.mount === "function") {
      const mountRes = plugin.mount(frameWrap, {
        getState: () => buildPluginSyncState(plugin.id, viewMode === plugin.id),
        locateInfra: (nodeId) => {
          if (nodeId && typeof onLocateInfra === "function") onLocateInfra(String(nodeId));
        },
        setFilterMode: (next) => {
          if (next === "all" || next === "free" || next === "hold") setFilterMode(next);
        },
        switchView: (target) => setViewMode(target),
      });
      if (typeof mountRes === "function") {
        unmountFn = mountRes;
      } else if (mountRes && typeof mountRes === "object") {
        if (typeof mountRes.update === "function") updateFn = mountRes.update;
        if (typeof mountRes.unmount === "function") unmountFn = mountRes.unmount;
      }
    }

    cardEl.appendChild(frameWrap);
    stagePluginsSlotEl.appendChild(cardEl);
    const entry = { descriptor: plugin, cardEl, contentEl: frameWrap, iframeEl, updateFn, unmountFn };
    pluginEntries.set(plugin.id, entry);
    return entry;
  }

  function ensureBridgeListeners() {
    if (!unsubTheme) {
      unsubTheme = onThemeChange(() => {
        syncAllMountedPlugins();
      });
    }
    if (!msgBound) {
      msgBound = true;
      window.addEventListener("message", (ev) => {
        if (!enabled || ev.origin !== window.location.origin) return;
        const data = ev.data;
        if (!data || (data.source !== "opl-compute-view" && data.source !== "opl-compute-3d")) return;
        if (data.type === "opl-compute-ready") {
          const targetId = data.viewId ? String(data.viewId).trim().toLowerCase() : "";
          if (targetId && pluginEntries.has(targetId)) {
            syncPluginEntry(pluginEntries.get(targetId), enabled && rootEl && !rootEl.hidden && viewMode === targetId);
          } else {
            syncAllMountedPlugins();
          }
        } else if (data.type === "opl-locate-infra" && data.nodeId && typeof onLocateInfra === "function") {
          onLocateInfra(String(data.nodeId));
        } else if (
          data.type === "opl-set-filter" &&
          (data.filterMode === "all" || data.filterMode === "free" || data.filterMode === "hold")
        ) {
          setFilterMode(data.filterMode);
        } else if (data.type === "opl-switch-view" && data.targetView) {
          setViewMode(String(data.targetView));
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
    const sig = `${spec.cls}|${spec.dot}|${spec.text}`;
    if (badgeEl.dataset.syncBadgeSig === sig || (lastSyncBadgeSig === sig && badgeEl.dataset.syncBadgeSig)) {
      return;
    }
    badgeEl.className = spec.cls;
    badgeEl.dataset.syncBadgeSig = sig;
    lastSyncBadgeSig = sig;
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
    const resolved = resolveComputeViewPlugin(nextMode, cfg);
    if (!resolved) return;
    if (viewMode === resolved.id) return;
    viewMode = resolved.id;
    persistComputeViewId(resolved.id);
    render();
  }

  function render() {
    if (!rootEl || !enabled) return;
    ensurePersistentShell();
    ensureBridgeListeners();

    const availableViews = listComputeViewPlugins(cfg);
    const activePlugin = resolveComputeViewPlugin(viewMode, cfg) || availableViews[0];
    if (activePlugin) viewMode = activePlugin.id;

    const prevScrollLefts = Array.from(bodyPanelSlotEl.querySelectorAll(".compute-table-scroll")).map(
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
          availableViews,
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
      bodyPanelSlotEl.replaceChildren();
      bodyPanelSlotEl.hidden = true;
      stagePluginsSlotEl.hidden = true;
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
        availableViews,
        syncBadgeSpec,
        onSetFilterMode: setFilterMode,
        onSetViewMode: setViewMode,
      }),
    ];
    const myEl = renderPersonalSpotlight(stats, cfg);
    if (myEl) topNodes.push(myEl);
    topNodes.push(renderTopMetricRail(stats, volInfo, cfg));
    topSlotEl.replaceChildren(...topNodes);

    if (activePlugin && activePlugin.kind !== "native") {
      bodyPanelSlotEl.hidden = true;
      bodyPanelSlotEl.replaceChildren();
      stagePluginsSlotEl.hidden = false;
      ensurePluginMounted(activePlugin);
      syncAllMountedPlugins();
    } else {
      stagePluginsSlotEl.hidden = true;
      bodyPanelSlotEl.hidden = false;
      const nodesPanel = [];
      const accelEl = renderUnifiedAcceleratorStage(stats, viewOpts);
      if (accelEl) nodesPanel.push(accelEl);
      const cpuPartEl = renderCpuPartitionsSection(stats, viewOpts);
      if (cpuPartEl) nodesPanel.push(cpuPartEl);
      const storEl = renderStorageGuidanceSection(volInfo, snap.domains?.storage);
      if (storEl) nodesPanel.push(storEl);
      bodyPanelSlotEl.replaceChildren(...nodesPanel);
      bodyPanelSlotEl.querySelectorAll(".compute-table-scroll").forEach((n, idx) => {
        if (prevScrollLefts[idx] > 0) n.scrollLeft = prevScrollLefts[idx];
      });
      syncAllMountedPlugins();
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
      viewMode = resolveInitialComputeViewId(cfg);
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
        unmountAllPlugins();
        shellEl = null;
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
        syncAllMountedPlugins();
      }
    },
    isEnabled: () => enabled,
  };
}
