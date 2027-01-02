import { createCostLedgerRenderer, el } from "./cost-ledger.js?v=20261231v30";
import { formatDurationSince, renderCodeRichText } from "./format.js?v=20261231v30";
import { renderIconSvg } from "./icons.js?v=20261231v30";
import { onThemeChange, toggleTheme } from "./theme.js?v=20261231v30";

const rootEl = document.getElementById("view-cost");
const footerEl = document.getElementById("cost-footer");
const footerNoteEl = document.getElementById("cost-footer-note");
const footerLinkEl = document.getElementById("cost-footer-link");
const switcherRoot = document.getElementById("switcher-root");
const switcherBtn = document.getElementById("switcher-btn");
const switcherPanel = document.getElementById("switcher-panel");
const switcherCaption = document.getElementById("switcher-caption");
const switcherGrid = document.getElementById("switcher-grid");
const switcherFoot = document.getElementById("switcher-foot");
const costNavEl = document.getElementById("cost-topbar-nav");

const ledger = createCostLedgerRenderer();
let portalConfig = {};
let viewerIsAdmin = false;
let viewerUsername = "";
let payload = null;
let lastEtag = "";
let lastRenderedSig = "";
let pollTimer = null;
let ageTickTimer = null;
let inFlight = null;
let consecutiveFailures = 0;

function syncThemeButtonCopy(theme) {
  const btn = document.getElementById("theme-toggle");
  if (!btn) return;
  const label = theme === "dark" ? "切换至浅色模式" : "切换至深色模式";
  btn.setAttribute("aria-label", label);
  btn.setAttribute("title", label);
}

function closeSwitcher() {
  if (!switcherBtn || !switcherPanel) return;
  switcherBtn.setAttribute("aria-expanded", "false");
  switcherPanel.hidden = true;
}

if (switcherBtn && switcherPanel) {
  switcherBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = switcherPanel.hidden;
    switcherPanel.hidden = !open;
    switcherBtn.setAttribute("aria-expanded", open ? "true" : "false");
  });
  document.addEventListener("click", (e) => {
    if (!switcherPanel.hidden && !switcherPanel.contains(e.target) && !switcherBtn.contains(e.target)) {
      closeSwitcher();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !switcherPanel.hidden) {
      closeSwitcher();
      switcherBtn.focus();
    }
  });
}

function normalizeUrlBase(raw, fallback) {
  const val = String(raw || fallback || "/ops-portal/").trim();
  return val.endsWith("/") ? val : `${val}/`;
}

function isCurrentCostPath(url) {
  const raw = String(url || "").trim();
  return raw === "/cost" || raw === "/cost/" || raw.startsWith("/cost/#");
}

function buildStandaloneSwitcher(switcherCfg, enabled, opsPortalBase, costCfg = {}) {
  if (!switcherRoot || !switcherGrid || !switcherFoot) return;
  switcherGrid.textContent = "";
  switcherFoot.textContent = "";
  const items = Array.isArray(switcherCfg?.items)
    ? switcherCfg.items.filter((it) => viewerIsAdmin || !it.adminOnly)
    : [];
  if (!enabled || items.length === 0) {
    switcherRoot.hidden = true;
    return;
  }

  switcherRoot.hidden = false;
  switcherCaption.textContent = switcherCfg.caption || "";

  for (const item of items) {
    const a = document.createElement("a");
    const isCurrent = isCurrentCostPath(item.url);
    a.className = `opl-switcher__item ${isCurrent ? "is-current" : ""}`.trim();
    if (item.jumpView) {
      a.href = `${opsPortalBase}#${item.jumpView}`;
    } else {
      a.href = item.url || "#";
    }
    if (isCurrent) {
      a.setAttribute("aria-current", "page");
    } else if (!item.jumpView && item.newTab !== false) {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    }
    a.addEventListener("click", () => closeSwitcher());

    const glyph = document.createElement("span");
    glyph.className = "opl-switcher__glyph";
    glyph.setAttribute("aria-hidden", "true");
    glyph.innerHTML = renderIconSvg(item.icon || "grid");

    const copy = document.createElement("span");
    copy.className = "opl-switcher__copy";
    const nameEl = document.createElement("span");
    nameEl.className = "opl-switcher__name";
    nameEl.textContent = item.name || item.id;
    const descEl = document.createElement("span");
    descEl.className = "opl-switcher__desc";
    descEl.textContent = item.desc || "";
    copy.append(nameEl, descEl);

    a.append(glyph, copy);
    if (a.target === "_blank") {
      const arrow = document.createElement("span");
      arrow.className = "opl-switcher__ext-arrow";
      arrow.setAttribute("aria-hidden", "true");
      arrow.innerHTML = renderIconSvg("extArrow");
      a.appendChild(arrow);
    }
    switcherGrid.appendChild(a);
  }

  const footLink = costCfg?.switcherFooterLink ?? switcherCfg?.footerLink;
  if (footLink?.url) {
    const fl = document.createElement("a");
    const opensNewTab = footLink.newTab !== false;
    fl.className = "opl-switcher__foot-link";
    fl.href = footLink.url;
    if (opensNewTab) {
      fl.target = "_blank";
      fl.rel = "noopener noreferrer";
    }
    fl.addEventListener("click", () => closeSwitcher());
    const sp = document.createElement("span");
    sp.textContent = footLink.label || footLink.url;
    fl.appendChild(sp);
    if (opensNewTab) {
      fl.insertAdjacentHTML("beforeend", renderIconSvg("extArrow"));
    }
    switcherFoot.appendChild(fl);
  }
  const metaText = costCfg?.switcherFooterMeta ?? switcherCfg?.footerMeta ?? "";
  if (metaText) {
    const fm = document.createElement("span");
    fm.className = "opl-switcher__foot-meta";
    fm.textContent = metaText;
    switcherFoot.appendChild(fm);
  }
}

