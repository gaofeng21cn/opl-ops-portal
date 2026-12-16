<p align="center"><a href="./README.md">English</a> | <strong>简体中文</strong></p>

<h1 align="center">OPL Ops Portal</h1>

<p align="center"><strong>配置 · 接口 · 能力三轴解耦的零依赖本地与边缘统一运维工作台引擎（与 <code>opl-status</code> 同构）。</strong></p>

**OPL Ops Portal** 将分散在 SSH 隧道、内网网关或边缘节点上的 Grafana 监控大盘、Prometheus、Alertmanager、归档检索、只读文件浏览与交互计算门户聚合进单一 **48px OPL Workbench** 磨砂工作台——**零第三方运行时依赖**（纯 Python 3.9+ 标准库 + 原生 ES Modules），无需改动任何业务源码即可通过声明式 JSON 配置覆盖层复用到任意机房集群、家庭实验室或边缘站点。

## 核心特性

- **配置 · 接口 · 能力三轴彻底解耦**：
  - `config/portal.config.json`：声明品牌字标、九宫格服务切换器、上游端口清单、KPI 吞吐与容量水位 PromQL 卡片、重复告警折叠规则、已知硬件维保（RMA）/维护窗口标注以及内嵌视图路由。
  - `config/capabilities.config.json`：按需启停九宫格切换器、概览页原生告警抽屉、KPI 存储区、服务矩阵、重复信号折叠、离线端口拦截提示卡与快照缓存 TTL。
  - `opl_ops_portal/providers/*`：带显式截止时间的并发 TCP 探活、有界 HTTP/1.1 Keep-Alive 连接池与单飞（Single-Flight）并发合并快照缓存（`SE-R3`–`SE-R5`）。
- **概览页 `#overview` 原生告警分级速览抽屉**：自动关联 Prometheus `/api/v1/alerts` 与 Alertmanager `/api/v2/alerts`，折叠同源重复计数（如同一 ZFS 池的文件系统与池水位双触发），自动识别静默状态与 `knownIssues`（待换件 RMA / 计划重装 / 迁移暂存），支持点击横幅或告警胶囊一键展开并按 `全部 / 待处置 / Critical / Warning / 已知维保·静默` 实时过滤。
- **双模「机房与拓扑」原生页签（`kind: "infra-map"`）**：通过声明式 `infraMap`（或同目录伴随文件 `infraMapPath`）一键渲染 42U 等比机柜物理立面图（支持双子星左右刀片槽位、待核贴虚线 U 位与非纳管隔离区）与交互式交换机前面板端口图、汇聚带宽分层 SVG 拓扑及逐根光纤对口明细表，并叠加 `/api/infra` 实时网卡吞吐、聚合口健康度与 BMC 状态。
- **原生「算力与账单」协调页签（`kind: "compute-status"`）**：通过 `providers.computeStatus`（内网只读 HTTP 或本地 JSON 快照 + 单飞缓存 + 可选普通成员 IP 脱敏）同站呈现通用加速卡空闲排序、低算力占显存同侪协调提示、可迁移推理服务承载态、分层存储池写盘红绿灯、成员级三维算力与分卷存储台账，以及逐卡槽位矩阵与一键跨页签 42U 机柜定位。
- **`SM-R1` 五态显式门户状态机与端口离线守护**：严格区分 `operational`（全绿）、`degraded`（待处理警告或已报备维保）、`critical`（未报备严重故障）、`partial_tunnel`（精确列出未通的转发端口）与 `outage`（隧道重连中）；当子服务端口离线时自动展示友好恢复引导卡，告别 iframe 浏览器原生报错白屏。
- **壳画分离双主题实时联动**：基于 `opl-brand-tokens.css`（瓷白 `#ffffff`/`#fafafa` + 曜石黑 `#0c0d10`/`#161921` + 天青蓝 `#0369a1`/`#38bdf8`）与 48px `.opl-wb-topbar` 标准顶栏，切换深浅色主题时自动同步 Grafana URL 主题与子门户 `postMessage` 主题通知，并完整支持浏览器 `hashchange` 前进/后退导航。

## 1 分钟快速启动与跨场景配置覆盖层部署

```bash
# 1. 在引擎仓一键生成自定义配置（或直接使用默认模板体验）
npm run init -- --parent "My Lab" --product "Ops Console" --status-url "https://status.example.test"

# 2. 零 pip 依赖直接启动
python3 -m opl_ops_portal --host 127.0.0.1 --port 8080
```

在实际业务运维仓（如集群运维仓或家庭网络仓）中，**只需保留两份纯 JSON 配置覆盖层**，无需复制任何 HTML/CSS/JS 或 Python 引擎代码：

```bash
python3 -m opl_ops_portal \
  --config /path/to/ops-repo/configs/portal/portal.config.json \
  --capabilities /path/to/ops-repo/configs/portal/capabilities.config.json \
  --host 127.0.0.1 --port 8080
```

## 三轴解耦配置矩阵

| 配置文件 / 模块 | 所属维度 | 作用说明 |
| --- | --- | --- |
| `config/portal.config.json` | 运维数据与品牌 | 声明品牌字标、九宫格矩阵、上游端口、存储/算力 KPI PromQL（含容量条、读写比与延迟/IOPS 胶囊）、告警去重与 RMA 台账映射、内嵌视图。 |
| `config/capabilities.config.json` | 能力开关与缓存 | 按需开关九宫格切换器、原生告警抽屉、KPI 面板、服务矩阵、重复告警折叠、子门户离线拦截卡与 `snapshotCacheTtlSec`。 |
| `opl_ops_portal/providers/*` | 采集契约与状态机 | 有界连接池并发抓取 Prometheus 标量/告警与 Alertmanager v2 状态，单周期原子快照合并输出 `/api/summary` 与 `/api/alerts`。 |

## 本地校验与开源零泄露门禁

```bash
npm run check:public   # 开源零隐私泄露扫描（拦截私有域名、内网/源站 IP、云账单 ID 与密钥块）
npm run check:web      # 前端 ES 模块语法与 48px OPL Workbench 令牌一致性检查
npm test               # 全量零泄露检查 + 前端规范检查 + Python 状态机与并发缓存单测
```

## 开源许可

本项目采用 Apache-2.0 许可证开源。详见 [LICENSE](LICENSE) · [NOTICE](NOTICE) · [安全策略](SECURITY.md) · [贡献指南](CONTRIBUTING.md)。
