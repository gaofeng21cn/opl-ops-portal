import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Aperture, Pause, Play, RotateCcw, Sparkles, Video, Volume2, VolumeX } from 'lucide-react';
import * as THREE from 'three';
import { soundFx } from './audio/soundFx';
import {
  CommonsScene,
  DEFAULT_CAMPUS_CAM_FOV,
  DEFAULT_CAMPUS_CAM_POS,
  DEFAULT_CAMPUS_CAM_TARGET,
  type CameraPresetTarget,
} from './components/CommonsScene';
import { InspectorDrawer, type InspectorSelection } from './components/InspectorDrawer';
import { buildCommonsSceneGraph, fmtStorageGib } from './data/adapter';
import {
  postComputeHostAction,
  readInitialComputeBootState,
  subscribeComputeHostSync,
} from '@sdk/bridge';
import { DEMO_COMPUTE_ENVELOPE, DEMO_PORTAL_CFG } from '@sdk/demoSnapshot';
import { getCampusTheme } from './scene/themePalette';
import type {
  AccelPlatform3D,
  ColorMode,
  ComputeLiveEnvelope,
  ComputePortalCfg,
  CpuNode3D,
  FilterMode,
  HoverBadgeInfo,
  PodSlot3D,
  StorageUnit3D,
  ThemeMode,
} from './types';

type CameraBookmarkId = 'overview' | 'ai' | 'cpu' | 'llm' | 'storage';

const CAMERA_BOOKMARKS: Array<{
  id: CameraBookmarkId;
  label: string;
  pos: [number, number, number];
  lookAt: [number, number, number];
  zoomMul: number;
}> = [
  { id: 'overview', label: '全景', pos: DEFAULT_CAMPUS_CAM_POS, lookAt: DEFAULT_CAMPUS_CAM_TARGET, zoomMul: 1 },
  { id: 'ai', label: 'AI 工坊', pos: [11.8, 12.2, 15.8], lookAt: [1.65, 0.52, 1.35], zoomMul: 1.38 },
  { id: 'cpu', label: '大内存', pos: [3.2, 11.4, 10.6], lookAt: [-6.35, 0.72, 0.65], zoomMul: 1.48 },
  { id: 'llm', label: '推理穹顶', pos: [15.8, 11.0, 11.2], lookAt: [7.25, 0.85, 0.55], zoomMul: 1.62 },
  { id: 'storage', label: '数据港', pos: [9.5, 11.6, 8.8], lookAt: [-0.35, 0.78, -4.45], zoomMul: 1.34 },
];

