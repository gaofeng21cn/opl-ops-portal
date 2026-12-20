const COST_WINDOW_LABELS = {
  "7d": "近 7 天",
  month: "本月",
  "30d": "近 30 天",
  all: "累计",
};

const VALID_WINDOWS = new Set(["7d", "month", "30d", "all"]);
const VALID_FILTERS = new Set([
  "all",
  "active",
  "idle_waste",
  "quota_warn",
  "dormant",
  "internal",
  "collab_trusted",
  "collab_ext",
]);
const VALID_SORTS = new Set(["cost", "user", "compute", "storage", "token"]);

const SORT_COL_LABELS = {
  user: "成员姓名",
  cost: "周期总成本",
  compute: "算力用量",
  storage: "存储用量",
  token: "Token 用量",
};

const TIER_ROLE_LABELS = {
  internal: "组内成员",
  collab_trusted: "联合课题",
  collab_ext: "非本组课题",
};

const LEGACY_ROLE_REWRITE = {
  校外协作: "非本组课题",
  独立课题: "非本组课题",
  组内协作: "联合课题",
};

const GPU_MODEL_LABELS = {
  ppu: "PPU",
  a100: "A100",
  pro6000: "PRO 6000",
  rtx3090: "RTX 3090",
  default: "GPU",
};

const SVG_NS = "http://www.w3.org/2000/svg";
const zhCollator = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) {
      node.setAttribute(k, String(v));
    }
  }
  return node;
}

export function fmtStorageGib(gib) {
  const num = Number(gib);
  if (!Number.isFinite(num) || num < 0) return "--";
  if (num >= 1024 * 1024) return `${(num / (1024 * 1024)).toFixed(2)} PiB`;
  if (num >= 1024) return `${(num / 1024).toFixed(num >= 10240 ? 1 : 2)} TiB`;
  if (num >= 100) return `${num.toFixed(0)} GiB`;
  return `${num.toFixed(1)} GiB`;
}

export function fmtYuan(val, symbol = "¥") {
  const num = Number(val);
  if (!Number.isFinite(num)) return "--";
  if (num >= 1000) return `${symbol}${Math.round(num).toLocaleString("en-US")}`;
  if (num >= 100) return `${symbol}${num.toFixed(0)}`;
  if (num > 0 && num < 0.01) return `${symbol}0.01`;
  return `${symbol}${num.toFixed(2)}`;
}

export function fmtUsd(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return "--";
  if (num >= 1000) return `$${Math.round(num).toLocaleString("en-US")}`;
  if (num >= 100) return `$${num.toFixed(0)}`;
  if (num > 0 && num < 0.01) return "$0.01";
  return `$${num.toFixed(2)}`;
}

export function fmtCompactCount(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return "0";
  if (num >= 1000000) return `${(num / 1000000).toFixed(1)}M`;
  if (num >= 1000) return `${(num / 1000).toFixed(num >= 10000 ? 0 : 1)}k`;
  return Math.round(num).toLocaleString("en-US");
}

export function fmtTokenCount(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return "0";
  if (num >= 1e9) return `${(num / 1e9).toFixed(num >= 1e10 ? 1 : 2)}B`;
  if (num >= 1e6) return `${(num / 1e6).toFixed(num >= 1e8 ? 0 : 1)}M`;
  if (num >= 1e3) return `${(num / 1e3).toFixed(num >= 1e5 ? 0 : 1)}K`;
  return Math.round(num).toLocaleString("en-US");
}

export function fmtHours(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return "0";
  if (num >= 1000) return Math.round(num).toLocaleString("en-US");
  if (num >= 100) return num.toFixed(0);
  if (num >= 10) return num.toFixed(1);
  return num.toFixed(num >= 1 ? 1 : 2);
}

export function fmtWindowLabel(winKey) {
  return COST_WINDOW_LABELS[winKey] || "近 7 天";
}

export function parseOwnerToken(raw) {
  const s = String(raw || "").trim();
  const m = /^([^\s(]+)(?:\s*\(([\d.]+)G\))?/.exec(s);
  const rawToken = m ? m[1] : s;
  const gib = m && m[2] ? Number(m[2]) || 0 : 0;
  const dotIdx = rawToken.indexOf("·");
  if (dotIdx > 0) {
    const displayName = rawToken.slice(0, dotIdx).trim();
    const userId = rawToken.slice(dotIdx + 1).trim();
    return {
      user: userId || rawToken,
      userId: userId || rawToken,
      displayName: displayName || userId || rawToken,
      label: displayName && userId && displayName !== userId ? `${displayName} (${userId})` : rawToken,
      gib,
    };
  }
  return { user: rawToken, userId: rawToken, displayName: rawToken, label: rawToken, gib };
}

function extractStandardCapacity(text) {
  const parens = String(text || "").match(/\([^)]*\)/g) || [];
  for (const grp of parens) {
    const m = /(\d+(?:[×xX]\d+)?(?:\.\d+)?)\s*(PiB|TiB|GiB|P|T|G)(?![a-zA-Z])/i.exec(grp);
    if (m) {
      const numStr = m[1].replace(/[xX]/g, "×");
      const uUp = m[2].toUpperCase();
      const unitStr =
        uUp === "P" || uUp === "PIB"
          ? "PiB"
          : uUp === "T" || uUp === "TIB"
            ? "TiB"
            : "GiB";
      return `${numStr} ${unitStr}`;
    }
  }
  return "";
}

export function parseStorageVolumeDisplay(rawLabel, rawMount = "") {
  let s = String(rawLabel || "").trim();
  const cleanMount = String(rawMount || "").trim();

  let healthTag = "";
  const bracketMatch = /^(.*?)\s*\[([^\]]+)\]\s*$/.exec(s);
  if (bracketMatch) {
    s = bracketMatch[1].trim();
    const rawHealth = bracketMatch[2].trim();
    const degMatch = /^([a-z0-9_-]+)\s*:\s*DEGRADED$/i.exec(rawHealth);
    if (degMatch) {
      healthTag = `${degMatch[1]} 降级维保`;
    } else if (/^DEGRADED$/i.test(rawHealth)) {
      healthTag = "阵列降级维保";
    } else {
      healthTag = rawHealth;
    }
  }

  let onlineTag = "";
  const onlineMatch = /\((\d+\/\d+)\s*台在线\)/.exec(s);
  if (onlineMatch) {
    onlineTag = `${onlineMatch[1]} 台在线`;
    s = s.replace(/\s*\(\d+\/\d+\s*台在线\)/g, "").trim();
  }

  const capText = extractStandardCapacity(s);

  if (cleanMount === "/pool/icfs1p" || /\bicfs1p\b/i.test(s) || /^ICFS\s*#1\b/i.test(s)) {
    const shortTitle = "ICFS #1 AI区";
    const mountPath = cleanMount.startsWith("/") ? cleanMount : "/pool/icfs1p";
    const fullLabel = capText ? `${shortTitle} (${capText})` : shortTitle;
    return { title: fullLabel, fullLabel, shortTitle, capacity: capText, mountPath, healthTag, onlineTag };
  }

  if (cleanMount === "/pool/icfs2p" || /\bicfs2p\b/i.test(s) || /^ICFS\s*#2\b/i.test(s)) {
    const shortTitle = "ICFS #2 基因区";
    const mountPath = cleanMount.startsWith("/") ? cleanMount : "/pool/icfs2p";
    const fullLabel = capText ? `${shortTitle} (${capText})` : shortTitle;
    return { title: fullLabel, fullLabel, shortTitle, capacity: capText, mountPath, healthTag, onlineTag };
  }

  const zfsIdxMatch =
    /archive-z0?(\d+)/i.exec(cleanMount) ||
    /stor-arch-z0?(\d+)/i.exec(cleanMount) ||
    /stor-arch-z0?(\d+)/i.exec(s) ||
    /ZFS\s*(?:冷归档[库区]?\s*)?#(\d+)/i.exec(s) ||
    /^ZFS\s*#(\d+)/i.exec(s);
  if (zfsIdxMatch) {
    const num = Math.max(1, Number(zfsIdxMatch[1]) || 1);
    const pad = String(num).padStart(2, "0");
    const shortTitle = `ZFS #${num} 冷归档区`;
    const mountPath = cleanMount.startsWith("/") ? cleanMount : `/pool/archive-z${pad}`;
    const fullLabel = capText ? `${shortTitle} (${capText})` : shortTitle;
    return { title: fullLabel, fullLabel, shortTitle, capacity: capText, mountPath, healthTag, onlineTag };
  }

  if (
    cleanMount === "/pool/archive" ||
    /R740XD\s*冷归档组/i.test(s) ||
    /^RAID6\s*历史归档组/i.test(s) ||
    /stor-arch-d\d+/i.test(cleanMount)
  ) {
    const shortTitle = "RAID6 历史归档组";
    const mountPath = cleanMount.startsWith("/") && cleanMount !== "/data" ? cleanMount : "/pool/archive";
    const fullLabel = capText ? `${shortTitle} (${capText})` : shortTitle;
    return { title: fullLabel, fullLabel, shortTitle, capacity: capText, mountPath, healthTag, onlineTag };
  }

  const hostMountMatch = /^([a-zA-Z0-9][\w.-]*):(\/[\w./-]*)$/.exec(s);
  if (hostMountMatch) {
    const host = hostMountMatch[1];
    const mountPath = hostMountMatch[2];
    const shortTitle = `本地盘 · ${host}`;
    const fullLabel = `${shortTitle} (${mountPath})`;
    return { title: fullLabel, fullLabel, shortTitle, capacity: "", mountPath, healthTag, onlineTag };
  }

  const normLocalMatch = /^本地盘\s*·\s*([a-zA-Z0-9][\w.-]*)(?:\s*\((\/[^)]*)\))?$/.exec(s);
  if (normLocalMatch) {
    const host = normLocalMatch[1];
    const mountPath = normLocalMatch[2] || (cleanMount.startsWith("/") ? cleanMount : "");
    const shortTitle = `本地盘 · ${host}`;
    const fullLabel = mountPath ? `${shortTitle} (${mountPath})` : shortTitle;
    return { title: fullLabel, fullLabel, shortTitle, capacity: "", mountPath, healthTag, onlineTag };
  }

  const parenIdx = s.indexOf("(");
  const baseTitle = (parenIdx > 0 ? s.slice(0, parenIdx).trim() : s) || "存储卷";
  const mountPath = cleanMount.startsWith("/") ? cleanMount : "";
  const fullLabel = capText ? `${baseTitle} (${capText})` : s || "存储卷";
  return {
    title: fullLabel,
    fullLabel,
    shortTitle: baseTitle,
    capacity: capText,
    mountPath,
    healthTag,
    onlineTag,
  };
}

export function compactVolumeLabel(rawLabel, rawMount = "") {
  return parseStorageVolumeDisplay(rawLabel, rawMount).shortTitle || "存储卷";
}

