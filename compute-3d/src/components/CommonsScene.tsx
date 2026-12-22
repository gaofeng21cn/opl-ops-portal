import { useEffect, useMemo, useRef } from 'react';
import { ContactShadows, OrbitControls, RoundedBox } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type {
  AccelPlatform3D,
  CommonsSceneGraph,
  CpuNode3D,
  FilterMode,
  PodSlot3D,
  StorageUnit3D,
  ThemeMode,
  UserConstellationProfile,
} from '../types';
import { AccelPlatformDeck, LlmReactorDomeUnit } from './AccelBayStage';
import { CpuBladeGroupPlaque, CpuNodeUnit, SlurmWaitingLounge } from './CpuWingStage';
import { ResearcherAvatar } from './ResearcherAvatar';
import { StorageVaultWall, XunxunCorridorPatrol } from './StorageVaultWall';
import { UserConstellationArcs } from './UserConstellationArcs';
import { preloadAllCommonsGlbs } from './glbRegistry';

preloadAllCommonsGlbs();

function StudioEnvironment({ theme }: { theme: ThemeMode }) {
  const { gl, scene } = useThree();

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const envScene = new RoomEnvironment();
    const envRT = pmrem.fromScene(envScene, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = theme === 'dark' ? 0.55 : 0.72;
    return () => {
      scene.environment = null;
      envRT.dispose();
      envScene.dispose();
      pmrem.dispose();
    };
  }, [gl, scene, theme]);

  return null;
}

function AtmosphericMotes({ theme }: { theme: ThemeMode }) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const count = 36;
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const seeds = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        x: ((i * 7.3) % 22) - 11,
        y: 0.7 + ((i * 1.9) % 3.4),
        z: ((i * 5.1) % 13) - 6.5,
        speed: 0.25 + (i % 5) * 0.08,
        phase: i * 0.7,
      })),
    [],
  );

  useFrame(({ clock }) => {
    if (!meshRef.current) return;
    const t = clock.getElapsedTime();
    seeds.forEach((s, idx) => {
      dummy.position.set(
        s.x + Math.sin(t * s.speed + s.phase) * 0.35,
        s.y + Math.cos(t * s.speed * 1.2 + s.phase) * 0.22,
        s.z + Math.sin(t * s.speed * 0.8 + s.phase) * 0.28,
      );
      const scale = 0.022 + Math.sin(t * 1.6 + s.phase) * 0.008;
      dummy.scale.setScalar(Math.max(0.01, scale));
      dummy.updateMatrix();
      meshRef.current!.setMatrixAt(idx, dummy.matrix);
    });
    meshRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, count]}>
      <sphereGeometry args={[1, 8, 6]} />
      <meshBasicMaterial
        color={theme === 'dark' ? '#7dd3fc' : '#0284c7'}
        transparent
        opacity={theme === 'dark' ? 0.38 : 0.22}
      />
    </instancedMesh>
  );
}

export interface CameraPresetTarget {
  pos: [number, number, number];
  lookAt: [number, number, number];
  nonce: number;
}

interface CommonsSceneProps {
  graph: CommonsSceneGraph;
  theme: ThemeMode;
  filterMode: FilterMode;
  selectedNodeId: string | null;
  selectedPodId: string | null;
  selectedStorageId: string | null;
  focusedUser: UserConstellationProfile | null;
  cameraTarget: CameraPresetTarget | null;
  onSelectPlatform: (p: AccelPlatform3D) => void;
  onSelectPod: (p: AccelPlatform3D, pod: PodSlot3D) => void;
  onSelectCpuNode: (n: CpuNode3D) => void;
  onSelectStorage: (u: StorageUnit3D) => void;
  onSelectUser: (userKey: string) => void;
  onHoverUser?: (userKey: string | null) => void;
  onClearSelection: () => void;
}

