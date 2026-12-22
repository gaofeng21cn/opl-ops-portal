import { SceneHtml } from './SceneHtml';
import { useMemo, useRef, useState } from 'react';
import { RoundedBox, useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { FilterMode, StorageUnit3D, ThemeMode } from '../types';
import { GLB_PATHS, cloneSceneWithShadows } from './glbRegistry';

function LedgerOwlGuardian() {
  const gltf = useGLTF(GLB_PATHS.ledgerOwl);
  const { scene, headNode, eyesNode, wingL, wingR } = useMemo(() => {
    const cloned = cloneSceneWithShadows(gltf.scene);
    let h: THREE.Object3D | null = null;
    let e: THREE.Object3D | null = null;
    let wl: THREE.Object3D | null = null;
    let wr: THREE.Object3D | null = null;
    cloned.traverse((o) => {
      if (o.name === 'OwlHead') h = o;
      else if (o.name === 'OwlEyes') e = o;
      else if (o.name === 'OwlWingL') wl = o;
      else if (o.name === 'OwlWingR') wr = o;
    });
    return {
      scene: cloned,
      headNode: h as THREE.Object3D | null,
      eyesNode: e as THREE.Object3D | null,
      wingL: wl as THREE.Object3D | null,
      wingR: wr as THREE.Object3D | null,
    };
  }, [gltf.scene]);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (headNode) {
      headNode.rotation.y = Math.sin(t * 0.85) * 0.42;
      headNode.rotation.z = Math.sin(t * 1.4) * 0.14;
    }
    if (eyesNode) {
      const blink = (t * 0.7) % 4.5;
      eyesNode.scale.y = blink < 0.14 ? 0.12 : 1.0;
    }
    const flare = Math.max(0, Math.sin(t * 0.9 - 1.2)) ** 4 * 0.35;
    if (wingL) wingL.rotation.z = flare;
    if (wingR) wingR.rotation.z = -flare;
  });

  return (
    <group position={[0, 1.42, 0.10]} scale={0.86}>
      <primitive object={scene} />
    </group>
  );
}

export function XunxunCorridorPatrol({ activeFlow }: { activeFlow: number }) {
  const gltf = useGLTF(GLB_PATHS.xunxunRabbit);
  const groupRef = useRef<THREE.Group>(null);

  const { scene, bodyNode, earL, earR, foreLegs, hindLegs } = useMemo(() => {
    const cloned = cloneSceneWithShadows(gltf.scene);
    let b: THREE.Object3D | null = null;
    let el: THREE.Object3D | null = null;
    let er: THREE.Object3D | null = null;
    let fl: THREE.Object3D | null = null;
    let hl: THREE.Object3D | null = null;
    cloned.traverse((o) => {
      if (o.name === 'RabbitBody') b = o;
      else if (o.name === 'EarL') el = o;
      else if (o.name === 'EarR') er = o;
      else if (o.name === 'ForeLegs') fl = o;
      else if (o.name === 'HindLegs') hl = o;
    });
    return {
      scene: cloned,
      bodyNode: b as THREE.Object3D | null,
      earL: el as THREE.Object3D | null,
      earR: er as THREE.Object3D | null,
      foreLegs: fl as THREE.Object3D | null,
      hindLegs: hl as THREE.Object3D | null,
    };
  }, [gltf.scene]);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    const speed = 0.28 + activeFlow * 0.18;
    const u = Math.sin(t * speed);
    const dir = Math.cos(t * speed) >= 0 ? 1 : -1;
    const x = u * 7.2;
    const stride = Math.abs(Math.sin(t * 5.6));

    if (groupRef.current) {
      groupRef.current.position.set(x, stride * 0.09, -2.88);
      // glTF model faces +Z; rotate +PI/2 when heading +X, -PI/2 when heading -X
      const targetRotY = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      groupRef.current.rotation.y = THREE.MathUtils.lerp(groupRef.current.rotation.y, targetRotY, 0.18);
    }
    if (bodyNode) {
      bodyNode.rotation.x = Math.cos(t * 5.6) * 0.14;
    }
    if (foreLegs) foreLegs.rotation.x = Math.sin(t * 5.6) * 0.45;
    if (hindLegs) hindLegs.rotation.x = -Math.sin(t * 5.6) * 0.48;
    if (earL) earL.rotation.x = -0.18 - stride * 0.22;
    if (earR) earR.rotation.x = -0.18 - stride * 0.22;
  });

  return (
    <group ref={groupRef} position={[0, 0, -2.88]} scale={0.95}>
      <primitive object={scene} />
    </group>
  );
}

