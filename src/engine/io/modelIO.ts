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
  ActionData, ArmatureData, BoneData, ID, Keyframe, MaterialData, MeshData, Project,
  SceneObject, SkyboxData, TextureAsset, Track, Transform, Vec3,
} from '../../types';
import { baseObject, defaultMaterial, uid } from '../../lib/utils';
import { createFrameBudget, yieldToMainThread } from '../../lib/asyncYield';
import { runWithImportProgress } from '../../store/importProgressStore';
import { bakeModelToEquirectangular360, loadEquirectangularTexture } from '../render/skyboxBaker';
import { detectImportUnitScale, isLikelyHumanoidCharacter, uniformScaleForTargetHeight } from '../scene/worldUnits';
import { detectAnimalSizeSpec } from '../scene/animalRealSizes';
import { autoBuildHumanoidAvatar, createDefaultAnimationRigging } from '../rig/humanoidAvatar';
import { applyAutoPhysicsToObjects } from '../physics/autoPhysics';
import { expandPackageFiles } from './packageImport';

export const SUPPORTED_MODEL_ACCEPT = '.glb,.gltf,.obj,.mtl,.bin,.fbx,.stl,.dae,.ply,.3mf,.zip';
export const SUPPORTED_SKYBOX_ACCEPT = '.hdr,.exr,.png,.jpg,.jpeg,.webp,.glb,.gltf,.fbx,.obj,.dae,.stl,.ply,.3mf';

export interface ModelImportOptions {
  unitScale?: number;
  autoNormalizeScale?: boolean;
  targetHeightMeters?: number;
  centerOrigin?: boolean;
  placeOnFloor?: boolean;
  importAnimations?: boolean;
  doubleSidedMaterials?: boolean;
  animSamplingFps?: number;
  generateColliders?: boolean;
  maxTextureSize?: 0 | 512 | 1024 | 2048 | 4096;
  textureFilter?: 'linear' | 'nearest';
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

const MISSING_IMAGE_FALLBACK_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==';
const EXTERNAL_IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif|tga)$/i;

