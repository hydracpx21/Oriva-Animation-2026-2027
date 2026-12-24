import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import type { ID, MaterialData, MeshData, Project, SceneObject, SkyboxData, TextureAsset, Transform, Vec3 } from '../../types';
import { evaluateModifiers } from '../modifiers/modifiers';
import { toBufferGeometry } from '../geometry/meshData';
import { baseObject, defaultMaterial, downloadBlob, uid } from '../../lib/utils';

export const SUPPORTED_MODEL_ACCEPT = '.glb,.gltf,.obj,.fbx,.stl,.dae,.ply,.3mf';
export const SUPPORTED_SKYBOX_ACCEPT = '.hdr,.exr,.png,.jpg,.jpeg,.webp,.glb,.gltf,.fbx,.obj,.dae,.stl,.ply,.3mf';

async function parseThreeObjectFromArrayBuffer(buf: ArrayBuffer, filename: string): Promise<THREE.Object3D> {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'glb' || ext === 'gltf') {
    const gltf = await new GLTFLoader().parseAsync(buf, '');
    return gltf.scene;
  }
  if (ext === 'obj') {
    const text = new TextDecoder().decode(buf);
    return new OBJLoader().parse(text);
  }
  if (ext === 'fbx') {
    const group = new FBXLoader().parse(buf, '');
    return group;
  }
  if (ext === 'stl') {
    const geo = new STLLoader().parse(buf);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#d2d6dc', roughness: 0.55, metalness: 0.05 }));
  }
  if (ext === 'dae') {
    const text = new TextDecoder().decode(buf);
    const collada = new ColladaLoader().parse(text, '');
    return collada.scene;
  }
  if (ext === 'ply') {
    const geo = new PLYLoader().parse(buf);
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    const hasColors = Boolean(geo.getAttribute('color'));
    return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: hasColors ? '#ffffff' : '#d2d6dc', vertexColors: hasColors, roughness: 0.58, metalness: 0.04 }));
  }
  if (ext === '3mf') {
    return new ThreeMFLoader().parse(buf);
  }
  throw new Error(`Formato não suportado (.${ext}). Use GLB, glTF, FBX, OBJ, STL, DAE, PLY ou 3MF.`);
}

export function dataUrlToArrayBuffer(dataUrl: string): ArrayBuffer {
  const comma = dataUrl.indexOf(',');
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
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
    tex.needsUpdate = true;
    return { texture: tex };
  }
  if (skybox.kind === 'hdr') {
    const buf = dataUrlToArrayBuffer(skybox.dataUrl);
    const parsed = new RGBELoader().parse(buf);
    const tex = new THREE.DataTexture(parsed.data, parsed.width, parsed.height, THREE.RGBAFormat, parsed.type as THREE.TextureDataType);
    tex.colorSpace = THREE.LinearSRGBColorSpace;
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.flipY = true;
    tex.needsUpdate = true;
    return { texture: tex };
  }
  if (skybox.kind === 'exr') {
    const buf = dataUrlToArrayBuffer(skybox.dataUrl);
    const parsed = new EXRLoader().parse(buf);
    const tex = new THREE.DataTexture(parsed.data, parsed.width, parsed.height, parsed.format as THREE.PixelFormat, parsed.type as THREE.TextureDataType);
    tex.colorSpace = THREE.LinearSRGBColorSpace;
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.flipY = true;
    tex.needsUpdate = true;
    return { texture: tex };
  }
  const buf = dataUrlToArrayBuffer(skybox.dataUrl);
  const obj = await parseThreeObjectFromArrayBuffer(buf, `skybox.${skybox.format}`);
  return { model: obj };
}

