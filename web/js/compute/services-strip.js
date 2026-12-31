import {
  el,
  fmtStorageGib,
  getUserDisplayParts,
  parseStorageVolumeDisplay,
} from "../cost/format.js?v=20261231v30";
import { stateBadgeTone, stateDotTone, stateLabelZh } from "./state.js?v=20261231v30";

export function renderHeaderBar({
  cfg,
  stats,
  filterMode,
  viewMode = "panel",
  availableViews = null,
  syncBadgeSpec,
  onSetFilterMode,
  onSetViewMode,
}) {
  const bar = el("div", "compute-head-card");
  const left = el("div", "compute-head-left");

  const titleRow = el("div", "compute-head-title-row");
  titleRow.appendChild(el("h2", "compute-head-title", cfg.title || "计算与存储资源实时状态"));

  const syncBadge = el("span", syncBadgeSpec.cls);
  syncBadge.dataset.computeSyncBadge = "1";
  if (syncBadgeSpec.dot) syncBadge.appendChild(el("span", `dot ${syncBadgeSpec.dot}`));
  syncBadge.appendChild(el("span", "", syncBadgeSpec.text));
  titleRow.appendChild(syncBadge);

  if (stats?.slurmQueue && stats.slurmQueue.runningJobs !== null) {
    const sq = stats.slurmQueue;
    const hasPending = (sq.pendingJobs || 0) > 0;
    const qBadge = el(
      "span",
      `badge ${hasPending ? "badge-accent" : "badge-ok"}`,
      `作业队列: ${sq.runningJobs} 运行 · ${sq.pendingJobs || 0} 排队`,
    );
    qBadge.title = hasPending
      ? "排队作业通常受指定分区等待或单用户并发配额上限约束；其余有空闲资源的分区仍可直接提交"
      : "当前调度队列无排队等待作业";
    titleRow.appendChild(qBadge);
  }
  left.appendChild(titleRow);

  left.appendChild(
    el(
      "p",
      "compute-head-sub",
      cfg.subtitle ||
        "实时汇总 GPU / PPU 加速节点、CPU 计算分区与共享存储可用余量，支持按空闲分区一键启动交互式工作台会话。",
    ),
  );
  bar.appendChild(left);

  const right = el("div", "compute-head-controls");
  if (typeof onSetViewMode === "function") {
    const modeGroup = el("div", "alert-filter-bar compute-filter-seg compute-view-seg");
    modeGroup.setAttribute("role", "tablist");
    modeGroup.setAttribute("aria-label", "切换视图呈现形态");
    const modeDefs =
      Array.isArray(availableViews) && availableViews.length > 0
        ? availableViews.map((v) => ({
            id: v.id,
            label: v.label,
            title: v.description || v.fullTitle || v.label,
          }))
        : [
            { id: "panel", label: "面板", title: "零延迟瑞士网格精密遥测矩阵" },
            { id: "pixel", label: "像素", title: "2.5D 像素实验室" },
            { id: "3d", label: "沙盘", title: "3D 算力沙盘" },
          ];
    for (const md of modeDefs) {
      const btn = el(
        "button",
        `alert-filter-btn ${viewMode === md.id ? "is-active" : ""}`.trim(),
        md.label,
      );
      btn.type = "button";
      btn.dataset.computeViewToggle = md.id;
      btn.title = md.title;
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(viewMode === md.id));
      btn.addEventListener("click", () => onSetViewMode(md.id));
      modeGroup.appendChild(btn);
    }
    right.appendChild(modeGroup);
  }

  if (stats) {
    const filterGroup = el("div", "alert-filter-bar compute-filter-seg");
    filterGroup.setAttribute("role", "tablist");
    filterGroup.setAttribute("aria-label", "筛选计算节点");
    const filterDefs = [
      { id: "all", label: "全部节点" },
      { id: "free", label: `有空闲卡 (${stats.dispatchCardsFree})` },
      { id: "hold", label: `低负载占卡 (${stats.dispatchCardsHold})` },
    ];
    for (const fd of filterDefs) {
      const btn = el(
        "button",
        `alert-filter-btn ${filterMode === fd.id ? "is-active" : ""}`.trim(),
        fd.label,
      );
      btn.type = "button";
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(filterMode === fd.id));
      btn.addEventListener("click", () => onSetFilterMode(fd.id));
      filterGroup.appendChild(btn);
    }
    right.appendChild(filterGroup);
  }

  const actions = el("div", "compute-head-actions");
  const actionDefs = [
    { url: cfg.costLedgerUrl, label: cfg.costLedgerLabel || "资源账单" },
    { url: cfg.slurmDocUrl, label: cfg.slurmDocLabel || "Slurm 指南" },
    { url: cfg.llmDocUrl, label: cfg.llmDocLabel || "大模型 API" },
    { url: cfg.storageDocUrl, label: cfg.storageDocLabel || "存储规范" },
  ];
  for (const act of actionDefs) {
    if (!act.url) continue;
    const a = el("a", "btn btn-sm", act.label);
    a.href = act.url;
    if (String(act.url).startsWith("http://") || String(act.url).startsWith("https://")) {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    }
    actions.appendChild(a);
  }
  if (actions.childNodes.length > 0) right.appendChild(actions);
  bar.appendChild(right);
  return bar;
}

