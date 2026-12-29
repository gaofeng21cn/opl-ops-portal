import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webDir = path.join(rootDir, "web");
const jsDir = path.join(webDir, "js");

function collectJsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectJsFiles(full));
    } else if (entry.name.endsWith(".js")) {
      out.push(full);
    }
  }
  return out.sort();
}

const jsFiles = collectJsFiles(jsDir);

assert.ok(jsFiles.length >= 6, "Expected modular web/js/*.js files");

for (const file of jsFiles) {
  execFileSync(process.execPath, ["--check", file], { stdio: "inherit" });
}

/**
 * Extract named ES module exports from a source file so static/dynamic import mismatches
 * (e.g. `import { missingFn } from "./format.js?v=..."`) fail immediately at CI / self-test time.
 */
function collectNamedExports(src) {
  const exported = new Set();
  for (const m of src.matchAll(/\bexport\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g)) {
    exported.add(m[1]);
  }
  for (const m of src.matchAll(/\bexport\s+(?:const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) {
    exported.add(m[1]);
  }
  for (const m of src.matchAll(/\bexport\s*\{([^}]+)\}/g)) {
    for (const part of m[1].split(",")) {
      const cleaned = part.trim();
      if (!cleaned) continue;
      const asMatch = cleaned.split(/\s+as\s+/);
      exported.add((asMatch[1] || asMatch[0]).trim());
    }
  }
  if (/\bexport\s+default\b/.test(src)) {
    exported.add("default");
  }
  return exported;
}

const exportsByFile = new Map();
const sourcesByFile = new Map();
for (const file of jsFiles) {
  const src = fs.readFileSync(file, "utf8");
  sourcesByFile.set(file, src);
  exportsByFile.set(file, collectNamedExports(src));
}

const assetVersions = new Set();
function resolveModuleSpecifier(file, spec) {
  assert.ok(
    spec.startsWith("./") || spec.startsWith("../"),
    `[${path.basename(file)}] External bare/CDN import forbidden in zero-dependency web UI: ${spec}`,
  );
  const [cleanSpec, rawQuery = ""] = spec.split("?");
  if (rawQuery) {
    const vParam = new URLSearchParams(rawQuery).get("v");
    if (vParam) assetVersions.add(vParam);
  }
  const targetPath = path.resolve(path.dirname(file), cleanSpec);
  assert.ok(
    exportsByFile.has(targetPath),
    `[${path.basename(file)}] Import target not found: ${spec} -> ${targetPath}`,
  );
  return targetPath;
}

let verifiedImports = 0;
let verifiedDynamicImports = 0;
for (const [file, src] of sourcesByFile.entries()) {
  for (const m of src.matchAll(/\bimport\s+([^;]+?)\s+from\s+["']([^"']+)["']/g)) {
    const clause = m[1].trim();
    const spec = m[2].trim();
    const targetPath = resolveModuleSpecifier(file, spec);
    const targetExports = exportsByFile.get(targetPath);

    const namedBlock = clause.match(/\{([^}]+)\}/);
    if (namedBlock) {
      for (const rawSym of namedBlock[1].split(",")) {
        const cleaned = rawSym.trim();
        if (!cleaned) continue;
        const importedName = cleaned.split(/\s+as\s+/)[0].trim();
        assert.ok(
          targetExports.has(importedName),
          `[${path.basename(file)}] Module '${spec}' does not export '${importedName}' (available: ${[...targetExports].join(", ")})`,
        );
        verifiedImports += 1;
      }
    }

    const prefixBeforeBrace = clause.split("{")[0].replace(/,\s*$/, "").trim();
    if (prefixBeforeBrace && !prefixBeforeBrace.startsWith("*")) {
      assert.ok(
        targetExports.has("default"),
        `[${path.basename(file)}] Module '${spec}' has no default export for '${prefixBeforeBrace}'`,
      );
      verifiedImports += 1;
    }
  }

  for (const m of src.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) {
    resolveModuleSpecifier(file, m[1].trim());
    verifiedDynamicImports += 1;
  }
}

const htmlFiles = fs
  .readdirSync(webDir)
  .filter((name) => name.endsWith(".html"))
  .sort()
  .map((name) => path.join(webDir, name));

