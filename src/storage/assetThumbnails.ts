import { useEffect, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { createConfiguredGLTFLoader } from '../engine/io/gltfHelpers';
import { toBufferGeometry } from '../engine/geometry/meshData';
import type { MaterialData, SceneObject, TextureAsset, VfxEffectData } from '../types';
import { readDiskBinaryArrayBuffer, readDiskBinaryUrl } from './orviaFsClient';
import { isStandaloneApp } from '../lib/appRuntime';

const EMPTY_TEX_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=';
const IMAGE_URI_RE = /\.(png|jpe?g|webp|gif|bmp|avif|tga)$/i;

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function resolveRelativeDiskPath(baseRelPath: string, rawUri: string): string {
  const cleanBase = baseRelPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const dirParts = cleanBase.split('/').slice(0, -1);
  const rawClean = safeDecode(rawUri.split('?')[0].split('#')[0]).replace(/\\/g, '/');
  const uriParts = rawClean.split('/');
  const resolved = rawClean.startsWith('/') ? [] : [...dirParts];
  for (const part of uriParts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (resolved.length > 0) resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

function buildDiskModelManager(projectId: string, relPath: string): THREE.LoadingManager {
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((rawUrl) => {
    if (/^(data:|blob:|https?:)/i.test(rawUrl)) return rawUrl;
    if (isStandaloneApp()) {
      const cleanUri = rawUrl.split('?')[0].split('#')[0];
      return IMAGE_URI_RE.test(cleanUri) ? EMPTY_TEX_DATA_URL : rawUrl;
    }
    const resolved = resolveRelativeDiskPath(relPath, rawUrl);
    if (!resolved) {
      const cleanUri = rawUrl.split('?')[0].split('#')[0];
      return IMAGE_URI_RE.test(cleanUri) ? EMPTY_TEX_DATA_URL : rawUrl;
    }
    return `/api/projects/${encodeURIComponent(projectId)}/raw?path=${encodeURIComponent(resolved)}`;
  });
  return manager;
}

const THUMB_DIM = 96;
const MAX_CACHE_ENTRIES = 260;
const thumbCache = new Map<string, string>();
const inFlight = new Map<string, Promise<string | null>>();

type QueueTask = () => Promise<void>;
const gpuQueue: QueueTask[] = [];
let gpuWorkerRunning = false;

let sharedRenderer: THREE.WebGLRenderer | null = null;
let sharedEnvTex: THREE.Texture | null = null;
let softwareGlCached: boolean | null = null;

function isSoftwareGl(): boolean {
  if (softwareGlCached !== null) return softwareGlCached;
  if (typeof document === 'undefined') {
    softwareGlCached = true;
    return true;
  }
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) {
    softwareGlCached = true;
    return true;
  }
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param) || '');
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  softwareGlCached = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  return softwareGlCached;
}

function getOffscreenRenderer(): { renderer: THREE.WebGLRenderer; env: THREE.Texture } | null {
  if (typeof document === 'undefined') return null;
  if (sharedRenderer && sharedEnvTex) {
    return { renderer: sharedRenderer, env: sharedEnvTex };
  }
  try {
    const soft = isSoftwareGl();
    const renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: !soft,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(1);
    renderer.setSize(THUMB_DIM, THUMB_DIM, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setClearColor(0x000000, 0);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    const envTarget = pmrem.fromScene(room, 0.04);
    pmrem.dispose();
    (room as unknown as { dispose?: () => void }).dispose?.();

    sharedRenderer = renderer;
    sharedEnvTex = envTarget.texture;
    return { renderer: sharedRenderer, env: sharedEnvTex };
  } catch {
    return null;
  }
}

function setCachedThumb(key: string, url: string) {
  if (thumbCache.size >= MAX_CACHE_ENTRIES) {
    const first = thumbCache.keys().next().value;
    if (first) thumbCache.delete(first);
  }
  thumbCache.set(key, url);
}

function scheduleNextFrame(ms = 0): Promise<void> {
  return new Promise((resolve) => {
    if (ms > 0) {
      window.setTimeout(() => requestAnimationFrame(() => resolve()), ms);
    } else {
      requestAnimationFrame(() => resolve());
    }
  });
}

function enqueueGpuTask<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    gpuQueue.push(async () => {
      try {
        resolve(await fn());
      } catch (err) {
        reject(err);
      }
    });
    if (!gpuWorkerRunning) {
      gpuWorkerRunning = true;
      void drainGpuQueue();
    }
  });
}

async function drainGpuQueue() {
  const soft = isSoftwareGl();
  while (gpuQueue.length > 0) {
    const task = gpuQueue.shift()!;
    await task();
    await scheduleNextFrame(soft ? 45 : 0);
  }
  gpuWorkerRunning = false;
}

