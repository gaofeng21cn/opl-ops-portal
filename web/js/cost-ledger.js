const COST_WINDOW_LABELS = {
  "7d": "近 7 天",
  month: "本月",
  "30d": "近 30 天",
  all: "累计",
};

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
  pro6000: "PRO6000",
  rtx3090: "3090",
  default: "GPU",
};

const zhCollator = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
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

export function compactVolumeLabel(rawLabel) {
  const s = String(rawLabel || "").trim();
  const parenIdx = s.indexOf("(");
  return (parenIdx > 0 ? s.slice(0, parenIdx).trim() : s) || "存储卷";
}

function cleanPublicItemLabel(rawLabel) {
  return String(rawLabel || "")
    .replace(/\s*\[[^\]]*\]/g, "")
    .replace(/\s*\(\d+\/\d+台在线\)/g, "")
    .replace(/\s*\(公共项目\)/g, "")
    .replace(/^icfs\d+p:/i, (m) => `${m.slice(0, -1)} · `)
    .trim();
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

/**
 * Create stateful controller for the full-member resource & cloud-cost ledger table.
 * Preserves keyboard focus across search/sort re-renders.
 */
export function createCostLedgerRenderer() {
  let costWindow = "7d"; // "7d" | "month" | "30d" | "all"
  let userSortBy = "cost"; // "cost" | "user" | "compute" | "storage" | "token"
  let userSortDir = "desc"; // "desc" | "asc"
  let sortAnnouncement = "";
  let pendingSortFocusCol = "";
  let userFilter = "all"; // "all" | "active" | "internal" | "collab_trusted" | "collab_ext" | "dormant"
  let userSearch = "";
  let showAllUsers = false;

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

  function renderSection({ users, cloudCost, rootEl, onRerender, showHeading = true, viewerUsername = "" }) {
    const sec = el("section", "compute-card");
    const head = el("div", "compute-sec-head");
    const titleWrap = el("div", "");
    const titleEl = el("h3", "section-title", "全员资源占用与云计算成本台账");
    titleEl.id = "compute-ledger-heading";
    if (!showHeading) {
      titleEl.className = "compute-sr-only";
    }
    titleWrap.appendChild(titleEl);
    if (showHeading) {
      titleWrap.appendChild(
        el(
          "p",
          "compute-sec-sub",
          "面向全员公开透明：先看总账（钱），再按「算力 → 存储 → Token」顺次查看真实用量，姓名与账号绑定展示。",
        ),
      );
    }
    head.appendChild(titleWrap);

    if (!Array.isArray(users) || users.length === 0) {
      sec.appendChild(head);
      sec.appendChild(el("div", "alert-empty", "当前快照暂无成员级算力与存储归因明细"));
      return sec;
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
    const activeCount = users.filter(
      (u) => (u.aiCardCount || 0) > 0 || (u.aiVramUsedGib || 0) > 0 || (u.cpuCoresUsed || 0) >= 0.05,
    ).length;
    const internalCount = users.filter((u) => {
      const p = getUserDisplayParts(u);
      return !p.isDormant && classifyTierBucket(u) === "internal";
    }).length;
    const collabTrustedCount = users.filter((u) => {
      const p = getUserDisplayParts(u);
      return !p.isDormant && classifyTierBucket(u) === "collab_trusted";
    }).length;
    const collabExtCount = users.filter((u) => {
      const p = getUserDisplayParts(u);
      return !p.isDormant && classifyTierBucket(u) === "collab_ext";
    }).length;
    const dormantCount = users.filter((u) => getUserDisplayParts(u).isDormant).length;

    const controls = el("div", "compute-ledger-controls");

    if (hasCost) {
      const winBar = el("div", "alert-filter-bar");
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
          if (onRerender) onRerender();
        });
        winBar.appendChild(b);
      }
      controls.appendChild(winBar);
    }

    const filterBar = el("div", "alert-filter-bar");
    filterBar.setAttribute("role", "group");
    filterBar.setAttribute("aria-label", "成员筛选");
    const filterDefs = [
      { id: "all", label: `全员 (${users.length})` },
      { id: "active", label: `在跑算力 (${activeCount})` },
      ...(internalCount > 0 ? [{ id: "internal", label: `课题组成员 (${internalCount})` }] : []),
      ...(collabTrustedCount > 0 ? [{ id: "collab_trusted", label: `联合课题 (${collabTrustedCount})` }] : []),
      ...(collabExtCount > 0 ? [{ id: "collab_ext", label: `非本组课题 (${collabExtCount})` }] : []),
      ...(dormantCount > 0 ? [{ id: "dormant", label: `休眠待归档 (${dormantCount})` }] : []),
    ];
    if (!filterDefs.some((f) => f.id === userFilter)) {
      userFilter = "all";
    }
    for (const f of filterDefs) {
      const isOn = userFilter === f.id;
      const b = el("button", `alert-filter-btn ${isOn ? "is-active" : ""}`, f.label);
      b.type = "button";
      b.setAttribute("aria-pressed", isOn ? "true" : "false");
      b.addEventListener("click", () => {
        userFilter = f.id;
        if (onRerender) onRerender();
      });
      filterBar.appendChild(b);
    }
    controls.appendChild(filterBar);

    const searchWrap = el("div", "compute-search-wrap");
    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.className = "infra-search-input compute-user-search";
    searchInput.placeholder = "搜索姓名 / ID / 类别 / 存储卷 / 节点…";
    searchInput.setAttribute("aria-label", "搜索成员姓名、账号 ID、分类、存储卷或节点");
    searchInput.value = userSearch;
    searchInput.addEventListener("input", (e) => {
      const caret = e.target.selectionStart;
      userSearch = e.target.value;
      if (onRerender) onRerender();
      const next = rootEl?.querySelector(".compute-user-search");
      if (next) {
        next.focus();
        try {
          next.setSelectionRange(caret, caret);
        } catch (_e) {}
      }
    });
    searchWrap.appendChild(searchInput);
    controls.appendChild(searchWrap);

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
      controls.appendChild(exportBtn);
    }

    head.appendChild(controls);
    sec.appendChild(head);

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
        const mb = getBilling(me) || {};
        const myTot = Number(mb.totalYuan) || 0;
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
        const sq = me.storageQuota && typeof me.storageQuota === "object" ? me.storageQuota : null;
        const sqPct = Number(sq?.usedPct) || 0;

        let advice = "当前资源使用节奏良好，继续保持按需用机与及时归档习惯。";
        if (sq && sqPct >= 80) {
          advice = `共享池配额已用 ${sqPct.toFixed(1)}%，建议优先清理临时中间文件或申请转入冷归档。`;
        } else if (myWaste >= 50) {
          advice = `本周期检测到 ${myWasteH.toFixed(1)} 卡时低算力占显存（折算 ${fmtYuan(myWaste, sym)}），建议任务结束后及时释放 GPU/PPU 占卡。`;
        } else if (myStorMo >= 2000) {
          advice = `当前热池占盘月折算约 ${fmtYuan(myStorMo, sym)}/月，不再频繁读写的冷数据可申请转入只读冷归档（成本约降 90%）。`;
        }

        const myCard = el("div", "compute-my-card");
        const myTop = el("div", "compute-my-top");
        const myWho = el("div", "compute-my-who");
        myWho.appendChild(el("span", "badge badge-accent", "我的账单"));
        myWho.appendChild(el("strong", "", `${mp.displayName} (${mp.userId})`));
        myWho.appendChild(el("span", "badge badge-neutral", `${fmtWindowLabel(activeWinKey)}第 #${myIdx + 1} / ${rankedAll.length}`));
        myTop.appendChild(myWho);
        myTop.appendChild(el("div", "compute-my-advice", advice));
        myCard.appendChild(myTop);

        const myStats = el("div", "compute-my-stats");
        const compHint = myGpuH > 0 ? `${fmtHours(myGpuH)} 卡时` : myCpuH > 0 ? `${fmtHours(myCpuH)} 核时` : "0 用量";
        const storHint = fmtStorageGib(me.storageUsedGib ?? 0);
        const tokHint = myTokVol > 0 ? `${fmtTokenCount(myTokVol)} tokens` : `${fmtCompactCount(myTokReqs)} 次`;
        myStats.appendChild(
          el(
            "span",
            "",
            hasTokenCost
              ? `总成本 ${fmtYuan(myTot, sym)}：算 ${fmtYuan(myComp, sym)} (${compHint}) · 存 ${fmtYuan(myStor, sym)} (${storHint}) · Token ${fmtYuan(myTok, sym)} (${tokHint})`
              : `总成本 ${fmtYuan(myTot, sym)}：算 ${fmtYuan(myComp, sym)} (${compHint}) · 存 ${fmtYuan(myStor, sym)} (${storHint})`,
          ),
        );
        if (sq && Number(sq.quotaGib) > 0) {
          myStats.appendChild(
            el("span", "", `配额 ${fmtStorageGib(sq.usedGib)} / ${fmtStorageGib(sq.quotaGib)} (${sqPct.toFixed(1)}%)`),
          );
        }
        if (myWaste >= 10) {
          myStats.appendChild(el("span", "compute-waste-pill", `低算占卡 ${myWasteH.toFixed(1)}h · ${fmtYuan(myWaste, sym)}`));
        }
        myCard.appendChild(myStats);
        sec.appendChild(myCard);
      }
    }

    if (hasCost && activeWin?.summary) {
      const sum = activeWin.summary;
      const strip = el("div", "compute-cost-strip");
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

      // KPI 1: Total Cost + 3-color proportional bar (Compute -> Storage -> Token)
      const k1 = el("div", "compute-cost-kpi");
      k1.appendChild(el("div", "compute-cost-kpi-label", `${fmtWindowLabel(activeWinKey)}全员总成本`));
      k1.appendChild(el("div", "compute-cost-kpi-val", fmtYuan(sum.personalTotalYuan || 0, sym)));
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
      addLegendItem("is-compute", `算 ${fmtYuan(compCost, sym)}`);
      addLegendItem("is-storage", `存 ${fmtYuan(storCost, sym)}`);
      if (hasTokenCost) {
        addLegendItem("is-token", `Token ${fmtYuan(tokCost, sym)}`);
      }
      k1.appendChild(k1Sub);
      strip.appendChild(k1);

      // KPI 2: Core Physical Usage (Compute -> Storage -> Token)
      const k2 = el("div", "compute-cost-kpi");
      k2.appendChild(el("div", "compute-cost-kpi-label", `${fmtWindowLabel(activeWinKey)}核心用量汇总`));
      const k2Main = hasTokenCost && totTokVol > 0
        ? `${fmtHours(totGpuH)} 卡时 · ${fmtTokenCount(totTokVol)} tok`
        : `${fmtHours(totGpuH)} 卡时 · ${fmtStorageGib(totStorGib)}`;
      k2.appendChild(el("div", "compute-cost-kpi-val compute-kpi-val-sm", k2Main));
      k2.appendChild(
        el(
          "div",
          "compute-cost-kpi-sub",
          hasTokenCost
            ? `算 ${fmtHours(totGpuH)} 卡时 / ${fmtHours(totCpuH)} 核时 · 存 ${fmtStorageGib(totStorGib)} · Token ${fmtCompactCount(totTokReqs)} 次`
            : `算 ${fmtHours(totGpuH)} 卡时 / ${fmtHours(totCpuH)} 核时 · 在盘 ${fmtStorageGib(totStorGib)}`,
        ),
      );
      strip.appendChild(k2);

      // KPI 3: Idle GPU Hold Reminder
      const k3 = el("div", "compute-cost-kpi");
      k3.appendChild(el("div", "compute-cost-kpi-label", "低算力空占卡提醒"));
      k3.appendChild(el("div", "compute-cost-kpi-val", fmtYuan(sum.idleGpuWasteYuan || 0, sym)));
      k3.appendChild(
        el(
          "div",
          "compute-cost-kpi-sub",
          (Number(sum.idleGpuHours) || 0) > 0
            ? `累计 ${(Number(sum.idleGpuHours) || 0).toFixed(1)} 卡时低算力空占，可提示同侪释放`
            : "当前周期无显著低算力空占卡",
        ),
      );
      strip.appendChild(k3);

      // KPI 4: Storage Monthly Run-Rate & Span
      const k4 = el("div", "compute-cost-kpi");
      k4.appendChild(el("div", "compute-cost-kpi-label", "个人占盘月折算"));
      k4.appendChild(el("div", "compute-cost-kpi-val", `${fmtYuan(sum.storageMonthlyYuan || 0, sym)}/月`));
      const trkDays = Number(activeWin.storageTrackedDays) || 0;
      const effDays = Number(activeWin.effectiveDays) || 0;
      k4.appendChild(
        el(
          "div",
          "compute-cost-kpi-sub",
          `计费 ${sum.totalBilledUsers || users.length} 人 · 跨度 ${effDays.toFixed(1)} 天 (实采 ${trkDays.toFixed(1)} 天)`,
        ),
      );
      strip.appendChild(k4);
      sec.appendChild(strip);

      // Tier cost proportion bar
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
            barTrack.appendChild(seg);
          }
          const isSelected = userFilter === ts.id;
          const chip = el("button", `compute-tier-chip ${ts.cls} ${isSelected ? "is-active" : ""}`);
          chip.type = "button";
          chip.setAttribute("aria-pressed", isSelected ? "true" : "false");
          chip.addEventListener("click", () => {
            userFilter = isSelected ? "all" : ts.id;
            if (onRerender) onRerender();
          });
          chip.appendChild(el("span", "compute-tier-dot"));
          chip.appendChild(el("strong", "", ts.label));
          chip.appendChild(
            el(
              "span",
              "compute-tier-meta",
              `${ts.users} 人 · ${fmtYuan(ts.total, sym)} (${pct.toFixed(1)}%) · 占盘 ${fmtYuan(ts.storMo, sym)}/月`,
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

    const q = userSearch.trim().toLowerCase();
    const filtered = users.filter((u) => {
      const parts = getUserDisplayParts(u);
      const hasCompute = (u.aiCardCount || 0) > 0 || (u.aiVramUsedGib || 0) > 0 || (u.cpuCoresUsed || 0) >= 0.05;
      if (userFilter === "active" && !hasCompute) return false;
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
      const hay = [
        parts.displayName,
        parts.userId,
        parts.roleTag,
        parts.tier,
        u.user || "",
        u.topCommand || "",
        ...(u.activeHosts || []),
        ...((u.storageBreakdown || []).map((b) => b.label || "")),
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

    const maxCost = hasCost
      ? Math.max(1, ...users.map((u) => Number(getBilling(u)?.totalYuan) || 0))
      : 1;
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

    const tableWrap = el("div", "compute-table-scroll");
    tableWrap.setAttribute("role", "region");
    tableWrap.setAttribute("tabindex", "0");
    tableWrap.setAttribute("aria-labelledby", "compute-ledger-heading");

    const table = el("table", "compute-table");
    table.id = "compute-ledger-table";
    const cap = el(
      "caption",
      "compute-sr-only",
      "全员资源占用与云计算成本台账（先看周期总成本，再按算力、存储、Token 顺次核对用量；点击表头可升降序排列）",
    );
    table.appendChild(cap);

    const thead = el("thead");
    const hr = el("tr");
    const winLbl = fmtWindowLabel(activeWinKey);
    const colDefs = [
      { id: "user", label: "成员（姓名 / ID）", sortable: true },
      ...(hasCost ? [{ id: "cost", label: `${winLbl}总成本`, sortable: true }] : []),
      { id: "compute", label: hasCost ? `${winLbl}算力用量` : "当前算力占用", sortable: true },
      { id: "storage", label: "存储用量", sortable: true },
      ...(hasTokenCost ? [{ id: "token", label: `${winLbl} Token 用量`, sortable: true }] : []),
    ];
    for (const col of colDefs) {
      const th = document.createElement("th");
      th.setAttribute("scope", "col");
      if (col.sortable) {
        const isActive = effectiveSortBy === col.id;
        if (isActive) {
          th.setAttribute("aria-sort", userSortDir === "asc" ? "ascending" : "descending");
        }
        const btn = el("button", `compute-sort-btn ${isActive ? "is-active" : ""}`);
        btn.type = "button";
        btn.setAttribute("command", "--sort");
        btn.setAttribute("commandfor", "compute-ledger-table");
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

    const handleSortCol = (colId) => {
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
      if (onRerender) onRerender();
    };
    if ("commandForElement" in HTMLButtonElement.prototype) {
      table.addEventListener("command", (e) => {
        if (e.command !== "--sort") return;
        const btn = e.source?.closest?.("button[data-sort-col]");
        if (btn) handleSortCol(btn.dataset.sortCol);
      });
    } else {
      thead.addEventListener("click", (e) => {
        const btn = e.target?.closest?.("button[data-sort-col]");
        if (btn) handleSortCol(btn.dataset.sortCol);
      });
    }

    const tbody = el("tbody");
    const colCount = colDefs.length;
    if (visible.length === 0) {
      const trEmpty = el("tr", "");
      const tdEmpty = el("td", "alert-empty", "当前筛选条件下无匹配成员");
      tdEmpty.colSpan = colCount;
      trEmpty.appendChild(tdEmpty);
      tbody.appendChild(trEmpty);
    } else {
      for (const u of visible) {
        const parts = getUserDisplayParts(u);
        const ub = getBilling(u);
        const isSelfRow = Boolean(
          viewerKey && (parts.userId.toLowerCase() === viewerKey || String(u?.user || "").trim().toLowerCase() === viewerKey),
        );
        const trEl = el("tr", isSelfRow ? "is-self-row" : "");
        const hasAi = (u.aiCardCount || 0) > 0 || (u.aiVramUsedGib || 0) > 0;
        const hasCpu = (u.cpuCoresUsed || 0) >= 0.05 || (u.memUsedGib || 0) >= 0.2;
        const hasStor = typeof u.storageUsedGib === "number" && u.storageUsedGib > 0;

        // Col 1: Member Identity (Name + ID + Role + period jobs count)
        const td1 = el("th", "compute-td-node");
        td1.setAttribute("scope", "row");
        const top = el("div", "compute-node-top");
        top.appendChild(el("span", `dot ${hasAi || hasCpu ? "up" : ""}`.trim()));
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
        if (subBits.length > 0) {
          td1.appendChild(el("div", "compute-mono-sub", subBits.join(" · ")));
        }
        trEl.appendChild(td1);

        // Col 2: Total Cost (Money first, strict order: Compute · Storage · Token)
        if (hasCost) {
          const tdCost = el("td", "compute-td-metric compute-td-cost compute-mono");
          const totY = Number(ub?.totalYuan) || 0;
          const compY = (Number(ub?.cpuYuan) || 0) + (Number(ub?.gpuYuan) || 0);
          const storY = Number(ub?.storageYuan) || 0;
          const tokY = Number(ub?.tokenYuan) || 0;
          const wasteY = Number(ub?.idleGpuWasteYuan) || 0;
          if (totY > 0 || (Number(ub?.storageMonthlyYuan) || 0) > 0) {
            tdCost.appendChild(el("div", "compute-cost-main", fmtYuan(totY, sym)));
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
              wp.title = `近 ${winLbl} 累计 ${(Number(ub?.idleGpuHours) || 0).toFixed(1)} 卡时低算力占显存`;
              tdCost.appendChild(wp);
            }
          } else {
            tdCost.appendChild(el("span", "compute-muted", `${sym}0.00`));
          }
          trEl.appendChild(tdCost);
        }

        // Col 3: Compute Usage (Physical period usage first + optional live running badge)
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
          const lp = el("span", "compute-live-pill");
          lp.appendChild(el("span", "dot up"));
          lp.appendChild(el("span", "", ["在跑", liveBits.join(" "), hostSummary].filter(Boolean).join(" · ")));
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

        // Col 4: Storage Usage (Capacity first + period/monthly cost + volume pills + quota bar)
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
              const p = el("span", "compute-vol-pill");
              p.title = `${item.label} · ${fmtStorageGib(item.usedGib)}`;
              p.appendChild(el("span", "", compactVolumeLabel(item.label)));
              p.appendChild(el("strong", "", fmtStorageGib(item.usedGib)));
              pills.appendChild(p);
            }
            if (items.length > 3) {
              const rest = items.slice(3);
              const more = el("span", "compute-vol-pill", `+${rest.length}`);
              more.title = rest.map((r) => `${compactVolumeLabel(r.label)} ${fmtStorageGib(r.usedGib)}`).join(" · ");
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

        // Col 5: LLM Token Usage (Volume first, money secondary)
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
      }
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

    return sec;
  }

  function restoreFocus(rootEl) {
    if (!pendingSortFocusCol || !rootEl) return;
    const targetCol = pendingSortFocusCol;
    pendingSortFocusCol = "";
    const focusBtn = rootEl.querySelector(`button[data-sort-col="${targetCol}"]`);
    if (focusBtn) focusBtn.focus();
  }

  return {
    renderSection,
    restoreFocus,
  };
}
