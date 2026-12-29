/**
 * OPL Ops Portal — Product-Grade DCIM Procedural Hardware Faceplates & Telemetry Overlays
 * 5600K Nordic Architectural Cleanroom Palette (Anodized Graphite-Slate & Brushed Titanium)
 * Vivid chroma reserved strictly for live physical LEDs, thermal sensors, and optical arcs.
 */

const SVG_NS = "http://www.w3.org/2000/svg";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) {
      node.setAttribute(k, String(v));
    }
  }
  return node;
}

export function formatWattsShort(watts) {
  if (typeof watts !== "number" || !Number.isFinite(watts) || watts <= 0) return "";
  if (watts >= 1000) {
    return `${(watts / 1000).toFixed(watts >= 10000 ? 1 : 2)} kW`;
  }
  return `${Math.round(watts)} W`;
}

export function resolveThermalVisual(inletC, exhaustC = null) {
  if (typeof inletC !== "number" || !Number.isFinite(inletC)) {
    return { tone: "none", label: "", deltaC: null, cssClass: "therm-unknown" };
  }
  const deltaC =
    typeof exhaustC === "number" && Number.isFinite(exhaustC) && exhaustC >= inletC
      ? Math.round((exhaustC - inletC) * 10) / 10
      : null;
  if (inletC >= 32) {
    return { tone: "hot", label: `${Math.round(inletC)}°C`, deltaC, cssClass: "therm-hot" };
  }
  if (inletC >= 27) {
    return { tone: "warm", label: `${Math.round(inletC)}°C`, deltaC, cssClass: "therm-warm" };
  }
  if (inletC <= 20) {
    return { tone: "cool", label: `${Math.round(inletC)}°C`, deltaC, cssClass: "therm-cool" };
  }
  return { tone: "nominal", label: `${Math.round(inletC)}°C`, deltaC, cssClass: "therm-nominal" };
}

/**
 * Compute per-cabinet DCIM power, thermal, U-occupancy, largest contiguous free U window,
 * and dual-feed A/B Zero-U PDU balance.
 */
export function computeCabinetTelemetry(rack, units, zones, telemetry) {
  const totalU = Number(rack?.totalU) || 42;
  const blockedU = new Set();
  const confirmedU = new Set();
  let provisionalUCount = 0;

  for (const z of zones || []) {
    const zs = Math.max(1, Number(z.uStart) || 1);
    const ze = Math.min(totalU, Number(z.uEnd) || zs);
    for (let u = zs; u <= ze; u += 1) blockedU.add(u);
  }

  let powerWatts = 0;
  let powerNodeCount = 0;
  let inletSum = 0;
  let inletMax = null;
  let inletCount = 0;
  let deltaSum = 0;
  let deltaCount = 0;
  let psuPresent = 0;
  let psuHealthy = 0;
  let psuFaultNodes = 0;

  for (const u of units || []) {
    const us = Math.max(1, Number(u.uStart) || 1);
    const ue = Math.min(totalU, Number(u.uEnd) || us);
    for (let pos = us; pos <= ue; pos += 1) {
      blockedU.add(pos);
      if (u.item?.provisionalU) {
        provisionalUCount += 1;
      } else {
        confirmedU.add(pos);
      }
    }
    if (u.kind !== "node") continue;
    const nt = telemetry?.nodes?.[u.item.id];
    if (!nt) continue;
    if (typeof nt.power_watts === "number" && nt.power_watts > 0) {
      powerWatts += nt.power_watts;
      powerNodeCount += 1;
    }
    if (typeof nt.inlet_temp_c === "number") {
      inletSum += nt.inlet_temp_c;
      inletMax = inletMax === null ? nt.inlet_temp_c : Math.max(inletMax, nt.inlet_temp_c);
      inletCount += 1;
      if (typeof nt.exhaust_temp_c === "number" && nt.exhaust_temp_c >= nt.inlet_temp_c) {
        deltaSum += nt.exhaust_temp_c - nt.inlet_temp_c;
        deltaCount += 1;
      }
    }
    if (typeof nt.psu_present === "number" && nt.psu_present > 0) {
      psuPresent += nt.psu_present;
      const okCount = typeof nt.psu_healthy === "number" ? nt.psu_healthy : nt.psu_present;
      psuHealthy += okCount;
      if (okCount < nt.psu_present) psuFaultNodes += 1;
    }
    for (const erec of Object.values(nt.enclosures || {})) {
      if (typeof erec?.psu_present === "number" && erec.psu_present > 0) {
        psuPresent += erec.psu_present;
        const eOk = typeof erec.psu_healthy === "number" ? erec.psu_healthy : erec.psu_present;
        psuHealthy += eOk;
        if (eOk < erec.psu_present) psuFaultNodes += 1;
      }
    }
  }

  // Largest contiguous unallocated U window
  let maxFreeSpan = 0;
  let maxFreeStart = 0;
  let maxFreeEnd = 0;
  let curStart = 0;
  let curSpan = 0;
  let totalFreeU = 0;
  for (let u = 1; u <= totalU; u += 1) {
    if (!blockedU.has(u)) {
      totalFreeU += 1;
      if (curSpan === 0) curStart = u;
      curSpan += 1;
      if (curSpan >= maxFreeSpan) {
        maxFreeSpan = curSpan;
        maxFreeStart = curStart;
        maxFreeEnd = u;
      }
    } else {
      curSpan = 0;
    }
  }

  const occupiedPhysicalU = blockedU.size;
  const usedPct = Math.min(100, Math.round((occupiedPhysicalU / totalU) * 100));
  const avgInletC = inletCount > 0 ? Math.round((inletSum / inletCount) * 10) / 10 : null;
  const avgDeltaC = deltaCount > 0 ? Math.round((deltaSum / deltaCount) * 10) / 10 : null;

  // Dual Zero-U PDU A/B load split (rated 16 kW per cabinet nominal)
  const ratedCabinetWatts = Number(rack?.ratedWatts) || 16000;
  const pduLoadPct = powerWatts > 0 ? Math.min(100, Math.round((powerWatts / ratedCabinetWatts) * 100)) : 0;
  const pduDegraded = psuFaultNodes > 0;

  return {
    totalU,
    occupiedPhysicalU,
    confirmedUsedU: confirmedU.size,
    provisionalUCount,
    totalFreeU,
    usedPct,
    maxFreeSpan,
    maxFreeStart,
    maxFreeEnd,
    maxFreeRangeLabel:
      maxFreeSpan > 0
        ? maxFreeStart === maxFreeEnd
          ? `${maxFreeSpan}U (${maxFreeStart}U)`
          : `${maxFreeSpan}U (${maxFreeStart}–${maxFreeEnd}U)`
        : "0U",
    powerWatts: powerNodeCount > 0 ? Math.round(powerWatts) : null,
    powerNodeCount,
    avgInletC,
    maxInletC: inletMax !== null ? Math.round(inletMax * 10) / 10 : null,
    avgDeltaC,
    psuPresent,
    psuHealthy,
    psuFaultNodes,
    pduLoadPct,
    pduDegraded,
  };
}

/**
 * Classify device into 1 of 8 open hardware chassis archetypes from geometry & capabilities.
 */