function loadThreeTextureFromDataUrl(dataUrl: string, srgb = true): Promise<THREE.Texture | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const tex = new THREE.Texture(img);
      tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.needsUpdate = true;
      resolve(tex);
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function createStudioThumbScene(env: THREE.Texture) {
  const scene = new THREE.Scene();
  scene.environment = env;
  const key = new THREE.DirectionalLight(0xfff4e0, 2.2);
  key.position.set(3.2, 4.5, 4.0);
  scene.add(key);

  const fill = new THREE.HemisphereLight(0x9ec5ff, 0x1b2030, 0.95);
  scene.add(fill);

  const rim = new THREE.DirectionalLight(0x88ccff, 1.35);
  rim.position.set(-3.5, 2.2, -3.5);
  scene.add(rim);

  return scene;
}

function disposeThreeTree(root: THREE.Object3D) {
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mat of mats) {
      for (const val of Object.values(mat)) {
        if (val && (val as THREE.Texture).isTexture) {
          (val as THREE.Texture).dispose();
        }
      }
      mat.dispose();
    }
  });
}

export async function renderImageThumbnail(cacheKey: string, srcUrl: string): Promise<string | null> {
  const hit = thumbCache.get(cacheKey);
  if (hit) return hit;
  const existing = inFlight.get(cacheKey);
  if (existing) return existing;

  const p = (async () => {
    try {
      const url = await new Promise<string | null>((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const w = img.naturalWidth || img.width || THUMB_DIM;
          const h = img.naturalHeight || img.height || THUMB_DIM;
          if (w <= THUMB_DIM && h <= THUMB_DIM && srcUrl.startsWith('data:')) {
            resolve(srcUrl);
            return;
          }
          const canvas = document.createElement('canvas');
          canvas.width = THUMB_DIM;
          canvas.height = THUMB_DIM;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          const scale = Math.min(THUMB_DIM / w, THUMB_DIM / h);
          const dw = Math.max(1, Math.round(w * scale));
          const dh = Math.max(1, Math.round(h * scale));
          ctx.clearRect(0, 0, THUMB_DIM, THUMB_DIM);
          ctx.drawImage(img, (THUMB_DIM - dw) * 0.5, (THUMB_DIM - dh) * 0.5, dw, dh);
          resolve(canvas.toDataURL('image/png'));
        };
        img.onerror = () => resolve(null);
        img.src = srcUrl;
      });
      if (url) setCachedThumb(cacheKey, url);
      return url;
    } finally {
      inFlight.delete(cacheKey);
    }
  })();

  inFlight.set(cacheKey, p);
  return p;
}

export async function renderMaterialThumbnail(
  cacheKey: string,
  mat: MaterialData,
  textures: TextureAsset[],
): Promise<string | null> {
  const hit = thumbCache.get(cacheKey);
  if (hit) return hit;
  const existing = inFlight.get(cacheKey);
  if (existing) return existing;

  const p = enqueueGpuTask(async () => {
    try {
      const ctx = getOffscreenRenderer();
      if (!ctx) return null;
      const { renderer, env } = ctx;
      const scene = createStudioThumbScene(env);

      const texById = new Map(textures.map((t) => [t.id, t]));
      const loadedTex: THREE.Texture[] = [];
      const albedoAsset = mat.textureId ? texById.get(mat.textureId) : undefined;
      const mapTex = albedoAsset?.dataUrl ? await loadThreeTextureFromDataUrl(albedoAsset.dataUrl, true) : null;
      if (mapTex) loadedTex.push(mapTex);

      const roughAsset = mat.roughnessTextureId ? texById.get(mat.roughnessTextureId) : undefined;
      const roughTex = roughAsset?.dataUrl ? await loadThreeTextureFromDataUrl(roughAsset.dataUrl, false) : null;
      if (roughTex) loadedTex.push(roughTex);

      const phys = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(mat.color || '#cbd5e1'),
        metalness: mat.metallic ?? 0,
        roughness: Math.max(0.05, mat.roughness ?? 0.5),
        emissive: new THREE.Color(mat.emissive || '#000000'),
        emissiveIntensity: mat.emissiveIntensity ?? 0,
        clearcoat: mat.clearcoat ?? 0,
        clearcoatRoughness: mat.clearcoatRoughness ?? 0.1,
        opacity: mat.opacity ?? 1,
        transparent: Boolean(mat.transparent || (mat.opacity ?? 1) < 0.99),
        map: mapTex,
        roughnessMap: roughTex,
      });

      const geo = new THREE.SphereGeometry(0.95, 28, 24);
      const sphere = new THREE.Mesh(geo, phys);
      scene.add(sphere);

      const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 20);
      camera.position.set(1.6, 1.1, 2.5);
      camera.lookAt(0, 0, 0);

      renderer.render(scene, camera);
      const url = renderer.domElement.toDataURL('image/png');

      geo.dispose();
      phys.dispose();
      for (const t of loadedTex) t.dispose();
      setCachedThumb(cacheKey, url);
      return url;
    } catch {
      return null;
    } finally {
      inFlight.delete(cacheKey);
    }
  });

  inFlight.set(cacheKey, p);
  return p;
}

