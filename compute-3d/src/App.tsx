import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Compass, RotateCcw, Sparkles, Users, Volume2, VolumeX } from 'lucide-react';
import { soundFx } from './audio/soundFx';
import { CommonsScene, type CameraPresetTarget } from './components/CommonsScene';
import { InspectorDrawer, type InspectorSelection } from './components/InspectorDrawer';
import { buildCommonsSceneGraph, fmtCompactGib, fmtStorageGib, normalizeUserKey } from './data/adapter';
import { DEMO_COMPUTE_ENVELOPE, DEMO_PORTAL_CFG } from './data/demoSnapshot';
import type {
  AccelPlatform3D,
  ComputeLiveEnvelope,
  ComputePortalCfg,
  CpuNode3D,
  FilterMode,
  PodSlot3D,
  StorageUnit3D,
  ThemeMode,
  UserConstellationProfile,
} from './types';

interface ParentSyncPayload {
  source?: string;
  type?: string;
  payload?: ComputeLiveEnvelope | null;
  cfg?: ComputePortalCfg;
  viewer?: { username?: string; isAdmin?: boolean } | null;
  theme?: ThemeMode;
  filterMode?: FilterMode;
  locatableNodeIds?: string[];
}

declare global {
  interface Window {
    __OPL_COMPUTE_3D_BOOT__?: ParentSyncPayload;
  }
}

function readInitialBootState(): {
  envelope: ComputeLiveEnvelope;
  cfg: ComputePortalCfg;
  viewerUsername: string;
  theme: ThemeMode;
  filterMode: FilterMode;
  locatableIds: Set<string>;
  isDemo: boolean;
  initialFocusUser: string | null;
} {
  const qs = new URLSearchParams(window.location.search);
  const qsTheme = qs.get('theme');
  const qsFilter = qs.get('filter');
  const qsMe = qs.get('me') || '';
  const qsFocus = qs.get('focusUser');
  const forceDemo = qs.get('demo') === '1';

  let parentBoot: ParentSyncPayload | undefined;
  if (!forceDemo) {
    try {
      if (window.__OPL_COMPUTE_3D_BOOT__) {
        parentBoot = window.__OPL_COMPUTE_3D_BOOT__;
      } else if (window.parent && window.parent !== window && window.parent.__OPL_COMPUTE_3D_BOOT__) {
        parentBoot = window.parent.__OPL_COMPUTE_3D_BOOT__;
      }
    } catch {
      // Cross-origin fallback falls back to postMessage
    }
  }

  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolvedTheme: ThemeMode =
    qsTheme === 'dark' || qsTheme === 'light'
      ? qsTheme
      : parentBoot?.theme === 'dark' || parentBoot?.theme === 'light'
        ? parentBoot.theme
        : prefersDark
          ? 'dark'
          : 'light';

  const resolvedFilter: FilterMode =
    qsFilter === 'free' || qsFilter === 'hold' || qsFilter === 'all'
      ? qsFilter
      : parentBoot?.filterMode || 'all';

  if (parentBoot?.payload?.available && parentBoot.payload.snapshot) {
    return {
      envelope: parentBoot.payload,
      cfg: parentBoot.cfg || {},
      viewerUsername: qsMe || parentBoot.viewer?.username || '',
      theme: resolvedTheme,
      filterMode: resolvedFilter,
      locatableIds: new Set(parentBoot.locatableNodeIds || []),
      isDemo: false,
      initialFocusUser: qsFocus ? normalizeUserKey(qsFocus) : null,
    };
  }

  return {
    envelope: DEMO_COMPUTE_ENVELOPE,
    cfg: DEMO_PORTAL_CFG,
    viewerUsername: qsMe,
    theme: resolvedTheme,
    filterMode: resolvedFilter,
    locatableIds: new Set(['accel-ppu-01', 'accel-a100-01', 'accel-rtx-01', 'accel-llm-01', 'cpu-bigmem-01']),
    isDemo: true,
    initialFocusUser: qsFocus ? normalizeUserKey(qsFocus) : null,
  };
}

