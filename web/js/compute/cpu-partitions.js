import { el, getUserDisplayParts } from "../cost/format.js?v=20261223v13";
import {
  buildQuickLaunchRow,
  formatScopedCores,
  getUserScopeUsage,
  ROOT_VOLUME_LABEL,
  stateDotTone,
} from "./state.js?v=20261223v13";

function buildPartitionEntries(stats) {
  const cpuRows = stats.hostRows.filter((r) => r.discrete.length === 0);
  if (cpuRows.length === 0) return { cpuRows, entries: [] };

  const rowById = new Map();
  for (const r of cpuRows) {
    for (const k of [r.nodeId, r.host?.nodeId, r.host?.id, r.host?.hostName]) {
      if (k && !rowById.has(k)) rowById.set(k, r);
    }
  }

  const schedParts = Array.isArray(stats.snap?.scheduler?.partitions) ? stats.snap.scheduler.partitions : [];
  const structuredEntries = [];
  for (const p of schedParts) {
    if (!p || !p.id) continue;
    const isGpuPart = p.kind === "gpu" || p.kind === "accelerator" || Number(p.totalGpus) > 0;
    if (isGpuPart) continue;
    const matchedRows = [];
    const seen = new Set();
    for (const nid of p.nodeIds || []) {
      const r = rowById.get(nid);
      if (r && !seen.has(r)) {
        seen.add(r);
        matchedRows.push(r);
      }
    }
    if (matchedRows.length === 0) continue;
    structuredEntries.push({
      pid: String(p.id),
      displayName: String(p.displayName || p.label || "").trim(),
      isDefault: Boolean(p.isDefault),
      isSubsetOf: p.isSubsetOf || null,
      partitionObj: p,
      rows: matchedRows,
    });
  }

  if (structuredEntries.length > 0) {
    structuredEntries.sort((a, b) => {
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      const maxMemA = Math.max(...a.rows.map((r) => r.totalMemGib || 0));
      const maxMemB = Math.max(...b.rows.map((r) => r.totalMemGib || 0));
      return maxMemB - maxMemA || b.rows.length - a.rows.length;
    });
    return { cpuRows, entries: structuredEntries };
  }

  const groupsMap = new Map();
  for (const r of cpuRows) {
    const pid = r.partitionId || "cpu";
    if (!groupsMap.has(pid)) groupsMap.set(pid, []);
    groupsMap.get(pid).push(r);
  }
  const fallbackEntries = [...groupsMap.entries()]
    .map(([pid, rows]) => ({
      pid,
      displayName: "",
      isDefault: pid === "cpu",
      isSubsetOf: null,
      partitionObj: null,
      rows,
    }))
    .sort((a, b) => {
      const maxMemA = Math.max(...a.rows.map((r) => r.totalMemGib || 0));
      const maxMemB = Math.max(...b.rows.map((r) => r.totalMemGib || 0));
      return maxMemB - maxMemA;
    });
  return { cpuRows, entries: fallbackEntries };
}

