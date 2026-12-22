import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { UserConstellationProfile } from '../types';

function ConstellationFiberBeam({
  start,
  end,
  colorHex,
  index,
}: {
  start: [number, number, number];
  end: [number, number, number];
  colorHex: string;
  index: number;
}) {
  const photonRef = useRef<THREE.Mesh>(null);

  const { curve, tubeGeom } = useMemo(() => {
    const p0 = new THREE.Vector3(...start);
    const p2 = new THREE.Vector3(...end);
    const dist = p0.distanceTo(p2);
    const arcHeight = Math.max(1.45, Math.min(3.6, 0.95 + dist * 0.22));
    const mid = p0.clone().lerp(p2, 0.5);
    mid.y = Math.max(p0.y, p2.y) + arcHeight;

    const bezier = new THREE.QuadraticBezierCurve3(p0, mid, p2);
    const geom = new THREE.TubeGeometry(bezier, 36, 0.028, 8, false);
    return { curve: bezier, tubeGeom: geom };
  }, [start, end]);

  useFrame(({ clock }) => {
    if (!photonRef.current) return;
    const u = (clock.getElapsedTime() * 0.62 + index * 0.19) % 1.0;
    const pt = curve.getPointAt(u);
    photonRef.current.position.copy(pt);
  });

  return (
    <group>
      <mesh geometry={tubeGeom}>
        <meshStandardMaterial
          color={colorHex}
          emissive={colorHex}
          emissiveIntensity={1.45}
          transparent
          opacity={0.78}
          roughness={0.2}
        />
      </mesh>
      {/* Traveling Photon Packet Along the Constellation Arc */}
      <mesh ref={photonRef}>
        <sphereGeometry args={[0.072, 12, 10]} />
        <meshBasicMaterial color="#ffffff" />
      </mesh>
      {/* Destination Anchor Beacon Ring */}
      <mesh position={[end[0], end[1] + 0.05, end[2]]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.16, 0.24, 20]} />
        <meshBasicMaterial color={colorHex} transparent opacity={0.9} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

export function UserConstellationArcs({
  profile,
}: {
  profile: UserConstellationProfile | null;
}) {
  if (!profile) return null;

  return (
    <group>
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
          />
        );
      })}
    </group>
  );
}
