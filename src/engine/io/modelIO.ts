import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { createConfiguredGLTFLoader, isValidGltfBuffer } from './gltfHelpers';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import type {
  ActionData, BoneData, ID, Keyframe, MaterialData, MeshData, Project,
  SceneObject, SkyboxData, TextureAsset, Track, Transform, Vec3,
} from '../../types';
import { evaluateModifiers } from '../modifiers/modifiers';
import { toBufferGeometry } from '../geometry/meshData';
import { baseObject, defaultMaterial, downloadBlob, uid } from '../../lib/utils';

export const SUPPORTED_MODEL_ACCEPT = '.glb,.gltf,.obj,.mtl,.bin,.fbx,.stl,.dae,.ply,.3mf,.hdr,.exr,.png,.jpg,.jpeg,.webp';
export const SUPPORTED_SKYBOX_ACCEPT = '.hdr,.exr,.png,.jpg,.jpeg,.webp,.glb,.gltf,.fbx,.obj,.dae,.stl,.ply,.3mf';

export interface ModelImportOptions {
  unitScale?: number;
  autoNormalizeScale?: boolean;
  centerOrigin?: boolean;
  placeOnFloor?: boolean;
}

export interface ModelInspectInfo {
  primaryFileName: string;
  format: string;
  objectCount: number;
  meshCount: number;
  verts: number;
  faces: number;
  bones: number;
  clips: number;
  clipNames: string[];
  materialCount: number;
  boundsSize: Vec3;
  recommendedScale: number;
}

const IMAGE_SKYBOX_EXTS = new Set(['hdr', 'exr', 'png', 'jpg', 'jpeg', 'webp']);
const SKYBOX_NAME_RE = /(sky[-_\s]?box|sky[-_\s]?dome|sky[-_\s]?sphere|skymap|skybox|skydome|skysphere|hdri|equirect|panorama|panoram|atmosf|atmosphere|starfield|nebula|cosmos|galax|horizon|envmap|env[-_\s]?dome)/i;

export function isSkyboxImageExtension(filename: string): boolean {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return IMAGE_SKYBOX_EXTS.has(ext);
}

export function detectSkyboxModel(rootNode: THREE.Object3D, filename: string): boolean {
  if (SKYBOX_NAME_RE.test(filename)) return true;

  let meshCount = 0;
  let tokenHit = false;
  let enclosingUnlitCount = 0;
  let hugeMeshCount = 0;
  const box = new THREE.Box3();
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();

  rootNode.traverse((node) => {
    if (node.name && SKYBOX_NAME_RE.test(node.name)) tokenHit = true;
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    meshCount += 1;

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    let hasSkyboxMat = false;
    let hasLightMapOrEmissiveOnly = false;
    for (const mat of mats) {
      if (!mat) continue;
      if (mat.name && SKYBOX_NAME_RE.test(mat.name)) tokenHit = true;
      const std = mat as any;
      if (mat.side === THREE.BackSide || mat.side === THREE.DoubleSide) hasSkyboxMat = true;
      if (mat.type === 'MeshBasicMaterial') hasLightMapOrEmissiveOnly = true;
      if (std?.emissiveMap && (!std?.map || (std.color && std.color.getHex() === 0))) {
        hasLightMapOrEmissiveOnly = true;
      }
    }

    mesh.geometry.computeBoundingBox();
    const gBox = mesh.geometry.boundingBox;
    if (gBox) {
      box.copy(gBox).applyMatrix4(mesh.matrixWorld);
      box.getSize(size);
      box.getCenter(center);
      const maxDim = Math.max(size.x, size.y, size.z);
      const minDim = Math.min(size.x, size.y, size.z);
      const centeredAroundOrigin = center.length() <= maxDim * 0.25;
      const roughlySphericalOrCubic = maxDim > 0 && minDim / maxDim >= 0.45;
      if (maxDim >= 40 && centeredAroundOrigin && roughlySphericalOrCubic) {
        hugeMeshCount += 1;
      }
      if (centeredAroundOrigin && roughlySphericalOrCubic && (hasSkyboxMat || hasLightMapOrEmissiveOnly)) {
        enclosingUnlitCount += 1;
      }
    }
  });

  if (tokenHit) return true;
  if (meshCount > 0 && meshCount <= 6 && (hugeMeshCount === meshCount || enclosingUnlitCount === meshCount && hugeMeshCount > 0)) {
    return true;
  }
  return false;
}

const MODEL_EXTS = new Set(['glb', 'gltf', 'fbx', 'obj', 'dae', 'stl', 'ply', '3mf']);

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function buildCompanionManager(files: File[]) {
  const blobUrls: string[] = [];
  const lookup = new Map<string, string>();
  for (const f of files) {
    const url = URL.createObjectURL(f);
    blobUrls.push(url);
    const full = f.name.replace(/\\/g, '/').toLowerCase();
    const base = full.split('/').pop() ?? full;
    lookup.set(full, url);
    lookup.set(base, url);
    lookup.set(safeDecodeURIComponent(base), url);
  }
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((rawUrl) => {
    if (/^(data:|blob:|https?:)/i.test(rawUrl)) return rawUrl;
    const clean = rawUrl.split('?')[0].replace(/\\/g, '/').toLowerCase();
    const base = clean.split('/').pop() ?? clean;
    return lookup.get(clean) ?? lookup.get(base) ?? lookup.get(safeDecodeURIComponent(base)) ?? rawUrl;
  });
  return {
    manager,
    dispose: () => {
      for (const u of blobUrls) URL.revokeObjectURL(u);
    },
  };
}

function pickPrimaryModelFile(files: File[]): File {
  const candidate = files.find((f) => MODEL_EXTS.has(f.name.split('.').pop()?.toLowerCase() ?? ''));
  return candidate ?? files[0];
}

async function parseThreeObjectFromFiles(
  files: File[],
): Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[]; primaryFile: File }> {
  const primary = pickPrimaryModelFile(files);
  const ext = primary.name.split('.').pop()?.toLowerCase() ?? '';
  const { manager, dispose } = buildCompanionManager(files);
  try {
    const buf = await primary.arrayBuffer();
    if (ext === 'glb' || ext === 'gltf') {
      const check = isValidGltfBuffer(buf, ext);
      if (!check.ok) throw new Error(check.error || 'Arquivo 3D inválido.');
      const loader = createConfiguredGLTFLoader(manager);
      const gltf = await loader.parseAsync(buf, '');
      return { scene: gltf.scene, animations: gltf.animations ?? [], primaryFile: primary };
    }
    if (ext === 'obj') {
      const objLoader = new OBJLoader(manager);
      const mtlFile = files.find((f) => f.name.toLowerCase().endsWith('.mtl'));
      if (mtlFile) {
        const mtlText = await mtlFile.text();
        const mtlLoader = new MTLLoader(manager);
        const materials = mtlLoader.parse(mtlText, '');
        materials.preload();
        objLoader.setMaterials(materials);
      }
      const text = new TextDecoder().decode(buf);
      return { scene: objLoader.parse(text), animations: [], primaryFile: primary };
    }
    if (ext === 'fbx') {
      const group = new FBXLoader(manager).parse(buf, '');
      return { scene: group, animations: (group as any).animations ?? [], primaryFile: primary };
    }
    if (ext === 'stl') {
      const geo = new STLLoader(manager).parse(buf);
      geo.computeVertexNormals();
      return {
        scene: new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#d2d6dc', roughness: 0.55, metalness: 0.05 })),
        animations: [],
        primaryFile: primary,
      };
    }
    if (ext === 'dae') {
      const text = new TextDecoder().decode(buf);
      const collada = new ColladaLoader(manager).parse(text, '');
      return { scene: collada.scene, animations: (collada as any).animations ?? [], primaryFile: primary };
    }
    if (ext === 'ply') {
      const geo = new PLYLoader(manager).parse(buf);
      if (!geo.getAttribute('normal')) geo.computeVertexNormals();
      const hasColors = Boolean(geo.getAttribute('color'));
      return {
        scene: new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: hasColors ? '#ffffff' : '#d2d6dc', vertexColors: hasColors, roughness: 0.58, metalness: 0.04 })),
        animations: [],
        primaryFile: primary,
      };
    }
    if (ext === '3mf') {
      return { scene: new ThreeMFLoader(manager).parse(buf), animations: [], primaryFile: primary };
    }
    throw new Error(`Formato não suportado (.${ext}). Use GLB, glTF, FBX, OBJ (+MTL), STL, DAE, PLY ou 3MF.`);
  } finally {
    // Small delay so async texture decode finishes before revoking companion blob URLs
    setTimeout(dispose, 2500);
  }
}

