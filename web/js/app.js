import { createAlertsDrawer } from "./alerts-drawer.js";
import { renderCodeRichText } from "./format.js";
import { createFrameRouter } from "./frame-router.js";
import { createInfraMapView } from "./infra-map.js";
import { createKpiSection } from "./kpi-cards.js";
import { createServiceNavigation } from "./service-cards.js";
import { onThemeChange, toggleTheme } from "./theme.js";

let portalConfig = null;
let capabilities = {};
let pollTimer = null;
let inFlightRefresh = null;
let consecutiveFailures = 0;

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

const router = createFrameRouter({
  onViewChanged: (viewId) => {
    nav.setActiveView(viewId);
    if (router.getCurrentViewKind() === "infra-map" && infraView.isEnabled()) {
      refreshAll();
    }
  },
  onRetryProbe: () => refreshAll(),
});

function applyBrandConfig(cfg) {
  const brand = cfg.brand || {};
  document.title = brand.pageTitle || `${brand.parentName || "OPL"} · ${brand.productName || "Ops Console"}`;
  document.getElementById("brand-parent").textContent = brand.parentName || "OPL";
  document.getElementById("brand-product").textContent = brand.productName || "Ops Console";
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
      document.getElementById("top-portal-label").textContent = brand.portalAction.label || "Portal";
    } else {
      topPortalBtn.hidden = true;
    }
  }

  const topExtBtn = document.getElementById("top-external-btn");
  if (brand.externalAction?.url) {
    topExtBtn.hidden = false;
    topExtBtn.href = brand.externalAction.url;
    topExtBtn.title = brand.externalAction.title || brand.externalAction.label || "";
    document.getElementById("top-external-label").textContent = brand.externalAction.label || "Status";
  } else {
    topExtBtn.hidden = true;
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
  banner.className = `banner banner-${state}`;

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

  bTitle.textContent = summary.banner_title || bCfg.operationalTitle || "Operational";

  const nodes = summary.nodes || {};
  if (nodes.online !== null && nodes.online !== undefined) {
    stNodes.textContent =
      nodes.total !== null && nodes.total !== undefined ? `${nodes.online} / ${nodes.total}` : String(nodes.online);
  } else {
    stNodes.textContent = "--";
  }

  const counts = alertsData?.counts || summary.alert_counts || {};
  const totalAlerts = counts.total ?? summary.metrics?.firing_alerts ?? null;
  const actionableCrit = counts.actionableCritical ?? 0;
  const actionable = counts.actionable ?? totalAlerts ?? 0;

  stAlerts.textContent = totalAlerts !== null && totalAlerts !== undefined ? String(totalAlerts) : "--";

  if (totalAlerts && totalAlerts > 0) {
    banner.classList.add("is-interactive");
    if (actionableCrit > 0) {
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

  nav.updateNavAlertBadge(totalAlerts || 0, actionableCrit, actionable);

  const updatedRaw = summary.updated_at || "";
  stUpdated.textContent = updatedRaw.replace("T", " ").slice(11, 19) || "--";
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

async function refreshAll() {
  if (inFlightRefresh) return inFlightRefresh;
  inFlightRefresh = (async () => {
    try {
      const fetchAlerts = capabilities.nativeAlertDrawer !== false;
      const fetchInfra = infraView.isEnabled() && router.getCurrentViewKind() === "infra-map";
      const reqs = [
        fetch("api/summary", { cache: "no-store" }),
        fetchAlerts ? fetch("api/alerts", { cache: "no-store" }) : Promise.resolve(null),
        fetchInfra ? fetch("api/infra", { cache: "no-store" }).catch(() => null) : Promise.resolve(null),
      ];
      const [sumRes, alertsRes, infraRes] = await Promise.all(reqs);
      if (!sumRes.ok) throw new Error(`HTTP ${sumRes.status}`);
      const summary = await sumRes.json();
      const alertsData = alertsRes && alertsRes.ok ? await alertsRes.json() : null;
      const infraData = infraRes && infraRes.ok ? await infraRes.json() : null;

      consecutiveFailures = 0;
      updateBanner(summary, alertsData);
      kpiSection.update(summary.kpis || {});
      nav.updateServicesStatus(summary.services || {});
      router.updateServices(summary.services || {});
      alertsDrawer.render(alertsData, capabilities.nativeAlertDrawer !== false);
      if (infraView.isEnabled()) {
        infraView.updateTelemetry(infraData, alertsData);
      }
    } catch (_err) {
      consecutiveFailures += 1;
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
  let payload = window.__OPL_PORTAL_BOOT__ || null;
  if (!payload) {
    const cfgRes = await fetch("api/config", { cache: "no-store" });
    if (!cfgRes.ok) throw new Error(`Failed to load portal config (${cfgRes.status})`);
    payload = await cfgRes.json();
  }
  portalConfig = payload.config || {};
  capabilities = payload.capabilities || {};
  const isAdmin = payload.viewer?.isAdmin !== false;

  applyBrandConfig(portalConfig);
  const homeView = portalConfig.brand?.homeView || "overview";
  const activeViews = (portalConfig.views || []).filter(
    (v) =>
      (isAdmin || !v.adminOnly) &&
      (v.kind !== "infra-map" || (capabilities.infraMap !== false && infraView.hasData(portalConfig.infraMap))),
  );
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

  infraView.configure(portalConfig.infraMap || {}, capabilities.infraMap !== false);
  nav.buildNav(activeViews);
  nav.buildSwitcher(filteredSwitcher, capabilities.appSwitcher !== false);
  nav.buildServiceCards(filteredServiceSection, capabilities.serviceMatrix !== false);
  kpiSection.build(portalConfig.kpiSection, capabilities.kpiSection !== false);
  alertsDrawer.configure(portalConfig.alerts || {}, capabilities, { canJumpAlertmanager: hasAlertsView });
  router.configure(activeViews, homeView, capabilities, portalConfig.offlineGuardCopy || {});

  document.getElementById("brand-home-btn").addEventListener("click", () => router.setView(homeView));
  document.getElementById("theme-toggle").addEventListener("click", () => toggleTheme());
  onThemeChange((theme) => router.syncEmbeddedThemes(theme));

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
  await refreshAll();
  schedulePoll();
}

boot().catch((_err) => {
  renderDisconnectedBanner();
});