export function renderPersonalSpotlight(stats, cfg) {
  const me = stats.mySummary;
  if (!me || !me.userId) return null;
  const hasActivity = me.activeCards > 0 || me.holdCards > 0 || me.cpuCores >= 0.5;
  if (!hasActivity) return null;

  const card = el("section", `compute-my-card ${me.holdCards > 0 ? "is-hold-warn" : ""}`.trim());
  card.setAttribute("aria-label", "我的当前活跃计算资源");

  const top = el("div", "compute-my-top");
  const who = el("div", "compute-my-who");
  who.appendChild(el("span", `dot ${me.holdCards > 0 ? "warn" : "up"}`));
  who.appendChild(el("strong", "", `我的当前活跃资源 · ${me.displayName}`));
  if (me.holdCards > 0) {
    who.appendChild(el("span", "badge badge-warn", `${me.holdCards} 张卡低负载占显存 (≤5%)`));
  } else {
    who.appendChild(el("span", "badge badge-ok", "运行正常"));
  }
  top.appendChild(who);

  const actions = el("div", "compute-head-actions");
  if (cfg.workbenchUrl) {
    const wbLink = el("a", "compute-inline-btn", "管理工作台会话 →");
    wbLink.href = cfg.workbenchUrl;
    actions.appendChild(wbLink);
  }
  if (cfg.costLedgerUrl) {
    const costLink = el("a", "compute-inline-btn", "我的资源账单 →");
    costLink.href = cfg.costLedgerUrl;
    actions.appendChild(costLink);
  }
  top.appendChild(actions);
  card.appendChild(top);

  const statsWrap = el("div", "compute-my-stats");
  if (me.activeCards > 0) {
    statsWrap.appendChild(
      el("span", "compute-mini-tag", `加速卡运行中 ${me.activeCards} 卡 (${me.activeSlots.join("、")})`),
    );
  }
  if (me.holdCards > 0) {
    statsWrap.appendChild(
      el("span", "badge badge-warn", `低负载占卡 ${me.holdCards} 卡 (${me.holdSlots.join("、")})`),
    );
  }
  if (me.cpuCores >= 0.5) {
    statsWrap.appendChild(
      el("span", "compute-mini-tag", `CPU ${me.cpuCores.toFixed(1)} 核 · 内存 ${me.memGib.toFixed(0)} GiB`),
    );
  }
  if (me.nodes.size > 0 && me.activeCards === 0 && me.holdCards === 0) {
    const nodeList = [...me.nodes];
    const shownNodes = nodeList.slice(0, 5);
    for (const nh of shownNodes) {
      statsWrap.appendChild(el("span", "compute-mini-tag", nh));
    }
    if (nodeList.length > shownNodes.length) {
      const moreChip = el("span", "badge badge-accent", `+${nodeList.length - shownNodes.length} 台节点`);
      moreChip.title = `全部活跃节点（${nodeList.length} 台）：${nodeList.join("、")}`;
      statsWrap.appendChild(moreChip);
    }
  }
  card.appendChild(statsWrap);

  if (me.holdCards > 0) {
    card.appendChild(
      el(
        "div",
        "compute-my-advice",
        "提示：检测到你的交互式会话占用了加速卡显存但当前计算利用率 ≤ 5%；若已完成调试，建议及时结束会话以释放卡位。",
      ),
    );
  }
  return card;
}