async function parseThreeObjectFromArrayBuffer(
  buf: ArrayBuffer,
  filename: string,
): Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }> {
  const file = new File([buf], filename);
  const res = await parseThreeObjectFromFiles([file]);
  return { scene: res.scene, animations: res.animations };
}

export function dataUrlToArrayBuffer(dataUrl: string): ArrayBuffer {
  const comma = dataUrl.indexOf(',');
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

export function importImageAsSkybox(name: string, dataUrl: string, format = 'png'): SkyboxData {
  return {
    kind: 'image',
    name: name.replace(/\.[^.]+$/, '') || 'Skybox',
    format,
    dataUrl,
    rotation: 0,
    intensity: 1,
    blur: 0,
    scale: 1,
  };
}

function validateImageDataUrl(dataUrl: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Imagem de skybox inválida ou corrompida.'));
    img.src = dataUrl;
  });
}

function toCompatibleHalfFloatTexture(
  rawData: ArrayLike<number>,
  width: number,
  height: number,
  format: THREE.PixelFormat,
  type: THREE.TextureDataType,
): THREE.DataTexture {
  const pixelCount = width * height;
  const channels = format === THREE.RGBAFormat ? 4 : format === THREE.RGBFormat ? 3 : format === THREE.RGFormat ? 2 : 1;
  const half = new Uint16Array(pixelCount * 4);
  const isAlreadyHalf = type === THREE.HalfFloatType;
  const isUByte = type === THREE.UnsignedByteType;

  for (let i = 0; i < pixelCount; i++) {
    const src = i * channels;
    const dst = i * 4;
    if (isAlreadyHalf) {
      half[dst] = Number(rawData[src] ?? 0);
      half[dst + 1] = channels > 1 ? Number(rawData[src + 1] ?? 0) : half[dst];
      half[dst + 2] = channels > 2 ? Number(rawData[src + 2] ?? 0) : half[dst];
      half[dst + 3] = channels > 3 ? Number(rawData[src + 3] ?? 15360) : 15360; // 1.0 in IEEE 754 float16
    } else if (isUByte) {
      half[dst] = THREE.DataUtils.toHalfFloat((Number(rawData[src] ?? 0)) / 255);
      half[dst + 1] = channels > 1 ? THREE.DataUtils.toHalfFloat((Number(rawData[src + 1] ?? 0)) / 255) : half[dst];
      half[dst + 2] = channels > 2 ? THREE.DataUtils.toHalfFloat((Number(rawData[src + 2] ?? 0)) / 255) : half[dst];
      half[dst + 3] = channels > 3 ? THREE.DataUtils.toHalfFloat((Number(rawData[src + 3] ?? 255)) / 255) : 15360;
    } else {
      const r = Number(rawData[src] ?? 0);
      const g = channels > 1 ? Number(rawData[src + 1] ?? 0) : r;
      const b = channels > 2 ? Number(rawData[src + 2] ?? 0) : r;
      const a = channels > 3 ? Number(rawData[src + 3] ?? 1) : 1;
      half[dst] = THREE.DataUtils.toHalfFloat(Number.isFinite(r) ? r : 0);
      half[dst + 1] = THREE.DataUtils.toHalfFloat(Number.isFinite(g) ? g : 0);
      half[dst + 2] = THREE.DataUtils.toHalfFloat(Number.isFinite(b) ? b : 0);
      half[dst + 3] = THREE.DataUtils.toHalfFloat(Number.isFinite(a) ? a : 1);
    }
  }

  const tex = new THREE.DataTexture(half, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.flipY = true;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export async function importSkyboxFile(file: File): Promise<SkyboxData> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  let kind: SkyboxData['kind'];
  if (ext === 'hdr') kind = 'hdr';
  else if (ext === 'exr') kind = 'exr';
  else if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) kind = 'image';
  else if (['glb', 'gltf', 'fbx', 'obj', 'dae', 'stl', 'ply', '3mf'].includes(ext)) kind = 'model';
  else throw new Error(`Formato de skybox não suportado (.${ext}). Use HDR, EXR, PNG, JPG, WebP, GLB, glTF, FBX, OBJ, DAE, STL, PLY ou 3MF.`);

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Falha ao ler arquivo de skybox.'));
    reader.readAsDataURL(file);
  });

  // Validate parse immediately so invalid files fail cleanly before becoming the official skybox.
  if (kind === 'model') {
    const buf = dataUrlToArrayBuffer(dataUrl);
    await parseThreeObjectFromArrayBuffer(buf, file.name);
  } else if (kind === 'hdr') {
    const buf = dataUrlToArrayBuffer(dataUrl);
    new RGBELoader().parse(buf);
  } else if (kind === 'exr') {
    const buf = dataUrlToArrayBuffer(dataUrl);
    new EXRLoader().parse(buf);
  } else {
    await validateImageDataUrl(dataUrl);
  }

  return {
    kind,
    name: file.name.replace(/\.[^.]+$/, ''),
    format: ext,
    dataUrl,
    rotation: 0,
    intensity: 1,
    blur: 0,
    scale: 1,
  };
}

export async function loadSkyboxAsset(skybox: SkyboxData): Promise<{
  texture?: THREE.Texture;
  model?: THREE.Object3D;
}> {
  if (skybox.kind === 'image') {
    const tex = await new Promise<THREE.Texture>((resolve, reject) => {
      new THREE.TextureLoader().load(skybox.dataUrl, resolve, undefined, () => reject(new Error('Falha ao carregar imagem de skybox.')));
    });
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return { texture: tex };
  }
  if (skybox.kind === 'hdr') {
    const buf = dataUrlToArrayBuffer(skybox.dataUrl);
    const parsed = new RGBELoader().parse(buf);
    const tex = toCompatibleHalfFloatTexture(
      parsed.data,
      parsed.width,
      parsed.height,
      THREE.RGBAFormat,
      parsed.type as THREE.TextureDataType,
    );
    return { texture: tex };
  }
  if (skybox.kind === 'exr') {
    const buf = dataUrlToArrayBuffer(skybox.dataUrl);
    const parsed = new EXRLoader().parse(buf);
    const tex = toCompatibleHalfFloatTexture(
      parsed.data,
      parsed.width,
      parsed.height,
      parsed.format as THREE.PixelFormat,
      parsed.type as THREE.TextureDataType,
    );
    return { texture: tex };
  }
  const buf = dataUrlToArrayBuffer(skybox.dataUrl);
  const parsed = await parseThreeObjectFromArrayBuffer(buf, `skybox.${skybox.format}`);
  return { model: parsed.scene };
}