function StorageUnitItem({
  unit,
  index,
  theme,
  isSelected,
  isDimmed,
  onSelectStorage,
}: {
  unit: StorageUnit3D;
  index: number;
  theme: ThemeMode;
  isSelected: boolean;
  isDimmed: boolean;
  onSelectStorage: (u: StorageUnit3D) => void;
}) {
  const siloGltf = useGLTF(GLB_PATHS.storageSilo);
  const vaultGltf = useGLTF(GLB_PATHS.coldVault);
  const [hovered, setHovered] = useState(false);

  const isCold = unit.archetype === 'cold_vault';
  const sourceScene = isCold ? vaultGltf.scene : siloGltf.scene;

  const { scene, wheelNode } = useMemo(() => {
    const cloned = cloneSceneWithShadows(sourceScene, { dimFactor: isDimmed ? 0.36 : 1 });
    let wh: THREE.Object3D | null = null;
    cloned.traverse((o) => {
      if (o.name === 'VaultWheel') wh = o;
    });
    return { scene: cloned, wheelNode: wh as THREE.Object3D | null };
  }, [sourceScene, isDimmed]);

  const ioRingRef = useRef<THREE.Mesh>(null);

  useFrame(({ clock }, delta) => {
    const t = clock.getElapsedTime();
    if (wheelNode) {
      wheelNode.rotation.z = Math.sin(t * 0.7) * 0.18;
    }
    if (ioRingRef.current && !isCold) {
      ioRingRef.current.rotation.z += delta * 0.9;
      const pulse = 0.96 + Math.sin(t * 2.8) * 0.05;
      ioRingRef.current.scale.set(pulse, pulse, 1);
    }
  });

  const isWarn = !isCold && unit.usedPct >= 83;
  const accentColor = isCold
    ? '#38bdf8'
    : unit.archetype === 'silo_primary' && !isWarn
      ? '#10b981'
      : '#f59e0b';

  const maxFillH = 0.96;
  const fillH = Math.max(0.08, (unit.usedPct / 100) * maxFillH);
  const fillY = 0.31 + fillH / 2;

  return (
    <group
      position={unit.position}
      onClick={(e) => {
        e.stopPropagation();
        onSelectStorage(unit);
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

      {/* Writable Silo Front Sight-Glass Liquid Fill & Orbiting I/O Ring */}
      {!isCold && (
        <>
          <mesh position={[0, fillY, 0.53]}>
            <boxGeometry args={[0.24, fillH, 0.036]} />
            <meshStandardMaterial
              color={accentColor}
              emissive={accentColor}
              emissiveIntensity={isDimmed ? 0.2 : theme === 'dark' ? 1.25 : 0.88}
              transparent={isDimmed}
              opacity={isDimmed ? 0.35 : 0.95}
            />
          </mesh>
          <mesh ref={ioRingRef} position={[0, 0.14, 0.04]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.74, 0.81, 32]} />
            <meshBasicMaterial
              color={accentColor}
              transparent
              opacity={isDimmed ? 0.12 : 0.62}
              side={THREE.DoubleSide}
            />
          </mesh>
        </>
      )}

      {/* Ledger Owl Guardian Perched on the First Cold Archive Vault */}
      {unit.hasOwlPerch && <LedgerOwlGuardian />}

      {/* Storage Silo / Cold Vault Plaque Elevated Above Unit into Clear Backdrop */}
      <SceneHtml
        position={[0, unit.hasOwlPerch ? 2.18 : index % 2 === 0 ? 1.76 : 2.12, 0.05]}
        center
        distanceFactor={16}
        zIndexRange={[18, 2]}
      >
        <button
          type="button"
          className={`c3d-node-plaque is-compact ${isSelected || hovered ? 'is-selected' : ''} ${
            isDimmed ? 'is-dimmed' : ''
          }`}
          onClick={(e) => {
            e.stopPropagation();
            onSelectStorage(unit);
          }}
        >
          <span className="c3d-plaque-dot" style={{ background: accentColor }} />
          <span className="c3d-plaque-id">{unit.shortTitle}</span>
          <span className={`c3d-plaque-tag ${isCold ? 'is-service' : isWarn ? 'is-hold' : 'is-free'}`}>
            {isCold ? `只读 ${Math.round(unit.usedPct)}%` : `余 ${unit.freeText}`}
          </span>
        </button>
      </SceneHtml>
    </group>
  );
}

export function StorageVaultWall({
  units,
  theme,
  filterMode,
  selectedStorageId,
  focusedUserKey,
  onSelectStorage,
}: {
  units: StorageUnit3D[];
  theme: ThemeMode;
  filterMode: FilterMode;
  selectedStorageId: string | null;
  focusedUserKey: string | null;
  onSelectStorage: (u: StorageUnit3D) => void;
}) {
  const pulseRefs = useRef<Array<THREE.Mesh | null>>([]);

  // Optical floor conduits linking Rear Storage Deck to CPU Wing & AI Accelerator Stage
  const conduitXs = [-8.2, -4.4, 0.2, 3.8, 7.4];

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    pulseRefs.current.forEach((mesh, idx) => {
      if (!mesh) return;
      const phase = (t * 0.65 + idx * 0.23) % 1.0;
      mesh.position.z = -4.6 + phase * 5.0;
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.sin(phase * Math.PI) * 0.85;
    });
  });

  return (
    <group>
      {/* Raised Rear Vault Gallery Deck */}
      <RoundedBox
        args={[23.2, 0.22, 2.5]}
        radius={0.06}
        smoothness={3}
        position={[0.1, 0.11, -5.85]}
        receiveShadow
      >
        <meshStandardMaterial
          color={theme === 'dark' ? '#141923' : '#dfe5ee'}
          roughness={0.46}
          metalness={0.32}
        />
      </RoundedBox>

      {/* Recessed Optical Data Bus Channels in the Floor */}
      {conduitXs.map((cx, idx) => (
        <group key={cx}>
          <mesh position={[cx, 0.008, -1.85]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.08, 4.9]} />
            <meshBasicMaterial
              color={idx < 2 ? '#10b981' : '#38bdf8'}
              transparent
              opacity={theme === 'dark' ? 0.24 : 0.18}
            />
          </mesh>
          <mesh
            ref={(el) => {
              pulseRefs.current[idx] = el;
            }}
            position={[cx, 0.02, -3.5]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <planeGeometry args={[0.11, 0.55]} />
            <meshBasicMaterial color={idx < 2 ? '#34d399' : '#38bdf8'} transparent opacity={0.75} />
          </mesh>
        </group>
      ))}

      {units.map((u, idx) => {
        const isPrimaryWritable = !u.readOnly && u.archetype === 'silo_primary';
        const isDimmed =
          filterMode !== 'all' ||
          (focusedUserKey !== null && !isPrimaryWritable && u.readOnly);
        return (
          <StorageUnitItem
            key={u.id}
            unit={u}
            index={idx}
            theme={theme}
            isSelected={selectedStorageId === u.id}
            isDimmed={isDimmed}
            onSelectStorage={onSelectStorage}
          />
        );
      })}
    </group>
  );
}
