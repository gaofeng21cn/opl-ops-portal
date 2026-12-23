# 可插拔计算视图插件规范（`opl-compute-view/v1`）

`#compute` 视图采用**单一事实源（`/api/compute-status`）+ 可插拔呈现引擎**架构。内置 `面板`（瑞士网格原生 DOM）、`像素`（PixiJS v8 等轴测微缩园区）、`沙盘`（Three.js / R3F 3D 校园）三套视图，全部消费同一份实时快照与筛选状态。

## 1. 共享 SDK（`compute-view-sdk/`）

`compute-view-sdk/` 为零框架依赖 TypeScript 模块，提供：
- `types.ts`：`ComputeLiveEnvelope`、`OplComputePluginSyncMessage`、`OplComputePluginAction`、`CanonicalComputeModel`。
- `normalize.ts`：`buildCanonicalComputeModel(...)` —— 统一完成阵营色分配、空闲/低负载/服务卡统计、CPU 节点切片与存储池去重。
- `bridge.ts`：`readInitialComputeBootState`、`subscribeComputeHostSync`、`postComputeHostAction`。
- `demoSnapshot.ts`：用于独立 `?demo=1` 预览与 CI 回归的合成零泄漏快照。

## 2. 宿主-插件通信协议（`opl-compute-view/v1`）

宿主通过 `postMessage` 与 `window.__OPL_COMPUTE_VIEW_BOOT__` 向下同步：

```json
{
  "protocol": "opl-compute-view/v1",
  "source": "opl-compute-portal",
  "type": "opl-compute-sync",
  "viewId": "pixel",
  "visible": true,
  "payload": { "available": true, "snapshot": {} },
  "cfg": {},
  "viewer": { "username": "demo" },
  "theme": "light",
  "filterMode": "all",
  "locatableNodeIds": ["accel-ppu-01"]
}
```

插件通过 `postComputeHostAction(pluginId, action)` 上报动作：
- `{ type: "opl-compute-ready", viewId }`
- `{ type: "opl-set-filter", viewId, filterMode: "all" | "free" | "hold" }`
- `{ type: "opl-locate-infra", viewId, nodeId }`
- `{ type: "opl-switch-view", viewId, targetView }`

> 当 `visible === false` 时，插件应暂停渲染循环以节省 GPU/电量；宿主会保留已挂载 iframe，避免模式切换时反复冷启动 WebGL/Canvas。

## 3. 配置扩展（`portal.json`）

无需改核心代码，即可在 `computeStatus` 中自定义默认视图或挂载第三方视图插件：

```json
{
  "computeStatus": {
    "defaultView": "panel",
    "viewPlugins": [
      {
        "id": "heatmap",
        "label": "热力",
        "fullTitle": "集群算力热力矩阵",
        "description": "自定义拓扑热力视图插件",
        "kind": "iframe",
        "entry": "web/plugins/heatmap/index.html",
        "aliases": ["heat"],
        "order": 40,
        "enabled": true
      }
    ]
  }
}
```

也支持在浏览器运行时通过 `window.OplComputeViews.register(descriptor)` 注册 `iframe` 或原生 `module` 插件（需提供 `mount(container, ctx)`）。
