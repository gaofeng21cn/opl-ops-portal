import { resolveAlertDisplayName } from "./alerts-drawer.js?v=20261230v29";
import { formatMetric } from "./format.js?v=20261230v29";
import {
  classifyNodeDomain,
  computeDiskFleetSig,
  DOMAIN_META,
  indexDiskFleet,
  renderDiskFleetOverviewCard,
  renderDiskFleetStage,
  renderDriveInspector,
  renderNodeDiskSummarySection,
} from "./infra/disk-fleet-panel.js?v=20261230v29";
import {
  computeCabinetTelemetry,
  formatWattsShort,
  populateProportionalRackUnit,
  renderCrossRackPatchOverlay,
  resolveThermalVisual,
} from "./infra/rack-faceplates.js?v=20261230v29";
import {
  classifySwitchChassisRole,
  computeOpticalFleetSig,
  indexOpticalFleet,
  renderCableOpticalPills,
  renderSwitchOpticalInspectorSection,
  renderWiringStage,
  SWITCH_ROLE_META,
} from "./infra/wiring-panel.js?v=20261230v29";

const RACK_ROLE_TAG = {
  switch: "SW",
  storage: "STOR",
  gpu: "GPU",
  cpu: "CPU",
  control: "CTRL",
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function shortIp(ip) {
  if (!ip) return "";
  const parts = String(ip).split(".");
  return parts.length === 4 ? `.${parts[3]}` : String(ip);
}

function formatTotalBandwidth(links = []) {
  const activeLinks = links.filter((l) => l.plane !== "oob208" && Number(l.bandwidthGbps) > 0);
  if (activeLinks.length === 0) return "";
  if (activeLinks.length === 2 && activeLinks[0].bandwidthGbps === activeLinks[1].bandwidthGbps) {
    return `2×${activeLinks[0].bandwidthGbps}G`;
  }
  const sum = activeLinks.reduce((acc, l) => acc + (Number(l.bandwidthGbps) || 0), 0);
  return sum > 0 ? `${sum}G` : "";
}

function compactRackBadge(badge, state, alertCount = 0) {
  if (!badge) return "";
  const isRawAlertId = /^[A-Z][A-Za-z0-9_]{6,}$/.test(badge);
  if (!isRawAlertId && badge.length <= 11) {
    return badge;
  }
  if (state === "critical") return "严重告警";
  if (alertCount > 1) return `${alertCount}项告警`;
  return "告警";
}

function compactRackPortHint(item, kind) {
  const ipShort = shortIp(item.ip);
  if (kind !== "node" || !Array.isArray(item.links) || item.links.length === 0) {
    return ipShort;
  }
  const lk = item.links[0];
  let portShort = "";
  if (lk.agg) {
    portShort = lk.agg;
  } else {
    const raw = String(lk.switchPortsSummary || lk.cables?.[0]?.switchPort || lk.ifName || "").trim();
    const dualMatch = raw.match(/^1\/0\/(\d+)\s*\+\s*2\/0\/(\d+)$/);
    if (dualMatch && dualMatch[1] === dualMatch[2]) {
      portShort = `1,2/${dualMatch[1]}`;
    } else {
      portShort = raw
        .replace(/\s*\([^)]*\).*$/, "")
        .replace(/^eth-0-(\d+)$/, "eth$1")
        .trim();
    }
  }
  if (ipShort && portShort) return `${ipShort} ${portShort}`;
  return ipShort || portShort;
}

function compactSwitchTag(item) {
  if (item.rackTag) return item.rackTag;
  const cap = String(item.shortCap || "").trim();
  if (cap && cap.length <= 9) return cap;
  return shortIp(item.ip);
}

function resolveRackUnitClassRole(item, kind) {
  if (kind === "switch") return "switch";
  const tier = String(item?.tier || "").toLowerCase();
  if (tier === "gpu" || tier === "ai" || /^(?:ai|gpu|ppu)[-_]/i.test(String(item?.id || ""))) {
    return "gpu";
  }
  const dom = classifyNodeDomain(item);
  if (dom === "storage") return "storage";
  if (dom === "control") return "control";
  return "cpu";
}