export function classifyChassisArchetype(item, kind, uRole, diskNode, computeNode) {
  if (kind === "switch") return "switch-1u";
  if (Array.isArray(item?.enclosures) && item.enclosures.length > 0) {
    return "composite-multi-enclosure";
  }
  if (item?.slotSide === "left" || item?.slotSide === "right") {
    return "blade-half-2u";
  }
  const uSpan = Math.max(1, (Number(item?.uEnd) || Number(item?.uStart) || 1) - (Number(item?.uStart) || 1) + 1);
  const text = `${item?.chassisProfile || ""} ${item?.model || ""} ${item?.spec || ""} ${item?.role || ""}`.toLowerCase();
  const driveCount = Array.isArray(diskNode?.drives) ? diskNode.drives.length : 0;
  const gpuCount = Array.isArray(computeNode?.gpus) ? computeNode.gpus.length : 0;

  if (uRole === "gpu" || gpuCount > 0) {
    if (uSpan >= 4 && /sxm|nvlink|hgx|nvswitch|gmax/.test(text)) {
      return "gpu-sxm-4u";
    }
    if (uSpan >= 3) {
      return "gpu-pcie-4u";
    }
  }
  if (uSpan >= 4 && (uRole === "storage" || driveCount >= 32 || /60\s*盘|60-bay|top-load|raidz/.test(text))) {
    return "storage-60bay-4u";
  }
  if (uSpan === 2 && (driveCount >= 16 || /24×|24-bay|230t/.test(text))) {
    return "server-24bay-2u";
  }
  if (uSpan === 2 && (driveCount >= 8 || /12×|12-bay|44t|22t|15t/.test(text))) {
    return "server-12bay-2u";
  }
  return "server-rack-2u";
}

function driveLedColorClass(verdict) {
  if (verdict === "replace_now") return "led-crit";
  if (verdict === "replace_preventive") return "led-warn";
  if (verdict === "watch") return "led-cyan";
  if (verdict === "healthy") return "led-ok";
  return "led-idle";
}

function gpuSlotColorClass(slot, nodeMode = "") {
  if (!slot) {
    return nodeMode === "inference_service" ? "led-cyan" : "led-idle";
  }
  const st = String(slot.state || "").toLowerCase();
  if (st === "offline" || st === "fault" || st === "error") return "led-crit";
  if (st === "hold") return "led-warn";
  if (st === "inference" || nodeMode === "inference_service") return "led-cyan";
  if (st === "reserved") return "led-cyan";
  if (st === "active" || Number(slot.utilPct) >= 5 || Number(slot.vramUsedMib || slot.memUsedMib) >= 1024) {
    return "led-ok";
  }
  return "led-slate";
}

function extractSlotNumber(slotStr) {
  const m = String(slotStr || "").match(/(?:slot|bay)\s*(\d+)/i);
  return m ? Number(m[1]) : null;
}

function buildSwitchFrontSvg(item, opticalFleetIdx) {
  const svg = svgEl("svg", {
    class: "dcim-bezel-svg is-switch-svg",
    viewBox: "0 0 240 24",
    preserveAspectRatio: "none",
    "aria-hidden": "true",
  });
  // Brushed rack ears
  svg.appendChild(svgEl("rect", { x: 0.5, y: 1.5, width: 6, height: 21, rx: 1.2, class: "svg-ear" }));
  svg.appendChild(svgEl("circle", { cx: 3.5, cy: 6, r: 1.1, class: "svg-screw" }));
  svg.appendChild(svgEl("circle", { cx: 3.5, cy: 18, r: 1.1, class: "svg-screw" }));
  svg.appendChild(svgEl("rect", { x: 233.5, y: 1.5, width: 6, height: 21, rx: 1.2, class: "svg-ear" }));
  svg.appendChild(svgEl("circle", { cx: 236.5, cy: 6, r: 1.1, class: "svg-screw" }));
  svg.appendChild(svgEl("circle", { cx: 236.5, cy: 18, r: 1.1, class: "svg-screw" }));

  const panels = Array.isArray(item.portPanels) ? item.portPanels : [];
  const mainPorts = panels[0]?.ports || [];
  const uplinkPorts = panels[1]?.ports || [];
  const swOpt = opticalFleetIdx?.available ? opticalFleetIdx.switchMap?.get(item.id) : null;
  const optPortMap = new Map();
  if (swOpt && Array.isArray(swOpt.ports)) {
    for (const op of swOpt.ports) {
      optPortMap.set(String(op.port || ""), op);
    }
  }

  // Draw 24 columns × 2 rows of main SFP28/SFP+/RJ45 cages on x=10..178
  const totalMain = Math.min(48, Math.max(24, mainPorts.length || 24));
  const cols = Math.ceil(totalMain / 2);
  const cellW = Math.min(6.4, 158 / cols);
  for (let idx = 0; idx < totalMain; idx += 1) {
    const p = mainPorts[idx];
    const col = Math.floor(idx / 2);
    const row = idx % 2;
    const x = 10 + col * (cellW + 0.7);
    const y = row === 0 ? 3.2 : 12.6;
    let cls = "led-idle";
    if (p) {
      const op = optPortMap.get(p.port);
      if (op?.verdict === "action_now") cls = "led-crit";
      else if (op?.verdict === "clean_or_replace" || p.state === "pending") cls = "led-warn";
      else if (p.state === "uplink" || Number(p.mtu) >= 9000) cls = "led-cyan";
      else if (p.state === "active") cls = "led-ok";
    }
    svg.appendChild(
      svgEl("rect", {
        x: x.toFixed(1),
        y: y.toFixed(1),
        width: Math.max(2.4, cellW - 0.5).toFixed(1),
        height: 7.4,
        rx: 0.9,
        class: `svg-port-cage ${cls}`,
      }),
    );
  }

  // QSFP28 100G cage block on right (x=184..229)
  const qCount = Math.min(8, Math.max(2, uplinkPorts.length || (item.plane === "oob208" ? 2 : 6)));
  const qCols = Math.ceil(qCount / 2);
  for (let q = 0; q < qCount; q += 1) {
    const up = uplinkPorts[q];
    const qc = Math.floor(q / 2);
    const qr = q % 2;
    const qx = 186 + qc * 10.5;
    const qy = qr === 0 ? 3.2 : 12.6;
    const qCls = up && (up.state === "uplink" || up.state === "active") ? "led-cyan" : "led-idle";
    svg.appendChild(
      svgEl("rect", {
        x: qx,
        y: qy,
        width: 8.8,
        height: 7.6,
        rx: 1.1,
        class: `svg-qsfp-cage ${qCls}`,
      }),
    );
  }
  return svg;
}