function buildCompactTopNav(costCfg, brandCfg, opsPortalBase) {
  if (!costNavEl) return;
  costNavEl.textContent = "";
  const navItems = [
    { label: costCfg.navCurrentLabel || "资源账单", href: "/cost/", current: true },
    { label: costCfg.computeLabel || "实时算力", href: costCfg.computeUrl || `${opsPortalBase}#compute`, current: false },
    ...(brandCfg.portalAction?.url
      ? [{ label: brandCfg.portalAction.label || "计算工作台", href: brandCfg.portalAction.url, current: false }]
      : []),
  ];
  for (const item of navItems) {
    const a = el("a", `opl-wb-seg-btn ${item.current ? "is-active" : ""}`.trim(), item.label);
    a.href = item.href;
    if (item.current) {
      a.setAttribute("aria-current", "page");
    }
    costNavEl.appendChild(a);
  }
}

function applyChrome(cfg, caps) {
  const brand = cfg.brand || {};
  const costCfg = cfg.costLedger || {};
  const opsPortalBase = normalizeUrlBase(costCfg.opsPortalUrl, "/ops-portal/");

  const parentName = brand.parentName || "OPL";
  const productName = costCfg.productName || "资源与成本账单";
  document.title = costCfg.pageTitle || `${parentName} · ${productName}`;
  document.getElementById("brand-parent").textContent = parentName;
  document.getElementById("brand-product").textContent = productName;

  const brandMarkEl = document.querySelector("#cost-brand-home .opl-wb-mark");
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

  buildCompactTopNav(costCfg, brand, opsPortalBase);
  buildStandaloneSwitcher(cfg.switcher, caps.appSwitcher !== false, opsPortalBase, costCfg);

  const fNote = costCfg.footerNote || "";
  const fLink = costCfg.quotaDocUrl || brand.footerLink?.url || "";
  const fLinkLabel = costCfg.quotaDocLabel || brand.footerLink?.label || fLink;
  if (footerEl && (fNote || fLink)) {
    footerEl.hidden = false;
    if (footerNoteEl) renderCodeRichText(footerNoteEl, fNote);
    if (footerLinkEl && fLink) {
      footerLinkEl.hidden = false;
      footerLinkEl.href = fLink;
      const lbl = document.getElementById("cost-footer-link-label");
      if (lbl) lbl.textContent = fLinkLabel;
    } else if (footerLinkEl) {
      footerLinkEl.hidden = true;
    }
  } else if (footerEl) {
    footerEl.hidden = true;
  }
}

