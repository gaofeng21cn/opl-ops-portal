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
  .map((name) => path.join(jsDir, name));

assert.ok(jsFiles.length >= 6, "Expected modular web/js/*.js files");

for (const file of jsFiles) {
  execFileSync(process.execPath, ["--check", file], { stdio: "inherit" });
}

const indexHtml = fs.readFileSync(path.join(webDir, "index.html"), "utf8");
const tokensCss = fs.readFileSync(path.join(webDir, "styles", "opl-brand-tokens.css"), "utf8");
const wbCss = fs.readFileSync(path.join(webDir, "styles", "opl-workbench.css"), "utf8");

assert.ok(indexHtml.includes("opl-wb-topbar"), "web/index.html must mount 48px .opl-wb-topbar chrome");
assert.ok(tokensCss.includes("#0369a1") && tokensCss.includes("#38bdf8"), "Brand tokens must keep OPL Sky-Cobalt #0369a1/#38bdf8");
assert.ok(wbCss.includes("--opl-topbar-workbench-h"), "Workbench CSS must preserve 48px workbench height token");

console.log(JSON.stringify({ ok: true, checkedJsModules: jsFiles.length }));