function buildSwitchRearSvg(item) {
  const svg = svgEl("svg", {
    class: "dcim-bezel-svg is-switch-svg",
    viewBox: "0 0 240 24",
    preserveAspectRatio: "none",
    "aria-hidden": "true",
  });
  svg.appendChild(svgEl("rect", { x: 0.5, y: 1.5, width: 6, height: 21, rx: 1.2, class: "svg-ear" }));
  svg.appendChild(svgEl("rect", { x: 233.5, y: 1.5, width: 6, height: 21, rx: 1.2, class: "svg-ear" }));
  // 4 hot-swap fan trays
  for (let f = 0; f < 4; f += 1) {
    const fx = 12 + f * 34;
    svg.appendChild(svgEl("rect", { x: fx, y: 3.5, width: 30, height: 17, rx: 1.6, class: "svg-fan-bay" }));
    svg.appendChild(svgEl("circle", { cx: fx + 15, cy: 12, r: 5.8, class: "svg-fan-ring" }));
    svg.appendChild(svgEl("circle", { cx: fx + 26, cy: 6.5, r: 1.3, class: "svg-led led-ok" }));
  }
  // 1+1 Redundant AC PSU modules
  for (let p = 0; p < 2; p += 1) {
    const px = 154 + p * 38;
    svg.appendChild(svgEl("rect", { x: px, y: 3.2, width: 34, height: 17.6, rx: 1.8, class: "svg-psu-bay" }));
    svg.appendChild(svgEl("rect", { x: px + 4, y: 7, width: 10, height: 10, rx: 1.2, class: "svg-c14-inlet" }));
    svg.appendChild(svgEl("rect", { x: px + 18, y: 9.5, width: 9, height: 4.5, rx: 1, class: "svg-psu-handle" }));
    svg.appendChild(svgEl("circle", { cx: px + 30, cy: 6.8, r: 1.5, class: "svg-led led-ok" }));
  }
  return svg;
}

function buildDriveBayFrontSvg(archetype, item, diskNode) {
  const drives = Array.isArray(diskNode?.drives) ? diskNode.drives : [];
  const disabledSet = new Set((item?.disabledBays || []).map((n) => Number(n)));

  if (archetype === "storage-60bay-4u") {
    const svg = svgEl("svg", {
      class: "dcim-bezel-svg is-4u-svg",
      viewBox: "0 0 240 84",
      preserveAspectRatio: "none",
      "aria-hidden": "true",
    });
    // Left & right billet slam-latch ears
    svg.appendChild(svgEl("rect", { x: 1, y: 2, width: 8, height: 80, rx: 1.8, class: "svg-ear" }));
    svg.appendChild(svgEl("rect", { x: 3, y: 18, width: 4, height: 48, rx: 1.2, class: "svg-latch" }));
    svg.appendChild(svgEl("rect", { x: 231, y: 2, width: 8, height: 80, rx: 1.8, class: "svg-ear" }));
    svg.appendChild(svgEl("rect", { x: 233, y: 18, width: 4, height: 48, rx: 1.2, class: "svg-latch" }));

    // 4 rows × 15 columns = 60 high-density drive cells
    const nonBoss = drives.filter((d) => !/boss|m\.2|boot/i.test(`${d.slot || ""} ${d.role || ""}`));
    const poolDrives = nonBoss.length >= 24 ? nonBoss : drives;
    for (let r = 0; r < 4; r += 1) {
      for (let c = 0; c < 15; c += 1) {
        const idx = r * 15 + c;
        const drv = poolDrives[idx];
        const cx = 13 + c * 14.2;
        const cy = 22 + r * 14.5;
        const ledCls = drv ? driveLedColorClass(drv.verdict) : "led-slate";
        svg.appendChild(
          svgEl("rect", {
            x: cx.toFixed(1),
            y: cy.toFixed(1),
            width: 12.2,
            height: 12.2,
            rx: 1.4,
            class: "svg-hdd-tray",
          }),
        );
        svg.appendChild(
          svgEl("rect", {
            x: (cx + 1.8).toFixed(1),
            y: (cy + 2).toFixed(1),
            width: 8.6,
            height: 2.3,
            rx: 0.8,
            class: `svg-led-bar ${ledCls}`,
          }),
        );
      }
    }
    return svg;
  }

  if (archetype === "server-24bay-2u") {
    const svg = svgEl("svg", {
      class: "dcim-bezel-svg is-2u-svg",
      viewBox: "0 0 240 44",
      preserveAspectRatio: "none",
      "aria-hidden": "true",
    });
    // Defs for diagonal blanking hatch on disabled PHY bay
    const defs = svgEl("defs");
    const pat = svgEl("pattern", {
      id: `hatch-${item.id}`,
      width: 4,
      height: 4,
      patternUnits: "userSpaceOnUse",
      patternTransform: "rotate(45)",
    });
    pat.appendChild(svgEl("line", { x1: 0, y1: 0, x2: 0, y2: 4, class: "svg-blank-hatch-line" }));
    defs.appendChild(pat);
    svg.appendChild(defs);

    svg.appendChild(svgEl("rect", { x: 1, y: 2, width: 6, height: 40, rx: 1.3, class: "svg-ear" }));
    svg.appendChild(svgEl("rect", { x: 233, y: 2, width: 6, height: 40, rx: 1.3, class: "svg-ear" }));

    const bySlot = new Map();
    const seqDrives = [];
    for (const d of drives) {
      if (/boss|m\.2/i.test(`${d.slot || ""} ${d.model || ""}`)) continue;
      const sn = extractSlotNumber(d.slot);
      if (sn !== null && sn >= 0 && sn < 24) bySlot.set(sn, d);
      seqDrives.push(d);
    }

    for (let s = 0; s < 24; s += 1) {
      const bx = 10 + s * 9.15;
      const isDisabled = disabledSet.has(s);
      const drv = bySlot.get(s) || (!bySlot.size ? seqDrives[s] : null);
      if (isDisabled) {
        svg.appendChild(
          svgEl("rect", {
            x: bx.toFixed(1),
            y: 18,
            width: 7.7,
            height: 22,
            rx: 1.1,
            fill: `url(#hatch-${item.id})`,
            class: "svg-hdd-blank",
          }),
        );
      } else {
        const ledCls = drv ? driveLedColorClass(drv.verdict) : "led-slate";
        svg.appendChild(
          svgEl("rect", {
            x: bx.toFixed(1),
            y: 18,
            width: 7.7,
            height: 22,
            rx: 1.1,
            class: "svg-hdd-tray",
          }),
        );
        svg.appendChild(
          svgEl("circle", {
            cx: (bx + 3.85).toFixed(1),
            cy: 21.8,
            r: 1.35,
            class: `svg-led ${ledCls}`,
          }),
        );
      }
    }
    return svg;
  }

  if (archetype === "server-12bay-2u") {
    const svg = svgEl("svg", {
      class: "dcim-bezel-svg is-2u-svg",
      viewBox: "0 0 240 44",
      preserveAspectRatio: "none",
      "aria-hidden": "true",
    });
    svg.appendChild(svgEl("rect", { x: 1, y: 2, width: 6, height: 40, rx: 1.3, class: "svg-ear" }));
    svg.appendChild(svgEl("rect", { x: 233, y: 2, width: 6, height: 40, rx: 1.3, class: "svg-ear" }));
    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 4; c += 1) {
        const idx = r * 4 + c;
        const drv = drives[idx];
        const bx = 11 + c * 54.5;
        const by = 18 + r * 7.8;
        const ledCls = drv ? driveLedColorClass(drv.verdict) : "led-slate";
        svg.appendChild(svgEl("rect", { x: bx, y: by, width: 51.5, height: 6.4, rx: 1.1, class: "svg-hdd-tray" }));
        svg.appendChild(svgEl("circle", { cx: bx + 47.5, cy: by + 3.2, r: 1.3, class: `svg-led ${ledCls}` }));
      }
    }
    return svg;
  }

  if (archetype === "blade-half-2u") {
    const svg = svgEl("svg", {
      class: "dcim-bezel-svg is-blade-svg",
      viewBox: "0 0 120 44",
      preserveAspectRatio: "none",
      "aria-hidden": "true",
    });
    svg.appendChild(svgEl("rect", { x: 1.5, y: 2, width: 4.5, height: 40, rx: 1.1, class: "svg-ear" }));
    // Perforated intake grille + 2 vertical NVMe carriers
    svg.appendChild(svgEl("rect", { x: 9, y: 20, width: 72, height: 19, rx: 1.6, class: "svg-vent-mesh" }));
    for (let b = 0; b < 2; b += 1) {
      const drv = drives[b];
      const ledCls = drv ? driveLedColorClass(drv.verdict) : "led-ok";
      const nx = 86 + b * 14;
      svg.appendChild(svgEl("rect", { x: nx, y: 19.5, width: 11.5, height: 20, rx: 1.2, class: "svg-nvme-tray" }));
      svg.appendChild(svgEl("circle", { cx: nx + 5.7, cy: 23.2, r: 1.3, class: `svg-led ${ledCls}` }));
    }
    return svg;
  }

  // Standard 2U Compute / Control / Gateway chassis
  const svg = svgEl("svg", {
    class: "dcim-bezel-svg is-2u-svg",
    viewBox: "0 0 240 44",
    preserveAspectRatio: "none",
    "aria-hidden": "true",
  });
  svg.appendChild(svgEl("rect", { x: 1, y: 2, width: 6, height: 40, rx: 1.3, class: "svg-ear" }));
  svg.appendChild(svgEl("rect", { x: 233, y: 2, width: 6, height: 40, rx: 1.3, class: "svg-ear" }));
  svg.appendChild(svgEl("rect", { x: 11, y: 20, width: 126, height: 19.5, rx: 1.8, class: "svg-vent-mesh" }));
  const bayCount = Math.min(8, Math.max(4, drives.length || 4));
  for (let b = 0; b < bayCount; b += 1) {
    const drv = drives[b];
    const ledCls = drv ? driveLedColorClass(drv.verdict) : "led-slate";
    const bx = 143 + b * 11;
    svg.appendChild(svgEl("rect", { x: bx, y: 19.5, width: 9.2, height: 20, rx: 1.1, class: "svg-nvme-tray" }));
    svg.appendChild(svgEl("circle", { cx: bx + 4.6, cy: 23, r: 1.25, class: `svg-led ${ledCls}` }));
  }
  return svg;
}

