import { useEffect, useMemo, useRef, useState } from 'react';
import { RoundedBox, useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { soundFx } from '../audio/soundFx';
import { createNodePlaqueTexture } from '../scene/signage';
import { getLoadHeatColor, type CampusThemePalette } from '../scene/themePalette';
import type { ColorMode, CpuNode3D, FilterMode, HoverBadgeInfo } from '../types';
import { GLB_PATHS, cloneSceneWithShadows } from './glbRegistry';

function BigMemTowerUnit({
  node,
  theme,
  colorMode,
  isSelected,
  isDimmed,
  paused,
  reducedMotion,
  onSelectCpuNode,
  onHover,
}: {
  node: CpuNode3D;
  theme: CampusThemePalette;
  colorMode: ColorMode;
  isSelected: boolean;
  isDimmed: boolean;
  paused: boolean;
  reducedMotion: boolean;
  onSelectCpuNode: (n: CpuNode3D) => void;
  onHover: (info: HoverBadgeInfo) => void;
}) {
  const gltf = useGLTF(GLB_PATHS.bigmemTower);
  const [hovered, setHovered] = useState(false);

  const { scene, fanL, fanR } = useMemo(() => {
    const cloned = cloneSceneWithShadows(gltf.scene, { dimFactor: isDimmed ? 0.34 : 1 });
    let fl: THREE.Object3D | null = null;
    let fr: THREE.Object3D | null = null;
    cloned.traverse((o) => {
      if (o.name === 'FanL') fl = o;
      else if (o.name === 'FanR') fr = o;
    });
    return {
      scene: cloned,
      fanL: fl as THREE.Object3D | null,
      fanR: fr as THREE.Object3D | null,
    };
  }, [gltf.scene, isDimmed]);

  const bubbleRefs = useRef<Array<THREE.Mesh | null>>([]);

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    if (!paused && !reducedMotion && node.ok) {
      const speed = 1.6 + (node.cpuUtilPct / 100) * 11.0;
      if (fanL) fanL.rotation.y += dt * speed;
      if (fanR) fanR.rotation.y -= dt * speed;

      const t = clock.getElapsedTime();
      bubbleRefs.current.forEach((m, i) => {
        if (!m) return;
        const p = (t * (0.45 + (node.cpuUtilPct / 100) * 0.5) + i * 0.33) % 1;
        m.position.y = 0.24 + p * 1.18;
      });
    }
  });

  // Build stacked per-user resource slices inside the open glass showcase bay (Y: 0.20 -> 1.44, max H = 1.24)
  const slices = useMemo(() => {
    const maxH = 1.20;
    const out: Array<{ key: string; yCenter: number; h: number; color: string }> = [];
    let cursor = 0.20;
    if (colorMode === 'owner' && node.topUsers.length > 0) {
      node.topUsers.forEach((u) => {
        const h = Math.max(0.08, Math.min(maxH - (cursor - 0.20), u.shareRatio * maxH));
        if (h > 0.04) {
          out.push({ key: u.userKey, yCenter: cursor + h / 2, h: h - 0.02, color: u.colorHex });
          cursor += h;
        }
      });
    } else if (node.coreRatio > 0.03) {
      const h = Math.max(0.10, Math.min(maxH, node.coreRatio * maxH));
      out.push({ key: 'load', yCenter: cursor + h / 2, h, color: getLoadHeatColor(node.cpuUtilPct) });
      cursor += h;
    }
    const freeH = 0.20 + maxH - cursor;
    if (freeH > 0.06) {
      out.push({ key: 'free', yCenter: cursor + freeH / 2, h: freeH - 0.02, color: theme.freeColor });
    }
    return out;
  }, [colorMode, node.topUsers, node.coreRatio, node.cpuUtilPct, theme.freeColor]);

  const plaqueTex = useMemo(
    () =>
      createNodePlaqueTexture(
        node.nodeId,
        node.freeCores >= 32 ? theme.freeColor : theme.serviceColor,
        theme,
        `空 ${node.freeCores} 核 · ${Math.round(node.memRatio * 100)}% 内存`,
      ),
    [node.nodeId, node.freeCores, node.memRatio, theme],
  );

  useEffect(() => {
    return () => {
      plaqueTex.dispose();
    };
  }, [plaqueTex]);

  return (
    <group
      position={node.position}
      onClick={(e) => {
        e.stopPropagation();
        onSelectCpuNode(node);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        soundFx.playHoverTick();
        setHovered(true);
        document.body.style.cursor = 'pointer';
        onHover({
          title: node.nodeId,
          detail: `空闲 ${node.freeCores}/${node.totalCores} 核 · 内存 ${Math.round(node.memUsedGib)}/${Math.round(node.memTotalGib)}G${node.topUsers[0] ? ` · 主占 ${node.topUsers[0].displayName}` : ''}`,
          accent: node.topUsers[0]?.colorHex || theme.serviceColor,
        });
      }}
      onPointerOut={() => {
        setHovered(false);
        document.body.style.cursor = 'auto';
        onHover(null);
      }}
    >
      <primitive object={scene} />

      {/* Per-User Colored Stacked Resource Blocks Inside Open Showcase Bay */}
      {slices.map((sl) => (
        <RoundedBox
          key={sl.key}
          args={[0.64, sl.h, 0.28]}
          radius={0.022}
          smoothness={2}
          position={[0, sl.yCenter, 0.20]}
        >
          <meshStandardMaterial
            color={sl.color}
            emissive={sl.color}
            emissiveIntensity={
              isDimmed
                ? 0.1
                : sl.key === 'free'
                  ? 0.22
                  : theme.mode === 'dark'
                    ? 0.85
                    : 0.42
            }
            roughness={0.28}
            transparent={sl.key === 'free' || isDimmed}
            opacity={isDimmed ? 0.28 : sl.key === 'free' ? 0.34 : 0.94}
          />
        </RoundedBox>
      ))}

      {/* Rising Coolant Pipe Micro-Bubbles */}
      {[0, 1, 2].map((bi) => (
        <mesh
          key={bi}
          ref={(el) => {
            bubbleRefs.current[bi] = el;
          }}
          position={[-0.39, 0.4 + bi * 0.3, 0.37]}
        >
          <sphereGeometry args={[0.024, 8, 8]} />
          <meshBasicMaterial color={theme.serviceGlow} transparent opacity={isDimmed ? 0.15 : 0.8} />
        </mesh>
      ))}

      {/* Front Glass Facade Tint */}
      <mesh position={[0, 0.82, 0.35]}>
        <planeGeometry args={[0.72, 1.24]} />
        <meshPhysicalMaterial
          color="#e0f2fe"
          transparent
          opacity={isDimmed ? 0.04 : 0.09}
          roughness={0.05}
          clearcoat={1}
          clearcoatRoughness={0.04}
          envMapIntensity={1.45}
          depthWrite={false}
        />
      </mesh>

      {(isSelected || hovered) && (
        <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.66, 0.76, 28]} />
          <meshBasicMaterial color={isSelected ? '#facc15' : theme.serviceColor} side={THREE.DoubleSide} />
        </mesh>
      )}

      {/* Physical Tilted Plaque */}
      <group position={[0, 0.22, 0.68]} rotation={[-0.72, 0, 0]}>
        <mesh castShadow>
          <boxGeometry args={[1.66, 0.39, 0.04]} />
          <meshStandardMaterial color={isSelected ? '#facc15' : theme.plaqueBorder} roughness={0.45} />
        </mesh>
        <mesh position={[0, 0, 0.023]}>
          <planeGeometry args={[1.58, 0.35]} />
          <meshBasicMaterial map={plaqueTex} transparent opacity={isDimmed ? 0.4 : 1} />
        </mesh>
      </group>
    </group>
  );
}