const htmlIds = new Set();
let indexHtml = "";
let costHtml = "";
for (const htmlPath of htmlFiles) {
  const htmlSrc = fs.readFileSync(htmlPath, "utf8");
  if (path.basename(htmlPath) === "index.html") indexHtml = htmlSrc;
  if (path.basename(htmlPath) === "cost.html") costHtml = htmlSrc;
  for (const m of htmlSrc.matchAll(/\bid="([^"]+)"/g)) {
    htmlIds.add(m[1]);
  }
  for (const m of htmlSrc.matchAll(/\b(?:href|src)="web\/[^"?]+\?v=([^"&]+)"/g)) {
    assetVersions.add(m[1]);
  }
}

assert.equal(
  assetVersions.size,
  1,
  `Expected a single uniform ?v= asset cache version across web/*.html and web/js/*.js, found: ${[...assetVersions].join(", ")}`,
);

let verifiedDomIds = 0;
for (const [file, src] of sourcesByFile.entries()) {
  for (const m of src.matchAll(/\bdocument\.getElementById\(\s*["']([^"']+)["']\s*\)/g)) {
    const id = m[1];
    assert.ok(
      htmlIds.has(id),
      `[${path.basename(file)}] References missing DOM id="#${id}" in web/*.html`,
    );
    verifiedDomIds += 1;
  }
}

const tokensCss = fs.readFileSync(path.join(webDir, "styles", "opl-brand-tokens.css"), "utf8");
const wbCss = fs.readFileSync(path.join(webDir, "styles", "opl-workbench.css"), "utf8");
const costCss = fs.readFileSync(path.join(webDir, "styles", "cost.css"), "utf8");
const computeCss = fs.readFileSync(path.join(webDir, "styles", "compute.css"), "utf8");
const infraCss = fs.readFileSync(path.join(webDir, "styles", "infra.css"), "utf8");

assert.ok(indexHtml.includes("opl-wb-topbar"), "web/index.html must mount 48px .opl-wb-topbar chrome");
assert.ok(costHtml.includes("opl-wb-topbar"), "web/cost.html must mount 48px .opl-wb-topbar chrome");
assert.ok(costHtml.includes("web/styles/cost.css"), "web/cost.html must link dedicated cost.css");
assert.ok(!costHtml.includes("web/styles/infra.css") && !costHtml.includes("web/styles/compute.css"), "web/cost.html must not eagerly load infra.css or compute.css");
assert.ok(costCss.includes("subgrid") && computeCss.includes("subgrid") && infraCss.includes("subgrid"), "Modular CSS sheets must preserve Swiss-Grid subgrid rules");
assert.ok(tokensCss.includes("#0369a1") && tokensCss.includes("#38bdf8"), "Brand tokens must keep OPL Sky-Cobalt #0369a1/#38bdf8");
assert.ok(wbCss.includes("--opl-topbar-workbench-h"), "Workbench CSS must preserve 48px workbench height token");

const { compactVolumeLabel, parseStorageVolumeDisplay } = await import("../web/js/cost-ledger.js");

const s1 = parseStorageVolumeDisplay({
  id: "vol-pool-primary",
  mount: "/mnt/pool-primary",
  shortTitle: "主工作存储池 #1",
  fullTitle: "主工作存储池 #1",
  capacityLabel: "488.3 TiB",
  healthTag: "",
  poolRole: "ai_primary",
});
assert.equal(s1.fullLabel, "主工作存储池 #1 (488.3 TiB)");
assert.equal(s1.shortTitle, "主工作存储池 #1");
assert.equal(s1.mountPath, "/mnt/pool-primary");

const s2 = parseStorageVolumeDisplay("分析活跃存储池 #2 (1.50 PiB)", "/mnt/pool-secondary");
assert.equal(s2.fullLabel, "分析活跃存储池 #2 (1.50 PiB)");
assert.equal(compactVolumeLabel("分析活跃存储池 #2 (1.50 PiB)"), "分析活跃存储池 #2");

