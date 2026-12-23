import { useEffect, useMemo, useRef, useState } from 'react';
import { Billboard, RoundedBox, useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useOutlineTarget } from '../scene/OpticalMaterials';
import { createEmoteBubbleTexture } from '../scene/signage';
import type { HoverBadgeInfo, ResearcherAvatar3D } from '../types';
import { GLB_PATHS, cloneSceneWithShadows } from './glbRegistry';

export function ResearcherAvatar({
  avatar,
  focusedUserKey,
  filterMode,
  isDark,
  paused,
  reducedMotion,
  onSelectUser,
  onHover,
}: {
  avatar: ResearcherAvatar3D;
  focusedUserKey: string | null;
  filterMode: 'all' | 'free' | 'hold';
  isDark: boolean;
  paused: boolean;
  reducedMotion: boolean;
  onSelectUser: (userKey: string) => void;
  onHover: (info: HoverBadgeInfo) => void;
}) {
  const gltf = useGLTF(GLB_PATHS.researcher);
  const [hovered, setHovered] = useState(false);

  const isSelected = focusedUserKey === avatar.userKey;
  const isDimmed =
    (focusedUserKey !== null && !isSelected) ||
    (filterMode === 'hold' && avatar.stance !== 'hold') ||
    (filterMode === 'free' && avatar.stance !== 'queued');

  const { scene, nodes } = useMemo(() => {
    const cloned = cloneSceneWithShadows(gltf.scene, {
      shirtColor: avatar.colorHex,
      dimFactor: isDimmed ? 0.32 : 1,
    });
    const map: Record<string, THREE.Object3D> = {};
    cloned.traverse((o) => {
      if (o.name) map[o.name] = o;
    });
    return { scene: cloned, nodes: map };
  }, [gltf.scene, avatar.colorHex, isDimmed]);

  const groupRef = useRef<THREE.Group>(null);
  const emoteRef = useRef<THREE.Mesh>(null);
  const hopTimerRef = useRef(0);
  const wasSelectedRef = useRef(isSelected);

  useOutlineTarget(`avatar:${avatar.id}`, hovered || isSelected, scene);

  const phaseOffset = useMemo(() => {
    let acc = 0;
    for (let i = 0; i < avatar.id.length; i += 1) acc += avatar.id.charCodeAt(i) * 0.37;
    return acc;
  }, [avatar.id]);

  useEffect(() => {
    if (isSelected && !wasSelectedRef.current) {
      hopTimerRef.current = 0.72;
    }
    wasSelectedRef.current = isSelected;
  }, [isSelected]);

  // Symbolic bubble ONLY — zero long text pills floating over the diorama!
  const emoteKind =
    avatar.stance === 'hold'
      ? 'zzz'
      : avatar.isViewer
        ? 'star'
        : isSelected
          ? 'spark'
          : avatar.stance === 'queued'
            ? 'queue'
            : null;

  const emoteTex = useMemo(
    () => (emoteKind ? createEmoteBubbleTexture(emoteKind, avatar.colorHex, isDark) : null),
    [emoteKind, avatar.colorHex, isDark],
  );

  useEffect(() => {
    return () => {
      emoteTex?.dispose();
    };
  }, [emoteTex]);

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const t = clock.getElapsedTime() + phaseOffset;
    if (hopTimerRef.current > 0 && !paused && !reducedMotion) {
      hopTimerRef.current = Math.max(0, hopTimerRef.current - dt);
    }

    const torso = nodes.Torso;
    const head = nodes.Head;
    const eyes = nodes.Eyes;
    const leftArm = nodes.LeftArm;
    const rightArm = nodes.RightArm;
    const leftLeg = nodes.LeftLeg;
    const rightLeg = nodes.RightLeg;

    let posX = avatar.worldPos[0];
    let posY = avatar.worldPos[1];
    let rotY = avatar.rotationY;

    if (avatar.stance === 'hold') {
      // Dozing/sleeping forward over console with slow deep breathing
      const breath = paused || reducedMotion ? 0 : Math.sin(t * 1.45);
      if (torso) {
        torso.rotation.x = 0.54 + breath * 0.045;
        torso.rotation.z = Math.sin(t * 0.7) * 0.02;
      }
      if (head) {
        head.rotation.x = 0.25 + breath * 0.04;
        head.rotation.y = 0.14;
      }
      if (eyes) eyes.scale.y = 0.12;
      if (leftArm) {
        leftArm.rotation.x = -1.16;
        leftArm.rotation.z = 0.42;
      }
      if (rightArm) {
        rightArm.rotation.x = -1.16;
        rightArm.rotation.z = -0.42;
      }
      if (leftLeg) leftLeg.rotation.x = 0;
      if (rightLeg) rightLeg.rotation.x = 0;
    } else if (avatar.stance === 'queued') {
      if (torso) {
        torso.rotation.x = 0.04;
        torso.rotation.y = paused || reducedMotion ? 0 : Math.sin(t * 1.1) * 0.12;
      }
      if (head) {
        head.rotation.y = paused || reducedMotion ? 0 : Math.sin(t * 1.4) * 0.30;
        head.rotation.x = -0.04;
      }
      if (eyes) {
        const blinkCycle = (t * 0.85) % 4.0;
        eyes.scale.y = blinkCycle < 0.13 ? 0.14 : 1.0;
      }
      if (leftArm) {
        leftArm.rotation.x = -0.74;
        leftArm.rotation.z = 0.22;
      }
      if (rightArm) {
        rightArm.rotation.x = -0.74;
        rightArm.rotation.z = -0.22;
      }
    } else {
      // Active Researcher: walks back and forth patrolling contiguous GPU territory corridor!
      const patrol = avatar.patrolRangeX;
      let isWalking = false;
      if (patrol && !paused && !reducedMotion) {
        const [minX, maxX] = patrol;
        const midX = (minX + maxX) * 0.5;
        const halfSpan = (maxX - minX) * 0.5;
        const pPhase = t * (avatar.patrolSpeed ?? 0.5);
        const sVal = Math.sin(pPhase);
        const vel = Math.cos(pPhase);
        posX = midX + sVal * halfSpan;
        isWalking = Math.abs(vel) > 0.22;
        if (isWalking) {
          rotY = vel > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
          const stride = Math.sin(t * 6.8);
          if (leftLeg) leftLeg.rotation.x = stride * 0.48;
          if (rightLeg) rightLeg.rotation.x = -stride * 0.48;
          if (leftArm) leftArm.rotation.x = -0.2 - stride * 0.36;
          if (rightArm) rightArm.rotation.x = -0.2 + stride * 0.36;
          posY += Math.abs(Math.cos(t * 6.8)) * 0.035;
        }
      }

      if (!isWalking) {
        // Paused at a pod actively tuning console keyboards
        if (leftLeg) leftLeg.rotation.x = THREE.MathUtils.damp(leftLeg.rotation.x, 0, 12, dt);
        if (rightLeg) rightLeg.rotation.x = THREE.MathUtils.damp(rightLeg.rotation.x, 0, 12, dt);
        if (torso) {
          torso.rotation.x = 0.08 + (paused || reducedMotion ? 0 : Math.sin(t * 2.8) * 0.025);
          torso.rotation.y = paused || reducedMotion ? 0 : Math.sin(t * 1.4) * 0.08;
        }
        if (head) {
          head.rotation.x = -0.06;
          head.rotation.y = paused || reducedMotion ? 0 : Math.sin(t * 1.8) * 0.18;
        }
        if (leftArm) leftArm.rotation.x = -0.78 + (paused || reducedMotion ? 0 : Math.sin(t * 7.8) * 0.16);
        if (rightArm) rightArm.rotation.x = -0.78 + (paused || reducedMotion ? 0 : Math.cos(t * 7.8) * 0.16);
      }

      if (eyes) {
        const blinkCycle = (t * 0.95) % 3.8;
        eyes.scale.y = blinkCycle < 0.12 ? 0.12 : 1.0;
      }
    }

    // Joyful hop when focused
    if (hopTimerRef.current > 0) {
      const hp = 1 - hopTimerRef.current / 0.72;
      posY += Math.max(0, Math.sin(hp * Math.PI)) * 0.22;
      if (leftArm) leftArm.rotation.x = -2.2;
      if (rightArm) rightArm.rotation.x = -2.2;
    }

    if (groupRef.current) {
      groupRef.current.position.set(posX, posY, avatar.worldPos[2]);
      groupRef.current.rotation.y = THREE.MathUtils.damp(groupRef.current.rotation.y, rotY, 10, dt);
      const targetScale = hovered || isSelected ? 1.12 : 1.0;
      const curScale = THREE.MathUtils.damp(groupRef.current.scale.x, targetScale, 14, dt);
      groupRef.current.scale.setScalar(curScale);
    }

    if (emoteRef.current && !paused && !reducedMotion) {
      emoteRef.current.position.y = (avatar.stance === 'hold' ? 0.96 : 1.15) + Math.sin(t * 2.2) * 0.04;
    }
  });

  const canClick = avatar.stance !== 'queued';

  return (
    <group
      ref={groupRef}
      position={avatar.worldPos}
      rotation={[0, avatar.rotationY, 0]}
      onClick={(e) => {
        if (!canClick) return;
        e.stopPropagation();
        onSelectUser(avatar.userKey);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHovered(true);
        if (canClick) document.body.style.cursor = 'pointer';
        onHover({
          title: avatar.isViewer ? `★ 我 · ${avatar.displayName}` : avatar.displayName,
          detail: avatar.summaryTag,
          accent: avatar.colorHex,
        });
      }}
      onPointerOut={() => {
        setHovered(false);
        document.body.style.cursor = 'auto';
        onHover(null);
      }}
    >
      <primitive object={scene} scale={0.94} />

      {/* Miniature anodized compute job crate with carry handle & glowing badge when waiting at Slurm Pavilion */}
      {avatar.stance === 'queued' && (
        <group position={[0, 0.34, -0.22]}>
          <RoundedBox args={[0.22, 0.18, 0.20]} radius={0.028} smoothness={3} castShadow>
            <meshPhysicalMaterial color="#f8fafc" roughness={0.34} clearcoat={0.5} />
          </RoundedBox>
          <mesh position={[0, 0.02, 0.102]}>
            <boxGeometry args={[0.14, 0.04, 0.01]} />
            <meshBasicMaterial color="#f59e0b" toneMapped={false} />
          </mesh>
          <mesh position={[0, 0.105, 0]}>
            <torusGeometry args={[0.048, 0.01, 8, 16, Math.PI]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.28} metalness={0.78} />
          </mesh>
        </group>
      )}

      {/* Floor spotlight ring for viewer / focused user / sleeping hold */}
      {(avatar.isViewer || isSelected || avatar.stance === 'hold') && !isDimmed && (
        <mesh position={[0, 0.018, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.22, 0.32, 24]} />
          <meshBasicMaterial
            color={avatar.stance === 'hold' ? '#f59e0b' : avatar.isViewer ? '#f59e0b' : avatar.colorHex}
            transparent
            opacity={0.85}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}

      {/* Pure Graphic Symbolic Emote Bubble (zZ / ★ / … / ✦) */}
      {emoteTex && !isDimmed && (
        <Billboard position={[0, avatar.stance === 'hold' ? 0.96 : 1.15, 0]}>
          <mesh ref={emoteRef}>
            <planeGeometry args={[0.38, 0.38]} />
            <meshBasicMaterial map={emoteTex} transparent depthWrite={false} />
          </mesh>
        </Billboard>
      )}
    </group>
  );
}
