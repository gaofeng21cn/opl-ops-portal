import { SceneHtml } from './SceneHtml';
import { useMemo, useRef, useState } from 'react';
import { RoundedBox, useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { AccelPlatform3D, FilterMode, PodSlot3D, ThemeMode } from '../types';
import { fmtCompactGib } from '../data/adapter';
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
    const cloned = cloneSceneWithShadows(gltf.scene, { dimFactor: isDimmed ? 0.30 : 1 });
    let rotor: THREE.Object3D | null = null;
    cloned.traverse((o) => {
      if (o.name === 'PodRotor') rotor = o;
    });
    return { scene: cloned, rotorNode: rotor as THREE.Object3D | null };
  }, [gltf.scene, isDimmed]);

  const beaconRef = useRef<THREE.Mesh>(null);
  const ringRef = useRef<THREE.Mesh>(null);
  const energyPulseRef = useRef<THREE.Mesh>(null);
  const cautionCapRef = useRef<THREE.Mesh>(null);
  const podGroupRef = useRef<THREE.Group>(null);

  const palette = useMemo(() => {
    if (pod.state === 'free') {
      return {
        liquid: '#10b981',
        emissive: '#059669',
        ring: '#34d399',
        crown: '#34d399',
        emissiveIntensity: theme === 'dark' ? 1.15 : 0.78,
      };
    }
    if (pod.state === 'service') {
      return {
        liquid: '#38bdf8',
        emissive: '#0369a1',
        ring: '#7dd3fc',
        crown: '#38bdf8',
        emissiveIntensity: 0.98,
      };
    }
    if (pod.state === 'active' || pod.state === 'hold') {
      // Color-code liquid column & base halo ring directly by Owner Signature Color
      // so users can literally count who owns which GPU pods at first glance!
      const ownerColor = pod.ownerColorHex || '#0284c7';
      return {
        liquid: pod.state === 'hold' && !pod.ownerKey ? '#f59e0b' : ownerColor,
        emissive: ownerColor,
        ring: ownerColor,
        crown: pod.isLowUtil ? '#f59e0b' : ownerColor,
        emissiveIntensity: theme === 'dark' ? 1.18 : 0.82,
      };
    }
    return {
      liquid: '#64748b',
      emissive: '#475569',
      ring: '#94a3b8',
      crown: '#94a3b8',
      emissiveIntensity: 0.3,
    };
  }, [pod.state, pod.ownerColorHex, pod.ownerKey, pod.isLowUtil, theme]);

  // Axis 1: Static VRAM occupancy encoded as glowing liquid column height inside the quartz sleeve
  const maxLiquidH = 0.62;
  const liquidH =
    pod.state === 'free'
      ? 0.05
      : Math.max(0.08, Math.min(maxLiquidH, pod.vramRatio * maxLiquidH));
  const liquidCenterY = 0.17 + liquidH / 2;

  useFrame(({ clock }, delta) => {
    const t = clock.getElapsedTime() + pod.index * 0.45;
    if (rotorNode) {
      // Axis 2: Compute utilization encoded directly as physical turbine angular velocity
      const speed =
        pod.state === 'free'
          ? 0.0
          : pod.isLowUtil
            ? 0.28
            : 1.8 + (pod.utilPct / 100) * 16.0;
      rotorNode.rotation.y += delta * speed;
    }
    if (ringRef.current) {
      const pulse = 0.95 + Math.sin(t * (pod.state === 'free' ? 2.6 : 3.6)) * 0.07;
      ringRef.current.scale.set(pulse, pulse, 1);
    }
    if (beaconRef.current) {
      beaconRef.current.position.y = 0.56 + Math.sin(t * 2.5) * 0.05;
    }
    if (energyPulseRef.current && !pod.isLowUtil && pod.utilPct > 5) {
      // Rising compute energy wave along the VRAM column proportional to GPU compute %
      const rate = 0.55 + (pod.utilPct / 100) * 1.65;
      const phase = (t * rate) % 1.0;
      energyPulseRef.current.position.y = 0.18 + phase * Math.max(0.12, liquidH - 0.03);
      const mat = energyPulseRef.current.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.sin(phase * Math.PI) * (isDimmed ? 0.15 : 0.88);
    }
    if (cautionCapRef.current && pod.isLowUtil) {
      const mat = cautionCapRef.current.material as THREE.MeshBasicMaterial;
      mat.opacity = isDimmed ? 0.15 : 0.55 + Math.sin(t * 4.5) * 0.35;
    }
    if (podGroupRef.current) {
      const liftY = hovered || isSelected ? pod.localOffset[1] + 0.06 : pod.localOffset[1];
      podGroupRef.current.position.y = THREE.MathUtils.lerp(podGroupRef.current.position.y, liftY, 0.2);
    }
  });

  const spotlightFree = filterMode === 'free' && pod.state === 'free';
  const spotlightHold = filterMode === 'hold' && pod.isLowUtil;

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
        <cylinderGeometry args={[0.172, 0.172, 0.65, 20]} />
        <meshPhysicalMaterial
          color={theme === 'dark' ? '#cbd5e1' : '#f8fafc'}
          transparent
          opacity={isDimmed ? 0.07 : theme === 'dark' ? 0.21 : 0.28}
          roughness={0.12}
          metalness={0.05}
          depthWrite={false}
        />
      </mesh>

      {/* Live Glowing VRAM Liquid Column (Height = VRAM %, Color = Owner Signature Color) */}
      <mesh position={[0, liquidCenterY, -0.04]}>
        <cylinderGeometry args={[0.146, 0.146, liquidH, 20]} />
        <meshStandardMaterial
          color={palette.liquid}
          emissive={palette.emissive}
          emissiveIntensity={isDimmed ? 0.15 : palette.emissiveIntensity}
          roughness={0.20}
          metalness={0.14}
          transparent={isDimmed}
          opacity={isDimmed ? 0.30 : 0.96}
        />
      </mesh>

      {/* Rising Compute Energy Ring for Active Running GPUs */}
      {(pod.state === 'active' || pod.state === 'service') && !pod.isLowUtil && pod.utilPct > 5 && (
        <mesh ref={energyPulseRef} position={[0, 0.25, -0.04]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.148, 0.184, 20]} />
          <meshBasicMaterial
            color="#ffffff"
            transparent
            opacity={0.75}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Top Crown Identity / Low-Util Amber Caution Ring */}
      {pod.state !== 'free' && pod.state !== 'offline' && (
        <mesh
          ref={cautionCapRef}
          position={[0, 0.81, -0.04]}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <ringGeometry args={[0.11, pod.isLowUtil ? 0.195 : 0.172, 20]} />
          <meshBasicMaterial
            color={palette.crown}
            transparent
            opacity={isDimmed ? 0.15 : 0.92}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}

      {/* Base Ownership / Availability Halo Ring */}
      <mesh ref={ringRef} position={[0, 0.016, -0.02]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.23, isSelected || hovered ? 0.33 : 0.295, 24]} />
        <meshBasicMaterial
          color={isSelected ? '#facc15' : palette.ring}
          transparent
          opacity={isDimmed ? 0.14 : isSelected || hovered ? 1.0 : 0.86}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Open Emerald Docking Beacon on Free Available Pods */}
      {pod.state === 'free' && !isDimmed && (
        <mesh ref={beaconRef} position={[0, 0.56, -0.04]}>
          <cylinderGeometry args={[0.045, 0.14, spotlightFree ? 1.08 : 0.46, 16, 1, true]} />
          <meshBasicMaterial
            color="#34d399"
            transparent
            opacity={spotlightFree ? 0.40 : 0.22}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Amber Vertical Caution Beam on Low-Util / Hold Pods */}
      {(spotlightHold || (pod.isLowUtil && !isDimmed)) && (
        <mesh position={[0, 0.72, -0.04]}>
          <cylinderGeometry args={[0.05, 0.14, spotlightHold ? 1.15 : 0.52, 16, 1, true]} />
          <meshBasicMaterial
            color="#fbbf24"
            transparent
            opacity={spotlightHold ? 0.36 : 0.18}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Hover / Selected Micro-Tooltip directly on Pod */}
      {(hovered || isSelected) && (
        <SceneHtml position={[0, 1.14, 0]} center distanceFactor={14} zIndexRange={[30, 0]} style={{ pointerEvents: 'none' }}>
          <div className="c3d-pod-tooltip">
            <strong>
              {pod.prefixLabel}
              {pod.ownerName ? ` · ${pod.ownerName}` : pod.state === 'free' ? ' · 空闲' : ''}
            </strong>
            <span>
              {pod.state === 'free'
                ? `可直连申请 · ${Math.round(pod.vramTotalGib)}G 显存`
                : `显存 ${pod.vramUsedGib.toFixed(0)}/${pod.vramTotalGib.toFixed(0)}G · 算力 ${pod.utilPct.toFixed(0)}%${
                    pod.isLowUtil ? ' (空转≤5%)' : ''
                  }`}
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
  onSelectUser: (userKey: string) => void;
  onHoverUser?: (userKey: string | null) => void;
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
  onSelectUser,
  onHoverUser,
}: AccelPlatformDeckProps) {
  const [w, d] = platform.deckSize;
  const isNodeSelected = selectedNodeId === platform.nodeId;

  const userOccupiesPlatform = useMemo(() => {
    if (!focusedUserKey) return true;
    return platform.pods.some((p) => p.ownerKey === focusedUserKey);
  }, [platform.pods, focusedUserKey]);

  const matchesFilter =
    filterMode === 'all' ||
    (filterMode === 'free' && platform.freeCards > 0) ||
    (filterMode === 'hold' && (platform.holdCards > 0 || platform.lowUtilCards > 0));

  const platformDimmed = !userOccupiesPlatform || !matchesFilter;

  const railColor = !platform.ok
    ? '#ef4444'
    : platform.freeCards > 0
      ? '#10b981'
      : platform.holdCards > 0 || platform.lowUtilCards > 0
        ? '#f59e0b'
        : platform.ownerShares.length === 1
          ? platform.ownerShares[0].colorHex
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
          opacity={platformDimmed ? 0.38 : 1}
        />
      </RoundedBox>

      {/* Swiss-Grid Front Status Rail Strip */}
      <mesh position={[0, 0.09, d / 2 + 0.006]}>
        <boxGeometry args={[w - 0.16, 0.048, 0.026]} />
        <meshStandardMaterial
          color={railColor}
          emissive={railColor}
          emissiveIntensity={platformDimmed ? 0.18 : isNodeSelected ? 1.4 : 0.9}
        />
      </mesh>

      {/* Discrete GPU / PPU Docking Pods */}
      {platform.pods.map((pod) => {
        const podMatchesUser = !focusedUserKey || pod.ownerKey === focusedUserKey;
        const podMatchesFilter =
          filterMode === 'all' ||
          (filterMode === 'free' && pod.state === 'free') ||
          (filterMode === 'hold' && pod.isLowUtil);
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

      {/* Quantitative Two-Row Museum-Apron Plaque: Node Capacity + Per-Owner Card/VRAM Breakdown */}
      <SceneHtml
        position={[0, 0.16, d / 2 + 0.42]}
        center
        distanceFactor={16}
        zIndexRange={[16, 0]}
      >
        <div className={`c3d-platform-card ${isNodeSelected ? 'is-selected' : ''} ${platformDimmed ? 'is-dimmed' : ''}`}>
          <button
            type="button"
            className="c3d-platform-head"
            onClick={(e) => {
              e.stopPropagation();
              onSelectPlatform(platform);
            }}
          >
            <span className="c3d-plaque-dot" style={{ background: railColor }} />
            <span className="c3d-plaque-id">{platform.nodeId}</span>
            <span className="c3d-plaque-spec">{platform.specSummary}</span>
            {platform.freeCards > 0 ? (
              <span className="c3d-plaque-tag is-free">空 {platform.freeCards}/{platform.totalCards}卡</span>
            ) : platform.lowUtilCards > 0 ? (
              <span className="c3d-plaque-tag is-hold">
                已用 {fmtCompactGib(platform.usedVramGib)} · {platform.lowUtilCards}空转
              </span>
            ) : (
              <span className="c3d-plaque-tag is-busy">
                满载 {fmtCompactGib(platform.usedVramGib)}/{fmtCompactGib(platform.totalVramGib)}
              </span>
            )}
          </button>

          {(platform.ownerShares.length > 0 || platform.freeCards > 0) && (
            <div className="c3d-owner-strip">
              {platform.ownerShares.map((sh) => (
                <button
                  key={sh.userKey}
                  type="button"
                  className={`c3d-owner-chip ${focusedUserKey === sh.userKey ? 'is-focused' : ''}`}
                  onMouseEnter={() => onHoverUser?.(sh.userKey)}
                  onMouseLeave={() => onHoverUser?.(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectUser(sh.userKey);
                  }}
                >
                  <span className="c3d-owner-dot" style={{ background: sh.colorHex }} />
                  <span className="c3d-owner-name">{sh.displayName}</span>
                  <span className="c3d-owner-val">
                    {sh.cards}卡·{fmtCompactGib(sh.vramGib)}
                  </span>
                  {sh.lowUtilCards > 0 && <span className="c3d-owner-warn">zZ×{sh.lowUtilCards}</span>}
                </button>
              ))}
              {platform.freeCards > 0 && (
                <span className="c3d-owner-free">● 可领 {platform.freeCards}卡</span>
              )}
            </div>
          )}
        </div>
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
  const dim = isDimmed || (filterMode === 'hold') || (filterMode === 'free' && reactor.freeCards === 0);

  const { scene, coreNode, outerRing, innerRing } = useMemo(() => {
    const cloned = cloneSceneWithShadows(gltf.scene, { dimFactor: dim ? 0.34 : 1 });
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
    const speedFactor = reactor.serviceCards > 0 ? 0.8 + (reactor.avgUtilPct / 100) * 1.85 : 0.25;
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
    [wave1Ref.current, wave2Ref.current].forEach((mesh, idx) => {
      if (!mesh) return;
      const phase = (t * 0.55 + idx * 0.5) % 1.0;
      const s = 0.5 + phase * 1.35;
      mesh.scale.set(s, s, 1);
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = reactor.serviceCards > 0 ? (1 - phase) * (dim ? 0.10 : 0.48) : 0.0;
    });
  });

  const statusTagText =
    reactor.serviceCards > 0 && reactor.freeCards > 0
      ? `公共服务 ${reactor.serviceCards}卡 · 空闲 ${reactor.freeCards}卡`
      : reactor.serviceCards > 0
        ? `公共推理 ${reactor.serviceCards}/${reactor.totalCards}卡 · ${fmtCompactGib(reactor.usedVramGib)} · 算力${reactor.avgUtilPct}%`
        : `预留空闲 ${reactor.totalCards}卡`;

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

      {/* Radial Per-GPU Status Pillars inside the Glass Dome (shows exact 8-card service/free/VRAM state) */}
      {reactor.pods.map((pod, idx) => {
        const count = Math.max(1, reactor.pods.length);
        const angle = (idx / count) * Math.PI * 2;
        const radius = 0.76;
        const px = Math.cos(angle) * radius;
        const pz = Math.sin(angle) * radius;
        const colH = pod.state === 'free' ? 0.08 : 0.12 + pod.vramRatio * 0.34;
        const segColor =
          pod.state === 'free' ? '#10b981' : pod.state === 'service' ? '#38bdf8' : '#64748b';
        return (
          <mesh key={pod.id} position={[px, 0.24 + colH / 2, pz]}>
            <cylinderGeometry args={[0.068, 0.068, colH, 12]} />
            <meshStandardMaterial
              color={segColor}
              emissive={segColor}
              emissiveIntensity={dim ? 0.18 : 1.1}
              transparent={dim}
              opacity={dim ? 0.32 : 0.92}
            />
          </mesh>
        );
      })}

      {/* Translucent Sky-Cobalt Glass Dome Encasing the Public LLM Reactor */}
      <mesh position={[0, 0.26, 0]}>
        <sphereGeometry args={[1.06, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.52]} />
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

      {/* Public LLM Service Dome Plaque (100% live dynamic serviceSummary from PR #36 / #318) */}
      <SceneHtml position={[0, 1.66, 0]} center distanceFactor={16} zIndexRange={[16, 0]}>
        <button
          type="button"
          className={`c3d-platform-card is-reactor ${isSelected ? 'is-selected' : ''} ${dim ? 'is-dimmed' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            onSelectReactor(reactor);
          }}
        >
          <div className="c3d-reactor-top">
            <span
              className="c3d-plaque-dot"
              style={{ background: reactor.serviceCards > 0 ? '#38bdf8' : '#94a3b8' }}
            />
            <span className="c3d-plaque-id">{reactor.nodeId}</span>
            <span className="c3d-plaque-tag is-service">{statusTagText}</span>
          </div>
          <div className="c3d-reactor-svc">{reactor.serviceSummary}</div>
        </button>
      </SceneHtml>
    </group>
  );
}