function buildGpu4uFrontSvg(archetype, diskNode, computeNode) {
  const svg = svgEl("svg", {
    class: "dcim-bezel-svg is-4u-svg",
    viewBox: "0 0 240 84",
    preserveAspectRatio: "none",
    "aria-hidden": "true",
  });
  svg.appendChild(svgEl("rect", { x: 1, y: 2, width: 7.5, height: 80, rx: 1.8, class: "svg-ear" }));
  svg.appendChild(svgEl("rect", { x: 231.5, y: 2, width: 7.5, height: 80, rx: 1.8, class: "svg-ear" }));

  const gpus = Array.isArray(computeNode?.gpus) ? computeNode.gpus : [];
  const drives = Array.isArray(diskNode?.drives) ? diskNode.drives : [];
  const nodeMode = computeNode?.nodeMode || "";

  if (archetype === "gpu-sxm-4u") {
    // Upper high-CFM hexagonal louver + 10 all-flash 2.5" NVMe/SSD bays
    svg.appendChild(svgEl("rect", { x: 12, y: 22, width: 118, height: 28, rx: 2, class: "svg-vent-mesh" }));
    const flashCount = Math.min(10, Math.max(8, drives.length || 10));
    for (let f = 0; f < flashCount; f += 1) {
      const drv = drives[f];
      const fx = 134 + f * 9.5;
      const dCls = drv ? driveLedColorClass(drv.verdict) : "led-ok";
      svg.appendChild(svgEl("rect", { x: fx, y: 22, width: 8, height: 28, rx: 1.1, class: "svg-nvme-tray" }));
      svg.appendChild(svgEl("circle", { cx: fx + 4, cy: 26, r: 1.25, class: `svg-led ${dCls}` }));
    }
    // Lower HGX SXM4 NVSwitch 8-GPU baseboard lightbar array
    svg.appendChild(svgEl("rect", { x: 12, y: 54, width: 216, height: 24, rx: 2.2, class: "svg-hgx-sled" }));
    for (let g = 0; g < 8; g += 1) {
      const slot = gpus[g];
      const gCls = gpuSlotColorClass(slot, nodeMode);
      const gx = 15.5 + g * 26.4;
      svg.appendChild(svgEl("rect", { x: gx, y: 57.5, width: 23.4, height: 17, rx: 1.6, class: "svg-sxm-module" }));
      svg.appendChild(
        svgEl("rect", { x: gx + 2.2, y: 60.2, width: 19, height: 3.2, rx: 1, class: `svg-led-bar ${gCls}` }),
      );
    }
    return svg;
  }

  // 4U 8-GPU Double-Width FHFL PCIe Server (e.g. 8×RTX 3090 / 8×PRO 6000)
  const nvmeBays = Math.min(4, Math.max(2, drives.length || 2));
  for (let b = 0; b < nvmeBays; b += 1) {
    const drv = drives[b];
    const dCls = drv ? driveLedColorClass(drv.verdict) : "led-ok";
    const by = 23 + b * 14;
    svg.appendChild(svgEl("rect", { x: 12, y: by, width: 28, height: 11.5, rx: 1.3, class: "svg-nvme-tray" }));
    svg.appendChild(svgEl("circle", { cx: 36, cy: by + 5.7, r: 1.3, class: `svg-led ${dCls}` }));
  }
  // 8 vertical double-width PCIe accelerator shrouds with live card lightbars
  for (let g = 0; g < 8; g += 1) {
    const slot = gpus[g];
    const gCls = gpuSlotColorClass(slot, nodeMode);
    const gx = 45 + g * 23;
    svg.appendChild(svgEl("rect", { x: gx, y: 22, width: 20.4, height: 56, rx: 1.8, class: "svg-gpu-blade" }));
    svg.appendChild(
      svgEl("rect", { x: gx + 8.4, y: 26, width: 3.6, height: 48, rx: 1.4, class: `svg-led-bar ${gCls}` }),
    );
  }
  return svg;
}