export function CommonsScene({
  graph,
  theme,
  filterMode,
  selectedNodeId,
  selectedPodId,
  selectedStorageId,
  focusedUser,
  cameraTarget,
  onSelectPlatform,
  onSelectPod,
  onSelectCpuNode,
  onSelectStorage,
  onSelectUser,
  onHoverUser,
  onClearSelection,
}: CommonsSceneProps) {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const animGoalRef = useRef<{ pos: THREE.Vector3; look: THREE.Vector3; framesLeft: number } | null>(null);

  useEffect(() => {
    if (!cameraTarget) return;
    animGoalRef.current = {
      pos: new THREE.Vector3(...cameraTarget.pos),
      look: new THREE.Vector3(...cameraTarget.lookAt),
      framesLeft: 42,
    };
  }, [cameraTarget]);

  useFrame(({ camera }) => {
    const goal = animGoalRef.current;
    if (!goal || !controlsRef.current) return;
    camera.position.lerp(goal.pos, 0.14);
    controlsRef.current.target.lerp(goal.look, 0.16);
    controlsRef.current.update();
    goal.framesLeft -= 1;
    if (goal.framesLeft <= 0 || camera.position.distanceTo(goal.pos) < 0.06) {
      animGoalRef.current = null;
    }
  });

  const activeFlowRatio =
    graph.summary.dispatchCardsTotal > 0
      ? Math.max(
          0.15,
          (graph.summary.dispatchCardsTotal - graph.summary.dispatchCardsFree) /
            graph.summary.dispatchCardsTotal,
        )
      : 0.4;

  return (
    <>
      <color attach="background" args={[theme === 'dark' ? '#0b0e14' : '#f1f4f9']} />
      <fog attach="fog" args={[theme === 'dark' ? '#0b0e14' : '#f1f4f9', 26, 48]} />
      <StudioEnvironment theme={theme} />

      <ambientLight intensity={theme === 'dark' ? 0.48 : 0.78} />
      <directionalLight
        position={[11, 18, 13]}
        intensity={theme === 'dark' ? 1.35 : 1.65}
        color={theme === 'dark' ? '#e0f2fe' : '#ffffff'}
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-camera-left={-15}
        shadow-camera-right={15}
        shadow-camera-top={12}
        shadow-camera-bottom={-12}
        shadow-bias={-0.0003}
      />
      <directionalLight
        position={[-12, 10, -8]}
        intensity={theme === 'dark' ? 0.55 : 0.45}
        color={theme === 'dark' ? '#38bdf8' : '#bae6fd'}
      />

      <OrbitControls
        ref={controlsRef}
        makeDefault
        target={[0.1, 0.5, 0.55]}
        enableDamping
        dampingFactor={0.08}
        minDistance={6.5}
        maxDistance={30}
        minPolarAngle={0.28}
        maxPolarAngle={Math.PI * 0.46}
      />

      {/* Precision Architectural Diorama Base Plinth */}
      <group
        onClick={(e) => {
          e.stopPropagation();
          onClearSelection();
        }}
      >
        <RoundedBox
          args={[26.2, 0.36, 16.4]}
          radius={0.10}
          smoothness={4}
          position={[0.1, -0.18, 0.0]}
          receiveShadow
        >
          <meshStandardMaterial
            color={theme === 'dark' ? '#11151e' : '#f8fafc'}
            roughness={theme === 'dark' ? 0.52 : 0.60}
            metalness={theme === 'dark' ? 0.30 : 0.08}
          />
        </RoundedBox>

        {/* Outer Titanium / Obsidian Bezel Frame */}
        <RoundedBox
          args={[26.6, 0.30, 16.8]}
          radius={0.12}
          smoothness={4}
          position={[0.1, -0.23, 0.0]}
        >
          <meshStandardMaterial
            color={theme === 'dark' ? '#1e2534' : '#cbd5e1'}
            roughness={0.42}
            metalness={0.5}
          />
        </RoundedBox>

        {/* Subtle Swiss Architectural Floor Grid */}
        <gridHelper
          args={[
            25,
            25,
            theme === 'dark' ? '#1e293b' : '#cbd5e1',
            theme === 'dark' ? '#161e2c' : '#e2e8f0',
          ]}
          position={[0.1, 0.004, 0.0]}
        />
      </group>

      {/* Zone A: Rear Shared Storage Silos, Cold Archive Vaults & Ledger Owl Guardian */}
      <StorageVaultWall
        units={graph.storageUnits}
        theme={theme}
        filterMode={filterMode}
        selectedStorageId={selectedStorageId}
        focusedUserKey={focusedUser?.userKey || null}
        onSelectStorage={onSelectStorage}
      />

      {/* Central Optical Corridor Mascot: Xunxun Rabbit Bounding Patrol */}
      <XunxunCorridorPatrol activeFlow={activeFlowRatio} />

      {/* Zone B: Left Wing Slurm CPU & BigMem Liquid-Cooled Monoliths + Blade Row Summaries + Waiting Lounge */}
      {graph.cpuNodes.map((node, idx) => (
        <CpuNodeUnit
          key={node.nodeId}
          node={node}
          index={idx}
          theme={theme}
          filterMode={filterMode}
          isSelected={selectedNodeId === node.nodeId}
          focusedUserKey={focusedUser?.userKey || null}
          onSelectCpuNode={onSelectCpuNode}
        />
      ))}

      {graph.cpuBladeGroups.map((grp) => (
        <CpuBladeGroupPlaque
          key={grp.id}
          group={grp}
          filterMode={filterMode}
          focusedUserKey={focusedUser?.userKey || null}
          onSelectUser={onSelectUser}
        />
      ))}

      <SlurmWaitingLounge
        position={graph.loungePos}
        runningJobs={graph.summary.runningJobs}
        pendingJobs={graph.summary.pendingJobs}
        freeTargets={graph.freeDispatchTargets}
        theme={theme}
      />

      {/* Zone C: Center-Right Interactive GPU / PPU Accelerator Docking Bays */}
      {graph.accelPlatforms.map((platform) => (
        <AccelPlatformDeck
          key={platform.nodeId}
          platform={platform}
          theme={theme}
          filterMode={filterMode}
          selectedNodeId={selectedNodeId}
          selectedPodId={selectedPodId}
          focusedUserKey={focusedUser?.userKey || null}
          onSelectPlatform={onSelectPlatform}
          onSelectPod={onSelectPod}
          onSelectUser={onSelectUser}
          onHoverUser={onHoverUser}
        />
      ))}

      {/* Zone D: Far-Right Public LLM Inference Service Glass Dome Reactors */}
      {graph.llmReactors.map((reactor) => (
        <LlmReactorDomeUnit
          key={reactor.nodeId}
          reactor={reactor}
          theme={theme}
          filterMode={filterMode}
          isSelected={selectedNodeId === reactor.nodeId}
          isDimmed={focusedUser !== null}
          onSelectReactor={onSelectPlatform}
        />
      ))}

      {/* Articulated Researchers with Always-On Quantitative Work Badges */}
      {graph.avatars.map((av) => (
        <ResearcherAvatar
          key={av.id}
          avatar={av}
          focusedUserKey={focusedUser?.userKey || null}
          filterMode={filterMode}
          onSelectUser={onSelectUser}
        />
      ))}

      {/* Cross-Node User Resource Constellation Arcs */}
      <UserConstellationArcs profile={focusedUser} />

      <AtmosphericMotes theme={theme} />
      <ContactShadows
        position={[0, 0.002, 0]}
        opacity={theme === 'dark' ? 0.45 : 0.24}
        scale={28}
        blur={1.8}
        far={5}
      />
    </>
  );
}
