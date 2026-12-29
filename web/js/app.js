import { createAlertsDrawer } from "./alerts-drawer.js?v=20261229v20";
import { renderCodeRichText } from "./format.js?v=20261229v20";
import { createFrameRouter } from "./frame-router.js?v=20261229v20";
import { createKpiSection } from "./kpi-cards.js?v=20261229v20";
import { createServiceNavigation } from "./service-cards.js?v=20261229v20";
import { onThemeChange, toggleTheme } from "./theme.js?v=20261229v20";

const INFRA_CSS_HREF = "web/styles/infra.css?v=20261229v20";
const OBS_CSS_HREF = "web/styles/observability.css?v=20261229v20";
const POST_LOGIN_HASH_KEY = "opl_post_login_hash";

let portalConfig = null;
let capabilities = {};
let viewerPayload = null;
let viewerIsAdmin = true;
let hasComputeView = false;
let hasLlmView = false;
let hasInfraView = false;
let activeViewsList = [];
let pollTimer = null;
let inFlightRefresh = null;
let inFlightInfraMap = null;
let consecutiveFailures = 0;
let infraViewId = "infra";
let llmViewId = "llm";
let isBooting = false;
let hasRenderedSummaryOnce = false;
let hasRenderedAlertsOnce = false;

let infraView = null;
let computeView = null;
let llmView = null;
let metricsView = null;
let alertsConsoleView = null;
let promqlView = null;
let infraModulePromise = null;
let computeModulePromise = null;
let llmModulePromise = null;
let metricsModulePromise = null;
let alertsConsoleModulePromise = null;
let promqlModulePromise = null;
let infraCssPromise = null;
let obsCssPromise = null;
const infraEntitySet = new Set();
const metricsFetchedAt = new Map();

const etags = {
  summary: "",
  alerts: "",
  infra: "",
  diskFleet: "",
  opticalFleet: "",
  compute: "",
  llmStatus: "",
  infraMap: "",
};

const cached = {
  summary: null,
  alerts: null,
  infra: null,
  diskFleet: null,
  opticalFleet: null,
  compute: null,
  llmStatus: null,
  infraMap: null,
  silences: null,
};

function hasFullInfraConfig(infraCfg) {
  if (!infraCfg || typeof infraCfg !== "object") return false;
  return Boolean(
    (Array.isArray(infraCfg.racks) && infraCfg.racks.length > 0) ||
      (Array.isArray(infraCfg.nodes) && infraCfg.nodes.length > 0) ||
      (Array.isArray(infraCfg.switches) && infraCfg.switches.length > 0),
  );
}

function hasInfraCapabilityData(cfg) {
  return hasFullInfraConfig(cfg?.infraMap) || Boolean(cfg?.infraMapMeta?.enabled);
}

function rebuildInfraEntitySet(cfg) {
  infraEntitySet.clear();
  for (const id of cfg?.infraMapMeta?.entityIds || []) {
    if (id) infraEntitySet.add(String(id));
  }
  for (const groupKey of ["switches", "nodes"]) {
    for (const item of cfg?.infraMap?.[groupKey] || []) {
      if (item?.id) infraEntitySet.add(String(item.id));
    }
  }
}

function canLocateInfraEntity(nodeId) {
  if (!hasInfraView || capabilities.infraMap === false || !nodeId) return false;
  if (infraView) return infraView.isEnabled() && infraView.hasEntity(nodeId);
  return infraEntitySet.has(String(nodeId));
}

function ensureInfraStylesheet() {
  if (infraCssPromise) return infraCssPromise;
  if (document.querySelector('link[data-opl-infra-css="1"]')) {
    infraCssPromise = Promise.resolve();
    return infraCssPromise;
  }
  infraCssPromise = new Promise((resolve) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = INFRA_CSS_HREF;
    link.dataset.oplInfraCss = "1";
    const timer = setTimeout(resolve, 1200);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    link.addEventListener("load", done, { once: true });
    link.addEventListener("error", done, { once: true });
    document.head.appendChild(link);
  });
  return infraCssPromise;
}

async function ensureInfraView() {
  if (infraView) return infraView;
  if (infraModulePromise) return infraModulePromise;
  infraModulePromise = (async () => {
    const [, mod] = await Promise.all([
      ensureInfraStylesheet(),
      import("./infra-map.js?v=20261229v20"),
    ]);
    const view = mod.createInfraMapView();
    if (portalConfig) {
      view.configure(
        portalConfig.infraMap || {},
        capabilities.infraMap !== false,
        portalConfig.alerts?.alertNames || {},
        portalConfig.infraMapMeta || null,
      );
      if (cached.infraMap?.infraMap && view.needsMapLoad()) {
        view.hydrateMapData(cached.infraMap.infraMap);
      }
      if (cached.infra || cached.alerts || cached.diskFleet || cached.opticalFleet || cached.compute) {
        view.updateTelemetry(
          cached.infra,
          cached.alerts,
          cached.diskFleet,
          cached.opticalFleet,
          cached.compute,
        );
      }
    }
    infraView = view;
    return view;
  })().catch((err) => {
    infraModulePromise = null;
    throw err;
  });
  return infraModulePromise;
}