function buildNodeRearSvg(archetype, item, nodeTelem) {
  const uSpan = Math.max(1, (Number(item?.uEnd) || Number(item?.uStart) || 1) - (Number(item?.uStart) || 1) + 1);
  const isHalf = archetype === "blade-half-2u";
  const vw = isHalf ? 120 : 240;
  const vh = uSpan >= 4 ? 84 : 44;
  const svg = svgEl("svg", {
    class: `dcim-bezel-svg ${uSpan >= 4 ? "is-4u-svg" : "is-2u-svg"}`,
    viewBox: `0 0 ${vw} ${vh}`,
    preserveAspectRatio: "none",
    "aria-hidden": "true",
  });

  if (isHalf) {
    // Half-width blade rear: 2×10G SFP+ + RJ45 BMC + PSU edge
    svg.appendChild(svgEl("rect", { x: 6, y: 20, width: 44, height: 19, rx: 1.6, class: "svg-fan-bay" }));
    svg.appendChild(svgEl("rect", { x: 56, y: 23, width: 12, height: 12, rx: 1.2, class: "svg-rj45-bmc led-ok" }));
    for (let c = 0; c < 2; c += 1) {
      svg.appendChild(
        svgEl("rect", { x: 74 + c * 15, y: 24, width: 12, height: 11, rx: 1.1, class: "svg-port-cage led-ok" }),
      );
    }
    return svg;
  }

  // Fan exhaust wall on left
  const fanCount = uSpan >= 4 ? 4 : 3;
  const fanY = uSpan >= 4 ? 24 : 19;
  const fanH = uSpan >= 4 ? 54 : 21;
  for (let f = 0; f < fanCount; f += 1) {
    const fx = 10 + f * 30;
    svg.appendChild(svgEl("rect", { x: fx, y: fanY, width: 27, height: fanH, rx: 2, class: "svg-fan-bay" }));
    svg.appendChild(
      svgEl("circle", {
        cx: fx + 13.5,
        cy: fanY + fanH / 2,
        r: uSpan >= 4 ? 10 : 7.5,
        class: "svg-fan-ring",
      }),
    );
  }

  // BMC RJ45 + Optical SFP28/SFP+ cages in center-right
  const bmcOk = nodeTelem?.bmc_reachable !== false && !(nodeTelem?.bmc_health >= 2);
  const ioX = 10 + fanCount * 30 + 4;
  svg.appendChild(
    svgEl("rect", {
      x: ioX,
      y: fanY + 3,
      width: 12,
      height: 11,
      rx: 1.3,
      class: `svg-rj45-bmc ${bmcOk ? "led-ok" : "led-warn"}`,
    }),
  );

  const cables = [];
  for (const lk of item.links || []) {
    for (const cb of lk.cables || []) cables.push({ cb, lk });
  }
  const cMax = Math.min(4, Math.max(2, cables.length || 2));
  for (let i = 0; i < cMax; i += 1) {
    const entry = cables[i];
    const cx = ioX + 16 + (i % 2) * 14;
    const cy = fanY + 3 + Math.floor(i / 2) * 14;
    let cCls = "led-slate";
    if (entry) {
      if (entry.cb.status === "unplugged") cCls = "led-warn";
      else if (Number(entry.lk.mtu) >= 9000) cCls = "led-cyan";
      else cCls = "led-ok";
    }
    svg.appendChild(
      svgEl("rect", { x: cx, y: cy, width: 11.5, height: 10, rx: 1.1, class: `svg-port-cage ${cCls}` }),
    );
  }

  // Hot-swap Titanium CRPS PSU bank on right (4 PSUs for 4U GPU, 2 PSUs for 2U/storage)
  const defaultPsus = uSpan >= 4 && (archetype === "gpu-pcie-4u" || archetype === "gpu-sxm-4u") ? 4 : 2;
  const psuTotal = Math.min(4, Math.max(2, Number(nodeTelem?.psu_present) || defaultPsus));
  const psuHealthy =
    typeof nodeTelem?.psu_healthy === "number" ? nodeTelem.psu_healthy : psuTotal;
  const psuStartX = 178;
  if (psuTotal <= 2) {
    for (let p = 0; p < 2; p += 1) {
      const px = psuStartX + p * 28;
      const pOk = p < psuHealthy;
      svg.appendChild(svgEl("rect", { x: px, y: fanY, width: 25, height: fanH, rx: 1.8, class: "svg-psu-bay" }));
      svg.appendChild(svgEl("rect", { x: px + 4, y: fanY + 5, width: 9, height: 9, rx: 1, class: "svg-c14-inlet" }));
      svg.appendChild(
        svgEl("circle", { cx: px + 20, cy: fanY + 6, r: 1.6, class: `svg-led ${pOk ? "led-ok" : "led-warn"}` }),
      );
    }
  } else {
    for (let p = 0; p < 4; p += 1) {
      const px = psuStartX + (p % 2) * 28;
      const py = fanY + Math.floor(p / 2) * 28;
      const pOk = p < psuHealthy;
      svg.appendChild(svgEl("rect", { x: px, y: py, width: 25, height: 25, rx: 1.8, class: "svg-psu-bay" }));
      svg.appendChild(svgEl("rect", { x: px + 4, y: py + 5, width: 9, height: 8, rx: 1, class: "svg-c14-inlet" }));
      svg.appendChild(
        svgEl("circle", { cx: px + 20, cy: py + 6, r: 1.5, class: `svg-led ${pOk ? "led-ok" : "led-warn"}` }),
      );
    }
  }
  return svg;
}

/**
 * Render the 14U (or multi-U) Coupled Multi-Chassis Accelerator Assembly (`2U Head + 2×6U Expansion`).
 * Each sub-enclosure sits at its exact U-rows inside the parent slot grid with coupled titanium spine rails.
 */
