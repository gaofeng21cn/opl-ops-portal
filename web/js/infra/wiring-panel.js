import { formatMetric } from "../format.js?v=20261222v6";
import { buildServerCohorts, DOMAIN_META } from "./disk-fleet-panel.js?v=20261222v6";

const SVG_NS = ["http:", "", "www.w3.org", "2000", "svg"].join("/");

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
    // Swiss chassis top rail bar inside group box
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

function buildPortJack(
  sw,
  p,
  { activePlane, activeGroupFilter, searchQuery, selectedId, entityMap, getEntityHealth },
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

  const q = searchQuery.trim().toLowerCase();
  const searchActive = Boolean(q);
  const portMatches =
    !searchActive ||
    [p.port, p.short, p.agg, p.peerId, p.peerLabel, p.peerIf].some((v) => v && String(v).toLowerCase().includes(q));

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

  const cls = [
    "sw-port-jack",
    txMeta.cageCls,
    `plane-${p.plane || "idle"}`,
    `st-${st}`,
    isJumbo ? "is-jumbo" : "",
    isUplink ? "is-trunk" : "",
    peerDegraded ? "is-degraded" : "",
    peerHit ? "is-peer-selected" : "",
    groupHit ? "is-group-hit" : "",
    planeDim || groupDim || (searchActive && !portMatches) ? "is-dimmed" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const btn = el("button", cls);
  btn.type = "button";

  const topLine = el("span", "sw-port-top");
  const ledCls = peerDegraded
    ? "is-bad"
    : st === "pending" || st === "reserved"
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

  const peerDesc = p.peerLabel || p.peerId || "空闲防尘塞";
  const ifDesc = p.peerIf ? ` (${p.peerIf})` : "";
  const mtuDesc = isJumbo ? ` · MTU ${p.mtu || 9000} 巨帧` : "";
  btn.title = [
    `[${txMeta.chip}] ${sw.name} · ${p.port}${p.agg ? ` (${p.agg})` : ""}`,
    `对端: ${peerDesc}${ifDesc}`,
    `状态: ${peerDegraded ? "对端离线或聚合降级" : st === "pending" ? "光模块在位·待补光纤" : st === "idle" ? "空置槽位" : "链路满速在线"}${mtuDesc}`,
  ].join("\n");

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
  const { selectedId } = ctx;
  const roleMeta = SWITCH_ROLE_META[roleId] || SWITCH_ROLE_META.access;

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
  const { activePlane } = ctx;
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
      "遵循双轴工程语义：指示灯与描边色彩仅编码链路健康度，槽位轮廓与顶轨区分 QSFP28 / SFP28 / SFP+ 光笼、RJ45 电口与 9000B 巨帧口",
    ),
  );
  head.appendChild(titleWrap);
  outer.appendChild(head);

  // Dual-Axis Legend Strip matching Disk Fleet
  const legendBar = el("div", "disk-visual-legend sw-visual-legend");
  const stateLeg = el("div", "disk-visual-legend__group");
  stateLeg.appendChild(el("span", "disk-visual-legend__k", "链路状态灯："));
  for (const [cls, txt] of [
    ["is-up", "在线满速"],
    ["is-trunk", "核心/跨框上联干道 (⇅)"],
    ["is-warn", "模块在位·待补跳线"],
    ["is-bad", "链路或对端降级"],
    ["is-idle", "空置防尘塞"],
  ]) {
    const item = el("span", "disk-legend-item");
    item.appendChild(el("span", `sw-port-led ${cls}`));
    item.appendChild(el("span", "", txt));
    stateLeg.appendChild(item);
  }
  legendBar.appendChild(stateLeg);

  const cageLeg = el("div", "disk-visual-legend__group");
  cageLeg.appendChild(el("span", "disk-visual-legend__k", "物理接口制式："));
  for (const [chipTxt, descTxt] of [
    ["QSFP28", "100G 宽体光模块"],
    ["SFP28 / SFP+", "25G / 10G 光模块"],
    ["RJ45", "1GbE 带外卡扣电口"],
    ["9K 巨帧轨", "MTU 9000 存储复制口"],
  ]) {
    const item = el("span", "disk-legend-item");
    item.appendChild(el("span", "disk-tier-chip", chipTxt));
    item.appendChild(el("span", "", descTxt));
    cageLeg.appendChild(item);
  }
  legendBar.appendChild(cageLeg);
  outer.appendChild(legendBar);

  // Group switches by architectural role (core -> IRF stack pair -> access -> OOB)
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

