import { createAlertsDrawer } from "./alerts-drawer.js";
import { createComputeStatusView } from "./compute-status.js";
import { renderCodeRichText } from "./format.js";
import { createFrameRouter } from "./frame-router.js";
import { createInfraMapView } from "./infra-map.js";
import { createKpiSection } from "./kpi-cards.js";
import { createServiceNavigation } from "./service-cards.js";
import { onThemeChange, toggleTheme } from "./theme.js";

let portalConfig = null;
let capabilities = {};
let viewerIsAdmin = true;
let pollTimer = null;
let inFlightRefresh = null;
let inFlightInfraMap = null;
let consecutiveFailures = 0;
let infraViewId = "infra";
let isBooting = false;
let hasRenderedSummaryOnce = false;
let hasRenderedAlertsOnce = false;

const etags = {
  summary: "",
  alerts: "",
  infra: "",
  compute: "",
  infraMap: "",
};

const cached = {
  summary: null,
  alerts: null,
  infra: null,
  compute: null,
  infraMap: null,
};

const nav = createServiceNavigation({
  onJumpView: (viewId) => router.setView(viewId),
});

const alertsDrawer = createAlertsDrawer({
  onJumpView: (viewId) => router.setView(viewId),
});

const kpiSection = createKpiSection({
  onJumpView: (viewId) => router.setView(viewId),
});

