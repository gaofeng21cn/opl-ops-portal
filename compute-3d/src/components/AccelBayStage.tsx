import { useEffect, useMemo, useRef, useState } from 'react';
import { MeshTransmissionMaterial, RoundedBox, useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { soundFx } from '../audio/soundFx';
import { normalizeUserKey } from '../data/adapter';
import { OpticalLiquidColumn, QuartzGlassCylinder, useOutlineTarget } from '../scene/OpticalMaterials';
import { createMiniTelemetryTexture } from '../scene/ProceduralMicroMaps';
import { createNodePlaqueTexture, createTerritoryFlagTexture } from '../scene/signage';
import { getLoadHeatColor, type CampusThemePalette } from '../scene/themePalette';
import type { AccelPlatform3D, ColorMode, FilterMode, HoverBadgeInfo, PodSlot3D, TerritoryPatch3D } from '../types';
import { GLB_PATHS, cloneSceneWithShadows } from './glbRegistry';

function GpuPodUnit({
  pod,
  theme,
  colorMode,
  filterMode,
  isSelected,
  isDimmed,
  paused,
  reducedMotion,
  onSelectPod,
  onHover,
}: {
  pod: PodSlot3D;
  theme: CampusThemePalette;
  colorMode: ColorMode;
  filterMode: FilterMode;
  isSelected: boolean;
  isDimmed: boolean;
  paused: boolean;
  reducedMotion: boolean;
  onSelectPod: (pod: PodSlot3D) => void;
  onHover: (info: HoverBadgeInfo) => void;
}) {
  const gltf = useGLTF(GLB_PATHS.accelPodBase);
  const [hovered, setHovered] = useState(false);

  const { scene, rotorNode } = useMemo(() => {
    const cloned = cloneSceneWithShadows(gltf.scene, { dimFactor: isDimmed ? 0.3 : 1 });
    let rotor: THREE.Object3D | null = null;
    cloned.traverse((o) => {
      if (o.name === 'PodRotor') rotor = o;
    });
    return { scene: cloned, rotorNode: rotor as THREE.Object3D | null };
  }, [gltf.scene, isDimmed]);

  const beaconRef = useRef<THREE.Mesh>(null);
  const ringRef = useRef<THREE.Mesh>(null);
  const steamRefs = useRef<Array<THREE.Mesh | null>>([]);
  const podGroupRef = useRef<THREE.Group>(null);

  useOutlineTarget(`pod:${pod.id}`, hovered || isSelected, scene);

  const liquidColor = useMemo(() => {
    if (pod.state === 'free') return theme.freeColor;
    if (pod.state === 'offline') return '#64748b';
    if (pod.state === 'service') return theme.serviceColor;
    if (colorMode === 'load') {
      return getLoadHeatColor(pod.utilPct, pod.tempC);
    }
    if (pod.state === 'hold') return theme.holdColor;
    return pod.ownerColor || theme.serviceColor;
  }, [pod.state, pod.utilPct, pod.tempC, pod.ownerColor, colorMode, theme]);

  const screenTex = useMemo(
    () => createMiniTelemetryTexture(liquidColor, pod.utilPct, pod.state === 'hold' ? 'hold' : pod.state === 'free' ? 'free' : 'active', theme.mode === 'dark'),
    [liquidColor, pod.utilPct, pod.state, theme.mode],
  );
  useEffect(() => () => screenTex.dispose(), [screenTex]);

  const isHot = (pod.state === 'active' || pod.state === 'service') && (pod.utilPct >= 55 || (pod.tempC ?? 0) >= 58);

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const t = clock.getElapsedTime() + pod.index * 0.45;

    if (rotorNode && !paused && !reducedMotion) {
      const speed =
        pod.state === 'free'
          ? 0.0
          : pod.state === 'hold'
            ? 0.18
            : 2.2 + (pod.utilPct / 100) * 16.0;
      rotorNode.rotation.y += dt * speed;
    }

    if (ringRef.current && !paused && !reducedMotion) {
      const pulseFreq = pod.state === 'active' ? 2.4 + (pod.utilPct / 100) * 2.6 : pod.state === 'hold' ? 1.8 : 2.2;
      const pulse = 0.94 + Math.sin(t * pulseFreq) * 0.08;
      ringRef.current.scale.set(pulse, pulse, 1);
    }

    if (beaconRef.current && !paused && !reducedMotion) {
      beaconRef.current.position.y = 0.54 + Math.sin(t * 2.4) * 0.045;
    }

    if (isHot && !isDimmed && !paused && !reducedMotion) {
      steamRefs.current.forEach((m, si) => {
        if (!m) return;
        const p = (t * (0.65 + (pod.utilPct / 100) * 0.45) + si * 0.34) % 1;
        m.visible = true;
        m.position.set(
          Math.sin(p * 6 + si * 2) * 0.08,
          0.95 + p * 0.55,
          -0.04 + Math.cos(p * 5 + si) * 0.06,
        );
        m.scale.setScalar((1 - p) * 0.065 + 0.02);
        (m.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.72;
      });
    } else {
      steamRefs.current.forEach((m) => {
        if (m) m.visible = false;
      });
    }

    if (podGroupRef.current) {
      const liftY = hovered || isSelected ? pod.localOffset[1] + 0.06 : pod.localOffset[1];
      podGroupRef.current.position.y = THREE.MathUtils.damp(podGroupRef.current.position.y, liftY, 14, dt);
    }
  });

  const maxLiquidH = 0.61;
  const liquidH = pod.state === 'free' ? 0.075 : Math.max(0.10, Math.min(maxLiquidH, pod.vramRatio * maxLiquidH));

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
        soundFx.playHoverTick();
        setHovered(true);
        document.body.style.cursor = 'pointer';
        onHover({
          title: `${pod.nodeId} · ${pod.prefixLabel}`,
          detail:
            pod.state === 'free'
              ? `空闲可申请 · ${Math.round(pod.vramTotalGib)} GiB`
              : `${pod.ownerName || pod.serviceLabel || '占用中'} · 显存 ${pod.vramUsedGib.toFixed(0)}/${pod.vramTotalGib.toFixed(0)}G · 算力 ${Math.round(pod.utilPct)}%${pod.tempC != null ? ` · ${pod.tempC}°C` : ''}`,
          accent: liquidColor,
        });
      }}
      onPointerOut={() => {
        setHovered(false);
        document.body.style.cursor = 'auto';
        onHover(null);
      }}
    >
      <primitive object={scene} />

      {/* Live Miniature Telemetry Console Screen on Pod Front Desk */}
      <mesh position={[0, 0.317, 0.258]} rotation={[-1.33, 0, 0]} renderOrder={3}>
        <planeGeometry args={[0.17, 0.088]} />
        <meshBasicMaterial map={screenTex} toneMapped={false} transparent opacity={isDimmed ? 0.22 : 0.94} />
      </mesh>

      {/* Dual-Layer Translucent VRAM Liquid + HDR Glowing Inner Filament + Meniscus Ring */}
      <OpticalLiquidColumn
        radius={0.146}
        height={liquidH}
        bottomY={0.175}
        offsetZ={-0.04}
        color={liquidColor}
        isDark={theme.mode === 'dark'}
        isDimmed={isDimmed}
        isFree={pod.state === 'free'}
        segments={22}
      />

      {/* Hold Amber Frost Crystal Crown */}
      {pod.state === 'hold' && !isDimmed && (
        <mesh position={[0, 0.175 + liquidH + 0.014, -0.04]} renderOrder={3}>
          <cylinderGeometry args={[0.150, 0.150, 0.022, 18]} />
          <meshBasicMaterial color="#fde68a" toneMapped={false} transparent opacity={0.78} depthWrite={false} />
        </mesh>
      )}

      {/* Fresnel + Specular Studio Ribbon Optical Quartz Sleeve */}
      <QuartzGlassCylinder
        radius={0.176}
        height={0.64}
        position={[0, 0.48, -0.04]}
        theme={theme}
        isDimmed={isDimmed}
        segments={24}
      />

      {/* Ground Status Halo Ring */}
      <mesh ref={ringRef} position={[0, 0.016, -0.02]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.235, isSelected || hovered ? 0.315 : 0.275, 24]} />
        <meshBasicMaterial
          color={isSelected ? '#facc15' : liquidColor}
          toneMapped={!isSelected && !hovered}
          transparent
          opacity={isDimmed ? 0.10 : isSelected || hovered ? 0.95 : 0.62}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>

      {/* Rising Photon/Compute Motes on High-Load Pods */}
      {[0, 1, 2].map((si) => (
        <mesh
          key={si}
          ref={(el) => {
            steamRefs.current[si] = el;
          }}
          visible={false}
        >
          <sphereGeometry args={[1, 8, 8]} />
          <meshBasicMaterial
            color={colorMode === 'load' ? liquidColor : '#ffffff'}
            toneMapped={false}
            transparent
            opacity={0.7}
            depthWrite={false}
          />
        </mesh>
      ))}

      {/* Free Mint Docking Beacon */}
      {pod.state === 'free' && !isDimmed && (
        <mesh ref={beaconRef} position={[0, 0.54, -0.04]} renderOrder={4}>
          <cylinderGeometry args={[0.04, 0.135, spotlightFree ? 1.0 : 0.40, 16, 1, true]} />
          <meshBasicMaterial
            color={theme.freeGlow}
            toneMapped={false}
            transparent
            opacity={spotlightFree ? 0.38 : 0.14}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Hold Amber Caution Beam */}
      {spotlightHold && !isDimmed && (
        <mesh position={[0, 0.72, -0.04]} renderOrder={4}>
          <cylinderGeometry args={[0.055, 0.145, 1.12, 16, 1, true]} />
          <meshBasicMaterial
            color={theme.holdGlow}
            toneMapped={false}
            transparent
            opacity={0.32}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      )}
    </group>
  );
}