async function ensureComputeView() {
  if (computeView) return computeView;
  if (computeModulePromise) return computeModulePromise;
  computeModulePromise = (async () => {
    const mod = await import("./compute-status.js?v=20261229v20");
    const view = mod.createComputeStatusView({
      canLocateInfra: (nodeId) => canLocateInfraEntity(nodeId),
      onLocateInfra: async (nodeId) => {
        if (!hasInfraView) return;
        const iv = await ensureInfraView();
        if (!iv.isEnabled()) return;
        router.setView(infraViewId);
        iv.focusEntity(nodeId, "racks");
        if (iv.needsMapLoad()) {
          ensureInfraMapLoaded();
        }
      },
    });
    if (portalConfig) {
      view.setViewer(viewerPayload);
      view.configure(portalConfig.computeStatus || {}, capabilities.computeStatus !== false, hasComputeView);
      if (cached.compute && view.isEnabled()) {
        view.updateData(cached.compute);
      }
    }
    computeView = view;
    return view;
  })().catch((err) => {
    computeModulePromise = null;
    throw err;
  });
  return computeModulePromise;
}

function ensureObsStylesheet() {
  if (obsCssPromise) return obsCssPromise;
  if (document.querySelector('link[data-opl-obs-css="1"]')) {
    obsCssPromise = Promise.resolve();
    return obsCssPromise;
  }
  obsCssPromise = new Promise((resolve) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = OBS_CSS_HREF;
    link.dataset.oplObsCss = "1";
    const timer = setTimeout(resolve, 1200);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    link.addEventListener("load", done, { once: true });
    link.addEventListener("error", done, { once: true });
    document.head.appendChild(link);
  });
  return obsCssPromise;
}

async function fetchMetricsDashboard(viewId, rangeOverride = null, { force = false } = {}) {
  const mv = await ensureMetricsView();
  const rangeKey = rangeOverride || mv.getSelectedRange(viewId);
  const lastAt = metricsFetchedAt.get(`${viewId}:${rangeKey}`) || 0;
  const minIntervalMs = Math.max(10000, mv.getRefreshSec(viewId) * 1000 - 2000);
  if (!force && lastAt > 0 && Date.now() - lastAt < minIntervalMs) {
    return;
  }
  const cacheKey = `md:${viewId}:${rangeKey}`;
  try {
    const res = await fetchConditionalJson(
      `api/metrics-dashboard?id=${encodeURIComponent(viewId)}&range=${encodeURIComponent(rangeKey)}`,
      cacheKey,
      { force },
    );
    if (!res.ok) {
      mv.showError(viewId, `指标看板请求失败（HTTP ${res.status}）`);
      return;
    }
    metricsFetchedAt.set(`${viewId}:${rangeKey}`, Date.now());
    if (!res.notModified || force) {
      mv.updateData(viewId, res.data);
    }
  } catch (err) {
    mv.showError(viewId, `指标看板网络异常：${err.message || err}`);
  }
}

async function ensureMetricsView() {
  if (metricsView) return metricsView;
  if (metricsModulePromise) return metricsModulePromise;
  metricsModulePromise = (async () => {
    const [, mod] = await Promise.all([
      ensureObsStylesheet(),
      import("./metrics-dashboard.js?v=20261229v20"),
    ]);
    const view = mod.createMetricsDashboardView({
      onRangeChange: (viewId, nextRange) => {
        fetchMetricsDashboard(viewId, nextRange, { force: true });
      },
    });
    view.configure(activeViewsList);
    metricsView = view;
    return view;
  })().catch((err) => {
    metricsModulePromise = null;
    throw err;
  });
  return metricsModulePromise;
}

async function fetchLlmDashboard(viewId, rangeOverride = null, { force = false } = {}) {
  if (!hasLlmView || capabilities.metricsDashboards === false) return;
  const lv = await ensureLlmView();
  const rangeKey = rangeOverride || lv.getSelectedRange();
  const lastAt = metricsFetchedAt.get(`llm:${viewId}:${rangeKey}`) || 0;
  const minIntervalMs = Math.max(10000, lv.getRefreshSec() * 1000 - 2000);
  if (!force && lastAt > 0 && Date.now() - lastAt < minIntervalMs) {
    return;
  }
  const cacheKey = `md:${viewId}:${rangeKey}`;
  try {
    const res = await fetchConditionalJson(
      `api/metrics-dashboard?id=${encodeURIComponent(viewId)}&range=${encodeURIComponent(rangeKey)}`,
      cacheKey,
      { force },
    );
    if (!res.ok) {
      if (res.status !== 404) {
        lv.showDashboardError(`历史趋势请求失败（HTTP ${res.status}）`);
      }
      return;
    }
    metricsFetchedAt.set(`llm:${viewId}:${rangeKey}`, Date.now());
    if (!res.notModified || force) {
      lv.updateDashboard(res.data);
    }
  } catch (err) {
    lv.showDashboardError(`历史趋势网络异常：${err.message || err}`);
  }
}