function composeWorld(project: Project, obj: SceneObject): THREE.Matrix4 {
  const chain: SceneObject[] = [];
  let cur: SceneObject | undefined = obj;
  while (cur) { chain.unshift(cur); cur = project.objects.find((o) => o.id === cur!.parentId); }
  const m = new THREE.Matrix4();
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

export async function exportScene(project: Project, format: 'glb' | 'obj'): Promise<Blob> {
  const scene = new THREE.Scene();
  const matById = new Map<string, THREE.MeshStandardMaterial>();
  for (const m of project.materials) {
    matById.set(m.id, new THREE.MeshStandardMaterial({
      color: m.color, roughness: m.roughness, metalness: m.metallic,
      emissive: m.emissive, emissiveIntensity: m.emissiveIntensity,
      opacity: m.opacity, transparent: m.transparent, side: m.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    }));
  }
  for (const obj of project.objects) {
    if (obj.kind === 'mesh' && obj.mesh) {
      const evaluated = evaluateModifiers({ positions: obj.mesh.positions, faces: obj.mesh.faces }, obj.modifiers ?? []);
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

export async function downloadScene(project: Project, format: 'glb' | 'obj') {
  const blob = await exportScene(project, format);
  downloadBlob(blob, `${project.name.replace(/[^\w\-]+/g, '-').toLowerCase()}.${format}`);
}

function localTransform(node: THREE.Object3D): Transform {
  if (node.matrixAutoUpdate) node.updateMatrix();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  node.matrix.decompose(position, quaternion, scale);
  const euler = new THREE.Euler().setFromQuaternion(quaternion, 'XYZ');
  return {
    position: [position.x, position.y, position.z],
    rotation: [euler.x, euler.y, euler.z],
    scale: [scale.x, scale.y, scale.z],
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
): MeshData | null {
  const pos = geometry.getAttribute('position');
  if (!pos) return null;
  const uv = geometry.getAttribute('uv') ?? geometry.getAttribute('uv1');
  const normal = geometry.getAttribute('normal');
  const color = geometry.getAttribute('color');
  const index = geometry.getIndex();
  const total = index ? index.count : pos.count;
  const begin = Math.max(0, Math.min(total, Math.floor(start / 3) * 3));
  const end = count < 0 ? total : Math.min(total, begin + Math.floor(count / 3) * 3);
  const remap = new Map<number, number>();
  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const faces: number[][] = [];

  const vertex = (oldIndex: number): number => {
    const hit = remap.get(oldIndex);
    if (hit !== undefined) return hit;
    const next = positions.length / 3;
    remap.set(oldIndex, next);
    positions.push(pos.getX(oldIndex), pos.getY(oldIndex), pos.getZ(oldIndex));
    if (uv) uvs.push(uv.getX(oldIndex), uv.getY(oldIndex));
    if (normal) normals.push(normal.getX(oldIndex), normal.getY(oldIndex), normal.getZ(oldIndex));
    if (color) colors.push(color.getX(oldIndex), color.getY(oldIndex), color.getZ(oldIndex));
    return next;
  };

  for (let i = begin; i + 2 < end; i += 3) {
    const a = index ? index.getX(i) : i;
    const b = index ? index.getX(i + 1) : i + 1;
    const c = index ? index.getX(i + 2) : i + 2;
    if (a === b || b === c || a === c) continue;
    faces.push([vertex(a), vertex(b), vertex(c)]);
  }
  if (!positions.length || !faces.length) return null;
  const data: MeshData = { positions, faces };
  if (uvs.length) data.uvs = uvs;
  if (normals.length) data.normals = normals;
  if (colors.length) data.colors = colors;
  return data;
}

interface MeshPart {
  data: MeshData;
  materialIndex: number;
}

function meshParts(geometry: THREE.BufferGeometry): MeshPart[] {
  const index = geometry.getIndex();
  const total = index ? index.count : geometry.getAttribute('position')?.count ?? 0;
  const groups = geometry.groups.length
    ? geometry.groups
    : [{ start: 0, count: total, materialIndex: 0 }];
  const parts: MeshPart[] = [];
  for (const group of groups) {
    const data = geometryToMeshData(geometry, group.start, group.count);
    if (data) parts.push({ data, materialIndex: group.materialIndex ?? 0 });
  }
  return parts;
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
  const image = tex.image ?? (tex.source as any)?.data;
  if (!image) return null;
  if (typeof image.decode === 'function') await image.decode().catch(() => undefined);
  const width = image.width || image.videoWidth || image.naturalWidth || 0;
  const height = image.height || image.videoHeight || image.naturalHeight || 0;
  if (!width || !height) return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  try {
    if (image instanceof ImageData) ctx.putImageData(image, 0, 0);
    else ctx.drawImage(image, 0, 0, width, height);
  } catch {
    return null;
  }
  const asset: TextureAsset = {
    id: uid('tex_'),
    name: tex.name || fallbackName,
    dataUrl: canvas.toDataURL('image/png'),
    width,
    height,
    flipY: tex.flipY !== false,
  };
  textures.push(asset);
  cache.set(tex, asset.id);
  return asset.id;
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
      mat.transparent = std.opacity < 0.995;
      mat.doubleSided = std.side === THREE.DoubleSide;
      mat.flatShading = std.flatShading;
      mat.wireframe = std.wireframe;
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

export async function importModelFile(file: File, collectionId: string): Promise<{ objects: SceneObject[]; materials: MaterialData[]; textures: TextureAsset[] }> {
  const name = file.name.replace(/\.[^.]+$/, '');
  const materials: MaterialData[] = [];
  const textures: TextureAsset[] = [];
  const objects: SceneObject[] = [];
  const textureCache = new Map<THREE.Texture, string>();
  const materialCache = new Map<string, Promise<MaterialData>>();
  const root = new THREE.Group();
  let rootNode: THREE.Object3D;

  const buf = await file.arrayBuffer();
  rootNode = await parseThreeObjectFromArrayBuffer(buf, file.name);
  root.add(rootNode);
  root.updateMatrixWorld(true);

  const makeEmpty = (node: THREE.Object3D, parentId: ID | null, transform: Transform): SceneObject => {
    const obj = baseObject('empty', node.name || `${name} · grupo`, collectionId);
    obj.parentId = parentId;
    obj.transform = transform;
    obj.visible = node.visible !== false;
    obj.helperHidden = true;
    objects.push(obj);
    return obj;
  };

  const walk = async (node: THREE.Object3D, parentId: ID | null, isRoot: boolean) => {
    const mesh = node as THREE.Mesh;
    const hasMesh = Boolean(mesh.isMesh && mesh.geometry);
    const transform = localTransform(node);
    let nodeId = parentId;

    if (hasMesh) {
      const parts = meshParts(mesh.geometry);
      if (parts.length) {
        const sources = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        if (parts.length === 1) {
          const part = parts[0];
          const src = sources[part.materialIndex] ?? sources[0];
          const mat = await materialFromSource(src, node.name || name, textures, textureCache, materialCache, Boolean(part.data.colors));
          if (!materials.includes(mat)) materials.push(mat);
          const obj: SceneObject = {
            ...baseObject('mesh', node.name || `${name} · ${objects.length + 1}`, collectionId),
            parentId,
            transform,
            visible: node.visible !== false,
            mesh: { ...part.data, primitive: 'custom', materialId: mat.id },
            modifiers: [],
          };
          objects.push(obj);
          nodeId = obj.id;
        } else {
          const parent = makeEmpty(node, parentId, transform);
          nodeId = parent.id;
          for (let i = 0; i < parts.length; i++) {
            const part = parts[i];
            const src = sources[part.materialIndex] ?? sources[0];
            const mat = await materialFromSource(src, `${node.name || name} · ${i + 1}`, textures, textureCache, materialCache, Boolean(part.data.colors));
            if (!materials.includes(mat)) materials.push(mat);
            const obj: SceneObject = {
              ...baseObject('mesh', `${node.name || name} · ${i + 1}`, collectionId),
              parentId: nodeId,
              transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
              visible: node.visible !== false,
              mesh: { ...part.data, primitive: 'custom', materialId: mat.id },
              modifiers: [],
            };
            objects.push(obj);
          }
        }
      }
    } else if (!isIdentityTransform(transform) || (!isRoot && node.children.length > 0)) {
      const parent = makeEmpty(node, parentId, transform);
      nodeId = parent.id;
    }

    for (const child of node.children) await walk(child, nodeId, false);
  };

  await walk(rootNode, null, true);

  if (!objects.some((o) => o.kind === 'mesh')) throw new Error('Nenhuma malha encontrada no arquivo.');
  return { objects, materials, textures };
}

export function transformOf(position: Vec3, rotation: Vec3, scale: Vec3): Transform {
  return { position, rotation, scale };
}