function buildCompanionManager(files: File[]) {
  const blobUrls: string[] = [];
  const lookup = new Map<string, string>();
  const register = (key: string, url: string) => {
    if (!key) return;
    const norm = key.replace(/\\/g, '/').toLowerCase();
    const base = norm.split('/').pop() ?? norm;
    lookup.set(norm, url);
    lookup.set(safeDecodeURIComponent(norm), url);
    lookup.set(base, url);
    lookup.set(safeDecodeURIComponent(base), url);
  };
  for (const f of files) {
    const url = URL.createObjectURL(f);
    blobUrls.push(url);
    register(f.name, url);
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath;
    if (rel) register(rel, url);
  }
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((rawUrl) => {
    if (/^(data:|blob:|https?:)/i.test(rawUrl)) return rawUrl;
    const noQuery = rawUrl.split('?')[0].split('#')[0];
    const clean = noQuery.replace(/\\/g, '/').toLowerCase();
    const cleanDecoded = safeDecodeURIComponent(clean);
    const base = clean.split('/').pop() ?? clean;
    const baseDecoded = safeDecodeURIComponent(base);
    const hit =
      lookup.get(clean) ??
      lookup.get(cleanDecoded) ??
      lookup.get(base) ??
      lookup.get(baseDecoded);
    if (hit) return hit;
    if (EXTERNAL_IMAGE_EXT_RE.test(cleanDecoded)) {
      return MISSING_IMAGE_FALLBACK_URL;
    }
    return rawUrl;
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
        new THREE.Vector3(...(b.restLocalScale ?? [1, 1, 1])),
      );
      mat.multiply(lm);
    } else {
      const head = new THREE.Vector3(...b.head);
      const tail = new THREE.Vector3(...b.tail);
      const dir = tail.clone().sub(head);
      const q = new THREE.Quaternion();
      if (dir.lengthSq() > 1e-6) q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      mat.multiply(new THREE.Matrix4().compose(head, q, new THREE.Vector3(...(b.restLocalScale ?? [1, 1, 1]))));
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

function isFiniteMatrix4(m: THREE.Matrix4 | undefined | null): m is THREE.Matrix4 {
  if (!m) return false;
  const e = m.elements;
  for (let i = 0; i < 16; i++) {
    if (!Number.isFinite(e[i])) return false;
  }
  return Math.abs(m.determinant()) > 1e-12;
}

function isIdentityMatrix4(m: THREE.Matrix4, eps = 1e-4): boolean {
  const e = m.elements;
  return (
    Math.abs(e[0] - 1) < eps && Math.abs(e[5] - 1) < eps && Math.abs(e[10] - 1) < eps && Math.abs(e[15] - 1) < eps &&
    Math.abs(e[1]) < eps && Math.abs(e[2]) < eps && Math.abs(e[3]) < eps &&
    Math.abs(e[4]) < eps && Math.abs(e[6]) < eps && Math.abs(e[7]) < eps &&
    Math.abs(e[8]) < eps && Math.abs(e[9]) < eps && Math.abs(e[11]) < eps &&
    Math.abs(e[12]) < eps && Math.abs(e[13]) < eps && Math.abs(e[14]) < eps
  );
}

function matricesDiffer(a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-4): boolean {
  for (let i = 0; i < 16; i++) {
    if (Math.abs(a[i] - b[i]) > eps) return true;
  }
  return false;
}

async function geometryToMeshData(
  geometry: THREE.BufferGeometry,
  start = 0,
  count = -1,
  skeleton?: THREE.Skeleton,
  boneIdMap?: Map<THREE.Bone, ID>,
  armWorld?: THREE.Matrix4,
  boneRestWorldInvById?: Map<ID, THREE.Matrix4>,
  flipWinding = false,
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
  const skinSlotBoneIndex: number[] = [];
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
      skinSlotBoneIndex.push(boneIdx);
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
    faces.push(flipWinding ? [vertex(a), vertex(c), vertex(b)] : [vertex(a), vertex(b), vertex(c)]);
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
    if (skeleton?.boneInverses?.length && armWorld) {
      const bindInvs = new Array<number>(skinBoneIds.length * 16);
      let anyDiff = false;
      const tmp = new THREE.Matrix4();
      for (let slot = 0; slot < skinBoneIds.length; slot++) {
        const bid = skinBoneIds[slot];
        const bIdx = skinSlotBoneIndex[slot];
        const rawInv = skeleton.boneInverses[bIdx];
        const fallback = boneRestWorldInvById?.get(bid);
        let chosen: THREE.Matrix4;
        if (isFiniteMatrix4(rawInv)) {
          const cand = rawInv.clone().multiply(armWorld);
          chosen = isFiniteMatrix4(cand) ? cand : (fallback ?? tmp.identity());
        } else {
          chosen = fallback ?? tmp.identity();
        }
        const e = chosen.elements;
        for (let k = 0; k < 16; k++) bindInvs[slot * 16 + k] = e[k];
        if (!anyDiff && (!fallback || matricesDiffer(e, fallback.elements))) {
          anyDiff = true;
        }
      }
      if (anyDiff) data.skinBindInvs = bindInvs;
    }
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
  armWorld?: THREE.Matrix4,
  boneRestWorldInvById?: Map<ID, THREE.Matrix4>,
  flipWinding = false,
): Promise<MeshPart[]> {
  const index = geometry.getIndex();
  const total = index ? index.count : geometry.getAttribute('position')?.count ?? 0;
  const groups = geometry.groups.length
    ? geometry.groups
    : [{ start: 0, count: total, materialIndex: 0 }];
  const parts: MeshPart[] = [];
  for (const group of groups) {
    const data = await geometryToMeshData(
      geometry,
      group.start,
      group.count,
      skeleton,
      boneIdMap,
      armWorld,
      boneRestWorldInvById,
      flipWinding,
    );
    if (data) parts.push({ data, materialIndex: group.materialIndex ?? 0 });
  }
  return parts;
}

let cachedGpuMaxTextureSize: number | null = null;
function getDeviceMaxTextureSize(): number {
  if (cachedGpuMaxTextureSize !== null) return cachedGpuMaxTextureSize;
  try {
    if (typeof document !== 'undefined') {
      const probe = document.createElement('canvas');
      const gl = probe.getContext('webgl2') || probe.getContext('webgl');
      if (gl) {
        const val = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        if (Number.isFinite(val) && val > 0) {
          cachedGpuMaxTextureSize = val;
          return val;
        }
      }
    }
  } catch {
    // Fallback below when WebGL probing is unavailable
  }
  cachedGpuMaxTextureSize = 4096;
  return cachedGpuMaxTextureSize;
}

function resolveImportTextureMaxDim(requested?: number): number {
  const gpuMax = getDeviceMaxTextureSize();
  if (requested && Number.isFinite(requested) && requested > 0) {
    return Math.min(requested, gpuMax);
  }
  return gpuMax;
}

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

function drawTextureToCanvas(
  tex: THREE.Texture,
  maxDimOverride?: number,
): { canvas: HTMLCanvasElement; width: number; height: number } | null {
  const image = tex.image ?? (tex.source as any)?.data;
  if (!image) return null;
  const rawW = image.width || image.videoWidth || image.naturalWidth || 0;
  const rawH = image.height || image.videoHeight || image.naturalHeight || 0;
  if (!rawW || !rawH) return null;

  const maxDim = resolveImportTextureMaxDim(maxDimOverride);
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
  } else if ((image as any).data && (ArrayBuffer.isView((image as any).data) || Array.isArray((image as any).data))) {
    const rawArr = (image as any).data as ArrayLike<number>;
    const pixels = rawW * rawH;
    const channels = Math.max(1, Math.min(4, Math.round(rawArr.length / Math.max(1, pixels))));
    const isFloat = rawArr instanceof Float32Array;
    const rgba = new Uint8ClampedArray(pixels * 4);
    for (let i = 0; i < pixels; i++) {
      const srcIdx = i * channels;
      const dstIdx = i * 4;
      const conv = (v: number) => (isFloat ? Math.max(0, Math.min(255, Math.round(v * 255))) : Math.max(0, Math.min(255, Math.round(v))));
      const r = conv(Number(rawArr[srcIdx] ?? 0));
      rgba[dstIdx] = r;
      rgba[dstIdx + 1] = channels > 1 ? conv(Number(rawArr[srcIdx + 1] ?? r)) : r;
      rgba[dstIdx + 2] = channels > 2 ? conv(Number(rawArr[srcIdx + 2] ?? r)) : r;
      rgba[dstIdx + 3] = channels > 3 ? conv(Number(rawArr[srcIdx + 3] ?? 255)) : 255;
    }
    const tmp = document.createElement('canvas');
    tmp.width = rawW;
    tmp.height = rawH;
    const tctx = tmp.getContext('2d');
    if (!tctx) return null;
    tctx.putImageData(new ImageData(rgba, rawW, rawH), 0, 0);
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
  maxTexDim?: number,
): Promise<UnpackedOrmIds | null> {
  const hit = ormCache.get(tex);
  if (hit && textures.some((t) => t.id === hit.roughnessId)) return hit;
  try {
    const image = tex.image ?? (tex.source as any)?.data;
    if (!image) return null;
    if (typeof image.decode === 'function') await image.decode().catch(() => undefined);
    const drawn = drawTextureToCanvas(tex, maxTexDim);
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
  maxTexDim?: number,
): Promise<string | null> {
  if (!tex) return null;
  const cached = cache.get(tex);
  if (cached) return cached;
  try {
    const image = tex.image ?? (tex.source as any)?.data;
    if (!image) return null;
    if (typeof image.decode === 'function') await image.decode().catch(() => undefined);
    const drawn = drawTextureToCanvas(tex, maxTexDim);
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
  maxTexDim?: number,
): Promise<MaterialData> {
  const key = src ? `${src.uuid}:${forceVertexColors ? 'vc' : 'plain'}` : null;
  const cached = key ? materialCache.get(key) : undefined;
  if (cached) return cached;
  const promise = (async () => {
    const std = src as THREE.MeshPhysicalMaterial | undefined;
    const mat = defaultMaterial(src?.name ? `Importado · ${src.name}` : `Importado · ${meshName}`);
    if (std?.color) mat.color = `#${std.color.getHexString()}`;
    if (std && Number.isFinite(std.roughness)) mat.roughness = Math.max(0.04, std.roughness);
    if (std && Number.isFinite(std.metalness)) mat.metallic = std.metalness;
    if (std?.emissive) mat.emissive = `#${std.emissive.getHexString()}`;
    if (std && Number.isFinite(std.emissiveIntensity)) mat.emissiveIntensity = std.emissiveIntensity;
    const transmission = Number.isFinite((std as any)?.transmission) ? Math.max(0, Number((std as any).transmission)) : 0;
    let rescuedZeroOpacity = false;
    if (std && Number.isFinite(std.opacity)) {
      if (std.opacity <= 0.001 && transmission <= 0.01) {
        mat.opacity = 1;
        rescuedZeroOpacity = true;
      } else {
        mat.opacity = std.opacity;
      }
    }
    if (std) {
      const alphaTest = Number((std as any).alphaTest ?? 0);
      const hasAlphaMapSrc = Boolean((std as any).alphaMap);
      mat.transparent = Boolean((!rescuedZeroOpacity && std.transparent) || mat.opacity < 0.995 || (hasAlphaMapSrc && alphaTest <= 0));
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
    mat.textureId = await textureAsset(baseMap, `${meshName} · baseColor`, textures, textureCache, maxTexDim);
    if (baseMap) {
      if (baseMap.repeat.x !== 1 || baseMap.repeat.y !== 1) mat.textureRepeat = [baseMap.repeat.x, baseMap.repeat.y];
      if (baseMap.offset.x !== 0 || baseMap.offset.y !== 0) mat.textureOffset = [baseMap.offset.x, baseMap.offset.y];
      if (baseMap.rotation !== 0) mat.textureRotation = baseMap.rotation;
      if (baseMap.wrapS === THREE.ClampToEdgeWrapping) mat.textureWrap = 'clamp';
    }
    mat.normalTextureId = await textureAsset((std as any)?.normalMap, `${meshName} · normal`, textures, textureCache, maxTexDim);
    mat.bumpTextureId = await textureAsset((std as any)?.bumpMap, `${meshName} · bump`, textures, textureCache, maxTexDim);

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
      const unpacked = await unpackOrmTextureAssets(ormSource, `${meshName} · ORM`, textures, maxTexDim);
      if (unpacked) {
        mat.aoTextureId = unpacked.aoId;
        mat.roughnessTextureId = unpacked.roughnessId;
        mat.metalnessTextureId = unpacked.metalnessId;
      }
    }

    if (!mat.roughnessTextureId) {
      mat.roughnessTextureId = await textureAsset(roughMap, `${meshName} · roughness`, textures, textureCache, maxTexDim);
    }
    if (!mat.metalnessTextureId) {
      mat.metalnessTextureId = await textureAsset(metalMap, `${meshName} · metalness`, textures, textureCache, maxTexDim);
    }
    if (!mat.aoTextureId) {
      mat.aoTextureId = await textureAsset(aoMap, `${meshName} · ao`, textures, textureCache, maxTexDim);
    }

    mat.emissiveTextureId = await textureAsset((std as any)?.emissiveMap, `${meshName} · emissive`, textures, textureCache, maxTexDim);
    const alphaMapSrc = (std as any)?.alphaMap as THREE.Texture | undefined;
    let validAlphaMap = alphaMapSrc;
    if (validAlphaMap) {
      try {
        const img = validAlphaMap.image ?? (validAlphaMap.source as any)?.data;
        if (img) {
          if (typeof img.decode === 'function') await img.decode().catch(() => undefined);
          const drawn = drawTextureToCanvas(validAlphaMap, 64);
          if (drawn) {
            const ctx = drawn.canvas.getContext('2d');
            if (ctx) {
              const px = ctx.getImageData(0, 0, drawn.width, drawn.height).data;
              let maxG = 0;
              for (let i = 1; i < px.length; i += 4) {
                if (px[i] > maxG) maxG = px[i];
                if (maxG > 8) break;
              }
              if (maxG <= 8) validAlphaMap = undefined;
            }
          }
        }
      } catch {
        // Keep alphaMap as-is if unreadable
      }
    }
    mat.alphaTextureId = await textureAsset(validAlphaMap, `${meshName} · alpha`, textures, textureCache, maxTexDim);
    if (mat.alphaTextureId && !(mat.alphaTest && mat.alphaTest > 0)) mat.transparent = true;
    else if (!mat.alphaTextureId && mat.opacity >= 0.995 && !((std as any)?.transmission > 0.01) && rescuedZeroOpacity) {
      mat.transparent = false;
    }
    mat.normalScale = Math.min(2.0, Math.max(0, (std as any)?.normalScale?.x ?? 1));
    mat.vertexColors = forceVertexColors;
    if (mat.textureId && (mat.vertexColors || mat.color === '#000000')) mat.color = '#ffffff';
    return mat;
  })();
  if (key) materialCache.set(key, promise);
  return promise;
}

export type ImportedModelOrSkybox =
  | { kind: 'model'; objects: SceneObject[]; materials: MaterialData[]; textures: TextureAsset[]; actions: ActionData[] }
  | { kind: 'skybox'; skybox: SkyboxData };

function findNearestAncestorBone(node: THREE.Object3D, boneSet: Set<THREE.Bone>): THREE.Bone | null {
  let cur = node.parent;
  while (cur) {
    if ((cur as THREE.Bone).isBone && boneSet.has(cur as THREE.Bone)) return cur as THREE.Bone;
    cur = cur.parent;
  }
  return null;
}

function isAncestorOrSelf(candidate: THREE.Object3D, node: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = node;
  while (cur) {
    if (cur === candidate) return true;
    cur = cur.parent;
  }
  return false;
}

function sanitizeVec3(v: THREE.Vector3, fallbackX = 0, fallbackY = 0, fallbackZ = 0): THREE.Vector3 {
  if (!Number.isFinite(v.x)) v.x = fallbackX;
  if (!Number.isFinite(v.y)) v.y = fallbackY;
  if (!Number.isFinite(v.z)) v.z = fallbackZ;
  return v;
}

function sanitizeQuat(q: THREE.Quaternion): THREE.Quaternion {
  if (!Number.isFinite(q.x) || !Number.isFinite(q.y) || !Number.isFinite(q.z) || !Number.isFinite(q.w) || q.lengthSq() < 1e-12) {
    return q.identity();
  }
  return q.normalize();
}

function extractArmatureForNode(
  armRoot: THREE.Object3D,
  bonesList: THREE.Bone[],
  name: string,
  collectionId: string,
  primaryBoneInverses?: Map<THREE.Bone, THREE.Matrix4>,
  allowHumanoidAvatar = true,
): {
  armObj: SceneObject;
  armWorld: THREE.Matrix4;
  armInvWorld: THREE.Matrix4;
  boneIdByBone: Map<THREE.Bone, ID>;
  boneDataById: Map<ID, BoneData>;
  boneRestById: Map<ID, { pos: THREE.Vector3; quat: THREE.Quaternion; rawLocalQuat: THREE.Quaternion; scale: THREE.Vector3; directParent: boolean; posDeltaMat: THREE.Matrix4 | null }>;
  restWorldInvById: Map<ID, THREE.Matrix4>;
} {
  armRoot.updateMatrixWorld(true);
  const armWorld = armRoot.matrixWorld.clone();
  const armInvWorld = Math.abs(armWorld.determinant()) > 1e-10
    ? armWorld.clone().invert()
    : new THREE.Matrix4();
  const boneSet = new Set(bonesList);
  const boneArmPos = (bone: THREE.Bone) => {
    const w = new THREE.Vector3();
    bone.getWorldPosition(w);
    return sanitizeVec3(w.applyMatrix4(armInvWorld));
  };
  const invBindTrans = (bone: THREE.Bone): THREE.Vector3 | null => {
    const raw = primaryBoneInverses?.get(bone);
    if (!isFiniteMatrix4(raw)) return null;
    const e = raw.elements;
    return new THREE.Vector3(e[12], e[13], e[14]);
  };

  // Deduplicate identical cloned bone chains (common in multi-SkinnedMesh FBX/GLB exports where
  // every sub-mesh embeds its own copy of the same skeleton with identical names & bind transforms).
  // Prefer bones that carry a finite inverse-bind matrix as the canonical representative.
  const orderedForDedup = [...bonesList].sort((a, b) => {
    const ha = isFiniteMatrix4(primaryBoneInverses?.get(a)) ? 0 : 1;
    const hb = isFiniteMatrix4(primaryBoneInverses?.get(b)) ? 0 : 1;
    return ha - hb;
  });

  const boneIdByBone = new Map<THREE.Bone, ID>();
  const canonicalByBone = new Map<THREE.Bone, THREE.Bone>();
  const canonicalBones: THREE.Bone[] = [];
  const canonBuckets = new Map<string, Array<{ bone: THREE.Bone; id: ID; pos: THREE.Vector3; invPos: THREE.Vector3 | null }>>();

  for (const b of orderedForDedup) {
    const normName = (b.name || '').trim().toLowerCase();
    const pos = boneArmPos(b);
    const invPos = invBindTrans(b);
    let matched: { bone: THREE.Bone; id: ID; pos: THREE.Vector3; invPos: THREE.Vector3 | null } | null = null;
    if (normName) {
      const bucket = canonBuckets.get(normName);
      if (bucket) {
        for (const cand of bucket) {
          if (cand.pos.distanceToSquared(pos) > 1e-6) continue;
          if (cand.invPos && invPos && cand.invPos.distanceToSquared(invPos) > 1e-6) continue;
          matched = cand;
          break;
        }
      }
    }
    if (matched) {
      boneIdByBone.set(b, matched.id);
      canonicalByBone.set(b, matched.bone);
    } else {
      const id = uid('bone_');
      boneIdByBone.set(b, id);
      canonicalByBone.set(b, b);
      canonicalBones.push(b);
      if (normName) {
        const entry = { bone: b, id, pos, invPos };
        const bucket = canonBuckets.get(normName);
        if (bucket) bucket.push(entry);
        else canonBuckets.set(normName, [entry]);
      }
    }
  }

  // Keep canonical bones in original traversal order so parent chains remain clean
  const canonicalSet = new Set(canonicalBones);
  const orderedCanonicalBones = bonesList.filter((b) => canonicalSet.has(b));

  const boneDataById = new Map<ID, BoneData>();
  const boneRestById = new Map<ID, { pos: THREE.Vector3; quat: THREE.Quaternion; rawLocalQuat: THREE.Quaternion; scale: THREE.Vector3; directParent: boolean; posDeltaMat: THREE.Matrix4 | null }>();
  const restWorldInvById = new Map<ID, THREE.Matrix4>();

  const findCanonicalParentBone = (b: THREE.Bone): THREE.Bone | null => {
    const myCanon = canonicalByBone.get(b) ?? b;
    let cur: THREE.Object3D | null = b.parent;
    while (cur) {
      if ((cur as THREE.Bone).isBone && boneSet.has(cur as THREE.Bone)) {
        const candCanon = canonicalByBone.get(cur as THREE.Bone) ?? (cur as THREE.Bone);
        if (candCanon !== myCanon) return candCanon;
      }
      cur = cur.parent;
    }
    return null;
  };

  // Pre-index child canonical bones for tail direction
  const directChildBones = new Map<THREE.Bone, THREE.Bone[]>();
  for (const b of orderedCanonicalBones) {
    const pb = findCanonicalParentBone(b);
    if (pb) {
      const list = directChildBones.get(pb);
      if (list) list.push(b);
      else directChildBones.set(pb, [b]);
    }
  }

  const bones: BoneData[] = [];
  for (const b of orderedCanonicalBones) {
    const id = boneIdByBone.get(b)!;
    const parentBone = findCanonicalParentBone(b);
    const parentId = parentBone ? boneIdByBone.get(parentBone)! : null;
    const headVec = boneArmPos(b);
    const childBones = directChildBones.get(b) ?? [];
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

    // Compute exact local rest position, quaternion & scale relative to nearest ancestor bone or armRoot
    const directParent = parentBone ? b.parent === parentBone : b.parent === armRoot;
    let restPosVec: THREE.Vector3;
    let restQuatVal: THREE.Quaternion;
    let restScaleVec: THREE.Vector3;
    let posDeltaMat: THREE.Matrix4 | null = null;
    if (directParent) {
      restPosVec = sanitizeVec3(b.position.clone());
      restQuatVal = sanitizeQuat(b.quaternion.clone());
      restScaleVec = sanitizeVec3(b.scale.clone(), 1, 1, 1);
    } else {
      const refInv = parentBone
        ? (Math.abs(parentBone.matrixWorld.determinant()) > 1e-10 ? parentBone.matrixWorld.clone().invert() : new THREE.Matrix4())
        : armInvWorld;
      const relMat = refInv.clone().multiply(b.matrixWorld);
      restPosVec = new THREE.Vector3();
      restQuatVal = new THREE.Quaternion();
      restScaleVec = new THREE.Vector3();
      relMat.decompose(restPosVec, restQuatVal, restScaleVec);
      sanitizeVec3(restPosVec);
      sanitizeQuat(restQuatVal);
      sanitizeVec3(restScaleVec, 1, 1, 1);
      if (b.parent) {
        const pMat = refInv.clone().multiply(b.parent.matrixWorld);
        if (isFiniteMatrix4(pMat) && !isIdentityMatrix4(pMat)) {
          posDeltaMat = pMat;
        }
      }
    }

    // Preserve authoritative inverse bind matrix from SkinnedMesh.skeleton.boneInverses (converted to armature space).
    const rawInvBind = primaryBoneInverses?.get(b);
    let invBindMat: THREE.Matrix4 | null = null;
    if (isFiniteMatrix4(rawInvBind)) {
      const candidate = rawInvBind.clone().multiply(armWorld);
      if (isFiniteMatrix4(candidate)) invBindMat = candidate;
    }
    if (!invBindMat) {
      const boneInArm = armInvWorld.clone().multiply(b.matrixWorld);
      invBindMat = Math.abs(boneInArm.determinant()) > 1e-10
        ? boneInArm.clone().invert()
        : new THREE.Matrix4();
    }
    restWorldInvById.set(id, invBindMat.clone());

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
      restWorldInv: [...invBindMat.elements],
    };
    bones.push(boneData);
    boneDataById.set(id, boneData);
    boneRestById.set(id, {
      pos: sanitizeVec3(b.position.clone()),
      quat: restQuatVal.clone(),
      rawLocalQuat: sanitizeQuat(b.quaternion.clone()),
      scale: sanitizeVec3(b.scale.clone(), 1, 1, 1),
      directParent,
      posDeltaMat,
    });
  }

  const armData: ArmatureData = { bones, pose: {}, display: 'octahedral' };
  if (allowHumanoidAvatar) {
    const autoAvatar = autoBuildHumanoidAvatar(armData);
    if (autoAvatar.validated || Object.keys(autoAvatar.boneMap).length >= 5) {
      armData.avatar = autoAvatar;
      armData.rigging = createDefaultAnimationRigging(armData);
    }
  }

  const armObj: SceneObject = {
    ...baseObject('armature', `${name} · Armadura`, collectionId),
    transform: localTransform(armRoot),
    visible: armRoot.visible !== false,
    armature: armData,
    physics: { enabled: false, mass: 1, gravity: false, isStatic: false },
  };
  return { armObj, armWorld, armInvWorld, boneIdByBone, boneDataById, boneRestById, restWorldInvById };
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

function registerLookupKeys<T>(map: Map<string, T>, rawNames: string | string[], value: T, uuid?: string) {
  const list = Array.isArray(rawNames) ? rawNames : [rawNames];
  for (const rawName of list) {
    if (!rawName) continue;
    for (const key of nodeLookupCandidates(rawName)) {
      if (!map.has(key)) map.set(key, value);
    }
  }
  if (uuid && !map.has(uuid)) map.set(uuid, value);
}

function getNodeHierarchyNames(node: THREE.Object3D, stopAt?: THREE.Object3D): string[] {
  const names: string[] = [];
  const segs: string[] = [];
  let cur: THREE.Object3D | null = node;
  while (cur && cur !== stopAt) {
    if (cur.name) segs.unshift(cur.name);
    cur = cur.parent;
  }
  if (segs.length >= 2) {
    names.push(segs.join('/'));
    names.push(segs.join('|'));
    names.push(`${segs[segs.length - 2]}/${segs[segs.length - 1]}`);
  }
  if (node.name) names.push(node.name);
  return names;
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

interface BoneLookupEntry {
  armatureId: ID;
  boneId: ID;
  restPos: THREE.Vector3;
  restQuat: THREE.Quaternion;
  rawLocalQuat: THREE.Quaternion;
  directParent: boolean;
  posDeltaMat: THREE.Matrix4 | null;
  restScale: THREE.Vector3;
}

function buildActionsFromClips(
  clips: THREE.AnimationClip[],
  nodeNameToObjectId: Map<string, ID>,
  boneNameLookup: Map<string, BoneLookupEntry>,
  fps = 30,
  sourceObjectId: ID | null = null,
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
          const baseRest = boneMatch.directParent ? boneMatch.restQuat : boneMatch.rawLocalQuat;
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
          const deltaVec = new THREE.Vector3();
          let lastFrame = -1;
          for (const i of idxs) {
            const frame = Math.max(0, Math.round(times[i] * fps));
            if (frame === lastFrame && i !== idxs[idxs.length - 1]) continue;
            lastFrame = frame;
            if (frame > maxFrame) maxFrame = frame;
            deltaVec.set(
              vals[i * 3] - boneMatch.restPos.x,
              vals[i * 3 + 1] - boneMatch.restPos.y,
              vals[i * 3 + 2] - boneMatch.restPos.z,
            );
            if (boneMatch.posDeltaMat) {
              const e = boneMatch.posDeltaMat.elements;
              const rx = e[0] * deltaVec.x + e[4] * deltaVec.y + e[8] * deltaVec.z;
              const ry = e[1] * deltaVec.x + e[5] * deltaVec.y + e[9] * deltaVec.z;
              const rz = e[2] * deltaVec.x + e[6] * deltaVec.y + e[10] * deltaVec.z;
              deltaVec.set(rx, ry, rz);
            }
            keys.push({ id: uid('key_'), frame, value: [deltaVec.x, deltaVec.y, deltaVec.z], interp: 'linear', handleIn: [0, 0], handleOut: [0, 0] });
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

        if (prop === 'rotation' && vals.length >= 3) {
          const trackPath = `bone.${boneMatch.boneId}.rotation`;
          const tk = `${boneMatch.armatureId}:${trackPath}`;
          if (seenTrackKey.has(tk)) continue;
          seenTrackKey.add(tk);
          const baseRest = boneMatch.directParent ? boneMatch.restQuat : boneMatch.rawLocalQuat;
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
            e.set(vals[i * 3], vals[i * 3 + 1], vals[i * 3 + 2], 'XYZ');
            q.setFromEuler(e);
            const deltaQ = invRest.clone().multiply(q);
            e.setFromQuaternion(deltaQ, 'XYZ');
            keys.push({ id: uid('key_'), frame, value: [e.x, e.y, e.z], interp: 'linear', handleIn: [0, 0], handleOut: [0, 0] });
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
        ...(sourceObjectId ? { sourceObjectId } : {}),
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
  options?: ModelImportOptions,
): Promise<{ objects: SceneObject[]; materials: MaterialData[]; textures: TextureAsset[]; actions: ActionData[] }> {
  const name = fileName.replace(/\.[^.]+$/, '');
  const materials: MaterialData[] = [];
  const textures: TextureAsset[] = [];
  const objects: SceneObject[] = [];
  const textureCache = new Map<THREE.Texture, string>();
  const materialCache = new Map<string, Promise<MaterialData>>();
  const maxTexDim = resolveImportTextureMaxDim(options?.maxTextureSize);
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

  interface ArmInfo {
    armObj: SceneObject;
    armWorld: THREE.Matrix4;
    invWorld: THREE.Matrix4;
    restWorldInvById: Map<ID, THREE.Matrix4>;
  }

  const boneIdByBone = new Map<THREE.Bone, ID>();
  const boneArmatureByBone = new Map<THREE.Bone, ArmInfo>();
  const armInfoByParentNode = new Map<THREE.Object3D, ArmInfo>();
  const armAncestorNodes = new Set<THREE.Object3D>();
  const boneNameLookup = new Map<string, BoneLookupEntry>();
  const armaturesCreated: SceneObject[] = [];
  const rawBoneInverseByBone = new Map<THREE.Bone, THREE.Matrix4>();

  for (const sm of skinnedMeshes) {
    const bones = sm.skeleton.bones;
    const invs = sm.skeleton.boneInverses;
    if (!invs?.length) continue;
    for (let i = 0; i < bones.length; i++) {
      const b = bones[i];
      const inv = invs[i];
      if (!b || rawBoneInverseByBone.has(b) || !isFiniteMatrix4(inv)) continue;
      rawBoneInverseByBone.set(b, inv.clone());
    }
  }

  const animatedNodeKeys = new Set<string>();
  for (const clip of animations) {
    for (const kt of clip.tracks) {
      const dotIdx = kt.name.lastIndexOf('.');
      if (dotIdx <= 0) continue;
      let rawNode = kt.name.slice(0, dotIdx);
      const bm = /^(.+?)\.bones\[([^\]]+)\]$/.exec(rawNode);
      if (bm) rawNode = bm[2];
      for (const c of nodeLookupCandidates(rawNode)) animatedNodeKeys.add(c);
    }
  }
  const nodeHasOwnAnimation = (node: THREE.Object3D): boolean => {
    for (const nm of getNodeHierarchyNames(node, root)) {
      for (const c of nodeLookupCandidates(nm)) {
        if (animatedNodeKeys.has(c)) return true;
      }
    }
    return false;
  };

  if (allBonesSet.size > 0) {
    // Union-Find keeps ONE unified armature even when non-bone intermediate nodes sit between bones
    // (e.g., Spine -> Neck_Null -> Head) or when a single SkinnedMesh spans disconnected sub-chains.
    const ufParent = new Map<THREE.Bone, THREE.Bone>();
    for (const b of allBonesSet) ufParent.set(b, b);
    const ufFind = (b: THREE.Bone): THREE.Bone => {
      let cur = b;
      while (ufParent.get(cur) !== cur) cur = ufParent.get(cur)!;
      let path = b;
      while (ufParent.get(path) !== cur) {
        const next = ufParent.get(path)!;
        ufParent.set(path, cur);
        path = next;
      }
      return cur;
    };
    const ufUnion = (a: THREE.Bone, b: THREE.Bone) => {
      const ra = ufFind(a);
      const rb = ufFind(b);
      if (ra !== rb) ufParent.set(rb, ra);
    };

    for (const b of allBonesSet) {
      const ancBone = findNearestAncestorBone(b, allBonesSet);
      if (ancBone) ufUnion(b, ancBone);
    }
    for (const sm of skinnedMeshes) {
      let firstBone: THREE.Bone | null = null;
      for (const b of sm.skeleton.bones) {
        if (!b || !allBonesSet.has(b)) continue;
        if (!firstBone) firstBone = b;
        else ufUnion(firstBone, b);
      }
    }

    const components = new Map<THREE.Bone, THREE.Bone[]>();
    for (const b of allBonesSet) {
      const r = ufFind(b);
      const list = components.get(r);
      if (list) list.push(b);
      else components.set(r, [b]);
    }

    const findLcaNode = (a: THREE.Object3D, b: THREE.Object3D): THREE.Object3D => {
      let cur = a;
      while (cur !== rootNode && !isAncestorOrSelf(cur, b)) {
        cur = cur.parent && cur.parent !== root ? cur.parent : rootNode;
      }
      return cur;
    };
    const hasBlockedIntermediate = (fromNode: THREE.Object3D, stopAnc: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = fromNode;
      while (cur && cur !== stopAnc) {
        if ((cur as THREE.Mesh).isMesh || nodeHasOwnAnimation(cur)) return true;
        cur = cur.parent && cur.parent !== root ? cur.parent : null;
      }
      return false;
    };

    let componentEntries: Array<{ armParentNode: THREE.Object3D; groupBones: THREE.Bone[] }> = [];
    for (const groupBones of components.values()) {
      const compSet = new Set(groupBones);
      const topBones = groupBones.filter((b) => !findNearestAncestorBone(b, compSet));
      const parentOf = (b: THREE.Bone): THREE.Object3D => (b.parent && b.parent !== root ? b.parent : rootNode);
      let lca: THREE.Object3D = topBones.length ? parentOf(topBones[0]) : rootNode;
      for (let i = 1; i < topBones.length; i++) {
        lca = findLcaNode(lca, parentOf(topBones[i]));
      }
      componentEntries.push({ armParentNode: lca, groupBones });
    }

    // Merge disconnected bone sub-chains (e.g. eye/wing/jaw/tail bones) sharing the same armature parent
    // or static wrapper nulls so animals never split into separate floating rigs.
    const byArmParent = new Map<THREE.Object3D, THREE.Bone[]>();
    for (const entry of componentEntries) {
      const existing = byArmParent.get(entry.armParentNode);
      if (existing) existing.push(...entry.groupBones);
      else byArmParent.set(entry.armParentNode, [...entry.groupBones]);
    }
    componentEntries = [...byArmParent.entries()].map(([armParentNode, groupBones]) => ({ armParentNode, groupBones }));
    if (componentEntries.length > 1) {
      const merged: Array<{ armParentNode: THREE.Object3D; groupBones: THREE.Bone[] }> = [];
      for (const entry of componentEntries) {
        let absorbed = false;
        for (const target of merged) {
          const common = findLcaNode(target.armParentNode, entry.armParentNode);
          if (!hasBlockedIntermediate(target.armParentNode, common) && !hasBlockedIntermediate(entry.armParentNode, common)) {
            target.armParentNode = common;
            target.groupBones.push(...entry.groupBones);
            absorbed = true;
            break;
          }
        }
        if (!absorbed) merged.push(entry);
      }
      componentEntries = merged;
    }

    // Determine whether this imported file represents an animal (quadruped/creature) vs humanoid character
    const rawExtraNames: string[] = [];
    const rawBoneNames: string[] = [...allBonesSet].map((b) => b.name).filter(Boolean);
    const rawBox = new THREE.Box3();
    const rawTmp = new THREE.Vector3();
    rootNode.traverse((n) => {
      if (n.name) rawExtraNames.push(n.name);
      const m = n as THREE.Mesh;
      if (m.isMesh && m.geometry) {
        const posAttr = m.geometry.getAttribute('position');
        const vCount = posAttr?.count ?? 0;
        if (posAttr && vCount > 0) {
          const sm = n as THREE.SkinnedMesh;
          const refMat = sm.isSkinnedMesh && isFiniteMatrix4(sm.bindMatrix) ? sm.bindMatrix : m.matrixWorld;
          const step = vCount > 4000 ? Math.ceil(vCount / 2000) : 1;
          for (let i = 0; i < vCount; i += step) {
            rawTmp.fromBufferAttribute(posAttr, i).applyMatrix4(refMat);
            if (Number.isFinite(rawTmp.x) && Number.isFinite(rawTmp.y) && Number.isFinite(rawTmp.z)) {
              rawBox.expandByPoint(rawTmp);
            }
          }
        }
      }
    });
    const rawSizeVec = rawBox.isEmpty() ? new THREE.Vector3(1, 1, 1) : rawBox.getSize(new THREE.Vector3());
    const rawBoundsSize: Vec3 = [rawSizeVec.x, rawSizeVec.y, rawSizeVec.z];
    const detectedAnimal = detectAnimalSizeSpec(rawBoundsSize, {
      fileName,
      extraNames: [...rawExtraNames, ...rawBoneNames],
      boneCount: allBonesSet.size,
    });
    const allowHumanoidAvatar = !detectedAnimal && isLikelyHumanoidCharacter(rawBoundsSize, allBonesSet.size, {
      fileName,
      extraNames: rawExtraNames,
      boneNames: rawBoneNames,
    });

    let armIdx = 0;
    for (const { armParentNode, groupBones } of componentEntries) {
      armIdx++;
      const label = componentEntries.length > 1 ? `${name} · Rig ${armIdx}` : name;
      const armExtracted = extractArmatureForNode(armParentNode, groupBones, label, collectionId, rawBoneInverseByBone, allowHumanoidAvatar);
      const armObj = armExtracted.armObj;
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      armExtracted.armWorld.decompose(pos, quat, scale);
      sanitizeVec3(pos);
      sanitizeQuat(quat);
      sanitizeVec3(scale, 1, 1, 1);
      const e = new THREE.Euler().setFromQuaternion(quat, 'XYZ');
      armObj.transform = {
        position: [pos.x, pos.y, pos.z],
        rotation: [e.x, e.y, e.z],
        scale: [scale.x, scale.y, scale.z],
      };
      armObj.parentId = null;
      const armInfo: ArmInfo = {
        armObj,
        armWorld: armExtracted.armWorld,
        invWorld: armExtracted.armInvWorld,
        restWorldInvById: armExtracted.restWorldInvById,
      };
      objects.push(armObj);
      armaturesCreated.push(armObj);
      if (!armInfoByParentNode.has(armParentNode)) {
        armInfoByParentNode.set(armParentNode, armInfo);
      }
      // Track armParentNode and every ancestor up to rootNode so their transforms are never
      // applied a second time (scale²) under armObj, which already encodes matrixWorld.
      let anc: THREE.Object3D | null = armParentNode;
      while (anc) {
        armAncestorNodes.add(anc);
        if (anc === rootNode) break;
        anc = anc.parent;
      }
      // Register hierarchy paths first so duplicate bone short names across limbs never collide.
      for (const [b, id] of armExtracted.boneIdByBone) {
        boneIdByBone.set(b, id);
        boneArmatureByBone.set(b, armInfo);
        const bd = armExtracted.boneDataById.get(id)!;
        const restInfo = armExtracted.boneRestById.get(id)!;
        const hierarchyNames = getNodeHierarchyNames(b, root);
        const fullOnly = hierarchyNames.slice(0, -1);
        registerLookupKeys(
          boneNameLookup,
          fullOnly,
          {
            armatureId: armObj.id,
            boneId: id,
            restPos: restInfo.pos,
            restQuat: restInfo.quat,
            rawLocalQuat: restInfo.rawLocalQuat,
            directParent: restInfo.directParent,
            posDeltaMat: restInfo.posDeltaMat,
            restScale: restInfo.scale,
          },
          b.uuid,
        );
      }
      for (const [b, id] of armExtracted.boneIdByBone) {
        const bd = armExtracted.boneDataById.get(id)!;
        const restInfo = armExtracted.boneRestById.get(id)!;
        registerLookupKeys(
          boneNameLookup,
          b.name || bd.name,
          {
            armatureId: armObj.id,
            boneId: id,
            restPos: restInfo.pos,
            restQuat: restInfo.quat,
            rawLocalQuat: restInfo.rawLocalQuat,
            directParent: restInfo.directParent,
            posDeltaMat: restInfo.posDeltaMat,
            restScale: restInfo.scale,
          },
          b.uuid,
        );
      }
    }
  }
  const primaryArmature = armaturesCreated[0] ?? null;
  const primaryArmInfo: ArmInfo | null = primaryArmature
    ? ([...armInfoByParentNode.values()].find((v) => v.armObj === primaryArmature) ?? {
        armObj: primaryArmature,
        armWorld: new THREE.Matrix4(),
        invWorld: new THREE.Matrix4(),
        restWorldInvById: new Map(),
      })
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
    registerLookupKeys(nodeNameToObjectId, getNodeHierarchyNames(node, root), obj.id, node.uuid);
    return obj;
  };

  const resolveSkinnedArmature = (sm: THREE.SkinnedMesh): ArmInfo | null => {
    if (!sm.skeleton) return null;
    for (const b of sm.skeleton.bones) {
      const hit = boneArmatureByBone.get(b);
      if (hit) return hit;
    }
    return primaryArmInfo;
  };

  const decomposeToTransform = (mat: THREE.Matrix4): Transform => {
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    mat.decompose(p, q, s);
    sanitizeVec3(p);
    sanitizeQuat(q);
    sanitizeVec3(s, 1, 1, 1);
    const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
    return {
      position: [p.x, p.y, p.z],
      rotation: [e.x, e.y, e.z],
      scale: [s.x, s.y, s.z],
    };
  };

  const walk = async (
    node: THREE.Object3D,
    parentId: ID | null,
    isRoot: boolean,
    boneAttach?: { armatureId: ID; boneId: ID },
    directUnderArmInfo?: ArmInfo | null,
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
      // SkinnedMesh geometry is baked directly into armature space via invWorld * bindMatrix,
      // so the mesh object sits at exact Identity under armObj (matches Three.js SkinnedMesh math).
      transform = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
      effectiveParentId = skinnedTarget.armObj.id;
    } else if (!boneAttach && directUnderArmInfo && isSkippedArmAncestor && hasMesh) {
      // Non-skinned mesh that itself was an armature ancestor node: compute exact relative matrix
      transform = decomposeToTransform(directUnderArmInfo.invWorld.clone().multiply(node.matrixWorld));
      effectiveParentId = directUnderArmInfo.armObj.id;
    } else if (!boneAttach && directUnderArmInfo && node.parent && armAncestorNodes.has(node.parent) && !isSkippedArmAncestor) {
      // Direct child of a skipped armature ancestor: keep exact world placement relative to armObj
      // so root scale (e.g. 0.01 or 100) is never multiplied twice.
      transform = decomposeToTransform(directUnderArmInfo.invWorld.clone().multiply(node.matrixWorld));
      effectiveParentId = directUnderArmInfo.armObj.id;
    }

    let nodeId = effectiveParentId;
    let childrenParentId: ID | null = null;
    let passDirectArmInfo: ArmInfo | null = null;

    if (hasMesh) {
      // Transform SkinnedMesh vertices into armature space using bindMatrix so boneInverses apply faithfully.
      let sourceGeo = mesh.geometry;
      let disposeTempGeo = false;
      let flipWinding = false;
      if (isSkinned && skinnedTarget) {
        const bindMat = isFiniteMatrix4(sm.bindMatrix) ? sm.bindMatrix : sm.matrixWorld;
        if (isFiniteMatrix4(bindMat)) {
          const toArm = skinnedTarget.invWorld.clone().multiply(bindMat);
          if (isFiniteMatrix4(toArm) && !isIdentityMatrix4(toArm)) {
            sourceGeo = mesh.geometry.clone();
            sourceGeo.applyMatrix4(toArm);
            disposeTempGeo = true;
            flipWinding = toArm.determinant() < 0;
          }
        }
      }
      const parts = await meshParts(
        sourceGeo,
        isSkinned ? sm.skeleton : undefined,
        isSkinned ? boneIdByBone : undefined,
        isSkinned && skinnedTarget ? skinnedTarget.armWorld : undefined,
        isSkinned && skinnedTarget ? skinnedTarget.restWorldInvById : undefined,
        flipWinding,
      );
      if (disposeTempGeo) sourceGeo.dispose();
      if (parts.length) {
        const sources = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        if (parts.length === 1) {
          const part = parts[0];
          const src = sources[part.materialIndex] ?? sources[0];
          const mat = await materialFromSource(src, node.name || name, textures, textureCache, materialCache, Boolean(part.data.colors), maxTexDim);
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
          registerLookupKeys(nodeNameToObjectId, getNodeHierarchyNames(node, root), obj.id, node.uuid);
        } else {
          const parent = makeEmpty(node, effectiveParentId, transform);
          if (!isSkinned && boneAttach) parent.boneAttachment = { ...boneAttach };
          nodeId = parent.id;
          nodeToObjectId.set(node, parent.id);
          registerLookupKeys(nodeNameToObjectId, getNodeHierarchyNames(node, root), parent.id, node.uuid);
          for (let i = 0; i < parts.length; i++) {
            const part = parts[i];
            const src = sources[part.materialIndex] ?? sources[0];
            const partName = src?.name ? `${node.name || name} · ${src.name}` : `${node.name || name} · parte ${i + 1}`;
            const mat = await materialFromSource(src, partName, textures, textureCache, materialCache, Boolean(part.data.colors), maxTexDim);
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
        // Preserve exact transform of any child nodes attached under a SkinnedMesh whose own transform was zeroed to Identity.
        if (isSkinned && skinnedTarget && node.children.length > 0) {
          const childTransform = decomposeToTransform(skinnedTarget.invWorld.clone().multiply(node.matrixWorld));
          if (!isIdentityTransform(childTransform)) {
            const childAnchor = baseObject('empty', `${node.name || name} · filhos`, collectionId);
            childAnchor.parentId = skinnedTarget.armObj.id;
            childAnchor.transform = childTransform;
            childAnchor.visible = node.visible !== false;
            childAnchor.helperHidden = true;
            objects.push(childAnchor);
            childrenParentId = childAnchor.id;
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
    const nextParentId = childrenParentId ?? nodeId;
    for (const child of node.children) {
      await budget();
      await walk(child, nextParentId, false, hasMesh || nodeId !== effectiveParentId ? undefined : boneAttach, passDirectArmInfo);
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

  // Also map armature parent nodes so root/Armature-level animation tracks bind cleanly when not shadowed.
  for (const [armNode, armInfo] of armInfoByParentNode) {
    if (armNode.name) {
      registerLookupKeys(nodeNameToObjectId, getNodeHierarchyNames(armNode, root), armInfo.armObj.id, armNode.uuid);
    }
  }

  if (!objects.some((o) => o.kind === 'mesh')) throw new Error('Nenhuma malha encontrada no arquivo.');
  if (options?.doubleSidedMaterials) {
    for (const mat of materials) mat.doubleSided = true;
  }
  const importAnims = options?.importAnimations !== false;
  const samplingFps = Math.max(12, Math.min(120, Math.round(options?.animSamplingFps ?? 30)));
  const primarySourceId = objects.find((o) => o.kind === 'armature')?.id ?? objects.find((o) => !o.parentId)?.id ?? null;
  const actions = importAnims && animations.length
    ? buildActionsFromClips(animations, nodeNameToObjectId, boneNameLookup, samplingFps, primarySourceId)
    : [];
  return { objects, materials, textures, actions };
}

export function computeObjectsWorldBounds(objects: SceneObject[]): { min: Vec3; max: Vec3; center: Vec3; size: Vec3; hasGeometry: boolean } {
  const objById = new Map(objects.map((o) => [o.id, o]));
  const worldCache = new Map<string, THREE.Matrix4>();
  const boneRestCache = new Map<string, THREE.Matrix4>();
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpScale = new THREE.Vector3();
  const tmpLocal = new THREE.Matrix4();
  let hasAny = false;

  const restBoneInArm = (armObj: SceneObject, boneId: string): THREE.Matrix4 => {
    const cacheKey = `${armObj.id}:${boneId}`;
    const hit = boneRestCache.get(cacheKey);
    if (hit) return hit;
    const armData = armObj.armature;
    if (!armData?.bones?.length) return new THREE.Matrix4();
    const bMap = new Map(armData.bones.map((b) => [b.id, b]));
    const chain: BoneData[] = [];
    let cur = bMap.get(boneId);
    const seenB = new Set<string>();
    while (cur && !seenB.has(cur.id)) {
      seenB.add(cur.id);
      chain.unshift(cur);
      cur = cur.parentId ? bMap.get(cur.parentId) : undefined;
    }
    const m = new THREE.Matrix4();
    for (const b of chain) {
      if (b.restLocalPos && b.restLocalQuat) {
        tmpPos.set(b.restLocalPos[0], b.restLocalPos[1], b.restLocalPos[2]);
        tmpQuat.set(b.restLocalQuat[0], b.restLocalQuat[1], b.restLocalQuat[2], b.restLocalQuat[3]);
        const rs = b.restLocalScale ?? [1, 1, 1];
        tmpScale.set(rs[0], rs[1], rs[2]);
        tmpLocal.compose(tmpPos, tmpQuat, tmpScale);
      } else {
        const head = tmpPos.set(b.head[0], b.head[1], b.head[2]);
        const dir = new THREE.Vector3(b.tail[0] - b.head[0], b.tail[1] - b.head[1], b.tail[2] - b.head[2]);
        if (dir.lengthSq() > 1e-6) tmpQuat.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
        else tmpQuat.identity();
        const rs = b.restLocalScale ?? [1, 1, 1];
        tmpScale.set(rs[0], rs[1], rs[2]);
        tmpLocal.compose(head, tmpQuat, tmpScale);
      }
      m.multiply(tmpLocal);
    }
    boneRestCache.set(cacheKey, m.clone());
    return m;
  };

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
      if (cur.boneAttachment && objById.has(cur.boneAttachment.armatureId)) break;
      cur = cur.parentId ? objById.get(cur.parentId) : undefined;
    }
    let m: THREE.Matrix4;
    if (chain[0]?.boneAttachment && objById.has(chain[0].boneAttachment.armatureId)) {
      const armObj = objById.get(chain[0].boneAttachment.armatureId)!;
      m = worldOf(armObj).clone().multiply(restBoneInArm(armObj, chain[0].boneAttachment.boneId));
    } else {
      const base = cur ? worldCache.get(cur.id) : undefined;
      m = base ? base.clone() : new THREE.Matrix4();
    }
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
    const wm = worldOf(obj);
    const positions = obj.mesh.positions;
    for (let i = 0; i < positions.length; i += 3) {
      p.set(positions[i], positions[i + 1], positions[i + 2]).applyMatrix4(wm);
      box.expandByPoint(p);
      hasAny = true;
    }
  }
  if (!hasAny) {
    for (const obj of objects) {
      if (obj.kind !== 'armature' || !obj.armature?.bones?.length) continue;
      const wm = worldOf(obj);
      for (const b of obj.armature.bones) {
        p.set(b.head[0], b.head[1], b.head[2]).applyMatrix4(wm);
        box.expandByPoint(p);
        p.set(b.tail[0], b.tail[1], b.tail[2]).applyMatrix4(wm);
        box.expandByPoint(p);
        hasAny = true;
      }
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
 * Seats an imported model (`objects`) so its combined lowest point rests flush on `groundY`.
 * Shifts all top-level roots by the same vertical offset so multi-part or multi-rig assets
 * remain structurally intact and never fragment onto Y = 0.
 */
export function groundObjectsToFloor(objects: SceneObject[], groundY = 0): void {
  const ids = new Set(objects.map((o) => o.id));
  const roots = objects.filter((o) => !o.parentId || !ids.has(o.parentId));
  const overall = computeObjectsWorldBounds(objects);
  if (!overall.hasGeometry) return;
  const dy = groundY - overall.min[1];
  if (Math.abs(dy) <= 1e-5) return;
  for (const root of roots) {
    root.transform.position = [
      root.transform.position[0],
      root.transform.position[1] + dy,
      root.transform.position[2],
    ];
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
      const minAbs = Math.min(absX, absY, absZ);
      const avgAbs = (absX + absY + absZ) / 3;
      if (minAbs > 1e-6 && avgAbs > 1e-6) {
        const s = avgAbs * scaleFactor;
        const needBakeAvg = Math.abs(s - 1) > 1e-5 || Math.abs(avgAbs - 1) > 1e-5;
        if (!needBakeAvg) continue;
        // Strip the overall magnitude factor while preserving exact aspect proportions/reflection signs on the root.
        r.transform.scale = [rx / avgAbs, ry / avgAbs, rz / avgAbs];
        if (Math.abs(scaleFactor - 1) > 1e-5) {
          r.transform.position = scaleVec3InPlace(r.transform.position, scaleFactor);
        }
        const subIds = collectSubtreeIds(objects, r.id);
        for (const id of subIds) {
          const o = byId.get(id);
          if (!o) continue;
          if (o.id !== r.id) o.transform.position = scaleVec3InPlace(o.transform.position, s);
          if (o.mesh?.positions.length) {
            const pos = o.mesh.positions;
            for (let i = 0; i < pos.length; i++) {
              pos[i] *= s;
              if ((i & 16383) === 0 && i > 0) await budget();
            }
          }
          if (o.mesh?.skinBindInvs?.length) {
            const bindInvs = o.mesh.skinBindInvs;
            const slots = Math.floor(bindInvs.length / 16);
            for (let slot = 0; slot < slots; slot++) {
              const base = slot * 16;
              bindInvs[base + 12] *= s;
              bindInvs[base + 13] *= s;
              bindInvs[base + 14] *= s;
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
        if (actions.length) {
          const invRootScale = 1 / avgAbs;
          for (const act of actions) {
            for (const trk of act.tracks) {
              if (!subIds.has(trk.targetId)) continue;
              if (trk.targetId === r.id && trk.path === 'position') {
                if (Math.abs(scaleFactor - 1) > 1e-5) {
                  for (const k of trk.keys) k.value = k.value.map((v) => v * scaleFactor);
                }
              } else if (trk.targetId === r.id && trk.path === 'scale') {
                if (Math.abs(invRootScale - 1) > 1e-5) {
                  for (const k of trk.keys) k.value = k.value.map((v) => v * invRootScale);
                }
              } else if (trk.path === 'position' || trk.path.endsWith('.position')) {
                if (Math.abs(s - 1) > 1e-5) {
                  for (const k of trk.keys) k.value = k.value.map((v) => v * s);
                }
              }
            }
          }
        }
        continue;
      }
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
      if (o.mesh?.skinBindInvs?.length) {
        const bindInvs = o.mesh.skinBindInvs;
        const slots = Math.floor(bindInvs.length / 16);
        for (let slot = 0; slot < slots; slot++) {
          const base = slot * 16;
          bindInvs[base + 12] *= s;
          bindInvs[base + 13] *= s;
          bindInvs[base + 14] *= s;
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

/**
 * Detects imported humanoid rigged characters whose rest-pose skeleton is lying flat
 * (common Z-up / sideways FBX/DAE/glTF exports) or upside down, and rotates their
 * top-level hierarchy root by the minimal 90°/180° axis-snapped quaternion to stand +Y up.
 */
function autoUprightImportedCharacters(objects: SceneObject[]): void {
  if (!objects.length) return;
  const objById = new Map<string, SceneObject>();
  for (const o of objects) objById.set(o.id, o);

  const worldCache = new Map<string, THREE.Matrix4>();
  const boneRestCache = new Map<string, THREE.Matrix4>();
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpScale = new THREE.Vector3();
  const tmpLocal = new THREE.Matrix4();

  const restBoneInArm = (armObj: SceneObject, boneId: string): THREE.Matrix4 => {
    const cacheKey = `${armObj.id}:${boneId}`;
    const hit = boneRestCache.get(cacheKey);
    if (hit) return hit;
    const armData = armObj.armature;
    if (!armData?.bones?.length) return new THREE.Matrix4();
    const bMap = new Map(armData.bones.map((b) => [b.id, b]));
    const chain: BoneData[] = [];
    let cur = bMap.get(boneId);
    const seenB = new Set<string>();
    while (cur && !seenB.has(cur.id)) {
      seenB.add(cur.id);
      chain.unshift(cur);
      cur = cur.parentId ? bMap.get(cur.parentId) : undefined;
    }
    const m = new THREE.Matrix4();
    for (const b of chain) {
      if (b.restLocalPos && b.restLocalQuat) {
        tmpPos.set(b.restLocalPos[0], b.restLocalPos[1], b.restLocalPos[2]);
        tmpQuat.set(b.restLocalQuat[0], b.restLocalQuat[1], b.restLocalQuat[2], b.restLocalQuat[3]);
        const rs = b.restLocalScale ?? [1, 1, 1];
        tmpScale.set(rs[0], rs[1], rs[2]);
        tmpLocal.compose(tmpPos, tmpQuat, tmpScale);
      } else {
        const head = tmpPos.set(b.head[0], b.head[1], b.head[2]);
        const dir = new THREE.Vector3(b.tail[0] - b.head[0], b.tail[1] - b.head[1], b.tail[2] - b.head[2]);
        if (dir.lengthSq() > 1e-6) tmpQuat.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
        else tmpQuat.identity();
        const rs = b.restLocalScale ?? [1, 1, 1];
        tmpScale.set(rs[0], rs[1], rs[2]);
        tmpLocal.compose(head, tmpQuat, tmpScale);
      }
      m.multiply(tmpLocal);
    }
    boneRestCache.set(cacheKey, m.clone());
    return m;
  };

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
      if (cur.boneAttachment && objById.has(cur.boneAttachment.armatureId)) break;
      cur = cur.parentId ? objById.get(cur.parentId) : undefined;
    }
    let m: THREE.Matrix4;
    if (chain[0]?.boneAttachment && objById.has(chain[0].boneAttachment.armatureId)) {
      const armObj = objById.get(chain[0].boneAttachment.armatureId)!;
      m = worldOf(armObj).clone().multiply(restBoneInArm(armObj, chain[0].boneAttachment.boneId));
    } else {
      const base = cur ? worldCache.get(cur.id) : undefined;
      m = base ? base.clone() : new THREE.Matrix4();
    }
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

  const normBoneName = (name: string) => name.toLowerCase().replace(/[:|./\\_-]+/g, ' ').trim();
  const boneWorldPos = (armObj: SceneObject, boneId: string): THREE.Vector3 => {
    const m = worldOf(armObj).clone().multiply(restBoneInArm(armObj, boneId));
    return new THREE.Vector3().setFromMatrixPosition(m);
  };

  const rotatedRoots = new Set<string>();
  const topReList = [
    /\bhead\b/,
    /\bneck\b/,
    /\bupper ?chest\b/,
    /\bchest\b/,
    /\bspine ?0?[234]\b/,
    /\bspine ?0?1\b/,
    /\bspine\b/,
  ];
  const baseReList = [
    /\b(foot|ankle|toe|toes|ball)\b/,
    /\b(shin|calf|lower ?leg|knee|leg|thigh|upleg)\b/,
    /\b(hips|hip|pelvis)\b/,
  ];

  for (const armObj of objects) {
    if (armObj.kind !== 'armature' || !armObj.armature?.bones?.length) continue;
    const bones = armObj.armature.bones;
    if (bones.length < 4) continue;

    let root = armObj;
    const seen = new Set<string>([root.id]);
    while (root.parentId && objById.has(root.parentId) && !seen.has(root.parentId)) {
      root = objById.get(root.parentId)!;
      seen.add(root.id);
    }
    if (rotatedRoots.has(root.id)) continue;

    const boneMap = (armObj.armature as { avatar?: { boneMap?: Record<string, string> } }).avatar?.boneMap;
    const validIds = new Set(bones.map((b) => b.id));

    let topPos: THREE.Vector3 | null = null;
    if (boneMap) {
      for (const slot of ['head', 'neck', 'upperChest', 'chest', 'spine']) {
        const bid = boneMap[slot];
        if (bid && validIds.has(bid)) {
          topPos = boneWorldPos(armObj, bid);
          break;
        }
      }
    }
    if (!topPos) {
      for (const re of topReList) {
        const match = bones.find((b) => re.test(normBoneName(b.name)));
        if (match) {
          topPos = boneWorldPos(armObj, match.id);
          break;
        }
      }
    }
    if (!topPos) continue;

    let basePos: THREE.Vector3 | null = null;
    if (boneMap) {
      const footPts: THREE.Vector3[] = [];
      for (const slot of ['leftFoot', 'rightFoot', 'leftToes', 'rightToes']) {
        const bid = boneMap[slot];
        if (bid && validIds.has(bid)) footPts.push(boneWorldPos(armObj, bid));
      }
      if (footPts.length > 0) {
        basePos = new THREE.Vector3();
        for (const p of footPts) basePos.add(p);
        basePos.multiplyScalar(1 / footPts.length);
      } else if (boneMap.hips && validIds.has(boneMap.hips)) {
        basePos = boneWorldPos(armObj, boneMap.hips);
      }
    }
    if (!basePos) {
      for (const re of baseReList) {
        const matches = bones.filter((b) => re.test(normBoneName(b.name)));
        if (matches.length > 0) {
          basePos = new THREE.Vector3();
          for (const b of matches) basePos.add(boneWorldPos(armObj, b.id));
          basePos.multiplyScalar(1 / matches.length);
          break;
        }
      }
    }
    if (!basePos) continue;

    const upVec = topPos.clone().sub(basePos);
    const len = upVec.length();
    if (len < 1e-4) continue;

    const horiz = Math.hypot(upVec.x, upVec.z);
    const lyingFlat = horiz > Math.abs(upVec.y) * 1.4;
    const upsideDown = upVec.y < -0.5 * len;
    if (!lyingFlat && !upsideDown) continue;

    const qFix = new THREE.Quaternion();
    const halfPi = Math.PI * 0.5;
    if (Math.abs(upVec.z) >= Math.abs(upVec.x) && Math.abs(upVec.z) >= Math.abs(upVec.y)) {
      qFix.setFromAxisAngle(new THREE.Vector3(1, 0, 0), upVec.z > 0 ? -halfPi : halfPi);
    } else if (Math.abs(upVec.x) >= Math.abs(upVec.y)) {
      qFix.setFromAxisAngle(new THREE.Vector3(0, 0, 1), upVec.x > 0 ? halfPi : -halfPi);
    } else if (upVec.y < 0) {
      qFix.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
    } else {
      continue;
    }

    const rEuler = new THREE.Euler(root.transform.rotation[0], root.transform.rotation[1], root.transform.rotation[2], 'XYZ');
    const rQuat = new THREE.Quaternion().setFromEuler(rEuler);
    rQuat.premultiply(qFix);
    const newEuler = new THREE.Euler().setFromQuaternion(rQuat, 'XYZ');
    root.transform.rotation = [newEuler.x, newEuler.y, newEuler.z];
    const rPos = new THREE.Vector3(root.transform.position[0], root.transform.position[1], root.transform.position[2]).applyQuaternion(qFix);
    root.transform.position = [rPos.x, rPos.y, rPos.z];
    rotatedRoots.add(root.id);
    worldCache.clear();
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
  // Orient lying-flat / upside-down humanoid characters upright before measuring bounds & grounding.
  autoUprightImportedCharacters(objects);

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
    const extraNames: string[] = [...materialNames, ...actions.map((a) => a.name).filter(Boolean)];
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
  if (effective.generateColliders) {
    applyAutoPhysicsToObjects(objects, true);
  }
}

export async function inspectModelFiles(files: File[]): Promise<ModelInspectInfo> {
  if (!files.length) throw new Error('Nenhum arquivo selecionado.');
  const expanded = await expandPackageFiles(files);
  if (!expanded.files.length) throw new Error('Nenhum arquivo válido encontrado no pacote.');
  const parsed = await parseThreeObjectFromFiles(expanded.files);
  parsed.scene.updateMatrixWorld(true);
  let meshCount = 0;
  let objectCount = 0;
  let verts = 0;
  let faces = 0;
  const bones = new Set<THREE.Bone>();
  const mats = new Set<string>();
  const extraNames: string[] = [];
  const box = new THREE.Box3();
  const tmpPos = new THREE.Vector3();
  parsed.scene.traverse((n) => {
    objectCount += 1;
    if (n.name) extraNames.push(n.name);
    if ((n as THREE.Bone).isBone) bones.add(n as THREE.Bone);
    const m = n as THREE.Mesh;
    if (m.isMesh && m.geometry) {
      meshCount += 1;
      const pos = m.geometry.getAttribute('position');
      const idx = m.geometry.getIndex();
      const vCount = pos?.count ?? 0;
      verts += vCount;
      faces += Math.round((idx ? idx.count : vCount) / 3);
      const sm = n as THREE.SkinnedMesh;
      if (sm.isSkinnedMesh && sm.skeleton) sm.skeleton.bones.forEach((b) => bones.add(b));
      const ms = Array.isArray(m.material) ? m.material : [m.material];
      ms.forEach((mat) => {
        if (mat) {
          mats.add(mat.uuid);
          if (mat.name) extraNames.push(mat.name);
        }
      });
      // Compute rest-pose world AABB directly from bindMatrix/matrixWorld so SkinnedMesh bounds match import bounds.
      if (pos && vCount > 0) {
        const refMat = sm.isSkinnedMesh && isFiniteMatrix4(sm.bindMatrix) ? sm.bindMatrix : m.matrixWorld;
        const step = vCount > 8000 ? Math.ceil(vCount / 4000) : 1;
        for (let i = 0; i < vCount; i += step) {
          tmpPos.fromBufferAttribute(pos, i).applyMatrix4(refMat);
          if (Number.isFinite(tmpPos.x) && Number.isFinite(tmpPos.y) && Number.isFinite(tmpPos.z)) {
            box.expandByPoint(tmpPos);
          }
        }
      }
    }
  });
  const size = box.isEmpty() ? new THREE.Vector3(1, 1, 1) : box.getSize(new THREE.Vector3());
  const format = (parsed.primaryFile.name.split('.').pop() ?? '').toUpperCase();
  const boundsSize: Vec3 = [size.x, size.y, size.z];
  const boneNames = [...bones].map((b) => b.name);
  for (const clip of parsed.animations) {
    if (clip.name) extraNames.push(clip.name);
  }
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
  const res = await buildImportedModel(cloned, fileName, collectionId, animations, options);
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
    report(`Preparando ${label}…`, 20);
    await yieldToMainThread();
    const expanded = await expandPackageFiles(files);
    if (!expanded.files.length) throw new Error('Nenhum arquivo válido encontrado no pacote.');
    const parsed = await parseThreeObjectFromFiles(expanded.files);
    report('Processando malhas, materiais e texturas…', 55);
    await yieldToMainThread();
    const res = await buildImportedModel(parsed.scene, parsed.primaryFile.name, collectionId, parsed.animations, options);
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