function boneRestWorldMatrix(project: Project, armatureId: ID, boneId: ID): THREE.Matrix4 | null {
  const armObj = project.objects.find((o) => o.id === armatureId && o.armature);
  if (!armObj?.armature) return null;
  const boneMap = new Map(armObj.armature.bones.map((b) => [b.id, b]));
  const chain: BoneData[] = [];
  let cur = boneMap.get(boneId);
  while (cur) {
    chain.unshift(cur);
    cur = cur.parentId ? boneMap.get(cur.parentId) : undefined;
  }
  if (!chain.length) return null;
  const mat = composeWorld(project, armObj);
  for (const b of chain) {
    if (b.restLocalPos && b.restLocalQuat) {
      const lm = new THREE.Matrix4().compose(
        new THREE.Vector3(...b.restLocalPos),
        new THREE.Quaternion(...b.restLocalQuat),
        new THREE.Vector3(1, 1, 1),
      );
      mat.multiply(lm);
    } else {
      const head = new THREE.Vector3(...b.head);
      const tail = new THREE.Vector3(...b.tail);
      const dir = tail.clone().sub(head);
      const q = new THREE.Quaternion();
      if (dir.lengthSq() > 1e-6) q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      mat.multiply(new THREE.Matrix4().compose(head, q, new THREE.Vector3(1, 1, 1)));
    }
  }
  return mat;
}

function composeWorld(project: Project, obj: SceneObject): THREE.Matrix4 {
  const chain: SceneObject[] = [];
  let cur: SceneObject | undefined = obj;
  while (cur) {
    chain.unshift(cur);
    if (cur.boneAttachment) break;
    cur = project.objects.find((o) => o.id === cur!.parentId);
  }
  const m = chain[0]?.boneAttachment
    ? (boneRestWorldMatrix(project, chain[0].boneAttachment.armatureId, chain[0].boneAttachment.boneId) ?? new THREE.Matrix4())
    : new THREE.Matrix4();
  for (const o of chain) {
    const t = o.transform;
    const lm = new THREE.Matrix4().compose(
      new THREE.Vector3(...t.position),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...t.rotation, 'XYZ')),
      new THREE.Vector3(...t.scale),
    );
    m.multiply(lm);
  }
  return m;
}

export async function exportObjects(
  project: Project,
  objectIds: ID[],
  format: 'glb' | 'obj',
): Promise<Blob> {
  const includeIds = new Set<ID>(objectIds);
  let added = true;
  while (added) {
    added = false;
    for (const o of project.objects) {
      if (includeIds.has(o.id)) continue;
      if ((o.parentId && includeIds.has(o.parentId)) || (o.boneAttachment && includeIds.has(o.boneAttachment.armatureId))) {
        includeIds.add(o.id);
        added = true;
      }
    }
  }
  const subset = objectIds.length
    ? project.objects.filter((o) => includeIds.has(o.id))
    : project.objects;

  const scene = new THREE.Scene();
  const matById = new Map<string, THREE.MeshStandardMaterial>();
  for (const m of project.materials) {
    matById.set(m.id, new THREE.MeshStandardMaterial({
      color: m.color, roughness: m.roughness, metalness: m.metallic,
      emissive: m.emissive, emissiveIntensity: m.emissiveIntensity,
      opacity: m.opacity, transparent: m.transparent, side: m.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    }));
  }
  for (const obj of subset) {
    if (obj.kind === 'mesh' && obj.mesh) {
      const evaluated = evaluateModifiers(
        { positions: obj.mesh.positions, faces: obj.mesh.faces, uvs: obj.mesh.uvs, normals: obj.mesh.normals },
        obj.modifiers ?? [],
      );
      const geo = toBufferGeometry(evaluated);
      const mat = (obj.mesh.materialId && matById.get(obj.mesh.materialId)) || new THREE.MeshStandardMaterial({ color: '#b8bfcc' });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = obj.name;
      mesh.applyMatrix4(composeWorld(project, obj));
      scene.add(mesh);
    } else if (obj.kind === 'light' && obj.light) {
      let light: THREE.Light;
      if (obj.light.type === 'directional') light = new THREE.DirectionalLight(obj.light.color, obj.light.intensity);
      else if (obj.light.type === 'spot') light = new THREE.SpotLight(obj.light.color, obj.light.intensity, obj.light.distance, obj.light.angle, obj.light.penumbra);
      else if (obj.light.type === 'ambient') light = new THREE.AmbientLight(obj.light.color, obj.light.intensity);
      else light = new THREE.PointLight(obj.light.color, obj.light.intensity, obj.light.distance);
      light.name = obj.name;
      light.applyMatrix4(composeWorld(project, obj));
      scene.add(light);
    } else if (obj.kind === 'camera' && obj.camera) {
      const cam = obj.camera.projection === 'orthographic'
        ? new THREE.OrthographicCamera(-obj.camera.orthoSize, obj.camera.orthoSize, obj.camera.orthoSize, -obj.camera.orthoSize, obj.camera.near, obj.camera.far)
        : new THREE.PerspectiveCamera(obj.camera.fov, 16 / 9, obj.camera.near, obj.camera.far);
      cam.name = obj.name;
      cam.applyMatrix4(composeWorld(project, obj));
      scene.add(cam);
    }
  }
  if (format === 'obj') {
    const text = new OBJExporter().parse(scene);
    return new Blob([text], { type: 'text/plain' });
  }
  const exporter = new GLTFExporter();
  const data = await exporter.parseAsync(scene, { binary: true });
  return new Blob([data as ArrayBuffer], { type: 'model/gltf-binary' });
}

export async function exportScene(project: Project, format: 'glb' | 'obj'): Promise<Blob> {
  return exportObjects(project, [], format);
}

export async function downloadObjects(project: Project, objectIds: ID[], format: 'glb' | 'obj', label?: string) {
  const blob = await exportObjects(project, objectIds, format);
  const slug = (label || project.name).replace(/[^\w\-]+/g, '-').toLowerCase();
  downloadBlob(blob, `${slug}.${format}`);
}

export async function downloadScene(project: Project, format: 'glb' | 'obj') {
  const blob = await exportScene(project, format);
  downloadBlob(blob, `${project.name.replace(/[^\w\-]+/g, '-').toLowerCase()}.${format}`);
}

function finiteOr(v: number, fallback: number): number {
  return Number.isFinite(v) ? v : fallback;
}

function localTransform(node: THREE.Object3D): Transform {
  if (node.matrixAutoUpdate) node.updateMatrix();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  node.matrix.decompose(position, quaternion, scale);
  const euler = new THREE.Euler().setFromQuaternion(quaternion, 'XYZ');
  return {
    position: [finiteOr(position.x, 0), finiteOr(position.y, 0), finiteOr(position.z, 0)],
    rotation: [finiteOr(euler.x, 0), finiteOr(euler.y, 0), finiteOr(euler.z, 0)],
    scale: [finiteOr(scale.x, 1), finiteOr(scale.y, 1), finiteOr(scale.z, 1)],
  };
}

