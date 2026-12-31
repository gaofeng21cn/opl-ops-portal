import { fmtWindowLabel, getUserDisplayParts } from "./format.js?v=20261231v30";

export function csvEscapeCell(val, protectFormula = false) {
  let s = String(val ?? "");
  if (protectFormula && /^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

export function downloadLedgerCsv(rows, activeWinKey, getBilling, sym, hasTokenCost) {
  const winLbl = fmtWindowLabel(activeWinKey);
  const headers = [
    "成员姓名",
    "账号ID",
    "身份分类",
    "统计周期",
    `周期总成本(${sym})`,
    `日均成本(${sym}/天)`,
    `算力成本(${sym})`,
    `加速卡成本(${sym})`,
    `CPU成本(${sym})`,
    `存储成本(${sym})`,
    ...(hasTokenCost
      ? [`大模型Token成本(${sym})`, "大模型Token总量", "大模型Token计费(USD)", "大模型调用次数"]
      : []),
    "当前占盘(GiB)",
    `当前占盘月折算(${sym}/月)`,
    "共享池配额上限(GiB)",
    "共享池配额使用率(%)",
    "账号周期",
    "算力权限",
    "预算模式",
    `预算上限(${sym})`,
    `周期已用(${sym})`,
    "临时提权",
    `低算力空占折算(${sym})`,
    "低算力空占卡时",
    "加速卡总卡时",
    "非调度直占卡时",
    "CPU核时",
    "作业笔数",
  ];
  const lines = [headers.map((h) => csvEscapeCell(h)).join(",")];
  for (const u of rows) {
    const p = getUserDisplayParts(u);
    const ub = getBilling(u) || {};
    const compY = (Number(ub.cpuYuan) || 0) + (Number(ub.gpuYuan) || 0);
    const sq = u?.storageQuota && typeof u.storageQuota === "object" ? u.storageQuota : null;
    const gov = u?.governance && typeof u.governance === "object" ? u.governance : null;
    const bud = (gov?.budget && typeof gov.budget === "object" ? gov.budget : null) || (u?.budget && typeof u.budget === "object" ? u.budget : null);
    const boost = gov?.qosBoost && typeof gov.qosBoost === "object" ? gov.qosBoost : null;
    const vals = [
      csvEscapeCell(p.displayName, true),
      csvEscapeCell(p.userId, true),
      csvEscapeCell(p.roleTag || "组内成员", true),
      csvEscapeCell(winLbl, true),
      (Number(ub.totalYuan) || 0).toFixed(2),
      (Number(ub.dailyAvgYuan) || 0).toFixed(2),
      compY.toFixed(2),
      (Number(ub.gpuYuan) || 0).toFixed(2),
      (Number(ub.cpuYuan) || 0).toFixed(2),
      (Number(ub.storageYuan) || 0).toFixed(2),
      ...(hasTokenCost
        ? [
            (Number(ub.tokenYuan) || 0).toFixed(2),
            Math.max(0, Math.round(Number(ub.tokenTotalTokens) || 0)),
            (Number(ub.tokenUsd) || 0).toFixed(4),
            Number(ub.tokenRequests) || 0,
          ]
        : []),
      u.storageUsedGib ?? 0,
      (Number(ub.storageMonthlyYuan) || 0).toFixed(2),
      sq?.quotaGib ?? "",
      sq?.usedPct ?? "",
      csvEscapeCell(gov?.expiryLabel || "长期", true),
      csvEscapeCell(gov?.computeAccess?.label || gov?.gpuCapability || "", true),
      csvEscapeCell(bud ? (bud.blocked ? "已停单" : bud.action === "hard_stop" ? "硬上限" : "软预警") : "预算不限", true),
      bud && Number(bud.budgetYuan) > 0 ? Number(bud.budgetYuan).toFixed(2) : "",
      bud && Number(bud.budgetYuan) > 0 ? Number(bud.spentYuan).toFixed(2) : "",
      csvEscapeCell(boost ? `${boost.summary || boost.qos || "临时"}${boost.expiresAt ? ` 至${String(boost.expiresAt).slice(0, 10)}` : ""}` : "", true),
      (Number(ub.idleGpuWasteYuan) || 0).toFixed(2),
      (Number(ub.idleGpuHours) || 0).toFixed(2),
      (Number(ub.gpuHoursTotal) || 0).toFixed(2),
      (Number(ub.nonSlurmGpuHours) || 0).toFixed(2),
      (Number(ub.cpuCoreHours) || 0).toFixed(2),
      Number(ub.jobsCount) || 0,
    ];
    lines.push(vals.join(","));
  }
  const csvContent = `\uFEFF${lines.join("\r\n")}\r\n`;
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().slice(0, 10);
  const a = document.createElement("a");
  a.href = url;
  a.download = `resource-cost-ledger-${activeWinKey}-${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
