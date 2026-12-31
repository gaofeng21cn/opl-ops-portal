import { el, fmtStorageGib, getUserDisplayParts } from "../cost/format.js?v=20261231v30";
import {
  buildAcceleratorSpecSummary,
  buildQuickLaunchRow,
  fmtUptime,
  formatScopedCores,
  GENERIC_SERVICE_OWNERS,
  MASKED_IP_LABEL,
  ROOT_VOLUME_LABEL,
  stateDotTone,
  stripRedundantHostPrefix,
} from "./state.js?v=20261231v30";

export function renderHostSystemMeters(h, row) {
  const sysGrid = el("div", "compute-sys-meters");
  const addMeter = (label, rightTxt, pct, warnThreshold = 88) => {
    const m = el("div", "compute-meter-item");
    const meta = el("div", "compute-meter-meta");
    meta.appendChild(el("span", "", label));
    meta.appendChild(el("span", "compute-mono", rightTxt));
    m.appendChild(meta);
    const b = el("div", "cap-bar");
    const f = el("div", `cap-fill ${pct >= 94 ? "is-danger" : pct >= warnThreshold ? "is-warn" : ""}`.trim());
    f.style.width = `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`;
    b.appendChild(f);
    m.appendChild(b);
    sysGrid.appendChild(m);
  };

  const nodeId = h.nodeId || h.id || h.hostName || "";
  const cpuPctVal = typeof h.cpuUtilPct1m === "number" ? h.cpuUtilPct1m : h.cpuPct;
  if (typeof cpuPctVal === "number") {
    addMeter(
      "物理 CPU 利用率",
      row.hostCores > 0
        ? `${cpuPctVal.toFixed(1)}% · Load ${(h.load1 || 0).toFixed(1)} / ${row.hostCores}核`
        : `${cpuPctVal.toFixed(1)}%`,
      cpuPctVal,
    );
  }
  if (h.memTotalMib > 0) {
    const usedMib = Math.max(0, h.memTotalMib - (h.memAvailMib || 0));
    const mPct = Math.round((usedMib / h.memTotalMib) * 100);
    addMeter("物理内存占用", `${(usedMib / 1024).toFixed(0)} / ${(h.memTotalMib / 1024).toFixed(0)} GiB (${mPct}%)`, mPct);
  }
  if (typeof h.diskUsedPct === "number") {
    addMeter("系统根分区", `${h.diskUsedPct.toFixed(1)}%`, h.diskUsedPct, 85);
  }
  for (const v of h.storageVolumes || []) {
    if (v.mount === "/" || v.label === ROOT_VOLUME_LABEL) continue;
    const cleanName = stripRedundantHostPrefix(v.shortTitle || v.label, h.hostName, nodeId, h.id);
    const mountLabel = v.mount && String(v.mount).startsWith("/") ? String(v.mount) : cleanName;
    const vPct = Number(v.usedPct) || 0;
    addMeter(`本地盘 ${mountLabel}`, `${fmtStorageGib(v.usedGib)} / ${fmtStorageGib(v.totalGib)} (${vPct.toFixed(0)}%)`, vPct, 85);
  }
  return sysGrid;
}