function isIdentityTransform(t: Transform): boolean {
  return t.position.every((v) => Math.abs(v) < 1e-7)
    && t.rotation.every((v) => Math.abs(v) < 1e-7)
    && t.scale.every((v) => Math.abs(v - 1) < 1e-7);
}

function geometryToMeshData(
  geometry: THREE.BufferGeometry,
  start = 0,
  count = -1,
  skeleton?: THREE.Skeleton,
  boneIdMap?: Map<THREE.Bone, ID>,
): MeshData | null {
  const pos = geometry.getAttribute('position');
  if (!pos) return null;
  const uv = geometry.getAttribute('uv') ?? geometry.getAttribute('uv1');
  const normal = geometry.getAttribute('normal');
  const color = geometry.getAttribute('color');
  const skinIndexAttr = geometry.getAttribute('skinIndex');
  const skinWeightAttr = geometry.getAttribute('skinWeight');
  const hasSkin = Boolean(skeleton && boneIdMap && skinIndexAttr && skinWeightAttr);

  const index = geometry.getIndex();
  const total = index ? index.count : pos.count;
  const begin = Math.max(0, Math.min(total, Math.floor(start / 3) * 3));
  const end = count < 0 ? total : Math.min(total, begin + Math.floor(count / 3) * 3);
  const remap = new Map<number, number>();
  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const skinBoneIds: ID[] = [];
  const skinBoneSlot = new Map<ID, number>();
  const skinIndices: number[] = [];
  const skinWeights: number[] = [];
  const faces: number[][] = [];

  const getBoneSlot = (boneIdx: number): number => {
    const bone = skeleton?.bones[boneIdx];
    const bid = bone ? boneIdMap?.get(bone) : undefined;
    if (!bid) return -1;
    let slot = skinBoneSlot.get(bid);
    if (slot === undefined) {
      slot = skinBoneIds.length;
      skinBoneIds.push(bid);
      skinBoneSlot.set(bid, slot);
    }
    return slot;
  };

  const vertex = (oldIndex: number): number => {
    const hit = remap.get(oldIndex);
    if (hit !== undefined) return hit;
    const next = positions.length / 3;
    remap.set(oldIndex, next);
    positions.push(pos.getX(oldIndex), pos.getY(oldIndex), pos.getZ(oldIndex));
    if (uv) uvs.push(uv.getX(oldIndex), uv.getY(oldIndex));
    if (normal) normals.push(normal.getX(oldIndex), normal.getY(oldIndex), normal.getZ(oldIndex));
    if (color) colors.push(color.getX(oldIndex), color.getY(oldIndex), color.getZ(oldIndex));
    if (hasSkin && skinIndexAttr && skinWeightAttr) {
      const bi = [
        Math.round(skinIndexAttr.getX(oldIndex)),
        Math.round(skinIndexAttr.getY(oldIndex)),
        Math.round(skinIndexAttr.getZ(oldIndex)),
        Math.round(skinIndexAttr.getW(oldIndex)),
      ];
      const bw = [
        skinWeightAttr.getX(oldIndex),
        skinWeightAttr.getY(oldIndex),
        skinWeightAttr.getZ(oldIndex),
        skinWeightAttr.getW(oldIndex),
      ];
      const mappedI = [0, 0, 0, 0];
      const mappedW = [0, 0, 0, 0];
      let wSum = 0;
      for (let k = 0; k < 4; k++) {
        if (bw[k] <= 1e-5) continue;
        const slot = getBoneSlot(bi[k]);
        if (slot < 0) continue;
        mappedI[k] = slot;
        mappedW[k] = bw[k];
        wSum += bw[k];
      }
      if (wSum > 1e-5) {
        for (let k = 0; k < 4; k++) mappedW[k] /= wSum;
      }
      skinIndices.push(mappedI[0], mappedI[1], mappedI[2], mappedI[3]);
      skinWeights.push(mappedW[0], mappedW[1], mappedW[2], mappedW[3]);
    }
    return next;
  };

  for (let i = begin; i + 2 < end; i += 3) {
    const a = index ? index.getX(i) : i;
    const b = index ? index.getX(i + 1) : i + 1;
    const c = index ? index.getX(i + 2) : i + 2;
    if (a === b || b === c || a === c) continue;
    if (a >= pos.count || b >= pos.count || c >= pos.count) continue;
    const ax = pos.getX(a), ay = pos.getY(a), az = pos.getZ(a);
    const bx = pos.getX(b), by = pos.getY(b), bz = pos.getZ(b);
    const cx = pos.getX(c), cy = pos.getY(c), cz = pos.getZ(c);
    if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(az)) continue;
    if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz)) continue;
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)) continue;
    faces.push([vertex(a), vertex(b), vertex(c)]);
  }
  if (!positions.length || !faces.length) return null;
  const data: MeshData = { positions, faces };
  if (uvs.length) data.uvs = uvs;
  if (normals.length) data.normals = normals;
  if (colors.length) data.colors = colors;
  if (hasSkin && skinBoneIds.length) {
    data.skinBoneIds = skinBoneIds;
    data.skinIndices = skinIndices;
    data.skinWeights = skinWeights;
  }
  return data;
}

interface MeshPart {
  data: MeshData;
  materialIndex: number;
}

function meshParts(
  geometry: THREE.BufferGeometry,
  skeleton?: THREE.Skeleton,
  boneIdMap?: Map<THREE.Bone, ID>,
): MeshPart[] {
  const index = geometry.getIndex();
  const total = index ? index.count : geometry.getAttribute('position')?.count ?? 0;
  const groups = geometry.groups.length
    ? geometry.groups
    : [{ start: 0, count: total, materialIndex: 0 }];
  const parts: MeshPart[] = [];
  for (const group of groups) {
    const data = geometryToMeshData(geometry, group.start, group.count, skeleton, boneIdMap);
    if (data) parts.push({ data, materialIndex: group.materialIndex ?? 0 });
  }
  return parts;
}

const MAX_IMPORT_TEX_DIM = 1024;

