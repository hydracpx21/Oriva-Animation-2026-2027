import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type {
  ActionData, ArmatureData, CameraData, ExpressionWeights, LightData, MaterialData, MeshData,
  Project, SceneObject, Transform, Vec3,
} from '../../types';
import { evaluateModifiers } from '../modifiers/modifiers';
import { bounds, edgesOf, toBufferGeometry, triangulate } from '../geometry/meshData';
import { compileMaterial } from '../materials/nodegraph';
import { ArmatureRuntime, buildSkin, deformSkin, type SkinRT } from './armatureRuntime';
import {
  ClothSim, HairSim, ParticleSystem, PhysicsSim, bodyRadius, particleMaterial,
  type BodyState,
} from '../sim/sims';
import { CrowdGroupRuntime } from '../sim/crowd';
import { evaluateTrack } from '../anim/anim';
import { sampleLipSyncAtFrame } from '../audio/lipSync';
import { aspectValue, resolveCamera } from '../camera/cinematic';
import { loadSkyboxAsset } from '../io/modelIO';
import {
  normalizeMaterialStyle,
  normalizeObjectMotionStyle,
  normalizeProjectStyle,
} from '../style/animationStyle';
import {
  createOutlineMaterial,
  createStylizedMaterial,
  syncStylizedMaterial,
} from '../style/stylizedShader';

export interface Runtime {
  id: string;
  kind: SceneObject['kind'];
  group: THREE.Group;
  mesh?: THREE.Mesh;
  outlineMesh?: THREE.Mesh;
  outlineMat?: THREE.ShaderMaterial;
  stylizedMat?: THREE.ShaderMaterial;
  stylizedMapId?: string | null;
  stylizedMatId?: string | null;
  stylizedVertexColors?: boolean;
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
  baseLightColor?: THREE.Color;
  baseLightIntensity?: number;
  camera?: THREE.Camera;
  cameraIcon?: THREE.Mesh;
  armature?: ArmatureRuntime;
  armatureSig?: string;
  particles?: ParticleSystem;
  particlePoints?: THREE.Points;
  cloth?: ClothSim;
  clothMesh?: THREE.Mesh;
  hair?: HairSim;
  hairLines?: THREE.LineSegments;
  sigs: Record<string, string>;
  exprOverride?: Partial<ExpressionWeights>;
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
  lines.geometry.dispose();
  lines.geometry = new THREE.BufferGeometry().setFromPoints(cameraFrustumPoints(data));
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
  let h = n * 31 + m.faces.length;
  for (const i of [0, Math.floor(n / 3), n - 3]) h = (h * 131 + Math.round(m.positions[i] * 1000)) | 0;
  return h;
}

