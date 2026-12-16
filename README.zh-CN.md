<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/branding/opl-ops-portal-logo-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="assets/branding/opl-ops-portal-logo.webp" />
    <img src="assets/branding/opl-ops-portal-logo.webp" alt="OPL Ops Portal 标志" width="132" decoding="async" />
  </picture>
</p>

<p align="center"><a href="./README.md">English</a> | <strong>简体中文</strong></p>

<h1 align="center">OPL Ops Portal</h1>

<p align="center"><strong>配置 · 接口 · 能力三轴解耦的零依赖本地与边缘统一运维工作台引擎（与 <code>opl-status</code> 同构）。</strong></p>

**OPL Ops Portal** 将分散在 SSH 隧道、内网网关或边缘节点上的 Grafana 监控大盘、Prometheus、Alertmanager、归档检索、只读文件浏览与交互计算门户聚合进单一 **48px OPL Workbench** 磨砂工作台——**零第三方运行时依赖**（纯 Python 3.9+ 标准库 + 原生 ES Modules），无需改动任何业务源码即可通过声明式 JSON 配置覆盖层复用到任意机房集群、家庭实验室或边缘站点。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/branding/opl-ops-portal-overview-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="assets/branding/opl-ops-portal-overview.webp" />
    <img src="assets/branding/opl-ops-portal-overview.webp" alt="OPL Ops Portal 三轴解耦统一运维工作台架构总览" width="100%" decoding="async" loading="lazy" />
  </picture>
</p>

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

## 姊妹引擎架构分工与算力快照互通契约

**OPL Ops Portal** 与 [**OPL Status**](https://github.com/gaofeng21cn/opl-status) 是同源同构的 Apache-2.0 开源姊妹基座：两者共享**「配置 · 接口 · 能力」三轴解耦范式**、`npm run check:public` 开源零隐私泄露门禁以及 **48px OPL Workbench** 视觉令牌（`opl-brand-tokens.css`），但在**物理故障域与运行时栈**上严格正交分工：

| 对比维度 | `opl-ops-portal`（Inside-Out 机房内网运维基座） | `opl-status`（Outside-In 公网状态与死信哨兵基座） |
| --- | --- | --- |
| **观测视角与故障域** | **由内向外（Inside-Out）**：部署在机房边缘网关、集群管理节点或本地 SSH 隧道端 | **由外向内（Outside-In）**：部署在独立公网云端与边缘网络（即使机房断电或断网仍独立存活告警） |
| **运行时技术栈** | **纯 Python 3.9+ 标准库（零第三方依赖）** + 原生 ES Modules（离线/受限 HPC Linux 节点零装包即启） | **TypeScript** + Cloudflare Workers / D1（单边缘模式）或 GCP Cloud Run + Cloudflare Edge（双云主备容灾模式） |
| **核心承载职责** | 内网 Prometheus / Alertmanager 原生告警分诊、42U 等比机柜与交换机对口拓扑（`#infra`）、Slurm 算力协调与成员三维账单（`#compute`）、内网子系统同站聚合 | 公网 90 天可用率与 DoH DNS 漂移巡检、跨云 FinOps 账单、多租户 `AES-256-GCM` 密文金库，以及失联死信邮件 / Webhook / RFC 9180 HPKE 端到端加密推送 |

### `compute-status` 跨引擎通用算力快照 JSON 契约

两套引擎原生兼容同一份「算力 · 分层存储 · 成员归因」JSON 快照协议，采集端无需改写代码即可按团队规模选择投递拓扑：

- **`collectorHost` 与 `collectedAt`**：采集主控标识与 ISO-8601 UTC 时间戳，用于双机 HA 单写者去重与快照新鲜度判定。
- **`localNodes[]`**：网关与集群公共底座服务卡片（`category: "gateway" | "service" | "pve" | "nas"`），驱动顶部控制面健康状态条（如 Slurm 统一调度 HA、统一身份目录、出网代理与内网推理网关）。
- **`pveHosts[]`**：单机 CPU、内存、负载及逐卡槽位遥测（`gpus[]` 兼容 NVIDIA CUDA、PPU、NPU、ROCm 与 Apple Silicon）。支持 `nodeMode: "interactive" | "inference_service"` 运行态解耦——阶段性承载公共大模型推理的通用节点在低请求时段不会被误标为“低算力占显存挂机”，服务迁离后无需改配置即可自动归队通用调度池。
- **`storageVolumes[]`**：跨机去重的共享分布式存储池（`sharedKey`）与节点本地暂存卷，携带 `poolRole`（`ai_primary`、`bio_active`、`cold_archive`、`local_scratch`）、`readOnly` 与写盘准入红绿灯提示 `guidance`。
- **`userResources[]`**：成员级三维资源台账，统一汇总实时在跑算力（`aiCardCount`、`aiVramUsedGib`、`cpuCoresUsed`、`memUsedGib`、`activeHosts`、`topCommand`）与跨卷存储占用明细（`storageUsedGib`、`storageBreakdown[]`）。

**两种标准接入拓扑：**

1. **纯内网拉取接入 `opl-ops-portal`（`#compute`）** *(推荐拥有独立机房门户的 HPC / GPU 集群采用)*：由内网主控原子生成 JSON 快照，配置 `providers.computeStatus.url`（内网主备 VIP 暴露的只读 `/compute-status.json` 端点）或 `filePath` 直拉渲染。所有内网拓扑与成员账单不出机房边界，并支持一键跳转 `#infra` 定位宿主机所在 42U 机柜 U 位。
2. **加密公网推送接入 `opl-status`（`/api/ingest/home-infra`）** *(推荐无独立内网门户的零散工作站组或个人实验室采用)*：使用空间专属 `Bearer opls_...` 令牌推送同一份 JSON 至 `opl-status` 多人共享大屏或个人密文空间；当团队后续演进至独立 `opl-ops-portal` 门户时，可在 `opl-status` 中通过 `retiredSharedSpaceSlugs` 声明式清理旧共享空间，避免停推后触发离线死信误报。

## 本地校验与开源零泄露门禁

```bash
npm run check:public   # 开源零隐私泄露扫描（拦截私有域名、内网/源站 IP、云账单 ID 与密钥块）
npm run check:web      # 前端 ES 模块语法与 48px OPL Workbench 令牌一致性检查
npm test               # 全量零泄露检查 + 前端规范检查 + Python 状态机与并发缓存单测
```

## 开源许可

本项目采用 Apache-2.0 许可证开源。详见 [LICENSE](LICENSE) · [NOTICE](NOTICE) · [安全策略](SECURITY.md) · [贡献指南](CONTRIBUTING.md)。