function canvasHasAlpha(canvas: HTMLCanvasElement): boolean {
  try {
    const sample = document.createElement('canvas');
    const sw = Math.min(64, canvas.width);
    const sh = Math.min(64, canvas.height);
    sample.width = sw;
    sample.height = sh;
    const sctx = sample.getContext('2d');
    if (!sctx) return false;
    sctx.drawImage(canvas, 0, 0, sw, sh);
    const data = sctx.getImageData(0, 0, sw, sh).data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 250) return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function textureAsset(
  tex: THREE.Texture | null | undefined,
  fallbackName: string,
  textures: TextureAsset[],
  cache: Map<THREE.Texture, string>,
): Promise<string | null> {
  if (!tex) return null;
  const cached = cache.get(tex);
  if (cached) return cached;
  try {
    const image = tex.image ?? (tex.source as any)?.data;
    if (!image) return null;
    if (typeof image.decode === 'function') await image.decode().catch(() => undefined);
    const rawW = image.width || image.videoWidth || image.naturalWidth || 0;
    const rawH = image.height || image.videoHeight || image.naturalHeight || 0;
    if (!rawW || !rawH) return null;

    const scale = Math.min(1, MAX_IMPORT_TEX_DIM / Math.max(rawW, rawH));
    const width = Math.max(1, Math.round(rawW * scale));
    const height = Math.max(1, Math.round(rawH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    if (image instanceof ImageData) {
      const tmp = document.createElement('canvas');
      tmp.width = rawW;
      tmp.height = rawH;
      const tctx = tmp.getContext('2d');
      if (!tctx) return null;
      tctx.putImageData(image, 0, 0);
      ctx.drawImage(tmp, 0, 0, width, height);
    } else {
      ctx.drawImage(image, 0, 0, width, height);
    }

    const usePng = canvasHasAlpha(canvas);
    const dataUrl = usePng ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.85);
    if (!dataUrl || dataUrl === 'data:,') return null;

    const asset: TextureAsset = {
      id: uid('tex_'),
      name: tex.name || fallbackName,
      dataUrl,
      width,
      height,
      flipY: tex.flipY !== false,
    };
    textures.push(asset);
    cache.set(tex, asset.id);
    return asset.id;
  } catch {
    return null;
  }
}

async function materialFromSource(
  src: THREE.Material | undefined,
  meshName: string,
  textures: TextureAsset[],
  textureCache: Map<THREE.Texture, string>,
  materialCache: Map<string, Promise<MaterialData>>,
  forceVertexColors: boolean,
): Promise<MaterialData> {
  const key = `${src?.uuid ?? 'default'}:${forceVertexColors ? 'vc' : 'plain'}`;
  const cached = materialCache.get(key);
  if (cached) return cached;
  const promise = (async () => {
    const std = src as THREE.MeshStandardMaterial | undefined;
    const mat = defaultMaterial(src?.name ? `Importado · ${src.name}` : `Importado · ${meshName}`);
    if (std?.color) mat.color = `#${std.color.getHexString()}`;
    if (std && Number.isFinite(std.roughness)) mat.roughness = Math.max(0.08, std.roughness);
    if (std && Number.isFinite(std.metalness)) mat.metallic = std.metalness;
    if (std?.emissive) mat.emissive = `#${std.emissive.getHexString()}`;
    if (std && Number.isFinite(std.emissiveIntensity)) mat.emissiveIntensity = std.emissiveIntensity;
    if (std && Number.isFinite(std.opacity)) mat.opacity = std.opacity;
    if (std) {
      mat.transparent = Boolean(std.transparent || std.opacity < 0.995);
      mat.doubleSided = std.side === THREE.DoubleSide;
      mat.flatShading = Boolean(std.flatShading);
      mat.wireframe = Boolean(std.wireframe);
    }
    const baseMap = (std as any)?.map as THREE.Texture | undefined;
    mat.textureId = await textureAsset(baseMap, `${meshName} · baseColor`, textures, textureCache);
    if (baseMap) {
      if (baseMap.repeat.x !== 1 || baseMap.repeat.y !== 1) mat.textureRepeat = [baseMap.repeat.x, baseMap.repeat.y];
      if (baseMap.offset.x !== 0 || baseMap.offset.y !== 0) mat.textureOffset = [baseMap.offset.x, baseMap.offset.y];
      if (baseMap.rotation !== 0) mat.textureRotation = baseMap.rotation;
      if (baseMap.wrapS === THREE.ClampToEdgeWrapping) mat.textureWrap = 'clamp';
    }
    mat.normalTextureId = await textureAsset((std as any)?.normalMap, `${meshName} · normal`, textures, textureCache);
    mat.roughnessTextureId = await textureAsset((std as any)?.roughnessMap, `${meshName} · roughness`, textures, textureCache);
    mat.metalnessTextureId = await textureAsset((std as any)?.metalnessMap, `${meshName} · metalness`, textures, textureCache);
    mat.emissiveTextureId = await textureAsset((std as any)?.emissiveMap, `${meshName} · emissive`, textures, textureCache);
    mat.normalScale = Math.min(1.5, Math.max(0, (std as any)?.normalScale?.x ?? 1));
    mat.vertexColors = forceVertexColors;
    if (mat.vertexColors && mat.textureId) mat.color = '#ffffff';
    return mat;
  })();
  materialCache.set(key, promise);
  return promise;
}

export type ImportedModelOrSkybox =
  | { kind: 'model'; objects: SceneObject[]; materials: MaterialData[]; textures: TextureAsset[]; actions: ActionData[] }
  | { kind: 'skybox'; skybox: SkyboxData };

function extractArmatureForNode(
  armRoot: THREE.Object3D,
  bonesList: THREE.Bone[],
  name: string,
  collectionId: string,
): {
  armObj: SceneObject;
  boneIdByBone: Map<THREE.Bone, ID>;
  boneDataById: Map<ID, BoneData>;
  boneRestQuatById: Map<ID, THREE.Quaternion>;
} {
  armRoot.updateMatrixWorld(true);
  const armInvWorld = Math.abs(armRoot.matrixWorld.determinant()) > 1e-10
    ? armRoot.matrixWorld.clone().invert()
    : new THREE.Matrix4();
  const boneIdByBone = new Map<THREE.Bone, ID>();
  for (const b of bonesList) boneIdByBone.set(b, uid('bone_'));

  const boneDataById = new Map<ID, BoneData>();
  const boneRestQuatById = new Map<ID, THREE.Quaternion>();
  const boneArmPos = (bone: THREE.Bone) => {
    const w = new THREE.Vector3();
    bone.getWorldPosition(w);
    return w.applyMatrix4(armInvWorld);
  };

  const bones: BoneData[] = [];
  for (const b of bonesList) {
    const id = boneIdByBone.get(b)!;
    const parentBone = b.parent && boneIdByBone.has(b.parent as THREE.Bone) ? (b.parent as THREE.Bone) : null;
    const parentId = parentBone ? boneIdByBone.get(parentBone)! : null;
    const headVec = boneArmPos(b);
    const childBones = b.children.filter((c): c is THREE.Bone => Boolean((c as THREE.Bone).isBone));
    let tailVec: THREE.Vector3;
    if (childBones.length) {
      tailVec = boneArmPos(childBones[0]);
      if (tailVec.distanceToSquared(headVec) < 1e-6) {
        tailVec = headVec.clone().add(new THREE.Vector3(0, 0.08, 0));
      }
    } else {
      const parentPos = parentBone ? boneArmPos(parentBone) : headVec.clone().add(new THREE.Vector3(0, -0.08, 0));
      const dir = headVec.clone().sub(parentPos);
      const len = Math.max(0.05, Math.min(0.16, dir.length() * 0.45 || 0.08));
      if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
      else dir.normalize();
      tailVec = headVec.clone().addScaledVector(dir, len);
    }

    // Compute exact local rest position & quaternion relative to parent bone or armRoot
    let restLocalPos: Vec3;
    let restLocalQuat: [number, number, number, number];
    if (parentBone) {
      restLocalPos = [b.position.x, b.position.y, b.position.z];
      restLocalQuat = [b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w];
    } else {
      const relMat = armInvWorld.clone().multiply(b.matrixWorld);
      const p = new THREE.Vector3();
      const q = new THREE.Quaternion();
      const s = new THREE.Vector3();
      relMat.decompose(p, q, s);
      restLocalPos = [p.x, p.y, p.z];
      restLocalQuat = [q.x, q.y, q.z, q.w];
    }

    const boneInArm = armInvWorld.clone().multiply(b.matrixWorld);
    const restWorldInv = Math.abs(boneInArm.determinant()) > 1e-10
      ? boneInArm.clone().invert().elements
      : new THREE.Matrix4().elements;
    const boneData: BoneData = {
      id,
      name: b.name || `Osso_${bones.length + 1}`,
      parentId,
      head: [headVec.x, headVec.y, headVec.z],
      tail: [tailVec.x, tailVec.y, tailVec.z],
      rest: [0, 0, 0],
      restLocalPos,
      restLocalQuat,
      restWorldInv: [...restWorldInv],
    };
    bones.push(boneData);
    boneDataById.set(id, boneData);
    boneRestQuatById.set(id, b.quaternion.clone());
  }

  const armObj: SceneObject = {
    ...baseObject('armature', `${name} · Armadura`, collectionId),
    transform: localTransform(armRoot),
    visible: armRoot.visible !== false,
    armature: { bones, pose: {}, display: 'octahedral' },
    physics: { enabled: false, mass: 1, gravity: false, isStatic: false },
  };
  return { armObj, boneIdByBone, boneDataById, boneRestQuatById };
}

function buildActionsFromClips(
  clips: THREE.AnimationClip[],
  nodeToObjectId: Map<THREE.Object3D, ID>,
  nodeNameToObjectId: Map<string, ID>,
  boneNameLookup: Map<string, { armatureId: ID; boneId: ID; restQuat: THREE.Quaternion }>,
  fps = 24,
): ActionData[] {
  const actions: ActionData[] = [];
  for (const clip of clips) {
    const tracks: Track[] = [];
    let maxFrame = Math.max(1, Math.round(clip.duration * fps));

    for (const kt of clip.tracks) {
      const dotIdx = kt.name.lastIndexOf('.');
      if (dotIdx <= 0) continue;
      const rawNode = kt.name.slice(0, dotIdx);
      const prop = kt.name.slice(dotIdx + 1);
      const cleanNode = rawNode.split('/').pop()?.split('|').pop() ?? rawNode;

      const boneMatch = boneNameLookup.get(rawNode) ?? boneNameLookup.get(cleanNode);
      if (boneMatch && prop === 'quaternion') {
        const times = kt.times;
        const vals = kt.values;
        const step = times.length > 180 ? Math.ceil(times.length / 180) : 1;
        const keys: Keyframe[] = [];
        const invRest = boneMatch.restQuat.clone().invert();
        const q = new THREE.Quaternion();
        const e = new THREE.Euler();
        for (let i = 0; i < times.length; i += step) {
          const frame = Math.max(0, Math.round(times[i] * fps));
          if (frame > maxFrame) maxFrame = frame;
          q.set(vals[i * 4], vals[i * 4 + 1], vals[i * 4 + 2], vals[i * 4 + 3]).normalize();
          const deltaQ = invRest.clone().multiply(q);
          e.setFromQuaternion(deltaQ, 'XYZ');
          keys.push({ id: uid('key_'), frame, value: [e.x, e.y, e.z], interp: 'linear', handleIn: [0, 0], handleOut: [0, 0] });
        }
        if (keys.length) {
          tracks.push({
            id: uid('trk_'),
            targetId: boneMatch.armatureId,
            path: `bone.${boneMatch.boneId}.rotation`,
            keys,
          });
        }
        continue;
      }

      const objId = nodeNameToObjectId.get(rawNode) ?? nodeNameToObjectId.get(cleanNode);
      if (!objId) continue;
      const times = kt.times;
      const vals = kt.values;
      const step = times.length > 180 ? Math.ceil(times.length / 180) : 1;
      if (prop === 'position' || prop === 'scale') {
        const keys: Keyframe[] = [];
        for (let i = 0; i < times.length; i += step) {
          const frame = Math.max(0, Math.round(times[i] * fps));
          if (frame > maxFrame) maxFrame = frame;
          keys.push({
            id: uid('key_'),
            frame,
            value: [vals[i * 3], vals[i * 3 + 1], vals[i * 3 + 2]],
            interp: 'linear',
            handleIn: [0, 0],
            handleOut: [0, 0],
          });
        }
        if (keys.length) tracks.push({ id: uid('trk_'), targetId: objId, path: prop, keys });
      } else if (prop === 'quaternion') {
        const keys: Keyframe[] = [];
        const q = new THREE.Quaternion();
        const e = new THREE.Euler();
        for (let i = 0; i < times.length; i += step) {
          const frame = Math.max(0, Math.round(times[i] * fps));
          if (frame > maxFrame) maxFrame = frame;
          q.set(vals[i * 4], vals[i * 4 + 1], vals[i * 4 + 2], vals[i * 4 + 3]).normalize();
          e.setFromQuaternion(q, 'XYZ');
          keys.push({ id: uid('key_'), frame, value: [e.x, e.y, e.z], interp: 'linear', handleIn: [0, 0], handleOut: [0, 0] });
        }
        if (keys.length) tracks.push({ id: uid('trk_'), targetId: objId, path: 'rotation', keys });
      }
    }

    if (tracks.length) {
      actions.push({
        id: uid('act_'),
        name: clip.name || `Animação ${actions.length + 1}`,
        tracks,
        frameStart: 0,
        frameEnd: maxFrame,
        loop: true,
      });
    }
  }
  void nodeToObjectId;
  return actions;
}

async function buildImportedModel(
  rootNode: THREE.Object3D,
  fileName: string,
  collectionId: string,
  animations: THREE.AnimationClip[] = [],
): Promise<{ objects: SceneObject[]; materials: MaterialData[]; textures: TextureAsset[]; actions: ActionData[] }> {
  const name = fileName.replace(/\.[^.]+$/, '');
  const materials: MaterialData[] = [];
  const textures: TextureAsset[] = [];
  const objects: SceneObject[] = [];
  const textureCache = new Map<THREE.Texture, string>();
  const materialCache = new Map<string, Promise<MaterialData>>();
  const root = new THREE.Group();
  root.add(rootNode);
  root.updateMatrixWorld(true);

  // Collect all bones and skinned meshes to construct a faithful Armature hierarchy
  const skinnedMeshes: THREE.SkinnedMesh[] = [];
  const allBonesSet = new Set<THREE.Bone>();
  rootNode.traverse((n) => {
    if ((n as THREE.Bone).isBone) allBonesSet.add(n as THREE.Bone);
    const sm = n as THREE.SkinnedMesh;
    if (sm.isSkinnedMesh && sm.skeleton) {
      skinnedMeshes.push(sm);
      for (const b of sm.skeleton.bones) allBonesSet.add(b);
    }
  });

  const boneIdByBone = new Map<THREE.Bone, ID>();
  const boneNameLookup = new Map<string, { armatureId: ID; boneId: ID; restQuat: THREE.Quaternion }>();
  let primaryArmature: SceneObject | null = null;
  let armRootWorldInv: THREE.Matrix4 | null = null;

  if (allBonesSet.size > 0) {
    const boneList = [...allBonesSet];
    const rootBone = boneList.find((b) => !b.parent || !allBonesSet.has(b.parent as THREE.Bone)) ?? boneList[0];
    const armParentNode = rootBone.parent && rootBone.parent !== root ? rootBone.parent : rootNode;
    const armExtracted = extractArmatureForNode(armParentNode, boneList, name, collectionId);
    primaryArmature = armExtracted.armObj;
    // Compose world transform for armParentNode relative to scene root
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    armParentNode.matrixWorld.decompose(pos, quat, scale);
    const e = new THREE.Euler().setFromQuaternion(quat, 'XYZ');
    primaryArmature.transform = {
      position: [pos.x, pos.y, pos.z],
      rotation: [e.x, e.y, e.z],
      scale: [scale.x, scale.y, scale.z],
    };
    primaryArmature.parentId = null;
    armRootWorldInv = Math.abs(armParentNode.matrixWorld.determinant()) > 1e-10
      ? armParentNode.matrixWorld.clone().invert()
      : new THREE.Matrix4();
    objects.push(primaryArmature);
    for (const [b, id] of armExtracted.boneIdByBone) {
      boneIdByBone.set(b, id);
      const bd = armExtracted.boneDataById.get(id)!;
      const rq = armExtracted.boneRestQuatById.get(id)!;
      boneNameLookup.set(bd.name, { armatureId: primaryArmature.id, boneId: id, restQuat: rq });
    }
  }

  const nodeToObjectId = new Map<THREE.Object3D, ID>();
  const nodeNameToObjectId = new Map<string, ID>();

  const makeEmpty = (node: THREE.Object3D, parentId: ID | null, transform: Transform): SceneObject => {
    const obj = baseObject('empty', node.name || `${name} · grupo`, collectionId);
    obj.parentId = parentId;
    obj.transform = transform;
    obj.visible = node.visible !== false;
    obj.helperHidden = true;
    objects.push(obj);
    nodeToObjectId.set(node, obj.id);
    if (node.name) nodeNameToObjectId.set(node.name, obj.id);
    return obj;
  };

  const walk = async (node: THREE.Object3D, parentId: ID | null, isRoot: boolean) => {
    if ((node as THREE.Bone).isBone) return; // Bones are managed inside primaryArmature
    const mesh = node as THREE.Mesh;
    const sm = node as THREE.SkinnedMesh;
    const hasMesh = Boolean(mesh.isMesh && mesh.geometry);
    const isSkinned = Boolean(sm.isSkinnedMesh && sm.skeleton && primaryArmature);

    let transform = localTransform(node);
    let effectiveParentId = parentId;

    if (isSkinned && primaryArmature && armRootWorldInv) {
      const rel = armRootWorldInv.clone().multiply(node.matrixWorld);
      const p = new THREE.Vector3();
      const q = new THREE.Quaternion();
      const s = new THREE.Vector3();
      rel.decompose(p, q, s);
      const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
      transform = {
        position: [p.x, p.y, p.z],
        rotation: [e.x, e.y, e.z],
        scale: [s.x, s.y, s.z],
      };
      effectiveParentId = primaryArmature.id;
    }

    let nodeId = effectiveParentId;

    if (hasMesh) {
      const parts = meshParts(
        mesh.geometry,
        isSkinned ? sm.skeleton : undefined,
        isSkinned ? boneIdByBone : undefined,
      );
      if (parts.length) {
        const sources = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        if (parts.length === 1) {
          const part = parts[0];
          const src = sources[part.materialIndex] ?? sources[0];
          const mat = await materialFromSource(src, node.name || name, textures, textureCache, materialCache, Boolean(part.data.colors));
          if (!materials.includes(mat)) materials.push(mat);
          const obj: SceneObject = {
            ...baseObject('mesh', node.name || `${name} · ${objects.length + 1}`, collectionId),
            parentId: effectiveParentId,
            transform,
            visible: node.visible !== false,
            mesh: { ...part.data, primitive: 'custom', materialId: mat.id },
            modifiers: [],
            skin: isSkinned && primaryArmature ? { armatureId: primaryArmature.id, influences: 4 } : undefined,
          };
          objects.push(obj);
          nodeId = obj.id;
          nodeToObjectId.set(node, obj.id);
          if (node.name) nodeNameToObjectId.set(node.name, obj.id);
        } else {
          const parent = makeEmpty(node, effectiveParentId, transform);
          nodeId = parent.id;
          for (let i = 0; i < parts.length; i++) {
            const part = parts[i];
            const src = sources[part.materialIndex] ?? sources[0];
            const partName = src?.name ? `${node.name || name} · ${src.name}` : `${node.name || name} · ${i + 1}`;
            const mat = await materialFromSource(src, partName, textures, textureCache, materialCache, Boolean(part.data.colors));
            if (!materials.includes(mat)) materials.push(mat);
            const obj: SceneObject = {
              ...baseObject('mesh', partName, collectionId),
              parentId: nodeId,
              transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
              visible: node.visible !== false,
              mesh: { ...part.data, primitive: 'custom', materialId: mat.id },
              modifiers: [],
              skin: isSkinned && primaryArmature ? { armatureId: primaryArmature.id, influences: 4 } : undefined,
            };
            objects.push(obj);
          }
        }
      }
    } else if (!isIdentityTransform(transform) || (!isRoot && node.children.length > 0)) {
      if (primaryArmature && (node.children.some((c) => allBonesSet.has(c as THREE.Bone)))) {
        nodeId = primaryArmature.id;
      } else {
        const parent = makeEmpty(node, effectiveParentId, transform);
        nodeId = parent.id;
      }
    }

    for (const child of node.children) await walk(child, nodeId, false);
  };

  await walk(rootNode, primaryArmature?.id ?? null, true);

  if (!objects.some((o) => o.kind === 'mesh')) throw new Error('Nenhuma malha encontrada no arquivo.');
  const actions = animations.length
    ? buildActionsFromClips(animations, nodeToObjectId, nodeNameToObjectId, boneNameLookup)
    : [];
  return { objects, materials, textures, actions };
}

export function computeObjectsWorldBounds(objects: SceneObject[]): { min: Vec3; max: Vec3; center: Vec3; size: Vec3; hasGeometry: boolean } {
  const objById = new Map(objects.map((o) => [o.id, o]));
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  let hasAny = false;

  const worldOf = (obj: SceneObject): THREE.Matrix4 => {
    const chain: SceneObject[] = [];
    let cur: SceneObject | undefined = obj;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift(cur);
      cur = cur.parentId ? objById.get(cur.parentId) : undefined;
    }
    const m = new THREE.Matrix4();
    for (const o of chain) {
      m.multiply(new THREE.Matrix4().compose(
        new THREE.Vector3(...o.transform.position),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(...o.transform.rotation, 'XYZ')),
        new THREE.Vector3(...o.transform.scale),
      ));
    }
    return m;
  };

  for (const obj of objects) {
    if (!obj.mesh?.positions.length) continue;
    // Skip bone-attached accessories whose world position depends on a posed bone
    if (obj.boneAttachment && objById.has(obj.boneAttachment.armatureId)) continue;
    const wm = worldOf(obj);
    for (let i = 0; i < obj.mesh.positions.length; i += 3) {
      p.set(obj.mesh.positions[i], obj.mesh.positions[i + 1], obj.mesh.positions[i + 2]).applyMatrix4(wm);
      box.expandByPoint(p);
      hasAny = true;
    }
  }
  if (!hasAny) {
    return { min: [0, 0, 0], max: [0, 0, 0], center: [0, 0, 0], size: [0, 0, 0], hasGeometry: false };
  }
  const c = box.getCenter(new THREE.Vector3());
  const s = box.getSize(new THREE.Vector3());
  return {
    min: [box.min.x, box.min.y, box.min.z],
    max: [box.max.x, box.max.y, box.max.z],
    center: [c.x, c.y, c.z],
    size: [s.x, s.y, s.z],
    hasGeometry: true,
  };
}

