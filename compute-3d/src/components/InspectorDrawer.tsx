import { Cpu, Database, ExternalLink, HardDrive, Layers, MapPin, Sparkles, X, Zap } from 'lucide-react';
import type { AccelPlatform3D, CpuNode3D, PodSlot3D, StorageUnit3D } from '../types';
import { normalizeUserKey } from '../data/adapter';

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

function stateBadgeLabel(state: PodSlot3D['state']): { text: string; cls: string } {
  if (state === 'free') return { text: '空闲可直连', cls: 'is-free' };
  if (state === 'hold') return { text: '低负载占卡 (≤5%)', cls: 'is-hold' };
  if (state === 'active') return { text: '高算力运行中', cls: 'is-busy' };
  if (state === 'service') return { text: '公共推理常驻', cls: 'is-service' };
  if (state === 'reserved') return { text: '调度预留', cls: 'is-muted' };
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
    const badge = stateBadgeLabel(pod.state);
    const ownerKey = normalizeUserKey(pod.ownerId);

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
                style={{ width: `${Math.max(3, Math.round(pod.vramRatio * 100))}%` }}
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
                style={{ width: `${Math.max(2, Math.round(pod.utilPct))}%` }}
              />
            </div>
          </div>
        </div>

        <div className="c3d-kv-grid">
          <div className="c3d-kv">
            <span>当前占用者</span>
            <strong>{pod.ownerName || pod.serviceLabel || (pod.state === 'free' ? '未占用 (可申请)' : '--')}</strong>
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

        {pod.state === 'hold' && (
          <div className="c3d-hold-callout">
            此卡槽显存已被交互会话驻留，但计算核心利用率 ≤ 5%（沙盘中显示为<strong>打盹小人 zZ</strong>）。若调试已结束，释放会话即可让出显存舱位。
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
              <span>查看 {pod.ownerName || pod.ownerId} 的跨节点资源星座</span>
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
            <span className="c3d-pill is-service">常驻服务: {platform.serviceSummary}</span>
          ) : platform.freeCards > 0 ? (
            <span className="c3d-pill is-free">空闲 {platform.freeCards}/{platform.totalCards} 卡</span>
          ) : platform.holdCards > 0 ? (
            <span className="c3d-pill is-hold">低负载占卡 {platform.holdCards} 卡</span>
          ) : (
            <span className="c3d-pill is-busy">满载运行</span>
          )}
        </div>

        <div className="c3d-kv-grid">
          <div className="c3d-kv">
            <span>空闲显存池</span>
            <strong>
              {platform.freeVramGib.toFixed(0)} / {platform.totalVramGib.toFixed(0)} GiB
            </strong>
          </div>
          <div className="c3d-kv">
            <span>平均核心算力</span>
            <strong>{platform.avgUtilPct}%</strong>
          </div>
          <div className="c3d-kv">
            <span>节点 CPU / 内存</span>
            <strong>
              空闲 {platform.freeCores}/{platform.cpuCores} 核 · {Math.round(platform.memTotalGib)}G
            </strong>
          </div>
        </div>

        {!platform.isInferenceService && (
          <div className="c3d-mini-slots">
            {platform.pods.map((pod) => {
              const b = stateBadgeLabel(pod.state);
              return (
                <button
                  key={pod.id}
                  type="button"
                  className={`c3d-mini-slot ${b.cls}`}
                  onClick={() => onSelectPodInPlatform(platform, pod)}
                >
                  <span>#{pod.index}</span>
                  <span>{pod.state === 'free' ? '空闲' : `${pod.utilPct.toFixed(0)}%`}</span>
                </button>
              );
            })}
          </div>
        )}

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
            空闲 {node.freeCores} / {node.totalCores} 核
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
                <span>{u.displayName}</span>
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
  const stateLabel =
    unit.readOnly || unit.capacityState === 'readonly'
      ? '只读挂载'
      : unit.capacityState === 'critical'
        ? '临界禁写'
        : unit.capacityState === 'high_watermark'
          ? '高水位限写'
          : unit.capacityState === 'elevated'
            ? '容量偏高'
            : '正常可写';
  const stateTone =
    unit.readOnly || unit.capacityState === 'readonly'
      ? 'is-service'
      : unit.capacityState === 'critical' || unit.capacityState === 'high_watermark' || unit.capacityState === 'elevated'
        ? 'is-hold'
        : 'is-free';
  return (
    <aside className="c3d-inspector" aria-label="共享存储池详情面板">
      <div className="c3d-insp-head">
        <div>
          <div className="c3d-insp-eyebrow">
            {unit.readOnly ? <HardDrive size={13} /> : <Database size={13} />}
            <span>{unit.readOnly ? '只读冷归档保险库 (猫头鹰值守)' : unit.missionTag || '高速并行共享存储罐'}</span>
          </div>
          <h3 className="c3d-insp-title">{unit.shortTitle}</h3>
        </div>
        <button type="button" className="c3d-icon-close" onClick={onClose} aria-label="关闭详情">
          <X size={15} />
        </button>
      </div>

      <div className="c3d-insp-badges">
        <span className={`c3d-pill ${stateTone}`}>{stateLabel}</span>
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
              className={`c3d-bar-fill ${stateTone}`}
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
      {unit.guidance && <p className="c3d-insp-note">{unit.guidance}</p>}
    </aside>
  );
}
