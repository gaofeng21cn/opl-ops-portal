import { useEffect, useMemo, useRef, useState } from 'react';
import { RoundedBox, useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { soundFx } from '../audio/soundFx';
import { OpticalLiquidColumn, QuartzGlassCylinder, useOutlineTarget } from '../scene/OpticalMaterials';
import { createNodePlaqueTexture } from '../scene/signage';
import type { CampusThemePalette } from '../scene/themePalette';
import type { FilterMode, HoverBadgeInfo, StorageUnit3D } from '../types';
import { GLB_PATHS, cloneSceneWithShadows } from './glbRegistry';

function LedgerOwlGuardian({
  paused,
  reducedMotion,
  onHover,
}: {
  paused: boolean;
  reducedMotion: boolean;
  onHover: (info: HoverBadgeInfo) => void;
}) {
  const gltf = useGLTF(GLB_PATHS.ledgerOwl);
  const { scene, headNode, eyesNode, wingL, wingR } = useMemo(() => {
    const cloned = cloneSceneWithShadows(gltf.scene);
    return {
      scene: cloned,
      headNode: cloned.getObjectByName('OwlHead') || null,
      eyesNode: cloned.getObjectByName('OwlEyes') || null,
      wingL: cloned.getObjectByName('OwlWingL') || null,
      wingR: cloned.getObjectByName('OwlWingR') || null,
    };
  }, [gltf.scene]);

  const flapTimerRef = useRef(0);

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    if (paused || reducedMotion) return;
    const t = clock.getElapsedTime();
    if (flapTimerRef.current > 0) flapTimerRef.current = Math.max(0, flapTimerRef.current - dt);

    if (headNode) {
      headNode.rotation.y = Math.sin(t * 0.45) * 0.24;
    }
    if (eyesNode) {
      const blink = (t * 0.6) % 5.0;
      eyesNode.scale.y = blink < 0.13 ? 0.1 : 1.0;
    }
    const flare = flapTimerRef.current > 0 ? Math.abs(Math.sin(t * 14)) * 0.65 : 0;
    if (wingL) wingL.rotation.z = -flare;
    if (wingR) wingR.rotation.z = flare;
  });

  return (
    <group
      position={[0, 1.61, -0.06]}
      scale={0.92}
      onClick={(e) => {
        e.stopPropagation();
        flapTimerRef.current = 0.9;
        soundFx.playSelect('active');
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
        onHover({ title: '账本猫头鹰', detail: '守卫只读冷归档封存库 · 点击拍翅打招呼', accent: '#0ea5e9' });
      }}
      onPointerOut={() => {
        document.body.style.cursor = 'auto';
        onHover(null);
      }}
    >
      <primitive object={scene} />
    </group>
  );
}

/**
 * Calm Campus Mascot stationed beside the Slurm Waiting Pavilion (removed from the Storage I/O Bus
 * so 100% of corridor traffic represents real dataset/checkpoint data shuttles without collision).
 */
export function XunxunLoungeMascot({
  pendingJobs,
  paused,
  reducedMotion,
  onHover,
}: {
  pendingJobs: number;
  paused: boolean;
  reducedMotion: boolean;
  onHover: (info: HoverBadgeInfo) => void;
}) {
  const gltf = useGLTF(GLB_PATHS.xunxunRabbit);
  const groupRef = useRef<THREE.Group>(null);
  const hopRef = useRef(0);

  const { scene, earL, earR } = useMemo(() => {
    const cloned = cloneSceneWithShadows(gltf.scene);
    return {
      scene: cloned,
      earL: cloned.getObjectByName('EarL') || null,
      earR: cloned.getObjectByName('EarR') || null,
    };
  }, [gltf.scene]);

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    if (paused || reducedMotion) return;
    const t = clock.getElapsedTime();
    if (hopRef.current > 0) hopRef.current = Math.max(0, hopRef.current - dt);

    const binky = hopRef.current > 0 ? Math.abs(Math.sin(hopRef.current * Math.PI * 3)) * 0.22 : 0;
    if (groupRef.current) {
      groupRef.current.position.y = 0.02 + binky;
    }
    const earTwitch = -0.14 + Math.max(0, Math.sin(t * 1.3)) ** 8 * -0.18;
    if (earL) earL.rotation.x = earTwitch;
    if (earR) earR.rotation.x = earTwitch * 0.85;
  });

  return (
    <group
      ref={groupRef}
      position={[-4.22, 0.02, 4.92]}
      rotation={[0, -0.35, 0]}
      scale={0.94}
      onClick={(e) => {
        e.stopPropagation();
        hopRef.current = 0.72;
        soundFx.playSelect('free');
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
        onHover({
          title: '循循兔 · 候车亭吉祥物',
          detail:
            pendingJobs > 0
              ? `陪伴 ${pendingJobs} 项排队作业静候配额 · 点击跳高`
              : 'Slurm 队列畅通值守中 · 点击跳高',
          accent: '#14b8a6',
        });
      }}
      onPointerOut={() => {
        document.body.style.cursor = 'auto';
        onHover(null);
      }}
    >
      <primitive object={scene} />
    </group>
  );
}