const z1 = parseStorageVolumeDisplay({
  id: "vol-archive-01",
  mount: "/mnt/archive-01",
  shortTitle: "冷归档池 #1",
  fullTitle: "冷归档池 #1",
  capacityLabel: "600 TiB",
  healthTag: "pool1:DEGRADED",
  poolRole: "cold_archive",
});
assert.equal(z1.fullLabel, "冷归档池 #1 (600 TiB)");
assert.equal(z1.mountPath, "/mnt/archive-01");
assert.equal(z1.healthTag, "pool1 降级维保");

const r6 = parseStorageVolumeDisplay({
  id: "vol-archive-group",
  mount: "/mnt/archive-group",
  shortTitle: "分布式归档组",
  fullTitle: "分布式归档组",
  capacityLabel: "1.20 PiB",
  healthTag: "",
  onlineNodes: 6,
  totalNodes: 6,
  poolRole: "cold_archive",
});
assert.equal(r6.fullLabel, "分布式归档组 (1.20 PiB)");
assert.equal(r6.mountPath, "/mnt/archive-group");
assert.equal(r6.onlineTag, "6/6 台在线");

const lv = parseStorageVolumeDisplay("gpu-node-01:/scratch");
assert.equal(lv.fullLabel, "本地盘 · gpu-node-01 (/scratch)");
assert.equal(lv.shortTitle, "本地盘 · gpu-node-01");

const { analyzeCluster, dedupeVolumes } = await import("../web/js/compute/state.js");
const v2Fixture = JSON.parse(
  fs.readFileSync(path.join(rootDir, "tests", "fixtures", "compute-snapshot.v2.json"), "utf8"),
);
const clusterState = analyzeCluster(v2Fixture, {}, "bob");
assert.equal(clusterState.slurmTotalCores, 352);
assert.equal(clusterState.slurmFreeCores, 224);
assert.equal(clusterState.dispatchCardsTotal, 4);
assert.equal(clusterState.dispatchCardsFree, 2);
assert.equal(clusterState.dispatchCardsHold, 1);
assert.equal(clusterState.mySummary.holdCards, 1);
const volState = dedupeVolumes(v2Fixture);
assert.equal(volState.writableVols.length, 1);

const { resolveStorageCapacityState, normalizeStorageGuidance } = await import("../web/js/compute/storage-panel.js");
assert.equal(resolveStorageCapacityState({ poolRole: "ai_primary", usedPct: 28.0 }), "healthy");
assert.equal(resolveStorageCapacityState({ poolRole: "bio_active", usedPct: 65.1 }), "healthy");
assert.equal(resolveStorageCapacityState({ poolRole: "bio_active", usedPct: 78.0 }), "elevated");
assert.equal(resolveStorageCapacityState({ poolRole: "bio_active", usedPct: 86.0 }), "high_watermark");
assert.equal(resolveStorageCapacityState({ poolRole: "ai_primary", usedPct: 52.0, nearFullOsds: 1 }), "high_watermark");
assert.equal(resolveStorageCapacityState({ poolRole: "bio_active", usedPct: 93.0 }), "critical");
assert.equal(resolveStorageCapacityState({ poolRole: "cold_archive", readOnly: true, usedPct: 98.0 }), "readonly");
assert.equal(
  resolveStorageCapacityState({ poolRole: "bio_active", usedPct: 65.1, capacityState: "high_watermark" }),
  "high_watermark",
);
const bioOkGuidance = normalizeStorageGuidance(
  { poolRole: "bio_active", usedPct: 65.1, missionSummary: "Dedicated bioinformatics pool." },
  "healthy",
);
assert.equal(bioOkGuidance, "Dedicated bioinformatics pool.");
const bioHwGuidance = normalizeStorageGuidance(
  { poolRole: "bio_active", usedPct: 86.0, missionSummary: "Dedicated bioinformatics pool." },
  "high_watermark",
);
assert.ok(bioHwGuidance.includes("高水位限写") && !bioHwGuidance.includes("优先存放"), bioHwGuidance);

