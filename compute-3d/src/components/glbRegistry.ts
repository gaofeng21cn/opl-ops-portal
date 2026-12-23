import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';

export const GLB_PATHS = {
  researcher: './models/researcher.glb',
  accelPodBase: './models/accel_pod_base.glb',
  llmReactorDome: './models/llm_reactor_dome.glb',
  bigmemTower: './models/bigmem_tower.glb',
  cpuBladeRack: './models/cpu_blade_rack.glb',
  storageSilo: './models/storage_silo.glb',
  coldVault: './models/cold_vault.glb',
  ledgerOwl: './models/ledger_owl.glb',
  xunxunRabbit: './models/xunxun_rabbit.glb',
  campusTree: './models/campus_tree.glb',
  dataShuttle: './models/data_shuttle.glb',
} as const;

export function preloadAllCommonsGlbs(): void {
  Object.values(GLB_PATHS).forEach((p) => {
    useGLTF.preload(p);
  });
}

export function cloneSceneWithShadows(
  source: THREE.Object3D,
  opts?: { shirtColor?: string; shuttleColor?: string; dimFactor?: number },
): THREE.Group {
  const root = source.clone(true) as THREE.Group;
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (mesh.material) {
        const cloneMat = (m: THREE.Material) => {
          const cm = m.clone() as THREE.MeshStandardMaterial;
          if (
            opts?.shirtColor &&
            (cm.name === 'ResearcherShirt' || cm.name === 'ResearcherAccent' || cm.name === 'IdBadge')
          ) {
            cm.color = new THREE.Color(opts.shirtColor);
            if (cm.name === 'IdBadge') {
              cm.emissive = new THREE.Color(opts.shirtColor);
              cm.emissiveIntensity = 0.55;
            }
          }
          if (opts?.shuttleColor && cm.name === 'ShuttleAccent') {
            cm.color = new THREE.Color(opts.shuttleColor);
            cm.emissive = new THREE.Color(opts.shuttleColor);
            cm.emissiveIntensity = 1.05;
          }
          if (typeof opts?.dimFactor === 'number' && opts.dimFactor < 1) {
            cm.transparent = true;
            cm.opacity = opts.dimFactor;
          }
          if (!cm.transparent && cm.roughness > 0.62 && cm.name !== 'Foliage' && cm.name !== 'Canopy') {
            cm.roughness = Math.min(cm.roughness, 0.48);
          }
          cm.envMapIntensity = 1.05;
          return cm;
        };
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map(cloneMat);
        } else {
          mesh.material = cloneMat(mesh.material);
        }
      }
    }
  });
  return root;
}