function computeImportedBounds(objects: SceneObject[]): { min: Vec3; max: Vec3; center: Vec3; size: Vec3 } {
  const b = computeObjectsWorldBounds(objects);
  return { min: b.min, max: b.max, center: b.center, size: b.size };
}

/**
 * Seats every root subtree in `objects` so its lowest mesh vertex rests flush on `groundY`.
 * Keeps child hierarchies and bone attachments intact while preventing any model from floating.
 */
export function groundObjectsToFloor(objects: SceneObject[], groundY = 0): void {
  const ids = new Set(objects.map((o) => o.id));
  const byId = new Map(objects.map((o) => [o.id, o]));
  const rootOf = (obj: SceneObject): SceneObject => {
    let cur = obj;
    const seen = new Set<string>();
    while (cur.parentId && ids.has(cur.parentId) && !seen.has(cur.id)) {
      seen.add(cur.id);
      const next = byId.get(cur.parentId);
      if (!next) break;
      cur = next;
    }
    return cur;
  };

  const groups = new Map<string, { root: SceneObject; items: SceneObject[] }>();
  for (const obj of objects) {
    const r = rootOf(obj);
    let g = groups.get(r.id);
    if (!g) {
      g = { root: r, items: [] };
      groups.set(r.id, g);
    }
    g.items.push(obj);
  }

  for (const { root, items } of groups.values()) {
    const b = computeObjectsWorldBounds(items);
    if (!b.hasGeometry) continue;
    const dy = groundY - b.min[1];
    if (Math.abs(dy) > 1e-5) {
      root.transform.position = [
        root.transform.position[0],
        root.transform.position[1] + dy,
        root.transform.position[2],
      ];
    }
  }
}

