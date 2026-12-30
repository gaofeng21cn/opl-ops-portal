import { formatDurationSince, renderCodeRichText } from "./format.js?v=20261230v25";
import { formatMetricValue, resolveThresholdLevel } from "./metrics/formatters.js?v=20261230v25";
import { createTimeSeriesChart } from "./metrics/ts-chart.js?v=20261230v25";

const RANGE_LABELS = {
  "15m": "15分钟",
  "1h": "1小时",
  "3h": "3小时",
  "6h": "6小时",
  "24h": "24小时",
  "7d": "7天",
};

const DIAG_FILTERS = [
  { id: "all", label: "全部结论" },
  { id: "actionable", label: "待关注与可调优" },
  { id: "healthy", label: "健康达标" },
];

const SOURCE_SORT_MODES = [
  { id: "inflight", label: "实时并发" },
  { id: "reqs1h", label: "近1h请求" },
  { id: "ttftP95", label: "首字 p95" },
  { id: "e2eP95", label: "整包 p95" },
  { id: "err499", label: "499断连" },
];

const USER_CHANNEL_FILTERS = [
  { id: "all", label: "全部" },
  { id: "live", label: "此刻在线" },
  { id: "internal", label: "内网直连" },
  { id: "gateway", label: "外网网关" },
];

const USER_SORT_MODES = [
  { id: "live", label: "实时活跃", adminOnly: false },
  { id: "reqs1h", label: "近1h请求", adminOnly: false },
  { id: "tokens24h", label: "近24h Token", adminOnly: false },
  { id: "cost24h", label: "24h费用", adminOnly: true },
  { id: "reqs24h", label: "近24h请求", adminOnly: false },
  { id: "speedAsc", label: "单流最慢", adminOnly: false },
];

const USER_CHANNEL_LABELS = {
  internal: "内网直连",
  gateway: "外网网关",
  both: "双通道",
};

function el(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== "" && text !== null && text !== undefined) {
    node.textContent = String(text);
  }
  return node;
}

function isSafeDocUrl(raw) {
  if (typeof raw !== "string") return false;
  const val = raw.trim();
  if (!val) return false;
  if (val.startsWith("/") && !val.startsWith("//")) return true;
  return /^https?:\/\//i.test(val);
}

function fmtNum(val, digits = 1, suffix = "") {
  if (val === null || val === undefined || val === "") return "--";
  const num = Number(val);
  if (!Number.isFinite(num)) return "--";
  return `${num.toFixed(digits)}${suffix}`;
}

function fmtInt(val) {
  const num = Math.round(Number(val) || 0);
  if (!Number.isFinite(num)) return "0";
  return num.toLocaleString("en-US");
}

function fmtUsd2(val) {
  if (val === null || val === undefined || val === "") return "--";
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return "--";
  if (num === 0) return "$0.00";
  if (num < 0.005) return "<$0.01";
  return `$${num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtActiveDurationMins(mins) {
  const m = Math.round(Number(mins) || 0);
  if (m <= 0) return "";
  if (m < 60) return `${m}m`;
  const h = m / 60;
  return `${h >= 10 ? h.toFixed(0) : h.toFixed(1)}h`;
}

function fmtTpsClamp(val, digits = 1) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return "--";
  if (num >= 499.95) return "≥500 tok/s";
  return `${num.toFixed(digits)} tok/s`;
}

function fmtCompactTokens(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return "--";
  if (num >= 1e9) return `${(num / 1e9).toFixed(2)}B tok`;
  if (num >= 1e8) return `${(num / 1e6).toFixed(1)}M tok`;
  if (num >= 1e6) return `${(num / 1e6).toFixed(2)}M tok`;
  if (num >= 1e3) return `${(num / 1e3).toFixed(1)}k tok`;
  return `${Math.round(num)} tok`;
}

function fmtCompactBytes(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return "--";
  if (num >= 1024 * 1024) return `${(num / (1024 * 1024)).toFixed(1)} MiB`;
  if (num >= 1024) return `${(num / 1024).toFixed(1)} KiB`;
  return `${Math.round(num)} B`;
}

function classifyStreamSpeedLevel(tps) {
  const num = Number(tps);
  if (!Number.isFinite(num) || num <= 0) return "";
  if (num >= 45) return "ok";
  if (num >= 20) return "accent";
  if (num >= 12) return "warn";
  return "danger";
}

function classifyUserRoleTone(roleTag, isExternal) {
  if (isExternal) return "is-external";
  const r = String(roleTag || "").trim();
  if (r === "PI" || r === "管理员") return "is-pi";
  if (r.includes("联合") || r.includes("非本组")) return "is-collab";
  return "is-member";
}

function fmtTtftCompact(ms) {
  const num = Number(ms);
  if (!Number.isFinite(num) || num <= 0) return "--";
  if (num < 1000) return `${Math.round(num)} ms`;
  return `${(num / 1000).toFixed(1)}s`;
}

function shortenSectionJumpLabel(title) {
  const raw = String(title || "").trim();
  if (!raw) return "";
  const parts = raw.split(/[：:]/).map((s) => s.trim()).filter(Boolean);
  let head = parts[0] || raw;
  if (/^管理员(?:视图|专享)?$/.test(head) && parts[1]) {
    const sub = parts[1].split(/[、，,]/)[0].split("与")[0].trim();
    head = `管理 · ${sub}`;
  } else if (parts.length === 1 && head.length > 12 && head.includes("与")) {
    head = head.split("与")[0].trim();
  }
  return head.length > 17 ? `${head.slice(0, 16)}…` : head;
}

function normalizeHeroStateLabel(rawLabel) {
  const raw = String(rawLabel || "").trim();
  if (!raw) return "运行正常";
  return raw
    .replace(/\)\s*运行正常/g, ") · 运行正常")
    .replace(/\)\s*满载运行/g, ") · 满载运行")
    .replace(/\s*·\s*(?:8卡就绪|双半机8卡加速|闲时借道|极速护航冷却|极速护航)\s*\([^)]*\)/g, "");
}

function splitReplicaLabel(rawLabel, fallbackId) {
  const raw = String(rawLabel || fallbackId || "").trim();
  const parts = raw.split(/\s*·\s*/);
  if (parts.length >= 2) {
    return { name: parts[0], role: parts.slice(1).join(" · ") };
  }
  return { name: raw || "replica", role: "" };
}

function resolveHalfMachineSplit(qos) {
  let n0Cap = Number.isFinite(qos?.n0BatchCap) ? qos.n0BatchCap : null;
  let n1Cap = Number.isFinite(qos?.n1BatchCap) ? qos.n1BatchCap : null;
  const n0Inf = Number.isFinite(qos?.n0BatchInflight) ? qos.n0BatchInflight : 0;
  const n1Inf = Number.isFinite(qos?.n1BatchInflight) ? qos.n1BatchInflight : 0;

  if ((!n0Cap && !n1Cap) || (n0Cap === 0 && n1Cap === 0)) {
    const lbl = String(qos?.activeTierLabel || qos?.scheduleSummary || "");
    const m = lbl.match(/n0\s*=\s*(\d+)(?:\/\d+)?\s*(?:\/|·)\s*n1\s*=\s*(\d+)/i);
    if (m) {
      n0Cap = Number(m[1]);
      n1Cap = Number(m[2]);
    }
  }
  const hasSplit = Boolean(qos?.asymmetricMode) || ((n0Cap !== null || n1Cap !== null) && ((n0Cap || 0) + (n1Cap || 0) > 0));
  return {
    hasSplit,
    n0Cap: n0Cap ?? 0,
    n1Cap: n1Cap ?? 0,
    n0Inf,
    n1Inf,
  };
}

function fmtRepThroughput(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return "--";
  if (num >= 10000) return `${(num / 1000).toFixed(1)}k`;
  if (num >= 100) return `${Math.round(num)}`;
  return num.toFixed(1);
}

function classifyGuideCardMeta(tipText, idx) {
  const txt = String(tipText || "");
  if (txt.includes("stream=True") || txt.includes("流式")) {
    return {
      step: "01",
      title: "流式极速交互",
      copyLabel: "stream=True",
      copyValue: "stream=True",
    };
  }
  if (txt.includes("X-OPL-Lane") || txt.includes("Agent")) {
    return {
      step: "02",
      title: "快车道直通",
      copyLabel: "X-OPL-Lane: priority",
      copyValue: "X-OPL-Lane: priority",
    };
  }
  if (txt.includes("timeout") || txt.includes("per_ip_cap") || txt.includes("429")) {
    return {
      step: "03",
      title: "批处理容错",
      copyLabel: "timeout=300",
      copyValue: "timeout=300",
    };
  }
  if (txt.includes("messages[0]") || txt.includes("前缀缓存") || txt.includes("Selene")) {
    return {
      step: "04",
      title: "前缀缓存复用",
      copyLabel: "messages[0]",
      copyValue: "messages[0]",
    };
  }
  const m = txt.match(/`([^`]+)`/);
  const token = m ? m[1].trim() : "";
  return {
    step: String(idx + 1).padStart(2, "0"),
    title: `调用规范 ${idx + 1}`,
    copyLabel: token,
    copyValue: token,
  };
}

async function copyTextToClipboard(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_e) {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return Boolean(ok);
  } catch (_e) {
    return false;
  }
}

function panelSpanClass(span) {
  if (span <= 4) return "obs-span-4";
  if (span <= 6) return "obs-span-6";
  if (span <= 12) return "obs-span-12";
  return "obs-span-24";
}

