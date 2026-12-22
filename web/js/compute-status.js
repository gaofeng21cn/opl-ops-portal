import { renderUnifiedAcceleratorStage } from "./compute/accel-stage.js?v=20261222v2";
import { renderCpuPartitionsSection } from "./compute/cpu-partitions.js?v=20261222v2";
import {
  renderCollapsibleFoundationStrip,
  renderHeaderBar,
  renderPersonalSpotlight,
  renderTopMetricRail,
} from "./compute/services-strip.js?v=20261222v2";
import {
  analyzeCluster,
  computePayloadSig,
  dedupeVolumes,
  normalizeUserKey,
} from "./compute/state.js?v=20261222v2";
import { renderStorageGuidanceSection } from "./compute/storage-panel.js?v=20261222v2";
import { el } from "./cost/format.js?v=20261222v2";
import { formatDurationSince } from "./format.js?v=20261222v2";

export function createComputeStatusView({ onLocateInfra, canLocateInfra } = {}) {
  const rootEl = document.getElementById("view-compute");
  let cfg = {};
  let enabled = false;
  let payload = null;
  let viewerOverride = null;
  let filterMode = "all";
  let lastRenderedSig = "";
  let dirtyWhileHidden = false;
  let ageTickTimer = null;
  const openDetailsIds = new Set();

  function resolveViewerUsername() {
    try {
      const qsMe = new URLSearchParams(window.location.search).get("me");
      if (qsMe && qsMe.trim()) return normalizeUserKey(qsMe);
    } catch (_e) {}
    if (viewerOverride && viewerOverride.username) return normalizeUserKey(viewerOverride.username);
    const bootViewer = window.__OPL_PORTAL_BOOT__?.viewer;
    return bootViewer && bootViewer.username ? normalizeUserKey(bootViewer.username) : "";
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

  function render() {
    if (!rootEl || !enabled) return;
    const prevScrollLefts = Array.from(rootEl.querySelectorAll(".compute-table-scroll")).map((n) => n.scrollLeft);
    const container = el("div", "container compute-container");
    const syncBadgeSpec = getSyncBadgeSpec();

    if (!payload || !payload.available || !payload.snapshot) {
      container.appendChild(
        renderHeaderBar({ cfg, stats: null, filterMode, syncBadgeSpec, onSetFilterMode: setFilterMode }),
      );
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
    const stats = analyzeCluster(snap, cfg, resolveViewerUsername());
    const volInfo = dedupeVolumes(snap);
    const viewOpts = {
      cfg,
      filterMode,
      bindPersistentDetails,
      onLocateInfra,
      canLocateInfra,
    };

    container.appendChild(renderHeaderBar({ cfg, stats, filterMode, syncBadgeSpec, onSetFilterMode: setFilterMode }));

    const myEl = renderPersonalSpotlight(stats, cfg);
    if (myEl) container.appendChild(myEl);

    container.appendChild(renderTopMetricRail(stats, volInfo, cfg));

    const accelEl = renderUnifiedAcceleratorStage(stats, viewOpts);
    if (accelEl) container.appendChild(accelEl);

    const cpuPartEl = renderCpuPartitionsSection(stats, viewOpts);
    if (cpuPartEl) container.appendChild(cpuPartEl);

    const storEl = renderStorageGuidanceSection(volInfo, snap.domains?.storage);
    if (storEl) container.appendChild(storEl);

    const svcEl = renderCollapsibleFoundationStrip(snap.foundationServices, bindPersistentDetails);
    if (svcEl) container.appendChild(svcEl);

    rootEl.replaceChildren(container);
    rootEl.querySelectorAll(".compute-table-scroll").forEach((n, idx) => {
      if (prevScrollLefts[idx] > 0) n.scrollLeft = prevScrollLefts[idx];
    });
    lastRenderedSig = `${computePayloadSig(payload)}|filter:${filterMode}`;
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
      const nextSig = `${computePayloadSig(payload)}|filter:${filterMode}`;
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
      const curSig = `${computePayloadSig(payload)}|filter:${filterMode}`;
      if (dirtyWhileHidden || !lastRenderedSig || curSig !== lastRenderedSig) render();
      else updateSyncBadgeInPlace();
    },
    isEnabled: () => enabled,
  };
}
