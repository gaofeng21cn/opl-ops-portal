import { downloadLedgerCsv } from "./export-csv.js?v=20261231v30";
import {
  compactVolumeLabel,
  el,
  fmtCompactCount,
  fmtHours,
  fmtQuotaPair,
  fmtStorageGib,
  fmtTokenCount,
  fmtUsd,
  fmtWindowLabel,
  fmtYuan,
  formatGpuModelMixList,
  getUserDisplayParts,
  GPU_MODEL_LABELS,
  makeMetaInlineList,
  makeSplitBar,
  parseStorageVolumeDisplay,
  renderDeltaBadge,
  SORT_COL_LABELS,
  zhCollator,
} from "./format.js?v=20261231v30";

const IGNORED_TOP_COMMANDS = new Set(["cgroup", "systemd", "init", "-"]);

function cleanProcessName(rawCmd) {
  const s = String(rawCmd || "").trim();
  if (!s || IGNORED_TOP_COMMANDS.has(s.toLowerCase())) return "";
  return s;
}

export function renderMemberDetailDrawer(u, ub, parts, winLbl, sym, cloudCost, hasCost, hasTokenCost, colCount) {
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
  const addKv = (container, k, v, warn = false) => {
    const r = el("div", `cost-detail-kv-row ${warn ? "is-warn" : ""}`.trim());
    r.appendChild(el("span", "cost-detail-k", k));
    r.appendChild(el("strong", "cost-detail-v compute-mono", v));
    container.appendChild(r);
  };

  const p1 = el("div", "cost-detail-col");
  const p1Head = el("div", "cost-detail-head");
  p1Head.appendChild(el("span", "compute-legend-dot is-compute"));
  p1Head.appendChild(el("strong", "", `${winLbl}算力与作业明细`));
  if (hasCost && Number(ub?.dailyAvgYuan) > 0) {
    p1Head.appendChild(el("span", "cost-detail-tag compute-mono", `全项日均 ${fmtYuan(ub.dailyAvgYuan, sym)}/天`));
  }
  p1.appendChild(p1Head);

  const kv1 = el("div", "cost-detail-kv");
  const byModel = ub?.gpuHoursByModel && typeof ub.gpuHoursByModel === "object" ? ub.gpuHoursByModel : {};
  const modelEntries = Object.entries(byModel)
    .map(([k, v]) => [k, Number(v) || 0])
    .filter(([, v]) => v >= 0.02)
    .sort((a, b) => b[1] - a[1]);

  for (const [mk, mh] of modelEntries) {
    const unitR = Number(gpuRates[mk] ?? gpuRates.default ?? 18);
    addKv(kv1, `${GPU_MODEL_LABELS[mk] || mk.toUpperCase()} 加速卡时`, `${fmtHours(mh)} h · ≈${fmtYuan(mh * unitR, sym)}`);
  }
  const nonSlurmH = Number(ub?.nonSlurmGpuHours) || 0;
  if (nonSlurmH >= 0.1) addKv(kv1, "其中非调度直占卡时", `${fmtHours(nonSlurmH)} h`);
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
  addKv(kv1, `${winLbl}计量作业数`, `${(Number(ub?.jobsCount) || 0).toLocaleString("en-US")} 笔`);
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
      const volDisp = parseStorageVolumeDisplay(item, item.mount);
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

  const p3 = el("div", "cost-detail-col");
  const gov = u?.governance && typeof u.governance === "object" ? u.governance : null;
  const govBudget =
    (gov?.budget && typeof gov.budget === "object" ? gov.budget : null) ||
    (u?.budget && typeof u.budget === "object" ? u.budget : null);
  if (gov || govBudget) {
    const gHead = el("div", "cost-detail-head");
    gHead.appendChild(el("span", "compute-legend-dot is-compute"));
    gHead.appendChild(el("strong", "", "算力权限、周期与额度"));
    p3.appendChild(gHead);
    const kvGov = el("div", "cost-detail-kv");
    const accessObj = gov?.computeAccess && typeof gov.computeAccess === "object" ? gov.computeAccess : null;
    const accessLabel = accessObj?.label || gov?.gpuCapability || "";
    if (accessLabel) {
      addKv(kvGov, "算力权限", String(accessLabel));
    }
    if (accessObj?.baseDetail) {
      addKv(kvGov, "权限构成", String(accessObj.baseDetail));
    }
    if (accessObj?.specialDetail) {
      addKv(kvGov, "专项分区", String(accessObj.specialDetail));
    }
    const expTxt = gov?.expiryLabel || (gov?.expiresAt ? `至 ${gov.expiresAt}` : "长期");
    const expWarn = typeof gov?.daysLeft === "number" && gov.daysLeft <= 30;
    addKv(
      kvGov,
      "账号周期",
      expTxt + (typeof gov?.daysLeft === "number" ? `（${gov.daysLeft < 0 ? "已过期" : `剩 ${gov.daysLeft} 天`}）` : ""),
      expWarn,
    );
    if (govBudget && Number(govBudget.budgetYuan) > 0) {
      const modeLbl = govBudget.blocked ? "硬上限 · 已停新单" : govBudget.action === "hard_stop" ? "硬上限" : "软预警";
      const tokNote = govBudget.includeToken ? "含网关 Token" : "不含网关 Token";
      addKv(
        kvGov,
        `预算额度（${modeLbl}）`,
        `${fmtYuan(govBudget.spentYuan, sym)} / ${fmtYuan(govBudget.budgetYuan, sym)} (${Number(govBudget.usedPct || 0).toFixed(1)}%) · ${tokNote}`,
        Boolean(govBudget.blocked || ["warn", "exceeded", "expired"].includes(String(govBudget.state || ""))),
      );
      if (govBudget.periodLabel) addKv(kvGov, "当前计费周期", String(govBudget.periodLabel));
    } else {
      addKv(kvGov, "预算额度", "预算不限（仅公开透明计量）");
    }
    const boost = gov?.qosBoost && typeof gov.qosBoost === "object" ? gov.qosBoost : null;
    if (boost) {
      const bExp = boost.expiresAt ? String(boost.expiresAt).slice(0, 10) : "";
      const bTxt = accessObj?.tempDetail || `${boost.summary || boost.qos || "已启用"}${bExp ? ` · 至 ${bExp}` : ""}`;
      addKv(kvGov, "临时提权 / 借卡", bTxt);
      if (boost.reason) addKv(kvGov, "授权原因", String(boost.reason));
    }
    p3.appendChild(kvGov);
  }
  const p3Head = el("div", "cost-detail-head");
  if (gov || govBudget) p3Head.style.marginTop = "10px";
  p3Head.appendChild(el("span", `compute-legend-dot ${hasTokenCost ? "is-token" : "is-compute"}`));
  p3Head.appendChild(el("strong", "", "实时卡槽状态与大模型调用"));
  p3.appendChild(p3Head);

  const liveSlots = Array.isArray(u.liveGpuSlots) ? u.liveGpuSlots : [];
  const activeHosts = Array.isArray(u.activeHosts) ? u.activeHosts : [];
  const topCmdClean = cleanProcessName(u.topCommand);
  if (liveSlots.length > 0) {
    const slotList = el("div", "cost-detail-slots");
    for (const sl of liveSlots.slice(0, 6)) {
      const chip = el("div", `cost-detail-slot ${sl.isHold ? "is-hold" : ""}`.trim());
      chip.appendChild(el("strong", "compute-mono", `${sl.host || "节点"} · ${sl.slot}`));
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
    if (topCmdClean) addKv(kvLive, "当前主进程", topCmdClean);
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

const COL_WEIGHTS = {
  user: 17.5,
  cost: 16.5,
  compute: 21.5,
  storage: 18.5,
  governance: 13.0,
  token: 13.0,
};

export function appendLedgerGovernanceAndTable(sec, ctx) {
  const {
    users,
    windowsObj,
    hasCost,
    activeWinKey,
    sym,
    cloudCost,
    hasTokenCost,
    hasAnyTokenVolume,
    effectiveSortBy,
    viewerKey,
    activeCount,
    idleWasteCount,
    quotaWarnCount,
    dormantCount,
    getBilling,
    classifyTierBucket,
    isUserIdleHold,
    isUserQuotaWarn,
    state,
    actions,
  } = ctx;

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
      b.addEventListener("click", () => actions.setWindow(wk));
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
    ...(idleWasteCount > 0 || state.userFilter === "idle_waste"
      ? [{ id: "idle_waste", label: `空占卡提醒 (${idleWasteCount})` }]
      : []),
    ...(quotaWarnCount > 0 || state.userFilter === "quota_warn"
      ? [{ id: "quota_warn", label: `配额预警 (${quotaWarnCount})` }]
      : []),
    ...(dormantCount > 0 || state.userFilter === "dormant"
      ? [{ id: "dormant", label: `休眠待归档 (${dormantCount})` }]
      : []),
  ];
  const isTierFilterActive =
    state.userFilter === "internal" || state.userFilter === "collab_trusted" || state.userFilter === "collab_ext";
  let curFilter = state.userFilter;
  if (!isTierFilterActive && !filterDefs.some((f) => f.id === curFilter)) {
    curFilter = "all";
    actions.normalizeFilter("all");
  }
  for (const f of filterDefs) {
    const isOn = curFilter === f.id;
    const b = el("button", `alert-filter-btn ${isOn ? "is-active" : ""}`, f.label);
    b.type = "button";
    b.setAttribute("aria-pressed", isOn ? "true" : "false");
    b.addEventListener("click", () => actions.setFilter(f.id));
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
      `分组：${tierBadgeLabels[curFilter] || curFilter} ✕`,
    );
    clearTierBtn.type = "button";
    clearTierBtn.title = "点击清除分组筛选";
    clearTierBtn.addEventListener("click", () => actions.setFilter("all"));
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
  searchInput.value = state.userSearch;

  searchInput.addEventListener("compositionstart", () => actions.setImeComposing(true));
  searchInput.addEventListener("compositionend", (e) => {
    actions.setImeComposing(false);
    actions.commitSearch(e.target.value, e.target.selectionStart);
  });
  searchInput.addEventListener("input", (e) => {
    if (state.imeComposing || e.isComposing) return;
    actions.commitSearch(e.target.value, e.target.selectionStart);
  });
  searchWrap.appendChild(searchInput);

  if (state.userSearch) {
    const clearBtn = el("button", "infra-search-clear", "×");
    clearBtn.type = "button";
    clearBtn.title = "清空搜索词";
    clearBtn.setAttribute("aria-label", "清空搜索词");
    clearBtn.addEventListener("click", () => actions.commitSearch("", 0));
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
      const msg = `已导出 ${exportTargetRows.length} 位成员的${fmtWindowLabel(activeWinKey)}账单 CSV`;
      actions.setAnnouncement(msg);
      const liveEl = sec.querySelector("[data-ledger-live-status]");
      if (liveEl) liveEl.textContent = msg;
    });
    toolbarRight.appendChild(exportBtn);
  }
  toolbar.appendChild(toolbarRight);
  sec.appendChild(toolbar);

  const q = state.userSearch.trim().toLowerCase();
  const filtered = users.filter((u) => {
    const parts = getUserDisplayParts(u);
    const hasCompute = (u.aiCardCount || 0) > 0 || (u.aiVramUsedGib || 0) > 0 || (u.cpuCoresUsed || 0) >= 0.05;
    if (curFilter === "active" && !hasCompute) return false;
    if (curFilter === "idle_waste" && !isUserIdleHold(u)) return false;
    if (curFilter === "quota_warn" && !isUserQuotaWarn(u)) return false;
    if (curFilter === "internal" && !(!parts.isDormant && classifyTierBucket(u) === "internal")) return false;
    if (curFilter === "collab_trusted" && !(!parts.isDormant && classifyTierBucket(u) === "collab_trusted")) return false;
    if (curFilter === "collab_ext" && !(!parts.isDormant && classifyTierBucket(u) === "collab_ext")) return false;
    if (curFilter === "dormant" && !parts.isDormant) return false;
    if (!q) return true;
    const ub = getBilling(u);
    const gpuModels = ub?.gpuHoursByModel ? Object.keys(ub.gpuHoursByModel) : [];
    const govObj = u.governance && typeof u.governance === "object" ? u.governance : null;
    const govBud =
      (govObj?.budget && typeof govObj.budget === "object" ? govObj.budget : null) ||
      (u.budget && typeof u.budget === "object" ? u.budget : null);
    const hay = [
      parts.displayName,
      parts.userId,
      parts.roleTag,
      parts.tier,
      u.user || "",
      cleanProcessName(u.topCommand),
      govObj?.expiryLabel || "",
      govObj?.computeAccess?.label || "",
      govObj?.computeAccess?.baseDetail || "",
      govObj?.computeAccess?.specialDetail || "",
      govObj?.computeAccess?.tempDetail || "",
      govObj?.gpuCapability || "",
      govObj?.budgetLabel || "",
      govObj?.qosBoost?.summary || "",
      govObj?.qosBoost ? "提权" : "",
      govBud?.label || "",
      govBud ? (govBud.action === "hard_stop" ? "硬上限" : "软预警") : "不限",
      ...(u.activeHosts || []),
      ...gpuModels,
      ...((u.storageBreakdown || []).flatMap((b) => {
        const d = parseStorageVolumeDisplay(b, b.mount);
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

  const dirSign = state.userSortDir === "asc" ? 1 : -1;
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
    } else if (effectiveSortBy === "governance") {
      const govScore = (u) => {
        const g = u?.governance && typeof u.governance === "object" ? u.governance : null;
        const b =
          (g?.budget && typeof g.budget === "object" ? g.budget : null) ||
          (u?.budget && typeof u.budget === "object" ? u.budget : null);
        if (b?.blocked) return 3;
        const st = String(b?.state || "");
        if (st === "expired" || st === "exceeded") return 2;
        if (st === "warn") return 1;
        if (b && Number(b.budgetYuan) > 0) return 0;
        return -1;
      };
      const pctVal = (u) => {
        const b = u?.governance?.budget || u?.budget;
        return Number(b?.usedPct) || 0;
      };
      const dlVal = (u) => {
        const d = u?.governance?.daysLeft;
        return typeof d === "number" && Number.isFinite(d) ? -d : -99999;
      };
      const hasBoost = (u) => (u?.governance?.qosBoost ? 1 : 0);
      cmp = govScore(a) - govScore(b) || pctVal(a) - pctVal(b) || dlVal(a) - dlVal(b) || hasBoost(a) - hasBoost(b);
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
  const maxTokenVol = hasTokenCost ? Math.max(1, ...users.map((u) => getTokenSortVal(u))) : 1;

  const LIMIT = 40;
  const canCollapse = !q && curFilter === "all" && filtered.length > 48;
  const visible = canCollapse && !state.showAllUsers ? filtered.slice(0, LIMIT) : filtered;
  exportTargetRows = filtered;

  const statusLive = el("p", "compute-sr-only", state.sortAnnouncement);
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
  table.appendChild(
    el(
      "caption",
      "compute-sr-only",
      "全员资源占用与云计算成本台账（先看周期总成本，再按算力、存储、Token 顺次核对用量；点击表头可排序，点击成员行可展开分项明细）",
    ),
  );

  const winLbl = fmtWindowLabel(activeWinKey);
  const hasGovernance = users.some((u) =>
    Boolean((u?.governance && typeof u.governance === "object") || (u?.budget && typeof u.budget === "object")),
  );
  const colDefs = [
    { id: "user", label: "成员（排名 · 姓名 / ID）", sortable: true },
    ...(hasCost ? [{ id: "cost", label: `${winLbl}总成本`, sortable: true }] : []),
    { id: "compute", label: hasCost ? `${winLbl}算力用量` : "当前算力占用", sortable: true },
    { id: "storage", label: "在盘存储用量", sortable: true },
    ...(hasGovernance ? [{ id: "governance", label: "权限与额度", sortable: true }] : []),
    ...(hasTokenCost ? [{ id: "token", label: `${winLbl} Token 用量`, sortable: true }] : []),
  ];

  // Dynamic proportional colgroup summing strictly to 100.0% across any 3..6 column subset
  const weightSum = colDefs.reduce((acc, c) => acc + (COL_WEIGHTS[c.id] || 15), 0);
  const colgroup = el("colgroup");
  for (const col of colDefs) {
    const colEl = document.createElement("col");
    colEl.className = `cost-col-${col.id}`;
    const pct = (((COL_WEIGHTS[col.id] || 15) / weightSum) * 100).toFixed(2);
    colEl.style.width = `${pct}%`;
    colgroup.appendChild(colEl);
  }
  table.appendChild(colgroup);

  const thead = el("thead");
  const hr = el("tr");
  for (const col of colDefs) {
    const th = document.createElement("th");
    th.setAttribute("scope", "col");
    if (col.id === "user") th.className = "compute-th-sticky-col";
    if (col.sortable) {
      const isActive = effectiveSortBy === col.id;
      if (isActive) th.setAttribute("aria-sort", state.userSortDir === "asc" ? "ascending" : "descending");
      const btn = el("button", `compute-sort-btn ${isActive ? "is-active" : ""}`);
      btn.type = "button";
      btn.dataset.sortCol = col.id;
      btn.setAttribute("aria-description", "点击按此列排序");
      btn.appendChild(el("span", "", col.label));
      const arrowEl = el("span", "compute-sort-arrow", isActive ? (state.userSortDir === "asc" ? "↑" : "↓") : "↕");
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
    const colId = btn?.dataset?.sortCol;
    if (!colId) return;
    actions.toggleSort(colId, effectiveSortBy, SORT_COL_LABELS[colId] || colId);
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
      const isExpanded = state.expandedUsers.has(rowKey);
      const ub = getBilling(u);
      const isSelfRow = Boolean(
        viewerKey &&
          (parts.userId.toLowerCase() === viewerKey || String(u?.user || "").trim().toLowerCase() === viewerKey),
      );
      const trEl = el(
        "tr",
        ["cost-member-row", isSelfRow ? "is-self-row" : "", isExpanded ? "is-expanded" : ""].filter(Boolean).join(" "),
      );
      trEl.dataset.userRow = rowKey;

      const toggleRowExpand = () => actions.toggleExpandRow(rowKey);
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

      // Column 1: 2-Column Structured Member Identity Cell
      const td1 = el("th", "compute-td-node cost-td-sticky-col");
      td1.setAttribute("scope", "row");
      const memberLayout = el("div", "cost-member-layout");

      const rail = el("div", "cost-member-rail");
      const expBtn = el("button", `cost-row-expander ${isExpanded ? "is-open" : ""}`.trim(), "▸");
      expBtn.type = "button";
      expBtn.dataset.rowExpander = "1";
      expBtn.setAttribute("aria-expanded", isExpanded ? "true" : "false");
      expBtn.setAttribute("aria-label", `${isExpanded ? "收起" : "展开"} ${parts.displayName} 的账单分项明细`);
      expBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleRowExpand();
      });
      rail.appendChild(expBtn);

      const rankNum = rowIdx + 1;
      const isTopRank = effectiveSortBy !== "user" && state.userSortDir === "desc" && rankNum <= 3;
      rail.appendChild(
        el("span", `cost-rank-badge compute-mono ${isTopRank ? `is-top-${rankNum}` : ""}`.trim(), `#${rankNum}`),
      );
      memberLayout.appendChild(rail);

      const body = el("div", "cost-member-body");
      const primaryLine = el("div", "cost-member-primary");
      primaryLine.appendChild(el("span", `dot ${liveHoldCards > 0 ? "warn" : hasAi || hasCpu ? "up" : ""}`.trim()));
      primaryLine.appendChild(el("strong", "compute-user-zh", parts.displayName));
      if (isSelfRow) primaryLine.appendChild(el("span", "badge badge-accent", "我"));
      const showRoleBadge =
        parts.roleTag &&
        (parts.roleTag === "PI" ||
          parts.roleTag === "联合管理员" ||
          parts.roleTag === "管理员" ||
          parts.isDormant ||
          parts.roleTag === "联合课题" ||
          parts.roleTag === "非本组课题");
      if (showRoleBadge) {
        const rTone = parts.isDormant ? "badge-warn" : parts.roleTag === "PI" ? "badge-accent" : "badge-neutral";
        primaryLine.appendChild(el("span", `badge ${rTone}`, parts.roleTag));
      }
      body.appendChild(primaryLine);

      const jobsCnt = Number(ub?.jobsCount) || 0;
      const tokReqsMeta = Number(ub?.tokenRequests) || 0;
      const metaItems = [];
      if (parts.userId && parts.userId !== parts.displayName) {
        metaItems.push(`@${parts.userId}`);
      }
      if (hasCost && jobsCnt > 0) metaItems.push(`${jobsCnt.toLocaleString("en-US")} 笔作业`);
      if (hasCost && jobsCnt === 0 && tokReqsMeta > 0 && !hasAi && !hasCpu) metaItems.push("仅调用大模型");
      if (liveHoldCards > 0) metaItems.push(`空占 ${liveHoldCards} 卡`);
      if (metaItems.length > 0) {
        const metaRow = el("div", "cost-member-meta");
        metaItems.forEach((mTxt, idx) => {
          const isId = idx === 0 && mTxt.startsWith("@");
          const sp = el("span", isId ? "cost-meta-item compute-user-id" : "cost-meta-item", mTxt);
          if (isId) sp.title = parts.userId;
          metaRow.appendChild(sp);
        });
        body.appendChild(metaRow);
      }

      memberLayout.appendChild(body);
      td1.appendChild(memberLayout);
      trEl.appendChild(td1);

      // Column 2: Total Cloud-Equivalent Cost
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
          if (hasTokenCost && (tokY > 0 || ub?.tokenLinked)) splitParts.push(`Token ${fmtYuan(tokY, sym)}`);
          tdCost.appendChild(makeMetaInlineList(splitParts));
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

      // Column 3: Compute Usage & Live Allocation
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
        const mixList = formatGpuModelMixList(ub?.gpuHoursByModel);
        const subItems = [
          ...(mixList.length > 0 ? mixList : cpuH >= 0.1 ? ["CPU 作业"] : []),
          ...(compY > 0 ? [fmtYuan(compY, sym)] : []),
        ];
        if (subItems.length > 0) tdComp.appendChild(makeMetaInlineList(subItems));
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
        if (hasCpu) {
          liveBits.push(`${Math.round(Number(u.cpuCoresUsed) || 0) || (Number(u.cpuCoresUsed) || 0).toFixed(1)}核`);
        }
        const hostSummary = hosts.length === 1 ? hosts[0] : hosts.length > 1 ? `${hosts[0]} 等${hosts.length}机` : "";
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
        const topCmdClean = cleanProcessName(u.topCommand);
        const titleParts = [];
        if (hosts.length > 0) titleParts.push(`当前活跃节点：${hosts.join("、")}`);
        if (topCmdClean) titleParts.push(`主进程：${topCmdClean}`);
        if (titleParts.length > 0) lp.title = titleParts.join("；");
        liveRow.appendChild(lp);
        if (topCmdClean) {
          const cmdTag = el("code", "compute-mini-tag", topCmdClean);
          cmdTag.title = `当前主进程：${topCmdClean}`;
          liveRow.appendChild(cmdTag);
        }
        tdComp.appendChild(liveRow);
      }
      trEl.appendChild(tdComp);

      // Column 4: Tiered Storage Footprint & Single-Line Quota Bar
      const tdStor = el("td", "compute-td-storage");
      if (hasStor) {
        const stHead = el("div", "compute-storage-head");
        stHead.appendChild(el("strong", "compute-usage-main compute-mono", fmtStorageGib(u.storageUsedGib)));
        const storMetaBits = [];
        if (hasCost && (Number(ub?.storageYuan) || 0) > 0) storMetaBits.push(fmtYuan(ub.storageYuan, sym));
        if (hasCost && (Number(ub?.storageMonthlyYuan) || 0) > 0) {
          storMetaBits.push(`≈${fmtYuan(ub.storageMonthlyYuan, sym)}/月`);
        }
        if (storMetaBits.length > 0) {
          stHead.appendChild(makeMetaInlineList(storMetaBits, "compute-cost-split compute-mono cost-meta-flow"));
        }
        tdStor.appendChild(stHead);
        const items = Array.isArray(u.storageBreakdown) ? u.storageBreakdown : [];
        if (items.length > 0) {
          const pills = el("div", "compute-vol-pills");
          for (const item of items.slice(0, 3)) {
            const disp = parseStorageVolumeDisplay(item, item.mount);
            const p = el("span", "compute-vol-pill");
            const mountHint = disp.mountPath && !disp.fullLabel.includes(disp.mountPath) ? ` (${disp.mountPath})` : "";
            p.title = `${disp.fullLabel}${mountHint} · ${fmtStorageGib(item.usedGib)}`;
            p.appendChild(el("span", "", disp.shortTitle));
            p.appendChild(el("strong", "", fmtStorageGib(item.usedGib)));
            pills.appendChild(p);
          }
          if (items.length > 3) {
            const rest = items.slice(3);
            const more = el("span", "compute-vol-pill is-more", `+${rest.length}`);
            more.title = `点击展开查看其余 ${rest.length} 个目录：${rest.map((r) => `${compactVolumeLabel(r, r.mount)} ${fmtStorageGib(r.usedGib)}`).join(" · ")}`;
            pills.appendChild(more);
          }
          tdStor.appendChild(pills);
        }
        const sq = u?.storageQuota && typeof u.storageQuota === "object" ? u.storageQuota : null;
        if (sq && Number(sq.quotaGib) > 0) {
          const qPct = Math.max(0, Number(sq.usedPct) || 0);
          const qTone = qPct >= 95 ? "is-crit" : qPct >= 80 ? "is-warn" : "is-ok";
          const qRow = el("div", "compute-quota-row");
          const qMeta = el("div", "compute-quota-meta");
          qMeta.appendChild(el("span", "", `配额 ${fmtQuotaPair(sq.usedGib, sq.quotaGib)}`));
          qMeta.appendChild(
            el("strong", `compute-quota-pct ${qTone !== "is-ok" ? qTone : ""}`.trim(), `${qPct.toFixed(1)}%`),
          );
          qRow.appendChild(qMeta);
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

      // Column 5: Compute Access Governance & Periodic Budget
      if (hasGovernance) {
        const tdGov = el("td", "compute-td-metric cost-gov-cell");
        const gov = u?.governance && typeof u.governance === "object" ? u.governance : null;
        const accessObj = gov?.computeAccess && typeof gov.computeAccess === "object" ? gov.computeAccess : null;
        const capChips =
          Array.isArray(accessObj?.chips) && accessObj.chips.length > 0
            ? accessObj.chips
            : gov?.gpuCapability
              ? [{ text: String(gov.gpuCapability), kind: "gpu", temp: false }]
              : [];
        const hasTempCapChip = capChips.some((c) => Boolean(c?.temp));
        if (capChips.length > 0) {
          const capWrap = el("div", "cost-gov-cap-pills");
          const tipLines = [accessObj?.baseDetail, accessObj?.specialDetail, accessObj?.tempDetail].filter(Boolean);
          if (tipLines.length > 0) capWrap.title = tipLines.join("\n");
          for (const ch of capChips) {
            const cCls = ch.temp
              ? "is-boost"
              : ch.kind === "unlimited"
                ? "is-cap-unlimited"
                : ch.kind === "gpu"
                  ? "is-cap-gpu"
                  : "is-muted";
            capWrap.appendChild(el("span", `cost-gov-pill ${cCls}`, String(ch.text || "")));
          }
          tdGov.appendChild(capWrap);
        }

        const bud =
          (gov?.budget && typeof gov.budget === "object" ? gov.budget : null) ||
          (u?.budget && typeof u.budget === "object" ? u.budget : null);
        const hasBud = Boolean(bud && Number(bud.budgetYuan) > 0);
        if (hasBud) {
          const bPct = Math.max(0, Number(bud.usedPct) || 0);
          const bSt = String(bud.state || "ok");
          const bTone =
            bud.blocked || bSt === "exceeded" || bSt === "expired"
              ? "is-crit"
              : bSt === "warn" || bPct >= 80
                ? "is-warn"
                : "is-ok";
          const modeText = bud.blocked
            ? bSt === "expired"
              ? "已到期"
              : "已停单"
            : bud.action === "hard_stop"
              ? "硬上限"
              : "软预警";
          const qRow = el("div", "compute-quota-row cost-gov-budget-row");
          const tokNote = bud.includeToken ? "含网关 Token" : "不含外部网关 Token";
          qRow.title = `${bud.periodLabel || "当前周期"} · ${modeText} · ${tokNote}`;
          const metaRow = el("div", "cost-gov-meta-row");
          metaRow.appendChild(
            el(
              "span",
              "compute-quota-meta compute-mono",
              `${fmtYuan(bud.spentYuan, sym)}/${fmtYuan(bud.budgetYuan, sym)}`,
            ),
          );
          const badgeTone = bTone === "is-crit" || bTone === "is-warn" ? bTone : "";
          metaRow.appendChild(el("span", `cost-gov-mode ${badgeTone}`.trim(), `${bPct.toFixed(0)}% · ${modeText}`));
          qRow.appendChild(metaRow);
          const prog = document.createElement("progress");
          prog.className = `compute-quota-meter ${bTone}`;
          prog.max = 100;
          prog.value = Math.min(100, bPct);
          prog.setAttribute("aria-label", `周期预算使用率 ${bPct.toFixed(1)}%`);
          qRow.appendChild(prog);
          tdGov.appendChild(qRow);
        }

        const pills = el("div", "cost-gov-pills");
        const expLbl = gov?.expiryLabel || "长期";
        const expDays = gov?.daysLeft;
        const expCls =
          typeof expDays === "number" && Number.isFinite(expDays)
            ? expDays < 0
              ? "is-crit"
              : expDays <= 30
                ? "is-warn"
                : ""
            : "is-muted";
        const expPill = el("span", `cost-gov-pill ${expCls}`.trim(), expLbl);
        if (typeof expDays === "number" && Number.isFinite(expDays)) {
          expPill.title = expDays < 0 ? `已到期 ${Math.abs(expDays)} 天` : `距复核/到期剩 ${expDays} 天`;
        } else {
          expPill.title = "长期有效账号";
        }
        pills.appendChild(expPill);
        if (!hasBud) {
          const unlim = el("span", "cost-gov-pill is-muted", "预算不限");
          unlim.title = "仅公开透明计量，不设周期金额上限";
          pills.appendChild(unlim);
        }

        const boost = gov?.qosBoost && typeof gov.qosBoost === "object" ? gov.qosBoost : null;
        if (boost && !hasTempCapChip) {
          const shortExp = boost.expiresAt ? String(boost.expiresAt).slice(5, 10) : "";
          const bLbl = `+提权 ${boost.summary || "临时"}${shortExp ? ` · 至${shortExp}` : ""}`;
          const bPill = el("span", "cost-gov-pill is-boost", bLbl);
          bPill.title = `${boost.reason || "临时提权"}${boost.expiresAt ? `（到期：${String(boost.expiresAt).slice(0, 10)}）` : ""}`;
          pills.appendChild(bPill);
        }
        tdGov.appendChild(pills);
        trEl.appendChild(tdGov);
      }

      // Column 6: Gateway LLM Token Volume & Cost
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
          if (tokUsd > 0) mainEl.title = `网关计费 ${fmtUsd(tokUsd)}（折算 ${fmtYuan(tokY, sym)}）`;
          tdTok.appendChild(mainEl);
          const subBitsTok = [];
          if (tokVol > 0 && tokReqs > 0) subBitsTok.push(`${fmtCompactCount(tokReqs)} 次`);
          if (tokY > 0) subBitsTok.push(fmtYuan(tokY, sym));
          if (subBitsTok.length > 0) tdTok.appendChild(makeMetaInlineList(subBitsTok));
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
      state.showAllUsers
        ? `收起至前 ${LIMIT} 位成员 ▴`
        : `展开全部 ${filtered.length} 位在册成员（含休眠占盘台账）▾`,
    );
    toggleBtn.type = "button";
    toggleBtn.addEventListener("click", () => actions.toggleShowAllUsers());
    foot.appendChild(toggleBtn);
    sec.appendChild(foot);
  }
}
