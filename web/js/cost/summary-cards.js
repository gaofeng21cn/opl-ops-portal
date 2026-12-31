import {
  cleanPublicItemLabel,
  el,
  fmtCompactCount,
  fmtHours,
  fmtQuotaPair,
  fmtStorageGib,
  fmtTokenCount,
  fmtWindowLabel,
  fmtYuan,
  getUserDisplayParts,
  makeSplitBar,
  renderDeltaBadge,
  svgEl,
} from "./format.js?v=20261231v30";

function makeSingleFillBar(pct, fillClass, trackClass = "cap-bar") {
  const bar = el("div", trackClass);
  bar.setAttribute("aria-hidden", "true");
  const fill = el("div", `cap-fill ${fillClass}`.trim());
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  fill.style.width = `${clamped > 0 ? Math.max(4, clamped) : 0}%`;
  bar.appendChild(fill);
  return bar;
}

export function renderRateDrawer({ rateDrawerOpen, cloudCost, sym, onClose }) {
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
    if (onClose) onClose();
  });
  dHead.appendChild(closeBtn);
  drawer.appendChild(dHead);

  const cols = el("div", "cost-rate-grid");
  const addRateRow = (ul, label, valText, highlight = false) => {
    const li = el("li", `cost-rate-row ${highlight ? "is-highlight" : ""}`.trim());
    li.appendChild(el("span", "cost-rate-k", label));
    li.appendChild(el("strong", "cost-rate-v compute-mono", valText));
    ul.appendChild(li);
  };

  const c1 = el("div", "cost-rate-col");
  const c1Head = el("div", "cost-rate-col-head");
  c1Head.appendChild(el("span", "compute-legend-dot is-compute"));
  c1Head.appendChild(el("strong", "", "加速卡与通用算力"));
  c1.appendChild(c1Head);
  const l1 = el("ul", "cost-rate-list");
  addRateRow(l1, "A100 加速卡", `${sym}${rA100.toFixed(0)} / 卡时`);
  addRateRow(l1, rPro === rPpu ? "PPU / PRO 6000 大显存卡" : "PPU 加速卡", `${sym}${rPpu.toFixed(0)} / 卡时`);
  if (rPro !== rPpu) {
    addRateRow(l1, "PRO 6000 加速卡", `${sym}${rPro.toFixed(0)} / 卡时`);
  }
  addRateRow(l1, "RTX 3090 加速卡", `${sym}${r3090.toFixed(0)} / 卡时`);
  addRateRow(l1, "通用 CPU（含 4GiB/核内存）", `${sym}${cpuRate.toFixed(2)} / 核时`);
  addRateRow(l1, "超配大内存附加", `${sym}${memExtraRate.toFixed(2)} / GiB·时`);
  c1.appendChild(l1);
  c1.appendChild(el("p", "cost-rate-note", "加速卡作业单价已含宿主机配套 CPU 与内存，绝不重复叠加计费。"));
  cols.appendChild(c1);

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
  addRateRow(l2, "共享热存储池", `${sym}${rHot.toFixed(2)} / GiB·月 (≈${sym}${Math.round(rHot * 1024)}/TiB·月)`);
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

