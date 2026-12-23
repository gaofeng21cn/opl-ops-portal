import { useEffect, useRef } from 'react';
import { ContactShadows, OrbitControls } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { CampusBase } from '../scene/CampusBase';
import { CampusLogisticsLoop, type FollowedShuttlePose } from '../scene/CampusLogisticsLoop';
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

export const DEFAULT_CAMPUS_CAM_POS: [number, number, number] = [15.4, 16.0, 18.2];
export const DEFAULT_CAMPUS_CAM_TARGET: [number, number, number] = [-0.15, 0.72, -0.1];
export const DEFAULT_CAMPUS_CAM_ZOOM = 40;

function CampusEnvironment({ theme }: { theme: CampusThemePalette }) {
  const { gl, scene } = useThree();

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const envScene = new RoomEnvironment();
    const envRT = pmrem.fromScene(envScene, 0.04);
    scene.environment = envRT.texture;
    envScene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry?.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material?.dispose();
      }
    });
    pmrem.dispose();
    return () => {
      if (scene.environment === envRT.texture) scene.environment = null;
      envRT.dispose();
    };
  }, [gl, scene]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    if ('environmentIntensity' in scene) {
      scene.environmentIntensity = THREE.MathUtils.damp(
        scene.environmentIntensity ?? theme.envIntensity,
        theme.envIntensity,
        5,
        dt,
      );
    }
  });

  return null;
}