export function App() {
  const initial = useMemo(
    () =>
      readInitialComputeBootState([
        'accel-ppu-01',
        'accel-a100-01',
        'accel-rtx-01',
        'accel-llm-01',
        'cpu-bigmem-01',
      ]),
    [],
  );
  const [envelope, setEnvelope] = useState<ComputeLiveEnvelope>(initial.envelope || DEMO_COMPUTE_ENVELOPE);
  const [cfg, setCfg] = useState<ComputePortalCfg>(initial.cfg || DEMO_PORTAL_CFG);
  const [viewerUsername, setViewerUsername] = useState<string>(initial.viewerUsername);
  const [themeMode, setThemeMode] = useState<ThemeMode>(initial.theme);
  const [colorMode, setColorMode] = useState<ColorMode>('owner');
  const [filterMode, setFilterMode] = useState<FilterMode>(initial.filterMode);
  const [visible, setVisible] = useState<boolean>(initial.visible);
  const [tabHidden, setTabHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hidden : false,
  );
  const [locatableIds, setLocatableIds] = useState<Set<string>>(initial.locatableIds);
  const [isDemo, setIsDemo] = useState<boolean>(initial.isDemo);

  const [focusedUserKey, setFocusedUserKey] = useState<string | null>(initial.initialFocusUser);
  const [hoveredUserKey, setHoveredUserKey] = useState<string | null>(null);
  const [selection, setSelection] = useState<InspectorSelection>(null);
  const [cameraTarget, setCameraTarget] = useState<CameraPresetTarget | null>(null);
  const [activeBookmark, setActiveBookmark] = useState<CameraBookmarkId>('overview');
  const [followedShuttleId, setFollowedShuttleId] = useState<string | null>(null);
  const [hoverBadge, setHoverBadge] = useState<HoverBadgeInfo>(null);
  const [tiltShiftEnabled, setTiltShiftEnabled] = useState(false);
  const [paused, setPaused] = useState(false);
  const [soundOn, setSoundOn] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(() =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );

  const theme = useMemo(() => getCampusTheme(themeMode), [themeMode]);

  useEffect(() => {
    document.documentElement.dataset.theme = themeMode;
    document.documentElement.style.colorScheme = themeMode;
  }, [themeMode]);

  // Quiet-by-default: pause WebGL render loop automatically when browser tab is hidden
  useEffect(() => {
    const onVis = () => setTabHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    return subscribeComputeHostSync('3d', (data) => {
      if (data.theme === 'light' || data.theme === 'dark') setThemeMode(data.theme);
      if (data.filterMode === 'all' || data.filterMode === 'free' || data.filterMode === 'hold') {
        setFilterMode(data.filterMode);
      }
      if (typeof data.visible === 'boolean') setVisible(data.visible);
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
    });
  }, []);

  const graph = useMemo(
    () => buildCommonsSceneGraph(envelope, cfg, viewerUsername, locatableIds, isDemo),
    [envelope, cfg, viewerUsername, locatableIds, isDemo],
  );

  const effectiveUserKey = focusedUserKey || hoveredUserKey;
  const focusedUser = useMemo(
    () => (effectiveUserKey ? graph.users.find((u) => u.userKey === effectiveUserKey) || null : null),
    [graph.users, effectiveUserKey],
  );

  const flyTo = useCallback((pos: [number, number, number], lookAt: [number, number, number], zoomMul = 1) => {
    setFollowedShuttleId(null);
    setCameraTarget((prev) => ({ pos, lookAt, zoomMul, nonce: (prev?.nonce || 0) + 1 }));
  }, []);

  const handleBookmarkClick = useCallback(
    (bm: (typeof CAMERA_BOOKMARKS)[number]) => {
      setActiveBookmark(bm.id);
      if (bm.id === 'overview') {
        setSelection(null);
      }
      flyTo(bm.pos, bm.lookAt, bm.zoomMul);
      soundFx.playSelect('active');
    },
    [flyTo],
  );

  const handleResetView = useCallback(() => {
    setFocusedUserKey(null);
    setHoveredUserKey(null);
    setSelection(null);
    setFollowedShuttleId(null);
    setFilterMode('all');
    setActiveBookmark('overview');
    flyTo(DEFAULT_CAMPUS_CAM_POS, DEFAULT_CAMPUS_CAM_TARGET, 1);
    postComputeHostAction('3d', { type: 'opl-set-filter', filterMode: 'all' });
  }, [flyTo]);

  useEffect(() => {
    if (filterMode === 'hold') {
      setActiveBookmark('ai');
      flyTo([12.2, 11.2, 14.5], [1.4, 0.55, 1.3], 1.45);
    } else if (filterMode === 'free') {
      setActiveBookmark('ai');
      flyTo([13.2, 12.8, 15.2], [1.65, 0.55, 0.8], 1.32);
    }
  }, [filterMode, flyTo]);

  const handleFilterChange = useCallback((nextMode: FilterMode) => {
    setFilterMode(nextMode);
    postComputeHostAction('3d', { type: 'opl-set-filter', filterMode: nextMode });
  }, []);

  const handleToggleUser = useCallback((userKey: string) => {
    setFocusedUserKey((prev) => {
      const next = prev === userKey ? null : userKey;
      if (next) soundFx.playSelect('constellation');
      return next;
    });
  }, []);

  const handleSelectPlatform = useCallback(
    (platform: AccelPlatform3D) => {
      soundFx.playSelect(platform.freeCards > 0 ? 'free' : 'active');
      setSelection({ kind: 'platform', platform });
      setActiveBookmark(platform.isInferenceService ? 'llm' : 'ai');
      flyTo([platform.position[0] + 10, 11.5, platform.position[2] + 11], [platform.position[0], 0.5, platform.position[2]], 1.55);
    },
    [flyTo],
  );

  const handleSelectPod = useCallback(
    (platform: AccelPlatform3D, pod: PodSlot3D) => {
      soundFx.playSelect(pod.state === 'free' ? 'free' : pod.state === 'hold' ? 'hold' : 'active');
      setSelection({ kind: 'pod', platform, pod });
      setActiveBookmark('ai');
      flyTo([pod.worldPos[0] + 8.5, 9.8, pod.worldPos[2] + 9.5], [pod.worldPos[0], 0.5, pod.worldPos[2]], 1.85);
    },
    [flyTo],
  );

  const handleSelectCpuNode = useCallback(
    (node: CpuNode3D) => {
      soundFx.playSelect('active');
      setSelection({ kind: 'cpu', node });
      setActiveBookmark('cpu');
      flyTo([node.position[0] + 9.5, 11.2, node.position[2] + 10.5], [node.position[0], 0.7, node.position[2]], 1.65);
    },
    [flyTo],
  );

  const handleSelectStorage = useCallback(
    (unit: StorageUnit3D) => {
      soundFx.playSelect('active');
      setSelection({ kind: 'storage', unit });
      setActiveBookmark('storage');
      flyTo([unit.position[0] + 9.5, 11.2, unit.position[2] + 10.5], [unit.position[0], 0.85, unit.position[2]], 1.6);
    },
    [flyTo],
  );

  const handleToggleTour = useCallback(() => {
    setSelection(null);
    setFollowedShuttleId((prev) => {
      if (prev) {
        setActiveBookmark('overview');
        flyTo(DEFAULT_CAMPUS_CAM_POS, DEFAULT_CAMPUS_CAM_TARGET, 1);
        return null;
      }
      const firstRoute = graph.logisticsRoutes[0];
      if (!firstRoute) return null;
      setPaused(false);
      soundFx.playSelect('constellation');
      return `${firstRoute.id}#0`;
    });
  }, [graph.logisticsRoutes, flyTo]);

  const handleLocateInfra = useCallback((nodeId: string) => {
    postComputeHostAction('3d', { type: 'opl-locate-infra', nodeId });
  }, []);

  const selectedNodeId =
    selection?.kind === 'platform' || selection?.kind === 'pod'
      ? selection.platform.nodeId
      : selection?.kind === 'cpu'
        ? selection.node.nodeId
        : null;
  const selectedPodId = selection?.kind === 'pod' ? selection.pod.id : null;
  const selectedStorageId = selection?.kind === 'storage' ? selection.unit.id : null;

  const isRenderingActive = visible && !tabHidden;

  return (
    <div className={`c3d-root theme-${themeMode}`}>
      <Canvas
        frameloop={isRenderingActive ? 'always' : 'demand'}
        shadows="percentage"
        dpr={[1, 2]}
        style={{ touchAction: 'none' }}
        gl={{
          antialias: true,
          powerPreference: 'high-performance',
          toneMapping: THREE.NoToneMapping,
          toneMappingExposure: theme.toneExposure,
        }}
        camera={{
          position: DEFAULT_CAMPUS_CAM_POS,
          fov: DEFAULT_CAMPUS_CAM_FOV,
          near: 0.6,
          far: 190,
        }}
        onPointerMissed={() => {
          setSelection(null);
          setFocusedUserKey(null);
          setFollowedShuttleId(null);
        }}
      >
        <Suspense fallback={null}>
          <CommonsScene
            graph={graph}
            theme={theme}
            colorMode={colorMode}
            filterMode={filterMode}
            selectedNodeId={selectedNodeId}
            selectedPodId={selectedPodId}
            selectedStorageId={selectedStorageId}
            focusedUser={focusedUser}
            cameraTarget={cameraTarget}
            followedShuttleId={followedShuttleId}
            tiltShiftEnabled={tiltShiftEnabled}
            paused={paused}
            reducedMotion={reducedMotion}
            onSelectPlatform={handleSelectPlatform}
            onSelectPod={handleSelectPod}
            onSelectCpuNode={handleSelectCpuNode}
            onSelectStorage={handleSelectStorage}
            onSelectUser={handleToggleUser}
            onToggleFollowShuttle={setFollowedShuttleId}
            onHover={setHoverBadge}
            onClearSelection={() => {
              setSelection(null);
              setFocusedUserKey(null);
              setFollowedShuttleId(null);
            }}
          />
        </Suspense>
      </Canvas>

      {/* Top-Left Compact Segmented Controls + Zone Camera Bookmarks */}
      <div className="c3d-hud-topleft">
        <div className="c3d-seg-group" role="tablist" aria-label="着色视角">
          <button
            type="button"
            role="tab"
            aria-selected={colorMode === 'owner'}
            className={`c3d-seg-btn ${colorMode === 'owner' ? 'is-active' : ''}`}
            onClick={() => setColorMode('owner')}
          >
            阵营领地
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={colorMode === 'load'}
            className={`c3d-seg-btn ${colorMode === 'load' ? 'is-active' : ''}`}
            onClick={() => setColorMode('load')}
          >
            负载热力
          </button>
        </div>

        <div className="c3d-seg-group" role="tablist" aria-label="状态筛选">
          <button
            type="button"
            role="tab"
            aria-selected={filterMode === 'all'}
            className={`c3d-seg-btn ${filterMode === 'all' ? 'is-active' : ''}`}
            onClick={() => handleFilterChange('all')}
          >
            全部
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filterMode === 'free'}
            className={`c3d-seg-btn is-free ${filterMode === 'free' ? 'is-active' : ''}`}
            onClick={() => handleFilterChange(filterMode === 'free' ? 'all' : 'free')}
          >
            <span className="c3d-dot is-free" />
            空闲 {graph.summary.dispatchCardsFree}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filterMode === 'hold'}
            className={`c3d-seg-btn is-hold ${filterMode === 'hold' ? 'is-active' : ''}`}
            onClick={() => handleFilterChange(filterMode === 'hold' ? 'all' : 'hold')}
          >
            <span className="c3d-dot is-hold" />
            打盹 {graph.summary.dispatchCardsHold}
          </button>
        </div>

        <div className="c3d-seg-group c3d-bookmark-group" role="tablist" aria-label="分区机位">
          {CAMERA_BOOKMARKS.map((bm) => (
            <button
              key={bm.id}
              type="button"
              role="tab"
              aria-selected={activeBookmark === bm.id && !followedShuttleId}
              className={`c3d-seg-btn ${activeBookmark === bm.id && !followedShuttleId ? 'is-active' : ''}`}
              onClick={() => handleBookmarkClick(bm)}
            >
              {bm.label}
            </button>
          ))}
        </div>
      </div>

      {/* Top-Right Compact Utility Buttons */}
      <div className="c3d-hud-topright">
        <button
          type="button"
          className={`c3d-icon-btn ${tiltShiftEnabled ? 'is-active' : ''}`}
          aria-label="切换微缩移轴景深"
          title={tiltShiftEnabled ? '关闭微缩移轴景深' : '开启微缩移轴景深'}
          onClick={() => setTiltShiftEnabled((v) => !v)}
        >
          <Aperture size={14} />
          <span>移轴</span>
        </button>

        <button
          type="button"
          disabled={graph.logisticsRoutes.length === 0 && !followedShuttleId}
          className={`c3d-icon-btn ${followedShuttleId ? 'is-active' : ''}`}
          title={
            graph.logisticsRoutes.length === 0
              ? '当前无活跃共享存储读写流'
              : '跟拍活跃计算节点的存储读写数据包 (ICFS ⇄ 计算节点)'
          }
          onClick={handleToggleTour}
        >
          <Video size={14} />
          <span>{followedShuttleId ? '结束跟拍' : '跟拍数据流'}</span>
        </button>

        <button
          type="button"
          className="c3d-icon-btn"
          aria-label={paused ? '继续动画' : '暂停动画'}
          title={paused ? '继续动画' : '暂停动画'}
          onClick={() => setPaused((p) => !p)}
        >
          {paused ? <Play size={14} /> : <Pause size={14} />}
        </button>

        {(focusedUserKey || selection || filterMode !== 'all' || followedShuttleId || activeBookmark !== 'overview') && (
          <button
            type="button"
            className="c3d-icon-btn"
            aria-label="重置视图"
            title="重置全景视图"
            onClick={handleResetView}
          >
            <RotateCcw size={14} />
          </button>
        )}

        <button
          type="button"
          className={`c3d-icon-btn ${soundOn ? 'is-active' : ''}`}
          aria-label={soundOn ? '静音' : '开启音效'}
          title={soundOn ? '关闭交互音效' : '开启交互音效'}
          onClick={() => setSoundOn(soundFx.toggle())}
        >
          {soundOn ? <Volume2 size={14} /> : <VolumeX size={14} />}
        </button>
      </div>

      {/* Single Transient Top-Center Hover / Focus Pill */}
      {(hoverBadge || focusedUserKey) && (
        <div className="c3d-top-pill" role="status">
          {hoverBadge ? (
            <>
              <span className="c3d-dot" style={{ background: hoverBadge.accent || theme.serviceColor }} />
              <strong>{hoverBadge.title}</strong>
              <span className="c3d-top-pill-sub">{hoverBadge.detail}</span>
            </>
          ) : focusedUser ? (
            <>
              <Sparkles size={13} style={{ color: focusedUser.colorHex }} />
              <strong>{focusedUser.isViewer ? `★ 我 · ${focusedUser.displayName}` : focusedUser.displayName}</strong>
              <span className="c3d-top-pill-sub">
                {focusedUser.activeCards > 0 ? `运行 ${focusedUser.activeCards} 卡 · ` : ''}
                {focusedUser.holdCards > 0 ? `打盹 ${focusedUser.holdCards} 卡 · ` : ''}
                {focusedUser.cpuCores > 0 ? `CPU ${Math.round(focusedUser.cpuCores)} 核 · ` : ''}
                {focusedUser.storageGib > 0 ? `${fmtStorageGib(focusedUser.storageGib)}` : ''}
              </span>
              <button type="button" className="c3d-top-pill-clear" onClick={() => setFocusedUserKey(null)}>
                清除
              </button>
            </>
          ) : null}
        </div>
      )}

      {/* Bottom Compact Researcher Faction Swatch Bar */}
      {graph.users.length > 0 && (
        <div className="c3d-user-dock" role="region" aria-label="研究员阵营色谱">
          <div className="c3d-dock-scroll">
            {graph.users.slice(0, 8).map((u) => {
              const active = focusedUserKey === u.userKey;
              const weight = Math.min(100, Math.max(12, (u.activeCards + u.holdCards) * 10 + u.cpuCores / 10));
              return (
                <button
                  key={u.userKey}
                  type="button"
                  className={`c3d-user-pill ${active ? 'is-active' : ''}`}
                  onMouseEnter={() => setHoveredUserKey(u.userKey)}
                  onMouseLeave={() => setHoveredUserKey(null)}
                  onClick={() => handleToggleUser(u.userKey)}
                >
                  <span className="c3d-user-dot" style={{ background: u.colorHex }} />
                  <span className="c3d-user-name">{u.isViewer ? `★ ${u.displayName}` : u.displayName}</span>
                  <span className="c3d-user-bar">
                    <span style={{ width: `${weight}%`, background: u.colorHex }} />
                  </span>
                  <span className="c3d-user-meta">
                    {u.activeCards + u.holdCards > 0
                      ? `${u.activeCards + u.holdCards}卡${u.holdCards > 0 ? '·zZ' : ''}`
                      : `${Math.round(u.cpuCores)}核`}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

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
