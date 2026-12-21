import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webDir = path.join(rootDir, "web");
const jsDir = path.join(webDir, "js");

const jsFiles = fs
  .readdirSync(jsDir)
  .filter((name) => name.endsWith(".js"))
  .sort()
  .map((name) => path.join(jsDir, name));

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

const s1 = parseStorageVolumeDisplay("icfs1p AI 主工作池 (698.5 TiB · vendor-a)", "/pool/icfs1p");
assert.equal(s1.fullLabel, "ICFS #1 AI区 (698.5 TiB)");
assert.equal(s1.shortTitle, "ICFS #1 AI区");
assert.equal(s1.mountPath, "/pool/icfs1p");

const s2 = parseStorageVolumeDisplay("icfs2p 基因/ARGO 活跃池 (1.79 PiB)", "/pool/icfs2p");
assert.equal(s2.fullLabel, "ICFS #2 基因区 (1.79 PiB)");
assert.equal(compactVolumeLabel("icfs2p 基因/ARGO 活跃池 (1.79 PiB)"), "ICFS #2 基因区");

const z1 = parseStorageVolumeDisplay("ZFS 冷归档库 #1 (node84 · 666T) [dg6:DEGRADED]", "stor-arch-z01");
assert.equal(z1.fullLabel, "ZFS #1 冷归档区 (666 TiB)");
assert.equal(z1.mountPath, "/pool/archive-z01");
assert.equal(z1.healthTag, "dg6 降级维保");

const r6 = parseStorageVolumeDisplay("Dell R740XD 冷归档组 (6×230T) (6/6台在线)", "/data");
assert.equal(r6.fullLabel, "RAID6 历史归档组 (6×230 TiB)");
assert.equal(r6.mountPath, "/pool/archive");
assert.equal(r6.onlineTag, "6/6 台在线");

const lv = parseStorageVolumeDisplay("ai-ppu-01:/bmcp_lvm_fs");
assert.equal(lv.fullLabel, "本地盘 · ai-ppu-01 (/bmcp_lvm_fs)");
assert.equal(lv.shortTitle, "本地盘 · ai-ppu-01");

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