function renderCompositeAssembly({
  slot,
  item,
  uStart,
  uEnd,
  health,
  nodeTelem,
  diskNode,
  computeNode,
  perspective,
  overlayMode,
  formatBandwidth,
  shortIp,
}) {
  const totalSpan = Math.max(1, uEnd - uStart + 1);
  slot.classList.add("is-composite-assembly");

  const shell = el("div", `dcim-composite-shell is-${perspective}`);
  shell.style.setProperty("--comp-u-span", String(totalSpan));

  const gpus = Array.isArray(computeNode?.gpus) ? computeNode.gpus : [];
  const drives = Array.isArray(diskNode?.drives) ? diskNode.drives : [];
  const nodeMode = computeNode?.nodeMode || "";
  const sortedEncs = [...(item.enclosures || [])].sort((a, b) => (b.uEnd || 0) - (a.uEnd || 0));

  for (const enc of sortedEncs) {
    const euStart = Number(enc.uStart) || uStart;
    const euEnd = Number(enc.uEnd) || euStart;
    const eSpan = Math.max(1, euEnd - euStart + 1);
    const rowStart = totalSpan - (euEnd - uStart);

    const encTelem = (enc.oobIp && nodeTelem?.enclosures?.[enc.oobIp]) || null;
    const bmcOk =
      encTelem && typeof encTelem.reachable === "boolean"
        ? encTelem.reachable && !(encTelem.health >= 2)
        : nodeTelem?.bmc_reachable !== false;
    const inletC =
      typeof encTelem?.inlet_temp_c === "number"
        ? encTelem.inlet_temp_c
        : enc.role === "head"
          ? nodeTelem?.inlet_temp_c
          : null;
    const therm = resolveThermalVisual(inletC, enc.role === "head" ? nodeTelem?.exhaust_temp_c : null);

    const modEl = el(
      "div",
      [
        "dcim-sub-chassis",
        `is-role-${enc.role || "expansion"}`,
        `is-u-${eSpan}`,
        overlayMode === "thermal" ? `is-thermal-lens ${therm.cssClass}` : "",
      ]
        .filter(Boolean)
        .join(" "),
    );
    modEl.style.gridRow = `${rowStart} / span ${eSpan}`;

    // Header micro-bar for this sub-chassis
    const bar = el("div", "dcim-sub-chassis__bar");
    const leftId = el("span", "dcim-sub-chassis__title");
    const dotTone =
      enc.role === "head"
        ? health.state === "critical"
          ? "down"
          : health.state === "warn" || health.state === "acked"
            ? "warn"
            : "up"
        : bmcOk
          ? "up"
          : "warn";
    leftId.appendChild(el("span", `dot ${dotTone}`));
    if (enc.role === "head") {
      leftId.appendChild(el("strong", "dcim-sub-chassis__host", item.shortName || item.name || item.id));
      leftId.appendChild(el("span", "dcim-sub-chassis__tag", "2U 主控"));
    } else {
      leftId.appendChild(
        el("span", "dcim-sub-chassis__ename", enc.shortLabel || enc.label || `${eSpan}U 扩展柜`),
      );
    }
    bar.appendChild(leftId);

    const rightMeta = el("span", "dcim-sub-chassis__meta");
    if (enc.role === "head") {
      const pwrTxt = formatWattsShort(nodeTelem?.power_watts);
      if (pwrTxt) {
        rightMeta.appendChild(el("span", "dcim-telem-chip is-power", pwrTxt));
      }
      const bw = formatBandwidth(item.links);
      if (bw) {
        rightMeta.appendChild(el("span", "rack-tag-bw", bw));
      }
    } else if (typeof inletC === "number") {
      rightMeta.appendChild(el("span", `dcim-telem-chip is-temp ${therm.cssClass}`, `${Math.round(inletC)}°C`));
    }
    if (enc.oobIp) {
      rightMeta.appendChild(
        el(
          "span",
          `dcim-bmc-pill ${bmcOk ? "is-ok" : "is-warn"}`,
          `BMC ${shortIp(enc.oobIp)}`,
        ),
      );
    }
    bar.appendChild(rightMeta);
    modEl.appendChild(bar);

    // Procedural SVG Bezel for Head (2U) vs Expansion Enclosure (6U)
    if (enc.role === "head") {
      if (perspective === "rear") {
        const svg = svgEl("svg", {
          class: "dcim-bezel-svg is-comp-head-svg",
          viewBox: "0 0 232 26",
          preserveAspectRatio: "none",
          "aria-hidden": "true",
        });
        // 2×2000W PSUs + 2×25G SFP28 + BMC .31 + PCIe Gen5 Umbilical Trunk Ports
        for (let f = 0; f < 3; f += 1) {
          svg.appendChild(svgEl("rect", { x: 6 + f * 24, y: 3, width: 21, height: 20, rx: 1.5, class: "svg-fan-bay" }));
        }
        // Umbilical host retimer ports
        for (let u = 0; u < 4; u += 1) {
          svg.appendChild(
            svgEl("rect", { x: 82 + u * 15, y: 5, width: 12, height: 16, rx: 1.3, class: "svg-umbilical-port" }),
          );
        }
        svg.appendChild(
          svgEl("rect", {
            x: 146,
            y: 7,
            width: 11,
            height: 12,
            rx: 1.2,
            class: `svg-rj45-bmc ${bmcOk ? "led-ok" : "led-warn"}`,
          }),
        );
        for (let c = 0; c < 2; c += 1) {
          svg.appendChild(
            svgEl("rect", { x: 160 + c * 13, y: 7, width: 11, height: 12, rx: 1.2, class: "svg-port-cage led-cyan" }),
          );
        }
        for (let p = 0; p < 2; p += 1) {
          svg.appendChild(svgEl("rect", { x: 189 + p * 20, y: 3, width: 18, height: 20, rx: 1.6, class: "svg-psu-bay" }));
          svg.appendChild(svgEl("circle", { cx: 203 + p * 20, cy: 7, r: 1.4, class: "svg-led led-ok" }));
        }
        modEl.appendChild(svg);
      } else {
        const svg = svgEl("svg", {
          class: "dcim-bezel-svg is-comp-head-svg",
          viewBox: "0 0 232 26",
          preserveAspectRatio: "none",
          "aria-hidden": "true",
        });
        svg.appendChild(svgEl("rect", { x: 6, y: 3.5, width: 124, height: 19, rx: 1.6, class: "svg-vent-mesh" }));
        const bayCount = Math.min(6, Math.max(5, drives.length || 5));
        for (let b = 0; b < bayCount; b += 1) {
          const drv = drives[b];
          const ledCls = drv ? driveLedColorClass(drv.verdict) : "led-ok";
          const bx = 136 + b * 15.2;
          svg.appendChild(svgEl("rect", { x: bx, y: 3.5, width: 13, height: 19, rx: 1.2, class: "svg-nvme-tray" }));
          svg.appendChild(svgEl("circle", { cx: bx + 6.5, cy: 7.5, r: 1.3, class: `svg-led ${ledCls}` }));
        }
        modEl.appendChild(svg);
      }
    } else {
      // 6U High-Density 8-PPU Expansion Enclosure (AB0611OG1)
      const [gStart, gEnd] = Array.isArray(enc.gpuRange) ? enc.gpuRange : [0, 7];
      const bladeCount = Math.max(1, gEnd - gStart + 1);
      if (perspective === "rear") {
        const svg = svgEl("svg", {
          class: "dcim-bezel-svg is-comp-exp-svg",
          viewBox: "0 0 232 92",
          preserveAspectRatio: "none",
          "aria-hidden": "true",
        });
        // 6 counter-rotating high-static-pressure axial fan modules (3×2)
        for (let r = 0; r < 2; r += 1) {
          for (let c = 0; c < 3; c += 1) {
            const fx = 8 + c * 46;
            const fy = 5 + r * 32;
            svg.appendChild(svgEl("rect", { x: fx, y: fy, width: 42, height: 28, rx: 2.2, class: "svg-fan-bay" }));
            svg.appendChild(svgEl("circle", { cx: fx + 21, cy: fy + 14, r: 10.5, class: "svg-fan-ring" }));
            svg.appendChild(svgEl("circle", { cx: fx + 37, cy: fy + 5.5, r: 1.4, class: "svg-led led-ok" }));
          }
        }
        // Umbilical PCIe fabric target connectors + BMC RJ45 on right
        for (let u = 0; u < 2; u += 1) {
          svg.appendChild(
            svgEl("rect", { x: 152 + u * 20, y: 7, width: 16, height: 24, rx: 1.8, class: "svg-umbilical-port" }),
          );
        }
        svg.appendChild(
          svgEl("rect", {
            x: 198,
            y: 11,
            width: 24,
            height: 18,
            rx: 1.8,
            class: `svg-rj45-bmc ${bmcOk ? "led-ok" : "led-warn"}`,
          }),
        );
        // Bottom 4×4000W N+N C20 Titanium PSU shelf
        const ePsuPres = Number(encTelem?.psu_present) || 4;
        const ePsuOk = typeof encTelem?.psu_healthy === "number" ? encTelem.psu_healthy : ePsuPres;
        for (let p = 0; p < 4; p += 1) {
          const px = 8 + p * 55.5;
          const pHealthy = p < ePsuOk;
          svg.appendChild(svgEl("rect", { x: px, y: 70, width: 51.5, height: 18, rx: 1.8, class: "svg-psu-bay" }));
          svg.appendChild(svgEl("rect", { x: px + 4, y: 74, width: 12, height: 10, rx: 1.1, class: "svg-c14-inlet" }));
          svg.appendChild(
            svgEl("circle", { cx: px + 46, cy: 79, r: 1.7, class: `svg-led ${pHealthy ? "led-ok" : "led-warn"}` }),
          );
        }
        modEl.appendChild(svg);
      } else {
        const svg = svgEl("svg", {
          class: "dcim-bezel-svg is-comp-exp-svg",
          viewBox: "0 0 232 92",
          preserveAspectRatio: "none",
          "aria-hidden": "true",
        });
        const bladeW = (216 - (bladeCount - 1) * 3.2) / bladeCount;
        let activeCount = 0;
        for (let i = 0; i < bladeCount; i += 1) {
          const gIdx = gStart + i;
          const slotData = gpus.find((g) => Number(g.index) === gIdx) || gpus[gIdx];
          const gCls = gpuSlotColorClass(slotData, nodeMode);
          if (gCls === "led-ok" || gCls === "led-cyan") activeCount += 1;
          const bx = 8 + i * (bladeW + 3.2);
          svg.appendChild(
            svgEl("rect", {
              x: bx.toFixed(1),
              y: 5,
              width: bladeW.toFixed(1),
              height: 61,
              rx: 2,
              class: "svg-gpu-blade",
            }),
          );
          // Brushed heatsink fins + vertical live HBM/compute lightbar
          svg.appendChild(
            svgEl("rect", {
              x: (bx + bladeW / 2 - 2).toFixed(1),
              y: 10,
              width: 4,
              height: 50,
              rx: 1.6,
              class: `svg-led-bar ${gCls}`,
            }),
          );
        }
        // Lower 4×4000W N+N Titanium PSU bay bank
        const ePsuPres = Number(encTelem?.psu_present) || 4;
        const ePsuOk = typeof encTelem?.psu_healthy === "number" ? encTelem.psu_healthy : ePsuPres;
        for (let p = 0; p < 4; p += 1) {
          const px = 8 + p * 55.5;
          const pHealthy = p < ePsuOk;
          svg.appendChild(svgEl("rect", { x: px, y: 71, width: 51.5, height: 16.5, rx: 1.8, class: "svg-psu-bay" }));
          svg.appendChild(svgEl("rect", { x: px + 5, y: 76.5, width: 22, height: 5.5, rx: 1.1, class: "svg-psu-handle" }));
          svg.appendChild(
            svgEl("circle", { cx: px + 45.5, cy: 79.2, r: 1.6, class: `svg-led ${pHealthy ? "led-ok" : "led-warn"}` }),
          );
        }
        modEl.appendChild(svg);

        const foot = el("div", "dcim-sub-chassis__foot");
        foot.appendChild(
          el(
            "span",
            "dcim-sub-chassis__spec",
            `${enc.model || "6U 加速扩展柜"} · ${enc.psuSpec || "4×4000W N+N"}`,
          ),
        );
        if (gpus.length > 0) {
          foot.appendChild(
            el("span", "dcim-sub-chassis__active", `在算 ${activeCount}/${bladeCount} 卡`),
          );
        }
        modEl.appendChild(foot);
      }
    }

    shell.appendChild(modEl);
  }

  // Inter-chassis PCIe Gen5 umbilical spine badge on left/right
  const spineTag = el(
    "div",
    "dcim-umbilical-badge",
    perspective === "rear"
      ? "PCIe Umbilical 互联背板 + 三路独立带外 BMC (.31 / .32 / .33)"
      : `${totalSpan}U 三框耦合加速总成 · 2U 主控 + 2×6U 扩展柜`,
  );
  shell.appendChild(spineTag);
  slot.appendChild(shell);
}

