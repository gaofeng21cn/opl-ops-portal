const COMPUTE_VIEW_STORAGE_KEY = "opl_compute_view_mode";

export const DEFAULT_VIEW_PLUGINS = [
  {
    id: "panel",
    label: "面板",
    fullTitle: "2D 精密面板",
    description: "零延迟瑞士网格精密遥测矩阵",
    kind: "native",
    aliases: ["2d", "table", "matrix"],
    order: 10,
    enabled: true,
  },
  {
    id: "pixel",
    label: "像素",
    fullTitle: "2.5D 像素实验室",
    description: "等轴测像素微缩园区 · 实时阵营染色与小人状态动画",
    kind: "iframe",
    entry: "web/compute-pixel/index.html?v=20261223v13",
    aliases: ["2.5d", "iso", "kairo"],
    order: 20,
    enabled: true,
  },
  {
    id: "3d",
    label: "沙盘",
    fullTitle: "3D 算力沙盘",
    description: "微缩超算科研校园 · 双维物理卡槽与跨节点资源星座",
    kind: "iframe",
    entry: "web/compute-3d/index.html?v=20261223v13",
    aliases: ["sandbox", "diorama"],
    order: 30,
    enabled: true,
  },
];

const runtimePlugins = new Map();

function normalizeId(raw) {
  return String(raw || "").trim().toLowerCase();
}

function isSafePluginEntry(entry) {
  const s = String(entry || "").trim();
  if (!s) return false;
  if (s.startsWith("/") && !s.startsWith("//")) return true;
  if (s.startsWith("web/") || s.startsWith("./")) return true;
  if (s.startsWith("https://") || s.startsWith("http://")) return true;
  return false;
}

function clonePlugin(desc) {
  return {
    id: normalizeId(desc.id),
    label: String(desc.label || desc.id).trim(),
    fullTitle: String(desc.fullTitle || desc.label || desc.id).trim(),
    description: String(desc.description || "").trim(),
    kind: desc.kind === "module" ? "module" : desc.kind === "native" ? "native" : "iframe",
    entry: desc.entry ? String(desc.entry).trim() : "",
    aliases: Array.isArray(desc.aliases) ? desc.aliases.map(normalizeId).filter(Boolean) : [],
    order: Number.isFinite(Number(desc.order)) ? Number(desc.order) : 100,
    enabled: desc.enabled !== false,
    mount: typeof desc.mount === "function" ? desc.mount : null,
  };
}

export function listComputeViewPlugins(cfg = {}) {
  const merged = new Map();
  for (const base of DEFAULT_VIEW_PLUGINS) {
    const p = clonePlugin(base);
    merged.set(p.id, p);
  }
  const overrides = Array.isArray(cfg?.viewPlugins) ? cfg.viewPlugins : [];
  for (const raw of overrides) {
    if (!raw || typeof raw !== "object" || !raw.id) continue;
    const id = normalizeId(raw.id);
    if (!id) continue;
    const prev = merged.get(id);
    const next = prev ? clonePlugin({ ...prev, ...raw, id }) : clonePlugin({ ...raw, id });
    if (next.kind === "iframe" && !isSafePluginEntry(next.entry)) continue;
    merged.set(id, next);
  }
  for (const [id, rt] of runtimePlugins.entries()) {
    const prev = merged.get(id);
    const next = prev ? clonePlugin({ ...prev, ...rt, id }) : clonePlugin({ ...rt, id });
    if (next.kind === "iframe" && !isSafePluginEntry(next.entry)) continue;
    if (next.kind === "module" && typeof next.mount !== "function") continue;
    merged.set(id, next);
  }
  return [...merged.values()]
    .filter((p) => p.enabled)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export function resolveComputeViewPlugin(idOrAlias, cfg = {}) {
  const target = normalizeId(idOrAlias);
  const plugins = listComputeViewPlugins(cfg);
  if (!plugins.length) return null;
  if (target) {
    const exact = plugins.find((p) => p.id === target);
    if (exact) return exact;
    const byAlias = plugins.find((p) => p.aliases.includes(target));
    if (byAlias) return byAlias;
  }
  if (cfg?.defaultView) {
    const defTarget = normalizeId(cfg.defaultView);
    const defHit = plugins.find((p) => p.id === defTarget || p.aliases.includes(defTarget));
    if (defHit) return defHit;
  }
  return plugins[0];
}

export function resolveInitialComputeViewId(cfg = {}) {
  try {
    const qs = new URLSearchParams(window.location.search);
    const qView = (qs.get("computeView") || qs.get("view") || "").trim();
    if (qView) {
      const hit = resolveComputeViewPlugin(qView, cfg);
      if (hit) return hit.id;
    }
    const saved = (localStorage.getItem(COMPUTE_VIEW_STORAGE_KEY) || "").trim();
    if (saved) {
      const hit = resolveComputeViewPlugin(saved, cfg);
      if (hit) return hit.id;
    }
  } catch (_e) {
    // ignore storage / URL errors
  }
  return resolveComputeViewPlugin("", cfg)?.id || "panel";
}

export function persistComputeViewId(viewId) {
  try {
    localStorage.setItem(COMPUTE_VIEW_STORAGE_KEY, viewId);
  } catch (_e) {
    // ignore storage quota errors
  }
}

export function installComputeViewRegistryGlobal(onChanged) {
  const api = {
    protocol: "opl-compute-view/v1",
    register(desc) {
      if (!desc || typeof desc !== "object" || !desc.id) {
        throw new Error("Compute view plugin descriptor requires a non-empty 'id'.");
      }
      const normalized = clonePlugin(desc);
      if (normalized.kind === "iframe" && !isSafePluginEntry(normalized.entry)) {
        throw new Error(`Unsafe or missing iframe entry for plugin '${normalized.id}'.`);
      }
      if (normalized.kind === "module" && typeof normalized.mount !== "function") {
        throw new Error(`Module plugin '${normalized.id}' requires a mount(container, ctx) function.`);
      }
      runtimePlugins.set(normalized.id, normalized);
      if (typeof onChanged === "function") onChanged(normalized);
      return normalized;
    },
    unregister(id) {
      const removed = runtimePlugins.delete(normalizeId(id));
      if (removed && typeof onChanged === "function") onChanged(null);
      return removed;
    },
    list(cfg = {}) {
      return listComputeViewPlugins(cfg);
    },
    resolve(idOrAlias, cfg = {}) {
      return resolveComputeViewPlugin(idOrAlias, cfg);
    },
  };
  if (typeof window !== "undefined") {
    window.OplComputeViews = api;
  }
  return api;
}
