/**
 * Pure formatting & threshold helpers shared by metrics-dashboard, ts-chart, and promql-console.
 */

export function formatMetricValue(raw, unit = "none") {
  if (raw === null || raw === undefined || raw === "") return "--";
  const num = Number(raw);
  if (!Number.isFinite(num)) return "--";
  const u = String(unit || "none");
  const abs = Math.abs(num);

  if (u === "Bps" || u === "binBps") {
    if (abs >= 1024 ** 3) return `${(num / 1024 ** 3).toFixed(2)} GiB/s`;
    if (abs >= 1024 ** 2) return `${(num / 1024 ** 2).toFixed(abs >= 100 * 1024 ** 2 ? 1 : 2)} MiB/s`;
    if (abs >= 1024) return `${(num / 1024).toFixed(1)} KiB/s`;
    return `${num.toFixed(0)} B/s`;
  }

  if (u === "bytes" || u === "decbytes") {
    if (abs >= 1024 ** 4) return `${(num / 1024 ** 4).toFixed(2)} TiB`;
    if (abs >= 1024 ** 3) return `${(num / 1024 ** 3).toFixed(2)} GiB`;
    if (abs >= 1024 ** 2) return `${(num / 1024 ** 2).toFixed(1)} MiB`;
    if (abs >= 1024) return `${(num / 1024).toFixed(1)} KiB`;
    return `${num.toFixed(0)} B`;
  }

  if (u === "percent") {
    const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : abs >= 1 ? 1 : 2;
    return `${num.toFixed(digits)}%`;
  }

  if (u === "percentunit") {
    const pct = num * 100;
    const digits = Math.abs(pct) >= 10 ? 1 : 2;
    return `${pct.toFixed(digits)}%`;
  }

  if (u === "celsius") {
    return `${num.toFixed(abs >= 10 ? 1 : 1)} °C`;
  }

  if (u === "s") {
    if (abs === 0) return "0 s";
    if (abs < 0.001) return `${(num * 1e6).toFixed(0)} µs`;
    if (abs < 1) return `${(num * 1000).toFixed(abs < 0.01 ? 2 : 1)} ms`;
    return `${num.toFixed(2)} s`;
  }

  if (u === "ms") {
    if (abs === 0) return "0 ms";
    if (abs < 1) return `${num.toFixed(2)} ms`;
    if (abs >= 1000) return `${(num / 1000).toFixed(2)} s`;
    return `${num.toFixed(abs >= 100 ? 0 : 1)} ms`;
  }

  if (u === "iops" || u === "ops" || u === "pps" || u === "tokps" || u === "reqps") {
    const suffix =
      u === "iops"
        ? " IOPS"
        : u === "ops"
          ? " ops/s"
          : u === "pps"
            ? " pps"
            : u === "tokps"
              ? " tok/s"
              : " req/s";
    if (abs >= 1e6) return `${(num / 1e6).toFixed(2)}M${suffix}`;
    if (abs >= 1e3) return `${(num / 1e3).toFixed(abs >= 1e4 ? 1 : 2)}k${suffix}`;
    return `${num.toFixed(abs >= 10 ? 1 : abs === 0 ? 0 : 2)}${suffix}`;
  }

  if (u === "currencyUSD" || u === "usd") {
    return `$${num.toFixed(abs >= 10 ? 2 : abs === 0 ? 2 : 3)}`;
  }

  if (u === "watts" || u === "watt") {
    if (abs >= 1000) return `${(num / 1000).toFixed(2)} kW`;
    return `${num.toFixed(0)} W`;
  }

  if (Number.isInteger(num) || (Math.abs(num - Math.round(num)) < 1e-6 && abs < 1e7)) {
    return String(Math.round(num));
  }
  if (abs >= 1000) return num.toFixed(1);
  if (abs >= 10) return num.toFixed(2);
  return num.toFixed(3).replace(/\.?0+$/, "") || "0";
}

export function formatAxisTickTime(epochSec, spanSec = 3600) {
  const dt = new Date(Number(epochSec) * 1000);
  if (Number.isNaN(dt.getTime())) return "";
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  const hh = String(dt.getHours()).padStart(2, "0");
  const mi = String(dt.getMinutes()).padStart(2, "0");
  if (spanSec >= 2 * 86400) return `${mm}-${dd} ${hh}:${mi}`;
  if (spanSec >= 86400) return `${dd}日 ${hh}:${mi}`;
  return `${hh}:${mi}`;
}

export function formatTooltipTime(epochSec) {
  const dt = new Date(Number(epochSec) * 1000);
  if (Number.isNaN(dt.getTime())) return "";
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  const hh = String(dt.getHours()).padStart(2, "0");
  const mi = String(dt.getMinutes()).padStart(2, "0");
  const ss = String(dt.getSeconds()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${mi}:${ss}`;
}

export function formatRelativeRemaining(isoStr, nowMs = Date.now()) {
  const ts = Date.parse(isoStr || "");
  if (!Number.isFinite(ts)) return "--";
  const diffSec = Math.round((ts - nowMs) / 1000);
  const abs = Math.abs(diffSec);
  const prefix = diffSec < 0 ? "已结束 " : "剩余 ";
  if (abs < 60) return `${prefix}${abs}秒`;
  if (abs < 3600) return `${prefix}${Math.floor(abs / 60)}分钟`;
  if (abs < 86400) {
    const h = Math.floor(abs / 3600);
    const m = Math.floor((abs % 3600) / 60);
    return m > 0 ? `${prefix}${h}小时${m}分` : `${prefix}${h}小时`;
  }
  const d = Math.floor(abs / 86400);
  const h = Math.floor((abs % 86400) / 3600);
  return h > 0 ? `${prefix}${d}天${h}小时` : `${prefix}${d}天`;
}

function mapGrafanaColorToLevel(color) {
  const c = String(color || "").toLowerCase();
  if (c.includes("red") || c.includes("danger") || c.includes("crimson")) return "danger";
  if (c.includes("yellow") || c.includes("orange") || c.includes("amber") || c.includes("warn")) return "warn";
  return "";
}

export function resolveThresholdLevel(value, thresholds = [], unit = "none", title = "") {
  const num = Number(value);
  if (!Number.isFinite(num)) return "";

  if (Array.isArray(thresholds) && thresholds.length > 0) {
    let matched = "";
    const sorted = [...thresholds].sort((a, b) => {
      const av = a?.value === null || a?.value === undefined ? -Infinity : Number(a.value);
      const bv = b?.value === null || b?.value === undefined ? -Infinity : Number(b.value);
      return av - bv;
    });
    for (const step of sorted) {
      const sv = step?.value === null || step?.value === undefined ? -Infinity : Number(step.value);
      if (num >= sv) {
        matched = mapGrafanaColorToLevel(step?.color) || matched;
      }
    }
    if (matched) return matched;
  }

  // OPL neutral-first defaults: stay calm (ink/accent) in normal range, tint only warn/danger
  const u = String(unit || "none");
  if (u === "percent" || u === "percentunit") {
    const pct = u === "percentunit" ? num * 100 : num;
    if (pct >= 90) return "danger";
    if (pct >= 80) return "warn";
    return "";
  }
  if (u === "celsius") {
    if (num >= 75) return "danger";
    if (num >= 55) return "warn";
    return "";
  }
  if (/告警|严重|Near-Full/i.test(String(title || ""))) {
    return num > 0 ? "danger" : "";
  }
  return "";
}