function cleanPublicItemLabel(rawLabel) {
  const cleaned = String(rawLabel || "")
    .replace(/\s*\[[^\]]*\]/g, "")
    .replace(/\s*\(\d+\/\d+\s*台在线\)/g, "")
    .replace(/\s*\(公共项目\)/g, "")
    .trim();
  const icfs1Sub = /^(?:icfs1p|ICFS\s*#1(?:\s*AI区)?)\s*[:·]\s*(.+)$/i.exec(cleaned);
  if (icfs1Sub) {
    return `ICFS #1 AI区 · ${icfs1Sub[1].trim()}`;
  }
  const icfs2Sub = /^(?:icfs2p|ICFS\s*#2(?:\s*基因区)?)\s*[:·]\s*(.+)$/i.exec(cleaned);
  if (icfs2Sub) {
    return `ICFS #2 基因区 · ${icfs2Sub[1].trim()}`;
  }
  if (/\b(?:icfs[12]p|ICFS\s*#\d+|ZFS|RAID6|R740XD)\b|冷归档/i.test(cleaned)) {
    return parseStorageVolumeDisplay(cleaned).fullLabel;
  }
  return cleaned;
}

function formatGpuModelMix(byModel) {
  if (!byModel || typeof byModel !== "object") return "";
  const entries = Object.entries(byModel)
    .map(([k, v]) => [k, Number(v) || 0])
    .filter(([, v]) => v >= 0.05)
    .sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) return "";
  return entries
    .slice(0, 3)
    .map(([k, v]) => `${GPU_MODEL_LABELS[k] || k.toUpperCase()} ${fmtHours(v)}h`)
    .join(" · ");
}

function makeSplitBar(parts, className = "compute-split-bar", ariaLabel = "") {
  const total = parts.reduce((acc, p) => acc + Math.max(0, Number(p.value) || 0), 0);
  const bar = el("div", className);
  if (ariaLabel) {
    bar.setAttribute("role", "img");
    bar.setAttribute("aria-label", ariaLabel);
  } else {
    bar.setAttribute("aria-hidden", "true");
  }
  if (total <= 0) return bar;
  for (const p of parts) {
    const val = Math.max(0, Number(p.value) || 0);
    if (val <= 0) continue;
    const pct = (val / total) * 100;
    const seg = el("span", `compute-split-seg ${p.cls}`);
    seg.style.width = `${Math.max(2, pct).toFixed(2)}%`;
    if (p.title) seg.title = `${p.title}：${pct.toFixed(1)}%`;
    bar.appendChild(seg);
  }
  return bar;
}

function renderDeltaBadge(vs30dPct, compact = false) {
  const pct = Number(vs30dPct);
  if (!Number.isFinite(pct) || Math.abs(pct) < 8) return null;
  const isUp = pct > 0;
  const sign = isUp ? "↑" : "↓";
  const absStr = Math.abs(pct) >= 100 ? `${Math.round(Math.abs(pct))}%` : `${Math.abs(pct).toFixed(0)}%`;
  const txt = compact ? `${sign}${absStr}` : `较30天日均 ${isUp ? "+" : "-"}${absStr}`;
  const pill = el("span", `cost-delta-pill ${isUp ? "is-up" : "is-down"}`, txt);
  pill.title = `当前统计窗口日均成本较近 30 天日均基线${isUp ? "上升" : "下降"} ${Math.abs(pct).toFixed(1)}%`;
  return pill;
}

export function getUserDisplayParts(u) {
  const userId = String(u?.userId || u?.user || "").trim();
  const rawDisplay = String(u?.displayName || "").trim();
  const rawUser = String(u?.user || userId).trim();
  const tier = String(u?.tier || "").trim();
  const displayName = rawDisplay || rawUser.replace(/\s*\(PI\)|\s*\[休眠待归档\]/g, "").trim() || userId;
  const isDormant = Boolean(u?.isDormant || rawUser.includes("休眠"));
  let roleTag = String(u?.roleTag || (rawUser.includes("(PI)") ? "PI" : isDormant ? "休眠待归档" : "")).trim();
  if (roleTag !== "PI" && !isDormant) {
    if (tier === "collab_trusted" || tier === "collab_ext") {
      roleTag = TIER_ROLE_LABELS[tier];
    } else if (LEGACY_ROLE_REWRITE[roleTag]) {
      roleTag = LEGACY_ROLE_REWRITE[roleTag];
    } else if (!roleTag && TIER_ROLE_LABELS[tier]) {
      roleTag = TIER_ROLE_LABELS[tier];
    }
  }
  const pairedLabel = displayName && userId && displayName !== userId ? `${displayName} (${userId})` : displayName || userId;
  return { userId, displayName, tier, roleTag, isDormant, pairedLabel };
}

function csvEscapeCell(val, protectFormula = false) {
  let s = String(val ?? "");
  if (protectFormula && /^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

function downloadLedgerCsv(rows, activeWinKey, getBilling, sym, hasTokenCost) {
  const winLbl = fmtWindowLabel(activeWinKey);
  const headers = [
    "成员姓名",
    "账号ID",
    "身份分类",
    "统计周期",
    `周期总成本(${sym})`,
    `日均成本(${sym}/天)`,
    `算力成本(${sym})`,
    `加速卡成本(${sym})`,
    `CPU成本(${sym})`,
    `存储成本(${sym})`,
    ...(hasTokenCost
      ? [`大模型Token成本(${sym})`, "大模型Token总量", "大模型Token计费(USD)", "大模型调用次数"]
      : []),
    "当前占盘(GiB)",
    `当前占盘月折算(${sym}/月)`,
    "共享池配额上限(GiB)",
    "共享池配额使用率(%)",
    `低算力空占折算(${sym})`,
    "低算力空占卡时",
    "加速卡总卡时",
    "非调度直占卡时",
    "CPU核时",
    "作业笔数",
  ];
  const lines = [headers.map((h) => csvEscapeCell(h)).join(",")];
  for (const u of rows) {
    const p = getUserDisplayParts(u);
    const ub = getBilling(u) || {};
    const compY = (Number(ub.cpuYuan) || 0) + (Number(ub.gpuYuan) || 0);
    const sq = u?.storageQuota && typeof u.storageQuota === "object" ? u.storageQuota : null;
    const vals = [
      csvEscapeCell(p.displayName, true),
      csvEscapeCell(p.userId, true),
      csvEscapeCell(p.roleTag || "组内成员", true),
      csvEscapeCell(winLbl, true),
      (Number(ub.totalYuan) || 0).toFixed(2),
      (Number(ub.dailyAvgYuan) || 0).toFixed(2),
      compY.toFixed(2),
      (Number(ub.gpuYuan) || 0).toFixed(2),
      (Number(ub.cpuYuan) || 0).toFixed(2),
      (Number(ub.storageYuan) || 0).toFixed(2),
      ...(hasTokenCost
        ? [
            (Number(ub.tokenYuan) || 0).toFixed(2),
            Math.max(0, Math.round(Number(ub.tokenTotalTokens) || 0)),
            (Number(ub.tokenUsd) || 0).toFixed(4),
            Number(ub.tokenRequests) || 0,
          ]
        : []),
      u.storageUsedGib ?? 0,
      (Number(ub.storageMonthlyYuan) || 0).toFixed(2),
      sq?.quotaGib ?? "",
      sq?.usedPct ?? "",
      (Number(ub.idleGpuWasteYuan) || 0).toFixed(2),
      (Number(ub.idleGpuHours) || 0).toFixed(2),
      (Number(ub.gpuHoursTotal) || 0).toFixed(2),
      (Number(ub.nonSlurmGpuHours) || 0).toFixed(2),
      (Number(ub.cpuCoreHours) || 0).toFixed(2),
      Number(ub.jobsCount) || 0,
    ];
    lines.push(vals.join(","));
  }
  const csvContent = `\uFEFF${lines.join("\r\n")}\r\n`;
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().slice(0, 10);
  const a = document.createElement("a");
  a.href = url;
  a.download = `resource-cost-ledger-${activeWinKey}-${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function readInitialUrlState() {
  const defaults = {
    win: "7d",
    filter: "all",
    sort: "cost",
    dir: "desc",
    q: "",
    rates: false,
    expand: [],
  };
  if (typeof window === "undefined" || !window.location) return defaults;
  try {
    const sp = new URLSearchParams(window.location.search);
    const w = sp.get("win");
    const f = sp.get("filter");
    const s = sp.get("sort");
    const d = sp.get("dir");
    const q = sp.get("q");
    const r = sp.get("rates");
    const ex = sp.get("expand");
    if (w && VALID_WINDOWS.has(w)) defaults.win = w;
    if (f && VALID_FILTERS.has(f)) defaults.filter = f;
    if (s && VALID_SORTS.has(s)) defaults.sort = s;
    if (d === "asc" || d === "desc") defaults.dir = d;
    if (typeof q === "string" && q.trim()) defaults.q = q.slice(0, 80);
    if (r === "1" || r === "true") defaults.rates = true;
    if (typeof ex === "string" && ex.trim()) {
      defaults.expand = ex
        .split(",")
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 10);
    }
  } catch (_e) {}
  return defaults;
}

/**
 * Create stateful controller for the full-member resource & cloud-cost ledger table.
 * Preserves keyboard focus, expanded drawers, and URL state across search/sort/poll re-renders.
 */
export function createCostLedgerRenderer() {
  const initUrl = readInitialUrlState();
  let costWindow = initUrl.win;
  let userSortBy = initUrl.sort;
  let userSortDir = initUrl.dir;
  let userFilter = initUrl.filter;
  let userSearch = initUrl.q;
  let showAllUsers = false;
  let rateDrawerOpen = Boolean(initUrl.rates);
  let publicPoolsOpen = false;
  const expandedUsers = new Set(initUrl.expand);

  let sortAnnouncement = "";
  let pendingSortFocusCol = "";
  let pendingSearchCaret = null;
  let pendingScrollToUser = "";
  let imeComposing = false;

  function syncUrlState() {
    if (typeof window === "undefined" || !window.history?.replaceState) return;
    try {
      const sp = new URLSearchParams(window.location.search);
      const setOrDel = (key, val, defVal) => {
        if (val && val !== defVal) sp.set(key, val);
        else sp.delete(key);
      };
      setOrDel("win", costWindow, "7d");
      setOrDel("filter", userFilter, "all");
      setOrDel("sort", userSortBy, "cost");
      const defDir = userSortBy === "user" ? "asc" : "desc";
      setOrDel("dir", userSortDir, defDir);
      setOrDel("q", userSearch.trim(), "");
      const qs = sp.toString();
      const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash || ""}`;
      window.history.replaceState(null, "", nextUrl);
    } catch (_e) {}
  }

  function renderRateDrawer(cloudCost, sym, onRerender) {
    if (!rateDrawerOpen || !cloudCost) return null;
    const rates = cloudCost.rates || {};
    const gpuRates = rates.gpuHour || {};
    const storRates = rates.storageGibMonth || {};
    const cpuRate = Number(rates.cpuCoreHour) || 0.25;
    const memExtraRate = Number(rates.memExtraGibHour) || 0.02;
    const fx = Number(rates.tokenUsdToCny) || 7.2;

    const rA100 = Number(gpuRates.a100) || 25;
    const rPpu = Number(gpuRates.ppu) || 18;
    const rPro = Number(gpuRates.pro6000) || rPpu;
    const r3090 = Number(gpuRates.rtx3090) || 6;

    const rLocal = Number(storRates.local_fast) || 0.5;
    const rHot = Number(storRates.shared_hot) || 0.35;
    const rCold = Number(storRates.cold_archive) || 0.033;
    const hotVsColdRatio = rCold > 0 ? Math.round(rHot / rCold) : 10;

    const drawer = el("section", "cost-rate-drawer");
    drawer.setAttribute("aria-label", "统一云计算折算单价与治理口径");

    const dHead = el("div", "cost-rate-head");
    const dTitleWrap = el("div", "cost-rate-title-wrap");
    dTitleWrap.appendChild(el("strong", "cost-rate-title", "统一云计算折算单价与核算口径"));
    dTitleWrap.appendChild(
      el("span", "cost-rate-sub", "内部虚拟核算账单（非向个人收费），统一衡量算力、存储与大模型真实资源消耗"),
    );
    dHead.appendChild(dTitleWrap);

    const closeBtn = el("button", "btn btn-sm btn-ghost", "收起 ✕");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", () => {
      rateDrawerOpen = false;
      if (onRerender) onRerender();
    });
    dHead.appendChild(closeBtn);
    drawer.appendChild(dHead);

    const cols = el("div", "cost-rate-grid");

    // Col 1: Compute & Accelerators
    const c1 = el("div", "cost-rate-col");
    const c1Head = el("div", "cost-rate-col-head");
    c1Head.appendChild(el("span", "compute-legend-dot is-compute"));
    c1Head.appendChild(el("strong", "", "加速卡与通用算力"));
    c1.appendChild(c1Head);
    const l1 = el("ul", "cost-rate-list");
    const addRateRow = (ul, label, valText, highlight = false) => {
      const li = el("li", `cost-rate-row ${highlight ? "is-highlight" : ""}`.trim());
      li.appendChild(el("span", "cost-rate-k", label));
      li.appendChild(el("strong", "cost-rate-v compute-mono", valText));
      ul.appendChild(li);
    };
    addRateRow(l1, "A100 加速卡", `${sym}${rA100.toFixed(0)} / 卡时`);
    addRateRow(
      l1,
      rPro === rPpu ? "PPU / PRO 6000 大显存卡" : "PPU 加速卡",
      `${sym}${rPpu.toFixed(0)} / 卡时`,
    );
    if (rPro !== rPpu) {
      addRateRow(l1, "PRO 6000 加速卡", `${sym}${rPro.toFixed(0)} / 卡时`);
    }
    addRateRow(l1, "RTX 3090 加速卡", `${sym}${r3090.toFixed(0)} / 卡时`);
    addRateRow(l1, "通用 CPU（含 4GiB/核内存）", `${sym}${cpuRate.toFixed(2)} / 核时`);
    addRateRow(l1, "超配大内存附加", `${sym}${memExtraRate.toFixed(2)} / GiB·时`);
    c1.appendChild(l1);
    c1.appendChild(el("p", "cost-rate-note", "加速卡作业单价已含宿主机配套 CPU 与内存，绝不重复叠加计费。"));
    cols.appendChild(c1);

    // Col 2: Tiered Storage
    const c2 = el("div", "cost-rate-col");
    const c2Head = el("div", "cost-rate-col-head");
    c2Head.appendChild(el("span", "compute-legend-dot is-storage"));
    c2Head.appendChild(el("strong", "", "分层存储（容量 × 时长积分）"));
    c2Head.appendChild(el("span", "badge badge-ok", `冷归档省 ~${Math.round((1 - rCold / rHot) * 100)}%`));
    c2.appendChild(c2Head);
    const l2 = el("ul", "cost-rate-list");
    addRateRow(
      l2,
      "本地高速盘 / NVMe 暂存",
      `${sym}${rLocal.toFixed(2)} / GiB·月 (≈${sym}${Math.round(rLocal * 1024)}/TiB·月)`,
    );
    addRateRow(
      l2,
      "共享热存储池",
      `${sym}${rHot.toFixed(2)} / GiB·月 (≈${sym}${Math.round(rHot * 1024)}/TiB·月)`,
    );
    addRateRow(
      l2,
      "只读冷归档池",
      `${sym}${rCold.toFixed(3)} / GiB·月 (≈${sym}${Math.round(rCold * 1024)}/TiB·月)`,
      true,
    );
    c2.appendChild(l2);
    c2.appendChild(
      el(
        "p",
        "cost-rate-note",
        `按 15 分钟采样精确梯形积分：当天清理或迁入冷归档（成本仅约热池 1/${hotVsColdRatio}），次日起账单斜率即刻下降。`,
      ),
    );
    cols.appendChild(c2);

    // Col 3: LLM Token & Governance Rules
    const c3 = el("div", "cost-rate-col");
    const c3Head = el("div", "cost-rate-col-head");
    c3Head.appendChild(el("span", "compute-legend-dot is-token"));
    c3Head.appendChild(el("strong", "", "大模型 Token 与治理提醒"));
    c3.appendChild(c3Head);
    const l3 = el("ul", "cost-rate-list");
    addRateRow(l3, "大模型网关汇率折算", `1 USD = ${sym}${fx.toFixed(2)}`);
    addRateRow(l3, "低算力空占识别阈值", "显存 ≥15% (或 ≥2G) 且算力 ≤5%");
    addRateRow(l3, "常驻公共推理卡与冷库", "计入课题组公共底座，不摊入个人");
    c3.appendChild(l3);
    c3.appendChild(
      el(
        "p",
        "cost-rate-note",
        "低算力空占折算仅用于量化闲置卡时、方便同侪礼貌协调释放，不在正常卡时费用之外重复加收。",
      ),
    );
    cols.appendChild(c3);

    drawer.appendChild(cols);
    return drawer;
  }

  function renderDailyTrendCard(dailyTrend, sym, hasTokenCost) {
    if (!Array.isArray(dailyTrend) || dailyTrend.length < 2) return null;
    const days = dailyTrend.slice(-14);
    const maxTotal = Math.max(10, ...days.map((d) => Number(d.totalYuan) || 0));
    const fullDays = days.filter((d) => !d.isPartial);
    const avgBase = fullDays.length > 0 ? fullDays : days;
    const avgDaily =
      avgBase.reduce((acc, d) => acc + (Number(d.totalYuan) || 0), 0) / Math.max(1, avgBase.length);
    const peakDay = [...days].sort((a, b) => (Number(b.totalYuan) || 0) - (Number(a.totalYuan) || 0))[0];

    const card = el("div", "cost-trend-card");
    const head = el("div", "cost-trend-head");

    const left = el("div", "cost-trend-title-group");
    left.appendChild(el("strong", "cost-trend-title", `近 ${days.length} 天全员日成本构成趋势`));
    const leg = el("div", "cost-trend-legend");
    const addLeg = (cls, label) => {
      const item = el("span", "compute-kpi-legend-item");
      item.appendChild(el("span", `compute-legend-dot ${cls}`));
      item.appendChild(el("span", "", label));
      leg.appendChild(item);
    };
    addLeg("is-compute", "算力");
    addLeg("is-storage", "存储");
    if (hasTokenCost) addLeg("is-token", "Token");
    const avgLeg = el("span", "compute-kpi-legend-item cost-trend-avg-key", `均值 ${fmtYuan(avgDaily, sym)}/天`);
    leg.appendChild(avgLeg);
    left.appendChild(leg);
    head.appendChild(left);

    const defaultSummaryText = peakDay
      ? `峰值 ${String(peakDay.day || "").slice(5)} (${fmtYuan(peakDay.totalYuan || 0, sym)}) · 悬停柱体查看单日分项`
      : `日均 ${fmtYuan(avgDaily, sym)}/天`;
    const readout = el("div", "cost-trend-readout compute-mono", defaultSummaryText);
    head.appendChild(readout);
    card.appendChild(head);

    // Nice ceiling for Y axis
    const mag = 10 ** Math.floor(Math.log10(maxTotal));
    const norm = maxTotal / mag;
    const niceMult = norm <= 1.2 ? 1.2 : norm <= 1.5 ? 1.5 : norm <= 2 ? 2 : norm <= 3 ? 3 : norm <= 5 ? 5 : norm <= 8 ? 8 : 10;
    const yMax = Math.max(10, niceMult * mag);

    const W = 1240;
    const H = 152;
    const padL = 50;
    const padR = 14;
    const padT = 12;
    const padB = 26;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const baseY = padT + plotH;

    const fmtAxisY = (v) => {
      if (v <= 0) return `${sym}0`;
      if (v >= 10000) return `${sym}${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k`;
      if (v >= 1000) return `${sym}${(v / 1000).toFixed(1)}k`;
      return `${sym}${Math.round(v)}`;
    };

    const svg = svgEl("svg", {
      viewBox: `0 0 ${W} ${H}`,
      class: "cost-trend-svg",
      role: "img",
      "aria-label": `近 ${days.length} 天日成本堆叠柱状趋势图`,
    });

    for (const frac of [0, 0.5, 1]) {
      const gy = baseY - frac * plotH;
      svg.appendChild(
        svgEl("line", {
          x1: padL,
          y1: gy.toFixed(1),
          x2: W - padR,
          y2: gy.toFixed(1),
          class: frac === 0 ? "cost-trend-axis" : "cost-trend-grid",
        }),
      );
      const lbl = svgEl("text", {
        x: padL - 8,
        y: (gy + 3.5).toFixed(1),
        "text-anchor": "end",
        class: "cost-trend-tick",
      });
      lbl.textContent = fmtAxisY(yMax * frac);
      svg.appendChild(lbl);
    }

    if (avgDaily > 0 && avgDaily <= yMax) {
      const avgY = baseY - (avgDaily / yMax) * plotH;
      svg.appendChild(
        svgEl("line", {
          x1: padL,
          y1: avgY.toFixed(1),
          x2: W - padR,
          y2: avgY.toFixed(1),
          class: "cost-trend-avg-line",
        }),
      );
    }

    const slotW = plotW / days.length;
    const barW = Math.min(44, Math.max(14, slotW * 0.54));

    const formatDayReadout = (d) => {
      const parts = [
        `${d.day}${d.isPartial ? " (今日实时)" : ""}`,
        `总计 ${fmtYuan(d.totalYuan || 0, sym)}`,
        `算 ${fmtYuan(d.computeYuan || 0, sym)}`,
        `存 ${fmtYuan(d.storageYuan || 0, sym)}`,
      ];
      if (hasTokenCost) {
        parts.push(`Token ${fmtYuan(d.tokenYuan || 0, sym)}`);
      }
      if ((Number(d.idleWasteYuan) || 0) >= 20) {
        parts.push(`空占 ${fmtYuan(d.idleWasteYuan, sym)}`);
      }
      return parts.join(" · ");
    };

    days.forEach((d, idx) => {
      const cx = padL + slotW * (idx + 0.5);
      const bx = cx - barW / 2;
      const g = svgEl("g", { class: `cost-trend-col ${d.isPartial ? "is-partial" : ""}`.trim() });

      const hoverBg = svgEl("rect", {
        x: (padL + slotW * idx + 1).toFixed(1),
        y: padT,
        width: Math.max(4, slotW - 2).toFixed(1),
        height: plotH,
        rx: 5,
        class: "cost-trend-col-bg",
      });
      g.appendChild(hoverBg);

      const segs = [
        { val: Math.max(0, Number(d.computeYuan) || 0), cls: "is-compute" },
        { val: Math.max(0, Number(d.storageYuan) || 0), cls: "is-storage" },
        ...(hasTokenCost ? [{ val: Math.max(0, Number(d.tokenYuan) || 0), cls: "is-token" }] : []),
      ].filter((s) => s.val > 0);

      let curBottom = baseY;
      segs.forEach((seg, sIdx) => {
        const rawH = (seg.val / yMax) * plotH;
        const h = Math.max(1.8, Math.min(curBottom - padT, rawH));
        const y = curBottom - h;
        const isTop = sIdx === segs.length - 1;
        g.appendChild(
          svgEl("rect", {
            x: bx.toFixed(1),
            y: y.toFixed(1),
            width: barW.toFixed(1),
            height: h.toFixed(1),
            rx: isTop ? 2.5 : 0.8,
            class: `cost-trend-seg ${seg.cls}`,
          }),
        );
        curBottom = y;
      });

      const showTick = days.length <= 10 || idx % 2 === 0 || idx === days.length - 1;
      if (showTick) {
        const xTxt = svgEl("text", {
          x: cx.toFixed(1),
          y: H - 7,
          "text-anchor": "middle",
          class: `cost-trend-xtick ${d.isPartial ? "is-today" : ""}`.trim(),
        });
        xTxt.textContent = d.isPartial ? "今日" : String(d.day || "").slice(5);
        g.appendChild(xTxt);
      }

      const hit = svgEl("rect", {
        x: (padL + slotW * idx).toFixed(1),
        y: padT,
        width: slotW.toFixed(1),
        height: H - padT,
        fill: "transparent",
        tabindex: "0",
        "aria-label": formatDayReadout(d),
        class: "cost-trend-hit",
      });
      const activate = () => {
        readout.textContent = formatDayReadout(d);
        readout.classList.add("is-active");
        g.classList.add("is-hovered");
      };
      const deactivate = () => {
        readout.textContent = defaultSummaryText;
        readout.classList.remove("is-active");
        g.classList.remove("is-hovered");
      };
      hit.addEventListener("mouseenter", activate);
      hit.addEventListener("mouseleave", deactivate);
      hit.addEventListener("focus", activate);
      hit.addEventListener("blur", deactivate);
      g.appendChild(hit);

      svg.appendChild(g);
    });

    card.appendChild(svg);
    return card;
  }

  function renderPublicPoolsSection(pub, sym) {
    const totalMo = Number(pub?.totalMonthlyYuan) || 0;
    if (totalMo <= 0) return null;

    const hotGib = Number(pub.sharedPublicGib) || 0;
    const hotMo = Number(pub.sharedPublicMonthlyYuan) || 0;
    const llmCards = Number(pub.publicLlmCards) || 0;
    const llmMo = Number(pub.publicLlmMonthlyYuan) || 0;
    const archGib = Number(pub.coldArchiveGib) || 0;
    const archMo = Number(pub.coldArchiveMonthlyYuan) || 0;

    const pct = (v) => (totalMo > 0 ? Math.round((v / totalMo) * 100) : 0);
    const items = Array.isArray(pub.items) ? pub.items : [];

    const groups = [
      {
        id: "shared_public",
        title: "公共热池数据",
        cls: "is-hot",
        metric: fmtStorageGib(hotGib),
        monthly: hotMo,
        pctVal: pct(hotMo),
        desc: "原始测序/影像与公共数据集，占高速热池，单价约为冷归档的 10 倍；结题原始数据建议迁入冷归档。",
        rows: items.filter((it) => it.category === "shared_public"),
      },
      {
        id: "public_llm",
        title: "常驻公共推理",
        cls: "is-llm",
        metric: `${llmCards} 卡`,
        monthly: llmMo,
        pctVal: pct(llmMo),
        desc: "全天候常驻公共大模型推理卡，全员共享调用，不重复计入个人卡时。",
        rows: items.filter((it) => it.category === "public_llm"),
      },
      {
        id: "cold_archive",
        title: "历史冷归档库",
        cls: "is-cold",
        metric: fmtStorageGib(archGib),
        monthly: archMo,
        pctVal: pct(archMo),
        desc: "只读大容量冷库留底，同等容量月成本仅约为热池 1/10，适合长期保存。",
        rows: items.filter((it) => it.category === "cold_archive"),
      },
    ].filter((g) => g.monthly > 0 || g.rows.length > 0);

    const det = document.createElement("details");
    det.className = "compute-public-pools";
    det.open = publicPoolsOpen;
    det.addEventListener("toggle", () => {
      publicPoolsOpen = det.open;
    });

    const summ = document.createElement("summary");

    const summLeft = el("span", "compute-pub-summ-left");
    summLeft.appendChild(el("strong", "", "课题组公共底座"));
    summLeft.appendChild(el("span", "compute-pub-summ-note", "（全员共享，不计入个人账单）"));
    summLeft.appendChild(el("span", "compute-pub-summ-val compute-mono", `月折算 ${fmtYuan(totalMo, sym)}/月`));
    summ.appendChild(summLeft);

    const summRight = el("span", "compute-pub-summ-chips");
    for (const g of groups) {
      const chip = el("span", "compute-pub-chip");
      chip.appendChild(el("span", `compute-legend-dot ${g.cls}`));
      chip.appendChild(el("span", "", `${g.title} ${g.metric} (${g.pctVal}%)`));
      summRight.appendChild(chip);
    }
    summ.appendChild(summRight);
    det.appendChild(summ);

    const body = el("div", "compute-pub-body");
    body.appendChild(
      makeSplitBar(
        groups.map((g) => ({ value: g.monthly, cls: g.cls, title: g.title })),
        "compute-split-bar compute-pub-bar",
        `公共底座成本占比：${groups.map((g) => `${g.title} ${g.pctVal}%`).join("，")}`,
      ),
    );

    const grid = el("div", "compute-pub-groups");
    for (const g of groups) {
      const col = el("div", "compute-pub-col");
      const head = el("div", "compute-pub-col-head");
      const labelWrap = el("div", "compute-pub-col-title");
      labelWrap.appendChild(el("span", `compute-legend-dot ${g.cls}`));
      labelWrap.appendChild(el("strong", "", g.title));
      head.appendChild(labelWrap);
      head.appendChild(el("span", "compute-pub-col-pct compute-mono", `占 ${g.pctVal}%`));
      col.appendChild(head);

      const stat = el("div", "compute-pub-col-stat compute-mono");
      stat.appendChild(el("strong", "", g.metric));
      stat.appendChild(el("span", "", `· ${fmtYuan(g.monthly, sym)}/月`));
      col.appendChild(stat);

      col.appendChild(el("p", "compute-pub-desc", g.desc));

      if (g.rows.length > 0) {
        const list = el("ul", "compute-pub-list");
        for (const r of g.rows) {
          const li = el("li", "compute-pub-row");
          const cleanName = cleanPublicItemLabel(r.label || r.id);
          li.appendChild(el("span", "compute-pub-label", cleanName));
          const valStr =
            typeof r.usedGib === "number"
              ? `${fmtStorageGib(r.usedGib)} · ${fmtYuan(r.monthlyYuan || 0, sym)}/月`
              : `${r.cards || 0} 卡 · ${fmtYuan(r.monthlyYuan || 0, sym)}/月`;
          li.appendChild(el("span", "compute-pub-meta compute-mono", valStr));
          list.appendChild(li);
        }
        col.appendChild(list);
      }
      grid.appendChild(col);
    }
    body.appendChild(grid);
    det.appendChild(body);
    return det;
  }

  function renderMemberDetailDrawer(u, ub, parts, winLbl, sym, cloudCost, hasCost, hasTokenCost, colCount) {
    const trDet = el("tr", "cost-detail-row");
    const tdDet = document.createElement("td");
    tdDet.colSpan = colCount;

    const rates = cloudCost?.rates || {};
    const gpuRates = rates.gpuHour || {};
    const storRates = rates.storageGibMonth || {};
    const hotRate = Number(storRates.shared_hot) || 0.35;
    const coldRate = Number(storRates.cold_archive) || 0.033;
    const fx = Number(rates.tokenUsdToCny) || 7.2;

    const wrap = el("div", "cost-detail-panel");

    // Panel 1: Compute & Job Breakdown
    const p1 = el("div", "cost-detail-col");
    const p1Head = el("div", "cost-detail-head");
    p1Head.appendChild(el("span", "compute-legend-dot is-compute"));
    p1Head.appendChild(el("strong", "", `${winLbl}算力与作业明细`));
    if (hasCost && Number(ub?.dailyAvgYuan) > 0) {
      p1Head.appendChild(el("span", "cost-detail-tag compute-mono", `全项日均 ${fmtYuan(ub.dailyAvgYuan, sym)}/天`));
    }
    p1.appendChild(p1Head);

    const kv1 = el("div", "cost-detail-kv");
    const addKv = (container, k, v, warn = false) => {
      const r = el("div", `cost-detail-kv-row ${warn ? "is-warn" : ""}`.trim());
      r.appendChild(el("span", "cost-detail-k", k));
      r.appendChild(el("strong", "cost-detail-v compute-mono", v));
      container.appendChild(r);
    };

    const byModel = ub?.gpuHoursByModel && typeof ub.gpuHoursByModel === "object" ? ub.gpuHoursByModel : {};
    const modelEntries = Object.entries(byModel)
      .map(([k, v]) => [k, Number(v) || 0])
      .filter(([, v]) => v >= 0.02)
      .sort((a, b) => b[1] - a[1]);

    for (const [mk, mh] of modelEntries) {
      const unitR = Number(gpuRates[mk] ?? gpuRates.default ?? 18);
      addKv(
        kv1,
        `${GPU_MODEL_LABELS[mk] || mk.toUpperCase()} 加速卡时`,
        `${fmtHours(mh)} h · ≈${fmtYuan(mh * unitR, sym)}`,
      );
    }
    const nonSlurmH = Number(ub?.nonSlurmGpuHours) || 0;
    if (nonSlurmH >= 0.1) {
      addKv(kv1, "其中非调度直占卡时", `${fmtHours(nonSlurmH)} h`);
    }
    const cpuH = Number(ub?.cpuCoreHours) || 0;
    const cpuY = Number(ub?.cpuYuan) || 0;
    if (cpuH >= 0.1 || cpuY >= 0.05) {
      const extraMemH = Number(ub?.memExtraGbHours) || 0;
      addKv(
        kv1,
        "通用 CPU 核时",
        `${fmtHours(cpuH)} 核时${extraMemH >= 1 ? ` (+${fmtHours(extraMemH)}G·h超配内存)` : ""} · ${fmtYuan(cpuY, sym)}`,
      );
    }
    addKv(kv1, `${winLbl}计量作业数`, `${Number(ub?.jobsCount) || 0} 笔`);
    if ((Number(ub?.idleGpuHours) || 0) >= 0.2) {
      addKv(
        kv1,
        "低算力占显存累计",
        `${(Number(ub.idleGpuHours) || 0).toFixed(1)} 卡时 (折算 ${fmtYuan(ub.idleGpuWasteYuan || 0, sym)})`,
        true,
      );
    }
    if (modelEntries.length === 0 && cpuH < 0.1) {
      p1.appendChild(el("p", "cost-detail-empty", `本统计周期（${winLbl}）无算力作业记录。`));
    }
    p1.appendChild(kv1);
    wrap.appendChild(p1);

    // Panel 2: Full Storage Breakdown & Cold Archive Savings Calculator
    const p2 = el("div", "cost-detail-col");
    const p2Head = el("div", "cost-detail-head");
    p2Head.appendChild(el("span", "compute-legend-dot is-storage"));
    p2Head.appendChild(el("strong", "", "全量在盘目录与归档测算"));
    if (Number(ub?.storageTibDays) > 0) {
      p2Head.appendChild(el("span", "cost-detail-tag compute-mono", `积分 ${Number(ub.storageTibDays).toFixed(2)} TiB·天`));
    }
    p2.appendChild(p2Head);

    const storItems = Array.isArray(u.storageBreakdown)
      ? [...u.storageBreakdown].filter((it) => Number(it?.usedGib) > 0).sort((a, b) => (b.usedGib || 0) - (a.usedGib || 0))
      : [];
    const totalGib = Math.max(0.1, Number(u.storageUsedGib) || 0);

    if (storItems.length > 0) {
      const volList = el("div", "cost-detail-vols");
      for (const item of storItems) {
        const gib = Number(item.usedGib) || 0;
        const sharePct = Math.min(100, Math.round((gib / totalGib) * 100));
        const volDisp = parseStorageVolumeDisplay(item.label, item.mount);
        const vRow = el("div", "cost-detail-vol-item");
        const vTop = el("div", "cost-detail-vol-top");
        vTop.appendChild(el("span", "cost-detail-vol-name", volDisp.fullLabel || "存储目录"));
        vTop.appendChild(el("strong", "compute-mono", `${fmtStorageGib(gib)} (${sharePct}%)`));
        vRow.appendChild(vTop);
        const vBar = el("div", "cap-bar");
        const vFill = el("div", "cap-fill is-storage");
        vFill.style.width = `${Math.max(3, sharePct)}%`;
        vBar.appendChild(vFill);
        vRow.appendChild(vBar);
        volList.appendChild(vRow);
      }
      p2.appendChild(volList);

      if (totalGib >= 1024 && hotRate > coldRate) {
        const saveHalfMo = 0.5 * totalGib * (hotRate - coldRate);
        if (saveHalfMo >= 100) {
          p2.appendChild(
            el(
              "div",
              "cost-detail-tip is-ok",
              `省钱测算：若将 50% 完结冷数据（约 ${fmtStorageGib(totalGib * 0.5)}）迁入只读冷归档池，月折算可立减 ≈${fmtYuan(saveHalfMo, sym)}/月。`,
            ),
          );
        }
      }
    } else {
      p2.appendChild(el("p", "cost-detail-empty", "当前未检出个人热池或本地暂存盘占用。"));
    }
    wrap.appendChild(p2);

    // Panel 3: Live Compute Slots, Active Hosts & LLM Gateway Breakdown
    const p3 = el("div", "cost-detail-col");
    const p3Head = el("div", "cost-detail-head");
    p3Head.appendChild(el("span", `compute-legend-dot ${hasTokenCost ? "is-token" : "is-compute"}`));
    p3Head.appendChild(el("strong", "", "实时卡槽状态与大模型调用"));
    p3.appendChild(p3Head);

    const liveSlots = Array.isArray(u.liveGpuSlots) ? u.liveGpuSlots : [];
    const activeHosts = Array.isArray(u.activeHosts) ? u.activeHosts : [];
    if (liveSlots.length > 0) {
      const slotList = el("div", "cost-detail-slots");
      for (const sl of liveSlots.slice(0, 6)) {
        const chip = el(
          "div",
          `cost-detail-slot ${sl.isHold ? "is-hold" : ""}`.trim(),
        );
        chip.appendChild(
          el("strong", "compute-mono", `${sl.host || "节点"} · ${sl.slot}`),
        );
        chip.appendChild(
          el(
            "span",
            "compute-mono",
            `${sl.vramGib}G · 算力 ${Number(sl.utilPct || 0).toFixed(0)}%${sl.isHold ? " · 建议释放" : ""}`,
          ),
        );
        slotList.appendChild(chip);
      }
      if (liveSlots.length > 6) {
        slotList.appendChild(el("div", "compute-mono-sub", `另有 ${liveSlots.length - 6} 张活跃卡槽在跑`));
      }
      p3.appendChild(slotList);
    } else if (activeHosts.length > 0) {
      const kvLive = el("div", "cost-detail-kv");
      addKv(kvLive, "当前活跃节点", activeHosts.join("、"));
      if (u.topCommand) addKv(kvLive, "当前主进程", String(u.topCommand));
      if ((u.cpuCoresUsed || 0) >= 0.1) {
        addKv(kvLive, "实时 CPU / 内存", `${Number(u.cpuCoresUsed || 0).toFixed(1)} 核 / ${Number(u.memUsedGib || 0).toFixed(1)} GiB`);
      }
      p3.appendChild(kvLive);
    }

    if (hasTokenCost) {
      const kvTok = el("div", "cost-detail-kv");
      const tokVol = Number(ub?.tokenTotalTokens) || 0;
      const tokReqs = Number(ub?.tokenRequests) || 0;
      const tokUsd = Number(ub?.tokenUsd) || 0;
      const tokY = Number(ub?.tokenYuan) || 0;
      if (tokVol > 0 || tokReqs > 0 || tokY > 0) {
        addKv(kvTok, `${winLbl} Token 总吞吐`, `${fmtTokenCount(tokVol)} (${tokVol.toLocaleString("en-US")})`);
        addKv(kvTok, "API 调用请求数", `${tokReqs.toLocaleString("en-US")} 次`);
        addKv(kvTok, "网关账单折算", `${fmtUsd(tokUsd)} × ${fx.toFixed(2)} = ${fmtYuan(tokY, sym)}`);
      } else {
        addKv(kvTok, "大模型 API 网关", ub?.tokenLinked ? "已绑定实名账号（本周期 0 调用）" : "暂未产生网关调用");
      }
      p3.appendChild(kvTok);
    } else if (liveSlots.length === 0 && activeHosts.length === 0) {
      p3.appendChild(
        el(
          "p",
          "cost-detail-empty",
          parts.isDormant
            ? "休眠待归档账号：建议联系管理员将完结课题目录封存至只读冷归档池。"
            : "当前时刻无活跃在跑计算进程。",
        ),
      );
    }

    wrap.appendChild(p3);
    tdDet.appendChild(wrap);
    trDet.appendChild(tdDet);
    return trDet;
  }

  function renderSection({ users, cloudCost, rootEl, onRerender, showHeading = true, viewerUsername = "" }) {
    const wrapper = el("div", "cost-sections-stack");

    const rateDrawerEl = renderRateDrawer(cloudCost, cloudCost?.currencySymbol || "¥", onRerender);
    if (rateDrawerEl) {
      wrapper.appendChild(rateDrawerEl);
    }

    const sec = el("section", "compute-card cost-main-card");
    if (showHeading) {
      const head = el("div", "compute-sec-head");
      const titleWrap = el("div", "");
      const titleEl = el("h3", "section-title", "全员资源占用与云计算成本台账");
      titleEl.id = "compute-ledger-heading";
      titleWrap.appendChild(titleEl);
      titleWrap.appendChild(
        el(
          "p",
          "compute-sec-sub",
          "面向全员公开透明：先看总账（钱），再按「算力 → 存储 → Token」顺次查看真实用量，点击任意成员行可展开分项明细。",
        ),
      );
      head.appendChild(titleWrap);
      sec.appendChild(head);
    } else {
      const srTitle = el("h2", "compute-sr-only", "全员资源占用与云计算成本台账");
      srTitle.id = "compute-ledger-heading";
      sec.appendChild(srTitle);
    }

    if (!Array.isArray(users) || users.length === 0) {
      sec.appendChild(el("div", "alert-empty", "当前快照暂无成员级算力与存储归因明细"));
      wrapper.appendChild(sec);
      return wrapper;
    }

    const windowsObj = cloudCost?.windows || null;
    const hasCost = Boolean(windowsObj && (windowsObj[costWindow] || windowsObj[cloudCost?.defaultWindow || "7d"]));
    const activeWinKey = hasCost
      ? windowsObj[costWindow]
        ? costWindow
        : cloudCost?.defaultWindow || "7d"
      : "7d";
    const activeWin = hasCost ? windowsObj[activeWinKey] : null;
    const sym = cloudCost?.currencySymbol || "¥";

    const getBilling = (u) => {
      if (!hasCost) return null;
      const fromEntry = u?.billing?.[activeWinKey];
      if (fromEntry && typeof fromEntry === "object") return fromEntry;
      const uid = u?.userId || u?.user;
      return activeWin?.byUser?.[uid] || null;
    };

    const hasTokenCost = Boolean(
      hasCost &&
        ((Number(activeWin?.summary?.tokenYuan) || 0) > 0 ||
          (Number(activeWin?.summary?.tokenRequests) || 0) > 0 ||
          (Number(activeWin?.summary?.tokenTotalTokens) || 0) > 0 ||
          users.some((u) => {
            const b = getBilling(u);
            return (
              (Number(b?.tokenYuan) || 0) > 0 ||
              (Number(b?.tokenRequests) || 0) > 0 ||
              (Number(b?.tokenTotalTokens) || 0) > 0 ||
              b?.tokenLinked === true
            );
          })),
    );

    const hasAnyTokenVolume = Boolean(
      hasTokenCost &&
        ((Number(activeWin?.summary?.tokenTotalTokens) || 0) > 0 ||
          users.some((u) => (Number(getBilling(u)?.tokenTotalTokens) || 0) > 0)),
    );

    const effectiveSortBy = !hasCost && userSortBy === "cost"
      ? "compute"
      : !hasTokenCost && userSortBy === "token"
        ? hasCost
          ? "cost"
          : "compute"
        : userSortBy;

    const classifyTierBucket = (u) => {
      const p = getUserDisplayParts(u);
      if (p.tier === "collab_trusted" || p.roleTag === "联合课题") return "collab_trusted";
      if (p.tier === "collab_ext" || p.roleTag === "非本组课题") return "collab_ext";
      return "internal";
    };
    const isUserIdleHold = (u) => {
      const b = getBilling(u);
      return (Number(b?.idleGpuWasteYuan) || 0) >= 50 || (Number(u?.liveHoldCards) || 0) > 0;
    };
    const isUserQuotaWarn = (u) => (Number(u?.storageQuota?.usedPct) || 0) >= 80;

    const activeCount = users.filter(
      (u) => (u.aiCardCount || 0) > 0 || (u.aiVramUsedGib || 0) > 0 || (u.cpuCoresUsed || 0) >= 0.05,
    ).length;
    const idleWasteCount = users.filter(isUserIdleHold).length;
    const quotaWarnCount = users.filter(isUserQuotaWarn).length;
    const dormantCount = users.filter((u) => getUserDisplayParts(u).isDormant).length;

    // 1. Personal Spotlight Card ("我的账单")
    const viewerKey = String(viewerUsername || "").trim().toLowerCase();
    if (hasCost && viewerKey) {
      const rankedAll = [...users].sort((a, b) => {
        const ba = getBilling(a);
        const bb = getBilling(b);
        return (
          (Number(bb?.totalYuan) || 0) - (Number(ba?.totalYuan) || 0) ||
          (Number(bb?.storageMonthlyYuan) || 0) - (Number(ba?.storageMonthlyYuan) || 0)
        );
      });
      const myIdx = rankedAll.findIndex((u) => {
        const p = getUserDisplayParts(u);
        return p.userId.toLowerCase() === viewerKey || String(u?.user || "").trim().toLowerCase() === viewerKey;
      });
      if (myIdx >= 0) {
        const me = rankedAll[myIdx];
        const mp = getUserDisplayParts(me);
        const myRowKey = (mp.userId || viewerKey).toLowerCase();
        const mb = getBilling(me) || {};
        const myTot = Number(mb.totalYuan) || 0;
        const myDaily = Number(mb.dailyAvgYuan) || 0;
        const myComp = (Number(mb.cpuYuan) || 0) + (Number(mb.gpuYuan) || 0);
        const myGpuH = Number(mb.gpuHoursTotal) || 0;
        const myCpuH = Number(mb.cpuCoreHours) || 0;
        const myStor = Number(mb.storageYuan) || 0;
        const myStorMo = Number(mb.storageMonthlyYuan) || 0;
        const myTok = Number(mb.tokenYuan) || 0;
        const myTokVol = Number(mb.tokenTotalTokens) || 0;
        const myTokReqs = Number(mb.tokenRequests) || 0;
        const myWaste = Number(mb.idleGpuWasteYuan) || 0;
        const myWasteH = Number(mb.idleGpuHours) || 0;
        const myLiveHold = Number(me.liveHoldCards) || 0;
        const sq = me.storageQuota && typeof me.storageQuota === "object" ? me.storageQuota : null;
        const sqPct = Number(sq?.usedPct) || 0;

        const myCard = el("div", "compute-my-card cost-my-spotlight");
        const myTop = el("div", "compute-my-top");
        const myWho = el("div", "compute-my-who");
        myWho.appendChild(el("span", "badge badge-accent", "我的账单"));
        myWho.appendChild(el("strong", "cost-my-name", `${mp.displayName} (${mp.userId})`));
        myWho.appendChild(
          el("span", "badge badge-neutral", `${fmtWindowLabel(activeWinKey)} #${myIdx + 1} / ${rankedAll.length}`),
        );
        const myDelta = renderDeltaBadge(mb.vs30dPct, false);
        if (myDelta) myWho.appendChild(myDelta);
        myTop.appendChild(myWho);

        const locateBtn = el("button", "btn btn-sm cost-locate-self-btn", "定位我的明细 ↓");
        locateBtn.type = "button";
        locateBtn.addEventListener("click", () => {
          userFilter = "all";
          userSearch = "";
          showAllUsers = true;
          expandedUsers.add(myRowKey);
          pendingScrollToUser = myRowKey;
          syncUrlState();
          if (onRerender) onRerender();
        });
        myTop.appendChild(locateBtn);
        myCard.appendChild(myTop);

        const myGrid = el("div", "cost-my-grid");

        const t1 = el("div", "cost-my-tile");
        t1.appendChild(el("span", "cost-my-tile-lbl", `${fmtWindowLabel(activeWinKey)}总成本`));
        t1.appendChild(el("strong", "cost-my-tile-val compute-mono", fmtYuan(myTot, sym)));
        t1.appendChild(
          makeSplitBar(
            [
              { value: myComp, cls: "is-compute", title: "算力" },
              { value: myStor, cls: "is-storage", title: "存储" },
              ...(hasTokenCost ? [{ value: myTok, cls: "is-token", title: "Token" }] : []),
            ],
            "compute-split-bar cost-my-bar",
          ),
        );
        t1.appendChild(el("span", "cost-my-tile-sub compute-mono", `日均 ${fmtYuan(myDaily, sym)}/天`));
        myGrid.appendChild(t1);

        const t2 = el("div", "cost-my-tile");
        t2.appendChild(el("span", "cost-my-tile-lbl", "算力折算与卡时"));
        t2.appendChild(el("strong", "cost-my-tile-val compute-mono", fmtYuan(myComp, sym)));
        const compSub =
          myGpuH > 0 && myCpuH > 0
            ? `${fmtHours(myGpuH)} 卡时 · ${fmtHours(myCpuH)} 核时`
            : myGpuH > 0
              ? `${fmtHours(myGpuH)} 卡时 (${Number(mb.jobsCount) || 0} 笔作业)`
              : myCpuH > 0
                ? `${fmtHours(myCpuH)} 核时 (${Number(mb.jobsCount) || 0} 笔作业)`
                : "本周期无算力作业";
        t2.appendChild(el("span", "cost-my-tile-sub compute-mono", compSub));
        myGrid.appendChild(t2);

        const t3 = el("div", "cost-my-tile");
        t3.appendChild(el("span", "cost-my-tile-lbl", "在盘容量与月折算"));
        t3.appendChild(el("strong", "cost-my-tile-val compute-mono", fmtStorageGib(me.storageUsedGib ?? 0)));
        t3.appendChild(
          el(
            "span",
            "cost-my-tile-sub compute-mono",
            sq && Number(sq.quotaGib) > 0
              ? `配额 ${sqPct.toFixed(1)}% (${fmtStorageGib(sq.usedGib)}/${fmtStorageGib(sq.quotaGib)})`
              : `月折算 ≈${fmtYuan(myStorMo, sym)}/月`,
          ),
        );
        myGrid.appendChild(t3);

        const t4 = el("div", "cost-my-tile");
        if (hasTokenCost) {
          t4.appendChild(el("span", "cost-my-tile-lbl", "大模型 Token 与健康"));
          t4.appendChild(el("strong", "cost-my-tile-val compute-mono", fmtYuan(myTok, sym)));
          const tokSub =
            myTokVol > 0
              ? `${fmtTokenCount(myTokVol)} tok · ${fmtCompactCount(myTokReqs)} 次`
              : myWaste >= 20
                ? `低算占卡 ${myWasteH.toFixed(1)}h (${fmtYuan(myWaste, sym)})`
                : "用机节奏健康 ✓";
          t4.appendChild(el("span", "cost-my-tile-sub compute-mono", tokSub));
        } else {
          t4.appendChild(el("span", "cost-my-tile-lbl", "用机与占卡健康度"));
          t4.appendChild(
            el(
              "strong",
              "cost-my-tile-val compute-mono",
              myWaste >= 20 ? `空占 ${myWasteH.toFixed(1)}h` : "节奏良好 ✓",
            ),
          );
          t4.appendChild(
            el(
              "span",
              "cost-my-tile-sub",
              myWaste >= 20 ? `折算 ${fmtYuan(myWaste, sym)} 可优化` : "无显著低算力空占卡",
            ),
          );
        }
        myGrid.appendChild(t4);
        myCard.appendChild(myGrid);

        let advice = "";
        let adviceTone = "";
        if (myLiveHold > 0) {
          advice = `当前实时检测到 ${myLiveHold} 张加速卡处于低算力占显存状态（算力 ≤5%），如训练/调试已暂停建议及时释放卡位。`;
          adviceTone = "is-warn";
        } else if (sq && sqPct >= 80) {
          advice = `共享池个人配额已使用 ${sqPct.toFixed(1)}%，建议清理临时中间权重或将完结课题申请转入只读冷归档池。`;
          adviceTone = "is-warn";
        } else if (myWaste >= 50) {
          advice = `本周期累计 ${myWasteH.toFixed(1)} 卡时低算力占显存（折算 ${fmtYuan(myWaste, sym)}），任务结束后及时退出交互会话可显著降低空占。`;
          adviceTone = "is-warn";
        } else if (myStorMo >= 2000) {
          advice = `当前热池占盘月折算约 ${fmtYuan(myStorMo, sym)}/月；不再频繁改写的完结数据转入只读冷归档后，同等容量成本可降约 90%。`;
          adviceTone = "is-info";
        }
        if (advice) {
          myCard.appendChild(el("div", `cost-my-advice-banner ${adviceTone}`.trim(), advice));
        }
        sec.appendChild(myCard);
      }
    }

    // 2. Swiss Bento KPI Strip + 14-Day Trend Chart + Tier Proportion Cards + Public Pools
    if (hasCost && activeWin?.summary) {
      const sum = activeWin.summary;
      const strip = el("div", "compute-cost-strip cost-bento-strip");
      const grandCost = Number(sum.personalTotalYuan) || 0;
      const compCost = (Number(sum.cpuYuan) || 0) + (Number(sum.gpuYuan) || 0);
      const storCost = Number(sum.storageYuan) || 0;
      const tokCost = Number(sum.tokenYuan) || 0;
      const totGpuH =
        Number(sum.gpuHoursTotal) ||
        users.reduce((acc, u) => acc + (Number(getBilling(u)?.gpuHoursTotal) || 0), 0);
      const totCpuH =
        Number(sum.cpuCoreHours) ||
        users.reduce((acc, u) => acc + (Number(getBilling(u)?.cpuCoreHours) || 0), 0);
      const totStorGib = users.reduce((acc, u) => acc + (Number(u?.storageUsedGib) || 0), 0);
      const totTokVol =
        Number(sum.tokenTotalTokens) ||
        users.reduce((acc, u) => acc + (Number(getBilling(u)?.tokenTotalTokens) || 0), 0);
      const totTokReqs = Number(sum.tokenRequests) || 0;
      const effDays = Math.max(0.25, Number(activeWin.activeSpanDays || activeWin.effectiveDays) || 7);
      const dailyAvg = Number(sum.dailyAvgYuan) || grandCost / effDays;

      const sharePct = (v) => (grandCost > 0 ? `${Math.round((v / grandCost) * 100)}%` : "0%");

      // KPI 1: Total Cost + Daily Run-Rate + 3-Axis Split
      const k1 = el("div", "compute-cost-kpi cost-bento-kpi");
      const k1Top = el("div", "cost-kpi-top");
      k1Top.appendChild(el("div", "compute-cost-kpi-label", `${fmtWindowLabel(activeWinKey)}全员总成本`));
      const sumDelta = renderDeltaBadge(sum.vs30dPct, true);
      if (sumDelta) {
        k1Top.appendChild(sumDelta);
      } else {
        k1Top.appendChild(el("span", "cost-kpi-pill compute-mono", `日均 ${fmtYuan(dailyAvg, sym)}`));
      }
      k1.appendChild(k1Top);

      const k1ValRow = el("div", "cost-kpi-val-row");
      k1ValRow.appendChild(el("div", "compute-cost-kpi-val cost-kpi-hero-val", fmtYuan(grandCost, sym)));
      if (sumDelta) {
        k1ValRow.appendChild(el("span", "compute-mono-sub", `日均 ${fmtYuan(dailyAvg, sym)}/天`));
      }
      k1.appendChild(k1ValRow);

      const costBarParts = [
        { value: compCost, cls: "is-compute", title: "算力" },
        { value: storCost, cls: "is-storage", title: "存储" },
        ...(hasTokenCost ? [{ value: tokCost, cls: "is-token", title: "Token" }] : []),
      ];
      k1.appendChild(makeSplitBar(costBarParts, "compute-split-bar compute-kpi-bar"));

      const k1Sub = el("div", "compute-cost-kpi-sub compute-kpi-legend");
      const addLegendItem = (cls, text) => {
        const sp = el("span", "compute-kpi-legend-item");
        sp.appendChild(el("span", `compute-legend-dot ${cls}`));
        sp.appendChild(el("span", "", text));
        k1Sub.appendChild(sp);
      };
      addLegendItem("is-compute", `算 ${fmtYuan(compCost, sym)} (${sharePct(compCost)})`);
      addLegendItem("is-storage", `存 ${fmtYuan(storCost, sym)} (${sharePct(storCost)})`);
      if (hasTokenCost) {
        addLegendItem("is-token", `Token ${fmtYuan(tokCost, sym)} (${sharePct(tokCost)})`);
      }
      k1.appendChild(k1Sub);
      strip.appendChild(k1);

      // KPI 2: Physical Compute & LLM Throughput
      const k2 = el("div", "compute-cost-kpi cost-bento-kpi");
      const k2Top = el("div", "cost-kpi-top");
      k2Top.appendChild(el("div", "compute-cost-kpi-label", `${fmtWindowLabel(activeWinKey)}算力与模型吞吐`));
      k2Top.appendChild(
        el("span", "cost-kpi-pill compute-mono", `活跃 ${sum.activeBilledUsers || activeCount} 人`),
      );
      k2.appendChild(k2Top);

      const k2Main = hasTokenCost && totTokVol > 0
        ? `${fmtHours(totGpuH)} 卡时 · ${fmtTokenCount(totTokVol)} tok`
        : `${fmtHours(totGpuH)} 卡时 · ${fmtHours(totCpuH)} 核时`;
      k2.appendChild(el("div", "compute-cost-kpi-val compute-kpi-val-sm", k2Main));
      k2.appendChild(
        el(
          "div",
          "compute-cost-kpi-sub",
          hasTokenCost
            ? `CPU ${fmtHours(totCpuH)} 核时 · 大模型调用 ${fmtCompactCount(totTokReqs)} 次 (${sum.tokenBilledUsers || 0} 人)`
            : `加速卡 ${fmtHours(totGpuH)} 卡时 · CPU ${fmtHours(totCpuH)} 核时 · 在盘 ${fmtStorageGib(totStorGib)}`,
        ),
      );
      strip.appendChild(k2);

      // KPI 3: Actionable Idle GPU Hold Governance Card (clickable filter!)
      const wasteYuan = Number(sum.idleGpuWasteYuan) || 0;
      const wasteHours = Number(sum.idleGpuHours) || 0;
      const gpuYuanTotal = Math.max(1, Number(sum.gpuYuan) || 0);
      const wasteSharePct = Number(sum.gpuYuan) > 0 ? Math.min(100, (wasteYuan / gpuYuanTotal) * 100) : 0;
      const isIdleFilterOn = userFilter === "idle_waste";

      const k3 = el(
        "button",
        `compute-cost-kpi cost-bento-kpi cost-kpi-action ${isIdleFilterOn ? "is-active" : ""}`.trim(),
      );
      k3.type = "button";
      k3.setAttribute("aria-pressed", isIdleFilterOn ? "true" : "false");
      k3.title = "点击筛选存在低算力空占卡的成员";
      k3.addEventListener("click", () => {
        userFilter = isIdleFilterOn ? "all" : "idle_waste";
        syncUrlState();
        if (onRerender) onRerender();
      });

      const k3Top = el("div", "cost-kpi-top");
      k3Top.appendChild(el("div", "compute-cost-kpi-label", "低算力空占卡提醒"));
      if (wasteSharePct >= 1) {
        k3Top.appendChild(
          el(
            "span",
            `cost-kpi-pill compute-mono ${wasteSharePct >= 15 ? "is-warn" : ""}`.trim(),
            `占卡费 ${wasteSharePct.toFixed(0)}%`,
          ),
        );
      }
      k3.appendChild(k3Top);
      k3.appendChild(el("div", "compute-cost-kpi-val", fmtYuan(wasteYuan, sym)));
      k3.appendChild(
        el(
          "div",
          "compute-cost-kpi-sub",
          wasteHours > 0
            ? `累计 ${wasteHours.toFixed(1)} 卡时低算力占显存 · ${isIdleFilterOn ? "已筛空占成员 ✕" : `筛选 ${idleWasteCount} 人 →`}`
            : "当前周期无显著低算力空占卡",
        ),
      );
      strip.appendChild(k3);

      // KPI 4: Personal Storage Scale & Monthly Run-Rate
      const k4 = el("div", "compute-cost-kpi cost-bento-kpi");
      const k4Top = el("div", "cost-kpi-top");
      k4Top.appendChild(el("div", "compute-cost-kpi-label", "个人在盘规模与月折算"));
      k4Top.appendChild(el("span", "cost-kpi-pill compute-mono", fmtStorageGib(totStorGib)));
      k4.appendChild(k4Top);
      k4.appendChild(el("div", "compute-cost-kpi-val", `${fmtYuan(sum.storageMonthlyYuan || 0, sym)}/月`));
      const trkDays = Number(activeWin.storageTrackedDays) || 0;
      const winEffDays = Number(activeWin.effectiveDays) || 0;
      k4.appendChild(
        el(
          "div",
          "compute-cost-kpi-sub",
          `在册计费 ${sum.totalBilledUsers || users.length} 人 · 实采 ${trkDays.toFixed(1)} / ${winEffDays.toFixed(1)} 天`,
        ),
      );
      strip.appendChild(k4);
      sec.appendChild(strip);

      // 14-Day Stacked Daily Cost Trend Visual
      const trendEl = renderDailyTrendCard(cloudCost?.dailyTrend, sym, hasTokenCost);
      if (trendEl) {
        sec.appendChild(trendEl);
      }

      // 3-Tier Cost Attribution Strip (Interactive Filter Cards)
      const tierStats = {
        internal: { id: "internal", label: "课题组成员", users: 0, total: 0, storMo: 0, cls: "is-internal" },
        collab_trusted: { id: "collab_trusted", label: "联合课题合作者", users: 0, total: 0, storMo: 0, cls: "is-trusted" },
        collab_ext: { id: "collab_ext", label: "非本组课题成员", users: 0, total: 0, storMo: 0, cls: "is-ext" },
      };
      for (const u of users) {
        const bk = classifyTierBucket(u);
        const ub = getBilling(u);
        tierStats[bk].users += 1;
        tierStats[bk].total += Number(ub?.totalYuan) || 0;
        tierStats[bk].storMo += Number(ub?.storageMonthlyYuan) || 0;
      }
      const tierGrand = tierStats.internal.total + tierStats.collab_trusted.total + tierStats.collab_ext.total;
      if (tierGrand > 0) {
        const tierStrip = el("div", "compute-tier-strip");
        const barTrack = el("div", "compute-tier-bar");
        barTrack.setAttribute("aria-hidden", "true");
        const chipsWrap = el("div", "compute-tier-chips");
        for (const tk of ["internal", "collab_trusted", "collab_ext"]) {
          const ts = tierStats[tk];
          const pct = (ts.total / tierGrand) * 100;
          if (pct > 0) {
            const seg = el("span", `compute-tier-seg ${ts.cls}`);
            seg.style.width = `${Math.max(1.5, pct).toFixed(2)}%`;
            seg.title = `${ts.label}：${fmtYuan(ts.total, sym)} (${pct.toFixed(1)}%)`;
            barTrack.appendChild(seg);
          }
          const isSelected = userFilter === ts.id;
          const chip = el("button", `compute-tier-chip ${ts.cls} ${isSelected ? "is-active" : ""}`);
          chip.type = "button";
          chip.setAttribute("aria-pressed", isSelected ? "true" : "false");
          chip.title = isSelected ? "点击取消该分组筛选" : `点击仅查看${ts.label}`;
          chip.addEventListener("click", () => {
            userFilter = isSelected ? "all" : ts.id;
            syncUrlState();
            if (onRerender) onRerender();
          });
          const chipTop = el("span", "cost-tier-chip-top");
          chipTop.appendChild(el("span", "compute-tier-dot"));
          chipTop.appendChild(el("strong", "", ts.label));
          chipTop.appendChild(el("span", "cost-tier-pct compute-mono", `${pct.toFixed(1)}%`));
          chip.appendChild(chipTop);
          chip.appendChild(
            el(
              "span",
              "compute-tier-meta",
              `${ts.users} 人 · ${fmtYuan(ts.total, sym)} · 占盘 ${fmtYuan(ts.storMo, sym)}/月`,
            ),
          );
          chipsWrap.appendChild(chip);
        }
        tierStrip.appendChild(barTrack);
        tierStrip.appendChild(chipsWrap);
        sec.appendChild(tierStrip);
      }

      const estWinDays = Number(activeWin.storageEstimatedDays) || 0;
      const trkWinDays = Number(activeWin.storageTrackedDays) || 0;
      if (estWinDays > 0.05) {
        sec.appendChild(
          el(
            "div",
            "compute-coldstart-note",
            `账本冷启动期说明：存储时间积分已连续实测 ${trkWinDays.toFixed(1)} 天（启用前按实存快照回溯估算 ${estWinDays.toFixed(1)} 天）；实测满 7 天与 30 天后，各统计周期数据将自然分化。`,
          ),
        );
      }

      const pubEl = renderPublicPoolsSection(cloudCost?.publicPools, sym);
      if (pubEl) sec.appendChild(pubEl);
    }

    // 3. Deduplicated Governance Control Toolbar (directly above the ledger table)
    const toolbar = el("div", "cost-gov-toolbar");
    const toolbarLeft = el("div", "cost-gov-left");

    if (hasCost) {
      const winBar = el("div", "alert-filter-bar cost-win-segmented");
      winBar.setAttribute("role", "group");
      winBar.setAttribute("aria-label", "云计算成本统计周期");
      for (const wk of ["7d", "month", "30d", "all"]) {
        if (!windowsObj[wk]) continue;
        const isOn = activeWinKey === wk;
        const b = el("button", `alert-filter-btn ${isOn ? "is-active" : ""}`, fmtWindowLabel(wk));
        b.type = "button";
        b.setAttribute("aria-pressed", isOn ? "true" : "false");
        b.addEventListener("click", () => {
          costWindow = wk;
          syncUrlState();
          if (onRerender) onRerender();
        });
        winBar.appendChild(b);
      }
      toolbarLeft.appendChild(winBar);
    }

    const filterBar = el("div", "alert-filter-bar cost-quick-filters");
    filterBar.setAttribute("role", "group");
    filterBar.setAttribute("aria-label", "成员治理筛选");
    const filterDefs = [
      { id: "all", label: `全员 (${users.length})` },
      { id: "active", label: `在跑算力 (${activeCount})` },
      ...(idleWasteCount > 0 || userFilter === "idle_waste"
        ? [{ id: "idle_waste", label: `空占卡提醒 (${idleWasteCount})` }]
        : []),
      ...(quotaWarnCount > 0 || userFilter === "quota_warn"
        ? [{ id: "quota_warn", label: `配额预警 (${quotaWarnCount})` }]
        : []),
      ...(dormantCount > 0 || userFilter === "dormant"
        ? [{ id: "dormant", label: `休眠待归档 (${dormantCount})` }]
        : []),
    ];
    const isTierFilterActive =
      userFilter === "internal" || userFilter === "collab_trusted" || userFilter === "collab_ext";
    if (!isTierFilterActive && !filterDefs.some((f) => f.id === userFilter)) {
      userFilter = "all";
    }
    for (const f of filterDefs) {
      const isOn = userFilter === f.id;
      const b = el("button", `alert-filter-btn ${isOn ? "is-active" : ""}`, f.label);
      b.type = "button";
      b.setAttribute("aria-pressed", isOn ? "true" : "false");
      b.addEventListener("click", () => {
        userFilter = f.id;
        syncUrlState();
        if (onRerender) onRerender();
      });
      filterBar.appendChild(b);
    }
    toolbarLeft.appendChild(filterBar);

    if (isTierFilterActive) {
      const tierBadgeLabels = {
        internal: "课题组成员",
        collab_trusted: "联合课题合作者",
        collab_ext: "非本组课题成员",
      };
      const clearTierBtn = el(
        "button",
        "cost-active-tier-pill",
        `分组：${tierBadgeLabels[userFilter] || userFilter} ✕`,
      );
      clearTierBtn.type = "button";
      clearTierBtn.title = "点击清除分组筛选";
      clearTierBtn.addEventListener("click", () => {
        userFilter = "all";
        syncUrlState();
        if (onRerender) onRerender();
      });
      toolbarLeft.appendChild(clearTierBtn);
    }

    toolbar.appendChild(toolbarLeft);

    const toolbarRight = el("div", "cost-gov-right");
    const searchWrap = el("div", "infra-search-wrap compute-search-wrap");
    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.className = "infra-search-input compute-user-search";
    searchInput.placeholder = "搜索姓名 / ID / 存储目录 / 节点…";
    searchInput.setAttribute("aria-label", "搜索成员姓名、账号 ID、分类、存储卷或节点");
    searchInput.value = userSearch;

    const commitSearch = (val, caretPos) => {
      userSearch = val;
      pendingSearchCaret = caretPos;
      syncUrlState();
      if (onRerender) onRerender();
    };
    searchInput.addEventListener("compositionstart", () => {
      imeComposing = true;
    });
    searchInput.addEventListener("compositionend", (e) => {
      imeComposing = false;
      commitSearch(e.target.value, e.target.selectionStart);
    });
    searchInput.addEventListener("input", (e) => {
      if (imeComposing || e.isComposing) return;
      commitSearch(e.target.value, e.target.selectionStart);
    });
    searchWrap.appendChild(searchInput);

    if (userSearch) {
      const clearBtn = el("button", "infra-search-clear", "×");
      clearBtn.type = "button";
      clearBtn.title = "清空搜索词";
      clearBtn.setAttribute("aria-label", "清空搜索词");
      clearBtn.addEventListener("click", () => {
        commitSearch("", 0);
      });
      searchWrap.appendChild(clearBtn);
    }
    toolbarRight.appendChild(searchWrap);

    let exportTargetRows = [];
    if (hasCost) {
      const exportBtn = el("button", "btn btn-sm compute-export-btn", "导出 CSV");
      exportBtn.type = "button";
      exportBtn.title = "导出当前统计周期与筛选条件的账单明细（CSV）";
      exportBtn.addEventListener("click", () => {
        downloadLedgerCsv(exportTargetRows, activeWinKey, getBilling, sym, hasTokenCost);
        sortAnnouncement = `已导出 ${exportTargetRows.length} 位成员的${fmtWindowLabel(activeWinKey)}账单 CSV`;
        const liveEl = sec.querySelector("[data-ledger-live-status]");
        if (liveEl) liveEl.textContent = sortAnnouncement;
      });
      toolbarRight.appendChild(exportBtn);
    }
    toolbar.appendChild(toolbarRight);
    sec.appendChild(toolbar);

    // 4. Filter & Sort Rows
    const q = userSearch.trim().toLowerCase();
    const filtered = users.filter((u) => {
      const parts = getUserDisplayParts(u);
      const hasCompute = (u.aiCardCount || 0) > 0 || (u.aiVramUsedGib || 0) > 0 || (u.cpuCoresUsed || 0) >= 0.05;
      if (userFilter === "active" && !hasCompute) return false;
      if (userFilter === "idle_waste" && !isUserIdleHold(u)) return false;
      if (userFilter === "quota_warn" && !isUserQuotaWarn(u)) return false;
      if (userFilter === "internal" && !(!parts.isDormant && classifyTierBucket(u) === "internal")) {
        return false;
      }
      if (userFilter === "collab_trusted" && !(!parts.isDormant && classifyTierBucket(u) === "collab_trusted")) {
        return false;
      }
      if (userFilter === "collab_ext" && !(!parts.isDormant && classifyTierBucket(u) === "collab_ext")) {
        return false;
      }
      if (userFilter === "dormant" && !parts.isDormant) return false;
      if (!q) return true;
      const ub = getBilling(u);
      const gpuModels = ub?.gpuHoursByModel ? Object.keys(ub.gpuHoursByModel) : [];
      const hay = [
        parts.displayName,
        parts.userId,
        parts.roleTag,
        parts.tier,
        u.user || "",
        u.topCommand || "",
        ...(u.activeHosts || []),
        ...gpuModels,
        ...((u.storageBreakdown || []).flatMap((b) => {
          const d = parseStorageVolumeDisplay(b.label, b.mount);
          return [b.label || "", d.fullLabel, d.shortTitle, d.mountPath];
        })),
      ];
      return hay.some((item) => String(item).toLowerCase().includes(q));
    });

    const getComputeYuan = (u) => {
      const b = getBilling(u);
      return (Number(b?.gpuYuan) || 0) + (Number(b?.cpuYuan) || 0);
    };
    const getTokenSortVal = (u) => {
      const b = getBilling(u);
      return hasAnyTokenVolume ? Number(b?.tokenTotalTokens) || 0 : Number(b?.tokenRequests) || 0;
    };

    const dirSign = userSortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      if (effectiveSortBy === "user") {
        cmp = zhCollator.compare(getUserDisplayParts(a).displayName, getUserDisplayParts(b).displayName);
      } else if (effectiveSortBy === "cost") {
        const ba = getBilling(a);
        const bb = getBilling(b);
        cmp =
          (Number(ba?.totalYuan) || 0) - (Number(bb?.totalYuan) || 0) ||
          (Number(ba?.storageMonthlyYuan) || 0) - (Number(bb?.storageMonthlyYuan) || 0) ||
          (a.storageUsedGib ?? 0) - (b.storageUsedGib ?? 0);
      } else if (effectiveSortBy === "compute") {
        const ba = getBilling(a);
        const bb = getBilling(b);
        cmp =
          getComputeYuan(a) - getComputeYuan(b) ||
          (Number(ba?.gpuHoursTotal) || 0) - (Number(bb?.gpuHoursTotal) || 0) ||
          (Number(ba?.cpuCoreHours) || 0) - (Number(bb?.cpuCoreHours) || 0) ||
          (a.aiVramUsedGib || 0) - (b.aiVramUsedGib || 0) ||
          (a.cpuCoresUsed || 0) - (b.cpuCoresUsed || 0);
      } else if (effectiveSortBy === "storage") {
        const ba = getBilling(a);
        const bb = getBilling(b);
        cmp =
          (a.storageUsedGib ?? -1) - (b.storageUsedGib ?? -1) ||
          (Number(ba?.storageYuan) || 0) - (Number(bb?.storageYuan) || 0);
      } else if (effectiveSortBy === "token") {
        const ba = getBilling(a);
        const bb = getBilling(b);
        cmp =
          getTokenSortVal(a) - getTokenSortVal(b) ||
          (Number(ba?.tokenYuan) || 0) - (Number(bb?.tokenYuan) || 0) ||
          (Number(ba?.tokenRequests) || 0) - (Number(bb?.tokenRequests) || 0);
      }
      if (cmp !== 0) return cmp * dirSign;
      return zhCollator.compare(getUserDisplayParts(a).userId, getUserDisplayParts(b).userId);
    });

    const maxCompute = hasCost
      ? Math.max(1, ...users.map((u) => getComputeYuan(u)))
      : Math.max(1, ...users.map((u) => (Number(u.aiVramUsedGib) || 0) + (Number(u.cpuCoresUsed) || 0)));
    const maxStor = Math.max(1, ...users.map((u) => Number(u.storageUsedGib) || 0));
    const maxTokenVol = hasTokenCost
      ? Math.max(1, ...users.map((u) => getTokenSortVal(u)))
      : 1;

    const LIMIT = 40;
    const canCollapse = !q && userFilter === "all" && filtered.length > 48;
    const visible = canCollapse && !showAllUsers ? filtered.slice(0, LIMIT) : filtered;
    exportTargetRows = filtered;

    const statusLive = el("p", "compute-sr-only", sortAnnouncement);
    statusLive.setAttribute("role", "status");
    statusLive.setAttribute("aria-live", "polite");
    statusLive.dataset.ledgerLiveStatus = "1";
    sec.appendChild(statusLive);

    const tableWrap = el("div", "compute-table-scroll cost-table-scroll");
    tableWrap.setAttribute("role", "region");
    tableWrap.setAttribute("tabindex", "0");
    tableWrap.setAttribute("aria-labelledby", "compute-ledger-heading");

    const table = el("table", "compute-table cost-ledger-table");
    table.id = "compute-ledger-table";
    const cap = el(
      "caption",
      "compute-sr-only",
      "全员资源占用与云计算成本台账（先看周期总成本，再按算力、存储、Token 顺次核对用量；点击表头可排序，点击成员行可展开分项明细）",
    );
    table.appendChild(cap);

    const thead = el("thead");
    const hr = el("tr");
    const winLbl = fmtWindowLabel(activeWinKey);
    const colDefs = [
      { id: "user", label: "成员（排名 · 姓名 / ID）", sortable: true },
      ...(hasCost ? [{ id: "cost", label: `${winLbl}总成本`, sortable: true }] : []),
      { id: "compute", label: hasCost ? `${winLbl}算力用量` : "当前算力占用", sortable: true },
      { id: "storage", label: "在盘存储用量", sortable: true },
      ...(hasTokenCost ? [{ id: "token", label: `${winLbl} Token 用量`, sortable: true }] : []),
    ];
    for (const col of colDefs) {
      const th = document.createElement("th");
      th.setAttribute("scope", "col");
      if (col.id === "user") {
        th.className = "compute-th-sticky-col";
      }
      if (col.sortable) {
        const isActive = effectiveSortBy === col.id;
        if (isActive) {
          th.setAttribute("aria-sort", userSortDir === "asc" ? "ascending" : "descending");
        }
        const btn = el("button", `compute-sort-btn ${isActive ? "is-active" : ""}`);
        btn.type = "button";
        btn.dataset.sortCol = col.id;
        btn.setAttribute("aria-description", "点击按此列排序");
        btn.appendChild(el("span", "", col.label));
        const arrow = isActive ? (userSortDir === "asc" ? "↑" : "↓") : "↕";
        const arrowEl = el("span", "compute-sort-arrow", arrow);
        arrowEl.setAttribute("aria-hidden", "true");
        btn.appendChild(arrowEl);
        th.appendChild(btn);
      } else {
        th.textContent = col.label;
      }
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    table.appendChild(thead);

    thead.addEventListener("click", (e) => {
      const btn = e.target?.closest?.("button[data-sort-col]");
      if (!btn) return;
      const colId = btn.dataset.sortCol;
      if (!colId) return;
      if (effectiveSortBy === colId) {
        userSortDir = userSortDir === "desc" ? "asc" : "desc";
      } else {
        userSortBy = colId;
        userSortDir = colId === "user" ? "asc" : "desc";
      }
      const labelTxt = SORT_COL_LABELS[colId] || colId;
      sortAnnouncement = `已按${labelTxt}${userSortDir === "desc" ? "降序" : "升序"}排列`;
      pendingSortFocusCol = colId;
      syncUrlState();
      if (onRerender) onRerender();
    });

    const tbody = el("tbody");
    const colCount = colDefs.length;
    if (visible.length === 0) {
      const trEmpty = el("tr", "");
      const tdEmpty = el("td", "alert-empty", "当前筛选条件下无匹配成员");
      tdEmpty.colSpan = colCount;
      trEmpty.appendChild(tdEmpty);
      tbody.appendChild(trEmpty);
    } else {
      visible.forEach((u, rowIdx) => {
        const parts = getUserDisplayParts(u);
        const rowKey = (parts.userId || parts.displayName || String(rowIdx)).toLowerCase();
        const isExpanded = expandedUsers.has(rowKey);
        const ub = getBilling(u);
        const isSelfRow = Boolean(
          viewerKey && (parts.userId.toLowerCase() === viewerKey || String(u?.user || "").trim().toLowerCase() === viewerKey),
        );
        const trEl = el(
          "tr",
          ["cost-member-row", isSelfRow ? "is-self-row" : "", isExpanded ? "is-expanded" : ""]
            .filter(Boolean)
            .join(" "),
        );
        trEl.dataset.userRow = rowKey;

        const toggleRowExpand = () => {
          if (expandedUsers.has(rowKey)) {
            expandedUsers.delete(rowKey);
          } else {
            expandedUsers.add(rowKey);
          }
          if (onRerender) onRerender();
        };

        trEl.addEventListener("click", (e) => {
          const sel = typeof window !== "undefined" && window.getSelection ? String(window.getSelection()) : "";
          if (sel && sel.length > 0) return;
          if (e.target?.closest?.("a, input, button:not([data-row-expander])")) return;
          toggleRowExpand();
        });

        const hasAi = (u.aiCardCount || 0) > 0 || (u.aiVramUsedGib || 0) > 0;
        const hasCpu = (u.cpuCoresUsed || 0) >= 0.05 || (u.memUsedGib || 0) >= 0.2;
        const hasStor = typeof u.storageUsedGib === "number" && u.storageUsedGib > 0;
        const liveHoldCards = Number(u.liveHoldCards) || 0;

        // Col 1: Rank + Expand Trigger + Member Identity
        const td1 = el("th", "compute-td-node cost-td-sticky-col");
        td1.setAttribute("scope", "row");
        const top = el("div", "compute-node-top");

        const expBtn = el("button", `cost-row-expander ${isExpanded ? "is-open" : ""}`.trim(), "▸");
        expBtn.type = "button";
        expBtn.dataset.rowExpander = "1";
        expBtn.setAttribute("aria-expanded", isExpanded ? "true" : "false");
        expBtn.setAttribute("aria-label", `${isExpanded ? "收起" : "展开"} ${parts.displayName} 的账单分项明细`);
        expBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          toggleRowExpand();
        });
        top.appendChild(expBtn);

        const rankNum = rowIdx + 1;
        const isTopRank = effectiveSortBy !== "user" && userSortDir === "desc" && rankNum <= 3;
        top.appendChild(
          el(
            "span",
            `cost-rank-badge compute-mono ${isTopRank ? `is-top-${rankNum}` : ""}`.trim(),
            `#${rankNum}`,
          ),
        );

        top.appendChild(el("span", `dot ${liveHoldCards > 0 ? "warn" : hasAi || hasCpu ? "up" : ""}`.trim()));
        top.appendChild(el("strong", "compute-user-zh", parts.displayName));
        if (parts.userId && parts.userId !== parts.displayName) {
          top.appendChild(el("span", "compute-user-id", parts.userId));
        }
        if (isSelfRow) {
          top.appendChild(el("span", "badge badge-accent", "我"));
        }
        const showRoleBadge =
          parts.roleTag &&
          (parts.roleTag === "PI" ||
            parts.isDormant ||
            parts.roleTag === "联合课题" ||
            parts.roleTag === "非本组课题");
        if (showRoleBadge) {
          const rTone = parts.isDormant ? "badge-warn" : parts.roleTag === "PI" ? "badge-accent" : "badge-neutral";
          top.appendChild(el("span", `badge ${rTone}`, parts.roleTag));
        }
        td1.appendChild(top);

        const jobsCnt = Number(ub?.jobsCount) || 0;
        const tokReqsMeta = Number(ub?.tokenRequests) || 0;
        const subBits = [];
        if (hasCost && jobsCnt > 0) subBits.push(`${winLbl} ${jobsCnt} 笔作业`);
        if (hasCost && jobsCnt === 0 && tokReqsMeta > 0 && !hasAi && !hasCpu) subBits.push("仅调用大模型");
        if (liveHoldCards > 0) subBits.push(`当前空占 ${liveHoldCards} 卡`);
        if (subBits.length > 0) {
          td1.appendChild(el("div", "compute-mono-sub cost-member-sub", subBits.join(" · ")));
        }
        trEl.appendChild(td1);

        // Col 2: Total Cost (Money + Run-rate delta + 3-color split)
        if (hasCost) {
          const tdCost = el("td", "compute-td-metric compute-td-cost compute-mono");
          const totY = Number(ub?.totalYuan) || 0;
          const compY = (Number(ub?.cpuYuan) || 0) + (Number(ub?.gpuYuan) || 0);
          const storY = Number(ub?.storageYuan) || 0;
          const tokY = Number(ub?.tokenYuan) || 0;
          const wasteY = Number(ub?.idleGpuWasteYuan) || 0;
          if (totY > 0 || (Number(ub?.storageMonthlyYuan) || 0) > 0) {
            const mainRow = el("div", "cost-cell-headline");
            mainRow.appendChild(el("span", "compute-cost-main", fmtYuan(totY, sym)));
            const rowDelta = renderDeltaBadge(ub?.vs30dPct, true);
            if (rowDelta) mainRow.appendChild(rowDelta);
            tdCost.appendChild(mainRow);

            if (totY > 0) {
              tdCost.appendChild(
                makeSplitBar([
                  { value: compY, cls: "is-compute", title: "算力" },
                  { value: storY, cls: "is-storage", title: "存储" },
                  ...(hasTokenCost ? [{ value: tokY, cls: "is-token", title: "Token" }] : []),
                ]),
              );
            }
            const splitParts = [`算 ${fmtYuan(compY, sym)}`, `存 ${fmtYuan(storY, sym)}`];
            if (hasTokenCost && (tokY > 0 || ub?.tokenLinked)) {
              splitParts.push(`Token ${fmtYuan(tokY, sym)}`);
            }
            tdCost.appendChild(el("div", "compute-cost-split", splitParts.join(" · ")));
            if (wasteY >= 10) {
              const wp = el("span", "compute-waste-pill", `低算占卡 ${fmtYuan(wasteY, sym)}`);
              wp.title = `${winLbl}累计 ${(Number(ub?.idleGpuHours) || 0).toFixed(1)} 卡时低算力占显存`;
              tdCost.appendChild(wp);
            }
          } else {
            tdCost.appendChild(el("span", "compute-muted", `${sym}0.00`));
          }
          trEl.appendChild(tdCost);
        }

        // Col 3: Compute Usage
        const tdComp = el("td", "compute-td-metric compute-td-compute compute-mono");
        const gpuH = Number(ub?.gpuHoursTotal) || 0;
        const cpuH = Number(ub?.cpuCoreHours) || 0;
        const compY = (Number(ub?.cpuYuan) || 0) + (Number(ub?.gpuYuan) || 0);
        const hasPeriodComp = gpuH >= 0.05 || cpuH >= 0.1 || compY >= 0.05;

        if (hasPeriodComp) {
          const mainText =
            gpuH >= 0.05 && cpuH >= 0.5
              ? `${fmtHours(gpuH)} 卡时 · ${fmtHours(cpuH)} 核时`
              : gpuH >= 0.05
                ? `${fmtHours(gpuH)} 卡时`
                : `${fmtHours(cpuH)} 核时`;
          tdComp.appendChild(el("div", "compute-usage-main", mainText));
          const mixText = formatGpuModelMix(ub?.gpuHoursByModel);
          const subText = [mixText || (cpuH >= 0.1 ? "CPU 作业" : ""), compY > 0 ? fmtYuan(compY, sym) : ""]
            .filter(Boolean)
            .join(" · ");
          if (subText) {
            tdComp.appendChild(el("div", "compute-cost-split", subText));
          }
          const barVal = hasCost ? compY : (Number(u.aiVramUsedGib) || 0) + (Number(u.cpuCoresUsed) || 0);
          if (barVal > 0) {
            const cb = el("div", "cap-bar compute-mini-bar");
            const cf = el("div", "cap-fill is-compute");
            cf.style.width = `${Math.max(4, Math.min(100, Math.round((barVal / maxCompute) * 100)))}%`;
            cb.appendChild(cf);
            tdComp.appendChild(cb);
          }
        } else if (!hasAi && !hasCpu) {
          tdComp.appendChild(el("span", "compute-muted", "—"));
        }

        if (hasAi || hasCpu) {
          const hosts = Array.isArray(u.activeHosts) ? u.activeHosts : [];
          const liveBits = [];
          if (hasAi) liveBits.push(`${u.aiCardCount || 0}卡`);
          if (hasCpu) liveBits.push(`${Math.round(Number(u.cpuCoresUsed) || 0) || (Number(u.cpuCoresUsed) || 0).toFixed(1)}核`);
          const hostSummary =
            hosts.length === 1
              ? hosts[0]
              : hosts.length > 1
                ? `${hosts[0]} 等${hosts.length}机`
                : "";
          const liveRow = el("div", "compute-live-row");
          const lp = el("span", `compute-live-pill ${liveHoldCards > 0 ? "is-hold" : ""}`.trim());
          lp.appendChild(el("span", `dot ${liveHoldCards > 0 ? "warn" : "up"}`));
          lp.appendChild(
            el(
              "span",
              "",
              [liveHoldCards > 0 ? "低算占卡" : "在跑", liveBits.join(" "), hostSummary].filter(Boolean).join(" · "),
            ),
          );
          const titleParts = [];
          if (hosts.length > 0) titleParts.push(`当前活跃节点：${hosts.join("、")}`);
          if (u.topCommand) titleParts.push(`主进程：${u.topCommand}`);
          if (titleParts.length > 0) {
            lp.title = titleParts.join("；");
          }
          liveRow.appendChild(lp);
          if (u.topCommand) {
            const cmdTag = el("code", "compute-mini-tag", u.topCommand);
            cmdTag.title = `当前主进程：${u.topCommand}`;
            liveRow.appendChild(cmdTag);
          }
          tdComp.appendChild(liveRow);
        }
        trEl.appendChild(tdComp);

        // Col 4: Storage Usage
        const tdStor = el("td", "compute-td-storage");
        if (hasStor) {
          const stHead = el("div", "compute-storage-head");
          stHead.appendChild(el("strong", "compute-usage-main compute-mono", fmtStorageGib(u.storageUsedGib)));
          const storMetaBits = [];
          if (hasCost && (Number(ub?.storageYuan) || 0) > 0) {
            storMetaBits.push(fmtYuan(ub.storageYuan, sym));
          }
          if (hasCost && (Number(ub?.storageMonthlyYuan) || 0) > 0) {
            storMetaBits.push(`≈${fmtYuan(ub.storageMonthlyYuan, sym)}/月`);
          }
          if (storMetaBits.length > 0) {
            stHead.appendChild(el("span", "compute-cost-split compute-mono", storMetaBits.join(" · ")));
          }
          tdStor.appendChild(stHead);
          const items = Array.isArray(u.storageBreakdown) ? u.storageBreakdown : [];
          if (items.length > 0) {
            const pills = el("div", "compute-vol-pills");
            for (const item of items.slice(0, 3)) {
              const disp = parseStorageVolumeDisplay(item.label, item.mount);
              const p = el("span", "compute-vol-pill");
              const mountHint =
                disp.mountPath && !disp.fullLabel.includes(disp.mountPath) ? ` (${disp.mountPath})` : "";
              p.title = `${disp.fullLabel}${mountHint} · ${fmtStorageGib(item.usedGib)}`;
              p.appendChild(el("span", "", disp.shortTitle));
              p.appendChild(el("strong", "", fmtStorageGib(item.usedGib)));
              pills.appendChild(p);
            }
            if (items.length > 3) {
              const rest = items.slice(3);
              const more = el("span", "compute-vol-pill is-more", `+${rest.length}`);
              more.title = `点击展开查看其余 ${rest.length} 个目录：${rest.map((r) => `${compactVolumeLabel(r.label, r.mount)} ${fmtStorageGib(r.usedGib)}`).join(" · ")}`;
              pills.appendChild(more);
            }
            tdStor.appendChild(pills);
          }
          const sq = u?.storageQuota && typeof u.storageQuota === "object" ? u.storageQuota : null;
          if (sq && Number(sq.quotaGib) > 0) {
            const qPct = Math.max(0, Number(sq.usedPct) || 0);
            const qTone = qPct >= 95 ? "is-crit" : qPct >= 80 ? "is-warn" : "is-ok";
            const qRow = el("div", "compute-quota-row");
            qRow.appendChild(
              el(
                "div",
                "compute-quota-meta",
                `配额 ${fmtStorageGib(sq.usedGib)} / ${fmtStorageGib(sq.quotaGib)} (${qPct.toFixed(1)}%)`,
              ),
            );
            const prog = document.createElement("progress");
            prog.className = `compute-quota-meter ${qTone}`;
            prog.max = 100;
            prog.value = Math.min(100, qPct);
            prog.setAttribute("aria-label", `存储配额使用率 ${qPct.toFixed(1)}%`);
            qRow.appendChild(prog);
            tdStor.appendChild(qRow);
          } else {
            const b = el("div", "cap-bar compute-mini-bar");
            const f = el("div", "cap-fill is-storage");
            f.style.width = `${Math.max(4, Math.min(100, Math.round((u.storageUsedGib / maxStor) * 100)))}%`;
            b.appendChild(f);
            tdStor.appendChild(b);
          }
        } else if (u.storageUsedGib === 0) {
          tdStor.appendChild(el("span", "compute-muted", "—"));
        } else {
          tdStor.appendChild(el("span", "compute-muted", "待统计"));
        }
        trEl.appendChild(tdStor);

        // Col 5: LLM Token Usage
        if (hasTokenCost) {
          const tdTok = el("td", "compute-td-metric compute-td-token compute-mono");
          const tokY = Number(ub?.tokenYuan) || 0;
          const tokUsd = Number(ub?.tokenUsd) || 0;
          const tokReqs = Number(ub?.tokenRequests) || 0;
          const tokVol = Number(ub?.tokenTotalTokens) || 0;
          const tokLinked = Boolean(ub?.tokenLinked);
          if (tokVol > 0 || tokReqs > 0 || tokY > 0) {
            const mainLabel = tokVol > 0 ? `${fmtTokenCount(tokVol)} tokens` : `${fmtCompactCount(tokReqs)} 次调用`;
            const mainEl = el("div", "compute-usage-main", mainLabel);
            if (tokUsd > 0) {
              mainEl.title = `网关计费 ${fmtUsd(tokUsd)}（折算 ${fmtYuan(tokY, sym)}）`;
            }
            tdTok.appendChild(mainEl);
            const subBitsTok = [];
            if (tokVol > 0 && tokReqs > 0) subBitsTok.push(`${fmtCompactCount(tokReqs)} 次`);
            if (tokY > 0) subBitsTok.push(fmtYuan(tokY, sym));
            if (subBitsTok.length > 0) {
              tdTok.appendChild(el("div", "compute-cost-split", subBitsTok.join(" · ")));
            }
            const curVol = hasAnyTokenVolume ? tokVol : tokReqs;
            if (curVol > 0) {
              const tb = el("div", "cap-bar compute-mini-bar");
              const tf = el("div", "cap-fill is-token");
              tf.style.width = `${Math.max(4, Math.min(100, Math.round((curVol / maxTokenVol) * 100)))}%`;
              tb.appendChild(tf);
              tdTok.appendChild(tb);
            }
          } else if (tokLinked) {
            const zeroTok = el("span", "compute-muted", "0 tokens");
            zeroTok.title = "已关联云端大模型账号，本周期无调用";
            tdTok.appendChild(zeroTok);
          } else {
            const unlinked = el("span", "compute-muted", "—");
            unlinked.title = "未关联云端大模型账号";
            tdTok.appendChild(unlinked);
          }
          trEl.appendChild(tdTok);
        }

        tbody.appendChild(trEl);

        if (isExpanded) {
          tbody.appendChild(
            renderMemberDetailDrawer(u, ub, parts, winLbl, sym, cloudCost, hasCost, hasTokenCost, colCount),
          );
        }
      });
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    sec.appendChild(tableWrap);

    if (canCollapse) {
      const foot = el("div", "compute-ledger-foot");
      const toggleBtn = el(
        "button",
        "btn btn-sm",
        showAllUsers
          ? `收起至前 ${LIMIT} 位成员 ▴`
          : `展开全部 ${filtered.length} 位在册成员（含休眠占盘台账）▾`,
      );
      toggleBtn.type = "button";
      toggleBtn.addEventListener("click", () => {
        showAllUsers = !showAllUsers;
        if (onRerender) onRerender();
      });
      foot.appendChild(toggleBtn);
      sec.appendChild(foot);
    }

    wrapper.appendChild(sec);
    return wrapper;
  }

  function restoreFocus(rootEl) {
    if (!rootEl) return;
    if (pendingSearchCaret !== null) {
      const caret = pendingSearchCaret;
      pendingSearchCaret = null;
      const input = rootEl.querySelector(".compute-user-search");
      if (input) {
        input.focus();
        try {
          if (typeof caret === "number") {
            input.setSelectionRange(caret, caret);
          }
        } catch (_e) {}
      }
      return;
    }
    if (pendingSortFocusCol) {
      const targetCol = pendingSortFocusCol;
      pendingSortFocusCol = "";
      const focusBtn = rootEl.querySelector(`button[data-sort-col="${targetCol}"]`);
      if (focusBtn) focusBtn.focus();
      return;
    }
    if (pendingScrollToUser) {
      const targetUser = pendingScrollToUser;
      pendingScrollToUser = "";
      const rows = rootEl.querySelectorAll("tr[data-user-row]");
      for (const r of rows) {
        if (r.dataset.userRow === targetUser) {
          r.scrollIntoView({ behavior: "smooth", block: "center" });
          r.classList.add("is-pulse-highlight");
          setTimeout(() => r.classList.remove("is-pulse-highlight"), 1600);
          break;
        }
      }
    }
  }

  return {
    renderSection,
    restoreFocus,
    isRateDrawerOpen: () => rateDrawerOpen,
    toggleRateDrawer: () => {
      rateDrawerOpen = !rateDrawerOpen;
      return rateDrawerOpen;
    },
  };
}
