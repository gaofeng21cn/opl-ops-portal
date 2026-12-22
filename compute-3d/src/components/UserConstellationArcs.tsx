import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { UserConstellationProfile } from '../types';

function ConstellationFiberBeam({
  start,
  end,
  colorHex,
  index,
  paused,
  reducedMotion,
}: {
  start: [number, number, number];
  end: [number, number, number];
  colorHex: string;
  index: number;
  paused: boolean;
  reducedMotion: boolean;
}) {
  const photonRef = useRef<THREE.Mesh>(null);

  const { curve, tubeGeom } = useMemo(() => {
    const p0 = new THREE.Vector3(...start);
    const p2 = new THREE.Vector3(...end);
    const dist = p0.distanceTo(p2);
    const arcHeight = Math.max(1.35, Math.min(3.3, 0.9 + dist * 0.22));
    const mid = p0.clone().lerp(p2, 0.5);
    mid.y = Math.max(p0.y, p2.y) + arcHeight;

    const bezier = new THREE.QuadraticBezierCurve3(p0, mid, p2);
    const geom = new THREE.TubeGeometry(bezier, 36, 0.032, 8, false);
    return { curve: bezier, tubeGeom: geom };
  }, [start, end]);

  useEffect(() => {
    return () => {
      tubeGeom.dispose();
    };
  }, [tubeGeom]);

  useFrame(({ clock }) => {
    if (!photonRef.current) return;
    if (paused || reducedMotion) {
      photonRef.current.position.copy(curve.getPointAt(0.5));
      return;
    }
    const u = (clock.getElapsedTime() * 0.68 + index * 0.19) % 1.0;
    photonRef.current.position.copy(curve.getPointAt(u));
  });

  return (
    <group>
      <mesh geometry={tubeGeom}>
        <meshStandardMaterial
          color={colorHex}
          emissive={colorHex}
          emissiveIntensity={1.25}
          transparent
          opacity={0.82}
          roughness={0.22}
        />
      </mesh>
      <mesh ref={photonRef}>
        <sphereGeometry args={[0.08, 12, 10]} />
        <meshBasicMaterial color="#ffffff" />
      </mesh>
      <mesh position={[end[0], end[1] + 0.06, end[2]]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.17, 0.26, 20]} />
        <meshBasicMaterial color={colorHex} transparent opacity={0.92} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

export function UserConstellationArcs({
  profile,
  paused,
  reducedMotion,
}: {
  profile: UserConstellationProfile | null;
  paused: boolean;
  reducedMotion: boolean;
}) {
  if (!profile) return null;

  return (
    <group name="user-constellation-arcs">
      {profile.targets.map((target, idx) => {
        const beamColor =
          target.kind === 'gpu_hold'
            ? '#f59e0b'
            : target.kind === 'storage'
              ? '#10b981'
              : profile.colorHex;
        return (
          <ConstellationFiberBeam
            key={`${profile.userKey}:${target.nodeId}:${idx}`}
            start={profile.anchorPos}
            end={target.pos}
            colorHex={beamColor}
            index={idx}
            paused={paused}
            reducedMotion={reducedMotion}
          />
        );
      })}
    </group>
  );
}