export function createLlmStatusView({
  canLocateInfra = () => false,
  onLocateInfra = null,
  onRangeChange = null,
} = {}) {
  const root = document.getElementById("view-llm");
  let uiCfg = {};
  let viewMeta = {};
  let enabled = true;
  let viewer = null;
  let statusPayload = null;
  let dashboardPayload = null;
  let dashboardError = "";
  let selectedRange = "1h";
  let diagFilter = "all";
  let showHealthyDiagDetails = false;
  let sourceSort = "inflight";
  let sourceQuery = "";
  let userFilter = "all";
  let userSort = "live";
  let userQuery = "";
  let chartRefs = [];

  let shellEl = null;
  let snapshotHostEl = null;
  let diagSectionHostEl = null;
  let usersSectionEl = null;
  let userTableBodyEl = null;
  let userCountMetaEl = null;
  let userSearchInputEl = null;
  let userChannelSegEl = null;
  let userResetBtnEl = null;
  let sourceTableBodyEl = null;
  let sourceCountMetaEl = null;
  let syncAgeSpanEl = null;
  let dashboardHostEl = null;

  function ensureScaffold() {
    if (!root || shellEl) return;
    root.textContent = "";
    shellEl = el("div", "obs-shell llm-shell");
    snapshotHostEl = el("div", "llm-snapshot-stack");
    dashboardHostEl = el("div", "llm-dashboard-stack");
    shellEl.append(snapshotHostEl, dashboardHostEl);
    root.appendChild(shellEl);
  }

  function destroyCharts() {
    for (const c of chartRefs) {
      try {
        c.destroy();
      } catch (_e) {}
    }
    chartRefs = [];
  }

  function makeCopyCapsule(prefixLabel, displayValue, valueToCopy, titleText = "") {
    const group = el("div", "llm-copy-capsule");
    if (titleText) group.title = titleText;
    const tag = el("span", "llm-copy-capsule__tag", prefixLabel);
    const val = el("code", "llm-copy-capsule__val", displayValue);
    const btn = el("button", "llm-copy-capsule__btn", "复制");
    btn.type = "button";
    btn.setAttribute("aria-label", `${prefixLabel} ${displayValue}，点击复制`);
    let resetTimer = null;
    const triggerCopy = async () => {
      const ok = await copyTextToClipboard(valueToCopy);
      if (resetTimer) clearTimeout(resetTimer);
      btn.textContent = ok ? "已复制 ✓" : "失败";
      group.classList.toggle("is-copied", ok);
      resetTimer = setTimeout(() => {
        btn.textContent = "复制";
        group.classList.remove("is-copied");
      }, 1600);
    };
    btn.addEventListener("click", triggerCopy);
    val.addEventListener("click", triggerCopy);
    group.append(tag, val, btn);
    return group;
  }

  function makeCodeCopyChip(labelText, valueToCopy, titleText = "") {
    const btn = el("button", "llm-code-chip");
    btn.type = "button";
    btn.title = titleText || `点击复制 ${valueToCopy}`;
    const codeEl = el("code", "llm-code-chip__txt", labelText);
    const stateEl = el("span", "llm-code-chip__act", "复制");
    btn.append(codeEl, stateEl);
    let resetTimer = null;
    btn.addEventListener("click", async () => {
      const ok = await copyTextToClipboard(valueToCopy);
      if (resetTimer) clearTimeout(resetTimer);
      stateEl.textContent = ok ? "已复制 ✓" : "失败";
      btn.classList.toggle("is-copied", ok);
      resetTimer = setTimeout(() => {
        stateEl.textContent = "复制";
        btn.classList.remove("is-copied");
      }, 1600);
    });
    return btn;
  }

  function createProgressMeter(pct, level = "", cachedPct = 0) {
    const track = el("div", "llm-meter-track");
    const clampedCached = Number.isFinite(cachedPct) ? Math.max(0, Math.min(100, cachedPct)) : 0;
    const clampedActive = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
    if (clampedCached > clampedActive && clampedCached > 0) {
      const cachedFill = el("div", "llm-meter-fill llm-meter-fill--cached");
      cachedFill.style.inlineSize = `${Math.max(2, clampedCached)}%`;
      track.appendChild(cachedFill);
    }
    const fill = el("div", `llm-meter-fill${level ? ` is-${level}` : ""}`);
    fill.style.inlineSize = `${clampedActive > 0 ? Math.max(2, clampedActive) : 0}%`;
    track.appendChild(fill);
    return track;
  }

  function computeSyncAgeText(payload) {
    const iso = payload?.collected_at || payload?.snapshot?.collectedAt || payload?.updated_at;
    const dur = formatDurationSince(iso);
    if (!dur) return "实时同步";
    return `同步于 ${dur}前`;
  }

  function renderHero(payload, snap) {
    const svc = snap.service || {};
    const hw = snap.hardware || {};
    const state = snap.derivedState || "operational";
    const hero = el("header", `obs-toolbar llm-hero is-${state}`);

    const left = el("div", "llm-hero__left");
    const topLine = el("div", "llm-hero__title-row");

    const stateBadgeCls =
      state === "critical"
        ? "obs-badge obs-badge--danger"
        : state === "degraded"
          ? "obs-badge obs-badge--warn"
          : "obs-badge obs-badge--ok";
    const stateBadge = el("span", stateBadgeCls);
    const dot = el("span", `llm-live-dot is-${state}`);
    dot.setAttribute("aria-hidden", "true");
    stateBadge.append(dot, document.createTextNode(normalizeHeroStateLabel(snap.stateLabel)));
    topLine.appendChild(stateBadge);

    const h1 = el(
      "h1",
      "obs-toolbar__title llm-hero__title",
      svc.modelName || uiCfg.title || viewMeta.title || "本地大模型推理服务",
    );
    topLine.appendChild(h1);

    if (svc.engineName) {
      topLine.appendChild(el("span", "compute-hw-chip", svc.engineName));
    }
    if (svc.topologyLabel && !svc.topologyLabel.includes("已隐藏")) {
      topLine.appendChild(el("span", "compute-hw-chip", svc.topologyLabel));
    }
    if (payload?.is_stale || snap.isStale) {
      topLine.appendChild(el("span", "obs-badge obs-badge--warn", "快照延迟"));
    }

    const subLine = el("p", "obs-toolbar__sub llm-hero__sub");
    const parts = [];
    if (uiCfg.subtitle) parts.push(uiCfg.subtitle);
    if (hw.gpuCount > 0 && !String(uiCfg.subtitle || "").includes(`${hw.gpuCount}×`)) {
      const modelShort = hw.gpuModel ? `${hw.gpuCount}× ${hw.gpuModel}` : `${hw.gpuCount}× GPU`;
      parts.push(modelShort);
    }
    if (Number.isFinite(hw.powerTotalWatts) && hw.powerTotalWatts > 0) {
      parts.push(`整机功耗 ${formatMetricValue(hw.powerTotalWatts, "watts")}`);
    }
    if (Number.isFinite(hw.tempAvgC)) {
      parts.push(`均温 ${fmtNum(hw.tempAvgC, 1, " °C")}`);
    }
    if (svc.probeUp !== null && svc.probeUp !== undefined) {
      const latTxt = Number.isFinite(svc.probeLatencyMs) ? ` ${fmtNum(svc.probeLatencyMs, 1, " ms")}` : "";
      parts.push(`网关探针 ${svc.probeUp ? "在线" : "离线"}${latTxt}`);
    }
    if (parts.length > 0) {
      subLine.appendChild(document.createTextNode(`${parts.join(" · ")} · `));
    }
    syncAgeSpanEl = el("span", "llm-sync-age", computeSyncAgeText(payload));
    subLine.appendChild(syncAgeSpanEl);

    left.append(topLine, subLine);

    const actions = el("div", "obs-toolbar__controls llm-hero__actions");
    const endpointRaw = String(svc.internalEndpoint || uiCfg.endpointCopyValue || "").trim();
    if (endpointRaw && !endpointRaw.includes("已隐藏")) {
      actions.appendChild(
        makeCopyCapsule("API", endpointRaw, endpointRaw, `点击复制内网推理接口地址：${endpointRaw}`),
      );
    }
    const modelIdRaw = String(svc.modelId || uiCfg.modelId || "").trim();
    if (modelIdRaw) {
      actions.appendChild(
        makeCopyCapsule("Model", modelIdRaw, modelIdRaw, `点击复制模型参数 model="${modelIdRaw}"`),
      );
    }

    const nodeId = String(svc.nodeId || uiCfg.infraNodeId || "").trim();
    if (nodeId && typeof onLocateInfra === "function" && canLocateInfra(nodeId)) {
      const rackTxt = svc.rackLabel ? `机柜 ${svc.rackLabel}` : `定位 ${nodeId}`;
      const locBtn = el("button", "opl-wb-btn llm-action-btn", rackTxt);
      locBtn.type = "button";
      locBtn.title = `在机房拓扑视图中定位 ${nodeId}`;
      locBtn.addEventListener("click", () => onLocateInfra(nodeId));
      actions.appendChild(locBtn);
    }

    const docUrl = String(svc.docUrl || uiCfg.docUrl || "").trim();
    if (isSafeDocUrl(docUrl)) {
      const docLink = el("a", "opl-wb-btn llm-action-btn llm-action-btn--primary");
      docLink.href = docUrl;
      docLink.target = "_blank";
      docLink.rel = "noopener noreferrer";
      docLink.textContent = `${svc.docLabel || uiCfg.docLabel || "API 调用教程"} ↗`;
      actions.appendChild(docLink);
    }

    hero.append(left, actions);
    return hero;
  }

  function renderKpiRail(snap) {
    const tp = snap.throughput || {};
    const lat = snap.latency || {};
    const cm = snap.cacheAndMemory || {};
    const hw = snap.hardware || {};

    const rail = el("section", "llm-kpi-rail");
    rail.setAttribute("aria-label", "推理核心指标总览");

    // Card 1: Real-time Token Throughput & Active Concurrency
    const c1 = el("article", "llm-kpi-card is-accent");
    const c1Head = el("div", "llm-kpi-card__head");
    c1Head.append(
      el("span", "llm-kpi-card__title", "实时推理总吞吐"),
      el(
        "span",
        tp.waitingRequests > 0 ? "obs-badge obs-badge--warn" : "obs-badge obs-badge--accent",
        `运行 ${tp.runningRequests || 0} · 排队 ${tp.waitingRequests || 0}`,
      ),
    );
    const c1Mid = el("div", "llm-kpi-card__mid");
    const c1Val = el("div", "llm-kpi-card__val", formatMetricValue(tp.totalTokPerSec ?? 0, "tokps"));
    const peakRatio =
      Number.isFinite(tp.peak24hTokPerSec) && tp.peak24hTokPerSec > 0
        ? Math.min(100, ((tp.totalTokPerSec || 0) / tp.peak24hTokPerSec) * 100)
        : 0;
    const c1Split = el("div", "llm-kpi-card__pills");
    c1Split.append(
      el("span", "obs-badge", `生成 ${fmtNum(tp.decodeTokPerSec ?? 0, 1)} tok/s`),
      el("span", "obs-badge", `预填 ${fmtNum(tp.prefillTokPerSec ?? 0, 1)} tok/s`),
    );
    if (Number.isFinite(tp.perStreamDecodeTokPerSec) && tp.perStreamDecodeTokPerSec > 0) {
      const spdLvl = classifyStreamSpeedLevel(tp.perStreamDecodeTokPerSec);
      const isHeavyBatch = (tp.runningRequests || 0) >= 8;
      const spdPrefix = isHeavyBatch ? "负载均流" : "单流";
      const spdBadge = el(
        "span",
        `obs-badge${spdLvl ? ` obs-badge--${spdLvl}` : ""}`,
        `${spdPrefix} ${fmtTpsClamp(tp.perStreamDecodeTokPerSec)}`,
      );
      const tpotInfo = Number.isFinite(tp.tpotAvgMs) && tp.tpotAvgMs > 0 ? `（TPOT ${fmtNum(tp.tpotAvgMs, 1, " ms/tok")}）` : "";
      spdBadge.title = `全引擎活跃流平均解码速度${tpotInfo} · 快车道半机单流见下方实例卡`;
      c1Split.appendChild(spdBadge);
    }
    c1Mid.append(c1Val, createProgressMeter(peakRatio, ""), c1Split);
    const c1Foot = el("div", "llm-kpi-card__foot");
    const peakTxt = Number.isFinite(tp.peak24hTokPerSec)
      ? `24h 峰值 ${formatMetricValue(tp.peak24hTokPerSec, "tokps")}`
      : "24h 峰值统计中";
    c1Foot.textContent = `${peakTxt} · 近5m ${fmtInt(tp.requests5m || 0)} 次 / 近1h ${fmtInt(tp.requests1h || 0)} 次`;
    c1.append(c1Head, c1Mid, c1Foot);

    // Card 2: Streaming TTFT (p50/p95 + Tail Ratio) & Batch E2E + 5m Goodput
    const c2 = el("article", "llm-kpi-card is-teal");
    const c2Head = el("div", "llm-kpi-card__head");
    const goodput = tp.goodputPct5m;
    const gpCls =
      goodput === null || goodput === undefined
        ? "obs-badge"
        : goodput < 95
          ? "obs-badge obs-badge--danger"
          : goodput < 98.5
            ? "obs-badge obs-badge--warn"
            : "obs-badge obs-badge--ok";
    const gpBadge = el("span", gpCls, Number.isFinite(goodput) ? `5m 有效 ${fmtNum(goodput, 1, "%")}` : "5m 空闲");
    gpBadge.title = "近 5 分钟 HTTP 2xx 有效响应占比 (Goodput)";
    c2Head.append(el("span", "llm-kpi-card__title", "首字响应与有效率"), gpBadge);

    const c2Mid = el("div", "llm-kpi-card__mid");
    let ttftHeadline = "空闲待命";
    if (lat.streamingSampleCount5m > 0 && Number.isFinite(lat.streamingTtftP50Ms)) {
      ttftHeadline = `${formatMetricValue(lat.streamingTtftP50Ms, "ms")} / p95 ${formatMetricValue(lat.streamingTtftP95Ms, "ms")}`;
    } else if (lat.e2eSampleCount5m > 0 && Number.isFinite(lat.e2eP50Sec)) {
      ttftHeadline = `整包 p50 ${fmtNum(lat.e2eP50Sec, 2, " s")}`;
    }
    const c2Val = el("div", "llm-kpi-card__val llm-kpi-card__val--compact", ttftHeadline);
    const gpPct = Number.isFinite(goodput) ? goodput : 100;
    const gpLvl = Number.isFinite(goodput) ? (goodput < 95 ? "danger" : goodput < 98.5 ? "warn" : "") : "";
    const c2Pills = el("div", "llm-kpi-card__pills");
    if (Number.isFinite(lat.streamingTtftTailRatio)) {
      const ratioWarn = lat.streamingTtftTailRatio >= 3.0;
      c2Pills.appendChild(
        el(
          "span",
          ratioWarn ? "obs-badge obs-badge--warn" : "obs-badge",
          `长尾比 ${fmtNum(lat.streamingTtftTailRatio, 2, "×")}`,
        ),
      );
    }
    const prioSources = Array.isArray(snap.sources)
      ? snap.sources.filter((s) => s.lane === "priority" && Number.isFinite(s.streamingTtftP95Ms) && (s.reqs1h || 0) >= 5)
      : [];
    const bestPrioP95 = prioSources.length > 0 ? Math.max(...prioSources.map((s) => s.streamingTtftP95Ms)) : null;
    if (bestPrioP95 !== null && Number.isFinite(lat.streamingTtftP95Ms) && lat.streamingTtftP95Ms > bestPrioP95 * 1.35) {
      c2Pills.appendChild(el("span", "obs-badge obs-badge--accent", `快车道 p95 ${fmtTtftCompact(bestPrioP95)}`));
    }
    if (lat.e2eSampleCount5m > 0 && Number.isFinite(lat.e2eP95Sec)) {
      c2Pills.appendChild(
        el("span", "obs-badge", `整包 p50 ${fmtNum(lat.e2eP50Sec, 1, "s")} / p95 ${fmtNum(lat.e2eP95Sec, 1, "s")}`),
      );
    } else {
      c2Pills.appendChild(
        el("span", "obs-badge", `5m 流式 ${lat.streamingSampleCount5m || 0} 笔 · 整包 ${lat.e2eSampleCount5m || 0} 笔`),
      );
    }
    c2Mid.append(c2Val, createProgressMeter(Number.isFinite(goodput) ? gpPct : 0, gpLvl), c2Pills);
    const c2Foot = el("div", "llm-kpi-card__foot");
    const err5xx1h = lat.error5xxCount1h || 0;
    const err5xx5m = lat.error5xxCount5m || 0;
    const err5xxTxt = err5xx1h > 0 && err5xx5m === 0 ? `5xx ${err5xx1h} (近5m 0)` : `5xx ${err5xx1h}`;
    c2Foot.textContent = `近1h 异常：499 断连 ${lat.disconnect499Count1h || 0} · 429 限流 ${lat.throttle429Count1h || 0} · ${err5xxTxt}`;
    c2.append(c2Head, c2Mid, c2Foot);

    // Card 3: GPU KV Cache Pool, Prefix Cache Affinity & CPU ZKV1 Lossless Pool
    const kvPct = cm.kvUsageAvgPct ?? 0;
    const kvCachedPct =
      cm.kvTokensTotal > 0 && cm.kvTokensCached > 0
        ? Math.min(100, (cm.kvTokensCached / cm.kvTokensTotal) * 100)
        : 0;
    const kvLevel = kvPct >= 85 ? "danger" : kvPct >= 70 ? "warn" : "";
    const c3 = el("article", "llm-kpi-card is-ok");
    const c3Head = el("div", "llm-kpi-card__head");
    const preempt1h = cm.preemptions1h || 0;
    const preemptBadge = el(
      "span",
      preempt1h > 0 ? "obs-badge obs-badge--warn" : "obs-badge obs-badge--ok",
      preempt1h > 0 ? `近1h 抢占 ${preempt1h}` : "零抢占",
    );
    preemptBadge.title = "KV 显存不足导致的重计算抢占次数 (0 Preempt 为最佳)";
    c3Head.append(el("span", "llm-kpi-card__title", "KV 显存与前缀复用"), preemptBadge);

    const c3Mid = el("div", "llm-kpi-card__mid");
    const kvHeadline =
      kvCachedPct > 0
        ? `活跃 ${fmtNum(kvPct, 2, "%")} · 驻留 ${fmtNum(kvCachedPct, 1, "%")}`
        : `${fmtNum(kvPct, 2, "%")} / ${fmtCompactTokens(cm.kvTokensTotal)}`;
    const c3Val = el("div", `llm-kpi-card__val llm-kpi-card__val--compact${kvLevel ? ` is-${kvLevel}` : ""}`, kvHeadline);
    const c3Pills = el("div", "llm-kpi-card__pills");
    const hasReqHit = Number.isFinite(cm.prefixRequestHitPct);
    if (hasReqHit) {
      const reqCls = cm.prefixRequestHitPct >= 85 ? "obs-badge obs-badge--ok" : "obs-badge obs-badge--accent";
      c3Pills.appendChild(el("span", reqCls, `请求命中 ${fmtNum(cm.prefixRequestHitPct, 1, "%")}`));
    }
    if (Number.isFinite(cm.prefixHitPct)) {
      const tokLabel = hasReqHit ? "Token 复用" : "前缀命中";
      c3Pills.appendChild(el("span", "obs-badge obs-badge--accent", `${tokLabel} ${fmtNum(cm.prefixHitPct, 1, "%")}`));
    }
    if (Number.isFinite(cm.routerCacheHitPct)) {
      c3Pills.appendChild(el("span", "obs-badge", `路由亲和 ${fmtNum(cm.routerCacheHitPct, 1, "%")}`));
    }
    c3Mid.append(c3Val, createProgressMeter(kvPct, kvLevel, kvCachedPct), c3Pills);
    const c3Foot = el("div", "llm-kpi-card__foot");
    const zkvParts = [];
    if (cm.kvTokensTotal > 0) {
      const cachedNote = cm.kvTokensCached > 0 ? ` (驻留 ${fmtCompactTokens(cm.kvTokensCached)})` : "";
      zkvParts.push(`总池 ${fmtCompactTokens(cm.kvTokensTotal)}${cachedNote}`);
    }
    if (Number.isFinite(cm.hostKvDramGib)) zkvParts.push(`DRAM ${fmtNum(cm.hostKvDramGib, 1, " GiB")}`);
    if (Number.isFinite(cm.zkvCompressionRatio) && cm.zkvCompressionRatio > 0) {
      zkvParts.push(`ZKV1 ${fmtNum(cm.zkvCompressionRatio, 2, "×")}`);
    }
    c3Foot.textContent = zkvParts.join(" · ") || "双实例独立 TP4 显存块与主机 DRAM 二级缓存协同";
    c3.append(c3Head, c3Mid, c3Foot);

    // Card 4: Engram RAM Zero-Disk-Wait & Selene Shared Pool + /dev/shm Headroom
    const diskWaitPct = cm.engramDiskWaitRatioPct ?? 0;
    const diskWaitLevel = diskWaitPct >= 0.5 ? "danger" : diskWaitPct > 0.05 ? "warn" : "";
    const seleneErr = cm.selenePutsError1h || 0;
    const seleneDramPct =
      Number.isFinite(cm.seleneMemoryUsedGib) && cm.seleneMemoryCapGib > 0
        ? Math.min(100, (cm.seleneMemoryUsedGib / cm.seleneMemoryCapGib) * 100)
        : 0;
    const c4 = el("article", "llm-kpi-card is-neutral");
    const c4Head = el("div", "llm-kpi-card__head");
    const seleneOk = cm.seleneReady !== false && seleneErr === 0;
    c4Head.append(
      el("span", "llm-kpi-card__title", "零盘等待与共享池"),
      el(
        "span",
        seleneOk ? "obs-badge obs-badge--ok" : "obs-badge obs-badge--danger",
        cm.seleneReady === false ? "Selene 未就绪" : `Selene · ${cm.seleneSessions || 0} 会话`,
      ),
    );
    const c4Mid = el("div", "llm-kpi-card__mid");
    const c4Val = el(
      "div",
      `llm-kpi-card__val llm-kpi-card__val--compact${diskWaitLevel ? ` is-${diskWaitLevel}` : ""}`,
      `盘等待 ${fmtNum(diskWaitPct, 3, "%")}`,
    );
    const c4Pills = el("div", "llm-kpi-card__pills");
    if (Number.isFinite(cm.seleneMemoryUsedGib)) {
      const capMem = cm.seleneMemoryCapGib ? `/${cm.seleneMemoryCapGib}G` : " GiB";
      c4Pills.appendChild(el("span", "obs-badge", `共享 DRAM ${fmtNum(cm.seleneMemoryUsedGib, 1)}${capMem}`));
    }
    if (Number.isFinite(cm.seleneDiskUsedGib)) {
      const capDisk = cm.seleneDiskCapGib ? `/${cm.seleneDiskCapGib}G` : " GiB";
      c4Pills.appendChild(el("span", "obs-badge", `NVMe 二级 ${fmtNum(cm.seleneDiskUsedGib, 1)}${capDisk}`));
    }
    if (seleneErr > 0) {
      c4Pills.appendChild(el("span", "obs-badge obs-badge--danger", `写入错误 ${seleneErr}`));
    }
    c4Mid.append(c4Val, createProgressMeter(diskWaitPct > 0 ? diskWaitPct : 0, diskWaitLevel, seleneDramPct), c4Pills);
    const c4Foot = el("div", "llm-kpi-card__foot");
    const shmTxt = Number.isFinite(hw.shmUsedPct)
      ? `/dev/shm ${fmtNum(hw.shmUsedPct, 1, "%")} (${fmtNum(hw.shmUsedGib, 0)}/${fmtNum(hw.shmTotalGib, 0)} GiB)`
      : "/dev/shm 正常";
    const memAvailTxt = Number.isFinite(hw.hostMemAvailGib)
      ? `可用 RAM ${fmtNum(hw.hostMemAvailGib, 0, " GiB")}`
      : "";
    c4Foot.textContent = [shmTxt, memAvailTxt, `TTL ${cm.seleneTtlHours || 24}h`].filter(Boolean).join(" · ");
    c4.append(c4Head, c4Mid, c4Foot);

    rail.append(c1, c2, c3, c4);
    return rail;
  }

  function renderReplicasAndHardwareCard(snap) {
    const hw = snap.hardware || {};
    const replicas = Array.isArray(snap.replicas) ? snap.replicas : [];
    const upCount = replicas.filter((r) => r.up).length;
    const allUp = replicas.length > 0 && upCount === replicas.length;

    const card = el("section", "obs-card llm-panel-card llm-stage-card");

    // Track 1: 2-line aligned stage header
    const head = el("div", "llm-stage-head");
    const headTop = el("div", "llm-stage-head__top");
    headTop.append(
      el("h2", "obs-section__title llm-stage-head__title", "双 NUMA 推理实例与 8 卡硬件背板"),
      el(
        "span",
        allUp ? "obs-badge obs-badge--ok" : upCount > 0 ? "obs-badge obs-badge--warn" : "obs-badge obs-badge--danger",
        replicas.length > 0
          ? `${upCount}/${replicas.length} 实例在线${Number.isFinite(hw.vramUsedPct) ? ` · 显存 ${fmtNum(hw.vramUsedPct, 1, "%")}` : ""}`
          : "实例状态加载中",
      ),
    );
    const subParts = [];
    if (Number.isFinite(hw.vramUsedGib) && Number.isFinite(hw.vramTotalGib)) {
      subParts.push(`显存已分配 ${fmtNum(hw.vramUsedGib, 0)} / ${fmtNum(hw.vramTotalGib, 0)} GiB`);
    }
    subParts.push("NUMA 0 极速半机 (GPU 0–3) ⇄ NUMA 1 重卡半机 (GPU 4–7)");
    head.append(headTop, el("div", "llm-stage-head__sub", subParts.join(" · ")));
    card.appendChild(head);

    // Track 2: 2-column symmetric Replica Cards
    const repGrid = el("div", "llm-replica-grid");
    for (const rep of replicas) {
      const rc = el("article", `llm-replica-card${rep.up ? "" : " is-down"}`);

      // Row A: Clean non-wrapping header + hardware nameplate strip
      const rHead = el("div", "llm-replica-card__header");
      const rTop = el("div", "llm-replica-card__top");
      const parsed = splitReplicaLabel(rep.label, rep.id);
      const titleWrap = el("div", "llm-replica-card__title-wrap");
      titleWrap.append(
        el("span", `compute-slot-led ${rep.up ? "is-up" : "is-warn"}`),
        el("strong", "llm-replica-card__name", parsed.name),
      );
      if (parsed.role) {
        titleWrap.appendChild(el("span", "llm-replica-card__role", parsed.role));
      }
      rTop.append(
        titleWrap,
        el(
          "span",
          rep.up ? "obs-badge obs-badge--ok" : "obs-badge obs-badge--danger",
          rep.up ? "在线" : "离线",
        ),
      );

      const chipRow = el("div", "llm-replica-card__chips");
      const chipLeft = el("div", "llm-replica-card__chips-left");
      if (rep.numaNode) chipLeft.appendChild(el("span", "compute-hw-chip", rep.numaNode));
      if (rep.gpuRange) chipLeft.appendChild(el("span", "compute-hw-chip", rep.gpuRange));
      chipLeft.appendChild(el("span", "compute-hw-chip", "TP4"));
      chipRow.appendChild(chipLeft);
      if (Number.isFinite(rep.hostCacheGib)) {
        chipRow.appendChild(el("span", "llm-replica-card__dram", `DRAM ${fmtNum(rep.hostCacheGib, 1, " GiB")}`));
      }
      rHead.append(rTop, chipRow);

      // Row B: 2x2 Structured Swiss-Grid Metric Cells
      const rMetrics = el("div", "llm-rep-kpi-grid");
      const addMetricCell = (kText, vText, extraCls = "", titleTxt = "") => {
        const cell = el("div", "llm-rep-kpi-cell");
        if (titleTxt) cell.title = titleTxt;
        cell.append(
          el("span", "llm-rep-kpi-cell__k", kText),
          el("strong", `llm-rep-kpi-cell__v${extraCls ? ` ${extraCls}` : ""}`, vText),
        );
        rMetrics.appendChild(cell);
      };
      addMetricCell(
        "生成 / 预填 (tok/s)",
        `${fmtRepThroughput(rep.decodeTokPerSec)} / ${fmtRepThroughput(rep.prefillTokPerSec)}`,
        "",
        `实时解码 ${fmtNum(rep.decodeTokPerSec, 1)} tok/s / 预填 ${fmtNum(rep.prefillTokPerSec, 1)} tok/s`,
      );
      const streamSpd =
        Number.isFinite(rep.perStreamDecodeTokPerSec) && rep.perStreamDecodeTokPerSec > 0
          ? fmtTpsClamp(rep.perStreamDecodeTokPerSec)
          : "待采样";
      const spdLvl = classifyStreamSpeedLevel(rep.perStreamDecodeTokPerSec);
      addMetricCell(
        "单流解码速率",
        streamSpd,
        spdLvl ? `is-${spdLvl}` : "",
        Number.isFinite(rep.tpotAvgMs) ? `平均步进 TPOT ${fmtNum(rep.tpotAvgMs, 1, " ms/tok")}` : "",
      );
      addMetricCell(
        "实例并发队列",
        `${rep.runningRequests || 0} 运行 / ${rep.waitingRequests || 0} 排队`,
        rep.waitingRequests > 0 ? "is-warn" : "",
      );
      addMetricCell(
        "引擎前缀命中",
        fmtNum(rep.prefixHitPct, 1, "%"),
        rep.prefixHitPct >= 75 ? "is-ok" : "",
      );

      // Row C: Dual-layer KV VRAM Meter (active + warm cached tokens)
      const cachedPct =
        rep.kvTokensTotal > 0 && rep.kvTokensCached > 0
          ? Math.min(100, (rep.kvTokensCached / rep.kvTokensTotal) * 100)
          : 0;
      const rKv = el("div", "llm-replica-card__kv");
      const kvLine = el("div", "llm-replica-card__kv-meta");
      kvLine.append(
        el("span", "", `KV 活跃 ${fmtNum(rep.kvUsagePct, 2, "%")}`),
        el(
          "span",
          "",
          rep.kvTokensTotal > 0
            ? `驻留 ${fmtCompactTokens(rep.kvTokensCached)} / ${fmtCompactTokens(rep.kvTokensTotal)}`
            : "KV 容量统计中",
        ),
      );
      rKv.append(kvLine, createProgressMeter(rep.kvUsagePct, rep.kvUsagePct >= 80 ? "warn" : "", cachedPct));

      // Row D: Non-breaking route distribution pill bar
      const rFoot = el("div", "llm-replica-card__foot");
      rFoot.appendChild(el("span", "llm-replica-card__foot-lbl", "路由分发"));
      const routePills = el("div", "llm-route-pills");
      routePills.append(
        el("span", "llm-route-pill", `亲和 ${fmtInt(rep.routeCacheHits || 0)}`),
        el("span", "llm-route-pill", `均衡 ${fmtInt(rep.routeLeastLoad || 0)}`),
        el("span", "llm-route-pill", `溢出 ${fmtInt(rep.routeSpillover || 0)}`),
      );
      rFoot.appendChild(routePills);

      rc.append(rHead, rMetrics, rKv, rFoot);
      repGrid.appendChild(rc);
    }
    card.appendChild(repGrid);

    // Track 3: Recessed 8-GPU Hardware Backplane Tray
    const gpus = Array.isArray(hw.gpus) ? hw.gpus : [];
    const tray = el("div", "compute-gpu-block llm-gpu-tray llm-stage-tray");
    const trayHead = el("div", "compute-gpu-head");
    const pwrPart = Number.isFinite(hw.powerTotalWatts) && hw.powerTotalWatts > 0
      ? ` · 整机 ${formatMetricValue(hw.powerTotalWatts, "watts")}`
      : "";
    trayHead.append(
      el("span", "obs-card__title", "加速器物理槽位实时工况（常驻推理专机）"),
      el(
        "span",
        "obs-card__meta",
        `均值 ${fmtNum(hw.gpuUtilAvgPct ?? 0, 1, "%")} · 峰值 ${fmtNum(hw.gpuUtilMaxPct ?? 0, 1, "%")} · 最高温 ${fmtNum(hw.tempMaxC ?? 0, 1, "°C")}${pwrPart}`,
      ),
    );
    const slotGrid = el("div", "llm-gpu-slot-grid");
    for (const g of gpus) {
      const busy = g.utilPct >= 12;
      const hot = (g.tempC ?? 0) >= 78;
      const tile = el("div", `compute-slot-tile ${hot ? "is-hold" : busy ? "is-busy" : "is-service"}`);
      const top = el("div", "compute-slot-top");
      const idWrap = el("span", "compute-slot-id-wrap");
      idWrap.append(
        el("span", `compute-slot-led ${hot ? "is-warn" : busy ? "is-busy" : "is-up"}`),
        el("span", "compute-slot-id", `GPU ${g.index}`),
        el("span", "llm-gpu-numa-tag", g.index < 4 ? "N0" : "N1"),
      );
      const utilSpan = el(
        "span",
        `compute-slot-util ${hot ? "is-hold" : busy ? "is-busy" : ""}`,
        `${fmtNum(g.utilPct, 0, "%")}`,
      );
      top.append(idWrap, utilSpan);

      const mid = el(
        "div",
        "compute-slot-owner",
        `VRAM ${fmtNum(g.vramUsedGib, 1)}/${fmtNum(g.vramTotalGib, 0)}G`,
      );
      const bot = el("div", "compute-slot-metrics");
      bot.append(
        el("span", "", Number.isFinite(g.tempC) ? `${fmtNum(g.tempC, 0, "°C")}` : "--"),
        el("span", "", Number.isFinite(g.powerWatts) ? `${fmtNum(g.powerWatts, 0, "W")}` : "--"),
      );
      tile.append(top, mid, bot);
      slotGrid.appendChild(tile);
    }
    tray.append(trayHead, slotGrid);
    card.appendChild(tray);

    return card;
  }

  function renderQosGovernorCard(snap) {
    const qos = snap.qos || {};
    const split = resolveHalfMachineSplit(qos);
    const card = el("section", "obs-card llm-panel-card llm-stage-card");

    // Track 1: 2-line aligned stage header (single non-wrapping title + single status badge)
    const head = el("div", "llm-stage-head");
    const headTop = el("div", "llm-stage-head__top");
    let modeBadgeText = "双车道隔离护航";
    let modeBadgeCls = "obs-badge obs-badge--accent";
    if ((qos.n1PriorityInflight || 0) > 0) {
      modeBadgeText = "双半机 8 卡加速中";
      modeBadgeCls = "obs-badge obs-badge--accent";
    } else if (qos.workConservingActive || (qos.batchEffectiveCap > qos.batchBaseCap && qos.batchBaseCap > 0)) {
      modeBadgeText = "空闲借道已激活";
      modeBadgeCls = "obs-badge obs-badge--ok";
    } else if (qos.priorityBorrowN1Ready) {
      modeBadgeText = "8 卡双向弹性就绪";
      modeBadgeCls = "obs-badge obs-badge--ok";
    }
    headTop.append(
      el("h2", "obs-section__title llm-stage-head__title", "QoS 双车道并发治理与时段配额"),
      el("span", modeBadgeCls, modeBadgeText),
    );
    const subParts = [];
    if (qos.activeTierLabel) subParts.push(`当前：${qos.activeTierLabel}`);
    const effCapVal = qos.batchEffectiveCap || 0;
    const baseCapVal = qos.batchBaseCap || 0;
    if (split.hasSplit && baseCapVal > effCapVal) {
      subParts.push(`当前批上限 ${effCapVal} (满借 ${baseCapVal})`);
    } else {
      subParts.push(`当前批上限 ${effCapVal}`);
    }
    if (qos.batchPerIpCap) subParts.push(`单节点 ≤${qos.batchPerIpCap}`);
    head.append(headTop, el("div", "llm-stage-head__sub", subParts.join(" · ")));
    card.appendChild(head);

    // Track 2: Dual-lane structured telemetry cards (stretching symmetrically to match Replica cards)
    const lanesWrap = el("div", "llm-lanes-stack");

    const makeLaneMetric = (k, v, cls = "") => {
      const cell = el("div", "llm-lane-metric");
      cell.append(
        el("span", "llm-lane-metric__k", k),
        el("strong", `llm-lane-metric__v${cls ? ` ${cls}` : ""}`, v),
      );
      return cell;
    };

    // Lane 1: Priority Fast Lane
    const pBox = el("div", "llm-lane-box is-priority");
    const pTop = el("div", "llm-lane-box__top");
    const pTitle = el("div", "llm-lane-box__title");
    pTitle.append(
      el("span", "obs-badge obs-badge--accent", "Priority 快车道"),
      el("span", "llm-lane-box__sub", "交互终端 / 工作台 / 网关回源 · 零排队直通"),
    );
    pTop.append(
      pTitle,
      el("strong", "llm-lane-box__num", `${qos.priorityInflight || 0} 并发`),
    );
    const pPct = Math.min(100, ((qos.priorityInflight || 0) / Math.max(16, (qos.priorityInflight || 0) + 8)) * 100);
    const pMetrics = el("div", "llm-lane-metrics");
    pMetrics.append(
      makeLaneMetric("近 5m 请求", `${qos.priorityReqs5m || 0} 笔`),
      makeLaneMetric("主护航半机", (qos.n1PriorityInflight || 0) > 0 ? "n0 + n1 (8卡)" : "n0 极速专享"),
      makeLaneMetric(
        "空闲反借 n1",
        (qos.n1PriorityInflight || 0) > 0
          ? `活跃 ${qos.n1PriorityInflight} 路`
          : qos.priorityBorrowN1Ready
            ? `就绪 (1h ${qos.priorityBorrowN1Reqs1h || 0}笔)`
            : "自动待命",
        qos.priorityBorrowN1Ready ? "is-ok" : "",
      ),
      makeLaneMetric("抢占保护", "0ms 瞬时撤离"),
    );
    pBox.append(pTop, createProgressMeter(pPct, ""), pMetrics);

    // Lane 2: Batch Work-Conserving Lane
    const effCap = Math.max(1, qos.batchEffectiveCap || qos.batchBaseCap || 32);
    const bInflight = qos.batchInflight || 0;
    const bPct = Math.min(100, (bInflight / effCap) * 100);
    const bQueued = qos.batchQueued || 0;
    const bMaxQ = Math.max(1, qos.batchMaxQueued || 512);
    const bLevel = qos.batchRejected1h > 0 ? "danger" : bQueued > 0 || bPct >= 85 ? "warn" : "";

    const bBox = el("div", "llm-lane-box is-batch");
    const bTop = el("div", "llm-lane-box__top");
    const bTitle = el("div", "llm-lane-box__title");
    bTitle.append(
      el("span", bLevel ? `obs-badge obs-badge--${bLevel}` : "obs-badge", "Batch 批量车道"),
      el("span", "llm-lane-box__sub", "集群计算节点大批量推理 · 动态配额与公平排队"),
    );
    bTop.append(
      bTitle,
      el("strong", "llm-lane-box__num", `${bInflight} / ${qos.batchEffectiveCap || effCap}`),
    );
    const bMetrics = el("div", "llm-lane-metrics");
    bMetrics.append(
      makeLaneMetric("队列深度", `${bQueued} / ${bMaxQ}`, bQueued > 0 ? "is-warn" : ""),
      makeLaneMetric("活跃节点", `${qos.batchActiveIps || 0} 台 (≤${qos.batchPerIpCap || "--"})`),
      makeLaneMetric(
        "半机批配额",
        split.hasSplit ? `n0=${split.n0Cap} · n1=${split.n1Cap}` : `近5m ${qos.batchReqs5m || 0} 笔`,
      ),
      makeLaneMetric(
        "近1h 节流/拒收",
        `${qos.batchThrottled1h || 0} / ${qos.batchRejected1h || 0}`,
        (qos.batchRejected1h || 0) > 0 ? "is-danger" : (qos.batchThrottled1h || 0) > 0 ? "is-warn" : "",
      ),
    );
    bBox.append(bTop, createProgressMeter(bPct, bLevel), bMetrics);

    lanesWrap.append(pBox, bBox);
    card.appendChild(lanesWrap);

    // Track 3: Recessed 3-Tier Schedule & Half-Machine Elastic Split Tray (mirrors .llm-gpu-tray)
    const qosTray = el("div", "compute-gpu-block llm-qos-tray llm-stage-tray");
    const trayHead = el("div", "compute-gpu-head");
    trayHead.append(
      el("span", "obs-card__title", "昼夜三档动态配额与双半机弹性分流"),
      el("span", "obs-card__meta", `Asia/Shanghai 自动切换 · 排队上限 ${qos.queueTimeoutSec || 240}s`),
    );
    qosTray.appendChild(trayHead);

    const tiers = Array.isArray(qos.scheduleTiers) ? qos.scheduleTiers : [];
    if (tiers.length > 0) {
      const tierGrid = el("div", "llm-tier-grid");
      const maxKeyLbl = split.hasSplit ? "满借上限" : "总上限";
      const minKeyLbl = split.hasSplit ? "n1保底" : "保底";
      for (const t of tiers) {
        const tc = el("div", `llm-tier-card${t.isCurrent ? " is-current" : ""}`);
        const tHead = el("div", "llm-tier-card__head");
        tHead.append(
          el("strong", "llm-tier-card__name", t.label),
          el(
            "span",
            t.isCurrent ? "obs-badge obs-badge--accent" : "llm-tier-card__standby",
            t.isCurrent ? "当前生效" : "待命",
          ),
        );
        const tWin = el("div", "llm-tier-card__win", `时段 ${t.window || "--"}`);
        const tSpecs = el("div", "llm-tier-card__specs");
        for (const [kLbl, vNum] of [
          [maxKeyLbl, t.baseCap],
          [minKeyLbl, t.minCap],
          ["单节点", t.perIpCap],
        ]) {
          const sp = el("div", "llm-tier-spec");
          sp.append(el("span", "llm-tier-spec__k", kLbl), el("strong", "llm-tier-spec__v", String(vNum ?? "--")));
          tSpecs.appendChild(sp);
        }
        tc.append(tHead, tWin, tSpecs);
        tierGrid.appendChild(tc);
      }
      qosTray.appendChild(tierGrid);
    }

    // Compact dual-half-machine elastic routing summary bar inside Track 3 tray
    const splitBar = el("div", "llm-half-split-bar");
    const n0Pill = el("div", "llm-half-pill");
    n0Pill.append(
      el("span", "compute-slot-led is-up"),
      el("strong", "llm-half-pill__tag", "n0 极速半机"),
      el(
        "span",
        "llm-half-pill__desc",
        split.hasSplit
          ? split.n0Cap > 0
            ? `快车道主护航 · 闲时借道 ${split.n0Inf}/${split.n0Cap}`
            : "快车道零干扰护航 (批配额 0)"
          : "交互快车道优先亲和",
      ),
    );
    const n1Pill = el("div", "llm-half-pill");
    n1Pill.append(
      el("span", "compute-slot-led is-busy"),
      el("strong", "llm-half-pill__tag", "n1 重卡半机"),
      el(
        "span",
        "llm-half-pill__desc",
        split.hasSplit
          ? `批处理主力 ${split.n1Inf}/${split.n1Cap} · 空闲反借 8 卡`
          : `连续批处理主力池 · 上限 ${qos.batchEffectiveCap || 0}`,
      ),
    );
    splitBar.append(n0Pill, n1Pill);
    qosTray.appendChild(splitBar);

    card.appendChild(qosTray);
    return card;
  }

  function renderMemberCallingGuide(snap) {
    const qos = snap.qos || {};
    const svc = snap.service || {};
    const tips = Array.isArray(qos.memberTips) && qos.memberTips.length > 0
      ? qos.memberTips
      : Array.isArray(uiCfg.memberTips)
        ? uiCfg.memberTips
        : [];
    if (tips.length === 0) return null;

    const section = el("section", "obs-card llm-panel-card llm-guide-section");
    const head = el("div", "obs-filter-row");
    const titleGrp = el("div", "llm-inline-badges");
    titleGrp.append(
      el("h2", "obs-section__title", "课题组成员高效调用指南"),
      el("span", "obs-badge obs-badge--accent", "直连与并发最佳实践"),
      el("span", "obs-card__meta", "点击右上角参数胶囊即可一键复制"),
    );
    head.appendChild(titleGrp);

    const docUrl = String(svc.docUrl || uiCfg.docUrl || "").trim();
    if (isSafeDocUrl(docUrl)) {
      const link = el("a", "opl-wb-btn llm-presence-jump", "查看完整代码示例 ↗");
      link.href = docUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      head.appendChild(link);
    }
    section.appendChild(head);

    const grid = el("div", "llm-guide-grid");
    tips.forEach((tip, idx) => {
      const meta = classifyGuideCardMeta(tip, idx);
      const item = el("article", "llm-guide-card");
      const itemHead = el("div", "llm-guide-card__head");
      const leftTitle = el("div", "llm-guide-card__title-wrap");
      leftTitle.append(
        el("span", "llm-guide-card__step", meta.step),
        el("strong", "llm-guide-card__title", meta.title),
      );
      itemHead.appendChild(leftTitle);
      if (meta.copyValue) {
        itemHead.appendChild(makeCodeCopyChip(meta.copyLabel, meta.copyValue));
      }
      const body = el("div", "llm-guide-card__body");
      renderCodeRichText(body, tip);
      item.append(itemHead, body);
      grid.appendChild(item);
    });
    section.appendChild(grid);
    return section;
  }

  function buildFullDiagCard(item) {
    const sev = item.severity || "healthy";
    const dCard = el("article", `llm-diag-card is-${sev}`);

    const dHead = el("div", "llm-diag-card__head");
    const badgeCls =
      sev === "critical"
        ? "obs-badge obs-badge--danger"
        : sev === "warning"
          ? "obs-badge obs-badge--warn"
          : sev === "opportunity"
            ? "obs-badge obs-badge--accent"
            : "obs-badge obs-badge--ok";
    const titleLine = el("div", "llm-diag-card__badges");
    titleLine.append(
      el("span", badgeCls, item.statusLabel),
      el("span", "compute-hw-chip", item.category),
    );
    for (const pill of item.metricPills || []) {
      titleLine.appendChild(el("span", "obs-matcher-chip", pill));
    }
    const dTitle = el("h3", "llm-diag-card__title", item.title);
    dHead.append(titleLine, dTitle);

    const dBody = el("div", "llm-diag-card__rows");
    const makeRow = (label, content) => {
      const r = el("div", "llm-diag-row");
      const k = el("span", "llm-diag-row__k", label);
      const v = el("div", "llm-diag-row__v");
      renderCodeRichText(v, content || "--");
      r.append(k, v);
      return r;
    };
    dBody.append(
      makeRow("量化依据", item.evidence),
      makeRow("调优建议", item.action),
      makeRow("预期收益", item.benefit),
    );

    dCard.append(dHead, dBody);
    return dCard;
  }

  function rebuildDiagnosticsHost() {
    if (diagSectionHostEl && statusPayload?.snapshot) {
      diagSectionHostEl.replaceChildren();
      const rebuilt = renderDiagnosticsCard(statusPayload.snapshot);
      if (rebuilt) diagSectionHostEl.appendChild(rebuilt);
    }
  }

  function renderDiagnosticsCard(snap) {
    const diag = snap.diagnostics;
    if (snap.adminRedacted || !diag || !Array.isArray(diag.items)) return null;

    const sum = diag.summary || {};
    const section = el("section", "obs-card llm-panel-card llm-advisor-section");

    const head = el("div", "obs-filter-row");
    const left = el("div", "llm-advisor-head-left");
    const h2 = el("h2", "obs-section__title", "「潜在优化空间」自动体检卡");
    const adminTag = el("span", "obs-badge obs-badge--accent", "管理员诊断 · 零 Token 规则引擎");
    const hasUrgent = (sum.criticalCount || 0) > 0;
    const hasWarn = (sum.warningCount || 0) > 0;
    const countCls = hasUrgent
      ? "obs-badge obs-badge--danger"
      : hasWarn
        ? "obs-badge obs-badge--warn"
        : sum.actionableCount > 0
          ? "obs-badge obs-badge--accent"
          : "obs-badge obs-badge--ok";
    const countLabel =
      sum.actionableCount > 0
        ? hasUrgent || hasWarn
          ? `待关注/可调优 ${sum.actionableCount} 项 · 已达标 ${sum.healthyCount || 0} 项`
          : `可调优空间 ${sum.actionableCount} 项 · 已达标 ${sum.healthyCount || 0} 项`
        : `全部 ${sum.healthyCount || diag.items.length} 项核心体检达标`;
    const countTag = el("span", countCls, countLabel);
    left.append(h2, adminTag, countTag);

    const seg = el("div", "obs-seg");
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", "筛选体检结论");
    for (const f of DIAG_FILTERS) {
      const btn = el("button", `obs-seg__btn${diagFilter === f.id ? " is-active" : ""}`, f.label);
      btn.type = "button";
      btn.addEventListener("click", () => {
        if (diagFilter === f.id) return;
        diagFilter = f.id;
        rebuildDiagnosticsHost();
      });
      seg.appendChild(btn);
    }
    head.append(left, seg);
    section.appendChild(head);

    const actionableItems = diag.items.filter((it) => it.severity !== "healthy");
    const healthyItems = diag.items.filter((it) => it.severity === "healthy");

    // Signal-first layout in "all" view when actionable findings exist:
    // keep actionable cards front-and-center and fold passed baselines into a compact summary strip.
    if (diagFilter === "all" && actionableItems.length > 0 && healthyItems.length > 0) {
      const actGrid = el(
        "div",
        `llm-diag-grid${actionableItems.length === 3 ? " is-three-col" : actionableItems.length === 1 ? " is-single-col" : ""}`,
      );
      for (const item of actionableItems) {
        actGrid.appendChild(buildFullDiagCard(item));
      }
      section.appendChild(actGrid);

      const passTray = el("div", "llm-diag-pass-tray");
      const passHead = el("div", "llm-diag-pass-tray__head");
      const passTitleGrp = el("div", "llm-inline-badges");
      passTitleGrp.append(
        el("span", "obs-badge obs-badge--ok", `✓ ${healthyItems.length} 项核心基线达标`),
        el("span", "obs-card__meta", "内存零盘等待、显存并发与前缀亲和均处于最优区间"),
      );
      const toggleBtn = el(
        "button",
        "opl-wb-btn llm-presence-jump",
        showHealthyDiagDetails ? "收起达标详情 ↑" : "展开达标详情 ↓",
      );
      toggleBtn.type = "button";
      toggleBtn.addEventListener("click", () => {
        showHealthyDiagDetails = !showHealthyDiagDetails;
        rebuildDiagnosticsHost();
      });
      passHead.append(passTitleGrp, toggleBtn);
      passTray.appendChild(passHead);

      if (showHealthyDiagDetails) {
        const hGrid = el("div", `llm-diag-grid${healthyItems.length === 3 ? " is-three-col" : ""}`);
        for (const hItem of healthyItems) {
          hGrid.appendChild(buildFullDiagCard(hItem));
        }
        passTray.appendChild(hGrid);
      } else {
        const passColsCls =
          healthyItems.length === 1
            ? " is-one-col"
            : healthyItems.length === 2 || healthyItems.length === 4
              ? " is-two-col"
              : "";
        const strip = el("div", `llm-diag-pass-grid${passColsCls}`);
        for (const hItem of healthyItems) {
          const tile = el("button", "llm-diag-pass-tile");
          tile.type = "button";
          tile.title = `${hItem.evidence}\n点击展开全部达标详情`;
          const top = el("div", "llm-diag-pass-tile__top");
          top.append(
            el("span", "llm-diag-pass-tile__check", "✓"),
            el("span", "llm-diag-pass-tile__cat", hItem.category),
          );
          const pills = el("div", "llm-diag-pass-tile__pills");
          for (const p of (hItem.metricPills || []).slice(0, 2)) {
            pills.appendChild(el("span", "llm-diag-pass-pill", p));
          }
          top.appendChild(pills);
          const ttl = el("div", "llm-diag-pass-tile__title", hItem.title);
          tile.append(top, ttl);
          tile.addEventListener("click", () => {
            showHealthyDiagDetails = true;
            rebuildDiagnosticsHost();
          });
          strip.appendChild(tile);
        }
        passTray.appendChild(strip);
      }

      section.appendChild(passTray);
      return section;
    }

    const filtered =
      diagFilter === "actionable"
        ? actionableItems
        : diagFilter === "healthy"
          ? healthyItems
          : diag.items;

    if (filtered.length === 0) {
      section.appendChild(
        el(
          "div",
          "obs-empty",
          diagFilter === "actionable"
            ? "当前无待处置瓶颈或积压风险，各项显存、缓存与网关指标均处于最优区间。"
            : "暂无匹配的体检条目。",
        ),
      );
      return section;
    }

    const grid = el("div", `llm-diag-grid${filtered.length === 3 ? " is-three-col" : ""}`);
    for (const item of filtered) {
      grid.appendChild(buildFullDiagCard(item));
    }
    section.appendChild(grid);
    return section;
  }

  function getSortedFilteredSources(rawSources = []) {
    const q = sourceQuery.trim().toLowerCase();
    const filtered = q
      ? rawSources.filter(
          (s) =>
            String(s.displayName || "").toLowerCase().includes(q) ||
            String(s.roleLabel || "").toLowerCase().includes(q) ||
            String(s.ip || "").toLowerCase().includes(q) ||
            String(s.lane || "").toLowerCase().includes(q),
        )
      : [...rawSources];

    filtered.sort((a, b) => {
      if (sourceSort === "reqs1h") return (b.reqs1h || 0) - (a.reqs1h || 0) || (b.liveInflight || 0) - (a.liveInflight || 0);
      if (sourceSort === "ttftP95") return (b.streamingTtftP95Ms ?? -1) - (a.streamingTtftP95Ms ?? -1);
      if (sourceSort === "e2eP95") return (b.e2eP95Sec ?? -1) - (a.e2eP95Sec ?? -1);
      if (sourceSort === "err499") return (b.status499_1h || 0) - (a.status499_1h || 0) || (b.reqs1h || 0) - (a.reqs1h || 0);
      return (
        (b.liveInflight || 0) - (a.liveInflight || 0) ||
        (b.status499_1h || 0) - (a.status499_1h || 0) ||
        (b.reqs1h || 0) - (a.reqs1h || 0)
      );
    });
    return filtered;
  }

  function populateSourceTableRows(rawSources = []) {
    if (!sourceTableBodyEl) return;
    sourceTableBodyEl.textContent = "";
    const rows = getSortedFilteredSources(rawSources);
    if (sourceCountMetaEl) {
      sourceCountMetaEl.textContent = `共 ${rows.length} / ${rawSources.length} 个活跃调用源`;
    }
    if (rows.length === 0) {
      const tr = document.createElement("tr");
      const td = el("td", "llm-table-empty", rawSources.length === 0 ? "近 1 小时暂无推理请求记录" : "无匹配该筛选词的来源节点");
      td.colSpan = 6;
      tr.appendChild(td);
      sourceTableBodyEl.appendChild(tr);
      return;
    }

    for (const src of rows) {
      const tr = document.createElement("tr");

      const th = document.createElement("th");
      th.scope = "row";
      const nameWrap = el("div", "llm-src-cell");
      const topName = el("div", "llm-src-cell__top");
      topName.appendChild(el("strong", "llm-src-cell__name", src.displayName || src.sourceId));
      if (src.roleLabel) {
        topName.appendChild(el("span", "llm-src-cell__role", src.roleLabel));
      }
      nameWrap.appendChild(topName);
      if (src.ip) {
        const subMeta = el("div", "llm-src-cell__ip", src.avgReqBytes > 0 ? `${src.ip} · 均长 ${fmtCompactBytes(src.avgReqBytes)}` : src.ip);
        nameWrap.appendChild(subMeta);
      }
      if (Array.isArray(src.activeUsers) && src.activeUsers.length > 0) {
        const parts = src.activeUsers.slice(0, 6).map((au) => `${au.displayName || au.userId}(${au.connections || 0})`);
        const extra = src.activeUsers.length > 6 ? ` +${src.activeUsers.length - 6}` : "";
        const uRow = el("div", "llm-src-users", `在用: ${parts.join(" · ")}${extra}`);
        const tipJobs = src.activeUsers
          .map((au) => {
            const j = Array.isArray(au.jobs) && au.jobs.length > 0 ? ` [${au.jobs.join(", ")}]` : "";
            return `${au.displayName || au.userId}: ${au.connections || 0} 连接${j}`;
          })
          .join("；");
        uRow.title = tipJobs;
        nameWrap.appendChild(uRow);
      }
      th.appendChild(nameWrap);

      const tdLane = document.createElement("td");
      tdLane.dataset.colLabel = "车道";
      tdLane.appendChild(
        el(
          "span",
          src.lane === "priority" ? "obs-badge obs-badge--accent" : "obs-badge",
          src.lane === "priority" ? "Priority" : "Batch",
        ),
      );

      const tdInf = el("td", "obs-num", String(src.liveInflight || 0));
      tdInf.dataset.colLabel = "并发";
      if (src.liveInflight > 0) tdInf.classList.add("is-active-num");

      const tdReq = el("td", "obs-num");
      tdReq.dataset.colLabel = "请求量 (5m/1h)";
      const sharePct = Number.isFinite(src.share1hPct) ? src.share1hPct : 0;
      const reqStack = el("div", "llm-req-share-cell");
      reqStack.append(
        el("span", "", `${fmtInt(src.reqs5m || 0)} / ${fmtInt(src.reqs1h || 0)} (${fmtNum(sharePct, 1, "%")})`),
        createProgressMeter(sharePct, ""),
      );
      tdReq.appendChild(reqStack);

      const tdLat = el("td", "obs-num");
      tdLat.dataset.colLabel = "延迟 (p50 / p95)";
      const latStack = el("div", "llm-lat-stack");
      const hasTtft = Number.isFinite(src.streamingTtftP50Ms) || Number.isFinite(src.streamingTtftP95Ms);
      const hasE2e = Number.isFinite(src.e2eP50Sec) || Number.isFinite(src.e2eP95Sec);
      if (hasTtft) {
        const row = el("div", "llm-lat-row");
        row.append(
          el("span", "llm-lat-tag", "首字"),
          el("span", "", `${fmtTtftCompact(src.streamingTtftP50Ms)} / ${fmtTtftCompact(src.streamingTtftP95Ms)}`),
        );
        latStack.appendChild(row);
      }
      if (hasE2e) {
        const row = el("div", "llm-lat-row");
        row.append(
          el("span", "llm-lat-tag", "整包"),
          el("span", "", `${fmtNum(src.e2eP50Sec, 1, "s")} / ${fmtNum(src.e2eP95Sec, 1, "s")}`),
        );
        latStack.appendChild(row);
      }
      if (!hasTtft && !hasE2e) {
        latStack.appendChild(el("span", "llm-src-cell__ip", "--"));
      }
      tdLat.appendChild(latStack);

      const tdStatus = document.createElement("td");
      tdStatus.dataset.colLabel = "近1h状态与亲和";
      const stWrap = el("div", "llm-status-pills");
      stWrap.appendChild(el("span", "obs-badge obs-badge--ok", `2xx ${fmtInt(src.status2xx1h || 0)}`));
      if ((src.status499_1h || 0) > 0) {
        stWrap.appendChild(el("span", "obs-badge obs-badge--warn", `499 ${src.status499_1h}`));
      }
      if ((src.status429_1h || 0) > 0) {
        stWrap.appendChild(el("span", "obs-badge obs-badge--warn", `429 ${src.status429_1h}`));
      }
      if ((src.status5xx1h || 0) > 0) {
        stWrap.appendChild(el("span", "obs-badge obs-badge--danger", `5xx ${src.status5xx1h}`));
      }
      if (Number.isFinite(src.cacheHitPct1h)) {
        stWrap.appendChild(el("span", "obs-badge", `亲和 ${fmtNum(src.cacheHitPct1h, 0, "%")}`));
      }
      tdStatus.appendChild(stWrap);

      tr.append(th, tdLane, tdInf, tdReq, tdLat, tdStatus);
      sourceTableBodyEl.appendChild(tr);
    }
  }

  function renderAdminAttributionAndGateway(snap) {
    if (snap.adminRedacted) return null;
    const sources = Array.isArray(snap.sources) ? snap.sources : [];
    const gw = snap.gateway;
    if (sources.length === 0 && !gw) return null;

    const wrap = el("div", gw ? "llm-admin-split" : "llm-admin-single");

    // Left: Per-Source Node Attribution Card (flex-column with summary strip + table + bottom rollup)
    const srcCard = el("section", "obs-card llm-panel-card llm-admin-flex-card");
    const srcHead = el("div", "obs-filter-row");
    const titleWrap = el("div", "llm-inline-badges");
    titleWrap.append(
      el("h2", "obs-section__title", "按来源节点调用画像与长尾归因"),
      el("span", "obs-badge obs-badge--accent", "仅管理员可见"),
    );
    sourceCountMetaEl = el("span", "obs-card__meta", "");
    titleWrap.appendChild(sourceCountMetaEl);

    const controls = el("div", "llm-table-controls");
    const searchInput = el("input", "obs-input llm-search-input");
    searchInput.type = "search";
    searchInput.placeholder = "筛选节点名、角色或 IP…";
    searchInput.value = sourceQuery;
    searchInput.setAttribute("aria-label", "筛选来源节点");
    searchInput.addEventListener("input", () => {
      sourceQuery = searchInput.value;
      populateSourceTableRows(statusPayload?.snapshot?.sources || []);
    });

    const sortSeg = el("div", "obs-seg");
    sortSeg.setAttribute("role", "group");
    sortSeg.setAttribute("aria-label", "按指标排序来源节点");
    for (const sm of SOURCE_SORT_MODES) {
      const btn = el("button", `obs-seg__btn${sourceSort === sm.id ? " is-active" : ""}`, sm.label);
      btn.type = "button";
      btn.addEventListener("click", () => {
        if (sourceSort === sm.id) return;
        sourceSort = sm.id;
        for (const child of sortSeg.querySelectorAll(".obs-seg__btn")) {
          child.classList.toggle("is-active", child.textContent === sm.label);
        }
        populateSourceTableRows(statusPayload?.snapshot?.sources || []);
      });
      sortSeg.appendChild(btn);
    }
    controls.append(searchInput, sortSeg);
    srcHead.append(titleWrap, controls);
    srcCard.appendChild(srcHead);

    // Source Attribution Overview Strip
    if (sources.length > 0) {
      const prioSrcs = sources.filter((s) => s.lane === "priority");
      const batchSrcs = sources.filter((s) => s.lane !== "priority");
      const prioReqs1h = prioSrcs.reduce((acc, s) => acc + (s.reqs1h || 0), 0);
      const batchReqs1h = batchSrcs.reduce((acc, s) => acc + (s.reqs1h || 0), 0);
      const totReqs1h = Math.max(1, prioReqs1h + batchReqs1h);
      const batchShare = (batchReqs1h / totReqs1h) * 100;
      const topCacheSrc = sources
        .filter((s) => Number.isFinite(s.cacheHitPct1h))
        .sort((a, b) => (b.cacheHitPct1h || 0) - (a.cacheHitPct1h || 0))[0];
      const heaviestSrc = [...sources].sort((a, b) => (b.avgReqBytes || 0) - (a.avgReqBytes || 0))[0];

      const sumStrip = el("div", "llm-src-summary-grid");
      const addSumTile = (k, v, sub) => {
        const t = el("div", "llm-src-sum-tile");
        t.append(
          el("span", "llm-src-sum-tile__k", k),
          el("strong", "llm-src-sum-tile__v", v),
          el("span", "llm-src-sum-tile__sub", sub),
        );
        sumStrip.appendChild(t);
      };
      addSumTile("活跃调用源", `${sources.length} 节点`, `快车道 ${prioSrcs.length} · 批处理 ${batchSrcs.length}`);
      addSumTile(
        "近 1h 车道流量比",
        prioReqs1h + batchReqs1h > 0 ? `批 ${fmtNum(batchShare, 1, "%")}` : "空闲",
        `Batch ${fmtInt(batchReqs1h)} · Priority ${fmtInt(prioReqs1h)}`,
      );
      addSumTile(
        "最高前缀亲和源",
        topCacheSrc ? fmtNum(topCacheSrc.cacheHitPct1h, 1, "%") : "--",
        topCacheSrc ? topCacheSrc.displayName || topCacheSrc.sourceId : "等待采样",
      );
      addSumTile(
        "最大平均请求体",
        heaviestSrc && heaviestSrc.avgReqBytes > 0 ? fmtCompactBytes(heaviestSrc.avgReqBytes) : "--",
        heaviestSrc && heaviestSrc.avgReqBytes > 0 ? `${heaviestSrc.displayName || heaviestSrc.sourceId} (上下文体积)` : "标准短上下文",
      );
      srcCard.appendChild(sumStrip);
    }

    const tableWrap = el("div", "obs-table-wrap llm-src-table-wrap");
    const table = el("table", "obs-table llm-source-table");
    const thead = document.createElement("thead");
    const htr = document.createElement("tr");
    const cols = [
      { label: "来源节点 / 角色", num: false },
      { label: "车道", num: false },
      { label: "并发", num: true },
      { label: "请求量 (5m / 1h)", num: true },
      { label: "延迟 (p50 / p95)", num: true },
      { label: "近1h状态与亲和", num: false },
    ];
    for (const col of cols) {
      const th = el("th", col.num ? "obs-num" : "", col.label);
      th.scope = "col";
      htr.appendChild(th);
    }
    thead.appendChild(htr);
    sourceTableBodyEl = document.createElement("tbody");
    table.append(thead, sourceTableBodyEl);
    tableWrap.appendChild(table);
    srcCard.appendChild(tableWrap);
    populateSourceTableRows(sources);

    const tot2xx = sources.reduce((acc, s) => acc + (s.status2xx1h || 0), 0);
    const tot499 = sources.reduce((acc, s) => acc + (s.status499_1h || 0), 0);
    const tot429 = sources.reduce((acc, s) => acc + (s.status429_1h || 0), 0);
    const tot5xx = sources.reduce((acc, s) => acc + (s.status5xx1h || 0), 0);
    const srcFoot = el("div", "llm-src-foot-bar");
    srcFoot.append(
      el("span", "llm-src-foot-bar__lbl", "近 1h 全源响应汇总"),
      el(
        "span",
        "llm-src-foot-bar__vals",
        `2xx 成功 ${fmtInt(tot2xx)} · 499 客户端断连 ${tot499} · 429 排队限流 ${tot429} · 5xx 异常 ${tot5xx}`,
      ),
    );
    srcCard.appendChild(srcFoot);

    wrap.appendChild(srcCard);

    // Right: Cross-Ocean WSS Tunnel & OPL Gateway Linkage
    if (gw) {
      const gwCard = el("section", "obs-card llm-panel-card llm-admin-flex-card");
      const gwHead = el("div", "obs-section__head");
      const gwHealthy = gw.up !== false && gw.wstunnelUp !== false && (gw.errorAccounts || 0) === 0;
      gwHead.append(
        el("h2", "obs-section__title", "跨洋隧道与公网网关联动"),
        el(
          "span",
          gwHealthy ? "obs-badge obs-badge--ok" : "obs-badge obs-badge--warn",
          gwHealthy ? "WSS 隧道与账号池正常" : "存在降级或告警",
        ),
      );
      gwCard.appendChild(gwHead);

      if (Array.isArray(gw.hops) && gw.hops.length > 0) {
        const hopChain = el("div", "llm-hop-chain");
        gw.hops.forEach((hop, idx) => {
          const hNode = el("div", `llm-hop-node${hop.up === false ? " is-down" : ""}`);
          const hTop = el("div", "llm-hop-node__top");
          hTop.append(
            el("span", `compute-slot-led ${hop.up === false ? "is-warn" : "is-up"}`),
            el("strong", "llm-hop-node__title", hop.label),
          );
          const hSub = el(
            "div",
            "llm-hop-node__sub",
            [
              hop.subLabel,
              Number.isFinite(hop.latencyMs) ? `${fmtNum(hop.latencyMs, 1, " ms")}` : "",
            ]
              .filter(Boolean)
              .join(" · ") || (hop.up === false ? "连接异常" : "在线"),
          );
          hNode.append(hTop, hSub);
          hopChain.appendChild(hNode);
          if (idx < gw.hops.length - 1) {
            hopChain.appendChild(el("span", "llm-hop-arrow", "⇄"));
          }
        });
        gwCard.appendChild(hopChain);
      }

      const ss = gw.streamSpeed || null;
      const locSpd = ss?.localDeepseek || null;
      const cldSpd = ss?.cloudModels || null;
      if ((locSpd && locSpd.samples > 0) || (cldSpd && cldSpd.samples > 0)) {
        const cmp = el("div", "llm-gw-speed-compare");
        cmp.setAttribute("aria-label", "外部网关单流体验对比");
        const cmpHead = el("div", "llm-gw-speed-compare__head");
        cmpHead.append(
          el("span", "llm-gw-speed-compare__title", "外部网关单流体验对比"),
          el("span", "obs-card__meta", "本地计纯解码 · 云端含思考等待用有效速率"),
        );
        const cmpGrid = el("div", "llm-gw-speed-compare__grid");

        if (locSpd && locSpd.samples > 0) {
          const box = el("div", "llm-gw-speed-box");
          const top = el("div", "llm-gw-speed-box__top");
          top.append(
            el("span", "llm-gw-speed-box__name", "网关 → 本地推理引擎"),
            el("span", "obs-badge", `近 ${locSpd.window || "24h"}`),
          );
          const primaryVal = locSpd.decodeTpsP50 ?? locSpd.effectiveTpsP50;
          const lvl = classifyStreamSpeedLevel(primaryVal);
          const main = el("div", "llm-gw-speed-box__main");
          main.appendChild(
            el(
              "strong",
              `llm-gw-speed-box__val${lvl ? ` is-${lvl}` : ""}`,
              Number.isFinite(primaryVal) ? `纯解码 ${fmtTpsClamp(primaryVal)}` : "--",
            ),
          );
          if (Number.isFinite(locSpd.decodeTpsP10)) {
            const p10Lvl = classifyStreamSpeedLevel(locSpd.decodeTpsP10);
            const p10Txt = locSpd.decodeTpsP10 >= 499.95 ? "P10 ≥500" : `P10 ${fmtNum(locSpd.decodeTpsP10, 1)}`;
            main.appendChild(
              el("span", `obs-badge${p10Lvl === "warn" || p10Lvl === "danger" ? ` obs-badge--${p10Lvl}` : ""}`, p10Txt),
            );
          }
          const subParts = [];
          if (Number.isFinite(locSpd.effectiveTpsP50)) subParts.push(`含首字 ${fmtNum(locSpd.effectiveTpsP50, 1)} tok/s`);
          if (Number.isFinite(locSpd.ttftP50Ms)) subParts.push(`首字 ${fmtTtftCompact(locSpd.ttftP50Ms)}`);
          subParts.push(`${fmtInt(locSpd.samples)} 笔流式`);
          box.append(top, main, el("span", "llm-gw-speed-box__sub", subParts.join(" · ")));
          cmpGrid.appendChild(box);
        }

        if (cldSpd && cldSpd.samples > 0) {
          const box = el("div", "llm-gw-speed-box");
          const top = el("div", "llm-gw-speed-box__top");
          top.append(
            el("span", "llm-gw-speed-box__name", "网关 → 外部云端模型"),
            el("span", "obs-badge", `近 ${cldSpd.window || "24h"}`),
          );
          const primaryVal = cldSpd.effectiveTpsP50;
          const lvl = classifyStreamSpeedLevel(primaryVal);
          const main = el("div", "llm-gw-speed-box__main");
          main.appendChild(
            el(
              "strong",
              `llm-gw-speed-box__val${lvl ? ` is-${lvl}` : ""}`,
              Number.isFinite(primaryVal) ? `有效 ${fmtTpsClamp(primaryVal)}` : "--",
            ),
          );
          if (Number.isFinite(cldSpd.effectiveTpsP10)) {
            const p10Lvl = classifyStreamSpeedLevel(cldSpd.effectiveTpsP10);
            main.appendChild(
              el("span", `obs-badge${p10Lvl === "warn" || p10Lvl === "danger" ? ` obs-badge--${p10Lvl}` : ""}`, `P10 ${fmtNum(cldSpd.effectiveTpsP10, 1)}`),
            );
          }
          const subParts = [];
          if (Number.isFinite(cldSpd.ttftP50Ms)) subParts.push(`首字等待 ${fmtTtftCompact(cldSpd.ttftP50Ms)}`);
          subParts.push("含思考等待");
          subParts.push(`${fmtInt(cldSpd.samples)} 笔流式`);
          box.append(top, main, el("span", "llm-gw-speed-box__sub", subParts.join(" · ")));
          cmpGrid.appendChild(box);
        }

        cmp.append(cmpHead, cmpGrid);
        gwCard.appendChild(cmp);
      }

      const gwGrid = el("div", "llm-gw-metrics-grid");
      const addTile = (label, valueText, subText = "", level = "") => {
        const t = el("div", "llm-gw-tile");
        t.append(
          el("span", "llm-gw-tile__k", label),
          el("strong", `llm-gw-tile__v${level ? ` is-${level}` : ""}`, valueText),
        );
        if (subText) t.appendChild(el("span", "llm-gw-tile__sub", subText));
        gwGrid.appendChild(t);
      };

      const hitPct = gw.deepseekLocalHitPct1h;
      const hitLevel = Number.isFinite(hitPct) && hitPct < 95 ? "warn" : "";
      addTile(
        "1h 本地直连命中",
        Number.isFinite(hitPct) ? fmtNum(hitPct, 1, "%") : "--",
        Number.isFinite(gw.deepseekFallbackPct1h) ? `外部兜底 ${fmtNum(gw.deepseekFallbackPct1h, 1, "%")}` : "优先回源本地专机",
        hitLevel,
      );

      const proLow = gw.openaiProActive < (gw.openaiProTarget || 2);
      addTile(
        "Pro 双活账号池",
        `${gw.openaiProActive || 0} / ${gw.openaiProTarget || 2}`,
        gw.errorAccounts > 0 ? `异常账号 ${gw.errorAccounts} 个` : "零异常账号",
        gw.errorAccounts > 0 ? "danger" : proLow ? "warn" : "",
      );

      const q7d = gw.openaiProMax7dUsedPct;
      const qLevel = Number.isFinite(q7d) ? (q7d >= 90 ? "danger" : q7d >= 80 ? "warn" : "") : "";
      addTile(
        "最高 7d 配额水位",
        Number.isFinite(q7d) ? fmtNum(q7d, 1, "%") : "--",
        "滚动 7 天峰值占用",
        qLevel,
      );

      addTile(
        "反向 WSS 延迟",
        Number.isFinite(gw.wstunnelLatencyMs) ? fmtNum(gw.wstunnelLatencyMs, 1, " ms") : gw.wstunnelUp ? "在线" : "离线",
        Number.isFinite(gw.httpsLatencyMs) ? `公网探针 ${fmtNum(gw.httpsLatencyMs, 0, " ms")}` : "边缘出站长连接",
        gw.wstunnelUp === false ? "danger" : "",
      );

      const hasFbMetric = Number.isFinite(gw.fallbackCostUsd1h) || Number.isFinite(gw.deepseekFallbackCostUsd1h);
      const totalFbUsd1h = (gw.fallbackCostUsd1h || 0) + (gw.deepseekFallbackCostUsd1h || 0);
      addTile(
        "1h 第三方兜底开销",
        hasFbMetric ? fmtUsd2(totalFbUsd1h) : "$0.00",
        "满载或回源超时触发",
        totalFbUsd1h >= 2.0 ? "warn" : "",
      );

      addTile(
        "1h 会话粘滞逃逸",
        `${gw.stickyEscapes1h || 0} 次`,
        "跨账号会话漂移计数",
        (gw.stickyEscapes1h || 0) >= 5 ? "warn" : "",
      );

      gwCard.appendChild(gwGrid);
      wrap.appendChild(gwCard);
    }

    return wrap;
  }

  function syncUserFilterControls() {
    if (userChannelSegEl) {
      for (const btn of userChannelSegEl.querySelectorAll(".obs-seg__btn")) {
        btn.classList.toggle("is-active", btn.dataset.filterId === userFilter);
      }
    }
    if (userResetBtnEl) {
      userResetBtnEl.hidden = userFilter === "all" && !userQuery.trim();
    }
  }

  function renderActiveUsersBar(snap) {
    const users = Array.isArray(snap.users) ? snap.users : [];
    if (users.length === 0) return null;
    const liveUsers = users.filter((u) => u.isLive);

    const bar = el("section", "llm-presence-bar");
    bar.setAttribute("aria-label", "此刻活跃调用用户");

    const head = el("div", "llm-presence-bar__head");
    const labelGrp = el("div", "llm-presence-bar__title-grp");
    labelGrp.append(
      el("span", "llm-presence-bar__title", "此刻在用"),
      el(
        "span",
        liveUsers.length > 0 ? "obs-badge obs-badge--ok" : "obs-badge",
        liveUsers.length > 0 ? `${liveUsers.length} 人实时活跃` : "当前空闲",
      ),
    );
    const jumpBtn = el("button", "opl-wb-btn llm-presence-jump", `查看全部 ${users.length} 位用户 ↓`);
    jumpBtn.type = "button";
    jumpBtn.addEventListener("click", () => {
      if (usersSectionEl) {
        usersSectionEl.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
    head.append(labelGrp, jumpBtn);
    bar.appendChild(head);

    if (liveUsers.length > 0) {
      const strip = el("div", "llm-presence-strip");
      for (const u of liveUsers.slice(0, 12)) {
        const chip = el("button", `llm-presence-chip${u.isExternal ? " is-external" : ""}`);
        chip.type = "button";
        chip.title = "点击在下方用户画像表中定位并筛选该用户";

        const dot = el("span", `llm-presence-dot${u.channel === "internal" ? " is-internal" : u.channel === "both" ? " is-both" : ""}`);
        const nameTxt = el("strong", "llm-presence-chip__name", u.displayName || u.userId);
        const acc = u.account && u.account !== u.displayName ? el("span", "llm-presence-chip__acc", `@${u.account}`) : null;
        const chTag = el("span", "llm-presence-chip__ch", USER_CHANNEL_LABELS[u.channel] || u.channel);

        let metricStr = "";
        const nd = Array.isArray(u.internalNodes) && u.internalNodes.length > 0 ? ` (${u.internalNodes[0]})` : "";
        if ((u.liveConnections || 0) > 0 && (u.gatewayReqs5m || 0) > 0) {
          metricStr = `${u.liveConnections} 并发${nd} · 网关5m ${u.gatewayReqs5m} 笔`;
        } else if ((u.liveConnections || 0) > 0) {
          metricStr = `${u.liveConnections} 并发${nd}`;
        } else if ((u.gatewayReqs5m || 0) > 0) {
          const md = Array.isArray(u.models) && u.models.length > 0 ? ` · ${u.models[0]}` : "";
          metricStr = `网关5m ${u.gatewayReqs5m} 笔${md}`;
        }
        const metaTxt = el("span", "llm-presence-chip__meta", metricStr);

        chip.append(dot, nameTxt);
        if (acc) chip.appendChild(acc);
        chip.append(chTag);
        if (metricStr) chip.appendChild(metaTxt);

        chip.addEventListener("click", () => {
          userFilter = "all";
          userQuery = u.account || u.displayName || u.userId || "";
          if (userSearchInputEl) userSearchInputEl.value = userQuery;
          syncUserFilterControls();
          populateUserTableRows(snap.users || []);
          if (usersSectionEl) {
            usersSectionEl.scrollIntoView({ behavior: "smooth", block: "start" });
          }
        });
        strip.appendChild(chip);
      }
      if (liveUsers.length > 12) {
        strip.appendChild(el("span", "obs-badge", `+${liveUsers.length - 12} 位在线`));
      }
      bar.appendChild(strip);
    }
    return bar;
  }

  function getSortedFilteredUsers(rawUsers = []) {
    const q = userQuery.trim().toLowerCase();
    const filtered = rawUsers.filter((u) => {
      if (userFilter === "live" && !u.isLive) return false;
      if (userFilter === "internal" && u.channel === "gateway") return false;
      if (userFilter === "gateway" && u.channel === "internal") return false;
      if (!q) return true;
      const hay = [
        u.displayName,
        u.account,
        u.userId,
        u.roleTag,
        ...(u.internalNodes || []),
        ...(u.internalJobs || []),
        ...(u.models || []),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });

    filtered.sort((a, b) => {
      if (userSort === "reqs1h") {
        return (
          (b.gatewayReqs1h || 0) +
            (b.internalReqs1hEst || 0) -
            ((a.gatewayReqs1h || 0) + (a.internalReqs1hEst || 0)) ||
          (b.liveConnections || 0) - (a.liveConnections || 0)
        );
      }
      if (userSort === "reqs24h") {
        return (b.gatewayReqs24h || 0) - (a.gatewayReqs24h || 0) || (b.internalActiveMins24h || 0) - (a.internalActiveMins24h || 0);
      }
      if (userSort === "tokens24h") {
        return (b.gatewayTokens24h || 0) - (a.gatewayTokens24h || 0) || (b.liveConnections || 0) - (a.liveConnections || 0);
      }
      if (userSort === "cost24h") {
        return (b.gatewayCostUsd24h || 0) - (a.gatewayCostUsd24h || 0) || (b.gatewayTokens24h || 0) - (a.gatewayTokens24h || 0);
      }
      if (userSort === "speedAsc") {
        const va = Number.isFinite(a.effectiveTpsP50) && a.effectiveTpsP50 > 0 ? a.effectiveTpsP50 : Infinity;
        const vb = Number.isFinite(b.effectiveTpsP50) && b.effectiveTpsP50 > 0 ? b.effectiveTpsP50 : Infinity;
        if (va !== vb) return va - vb;
        return (b.gatewayReqs24h || 0) - (a.gatewayReqs24h || 0);
      }
      return (
        Number(Boolean(b.isLive)) - Number(Boolean(a.isLive)) ||
        (b.liveConnections || 0) - (a.liveConnections || 0) ||
        (b.gatewayReqs5m || 0) - (a.gatewayReqs5m || 0) ||
        (b.gatewayReqs1h || 0) + (b.internalReqs1hEst || 0) - ((a.gatewayReqs1h || 0) + (a.internalReqs1hEst || 0)) ||
        (b.gatewayTokens24h || 0) - (a.gatewayTokens24h || 0)
      );
    });
    return filtered;
  }

  function populateUserTableRows(rawUsers = []) {
    if (!userTableBodyEl) return;
    userTableBodyEl.textContent = "";
    const showCostCol = Boolean(statusPayload?.snapshot && !statusPayload.snapshot.adminRedacted);
    const totalCols = showCostCol ? 7 : 6;
    const rows = getSortedFilteredUsers(rawUsers);
    syncUserFilterControls();

    if (userCountMetaEl) {
      const liveCnt = rawUsers.filter((u) => u.isLive).length;
      userCountMetaEl.textContent =
        rows.length === rawUsers.length
          ? `共 ${rawUsers.length} 位用户 · ${liveCnt} 人实时活跃`
          : `筛选 ${rows.length} / ${rawUsers.length} 位用户 · ${liveCnt} 人实时活跃`;
    }
    if (rows.length === 0) {
      const tr = document.createElement("tr");
      const td = el("td", "llm-table-empty", rawUsers.length === 0 ? "近 24 小时暂无用户调用记录" : "无匹配当前筛选条件的用户");
      td.colSpan = totalCols;
      tr.appendChild(td);
      userTableBodyEl.appendChild(tr);
      return;
    }

    const maxTokens24h = Math.max(1, ...rawUsers.map((u) => Number(u.gatewayTokens24h) || 0));
    const engTps = statusPayload?.snapshot?.throughput?.perStreamDecodeTokPerSec;

    for (const u of rows) {
      const tr = document.createElement("tr");
      if (u.isLive) tr.classList.add("is-live-row");

      // Col 1: Strict 2-line non-wrapping Identity Header (Name + uniform slim role tag over @account)
      const th = document.createElement("th");
      th.scope = "row";
      const userCell = el("div", "llm-user-cell");
      const topLine = el("div", "llm-user-cell__top");
      topLine.appendChild(el("span", `llm-presence-dot${u.isLive ? " is-active" : " is-idle"}`));
      const nameNode = el("strong", "llm-user-cell__name", u.displayName || u.userId);
      nameNode.title = u.displayName || u.userId;
      topLine.appendChild(nameNode);
      if (u.roleTag) {
        topLine.appendChild(
          el("span", `llm-role-tag ${classifyUserRoleTone(u.roleTag, u.isExternal)}`, u.roleTag),
        );
      }
      userCell.appendChild(topLine);
      const handleStr = u.account ? `@${u.account}` : u.userId;
      userCell.appendChild(el("div", "llm-user-cell__handle", handleStr));
      th.appendChild(userCell);

      // Col 2: Access Channel Badge
      const tdCh = document.createElement("td");
      tdCh.dataset.colLabel = "访问通道";
      tdCh.className = "llm-col-channel";
      const chBadgeCls =
        u.channel === "both"
          ? "obs-badge obs-badge--accent"
          : u.channel === "internal"
            ? "obs-badge obs-badge--ok"
            : "obs-badge";
      tdCh.appendChild(el("span", chBadgeCls, USER_CHANNEL_LABELS[u.channel] || u.channel));

      // Col 3: 2-Layer Cognitive Workload Cell (Layer 1: Live state or muted "X前活跃"; Layer 2: Job + Models)
      const tdTask = document.createElement("td");
      tdTask.dataset.colLabel = "实时状态与工作负载";
      const wlCell = el("div", "llm-workload-cell");

      const stateLine = el("div", "llm-workload-cell__state");
      let hasLiveBadge = false;
      if ((u.liveConnections || 0) > 0) {
        const nodes = u.internalNodes || [];
        const ndTxt = nodes.length > 0 ? ` · ${nodes.slice(0, 2).join(", ")}${nodes.length > 2 ? ` +${nodes.length - 2}` : ""}` : "";
        const liveIntBadge = el("span", "obs-badge obs-badge--ok", `内网 ${u.liveConnections} 并发${ndTxt}`);
        if (nodes.length > 0) liveIntBadge.title = `活跃计算节点：${nodes.join(", ")}`;
        stateLine.appendChild(liveIntBadge);
        hasLiveBadge = true;
      }
      if ((u.gatewayReqs5m || 0) > 0) {
        stateLine.appendChild(el("span", "obs-badge obs-badge--accent", `网关近5m ${u.gatewayReqs5m} 笔`));
        hasLiveBadge = true;
      }
      if (!hasLiveBadge) {
        const dur = u.lastActiveAt ? formatDurationSince(u.lastActiveAt) : "";
        const idleTxt = dur ? `${dur}前活跃` : "近 24h 内活跃";
        stateLine.appendChild(el("span", "llm-idle-ago", idleTxt));
      }
      wlCell.appendChild(stateLine);

      const tagsLine = el("div", "llm-workload-cell__tags");
      const jobs = Array.isArray(u.internalJobs) ? u.internalJobs : [];
      const models = Array.isArray(u.models) ? u.models : [];
      const intNodes = Array.isArray(u.internalNodes) ? u.internalNodes : [];

      for (const j of jobs.slice(0, 2)) {
        const jChip = el("span", "llm-work-tag is-job");
        jChip.title = `计算作业：${j}`;
        jChip.append(el("span", "llm-work-tag__k", "作业"), el("span", "llm-work-tag__v", j));
        tagsLine.appendChild(jChip);
      }
      if (jobs.length > 2) {
        const moreJobs = el("span", "llm-work-tag is-more", `+${jobs.length - 2} 作业`);
        moreJobs.title = jobs.join(", ");
        tagsLine.appendChild(moreJobs);
      }

      if (jobs.length === 0 && (u.liveConnections || 0) === 0 && intNodes.length > 0) {
        for (const nd of intNodes.slice(0, 2)) {
          const nChip = el("span", "llm-work-tag is-node");
          nChip.append(el("span", "llm-work-tag__k", "节点"), el("span", "llm-work-tag__v", nd));
          tagsLine.appendChild(nChip);
        }
      }

      for (const m of models.slice(0, 3)) {
        const mChip = el("span", "llm-work-tag is-model", m);
        mChip.title = `调用模型：${m}`;
        tagsLine.appendChild(mChip);
      }
      if (models.length > 3) {
        const moreModels = el("span", "llm-work-tag is-more", `+${models.length - 3}`);
        moreModels.title = `全部近期模型：${models.join(", ")}`;
        tagsLine.appendChild(moreModels);
      }

      if (tagsLine.childElementCount > 0) {
        wlCell.appendChild(tagsLine);
      }
      tdTask.appendChild(wlCell);

      // Col 4: Non-wrapping Cognitive Single-Stream Experience (Speed + Source/TTFT explanation)
      const tdSpd = document.createElement("td");
      tdSpd.dataset.colLabel = "单流体验";
      tdSpd.className = "llm-col-end";
      const spdCell = el("div", "llm-speed-cell");
      const isPureLocalGw =
        Number.isFinite(u.localDecodeTpsP50) &&
        u.localDecodeTpsP50 > 0 &&
        (u.gatewayReqs24h || 0) > 0 &&
        (u.gatewayLocalReqs24h || 0) >= (u.gatewayReqs24h || 0);

      if (isPureLocalGw) {
        const lvl = classifyStreamSpeedLevel(u.localDecodeTpsP50);
        const mainSpd = el("span", `llm-speed-val${lvl ? ` is-${lvl}` : ""}`, fmtTpsClamp(u.localDecodeTpsP50));
        mainSpd.title = `本地引擎纯解码中位数 · 近 ${u.streamSpeedWindow || "24h"} (${u.streamSamples || 0} 笔流式)`;
        spdCell.appendChild(mainSpd);
        const subTxt = Number.isFinite(u.ttftP50Ms)
          ? `本地纯解码 · 首字 ${fmtTtftCompact(u.ttftP50Ms)}`
          : `本地纯解码 · 近 ${u.streamSpeedWindow || "24h"}`;
        spdCell.appendChild(el("span", "llm-metric-stack__sub", subTxt));
      } else if (Number.isFinite(u.effectiveTpsP50) && u.effectiveTpsP50 > 0) {
        const lvl = classifyStreamSpeedLevel(u.effectiveTpsP50);
        const mainSpd = el("span", `llm-speed-val${lvl ? ` is-${lvl}` : ""}`, fmtTpsClamp(u.effectiveTpsP50));
        const locRatio =
          u.streamSpeedWindow === "1h" && (u.gatewayReqs1h || 0) > 0
            ? Math.round(((u.gatewayLocalReqs1h || 0) / u.gatewayReqs1h) * 100)
            : (u.gatewayReqs24h || 0) > 0
              ? Math.round(((u.gatewayLocalReqs24h || 0) / u.gatewayReqs24h) * 100)
              : 0;
        const tipParts = [`有效吞吐 P50 (${u.streamSamples || 0} 笔流式 · 近 ${u.streamSpeedWindow || "24h"})`];
        if (Number.isFinite(u.localDecodeTpsP50) && u.localDecodeTpsP50 > 0) {
          tipParts.push(`其中本地回源纯解码 ${fmtTpsClamp(u.localDecodeTpsP50)}`);
        }
        mainSpd.title = tipParts.join(" · ");
        spdCell.appendChild(mainSpd);

        let srcLabel = "云端含思考";
        if (locRatio >= 100) {
          srcLabel = "本地回源";
        } else if (locRatio > 0) {
          srcLabel = `含本地 ${locRatio}%`;
        }
        const ttftPart = Number.isFinite(u.ttftP50Ms) ? ` · 首字 ${fmtTtftCompact(u.ttftP50Ms)}` : "";
        spdCell.appendChild(el("span", "llm-metric-stack__sub", `${srcLabel}${ttftPart}`));
      } else if (u.channel === "internal" && Number.isFinite(engTps) && engTps > 0) {
        spdCell.appendChild(el("span", "llm-speed-val", `~${fmtTpsClamp(engTps)}`));
        spdCell.appendChild(el("span", "llm-metric-stack__sub", "内网共享引擎"));
      } else {
        spdCell.appendChild(el("span", "llm-metric-stack__empty", "--"));
      }
      tdSpd.appendChild(spdCell);

      // Col 5: Structured 2-Line Tabular 1h Requests
      const td1h = document.createElement("td");
      td1h.dataset.colLabel = "近 1h 请求";
      td1h.className = "llm-col-end";
      const stack1h = el("div", "llm-metric-stack");
      const gw1h = u.gatewayReqs1h || 0;
      const gwLoc1h = u.gatewayLocalReqs1h || 0;
      const int1h = u.internalReqs1hEst || 0;
      const tot1h = gw1h + int1h;

      if (tot1h > 0) {
        const prefix = int1h > 0 ? "~" : "";
        stack1h.appendChild(el("strong", "llm-metric-stack__main", `${prefix}${fmtInt(tot1h)} 笔`));
        let sub1h = "";
        if (int1h > 0 && gw1h > 0) {
          sub1h = `内网 ~${fmtInt(int1h)} · 网关 ${fmtInt(gw1h)}`;
        } else if (gw1h > 0) {
          if (gwLoc1h >= gw1h) {
            sub1h = "全部本地回源";
          } else if (gwLoc1h > 0) {
            sub1h = `本地 ${fmtInt(gwLoc1h)} · 云端 ${fmtInt(gw1h - gwLoc1h)}`;
          } else {
            sub1h = "云端模型直调";
          }
        } else {
          sub1h = "内网节点直连";
        }
        stack1h.appendChild(el("span", "llm-metric-stack__sub", sub1h));
      } else if ((u.internalActiveMins1h || 0) > 0) {
        stack1h.appendChild(el("strong", "llm-metric-stack__main", "内网在线"));
        stack1h.appendChild(el("span", "llm-metric-stack__sub", `活跃 ${fmtActiveDurationMins(u.internalActiveMins1h)}`));
      } else {
        stack1h.appendChild(el("span", "llm-metric-stack__empty", "--"));
      }
      td1h.appendChild(stack1h);

      // Col 6: Structured 2-Line 24h Volume + Relative Progress Bar
      const td24h = document.createElement("td");
      td24h.dataset.colLabel = "近 24h 用量";
      td24h.className = "llm-col-end";
      const u24Wrap = el("div", "llm-usage-24h");
      const tok24 = u.gatewayTokens24h || 0;
      const gw24 = u.gatewayReqs24h || 0;
      const gwLoc24 = u.gatewayLocalReqs24h || 0;
      const intMins24 = u.internalActiveMins24h || 0;

      if (tok24 > 0) {
        u24Wrap.appendChild(el("strong", "llm-metric-stack__main", fmtCompactTokens(tok24)));
        const barTrack = el("div", "llm-mini-bar");
        const barFill = el("div", "llm-mini-bar__fill");
        const ratioPct = Math.max(3, Math.min(100, (tok24 / maxTokens24h) * 100));
        barFill.style.inlineSize = `${ratioPct.toFixed(1)}%`;
        barTrack.appendChild(barFill);
        u24Wrap.appendChild(barTrack);

        const subParts24 = [];
        if (gw24 > 0) subParts24.push(`网关 ${fmtInt(gw24)} 笔`);
        if (intMins24 > 0) {
          subParts24.push(`内网 ${fmtActiveDurationMins(intMins24)}`);
        } else if (gw24 > 0 && gwLoc24 > 0) {
          subParts24.push(`本地 ${Math.round((gwLoc24 / gw24) * 100)}%`);
        }
        if (subParts24.length > 0) {
          u24Wrap.appendChild(el("span", "llm-metric-stack__sub", subParts24.join(" · ")));
        }
      } else if (intMins24 > 0 || gw24 > 0) {
        const headline24 = intMins24 > 0 ? `内网 ${fmtActiveDurationMins(intMins24)}` : `网关 ${fmtInt(gw24)} 笔`;
        u24Wrap.appendChild(el("strong", "llm-metric-stack__main", headline24));
        u24Wrap.appendChild(
          el("span", "llm-metric-stack__sub", intMins24 > 0 && gw24 === 0 ? "内网直连免计费" : "网关调用"),
        );
      } else {
        u24Wrap.appendChild(el("span", "llm-metric-stack__empty", "--"));
      }
      td24h.appendChild(u24Wrap);

      tr.append(th, tdCh, tdTask, tdSpd, td1h, td24h);

      // Col 7 (Admin-only): Dedicated 2-Decimal Tabular Cloud Cost Column
      if (showCostCol) {
        const tdCost = document.createElement("td");
        tdCost.dataset.colLabel = "24h 云端费用";
        tdCost.className = "llm-col-end";
        const costStack = el("div", "llm-cost-cell");
        const usd = Number(u.gatewayCostUsd24h) || 0;
        if (usd > 0) {
          const costTone = usd >= 100 ? " is-high" : usd >= 15 ? " is-mid" : "";
          costStack.appendChild(el("strong", `llm-cost-val${costTone}`, fmtUsd2(usd)));
          const locFreePct = gw24 > 0 && gwLoc24 > 0 ? Math.round((gwLoc24 / gw24) * 100) : 0;
          costStack.appendChild(
            el(
              "span",
              "llm-metric-stack__sub",
              locFreePct > 0 ? `本地 ${locFreePct}% 免计费` : "第三方云端",
            ),
          );
        } else {
          costStack.appendChild(el("strong", "llm-cost-val is-zero", "$0.00"));
          costStack.appendChild(el("span", "llm-metric-stack__sub", "本地零成本"));
        }
        tdCost.appendChild(costStack);
        tr.appendChild(tdCost);
      }

      userTableBodyEl.appendChild(tr);
    }
  }

  function renderUsersUsageCard(snap) {
    const rawUsers = Array.isArray(snap.users) ? snap.users : [];
    if (rawUsers.length === 0) return null;
    const isAdminView = !snap.adminRedacted;
    if (!isAdminView && userSort === "cost24h") {
      userSort = "live";
    }

    const card = el("section", "obs-card llm-panel-card llm-users-card");
    const head = el("div", "obs-filter-row");
    const titleGrp = el("div", "llm-inline-badges");
    titleGrp.append(
      el("h2", "obs-section__title", "内外网活跃与近期用户画像"),
      el(
        "span",
        isAdminView ? "obs-badge obs-badge--accent" : "obs-badge",
        isAdminView ? "管理员视图 · 含外网全量与费用" : "全员可见 · 课题组成员",
      ),
    );
    userCountMetaEl = el("span", "obs-card__meta", "");
    titleGrp.appendChild(userCountMetaEl);

    const controls = el("div", "llm-table-controls");
    const seg = el("div", "obs-seg");
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", "按访问通道筛选用户");
    userChannelSegEl = seg;
    for (const f of USER_CHANNEL_FILTERS) {
      const btn = el("button", `obs-seg__btn${f.id === userFilter ? " is-active" : ""}`, f.label);
      btn.type = "button";
      btn.dataset.filterId = f.id;
      btn.addEventListener("click", () => {
        userFilter = f.id;
        syncUserFilterControls();
        populateUserTableRows(rawUsers);
      });
      seg.appendChild(btn);
    }

    userSearchInputEl = el("input", "obs-input llm-search-input llm-user-search-input");
    userSearchInputEl.type = "search";
    userSearchInputEl.placeholder = "搜索姓名、账号、节点或模型…";
    userSearchInputEl.value = userQuery;
    userSearchInputEl.setAttribute("aria-label", "筛选活跃用户");
    userSearchInputEl.addEventListener("input", () => {
      userQuery = userSearchInputEl.value;
      syncUserFilterControls();
      populateUserTableRows(rawUsers);
    });

    const sortSel = el("select", "obs-select llm-user-sort-select");
    sortSel.setAttribute("aria-label", "用户列表排序方式");
    for (const sm of USER_SORT_MODES) {
      if (sm.adminOnly && !isAdminView) continue;
      const opt = document.createElement("option");
      opt.value = sm.id;
      opt.textContent = `按${sm.label}`;
      if (sm.id === userSort) opt.selected = true;
      sortSel.appendChild(opt);
    }
    sortSel.addEventListener("change", () => {
      userSort = sortSel.value;
      populateUserTableRows(rawUsers);
    });

    userResetBtnEl = el("button", "opl-wb-btn llm-filter-reset-btn", "重置 ×");
    userResetBtnEl.type = "button";
    userResetBtnEl.hidden = userFilter === "all" && !userQuery.trim();
    userResetBtnEl.addEventListener("click", () => {
      userFilter = "all";
      userQuery = "";
      if (userSearchInputEl) userSearchInputEl.value = "";
      syncUserFilterControls();
      populateUserTableRows(rawUsers);
    });

    controls.append(seg, userSearchInputEl, sortSel, userResetBtnEl);
    head.append(titleGrp, controls);
    card.appendChild(head);

    // 4-Tile Macro User & Workload Cognitive Summary Strip
    const liveCnt = rawUsers.filter((u) => u.isLive).length;
    const extCnt = rawUsers.filter((u) => u.isExternal).length;
    const memberCnt = rawUsers.length - extCnt;
    const bothCnt = rawUsers.filter((u) => u.channel === "both").length;
    const intOnlyCnt = rawUsers.filter((u) => u.channel === "internal").length;
    const gwOnlyCnt = rawUsers.filter((u) => u.channel === "gateway").length;
    const totalLiveConns = rawUsers.reduce((acc, u) => acc + (u.liveConnections || 0), 0);
    const totalIntReqs1h = rawUsers.reduce((acc, u) => acc + (u.internalReqs1hEst || 0), 0);
    const totalIntMins24h = rawUsers.reduce((acc, u) => acc + (u.internalActiveMins24h || 0), 0);
    const liveNodeSet = new Set();
    for (const u of rawUsers) {
      if ((u.liveConnections || 0) > 0) {
        for (const n of u.internalNodes || []) liveNodeSet.add(n);
      }
    }
    const totalGwTokens24h = rawUsers.reduce((acc, u) => acc + (u.gatewayTokens24h || 0), 0);
    const totalGwReqs24h = rawUsers.reduce((acc, u) => acc + (u.gatewayReqs24h || 0), 0);
    const totalGwLocalReqs24h = rawUsers.reduce((acc, u) => acc + (u.gatewayLocalReqs24h || 0), 0);
    const totalCostUsd24h = rawUsers.reduce((acc, u) => acc + (Number(u.gatewayCostUsd24h) || 0), 0);
    const paidUsersCnt = rawUsers.filter((u) => (Number(u.gatewayCostUsd24h) || 0) > 0).length;

    const summaryStrip = el("div", "llm-user-summary-grid");
    const addSummaryTile = (k, v, sub, toneCls = "") => {
      const tile = el("div", "llm-src-sum-tile");
      tile.append(
        el("span", "llm-src-sum-tile__k", k),
        el("strong", `llm-src-sum-tile__v${toneCls ? ` ${toneCls}` : ""}`, v),
        el("span", "llm-src-sum-tile__sub", sub),
      );
      summaryStrip.appendChild(tile);
    };

    addSummaryTile(
      "实时在线 / 近 24h 用户",
      `${liveCnt} 在线 / ${rawUsers.length} 人`,
      isAdminView
        ? `组内成员 ${memberCnt} 人 · 外部网关 ${extCnt} 人`
        : `双通道 ${bothCnt} · 内网 ${intOnlyCnt} · 网关 ${gwOnlyCnt}`,
      liveCnt > 0 ? "is-ok" : "",
    );
    addSummaryTile(
      "此刻内网零成本并发",
      `${totalLiveConns} 路直连`,
      totalLiveConns > 0
        ? `活跃节点 ${Math.max(1, liveNodeSet.size)} 台 · 近1h ~${fmtInt(totalIntReqs1h)} 笔`
        : `近 24h 累计内网活跃 ${fmtActiveDurationMins(totalIntMins24h) || "0m"}`,
    );
    addSummaryTile(
      "近 24h 网关总吞吐",
      totalGwTokens24h > 0 ? fmtCompactTokens(totalGwTokens24h) : "0 tok",
      `网关 ${fmtInt(totalGwReqs24h)} 笔 · 本地回源 ${fmtInt(totalGwLocalReqs24h)} 笔`,
    );
    if (isAdminView) {
      addSummaryTile(
        "近 24h 外部云端账单",
        fmtUsd2(totalCostUsd24h),
        `本地回源免计费 · 云端计费 ${paidUsersCnt} 人`,
      );
    } else {
      const locPct24 = totalGwReqs24h > 0 ? (totalGwLocalReqs24h / totalGwReqs24h) * 100 : 100;
      addSummaryTile(
        "网关回源本地占比",
        fmtNum(locPct24, 1, "%"),
        "内网算力直连与本地回源均零费用",
        "is-ok",
      );
    }
    card.appendChild(summaryStrip);

    const wrap = el("div", "llm-user-table-wrap");
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", "内外网活跃与近期用户用量表");

    const table = el("table", "obs-table llm-user-table");
    const thead = document.createElement("thead");
    const hrow = document.createElement("tr");
    const headers = [
      ["用户", ""],
      ["访问通道", "llm-col-channel"],
      ["实时状态与工作负载", ""],
      ["单流体验", "llm-col-end"],
      ["近 1h 请求", "llm-col-end"],
      ["近 24h 用量", "llm-col-end"],
    ];
    if (isAdminView) {
      headers.push(["24h 云端费用", "llm-col-end"]);
    }
    for (const [label, cls] of headers) {
      const th = el("th", cls, label);
      th.scope = "col";
      hrow.appendChild(th);
    }
    thead.appendChild(hrow);
    userTableBodyEl = document.createElement("tbody");
    table.append(thead, userTableBodyEl);
    wrap.appendChild(table);
    card.appendChild(wrap);

    card.appendChild(
      el(
        "p",
        "llm-users-footnote",
        "口径说明：内网直连与网关回源本地专机均为零边际成本；「单流体验」按请求结构标注本地纯解码或外部云端含思考速率；近 1h 内网请求数为按节点并发时长占比折算的估计值。",
      ),
    );

    populateUserTableRows(rawUsers);
    return card;
  }

  function renderSnapshot(payload) {
    ensureScaffold();
    snapshotHostEl.textContent = "";
    diagSectionHostEl = null;
    usersSectionEl = null;
    userTableBodyEl = null;
    userCountMetaEl = null;
    userSearchInputEl = null;
    userChannelSegEl = null;
    userResetBtnEl = null;
    sourceTableBodyEl = null;
    sourceCountMetaEl = null;
    syncAgeSpanEl = null;

    if (!payload || !payload.available || !payload.snapshot) {
      const hero = el("div", "obs-toolbar llm-hero");
      const tg = el("div", "obs-toolbar__title-group");
      tg.append(
        el("h1", "obs-toolbar__title", uiCfg.title || viewMeta.title || "大模型推理服务"),
        el(
          "p",
          "obs-toolbar__sub",
          payload?.error ? `实时状态快照暂未就绪（${payload.error}），下方展示 Prometheus 实时指标曲线。` : "正在加载推理专机实时状态快照…",
        ),
      );
      hero.appendChild(tg);
      snapshotHostEl.appendChild(hero);
      return;
    }

    const snap = payload.snapshot;
    snapshotHostEl.appendChild(renderHero(payload, snap));
    snapshotHostEl.appendChild(renderKpiRail(snap));

    const presenceBar = renderActiveUsersBar(snap);
    if (presenceBar) snapshotHostEl.appendChild(presenceBar);

    const stageGrid = el("div", "llm-stage-grid");
    stageGrid.append(renderReplicasAndHardwareCard(snap), renderQosGovernorCard(snap));
    snapshotHostEl.appendChild(stageGrid);

    const guideSection = renderMemberCallingGuide(snap);
    if (guideSection) snapshotHostEl.appendChild(guideSection);

    const usersCard = renderUsersUsageCard(snap);
    if (usersCard) {
      usersSectionEl = usersCard;
      snapshotHostEl.appendChild(usersCard);
    }

    if (!snap.adminRedacted && snap.diagnostics) {
      diagSectionHostEl = el("div", "llm-diag-host");
      const diagEl = renderDiagnosticsCard(snap);
      if (diagEl) diagSectionHostEl.appendChild(diagEl);
      snapshotHostEl.appendChild(diagSectionHostEl);
    }

    const adminBottom = renderAdminAttributionAndGateway(snap);
    if (adminBottom) {
      snapshotHostEl.appendChild(adminBottom);
    }
  }

  function renderStatBody(panel) {
    const box = el("div", "obs-stat");
    if (panel.error) {
      box.appendChild(el("span", "obs-stat__sub", "指标查询失败"));
      return box;
    }
    const items = Array.isArray(panel.items) ? panel.items : [];
    if (items.length <= 1) {
      const level = resolveThresholdLevel(panel.value, panel.thresholds, panel.unit, panel.title);
      box.appendChild(
        el("div", `obs-stat__value${level ? ` is-${level}` : ""}`, formatMetricValue(panel.value, panel.unit)),
      );
      if (panel.subLabel && panel.subLabel !== "value") {
        box.appendChild(el("div", "obs-stat__sub", panel.subLabel));
      }
      return box;
    }
    const list = el("div", "obs-stat__list");
    for (const it of items) {
      const level = resolveThresholdLevel(it.value, panel.thresholds, panel.unit, panel.title);
      list.appendChild(
        el(
          "span",
          `obs-badge${level ? ` obs-badge--${level}` : ""}`,
          `${it.label}: ${formatMetricValue(it.value, panel.unit)}`,
        ),
      );
    }
    box.appendChild(list);
    return box;
  }

  function renderBarGaugeBody(panel) {
    const wrap = el("div", "obs-bars");
    if (panel.error) {
      wrap.appendChild(el("div", "obs-stat__sub", "指标查询失败"));
      return wrap;
    }
    const items = Array.isArray(panel.items) ? panel.items : [];
    if (items.length === 0) {
      wrap.appendChild(el("div", "obs-stat__sub", "暂无数据"));
      return wrap;
    }
    const unit = panel.unit || "none";
    const maxVal =
      unit === "percent"
        ? 100
        : unit === "percentunit"
          ? 1
          : Math.max(...items.map((x) => Math.max(0, Number(x.value) || 0)), 1);

    for (const it of items) {
      const row = el("div", "obs-bar-row");
      const lbl = el("span", "obs-bar-row__label", it.label || "--");
      lbl.title = it.label || "";
      const track = el("div", "obs-bar-row__track");
      const level = resolveThresholdLevel(it.value, panel.thresholds, unit, panel.title);
      const fill = el("div", `obs-bar-row__fill${level ? ` is-${level}` : ""}`);
      const numVal = Math.max(0, Number(it.value) || 0);
      fill.style.inlineSize = `${Math.max(2, Math.min(100, (numVal / maxVal) * 100)).toFixed(1)}%`;
      track.appendChild(fill);
      const val = el("span", "obs-bar-row__val", formatMetricValue(it.value, unit));
      row.append(lbl, track, val);
      wrap.appendChild(row);
    }
    return wrap;
  }

  function renderPanelCard(panel) {
    const card = el("article", `obs-card ${panelSpanClass(panel.span)}`);
    const head = el("div", "obs-card__head");
    head.appendChild(el("h3", "obs-card__title", panel.title || panel.id));
    if (panel.type === "timeseries" && panel.truncatedCount > 0) {
      head.appendChild(el("span", "obs-card__meta", `Top ${panel.series?.length || 0} / +${panel.truncatedCount}`));
    }
    card.appendChild(head);

    if (panel.type === "stat") {
      card.appendChild(renderStatBody(panel));
    } else if (panel.type === "bargauge") {
      card.appendChild(renderBarGaugeBody(panel));
    } else if (panel.type === "timeseries") {
      const body = document.createElement("div");
      if (panel.error) {
        body.appendChild(el("div", "obs-stat__sub", "时间序列查询失败"));
      } else {
        const chart = createTimeSeriesChart(body, { unit: panel.unit || "none" });
        chart.update(panel.series || [], panel.unit || "none");
        chartRefs.push(chart);
      }
      card.appendChild(body);
    }
    return card;
  }

  function renderDashboardSection() {
    ensureScaffold();
    destroyCharts();
    dashboardHostEl.textContent = "";

    const sections = Array.isArray(dashboardPayload?.sections) ? dashboardPayload.sections : [];
    const sectionDomRefs = [];

    const bar = el("div", "obs-toolbar llm-ts-toolbar");
    const tg = el("div", "obs-toolbar__title-group");
    tg.appendChild(el("h2", "obs-section__title", "历史趋势与时序监控曲线"));

    if (dashboardPayload) {
      const updText = (dashboardPayload.updated_at || "").replace("T", " ").slice(11, 19) || "--";
      const errSuffix = dashboardPayload.errorCount > 0 ? ` · ${dashboardPayload.errorCount} 个面板异常` : "";
      tg.appendChild(
        el(
          "p",
          "obs-toolbar__sub",
          `Prometheus 原生时序（支持拖拽框选放大、双击还原、点击图例单看） · 步长 ${dashboardPayload.step || 30}s · 更新 ${updText}${errSuffix}`,
        ),
      );
    } else if (dashboardError) {
      tg.appendChild(el("p", "obs-toolbar__sub", dashboardError));
    } else {
      tg.appendChild(el("p", "obs-toolbar__sub", "正在加载 Prometheus 历史趋势曲线…"));
    }

    const rightControls = el("div", "obs-toolbar__controls");
    if (sections.length > 1) {
      const jumpNav = el("div", "obs-section-nav");
      sections.forEach((sec, idx) => {
        if (!sec.title) return;
        const pill = el("button", "obs-jump-pill", shortenSectionJumpLabel(sec.title));
        pill.type = "button";
        pill.title = `跳转至：${sec.title}`;
        pill.addEventListener("click", () => {
          const target = sectionDomRefs[idx];
          if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
        });
        jumpNav.appendChild(pill);
      });
      rightControls.appendChild(jumpNav);
    }

    const availRanges = Array.isArray(dashboardPayload?.availableRanges)
      ? dashboardPayload.availableRanges
      : ["15m", "1h", "3h", "6h", "24h", "7d"];
    const curRange = dashboardPayload?.range || selectedRange;

    const seg = el("div", "obs-seg");
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", "选择历史曲线时间窗口");
    for (const rk of availRanges) {
      const btn = el("button", `obs-seg__btn${rk === curRange ? " is-active" : ""}`, RANGE_LABELS[rk] || rk);
      btn.type = "button";
      btn.addEventListener("click", () => {
        if (selectedRange === rk) return;
        selectedRange = rk;
        if (typeof onRangeChange === "function") {
          onRangeChange(rk);
        }
      });
      seg.appendChild(btn);
    }
    rightControls.appendChild(seg);
    bar.append(tg, rightControls);
    dashboardHostEl.appendChild(bar);

    if (dashboardError && !dashboardPayload) {
      dashboardHostEl.appendChild(el("div", "obs-error", dashboardError));
      return;
    }
    if (!dashboardPayload) return;

    for (const sec of sections) {
      const secEl = el("section", "obs-section");
      if (sec.title) {
        const head = el("div", "obs-section__head");
        head.appendChild(el("h3", "obs-section__title", sec.title));
        secEl.appendChild(head);
      }
      const grid = el("div", "obs-grid");
      for (const pan of sec.panels || []) {
        grid.appendChild(renderPanelCard(pan));
      }
      secEl.appendChild(grid);
      sectionDomRefs.push(secEl);
      dashboardHostEl.appendChild(secEl);
    }
  }

  return {
    configure(nextUiCfg = {}, nextViewMeta = {}, isEnabled = true) {
      uiCfg = nextUiCfg && typeof nextUiCfg === "object" ? nextUiCfg : {};
      viewMeta = nextViewMeta && typeof nextViewMeta === "object" ? nextViewMeta : {};
      enabled = Boolean(isEnabled);
      selectedRange = viewMeta.defaultRange || "1h";
    },
    setViewer(nextViewer = null) {
      viewer = nextViewer;
    },
    isEnabled: () => enabled,
    getSelectedRange: () => selectedRange,
    getRefreshSec: () => Number(dashboardPayload?.refreshSec || viewMeta?.refreshSec || 15),
    updateStatus(payload) {
      statusPayload = payload;
      if (!enabled || !root) return;
      renderSnapshot(payload);
      if (!dashboardHostEl || dashboardHostEl.childElementCount === 0) {
        renderDashboardSection();
      }
    },
    touchSyncAge() {
      if (syncAgeSpanEl && statusPayload) {
        syncAgeSpanEl.textContent = computeSyncAgeText(statusPayload);
      }
    },
    updateDashboard(payload) {
      if (!payload) return;
      dashboardPayload = payload;
      dashboardError = "";
      if (payload.range) selectedRange = payload.range;
      if (!enabled || !root) return;
      if (!snapshotHostEl || snapshotHostEl.childElementCount === 0) {
        renderSnapshot(statusPayload);
      }
      renderDashboardSection();
    },
    showDashboardError(message) {
      dashboardError = message || "时序曲线加载失败";
      if (!enabled || !root) return;
      if (!dashboardPayload) {
        renderDashboardSection();
      }
    },
    notifyShown() {
      if (!enabled || !root) return;
      if (!shellEl) {
        renderSnapshot(statusPayload);
        renderDashboardSection();
      } else {
        this.touchSyncAge();
        this.redrawCharts();
      }
    },
    redrawCharts() {
      for (const c of chartRefs) {
        c.redraw();
      }
    },
  };
}