function CampusLightingRig({ theme }: { theme: CampusThemePalette }) {
  const { scene, gl } = useThree();
  const bgTarget = useRef(new THREE.Color(theme.bg));

  useEffect(() => {
    gl.toneMappingExposure = theme.toneExposure;
  }, [gl, theme.toneExposure]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    bgTarget.current.set(theme.bg);
    if (scene.background instanceof THREE.Color) {
      scene.background.lerp(bgTarget.current, Math.min(1, dt * 6));
    } else {
      scene.background = bgTarget.current.clone();
    }
    gl.toneMappingExposure = THREE.MathUtils.damp(gl.toneMappingExposure, theme.toneExposure, 6, dt);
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
        shadow-bias={-0.0005}
        shadow-normalBias={0.025}
        shadow-radius={1.8}
      />
      <directionalLight position={[-13, 11, -10]} intensity={theme.rimIntensity} color={theme.rimColor} />
      <directionalLight position={[-8, 10, 15]} intensity={theme.fillIntensity} color={theme.fillColor} />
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
  reducedMotion,
  paused,
  onBreakFollow,
}: {
  cameraTarget: CameraPresetTarget | null;
  followedShuttleId: string | null;
  followedPoseRef: React.MutableRefObject<FollowedShuttlePose>;
  reducedMotion: boolean;
  paused: boolean;
  onBreakFollow: () => void;
}) {
  const { camera, size, pointer } = useThree();
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const desiredPos = useRef(new THREE.Vector3(...DEFAULT_CAMPUS_CAM_POS));
  const desiredTarget = useRef(new THREE.Vector3(...DEFAULT_CAMPUS_CAM_TARGET));
  const desiredZoom = useRef(DEFAULT_CAMPUS_CAM_ZOOM);
  const flyingRef = useRef(false);
  const userOrbitingRef = useRef(false);
  const parallaxRef = useRef(new THREE.Vector2(0, 0));
  const lastSizeRef = useRef('');

  const responsiveBaseZoom =
    size.width < 640
      ? Math.max(16, Math.min(size.width / 22, size.height / 25))
      : Math.min(48, Math.max(26, Math.min(size.width / 28.5, size.height / 16.8)));

  useEffect(() => {
    const key = `${size.width}x${size.height}`;
    if (key !== lastSizeRef.current && !cameraTarget && !followedShuttleId) {
      lastSizeRef.current = key;
      desiredZoom.current = responsiveBaseZoom;
      const ortho = camera as THREE.OrthographicCamera;
      if ('zoom' in ortho) {
        ortho.zoom = responsiveBaseZoom;
        ortho.updateProjectionMatrix();
      }
    }
  }, [size.width, size.height, responsiveBaseZoom, camera, cameraTarget, followedShuttleId]);

  useEffect(() => {
    if (!cameraTarget) return;
    desiredPos.current.set(...cameraTarget.pos);
    desiredTarget.current.set(...cameraTarget.lookAt);
    desiredZoom.current = responsiveBaseZoom * (cameraTarget.zoomMul ?? 1);
    flyingRef.current = true;
    userOrbitingRef.current = false;
  }, [cameraTarget, responsiveBaseZoom]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const ortho = camera as THREE.OrthographicCamera;

    // Mode A: Follow a moving maglev data shuttle
    if (followedShuttleId && followedPoseRef.current.active) {
      const p = followedPoseRef.current;
      desiredTarget.current.set(p.x, p.y, p.z);
      desiredPos.current.set(p.x + 8.5, 9.8, p.z + 9.4);
      desiredZoom.current = responsiveBaseZoom * 1.9;

      camera.position.lerp(desiredPos.current, 1 - Math.exp(-dt * 4.2));
      if (controlsRef.current) {
        controlsRef.current.target.lerp(desiredTarget.current, 1 - Math.exp(-dt * 5.0));
        controlsRef.current.update();
      }
      if ('zoom' in ortho) {
        ortho.zoom = THREE.MathUtils.damp(ortho.zoom, desiredZoom.current, 4.5, dt);
        ortho.updateProjectionMatrix();
      }
      return;
    }

    // Mode B: Smooth fly to focus / reset
    if (flyingRef.current) {
      camera.position.lerp(desiredPos.current, 1 - Math.exp(-dt * 5.0));
      if (controlsRef.current) {
        controlsRef.current.target.lerp(desiredTarget.current, 1 - Math.exp(-dt * 5.0));
        controlsRef.current.update();
      }
      if ('zoom' in ortho) {
        ortho.zoom = THREE.MathUtils.damp(ortho.zoom, desiredZoom.current, 5.0, dt);
        ortho.updateProjectionMatrix();
      }
      if (
        camera.position.distanceTo(desiredPos.current) < 0.06 &&
        Math.abs((ortho.zoom ?? 0) - desiredZoom.current) < 0.25
      ) {
        flyingRef.current = false;
      }
      return;
    }

    // Mode C: Subtle handheld toybox parallax when idle in panorama
    if (!userOrbitingRef.current && !reducedMotion && !paused && controlsRef.current) {
      const nx = THREE.MathUtils.damp(parallaxRef.current.x, pointer.x * 0.28, 3.8, dt);
      const ny = THREE.MathUtils.damp(parallaxRef.current.y, pointer.y * 0.18, 3.8, dt);
      const dx = nx - parallaxRef.current.x;
      const dy = ny - parallaxRef.current.y;
      parallaxRef.current.set(nx, ny);
      if (Math.abs(dx) > 1e-5 || Math.abs(dy) > 1e-5) {
        camera.position.x += dx;
        camera.position.y += dy * 0.6;
        camera.position.z -= dx * 0.4;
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
      minZoom={18}
      maxZoom={140}
      minPolarAngle={0.38}
      maxPolarAngle={1.18}
      minAzimuthAngle={-0.38}
      maxAzimuthAngle={1.48}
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
    <>
      <color attach="background" args={[theme.bg]} />
      <CampusEnvironment theme={theme} />
      <CampusLightingRig theme={theme} />
      <CameraController
        cameraTarget={cameraTarget}
        followedShuttleId={followedShuttleId}
        followedPoseRef={followedPoseRef}
        reducedMotion={reducedMotion}
        paused={paused}
        onBreakFollow={() => onToggleFollowShuttle(null)}
      />

      <CampusBase theme={theme} onClearSelection={onClearSelection} />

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

      {/* Zone D: Far-Right Observatory LLM Dome */}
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

      <ContactShadows
        position={[0, 0.025, 0]}
        opacity={theme.shadowOpacity}
        scale={26}
        blur={1.55}
        far={6}
        resolution={512}
      />
    </>
  );
}