function classifyLinkTransceiverTag(lk = {}) {
  const firstSpeed = Number(lk.cables?.[0]?.speedGbps) || Number(lk.bandwidthGbps) || 0;
  if (firstSpeed >= 40) return "QSFP28";
  if (firstSpeed >= 25) return "SFP28 25G";
  if (firstSpeed >= 10) return "SFP+ 10G";
  return "1GbE RJ45";
}

function nodeMatchesLinkFilter(nd, visibleLinks, linkFilter, getEntityHealth) {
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
  if (linkFilter === "attention") {
    const h = getEntityHealth(nd.id);
    const hasUnplugged = (nd.links || []).some((lk) => (lk.cables || []).some((c) => c.status === "unplugged"));
    return h.state === "critical" || h.state === "warn" || h.bondDegraded || hasUnplugged;
  }
  return true;
}

function renderGroupedWiringCableLedger(
  cfg,
  { activePlane, activeGroupFilter, linkFilter, selectedId, telemetry, matchesSearch, getEntityHealth },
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
      "按存储底座 · 异构算力 · 控制边界三大功能域与九大硬件组分区陈列，消除异构机型混排",
    ),
  );
  head.appendChild(titleWrap);
  sec.appendChild(head);

  const allCohorts = buildServerCohorts(cfg.nodes || [], cfg.groups || [], cfg.nodes || []);

  // Filter Controls Stack (Server Group Pills + Link Mode Pills)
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
  modeRow.appendChild(el("span", "disk-filter-lbl", "链路特征："));
  for (const [lid, llbl] of [
    ["all", "全部链路拓扑"],
    ["jumbo", "双平面 / 9000B 巨帧存储"],
    ["dual_homing", "跨框双归属高可用 (1号框+2号框)"],
    ["attention", "待补跳线 / 链路或节点告警"],
  ]) {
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
    "逐根光纤/网线对端交换机与精确端口号",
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
      if (!nodeMatchesLinkFilter(nd, visibleLinks, linkFilter, getEntityHealth)) continue;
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

    // Cohort Group Header Banner Row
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
          : `${matchedRows.length} 台主机 · ${cohortFibers} 根在位光纤`,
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
          bRow.appendChild(el("span", "disk-tier-chip sw-tx-inline", classifyLinkTransceiverTag(lk)));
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

      // Col 3: Per-fiber NIC -> Switch exact port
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
            if (cb.note) {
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
    const td = el("td", "alert-empty", "当前网络平面、服务器分组与搜索条件下无匹配节点");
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
    searchQuery = "",
    selectedId = "",
    telemetry = null,
    entityMap = new Map(),
    matchesSearch = () => true,
    getEntityHealth = () => ({ state: "unknown", badge: "", badgeTone: "neutral", hasRate: false, rxBps: 0, txBps: 0 }),
  } = {},
  { onSelectEntity, onPlaneChange, onGroupFilterChange, onToggleGroupFilter, onLinkFilterChange } = {},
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

  const archSvg = renderWiringArchitectureSvg(
    cfg,
    { activePlane, activeGroupFilter, selectedId, telemetry, getEntityHealth },
    { onSelectEntity, onToggleGroupFilter },
  );
  if (archSvg) wrap.appendChild(archSvg);

  wrap.appendChild(
    renderSwitchFaceplatesSection(
      cfg,
      { activePlane, activeGroupFilter, searchQuery, selectedId, entityMap, getEntityHealth },
      onSelectEntity,
    ),
  );

  wrap.appendChild(
    renderGroupedWiringCableLedger(
      cfg,
      { activePlane, activeGroupFilter, linkFilter, selectedId, telemetry, matchesSearch, getEntityHealth },
      { onSelectEntity, onGroupFilterChange, onLinkFilterChange },
    ),
  );

  return wrap;
}