async function ensureLlmView() {
  if (llmView) return llmView;
  if (llmModulePromise) return llmModulePromise;
  llmModulePromise = (async () => {
    const [, mod] = await Promise.all([
      ensureObsStylesheet(),
      import("./llm-status.js?v=20261229v20"),
    ]);
    const view = mod.createLlmStatusView({
      canLocateInfra: (nodeId) => canLocateInfraEntity(nodeId),
      onLocateInfra: async (nodeId) => {
        if (!hasInfraView) return;
        const iv = await ensureInfraView();
        if (!iv.isEnabled()) return;
        router.setView(infraViewId);
        iv.focusEntity(nodeId, "racks");
        if (iv.needsMapLoad()) {
          ensureInfraMapLoaded();
        }
      },
      onRangeChange: (nextRange) => {
        fetchLlmDashboard(llmViewId, nextRange, { force: true });
      },
    });
    if (portalConfig) {
      const llmViewMeta = activeViewsList.find((v) => v.kind === "llm-status") || {};
      view.setViewer(viewerPayload);
      view.configure(
        portalConfig.llmStatus || {},
        llmViewMeta,
        capabilities.llmStatus !== false && hasLlmView,
      );
      if (cached.llmStatus && view.isEnabled()) {
        view.updateStatus(cached.llmStatus);
      }
    }
    llmView = view;
    return view;
  })().catch((err) => {
    llmModulePromise = null;
    throw err;
  });
  return llmModulePromise;
}