function CpuBladeRackUnit({
  node,
  theme,
  colorMode,
  isSelected,
  isDimmed,
  paused,
  reducedMotion,
  onSelectCpuNode,
  onHover,
}: {
  node: CpuNode3D;
  theme: CampusThemePalette;
  colorMode: ColorMode;
  isSelected: boolean;
  isDimmed: boolean;
  paused: boolean;
  reducedMotion: boolean;
  onSelectCpuNode: (n: CpuNode3D) => void;
  onHover: (info: HoverBadgeInfo) => void;
}) {
  const gltf = useGLTF(GLB_PATHS.cpuBladeRack);
  const [hovered, setHovered] = useState(false);

  const { scene, fanNode } = useMemo(() => {
    const cloned = cloneSceneWithShadows(gltf.scene, { dimFactor: isDimmed ? 0.34 : 1 });
    let fn: THREE.Object3D | null = null;
    cloned.traverse((o) => {
      if (o.name === 'RackFan') fn = o;
    });
    return { scene: cloned, fanNode: fn as THREE.Object3D | null };
  }, [gltf.scene, isDimmed]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    if (fanNode && node.ok && !paused && !reducedMotion) {
      fanNode.rotation.y += dt * (1.2 + (node.cpuUtilPct / 100) * 10.5);
    }
  });

  // Paint the 8 horizontal LED sleds by owner share ratios (or load heatmap)
  const bladeColors = useMemo(() => {
    if (!node.ok) return Array(8).fill('#ef4444') as string[];
    const busyCount = Math.round(node.coreRatio * 8);
    if (colorMode === 'load') {
      const heat = getLoadHeatColor(node.cpuUtilPct);
      return Array.from({ length: 8 }, (_, i) => (i < busyCount ? heat : theme.freeColor));
    }
    const colors: string[] = [];
    for (const u of node.topUsers) {
      const segs = Math.max(1, Math.round(u.shareRatio * 8));
      for (let s = 0; s < segs && colors.length < busyCount; s += 1) {
        colors.push(u.colorHex);
      }
    }
    while (colors.length < busyCount) colors.push(theme.serviceColor);
    while (colors.length < 8) colors.push(theme.freeColor);
    return colors.slice(0, 8);
  }, [node.ok, node.coreRatio, node.cpuUtilPct, node.topUsers, colorMode, theme]);

  return (
    <group
      position={node.position}
      onClick={(e) => {
        e.stopPropagation();
        onSelectCpuNode(node);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        soundFx.playHoverTick();
        setHovered(true);
        document.body.style.cursor = 'pointer';
        onHover({
          title: node.nodeId,
          detail: `空闲 ${node.freeCores}/${node.totalCores} 核 · 负载 ${Math.round(node.cpuUtilPct)}%`,
          accent: bladeColors[0] || theme.freeColor,
        });
      }}
      onPointerOut={() => {
        setHovered(false);
        document.body.style.cursor = 'auto';
        onHover(null);
      }}
    >
      <primitive object={scene} />

      {bladeColors.map((barColor, bi) => {
        const by = 0.22 + bi * 0.132;
        const isFree = barColor === theme.freeColor;
        return (
          <mesh key={bi} position={[0.04, by, 0.365]}>
            <boxGeometry args={[0.48, 0.048, 0.025]} />
            <meshStandardMaterial
              color={barColor}
              emissive={barColor}
              emissiveIntensity={isDimmed ? 0.1 : isFree ? 0.35 : theme.mode === 'dark' ? 1.1 : 0.58}
              transparent={isDimmed}
              opacity={isDimmed ? 0.3 : 0.96}
            />
          </mesh>
        );
      })}

      {(isSelected || hovered) && (
        <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.52, 0.62, 24]} />
          <meshBasicMaterial color={isSelected ? '#facc15' : theme.serviceColor} side={THREE.DoubleSide} />
        </mesh>
      )}
    </group>
  );
}

