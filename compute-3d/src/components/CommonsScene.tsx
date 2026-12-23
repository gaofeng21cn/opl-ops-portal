import { useEffect, useMemo, useRef } from 'react';
import { ContactShadows, OrbitControls } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { CampusBase } from '../scene/CampusBase';
import { CampusLogisticsLoop, type FollowedShuttlePose } from '../scene/CampusLogisticsLoop';
import { OpticalPostFX, SkyGradientBackdrop, StudioLightformerRig } from '../scene/OpticalMaterials';
import type { CampusThemePalette } from '../scene/themePalette';
import type {
  AccelPlatform3D,
  ColorMode,
  CommonsSceneGraph,
  CpuNode3D,
  FilterMode,
  HoverBadgeInfo,
  PodSlot3D,
  StorageUnit3D,
  UserConstellationProfile,
} from '../types';
import { AccelPlatformDeck, LlmReactorDomeUnit } from './AccelBayStage';
import { CpuNodeUnit, SlurmWaitingLounge } from './CpuWingStage';
import { ResearcherAvatar } from './ResearcherAvatar';
import { StorageVaultWall, XunxunCorridorPatrol } from './StorageVaultWall';
import { UserConstellationArcs } from './UserConstellationArcs';
import { preloadAllCommonsGlbs } from './glbRegistry';

preloadAllCommonsGlbs();

export const DEFAULT_CAMPUS_CAM_TARGET: [number, number, number] = [-0.15, 0.56, -0.15];
export const DEFAULT_CAMPUS_CAM_POS: [number, number, number] = [20.6, 19.8, 26.7];
export const DEFAULT_CAMPUS_CAM_FOV = 24;

const DEFAULT_VIEW_DIR = new THREE.Vector3(
  DEFAULT_CAMPUS_CAM_POS[0] - DEFAULT_CAMPUS_CAM_TARGET[0],
  DEFAULT_CAMPUS_CAM_POS[1] - DEFAULT_CAMPUS_CAM_TARGET[1],
  DEFAULT_CAMPUS_CAM_POS[2] - DEFAULT_CAMPUS_CAM_TARGET[2],
).normalize();

function CampusLightingRig({ theme }: { theme: CampusThemePalette }) {
  const { scene } = useThree();
  const bgTarget = useRef(new THREE.Color(theme.bg));

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    bgTarget.current.set(theme.bg);
    if (scene.background instanceof THREE.Color) {
      scene.background.lerp(bgTarget.current, Math.min(1, dt * 6));
    } else {
      scene.background = bgTarget.current.clone();
    }
  });

  return (
    <>
      <ambientLight color={theme.ambientColor} intensity={theme.ambientIntensity} />
      <hemisphereLight args={[theme.hemiSky, theme.hemiGround, theme.hemiIntensity]} />
      <directionalLight
        position={[14, 22, 13]}
        intensity={theme.keyIntensity}
        color={theme.keyColor}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-15}
        shadow-camera-right={15}
        shadow-camera-top={13}
        shadow-camera-bottom={-13}
        shadow-bias={-0.0004}
        shadow-normalBias={0.022}
        shadow-radius={2.1}
      />
      <directionalLight position={[-11, 10, -14]} intensity={theme.rimIntensity} color={theme.rimColor} />
      <directionalLight position={[-9, 10, 15]} intensity={theme.fillIntensity} color={theme.fillColor} />
    </>
  );
}

export interface CameraPresetTarget {
  pos: [number, number, number];
  lookAt: [number, number, number];
  zoomMul?: number;
  nonce: number;
}