function applyImportOptions(objects: SceneObject[], options?: ModelImportOptions) {
  const effective: ModelImportOptions = {
    placeOnFloor: true,
    ...options,
  };
  const bounds = computeImportedBounds(objects);
  const maxDim = Math.max(bounds.size[0], bounds.size[1], bounds.size[2]);
  let scaleFactor = effective.unitScale ?? 1;
  if (effective.autoNormalizeScale && maxDim > 0 && (maxDim > 18 || maxDim < 0.08)) {
    scaleFactor *= 2.0 / maxDim;
  }
  const ids = new Set(objects.map((o) => o.id));
  const roots = objects.filter((o) => !o.parentId || !ids.has(o.parentId));
  if (Math.abs(scaleFactor - 1) > 1e-5) {
    for (const r of roots) {
      r.transform.scale = [
        r.transform.scale[0] * scaleFactor,
        r.transform.scale[1] * scaleFactor,
        r.transform.scale[2] * scaleFactor,
      ];
      r.transform.position = [
        r.transform.position[0] * scaleFactor,
        r.transform.position[1] * scaleFactor,
        r.transform.position[2] * scaleFactor,
      ];
    }
  }
  if (effective.centerOrigin) {
    const after = computeImportedBounds(objects);
    const dx = -after.center[0];
    const dz = -after.center[2];
    for (const r of roots) {
      r.transform.position = [
        r.transform.position[0] + dx,
        r.transform.position[1],
        r.transform.position[2] + dz,
      ];
    }
  }
  if (effective.placeOnFloor !== false) {
    groundObjectsToFloor(objects, 0);
  }
}