export function renderAcceleratorHostCard(row, { cfg, bindPersistentDetails, onLocateInfra, canLocateInfra }) {
  const h = row.host;
  const nodeId = h.nodeId || h.id || h.hostName;
  const card = el(
    "article",
    [
      "compute-host-card",
      row.isWideHost ? "is-wide-host" : "is-std-host",
      row.freeCards > 0 && !row.isInferenceService ? "has-free-gpu" : "",
      row.freeCards === 0 && row.holdCards > 0 ? "has-hold-gpu" : "",
    ]
      .filter(Boolean)
      .join(" "),
  );

  const head = el("div", "compute-host-head");
  const topLine = el("div", "compute-host-head-top");
  const titleGroup = el("div", "compute-node-top");
  titleGroup.appendChild(el("span", `dot ${stateDotTone(h.state)}`.trim()));
  const nodeTitleEl = el("strong", "compute-node-title compute-mono", nodeId);
  if (h.ip && h.ip !== MASKED_IP_LABEL) nodeTitleEl.title = `${nodeId} · ${h.ip}`;
  titleGroup.appendChild(nodeTitleEl);
  const hwSpec = buildAcceleratorSpecSummary(row.discrete);
  if (hwSpec) titleGroup.appendChild(el("span", "compute-hw-spec", hwSpec));
  topLine.appendChild(titleGroup);
  topLine.appendChild(el("span", `badge ${row.statusTone}`, row.statusText));
  head.appendChild(topLine);

  const metaBar = el("div", "compute-host-meta-bar");
  const metaLeft = el("div", "compute-node-sub");
  if (row.partitionId) metaLeft.appendChild(el("span", "compute-mini-tag", row.partitionId));
  if (row.slurmInfo.allocCores !== null && row.slurmInfo.totalCores !== null) {
    const drainSuffix = row.slurmInfo.isDrained
      ? row.isInferenceService
        ? " · 服务隔离"
        : " · 排空中"
      : "";
    metaLeft.appendChild(
      el("span", "compute-mini-tag", `CPU ${row.slurmInfo.allocCores}/${row.slurmInfo.totalCores}核${drainSuffix}`),
    );
  }
  if (onLocateInfra && canLocateInfra && canLocateInfra(nodeId)) {
    const locBtn = el("button", "compute-inline-btn", "U位");
    locBtn.type = "button";
    locBtn.title = "在机房机柜物理立面图中定位该服务器";
    locBtn.addEventListener("click", () => onLocateInfra(nodeId));
    metaLeft.appendChild(locBtn);
  }
  metaBar.appendChild(metaLeft);

  const metaRight = el("div", "compute-host-actions-inline");
  const cardLaunchRow = buildQuickLaunchRow(cfg, row);
  if (cardLaunchRow) {
    metaRight.appendChild(cardLaunchRow);
  } else if (row.isInferenceService && cfg.llmDocUrl) {
    const apiBtn = el("a", "compute-inline-btn compute-launch-link", "API 文档 →");
    apiBtn.href = cfg.llmDocUrl;
    metaRight.appendChild(apiBtn);
  }
  if (metaRight.childNodes.length > 0) metaBar.appendChild(metaRight);
  head.appendChild(metaBar);
  card.appendChild(head);

  const occStrip = el("div", "compute-occupant-strip");
  const chips = el("div", "compute-chip-wrap");
  if (row.isInferenceService) {
    chips.appendChild(el("span", "badge badge-accent", row.liveServiceSummary));
  }
  const shownCpuForGpuOwner = new Set();
  for (const [uidKey, info] of row.holdByOwner.entries()) {
    const hasHostCpu = !row.activeByOwner.has(uidKey) && (info.cpuCores >= 0.5 || info.memGib >= 4);
    if (hasHostCpu) shownCpuForGpuOwner.add(uidKey);
    const cpuSuffix = hasHostCpu ? ` · CPU ${formatScopedCores(info.cpuCores)}核/${info.memGib.toFixed(0)}G` : "";
    const holdChip = el(
      "span",
      "badge badge-warn",
      `${info.label} · 低负载 ${info.cards}卡 / ${info.gib.toFixed(0)}G (${info.util.toFixed(0)}%)${cpuSuffix}`,
    );
    holdChip.title = "10 分钟滑动窗口计算利用率 ≤ 5% 且显存持续占用，可联系该用户确认是否释放";
    chips.appendChild(holdChip);
  }
  for (const [uidKey, info] of row.activeByOwner.entries()) {
    const hasHostCpu = !shownCpuForGpuOwner.has(uidKey) && (info.cpuCores >= 0.5 || info.memGib >= 4);
    const cpuSuffix = hasHostCpu ? ` · CPU ${formatScopedCores(info.cpuCores)}核/${info.memGib.toFixed(0)}G` : "";
    chips.appendChild(
      el(
        "span",
        "badge badge-neutral",
        `${info.label} · ${info.cards}卡 / ${info.gib.toFixed(0)}G (利用率 ${info.maxUtil.toFixed(0)}%)${cpuSuffix}`,
      ),
    );
  }
  for (const u of row.cpuHeavyUsers) {
    const uparts = getUserDisplayParts(u);
    const dispCores = typeof u.scopedCpuCores === "number" ? u.scopedCpuCores : u.cpuCoresUsed || 0;
    const dispMem = typeof u.scopedMemGib === "number" ? u.scopedMemGib : u.memUsedGib || 0;
    const uChip = el(
      "span",
      "badge badge-neutral",
      `${uparts.pairedLabel} · CPU ${formatScopedCores(dispCores)}核 / ${dispMem.toFixed(0)}G`,
    );
    if (u.usageScoped) uChip.title = "仅统计本节点上的实时核数与内存（非全集群总计）";
    chips.appendChild(uChip);
  }
  if (chips.childNodes.length > 0) {
    occStrip.appendChild(chips);
  } else {
    occStrip.appendChild(el("span", "compute-occupant-idle", "当前无活跃占用进程 · 全部卡位可直接申请"));
  }
  card.appendChild(occStrip);

  const gpuBlock = el("div", "compute-gpu-block");
  const gHead = el("div", "compute-gpu-head");
  const vramUsedGib = (row.usedVramMib / 1024).toFixed(0);
  const vramTotGib = (row.totalVramMib / 1024).toFixed(0);
  const vramHostPct = row.totalVramMib > 0 ? Math.round((row.usedVramMib / row.totalVramMib) * 100) : 0;
  const cpuPctDisp = typeof h.cpuUtilPct1m === "number" ? h.cpuUtilPct1m : h.cpuPct;
  gHead.appendChild(el("span", "compute-mono-sub", `总显存 ${vramUsedGib} / ${vramTotGib} GiB (${vramHostPct}%)`));
  gHead.appendChild(
    el(
      "span",
      "compute-mono-sub",
      `CPU ${typeof cpuPctDisp === "number" ? `${cpuPctDisp.toFixed(0)}%` : "--"} · 可用内存 ${row.freeMemGib.toFixed(0)}/${row.totalMemGib.toFixed(0)} GiB`,
    ),
  );
  gpuBlock.appendChild(gHead);

  const slotGrid = el("div", `compute-slot-grid ${row.isWideHost ? "is-slots-16" : "is-slots-8"}`);
  for (const g of row.discrete) {
    const rawVu = typeof g.memUsedMib === "number" ? g.memUsedMib : g.vramUsedMib;
    const rawVt = typeof g.memTotalMib === "number" ? g.memTotalMib : g.vramTotalMib;
    const hasVram = typeof rawVt === "number" && rawVt > 0 && typeof rawVu === "number";
    const vu = hasVram ? rawVu : 0;
    const vt = hasVram ? rawVt : 0;
    const vramPct = hasVram ? Math.min(100, Math.round((vu / vt) * 100)) : 0;
    const util = typeof g.utilPct === "number" ? Math.max(0, Math.min(100, g.utilPct)) : 0;
    const gState = g.state || "free";

    const hasLoadedService = gState === "service";
    const isReservedEmpty =
      gState === "reserved" || (row.isInferenceService && !hasLoadedService && row.slurmInfo.isDrained);
    const isIdle = gState === "free" && !isReservedEmpty;
    const isHold = gState === "hold";
    const isActiveRun = !hasLoadedService && !isReservedEmpty && !isIdle && !isHold;

    const prefix =
      g.vendor === "ppu" ? `PPU #${g.index}` : g.vendor === "ascend" ? `NPU #${g.index}` : `GPU #${g.index}`;
    const firstDetail = Array.isArray(g.ownerDetails) && g.ownerDetails.length > 0 ? g.ownerDetails[0] : null;
    const rawFirst = firstDetail
      ? String(firstDetail.serviceName || firstDetail.displayName || firstDetail.userId || "").trim()
      : "";

    let tagTxt = "运行中";
    let fullServiceLabel = "";
    if (hasLoadedService) {
      fullServiceLabel = rawFirst && !GENERIC_SERVICE_OWNERS.has(rawFirst) ? rawFirst : "公共服务";
      if (row.isInferenceService || fullServiceLabel.length > 10) {
        tagTxt = row.isInferenceService ? "常驻推理" : fullServiceLabel.split("·")[0].trim() || "公共服务";
      } else {
        tagTxt = fullServiceLabel;
      }
    } else if (isReservedEmpty) {
      tagTxt = row.isInferenceService
        ? "服务预留"
        : rawFirst
          ? `${rawFirst} · 已分配`
          : "已分配·未载入";
    } else if (isIdle) {
      tagTxt = "空闲";
    } else if (isHold) {
      tagTxt = rawFirst ? `${rawFirst} · 低负载` : "低负载";
    } else if (rawFirst) {
      tagTxt = rawFirst;
    }

    const tileTone = hasLoadedService
      ? "is-service"
      : isIdle
        ? "is-free"
        : isHold
          ? "is-hold"
          : isActiveRun
            ? "is-busy"
            : "is-reserved";

    const tile = el("div", `compute-slot-tile ${tileTone}`);
    const vramCompact = hasVram ? `${(vu / 1024).toFixed(1)}/${(vt / 1024).toFixed(0)}G` : "--";
    const utilCompact = typeof g.utilPct === "number" ? `${util.toFixed(0)}%` : "--";
    const tempTxt = typeof g.tempC === "number" ? `${g.tempC.toFixed(0)}°C` : "";
    const ownersFull = Array.isArray(g.ownerDetails)
      ? g.ownerDetails.map((d) => d.displayName || d.userId).filter(Boolean)
      : [];

    tile.title = [
      `${prefix} · ${g.name || "Accelerator"}`,
      `显存 ${vramCompact} (${vramPct}%) · 利用率 ${utilCompact}${tempTxt ? ` · ${tempTxt}` : ""}`,
      hasLoadedService
        ? `承载服务: ${fullServiceLabel || row.liveServiceSummary || "公共服务"}`
        : !row.isInferenceService && isReservedEmpty
          ? ownersFull.length > 0
            ? `Slurm 已分配 (暂未载入显存): ${ownersFull.join(", ")}`
            : "Slurm 已分配 · 暂未载入显存"
          : !row.isInferenceService && ownersFull.length > 0
            ? `占用: ${ownersFull.join(", ")}`
            : tagTxt,
    ].join(" | ");

    const sTop = el("div", "compute-slot-top");
    const sIdWrap = el("span", "compute-slot-id-wrap");
    const ledTone = isHold ? "warn" : isIdle ? "up" : hasLoadedService ? "svc" : isReservedEmpty ? "muted" : "busy";
    sIdWrap.appendChild(el("span", `compute-slot-led is-${ledTone}`));
    sIdWrap.appendChild(el("span", "compute-slot-id", prefix));
    sTop.appendChild(sIdWrap);
    sTop.appendChild(el("span", "compute-slot-owner", tagTxt));
    tile.appendChild(sTop);

    const sMeta = el("div", "compute-slot-metrics");
    sMeta.appendChild(el("span", "", vramCompact));
    sMeta.appendChild(
      el(
        "span",
        `compute-slot-util ${isHold ? "is-hold" : isActiveRun ? "is-busy" : isIdle ? "is-free" : ""}`.trim(),
        `利用率 ${utilCompact}`,
      ),
    );
    tile.appendChild(sMeta);

    const sBar = el("div", "cap-bar");
    const barFillCls = isHold ? "is-warn" : isIdle ? "is-ok" : "";
    const sFill = el("div", `cap-fill ${barFillCls}`.trim());
    sFill.style.width = `${isIdle ? 0 : Math.max(4, vramPct)}%`;
    sBar.appendChild(sFill);
    tile.appendChild(sBar);

    slotGrid.appendChild(tile);
  }
  gpuBlock.appendChild(slotGrid);
  card.appendChild(gpuBlock);

  const localVols = (h.storageVolumes || []).filter((v) => v.mount !== "/" && v.label !== ROOT_VOLUME_LABEL);
  const maxLocalPct = Math.max(Number(h.diskUsedPct) || 0, ...localVols.map((v) => Number(v.usedPct) || 0));
  const hasHighDisk = maxLocalPct >= 85;
  const detailsEl = el("details", "compute-host-details");
  bindPersistentDetails(detailsEl, `host-meters-${nodeId}`, hasHighDisk);

  const uptimeStr = fmtUptime(h.uptimeSec);
  const ipPrefix = h.ip && h.ip !== MASKED_IP_LABEL ? h.ip : "";
  const summBits = [
    ipPrefix,
    `本地存储 ${1 + localVols.length} 卷${maxLocalPct > 0 ? ` (最高 ${maxLocalPct.toFixed(0)}%)` : ""}`,
    typeof h.tempC === "number" ? `${h.tempC.toFixed(0)}°C` : "",
    uptimeStr ? `在线 ${uptimeStr}` : "",
  ].filter(Boolean);
  const summ = el("summary", "compute-host-details-sum", summBits.join(" · "));
  if (hasHighDisk) summ.appendChild(el("span", "badge badge-warn", "本地盘高水位"));
  detailsEl.appendChild(summ);
  detailsEl.appendChild(renderHostSystemMeters(h, row));
  card.appendChild(detailsEl);

  return card;
}