function StorageUnitItem({
  unit,
  theme,
  hasActiveIo,
  isSelected,
  isDimmed,
  paused,
  reducedMotion,
  onSelectStorage,
  onHover,
}: {
  unit: StorageUnit3D;
  theme: CampusThemePalette;
  hasActiveIo: boolean;
  isSelected: boolean;
  isDimmed: boolean;
  paused: boolean;
  reducedMotion: boolean;
  onSelectStorage: (u: StorageUnit3D) => void;
  onHover: (info: HoverBadgeInfo) => void;
}) {
  const siloGltf = useGLTF(GLB_PATHS.storageSilo);
  const vaultGltf = useGLTF(GLB_PATHS.coldVault);
  const [hovered, setHovered] = useState(false);

  const isCold = unit.archetype === 'cold_vault';
  const sourceScene = isCold ? vaultGltf.scene : siloGltf.scene;

  const scene = useMemo(
    () => cloneSceneWithShadows(sourceScene, { dimFactor: isDimmed ? 0.36 : 1 }),
    [sourceScene, isDimmed],
  );

  const ioRingRef = useRef<THREE.Mesh>(null);
  const bubbleRefs = useRef<Array<THREE.Mesh | null>>([]);

  useOutlineTarget(`storage:${unit.id}`, hovered || isSelected, scene);

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    if (isCold) return; // Read-only Cold Archive vaults remain 100% locked and still!

    if (ioRingRef.current) {
      ioRingRef.current.visible = hasActiveIo;
      if (hasActiveIo && !paused && !reducedMotion) {
        const t = clock.getElapsedTime();
        ioRingRef.current.rotation.z += dt * 0.72;
        const pulse = 0.96 + Math.sin(t * 2.2) * 0.04;
        ioRingRef.current.scale.set(pulse, pulse, 1);
      }
    }

    bubbleRefs.current.forEach((m, i) => {
      if (!m) return;
      m.visible = hasActiveIo && !isDimmed;
      if (hasActiveIo && !paused && !reducedMotion) {
        const t = clock.getElapsedTime();
        const p = (t * 0.38 + i * 0.33) % 1;
        m.position.y = 0.28 + p * 0.92;
      }
    });
  });

  const isWarn = !isCold && unit.usedPct >= 83;
  const accentColor = isCold
    ? theme.serviceColor
    : unit.archetype === 'silo_primary' && !isWarn
      ? theme.freeColor
      : theme.holdColor;

  const maxFillH = 1.04;
  const fillH = Math.max(0.12, (unit.usedPct / 100) * maxFillH);

  const plaqueTex = useMemo(
    () =>
      createNodePlaqueTexture(
        unit.shortTitle,
        accentColor,
        theme,
        isCold ? `只读封存 ${Math.round(unit.usedPct)}%` : `余 ${unit.freeText}`,
      ),
    [unit.shortTitle, accentColor, theme, isCold, unit.usedPct, unit.freeText],
  );

  useEffect(() => {
    return () => {
      plaqueTex.dispose();
    };
  }, [plaqueTex]);

  return (
    <group
      position={unit.position}
      onClick={(e) => {
        e.stopPropagation();
        onSelectStorage(unit);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        soundFx.playHoverTick();
        setHovered(true);
        document.body.style.cursor = 'pointer';
        onHover({
          title: unit.shortTitle,
          detail: isCold
            ? `只读冷归档封存库 · 已用 ${unit.usedPct.toFixed(1)}% · ${unit.capacityText} (无在线计算写入)`
            : `已用 ${unit.usedPct.toFixed(1)}% · 剩余 ${unit.freeText} · ${hasActiveIo ? '当前有活跃作业读写' : '当前静默无活跃读写'}`,
          accent: accentColor,
        });
      }}
      onPointerOut={() => {
        setHovered(false);
        document.body.style.cursor = 'auto';
        onHover(null);
      }}
    >
      <primitive object={scene} />

      {/* Dual-Layer Translucent Storage Liquid + Fresnel Optical Quartz Drum */}
      {!isCold && (
        <>
          <OpticalLiquidColumn
            radius={0.448}
            height={fillH}
            bottomY={0.24}
            color={accentColor}
            isDark={theme.mode === 'dark'}
            isDimmed={isDimmed}
            segments={28}
          />
          <QuartzGlassCylinder
            radius={0.50}
            height={1.08}
            position={[0, 0.78, 0]}
            theme={theme}
            isDimmed={isDimmed}
            segments={30}
          />
          {[0, 1, 2].map((bi) => (
            <mesh
              key={bi}
              ref={(el) => {
                bubbleRefs.current[bi] = el;
              }}
              visible={hasActiveIo && !isDimmed}
              position={[Math.cos(bi * 2.1) * 0.22, 0.4, Math.sin(bi * 2.1) * 0.22]}
              renderOrder={3}
            >
              <sphereGeometry args={[0.042, 10, 10]} />
              <meshBasicMaterial
                color="#ffffff"
                toneMapped={false}
                transparent
                opacity={isDimmed ? 0.1 : 0.72}
                depthWrite={false}
              />
            </mesh>
          ))}
          <mesh ref={ioRingRef} visible={hasActiveIo} position={[0, 0.13, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.74, 0.81, 32]} />
            <meshBasicMaterial
              color={accentColor}
              toneMapped={false}
              transparent
              opacity={isDimmed ? 0.12 : 0.68}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>
        </>
      )}

      {(isSelected || hovered) && (
        <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.76, 0.86, 32]} />
          <meshBasicMaterial color="#facc15" toneMapped={false} side={THREE.DoubleSide} />
        </mesh>
      )}

      {unit.hasOwlPerch && <LedgerOwlGuardian paused={paused} reducedMotion={reducedMotion} onHover={onHover} />}

      {/* Slim Floating Frosted-Acrylic Apron Plaque */}
      <mesh position={[0, 0.145, 0.98]} rotation={[-0.68, 0, 0]} renderOrder={6}>
        <planeGeometry args={[1.88, 0.36]} />
        <meshBasicMaterial map={plaqueTex} transparent opacity={isDimmed ? 0.36 : 0.98} depthWrite={false} />
      </mesh>
    </group>
  );
}

