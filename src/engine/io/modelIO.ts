import * as THREE from 'three';
import { createConfiguredGLTFLoader, isValidGltfBuffer } from './gltfHelpers';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type {
  ActionData, BoneData, ID, Keyframe, MaterialData, MeshData, Project,
  SceneObject, SkyboxData, TextureAsset, Track, Transform, Vec3,
} from '../../types';
import { baseObject, defaultMaterial, uid } from '../../lib/utils';
import { createFrameBudget, isCompactMobileDevice, yieldToMainThread } from '../../lib/asyncYield';
import { runWithImportProgress } from '../../store/importProgressStore';
import { bakeModelToEquirectangular360, loadEquirectangularTexture } from '../render/skyboxBaker';
import { detectImportUnitScale, uniformScaleForTargetHeight } from '../scene/worldUnits';

export const SUPPORTED_MODEL_ACCEPT = '.glb,.gltf,.obj,.mtl,.bin,.fbx,.stl,.dae,.ply,.3mf';
export const SUPPORTED_SKYBOX_ACCEPT = '.hdr,.exr,.png,.jpg,.jpeg,.webp,.glb,.gltf,.fbx,.obj,.dae,.stl,.ply,.3mf';

export interface ModelImportOptions {
  unitScale?: number;
  autoNormalizeScale?: boolean;
  targetHeightMeters?: number;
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
  suggestedUnitLabel: string;
  detectedUnitReason: string | null;
  isHumanoid: boolean;
  humanoidGender: 'male' | 'female' | null;
}

const IMAGE_SKYBOX_EXTS = new Set(['hdr', 'exr', 'png', 'jpg', 'jpeg', 'webp']);
// Only explicit skybox/environment-shell identifiers (never generic words like "sky", "atmosphere", "water", "terrain").
const SKYBOX_NAME_RE = /(sky[-_\s]?box|sky[-_\s]?dome|sky[-_\s]?sphere|sky[-_\s]?map|sky[-_\s]?env|env[-_\s]?dome|env[-_\s]?sphere|background[-_\s]?dome|world[-_\s]?sky|dome[-_\s]?sky|cube[-_\s]?map|hdri[-_\s]?dome|equirect(?:angular)?[-_\s]?(?:sky|dome|sphere|map)?)/i;

export function isSkyboxImageExtension(filename: string): boolean {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return IMAGE_SKYBOX_EXTS.has(ext);
}

/**
 * Classifies whether a 3D model is explicitly dedicated to being a Skybox/Skydome shell.
 * Used exclusively by the Skybox importer to reject ordinary 3D assets (water, trees,
 * terrains, characters, buildings, props).
 */
export function detectSkyboxModel(rootNode: THREE.Object3D, filename: string): boolean {
  rootNode.updateMatrixWorld(true);

  let meshCount = 0;
  let hasRigOrCharacter = false;
  const filenameTokenHit = SKYBOX_NAME_RE.test(filename);
  let innerTokenHit = false;
  let backSideCount = 0;
  let enclosingUnlitCount = 0;
  let alphaTestCount = 0;
  const totalBox = new THREE.Box3();
  const meshBox = new THREE.Box3();
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();

  rootNode.traverse((node) => {
    if ((node as THREE.Bone).isBone || (node as THREE.SkinnedMesh).isSkinnedMesh) {
      hasRigOrCharacter = true;
      return;
    }
    if (node.name && SKYBOX_NAME_RE.test(node.name)) innerTokenHit = true;

    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    meshCount += 1;

    mesh.geometry.computeBoundingBox();
    if (mesh.geometry.boundingBox) {
      meshBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
      totalBox.union(meshBox);
    }

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    let hasBackSide = false;
    let hasDoubleSide = false;
    let hasUnlitOrEmissive = false;
    let hasAlphaTest = false;

    for (const mat of mats) {
      if (!mat) continue;
      if (mat.name && SKYBOX_NAME_RE.test(mat.name)) innerTokenHit = true;
      const std = mat as any;
      if (Number(std?.alphaTest ?? 0) > 0) hasAlphaTest = true;
      if (mat.side === THREE.BackSide) hasBackSide = true;
      else if (mat.side === THREE.DoubleSide) hasDoubleSide = true;
      if (mat.type === 'MeshBasicMaterial') hasUnlitOrEmissive = true;
      if (std?.emissiveMap && (!std?.map || (std.color && std.color.getHex() === 0))) {
        hasUnlitOrEmissive = true;
      }
    }

    if (hasAlphaTest) alphaTestCount += 1;
    if (hasBackSide) backSideCount += 1;
    if (hasBackSide || (hasDoubleSide && hasUnlitOrEmissive && !hasAlphaTest)) {
      enclosingUnlitCount += 1;
    }
  });

  if (meshCount === 0 || hasRigOrCharacter) return false;

  if (totalBox.isEmpty()) return false;
  totalBox.getSize(size);
  totalBox.getCenter(center);
  const maxDim = Math.max(size.x, size.y, size.z);
  const minDim = Math.min(size.x, size.y, size.z);
  if (maxDim <= 0) return false;

  const aspect = minDim / maxDim;
  const isFlatPlane = aspect < 0.2;

  // Explicit skybox/skydome/skysphere name: allow filename hit (if non-flat/non-rigged) or inner-node hit on compact shell
  if ((filenameTokenHit || (innerTokenHit && meshCount <= 6)) && !isFlatPlane) return true;

  // Unnamed dedicated skybox shell: few meshes, no cutout foliage, enclosing spherical/hemispherical/cubic volume,
  // centered around the origin, and either interior BackSide geometry or large unlit/emissive DoubleSide shell.
  if (meshCount <= 6 && alphaTestCount === 0 && aspect >= 0.4) {
    const centeredAroundOrigin = center.length() <= maxDim * 0.35;
    if (centeredAroundOrigin) {
      if (backSideCount === meshCount) return true;
      if (enclosingUnlitCount === meshCount && maxDim >= 10) return true;
    }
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
    if (IMAGE_SKYBOX_EXTS.has(ext)) {
      throw new Error(`Formato .${ext.toUpperCase()} não é um modelo 3D. Use "Importar skybox" para arquivos de ambiente/skybox.`);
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

function resolveSkyboxKind(filename: string): SkyboxData['kind'] {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'hdr') return 'hdr';
  if (ext === 'exr') return 'exr';
  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) return 'image';
  if (['glb', 'gltf', 'fbx', 'obj', 'dae', 'stl', 'ply', '3mf'].includes(ext)) return 'model';
  throw new Error(`Formato de skybox não suportado (.${ext}). Use HDR, EXR, PNG, JPG, WebP, GLB, glTF, FBX, OBJ, DAE, STL, PLY ou 3MF.`);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Falha ao ler arquivo de skybox.'));
    reader.readAsDataURL(file);
  });
}