export function createInfraMapView() {
  const rootEl = document.getElementById("view-infra");
  let cfg = {};
  let enabled = false;
  let mapLoaded = false;
  let mode = "racks"; // "racks" | "wiring" | "disks"
  let rackScale = "proportional"; // "proportional" | "compact"
  let rackPerspective = "front"; // "front" | "rear"
  let rackOverlay = "hardware"; // "hardware" | "thermal" | "cables"
  let hoveredEntityId = "";
  let activePlane = "all";
  let activeGroupFilter = "";
  let wiringLinkFilter = "all";
  let showOpticalWorkorders = false;
  let diskVerdictFilter = "all";
  let diskMediaFilter = "all";
  let diskCohortFilter = "all";
  let diskSortMode = "topology";
  let selectedDriveKey = "";
  let searchQuery = "";
  let selectedId = "";
  let telemetry = null;
  let alertsPayload = null;
  let diskFleetPayload = null;
  let diskFleetIdx = indexDiskFleet(null);
  let opticalFleetPayload = null;
  let opticalFleetIdx = indexOpticalFleet(null);
  let computePayload = null;
  const computeNodesMap = new Map();
  let alertNames = {};
  let pendingFocus = null;
  let dirtyWhileHidden = false;
  let lastTelemSig = "";

  const metaEntityIds = new Set();
  const entityMap = new Map(); // id -> { kind: "node" | "switch", item }
  const alertsByNode = new Map();

  function hasFullMapData(infraCfg) {
    if (!infraCfg || typeof infraCfg !== "object") return false;
    return Boolean(
      (Array.isArray(infraCfg.racks) && infraCfg.racks.length > 0) ||
        (Array.isArray(infraCfg.nodes) && infraCfg.nodes.length > 0) ||
        (Array.isArray(infraCfg.switches) && infraCfg.switches.length > 0),
    );
  }

  function hasData(infraCfg, infraMeta = null) {
    return hasFullMapData(infraCfg) || Boolean(infraMeta && infraMeta.enabled);
  }

  function rebuildComputeIndex(cp) {
    computeNodesMap.clear();
    const nodes = cp?.snapshot?.nodes || cp?.snapshot?.pveHosts || [];
    if (!Array.isArray(nodes)) return;
    for (const n of nodes) {
      const nid = String(n?.nodeId || n?.id || n?.hostName || "").trim();
      if (nid) computeNodesMap.set(nid, n);
    }
  }

  function computeGpuSig(cp) {
    const nodes = cp?.snapshot?.nodes || [];
    if (!Array.isArray(nodes) || nodes.length === 0) return "";
    return nodes
      .filter((n) => Array.isArray(n?.gpus) && n.gpus.length > 0)
      .map((n) => {
        const nid = n.nodeId || n.id || "";
        const gStates = n.gpus
          .map((g) => `${g.index ?? ""}:${g.state || ""}:${Math.round((Number(g.utilPct) || 0) / 10)}`)
          .join(",");
        return `${nid}:${n.nodeMode || ""}[${gStates}]`;
      })
      .join(";");
  }

  function computeTelemetrySig(t, a, df, of, cp) {
    const tNodes = t?.nodes ? Object.entries(t.nodes) : [];
    const nSig = tNodes
      .map(([nid, rec]) => {
        const ifSig = rec?.interfaces
          ? Object.entries(rec.interfaces)
              .map(([ifn, ir]) => `${ifn}:${ir.rx_bps ?? ""}:${ir.tx_bps ?? ""}:${ir.degraded ? 1 : 0}`)
              .join(",")
          : "";
        const encSig = rec?.enclosures
          ? Object.entries(rec.enclosures)
              .map(([ip, er]) => `${ip}:${er.reachable ?? ""}:${er.health ?? ""}:${er.inlet_temp_c ?? ""}`)
              .join(",")
          : "";
        return `${nid}:${rec?.up ?? ""}:${rec?.bmc_reachable ?? ""}:${rec?.bmc_health ?? ""}:${rec?.power_watts ?? ""}:${rec?.inlet_temp_c ?? ""}:${rec?.exhaust_temp_c ?? ""}:${rec?.psu_healthy ?? ""}/${rec?.psu_present ?? ""}:[${encSig}]:${ifSig}`;
      })
      .join(";");
    const aList = Array.isArray(a?.alerts) ? a.alerts : [];
    const aSig = aList
      .map((it) => `${it.alertname || ""}:${it.node || ""}:${it.acknowledged ? 1 : 0}:${it.silenced ? 1 : 0}`)
      .join(",");
    return `${t?.telemetry_ok ? 1 : 0}|${nSig}||${aSig}||${computeDiskFleetSig(df)}||${computeOpticalFleetSig(of)}||${computeGpuSig(cp)}`;
  }

  function indexEntities() {
    entityMap.clear();
    for (const sw of cfg.switches || []) {
      entityMap.set(sw.id, { kind: "switch", item: sw });
    }
    for (const nd of cfg.nodes || []) {
      entityMap.set(nd.id, { kind: "node", item: nd });
    }
    if (!selectedId || !entityMap.has(selectedId)) {
      const firstSw = (cfg.switches || [])[0];
      const firstNd = (cfg.nodes || [])[0];
      selectedId = firstSw?.id || firstNd?.id || "";
    }
  }

  function rebuildAlertsIndex() {
    alertsByNode.clear();
    const list = alertsPayload?.alerts;
    if (!Array.isArray(list)) return;
    for (const a of list) {
      const nid = a?.node || a?.labels?.node;
      if (!nid) continue;
      if (!alertsByNode.has(nid)) alertsByNode.set(nid, []);
      alertsByNode.get(nid).push(a);
    }
  }

  function getEntityHealth(id) {
    const entry = entityMap.get(id);
    if (!entry) {
      return {
        state: "unknown",
        badge: "",
        shortBadge: "",
        badgeTone: "neutral",
        alerts: [],
        rxBps: 0,
        txBps: 0,
        hasRate: false,
        bondDegraded: false,
      };
    }
    const { kind, item } = entry;
    const nodeAlerts = alertsByNode.get(id) || [];
    const nodeTelem = telemetry?.nodes?.[id] || null;

    let rxBps = 0;
    let txBps = 0;
    let hasRate = false;
    let bondDegraded = false;
    if (nodeTelem?.interfaces) {
      for (const irec of Object.values(nodeTelem.interfaces)) {
        if (typeof irec.rx_bps === "number") {
          rxBps += irec.rx_bps;
          hasRate = true;
        }
        if (typeof irec.tx_bps === "number") {
          txBps += irec.tx_bps;
          hasRate = true;
        }
        if (irec.degraded) bondDegraded = true;
      }
    }

    const unackedCrit = nodeAlerts.find((a) => a.severity === "critical" && !a.acknowledged && !a.silenced);
    const unackedWarn = nodeAlerts.find((a) => !a.acknowledged && !a.silenced);
    const knownAlert = nodeAlerts.find((a) => a.knownIssue?.badge);

    if (kind === "switch") {
      const tone = item.badgeTone || "ok";
      const st = tone === "bad" ? "critical" : tone === "warn" ? "warn" : "ok";
      const badge = item.badge || "";
      return {
        state: st,
        badge,
        shortBadge: compactRackBadge(badge, st, nodeAlerts.length),
        badgeTone: tone,
        alerts: nodeAlerts,
        rxBps: 0,
        txBps: 0,
        hasRate: false,
        bondDegraded: false,
      };
    }

    if (nodeTelem && nodeTelem.up === false) {
      const badge = knownAlert?.knownIssue?.badge || "离线";
      return {
        state: "critical",
        badge,
        shortBadge: compactRackBadge(badge, "critical", nodeAlerts.length),
        badgeTone: knownAlert ? "warn" : "bad",
        alerts: nodeAlerts,
        rxBps,
        txBps,
        hasRate,
        bondDegraded,
      };
    }

    if (unackedCrit) {
      const cnAlert = unackedCrit.alertname ? resolveAlertDisplayName(unackedCrit.alertname, alertNames) : "";
      const badge = unackedCrit.knownIssue?.badge || cnAlert || "严重告警";
      return {
        state: "critical",
        badge: cnAlert || badge,
        shortBadge: compactRackBadge(badge, "critical", nodeAlerts.length),
        badgeTone: "bad",
        alerts: nodeAlerts,
        rxBps,
        txBps,
        hasRate,
        bondDegraded,
      };
    }

    if (bondDegraded || unackedWarn) {
      const cnWarn = unackedWarn?.alertname ? resolveAlertDisplayName(unackedWarn.alertname, alertNames) : "";
      const fullBadge = bondDegraded ? "聚合降级" : cnWarn || "告警";
      const preferredShort = bondDegraded ? "聚合降级" : unackedWarn?.knownIssue?.badge || fullBadge;
      return {
        state: "warn",
        badge: fullBadge,
        shortBadge: compactRackBadge(preferredShort, "warn", nodeAlerts.length),
        badgeTone: "warn",
        alerts: nodeAlerts,
        rxBps,
        txBps,
        hasRate,
        bondDegraded,
      };
    }

    if (knownAlert) {
      const badge = knownAlert.knownIssue.badge;
      return {
        state: "acked",
        badge,
        shortBadge: compactRackBadge(badge, "acked", nodeAlerts.length),
        badgeTone: "warn",
        alerts: nodeAlerts,
        rxBps,
        txBps,
        hasRate,
        bondDegraded,
      };
    }

    const staticBadge = item.staticBadge || "";
    const st = nodeTelem?.up === true ? "ok" : "neutral";
    return {
      state: st,
      badge: staticBadge,
      shortBadge: compactRackBadge(staticBadge, st, 0),
      badgeTone: item.staticBadgeTone || "accent",
      alerts: nodeAlerts,
      rxBps,
      txBps,
      hasRate,
      bondDegraded,
    };
  }

  function matchesSearch(item) {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    const hay = [
      item.id,
      item.name,
      item.role,
      item.model,
      item.spec,
      item.ip,
      item.oobIp,
      item.oobExtra,
      item.psuSpec,
      item.rackId,
      item.uLabel,
      item.staticBadge,
      item.badge,
      ...(item.vips || []),
    ];
    for (const enc of item.enclosures || []) {
      hay.push(enc.id, enc.label, enc.shortLabel, enc.model, enc.serial, enc.oobIp, enc.psuSpec);
    }
    for (const lk of item.links || []) {
      hay.push(lk.ifName, lk.ip, lk.mode, lk.agg, lk.switchPortsSummary, lk.switchId);
      for (const cb of lk.cables || []) {
        hay.push(cb.nic, cb.mac, cb.switchId, cb.switchLabel, cb.switchPort, cb.agg);
      }
    }
    for (const panel of item.portPanels || []) {
      for (const p of panel.ports || []) {
        hay.push(p.port, p.agg, p.peerId, p.peerLabel);
      }
    }
    if (opticalFleetIdx.available) {
      for (const olk of opticalFleetIdx.getNodeLinks(item.id)) {
        hay.push(olk.vendor, olk.model, olk.serial, olk.badge, olk.mediaKind);
      }
    }
    return hay.some((v) => v && String(v).toLowerCase().includes(q));
  }

  function countVerifiedFibers() {
    let count = 0;
    for (const nd of cfg.nodes || []) {
      for (const lk of nd.links || []) {
        for (const cb of lk.cables || []) {
          if (cb.status !== "unplugged") count += 1;
        }
      }
    }
    return count;
  }

  function syncSelectedDriveForNode(nodeId) {
    const nd = diskFleetIdx.nodeMap.get(nodeId);
    if (!nd || !Array.isArray(nd.drives) || nd.drives.length === 0) return;
    const curHit = selectedDriveKey ? diskFleetIdx.driveMap.get(selectedDriveKey) : null;
    if (curHit && curHit.node.id === nodeId) return;
    const preferred =
      nd.drives.find((d) => d.verdict === "replace_now") ||
      nd.drives.find((d) => d.verdict === "replace_preventive") ||
      nd.drives.find((d) => d.verdict === "watch") ||
      nd.drives[0];
    if (preferred) {
      selectedDriveKey = preferred.id || `${nd.id}:${preferred.slot}`;
    }
  }

  function selectDrive(driveKey, nodeId = "", switchToDisks = false) {
    if (driveKey) selectedDriveKey = driveKey;
    if (nodeId && entityMap.has(nodeId)) {
      selectedId = nodeId;
    }
    if (switchToDisks) {
      mode = "disks";
      diskVerdictFilter = "all";
      diskMediaFilter = "all";
      diskCohortFilter = "all";
    }
    render();
    requestAnimationFrame(() => {
      const target =
        (driveKey && rootEl?.querySelector(`[data-drive-card="${CSS.escape(driveKey)}"]`)) ||
        (nodeId && rootEl?.querySelector(`[data-disk-node-card="${CSS.escape(nodeId)}"]`));
      if (target) target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    });
  }

  function selectEntity(id, switchModeTo = "") {
    if (!id || !entityMap.has(id)) return;
    selectedId = id;
    if (switchModeTo && (switchModeTo === "racks" || switchModeTo === "wiring" || switchModeTo === "disks")) {
      mode = switchModeTo;
    }
    if (mode === "disks") {
      syncSelectedDriveForNode(id);
    }
    render();
    requestAnimationFrame(() => {
      const selector =
        mode === "disks"
          ? `[data-disk-node-card="${CSS.escape(id)}"]`
          : `[data-entity-card="${CSS.escape(id)}"]`;
      const target = rootEl?.querySelector(selector);
      if (target) target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    });
  }

  function renderSummaryStrip() {
    const strip = el("div", "infra-kpi-strip");
    const rackCount = (cfg.racks || []).length;
    const nodeCount = (cfg.nodes || []).length;
    const swCount = (cfg.switches || []).length;
    const fiberCount = countVerifiedFibers();
    const labels = cfg.labels || {};

    const addPill = (label, value, dotTone = "", targetMode = "", onClickCustom = null) => {
      const clickable = Boolean(targetMode || onClickCustom);
      const pill = el(clickable ? "button" : "span", `infra-stat-pill ${clickable ? "is-clickable" : ""}`.trim());
      if (clickable) {
        pill.type = "button";
        pill.addEventListener("click", () => {
          if (onClickCustom) {
            onClickCustom();
          } else {
            mode = targetMode;
            render();
          }
        });
      }
      if (dotTone) {
        pill.appendChild(el("span", `dot ${dotTone}`));
      }
      pill.appendChild(el("span", "infra-stat-lbl", label));
      pill.appendChild(el("strong", "infra-stat-val", value));
      strip.appendChild(pill);
    };

    addPill(labels.statRacks || "物理机柜", `${rackCount} 列 · 42U`, "", "racks");
    addPill(labels.statDevices || "纳管硬件", `${nodeCount} 服务器 + ${swCount} 交换机`);
    addPill(labels.statFibers || "核准光纤", `${fiberCount} 根精确对口`, "up", "wiring");

    const totals = telemetry?.totals;
    if (totals && totals.nodes_monitored) {
      const allUp = totals.nodes_online === totals.nodes_monitored;
      addPill(
        labels.statOnline || "在线遥测",
        `${totals.nodes_online} / ${totals.nodes_monitored}`,
        allUp ? "up" : "warn",
      );
      if (typeof totals.power_watts === "number" && totals.power_watts > 0) {
        const psuOk = !(totals.psu_fault_nodes > 0);
        addPill(
          labels.statPower || "实时总功耗",
          formatWattsShort(totals.power_watts),
          psuOk ? "up" : "warn",
          "",
          () => {
            mode = "racks";
            rackScale = "proportional";
            rackPerspective = "rear";
            render();
          },
        );
      }
      if (typeof totals.avg_inlet_temp_c === "number") {
        const maxT = totals.max_inlet_temp_c;
        const tTone = maxT >= 32 ? "down" : maxT >= 28 ? "warn" : "up";
        const tStr =
          typeof maxT === "number"
            ? `${totals.avg_inlet_temp_c.toFixed(1)}°C (峰值 ${Math.round(maxT)}°C)`
            : `${totals.avg_inlet_temp_c.toFixed(1)}°C`;
        addPill(labels.statThermal || "进风温场", tStr, tTone, "", () => {
          mode = "racks";
          rackScale = "proportional";
          rackOverlay = rackOverlay === "thermal" ? "hardware" : "thermal";
          render();
        });
      }
      addPill(
        labels.statBonds || "聚合链路",
        totals.bonds_degraded > 0 ? `${totals.bonds_degraded} 条降级` : "全部满速",
        totals.bonds_degraded > 0 ? "warn" : "up",
        "wiring",
      );
      if (typeof totals.rx_bps === "number" || typeof totals.tx_bps === "number") {
        const sumBps = (totals.rx_bps || 0) + (totals.tx_bps || 0);
        addPill(labels.statTraffic || "实时总吞吐", formatMetric(sumBps, "bps"));
      }
    }
    if (opticalFleetIdx.available) {
      const os = opticalFleetIdx.summary || {};
      const actNow = Number(os.actionNowCount) || 0;
      const cleanC = Number(os.cleanOrReplaceCount) || 0;
      const unackedOpt = Number(os.unacknowledgedActionCount) || 0;
      const optTone = unackedOpt > 0 && actNow > 0 ? "down" : actNow + cleanC > 0 ? "warn" : "up";
      const optVal =
        actNow + cleanC > 0
          ? `${os.linksTotal || 0} 链路 · ${actNow + cleanC} 待维护`
          : `${os.linksTotal || 0} 链路收光正常`;
      addPill(labels.statOptics || "光模块 DOM", optVal, optTone, "wiring");
    }
    if (diskFleetIdx.available) {
      const ds = diskFleetIdx.summary || {};
      const nowC = Number(ds.replaceNowCount) || 0;
      const prevC = Number(ds.replacePreventiveCount) || 0;
      const dotTone = nowC > 0 ? "down" : prevC > 0 ? "warn" : "up";
      const statusPart =
        nowC > 0 || prevC > 0
          ? `${ds.drivesTotal || 0} 块 · ${nowC} 立即换 / ${prevC} 预防换`
          : `${ds.drivesTotal || 0} 块全部健康`;
      addPill(labels.statDisks || "纳管物理盘", statusPart, dotTone, "disks");
    }
    return strip;
  }

  function renderToolbar() {
    const labels = cfg.labels || {};
    const bar = el("div", "infra-toolbar");

    const left = el("div", "infra-toolbar__left");
    const modeGroup = el("div", "infra-seg-group");
    modeGroup.setAttribute("role", "tablist");

    const rackColsCount = (cfg.racks || []).length || 6;
    const btnRacks = el(
      "button",
      `infra-seg-btn ${mode === "racks" ? "is-active" : ""}`,
      labels.modeRacks || `机房物理空间 (${rackColsCount} 机柜 U 位)`,
    );
    btnRacks.type = "button";
    btnRacks.addEventListener("click", () => {
      if (mode !== "racks") {
        mode = "racks";
        render();
      }
    });

    const btnWiring = el(
      "button",
      `infra-seg-btn ${mode === "wiring" ? "is-active" : ""}`,
      labels.modeWiring || "交换机接线与带宽拓扑",
    );
    btnWiring.type = "button";
    btnWiring.addEventListener("click", () => {
      if (mode !== "wiring") {
        mode = "wiring";
        render();
      }
    });

    const urgentTotal =
      (Number(diskFleetIdx.summary?.replaceNowCount) || 0) +
      (Number(diskFleetIdx.summary?.replacePreventiveCount) || 0);
    const disksTabLabel =
      (labels.modeDisks || "硬盘健康与换盘台账") +
      (diskFleetIdx.available && urgentTotal > 0 ? ` (${urgentTotal})` : "");
    const btnDisks = el(
      "button",
      `infra-seg-btn ${mode === "disks" ? "is-active" : ""}`,
      disksTabLabel,
    );
    btnDisks.type = "button";
    btnDisks.addEventListener("click", () => {
      if (mode !== "disks") {
        mode = "disks";
        render();
      }
    });

    modeGroup.append(btnRacks, btnWiring, btnDisks);
    left.appendChild(modeGroup);

    if (mode === "racks") {
      const scaleGroup = el("div", "infra-sub-pills");
      const btnProp = el(
        "button",
        `infra-pill-btn ${rackScale === "proportional" ? "is-active" : ""}`,
        labels.scale42u || "42U 等比立面",
      );
      btnProp.type = "button";
      btnProp.addEventListener("click", () => {
        rackScale = "proportional";
        render();
      });

      const btnComp = el(
        "button",
        `infra-pill-btn ${rackScale === "compact" ? "is-active" : ""}`,
        labels.scaleCompact || "紧凑装机卡片",
      );
      btnComp.type = "button";
      btnComp.addEventListener("click", () => {
        rackScale = "compact";
        render();
      });
      scaleGroup.append(btnProp, btnComp);
      left.appendChild(scaleGroup);

      if (rackScale === "proportional") {
        const faceGroup = el("div", "infra-sub-seg");
        for (const [pId, pLbl] of [
          ["front", labels.faceFront || "正面立面"],
          ["rear", labels.faceRear || "背面尾线"],
        ]) {
          const b = el("button", `infra-sub-seg__btn ${rackPerspective === pId ? "is-active" : ""}`, pLbl);
          b.type = "button";
          b.addEventListener("click", () => {
            if (rackPerspective !== pId) {
              rackPerspective = pId;
              render();
            }
          });
          faceGroup.appendChild(b);
        }
        left.appendChild(faceGroup);

        const lensGroup = el("div", "infra-sub-seg");
        for (const [oId, oLbl] of [
          ["hardware", labels.lensHardware || "硬件拟真"],
          ["thermal", labels.lensThermal || "热力温场"],
          ["cables", labels.lensCables || "跨柜飞线"],
        ]) {
          const b = el("button", `infra-sub-seg__btn ${rackOverlay === oId ? "is-active" : ""}`, oLbl);
          b.type = "button";
          b.addEventListener("click", () => {
            if (rackOverlay !== oId) {
              rackOverlay = oId;
              render();
            }
          });
          lensGroup.appendChild(b);
        }
        left.appendChild(lensGroup);
      }
    } else if (mode === "wiring") {
      const planes =
        Array.isArray(cfg.planes) && cfg.planes.length > 0
          ? cfg.planes
          : [
              { id: "all", label: "全部链路" },
              { id: "biz207", label: "业务与存储前端网" },
              { id: "stor12", label: "存储后端巨帧网" },
              { id: "oob208", label: "带外 BMC 管理网" },
            ];
      const planeGroup = el("div", "infra-sub-pills");
      for (const pl of planes) {
        const b = el(
          "button",
          `infra-pill-btn ${activePlane === pl.id ? "is-active" : ""}`,
          pl.label,
        );
        b.type = "button";
        b.addEventListener("click", () => {
          activePlane = pl.id;
          activeGroupFilter = "";
          render();
        });
        planeGroup.appendChild(b);
      }
      left.appendChild(planeGroup);
    }

    const right = el("div", "infra-toolbar__right");
    const searchWrap = el("div", "infra-search-wrap");
    const input = document.createElement("input");
    input.type = "search";
    input.className = "infra-search-input";
    input.placeholder =
      mode === "disks"
        ? labels.diskSearchPlaceholder || "搜索主机 / 槽位 / 型号 / 序列号 SN / 备件号..."
        : labels.searchPlaceholder || "搜索节点 / IP / 端口 / 扩展柜型号 / 光模块 SN...";
    input.value = searchQuery;
    input.addEventListener("input", (e) => {
      const caret = e.target.selectionStart;
      searchQuery = e.target.value;
      render();
      const nextInput = rootEl.querySelector(".infra-search-input");
      if (nextInput) {
        nextInput.focus();
        try {
          nextInput.setSelectionRange(caret, caret);
        } catch (_e) {}
      }
    });
    searchWrap.appendChild(input);
    if (searchQuery) {
      const clearBtn = el("button", "infra-search-clear", "×");
      clearBtn.type = "button";
      clearBtn.title = "清除筛选";
      clearBtn.addEventListener("click", () => {
        searchQuery = "";
        render();
      });
      searchWrap.appendChild(clearBtn);
    }
    right.appendChild(searchWrap);

    bar.append(left, right);
    return bar;
  }

  function collectRackUnits(rackId) {
    const units = [];
    for (const sw of cfg.switches || []) {
      if (sw.rackId === rackId && Number(sw.uStart) > 0) {
        units.push({ kind: "switch", item: sw, uStart: sw.uStart, uEnd: sw.uEnd || sw.uStart });
      }
    }
    for (const nd of cfg.nodes || []) {
      if (nd.rackId === rackId && Number(nd.uStart) > 0) {
        units.push({ kind: "node", item: nd, uStart: nd.uStart, uEnd: nd.uEnd || nd.uStart });
      }
    }
    units.sort((a, b) => b.uEnd - a.uEnd || (a.item.slotSide === "right" ? 1 : -1));
    return units;
  }

  function refreshPatchArcs() {
    if (mode !== "racks" || rackScale !== "proportional" || rackOverlay !== "cables") return;
    const grid = rootEl?.querySelector(".infra-racks-grid");
    if (!grid) return;
    renderCrossRackPatchOverlay({
      gridEl: grid,
      cfg,
      focusId: hoveredEntityId || selectedId,
      entityMap,
    });
  }

  function renderRacksStage() {
    const wrap = el("div", "infra-racks-wrap");
    const scrollWrap = el("div", "infra-racks-scroll");
    const grid = el(
      "div",
      [
        "infra-racks-grid",
        `is-${rackScale}`,
        `is-face-${rackPerspective}`,
        `is-lens-${rackOverlay}`,
      ].join(" "),
    );
    grid.style.setProperty("--rack-cols", String(Math.max(1, (cfg.racks || []).length)));

    for (const rack of cfg.racks || []) {
      const totalU = rack.totalU || 42;
      const units = collectRackUnits(rack.id);
      const zones = rack.zones || [];
      const cab = computeCabinetTelemetry(rack, units, zones, telemetry);

      let rackGbps = 0;
      const roleCounts = { switch: 0, storage: 0, gpu: 0, cpu: 0, control: 0 };

      for (const u of units) {
        const rRole = resolveRackUnitClassRole(u.item, u.kind);
        roleCounts[rRole] = (roleCounts[rRole] || 0) + 1;
        if (u.kind === "node") {
          for (const lk of u.item.links || []) {
            if (lk.plane !== "oob208") rackGbps += Number(lk.bandwidthGbps) || 0;
          }
        }
      }

      const col = el("article", "rack-card");
      const head = el("header", "rack-card__head");
      const titleRow = el("div", "rack-card__title-row");
      titleRow.appendChild(el("h3", "rack-card__name", rack.name || rack.id));
      const metaBadges = el("div", "rack-card__badges");
      if (rackGbps > 0) {
        metaBadges.appendChild(el("span", "badge badge-accent", `${rackGbps}G`));
      }
      metaBadges.appendChild(
        el("span", "badge badge-neutral", `${cab.occupiedPhysicalU}/${totalU}U`),
      );
      titleRow.appendChild(metaBadges);
      head.appendChild(titleRow);

      if (rack.role) {
        head.appendChild(el("div", "rack-card__role", rack.role));
      }

      // Cabinet Telemetry Crown (Power kW · Inlet/ΔT °C · Max Contiguous Free U)
      const crown = el("div", "rack-crown-strip");
      const pwrCell = el("span", "rack-crown-cell");
      const pwrDot = cab.powerWatts ? (cab.pduDegraded ? "warn" : "up") : "";
      if (pwrDot) pwrCell.appendChild(el("span", `dot ${pwrDot}`));
      pwrCell.appendChild(
        el("span", "rack-crown-val", cab.powerWatts ? formatWattsShort(cab.powerWatts) : "— W"),
      );
      pwrCell.title = cab.powerWatts
        ? `机柜实时总功耗 ${formatWattsShort(cab.powerWatts)} (A/B 双路 PDU 负载 ${cab.pduLoadPct}%)`
        : "机柜暂无纳管节点上报功率";
      crown.appendChild(pwrCell);

      const thermVis = resolveThermalVisual(cab.avgInletC);
      const tempCell = el("span", `rack-crown-cell ${thermVis.cssClass}`);
      tempCell.appendChild(
        el(
          "span",
          "rack-crown-val",
          cab.avgInletC !== null
            ? `${Math.round(cab.avgInletC)}°C${cab.avgDeltaC !== null ? `·Δ${Math.round(cab.avgDeltaC)}°` : ""}`
            : "—°C",
        ),
      );
      tempCell.title =
        cab.avgInletC !== null
          ? `机柜平均进风 ${cab.avgInletC}°C · 最高进风 ${cab.maxInletC}°C${cab.avgDeltaC !== null ? ` · 平均温升 Δ${cab.avgDeltaC}°C` : ""}`
          : "机柜暂无进风温度传感器数据";
      crown.appendChild(tempCell);

      const freeCell = el("span", "rack-crown-cell is-free-u");
      freeCell.appendChild(el("span", "rack-crown-val", `连空 ${cab.maxFreeSpan}U`));
      freeCell.title = `最大连续可用空位：${cab.maxFreeRangeLabel}（全柜共余 ${cab.totalFreeU}U）`;
      crown.appendChild(freeCell);
      head.appendChild(crown);

      // Precision U-Space Utilization Rail + Hardware Mix Summary
      const meterWrap = el("div", "rack-card__meter-row");
      const uBar = el("div", "cap-bar rack-u-bar");
      const uFill = el("div", `cap-fill ${cab.usedPct >= 85 ? "is-warn" : ""}`.trim());
      uFill.style.width = `${cab.usedPct}%`;
      uBar.appendChild(uFill);
      meterWrap.appendChild(uBar);

      const mixParts = [];
      if (roleCounts.switch) mixParts.push(`SW×${roleCounts.switch}`);
      if (roleCounts.storage) mixParts.push(`STOR×${roleCounts.storage}`);
      if (roleCounts.gpu) mixParts.push(`GPU×${roleCounts.gpu}`);
      if (roleCounts.cpu) mixParts.push(`CPU×${roleCounts.cpu}`);
      if (roleCounts.control) mixParts.push(`CTRL×${roleCounts.control}`);
      if (mixParts.length > 0) {
        meterWrap.appendChild(el("div", "rack-card__mix", mixParts.join(" · ")));
      }
      head.appendChild(meterWrap);
      col.appendChild(head);

      if (rackScale === "proportional") {
        const frame = el("div", "rack-elevation");
        frame.style.setProperty("--rack-u-count", String(totalU));

        for (let u = totalU; u >= 1; u -= 1) {
          const rowIdx = totalU - u + 1;
          const tick = el("div", `rack-u-tick ${u % 5 === 0 || u === 1 || u === totalU ? "is-major" : ""}`);
          tick.style.gridRow = `${rowIdx} / span 1`;
          tick.style.gridColumn = "1 / 2";
          tick.textContent = String(u).padStart(2, "0");
          frame.appendChild(tick);
        }

        // Right-edge Zero-U Dual-Feed A/B PDU Load Rail
        const pduRail = el("div", `rack-pdu-rail ${cab.pduDegraded ? "is-degraded" : ""}`.trim());
        pduRail.style.gridRow = `1 / span ${totalU}`;
        pduRail.style.gridColumn = "4 / 5";
        pduRail.title = cab.powerWatts
          ? `Zero-U 双路 A/B PDU 供电轨 · 当前负载 ${formatWattsShort(cab.powerWatts)} (${cab.pduLoadPct}%)`
          : "Zero-U 双路 A/B PDU 供电轨";
        for (const feedName of ["A", "B"]) {
          const feedTrack = el("span", `pdu-feed-track is-feed-${feedName.toLowerCase()}`);
          const feedFill = el("span", "pdu-feed-fill");
          feedFill.style.height = `${Math.max(cab.powerWatts ? 10 : 0, cab.pduLoadPct)}%`;
          feedTrack.appendChild(feedFill);
          pduRail.appendChild(feedTrack);
        }
        frame.appendChild(pduRail);

        for (const z of zones) {
          const zStartRow = totalU - z.uEnd + 1;
          const zSpan = z.uEnd - z.uStart + 1;
          const zEl = el("div", "rack-zone-isolated");
          zEl.style.gridRow = `${zStartRow} / span ${zSpan}`;
          zEl.style.gridColumn = "2 / 4";
          zEl.appendChild(el("div", "rack-zone-title", `${z.uStart}–${z.uEnd}U · ${z.label}`));
          if (z.note) zEl.appendChild(el("div", "rack-zone-sub", z.note));
          frame.appendChild(zEl);
        }

        for (const u of units) {
          const { kind, item, uStart, uEnd } = u;
          const span = Math.max(1, uEnd - uStart + 1);
          const rowStart = Math.max(1, totalU - uEnd + 1);
          const isHalf = item.slotSide === "left" || item.slotSide === "right";
          const isMatch = matchesSearch(item);
          const hasFilter = Boolean(searchQuery.trim());
          const health = getEntityHealth(item.id);
          const isSelected = selectedId === item.id;
          const uRole = resolveRackUnitClassRole(item, kind);
          const nodeTelem = telemetry?.nodes?.[item.id] || null;
          const diskNode = diskFleetIdx.nodeMap.get(item.id) || null;
          const computeNode = computeNodesMap.get(item.id) || null;

          const slot = el(
            "button",
            [
              "rack-unit",
              "is-dcim-bezel",
              `is-${kind}`,
              `role-${uRole}`,
              `is-span-${Math.min(span, 14)}`,
              isHalf ? "is-half" : "",
              item.provisionalU ? "is-provisional" : "",
              `state-${health.state}`,
              isSelected ? "is-selected" : "",
              hasFilter && !isMatch ? "is-dimmed" : "",
              hasFilter && isMatch ? "is-highlighted" : "",
            ]
              .filter(Boolean)
              .join(" "),
          );
          slot.type = "button";
          slot.dataset.entityCard = item.id;
          slot.style.gridRow = `${rowStart} / span ${span}`;
          if (item.slotSide === "left") {
            slot.style.gridColumn = "2 / 3";
          } else if (item.slotSide === "right") {
            slot.style.gridColumn = "3 / 4";
          } else {
            slot.style.gridColumn = "2 / 4";
          }

          const roleChipTxt = RACK_ROLE_TAG[uRole] || "HOST";
          populateProportionalRackUnit({
            slot,
            item,
            kind,
            uStart,
            uEnd,
            uRole,
            roleChipTxt,
            health,
            nodeTelem,
            diskNode,
            opticalFleetIdx,
            computeNode,
            perspective: rackPerspective,
            overlayMode: rackOverlay,
            formatBandwidth: formatTotalBandwidth,
            formatRate: (bps) => formatMetric(bps, "bps"),
            shortIp,
            compactPortHint: compactRackPortHint,
            compactSwitchTag,
          });

          const pwrInfo = formatWattsShort(nodeTelem?.power_watts);
          const tempInfo =
            typeof nodeTelem?.inlet_temp_c === "number"
              ? `进风 ${nodeTelem.inlet_temp_c}°C${typeof nodeTelem.exhaust_temp_c === "number" ? ` → 出风 ${nodeTelem.exhaust_temp_c}°C` : ""}`
              : "";
          const alertSuffix = health.badge ? ` · ${health.badge}` : "";
          slot.title = [
            `[${roleChipTxt}] ${item.name || item.id}`,
            item.uLabel || `${uStart}–${uEnd}U (${span}U)`,
            item.model || "",
            item.ip || "",
            pwrInfo,
            tempInfo,
          ]
            .filter(Boolean)
            .join(" · ") + alertSuffix;

          slot.addEventListener("mouseenter", () => {
            if (rackOverlay === "cables" && hoveredEntityId !== item.id) {
              hoveredEntityId = item.id;
              refreshPatchArcs();
            }
          });
          slot.addEventListener("mouseleave", () => {
            if (rackOverlay === "cables" && hoveredEntityId) {
              hoveredEntityId = "";
              refreshPatchArcs();
            }
          });
          slot.addEventListener("click", () => selectEntity(item.id));
          frame.appendChild(slot);
        }

        col.appendChild(frame);
      } else {
        const list = el("div", "rack-compact-list");
        for (const u of units) {
          const { kind, item, uStart, uEnd } = u;
          const isMatch = matchesSearch(item);
          if (searchQuery.trim() && !isMatch) continue;
          const health = getEntityHealth(item.id);
          const uRole = resolveRackUnitClassRole(item, kind);
          const nodeTelem = telemetry?.nodes?.[item.id] || null;
          const card = el(
            "button",
            [
              "rack-compact-item",
              `is-${kind}`,
              `role-${uRole}`,
              `state-${health.state}`,
              selectedId === item.id ? "is-selected" : "",
              item.provisionalU ? "is-provisional" : "",
            ]
              .filter(Boolean)
              .join(" "),
          );
          card.type = "button";
          card.dataset.entityCard = item.id;

          const r1 = el("div", "rack-compact-row");
          const baseU = uStart === uEnd ? `${uStart}U` : `${uStart}–${uEnd}U`;
          const sideSuffix = item.slotSide === "left" ? "·左" : item.slotSide === "right" ? "·右" : "";
          const uText = `${baseU}${item.provisionalU ? "*" : ""}${sideSuffix}`;
          r1.appendChild(el("span", "rack-compact-u", uText));
          r1.appendChild(el("strong", "rack-compact-name", item.name || item.id));
          const pwrTxt = formatWattsShort(nodeTelem?.power_watts);
          if (pwrTxt) r1.appendChild(el("span", "dcim-telem-chip is-power", pwrTxt));
          r1.appendChild(el("span", `rack-role-tag is-${uRole}`, RACK_ROLE_TAG[uRole] || "HOST"));
          const bw = kind === "node" ? formatTotalBandwidth(item.links) : compactSwitchTag(item) || "交换机";
          if (bw) r1.appendChild(el("span", "rack-tag-bw", bw));
          card.appendChild(r1);

          const r2 = el("div", "rack-compact-sub");
          const wireSum =
            kind === "node" && item.links?.length
              ? item.links.map((lk) => `${lk.ifName} → ${lk.switchPortsSummary || lk.switchId}`).join(" · ")
              : item.capacityLabel || item.role || "";
          const ipLead = item.ip ? `${item.ip} · ` : "";
          r2.appendChild(el("span", "rack-compact-wire", `${ipLead}${wireSum}`));
          if (health.shortBadge) {
            r2.appendChild(el("span", `rack-mini-badge tone-${health.badgeTone}`, health.shortBadge));
          }
          card.appendChild(r2);

          card.addEventListener("click", () => selectEntity(item.id));
          list.appendChild(card);
        }
        for (const z of zones) {
          const zCard = el("div", "rack-zone-isolated is-compact");
          zCard.appendChild(el("div", "rack-zone-title", `${z.uStart}–${z.uEnd}U · ${z.label}`));
          if (z.note) zCard.appendChild(el("div", "rack-zone-sub", z.note));
          list.appendChild(zCard);
        }
        col.appendChild(list);
      }

      grid.appendChild(col);
    }

    scrollWrap.appendChild(grid);
    wrap.appendChild(scrollWrap);

    // Dual-Axis Swiss Hardware Rack Legend Strip
    const legendBar = el("div", "disk-visual-legend rack-visual-legend");
    const stateLeg = el("div", "disk-visual-legend__group");
    stateLeg.appendChild(el("span", "disk-visual-legend__k", "组件遥测灯态："));
    for (const [cls, txt] of [
      ["dot up", "在线 / 盘位健康 / 卡在算"],
      ["legend-swatch is-cyan-led", "25/100G 干道 · 推理/预留槽位"],
      ["dot warn", "已知维保 / 空占待协调 / 待接光纤"],
      ["dot down", "节点离线 / 立即换盘 / 收光告警"],
      ["legend-swatch is-blank-bay", "斜纹封槽：背板 PHY 物理屏蔽免检"],
      ["legend-swatch is-prov", "虚线框(*)：待现场核贴物理 U 签"],
    ]) {
      const li = el("span", "disk-legend-item");
      li.appendChild(el("span", cls));
      li.appendChild(el("span", "", txt));
      stateLeg.appendChild(li);
    }
    legendBar.appendChild(stateLeg);

    const roleLeg = el("div", "disk-visual-legend__group");
    roleLeg.appendChild(el("span", "disk-visual-legend__k", "机箱物理形态："));
    for (const [rKey, tag, desc] of [
      ["switch", "SW", "1U 48口交换机"],
      ["storage", "STOR", "2U 24盘 / 4U 60盘高密仓"],
      ["gpu", "GPU", "4U 8卡 / 14U 三框 PPU 总成"],
      ["cpu", "CPU / BLD", "2U 机架 / 双子星半宽刀片"],
      ["control", "CTRL", "2U 控制 HA 与门户网关"],
    ]) {
      const li = el("span", "disk-legend-item");
      li.appendChild(el("span", `rack-role-tag is-${rKey}`, tag));
      li.appendChild(el("span", "", desc));
      roleLeg.appendChild(li);
    }
    legendBar.appendChild(roleLeg);
    wrap.appendChild(legendBar);
    return wrap;
  }

  function renderPowerThermalEnclosureSection(item, nodeTelem) {
    const hasEnclosures = Array.isArray(item.enclosures) && item.enclosures.length > 0;
    const hasPowerOrTemp =
      typeof nodeTelem?.power_watts === "number" ||
      typeof nodeTelem?.inlet_temp_c === "number" ||
      typeof nodeTelem?.psu_present === "number" ||
      Boolean(item.psuSpec);
    if (!hasEnclosures && !hasPowerOrTemp) return null;

    const sec = el("div", "insp-section");
    sec.appendChild(
      el(
        "div",
        "insp-sec-label",
        hasEnclosures ? "多框耦合硬件结构、带外功耗与热力学" : "带外功耗、进出风热力学与电源冗余",
      ),
    );

    if (hasPowerOrTemp) {
      const kv = el("div", "insp-kv-list insp-telem-box");
      if (typeof nodeTelem?.power_watts === "number") {
        const r = el("div", "insp-kv-row");
        r.appendChild(el("span", "insp-kv-k", "实时整机功耗"));
        r.appendChild(
          el("span", "insp-kv-v", `${formatWattsShort(nodeTelem.power_watts)} (${Math.round(nodeTelem.power_watts)} W)`),
        );
        kv.appendChild(r);
      }
      if (typeof nodeTelem?.inlet_temp_c === "number" || typeof nodeTelem?.exhaust_temp_c === "number") {
        const r = el("div", "insp-kv-row");
        r.appendChild(el("span", "insp-kv-k", "进风 / 出风温度"));
        const inStr = typeof nodeTelem?.inlet_temp_c === "number" ? `${nodeTelem.inlet_temp_c}°C` : "—";
        const exStr = typeof nodeTelem?.exhaust_temp_c === "number" ? `${nodeTelem.exhaust_temp_c}°C` : "";
        const dStr =
          typeof nodeTelem?.inlet_temp_c === "number" &&
          typeof nodeTelem?.exhaust_temp_c === "number" &&
          nodeTelem.exhaust_temp_c >= nodeTelem.inlet_temp_c
            ? ` (ΔT ${(nodeTelem.exhaust_temp_c - nodeTelem.inlet_temp_c).toFixed(1)}°C)`
            : "";
        r.appendChild(el("span", "insp-kv-v", `${inStr}${exStr ? ` ⟶ ${exStr}` : ""}${dStr}`));
        kv.appendChild(r);
      }
      if (item.psuSpec || typeof nodeTelem?.psu_present === "number") {
        const r = el("div", "insp-kv-row");
        r.appendChild(el("span", "insp-kv-k", "电源冗余状态"));
        const livePsu =
          typeof nodeTelem?.psu_present === "number" && nodeTelem.psu_present > 0
            ? `${nodeTelem.psu_healthy ?? nodeTelem.psu_present}/${nodeTelem.psu_present} 模块正常`
            : "";
        r.appendChild(
          el("span", "insp-kv-v", [item.psuSpec || "", livePsu].filter(Boolean).join(" · ") || "在线"),
        );
        kv.appendChild(r);
      }
      sec.appendChild(kv);
    }

    if (hasEnclosures) {
      const computeNode = computeNodesMap.get(item.id) || null;
      const gpus = Array.isArray(computeNode?.gpus) ? computeNode.gpus : [];
      const sortedEncs = [...item.enclosures].sort((a, b) => (b.uEnd || 0) - (a.uEnd || 0));
      for (const enc of sortedEncs) {
        const eSpan = Math.max(1, (Number(enc.uEnd) || 1) - (Number(enc.uStart) || 1) + 1);
        const encTelem = (enc.oobIp && nodeTelem?.enclosures?.[enc.oobIp]) || null;
        const bmcUp =
          encTelem && typeof encTelem.reachable === "boolean"
            ? encTelem.reachable
            : nodeTelem?.bmc_reachable;
        const bmcHealth =
          encTelem && typeof encTelem.health === "number" ? encTelem.health : nodeTelem?.bmc_health;

        const eCard = el("div", "insp-link-card insp-enclosure-card");
        const eHead = el("div", "insp-link-head");
        eHead.appendChild(
          el("strong", "", `${enc.uStart}–${enc.uEnd}U (${eSpan}U) · ${enc.label || enc.id}`),
        );
        eHead.appendChild(
          el(
            "span",
            `badge ${bmcHealth >= 2 || bmcUp === false ? "badge-warn" : "badge-ok"}`,
            bmcUp === false ? "BMC 离线" : bmcHealth >= 2 ? "Redfish 告警" : `BMC ${shortIp(enc.oobIp)} 正常`,
          ),
        );
        eCard.appendChild(eHead);

        const metaParts = [
          enc.model ? `型号 ${enc.model}` : "",
          enc.serial ? `SN ${enc.serial}` : "",
          enc.psuSpec ? `供电 ${enc.psuSpec}` : "",
          enc.oobIp ? `带外 ${enc.oobIp}` : "",
        ].filter(Boolean);
        eCard.appendChild(el("div", "insp-link-meta", metaParts.join(" · ")));

        const liveParts = [];
        if (typeof encTelem?.inlet_temp_c === "number") {
          liveParts.push(`进风 ${encTelem.inlet_temp_c}°C`);
        }
        if (typeof encTelem?.power_watts === "number" && encTelem.power_watts > 0) {
          liveParts.push(`框体功耗 ${formatWattsShort(encTelem.power_watts)}`);
        }
        if (typeof encTelem?.psu_present === "number" && encTelem.psu_present > 0) {
          liveParts.push(`PSU ${encTelem.psu_healthy ?? encTelem.psu_present}/${encTelem.psu_present}`);
        }
        if (Array.isArray(enc.gpuRange) && gpus.length > 0) {
          const [gs, ge] = enc.gpuRange;
          const subGpus = gpus.filter((g, idx) => {
            const gi = typeof g.index === "number" ? g.index : idx;
            return gi >= gs && gi <= ge;
          });
          const busy = subGpus.filter((g) => g.state && g.state !== "free").length;
          liveParts.push(`加速卡 #${gs}–#${ge}：在用 ${busy}/${subGpus.length} 张`);
        }
        if (liveParts.length > 0) {
          eCard.appendChild(el("div", "insp-link-live", liveParts.join(" · ")));
        }
        sec.appendChild(eCard);
      }
    }

    return sec;
  }

  function renderInspector() {
    const aside = el("aside", "infra-inspector");
    const entry = entityMap.get(selectedId);
    if (!entry) {
      aside.appendChild(el("div", "alert-empty", "点击任意机柜设备或交换机端口查看物理位置与网线详情"));
      return aside;
    }

    const { kind, item } = entry;
    const health = getEntityHealth(item.id);
    const nodeTelem = telemetry?.nodes?.[item.id];

    const head = el("div", "insp-head");
    const topBadges = el("div", "insp-badges");
    const stateLabel =
      kind === "switch"
        ? "核心网络交换设备"
        : health.state === "critical"
          ? "严重告警 / 离线"
          : health.state === "warn"
            ? "链路或节点告警"
            : health.state === "acked"
              ? "在线 (含已知维保)"
              : health.state === "ok"
                ? "在线运行正常"
                : "已登记资产";
    const stateBadgeCls =
      health.state === "critical"
        ? "badge-bad"
        : health.state === "warn" || health.state === "acked"
          ? "badge-warn"
          : health.state === "ok"
            ? "badge-ok"
            : "badge-neutral";
    topBadges.appendChild(el("span", `badge ${stateBadgeCls}`, stateLabel));

    if (kind === "node") {
      const domId = classifyNodeDomain(item);
      topBadges.appendChild(el("span", "disk-tier-chip", DOMAIN_META[domId]?.title || "计算主机"));
    } else {
      const swIdx = (cfg.switches || []).indexOf(item);
      const swRole = classifySwitchChassisRole(item, Math.max(0, swIdx));
      topBadges.appendChild(el("span", "disk-tier-chip", SWITCH_ROLE_META[swRole]?.chip || "SWITCH"));
    }

    if (health.badge) {
      topBadges.appendChild(el("span", `badge badge-${health.badgeTone || "accent"}`, health.badge));
    }
    head.appendChild(topBadges);
    head.appendChild(el("h3", "insp-title", item.name || item.id));
    head.appendChild(el("div", "insp-sub", [item.role, item.model, item.spec].filter(Boolean).join(" · ")));
    aside.appendChild(head);

    // Cross-mode Jump Button + Rack Physical Location Box
    const locCard = el("div", "insp-section");
    locCard.appendChild(el("div", "insp-sec-label", "机房物理空间定位"));
    const uStr = item.uLabel || (item.uStart === item.uEnd ? `${item.uStart}U` : `${item.uStart}–${item.uEnd}U`);
    const uSpan = Math.max(1, (item.uEnd || item.uStart || 1) - (item.uStart || 1) + 1);
    const encCount = Array.isArray(item.enclosures) ? item.enclosures.length : 0;
    const sideStr =
      item.slotSide === "left"
        ? " · 左半宽刀片"
        : item.slotSide === "right"
          ? " · 右半宽刀片"
          : encCount > 1
            ? ` · ${uSpan}U (${encCount} 框耦合总成)`
            : ` · ${uSpan}U 机箱`;
    locCard.appendChild(
      el("div", "insp-loc-main", `机柜 ${item.rackId} · ${uStr}${sideStr}`),
    );
    if (item.provisionalU) {
      locCard.appendChild(el("div", "insp-note is-warn", "提示：实机已在网运行，物理 U 位标签待进机房现场核贴。"));
    }
    if (Array.isArray(item.disabledBays) && item.disabledBays.length > 0) {
      locCard.appendChild(
        el(
          "div",
          "insp-note",
          `硬件封槽档案：背板槽位 ${item.disabledBays.map((s) => `Slot ${s}`).join(", ")} 已登记物理 PHY 屏蔽封槽（免除缺热备盘告警）。`,
        ),
      );
    }
    const rackColsCount = (cfg.racks || []).length || 6;
    const jumpBtn = el(
      "button",
      "btn btn-sm insp-jump-btn",
      mode === "racks" ? "切换到接线拓扑定位交换机端口 →" : `切换到 ${rackColsCount} 机柜立面定位 U 位 →`,
    );
    jumpBtn.type = "button";
    jumpBtn.addEventListener("click", () => {
      selectEntity(item.id, mode === "racks" ? "wiring" : "racks");
    });
    locCard.appendChild(jumpBtn);
    aside.appendChild(locCard);

    if (kind === "node") {
      const pteSec = renderPowerThermalEnclosureSection(item, nodeTelem);
      if (pteSec) aside.appendChild(pteSec);
    }

    // Active Alerts / Known RMA on this node
    if (health.alerts.length > 0) {
      const aSec = el("div", "insp-section");
      aSec.appendChild(el("div", "insp-sec-label", `关联告警与维保记录 (${health.alerts.length})`));
      for (const al of health.alerts) {
        const aBox = el("div", `insp-alert-box ${al.acknowledged ? "is-acked" : "is-active"}`);
        const cnTitle = resolveAlertDisplayName(al.alertname, alertNames);
        const titleNode = el(
          "div",
          "insp-alert-title",
          `${cnTitle}${al.knownIssue?.badge ? ` · ${al.knownIssue.badge}` : ""}`,
        );
        if (al.alertname && cnTitle !== al.alertname) {
          titleNode.title = al.alertname;
        }
        aBox.appendChild(titleNode);
        aBox.appendChild(el("div", "insp-alert-desc", al.knownIssue?.note || al.summary || al.description || ""));
        aSec.appendChild(aBox);
      }
      aside.appendChild(aSec);
    }

    if (kind === "node") {
      const diskSec = renderNodeDiskSummarySection(diskFleetIdx, item.id, {
        onOpenNodeDisks: (nid) => {
          diskVerdictFilter = "all";
          diskMediaFilter = "all";
          diskCohortFilter = "all";
          searchQuery = nid;
          selectEntity(nid, "disks");
        },
        onSelectDrive: selectDrive,
      });
      if (diskSec) {
        aside.appendChild(diskSec);
      }

      const wSec = el("div", "insp-section");
      wSec.appendChild(el("div", "insp-sec-label", "网线连接、交换机端口与光模块 DOM"));

      for (const lk of item.links || []) {
        const irec = nodeTelem?.interfaces?.[lk.ifName];
        const lCard = el("div", "insp-link-card");
        const lHead = el("div", "insp-link-head");
        lHead.appendChild(el("strong", "", `${lk.ifName} · ${lk.bandwidthGbps} Gbps`));
        lHead.appendChild(
          el(
            "span",
            `badge ${irec?.degraded ? "badge-warn" : lk.mtu >= 9000 ? "badge-ok" : "badge-accent"}`,
            lk.mtu >= 9000 ? `MTU ${lk.mtu} 巨帧` : `MTU ${lk.mtu || 1500}`,
          ),
        );
        lCard.appendChild(lHead);

        const ipLine = [lk.ip, ...(item.vips && lk.plane === "biz207" ? [`虚拟 IP: ${item.vips.join(", ")}`] : [])]
          .filter(Boolean)
          .join(" · ");
        lCard.appendChild(
          el("div", "insp-link-meta", `${lk.planeLabel || lk.plane} · ${lk.mode}${ipLine ? ` · ${ipLine}` : ""}`),
        );

        if (irec && (typeof irec.rx_bps === "number" || typeof irec.tx_bps === "number")) {
          const liveDiv = el("div", "insp-link-live");
          liveDiv.appendChild(el("span", "insp-nowrap", `↓ ${formatMetric(irec.rx_bps || 0, "bps")}`));
          liveDiv.appendChild(el("span", "insp-nowrap", `/ ↑ ${formatMetric(irec.tx_bps || 0, "bps")}`));
          if (irec.total_slaves) {
            liveDiv.appendChild(el("span", "insp-nowrap", `· 成员口 ${irec.active_slaves}/${irec.total_slaves} 在线`));
          }
          lCard.appendChild(liveDiv);
        }

        for (const cb of lk.cables || []) {
          const fRow = el("div", `insp-fiber-row ${cb.status === "unplugged" ? "is-pending" : ""}`);
          const fTop = el("div", "insp-fiber-top");
          fTop.appendChild(el("code", "cable-nic", cb.nic));
          fTop.appendChild(el("span", "cable-arrow", "⟶"));
          const swBtn = el(
            "button",
            "insp-sw-link",
            `${cb.switchLabel || cb.switchId} · ${cb.switchPort}${cb.agg ? ` (${cb.agg})` : ""}`,
          );
          swBtn.type = "button";
          swBtn.addEventListener("click", () => {
            if (entityMap.has(cb.switchId)) selectEntity(cb.switchId, "wiring");
          });
          fTop.appendChild(swBtn);
          fRow.appendChild(fTop);

          const linkOpt = opticalFleetIdx.available
            ? opticalFleetIdx.getLink(item.id, cb.nic, cb.switchId, cb.switchPort)
            : null;
          const domPills = renderCableOpticalPills(linkOpt);
          if (domPills) {
            fRow.appendChild(domPills);
          }

          const optModInfo =
            linkOpt && (linkOpt.vendor || linkOpt.model || linkOpt.serial)
              ? [linkOpt.vendor, linkOpt.model, linkOpt.serial ? `SN:${linkOpt.serial}` : ""].filter(Boolean).join(" ")
              : "";
          const fSub = el(
            "div",
            "insp-fiber-sub",
            [
              `${cb.speedGbps} Gbps`,
              cb.mac ? `MAC ${cb.mac}` : "",
              optModInfo,
              lk.verifiedBy ? `[${lk.verifiedBy}]` : "",
              cb.note || "",
            ]
              .filter(Boolean)
              .join(" · "),
          );
          fRow.appendChild(fSub);

          if (linkOpt?.sop) {
            fRow.appendChild(
              el(
                "div",
                `insp-note ${
                  linkOpt.verdict === "action_now" || linkOpt.verdict === "clean_or_replace" ? "is-warn" : ""
                }`.trim(),
                `现场光路 SOP：${linkOpt.sop}`,
              ),
            );
          }
          lCard.appendChild(fRow);
        }

        wSec.appendChild(lCard);
      }

      if (item.oobIp) {
        const oCard = el("div", "insp-link-card");
        const oHead = el("div", "insp-link-head");
        oHead.appendChild(el("strong", "", "BMC 带外管理口 · 1GbE RJ45"));
        const bmcHealth = nodeTelem?.bmc_health;
        const bmcUp = nodeTelem?.bmc_reachable;
        oHead.appendChild(
          el(
            "span",
            `badge ${bmcHealth >= 2 || bmcUp === false ? "badge-warn" : "badge-ok"}`,
            bmcHealth >= 2 ? "Redfish 硬件告警" : bmcUp === false ? "带外离线" : "Redfish 正常",
          ),
        );
        oCard.appendChild(oHead);
        oCard.appendChild(
          el(
            "div",
            "insp-link-meta",
            `IP ${item.oobIp}${item.oobExtra ? ` (${item.oobExtra})` : ""} ⟶ ${item.oobSwitchId || "sw-oob-1g"} (独立 1GbE RJ45 带外专网)`,
          ),
        );
        wSec.appendChild(oCard);
      }

      aside.appendChild(wSec);
    } else {
      const optSwSec = renderSwitchOpticalInspectorSection(opticalFleetIdx, item, {
        onSelectPeer: (peerId) => {
          if (entityMap.has(peerId)) selectEntity(peerId, "wiring");
        },
      });
      if (optSwSec) {
        aside.appendChild(optSwSec);
      }

      const swSec = el("div", "insp-section");
      swSec.appendChild(el("div", "insp-sec-label", "交换机规格与上联/级联信息"));
      const metaList = el("div", "insp-kv-list");
      const pairs = [
        ["管理地址", item.ip || "IRF 堆叠共享管理面"],
        ["机箱 MAC", item.chassisMac || "—"],
        ["端口容量", item.capacityLabel || "—"],
        ["运维状态", item.statusNote || "运行正常"],
      ];
      for (const [k, v] of pairs) {
        const row = el("div", "insp-kv-row");
        row.appendChild(el("span", "insp-kv-k", k));
        row.appendChild(el("span", "insp-kv-v", v));
        metaList.appendChild(row);
      }
      swSec.appendChild(metaList);

      if (Array.isArray(item.uplinks) && item.uplinks.length > 0) {
        for (const up of item.uplinks) {
          const uCard = el("div", "insp-link-card");
          const uHead = el("div", "insp-link-head");
          uHead.appendChild(el("strong", "", up.ports));
          uHead.appendChild(
            el("span", `badge ${up.bottleneck ? "badge-warn" : "badge-accent"}`, `${up.bandwidthGbps} Gbps`),
          );
          uCard.appendChild(uHead);
          uCard.appendChild(el("div", "insp-link-meta", `对端：${up.peer} · ${up.mode}`));
          if (up.note) uCard.appendChild(el("div", `insp-note ${up.bottleneck ? "is-warn" : ""}`.trim(), up.note));
          swSec.appendChild(uCard);
        }
      }
      aside.appendChild(swSec);
    }

    return aside;
  }

  function render() {
    if (!rootEl || !enabled) return;
    const container = el("div", "container infra-container");
    if (!mapLoaded) {
      const loadingCard = el("section", "compute-card");
      loadingCard.appendChild(
        el("div", "alert-empty", "正在按需加载机房物理立面与光纤接线拓扑…"),
      );
      container.appendChild(loadingCard);
      rootEl.replaceChildren(container);
      return;
    }

    container.appendChild(renderSummaryStrip());
    container.appendChild(renderToolbar());

    if (mode !== "disks" && diskFleetIdx.available) {
      const diskBanner = renderDiskFleetOverviewCard(diskFleetIdx, {
        onOpenDisksMode: (nextFilter = "all") => {
          mode = "disks";
          diskVerdictFilter = nextFilter || "all";
          render();
        },
        onSelectDrive: selectDrive,
      });
      if (diskBanner) container.appendChild(diskBanner);
    }

    const workspace = el("div", `infra-workspace ${mode === "racks" ? "is-racks-mode" : ""}`.trim());
    const stage = el("div", "infra-stage-main");
    if (mode === "racks") {
      stage.appendChild(renderRacksStage());
      workspace.appendChild(stage);
      workspace.appendChild(renderInspector());
    } else if (mode === "wiring") {
      stage.appendChild(
        renderWiringStage(
          cfg,
          {
            activePlane,
            activeGroupFilter,
            linkFilter: wiringLinkFilter,
            showOpticalWorkorders,
            searchQuery,
            selectedId,
            telemetry,
            opticalIdx: opticalFleetIdx,
            entityMap,
            matchesSearch,
            getEntityHealth,
          },
          {
            onSelectEntity: (id) => selectEntity(id),
            onPlaneChange: (nextPlane) => {
              activePlane = nextPlane || "all";
              activeGroupFilter = "";
              render();
            },
            onGroupFilterChange: (nextGrp) => {
              activeGroupFilter = nextGrp || "";
              render();
            },
            onToggleGroupFilter: (grpId, firstNodeId) => {
              activeGroupFilter = activeGroupFilter === grpId ? "" : grpId;
              if (firstNodeId && entityMap.has(firstNodeId)) selectedId = firstNodeId;
              render();
            },
            onLinkFilterChange: (nextLinkFilter) => {
              wiringLinkFilter = nextLinkFilter || "all";
              render();
            },
            onToggleOpticalWorkorders: () => {
              showOpticalWorkorders = !showOpticalWorkorders;
              render();
            },
          },
        ),
      );
      workspace.appendChild(stage);
      workspace.appendChild(renderInspector());
    } else {
      stage.appendChild(
        renderDiskFleetStage(
          diskFleetIdx,
          {
            verdictFilter: diskVerdictFilter,
            mediaFilter: diskMediaFilter,
            cohortFilter: diskCohortFilter,
            sortMode: diskSortMode,
            searchQuery,
            selectedDriveKey,
            selectedNodeId: selectedId,
            infraGroups: cfg.groups || [],
            infraNodes: cfg.nodes || [],
          },
          {
            onVerdictFilterChange: (nextFilter) => {
              diskVerdictFilter = nextFilter;
              render();
            },
            onMediaFilterChange: (nextMedia) => {
              diskMediaFilter = nextMedia;
              render();
            },
            onCohortFilterChange: (nextCohort) => {
              diskCohortFilter = nextCohort;
              render();
            },
            onSortModeChange: (nextSort) => {
              diskSortMode = nextSort;
              render();
            },
            onSelectDrive: selectDrive,
            onSelectNodeRack: (nid) => {
              if (searchQuery === nid) searchQuery = "";
              selectEntity(nid, "racks");
            },
          },
        ),
      );
      workspace.appendChild(stage);
      workspace.appendChild(
        renderDriveInspector(diskFleetIdx, selectedDriveKey, {
          onJumpNodeRack: (nid) => {
            if (searchQuery === nid) searchQuery = "";
            selectEntity(nid, "racks");
          },
          onSelectDrive: selectDrive,
        }),
      );
    }

    container.appendChild(workspace);
    rootEl.replaceChildren(container);
    if (mode === "racks" && rackScale === "proportional" && rackOverlay === "cables") {
      requestAnimationFrame(() => refreshPatchArcs());
    }
    dirtyWhileHidden = false;
    lastTelemSig = computeTelemetrySig(telemetry, alertsPayload, diskFleetPayload, opticalFleetPayload, computePayload);
  }

  function configure(infraCfg = {}, isCapEnabled = true, customAlertNames = {}, infraMeta = null) {
    cfg = infraCfg || {};
    alertNames = customAlertNames && typeof customAlertNames === "object" ? { ...customAlertNames } : {};
    metaEntityIds.clear();
    if (Array.isArray(infraMeta?.entityIds)) {
      for (const id of infraMeta.entityIds) {
        if (id) metaEntityIds.add(String(id));
      }
    }
    mapLoaded = hasFullMapData(cfg);
    enabled = Boolean(isCapEnabled && (mapLoaded || (infraMeta && infraMeta.enabled)));
    pendingFocus = null;
    dirtyWhileHidden = false;
    lastTelemSig = "";
    if (!enabled) {
      if (rootEl) rootEl.textContent = "";
      return;
    }
    if (cfg.defaultMode === "wiring" || cfg.defaultMode === "racks" || cfg.defaultMode === "disks") {
      mode = cfg.defaultMode;
    }
    if (mapLoaded) {
      indexEntities();
      render();
    }
  }

  function hydrateMapData(fullInfraCfg) {
    if (!enabled) return false;
    cfg = fullInfraCfg && typeof fullInfraCfg === "object" ? fullInfraCfg : {};
    mapLoaded = hasFullMapData(cfg);
    if (!mapLoaded) return false;
    if (!pendingFocus && (cfg.defaultMode === "wiring" || cfg.defaultMode === "racks" || cfg.defaultMode === "disks")) {
      mode = cfg.defaultMode;
    }
    indexEntities();
    if (pendingFocus) {
      const pf = pendingFocus;
      pendingFocus = null;
      selectEntity(pf.id, pf.targetMode);
    } else if (rootEl && !rootEl.hidden) {
      render();
    } else {
      dirtyWhileHidden = true;
    }
    return true;
  }

  function updateTelemetry(nextTelemetry, nextAlerts, nextDiskFleet, nextOpticalFleet, nextCompute = null) {
    if (!enabled) return;
    if (nextTelemetry) telemetry = nextTelemetry;
    if (nextAlerts) {
      alertsPayload = nextAlerts;
      rebuildAlertsIndex();
    }
    if (nextDiskFleet) {
      diskFleetPayload = nextDiskFleet;
      diskFleetIdx = indexDiskFleet(diskFleetPayload);
    }
    if (nextOpticalFleet) {
      opticalFleetPayload = nextOpticalFleet;
      opticalFleetIdx = indexOpticalFleet(opticalFleetPayload);
    }
    if (nextCompute) {
      computePayload = nextCompute;
      rebuildComputeIndex(computePayload);
    }
    if (!mapLoaded) return;
    const nextSig = computeTelemetrySig(
      telemetry,
      alertsPayload,
      diskFleetPayload,
      opticalFleetPayload,
      computePayload,
    );
    if (rootEl && rootEl.hidden) {
      if (nextSig !== lastTelemSig) {
        dirtyWhileHidden = true;
      }
      return;
    }
    if (lastTelemSig && nextSig === lastTelemSig) {
      return;
    }
    render();
  }

  function notifyShown() {
    if (!enabled || !rootEl || rootEl.hidden) return;
    if (!mapLoaded) {
      render();
      return;
    }
    const curSig = computeTelemetrySig(
      telemetry,
      alertsPayload,
      diskFleetPayload,
      opticalFleetPayload,
      computePayload,
    );
    if (dirtyWhileHidden || !lastTelemSig || curSig !== lastTelemSig || !rootEl.querySelector(".infra-workspace")) {
      render();
    }
  }

  return {
    configure,
    hydrateMapData,
    updateTelemetry,
    notifyShown,
    needsMapLoad: () => Boolean(enabled && !mapLoaded),
    focusEntity: (id, targetMode = "racks") => {
      if (!mapLoaded) {
        pendingFocus = { id, targetMode };
        if (targetMode === "racks" || targetMode === "wiring" || targetMode === "disks") {
          mode = targetMode;
        }
        render();
        return;
      }
      selectEntity(id, targetMode);
    },
    hasEntity: (id) => (mapLoaded ? entityMap.has(id) : metaEntityIds.has(id)),
    hasData,
    isEnabled: () => enabled,
  };
}