/**
 * Populate a proportional EIA-310 rack unit button with product-grade procedural faceplate + live telemetry.
 */
export function populateProportionalRackUnit({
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
  perspective = "front",
  overlayMode = "hardware",
  formatBandwidth,
  formatRate,
  shortIp,
  compactPortHint,
  compactSwitchTag,
}) {
  const span = Math.max(1, uEnd - uStart + 1);
  const isHalf = item.slotSide === "left" || item.slotSide === "right";
  const archetype = classifyChassisArchetype(item, kind, uRole, diskNode, computeNode);
  slot.dataset.archetype = archetype;

  const therm = resolveThermalVisual(nodeTelem?.inlet_temp_c, nodeTelem?.exhaust_temp_c);
  if (overlayMode === "thermal") {
    slot.classList.add("is-thermal-lens", therm.cssClass);
  }

  if (archetype === "composite-multi-enclosure") {
    renderCompositeAssembly({
      slot,
      item,
      uStart,
      uEnd,
      health,
      nodeTelem,
      diskNode,
      computeNode,
      perspective,
      overlayMode,
      formatBandwidth,
      shortIp,
    });
    return;
  }

  // 1U Switch Faceplate
  if (kind === "switch" || span === 1) {
    const svg =
      perspective === "rear"
        ? buildSwitchRearSvg(item)
        : buildSwitchFrontSvg(item, opticalFleetIdx);
    slot.appendChild(svg);

    const overlay = el("div", "rack-unit__line is-over-bezel");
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
    overlay.appendChild(leftPart);

    const rightPart = el("span", "rack-unit__tags");
    if (!isHalf) {
      rightPart.appendChild(el("span", `rack-role-tag is-${uRole}`, roleChipTxt));
      const bw = kind === "node" ? formatBandwidth(item.links) : compactSwitchTag(item);
      if (bw) rightPart.appendChild(el("span", "rack-tag-bw", bw));
    }
    overlay.appendChild(rightPart);
    slot.appendChild(overlay);
    return;
  }

  // 2U / 4U Server, Blade, Storage Vault, or GPU Chassis
  let svg = null;
  if (perspective === "rear") {
    svg = buildNodeRearSvg(archetype, item, nodeTelem);
  } else if (archetype === "gpu-sxm-4u" || archetype === "gpu-pcie-4u") {
    svg = buildGpu4uFrontSvg(archetype, diskNode, computeNode);
  } else {
    svg = buildDriveBayFrontSvg(archetype, item, diskNode);
  }
  if (svg) slot.appendChild(svg);

  const topLine = el("div", "rack-unit__line is-over-bezel");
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
  const bw = formatBandwidth(item.links);

  if (isHalf) {
    rightPart.appendChild(el("span", `rack-role-tag is-${uRole}`, "BLD"));
    topLine.appendChild(rightPart);
    slot.appendChild(topLine);

    const subLine = el("div", "rack-unit__sub is-over-bezel");
    if (overlayMode === "thermal" && therm.label) {
      subLine.appendChild(el("span", `dcim-telem-chip is-temp ${therm.cssClass}`, therm.label));
    } else if (item.ip) {
      subLine.appendChild(el("span", "rack-tag-mono", shortIp(item.ip)));
    }
    const pwr = formatWattsShort(nodeTelem?.power_watts);
    if (health.state === "critical" && health.shortBadge) {
      subLine.appendChild(el("span", `rack-mini-badge tone-${health.badgeTone}`, health.shortBadge));
    } else if (pwr) {
      subLine.appendChild(el("span", "dcim-telem-chip is-power", pwr));
    } else if (bw) {
      subLine.appendChild(el("span", "rack-tag-bw", bw));
    }
    slot.appendChild(subLine);
    return;
  }

  // Full-width 2U / 4U chassis
  const pwrTxt = formatWattsShort(nodeTelem?.power_watts);
  if (overlayMode === "thermal" && therm.label) {
    const deltaStr = therm.deltaC !== null ? ` · Δ${Math.round(therm.deltaC)}°` : "";
    rightPart.appendChild(el("span", `dcim-telem-chip is-temp ${therm.cssClass}`, `${therm.label}${deltaStr}`));
    if (pwrTxt) rightPart.appendChild(el("span", "dcim-telem-chip is-power", pwrTxt));
  } else {
    if (pwrTxt && span >= 4) {
      rightPart.appendChild(el("span", "dcim-telem-chip is-power", pwrTxt));
    }
    rightPart.appendChild(el("span", `rack-role-tag is-${uRole}`, roleChipTxt));
    if (bw) rightPart.appendChild(el("span", "rack-tag-bw", bw));
  }
  topLine.appendChild(rightPart);
  slot.appendChild(topLine);

  const subLine = el("div", "rack-unit__sub is-over-bezel");
  const hintParts = [compactPortHint(item, kind)];
  if (overlayMode !== "thermal" && therm.label) {
    hintParts.push(therm.label);
  }
  if (overlayMode !== "thermal" && pwrTxt && span < 4) {
    hintParts.push(pwrTxt);
  }
  subLine.appendChild(el("span", "rack-unit__hint", hintParts.filter(Boolean).join(" · ")));

  if (health.shortBadge) {
    subLine.appendChild(el("span", `rack-mini-badge tone-${health.badgeTone}`, health.shortBadge));
  } else if (health.hasRate && health.rxBps + health.txBps >= 1048576) {
    subLine.appendChild(el("span", "rack-mini-badge tone-accent", formatRate(health.rxBps + health.txBps)));
  }
  slot.appendChild(subLine);
}