export function renderDailyTrendCard(dailyTrend, sym, hasTokenCost) {
  if (!Array.isArray(dailyTrend) || dailyTrend.length < 2) return null;
  const days = dailyTrend.slice(-14);
  const maxTotal = Math.max(10, ...days.map((d) => Number(d.totalYuan) || 0));
  const fullDays = days.filter((d) => !d.isPartial);
  const avgBase = fullDays.length > 0 ? fullDays : days;
  const avgDaily = avgBase.reduce((acc, d) => acc + (Number(d.totalYuan) || 0), 0) / Math.max(1, avgBase.length);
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
  leg.appendChild(el("span", "compute-kpi-legend-item cost-trend-avg-key", `均值 ${fmtYuan(avgDaily, sym)}/天`));
  left.appendChild(leg);
  head.appendChild(left);

  const defaultSummaryText = peakDay
    ? `峰值 ${String(peakDay.day || "").slice(5)} (${fmtYuan(peakDay.totalYuan || 0, sym)}) · 悬停柱体查看单日分项`
    : `日均 ${fmtYuan(avgDaily, sym)}/天`;
  const readout = el("div", "cost-trend-readout compute-mono", defaultSummaryText);
  head.appendChild(readout);
  card.appendChild(head);

  const mag = 10 ** Math.floor(Math.log10(maxTotal));
  const norm = maxTotal / mag;
  const niceMult =
    norm <= 1.2 ? 1.2 : norm <= 1.5 ? 1.5 : norm <= 2 ? 2 : norm <= 3 ? 3 : norm <= 4 ? 4 : norm <= 6 ? 6 : norm <= 8 ? 8 : 10;
  const yMax = Math.max(10, niceMult * mag);
  const gridFracs = niceMult % 3 === 0 ? [0, 1 / 3, 2 / 3, 1] : [0, 0.5, 1];

  const W = 1320;
  const H = 156;
  const padL = 52;
  const padR = 14;
  const padT = 12;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const baseY = padT + plotH;

  const fmtAxisY = (v) => {
    if (v <= 0) return `${sym}0`;
    if (v >= 10000) return `${sym}${(v / 1000).toFixed(Math.round(v) % 1000 === 0 ? 0 : 1)}k`;
    if (v >= 1000) return `${sym}${(v / 1000).toFixed(Math.round(v) % 1000 === 0 ? 0 : 1)}k`;
    return `${sym}${Math.round(v)}`;
  };

  const svg = svgEl("svg", {
    viewBox: `0 0 ${W} ${H}`,
    class: "cost-trend-svg",
    role: "img",
    "aria-label": `近 ${days.length} 天日成本堆叠柱状趋势图`,
  });

  for (const frac of gridFracs) {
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
  const barW = Math.min(46, Math.max(14, slotW * 0.54));

  const formatDayReadout = (d) => {
    const parts = [
      `${d.day}${d.isPartial ? " (今日实时)" : ""}`,
      `总计 ${fmtYuan(d.totalYuan || 0, sym)}`,
      `算 ${fmtYuan(d.computeYuan || 0, sym)}`,
      `存 ${fmtYuan(d.storageYuan || 0, sym)}`,
    ];
    if (hasTokenCost) parts.push(`Token ${fmtYuan(d.tokenYuan || 0, sym)}`);
    if ((Number(d.idleWasteYuan) || 0) >= 20) parts.push(`空占 ${fmtYuan(d.idleWasteYuan, sym)}`);
    return parts.join(" · ");
  };

  days.forEach((d, idx) => {
    const cx = padL + slotW * (idx + 0.5);
    const bx = cx - barW / 2;
    const g = svgEl("g", { class: `cost-trend-col ${d.isPartial ? "is-partial" : ""}`.trim() });

    g.appendChild(
      svgEl("rect", {
        x: (padL + slotW * idx + 2).toFixed(1),
        y: padT,
        width: Math.max(4, slotW - 4).toFixed(1),
        height: plotH,
        rx: 5,
        class: "cost-trend-col-bg",
      }),
    );

    const segs = [
      { val: Math.max(0, Number(d.computeYuan) || 0), cls: "is-compute" },
      { val: Math.max(0, Number(d.storageYuan) || 0), cls: "is-storage" },
      ...(hasTokenCost ? [{ val: Math.max(0, Number(d.tokenYuan) || 0), cls: "is-token" }] : []),
    ].filter((s) => s.val > 0);

    let curBottom = baseY;
    segs.forEach((seg, sIdx) => {
      const rawH = (seg.val / yMax) * plotH;
      const gap = sIdx > 0 && rawH > 3.5 && curBottom - padT > 5 ? 0.9 : 0;
      const topEdge = curBottom - gap;
      const h = Math.max(1.8, Math.min(topEdge - padT, rawH - gap));
      const y = topEdge - h;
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

    if (days.length <= 10 || idx % 2 === 0 || idx === days.length - 1) {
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

export function renderPublicPoolsSection({ pub, sym, publicPoolsOpen, onToggleOpen }) {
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
  det.open = Boolean(publicPoolsOpen);
  det.addEventListener("toggle", () => {
    if (onToggleOpen) onToggleOpen(det.open);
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
        li.appendChild(el("span", "compute-pub-label", cleanPublicItemLabel(r)));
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

export function renderPersonalCostSpotlight({
  users,
  viewerKey,
  activeWinKey,
  sym,
  hasTokenCost,
  getBilling,
  onLocateSelf,
}) {
  if (!viewerKey) return null;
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
  if (myIdx < 0) return null;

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
  const myGov = me.governance && typeof me.governance === "object" ? me.governance : null;
  const myBud =
    (myGov?.budget && typeof myGov.budget === "object" ? myGov.budget : null) ||
    (me.budget && typeof me.budget === "object" ? me.budget : null);

  const myCard = el("div", "compute-my-card cost-my-spotlight");
  const myTop = el("div", "compute-my-top");
  const myWho = el("div", "compute-my-who");
  myWho.appendChild(el("span", "badge badge-accent", "我的账单"));
  myWho.appendChild(el("strong", "cost-my-name", `${mp.displayName} (${mp.userId})`));
  myWho.appendChild(
    el("span", "badge badge-neutral", `${fmtWindowLabel(activeWinKey)} #${myIdx + 1} / ${rankedAll.length}`),
  );
  if (myGov || myBud) {
    const myAcc = myGov?.computeAccess && typeof myGov.computeAccess === "object" ? myGov.computeAccess : null;
    const myAccLbl = myAcc?.label || myGov?.gpuCapability || "";
    const hasTempChip = Array.isArray(myAcc?.chips) && myAcc.chips.some((c) => Boolean(c?.temp));
    if (myAccLbl) {
      myWho.appendChild(el("span", `badge ${hasTempChip ? "badge-accent" : "badge-neutral"}`, myAccLbl));
    }
    const expTag = myGov?.expiryLabel || "长期";
    const budTag =
      myBud && Number(myBud.budgetYuan) > 0
        ? `额度 ${fmtYuan(myBud.spentYuan, sym)}/${fmtYuan(myBud.budgetYuan, sym)}${myBud.includeToken ? "" : "（不含Token）"}`
        : "预算不限";
    const govTone =
      myBud && (myBud.blocked || ["warn", "exceeded", "expired"].includes(String(myBud.state || "")))
        ? "badge-warn"
        : "badge-neutral";
    myWho.appendChild(el("span", `badge ${govTone}`, `${expTag} · ${budTag}`));
    if (myGov?.qosBoost && !hasTempChip) {
      myWho.appendChild(el("span", "badge badge-accent", `+提权 ${myGov.qosBoost.summary || "临时"}`));
    }
  }
  const myDelta = renderDeltaBadge(mb.vs30dPct, false);
  if (myDelta) myWho.appendChild(myDelta);
  myTop.appendChild(myWho);

  const locateBtn = el("button", "btn btn-sm cost-locate-self-btn", "定位我的明细 ↓");
  locateBtn.type = "button";
  locateBtn.addEventListener("click", () => {
    if (onLocateSelf) onLocateSelf(myRowKey);
  });
  myTop.appendChild(locateBtn);
  myCard.appendChild(myTop);

  const myGrid = el("div", "cost-my-grid");

  // Tile 1: Total Cost + 3-way Split Bar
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

  // Tile 2: Compute Cost + Share Bar
  const t2 = el("div", "cost-my-tile");
  t2.appendChild(el("span", "cost-my-tile-lbl", "算力折算与卡时"));
  t2.appendChild(el("strong", "cost-my-tile-val compute-mono", fmtYuan(myComp, sym)));
  const compSharePct = myTot > 0 ? (myComp / myTot) * 100 : 0;
  t2.appendChild(makeSingleFillBar(compSharePct, "is-compute", "cap-bar cost-my-bar"));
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

  // Tile 3: Storage Footprint + Quota/Share Bar
  const t3 = el("div", "cost-my-tile");
  t3.appendChild(el("span", "cost-my-tile-lbl", "在盘容量与月折算"));
  t3.appendChild(el("strong", "cost-my-tile-val compute-mono", fmtStorageGib(me.storageUsedGib ?? 0)));
  const storBarPct = sq && Number(sq.quotaGib) > 0 ? sqPct : myTot > 0 ? (myStor / myTot) * 100 : 0;
  const storBarTone = sqPct >= 95 ? "is-danger" : sqPct >= 80 ? "is-warn" : "is-storage";
  t3.appendChild(makeSingleFillBar(storBarPct, storBarTone, "cap-bar cost-my-bar"));
  t3.appendChild(
    el(
      "span",
      "cost-my-tile-sub compute-mono",
      sq && Number(sq.quotaGib) > 0
        ? `配额 ${sqPct.toFixed(1)}% (${fmtQuotaPair(sq.usedGib, sq.quotaGib)})`
        : `月折算 ≈${fmtYuan(myStorMo, sym)}/月`,
    ),
  );
  myGrid.appendChild(t3);

  // Tile 4: Token Cost & Compute Health + Share Bar
  const t4 = el("div", "cost-my-tile");
  if (hasTokenCost) {
    t4.appendChild(el("span", "cost-my-tile-lbl", "大模型 Token 与健康"));
    t4.appendChild(el("strong", "cost-my-tile-val compute-mono", fmtYuan(myTok, sym)));
    const tokSharePct = myTot > 0 ? (myTok / myTot) * 100 : 0;
    t4.appendChild(
      makeSingleFillBar(
        myTok > 0 ? tokSharePct : myWaste >= 20 ? 35 : 100,
        myTok > 0 ? "is-token" : myWaste >= 20 ? "is-warn" : "is-ok",
        "cap-bar cost-my-bar",
      ),
    );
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
      el("strong", "cost-my-tile-val compute-mono", myWaste >= 20 ? `空占 ${myWasteH.toFixed(1)}h` : "节奏良好 ✓"),
    );
    t4.appendChild(makeSingleFillBar(myWaste >= 20 ? 40 : 100, myWaste >= 20 ? "is-warn" : "is-ok", "cap-bar cost-my-bar"));
    t4.appendChild(
      el("span", "cost-my-tile-sub", myWaste >= 20 ? `折算 ${fmtYuan(myWaste, sym)} 可优化` : "无显著低算力空占卡"),
    );
  }
  myGrid.appendChild(t4);
  myCard.appendChild(myGrid);

  let advice = "";
  let adviceTone = "";
  if (myBud && myBud.blocked) {
    advice = `课题「${myBud.label || myBud.policyId || "当前周期"}」${myBud.state === "expired" ? "使用周期已到期" : `等效额度已用尽（${fmtYuan(myBud.spentYuan, sym)} / ${fmtYuan(myBud.budgetYuan, sym)}）`}，已暂停提交新作业（在跑作业不受影响）。`;
    adviceTone = "is-warn";
  } else if (myBud && ["warn", "exceeded", "expired"].includes(String(myBud.state || ""))) {
    advice = `周期额度提醒：已用 ${fmtYuan(myBud.spentYuan, sym)} / ${fmtYuan(myBud.budgetYuan, sym)}（${Number(myBud.usedPct || 0).toFixed(1)}%${myBud.includeToken ? "" : "，不含外部网关 Token"}），请合理规划资源。`;
    adviceTone = "is-warn";
  } else if (myLiveHold > 0) {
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
  return myCard;
}

export function appendCostOverviewBlocks(
  sec,
  {
    users,
    activeWin,
    activeWinKey,
    cloudCost,
    sym,
    hasTokenCost,
    activeCount,
    idleWasteCount,
    userFilter,
    publicPoolsOpen,
    getBilling,
    classifyTierBucket,
    onSetFilter,
    onTogglePublicPools,
  },
) {
  const sum = activeWin?.summary;
  if (!sum) return;

  const strip = el("div", "compute-cost-strip cost-bento-strip");
  const grandCost = Number(sum.personalTotalYuan) || 0;
  const compCost = (Number(sum.cpuYuan) || 0) + (Number(sum.gpuYuan) || 0);
  const storCost = Number(sum.storageYuan) || 0;
  const tokCost = Number(sum.tokenYuan) || 0;
  const totGpuH =
    Number(sum.gpuHoursTotal) || users.reduce((acc, u) => acc + (Number(getBilling(u)?.gpuHoursTotal) || 0), 0);
  const totCpuH =
    Number(sum.cpuCoreHours) || users.reduce((acc, u) => acc + (Number(getBilling(u)?.cpuCoreHours) || 0), 0);
  const totStorGib = users.reduce((acc, u) => acc + (Number(u?.storageUsedGib) || 0), 0);
  const totTokVol =
    Number(sum.tokenTotalTokens) || users.reduce((acc, u) => acc + (Number(getBilling(u)?.tokenTotalTokens) || 0), 0);
  const totTokReqs = Number(sum.tokenRequests) || 0;
  const effDays = Math.max(0.25, Number(activeWin.activeSpanDays || activeWin.effectiveDays) || 7);
  const dailyAvg = Number(sum.dailyAvgYuan) || grandCost / effDays;
  const sharePct = (v) => (grandCost > 0 ? `${Math.round((v / grandCost) * 100)}%` : "0%");

  // Bento Card 1: Total Cost
  const k1 = el("div", "compute-cost-kpi cost-bento-kpi");
  const k1Top = el("div", "cost-kpi-top");
  k1Top.appendChild(el("div", "compute-cost-kpi-label", `${fmtWindowLabel(activeWinKey)}全员总成本`));
  const sumDelta = renderDeltaBadge(sum.vs30dPct, true);
  if (sumDelta) k1Top.appendChild(sumDelta);
  else k1Top.appendChild(el("span", "cost-kpi-pill compute-mono", `日均 ${fmtYuan(dailyAvg, sym)}`));
  k1.appendChild(k1Top);

  const k1ValRow = el("div", "cost-kpi-val-row");
  k1ValRow.appendChild(el("div", "compute-cost-kpi-val cost-kpi-hero-val", fmtYuan(grandCost, sym)));
  if (sumDelta) k1ValRow.appendChild(el("span", "compute-mono-sub", `日均 ${fmtYuan(dailyAvg, sym)}/天`));
  k1.appendChild(k1ValRow);

  k1.appendChild(
    makeSplitBar(
      [
        { value: compCost, cls: "is-compute", title: "算力" },
        { value: storCost, cls: "is-storage", title: "存储" },
        ...(hasTokenCost ? [{ value: tokCost, cls: "is-token", title: "Token" }] : []),
      ],
      "compute-split-bar compute-kpi-bar",
    ),
  );

  const k1Sub = el("div", "compute-cost-kpi-sub compute-kpi-legend");
  const addLegendItem = (cls, text) => {
    const sp = el("span", "compute-kpi-legend-item");
    sp.appendChild(el("span", `compute-legend-dot ${cls}`));
    sp.appendChild(el("span", "", text));
    k1Sub.appendChild(sp);
  };
  addLegendItem("is-compute", `算 ${fmtYuan(compCost, sym)} (${sharePct(compCost)})`);
  addLegendItem("is-storage", `存 ${fmtYuan(storCost, sym)} (${sharePct(storCost)})`);
  if (hasTokenCost) addLegendItem("is-token", `Token ${fmtYuan(tokCost, sym)} (${sharePct(tokCost)})`);
  k1.appendChild(k1Sub);
  strip.appendChild(k1);

  // Bento Card 2: Compute & Model Throughput (symmetric 4-row subgrid with split bar)
  const k2 = el("div", "compute-cost-kpi cost-bento-kpi");
  const k2Top = el("div", "cost-kpi-top");
  k2Top.appendChild(el("div", "compute-cost-kpi-label", `${fmtWindowLabel(activeWinKey)}算力与模型吞吐`));
  k2Top.appendChild(el("span", "cost-kpi-pill compute-mono", `活跃 ${sum.activeBilledUsers || activeCount} 人`));
  k2.appendChild(k2Top);
  const k2Main =
    hasTokenCost && totTokVol > 0
      ? `${fmtHours(totGpuH)} 卡时 · ${fmtTokenCount(totTokVol)} tok`
      : `${fmtHours(totGpuH)} 卡时 · ${fmtHours(totCpuH)} 核时`;
  k2.appendChild(el("div", "compute-cost-kpi-val is-dual-metric", k2Main));
  k2.appendChild(
    makeSplitBar(
      hasTokenCost
        ? [
            { value: Math.max(1, compCost), cls: "is-compute", title: "算力消耗" },
            { value: Math.max(0, tokCost), cls: "is-token", title: "模型调用" },
          ]
        : [
            { value: Math.max(1, Number(sum.gpuYuan) || 0), cls: "is-compute", title: "GPU/PPU" },
            { value: Math.max(0, Number(sum.cpuYuan) || 0), cls: "is-ok", title: "CPU" },
          ],
      "compute-split-bar compute-kpi-bar",
    ),
  );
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

  // Bento Card 3: Low-Util GPU Hold Reminder (symmetric 4-row subgrid with proportion bar)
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
    if (onSetFilter) onSetFilter(isIdleFilterOn ? "all" : "idle_waste");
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
  } else {
    k3Top.appendChild(el("span", "cost-kpi-pill compute-mono", "健康"));
  }
  k3.appendChild(k3Top);
  k3.appendChild(el("div", "compute-cost-kpi-val", fmtYuan(wasteYuan, sym)));
  k3.appendChild(
    makeSingleFillBar(wasteHours > 0 ? wasteSharePct : 0, wasteSharePct >= 15 ? "is-warn" : "is-storage", "cap-bar compute-kpi-bar"),
  );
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

  // Bento Card 4: Personal Storage Scale & Monthly Run-Rate (symmetric 4-row subgrid with tracking bar)
  const k4 = el("div", "compute-cost-kpi cost-bento-kpi");
  const k4Top = el("div", "cost-kpi-top");
  k4Top.appendChild(el("div", "compute-cost-kpi-label", "个人在盘规模与月折算"));
  k4Top.appendChild(el("span", "cost-kpi-pill compute-mono", fmtStorageGib(totStorGib)));
  k4.appendChild(k4Top);
  k4.appendChild(el("div", "compute-cost-kpi-val", `${fmtYuan(sum.storageMonthlyYuan || 0, sym)}/月`));
  const trkDays = Number(activeWin.storageTrackedDays) || 0;
  const winEffDays = Math.max(0.1, Number(activeWin.effectiveDays) || 1);
  const trackedPct = Math.min(100, (trkDays / winEffDays) * 100);
  k4.appendChild(makeSingleFillBar(trackedPct, "is-storage", "cap-bar compute-kpi-bar"));
  k4.appendChild(
    el(
      "div",
      "compute-cost-kpi-sub",
      `在册计费 ${sum.totalBilledUsers || users.length} 人 · 实采 ${trkDays.toFixed(1)} / ${Number(activeWin.effectiveDays || 0).toFixed(1)} 天`,
    ),
  );
  strip.appendChild(k4);
  sec.appendChild(strip);

  const trendEl = renderDailyTrendCard(cloudCost?.dailyTrend, sym, hasTokenCost);
  if (trendEl) sec.appendChild(trendEl);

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
        seg.style.flex = `${Math.max(1.5, pct).toFixed(2)} 1 0%`;
        seg.title = `${ts.label}：${fmtYuan(ts.total, sym)} (${pct.toFixed(1)}%)`;
        barTrack.appendChild(seg);
      }
      const isSelected = userFilter === ts.id;
      const chip = el("button", `compute-tier-chip ${ts.cls} ${isSelected ? "is-active" : ""}`);
      chip.type = "button";
      chip.setAttribute("aria-pressed", isSelected ? "true" : "false");
      chip.title = isSelected ? "点击取消该分组筛选" : `点击仅查看${ts.label}`;
      chip.addEventListener("click", () => {
        if (onSetFilter) onSetFilter(isSelected ? "all" : ts.id);
      });
      const chipTop = el("span", "cost-tier-chip-top");
      chipTop.appendChild(el("span", "compute-tier-dot"));
      chipTop.appendChild(el("strong", "", ts.label));
      chipTop.appendChild(el("span", "cost-tier-pct compute-mono", `${pct.toFixed(1)}%`));
      chip.appendChild(chipTop);
      chip.appendChild(
        el("span", "compute-tier-meta", `${ts.users} 人 · ${fmtYuan(ts.total, sym)} · 占盘 ${fmtYuan(ts.storMo, sym)}/月`),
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

  const pubEl = renderPublicPoolsSection({
    pub: cloudCost?.publicPools,
    sym,
    publicPoolsOpen,
    onToggleOpen: onTogglePublicPools,
  });
  if (pubEl) sec.appendChild(pubEl);
}
