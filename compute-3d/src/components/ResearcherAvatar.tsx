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
  const hasLowUtilWarning =
    avatar.stance === 'hold' || Boolean(avatar.lowUtilHint && avatar.lowUtilHint.includes('≤5%'));
  const isDimmed =
    (focusedUserKey !== null && !isSelected) ||
    (filterMode === 'hold' && !hasLowUtilWarning) ||
    (filterMode === 'free' && avatar.stance !== 'queued');

  const { scene, nodes } = useMemo(() => {
    const cloned = cloneSceneWithShadows(gltf.scene, {
      shirtColor: avatar.colorHex,
      dimFactor: isDimmed ? 0.30 : 1,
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
      // Sleeping / Dozing Hold stance: leaned forward resting head on folded arms with slow breathing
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
      const targetScale = hovered || isSelected ? 1.14 : 1.0;
      groupRef.current.scale.lerp(new THREE.Vector3(targetScale, targetScale, targetScale), 0.16);
    }
  });

  const canClickConstellation = avatar.stance !== 'queued';
  // Always display quantitative researcher badges for every active & hold researcher in the hall!
  const showBadge = avatar.stance !== 'queued' || hovered;
  const stemHeight = Math.max(0.12, avatar.badgeLiftY - 0.78);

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
      <primitive object={scene} scale={0.94} />

      {/* Queued researcher holds a rolled blueprint job scroll */}
      {avatar.stance === 'queued' && (
        <mesh position={[0, 0.34, -0.20]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.032, 0.032, 0.28, 12]} />
          <meshStandardMaterial color="#fef3c7" roughness={0.6} />
        </mesh>
      )}

      {/* Owner Signature Color Floor Ring under every active researcher */}
      {avatar.stance !== 'queued' && !isDimmed && (
        <group position={[0, 0.015, 0]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.21, isSelected || avatar.isViewer ? 0.34 : 0.285, 28]} />
            <meshBasicMaterial
              color={avatar.isViewer ? '#f59e0b' : avatar.colorHex}
              transparent
              opacity={isSelected || avatar.isViewer ? 0.96 : 0.78}
              side={THREE.DoubleSide}
            />
          </mesh>
          {(avatar.isViewer || isSelected) && (
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.004, 0]}>
              <circleGeometry args={[0.34, 28]} />
              <meshBasicMaterial
                color={avatar.isViewer ? '#fbbf24' : avatar.colorHex}
                transparent
                opacity={0.22}
              />
            </mesh>
          )}
        </group>
      )}

      {/* Fine Vertical Pointer Stem when Badge is Elevated to Staggered Upper Tier */}
      {showBadge && !isDimmed && avatar.badgeLiftY > 1.08 && (
        <mesh position={[0, 0.78 + stemHeight / 2, 0]}>
          <cylinderGeometry args={[0.009, 0.009, stemHeight, 8]} />
          <meshBasicMaterial color={avatar.colorHex} transparent opacity={0.65} />
        </mesh>
      )}

      {/* Always-On Quantitative Work Badge ("谁在用 · 用了多少") */}
      {showBadge && !isDimmed && (
        <SceneHtml
          position={[0, avatar.stance === 'hold' ? avatar.badgeLiftY - 0.08 : avatar.badgeLiftY, 0]}
          center
          distanceFactor={15.5}
          zIndexRange={[22, 0]}
        >
          <button
            type="button"
            className={`c3d-avatar-pill ${
              avatar.stance === 'hold'
                ? 'is-hold'
                : avatar.isViewer
                  ? 'is-viewer'
                  : isSelected
                    ? 'is-selected'
                    : 'is-active'
            }`}
            style={{ borderLeftColor: avatar.colorHex }}
            onClick={(e) => {
              if (!canClickConstellation) return;
              e.stopPropagation();
              onSelectUser(avatar.userKey);
            }}
          >
            <span className="c3d-avatar-swatch" style={{ background: avatar.colorHex }} />
            {avatar.stance === 'hold' && <span className="c3d-zzz">zZ</span>}
            {avatar.isViewer && <span className="c3d-me-star">★我</span>}
            <span className="c3d-avatar-name">{avatar.displayName}</span>
            <span className="c3d-avatar-metric">{avatar.metricBadge}</span>
            {avatar.lowUtilHint && (
              <span
                className={`c3d-avatar-sub ${
                  avatar.lowUtilHint.includes('≤5%') || avatar.stance === 'hold' ? 'is-warn' : ''
                }`}
              >
                {avatar.lowUtilHint}
              </span>
            )}
          </button>
        </SceneHtml>
      )}
    </group>
  );
}