export function renderTopMetricRail(stats, volInfo, cfg) {
  const rail = el("section", "compute-kpi-rail");
  rail.setAttribute("aria-label", "核心计算与存储资源概览");

  const c1 = el("article", "compute-rail-card");
  const h1 = el("div", "compute-rail-head");
  h1.appendChild(el("span", "compute-rail-label", `GPU / PPU 加速卡 (${stats.allCardsTotal})`));
  const aiBadgeTone =
    stats.dispatchCardsFree > 0 ? "badge-ok" : stats.dispatchCardsHold > 0 ? "badge-warn" : "badge-neutral";
  const aiBadgeTxt =
    stats.dispatchCardsFree > 0
      ? "有空闲"
      : stats.dispatchCardsHold > 0
        ? `${stats.dispatchCardsHold} 卡低负载`
        : stats.vramPoolPct !== null
          ? `显存 ${stats.vramPoolPct}%`
          : "在线";
  h1.appendChild(el("span", `badge ${aiBadgeTone}`, aiBadgeTxt));
  c1.appendChild(h1);

  const aiHeadline =
    stats.dispatchCardsTotal > 0
      ? `空闲 ${stats.dispatchCardsFree} / ${stats.dispatchCardsTotal} 卡`
      : stats.serviceCardsTotal > 0
        ? `公共服务 ${stats.serviceCardsTotal} 卡`
        : "0 张加速卡";
  c1.appendChild(el("div", "compute-rail-val", aiHeadline));

  const aiSubBits = [];
  if (stats.dispatchTotalVramGib > 0) {
    aiSubBits.push(`可用显存 ${stats.dispatchFreeVramGib.toFixed(0)}/${stats.dispatchTotalVramGib.toFixed(0)} GiB`);
  }
  if (stats.dispatchCardsHold > 0) aiSubBits.push(`${stats.dispatchCardsHold} 卡低负载`);
  if (stats.serviceCardsTotal > 0) aiSubBits.push(`另 ${stats.serviceCardsTotal} 卡公共服务`);
  c1.appendChild(el("div", "compute-rail-sub", aiSubBits.join(" · ") || "纳入 Slurm 统一调度"));
  rail.appendChild(c1);

  const c2 = el("article", "compute-rail-card");
  const h2 = el("div", "compute-rail-head");
  h2.appendChild(el("span", "compute-rail-label", "CPU 计算队列"));
  const physPctTxt = stats.cpuPoolPct !== null ? `物理负载 ${stats.cpuPoolPct}%` : "在线";
  h2.appendChild(
    el("span", `badge ${stats.cpuPoolPct !== null && stats.cpuPoolPct >= 88 ? "badge-warn" : "badge-ok"}`, physPctTxt),
  );
  c2.appendChild(h2);
  if (stats.slurmFreeCores !== null && stats.slurmTotalCores !== null) {
    c2.appendChild(el("div", "compute-rail-val", `空闲 ${stats.slurmFreeCores} / ${stats.slurmTotalCores} 核`));
  } else {
    c2.appendChild(
      el(
        "div",
        "compute-rail-val",
        stats.totalCpuCores > 0
          ? `空闲 ~${stats.freeCpuCores} / ${stats.totalCpuCores} 核`
          : `${stats.onlineHostsCount}/${stats.hosts.length} 台在线`,
      ),
    );
  }
  const cpuSubBits = [];
  if (stats.totalCpuCores > 0 && stats.slurmFreeCores !== null) cpuSubBits.push(`物理空闲 ~${stats.freeCpuCores} 核`);
  if (stats.totalMemMib > 0) {
    cpuSubBits.push(`可用内存 ${stats.freeMemGib.toFixed(0)}/${(stats.totalMemMib / 1024).toFixed(0)} GiB`);
  }
  c2.appendChild(
    el("div", "compute-rail-sub", cpuSubBits.join(" · ") || `在线节点 ${stats.onlineHostsCount}/${stats.hosts.length} 台`),
  );
  rail.appendChild(c2);

  let writableUsedGib = 0;
  let writableTotalGib = 0;
  let writableFreeGib = 0;
  const perPoolFreeBits = [];
  for (const v of volInfo.writableVols) {
    const u = Number(v.usedGib) || 0;
    const t = Number(v.totalGib) || 0;
    const f = Math.max(0, t - u);
    writableUsedGib += u;
    writableTotalGib += t;
    writableFreeGib += f;
    const disp = parseStorageVolumeDisplay(v, v.mount || "");
    const compactName = disp.shortTitle.replace(/\s+(AI区|基因区)$/, "");
    perPoolFreeBits.push(`${compactName} 余 ${fmtStorageGib(f)}`);
  }
  const writablePct = writableTotalGib > 0 ? Math.round((writableUsedGib / writableTotalGib) * 100) : 0;
  const storDomStatus = stats.snap?.domains?.storage?.status || "ok";
  const isStorDegraded = storDomStatus !== "ok";

  const c3 = el("article", "compute-rail-card");
  const h3 = el("div", "compute-rail-head");
  h3.appendChild(el("span", "compute-rail-label", "共享工作存储"));
  h3.appendChild(
    el(
      "span",
      `badge ${isStorDegraded || writablePct >= 88 ? "badge-warn" : "badge-ok"}`,
      isStorDegraded ? "缓存降级" : writableTotalGib > 0 ? `已用 ${writablePct}%` : "只读挂载",
    ),
  );
  c3.appendChild(h3);
  c3.appendChild(
    el(
      "div",
      "compute-rail-val",
      volInfo.writableVols.length > 0 ? `可用 ${fmtStorageGib(writableFreeGib)}` : "暂无可写存储池",
    ),
  );
  const storSubBits = [...perPoolFreeBits];
  if (volInfo.archiveVols.length > 0 && storSubBits.length < 2) {
    storSubBits.push(`含 ${volInfo.archiveVols.length} 组冷归档池`);
  }
  c3.appendChild(el("div", "compute-rail-sub", storSubBits.join(" · ") || "跨节点共享工作存储与冷归档池"));
  rail.appendChild(c3);

  const users = stats.users;
  const activeUsers = users.filter(
    (u) => (u.aiCardCount || 0) > 0 || (u.aiVramUsedGib || 0) > 0 || (u.cpuCoresUsed || 0) >= 0.1,
  );
  const topComp = [...users].sort(
    (a, b) => (b.aiVramUsedGib || 0) - (a.aiVramUsedGib || 0) || (b.cpuCoresUsed || 0) - (a.cpuCoresUsed || 0),
  )[0];
  const topStor = [...users]
    .filter((u) => (u.storageUsedGib || 0) > 0)
    .sort((a, b) => (b.storageUsedGib || 0) - (a.storageUsedGib || 0))[0];

  const c4 = el("article", "compute-rail-card");
  const h4 = el("div", "compute-rail-head");
  h4.appendChild(el("span", "compute-rail-label", "当前活跃用户"));
  h4.appendChild(
    el("span", `badge ${users.length > 0 ? "badge-ok" : "badge-neutral"}`, users.length > 0 ? "实时统计" : "待同步"),
  );
  c4.appendChild(h4);
  c4.appendChild(
    el("div", "compute-rail-val", users.length > 0 ? `${activeUsers.length} 人运行中 / ${users.length} 人` : "暂无用户记录"),
  );
  const topCompName = topComp ? getUserDisplayParts(topComp).displayName : "";
  const topStorName = topStor ? getUserDisplayParts(topStor).displayName : "";
  const uSub = [
    topComp && ((topComp.aiVramUsedGib || 0) > 0 || (topComp.cpuCoresUsed || 0) >= 0.1)
      ? `算力最高: ${topCompName}`
      : "",
    topStor ? `存储最高: ${topStorName} (${fmtStorageGib(topStor.storageUsedGib)})` : "",
  ].filter(Boolean);
  const subWrap = el("div", "compute-rail-sub");
  subWrap.appendChild(el("span", "", uSub.join(" · ") || "跨节点实时汇总算力与存储用量"));
  if (cfg.costLedgerUrl) {
    subWrap.appendChild(el("span", "", " · "));
    const ledgerLink = el("a", "compute-inline-link", "账单 →");
    ledgerLink.href = cfg.costLedgerUrl;
    subWrap.appendChild(ledgerLink);
  }
  c4.appendChild(subWrap);
  rail.appendChild(c4);

  return rail;
}

