import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type {
  ActionData, AnimationRiggingData, ArmatureData, CameraData, ExpressionWeights, LightData, MaterialData, MeshData,
  Project, SceneObject, Transform, Vec3,
} from '../../types';
import { evaluateModifiers } from '../modifiers/modifiers';
import { bounds, cloneMeshData, edgesOf, toBufferGeometry, triangulate, visibleTriangleFaceMap } from '../geometry/meshData';
import { compileCustomShaderMaterial, compileMaterial } from '../materials/nodegraph';
import { ArmatureRuntime, buildSkin, deformSkin, type SkinRT } from './armatureRuntime';
import {
  ClothSim, HairSim, ParticleSystem, PhysicsSim, bodyRadius, buildBodyColliderShape, particleMaterial,
  type BodyColliderShape, type BodyState, type MoveCollideResult,
} from '../sim/sims';
import { CrowdGroupRuntime } from '../sim/crowd';
import { evaluateTrack } from '../anim/anim';
import { AnimatorRuntimeSystem } from '../anim/animatorController';
import { evaluateAnimationRigging, type RigSurfaceSampler } from '../anim/animationRigging';
import { createDefaultAnimationRigging, ensureHumanoidAvatar } from '../rig/humanoidAvatar';
import { sampleLipSyncAtFrame } from '../audio/lipSync';
import { aspectValue, resolveCamera } from '../camera/cinematic';
import { loadSkyboxAsset } from '../io/modelIO';
import { bakeModelToEquirectangular360, loadEquirectangularTexture } from './skyboxBaker';
import { DynamicWeatherSystem } from './dynamicWeather';
import { effectiveLightColorHex, kelvinToHex, normalizeLightData } from './lightingUtils';
import {
  normalizeMaterialStyle,
  normalizeObjectMotionStyle,
  normalizeProjectStyle,
} from '../style/animationStyle';
import {
  createOutlineMaterial,
  createSelectionOutlineMaterial,
  createStylizedMaterial,
  ensureSmoothOutlineNormals,
  syncStylizedMaterial,
} from '../style/stylizedShader';
import { filterObjectsForMode, resolveEngineMode } from '../scene/modeIsolation';
import { buildTerrainGeometry, createDefaultTerrainData, updateTerrainGeometryInPlace } from '../terrain/TerrainSystem';
import { assetManager } from '../core/AssetManager';
import { stepMobileControls } from '../input/mobileControlsState';
import { getInputVector, isInputActionPressed, resolveCharacterConfig } from '../input/inputMap';
import { useSettings, type ResourcesPrefs } from '../../settings/settingsStore';
import {
  DEFAULT_PERFORMANCE_PREFS,
  resolveEffectivePerformancePrefs,
  type PerformancePrefs,
} from '../core/performanceOptimizer';
import { isMobileControlsAllowed, isMobileDevice } from '../../lib/uiMode';
import { detectSoftwareGl } from './PostPipeline';
import { initKtx2Support } from '../io/gltfHelpers';
import { isPartOfRiggedCharacter } from '../physics/autoPhysics';
import { bakeEditorSkyEnvironment, createEditorSkyDome, EDITOR_SUN_DIR } from './editorSkybox';
import { VfxInstanceRuntime, createDefaultVfxData } from '../vfx/vfxEngine';
import { waterSystem } from './WaterSystem';
import { globalIlluminationSystem } from './GlobalIlluminationSystem';

function createTerrainPbrMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.02,
    envMapIntensity: 0.85,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 splatWeight;
        varying vec4 vTerrainSplat;
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNorm;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vTerrainSplat = splatWeight;
        vec4 wp = modelMatrix * vec4(transformed, 1.0);
        vTerrainWorldPos = wp.xyz;
        vTerrainWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec4 vTerrainSplat;
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNorm;
        float terrainHash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 19.19);
          return fract(p.x * p.y);
        }
        float terrainNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(terrainHash(i), terrainHash(i + vec2(1.0, 0.0)), u.x),
            mix(terrainHash(i + vec2(0.0, 1.0)), terrainHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float micro = terrainNoise(vTerrainWorldPos.xz * 1.45) * 0.65 + terrainNoise(vTerrainWorldPos.xz * 5.8) * 0.35;
        float strata = sin(vTerrainWorldPos.y * 7.5 + micro * 2.4) * 0.5 + 0.5;
        float rockMask = clamp(vTerrainSplat.y + clamp((1.0 - abs(vTerrainWorldNorm.y)) * 1.4, 0.0, 1.0), 0.0, 1.0);
        float grassMask = vTerrainSplat.x;
        float sandMask = vTerrainSplat.z;
        float snowMask = vTerrainSplat.w;
        float detailMod = mix(0.92, 1.08, micro);
        detailMod *= mix(1.0, mix(0.86, 1.12, strata), rockMask * 0.85);
        detailMod *= mix(1.0, 0.94 + micro * 0.14, grassMask);
        diffuseColor.rgb *= detailMod;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float layerRough = vTerrainSplat.x * 0.88 + vTerrainSplat.y * 0.78 + vTerrainSplat.z * 0.94 + vTerrainSplat.w * 0.42;
        roughnessFactor = clamp(layerRough + (terrainNoise(vTerrainWorldPos.xz * 3.2) - 0.5) * 0.12, 0.28, 0.98);`,
      );
  };
  mat.customProgramCacheKey = () => 'prism-terrain-splat-v1';
  return mat;
}

export interface Runtime {
  id: string;
  kind: SceneObject['kind'];
  group: THREE.Group;
  mesh?: THREE.Mesh;
  terrainMesh?: THREE.Mesh;
  outlineMesh?: THREE.Mesh;
  outlineMat?: THREE.ShaderMaterial;
  stylizedMat?: THREE.ShaderMaterial;
  stylizedMapId?: string | null;
  stylizedMatId?: string | null;
  stylizedVertexColors?: boolean;
  customShaderMat?: THREE.ShaderMaterial;
  customShaderSig?: string;
  material?: THREE.MeshStandardMaterial;
  baseColor?: THREE.Color;
  meshSig?: string;
  meshData?: MeshData;
  baseMeshData?: MeshData;
  triToFace?: number[];
  skin?: SkinRT;
  light?: THREE.Light;
  lightHelper?: THREE.Object3D;
  lightIcon?: THREE.Mesh;
  lightPickSphere?: THREE.Mesh;
  lightGizmo?: THREE.Group;
  lightData?: LightData;
  baseLightColor?: THREE.Color;
  baseLightIntensity?: number;
  camera?: THREE.Camera;
  cameraIcon?: THREE.Mesh;
  armature?: ArmatureRuntime;
  armatureSig?: string;
  particles?: ParticleSystem;
  particlePoints?: THREE.Points;
  vfx?: VfxInstanceRuntime;
  vfxPickSphere?: THREE.Mesh;
  cloth?: ClothSim;
  clothMesh?: THREE.Mesh;
  hair?: HairSim;
  hairLines?: THREE.LineSegments;
  colliderHelpers?: THREE.Group;
  selectionOutlines?: THREE.Mesh[];
  sigs: Record<string, string>;
  exprOverride?: Partial<ExpressionWeights>;
  lod0Geo?: THREE.BufferGeometry;
  lod1Geo?: THREE.BufferGeometry;
  lod2Geo?: THREE.BufferGeometry;
  activeLod?: 0 | 1 | 2;
  origCastShadow?: boolean;
}

const DEFAULT_MESH_MAT = () => new THREE.MeshStandardMaterial({ color: '#d2d6dc', roughness: 0.52, metalness: 0.04 });
const ACCENT = 0x8b7cff;

function cameraFrustumPoints(data?: CameraData): THREE.Vector3[] {
  const cam = resolveCamera(data);
  const aspect = aspectValue(cam.aspect) || 16 / 9;
  const near = 0.38;
  const far = 1.35;
  const z0 = -0.49;
  const halfH = cam.projection === 'orthographic'
    ? Math.max(0.05, cam.orthoSize)
    : Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * near;
  const halfW = halfH * aspect;
  const farH = cam.projection === 'orthographic' ? halfH : Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * far;
  const farW = farH * aspect;
  const nearZ = z0 - near;
  const farZ = z0 - far;
  const n = [
    new THREE.Vector3(-halfW, halfH, nearZ), new THREE.Vector3(halfW, halfH, nearZ),
    new THREE.Vector3(halfW, -halfH, nearZ), new THREE.Vector3(-halfW, -halfH, nearZ),
  ];
  const f = [
    new THREE.Vector3(-farW, farH, farZ), new THREE.Vector3(farW, farH, farZ),
    new THREE.Vector3(farW, -farH, farZ), new THREE.Vector3(-farW, -farH, farZ),
  ];
  const points: THREE.Vector3[] = [];
  for (let i = 0; i < 4; i++) {
    points.push(n[i], n[(i + 1) % 4], f[i], f[(i + 1) % 4], n[i], f[i]);
  }
  return points;
}

function updateCameraFrustum(icon: THREE.Object3D, data?: CameraData) {
  const lines = icon.getObjectByName('cameraFrustum') as THREE.LineSegments | undefined;
  if (!lines) return;
  const resolved = resolveCamera(data);
  lines.geometry.dispose();
  const pts = cameraFrustumPoints(data);
  if (resolved.xrEnabled) {
    // Add dual stereo eye markers inside the frustum for XRCamera3D
    const ipdHalf = Math.min(0.18, Math.max(0.03, (resolved.ipdMm ?? 63) / 1000 * 1.4));
    const eyeZ = -0.58;
    const s = 0.045;
    for (const ex of [-ipdHalf, ipdHalf]) {
      pts.push(
        new THREE.Vector3(ex - s, 0, eyeZ), new THREE.Vector3(ex + s, 0, eyeZ),
        new THREE.Vector3(ex, -s, eyeZ), new THREE.Vector3(ex, s, eyeZ),
        new THREE.Vector3(ex, 0, eyeZ), new THREE.Vector3(ex * 1.8, 0, -1.84),
      );
    }
  }
  lines.geometry = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = lines.material as THREE.LineBasicMaterial;
  if (mat && 'color' in mat) {
    mat.color.setHex(resolved.xrEnabled ? 0x22d3ee : ACCENT);
    mat.opacity = resolved.xrEnabled ? 0.85 : 0.6;
  }
}

function createCameraIcon(data?: CameraData): THREE.Mesh {
  const bodyMat = new THREE.MeshStandardMaterial({ color: '#39414d', roughness: 0.38, metalness: 0.56 });
  const gripMat = new THREE.MeshStandardMaterial({ color: '#14171c', roughness: 0.92, metalness: 0.08 });
  const metalMat = new THREE.MeshStandardMaterial({ color: '#8f97a3', roughness: 0.24, metalness: 0.92 });
  const darkMetal = new THREE.MeshStandardMaterial({ color: '#4b5563', roughness: 0.3, metalness: 0.78 });
  const accentMat = new THREE.MeshStandardMaterial({ color: '#d9dee8', roughness: 0.35, metalness: 0.35 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: '#3b74c9', roughness: 0.04, metalness: 0.05, transmission: 0.35,
    transparent: true, opacity: 0.78, ior: 1.52, thickness: 0.04, clearcoat: 1,
  });
  const redMat = new THREE.MeshBasicMaterial({ color: '#ff4f68' });

  const root = new THREE.Mesh(new RoundedBoxGeometry(0.38, 0.24, 0.46, 4, 0.032), bodyMat);
  root.name = 'cameraBody';
  root.scale.setScalar(1.6);
  root.userData.helper = true;
  root.castShadow = false;
  root.receiveShadow = false;

  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    root.add(mesh);
    return mesh;
  };

  // Top handle, rails and cold shoe.
  add(new RoundedBoxGeometry(0.24, 0.034, 0.13, 2, 0.012), bodyMat, 0, 0.148, 0.02);
  add(new THREE.BoxGeometry(0.025, 0.06, 0.035), darkMetal, -0.095, 0.115, 0.02);
  add(new THREE.BoxGeometry(0.025, 0.06, 0.035), darkMetal, 0.095, 0.115, 0.02);
  add(new THREE.BoxGeometry(0.09, 0.012, 0.06), metalMat, 0, 0.171, 0.02);

  // Side grip and controls.
  add(new RoundedBoxGeometry(0.07, 0.18, 0.2, 2, 0.012), gripMat, 0.205, -0.01, 0.08);
  add(new THREE.CylinderGeometry(0.026, 0.026, 0.018, 18), metalMat, -0.195, 0.06, 0.06).rotation.z = Math.PI / 2;
  add(new THREE.CylinderGeometry(0.02, 0.02, 0.018, 18), accentMat, -0.195, 0.0, 0.06).rotation.z = Math.PI / 2;
  for (let i = 0; i < 3; i++) {
    add(new THREE.BoxGeometry(0.012, 0.06, 0.018), gripMat, -0.196, -0.055, -0.08 + i * 0.045);
  }

  // Viewfinder and eyecup.
  add(new RoundedBoxGeometry(0.12, 0.075, 0.1, 2, 0.012), bodyMat, 0, 0.155, 0.15);
  const eyecup = add(new THREE.CylinderGeometry(0.048, 0.042, 0.045, 20), gripMat, 0, 0.155, 0.215);
  eyecup.rotation.x = Math.PI / 2;
  add(new THREE.BoxGeometry(0.07, 0.026, 0.012), glassMat, 0, 0.155, 0.194);

  // Rear record lamp and back screen.
  add(new THREE.SphereGeometry(0.016, 12, 8), redMat, 0.135, 0.105, 0.235);
  add(new RoundedBoxGeometry(0.17, 0.12, 0.012, 2, 0.006), darkMetal, -0.03, 0.02, 0.235);

  // Lens mount, barrel, focus ring and hood.
  const mount = add(new THREE.CylinderGeometry(0.108, 0.108, 0.04, 32), metalMat, 0, 0, -0.235);
  mount.rotation.x = Math.PI / 2;
  const barrel = add(new THREE.CylinderGeometry(0.094, 0.1, 0.19, 32), darkMetal, 0, 0, -0.34);
  barrel.rotation.x = Math.PI / 2;
  const focus = add(new THREE.CylinderGeometry(0.112, 0.112, 0.06, 32), gripMat, 0, 0, -0.3);
  focus.rotation.x = Math.PI / 2;
  for (let i = 0; i < 3; i++) {
    const ring = add(new THREE.TorusGeometry(0.112, 0.0035, 6, 32), metalMat, 0, 0, -0.325 + i * 0.025);
    ring.rotation.x = 0;
  }
  const front = add(new THREE.CylinderGeometry(0.104, 0.104, 0.03, 32), metalMat, 0, 0, -0.45);
  front.rotation.x = Math.PI / 2;
  const hood = add(new THREE.CylinderGeometry(0.118, 0.104, 0.035, 32, 1, true), gripMat, 0, 0, -0.472);
  hood.rotation.x = Math.PI / 2;
  const glass = add(new THREE.CylinderGeometry(0.082, 0.082, 0.014, 32), glassMat, 0, 0, -0.466);
  glass.rotation.x = Math.PI / 2;
  add(new THREE.CylinderGeometry(0.058, 0.058, 0.006, 24), new THREE.MeshBasicMaterial({ color: '#05080d' }), 0, 0, -0.474).rotation.x = Math.PI / 2;

  // Aperture blades behind the front element.
  const bladeMat = new THREE.MeshStandardMaterial({ color: '#0a0d12', roughness: 0.5, metalness: 0.35 });
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const blade = add(new THREE.BoxGeometry(0.052, 0.004, 0.018), bladeMat, Math.cos(a) * 0.026, Math.sin(a) * 0.026, -0.456);
    blade.rotation.z = a;
  }

  // Lens markings.
  add(new THREE.BoxGeometry(0.055, 0.006, 0.002), accentMat, 0.09, 0.06, -0.402);
  add(new THREE.BoxGeometry(0.035, 0.004, 0.002), accentMat, -0.085, 0.06, -0.402);

  const frustum = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.6, depthTest: true, depthWrite: false }),
  );
  frustum.name = 'cameraFrustum';
  frustum.userData.helper = true;
  frustum.renderOrder = 11;
  frustum.frustumCulled = false;
  root.add(frustum);
  updateCameraFrustum(root, data);
  return root;
}

function addSphericalUVs(geo: THREE.BufferGeometry, mesh: MeshData) {
  if (geo.getAttribute('uv')) return;
  const b = bounds(mesh);
  const count = mesh.positions.length / 3;
  const uv = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const x = mesh.positions[i * 3] - b.center[0];
    const y = mesh.positions[i * 3 + 1] - b.center[1];
    const z = mesh.positions[i * 3 + 2] - b.center[2];
    uv[i * 2] = Math.atan2(z, x) / (Math.PI * 2) + 0.5;
    uv[i * 2 + 1] = b.size[1] > 0.00001 ? (y + b.size[1] / 2) / b.size[1] : 0.5;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

function hashSample(m: MeshData): number {
  const n = m.positions.length;
  if (!n) return 0;
  let h = n * 31 + m.faces.length + (m.hiddenFaces?.length ?? 0) * 17 + (m.skinBoneIds?.length ?? 0) * 7;
  for (const i of [0, Math.floor(n / 3), n - 3]) h = (h * 131 + Math.round(m.positions[i] * 1000)) | 0;
  if (m.hiddenFaces?.length) {
    h = (h * 131 + m.hiddenFaces[0] + m.hiddenFaces[m.hiddenFaces.length - 1] * 13) | 0;
  }
  return h;
}

/**
 * Spatial voxel-clustering mesh decimator producing clean LOD1 / LOD2 geometries
 * with averaged normals and preserved UVs. Returns null if the mesh is already lightweight.
 */
function buildLodGeometry(src: THREE.BufferGeometry, keepRatio: number): THREE.BufferGeometry | null {
  const posAttr = src.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!posAttr || posAttr.count < 120) return null;
  const normAttr = src.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const uvAttr = src.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const indexAttr = src.getIndex();
  const triCount = indexAttr ? Math.floor(indexAttr.count / 3) : Math.floor(posAttr.count / 3);
  if (triCount <= 240) return null;

  if (!src.boundingBox) src.computeBoundingBox();
  const bb = src.boundingBox;
  if (!bb) return null;
  const dx = Math.max(1e-4, bb.max.x - bb.min.x);
  const dy = Math.max(1e-4, bb.max.y - bb.min.y);
  const dz = Math.max(1e-4, bb.max.z - bb.min.z);

  const targetVerts = Math.max(24, Math.floor(posAttr.count * Math.max(0.08, Math.min(0.85, keepRatio))));
  const gridN = Math.max(4, Math.min(48, Math.round(Math.cbrt(targetVerts))));
  const stride = gridN + 2;

  const cellToNew = new Map<number, number>();
  const vertToNew = new Int32Array(posAttr.count);
  const sumsPos: number[] = [];
  const sumsNorm: number[] = [];
  const repUv: number[] = [];
  const counts: number[] = [];

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const ix = Math.min(gridN - 1, Math.max(0, Math.floor(((x - bb.min.x) / dx) * gridN)));
    const iy = Math.min(gridN - 1, Math.max(0, Math.floor(((y - bb.min.y) / dy) * gridN)));
    const iz = Math.min(gridN - 1, Math.max(0, Math.floor(((z - bb.min.z) / dz) * gridN)));
    const key = ix + iy * stride + iz * stride * stride;

    let ni = cellToNew.get(key);
    if (ni === undefined) {
      ni = counts.length;
      cellToNew.set(key, ni);
      counts.push(0);
      sumsPos.push(0, 0, 0);
      sumsNorm.push(0, 0, 0);
      repUv.push(uvAttr ? uvAttr.getX(i) : 0, uvAttr ? uvAttr.getY(i) : 0);
    }
    vertToNew[i] = ni;
    counts[ni] += 1;
    const p3 = ni * 3;
    sumsPos[p3] += x;
    sumsPos[p3 + 1] += y;
    sumsPos[p3 + 2] += z;
    if (normAttr) {
      sumsNorm[p3] += normAttr.getX(i);
      sumsNorm[p3 + 1] += normAttr.getY(i);
      sumsNorm[p3 + 2] += normAttr.getZ(i);
    }
  }

  const newVertCount = counts.length;
  const newIndices: number[] = [];
  for (let t = 0; t < triCount; t++) {
    const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
    const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
    const a = vertToNew[i0];
    const b = vertToNew[i1];
    const c = vertToNew[i2];
    if (a === b || b === c || a === c) continue;
    newIndices.push(a, b, c);
  }

  const outTriCount = Math.floor(newIndices.length / 3);
  if (outTriCount < 8 || outTriCount >= triCount * 0.92) return null;

  const posOut = new Float32Array(newVertCount * 3);
  const normOut = new Float32Array(newVertCount * 3);
  const uvOut = uvAttr ? new Float32Array(newVertCount * 2) : null;

  for (let i = 0; i < newVertCount; i++) {
    const c = counts[i] || 1;
    const p3 = i * 3;
    posOut[p3] = sumsPos[p3] / c;
    posOut[p3 + 1] = sumsPos[p3 + 1] / c;
    posOut[p3 + 2] = sumsPos[p3 + 2] / c;
    if (normAttr) {
      const nx = sumsNorm[p3];
      const ny = sumsNorm[p3 + 1];
      const nz = sumsNorm[p3 + 2];
      const len = Math.hypot(nx, ny, nz) || 1;
      normOut[p3] = nx / len;
      normOut[p3 + 1] = ny / len;
      normOut[p3 + 2] = nz / len;
    }
    if (uvOut) {
      uvOut[i * 2] = repUv[i * 2];
      uvOut[i * 2 + 1] = repUv[i * 2 + 1];
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(posOut, 3));
  if (normAttr) out.setAttribute('normal', new THREE.BufferAttribute(normOut, 3));
  else out.computeVertexNormals();
  if (uvOut) out.setAttribute('uv', new THREE.BufferAttribute(uvOut, 2));
  out.setIndex(newIndices);
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

export class SceneRuntime {
  scene: THREE.Scene;
  project: Project | null = null;
  runtimes = new Map<string, Runtime>();
  private materials = new Map<string, { key: string; mat: THREE.MeshStandardMaterial; textures: THREE.Texture[] }>();
  private imageCache = new Map<string, THREE.Texture>();
  defaultMaterial = DEFAULT_MESH_MAT();
  clayMaterial = new THREE.MeshStandardMaterial({ color: '#c8ccd4', roughness: 0.62, metalness: 0.02 });
  wireMaterial = new THREE.MeshBasicMaterial({ color: '#94a3b8', wireframe: true });
  private helperGroup = new THREE.Group();
  private grid: THREE.Mesh;
  private gridMaterial: THREE.ShaderMaterial;
  private gridEnabled = true;
  private axes: THREE.AxesHelper;
  private ambient: THREE.AmbientLight;
  private hemi: THREE.HemisphereLight;
  private keyLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;
  private backgroundSig = '';
  private backgroundTex: THREE.Texture | null = null;
  private rendererRef: THREE.WebGLRenderer | null = null;
  private defaultEnvTex: THREE.Texture | null = null;
  private selectedIds = new Set<string>();
  private cubeTarget: THREE.WebGLCubeRenderTarget | null = null;
  private cubeCamera: THREE.CubeCamera | null = null;
  private realtimeEnvTarget: THREE.WebGLRenderTarget | null = null;
  private realtimeEnvTex: THREE.Texture | null = null;
  private pmremGen: THREE.PMREMGenerator | null = null;
  private reflectionDirty = true;
  private lastReflectionAt = 0;
  private envReflectionIntensity = 0.75;
  private envRealtimeReflections = true;
  private perfPrefs: PerformancePrefs = resolveEffectivePerformancePrefs(DEFAULT_PERFORMANCE_PREFS);
  private resourcePrefs: ResourcesPrefs = {
    autoPruneOnSave: false,
    maxTextureSize: 2048,
    textureFilter: 'linear',
    textureAnisotropy: 4,
  };
  private currentProbeSize = 0;
  private _cullCamPos = new THREE.Vector3();
  private _cullObjPos = new THREE.Vector3();
  private readonly _cullFrustum = new THREE.Frustum();
  private readonly _cullProjScreen = new THREE.Matrix4();
  private readonly _cullSphere = new THREE.Sphere();
  private readonly _shadowSunDir = new THREE.Vector3(0.45, 0.78, 0.42).normalize();
  private readonly _waterTmpTop = new THREE.Color();
  private readonly _waterTmpHorizon = new THREE.Color();
  private shadowUpdateInterval = 1;
  private shadowFrameCounter = 0;
  private liveFpsEstimate = 60;
  public lastCulledMeshes = 0;
  public lastSkippedSims = 0;
  public lastLodSimplified = 0;
  private readonly isMobile = isMobileDevice();
  private readonly isSoftwareGl = detectSoftwareGl();
  private readonly _savedStaticScratch = new Map<string, boolean>();
  private readonly _boundsBox = new THREE.Box3();
  private readonly _boundsTmpBox = new THREE.Box3();
  private readonly _boundsVecA = new THREE.Vector3();
  private readonly _boundsVecB = new THREE.Vector3();
  private readonly _boundsVecC = new THREE.Vector3();
  private readonly _armInvScratch = new THREE.Matrix4();
  private readonly _boundsUnscaledMat = new THREE.Matrix4();
  private readonly _boundsRelMat = new THREE.Matrix4();
  private readonly _boundsWorldBox = new THREE.Box3();
  private readonly _physPosScratch = new THREE.Vector3();
  private readonly _physQuatScratch = new THREE.Quaternion();
  private readonly _physScaleScratch = new THREE.Vector3();
  private readonly _physEulerScratch = new THREE.Euler();
  private readonly _physParentQuatScratch = new THREE.Quaternion();
  private readonly _physWorldQuatScratch = new THREE.Quaternion();
  private readonly colliderLineMats = new Map<string, THREE.LineBasicMaterial>();
  private readonly colliderFillMats = new Map<string, THREE.MeshBasicMaterial>();
  private objById = new Map<string, SceneObject>();
  private _surfaceCandidates: THREE.Object3D[] = [];
  private _surfaceCandidateIds: string[] = [];
  private _stepSurfaceCacheActive = false;
  private selectionOutlineMat = createSelectionOutlineMaterial('#35d6c8', 0.9);
  private selectionOutlinesAllowed = true;
  shadowsEnabled = true;
  globalExposure = 1.05;
  private skyboxGroup = new THREE.Group();
  private skyboxSig = '';
  private skyboxTex: THREE.Texture | null = null;
  private skyboxEnvTex: THREE.Texture | null = null;
  private skyboxSeq = 0;
  private skyboxPromise: Promise<void> | null = null;
  private editorSkyDome: THREE.Mesh;
  private editorSkyEnvTex: THREE.Texture | null = null;
  private editorSkyBaked = false;
  private editorSkyActive = false;
  private editorSkySuppressed = false;
  private editorShadowCatcher: THREE.Mesh;
  private _savedGameBg: THREE.Color | THREE.Texture | null = null;
  private _savedGameBgIntensity = 1;
  private _lastStudioActive = true;
  private _editorShadowTarget = new THREE.Vector3();
  private _editorShadowExtent = 20;
  private _editorShadowRight = new THREE.Vector3();
  private _editorShadowUp = new THREE.Vector3();
  private _editorShadowPos = new THREE.Vector3();
  private _editorDomePrevPos = new THREE.Vector3();
  private _editorDomePrevScale = new THREE.Vector3(1, 1, 1);
  readonly weather: DynamicWeatherSystem;
  private weatherBaseExposure = 1.05;
  private weatherBaseEnvMult = 0.75;
  private weatherBaseBgMult = 1;
  private weatherActive = false;
  private lastWeatherEnvIntensity = 0.75;
  private lastReflDayFactor = -1;
  private lastReflCloudDark = -1;
  private lastReflFlash = 0;
  private weatherFog: THREE.Fog | null = null;
  private weatherUnsub: (() => void) | null = null;
  private readonly _weatherColorTmp = new THREE.Color();
  private readonly _weatherDomeTmp = new THREE.Vector3();
  private onWeatherTrigger = (ev: Event) => {
    const type = (ev as CustomEvent<{ type?: import('../../types').WeatherType }>).detail?.type;
    if (type) this.weather.triggerWeather(type);
  };
  private onWeatherRandomize = () => {
    this.weather.randomizeWeather();
  };
  private onWeatherLightning = () => {
    this.weather.triggerLightning();
  };
  physics = new PhysicsSim();
  private physicsIds = new Set<string>();
  private animatedTransformIds = new Set<string>();
  private scriptOwnedIds = new Set<string>();
  private scriptOwnedVisible = new Set<string>();
  private scriptOwnedMaterials = new Set<string>();
  private scriptOwnedLights = new Set<string>();
  private scriptOwnedCameras = new Set<string>();
  private scriptOwnedBones = false;
  private scriptOwnedExpr = new Set<string>();
  private _camLookMat = new THREE.Matrix4();
  private _camLookEye = new THREE.Vector3();
  private _camLookTarget = new THREE.Vector3();
  private _camLookUp = new THREE.Vector3(0, 1, 0);

  markScriptControlled(id: string) {
    if (id) this.scriptOwnedIds.add(id);
  }

  markScriptMaterial(id: string) {
    if (id) this.scriptOwnedMaterials.add(id);
  }
  private crowdRuntimes = new Map<string, CrowdGroupRuntime>();
  private collectionVisible = new Map<string, boolean>();
  shading: 'solid' | 'material' | 'wireframe' | 'rendered' = 'material';
  editMode = false;
  private is2dMode = false;
  private renderingOutput = false;
  private playHelpersHidden = false;
  showColliders = true;
  selectedCollider: { objectId: string; colliderId: string } | null = null;
  boneOverrides = new Map<string, Map<string, Vec3>>();
  bonePosOverrides = new Map<string, Map<string, Vec3>>();
  boneScaleOverrides = new Map<string, Map<string, Vec3>>();
  animatorSystem = new AnimatorRuntimeSystem();
  private runtimeRigOverrides = new Map<string, AnimationRiggingData>();
  private activeAnimatorStates = new Map<string, Record<string, string>>();
  private playState = new Map<string, {
    dx: number;
    dy: number;
    dz: number;
    velX: number;
    velY: number;
    velZ: number;
    rotY: number;
    grounded: boolean;
    hasOffset: boolean;
    animTimeSec?: number;
    lastAnimId?: string;
  }>();
  private spawnedRuntimeIds = new Set<string>();
  private playerMoveSpeed = 4.4;
  private playerJumpForce = 5.8;
  private playForward = new THREE.Vector3();
  private playRight = new THREE.Vector3();
  private playMove = new THREE.Vector3();
  private supportRay = new THREE.Raycaster();
  private downDir = new THREE.Vector3(0, -1, 0);
  private rayOrigin = new THREE.Vector3();
  private rigWorldPosScratch = new THREE.Vector3();
  private rigWorldQuatScratch = new THREE.Quaternion();
  private rigWorldEulerScratch = new THREE.Euler(0, 0, 0, 'XYZ');

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.skyboxGroup.name = 'official-skybox';
    this.skyboxGroup.visible = false;
    this.skyboxGroup.renderOrder = -1000;
    scene.add(this.skyboxGroup);
    this.editorSkyDome = createEditorSkyDome();
    scene.add(this.editorSkyDome);
    this.helperGroup.name = 'helpers';
    scene.add(this.helperGroup);
    const shadowCatcherGeo = new THREE.PlaneGeometry(240, 240);
    shadowCatcherGeo.rotateX(-Math.PI / 2);
    const shadowCatcherMat = new THREE.ShadowMaterial({
      color: '#0d1522',
      opacity: 0.36,
      transparent: true,
      depthWrite: false,
    });
    this.editorShadowCatcher = new THREE.Mesh(shadowCatcherGeo, shadowCatcherMat);
    this.editorShadowCatcher.name = 'prism-editor-shadow-catcher';
    this.editorShadowCatcher.position.y = -0.002;
    this.editorShadowCatcher.receiveShadow = true;
    this.editorShadowCatcher.castShadow = false;
    this.editorShadowCatcher.renderOrder = 0;
    this.editorShadowCatcher.userData.helper = true;
    this.editorShadowCatcher.visible = false;
    this.helperGroup.add(this.editorShadowCatcher);
    this.weather = new DynamicWeatherSystem(scene);
    if (typeof window !== 'undefined') {
      this.weatherUnsub = this.weather.onSnapshot((snap) => {
        window.dispatchEvent(new CustomEvent('prism:weather-live', { detail: snap }));
      });
      window.addEventListener('prism:weather-trigger', this.onWeatherTrigger);
      window.addEventListener('prism:weather-randomize', this.onWeatherRandomize);
      window.addEventListener('prism:weather-lightning', this.onWeatherLightning);
    }

    this.gridMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uMinor: { value: new THREE.Color('#61656d') },
        uMajor: { value: new THREE.Color('#818691') },
        uAxisX: { value: new THREE.Color('#c95a63') },
        uAxisY: { value: new THREE.Color('#5fb878') },
        uAxisZ: { value: new THREE.Color('#5a86c9') },
        uFogColor: { value: new THREE.Color('#97bfe8') },
        uFogStrength: { value: 0 },
        uGridAlpha: { value: 1 },
        uIs2d: { value: 0 },
        uFade: { value: 320 },
        uCameraPos: { value: new THREE.Vector3() },
        uViewProj: { value: new THREE.Matrix4() },
        uInvViewProj: { value: new THREE.Matrix4() },
      },
      vertexShader: `
        out vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 1.0, 1.0);
        }
      `,
      fragmentShader: `
        precision highp float;
        in vec2 vUv;
        out vec4 fragColor;
        uniform vec3 uMinor;
        uniform vec3 uMajor;
        uniform vec3 uAxisX;
        uniform vec3 uAxisY;
        uniform vec3 uAxisZ;
        uniform vec3 uFogColor;
        uniform float uFogStrength;
        uniform float uGridAlpha;
        uniform float uIs2d;
        uniform float uFade;
        uniform vec3 uCameraPos;
        uniform mat4 uViewProj;
        uniform mat4 uInvViewProj;

        float lineMask(vec2 p, float spacing) {
          vec2 coord = p / spacing;
          vec2 width = fwidth(coord);
          vec2 grid = abs(fract(coord - 0.5) - 0.5) / max(width, vec2(1e-5));
          return 1.0 - min(min(grid.x, grid.y), 1.0);
        }

        void main() {
          vec2 ndc = vUv * 2.0 - 1.0;
          vec4 nearH = uInvViewProj * vec4(ndc, -1.0, 1.0);
          vec4 farH = uInvViewProj * vec4(ndc, 1.0, 1.0);
          if (abs(nearH.w) < 1e-8 || abs(farH.w) < 1e-8) discard;
          vec3 nearP = nearH.xyz / nearH.w;
          vec3 farP = farH.xyz / farH.w;
          vec3 ray = farP - nearP;
          if (length(ray) < 1e-8) discard;

          vec3 hit;
          vec2 p;
          if (uIs2d > 0.5) {
            if (abs(ray.z) < 1e-8) discard;
            float t2 = -nearP.z / ray.z;
            if (t2 < 0.0 || t2 > 1e7) discard;
            hit = nearP + ray * t2;
            p = hit.xy;
          } else {
            if (abs(ray.y) < 1e-8) discard;
            float t3 = -nearP.y / ray.y;
            if (t3 < 0.0 || t3 > 1e7) discard;
            hit = nearP + ray * t3;
            p = hit.xz;
          }

          float minor = lineMask(p, 1.0);
          float major = lineMask(p, 10.0);
          float xAxis = 1.0 - min(abs(p.y) / max(fwidth(p.y), 1e-5), 1.0);
          float secondAxis = 1.0 - min(abs(p.x) / max(fwidth(p.x), 1e-5), 1.0);
          float dist = distance(hit, uCameraPos);
          float fade = uIs2d > 0.5 ? 1.0 : (1.0 - smoothstep(uFade * 0.45, uFade, dist));
          float graze = uIs2d > 0.5 ? 1.0 : smoothstep(0.008, 0.075, abs(normalize(ray).y));
          float gridA = max(minor * 0.48, major * 0.9) * uGridAlpha * fade * graze;
          vec3 gridColor = mix(uMinor, uMajor, major);
          gridColor = mix(gridColor, uAxisX, xAxis);
          gridColor = mix(gridColor, uIs2d > 0.5 ? uAxisY : uAxisZ, secondAxis);
          gridA = max(gridA, max(xAxis, secondAxis) * 0.95 * uGridAlpha * fade * graze);

          float alpha = gridA;
          if (alpha < 0.006) discard;
          vec3 color = gridColor;
          if (uIs2d < 0.5 && uFogStrength > 0.01) {
            float fogMix = smoothstep(8.0, mix(140.0, 24.0, clamp(uFogStrength, 0.0, 1.0)), dist) * clamp(uFogStrength, 0.0, 0.96);
            color = mix(color, uFogColor, fogMix);
          }

          float depthLift = min(0.03, max(0.004, dist * 0.0008));
          vec3 depthHit = uIs2d > 0.5 ? hit : vec3(hit.x, hit.y + depthLift, hit.z);
          vec4 clip = uViewProj * vec4(depthHit, 1.0);
          if (clip.w <= 0.0) discard;
          gl_FragDepth = uIs2d > 0.5 ? 0.999 : clamp(clip.z / clip.w * 0.5 + 0.5, 0.0, 1.0);
          fragColor = vec4(color, alpha);
        }
      `,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      glslVersion: THREE.GLSL3,
    });
    this.grid = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.gridMaterial);
    this.grid.frustumCulled = false;
    this.grid.renderOrder = 1;
    this.grid.userData.helper = true;
    this.helperGroup.add(this.grid);

    this.axes = new THREE.AxesHelper(1.6);
    this.axes.userData.helper = true;
    this.helperGroup.add(this.axes);

    this.ambient = new THREE.AmbientLight('#dce8fa', 0.22);
    this.hemi = new THREE.HemisphereLight('#9dc8ff', '#48505e', 0.95);
    this.keyLight = new THREE.DirectionalLight('#fff6e5', 2.55);
    this.keyLight.position.copy(EDITOR_SUN_DIR).multiplyScalar(36);
    this.keyLight.castShadow = !this.isSoftwareGl;
    const keyShadowSize = this.isSoftwareGl ? 512 : this.isMobile ? 1024 : 4096;
    this.keyLight.shadow.mapSize.set(keyShadowSize, keyShadowSize);
    this.keyLight.shadow.normalBias = 0.02;
    this.keyLight.shadow.bias = -0.00025;
    this.keyLight.shadow.radius = 2.0;
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 96;
    this.keyLight.shadow.camera.left = -22;
    this.keyLight.shadow.camera.right = 22;
    this.keyLight.shadow.camera.top = 22;
    this.keyLight.shadow.camera.bottom = -22;
    this.keyLight.shadow.camera.updateProjectionMatrix();
    this.fillLight = new THREE.DirectionalLight('#a8ccff', 0.58);
    this.fillLight.position.set(-7, 5.2, -6);
    scene.add(this.ambient, this.hemi, this.keyLight, this.fillLight);
    this.keyLight.target.position.set(0, 0, 0);
    scene.add(this.keyLight.target);
  }

  isVisibleInHierarchy(obj: THREE.Object3D): boolean {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (!cur.visible) return false;
      cur = cur.parent;
    }
    return true;
  }

  private clearSelectionOutlines(rt: Runtime) {
    if (!rt.selectionOutlines?.length) return;
    for (let i = 0; i < rt.selectionOutlines.length; i++) {
      const m = rt.selectionOutlines[i];
      m.removeFromParent();
    }
    rt.selectionOutlines = undefined;
  }

  private collectSelectedMeshSet(): Set<string> {
    const selectedRootIds = this.selectedIds;
    if (selectedRootIds.size === 0) return new Set();
    const out = new Set<string>(selectedRootIds);
    // Propagate highlight to all descendant objects (e.g. imported GLB/FBX/OBJ model parts)
    let added = true;
    let guard = 0;
    while (added && guard++ < 12) {
      added = false;
      for (const obj of this.objById.values()) {
        if (obj.parentId && out.has(obj.parentId) && !out.has(obj.id)) {
          out.add(obj.id);
          added = true;
        }
      }
    }
    return out;
  }

  syncSelectionOutlines() {
    const show =
      this.selectionOutlinesAllowed &&
      !this.playHelpersHidden &&
      !this.renderingOutput &&
      this.helperGroup.visible &&
      !this.editMode &&
      this.selectedIds.size > 0;

    if (!show) {
      for (const rt of this.runtimes.values()) {
        if (rt.selectionOutlines) {
          for (let i = 0; i < rt.selectionOutlines.length; i++) {
            rt.selectionOutlines[i].visible = false;
          }
        }
      }
      return;
    }

    const highlighted = this.collectSelectedMeshSet();
    for (const rt of this.runtimes.values()) {
      const obj = this.objById.get(rt.id);
      const shouldOutline = !obj?.isSprite2d && highlighted.has(rt.id) && this.isVisibleInHierarchy(rt.group);
      if (!shouldOutline) {
        if (rt.selectionOutlines) {
          for (let i = 0; i < rt.selectionOutlines.length; i++) {
            rt.selectionOutlines[i].visible = false;
          }
        }
        continue;
      }

      // Skip rebuilding if outline meshes still match current mesh geometry
      const mesh = rt.mesh;
      if (mesh) {
        if (
          rt.selectionOutlines?.length === 1 &&
          rt.selectionOutlines[0].geometry === mesh.geometry &&
          rt.selectionOutlines[0].parent === mesh
        ) {
          rt.selectionOutlines[0].visible = mesh.visible;
          continue;
        }
        this.clearSelectionOutlines(rt);
        let outlineMesh: THREE.Mesh;
        if (mesh instanceof THREE.SkinnedMesh) {
          const sk = new THREE.SkinnedMesh(mesh.geometry, this.selectionOutlineMat);
          sk.bind(mesh.skeleton, mesh.bindMatrix);
          outlineMesh = sk;
        } else {
          outlineMesh = new THREE.Mesh(mesh.geometry, this.selectionOutlineMat);
        }
        outlineMesh.name = 'selectionOutline';
        outlineMesh.userData.helper = true;
        outlineMesh.castShadow = false;
        outlineMesh.receiveShadow = false;
        outlineMesh.frustumCulled = false;
        outlineMesh.renderOrder = 6;
        outlineMesh.visible = mesh.visible;
        mesh.add(outlineMesh);
        rt.selectionOutlines = [outlineMesh];
      }
    }
  }

  setSelectionOutlinesAllowed(allowed: boolean) {
    if (this.selectionOutlinesAllowed === allowed) return;
    this.selectionOutlinesAllowed = allowed;
    this.syncSelectionOutlines();
  }

  setSelectedIds(ids: string[]) {
    this.selectedIds = new Set(ids);
    if (!this.project) return;
    for (const obj of this.project.objects) {
      if (obj.kind !== 'light' || !obj.light) continue;
      const rt = this.runtimes.get(obj.id);
      if (rt) this.syncLightGizmo(rt, obj, normalizeLightData(obj.light));
    }
    this.syncSelectionOutlines();
  }

  setHelpersVisible(visible: boolean) {
    this.helperGroup.visible = visible;
    this.grid.visible = visible && this.gridEnabled && (this.project?.environment.gridVisible ?? true);
    this.editorShadowCatcher.visible = visible && this.editorSkyActive;
    for (const rt of this.runtimes.values()) {
      const objVis = this.isVisibleInHierarchy(rt.group);
      if (rt.lightHelper) rt.lightHelper.visible = visible && objVis;
      if (rt.cameraIcon) rt.cameraIcon.visible = visible && objVis;
      if (rt.lightIcon) rt.lightIcon.visible = visible && objVis;
      if (rt.lightPickSphere) rt.lightPickSphere.visible = visible && objVis;
      if (rt.lightGizmo) rt.lightGizmo.visible = visible && objVis;
      if (rt.colliderHelpers) rt.colliderHelpers.visible = this.isColliderGizmoVisible(rt);
      for (const child of rt.group.children) {
        if (
          child.userData?.helper &&
          child !== rt.outlineMesh &&
          child !== rt.lightIcon &&
          child !== rt.lightPickSphere &&
          child !== rt.lightGizmo &&
          child !== rt.cameraIcon
        ) {
          child.visible = visible && objVis;
        }
      }
    }
    this.syncSelectionOutlines();
  }

  setEditorMode(mode: string) {
    const next = mode === 'edit' || mode === 'sculpt';
    if (next !== this.editMode) {
      this.editMode = next;
      if (this.project) {
        for (const rt of this.runtimes.values()) {
          const obj = this.objById.get(rt.id) ?? this.project.objects.find((o) => o.id === rt.id);
          if (obj && obj.kind === 'mesh') this.rebuildMesh(rt, obj, this.project);
        }
      }
      this.syncSelectionOutlines();
    }
  }

  setShading(mode: 'solid' | 'material' | 'wireframe' | 'rendered') {
    this.shading = mode;
    for (const rt of this.runtimes.values()) {
      if (!rt.mesh) continue;
      if (mode === 'solid') {
        rt.mesh.material = this.clayMaterial;
        if (rt.outlineMesh) rt.outlineMesh.visible = false;
      } else if (mode === 'wireframe') {
        rt.mesh.material = this.wireMaterial;
        if (rt.outlineMesh) rt.outlineMesh.visible = false;
      } else {
        const obj = this.project?.objects.find((o) => o.id === rt.id);
        const matData = obj?.mesh?.materialId ? this.project?.materials.find((m) => m.id === obj.mesh!.materialId) : undefined;
        const useStylized = Boolean(rt.stylizedMat) && this.effectiveShaderModel(matData) !== 'pbr';
        rt.mesh.material = rt.customShaderMat
          ? rt.customShaderMat
          : useStylized
            ? rt.stylizedMat!
            : (rt.material ?? this.defaultMaterial);
      }
    }
  }

  private effectiveShaderModel(matData?: MaterialData): 'pbr' | 'cel' | 'flat2d' {
    const projStyle = normalizeProjectStyle(this.project?.style);
    if (projStyle.shadingOverride !== 'material') return projStyle.shadingOverride;
    return normalizeMaterialStyle(matData?.style).shaderModel;
  }

  /* ---------------------------------------------------------------- */
  /* Sync                                                              */
  /* ---------------------------------------------------------------- */

  sync(project: Project) {
    this.project = project;
    this.objById.clear();
    for (let i = 0; i < project.objects.length; i++) {
      const o = project.objects[i];
      this.objById.set(o.id, o);
    }
    const engineMode = resolveEngineMode(project);
    this.is2dMode = engineMode === '2d';
    const modeObjects = filterObjectsForMode(project.objects, engineMode);
    this.collectionVisible = new Map(project.collections.map((c) => [c.id, c.visible]));
    this.applyEnvironment(project);
    this.rebuildMaterials(project);
    const ordered = [...modeObjects].sort((a, b) => {
      if (a.kind === 'armature' && b.kind !== 'armature') return -1;
      if (b.kind === 'armature' && a.kind !== 'armature') return 1;
      return 0;
    });
    const alive = new Set<string>();
    for (const obj of ordered) {
      alive.add(obj.id);
      let rt = this.runtimes.get(obj.id);
      if (!rt || rt.kind !== obj.kind) {
        if (rt) this.disposeRuntime(rt);
        rt = this.createRuntime(obj);
        this.runtimes.set(obj.id, rt);
      }
      this.updateRuntime(rt, obj, project);
    }
    for (const [id, rt] of [...this.runtimes]) {
      if (!alive.has(id) && !this.spawnedRuntimeIds.has(id)) {
        this.disposeRuntime(rt);
        this.runtimes.delete(id);
      }
    }
    for (const obj of modeObjects) {
      const rt = this.runtimes.get(obj.id);
      if (!rt) continue;
      let parent: THREE.Object3D = this.scene;
      if (obj.boneAttachment && engineMode === '3d') {
        const armRt = this.runtimes.get(obj.boneAttachment.armatureId);
        const boneRt = armRt?.armature?.bones.get(obj.boneAttachment.boneId);
        parent = boneRt?.obj ?? (obj.parentId ? this.runtimes.get(obj.parentId)?.group ?? this.scene : this.scene);
      } else if (obj.parentId) {
        parent = this.runtimes.get(obj.parentId)?.group ?? this.scene;
      }
      if (rt.group.parent !== parent) parent.add(rt.group);
    }
    this.rebuildCrowds(project);
    this.applyBaseState();
    this.updateSkeleton();
    this.rebuildPhysics(project);
    this.syncAllColliderGizmos(project);
    this.setShading(this.shading);
    this.syncSelectionOutlines();
    this.reflectionDirty = true;
  }

  private rebuildCrowds(project: Project) {
    const is2d = resolveEngineMode(project) === '2d';
    const groups = is2d ? [] : (project.crowdGroups ?? []);
    const alive = new Set<string>();
    for (const g of groups) {
      alive.add(g.id);
      let crt = this.crowdRuntimes.get(g.id);
      if (!crt) {
        crt = new CrowdGroupRuntime(g);
        this.crowdRuntimes.set(g.id, crt);
        this.scene.add(crt.group);
      } else {
        crt.rebuild(g);
      }
    }
    for (const [id, crt] of [...this.crowdRuntimes]) {
      if (!alive.has(id)) {
        this.scene.remove(crt.group);
        crt.dispose();
        this.crowdRuntimes.delete(id);
      }
    }
  }

  setRenderer(renderer: THREE.WebGLRenderer, defaultEnv: THREE.Texture | null) {
    this.rendererRef = renderer;
    this.defaultEnvTex = defaultEnv;
    initKtx2Support(renderer);
    if (this.project) {
      this.syncEditorSkyAndLighting();
    }
  }

  waitForAssets(): Promise<void> {
    return this.skyboxPromise ?? Promise.resolve();
  }

  private hasUserSkybox(): boolean {
    if (!this.project) return false;
    const env = this.project.environment;
    return env.background === 'skybox' && Boolean(env.skybox?.dataUrl || env.skybox?.bakedDataUrl);
  }

  private shouldShowEditorSky(): boolean {
    if (!this.project) return false;
    if (this.is2dMode || this.playHelpersHidden || this.renderingOutput || this.editorSkySuppressed) return false;
    if (this.weatherActive) return false;
    return !this.hasUserSkybox();
  }

  setEditorSkySuppressed(suppressed: boolean) {
    if (this.editorSkySuppressed === suppressed) return;
    this.editorSkySuppressed = suppressed;
    this.syncEditorSkyAndLighting(false);
  }

  private syncEditorSkyAndLighting(markReflections = true) {
    if (!this.project) return;
    const env = this.project.environment;
    const show = this.shouldShowEditorSky();
    const changed = show !== this.editorSkyActive;
    this.editorSkyActive = show;
    this.editorSkyDome.visible = show;
    this.editorShadowCatcher.visible = show && this.helperGroup.visible;

    if (show) {
      if (!this.editorSkyBaked && this.rendererRef) {
        this.editorSkyBaked = true;
        this.editorSkyEnvTex = bakeEditorSkyEnvironment(this.rendererRef);
      }
      this.scene.background = null;
      this.scene.backgroundIntensity = 1;
      this.scene.backgroundBlurriness = 0;
      this.scene.backgroundRotation.set(0, 0, 0);

      if (this._lastStudioActive) {
        this.keyLight.color.set('#fff7e6');
        this.keyLight.intensity = 2.25;
        this.keyLight.castShadow = this.shadowsEnabled && !this.isSoftwareGl;
        const sunDist = Math.max(36, this._editorShadowExtent * 1.9);
        this.keyLight.position.copy(this._editorShadowTarget).addScaledVector(EDITOR_SUN_DIR, sunDist);
        this.keyLight.target.position.copy(this._editorShadowTarget);
        this.keyLight.target.updateMatrixWorld();
        this.fillLight.color.set('#bdd9ff');
        this.fillLight.intensity = 0.42;
        this.fillLight.position.set(-6, 4.5, -5);
        this.hemi.color.set('#90bef8');
        this.hemi.groundColor.set('#525a66');
        this.hemi.intensity = 0.85;
        this.ambient.color.set('#dce8fa');
        this.ambient.intensity = 0.26;
      }

      if (this.editorSkyEnvTex && (!this.envRealtimeReflections || this.scene.environment !== this.realtimeEnvTex)) {
        this.scene.environment = this.editorSkyEnvTex;
        this.scene.environmentIntensity = Math.min(2, Math.max(0.55, this.envReflectionIntensity * 0.92));
      }

      (this.gridMaterial.uniforms.uMinor.value as THREE.Color).set('#434c59');
      (this.gridMaterial.uniforms.uMajor.value as THREE.Color).set('#647082');
      if (markReflections && changed) {
        this.reflectionDirty = true;
      }
      return;
    }

    // Restore the project's exact game background, lighting, environment, and grid
    const is2d = this.is2dMode;
    if (this._savedGameBg) {
      this.scene.background = this._savedGameBg;
    }
    if (!this.weatherActive) {
      this.scene.backgroundIntensity = this._savedGameBgIntensity;
      this.keyLight.position.set(5, 9, 6);
      this.keyLight.target.position.set(0, 0.8, 0);
      this.keyLight.color.set('#fffdf9');
      this.keyLight.intensity = is2d ? 0 : (this._lastStudioActive ? 1.55 : 0);
      this.keyLight.castShadow = !is2d && this._lastStudioActive && this.shadowsEnabled;
      this.fillLight.color.set('#dfe4ec');
      this.fillLight.intensity = is2d ? 0 : (this._lastStudioActive ? 0.55 : 0);
      this.fillLight.position.set(-6, 4, -5);
      this.ambient.color.set(env.ambientColor);
      this.ambient.intensity = is2d ? Math.max(1.1, env.ambientIntensity) : env.ambientIntensity;
      const giOn = !is2d && (env.giEnabled ?? true);
      this.hemi.color.set(env.ambientColor);
      this.hemi.groundColor.set(env.giGroundColor ?? '#3d414a');
      this.hemi.intensity = giOn ? (env.giIntensity ?? 0.65) : 0;
      (this.gridMaterial.uniforms.uMinor.value as THREE.Color).set('#61656d');
      (this.gridMaterial.uniforms.uMajor.value as THREE.Color).set('#818691');
    }

    const baseEnv = this.skyboxEnvTex ?? this.defaultEnvTex;
    if (this.scene.environment === this.editorSkyEnvTex || (!this.envRealtimeReflections && this.scene.environment === this.realtimeEnvTex)) {
      this.scene.environment = baseEnv;
    }
    const envMult = this.hasUserSkybox() && env.skybox ? (env.skybox.intensity ?? 1) : 1;
    this.scene.environmentIntensity = is2d ? 0.35 : Math.min(3, this.envReflectionIntensity * envMult);
    if (markReflections && changed) {
      this.reflectionDirty = true;
    }
  }

  setShadowUpdateInterval(interval: number) {
    this.shadowUpdateInterval = Math.max(1, Math.min(8, Math.round(interval || 1)));
  }

  stepShadowPacing(renderer: THREE.WebGLRenderer, autoUpdate: boolean) {
    if (!renderer.shadowMap.enabled) return;
    if (!autoUpdate) {
      renderer.shadowMap.autoUpdate = false;
      return;
    }
    if (this.shadowUpdateInterval <= 1) {
      renderer.shadowMap.autoUpdate = true;
      return;
    }
    renderer.shadowMap.autoUpdate = false;
    this.shadowFrameCounter = (this.shadowFrameCounter + 1) % this.shadowUpdateInterval;
    if (this.shadowFrameCounter === 0) {
      renderer.shadowMap.needsUpdate = true;
    }
  }

  /**
   * Aligns the active directional sun shadow frustum around the viewport focus point
   * with texel snapping to keep real-time shadows crisp, grounded, and shimmer-free
   * in Editor, Play Mode, and StandaloneRuntime.
   */
  updateEditorShadows(focusCenter: THREE.Vector3, cameraPos?: THREE.Vector3) {
    if (!this.shadowsEnabled || this.isSoftwareGl || this.is2dMode) return;
    let sunLight: THREE.DirectionalLight | null = null;
    if (this._lastStudioActive) {
      sunLight = this.keyLight;
      if (this.editorSkyActive && !this.weatherActive) {
        this._shadowSunDir.copy(EDITOR_SUN_DIR).normalize();
      } else {
        this._shadowSunDir.copy(this.keyLight.position).sub(this.keyLight.target.position);
        if (this._shadowSunDir.lengthSq() < 0.001) this._shadowSunDir.set(0.45, 0.78, 0.42);
        this._shadowSunDir.normalize();
      }
    } else {
      for (const rt of this.runtimes.values()) {
        if (
          rt.light instanceof THREE.DirectionalLight &&
          rt.light.castShadow &&
          this.isVisibleInHierarchy(rt.group)
        ) {
          sunLight = rt.light;
          rt.light.getWorldPosition(this._cullObjPos);
          rt.light.target.getWorldPosition(this._boundsVecB);
          this._shadowSunDir.copy(this._cullObjPos).sub(this._boundsVecB);
          if (this._shadowSunDir.lengthSq() < 0.001) this._shadowSunDir.set(0.45, 0.78, 0.42);
          this._shadowSunDir.normalize();
          break;
        }
      }
    }
    if (!sunLight || !sunLight.castShadow) return;

    const dist = cameraPos ? cameraPos.distanceTo(focusCenter) : 22;
    const nextExtent = Math.max(18, Math.min(54, dist * 0.85));
    const shadowMapSize = Math.max(256, sunLight.shadow.mapSize.x || 1024);
    const texelSize = (nextExtent * 2) / shadowMapSize;

    // Build stable orthonormal basis perpendicular to the sun direction for texel snapping
    const worldUp = Math.abs(this._shadowSunDir.y) > 0.95 ? this._boundsVecA.set(0, 0, 1) : this._boundsVecA.set(0, 1, 0);
    this._editorShadowRight.crossVectors(worldUp, this._shadowSunDir).normalize();
    this._editorShadowUp.crossVectors(this._shadowSunDir, this._editorShadowRight).normalize();

    const tx = Math.round(focusCenter.dot(this._editorShadowRight) / texelSize) * texelSize;
    const ty = Math.round(focusCenter.dot(this._editorShadowUp) / texelSize) * texelSize;
    const tz = focusCenter.dot(this._shadowSunDir);

    this._editorShadowTarget
      .set(0, 0, 0)
      .addScaledVector(this._editorShadowRight, tx)
      .addScaledVector(this._editorShadowUp, ty)
      .addScaledVector(this._shadowSunDir, tz);

    const sunDist = Math.max(36, nextExtent * 1.9);
    this._editorShadowPos.copy(this._editorShadowTarget).addScaledVector(this._shadowSunDir, sunDist);

    if (sunLight === this.keyLight) {
      sunLight.position.copy(this._editorShadowPos);
      sunLight.target.position.copy(this._editorShadowTarget);
      sunLight.target.updateMatrixWorld();
    } else if (sunLight.parent) {
      sunLight.parent.worldToLocal(this._boundsVecC.copy(this._editorShadowPos));
      sunLight.position.copy(this._boundsVecC);
      sunLight.target.position.copy(this._editorShadowTarget);
      sunLight.target.updateMatrixWorld();
    }

    if (Math.abs(nextExtent - this._editorShadowExtent) > 0.5) {
      this._editorShadowExtent = nextExtent;
      const cam = sunLight.shadow.camera;
      cam.left = -nextExtent;
      cam.right = nextExtent;
      cam.top = nextExtent;
      cam.bottom = -nextExtent;
      cam.near = 0.5;
      cam.far = sunDist + nextExtent * 2.2;
      cam.updateProjectionMatrix();
    }
  }

  syncSkyboxCamera(cameraPos: THREE.Vector3, cameraFar = 500) {
    if (this.editorSkyDome.visible) {
      this.editorSkyDome.position.copy(cameraPos);
      this.editorSkyDome.scale.setScalar(Math.max(60, cameraFar * 0.85));
    }
    if (!this.skyboxGroup.visible) return;
    this.skyboxGroup.position.copy(cameraPos);
    const holder = this.skyboxGroup.children[0];
    if (holder) {
      const baseScale = Number(holder.userData.baseScale || 1);
      const userScale = Number(holder.userData.userScale || 1);
      const maxDim = Number(holder.userData.maxDim || 90);
      const desired = baseScale * userScale;
      const safeLimit = Math.max(0.01, (cameraFar * 0.40) / Math.max(0.001, maxDim * 0.5));
      holder.scale.setScalar(Math.min(desired, safeLimit));
    }
  }

  private clearSkyboxModel() {
    while (this.skyboxGroup.children.length) {
      const child = this.skyboxGroup.children[0];
      child.traverse((n) => {
        const m = n as THREE.Mesh;
        if (m.isMesh) {
          m.geometry?.dispose();
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          mats.forEach((mat) => {
            const bm = mat as THREE.MeshBasicMaterial;
            bm?.map?.dispose?.();
            bm?.dispose?.();
          });
        }
      });
      this.skyboxGroup.remove(child);
    }
    this.skyboxGroup.visible = false;
  }

  private clearSkyboxTextures() {
    if (this.skyboxTex) { this.skyboxTex.dispose(); this.skyboxTex = null; }
    if (this.skyboxEnvTex) { this.skyboxEnvTex.dispose(); this.skyboxEnvTex = null; }
    const fallbackEnv = (this.editorSkyActive && this.editorSkyEnvTex) ? this.editorSkyEnvTex : this.defaultEnvTex;
    if (fallbackEnv) {
      this.scene.environment = fallbackEnv;
      this.scene.environmentIntensity = 0.5;
    }
    this.scene.backgroundBlurriness = 0;
    this.scene.backgroundIntensity = 1;
    this.scene.backgroundRotation.set(0, 0, 0);
  }

  private convertSkyboxMeshMaterials(model: THREE.Object3D, intensity: number) {
    model.traverse((n) => {
      const m = n as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = false;
      m.receiveShadow = false;
      m.frustumCulled = false;
      m.renderOrder = -1000;
      const hasVertexColors = Boolean(m.geometry?.getAttribute('color'));
      const srcMats = Array.isArray(m.material) ? m.material : [m.material];
      const converted = srcMats.map((srcMat) => {
        const std = srcMat as THREE.MeshStandardMaterial | undefined;
        const chosenMap = std?.map ?? std?.emissiveMap ?? null;
        let baseColor = new THREE.Color('#ffffff');
        if (std?.emissiveMap && !std?.map) {
          const em = std.emissive && std.emissive.getHex() !== 0 ? std.emissive : null;
          baseColor = em ? em.clone() : new THREE.Color('#ffffff');
        } else if (std?.color) {
          baseColor = (std.color.getHex() === 0 && std?.emissive && std.emissive.getHex() !== 0)
            ? std.emissive.clone()
            : std.color.clone();
        }
        const hasAlphaMap = Boolean(std?.alphaMap);
        const isTransparent = Boolean(std?.transparent || hasAlphaMap || (std?.opacity !== undefined && std.opacity < 0.999));
        const basic = new THREE.MeshBasicMaterial({
          color: baseColor.clone().multiplyScalar(Math.max(0.05, intensity)),
          map: chosenMap,
          alphaMap: std?.alphaMap ?? null,
          alphaTest: std?.alphaTest ?? 0,
          side: THREE.DoubleSide,
          depthWrite: false,
          depthTest: true,
          fog: false,
          toneMapped: false,
          vertexColors: hasVertexColors,
          transparent: isTransparent,
          opacity: std?.opacity ?? 1,
        });
        basic.userData.baseColor = baseColor;
        if (basic.map) {
          basic.map.colorSpace = THREE.SRGBColorSpace;
          if (Math.abs(basic.map.repeat.x) <= 1.001 && Math.abs(basic.map.repeat.y) <= 1.001) {
            basic.map.wrapS = THREE.ClampToEdgeWrapping;
            basic.map.wrapT = THREE.ClampToEdgeWrapping;
          }
          basic.map.needsUpdate = true;
        }
        if (basic.alphaMap) {
          if (Math.abs(basic.alphaMap.repeat.x) <= 1.001 && Math.abs(basic.alphaMap.repeat.y) <= 1.001) {
            basic.alphaMap.wrapS = THREE.ClampToEdgeWrapping;
            basic.alphaMap.wrapT = THREE.ClampToEdgeWrapping;
          }
          basic.alphaMap.needsUpdate = true;
        }
        return basic;
      });
      m.material = converted.length === 1 ? converted[0] : converted;
    });
  }

  private buildEnvFromSkyboxModel(holder: THREE.Object3D, intensity: number) {
    if (!this.rendererRef) return;
    try {
      const envScene = new THREE.Scene();
      const clone = holder.clone(true);
      envScene.add(clone);
      const cubeTarget = new THREE.WebGLCubeRenderTarget(128, {
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
      });
      const cubeCam = new THREE.CubeCamera(0.1, 400, cubeTarget);
      cubeCam.update(this.rendererRef, envScene);
      const pmrem = new THREE.PMREMGenerator(this.rendererRef);
      pmrem.compileCubemapShader();
      this.skyboxEnvTex = pmrem.fromCubemap(cubeTarget.texture).texture;
      this.scene.environment = this.skyboxEnvTex;
      this.scene.environmentIntensity = Math.min(2, intensity * 0.75);
      pmrem.dispose();
      cubeTarget.dispose();
    } catch {
      // ignore fallback when renderer isn't ready for cubemap readback
    }
  }

  private applyEnvironment(project: Project) {
    const env = project.environment;
    const is2d = resolveEngineMode(project) === '2d';
    const isSkybox = !is2d && env.background === 'skybox' && Boolean(env.skybox?.dataUrl || env.skybox?.bakedDataUrl);
    if (isSkybox && env.skybox) {
      const sb = env.skybox;
      const bakedSig = sb.bakedDataUrl ? `${sb.bakedDataUrl.length}:${sb.bakedDataUrl.slice(-24)}` : 'nobake';
      const assetSig = `${sb.kind}:${sb.format}:${sb.name}:${sb.dataUrl.length}:${sb.dataUrl.slice(-32)}:${bakedSig}`;
      const rotRad = THREE.MathUtils.degToRad(sb.rotation || 0);
      if (assetSig !== this.skyboxSig) {
        this.skyboxSig = assetSig;
        this.backgroundSig = '';
        const seq = ++this.skyboxSeq;
        this.clearSkyboxModel();
        this.clearSkyboxTextures();
        const applyEquirectangular = (texture: THREE.Texture) => {
          this.skyboxTex = texture;
          this._savedGameBg = texture;
          this._savedGameBgIntensity = sb.intensity ?? 1;
          this.scene.background = texture;
          this.scene.backgroundIntensity = sb.intensity ?? 1;
          this.scene.backgroundBlurriness = sb.blur ?? 0;
          this.scene.backgroundRotation.set(0, THREE.MathUtils.degToRad(sb.rotation || 0), 0);
          if (this.rendererRef) {
            const pmrem = new THREE.PMREMGenerator(this.rendererRef);
            pmrem.compileEquirectangularShader();
            this.skyboxEnvTex = pmrem.fromEquirectangular(texture).texture;
            this.scene.environment = this.skyboxEnvTex;
            this.scene.environmentIntensity = Math.min(2.5, (sb.intensity ?? 1) * 0.85);
            pmrem.dispose();
          }
          this.syncEditorSkyAndLighting();
        };
        this.skyboxPromise = loadSkyboxAsset(sb).then(async ({ texture, model }) => {
          if (seq !== this.skyboxSeq) {
            texture?.dispose();
            return;
          }
          if (texture) {
            applyEquirectangular(texture);
          } else if (model) {
            // Try on-demand 3D -> 360° equirectangular bake with real PBR lighting & textures
            if (this.rendererRef) {
              try {
                const baked = await bakeModelToEquirectangular360(model, {
                  renderer: this.rendererRef,
                  cubeSize: 768,
                  width: 1536,
                  quality: 0.93,
                  skyTopColor: env.colorA,
                  skyBottomColor: env.colorB,
                  intensity: 1,
                });
                if (seq !== this.skyboxSeq) return;
                const bakedTex = await loadEquirectangularTexture(baked.dataUrl);
                if (seq !== this.skyboxSeq) {
                  bakedTex.dispose();
                  return;
                }
                applyEquirectangular(bakedTex);
                return;
              } catch {
                // Fall back to live 3D skybox holder below
              }
            }
            if (seq !== this.skyboxSeq) return;
            model.updateMatrixWorld(true);
            const box = new THREE.Box3().setFromObject(model);
            const center = new THREE.Vector3();
            const size = new THREE.Vector3();
            box.getCenter(center);
            box.getSize(size);
            const maxDim = Math.max(size.x, size.y, size.z, 0.001);
            const baseScale = 90 / maxDim;
            model.position.sub(center);
            this.convertSkyboxMeshMaterials(model, sb.intensity ?? 1);
            const holder = new THREE.Group();
            holder.add(model);
            const userScale = Math.max(0.1, sb.scale || 1);
            holder.scale.setScalar(baseScale * userScale);
            holder.userData.baseScale = baseScale;
            holder.userData.userScale = userScale;
            holder.userData.maxDim = maxDim;
            this.skyboxGroup.add(holder);
            this.skyboxGroup.rotation.set(0, THREE.MathUtils.degToRad(sb.rotation || 0), 0);
            this.skyboxGroup.visible = true;
            const fallbackBg = new THREE.Color(env.colorB || '#20242c');
            this._savedGameBg = fallbackBg;
            this._savedGameBgIntensity = sb.intensity ?? 1;
            this.scene.background = fallbackBg;
            this.buildEnvFromSkyboxModel(holder, sb.intensity ?? 1);
            this.syncEditorSkyAndLighting();
          }
        }).catch(() => {
          // keep fallback background cleanly
        });
      } else {
        // Live update manual skybox parameters (rotation, intensity, blur, scale)
        this.scene.backgroundIntensity = sb.intensity ?? 1;
        this.scene.backgroundBlurriness = sb.blur ?? 0;
        this.scene.backgroundRotation.set(0, rotRad, 0);
        if (this.skyboxEnvTex) {
          this.scene.environmentIntensity = Math.min(2.5, (sb.intensity ?? 1) * 0.85);
        }
        if (this.skyboxGroup.visible) {
          this.skyboxGroup.rotation.set(0, rotRad, 0);
          const holder = this.skyboxGroup.children[0];
          if (holder) {
            holder.userData.userScale = Math.max(0.1, sb.scale || 1);
          }
          this.skyboxGroup.traverse((n) => {
            const m = n as THREE.Mesh;
            if (!m.isMesh) return;
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            const s = Math.max(0.05, sb.intensity ?? 1);
            for (const mat of mats) {
              if (mat instanceof THREE.MeshBasicMaterial) {
                const base = (mat.userData.baseColor as THREE.Color | undefined) ?? new THREE.Color('#ffffff');
                mat.color.copy(base).multiplyScalar(s);
              }
            }
          });
        }
      }
    } else {
      if (this.skyboxSig) {
        this.skyboxSig = '';
        this.skyboxSeq++;
        this.clearSkyboxModel();
        this.clearSkyboxTextures();
      }
      const sig = JSON.stringify({ bg: env.background, a: env.colorA, b: env.colorB });
      if (sig !== this.backgroundSig) {
        this.backgroundSig = sig;
        if (this.backgroundTex) this.backgroundTex.dispose();
        this.backgroundTex = null;
        if (env.background === 'solid') {
          const solidBg = new THREE.Color(env.colorB);
          this._savedGameBg = solidBg;
          this._savedGameBgIntensity = 1;
          this.scene.background = solidBg;
        } else {
          const c = document.createElement('canvas');
          c.width = 8; c.height = 256;
          const ctx = c.getContext('2d')!;
          const g = ctx.createLinearGradient(0, 0, 0, 256);
          g.addColorStop(0, env.colorA);
          g.addColorStop(1, env.colorB);
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, 8, 256);
          const tex = new THREE.CanvasTexture(c);
          tex.colorSpace = THREE.SRGBColorSpace;
          this.backgroundTex = tex;
          this._savedGameBg = tex;
          this._savedGameBgIntensity = 1;
          this.scene.background = tex;
        }
      }
    }
    this.scene.fog = !is2d && env.fogEnabled ? new THREE.Fog(env.fogColor, env.fogNear, env.fogFar) : null;

    const hasUserLights = project.objects.some(
      (o) => o.kind === 'light' && o.visible && (this.collectionVisible.get(o.collectionId) ?? true),
    );
    const studioMode = env.studioLightMode ?? 'auto';
    const studioActive = studioMode === 'on' || (studioMode === 'auto' && !hasUserLights);
    this._lastStudioActive = studioActive;
    this.shadowsEnabled = !is2d && (env.shadowsEnabled ?? true);
    this.globalExposure = Math.max(0.1, Math.min(4, env.exposure ?? 1.05));
    this.envReflectionIntensity = Math.max(0, Math.min(3, env.reflectionIntensity ?? 0.75));
    this.envRealtimeReflections = !is2d && (env.realtimeReflections ?? true);

    this.keyLight.intensity = is2d ? 0 : (studioActive ? 1.55 : 0);
    this.keyLight.castShadow = !is2d && studioActive && this.shadowsEnabled;
    this.fillLight.intensity = is2d ? 0 : (studioActive ? 0.55 : 0);

    this.ambient.color.set(env.ambientColor);
    this.ambient.intensity = is2d ? Math.max(1.1, env.ambientIntensity) : env.ambientIntensity;
    const giOn = !is2d && (env.giEnabled ?? true);
    this.hemi.color.set(env.ambientColor);
    this.hemi.groundColor.set(env.giGroundColor ?? '#3d414a');
    this.hemi.intensity = giOn ? (env.giIntensity ?? 0.65) : 0;

    const envMult = isSkybox && env.skybox ? (env.skybox.intensity ?? 1) : 1;
    this._savedGameBgIntensity = envMult;
    this.weatherBaseExposure = this.globalExposure;
    this.weatherBaseEnvMult = this.envReflectionIntensity * envMult;
    this.weatherBaseBgMult = envMult;
    this.weatherActive = !is2d && Boolean(env.weather?.enabled);
    this.weather.syncConfig(is2d ? null : env.weather);

    if (!this.weatherActive) {
      this.keyLight.position.set(5, 9, 6);
      this.keyLight.color.set('#fffdf9');
      this.fillLight.color.set('#dfe4ec');
      this.scene.backgroundIntensity = this.weatherBaseBgMult;
      this.lastReflDayFactor = -1;
      this.lastReflCloudDark = -1;
      this.lastReflFlash = 0;
      (this.gridMaterial.uniforms.uMinor.value as THREE.Color).set('#61656d');
      (this.gridMaterial.uniforms.uMajor.value as THREE.Color).set('#818691');
      this.gridMaterial.uniforms.uFogStrength.value = 0;
      for (const rt of this.runtimes.values()) {
        if (rt.kind === 'light' && rt.light && rt.baseLightIntensity !== undefined) {
          rt.light.intensity = rt.baseLightIntensity;
          if (rt.baseLightColor) rt.light.color.copy(rt.baseLightColor);
        }
      }
    }

    if (!this.envRealtimeReflections && this.scene.environment === this.realtimeEnvTex) {
      this.scene.environment = this.skyboxEnvTex ?? this.defaultEnvTex;
    }
    this.scene.environmentIntensity = is2d ? 0.35 : Math.min(3, this.envReflectionIntensity * envMult);
    this.lastWeatherEnvIntensity = this.scene.environmentIntensity;

    const edSettings = useSettings.getState();
    const gridOn = this.gridEnabled && env.gridVisible && edSettings.editor.defaultGridVisible;
    const gridOpacity = Math.max(0.05, Math.min(1, edSettings.themePrefs.gridOpacity ?? 0.85));
    this.gridMaterial.uniforms.uIs2d.value = is2d ? 1 : 0;
    this.gridMaterial.uniforms.uGridAlpha.value = gridOn ? gridOpacity : 0;
    this.grid.visible = !this.playHelpersHidden && gridOn;

    if (!is2d && edSettings.themePrefs.viewportBgOverride && edSettings.themePrefs.viewportBgColor && !this.playHelpersHidden) {
      this.scene.background = new THREE.Color(edSettings.themePrefs.viewportBgColor);
    }

    this.syncEditorSkyAndLighting();

    if (!is2d) {
      const sunVec: Vec3 = [this.keyLight.position.x, this.keyLight.position.y, this.keyLight.position.z];
      const sunHex = `#${this.keyLight.color.getHexString()}`;
      waterSystem.setSun(sunVec, sunHex);
      waterSystem.setEnvironment(
        env.colorA || '#5f93d6',
        env.colorB || '#bfd9f5',
        env.fogEnabled ? (env.fogColor || '#bfd9f5') : null,
        env.fogNear ?? 40,
        env.fogFar ?? 220,
      );
      globalIlluminationSystem.setSunContext(sunVec, sunHex);
    }
  }

  markReflectionsDirty() {
    this.reflectionDirty = true;
  }

  /**
   * Advances dynamic day/night cycles, automatic random weather events, clouds,
   * lightning flashes, and 3D rain/snow/dust/mist particles, applying TRUE dark-night
   * and storm lighting to the scene in both Editor and Runtime.
   */
  stepWeather(dt: number, cameraPos: THREE.Vector3, cameraFar = 500) {
    if (!this.project) return;
    const is2d = resolveEngineMode(this.project) === '2d';
    if (is2d || !this.weatherActive) {
      if (this.weather.group.visible) {
        this.weather.syncConfig(null);
      }
      return;
    }
    const env = this.project.environment;
    const hasImportedSkybox =
      env.background === 'skybox' &&
      Boolean(env.skybox?.dataUrl || env.skybox?.bakedDataUrl);

    const lf = this.weather.step(dt, cameraPos, cameraFar, hasImportedSkybox);
    if (!lf.active) return;

    // Apply TRUE Day/Night + Weather lighting (night is genuinely dark!)
    this.keyLight.position.copy(lf.keyPosition);
    this.keyLight.color.copy(lf.keyColor);
    this.keyLight.intensity = lf.keyIntensity;
    this.keyLight.castShadow = this.shadowsEnabled && lf.keyIntensity > 0.03;

    this.fillLight.color.copy(lf.fillColor);
    this.fillLight.intensity = lf.fillIntensity;

    this.ambient.color.copy(lf.ambientColor);
    this.ambient.intensity = lf.ambientIntensity;

    this.hemi.color.copy(lf.hemiSkyColor);
    this.hemi.groundColor.copy(lf.hemiGroundColor);
    this.hemi.intensity = lf.hemiIntensity;

    // Modulate user directional/ambient sun lights with day/night cycle while keeping point/spot/area lamps bright at night!
    for (const rt of this.runtimes.values()) {
      if (rt.kind !== 'light' || !rt.light || !rt.lightData || rt.baseLightIntensity === undefined) continue;
      if (rt.lightData.type === 'directional' || rt.lightData.type === 'ambient') {
        rt.light.intensity = rt.baseLightIntensity * lf.sceneSunScale;
        if (rt.baseLightColor) {
          rt.light.color.copy(rt.baseLightColor).lerp(
            rt.lightData.type === 'directional' ? lf.keyColor : lf.ambientColor,
            1 - lf.dayFactor * 0.7,
          );
        }
      }
    }

    // Crush IBL environment & imported skybox glow at night so no daytime brightness lingers
    const envInt = Math.min(3, Math.max(0.005, this.weatherBaseEnvMult * lf.envIntensityMult));
    this.scene.environmentIntensity = envInt;
    this.lastWeatherEnvIntensity = envInt;
    this.scene.backgroundIntensity = Math.max(0.008, this.weatherBaseBgMult * lf.bgIntensityMult);
    this.globalExposure = Math.max(0.25, Math.min(4, this.weatherBaseExposure * lf.exposureMult));

    // Dim live unbaked 3D skybox holder meshes too so night truly darkens everything
    if (this.skyboxGroup.visible) {
      const s = Math.max(0.01, this.weatherBaseBgMult * lf.bgIntensityMult);
      this.skyboxGroup.traverse((n) => {
        const m = n as THREE.Mesh;
        if (!m.isMesh) return;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          if (mat instanceof THREE.MeshBasicMaterial) {
            const base = (mat.userData.baseColor as THREE.Color | undefined) ?? new THREE.Color('#ffffff');
            mat.color.copy(base).multiplyScalar(s);
          }
        }
      });
    }

    // Darken visual editor grid lines at night and blend into atmospheric weather fog
    const gScale = lf.groundLightScale;
    (this.gridMaterial.uniforms.uMinor.value as THREE.Color).set('#61656d').multiplyScalar(Math.max(0.14, gScale));
    (this.gridMaterial.uniforms.uMajor.value as THREE.Color).set('#818691').multiplyScalar(Math.max(0.18, gScale));
    (this.gridMaterial.uniforms.uFogColor.value as THREE.Color).copy(lf.fogColor);
    this.gridMaterial.uniforms.uFogStrength.value = lf.fogActive ? Math.max(lf.fogStrength, (1 - lf.dayFactor) * 0.28) : 0;

    // Trigger periodic realtime reflection probe updates as day/night or storms evolve
    if (
      Math.abs(lf.dayFactor - this.lastReflDayFactor) > 0.045 ||
      Math.abs(lf.cloudDarkness - this.lastReflCloudDark) > 0.08 ||
      (lf.lightningFlash > 0.35 && this.lastReflFlash <= 0.35)
    ) {
      this.reflectionDirty = true;
      this.lastReflDayFactor = lf.dayFactor;
      this.lastReflCloudDark = lf.cloudDarkness;
    }
    this.lastReflFlash = lf.lightningFlash;

    // Dynamic atmospheric fog driven by weather & twilight/night
    if (lf.fogActive) {
      if (!this.weatherFog) {
        this.weatherFog = new THREE.Fog(lf.fogColor.getHex(), lf.fogNear, lf.fogFar);
      } else {
        this.weatherFog.color.copy(lf.fogColor);
        this.weatherFog.near = lf.fogNear;
        this.weatherFog.far = lf.fogFar;
      }
      this.scene.fog = this.weatherFog;
    } else if (!env.fogEnabled) {
      this.scene.fog = null;
    }

    // Sync sky reflections, sun direction/color, and fog to Water 3D and Global Illumination
    const sunHex = `#${lf.keyColor.getHexString()}`;
    const sunDir: Vec3 = [
      lf.keyPosition.x - this._editorShadowTarget.x,
      lf.keyPosition.y - this._editorShadowTarget.y,
      lf.keyPosition.z - this._editorShadowTarget.z,
    ];
    waterSystem.setSun(sunDir, sunHex);
    this._waterTmpTop.copy(lf.hemiSkyColor);
    this._waterTmpHorizon.copy(lf.hemiSkyColor).lerp(lf.fogColor, 0.52);
    waterSystem.setEnvironment(
      `#${this._waterTmpTop.getHexString()}`,
      `#${this._waterTmpHorizon.getHexString()}`,
      lf.fogActive ? `#${lf.fogColor.getHexString()}` : null,
      lf.fogNear,
      lf.fogFar,
    );
    globalIlluminationSystem.setSunContext(sunDir, sunHex);
  }

  private getMaxAnisotropy(): number {
    if (!this.rendererRef || this.isSoftwareGl) return 1;
    const cap = this.rendererRef.capabilities.getMaxAnisotropy();
    const pref = Math.max(1, Math.min(16, this.resourcePrefs.textureAnisotropy || 4));
    const deviceCap = this.isMobile ? Math.min(4, Math.max(1, cap)) : Math.max(1, cap);
    return Math.min(pref, deviceCap);
  }

  applyPerformanceSettings(perf: PerformancePrefs, resources: ResourcesPrefs) {
    const resolved = resolveEffectivePerformancePrefs(perf);
    const texChanged =
      resolved.textureStreaming !== this.perfPrefs.textureStreaming ||
      resolved.generateMipmaps !== this.perfPrefs.generateMipmaps ||
      resolved.lazyResourceLoading !== this.perfPrefs.lazyResourceLoading ||
      resolved.transmissionEnabled !== this.perfPrefs.transmissionEnabled ||
      resources.maxTextureSize !== this.resourcePrefs.maxTextureSize ||
      resources.textureFilter !== this.resourcePrefs.textureFilter ||
      resources.textureAnisotropy !== this.resourcePrefs.textureAnisotropy;

    const prevProbe = this.perfPrefs.reflectionProbeQuality;
    this.perfPrefs = resolved;
    this.resourcePrefs = { ...resources };

    if (resolved.reflectionProbeQuality !== prevProbe) {
      if (this.cubeTarget) { this.cubeTarget.dispose(); this.cubeTarget = null; this.cubeCamera = null; }
      if (this.realtimeEnvTarget) { this.realtimeEnvTarget.dispose(); this.realtimeEnvTarget = null; this.realtimeEnvTex = null; }
      this.currentProbeSize = 0;
      this.reflectionDirty = resolved.reflectionProbeQuality !== 'off';
    }

    if (!resolved.distanceCullingEnabled) {
      this.restoreAllDistanceCulled();
    }
    if (!resolved.meshLodEnabled) {
      this.restoreAllLodLevels();
    }

    if (texChanged && this.project) {
      this.rebuildMaterials(this.project);
    }
  }

  setLiveFpsEstimate(fps: number) {
    if (Number.isFinite(fps) && fps > 0) this.liveFpsEstimate = fps;
  }

  private setRuntimeLodGeometry(rt: Runtime, lod: 0 | 1 | 2) {
    if (!rt.mesh || !rt.lod0Geo) return;
    const targetGeo =
      lod === 2 && rt.lod2Geo ? rt.lod2Geo :
      lod >= 1 && rt.lod1Geo ? rt.lod1Geo :
      rt.lod0Geo;
    if (rt.mesh.geometry !== targetGeo) {
      rt.mesh.geometry = targetGeo;
      if (rt.outlineMesh) rt.outlineMesh.geometry = targetGeo;
      if (rt.selectionOutlines?.length) {
        for (let i = 0; i < rt.selectionOutlines.length; i++) {
          rt.selectionOutlines[i].geometry = targetGeo;
        }
      }
    }
    const wantShadow = lod === 2 ? false : (rt.origCastShadow ?? true);
    if (rt.mesh.castShadow !== wantShadow) {
      rt.mesh.castShadow = wantShadow;
    }
    rt.activeLod = lod;
  }

  private restoreAllLodLevels() {
    for (const rt of this.runtimes.values()) {
      if (rt.mesh && rt.lod0Geo && (rt.activeLod ?? 0) !== 0) {
        this.setRuntimeLodGeometry(rt, 0);
      }
    }
    this.lastLodSimplified = 0;
  }

  private restoreAllDistanceCulled() {
    let restored = 0;
    for (const rt of this.runtimes.values()) {
      if (rt.group.userData.__perfCulled) {
        rt.group.visible = Boolean(rt.group.userData.__origVisibleBeforeCull ?? true);
        rt.group.userData.__perfCulled = false;
        delete rt.group.userData.__origVisibleBeforeCull;
        restored += 1;
      }
    }
    this.lastCulledMeshes = 0;
    return restored;
  }

  applyDistanceCulling(camera: THREE.Camera | null | undefined) {
    if (!camera) {
      if (this.lastCulledMeshes > 0) this.restoreAllDistanceCulled();
      if (this.lastLodSimplified > 0) this.restoreAllLodLevels();
      return;
    }
    const doDistCull = Boolean(this.perfPrefs.distanceCullingEnabled);
    const doLod = Boolean(this.perfPrefs.meshLodEnabled) && !this.editMode;
    if (!doDistCull && this.lastCulledMeshes > 0) this.restoreAllDistanceCulled();
    if (!doLod && this.lastLodSimplified > 0) this.restoreAllLodLevels();
    if (!doDistCull && !doLod) return;

    const maxDist = Math.max(20, this.perfPrefs.maxDrawDistance || 250);
    const lodBias = Math.max(0.35, Math.min(2.5, this.perfPrefs.lodBias || 1));
    camera.getWorldPosition(this._cullCamPos);
    camera.updateMatrixWorld();
    this._cullProjScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this._cullFrustum.setFromProjectionMatrix(this._cullProjScreen);

    let culled = 0;
    let simplified = 0;
    let lodBuildsThisFrame = 0;

    for (const rt of this.runtimes.values()) {
      // Never distance-cull cameras, lights, sky/terrain, armatures, or currently selected objects
      if (
        rt.kind === 'camera' ||
        rt.kind === 'light' ||
        rt.kind === 'terrain' ||
        rt.kind === 'armature' ||
        this.selectedIds.has(rt.id)
      ) {
        if (rt.group.userData.__perfCulled) {
          rt.group.visible = Boolean(rt.group.userData.__origVisibleBeforeCull ?? true);
          rt.group.userData.__perfCulled = false;
          delete rt.group.userData.__origVisibleBeforeCull;
        }
        if (rt.mesh && rt.lod0Geo && (rt.activeLod ?? 0) !== 0) {
          this.setRuntimeLodGeometry(rt, 0);
        }
        continue;
      }
      const obj = this.objById.get(rt.id);
      if (obj && !obj.visible) continue;
      rt.group.getWorldPosition(this._cullObjPos);
      const geo = rt.lod0Geo ?? rt.mesh?.geometry;
      if (geo && !geo.boundingSphere) geo.computeBoundingSphere();
      const maxScale = Math.max(
        Math.abs(rt.group.scale.x),
        Math.abs(rt.group.scale.y),
        Math.abs(rt.group.scale.z),
        0.01,
      );
      const radius = (geo?.boundingSphere?.radius ?? 1.2) * maxScale;
      const dist = this._cullCamPos.distanceTo(this._cullObjPos);

      if (doDistCull && dist - radius > maxDist) {
        if (!rt.group.userData.__perfCulled) {
          rt.group.userData.__origVisibleBeforeCull = rt.group.visible;
          rt.group.userData.__perfCulled = true;
        }
        rt.group.visible = false;
        culled += 1;
        continue;
      } else if (rt.group.userData.__perfCulled) {
        rt.group.visible = Boolean(rt.group.userData.__origVisibleBeforeCull ?? true);
        rt.group.userData.__perfCulled = false;
        delete rt.group.userData.__origVisibleBeforeCull;
      }

      if (doLod && rt.mesh && rt.lod0Geo && !rt.skin) {
        const effRatio = (dist / Math.max(0.65, radius)) / lodBias;
        let desiredLod: 0 | 1 | 2 = 0;
        if (effRatio > 42) desiredLod = 2;
        else if (effRatio > 18) desiredLod = 1;

        if (desiredLod === 1 && !rt.lod1Geo && lodBuildsThisFrame < 4) {
          lodBuildsThisFrame += 1;
          rt.lod1Geo = buildLodGeometry(rt.lod0Geo, 0.45) ?? rt.lod0Geo;
        } else if (desiredLod === 2 && !rt.lod2Geo && lodBuildsThisFrame < 4) {
          lodBuildsThisFrame += 1;
          rt.lod2Geo = buildLodGeometry(rt.lod0Geo, 0.18) ?? rt.lod1Geo ?? rt.lod0Geo;
        }

        if (desiredLod > 0) {
          const canUseDesired =
            (desiredLod === 2 && Boolean(rt.lod2Geo)) ||
            (desiredLod === 1 && Boolean(rt.lod1Geo));
          const applied: 0 | 1 | 2 = canUseDesired ? desiredLod : (rt.lod1Geo ? 1 : 0);
          if (rt.activeLod !== applied) this.setRuntimeLodGeometry(rt, applied);
          if (applied > 0 && rt.lod0Geo !== (applied === 2 ? rt.lod2Geo : rt.lod1Geo)) {
            simplified += 1;
          }
        } else if ((rt.activeLod ?? 0) !== 0) {
          this.setRuntimeLodGeometry(rt, 0);
        }
      }
    }
    this.lastCulledMeshes = culled;
    this.lastLodSimplified = simplified;
  }

  pruneUnusedGpuMemory(): { freedTextures: number; freedReflectionProbe: boolean; freedShadowMaps: number } {
    let freedTextures = 0;
    let freedReflectionProbe = false;
    let freedShadowMaps = 0;

    // Collect texture asset IDs actively referenced by compiled materials
    const activeTexIds = new Set<string>();
    if (this.project) {
      for (const m of this.project.materials) {
        if (!this.materials.has(m.id)) continue;
        if (m.textureId) activeTexIds.add(m.textureId);
        if (m.normalTextureId) activeTexIds.add(m.normalTextureId);
        if (m.bumpTextureId) activeTexIds.add(m.bumpTextureId);
        if (m.roughnessTextureId) activeTexIds.add(m.roughnessTextureId);
        if (m.metalnessTextureId) activeTexIds.add(m.metalnessTextureId);
        if (m.aoTextureId) activeTexIds.add(m.aoTextureId);
        if (m.emissiveTextureId) activeTexIds.add(m.emissiveTextureId);
        if (m.alphaTextureId) activeTexIds.add(m.alphaTextureId);
      }
    }
    const maxTexKey = this.perfPrefs.textureStreaming ? (this.resourcePrefs.maxTextureSize || 0) : 0;
    for (const [key, tex] of [...this.imageCache]) {
      const [id, , sz] = key.split(':');
      const isOutdatedSize = sz !== undefined && Number(sz) !== maxTexKey;
      if (!activeTexIds.has(id) || isOutdatedSize) {
        tex.dispose();
        this.imageCache.delete(key);
        freedTextures += 1;
      }
    }

    if (this.perfPrefs.reflectionProbeQuality === 'off') {
      if (this.cubeTarget) { this.cubeTarget.dispose(); this.cubeTarget = null; this.cubeCamera = null; freedReflectionProbe = true; }
      if (this.realtimeEnvTarget) { this.realtimeEnvTarget.dispose(); this.realtimeEnvTarget = null; this.realtimeEnvTex = null; freedReflectionProbe = true; }
      this.currentProbeSize = 0;
    }

    if (this.rendererRef && !this.rendererRef.shadowMap.enabled) {
      this.scene.traverse((obj) => {
        if ((obj instanceof THREE.DirectionalLight || obj instanceof THREE.SpotLight || obj instanceof THREE.PointLight) && obj.shadow?.map) {
          obj.shadow.map.dispose();
          obj.shadow.map = null;
          freedShadowMaps += 1;
        }
      });
    }

    return { freedTextures, freedReflectionProbe, freedShadowMaps };
  }

  updateRealtimeReflections(force = false, extraHidden: THREE.Object3D[] = []) {
    if (!this.rendererRef || !this.project) return;
    const probeQuality = this.perfPrefs.reflectionProbeQuality;
    if (
      probeQuality === 'off' ||
      this.isSoftwareGl ||
      !this.envRealtimeReflections ||
      this.shading === 'solid' ||
      this.shading === 'wireframe'
    ) {
      const baseEnv = (this.editorSkyActive && this.editorSkyEnvTex)
        ? this.editorSkyEnvTex
        : (this.skyboxEnvTex ?? this.defaultEnvTex);
      if (baseEnv && this.scene.environment !== baseEnv) {
        this.scene.environment = baseEnv;
      }
      return;
    }
    if (!force && !this.reflectionDirty) return;
    const now = performance.now();
    const minIntervalMs =
      probeQuality === 'low' ? 1200 :
      probeQuality === 'medium' ? 500 :
      this.isMobile ? 400 : 250;
    if (!force && now - this.lastReflectionAt < minIntervalMs) return;

    try {
      const desiredProbeSize =
        probeQuality === 'low' ? 64 :
        probeQuality === 'medium' ? 128 :
        this.isMobile ? 128 : 256;
      if (!this.cubeTarget || this.currentProbeSize !== desiredProbeSize) {
        if (this.cubeTarget) this.cubeTarget.dispose();
        this.currentProbeSize = desiredProbeSize;
        this.cubeTarget = new THREE.WebGLCubeRenderTarget(desiredProbeSize, {
          type: THREE.HalfFloatType,
          generateMipmaps: probeQuality !== 'low',
          minFilter: probeQuality === 'low' ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter,
        });
        this.cubeCamera = new THREE.CubeCamera(0.2, 260, this.cubeTarget);
      }
      if (!this.pmremGen) {
        this.pmremGen = new THREE.PMREMGenerator(this.rendererRef);
        this.pmremGen.compileCubemapShader();
      }
      const hidden: Array<[THREE.Object3D, boolean]> = [];
      const hideNode = (o: THREE.Object3D | undefined | null) => {
        if (!o) return;
        hidden.push([o, o.visible]);
        o.visible = false;
      };
      hideNode(this.helperGroup);
      for (const o of extraHidden) hideNode(o);
      for (const rt of this.runtimes.values()) {
        hideNode(rt.lightIcon);
        hideNode(rt.lightPickSphere);
        hideNode(rt.lightGizmo);
        hideNode(rt.lightHelper);
        hideNode(rt.cameraIcon);
        if (rt.armature) {
          hideNode(rt.armature.lines);
          hideNode(rt.armature.joints);
          hideNode(rt.armature.selectedLine);
        }
      }

      const prevEnv = this.scene.environment;
      const prevEnvIntensity = this.scene.environmentIntensity;
      this.scene.environment = (this.editorSkyActive && this.editorSkyEnvTex)
        ? this.editorSkyEnvTex
        : (this.skyboxEnvTex ?? this.defaultEnvTex);
      this.scene.environmentIntensity = this.weatherActive
        ? Math.min(1.5, this.lastWeatherEnvIntensity * 0.65)
        : Math.min(1.5, this.envReflectionIntensity * 0.65);

      this.cubeCamera!.position.set(0, 1.35, 0);
      if (this.editorSkyDome.visible) {
        this._editorDomePrevPos.copy(this.editorSkyDome.position);
        this._editorDomePrevScale.copy(this.editorSkyDome.scale);
        this.editorSkyDome.position.copy(this.cubeCamera!.position);
        this.editorSkyDome.scale.setScalar(200);
      }
      if (this.skyboxGroup.visible) {
        this.syncSkyboxCamera(this.cubeCamera!.position, 260);
      }
      const weatherDome = this.weather.group.children[0];
      if (this.weatherActive && weatherDome) {
        this._weatherDomeTmp.copy(weatherDome.position);
        this.weather.setDomeCenter(this.cubeCamera!.position);
      }
      this.cubeCamera!.update(this.rendererRef, this.scene);
      if (this.editorSkyDome.visible) {
        this.editorSkyDome.position.copy(this._editorDomePrevPos);
        this.editorSkyDome.scale.copy(this._editorDomePrevScale);
      }
      if (this.weatherActive && weatherDome) {
        this.weather.setDomeCenter(this._weatherDomeTmp);
      }
      const nextTarget = this.pmremGen.fromCubemap(this.cubeTarget.texture);
      if (this.realtimeEnvTarget) this.realtimeEnvTarget.dispose();
      this.realtimeEnvTarget = nextTarget;
      this.realtimeEnvTex = nextTarget.texture;
      this.scene.environment = nextTarget.texture;
      this.scene.environmentIntensity = this.weatherActive ? this.lastWeatherEnvIntensity : this.envReflectionIntensity;

      for (const [o, v] of hidden) o.visible = v;
      if (!this.scene.environment) {
        this.scene.environment = prevEnv;
        this.scene.environmentIntensity = prevEnvIntensity;
      }
      this.reflectionDirty = false;
      this.lastReflectionAt = now;
    } catch {
      // Ignore probe capture fallback if WebGL context is busy
    }
  }

  private rebuildMaterials(project: Project) {
    const alive = new Set(project.materials.map((m) => m.id));
    const maxAniso = this.getMaxAnisotropy();
    const maxTexSize = this.perfPrefs.textureStreaming ? (this.resourcePrefs.maxTextureSize || 0) : 0;
    const texOpts = {
      maxTextureSize: maxTexSize,
      textureFilter: this.resourcePrefs.textureFilter,
      generateMipmaps: this.perfPrefs.generateMipmaps,
      transmissionEnabled: this.perfPrefs.transmissionEnabled,
    };
    const visibleMaterialIds = this.perfPrefs.lazyResourceLoading
      ? new Set(project.objects.filter((o) => o.visible && o.mesh?.materialId).map((o) => o.mesh!.materialId!))
      : null;

    for (const [id, entry] of [...this.materials]) {
      if (!alive.has(id)) {
        entry.mat.dispose();
        entry.textures.forEach((t) => t.dispose());
        this.materials.delete(id);
      }
    }
    for (const mat of project.materials) {
      if (visibleMaterialIds && !visibleMaterialIds.has(mat.id) && !this.materials.has(mat.id)) {
        continue;
      }
      const key = `${JSON.stringify(mat)}|aniso:${maxAniso}|max:${maxTexSize}|flt:${texOpts.textureFilter}|mip:${texOpts.generateMipmaps ? 1 : 0}|trans:${texOpts.transmissionEnabled ? 1 : 0}`;
      const hit = this.materials.get(mat.id);
      if (hit && hit.key === key) continue;
      if (hit) { hit.mat.dispose(); hit.textures.forEach((t) => t.dispose()); }
      const compiled = compileMaterial(mat, project.textures, this.imageCache, maxAniso, texOpts);
      const isCheckerGroundMat =
        mat.name.includes('Chão Quadriculado') ||
        Boolean(mat.textureId && project.textures.some((t) => t.id === mat.textureId && t.name === 'Unity_Checker_Gray'));
      if (isCheckerGroundMat) {
        compiled.material.polygonOffset = true;
        compiled.material.polygonOffsetFactor = 2;
        compiled.material.polygonOffsetUnits = 2;
        if (compiled.material.map) {
          compiled.material.map.anisotropy = Math.min(8, Math.max(4, maxAniso));
          compiled.material.map.minFilter = THREE.LinearMipmapLinearFilter;
          compiled.material.map.magFilter = THREE.LinearFilter;
          compiled.material.map.needsUpdate = true;
        }
      }
      this.materials.set(mat.id, { key, mat: compiled.material, textures: compiled.textures });
    }
  }

  getMaterial(matId: string | null | undefined): THREE.MeshStandardMaterial {
    if (!matId) return this.defaultMaterial;
    return this.materials.get(matId)?.mat ?? this.defaultMaterial;
  }

  private createRuntime(obj: SceneObject): Runtime {
    const group = new THREE.Group();
    group.name = obj.name;
    group.userData.objectId = obj.id;
    const rt: Runtime = { id: obj.id, kind: obj.kind, group, sigs: {} };

    if (obj.kind === 'mesh') {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.defaultMaterial);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.objectId = obj.id;
      const outlineMat = createOutlineMaterial();
      const outlineMesh = new THREE.Mesh(mesh.geometry, outlineMat);
      outlineMesh.name = 'outlineMesh';
      outlineMesh.userData.helper = true;
      outlineMesh.castShadow = false;
      outlineMesh.receiveShadow = false;
      outlineMesh.frustumCulled = false;
      outlineMesh.renderOrder = 2;
      outlineMesh.raycast = () => {};
      outlineMesh.visible = false;
      mesh.add(outlineMesh);
      group.add(mesh);
      rt.mesh = mesh;
      rt.outlineMesh = outlineMesh;
      rt.outlineMat = outlineMat;
    } else if (obj.kind === 'light') {
      const icon = new THREE.Mesh(
        new THREE.SphereGeometry(0.085, 14, 10),
        new THREE.MeshBasicMaterial({ color: obj.light?.color ?? '#ffffff' }),
      );
      icon.userData.helper = true;
      icon.userData.objectId = obj.id;
      icon.name = 'lightIcon';
      icon.renderOrder = 10;
      const pick = new THREE.Mesh(
        new THREE.SphereGeometry(0.28, 12, 8),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
      );
      pick.userData.helper = true;
      pick.userData.objectId = obj.id;
      pick.name = 'lightPickSphere';
      const gizmo = new THREE.Group();
      gizmo.userData.helper = true;
      gizmo.name = 'lightGizmo';
      group.add(icon, pick, gizmo);
      rt.lightIcon = icon;
      rt.lightPickSphere = pick;
      rt.lightGizmo = gizmo;
    } else if (obj.kind === 'camera') {
      const cam = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
      group.add(cam);
      rt.camera = cam;
      const icon = createCameraIcon(obj.camera);
      icon.userData.objectId = obj.id;
      group.add(icon);
      rt.cameraIcon = icon;
    } else if (obj.kind === 'armature') {
      rt.armature = new ArmatureRuntime(group);
    } else if (obj.kind === 'empty' || obj.kind === 'group') {
      if (!obj.helperHidden && !obj.ui2d) {
        const axes = new THREE.AxesHelper(0.5);
        axes.userData.helper = true;
        group.add(axes);
      }
    } else if (obj.kind === 'particles') {
      const sys = new ParticleSystem(obj.particles!);
      const geo = sys.buildGeometry();
      const points = new THREE.Points(geo, particleMaterial());
      points.userData.objectId = obj.id;
      points.frustumCulled = false;
      group.add(points);
      rt.particles = sys;
      rt.particlePoints = points;
    } else if (obj.kind === 'vfx') {
      const vfxData = obj.vfx ?? createDefaultVfxData(obj.name);
      const vfxRt = new VfxInstanceRuntime(vfxData);
      vfxRt.group.userData.objectId = obj.id;
      vfxRt.group.traverse((child) => {
        child.userData.objectId = obj.id;
        child.frustumCulled = false;
      });
      group.add(vfxRt.group);
      const pick = new THREE.Mesh(
        new THREE.SphereGeometry(0.45, 12, 8),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
      );
      pick.userData.helper = true;
      pick.userData.objectId = obj.id;
      pick.name = 'vfxPickSphere';
      group.add(pick);
      rt.vfx = vfxRt;
      rt.vfxPickSphere = pick;
    } else if (obj.kind === 'cloth') {
      const sys = new ClothSim(obj.cloth!);
      const geo = sys.buildGeometry();
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
        color: obj.cloth?.color ?? '#c8cdd6', roughness: 0.85, metalness: 0, side: THREE.DoubleSide,
      }));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.objectId = obj.id;
      group.add(mesh);
      rt.cloth = sys;
      rt.clothMesh = mesh;
    } else if (obj.kind === 'hair') {
      const sys = new HairSim(obj.hair!);
      const lines = new THREE.LineSegments(
        sys.buildGeometry(),
        new THREE.LineBasicMaterial({ color: obj.hair?.color ?? '#3a2a20' }),
      );
      lines.userData.objectId = obj.id;
      lines.frustumCulled = false;
      group.add(lines);
      rt.hair = sys;
      rt.hairLines = lines;
    } else if (obj.kind === 'terrain') {
      const tData = obj.terrain ?? createDefaultTerrainData();
      const geo = buildTerrainGeometry(tData);
      const tMat = createTerrainPbrMaterial();
      const tMesh = new THREE.Mesh(geo, tMat);
      tMesh.castShadow = true;
      tMesh.receiveShadow = true;
      tMesh.userData.objectId = obj.id;
      group.add(tMesh);
      rt.terrainMesh = tMesh;
      rt.mesh = tMesh;
      rt.material = tMat;
      assetManager.acquireGeometry(`terrain:${obj.id}`, () => geo);
    }
    this.scene.add(group);
    return rt;
  }

  private updateRuntime(rt: Runtime, obj: SceneObject, project: Project) {
    rt.group.name = obj.name;
    rt.group.visible = obj.visible && (this.collectionVisible.get(obj.collectionId) ?? true);
    this.applyTransform(rt.group, obj.transform);

    if (obj.kind === 'mesh' && rt.mesh && obj.mesh) {
      const sig = JSON.stringify(obj.modifiers ?? []) + '|' + hashSample(obj.mesh) + '|' + (obj.mesh.materialId ?? '') + '|' + (obj.meshRev ?? 0) + '|' + this.editMode;
      if (rt.meshSig !== sig) {
        rt.meshSig = sig;
        this.rebuildMesh(rt, obj, project);
      }
      const matData = project.materials.find((m) => m.id === obj.mesh!.materialId);
      const mat = this.getMaterial(obj.mesh.materialId);
      rt.material = mat;
      rt.baseColor = mat.color.clone();
      const customSig = matData?.customShader?.enabled
        ? `${matData.id}:${matData.color}:${matData.customShader.intensity ?? 1}:${matData.transparent}:${matData.doubleSided}:${matData.wireframe}:${matData.customShader.vertexCode}:${matData.customShader.fragmentCode}`
        : '';
      if (customSig) {
        if (!rt.customShaderMat || rt.customShaderSig !== customSig) {
          rt.customShaderMat?.dispose();
          rt.customShaderMat = compileCustomShaderMaterial(matData!);
          rt.customShaderSig = customSig;
        }
      } else if (rt.customShaderMat) {
        rt.customShaderMat.dispose();
        rt.customShaderMat = undefined;
        rt.customShaderSig = '';
      }
      this.syncMeshStylizedMaterial(rt, obj, matData, mat);
      const eff = this.effectiveShaderModel(matData);
      rt.mesh.material = this.shading === 'solid'
        ? this.clayMaterial
        : this.shading === 'wireframe'
          ? this.wireMaterial
          : rt.customShaderMat
            ? rt.customShaderMat
            : eff !== 'pbr' && rt.stylizedMat
              ? rt.stylizedMat
              : mat;
      if (obj.skin) {
        rt.mesh.frustumCulled = false;
        const armObj = project.objects.find((o) => o.id === obj.skin!.armatureId);
        const armRt = obj.skin ? this.runtimes.get(obj.skin.armatureId) : undefined;
        if (armObj?.armature && armRt?.armature) {
          const source = rt.meshData!;
          const skinRev = String(obj.meshRev ?? 0);
          if (!rt.skin || rt.sigs.skinRev !== skinRev || rt.skin.source.positions.length !== source.positions.length) {
            rt.skin = buildSkin(source, armObj.armature, obj.skin.influences);
            rt.sigs.skinRev = skinRev;
          } else {
            rt.skin.source = source;
          }
        }
      } else {
        rt.skin = undefined;
        rt.mesh.frustumCulled = true;
      }
    }

    if (obj.kind === 'terrain' && rt.terrainMesh && obj.terrain) {
      const splatLen = obj.terrain.splatWeights?.length ?? 0;
      const paintLen = obj.terrain.paintColors?.length ?? 0;
      const tSig = `${obj.meshRev ?? 0}:${obj.terrain.width}x${obj.terrain.depth}:${obj.terrain.segmentsX}x${obj.terrain.segmentsZ}:${obj.terrain.waterLevel}:${obj.terrain.maxHeight}:${obj.terrain.seed}:${obj.terrain.heights.length}:${splatLen}:${paintLen}:${JSON.stringify(obj.terrain.colors ?? {})}`;
      if (rt.sigs.terrain !== tSig) {
        rt.sigs.terrain = tSig;
        if (!updateTerrainGeometryInPlace(rt.terrainMesh.geometry, obj.terrain)) {
          const geo = buildTerrainGeometry(obj.terrain);
          rt.terrainMesh.geometry.dispose();
          rt.terrainMesh.geometry = geo;
        }
        const physBody = this.physics.getBody(obj.id);
        if (physBody) {
          physBody.terrain = { data: obj.terrain, transform: obj.transform };
        }
      }
    }

    if (obj.kind === 'light' && obj.light) {
      this.updateLight(rt, obj, obj.light);
    }
    if (obj.kind === 'camera' && obj.camera) {
      this.updateCamera(rt, obj, obj.camera);
    }
    if (obj.kind === 'armature' && obj.armature && rt.armature) {
      const sig = JSON.stringify(obj.armature.bones);
      if (rt.armatureSig !== sig) {
        rt.armatureSig = sig;
        rt.armature.build(obj.armature);
      }
    }
    if (obj.kind === 'particles' && obj.particles) {
      const sig = JSON.stringify(obj.particles);
      if (rt.sigs.particles !== sig) {
        rt.sigs.particles = sig;
        rt.particles = new ParticleSystem(obj.particles);
        if (rt.particlePoints) {
          this.syncParticleGeometry(rt);
        }
      }
    }
    if (obj.kind === 'vfx' && obj.vfx && rt.vfx) {
      const sig = JSON.stringify(obj.vfx);
      if (rt.sigs.vfx !== sig) {
        rt.sigs.vfx = sig;
        rt.vfx.updateData(obj.vfx);
        rt.vfx.group.traverse((child) => {
          child.userData.objectId = obj.id;
          child.frustumCulled = false;
        });
      }
    }
    if (obj.kind === 'cloth' && obj.cloth) {
      const sig = JSON.stringify(obj.cloth);
      if (rt.sigs.cloth !== sig) {
        rt.sigs.cloth = sig;
        rt.cloth = new ClothSim(obj.cloth);
        if (rt.clothMesh) {
          rt.clothMesh.geometry.dispose();
          rt.clothMesh.geometry = rt.cloth.buildGeometry();
          (rt.clothMesh.material as THREE.MeshStandardMaterial).color.set(obj.cloth.color);
        }
      }
    }
    if (obj.kind === 'hair' && obj.hair) {
      const sig = JSON.stringify(obj.hair);
      if (rt.sigs.hair !== sig) {
        rt.sigs.hair = sig;
        rt.hair = new HairSim(obj.hair);
        if (rt.hairLines) {
          rt.hairLines.geometry.dispose();
          rt.hairLines.geometry = rt.hair.buildGeometry();
          (rt.hairLines.material as THREE.LineBasicMaterial).color.set(obj.hair.color);
        }
      }
    }
  }

  private rebuildMesh(rt: Runtime, obj: SceneObject, project: Project) {
    if (!obj.mesh || !rt.mesh) return;
    const base = cloneMeshData(obj.mesh);
    const evaluated = this.editMode ? base : evaluateModifiers(base, obj.modifiers ?? []);
    const modifiersActive = !this.editMode && (obj.modifiers ?? []).some((m) => m.enabled);
    const geo = toBufferGeometry(evaluated, false, !modifiersActive);
    addSphericalUVs(geo, evaluated);
    ensureSmoothOutlineNormals(geo);
    const curGeo = rt.mesh.geometry;
    if (rt.lod2Geo && rt.lod2Geo !== rt.lod0Geo && rt.lod2Geo !== rt.lod1Geo && rt.lod2Geo !== curGeo) rt.lod2Geo.dispose();
    if (rt.lod1Geo && rt.lod1Geo !== rt.lod0Geo && rt.lod1Geo !== curGeo) rt.lod1Geo.dispose();
    if (rt.lod0Geo && rt.lod0Geo !== curGeo) rt.lod0Geo.dispose();
    curGeo.dispose();
    rt.mesh.geometry = geo;
    rt.lod0Geo = geo;
    rt.lod1Geo = undefined;
    rt.lod2Geo = undefined;
    rt.activeLod = 0;
    rt.origCastShadow = rt.mesh.castShadow;
    if (rt.outlineMesh) rt.outlineMesh.geometry = geo;
    if (rt.selectionOutlines?.length) {
      for (let i = 0; i < rt.selectionOutlines.length; i++) {
        rt.selectionOutlines[i].geometry = geo;
      }
    }
    rt.meshData = evaluated;
    rt.baseMeshData = base;
    rt.triToFace = visibleTriangleFaceMap(evaluated);
    rt.skin = undefined;
    if (obj.skin) {
      rt.mesh.frustumCulled = false;
      const armObj = project.objects.find((o) => o.id === obj.skin!.armatureId);
      if (armObj?.armature) {
        rt.skin = buildSkin(evaluated, armObj.armature, obj.skin.influences);
        rt.sigs.skinRev = String(obj.meshRev ?? 0);
      }
    } else {
      rt.mesh.frustumCulled = true;
    }
    const matData = project.materials.find((m) => m.id === obj.mesh!.materialId);
    const eff = this.effectiveShaderModel(matData);
    rt.mesh.material = this.shading === 'solid'
      ? this.clayMaterial
      : this.shading === 'wireframe'
        ? this.wireMaterial
        : eff !== 'pbr' && rt.stylizedMat
          ? rt.stylizedMat
          : (rt.material ?? this.defaultMaterial);
  }

  private syncMeshStylizedMaterial(
    rt: Runtime,
    obj: SceneObject,
    matData: MaterialData | undefined,
    pbrMat: THREE.MeshStandardMaterial,
  ) {
    const eff = this.effectiveShaderModel(matData);
    if (eff === 'pbr' || !rt.mesh) return;
    const baseMap = pbrMat.map ?? null;
    const mapId = baseMap?.uuid ?? null;
    const matId = matData?.id ?? '__default__';
    const vc = Boolean(matData?.vertexColors);
    if (
      !rt.stylizedMat ||
      rt.stylizedMatId !== matId ||
      rt.stylizedMapId !== mapId ||
      rt.stylizedVertexColors !== vc
    ) {
      rt.stylizedMat?.dispose();
      const sourceMat: MaterialData = matData ?? {
        id: '__default__',
        name: 'Default',
        color: `#${pbrMat.color.getHexString()}`,
        roughness: pbrMat.roughness,
        metallic: pbrMat.metalness,
        emissive: '#000000',
        emissiveIntensity: 0,
        opacity: pbrMat.opacity,
        transparent: pbrMat.transparent,
        doubleSided: pbrMat.side === THREE.DoubleSide,
        flatShading: pbrMat.flatShading,
        wireframe: pbrMat.wireframe,
        textureId: null,
        textureScale: 1,
        nodes: null,
      };
      rt.stylizedMat = createStylizedMaterial(sourceMat, baseMap);
      rt.stylizedMatId = matId;
      rt.stylizedMapId = mapId;
      rt.stylizedVertexColors = vc;
    }
    if (obj.mesh && rt.mesh) {
      const ms = normalizeObjectMotionStyle(obj.motionStyle);
      const sx = Math.max(0.05, 1 - ms.squash * 0.45);
      const sy = Math.max(0.05, 1 + ms.squash * 0.65);
      const sz = Math.max(0.008, (1 - ms.squash * 0.45) * (1 - ms.flattenZ * 0.985));
      rt.mesh.scale.set(sx, sy, sz);
    }
  }

  private styleLightDir = new THREE.Vector3(0.5, 0.8, 0.55).normalize();
  private styleLightColor = new THREE.Color('#fff6ea');
  private styleLightTmp = new THREE.Vector3();

  updateStylizedMaterials(timeSec: number) {
    if (!this.project) return;
    const projStyle = normalizeProjectStyle(this.project.style);
    let lightIntensity = 1.4;

    if (projStyle.useCustomLight) {
      const az = THREE.MathUtils.degToRad(projStyle.lightAzimuth);
      const el = THREE.MathUtils.degToRad(projStyle.lightElevation);
      const cosEl = Math.cos(el);
      this.styleLightDir.set(Math.sin(az) * cosEl, Math.sin(el), Math.cos(az) * cosEl).normalize();
      this.styleLightColor.set(projStyle.highlightColor);
      lightIntensity = 1.2 + projStyle.highlightStrength * 0.8;
    } else {
      let bestLight: THREE.Light | null = null;
      let bestScore = -1;
      for (const rt of this.runtimes.values()) {
        if (!rt.light || !this.isVisibleInHierarchy(rt.group)) continue;
        if (rt.light instanceof THREE.AmbientLight || rt.light instanceof THREE.HemisphereLight) continue;
        const score = rt.light.intensity * (rt.light instanceof THREE.DirectionalLight ? 1.5 : 1);
        if (score > bestScore) {
          bestScore = score;
          bestLight = rt.light;
        }
      }
      const chosen = bestLight ?? this.keyLight;
      if (chosen instanceof THREE.DirectionalLight || chosen instanceof THREE.SpotLight) {
        chosen.getWorldPosition(this.styleLightDir);
        chosen.target.getWorldPosition(this.styleLightTmp);
        this.styleLightDir.sub(this.styleLightTmp).normalize();
      } else if (chosen instanceof THREE.RectAreaLight) {
        chosen.getWorldDirection(this.styleLightDir).negate().normalize();
      } else {
        chosen.getWorldPosition(this.styleLightDir).normalize();
      }
      if (this.styleLightDir.lengthSq() < 0.001) this.styleLightDir.set(0.5, 0.8, 0.55).normalize();
      this.styleLightColor.copy(chosen.color);
      lightIntensity = chosen.intensity;
    }

    // Gather active Outline3D / Outline2D scene resource nodes
    type OutlineCfg = { color: string; width: number; opacity: number; jitter: number };
    let globalNodeOutline: OutlineCfg | null = null;
    const matNodeOutlines = new Map<string, OutlineCfg>();
    const objNodeOutlines = new Map<string, OutlineCfg>();
    for (const o of this.project.objects) {
      if (!o.visible) continue;
      const cls = o.godotNode?.className;
      if (cls !== 'Outline3D' && cls !== 'Outline2D') continue;
      const props = o.godotNode?.properties;
      if (!props || props.enabled === false) continue;
      const cfg: OutlineCfg = {
        color: typeof props.color === 'string' && props.color ? props.color : '#0b0c12',
        width: typeof props.width === 'number' && Number.isFinite(props.width) ? Math.max(0, props.width) : 0.024,
        opacity: typeof props.opacity === 'number' && Number.isFinite(props.opacity) ? Math.max(0, Math.min(1, props.opacity)) : 1,
        jitter: typeof props.jitter === 'number' && Number.isFinite(props.jitter) ? Math.max(0, props.jitter) : 0,
      };
      const scope = typeof props.targetScope === 'string' ? props.targetScope : 'global';
      if (scope === 'object' && typeof props.targetObjectId === 'string' && props.targetObjectId) {
        objNodeOutlines.set(props.targetObjectId, cfg);
      } else if (scope === 'material' && typeof props.targetMaterialId === 'string' && props.targetMaterialId) {
        matNodeOutlines.set(props.targetMaterialId, cfg);
      } else {
        globalNodeOutline = cfg;
      }
    }

    for (const rt of this.runtimes.values()) {
      if (rt.kind !== 'mesh' || !rt.mesh) continue;
      const obj = this.project.objects.find((o) => o.id === rt.id);
      if (!obj) continue;
      const matData = obj.mesh?.materialId ? this.project.materials.find((m) => m.id === obj.mesh!.materialId) : undefined;
      const matStyle = normalizeMaterialStyle(matData?.style);
      const ms = normalizeObjectMotionStyle(obj.motionStyle);

      // Apply manual squash/stretch & 2D Z-flattening without mutating saved transform.scale
      const sx = Math.max(0.05, 1 - ms.squash * 0.45);
      const sy = Math.max(0.05, 1 + ms.squash * 0.65);
      const sz = Math.max(0.008, (1 - ms.squash * 0.45) * (1 - ms.flattenZ * 0.985));
      rt.mesh.scale.set(sx, sy, sz);

      const boilAmount = ms.boilAmount > 0.0001 ? ms.boilAmount : projStyle.motionBoil;
      const boilFps = ms.boilAmount > 0.0001 ? Math.max(1, ms.boilRate) : Math.max(1, projStyle.motionBoilFps);
      const boilSeed = Math.floor(timeSec * boilFps);

      const eff = this.effectiveShaderModel(matData);
      if (this.shading === 'material' || this.shading === 'rendered') {
        if (rt.customShaderMat) {
          rt.customShaderMat.uniforms.uTime.value = timeSec;
          rt.customShaderMat.uniforms.uIntensity.value = matData?.customShader?.intensity ?? 1.0;
          rt.mesh.material = rt.customShaderMat;
        } else if (eff !== 'pbr') {
          if (rt.material) this.syncMeshStylizedMaterial(rt, obj, matData, rt.material);
          if (rt.stylizedMat && matData) {
            syncStylizedMaterial(
              rt.stylizedMat,
              matData,
              matStyle,
              projStyle,
              this.styleLightDir,
              this.styleLightColor,
              lightIntensity,
              eff,
              boilAmount,
              boilSeed,
              ms.smearAmount,
              ms.smearAngle,
            );
            if (this.weatherActive && !projStyle.useCustomLight) {
              const u = rt.stylizedMat.uniforms;
              const lf = this.weather.lighting;
              (u.uAmbientColor.value as THREE.Color).lerp(lf.ambientColor, 1 - lf.dayFactor * 0.4);
              u.uAmbientLift.value *= lf.groundLightScale;
              if (eff === 'flat2d') {
                (u.uLightTint.value as THREE.Color).multiplyScalar(lf.groundLightScale);
              }
            }
            rt.mesh.material = rt.stylizedMat;
          }
        } else if (rt.material) {
          rt.mesh.material = rt.material;
        }
      }

      if (rt.outlineMesh && rt.outlineMat) {
        const objNodeCfg = objNodeOutlines.get(obj.id) ?? null;
        const matNodeCfg = obj.mesh?.materialId ? (matNodeOutlines.get(obj.mesh.materialId) ?? null) : null;
        const resolvedOutline: OutlineCfg | null =
          objNodeCfg
          ?? matNodeCfg
          ?? (matStyle.outlineEnabled
            ? {
                color: matStyle.outlineColor,
                width: matStyle.outlineWidth,
                opacity: matStyle.outlineOpacity,
                jitter: matStyle.outlineJitter,
              }
            : null)
          ?? globalNodeOutline
          ?? (projStyle.outlineEnabled
            ? {
                color: projStyle.outlineColor,
                width: projStyle.outlineWidth,
                opacity: projStyle.outlineOpacity,
                jitter: projStyle.outlineJitter,
              }
            : null);

        const matOpacity = matData?.opacity ?? 1;
        const effectiveOpacity = resolvedOutline
          ? resolvedOutline.opacity * (matData?.transparent ? matOpacity : 1)
          : 0;
        const showOutline =
          !obj.isSprite2d &&
          this.shading !== 'wireframe' &&
          this.shading !== 'solid' &&
          resolvedOutline !== null &&
          resolvedOutline.width > 0.0001 &&
          effectiveOpacity > 0.05 &&
          matOpacity >= 0.15;
        rt.outlineMesh.visible = showOutline;
        if (showOutline && resolvedOutline) {
          rt.mesh.updateWorldMatrix(true, false);
          const worldDet = rt.mesh.matrixWorld.determinant();
          const desiredSide = worldDet < 0 ? THREE.FrontSide : THREE.BackSide;
          if (rt.outlineMat.side !== desiredSide) {
            rt.outlineMat.side = desiredSide;
          }
          const wantsTransparent = effectiveOpacity < 0.999;
          if (rt.outlineMat.transparent !== wantsTransparent) {
            rt.outlineMat.transparent = wantsTransparent;
          }
          rt.outlineMat.depthWrite = false;
          const u = rt.outlineMat.uniforms;
          u.uColor.value.set(resolvedOutline.color);
          u.uWidth.value = resolvedOutline.width;
          u.uOpacity.value = effectiveOpacity;
          u.uJitter.value = resolvedOutline.jitter;
          u.uBoilSeed.value = boilSeed;
          u.uSmearAmount.value = ms.smearAmount;
          const rad = (ms.smearAngle * Math.PI) / 180;
          u.uSmearDir.value.set(Math.cos(rad), Math.sin(rad));
        }
      }
    }
  }

  private syncLightGizmo(rt: Runtime, obj: SceneObject, data: LightData) {
    if (!rt.lightGizmo) return;
    const isSelected = this.selectedIds.has(obj.id);
    const showDetail = isSelected && data.showGizmo !== false;
    const colorHex = effectiveLightColorHex(data);
    const sig = JSON.stringify({
      type: data.type,
      sel: isSelected,
      detail: showDetail,
      color: colorHex,
      ground: data.groundColor ?? colorHex,
      distance: data.distance,
      angle: Math.round(data.angle * 1000),
      penumbra: Math.round(data.penumbra * 1000),
      width: data.width,
      height: data.height,
      shadowRange: data.shadowRange ?? 16,
    });
    if (rt.sigs.lightGizmo === sig) return;
    rt.sigs.lightGizmo = sig;

    while (rt.lightGizmo.children.length) {
      const ch = rt.lightGizmo.children[0];
      ch.traverse((n) => {
        const g = (n as THREE.Line).geometry;
        g?.dispose?.();
        const m = (n as THREE.Line).material;
        if (Array.isArray(m)) m.forEach((mm) => mm.dispose());
        else m?.dispose?.();
      });
      rt.lightGizmo.remove(ch);
    }

    const baseColor = new THREE.Color(colorHex);
    const primaryColor = isSelected ? baseColor.clone().lerp(new THREE.Color('#b6abff'), 0.32) : baseColor;
    const opacity = isSelected ? 0.92 : 0.42;
    const subOpacity = isSelected ? 0.45 : 0.2;

    const addSegments = (pts: THREE.Vector3[], col: THREE.Color | number, op: number) => {
      if (!pts.length) return;
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: op, depthTest: !isSelected });
      const segs = new THREE.LineSegments(geo, mat);
      segs.userData.helper = true;
      segs.renderOrder = isSelected ? 12 : 9;
      rt.lightGizmo!.add(segs);
    };

    const addCircle = (radius: number, plane: 'xy' | 'xz' | 'yz', zOffset: number, col: THREE.Color | number, op: number, segs = 40) => {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        const c0 = Math.cos(a0) * radius;
        const s0 = Math.sin(a0) * radius;
        const c1 = Math.cos(a1) * radius;
        const s1 = Math.sin(a1) * radius;
        if (plane === 'xy') {
          pts.push(new THREE.Vector3(c0, s0, zOffset), new THREE.Vector3(c1, s1, zOffset));
        } else if (plane === 'xz') {
          pts.push(new THREE.Vector3(c0, zOffset, s0), new THREE.Vector3(c1, zOffset, s1));
        } else {
          pts.push(new THREE.Vector3(zOffset, c0, s0), new THREE.Vector3(zOffset, c1, s1));
        }
      }
      addSegments(pts, col, op);
    };

    const addDirectionArrow = (len: number) => {
      const pts = [
        new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -len),
        new THREE.Vector3(0, 0, -len), new THREE.Vector3(0.11, 0, -len + 0.24),
        new THREE.Vector3(0, 0, -len), new THREE.Vector3(-0.11, 0, -len + 0.24),
        new THREE.Vector3(0, 0, -len), new THREE.Vector3(0, 0.11, -len + 0.24),
        new THREE.Vector3(0, 0, -len), new THREE.Vector3(0, -0.11, -len + 0.24),
      ];
      addSegments(pts, primaryColor, opacity);
    };

    if (data.type === 'point') {
      addCircle(0.24, 'xy', 0, primaryColor, opacity, 24);
      addCircle(0.24, 'xz', 0, primaryColor, opacity, 24);
      if (showDetail) {
        const range = data.distance > 0 ? Math.min(35, data.distance) : 3.2;
        addCircle(range, 'xy', 0, primaryColor, subOpacity, 48);
        addCircle(range, 'xz', 0, primaryColor, subOpacity, 48);
        addCircle(range, 'yz', 0, primaryColor, subOpacity, 48);
        if (data.distance > 0) {
          addSegments([new THREE.Vector3(0, 0, 0), new THREE.Vector3(range, 0, 0)], ACCENT, 0.65);
        }
      }
    } else if (data.type === 'directional') {
      addCircle(0.28, 'xy', 0, primaryColor, opacity, 28);
      // Sun rays
      const rayPts: THREE.Vector3[] = [];
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        rayPts.push(
          new THREE.Vector3(Math.cos(a) * 0.34, Math.sin(a) * 0.34, 0),
          new THREE.Vector3(Math.cos(a) * 0.48, Math.sin(a) * 0.48, 0),
        );
      }
      addSegments(rayPts, primaryColor, opacity);
      addDirectionArrow(showDetail ? 2.6 : 1.1);
      if (showDetail) {
        const sr = Math.min(4, Math.max(0.8, (data.shadowRange ?? 16) * 0.14));
        const r = 0.55;
        addSegments([
          new THREE.Vector3(-r, -r, 0), new THREE.Vector3(-r, -r, -2.2),
          new THREE.Vector3(r, -r, 0), new THREE.Vector3(r, -r, -2.2),
          new THREE.Vector3(r, r, 0), new THREE.Vector3(r, r, -2.2),
          new THREE.Vector3(-r, r, 0), new THREE.Vector3(-r, r, -2.2),
          new THREE.Vector3(-sr, -sr, -2.2), new THREE.Vector3(sr, -sr, -2.2),
          new THREE.Vector3(sr, -sr, -2.2), new THREE.Vector3(sr, sr, -2.2),
          new THREE.Vector3(sr, sr, -2.2), new THREE.Vector3(-sr, sr, -2.2),
          new THREE.Vector3(-sr, sr, -2.2), new THREE.Vector3(-sr, -sr, -2.2),
        ], ACCENT, subOpacity);
      }
    } else if (data.type === 'spot') {
      const len = showDetail ? (data.distance > 0 ? Math.min(24, data.distance) : 6.0) : 1.2;
      const outerR = Math.tan(Math.min(Math.PI / 2 - 0.04, data.angle)) * len;
      addCircle(0.18, 'xy', 0, primaryColor, opacity, 20);
      addDirectionArrow(showDetail ? Math.min(len, 2.2) : 0.9);
      addCircle(outerR, 'xy', -len, primaryColor, showDetail ? opacity : subOpacity, 40);
      const coneRays: THREE.Vector3[] = [];
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        coneRays.push(new THREE.Vector3(0, 0, 0), new THREE.Vector3(Math.cos(a) * outerR, Math.sin(a) * outerR, -len));
      }
      addSegments(coneRays, primaryColor, showDetail ? 0.65 : subOpacity);
      if (showDetail && data.penumbra > 0.02) {
        const innerAngle = Math.max(0.02, data.angle * (1 - data.penumbra));
        const innerR = Math.tan(innerAngle) * len;
        addCircle(innerR, 'xy', -len, ACCENT, 0.72, 32);
        const innerRays: THREE.Vector3[] = [];
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2;
          innerRays.push(new THREE.Vector3(0, 0, 0), new THREE.Vector3(Math.cos(a) * innerR, Math.sin(a) * innerR, -len));
        }
        addSegments(innerRays, ACCENT, 0.45);
      }
    } else if (data.type === 'area') {
      const hw = Math.max(0.05, data.width * 0.5);
      const hh = Math.max(0.05, data.height * 0.5);
      addSegments([
        new THREE.Vector3(-hw, -hh, 0), new THREE.Vector3(hw, -hh, 0),
        new THREE.Vector3(hw, -hh, 0), new THREE.Vector3(hw, hh, 0),
        new THREE.Vector3(hw, hh, 0), new THREE.Vector3(-hw, hh, 0),
        new THREE.Vector3(-hw, hh, 0), new THREE.Vector3(-hw, -hh, 0),
        new THREE.Vector3(-hw, -hh, 0), new THREE.Vector3(hw, hh, 0),
        new THREE.Vector3(hw, -hh, 0), new THREE.Vector3(-hw, hh, 0),
      ], primaryColor, opacity);
      addDirectionArrow(showDetail ? 2.0 : 0.85);
      if (showDetail) {
        const s = 1.25;
        addSegments([
          new THREE.Vector3(-hw, -hh, 0), new THREE.Vector3(-hw * s, -hh * s, -1.6),
          new THREE.Vector3(hw, -hh, 0), new THREE.Vector3(hw * s, -hh * s, -1.6),
          new THREE.Vector3(hw, hh, 0), new THREE.Vector3(hw * s, hh * s, -1.6),
          new THREE.Vector3(-hw, hh, 0), new THREE.Vector3(-hw * s, hh * s, -1.6),
        ], ACCENT, subOpacity);
      }
    } else if (data.type === 'ambient') {
      addCircle(0.32, 'xz', 0, primaryColor, opacity, 32);
      addCircle(0.24, 'xy', 0, primaryColor, subOpacity, 24);
      addCircle(0.24, 'yz', 0, new THREE.Color(data.groundColor ?? colorHex), subOpacity, 24);
    }
  }

  private updateLight(rt: Runtime, obj: SceneObject, rawData: LightData) {
    const data = normalizeLightData(rawData);
    const colorHex = effectiveLightColorHex(data);
    rt.lightData = data;

    if (!rt.light || rt.sigs.lightType !== data.type) {
      rt.sigs.lightType = data.type;
      if (rt.light) {
        if ('target' in rt.light) (rt.light as THREE.DirectionalLight | THREE.SpotLight).target?.removeFromParent();
        (rt.light as any).shadow?.map?.dispose?.();
        rt.light.removeFromParent();
      }
      if (rt.lightHelper) {
        rt.lightHelper.removeFromParent();
        rt.lightHelper = undefined;
      }

      let light: THREE.Light;
      switch (data.type) {
        case 'ambient': {
          light = new THREE.HemisphereLight(colorHex, rawData.groundColor || colorHex, data.intensity);
          break;
        }
        case 'directional': {
          const d = new THREE.DirectionalLight(colorHex, data.intensity);
          d.position.set(0, 0, 0);
          d.target.position.set(0, 0, -1);
          rt.group.add(d.target);
          light = d;
          break;
        }
        case 'spot': {
          const s = new THREE.SpotLight(colorHex, data.intensity, data.distance, data.angle, data.penumbra, data.decay);
          s.position.set(0, 0, 0);
          s.target.position.set(0, 0, -1);
          rt.group.add(s.target);
          light = s;
          break;
        }
        case 'area': {
          const a = new THREE.RectAreaLight(colorHex, data.intensity, data.width, data.height);
          a.position.set(0, 0, 0);
          a.lookAt(0, 0, -1);
          light = a;
          break;
        }
        case 'point':
        default: {
          const p = new THREE.PointLight(colorHex, data.intensity, data.distance, data.decay);
          p.position.set(0, 0, 0);
          light = p;
          break;
        }
      }
      rt.light = light;
      rt.group.add(light);
    }

    const light = rt.light;
    light.color.set(colorHex);
    light.intensity = data.intensity;
    rt.baseLightColor = new THREE.Color(colorHex);
    rt.baseLightIntensity = data.intensity;

    const rawMapSize = data.shadowMapSize ?? (data.type === 'directional' ? 4096 : 2048);
    const maxMapSize = this.isSoftwareGl ? 512 : this.isMobile ? (data.type === 'directional' ? 1024 : 512) : 4096;
    const mapSize = Math.min(rawMapSize, maxMapSize);
    const applyShadowMapSize = (l: THREE.DirectionalLight | THREE.SpotLight | THREE.PointLight) => {
      if (l.shadow.mapSize.x !== mapSize || l.shadow.mapSize.y !== mapSize) {
        l.shadow.map?.dispose();
        l.shadow.map = null;
        l.shadow.mapSize.set(mapSize, mapSize);
        l.shadow.needsUpdate = true;
      }
    };

    if (light instanceof THREE.HemisphereLight) {
      light.groundColor.set(rawData.groundColor || colorHex);
    } else if (light instanceof THREE.DirectionalLight) {
      light.castShadow = Boolean(data.castShadow) && this.shadowsEnabled;
      const range = data.shadowRange ?? 16;
      light.shadow.camera.left = -range;
      light.shadow.camera.right = range;
      light.shadow.camera.top = range;
      light.shadow.camera.bottom = -range;
      light.shadow.camera.near = 0.4;
      light.shadow.camera.far = Math.max(45, range * 3.5);
      light.shadow.camera.updateProjectionMatrix();
      light.shadow.radius = data.shadowRadius ?? 2.5;
      light.shadow.bias = data.shadowBias ?? -0.0004;
      light.shadow.normalBias = 0.025;
      applyShadowMapSize(light);
    } else if (light instanceof THREE.SpotLight) {
      light.distance = data.distance;
      light.decay = data.decay;
      light.angle = data.angle;
      light.penumbra = data.penumbra;
      light.castShadow = Boolean(data.castShadow) && this.shadowsEnabled;
      light.shadow.radius = data.shadowRadius ?? 2.5;
      light.shadow.bias = data.shadowBias ?? -0.0004;
      light.shadow.normalBias = 0.025;
      light.shadow.camera.near = 0.2;
      light.shadow.camera.far = data.distance > 0 ? Math.max(12, data.distance * 1.25) : 60;
      light.shadow.camera.updateProjectionMatrix();
      applyShadowMapSize(light);
    } else if (light instanceof THREE.PointLight) {
      light.distance = data.distance;
      light.decay = data.decay;
      light.castShadow = Boolean(data.castShadow) && this.shadowsEnabled;
      light.shadow.radius = data.shadowRadius ?? 2.5;
      light.shadow.bias = data.shadowBias ?? -0.0004;
      light.shadow.normalBias = 0.035;
      light.shadow.camera.near = 0.2;
      light.shadow.camera.far = data.distance > 0 ? Math.max(12, data.distance * 1.25) : 45;
      light.shadow.camera.updateProjectionMatrix();
      applyShadowMapSize(light);
    } else if (light instanceof THREE.RectAreaLight) {
      light.width = data.width;
      light.height = data.height;
    }

    if (rt.lightIcon) {
      (rt.lightIcon.material as THREE.MeshBasicMaterial).color.set(colorHex);
      rt.lightIcon.userData.objectId = obj.id;
    }
    if (rt.lightPickSphere) {
      rt.lightPickSphere.userData.objectId = obj.id;
    }
    this.syncLightGizmo(rt, obj, data);
    this.reflectionDirty = true;
  }

  private updateCamera(rt: Runtime, obj: SceneObject, data: CameraData) {
    const resolved = resolveCamera(data);
    const sig = JSON.stringify(resolved);
    if (rt.sigs.camera !== sig || !rt.camera) {
      rt.sigs.camera = sig;
      if (rt.camera) rt.camera.removeFromParent();
      let cam: THREE.Camera;
      if (resolved.projection === 'orthographic') {
        const o = new THREE.OrthographicCamera(-resolved.orthoSize, resolved.orthoSize, resolved.orthoSize, -resolved.orthoSize, resolved.near, resolved.far);
        cam = o;
      } else {
        cam = new THREE.PerspectiveCamera(resolved.fov, 16 / 9, resolved.near, resolved.far);
      }
      cam.userData.objectId = obj.id;
      rt.group.add(cam);
      rt.camera = cam;
    }
    if (rt.cameraIcon) updateCameraFrustum(rt.cameraIcon, data);
  }

  private measureBodyBounds(rt: Runtime, obj: SceneObject): {
    radius: number;
    bottomOffset: number;
    halfX: number;
    halfY: number;
    halfZ: number;
    centerLocal: Vec3;
  } {
    rt.group.updateWorldMatrix(true, true);
    rt.group.matrixWorld.decompose(this._physPosScratch, this._physQuatScratch, this._physScaleScratch);
    const unscaledGroup = this._boundsUnscaledMat.compose(
      this._physPosScratch,
      this._physQuatScratch,
      this._boundsVecC.set(1, 1, 1),
    );
    const worldToGroupUnscaled = this._armInvScratch.copy(unscaledGroup).invert();

    const localBox = this._boundsBox.makeEmpty();
    const worldBox = this._boundsWorldBox.makeEmpty();
    const tmpBox = this._boundsTmpBox;
    const relMat = this._boundsRelMat;
    const tmpV = this._boundsVecA;

    const isHelperNode = (node: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = node;
      while (cur) {
        if (cur.userData?.helper) return true;
        if (cur.name === 'outlineMesh' || cur.name === 'cameraBody' || cur.name === 'lightIcon' || cur.name === 'colliderHelpers') return true;
        cur = cur.parent;
      }
      return false;
    };

    const expandMesh = (child: THREE.Mesh) => {
      const geo = child.geometry;
      if (!geo) return;
      const posAttr = geo.getAttribute('position');
      if (!posAttr || posAttr.count === 0) return;
      relMat.multiplyMatrices(worldToGroupUnscaled, child.matrixWorld);
      if (obj.kind === 'armature' || child !== rt.mesh) {
        const step = posAttr.count > 1600 ? Math.ceil(posAttr.count / 900) : 1;
        for (let i = 0; i < posAttr.count; i += step) {
          tmpV.fromBufferAttribute(posAttr, i).applyMatrix4(relMat);
          localBox.expandByPoint(tmpV);
          tmpV.fromBufferAttribute(posAttr, i).applyMatrix4(child.matrixWorld);
          worldBox.expandByPoint(tmpV);
        }
      } else {
        if (!geo.boundingBox) geo.computeBoundingBox();
        if (!geo.boundingBox || geo.boundingBox.isEmpty()) return;
        tmpBox.copy(geo.boundingBox).applyMatrix4(relMat);
        localBox.union(tmpBox);
        tmpBox.copy(geo.boundingBox).applyMatrix4(child.matrixWorld);
        worldBox.union(tmpBox);
      }
    };

    const heldAccessoryRe =
      /\b(sword|espada|weapon|arma|shield|escudo|gun|rifle|pistol|pistola|bow|staff|cajado|axe|machado|hammer|martelo|wand|varinha|knife|faca|blade|backpack|mochila|cape|capa|quiver|aljava)\b/i;
    const isHeldAccessory = (name?: string) => Boolean(name && heldAccessoryRe.test(name.replace(/[_-]+/g, ' ')));

    const visitedMeshes = new Set<THREE.Object3D>();
    const deferredBoneAttached: Array<{ child: THREE.Mesh; name?: string }> = [];
    const expandObject = (root: THREE.Object3D, skipBoneAttached: boolean) => {
      root.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        if (visitedMeshes.has(child) || isHelperNode(child)) return;
        if (skipBoneAttached) {
          const cid = child.userData?.objectId as string | undefined;
          const cObj = cid ? this.objById.get(cid) : undefined;
          if (cObj?.boneAttachment) {
            deferredBoneAttached.push({ child, name: cObj.name });
            return;
          }
        }
        visitedMeshes.add(child);
        expandMesh(child);
      });
    };

    expandObject(rt.group, obj.kind === 'armature');
    if (obj.kind === 'armature' && this.project) {
      for (const other of this.project.objects) {
        if (other.skin?.armatureId === obj.id && !other.boneAttachment) {
          const otherRt = this.runtimes.get(other.id);
          if (otherRt?.mesh) {
            otherRt.group.updateWorldMatrix(true, true);
            expandObject(otherRt.mesh, false);
          }
        }
      }
      const hasCoreBody = !localBox.isEmpty();
      for (const item of deferredBoneAttached) {
        if (visitedMeshes.has(item.child)) continue;
        if (hasCoreBody && isHeldAccessory(item.name)) continue;
        visitedMeshes.add(item.child);
        expandMesh(item.child);
      }
      for (const other of this.project.objects) {
        if (other.boneAttachment?.armatureId !== obj.id) continue;
        if (hasCoreBody && isHeldAccessory(other.name)) continue;
        const otherRt = this.runtimes.get(other.id);
        if (otherRt?.group) {
          otherRt.group.updateWorldMatrix(true, true);
          expandObject(otherRt.group, false);
        }
      }
      if (localBox.isEmpty() && obj.armature?.bones?.length) {
        for (const b of obj.armature.bones) {
          tmpV.set(b.head[0], b.head[1], b.head[2]).applyMatrix4(rt.group.matrixWorld);
          worldBox.expandByPoint(tmpV);
          tmpV.applyMatrix4(worldToGroupUnscaled);
          localBox.expandByPoint(tmpV);
          tmpV.set(b.tail[0], b.tail[1], b.tail[2]).applyMatrix4(rt.group.matrixWorld);
          worldBox.expandByPoint(tmpV);
          tmpV.applyMatrix4(worldToGroupUnscaled);
          localBox.expandByPoint(tmpV);
        }
      }
    }

    if (localBox.isEmpty()) {
      const r = bodyRadius(obj);
      const halfY = obj.kind === 'armature' ? Math.max(0.001, r * 1.4) : Math.max(0.001, r * 0.7);
      return {
        radius: Math.max(0.001, r),
        bottomOffset: obj.kind === 'armature' ? 0 : halfY,
        halfX: Math.max(0.001, r * 0.7),
        halfY,
        halfZ: Math.max(0.001, r * 0.7),
        centerLocal: [0, obj.kind === 'armature' ? halfY : 0, 0],
      };
    }

    const center = this._boundsVecA;
    const size = this._boundsVecB;
    localBox.getCenter(center);
    localBox.getSize(size);
    const bottomOffset = this._physPosScratch.y - worldBox.min.y;
    const halfX = Math.max(0.001, size.x * 0.5);
    const halfY = Math.max(0.001, size.y * 0.5);
    const halfZ = Math.max(0.001, size.z * 0.5);
    const radius = Math.max(0.001, Math.hypot(size.x, size.y, size.z) * 0.5);
    return {
      radius,
      bottomOffset,
      halfX,
      halfY,
      halfZ,
      centerLocal: [center.x, center.y, center.z],
    };
  }

  private getGroupWorldScale(rt: Runtime): Vec3 {
    rt.group.updateWorldMatrix(true, false);
    rt.group.matrixWorld.decompose(this._physPosScratch, this._physQuatScratch, this._physScaleScratch);
    return [this._physScaleScratch.x, this._physScaleScratch.y, this._physScaleScratch.z];
  }

  private resolveObjectShapes(obj: SceneObject, rt: Runtime | undefined, worldScaleOverride?: Vec3): {
    boundsInfo: { radius: number; bottomOffset: number; halfX: number; halfY: number; halfZ: number; centerLocal: Vec3 };
    shapes: BodyColliderShape[];
    defaultShape: BodyState['shape'];
  } {
    const scaleVec: Vec3 = worldScaleOverride ?? (rt ? this.getGroupWorldScale(rt) : obj.transform.scale);
    let boundsInfo: { radius: number; bottomOffset: number; halfX: number; halfY: number; halfZ: number; centerLocal: Vec3 };
    if (rt) {
      boundsInfo = this.measureBodyBounds(rt, obj);
    } else if (obj.kind === 'armature' && obj.armature?.bones?.length) {
      const bBox = this._boundsBox.makeEmpty();
      const bTmp = this._boundsVecA;
      const sx = Math.abs(scaleVec[0] || 1);
      const sy = Math.abs(scaleVec[1] || 1);
      const sz = Math.abs(scaleVec[2] || 1);
      for (const b of obj.armature.bones) {
        bTmp.set(b.head[0] * sx, b.head[1] * sy, b.head[2] * sz);
        bBox.expandByPoint(bTmp);
        bTmp.set(b.tail[0] * sx, b.tail[1] * sy, b.tail[2] * sz);
        bBox.expandByPoint(bTmp);
      }
      const bCenter = this._boundsVecB;
      const bSize = this._boundsVecC;
      bBox.getCenter(bCenter);
      bBox.getSize(bSize);
      boundsInfo = {
        radius: Math.max(0.001, Math.hypot(bSize.x, bSize.y, bSize.z) * 0.5),
        bottomOffset: Math.max(0, -bBox.min.y),
        halfX: Math.max(0.001, bSize.x * 0.5),
        halfY: Math.max(0.001, bSize.y * 0.5),
        halfZ: Math.max(0.001, bSize.z * 0.5),
        centerLocal: [bCenter.x, bCenter.y, bCenter.z] as Vec3,
      };
    } else {
      boundsInfo = {
        radius: bodyRadius(obj),
        bottomOffset: obj.kind === 'armature' ? 0 : bodyRadius(obj) * 0.7,
        halfX: bodyRadius(obj) * 0.7,
        halfY: obj.kind === 'armature' ? 0.85 : bodyRadius(obj) * 0.7,
        halfZ: bodyRadius(obj) * 0.7,
        centerLocal: [0, obj.kind === 'armature' ? 0.85 : 0, 0] as Vec3,
      };
    }
    const isFlatMesh = obj.kind === 'mesh' && (obj.mesh?.primitive === 'plane' || obj.mesh?.primitive === 'grid');
    const armDefaultShape: BodyState['shape'] =
      Math.max(boundsInfo.halfX, boundsInfo.halfZ) > boundsInfo.halfY * 1.15 ? 'box' : 'capsule';
    const defaultShape = obj.physics?.collider?.shape
      ?? (isFlatMesh ? 'plane' : obj.mesh?.primitive === 'sphere' ? 'sphere' : obj.mesh?.primitive === 'capsule' ? 'capsule' : obj.kind === 'armature' ? armDefaultShape : 'auto');
    const rawCols = obj.physics?.colliders?.length
      ? obj.physics.colliders
      : (obj.physics?.collider ? [obj.physics.collider] : []);
    const wantsTrimesh = rawCols.some((c) => c.shape === 'trimesh');
    let meshTriangles: Float32Array | undefined;
    if (wantsTrimesh && rt?.mesh?.geometry) {
      const geo = rt.mesh.geometry;
      const posAttr = geo.getAttribute('position');
      if (posAttr && posAttr.count >= 3) {
        const idxAttr = geo.getIndex();
        const totalTris = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(posAttr.count / 3);
        const maxTris = this.isMobile ? 512 : 1024;
        const step = Math.max(1, Math.ceil(totalTris / maxTris));
        const sampledTris = Math.ceil(totalTris / step);
        const arr = new Float32Array(sampledTris * 9);
        const scX = scaleVec[0] * rt.mesh.scale.x;
        const scY = scaleVec[1] * rt.mesh.scale.y;
        const scZ = scaleVec[2] * rt.mesh.scale.z;
        let o = 0;
        for (let t = 0; t < totalTris && o + 8 < arr.length; t += step) {
          const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
          const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
          const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;
          arr[o++] = posAttr.getX(i0) * scX; arr[o++] = posAttr.getY(i0) * scY; arr[o++] = posAttr.getZ(i0) * scZ;
          arr[o++] = posAttr.getX(i1) * scX; arr[o++] = posAttr.getY(i1) * scY; arr[o++] = posAttr.getZ(i1) * scZ;
          arr[o++] = posAttr.getX(i2) * scX; arr[o++] = posAttr.getY(i2) * scY; arr[o++] = posAttr.getZ(i2) * scZ;
        }
        meshTriangles = o > 0 ? arr.subarray(0, o) : undefined;
      }
    }
    const fallback = {
      id: 'col_0',
      shape: defaultShape,
      halfX: boundsInfo.halfX,
      halfY: boundsInfo.halfY,
      halfZ: boundsInfo.halfZ,
      radius: obj.kind === 'armature'
        ? Math.max(0.015, Math.min(boundsInfo.halfX, boundsInfo.halfZ) * 0.92)
        : boundsInfo.radius,
      height: obj.kind === 'armature'
        ? Math.max(0.02, boundsInfo.halfY * 2)
        : Math.max(boundsInfo.halfY * 2, boundsInfo.radius * 2),
      center: boundsInfo.centerLocal,
      isTrigger: Boolean(obj.physics?.collider?.isTrigger),
      scale: scaleVec,
      meshTriangles,
    };
    const rawMeshCenter = obj.kind === 'mesh' && obj.mesh && wantsTrimesh ? bounds(obj.mesh).center : null;
    const shapes = rawCols.length > 0
      ? rawCols.map((c, idx) => {
          const effShape = c.shape ?? defaultShape;
          let cleanCol = c;
          if (effShape === 'trimesh' && c.center && rawMeshCenter) {
            const cDist = Math.hypot(rawMeshCenter[0], rawMeshCenter[1], rawMeshCenter[2]);
            if (
              cDist > 0.01 &&
              Math.abs(c.center[0] - rawMeshCenter[0]) < 0.005 &&
              Math.abs(c.center[1] - rawMeshCenter[1]) < 0.005 &&
              Math.abs(c.center[2] - rawMeshCenter[2]) < 0.005
            ) {
              cleanCol = { ...c, center: [0, 0, 0] };
            }
          }
          const shapeFallback = effShape === 'trimesh'
            ? { ...fallback, id: c.id || `col_${idx}`, shape: effShape, center: [0, 0, 0] as Vec3 }
            : { ...fallback, id: c.id || `col_${idx}`, shape: effShape };
          return buildBodyColliderShape(cleanCol, shapeFallback);
        })
      : [buildBodyColliderShape(undefined, fallback.shape === 'trimesh' ? { ...fallback, center: [0, 0, 0] } : fallback)];
    return { boundsInfo, shapes, defaultShape };
  }

  private isColliderGizmoVisible(rt: Runtime): boolean {
    const debugShow = Boolean(this.project?.debugConfig?.showPhysicsColliders ?? useSettings.getState().debug.showPhysicsColliders);
    return (this.showColliders || (this.playHelpersHidden && debugShow)) && !this.renderingOutput && this.isVisibleInHierarchy(rt.group);
  }

  setShowColliders(visible: boolean) {
    const wasHidden = !this.showColliders;
    this.showColliders = visible;
    for (const rt of this.runtimes.values()) {
      if (rt.colliderHelpers) {
        rt.colliderHelpers.visible = this.isColliderGizmoVisible(rt);
      }
    }
    if (visible && wasHidden && this.project) {
      this.syncAllColliderGizmos(this.project);
    }
  }

  setSelectedCollider(target: { objectId: string; colliderId: string } | null) {
    const prev = this.selectedCollider;
    if (prev?.objectId === target?.objectId && prev?.colliderId === target?.colliderId) return;
    this.selectedCollider = target;
    if (!this.project) return;
    const is2d = resolveEngineMode(this.project) === '2d';
    const refreshIds = new Set<string>();
    if (prev?.objectId) refreshIds.add(prev.objectId);
    if (target?.objectId) refreshIds.add(target.objectId);
    for (const id of refreshIds) {
      const obj = this.objById.get(id);
      const rt = this.runtimes.get(id);
      if (obj && rt) this.syncColliderGizmos(rt, obj, is2d);
    }
  }

  private syncAllColliderGizmos(project: Project) {
    const is2d = resolveEngineMode(project) === '2d';
    const modeObjects = filterObjectsForMode(project.objects, resolveEngineMode(project));
    for (const obj of modeObjects) {
      const rt = this.runtimes.get(obj.id);
      if (rt) this.syncColliderGizmos(rt, obj, is2d);
    }
  }

  getColliderPickables(): THREE.Object3D[] {
    if (!this.showColliders || this.renderingOutput) return [];
    const list: THREE.Object3D[] = [];
    for (const rt of this.runtimes.values()) {
      if (!rt.colliderHelpers || !rt.colliderHelpers.visible) continue;
      if (!this.isVisibleInHierarchy(rt.group)) continue;
      rt.colliderHelpers.traverse((child) => {
        if (child instanceof THREE.Mesh && child.userData?.isCollider) {
          list.push(child);
        }
      });
    }
    return list;
  }

  private getColliderLineMat(colorHex: number, opacity: number, depthTest: boolean): THREE.LineBasicMaterial {
    const key = `${colorHex}_${Math.round(opacity * 100)}_${depthTest ? 1 : 0}`;
    let mat = this.colliderLineMats.get(key);
    if (!mat) {
      mat = new THREE.LineBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity,
        depthTest,
      });
      mat.userData.sharedColliderMat = true;
      this.colliderLineMats.set(key, mat);
    }
    return mat;
  }

  private getColliderFillMat(colorHex: number, opacity: number, depthTest: boolean): THREE.MeshBasicMaterial {
    const key = `${colorHex}_${Math.round(opacity * 100)}_${depthTest ? 1 : 0}`;
    let mat = this.colliderFillMats.get(key);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity,
        depthWrite: false,
        depthTest,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      mat.userData.sharedColliderMat = true;
      this.colliderFillMats.set(key, mat);
    }
    return mat;
  }

  private disposeColliderGizmos(rt: Runtime) {
    if (!rt.colliderHelpers) return;
    rt.colliderHelpers.traverse((child) => {
      const item = child as THREE.LineSegments | THREE.Mesh;
      item.geometry?.dispose?.();
      if (Array.isArray(item.material)) {
        item.material.forEach((m) => {
          if (m && !m.userData?.sharedColliderMat) m.dispose?.();
        });
      } else if (item.material && !item.material.userData?.sharedColliderMat) {
        item.material.dispose?.();
      }
    });
    rt.colliderHelpers.removeFromParent();
    rt.colliderHelpers = undefined;
  }

  private syncColliderGizmos(rt: Runtime, obj: SceneObject, is2d: boolean) {
    if (!this.showColliders) {
      if (rt.colliderHelpers) rt.colliderHelpers.visible = false;
      return;
    }

    // Terrain HeightMapShape3D visualization (Godot 4 style)
    if (obj.kind === 'terrain' && obj.terrain) {
      const t = obj.terrain;
      const isSelectedTerrain = this.selectedCollider?.objectId === obj.id;
      const hStride = Math.max(1, Math.floor(t.heights.length / 32));
      let hSum = 0;
      for (let i = 0; i < t.heights.length; i += hStride) hSum += t.heights[i] ?? 0;
      const sig = `terrain|${t.width}|${t.depth}|${t.segmentsX}|${t.segmentsZ}|${isSelectedTerrain ? 1 : 0}|${hSum.toFixed(2)}`;
      if (rt.sigs.colliders === sig && rt.colliderHelpers) {
        rt.colliderHelpers.visible = this.isColliderGizmoVisible(rt);
        return;
      }
      rt.sigs.colliders = sig;
      this.disposeColliderGizmos(rt);

      const holder = new THREE.Group();
      holder.name = 'colliderHelpers';
      holder.userData.helper = true;
      const colorHex = isSelectedTerrain ? 0xfacc15 : 0x14d8b4;
      const edgeMat = this.getColliderLineMat(colorHex, isSelectedTerrain ? 0.95 : 0.65, !isSelectedTerrain);
      const maxGrid = this.isMobile ? 20 : 32;
      const stepX = Math.max(1, Math.ceil(t.segmentsX / maxGrid));
      const stepZ = Math.max(1, Math.ceil(t.segmentsZ / maxGrid));
      const stride = t.segmentsX + 1;
      const halfW = t.width * 0.5;
      const halfD = t.depth * 0.5;
      const segs: number[] = [];
      const heightAt = (ix: number, iz: number) => {
        const cx = Math.min(t.segmentsX, ix);
        const cz = Math.min(t.segmentsZ, iz);
        return (t.heights[cz * stride + cx] ?? 0) + 0.025;
      };
      for (let iz = 0; iz <= t.segmentsZ; iz += stepZ) {
        const z = -halfD + (iz / t.segmentsZ) * t.depth;
        for (let ix = 0; ix < t.segmentsX; ix += stepX) {
          const ix2 = Math.min(t.segmentsX, ix + stepX);
          const x0 = -halfW + (ix / t.segmentsX) * t.width;
          const x1 = -halfW + (ix2 / t.segmentsX) * t.width;
          segs.push(x0, heightAt(ix, iz), z, x1, heightAt(ix2, iz), z);
        }
      }
      for (let ix = 0; ix <= t.segmentsX; ix += stepX) {
        const x = -halfW + (ix / t.segmentsX) * t.width;
        for (let iz = 0; iz < t.segmentsZ; iz += stepZ) {
          const iz2 = Math.min(t.segmentsZ, iz + stepZ);
          const z0 = -halfD + (iz / t.segmentsZ) * t.depth;
          const z1 = -halfD + (iz2 / t.segmentsZ) * t.depth;
          segs.push(x, heightAt(ix, iz), z0, x, heightAt(ix, iz2), z1);
        }
      }
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(segs, 3));
      const lines = new THREE.LineSegments(lineGeo, edgeMat);
      lines.userData = { helper: true, isCollider: true, objectId: obj.id, colliderId: 'terrain_col' };
      lines.renderOrder = isSelectedTerrain ? 14 : 9;
      holder.add(lines);
      holder.visible = this.isColliderGizmoVisible(rt);
      rt.group.add(holder);
      rt.colliderHelpers = holder;
      return;
    }

    const rawCols = obj.physics?.colliders?.length
      ? obj.physics.colliders
      : (obj.physics?.collider ? [obj.physics.collider] : []);
    const hasPhysics = Boolean(obj.physics?.enabled || rawCols.length > 0);
    if (!hasPhysics || obj.kind === 'camera' || obj.kind === 'light') {
      if (rt.colliderHelpers) {
        this.disposeColliderGizmos(rt);
        delete rt.sigs.colliders;
      }
      return;
    }

    const worldScale: Vec3 = this.getGroupWorldScale(rt);

    const selectedColId = this.selectedCollider?.objectId === obj.id
      ? this.selectedCollider.colliderId
      : null;

    const liveBody = this.physics.getBody(obj.id);
    const sig = JSON.stringify({
      is2d,
      enabled: obj.physics?.enabled,
      isStatic: obj.physics?.isStatic,
      bodyType: obj.physics?.bodyType,
      col: obj.physics?.collider,
      cols: obj.physics?.colliders,
      scale: worldScale.map((n) => Math.round(n * 1e5) / 1e5),
      meshSig: rt.meshSig ?? '',
      armSig: rt.armatureSig ?? '',
      selCol: selectedColId,
      hasLive: Boolean(liveBody?.shapes?.length),
      mob: this.isMobile ? 1 : 0,
    });
    if (rt.sigs.colliders === sig && rt.colliderHelpers) {
      rt.colliderHelpers.visible = this.isColliderGizmoVisible(rt);
      return;
    }
    rt.sigs.colliders = sig;
    this.disposeColliderGizmos(rt);

    const isStaticBody = (obj.physics?.bodyType ?? (obj.physics?.isStatic ? 'static' : 'dynamic')) === 'static' || Boolean(obj.physics?.isStatic);
    const shapes = liveBody?.shapes?.length
      ? liveBody.shapes
      : this.resolveObjectShapes(obj, rt, worldScale).shapes;
    const holder = new THREE.Group();
    holder.name = 'colliderHelpers';
    holder.userData.helper = true;
    // Counteract world scale so gizmos match 1:1 world collision dimensions in PhysicsSim
    const invS = (v: number) => (Math.abs(v) > 1e-4 ? 1 / v : (v < 0 ? -1 : 1));
    holder.scale.set(invS(worldScale[0]), invS(worldScale[1]), invS(worldScale[2]));

    const ringSegs = this.isMobile ? 16 : 24;
    const arcSegs = this.isMobile ? 10 : 14;
    const sphereLat = this.isMobile ? 8 : 12;
    const sphereLon = this.isMobile ? 12 : 18;
    const maxWireTris = this.isMobile ? 256 : 512;

    for (const s of shapes) {
      const isSelectedShape = selectedColId === s.id;
      const colorHex = isSelectedShape
        ? 0xfacc15
        : !s.enabled
          ? 0x64748b
          : s.isTrigger
            ? 0xf59e0b
            : (s.componentKind === 'CollisionPolygon' || s.shape === 'polygon' || isStaticBody)
              ? 0x14d8b4
              : 0x00b4ff;

      const edgeMat = this.getColliderLineMat(
        colorHex,
        isSelectedShape ? 1.0 : !s.enabled ? 0.35 : s.isTrigger ? 0.95 : isStaticBody ? 0.9 : 0.92,
        !isSelectedShape,
      );
      const fillMat = this.getColliderFillMat(
        colorHex,
        isSelectedShape ? 0.24 : !s.enabled ? 0.04 : s.isTrigger ? 0.16 : isStaticBody ? 0.10 : 0.14,
        !isSelectedShape,
      );

      const shapeGroup = new THREE.Group();
      shapeGroup.position.set(s.offset[0], s.offset[1], is2d ? 0.02 : s.offset[2]);
      shapeGroup.rotation.set(is2d ? 0 : s.rotation[0], is2d ? 0 : s.rotation[1], s.rotation[2], 'XYZ');
      const tagMeta = { helper: true, isCollider: true, objectId: obj.id, colliderId: s.id };
      shapeGroup.userData = tagMeta;

      const addFillMesh = (geo: THREE.BufferGeometry, rx = 0) => {
        const mesh = new THREE.Mesh(geo, fillMat);
        if (rx !== 0) mesh.rotation.x = rx;
        mesh.userData = tagMeta;
        mesh.renderOrder = isSelectedShape ? 13 : 8;
        shapeGroup.add(mesh);
      };

      const segs: number[] = [];
      const pushSeg = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => {
        segs.push(ax, ay, az, bx, by, bz);
      };
      const addCircle = (r: number, axis: 'xy' | 'xz' | 'yz', yOff = 0, startAng = 0, endAng = Math.PI * 2, count = ringSegs) => {
        for (let i = 0; i < count; i++) {
          const a0 = startAng + (i / count) * (endAng - startAng);
          const a1 = startAng + ((i + 1) / count) * (endAng - startAng);
          const c0 = Math.cos(a0) * r, s0 = Math.sin(a0) * r;
          const c1 = Math.cos(a1) * r, s1 = Math.sin(a1) * r;
          if (axis === 'xy') pushSeg(c0, s0 + yOff, 0, c1, s1 + yOff, 0);
          else if (axis === 'xz') pushSeg(c0, yOff, s0, c1, yOff, s1);
          else pushSeg(0, s0 + yOff, c0, 0, s1 + yOff, c1);
        }
      };

      if (s.shape === 'sphere') {
        if (!is2d) addFillMesh(new THREE.SphereGeometry(s.radius, sphereLon, sphereLat));
        else addFillMesh(new THREE.CircleGeometry(s.radius, ringSegs));
        addCircle(s.radius, 'xy', 0, 0, Math.PI * 2, ringSegs);
        if (!is2d) {
          addCircle(s.radius, 'xz', 0, 0, Math.PI * 2, ringSegs);
          addCircle(s.radius, 'yz', 0, 0, Math.PI * 2, ringSegs);
        }
      } else if (s.shape === 'capsule') {
        const r = s.radius;
        const halfShaft = Math.max(0, s.height * 0.5 - r);
        if (!is2d) addFillMesh(new THREE.CapsuleGeometry(r, halfShaft * 2, this.isMobile ? 4 : 6, sphereLon));
        addCircle(r, 'xy', halfShaft, 0, Math.PI, arcSegs);
        addCircle(r, 'xy', -halfShaft, Math.PI, Math.PI * 2, arcSegs);
        pushSeg(-r, -halfShaft, 0, -r, halfShaft, 0);
        pushSeg(r, -halfShaft, 0, r, halfShaft, 0);
        if (!is2d) {
          addCircle(r, 'xz', halfShaft, 0, Math.PI * 2, ringSegs);
          addCircle(r, 'xz', -halfShaft, 0, Math.PI * 2, ringSegs);
          addCircle(r, 'yz', halfShaft, 0, Math.PI, arcSegs);
          addCircle(r, 'yz', -halfShaft, Math.PI, Math.PI * 2, arcSegs);
          pushSeg(0, -halfShaft, -r, 0, halfShaft, -r);
          pushSeg(0, -halfShaft, r, 0, halfShaft, r);
        }
      } else if (s.shape === 'cylinder') {
        const r = s.radius;
        const halfH = s.height * 0.5;
        if (is2d) {
          addFillMesh(new THREE.PlaneGeometry(r * 2, s.height));
          pushSeg(-r, -halfH, 0, r, -halfH, 0);
          pushSeg(r, -halfH, 0, r, halfH, 0);
          pushSeg(r, halfH, 0, -r, halfH, 0);
          pushSeg(-r, halfH, 0, -r, -halfH, 0);
        } else {
          addFillMesh(new THREE.CylinderGeometry(r, r, s.height, sphereLon, 1));
          addCircle(r, 'xz', halfH, 0, Math.PI * 2, ringSegs);
          addCircle(r, 'xz', -halfH, 0, Math.PI * 2, ringSegs);
          pushSeg(-r, -halfH, 0, -r, halfH, 0);
          pushSeg(r, -halfH, 0, r, halfH, 0);
          pushSeg(0, -halfH, -r, 0, halfH, -r);
          pushSeg(0, -halfH, r, 0, halfH, r);
        }
      } else if (s.shape === 'segment') {
        const ex = s.segmentEnd[0];
        const ey = s.segmentEnd[1];
        const ez = is2d ? 0 : s.segmentEnd[2];
        pushSeg(0, 0, 0, ex, ey, ez);
        const tick = Math.max(0.05, Math.min(0.16, Math.hypot(ex, ey, ez) * 0.1));
        pushSeg(-tick, 0, 0, tick, 0, 0);
        pushSeg(ex - tick, ey, ez, ex + tick, ey, ez);
        pushSeg(ex, ey - tick, ez, ex, ey + tick, ez);
      } else if (s.shape === 'trimesh' && s.meshTriangles && s.meshTriangles.length >= 9) {
        const tris = s.meshTriangles;
        const triCount = Math.floor(tris.length / 9);
        if (triCount <= maxWireTris && !is2d) {
          const triGeo = new THREE.BufferGeometry();
          triGeo.setAttribute('position', new THREE.BufferAttribute(tris, 3));
          addFillMesh(triGeo);
        }
        const wireStep = Math.max(1, Math.ceil(triCount / maxWireTris));
        const stride = wireStep * 9;
        for (let i = 0; i + 8 < tris.length; i += stride) {
          const ax = tris[i], ay = tris[i + 1], az = is2d ? 0 : tris[i + 2];
          const bx = tris[i + 3], by = tris[i + 4], bz = is2d ? 0 : tris[i + 5];
          const cx = tris[i + 6], cy = tris[i + 7], cz = is2d ? 0 : tris[i + 8];
          pushSeg(ax, ay, az, bx, by, bz);
          pushSeg(bx, by, bz, cx, cy, cz);
          pushSeg(cx, cy, cz, ax, ay, az);
        }
      } else if (s.shape === 'plane') {
        const [hx, hy, hzRaw] = s.halfExtents;
        const hz = is2d ? 0 : hzRaw;
        if (is2d) {
          pushSeg(-hx, 0, 0, hx, 0, 0);
          pushSeg(0, 0, 0, 0, Math.max(0.35, hx * 0.35), 0);
          pushSeg(-0.08, Math.max(0.27, hx * 0.35 - 0.08), 0, 0, Math.max(0.35, hx * 0.35), 0);
          pushSeg(0.08, Math.max(0.27, hx * 0.35 - 0.08), 0, 0, Math.max(0.35, hx * 0.35), 0);
        } else {
          const planeMesh = new THREE.Mesh(new THREE.PlaneGeometry(hx * 2, hz * 2), fillMat);
          planeMesh.rotation.x = -Math.PI / 2;
          planeMesh.position.y = hy;
          planeMesh.userData = tagMeta;
          planeMesh.renderOrder = isSelectedShape ? 13 : 8;
          shapeGroup.add(planeMesh);
          pushSeg(-hx, hy, -hz, hx, hy, -hz);
          pushSeg(hx, hy, -hz, hx, hy, hz);
          pushSeg(hx, hy, hz, -hx, hy, hz);
          pushSeg(-hx, hy, hz, -hx, hy, -hz);
          pushSeg(-hx, hy, -hz, hx, hy, hz);
          pushSeg(hx, hy, -hz, -hx, hy, hz);
          const nLen = Math.max(0.4, Math.min(2.0, Math.max(hx, hz) * 0.3));
          pushSeg(0, hy, 0, 0, hy + nLen, 0);
          pushSeg(-0.08, hy + nLen - 0.12, 0, 0, hy + nLen, 0);
          pushSeg(0.08, hy + nLen - 0.12, 0, 0, hy + nLen, 0);
        }
      } else if (s.shape === 'polygon' && s.points.length >= 3) {
        const hz = is2d ? 0 : s.extrudeHalfZ;
        if (s.convexParts.length > 0) {
          const verts: number[] = [];
          for (const tri of s.convexParts) {
            if (tri.length < 3) continue;
            const [a, b, c] = tri;
            verts.push(a[0], a[1], hz, b[0], b[1], hz, c[0], c[1], hz);
            if (!is2d) verts.push(a[0], a[1], -hz, c[0], c[1], -hz, b[0], b[1], -hz);
          }
          if (verts.length >= 9) {
            const pGeo = new THREE.BufferGeometry();
            pGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
            addFillMesh(pGeo);
          }
        }
        for (let i = 0; i < s.points.length; i++) {
          const [ax, ay] = s.points[i];
          const [bx, by] = s.points[(i + 1) % s.points.length];
          pushSeg(ax, ay, hz, bx, by, hz);
          if (!is2d) {
            pushSeg(ax, ay, -hz, bx, by, -hz);
            pushSeg(ax, ay, -hz, ax, ay, hz);
          }
        }
      } else {
        const [hx, hy, hzRaw] = s.halfExtents;
        const hz = is2d ? 0 : hzRaw;
        if (is2d) {
          addFillMesh(new THREE.PlaneGeometry(hx * 2, hy * 2));
          pushSeg(-hx, -hy, 0, hx, -hy, 0);
          pushSeg(hx, -hy, 0, hx, hy, 0);
          pushSeg(hx, hy, 0, -hx, hy, 0);
          pushSeg(-hx, hy, 0, -hx, -hy, 0);
        } else {
          addFillMesh(new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2));
          pushSeg(-hx, -hy, -hz, hx, -hy, -hz);
          pushSeg(hx, -hy, -hz, hx, -hy, hz);
          pushSeg(hx, -hy, hz, -hx, -hy, hz);
          pushSeg(-hx, -hy, hz, -hx, -hy, -hz);
          pushSeg(-hx, hy, -hz, hx, hy, -hz);
          pushSeg(hx, hy, -hz, hx, hy, hz);
          pushSeg(hx, hy, hz, -hx, hy, hz);
          pushSeg(-hx, hy, hz, -hx, hy, -hz);
          pushSeg(-hx, -hy, -hz, -hx, hy, -hz);
          pushSeg(hx, -hy, -hz, hx, hy, -hz);
          pushSeg(hx, -hy, hz, hx, hy, hz);
          pushSeg(-hx, -hy, hz, -hx, hy, hz);
          if (s.shape === 'convex') {
            pushSeg(-hx, -hy, -hz, hx, hy, hz);
            pushSeg(hx, -hy, -hz, -hx, hy, hz);
          }
        }
      }

      if (segs.length >= 6) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(segs, 3));
        const lines = new THREE.LineSegments(geo, edgeMat);
        lines.userData = tagMeta;
        lines.renderOrder = isSelectedShape ? 14 : 9;
        shapeGroup.add(lines);
      }
      holder.add(shapeGroup);
    }

    holder.visible = this.isColliderGizmoVisible(rt);
    rt.group.add(holder);
    rt.colliderHelpers = holder;
  }

  private registerPhysicsBody(obj: SceneObject, rt: Runtime | undefined, project: Project) {
    if (obj.ui2d) return;
    const mode = resolveEngineMode(project);
    const is2d = mode === '2d';
    const eligibleKinds = new Set<SceneObject['kind']>(['mesh', 'armature', 'empty', 'group', 'terrain']);
    if (!eligibleKinds.has(obj.kind)) return;

    let worldPos: Vec3 = obj.transform.position;
    let worldRot: Vec3 = obj.transform.rotation;
    let worldScale: Vec3 = obj.transform.scale;
    if (rt) {
      rt.group.updateWorldMatrix(true, false);
      rt.group.matrixWorld.decompose(this._physPosScratch, this._physQuatScratch, this._physScaleScratch);
      this._physEulerScratch.setFromQuaternion(this._physQuatScratch, 'XYZ');
      worldPos = [this._physPosScratch.x, this._physPosScratch.y, this._physPosScratch.z];
      worldRot = [this._physEulerScratch.x, this._physEulerScratch.y, this._physEulerScratch.z];
      worldScale = [this._physScaleScratch.x, this._physScaleScratch.y, this._physScaleScratch.z];
    }

    if (obj.kind === 'terrain' && obj.terrain) {
      this.physics.add(obj.id, worldPos, worldRot, {
        radius: Math.max(obj.terrain.width, obj.terrain.depth) * 0.5,
        bottomOffset: 0,
        halfX: obj.terrain.width * 0.5,
        halfY: obj.terrain.maxHeight * 0.5,
        halfZ: obj.terrain.depth * 0.5,
        mass: 0,
        useGravity: false,
        bodyType: 'static',
        isStatic: true,
        shape: 'terrain',
        is2d: false,
        terrain: { data: obj.terrain, transform: { position: worldPos, rotation: worldRot, scale: worldScale } },
      });
      this.physicsIds.add(obj.id);
      return;
    }

    const rawCols = obj.physics?.colliders?.length
      ? obj.physics.colliders
      : (obj.physics?.collider ? [obj.physics.collider] : []);
    const hasColliders = rawCols.length > 0;
    const bodyType = obj.physics?.bodyType ?? (obj.physics?.isStatic ? 'static' : obj.kind === 'armature' ? 'kinematic' : 'dynamic');
    const isStatic = bodyType === 'static' || Boolean(obj.physics?.isStatic);
    const allTriggers = hasColliders
      ? rawCols.every((c) => Boolean(c.isTrigger))
      : Boolean(obj.physics?.collider?.isTrigger);
    const enabled = Boolean(obj.physics?.enabled) || hasColliders;
    if (!enabled) return;

    const useGravity = (isStatic || allTriggers)
      ? false
      : obj.kind === 'armature' && bodyType !== 'dynamic'
        ? false
        : Boolean(obj.physics?.gravity && (obj.physics?.enabled || bodyType === 'dynamic' || bodyType === 'kinematic'));

    const { boundsInfo, shapes, defaultShape } = this.resolveObjectShapes(obj, rt, worldScale);
    const lockRotation = obj.physics?.lockRotation !== undefined
      ? Boolean(obj.physics.lockRotation)
      : (obj.kind === 'armature' || Boolean(obj.aiAgent?.enabled) || bodyType === 'kinematic' || is2d);

    this.physics.add(obj.id, worldPos, worldRot, {
      ...boundsInfo,
      mass: isStatic ? 0 : Math.max(0.05, obj.physics?.mass ?? 1),
      useGravity,
      gravityScale: obj.physics?.gravityScale ?? 1,
      restitution: obj.physics?.restitution ?? project.physics.restitution ?? 0.35,
      friction: obj.physics?.friction ?? project.physics.friction ?? 0.6,
      lockRotation,
      bodyType,
      isStatic,
      isTrigger: allTriggers,
      shape: defaultShape,
      shapes,
      is2d: is2d || Boolean(obj.isSprite2d),
    });
    this.physicsIds.add(obj.id);
  }

  private rebuildPhysics(project: Project) {
    this.physics = new PhysicsSim();
    this.physicsIds.clear();
    const mode = resolveEngineMode(project);
    const modeObjects = filterObjectsForMode(project.objects, mode);
    for (const obj of modeObjects) {
      if (obj.boneAttachment) continue;
      const rawCols = obj.physics?.colliders?.length
        ? obj.physics.colliders
        : (obj.physics?.collider ? [obj.physics.collider] : []);
      // Skip skinned meshes and sub-parts inside a rigged character unless the user explicitly added a collider.
      if (rawCols.length === 0 && (obj.skin?.armatureId || isPartOfRiggedCharacter(obj, modeObjects))) continue;
      this.registerPhysicsBody(obj, this.runtimes.get(obj.id), project);
    }
  }

  applyTransform(group: THREE.Object3D, t: Transform) {
    group.position.set(t.position[0], t.position[1], t.position[2]);
    group.rotation.set(t.rotation[0], t.rotation[1], t.rotation[2], 'XYZ');
    group.scale.set(t.scale[0], t.scale[1], t.scale[2]);
  }

  applyBaseState(skipId?: string | null) {
    if (!this.project) return;
    for (const rt of this.runtimes.values()) {
      if (rt.id === skipId) continue;
      const obj = this.project.objects.find((o) => o.id === rt.id);
      if (!obj) continue;
      if (!this.scriptOwnedVisible.has(rt.id)) {
        rt.group.visible = obj.visible && (this.collectionVisible.get(obj.collectionId) ?? true);
      }
      if (!this.scriptOwnedIds.has(rt.id)) {
        this.applyTransform(rt.group, obj.transform);
      }
      if (!this.scriptOwnedMaterials.has(rt.id)) {
        if (rt.material && rt.material !== this.defaultMaterial && rt.baseColor) rt.material.color.copy(rt.baseColor);
        if (rt.material && rt.material !== this.defaultMaterial && obj.mesh?.materialId) {
          const matData = this.project.materials.find((m) => m.id === obj.mesh!.materialId);
          if (matData) {
            rt.material.roughness = matData.roughness;
            rt.material.metalness = matData.metallic;
          }
        }
      }
      if (!this.scriptOwnedLights.has(rt.id) && rt.light && rt.baseLightColor) {
        rt.light.color.copy(rt.baseLightColor);
        rt.light.intensity = rt.baseLightIntensity ?? rt.light.intensity;
        if (rt.lightIcon) (rt.lightIcon.material as THREE.MeshBasicMaterial).color.copy(rt.baseLightColor);
        if (rt.lightData) {
          if (rt.light instanceof THREE.PointLight || rt.light instanceof THREE.SpotLight) {
            rt.light.distance = rt.lightData.distance;
          }
          if (rt.light instanceof THREE.SpotLight) {
            rt.light.angle = rt.lightData.angle;
            rt.light.penumbra = rt.lightData.penumbra;
          }
        }
      }
      if (!this.scriptOwnedCameras.has(rt.id) && rt.camera && obj.camera) {
        const camData = resolveCamera(obj.camera);
        delete rt.camera.userData.animatedFov;
        rt.camera.userData.focusDistance = camData.focusDistance;
        rt.camera.userData.aperture = camData.aperture;
        rt.camera.userData.iso = camData.iso;
        rt.camera.userData.shutter = camData.shutter;
        rt.camera.userData.exposure = camData.exposure;
        rt.camera.userData.focusMode = camData.focusMode;
        rt.camera.userData.focusObjectId = camData.focusObjectId;
        rt.camera.userData.sensorWidth = camData.sensorWidth;
        rt.camera.userData.focalLength = camData.focalLength;
        if (rt.camera instanceof THREE.PerspectiveCamera) {
          if (rt.camera.fov !== camData.fov) { rt.camera.fov = camData.fov; rt.camera.updateProjectionMatrix(); }
        }
      }
    }
    if (!skipId && !this.scriptOwnedBones) {
      this.boneOverrides.clear();
      this.bonePosOverrides.clear();
      this.boneScaleOverrides.clear();
    }
    if (!skipId) {
      for (const rt of this.runtimes.values()) {
        if (!this.scriptOwnedExpr.has(rt.id)) rt.exprOverride = undefined;
      }
    }
  }

  applyAnimation(action: ActionData | undefined, frame: number, skipId?: string | null) {
    this.applyBaseState(skipId);
    const fps = Math.max(1, this.project?.render.fps ?? 24);
    for (const crt of this.crowdRuntimes.values()) {
      crt.setFrameTime(frame / fps);
    }
    this.animatedTransformIds.clear();
    if (!action) { this.updateSkeleton(); return; }
    const globalStep = Math.max(1, Math.round(this.project?.style?.frameStep ?? 1));
    if (!this.scriptOwnedBones) {
      this.boneOverrides.clear();
      this.bonePosOverrides.clear();
      this.boneScaleOverrides.clear();
    }
    let lightAnimated = false;
    for (const track of action.tracks) {
      const targetId = track.targetId;
      const rt = this.runtimes.get(targetId);
      if (!rt || targetId === skipId) continue;
      const obj = this.project?.objects.find((o) => o.id === targetId);
      const objStep = obj?.motionStyle?.frameStep && obj.motionStyle.frameStep > 0
        ? Math.max(1, Math.round(obj.motionStyle.frameStep))
        : globalStep;
      const evalFrame = objStep > 1 ? Math.floor(frame / objStep) * objStep : frame;
      const value = evaluateTrack(track, evalFrame);
      if (!value) continue;
      const path = track.path;
      if (this.scriptOwnedIds.has(targetId) && (path === 'position' || path === 'rotation' || path === 'scale')) {
        continue;
      }
      if (path === 'position') {
        rt.group.position.set(value[0], value[1], value[2]);
        this.animatedTransformIds.add(targetId);
        if (rt.kind === 'light') lightAnimated = true;
      } else if (path === 'rotation') {
        rt.group.rotation.set(value[0], value[1], value[2], 'XYZ');
        this.animatedTransformIds.add(targetId);
        if (rt.kind === 'light') lightAnimated = true;
      } else if (path === 'scale') rt.group.scale.set(value[0], value[1], value[2]);
      else if (path === 'material.color' && rt.material && rt.material !== this.defaultMaterial) rt.material.color.setRGB(value[0], value[1], value[2], THREE.SRGBColorSpace);
      else if (path === 'material.roughness' && rt.material && rt.material !== this.defaultMaterial) rt.material.roughness = value[0];
      else if (path === 'material.metallic' && rt.material && rt.material !== this.defaultMaterial) rt.material.metalness = value[0];
      else if (path === 'light.intensity' && rt.light) {
        rt.light.intensity = Math.max(0, value[0]);
        lightAnimated = true;
      } else if (path === 'light.color' && rt.light) {
        rt.light.color.setRGB(value[0], value[1], value[2], THREE.SRGBColorSpace);
        if (rt.lightIcon) (rt.lightIcon.material as THREE.MeshBasicMaterial).color.copy(rt.light.color);
        lightAnimated = true;
      } else if (path === 'light.distance' && (rt.light instanceof THREE.PointLight || rt.light instanceof THREE.SpotLight)) {
        rt.light.distance = Math.max(0, value[0]);
        lightAnimated = true;
      } else if (path === 'light.angle' && rt.light instanceof THREE.SpotLight) {
        rt.light.angle = Math.max(0.05, Math.min(Math.PI / 2 - 0.02, value[0]));
        lightAnimated = true;
      } else if (path === 'light.penumbra' && rt.light instanceof THREE.SpotLight) {
        rt.light.penumbra = Math.max(0, Math.min(1, value[0]));
        lightAnimated = true;
      } else if (path === 'light.temperature' && rt.light) {
        rt.light.color.set(kelvinToHex(value[0]));
        if (rt.lightIcon) (rt.lightIcon.material as THREE.MeshBasicMaterial).color.copy(rt.light.color);
        lightAnimated = true;
      }
      else if (path === 'camera.fov' && rt.camera instanceof THREE.PerspectiveCamera) {
        rt.camera.fov = value[0];
        rt.camera.userData.animatedFov = value[0];
        rt.camera.updateProjectionMatrix();
      } else if (path === 'camera.focusDistance' && rt.camera) {
        rt.camera.userData.focusDistance = value[0];
      } else if (path === 'camera.aperture' && rt.camera) {
        rt.camera.userData.aperture = value[0];
      } else if (path === 'camera.iso' && rt.camera) {
        rt.camera.userData.iso = value[0];
      } else if (path === 'camera.shutter' && rt.camera) {
        rt.camera.userData.shutter = value[0];
      } else if (path === 'camera.exposure' && rt.camera) {
        rt.camera.userData.exposure = value[0];
      } else if (path.startsWith('bone.')) {
        const parts = path.split('.');
        const boneId = parts[1];
        const prop = parts[2] ?? 'rotation';
        if (prop === 'position') {
          if (!this.bonePosOverrides.has(targetId)) this.bonePosOverrides.set(targetId, new Map());
          this.bonePosOverrides.get(targetId)!.set(boneId, [
            Number.isFinite(value[0]) ? value[0] : 0,
            Number.isFinite(value[1]) ? value[1] : 0,
            Number.isFinite(value[2]) ? value[2] : 0,
          ]);
        } else if (prop === 'scale') {
          if (!this.boneScaleOverrides.has(targetId)) this.boneScaleOverrides.set(targetId, new Map());
          this.boneScaleOverrides.get(targetId)!.set(boneId, [
            Math.max(0.01, Math.min(20, Number.isFinite(value[0]) ? value[0] : 1)),
            Math.max(0.01, Math.min(20, Number.isFinite(value[1]) ? value[1] : 1)),
            Math.max(0.01, Math.min(20, Number.isFinite(value[2]) ? value[2] : 1)),
          ]);
        } else {
          if (!this.boneOverrides.has(targetId)) this.boneOverrides.set(targetId, new Map());
          this.boneOverrides.get(targetId)!.set(boneId, [
            Number.isFinite(value[0]) ? value[0] : 0,
            Number.isFinite(value[1]) ? value[1] : 0,
            Number.isFinite(value[2]) ? value[2] : 0,
          ]);
        }
      } else if (path.startsWith('expression.') && obj) {
        const key = path.split('.')[1] as keyof ExpressionWeights;
        rt.exprOverride = { ...(rt.exprOverride ?? {}), [key]: value[0] };
      }
    }
    if (this.project?.dialogues?.length) {
      for (const obj of this.project.objects) {
        if (!obj.skin) continue;
        const rt = this.runtimes.get(obj.id);
        if (!rt || rt.id === skipId) continue;
        const live = sampleLipSyncAtFrame(this.project.dialogues, obj.id, frame);
        if (live) {
          rt.exprOverride = {
            ...(obj.expressions ?? { smile: 0, frown: 0, blink: 0, jawOpen: 0, browRaise: 0, squint: 0 }),
            ...(rt.exprOverride ?? {}),
            ...live,
          };
        }
      }
    }
    if (lightAnimated) this.reflectionDirty = true;
    this.updateSkeleton();
  }

  setLiveTransform(id: string, patch: Partial<Transform>): boolean {
    const rt = this.runtimes.get(id);
    if (!rt) return false;
    this.scriptOwnedIds.add(id);
    if (patch.position) {
      rt.group.position.set(patch.position[0], patch.position[1], patch.position[2]);
    }
    if (patch.rotation) {
      const order = rt.camera ? 'YXZ' : 'XYZ';
      rt.group.rotation.set(patch.rotation[0], patch.rotation[1], patch.rotation[2], order);
    }
    if (patch.scale) {
      rt.group.scale.set(patch.scale[0], patch.scale[1], patch.scale[2]);
    }
    if (rt.camera) {
      rt.group.updateMatrixWorld(true);
    }
    if (rt.group.parent && rt.group.parent !== this.scene) {
      rt.group.updateWorldMatrix(true, false);
      rt.group.matrixWorld.decompose(this._physPosScratch, this._physQuatScratch, this._physScaleScratch);
      this._physEulerScratch.setFromQuaternion(this._physQuatScratch, 'XYZ');
      if (patch.position) {
        this.physics.setBodyPosition(id, this._physPosScratch.x, this._physPosScratch.y, this._physPosScratch.z);
      }
      if (patch.rotation) {
        this.physics.setBodyRotation(id, this._physEulerScratch.x, this._physEulerScratch.y, this._physEulerScratch.z);
      }
    } else {
      if (patch.position) this.physics.setBodyPosition(id, patch.position[0], patch.position[1], patch.position[2]);
      if (patch.rotation) this.physics.setBodyRotation(id, patch.rotation[0], patch.rotation[1], patch.rotation[2]);
    }
    if (patch.scale && this.project) {
      const refreshSubtree = (targetId: string) => {
        const targetObj = this.objById.get(targetId);
        const targetRt = this.runtimes.get(targetId);
        if (targetObj && targetRt) {
          const body = this.physics.getBody(targetId);
          const ws = this.getGroupWorldScale(targetRt);
          if (body) {
            const resolved = this.resolveObjectShapes(targetObj, targetRt, ws);
            body.shapes = resolved.shapes;
            body.halfX = resolved.boundsInfo.halfX;
            body.halfY = resolved.boundsInfo.halfY;
            body.halfZ = resolved.boundsInfo.halfZ;
            body.radius = resolved.boundsInfo.radius;
            body.bottomOffset = resolved.boundsInfo.bottomOffset;
          }
          delete targetRt.sigs.colliders;
          if (this.showColliders) {
            this.syncColliderGizmos(targetRt, targetObj, this.is2dMode);
          }
        }
        for (const o of this.project!.objects) {
          if (o.parentId === targetId) refreshSubtree(o.id);
        }
      };
      refreshSubtree(id);
    }
    this.reflectionDirty = true;
    return true;
  }

  setLiveVisible(id: string, visible: boolean): boolean {
    const rt = this.runtimes.get(id);
    if (!rt) return false;
    this.scriptOwnedVisible.add(id);
    rt.group.visible = visible;
    this.reflectionDirty = true;
    return true;
  }

  setLiveLight(id: string, patch: { color?: string; intensity?: number; distance?: number; angle?: number; penumbra?: number; temperature?: number }): boolean {
    const rt = this.runtimes.get(id);
    if (!rt?.light) return false;
    this.scriptOwnedLights.add(id);
    if (patch.intensity !== undefined) rt.light.intensity = Math.max(0, patch.intensity);
    if (patch.color !== undefined) rt.light.color.set(patch.color);
    if (patch.temperature !== undefined) rt.light.color.set(kelvinToHex(patch.temperature));
    if (patch.distance !== undefined && (rt.light instanceof THREE.PointLight || rt.light instanceof THREE.SpotLight)) {
      rt.light.distance = Math.max(0, patch.distance);
    }
    if (patch.angle !== undefined && rt.light instanceof THREE.SpotLight) {
      rt.light.angle = Math.max(0.05, Math.min(Math.PI / 2 - 0.02, patch.angle));
    }
    if (patch.penumbra !== undefined && rt.light instanceof THREE.SpotLight) {
      rt.light.penumbra = Math.max(0, Math.min(1, patch.penumbra));
    }
    this.reflectionDirty = true;
    return true;
  }

  setLiveMaterial(
    objId: string,
    patch: {
      color?: string;
      roughness?: number;
      metallic?: number;
      emissive?: string;
      emissiveIntensity?: number;
      opacity?: number;
      clearcoat?: number;
      clearcoatRoughness?: number;
      transmission?: number;
      ior?: number;
      sheen?: number;
      envMapIntensity?: number;
    },
  ): boolean {
    const rt = this.runtimes.get(objId);
    if (!rt?.material || rt.material === this.defaultMaterial) return false;
    this.scriptOwnedMaterials.add(objId);
    if (patch.color !== undefined) rt.material.color.set(patch.color);
    if (patch.roughness !== undefined) rt.material.roughness = Math.max(0, Math.min(1, patch.roughness));
    if (patch.metallic !== undefined) rt.material.metalness = Math.max(0, Math.min(1, patch.metallic));
    if (patch.emissive !== undefined) rt.material.emissive.set(patch.emissive);
    if (patch.emissiveIntensity !== undefined) rt.material.emissiveIntensity = Math.max(0, patch.emissiveIntensity);
    if (patch.opacity !== undefined) {
      rt.material.opacity = Math.max(0, Math.min(1, patch.opacity));
      rt.material.transparent = rt.material.opacity < 0.995;
    }
    if (patch.envMapIntensity !== undefined) rt.material.envMapIntensity = Math.max(0, Math.min(4, patch.envMapIntensity));
    if (rt.material instanceof THREE.MeshPhysicalMaterial) {
      if (patch.clearcoat !== undefined) rt.material.clearcoat = Math.max(0, Math.min(1, patch.clearcoat));
      if (patch.clearcoatRoughness !== undefined) rt.material.clearcoatRoughness = Math.max(0, Math.min(1, patch.clearcoatRoughness));
      if (patch.transmission !== undefined) rt.material.transmission = Math.max(0, Math.min(1, patch.transmission));
      if (patch.ior !== undefined) rt.material.ior = Math.max(1, Math.min(2.6, patch.ior));
      if (patch.sheen !== undefined) rt.material.sheen = Math.max(0, Math.min(1, patch.sheen));
    }
    this.reflectionDirty = true;
    return true;
  }

  setLiveMaterialByMatId(
    matId: string,
    patch: {
      color?: string;
      roughness?: number;
      metallic?: number;
      emissive?: string;
      emissiveIntensity?: number;
      opacity?: number;
      clearcoat?: number;
      clearcoatRoughness?: number;
      transmission?: number;
      ior?: number;
      sheen?: number;
      envMapIntensity?: number;
    },
  ): boolean {
    const entry = this.materials.get(matId);
    if (!entry) return false;
    if (patch.color !== undefined) entry.mat.color.set(patch.color);
    if (patch.roughness !== undefined) entry.mat.roughness = Math.max(0, Math.min(1, patch.roughness));
    if (patch.metallic !== undefined) entry.mat.metalness = Math.max(0, Math.min(1, patch.metallic));
    if (patch.emissive !== undefined) entry.mat.emissive.set(patch.emissive);
    if (patch.emissiveIntensity !== undefined) entry.mat.emissiveIntensity = Math.max(0, patch.emissiveIntensity);
    if (patch.opacity !== undefined) {
      entry.mat.opacity = Math.max(0, Math.min(1, patch.opacity));
      entry.mat.transparent = entry.mat.opacity < 0.995;
    }
    if (patch.envMapIntensity !== undefined) entry.mat.envMapIntensity = Math.max(0, Math.min(4, patch.envMapIntensity));
    if (entry.mat instanceof THREE.MeshPhysicalMaterial) {
      if (patch.clearcoat !== undefined) entry.mat.clearcoat = Math.max(0, Math.min(1, patch.clearcoat));
      if (patch.clearcoatRoughness !== undefined) entry.mat.clearcoatRoughness = Math.max(0, Math.min(1, patch.clearcoatRoughness));
      if (patch.transmission !== undefined) entry.mat.transmission = Math.max(0, Math.min(1, patch.transmission));
      if (patch.ior !== undefined) entry.mat.ior = Math.max(1, Math.min(2.6, patch.ior));
      if (patch.sheen !== undefined) entry.mat.sheen = Math.max(0, Math.min(1, patch.sheen));
    }
    this.reflectionDirty = true;
    return true;
  }

  setLiveExpression(objId: string, key: keyof ExpressionWeights, value: number): boolean {
    const rt = this.runtimes.get(objId);
    if (!rt) return false;
    this.scriptOwnedExpr.add(objId);
    rt.exprOverride = { ...(rt.exprOverride ?? {}), [key]: value };
    this.updateSkeleton();
    return true;
  }

  controlParticles(
    id: string,
    opts: { active?: boolean; burst?: number; rate?: number; color?: string; speed?: number },
  ): boolean {
    const rt = this.runtimes.get(id);
    if (!rt?.particles) return false;
    if (opts.active !== undefined) {
      rt.particles.paused = !opts.active;
      if (rt.particlePoints) rt.particlePoints.visible = opts.active || rt.particles.particles.length > 0;
    }
    if (opts.rate !== undefined && Number.isFinite(opts.rate)) {
      rt.particles.data = { ...rt.particles.data, rate: Math.max(0, opts.rate) };
    }
    if (opts.speed !== undefined && Number.isFinite(opts.speed)) {
      rt.particles.data = { ...rt.particles.data, speed: Math.max(0, opts.speed) };
    }
    if (opts.color) {
      rt.particles.data = { ...rt.particles.data, color: opts.color };
    }
    if (opts.burst !== undefined && opts.burst > 0) {
      rt.particles.burst(opts.burst);
    }
    if (rt.particlePoints) {
      this.syncParticleGeometry(rt);
    }
    return true;
  }

  private syncParticleGeometry(rt: Runtime): void {
    if (!rt.particles || !rt.particlePoints) return;
    if (!rt.particles.updateGeometry(rt.particlePoints.geometry)) {
      rt.particlePoints.geometry.dispose();
      rt.particlePoints.geometry = rt.particles.buildGeometry();
    }
  }

  setLiveCameraFov(id: string, fov: number): boolean {
    const rt = this.runtimes.get(id);
    if (!rt?.camera || !(rt.camera instanceof THREE.PerspectiveCamera)) return false;
    this.scriptOwnedCameras.add(id);
    const clamped = Math.max(10, Math.min(140, fov));
    rt.camera.fov = clamped;
    rt.camera.userData.animatedFov = clamped;
    rt.camera.updateProjectionMatrix();
    return true;
  }

  lookAtTarget(id: string, targetPos: Vec3): boolean {
    const rt = this.runtimes.get(id);
    if (!rt) return false;
    this.scriptOwnedIds.add(id);
    if (rt.camera) {
      rt.group.getWorldPosition(this._camLookEye);
      this._camLookTarget.set(targetPos[0], targetPos[1], targetPos[2]);
      if (this._camLookEye.distanceToSquared(this._camLookTarget) > 1e-6) {
        this._camLookMat.lookAt(this._camLookEye, this._camLookTarget, this._camLookUp);
        rt.group.quaternion.setFromRotationMatrix(this._camLookMat);
        rt.group.rotation.order = 'YXZ';
        rt.group.rotation.setFromQuaternion(rt.group.quaternion, 'YXZ');
        rt.group.updateMatrixWorld(true);
      }
    } else {
      rt.group.lookAt(targetPos[0], targetPos[1], targetPos[2]);
    }
    this.physics.setBodyRotation(id, rt.group.rotation.x, rt.group.rotation.y, rt.group.rotation.z);
    this.reflectionDirty = true;
    return true;
  }

  getObjectPosition(id: string): Vec3 {
    const rt = this.runtimes.get(id);
    if (!rt) return [0, 0, 0];
    return [rt.group.position.x, rt.group.position.y, rt.group.position.z];
  }

  getObjectRotation(id: string): Vec3 {
    const rt = this.runtimes.get(id);
    if (!rt) return [0, 0, 0];
    return [rt.group.rotation.x, rt.group.rotation.y, rt.group.rotation.z];
  }

  getObjectScale(id: string): Vec3 {
    const rt = this.runtimes.get(id);
    if (!rt) return [1, 1, 1];
    return [rt.group.scale.x, rt.group.scale.y, rt.group.scale.z];
  }

  setLiveFog(patch: { enabled: boolean; color?: string; density?: number }) {
    if (!patch.enabled) {
      this.scene.fog = null;
      return;
    }
    const color = patch.color || '#0b1220';
    const density = Math.max(0.0005, Math.min(0.5, patch.density ?? 0.04));
    this.scene.fog = new THREE.FogExp2(color, density);
  }

  getForwardVector(id: string): Vec3 {
    const rt = this.runtimes.get(id);
    if (!rt) return [0, 0, -1];
    const dir = new THREE.Vector3(0, 0, -1).applyEuler(rt.group.rotation).normalize();
    return [dir.x, dir.y, dir.z];
  }

  findObjectId(query: string, byTag = false): string {
    const q = query.trim().toLowerCase();
    if (!q || !this.project) return '';
    for (const o of this.project.objects) {
      if (byTag) {
        if (o.tags?.some((t) => t.toLowerCase() === q)) return o.id;
      } else if (o.name.toLowerCase() === q || o.id === query) {
        return o.id;
      }
    }
    return '';
  }

  setPlayerMovementParams(speed?: number, jumpForce?: number) {
    if (speed !== undefined && Number.isFinite(speed)) this.playerMoveSpeed = Math.max(0.2, speed);
    if (jumpForce !== undefined && Number.isFinite(jumpForce)) this.playerJumpForce = Math.max(0.5, jumpForce);
  }

  spawnRuntimeClone(templateId: string, pos: Vec3): string | null {
    if (!this.project || !templateId) return null;
    if (this.spawnedRuntimeIds.size >= 120) return null; // safety cap
    const template = this.project.objects.find((o) => o.id === templateId || o.name === templateId);
    if (!template) return null;
    const cloneId = `rt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const cloneObj: SceneObject = {
      ...structuredClone(template),
      id: cloneId,
      parentId: null,
      visible: true,
      transform: {
        position: [pos[0], pos[1], pos[2]],
        rotation: [...template.transform.rotation],
        scale: [...template.transform.scale],
      },
    };
    const rt = this.createRuntime(cloneObj);
    this.updateRuntime(rt, cloneObj, this.project);
    this.applyTransform(rt.group, cloneObj.transform);
    this.scene.add(rt.group);
    this.runtimes.set(cloneId, rt);
    this.spawnedRuntimeIds.add(cloneId);
    this.setShading(this.shading);

    this.registerPhysicsBody(cloneObj, rt, this.project);
    this.syncColliderGizmos(rt, cloneObj, resolveEngineMode(this.project) === '2d');
    this.reflectionDirty = true;
    return cloneId;
  }

  moveWithCollision(id: string, dx: number, dy: number, dz: number, slide = true): MoveCollideResult {
    const rt = this.runtimes.get(id);
    const body = this.physics.getBody(id);
    if (rt) this.scriptOwnedIds.add(id);
    if (body) {
      const res = this.physics.moveAndCollide(id, dx, dy, dz, slide);
      if (rt) rt.group.position.set(body.pos[0], body.pos[1], body.pos[2]);
      return res;
    }
    if (rt) {
      rt.group.position.x += dx;
      rt.group.position.y += dy;
      rt.group.position.z += dz;
      return {
        hit: false,
        otherId: '',
        normal: [0, 0, 0],
        point: [rt.group.position.x, rt.group.position.y, rt.group.position.z],
        grounded: false,
        wall: false,
        ceiling: false,
        deltaMoved: [dx, dy, dz],
      };
    }
    return { hit: false, otherId: '', normal: [0, 0, 0], point: [0, 0, 0], grounded: false, wall: false, ceiling: false, deltaMoved: [0, 0, 0] };
  }

  syncPhysicsTransformsToScene() {
    for (const body of this.physics.bodies) {
      if (body.isStatic || this.animatedTransformIds.has(body.id)) continue;
      const rt = this.runtimes.get(body.id);
      if (!rt || rt.camera) continue;
      rt.group.position.set(body.pos[0], body.pos[1], body.pos[2]);
      if (!body.lockRotation) {
        rt.group.rotation.set(body.rot[0], body.rot[1], body.rot[2], 'XYZ');
      }
    }
  }

  destroyRuntimeObject(id: string): boolean {
    if (!id) return false;
    this.physics.removeBody(id);
    this.physicsIds.delete(id);
    if (this.spawnedRuntimeIds.has(id)) {
      const rt = this.runtimes.get(id);
      if (rt) {
        this.disposeRuntime(rt);
        this.runtimes.delete(id);
      }
      this.spawnedRuntimeIds.delete(id);
      return true;
    }
    return this.setLiveVisible(id, false);
  }

  private buildPoseSignature(
    armData: ArmatureData | undefined,
    rigging: AnimationRiggingData | undefined,
    overrides: Map<string, Vec3> | undefined,
    posOver: Map<string, Vec3> | undefined,
    scaleOver: Map<string, Vec3> | undefined,
    expr: Partial<ExpressionWeights> | undefined,
    isIdentity: boolean,
    matElements: ArrayLike<number>,
    armRt?: ArmatureRuntime,
  ): string {
    let sig = '';
    if (armData?.pose) {
      for (const k in armData.pose) {
        const v = armData.pose[k];
        sig += `b${k}:${Math.round(v[0] * 1000)},${Math.round(v[1] * 1000)},${Math.round(v[2] * 1000)};`;
      }
    }
    if (armData?.posePos) {
      for (const k in armData.posePos) {
        const v = armData.posePos[k];
        sig += `bp${k}:${Math.round(v[0] * 1000)},${Math.round(v[1] * 1000)},${Math.round(v[2] * 1000)};`;
      }
    }
    if (armData?.poseScale) {
      for (const k in armData.poseScale) {
        const v = armData.poseScale[k];
        sig += `bs${k}:${Math.round(v[0] * 1000)},${Math.round(v[1] * 1000)},${Math.round(v[2] * 1000)};`;
      }
    }
    if (overrides?.size) {
      for (const [k, v] of overrides) {
        sig += `r${k}:${Math.round(v[0] * 1000)},${Math.round(v[1] * 1000)},${Math.round(v[2] * 1000)};`;
      }
    }
    if (posOver?.size) {
      for (const [k, v] of posOver) {
        sig += `p${k}:${Math.round(v[0] * 1000)},${Math.round(v[1] * 1000)},${Math.round(v[2] * 1000)};`;
      }
    }
    if (scaleOver?.size) {
      for (const [k, v] of scaleOver) {
        sig += `s${k}:${Math.round(v[0] * 1000)},${Math.round(v[1] * 1000)},${Math.round(v[2] * 1000)};`;
      }
    }
    if (rigging?.enabled && armRt) {
      sig += 'ik';
      for (const bone of armRt.bones.values()) {
        const q = bone.obj.quaternion;
        const p = bone.obj.position;
        sig += `${Math.round(q.x * 1000)},${Math.round(q.y * 1000)},${Math.round(q.z * 1000)},${Math.round(q.w * 1000)},${Math.round(p.y * 1000)};`;
      }
    }
    if (expr) {
      sig += `e${Math.round((expr.smile ?? 0) * 1000)},${Math.round((expr.frown ?? 0) * 1000)},${Math.round((expr.blink ?? 0) * 1000)},${Math.round((expr.jawOpen ?? 0) * 1000)},${Math.round((expr.browRaise ?? 0) * 1000)},${Math.round((expr.squint ?? 0) * 1000)};`;
    }
    if (!isIdentity) {
      sig += 'm';
      for (let i = 0; i < 16; i++) sig += `${Math.round(matElements[i] * 1000)},`;
    }
    return sig;
  }

  private getEffectiveRigging(armId: string, armData: ArmatureData): AnimationRiggingData | undefined {
    return this.runtimeRigOverrides.get(armId) ?? armData.rigging;
  }

  private makeRigSampler(): RigSurfaceSampler {
    return {
      sampleGroundY: (x, y, z, excludeArmId) => {
        const hitY = this.sampleSupportY(x, y, z, excludeArmId, 0);
        return hitY !== null ? { y: hitY } : null;
      },
      getObjectWorldPosition: (targetObjId) => {
        const rt = this.runtimes.get(targetObjId);
        if (!rt) return null;
        rt.group.updateWorldMatrix(true, false);
        rt.group.getWorldPosition(this.rigWorldPosScratch);
        return [this.rigWorldPosScratch.x, this.rigWorldPosScratch.y, this.rigWorldPosScratch.z];
      },
      getObjectWorldRotation: (targetObjId) => {
        const rt = this.runtimes.get(targetObjId);
        if (!rt) return null;
        rt.group.updateWorldMatrix(true, false);
        rt.group.getWorldQuaternion(this.rigWorldQuatScratch);
        this.rigWorldEulerScratch.setFromQuaternion(this.rigWorldQuatScratch, 'XYZ');
        return [this.rigWorldEulerScratch.x, this.rigWorldEulerScratch.y, this.rigWorldEulerScratch.z];
      },
    };
  }

  updateSkeleton() {
    if (!this.project) return;
    const relCache = new Map<string, Map<string, THREE.Matrix4>>();
    let rigSampler: RigSurfaceSampler | null = null;
    for (const obj of this.project.objects) {
      if (obj.kind !== 'armature' || !obj.armature) continue;
      const rt = this.runtimes.get(obj.id);
      if (!rt?.armature) continue;
      // Ensure parent hierarchy world matrices are current BEFORE applying pose and computing bone relative matrices.
      rt.group.updateWorldMatrix(true, false);
      const overrides = this.boneOverrides.get(obj.id) ?? null;
      const posOver = this.bonePosOverrides.get(obj.id) ?? null;
      const scaleOver = this.boneScaleOverrides.get(obj.id) ?? null;
      const effRig = this.getEffectiveRigging(obj.id, obj.armature);
      const effArmData = effRig !== obj.armature.rigging ? { ...obj.armature, rigging: effRig } : obj.armature;
      rt.armature.applyPose(effArmData, overrides, posOver, scaleOver);
      if (effRig?.enabled) {
        if (!rigSampler) rigSampler = this.makeRigSampler();
        evaluateAnimationRigging(obj.id, rt.armature, effArmData, rigSampler);
      }
      const rel = rt.armature.relativeMatrices();
      rt.armature.updateVisuals(rel);
      relCache.set(obj.id, rel);
    }
    const armInv = this._armInvScratch;
    for (const obj of this.project.objects) {
      if (!obj.skin) continue;
      const rt = this.runtimes.get(obj.id);
      const armRt = this.runtimes.get(obj.skin.armatureId);
      if (!rt?.skin || !armRt?.armature || !rt.mesh) continue;
      const rel = relCache.get(obj.skin.armatureId);
      if (!rel) continue;
      armRt.group.updateWorldMatrix(true, false);
      rt.group.updateWorldMatrix(true, false);
      const armDet = armRt.group.matrixWorld.determinant();
      let isIdentity = true;
      let meshToArm: THREE.Matrix4 | null = null;
      if (Math.abs(armDet) > 1e-8 && Number.isFinite(armDet)) {
        meshToArm = armInv.copy(armRt.group.matrixWorld).invert().multiply(rt.group.matrixWorld);
        const e = meshToArm.elements;
        isIdentity =
          Math.abs(e[0] - 1) < 1e-5 && Math.abs(e[5] - 1) < 1e-5 && Math.abs(e[10] - 1) < 1e-5 &&
          Math.abs(e[12]) < 1e-5 && Math.abs(e[13]) < 1e-5 && Math.abs(e[14]) < 1e-5 &&
          Math.abs(e[1]) < 1e-5 && Math.abs(e[2]) < 1e-5 && Math.abs(e[4]) < 1e-5 &&
          Math.abs(e[6]) < 1e-5 && Math.abs(e[8]) < 1e-5 && Math.abs(e[9]) < 1e-5;
      }
      const attr = rt.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const armData = this.objById.get(obj.skin.armatureId)?.armature;
      const effRig = armData ? this.getEffectiveRigging(obj.skin.armatureId, armData) : undefined;
      const poseSig = this.buildPoseSignature(
        armData,
        effRig,
        this.boneOverrides.get(obj.skin.armatureId),
        this.bonePosOverrides.get(obj.skin.armatureId),
        this.boneScaleOverrides.get(obj.skin.armatureId),
        rt.exprOverride ?? obj.expressions,
        isIdentity,
        meshToArm ? meshToArm.elements : armInv.elements,
        armRt.armature,
      );
      const hasAuthoredNormals = Boolean(
        rt.skin.source.normals && rt.skin.source.normals.length >= attr.count * 3,
      );
      const normalAttr = hasAuthoredNormals
        ? (rt.mesh.geometry.getAttribute('normal') as THREE.BufferAttribute | undefined) ?? null
        : null;
      const changed = deformSkin(
        rt.skin,
        armRt.armature,
        rt.exprOverride ?? obj.expressions,
        rel,
        attr,
        poseSig,
        isIdentity ? null : meshToArm,
        normalAttr,
      );
      if (changed) {
        if (!normalAttr) {
          rt.mesh.geometry.computeVertexNormals();
        }
        ensureSmoothOutlineNormals(rt.mesh.geometry);
        rt.mesh.geometry.computeBoundingSphere();
      }
    }
  }

  private resolveArmatureObject(idOrQuery?: string | null): SceneObject | null {
    if (!this.project) return null;
    const objs = this.project.objects;
    if (!idOrQuery) {
      return objs.find((o) => o.kind === 'armature' && o.armature) ?? null;
    }
    const direct =
      this.objById.get(idOrQuery) ??
      objs.find((o) => o.name === idOrQuery || o.name.toLowerCase() === idOrQuery.toLowerCase()) ??
      null;
    if (direct) {
      if (direct.kind === 'armature' && direct.armature) return direct;
      if (direct.skin?.armatureId) {
        const linked = objs.find((o) => o.id === direct.skin!.armatureId && o.kind === 'armature' && o.armature);
        if (linked) return linked;
      }
      // Look for descendant armature
      const queue = [direct.id];
      const visited = new Set<string>();
      while (queue.length) {
        const curId = queue.shift()!;
        if (visited.has(curId)) continue;
        visited.add(curId);
        for (const candidate of objs) {
          if (candidate.parentId !== curId) continue;
          if (candidate.kind === 'armature' && candidate.armature) return candidate;
          queue.push(candidate.id);
        }
      }
      // Check parent if armature
      if (direct.parentId) {
        const parentArm = objs.find((o) => o.id === direct.parentId && o.kind === 'armature' && o.armature);
        if (parentArm) return parentArm;
      }
    }
    return null;
  }

  private resolveBoneIdOnArmature(armData: ArmatureData, boneIdOrSlotOrName: string): string | null {
    if (!boneIdOrSlotOrName) return null;
    const direct = armData.bones.find((b) => b.id === boneIdOrSlotOrName);
    if (direct) return direct.id;
    const lower = boneIdOrSlotOrName.trim().toLowerCase();
    const byName = armData.bones.find((b) => b.name.toLowerCase() === lower);
    if (byName) return byName.id;
    const avatar = ensureHumanoidAvatar(armData);
    for (const [slot, boneId] of Object.entries(avatar.boneMap)) {
      if (boneId && slot.toLowerCase() === lower) return boneId;
    }
    return null;
  }

  private ensureRuntimeRiggingOverride(armId: string, armData: ArmatureData): AnimationRiggingData {
    let rig = this.runtimeRigOverrides.get(armId);
    if (!rig) {
      rig = armData.rigging
        ? structuredClone(armData.rigging)
        : createDefaultAnimationRigging(armData);
      this.runtimeRigOverrides.set(armId, rig);
    }
    return rig;
  }

  stepAnimators(dt: number, playerId?: string | null, keys?: Set<string>) {
    if (!this.project || dt <= 0) return;
    let needsSkeletonUpdate = false;
    const inputMap = this.project.inputMap?.length
      ? this.project.inputMap
      : useSettings.getState().defaultInputMap;
    const isSprinting = keys ? isInputActionPressed('sprint', inputMap, keys) : false;

    for (const obj of this.project.objects) {
      if (obj.kind !== 'armature' || !obj.armature) continue;
      const effRig = this.getEffectiveRigging(obj.id, obj.armature);
      if (effRig?.enabled) needsSkeletonUpdate = true;

      const ctrl = obj.armature.animator;
      if (!ctrl?.enabled || !ctrl.layers.length) continue;

      if (ctrl.autoFeedMovementParams) {
        // Determine root driver object (parent character controller if linked, else player or armature itself)
        const driverId =
          (obj.parentId && this.objById.get(obj.parentId)?.character ? obj.parentId : null) ??
          (obj.character ? obj.id : null) ??
          (playerId && (obj.parentId === playerId || obj.id === playerId) ? playerId : obj.id);
        const ps = this.playState.get(driverId);
        const body = this.physics.getBody(driverId);
        const vx = body ? body.vel[0] : (ps?.velX ?? 0);
        const vy = body ? body.vel[1] : (ps?.velY ?? 0);
        const vz = body ? body.vel[2] : (ps?.velZ ?? 0);
        const speed = Math.hypot(vx, vz);
        const grounded = body ? body.grounded : (ps?.grounded ?? true);
        this.animatorSystem.setParam(obj.id, ctrl, 'Speed', speed);
        this.animatorSystem.setParam(obj.id, ctrl, 'MoveX', vx);
        this.animatorSystem.setParam(obj.id, ctrl, 'MoveZ', vz);
        this.animatorSystem.setParam(obj.id, ctrl, 'VerticalSpeed', vy);
        this.animatorSystem.setParam(obj.id, ctrl, 'Grounded', grounded);
        this.animatorSystem.setParam(obj.id, ctrl, 'Sprinting', isSprinting);
      }

      const armForEval = effRig !== obj.armature.rigging ? { ...obj.armature, rigging: effRig } : obj.armature;
      const out = this.animatorSystem.stepArmature(this.project, obj.id, armForEval, dt);
      if (!out) continue;

      needsSkeletonUpdate = true;
      this.activeAnimatorStates.set(obj.id, out.activeStateNames);

      if (!this.boneOverrides.has(obj.id)) this.boneOverrides.set(obj.id, new Map());
      const rotMap = this.boneOverrides.get(obj.id)!;
      for (const [bId, r] of out.rotations) rotMap.set(bId, r);

      if (!this.bonePosOverrides.has(obj.id)) this.bonePosOverrides.set(obj.id, new Map());
      const posMap = this.bonePosOverrides.get(obj.id)!;
      for (const [bId, p] of out.positions) posMap.set(bId, p);

      if (!this.boneScaleOverrides.has(obj.id)) this.boneScaleOverrides.set(obj.id, new Map());
      const scaleMap = this.boneScaleOverrides.get(obj.id)!;
      for (const [bId, s] of out.scales) scaleMap.set(bId, s);

      // Apply Root Motion to driver root transform/physics body
      const rm = out.rootMotion;
      if (Math.abs(rm.dx) > 1e-6 || Math.abs(rm.dy) > 1e-6 || Math.abs(rm.dz) > 1e-6 || Math.abs(rm.dyaw) > 1e-6) {
        const rootTargetId =
          (obj.parentId && this.runtimes.has(obj.parentId) && (this.objById.get(obj.parentId)?.character || this.physics.getBody(obj.parentId)))
            ? obj.parentId
            : obj.id;
        const rootRt = this.runtimes.get(rootTargetId);
        if (rootRt) {
          const yaw = rootRt.group.rotation.y + rm.dyaw;
          rootRt.group.rotation.y = yaw;
          this.physics.setBodyRotation(rootTargetId, rootRt.group.rotation.x, yaw, rootRt.group.rotation.z);
          const cosY = Math.cos(yaw);
          const sinY = Math.sin(yaw);
          const wx = rm.dx * cosY + rm.dz * sinY;
          const wz = -rm.dx * sinY + rm.dz * cosY;
          this.moveWithCollision(rootTargetId, wx, rm.dy, wz, true);
          this.reflectionDirty = true;
        }
      }
    }

    if (needsSkeletonUpdate) {
      this.updateSkeleton();
    }
  }

  setAnimatorParam(targetId: string, name: string, value: number | boolean): boolean {
    const armObj = this.resolveArmatureObject(targetId);
    if (!armObj?.armature?.animator) return false;
    this.animatorSystem.setParam(armObj.id, armObj.armature.animator, name, value);
    return true;
  }

  getAnimatorParam(targetId: string, name: string): number | boolean {
    const armObj = this.resolveArmatureObject(targetId);
    if (!armObj?.armature?.animator) return 0;
    return this.animatorSystem.getParam(armObj.id, armObj.armature.animator, name);
  }

  setAnimatorTrigger(targetId: string, name: string): boolean {
    const armObj = this.resolveArmatureObject(targetId);
    if (!armObj?.armature?.animator) return false;
    this.animatorSystem.setTrigger(armObj.id, armObj.armature.animator, name);
    return true;
  }

  resetAnimatorTrigger(targetId: string, name: string): boolean {
    const armObj = this.resolveArmatureObject(targetId);
    if (!armObj?.armature?.animator) return false;
    this.animatorSystem.resetTrigger(armObj.id, armObj.armature.animator, name);
    return true;
  }

  getAnimatorState(targetId: string, layerIndex = 0): string {
    const armObj = this.resolveArmatureObject(targetId);
    if (!armObj?.armature?.animator) return '';
    const activeNames = this.activeAnimatorStates.get(armObj.id);
    if (activeNames) {
      const layer = armObj.armature.animator.layers[layerIndex];
      if (layer && activeNames[layer.name]) return activeNames[layer.name];
      const vals = Object.values(activeNames);
      if (vals[layerIndex]) return vals[layerIndex];
    }
    const stateId = this.animatorSystem.getActiveStateName(armObj.id, layerIndex);
    const layer = armObj.armature.animator.layers[layerIndex];
    return layer?.states.find((s) => s.id === stateId)?.name ?? stateId;
  }

  setLiveBoneTransform(
    targetId: string,
    boneIdOrSlot: string,
    patch: { rotation?: Vec3; position?: Vec3; scale?: Vec3 },
  ): boolean {
    const armObj = this.resolveArmatureObject(targetId);
    if (!armObj?.armature) return false;
    const boneId = this.resolveBoneIdOnArmature(armObj.armature, boneIdOrSlot);
    if (!boneId) return false;
    if (patch.rotation) {
      if (!this.boneOverrides.has(armObj.id)) this.boneOverrides.set(armObj.id, new Map());
      this.boneOverrides.get(armObj.id)!.set(boneId, [...patch.rotation]);
    }
    if (patch.position) {
      if (!this.bonePosOverrides.has(armObj.id)) this.bonePosOverrides.set(armObj.id, new Map());
      this.bonePosOverrides.get(armObj.id)!.set(boneId, [...patch.position]);
    }
    if (patch.scale) {
      if (!this.boneScaleOverrides.has(armObj.id)) this.boneScaleOverrides.set(armObj.id, new Map());
      this.boneScaleOverrides.get(armObj.id)!.set(boneId, [
        Math.max(0.01, patch.scale[0]),
        Math.max(0.01, patch.scale[1]),
        Math.max(0.01, patch.scale[2]),
      ]);
    }
    this.scriptOwnedBones = true;
    this.updateSkeleton();
    return true;
  }

  getLiveBoneRotation(targetId: string, boneIdOrSlot: string): Vec3 {
    const armObj = this.resolveArmatureObject(targetId);
    if (!armObj?.armature) return [0, 0, 0];
    const boneId = this.resolveBoneIdOnArmature(armObj.armature, boneIdOrSlot);
    if (!boneId) return [0, 0, 0];
    const ov = this.boneOverrides.get(armObj.id)?.get(boneId);
    if (ov) return [...ov];
    const base = armObj.armature.pose[boneId];
    return base ? [...base] : [0, 0, 0];
  }

  setLiveIKTarget(
    targetId: string,
    constraintIdOrName: string,
    targetPos?: Vec3,
    weight?: number,
    hintPos?: Vec3,
    enabled?: boolean,
  ): boolean {
    const armObj = this.resolveArmatureObject(targetId);
    if (!armObj?.armature) return false;
    const rig = this.ensureRuntimeRiggingOverride(armObj.id, armObj.armature);
    const q = constraintIdOrName.trim().toLowerCase();
    const ik = rig.twoBoneIK.find(
      (c) => c.id === constraintIdOrName || c.name.toLowerCase() === q || (c.limbPreset && c.limbPreset.toLowerCase() === q),
    );
    if (!ik) return false;
    rig.enabled = true;
    if (enabled !== undefined) ik.enabled = enabled;
    if (targetPos) ik.targetPos = [targetPos[0], targetPos[1], targetPos[2]];
    if (hintPos) ik.hintPos = [hintPos[0], hintPos[1], hintPos[2]];
    if (weight !== undefined) ik.weight = Math.max(0, Math.min(1, weight));
    this.updateSkeleton();
    return true;
  }

  setLiveLookAt(
    targetId: string,
    opts: { targetPos?: Vec3; targetObjectId?: string | null; weight?: number; enabled?: boolean },
  ): boolean {
    const armObj = this.resolveArmatureObject(targetId);
    if (!armObj?.armature) return false;
    const rig = this.ensureRuntimeRiggingOverride(armObj.id, armObj.armature);
    rig.enabled = true;
    if (opts.enabled !== undefined) rig.lookAt.enabled = opts.enabled;
    else rig.lookAt.enabled = true;
    if (opts.targetPos) rig.lookAt.targetPos = [opts.targetPos[0], opts.targetPos[1], opts.targetPos[2]];
    if (opts.targetObjectId !== undefined) rig.lookAt.targetObjectId = opts.targetObjectId;
    if (opts.weight !== undefined) rig.lookAt.weight = Math.max(0, Math.min(1, opts.weight));
    this.updateSkeleton();
    return true;
  }

  setLiveFingerPose(
    targetId: string,
    side: 'left' | 'right',
    pose: Partial<{
      enabled: boolean;
      weight: number;
      thumbCurl: number;
      indexCurl: number;
      middleCurl: number;
      ringCurl: number;
      pinkyCurl: number;
      spread: number;
    }>,
  ): boolean {
    const armObj = this.resolveArmatureObject(targetId);
    if (!armObj?.armature) return false;
    const rig = this.ensureRuntimeRiggingOverride(armObj.id, armObj.armature);
    rig.enabled = true;
    const targetHand = side === 'left' ? rig.fingerRig.left : rig.fingerRig.right;
    if (pose.enabled !== undefined) targetHand.enabled = pose.enabled;
    else targetHand.enabled = true;
    if (pose.thumbCurl !== undefined) targetHand.thumbCurl = Math.max(-0.5, Math.min(1.5, pose.thumbCurl));
    if (pose.indexCurl !== undefined) targetHand.indexCurl = Math.max(-0.5, Math.min(1.5, pose.indexCurl));
    if (pose.middleCurl !== undefined) targetHand.middleCurl = Math.max(-0.5, Math.min(1.5, pose.middleCurl));
    if (pose.ringCurl !== undefined) targetHand.ringCurl = Math.max(-0.5, Math.min(1.5, pose.ringCurl));
    if (pose.pinkyCurl !== undefined) targetHand.pinkyCurl = Math.max(-0.5, Math.min(1.5, pose.pinkyCurl));
    if (pose.spread !== undefined) targetHand.spread = Math.max(-1, Math.min(1, pose.spread));
    this.updateSkeleton();
    return true;
  }

  setLiveFootGrounding(targetId: string, enabled: boolean, weight?: number): boolean {
    const armObj = this.resolveArmatureObject(targetId);
    if (!armObj?.armature) return false;
    const rig = this.ensureRuntimeRiggingOverride(armObj.id, armObj.armature);
    rig.enabled = true;
    rig.footGrounding.enabled = enabled;
    if (weight !== undefined) rig.footGrounding.weight = Math.max(0, Math.min(1, weight));
    this.updateSkeleton();
    return true;
  }

  setLiveRootMotion(targetId: string, enabled: boolean): boolean {
    const armObj = this.resolveArmatureObject(targetId);
    if (!armObj?.armature) return false;
    const rig = this.ensureRuntimeRiggingOverride(armObj.id, armObj.armature);
    rig.rootMotion.enabled = enabled;
    return true;
  }

  stepSims(dt: number, playing: boolean, advanceCrowd = true, camera?: THREE.Camera) {
    if (!this.project) return;
    const skipFar = this.perfPrefs.skipOffscreenSims;
    const simDistSq = Math.pow(Math.max(30, this.perfPrefs.maxDrawDistance * 0.75), 2);
    const densityScale = Math.max(0.25, Math.min(1.5, this.perfPrefs.particleDensityScale ?? 1));
    if (skipFar && camera) {
      camera.getWorldPosition(this._cullCamPos);
      camera.updateMatrixWorld();
      this._cullProjScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this._cullFrustum.setFromProjectionMatrix(this._cullProjScreen);
    }
    let skipped = 0;

    for (const rt of this.runtimes.values()) {
      const hasSim = Boolean((rt.particles && rt.particlePoints) || rt.vfx || (rt.cloth && rt.clothMesh) || (rt.hair && rt.hairLines));
      if (!hasSim) continue;
      if (skipFar && !rt.group.visible) {
        skipped += 1;
        continue;
      }
      if (skipFar && camera) {
        rt.group.getWorldPosition(this._cullObjPos);
        if (this._cullCamPos.distanceToSquared(this._cullObjPos) > simDistSq) {
          skipped += 1;
          continue;
        }
        this._cullSphere.set(this._cullObjPos, 6.5);
        if (!this._cullFrustum.intersectsSphere(this._cullSphere)) {
          skipped += 1;
          continue;
        }
      }
      if (rt.particles && rt.particlePoints && playing) {
        rt.particles.step(dt, densityScale);
        this.syncParticleGeometry(rt);
      }
      if (rt.vfx && playing) {
        rt.vfx.setDensityScale(densityScale);
        rt.vfx.step(dt, camera);
      }
      if (rt.cloth && rt.clothMesh && playing) {
        rt.cloth.step(dt);
        rt.cloth.updateGeometry(rt.clothMesh.geometry);
      }
      if (rt.hair && rt.hairLines && playing) {
        rt.hair.step(dt);
        rt.hair.updateGeometry(rt.hairLines.geometry);
      }
    }
    this.lastSkippedSims = skipped;
    if (playing && advanceCrowd) {
      for (const crt of this.crowdRuntimes.values()) crt.step(dt);
    }
    if (playing && this.project.physics.enabled && this.physics.bodies.length) {
      // Keyframed bodies act as real moving kinematic colliders so animations are never overwritten.
      const savedStatic = this._savedStaticScratch;
      savedStatic.clear();
      for (const body of this.physics.bodies) {
        if (!this.animatedTransformIds.has(body.id)) continue;
        const rt = this.runtimes.get(body.id);
        if (!rt) continue;
        savedStatic.set(body.id, body.isStatic);
        body.isStatic = true;
        if (rt.group.parent && rt.group.parent !== this.scene) {
          rt.group.updateWorldMatrix(true, false);
          rt.group.matrixWorld.decompose(this._physPosScratch, this._physQuatScratch, this._physScaleScratch);
          this._physEulerScratch.setFromQuaternion(this._physQuatScratch, 'XYZ');
          body.pos[0] = this._physPosScratch.x; body.pos[1] = this._physPosScratch.y; body.pos[2] = this._physPosScratch.z;
          body.rot[0] = this._physEulerScratch.x; body.rot[1] = this._physEulerScratch.y; body.rot[2] = this._physEulerScratch.z;
        } else {
          body.pos[0] = rt.group.position.x;
          body.pos[1] = rt.group.position.y;
          body.pos[2] = rt.group.position.z;
          body.rot[0] = rt.group.rotation.x;
          body.rot[1] = rt.group.rotation.y;
          body.rot[2] = rt.group.rotation.z;
        }
        body.vel[0] = 0;
        body.vel[1] = 0;
        body.vel[2] = 0;
      }
      // Cache static raycast surface candidates once per physics step instead of per body per frame.
      this.rebuildStepSurfaceCache();
      this._stepSurfaceCacheActive = true;
      try {
        const baseSubsteps = Math.max(1, Math.min(8, Math.round(this.project.physics.substeps ?? 1)));
        const substeps = this.perfPrefs.physicsThrottleOnLowFps && this.liveFpsEstimate < 25 ? 1 : baseSubsteps;
        const subDt = dt / substeps;
        for (let s = 0; s < substeps; s++) {
          this.physics.step(
            subDt,
            this.project.physics.gravity,
            this.project.physics.restitution,
            this.project.physics.friction,
            (body) => this.sampleBodySurfaceY(body),
          );
        }
      } finally {
        this._stepSurfaceCacheActive = false;
      }
      for (const body of this.physics.bodies) {
        const prev = savedStatic.get(body.id);
        if (prev !== undefined) {
          body.isStatic = prev;
          continue;
        }
        if (body.isStatic) continue;
        const rt = this.runtimes.get(body.id);
        if (!rt) continue;
        const obj = this.objById.get(body.id);
        if (obj?.parentId && this.objById.get(obj.parentId)?.kind === 'armature') continue;
        if (rt.group.parent && rt.group.parent !== this.scene) {
          const parent = rt.group.parent;
          parent.updateWorldMatrix(true, false);
          this._physPosScratch.set(body.pos[0], body.pos[1], body.pos[2]);
          parent.worldToLocal(this._physPosScratch);
          rt.group.position.copy(this._physPosScratch);
          if (!body.lockRotation) {
            parent.getWorldQuaternion(this._physParentQuatScratch).invert();
            this._physEulerScratch.set(body.rot[0], body.rot[1], body.rot[2], 'XYZ');
            this._physWorldQuatScratch.setFromEuler(this._physEulerScratch);
            this._physParentQuatScratch.multiply(this._physWorldQuatScratch);
            rt.group.quaternion.copy(this._physParentQuatScratch);
          }
        } else {
          rt.group.position.set(body.pos[0], body.pos[1], body.pos[2]);
          if (!body.lockRotation) {
            rt.group.rotation.set(body.rot[0], body.rot[1], body.rot[2], 'XYZ');
          }
        }
      }
    }
  }

  resetSims() {
    for (const rt of this.runtimes.values()) {
      if (rt.particles) { rt.particles.reset(); if (rt.particlePoints) this.syncParticleGeometry(rt); }
      if (rt.vfx) { rt.vfx.reset(); }
      if (rt.cloth) { rt.cloth.reset(); if (rt.clothMesh) rt.cloth.updateGeometry(rt.clothMesh.geometry); }
      if (rt.hair) { rt.hair.reset(); if (rt.hairLines) rt.hair.updateGeometry(rt.hairLines.geometry); }
    }
    for (const crt of this.crowdRuntimes.values()) crt.reset();
    this.physics.reset();
  }

  private isRelatedHierarchy(aId: string, bId: string): boolean {
    if (aId === bId) return true;
    const byId = this.objById;
    let cur = byId.get(aId);
    while (cur) {
      if (cur.id === bId || cur.skin?.armatureId === bId) return true;
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    cur = byId.get(bId);
    while (cur) {
      if (cur.id === aId || cur.skin?.armatureId === aId) return true;
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return false;
  }

  private rebuildStepSurfaceCache() {
    const candidates = this._surfaceCandidates;
    const ids = this._surfaceCandidateIds;
    candidates.length = 0;
    ids.length = 0;
    const objById = this.objById;
    for (const rt of this.runtimes.values()) {
      if (!rt.mesh || !this.isVisibleInHierarchy(rt.group)) continue;
      if (rt.mesh.userData?.helper) continue;
      const obj = objById.get(rt.id);
      if (!obj) continue;
      const rawCols = obj.physics?.colliders?.length
        ? obj.physics.colliders
        : (obj.physics?.collider ? [obj.physics.collider] : []);
      const hasExplicitSolidCollider = rawCols.some((c) => c.enabled !== false && !c.isTrigger);
      const isTerrain = obj.kind === 'terrain' && Boolean(obj.terrain);
      if (!isTerrain && !hasExplicitSolidCollider) continue;
      const otherBody = this.physics.getBody(rt.id);
      if (otherBody && !otherBody.isStatic) continue;
      rt.group.updateWorldMatrix(true, false);
      candidates.push(rt.mesh);
      ids.push(rt.id);
    }
  }

  private collectSurfaceCandidates(excludeId: string): THREE.Object3D[] {
    const candidates = this._surfaceCandidates;
    candidates.length = 0;
    const objById = this.objById;
    for (const rt of this.runtimes.values()) {
      if (!rt.mesh || !this.isVisibleInHierarchy(rt.group)) continue;
      if (rt.mesh.userData?.helper) continue;
      if (this.isRelatedHierarchy(excludeId, rt.id)) continue;
      const obj = objById.get(rt.id);
      if (!obj) continue;
      const rawCols = obj.physics?.colliders?.length
        ? obj.physics.colliders
        : (obj.physics?.collider ? [obj.physics.collider] : []);
      const hasExplicitSolidCollider = rawCols.some((c) => c.enabled !== false && !c.isTrigger);
      const isTerrain = obj.kind === 'terrain' && Boolean(obj.terrain);
      if (!isTerrain && !hasExplicitSolidCollider) continue;
      const otherBody = this.physics.getBody(rt.id);
      if (otherBody && !otherBody.isStatic) continue;
      rt.group.updateWorldMatrix(true, false);
      candidates.push(rt.mesh);
    }
    return candidates;
  }

  private sampleBodySurfaceY(body: BodyState): number | null {
    if (body.is2d || !body.useGravity) return null;
    const candidates = this._stepSurfaceCacheActive
      ? this._surfaceCandidates
      : this.collectSurfaceCandidates(body.id);
    if (!candidates.length) return null;
    const hx = Math.min(0.45, body.halfX * 0.55);
    const hz = Math.min(0.45, body.halfZ * 0.55);
    const bottomY = body.pos[1] - body.bottomOffset;
    const originY = bottomY + 0.15;
    // Use fewer rays on mobile for high FPS while keeping center + diagonal stability.
    const offsets: Array<[number, number]> = this.isMobile
      ? [[0, 0]]
      : [[0, 0], [hx, hz], [-hx, hz], [hx, -hz], [-hx, -hz]];
    let highest: number | null = null;
    this.supportRay.near = 0;
    this.supportRay.far = 250;
    for (let oi = 0; oi < offsets.length; oi++) {
      const [ox, oz] = offsets[oi];
      this.rayOrigin.set(body.pos[0] + ox, originY, body.pos[2] + oz);
      this.supportRay.set(this.rayOrigin, this.downDir);
      const hits = this.supportRay.intersectObjects(candidates, false);
      for (let hi = 0; hi < hits.length; hi++) {
        const hit = hits[hi];
        if (this._stepSurfaceCacheActive) {
          const hitIdx = candidates.indexOf(hit.object);
          if (hitIdx >= 0 && this.isRelatedHierarchy(body.id, this._surfaceCandidateIds[hitIdx])) {
            continue;
          }
        }
        const y = hit.point.y;
        if (y <= originY && (highest === null || y > highest)) highest = y;
        break;
      }
    }
    return highest;
  }

  private sampleSupportY(x: number, y: number, z: number, excludeId: string, stepUp = 0.65): number | null {
    const candidates = this.collectSurfaceCandidates(excludeId);
    if (!candidates.length) return null;
    this.rayOrigin.set(x, y + stepUp, z);
    this.supportRay.set(this.rayOrigin, this.downDir);
    this.supportRay.near = 0;
    this.supportRay.far = 2500;
    const hits = this.supportRay.intersectObjects(candidates, false);
    if (!hits.length) return null;
    return hits[0].point.y;
  }

  private ensurePlayState(id: string) {
    let ps = this.playState.get(id);
    if (!ps) {
      ps = {
        dx: 0, dy: 0, dz: 0,
        velX: 0, velY: 0, velZ: 0,
        rotY: 0, grounded: false,
        hasOffset: false,
      };
      this.playState.set(id, ps);
    }
    return ps;
  }

  triggerPlayJump(targetId: string | null): boolean {
    if (!targetId) return false;
    const body = this.physics.getBody(targetId);
    if (body) {
      if (!body.grounded || body.isStatic) return false;
      return this.physics.applyImpulse(targetId, 0, 5.6, 0, 0, 0);
    }
    const ps = this.ensurePlayState(targetId);
    if (!ps.grounded) return false;
    ps.velY = 5.4;
    ps.grounded = false;
    ps.hasOffset = true;
    return true;
  }

  applyPlayImpulse(objectId: string, dir: THREE.Vector3, strength = 6.5, upLift = 0): boolean {
    const rt = this.runtimes.get(objectId);
    if (!rt) return false;
    const d = dir.clone();
    if (d.lengthSq() < 1e-6) d.set(0, 0, -1);
    d.normalize();
    const vx = d.x * strength;
    const vy = upLift > 0 ? Math.max(upLift, d.y * strength + upLift) : d.y * strength;
    const vz = d.z * strength;
    if (this.physics.applyImpulse(objectId, vx, vy, vz, d.z * 2.2, -d.x * 2.2)) {
      return true;
    }
    const ps = this.ensurePlayState(objectId);
    ps.velX += vx * 0.55;
    ps.velY = vy >= 0 ? Math.max(ps.velY, vy * 0.65) : ps.velY + vy * 0.65;
    ps.velZ += vz * 0.55;
    ps.grounded = false;
    ps.hasOffset = true;
    return true;
  }

  stepPlayControls(dt: number, targetId: string | null, keys: Set<string>, camera: THREE.Camera, enabled = false) {
    if (!enabled || dt <= 0) return;
    const mobile = isMobileControlsAllowed() ? stepMobileControls(dt) : null;
    const effTargetId = (mobile?.active && mobile.targetObjectId) ? mobile.targetObjectId : targetId;
    if (!effTargetId) return;
    const rt = this.runtimes.get(effTargetId);
    if (!rt) return;

    const charObj = this.objById.get(effTargetId) ?? this.project?.objects.find((o) => o.id === effTargetId);
    if (charObj?.character && !charObj.character.enabled) return;
    const charCfg = resolveCharacterConfig(charObj?.character);

    const inputMap = this.project?.inputMap?.length
      ? this.project.inputMap
      : useSettings.getState().defaultInputMap;
    const allowGp = charCfg.gamepadEnabled;
    const inputVec = getInputVector('move_left', 'move_right', 'move_backward', 'move_forward', inputMap, keys, { allowGamepad: allowGp });
    const isSprinting = isInputActionPressed('sprint', inputMap, keys, { allowGamepad: allowGp });
    const isCrouching = isInputActionPressed('crouch', inputMap, keys, { allowGamepad: allowGp });
    const wantsJump = isInputActionPressed('jump', inputMap, keys, { allowGamepad: allowGp }) || Boolean(mobile?.jumpRequested);

    const joyX = mobile ? mobile.joyX : 0;
    const joyY = mobile ? mobile.joyY : 0;
    const axisX = mobile ? mobile.axisX : 0;
    const axisY = mobile ? mobile.axisY : 0;
    const axisZ = mobile ? mobile.axisZ : 0;
    const vertMobile = mobile ? mobile.vertical : 0;
    const speedScale = mobile?.active ? Math.max(0.2, mobile.speedScale) : 1;

    const fwd = Math.max(-1, Math.min(1, inputVec.y + joyY));
    const strafe = Math.max(-1, Math.min(1, inputVec.x + joyX));
    const verticalInput = Math.max(-1, Math.min(1, vertMobile + axisY));

    const ps = this.ensurePlayState(effTargetId);
    const body = this.physics.getBody(effTargetId);
    const is2d = this.project?.engineMode === '2d';

    const baseSpeed = charObj?.character ? charCfg.moveSpeed : this.playerMoveSpeed;
    const speedMult = isCrouching ? charCfg.crouchMultiplier : isSprinting ? charCfg.sprintMultiplier : 1;
    const moveSpeed = Math.max(0.1, baseSpeed * speedMult * speedScale);
    const jumpForce = charObj?.character ? charCfg.jumpForce : this.playerJumpForce;

    if (is2d) {
      const total2dX = Math.max(-1, Math.min(1, strafe + axisX));
      const total2dY = Math.max(-1, Math.min(1, fwd + verticalInput));
      const hasExplicitVert = Math.abs(verticalInput) > 1e-4;
      if (body && !body.isStatic) {
        if (body.useGravity && !hasExplicitVert) {
          const dx = total2dX * moveSpeed * dt;
          if ((wantsJump || fwd > 0.35) && body.grounded) {
            this.physics.applyImpulse(effTargetId, 0, jumpForce, 0, 0, 0);
          }
          if (Math.abs(dx) > 1e-5) {
            this.physics.moveAndCollide(effTargetId, dx, 0, 0, true);
            rt.group.position.set(body.pos[0], body.pos[1], body.pos[2]);
          }
        } else {
          const dx = total2dX * moveSpeed * dt;
          const dy = total2dY * moveSpeed * dt;
          if (hasExplicitVert && body.useGravity) {
            body.suspendGravity = true;
            body.vel[1] = 0;
            body.grounded = false;
          }
          if (Math.abs(dx) > 1e-5 || Math.abs(dy) > 1e-5) {
            this.physics.moveAndCollide(effTargetId, dx, dy, 0, true);
            rt.group.position.set(body.pos[0], body.pos[1], body.pos[2]);
          }
        }
      } else {
        const vx = total2dX * moveSpeed;
        const vy = total2dY * moveSpeed;
        if (Math.abs(vx) > 0.001 || Math.abs(vy) > 0.001) {
          rt.group.position.x += vx * dt;
          rt.group.position.y += vy * dt;
          this.physics.setBodyPosition(effTargetId, rt.group.position.x, rt.group.position.y, rt.group.position.z);
        }
      }
      this.reflectionDirty = true;
      return;
    }

    // Compute camera-relative planar basis
    const camFwd = this.playForward;
    camera.getWorldDirection(camFwd);
    camFwd.y = 0;
    if (camFwd.lengthSq() < 1e-6) camFwd.set(0, 0, -1);
    camFwd.normalize();
    const camRight = this.playRight.crossVectors(camFwd, new THREE.Vector3(0, 1, 0)).normalize();

    const desiredPlanar = this.playMove.set(0, 0, 0);
    if (charCfg.controlMode === 'tank') {
      if (Math.abs(strafe) > 1e-4) {
        rt.group.rotation.y -= strafe * Math.max(1, charCfg.rotationSpeed) * 0.25 * dt;
      }
      const forwardDirX = Math.sin(rt.group.rotation.y);
      const forwardDirZ = Math.cos(rt.group.rotation.y);
      desiredPlanar.set(forwardDirX * fwd, 0, forwardDirZ * fwd);
    } else {
      desiredPlanar.addScaledVector(camFwd, fwd).addScaledVector(camRight, strafe);
    }
    const joyLen = desiredPlanar.length();
    if (joyLen > 1) desiredPlanar.multiplyScalar(1 / joyLen);

    // Axis XYZ control horizontal vector (world-space XYZ or camera-space)
    if (Math.abs(axisX) > 1e-4 || Math.abs(axisZ) > 1e-4) {
      if (mobile?.axisSpace === 'camera') {
        desiredPlanar.addScaledVector(camRight, axisX).addScaledVector(camFwd, axisZ);
      } else {
        desiredPlanar.x += axisX;
        desiredPlanar.z += axisZ;
      }
      if (desiredPlanar.length() > 1) desiredPlanar.normalize();
    }

    const isGroundedNow = body ? body.grounded : ps.grounded;
    const accelRate = (desiredPlanar.lengthSq() > 1e-4 ? charCfg.acceleration : charCfg.deceleration)
      * (isGroundedNow ? 1 : Math.max(0.05, charCfg.airControl));
    const targetVx = desiredPlanar.x * moveSpeed;
    const targetVz = desiredPlanar.z * moveSpeed;
    const blend = Math.min(1, Math.max(0.05, accelRate * dt));
    ps.velX += (targetVx - ps.velX) * blend;
    ps.velZ += (targetVz - ps.velZ) * blend;
    if (desiredPlanar.lengthSq() < 1e-4 && Math.hypot(ps.velX, ps.velZ) < 0.02) {
      ps.velX = 0;
      ps.velZ = 0;
    }

    const dx = ps.velX * dt;
    const dz = ps.velZ * dt;
    const dy = verticalInput * moveSpeed * dt;
    const hasVerticalControl = Math.abs(verticalInput) > 1e-4;

    if (charCfg.controlMode === 'strafe_locked') {
      const targetYaw = Math.atan2(camFwd.x, camFwd.z);
      let diff = targetYaw - rt.group.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      rt.group.rotation.y += diff * Math.min(1, dt * Math.max(1, charCfg.rotationSpeed));
    } else if (
      charCfg.controlMode !== 'tank' &&
      (charCfg.rotateToMovement || (mobile?.rotateToMovement ?? false)) &&
      (Math.abs(dx) > 1e-5 || Math.abs(dz) > 1e-5)
    ) {
      const targetYaw = Math.atan2(dx, dz);
      let diff = targetYaw - rt.group.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      rt.group.rotation.y += diff * Math.min(1, dt * Math.max(1, charCfg.rotationSpeed));
    }

    if (body && !body.isStatic) {
      if (wantsJump && body.grounded && !hasVerticalControl) {
        this.physics.applyImpulse(effTargetId, 0, jumpForce, 0, 0, 0);
      }
      if (hasVerticalControl && body.useGravity) {
        body.suspendGravity = true;
        body.vel[1] = 0;
        body.grounded = false;
      }
      this.physics.setBodyRotation(effTargetId, rt.group.rotation.x, rt.group.rotation.y, rt.group.rotation.z);
      if (Math.abs(dx) > 1e-5 || Math.abs(dy) > 1e-5 || Math.abs(dz) > 1e-5) {
        this.physics.moveAndCollide(effTargetId, dx, dy, dz, true);
        rt.group.position.set(body.pos[0], body.pos[1], body.pos[2]);
      }
    } else {
      rt.group.position.x += dx;
      rt.group.position.z += dz;
      const obj = charObj;
      const gravityEnabled = Boolean(
        this.project?.physics.enabled &&
        obj?.physics?.enabled &&
        obj?.physics?.gravity &&
        !obj?.physics?.isStatic,
      );
      if (hasVerticalControl) {
        rt.group.position.y += dy;
        ps.velY = 0;
        ps.grounded = false;
      } else if (gravityEnabled && obj) {
        const bounds = this.measureBodyBounds(rt, obj);
        const curBottom = rt.group.position.y - bounds.bottomOffset;
        const supportY = this.sampleSupportY(rt.group.position.x, curBottom, rt.group.position.z, effTargetId, 0.15);
        if (wantsJump && ps.grounded) {
          ps.velY = jumpForce;
          ps.grounded = false;
        }
        ps.velY -= (this.project?.physics.gravity ?? 9.81) * Math.max(0, charCfg.gravityScale) * dt;
        rt.group.position.y += ps.velY * dt;
        const nextBottom = rt.group.position.y - bounds.bottomOffset;
        if (supportY !== null && nextBottom <= supportY + 0.005) {
          rt.group.position.y = supportY + bounds.bottomOffset;
          ps.velY = 0;
          ps.grounded = true;
        } else {
          ps.grounded = false;
        }
      } else {
        ps.velY = 0;
        ps.grounded = false;
      }
    }

    // Automatic Character State Animation Playback (Idle / Walk / Run / Jump)
    if (charCfg.autoAnimate && this.project?.actions.length) {
      const horizSpeed = Math.hypot(ps.velX, ps.velZ);
      const walkThreshold = Math.min(0.25, Math.max(0.03, moveSpeed * 0.15));
      const groundedAfter = body ? body.grounded : ps.grounded;
      let chosenId: string | null | undefined = charCfg.idleActionId;
      if (!groundedAfter && charCfg.jumpActionId) {
        chosenId = charCfg.jumpActionId;
      } else if (horizSpeed > walkThreshold) {
        if (isSprinting && charCfg.runActionId) chosenId = charCfg.runActionId;
        else chosenId = charCfg.walkActionId ?? charCfg.runActionId ?? charCfg.idleActionId;
      }
      if (chosenId) {
        const act = this.project.actions.find((a) => a.id === chosenId);
        if (act) {
          if (ps.lastAnimId !== act.id) {
            ps.lastAnimId = act.id;
            ps.animTimeSec = 0;
          } else {
            ps.animTimeSec = (ps.animTimeSec ?? 0) + dt;
          }
          const fps = Math.max(1, this.project.render.fps || 30);
          const start = act.frameStart ?? 0;
          const end = Math.max(start + 1, act.frameEnd ?? 120);
          const span = Math.max(1, end - start);
          const speedRate = horizSpeed > walkThreshold && isSprinting && !charCfg.runActionId ? charCfg.sprintMultiplier : 1;
          const animFrame = act.loop
            ? start + (((ps.animTimeSec ?? 0) * fps * speedRate) % span)
            : Math.min(end, start + (ps.animTimeSec ?? 0) * fps * speedRate);
          this.applyAnimation(act, animFrame);
        }
      }
    }

    this.reflectionDirty = true;
  }

  resetPlayState() {
    for (const id of [...this.spawnedRuntimeIds]) {
      const rt = this.runtimes.get(id);
      if (rt) {
        this.disposeRuntime(rt);
        this.runtimes.delete(id);
      }
    }
    this.spawnedRuntimeIds.clear();
    this.playerMoveSpeed = 4.4;
    this.playerJumpForce = 5.8;
    this.playState.clear();
    this.boneOverrides.clear();
    this.bonePosOverrides.clear();
    this.boneScaleOverrides.clear();
    this.runtimeRigOverrides.clear();
    this.activeAnimatorStates.clear();
    this.animatorSystem.resetAll();
    this.animatedTransformIds.clear();
    this.scriptOwnedIds.clear();
    this.scriptOwnedVisible.clear();
    this.scriptOwnedMaterials.clear();
    this.scriptOwnedLights.clear();
    this.scriptOwnedCameras.clear();
    this.scriptOwnedBones = false;
    this.scriptOwnedExpr.clear();
    if (this.project) this.rebuildPhysics(this.project);
    this.resetSims();
    this.applyBaseState();
    this.updateSkeleton();
  }

  setPlayHelpersHidden(hidden: boolean, showGrid: boolean) {
    this.playHelpersHidden = hidden;
    if (hidden) {
      this.helperGroup.visible = false;
      this.grid.visible = false;
      this.gridMaterial.uniforms.uGridAlpha.value = 0;
      const showDebugBones = Boolean(this.project?.debugConfig?.showPlaySkeleton ?? useSettings.getState().debug.showPlaySkeleton);
      for (const rt of this.runtimes.values()) {
        if (rt.lightHelper) rt.lightHelper.visible = false;
        if (rt.cameraIcon) rt.cameraIcon.visible = false;
        if (rt.lightIcon) rt.lightIcon.visible = false;
        if (rt.lightPickSphere) rt.lightPickSphere.visible = false;
        if (rt.lightGizmo) rt.lightGizmo.visible = false;
        if (rt.colliderHelpers) rt.colliderHelpers.visible = this.isColliderGizmoVisible(rt);
        if (rt.armature) {
          rt.armature.lines.visible = showDebugBones;
          rt.armature.joints.visible = showDebugBones;
          rt.armature.selectedLine.visible = false;
        }
        for (const child of rt.group.children) {
          if (child.userData?.helper && child !== rt.outlineMesh && child !== rt.colliderHelpers) {
            child.visible = false;
          }
        }
      }
    } else {
      this.helperGroup.visible = true;
      const gridOn = showGrid && (this.project?.environment.gridVisible ?? true);
      this.gridMaterial.uniforms.uGridAlpha.value = gridOn ? 1 : 0;
      this.grid.visible = gridOn;
      for (const rt of this.runtimes.values()) {
        const objVis = this.isVisibleInHierarchy(rt.group);
        if (rt.lightIcon) rt.lightIcon.visible = objVis;
        if (rt.lightPickSphere) rt.lightPickSphere.visible = objVis;
        if (rt.lightGizmo) rt.lightGizmo.visible = objVis;
        if (rt.colliderHelpers) rt.colliderHelpers.visible = this.isColliderGizmoVisible(rt);
        if (rt.armature) {
          rt.armature.lines.visible = true;
          rt.armature.joints.visible = true;
        }
        for (const child of rt.group.children) {
          if (
            child.userData?.helper &&
            child !== rt.outlineMesh &&
            child !== rt.colliderHelpers &&
            child !== rt.lightIcon &&
            child !== rt.lightPickSphere &&
            child !== rt.lightGizmo &&
            child !== rt.cameraIcon
          ) {
            child.visible = objVis;
          }
        }
      }
    }
    this.syncEditorSkyAndLighting();
    this.syncSelectionOutlines();
  }

  updateHelpers() {
    const show = this.helperGroup.visible;
    for (const rt of this.runtimes.values()) {
      const vis = show && this.isVisibleInHierarchy(rt.group);
      if (rt.lightHelper) {
        rt.lightHelper.visible = vis;
        (rt.lightHelper as any).update?.();
      }
      if (rt.lightIcon) rt.lightIcon.visible = vis;
      if (rt.lightPickSphere) rt.lightPickSphere.visible = vis;
      if (rt.lightGizmo) rt.lightGizmo.visible = vis;
      if (rt.colliderHelpers) rt.colliderHelpers.visible = this.isColliderGizmoVisible(rt);
    }
  }

  setGridVisible(v: boolean) {
    this.gridEnabled = v;
    const gridOn = v && (this.project?.environment.gridVisible ?? true);
    this.gridMaterial.uniforms.uGridAlpha.value = gridOn ? 1 : 0;
    this.grid.visible = !this.playHelpersHidden && gridOn;
  }

  updateGrid(camera: THREE.Camera, center: THREE.Vector3) {
    camera.updateMatrixWorld();
    const cameraPos = camera.getWorldPosition(new THREE.Vector3());
    const viewProj = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const invViewProj = new THREE.Matrix4().multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
    (this.gridMaterial.uniforms.uCameraPos.value as THREE.Vector3).copy(cameraPos);
    (this.gridMaterial.uniforms.uViewProj.value as THREE.Matrix4).copy(viewProj);
    (this.gridMaterial.uniforms.uInvViewProj.value as THREE.Matrix4).copy(invViewProj);
    const fade = Math.max(320, Math.min(24000, cameraPos.distanceTo(center) * 2.4));
    this.gridMaterial.uniforms.uFade.value = fade;
  }

  prepareOutput() {
    this.renderingOutput = true;
    this.helperGroup.visible = false;
    this.grid.visible = false;
    this.syncEditorSkyAndLighting();
    for (const rt of this.runtimes.values()) {
      if (rt.lightHelper) rt.lightHelper.visible = false;
      if (rt.cameraIcon) rt.cameraIcon.visible = false;
      if (rt.lightIcon) rt.lightIcon.visible = false;
      if (rt.lightPickSphere) rt.lightPickSphere.visible = false;
      if (rt.lightGizmo) rt.lightGizmo.visible = false;
      if (rt.colliderHelpers) rt.colliderHelpers.visible = false;
      if (rt.armature) {
        rt.armature.lines.visible = false;
        rt.armature.joints.visible = false;
        rt.armature.selectedLine.visible = false;
      }
    }
  }

  restoreOutput() {
    this.renderingOutput = false;
    this.helperGroup.visible = true;
    this.grid.visible = this.gridEnabled && (this.project?.environment.gridVisible ?? true);
    this.setHelpersVisible(true);
    this.syncEditorSkyAndLighting();
    for (const rt of this.runtimes.values()) {
      if (rt.armature) {
        rt.armature.lines.visible = true;
        rt.armature.joints.visible = true;
      }
    }
  }

  disposeRuntime(rt: Runtime) {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposeGeo = (g: THREE.BufferGeometry | undefined | null) => {
      if (g && !disposedGeos.has(g)) {
        disposedGeos.add(g);
        g.dispose();
      }
    };
    disposeGeo(rt.mesh?.geometry);
    disposeGeo(rt.lod0Geo);
    disposeGeo(rt.lod1Geo);
    disposeGeo(rt.lod2Geo);
    if (rt.terrainMesh && rt.terrainMesh !== rt.mesh) {
      disposeGeo(rt.terrainMesh.geometry);
    }
    (rt.terrainMesh?.material as THREE.Material | undefined)?.dispose?.();
    if (rt.kind === 'terrain') assetManager.release('geometry', `terrain:${rt.id}`, true);
    rt.stylizedMat?.dispose();
    rt.customShaderMat?.dispose();
    rt.outlineMat?.dispose();
    this.clearSelectionOutlines(rt);
    disposeGeo(rt.clothMesh?.geometry);
    (rt.clothMesh?.material as THREE.Material | undefined)?.dispose?.();
    disposeGeo(rt.hairLines?.geometry);
    (rt.hairLines?.material as THREE.Material | undefined)?.dispose?.();
    disposeGeo(rt.particlePoints?.geometry);
    (rt.particlePoints?.material as THREE.Material | undefined)?.dispose?.();
    rt.vfx?.dispose();
    disposeGeo(rt.vfxPickSphere?.geometry);
    (rt.vfxPickSphere?.material as THREE.Material | undefined)?.dispose?.();
    rt.armature?.dispose();
    if (rt.light && 'target' in rt.light) (rt.light as THREE.DirectionalLight | THREE.SpotLight).target?.removeFromParent();
    (rt.light as any)?.shadow?.map?.dispose?.();
    rt.lightHelper?.removeFromParent();
    rt.group.removeFromParent();
    rt.group.traverse((o) => {
      const geo = (o as THREE.Mesh).geometry;
      disposeGeo(geo);
      if (o.userData?.helper && o !== rt.outlineMesh && o.name !== 'selectionOutline') {
        const mat = (o as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m?.dispose?.());
        else mat?.dispose?.();
      }
    });
  }

  getMeshRuntimes(): Runtime[] {
    return [...this.runtimes.values()].filter((r) => r.mesh || r.clothMesh || r.hairLines || r.particlePoints);
  }

  getPickables(): THREE.Object3D[] {
    const list: THREE.Object3D[] = [];
    for (const rt of this.runtimes.values()) {
      if (!this.isVisibleInHierarchy(rt.group)) continue;
      if (rt.mesh && rt.mesh.visible) list.push(rt.mesh);
      if (rt.cameraIcon && rt.cameraIcon.visible) list.push(rt.cameraIcon);
      if (rt.lightPickSphere && rt.lightPickSphere.visible && this.helperGroup.visible) list.push(rt.lightPickSphere);
      if (rt.lightIcon && rt.lightIcon.visible && this.helperGroup.visible) list.push(rt.lightIcon);
      if (rt.clothMesh && rt.clothMesh.visible) list.push(rt.clothMesh);
      if (rt.particlePoints && rt.particlePoints.visible) list.push(rt.particlePoints);
      if (rt.vfxPickSphere && rt.vfxPickSphere.visible) list.push(rt.vfxPickSphere);
      if (rt.hairLines && rt.hairLines.visible) list.push(rt.hairLines);
    }
    return list;
  }

  edgesFor(objId: string): Array<[number, number]> {
    const rt = this.runtimes.get(objId);
    if (!rt?.baseMeshData) return [];
    return [...edgesOf(rt.baseMeshData).values()];
  }

  triFaceMap(objId: string): number[] | undefined {
    return this.runtimes.get(objId)?.triToFace;
  }

  dispose() {
    for (const rt of this.runtimes.values()) this.disposeRuntime(rt);
    this.runtimes.clear();
    for (const crt of this.crowdRuntimes.values()) { this.scene.remove(crt.group); crt.dispose(); }
    this.crowdRuntimes.clear();
    for (const m of this.materials.values()) { m.mat.dispose(); m.textures.forEach((t) => t.dispose()); }
    this.materials.clear();
    for (const t of this.imageCache.values()) t.dispose();
    this.imageCache.clear();
    this.clearSkyboxModel();
    this.clearSkyboxTextures();
    this.cubeTarget?.dispose();
    if (this.realtimeEnvTarget) {
      this.realtimeEnvTarget.dispose();
      this.realtimeEnvTarget = null;
      this.realtimeEnvTex = null;
    } else {
      this.realtimeEnvTex?.dispose();
    }
    this.pmremGen?.dispose();
    for (const m of this.colliderLineMats.values()) m.dispose();
    this.colliderLineMats.clear();
    for (const m of this.colliderFillMats.values()) m.dispose();
    this.colliderFillMats.clear();
    this.defaultMaterial.dispose();
    this.clayMaterial.dispose();
    this.wireMaterial.dispose();
    this.selectionOutlineMat.dispose();
    this.backgroundTex?.dispose();
    this.editorSkyDome.geometry.dispose();
    (this.editorSkyDome.material as THREE.Material).dispose();
    this.editorSkyEnvTex?.dispose();
    this.editorSkyEnvTex = null;
    this.editorShadowCatcher.geometry.dispose();
    (this.editorShadowCatcher.material as THREE.Material).dispose();
    this.grid.geometry.dispose();
    this.gridMaterial.dispose();
    this.weatherUnsub?.();
    this.weatherUnsub = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('prism:weather-trigger', this.onWeatherTrigger);
      window.removeEventListener('prism:weather-randomize', this.onWeatherRandomize);
      window.removeEventListener('prism:weather-lightning', this.onWeatherLightning);
    }
    this.weather.dispose();
  }
}