async function fetchSilences() {
  if (!viewerIsAdmin) return;
  try {
    const res = await fetch("api/silences", { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    if (Array.isArray(data.silences)) {
      cached.silences = data.silences;
      if (alertsConsoleView) alertsConsoleView.updateSilences(data.silences);
    }
  } catch (_e) {}
}

async function ensureAlertsConsoleView() {
  if (alertsConsoleView) return alertsConsoleView;
  if (alertsConsoleModulePromise) return alertsConsoleModulePromise;
  alertsConsoleModulePromise = (async () => {
    const [, mod] = await Promise.all([
      ensureObsStylesheet(),
      import("./alerts-console.js?v=20261229v20"),
    ]);
    const view = mod.createAlertsConsoleView({
      onSilencesChanged: async () => {
        await Promise.all([fetchSilences(), refreshAll({ force: true })]);
      },
    });
    view.configure({
      alertNames: portalConfig?.alerts?.alertNames || {},
      username: viewerPayload?.username || "admin",
    });
    if (cached.alerts) view.updateAlerts(cached.alerts);
    if (cached.silences) view.updateSilences(cached.silences);
    alertsConsoleView = view;
    return view;
  })().catch((err) => {
    alertsConsoleModulePromise = null;
    throw err;
  });
  return alertsConsoleModulePromise;
}

async function ensurePromqlView() {
  if (promqlView) return promqlView;
  if (promqlModulePromise) return promqlModulePromise;
  promqlModulePromise = (async () => {
    const [, mod] = await Promise.all([
      ensureObsStylesheet(),
      import("./promql-console.js?v=20261229v20"),
    ]);
    const view = mod.createPromqlConsoleView();
    const promCfg = activeViewsList.find((v) => v.kind === "promql-console") || {};
    view.configure(promCfg);
    promqlView = view;
    return view;
  })().catch((err) => {
    promqlModulePromise = null;
    throw err;
  });
  return promqlModulePromise;
}

function scheduleIdleModulePrefetch(initialKind) {
  const run = () => {
    if (hasComputeView && initialKind !== "compute-status" && !computeView && !computeModulePromise) {
      ensureComputeView().catch(() => {});
    }
    if (hasLlmView && initialKind !== "llm-status" && !llmView && !llmModulePromise) {
      ensureLlmView().catch(() => {});
    }
    if (hasInfraView && initialKind !== "infra-map" && !infraView && !infraModulePromise) {
      ensureInfraView().catch(() => {});
    }
  };
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(run, { timeout: 2500 });
  } else {
    setTimeout(run, 1200);
  }
}

function consumePostLoginHash() {
  try {
    const raw = sessionStorage.getItem(POST_LOGIN_HASH_KEY);
    if (!raw) return "";
    const rec = JSON.parse(raw);
    const ageMs = Date.now() - (Number(rec?.ts) || 0);
    if (!rec || ageMs > 15 * 60 * 1000) {
      sessionStorage.removeItem(POST_LOGIN_HASH_KEY);
      return "";
    }
    const normPath = (p) => String(p || "/").replace(/\/+$/, "") || "/";
    if (rec.path && normPath(rec.path) !== normPath(window.location.pathname)) {
      return "";
    }
    sessionStorage.removeItem(POST_LOGIN_HASH_KEY);
    return String(rec.hash || "").replace(/^#/, "").trim();
  } catch (_e) {
    return "";
  }
}

const nav = createServiceNavigation({
  onJumpView: (viewId) => router.setView(viewId),
});

const alertsDrawer = createAlertsDrawer({
  onJumpView: (viewId) => router.setView(viewId),
});

const kpiSection = createKpiSection({
  onJumpView: (viewId) => router.setView(viewId),
});

async function fetchConditionalJson(url, key, { force = false } = {}) {
  const headers = {};
  if (!force && etags[key] && cached[key]) {
    headers["If-None-Match"] = etags[key];
  }
  const res = await fetch(url, { cache: "no-cache", headers });
  if (res.status === 304 && cached[key]) {
    return { ok: true, status: 304, notModified: true, data: cached[key] };
  }
  if (!res.ok) {
    return { ok: false, status: res.status, notModified: false, data: null };
  }
  const nextEtag = res.headers.get("ETag") || "";
  const data = await res.json();
  cached[key] = data;
  if (nextEtag) {
    etags[key] = nextEtag;
  }
  return { ok: true, status: res.status, notModified: false, data };
}

async function ensureInfraMapLoaded() {
  const iv = await ensureInfraView();
  if (!iv.isEnabled() || !iv.needsMapLoad()) return true;
  if (inFlightInfraMap) return inFlightInfraMap;
  inFlightInfraMap = (async () => {
    try {
      const res = await fetchConditionalJson("api/infra-map", "infraMap");
      if (res.ok && res.data?.infraMap) {
        return iv.hydrateMapData(res.data.infraMap);
      }
      return false;
    } catch (_err) {
      return false;
    } finally {
      inFlightInfraMap = null;
    }
  })();
  return inFlightInfraMap;
}

const router = createFrameRouter({
  onViewChanged: (viewId) => {
    nav.setActiveView(viewId);
    const curKind = router.getCurrentViewKind();
    if (curKind === "infra-map" && hasInfraView) {
      ensureInfraView()
        .then((iv) => {
          if (!iv.isEnabled()) return;
          if (iv.needsMapLoad()) {
            ensureInfraMapLoaded();
          }
          iv.notifyShown();
          if (!isBooting) {
            refreshAll();
          }
        })
        .catch(() => {});
    } else if (curKind === "compute-status" && hasComputeView) {
      ensureComputeView()
        .then((cv) => {
          if (!cv.isEnabled()) return;
          cv.notifyShown();
          if (!isBooting) {
            refreshAll();
          }
        })
        .catch(() => {});
    } else if (curKind === "llm-status" && hasLlmView) {
      ensureLlmView()
        .then((lv) => {
          if (!lv.isEnabled()) return;
          lv.notifyShown();
          fetchLlmDashboard(viewId, null, { force: false });
          if (!isBooting) {
            refreshAll();
          }
        })
        .catch((err) => console.warn("Failed to load llm-status view:", err));
    } else if (curKind === "metrics-dashboard") {
      ensureMetricsView()
        .then((mv) => {
          mv.setActiveView(viewId);
          fetchMetricsDashboard(viewId, null, { force: false });
        })
        .catch((err) => console.warn("Failed to load metrics-dashboard view:", err));
    } else if (curKind === "alerts-console") {
      ensureAlertsConsoleView()
        .then((av) => {
          av.renderNow();
          if (!isBooting) refreshAll();
          fetchSilences();
        })
        .catch((err) => console.warn("Failed to load alerts-console view:", err));
    } else if (curKind === "promql-console") {
      ensurePromqlView()
        .then((pv) => pv.onActivate())
        .catch((err) => console.warn("Failed to load promql-console view:", err));
    }
  },
  onRetryProbe: () => refreshAll(),
});

function syncThemeButtonCopy(theme) {
  const btn = document.getElementById("theme-toggle");
  if (!btn) return;
  const label = theme === "dark" ? "切换至浅色模式" : "切换至深色模式";
  btn.setAttribute("aria-label", label);
  btn.setAttribute("title", label);
}

function applyBrandConfig(cfg) {
  const brand = cfg.brand || {};
  document.title = brand.pageTitle || `${brand.parentName || "OPL"} · ${brand.productName || "运维总控台"}`;
  document.getElementById("brand-parent").textContent = brand.parentName || "OPL";
  document.getElementById("brand-product").textContent = brand.productName || "运维总控台";
  const brandHomeBtn = document.getElementById("brand-home-btn");
  if (brandHomeBtn && brand.homeTitle) {
    brandHomeBtn.title = brand.homeTitle;
  }
  const brandMarkEl = document.querySelector("#brand-home-btn .opl-wb-mark");
  const rawLogoUrl = typeof brand.logoUrl === "string" ? brand.logoUrl.trim() : "";
  if (
    brandMarkEl &&
    !brandMarkEl.classList.contains("opl-wb-mark--img") &&
    rawLogoUrl.startsWith("/") &&
    !rawLogoUrl.startsWith("//")
  ) {
    const probe = new Image();
    probe.onload = () => {
      const img = document.createElement("img");
      img.src = rawLogoUrl;
      img.width = 20;
      img.height = 20;
      img.alt = "";
      img.setAttribute("aria-hidden", "true");
      brandMarkEl.classList.add("opl-wb-mark--img");
      brandMarkEl.replaceChildren(img);
    };
    probe.src = rawLogoUrl;
  }
  if (brand.extWindowLabel) {
    document.getElementById("ext-link-label").textContent = brand.extWindowLabel;
  }

  const topPortalBtn = document.getElementById("top-portal-btn");
  if (topPortalBtn) {
    if (brand.portalAction?.url) {
      topPortalBtn.hidden = false;
      topPortalBtn.href = brand.portalAction.url;
      topPortalBtn.title = brand.portalAction.title || brand.portalAction.label || "";
      if (brand.portalAction.newTab) {
        topPortalBtn.target = "_blank";
        topPortalBtn.rel = "noopener noreferrer";
      } else {
        topPortalBtn.removeAttribute("target");
        topPortalBtn.removeAttribute("rel");
      }
      document.getElementById("top-portal-label").textContent = brand.portalAction.label || "工作台";
    } else {
      topPortalBtn.hidden = true;
    }
  }

  const topExtBtn = document.getElementById("top-external-btn");
  if (topExtBtn) {
    if (brand.externalAction?.url) {
      topExtBtn.hidden = false;
      topExtBtn.href = brand.externalAction.url;
      topExtBtn.title = brand.externalAction.title || brand.externalAction.label || "";
      const extIcon = topExtBtn.querySelector("svg");
      if (brand.externalAction.newTab === false) {
        topExtBtn.removeAttribute("target");
        topExtBtn.removeAttribute("rel");
        if (extIcon) extIcon.hidden = true;
      } else {
        topExtBtn.target = "_blank";
        topExtBtn.rel = "noopener noreferrer";
        if (extIcon) extIcon.hidden = false;
      }
      document.getElementById("top-external-label").textContent = brand.externalAction.label || "状态大屏";
    } else {
      topExtBtn.hidden = true;
    }
  }

  const footer = document.getElementById("portal-footer");
  const footerNote = document.getElementById("footer-note-text");
  const footerLink = document.getElementById("footer-ext-link");
  if (brand.footerNote || brand.footerLink?.url) {
    footer.hidden = false;
    renderCodeRichText(footerNote, brand.footerNote || "");
    if (brand.footerLink?.url) {
      footerLink.hidden = false;
      footerLink.href = brand.footerLink.url;
      document.getElementById("footer-ext-label").textContent = brand.footerLink.label || brand.footerLink.url;
    } else {
      footerLink.hidden = true;
    }
  } else {
    footer.hidden = true;
  }

  const bLabels = cfg.banner?.labels || {};
  if (bLabels.tunnel) document.getElementById("lbl-tunnel").textContent = bLabels.tunnel;
  if (bLabels.nodes) document.getElementById("lbl-nodes").textContent = bLabels.nodes;
  if (bLabels.alerts) document.getElementById("lbl-alerts").textContent = bLabels.alerts;
  if (bLabels.updated) document.getElementById("lbl-updated").textContent = bLabels.updated;
  document.getElementById("banner-sub").textContent = cfg.banner?.subtitle || "";
}

function formatAlertBannerTemplate(tpl, counts) {
  let out = String(tpl || "");
  for (const [k, v] of Object.entries(counts || {})) {
    out = out.replaceAll(`{${k}}`, String(v ?? 0));
  }
  return out;
}

function hasServiceImpactAlerts(alertsData) {
  const impactList = portalConfig?.alerts?.serviceImpactAlerts;
  const items = alertsData?.alerts;
  if (!Array.isArray(impactList) || impactList.length === 0 || !Array.isArray(items)) {
    return false;
  }
  const impactSet = new Set(impactList.map((a) => String(a || "").trim()).filter(Boolean));
  return items.some(
    (it) => it && !it.acknowledged && !it.silenced && !it.inhibited && impactSet.has(String(it.alertname || "")),
  );
}

function updateBanner(summary, alertsData) {
  const bCfg = portalConfig?.banner || {};
  const bLabels = bCfg.labels || {};
  const banner = document.getElementById("status-banner");
  const bTitle = document.getElementById("banner-title");
  const tunnelDot = document.getElementById("pill-tunnel-dot");
  const stTunnel = document.getElementById("st-tunnel");
  const stNodes = document.getElementById("st-nodes");
  const stAlerts = document.getElementById("st-alerts");
  const stUpdated = document.getElementById("st-updated");
  const pillAlerts = document.getElementById("pill-alerts");

  const state = summary.portal_state || "operational";
  const counts = alertsData?.counts || summary.alert_counts || {};
  const totalAlerts = counts.total ?? summary.metrics?.firing_alerts ?? null;
  const actionableCrit = counts.actionableCritical ?? 0;
  const actionable = counts.actionable ?? totalAlerts ?? 0;
  const calmViewerMode =
    !viewerIsAdmin &&
    typeof bCfg.viewerAlertTitle === "string" &&
    bCfg.viewerAlertTitle.trim().length > 0 &&
    state !== "outage" &&
    state !== "partial_tunnel" &&
    Boolean(totalAlerts && totalAlerts > 0) &&
    !hasServiceImpactAlerts(alertsData);

  banner.className = `banner banner-${calmViewerMode ? "operational" : state}`;

  if (state === "outage") {
    tunnelDot.className = "dot down";
    stTunnel.textContent = bLabels.tunnelDown || "重连中";
  } else if (state === "partial_tunnel") {
    tunnelDot.className = "dot warn";
    stTunnel.textContent = bLabels.tunnelPartial || "部分离线";
  } else {
    tunnelDot.className = "dot up";
    stTunnel.textContent = bLabels.tunnelUp || "已连通";
  }

  if (calmViewerMode) {
    bTitle.textContent = formatAlertBannerTemplate(bCfg.viewerAlertTitle, {
      total: totalAlerts,
      actionable,
      actionableCritical: actionableCrit,
      acknowledged: counts.acknowledged ?? 0,
      critical: counts.critical ?? 0,
      warning: counts.warning ?? 0,
    });
  } else {
    bTitle.textContent = summary.banner_title || bCfg.operationalTitle || "系统运行正常";
  }

  const nodes = summary.nodes || {};
  if (nodes.online !== null && nodes.online !== undefined) {
    stNodes.textContent =
      nodes.total !== null && nodes.total !== undefined ? `${nodes.online} / ${nodes.total}` : String(nodes.online);
  } else {
    stNodes.textContent = "--";
  }

  stAlerts.textContent = totalAlerts !== null && totalAlerts !== undefined ? String(totalAlerts) : "--";

  if (totalAlerts && totalAlerts > 0) {
    banner.classList.add("is-interactive");
    if (!calmViewerMode && actionableCrit > 0) {
      pillAlerts.className = "banner-stat-pill pill-danger";
    } else if (actionable > 0) {
      pillAlerts.className = "banner-stat-pill pill-warn";
    } else {
      pillAlerts.className = "banner-stat-pill";
    }
  } else {
    banner.classList.remove("is-interactive");
    pillAlerts.className = "banner-stat-pill";
  }

  nav.updateNavAlertBadge(totalAlerts || 0, calmViewerMode ? 0 : actionableCrit, actionable);

  const updatedRaw = summary.updated_at || "";
  stUpdated.textContent = updatedRaw.replace("T", " ").slice(11, 19) || "--";
}

function touchBannerTimestamp() {
  const stUpdated = document.getElementById("st-updated");
  if (!stUpdated) return;
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  stUpdated.textContent = `${hh}:${mm}:${ss}`;
}

function renderDisconnectedBanner() {
  const bCfg = portalConfig?.banner || {};
  const bLabels = bCfg.labels || {};
  document.getElementById("pill-tunnel-dot").className = "dot down";
  document.getElementById("st-tunnel").textContent = bLabels.tunnelLost || "连接中断";
  document.getElementById("status-banner").className = "banner banner-outage";
  document.getElementById("banner-title").textContent = bCfg.disconnectTitle || "本地控制台连接中断";
  document.getElementById("pill-alerts").className = "banner-stat-pill";
}

async function refreshAll({ force = false, skipCompute = false, skipLlm = false } = {}) {
  if (inFlightRefresh) return inFlightRefresh;
  inFlightRefresh = (async () => {
    try {
      const fetchAlerts = capabilities.nativeAlertDrawer !== false;
      const curKind = router.getCurrentViewKind();
      const fetchInfra = hasInfraView && curKind === "infra-map";
      const fetchDiskFleet =
        fetchInfra &&
        capabilities.diskFleet !== false &&
        portalConfig?.providers?.diskFleet?.enabled !== false;
      const fetchOpticalFleet =
        fetchInfra &&
        capabilities.opticalFleet !== false &&
        portalConfig?.providers?.opticalFleet?.enabled !== false;
      const fetchCompute =
        hasComputeView &&
        (curKind === "compute-status" || curKind === "infra-map") &&
        !skipCompute;
      const fetchLlm = hasLlmView && curKind === "llm-status" && !skipLlm;

      if (fetchInfra) {
        const iv = await ensureInfraView();
        if (iv.isEnabled() && iv.needsMapLoad()) {
          ensureInfraMapLoaded();
        }
      }

      const reqs = [
        fetchConditionalJson("api/summary", "summary", { force }),
        fetchAlerts ? fetchConditionalJson("api/alerts", "alerts", { force }) : Promise.resolve(null),
        fetchInfra ? fetchConditionalJson("api/infra", "infra", { force }).catch(() => null) : Promise.resolve(null),
        fetchDiskFleet
          ? fetchConditionalJson("api/disk-fleet", "diskFleet", { force }).catch(() => null)
          : Promise.resolve(null),
        fetchOpticalFleet
          ? fetchConditionalJson("api/optical-fleet", "opticalFleet", { force }).catch(() => null)
          : Promise.resolve(null),
        fetchCompute
          ? fetchConditionalJson("api/compute-live", "compute", { force }).catch(() => null)
          : Promise.resolve(null),
        fetchLlm
          ? fetchConditionalJson("api/llm-status", "llmStatus", { force }).catch(() => null)
          : Promise.resolve(null),
      ];
      const [sumRes, alertsRes, infraRes, diskFleetRes, opticalFleetRes, computeRes, llmRes] = await Promise.all(reqs);
      if (!sumRes || !sumRes.ok) throw new Error(`HTTP ${sumRes?.status || 0}`);

      const summary = sumRes.data;
      const alertsData = alertsRes && alertsRes.ok ? alertsRes.data : cached.alerts;
      const infraData = infraRes && infraRes.ok ? infraRes.data : cached.infra;
      const diskFleetData = diskFleetRes && diskFleetRes.ok ? diskFleetRes.data : cached.diskFleet;
      const opticalFleetData =
        opticalFleetRes && opticalFleetRes.ok ? opticalFleetRes.data : cached.opticalFleet;
      const computeData = computeRes && computeRes.ok ? computeRes.data : cached.compute;

      consecutiveFailures = 0;

      const summaryUnchanged = hasRenderedSummaryOnce && sumRes.notModified && (!alertsRes || alertsRes.notModified);
      if (summaryUnchanged) {
        touchBannerTimestamp();
      } else {
        updateBanner(summary, alertsData);
        if (sumRes.notModified) {
          touchBannerTimestamp();
        }
        kpiSection.update(summary.kpis || {});
        nav.updateServicesStatus(summary.services || {});
        router.updateServices(summary.services || {});
        hasRenderedSummaryOnce = true;
      }

      if (!hasRenderedAlertsOnce || (alertsRes && alertsRes.ok && !alertsRes.notModified)) {
        alertsDrawer.render(alertsData, capabilities.nativeAlertDrawer !== false);
        if (alertsConsoleView) alertsConsoleView.updateAlerts(alertsData);
        hasRenderedAlertsOnce = true;
      }

      if (curKind === "metrics-dashboard") {
        fetchMetricsDashboard(router.getCurrentView(), null, { force });
      } else if (curKind === "llm-status") {
        fetchLlmDashboard(router.getCurrentView(), null, { force });
      } else if (curKind === "alerts-console") {
        fetchSilences();
      }

      if (
        infraView &&
        infraView.isEnabled() &&
        ((infraRes && infraRes.ok && !infraRes.notModified) ||
          (alertsRes && alertsRes.ok && !alertsRes.notModified) ||
          (diskFleetRes && diskFleetRes.ok && !diskFleetRes.notModified) ||
          (opticalFleetRes && opticalFleetRes.ok && !opticalFleetRes.notModified) ||
          (computeRes && computeRes.ok && !computeRes.notModified))
      ) {
        infraView.updateTelemetry(infraData, alertsData, diskFleetData, opticalFleetData, computeData);
      }

      if (computeRes && computeRes.ok && hasComputeView && (curKind === "compute-status" || computeView)) {
        const cv = await ensureComputeView();
        if (cv.isEnabled()) {
          if (computeRes.notModified && !force) {
            cv.touchSyncAge();
          } else if (computeRes.data) {
            cv.updateData(computeRes.data, { force });
          }
        }
      }

      if (llmRes && llmRes.ok && hasLlmView) {
        const lv = await ensureLlmView();
        if (lv.isEnabled()) {
          if (llmRes.notModified && !force) {
            lv.touchSyncAge();
          } else if (llmRes.data) {
            lv.updateStatus(llmRes.data);
          }
        }
      }
    } catch (_err) {
      consecutiveFailures += 1;
      hasRenderedSummaryOnce = false;
      renderDisconnectedBanner();
    } finally {
      inFlightRefresh = null;
    }
  })();
  return inFlightRefresh;
}

function schedulePoll() {
  if (pollTimer) clearTimeout(pollTimer);
  if (document.hidden) return;
  const baseMs = Number(portalConfig?.banner?.pollIntervalMs) || 15000;
  const backoffFactor = consecutiveFailures > 0 ? Math.min(4, 2 ** Math.min(consecutiveFailures, 2)) : 1;
  const jitter = consecutiveFailures > 0 ? 0.75 + Math.random() * 0.25 : 1;
  const delayMs = Math.round(baseMs * backoffFactor * jitter);

  pollTimer = setTimeout(async () => {
    try {
      if (!document.hidden && router.isNativePolledView()) {
        await refreshAll();
      }
    } finally {
      schedulePoll();
    }
  }, delayMs);
}

async function boot() {
  isBooting = true;
  let payload = window.__OPL_PORTAL_BOOT__ || null;
  if (!payload) {
    const cfgRes = await fetch("api/config", { cache: "no-store" });
    if (!cfgRes.ok) throw new Error(`Failed to load portal config (${cfgRes.status})`);
    payload = await cfgRes.json();
  }
  portalConfig = payload.config || {};
  capabilities = payload.capabilities || {};
  viewerPayload = payload.viewer || null;
  const isAdmin = payload.viewer?.isAdmin !== false;
  viewerIsAdmin = isAdmin;

  rebuildInfraEntitySet(portalConfig);
  applyBrandConfig(portalConfig);
  const homeView = portalConfig.brand?.homeView || "overview";
  const activeViews = (portalConfig.views || []).filter(
    (v) =>
      (isAdmin || !v.adminOnly) &&
      (v.kind !== "infra-map" || (capabilities.infraMap !== false && hasInfraCapabilityData(portalConfig))) &&
      (v.kind !== "compute-status" || capabilities.computeStatus !== false) &&
      (v.kind !== "llm-status" || capabilities.llmStatus !== false) &&
      (v.kind !== "metrics-dashboard" || capabilities.metricsDashboards !== false) &&
      (v.kind !== "alerts-console" || capabilities.alertsConsole !== false) &&
      (v.kind !== "promql-console" || capabilities.promqlConsole !== false),
  );
  activeViewsList = activeViews;
  const foundInfraView = activeViews.find((v) => v.kind === "infra-map");
  if (foundInfraView) infraViewId = foundInfraView.id;
  hasInfraView = Boolean(foundInfraView);
  hasComputeView = activeViews.some((v) => v.kind === "compute-status");
  const foundLlmView = activeViews.find((v) => v.kind === "llm-status");
  if (foundLlmView) llmViewId = foundLlmView.id;
  hasLlmView = Boolean(foundLlmView);
  const hasAlertsView = activeViews.some((v) => v.id === "alerts");

  const filteredSwitcher = portalConfig.switcher
    ? {
        ...portalConfig.switcher,
        items: (portalConfig.switcher.items || []).filter((item) => isAdmin || !item.adminOnly),
      }
    : null;
  const filteredServiceSection = portalConfig.serviceSection
    ? {
        ...portalConfig.serviceSection,
        cards: (portalConfig.serviceSection.cards || []).filter((card) => isAdmin || !card.adminOnly),
      }
    : null;

  const initialSummary =
    window.__OPL_SUMMARY_INITIAL__ && typeof window.__OPL_SUMMARY_INITIAL__ === "object"
      ? window.__OPL_SUMMARY_INITIAL__
      : null;
  if (initialSummary) {
    cached.summary = initialSummary;
    if (typeof window.__OPL_SUMMARY_ETAG__ === "string" && window.__OPL_SUMMARY_ETAG__) {
      etags.summary = window.__OPL_SUMMARY_ETAG__;
    }
  }

  const initialCompute =
    window.__OPL_COMPUTE_INITIAL__ && typeof window.__OPL_COMPUTE_INITIAL__ === "object"
      ? window.__OPL_COMPUTE_INITIAL__
      : null;
  if (initialCompute) {
    cached.compute = initialCompute;
    if (typeof window.__OPL_COMPUTE_ETAG__ === "string" && window.__OPL_COMPUTE_ETAG__) {
      etags.compute = window.__OPL_COMPUTE_ETAG__;
    }
  }

  const initialLlm =
    window.__OPL_LLM_INITIAL__ && typeof window.__OPL_LLM_INITIAL__ === "object"
      ? window.__OPL_LLM_INITIAL__
      : null;
  if (initialLlm) {
    cached.llmStatus = initialLlm;
    if (typeof window.__OPL_LLM_ETAG__ === "string" && window.__OPL_LLM_ETAG__) {
      etags.llmStatus = window.__OPL_LLM_ETAG__;
    }
  }

  nav.buildNav(activeViews);
  nav.buildSwitcher(filteredSwitcher, capabilities.appSwitcher !== false);
  nav.buildServiceCards(filteredServiceSection, capabilities.serviceMatrix !== false);
  kpiSection.build(portalConfig.kpiSection, capabilities.kpiSection !== false);
  alertsDrawer.configure(portalConfig.alerts || {}, capabilities, { canJumpAlertmanager: hasAlertsView, isAdmin });
  router.configure(
    activeViews,
    homeView,
    capabilities,
    portalConfig.offlineGuardCopy || {},
    portalConfig.viewRedirects || {},
  );

  if (initialSummary) {
    updateBanner(initialSummary, cached.alerts);
    kpiSection.update(initialSummary.kpis || {});
    nav.updateServicesStatus(initialSummary.services || {});
    router.updateServices(initialSummary.services || {});
    hasRenderedSummaryOnce = true;
  }

  document.getElementById("brand-home-btn").addEventListener("click", () => router.setView(homeView));
  syncThemeButtonCopy(document.documentElement.dataset.theme || "light");
  document.getElementById("theme-toggle").addEventListener("click", () => {
    const next = toggleTheme();
    syncThemeButtonCopy(next);
  });
  onThemeChange((theme) => {
    syncThemeButtonCopy(theme);
    router.syncEmbeddedThemes(theme);
    if (llmView) llmView.redrawCharts();
    if (metricsView) metricsView.redrawCharts();
    if (promqlView) promqlView.redrawCharts();
  });

  document.getElementById("pill-alerts").addEventListener("click", (e) => {
    e.stopPropagation();
    alertsDrawer.expandAndFocus("all");
  });

  document.getElementById("status-banner").addEventListener("click", () => {
    if (document.getElementById("status-banner").classList.contains("is-interactive")) {
      alertsDrawer.expandAndFocus("all");
    }
  });

  const refreshBtn = document.getElementById("btn-refresh");
  refreshBtn.addEventListener("click", () => {
    if (router.getCurrentViewKind() === "promql-console" && promqlView) {
      refreshBtn.classList.add("is-spinning");
      Promise.resolve(promqlView.rerun()).finally(() => {
        setTimeout(() => refreshBtn.classList.remove("is-spinning"), 300);
      });
      return;
    }
    if (!router.reloadCurrentFrame()) {
      refreshBtn.classList.add("is-spinning");
      refreshAll({ force: true }).finally(() => {
        setTimeout(() => refreshBtn.classList.remove("is-spinning"), 300);
      });
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      refreshAll().finally(schedulePoll);
    } else if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  });

  const rawHash = window.location.hash.replace(/^#/, "");
  const restoredHash = rawHash ? "" : consumePostLoginHash();
  const targetViewId = rawHash || restoredHash || homeView;
  const targetViewObj = activeViews.find((v) => v.id === targetViewId) || activeViews.find((v) => v.id === homeView);
  const initialKind = targetViewObj?.kind || "native";

  // Pre-load only the active view's heavy module before switching view so first paint is crisp and 0-FOUC
  if (initialKind === "compute-status" && hasComputeView) {
    await ensureComputeView();
  } else if (initialKind === "llm-status" && hasLlmView) {
    await ensureLlmView();
  } else if (initialKind === "infra-map" && hasInfraView) {
    await ensureInfraView();
  } else if (initialKind === "metrics-dashboard") {
    await ensureMetricsView();
  } else if (initialKind === "alerts-console") {
    await ensureAlertsConsoleView();
  } else if (initialKind === "promql-console") {
    await ensurePromqlView();
  }

  router.setView(targetViewId, Boolean(restoredHash));
  isBooting = false;
  scheduleIdleModulePrefetch(initialKind);
  await refreshAll({ skipCompute: Boolean(initialCompute), skipLlm: Boolean(initialLlm) });
  schedulePoll();
}

boot().catch((_err) => {
  isBooting = false;
  renderDisconnectedBanner();
});