const {
  buildServerCohorts,
  classifyDriveHardwareTier,
  classifyNodeDomain,
  computeDiskFleetSig,
  indexDiskFleet,
  isHotspareDrive,
  partitionNodeDriveLanes,
} = await import("../web/js/infra/disk-fleet-panel.js");
const diskIdx = indexDiskFleet({
  ok: true,
  available: true,
  collected_at: "2026-12-22T12:00:00Z",
  snapshot: {
    schemaVersion: 1,
    collectedAt: "2026-12-22T12:00:00Z",
    cadence: { interval: "weekly", scheduleLabel: "每周一 08:30 自动巡检" },
    summary: {
      nodesTotal: 2,
      nodesScanned: 2,
      drivesTotal: 5,
      replaceNowCount: 1,
      replacePreventiveCount: 1,
      watchCount: 0,
      healthyCount: 3,
      unacknowledgedActionCount: 0,
      deltaCount: 1,
    },
    actionQueue: [
      {
        nodeId: "stor-cold-06",
        driveId: "stor-cold-06:Slot 1",
        slot: "Slot 1",
        verdict: "replace_now",
        verdictLabel: "立即更换",
        reasons: ["Pending uncorrectable sectors: 28"],
      },
    ],
    nodes: [
      {
        id: "stor-cold-06",
        group: "grp-cold",
        worstVerdict: "replace_now",
        counts: { total: 5, replaceNow: 1, replacePreventive: 1, watch: 0, healthy: 3 },
        drives: [
          {
            id: "stor-cold-06:BOSS M.2 Slot 0",
            slot: "BOSS M.2 Slot 0",
            device: "iDRAC:DELLBOSS",
            media: "SSD",
            capacityLabel: "480 GB",
            role: "DELLBOSS M.2 RAID1 系统盘 (/)",
            verdict: "healthy",
            verdictLabel: "健康在役",
          },
          {
            id: "stor-cold-06:NVMe 0",
            slot: "NVMe 0",
            device: "/dev/nvme0n1",
            media: "NVMe",
            capacityLabel: "1.92 TB",
            role: "高速缓存 (/cache)",
            verdict: "healthy",
            verdictLabel: "健康在役",
          },
          {
            id: "stor-cold-06:Disk sdb",
            slot: "Disk sdb",
            device: "/dev/sdb",
            media: "SSD",
            capacityLabel: "960 GB",
            role: "热数据 SSD",
            verdict: "healthy",
            verdictLabel: "健康在役",
          },
          {
            id: "stor-cold-06:Slot 0",
            slot: "Slot 0",
            device: "megaraid,0",
            media: "HDD",
            capacityLabel: "12 TB",
            role: "RAID 全局热备盘 (Global)",
            verdict: "healthy",
            verdictLabel: "健康在役",
          },
          {
            id: "stor-cold-06:Slot 1",
            slot: "Slot 1",
            device: "megaraid,1",
            media: "HDD",
            capacityLabel: "12 TB",
            verdict: "replace_now",
            verdictLabel: "立即更换",
          },
          {
            id: "stor-cold-06:Slot 23",
            slot: "Slot 23",
            device: "空盘位",
            media: "BAY",
            capacityLabel: "12 TB 槽位",
            verdict: "replace_preventive",
            verdictLabel: "待补热备盘",
          },
        ],
      },
    ],
  },
});
assert.equal(diskIdx.available, true);
assert.equal(diskIdx.driveMap.size, 6);
assert.deepEqual(diskIdx.tierTotals, { BOSS: 1, NVMe: 1, SSD: 1, HDD: 2 });
assert.ok(computeDiskFleetSig({ available: true, snapshot: { summary: { drivesTotal: 5 } } }).includes("|5|"));
assert.notEqual(
  computeDiskFleetSig({
    available: true,
    snapshot: { summary: { drivesTotal: 5 }, actionQueue: [{ driveId: "n1:Slot 1", serial: "OLD_SN", verdict: "replace_now" }] },
  }),
  computeDiskFleetSig({
    available: true,
    snapshot: { summary: { drivesTotal: 5 }, actionQueue: [{ driveId: "n1:Slot 4", serial: "NEW_SN", verdict: "replace_now" }] },
  }),
  "computeDiskFleetSig must invalidate when actionQueue slot/serial updates even if summary counts stay equal",
);
assert.ok(
  infraCss.includes("repeat(var(--rack-cols, 6), minmax(194px, 1fr))") &&
    infraCss.includes(".infra-workspace.is-racks-mode"),
  "infra.css must keep single-row non-wrapping 6-rack grid and bottom inspector racks-mode layout",
);