const infraView = createInfraMapView();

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
  if (!infraView.isEnabled() || !infraView.needsMapLoad()) return true;
  if (inFlightInfraMap) return inFlightInfraMap;
  inFlightInfraMap = (async () => {
    try {
      const res = await fetchConditionalJson("api/infra-map", "infraMap");
      if (res.ok && res.data?.infraMap) {
        return infraView.hydrateMapData(res.data.infraMap);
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

const computeView = createComputeStatusView({
  canLocateInfra: (nodeId) => infraView.isEnabled() && infraView.hasEntity(nodeId),
  onLocateInfra: (nodeId) => {
    if (!infraView.isEnabled()) return;
    router.setView(infraViewId);
    infraView.focusEntity(nodeId, "racks");
    if (infraView.needsMapLoad()) {
      ensureInfraMapLoaded();
    }
  },
});

const router = createFrameRouter({
  onViewChanged: (viewId) => {
    nav.setActiveView(viewId);
    const curKind = router.getCurrentViewKind();
    if (curKind === "infra-map" && infraView.isEnabled()) {
      if (infraView.needsMapLoad()) {
        ensureInfraMapLoaded();
      }
      infraView.notifyShown();
    } else if (curKind === "compute-status" && computeView.isEnabled()) {
      computeView.notifyShown();
    }
    if (
      !isBooting &&
      ((curKind === "infra-map" && infraView.isEnabled()) ||
        (curKind === "compute-status" && computeView.isEnabled()))
    ) {
      refreshAll();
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
  if (brandMarkEl && rawLogoUrl.startsWith("/") && !rawLogoUrl.startsWith("//")) {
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

async function refreshAll({ force = false, skipCompute = false } = {}) {
  if (inFlightRefresh) return inFlightRefresh;
  inFlightRefresh = (async () => {
    try {
      const fetchAlerts = capabilities.nativeAlertDrawer !== false;
      const curKind = router.getCurrentViewKind();
      const fetchInfra = infraView.isEnabled() && curKind === "infra-map";
      const fetchCompute = computeView.isEnabled() && curKind === "compute-status" && !skipCompute;

      if (fetchInfra && infraView.needsMapLoad()) {
        ensureInfraMapLoaded();
      }

      const reqs = [
        fetchConditionalJson("api/summary", "summary", { force }),
        fetchAlerts ? fetchConditionalJson("api/alerts", "alerts", { force }) : Promise.resolve(null),
        fetchInfra ? fetchConditionalJson("api/infra", "infra", { force }).catch(() => null) : Promise.resolve(null),
        fetchCompute
          ? fetchConditionalJson("api/compute-status?slim=1", "compute", { force }).catch(() => null)
          : Promise.resolve(null),
      ];
      const [sumRes, alertsRes, infraRes, computeRes] = await Promise.all(reqs);
      if (!sumRes || !sumRes.ok) throw new Error(`HTTP ${sumRes?.status || 0}`);

      const summary = sumRes.data;
      const alertsData = alertsRes && alertsRes.ok ? alertsRes.data : cached.alerts;
      const infraData = infraRes && infraRes.ok ? infraRes.data : cached.infra;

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
        hasRenderedAlertsOnce = true;
      }

      if (
        infraView.isEnabled() &&
        ((infraRes && infraRes.ok && !infraRes.notModified) || (alertsRes && alertsRes.ok && !alertsRes.notModified))
      ) {
        infraView.updateTelemetry(infraData, alertsData);
      }

      if (computeView.isEnabled() && computeRes && computeRes.ok) {
        if (computeRes.notModified && !force) {
          computeView.touchSyncAge();
        } else if (computeRes.data) {
          computeView.updateData(computeRes.data, { force });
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
  const isAdmin = payload.viewer?.isAdmin !== false;
  viewerIsAdmin = isAdmin;

  applyBrandConfig(portalConfig);
  const homeView = portalConfig.brand?.homeView || "overview";
  const activeViews = (portalConfig.views || []).filter(
    (v) =>
      (isAdmin || !v.adminOnly) &&
      (v.kind !== "infra-map" ||
        (capabilities.infraMap !== false &&
          infraView.hasData(portalConfig.infraMap, portalConfig.infraMapMeta))) &&
      (v.kind !== "compute-status" || capabilities.computeStatus !== false),
  );
  const foundInfraView = activeViews.find((v) => v.kind === "infra-map");
  if (foundInfraView) infraViewId = foundInfraView.id;
  const hasComputeView = activeViews.some((v) => v.kind === "compute-status");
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

  infraView.configure(
    portalConfig.infraMap || {},
    capabilities.infraMap !== false,
    portalConfig.alerts?.alertNames || {},
    portalConfig.infraMapMeta || null,
  );
  computeView.setViewer(payload.viewer || null);
  computeView.configure(portalConfig.computeStatus || {}, capabilities.computeStatus !== false, hasComputeView);

  const initialCompute =
    window.__OPL_COMPUTE_INITIAL__ && typeof window.__OPL_COMPUTE_INITIAL__ === "object"
      ? window.__OPL_COMPUTE_INITIAL__
      : null;
  if (initialCompute) {
    cached.compute = initialCompute;
    if (typeof window.__OPL_COMPUTE_ETAG__ === "string" && window.__OPL_COMPUTE_ETAG__) {
      etags.compute = window.__OPL_COMPUTE_ETAG__;
    }
    if (computeView.isEnabled()) {
      computeView.updateData(initialCompute);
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

  document.getElementById("brand-home-btn").addEventListener("click", () => router.setView(homeView));
  syncThemeButtonCopy(document.documentElement.dataset.theme || "light");
  document.getElementById("theme-toggle").addEventListener("click", () => {
    const next = toggleTheme();
    syncThemeButtonCopy(next);
  });
  onThemeChange((theme) => {
    syncThemeButtonCopy(theme);
    router.syncEmbeddedThemes(theme);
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
    if (!router.reloadCurrentFrame()) {
      refreshBtn.classList.add("is-spinning");
      refreshAll().finally(() => {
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

  const initialHash = window.location.hash.replace(/^#/, "");
  router.setView(initialHash || homeView, false);
  isBooting = false;
  await refreshAll({ skipCompute: Boolean(initialCompute) });
  schedulePoll();
}

boot().catch((_err) => {
  isBooting = false;
  renderDisconnectedBanner();
});