export class SceneRuntime {
  scene: THREE.Scene;
  project: Project | null = null;
  runtimes = new Map<string, Runtime>();
  private materials = new Map<string, { key: string; mat: THREE.MeshStandardMaterial; textures: THREE.Texture[] }>();
  private imageCache = new Map<string, THREE.Texture>();
  defaultMaterial = DEFAULT_MESH_MAT();
  clayMaterial = new THREE.MeshStandardMaterial({ color: '#c8ccd4', roughness: 0.62, metalness: 0.02 });
  wireMaterial = new THREE.MeshBasicMaterial({ color: '#23262c', wireframe: true });
  private helperGroup = new THREE.Group();
  private grid: THREE.Mesh;
  private gridMaterial: THREE.ShaderMaterial;
  private gridEnabled = true;
  private ground: THREE.Mesh;
  private axes: THREE.AxesHelper;
  private ambient: THREE.AmbientLight;
  private hemi: THREE.HemisphereLight;
  private keyLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;
  private backgroundSig = '';
  private backgroundTex: THREE.Texture | null = null;
  private rendererRef: THREE.WebGLRenderer | null = null;
  private defaultEnvTex: THREE.Texture | null = null;
  private skyboxGroup = new THREE.Group();
  private skyboxSig = '';
  private skyboxTex: THREE.Texture | null = null;
  private skyboxEnvTex: THREE.Texture | null = null;
  private skyboxSeq = 0;
  private physics = new PhysicsSim();
  private physicsIds = new Set<string>();
  private animatedTransformIds = new Set<string>();
  private crowdRuntimes = new Map<string, CrowdGroupRuntime>();
  private collectionVisible = new Map<string, boolean>();
  shading: 'solid' | 'material' | 'wireframe' | 'rendered' = 'material';
  editMode = false;
  boneOverrides = new Map<string, Map<string, Vec3>>();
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
  }>();
  private playForward = new THREE.Vector3();
  private playRight = new THREE.Vector3();
  private playMove = new THREE.Vector3();
  private supportRay = new THREE.Raycaster();
  private downDir = new THREE.Vector3(0, -1, 0);
  private rayOrigin = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.skyboxGroup.name = 'official-skybox';
    this.skyboxGroup.visible = false;
    this.skyboxGroup.renderOrder = -1000;
    scene.add(this.skyboxGroup);
    this.helperGroup.name = 'helpers';
    scene.add(this.helperGroup);

    this.gridMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uMinor: { value: new THREE.Color('#61656d') },
        uMajor: { value: new THREE.Color('#818691') },
        uAxisX: { value: new THREE.Color('#c95a63') },
        uAxisZ: { value: new THREE.Color('#5a86c9') },
        uGroundColor: { value: new THREE.Color('#484b52') },
        uGridAlpha: { value: 1 },
        uGroundAlpha: { value: 0.36 },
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
        uniform vec3 uAxisZ;
        uniform vec3 uGroundColor;
        uniform float uGridAlpha;
        uniform float uGroundAlpha;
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
          if (length(ray) < 1e-8 || abs(ray.y) < 1e-8) discard;
          float t = -nearP.y / ray.y;
          if (t < 0.0 || t > 1e7) discard;
          vec3 hit = nearP + ray * t;
          vec2 p = hit.xz;

          float minor = lineMask(p, 1.0);
          float major = lineMask(p, 10.0);
          float xAxis = 1.0 - min(abs(p.y) / max(fwidth(p.y), 1e-5), 1.0);
          float zAxis = 1.0 - min(abs(p.x) / max(fwidth(p.x), 1e-5), 1.0);
          float dist = distance(hit, uCameraPos);
          float fade = 1.0 - smoothstep(uFade * 0.45, uFade, dist);
          float gridA = max(minor * 0.48, major * 0.9) * uGridAlpha * fade;
          vec3 gridColor = mix(uMinor, uMajor, major);
          gridColor = mix(gridColor, uAxisX, xAxis);
          gridColor = mix(gridColor, uAxisZ, zAxis);
          gridA = max(gridA, max(xAxis, zAxis) * 0.95 * uGridAlpha * fade);

          float groundA = uGroundAlpha * (1.0 - smoothstep(uFade * 0.7, uFade * 1.35, dist));
          float alpha = max(gridA, groundA);
          if (alpha < 0.006) discard;
          vec3 color = mix(uGroundColor, gridColor, gridA / max(alpha, 1e-4));

          vec4 clip = uViewProj * vec4(hit, 1.0);
          if (clip.w <= 0.0) discard;
          gl_FragDepth = clamp(clip.z / clip.w * 0.5 + 0.5, 0.0, 1.0);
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

    this.ground = new THREE.Mesh(
      new THREE.PlaneGeometry(400, 400),
      new THREE.ShadowMaterial({
        color: '#1b1d22',
        opacity: 0.22,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
    );
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -0.002;
    this.ground.receiveShadow = true;
    this.ground.renderOrder = 2;
    this.ground.userData.helper = true;
    this.scene.add(this.ground);

    this.axes = new THREE.AxesHelper(1.6);
    this.axes.userData.helper = true;
    this.helperGroup.add(this.axes);

    this.ambient = new THREE.AmbientLight('#f0f2f5', 0.78);
    this.hemi = new THREE.HemisphereLight('#f5f6f8', '#595d63', 0.75);
    this.keyLight = new THREE.DirectionalLight('#fffdf9', 1.55);
    this.keyLight.position.set(5, 9, 6);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.normalBias = 0.035;
    this.keyLight.shadow.bias = -0.0006;
    this.keyLight.shadow.radius = 4;
    this.keyLight.shadow.camera.left = -12;
    this.keyLight.shadow.camera.right = 12;
    this.keyLight.shadow.camera.top = 12;
    this.keyLight.shadow.camera.bottom = -12;
    this.keyLight.shadow.camera.far = 40;
    this.fillLight = new THREE.DirectionalLight('#dfe4ec', 0.55);
    this.fillLight.position.set(-6, 4, -5);
    scene.add(this.ambient, this.hemi, this.keyLight, this.fillLight);
    this.keyLight.target.position.set(0, 0.8, 0);
    scene.add(this.keyLight.target);
  }

  private isVisibleInHierarchy(obj: THREE.Object3D): boolean {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (!cur.visible) return false;
      cur = cur.parent;
    }
    return true;
  }

  setHelpersVisible(visible: boolean) {
    this.helperGroup.visible = visible;
    this.grid.visible = visible && ((this.gridEnabled && (this.project?.environment.gridVisible ?? true)) || (this.project?.environment.groundVisible ?? true));
    this.ground.visible = visible && (this.project?.environment.groundVisible ?? true);
    for (const rt of this.runtimes.values()) {
      const objVis = this.isVisibleInHierarchy(rt.group);
      if (rt.lightHelper) rt.lightHelper.visible = visible && objVis;
      if (rt.cameraIcon) rt.cameraIcon.visible = visible && objVis;
      if (rt.lightIcon) rt.lightIcon.visible = visible && objVis;
    }
  }

  setEditorMode(mode: string) {
    const next = mode === 'edit' || mode === 'sculpt';
    if (next !== this.editMode) {
      this.editMode = next;
      if (this.project) {
        for (const rt of this.runtimes.values()) {
          const obj = this.project.objects.find((o) => o.id === rt.id);
          if (obj && obj.kind === 'mesh') this.rebuildMesh(rt, obj, this.project);
        }
      }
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
        rt.mesh.material = useStylized ? rt.stylizedMat! : (rt.material ?? this.defaultMaterial);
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
    this.applyEnvironment(project);
    this.rebuildMaterials(project);
    this.collectionVisible = new Map(project.collections.map((c) => [c.id, c.visible]));
    const ordered = [...project.objects].sort((a, b) => {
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
      if (!alive.has(id)) { this.disposeRuntime(rt); this.runtimes.delete(id); }
    }
    for (const obj of project.objects) {
      const rt = this.runtimes.get(obj.id);
      if (!rt) continue;
      const parent = obj.parentId ? this.runtimes.get(obj.parentId)?.group ?? this.scene : this.scene;
      if (rt.group.parent !== parent) parent.add(rt.group);
    }
    this.rebuildCrowds(project);
    this.applyBaseState();
    this.rebuildPhysics(project);
    this.setShading(this.shading);
  }

  private rebuildCrowds(project: Project) {
    const groups = project.crowdGroups ?? [];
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
  }

  syncSkyboxCamera(cameraPos: THREE.Vector3) {
    if (this.skyboxGroup.visible) {
      this.skyboxGroup.position.copy(cameraPos);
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
    if (this.defaultEnvTex) {
      this.scene.environment = this.defaultEnvTex;
      this.scene.environmentIntensity = 0.5;
    }
    this.scene.backgroundBlurriness = 0;
    this.scene.backgroundIntensity = 1;
    this.scene.backgroundRotation.set(0, 0, 0);
  }

  private applyEnvironment(project: Project) {
    const env = project.environment;
    const isSkybox = env.background === 'skybox' && Boolean(env.skybox?.dataUrl);
    if (isSkybox && env.skybox) {
      const sb = env.skybox;
      const assetSig = `${sb.kind}:${sb.format}:${sb.name}:${sb.dataUrl.length}:${sb.dataUrl.slice(-48)}`;
      const rotRad = THREE.MathUtils.degToRad(sb.rotation || 0);
      if (assetSig !== this.skyboxSig) {
        this.skyboxSig = assetSig;
        this.backgroundSig = '';
        const seq = ++this.skyboxSeq;
        this.clearSkyboxModel();
        this.clearSkyboxTextures();
        void loadSkyboxAsset(sb).then(({ texture, model }) => {
          if (seq !== this.skyboxSeq) {
            texture?.dispose();
            return;
          }
          if (texture) {
            this.skyboxTex = texture;
            this.scene.background = texture;
            this.scene.backgroundIntensity = sb.intensity ?? 1;
            this.scene.backgroundBlurriness = sb.blur ?? 0;
            this.scene.backgroundRotation.set(0, THREE.MathUtils.degToRad(sb.rotation || 0), 0);
            if (this.rendererRef) {
              const pmrem = new THREE.PMREMGenerator(this.rendererRef);
              this.skyboxEnvTex = pmrem.fromEquirectangular(texture).texture;
              this.scene.environment = this.skyboxEnvTex;
              this.scene.environmentIntensity = Math.min(2, (sb.intensity ?? 1) * 0.75);
              pmrem.dispose();
            }
          } else if (model) {
            const box = new THREE.Box3().setFromObject(model);
            const center = new THREE.Vector3();
            const size = new THREE.Vector3();
            box.getCenter(center);
            box.getSize(size);
            const maxDim = Math.max(size.x, size.y, size.z, 0.001);
            const baseScale = 450 / maxDim;
            model.position.sub(center);
            model.traverse((n) => {
              const m = n as THREE.Mesh;
              if (m.isMesh) {
                m.castShadow = false;
                m.receiveShadow = false;
                m.frustumCulled = false;
                m.renderOrder = -1000;
                const srcMat = Array.isArray(m.material) ? m.material[0] : m.material;
                const std = srcMat as THREE.MeshStandardMaterial | undefined;
                const basic = new THREE.MeshBasicMaterial({
                  color: std?.color ? std.color.clone().multiplyScalar(sb.intensity ?? 1) : new THREE.Color('#ffffff').multiplyScalar(sb.intensity ?? 1),
                  map: std?.map ?? null,
                  side: THREE.DoubleSide,
                  depthWrite: false,
                  fog: false,
                  transparent: Boolean(std?.transparent),
                  opacity: std?.opacity ?? 1,
                });
                if (basic.map) basic.map.colorSpace = THREE.SRGBColorSpace;
                m.material = basic;
              }
            });
            const holder = new THREE.Group();
            holder.add(model);
            holder.scale.setScalar(baseScale * Math.max(0.1, sb.scale || 1));
            holder.userData.baseScale = baseScale;
            this.skyboxGroup.add(holder);
            this.skyboxGroup.rotation.set(0, THREE.MathUtils.degToRad(sb.rotation || 0), 0);
            this.skyboxGroup.visible = true;
            this.scene.background = new THREE.Color('#4a4e54');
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
          this.scene.environmentIntensity = Math.min(2, (sb.intensity ?? 1) * 0.75);
        }
        if (this.skyboxGroup.visible) {
          this.skyboxGroup.rotation.set(0, rotRad, 0);
          const holder = this.skyboxGroup.children[0];
          if (holder) {
            const baseScale = Number(holder.userData.baseScale || 1);
            holder.scale.setScalar(baseScale * Math.max(0.1, sb.scale || 1));
          }
          this.skyboxGroup.traverse((n) => {
            const m = n as THREE.Mesh;
            if (m.isMesh && m.material instanceof THREE.MeshBasicMaterial) {
              const s = Math.max(0.05, sb.intensity ?? 1);
              m.material.color.setScalar(s);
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
          this.scene.background = new THREE.Color(env.colorB);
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
          this.scene.background = tex;
        }
      }
    }
    this.scene.fog = env.fogEnabled ? new THREE.Fog(env.fogColor, env.fogNear, env.fogFar) : null;
    this.ambient.color.set(env.ambientColor);
    this.ambient.intensity = env.ambientIntensity;
    this.hemi.intensity = Math.max(0.55, env.ambientIntensity * 0.92);
    this.hemi.color.set(env.ambientColor);
    this.hemi.groundColor.set('#595d63');
    const gridOn = this.gridEnabled && env.gridVisible;
    this.gridMaterial.uniforms.uGridAlpha.value = gridOn ? 1 : 0;
    this.gridMaterial.uniforms.uGroundAlpha.value = env.groundVisible ? 0.36 : 0;
    (this.gridMaterial.uniforms.uGroundColor.value as THREE.Color).set(env.groundColor);
    this.grid.visible = gridOn || env.groundVisible;
    this.ground.visible = env.groundVisible;
  }

  private rebuildMaterials(project: Project) {
    const alive = new Set(project.materials.map((m) => m.id));
    for (const [id, entry] of [...this.materials]) {
      if (!alive.has(id)) {
        entry.mat.dispose();
        entry.textures.forEach((t) => t.dispose());
        this.materials.delete(id);
      }
    }
    for (const mat of project.materials) {
      const key = JSON.stringify(mat);
      const hit = this.materials.get(mat.id);
      if (hit && hit.key === key) continue;
      if (hit) { hit.mat.dispose(); hit.textures.forEach((t) => t.dispose()); }
      const compiled = compileMaterial(mat, project.textures, this.imageCache);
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
      outlineMesh.userData.helper = true;
      outlineMesh.castShadow = false;
      outlineMesh.receiveShadow = false;
      outlineMesh.visible = false;
      mesh.add(outlineMesh);
      group.add(mesh);
      rt.mesh = mesh;
      rt.outlineMesh = outlineMesh;
      rt.outlineMat = outlineMat;
    } else if (obj.kind === 'light') {
      rt.lightIcon = new THREE.Mesh(
        new THREE.SphereGeometry(0.055, 12, 8),
        new THREE.MeshBasicMaterial({ color: obj.light?.color ?? '#ffffff' }),
      );
      rt.lightIcon.userData.helper = true;
      group.add(rt.lightIcon);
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
      if (!obj.helperHidden) {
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
      this.syncMeshStylizedMaterial(rt, obj, matData, mat);
      const eff = this.effectiveShaderModel(matData);
      rt.mesh.material = this.shading === 'solid'
        ? this.clayMaterial
        : this.shading === 'wireframe'
          ? this.wireMaterial
          : eff !== 'pbr' && rt.stylizedMat
            ? rt.stylizedMat
            : mat;
      if (obj.skin) {
        const armObj = project.objects.find((o) => o.id === obj.skin!.armatureId);
        const armRt = obj.skin ? this.runtimes.get(obj.skin.armatureId) : undefined;
        if (armObj?.armature && armRt?.armature) {
          const source = rt.meshData!;
          if (!rt.skin || rt.skin.source.positions.length !== source.positions.length) {
            rt.skin = buildSkin(source, armObj.armature, obj.skin.influences);
          } else {
            rt.skin.source = source;
          }
        }
      } else {
        rt.skin = undefined;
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
          rt.particlePoints.geometry.dispose();
          rt.particlePoints.geometry = rt.particles.buildGeometry();
        }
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
    const base: MeshData = {
      positions: [...obj.mesh.positions],
      faces: obj.mesh.faces.map((f) => [...f]),
      uvs: obj.mesh.uvs ? [...obj.mesh.uvs] : undefined,
      normals: obj.mesh.normals ? [...obj.mesh.normals] : undefined,
      colors: obj.mesh.colors ? [...obj.mesh.colors] : undefined,
    };
    const evaluated = this.editMode ? base : evaluateModifiers(base, obj.modifiers ?? []);
    const modifiersActive = !this.editMode && (obj.modifiers ?? []).some((m) => m.enabled);
    const geo = toBufferGeometry(evaluated, false, !modifiersActive);
    addSphericalUVs(geo, evaluated);
    rt.mesh.geometry.dispose();
    rt.mesh.geometry = geo;
    if (rt.outlineMesh) rt.outlineMesh.geometry = geo;
    rt.meshData = evaluated;
    rt.baseMeshData = base;
    rt.triToFace = [];
    evaluated.faces.forEach((f, fi) => {
      for (let i = 1; i < f.length - 1; i++) rt.triToFace!.push(fi);
    });
    rt.skin = undefined;
    if (obj.skin) {
      const armObj = project.objects.find((o) => o.id === obj.skin!.armatureId);
      if (armObj?.armature) rt.skin = buildSkin(evaluated, armObj.armature, obj.skin.influences);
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
      let dirLight: THREE.DirectionalLight | null = null;
      for (const rt of this.runtimes.values()) {
        if (rt.light instanceof THREE.DirectionalLight && rt.group.visible) {
          dirLight = rt.light;
          break;
        }
      }
      const light = dirLight ?? this.keyLight;
      light.getWorldPosition(this.styleLightDir);
      light.target.getWorldPosition(this.styleLightTmp);
      this.styleLightDir.sub(this.styleLightTmp).normalize();
      if (this.styleLightDir.lengthSq() < 0.001) this.styleLightDir.set(0.5, 0.8, 0.55).normalize();
      this.styleLightColor.copy(light.color);
      lightIntensity = light.intensity;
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
        if (eff !== 'pbr') {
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
            rt.mesh.material = rt.stylizedMat;
          }
        } else if (rt.material) {
          rt.mesh.material = rt.material;
        }
      }

      if (rt.outlineMesh && rt.outlineMat) {
        const useMatOutline = matStyle.outlineEnabled;
        const useProjOutline = projStyle.outlineEnabled;
        const showOutline =
          (this.shading === 'material' || this.shading === 'rendered') &&
          (useMatOutline || useProjOutline);
        rt.outlineMesh.visible = showOutline;
        if (showOutline) {
          const u = rt.outlineMat.uniforms;
          u.uColor.value.set(useMatOutline ? matStyle.outlineColor : projStyle.outlineColor);
          u.uWidth.value = useMatOutline ? matStyle.outlineWidth : projStyle.outlineWidth;
          u.uOpacity.value = useMatOutline ? matStyle.outlineOpacity : projStyle.outlineOpacity;
          u.uJitter.value = useMatOutline ? matStyle.outlineJitter : projStyle.outlineJitter;
          u.uBoilSeed.value = boilSeed;
          u.uSmearAmount.value = ms.smearAmount;
          const rad = (ms.smearAngle * Math.PI) / 180;
          u.uSmearDir.value.set(Math.cos(rad), Math.sin(rad));
        }
      }
    }
  }

  private updateLight(rt: Runtime, obj: SceneObject, data: LightData) {
    const sig = JSON.stringify(data);
    if (rt.sigs.light !== sig) {
      rt.sigs.light = sig;
      if (rt.light) { rt.light.removeFromParent(); }
      if (rt.lightHelper) { rt.lightHelper.removeFromParent(); }
      if (rt.lightIcon) rt.lightIcon.removeFromParent();
      let light: THREE.Light;
      switch (data.type) {
        case 'ambient': light = new THREE.AmbientLight(data.color, data.intensity); break;
        case 'directional': {
          const d = new THREE.DirectionalLight(data.color, data.intensity);
          d.castShadow = data.castShadow;
          d.shadow.mapSize.set(2048, 2048);
          d.shadow.normalBias = 0.03;
          d.shadow.camera.left = -12; d.shadow.camera.right = 12;
          d.shadow.camera.top = 12; d.shadow.camera.bottom = -12;
          d.target.position.set(0, 0.8, 0);
          rt.group.add(d.target);
          light = d;
          break;
        }
        case 'spot': {
          const s = new THREE.SpotLight(data.color, data.intensity, data.distance, data.angle, data.penumbra, data.decay);
          s.castShadow = data.castShadow;
          s.shadow.mapSize.set(2048, 2048);
          s.shadow.normalBias = 0.03;
          s.target.position.set(0, 0, 0);
          rt.group.add(s.target);
          light = s;
          break;
        }
        case 'area': {
          const a = new THREE.RectAreaLight(data.color, data.intensity, data.width, data.height);
          a.lookAt(0, 0, -1);
          light = a;
          break;
        }
        case 'point': default: {
          const p = new THREE.PointLight(data.color, data.intensity, data.distance, data.decay);
          p.castShadow = data.castShadow;
          p.shadow.mapSize.set(1024, 1024);
          p.shadow.normalBias = 0.04;
          light = p;
        }
      }
      rt.light = light;
      rt.baseLightColor = new THREE.Color(data.color);
      rt.baseLightIntensity = data.intensity;
      rt.group.add(light);
      const icon = new THREE.Mesh(
        new THREE.SphereGeometry(0.06, 12, 8),
        new THREE.MeshBasicMaterial({ color: data.color }),
      );
      icon.userData.helper = true;
      rt.group.add(icon);
      rt.lightIcon = icon;
      let helper: THREE.Object3D | null = null;
      if (data.type === 'point') helper = new THREE.PointLightHelper(light as THREE.PointLight, 0.25, data.color);
      else if (data.type === 'directional') helper = new THREE.DirectionalLightHelper(light as THREE.DirectionalLight, 0.6, data.color);
      else if (data.type === 'spot') helper = new THREE.SpotLightHelper(light as THREE.SpotLight, data.color);
      if (helper) {
        helper.userData.helper = true;
        this.scene.add(helper);
        rt.lightHelper = helper;
      }
    } else if (rt.light) {
      rt.light.color.set(data.color);
      rt.light.intensity = data.intensity;
      rt.baseLightColor = new THREE.Color(data.color);
      rt.baseLightIntensity = data.intensity;
    }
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

  private measureBodyBounds(rt: Runtime, obj: SceneObject): { radius: number; bottomOffset: number; halfX: number; halfZ: number } {
    rt.group.updateWorldMatrix(true, true);
    const box = new THREE.Box3();
    const tmp = new THREE.Box3();
    const isHelperNode = (node: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = node;
      while (cur) {
        if (cur.userData?.helper) return true;
        if (cur.name === 'outlineMesh' || cur.name === 'cameraBody' || cur.name === 'lightIcon') return true;
        cur = cur.parent;
      }
      return false;
    };
    const expandObject = (root: THREE.Object3D) => {
      root.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        if (isHelperNode(child)) return;
        const geo = child.geometry;
        if (!geo) return;
        if (!geo.boundingBox) geo.computeBoundingBox();
        if (!geo.boundingBox || geo.boundingBox.isEmpty()) return;
        tmp.copy(geo.boundingBox).applyMatrix4(child.matrixWorld);
        box.union(tmp);
      });
    };
    expandObject(rt.group);
    if (obj.kind === 'armature' && this.project) {
      for (const other of this.project.objects) {
        if (other.skin?.armatureId === obj.id) {
          const otherRt = this.runtimes.get(other.id);
          if (otherRt?.mesh) {
            otherRt.group.updateWorldMatrix(true, true);
            expandObject(otherRt.mesh);
          }
        }
      }
    }
    const worldPos = new THREE.Vector3();
    rt.group.getWorldPosition(worldPos);
    if (box.isEmpty()) {
      const r = bodyRadius(obj);
      return { radius: r, bottomOffset: obj.kind === 'armature' ? 0 : r, halfX: r * 0.7, halfZ: r * 0.7 };
    }
    const size = new THREE.Vector3();
    box.getSize(size);
    const bottomOffset = Math.max(0, worldPos.y - box.min.y);
    const halfX = Math.max(0.05, size.x * 0.5);
    const halfZ = Math.max(0.05, size.z * 0.5);
    const radius = Math.max(0.05, Math.min(8, Math.hypot(size.x, size.y, size.z) * 0.5));
    return { radius, bottomOffset, halfX, halfZ };
  }

  private rebuildPhysics(project: Project) {
    this.physics = new PhysicsSim();
    this.physicsIds.clear();
    const eligibleKinds = new Set<SceneObject['kind']>(['mesh', 'armature', 'empty', 'group']);
    for (const obj of project.objects) {
      if (obj.parentId) continue;
      if (!eligibleKinds.has(obj.kind)) continue;
      const isFloor = obj.kind === 'mesh' && (obj.mesh?.primitive === 'plane' || obj.mesh?.primitive === 'grid');
      const isStatic = obj.physics?.isStatic ?? isFloor;
      const useGravity = isStatic ? false : (obj.physics?.gravity ?? true);
      const enabled = isStatic ? true : (obj.physics?.enabled ?? true);
      if (!enabled && !isStatic && !useGravity) continue;
      const rt = this.runtimes.get(obj.id);
      const boundsInfo = rt
        ? this.measureBodyBounds(rt, obj)
        : {
            radius: bodyRadius(obj),
            bottomOffset: obj.kind === 'armature' ? 0 : bodyRadius(obj),
            halfX: bodyRadius(obj) * 0.7,
            halfZ: bodyRadius(obj) * 0.7,
          };
      this.physics.add(obj.id, obj.transform.position, obj.transform.rotation, {
        ...boundsInfo,
        mass: isStatic ? 0 : Math.max(0.05, obj.physics?.mass ?? 1),
        useGravity,
        isStatic,
      });
      this.physicsIds.add(obj.id);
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
      rt.group.visible = obj.visible && (this.collectionVisible.get(obj.collectionId) ?? true);
      this.applyTransform(rt.group, obj.transform);
      if (rt.material && rt.baseColor) rt.material.color.copy(rt.baseColor);
      if (rt.material && obj.mesh?.materialId) {
        const matData = this.project.materials.find((m) => m.id === obj.mesh!.materialId);
        if (matData) {
          rt.material.roughness = matData.roughness;
          rt.material.metalness = matData.metallic;
        }
      }
      if (rt.light && rt.baseLightColor) {
        rt.light.color.copy(rt.baseLightColor);
        rt.light.intensity = rt.baseLightIntensity ?? rt.light.intensity;
      }
      if (rt.camera && obj.camera) {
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
    if (!skipId) {
      this.boneOverrides.clear();
      for (const rt of this.runtimes.values()) rt.exprOverride = undefined;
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
    this.boneOverrides.clear();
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
      if (path === 'position') {
        rt.group.position.set(value[0], value[1], value[2]);
        this.animatedTransformIds.add(targetId);
      } else if (path === 'rotation') {
        rt.group.rotation.set(value[0], value[1], value[2], 'XYZ');
        this.animatedTransformIds.add(targetId);
      } else if (path === 'scale') rt.group.scale.set(value[0], value[1], value[2]);
      else if (path === 'material.color' && rt.material) rt.material.color.setRGB(value[0], value[1], value[2], THREE.SRGBColorSpace);
      else if (path === 'material.roughness' && rt.material) rt.material.roughness = value[0];
      else if (path === 'material.metallic' && rt.material) rt.material.metalness = value[0];
      else if (path === 'light.intensity' && rt.light) rt.light.intensity = value[0];
      else if (path === 'light.color' && rt.light) rt.light.color.setRGB(value[0], value[1], value[2], THREE.SRGBColorSpace);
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
        const boneId = path.split('.')[1];
        if (!this.boneOverrides.has(targetId)) this.boneOverrides.set(targetId, new Map());
        this.boneOverrides.get(targetId)!.set(boneId, [value[0], value[1], value[2]]);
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
    this.updateSkeleton();
  }

  updateSkeleton() {
    if (!this.project) return;
    const relCache = new Map<string, Map<string, THREE.Matrix4>>();
    for (const obj of this.project.objects) {
      if (obj.kind !== 'armature' || !obj.armature) continue;
      const rt = this.runtimes.get(obj.id);
      if (!rt?.armature) continue;
      const overrides = this.boneOverrides.get(obj.id) ?? null;
      rt.armature.applyPose(obj.armature, overrides);
      rt.armature.updateVisuals();
      relCache.set(obj.id, rt.armature.relativeMatrices());
    }
    for (const obj of this.project.objects) {
      if (!obj.skin) continue;
      const rt = this.runtimes.get(obj.id);
      const armRt = this.runtimes.get(obj.skin.armatureId);
      if (!rt?.skin || !armRt?.armature || !rt.mesh) continue;
      const rel = relCache.get(obj.skin.armatureId);
      if (!rel) continue;
      const attr = rt.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const overrides = this.boneOverrides.get(obj.skin.armatureId);
      const armData = this.project.objects.find((o) => o.id === obj.skin!.armatureId)?.armature;
      const poseSig = JSON.stringify({ base: armData?.pose ?? {}, over: overrides ? [...overrides.entries()] : [], expr: rt.exprOverride ?? obj.expressions ?? {} });
      const changed = deformSkin(rt.skin, armRt.armature, rt.exprOverride ?? obj.expressions, rel, attr, poseSig);
      if (changed) {
        rt.mesh.geometry.computeVertexNormals();
        rt.mesh.geometry.computeBoundingSphere();
      }
    }
  }

  stepSims(dt: number, playing: boolean, advanceCrowd = true) {
    if (!this.project) return;
    for (const rt of this.runtimes.values()) {
      if (rt.particles && rt.particlePoints && playing) {
        rt.particles.step(dt);
        const geo = rt.particles.buildGeometry();
        rt.particlePoints.geometry.dispose();
        rt.particlePoints.geometry = geo;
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
    if (playing && advanceCrowd) {
      for (const crt of this.crowdRuntimes.values()) crt.step(dt);
    }
    if (playing && this.project.physics.enabled && this.physics.bodies.length) {
      // Keyframed bodies act as real moving kinematic colliders so animations are never overwritten.
      const savedStatic = new Map<string, boolean>();
      for (const body of this.physics.bodies) {
        if (!this.animatedTransformIds.has(body.id)) continue;
        const rt = this.runtimes.get(body.id);
        if (!rt) continue;
        savedStatic.set(body.id, body.isStatic);
        body.isStatic = true;
        body.pos[0] = rt.group.position.x;
        body.pos[1] = rt.group.position.y;
        body.pos[2] = rt.group.position.z;
        body.rot[0] = rt.group.rotation.x;
        body.rot[1] = rt.group.rotation.y;
        body.rot[2] = rt.group.rotation.z;
        body.vel[0] = 0;
        body.vel[1] = 0;
        body.vel[2] = 0;
      }
      this.physics.step(
        dt,
        this.project.physics.gravity,
        this.project.physics.restitution,
        this.project.physics.friction,
        (body) => this.sampleBodySurfaceY(body),
      );
      for (const body of this.physics.bodies) {
        const prev = savedStatic.get(body.id);
        if (prev !== undefined) {
          body.isStatic = prev;
          continue;
        }
        if (body.isStatic) continue;
        const rt = this.runtimes.get(body.id);
        if (!rt) continue;
        rt.group.position.set(body.pos[0], body.pos[1], body.pos[2]);
        rt.group.rotation.set(body.rot[0], body.rot[1], body.rot[2], 'XYZ');
      }
    }
  }

  resetSims() {
    for (const rt of this.runtimes.values()) {
      if (rt.particles) { rt.particles.reset(); if (rt.particlePoints) { rt.particlePoints.geometry.dispose(); rt.particlePoints.geometry = rt.particles.buildGeometry(); } }
      if (rt.cloth) { rt.cloth.reset(); if (rt.clothMesh) rt.cloth.updateGeometry(rt.clothMesh.geometry); }
      if (rt.hair) { rt.hair.reset(); if (rt.hairLines) rt.hair.updateGeometry(rt.hairLines.geometry); }
    }
    for (const crt of this.crowdRuntimes.values()) crt.reset();
    this.physics.reset();
  }

  private isRelatedHierarchy(aId: string, bId: string): boolean {
    if (aId === bId) return true;
    const objects = this.project?.objects ?? [];
    const byId = new Map(objects.map((o) => [o.id, o]));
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

  private collectSurfaceCandidates(excludeId: string): THREE.Object3D[] {
    const candidates: THREE.Object3D[] = [];
    for (const rt of this.runtimes.values()) {
      if (!rt.mesh || !rt.group.visible) continue;
      if (rt.mesh.userData?.helper) continue;
      if (this.isRelatedHierarchy(excludeId, rt.id)) continue;
      rt.group.updateWorldMatrix(true, false);
      candidates.push(rt.mesh);
    }
    return candidates;
  }

  private sampleBodySurfaceY(body: BodyState): number | null {
    const candidates = this.collectSurfaceCandidates(body.id);
    if (!candidates.length) return null;
    const hx = Math.min(0.45, body.halfX * 0.55);
    const hz = Math.min(0.45, body.halfZ * 0.55);
    const originY = body.pos[1] - body.bottomOffset + 0.65;
    const offsets: Array<[number, number]> = [
      [0, 0],
      [hx, hz],
      [-hx, hz],
      [hx, -hz],
      [-hx, -hz],
    ];
    let highest: number | null = null;
    this.supportRay.near = 0;
    this.supportRay.far = 2500;
    for (const [ox, oz] of offsets) {
      this.rayOrigin.set(body.pos[0] + ox, originY, body.pos[2] + oz);
      this.supportRay.set(this.rayOrigin, this.downDir);
      const hits = this.supportRay.intersectObjects(candidates, false);
      if (hits.length) {
        const y = hits[0].point.y;
        if (highest === null || y > highest) highest = y;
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

  applyPlayImpulse(objectId: string, dir: THREE.Vector3, strength = 6.5): boolean {
    const rt = this.runtimes.get(objectId);
    if (!rt) return false;
    const d = dir.clone();
    if (d.lengthSq() < 1e-6) d.set(0, 0, -1);
    d.normalize();
    const vx = d.x * strength;
    const vy = Math.max(2.6, d.y * strength + 2.8);
    const vz = d.z * strength;
    if (this.physics.applyImpulse(objectId, vx, vy, vz, d.z * 2.2, -d.x * 2.2)) {
      return true;
    }
    const ps = this.ensurePlayState(objectId);
    ps.velX += vx * 0.55;
    ps.velY = Math.max(ps.velY, vy * 0.65);
    ps.velZ += vz * 0.55;
    ps.grounded = false;
    ps.hasOffset = true;
    return true;
  }

  stepPlayControls(dt: number, targetId: string | null, keys: Set<string>, camera: THREE.Camera) {
    if (!this.project) return;
    const gravity = this.project.physics.gravity || 9.81;

    // Ensure non-keyframed root characters without a physics body still obey real gravity.
    for (const obj of this.project.objects) {
      if (!obj.visible || obj.parentId) continue;
      if (this.animatedTransformIds.has(obj.id)) continue;
      const isStatic = obj.physics?.isStatic ?? false;
      const gravityOn = obj.physics?.gravity ?? !isStatic;
      if (!gravityOn || isStatic) continue;
      if ((obj.kind === 'armature' || (obj.kind === 'mesh' && obj.skin)) && !this.physics.getBody(obj.id)) {
        this.ensurePlayState(obj.id);
      }
    }

    // Update target input-driven velocity.
    if (targetId && this.runtimes.has(targetId) && !this.animatedTransformIds.has(targetId)) {
      if (!this.physics.getBody(targetId)) {
        const obj = this.project.objects.find((o) => o.id === targetId);
        const isStatic = obj?.physics?.isStatic ?? false;
        if (!isStatic) this.ensurePlayState(targetId);
      }
      let fwdInput = 0;
      let sideInput = 0;
      if (keys.has('KeyW') || keys.has('ArrowUp')) fwdInput += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) fwdInput -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) sideInput += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) sideInput -= 1;

      const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 1.85 : 1;
      const moveSpeed = 3.4 * sprint;

      this.playMove.set(0, 0, 0);
      if (fwdInput !== 0 || sideInput !== 0) {
        camera.getWorldDirection(this.playForward);
        this.playForward.y = 0;
        if (this.playForward.lengthSq() < 1e-6) this.playForward.set(0, 0, -1);
        this.playForward.normalize();
        this.playRight.set(-this.playForward.z, 0, this.playForward.x).normalize();
        this.playMove.addScaledVector(this.playForward, fwdInput);
        this.playMove.addScaledVector(this.playRight, sideInput);
        if (this.playMove.lengthSq() > 1e-6) this.playMove.normalize();
      }

      const body = this.physics.getBody(targetId);
      if (body && !body.isStatic && (fwdInput !== 0 || sideInput !== 0)) {
        body.vel[0] += this.playMove.x * moveSpeed * dt * 6;
        body.vel[2] += this.playMove.z * moveSpeed * dt * 6;
        const maxV = moveSpeed * 1.35;
        const h = Math.hypot(body.vel[0], body.vel[2]);
        if (h > maxV) {
          body.vel[0] = (body.vel[0] / h) * maxV;
          body.vel[2] = (body.vel[2] / h) * maxV;
        }
        const desiredYaw = Math.atan2(this.playMove.x, this.playMove.z);
        let diff = desiredYaw - body.rot[1];
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        body.rot[1] += diff * Math.min(1, dt * 10);
      } else if (!body && (fwdInput !== 0 || sideInput !== 0)) {
        const ps = this.playState.get(targetId);
        if (ps) {
          ps.dx += this.playMove.x * moveSpeed * dt;
          ps.dz += this.playMove.z * moveSpeed * dt;
          const desiredYaw = Math.atan2(this.playMove.x, this.playMove.z);
          let diff = desiredYaw - ps.rotY;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          ps.rotY += diff * Math.min(1, dt * 10);
          ps.hasOffset = true;
        }
      }
    }

    // Integrate fallback offsets for objects not registered in PhysicsSim (no fake animation injected).
    for (const [id, ps] of this.playState.entries()) {
      const rt = this.runtimes.get(id);
      if (!rt) continue;
      if (this.physics.getBody(id) || this.animatedTransformIds.has(id)) continue;

      if (Math.abs(ps.velX) > 0.005 || Math.abs(ps.velZ) > 0.005) {
        ps.dx += ps.velX * dt;
        ps.dz += ps.velZ * dt;
        const damp = Math.max(0, 1 - dt * 3.8);
        ps.velX *= damp;
        ps.velZ *= damp;
        ps.hasOffset = true;
      } else {
        ps.velX = 0;
        ps.velZ = 0;
      }

      const curX = rt.group.position.x + ps.dx;
      const curY = rt.group.position.y + ps.dy;
      const curZ = rt.group.position.z + ps.dz;
      const supportY = this.sampleSupportY(curX, curY, curZ, id, 0.65);

      if (supportY !== null && ps.velY <= 0 && curY <= supportY + 0.1 && curY >= supportY - 1.2) {
        const snapDelta = supportY - curY;
        if (Math.abs(snapDelta) > 1e-4) {
          ps.dy += snapDelta;
          ps.hasOffset = true;
        }
        ps.velY = 0;
        ps.grounded = true;
      } else {
        ps.grounded = false;
        ps.velY -= gravity * dt;
        ps.dy += ps.velY * dt;
        if (rt.group.position.y + ps.dy < -500) {
          ps.dy = -500 - rt.group.position.y;
          ps.velY = 0;
        }
        ps.hasOffset = true;
      }

      if (ps.hasOffset) {
        rt.group.position.x += ps.dx;
        rt.group.position.y += ps.dy;
        rt.group.position.z += ps.dz;
        if (Math.abs(ps.rotY) > 1e-4) {
          rt.group.rotation.y += ps.rotY;
        }
      }
    }
  }

  resetPlayState() {
    this.playState.clear();
    this.boneOverrides.clear();
    this.animatedTransformIds.clear();
    this.resetSims();
    this.applyBaseState();
    this.updateSkeleton();
  }

  setPlayHelpersHidden(hidden: boolean, showGrid: boolean) {
    if (hidden) {
      this.helperGroup.visible = false;
      this.grid.visible = showGrid && (this.project?.environment.gridVisible ?? true) || (this.project?.environment.groundVisible ?? true);
      this.gridMaterial.uniforms.uGridAlpha.value = showGrid && (this.project?.environment.gridVisible ?? true) ? 1 : 0;
      for (const rt of this.runtimes.values()) {
        if (rt.lightHelper) rt.lightHelper.visible = false;
        if (rt.cameraIcon) rt.cameraIcon.visible = false;
        if (rt.lightIcon) rt.lightIcon.visible = false;
        if (rt.armature) {
          rt.armature.lines.visible = false;
          rt.armature.joints.visible = false;
          rt.armature.selectedLine.visible = false;
        }
      }
    } else {
      this.gridMaterial.uniforms.uGridAlpha.value = (showGrid && (this.project?.environment.gridVisible ?? true)) ? 1 : 0;
      this.grid.visible = (showGrid && (this.project?.environment.gridVisible ?? true)) || (this.project?.environment.groundVisible ?? true);
      for (const rt of this.runtimes.values()) {
        if (rt.armature) {
          rt.armature.lines.visible = true;
          rt.armature.joints.visible = true;
        }
      }
    }
  }

  updateHelpers() {
    const show = this.helperGroup.visible;
    for (const rt of this.runtimes.values()) {
      if (rt.lightHelper) {
        rt.lightHelper.visible = show && this.isVisibleInHierarchy(rt.group);
        (rt.lightHelper as any).update?.();
      }
    }
  }

  setGridVisible(v: boolean) {
    this.gridEnabled = v;
    const gridOn = v && (this.project?.environment.gridVisible ?? true);
    this.gridMaterial.uniforms.uGridAlpha.value = gridOn ? 1 : 0;
    this.grid.visible = gridOn || (this.project?.environment.groundVisible ?? true);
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
    const snap = 10;
    const x = Math.round(center.x / snap) * snap;
    const z = Math.round(center.z / snap) * snap;
    this.ground.position.set(x, 0.0005, z);
  }

  prepareOutput() {
    this.helperGroup.visible = false;
    this.grid.visible = false;
    this.ground.visible = this.project?.environment.groundVisible ?? true;
    for (const rt of this.runtimes.values()) {
      if (rt.lightHelper) rt.lightHelper.visible = false;
      if (rt.cameraIcon) rt.cameraIcon.visible = false;
      if (rt.lightIcon) rt.lightIcon.visible = false;
      if (rt.armature) {
        rt.armature.lines.visible = false;
        rt.armature.joints.visible = false;
        rt.armature.selectedLine.visible = false;
      }
    }
  }

  restoreOutput() {
    this.helperGroup.visible = true;
    this.grid.visible = (this.gridEnabled && (this.project?.environment.gridVisible ?? true)) || (this.project?.environment.groundVisible ?? true);
    this.setHelpersVisible(true);
    for (const rt of this.runtimes.values()) {
      if (rt.armature) {
        rt.armature.lines.visible = true;
        rt.armature.joints.visible = true;
      }
    }
  }

  disposeRuntime(rt: Runtime) {
    rt.mesh?.geometry.dispose();
    rt.stylizedMat?.dispose();
    rt.outlineMat?.dispose();
    rt.clothMesh?.geometry.dispose();
    rt.hairLines?.geometry.dispose();
    rt.particlePoints?.geometry.dispose();
    rt.armature?.dispose();
    rt.lightHelper?.removeFromParent();
    rt.group.removeFromParent();
    const disposedGeos = new Set<THREE.BufferGeometry>();
    if (rt.mesh?.geometry) disposedGeos.add(rt.mesh.geometry);
    rt.group.traverse((o) => {
      const geo = (o as THREE.Mesh).geometry;
      if (geo && !disposedGeos.has(geo)) {
        disposedGeos.add(geo);
        geo.dispose();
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
      if (rt.clothMesh && rt.clothMesh.visible) list.push(rt.clothMesh);
      if (rt.particlePoints && rt.particlePoints.visible) list.push(rt.particlePoints);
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
    this.clearSkyboxModel();
    this.clearSkyboxTextures();
    this.defaultMaterial.dispose();
    this.clayMaterial.dispose();
    this.backgroundTex?.dispose();
    this.grid.geometry.dispose();
    this.gridMaterial.dispose();
    this.ground.geometry.dispose();
    (this.ground.material as THREE.Material).dispose();
  }
}
