export function formatMetric(value, unit = "number") {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return "--";
  }
  const num = Number(value);
  if (!Number.isFinite(num)) return "--";

  switch (unit) {
    case "bps": {
      const mb = num / 1048576;
      if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GiB/s`;
      if (mb >= 0.1 || num === 0) return `${mb.toFixed(1)} MiB/s`;
      return `${(num / 1024).toFixed(0)} KiB/s`;
    }
    case "ratio_percent":
      return `${(num * 100).toFixed(1)}%`;
    case "percent":
      return `${num.toFixed(1)}%`;
    case "iops":
      if (num >= 1000) return `${(num / 1000).toFixed(1)}k IOPS`;
      return `${Math.round(num)} IOPS`;
    case "ops":
      if (num >= 1000) return `${(num / 1000).toFixed(1)}k OPS`;
      return `${Math.round(num)} OPS`;
    case "ms":
      if (num >= 1000) return `${(num / 1000).toFixed(2)} s`;
      return `${num.toFixed(2)} ms`;
    case "integer":
      return String(Math.round(num));
    default:
      return Number.isInteger(num) ? String(num) : num.toFixed(1);
  }
}

export function formatDurationSince(isoTimestamp) {
  if (!isoTimestamp) return "";
  const ts = Date.parse(isoTimestamp);
  if (Number.isNaN(ts)) return "";
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return `${sec} 秒`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} 分钟`;
  const hr = Math.floor(min / 60);
  if (hr < 48) {
    const remMin = min % 60;
    return remMin > 0 ? `${hr} 小时 ${remMin} 分` : `${hr} 小时`;
  }
  const days = Math.floor(hr / 24);
  const remHr = hr % 24;
  return remHr > 0 ? `${days} 天 ${remHr} 小时` : `${days} 天`;
}

export function renderCodeRichText(container, text) {
  container.textContent = "";
  if (!text) return;
  const parts = String(text).split(/(`[^`]+`)/g);
  for (const part of parts) {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      const code = document.createElement("code");
      code.textContent = part.slice(1, -1);
      container.appendChild(code);
    } else if (part) {
      container.appendChild(document.createTextNode(part));
    }
  }
}

export const formatMetricValue = formatMetric;