export async function importSkyboxFiles(
  files: File[],
  options?: {
    skyTopColor?: string;
    skyBottomColor?: string;
    cubeSize?: number;
    width?: number;
  },
): Promise<SkyboxData> {
  if (!files.length) throw new Error('Nenhum arquivo de skybox selecionado.');
  const modelExts = new Set(['glb', 'gltf', 'fbx', 'obj', 'dae', 'stl', 'ply', '3mf']);
  const primary =
    files.find((f) => modelExts.has(f.name.split('.').pop()?.toLowerCase() ?? '')) ??
    files.find((f) => /^(hdr|exr|png|jpe?g|webp)$/i.test(f.name.split('.').pop() ?? '')) ??
    files[0];

  const ext = primary.name.split('.').pop()?.toLowerCase() ?? '';
  const kind = resolveSkyboxKind(primary.name);
  const dataUrl = await readFileAsDataUrl(primary);

  let bakedDataUrl: string | undefined;
  let bakedWidth: number | undefined;
  let bakedHeight: number | undefined;

  if (kind === 'model') {
    const parsed = await parseThreeObjectFromFiles(files);
    let hasMesh = false;
    parsed.scene.traverse((n) => {
      if ((n as THREE.Mesh).isMesh) hasMesh = true;
    });
    if (!hasMesh) {
      throw new Error('O arquivo 3D selecionado não contém geometria utilizável para gerar o Skybox 360°.');
    }
    try {
      const baked = await bakeModelToEquirectangular360(parsed.scene, {
        cubeSize: options?.cubeSize ?? 768,
        width: options?.width ?? 1536,
        quality: 0.93,
        skyTopColor: options?.skyTopColor,
        skyBottomColor: options?.skyBottomColor,
      });
      bakedDataUrl = baked.dataUrl;
      bakedWidth = baked.width;
      bakedHeight = baked.height;
    } catch {
      // Fallback: SceneRuntime will bake on-demand using the active WebGLRenderer or render live 3D geometry.
    }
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
    name: primary.name.replace(/\.[^.]+$/, '') || 'Skybox',
    format: ext,
    dataUrl,
    bakedDataUrl,
    bakedWidth,
    bakedHeight,
    rotation: 0,
    intensity: 1,
    blur: 0,
    scale: 1,
  };
}

export async function importSkyboxFile(
  file: File,
  options?: {
    skyTopColor?: string;
    skyBottomColor?: string;
    cubeSize?: number;
    width?: number;
  },
): Promise<SkyboxData> {
  return importSkyboxFiles([file], options);
}