/**
 * Draw live cross-rack SVG Bezier fiber & OOB patch arcs between the active/hovered entity and its peers.
 */
export function renderCrossRackPatchOverlay({
  gridEl,
  cfg,
  focusId,
  entityMap,
}) {
  if (!gridEl) return;
  const old = gridEl.querySelector(".infra-patch-svg");
  if (old) old.remove();
  if (!focusId || !entityMap?.has(focusId)) return;

  const gridRect = gridEl.getBoundingClientRect();
  if (!gridRect.width || !gridRect.height) return;

  const focusEntry = entityMap.get(focusId);
  const arcs = [];

  if (focusEntry.kind === "node") {
    const nd = focusEntry.item;
    for (const lk of nd.links || []) {
      for (const cb of lk.cables || []) {
        if (!cb.switchId) continue;
        arcs.push({
          fromId: nd.id,
          toId: cb.switchId,
          plane: lk.plane || "biz207",
          mtu: Number(lk.mtu) || 1500,
          speedGbps: Number(cb.speedGbps) || Number(lk.bandwidthGbps) || 10,
          unplugged: cb.status === "unplugged",
          label: `${cb.nic} ⟶ ${cb.switchPort}`,
        });
      }
    }
    if (nd.oobIp && nd.oobSwitchId) {
      arcs.push({
        fromId: nd.id,
        toId: nd.oobSwitchId,
        plane: "oob208",
        mtu: 1500,
        speedGbps: 1,
        unplugged: false,
        label: `BMC ${nd.oobIp.split(".").slice(-1)[0]}`,
      });
    }
  } else {
    const sw = focusEntry.item;
    for (const nd of cfg.nodes || []) {
      for (const lk of nd.links || []) {
        for (const cb of lk.cables || []) {
          if (cb.switchId === sw.id) {
            arcs.push({
              fromId: nd.id,
              toId: sw.id,
              plane: lk.plane || "biz207",
              mtu: Number(lk.mtu) || 1500,
              speedGbps: Number(cb.speedGbps) || 10,
              unplugged: cb.status === "unplugged",
              label: `${nd.id} ⟶ ${cb.switchPort}`,
            });
          }
        }
      }
      if (sw.plane === "oob208" && (nd.oobSwitchId === sw.id || (!nd.oobSwitchId && nd.oobIp))) {
        arcs.push({
          fromId: nd.id,
          toId: sw.id,
          plane: "oob208",
          mtu: 1500,
          speedGbps: 1,
          unplugged: false,
          label: `${nd.id} BMC`,
        });
      }
    }
  }

  if (arcs.length === 0) return;

  const svg = svgEl("svg", {
    class: "infra-patch-svg",
    viewBox: `0 0 ${Math.round(gridRect.width)} ${Math.round(gridRect.height)}`,
    "aria-hidden": "true",
  });

  // Deduplicate parallel dual-fiber pairs to slight vertical offsets so both fibers in a bond are visible
  const pairSeen = new Map();

  for (const arc of arcs) {
    const fromEl = gridEl.querySelector(`[data-entity-card="${CSS.escape(arc.fromId)}"]`);
    const toEl = gridEl.querySelector(`[data-entity-card="${CSS.escape(arc.toId)}"]`);
    if (!fromEl || !toEl) continue;

    const r1 = fromEl.getBoundingClientRect();
    const r2 = toEl.getBoundingClientRect();
    const pKey = `${arc.fromId}->${arc.toId}:${arc.plane}`;
    const idx = pairSeen.get(pKey) || 0;
    pairSeen.set(pKey, idx + 1);
    const offset = (idx - 0.5) * 5;

    const sameCol = Math.abs(r1.left - r2.left) < 24;
    let x1;
    let x2;
    if (sameCol) {
      x1 = r1.right - gridRect.left - 6;
      x2 = r2.right - gridRect.left - 6;
    } else if (r1.left < r2.left) {
      x1 = r1.right - gridRect.left - 4;
      x2 = r2.left - gridRect.left + 4;
    } else {
      x1 = r1.left - gridRect.left + 4;
      x2 = r2.right - gridRect.left - 4;
    }
    const y1 = r1.top + r1.height / 2 - gridRect.top + offset;
    const y2 = r2.top + r2.height / 2 - gridRect.top + offset;

    const dx = Math.abs(x2 - x1);
    const bow = sameCol ? 34 + idx * 9 : Math.max(36, dx * 0.36);
    const cx1 = sameCol ? x1 + bow : x1 + (x2 > x1 ? bow : -bow);
    const cx2 = sameCol ? x2 + bow : x2 + (x2 > x1 ? -bow : bow);
    const lift = sameCol ? 0 : -Math.min(48, 12 + dx * 0.05) + offset * 1.4;

    const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${cx1.toFixed(1)} ${(y1 + lift).toFixed(1)}, ${cx2.toFixed(1)} ${(y2 + lift).toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;

    let strokeCls = "patch-arc-biz";
    if (arc.unplugged) strokeCls = "patch-arc-pending";
    else if (arc.plane === "stor12" || arc.mtu >= 9000) strokeCls = "patch-arc-jumbo";
    else if (arc.plane === "oob208") strokeCls = "patch-arc-oob";
    else if (arc.speedGbps >= 25) strokeCls = "patch-arc-25g";

    svg.appendChild(svgEl("path", { d, class: `patch-arc ${strokeCls}` }));
    svg.appendChild(svgEl("circle", { cx: x1.toFixed(1), cy: y1.toFixed(1), r: 2.8, class: `patch-dot ${strokeCls}` }));
    svg.appendChild(svgEl("circle", { cx: x2.toFixed(1), cy: y2.toFixed(1), r: 2.8, class: `patch-dot ${strokeCls}` }));
  }

  gridEl.appendChild(svg);
}