// Verify generic 3-domain / multi-family server cohort taxonomy & 4-tier intra-chassis lane partitioning
assert.equal(classifyNodeDomain({ id: "stor-cold-06", group: "grp-cold" }), "storage");
assert.equal(classifyNodeDomain({ id: "gpu-node-01", group: "grp-gpu" }), "compute");
assert.equal(
  classifyNodeDomain({ id: "ops-mgt-01", group: "grp-ctrl", role: "控制面主节点 (FreeIPA / Slurm 主控 / 密库 HA)" }),
  "control",
);
assert.equal(
  classifyNodeDomain({ id: "svc-edge-01", group: "grp-ctrl", role: "登录门户与实时监控中心" }),
  "control",
);

const testCohorts = buildServerCohorts(
  [
    { id: "stor-jbod-01", group: "grp-jbod", role: "60 盘高密 ZFS 冷池", counts: { total: 60 } },
    { id: "stor-poola-01", group: "grp-dist", role: "分布式存储池 A 节点", counts: { total: 56 } },
    { id: "stor-poola-02", group: "grp-dist", role: "分布式存储池 A 节点", counts: { total: 56 } },
    { id: "stor-poolb-01", group: "grp-dist", role: "分布式存储池 B 节点", counts: { total: 28 } },
    { id: "stor-poolb-02", group: "grp-dist", role: "分布式存储池 B 节点", counts: { total: 28 } },
    { id: "gpu-node-01", group: "grp-gpu", role: "GPU 加速计算节点", counts: { total: 10 } },
    { id: "cpu-bigmem-01", group: "grp-cpu", role: "大内存 CPU 计算节点", counts: { total: 10 } },
    { id: "cpu-bigmem-02", group: "grp-cpu", role: "大内存 CPU 计算节点", counts: { total: 10 } },
    { id: "cpu-blade-01", group: "grp-cpu", role: "高密刀片 CPU 计算节点", counts: { total: 2 } },
    { id: "cpu-blade-02", group: "grp-cpu", role: "高密刀片 CPU 计算节点", counts: { total: 2 } },
    { id: "cpu-blade-03", group: "grp-cpu", role: "高密刀片 CPU 计算节点", counts: { total: 2 } },
    { id: "cpu-blade-04", group: "grp-cpu", role: "高密刀片 CPU 计算节点", counts: { total: 2 } },
    { id: "ops-ctrl-01", group: "grp-ctrl", role: "控制面主节点 (Slurm 主控 HA)", counts: { total: 4 } },
  ],
  [
    { id: "grp-ctrl", title: "控制高可用与边界网关", shortTitle: "控制与边界" },
    { id: "grp-gpu", title: "GPU 加速计算池", shortTitle: "GPU 算力" },
    { id: "grp-cpu", title: "并行 CPU 计算池", shortTitle: "CPU 算力" },
    { id: "grp-dist", title: "分布式存储集群", shortTitle: "分布式存储" },
    { id: "grp-jbod", title: "高密 ZFS 冷归档池", shortTitle: "ZFS 冷池" },
  ],
);
assert.deepEqual(
  testCohorts.map((c) => [c.domain, c.id, c.gridCols]),
  [
    ["storage", "grp-jbod", "single"],
    ["storage", "grp-dist:stor-poola", "single"],
    ["storage", "grp-dist:stor-poolb", "pair"],
    ["compute", "grp-gpu", "triple"],
    ["compute", "grp-cpu:cpu-bigmem", "pair"],
    ["compute", "grp-cpu:cpu-blade", "quad"],
    ["control", "grp-ctrl", "triple"],
  ],
);

const sampleNode = diskIdx.nodeMap.get("stor-cold-06");
const lanes = partitionNodeDriveLanes(sampleNode.drives);
assert.deepEqual(
  lanes.map((l) => l.tierId),
  ["BOSS", "NVMe", "SSD", "HDD"],
);
assert.equal(lanes[0].physicalCount, 1);
assert.equal(lanes[3].physicalCount, 2);
assert.equal(lanes[3].hotspareCount, 1);
assert.equal(lanes[3].emptyBayCount, 1);
assert.equal(classifyDriveHardwareTier(sampleNode.drives[0]), "BOSS");
assert.equal(isHotspareDrive(sampleNode.drives[3]), true);

