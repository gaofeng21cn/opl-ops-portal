export const COST_WINDOW_LABELS = {
  "7d": "近 7 天",
  month: "本月",
  "30d": "近 30 天",
  all: "累计",
};

export const VALID_WINDOWS = new Set(["7d", "month", "30d", "all"]);
export const VALID_FILTERS = new Set([
  "all",
  "active",
  "idle_waste",
  "quota_warn",
  "dormant",
  "internal",
  "collab_trusted",
  "collab_ext",
]);
export const VALID_SORTS = new Set(["cost", "user", "compute", "storage", "governance", "token"]);

export const SORT_COL_LABELS = {
  user: "成员姓名",
  cost: "周期总成本",
  compute: "算力用量",
  storage: "存储用量",
  governance: "权限与额度",
  token: "Token 用量",
};

export const TIER_ROLE_LABELS = {
  internal: "组内成员",
  collab_trusted: "联合课题",
  collab_ext: "非本组课题",
};

const LEGACY_ROLE_REWRITE = {
  校外协作: "非本组课题",
  独立课题: "非本组课题",
  组内协作: "联合课题",
};

export const GPU_MODEL_LABELS = {
  ppu: "PPU",
  a100: "A100",
  pro6000: "PRO 6000",
  rtx3090: "RTX 3090",
  default: "GPU",
};

const SVG_NS = "http://www.w3.org/2000/svg";
export const zhCollator = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export function svgEl(tag, attrs = {}) {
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

function formatHealthBadgeText(rawHealth) {
  const h = String(rawHealth || "").trim();
  if (!h) return "";
  const degMatch = /^([a-z0-9_-]+)\s*:\s*DEGRADED$/i.exec(h);
  if (degMatch) return `${degMatch[1]} 降级维保`;
  if (/^DEGRADED$/i.test(h)) return "阵列降级维保";
  return h;
}

export function parseStorageVolumeDisplay(volOrRaw, rawMount = "") {
  if (volOrRaw && typeof volOrRaw === "object") {
    const cleanMount = String(volOrRaw.mount || rawMount || "").trim();
    const mountPath = cleanMount.startsWith("/") ? cleanMount : "";
    const shortRaw = String(volOrRaw.shortTitle || "").trim();
    const fullRaw = String(volOrRaw.fullTitle || "").trim();
    const capText = String(volOrRaw.capacityLabel || "").trim() || extractStandardCapacity(String(volOrRaw.label || ""));
    const healthTag = formatHealthBadgeText(volOrRaw.healthTag || "");
    const onlineTag =
      typeof volOrRaw.onlineNodes === "number" && typeof volOrRaw.totalNodes === "number" && volOrRaw.totalNodes > 0
        ? `${volOrRaw.onlineNodes}/${volOrRaw.totalNodes} 台在线`
        : "";
    if (shortRaw || fullRaw) {
      const hostLocalMatch = /^([a-zA-Z0-9][\w.-]*):(\/?[\w./-]+)$/.exec(shortRaw || fullRaw);
      if (hostLocalMatch && volOrRaw.poolRole === "local_scratch") {
        const host = hostLocalMatch[1];
        const mp = mountPath || (hostLocalMatch[2].startsWith("/") ? hostLocalMatch[2] : `/${hostLocalMatch[2]}`);
        const st = `本地盘 · ${host}`;
        const fl = mp ? `${st} (${mp})` : st;
        return { title: fl, fullLabel: fl, shortTitle: st, capacity: capText, mountPath: mp, healthTag, onlineTag };
      }
      const baseTitle = shortRaw || fullRaw;
      const hasCapInTitle = capText && baseTitle.toLowerCase().includes(capText.toLowerCase());
      const fullLabel = capText && !hasCapInTitle ? `${baseTitle} (${capText})` : (fullRaw || baseTitle);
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
    return parseStorageVolumeDisplay(String(volOrRaw.label || volOrRaw.id || ""), cleanMount);
  }

  let s = String(volOrRaw || "").trim();
  const cleanMount = String(rawMount || "").trim();

  let healthTag = "";
  const bracketMatch = /^(.*?)\s*\[([^\]]+)\]\s*$/.exec(s);
  if (bracketMatch) {
    s = bracketMatch[1].trim();
    healthTag = formatHealthBadgeText(bracketMatch[2]);
  }

  let onlineTag = "";
  const onlineMatch = /\((\d+\/\d+)\s*台在线\)/.exec(s);
  if (onlineMatch) {
    onlineTag = `${onlineMatch[1]} 台在线`;
    s = s.replace(/\s*\(\d+\/\d+\s*台在线\)/g, "").trim();
  }

  const capText = extractStandardCapacity(s);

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

export function compactVolumeLabel(volOrRaw, rawMount = "") {
  return parseStorageVolumeDisplay(volOrRaw, rawMount).shortTitle || "存储卷";
}

export function cleanPublicItemLabel(rawItemOrLabel) {
  if (rawItemOrLabel && typeof rawItemOrLabel === "object" && (rawItemOrLabel.shortTitle || rawItemOrLabel.fullTitle)) {
    return parseStorageVolumeDisplay(rawItemOrLabel).fullLabel;
  }
  return String((rawItemOrLabel && rawItemOrLabel.label) || rawItemOrLabel || "")
    .replace(/\s*\[[^\]]*\]/g, "")
    .replace(/\s*\(\d+\/\d+\s*台在线\)/g, "")
    .replace(/\s*\(公共项目\)/g, "")
    .trim();
}

export function formatGpuModelMixList(byModel) {
  if (!byModel || typeof byModel !== "object") return [];
  const entries = Object.entries(byModel)
    .map(([k, v]) => [k, Number(v) || 0])
    .filter(([, v]) => v >= 0.05)
    .sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) return [];
  return entries
    .slice(0, 3)
    .map(([k, v]) => `${GPU_MODEL_LABELS[k] || k.toUpperCase()} ${fmtHours(v)}h`);
}