function buildPreviewMeshGroup(
  objects: SceneObject[],
  materials: MaterialData[],
): THREE.Group {
  const group = new THREE.Group();
  const matById = new Map(materials.map((m) => [m.id, m]));
  const objById = new Map(objects.map((o) => [o.id, o]));

  const worldCache = new Map<string, THREE.Matrix4>();
  const worldOf = (obj: SceneObject): THREE.Matrix4 => {
    const c = worldCache.get(obj.id);
    if (c) return c;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(obj.transform.position[0], obj.transform.position[1], obj.transform.position[2]),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(obj.transform.rotation[0], obj.transform.rotation[1], obj.transform.rotation[2], 'XYZ')),
      new THREE.Vector3(obj.transform.scale[0], obj.transform.scale[1], obj.transform.scale[2]),
    );
    if (obj.parentId && objById.has(obj.parentId)) {
      m.premultiply(worldOf(objById.get(obj.parentId)!));
    }
    worldCache.set(obj.id, m);
    return m;
  };

  let meshCount = 0;
  for (const obj of objects) {
    if (obj.kind !== 'mesh' || !obj.mesh?.positions.length || obj.isSprite2d) continue;
    if (++meshCount > 48) break;
    const geo = toBufferGeometry(obj.mesh, false, true);
    const matData = obj.mesh.materialId ? matById.get(obj.mesh.materialId) : undefined;
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(matData?.color || '#b8c4d4'),
      roughness: Math.max(0.08, matData?.roughness ?? 0.48),
      metalness: matData?.metallic ?? 0.12,
      emissive: new THREE.Color(matData?.emissive || '#000000'),
      emissiveIntensity: matData?.emissiveIntensity ?? 0,
      vertexColors: Boolean(obj.mesh.colors?.length),
      side: matData?.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    });
    const m = new THREE.Mesh(geo, mat);
    m.applyMatrix4(worldOf(obj));
    group.add(m);
  }
  return group;
}

function frameAndRenderGroup(
  renderer: THREE.WebGLRenderer,
  env: THREE.Texture,
  root: THREE.Object3D,
): string | null {
  const scene = createStudioThumbScene(env);
  scene.add(root);
  root.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) return null;

  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  const radius = Math.max(0.05, size.length() * 0.5);

  const camera = new THREE.PerspectiveCamera(36, 1, Math.max(0.001, radius * 0.02), Math.max(50, radius * 20));
  const dist = radius / Math.sin(THREE.MathUtils.degToRad(18)) * 1.1;
  camera.position.set(center.x + dist * 0.65, center.y + dist * 0.45, center.z + dist * 0.72);
  camera.lookAt(center);

  renderer.render(scene, camera);
  return renderer.domElement.toDataURL('image/png');
}

export async function renderSceneObjectsModelThumbnail(
  cacheKey: string,
  objects: SceneObject[],
  materials: MaterialData[],
): Promise<string | null> {
  const hit = thumbCache.get(cacheKey);
  if (hit) return hit;
  const existing = inFlight.get(cacheKey);
  if (existing) return existing;

  const p = enqueueGpuTask(async () => {
    try {
      const ctx = getOffscreenRenderer();
      if (!ctx) return null;
      const group = buildPreviewMeshGroup(objects, materials);
      const url = frameAndRenderGroup(ctx.renderer, ctx.env, group);
      disposeThreeTree(group);
      if (url) setCachedThumb(cacheKey, url);
      return url;
    } catch {
      return null;
    } finally {
      inFlight.delete(cacheKey);
    }
  });

  inFlight.set(cacheKey, p);
  return p;
}