const CAMERA_PRESETS: Record<
  'overview' | 'accel' | 'hold' | 'cpu' | 'storage' | 'llm',
  { label: string; pos: [number, number, number]; lookAt: [number, number, number] }
> = {
  overview: { label: '全景大厅', pos: [0.1, 15.2, 20.4], lookAt: [0.0, 0.50, 0.45] },
  accel: { label: 'AI 加速舱', pos: [2.3, 8.2, 11.8], lookAt: [2.05, 0.65, 1.35] },
  hold: { label: '低算力巡检', pos: [2.0, 6.2, 10.2], lookAt: [2.0, 0.65, 1.5] },
  cpu: { label: 'CPU 与大内存', pos: [-8.2, 8.6, 11.2], lookAt: [-7.5, 0.75, 1.4] },
  storage: { label: '存储与冷归档', pos: [-0.4, 7.2, 4.4], lookAt: [-0.2, 0.95, -5.4] },
  llm: { label: '大模型穹顶', pos: [11.4, 6.2, 8.6], lookAt: [9.05, 0.85, 0.85] },
};

function formatUserPrimaryMetric(u: UserConstellationProfile): string {
  const totalCards = u.activeCards + u.holdCards;
  if (totalCards > 0) {
    return `${totalCards}卡 · ${fmtCompactGib(u.totalVramGib)}`;
  }
  return `${Math.round(u.cpuCores)}核 · ${fmtCompactGib(u.memGib)}`;
}

function formatUserSecondaryMetric(u: UserConstellationProfile): string {
  const totalCards = u.activeCards + u.holdCards;
  const parts: string[] = [];
  if (totalCards > 0) {
    if (u.cpuCores >= 16) parts.push(`${Math.round(u.cpuCores)}核`);
    else if (u.memGib >= 64) parts.push(`${fmtCompactGib(u.memGib)}内存`);
    if (u.storageGib >= 512) parts.push(`${fmtCompactGib(u.storageGib)}盘`);
  } else {
    if (u.hostCount > 0) parts.push(`${u.hostCount}节点`);
    if (u.storageGib >= 512) parts.push(`${fmtCompactGib(u.storageGib)}盘`);
  }
  return parts.join(' · ');
}

