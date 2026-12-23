import { formatDurationSince, formatMetric } from "../format.js?v=20261224v14";
import { buildServerCohorts, DOMAIN_META } from "./disk-fleet-panel.js?v=20261224v14";

const SVG_NS = ["http:", "", "www.w3.org", "2000", "svg"].join("/");

export const OPTICAL_VERDICT_META = {
  action_now: {
    rank: 3,
    label: "立即处置",
    shortLabel: "立即处置",
    badgeCls: "badge-bad",
    tone: "bad",
    dotCls: "down",
    portCls: "opt-action-now",
  },
  clean_or_replace: {
    rank: 2,
    label: "清洁或换件",
    shortLabel: "清洁/补纤",
    badgeCls: "badge-warn",
    tone: "warn",
    dotCls: "warn",
    portCls: "opt-clean",
  },
  watch: {
    rank: 1,
    label: "重点观察",
    shortLabel: "重点观察",
    badgeCls: "badge-accent",
    tone: "accent",
    dotCls: "warn",
    portCls: "opt-watch",
  },
  healthy: {
    rank: 0,
    label: "健康在线",
    shortLabel: "健康在线",
    badgeCls: "badge-ok",
    tone: "ok",
    dotCls: "up",
    portCls: "opt-healthy",
  },
};

export const TRANSCEIVER_META = {
  QSFP28: {
    id: "QSFP28",
    order: 1,
    chip: "QSFP28 · 100G",
    shortTag: "100G",
    cageCls: "is-cage-qsfp",
  },
  SFP28: {
    id: "SFP28",
    order: 2,
    chip: "SFP28 · 25G",
    shortTag: "25G",
    cageCls: "is-cage-sfp28",
  },
  SFP_PLUS: {
    id: "SFP_PLUS",
    order: 3,
    chip: "SFP+ · 10G",
    shortTag: "10G",
    cageCls: "is-cage-sfp",
  },
  RJ45: {
    id: "RJ45",
    order: 4,
    chip: "RJ45 · 1GbE",
    shortTag: "1GbE",
    cageCls: "is-cage-rj45",
  },
};

export const SWITCH_ROLE_META = {
  core: {
    id: "core",
    order: 1,
    chip: "CORE · 核心交换",
    sectionTitle: "核心三层网关与存储巨帧交换中枢",
    sectionSub: "承载高速 LACP 业务主干、存储复制巨帧平面 (MTU 9000) 与上联汇聚干道",
  },
  stack: {
    id: "stack",
    order: 2,
    chip: "IRF / MLAG 堆叠",
    sectionTitle: "万兆跨框双归属堆叠接入对",
    sectionSub: "双机框对称编号，每台服务器首/次光口跨框双上联至 1 号框与 2 号框实现单框故障零中断",
  },
  access: {
    id: "access",
    order: 3,
    chip: "ACCESS · 接入层",
    sectionTitle: "业务接入交换层",
    sectionSub: "服务器高密光纤与电口接入面板",
  },
  oob: {
    id: "oob",
    order: 4,
    chip: "OOB · 带外统管",
    sectionTitle: "带外 BMC / Redfish 独立管理交换平面",
    sectionSub: "物理隔离的 1GbE RJ45 带外硬件监控、电源控制与传感器遥测专网",
  },
};

const PORT_PREFIX_RE =
  /^(?:HundredGigE|FortyGigE|Twenty-?FiveGigE|Ten-?GigabitEthernet|Ten-?GE|GigabitEthernet|XGE|FGE|HGE|GE)\s*/i;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function svgEl(tag, attrs = {}, text) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function shortIp(ip) {
  if (!ip) return "";
  const parts = String(ip).split(".");
  return parts.length === 4 ? `.${parts[3]}` : String(ip);
}

function getOpticalVerdictMeta(verdict) {
  return OPTICAL_VERDICT_META[verdict] || OPTICAL_VERDICT_META.healthy;
}

function fmtDbm(val, digits = 2) {
  if (typeof val !== "number" || Number.isNaN(val)) return "—";
  const sign = val > 0 ? "+" : "";
  return `${sign}${val.toFixed(digits)} dBm`;
}

function formatOpticalTimestamp(isoStr) {
  if (!isoStr) return "待首次巡检";
  const localTxt = String(isoStr).replace("T", " ").replace(/\.\d+/, "").slice(0, 16);
  const rel = formatDurationSince(isoStr);
  return rel ? `${localTxt} (${rel}前)` : localTxt;
}

export function canonicalizeSwitchPortKey(rawPort) {
  const raw = String(rawPort || "").trim();
  if (!raw) return "";
  const noParen = raw.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const stripped = noParen.replace(PORT_PREFIX_RE, "").trim();
  return (stripped || noParen).toLowerCase();
}

export function computeOpticalFleetSig(payload) {
  if (!payload || !payload.available || !payload.snapshot) {
    return `opt-unavail:${payload?.error || ""}`;
  }
  const s = payload.snapshot.summary || {};
  return [
    payload.collected_at || payload.snapshot.collectedAt || "",
    payload.is_stale ? 1 : 0,
    s.switchesDirectCount ?? 0,
    s.linksTotal ?? 0,
    s.actionNowCount ?? 0,
    s.cleanOrReplaceCount ?? 0,
    s.watchCount ?? 0,
    s.healthyCount ?? 0,
    s.unacknowledgedActionCount ?? 0,
    s.deltaCount ?? 0,
  ].join("|");
}

export function indexOpticalFleet(payload) {
  const switchMap = new Map();
  const switchPortMap = new Map();
  const linkMap = new Map();
  const linkBySwPortMap = new Map();
  const linksByNode = new Map();

  const emptyHelpers = {
    getSwitch: (swId) => switchMap.get(String(swId || "")) || null,
    getSwitchPort: (swId, portName) => {
      if (!swId || !portName) return null;
      const exact = switchPortMap.get(`${swId}:${String(portName).trim()}`);
      if (exact) return exact;
      const canon = canonicalizeSwitchPortKey(portName);
      return switchPortMap.get(`${swId}:${canon}`) || null;
    },
    getLink: (nodeId, nic, swId = "", swPort = "") => {
      if (nodeId && nic) {
        const direct = linkMap.get(`${nodeId}:${nic}`);
        if (direct) return direct;
      }
      if (swId && swPort) {
        return linkBySwPortMap.get(`${swId}:${canonicalizeSwitchPortKey(swPort)}`) || null;
      }
      return null;
    },
    getNodeLinks: (nodeId) => linksByNode.get(String(nodeId || "")) || [],
  };

  if (!payload || !payload.available || !payload.snapshot) {
    return {
      available: false,
      isStale: false,
      error: payload?.error || "",
      collectedAt: null,
      cadence: { interval: "weekly", scheduleLabel: "每周一 08:35 自动巡检" },
      summary: {
        switchesTotal: 0,
        switchesDirectCount: 0,
        switchesPeerMirrorCount: 0,
        linksTotal: 0,
        actionNowCount: 0,
        cleanOrReplaceCount: 0,
        watchCount: 0,
        healthyCount: 0,
        aocExemptCount: 0,
        unacknowledgedActionCount: 0,
        deltaCount: 0,
        byMedia: { optical: 0, aoc: 0, dac: 0, pending: 0 },
      },
      actionQueue: [],
      deltas: [],
      switches: [],
      links: [],
      switchMap,
      switchPortMap,
      linkMap,
      linksByNode,
      ...emptyHelpers,
    };
  }

  const snap = payload.snapshot;
  const switches = Array.isArray(snap.switches) ? snap.switches : [];
  const links = Array.isArray(snap.links) ? snap.links : [];

  for (const sw of switches) {
    if (!sw || !sw.id) continue;
    switchMap.set(sw.id, sw);
    for (const p of sw.ports || []) {
      if (!p || !p.port) continue;
      switchPortMap.set(`${sw.id}:${p.port}`, p);
      const canon = p.canonicalPort || canonicalizeSwitchPortKey(p.port);
      if (canon) switchPortMap.set(`${sw.id}:${canon}`, p);
    }
  }

  for (const lk of links) {
    if (!lk) continue;
    const key = lk.id || `${lk.nodeId}:${lk.nic}`;
    linkMap.set(key, lk);
    if (lk.nodeId && lk.nic) {
      linkMap.set(`${lk.nodeId}:${lk.nic}`, lk);
    }
    if (lk.switchId && lk.switchPort) {
      const cPort = lk.canonicalSwitchPort || canonicalizeSwitchPortKey(lk.switchPort);
      if (cPort) linkBySwPortMap.set(`${lk.switchId}:${cPort}`, lk);
    }
    if (lk.nodeId) {
      if (!linksByNode.has(lk.nodeId)) linksByNode.set(lk.nodeId, []);
      linksByNode.get(lk.nodeId).push(lk);
    }
  }

  return {
    available: true,
    isStale: Boolean(payload.is_stale || snap.isStale),
    error: "",
    collectedAt: snap.collectedAt || payload.collected_at || null,
    cadence: snap.cadence || { interval: "weekly", scheduleLabel: "每周一 08:35 自动巡检" },
    summary: snap.summary || {},
    actionQueue: Array.isArray(snap.actionQueue) ? snap.actionQueue : [],
    deltas: Array.isArray(snap.deltas) ? snap.deltas : [],
    switches,
    links,
    switchMap,
    switchPortMap,
    linkMap,
    linksByNode,
    ...emptyHelpers,
  };
}

function measureSvgTextUnits(str, fontPx = 10.2) {
  let w = 0;
  for (const ch of String(str || "")) {
    w += ch.charCodeAt(0) > 255 ? fontPx * 1.05 : fontPx * 0.62;
  }
  return Math.ceil(w);
}

export function classifyPortTransceiver(port = {}, sw = {}) {
  const spd = Number(port?.speedGbps) || 0;
  const pName = String(port?.port || port?.short || "");
  if (spd >= 40 || /qsfp|hundredgige|^c\d+$/i.test(pName)) {
    return "QSFP28";
  }
  if (spd >= 25) {
    return "SFP28";
  }
  if (spd >= 10 || /ten-?ge|sfp\+/i.test(pName)) {
    return "SFP_PLUS";
  }
  if (sw?.plane === "oob208" || spd <= 2.5) {
    return "RJ45";
  }
  return "SFP_PLUS";
}

export function classifySwitchChassisRole(sw = {}, index = 0) {
  const roleTxt = [sw?.role, sw?.model, sw?.badge, sw?.capacityLabel].filter(Boolean).join(" ");
  if (sw?.plane === "oob208" || /带外|\boob\b|\bbmc\b|redfish/i.test(roleTxt)) {
    return "oob";
  }
  if (/\birf\b|mlag|vpc|跨框堆叠|堆叠成员/i.test(roleTxt)) {
    return "stack";
  }
  if (
    index === 0 ||
    (Array.isArray(sw?.supportedPlanes) && sw.supportedPlanes.includes("stor12")) ||
    /核心|core|巨帧/i.test(roleTxt)
  ) {
    return "core";
  }
  return "access";
}

