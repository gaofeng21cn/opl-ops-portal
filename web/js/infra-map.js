import { resolveAlertDisplayName } from "./alerts-drawer.js?v=20261222v4";
import { formatMetric } from "./format.js?v=20261222v4";
import {
  computeDiskFleetSig,
  indexDiskFleet,
  renderDiskFleetOverviewCard,
  renderDiskFleetStage,
  renderDriveInspector,
  renderNodeDiskSummarySection,
} from "./infra/disk-fleet-panel.js?v=20261222v4";

const SVG_NS = ["http:", "", "www.w3.org", "2000", "svg"].join("/");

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

function formatTotalBandwidth(links = []) {
  const activeLinks = links.filter((l) => l.plane !== "oob208" && Number(l.bandwidthGbps) > 0);
  if (activeLinks.length === 0) return "";
  if (activeLinks.length === 2 && activeLinks[0].bandwidthGbps === activeLinks[1].bandwidthGbps) {
    return `2×${activeLinks[0].bandwidthGbps}G`;
  }
  const sum = activeLinks.reduce((acc, l) => acc + (Number(l.bandwidthGbps) || 0), 0);
  return sum > 0 ? `${sum}G` : "";
}

function measureSvgTextUnits(str, fontPx = 10.2) {
  let w = 0;
  for (const ch of String(str || "")) {
    w += ch.charCodeAt(0) > 255 ? fontPx * 1.05 : fontPx * 0.62;
  }
  return Math.ceil(w);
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

export function createInfraMapView() {
  const rootEl = document.getElementById("view-infra");
  let cfg = {};
  let enabled = false;
  let mapLoaded = false;
  let mode = "racks"; // "racks" | "wiring" | "disks"
  let rackScale = "proportional"; // "proportional" | "compact"
  let activePlane = "all";
  let activeGroupFilter = "";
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

  function computeTelemetrySig(t, a, df) {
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
    return `${t?.telemetry_ok ? 1 : 0}|${nSig}||${aSig}||${computeDiskFleetSig(df)}`;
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

    const addPill = (label, value, dotTone = "") => {
      const pill = el("span", "infra-stat-pill");
      if (dotTone) {
        pill.appendChild(el("span", `dot ${dotTone}`));
      }
      pill.appendChild(el("span", "infra-stat-lbl", label));
      pill.appendChild(el("strong", "infra-stat-val", value));
      strip.appendChild(pill);
    };

    addPill(labels.statRacks || "物理机柜", `${rackCount} 列 · 42U`);
    addPill(labels.statDevices || "纳管硬件", `${nodeCount} 服务器 + ${swCount} 交换机`);
    addPill(labels.statFibers || "核准光纤", `${fiberCount} 根精确对口`, "up");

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
      );
      if (typeof totals.rx_bps === "number" || typeof totals.tx_bps === "number") {
        const sumBps = (totals.rx_bps || 0) + (totals.tx_bps || 0);
        addPill(labels.statTraffic || "实时总吞吐", formatMetric(sumBps, "bps"));
      }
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
      const diskPill = el("button", "infra-stat-pill is-clickable");
      diskPill.type = "button";
      diskPill.appendChild(el("span", `dot ${dotTone}`));
      diskPill.appendChild(el("span", "infra-stat-lbl", labels.statDisks || "纳管物理盘"));
      diskPill.appendChild(el("strong", "infra-stat-val", statusPart));
      diskPill.addEventListener("click", () => {
        mode = "disks";
        render();
      });
      strip.appendChild(diskPill);
    }
    return strip;
  }

  function renderToolbar() {
    const labels = cfg.labels || {};
    const bar = el("div", "infra-toolbar");

    const left = el("div", "infra-toolbar__left");
    const modeGroup = el("div", "infra-seg-group");
    modeGroup.setAttribute("role", "tablist");

    const btnRacks = el(
      "button",
      `infra-seg-btn ${mode === "racks" ? "is-active" : ""}`,
      labels.modeRacks || "机房物理空间 (五机柜 U 位)",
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
        : labels.searchPlaceholder || "搜索节点 / IP / 端口 (eth-0-35, 1/0/18)...";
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
    const grid = el("div", `infra-racks-grid is-${rackScale}`);

    for (const rack of cfg.racks || []) {
      const totalU = rack.totalU || 42;
      const units = collectRackUnits(rack.id);
      const zones = rack.zones || [];

      let usedU = 0;
      const occupiedSet = new Set();
      let rackGbps = 0;
      for (const u of units) {
        for (let i = u.uStart; i <= u.uEnd; i += 1) {
          if (!u.item.provisionalU) occupiedSet.add(i);
        }
        if (u.kind === "node") {
          for (const lk of u.item.links || []) {
            if (lk.plane !== "oob208") rackGbps += Number(lk.bandwidthGbps) || 0;
          }
        }
      }
      usedU = occupiedSet.size;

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

          const slot = el(
            "button",
            [
              "rack-unit",
              `is-${kind}`,
              `is-span-${Math.min(span, 4)}`,
              isHalf ? "is-half" : "",
              item.tier ? `tier-${item.tier}` : "",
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

          if (span === 1) {
            if (!isHalf && bw) {
              rightPart.appendChild(el("span", "rack-tag-bw", bw));
            }
            topLine.appendChild(rightPart);
            slot.appendChild(topLine);
          } else if (isHalf) {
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
          slot.title = `${item.name || item.id} (${item.uLabel || `${uStart}–${uEnd}U`}) · ${item.ip || ""}${alertSuffix}`;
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
          const card = el(
            "button",
            `rack-compact-item is-${kind} state-${health.state} ${selectedId === item.id ? "is-selected" : ""} ${
              item.provisionalU ? "is-provisional" : ""
            }`,
          );
          card.type = "button";
          card.dataset.entityCard = item.id;

          const r1 = el("div", "rack-compact-row");
          const baseU = uStart === uEnd ? `${uStart}U` : `${uStart}–${uEnd}U`;
          const sideSuffix = item.slotSide === "left" ? "·左" : item.slotSide === "right" ? "·右" : "";
          const uText = `${baseU}${item.provisionalU ? "*" : ""}${sideSuffix}`;
          r1.appendChild(el("span", "rack-compact-u", uText));
          r1.appendChild(el("strong", "rack-compact-name", item.name || item.id));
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

    wrap.appendChild(grid);

    const legend = el("div", "infra-legend");
    const items = [
      ["dot up", "在线运行正常"],
      ["dot warn", "已知维保 RMA / 聚合链路告警"],
      ["dot down", "节点离线 / 待处置严重告警"],
      ["legend-swatch is-prov", "虚线框 (*)：上部实机在网 · 待现场核补 U 签"],
      ["legend-swatch is-iso", "斜纹区：非纳管物理隔离设备"],
    ];
    for (const [cls, txt] of items) {
      const li = el("span", "infra-legend__item");
      li.appendChild(el("span", cls));
      li.appendChild(el("span", "", txt));
      legend.appendChild(li);
    }
    wrap.appendChild(legend);
    return wrap;
  }

  function renderSwitchFaceplates() {
    const sec = el("div", "infra-faceplates");
    const switches = (cfg.switches || []).filter((sw) => {
      if (activePlane === "all") return true;
      if (activePlane === "oob208") return sw.plane === "oob208";
      if (activePlane === "stor12") return (sw.supportedPlanes || [sw.plane]).includes("stor12");
      return (sw.supportedPlanes || [sw.plane]).includes(activePlane);
    });

    for (const sw of switches) {
      const card = el(
        "div",
        `sw-panel-card ${selectedId === sw.id ? "is-selected" : ""}`,
      );
      card.dataset.entityCard = sw.id;

      const head = el("div", "sw-panel-head");
      const left = el("div", "sw-panel-title-wrap");
      const titleBtn = el("button", "sw-panel-title-btn", `${sw.name} (${sw.ip || "堆叠成员"})`);
      titleBtn.type = "button";
      titleBtn.addEventListener("click", () => selectEntity(sw.id));
      left.appendChild(titleBtn);
      left.appendChild(
        el("span", "sw-panel-meta", `${sw.rackId} ${sw.uLabel || `${sw.uStart}U`} · ${sw.model || ""} · ${sw.role || ""}`),
      );
      head.appendChild(left);

      const right = el("div", "sw-panel-badges");
      if (sw.capacityLabel) right.appendChild(el("span", "badge badge-neutral", sw.capacityLabel));
      if (sw.badge) right.appendChild(el("span", `badge badge-${sw.badgeTone || "accent"}`, sw.badge));
      head.appendChild(right);
      card.appendChild(head);

      for (const panel of sw.portPanels || []) {
        if (panel.label) {
          card.appendChild(el("div", "sw-panel-subcap", panel.label));
        }
        const ports = panel.ports || [];
        if (panel.dualRowOddEven) {
          const grid = el("div", "sw-ports-dual-grid");
          const cols = Math.ceil(ports.length / 2);
          grid.style.setProperty("--sw-cols", String(cols));
          ports.forEach((p, idx) => {
            const colIdx = Math.floor(idx / 2) + 1;
            const rowIdx = (idx % 2) + 1;
            const pBtn = buildPortJack(sw, p);
            pBtn.style.gridColumn = String(colIdx);
            pBtn.style.gridRow = String(rowIdx);
            grid.appendChild(pBtn);
          });
          card.appendChild(grid);
        } else {
          const row = el("div", "sw-ports-row");
          for (const p of ports) {
            row.appendChild(buildPortJack(sw, p));
          }
          card.appendChild(row);
        }
      }

      sec.appendChild(card);
    }
    return sec;
  }

  function buildPortJack(sw, p) {
    const peerHit = p.peerId && selectedId === p.peerId;
    const planeDim =
      activePlane !== "all" && p.plane && p.plane !== activePlane && !(activePlane === "biz207" && p.plane === "uplink");
    const searchActive = Boolean(searchQuery.trim());
    const q = searchQuery.trim().toLowerCase();
    const portMatches =
      !searchActive ||
      [p.port, p.agg, p.peerId, p.peerLabel, p.peerIf].some((v) => v && String(v).toLowerCase().includes(q));

    let peerDegraded = false;
    if (p.peerId && entityMap.has(p.peerId)) {
      const h = getEntityHealth(p.peerId);
      if (h.state === "critical" || h.bondDegraded) peerDegraded = true;
    }

    const cls = [
      "sw-port-jack",
      `plane-${p.plane || "idle"}`,
      `st-${p.state || "active"}`,
      p.mtu && Number(p.mtu) >= 9000 ? "is-jumbo" : "",
      peerDegraded ? "is-degraded" : "",
      peerHit ? "is-peer-selected" : "",
      planeDim || (searchActive && !portMatches) ? "is-dimmed" : "",
    ]
      .filter(Boolean)
      .join(" ");

    const btn = el("button", cls);
    btn.type = "button";
    btn.appendChild(el("span", "sw-port-num", p.short || p.port));
    btn.appendChild(el("span", "sw-port-sub", p.agg || (p.speedGbps ? `${p.speedGbps}G` : "—")));

    const peerDesc = p.peerLabel || p.peerId || "空闲";
    const ifDesc = p.peerIf ? ` (${p.peerIf})` : "";
    const mtuDesc = p.mtu && Number(p.mtu) >= 9000 ? ` · MTU ${p.mtu}` : "";
    btn.title = `${sw.name} ${p.port}${p.agg ? ` [${p.agg}]` : ""} ↔ ${peerDesc}${ifDesc} · ${p.speedGbps || ""}Gbps${mtuDesc}`;

    btn.addEventListener("click", () => {
      if (p.peerId && entityMap.has(p.peerId)) {
        selectEntity(p.peerId);
      } else {
        selectEntity(sw.id);
      }
    });
    return btn;
  }

  function renderWiringArchitectureSvg() {
    const groups = cfg.groups || [];
    const switches = cfg.switches || [];
    if (groups.length === 0 || switches.length === 0) return null;

    const card = el("div", "infra-arch-card");
    const interLbl = cfg.interSwitchLabel || "eth-0-48 10G";
    const interIsFast = /100G|200G|LACP/i.test(interLbl);

    const head = el("div", "infra-arch-head");
    head.appendChild(
      el("h3", "section-title", (cfg.labels && cfg.labels.archTitle) || "全集群交换层级与带宽汇聚拓扑图"),
    );
    const legend = el("div", "infra-arch-legend");
    legend.appendChild(
      el(
        "span",
        "arch-leg-item is-50g",
        interIsFast
          ? "粗蓝线：25G/50G/100G LACP 主干（无瓶颈，含 VLAN12 MTU 9000 巨帧）"
          : "粗蓝线：25G/50G LACP 主干 (含 VLAN12 MTU 9000 巨帧)",
      ),
    );
    legend.appendChild(el("span", "arch-leg-item is-20g", "实线：2×10G 跨框双归属聚合 (20Gbps)"));
    if (!interIsFast) {
      legend.appendChild(el("span", "arch-leg-item is-warn", "琥珀线：10Gbps 交换机间单口 Trunk 上联瓶颈"));
    }
    head.appendChild(legend);
    card.appendChild(head);

    const W = 1280;
    const H = 316;
    const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, class: "infra-arch-svg", role: "img" });

    const coreSw = switches[0];
    const stackSws = switches.filter((s) => s.plane === "biz207" && s.id !== coreSw?.id);
    const oobSw = switches.find((s) => s.plane === "oob208");

    // Top row coordinates inside 1280px viewBox:
    // Upstream Box: x=16, y=20, w=224, h=70 (cx=128)
    // Gap 1: 240..350 (110px, mid=295)
    // Core 25G Switch: x=350, y=18, w=286, h=74 (cx=493)
    // Gap 2: 636..810 (174px, mid=723)
    // 10G IRF Stack: x=810, y=18, w=300, h=74 (cx=960)
    // OOB 1G Switch: x=1122, y=18, w=142, h=74 (cx=1193)

    if (coreSw) {
      svg.appendChild(svgEl("line", { x1: 240, y1: 55, x2: 350, y2: 55, class: "arch-edge is-uplink" }));
    }
    if (coreSw && stackSws.length > 0) {
      svg.appendChild(
        svgEl("line", {
          x1: 636,
          y1: 55,
          x2: 810,
          y2: 55,
          class: interIsFast ? "arch-edge is-50g" : "arch-edge is-bottleneck",
        }),
      );
    }

    // Group boxes along bottom row (y=206, h=90)
    const gCount = groups.length;
    const marginX = 20;
    const gapX = 12;
    const boxW = Math.floor((W - marginX * 2 - gapX * (gCount - 1)) / gCount);

    groups.forEach((grp, idx) => {
      const gx = marginX + idx * (boxW + gapX);
      const gy = 206;
      const gcx = gx + boxW / 2;
      const grpNodes = (cfg.nodes || []).filter((n) => n.group === grp.id);
      const usesCore =
        grp.primarySwitch === "core" || grpNodes.some((n) => (n.links || []).some((l) => l.switchId === coreSw?.id));
      const srcX = usesCore ? 493 : 960;
      const midY = usesCore ? 136 : 154;
      const edgeCls = usesCore ? "arch-edge is-50g" : "arch-edge is-20g";

      if (activePlane !== "oob208") {
        svg.appendChild(
          svgEl("path", {
            d: `M ${srcX} 92 L ${srcX} ${midY} L ${gcx} ${midY} L ${gcx} ${gy}`,
            class: edgeCls,
            fill: "none",
          }),
        );
      }
      if (oobSw && (activePlane === "all" || activePlane === "oob208")) {
        svg.appendChild(
          svgEl("path", {
            d: `M 1193 92 L 1193 182 L ${gcx + 12} 182 L ${gcx + 12} ${gy}`,
            class: "arch-edge is-oob",
            fill: "none",
          }),
        );
      }

      if (grp.uplinkBadge && activePlane !== "oob208") {
        const pw = Math.max(78, measureSvgTextUnits(grp.uplinkBadge, 10.2) + 18);
        svg.appendChild(
          svgEl("rect", {
            x: gcx - pw / 2,
            y: gy - 29,
            width: pw,
            height: 21,
            rx: 10.5,
            class: `arch-pill ${usesCore ? "is-accent" : ""}`,
          }),
        );
        svg.appendChild(
          svgEl(
            "text",
            { x: gcx, y: gy - 18.5, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-pill-txt" },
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
        class: `arch-box-group ${activeGroupFilter === grp.id ? "is-active" : ""}`,
      });
      gNode.appendChild(
        svgEl("rect", {
          x: gx,
          y: gy,
          width: boxW,
          height: 90,
          rx: 12,
          class: "arch-node-rect",
        }),
      );
      gNode.appendChild(
        svgEl(
          "text",
          { x: gcx, y: gy + 24, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-title" },
          grp.shortTitle || grp.title,
        ),
      );
      gNode.appendChild(
        svgEl(
          "text",
          { x: gcx, y: gy + 46, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-sub" },
          grp.portsHint || `${grpNodes.length} 台设备`,
        ),
      );
      const liveText =
        monCnt > 0
          ? `在线 ${upCnt}/${grpNodes.length}${hasBps ? ` · ${formatMetric(grpBps, "bps")}` : ""}`
          : `${grpNodes.length} 台 · 点击筛选连线`;
      gNode.appendChild(
        svgEl(
          "text",
          { x: gcx, y: gy + 69, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-metric" },
          liveText,
        ),
      );
      gNode.addEventListener("click", () => {
        activeGroupFilter = activeGroupFilter === grp.id ? "" : grp.id;
        if (grpNodes[0]) selectedId = grpNodes[0].id;
        render();
      });
      svg.appendChild(gNode);
    });

    // Upstream box
    const upG = svgEl("g", { class: "arch-box-static" });
    upG.appendChild(svgEl("rect", { x: 16, y: 20, width: 224, height: 70, rx: 12, class: "arch-node-rect is-muted" }));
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

    // Core switch box
    if (coreSw) {
      const cG = svgEl("g", { class: `arch-box-group ${selectedId === coreSw.id ? "is-active" : ""}` });
      cG.appendChild(svgEl("rect", { x: 350, y: 18, width: 286, height: 74, rx: 13, class: "arch-node-rect is-switch" }));
      cG.appendChild(
        svgEl(
          "text",
          { x: 493, y: 42, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-title" },
          `${coreSw.name} (${coreSw.ip || ""})`,
        ),
      );
      cG.appendChild(
        svgEl(
          "text",
          { x: 493, y: 66, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-sub" },
          `${coreSw.rackId} ${coreSw.uStart}U · ${coreSw.shortCap || coreSw.model || "25G/100G"}`,
        ),
      );
      cG.addEventListener("click", () => selectEntity(coreSw.id));
      svg.appendChild(cG);
    }

    // 10G Stack switch box
    if (stackSws.length > 0) {
      const s0 = stackSws[0];
      const isSel = stackSws.some((s) => s.id === selectedId);
      const sG = svgEl("g", { class: `arch-box-group ${isSel ? "is-active" : ""}` });
      sG.appendChild(svgEl("rect", { x: 810, y: 18, width: 300, height: 74, rx: 13, class: "arch-node-rect is-switch" }));
      sG.appendChild(
        svgEl(
          "text",
          { x: 960, y: 42, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-title" },
          cfg.accessStackTitle || `${s0.name} (${s0.ip || ""})`,
        ),
      );
      sG.appendChild(
        svgEl(
          "text",
          { x: 960, y: 66, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-sub" },
          cfg.accessStackSub || `${s0.rackId} · 双机跨框堆叠`,
        ),
      );
      sG.addEventListener("click", () => selectEntity(s0.id));
      svg.appendChild(sG);
    }

    // OOB switch box
    if (oobSw) {
      const oG = svgEl("g", { class: `arch-box-group ${selectedId === oobSw.id ? "is-active" : ""}` });
      oG.appendChild(svgEl("rect", { x: 1122, y: 18, width: 142, height: 74, rx: 13, class: "arch-node-rect is-switch" }));
      oG.appendChild(
        svgEl(
          "text",
          { x: 1193, y: 42, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-title" },
          oobSw.name,
        ),
      );
      oG.appendChild(
        svgEl(
          "text",
          { x: 1193, y: 66, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-node-sub" },
          `${oobSw.rackId} ${oobSw.uStart}U · 1G 带外`,
        ),
      );
      oG.addEventListener("click", () => selectEntity(oobSw.id));
      svg.appendChild(oG);
    }

    // Horizontal link pills drawn on top so they never clip under switch borders
    if (coreSw) {
      const upLbl = cfg.upstreamEdgeLabel || "2×10G agg23";
      const upPw = Math.max(82, measureSvgTextUnits(upLbl, 10.2) + 18);
      svg.appendChild(svgEl("rect", { x: 295 - upPw / 2, y: 44, width: upPw, height: 22, rx: 11, class: "arch-pill" }));
      svg.appendChild(
        svgEl(
          "text",
          { x: 295, y: 55, "text-anchor": "middle", "dominant-baseline": "central", class: "arch-pill-txt" },
          upLbl,
        ),
      );
    }

    if (coreSw && stackSws.length > 0) {
      const interPw = Math.max(88, measureSvgTextUnits(interLbl, 10.2) + 18);
      svg.appendChild(
        svgEl("rect", {
          x: 723 - interPw / 2,
          y: 44,
          width: interPw,
          height: 22,
          rx: 11,
          class: interIsFast ? "arch-pill is-accent" : "arch-pill is-warn",
        }),
      );
      svg.appendChild(
        svgEl(
          "text",
          {
            x: 723,
            y: 55,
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

  function renderWiringCableLedger() {
    const sec = el("div", "infra-ledger-card");
    const head = el("div", "infra-ledger-head");
    const titleWrap = el("div", "infra-ledger-title-wrap");
    titleWrap.appendChild(
      el("h3", "section-title", (cfg.labels && cfg.labels.ledgerTitle) || "逐机网线、精确交换机端口与实时吞吐明细表"),
    );
    if (activeGroupFilter) {
      const grp = (cfg.groups || []).find((g) => g.id === activeGroupFilter);
      const clearGrpBtn = el(
        "button",
        "btn btn-sm",
        `已筛选分组：${grp?.shortTitle || grp?.title || activeGroupFilter} ×`,
      );
      clearGrpBtn.type = "button";
      clearGrpBtn.addEventListener("click", () => {
        activeGroupFilter = "";
        render();
      });
      titleWrap.appendChild(clearGrpBtn);
    }
    head.appendChild(titleWrap);
    sec.appendChild(head);

    const tableWrap = el("div", "infra-table-scroll");
    const table = el("table", "infra-cable-table");
    const thead = el("thead");
    const hr = el("tr");
    for (const colTitle of [
      "服务器 / 机柜位置",
      "本端聚合接口 · 带宽 · 模式",
      "逐根光纤对端交换机与精确端口号",
      "实时吞吐与带外状态",
    ]) {
      hr.appendChild(el("th", "", colTitle));
    }
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = el("tbody");
    let shown = 0;

    for (const nd of cfg.nodes || []) {
      if (activeGroupFilter && nd.group !== activeGroupFilter) continue;
      if (!matchesSearch(nd)) continue;
      const visibleLinks = (nd.links || []).filter((lk) => {
        if (activePlane === "all") return true;
        if (activePlane === "oob208") return false;
        return lk.plane === activePlane;
      });
      if (activePlane !== "all" && activePlane !== "oob208" && visibleLinks.length === 0) continue;
      if (activePlane === "oob208" && !nd.oobIp) continue;

      shown += 1;
      const health = getEntityHealth(nd.id);
      const nodeTelem = telemetry?.nodes?.[nd.id];
      const tr = el("tr", `${selectedId === nd.id ? "is-selected" : ""}`);
      tr.dataset.entityCard = nd.id;
      tr.addEventListener("click", () => selectEntity(nd.id));

      // Col 1: Device + Rack U + Role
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
          `${nd.rackId} · ${nd.uLabel || `${nd.uStart}–${nd.uEnd}U`} · ${nd.ip || ""}`,
        ),
      );
      tr.appendChild(td1);

      // Col 2: Bonds / Interfaces + Bandwidth + MTU
      const td2 = el("td", "td-bonds");
      if (activePlane === "oob208") {
        const bRow = el("div", "bond-line");
        bRow.appendChild(el("span", "rack-tag-bw", "1 Gbps"));
        bRow.appendChild(el("span", "bond-line__txt", `BMC / Redfish (${nd.oobIp})`));
        td2.appendChild(bRow);
      } else {
        for (const lk of visibleLinks) {
          const bRow = el("div", "bond-line");
          bRow.appendChild(el("span", "rack-tag-bw", `${lk.bandwidthGbps} Gbps`));
          const mtuTag = lk.mtu && Number(lk.mtu) >= 9000 ? ` · MTU ${lk.mtu} 巨帧` : ` · MTU ${lk.mtu || 1500}`;
          bRow.appendChild(el("span", "bond-line__txt", `${lk.ifName} (${lk.mode}${mtuTag})`));
          td2.appendChild(bRow);
        }
      }
      tr.appendChild(td2);

      // Col 3: Per-fiber NIC -> Switch exact port
      const td3 = el("td", "td-cables");
      if (activePlane === "oob208") {
        const cRow = el("div", "cable-line");
        cRow.appendChild(el("code", "cable-nic", nd.oobIp));
        cRow.appendChild(el("span", "cable-arrow", "→"));
        cRow.appendChild(el("span", "cable-port", `${nd.oobSwitchId || "sw-oob-1g"} · 1GbE RJ45 带外统管`));
        td3.appendChild(cRow);
      } else {
        for (const lk of visibleLinks) {
          const groupBox = visibleLinks.length > 1 ? el("div", "cable-bond-group") : td3;
          for (const cb of lk.cables || []) {
            const cRow = el("div", `cable-line ${cb.status === "unplugged" ? "is-pending" : ""}`);
            cRow.appendChild(el("code", "cable-nic", cb.nic));
            cRow.appendChild(el("span", "cable-arrow", "→"));
            const targetWrap = el("span", "cable-target");
            const portTxt = `${cb.switchLabel || cb.switchId} · ${cb.switchPort}${cb.agg ? ` (${cb.agg})` : ""}`;
            targetWrap.appendChild(el("strong", "cable-port", portTxt));
            targetWrap.appendChild(el("span", "cable-spd", `${cb.speedGbps}G`));
            cRow.appendChild(targetWrap);
            if (cb.note) {
              cRow.appendChild(el("span", "cable-note", cb.note));
            }
            groupBox.appendChild(cRow);
          }
          if (groupBox !== td3) {
            td3.appendChild(groupBox);
          }
        }
      }
      tr.appendChild(td3);

      // Col 4: Live Prometheus throughput + slave count + BMC status
      const td4 = el("td", "td-live");
      if (activePlane !== "oob208") {
        for (const lk of visibleLinks) {
          const irec = nodeTelem?.interfaces?.[lk.ifName];
          const lRow = el("div", "live-line");
          if (irec && (typeof irec.rx_bps === "number" || typeof irec.tx_bps === "number")) {
            const rateWrap = el("span", "live-rate");
            rateWrap.appendChild(el("span", "live-rate-seg", `收 ${formatMetric(irec.rx_bps || 0, "bps")}`));
            rateWrap.appendChild(el("span", "live-rate-sep", "/"));
            rateWrap.appendChild(el("span", "live-rate-seg", `发 ${formatMetric(irec.tx_bps || 0, "bps")}`));
            lRow.appendChild(rateWrap);
          } else {
            lRow.appendChild(el("span", "live-rate is-muted", "吞吐待采样"));
          }
          if (irec && irec.total_slaves) {
            lRow.appendChild(
              el(
                "span",
                `badge ${irec.degraded ? "badge-warn" : "badge-ok"}`,
                `${irec.active_slaves}/${irec.total_slaves} 在线`,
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
        const oobCls =
          bmcHealth >= 2 || bmcUp === false ? "live-oob is-warn" : "live-oob";
        td4.appendChild(el("div", oobCls, oobTxt));
      }
      tr.appendChild(td4);

      tbody.appendChild(tr);
    }

    if (shown === 0) {
      const tr = el("tr");
      const td = el("td", "alert-empty", "当前平面与搜索条件下无匹配节点");
      td.colSpan = 4;
      tr.appendChild(td);
      tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    tableWrap.appendChild(table);
    sec.appendChild(tableWrap);
    return sec;
  }

  function renderWiringStage() {
    const wrap = el("div", "infra-wiring-wrap");
    const archSvg = renderWiringArchitectureSvg();
    if (archSvg) wrap.appendChild(archSvg);
    wrap.appendChild(renderSwitchFaceplates());
    wrap.appendChild(renderWiringCableLedger());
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
    const jumpBtn = el(
      "button",
      "btn btn-sm insp-jump-btn",
      mode === "racks" ? "切换到接线拓扑查看网线 →" : "切换到五机柜立面定位 U 位 →",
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
      wSec.appendChild(el("div", "insp-sec-label", "网线连接、交换机端口与实时带宽"));

      for (const lk of item.links || []) {
        const irec = nodeTelem?.interfaces?.[lk.ifName];
        const lCard = el("div", "insp-link-card");
        const lHead = el("div", "insp-link-head");
        lHead.appendChild(el("strong", "", `${lk.ifName} · ${lk.bandwidthGbps} Gbps`));
        lHead.appendChild(
          el("span", `badge ${irec?.degraded ? "badge-warn" : "badge-accent"}`, lk.mtu >= 9000 ? `MTU ${lk.mtu} 巨帧` : `MTU ${lk.mtu || 1500}`),
        );
        lCard.appendChild(lHead);

        const ipLine = [lk.ip, ...(item.vips && lk.plane === "biz207" ? [`虚拟 IP: ${item.vips.join(", ")}`] : [])]
          .filter(Boolean)
          .join(" · ");
        lCard.appendChild(el("div", "insp-link-meta", `${lk.planeLabel || lk.plane} · ${lk.mode}${ipLine ? ` · ${ipLine}` : ""}`));

        if (irec && (typeof irec.rx_bps === "number" || typeof irec.tx_bps === "number")) {
          const liveDiv = el("div", "insp-link-live");
          liveDiv.appendChild(el("span", "insp-nowrap", `收 ${formatMetric(irec.rx_bps || 0, "bps")}`));
          liveDiv.appendChild(el("span", "insp-nowrap", `/ 发 ${formatMetric(irec.tx_bps || 0, "bps")}`));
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

          const fSub = el(
            "div",
            "insp-fiber-sub",
            [
              `${cb.speedGbps} Gbps`,
              cb.mac ? `MAC ${cb.mac}` : "",
              lk.verifiedBy ? `[${lk.verifiedBy}]` : "",
              cb.note || "",
            ]
              .filter(Boolean)
              .join(" · "),
          );
          fRow.appendChild(fSub);
          lCard.appendChild(fRow);
        }

        wSec.appendChild(lCard);
      }

      if (item.oobIp) {
        const oCard = el("div", "insp-link-card");
        const oHead = el("div", "insp-link-head");
        oHead.appendChild(el("strong", "", "BMC 带外管理口 · 1 Gbps"));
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
            `IP ${item.oobIp}${item.oobExtra ? ` (${item.oobExtra})` : ""} ⟶ ${item.oobSwitchId || "sw-oob-1g"} (Z3/S20 29U · 1GbE RJ45)`,
          ),
        );
        wSec.appendChild(oCard);
      }

      aside.appendChild(wSec);
    } else {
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
          if (up.note) uCard.appendChild(el("div", "insp-note is-warn", up.note));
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
        el("div", "alert-empty", "正在按需加载五机柜物理立面与光纤接线拓扑…"),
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

    const workspace = el("div", "infra-workspace");
    const stage = el("div", "infra-stage-main");
    if (mode === "racks") {
      stage.appendChild(renderRacksStage());
      workspace.appendChild(stage);
      workspace.appendChild(renderInspector());
    } else if (mode === "wiring") {
      stage.appendChild(renderWiringStage());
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
    lastTelemSig = computeTelemetrySig(telemetry, alertsPayload, diskFleetPayload);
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

  function updateTelemetry(nextTelemetry, nextAlerts, nextDiskFleet) {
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
    if (!mapLoaded) return;
    const nextSig = computeTelemetrySig(telemetry, alertsPayload, diskFleetPayload);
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
    const curSig = computeTelemetrySig(telemetry, alertsPayload, diskFleetPayload);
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
