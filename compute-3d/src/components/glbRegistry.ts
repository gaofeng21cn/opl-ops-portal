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

const OAK_TRIM_NAMES = new Set([
  'PodOak',
  'ObsOak',
  'BigMemOak',
  'RackOak',
  'SiloOak',
  'VaultOak',
  'PlanterOak',
]);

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

          // Harmonize warm brown oak trims into sleek anodized silver-champagne hardware trim
          if (OAK_TRIM_NAMES.has(cm.name)) {
            cm.color = new THREE.Color('#cfdbe8');
            cm.roughness = 0.30;
            cm.metalness = 0.42;
          }

          if (
            opts?.shirtColor &&
            (cm.name === 'ResearcherShirt' || cm.name === 'ResearcherAccent' || cm.name === 'IdBadge')
          ) {
            cm.color = new THREE.Color(opts.shirtColor);
            if (cm.name === 'IdBadge') {
              cm.emissive = new THREE.Color(opts.shirtColor);
              cm.emissiveIntensity = 0.85;
            }
          }

          if (opts?.shuttleColor && cm.name === 'ShuttleAccent') {
            cm.color = new THREE.Color(opts.shuttleColor);
            cm.emissive = new THREE.Color(opts.shuttleColor);
            cm.emissiveIntensity = 1.35;
            cm.toneMapped = false;
          }

          // Hero LLM reactor core & tensor bus emit linear HDR light through the crystal dome
          if (cm.name === 'ReactorCobalt') {
            cm.emissiveIntensity = 1.85;
            cm.toneMapped = false;
          }

          if (typeof opts?.dimFactor === 'number' && opts.dimFactor < 1) {
            cm.transparent = true;
            cm.opacity = opts.dimFactor;
          }

          if (!cm.transparent && cm.roughness > 0.62 && !cm.name.startsWith('Leaf')) {
            cm.roughness = Math.min(cm.roughness, 0.44);
          }

          // Keep opaque dielectrics calm & un-washed while letting metallic collars catch crisp Lightformer glints
          if (cm.metalness >= 0.45) {
            cm.roughness = Math.min(cm.roughness, 0.22);
            cm.envMapIntensity = 1.28;
          } else {
            cm.envMapIntensity = 0.46;
          }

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