export function renderCpuPartitionsSection(stats, { cfg, filterMode, bindPersistentDetails, onLocateInfra, canLocateInfra }) {
  if (filterMode === "hold") return null;
  const { cpuRows, entries } = buildPartitionEntries(stats);
  if (cpuRows.length === 0 || entries.length === 0) return null;

  const sec = el("section", "compute-card");
  const head = el("div", "compute-sec-head");
  const titleWrap = el("div", "");
  titleWrap.appendChild(
    el("h3", "section-title", `CPU 计算分区（${entries.length} 个分区 · ${cpuRows.length} 台纯 CPU 节点）`),
  );
  titleWrap.appendChild(
    el(
      "p",
      "compute-sec-sub",
      "按真实 Slurm 分区拓扑展示队列可分配核数、节点物理可用内存与按分区节点精准切片的活跃用户。",
    ),
  );
  head.appendChild(titleWrap);
  sec.appendChild(head);

  const partGrid = el("div", "compute-cpu-part-grid");
  for (const entry of entries) {
    const { pid, rows, partitionObj, isSubsetOf } = entry;
    const onlineRows = rows.filter((r) => r.host.ok);
    const totalCores = onlineRows.reduce((s, r) => s + r.hostCores, 0);
    const physFreeCores = onlineRows.reduce((s, r) => s + r.freeCores, 0);
    const totalMemGib = onlineRows.reduce((s, r) => s + r.totalMemGib, 0);
    const freeMemGib = onlineRows.reduce((s, r) => s + r.freeMemGib, 0);
    const usedMemGib = Math.max(0, totalMemGib - freeMemGib);
    const memUsedPct = totalMemGib > 0 ? Math.round((usedMemGib / totalMemGib) * 100) : 0;

    const coreCounts = rows.map((r) => r.hostCores).filter((n) => n > 0);
    const minNodeCores = coreCounts.length ? Math.min(...coreCounts) : 0;
    const maxNodeCores = coreCounts.length ? Math.max(...coreCounts) : 0;
    const maxNodeMemGib = Math.max(0, ...rows.map((r) => r.totalMemGib || 0));

    let slurmAlloc = 0;
    let slurmIdle = 0;
    let slurmTotal = 0;
    let hasSlurm = false;
    if (partitionObj && typeof partitionObj.totalCores === "number" && partitionObj.totalCores > 0) {
      slurmAlloc = Number(partitionObj.allocCores) || 0;
      slurmIdle = Number(partitionObj.idleCores) || 0;
      slurmTotal = Number(partitionObj.totalCores) || 0;
      hasSlurm = true;
    } else {
      for (const r of onlineRows) {
        if (r.slurmInfo.allocCores !== null && r.slurmInfo.totalCores !== null) {
          slurmAlloc += r.slurmInfo.allocCores;
          slurmIdle +=
            typeof r.slurmInfo.idleCores === "number"
              ? r.slurmInfo.idleCores
              : Math.max(0, r.slurmInfo.totalCores - r.slurmInfo.allocCores);
          slurmTotal += r.slurmInfo.totalCores;
          hasSlurm = true;
        }
      }
    }
    const slurmFree = hasSlurm ? slurmIdle : null;
    const slurmAllocPct = hasSlurm && slurmTotal > 0 ? Math.round((slurmAlloc / slurmTotal) * 100) : 0;

    if (filterMode === "free" && physFreeCores < 4 && slurmFree !== null && slurmFree < 4) {
      continue;
    }

    const isHighMem = minNodeCores >= 200 || (maxNodeMemGib >= 512 && rows.length <= 4) || pid.includes("epyc") || pid.includes("bigmem");
    const rawDisp = entry.displayName && entry.displayName !== pid ? entry.displayName : "";
    const partTitle = rawDisp || (isHighMem ? "大内存计算分区" : "标准并行计算分区");
    const coreRangeSpec =
      minNodeCores > 0 && maxNodeCores > 0
        ? minNodeCores === maxNodeCores
          ? `${maxNodeCores} 核`
          : `${minNodeCores}–${maxNodeCores} 核`
        : "";
    const minNodeMemGib = rows.length ? Math.min(...rows.map((r) => r.totalMemGib || 0)) : 0;
    const fmtMemSpec = (g) => (g >= 950 ? "1 TB" : g > 0 ? `${Math.round(g)} GiB` : "");
    const memSpec =
      minNodeMemGib > 0 && maxNodeMemGib > 0
        ? Math.abs(maxNodeMemGib - minNodeMemGib) < 32
          ? `${fmtMemSpec(maxNodeMemGib)} 内存`
          : `${fmtMemSpec(minNodeMemGib)}–${fmtMemSpec(maxNodeMemGib)} 内存`
        : "";

    const relationNote = isSubsetOf
      ? `属于 -p ${isSubsetOf} 子集`
      : entries.some((o) => o.isSubsetOf === pid)
        ? `含全池 ${rows.length} 台节点`
        : "";
    const jobsNote =
      partitionObj && typeof partitionObj.runningJobs === "number"
        ? `运行 ${partitionObj.runningJobs} · 排队 ${partitionObj.pendingJobs || 0}`
        : "";

    const specSummary = [
      `${onlineRows.length}/${rows.length} 台在线`,
      coreRangeSpec ? `单机 ${coreRangeSpec}` : "",
      memSpec,
      relationNote,
      jobsNote,
    ]
      .filter(Boolean)
      .join(" · ");

    const pCard = el("article", `compute-part-card ${isHighMem ? "is-high-mem" : "is-std-cpu"}`);

    const pHead = el("div", "compute-host-head");
    const pTop = el("div", "compute-host-head-top");
    const pTitleRow = el("div", "compute-node-top");
    pTitleRow.appendChild(el("span", `dot ${onlineRows.length === rows.length ? "up" : "warn"}`));
    pTitleRow.appendChild(el("strong", "compute-node-title", partTitle));
    pTitleRow.appendChild(el("span", "compute-hw-chip", isHighMem ? "大内存并行架构" : "双路通用架构"));
    pTitleRow.appendChild(el("span", "compute-mini-tag", `-p ${pid}`));
    pTop.appendChild(pTitleRow);

    const launchRow = buildQuickLaunchRow(
      cfg,
      { host: { ok: onlineRows.length > 0, nodeId: "" }, discrete: [], partitionId: pid, isInferenceService: false },
      { forceEnableCpu: onlineRows.length > 0 },
    );
    if (launchRow) pTop.appendChild(launchRow);
    pHead.appendChild(pTop);

    const pMetaBar = el("div", "compute-host-meta-bar");
    pMetaBar.appendChild(el("span", "compute-mono-sub", specSummary));
    pHead.appendChild(pMetaBar);
    pCard.appendChild(pHead);

    const metricsBox = el("div", "compute-part-metrics-grid");

    const m1 = el("div", "compute-part-metric-tile");
    const m1Top = el("div", "compute-meter-meta");
    m1Top.appendChild(el("span", "", "队列可分配核数"));
    m1Top.appendChild(
      el(
        "strong",
        "compute-mono",
        hasSlurm ? `空闲 ${slurmFree} / ${slurmTotal} 核` : `物理余 ~${physFreeCores} / ${totalCores} 核`,
      ),
    );
    m1.appendChild(m1Top);
    const m1Bar = el("div", "cap-bar");
    const m1Pct = hasSlurm
      ? slurmAllocPct
      : totalCores > 0
        ? Math.round(((totalCores - physFreeCores) / totalCores) * 100)
        : 0;
    const m1Fill = el("div", `cap-fill ${m1Pct >= 92 ? "is-danger" : m1Pct >= 82 ? "is-warn" : ""}`.trim());
    m1Fill.style.width = `${Math.max(0, Math.min(100, m1Pct))}%`;
    m1Bar.appendChild(m1Fill);
    m1.appendChild(m1Bar);
    m1.appendChild(
      el(
        "div",
        "compute-mono-sub",
        hasSlurm
          ? `已分配 ${slurmAlloc} 核 (${slurmAllocPct}%) · 物理空闲 ~${physFreeCores} 核`
          : `总计 ${totalCores} 物理核心`,
      ),
    );
    metricsBox.appendChild(m1);

    const m2 = el("div", "compute-part-metric-tile");
    const m2Top = el("div", "compute-meter-meta");
    m2Top.appendChild(el("span", "", "节点物理可用内存"));
    m2Top.appendChild(el("strong", "compute-mono", `可用 ${freeMemGib.toFixed(0)} / ${totalMemGib.toFixed(0)} GiB`));
    m2.appendChild(m2Top);
    const m2Bar = el("div", "cap-bar");
    const m2Fill = el("div", `cap-fill ${memUsedPct >= 92 ? "is-danger" : memUsedPct >= 82 ? "is-warn" : ""}`.trim());
    m2Fill.style.width = `${Math.max(0, Math.min(100, memUsedPct))}%`;
    m2Bar.appendChild(m2Fill);
    m2.appendChild(m2Bar);
    m2.appendChild(el("div", "compute-mono-sub", `已用 ${usedMemGib.toFixed(0)} GiB (${memUsedPct}%)`));
    metricsBox.appendChild(m2);
    pCard.appendChild(metricsBox);

    // Zone 3: Strictly partition-scoped active users (pre-aggregated topUsers or hostUsage slice)
    const occStrip = el("div", "compute-occupant-strip");
    const scopedUsers = [];
    if (Array.isArray(partitionObj?.topUsers) && partitionObj.topUsers.length > 0) {
      for (const tu of partitionObj.topUsers) {
        const c = Number(tu.cpuCores) || 0;
        const m = Number(tu.memGib) || 0;
        if (c < 1 && m < 8) continue;
        scopedUsers.push({
          user: {
            userId: tu.account || tu.userKey,
            displayName: tu.displayName,
            user: tu.user,
            roleTag: tu.roleTag,
            tier: tu.tier,
          },
          cpuCores: c,
          memGib: m,
          scoped: true,
        });
      }
    } else {
      const partHostKeys = new Set();
      for (const r of rows) {
        const nh = r.host || {};
        for (const k of [nh.nodeId, nh.id, nh.hostName, nh.collectorHost]) {
          if (k) partHostKeys.add(k);
        }
      }
      for (const u of stats.users || []) {
        const usage = getUserScopeUsage(u, partHostKeys);
        if (!usage.matched || (usage.cpuCores < 1 && usage.memGib < 8)) continue;
        scopedUsers.push({ user: u, cpuCores: usage.cpuCores, memGib: usage.memGib, scoped: usage.scoped });
      }
      scopedUsers.sort((a, b) => b.cpuCores - a.cpuCores || b.memGib - a.memGib);
    }

    if (scopedUsers.length > 0) {
      const uChips = el("div", "compute-chip-wrap");
      for (const item of scopedUsers.slice(0, 5)) {
        const uparts = getUserDisplayParts(item.user);
        const chip = el(
          "span",
          "badge badge-neutral",
          `${uparts.pairedLabel} · ${formatScopedCores(item.cpuCores)}核 / ${Math.round(item.memGib)}G`,
        );
        chip.title = `仅统计 -p ${pid} 所属 ${rows.length} 台节点上的实时核数与内存`;
        uChips.appendChild(chip);
      }
      occStrip.appendChild(uChips);
    } else {
      occStrip.appendChild(el("span", "compute-occupant-idle", "当前无高负载作业进程"));
    }
    pCard.appendChild(occStrip);

    const sortedNodes = [...rows].sort((a, b) =>
      String(a.host.nodeId || a.host.id || "").localeCompare(String(b.host.nodeId || b.host.id || ""), "en", {
        numeric: true,
      }),
    );
    const anyNodeAlert = sortedNodes.some((r) => {
      if (!r.host.ok) return true;
      const maxDisk = Math.max(
        Number(r.host.diskUsedPct) || 0,
        ...(r.host.storageVolumes || []).map((v) => Number(v.usedPct) || 0),
      );
      return maxDisk >= 88;
    });

    const detailsEl = el("details", "compute-host-details");
    bindPersistentDetails(detailsEl, `cpu-part-${pid}`, anyNodeAlert);
    detailsEl.appendChild(
      el("summary", "compute-host-details-sum", `展开 ${rows.length} 台节点队列分配、物理负载与本地存储明细`),
    );

    const tblWrap = el("div", "compute-table-scroll");
    const tbl = el("table", "compute-table compute-compact-node-table");
    const thead = el("thead");
    const hr = el("tr");
    for (const col of ["节点", "队列已分配", "物理 CPU 利用率", "可用内存", "本地盘最高水位"]) {
      hr.appendChild(el("th", "", col));
    }
    thead.appendChild(hr);
    tbl.appendChild(thead);

    const tbody = el("tbody");
    for (const r of sortedNodes) {
      const nh = r.host;
      const nid = nh.nodeId || nh.id || nh.hostName;
      const tr = el("tr", "");

      const tdN = el("td", "");
      const nLine = el("div", "compute-node-top");
      nLine.appendChild(el("span", `dot ${stateDotTone(nh.state)}`.trim()));
      nLine.appendChild(el("strong", "compute-mono", nid));
      if (onLocateInfra && canLocateInfra && canLocateInfra(nid)) {
        const locBtn = el("button", "compute-inline-btn", "U位");
        locBtn.type = "button";
        locBtn.addEventListener("click", () => onLocateInfra(nid));
        nLine.appendChild(locBtn);
      }
      tdN.appendChild(nLine);
      tr.appendChild(tdN);

      const tdS = el("td", "compute-mono");
      tdS.textContent =
        r.slurmInfo.allocCores !== null && r.slurmInfo.totalCores !== null
          ? `${r.slurmInfo.allocCores}/${r.slurmInfo.totalCores} 核 (${r.slurmInfo.state || "online"})`
          : pid;
      tr.appendChild(tdS);

      const cpuPctNode = typeof nh.cpuUtilPct1m === "number" ? nh.cpuUtilPct1m : nh.cpuPct;
      const tdC = el("td", "compute-mono");
      tdC.textContent =
        typeof cpuPctNode === "number" ? `${cpuPctNode.toFixed(0)}% (余 ~${r.freeCores}/${r.hostCores} 核)` : "--";
      tr.appendChild(tdC);

      const tdM = el("td", "compute-mono");
      tdM.textContent = r.totalMemGib > 0 ? `${r.freeMemGib.toFixed(0)} / ${r.totalMemGib.toFixed(0)} GiB` : "--";
      tr.appendChild(tdM);

      const localVols = (nh.storageVolumes || []).filter((v) => v.mount !== "/" && v.label !== ROOT_VOLUME_LABEL);
      let topDiskLabel = typeof nh.diskUsedPct === "number" ? `/ (${nh.diskUsedPct.toFixed(0)}%)` : "--";
      let topDiskPct = Number(nh.diskUsedPct) || 0;
      for (const lv of localVols) {
        const vp = Number(lv.usedPct) || 0;
        if (vp >= topDiskPct) {
          topDiskPct = vp;
          topDiskLabel = `${lv.mount || lv.shortTitle || lv.label} (${vp.toFixed(0)}%)`;
        }
      }
      const tdD = el("td", "compute-mono");
      tdD.appendChild(el("span", topDiskPct >= 85 ? "badge badge-warn" : "compute-mono-sub", topDiskLabel));
      tr.appendChild(tdD);
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    tblWrap.appendChild(tbl);
    detailsEl.appendChild(tblWrap);
    pCard.appendChild(detailsEl);

    partGrid.appendChild(pCard);
  }

  if (partGrid.childNodes.length === 0) return null;
  sec.appendChild(partGrid);
  return sec;
}