export async function renderDiskModelFileThumbnail(
  cacheKey: string,
  projectId: string,
  relPath: string,
): Promise<string | null> {
  const hit = thumbCache.get(cacheKey);
  if (hit) return hit;
  const existing = inFlight.get(cacheKey);
  if (existing) return existing;

  const p = enqueueGpuTask(async () => {
    try {
      const ctx = getOffscreenRenderer();
      if (!ctx) return null;
      const buf = await readDiskBinaryArrayBuffer(projectId, relPath);
      if (!buf || buf.byteLength > 28 * 1024 * 1024) return null; // Skip giant >28MB un-indexed raw preview reads if needed
      const lower = relPath.toLowerCase();
      const manager = buildDiskModelManager(projectId, relPath);
      let root: THREE.Object3D | null = null;
      if (lower.endsWith('.glb') || lower.endsWith('.gltf')) {
        const loader = createConfiguredGLTFLoader(manager);
        const gltf = await loader.parseAsync(buf, '');
        root = gltf.scene;
      } else if (lower.endsWith('.obj')) {
        root = new OBJLoader(manager).parse(new TextDecoder().decode(buf));
      } else if (lower.endsWith('.fbx')) {
        root = new FBXLoader(manager).parse(buf, '');
      } else if (lower.endsWith('.stl')) {
        const geo = new STLLoader().parse(buf);
        geo.computeVertexNormals();
        root = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.48, metalness: 0.1 }));
      }
      if (!root) return null;
      const url = frameAndRenderGroup(ctx.renderer, ctx.env, root);
      disposeThreeTree(root);
      if (url) setCachedThumb(cacheKey, url);
      return url;
    } catch {
      return null;
    } finally {
      inFlight.delete(cacheKey);
    }
  });

  inFlight.set(cacheKey, p);
  return p;
}

export function renderVfxThumbnail(cacheKey: string, vfx: VfxEffectData): string | null {
  const hit = thumbCache.get(cacheKey);
  if (hit) return hit;
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = THUMB_DIM;
  canvas.height = THUMB_DIM;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#090b10';
  ctx.fillRect(0, 0, THUMB_DIM, THUMB_DIM);

  const visibleLayers = (vfx.layers || []).filter((l) => l.enabled);
  const c1 = visibleLayers[0]?.colorStops?.[0]?.color || visibleLayers[0]?.shaderColorA || '#38bdf8';
  const c2 = visibleLayers[0]?.colorStops?.[1]?.color || visibleLayers[0]?.shaderColorB || '#f97316';

  const grad = ctx.createRadialGradient(48, 48, 4, 48, 48, 42);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.28, c1);
  grad.addColorStop(0.7, `${c2}66`);
  grad.addColorStop(1, 'transparent');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, THUMB_DIM, THUMB_DIM);

  // Draw symbolic dots/trails reflecting active VFX layer composition
  ctx.globalCompositeOperation = 'lighter';
  visibleLayers.forEach((layer, li) => {
    const col = layer.colorStops?.[0]?.color || layer.shaderColorA || '#38bdf8';
    ctx.fillStyle = col;
    ctx.strokeStyle = col;
    if (layer.kind === 'ribbon') {
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(18, 66 - li * 8);
      ctx.bezierCurveTo(36, 20, 60, 74, 78, 28);
      ctx.stroke();
    } else if (layer.kind === 'mesh') {
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(48, 52, 26, 12, -0.35 + li * 0.4, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2 + li * 0.6;
        const r = 12 + (i % 3) * 10;
        ctx.beginPath();
        ctx.arc(48 + Math.cos(ang) * r, 48 + Math.sin(ang) * r * 0.75, 2.2 + (i % 2), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });
  ctx.globalCompositeOperation = 'source-over';

  const url = canvas.toDataURL('image/png');
  setCachedThumb(cacheKey, url);
  return url;
}

export function getCachedThumbnail(cacheKey: string): string | null {
  return thumbCache.get(cacheKey) ?? null;
}

export async function resolveDiskImageThumbnail(
  cacheKey: string,
  projectId: string,
  relPath: string,
): Promise<string | null> {
  const hit = getCachedThumbnail(cacheKey);
  if (hit) return hit;
  const rawUrl = await readDiskBinaryUrl(projectId, relPath);
  if (!rawUrl) return null;
  return renderImageThumbnail(cacheKey, rawUrl);
}

export function useAssetThumbnail(
  cacheKey: string | null,
  loader: (() => Promise<string | null> | string | null) | null,
): string | null {
  const [url, setUrl] = useState<string | null>(() => (cacheKey ? thumbCache.get(cacheKey) ?? null : null));

  useEffect(() => {
    if (!cacheKey || !loader) {
      setUrl(null);
      return;
    }
    const cached = thumbCache.get(cacheKey);
    if (cached) {
      setUrl(cached);
      return;
    }
    let alive = true;
    const res = loader();
    if (typeof res === 'string' || res === null) {
      setUrl(res);
      return;
    }
    void res.then((out) => {
      if (alive && out) setUrl(out);
    });
    return () => { alive = false; };
  }, [cacheKey]);

  return url;
}
