import { formatMetric } from "./format.js?v=20261223v13";
import { renderIconSvg } from "./icons.js?v=20261223v13";

export function createKpiSection({ onJumpView }) {
  const sectionEl = document.getElementById("kpi-section");
  const titleEl = document.getElementById("kpi-section-title");
  const metaEl = document.getElementById("kpi-section-meta");
  const gridEl = document.getElementById("kpi-grid");

  const cardRefs = new Map();

  function build(kpiCfg, enabled = true) {
    cardRefs.clear();
    gridEl.textContent = "";
    if (!enabled || !kpiCfg || !Array.isArray(kpiCfg.cards) || kpiCfg.cards.length === 0) {
      sectionEl.hidden = true;
      return;
    }

    sectionEl.hidden = false;
    titleEl.textContent = kpiCfg.title || "";
    metaEl.textContent = kpiCfg.meta || "";

    for (const card of kpiCfg.cards) {
      const article = document.createElement("article");
      article.className = "kpi-card";

      const header = document.createElement("div");
      header.className = "kpi-label";
      const titleSpan = document.createElement("span");
      titleSpan.className = "kpi-title";
      titleSpan.textContent = card.title || card.id;
      header.appendChild(titleSpan);

      if (card.badge) {
        const badgeSpan = document.createElement("span");
        badgeSpan.className = "badge badge-neutral";
        badgeSpan.textContent = card.badge;
        header.appendChild(badgeSpan);
      }
      article.appendChild(header);

      const body = document.createElement("div");
      body.className = "kpi-body";

      const headlineRow = document.createElement("div");
      headlineRow.className = "kpi-headline-row";

      const valEl = document.createElement("div");
      valEl.className = "kpi-value";
      valEl.textContent = "--";
      headlineRow.appendChild(valEl);

      let capTextEl = null;
      let capStrongEl = null;
      let capBarFillEl = null;
      if (card.capacity) {
        capTextEl = document.createElement("span");
        capTextEl.className = "kpi-cap-inline";
        const lbl = document.createElement("span");
        lbl.textContent = `${card.capacity.label || "水位"} `;
        capStrongEl = document.createElement("strong");
        capStrongEl.textContent = "--";
        capTextEl.append(lbl, capStrongEl);
        headlineRow.appendChild(capTextEl);
      }
      body.appendChild(headlineRow);

      if (card.capacity) {
        const capBar = document.createElement("div");
        capBar.className = "cap-bar";
        capBar.setAttribute("aria-hidden", "true");
        capBarFillEl = document.createElement("div");
        capBarFillEl.className = "cap-fill";
        capBarFillEl.style.width = "0%";
        capBar.appendChild(capBarFillEl);
        body.appendChild(capBar);
      }

      let rwReadEl = null;
      let rwWriteEl = null;
      let rwReadValEl = null;
      let rwWriteValEl = null;

      if (card.rwSplit) {
        const rwBar = document.createElement("div");
        rwBar.className = "rw-bar";
        rwBar.setAttribute("aria-hidden", "true");
        rwReadEl = document.createElement("div");
        rwReadEl.className = "rw-read";
        rwReadEl.style.width = "50%";
        rwWriteEl = document.createElement("div");
        rwWriteEl.className = "rw-write";
        rwWriteEl.style.width = "50%";
        rwBar.append(rwReadEl, rwWriteEl);
        body.appendChild(rwBar);
      }

      const pillsWrap = document.createElement("div");
      pillsWrap.className = "kpi-pills";

      if (card.rwSplit) {
        const rPill = buildMetricPill("read", card.rwSplit.readLabel || "读");
        rwReadValEl = rPill.valEl;
        const wPill = buildMetricPill("write", card.rwSplit.writeLabel || "写");
        rwWriteValEl = wPill.valEl;
        pillsWrap.append(rPill.el, wPill.el);
      }

      const extraPillRefs = [];
      for (const pill of card.pills || []) {
        const p = buildMetricPill(pill.dot || "net", pill.label || pill.id);
        pillsWrap.appendChild(p.el);
        extraPillRefs.push({ cfg: pill, valEl: p.valEl });
      }
      if (pillsWrap.childNodes.length > 0) {
        body.appendChild(pillsWrap);
      }
      if (card.capacity && card.rwSplit && pillsWrap.childNodes.length > 0) {
        article.classList.add("is-full-kpi");
      }

      article.appendChild(body);

      const footer = document.createElement("footer");
      if (card.primaryAction) {
        if (card.primaryAction.jumpView) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "btn btn-primary btn-sm";
          btn.textContent = card.primaryAction.label || "查看";
          btn.addEventListener("click", () => onJumpView && onJumpView(card.primaryAction.jumpView));
          footer.appendChild(btn);
        } else if (card.primaryAction.url) {
          const a = document.createElement("a");
          a.className = "btn btn-primary btn-sm";
          a.href = card.primaryAction.url;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.textContent = card.primaryAction.label || "查看";
          footer.appendChild(a);
        }
      }
      if (card.secondaryAction?.url) {
        const a = document.createElement("a");
        a.className = "btn btn-ghost btn-sm";
        a.href = card.secondaryAction.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        const span = document.createElement("span");
        span.textContent = card.secondaryAction.label || "详情";
        a.appendChild(span);
        a.insertAdjacentHTML("beforeend", renderIconSvg("extArrow"));
        footer.appendChild(a);
      }
      article.appendChild(footer);
      gridEl.appendChild(article);

      cardRefs.set(card.id, {
        article,
        cfg: card,
        valEl,
        capTextEl,
        capStrongEl,
        capBarFillEl,
        rwReadEl,
        rwWriteEl,
        rwReadValEl,
        rwWriteValEl,
        extraPillRefs,
      });
    }
  }

  function buildMetricPill(dotClass, label) {
    const el = document.createElement("span");
    el.className = "metric-pill";
    const dot = document.createElement("span");
    dot.className = `pill-dot ${dotClass}`;
    dot.setAttribute("aria-hidden", "true");
    const lbl = document.createElement("span");
    lbl.className = "metric-pill-label";
    lbl.textContent = label;
    const valEl = document.createElement("span");
    valEl.className = "metric-pill-value";
    valEl.textContent = "--";
    el.append(dot, lbl, valEl);
    return { el, valEl };
  }

  function update(kpiValues = {}) {
    for (const [id, ref] of cardRefs.entries()) {
      const data = kpiValues[id] || {};
      const headlineUnit = ref.cfg.headline?.unit || "bps";
      ref.valEl.textContent = formatMetric(data.headline, headlineUnit);

      if (ref.cfg.capacity && ref.capStrongEl && ref.capBarFillEl) {
        const capUnit = ref.cfg.capacity.unit || "ratio_percent";
        const rawCap = data.capacity;
        if (rawCap !== null && rawCap !== undefined && Number.isFinite(Number(rawCap))) {
          const pct = capUnit === "ratio_percent" ? Number(rawCap) * 100 : Number(rawCap);
          const clamped = Math.max(0, Math.min(100, pct));
          ref.capStrongEl.textContent = `${clamped.toFixed(1)}%`;
          ref.capBarFillEl.style.width = `${clamped.toFixed(1)}%`;
          const warnPct = ref.cfg.capacity.warnPct ?? 80;
          const dangerPct = ref.cfg.capacity.dangerPct ?? 90;
          const level = clamped >= dangerPct ? "is-danger" : clamped >= warnPct ? "is-warn" : "";
          ref.capBarFillEl.className = `cap-fill${level ? ` ${level}` : ""}`;
          ref.capTextEl.className = `kpi-cap-inline${level ? ` ${level}` : ""}`;
          ref.article.classList.toggle("is-cap-danger", clamped >= dangerPct);
          ref.article.classList.toggle("is-cap-warn", clamped >= warnPct && clamped < dangerPct);
          ref.article.classList.toggle("is-cap-ok", clamped < warnPct);
        } else {
          ref.capStrongEl.textContent = "--";
          ref.capBarFillEl.style.width = "0%";
          ref.capBarFillEl.className = "cap-fill";
          ref.capTextEl.className = "kpi-cap-inline";
          ref.article.classList.remove("is-cap-danger", "is-cap-warn", "is-cap-ok");
        }
      }

      if (ref.cfg.rwSplit && ref.rwReadEl && ref.rwWriteEl) {
        const rwUnit = ref.cfg.rwSplit.unit || "bps";
        const rVal = data.read;
        const wVal = data.write;
        if (ref.rwReadValEl) ref.rwReadValEl.textContent = formatMetric(rVal, rwUnit);
        if (ref.rwWriteValEl) ref.rwWriteValEl.textContent = formatMetric(wVal, rwUnit);

        const rv = Number(rVal || 0);
        const wv = Number(wVal || 0);
        const total = rv + wv;
        if (!Number.isFinite(total) || total <= 0) {
          ref.rwReadEl.style.width = "50%";
          ref.rwWriteEl.style.width = "50%";
        } else {
          const rp = Math.max(4, Math.min(96, Math.round((rv / total) * 100)));
          ref.rwReadEl.style.width = `${rp}%`;
          ref.rwWriteEl.style.width = `${100 - rp}%`;
        }
      }

      const pillsData = data.pills || {};
      for (const pRef of ref.extraPillRefs) {
        pRef.valEl.textContent = formatMetric(pillsData[pRef.cfg.id], pRef.cfg.unit || "number");
      }
    }
  }

  return { build, update };
}