export function formatGpuModelMix(byModel) {
  return formatGpuModelMixList(byModel).join(" · ");
}

export function fmtQuotaPair(usedGib, quotaGib) {
  const usedStr = fmtStorageGib(usedGib);
  const quotaStr = fmtStorageGib(quotaGib);
  const uParts = usedStr.split(" ");
  const qParts = quotaStr.split(" ");
  if (uParts.length === 2 && qParts.length === 2 && uParts[1] === qParts[1]) {
    return `${uParts[0]} / ${quotaStr}`;
  }
  return `${usedStr} / ${quotaStr}`;
}

export function makeMetaInlineList(items, className = "compute-cost-split cost-meta-flow") {
  const clean = (items || []).map((x) => String(x || "").trim()).filter(Boolean);
  const wrap = el("div", className);
  clean.forEach((txt) => {
    wrap.appendChild(el("span", "cost-meta-item", txt));
  });
  return wrap;
}

export function makeSplitBar(parts, className = "compute-split-bar", ariaLabel = "") {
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
    seg.style.flex = `${Math.max(2, pct).toFixed(2)} 1 0%`;
    seg.style.minInlineSize = "3px";
    if (p.title) seg.title = `${p.title}：${pct.toFixed(1)}%`;
    bar.appendChild(seg);
  }
  return bar;
}

export function renderDeltaBadge(vs30dPct, compact = false) {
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
  const userId = String(u?.userId || u?.account || u?.user || "").trim();
  const rawDisplay = String(u?.displayName || "").trim();
  const rawUser = String(u?.user || userId).trim();
  const tier = String(u?.tier || "").trim();
  const displayName = rawDisplay || rawUser.replace(/\s*\(PI\)|\s*\[休眠待归档\]/g, "").trim() || userId;
  const isDormant = Boolean(u?.isDormant || rawUser.includes("休眠"));
  let roleTag = String(u?.roleTag || (rawUser.includes("(PI)") ? "PI" : isDormant ? "休眠待归档" : "")).trim();
  if (roleTag !== "PI" && roleTag !== "联合管理员" && roleTag !== "管理员" && !isDormant) {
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
