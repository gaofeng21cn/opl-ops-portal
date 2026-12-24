import { effectiveTheme } from "../theme.js?v=20261224v15";
import { formatAxisTickTime, formatMetricValue, formatTooltipTime } from "./formatters.js?v=20261224v15";

const PALETTE_LIGHT = [
  "#0369a1",
  "#0d9488",
  "#475569",
  "#d97706",
  "#4f46e5",
  "#0284c7",
  "#059669",
  "#64748b",
  "#0e7490",
  "#b45309",
];

const PALETTE_DARK = [
  "#38bdf8",
  "#2dd4bf",
  "#94a3b8",
  "#f59e0b",
  "#a78bfa",
  "#60a5fa",
  "#34d399",
  "#cbd5e1",
  "#22d3ee",
  "#fbbf24",
];

function getPalette() {
  return effectiveTheme() === "dark" ? PALETTE_DARK : PALETTE_LIGHT;
}

function getThemeColors() {
  const isDark = effectiveTheme() === "dark";
  return {
    grid: isDark ? "rgba(255,255,255,0.07)" : "rgba(23,23,23,0.07)",
    axisText: isDark ? "#8b93a6" : "#6b7280",
    crosshair: isDark ? "rgba(148,163,184,0.45)" : "rgba(64,64,64,0.35)",
    selectFill: isDark ? "rgba(56,189,248,0.16)" : "rgba(3,105,161,0.12)",
    selectBorder: isDark ? "rgba(56,189,248,0.55)" : "rgba(3,105,161,0.45)",
    pointRing: isDark ? "#161921" : "#ffffff",
  };
}

function niceBounds(minVal, maxVal) {
  let lo = Number.isFinite(minVal) ? minVal : 0;
  let hi = Number.isFinite(maxVal) ? maxVal : 1;
  if (lo > 0 && lo < hi * 0.65) lo = 0;
  if (hi === lo) {
    if (hi === 0) return [0, 1];
    const pad = Math.abs(hi) * 0.2 || 1;
    return [lo >= 0 ? Math.max(0, lo - pad) : lo - pad, hi + pad];
  }
  const span = hi - lo;
  const rough = span / 4;
  const exp = 10 ** Math.floor(Math.log10(Math.max(rough, 1e-12)));
  const frac = rough / exp;
  let niceStep = exp;
  if (frac <= 1) niceStep = 1 * exp;
  else if (frac <= 2) niceStep = 2 * exp;
  else if (frac <= 2.5) niceStep = 2.5 * exp;
  else if (frac <= 5) niceStep = 5 * exp;
  else niceStep = 10 * exp;

  const nLo = Math.floor(lo / niceStep) * niceStep;
  const nHi = Math.ceil(hi / niceStep) * niceStep;
  return [nLo, nHi];
}

function nearestPoint(values, targetTs, maxGapSec) {
  if (!Array.isArray(values) || values.length === 0) return null;
  let lo = 0;
  let hi = values.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (values[mid][0] < targetTs) lo = mid + 1;
    else hi = mid;
  }
  let best = values[lo];
  if (lo > 0) {
    const prev = values[lo - 1];
    if (Math.abs(prev[0] - targetTs) < Math.abs(best[0] - targetTs)) {
      best = prev;
    }
  }
  if (!best || Math.abs(best[0] - targetTs) > maxGapSec) return null;
  return best;
}