export async function inspectModelFiles(files: File[]): Promise<ModelInspectInfo> {
  if (!files.length) throw new Error('Nenhum arquivo selecionado.');
  const parsed = await parseThreeObjectFromFiles(files);
  parsed.scene.updateMatrixWorld(true);
  let meshCount = 0;
  let objectCount = 0;
  let verts = 0;
  let faces = 0;
  const bones = new Set<THREE.Bone>();
  const mats = new Set<string>();
  const box = new THREE.Box3();
  parsed.scene.traverse((n) => {
    objectCount += 1;
    if ((n as THREE.Bone).isBone) bones.add(n as THREE.Bone);
    const m = n as THREE.Mesh;
    if (m.isMesh && m.geometry) {
      meshCount += 1;
      const pos = m.geometry.getAttribute('position');
      const idx = m.geometry.getIndex();
      verts += pos?.count ?? 0;
      faces += Math.round((idx ? idx.count : (pos?.count ?? 0)) / 3);
      const sm = n as THREE.SkinnedMesh;
      if (sm.isSkinnedMesh && sm.skeleton) sm.skeleton.bones.forEach((b) => bones.add(b));
      const ms = Array.isArray(m.material) ? m.material : [m.material];
      ms.forEach((mat) => { if (mat) mats.add(mat.uuid); });
      box.expandByObject(m);
    }
  });
  const size = box.isEmpty() ? new THREE.Vector3(1, 1, 1) : box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z);
  const recommendedScale = maxDim > 18 || (maxDim > 0 && maxDim < 0.08)
    ? Number((2.0 / maxDim).toFixed(4))
    : 1;
  return {
    primaryFileName: parsed.primaryFile.name,
    format: (parsed.primaryFile.name.split('.').pop() ?? '').toUpperCase(),
    objectCount,
    meshCount,
    verts,
    faces,
    bones: bones.size,
    clips: parsed.animations.length,
    clipNames: parsed.animations.map((c, i) => c.name || `Clipe ${i + 1}`),
    materialCount: mats.size,
    boundsSize: [size.x, size.y, size.z],
    recommendedScale,
  };
}

export async function importParsedModel(
  scene: THREE.Object3D,
  fileName: string,
  collectionId: string,
  animations: THREE.AnimationClip[] = [],
  options?: ModelImportOptions,
): Promise<{ objects: SceneObject[]; materials: MaterialData[]; textures: TextureAsset[]; actions: ActionData[] }> {
  // Clone the scene hierarchy so preview Three.js objects remain intact when re-importing
  const cloned = scene.clone(true);
  const res = await buildImportedModel(cloned, fileName, collectionId, animations);
  applyImportOptions(res.objects, options);
  return res;
}

export async function importModelFiles(
  files: File[],
  collectionId: string,
  options?: ModelImportOptions,
): Promise<{ objects: SceneObject[]; materials: MaterialData[]; textures: TextureAsset[]; actions: ActionData[] }> {
  if (!files.length) throw new Error('Nenhum arquivo selecionado.');
  const parsed = await parseThreeObjectFromFiles(files);
  const res = await buildImportedModel(parsed.scene, parsed.primaryFile.name, collectionId, parsed.animations);
  applyImportOptions(res.objects, options);
  return res;
}

export async function importModelFile(
  file: File,
  collectionId: string,
  options?: ModelImportOptions,
): Promise<{ objects: SceneObject[]; materials: MaterialData[]; textures: TextureAsset[]; actions: ActionData[] }> {
  return importModelFiles([file], collectionId, options);
}

export async function importModelOrDetectSkybox(
  fileOrFiles: File | File[],
  collectionId: string,
  options?: ModelImportOptions,
): Promise<ImportedModelOrSkybox> {
  const files = Array.isArray(fileOrFiles) ? fileOrFiles : [fileOrFiles];
  const primary = pickPrimaryModelFile(files);
  if (files.length === 1 && isSkyboxImageExtension(primary.name)) {
    const skybox = await importSkyboxFile(primary);
    return { kind: 'skybox', skybox };
  }
  const parsed = await parseThreeObjectFromFiles(files);
  parsed.scene.updateMatrixWorld(true);
  if (detectSkyboxModel(parsed.scene, primary.name)) {
    const skybox = await importSkyboxFile(primary);
    return { kind: 'skybox', skybox };
  }
  const res = await buildImportedModel(parsed.scene, primary.name, collectionId, parsed.animations);
  applyImportOptions(res.objects, options);
  return { kind: 'model', ...res };
}

export function transformOf(position: Vec3, rotation: Vec3, scale: Vec3): Transform {
  return { position, rotation, scale };
}