export function CpuNodeUnit({
  node,
  theme,
  colorMode,
  filterMode,
  isSelected,
  focusedUserKey,
  paused,
  reducedMotion,
  onSelectCpuNode,
  onHover,
}: {
  node: CpuNode3D;
  theme: CampusThemePalette;
  colorMode: ColorMode;
  filterMode: FilterMode;
  isSelected: boolean;
  focusedUserKey: string | null;
  paused: boolean;
  reducedMotion: boolean;
  onSelectCpuNode: (node: CpuNode3D) => void;
  onHover: (info: HoverBadgeInfo) => void;
}) {
  const userMatches = !focusedUserKey || node.topUsers.some((u) => u.userKey === focusedUserKey);
  const filterMatches = filterMode === 'all' || (filterMode === 'free' && node.freeCores >= 16);
  const isDimmed = !userMatches || !filterMatches;

  if (node.archetype === 'bigmem') {
    return (
      <BigMemTowerUnit
        node={node}
        theme={theme}
        colorMode={colorMode}
        isSelected={isSelected}
        isDimmed={isDimmed}
        paused={paused}
        reducedMotion={reducedMotion}
        onSelectCpuNode={onSelectCpuNode}
        onHover={onHover}
      />
    );
  }
  return (
    <CpuBladeRackUnit
      node={node}
      theme={theme}
      colorMode={colorMode}
      isSelected={isSelected}
      isDimmed={isDimmed}
      paused={paused}
      reducedMotion={reducedMotion}
      onSelectCpuNode={onSelectCpuNode}
      onHover={onHover}
    />
  );
}

