import { formatDurationSince } from "../format.js?v=20261222v3";

export const VERDICT_META = {
  replace_now: {
    rank: 3,
    label: "立即更换",
    shortLabel: "立即换",
    badgeCls: "badge-bad",
    tone: "bad",
    dotCls: "down",
    tileCls: "is-replace-now",
  },
  replace_preventive: {
    rank: 2,
    label: "预防性更换",
    shortLabel: "预防换",
    badgeCls: "badge-warn",
    tone: "warn",
    dotCls: "warn",
    tileCls: "is-replace-preventive",
  },
  watch: {
    rank: 1,
    label: "重点观察",
    shortLabel: "观察",
    badgeCls: "badge-accent",
    tone: "accent",
    dotCls: "warn",
    tileCls: "is-watch",
  },
  healthy: {
    rank: 0,
    label: "健康在役",
    shortLabel: "正常",
    badgeCls: "badge-ok",
    tone: "ok",
    dotCls: "up",
    tileCls: "is-healthy",
  },
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function getVerdictMeta(verdict) {
  return VERDICT_META[verdict] || VERDICT_META.healthy;
}

function compactSlotLabel(slot, device = "") {
  const raw = String(slot || device || "").trim();
  if (!raw) return "盘位";
  const bayMatch = raw.match(/^(?:Slot|Bay)\s*(\d+)$/i);
  if (bayMatch) return `S${bayMatch[1].padStart(2, "0")}`;
  const encSlot = raw.match(/\/e(\d+)\/s(\d+)$/i);
  if (encSlot) return `e${encSlot[1]}/s${encSlot[2]}`;
  const bossMatch = raw.match(/BOSS[\s._-]*(\d+)/i);
  if (bossMatch) return `BOSS${bossMatch[1]}`;
  const nvmeMatch = raw.match(/(nvme\d+n\d+|NVMe\s*\d+)/i);
  if (nvmeMatch) return nvmeMatch[1].replace(/\s+/g, "");
  return raw.length > 10 ? raw.slice(0, 10) : raw;
}

function compactCapacityMedia(drive) {
  if (drive.media === "BAY") return "待补热备";
  const cap = String(drive.capacityLabel || "").replace(/\s+/g, "");
  if (drive.media === "NVMe") return cap ? `${cap} NVMe` : "NVMe";
  if (drive.media === "SSD") return cap ? `${cap} SSD` : "SSD";
  return cap || drive.media || "HDD";
}

function compactDriveMetricHint(drive) {
  if (drive.media === "BAY") return "空热备槽";
  if (drive.pendingUncorrectable > 0) return `待决 ${drive.pendingUncorrectable}`;
  if (drive.mediaUnc > 0) return `UNC ${drive.mediaUnc}`;
  if (drive.reallocated > 0) return `重映 ${drive.reallocated}`;
  if (typeof drive.wearPct === "number" && drive.wearPct >= 50) return `磨损 ${drive.wearPct}%`;
  if (typeof drive.tempC === "number" && drive.tempC > 0) return `${drive.tempC}°C`;
  return drive.smartPassed === false ? "离线/故障" : "0 缺陷";
}

function formatPowerOnHours(poh) {
  if (typeof poh !== "number" || poh < 0) return "—";
  const years = (poh / 8760).toFixed(1);
  return `${poh.toLocaleString()} h (${years} 年)`;
}

function formatCollectedTimestamp(isoStr) {
  if (!isoStr) return "待首次巡检";
  const localTxt = String(isoStr).replace("T", " ").replace(/\.\d+/, "").slice(0, 16);
  const rel = formatDurationSince(isoStr);
  return rel ? `${localTxt} (${rel}前)` : localTxt;
}

export function computeDiskFleetSig(payload) {
  if (!payload || !payload.available || !payload.snapshot) {
    return `unavail:${payload?.error || ""}`;
  }
  const s = payload.snapshot.summary || {};
  return [
    payload.collected_at || payload.snapshot.collectedAt || "",
    payload.is_stale ? 1 : 0,
    s.nodesScanned ?? 0,
    s.drivesTotal ?? 0,
    s.replaceNowCount ?? 0,
    s.replacePreventiveCount ?? 0,
    s.watchCount ?? 0,
    s.healthyCount ?? 0,
  ].join("|");
}

export function indexDiskFleet(payload) {
  const nodeMap = new Map();
  const driveMap = new Map();
  if (!payload || !payload.available || !payload.snapshot) {
    return {
      available: false,
      isStale: false,
      error: payload?.error || "",
      collectedAt: null,
      cadence: { interval: "weekly", scheduleLabel: "每周一定期巡检" },
      summary: {
        nodesTotal: 0,
        nodesScanned: 0,
        drivesTotal: 0,
        replaceNowCount: 0,
        replacePreventiveCount: 0,
        watchCount: 0,
        healthyCount: 0,
        missingHotspareBays: 0,
        unacknowledgedActionCount: 0,
        deltaCount: 0,
        byMedia: { hdd: 0, ssd: 0, nvme: 0 },
      },
      actionQueue: [],
      deltas: [],
      nodes: [],
      nodeMap,
      driveMap,
    };
  }

  const snap = payload.snapshot;
  const nodes = Array.isArray(snap.nodes) ? snap.nodes : [];
  for (const nd of nodes) {
    if (!nd || !nd.id) continue;
    nodeMap.set(nd.id, nd);
    for (const drv of nd.drives || []) {
      const key = drv.id || `${nd.id}:${drv.slot}`;
      driveMap.set(key, { key, node: nd, drive: drv });
    }
  }

  return {
    available: true,
    isStale: Boolean(payload.is_stale || snap.isStale),
    error: "",
    collectedAt: snap.collectedAt || payload.collected_at || null,
    cadence: snap.cadence || { interval: "weekly", scheduleLabel: "每周一定期巡检" },
    summary: snap.summary || {},
    actionQueue: Array.isArray(snap.actionQueue) ? snap.actionQueue : [],
    deltas: Array.isArray(snap.deltas) ? snap.deltas : [],
    nodes,
    nodeMap,
    driveMap,
  };
}

export function renderDiskFleetOverviewCard(
  fleetIdx,
  { onOpenDisksMode, onSelectDrive } = {},
) {
  if (!fleetIdx || !fleetIdx.available) return null;
  const s = fleetIdx.summary || {};
  const nowCnt = Number(s.replaceNowCount) || 0;
  const prevCnt = Number(s.replacePreventiveCount) || 0;
  const watchCnt = Number(s.watchCount) || 0;
  const healthyCnt = Number(s.healthyCount) || 0;
  const totalDrives = Number(s.drivesTotal) || 0;

  const toneCls = nowCnt > 0 ? "has-urgent" : prevCnt > 0 ? "has-preventive" : "is-clean";
  const card = el("section", `disk-overview-banner ${toneCls}`);

  const topRow = el("div", "disk-overview-banner__top");
  const titleWrap = el("div", "disk-overview-banner__title-wrap");
  const dotCls = nowCnt > 0 ? "down" : prevCnt > 0 ? "warn" : "up";
  titleWrap.appendChild(el("span", `dot ${dotCls}`));
  titleWrap.appendChild(el("strong", "disk-overview-banner__title", "全集群物理硬盘健康与换盘巡检卡片"));
  const media = s.byMedia || {};
  const mediaParts = [];
  if (media.hdd) mediaParts.push(`${media.hdd} HDD`);
  if (media.ssd) mediaParts.push(`${media.ssd} SSD`);
  if (media.nvme) mediaParts.push(`${media.nvme} NVMe`);
  const mediaTxt = mediaParts.length > 0 ? ` (${mediaParts.join(" + ")})` : "";
  titleWrap.appendChild(
    el(
      "span",
      "disk-overview-banner__meta",
      `${s.nodesScanned || 0}/${s.nodesTotal || 0} 台主机 · ${totalDrives} 块在位物理盘${mediaTxt} · ${
        fleetIdx.cadence?.scheduleLabel || "每周一定期巡检"
      } · 最近采集 ${formatCollectedTimestamp(fleetIdx.collectedAt)}`,
    ),
  );
  topRow.appendChild(titleWrap);

  const rightWrap = el("div", "disk-overview-banner__actions");
  const addStatBtn = (label, count, tone, filterVal) => {
    const b = el("button", `disk-stat-chip tone-${tone}`, `${label} ${count}`);
    b.type = "button";
    b.addEventListener("click", () => {
      if (typeof onOpenDisksMode === "function") onOpenDisksMode(filterVal);
    });
    rightWrap.appendChild(b);
  };
  addStatBtn("立即更换", nowCnt, nowCnt > 0 ? "bad" : "neutral", "replace_now");
  addStatBtn("预防性更换", prevCnt, prevCnt > 0 ? "warn" : "neutral", "replace_preventive");
  if (watchCnt > 0) addStatBtn("重点观察", watchCnt, "accent", "watch");
  addStatBtn("健康在役", healthyCnt, "ok", "all");

  const openBtn = el("button", "btn btn-sm disk-overview-open-btn", "查看逐机硬盘矩阵与换盘工单 →");
  openBtn.type = "button";
  openBtn.addEventListener("click", () => {
    if (typeof onOpenDisksMode === "function") onOpenDisksMode("all");
  });
  rightWrap.appendChild(openBtn);
  topRow.appendChild(rightWrap);
  card.appendChild(topRow);

  if (fleetIdx.actionQueue.length > 0) {
    const queueRow = el("div", "disk-overview-banner__queue");
    queueRow.appendChild(el("span", "disk-overview-banner__queue-lbl", "待处理盘位："));
    for (const act of fleetIdx.actionQueue.slice(0, 8)) {
      const vm = getVerdictMeta(act.verdict);
      const chip = el(
        "button",
        `disk-action-pill tone-${vm.tone}`,
        `[${act.verdictLabel || vm.label}] ${act.nodeId} · ${act.slot}${act.model ? ` (${act.model})` : ""}`,
      );
      chip.type = "button";
      chip.title = (act.reasons || []).join("；");
      chip.addEventListener("click", () => {
        if (typeof onSelectDrive === "function") {
          onSelectDrive(act.driveId || `${act.nodeId}:${act.slot}`, act.nodeId, true);
        }
      });
      queueRow.appendChild(chip);
    }
    card.appendChild(queueRow);
  }

  return card;
}

function driveMatchesQuery(node, drive, rawQuery) {
  const q = String(rawQuery || "").trim().toLowerCase();
  if (!q) return true;
  const hay = [
    node.id,
    node.rackId,
    node.uLabel,
    node.role,
    node.serverModel,
    node.controllerSummary,
    drive.slot,
    drive.device,
    drive.protocol,
    drive.media,
    drive.model,
    drive.serial,
    drive.partNumber,
    drive.rmaBadge,
    drive.role,
    drive.verdictLabel,
    ...(drive.reasons || []),
  ];
  return hay.some((v) => v && String(v).toLowerCase().includes(q));
}

export function renderDiskFleetStage(
  fleetIdx,
  {
    verdictFilter = "all",
    mediaFilter = "all",
    searchQuery = "",
    selectedDriveKey = "",
    selectedNodeId = "",
  } = {},
  {
    onVerdictFilterChange,
    onMediaFilterChange,
    onSelectDrive,
    onSelectNodeRack,
  } = {},
) {
  const wrap = el("div", "disk-fleet-wrap");
  if (!fleetIdx || !fleetIdx.available) {
    const emptyCard = el("section", "infra-ledger-card");
    emptyCard.appendChild(
      el(
        "div",
        "alert-empty",
        fleetIdx?.error
          ? `物理硬盘巡检快照暂未就绪：${fleetIdx.error}`
          : "正在等待控制面每周/按需硬盘全量巡检快照生成…",
      ),
    );
    wrap.appendChild(emptyCard);
    return wrap;
  }

  const s = fleetIdx.summary || {};
  const nowCnt = Number(s.replaceNowCount) || 0;
  const prevCnt = Number(s.replacePreventiveCount) || 0;
  const watchCnt = Number(s.watchCount) || 0;
  const healthyCnt = Number(s.healthyCount) || 0;

  // 1. 4-Card Verdict KPI Summary Row
  const kpiGrid = el("div", "disk-kpi-grid");
  const kpiDefs = [
    {
      id: "replace_now",
      title: "立即更换 (高危故障 / 驻留坏块)",
      count: nowCnt,
      unit: "块物理盘",
      tone: nowCnt > 0 ? "danger" : "neutral",
      desc: "阵列成员掉线 UNAVAIL、SMART 自检失败、NVMe 严重告警或驻留不可纠正扇区 / 介质错误持续增长",
    },
    {
      id: "replace_preventive",
      title: "预防性更换 / 待补热备",
      count: prevCnt,
      unit: s.missingHotspareBays > 0 ? `项 (含 ${s.missingHotspareBays} 空热备槽)` : "块物理盘",
      tone: prevCnt > 0 ? "warn" : "neutral",
      desc: "依据 Backblaze / Scrutiny 经验阈值：重映射扇区或 SAS 增长缺陷偏高、近 7 天新发介质 UNC、SSD 寿命耗尽或缺失全局热备",
    },
    {
      id: "watch",
      title: "重点观察 (历史微量缺陷 / 偏高温)",
      count: watchCnt,
      unit: "块物理盘",
      tone: watchCnt > 0 ? "accent" : "neutral",
      desc: "存在少量历史静态重映射扇区（近期零增长）或盘体温度偏高，纳入每周巡检基线比对",
    },
    {
      id: "healthy",
      title: "健康在役 · 定期巡检状态",
      count: healthyCnt,
      unit: `/ ${s.drivesTotal || 0} 块在位盘`,
      tone: "ok",
      desc: `${fleetIdx.cadence?.scheduleLabel || "每周一 08:30 自动巡检"} · 最近采集 ${formatCollectedTimestamp(
        fleetIdx.collectedAt,
      )}${fleetIdx.isStale ? " · 快照已超期" : " · 异常自动告警"}`,
    },
  ];

  for (const kd of kpiDefs) {
    const targetFilter = kd.id === "healthy" ? "healthy" : kd.id;
    const isActive = verdictFilter === targetFilter;
    const kCard = el(
      "button",
      `disk-kpi-card is-${kd.tone} ${isActive ? "is-active" : ""}`,
    );
    kCard.type = "button";
    const head = el("div", "disk-kpi-card__head");
    head.appendChild(el("span", "disk-kpi-card__title", kd.title));
    kCard.appendChild(head);

    const valRow = el("div", "disk-kpi-card__val-row");
    valRow.appendChild(el("strong", "disk-kpi-card__num", String(kd.count)));
    valRow.appendChild(el("span", "disk-kpi-card__unit", kd.unit));
    kCard.appendChild(valRow);
    kCard.appendChild(el("div", "disk-kpi-card__desc", kd.desc));

    kCard.addEventListener("click", () => {
      if (typeof onVerdictFilterChange === "function") {
        onVerdictFilterChange(verdictFilter === targetFilter ? "all" : targetFilter);
      }
    });
    kpiGrid.appendChild(kCard);
  }
  wrap.appendChild(kpiGrid);

  // 2. Actionable Replacement Work-Order Deck
  if (fleetIdx.actionQueue.length > 0 && verdictFilter !== "healthy" && verdictFilter !== "watch") {
    const filteredActions = fleetIdx.actionQueue.filter((act) => {
      if (verdictFilter === "replace_now" && act.verdict !== "replace_now") return false;
      if (verdictFilter === "replace_preventive" && act.verdict !== "replace_preventive") return false;
      if (mediaFilter !== "all" && act.media !== mediaFilter) return false;
      if (searchQuery.trim()) {
        const nd = fleetIdx.nodeMap.get(act.nodeId) || { id: act.nodeId };
        if (!driveMatchesQuery(nd, act, searchQuery)) return false;
      }
      return true;
    });

    if (filteredActions.length > 0) {
      const orderSec = el("section", "disk-workorders-card");
      const orderHead = el("div", "disk-section-head");
      const orderTitleWrap = el("div", "disk-section-title-wrap");
      orderTitleWrap.appendChild(
        el("h3", "section-title", `待执行换盘与补盘工单 (${filteredActions.length} 项)`),
      );
      orderTitleWrap.appendChild(
        el(
          "span",
          "disk-section-sub",
          "点击任一工单可在右侧查看完整 SMART / Redfish 原始计数器与防拔错盘 SOP",
        ),
      );
      orderHead.appendChild(orderTitleWrap);
      orderSec.appendChild(orderHead);

      const orderGrid = el("div", "disk-workorders-grid");
      for (const act of filteredActions) {
        const vm = getVerdictMeta(act.verdict);
        const dKey = act.driveId || `${act.nodeId}:${act.slot}`;
        const isSel = selectedDriveKey === dKey;
        const wCard = el(
          "article",
          `disk-workorder-item is-${vm.tone} ${isSel ? "is-selected" : ""}`,
        );

        const wTop = el("div", "disk-workorder-item__top");
        const wBadges = el("div", "disk-workorder-item__badges");
        wBadges.appendChild(el("span", `badge ${vm.badgeCls}`, act.verdictLabel || vm.label));
        if (act.rmaBadge) {
          wBadges.appendChild(
            el("span", `badge ${act.acknowledged ? "badge-neutral" : "badge-accent"}`, act.rmaBadge),
          );
        }
        if (act.media && act.media !== "BAY") {
          wBadges.appendChild(
            el("span", "badge badge-neutral", [act.capacityLabel, act.media].filter(Boolean).join(" ")),
          );
        }
        wTop.appendChild(wBadges);

        if (typeof onSelectNodeRack === "function") {
          const rackBtn = el(
            "button",
            "btn btn-sm disk-rack-jump-btn",
            act.rackId ? `${act.rackId} ${act.uLabel || ""} 定位 →` : "机柜定位 →",
          );
          rackBtn.type = "button";
          rackBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            onSelectNodeRack(act.nodeId);
          });
          wTop.appendChild(rackBtn);
        }
        wCard.appendChild(wTop);

        const locTitle = el(
          "div",
          "disk-workorder-item__loc",
          `${act.nodeId} · ${act.slot}${act.device ? ` (${act.device})` : ""}`,
        );
        wCard.appendChild(locTitle);

        const hwMeta = [
          act.model ? `型号 ${act.model}` : "",
          act.serial ? `SN ${act.serial}` : "",
          act.partNumber ? `备件 P/N ${act.partNumber}` : "",
          act.role ? `归属 ${act.role}` : "",
        ]
          .filter(Boolean)
          .join(" · ");
        if (hwMeta) {
          wCard.appendChild(el("div", "disk-workorder-item__hw", hwMeta));
        }

        if (Array.isArray(act.reasons) && act.reasons.length > 0) {
          const reasonList = el("ul", "disk-workorder-item__reasons");
          for (const r of act.reasons) {
            reasonList.appendChild(el("li", "", r));
          }
          wCard.appendChild(reasonList);
        }

        if (act.sop) {
          const sopBox = el("div", "disk-workorder-item__sop");
          sopBox.appendChild(el("strong", "", "换盘 SOP："));
          sopBox.appendChild(el("span", "", act.sop));
          wCard.appendChild(sopBox);
        }

        wCard.addEventListener("click", () => {
          if (typeof onSelectDrive === "function") {
            onSelectDrive(dKey, act.nodeId, false);
          }
        });
        orderGrid.appendChild(wCard);
      }
      orderSec.appendChild(orderGrid);
      wrap.appendChild(orderSec);
    }
  }

  // 3. All-Server Per-Bay Physical Drive Matrix
  const matrixSec = el("section", "infra-ledger-card disk-matrix-section");
  const matrixHead = el("div", "disk-matrix-head");
  const titleSide = el("div", "disk-section-title-wrap");
  titleSide.appendChild(
    el("h3", "section-title", `逐机全量物理硬盘槽位矩阵 (${fleetIdx.nodes.length} 台服务器)`),
  );
  titleSide.appendChild(
    el("span", "disk-section-sub", "色块对应每块物理硬盘实时判定：红=立即更换 · 橙=预防性更换/缺热备 · 蓝=重点观察 · 绿=健康在役"),
  );
  matrixHead.appendChild(titleSide);

  const filterBar = el("div", "disk-filter-group");
  const vFilters = [
    ["all", "全部主机"],
    ["actionable", "仅待换/补盘"],
    ["replace_now", "立即更换"],
    ["replace_preventive", "预防性更换"],
    ["watch", "重点观察"],
    ["healthy", "全健康主机"],
  ];
  for (const [fid, flbl] of vFilters) {
    const b = el("button", `infra-pill-btn ${verdictFilter === fid ? "is-active" : ""}`, flbl);
    b.type = "button";
    b.addEventListener("click", () => {
      if (typeof onVerdictFilterChange === "function") onVerdictFilterChange(fid);
    });
    filterBar.appendChild(b);
  }

  const mSep = el("span", "disk-filter-sep", "|");
  filterBar.appendChild(mSep);
  for (const [mid, mlbl] of [
    ["all", "全部介质"],
    ["HDD", "HDD"],
    ["SSD", "SSD"],
    ["NVMe", "NVMe"],
  ]) {
    const b = el("button", `infra-pill-btn ${mediaFilter === mid ? "is-active" : ""}`, mlbl);
    b.type = "button";
    b.addEventListener("click", () => {
      if (typeof onMediaFilterChange === "function") onMediaFilterChange(mid);
    });
    filterBar.appendChild(b);
  }
  matrixHead.appendChild(filterBar);
  matrixSec.appendChild(matrixHead);

  const sortedNodes = [...fleetIdx.nodes].sort((a, b) => {
    const ra = getVerdictMeta(a.worstVerdict).rank;
    const rb = getVerdictMeta(b.worstVerdict).rank;
    if (rb !== ra) return rb - ra;
    return (Number(b.counts?.total) || 0) - (Number(a.counts?.total) || 0);
  });

  const nodesGrid = el("div", "disk-nodes-grid");
  let shownNodes = 0;

  for (const nd of sortedNodes) {
    const c = nd.counts || {};
    if (verdictFilter === "actionable" && !(c.replaceNow > 0 || c.replacePreventive > 0)) continue;
    if (verdictFilter === "replace_now" && !(c.replaceNow > 0)) continue;
    if (verdictFilter === "replace_preventive" && !(c.replacePreventive > 0)) continue;
    if (verdictFilter === "watch" && !(c.watch > 0)) continue;
    if (verdictFilter === "healthy" && nd.worstVerdict !== "healthy") continue;

    const visibleDrives = (nd.drives || []).filter((drv) => {
      if (mediaFilter !== "all" && drv.media !== mediaFilter) return false;
      if (searchQuery.trim() && !driveMatchesQuery(nd, drv, searchQuery)) return false;
      return true;
    });
    if (visibleDrives.length === 0) continue;

    shownNodes += 1;
    const nvm = getVerdictMeta(nd.worstVerdict);
    const isDense = visibleDrives.length >= 36;
    const nCard = el(
      "article",
      `disk-node-card worst-${nvm.tone} ${isDense ? "is-wide" : ""} ${
        selectedNodeId === nd.id ? "is-node-selected" : ""
      }`,
    );
    nCard.dataset.diskNodeCard = nd.id;

    const nHead = el("header", "disk-node-card__head");
    const nLeft = el("div", "disk-node-card__title-wrap");
    const topLine = el("div", "disk-node-card__title-row");
    topLine.appendChild(el("span", `dot ${nvm.dotCls}`));
    topLine.appendChild(el("strong", "disk-node-card__name", nd.id));
    if (nd.rackId) {
      topLine.appendChild(
        el("span", "rack-tag-bw", `${nd.rackId}${nd.uLabel ? ` · ${nd.uLabel}` : ""}`),
      );
    }
    nLeft.appendChild(topLine);
    const subParts = [nd.role, nd.serverModel, nd.controllerSummary].filter(Boolean);
    if (subParts.length > 0) {
      nLeft.appendChild(el("div", "disk-node-card__sub", subParts.join(" · ")));
    }
    nHead.appendChild(nLeft);

    const nBadges = el("div", "disk-node-card__badges");
    if (c.replaceNow > 0) {
      nBadges.appendChild(el("span", "badge badge-bad", `立即换 ${c.replaceNow}`));
    }
    if (c.replacePreventive > 0) {
      nBadges.appendChild(el("span", "badge badge-warn", `预防换 ${c.replacePreventive}`));
    }
    if (c.watch > 0) {
      nBadges.appendChild(el("span", "badge badge-accent", `观察 ${c.watch}`));
    }
    if (typeof nd.hotsparesReady === "number") {
      nBadges.appendChild(
        el(
          "span",
          `badge ${nd.hotsparesReady > 0 ? "badge-ok" : "badge-warn"}`,
          `热备 ${nd.hotsparesReady}`,
        ),
      );
    }
    nBadges.appendChild(el("span", "badge badge-neutral", `${c.total || visibleDrives.length} 盘`));
    nHead.appendChild(nBadges);
    nCard.appendChild(nHead);

    const baysGrid = el("div", `disk-bays-grid ${isDense ? "is-dense" : ""}`);
    for (const drv of visibleDrives) {
      const dvm = getVerdictMeta(drv.verdict);
      const dKey = drv.id || `${nd.id}:${drv.slot}`;
      const tile = el(
        "button",
        [
          "disk-bay-tile",
          dvm.tileCls,
          drv.media === "BAY" ? "is-empty-bay" : "",
          selectedDriveKey === dKey ? "is-selected" : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
      tile.type = "button";
      tile.dataset.driveCard = dKey;
      tile.appendChild(el("span", "disk-bay-tile__slot", compactSlotLabel(drv.slot, drv.device)));
      tile.appendChild(el("span", "disk-bay-tile__cap", compactCapacityMedia(drv)));
      tile.appendChild(el("span", "disk-bay-tile__hint", compactDriveMetricHint(drv)));

      const tipLines = [
        `[${drv.verdictLabel || dvm.label}] ${nd.id} · ${drv.slot}`,
        [drv.model, drv.capacityLabel, drv.media, drv.serial ? `SN:${drv.serial}` : ""].filter(Boolean).join(" · "),
        drv.role ? `阵列/用途: ${drv.role}` : "",
        ...(drv.reasons || []),
      ].filter(Boolean);
      tile.title = tipLines.join("\n");

      tile.addEventListener("click", () => {
        if (typeof onSelectDrive === "function") {
          onSelectDrive(dKey, nd.id, false);
        }
      });
      baysGrid.appendChild(tile);
    }
    nCard.appendChild(baysGrid);
    nodesGrid.appendChild(nCard);
  }

  if (shownNodes === 0) {
    matrixSec.appendChild(el("div", "alert-empty", "当前筛选与搜索条件下无匹配主机或物理盘"));
  } else {
    matrixSec.appendChild(nodesGrid);
  }

  wrap.appendChild(matrixSec);
  return wrap;
}

export function renderDriveInspector(
  fleetIdx,
  selectedDriveKey,
  { onJumpNodeRack, onSelectDrive } = {},
) {
  const aside = el("aside", "infra-inspector disk-inspector");
  if (!fleetIdx || !fleetIdx.available) {
    aside.appendChild(el("div", "alert-empty", "等待物理硬盘健康快照加载完成后展示单盘 SMART / Redfish 诊断详情"));
    return aside;
  }

  let hit = selectedDriveKey ? fleetIdx.driveMap.get(selectedDriveKey) : null;
  if (!hit && fleetIdx.actionQueue.length > 0) {
    const firstAct = fleetIdx.actionQueue[0];
    hit = fleetIdx.driveMap.get(firstAct.driveId || `${firstAct.nodeId}:${firstAct.slot}`);
  }
  if (!hit && fleetIdx.driveMap.size > 0) {
    hit = fleetIdx.driveMap.values().next().value;
  }
  if (!hit) {
    aside.appendChild(el("div", "alert-empty", "点击左侧任意硬盘槽位或换盘工单查看 SMART 原始指标与换盘指引"));
    return aside;
  }

  const { node, drive } = hit;
  const vm = getVerdictMeta(drive.verdict);

  const head = el("div", "insp-head");
  const badges = el("div", "insp-badges");
  badges.appendChild(el("span", `badge ${vm.badgeCls}`, drive.verdictLabel || vm.label));
  if (drive.rmaBadge) {
    badges.appendChild(el("span", "badge badge-accent", drive.rmaBadge));
  }
  if (drive.media) {
    badges.appendChild(
      el("span", "badge badge-neutral", [drive.capacityLabel, drive.media, drive.protocol].filter(Boolean).join(" · ")),
    );
  }
  head.appendChild(badges);
  head.appendChild(el("h3", "insp-title", `${node.id} · ${drive.slot}`));
  head.appendChild(
    el(
      "div",
      "insp-sub",
      [drive.model || "物理盘槽位", drive.serial ? `SN: ${drive.serial}` : "", drive.device || ""]
        .filter(Boolean)
        .join(" · "),
    ),
  );
  aside.appendChild(head);

  // Verdict & SOP Section
  if ((Array.isArray(drive.reasons) && drive.reasons.length > 0) || drive.sop) {
    const vSec = el("div", "insp-section");
    vSec.appendChild(el("div", "insp-sec-label", "健康判定依据与换盘防呆指引"));
    const boxCls =
      drive.verdict === "replace_now"
        ? "insp-alert-box is-active"
        : drive.verdict === "replace_preventive" || drive.verdict === "watch"
          ? "insp-alert-box"
          : "insp-note";
    const vBox = el("div", boxCls);
    if (Array.isArray(drive.reasons) && drive.reasons.length > 0) {
      for (const reason of drive.reasons) {
        vBox.appendChild(el("div", "insp-alert-title", `• ${reason}`));
      }
    }
    if (drive.sop) {
      vBox.appendChild(el("div", "insp-alert-desc", `操作 SOP：${drive.sop}`));
    }
    vSec.appendChild(vBox);
    aside.appendChild(vSec);
  }

  // Physical Location & Asset Identity
  const locSec = el("div", "insp-section");
  locSec.appendChild(el("div", "insp-sec-label", "机柜定位与硬件备件标识"));
  const idList = el("div", "insp-kv-list");
  const idPairs = [
    ["所属服务器", `${node.id}${node.serverModel ? ` (${node.serverModel})` : ""}`],
    ["机柜与 U 位", node.rackId ? `${node.rackId} · ${node.uLabel || "—"}` : "—"],
    ["物理盘槽位", drive.slot || "—"],
    ["设备句柄", drive.device || "—"],
    ["阵列 / 用途", drive.role || node.role || "—"],
    ["控制器通路", node.controllerSummary || drive.protocol || "—"],
    ["硬盘型号", drive.model || "—"],
    ["序列号 (SN)", drive.serial || "—"],
    ["固件版本", drive.firmware || "—"],
    ["备件号 (P/N)", drive.partNumber || "—"],
  ];
  for (const [k, v] of idPairs) {
    if (!v || v === "—") continue;
    const row = el("div", "insp-kv-row");
    row.appendChild(el("span", "insp-kv-k", k));
    row.appendChild(el("span", "insp-kv-v", v));
    idList.appendChild(row);
  }
  locSec.appendChild(idList);

  if (typeof onJumpNodeRack === "function") {
    const jumpRackBtn = el("button", "btn btn-sm insp-jump-btn", "切换到五机柜立面定位该服务器 U 位 →");
    jumpRackBtn.type = "button";
    jumpRackBtn.addEventListener("click", () => onJumpNodeRack(node.id));
    locSec.appendChild(jumpRackBtn);
  }
  aside.appendChild(locSec);

  // SMART / NVMe / SAS Telemetry Counters
  if (drive.media !== "BAY") {
    const smSec = el("div", "insp-section");
    smSec.appendChild(el("div", "insp-sec-label", "SMART / NVMe / SAS 核心可靠性指标"));
    const smList = el("div", "insp-kv-list");

    const smartTxt =
      drive.smartPassed === true
        ? drive.verdict === "replace_now" || drive.verdict === "replace_preventive"
          ? "PASSED (底层缺陷已超阈值)"
          : "PASSED"
        : drive.smartPassed === false
          ? "FAILED / 掉线不可达"
          : "未上报";

    const metricPairs = [
      ["SMART 自检总评", smartTxt],
      ["重映射 / 增长缺陷", String(drive.reallocated ?? 0)],
      ["待决 / 驻留不可纠正", String(drive.pendingUncorrectable ?? 0)],
      [
        "累计介质 UNC 错误",
        `${drive.mediaUnc ?? 0}${drive.recentUnc7d ? " (近 7 天活跃新增)" : ""}`,
      ],
      [
        "盘体当前温度",
        typeof drive.tempC === "number" && drive.tempC > 0 ? `${drive.tempC} °C` : "—",
      ],
      ["累计通电时长", formatPowerOnHours(drive.powerOnHours)],
    ];
    if (typeof drive.wearPct === "number") {
      metricPairs.push(["闪存寿命已用 (Wear)", `${drive.wearPct}%`]);
    }
    if (typeof drive.availSparePct === "number") {
      metricPairs.push(["可用备用块 (Spare)", `${drive.availSparePct}%`]);
    }
    if ((drive.crcErrors || 0) > 0) {
      metricPairs.push(["接口 CRC 计数 (线缆/背板)", String(drive.crcErrors)]);
    }

    for (const [k, v] of metricPairs) {
      const row = el("div", "insp-kv-row");
      row.appendChild(el("span", "insp-kv-k", k));
      row.appendChild(el("span", "insp-kv-v", v));
      smList.appendChild(row);
    }
    smSec.appendChild(smList);
    aside.appendChild(smSec);
  }

  // Sibling drives with non-healthy status on same server
  const siblingIssues = (node.drives || []).filter(
    (d) => (d.id || `${node.id}:${d.slot}`) !== hit.key && d.verdict !== "healthy",
  );
  if (siblingIssues.length > 0 && typeof onSelectDrive === "function") {
    const sibSec = el("div", "insp-section");
    sibSec.appendChild(el("div", "insp-sec-label", `同机其他关注盘位 (${siblingIssues.length})`));
    for (const sd of siblingIssues) {
      const svm = getVerdictMeta(sd.verdict);
      const sKey = sd.id || `${node.id}:${sd.slot}`;
      const sBtn = el(
        "button",
        "disk-sibling-btn",
        `[${sd.verdictLabel || svm.label}] ${sd.slot} · ${sd.model || sd.media}`,
      );
      sBtn.type = "button";
      sBtn.addEventListener("click", () => onSelectDrive(sKey, node.id, false));
      sibSec.appendChild(sBtn);
    }
    aside.appendChild(sibSec);
  }

  return aside;
}

export function renderNodeDiskSummarySection(
  fleetIdx,
  nodeId,
  { onOpenNodeDisks, onSelectDrive } = {},
) {
  if (!fleetIdx || !fleetIdx.available || !nodeId) return null;
  const nd = fleetIdx.nodeMap.get(nodeId);
  if (!nd) return null;

  const c = nd.counts || {};
  const vm = getVerdictMeta(nd.worstVerdict);
  const sec = el("div", "insp-section");
  sec.appendChild(el("div", "insp-sec-label", `本机物理硬盘状态 (${c.total || 0} 块在位)`));

  const card = el("div", "insp-link-card");
  const head = el("div", "insp-link-head");
  head.appendChild(el("strong", "", nd.controllerSummary || "本地物理存储通路"));
  head.appendChild(el("span", `badge ${vm.badgeCls}`, vm.label));
  card.appendChild(head);

  const statLine = [
    c.replaceNow > 0 ? `立即更换 ${c.replaceNow}` : "",
    c.replacePreventive > 0 ? `预防更换 ${c.replacePreventive}` : "",
    c.watch > 0 ? `重点观察 ${c.watch}` : "",
    `健康 ${c.healthy || 0}`,
    typeof nd.hotsparesReady === "number" ? `热备 ${nd.hotsparesReady}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  card.appendChild(el("div", "insp-link-meta", statLine));

  const nonHealthy = (nd.drives || []).filter((d) => d.verdict !== "healthy");
  for (const d of nonHealthy.slice(0, 4)) {
    const dvm = getVerdictMeta(d.verdict);
    const dKey = d.id || `${nd.id}:${d.slot}`;
    const rowBtn = el(
      "button",
      "disk-sibling-btn",
      `[${d.verdictLabel || dvm.label}] ${d.slot} · ${d.model || d.capacityLabel || d.media}${
        d.serial ? ` (SN:${d.serial})` : ""
      }`,
    );
    rowBtn.type = "button";
    rowBtn.addEventListener("click", () => {
      if (typeof onSelectDrive === "function") onSelectDrive(dKey, nd.id, true);
    });
    card.appendChild(rowBtn);
  }

  if (typeof onOpenNodeDisks === "function") {
    const btn = el("button", "btn btn-sm insp-jump-btn", `查看该机全部 ${c.total || 0} 个硬盘槽位 →`);
    btn.type = "button";
    btn.addEventListener("click", () => onOpenNodeDisks(nd.id));
    card.appendChild(btn);
  }

  sec.appendChild(card);
  return sec;
}
