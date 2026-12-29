import { formatDurationSince, renderCodeRichText } from "./format.js?v=20261229v23";
import { formatMetricValue, resolveThresholdLevel } from "./metrics/formatters.js?v=20261229v23";
import { createTimeSeriesChart } from "./metrics/ts-chart.js?v=20261229v23";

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
  { id: "live", label: "实时活跃" },
  { id: "reqs1h", label: "近1h请求" },
  { id: "reqs24h", label: "近24h请求" },
  { id: "tokens24h", label: "近24h Token" },
  { id: "speedAsc", label: "单流最慢" },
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

function fmtCompactTokens(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return "--";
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

function fmtTtftCompact(ms) {
  const num = Number(ms);
  if (!Number.isFinite(num) || num <= 0) return "--";
  if (num < 1000) return `${Math.round(num)} ms`;
  return `${(num / 1000).toFixed(1)}s`;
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

  function makeCopyButton(labelText, valueToCopy, titleText = "") {
    const btn = el("button", "opl-wb-btn llm-action-btn", labelText);
    btn.type = "button";
    if (titleText) btn.title = titleText;
    let resetTimer = null;
    btn.addEventListener("click", async () => {
      const ok = await copyTextToClipboard(valueToCopy);
      if (resetTimer) clearTimeout(resetTimer);
      btn.textContent = ok ? "已复制 ✓" : "复制失败";
      btn.classList.toggle("is-copied", ok);
      resetTimer = setTimeout(() => {
        btn.textContent = labelText;
        btn.classList.remove("is-copied");
      }, 1600);
    });
    return btn;
  }

  function createProgressMeter(pct, level = "") {
    const track = el("div", "llm-meter-track");
    const fill = el("div", `llm-meter-fill${level ? ` is-${level}` : ""}`);
    const clamped = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
    fill.style.inlineSize = `${clamped > 0 ? Math.max(2, clamped) : 0}%`;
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
    stateBadge.append(dot, document.createTextNode(snap.stateLabel || "运行正常"));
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
    if (hw.gpuCount > 0) {
      const modelShort = hw.gpuModel ? `${hw.gpuCount}× ${hw.gpuModel}` : `${hw.gpuCount}× GPU`;
      parts.push(modelShort);
    }
    if (Number.isFinite(hw.powerTotalWatts) && hw.powerTotalWatts > 0) {
      parts.push(`总功耗 ${formatMetricValue(hw.powerTotalWatts, "watts")}`);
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
        makeCopyButton("复制 API 地址", endpointRaw, `复制内网推理接口地址：${endpointRaw}`),
      );
    }
    const modelIdRaw = String(svc.modelId || uiCfg.modelId || "").trim();
    if (modelIdRaw) {
      actions.appendChild(
        makeCopyButton(`模型 ID: ${modelIdRaw}`, modelIdRaw, `点击复制模型参数 model="${modelIdRaw}"`),
      );
    }

    const nodeId = String(svc.nodeId || uiCfg.infraNodeId || "").trim();
    if (nodeId && typeof onLocateInfra === "function" && canLocateInfra(nodeId)) {
      const rackTxt = svc.rackLabel ? `机柜定位 ${svc.rackLabel}` : `定位 ${nodeId}`;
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
      docLink.textContent = svc.docLabel || uiCfg.docLabel || "API 调用教程";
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
      el("span", "llm-kpi-card__title", "实时推理吞吐"),
      el(
        "span",
        tp.waitingRequests > 0 ? "obs-badge obs-badge--warn" : "obs-badge obs-badge--accent",
        `运行 ${tp.runningRequests || 0} · 排队 ${tp.waitingRequests || 0}`,
      ),
    );
    const c1Mid = el("div", "llm-kpi-card__mid");
    const c1Val = el("div", "llm-kpi-card__val", formatMetricValue(tp.totalTokPerSec ?? 0, "tokps"));
    const c1Split = el("div", "llm-kpi-card__pills");
    c1Split.append(
      el("span", "obs-badge", `生成 ${fmtNum(tp.decodeTokPerSec ?? 0, 1)} tok/s`),
      el("span", "obs-badge", `预填 ${fmtNum(tp.prefillTokPerSec ?? 0, 1)} tok/s`),
    );
    if (Number.isFinite(tp.perStreamDecodeTokPerSec) && tp.perStreamDecodeTokPerSec > 0) {
      const spdLvl = classifyStreamSpeedLevel(tp.perStreamDecodeTokPerSec);
      const spdBadge = el(
        "span",
        `obs-badge${spdLvl ? ` obs-badge--${spdLvl}` : ""}`,
        `单流 ${fmtNum(tp.perStreamDecodeTokPerSec, 1)} tok/s`,
      );
      const tpotInfo = Number.isFinite(tp.tpotAvgMs) && tp.tpotAvgMs > 0 ? `（TPOT ${fmtNum(tp.tpotAvgMs, 1, " ms/tok")}）` : "";
      spdBadge.title = `本地引擎单流解码速度${tpotInfo} · 来源：${tp.perStreamSource || "auto"}`;
      c1Split.appendChild(spdBadge);
    }
    c1Mid.append(c1Val, c1Split);
    const c1Foot = el("div", "llm-kpi-card__foot");
    const peakTxt = Number.isFinite(tp.peak24hTokPerSec)
      ? `24h 峰值 ${formatMetricValue(tp.peak24hTokPerSec, "tokps")}`
      : "24h 峰值统计中";
    c1Foot.textContent = `${peakTxt} · 近5m ${tp.requests5m || 0} 次 / 近1h ${tp.requests1h || 0} 次调用`;
    c1.append(c1Head, c1Mid, c1Foot);

    // Card 2: Streaming TTFT (p50/p95 + Tail Ratio) & Batch E2E + Goodput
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
    c2Head.append(
      el("span", "llm-kpi-card__title", "流式首字响应 & 有效产出"),
      el("span", gpCls, Number.isFinite(goodput) ? `Goodput ${fmtNum(goodput, 1, "%")}` : "5m 静默空闲"),
    );
    const c2Mid = el("div", "llm-kpi-card__mid");
    let ttftHeadline = "空闲待命";
    if (lat.streamingSampleCount5m > 0 && Number.isFinite(lat.streamingTtftP50Ms)) {
      ttftHeadline = `${formatMetricValue(lat.streamingTtftP50Ms, "ms")} / p95 ${formatMetricValue(lat.streamingTtftP95Ms, "ms")}`;
    } else if (lat.e2eSampleCount5m > 0 && Number.isFinite(lat.e2eP50Sec)) {
      ttftHeadline = `整包 p50 ${fmtNum(lat.e2eP50Sec, 2, " s")}`;
    }
    const c2Val = el("div", "llm-kpi-card__val llm-kpi-card__val--compact", ttftHeadline);
    const c2Pills = el("div", "llm-kpi-card__pills");
    if (Number.isFinite(lat.streamingTtftTailRatio)) {
      const ratioWarn = lat.streamingTtftTailRatio >= 3.0;
      c2Pills.appendChild(
        el(
          "span",
          ratioWarn ? "obs-badge obs-badge--warn" : "obs-badge",
          `首字长尾比 ${fmtNum(lat.streamingTtftTailRatio, 2, "×")}`,
        ),
      );
    }
    if (lat.e2eSampleCount5m > 0 && Number.isFinite(lat.e2eP95Sec)) {
      c2Pills.appendChild(
        el("span", "obs-badge", `整包 E2E p50 ${fmtNum(lat.e2eP50Sec, 1, "s")} / p95 ${fmtNum(lat.e2eP95Sec, 1, "s")}`),
      );
    } else {
      c2Pills.appendChild(
        el("span", "obs-badge", `5m 流式样本 ${lat.streamingSampleCount5m || 0} · 整包 ${lat.e2eSampleCount5m || 0}`),
      );
    }
    c2Mid.append(c2Val, c2Pills);
    const c2Foot = el("div", "llm-kpi-card__foot");
    c2Foot.textContent = `近1h 异常统计：499 断连 ${lat.disconnect499Count1h || 0} · 429 限流 ${lat.throttle429Count1h || 0} · 5xx 错误 ${lat.error5xxCount1h || 0}`;
    c2.append(c2Head, c2Mid, c2Foot);

    // Card 3: GPU KV Cache Pool, Prefix Cache Affinity & CPU ZKV1 Lossless Pool
    const kvPct = cm.kvUsageAvgPct ?? 0;
    const kvLevel = kvPct >= 85 ? "danger" : kvPct >= 70 ? "warn" : "";
    const c3 = el("article", "llm-kpi-card is-ok");
    const c3Head = el("div", "llm-kpi-card__head");
    const preempt1h = cm.preemptions1h || 0;
    c3Head.append(
      el("span", "llm-kpi-card__title", "KV 显存池与多级前缀复用"),
      el(
        "span",
        preempt1h > 0 ? "obs-badge obs-badge--warn" : "obs-badge obs-badge--ok",
        preempt1h > 0 ? `近1h 抢占 ${preempt1h}` : "零抢占 0 Preempt",
      ),
    );
    const c3Mid = el("div", "llm-kpi-card__mid");
    const kvCapTxt = cm.kvTokensTotal > 0 ? ` / ${fmtCompactTokens(cm.kvTokensTotal)}` : "";
    const c3Val = el("div", `llm-kpi-card__val${kvLevel ? ` is-${kvLevel}` : ""}`, `${fmtNum(kvPct, 2, "%")}${kvCapTxt}`);
    const c3Pills = el("div", "llm-kpi-card__pills");
    const hasReqHit = Number.isFinite(cm.prefixRequestHitPct);
    if (hasReqHit) {
      const reqCls = cm.prefixRequestHitPct >= 85 ? "obs-badge obs-badge--ok" : "obs-badge obs-badge--accent";
      c3Pills.appendChild(el("span", reqCls, `请求命中 ${fmtNum(cm.prefixRequestHitPct, 1, "%")}`));
    }
    if (Number.isFinite(cm.prefixHitPct)) {
      const tokLabel = hasReqHit ? "Token 复用" : "引擎前缀命中";
      c3Pills.appendChild(el("span", "obs-badge obs-badge--accent", `${tokLabel} ${fmtNum(cm.prefixHitPct, 1, "%")}`));
    }
    if (Number.isFinite(cm.routerCacheHitPct)) {
      c3Pills.appendChild(el("span", "obs-badge", `路由亲和 ${fmtNum(cm.routerCacheHitPct, 1, "%")}`));
    }
    c3Mid.append(c3Val, createProgressMeter(kvPct, kvLevel), c3Pills);
    const c3Foot = el("div", "llm-kpi-card__foot");
    const zkvParts = [];
    if (Number.isFinite(cm.hostKvDramGib)) zkvParts.push(`主机 KV 缓存 ${fmtNum(cm.hostKvDramGib, 1, " GiB")}`);
    if (Number.isFinite(cm.zkvCompressionRatio) && cm.zkvCompressionRatio > 0) {
      zkvParts.push(`ZKV1 无损压缩 ${fmtNum(cm.zkvCompressionRatio, 2, "×")}`);
    }
    if (cm.kvTokensCached > 0) zkvParts.push(`已驻留 ${fmtCompactTokens(cm.kvTokensCached)}`);
    c3Foot.textContent = zkvParts.join(" · ") || "双实例独立 TP4 显存块与主机 DRAM 二级缓存协同";
    c3.append(c3Head, c3Mid, c3Foot);

    // Card 4: Engram RAM Zero-Disk-Wait & Selene Shared Pool + /dev/shm Headroom
    const diskWaitPct = cm.engramDiskWaitRatioPct ?? 0;
    const diskWaitLevel = diskWaitPct >= 0.5 ? "danger" : diskWaitPct > 0.05 ? "warn" : "";
    const seleneErr = cm.selenePutsError1h || 0;
    const c4 = el("article", "llm-kpi-card is-neutral");
    const c4Head = el("div", "llm-kpi-card__head");
    const seleneOk = cm.seleneReady !== false && seleneErr === 0;
    c4Head.append(
      el("span", "llm-kpi-card__title", "架构零盘等待 & Selene 缓存"),
      el(
        "span",
        seleneOk ? "obs-badge obs-badge--ok" : "obs-badge obs-badge--danger",
        cm.seleneReady === false ? "Selene 未就绪" : `Selene 就绪 · ${cm.seleneSessions || 0} 会话`,
      ),
    );
    const c4Mid = el("div", "llm-kpi-card__mid");
    const c4Val = el(
      "div",
      `llm-kpi-card__val${diskWaitLevel ? ` is-${diskWaitLevel}` : ""}`,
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
    c4Mid.append(c4Val, c4Pills);
    const c4Foot = el("div", "llm-kpi-card__foot");
    const shmTxt = Number.isFinite(hw.shmUsedPct)
      ? `/dev/shm ${fmtNum(hw.shmUsedPct, 1, "%")} (${fmtNum(hw.shmUsedGib, 0)}/${fmtNum(hw.shmTotalGib, 0)} GiB)`
      : "/dev/shm 正常";
    const memAvailTxt = Number.isFinite(hw.hostMemAvailGib)
      ? `主机可用 RAM ${fmtNum(hw.hostMemAvailGib, 0, " GiB")}`
      : "";
    c4Foot.textContent = [shmTxt, memAvailTxt, `TTL ${cm.seleneTtlHours || 24}h`].filter(Boolean).join(" · ");
    c4.append(c4Head, c4Mid, c4Foot);

    rail.append(c1, c2, c3, c4);
    return rail;
  }

  function renderReplicasAndHardwareCard(snap) {
    const hw = snap.hardware || {};
    const replicas = Array.isArray(snap.replicas) ? snap.replicas : [];
    const card = el("section", "obs-card llm-panel-card");

    const head = el("div", "obs-section__head");
    const h2 = el("h2", "obs-section__title", "双 NUMA 推理实例与 8 卡硬件背板");
    const vramMeta = Number.isFinite(hw.vramUsedGib) && Number.isFinite(hw.vramTotalGib)
      ? `显存 ${fmtNum(hw.vramUsedGib, 0)} / ${fmtNum(hw.vramTotalGib, 0)} GiB (${fmtNum(hw.vramUsedPct, 1, "%")})`
      : `${replicas.length} 实例`;
    head.append(h2, el("span", "obs-card__meta", vramMeta));
    card.appendChild(head);

    if (replicas.length > 0) {
      const repGrid = el("div", "llm-replica-grid");
      for (const rep of replicas) {
        const rc = el("article", `llm-replica-card${rep.up ? "" : " is-down"}`);
        const rTop = el("div", "llm-replica-card__top");
        const titleWrap = el("div", "llm-replica-card__title-wrap");
        const led = el("span", `compute-slot-led ${rep.up ? "is-up" : "is-warn"}`);
        titleWrap.append(led, el("strong", "llm-replica-card__name", rep.label || rep.id));
        if (rep.numaNode) titleWrap.appendChild(el("span", "compute-hw-chip", rep.numaNode));
        if (rep.gpuRange) titleWrap.appendChild(el("span", "compute-hw-chip", rep.gpuRange));
        rTop.append(
          titleWrap,
          el(
            "span",
            rep.up ? "obs-badge obs-badge--ok" : "obs-badge obs-badge--danger",
            rep.up ? "Engine 在线" : "离线",
          ),
        );

        const rStats = el("div", "llm-replica-card__stats");
        rStats.append(
          el("span", "", `生成 ${fmtNum(rep.decodeTokPerSec, 1)} tok/s`),
          el("span", "", `预填 ${fmtNum(rep.prefillTokPerSec, 1)} tok/s`),
          el("span", "", `运行 ${rep.runningRequests} / 排队 ${rep.waitingRequests}`),
        );
        if (Number.isFinite(rep.perStreamDecodeTokPerSec) && rep.perStreamDecodeTokPerSec > 0) {
          rStats.appendChild(el("span", "", `单流 ${fmtNum(rep.perStreamDecodeTokPerSec, 1)} tok/s`));
        }

        const rKv = el("div", "llm-replica-card__kv");
        const kvLine = el("div", "llm-replica-card__kv-meta");
        kvLine.append(
          el("span", "", `GPU KV ${fmtNum(rep.kvUsagePct, 2, "%")} (${fmtCompactTokens(rep.kvTokensCached)} / ${fmtCompactTokens(rep.kvTokensTotal)})`),
          el("span", "", `前缀命中 ${fmtNum(rep.prefixHitPct, 1, "%")}`),
        );
        rKv.append(kvLine, createProgressMeter(rep.kvUsagePct, rep.kvUsagePct >= 80 ? "warn" : ""));

        const rFoot = el("div", "llm-replica-card__foot");
        const hostGib = Number.isFinite(rep.hostCacheGib) ? `DRAM 缓存 ${fmtNum(rep.hostCacheGib, 1, " GiB")} · ` : "";
        rFoot.textContent = `${hostGib}路由分发：亲和 ${rep.routeCacheHits} · 均衡 ${rep.routeLeastLoad} · 溢出 ${rep.routeSpillover}`;

        rc.append(rTop, rStats, rKv, rFoot);
        repGrid.appendChild(rc);
      }
      card.appendChild(repGrid);
    }

    const gpus = Array.isArray(hw.gpus) ? hw.gpus : [];
    if (gpus.length > 0) {
      const tray = el("div", "compute-gpu-block llm-gpu-tray");
      const trayHead = el("div", "compute-gpu-head");
      trayHead.append(
        el("span", "obs-card__title", "加速器物理槽位实时工况（常驻推理专机）"),
        el(
          "span",
          "obs-card__meta",
          `算力均值 ${fmtNum(hw.gpuUtilAvgPct ?? 0, 1, "%")} · 峰值 ${fmtNum(hw.gpuUtilMaxPct ?? 0, 1, "%")} · 最高温 ${fmtNum(hw.tempMaxC ?? 0, 1, "°C")}`,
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
    }

    return card;
  }

  function renderQosGovernorCard(snap) {
    const qos = snap.qos || {};
    const card = el("section", "obs-card llm-panel-card");

    const head = el("div", "obs-section__head");
    const h2 = el("h2", "obs-section__title", "QoS 双车道并发治理与时段配额");
    const headBadges = el("div", "llm-inline-badges");
    if (qos.activeTierLabel) {
      headBadges.appendChild(
        el("span", "obs-badge obs-badge--accent", `${qos.activeTierLabel} · 上限 ${qos.batchEffectiveCap || 0}`),
      );
    }
    if (qos.workConservingActive || (qos.batchEffectiveCap > qos.batchBaseCap && qos.batchBaseCap > 0)) {
      headBadges.appendChild(el("span", "obs-badge obs-badge--ok", "空闲借用快车道已激活"));
    }
    head.append(h2, headBadges);
    card.appendChild(head);

    // Dual-lane gauges
    const lanesWrap = el("div", "llm-lanes-stack");

    // Lane 1: Priority Fast Lane
    const pBox = el("div", "llm-lane-box is-priority");
    const pTop = el("div", "llm-lane-box__top");
    const pTitle = el("div", "llm-lane-box__title");
    pTitle.append(
      el("span", "obs-badge obs-badge--accent", "Priority 快车道"),
      el("span", "llm-lane-box__sub", "交互终端 / Web 工作台 / 网关回源 · 零排队直通"),
    );
    pTop.append(
      pTitle,
      el("strong", "llm-lane-box__num", `${qos.priorityInflight || 0} 并发`),
    );
    const pPct = Math.min(100, ((qos.priorityInflight || 0) / Math.max(16, (qos.priorityInflight || 0) + 8)) * 100);
    const pMeta = el("div", "llm-lane-box__meta");
    pMeta.textContent = `近 5 分钟完成 ${qos.priorityReqs5m || 0} 次交互请求 · 活跃时自动收缩批处理上限保障首字毫秒响应`;
    pBox.append(pTop, createProgressMeter(pPct, ""), pMeta);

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
    const bMeta = el("div", "llm-lane-box__meta");
    bMeta.textContent = `队列深度 ${bQueued} / ${bMaxQ}（最大等待 ${qos.queueTimeoutSec || 240}s） · 活跃节点 ${qos.batchActiveIps || 0} · 单节点上限 ${qos.batchPerIpCap || "--"} · 近1h 排队节流 ${qos.batchThrottled1h || 0} / 拒收 ${qos.batchRejected1h || 0}`;
    bBox.append(bTop, createProgressMeter(bPct, bLevel), bMeta);

    lanesWrap.append(pBox, bBox);
    card.appendChild(lanesWrap);

    // 3-Tier Time-of-Day Schedule Strip
    const tiers = Array.isArray(qos.scheduleTiers) ? qos.scheduleTiers : [];
    if (tiers.length > 0) {
      const tierGrid = el("div", "llm-tier-grid");
      for (const t of tiers) {
        const tc = el("div", `llm-tier-card${t.isCurrent ? " is-current" : ""}`);
        const tHead = el("div", "llm-tier-card__head");
        tHead.append(
          el("strong", "llm-tier-card__name", t.label),
          t.isCurrent ? el("span", "obs-badge obs-badge--accent", "当前生效") : el("span", "llm-tier-card__win", t.window),
        );
        const tWin = t.isCurrent && t.window ? el("div", "llm-tier-card__win", `时段 ${t.window}`) : null;
        const tCap = el(
          "div",
          "llm-tier-card__caps",
          `上限 ${t.baseCap} · 保底 ${t.minCap} · 单节点 ${t.perIpCap}`,
        );
        tc.append(tHead);
        if (tWin) tc.appendChild(tWin);
        tc.appendChild(tCap);
        tierGrid.appendChild(tc);
      }
      card.appendChild(tierGrid);
    }

    // Member Calling Best-Practice Tips
    const tips = Array.isArray(qos.memberTips) && qos.memberTips.length > 0
      ? qos.memberTips
      : Array.isArray(uiCfg.memberTips)
        ? uiCfg.memberTips
        : [];
    if (tips.length > 0) {
      const tipsBox = el("div", "llm-tips-box");
      tipsBox.appendChild(el("div", "llm-tips-box__title", "课题组成员高效调用建议"));
      const ul = el("ul", "llm-tips-list");
      for (const tip of tips) {
        const li = document.createElement("li");
        renderCodeRichText(li, tip);
        ul.appendChild(li);
      }
      tipsBox.appendChild(ul);
      card.appendChild(tipsBox);
    }

    return card;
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
    const countTag = el(
      "span",
      sum.actionableCount > 0 ? "obs-badge obs-badge--warn" : "obs-badge obs-badge--ok",
      sum.actionableCount > 0
        ? `发现 ${sum.actionableCount} 项关注/调优建议 · ${sum.healthyCount || 0} 项健康`
        : `全部 ${sum.healthyCount || diag.items.length} 项核心体检达标`,
    );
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
        if (diagSectionHostEl && statusPayload?.snapshot) {
          diagSectionHostEl.replaceChildren();
          const rebuilt = renderDiagnosticsCard(statusPayload.snapshot);
          if (rebuilt) diagSectionHostEl.appendChild(rebuilt);
        }
      });
      seg.appendChild(btn);
    }
    head.append(left, seg);
    section.appendChild(head);

    const filtered = diag.items.filter((it) => {
      if (diagFilter === "actionable") return it.severity !== "healthy";
      if (diagFilter === "healthy") return it.severity === "healthy";
      return true;
    });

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

    const grid = el("div", "llm-diag-grid");
    for (const item of filtered) {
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
      grid.appendChild(dCard);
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
      td.colSpan = 7;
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
      tdInf.dataset.colLabel = "实时并发";
      if (src.liveInflight > 0) tdInf.classList.add("is-active-num");

      const tdReq = el(
        "td",
        "obs-num",
        `${src.reqs5m || 0} / ${src.reqs1h || 0} (${fmtNum(src.share1hPct ?? 0, 1, "%")})`,
      );
      tdReq.dataset.colLabel = "请求量 (5m/1h)";

      const ttftTxt =
        Number.isFinite(src.streamingTtftP50Ms) || Number.isFinite(src.streamingTtftP95Ms)
          ? `${formatMetricValue(src.streamingTtftP50Ms, "ms")} / ${formatMetricValue(src.streamingTtftP95Ms, "ms")}`
          : "--";
      const tdTtft = el("td", "obs-num", ttftTxt);
      tdTtft.dataset.colLabel = "流式首字 (p50/p95)";

      const e2eTxt =
        Number.isFinite(src.e2eP50Sec) || Number.isFinite(src.e2eP95Sec)
          ? `${fmtNum(src.e2eP50Sec, 2, "s")} / ${fmtNum(src.e2eP95Sec, 2, "s")}`
          : "--";
      const tdE2e = el("td", "obs-num", e2eTxt);
      tdE2e.dataset.colLabel = "整包耗时 (p50/p95)";

      const tdStatus = document.createElement("td");
      tdStatus.dataset.colLabel = "近1h状态分布";
      const stWrap = el("div", "llm-status-pills");
      stWrap.appendChild(el("span", "obs-badge obs-badge--ok", `2xx ${src.status2xx1h || 0}`));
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

      tr.append(th, tdLane, tdInf, tdReq, tdTtft, tdE2e, tdStatus);
      sourceTableBodyEl.appendChild(tr);
    }
  }

  function renderAdminAttributionAndGateway(snap) {
    if (snap.adminRedacted) return null;
    const sources = Array.isArray(snap.sources) ? snap.sources : [];
    const gw = snap.gateway;
    if (sources.length === 0 && !gw) return null;

    const wrap = el("div", gw ? "llm-admin-split" : "llm-admin-single");

    // Left: Per-Source Node Attribution Table
    const srcCard = el("section", "obs-card llm-panel-card");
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

    const tableWrap = el("div", "obs-table-wrap");
    const table = el("table", "obs-table llm-source-table");
    const thead = document.createElement("thead");
    const htr = document.createElement("tr");
    const cols = [
      { label: "来源节点 / 角色", num: false },
      { label: "车道", num: false },
      { label: "实时并发", num: true },
      { label: "请求量 (5m / 1h)", num: true },
      { label: "流式首字 (p50 / p95)", num: true },
      { label: "整包耗时 (p50 / p95)", num: true },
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
    wrap.appendChild(srcCard);

    // Right: Cross-Ocean WSS Tunnel & OPL Gateway Linkage
    if (gw) {
      const gwCard = el("section", "obs-card llm-panel-card");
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
            el("span", "llm-gw-speed-box__name", "网关 → 本地 DeepSeek"),
            el("span", "obs-badge", `近 ${locSpd.window || "24h"}`),
          );
          const primaryVal = locSpd.decodeTpsP50 ?? locSpd.effectiveTpsP50;
          const lvl = classifyStreamSpeedLevel(primaryVal);
          const main = el("div", "llm-gw-speed-box__main");
          main.appendChild(
            el(
              "strong",
              `llm-gw-speed-box__val${lvl ? ` is-${lvl}` : ""}`,
              Number.isFinite(primaryVal) ? `纯解码 ${fmtNum(primaryVal, 1)} tok/s` : "--",
            ),
          );
          if (Number.isFinite(locSpd.decodeTpsP10)) {
            const p10Lvl = classifyStreamSpeedLevel(locSpd.decodeTpsP10);
            main.appendChild(
              el("span", `obs-badge${p10Lvl === "warn" || p10Lvl === "danger" ? ` obs-badge--${p10Lvl}` : ""}`, `P10 ${fmtNum(locSpd.decodeTpsP10, 1)}`),
            );
          }
          const subParts = [];
          if (Number.isFinite(locSpd.effectiveTpsP50)) subParts.push(`含首字 ${fmtNum(locSpd.effectiveTpsP50, 1)} tok/s`);
          if (Number.isFinite(locSpd.ttftP50Ms)) subParts.push(`首字 ${fmtTtftCompact(locSpd.ttftP50Ms)}`);
          subParts.push(`${locSpd.samples} 笔流式`);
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
              Number.isFinite(primaryVal) ? `有效 ${fmtNum(primaryVal, 1)} tok/s` : "--",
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
          subParts.push(`${cldSpd.samples} 笔流式`);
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
        "近 1h 本地直连命中率",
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
        "单号最高 7d 配额水位",
        Number.isFinite(q7d) ? fmtNum(q7d, 1, "%") : "--",
        "滚动 7 天窗口峰值占用",
        qLevel,
      );

      addTile(
        "反向 WSS 回源延迟",
        Number.isFinite(gw.wstunnelLatencyMs) ? fmtNum(gw.wstunnelLatencyMs, 1, " ms") : gw.wstunnelUp ? "在线" : "离线",
        Number.isFinite(gw.httpsLatencyMs) ? `公网 HTTPS 探针 ${fmtNum(gw.httpsLatencyMs, 0, " ms")}` : "边缘主动维持长连接",
        gw.wstunnelUp === false ? "danger" : "",
      );

      addTile(
        "近 1h 第三方兜底开销",
        Number.isFinite(gw.fallbackCostUsd1h) ? formatMetricValue(gw.fallbackCostUsd1h, "currencyUSD") : "$0.00",
        "本地满载或不可达时触发",
        (gw.fallbackCostUsd1h || 0) >= 2.0 ? "warn" : "",
      );

      addTile(
        "近 1h 会话粘滞逃逸",
        `${gw.stickyEscapes1h || 0} 次`,
        "跨账号会话漂移计数",
        (gw.stickyEscapes1h || 0) >= 5 ? "warn" : "",
      );

      gwCard.appendChild(gwGrid);
      wrap.appendChild(gwCard);
    }

    return wrap;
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
        chip.title = "点击在下方用户画像表中高亮定位该用户";

        const dot = el("span", `llm-presence-dot${u.channel === "internal" ? " is-internal" : u.channel === "both" ? " is-both" : ""}`);
        const nameTxt = el("strong", "llm-presence-chip__name", u.displayName || u.userId);
        const acc = u.account && u.account !== u.displayName ? el("span", "llm-presence-chip__acc", `(${u.account})`) : null;
        const chTag = el("span", "llm-presence-chip__ch", USER_CHANNEL_LABELS[u.channel] || u.channel);

        let metricStr = "";
        if ((u.liveConnections || 0) > 0) {
          const nd = Array.isArray(u.internalNodes) && u.internalNodes.length > 0 ? ` · ${u.internalNodes[0]}` : "";
          metricStr = `${u.liveConnections} 并发${nd}`;
        } else if ((u.gatewayReqs5m || 0) > 0) {
          const md = Array.isArray(u.models) && u.models.length > 0 ? ` · ${u.models[0]}` : "";
          metricStr = `近5m ${u.gatewayReqs5m} 笔${md}`;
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
    const rows = getSortedFilteredUsers(rawUsers);
    if (userCountMetaEl) {
      const liveCnt = rawUsers.filter((u) => u.isLive).length;
      userCountMetaEl.textContent = `共 ${rows.length} / ${rawUsers.length} 位用户 · ${liveCnt} 人实时活跃`;
    }
    if (rows.length === 0) {
      const tr = document.createElement("tr");
      const td = el("td", "llm-table-empty", rawUsers.length === 0 ? "近 24 小时暂无用户调用记录" : "无匹配当前筛选条件的用户");
      td.colSpan = 6;
      tr.appendChild(td);
      userTableBodyEl.appendChild(tr);
      return;
    }

    for (const u of rows) {
      const tr = document.createElement("tr");
      if (u.isLive) tr.classList.add("is-live-row");

      // Col 1: Sticky Row Header (Display name + account + role)
      const th = document.createElement("th");
      th.scope = "row";
      const userCell = el("div", "llm-user-cell");
      const topLine = el("div", "llm-user-cell__top");
      topLine.appendChild(el("span", `llm-presence-dot${u.isLive ? " is-active" : " is-idle"}`));
      topLine.appendChild(el("strong", "llm-src-cell__name", u.displayName || u.userId));
      if (u.roleTag) {
        topLine.appendChild(
          el("span", u.isExternal ? "obs-badge obs-badge--warn" : "compute-hw-chip", u.roleTag),
        );
      }
      userCell.appendChild(topLine);
      if (u.account && u.account !== u.displayName) {
        userCell.appendChild(el("div", "llm-src-cell__ip", u.account));
      }
      th.appendChild(userCell);

      // Col 2: Channel
      const tdCh = document.createElement("td");
      tdCh.dataset.colLabel = "访问通道";
      const chBadgeCls =
        u.channel === "both"
          ? "obs-badge obs-badge--accent"
          : u.channel === "internal"
            ? "obs-badge obs-badge--ok"
            : "obs-badge";
      tdCh.appendChild(el("span", chBadgeCls, USER_CHANNEL_LABELS[u.channel] || u.channel));

      // Col 3: Live status & tasks (nodes + jobs / recent gateway models)
      const tdTask = document.createElement("td");
      tdTask.dataset.colLabel = "实时状态与任务";
      const taskWrap = el("div", "llm-task-cell");
      const taskParts = [];
      if ((u.liveConnections || 0) > 0) {
        const ndTxt = (u.internalNodes || []).length > 0 ? ` (${u.internalNodes.join(", ")})` : "";
        taskParts.push(el("span", "obs-badge obs-badge--ok", `${u.liveConnections} 并发${ndTxt}`));
      }
      if ((u.gatewayReqs5m || 0) > 0) {
        taskParts.push(el("span", "obs-badge obs-badge--accent", `网关近5m ${u.gatewayReqs5m} 笔`));
      }
      if (taskParts.length === 0) {
        const agoTxt = u.lastActiveAt ? formatDurationSince(u.lastActiveAt) : "近24h活跃";
        taskParts.push(el("span", "obs-badge", agoTxt));
      }
      const chipsWrap = el("div", "llm-status-pills");
      for (const p of taskParts) chipsWrap.appendChild(p);
      for (const j of (u.internalJobs || []).slice(0, 3)) {
        chipsWrap.appendChild(el("span", "obs-matcher-chip", j));
      }
      for (const m of (u.models || []).slice(0, 3)) {
        chipsWrap.appendChild(el("span", "compute-hw-chip", m));
      }
      taskWrap.appendChild(chipsWrap);
      tdTask.appendChild(taskWrap);

      // Col 4: Single-stream speed (real streaming rate for gateway users; shared engine hint for internal)
      const tdSpd = document.createElement("td");
      tdSpd.dataset.colLabel = "单流速度";
      const spdCell = el("div", "llm-speed-cell");
      const engTps = statusPayload?.snapshot?.throughput?.perStreamDecodeTokPerSec;
      const isPureLocalGw =
        Number.isFinite(u.localDecodeTpsP50) &&
        u.localDecodeTpsP50 > 0 &&
        (u.gatewayReqs24h || 0) > 0 &&
        (u.gatewayLocalReqs24h || 0) >= (u.gatewayReqs24h || 0);
      if (isPureLocalGw) {
        const lvl = classifyStreamSpeedLevel(u.localDecodeTpsP50);
        spdCell.appendChild(
          el("span", `llm-speed-val obs-num${lvl ? ` is-${lvl}` : ""}`, `纯解码 ${fmtNum(u.localDecodeTpsP50, 1)} tok/s`),
        );
        const subParts = [];
        if (Number.isFinite(u.effectiveTpsP50)) subParts.push(`含首字 ${fmtNum(u.effectiveTpsP50, 1)}`);
        if (Number.isFinite(u.ttftP50Ms)) subParts.push(`首字 ${fmtTtftCompact(u.ttftP50Ms)}`);
        spdCell.appendChild(el("span", "llm-src-cell__ip", subParts.join(" · ") || `近 ${u.streamSpeedWindow || "24h"}`));
      } else if (Number.isFinite(u.effectiveTpsP50) && u.effectiveTpsP50 > 0) {
        const lvl = classifyStreamSpeedLevel(u.effectiveTpsP50);
        spdCell.appendChild(
          el("span", `llm-speed-val obs-num${lvl ? ` is-${lvl}` : ""}`, `${fmtNum(u.effectiveTpsP50, 1)} tok/s`),
        );
        const subParts = [];
        if (Number.isFinite(u.ttftP50Ms)) subParts.push(`首字 ${fmtTtftCompact(u.ttftP50Ms)}`);
        if (u.streamSpeedWindow) subParts.push(`近 ${u.streamSpeedWindow}`);
        spdCell.appendChild(el("span", "llm-src-cell__ip", subParts.join(" · ") || `${u.streamSamples || 0} 笔流式`));
      } else if (u.channel === "internal" && Number.isFinite(engTps) && engTps > 0) {
        spdCell.appendChild(el("span", "llm-speed-val obs-num", `~${fmtNum(engTps, 1)} tok/s`));
        spdCell.appendChild(el("span", "llm-src-cell__ip", "共享引擎"));
      } else {
        spdCell.appendChild(el("span", "llm-src-cell__ip", "--"));
      }
      tdSpd.appendChild(spdCell);

      // Col 5: 1h requests
      const td1h = document.createElement("td");
      td1h.dataset.colLabel = "近 1h 请求";
      td1h.className = "obs-num";
      const r1hParts = [];
      if ((u.gatewayReqs1h || 0) > 0) {
        const loc = (u.gatewayLocalReqs1h || 0) > 0 ? ` (本地 ${u.gatewayLocalReqs1h})` : "";
        r1hParts.push(`网关 ${u.gatewayReqs1h}${loc}`);
      }
      if ((u.internalReqs1hEst || 0) > 0) {
        r1hParts.push(`内网 ~${u.internalReqs1hEst}`);
      } else if ((u.internalActiveMins1h || 0) > 0) {
        r1hParts.push(`内网活跃 ${u.internalActiveMins1h}m`);
      }
      td1h.textContent = r1hParts.length > 0 ? r1hParts.join(" · ") : "--";

      // Col 6: 24h usage
      const td24h = document.createElement("td");
      td24h.dataset.colLabel = "近 24h 用量";
      const u24Wrap = el("div", "llm-usage-24h");
      const lineParts = [];
      if ((u.gatewayTokens24h || 0) > 0) lineParts.push(fmtCompactTokens(u.gatewayTokens24h));
      if ((u.gatewayReqs24h || 0) > 0) lineParts.push(`网关 ${u.gatewayReqs24h} 笔`);
      if ((u.internalActiveMins24h || 0) > 0) lineParts.push(`内网活跃 ${u.internalActiveMins24h}m`);
      u24Wrap.appendChild(el("span", "obs-num", lineParts.join(" · ") || "--"));
      if (Number.isFinite(u.gatewayCostUsd24h) && u.gatewayCostUsd24h > 0) {
        u24Wrap.appendChild(el("span", "obs-badge obs-badge--warn", formatMetricValue(u.gatewayCostUsd24h, "currencyUSD")));
      }
      td24h.appendChild(u24Wrap);

      tr.append(th, tdCh, tdTask, tdSpd, td1h, td24h);
      userTableBodyEl.appendChild(tr);
    }
  }

  function renderUsersUsageCard(snap) {
    const rawUsers = Array.isArray(snap.users) ? snap.users : [];
    if (rawUsers.length === 0) return null;

    const card = el("section", "obs-card llm-panel-card llm-users-card");
    const head = el("div", "obs-filter-row");
    const titleGrp = el("div", "llm-inline-badges");
    titleGrp.append(
      el("h2", "obs-section__title", "内外网活跃与近期用户画像"),
      el(
        "span",
        snap.adminRedacted ? "obs-badge" : "obs-badge obs-badge--accent",
        snap.adminRedacted ? "全员可见 · 课题组成员" : "管理员视图 · 含外网全量与费用",
      ),
    );
    userCountMetaEl = el("span", "obs-card__meta", "");
    titleGrp.appendChild(userCountMetaEl);

    const controls = el("div", "llm-table-controls");
    const seg = el("div", "obs-seg");
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", "按访问通道筛选用户");
    for (const f of USER_CHANNEL_FILTERS) {
      const btn = el("button", `obs-seg__btn${f.id === userFilter ? " is-active" : ""}`, f.label);
      btn.type = "button";
      btn.addEventListener("click", () => {
        userFilter = f.id;
        for (const sibling of seg.querySelectorAll(".obs-seg__btn")) {
          sibling.classList.toggle("is-active", sibling === btn);
        }
        populateUserTableRows(rawUsers);
      });
      seg.appendChild(btn);
    }

    userSearchInputEl = el("input", "obs-input llm-search-input");
    userSearchInputEl.type = "search";
    userSearchInputEl.placeholder = "筛选姓名、账号、节点、作业或模型…";
    userSearchInputEl.value = userQuery;
    userSearchInputEl.setAttribute("aria-label", "筛选活跃用户");
    userSearchInputEl.addEventListener("input", () => {
      userQuery = userSearchInputEl.value;
      populateUserTableRows(rawUsers);
    });

    const sortSel = el("select", "obs-select");
    sortSel.setAttribute("aria-label", "用户列表排序方式");
    for (const sm of USER_SORT_MODES) {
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

    controls.append(seg, userSearchInputEl, sortSel);
    head.append(titleGrp, controls);
    card.appendChild(head);

    const wrap = el("div", "llm-user-table-wrap");
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", "内外网活跃与近期用户用量表");

    const table = el("table", "obs-table llm-user-table");
    const thead = document.createElement("thead");
    const hrow = document.createElement("tr");
    for (const [label, cls] of [
      ["用户", ""],
      ["访问通道", ""],
      ["实时状态与任务", ""],
      ["单流速度", ""],
      ["近 1h 请求", "obs-num"],
      ["近 24h 用量", ""],
    ]) {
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
        "说明：外网网关（OPL Gateway）数据为逐笔精确统计；内网直连数据基于计算节点活跃 `:8001` 连接 + Slurm 作业实时采样，近 1h 请求数为按活跃并发占比折算的估计值。",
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
    bar.append(tg, seg);
    dashboardHostEl.appendChild(bar);

    if (dashboardError && !dashboardPayload) {
      dashboardHostEl.appendChild(el("div", "obs-error", dashboardError));
      return;
    }
    if (!dashboardPayload) return;

    const sections = Array.isArray(dashboardPayload.sections) ? dashboardPayload.sections : [];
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