export function renderCollapsibleFoundationStrip(services, bindPersistentDetails) {
  if (!Array.isArray(services) || services.length === 0) return null;
  const okCnt = services.filter((s) => s.ok).length;
  const allOk = okCnt === services.length;

  const detailsEl = el("details", "compute-card compute-infra-details");
  bindPersistentDetails(detailsEl, "foundation-services-strip", !allOk);

  const summ = el("summary", "compute-infra-summary");
  const left = el("div", "compute-infra-sum-left");
  left.appendChild(el("span", `dot ${allOk ? "up" : "warn"}`));
  left.appendChild(el("strong", "", "集群基础服务状态"));
  left.appendChild(el("span", `badge ${allOk ? "badge-ok" : "badge-warn"}`, `${okCnt}/${services.length} 正常`));
  for (const svc of services) {
    const shortName = String(svc.name || svc.id || "").split("(")[0].trim();
    left.appendChild(el("span", "compute-mini-tag", shortName));
  }
  summ.appendChild(left);
  summ.appendChild(el("span", "compute-muted", "展开服务详情 ▾"));
  detailsEl.appendChild(summ);

  const grid = el("div", "compute-services-grid compute-infra-body");
  for (const svc of services) {
    const card = el("article", "compute-svc-item");
    const top = el("div", "compute-svc-top");
    const nWrap = el("div", "compute-svc-name-wrap");
    nWrap.appendChild(el("span", `dot ${stateDotTone(svc.state)}`.trim()));
    nWrap.appendChild(el("strong", "compute-svc-name", svc.name || svc.id));
    top.appendChild(nWrap);
    top.appendChild(el("span", `badge ${stateBadgeTone(svc.state)}`, stateLabelZh(svc.state)));
    card.appendChild(top);

    if (svc.summary) card.appendChild(el("div", "compute-svc-summary", svc.summary));

    const metrics = svc.metrics && typeof svc.metrics === "object" ? Object.entries(svc.metrics) : [];
    const detailPairs = metrics.filter(([k]) => k !== "角色" && k !== "Role").slice(0, 3);
    if (detailPairs.length > 0) {
      const kvList = el("div", "compute-svc-kv");
      for (const [k, v] of detailPairs) {
        const r = el("div", "compute-svc-kv-row");
        r.appendChild(el("span", "compute-svc-k", k));
        r.appendChild(el("strong", "compute-svc-v", String(v)));
        kvList.appendChild(r);
      }
      card.appendChild(kvList);
    }
    grid.appendChild(card);
  }
  detailsEl.appendChild(grid);
  return detailsEl;
}