export function createTimeSeriesChart(container, { unit = "none", tall = false, onZoomReset = null } = {}) {
  const wrap = document.createElement("div");
  wrap.className = "obs-ts-wrap";

  const box = document.createElement("div");
  box.className = tall ? "obs-ts-canvas-box obs-ts-canvas-box--tall" : "obs-ts-canvas-box";

  const canvas = document.createElement("canvas");
  canvas.className = "obs-ts-canvas";
  box.appendChild(canvas);

  const tooltip = document.createElement("div");
  tooltip.className = "obs-ts-tooltip";
  tooltip.hidden = true;
  box.appendChild(tooltip);

  const legend = document.createElement("div");
  legend.className = "obs-ts-legend";

  wrap.appendChild(box);
  wrap.appendChild(legend);
  container.appendChild(wrap);

  const ctx = canvas.getContext("2d");
  let series = [];
  let currentUnit = unit;
  let hoverX = null;
  let isolatedIdx = null;
  let hoveredLegendIdx = null;
  let zoomRange = null; // [startTs, endTs]
  let dragStartX = null;
  let dragCurX = null;
  let lastLayout = null;
  let width = 0;
  let height = 0;
  let rafPending = false;

  const ro = typeof ResizeObserver === "function"
    ? new ResizeObserver(() => {
        resizeAndDraw();
      })
    : null;
  if (ro) ro.observe(box);

  function getActiveSeriesIndices() {
    if (isolatedIdx !== null && isolatedIdx >= 0 && isolatedIdx < series.length) {
      return [isolatedIdx];
    }
    return series.map((_, i) => i);
  }

  function computeFullDomain() {
    let minT = Infinity;
    let maxT = -Infinity;
    for (const s of series) {
      const vals = s.values || [];
      if (vals.length === 0) continue;
      if (vals[0][0] < minT) minT = vals[0][0];
      if (vals[vals.length - 1][0] > maxT) maxT = vals[vals.length - 1][0];
    }
    if (!Number.isFinite(minT) || !Number.isFinite(maxT)) return [0, 1];
    if (minT === maxT) return [minT - 30, maxT + 30];
    return [minT, maxT];
  }

  function scheduleDraw() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      draw();
    });
  }

  function resizeAndDraw() {
    const rect = box.getBoundingClientRect();
    const w = Math.max(0, Math.round(rect.width));
    const h = Math.max(0, Math.round(rect.height));
    if (w <= 0 || h <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = w;
    height = h;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  function draw() {
    if (!ctx || width <= 0 || height <= 0) return;
    ctx.clearRect(0, 0, width, height);
    const colors = getThemeColors();
    const palette = getPalette();

    if (!series.length) {
      ctx.fillStyle = colors.axisText;
      ctx.font = "12px ui-sans-serif, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("暂无时间序列数据", width / 2, height / 2);
      tooltip.hidden = true;
      lastLayout = null;
      return;
    }

    const fullDomain = computeFullDomain();
    const xMin = zoomRange ? zoomRange[0] : fullDomain[0];
    const xMax = zoomRange ? zoomRange[1] : fullDomain[1];
    const xSpan = Math.max(1, xMax - xMin);

    const activeIdxs = getActiveSeriesIndices();
    let yDataMin = Infinity;
    let yDataMax = -Infinity;
    let allInts = true;
    let hasSample = false;
    for (const idx of activeIdxs) {
      const vals = series[idx]?.values || [];
      for (const pair of vals) {
        const t = pair[0];
        const v = pair[1];
        if (t < xMin || t > xMax || v === null || v === undefined || !Number.isFinite(v)) continue;
        hasSample = true;
        if (Math.abs(v - Math.round(v)) > 1e-6) allInts = false;
        if (v < yDataMin) yDataMin = v;
        if (v > yDataMax) yDataMax = v;
      }
    }
    if (!Number.isFinite(yDataMin)) {
      yDataMin = 0;
      yDataMax = 1;
    }
    const isSmallEnum = hasSample && allInts && currentUnit === "none" && yDataMax <= 10 && yDataMin >= -2;
    const [yMin, yMax] = isSmallEnum
      ? [Math.min(0, Math.floor(yDataMin)), Math.max(1, Math.ceil(yDataMax))]
      : niceBounds(yDataMin, yDataMax);
    const ySpan = Math.max(1e-9, yMax - yMin);

    const sampleTick = formatMetricValue(yMax, currentUnit);
    const padLeft = Math.max(54, Math.min(92, sampleTick.length * 7 + 16));
    const padRight = 24;
    const padTop = 10;
    const padBottom = 26;
    const plotW = Math.max(40, width - padLeft - padRight);
    const plotH = Math.max(40, height - padTop - padBottom);

    const toX = (t) => padLeft + ((t - xMin) / xSpan) * plotW;
    const toY = (v) => padTop + (1 - (v - yMin) / ySpan) * plotH;

    lastLayout = { padLeft, padRight, padTop, padBottom, plotW, plotH, xMin, xMax, xSpan, yMin, yMax, toX, toY };

    // Grid & Y labels
    ctx.strokeStyle = colors.grid;
    ctx.lineWidth = 1;
    ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillStyle = colors.axisText;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";

    const yTicks = isSmallEnum ? Math.max(1, Math.min(5, Math.round(ySpan))) : 4;
    for (let i = 0; i <= yTicks; i += 1) {
      const frac = i / yTicks;
      const val = yMin + frac * ySpan;
      const py = Math.round(padTop + (1 - frac) * plotH) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padLeft, py);
      ctx.lineTo(padLeft + plotW, py);
      ctx.stroke();
      ctx.fillText(formatMetricValue(val, currentUnit), padLeft - 8, py);
    }

    // X labels
    const xTicks = Math.max(3, Math.min(7, Math.floor(plotW / 110)));
    ctx.textBaseline = "top";
    for (let i = 0; i <= xTicks; i += 1) {
      const frac = i / xTicks;
      const t = xMin + frac * xSpan;
      const px = padLeft + frac * plotW;
      ctx.textAlign = i === 0 ? "left" : i === xTicks ? "right" : "center";
      ctx.fillText(formatAxisTickTime(t, xSpan), px, padTop + plotH + 7);
    }

    // Clip series drawing inside plot area
    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft, padTop - 2, plotW, plotH + 4);
    ctx.clip();

    const shouldFillArea = activeIdxs.length <= 2;
    for (const idx of activeIdxs) {
      const s = series[idx];
      const vals = s.values || [];
      if (vals.length === 0) continue;
      const color = palette[idx % palette.length];
      const dimmed = hoveredLegendIdx !== null && hoveredLegendIdx !== idx && isolatedIdx === null;
      ctx.strokeStyle = color;
      ctx.globalAlpha = dimmed ? 0.16 : 0.96;
      ctx.lineWidth = hoveredLegendIdx === idx || isolatedIdx === idx ? 2.3 : 1.6;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";

      ctx.beginPath();
      let started = false;
      let firstPx = 0;
      let lastPx = 0;
      for (let i = 0; i < vals.length; i += 1) {
        const [t, v] = vals[i];
        if (v === null || v === undefined || !Number.isFinite(v)) {
          started = false;
          continue;
        }
        const px = toX(t);
        const py = toY(v);
        if (!started) {
          ctx.moveTo(px, py);
          firstPx = px;
          started = true;
        } else {
          ctx.lineTo(px, py);
        }
        lastPx = px;
      }
      ctx.stroke();

      if (shouldFillArea && !dimmed && vals.length > 1) {
        ctx.save();
        const grad = ctx.createLinearGradient(0, padTop, 0, toY(yMin));
        const rgb = /^#([0-9a-f]{6})$/i.exec(color);
        if (rgb) {
          const n = parseInt(rgb[1], 16);
          const r = (n >> 16) & 255;
          const g = (n >> 8) & 255;
          const b = n & 255;
          grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.14)`);
          grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
        } else {
          grad.addColorStop(0, color);
          grad.addColorStop(1, "transparent");
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = grad;
        ctx.lineTo(lastPx, toY(yMin));
        ctx.lineTo(firstPx, toY(yMin));
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;

    // Drag zoom selection
    if (dragStartX !== null && dragCurX !== null && Math.abs(dragCurX - dragStartX) > 4) {
      const left = Math.max(padLeft, Math.min(dragStartX, dragCurX));
      const right = Math.min(padLeft + plotW, Math.max(dragStartX, dragCurX));
      ctx.fillStyle = colors.selectFill;
      ctx.fillRect(left, padTop, right - left, plotH);
      ctx.strokeStyle = colors.selectBorder;
      ctx.lineWidth = 1;
      ctx.strokeRect(left + 0.5, padTop + 0.5, Math.max(0, right - left - 1), plotH - 1);
    }

    // Hover crosshair & dots
    if (hoverX !== null && dragStartX === null && hoverX >= padLeft && hoverX <= padLeft + plotW) {
      const hoverTs = xMin + ((hoverX - padLeft) / plotW) * xSpan;
      const maxGap = Math.max(60, xSpan / 18);
      ctx.strokeStyle = colors.crosshair;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(Math.round(hoverX) + 0.5, padTop);
      ctx.lineTo(Math.round(hoverX) + 0.5, padTop + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      const rows = [];
      for (const idx of activeIdxs) {
        const s = series[idx];
        const pt = nearestPoint(s.values, hoverTs, maxGap);
        if (!pt || pt[1] === null || !Number.isFinite(pt[1])) continue;
        const color = palette[idx % palette.length];
        const py = toY(pt[1]);
        const px = toX(pt[0]);
        ctx.fillStyle = color;
        ctx.strokeStyle = colors.pointRing;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(px, py, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        rows.push({ label: s.label, val: pt[1], color, ts: pt[0] });
      }
      ctx.restore();

      if (rows.length > 0) {
        rows.sort((a, b) => b.val - a.val);
        renderTooltip(rows, hoverX, rows[0].ts);
      } else {
        tooltip.hidden = true;
      }
    } else {
      ctx.restore();
      tooltip.hidden = true;
    }
  }

  function renderTooltip(rows, px, ts) {
    tooltip.textContent = "";
    const timeEl = document.createElement("div");
    timeEl.className = "obs-ts-tooltip__time";
    timeEl.textContent = formatTooltipTime(ts);
    tooltip.appendChild(timeEl);

    const visible = rows.slice(0, 8);
    for (const r of visible) {
      const row = document.createElement("div");
      row.className = "obs-ts-tooltip__row";
      const dot = document.createElement("span");
      dot.className = "obs-ts-tooltip__dot";
      dot.style.background = r.color;
      const name = document.createElement("span");
      name.className = "obs-ts-tooltip__name";
      name.textContent = r.label;
      const val = document.createElement("span");
      val.className = "obs-ts-tooltip__val";
      val.textContent = formatMetricValue(r.val, currentUnit);
      row.append(dot, name, val);
      tooltip.appendChild(row);
    }
    if (rows.length > 8) {
      const more = document.createElement("div");
      more.className = "obs-stat__sub";
      more.textContent = `... 另有 ${rows.length - 8} 条曲线`;
      tooltip.appendChild(more);
    }

    tooltip.hidden = false;
    const tipW = tooltip.offsetWidth || 210;
    const placeLeft = px + 14 + tipW > width ? Math.max(8, px - tipW - 14) : px + 14;
    tooltip.style.left = `${placeLeft}px`;
    tooltip.style.top = "10px";
  }

  function renderLegend() {
    legend.textContent = "";
    if (zoomRange) {
      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "obs-ts-zoom-reset";
      resetBtn.textContent = "还原缩放";
      resetBtn.addEventListener("click", () => {
        zoomRange = null;
        renderLegend();
        draw();
        if (onZoomReset) onZoomReset();
      });
      legend.appendChild(resetBtn);
    }

    const palette = getPalette();
    series.forEach((s, idx) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "obs-ts-legend__item";
      if (isolatedIdx === idx) item.classList.add("is-isolated");
      else if (isolatedIdx !== null) item.classList.add("is-dimmed");
      item.title = `${s.label}（点击仅看此线，再次点击还原）`;

      const sw = document.createElement("span");
      sw.className = "obs-ts-legend__swatch";
      sw.style.background = palette[idx % palette.length];

      const lbl = document.createElement("span");
      lbl.className = "obs-ts-legend__label";
      lbl.textContent = s.label;

      const stats = document.createElement("span");
      stats.className = "obs-ts-legend__stats";
      const lastTxt = formatMetricValue(s.last, currentUnit);
      const maxTxt = formatMetricValue(s.max, currentUnit);
      stats.textContent = `${lastTxt} / 峰 ${maxTxt}`;

      item.append(sw, lbl, stats);
      item.addEventListener("click", () => {
        isolatedIdx = isolatedIdx === idx ? null : idx;
        renderLegend();
        draw();
      });
      item.addEventListener("mouseenter", () => {
        hoveredLegendIdx = idx;
        scheduleDraw();
      });
      item.addEventListener("mouseleave", () => {
        hoveredLegendIdx = null;
        scheduleDraw();
      });
      legend.appendChild(item);
    });
  }

  canvas.addEventListener("pointermove", (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    hoverX = x;
    if (dragStartX !== null) {
      dragCurX = x;
    }
    scheduleDraw();
  });

  canvas.addEventListener("pointerleave", () => {
    hoverX = null;
    if (dragStartX === null) {
      scheduleDraw();
    }
  });

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !lastLayout) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    if (x < lastLayout.padLeft || x > lastLayout.padLeft + lastLayout.plotW) return;
    dragStartX = x;
    dragCurX = x;
    canvas.setPointerCapture?.(e.pointerId);
  });

  canvas.addEventListener("pointerup", (e) => {
    if (dragStartX === null || !lastLayout) return;
    const rect = canvas.getBoundingClientRect();
    const endX = e.clientX - rect.left;
    const dist = Math.abs(endX - dragStartX);
    if (dist >= 16) {
      const lx = Math.max(lastLayout.padLeft, Math.min(dragStartX, endX));
      const rx = Math.min(lastLayout.padLeft + lastLayout.plotW, Math.max(dragStartX, endX));
      const t0 = lastLayout.xMin + ((lx - lastLayout.padLeft) / lastLayout.plotW) * lastLayout.xSpan;
      const t1 = lastLayout.xMin + ((rx - lastLayout.padLeft) / lastLayout.plotW) * lastLayout.xSpan;
      if (t1 - t0 >= 30) {
        zoomRange = [t0, t1];
        renderLegend();
      }
    }
    dragStartX = null;
    dragCurX = null;
    canvas.releasePointerCapture?.(e.pointerId);
    scheduleDraw();
  });

  canvas.addEventListener("dblclick", () => {
    if (zoomRange) {
      zoomRange = null;
      renderLegend();
      draw();
    }
  });

  return {
    update(nextSeries = [], nextUnit = currentUnit) {
      series = Array.isArray(nextSeries) ? nextSeries : [];
      currentUnit = nextUnit || "none";
      if (isolatedIdx !== null && isolatedIdx >= series.length) {
        isolatedIdx = null;
      }
      renderLegend();
      if (width <= 0 || height <= 0) resizeAndDraw();
      else draw();
    },
    redraw() {
      renderLegend();
      resizeAndDraw();
    },
    destroy() {
      if (ro) ro.disconnect();
      wrap.remove();
    },
  };
}