export function App() {
  const initial = useMemo(() => readInitialBootState(), []);
  const [envelope, setEnvelope] = useState<ComputeLiveEnvelope>(initial.envelope);
  const [cfg, setCfg] = useState<ComputePortalCfg>(initial.cfg);
  const [viewerUsername, setViewerUsername] = useState<string>(initial.viewerUsername);
  const [theme, setTheme] = useState<ThemeMode>(initial.theme);
  const [filterMode, setFilterMode] = useState<FilterMode>(initial.filterMode);
  const [locatableIds, setLocatableIds] = useState<Set<string>>(initial.locatableIds);
  const [isDemo, setIsDemo] = useState<boolean>(initial.isDemo);

  const [pinnedUserKey, setPinnedUserKey] = useState<string | null>(initial.initialFocusUser);
  const [hoveredUserKey, setHoveredUserKey] = useState<string | null>(null);
  const [selection, setSelection] = useState<InspectorSelection>(null);
  const [activePreset, setActivePreset] = useState<keyof typeof CAMERA_PRESETS>('overview');
  const [cameraTarget, setCameraTarget] = useState<CameraPresetTarget | null>(null);
  const [soundOn, setSoundOn] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // Listen for live parent `#compute` updates via postMessage
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      const data = ev.data as ParentSyncPayload | undefined;
      if (!data || data.source !== 'opl-compute-portal' || data.type !== 'opl-compute-sync') return;
      if (data.theme === 'light' || data.theme === 'dark') setTheme(data.theme);
      if (data.filterMode === 'all' || data.filterMode === 'free' || data.filterMode === 'hold') {
        setFilterMode(data.filterMode);
      }
      if (data.cfg) setCfg(data.cfg);
      if (data.viewer && typeof data.viewer.username === 'string') {
        setViewerUsername(data.viewer.username);
      }
      if (Array.isArray(data.locatableNodeIds)) {
        setLocatableIds(new Set(data.locatableNodeIds));
      }
      if (data.payload?.available && data.payload.snapshot) {
        setEnvelope(data.payload);
        setIsDemo(false);
      }
    };
    window.addEventListener('message', onMessage);
    if (window.parent && window.parent !== window) {
      try {
        window.parent.postMessage({ source: 'opl-compute-3d', type: 'opl-compute-ready' }, window.location.origin);
      } catch {
        // ignore cross-frame boot edge cases
      }
    }
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const graph = useMemo(
    () => buildCommonsSceneGraph(envelope, cfg, viewerUsername, locatableIds, isDemo),
    [envelope, cfg, viewerUsername, locatableIds, isDemo],
  );

  const effectiveFocusedUserKey = pinnedUserKey || hoveredUserKey;
  const focusedUser = useMemo(
    () =>
      effectiveFocusedUserKey
        ? graph.users.find((u) => u.userKey === effectiveFocusedUserKey) || null
        : null,
    [graph.users, effectiveFocusedUserKey],
  );

  const flyToPreset = useCallback((key: keyof typeof CAMERA_PRESETS) => {
    const p = CAMERA_PRESETS[key];
    setActivePreset(key);
    setCameraTarget((prev) => ({
      pos: p.pos,
      lookAt: p.lookAt,
      nonce: (prev?.nonce || 0) + 1,
    }));
  }, []);

  useEffect(() => {
    if (filterMode === 'hold') {
      flyToPreset('hold');
    } else if (filterMode === 'free') {
      flyToPreset('accel');
    }
  }, [filterMode, flyToPreset]);

  const handleToggleUser = useCallback((userKey: string) => {
    setPinnedUserKey((prev) => {
      const next = prev === userKey ? null : userKey;
      if (next) soundFx.playSelect('constellation');
      return next;
    });
  }, []);

  const handleSelectPlatform = useCallback((platform: AccelPlatform3D) => {
    soundFx.playSelect(platform.freeCards > 0 ? 'free' : 'active');
    setSelection({ kind: 'platform', platform });
  }, []);

  const handleSelectPod = useCallback((platform: AccelPlatform3D, pod: PodSlot3D) => {
    soundFx.playSelect(pod.state === 'free' ? 'free' : pod.isLowUtil ? 'hold' : 'active');
    setSelection({ kind: 'pod', platform, pod });
  }, []);

  const handleSelectCpuNode = useCallback((node: CpuNode3D) => {
    soundFx.playSelect('active');
    setSelection({ kind: 'cpu', node });
  }, []);

  const handleSelectStorage = useCallback((unit: StorageUnit3D) => {
    soundFx.playSelect('active');
    setSelection({ kind: 'storage', unit });
  }, []);

  const handleLocateInfra = useCallback((nodeId: string) => {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(
        { source: 'opl-compute-3d', type: 'opl-locate-infra', nodeId },
        window.location.origin,
      );
    }
  }, []);

  const handleFilterChange = useCallback((nextMode: FilterMode) => {
    setFilterMode(nextMode);
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(
        { source: 'opl-compute-3d', type: 'opl-set-filter', filterMode: nextMode },
        window.location.origin,
      );
    }
  }, []);

  const selectedNodeId =
    selection?.kind === 'platform' || selection?.kind === 'pod'
      ? selection.platform.nodeId
      : selection?.kind === 'cpu'
        ? selection.node.nodeId
        : null;
  const selectedPodId = selection?.kind === 'pod' ? selection.pod.id : null;
  const selectedStorageId = selection?.kind === 'storage' ? selection.unit.id : null;

  const lowUtilCount = Math.max(graph.summary.dispatchCardsHold, graph.summary.dispatchCardsLowUtil);

  return (
    <div className={`c3d-root theme-${theme}`}>
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ position: CAMERA_PRESETS.overview.pos, fov: 32, near: 0.2, far: 90 }}
      >
        <Suspense fallback={null}>
          <CommonsScene
            graph={graph}
            theme={theme}
            filterMode={filterMode}
            selectedNodeId={selectedNodeId}
            selectedPodId={selectedPodId}
            selectedStorageId={selectedStorageId}
            focusedUser={focusedUser}
            cameraTarget={cameraTarget}
            onSelectPlatform={handleSelectPlatform}
            onSelectPod={handleSelectPod}
            onSelectCpuNode={handleSelectCpuNode}
            onSelectStorage={handleSelectStorage}
            onSelectUser={handleToggleUser}
            onHoverUser={setHoveredUserKey}
            onClearSelection={() => {
              setSelection(null);
              setPinnedUserKey(null);
            }}
          />
        </Suspense>
      </Canvas>

      {/* Top-Left Cognitive Legend & Camera Zone Presets */}
      <div className="c3d-hud-topleft">
        <div className="c3d-legend-bar">
          <button
            type="button"
            className={`c3d-legend-chip ${filterMode === 'free' ? 'is-active' : ''}`}
            onClick={() => handleFilterChange(filterMode === 'free' ? 'all' : 'free')}
            title="点击聚焦有空闲可直连的加速卡槽"
          >
            <span className="c3d-swatch is-free" />
            <span>空闲绿坞 ({graph.summary.dispatchCardsFree}/{graph.summary.dispatchCardsTotal}卡)</span>
          </button>
          <span className="c3d-legend-item">
            <span className="c3d-swatch is-owner-rainbow" />
            <span>液柱颜色=占用人 · 液位=显存 · 转速=算力</span>
          </span>
          <button
            type="button"
            className={`c3d-legend-chip ${filterMode === 'hold' ? 'is-active' : ''}`}
            onClick={() => handleFilterChange(filterMode === 'hold' ? 'all' : 'hold')}
            title="点击聚焦占显存但算力≤5%的空转/打盹卡槽"
          >
            <span className="c3d-swatch is-hold" />
            <span>低算力占卡 zZ ({lowUtilCount})</span>
          </button>
          <span className="c3d-legend-item">
            <span className="c3d-swatch is-service" />
            <span>公共推理穹顶 ({graph.summary.serviceCardsTotal}卡)</span>
          </span>
        </div>

        <div className="c3d-preset-bar" role="toolbar" aria-label="区域镜头切换">
          <Compass size={13} className="c3d-preset-icon" />
          {(Object.keys(CAMERA_PRESETS) as Array<keyof typeof CAMERA_PRESETS>).map((key) => (
            <button
              key={key}
              type="button"
              className={`c3d-preset-btn ${activePreset === key ? 'is-active' : ''}`}
              onClick={() => flyToPreset(key)}
            >
              {CAMERA_PRESETS[key].label}
            </button>
          ))}
        </div>
      </div>

      {/* Top-Right Micro Controls */}
      <div className="c3d-hud-topright">
        {(pinnedUserKey || selection || filterMode !== 'all' || activePreset !== 'overview') && (
          <button
            type="button"
            className="c3d-icon-btn"
            title="重置全景与筛选"
            onClick={() => {
              setPinnedUserKey(null);
              setHoveredUserKey(null);
              setSelection(null);
              handleFilterChange('all');
              flyToPreset('overview');
            }}
          >
            <RotateCcw size={14} />
            <span>重置视图</span>
          </button>
        )}
        <button
          type="button"
          className={`c3d-icon-btn ${soundOn ? 'is-active' : ''}`}
          title={soundOn ? '关闭微缩大厅音效' : '开启微缩大厅交互音效'}
          onClick={() => setSoundOn(soundFx.toggle())}
        >
          {soundOn ? <Volume2 size={14} /> : <VolumeX size={14} />}
        </button>
      </div>

      {/* Focused User Constellation Breakdown Banner */}
      {focusedUser && (
        <div
          className="c3d-constellation-banner"
          style={{ borderColor: focusedUser.colorHex }}
        >
          <Sparkles size={14} style={{ color: focusedUser.colorHex }} />
          <strong>{focusedUser.isViewer ? `★ 我 (${focusedUser.displayName})` : focusedUser.displayName}</strong>
          <span>
            {focusedUser.activeCards + focusedUser.holdCards > 0
              ? `加速卡 ${focusedUser.activeCards + focusedUser.holdCards} 张 (${
                  focusedUser.gpuNodesSummary ? `${focusedUser.gpuNodesSummary} · ` : ''
                }显存 ${fmtCompactGib(focusedUser.totalVramGib)}${
                  focusedUser.lowUtilCards > 0 ? ` · ${focusedUser.lowUtilCards}卡≤5%` : ''
                }) · `
              : ''}
            {focusedUser.cpuCores > 0
              ? `CPU ${Math.round(focusedUser.cpuCores)} 核 · 内存 ${fmtCompactGib(focusedUser.memGib)} · `
              : ''}
            {focusedUser.storageGib > 0 ? `存储 ${fmtStorageGib(focusedUser.storageGib)}` : ''}
          </span>
          {pinnedUserKey && (
            <button
              type="button"
              className="c3d-banner-clear"
              onClick={() => setPinnedUserKey(null)}
            >
              退出锁定
            </button>
          )}
        </div>
      )}

      {/* Bottom Quantitative Active Usage Leaderboard Bar ("谁在用 · 用了多少") */}
      {graph.users.length > 0 && (
        <div className="c3d-user-dock" role="region" aria-label="谁在用与实时算力占用榜单">
          <span className="c3d-dock-label">
            <Users size={13} />
            <span>谁在用 · 用了多少:</span>
          </span>
          <div className="c3d-dock-scroll">
            {graph.users.slice(0, 8).map((u) => {
              const isPinned = pinnedUserKey === u.userKey;
              const isHovered = hoveredUserKey === u.userKey;
              const sec = formatUserSecondaryMetric(u);
              return (
                <button
                  key={u.userKey}
                  type="button"
                  className={`c3d-user-pill ${isPinned || isHovered ? 'is-active' : ''} ${
                    u.lowUtilCards > 0 ? 'has-hold' : ''
                  }`}
                  style={
                    isPinned || isHovered
                      ? { borderColor: u.colorHex, boxShadow: `0 0 0 1px ${u.colorHex}` }
                      : undefined
                  }
                  onMouseEnter={() => setHoveredUserKey(u.userKey)}
                  onMouseLeave={() => setHoveredUserKey(null)}
                  onClick={() => handleToggleUser(u.userKey)}
                  title="悬停预览跨节点资源连线，点击锁定"
                >
                  <span className="c3d-user-dot" style={{ background: u.colorHex }} />
                  <span className="c3d-user-name">
                    {u.isViewer ? `★我·${u.displayName}` : u.displayName}
                  </span>
                  <span className="c3d-user-primary">{formatUserPrimaryMetric(u)}</span>
                  {u.lowUtilCards > 0 && (
                    <span className="c3d-user-low">zZ×{u.lowUtilCards}</span>
                  )}
                  {sec && <span className="c3d-user-meta">{sec}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Right-Hand Hardware & Slot Quick-Launch Inspector */}
      <InspectorDrawer
        selection={selection}
        onClose={() => setSelection(null)}
        onLocateInfra={handleLocateInfra}
        onFocusUser={handleToggleUser}
        onSelectPodInPlatform={handleSelectPod}
      />
    </div>
  );
}