export function SlurmWaitingLounge({
  position,
  runningJobs,
  pendingJobs,
  freeTargets,
  theme,
  paused,
  reducedMotion,
}: {
  position: [number, number, number];
  runningJobs: number;
  pendingJobs: number;
  freeTargets: Array<{ label: string; pos: [number, number, number] }>;
  theme: CampusThemePalette;
  paused: boolean;
  reducedMotion: boolean;
}) {
  const arrowRef = useRef<THREE.Group>(null);
  const signTex = useMemo(
    () =>
      createNodePlaqueTexture(
        'Slurm 候车亭',
        pendingJobs > 0 ? theme.holdColor : theme.freeColor,
        theme,
        `运行 ${runningJobs} · 排队 ${pendingJobs}`,
      ),
    [runningJobs, pendingJobs, theme],
  );

  useEffect(() => {
    return () => {
      signTex.dispose();
    };
  }, [signTex]);

  useFrame(({ clock }) => {
    if (arrowRef.current && !paused && !reducedMotion) {
      arrowRef.current.position.x = 1.62 + Math.sin(clock.getElapsedTime() * 3.2) * 0.14;
    }
  });

  return (
    <group position={position}>
      {/* Cozy Campus Shuttle Pavilion Platform */}
      <RoundedBox args={[2.45, 0.08, 1.15]} radius={0.05} smoothness={2} position={[0, 0.04, 0]} receiveShadow>
        <meshStandardMaterial color={theme.deckTop} roughness={0.58} />
      </RoundedBox>
      {/* Back shelter pillars & sloped roof canopy */}
      {[-0.95, 0.95].map((px) => (
        <mesh key={px} position={[px, 0.62, -0.38]} castShadow>
          <cylinderGeometry args={[0.04, 0.045, 1.14, 12]} />
          <meshStandardMaterial color={theme.windowFrame} roughness={0.44} />
        </mesh>
      ))}
      <RoundedBox args={[2.35, 0.09, 0.85]} radius={0.03} smoothness={2} position={[0, 1.22, -0.22]} rotation={[0.14, 0, 0]} castShadow>
        <meshStandardMaterial color={theme.windowFrame} roughness={0.48} />
      </RoundedBox>
      {/* Oak waiting bench */}
      <RoundedBox args={[1.6, 0.07, 0.30]} radius={0.02} smoothness={2} position={[0, 0.28, -0.32]} castShadow>
        <meshStandardMaterial color={theme.oakRim} roughness={0.56} />
      </RoundedBox>

      {/* Physical Departure Sign Board mounted cleanly on canopy (zero black box border) */}
      <mesh position={[0, 1.39, 0.23]} rotation={[-0.22, 0, 0]}>
        <planeGeometry args={[1.82, 0.42]} />
        <meshBasicMaterial map={signTex} transparent />
      </mesh>

      {/* Pulsing Mint Guide Arrow pointing to free GPU bays */}
      {freeTargets.length > 0 && (
        <group ref={arrowRef} position={[1.62, 0.06, -0.05]}>
          <mesh rotation={[-Math.PI / 2, 0, -Math.PI / 2]}>
            <coneGeometry args={[0.18, 0.38, 3]} />
            <meshBasicMaterial color={theme.freeColor} transparent opacity={0.9} />
          </mesh>
        </group>
      )}
    </group>
  );
}
