import { formatMetricValue, resolveThresholdLevel } from "./metrics/formatters.js?v=20261223v13";
import { createTimeSeriesChart } from "./metrics/ts-chart.js?v=20261223v13";

const RANGE_LABELS = {
  "15m": "15分钟",
  "1h": "1小时",
  "3h": "3小时",
  "6h": "6小时",
  "24h": "24小时",
  "7d": "7天",
};

function panelSpanClass(span) {
  if (span <= 4) return "obs-span-4";
  if (span <= 6) return "obs-span-6";
  if (span <= 12) return "obs-span-12";
  return "obs-span-24";
}

export function createMetricsDashboardView({ onRangeChange }) {
  const root = document.getElementById("view-metrics");
  const views = new Map();
  const rangeByView = new Map();
  const dataByView = new Map();
  let activeViewId = "";
  let chartRefs = [];

  function destroyCharts() {
    for (const c of chartRefs) {
      try {
        c.destroy();
      } catch (_e) {}
    }
    chartRefs = [];
  }

  function configure(viewEntries = []) {
    views.clear();
    for (const v of viewEntries) {
      if (v && v.kind === "metrics-dashboard" && v.id) {
        views.set(v.id, v);
        if (!rangeByView.has(v.id)) {
          rangeByView.set(v.id, v.defaultRange || "1h");
        }
      }
    }
  }

  function getSelectedRange(viewId) {
    return rangeByView.get(viewId) || views.get(viewId)?.defaultRange || "1h";
  }

  function renderStatBody(panel) {
    const box = document.createElement("div");
    box.className = "obs-stat";
    if (panel.error) {
      const err = document.createElement("span");
      err.className = "obs-stat__sub";
      err.textContent = "指标查询失败";
      box.appendChild(err);
      return box;
    }
    const items = Array.isArray(panel.items) ? panel.items : [];
    if (items.length <= 1) {
      const val = document.createElement("div");
      const level = resolveThresholdLevel(panel.value, panel.thresholds, panel.unit, panel.title);
      val.className = `obs-stat__value${level ? ` is-${level}` : ""}`;
      val.textContent = formatMetricValue(panel.value, panel.unit);
      box.appendChild(val);
      if (panel.subLabel && panel.subLabel !== "value") {
        const sub = document.createElement("div");
        sub.className = "obs-stat__sub";
        sub.textContent = panel.subLabel;
        box.appendChild(sub);
      }
      return box;
    }

    const list = document.createElement("div");
    list.className = "obs-stat__list";
    for (const it of items) {
      const chip = document.createElement("span");
      const level = resolveThresholdLevel(it.value, panel.thresholds, panel.unit, panel.title);
      chip.className = `obs-badge${level ? ` obs-badge--${level}` : ""}`;
      chip.textContent = `${it.label}: ${formatMetricValue(it.value, panel.unit)}`;
      list.appendChild(chip);
    }
    box.appendChild(list);
    return box;
  }

  function renderBarGaugeBody(panel) {
    const wrap = document.createElement("div");
    wrap.className = "obs-bars";
    if (panel.error) {
      const err = document.createElement("div");
      err.className = "obs-stat__sub";
      err.textContent = "指标查询失败";
      wrap.appendChild(err);
      return wrap;
    }
    const items = Array.isArray(panel.items) ? panel.items : [];
    if (items.length === 0) {
      const empty = document.createElement("div");
      empty.className = "obs-stat__sub";
      empty.textContent = "暂无数据";
      wrap.appendChild(empty);
      return wrap;
    }

    const unit = panel.unit || "none";
    const maxVal = unit === "percent"
      ? 100
      : unit === "percentunit"
        ? 1
        : Math.max(...items.map((x) => Math.max(0, Number(x.value) || 0)), 1);

    for (const it of items) {
      const row = document.createElement("div");
      row.className = "obs-bar-row";

      const lbl = document.createElement("span");
      lbl.className = "obs-bar-row__label";
      lbl.textContent = it.label || "--";
      lbl.title = it.label || "";

      const track = document.createElement("div");
      track.className = "obs-bar-row__track";
      const fill = document.createElement("div");
      const level = resolveThresholdLevel(it.value, panel.thresholds, unit, panel.title);
      fill.className = `obs-bar-row__fill${level ? ` is-${level}` : ""}`;
      const numVal = Math.max(0, Number(it.value) || 0);
      const pct = Math.max(2, Math.min(100, (numVal / maxVal) * 100));
      fill.style.inlineSize = `${pct.toFixed(1)}%`;
      track.appendChild(fill);

      const val = document.createElement("span");
      val.className = "obs-bar-row__val";
      val.textContent = formatMetricValue(it.value, unit);

      row.append(lbl, track, val);
      wrap.appendChild(row);
    }

    if (panel.truncatedCount > 0) {
      const note = document.createElement("div");
      note.className = "obs-stat__sub";
      note.textContent = `已展示前 ${items.length} 项（另有 ${panel.truncatedCount} 项省略）`;
      wrap.appendChild(note);
    }
    return wrap;
  }

  function renderPanelCard(panel) {
    const card = document.createElement("article");
    card.className = `obs-card ${panelSpanClass(panel.span)}`;

    const head = document.createElement("div");
    head.className = "obs-card__head";
    const title = document.createElement("h3");
    title.className = "obs-card__title";
    title.textContent = panel.title || panel.id;
    head.appendChild(title);

    if (panel.type === "timeseries" && panel.truncatedCount > 0) {
      const meta = document.createElement("span");
      meta.className = "obs-card__meta";
      meta.textContent = `Top ${panel.series?.length || 0} / +${panel.truncatedCount}`;
      head.appendChild(meta);
    }
    card.appendChild(head);

    if (panel.type === "stat") {
      card.appendChild(renderStatBody(panel));
    } else if (panel.type === "bargauge") {
      card.appendChild(renderBarGaugeBody(panel));
    } else if (panel.type === "timeseries") {
      const body = document.createElement("div");
      if (panel.error) {
        const err = document.createElement("div");
        err.className = "obs-stat__sub";
        err.textContent = "时间序列查询失败";
        body.appendChild(err);
      } else {
        const chart = createTimeSeriesChart(body, { unit: panel.unit || "none" });
        chart.update(panel.series || [], panel.unit || "none");
        chartRefs.push(chart);
      }
      card.appendChild(body);
    }
    return card;
  }

  function renderLoading(viewId) {
    destroyCharts();
    root.textContent = "";
    const meta = views.get(viewId);
    const shell = document.createElement("div");
    shell.className = "obs-shell";
    const tb = document.createElement("div");
    tb.className = "obs-toolbar";
    const tg = document.createElement("div");
    tg.className = "obs-toolbar__title-group";
    const h = document.createElement("h1");
    h.className = "obs-toolbar__title";
    h.textContent = meta?.title || meta?.navLabel || "实时指标看板";
    const sub = document.createElement("p");
    sub.className = "obs-toolbar__sub";
    sub.textContent = "正在加载实时时序与容量指标…";
    tg.append(h, sub);
    tb.appendChild(tg);
    shell.appendChild(tb);
    root.appendChild(shell);
  }

  function renderError(viewId, message) {
    destroyCharts();
    root.textContent = "";
    const meta = views.get(viewId);
    const shell = document.createElement("div");
    shell.className = "obs-shell";
    const tb = document.createElement("div");
    tb.className = "obs-toolbar";
    const h = document.createElement("h1");
    h.className = "obs-toolbar__title";
    h.textContent = meta?.title || meta?.navLabel || "实时指标看板";
    tb.appendChild(h);
    const err = document.createElement("div");
    err.className = "obs-error";
    err.textContent = message || "指标看板加载失败，请确认 Prometheus 在线后重试。";
    shell.append(tb, err);
    root.appendChild(shell);
  }

  function renderView(viewId, payload) {
    destroyCharts();
    root.textContent = "";
    const shell = document.createElement("div");
    shell.className = "obs-shell";

    const viewMeta = views.get(viewId);
    const curRange = payload.range || getSelectedRange(viewId);
    const availRanges = Array.isArray(payload.availableRanges)
      ? payload.availableRanges
      : ["15m", "1h", "3h", "6h", "24h", "7d"];

    const toolbar = document.createElement("div");
    toolbar.className = "obs-toolbar";

    const titleGroup = document.createElement("div");
    titleGroup.className = "obs-toolbar__title-group";
    const titleEl = document.createElement("h1");
    titleEl.className = "obs-toolbar__title";
    titleEl.textContent = payload.title || viewMeta?.title || viewMeta?.navLabel || viewId;
    const subEl = document.createElement("p");
    subEl.className = "obs-toolbar__sub";
    const updText = (payload.updated_at || "").replace("T", " ").slice(11, 19) || "--";
    const errSuffix = payload.errorCount > 0 ? ` · ${payload.errorCount} 个面板查询失败` : "";
    subEl.textContent = `${payload.panelCount || 0} 个面板 · 步长 ${payload.step || 30}s · 每 ${payload.refreshSec || 30}s 刷新 · 更新 ${updText}${errSuffix}`;
    titleGroup.append(titleEl, subEl);

    const controls = document.createElement("div");
    controls.className = "obs-toolbar__controls";
    const seg = document.createElement("div");
    seg.className = "obs-seg";
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", "选择时间窗口");
    for (const rk of availRanges) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `obs-seg__btn${rk === curRange ? " is-active" : ""}`;
      btn.textContent = RANGE_LABELS[rk] || rk;
      btn.addEventListener("click", () => {
        if (rangeByView.get(viewId) === rk) return;
        rangeByView.set(viewId, rk);
        if (onRangeChange) onRangeChange(viewId, rk);
      });
      seg.appendChild(btn);
    }
    controls.appendChild(seg);
    toolbar.append(titleGroup, controls);
    shell.appendChild(toolbar);

    const sections = Array.isArray(payload.sections) ? payload.sections : [];
    const titledSections = sections.filter((s) => s.title);
    if (titledSections.length > 1) {
      const secNav = document.createElement("nav");
      secNav.className = "obs-section-nav";
      secNav.setAttribute("aria-label", "分区快速跳转");
      titledSections.forEach((sec, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "obs-jump-pill";
        const shortTitle = sec.title.split(/[（(]/)[0].trim() || sec.title;
        btn.textContent = shortTitle;
        btn.title = sec.title;
        btn.addEventListener("click", () => {
          const target = shell.querySelector(`[data-obs-sec="${idx}"]`);
          if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
        });
        secNav.appendChild(btn);
      });
      shell.appendChild(secNav);
    }

    let titledIdx = 0;
    for (const sec of sections) {
      const secEl = document.createElement("section");
      secEl.className = "obs-section";
      if (sec.title) {
        secEl.dataset.obsSec = String(titledIdx);
        titledIdx += 1;
        const head = document.createElement("div");
        head.className = "obs-section__head";
        const h2 = document.createElement("h2");
        h2.className = "obs-section__title";
        h2.textContent = sec.title;
        head.appendChild(h2);
        secEl.appendChild(head);
      }
      const grid = document.createElement("div");
      grid.className = "obs-grid";
      for (const pan of sec.panels || []) {
        grid.appendChild(renderPanelCard(pan));
      }
      secEl.appendChild(grid);
      shell.appendChild(secEl);
    }

    root.appendChild(shell);
  }

  return {
    configure,
    getSelectedRange,
    setActiveView(viewId) {
      activeViewId = viewId;
      const existing = dataByView.get(viewId);
      if (existing) renderView(viewId, existing);
      else renderLoading(viewId);
    },
    updateData(viewId, payload) {
      if (!payload) return;
      dataByView.set(viewId, payload);
      if (viewId === activeViewId) {
        renderView(viewId, payload);
      }
    },
    showError(viewId, message) {
      if (viewId === activeViewId && !dataByView.has(viewId)) {
        renderError(viewId, message);
      }
    },
    redrawCharts() {
      for (const c of chartRefs) {
        c.redraw();
      }
    },
    getRefreshSec(viewId) {
      return Number(dataByView.get(viewId)?.refreshSec || views.get(viewId)?.refreshSec || 30);
    },
  };
}
