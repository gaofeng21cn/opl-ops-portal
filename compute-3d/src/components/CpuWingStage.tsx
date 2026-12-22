import { SceneHtml } from './SceneHtml';
import { useMemo, useRef, useState } from 'react';
import { RoundedBox, useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { CpuBladeGroupSummary3D, CpuNode3D, FilterMode, ThemeMode } from '../types';
import { fmtCompactGib } from '../data/adapter';
import { GLB_PATHS, cloneSceneWithShadows } from './glbRegistry';

interface CpuNodeUnitProps {
  node: CpuNode3D;
  index: number;
  theme: ThemeMode;
  filterMode: FilterMode;
  isSelected: boolean;
  focusedUserKey: string | null;
  onSelectCpuNode: (node: CpuNode3D) => void;
}

function BigMemTowerUnit({
  node,
  index,
  theme,
  isSelected,
  isDimmed,
  onSelectCpuNode,
}: {
  node: CpuNode3D;
  index: number;
  theme: ThemeMode;
  isSelected: boolean;
  isDimmed: boolean;
  onSelectCpuNode: (n: CpuNode3D) => void;
}) {
  const gltf = useGLTF(GLB_PATHS.bigmemTower);
  const [hovered, setHovered] = useState(false);

  const { scene, fanL, fanR } = useMemo(() => {
    const cloned = cloneSceneWithShadows(gltf.scene, { dimFactor: isDimmed ? 0.32 : 1 });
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

  useFrame((_, delta) => {
    const speed = node.ok ? 1.2 + (node.cpuUtilPct / 100) * 10.5 : 0;
    if (fanL) fanL.rotation.y += delta * speed;
    if (fanR) fanR.rotation.y -= delta * speed;
  });

  // Left Sapphire RAM vertical liquid level (Y: 0.24 -> 1.34, max H = 1.08)
  const maxRamH = 1.08;
  const ramH = Math.max(0.08, node.memRatio * maxRamH);
  const ramY = 0.25 + ramH / 2;

  // Right 16-cell (4x4) 3D CPU Core Matrix lit proportionally to coreRatio
  const litCells = Math.round(node.coreRatio * 16);
  const ownerAccent = node.leadColorHex || (theme === 'dark' ? '#38bdf8' : '#0284c7');

  return (
    <group
      position={node.position}
      onClick={(e) => {
        e.stopPropagation();
        onSelectCpuNode(node);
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

      {/* Sapphire RAM Glass Tube & Glowing Owner-Tinted / Amber High-Mem Liquid Level */}
      <mesh position={[-0.26, 0.80, 0.39]}>
        <boxGeometry args={[0.20, 1.12, 0.035]} />
        <meshPhysicalMaterial
          color="#bae6fd"
          transparent
          opacity={isDimmed ? 0.08 : 0.22}
          roughness={0.12}
          depthWrite={false}
        />
      </mesh>
      <mesh position={[-0.26, ramY, 0.392]}>
        <boxGeometry args={[0.165, ramH, 0.032]} />
        <meshStandardMaterial
          color={node.memRatio >= 0.88 ? '#f59e0b' : ownerAccent}
          emissive={node.memRatio >= 0.88 ? '#d97706' : ownerAccent}
          emissiveIntensity={isDimmed ? 0.2 : theme === 'dark' ? 1.25 : 0.9}
          transparent={isDimmed}
          opacity={isDimmed ? 0.32 : 0.95}
        />
      </mesh>

      {/* 16-Cell 3D Core Utilization Matrix (4 cols x 4 rows) */}
      {Array.from({ length: 16 }, (_, idx) => {
        const col = idx % 4;
        const row = Math.floor(idx / 4);
        const cx = 0.07 + col * 0.092;
        const cy = 0.38 + row * 0.26;
        const isLit = idx < litCells;
        const cellColor = isLit ? ownerAccent : '#10b981';
        return (
          <mesh key={idx} position={[cx, cy, 0.395]}>
            <boxGeometry args={[0.068, 0.20, isLit ? 0.042 : 0.022]} />
            <meshStandardMaterial
              color={cellColor}
              emissive={cellColor}
              emissiveIntensity={isDimmed ? 0.12 : isLit ? 1.05 : 0.35}
              transparent={isDimmed}
              opacity={isDimmed ? 0.28 : isLit ? 0.96 : 0.52}
            />
          </mesh>
        );
      })}

      {/* Lead Owner Halo Ring at Base of BigMem Tower */}
      {node.leadColorHex && !isDimmed && (
        <mesh position={[0, 0.014, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.58, isSelected || hovered ? 0.72 : 0.66, 28]} />
          <meshBasicMaterial
            color={isSelected ? '#facc15' : node.leadColorHex}
            transparent
            opacity={isSelected || hovered ? 0.96 : 0.72}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}

      {/* BigMem Staggered Plaque with Both Core & RAM Quantitative Readout */}
      <SceneHtml
        position={[0, index % 2 === 0 ? 1.72 : 2.12, 0.12]}
        center
        distanceFactor={16}
        zIndexRange={[14, 0]}
      >
        <button
          type="button"
          className={`c3d-node-plaque is-compact ${isSelected ? 'is-selected' : ''} ${isDimmed ? 'is-dimmed' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            onSelectCpuNode(node);
          }}
        >
          <span
            className="c3d-plaque-dot"
            style={{ background: node.leadColorHex || (node.freeCores >= 32 ? '#10b981' : '#38bdf8') }}
          />
          <span className="c3d-plaque-id">{node.shortId}</span>
          <span className="c3d-plaque-spec">
            {node.allocCores}/{node.totalCores}核 · {fmtCompactGib(node.memUsedGib)}
          </span>
        </button>
      </SceneHtml>
    </group>
  );
}

function CpuBladeRackUnit({
  node,
  theme,
  isSelected,
  isDimmed,
  onSelectCpuNode,
}: {
  node: CpuNode3D;
  index: number;
  theme: ThemeMode;
  isSelected: boolean;
  isDimmed: boolean;
  onSelectCpuNode: (n: CpuNode3D) => void;
}) {
  const gltf = useGLTF(GLB_PATHS.cpuBladeRack);
  const [hovered, setHovered] = useState(false);

  const { scene, fanNode } = useMemo(() => {
    const cloned = cloneSceneWithShadows(gltf.scene, { dimFactor: isDimmed ? 0.32 : 1 });
    let fn: THREE.Object3D | null = null;
    cloned.traverse((o) => {
      if (o.name === 'RackFan') fn = o;
    });
    return { scene: cloned, fanNode: fn as THREE.Object3D | null };
  }, [gltf.scene, isDimmed]);

  useFrame((_, delta) => {
    if (fanNode && node.ok) {
      fanNode.rotation.y += delta * (1.0 + (node.cpuUtilPct / 100) * 9.5);
    }
  });

  const busyBlades = Math.round(node.coreRatio * 8);
  const activeBarColor = node.leadColorHex || '#38bdf8';

  return (
    <group
      position={node.position}
      onClick={(e) => {
        e.stopPropagation();
        onSelectCpuNode(node);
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

      {/* Top Owner Crown Bar on Rack Chassis */}
      {node.leadColorHex && (
        <mesh position={[0, 1.32, 0.35]}>
          <boxGeometry args={[0.72, 0.045, 0.04]} />
          <meshStandardMaterial
            color={node.leadColorHex}
            emissive={node.leadColorHex}
            emissiveIntensity={isDimmed ? 0.15 : 1.05}
            transparent={isDimmed}
            opacity={isDimmed ? 0.3 : 0.96}
          />
        </mesh>
      )}

      {/* 8 Front Blade Load LED Strips (Owner Signature Color allocated vs Emerald idle available) */}
      {Array.from({ length: 8 }, (_, bi) => {
        const by = 0.20 + bi * 0.135;
        const isAllocated = bi < busyBlades;
        const barColor = !node.ok ? '#ef4444' : isAllocated ? activeBarColor : '#10b981';
        return (
          <mesh key={bi} position={[0.05, by, 0.372]}>
            <boxGeometry args={[0.46, 0.034, 0.020]} />
            <meshStandardMaterial
              color={barColor}
              emissive={barColor}
              emissiveIntensity={isDimmed ? 0.14 : isAllocated ? (theme === 'dark' ? 1.18 : 0.85) : 0.55}
              transparent={isDimmed}
              opacity={isDimmed ? 0.3 : 0.95}
            />
          </mesh>
        );
      })}

      {(isSelected || hovered) && (
        <mesh position={[0, 0.015, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.50, 0.58, 24]} />
          <meshBasicMaterial color={isSelected ? '#facc15' : activeBarColor} side={THREE.DoubleSide} />
        </mesh>
      )}

      {(hovered || isSelected) && (
        <SceneHtml position={[0, 1.54, 0]} center distanceFactor={15} zIndexRange={[25, 0]} style={{ pointerEvents: 'none' }}>
          <div className="c3d-pod-tooltip">
            <strong>
              {node.nodeId}
              {node.topUsers[0] ? ` · 主用: ${node.topUsers[0].displayName}` : ''}
            </strong>
            <span>
              已用 {node.allocCores}/{node.totalCores} 核 (空{node.freeCores}核) · 内存 {Math.round(node.memUsedGib)}/
              {Math.round(node.memTotalGib)}G
            </span>
          </div>
        </SceneHtml>
      )}
    </group>
  );
}

export function CpuNodeUnit({
  node,
  index,
  theme,
  filterMode,
  isSelected,
  focusedUserKey,
  onSelectCpuNode,
}: CpuNodeUnitProps) {
  const userMatches =
    !focusedUserKey || node.topUsers.some((u) => u.userKey === focusedUserKey);
  const filterMatches =
    filterMode === 'all' ||
    (filterMode === 'free' && node.freeCores >= 16);
  const isDimmed = !userMatches || !filterMatches;

  if (node.archetype === 'bigmem') {
    return (
      <BigMemTowerUnit
        node={node}
        index={index}
        theme={theme}
        isSelected={isSelected}
        isDimmed={isDimmed}
        onSelectCpuNode={onSelectCpuNode}
      />
    );
  }
  return (
    <CpuBladeRackUnit
      node={node}
      index={index}
      theme={theme}
      isSelected={isSelected}
      isDimmed={isDimmed}
      onSelectCpuNode={onSelectCpuNode}
    />
  );
}

export function CpuBladeGroupPlaque({
  group,
  filterMode,
  focusedUserKey,
  onSelectUser,
}: {
  group: CpuBladeGroupSummary3D;
  filterMode: FilterMode;
  focusedUserKey: string | null;
  onSelectUser: (userKey: string) => void;
}) {
  const isDimmed =
    filterMode === 'hold' ||
    (focusedUserKey !== null && !group.topOwners.some((o) => o.userKey === focusedUserKey));

  return (
    <SceneHtml
      position={group.position}
      center
      distanceFactor={16}
      zIndexRange={[14, 0]}
    >
      <div className={`c3d-node-plaque is-compact ${isDimmed ? 'is-dimmed' : ''}`}>
        <span
          className="c3d-plaque-dot"
          style={{ background: group.freeCores >= 64 ? '#10b981' : '#38bdf8' }}
        />
        <span className="c3d-plaque-id">{group.label}</span>
        <span className="c3d-plaque-spec">
          已用 {group.allocCores}/{group.totalCores}核 · {fmtCompactGib(group.usedMemGib)}
        </span>
        {group.topOwners.map((ow) => (
          <button
            key={ow.userKey}
            type="button"
            className="c3d-inline-owner-btn"
            onClick={(e) => {
              e.stopPropagation();
              onSelectUser(ow.userKey);
            }}
            title={`点击查看 ${ow.displayName} 的跨节点资源星座`}
          >
            <span className="c3d-owner-dot" style={{ background: ow.colorHex }} />
            <span>{ow.displayName}</span>
          </button>
        ))}
      </div>
    </SceneHtml>
  );
}

export function SlurmWaitingLounge({
  position,
  runningJobs,
  pendingJobs,
  freeTargets,
  theme,
}: {
  position: [number, number, number];
  runningJobs: number;
  pendingJobs: number;
  freeTargets: Array<{ label: string; pos: [number, number, number] }>;
  theme: ThemeMode;
}) {
  const arrowRef = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (arrowRef.current) {
      arrowRef.current.position.x = 1.75 + Math.sin(clock.getElapsedTime() * 3.2) * 0.14;
    }
  });

  return (
    <group position={position}>
      <RoundedBox args={[2.8, 0.08, 1.35]} radius={0.04} smoothness={2} position={[0, 0.04, 0]} receiveShadow>
        <meshStandardMaterial
          color={theme === 'dark' ? '#171c28' : '#e6ebf2'}
          roughness={0.45}
          metalness={0.25}
        />
      </RoundedBox>

      {/* Emerald Guide Chevron Pointing Toward Free Compute Bays */}
      {freeTargets.length > 0 && (
        <group ref={arrowRef} position={[1.75, 0.05, -0.15]}>
          <mesh rotation={[-Math.PI / 2, 0, -Math.PI / 2]}>
            <coneGeometry args={[0.18, 0.36, 3]} />
            <meshBasicMaterial color="#10b981" transparent opacity={0.85} />
          </mesh>
        </group>
      )}

      <SceneHtml position={[0, 0.24, 0.56]} center distanceFactor={16} zIndexRange={[12, 0]} style={{ pointerEvents: 'none' }}>
        <div className="c3d-lounge-sign">
          <span className="c3d-lounge-dot" style={{ background: pendingJobs > 0 ? '#38bdf8' : '#10b981' }} />
          <span>Slurm 调度廊: {runningJobs} 运行 · {pendingJobs} 排队</span>
          {pendingJobs > 0 && freeTargets.length > 0 && (
            <span className="c3d-lounge-hint">绿灯分区可直连 →</span>
          )}
        </div>
      </SceneHtml>
    </group>
  );
}