export function renderUnifiedAcceleratorStage(stats, opts) {
  const { filterMode } = opts;
  const allAccel = stats.hostRows.filter((r) => r.discrete.length > 0);
  if (allAccel.length === 0) return null;

  const filteredAccel = allAccel.filter((r) => {
    if (filterMode === "free") return r.freeCards > 0;
    if (filterMode === "hold") return r.holdCards > 0;
    return true;
  });

  const sec = el("section", "compute-card");
  const head = el("div", "compute-sec-head");
  const titleWrap = el("div", "");
  titleWrap.appendChild(
    el("h3", "section-title", `GPU / PPU 加速节点（${allAccel.length} 台 · ${stats.allCardsTotal} 卡）`),
  );
  titleWrap.appendChild(
    el("p", "compute-sec-sub", "按可用卡数优先排列；单卡进度条表示显存占用率，右侧百分比为实时计算利用率。"),
  );
  head.appendChild(titleWrap);

  const legend = el("div", "compute-slot-legend");
  const legItems = [
    { cls: "is-free", text: `空闲 (${stats.dispatchCardsFree})` },
    { cls: "is-busy", text: "运行中" },
    { cls: "is-hold", text: `低负载 ≤5% (${stats.dispatchCardsHold})` },
  ];
  if (stats.dispatchCardsReserved > 0) {
    legItems.push({ cls: "is-reserved", text: `已分配·未载入 (${stats.dispatchCardsReserved})` });
  }
  if (stats.serviceCardsTotal > 0) {
    legItems.push({ cls: "is-service", text: `公共服务 (${stats.serviceCardsTotal})` });
  }
  for (const li of legItems) {
    const pill = el("span", "compute-legend-pill");
    pill.appendChild(el("span", `compute-legend-swatch ${li.cls}`));
    pill.appendChild(el("span", "", li.text));
    legend.appendChild(pill);
  }
  head.appendChild(legend);
  sec.appendChild(head);

  if (filteredAccel.length === 0) {
    sec.appendChild(
      el(
        "div",
        "alert-empty",
        filterMode === "free"
          ? "当前暂无空闲加速卡，可切换至「低负载占卡」查看可协调释放的卡位，或使用下方 CPU 计算分区。"
          : "当前无低负载占显存卡位，所有已分配加速卡均处于正常计算状态。",
      ),
    );
    return sec;
  }

  const stdHosts = filteredAccel.filter((r) => !r.isWideHost);
  const wideHosts = filteredAccel.filter((r) => r.isWideHost);
  const stdColsClass = stdHosts.length >= 3 ? "has-std-3" : stdHosts.length === 2 ? "has-std-2" : "has-std-1";
  const grid = el("div", `compute-accel-hosts-grid ${stdColsClass}`);
  const wideWithFree = wideHosts.filter((r) => r.freeCards > 0);
  const wideWithoutFree = wideHosts.filter((r) => r.freeCards <= 0);
  for (const r of [...wideWithFree, ...stdHosts, ...wideWithoutFree]) {
    grid.appendChild(renderAcceleratorHostCard(r, opts));
  }
  sec.appendChild(grid);
  return sec;
}
