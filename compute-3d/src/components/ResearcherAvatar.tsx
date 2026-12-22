import { SceneHtml } from './SceneHtml';
import { useMemo, useRef, useState } from 'react';
import { useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { ResearcherAvatar3D } from '../types';
import { GLB_PATHS, cloneSceneWithShadows } from './glbRegistry';

interface ResearcherAvatarProps {
  avatar: ResearcherAvatar3D;
  focusedUserKey: string | null;
  filterMode: 'all' | 'free' | 'hold';
  onSelectUser: (userKey: string) => void;
}

export function ResearcherAvatar({
  avatar,
  focusedUserKey,
  filterMode,
  onSelectUser,
}: ResearcherAvatarProps) {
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
      dimFactor: isDimmed ? 0.34 : 1,
    });
    const map: Record<string, THREE.Object3D> = {};
    cloned.traverse((o) => {
      if (o.name) map[o.name] = o;
    });
    return { scene: cloned, nodes: map };
  }, [gltf.scene, avatar.colorHex, isDimmed]);

  const groupRef = useRef<THREE.Group>(null);
  const phaseOffset = useMemo(() => {
    let acc = 0;
    for (let i = 0; i < avatar.id.length; i += 1) acc += avatar.id.charCodeAt(i) * 0.37;
    return acc;
  }, [avatar.id]);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime() + phaseOffset;
    const torso = nodes.Torso;
    const head = nodes.Head;
    const eyes = nodes.Eyes;
    const leftArm = nodes.LeftArm;
    const rightArm = nodes.RightArm;
    const leftLeg = nodes.LeftLeg;
    const rightLeg = nodes.RightLeg;

    if (avatar.stance === 'hold') {
      // Sleeping / Dozing Hold stance: leaned forward resting head on folded arms with deep slow breathing
      const breath = Math.sin(t * 1.55);
      if (torso) {
        torso.rotation.x = 0.56 + breath * 0.045;
        torso.rotation.z = Math.sin(t * 0.7) * 0.025;
      }
      if (head) {
        head.rotation.x = 0.26 + breath * 0.04;
        head.rotation.y = 0.14 + Math.sin(t * 0.6) * 0.04;
      }
      if (eyes) {
        // Closed sleeping eyes
        eyes.scale.y = 0.12;
      }
      if (leftArm) {
        leftArm.rotation.x = -1.16;
        leftArm.rotation.z = 0.44;
      }
      if (rightArm) {
        rightArm.rotation.x = -1.16;
        rightArm.rotation.z = -0.44;
      }
      if (leftLeg) leftLeg.rotation.x = 0;
      if (rightLeg) rightLeg.rotation.x = 0;
    } else if (avatar.stance === 'queued') {
      // Waiting in Slurm Dispatch Lounge holding blueprint scroll & looking toward free green bays
      if (torso) {
        torso.rotation.x = 0.04 + Math.sin(t * 2.1) * 0.02;
        torso.rotation.y = Math.sin(t * 1.1) * 0.12;
      }
      if (head) {
        head.rotation.y = Math.sin(t * 1.35) * 0.28;
        head.rotation.x = -0.05;
      }
      if (eyes) {
        const blinkCycle = (t * 0.85) % 4.2;
        eyes.scale.y = blinkCycle < 0.13 ? 0.14 : 1.0;
      }
      if (leftArm) {
        leftArm.rotation.x = -0.72;
        leftArm.rotation.z = 0.22;
      }
      if (rightArm) {
        rightArm.rotation.x = -0.72;
        rightArm.rotation.z = -0.22;
      }
      if (leftLeg) leftLeg.rotation.x = Math.sin(t * 1.8) * 0.06;
      if (rightLeg) rightLeg.rotation.x = -Math.sin(t * 1.8) * 0.06;
    } else {
      // Active Researcher Stance: crisp alert console tuning, alternating hand typing & natural eye blinks
      if (torso) {
        torso.rotation.x = 0.08 + Math.sin(t * 2.8) * 0.025;
        torso.rotation.y = Math.sin(t * 1.4) * 0.06;
      }
      if (head) {
        head.rotation.x = -0.08 + Math.sin(t * 2.2) * 0.04;
        head.rotation.y = Math.sin(t * 1.7) * 0.16;
      }
      if (eyes) {
        const blinkCycle = (t * 0.95) % 3.8;
        eyes.scale.y = blinkCycle < 0.12 ? 0.12 : 1.0;
      }
      if (leftArm) {
        leftArm.rotation.x = -0.78 + Math.sin(t * 7.5) * 0.16;
        leftArm.rotation.z = 0.08;
      }
      if (rightArm) {
        rightArm.rotation.x = -0.78 + Math.cos(t * 7.5) * 0.16;
        rightArm.rotation.z = -0.08;
      }
    }

    if (groupRef.current) {
      const targetScale = hovered || isSelected ? 1.12 : 1.0;
      groupRef.current.scale.lerp(new THREE.Vector3(targetScale, targetScale, targetScale), 0.16);
    }
  });

  const canClickConstellation = avatar.stance !== 'queued';
  const showBadge =
    avatar.stance === 'hold' ||
    avatar.isViewer ||
    isSelected ||
    hovered ||
    filterMode === 'hold';

  return (
    <group
      ref={groupRef}
      position={avatar.worldPos}
      rotation={[0, avatar.rotationY, 0]}
      onClick={(e) => {
        if (!canClickConstellation) return;
        e.stopPropagation();
        onSelectUser(avatar.userKey);
      }}
      onPointerOver={(e) => {
        if (!canClickConstellation) return;
        e.stopPropagation();
        setHovered(true);
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => {
        setHovered(false);
        document.body.style.cursor = 'auto';
      }}
    >
      <primitive object={scene} scale={0.92} />

      {/* Queued researcher holds a rolled blueprint job scroll */}
      {avatar.stance === 'queued' && (
        <mesh position={[0, 0.34, -0.20]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.032, 0.032, 0.28, 12]} />
          <meshStandardMaterial color="#fef3c7" roughness={0.6} />
        </mesh>
      )}

      {/* Personal Spotlight ("我") or Active Constellation Halo on Floor */}
      {(avatar.isViewer || isSelected) && (
        <group position={[0, 0.015, 0]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.24, 0.34, 28]} />
            <meshBasicMaterial
              color={avatar.isViewer ? '#f59e0b' : avatar.colorHex}
              transparent
              opacity={0.9}
              side={THREE.DoubleSide}
            />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.004, 0]}>
            <circleGeometry args={[0.34, 28]} />
            <meshBasicMaterial
              color={avatar.isViewer ? '#fbbf24' : avatar.colorHex}
              transparent
              opacity={0.22}
            />
          </mesh>
        </group>
      )}

      {/* Amber caution halo beneath sleeping hold avatars */}
      {avatar.stance === 'hold' && !isDimmed && (
        <mesh position={[0, 0.014, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.21, 0.29, 24]} />
          <meshBasicMaterial color="#f59e0b" transparent opacity={0.82} side={THREE.DoubleSide} />
        </mesh>
      )}

      {/* Crisp Floating Emote / Nameplate Pill */}
      {showBadge && !isDimmed && (
        <SceneHtml
          position={[0, avatar.stance === 'hold' ? 0.86 : 0.96, 0]}
          center
          distanceFactor={15}
          zIndexRange={[20, 0]}
          style={{ pointerEvents: 'none' }}
        >
          <div
            className={`c3d-avatar-pill ${
              avatar.stance === 'hold' ? 'is-hold' : avatar.isViewer ? 'is-viewer' : 'is-active'
            }`}
          >
            {avatar.stance === 'hold' && <span className="c3d-zzz">zZ</span>}
            {avatar.isViewer && <span className="c3d-me-star">★ 我</span>}
            <span>{avatar.displayName}</span>
            {avatar.stance === 'hold' && <span className="c3d-hold-sub">占显存≤5%</span>}
          </div>
        </SceneHtml>
      )}
    </group>
  );
}
