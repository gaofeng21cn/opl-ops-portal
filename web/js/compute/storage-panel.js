import { el, fmtStorageGib, parseStorageVolumeDisplay } from "../cost/format.js?v=20261223v11";
import { stripRedundantHostPrefix } from "./state.js?v=20261223v11";

export function normalizeStorageGuidance(v, isHighActive) {
  const raw = String(v?.guidance || "").trim();
  if (raw) return raw;
  return isHighActive
    ? "当前容量水位较高：建议仅用于既有项目目录增量写入；大体积新增数据请优先存放至主工作存储池。"
    : "空间充裕（首选写入）：建议新建项目目录、大规模数据集与计算检查点优先存放于此。";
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
    el("p", "compute-sec-sub", "上方为跨节点可读写共享工作存储池，下方汇总全网只读挂载的冷归档存储池。"),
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
      const isHighActive = v.poolRole === "bio_active" || usedPct >= 82;

      const disp = parseStorageVolumeDisplay(v, v.mount || "");
      const displayMount = disp.mountPath || v.mount || "";

      const card = el(
        "article",
        ["compute-pool-card", v.poolRole === "ai_primary" ? "is-primary" : "", isHighActive ? "is-restricted" : ""]
          .filter(Boolean)
          .join(" "),
      );

      const pHead = el("div", "compute-pool-head");
      const pLeft = el("div", "compute-pool-title-wrap");
      pLeft.appendChild(el("strong", "compute-pool-title", disp.fullLabel));
      const pMountRow = el("div", "compute-pool-mount");
      pMountRow.appendChild(
        el("span", "compute-hw-chip", v.poolRole === "ai_primary" ? "NVMe 加速温池" : "分布式共享温池"),
      );
      if (displayMount) pMountRow.appendChild(el("span", "compute-mono-sub", `挂载路径 ${displayMount}`));
      if (disp.onlineTag) pMountRow.appendChild(el("span", "badge badge-neutral", disp.onlineTag));
      if (disp.healthTag) pMountRow.appendChild(el("span", "badge badge-warn", disp.healthTag));
      pLeft.appendChild(pMountRow);
      pHead.appendChild(pLeft);

      const roleBadge =
        v.poolRole === "ai_primary"
          ? ["badge-ok", "首选写入"]
          : isHighActive
            ? ["badge-warn", "高水位限写"]
            : ["badge-ok", "可读写"];
      pHead.appendChild(el("span", `badge ${roleBadge[0]}`, roleBadge[1]));
      card.appendChild(pHead);

      card.appendChild(el("div", "compute-pool-free", `可用空间 ${fmtStorageGib(freeGib)}`));

      const meterMeta = el("div", "compute-meter-meta");
      meterMeta.appendChild(el("span", "", `已用 ${fmtStorageGib(usedGib)} / ${fmtStorageGib(totalGib)}`));
      meterMeta.appendChild(el("strong", "", `${usedPct.toFixed(1)}%`));
      card.appendChild(meterMeta);

      const bar = el("div", "cap-bar");
      const isDanger = usedPct >= 92;
      const isWarn = isHighActive || usedPct >= 82 || Boolean(disp.healthTag);
      const fill = el("div", `cap-fill ${isDanger ? "is-danger" : isWarn ? "is-warn" : "is-ok"}`.trim());
      fill.style.width = `${Math.max(0, Math.min(100, usedPct)).toFixed(1)}%`;
      bar.appendChild(fill);
      card.appendChild(bar);

      card.appendChild(el("p", "compute-pool-guidance", normalizeStorageGuidance(v, isHighActive)));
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
