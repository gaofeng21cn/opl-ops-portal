import { Cpu, Database, ExternalLink, HardDrive, Layers, MapPin, Sparkles, X, Zap } from 'lucide-react';
import type { AccelPlatform3D, CpuNode3D, PodSlot3D, StorageUnit3D } from '../types';
import { fmtCompactGib, normalizeUserKey } from '../data/adapter';

export type InspectorSelection =
  | { kind: 'pod'; platform: AccelPlatform3D; pod: PodSlot3D }
  | { kind: 'platform'; platform: AccelPlatform3D }
  | { kind: 'cpu'; node: CpuNode3D }
  | { kind: 'storage'; unit: StorageUnit3D }
  | null;

interface InspectorDrawerProps {
  selection: InspectorSelection;
  onClose: () => void;
  onLocateInfra: (nodeId: string) => void;
  onFocusUser: (userKey: string) => void;
  onSelectPodInPlatform: (platform: AccelPlatform3D, pod: PodSlot3D) => void;
}

function stateBadgeLabel(pod: PodSlot3D): { text: string; cls: string } {
  if (pod.state === 'free') return { text: '空闲可直连', cls: 'is-free' };
  if (pod.state === 'hold') return { text: '交互占卡打盹 (≤5%)', cls: 'is-hold' };
  if (pod.isLowUtil) return { text: '作业低算力空转 (≤5%)', cls: 'is-hold' };
  if (pod.state === 'active') return { text: '高算力运行中', cls: 'is-busy' };
  if (pod.state === 'service') return { text: '公共推理常驻', cls: 'is-service' };
  if (pod.state === 'reserved') return { text: '调度预留', cls: 'is-muted' };
  return { text: '离线维护', cls: 'is-bad' };
}

