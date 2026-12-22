import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Compass, RotateCcw, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { soundFx } from './audio/soundFx';
import { CommonsScene, type CameraPresetTarget } from './components/CommonsScene';
import { InspectorDrawer, type InspectorSelection } from './components/InspectorDrawer';
import { buildCommonsSceneGraph, fmtStorageGib, normalizeUserKey } from './data/adapter';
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
      if (window.parent && window.parent !== window && window.parent.__OPL_COMPUTE_3D_BOOT__) {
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
  overview: { label: '全景大厅', pos: [0.1, 14.8, 19.6], lookAt: [0.0, 0.55, 0.25] },
  accel: { label: 'AI 加速舱', pos: [2.4, 7.8, 11.2], lookAt: [2.15, 0.65, 1.2] },
  hold: { label: '占卡打盹巡检', pos: [1.9, 5.8, 9.6], lookAt: [1.9, 0.65, 1.4] },
  cpu: { label: 'CPU 与大内存', pos: [-8.2, 8.2, 10.6], lookAt: [-7.4, 0.75, 1.2] },
  storage: { label: '存储与冷归档', pos: [-0.4, 7.2, 4.4], lookAt: [-0.2, 0.95, -5.4] },
  llm: { label: '大模型穹顶', pos: [11.2, 6.2, 8.4], lookAt: [9.15, 0.85, 0.85] },
};

export function App() {
  const initial = useMemo(() => readInitialBootState(), []);
  const [envelope, setEnvelope] = useState<ComputeLiveEnvelope>(initial.envelope);
  const [cfg, setCfg] = useState<ComputePortalCfg>(initial.cfg);
  const [viewerUsername, setViewerUsername] = useState<string>(initial.viewerUsername);
  const [theme, setTheme] = useState<ThemeMode>(initial.theme);
  const [filterMode, setFilterMode] = useState<FilterMode>(initial.filterMode);
  const [locatableIds, setLocatableIds] = useState<Set<string>>(initial.locatableIds);
  const [isDemo, setIsDemo] = useState<boolean>(initial.isDemo);

  const [focusedUserKey, setFocusedUserKey] = useState<string | null>(initial.initialFocusUser);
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

  const focusedUser = useMemo(
    () => (focusedUserKey ? graph.users.find((u) => u.userKey === focusedUserKey) || null : null),
    [graph.users, focusedUserKey],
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

  // Automatically swing camera closer when parent switches filterMode to 'hold'
  useEffect(() => {
    if (filterMode === 'hold') {
      flyToPreset('hold');
    } else if (filterMode === 'free') {
      flyToPreset('accel');
    }
  }, [filterMode, flyToPreset]);

  const handleToggleUser = useCallback((userKey: string) => {
    setFocusedUserKey((prev) => {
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
    soundFx.playSelect(pod.state === 'free' ? 'free' : pod.state === 'hold' ? 'hold' : 'active');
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
            onClearSelection={() => {
              setSelection(null);
              setFocusedUserKey(null);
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
            <span>空闲可领 ({graph.summary.dispatchCardsFree})</span>
          </button>
          <span className="c3d-legend-item">
            <span className="c3d-swatch is-busy" />
            <span>算力运行 (液位=显存 · 转速=算力)</span>
          </span>
          <button
            type="button"
            className={`c3d-legend-chip ${filterMode === 'hold' ? 'is-active' : ''}`}
            onClick={() => handleFilterChange(filterMode === 'hold' ? 'all' : 'hold')}
            title="点击聚焦占显存但算力≤5%的打盹卡槽"
          >
            <span className="c3d-swatch is-hold" />
            <span>占卡打盹 zZ ({graph.summary.dispatchCardsHold})</span>
          </button>
          <span className="c3d-legend-item">
            <span className="c3d-swatch is-service" />
            <span>公共大模型穹顶 ({graph.summary.serviceCardsTotal}卡)</span>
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
        {(focusedUser || selection || filterMode !== 'all' || activePreset !== 'overview') && (
          <button
            type="button"
            className="c3d-icon-btn"
            title="重置全景与筛选"
            onClick={() => {
              setFocusedUserKey(null);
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

      {/* Focused User Constellation Banner */}
      {focusedUser && (
        <div className="c3d-constellation-banner">
          <Sparkles size={14} style={{ color: focusedUser.colorHex }} />
          <strong>{focusedUser.isViewer ? `★ 我 (${focusedUser.displayName})` : focusedUser.displayName}</strong>
          <span>
            跨节点资源星座：
            {focusedUser.activeCards > 0 ? `运行 ${focusedUser.activeCards} 卡 · ` : ''}
            {focusedUser.holdCards > 0 ? `低负载占卡 ${focusedUser.holdCards} 卡 · ` : ''}
            {focusedUser.cpuCores > 0 ? `CPU ${Math.round(focusedUser.cpuCores)} 核 · ` : ''}
            {focusedUser.storageGib > 0 ? `存储 ${fmtStorageGib(focusedUser.storageGib)}` : ''}
          </span>
          <button
            type="button"
            className="c3d-banner-clear"
            onClick={() => setFocusedUserKey(null)}
          >
            退出连线
          </button>
        </div>
      )}

      {/* Bottom Floating Active Researcher Constellation Bar */}
      {graph.users.length > 0 && (
        <div className="c3d-user-dock" role=" region" aria-label="活跃科研人员跨节点星座">
          <span className="c3d-dock-label">
            <Sparkles size={12} />
            <span>跨节点资源星座:</span>
          </span>
          <div className="c3d-dock-scroll">
            {graph.users.slice(0, 8).map((u) => {
              const active = focusedUserKey === u.userKey;
              return (
                <button
                  key={u.userKey}
                  type="button"
                  className={`c3d-user-pill ${active ? 'is-active' : ''} ${u.holdCards > 0 ? 'has-hold' : ''}`}
                  onClick={() => handleToggleUser(u.userKey)}
                >
                  <span className="c3d-user-dot" style={{ background: u.colorHex }} />
                  <span className="c3d-user-name">
                    {u.isViewer ? `★ 我·${u.displayName}` : u.displayName}
                  </span>
                  <span className="c3d-user-meta">
                    {u.activeCards + u.holdCards > 0
                      ? `${u.activeCards + u.holdCards}卡${u.holdCards > 0 ? '(zZ)' : ''}`
                      : `${Math.round(u.cpuCores)}核`}
                  </span>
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