function CameraController({
  cameraTarget,
  followedShuttleId,
  followedPoseRef,
  dofFocusRef,
  reducedMotion,
  paused,
  onBreakFollow,
}: {
  cameraTarget: CameraPresetTarget | null;
  followedShuttleId: string | null;
  followedPoseRef: React.MutableRefObject<FollowedShuttlePose>;
  dofFocusRef: React.MutableRefObject<THREE.Vector3>;
  reducedMotion: boolean;
  paused: boolean;
  onBreakFollow: () => void;
}) {
  const { camera, size, pointer } = useThree();
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const desiredPos = useRef(new THREE.Vector3(...DEFAULT_CAMPUS_CAM_POS));
  const desiredTarget = useRef(new THREE.Vector3(...DEFAULT_CAMPUS_CAM_TARGET));
  const flyingRef = useRef(false);
  const userOrbitingRef = useRef(false);
  const parallaxRef = useRef(new THREE.Vector2(0, 0));
  const lastSizeRef = useRef('');
  const tmpDir = useMemo(() => new THREE.Vector3(), []);

  const aspect = Math.max(0.42, size.width / Math.max(1, size.height));
  const responsiveBaseDist = Math.max(38.8, 65.8 / aspect);

  useEffect(() => {
    const key = `${size.width}x${size.height}`;
    if (key !== lastSizeRef.current && !cameraTarget && !followedShuttleId && !userOrbitingRef.current) {
      lastSizeRef.current = key;
      desiredTarget.current.set(...DEFAULT_CAMPUS_CAM_TARGET);
      desiredPos.current
        .copy(desiredTarget.current)
        .addScaledVector(DEFAULT_VIEW_DIR, responsiveBaseDist);
      camera.position.copy(desiredPos.current);
      if (camera instanceof THREE.PerspectiveCamera) {
        camera.aspect = aspect;
        camera.updateProjectionMatrix();
      }
      if (controlsRef.current) {
        controlsRef.current.target.copy(desiredTarget.current);
        controlsRef.current.update();
      }
      dofFocusRef.current.copy(desiredTarget.current);
    }
  }, [size.width, size.height, aspect, responsiveBaseDist, camera, cameraTarget, followedShuttleId, dofFocusRef]);

  useEffect(() => {
    if (!cameraTarget) return;
    desiredTarget.current.set(...cameraTarget.lookAt);
    tmpDir
      .set(
        cameraTarget.pos[0] - cameraTarget.lookAt[0],
        cameraTarget.pos[1] - cameraTarget.lookAt[1],
        cameraTarget.pos[2] - cameraTarget.lookAt[2],
      )
      .normalize();
    if (tmpDir.lengthSq() < 0.01) tmpDir.copy(DEFAULT_VIEW_DIR);
    const targetDist = responsiveBaseDist / Math.max(0.35, cameraTarget.zoomMul ?? 1);
    desiredPos.current.copy(desiredTarget.current).addScaledVector(tmpDir, targetDist);
    flyingRef.current = true;
    userOrbitingRef.current = false;
  }, [cameraTarget, responsiveBaseDist, tmpDir]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);

    if (followedShuttleId && followedPoseRef.current.active) {
      const p = followedPoseRef.current;
      desiredTarget.current.set(p.x, p.y, p.z);
      desiredPos.current
        .copy(desiredTarget.current)
        .addScaledVector(DEFAULT_VIEW_DIR, responsiveBaseDist / 2.15);

      camera.position.lerp(desiredPos.current, 1 - Math.exp(-dt * 4.2));
      if (controlsRef.current) {
        controlsRef.current.target.lerp(desiredTarget.current, 1 - Math.exp(-dt * 5.0));
        controlsRef.current.update();
        dofFocusRef.current.copy(controlsRef.current.target);
      }
      return;
    }

    if (flyingRef.current) {
      camera.position.lerp(desiredPos.current, 1 - Math.exp(-dt * 5.2));
      if (controlsRef.current) {
        controlsRef.current.target.lerp(desiredTarget.current, 1 - Math.exp(-dt * 5.2));
        controlsRef.current.update();
        dofFocusRef.current.copy(controlsRef.current.target);
      }
      if (camera.position.distanceTo(desiredPos.current) < 0.08) {
        flyingRef.current = false;
      }
      return;
    }

    if (controlsRef.current) {
      dofFocusRef.current.copy(controlsRef.current.target);
    }

    if (!userOrbitingRef.current && !reducedMotion && !paused && controlsRef.current) {
      const nx = THREE.MathUtils.damp(parallaxRef.current.x, pointer.x * 0.42, 3.8, dt);
      const ny = THREE.MathUtils.damp(parallaxRef.current.y, pointer.y * 0.26, 3.8, dt);
      const dx = nx - parallaxRef.current.x;
      const dy = ny - parallaxRef.current.y;
      parallaxRef.current.set(nx, ny);
      if (Math.abs(dx) > 1e-5 || Math.abs(dy) > 1e-5) {
        camera.position.x += dx;
        camera.position.y += dy * 0.65;
        camera.position.z -= dx * 0.42;
        controlsRef.current.update();
      }
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      target={DEFAULT_CAMPUS_CAM_TARGET}
      enableDamping
      dampingFactor={0.08}
      minDistance={10}
      maxDistance={98}
      minPolarAngle={0.35}
      maxPolarAngle={1.22}
      minAzimuthAngle={-0.46}
      maxAzimuthAngle={1.52}
      onStart={() => {
        flyingRef.current = false;
        userOrbitingRef.current = true;
        if (followedShuttleId) onBreakFollow();
      }}
    />
  );
}