export function StorageVaultWall({
  units,
  activeIoSiloIds,
  theme,
  filterMode,
  selectedStorageId,
  focusedUserKey,
  paused,
  reducedMotion,
  onSelectStorage,
  onHover,
}: {
  units: StorageUnit3D[];
  activeIoSiloIds: string[];
  theme: CampusThemePalette;
  filterMode: FilterMode;
  selectedStorageId: string | null;
  focusedUserKey: string | null;
  paused: boolean;
  reducedMotion: boolean;
  onSelectStorage: (u: StorageUnit3D) => void;
  onHover: (info: HoverBadgeInfo) => void;
}) {
  const activeSet = useMemo(() => new Set(activeIoSiloIds), [activeIoSiloIds]);

  return (
    <group name="campus-data-harbor">
      {/* Warm Museum Travertine & Honey-Oak Data Harbor Raised Gallery Terrace */}
      <RoundedBox args={[17.8, 0.22, 2.35]} radius={0.065} smoothness={4} position={[-0.35, 0.11, -4.55]} receiveShadow>
        <meshStandardMaterial
          color={theme.ceramicTrim}
          roughness={0.56}
          metalness={0.03}
        />
      </RoundedBox>
      {/* Warm Honey-Oak Step Nosings & Satin-Brass Edge Inlay */}
      <RoundedBox args={[17.86, 0.042, 0.12]} radius={0.016} smoothness={2} position={[-0.35, 0.205, -3.39]} receiveShadow>
        <meshStandardMaterial color={theme.wallCap} roughness={0.52} />
      </RoundedBox>
      <mesh position={[-0.35, 0.228, -3.36]}>
        <boxGeometry args={[17.7, 0.018, 0.028]} />
        <meshStandardMaterial color={theme.brassAccent} roughness={0.22} metalness={0.88} />
      </mesh>

      {units.map((u) => {
        const isPrimaryWritable = !u.readOnly && u.archetype === 'silo_primary';
        const isDimmed =
          filterMode !== 'all' || (focusedUserKey !== null && !isPrimaryWritable && u.readOnly);
        return (
          <StorageUnitItem
            key={u.id}
            unit={u}
            theme={theme}
            hasActiveIo={!u.readOnly && activeSet.has(u.id)}
            isSelected={selectedStorageId === u.id}
            isDimmed={isDimmed}
            paused={paused}
            reducedMotion={reducedMotion}
            onSelectStorage={onSelectStorage}
            onHover={onHover}
          />
        );
      })}
    </group>
  );
}