function TerritoryPad({
  patch,
  isDark,
  isDimmed,
  isFocused,
  onSelectUser,
}: {
  patch: TerritoryPatch3D;
  isDark: boolean;
  isDimmed: boolean;
  isFocused: boolean;
  onSelectUser: (userKey: string) => void;
}) {
  const badgeMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const badgeTex = useMemo(
    () => createTerritoryFlagTexture(patch.displayName, patch.cardCount, patch.colorHex, patch.hasHold, isDark),
    [patch.displayName, patch.cardCount, patch.colorHex, patch.hasHold, isDark],
  );

  useEffect(() => {
    return () => {
      badgeTex.dispose();
    };
  }, [badgeTex]);

  const hdrBorderColor = useMemo(() => {
    const c = new THREE.Color(patch.colorHex);
    return c.multiplyScalar(isFocused ? 1.65 : isDark ? 1.25 : 1.08);
  }, [patch.colorHex, isFocused, isDark]);

  // Semantic Camera-Distance LOD: keep territory badges crisp up close, subtly calmer when zoomed far out
  useFrame(({ camera }) => {
    if (!badgeMatRef.current) return;
    const d = camera.position.length();
    const lodFade = THREE.MathUtils.clamp(1.22 - (d - 34) * 0.014, 0.58, 1.0);
    const targetOp = isDimmed ? 0.18 : isFocused ? 1.0 : 0.92 * lodFade;
    badgeMatRef.current.opacity = THREE.MathUtils.lerp(badgeMatRef.current.opacity, targetOp, 0.18);
  });

  const [sx, sz] = patch.localSize;
  const [cx, cz] = patch.localCenter;
  const railT = 0.022;

  return (
    <group>
      {/* Translucent Glass Light-Well Territory Pad (lets crystal white deck shine through!) */}
      <RoundedBox
        args={[sx, 0.012, sz]}
        radius={0.04}
        smoothness={2}
        position={[cx, 0.144, cz]}
      >
        <meshPhysicalMaterial
          color={patch.colorHex}
          transparent
          opacity={isDimmed ? 0.05 : isFocused ? 0.30 : isDark ? 0.20 : 0.16}
          roughness={0.18}
          clearcoat={0.8}
          depthWrite={false}
        />
      </RoundedBox>

      {/* Crisp 4-Edge Luminous Fiber Light-Well Perimeter Frame */}
      {[
        [cx, 0.151, cz - sz * 0.5 + railT * 0.5, sx, 0.008, railT],
        [cx, 0.151, cz + sz * 0.5 - railT * 0.5, sx, 0.008, railT],
        [cx - sx * 0.5 + railT * 0.5, 0.151, cz, railT, 0.008, sz],
        [cx + sx * 0.5 - railT * 0.5, 0.151, cz, railT, 0.008, sz],
      ].map(([px, py, pz, bw, bh, bd], idx) => (
        <mesh key={idx} position={[px!, py!, pz!]} renderOrder={2}>
          <boxGeometry args={[bw!, bh!, bd!]} />
          <meshBasicMaterial
            color={hdrBorderColor}
            toneMapped={!isFocused}
            transparent
            opacity={isDimmed ? 0.14 : isFocused ? 0.96 : 0.72}
            depthWrite={false}
          />
        </mesh>
      ))}

      {/* Low-Profile Flush Acrylic Holo-Badge (offset from center node plaque, tilted -0.68 rad toward camera!) */}
      <mesh
        position={[
          cz > 0.1 && Math.abs(cx) < 1.12 ? (cx < 0 ? -1.24 : 1.24) : cx,
          0.195,
          cz + sz * 0.5 + 0.08,
        ]}
        rotation={[-0.68, 0, 0]}
        renderOrder={6}
        onClick={(e) => {
          e.stopPropagation();
          onSelectUser(patch.userKey);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          document.body.style.cursor = 'auto';
        }}
      >
        <planeGeometry args={[0.98, 0.24]} />
        <meshBasicMaterial
          ref={badgeMatRef}
          map={badgeTex}
          transparent
          opacity={0.92}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}

export function AccelPlatformDeck({
  platform,
  theme,
  colorMode,
  filterMode,
  selectedNodeId,
  selectedPodId,
  focusedUserKey,
  paused,
  reducedMotion,
  onSelectPlatform,
  onSelectPod,
  onSelectUser,
  onHover,
}: {
  platform: AccelPlatform3D;
  theme: CampusThemePalette;
  colorMode: ColorMode;
  filterMode: FilterMode;
  selectedNodeId: string | null;
  selectedPodId: string | null;
  focusedUserKey: string | null;
  paused: boolean;
  reducedMotion: boolean;
  onSelectPlatform: (platform: AccelPlatform3D) => void;
  onSelectPod: (platform: AccelPlatform3D, pod: PodSlot3D) => void;
  onSelectUser: (userKey: string) => void;
  onHover: (info: HoverBadgeInfo) => void;
}) {
  const [w, d] = platform.deckSize;
  const isNodeSelected = selectedNodeId === platform.nodeId;
  const isDark = theme.mode === 'dark';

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
      ? theme.freeColor
      : platform.holdCards > 0
        ? theme.holdColor
        : theme.serviceColor;

  const railHdrColor = useMemo(
    () => new THREE.Color(railColor).multiplyScalar(isNodeSelected ? 1.75 : isDark ? 1.35 : 1.15),
    [railColor, isNodeSelected, isDark],
  );

  const tagText = !platform.ok
    ? '离线'
    : platform.freeCards > 0
      ? `空 ${platform.freeCards} 卡`
      : platform.holdCards > 0
        ? `打盹 ${platform.holdCards}`
        : `满载 ${platform.avgUtilPct}%`;

  const plaqueTex = useMemo(
    () => createNodePlaqueTexture(platform.nodeId, railColor, theme, tagText),
    [platform.nodeId, railColor, theme, tagText],
  );

  useEffect(() => {
    return () => {
      plaqueTex.dispose();
    };
  }, [plaqueTex]);

  return (
    <group position={platform.position}>
      {/* Warm Honey-Oak Architectural Sub-Plinth Trim */}
      <RoundedBox
        args={[w + 0.08, 0.045, d + 0.08]}
        radius={0.03}
        smoothness={3}
        position={[0, 0.023, 0]}
        receiveShadow
      >
        <meshStandardMaterial
          color={theme.wallCap}
          roughness={0.54}
          transparent={platformDimmed}
          opacity={platformDimmed ? 0.42 : 1}
        />
      </RoundedBox>

      {/* Warm Ivory Satin Museum Ceramic Platform Deck */}
      <RoundedBox
        args={[w, 0.115, d]}
        radius={0.055}
        smoothness={4}
        position={[0, 0.082, 0]}
        receiveShadow
        castShadow
        onClick={(e) => {
          e.stopPropagation();
          onSelectPlatform(platform);
        }}
      >
        <meshPhysicalMaterial
          color={theme.deckTop}
          roughness={0.34}
          metalness={0.03}
          clearcoat={0.45}
          clearcoatRoughness={0.16}
          envMapIntensity={0.68}
          transparent={platformDimmed}
          opacity={platformDimmed ? 0.42 : 1}
        />
      </RoundedBox>

      {/* Luminous Front Optical Status Strip */}
      <mesh position={[0, 0.082, d / 2 + 0.006]}>
        <boxGeometry args={[w - 0.26, 0.028, 0.018]} />
        <meshBasicMaterial
          color={railHdrColor}
          toneMapped={false}
          transparent
          opacity={platformDimmed ? 0.22 : 0.94}
        />
      </mesh>

      {/* Flush Glass Light-Well Territory Pads + Low-Profile Holo-Badges */}
      {colorMode === 'owner' &&
        platform.territories.map((patch) => {
          const tFocused = focusedUserKey === patch.userKey;
          const tDimmed =
            (focusedUserKey !== null && !tFocused) ||
            (filterMode === 'hold' && !patch.hasHold) ||
            filterMode === 'free';
          return (
            <TerritoryPad
              key={patch.id}
              patch={patch}
              isDark={isDark}
              isDimmed={tDimmed}
              isFocused={tFocused}
              onSelectUser={onSelectUser}
            />
          );
        })}

      {/* Discrete GPU / PPU Optical Quartz Docking Pods */}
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
            colorMode={colorMode}
            filterMode={filterMode}
            isSelected={selectedPodId === pod.id}
            isDimmed={!podMatchesUser || !podMatchesFilter}
            paused={paused}
            reducedMotion={reducedMotion}
            onSelectPod={(p) => onSelectPod(platform, p)}
            onHover={onHover}
          />
        );
      })}

      {/* Slim Floating Frosted-Acrylic Apron Plaque (Crisp -0.68 rad camera-facing tilt, zero solid brick!) */}
      <mesh
        position={[0, 0.165, d / 2 + 0.42]}
        rotation={[-0.68, 0, 0]}
        renderOrder={6}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPlatform(platform);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          document.body.style.cursor = 'auto';
        }}
      >
        <planeGeometry args={[2.14, 0.41]} />
        <meshBasicMaterial
          map={plaqueTex}
          transparent
          opacity={platformDimmed ? 0.36 : 0.98}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}