// Verify Swiss Switch Patch-Panel transceiver classification, chassis role tiering, inventory & optical DOM indexing
const {
  canonicalizeSwitchPortKey,
  classifyPortTransceiver,
  classifySwitchChassisRole,
  computeOpticalFleetSig,
  indexOpticalFleet,
  summarizeWiringInventory,
} = await import("../web/js/infra/wiring-panel.js");

assert.equal(classifyPortTransceiver({ port: "C49", speedGbps: 100 }, { plane: "biz207" }), "QSFP28");
assert.equal(classifyPortTransceiver({ port: "eth-0-17", speedGbps: 25, mtu: 9000 }, { plane: "stor12" }), "SFP28");
assert.equal(classifyPortTransceiver({ port: "Ten-GE1/0/1", speedGbps: 10 }, { plane: "biz207" }), "SFP_PLUS");
assert.equal(classifyPortTransceiver({ port: "GE-01", speedGbps: 1 }, { plane: "oob208" }), "RJ45");

assert.equal(
  classifySwitchChassisRole({ id: "sw-core-main", plane: "biz207", supportedPlanes: ["biz207", "stor12"] }, 0),
  "core",
);
assert.equal(
  classifySwitchChassisRole({ id: "sw-stack-01", plane: "biz207", role: "万兆跨框堆叠成员 1 (IRF-1)" }, 1),
  "stack",
);
assert.equal(
  classifySwitchChassisRole({ id: "sw-oob-01", plane: "oob208", role: "1GbE 带外 BMC 管理交换机" }, 2),
  "oob",
);

const wiringInv = summarizeWiringInventory(
  {
    interSwitchLabel: "2×100G LACP",
    switches: [
      {
        id: "sw-core-main",
        plane: "biz207",
        supportedPlanes: ["biz207", "stor12"],
        uplinks: [{ bandwidthGbps: 200, bottleneck: false }],
        portPanels: [
          {
            label: "25G SFP28",
            dualRowOddEven: true,
            ports: [
              { port: "eth-0-1", short: "01", speedGbps: 25, plane: "stor12", mtu: 9000, state: "active" },
              { port: "eth-0-2", short: "02", speedGbps: 25, plane: "biz207", state: "pending" },
            ],
          },
          {
            label: "100G QSFP28",
            ports: [{ port: "eth-0-55", short: "C55", speedGbps: 100, plane: "uplink", state: "uplink" }],
          },
        ],
      },
      {
        id: "sw-oob-01",
        plane: "oob208",
        portPanels: [
          {
            label: "1G RJ45",
            ports: [
              { port: "GE-01", short: "01", speedGbps: 1, plane: "oob208", state: "active" },
              { port: "GE-02", short: "02", speedGbps: 1, plane: "idle", state: "idle" },
            ],
          },
        ],
      },
    ],
    nodes: [
      {
        id: "stor-node-01",
        oobIp: "bmc-01",
        links: [
          {
            ifName: "bond0",
            plane: "stor12",
            mtu: 9000,
            bandwidthGbps: 50,
            cables: [
              { nic: "ens1f0", switchId: "sw-core-main", switchPort: "eth-0-1", speedGbps: 25 },
              { nic: "ens1f1", switchId: "sw-core-main", switchPort: "eth-0-2", speedGbps: 25, status: "unplugged" },
            ],
          },
        ],
      },
    ],
  },
  { totals: { rx_bps: 1250000000, tx_bps: 750000000, bonds_degraded: 0 }, nodes: { "stor-node-01": { bmc_reachable: true } } },
);
assert.equal(wiringInv.switchesTotal, 2);
assert.equal(wiringInv.portsTotal, 5);
assert.equal(wiringInv.portsActive, 3);
assert.equal(wiringInv.portsPending, 1);
assert.equal(wiringInv.portsJumbo, 1);
assert.deepEqual(wiringInv.byTransceiver.QSFP28, { active: 1, total: 1 });
assert.deepEqual(wiringInv.byTransceiver.SFP28, { active: 1, total: 2 });
assert.deepEqual(wiringInv.byTransceiver.RJ45, { active: 1, total: 2 });
assert.equal(wiringInv.fibersActive, 1);
assert.equal(wiringInv.fibersPending, 1);
assert.equal(wiringInv.jumboBonds, 1);
assert.equal(wiringInv.interSwitchGbps, 200);
assert.equal(wiringInv.bmcOnline, 1);

