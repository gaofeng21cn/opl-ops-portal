import { resolveAlertDisplayName } from "./alerts-drawer.js?v=20261229v18";
import { formatMetric } from "./format.js?v=20261229v18";
import {
  classifyNodeDomain,
  computeDiskFleetSig,
  DOMAIN_META,
  indexDiskFleet,
  renderDiskFleetOverviewCard,
  renderDiskFleetStage,
  renderDriveInspector,
  renderNodeDiskSummarySection,
} from "./infra/disk-fleet-panel.js?v=20261229v18";
import {
  classifySwitchChassisRole,
  computeOpticalFleetSig,
  indexOpticalFleet,
  renderCableOpticalPills,
  renderSwitchOpticalInspectorSection,
  renderWiringStage,
  SWITCH_ROLE_META,
} from "./infra/wiring-panel.js?v=20261229v18";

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

  function computeTelemetrySig(t, a, df, of) {
    const tNodes = t?.nodes ? Object.entries(t.nodes) : [];
    const nSig = tNodes
      .map(([nid, rec]) => {
        const ifSig = rec?.interfaces
          ? Object.entries(rec.interfaces)
              .map(([ifn, ir]) => `${ifn}:${ir.rx_bps ?? ""}:${ir.tx_bps ?? ""}:${ir.degraded ? 1 : 0}`)
              .join(",")
          : "";
        return `${nid}:${rec?.up ?? ""}:${rec?.bmc_reachable ?? ""}:${rec?.bmc_health ?? ""}:${ifSig}`;
      })
      .join(";");
    const aList = Array.isArray(a?.alerts) ? a.alerts : [];
    const aSig = aList
      .map((it) => `${it.alertname || ""}:${it.node || ""}:${it.acknowledged ? 1 : 0}:${it.silenced ? 1 : 0}`)
      .join(",");
    return `${t?.telemetry_ok ? 1 : 0}|${nSig}||${aSig}||${computeDiskFleetSig(df)}||${computeOpticalFleetSig(of)}`;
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
      item.rackId,
      item.uLabel,
      item.staticBadge,
      item.badge,
      ...(item.vips || []),
    ];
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

    const addPill = (label, value, dotTone = "", targetMode = "") => {
      const pill = el(targetMode ? "button" : "span", `infra-stat-pill ${targetMode ? "is-clickable" : ""}`.trim());
      if (targetMode) {
        pill.type = "button";
        pill.addEventListener("click", () => {
          mode = targetMode;
          render();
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
        : labels.searchPlaceholder || "搜索节点 / IP / 端口 (eth-0-35, 1/0/18) / 光模块 SN...";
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

  function renderRacksStage() {
    const wrap = el("div", "infra-racks-wrap");
    const scrollWrap = el("div", "infra-racks-scroll");
    const grid = el("div", `infra-racks-grid is-${rackScale}`);
    grid.style.setProperty("--rack-cols", String(Math.max(1, (cfg.racks || []).length)));

    for (const rack of cfg.racks || []) {
      const totalU = rack.totalU || 42;
      const units = collectRackUnits(rack.id);
      const zones = rack.zones || [];

      const occupiedSet = new Set();
      let rackGbps = 0;
      const roleCounts = { switch: 0, storage: 0, gpu: 0, cpu: 0, control: 0 };

      for (const u of units) {
        for (let i = u.uStart; i <= u.uEnd; i += 1) {
          if (!u.item.provisionalU) occupiedSet.add(i);
        }
        const rRole = resolveRackUnitClassRole(u.item, u.kind);
        roleCounts[rRole] = (roleCounts[rRole] || 0) + 1;
        if (u.kind === "node") {
          for (const lk of u.item.links || []) {
            if (lk.plane !== "oob208") rackGbps += Number(lk.bandwidthGbps) || 0;
          }
        }
      }
      const usedU = occupiedSet.size;
      const usedPct = Math.min(100, Math.round((usedU / totalU) * 100));

      const col = el("article", "rack-card");
      const head = el("header", "rack-card__head");
      const titleRow = el("div", "rack-card__title-row");
      titleRow.appendChild(el("h3", "rack-card__name", rack.name || rack.id));
      const metaBadges = el("div", "rack-card__badges");
      if (rackGbps > 0) {
        metaBadges.appendChild(el("span", "badge badge-accent", `${rackGbps}G`));
      }
      metaBadges.appendChild(el("span", "badge badge-neutral", `${usedU}/${totalU}U`));
      titleRow.appendChild(metaBadges);
      head.appendChild(titleRow);

      if (rack.role) {
        head.appendChild(el("div", "rack-card__role", rack.role));
      }

      // Precision U-Space Utilization Rail + Hardware Mix Summary
      const meterWrap = el("div", "rack-card__meter-row");
      const uBar = el("div", "cap-bar rack-u-bar");
      const uFill = el("div", `cap-fill ${usedPct >= 85 ? "is-warn" : ""}`.trim());
      uFill.style.width = `${usedPct}%`;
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

          const slot = el(
            "button",
            [
              "rack-unit",
              `is-${kind}`,
              `role-${uRole}`,
              `is-span-${Math.min(span, 4)}`,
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

          const topLine = el("div", "rack-unit__line");
          const leftPart = el("span", "rack-unit__id");
          const dotCls =
            health.state === "critical"
              ? "down"
              : health.state === "warn" || health.state === "acked"
                ? "warn"
                : health.state === "ok"
                  ? "up"
                  : "";
          leftPart.appendChild(el("span", `dot ${dotCls}`.trim()));
          leftPart.appendChild(el("span", "rack-unit__name", item.shortName || item.name || item.id));
          topLine.appendChild(leftPart);

          const rightPart = el("span", "rack-unit__tags");
          const bw = kind === "node" ? formatTotalBandwidth(item.links) : compactSwitchTag(item);
          const roleChipTxt = RACK_ROLE_TAG[uRole] || "HOST";

          if (span === 1) {
            if (!isHalf) {
              rightPart.appendChild(el("span", `rack-role-tag is-${uRole}`, roleChipTxt));
              if (bw) rightPart.appendChild(el("span", "rack-tag-bw", bw));
            }
            topLine.appendChild(rightPart);
            slot.appendChild(topLine);
          } else if (isHalf) {
            rightPart.appendChild(el("span", `rack-role-tag is-${uRole}`, "BLD"));
            topLine.appendChild(rightPart);
            slot.appendChild(topLine);

            const subLine = el("div", "rack-unit__sub");
            if (item.ip) {
              subLine.appendChild(el("span", "rack-tag-mono", shortIp(item.ip)));
            }
            if (health.state === "critical" && health.shortBadge) {
              subLine.appendChild(el("span", `rack-mini-badge tone-${health.badgeTone}`, health.shortBadge));
            } else if (bw) {
              subLine.appendChild(el("span", "rack-tag-bw", bw));
            }
            slot.appendChild(subLine);
          } else {
            rightPart.appendChild(el("span", `rack-role-tag is-${uRole}`, roleChipTxt));
            if (bw) {
              rightPart.appendChild(el("span", "rack-tag-bw", bw));
            }
            topLine.appendChild(rightPart);
            slot.appendChild(topLine);

            const subLine = el("div", "rack-unit__sub");
            subLine.appendChild(el("span", "rack-unit__hint", compactRackPortHint(item, kind)));
            if (health.shortBadge) {
              subLine.appendChild(el("span", `rack-mini-badge tone-${health.badgeTone}`, health.shortBadge));
            } else if (health.hasRate && health.rxBps + health.txBps >= 1048576) {
              subLine.appendChild(
                el("span", "rack-mini-badge tone-accent", formatMetric(health.rxBps + health.txBps, "bps")),
              );
            }
            slot.appendChild(subLine);
          }

          const alertSuffix = health.badge ? ` · ${health.badge}` : "";
          slot.title = `[${roleChipTxt}] ${item.name || item.id} (${item.uLabel || `${uStart}–${uEnd}U`}) · ${
            item.ip || ""
          }${alertSuffix}`;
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
    stateLeg.appendChild(el("span", "disk-visual-legend__k", "运行健康色彩："));
    for (const [cls, txt] of [
      ["dot up", "在线运行正常"],
      ["dot warn", "已知维保 RMA / 聚合链路告警"],
      ["dot down", "节点离线 / 待处置严重告警"],
      ["legend-swatch is-prov", "虚线框(*)：待现场核贴物理 U 签"],
      ["legend-swatch is-iso", "斜纹区：非纳管物理隔离设备"],
    ]) {
      const li = el("span", "disk-legend-item");
      li.appendChild(el("span", cls));
      li.appendChild(el("span", "", txt));
      stateLeg.appendChild(li);
    }
    legendBar.appendChild(stateLeg);

    const roleLeg = el("div", "disk-visual-legend__group");
    roleLeg.appendChild(el("span", "disk-visual-legend__k", "左轨与架构铭牌："));
    for (const [rKey, tag, desc] of [
      ["switch", "SW", "核心/堆叠/带外交换机"],
      ["storage", "STOR", "温/冷存储节点"],
      ["gpu", "GPU", "GPU/PPU 加速节点"],
      ["cpu", "CPU / BLD", "机架/双子星刀片计算"],
      ["control", "CTRL", "控制 HA 与门户网关"],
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
    const sideStr =
      item.slotSide === "left" ? " · 左半宽刀片" : item.slotSide === "right" ? " · 右半宽刀片" : ` · ${uSpan}U 机箱`;
    locCard.appendChild(
      el("div", "insp-loc-main", `机柜 ${item.rackId} · ${uStr}${sideStr}`),
    );
    if (item.provisionalU) {
      locCard.appendChild(el("div", "insp-note is-warn", "提示：实机已在网运行，物理 U 位标签待进机房现场核贴。"));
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
    dirtyWhileHidden = false;
    lastTelemSig = computeTelemetrySig(telemetry, alertsPayload, diskFleetPayload, opticalFleetPayload);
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

  function updateTelemetry(nextTelemetry, nextAlerts, nextDiskFleet, nextOpticalFleet) {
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
    if (!mapLoaded) return;
    const nextSig = computeTelemetrySig(telemetry, alertsPayload, diskFleetPayload, opticalFleetPayload);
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
    const curSig = computeTelemetrySig(telemetry, alertsPayload, diskFleetPayload, opticalFleetPayload);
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