export function summarizeWiringInventory(cfg = {}, telemetry = null) {
  const switches = Array.isArray(cfg.switches) ? cfg.switches : [];
  const nodes = Array.isArray(cfg.nodes) ? cfg.nodes : [];

  let portsTotal = 0;
  let portsActive = 0;
  let portsUplink = 0;
  let portsPending = 0;
  let portsJumbo = 0;
  const byTransceiver = {
    QSFP28: { active: 0, total: 0 },
    SFP28: { active: 0, total: 0 },
    SFP_PLUS: { active: 0, total: 0 },
    RJ45: { active: 0, total: 0 },
  };

  for (const sw of switches) {
    for (const panel of sw.portPanels || []) {
      for (const p of panel.ports || []) {
        portsTotal += 1;
        const tx = classifyPortTransceiver(p, sw);
        byTransceiver[tx].total += 1;
        const st = p.state || "active";
        if (st === "active" || st === "uplink") {
          portsActive += 1;
          byTransceiver[tx].active += 1;
        }
        if (st === "uplink" || p.plane === "uplink") portsUplink += 1;
        if (st === "pending" || st === "reserved") portsPending += 1;
        if (Number(p.mtu) >= 9000 || p.plane === "stor12") portsJumbo += 1;
      }
    }
  }

  let fibersActive = 0;
  let fibersPending = 0;
  let bondsTotal = 0;
  let jumboBonds = 0;
  for (const nd of nodes) {
    for (const lk of nd.links || []) {
      if (lk.plane === "oob208") continue;
      bondsTotal += 1;
      if (Number(lk.mtu) >= 9000 || lk.plane === "stor12") jumboBonds += 1;
      for (const cb of lk.cables || []) {
        if (cb.status === "unplugged") fibersPending += 1;
        else fibersActive += 1;
      }
    }
  }

  let interSwitchGbps = 0;
  let hasBottleneck = false;
  const coreSw = switches[0];
  if (coreSw && Array.isArray(coreSw.uplinks)) {
    for (const up of coreSw.uplinks) {
      if ((Number(up.bandwidthGbps) || 0) > interSwitchGbps) {
        interSwitchGbps = Number(up.bandwidthGbps) || 0;
      }
      if (up.bottleneck) hasBottleneck = true;
    }
  }
  if (!interSwitchGbps && cfg.interSwitchLabel) {
    const m = String(cfg.interSwitchLabel).match(/(\d+)\s*×\s*(\d+)\s*G/i);
    if (m) interSwitchGbps = Number(m[1]) * Number(m[2]);
    else {
      const s = String(cfg.interSwitchLabel).match(/(\d+)\s*G/i);
      if (s) interSwitchGbps = Number(s[1]);
    }
  }

  const totals = telemetry?.totals || {};
  const bondsDegraded = Number(totals.bonds_degraded) || 0;
  const totalTrafficBps =
    typeof totals.rx_bps === "number" || typeof totals.tx_bps === "number"
      ? (Number(totals.rx_bps) || 0) + (Number(totals.tx_bps) || 0)
      : null;

  let bmcOnline = 0;
  let bmcTotal = 0;
  for (const nd of nodes) {
    if (!nd.oobIp) continue;
    bmcTotal += 1;
    const nt = telemetry?.nodes?.[nd.id];
    if (!nt || nt.bmc_reachable !== false) bmcOnline += 1;
  }

  return {
    switchesTotal: switches.length,
    nodesTotal: nodes.length,
    portsTotal,
    portsActive,
    portsUplink,
    portsPending,
    portsJumbo,
    byTransceiver,
    fibersActive,
    fibersPending,
    bondsTotal,
    bondsDegraded,
    jumboBonds,
    interSwitchGbps,
    hasBottleneck,
    totalTrafficBps,
    bmcOnline,
    bmcTotal,
  };
}

function buildRoundedOrthogonalPath(x1, y1, midY, x2, y2, radius = 8) {
  const dx = x2 - x1;
  if (Math.abs(dx) < 2) {
    return `M ${x1} ${y1} L ${x2} ${y2}`;
  }
  const r = Math.min(radius, Math.abs(dx) / 2, Math.abs(midY - y1) / 2, Math.abs(y2 - midY) / 2);
  const dir = dx > 0 ? 1 : -1;
  return [
    `M ${x1} ${y1}`,
    `L ${x1} ${midY - r}`,
    `Q ${x1} ${midY} ${x1 + dir * r} ${midY}`,
    `L ${x2 - dir * r} ${midY}`,
    `Q ${x2} ${midY} ${x2} ${midY + r}`,
    `L ${x2} ${y2}`,
  ].join(" ");
}

export function renderOpticalPatrolBanner(
  opticalIdx,
  { linkFilter = "all", showOpticalWorkorders = false } = {},
  { onLinkFilterChange, onToggleOpticalWorkorders, onFocusOpticalItem } = {},
) {
  if (!opticalIdx || !opticalIdx.available) return null;
  const s = opticalIdx.summary || {};
  const nowCnt = Number(s.actionNowCount) || 0;
  const cleanCnt = Number(s.cleanOrReplaceCount) || 0;
  const watchCnt = Number(s.watchCount) || 0;
  const healthyCnt = Number(s.healthyCount) || 0;
  const unackedCnt = Number(s.unacknowledgedActionCount) || 0;
  const aocExemptCnt = Number(s.aocExemptCount) || 0;
  const bm = s.byMedia || {};

  const toneCls =
    unackedCnt > 0 && nowCnt > 0
      ? "has-urgent"
      : nowCnt > 0 || cleanCnt > 0
        ? "has-preventive"
        : "is-clean";
  const card = el("section", `disk-overview-banner optical-patrol-banner ${toneCls}`);

  const topRow = el("div", "disk-overview-banner__top");
  const titleWrap = el("div", "disk-overview-banner__title-wrap");
  const dotCls = unackedCnt > 0 && nowCnt > 0 ? "down" : nowCnt + cleanCnt > 0 ? "warn" : "up";
  titleWrap.appendChild(el("span", `dot ${dotCls}`));
  titleWrap.appendChild(
    el("strong", "disk-overview-banner__title", "光模块 DOM 收发光功率与错包基线巡检"),
  );

  const mediaParts = [];
  if (bm.optical) mediaParts.push(`${bm.optical} 光纤`);
  if (bm.aoc) mediaParts.push(`${bm.aoc} 100G AOC`);
  if (bm.dac) mediaParts.push(`${bm.dac} 10G DAC`);
  if (bm.pending) mediaParts.push(`${bm.pending} 待补纤`);
  const covParts = [];
  if (s.switchesDirectCount) covParts.push(`直采 DOM ×${s.switchesDirectCount}`);
  if (s.switchesPeerMirrorCount) covParts.push(`对端收光镜像 ×${s.switchesPeerMirrorCount}`);
  titleWrap.appendChild(
    el(
      "span",
      "disk-overview-banner__meta",
      `${covParts.join(" + ") || "全网交换平面"} · ${s.linksTotal || 0} 条链路 (${mediaParts.join(" · ")}) · ${
        opticalIdx.cadence?.scheduleLabel || "每周一 08:35 自动巡检"
      } · 最近采集 ${formatOpticalTimestamp(opticalIdx.collectedAt)}${
        unackedCnt === 0 && nowCnt + cleanCnt > 0 ? " · 已知施工项已静默" : ""
      }`,
    ),
  );
  topRow.appendChild(titleWrap);

  const rightWrap = el("div", "disk-overview-banner__actions");
  const addFilterChip = (label, count, tone, targetFilter) => {
    const isActive = linkFilter === targetFilter && targetFilter !== "all";
    const b = el(
      "button",
      `disk-stat-chip tone-${tone} ${isActive ? "is-chip-active" : ""}`.trim(),
      `${label} ${count}`,
    );
    b.type = "button";
    b.addEventListener("click", () => {
      if (typeof onLinkFilterChange === "function") {
        onLinkFilterChange(linkFilter === targetFilter ? "all" : targetFilter);
      }
    });
    rightWrap.appendChild(b);
  };

  addFilterChip("立即处置", nowCnt, nowCnt > 0 ? "bad" : "neutral", "optical_action");
  addFilterChip("清洁/补纤", cleanCnt, cleanCnt > 0 ? "warn" : "neutral", "optical_action");
  if (watchCnt > 0) {
    addFilterChip("重点观察", watchCnt, "accent", "optical_watch");
  }
  addFilterChip("健康在线", healthyCnt, "ok", "all");

  if (aocExemptCnt > 0) {
    const exChip = el("span", "disk-tier-chip opt-exempt-chip", `100G AOC 免Tx探测 ×${aocExemptCnt}`);
    exChip.title =
      "有源光缆 (100G AOC) 内部未焊装发射光功率监控二极管 (Tx MPD ADC=0x0000 读值 -40 dBm)，已按激光器偏置电流 (>=2mA)、收光功率与 0 CRC 自动豁免误报";
    rightWrap.appendChild(exChip);
  }

  if (opticalIdx.actionQueue.length > 0 && typeof onToggleOpticalWorkorders === "function") {
    const isExpanded = Boolean(showOpticalWorkorders || linkFilter === "optical_action");
    const toggleBtn = el(
      "button",
      "btn btn-sm disk-overview-open-btn",
      isExpanded
        ? "收起现场光路施工单"
        : `展开光路清洁与补纤工单 (${opticalIdx.actionQueue.length})`,
    );
    toggleBtn.type = "button";
    toggleBtn.addEventListener("click", () => onToggleOpticalWorkorders());
    rightWrap.appendChild(toggleBtn);
  }

  topRow.appendChild(rightWrap);
  card.appendChild(topRow);

  if (opticalIdx.actionQueue.length > 0) {
    const queueRow = el("div", "disk-overview-banner__queue");
    queueRow.appendChild(el("span", "disk-overview-banner__queue-lbl", "光路维护队列："));
    for (const act of opticalIdx.actionQueue.slice(0, 8)) {
      const vm = getOpticalVerdictMeta(act.verdict);
      const rxVal = typeof act.hostRxDbm === "number" ? act.hostRxDbm : act.switchRxDbm;
      const rxHint =
        act.mediaKind === "PENDING"
          ? "待补跳线"
          : typeof rxVal === "number"
            ? `Rx ${rxVal.toFixed(2)} dBm`
            : "";
      const skewHint =
        typeof act.legSkewDb === "number" && act.legSkewDb >= 3.3
          ? ` · 偏斜 ${act.legSkewDb.toFixed(1)}dB`
          : "";
      const badgeLead = act.badge ? `${act.verdictLabel || vm.label}·${act.badge}` : act.verdictLabel || vm.label;
      const pill = el(
        "button",
        `disk-action-pill tone-${vm.tone}`,
        `[${badgeLead}] ${act.nodeId} ${act.nic} ↔ ${act.switchPort || act.switchId}${
          rxHint ? ` (${rxHint}${skewHint})` : ""
        }`,
      );
      pill.type = "button";
      pill.title = [...(act.reasons || []), act.sop ? `SOP: ${act.sop}` : ""].filter(Boolean).join("\n");
      pill.addEventListener("click", () => {
        if (typeof onFocusOpticalItem === "function") {
          onFocusOpticalItem(act.nodeId || act.switchId);
        }
      });
      queueRow.appendChild(pill);
    }
    card.appendChild(queueRow);
  }

  if (opticalIdx.actionQueue.length > 0 && (showOpticalWorkorders || linkFilter === "optical_action")) {
    const deck = el("div", "disk-workorders-grid optical-workorders-grid");
    for (const act of opticalIdx.actionQueue) {
      const vm = getOpticalVerdictMeta(act.verdict);
      const wCard = el("article", `disk-workorder-item is-${vm.tone}`);
      const wTop = el("div", "disk-workorder-item__top");
      const wBadges = el("div", "disk-workorder-item__badges");
      wBadges.appendChild(el("span", `badge ${vm.badgeCls}`, act.verdictLabel || vm.label));
      if (act.badge) {
        wBadges.appendChild(
          el("span", `badge ${act.acknowledged ? "badge-neutral" : "badge-accent"}`, act.badge),
        );
      }
      if (act.speedGbps) {
        wBadges.appendChild(el("span", "badge badge-neutral", `${act.speedGbps}G ${act.mediaKind || "OPTICAL"}`));
      }
      wTop.appendChild(wBadges);
      if (act.rackId) {
        wTop.appendChild(el("span", "rack-tag-bw", `${act.rackId}${act.uLabel ? ` · ${act.uLabel}` : ""}`));
      }
      wCard.appendChild(wTop);

      wCard.appendChild(
        el(
          "div",
          "disk-workorder-item__loc",
          `${act.nodeId} (${act.bondIf ? `${act.bondIf}/` : ""}${act.nic}) ↔ ${act.switchId} · ${act.switchPort}`,
        ),
      );

      const domParts = [];
      if (typeof act.hostRxDbm === "number") domParts.push(`主机 Rx ${fmtDbm(act.hostRxDbm)}`);
      if (typeof act.hostTxDbm === "number") domParts.push(`Tx ${fmtDbm(act.hostTxDbm)}`);
      if (typeof act.switchRxDbm === "number") domParts.push(`交换机 Rx ${fmtDbm(act.switchRxDbm)}`);
      if (typeof act.legSkewDb === "number" && act.legSkewDb > 0) {
        domParts.push(`双腿偏斜 ${act.legSkewDb.toFixed(2)} dB`);
      }
      if (act.vendor || act.model) {
        domParts.push([act.vendor, act.model, act.serial ? `SN:${act.serial}` : ""].filter(Boolean).join(" "));
      }
      if (domParts.length > 0) {
        wCard.appendChild(el("div", "disk-workorder-item__hw", domParts.join(" · ")));
      }

      if (Array.isArray(act.reasons) && act.reasons.length > 0) {
        const ul = el("ul", "disk-workorder-item__reasons");
        for (const r of act.reasons) ul.appendChild(el("li", "", r));
        wCard.appendChild(ul);
      }
      if (act.sop) {
        const sopBox = el("div", "disk-workorder-item__sop");
        sopBox.appendChild(el("strong", "", "现场光路 SOP："));
        sopBox.appendChild(el("span", "", act.sop));
        wCard.appendChild(sopBox);
      }
      wCard.addEventListener("click", () => {
        if (typeof onFocusOpticalItem === "function") onFocusOpticalItem(act.nodeId || act.switchId);
      });
      deck.appendChild(wCard);
    }
    card.appendChild(deck);
  }

  return card;
}

