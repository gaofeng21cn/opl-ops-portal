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
      headNode.rotation.y = Math.sin(t * 0.85) * 0.44;
      headNode.rotation.z = Math.sin(t * 1.4) * 0.14;
    }
    if (eyesNode) {
      const blink = (t * 0.7) % 4.5;
      eyesNode.scale.y = blink < 0.14 ? 0.1 : 1.0;
    }
    const flare =
      flapTimerRef.current > 0
        ? Math.abs(Math.sin(t * 14)) * 0.65
        : Math.max(0, Math.sin(t * 0.9 - 1.2)) ** 4 * 0.35;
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
        onHover({ title: '账本猫头鹰', detail: '守卫只读冷归档仓 · 点击拍翅打招呼', accent: '#0ea5e9' });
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

export function XunxunCorridorPatrol({
  activeFlow,
  paused,
  reducedMotion,
  onHover,
}: {
  activeFlow: number;
  paused: boolean;
  reducedMotion: boolean;
  onHover: (info: HoverBadgeInfo) => void;
}) {
  const gltf = useGLTF(GLB_PATHS.xunxunRabbit);
  const groupRef = useRef<THREE.Group>(null);
  const dustRefs = useRef<Array<THREE.Mesh | null>>([]);
  const hopRef = useRef(0);

  const { scene, bodyNode, earL, earR, foreLegs, hindLegs } = useMemo(() => {
    const cloned = cloneSceneWithShadows(gltf.scene);
    return {
      scene: cloned,
      bodyNode: cloned.getObjectByName('RabbitBody') || null,
      earL: cloned.getObjectByName('EarL') || null,
      earR: cloned.getObjectByName('EarR') || null,
      foreLegs: cloned.getObjectByName('ForeLegs') || null,
      hindLegs: cloned.getObjectByName('HindLegs') || null,
    };
  }, [gltf.scene]);

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    if (paused || reducedMotion) return;
    const t = clock.getElapsedTime();
    if (hopRef.current > 0) hopRef.current = Math.max(0, hopRef.current - dt);

    const speed = 0.28 + activeFlow * 0.28;
    const u = Math.sin(t * speed);
    const dir = Math.cos(t * speed) >= 0 ? 1 : -1;
    const x = u * 6.4;
    const stride = Math.abs(Math.sin(t * 6.4));
    const binky = hopRef.current > 0 ? Math.abs(Math.sin(hopRef.current * Math.PI * 3)) * 0.22 : 0;

    if (groupRef.current) {
      groupRef.current.position.set(x, 0.04 + stride * 0.1 + binky, -2.92);
      const targetRotY = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      groupRef.current.rotation.y = THREE.MathUtils.lerp(groupRef.current.rotation.y, targetRotY, 0.18);
    }
    if (bodyNode) bodyNode.rotation.x = Math.cos(t * 6.4) * 0.16;
    if (foreLegs) foreLegs.rotation.x = Math.sin(t * 6.4) * 0.48;
    if (hindLegs) hindLegs.rotation.x = -Math.sin(t * 6.4) * 0.5;
    const earBack = activeFlow > 0.65 ? -0.78 : -0.22 - stride * 0.22;
    if (earL) earL.rotation.x = earBack;
    if (earR) earR.rotation.x = earBack;

    dustRefs.current.forEach((m, idx) => {
      if (!m) return;
      const dp = (t * 2.4 + idx * 0.33) % 1;
      m.position.set(0, 0.04 + dp * 0.12, -0.2 - dp * 0.34);
      m.scale.setScalar((1 - dp) * 0.9);
    });
  });

  return (
    <group
      ref={groupRef}
      position={[0, 0.04, -2.92]}
      scale={0.98}
      onClick={(e) => {
        e.stopPropagation();
        hopRef.current = 0.72;
        soundFx.playSelect('free');
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
        onHover({
          title: '循循兔 · 数据信使',
          detail: activeFlow > 0.65 ? '高吞吐疾驰巡场中 · 点击跳高' : '沿校园数据大道巡逻中 · 点击跳高',
          accent: '#14b886',
        });
      }}
      onPointerOut={() => {
        document.body.style.cursor = 'auto';
        onHover(null);
      }}
    >
      <primitive object={scene} />
      {[0, 1, 2].map((i) => (
        <mesh
          key={i}
          ref={(el) => {
            dustRefs.current[i] = el;
          }}
        >
          <sphereGeometry args={[0.04, 8, 8]} />
          <meshBasicMaterial color="#e0f2fe" transparent opacity={0.55} depthWrite={false} />
        </mesh>
      ))}
    </group>
  );
}

function StorageUnitItem({
  unit,
  theme,
  isSelected,
  isDimmed,
  paused,
  reducedMotion,
  onSelectStorage,
  onHover,
}: {
  unit: StorageUnit3D;
  theme: CampusThemePalette;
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

  const { scene, wheelNode } = useMemo(() => {
    const cloned = cloneSceneWithShadows(sourceScene, { dimFactor: isDimmed ? 0.36 : 1 });
    return {
      scene: cloned,
      wheelNode: cloned.getObjectByName('VaultWheel') || null,
    };
  }, [sourceScene, isDimmed]);

  const ioRingRef = useRef<THREE.Mesh>(null);
  const bubbleRefs = useRef<Array<THREE.Mesh | null>>([]);

  useOutlineTarget(`storage:${unit.id}`, hovered || isSelected, scene);

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    if (paused || reducedMotion) return;
    const t = clock.getElapsedTime();
    if (wheelNode) wheelNode.rotation.z = Math.sin(t * 0.65) * 0.16;
    if (ioRingRef.current && !isCold) {
      ioRingRef.current.rotation.z += dt * 0.85;
      const pulse = 0.95 + Math.sin(t * 2.5) * 0.05;
      ioRingRef.current.scale.set(pulse, pulse, 1);
    }
    if (!isCold) {
      bubbleRefs.current.forEach((m, i) => {
        if (!m) return;
        const p = (t * 0.42 + i * 0.33) % 1;
        m.position.y = 0.28 + p * 0.92;
      });
    }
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
        isCold ? `只读 ${Math.round(unit.usedPct)}%` : `余 ${unit.freeText}`,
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
            ? `只读冷归档 · 已用 ${unit.usedPct.toFixed(1)}% · ${unit.capacityText}`
            : `已用 ${unit.usedPct.toFixed(1)}% · 剩余 ${unit.freeText}`,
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
          <mesh ref={ioRingRef} position={[0, 0.13, 0]} rotation={[-Math.PI / 2, 0, 0]}>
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
  theme: CampusThemePalette;
  filterMode: FilterMode;
  selectedStorageId: string | null;
  focusedUserKey: string | null;
  paused: boolean;
  reducedMotion: boolean;
  onSelectStorage: (u: StorageUnit3D) => void;
  onHover: (info: HoverBadgeInfo) => void;
}) {
  return (
    <group name="campus-data-harbor">
      {/* Frosted Satin Crystal Data Harbor Terrace */}
      <RoundedBox args={[17.8, 0.22, 2.35]} radius={0.075} smoothness={4} position={[-0.35, 0.11, -4.55]} receiveShadow>
        <meshPhysicalMaterial
          color={theme.deckTop}
          roughness={0.18}
          metalness={0.04}
          clearcoat={0.85}
          clearcoatRoughness={0.08}
          envMapIntensity={0.85}
        />
      </RoundedBox>
      <mesh position={[-0.35, 0.22, -3.38]}>
        <boxGeometry args={[17.6, 0.024, 0.036]} />
        <meshStandardMaterial color={theme.brassAccent} roughness={0.20} metalness={0.88} />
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
