import { el, fmtStorageGib, parseStorageVolumeDisplay } from "../cost/format.js?v=20261229v23";
import { stripRedundantHostPrefix } from "./state.js?v=20261229v23";

const STORAGE_ELEVATED_PCT = 75;
const STORAGE_HIGH_WATERMARK_PCT = 85;
const STORAGE_CRITICAL_PCT = 92;
const VALID_CAPACITY_STATES = new Set(["healthy", "elevated", "high_watermark", "critical", "readonly"]);

export function resolveStorageCapacityState(v) {
  const isReadOnly = Boolean(v?.readOnly || v?.poolRole === "cold_archive");
  if (isReadOnly) return "readonly";
  const explicit = String(v?.capacityState || "").trim();
  if (VALID_CAPACITY_STATES.has(explicit)) return explicit;
  const usedPct = Number(v?.usedPct) || 0;
  const nearFullOsds = Number(v?.nearFullOsds) || 0;
  const tagLower = String(v?.healthTag || "").toLowerCase();
  if (usedPct >= STORAGE_CRITICAL_PCT) return "critical";
  if (usedPct >= STORAGE_HIGH_WATERMARK_PCT || nearFullOsds > 0 || tagLower.includes("nearfull") || tagLower.includes("near_full")) {
    return "high_watermark";
  }
  if (usedPct >= STORAGE_ELEVATED_PCT) return "elevated";
  return "healthy";
}

function defaultMissionTag(v) {
  const explicit = String(v?.missionTag || "").trim();
  if (explicit) return explicit;
  if (v?.poolRole === "ai_primary") return "AI · 影像主池";
  if (v?.poolRole === "bio_active") return "生信 · 多组学主池";
  return "共享工作存储池";
}

function capacityStateBadge(capState) {
  if (capState === "critical") return ["badge-bad", "临界禁写"];
  if (capState === "high_watermark") return ["badge-warn", "高水位限写"];
  if (capState === "elevated") return ["badge-warn", "容量偏高"];
  if (capState === "readonly") return ["badge-neutral", "只读冷归档"];
  return ["badge-ok", "正常可写"];
}

function capacityCardModifier(capState) {
  if (capState === "critical") return "is-critical";
  if (capState === "high_watermark") return "is-restricted";
  if (capState === "elevated") return "is-elevated";
  return "is-healthy";
}

export function normalizeStorageGuidance(v, capState) {
  const raw = String(v?.guidance || "").trim();
  if (raw) return raw;
  const state = capState || resolveStorageCapacityState(v);
  const summary = String(v?.missionSummary || "").trim();
  if (state === "critical") {
    const prefix = "临界禁写保护（≥92%）：冻结常规大体积写入，仅允许清理、压缩与归档迁出，直至水位回落至 85% 以下。";
    return summary ? `${prefix}${summary}` : prefix;
  }
  if (state === "high_watermark") {
    const prefix = "高水位限写（≥85%）：暂停本区非紧急大体积新数据导入，仅保留在研任务增量写出；请优先通过本区冷归档外迁或无损压缩泄压，勿跨区写入另一业务池。";
    return summary ? `${prefix}${summary}` : prefix;
  }
  if (state === "elevated") {
    const prefix = "容量偏高（仍可正常写入）：建议及时推进本区冷数据归档与无损压缩，避免逼近 85% 限写线。";
    return summary ? `${prefix}${summary}` : prefix;
  }
  if (summary) return summary;
  return "按本区课题归属正常新建项目与读写，请遵守单目录碎文件红线。";
}