export async function loadSkyboxAsset(skybox: SkyboxData): Promise<{
  texture?: THREE.Texture;
  model?: THREE.Object3D;
}> {
  if (skybox.kind === 'model' && skybox.bakedDataUrl) {
    const tex = await loadEquirectangularTexture(skybox.bakedDataUrl);
    return { texture: tex };
  }
  if (skybox.kind === 'image') {
    const tex = await new Promise<THREE.Texture>((resolve, reject) => {
      new THREE.TextureLoader().load(skybox.dataUrl, resolve, undefined, () => reject(new Error('Falha ao carregar imagem de skybox.')));
    });
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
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

async function geometryToMeshData(
  geometry: THREE.BufferGeometry,
  start = 0,
  count = -1,
  skeleton?: THREE.Skeleton,
  boneIdMap?: Map<THREE.Bone, ID>,
): Promise<MeshData | null> {
  const pos = geometry.getAttribute('position');
  if (!pos) return null;
  const uv = geometry.getAttribute('uv') ?? geometry.getAttribute('uv1');
  const normal = geometry.getAttribute('normal');
  const tangent = geometry.getAttribute('tangent');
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
  const tangents: number[] = [];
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

  let maxColorChannel = 0;
  const vertex = (oldIndex: number): number => {
    const hit = remap.get(oldIndex);
    if (hit !== undefined) return hit;
    const next = positions.length / 3;
    remap.set(oldIndex, next);
    positions.push(pos.getX(oldIndex), pos.getY(oldIndex), pos.getZ(oldIndex));
    if (uv) uvs.push(uv.getX(oldIndex), uv.getY(oldIndex));
    if (normal) normals.push(normal.getX(oldIndex), normal.getY(oldIndex), normal.getZ(oldIndex));
    if (tangent) tangents.push(tangent.getX(oldIndex), tangent.getY(oldIndex), tangent.getZ(oldIndex), tangent.getW(oldIndex));
    if (color) {
      const cr = color.getX(oldIndex);
      const cg = color.getY(oldIndex);
      const cb = color.getZ(oldIndex);
      if (cr > maxColorChannel) maxColorChannel = cr;
      if (cg > maxColorChannel) maxColorChannel = cg;
      if (cb > maxColorChannel) maxColorChannel = cb;
      colors.push(cr, cg, cb);
    }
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

  const budget = createFrameBudget(10);
  let iter = 0;
  for (let i = begin; i + 2 < end; i += 3) {
    if ((++iter & 2047) === 0) await budget();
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
  if (tangents.length) data.tangents = tangents;
  if (colors.length && maxColorChannel > 0.015) data.colors = colors;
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

async function meshParts(
  geometry: THREE.BufferGeometry,
  skeleton?: THREE.Skeleton,
  boneIdMap?: Map<THREE.Bone, ID>,
): Promise<MeshPart[]> {
  const index = geometry.getIndex();
  const total = index ? index.count : geometry.getAttribute('position')?.count ?? 0;
  const groups = geometry.groups.length
    ? geometry.groups
    : [{ start: 0, count: total, materialIndex: 0 }];
  const parts: MeshPart[] = [];
  for (const group of groups) {
    const data = await geometryToMeshData(geometry, group.start, group.count, skeleton, boneIdMap);
    if (data) parts.push({ data, materialIndex: group.materialIndex ?? 0 });
  }
  return parts;
}

const MAX_IMPORT_TEX_DIM_DESKTOP = 2048;
const MAX_IMPORT_TEX_DIM_MOBILE = 1024;
const ORM_NAME_RE = /(^|[_\-. /\\])(orm|arm|mrao|occlusionroughnessmetallic)([_\-. /\\]|$)/i;

export function unpackOrmChannels(rgba: Uint8ClampedArray): {
  ao: Uint8ClampedArray;
  roughness: Uint8ClampedArray;
  metalness: Uint8ClampedArray;
} {
  const len = rgba.length;
  const ao = new Uint8ClampedArray(len);
  const roughness = new Uint8ClampedArray(len);
  const metalness = new Uint8ClampedArray(len);
  for (let i = 0; i < len; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    ao[i] = r; ao[i + 1] = r; ao[i + 2] = r; ao[i + 3] = 255;
    roughness[i] = g; roughness[i + 1] = g; roughness[i + 2] = g; roughness[i + 3] = 255;
    metalness[i] = b; metalness[i + 1] = b; metalness[i + 2] = b; metalness[i + 3] = 255;
  }
  return { ao, roughness, metalness };
}

function drawTextureToCanvas(tex: THREE.Texture): { canvas: HTMLCanvasElement; width: number; height: number } | null {
  const image = tex.image ?? (tex.source as any)?.data;
  if (!image) return null;
  const rawW = image.width || image.videoWidth || image.naturalWidth || 0;
  const rawH = image.height || image.videoHeight || image.naturalHeight || 0;
  if (!rawW || !rawH) return null;

  const maxDim = isCompactMobileDevice() ? MAX_IMPORT_TEX_DIM_MOBILE : MAX_IMPORT_TEX_DIM_DESKTOP;
  const scale = Math.min(1, maxDim / Math.max(rawW, rawH));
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
  return { canvas, width, height };
}

interface UnpackedOrmIds {
  aoId: string;
  roughnessId: string;
  metalnessId: string;
}

const ormCache = new WeakMap<THREE.Texture, UnpackedOrmIds>();

async function unpackOrmTextureAssets(
  tex: THREE.Texture,
  labelBase: string,
  textures: TextureAsset[],
): Promise<UnpackedOrmIds | null> {
  const hit = ormCache.get(tex);
  if (hit && textures.some((t) => t.id === hit.roughnessId)) return hit;
  try {
    const image = tex.image ?? (tex.source as any)?.data;
    if (!image) return null;
    if (typeof image.decode === 'function') await image.decode().catch(() => undefined);
    const drawn = drawTextureToCanvas(tex);
    if (!drawn) return null;
    const ctx = drawn.canvas.getContext('2d');
    if (!ctx) return null;
    const srcData = ctx.getImageData(0, 0, drawn.width, drawn.height).data;
    const channels = unpackOrmChannels(srcData);

    const encodeChannel = (buf: Uint8ClampedArray, suffix: string): string | null => {
      const chCanvas = document.createElement('canvas');
      chCanvas.width = drawn.width;
      chCanvas.height = drawn.height;
      const cctx = chCanvas.getContext('2d');
      if (!cctx) return null;
      const imgData = cctx.createImageData(drawn.width, drawn.height);
      imgData.data.set(buf);
      cctx.putImageData(imgData, 0, 0);
      const dataUrl = chCanvas.toDataURL('image/jpeg', 0.88);
      if (!dataUrl || dataUrl === 'data:,') return null;
      const asset: TextureAsset = {
        id: uid('tex_'),
        name: `${tex.name || labelBase} · ${suffix}`,
        dataUrl,
        width: drawn.width,
        height: drawn.height,
        flipY: tex.flipY !== false,
      };
      textures.push(asset);
      return asset.id;
    };

    const aoId = encodeChannel(channels.ao, 'AO');
    const roughnessId = encodeChannel(channels.roughness, 'Roughness');
    const metalnessId = encodeChannel(channels.metalness, 'Metalness');
    if (!aoId || !roughnessId || !metalnessId) return null;
    const ids: UnpackedOrmIds = { aoId, roughnessId, metalnessId };
    ormCache.set(tex, ids);
    return ids;
  } catch {
    return null;
  }
}

function isOrmTextureCandidate(std: any, tex: THREE.Texture | undefined): boolean {
  if (!tex) return false;
  const srcName = String(tex.name || (tex.image as any)?.src || '');
  if (ORM_NAME_RE.test(srcName)) return true;
  if (std?.roughnessMap && std?.metalnessMap) {
    if (std.roughnessMap === std.metalnessMap) return true;
    if (std.roughnessMap.image && std.roughnessMap.image === std.metalnessMap.image) return true;
  }
  if (std?.aoMap && std?.roughnessMap) {
    if (std.aoMap === std.roughnessMap) return true;
    if (std.aoMap.image && std.aoMap.image === std.roughnessMap.image) return true;
  }
  return false;
}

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
    const drawn = drawTextureToCanvas(tex);
    if (!drawn) return null;
    const { canvas, width, height } = drawn;

    const usePng = canvasHasAlpha(canvas);
    const dataUrl = usePng ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.88);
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
    const std = src as THREE.MeshPhysicalMaterial | undefined;
    const mat = defaultMaterial(src?.name ? `Importado · ${src.name}` : `Importado · ${meshName}`);
    if (std?.color) mat.color = `#${std.color.getHexString()}`;
    if (std && Number.isFinite(std.roughness)) mat.roughness = Math.max(0.04, std.roughness);
    if (std && Number.isFinite(std.metalness)) mat.metallic = std.metalness;
    if (std?.emissive) mat.emissive = `#${std.emissive.getHexString()}`;
    if (std && Number.isFinite(std.emissiveIntensity)) mat.emissiveIntensity = std.emissiveIntensity;
    if (std && Number.isFinite(std.opacity)) {
      mat.opacity = (!std.transparent && std.opacity <= 0.001) ? 1 : std.opacity;
    }
    if (std) {
      const alphaTest = Number((std as any).alphaTest ?? 0);
      mat.transparent = Boolean(std.transparent || mat.opacity < 0.995 || ((std as any).alphaMap && alphaTest <= 0));
      mat.doubleSided = std.side === THREE.DoubleSide || alphaTest > 0;
      mat.flatShading = Boolean(std.flatShading);
      mat.wireframe = false;
      if (alphaTest > 0) mat.alphaTest = Math.min(0.95, alphaTest);

      // Physical PBR extensions (UE5 / glTF 2.0 extensions)
      if (Number.isFinite((std as any).clearcoat) && (std as any).clearcoat > 0) {
        mat.clearcoat = THREE.MathUtils.clamp((std as any).clearcoat, 0, 1);
        mat.clearcoatRoughness = Number.isFinite((std as any).clearcoatRoughness)
          ? THREE.MathUtils.clamp((std as any).clearcoatRoughness, 0, 1)
          : 0.1;
      }
      if (Number.isFinite((std as any).transmission) && (std as any).transmission > 0) {
        mat.transmission = THREE.MathUtils.clamp((std as any).transmission, 0, 1);
      }
      if (Number.isFinite((std as any).ior) && Math.abs((std as any).ior - 1.5) > 0.005) {
        mat.ior = THREE.MathUtils.clamp((std as any).ior, 1, 2.6);
      }
      if (Number.isFinite((std as any).thickness) && (std as any).thickness > 0) {
        mat.thickness = Math.max(0, Math.min(10, (std as any).thickness));
      }
      if (Number.isFinite((std as any).sheen) && (std as any).sheen > 0) {
        mat.sheen = THREE.MathUtils.clamp((std as any).sheen, 0, 1);
        if (Number.isFinite((std as any).sheenRoughness)) {
          mat.sheenRoughness = THREE.MathUtils.clamp((std as any).sheenRoughness, 0, 1);
        }
        if ((std as any).sheenColor) {
          mat.sheenColor = `#${(std as any).sheenColor.getHexString()}`;
        }
      }
      if (Number.isFinite((std as any).anisotropy) && (std as any).anisotropy > 0) {
        mat.anisotropy = THREE.MathUtils.clamp((std as any).anisotropy, 0, 1);
      }
      if (Number.isFinite((std as any).iridescence) && (std as any).iridescence > 0) {
        mat.iridescence = THREE.MathUtils.clamp((std as any).iridescence, 0, 1);
      }
      if (Number.isFinite((std as any).specularIntensity) && Math.abs((std as any).specularIntensity - 1) > 0.005) {
        mat.specularIntensity = THREE.MathUtils.clamp((std as any).specularIntensity, 0, 2);
      }
      if (Number.isFinite((std as any).envMapIntensity)) {
        mat.envMapIntensity = THREE.MathUtils.clamp((std as any).envMapIntensity, 0, 4);
      }
      if (Number.isFinite((std as any).bumpScale)) {
        mat.bumpScale = Math.max(0, Math.min(2, (std as any).bumpScale));
      }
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
    mat.bumpTextureId = await textureAsset((std as any)?.bumpMap, `${meshName} · bump`, textures, textureCache);

    const roughMap = (std as any)?.roughnessMap as THREE.Texture | undefined;
    const metalMap = (std as any)?.metalnessMap as THREE.Texture | undefined;
    const aoMap = (std as any)?.aoMap as THREE.Texture | undefined;
    const ormSource = isOrmTextureCandidate(std, roughMap)
      ? roughMap
      : isOrmTextureCandidate(std, metalMap)
        ? metalMap
        : isOrmTextureCandidate(std, aoMap)
          ? aoMap
          : undefined;

    if (ormSource) {
      const unpacked = await unpackOrmTextureAssets(ormSource, `${meshName} · ORM`, textures);
      if (unpacked) {
        mat.aoTextureId = unpacked.aoId;
        mat.roughnessTextureId = unpacked.roughnessId;
        mat.metalnessTextureId = unpacked.metalnessId;
      }
    }

    if (!mat.roughnessTextureId) {
      mat.roughnessTextureId = await textureAsset(roughMap, `${meshName} · roughness`, textures, textureCache);
    }
    if (!mat.metalnessTextureId) {
      mat.metalnessTextureId = await textureAsset(metalMap, `${meshName} · metalness`, textures, textureCache);
    }
    if (!mat.aoTextureId) {
      mat.aoTextureId = await textureAsset(aoMap, `${meshName} · ao`, textures, textureCache);
    }

    mat.emissiveTextureId = await textureAsset((std as any)?.emissiveMap, `${meshName} · emissive`, textures, textureCache);
    mat.alphaTextureId = await textureAsset((std as any)?.alphaMap, `${meshName} · alpha`, textures, textureCache);
    if (mat.alphaTextureId && !(mat.alphaTest && mat.alphaTest > 0)) mat.transparent = true;
    mat.normalScale = Math.min(2.0, Math.max(0, (std as any)?.normalScale?.x ?? 1));
    mat.vertexColors = forceVertexColors;
    if (mat.textureId && (mat.vertexColors || mat.color === '#000000')) mat.color = '#ffffff';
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
  boneRestById: Map<ID, { pos: THREE.Vector3; quat: THREE.Quaternion; scale: THREE.Vector3 }>;
} {
  armRoot.updateMatrixWorld(true);
  const armInvWorld = Math.abs(armRoot.matrixWorld.determinant()) > 1e-10
    ? armRoot.matrixWorld.clone().invert()
    : new THREE.Matrix4();
  const boneIdByBone = new Map<THREE.Bone, ID>();
  for (const b of bonesList) boneIdByBone.set(b, uid('bone_'));

  const boneDataById = new Map<ID, BoneData>();
  const boneRestById = new Map<ID, { pos: THREE.Vector3; quat: THREE.Quaternion; scale: THREE.Vector3 }>();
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

    // Compute exact local rest position, quaternion & scale relative to parent bone or armRoot
    let restPosVec: THREE.Vector3;
    let restQuatVal: THREE.Quaternion;
    let restScaleVec: THREE.Vector3;
    if (parentBone) {
      restPosVec = b.position.clone();
      restQuatVal = b.quaternion.clone().normalize();
      restScaleVec = b.scale.clone();
    } else {
      const relMat = armInvWorld.clone().multiply(b.matrixWorld);
      restPosVec = new THREE.Vector3();
      restQuatVal = new THREE.Quaternion();
      restScaleVec = new THREE.Vector3();
      relMat.decompose(restPosVec, restQuatVal, restScaleVec);
      restQuatVal.normalize();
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
      restLocalPos: [restPosVec.x, restPosVec.y, restPosVec.z],
      restLocalQuat: [restQuatVal.x, restQuatVal.y, restQuatVal.z, restQuatVal.w],
      restLocalScale: [restScaleVec.x, restScaleVec.y, restScaleVec.z],
      restWorldInv: [...restWorldInv],
    };
    bones.push(boneData);
    boneDataById.set(id, boneData);
    // For root bones, keep raw local rest as well when animation track targets bone directly
    boneRestById.set(id, {
      pos: b.position.clone(),
      quat: restQuatVal.clone(),
      scale: b.scale.clone(),
    });
  }

  const armObj: SceneObject = {
    ...baseObject('armature', `${name} · Armadura`, collectionId),
    transform: localTransform(armRoot),
    visible: armRoot.visible !== false,
    armature: { bones, pose: {}, display: 'octahedral' },
    physics: { enabled: false, mass: 1, gravity: false, isStatic: false },
  };
  return { armObj, boneIdByBone, boneDataById, boneRestById };
}

export function nodeLookupCandidates(rawNode: string): string[] {
  const out: string[] = [];
  const push = (s: string | undefined) => {
    if (!s) return;
    const t = s.trim();
    if (!t) return;
    if (!out.includes(t)) out.push(t);
    const low = t.toLowerCase();
    if (!out.includes(low)) out.push(low);
  };
  push(rawNode);
  push(THREE.PropertyBinding.sanitizeNodeName(rawNode));
  const slashTail = rawNode.split('/').pop();
  push(slashTail);
  const pipeTail = (slashTail ?? rawNode).split('|').pop();
  push(pipeTail);
  const dotTail = (pipeTail ?? rawNode).split('.').pop();
  if (dotTail && dotTail !== pipeTail && !/^\d+$/.test(dotTail)) push(dotTail);
  const colonTail = (pipeTail ?? rawNode).split(':').pop();
  push(colonTail);
  // Strip common Unreal Engine / Mixamo / Blender exporter prefixes & numeric suffixes
  for (const cand of [pipeTail, colonTail, dotTail]) {
    if (!cand) continue;
    const sanitized = THREE.PropertyBinding.sanitizeNodeName(cand);
    push(sanitized);
    const noPrefix = cand.replace(/^(SK_|SKM_|SM_|Armature\||Root\||Character\d*_|mixamorig\d*[:_])/i, '');
    if (noPrefix !== cand) {
      push(noPrefix);
      push(THREE.PropertyBinding.sanitizeNodeName(noPrefix));
    }
    const noNumericSuffix = noPrefix.replace(/\.\d+$/, '');
    if (noNumericSuffix !== noPrefix) push(noNumericSuffix);
  }
  return out;
}

function registerLookupKeys<T>(map: Map<string, T>, rawName: string, value: T, uuid?: string) {
  if (rawName) {
    for (const key of nodeLookupCandidates(rawName)) {
      if (!map.has(key)) map.set(key, value);
    }
  }
  if (uuid && !map.has(uuid)) map.set(uuid, value);
}

function resolveLookup<T>(map: Map<string, T>, rawNode: string): T | undefined {
  for (const key of nodeLookupCandidates(rawNode)) {
    const hit = map.get(key);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

function sampleIndices(length: number, maxKeys = 600): number[] {
  if (length <= 0) return [];
  if (length <= maxKeys) {
    return Array.from({ length }, (_, i) => i);
  }
  const step = Math.ceil(length / maxKeys);
  const idxs: number[] = [];
  for (let i = 0; i < length; i += step) idxs.push(i);
  if (idxs[idxs.length - 1] !== length - 1) idxs.push(length - 1);
  return idxs;
}

function buildActionsFromClips(
  clips: THREE.AnimationClip[],
  nodeNameToObjectId: Map<string, ID>,
  boneNameLookup: Map<string, { armatureId: ID; boneId: ID; restPos: THREE.Vector3; restQuat: THREE.Quaternion; rawLocalQuat: THREE.Quaternion; isRoot: boolean; restScale: THREE.Vector3 }>,
  fps = 30,
): ActionData[] {
  const actions: ActionData[] = [];
  for (const clip of clips) {
    const tracks: Track[] = [];
    let maxFrame = Math.max(1, Math.round(clip.duration * fps));
    const seenTrackKey = new Set<string>();

    for (const kt of clip.tracks) {
      const dotIdx = kt.name.lastIndexOf('.');
      if (dotIdx <= 0) continue;
      let rawNode = kt.name.slice(0, dotIdx);
      let prop = kt.name.slice(dotIdx + 1);
      // Handle indexed properties like morphTargetInfluences[0] or .quaternion[x]
      const bracketIdx = prop.indexOf('[');
      if (bracketIdx >= 0) prop = prop.slice(0, bracketIdx);
      // Handle Three.js PropertyBinding node paths like ".bones[Hips]"
      const boneBracketMatch = /^(.+?)\.bones\[([^\]]+)\]$/.exec(rawNode);
      if (boneBracketMatch) rawNode = boneBracketMatch[2];

      const boneMatch = resolveLookup(boneNameLookup, rawNode);
      if (boneMatch) {
        const times = kt.times;
        const vals = kt.values;
        const idxs = sampleIndices(times.length);

        if (prop === 'quaternion' && vals.length >= 4) {
          const trackPath = `bone.${boneMatch.boneId}.rotation`;
          const tk = `${boneMatch.armatureId}:${trackPath}`;
          if (seenTrackKey.has(tk)) continue;
          seenTrackKey.add(tk);
          // Compare animation keyframe quaternion against matching bone local rest quaternion
          const baseRest = boneMatch.isRoot ? boneMatch.rawLocalQuat : boneMatch.restQuat;
          const invRest = baseRest.clone().invert();
          const keys: Keyframe[] = [];
          const q = new THREE.Quaternion();
          const e = new THREE.Euler();
          let lastFrame = -1;
          for (const i of idxs) {
            const frame = Math.max(0, Math.round(times[i] * fps));
            if (frame === lastFrame && i !== idxs[idxs.length - 1]) continue;
            lastFrame = frame;
            if (frame > maxFrame) maxFrame = frame;
            q.set(vals[i * 4], vals[i * 4 + 1], vals[i * 4 + 2], vals[i * 4 + 3]);
            if (q.lengthSq() < 1e-10) continue;
            q.normalize();
            const deltaQ = invRest.clone().multiply(q);
            e.setFromQuaternion(deltaQ, 'XYZ');
            keys.push({ id: uid('key_'), frame, value: [e.x, e.y, e.z], interp: 'linear', handleIn: [0, 0], handleOut: [0, 0] });
          }
          if (keys.length) tracks.push({ id: uid('trk_'), targetId: boneMatch.armatureId, path: trackPath, keys });
          continue;
        }

        if (prop === 'position' && vals.length >= 3) {
          const trackPath = `bone.${boneMatch.boneId}.position`;
          const tk = `${boneMatch.armatureId}:${trackPath}`;
          if (seenTrackKey.has(tk)) continue;
          seenTrackKey.add(tk);
          const keys: Keyframe[] = [];
          let lastFrame = -1;
          for (const i of idxs) {
            const frame = Math.max(0, Math.round(times[i] * fps));
            if (frame === lastFrame && i !== idxs[idxs.length - 1]) continue;
            lastFrame = frame;
            if (frame > maxFrame) maxFrame = frame;
            const dx = vals[i * 3] - boneMatch.restPos.x;
            const dy = vals[i * 3 + 1] - boneMatch.restPos.y;
            const dz = vals[i * 3 + 2] - boneMatch.restPos.z;
            keys.push({ id: uid('key_'), frame, value: [dx, dy, dz], interp: 'linear', handleIn: [0, 0], handleOut: [0, 0] });
          }
          if (keys.length) tracks.push({ id: uid('trk_'), targetId: boneMatch.armatureId, path: trackPath, keys });
          continue;
        }

        if (prop === 'scale' && vals.length >= 3) {
          const trackPath = `bone.${boneMatch.boneId}.scale`;
          const tk = `${boneMatch.armatureId}:${trackPath}`;
          if (seenTrackKey.has(tk)) continue;
          seenTrackKey.add(tk);
          const keys: Keyframe[] = [];
          let lastFrame = -1;
          for (const i of idxs) {
            const frame = Math.max(0, Math.round(times[i] * fps));
            if (frame === lastFrame && i !== idxs[idxs.length - 1]) continue;
            lastFrame = frame;
            if (frame > maxFrame) maxFrame = frame;
            const sx = boneMatch.restScale.x ? vals[i * 3] / boneMatch.restScale.x : vals[i * 3];
            const sy = boneMatch.restScale.y ? vals[i * 3 + 1] / boneMatch.restScale.y : vals[i * 3 + 1];
            const sz = boneMatch.restScale.z ? vals[i * 3 + 2] / boneMatch.restScale.z : vals[i * 3 + 2];
            keys.push({ id: uid('key_'), frame, value: [sx, sy, sz], interp: 'linear', handleIn: [0, 0], handleOut: [0, 0] });
          }
          if (keys.length) tracks.push({ id: uid('trk_'), targetId: boneMatch.armatureId, path: trackPath, keys });
          continue;
        }
      }

      const objId = resolveLookup(nodeNameToObjectId, rawNode);
      if (!objId) continue;
      const times = kt.times;
      const vals = kt.values;
      const idxs = sampleIndices(times.length);
      if ((prop === 'position' || prop === 'scale') && vals.length >= 3) {
        const tk = `${objId}:${prop}`;
        if (seenTrackKey.has(tk)) continue;
        seenTrackKey.add(tk);
        const keys: Keyframe[] = [];
        let lastFrame = -1;
        for (const i of idxs) {
          const frame = Math.max(0, Math.round(times[i] * fps));
          if (frame === lastFrame && i !== idxs[idxs.length - 1]) continue;
          lastFrame = frame;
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
      } else if (prop === 'quaternion' && vals.length >= 4) {
        const tk = `${objId}:rotation`;
        if (seenTrackKey.has(tk)) continue;
        seenTrackKey.add(tk);
        const keys: Keyframe[] = [];
        const q = new THREE.Quaternion();
        const e = new THREE.Euler();
        let lastFrame = -1;
        for (const i of idxs) {
          const frame = Math.max(0, Math.round(times[i] * fps));
          if (frame === lastFrame && i !== idxs[idxs.length - 1]) continue;
          lastFrame = frame;
          if (frame > maxFrame) maxFrame = frame;
          q.set(vals[i * 4], vals[i * 4 + 1], vals[i * 4 + 2], vals[i * 4 + 3]);
          if (q.lengthSq() < 1e-10) continue;
          q.normalize();
          e.setFromQuaternion(q, 'XYZ');
          keys.push({ id: uid('key_'), frame, value: [e.x, e.y, e.z], interp: 'linear', handleIn: [0, 0], handleOut: [0, 0] });
        }
        if (keys.length) tracks.push({ id: uid('trk_'), targetId: objId, path: 'rotation', keys });
      } else if (prop === 'rotation' && vals.length >= 3) {
        const tk = `${objId}:rotation`;
        if (seenTrackKey.has(tk)) continue;
        seenTrackKey.add(tk);
        const keys: Keyframe[] = [];
        let lastFrame = -1;
        for (const i of idxs) {
          const frame = Math.max(0, Math.round(times[i] * fps));
          if (frame === lastFrame && i !== idxs[idxs.length - 1]) continue;
          lastFrame = frame;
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

  // Collect all bones and skinned meshes to construct faithful Armature hierarchies (supports multi-skeleton files)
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
  const boneArmatureByBone = new Map<THREE.Bone, { armObj: SceneObject; invWorld: THREE.Matrix4 }>();
  const armInfoByParentNode = new Map<THREE.Object3D, { armObj: SceneObject; invWorld: THREE.Matrix4 }>();
  const armAncestorNodes = new Set<THREE.Object3D>();
  const boneNameLookup = new Map<string, { armatureId: ID; boneId: ID; restPos: THREE.Vector3; restQuat: THREE.Quaternion; rawLocalQuat: THREE.Quaternion; isRoot: boolean; restScale: THREE.Vector3 }>();
  const armaturesCreated: SceneObject[] = [];

  if (allBonesSet.size > 0) {
    // Group bones by root bone so multi-armature files keep separate skeletons cleanly
    const rootBones = [...allBonesSet].filter((b) => !b.parent || !allBonesSet.has(b.parent as THREE.Bone));
    const boneGroups = new Map<THREE.Object3D, THREE.Bone[]>();
    for (const rb of rootBones) {
      const parentKey = rb.parent && rb.parent !== root ? rb.parent : rootNode;
      const group: THREE.Bone[] = [];
      const stack: THREE.Object3D[] = [rb];
      while (stack.length) {
        const cur = stack.pop()!;
        if ((cur as THREE.Bone).isBone && allBonesSet.has(cur as THREE.Bone)) {
          group.push(cur as THREE.Bone);
        }
        for (const ch of cur.children) {
          if ((ch as THREE.Bone).isBone) stack.push(ch);
        }
      }
      const existing = boneGroups.get(parentKey) ?? [];
      for (const gb of group) {
        if (!existing.includes(gb)) existing.push(gb);
      }
      boneGroups.set(parentKey, existing);
    }

    let armIdx = 0;
    for (const [armParentNode, groupBones] of boneGroups) {
      armIdx++;
      const label = boneGroups.size > 1 ? `${name} · Rig ${armIdx}` : name;
      const armExtracted = extractArmatureForNode(armParentNode, groupBones, label, collectionId);
      const armObj = armExtracted.armObj;
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      armParentNode.matrixWorld.decompose(pos, quat, scale);
      const e = new THREE.Euler().setFromQuaternion(quat, 'XYZ');
      armObj.transform = {
        position: [pos.x, pos.y, pos.z],
        rotation: [e.x, e.y, e.z],
        scale: [scale.x, scale.y, scale.z],
      };
      armObj.parentId = null;
      const invWorld = Math.abs(armParentNode.matrixWorld.determinant()) > 1e-10
        ? armParentNode.matrixWorld.clone().invert()
        : new THREE.Matrix4();
      objects.push(armObj);
      armaturesCreated.push(armObj);
      armInfoByParentNode.set(armParentNode, { armObj, invWorld });
      // Track armParentNode and every ancestor up to rootNode so their transforms are never
      // applied a second time (scale²) under armObj, which already encodes matrixWorld.
      let anc: THREE.Object3D | null = armParentNode;
      while (anc) {
        armAncestorNodes.add(anc);
        if (anc === rootNode) break;
        anc = anc.parent;
      }
      for (const [b, id] of armExtracted.boneIdByBone) {
        boneIdByBone.set(b, id);
        boneArmatureByBone.set(b, { armObj, invWorld });
        const bd = armExtracted.boneDataById.get(id)!;
        const restInfo = armExtracted.boneRestById.get(id)!;
        const isRoot = !b.parent || !allBonesSet.has(b.parent as THREE.Bone);
        registerLookupKeys(
          boneNameLookup,
          b.name || bd.name,
          {
            armatureId: armObj.id,
            boneId: id,
            restPos: restInfo.pos,
            restQuat: restInfo.quat,
            rawLocalQuat: b.quaternion.clone().normalize(),
            isRoot,
            restScale: restInfo.scale,
          },
          b.uuid,
        );
      }
    }
  }
  const primaryArmature = armaturesCreated[0] ?? null;
  const primaryArmInfo = primaryArmature
    ? ([...armInfoByParentNode.values()].find((v) => v.armObj === primaryArmature) ?? { armObj: primaryArmature, invWorld: new THREE.Matrix4() })
    : null;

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
    registerLookupKeys(nodeNameToObjectId, node.name, obj.id, node.uuid);
    return obj;
  };

  const resolveSkinnedArmature = (sm: THREE.SkinnedMesh): { armObj: SceneObject; invWorld: THREE.Matrix4 } | null => {
    if (!sm.skeleton) return null;
    for (const b of sm.skeleton.bones) {
      const hit = boneArmatureByBone.get(b);
      if (hit) return hit;
    }
    return primaryArmature
      ? { armObj: primaryArmature, invWorld: new THREE.Matrix4() }
      : null;
  };

  const walk = async (
    node: THREE.Object3D,
    parentId: ID | null,
    isRoot: boolean,
    boneAttach?: { armatureId: ID; boneId: ID },
    directUnderArmInfo?: { armObj: SceneObject; invWorld: THREE.Matrix4 } | null,
  ) => {
    if ((node as THREE.Bone).isBone) {
      const thisBoneId = boneIdByBone.get(node as THREE.Bone);
      const thisArm = boneArmatureByBone.get(node as THREE.Bone)?.armObj ?? primaryArmature;
      const nextAttach = thisBoneId && thisArm
        ? { armatureId: thisArm.id, boneId: thisBoneId }
        : boneAttach;
      for (const child of node.children) {
        await walk(child, thisArm?.id ?? parentId, false, nextAttach, null);
      }
      return;
    }

    const thisArmInfo = armInfoByParentNode.get(node) ?? directUnderArmInfo ?? primaryArmInfo;
    const isSkippedArmAncestor = armAncestorNodes.has(node);

    const mesh = node as THREE.Mesh;
    const sm = node as THREE.SkinnedMesh;
    const hasMesh = Boolean(mesh.isMesh && mesh.geometry);
    const skinnedTarget = sm.isSkinnedMesh && sm.skeleton ? resolveSkinnedArmature(sm) : null;
    const isSkinned = Boolean(skinnedTarget);

    let transform = localTransform(node);
    let effectiveParentId = parentId;

    if (isSkinned && skinnedTarget) {
      const rel = skinnedTarget.invWorld.clone().multiply(node.matrixWorld);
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
      effectiveParentId = skinnedTarget.armObj.id;
    } else if (!boneAttach && directUnderArmInfo && isSkippedArmAncestor && hasMesh) {
      // Non-skinned mesh that itself was an armature ancestor node: compute exact relative matrix
      const rel = directUnderArmInfo.invWorld.clone().multiply(node.matrixWorld);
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
      effectiveParentId = directUnderArmInfo.armObj.id;
    } else if (!boneAttach && directUnderArmInfo && node.parent && armAncestorNodes.has(node.parent) && !isSkippedArmAncestor) {
      // Direct child of a skipped armature ancestor: keep exact world placement relative to armObj
      // so root scale (e.g. 0.01 or 100) is never multiplied twice.
      const rel = directUnderArmInfo.invWorld.clone().multiply(node.matrixWorld);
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
      effectiveParentId = directUnderArmInfo.armObj.id;
    }

    let nodeId = effectiveParentId;
    let passDirectArmInfo: { armObj: SceneObject; invWorld: THREE.Matrix4 } | null = null;

    if (hasMesh) {
      // Align SkinnedMesh geometry to mesh.matrixWorld when bindMatrix diverges (prevents exploded rest poses).
      let sourceGeo = mesh.geometry;
      let disposeTempGeo = false;
      if (isSkinned && sm.bindMatrix && sm.matrixWorld) {
        const mwDet = sm.matrixWorld.determinant();
        if (Math.abs(mwDet) > 1e-10) {
          const bindDelta = sm.matrixWorld.clone().invert().multiply(sm.bindMatrix);
          const be = bindDelta.elements;
          const isIdent =
            Math.abs(be[0] - 1) < 1e-4 && Math.abs(be[5] - 1) < 1e-4 && Math.abs(be[10] - 1) < 1e-4 &&
            Math.abs(be[12]) < 1e-4 && Math.abs(be[13]) < 1e-4 && Math.abs(be[14]) < 1e-4 &&
            Math.abs(be[1]) < 1e-4 && Math.abs(be[2]) < 1e-4 && Math.abs(be[4]) < 1e-4 &&
            Math.abs(be[6]) < 1e-4 && Math.abs(be[8]) < 1e-4 && Math.abs(be[9]) < 1e-4;
          if (!isIdent) {
            sourceGeo = mesh.geometry.clone();
            sourceGeo.applyMatrix4(bindDelta);
            disposeTempGeo = true;
          }
        }
      }
      const parts = await meshParts(
        sourceGeo,
        isSkinned ? sm.skeleton : undefined,
        isSkinned ? boneIdByBone : undefined,
      );
      if (disposeTempGeo) sourceGeo.dispose();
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
            skin: isSkinned && skinnedTarget ? { armatureId: skinnedTarget.armObj.id, influences: 4 } : undefined,
            boneAttachment: !isSkinned && boneAttach ? { ...boneAttach } : undefined,
          };
          objects.push(obj);
          nodeId = obj.id;
          nodeToObjectId.set(node, obj.id);
          registerLookupKeys(nodeNameToObjectId, node.name, obj.id, node.uuid);
        } else {
          const parent = makeEmpty(node, effectiveParentId, transform);
          if (!isSkinned && boneAttach) parent.boneAttachment = { ...boneAttach };
          nodeId = parent.id;
          nodeToObjectId.set(node, parent.id);
          registerLookupKeys(nodeNameToObjectId, node.name, parent.id, node.uuid);
          for (let i = 0; i < parts.length; i++) {
            const part = parts[i];
            const src = sources[part.materialIndex] ?? sources[0];
            const partName = src?.name ? `${node.name || name} · ${src.name}` : `${node.name || name} · parte ${i + 1}`;
            const mat = await materialFromSource(src, partName, textures, textureCache, materialCache, Boolean(part.data.colors));
            if (!materials.includes(mat)) materials.push(mat);
            const obj: SceneObject = {
              ...baseObject('mesh', partName, collectionId),
              parentId: nodeId,
              transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
              visible: node.visible !== false,
              mesh: { ...part.data, primitive: 'custom', materialId: mat.id },
              modifiers: [],
              skin: isSkinned && skinnedTarget ? { armatureId: skinnedTarget.armObj.id, influences: 4 } : undefined,
            };
            objects.push(obj);
          }
        }
      }
    } else if (isSkippedArmAncestor && thisArmInfo) {
      // Skip wrapper creation; armObj already holds this ancestor's world transform.
      nodeId = thisArmInfo.armObj.id;
      passDirectArmInfo = thisArmInfo;
    } else if (!isIdentityTransform(transform) || node.children.length > 0 || (isRoot && !primaryArmature)) {
      if (primaryArmature && node.children.some((c) => allBonesSet.has(c as THREE.Bone))) {
        const boneChild = node.children.find((c) => allBonesSet.has(c as THREE.Bone)) as THREE.Bone | undefined;
        const foundArm = (boneChild && boneArmatureByBone.get(boneChild)) ?? primaryArmInfo;
        nodeId = foundArm?.armObj.id ?? primaryArmature.id;
        passDirectArmInfo = foundArm;
      } else {
        const parent = makeEmpty(node, effectiveParentId, transform);
        if (isRoot && !parent.name) parent.name = name;
        if (boneAttach) parent.boneAttachment = { ...boneAttach };
        nodeId = parent.id;
      }
    }

    const budget = createFrameBudget(10);
    for (const child of node.children) {
      await budget();
      await walk(child, nodeId, false, hasMesh || nodeId !== effectiveParentId ? undefined : boneAttach, passDirectArmInfo);
    }
  };

  const rootIsArmAncestor = armAncestorNodes.has(rootNode);
  await walk(
    rootNode,
    rootIsArmAncestor ? (primaryArmature?.id ?? null) : null,
    true,
    undefined,
    rootIsArmAncestor ? primaryArmInfo : null,
  );

  if (!objects.some((o) => o.kind === 'mesh')) throw new Error('Nenhuma malha encontrada no arquivo.');
  const actions = animations.length
    ? buildActionsFromClips(animations, nodeNameToObjectId, boneNameLookup)
    : [];
  return { objects, materials, textures, actions };
}

export function computeObjectsWorldBounds(objects: SceneObject[]): { min: Vec3; max: Vec3; center: Vec3; size: Vec3; hasGeometry: boolean } {
  const objById = new Map(objects.map((o) => [o.id, o]));
  const worldCache = new Map<string, THREE.Matrix4>();
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpScale = new THREE.Vector3();
  const tmpLocal = new THREE.Matrix4();
  let hasAny = false;

  const worldOf = (obj: SceneObject): THREE.Matrix4 => {
    const cached = worldCache.get(obj.id);
    if (cached) return cached;
    const chain: SceneObject[] = [];
    let cur: SceneObject | undefined = obj;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      if (worldCache.has(cur.id)) break;
      seen.add(cur.id);
      chain.unshift(cur);
      cur = cur.parentId ? objById.get(cur.parentId) : undefined;
    }
    const base = cur ? worldCache.get(cur.id) : undefined;
    const m = base ? base.clone() : new THREE.Matrix4();
    for (const o of chain) {
      tmpPos.set(o.transform.position[0], o.transform.position[1], o.transform.position[2]);
      tmpEuler.set(o.transform.rotation[0], o.transform.rotation[1], o.transform.rotation[2], 'XYZ');
      tmpQuat.setFromEuler(tmpEuler);
      tmpScale.set(o.transform.scale[0], o.transform.scale[1], o.transform.scale[2]);
      tmpLocal.compose(tmpPos, tmpQuat, tmpScale);
      m.multiply(tmpLocal);
      worldCache.set(o.id, m.clone());
    }
    return worldCache.get(obj.id) ?? m;
  };

  for (const obj of objects) {
    if (!obj.mesh?.positions.length) continue;
    // Skip bone-attached accessories whose world position depends on a posed bone
    if (obj.boneAttachment && objById.has(obj.boneAttachment.armatureId)) continue;
    const wm = worldOf(obj);
    const positions = obj.mesh.positions;
    for (let i = 0; i < positions.length; i += 3) {
      p.set(positions[i], positions[i + 1], positions[i + 2]).applyMatrix4(wm);
      box.expandByPoint(p);
      hasAny = true;
    }
  }
  if (!hasAny) {
    return { min: [0, 0, 0], max: [0, 0, 0], center: [0, 0, 0], size: [0, 0, 0], hasGeometry: false };
  }
  box.getCenter(tmpPos);
  box.getSize(tmpScale);
  return {
    min: [box.min.x, box.min.y, box.min.z],
    max: [box.max.x, box.max.y, box.max.z],
    center: [tmpPos.x, tmpPos.y, tmpPos.z],
    size: [tmpScale.x, tmpScale.y, tmpScale.z],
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

function scaleVec3InPlace(v: Vec3, s: number): Vec3 {
  return [v[0] * s, v[1] * s, v[2] * s];
}

function collectSubtreeIds(objects: SceneObject[], rootId: string): Set<string> {
  const included = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const o of objects) {
      if (included.has(o.id)) continue;
      if (
        (o.parentId && included.has(o.parentId))
        || (o.boneAttachment && included.has(o.boneAttachment.armatureId))
      ) {
        included.add(o.id);
        changed = true;
      }
    }
  }
  return included;
}

/**
 * Bakes uniform root scale + normalization `scaleFactor` directly into mesh vertices,
 * morph targets, child local positions, bone rest poses, inverse bind translations,
 * and animation translation tracks so imported roots always enter with `scale = [1, 1, 1]`.
 */
async function bakeUniformScaleIntoHierarchy(
  objects: SceneObject[],
  actions: ActionData[],
  scaleFactor: number,
): Promise<void> {
  const ids = new Set(objects.map((o) => o.id));
  const roots = objects.filter((o) => !o.parentId || !ids.has(o.parentId));
  const byId = new Map(objects.map((o) => [o.id, o]));
  const budget = createFrameBudget(10);

  for (const r of roots) {
    const [rx, ry, rz] = r.transform.scale;
    const absX = Math.abs(rx);
    const absY = Math.abs(ry);
    const absZ = Math.abs(rz);
    const maxR = Math.max(absX, absY, absZ, 1e-8);
    const isUniformPos =
      rx > 0 && ry > 0 && rz > 0
      && Math.abs(rx - ry) / maxR <= 0.02
      && Math.abs(rx - rz) / maxR <= 0.02;

    if (!isUniformPos) {
      // Preserve genuinely non-uniform root scales while still applying uniform normalization.
      if (Math.abs(scaleFactor - 1) > 1e-5) {
        r.transform.scale = [rx * scaleFactor, ry * scaleFactor, rz * scaleFactor];
        r.transform.position = scaleVec3InPlace(r.transform.position, scaleFactor);
      }
      continue;
    }

    const s = ((rx + ry + rz) / 3) * scaleFactor;
    const needBake = Math.abs(s - 1) > 1e-5 || Math.abs(rx - 1) > 1e-5 || Math.abs(ry - 1) > 1e-5 || Math.abs(rz - 1) > 1e-5;
    if (!needBake) continue;

    // Reset root scale to exact [1, 1, 1] and scale root world position by normalization factor.
    r.transform.scale = [1, 1, 1];
    if (Math.abs(scaleFactor - 1) > 1e-5) {
      r.transform.position = scaleVec3InPlace(r.transform.position, scaleFactor);
    }

    const subIds = collectSubtreeIds(objects, r.id);
    for (const id of subIds) {
      const o = byId.get(id);
      if (!o) continue;
      if (o.id !== r.id) {
        o.transform.position = scaleVec3InPlace(o.transform.position, s);
      }
      if (o.mesh?.positions.length) {
        const pos = o.mesh.positions;
        for (let i = 0; i < pos.length; i++) {
          pos[i] *= s;
          if ((i & 16383) === 0 && i > 0) await budget();
        }
      }
      if (o.armature?.bones?.length) {
        for (const b of o.armature.bones) {
          b.head = scaleVec3InPlace(b.head, s);
          b.tail = scaleVec3InPlace(b.tail, s);
          if (b.restLocalPos) b.restLocalPos = scaleVec3InPlace(b.restLocalPos, s);
          if (b.restWorldInv && b.restWorldInv.length === 16) {
            b.restWorldInv[12] *= s;
            b.restWorldInv[13] *= s;
            b.restWorldInv[14] *= s;
          }
        }
      }
    }

    // Keep imported animation tracks mathematically consistent with baked scale.
    if (actions.length) {
      const rootScaleAvg = (rx + ry + rz) / 3;
      const invRootScale = rootScaleAvg > 1e-8 ? 1 / rootScaleAvg : 1;
      for (const act of actions) {
        for (const trk of act.tracks) {
          if (!subIds.has(trk.targetId)) continue;
          if (trk.targetId === r.id && trk.path === 'position') {
            if (Math.abs(scaleFactor - 1) > 1e-5) {
              for (const k of trk.keys) {
                k.value = k.value.map((v) => v * scaleFactor);
              }
            }
          } else if (trk.targetId === r.id && trk.path === 'scale') {
            if (Math.abs(invRootScale - 1) > 1e-5) {
              for (const k of trk.keys) {
                k.value = k.value.map((v) => v * invRootScale);
              }
            }
          } else if (trk.path === 'position' || trk.path.endsWith('.position')) {
            if (Math.abs(s - 1) > 1e-5) {
              for (const k of trk.keys) {
                k.value = k.value.map((v) => v * s);
              }
            }
          }
        }
      }
    }
  }
}

async function applyImportOptions(
  objects: SceneObject[],
  options?: ModelImportOptions,
  sourceFormat = '',
  sourceFileName = '',
  actions: ActionData[] = [],
  materialNames: string[] = [],
): Promise<void> {
  const effective: ModelImportOptions = {
    unitScale: 1,
    autoNormalizeScale: false,
    placeOnFloor: false,
    ...options,
  };
  const requestedScale = typeof effective.unitScale === 'number' && Number.isFinite(effective.unitScale) && effective.unitScale > 0
    ? effective.unitScale
    : 1;
  let scaleFactor = requestedScale;
  const targetH = typeof effective.targetHeightMeters === 'number' && Number.isFinite(effective.targetHeightMeters) && effective.targetHeightMeters > 0
    ? effective.targetHeightMeters
    : 0;
  if (targetH > 0) {
    const bounds = computeImportedBounds(objects);
    if (bounds.size[1] > 1e-4) {
      scaleFactor = uniformScaleForTargetHeight(bounds.size[1], targetH);
    }
  } else if (effective.autoNormalizeScale === true) {
    const bounds = computeImportedBounds(objects);
    const boneNames: string[] = [];
    const extraNames: string[] = [...materialNames];
    for (const o of objects) {
      if (o.name) extraNames.push(o.name);
      if (o.armature?.bones?.length) {
        for (const b of o.armature.bones) boneNames.push(b.name);
      }
    }
    const detected = detectImportUnitScale(bounds.size, sourceFormat, boneNames.length, {
      boneNames,
      fileName: sourceFileName,
      extraNames,
    });
    if (detected.scale !== 1) {
      scaleFactor *= detected.scale;
    }
  }

  await bakeUniformScaleIntoHierarchy(objects, actions, scaleFactor);

  const ids = new Set(objects.map((o) => o.id));
  const roots = objects.filter((o) => !o.parentId || !ids.has(o.parentId));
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
  if (effective.placeOnFloor === true) {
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
  const extraNames: string[] = [];
  const box = new THREE.Box3();
  parsed.scene.traverse((n) => {
    objectCount += 1;
    if (n.name) extraNames.push(n.name);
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
      ms.forEach((mat) => {
        if (mat) {
          mats.add(mat.uuid);
          if (mat.name) extraNames.push(mat.name);
        }
      });
      box.expandByObject(m);
    }
  });
  const size = box.isEmpty() ? new THREE.Vector3(1, 1, 1) : box.getSize(new THREE.Vector3());
  const format = (parsed.primaryFile.name.split('.').pop() ?? '').toUpperCase();
  const boundsSize: Vec3 = [size.x, size.y, size.z];
  const boneNames = [...bones].map((b) => b.name);
  const detected = detectImportUnitScale(boundsSize, format, bones.size, {
    boneNames,
    fileName: parsed.primaryFile.name,
    extraNames,
  });
  return {
    primaryFileName: parsed.primaryFile.name,
    format,
    objectCount,
    meshCount,
    verts,
    faces,
    bones: bones.size,
    clips: parsed.animations.length,
    clipNames: parsed.animations.map((c, i) => c.name || `Clipe ${i + 1}`),
    materialCount: mats.size,
    boundsSize,
    recommendedScale: detected.scale,
    suggestedUnitLabel: detected.unitLabel,
    detectedUnitReason: detected.reason,
    isHumanoid: detected.isHumanoid,
    humanoidGender: detected.gender,
  };
}

export async function importParsedModel(
  scene: THREE.Object3D,
  fileName: string,
  collectionId: string,
  animations: THREE.AnimationClip[] = [],
  options?: ModelImportOptions,
): Promise<{ objects: SceneObject[]; materials: MaterialData[]; textures: TextureAsset[]; actions: ActionData[] }> {
  // Use SkeletonUtils.clone so SkinnedMesh skeletons remain bound to cloned bones
  await yieldToMainThread();
  const cloned = SkeletonUtils.clone(scene);
  const res = await buildImportedModel(cloned, fileName, collectionId, animations);
  const ext = fileName.split('.').pop() ?? '';
  await applyImportOptions(res.objects, options, ext, fileName, res.actions, res.materials.map((m) => m.name));
  return res;
}

export async function importModelFiles(
  files: File[],
  collectionId: string,
  options?: ModelImportOptions,
): Promise<{ objects: SceneObject[]; materials: MaterialData[]; textures: TextureAsset[]; actions: ActionData[] }> {
  if (!files.length) throw new Error('Nenhum arquivo selecionado.');
  return runWithImportProgress('Importando modelo 3D', async (report) => {
    const label = files[0]?.name || 'modelo';
    report(`Decodificando ${label}…`, 20);
    await yieldToMainThread();
    const parsed = await parseThreeObjectFromFiles(files);
    report('Processando malhas, materiais e texturas…', 55);
    await yieldToMainThread();
    const res = await buildImportedModel(parsed.scene, parsed.primaryFile.name, collectionId, parsed.animations);
    report('Ajustando escala e hierarquia…', 85);
    const ext = parsed.primaryFile.name.split('.').pop() ?? '';
    await applyImportOptions(res.objects, options, ext, parsed.primaryFile.name, res.actions, res.materials.map((m) => m.name));
    report('Finalizando…', 100);
    return res;
  });
}

export async function importModelFile(
  file: File,
  collectionId: string,
  options?: ModelImportOptions,
): Promise<{ objects: SceneObject[]; materials: MaterialData[]; textures: TextureAsset[]; actions: ActionData[] }> {
  return importModelFiles([file], collectionId, options);
}

/**
 * Kept for backwards compatibility. Never converts 3D models into skybox automatically.
 */
export async function importModelOrDetectSkybox(
  fileOrFiles: File | File[],
  collectionId: string,
  options?: ModelImportOptions,
): Promise<ImportedModelOrSkybox> {
  const files = Array.isArray(fileOrFiles) ? fileOrFiles : [fileOrFiles];
  const res = await importModelFiles(files, collectionId, options);
  return { kind: 'model', ...res };
}

export function transformOf(position: Vec3, rotation: Vec3, scale: Vec3): Transform {
  return { position, rotation, scale };
}