function renderWiringKpiStrip(inv, { activePlane, linkFilter, onPlaneChange, onLinkFilterChange }) {
  const grid = el("div", "disk-kpi-grid wiring-kpi-grid");

  const cards = [
    {
      id: "trunk",
      title: "核心与跨框干道带宽",
      num: inv.interSwitchGbps > 0 ? `${inv.interSwitchGbps}` : "LACP",
      unit: inv.interSwitchGbps > 0 ? "Gbps 满血互联" : "无阻塞主干",
      tone: inv.hasBottleneck ? "warn" : "accent",
      active: false,
      desc: inv.hasBottleneck
        ? "检测到核心与接入层之间存在单口带宽收敛，建议扩容 LACP 上联干道"
        : `核心与万兆堆叠层无阻塞直通 · ${inv.jumboBonds} 条存储复制巨帧通道 (MTU 9000) 在线`,
      onClick: () => onPlaneChange && onPlaneChange(activePlane === "stor12" ? "all" : "stor12"),
    },
    {
      id: "ports",
      title: "交换面板在用端口密度",
      num: `${inv.portsActive}`,
      unit: `/ ${inv.portsTotal} 物理端口`,
      tone: "ok",
      active: activePlane === "all" && linkFilter === "all",
      desc: [
        inv.byTransceiver.QSFP28.total > 0
          ? `QSFP28 ${inv.byTransceiver.QSFP28.active}/${inv.byTransceiver.QSFP28.total}`
          : "",
        inv.byTransceiver.SFP28.total > 0
          ? `SFP28 ${inv.byTransceiver.SFP28.active}/${inv.byTransceiver.SFP28.total}`
          : "",
        inv.byTransceiver.SFP_PLUS.total > 0
          ? `SFP+ ${inv.byTransceiver.SFP_PLUS.active}/${inv.byTransceiver.SFP_PLUS.total}`
          : "",
        inv.byTransceiver.RJ45.total > 0
          ? `RJ45 ${inv.byTransceiver.RJ45.active}/${inv.byTransceiver.RJ45.total}`
          : "",
      ]
        .filter(Boolean)
        .join(" · "),
      onClick: () => {
        if (onPlaneChange) onPlaneChange("all");
        if (onLinkFilterChange) onLinkFilterChange("all");
      },
    },
    {
      id: "bonds",
      title: "服务器多归属聚合与光纤核准",
      num: inv.bondsDegraded > 0 ? `${inv.bondsDegraded}` : `${inv.fibersActive}`,
      unit:
        inv.bondsDegraded > 0
          ? "条聚合链路降级"
          : `根核准光纤 (${inv.bondsTotal} 组聚合)`,
      tone: inv.bondsDegraded > 0 ? "danger" : inv.fibersPending > 0 ? "warn" : "ok",
      active: linkFilter === "attention",
      desc:
        inv.bondsDegraded > 0
          ? "存在成员口掉线的聚合链路，点击立即筛选异常节点"
          : inv.fibersPending > 0
            ? `LACP / 跨框双归属全部在线 · 另有 ${inv.fibersPending} 根预留扩容光纤待现场补插`
            : "全部 LACP 与跨框双归属成员口 100% 满速同步在线",
      onClick: () => onLinkFilterChange && onLinkFilterChange(linkFilter === "attention" ? "all" : "attention"),
    },
    {
      id: "traffic",
      title: "实时总吞吐 · 带外 BMC 统管",
      num: inv.totalTrafficBps !== null ? formatMetric(inv.totalTrafficBps, "bps") : `${inv.bmcOnline}/${inv.bmcTotal}`,
      unit: inv.totalTrafficBps !== null ? `· BMC ${inv.bmcOnline}/${inv.bmcTotal}` : "台带外在线",
      tone: inv.bmcOnline < inv.bmcTotal ? "warn" : "neutral",
      active: activePlane === "oob208",
      desc: `Prometheus 2m 滑动窗口收发总速率 · 点击切换独立 1GbE RJ45 带外管理平面视图`,
      onClick: () => onPlaneChange && onPlaneChange(activePlane === "oob208" ? "all" : "oob208"),
    },
  ];

  for (const kd of cards) {
    const kCard = el(
      "button",
      `disk-kpi-card is-${kd.tone} ${kd.active ? "is-active" : ""}`,
    );
    kCard.type = "button";
    const head = el("div", "disk-kpi-card__head");
    head.appendChild(el("span", "disk-kpi-card__title", kd.title));
    kCard.appendChild(head);

    const valRow = el("div", "disk-kpi-card__val-row");
    valRow.appendChild(el("strong", "disk-kpi-card__num", kd.num));
    valRow.appendChild(el("span", "disk-kpi-card__unit", kd.unit));
    kCard.appendChild(valRow);
    kCard.appendChild(el("div", "disk-kpi-card__desc", kd.desc));
    kCard.addEventListener("click", kd.onClick);
    grid.appendChild(kCard);
  }

  return grid;
}