function getSyncBadgeSpec() {
  if (!payload) {
    return { cls: "badge badge-neutral cost-sync-badge", text: "正在读取快照…", dot: "" };
  }
  if (!payload.available) {
    return { cls: "badge badge-warn cost-sync-badge", text: "采集快照暂未就绪", dot: "warn" };
  }
  if (payload.is_stale) {
    const mins = typeof payload.age_sec === "number" ? Math.round(payload.age_sec / 60) : "--";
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
  const badgeEl = rootEl?.querySelector("[data-cost-sync-badge]");
  if (!badgeEl) return;
  const spec = getSyncBadgeSpec();
  const sig = `${spec.cls}|${spec.dot}|${spec.text}`;
  if (badgeEl.dataset.syncBadgeSig === sig) return;
  badgeEl.className = spec.cls;
  badgeEl.dataset.syncBadgeSig = sig;
  const children = [];
  if (spec.dot) {
    children.push(el("span", `dot ${spec.dot}`));
  }
  children.push(el("span", "", spec.text));
  badgeEl.replaceChildren(...children);
}

function renderHeaderBar() {
  const costCfg = portalConfig.costLedger || {};
  const csCfg = portalConfig.computeStatus || {};
  const opsPortalBase = normalizeUrlBase(costCfg.opsPortalUrl, "/ops-portal/");

  const bar = el("div", "compute-head-card cost-hero-card");
  const left = el("div", "compute-head-left");

  const titleRow = el("div", "compute-head-title-row");
  titleRow.appendChild(
    el("h1", "compute-head-title cost-hero-title", costCfg.title || "全员资源占用与云计算成本账单"),
  );

  const spec = getSyncBadgeSpec();
  const syncBadge = el("span", spec.cls);
  syncBadge.dataset.costSyncBadge = "1";
  if (spec.dot) {
    syncBadge.appendChild(el("span", `dot ${spec.dot}`));
  }
  syncBadge.appendChild(el("span", "", spec.text));
  titleRow.appendChild(syncBadge);

  const clusterSum = payload?.snapshot?.clusterSummary;
  if (clusterSum && Number(clusterSum.totalTrainingGpus) > 0) {
    const freeGpus = Number(clusterSum.freeTrainingGpus) || 0;
    const totGpus = Number(clusterSum.totalTrainingGpus) || 0;
    const livePill = el(
      "a",
      `cost-cluster-pill ${freeGpus > 0 ? "is-free" : "is-busy"}`,
      `空闲训练卡 ${freeGpus}/${totGpus} →`,
    );
    livePill.href = costCfg.computeUrl || `${opsPortalBase}#compute`;
    livePill.title = "跳转至实时算力空闲与同侪协调看板";
    titleRow.appendChild(livePill);
  }
  left.appendChild(titleRow);

  left.appendChild(
    el(
      "p",
      "compute-head-sub cost-hero-sub",
      costCfg.subtitle ||
        "面向全组公开透明：按统一云计算按量单价折算每位成员的 CPU、加速卡（GPU/PPU）、分层存储（容量 × 时长）与大模型 API Token 成本，引导按需用机、及时释放空占卡位并规范清理/归档历史占盘。",
    ),
  );
  bar.appendChild(left);

  const actions = el("div", "compute-head-actions cost-hero-actions");

  if (payload?.snapshot?.cloudCost) {
    const rateOpen = ledger.isRateDrawerOpen();
    const rateBtn = el(
      "button",
      `btn btn-sm cost-rate-toggle-btn ${rateOpen ? "is-open" : ""}`.trim(),
      rateOpen ? "计费单价标准 ▴" : "计费单价标准 ▾",
    );
    rateBtn.type = "button";
    rateBtn.setAttribute("aria-expanded", rateOpen ? "true" : "false");
    rateBtn.title = "展开或收起算力、分层存储（10× 冷热价差）与大模型 Token 折算单价标准";
    rateBtn.addEventListener("click", () => {
      ledger.toggleRateDrawer();
      render();
    });
    actions.appendChild(rateBtn);
  }

  const docLinks = [
    { url: costCfg.storageDocUrl || csCfg.storageDocUrl, label: costCfg.storageDocLabel || "存储目录规范" },
    { url: costCfg.quotaDocUrl, label: costCfg.quotaDocLabel || "分级权限与配额" },
  ];
  for (const act of docLinks) {
    if (!act.url) continue;
    const a = el("a", "btn btn-sm", act.label);
    a.href = act.url;
    actions.appendChild(a);
  }

  if (actions.childNodes.length > 0) {
    bar.appendChild(actions);
  }
  return bar;
}

function computePayloadSig(p) {
  if (!p) return "null";
  if (!p.available || !p.snapshot) {
    return `unavail:${p.error || ""}`;
  }
  return `ok:${p.collected_at || ""}:${p.is_stale ? 1 : 0}:${(p.snapshot.userResources || []).length}`;
}

function render() {
  if (!rootEl) return;
  const prevScrollEl = rootEl.querySelector(".compute-table-scroll");
  const prevScrollLeft = prevScrollEl ? prevScrollEl.scrollLeft : 0;

  rootEl.textContent = "";

  const container = el("div", "container compute-container cost-container");
  container.appendChild(renderHeaderBar());

  if (!payload || !payload.available || !payload.snapshot) {
    const emptyCard = el("section", "compute-card");
    emptyCard.appendChild(
      el(
        "div",
        "alert-empty",
        payload && payload.error
          ? `正在等待控制面采集器快照同步（${payload.error}）`
          : "正在加载全员资源占用与云计算成本账单快照…",
      ),
    );
    container.appendChild(emptyCard);
    rootEl.appendChild(container);
    lastRenderedSig = computePayloadSig(payload);
    return;
  }

  const snap = payload.snapshot;
  const users = Array.isArray(snap.userResources) ? snap.userResources : [];
  container.appendChild(
    ledger.renderSection({
      users,
      cloudCost: snap.cloudCost,
      rootEl,
      onRerender: render,
      showHeading: false,
      viewerUsername,
    }),
  );

  rootEl.appendChild(container);
  const nextScrollEl = rootEl.querySelector(".compute-table-scroll");
  if (nextScrollEl && prevScrollLeft > 0) {
    nextScrollEl.scrollLeft = prevScrollLeft;
  }
  lastRenderedSig = computePayloadSig(payload);
  ledger.restoreFocus(rootEl);
}

async function fetchLedgerSnapshot() {
  const headers = {};
  if (lastEtag) {
    headers["If-None-Match"] = lastEtag;
  }
  let res = await fetch("api/cost-ledger", { cache: "no-cache", headers });
  if (res.status === 404) {
    res = await fetch("api/compute-status", { cache: "no-cache", headers });
  }
  return res;
}

async function refreshData({ force = false } = {}) {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    let shouldRender = force || !lastRenderedSig;
    try {
      const res = await fetchLedgerSnapshot();
      if (res.status === 304) {
        consecutiveFailures = 0;
        updateSyncBadgeInPlace();
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const etagHeader = res.headers.get("ETag");
      if (etagHeader) {
        lastEtag = etagHeader;
      }
      const nextPayload = await res.json();
      const nextSig = computePayloadSig(nextPayload);
      payload = nextPayload;
      consecutiveFailures = 0;
      if (nextSig !== lastRenderedSig || force) {
        shouldRender = true;
      } else {
        updateSyncBadgeInPlace();
      }
    } catch (err) {
      consecutiveFailures += 1;
      if (!payload) {
        payload = { available: false, error: err?.message || "接口暂不可达" };
        shouldRender = true;
      }
    } finally {
      if (shouldRender) {
        render();
      }
      inFlight = null;
    }
  })();
  return inFlight;
}

