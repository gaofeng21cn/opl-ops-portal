import { formatMetricValue } from "./metrics/formatters.js?v=20261223v12";
import { createTimeSeriesChart } from "./metrics/ts-chart.js?v=20261223v12";

const HISTORY_KEY = "opl_promql_history_v1";
const RANGES = [
  ["15m", "15分钟"],
  ["1h", "1小时"],
  ["3h", "3小时"],
  ["6h", "6小时"],
  ["24h", "24小时"],
  ["7d", "7天"],
];

function formatVectorLabel(metric = {}) {
  const name = metric.__name__ || "";
  const rest = Object.entries(metric)
    .filter(([k]) => k !== "__name__")
    .sort(([a], [b]) => a.localeCompare(b));
  if (rest.length === 0) return name || "{}";
  return `${name}{${rest.map(([k, v]) => `${k}="${v}"`).join(", ")}}`;
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const arr = JSON.parse(raw || "[]");
    return Array.isArray(arr) ? arr.filter((x) => typeof x === "string" && x.trim()).slice(0, 12) : [];
  } catch (_e) {
    return [];
  }
}

function saveHistory(expr) {
  const q = String(expr || "").trim();
  if (!q) return;
  try {
    const next = [q, ...loadHistory().filter((x) => x !== q)].slice(0, 12);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch (_e) {}
}

export function createPromqlConsoleView() {
  const root = document.getElementById("view-promql");
  let presets = [];
  let metricNames = [];
  let metricsLoaded = false;
  let mode = "range";
  let rangeKey = "1h";
  let expr = "up";
  let chart = null;
  let lastResult = null;
  let lastError = "";
  let running = false;
  let tableFilter = "";

  function destroyChart() {
    if (chart) {
      try {
        chart.destroy();
      } catch (_e) {}
      chart = null;
    }
  }

  async function ensureMetricNames() {
    if (metricsLoaded) return;
    metricsLoaded = true;
    try {
      const res = await fetch("api/promql/metrics", { cache: "no-cache" });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.metrics)) {
        metricNames = data.metrics;
        const dl = root.querySelector("datalist");
        if (dl) {
          dl.textContent = "";
          for (const m of metricNames.slice(0, 2000)) {
            const opt = document.createElement("option");
            opt.value = m;
            dl.appendChild(opt);
          }
        }
      }
    } catch (_e) {}
  }

  async function executeQuery(targetExpr = expr, targetMode = mode) {
    const q = String(targetExpr || "").trim();
    if (!q) return;
    expr = q;
    mode = targetMode;
    running = true;
    lastError = "";
    renderResultOnly("正在查询 Prometheus…");
    saveHistory(q);

    try {
      const url = mode === "range"
        ? `api/promql/query_range?expr=${encodeURIComponent(q)}&range=${encodeURIComponent(rangeKey)}`
        : `api/promql/query?expr=${encodeURIComponent(q)}`;
      const res = await fetch(url, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      if (data.status !== "success") {
        lastResult = null;
        lastError = `${data.errorType || "error"}: ${data.error || "查询失败"}`;
      } else {
        lastResult = data;
      }
    } catch (err) {
      lastResult = null;
      lastError = err.message || String(err);
    } finally {
      running = false;
      render();
    }
  }

  function renderResultOnly(loadingText = "") {
    const zone = root.querySelector("[data-obs-promql-result]");
    if (!zone) return;
    destroyChart();
    zone.textContent = "";
    if (loadingText) {
      const card = document.createElement("div");
      card.className = "obs-empty";
      card.textContent = loadingText;
      zone.appendChild(card);
      return;
    }
    if (lastError) {
      const err = document.createElement("div");
      err.className = "obs-error";
      err.textContent = lastError;
      zone.appendChild(err);
      return;
    }
    if (!lastResult) {
      const empty = document.createElement("div");
      empty.className = "obs-empty";
      empty.textContent = "点击上方常用预设或输入 PromQL 表达式后按 Ctrl/⌘ + Enter 执行查询。";
      zone.appendChild(empty);
      return;
    }

    const rType = lastResult.data?.resultType || "";
    const rawItems = lastResult.data?.result || [];
    const metaBar = document.createElement("div");
    metaBar.className = "obs-stat__sub";
    metaBar.textContent = `返回 ${rawItems.length} 条结果 · 类型 ${rType || "--"} · 耗时 ${lastResult.durationMs ?? "--"} ms`;
    zone.appendChild(metaBar);

    if (rawItems.length === 0) {
      const empty = document.createElement("div");
      empty.className = "obs-empty";
      empty.textContent = "查询执行成功，但当前时间范围内没有匹配的数据序列。";
      zone.appendChild(empty);
      return;
    }

    if (mode === "range" && rType === "matrix") {
      const card = document.createElement("article");
      card.className = "obs-card";
      const head = document.createElement("div");
      head.className = "obs-card__head";
      const t = document.createElement("h2");
      t.className = "obs-card__title";
      t.textContent = lastResult.query || expr;
      const m = document.createElement("span");
      m.className = "obs-card__meta";
      m.textContent = `时间窗 ${lastResult.range || rangeKey} · 步长 ${lastResult.step || 30}s`;
      head.append(t, m);
      card.appendChild(head);

      const chartBox = document.createElement("div");
      const series = rawItems.slice(0, 24).map((it) => {
        const vals = it.values || [];
        let lastV = null;
        let maxV = null;
        for (const p of vals) {
          if (p[1] !== null && Number.isFinite(p[1])) {
            lastV = p[1];
            if (maxV === null || p[1] > maxV) maxV = p[1];
          }
        }
        return {
          label: formatVectorLabel(it.metric || {}),
          values: vals,
          last: lastV,
          max: maxV,
        };
      });
      series.sort((a, b) => (b.max ?? -Infinity) - (a.max ?? -Infinity));
      chart = createTimeSeriesChart(chartBox, { unit: "none", tall: true });
      chart.update(series, "none");
      card.appendChild(chartBox);
      if (rawItems.length > 24) {
        const note = document.createElement("div");
        note.className = "obs-stat__sub";
        note.textContent = `曲线仅展示前 24 条（共 ${rawItems.length} 条），建议在 PromQL 中使用 topk() 或 sum by () 聚合。`;
        card.appendChild(note);
      }
      zone.appendChild(card);
      return;
    }

    // Instant vector / scalar responsive table (Modern Web Guidance compliant)
    const rows = rawItems
      .map((it) => {
        if (Array.isArray(it)) {
          return { label: "scalar", val: Number(it[1]), raw: it[1] };
        }
        const pair = it.value || [];
        return { label: formatVectorLabel(it.metric || {}), val: Number(pair[1]), raw: pair[1] };
      })
      .filter((r) => !tableFilter.trim() || r.label.toLowerCase().includes(tableFilter.trim().toLowerCase()))
      .sort((a, b) => (Number.isFinite(b.val) ? b.val : -Infinity) - (Number.isFinite(a.val) ? a.val : -Infinity));

    const wrap = document.createElement("div");
    wrap.className = "obs-table-wrap";
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", "PromQL 查询结果表格");

    const table = document.createElement("table");
    table.className = "obs-table";
    const thead = document.createElement("thead");
    thead.innerHTML = '<tr><th scope="col">指标与标签</th><th scope="col" class="obs-num">当前数值</th></tr>';
    const tbody = document.createElement("tbody");
    for (const r of rows.slice(0, 300)) {
      const tr = document.createElement("tr");
      const th = document.createElement("th");
      th.scope = "row";
      th.style.fontFamily = "var(--opl-font-mono)";
      th.style.fontSize = "0.75rem";
      th.textContent = r.label;
      const td = document.createElement("td");
      td.className = "obs-num";
      td.dataset.colLabel = "当前数值";
      td.textContent = Number.isFinite(r.val) ? formatMetricValue(r.val, "none") : String(r.raw ?? "--");
      tr.append(th, td);
      tbody.appendChild(tr);
    }
    table.append(thead, tbody);
    wrap.appendChild(table);
    zone.appendChild(wrap);
  }

  function render() {
    destroyChart();
    root.textContent = "";
    const shell = document.createElement("div");
    shell.className = "obs-shell";

    const tb = document.createElement("div");
    tb.className = "obs-toolbar";
    const tg = document.createElement("div");
    tg.className = "obs-toolbar__title-group";
    const h = document.createElement("h1");
    h.className = "obs-toolbar__title";
    h.textContent = "PromQL 原始指标查询台";
    const sub = document.createElement("p");
    sub.className = "obs-toolbar__sub";
    sub.textContent = "管理员专享 · 原生深浅色时序曲线与即时表格（Targets / Rules 请点右上角「新窗口」）";
    tg.append(h, sub);
    tb.appendChild(tg);
    shell.appendChild(tb);

    const editor = document.createElement("div");
    editor.className = "obs-promql-editor";

    if (presets.length > 0) {
      const pWrap = document.createElement("div");
      pWrap.className = "obs-promql-presets";
      for (const p of presets) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "obs-jump-pill";
        btn.textContent = p.category ? `${p.category} · ${p.label}` : p.label;
        btn.title = p.expr;
        btn.addEventListener("click", () => {
          executeQuery(p.expr, p.mode || "range");
        });
        pWrap.appendChild(btn);
      }
      editor.appendChild(pWrap);
    }

    const dl = document.createElement("datalist");
    dl.id = "obs-promql-metrics-list";
    for (const m of metricNames.slice(0, 2000)) {
      const opt = document.createElement("option");
      opt.value = m;
      dl.appendChild(opt);
    }

    const ta = document.createElement("textarea");
    ta.className = "obs-textarea obs-textarea--code";
    ta.value = expr;
    ta.placeholder = "输入 PromQL 表达式，例如 sum(rate(node_network_receive_bytes_total[2m]))";
    ta.addEventListener("input", () => {
      expr = ta.value;
    });
    ta.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        executeQuery(ta.value, mode);
      }
    });

    const quickPick = document.createElement("input");
    quickPick.type = "text";
    quickPick.className = "obs-input";
    quickPick.setAttribute("list", "obs-promql-metrics-list");
    quickPick.placeholder = "快速检索指标名并插入（如 opl_gpu_temp_celsius）";
    quickPick.addEventListener("change", () => {
      const picked = quickPick.value.trim();
      if (picked) {
        ta.value = picked;
        expr = picked;
        quickPick.value = "";
        ta.focus();
      }
    });

    const bar = document.createElement("div");
    bar.className = "obs-promql-bar";

    const leftControls = document.createElement("div");
    leftControls.className = "obs-toolbar__controls";
    const modeSeg = document.createElement("div");
    modeSeg.className = "obs-seg";
    for (const [id, lbl] of [
      ["range", "时序曲线"],
      ["instant", "即时表格"],
    ]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `obs-seg__btn${mode === id ? " is-active" : ""}`;
      b.textContent = lbl;
      b.addEventListener("click", () => {
        mode = id;
        executeQuery(ta.value, mode);
      });
      modeSeg.appendChild(b);
    }
    leftControls.appendChild(modeSeg);

    if (mode === "range") {
      const rSeg = document.createElement("div");
      rSeg.className = "obs-seg";
      for (const [rk, lbl] of RANGES) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `obs-seg__btn${rangeKey === rk ? " is-active" : ""}`;
        b.textContent = lbl;
        b.addEventListener("click", () => {
          rangeKey = rk;
          executeQuery(ta.value, "range");
        });
        rSeg.appendChild(b);
      }
      leftControls.appendChild(rSeg);
    } else {
      const fInput = document.createElement("input");
      fInput.type = "search";
      fInput.className = "obs-input";
      fInput.placeholder = "过滤结果标签…";
      fInput.value = tableFilter;
      fInput.addEventListener("input", () => {
        tableFilter = fInput.value;
        renderResultOnly();
      });
      leftControls.appendChild(fInput);
    }

    const rightControls = document.createElement("div");
    rightControls.className = "obs-toolbar__controls";
    const hist = loadHistory();
    if (hist.length > 0) {
      const hSel = document.createElement("select");
      hSel.className = "obs-select";
      hSel.style.maxInlineSize = "220px";
      const defOpt = document.createElement("option");
      defOpt.value = "";
      defOpt.textContent = "最近查询历史…";
      hSel.appendChild(defOpt);
      for (const hExpr of hist) {
        const opt = document.createElement("option");
        opt.value = hExpr;
        opt.textContent = hExpr.length > 44 ? `${hExpr.slice(0, 44)}…` : hExpr;
        hSel.appendChild(opt);
      }
      hSel.addEventListener("change", () => {
        if (hSel.value) {
          executeQuery(hSel.value, mode);
          hSel.value = "";
        }
      });
      rightControls.appendChild(hSel);
    }

    const runBtn = document.createElement("button");
    runBtn.type = "button";
    runBtn.className = "btn btn-primary btn-sm";
    runBtn.disabled = running;
    runBtn.textContent = running ? "查询中…" : "执行查询 (⌘⏎)";
    runBtn.addEventListener("click", () => executeQuery(ta.value, mode));
    rightControls.appendChild(runBtn);

    bar.append(leftControls, rightControls);
    editor.append(ta, quickPick, dl, bar);
    shell.appendChild(editor);

    const resZone = document.createElement("div");
    resZone.dataset.obsPromqlResult = "1";
    resZone.style.display = "grid";
    resZone.style.gap = "10px";
    shell.appendChild(resZone);

    root.appendChild(shell);
    renderResultOnly();
  }

  return {
    configure(viewCfg = {}) {
      presets = Array.isArray(viewCfg.presets) ? viewCfg.presets : [];
      if (presets.length > 0 && expr === "up") {
        expr = presets[0].expr;
        mode = presets[0].mode || "range";
      }
    },
    onActivate() {
      ensureMetricNames();
      render();
      if (!lastResult && !lastError && !running && expr) {
        executeQuery(expr, mode);
      }
    },
    rerun() {
      executeQuery(expr, mode);
    },
    redrawCharts() {
      if (chart) chart.redraw();
    },
  };
}
