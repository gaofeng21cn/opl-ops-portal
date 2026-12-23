import { renderCodeRichText } from "./format.js?v=20261223v10";
import { renderIconSvg } from "./icons.js?v=20261223v10";

export function createServiceNavigation({ onJumpView }) {
  const navEl = document.getElementById("topbar-nav");
  const switcherRoot = document.getElementById("switcher-root");
  const switcherBtn = document.getElementById("switcher-btn");
  const switcherPanel = document.getElementById("switcher-panel");
  const switcherCaption = document.getElementById("switcher-caption");
  const switcherGrid = document.getElementById("switcher-grid");
  const switcherFoot = document.getElementById("switcher-foot");

  const svcSection = document.getElementById("service-section");
  const svcTitle = document.getElementById("service-section-title");
  const svcMeta = document.getElementById("service-section-meta");
  const svcGrid = document.getElementById("service-grid");

  const navBtns = new Map();
  const alertBadgeEls = [];
  const switcherJumpItems = [];
  const serviceBadgeEls = [];
  let statusLabels = { online: "在线", offline: "离线", checking: "检测中" };

  function closeSwitcher() {
    switcherBtn.setAttribute("aria-expanded", "false");
    switcherPanel.hidden = true;
  }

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

  function buildNav(views = []) {
    navEl.textContent = "";
    navBtns.clear();
    alertBadgeEls.length = 0;

    for (const v of views) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "opl-wb-seg-btn";
      btn.dataset.view = v.id;
      const lbl = document.createElement("span");
      lbl.textContent = v.navLabel || v.id;
      btn.appendChild(lbl);

      if (v.showAlertBadge) {
        const badge = document.createElement("span");
        badge.className = "nav-count-badge";
        badge.hidden = true;
        btn.appendChild(badge);
        alertBadgeEls.push(badge);
      }

      btn.addEventListener("click", () => onJumpView && onJumpView(v.id));
      navEl.appendChild(btn);
      navBtns.set(v.id, btn);
    }
  }

  function buildSwitcher(switcherCfg, enabled = true) {
    switcherJumpItems.length = 0;
    switcherGrid.textContent = "";
    switcherFoot.textContent = "";
    if (!enabled || !switcherCfg || !Array.isArray(switcherCfg.items) || switcherCfg.items.length === 0) {
      switcherRoot.hidden = true;
      return;
    }

    switcherRoot.hidden = false;
    switcherCaption.textContent = switcherCfg.caption || "";

    for (const item of switcherCfg.items) {
      const isJump = Boolean(item.jumpView);
      const opensNewTab = !isJump && item.newTab !== false;
      const el = document.createElement(isJump ? "button" : "a");
      el.className = "opl-switcher__item";
      if (isJump) {
        el.type = "button";
        el.dataset.jumpView = item.jumpView;
        if (Array.isArray(item.activeViews) && item.activeViews.length > 0) {
          el.dataset.activeViews = item.activeViews.map((v) => String(v || "").trim()).filter(Boolean).join(",");
        }
        el.addEventListener("click", () => {
          closeSwitcher();
          if (onJumpView) onJumpView(item.jumpView);
        });
        switcherJumpItems.push(el);
      } else {
        el.href = item.url || "#";
        if (opensNewTab) {
          el.target = "_blank";
          el.rel = "noopener noreferrer";
        }
        el.addEventListener("click", () => closeSwitcher());
      }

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

      el.append(glyph, copy);
      if (opensNewTab) {
        const arrow = document.createElement("span");
        arrow.className = "opl-switcher__ext-arrow";
        arrow.setAttribute("aria-hidden", "true");
        arrow.innerHTML = renderIconSvg("extArrow");
        el.appendChild(arrow);
      }
      switcherGrid.appendChild(el);
    }

    if (switcherCfg.footerLink?.url) {
      const fl = document.createElement("a");
      const opensNewTab = switcherCfg.footerLink.newTab !== false;
      fl.className = "opl-switcher__foot-link";
      fl.href = switcherCfg.footerLink.url;
      if (opensNewTab) {
        fl.target = "_blank";
        fl.rel = "noopener noreferrer";
      }
      fl.addEventListener("click", () => closeSwitcher());
      const sp = document.createElement("span");
      sp.textContent = switcherCfg.footerLink.label || switcherCfg.footerLink.url;
      fl.appendChild(sp);
      if (opensNewTab) {
        fl.insertAdjacentHTML("beforeend", renderIconSvg("extArrow"));
      }
      switcherFoot.appendChild(fl);
    }
    if (switcherCfg.footerMeta) {
      const fm = document.createElement("span");
      fm.className = "opl-switcher__foot-meta";
      fm.textContent = switcherCfg.footerMeta;
      switcherFoot.appendChild(fm);
    }
  }

  function buildServiceCards(serviceCfg, enabled = true) {
    serviceBadgeEls.length = 0;
    svcGrid.textContent = "";
    if (!enabled || !serviceCfg || !Array.isArray(serviceCfg.cards) || serviceCfg.cards.length === 0) {
      svcSection.hidden = true;
      return;
    }
    if (serviceCfg.statusLabels) {
      statusLabels = { ...statusLabels, ...serviceCfg.statusLabels };
    }
    svcSection.hidden = false;
    svcTitle.textContent = serviceCfg.title || "";
    svcMeta.textContent = serviceCfg.meta || "";

    for (const card of serviceCfg.cards) {
      const article = document.createElement("article");
      article.className = "card";

      const header = document.createElement("header");
      const headLeft = document.createElement("div");
      headLeft.className = "service-head";
      const iconWrap = document.createElement("span");
      iconWrap.className = "service-icon";
      iconWrap.setAttribute("aria-hidden", "true");
      iconWrap.innerHTML = renderIconSvg(card.icon || "grid");
      const h3 = document.createElement("h3");
      h3.textContent = card.title || card.id;
      headLeft.append(iconWrap, h3);
      header.appendChild(headLeft);

      if (card.upstream) {
        const badge = document.createElement("span");
        badge.className = "badge badge-neutral";
        badge.textContent = statusLabels.checking;
        header.appendChild(badge);
        serviceBadgeEls.push({ upstream: card.upstream, el: badge });
      } else if (card.staticBadge) {
        const badge = document.createElement("span");
        badge.className = "badge badge-accent";
        badge.textContent = card.staticBadge;
        header.appendChild(badge);
      }

      article.appendChild(header);

      const desc = document.createElement("p");
      desc.className = "card-desc";
      renderCodeRichText(desc, card.description || "");
      article.appendChild(desc);

      const footer = document.createElement("footer");
      if (card.primaryAction) {
        if (card.primaryAction.jumpView) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "btn btn-primary btn-sm";
          btn.textContent = card.primaryAction.label || "打开";
          btn.addEventListener("click", () => onJumpView && onJumpView(card.primaryAction.jumpView));
          footer.appendChild(btn);
        } else if (card.primaryAction.url) {
          const a = document.createElement("a");
          a.className = "btn btn-primary btn-sm";
          a.href = card.primaryAction.url;
          if (card.primaryAction.newTab !== false) {
            a.target = "_blank";
            a.rel = "noopener noreferrer";
          }
          a.textContent = card.primaryAction.label || "打开";
          footer.appendChild(a);
        }
      }
      if (card.secondaryAction?.url) {
        const a = document.createElement("a");
        a.className = "btn btn-ghost btn-sm";
        a.href = card.secondaryAction.url;
        const isHashJump = String(card.secondaryAction.url).startsWith("#");
        if (isHashJump) {
          const targetId = String(card.secondaryAction.url).slice(1);
          a.addEventListener("click", (e) => {
            e.preventDefault();
            if (onJumpView && targetId) onJumpView(targetId);
          });
        } else if (card.secondaryAction.newTab !== false) {
          a.target = "_blank";
          a.rel = "noopener noreferrer";
        }
        const sp = document.createElement("span");
        sp.textContent = card.secondaryAction.label || "详情";
        a.appendChild(sp);
        if (!isHashJump && card.secondaryAction.newTab !== false) {
          a.insertAdjacentHTML("beforeend", renderIconSvg("extArrow"));
        }
        footer.appendChild(a);
      }
      article.appendChild(footer);
      svcGrid.appendChild(article);
    }
  }

  function setActiveView(viewId) {
    closeSwitcher();
    for (const [id, btn] of navBtns.entries()) {
      if (id === viewId) {
        btn.setAttribute("aria-current", "page");
        btn.classList.add("is-active");
        btn.scrollIntoView({ block: "nearest", inline: "nearest" });
      } else {
        btn.removeAttribute("aria-current");
        btn.classList.remove("is-active");
      }
    }
    for (const item of switcherJumpItems) {
      const matchSet = item.dataset.activeViews
        ? item.dataset.activeViews.split(",").filter(Boolean)
        : [item.dataset.jumpView];
      item.classList.toggle("is-current", matchSet.includes(viewId));
    }
  }

  function updateServicesStatus(servicesMap = {}) {
    for (const { upstream, el } of serviceBadgeEls) {
      const info = servicesMap[upstream];
      if (!info) continue;
      const up = Boolean(info.up);
      el.textContent = up ? statusLabels.online : statusLabels.offline;
      el.className = `badge ${up ? "badge-ok" : "badge-bad"}`;
    }
  }

  function updateNavAlertBadge(total, actionableCritical = 0, actionable = 0) {
    for (const el of alertBadgeEls) {
      if (!total || total <= 0) {
        el.hidden = true;
        continue;
      }
      el.hidden = false;
      el.textContent = String(total);
      if (actionableCritical > 0) {
        el.className = "nav-count-badge is-critical";
      } else if (actionable > 0) {
        el.className = "nav-count-badge";
      } else {
        el.className = "nav-count-badge is-muted";
      }
    }
  }

  return {
    buildNav,
    buildSwitcher,
    buildServiceCards,
    setActiveView,
    updateServicesStatus,
    updateNavAlertBadge,
    closeSwitcher,
  };
}