function schedulePoll() {
  if (pollTimer) clearTimeout(pollTimer);
  if (document.hidden) return;
  const baseMs = Math.max(30000, Number(portalConfig?.costLedger?.pollIntervalMs) || 60000);
  const backoff = consecutiveFailures > 0 ? Math.min(4, 2 ** Math.min(consecutiveFailures, 2)) : 1;
  const jitter = consecutiveFailures > 0 ? 0.75 + Math.random() * 0.25 : 1;
  pollTimer = setTimeout(async () => {
    try {
      if (!document.hidden) {
        await refreshData();
      }
    } finally {
      schedulePoll();
    }
  }, Math.round(baseMs * backoff * jitter));
}

function startAgeTicker() {
  if (ageTickTimer) clearInterval(ageTickTimer);
  ageTickTimer = setInterval(() => {
    if (!document.hidden && payload?.available) {
      updateSyncBadgeInPlace();
    }
  }, 15000);
}

async function boot() {
  let bootPayload = window.__OPL_PORTAL_BOOT__ || null;
  if (!bootPayload) {
    const res = await fetch("api/config", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    bootPayload = await res.json();
  }
  portalConfig = bootPayload.config || {};
  const capabilities = bootPayload.capabilities || {};
  viewerIsAdmin = bootPayload.viewer?.isAdmin !== false;
  viewerUsername = String(bootPayload.viewer?.username || "").trim();

  applyChrome(portalConfig, capabilities);

  syncThemeButtonCopy(document.documentElement.dataset.theme || "light");
  document.getElementById("theme-toggle")?.addEventListener("click", () => {
    const next = toggleTheme();
    syncThemeButtonCopy(next);
  });
  onThemeChange((theme) => syncThemeButtonCopy(theme));

  const refreshBtn = document.getElementById("btn-refresh");
  if (refreshBtn) {
    refreshBtn.addEventListener("click", () => {
      refreshBtn.classList.add("is-spinning");
      refreshData({ force: true }).finally(() => {
        setTimeout(() => refreshBtn.classList.remove("is-spinning"), 300);
      });
    });
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      updateSyncBadgeInPlace();
      refreshData().finally(schedulePoll);
    } else if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  });

  if (window.__OPL_COST_INITIAL__ && typeof window.__OPL_COST_INITIAL__ === "object") {
    payload = window.__OPL_COST_INITIAL__;
    if (typeof window.__OPL_COST_ETAG__ === "string") {
      lastEtag = window.__OPL_COST_ETAG__;
    }
    render();
  } else {
    render();
    await refreshData({ force: true });
  }

  startAgeTicker();
  schedulePoll();
}

boot().catch((err) => {
  if (!payload) {
    payload = { available: false, error: err?.message || "加载配置失败" };
  }
  render();
});