assert.equal(canonicalizeSwitchPortKey("Ten-GE 2/0/18 (agg18)"), "2/0/18");
assert.equal(canonicalizeSwitchPortKey("HundredGigE1/0/49"), "1/0/49");
assert.equal(canonicalizeSwitchPortKey("eth-0-55"), "eth-0-55");

const optIdx = indexOpticalFleet({
  ok: true,
  available: true,
  collected_at: "2026-12-22T12:05:00Z",
  snapshot: {
    schemaVersion: 1,
    collectedAt: "2026-12-22T12:05:00Z",
    summary: {
      switchesTotal: 2,
      switchesDirectCount: 1,
      switchesPeerMirrorCount: 1,
      linksTotal: 2,
      actionNowCount: 1,
      cleanOrReplaceCount: 0,
      watchCount: 0,
      healthyCount: 1,
      aocExemptCount: 1,
      unacknowledgedActionCount: 0,
      deltaCount: 0,
      byMedia: { optical: 1, aoc: 1, dac: 0, pending: 0 },
    },
    switches: [
      {
        id: "sw-core-main",
        coverageMode: "direct",
        ports: [
          {
            port: "eth-0-55",
            canonicalPort: "eth-0-55",
            mediaKind: "AOC",
            rxDbm: -0.47,
            txExemption: "aoc_no_tx_mpd",
            verdict: "healthy",
          },
        ],
      },
      {
        id: "sw-stack-02",
        coverageMode: "peer_mirror",
        ports: [
          {
            port: "2/0/18",
            canonicalPort: "2/0/18",
            mediaKind: "OPTICAL",
            peerRxDbm: -11.09,
            verdict: "action_now",
          },
        ],
      },
    ],
    links: [
      {
        id: "gpu-node-01:ens2f1",
        nodeId: "gpu-node-01",
        nic: "ens2f1",
        switchId: "sw-stack-02",
        switchPort: "Ten-GE 2/0/18",
        canonicalSwitchPort: "2/0/18",
        mediaKind: "OPTICAL",
        hostRxDbm: -11.09,
        legSkewDb: 8.79,
        verdict: "action_now",
        acknowledged: true,
      },
    ],
  },
});
assert.equal(optIdx.available, true);
assert.equal(optIdx.getSwitchPort("sw-stack-02", "Ten-GE 2/0/18")?.peerRxDbm, -11.09);
assert.equal(optIdx.getLink("", "", "sw-stack-02", "2/0/18")?.nodeId, "gpu-node-01");
assert.ok(computeOpticalFleetSig({ available: true, snapshot: { summary: { linksTotal: 2 } } }).includes("|2|"));

const { formatMetricValue, formatRelativeRemaining, resolveThresholdLevel } = await import(
  "../web/js/metrics/formatters.js"
);
assert.equal(formatMetricValue(1024 ** 3 * 2.5, "Bps"), "2.50 GiB/s");
assert.equal(formatMetricValue(1024 ** 2 * 12.5, "bytes"), "12.5 MiB");
assert.equal(formatMetricValue(0.0125, "s"), "12.5 ms");
assert.equal(formatMetricValue(1250, "iops"), "1.25k IOPS");
assert.equal(formatMetricValue(85.2, "percent"), "85.2%");
assert.equal(formatMetricValue(63.4, "celsius"), "63.4 °C");
assert.equal(resolveThresholdLevel(92, [], "percent", "Pool"), "danger");
assert.equal(resolveThresholdLevel(83, [], "percent", "Pool"), "warn");
assert.equal(resolveThresholdLevel(42, [], "percent", "Pool"), "");
assert.ok(formatRelativeRemaining(new Date(Date.now() + 7200 * 1000).toISOString()).startsWith("剩余 "));

console.log(
  JSON.stringify({
    ok: true,
    checkedJsModules: jsFiles.length,
    verifiedImports,
    verifiedDynamicImports,
    verifiedDomIds,
    assetVersion: [...assetVersions][0],
  }),
);