export function InspectorDrawer({
  selection,
  onClose,
  onLocateInfra,
  onFocusUser,
  onSelectPodInPlatform,
}: InspectorDrawerProps) {
  if (!selection) return null;

  if (selection.kind === 'pod') {
    const { platform, pod } = selection;
    const badge = stateBadgeLabel(pod);
    const ownerKey = pod.ownerKey || normalizeUserKey(pod.ownerId);

    return (
      <aside className="c3d-inspector" aria-label="加速卡槽详情面板">
        <div className="c3d-insp-head">
          <div>
            <div className="c3d-insp-eyebrow">
              <Zap size={13} />
              <span>{platform.nodeId} · 单卡物理舱位</span>
            </div>
            <h3 className="c3d-insp-title">
              {pod.prefixLabel} · {pod.modelShort}
            </h3>
          </div>
          <button type="button" className="c3d-icon-close" onClick={onClose} aria-label="关闭详情">
            <X size={15} />
          </button>
        </div>

        <div className="c3d-insp-badges">
          <span className={`c3d-pill ${badge.cls}`}>{badge.text}</span>
          {platform.partitionId && <span className="c3d-pill is-mono">分区: {platform.partitionId}</span>}
        </div>

        <div className="c3d-insp-meters">
          <div className="c3d-meter-box">
            <div className="c3d-meter-row">
              <span>显存占用 (液位高度)</span>
              <strong>
                {pod.vramUsedGib.toFixed(1)} / {pod.vramTotalGib.toFixed(0)} GiB ({Math.round(pod.vramRatio * 100)}%)
              </strong>
            </div>
            <div className="c3d-bar">
              <div
                className={`c3d-bar-fill ${badge.cls}`}
                style={{
                  width: `${Math.max(3, Math.round(pod.vramRatio * 100))}%`,
                  background: pod.ownerKey && !pod.isLowUtil ? pod.ownerColorHex : undefined,
                }}
              />
            </div>
          </div>

          <div className="c3d-meter-box">
            <div className="c3d-meter-row">
              <span>算力利用率 (涡轮转速)</span>
              <strong>{pod.utilPct.toFixed(0)}%</strong>
            </div>
            <div className="c3d-bar">
              <div
                className={`c3d-bar-fill ${badge.cls}`}
                style={{
                  width: `${Math.max(2, Math.round(pod.utilPct))}%`,
                  background: pod.ownerKey && !pod.isLowUtil ? pod.ownerColorHex : undefined,
                }}
              />
            </div>
          </div>
        </div>

        <div className="c3d-kv-grid">
          <div className="c3d-kv">
            <span>当前占用者</span>
            <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {pod.ownerKey && (
                <span className="c3d-user-swatch" style={{ background: pod.ownerColorHex }} />
              )}
              <span>
                {pod.ownerName ||
                  (pod.state === 'service' ? platform.serviceSummary : '') ||
                  (pod.state === 'free' ? '未占用 (可申请)' : '--')}
              </span>
            </strong>
          </div>
          {(pod.tempC !== null || pod.powerW !== null) && (
            <div className="c3d-kv">
              <span>核心温度 / 功耗</span>
              <strong>
                {pod.tempC !== null ? `${pod.tempC}°C` : '--'} · {pod.powerW !== null ? `${pod.powerW}W` : '--'}
              </strong>
            </div>
          )}
        </div>

        {pod.isLowUtil && (
          <div className="c3d-hold-callout">
            此卡槽显存已被驻留（{pod.vramUsedGib.toFixed(1)} GiB），但计算核心利用率 ≤ 5%（沙盘顶部显示<strong>琥珀警示环</strong>）。若任务等待或调试已结束，释放会话即可让出显存舱位。
          </div>
        )}

        <div className="c3d-insp-actions">
          {ownerKey && (
            <button
              type="button"
              className="c3d-btn c3d-btn-secondary"
              onClick={() => onFocusUser(ownerKey)}
            >
              <Sparkles size={13} />
              <span>点亮 {pod.ownerName || pod.ownerId} 的跨节点资源星座</span>
            </button>
          )}

          {platform.quickLaunches.map((ql) => (
            <a
              key={ql.label}
              href={ql.url}
              target={ql.external ? '_blank' : '_top'}
              rel={ql.external ? 'noopener noreferrer' : undefined}
              className="c3d-btn c3d-btn-primary"
            >
              <span>{ql.label}</span>
              <ExternalLink size={13} />
            </a>
          ))}

          {platform.canLocateInfra && (
            <button
              type="button"
              className="c3d-btn c3d-btn-ghost"
              onClick={() => onLocateInfra(platform.nodeId)}
            >
              <MapPin size={13} />
              <span>定位 42U 物理机柜 U位</span>
            </button>
          )}
        </div>
      </aside>
    );
  }

  if (selection.kind === 'platform') {
    const { platform } = selection;
    return (
      <aside className="c3d-inspector" aria-label="加速节点详情面板">
        <div className="c3d-insp-head">
          <div>
            <div className="c3d-insp-eyebrow">
              <Layers size={13} />
              <span>{platform.isInferenceService ? '公共大模型推理玻璃穹顶' : 'AI 加速阵列节点'}</span>
            </div>
            <h3 className="c3d-insp-title">{platform.nodeId}</h3>
          </div>
          <button type="button" className="c3d-icon-close" onClick={onClose} aria-label="关闭详情">
            <X size={15} />
          </button>
        </div>

        <div className="c3d-insp-badges">
          <span className="c3d-pill is-mono">{platform.specSummary}</span>
          {platform.isInferenceService ? (
            <span className="c3d-pill is-service">{platform.serviceSummary}</span>
          ) : platform.freeCards > 0 ? (
            <span className="c3d-pill is-free">空闲 {platform.freeCards}/{platform.totalCards} 卡</span>
          ) : platform.lowUtilCards > 0 ? (
            <span className="c3d-pill is-hold">低算力占卡 {platform.lowUtilCards} 卡</span>
          ) : (
            <span className="c3d-pill is-busy">满载运行 ({platform.totalCards} 卡)</span>
          )}
        </div>

        <div className="c3d-kv-grid">
          <div className="c3d-kv">
            <span>显存已用 / 总量</span>
            <strong>
              {platform.usedVramGib.toFixed(0)} / {platform.totalVramGib.toFixed(0)} GiB (余{' '}
              {platform.freeVramGib.toFixed(0)}G)
            </strong>
          </div>
          <div className="c3d-kv">
            <span>平均核心算力</span>
            <strong>{platform.avgUtilPct}%</strong>
          </div>
          <div className="c3d-kv">
            <span>节点 CPU / 内存</span>
            <strong>
              空闲 {platform.freeCores}/{platform.cpuCores} 核 · 已用 {Math.round(platform.memUsedGib)}/
              {Math.round(platform.memTotalGib)}G
            </strong>
          </div>
        </div>

        {/* Per-Owner Quantitative Breakdown inside Platform Drawer */}
        {!platform.isInferenceService && platform.ownerShares.length > 0 && (
          <div className="c3d-user-chip-list">
            {platform.ownerShares.map((sh) => (
              <button
                key={sh.userKey}
                type="button"
                className="c3d-mini-user-btn"
                onClick={() => onFocusUser(sh.userKey)}
              >
                <span className="c3d-user-swatch" style={{ background: sh.colorHex }} />
                <strong>{sh.displayName}</strong>
                <span className="c3d-muted">
                  {sh.cards}卡 · {fmtCompactGib(sh.vramGib)} · 算力{sh.avgUtilPct}%
                  {sh.lowUtilCards > 0 ? ` (${sh.lowUtilCards}空转)` : ''}
                </span>
              </button>
            ))}
          </div>
        )}

        <div className="c3d-mini-slots">
          {platform.pods.map((pod) => {
            const b = stateBadgeLabel(pod);
            return (
              <button
                key={pod.id}
                type="button"
                className={`c3d-mini-slot ${b.cls}`}
                style={
                  pod.ownerKey && !pod.isLowUtil
                    ? { borderColor: pod.ownerColorHex }
                    : undefined
                }
                onClick={() => onSelectPodInPlatform(platform, pod)}
                title={pod.ownerName ? `${pod.prefixLabel} · ${pod.ownerName}` : pod.prefixLabel}
              >
                <span>
                  #{pod.index} {pod.ownerName ? pod.ownerName.slice(0, 2) : ''}
                </span>
                <span>
                  {pod.state === 'free'
                    ? '空'
                    : `${Math.round(pod.vramUsedGib)}G/${pod.utilPct.toFixed(0)}%`}
                </span>
              </button>
            );
          })}
        </div>

        <div className="c3d-insp-actions">
          {platform.quickLaunches.map((ql) => (
            <a
              key={ql.label}
              href={ql.url}
              target={ql.external ? '_blank' : '_top'}
              rel={ql.external ? 'noopener noreferrer' : undefined}
              className="c3d-btn c3d-btn-primary"
            >
              <span>{ql.label}</span>
              <ExternalLink size={13} />
            </a>
          ))}
          {platform.canLocateInfra && (
            <button
              type="button"
              className="c3d-btn c3d-btn-ghost"
              onClick={() => onLocateInfra(platform.nodeId)}
            >
              <MapPin size={13} />
              <span>定位 42U 物理机柜 U位</span>
            </button>
          )}
        </div>
      </aside>
    );
  }

  if (selection.kind === 'cpu') {
    const { node } = selection;
    return (
      <aside className="c3d-inspector" aria-label="CPU 节点详情面板">
        <div className="c3d-insp-head">
          <div>
            <div className="c3d-insp-eyebrow">
              <Cpu size={13} />
              <span>{node.archetype === 'bigmem' ? '大内存液冷计算塔' : 'Slurm 高密并行刀片'}</span>
            </div>
            <h3 className="c3d-insp-title">{node.nodeId}</h3>
          </div>
          <button type="button" className="c3d-icon-close" onClick={onClose} aria-label="关闭详情">
            <X size={15} />
          </button>
        </div>

        <div className="c3d-insp-badges">
          <span className={`c3d-pill ${node.freeCores >= 16 ? 'is-free' : 'is-busy'}`}>
            已分配 {node.allocCores}/{node.totalCores} 核 (空 {node.freeCores} 核)
          </span>
          {node.partitionId && <span className="c3d-pill is-mono">分区: {node.partitionId}</span>}
        </div>

        <div className="c3d-insp-meters">
          <div className="c3d-meter-box">
            <div className="c3d-meter-row">
              <span>内存液位</span>
              <strong>
                {node.memUsedGib.toFixed(0)} / {node.memTotalGib.toFixed(0)} GiB ({Math.round(node.memRatio * 100)}%)
              </strong>
            </div>
            <div className="c3d-bar">
              <div
                className={`c3d-bar-fill ${node.memRatio >= 0.88 ? 'is-hold' : 'is-busy'}`}
                style={{ width: `${Math.max(3, Math.round(node.memRatio * 100))}%` }}
              />
            </div>
          </div>

          <div className="c3d-meter-box">
            <div className="c3d-meter-row">
              <span>CPU 核心分配率</span>
              <strong>{Math.round(node.coreRatio * 100)}% (负载 {node.cpuUtilPct.toFixed(0)}%)</strong>
            </div>
            <div className="c3d-bar">
              <div
                className="c3d-bar-fill is-busy"
                style={{ width: `${Math.max(3, Math.round(node.coreRatio * 100))}%` }}
              />
            </div>
          </div>
        </div>

        {node.topUsers.length > 0 && (
          <div className="c3d-user-chip-list">
            {node.topUsers.map((u) => (
              <button
                key={u.userKey}
                type="button"
                className="c3d-mini-user-btn"
                onClick={() => onFocusUser(u.userKey)}
              >
                <span className="c3d-user-swatch" style={{ background: u.colorHex }} />
                <strong>{u.displayName}</strong>
                <span className="c3d-muted">{Math.round(u.cpuCores)}核 · {Math.round(u.memGib)}G</span>
              </button>
            ))}
          </div>
        )}

        <div className="c3d-insp-actions">
          {node.quickLaunches.map((ql) => (
            <a
              key={ql.label}
              href={ql.url}
              target={ql.external ? '_blank' : '_top'}
              rel={ql.external ? 'noopener noreferrer' : undefined}
              className="c3d-btn c3d-btn-primary"
            >
              <span>{ql.label}</span>
              <ExternalLink size={13} />
            </a>
          ))}
          {node.canLocateInfra && (
            <button
              type="button"
              className="c3d-btn c3d-btn-ghost"
              onClick={() => onLocateInfra(node.nodeId)}
            >
              <MapPin size={13} />
              <span>定位 42U 物理机柜 U位</span>
            </button>
          )}
        </div>
      </aside>
    );
  }

  const { unit } = selection;
  return (
    <aside className="c3d-inspector" aria-label="共享存储池详情面板">
      <div className="c3d-insp-head">
        <div>
          <div className="c3d-insp-eyebrow">
            {unit.readOnly ? <HardDrive size={13} /> : <Database size={13} />}
            <span>{unit.readOnly ? '只读冷归档保险库 (猫头鹰值守)' : '高速并行共享存储罐'}</span>
          </div>
          <h3 className="c3d-insp-title">{unit.shortTitle}</h3>
        </div>
        <button type="button" className="c3d-icon-close" onClick={onClose} aria-label="关闭详情">
          <X size={15} />
        </button>
      </div>

      <div className="c3d-insp-badges">
        <span className={`c3d-pill ${unit.readOnly ? 'is-service' : unit.usedPct >= 83 ? 'is-hold' : 'is-free'}`}>
          {unit.readOnly ? '只读挂载' : unit.archetype === 'silo_primary' ? '推荐新建项目写入' : '高水位活跃区'}
        </span>
        {unit.mountPath && <span className="c3d-pill is-mono">{unit.mountPath}</span>}
      </div>

      <div className="c3d-insp-meters">
        <div className="c3d-meter-box">
          <div className="c3d-meter-row">
            <span>存储池液位</span>
            <strong>
              已用 {unit.usedPct.toFixed(1)}% · 总计 {unit.capacityText}
            </strong>
          </div>
          <div className="c3d-bar">
            <div
              className={`c3d-bar-fill ${unit.readOnly ? 'is-service' : unit.usedPct >= 83 ? 'is-hold' : 'is-free'}`}
              style={{ width: `${Math.max(3, Math.round(unit.usedPct))}%` }}
            />
          </div>
        </div>
      </div>

      <div className="c3d-kv-grid">
        <div className="c3d-kv">
          <span>可用余量</span>
          <strong>{unit.readOnly ? '只读保护归档' : unit.freeText}</strong>
        </div>
      </div>
    </aside>
  );
}