export function CommonsScene({
  graph,
  theme,
  colorMode,
  filterMode,
  selectedNodeId,
  selectedPodId,
  selectedStorageId,
  focusedUser,
  cameraTarget,
  followedShuttleId,
  tiltShiftEnabled,
  paused,
  reducedMotion,
  onSelectPlatform,
  onSelectPod,
  onSelectCpuNode,
  onSelectStorage,
  onSelectUser,
  onToggleFollowShuttle,
  onHover,
  onClearSelection,
}: {
  graph: CommonsSceneGraph;
  theme: CampusThemePalette;
  colorMode: ColorMode;
  filterMode: FilterMode;
  selectedNodeId: string | null;
  selectedPodId: string | null;
  selectedStorageId: string | null;
  focusedUser: UserConstellationProfile | null;
  cameraTarget: CameraPresetTarget | null;
  followedShuttleId: string | null;
  tiltShiftEnabled: boolean;
  paused: boolean;
  reducedMotion: boolean;
  onSelectPlatform: (p: AccelPlatform3D) => void;
  onSelectPod: (p: AccelPlatform3D, pod: PodSlot3D) => void;
  onSelectCpuNode: (n: CpuNode3D) => void;
  onSelectStorage: (u: StorageUnit3D) => void;
  onSelectUser: (userKey: string) => void;
  onToggleFollowShuttle: (id: string | null) => void;
  onHover: (info: HoverBadgeInfo) => void;
  onClearSelection: () => void;
}) {
  const followedPoseRef = useRef<FollowedShuttlePose>({
    active: false,
    x: 0,
    y: 0.25,
    z: 0,
    angle: 0,
  });
  const dofFocusRef = useRef(new THREE.Vector3(...DEFAULT_CAMPUS_CAM_TARGET));

  const activeFlowRatio =
    graph.summary.dispatchCardsTotal > 0
      ? Math.max(
          0.18,
          (graph.summary.dispatchCardsTotal - graph.summary.dispatchCardsFree) /
            graph.summary.dispatchCardsTotal,
        )
      : 0.4;

  const isDark = theme.mode === 'dark';

  return (
    <OpticalPostFX theme={theme} tiltShiftEnabled={tiltShiftEnabled} dofFocusRef={dofFocusRef}>
      <color attach="background" args={[theme.bg]} />
      <SkyGradientBackdrop theme={theme} />
      <StudioLightformerRig theme={theme} />
      <CampusLightingRig theme={theme} />

      <CameraController
        cameraTarget={cameraTarget}
        followedShuttleId={followedShuttleId}
        followedPoseRef={followedPoseRef}
        dofFocusRef={dofFocusRef}
        reducedMotion={reducedMotion}
        paused={paused}
        onBreakFollow={() => onToggleFollowShuttle(null)}
      />

      <CampusBase
        theme={theme}
        paused={paused}
        reducedMotion={reducedMotion}
        onClearSelection={onClearSelection}
      />

      <CampusLogisticsLoop
        routes={graph.logisticsRoutes}
        theme={theme}
        focusedUserKey={focusedUser?.userKey || null}
        avgClusterUtilPct={graph.summary.avgClusterUtilPct}
        followedShuttleId={followedShuttleId}
        followedPoseRef={followedPoseRef}
        paused={paused}
        reducedMotion={reducedMotion}
        onToggleFollowShuttle={(id) => onToggleFollowShuttle(followedShuttleId === id ? null : id)}
        onHover={onHover}
      />

      {/* Zone A: Rear Raised Data Harbor Terrace */}
      <StorageVaultWall
        units={graph.storageUnits}
        theme={theme}
        filterMode={filterMode}
        selectedStorageId={selectedStorageId}
        focusedUserKey={focusedUser?.userKey || null}
        paused={paused}
        reducedMotion={reducedMotion}
        onSelectStorage={onSelectStorage}
        onHover={onHover}
      />

      <XunxunCorridorPatrol
        activeFlow={activeFlowRatio}
        paused={paused}
        reducedMotion={reducedMotion}
        onHover={onHover}
      />

      {/* Zone B: Left Wing BigMem Glass Research Towers & Blade Racks */}
      {graph.cpuNodes.map((node) => (
        <CpuNodeUnit
          key={node.nodeId}
          node={node}
          theme={theme}
          colorMode={colorMode}
          filterMode={filterMode}
          isSelected={selectedNodeId === node.nodeId}
          focusedUserKey={focusedUser?.userKey || null}
          paused={paused}
          reducedMotion={reducedMotion}
          onSelectCpuNode={onSelectCpuNode}
          onHover={onHover}
        />
      ))}

      <SlurmWaitingLounge
        position={graph.loungePos}
        runningJobs={graph.summary.runningJobs}
        pendingJobs={graph.summary.pendingJobs}
        freeTargets={graph.freeDispatchTargets}
        theme={theme}
        paused={paused}
        reducedMotion={reducedMotion}
      />

      {/* Zone C: Center AI Accelerator Bays */}
      {graph.accelPlatforms.map((platform) => (
        <AccelPlatformDeck
          key={platform.nodeId}
          platform={platform}
          theme={theme}
          colorMode={colorMode}
          filterMode={filterMode}
          selectedNodeId={selectedNodeId}
          selectedPodId={selectedPodId}
          focusedUserKey={focusedUser?.userKey || null}
          paused={paused}
          reducedMotion={reducedMotion}
          onSelectPlatform={onSelectPlatform}
          onSelectPod={onSelectPod}
          onSelectUser={onSelectUser}
          onHover={onHover}
        />
      ))}

      {/* Zone D: Far-Right Refractive Crystal Observatory LLM Dome */}
      {graph.llmReactors.map((reactor) => (
        <LlmReactorDomeUnit
          key={reactor.nodeId}
          reactor={reactor}
          theme={theme}
          filterMode={filterMode}
          isSelected={selectedNodeId === reactor.nodeId}
          isDimmed={focusedUser !== null}
          paused={paused}
          reducedMotion={reducedMotion}
          onSelectReactor={onSelectPlatform}
          onHover={onHover}
        />
      ))}

      {/* Expressive Patrolling & Dozing Researchers */}
      {graph.avatars.map((av) => (
        <ResearcherAvatar
          key={av.id}
          avatar={av}
          focusedUserKey={focusedUser?.userKey || null}
          filterMode={filterMode}
          isDark={isDark}
          paused={paused}
          reducedMotion={reducedMotion}
          onSelectUser={onSelectUser}
          onHover={onHover}
        />
      ))}

      <UserConstellationArcs profile={focusedUser} paused={paused} reducedMotion={reducedMotion} />

      {/* Cool Slate-Indigo Tinted Ground Contact Shadows complementing N8AO crevice shadows */}
      <ContactShadows
        key={theme.mode}
        frames={2}
        position={[0, 0.018, 0]}
        color={theme.shadowColor}
        opacity={theme.shadowOpacity}
        scale={26}
        blur={1.75}
        far={5.8}
        resolution={512}
      />
    </OpticalPostFX>
  );
}