export function LlmReactorDomeUnit({
  reactor,
  theme,
  filterMode,
  isSelected,
  isDimmed,
  paused,
  reducedMotion,
  onSelectReactor,
  onHover,
}: {
  reactor: AccelPlatform3D;
  theme: CampusThemePalette;
  filterMode: FilterMode;
  isSelected: boolean;
  isDimmed: boolean;
  paused: boolean;
  reducedMotion: boolean;
  onSelectReactor: (reactor: AccelPlatform3D) => void;
  onHover: (info: HoverBadgeInfo) => void;
}) {
  const gltf = useGLTF(GLB_PATHS.llmReactorDome);
  const stanchionGltf = useGLTF(GLB_PATHS.museumStanchionRing);
  const [hovered, setHovered] = useState(false);
  const dim = isDimmed || filterMode !== 'all';
  const isDark = theme.mode === 'dark';

  const { scene, stanchionsScene, coreNode, outerRing, innerRing } = useMemo(() => {
    const cloned = cloneSceneWithShadows(gltf.scene, { dimFactor: dim ? 0.36 : 1 });
    const stanchions = cloneSceneWithShadows(stanchionGltf.scene, { dimFactor: dim ? 0.36 : 1 });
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
      stanchionsScene: stanchions,
      coreNode: c as THREE.Object3D | null,
      outerRing: rOut as THREE.Object3D | null,
      innerRing: rIn as THREE.Object3D | null,
    };
  }, [gltf.scene, stanchionGltf.scene, dim]);

  const wave1Ref = useRef<THREE.Mesh>(null);
  const wave2Ref = useRef<THREE.Mesh>(null);
  const tokenRefs = useRef<Array<THREE.Mesh | null>>([]);

  useOutlineTarget(`reactor:${reactor.nodeId}`, hovered || isSelected, scene);

  const isServing = reactor.ok && reactor.serviceCards > 0;
  const isActivelyInferring = isServing && reactor.avgUtilPct > 6;

  const plaqueTitle = useMemo(
    () => reactor.serviceSummary.split(' · ')[0]?.trim() || reactor.serviceSummary,
    [reactor.serviceSummary],
  );
  const plaquePortSuffix = useMemo(() => {
    const m = reactor.serviceSummary.match(/\(:(\d+)\)/);
    return m ? ` (:${m[1]})` : '';
  }, [reactor.serviceSummary]);

  const plaqueTex = useMemo(
    () =>
      createNodePlaqueTexture(
        plaqueTitle,
        isServing ? theme.serviceColor : '#64748b',
        theme,
        isServing ? `常驻 ${reactor.serviceCards}卡${plaquePortSuffix} · 算力 ${reactor.avgUtilPct}%` : '当前无常驻服务',
      ),
    [plaqueTitle, plaquePortSuffix, reactor.serviceCards, reactor.avgUtilPct, isServing, theme],
  );

  useEffect(() => {
    return () => {
      plaqueTex.dispose();
    };
  }, [plaqueTex]);

  const tokenHdrColor = useMemo(
    () => new THREE.Color(theme.serviceGlow).multiplyScalar(isDark ? 1.65 : 1.32),
    [theme.serviceGlow, isDark],
  );

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const t = clock.getElapsedTime();

    if (!isServing) {
      [wave1Ref.current, wave2Ref.current, ...tokenRefs.current].forEach((m) => {
        if (m) m.visible = false;
      });
      return;
    }

    if (!paused && !reducedMotion) {
      const utilNorm = reactor.avgUtilPct / 100;
      const speedFactor = isActivelyInferring ? 0.45 + utilNorm * 2.15 : 0.20;
      if (coreNode) {
        coreNode.rotation.y += dt * 1.15 * speedFactor;
        coreNode.rotation.x += dt * 0.55 * speedFactor;
        coreNode.position.y = 1.00 + Math.sin(t * (isActivelyInferring ? 2.2 : 1.1)) * 0.045;
      }
      if (outerRing) {
        outerRing.rotation.z += dt * 0.85 * speedFactor;
        outerRing.rotation.y -= dt * 0.45 * speedFactor;
      }
      if (innerRing) {
        innerRing.rotation.x -= dt * 1.3 * speedFactor;
        innerRing.rotation.y += dt * 0.72 * speedFactor;
      }
      const waveRate = isActivelyInferring ? 0.26 + utilNorm * 0.46 : 0.14;
      [wave1Ref.current, wave2Ref.current].forEach((mesh, idx) => {
        if (!mesh) return;
        mesh.visible = true;
        const phase = (t * waveRate + idx * 0.5) % 1.0;
        const s = 0.65 + phase * 1.18;
        mesh.scale.set(s, s, 1);
        const peakOp = dim ? 0.08 : isActivelyInferring ? 0.44 : 0.16;
        (mesh.material as THREE.MeshBasicMaterial).opacity = (1 - phase) * peakOp;
      });
      tokenRefs.current.forEach((m, idx) => {
        if (!m) return;
        if (!isActivelyInferring) {
          m.visible = false;
          return;
        }
        m.visible = true;
        const p = (t * (0.28 + utilNorm * 0.34) + idx * 0.25) % 1;
        const ang = idx * 1.57 + t * 0.8;
        m.position.set(Math.cos(ang) * (0.25 + p * 0.3), 1.35 + p * 1.05, Math.sin(ang) * (0.25 + p * 0.3));
        m.scale.setScalar((1 - p) * 0.062 + 0.02);
        (m.material as THREE.MeshBasicMaterial).opacity = (1 - p) * (dim ? 0.12 : 0.88);
      });
    }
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
        setHovered(true);
        document.body.style.cursor = 'pointer';
        onHover({
          title: `${reactor.nodeId} · 大模型推理网关`,
          detail: `${reactor.serviceSummary} · 权重常驻显存 (${Math.round(reactor.totalVramGib)} GiB) · 内网 API 直连 (无共享盘读写) · 实时算力 ${reactor.avgUtilPct}%`,
          accent: theme.serviceColor,
        });
      }}
      onPointerOut={() => {
        setHovered(false);
        document.body.style.cursor = 'auto';
        onHover(null);
      }}
    >
      <primitive object={scene} />
      {/* Two Point Museum Ceremonial Brass Stanchions, Velvet Ropes & Angled Exhibit Lectern */}
      <primitive object={stanchionsScene} position={[0, 0.02, 0]} />

      {/* Hero Physical Refractive Crystal Observatory Dome (<MeshTransmissionMaterial>) */}
      <mesh position={[0, 0.27, 0]}>
        <sphereGeometry args={[1.045, 40, 26, 0, Math.PI * 2, 0, Math.PI * 0.52]} />
        <MeshTransmissionMaterial
          samples={6}
          resolution={512}
          transmission={1}
          thickness={0.54}
          roughness={0.07}
          ior={1.48}
          chromaticAberration={0.028}
          anisotropicBlur={0.08}
          clearcoat={1}
          clearcoatRoughness={0.07}
          attenuationColor={theme.domeAttenuation}
          attenuationDistance={1.9}
          color="#ffffff"
          envMapIntensity={dim ? 0.5 : 1.95}
        />
      </mesh>

      {/* Ultra-Slender Meridian Crystal Ribs Framing the Observatory Hemisphere */}
      {[0, Math.PI / 3, (Math.PI * 2) / 3].map((rotY, idx) => (
        <mesh key={idx} position={[0, 0.27, 0]} rotation={[0, rotY, 0]} renderOrder={4}>
          <torusGeometry args={[1.052, 0.0085, 8, 44, Math.PI]} />
          <meshBasicMaterial
            color={theme.glassRimColor}
            transparent
            opacity={dim ? 0.12 : isDark ? 0.42 : 0.55}
            depthWrite={false}
          />
        </mesh>
      ))}

      {/* Expanding API Inference Pulse Rings */}
      <mesh ref={wave1Ref} position={[0, 0.036, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.94, 1.02, 36]} />
        <meshBasicMaterial
          color={tokenHdrColor}
          toneMapped={false}
          transparent
          opacity={0.4}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <mesh ref={wave2Ref} position={[0, 0.036, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.94, 1.02, 36]} />
        <meshBasicMaterial
          color={tokenHdrColor}
          toneMapped={false}
          transparent
          opacity={0.4}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>

      {/* Floating HDR Token Particles */}
      {[0, 1, 2, 3].map((idx) => (
        <mesh
          key={idx}
          ref={(el) => {
            tokenRefs.current[idx] = el;
          }}
        >
          <octahedronGeometry args={[1, 0]} />
          <meshBasicMaterial color={tokenHdrColor} toneMapped={false} transparent opacity={0.8} depthWrite={false} />
        </mesh>
      ))}

      {/* Selected Base Ring */}
      {isSelected && (
        <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[1.38, 1.48, 36]} />
          <meshBasicMaterial color="#facc15" toneMapped={false} side={THREE.DoubleSide} />
        </mesh>
      )}

      {/* Slim Floating Frosted-Acrylic Apron Plaque */}
      <mesh position={[0, 0.17, 1.62]} rotation={[-0.68, 0, 0]} renderOrder={6}>
        <planeGeometry args={[2.22, 0.43]} />
        <meshBasicMaterial map={plaqueTex} transparent opacity={dim ? 0.36 : 0.98} depthWrite={false} />
      </mesh>
    </group>
  );
}