export function renderStorageGuidanceSection(volInfo, storageDomain = null) {
  const domStatus = String(storageDomain?.status || "ok");
  const isDomainDegraded = domStatus !== "ok";
  if (volInfo.poolVols.length === 0 && volInfo.highScratch.length === 0 && !isDomainDegraded) {
    return null;
  }

  const sec = el("section", "compute-card");
  const head = el("div", "compute-sec-head");
  const titleWrap = el("div", "");
  titleWrap.appendChild(el("h3", "section-title", "共享存储与冷归档池"));
  titleWrap.appendChild(
    el("p", "compute-sec-sub", "上方两套共享工作池按任务方向专池分工（勿跨区混写）；下方汇总全网只读挂载的冷归档存储池。"),
  );
  head.appendChild(titleWrap);

  const headRight = el("div", "compute-head-actions");
  if (isDomainDegraded) {
    const warnBadge = el(
      "span",
      "badge badge-warn",
      domStatus === "stale" ? "存储快照延迟（实时算力不受影响）" : "存储采集降级（实时算力不受影响）",
    );
    if (storageDomain?.error) warnBadge.title = String(storageDomain.error);
    headRight.appendChild(warnBadge);
  }
  const writableFreeGib = volInfo.writableVols.reduce(
    (acc, v) => acc + Math.max(0, (Number(v.totalGib) || 0) - (Number(v.usedGib) || 0)),
    0,
  );
  if (writableFreeGib > 0) {
    headRight.appendChild(el("span", "badge badge-ok", `共享池可用总空间 ${fmtStorageGib(writableFreeGib)}`));
  }
  if (headRight.childNodes.length > 0) head.appendChild(headRight);
  sec.appendChild(head);

  if (volInfo.writableVols.length > 0) {
    const grid = el("div", "compute-storage-grid is-writable-hero");
    for (const v of volInfo.writableVols) {
      const usedGib = Number(v.usedGib) || 0;
      const totalGib = Number(v.totalGib) || 0;
      const usedPct = Number(v.usedPct) || 0;
      const freeGib = Math.max(0, totalGib - usedGib);
      const capState = resolveStorageCapacityState(v);

      const disp = parseStorageVolumeDisplay(v, v.mount || "");
      const displayMount = disp.mountPath || v.mount || "";

      const card = el(
        "article",
        ["compute-pool-card", capacityCardModifier(capState)].filter(Boolean).join(" "),
      );

      const pHead = el("div", "compute-pool-head");
      const pLeft = el("div", "compute-pool-title-wrap");
      pLeft.appendChild(el("strong", "compute-pool-title", disp.fullLabel));
      const pMountRow = el("div", "compute-pool-mount");
      pMountRow.appendChild(el("span", "compute-hw-chip", defaultMissionTag(v)));
      if (displayMount) pMountRow.appendChild(el("span", "compute-mono-sub", `挂载路径 ${displayMount}`));
      if (disp.onlineTag) pMountRow.appendChild(el("span", "badge badge-neutral", disp.onlineTag));
      if (disp.healthTag) pMountRow.appendChild(el("span", "badge badge-warn", disp.healthTag));
      pLeft.appendChild(pMountRow);
      pHead.appendChild(pLeft);

      const roleBadge = capacityStateBadge(capState);
      pHead.appendChild(el("span", `badge ${roleBadge[0]}`, roleBadge[1]));
      card.appendChild(pHead);

      card.appendChild(el("div", "compute-pool-free", `可用空间 ${fmtStorageGib(freeGib)}`));

      const meterMeta = el("div", "compute-meter-meta");
      meterMeta.appendChild(el("span", "", `已用 ${fmtStorageGib(usedGib)} / ${fmtStorageGib(totalGib)}`));
      meterMeta.appendChild(el("strong", "", `${usedPct.toFixed(1)}%`));
      card.appendChild(meterMeta);

      const bar = el("div", "cap-bar");
      const isDanger = capState === "critical";
      const isWarn = capState === "high_watermark" || capState === "elevated" || Boolean(disp.healthTag);
      const fill = el("div", `cap-fill ${isDanger ? "is-danger" : isWarn ? "is-warn" : "is-ok"}`.trim());
      fill.style.width = `${Math.max(0, Math.min(100, usedPct)).toFixed(1)}%`;
      bar.appendChild(fill);
      card.appendChild(bar);

      card.appendChild(el("p", "compute-pool-guidance", normalizeStorageGuidance(v, capState)));
      grid.appendChild(card);
    }
    sec.appendChild(grid);
  } else if (isDomainDegraded && volInfo.poolVols.length === 0) {
    sec.appendChild(el("div", "alert-empty", "存储容量数据暂未就绪，上方实时 GPU / CPU 队列仍可正常调度。"));
  }

  if (volInfo.archiveVols.length > 0) {
    const archBar = el("div", "compute-ro-archive-bar");
    const archLeft = el("div", "compute-ro-archive-left");
    archLeft.appendChild(el("span", "badge badge-neutral", "只读冷归档池"));
    for (const v of volInfo.archiveVols) {
      const usedGib = Number(v.usedGib) || 0;
      const totalGib = Number(v.totalGib) || 0;
      const usedPct = Number(v.usedPct) || 0;
      const freeGib = Math.max(0, totalGib - usedGib);
      const disp = parseStorageVolumeDisplay(v, v.mount || "");
      const chip = el("span", "compute-ro-chip");
      chip.title = `${disp.fullLabel} (${disp.mountPath || v.mount || ""}) · 已用 ${fmtStorageGib(usedGib)} / ${fmtStorageGib(totalGib)} · 剩余 ${fmtStorageGib(freeGib)}`;
      chip.appendChild(el("strong", "", disp.shortTitle));
      chip.appendChild(el("span", "compute-mono-sub", `${usedPct.toFixed(0)}% (余 ${fmtStorageGib(freeGib)})`));
      if (disp.onlineTag) chip.appendChild(el("span", "badge badge-neutral", disp.onlineTag));
      if (disp.healthTag) chip.appendChild(el("span", "badge badge-warn", disp.healthTag));
      archLeft.appendChild(chip);
    }
    archBar.appendChild(archLeft);

    const archLink = el("a", "compute-inline-link", "检索数据与归档目录 →");
    archLink.href = "/archive-search/";
    archBar.appendChild(archLink);
    sec.appendChild(archBar);
  }

  if (volInfo.highScratch.length > 0) {
    const strip = el("div", "compute-scratch-strip");
    strip.setAttribute("role", "status");
    strip.appendChild(el("span", "badge badge-warn", `节点本地盘高水位 (${volInfo.highScratch.length})`));
    for (const v of volInfo.highScratch) {
      const freeGib = Math.max(0, (Number(v.totalGib) || 0) - (Number(v.usedGib) || 0));
      const inner = stripRedundantHostPrefix(v.shortTitle || v.label, v.hostName);
      const rawTag =
        v.hostName && inner.startsWith("/")
          ? `${v.hostName}:${inner}`
          : v.hostName
            ? `${v.hostName}:${v.mount || inner}`
            : inner;
      const disp = parseStorageVolumeDisplay(rawTag, v.mount || "");
      strip.appendChild(
        el("span", "badge badge-neutral", `${disp.fullLabel} · ${Number(v.usedPct).toFixed(0)}% (余 ${fmtStorageGib(freeGib)})`),
      );
    }
    strip.appendChild(
      el("span", "compute-muted", "请及时将长期留存数据迁移至共享存储池或提交冷归档，避免本地盘写满影响作业运行。"),
    );
    sec.appendChild(strip);
  }
  return sec;
}
