import { SceneHtml } from './SceneHtml';
import { useMemo, useRef, useState } from 'react';
import { RoundedBox, useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { AccelPlatform3D, FilterMode, PodSlot3D, ThemeMode } from '../types';
import { normalizeUserKey } from '../data/adapter';
import { GLB_PATHS, cloneSceneWithShadows } from './glbRegistry';

interface GpuPodUnitProps {
  pod: PodSlot3D;
  theme: ThemeMode;
  filterMode: FilterMode;
  isSelected: boolean;
  isDimmed: boolean;
  onSelectPod: (pod: PodSlot3D) => void;
}

function GpuPodUnit({ pod, theme, filterMode, isSelected, isDimmed, onSelectPod }: GpuPodUnitProps) {
  const gltf = useGLTF(GLB_PATHS.accelPodBase);
  const [hovered, setHovered] = useState(false);

  const { scene, rotorNode } = useMemo(() => {
    const cloned = cloneSceneWithShadows(gltf.scene, { dimFactor: isDimmed ? 0.34 : 1 });
    let rotor: THREE.Object3D | null = null;
    cloned.traverse((o) => {
      if (o.name === 'PodRotor') rotor = o;
    });
    return { scene: cloned, rotorNode: rotor as THREE.Object3D | null };
  }, [gltf.scene, isDimmed]);

  const beaconRef = useRef<THREE.Mesh>(null);
  const ringRef = useRef<THREE.Mesh>(null);
  const podGroupRef = useRef<THREE.Group>(null);

  const palette = useMemo(() => {
    if (pod.state === 'free') {
      return {
        liquid: '#10b981',
        emissive: '#059669',
        ring: '#34d399',
        emissiveIntensity: theme === 'dark' ? 1.15 : 0.78,
      };
    }
    if (pod.state === 'hold') {
      return {
        liquid: '#f59e0b',
        emissive: '#d97706',
        ring: '#fbbf24',
        emissiveIntensity: theme === 'dark' ? 1.25 : 0.9,
      };
    }
    if (pod.state === 'active') {
      return {
        liquid: theme === 'dark' ? '#38bdf8' : '#0284c7',
        emissive: '#0284c7',
        ring: '#38bdf8',
        emissiveIntensity: theme === 'dark' ? 1.35 : 0.92,
      };
    }
    if (pod.state === 'service') {
      return {
        liquid: '#38bdf8',
        emissive: '#0369a1',
        ring: '#7dd3fc',
        emissiveIntensity: 0.95,
      };
    }
    return {
      liquid: '#64748b',
      emissive: '#475569',
      ring: '#94a3b8',
      emissiveIntensity: 0.3,
    };
  }, [pod.state, theme]);

  useFrame(({ clock }, delta) => {
    const t = clock.getElapsedTime() + pod.index * 0.45;
    if (rotorNode) {
      // Axis 2: Compute utilization encoded directly as physical turbine angular velocity
      const speed =
        pod.state === 'free'
          ? 0.0
          : pod.state === 'hold'
            ? 0.32
            : 1.6 + (pod.utilPct / 100) * 15.5;
      rotorNode.rotation.y += delta * speed;
    }
    if (ringRef.current) {
      const pulse = 0.94 + Math.sin(t * (pod.state === 'free' ? 2.6 : 3.8)) * 0.08;
      ringRef.current.scale.set(pulse, pulse, 1);
    }
    if (beaconRef.current) {
      beaconRef.current.position.y = 0.56 + Math.sin(t * 2.5) * 0.05;
    }
    if (podGroupRef.current) {
      const liftY = hovered || isSelected ? pod.localOffset[1] + 0.055 : pod.localOffset[1];
      podGroupRef.current.position.y = THREE.MathUtils.lerp(podGroupRef.current.position.y, liftY, 0.2);
    }
  });

  // Axis 1: Static VRAM occupancy encoded as glowing liquid/crystal column height inside the glass sleeve
  const maxLiquidH = 0.60;
  const liquidH =
    pod.state === 'free'
      ? 0.06
      : Math.max(0.08, Math.min(maxLiquidH, pod.vramRatio * maxLiquidH));
  const liquidCenterY = 0.17 + liquidH / 2;

  const spotlightFree = filterMode === 'free' && pod.state === 'free';
  const spotlightHold = filterMode === 'hold' && pod.state === 'hold';

  return (
    <group
      ref={podGroupRef}
      position={pod.localOffset}
      onClick={(e) => {
        e.stopPropagation();
        onSelectPod(pod);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHovered(true);
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => {
        setHovered(false);
        document.body.style.cursor = 'auto';
      }}
    >
      <primitive object={scene} />

      {/* Translucent Precision Quartz Sleeve */}
      <mesh position={[0, 0.48, -0.04]}>
        <cylinderGeometry args={[0.168, 0.168, 0.64, 20]} />
        <meshPhysicalMaterial
          color={theme === 'dark' ? '#cbd5e1' : '#f8fafc'}
          transparent
          opacity={isDimmed ? 0.08 : theme === 'dark' ? 0.20 : 0.26}
          roughness={0.12}
          metalness={0.05}
          depthWrite={false}
        />
      </mesh>

      {/* Live Glowing VRAM Liquid Column (Height = VRAM Occupancy) */}
      <mesh position={[0, liquidCenterY, -0.04]}>
        <cylinderGeometry args={[0.144, 0.144, liquidH, 20]} />
        <meshStandardMaterial
          color={palette.liquid}
          emissive={palette.emissive}
          emissiveIntensity={isDimmed ? 0.18 : palette.emissiveIntensity}
          roughness={0.22}
          metalness={0.15}
          transparent={isDimmed}
          opacity={isDimmed ? 0.35 : 0.95}
        />
      </mesh>

      {/* Base Status Halo Ring */}
      <mesh ref={ringRef} position={[0, 0.015, -0.02]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.24, isSelected || hovered ? 0.32 : 0.285, 24]} />
        <meshBasicMaterial
          color={isSelected ? '#facc15' : palette.ring}
          transparent
          opacity={isDimmed ? 0.15 : isSelected || hovered ? 0.98 : 0.75}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Open Emerald Docking Beacon when filterMode === 'free' (or subtle emerald ring on free pods) */}
      {pod.state === 'free' && !isDimmed && (
        <mesh ref={beaconRef} position={[0, 0.56, -0.04]}>
          <cylinderGeometry args={[0.04, 0.13, spotlightFree ? 1.05 : 0.42, 16, 1, true]} />
          <meshBasicMaterial
            color="#34d399"
            transparent
            opacity={spotlightFree ? 0.36 : 0.16}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Amber Vertical Caution Beam when filterMode === 'hold' */}
      {spotlightHold && !isDimmed && (
        <mesh position={[0, 0.72, -0.04]}>
          <cylinderGeometry args={[0.06, 0.15, 1.15, 16, 1, true]} />
          <meshBasicMaterial
            color="#fbbf24"
            transparent
            opacity={0.32}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Hover / Selected Micro-Tooltip directly on Pod */}
      {(hovered || isSelected) && (
        <SceneHtml position={[0, 1.12, 0]} center distanceFactor={14} zIndexRange={[30, 0]} style={{ pointerEvents: 'none' }}>
          <div className="c3d-pod-tooltip">
            <strong>{pod.prefixLabel}</strong>
            <span>
              {pod.state === 'free'
                ? `空闲可领 · ${Math.round(pod.vramTotalGib)}G`
                : `显存 ${pod.vramUsedGib.toFixed(0)}/${pod.vramTotalGib.toFixed(0)}G · 算力 ${pod.utilPct.toFixed(0)}%`}
            </span>
          </div>
        </SceneHtml>
      )}
    </group>
  );
}

interface AccelPlatformDeckProps {
  platform: AccelPlatform3D;
  theme: ThemeMode;
  filterMode: FilterMode;
  selectedNodeId: string | null;
  selectedPodId: string | null;
  focusedUserKey: string | null;
  onSelectPlatform: (platform: AccelPlatform3D) => void;
  onSelectPod: (platform: AccelPlatform3D, pod: PodSlot3D) => void;
}

export function AccelPlatformDeck({
  platform,
  theme,
  filterMode,
  selectedNodeId,
  selectedPodId,
  focusedUserKey,
  onSelectPlatform,
  onSelectPod,
}: AccelPlatformDeckProps) {
  const [w, d] = platform.deckSize;
  const isNodeSelected = selectedNodeId === platform.nodeId;

  const userOccupiesPlatform = useMemo(() => {
    if (!focusedUserKey) return true;
    return platform.pods.some((p) => normalizeUserKey(p.ownerId) === focusedUserKey);
  }, [platform.pods, focusedUserKey]);

  const matchesFilter =
    filterMode === 'all' ||
    (filterMode === 'free' && platform.freeCards > 0) ||
    (filterMode === 'hold' && platform.holdCards > 0);

  const platformDimmed = !userOccupiesPlatform || !matchesFilter;

  const railColor = !platform.ok
    ? '#ef4444'
    : platform.freeCards > 0
      ? '#10b981'
      : platform.holdCards > 0
        ? '#f59e0b'
        : '#0284c7';

  return (
    <group position={platform.position}>
      {/* Precision Anodized Aluminum / Obsidian Platform Deck */}
      <RoundedBox
        args={[w, 0.14, d]}
        radius={0.05}
        smoothness={3}
        position={[0, 0.07, 0]}
        receiveShadow
        castShadow
        onClick={(e) => {
          e.stopPropagation();
          onSelectPlatform(platform);
        }}
      >
        <meshStandardMaterial
          color={theme === 'dark' ? '#161b26' : '#e5e9f0'}
          roughness={theme === 'dark' ? 0.38 : 0.44}
          metalness={theme === 'dark' ? 0.55 : 0.25}
          transparent={platformDimmed}
          opacity={platformDimmed ? 0.42 : 1}
        />
      </RoundedBox>

      {/* Swiss-Grid Front Status Rail Strip */}
      <mesh position={[0, 0.09, d / 2 + 0.006]}>
        <boxGeometry args={[w - 0.16, 0.045, 0.024]} />
        <meshStandardMaterial
          color={railColor}
          emissive={railColor}
          emissiveIntensity={platformDimmed ? 0.2 : isNodeSelected ? 1.4 : 0.85}
        />
      </mesh>

      {/* Discrete GPU / PPU Docking Pods */}
      {platform.pods.map((pod) => {
        const podMatchesUser = !focusedUserKey || normalizeUserKey(pod.ownerId) === focusedUserKey;
        const podMatchesFilter =
          filterMode === 'all' ||
          (filterMode === 'free' && pod.state === 'free') ||
          (filterMode === 'hold' && pod.state === 'hold');
        return (
          <GpuPodUnit
            key={pod.id}
            pod={pod}
            theme={theme}
            filterMode={filterMode}
            isSelected={selectedPodId === pod.id}
            isDimmed={!podMatchesUser || !podMatchesFilter}
            onSelectPod={(p) => onSelectPod(platform, p)}
          />
        );
      })}

      {/* Museum-Apron Front Plaque (Zero occlusion of pods & researcher corridor) */}
      <SceneHtml
        position={[0, 0.16, d / 2 + 0.32]}
        center
        distanceFactor={16}
        zIndexRange={[15, 0]}
      >
        <button
          type="button"
          className={`c3d-node-plaque ${isNodeSelected ? 'is-selected' : ''} ${platformDimmed ? 'is-dimmed' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            onSelectPlatform(platform);
          }}
        >
          <span className="c3d-plaque-dot" style={{ background: railColor }} />
          <span className="c3d-plaque-id">{platform.nodeId}</span>
          <span className="c3d-plaque-spec">{platform.specSummary}</span>
          {platform.freeCards > 0 ? (
            <span className="c3d-plaque-tag is-free">空 {platform.freeCards} 卡</span>
          ) : platform.holdCards > 0 ? (
            <span className="c3d-plaque-tag is-hold">占 {platform.holdCards} 卡</span>
          ) : (
            <span className="c3d-plaque-tag is-busy">满载</span>
          )}
        </button>
      </SceneHtml>
    </group>
  );
}

interface LlmReactorDomeUnitProps {
  reactor: AccelPlatform3D;
  theme: ThemeMode;
  filterMode: FilterMode;
  isSelected: boolean;
  isDimmed: boolean;
  onSelectReactor: (reactor: AccelPlatform3D) => void;
}

export function LlmReactorDomeUnit({
  reactor,
  theme,
  filterMode,
  isSelected,
  isDimmed,
  onSelectReactor,
}: LlmReactorDomeUnitProps) {
  const gltf = useGLTF(GLB_PATHS.llmReactorDome);
  const dim = isDimmed || filterMode !== 'all';

  const { scene, coreNode, outerRing, innerRing } = useMemo(() => {
    const cloned = cloneSceneWithShadows(gltf.scene, { dimFactor: dim ? 0.36 : 1 });
    let c: THREE.Object3D | null = null;
    let rOut: THREE.Object3D | null = null;
    let rIn: THREE.Object3D | null = null;
    cloned.traverse((o) => {
      if (o.name === 'ReactorCore') c = o;
      else if (o.name === 'FluxRingOuter') rOut = o;
      else if (o.name === 'FluxRingInner') rIn = o;
    });
    return {
      scene: cloned,
      coreNode: c as THREE.Object3D | null,
      outerRing: rOut as THREE.Object3D | null,
      innerRing: rIn as THREE.Object3D | null,
    };
  }, [gltf.scene, dim]);

  const wave1Ref = useRef<THREE.Mesh>(null);
  const wave2Ref = useRef<THREE.Mesh>(null);

  useFrame(({ clock }, delta) => {
    const t = clock.getElapsedTime();
    const speedFactor = 0.8 + (reactor.avgUtilPct / 100) * 1.8;
    if (coreNode) {
      coreNode.rotation.y += delta * 1.1 * speedFactor;
      coreNode.rotation.x += delta * 0.55 * speedFactor;
      coreNode.position.y = 0.96 + Math.sin(t * 2.2) * 0.055;
    }
    if (outerRing) {
      outerRing.rotation.z += delta * 0.85 * speedFactor;
      outerRing.rotation.y -= delta * 0.45 * speedFactor;
    }
    if (innerRing) {
      innerRing.rotation.x -= delta * 1.25 * speedFactor;
      innerRing.rotation.y += delta * 0.75 * speedFactor;
    }
    // Expanding shared-API inference pulse waves
    [wave1Ref.current, wave2Ref.current].forEach((mesh, idx) => {
      if (!mesh) return;
      const phase = ((t * 0.55 + idx * 0.5) % 1.0);
      const s = 0.5 + phase * 1.35;
      mesh.scale.set(s, s, 1);
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = (1 - phase) * (dim ? 0.12 : 0.48);
    });
  });

  return (
    <group
      position={reactor.position}
      onClick={(e) => {
        e.stopPropagation();
        onSelectReactor(reactor);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => {
        document.body.style.cursor = 'auto';
      }}
    >
      <primitive object={scene} />

      {/* Translucent Sky-Cobalt Glass Dome Encasing the Public LLM Reactor */}
      <mesh position={[0, 0.26, 0]}>
        <sphereGeometry args={[1.05, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.52]} />
        <meshPhysicalMaterial
          color={theme === 'dark' ? '#38bdf8' : '#7dd3fc'}
          emissive="#0284c7"
          emissiveIntensity={dim ? 0.08 : theme === 'dark' ? 0.28 : 0.16}
          transparent
          opacity={dim ? 0.12 : theme === 'dark' ? 0.26 : 0.30}
          roughness={0.08}
          metalness={0.08}
          clearcoat={1}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>

      {/* Shared Inference Broadcast Pulse Rings */}
      <mesh ref={wave1Ref} position={[0, 0.04, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.92, 1.02, 36]} />
        <meshBasicMaterial color="#38bdf8" transparent opacity={0.4} side={THREE.DoubleSide} />
      </mesh>
      <mesh ref={wave2Ref} position={[0, 0.04, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.92, 1.02, 36]} />
        <meshBasicMaterial color="#38bdf8" transparent opacity={0.4} side={THREE.DoubleSide} />
      </mesh>

      {/* Public LLM Service Dome Plaque */}
      <SceneHtml position={[0, 1.56, 0]} center distanceFactor={16} zIndexRange={[16, 0]}>
        <button
          type="button"
          className={`c3d-node-plaque is-reactor ${isSelected ? 'is-selected' : ''} ${dim ? 'is-dimmed' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            onSelectReactor(reactor);
          }}
        >
          <span className="c3d-plaque-dot" style={{ background: '#38bdf8' }} />
          <span className="c3d-plaque-id">{reactor.serviceSummary}</span>
          <span className="c3d-plaque-tag is-service">公共推理 · {reactor.totalCards}卡常驻</span>
        </button>
      </SceneHtml>
    </group>
  );
}
