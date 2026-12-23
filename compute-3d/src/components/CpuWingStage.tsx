import { useEffect, useMemo, useRef, useState } from 'react';
import { RoundedBox, useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { soundFx } from '../audio/soundFx';
import { QuartzGlassPane, useOutlineTarget } from '../scene/OpticalMaterials';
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
  const isDark = theme.mode === 'dark';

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

  useOutlineTarget(`cpu:${node.nodeId}`, hovered || isSelected, scene);

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    if (!paused && !reducedMotion && node.ok) {
      const speed = node.cpuUtilPct < 3 ? 0 : 1.0 + (node.cpuUtilPct / 100) * 11.2;
      if (fanL && speed > 0) fanL.rotation.y += dt * speed;
      if (fanR && speed > 0) fanR.rotation.y -= dt * speed;

      if (node.cpuUtilPct >= 8) {
        const t = clock.getElapsedTime();
        bubbleRefs.current.forEach((m, i) => {
          if (!m) return;
          const p = (t * (0.35 + (node.cpuUtilPct / 100) * 0.55) + i * 0.33) % 1;
          m.position.y = 0.24 + p * 1.18;
        });
      }
    }
  });

  const slices = useMemo(() => {
    const maxH = 1.20;
    const out: Array<{ key: string; yCenter: number; h: number; color: string; coreHdr: THREE.Color }> = [];
    let cursor = 0.20;
    const makeHdr = (hex: string, free: boolean) =>
      new THREE.Color(hex)
        .lerp(new THREE.Color('#ffffff'), isDark ? 0.40 : 0.18)
        .multiplyScalar(isDimmed ? 0.45 : free ? 1.02 : isDark ? 1.62 : 1.20);

    if (colorMode === 'owner' && node.topUsers.length > 0) {
      node.topUsers.forEach((u) => {
        const h = Math.max(0.08, Math.min(maxH - (cursor - 0.20), u.shareRatio * maxH));
        if (h > 0.04) {
          out.push({
            key: u.userKey,
            yCenter: cursor + h / 2,
            h: h - 0.022,
            color: u.colorHex,
            coreHdr: makeHdr(u.colorHex, false),
          });
          cursor += h;
        }
      });
    } else if (node.coreRatio > 0.03) {
      const h = Math.max(0.10, Math.min(maxH, node.coreRatio * maxH));
      const heat = getLoadHeatColor(node.cpuUtilPct);
      out.push({
        key: 'load',
        yCenter: cursor + h / 2,
        h,
        color: heat,
        coreHdr: makeHdr(heat, false),
      });
      cursor += h;
    }
    const freeH = 0.20 + maxH - cursor;
    if (freeH > 0.06) {
      out.push({
        key: 'free',
        yCenter: cursor + freeH / 2,
        h: freeH - 0.022,
        color: theme.freeColor,
        coreHdr: makeHdr(theme.freeColor, true),
      });
    }
    return out;
  }, [colorMode, node.topUsers, node.coreRatio, node.cpuUtilPct, theme.freeColor, isDimmed, isDark]);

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

      {/* Translucent Jewel-Prism Per-User Memory Layers + Glowing Inner Core Bar */}
      {slices.map((sl) => {
        const isFree = sl.key === 'free';
        return (
          <group key={sl.key} position={[0, sl.yCenter, 0.20]}>
            {/* Inner luminous energy core bar */}
            {!isFree && (
              <mesh renderOrder={1}>
                <boxGeometry args={[0.46, Math.max(0.025, sl.h * 0.56), 0.11]} />
                <meshBasicMaterial
                  color={sl.coreHdr}
                  toneMapped={false}
                  transparent
                  opacity={isDimmed ? 0.22 : 0.88}
                />
              </mesh>
            )}
            {/* Outer translucent acrylic prism */}
            <RoundedBox args={[0.64, sl.h, 0.28]} radius={0.024} smoothness={2} renderOrder={2}>
              <meshPhysicalMaterial
                color={sl.color}
                roughness={0.08}
                clearcoat={0.9}
                clearcoatRoughness={0.05}
                transparent
                opacity={isDimmed ? 0.20 : isFree ? 0.28 : isDark ? 0.64 : 0.74}
                depthWrite={false}
              />
            </RoundedBox>
            {/* Top prism bevel catchlight */}
            <mesh position={[0, sl.h * 0.5 - 0.004, 0.138]} renderOrder={3}>
              <planeGeometry args={[0.60, 0.014]} />
              <meshBasicMaterial
                color={sl.coreHdr}
                toneMapped={false}
                transparent
                opacity={isDimmed ? 0.18 : 0.85}
                depthWrite={false}
              />
            </mesh>
          </group>
        );
      })}

      {/* Rising Coolant Pipe Micro-Bubbles (Strictly active when node CPU load >= 8%) */}
      {node.ok && node.cpuUtilPct >= 8 && [0, 1, 2].map((bi) => (
        <mesh
          key={bi}
          ref={(el) => {
            bubbleRefs.current[bi] = el;
          }}
          position={[-0.39, 0.4 + bi * 0.3, 0.37]}
        >
          <sphereGeometry args={[0.024, 8, 8]} />
          <meshBasicMaterial
            color={theme.serviceGlow}
            toneMapped={false}
            transparent
            opacity={isDimmed ? 0.15 : 0.85}
          />
        </mesh>
      ))}

      {/* Optical Quartz Showcase Window Pane */}
      <QuartzGlassPane width={0.72} height={1.24} position={[0, 0.82, 0.355]} theme={theme} isDimmed={isDimmed} />

      {(isSelected || hovered) && (
        <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.66, 0.76, 28]} />
          <meshBasicMaterial color={isSelected ? '#facc15' : theme.serviceColor} toneMapped={false} side={THREE.DoubleSide} />
        </mesh>
      )}

      {/* Slim Floating Frosted-Acrylic Apron Plaque (Zero Solid Shadow Box!) */}
      <mesh position={[0, 0.155, 0.72]} rotation={[-0.68, 0, 0]} renderOrder={6}>
        <planeGeometry args={[1.72, 0.33]} />
        <meshBasicMaterial map={plaqueTex} transparent opacity={isDimmed ? 0.36 : 0.98} depthWrite={false} />
      </mesh>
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
  const isDark = theme.mode === 'dark';

  const { scene, fanNode } = useMemo(() => {
    const cloned = cloneSceneWithShadows(gltf.scene, { dimFactor: isDimmed ? 0.34 : 1 });
    let fn: THREE.Object3D | null = null;
    cloned.traverse((o) => {
      if (o.name === 'RackFan') fn = o;
    });
    return { scene: cloned, fanNode: fn as THREE.Object3D | null };
  }, [gltf.scene, isDimmed]);

  useOutlineTarget(`cpu:${node.nodeId}`, hovered || isSelected, scene);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    if (fanNode && node.ok && !paused && !reducedMotion && node.cpuUtilPct >= 3) {
      fanNode.rotation.y += dt * (1.0 + (node.cpuUtilPct / 100) * 10.5);
    }
  });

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
        const hdrCol = new THREE.Color(barColor)
          .lerp(new THREE.Color('#ffffff'), 0.28)
          .multiplyScalar(isDimmed ? 0.5 : isFree ? 1.0 : isDark ? 1.48 : 1.25);
        return (
          <mesh key={bi} position={[0.04, by, 0.365]}>
            <boxGeometry args={[0.48, 0.044, 0.022]} />
            <meshBasicMaterial
              color={hdrCol}
              toneMapped={isFree}
              transparent
              opacity={isDimmed ? 0.28 : isFree ? 0.52 : 0.94}
            />
          </mesh>
        );
      })}

      {(isSelected || hovered) && (
        <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.52, 0.62, 24]} />
          <meshBasicMaterial color={isSelected ? '#facc15' : theme.serviceColor} toneMapped={false} side={THREE.DoubleSide} />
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
  queueBreakdownText,
  theme,
  onHover,
}: {
  position: [number, number, number];
  runningJobs: number;
  pendingJobs: number;
  queueBreakdownText: string;
  theme: CampusThemePalette;
  onHover: (info: HoverBadgeInfo) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const isDark = theme.mode === 'dark';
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

  return (
    <group
      position={position}
      onPointerOver={(e) => {
        e.stopPropagation();
        soundFx.playHoverTick();
        setHovered(true);
        onHover({
          title: `Slurm 作业调度亭 · 运行 ${runningJobs} / 排队 ${pendingJobs}`,
          detail: queueBreakdownText || (pendingJobs > 0 ? `当前共有 ${pendingJobs} 个作业等待资源分配` : '全部计算队列通畅，无排队积压'),
          accent: pendingJobs > 0 ? theme.holdColor : theme.freeColor,
        });
      }}
      onPointerOut={() => {
        setHovered(false);
        onHover(null);
      }}
    >
      {/* Two-Point Campus Warm Cream & Honey-Oak Pergola Platform */}
      <RoundedBox args={[2.48, 0.068, 1.18]} radius={0.04} smoothness={3} position={[0, 0.034, 0]} receiveShadow>
        <meshStandardMaterial color={theme.deckTop} roughness={0.56} />
      </RoundedBox>
      <RoundedBox args={[2.54, 0.028, 1.24]} radius={0.02} smoothness={2} position={[0, 0.015, 0]}>
        <meshStandardMaterial color={theme.wallCap} roughness={0.52} />
      </RoundedBox>

      {/* Warm Honey-Oak Timber Posts & Brass Footings */}
      {[-0.96, 0.96].map((px) => (
        <group key={px} position={[px, 0, -0.38]}>
          <mesh position={[0, 0.08, 0]}>
            <cylinderGeometry args={[0.046, 0.052, 0.08, 14]} />
            <meshStandardMaterial color={theme.brassAccent} roughness={0.24} metalness={0.85} />
          </mesh>
          <RoundedBox args={[0.075, 1.12, 0.075]} radius={0.018} smoothness={2} position={[0, 0.64, 0]} castShadow>
            <meshStandardMaterial color={theme.wallCap} roughness={0.52} />
          </RoundedBox>
        </group>
      ))}

      {/* Timber Cross-Beam & Warm Skylight Pergola Canopy */}
      <RoundedBox args={[2.32, 0.065, 0.08]} radius={0.018} smoothness={2} position={[0, 1.18, -0.38]} castShadow>
        <meshStandardMaterial color={theme.wallCap} roughness={0.52} />
      </RoundedBox>
      <RoundedBox
        args={[2.38, 0.048, 0.92]}
        radius={0.024}
        smoothness={3}
        position={[0, 1.24, -0.20]}
        rotation={[0.12, 0, 0]}
        renderOrder={3}
      >
        <meshPhysicalMaterial
          color={isDark ? theme.glassTint : '#fff7e6'}
          transparent
          opacity={isDark ? 0.34 : 0.50}
          roughness={0.08}
          clearcoat={1}
          envMapIntensity={1.8}
          depthWrite={false}
        />
      </RoundedBox>
      {/* Timber Pergola Rafters */}
      {[-0.84, -0.28, 0.28, 0.84].map((rx) => (
        <RoundedBox
          key={rx}
          args={[0.042, 0.038, 0.90]}
          radius={0.01}
          smoothness={2}
          position={[rx, 1.21, -0.20]}
          rotation={[0.12, 0, 0]}
          castShadow
        >
          <meshStandardMaterial color={theme.wallCap} roughness={0.52} />
        </RoundedBox>
      ))}

      {/* Cozy Upholstered Two-Point Campus Waiting Sofa Bench (Honey-Oak Frame + Sage Cushion) */}
      <group position={[0, 0, -0.32]}>
        {[-0.62, 0.62].map((lx) => (
          <RoundedBox key={lx} args={[0.06, 0.24, 0.28]} radius={0.016} smoothness={2} position={[lx, 0.14, 0]} castShadow>
            <meshStandardMaterial color={theme.wallCap} roughness={0.54} />
          </RoundedBox>
        ))}
        <RoundedBox args={[1.62, 0.045, 0.32]} radius={0.018} smoothness={2} position={[0, 0.25, 0]} castShadow>
          <meshStandardMaterial color={theme.wallCap} roughness={0.52} />
        </RoundedBox>
        <RoundedBox args={[1.54, 0.062, 0.28]} radius={0.026} smoothness={3} position={[0, 0.30, 0.01]} castShadow>
          <meshStandardMaterial color={isDark ? '#2d6352' : '#5e9b7b'} roughness={0.76} />
        </RoundedBox>
        <RoundedBox args={[1.54, 0.16, 0.055]} radius={0.022} smoothness={3} position={[0, 0.42, -0.12]} rotation={[-0.10, 0, 0]} castShadow>
          <meshStandardMaterial color={isDark ? '#2d6352' : '#5e9b7b'} roughness={0.76} />
        </RoundedBox>
      </group>

      {/* Translucent Warm Ivory Frosted Departure Sign */}
      <mesh position={[0, 1.40, 0.22]} rotation={[-0.26, 0, 0]} renderOrder={6}>
        <planeGeometry args={[1.72, 0.34]} />
        <meshBasicMaterial map={signTex} transparent depthWrite={false} />
      </mesh>

      {hovered && (
        <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[1.28, 1.38, 32]} />
          <meshBasicMaterial
            color={pendingJobs > 0 ? theme.holdColor : theme.freeColor}
            toneMapped={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}
    </group>
  );
}