function renderWiringArchitectureSvg(
  cfg,
  { activePlane, activeGroupFilter, selectedId, telemetry, getEntityHealth },
  { onSelectEntity, onToggleGroupFilter },
) {
  const groups = cfg.groups || [];
  const switches = cfg.switches || [];
  if (groups.length === 0 || switches.length === 0) return null;

  const card = el("section", "infra-arch-card");
  const interLbl = cfg.interSwitchLabel || "eth-0-48 10G";
  const interIsFast = /100G|200G|LACP/i.test(interLbl);

  const head = el("div", "infra-arch-head");
  const titleWrap = el("div", "disk-section-title-wrap");
  titleWrap.appendChild(
    el("h3", "section-title", (cfg.labels && cfg.labels.archTitle) || "全集群交换层级与分组汇聚带宽拓扑"),
  );
  titleWrap.appendChild(
    el(
      "span",
      "disk-section-sub",
      "瑞士工程原理图：点击任意交换机框或底部硬件负载组，可联动高亮下方物理端口面板与光纤台账",
    ),
  );
  head.appendChild(titleWrap);

  const legend = el("div", "infra-arch-legend");
  legend.appendChild(
    el(
      "span",
      "arch-leg-item is-50g",
      interIsFast ? "25G/50G/100G LACP 高速主干 (含巨帧)" : "25G/50G LACP 核心主干",
    ),
  );
  legend.appendChild(el("span", "arch-leg-item is-20g", "2×10G 跨框双归属聚合 (20Gbps)"));
  legend.appendChild(el("span", "arch-leg-item is-oob", "1GbE RJ45 带外 BMC 独立专网"));
  if (!interIsFast) {
    legend.appendChild(el("span", "arch-leg-item is-warn", "10Gbps 交换间单口收敛干道"));
  }
  head.appendChild(legend);
  card.appendChild(head);

  const W = 1280;
  const H = 324;
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, class: "infra-arch-svg", role: "img" });

  // Subtle Swiss technical dot-grid background pattern
  const defs = svgEl("defs");
  const pat = svgEl("pattern", {
    id: "opl-swiss-arch-grid",
    width: 20,
    height: 20,
    patternUnits: "userSpaceOnUse",
  });
  pat.appendChild(svgEl("circle", { cx: 2, cy: 2, r: 0.85, class: "arch-grid-dot" }));
  defs.appendChild(pat);
  svg.appendChild(defs);
  svg.appendChild(svgEl("rect", { x: 2, y: 2, width: W - 4, height: H - 4, rx: 10, fill: "url(#opl-swiss-arch-grid)" }));

  const coreSw = switches[0];
  const stackSws = switches.filter((s) => s.plane === "biz207" && s.id !== coreSw?.id);
  const oobSw = switches.find((s) => s.plane === "oob208");

  if (coreSw) {
    svg.appendChild(svgEl("line", { x1: 240, y1: 56, x2: 350, y2: 56, class: "arch-edge is-uplink" }));
  }
  if (coreSw && stackSws.length > 0) {
    svg.appendChild(
      svgEl("line", {
        x1: 636,
        y1: 56,
        x2: 810,
        y2: 56,
        class: interIsFast ? "arch-edge is-50g" : "arch-edge is-bottleneck",
      }),
    );
  }

  const gCount = groups.length;
  const marginX = 20;
  const gapX = 12;
  const boxW = Math.floor((W - marginX * 2 - gapX * (gCount - 1)) / gCount);

  groups.forEach((grp, idx) => {
    const gx = marginX + idx * (boxW + gapX);
    const gy = 210;
    const gcx = gx + boxW / 2;
    const grpNodes = (cfg.nodes || []).filter((n) => n.group === grp.id);
    const usesCore =
      grp.primarySwitch === "core" || grpNodes.some((n) => (n.links || []).some((l) => l.switchId === coreSw?.id));
    const srcX = usesCore ? 493 : 960;
    const midY = usesCore ? 136 : 156;
    const isGrpDimmed = Boolean(activeGroupFilter && activeGroupFilter !== grp.id);
    const edgeCls = [
      "arch-edge",
      usesCore ? "is-50g" : "is-20g",
      activeGroupFilter === grp.id ? "is-highlighted" : "",
      isGrpDimmed ? "is-dimmed" : "",
    ]
      .filter(Boolean)
      .join(" ");

    if (activePlane !== "oob208") {
      svg.appendChild(
        svgEl("path", {
          d: buildRoundedOrthogonalPath(srcX, 94, midY, gcx, gy, 8),
          class: edgeCls,
          fill: "none",
        }),
      );
    }
    if (oobSw && (activePlane === "all" || activePlane === "oob208")) {
      svg.appendChild(
        svgEl("path", {
          d: buildRoundedOrthogonalPath(1193, 94, 184, gcx + 14, gy, 7),
          class: `arch-edge is-oob ${isGrpDimmed ? "is-dimmed" : ""}`.trim(),
          fill: "none",
        }),
      );
    }

    if (grp.uplinkBadge && activePlane !== "oob208") {
      const pw = Math.max(80, measureSvgTextUnits(grp.uplinkBadge, 10) + 18);
      svg.appendChild(
        svgEl("rect", {
          x: gcx - pw / 2,
          y: gy - 28,
          width: pw,
          height: 20,
          rx: 5,
          class: `arch-pill ${usesCore ? "is-accent" : ""} ${isGrpDimmed ? "is-dimmed" : ""}`.trim(),
        }),
      );
      svg.appendChild(
        svgEl(
          "text",
          {
            x: gcx,
            y: gy - 18,
            "text-anchor": "middle",
            "dominant-baseline": "central",
            class: `arch-pill-txt ${isGrpDimmed ? "is-dimmed" : ""}`.trim(),
          },
          grp.uplinkBadge,
        ),
      );
    }

    let upCnt = 0;
    let monCnt = 0;
    let grpBps = 0;
    let hasBps = false;
    for (const nd of grpNodes) {
      const nt = telemetry?.nodes?.[nd.id];
      if (nt && nt.up !== null) {
        monCnt += 1;
        if (nt.up) upCnt += 1;
      }
      const h = getEntityHealth(nd.id);
      if (h.hasRate) {
        grpBps += h.rxBps + h.txBps;
        hasBps = true;
      }
    }

    const gNode = svgEl("g", {
      class: [
        "arch-box-group",
        activeGroupFilter === grp.id ? "is-active" : "",
        isGrpDimmed ? "is-dimmed" : "",
      ]
        .filter(Boolean)
        .join(" "),
    });
    gNode.appendChild(
      svgEl("rect", {
        x: gx,
        y: gy,
        width: boxW,
        height: 94,
        rx: 9,
        class: "arch-node-rect",
      }),
    );
    gNode.appendChild(
      svgEl("rect", {
        x: gx + 10,
        y: gy + 6,
        width: 28,
        height: 3,
        rx: 1.5,
        class: usesCore ? "arch-rail-bar is-core" : "arch-rail-bar is-access",
      }),
    );
    gNode.appendChild(
      svgEl(
        "text",
        { x: gcx, y: gy + 26, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-title" },
        grp.shortTitle || grp.title,
      ),
    );
    gNode.appendChild(
      svgEl(
        "text",
        { x: gcx, y: gy + 49, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-sub" },
        grp.portsHint || `${grpNodes.length} 台设备`,
      ),
    );
    const liveText =
      monCnt > 0
        ? `在线 ${upCnt}/${grpNodes.length}${hasBps ? ` · ${formatMetric(grpBps, "bps")}` : ""}`
        : `${grpNodes.length} 台 · 点击筛选`;
    gNode.appendChild(
      svgEl(
        "text",
        { x: gcx, y: gy + 72, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-metric" },
        liveText,
      ),
    );
    gNode.addEventListener("click", () => {
      if (onToggleGroupFilter) onToggleGroupFilter(grp.id, grpNodes[0]?.id || "");
    });
    svg.appendChild(gNode);
  });

  // Upstream router box
  const upG = svgEl("g", { class: "arch-box-static" });
  upG.appendChild(svgEl("rect", { x: 16, y: 20, width: 224, height: 72, rx: 9, class: "arch-node-rect is-muted" }));
  upG.appendChild(
    svgEl(
      "text",
      { x: 128, y: 44, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-title" },
      cfg.upstreamTitle || "上游核心路由网关",
    ),
  );
  upG.appendChild(
    svgEl(
      "text",
      { x: 128, y: 67, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-sub" },
      cfg.upstreamSub || "三层出口与 VPN 边界",
    ),
  );
  svg.appendChild(upG);

  // Core 25G/100G Switch Chassis Box
  if (coreSw) {
    const cG = svgEl("g", { class: `arch-box-group ${selectedId === coreSw.id ? "is-active" : ""}` });
    cG.appendChild(svgEl("rect", { x: 350, y: 18, width: 286, height: 76, rx: 9, class: "arch-node-rect is-switch" }));
    cG.appendChild(svgEl("rect", { x: 362, y: 25, width: 42, height: 3.5, rx: 1.75, class: "arch-rail-bar is-core" }));
    cG.appendChild(
      svgEl(
        "text",
        { x: 493, y: 44, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-title" },
        `${coreSw.name} (${coreSw.ip || ""})`,
      ),
    );
    cG.appendChild(
      svgEl(
        "text",
        { x: 493, y: 68, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-sub" },
        `${coreSw.rackId} ${coreSw.uStart}U · ${coreSw.shortCap || coreSw.model || "25G/100G"}`,
      ),
    );
    cG.addEventListener("click", () => onSelectEntity && onSelectEntity(coreSw.id));
    svg.appendChild(cG);
  }

  // 10G IRF Stack Switch Chassis Box
  if (stackSws.length > 0) {
    const s0 = stackSws[0];
    const isSel = stackSws.some((s) => s.id === selectedId);
    const sG = svgEl("g", { class: `arch-box-group ${isSel ? "is-active" : ""}` });
    sG.appendChild(svgEl("rect", { x: 810, y: 18, width: 300, height: 76, rx: 9, class: "arch-node-rect is-switch" }));
    sG.appendChild(svgEl("rect", { x: 822, y: 25, width: 42, height: 3.5, rx: 1.75, class: "arch-rail-bar is-access" }));
    sG.appendChild(
      svgEl(
        "text",
        { x: 960, y: 44, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-title" },
        cfg.accessStackTitle || `${s0.name} (${s0.ip || ""})`,
      ),
    );
    sG.appendChild(
      svgEl(
        "text",
        { x: 960, y: 68, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-sub" },
        cfg.accessStackSub || `${s0.rackId} · 双机跨框堆叠`,
      ),
    );
    sG.addEventListener("click", () => onSelectEntity && onSelectEntity(s0.id));
    svg.appendChild(sG);
  }

  // OOB 1GbE RJ45 Switch Chassis Box
  if (oobSw) {
    const oG = svgEl("g", { class: `arch-box-group ${selectedId === oobSw.id ? "is-active" : ""}` });
    oG.appendChild(svgEl("rect", { x: 1122, y: 18, width: 142, height: 76, rx: 9, class: "arch-node-rect is-switch" }));
    oG.appendChild(svgEl("rect", { x: 1132, y: 25, width: 28, height: 3.5, rx: 1.75, class: "arch-rail-bar is-oob" }));
    oG.appendChild(
      svgEl(
        "text",
        { x: 1193, y: 44, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-title" },
        oobSw.name,
      ),
    );
    oG.appendChild(
      svgEl(
        "text",
        { x: 1193, y: 68, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-sub" },
        `${oobSw.rackId} ${oobSw.uStart}U · 1G 带外`,
      ),
    );
    oG.addEventListener("click", () => onSelectEntity && onSelectEntity(oobSw.id));
    svg.appendChild(oG);
  }

  if (coreSw) {
    const upLbl = cfg.upstreamEdgeLabel || "2×10G agg23";
    const upPw = Math.max(84, measureSvgTextUnits(upLbl, 10) + 18);
    svg.appendChild(svgEl("rect", { x: 295 - upPw / 2, y: 45, width: upPw, height: 22, rx: 5, class: "arch-pill" }));
    svg.appendChild(
      svgEl(
        "text",
        { x: 295, y: 56, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-pill-txt" },
        upLbl,
      ),
    );
  }

  if (coreSw && stackSws.length > 0) {
    const interPw = Math.max(92, measureSvgTextUnits(interLbl, 10) + 18);
    svg.appendChild(
      svgEl("rect", {
        x: 723 - interPw / 2,
        y: 45,
        width: interPw,
        height: 22,
        rx: 5,
        class: interIsFast ? "arch-pill is-accent" : "arch-pill is-warn",
      }),
    );
    svg.appendChild(
      svgEl(
        "text",
        {
          x: 723,
          y: 56,
          "text-anchor": "middle",
          "dominant-baseline": "central",
          class: interIsFast ? "arch-pill-txt" : "arch-pill-txt is-warn",
        },
        interLbl,
      ),
    );
  }

  card.appendChild(svg);
  return card;
}

function formatPortDomReadout(portOpt, st, txId) {
  if (!portOpt || txId === "RJ45") return "";
  if (portOpt.isSpare || st === "idle") {
    return portOpt.isSpare ? "备件" : "";
  }
  if (portOpt.mediaKind === "PENDING" || st === "pending") return "待补纤";
  if (portOpt.mediaKind === "DAC") return "DAC";
  const effRx = typeof portOpt.rxDbm === "number" ? portOpt.rxDbm : portOpt.peerRxDbm;
  if (typeof effRx === "number") {
    return `${effRx.toFixed(1)}`;
  }
  if (portOpt.mediaKind === "AOC") return "AOC";
  return "";
}

function buildPortJack(
  sw,
  p,
  { activePlane, activeGroupFilter, linkFilter, searchQuery, selectedId, entityMap, getEntityHealth, opticalIdx },
  onSelectEntity,
) {
  const peerEntry = p.peerId ? entityMap.get(p.peerId) : null;
  const peerNodeGroup = peerEntry?.kind === "node" ? peerEntry.item.group : "";
  const peerHit = Boolean(p.peerId && selectedId === p.peerId);
  const groupHit = Boolean(activeGroupFilter && peerNodeGroup === activeGroupFilter);
  const groupDim = Boolean(activeGroupFilter && peerNodeGroup !== activeGroupFilter);

  const planeDim =
    activePlane !== "all" &&
    p.plane &&
    p.plane !== activePlane &&
    !(activePlane === "biz207" && p.plane === "uplink");

  const portOpt = opticalIdx?.available ? opticalIdx.getSwitchPort(sw.id, p.port) : null;
  const optVerdict = portOpt?.verdict || "healthy";
  const optMeta = getOpticalVerdictMeta(optVerdict);
  const optFilterDim =
    (linkFilter === "optical_action" && optVerdict !== "action_now" && optVerdict !== "clean_or_replace") ||
    (linkFilter === "optical_watch" && optVerdict !== "watch");

  const q = searchQuery.trim().toLowerCase();
  const searchActive = Boolean(q);
  const portMatches =
    !searchActive ||
    [
      p.port,
      p.short,
      p.agg,
      p.peerId,
      p.peerLabel,
      p.peerIf,
      portOpt?.vendor,
      portOpt?.model,
      portOpt?.serial,
      portOpt?.badge,
    ].some((v) => v && String(v).toLowerCase().includes(q));

  let peerDegraded = false;
  if (p.peerId && entityMap.has(p.peerId)) {
    const h = getEntityHealth(p.peerId);
    if (h.state === "critical" || h.bondDegraded) peerDegraded = true;
  }

  const txId = classifyPortTransceiver(p, sw);
  const txMeta = TRANSCEIVER_META[txId] || TRANSCEIVER_META.SFP_PLUS;
  const isJumbo = Boolean((p.mtu && Number(p.mtu) >= 9000) || p.plane === "stor12");
  const isUplink = p.state === "uplink" || p.plane === "uplink";
  const st = p.state || "active";
  const hasOpticalFlag = portOpt && !portOpt.isSpare && optVerdict !== "healthy";

  const cls = [
    "sw-port-jack",
    txMeta.cageCls,
    `plane-${p.plane || "idle"}`,
    `st-${st}`,
    isJumbo ? "is-jumbo" : "",
    isUplink ? "is-trunk" : "",
    peerDegraded ? "is-degraded" : "",
    hasOpticalFlag ? optMeta.portCls : "",
    peerHit ? "is-peer-selected" : "",
    groupHit ? "is-group-hit" : "",
    planeDim || groupDim || optFilterDim || (searchActive && !portMatches) ? "is-dimmed" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const btn = el("button", cls);
  btn.type = "button";

  const topLine = el("span", "sw-port-top");
  const ledCls =
    peerDegraded || optVerdict === "action_now"
      ? "is-bad"
      : st === "pending" || st === "reserved" || optVerdict === "clean_or_replace"
        ? "is-warn"
        : isUplink
          ? "is-trunk"
          : st === "active"
            ? "is-up"
            : "is-idle";
  topLine.appendChild(el("span", `sw-port-led ${ledCls}`));
  topLine.appendChild(el("span", "sw-port-num", p.short || p.port));
  if (isJumbo && st === "active") {
    topLine.appendChild(el("span", "sw-port-flag is-jumbo", "9K"));
  } else if (isUplink) {
    topLine.appendChild(el("span", "sw-port-flag is-trunk", "⇅"));
  }
  btn.appendChild(topLine);

  const subTxt =
    txId === "QSFP28" && p.peerId
      ? `${p.agg || "100G"}`
      : p.agg || (p.speedGbps ? `${p.speedGbps}G` : "—");
  btn.appendChild(el("span", "sw-port-sub", subTxt));

  const domReadout = formatPortDomReadout(portOpt, st, txId);
  if (domReadout) {
    btn.appendChild(
      el(
        "span",
        `sw-port-dom ${hasOpticalFlag ? `is-${optMeta.tone}` : ""}`.trim(),
        domReadout,
      ),
    );
  }

  const peerDesc = p.peerLabel || p.peerId || "空闲防尘塞";
  const ifDesc = p.peerIf ? ` (${p.peerIf})` : "";
  const mtuDesc = isJumbo ? ` · MTU ${p.mtu || 9000} 巨帧` : "";
  const tipLines = [
    `[${txMeta.chip}] ${sw.name} · ${p.port}${p.agg ? ` (${p.agg})` : ""}`,
    `对端: ${peerDesc}${ifDesc}`,
    `链路: ${peerDegraded ? "对端离线或聚合降级" : st === "pending" ? "光模块在位·待补光纤" : st === "idle" ? "空置槽位" : "链路满速在线"}${mtuDesc}`,
  ];

  if (portOpt) {
    const modMeta = [
      portOpt.transceiverType || portOpt.mediaKind,
      portOpt.vendor,
      portOpt.model,
      portOpt.serial ? `SN:${portOpt.serial}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    if (modMeta) tipLines.push(`模块: ${modMeta}`);
    if (portOpt.mediaKind === "DAC") {
      tipLines.push("物理层: 无源双轴铜缆 (DAC · 无光功率 DOM · 仅巡检链路与 CRC 错包)");
    } else if (typeof portOpt.rxDbm === "number" || typeof portOpt.txDbm === "number" || portOpt.txExemption) {
      const txTxt = portOpt.txExemption
        ? "免Tx探测(AOC无MPD)"
        : fmtDbm(portOpt.txDbm);
      const biasTxt = typeof portOpt.biasMa === "number" ? ` · 偏置 ${portOpt.biasMa.toFixed(2)} mA` : "";
      const tempTxt = typeof portOpt.tempC === "number" ? ` · ${portOpt.tempC.toFixed(1)}°C` : "";
      const crcTxt = typeof portOpt.crcErrors === "number" ? ` · CRC ${portOpt.crcErrors}` : "";
      tipLines.push(`本端 DOM: Rx ${fmtDbm(portOpt.rxDbm)} / Tx ${txTxt}${biasTxt}${tempTxt}${crcTxt}`);
    }
    if (typeof portOpt.peerRxDbm === "number" || typeof portOpt.peerTxDbm === "number") {
      tipLines.push(`对端 DOM: Rx ${fmtDbm(portOpt.peerRxDbm)} / Tx ${fmtDbm(portOpt.peerTxDbm)}`);
    }
    if (typeof portOpt.legSkewDb === "number" && portOpt.legSkewDb > 0) {
      tipLines.push(`双归属同组双腿偏斜: ${portOpt.legSkewDb.toFixed(2)} dB`);
    }
    if (portOpt.reasons?.length) {
      tipLines.push(`诊断: ${portOpt.reasons.join("；")}`);
    }
  }
  btn.title = tipLines.join("\n");

  btn.addEventListener("click", () => {
    if (p.peerId && entityMap.has(p.peerId)) {
      onSelectEntity(p.peerId);
    } else {
      onSelectEntity(sw.id);
    }
  });
  return btn;
}

function renderSwitchChassisCard(sw, roleId, ctx, onSelectEntity) {
  const { selectedId, opticalIdx } = ctx;
  const roleMeta = SWITCH_ROLE_META[roleId] || SWITCH_ROLE_META.access;
  const swOpt = opticalIdx?.available ? opticalIdx.getSwitch(sw.id) : null;

  let activePorts = 0;
  let totalPorts = 0;
  let jumboPorts = 0;
  let maxDualCols = 0;
  const panelTxTypes = new Set();

  for (const panel of sw.portPanels || []) {
    const pList = panel.ports || [];
    if (panel.dualRowOddEven) {
      maxDualCols = Math.max(maxDualCols, Math.ceil(pList.length / 2));
    }
    for (const p of pList) {
      totalPorts += 1;
      if (p.state === "active" || p.state === "uplink") activePorts += 1;
      if (Number(p.mtu) >= 9000 || p.plane === "stor12") jumboPorts += 1;
      panelTxTypes.add(classifyPortTransceiver(p, sw));
    }
  }

  const card = el(
    "article",
    [
      "sw-panel-card",
      `is-role-${roleId}`,
      maxDualCols > 0 && maxDualCols <= 14 ? "is-compact-faceplate" : "is-wide-faceplate",
      selectedId === sw.id ? "is-selected" : "",
    ]
      .filter(Boolean)
      .join(" "),
  );
  card.dataset.entityCard = sw.id;

  const head = el("header", "sw-panel-head");
  const left = el("div", "sw-panel-title-wrap");
  const topRow = el("div", "sw-panel-title-row");

  if (sw.rackId) {
    topRow.appendChild(
      el("span", "sw-rack-ear", `${sw.rackId} · ${sw.uLabel || `${sw.uStart}U`}`),
    );
  }
  topRow.appendChild(el("span", `disk-tier-chip sw-role-chip is-${roleId}`, sw.rackTag || roleMeta.chip));

  const titleBtn = el("button", "sw-panel-title-btn", `${sw.name}${sw.ip ? ` (${sw.ip})` : ""}`);
  titleBtn.type = "button";
  titleBtn.addEventListener("click", () => onSelectEntity(sw.id));
  topRow.appendChild(titleBtn);
  left.appendChild(topRow);

  const subMeta = [sw.model, sw.role].filter(Boolean).join(" · ");
  if (subMeta) {
    left.appendChild(el("div", "sw-panel-meta", subMeta));
  }
  head.appendChild(left);

  const right = el("div", "sw-panel-badges");
  if (swOpt) {
    const covTxt =
      swOpt.coverageMode === "direct"
        ? "直采 DOM · 0 CRC"
        : swOpt.coverageMode === "peer_mirror"
          ? "对端收光镜像核准"
          : "";
    if (covTxt) {
      const covChip = el(
        "span",
        `badge ${swOpt.coverageMode === "direct" ? "badge-ok" : "badge-accent"}`,
        covTxt,
      );
      if (swOpt.coverageLabel) covChip.title = swOpt.coverageLabel;
      right.appendChild(covChip);
    }
  }
  for (const txId of ["QSFP28", "SFP28", "SFP_PLUS", "RJ45"]) {
    if (panelTxTypes.has(txId)) {
      right.appendChild(el("span", "disk-tier-chip sw-tx-chip", TRANSCEIVER_META[txId].chip));
    }
  }
  right.appendChild(
    el(
      "span",
      "badge badge-neutral",
      `在用 ${activePorts}/${totalPorts} 口${jumboPorts > 0 ? ` · ${jumboPorts} 巨帧` : ""}`,
    ),
  );
  if (sw.badge) {
    right.appendChild(el("span", `badge badge-${sw.badgeTone || "accent"}`, sw.badge));
  }
  head.appendChild(right);
  card.appendChild(head);

  const bezel = el("div", "sw-chassis-bezel");
  for (const panel of sw.portPanels || []) {
    const baySec = el("div", "sw-panel-bay");
    const ports = panel.ports || [];
    const sampleTx = ports[0] ? classifyPortTransceiver(ports[0], sw) : "SFP_PLUS";
    const txMeta = TRANSCEIVER_META[sampleTx] || TRANSCEIVER_META.SFP_PLUS;

    if (panel.label) {
      const bayHead = el("div", "sw-panel-bay__head");
      bayHead.appendChild(el("span", `sw-bay-tag is-${sampleTx.toLowerCase()}`, txMeta.shortTag));
      bayHead.appendChild(el("span", "sw-panel-subcap", panel.label));
      baySec.appendChild(bayHead);
    }

    if (panel.dualRowOddEven) {
      const grid = el("div", `sw-ports-dual-grid is-tx-${sampleTx.toLowerCase()}`);
      const cols = Math.ceil(ports.length / 2);
      grid.style.setProperty("--sw-cols", String(cols));
      ports.forEach((p, idx) => {
        const colIdx = Math.floor(idx / 2) + 1;
        const rowIdx = (idx % 2) + 1;
        const pBtn = buildPortJack(sw, p, ctx, onSelectEntity);
        pBtn.style.gridColumn = String(colIdx);
        pBtn.style.gridRow = String(rowIdx);
        grid.appendChild(pBtn);
      });
      baySec.appendChild(grid);
    } else {
      const row = el("div", `sw-ports-row is-tx-${sampleTx.toLowerCase()}`);
      for (const p of ports) {
        row.appendChild(buildPortJack(sw, p, ctx, onSelectEntity));
      }
      baySec.appendChild(row);
    }
    bezel.appendChild(baySec);
  }
  card.appendChild(bezel);
  return card;
}

function renderSwitchFaceplatesSection(cfg, ctx, onSelectEntity) {
  const { activePlane, opticalIdx } = ctx;
  const allSwitches = cfg.switches || [];
  const switches = allSwitches.filter((sw) => {
    if (activePlane === "all") return true;
    if (activePlane === "oob208") return sw.plane === "oob208";
    if (activePlane === "stor12") return (sw.supportedPlanes || [sw.plane]).includes("stor12");
    return (sw.supportedPlanes || [sw.plane]).includes(activePlane);
  });

  const outer = el("section", "infra-ledger-card sw-faceplates-section");
  const head = el("div", "disk-matrix-head");
  const titleWrap = el("div", "disk-section-title-wrap");
  titleWrap.appendChild(
    el("h3", "section-title", `分层交换机物理端口前面板 (${switches.length} 台在网交换设备)`),
  );
  titleWrap.appendChild(
    el(
      "span",
      "disk-section-sub",
      opticalIdx?.available
        ? "双轴工程面板：底部数字为收光功率 Rx (单位 dBm，悬停查看双向收发光/偏置电流/双腿偏斜/CRC)，描边与指示灯仅编码链路与光路健康度"
        : "遵循双轴工程语义：指示灯与描边色彩仅编码链路健康度，槽位轮廓与顶轨区分 QSFP28 / SFP28 / SFP+ 光笼、RJ45 电口与 9000B 巨帧口",
    ),
  );
  head.appendChild(titleWrap);
  outer.appendChild(head);

  const legendBar = el("div", "disk-visual-legend sw-visual-legend");
  const stateLeg = el("div", "disk-visual-legend__group");
  stateLeg.appendChild(el("span", "disk-visual-legend__k", "链路与光功率状态："));
  for (const [cls, txt] of [
    ["is-up", "在线且收光健康"],
    ["is-trunk", "核心/跨框上联干道 (⇅)"],
    ["is-warn", "光衰偏斜/清洁或待补纤"],
    ["is-bad", "收光临界劣化 / 链路降级"],
    ["is-idle", "空置或预插备件槽"],
  ]) {
    const item = el("span", "disk-legend-item");
    item.appendChild(el("span", `sw-port-led ${cls}`));
    item.appendChild(el("span", "", txt));
    stateLeg.appendChild(item);
  }
  legendBar.appendChild(stateLeg);

  const cageLeg = el("div", "disk-visual-legend__group");
  cageLeg.appendChild(el("span", "disk-visual-legend__k", "物理接口与介质："));
  for (const [chipTxt, descTxt] of [
    ["QSFP28 / AOC", "100G 光模块与有源光缆"],
    ["SFP28 / SFP+", "25G / 10G 光模块 (dBm 读数)"],
    ["DAC", "10G 无源双轴铜缆"],
    ["RJ45", "1GbE 带外电口"],
    ["9K 巨帧轨", "MTU 9000 存储复制口"],
  ]) {
    const item = el("span", "disk-legend-item");
    item.appendChild(el("span", "disk-tier-chip", chipTxt));
    item.appendChild(el("span", "", descTxt));
    cageLeg.appendChild(item);
  }
  legendBar.appendChild(cageLeg);
  outer.appendChild(legendBar);

  const buckets = new Map();
  switches.forEach((sw) => {
    const origIdx = allSwitches.indexOf(sw);
    const roleId = classifySwitchChassisRole(sw, origIdx);
    if (!buckets.has(roleId)) buckets.set(roleId, []);
    buckets.get(roleId).push(sw);
  });

  const orderedRoles = [...buckets.keys()].sort(
    (a, b) => (SWITCH_ROLE_META[a]?.order ?? 9) - (SWITCH_ROLE_META[b]?.order ?? 9),
  );

  const tiersStack = el("div", "sw-tiers-stack");
  for (const roleId of orderedRoles) {
    const list = buckets.get(roleId);
    const rMeta = SWITCH_ROLE_META[roleId] || SWITCH_ROLE_META.access;
    const tierBlock = el("div", `sw-tier-block is-sw-tier-${roleId}`);

    const tHead = el("div", "disk-cohort-head sw-tier-head");
    const tLeft = el("div", "disk-cohort-head__left");
    tLeft.appendChild(el("span", `disk-domain-marker is-sw-${roleId}`));
    tLeft.appendChild(el("strong", "disk-cohort-title", rMeta.sectionTitle));
    tLeft.appendChild(el("span", "disk-section-sub", rMeta.sectionSub));
    tHead.appendChild(tLeft);
    tHead.appendChild(el("span", "badge badge-neutral", `${list.length} 台交换机`));
    tierBlock.appendChild(tHead);

    const cardsList = list.map((sw) => renderSwitchChassisCard(sw, roleId, ctx, onSelectEntity));
    const allCompactPairable =
      list.length === 2 && cardsList.every((c) => c.classList.contains("is-compact-faceplate"));
    const grid = el("div", `infra-faceplates ${allCompactPairable ? "is-sw-pair-grid" : ""}`.trim());
    for (const c of cardsList) {
      grid.appendChild(c);
    }
    tierBlock.appendChild(grid);
    tiersStack.appendChild(tierBlock);
  }

  outer.appendChild(tiersStack);
  return outer;
}

function classifyLinkTransceiverTag(lk = {}, opticalIdx = null, nodeId = "") {
  if (opticalIdx?.available && nodeId && Array.isArray(lk.cables) && lk.cables.length > 0) {
    const firstOpt = opticalIdx.getLink(nodeId, lk.cables[0].nic, lk.cables[0].switchId, lk.cables[0].switchPort);
    if (firstOpt?.mediaKind === "DAC") return `DAC ${firstOpt.speedGbps || 10}G 铜缆`;
    if (firstOpt?.mediaKind === "AOC") return `AOC ${firstOpt.speedGbps || 100}G`;
  }
  const firstSpeed = Number(lk.cables?.[0]?.speedGbps) || Number(lk.bandwidthGbps) || 0;
  if (firstSpeed >= 40) return "QSFP28";
  if (firstSpeed >= 25) return "SFP28 25G";
  if (firstSpeed >= 10) return "SFP+ 10G";
  return "1GbE RJ45";
}

function nodeMatchesLinkFilter(nd, visibleLinks, linkFilter, getEntityHealth, opticalIdx) {
  if (!linkFilter || linkFilter === "all") return true;
  if (linkFilter === "jumbo") {
    return visibleLinks.some((lk) => Number(lk.mtu) >= 9000 || lk.plane === "stor12") || (nd.links || []).length >= 2;
  }
  if (linkFilter === "dual_homing") {
    return visibleLinks.some((lk) => {
      const swIds = new Set((lk.cables || []).map((c) => c.switchId).filter(Boolean));
      return swIds.size >= 2;
    });
  }
  const nodeOptLinks = opticalIdx?.available ? opticalIdx.getNodeLinks(nd.id) : [];
  if (linkFilter === "optical_action") {
    return nodeOptLinks.some((l) => l.verdict === "action_now" || l.verdict === "clean_or_replace");
  }
  if (linkFilter === "optical_watch") {
    return nodeOptLinks.some((l) => l.verdict === "watch");
  }
  if (linkFilter === "attention") {
    const h = getEntityHealth(nd.id);
    const hasUnplugged = (nd.links || []).some((lk) => (lk.cables || []).some((c) => c.status === "unplugged"));
    const hasOptAction = nodeOptLinks.some((l) => l.verdict === "action_now" || l.verdict === "clean_or_replace");
    return h.state === "critical" || h.state === "warn" || h.bondDegraded || hasUnplugged || hasOptAction;
  }
  return true;
}

export function renderCableOpticalPills(linkOpt) {
  if (!linkOpt) return null;
  const vm = getOpticalVerdictMeta(linkOpt.verdict);
  const wrap = el("span", "cable-dom-wrap");

  if (linkOpt.mediaKind === "DAC") {
    const errs = (Number(linkOpt.hostErrsTotal) || 0) + (Number(linkOpt.switchCrcTotal) || 0);
    const pill = el(
      "span",
      `cable-dom-pill ${errs > 0 ? "tone-warn" : "tone-neutral"}`,
      errs > 0 ? `DAC 铜缆 · 错包 ${errs}` : "DAC 铜缆 · 0 错包",
    );
    wrap.appendChild(pill);
    return wrap;
  }

  if (linkOpt.mediaKind === "PENDING") {
    const pill = el("span", "cable-dom-pill tone-warn", linkOpt.badge || "待补光纤 (-40 dBm)");
    pill.title = [...(linkOpt.reasons || []), linkOpt.sop ? `SOP: ${linkOpt.sop}` : ""].filter(Boolean).join("\n");
    wrap.appendChild(pill);
    return wrap;
  }

  const rxParts = [];
  if (typeof linkOpt.hostRxDbm === "number") {
    rxParts.push(`Rx ${linkOpt.hostRxDbm.toFixed(2)} dBm`);
  }
  if (typeof linkOpt.switchRxDbm === "number") {
    rxParts.push(`Sw ${linkOpt.switchRxDbm.toFixed(2)} dBm`);
  }
  const domText =
    rxParts.length > 0
      ? rxParts.join(" ↔ ")
      : linkOpt.mediaKind === "AOC"
        ? "100G AOC 在线"
        : "DOM 在线";
  const mainPill = el("span", `cable-dom-pill tone-${vm.tone}`, domText);
  const tipParts = [
    [linkOpt.vendor, linkOpt.model, linkOpt.serial ? `SN:${linkOpt.serial}` : ""].filter(Boolean).join(" · "),
    typeof linkOpt.hostRxDbm === "number" || typeof linkOpt.hostTxDbm === "number"
      ? `主机侧: Rx ${fmtDbm(linkOpt.hostRxDbm)} / Tx ${fmtDbm(linkOpt.hostTxDbm)}${
          typeof linkOpt.hostTempC === "number" ? ` · ${linkOpt.hostTempC.toFixed(1)}°C` : ""
        }`
      : "",
    typeof linkOpt.switchRxDbm === "number" || typeof linkOpt.switchTxDbm === "number"
      ? `交换机侧: Rx ${fmtDbm(linkOpt.switchRxDbm)} / Tx ${
          linkOpt.txExemption ? "免Tx探测(AOC)" : fmtDbm(linkOpt.switchTxDbm)
        }`
      : "",
    ...(linkOpt.reasons || []),
    linkOpt.sop ? `SOP: ${linkOpt.sop}` : "",
  ].filter(Boolean);
  if (tipParts.length > 0) mainPill.title = tipParts.join("\n");
  wrap.appendChild(mainPill);

  if (typeof linkOpt.legSkewDb === "number" && linkOpt.legSkewDb >= 3.3) {
    wrap.appendChild(
      el(
        "span",
        `cable-dom-pill ${linkOpt.legSkewDb >= 4.0 ? "tone-warn" : "tone-accent"}`,
        `双腿偏斜 ${linkOpt.legSkewDb.toFixed(1)}dB`,
      ),
    );
  }
  const totalErrs = (Number(linkOpt.hostErrsTotal) || 0) + (Number(linkOpt.switchCrcTotal) || 0);
  if (totalErrs > 0 || (Number(linkOpt.crcDelta7d) || 0) > 0) {
    wrap.appendChild(el("span", "cable-dom-pill tone-bad", `CRC/错包 ${totalErrs}`));
  }
  if (linkOpt.badge) {
    wrap.appendChild(el("span", "cable-dom-pill tone-neutral", linkOpt.badge));
  }
  return wrap;
}

export function renderSwitchOpticalInspectorSection(opticalIdx, swItem, { onSelectPeer } = {}) {
  if (!opticalIdx || !opticalIdx.available || !swItem) return null;
  const swOpt = opticalIdx.getSwitch(swItem.id);
  if (!swOpt) return null;

  const sec = el("div", "insp-section");
  sec.appendChild(el("div", "insp-sec-label", "光模块 DOM 与错包基线巡检"));

  const card = el("div", "insp-link-card");
  const head = el("div", "insp-link-head");
  const covTitle =
    swOpt.coverageMode === "direct"
      ? "交换机直采 DOM + 对端双源核准"
      : swOpt.coverageMode === "peer_mirror"
        ? "对端服务器/核心收光镜像核准"
        : "带外电口平面";
  head.appendChild(el("strong", "", covTitle));
  const vm = getOpticalVerdictMeta(swOpt.worstVerdict);
  head.appendChild(el("span", `badge ${vm.badgeCls}`, vm.label));
  card.appendChild(head);

  if (swOpt.coverageLabel) {
    card.appendChild(el("div", "insp-link-meta", swOpt.coverageLabel));
  }

  const activeRxVals = [];
  let totalCrc = 0;
  let aocExemptPorts = 0;
  let dacPorts = 0;
  const flaggedPorts = [];

  for (const p of swOpt.ports || []) {
    if (p.isSpare) continue;
    const effRx = typeof p.rxDbm === "number" ? p.rxDbm : p.peerRxDbm;
    if (typeof effRx === "number" && effRx > -39.0) activeRxVals.push(effRx);
    if (typeof p.crcErrors === "number") totalCrc += p.crcErrors;
    if (p.txExemption) aocExemptPorts += 1;
    if (p.mediaKind === "DAC") dacPorts += 1;
    if (p.verdict !== "healthy") flaggedPorts.push(p);
  }

  const kvList = el("div", "insp-kv-list");
  const c = swOpt.counts || {};
  const pairs = [
    ["纳管在用光/铜口", `${c.total || 0} 口${c.spareModules ? ` (另含 ${c.spareModules} 预插备件)` : ""}`],
    [
      "收光功率区间",
      activeRxVals.length > 0
        ? `${Math.min(...activeRxVals).toFixed(2)} ~ ${Math.max(...activeRxVals).toFixed(2)} dBm`
        : "—",
    ],
    ["累计 CRC 错包", `${totalCrc} (近 7 天零新增)`],
  ];
  if (aocExemptPorts > 0) {
    pairs.push(["100G AOC Tx 豁免", `${aocExemptPorts} 口 (无 Tx MPD · 偏置电流与收光正常)`]);
  }
  if (dacPorts > 0) {
    pairs.push(["10G DAC 双轴铜缆", `${dacPorts} 口 (链路在线 · 0 错包)`]);
  }
  for (const [k, v] of pairs) {
    const row = el("div", "insp-kv-row");
    row.appendChild(el("span", "insp-kv-k", k));
    row.appendChild(el("span", "insp-kv-v", v));
    kvList.appendChild(row);
  }
  card.appendChild(kvList);

  for (const fp of flaggedPorts.slice(0, 6)) {
    const fvm = getOpticalVerdictMeta(fp.verdict);
    const effRx = typeof fp.rxDbm === "number" ? fp.rxDbm : fp.peerRxDbm;
    const rxStr = fp.mediaKind === "PENDING" ? "待补光纤" : typeof effRx === "number" ? `${effRx.toFixed(2)} dBm` : "";
    const btn = el(
      "button",
      "disk-sibling-btn",
      `[${fp.verdictLabel || fvm.label}] ${fp.port} ↔ ${fp.peerId || fp.peerLabel}${rxStr ? ` · ${rxStr}` : ""}${
        fp.badge ? ` (${fp.badge})` : ""
      }`,
    );
    btn.type = "button";
    btn.title = [...(fp.reasons || []), fp.sop ? `SOP: ${fp.sop}` : ""].filter(Boolean).join("\n");
    btn.addEventListener("click", () => {
      if (fp.peerId && typeof onSelectPeer === "function") onSelectPeer(fp.peerId);
    });
    card.appendChild(btn);
  }

  sec.appendChild(card);
  return sec;
}

function renderGroupedWiringCableLedger(
  cfg,
  { activePlane, activeGroupFilter, linkFilter, selectedId, telemetry, matchesSearch, getEntityHealth, opticalIdx },
  { onSelectEntity, onGroupFilterChange, onLinkFilterChange },
) {
  const sec = el("section", "infra-ledger-card");
  const head = el("div", "disk-matrix-head");
  const titleWrap = el("div", "disk-section-title-wrap");
  titleWrap.appendChild(
    el("h3", "section-title", (cfg.labels && cfg.labels.ledgerTitle) || "分区服务器光纤对口、聚合模式与实时吞吐台账"),
  );
  titleWrap.appendChild(
    el(
      "span",
      "disk-section-sub",
      opticalIdx?.available
        ? "按三大功能域与九大硬件组分区陈列，逐根光纤融合展示对端交换机端口、双向收发光功率 (dBm)、双腿偏斜与错包基线"
        : "按存储底座 · 异构算力 · 控制边界三大功能域与九大硬件组分区陈列，消除异构机型混排",
    ),
  );
  head.appendChild(titleWrap);
  sec.appendChild(head);

  const allCohorts = buildServerCohorts(cfg.nodes || [], cfg.groups || [], cfg.nodes || []);

  const controlsStack = el("div", "disk-controls-stack wiring-controls-stack");
  const filterGroupsMap = new Map();
  for (const ch of allCohorts) {
    if (!filterGroupsMap.has(ch.filterGroup)) {
      filterGroupsMap.set(ch.filterGroup, { id: ch.filterGroup, label: ch.filterLabel, count: 0 });
    }
    filterGroupsMap.get(ch.filterGroup).count += ch.nodes.length;
  }

  const grpRow = el("div", "disk-filter-row");
  grpRow.appendChild(el("span", "disk-filter-lbl", "服务器组："));
  const grpPills = [
    ["", `全部架构 (${(cfg.nodes || []).length})`],
    ...[...filterGroupsMap.values()].map((fg) => [fg.id, `${fg.label} (${fg.count})`]),
  ];
  for (const [gid, glbl] of grpPills) {
    const b = el("button", `infra-pill-btn ${activeGroupFilter === gid ? "is-active" : ""}`, glbl);
    b.type = "button";
    b.addEventListener("click", () => onGroupFilterChange && onGroupFilterChange(gid));
    grpRow.appendChild(b);
  }
  controlsStack.appendChild(grpRow);

  const modeRow = el("div", "disk-filter-row");
  modeRow.appendChild(el("span", "disk-filter-lbl", "链路与光路特征："));
  const linkFilterDefs = [
    ["all", "全部链路拓扑"],
    ["jumbo", "双平面 / 9000B 巨帧存储"],
    ["dual_homing", "跨框双归属高可用 (1号框+2号框)"],
    ["attention", "待补跳线 / 链路或光路关注"],
  ];
  if (opticalIdx?.available) {
    const actTotal =
      (Number(opticalIdx.summary?.actionNowCount) || 0) +
      (Number(opticalIdx.summary?.cleanOrReplaceCount) || 0);
    linkFilterDefs.push(["optical_action", `光衰/偏斜待处置 (${actTotal})`]);
    if ((Number(opticalIdx.summary?.watchCount) || 0) > 0) {
      linkFilterDefs.push(["optical_watch", `光功率重点观察 (${opticalIdx.summary.watchCount})`]);
    }
  }
  for (const [lid, llbl] of linkFilterDefs) {
    const b = el("button", `infra-pill-btn ${linkFilter === lid ? "is-active" : ""}`, llbl);
    b.type = "button";
    b.addEventListener("click", () => onLinkFilterChange && onLinkFilterChange(lid));
    modeRow.appendChild(b);
  }
  controlsStack.appendChild(modeRow);
  sec.appendChild(controlsStack);

  const tableWrap = el("div", "infra-table-scroll");
  const table = el("table", "infra-cable-table");
  const thead = el("thead");
  const hr = el("tr");
  for (const colTitle of [
    "服务器 / 机柜 U 位",
    "本端聚合接口 · 速率制式 · MTU",
    "逐根光纤/铜缆对端端口与光模块 DOM 读数",
    "实时收发吞吐与带外 BMC 状态",
  ]) {
    hr.appendChild(el("th", "", colTitle));
  }
  thead.appendChild(hr);
  table.appendChild(thead);

  const tbody = el("tbody");
  let shown = 0;

  for (const cohort of allCohorts) {
    if (activeGroupFilter && cohort.filterGroup !== activeGroupFilter && cohort.id !== activeGroupFilter) {
      continue;
    }

    const matchedRows = [];
    for (const nd of cohort.nodes) {
      if (!matchesSearch(nd)) continue;
      const visibleLinks = (nd.links || []).filter((lk) => {
        if (activePlane === "all") return true;
        if (activePlane === "oob208") return false;
        return lk.plane === activePlane;
      });
      if (activePlane !== "all" && activePlane !== "oob208" && visibleLinks.length === 0) continue;
      if (activePlane === "oob208" && !nd.oobIp) continue;
      if (!nodeMatchesLinkFilter(nd, visibleLinks, linkFilter, getEntityHealth, opticalIdx)) continue;
      matchedRows.push({ nd, visibleLinks });
    }

    if (matchedRows.length === 0) continue;

    const domMeta = DOMAIN_META[cohort.domain] || DOMAIN_META.control;
    const cohortFibers = matchedRows.reduce(
      (acc, { visibleLinks }) =>
        acc +
        visibleLinks.reduce(
          (s, lk) => s + (lk.cables || []).filter((c) => c.status !== "unplugged").length,
          0,
        ),
      0,
    );

    const gTr = el("tr", `cable-cohort-row is-domain-${cohort.domain}`);
    const gTd = el("td", "cable-cohort-cell");
    gTd.colSpan = 4;
    const gInner = el("div", "cable-cohort-bar");
    const gLeft = el("div", "cable-cohort-bar__left");
    gLeft.appendChild(el("span", `disk-domain-marker is-${cohort.domain}`));
    gLeft.appendChild(el("span", "cable-cohort-domain", domMeta.title));
    gLeft.appendChild(el("span", "cable-cohort-sep", "/"));
    gLeft.appendChild(el("strong", "cable-cohort-title", cohort.title));
    gInner.appendChild(gLeft);

    const gRight = el("div", "cable-cohort-bar__right");
    gRight.appendChild(
      el(
        "span",
        "badge badge-neutral",
        activePlane === "oob208"
          ? `${matchedRows.length} 台 · ${matchedRows.length} 路 1GbE BMC`
          : `${matchedRows.length} 台主机 · ${cohortFibers} 根在位线缆`,
      ),
    );
    gInner.appendChild(gRight);
    gTd.appendChild(gInner);
    gTr.appendChild(gTd);
    tbody.appendChild(gTr);

    for (const { nd, visibleLinks } of matchedRows) {
      shown += 1;
      const health = getEntityHealth(nd.id);
      const nodeTelem = telemetry?.nodes?.[nd.id];
      const tr = el("tr", `${selectedId === nd.id ? "is-selected" : ""}`);
      tr.dataset.entityCard = nd.id;
      tr.addEventListener("click", () => onSelectEntity(nd.id));

      // Col 1: Device + Rack U + IP
      const td1 = el("td", "td-device");
      const dTop = el("div", "td-device__top");
      const dotCls =
        health.state === "critical"
          ? "down"
          : health.state === "warn" || health.state === "acked"
            ? "warn"
            : health.state === "ok"
              ? "up"
              : "";
      dTop.appendChild(el("span", `dot ${dotCls}`.trim()));
      dTop.appendChild(el("strong", "td-device__name", nd.name || nd.id));
      if (health.badge) {
        dTop.appendChild(el("span", `rack-mini-badge tone-${health.badgeTone}`, health.badge));
      }
      td1.appendChild(dTop);
      td1.appendChild(
        el(
          "div",
          "td-device__sub",
          `${nd.rackId} · ${nd.uLabel || `${nd.uStart}–${nd.uEnd}U`}${nd.ip ? ` · ${nd.ip}` : ""}`,
        ),
      );
      tr.appendChild(td1);

      // Col 2: Bonds / Transceiver / Bandwidth / MTU
      const td2 = el("td", "td-bonds");
      if (activePlane === "oob208") {
        const bRow = el("div", "bond-line");
        bRow.appendChild(el("span", "disk-tier-chip", "RJ45 1GbE"));
        bRow.appendChild(el("span", "bond-line__txt", `BMC / Redfish (${nd.oobIp})`));
        td2.appendChild(bRow);
      } else {
        for (const lk of visibleLinks) {
          const bRow = el("div", "bond-line");
          bRow.appendChild(el("span", "rack-tag-bw", `${lk.bandwidthGbps} Gbps`));
          bRow.appendChild(
            el("span", "disk-tier-chip sw-tx-inline", classifyLinkTransceiverTag(lk, opticalIdx, nd.id)),
          );
          const isJumbo = lk.mtu && Number(lk.mtu) >= 9000;
          if (isJumbo) {
            bRow.appendChild(el("span", "sw-jumbo-pill", `MTU ${lk.mtu} 巨帧`));
          }
          td2.appendChild(bRow);
          td2.appendChild(
            el(
              "div",
              "bond-line__sub",
              `${lk.ifName} · ${lk.mode}${!isJumbo ? ` · MTU ${lk.mtu || 1500}` : ""}`,
            ),
          );
        }
      }
      tr.appendChild(td2);

      // Col 3: Per-fiber NIC -> Switch exact port + Optical DOM pills
      const td3 = el("td", "td-cables");
      if (activePlane === "oob208") {
        const cRow = el("div", "cable-line");
        cRow.appendChild(el("code", "cable-nic", nd.oobIp));
        cRow.appendChild(el("span", "cable-arrow", "⟶"));
        cRow.appendChild(el("strong", "cable-port", `${nd.oobSwitchId || "sw-oob-1g"} · BMC ${shortIp(nd.oobIp)}`));
        cRow.appendChild(el("span", "cable-spd", "1G RJ45"));
        td3.appendChild(cRow);
      } else {
        for (const lk of visibleLinks) {
          const groupBox = visibleLinks.length > 1 ? el("div", "cable-bond-group") : td3;
          for (const cb of lk.cables || []) {
            const cRow = el("div", `cable-line ${cb.status === "unplugged" ? "is-pending" : ""}`);
            cRow.appendChild(el("code", "cable-nic", cb.nic));
            cRow.appendChild(el("span", "cable-arrow", "⟶"));
            const targetWrap = el("span", "cable-target");
            const portTxt = `${cb.switchLabel || cb.switchId} · ${cb.switchPort}${cb.agg ? ` (${cb.agg})` : ""}`;
            targetWrap.appendChild(el("strong", "cable-port", portTxt));
            targetWrap.appendChild(el("span", "cable-spd", `${cb.speedGbps}G`));
            cRow.appendChild(targetWrap);

            const linkOpt = opticalIdx?.available
              ? opticalIdx.getLink(nd.id, cb.nic, cb.switchId, cb.switchPort)
              : null;
            const domPills = renderCableOpticalPills(linkOpt);
            if (domPills) {
              cRow.appendChild(domPills);
            } else if (cb.note) {
              cRow.appendChild(
                el("span", `cable-note ${cb.status === "unplugged" ? "is-pending" : ""}`.trim(), cb.note),
              );
            }
            groupBox.appendChild(cRow);
          }
          if (groupBox !== td3) {
            td3.appendChild(groupBox);
          }
        }
      }
      tr.appendChild(td3);

      // Col 4: Live Prometheus throughput + active slaves + BMC status
      const td4 = el("td", "td-live");
      if (activePlane !== "oob208") {
        for (const lk of visibleLinks) {
          const irec = nodeTelem?.interfaces?.[lk.ifName];
          const lRow = el("div", "live-line");
          if (irec && (typeof irec.rx_bps === "number" || typeof irec.tx_bps === "number")) {
            const rateWrap = el("span", "live-rate");
            rateWrap.appendChild(el("span", "live-rate-seg", `↓ ${formatMetric(irec.rx_bps || 0, "bps")}`));
            rateWrap.appendChild(el("span", "live-rate-sep", "/"));
            rateWrap.appendChild(el("span", "live-rate-seg", `↑ ${formatMetric(irec.tx_bps || 0, "bps")}`));
            lRow.appendChild(rateWrap);
          } else {
            lRow.appendChild(el("span", "live-rate is-muted", "吞吐待采样"));
          }
          if (irec && irec.total_slaves) {
            lRow.appendChild(
              el(
                "span",
                `badge ${irec.degraded ? "badge-warn" : "badge-ok"}`,
                `${irec.active_slaves}/${irec.total_slaves} 口`,
              ),
            );
          }
          td4.appendChild(lRow);
        }
      }
      if (nd.oobIp) {
        const bmcUp = nodeTelem?.bmc_reachable;
        const bmcHealth = nodeTelem?.bmc_health;
        const oobTxt =
          bmcHealth !== null && bmcHealth !== undefined && bmcHealth >= 2
            ? `BMC ${shortIp(nd.oobIp)} · 待换件 RMA`
            : bmcUp === false
              ? `BMC ${shortIp(nd.oobIp)} · 离线`
              : `BMC ${shortIp(nd.oobIp)} · 1G 在线`;
        const oobCls = bmcHealth >= 2 || bmcUp === false ? "live-oob is-warn" : "live-oob";
        td4.appendChild(el("div", oobCls, oobTxt));
      }
      tr.appendChild(td4);

      tbody.appendChild(tr);
    }
  }

  if (shown === 0) {
    const tr = el("tr");
    const td = el("td", "alert-empty", "当前网络平面、服务器分组与光路筛选条件下无匹配节点");
    td.colSpan = 4;
    tr.appendChild(td);
    tbody.appendChild(tr);
  }

  table.appendChild(tbody);
  tableWrap.appendChild(table);
  sec.appendChild(tableWrap);
  return sec;
}

export function renderWiringStage(
  cfg,
  {
    activePlane = "all",
    activeGroupFilter = "",
    linkFilter = "all",
    showOpticalWorkorders = false,
    searchQuery = "",
    selectedId = "",
    telemetry = null,
    opticalIdx = null,
    entityMap = new Map(),
    matchesSearch = () => true,
    getEntityHealth = () => ({ state: "unknown", badge: "", badgeTone: "neutral", hasRate: false, rxBps: 0, txBps: 0 }),
  } = {},
  {
    onSelectEntity,
    onPlaneChange,
    onGroupFilterChange,
    onToggleGroupFilter,
    onLinkFilterChange,
    onToggleOpticalWorkorders,
  } = {},
) {
  const wrap = el("div", "infra-wiring-wrap");
  const inv = summarizeWiringInventory(cfg, telemetry);

  wrap.appendChild(
    renderWiringKpiStrip(inv, {
      activePlane,
      linkFilter,
      onPlaneChange,
      onLinkFilterChange,
    }),
  );

  const optBanner = renderOpticalPatrolBanner(
    opticalIdx,
    { linkFilter, showOpticalWorkorders },
    {
      onLinkFilterChange,
      onToggleOpticalWorkorders,
      onFocusOpticalItem: (targetId) => {
        if (onGroupFilterChange) onGroupFilterChange("");
        if (onSelectEntity && targetId) onSelectEntity(targetId);
      },
    },
  );
  if (optBanner) wrap.appendChild(optBanner);

  const archSvg = renderWiringArchitectureSvg(
    cfg,
    { activePlane, activeGroupFilter, selectedId, telemetry, getEntityHealth },
    { onSelectEntity, onToggleGroupFilter },
  );
  if (archSvg) wrap.appendChild(archSvg);

  wrap.appendChild(
    renderSwitchFaceplatesSection(
      cfg,
      { activePlane, activeGroupFilter, linkFilter, searchQuery, selectedId, entityMap, getEntityHealth, opticalIdx },
      onSelectEntity,
    ),
  );

  wrap.appendChild(
    renderGroupedWiringCableLedger(
      cfg,
      { activePlane, activeGroupFilter, linkFilter, selectedId, telemetry, matchesSearch, getEntityHealth, opticalIdx },
      { onSelectEntity, onGroupFilterChange, onLinkFilterChange },
    ),
  );

  return wrap;
}
