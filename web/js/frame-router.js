import { effectiveTheme } from "./theme.js?v=20261229v20";

function interpolateUrl(template, theme) {
  if (!template) return "#";
  return String(template).replace(/\{theme\}/g, encodeURIComponent(theme));
}

export function createFrameRouter({ onViewChanged, onRetryProbe }) {
  const overviewEl = document.getElementById("view-overview");
  const infraEl = document.getElementById("view-infra");
  const computeEl = document.getElementById("view-compute");
  const llmEl = document.getElementById("view-llm");
  const metricsEl = document.getElementById("view-metrics");
  const alertsEl = document.getElementById("view-alerts");
  const promqlEl = document.getElementById("view-promql");
  const frameStage = document.getElementById("frame-stage");
  const frameContainers = document.getElementById("frame-containers");
  const offlineGuard = document.getElementById("frame-offline-guard");
  const offlineTitle = document.getElementById("offline-card-title");
  const offlineDesc = document.getElementById("offline-card-desc");
  const retryBtn = document.getElementById("btn-offline-retry");
  const backBtn = document.getElementById("btn-offline-back");
  const extLink = document.getElementById("ext-link");

  const viewMap = new Map();
  const frameEls = new Map();
  let redirectMap = {};
  let homeView = "overview";
  let currentView = "overview";
  let offlineGuardEnabled = true;
  let latestServices = {};
  let offlineCopy = {
    title: "上游转发端口暂未连通",
    desc: "本地端口 {host}:{port}（{label}）当前未响应，请确认隧道或对应容器在线后重试。",
    retry: "重新检测",
    back: "返回概览",
  };

  function configure(views = [], defaultHome = "overview", capabilities = {}, copyOverrides = {}, redirects = {}) {
    viewMap.clear();
    frameEls.clear();
    redirectMap = redirects && typeof redirects === "object" ? redirects : {};
    frameContainers.textContent = "";
    homeView = defaultHome || "overview";
    offlineGuardEnabled = capabilities.offlineFrameGuard !== false;
    offlineCopy = { ...offlineCopy, ...copyOverrides };
    retryBtn.textContent = offlineCopy.retry;
    backBtn.textContent = offlineCopy.back;

    for (const v of views) {
      viewMap.set(v.id, v);
      if (v.kind === "iframe") {
        const host = document.createElement("div");
        host.className = "frame-host";
        host.hidden = true;
        const iframe = document.createElement("iframe");
        iframe.className = "portal-frame";
        iframe.title = v.title || v.navLabel || v.id;
        host.appendChild(iframe);
        frameContainers.appendChild(host);
        frameEls.set(v.id, { host, iframe });
      }
    }
  }

  function resolveUrl(v, isExternal = false) {
    const tpl = isExternal ? v.externalUrlTemplate || v.urlTemplate : v.urlTemplate;
    return interpolateUrl(tpl, effectiveTheme());
  }

  function syncExternalLink(v) {
    if (v && v.externalUrlTemplate) {
      extLink.hidden = false;
      extLink.href = resolveUrl(v, true);
    } else {
      extLink.hidden = true;
    }
  }

  function hideAllNativePanes() {
    overviewEl.hidden = true;
    if (infraEl) infraEl.hidden = true;
    if (computeEl) computeEl.hidden = true;
    if (llmEl) llmEl.hidden = true;
    if (metricsEl) metricsEl.hidden = true;
    if (alertsEl) alertsEl.hidden = true;
    if (promqlEl) promqlEl.hidden = true;
    frameStage.hidden = true;
  }

  function syncActiveFrameVisibility() {
    const v = viewMap.get(currentView);
    const kind = v?.kind || "native";

    if (kind === "infra-map") {
      hideAllNativePanes();
      if (infraEl) infraEl.hidden = false;
      syncExternalLink(v);
      return;
    }

    if (kind === "compute-status") {
      hideAllNativePanes();
      if (computeEl) computeEl.hidden = false;
      syncExternalLink(v);
      return;
    }

    if (kind === "llm-status") {
      hideAllNativePanes();
      if (llmEl) llmEl.hidden = false;
      syncExternalLink(v);
      return;
    }

    if (kind === "metrics-dashboard") {
      hideAllNativePanes();
      if (metricsEl) metricsEl.hidden = false;
      syncExternalLink(v);
      return;
    }

    if (kind === "alerts-console") {
      hideAllNativePanes();
      if (alertsEl) alertsEl.hidden = false;
      syncExternalLink(v);
      return;
    }

    if (kind === "promql-console") {
      hideAllNativePanes();
      if (promqlEl) promqlEl.hidden = false;
      syncExternalLink(v);
      return;
    }

    if (kind !== "iframe") {
      hideAllNativePanes();
      overviewEl.hidden = false;
      syncExternalLink(v);
      return;
    }

    hideAllNativePanes();
    frameStage.hidden = false;
    extLink.hidden = false;
    extLink.href = resolveUrl(v, true);

    const upstreamInfo = v.upstream ? latestServices[v.upstream] : null;
    const isOffline = offlineGuardEnabled && upstreamInfo && upstreamInfo.up === false;

    for (const [id, entry] of frameEls.entries()) {
      const shouldShow = id === currentView && !isOffline;
      entry.host.hidden = !shouldShow;
      if (shouldShow && !entry.iframe.dataset.loaded) {
        entry.iframe.src = resolveUrl(v, false);
        entry.iframe.dataset.loaded = "1";
      }
    }

    if (isOffline) {
      offlineGuard.hidden = false;
      offlineTitle.textContent = offlineCopy.title;
      offlineDesc.textContent = offlineCopy.desc
        .replace("{host}", upstreamInfo.host || "127.0.0.1")
        .replace("{port}", String(upstreamInfo.port || ""))
        .replace("{label}", upstreamInfo.label || v.upstream || "");
    } else {
      offlineGuard.hidden = true;
    }
  }

  function setView(viewId, updateHash = true) {
    if (viewId && !viewMap.has(viewId) && typeof redirectMap[viewId] === "string" && redirectMap[viewId]) {
      window.location.assign(redirectMap[viewId]);
      return;
    }
    const target = viewMap.has(viewId) ? viewId : homeView;
    currentView = target;
    syncActiveFrameVisibility();
    if (updateHash && window.location.hash !== `#${target}`) {
      history.replaceState(null, "", `#${target}`);
    }
    if (onViewChanged) onViewChanged(target);
  }

  function updateServices(servicesMap = {}) {
    latestServices = servicesMap || {};
    if (currentView !== homeView) {
      syncActiveFrameVisibility();
    }
  }

  function reloadCurrentFrame() {
    const v = viewMap.get(currentView);
    if (!v || v.kind !== "iframe") return false;
    const entry = frameEls.get(currentView);
    if (!entry) return false;
    entry.iframe.src = resolveUrl(v, false);
    entry.iframe.dataset.loaded = "1";
    return true;
  }

  function syncEmbeddedThemes(theme) {
    for (const [id, entry] of frameEls.entries()) {
      if (!entry.iframe.dataset.loaded) continue;
      const v = viewMap.get(id);
      if (!v) continue;
      if (v.themeSync === "url") {
        entry.iframe.src = interpolateUrl(v.urlTemplate, theme);
      } else if (v.themeSync === "postMessage" && entry.iframe.contentWindow) {
        const origin = v.postMessageOrigin || "*";
        entry.iframe.contentWindow.postMessage({ type: "opl-theme", theme }, origin);
      }
    }
    const cur = viewMap.get(currentView);
    if (cur && (cur.kind === "iframe" || cur.externalUrlTemplate)) {
      syncExternalLink(cur);
    }
  }

  function isNativePolledView() {
    const v = viewMap.get(currentView);
    const kind = v?.kind || "native";
    return (
      kind === "native" ||
      kind === "infra-map" ||
      kind === "compute-status" ||
      kind === "llm-status" ||
      kind === "metrics-dashboard" ||
      kind === "alerts-console"
    );
  }

  function getCurrentViewKind() {
    return viewMap.get(currentView)?.kind || "native";
  }

  retryBtn.addEventListener("click", async () => {
    if (onRetryProbe) await onRetryProbe();
    reloadCurrentFrame();
    syncActiveFrameVisibility();
  });

  backBtn.addEventListener("click", () => setView(homeView));

  window.addEventListener("hashchange", () => {
    const hashView = window.location.hash.replace(/^#/, "");
    if (!hashView) return;
    if (!viewMap.has(hashView) && typeof redirectMap[hashView] === "string" && redirectMap[hashView]) {
      window.location.assign(redirectMap[hashView]);
      return;
    }
    if (viewMap.has(hashView) && hashView !== currentView) {
      setView(hashView, false);
    }
  });

  return {
    configure,
    setView,
    updateServices,
    reloadCurrentFrame,
    syncEmbeddedThemes,
    isNativePolledView,
    getCurrentViewKind,
    getCurrentView: () => currentView,
    getHomeView: () => homeView,
  };
}
