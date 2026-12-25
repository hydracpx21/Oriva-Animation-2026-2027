import * as THREE from 'three';
import { createConfiguredGLTFLoader, isValidGltfBuffer } from './gltfHelpers';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
import type { Vec3 } from '../../types';

export interface ObjaverseLicenseInfo {
  raw: string | null;
  code: string;
  label: string;
  url: string | null;
  commercialUse: 'allowed' | 'restricted' | 'unknown';
  attributionRequired: boolean | null;
  shareAlike: boolean;
  requiresReview: boolean;
  summary: string;
}

export interface ObjaverseCatalogItem {
  id: string;
  sha256: string;
  title: string;
  source: 'sketchfab' | 'smithsonian' | 'github' | 'thingiverse';
  fileType: string;
  fileIdentifier: string;
  sourceUrl: string;
  author: string | null;
  repo: string | null;
  thumbnail: string | null;
  sketchfabUid: string | null;
  embedUrl: string | null;
  faceCount: number | null;
  vertexCount: number | null;
  categories: string[];
  license: ObjaverseLicenseInfo;
  downloadable: boolean;
  downloadKind: 'objaverse_glb' | 'smithsonian_glb' | 'github_raw' | 'external_only';
  directRawUrl: string | null;
  baseAssetDirUrl: string | null;
}

export interface ObjaverseStats {
  total: number;
  sources: Record<string, number>;
  updatedAt: string;
}

export interface ObjaverseSearchParams {
  q?: string;
  source?: 'all' | 'sketchfab' | 'smithsonian' | 'github' | 'thingiverse';
  fileType?: string;
  license?: 'all' | 'commercial' | 'cc0' | 'cc-by' | 'mit' | 'apache' | 'specified';
  offset?: number;
  length?: number;
}

export interface ObjaverseSearchResponse {
  total: number;
  offset: number;
  length: number;
  partial: boolean;
  items: ObjaverseCatalogItem[];
}

export interface ObjaverseCategoryPreset {
  id: string;
  label: string;
  query: string;
  source?: ObjaverseSearchParams['source'];
}

export const OBJAVERSE_CATEGORIES: ObjaverseCategoryPreset[] = [
  { id: 'featured', label: 'Destaques (Com Miniatura)', query: '', source: 'sketchfab' },
  { id: 'all_sources', label: 'Todos os 10M+', query: '', source: 'all' },
  { id: 'smithsonian', label: 'Acervo Smithsonian', query: '', source: 'smithsonian' },
  { id: 'characters', label: 'Personagens', query: 'character' },
  { id: 'animals', label: 'Animais', query: 'animal' },
  { id: 'vehicles', label: 'Veículos', query: 'car' },
  { id: 'architecture', label: 'Arquitetura', query: 'building' },
  { id: 'furniture', label: 'Mobília', query: 'chair' },
  { id: 'nature', label: 'Natureza & Árvores', query: 'tree' },
  { id: 'props', label: 'Props & Armas', query: 'sword' },
  { id: 'robots', label: 'Robôs & Sci-Fi', query: 'robot' },
  { id: 'statues', label: 'Esculturas & Arte', query: 'statue' },
  { id: 'food', label: 'Alimentos', query: 'food' },
];

export const SOURCE_LABELS: Record<ObjaverseCatalogItem['source'], string> = {
  sketchfab: 'Sketchfab',
  smithsonian: 'Smithsonian',
  github: 'GitHub',
  thingiverse: 'Thingiverse',
};

export async function fetchObjaverseStats(signal?: AbortSignal): Promise<ObjaverseStats> {
  const res = await fetch('/api/objaverse/stats', { signal });
  if (!res.ok) {
    throw new Error('Não foi possível obter os dados do catálogo Orvia Model.');
  }
  return (await res.json()) as ObjaverseStats;
}

export async function searchObjaverse(
  params: ObjaverseSearchParams,
  signal?: AbortSignal,
): Promise<ObjaverseSearchResponse> {
  const qs = new URLSearchParams();
  if (params.q?.trim()) qs.set('q', params.q.trim());
  if (params.source && params.source !== 'all') qs.set('source', params.source);
  if (params.fileType && params.fileType !== 'all') qs.set('fileType', params.fileType);
  if (params.license && params.license !== 'all') qs.set('license', params.license);
  qs.set('offset', String(Math.max(0, params.offset ?? 0)));
  qs.set('length', String(Math.min(24, Math.max(1, params.length ?? 12))));

  const res = await fetch(`/api/objaverse/search?${qs.toString()}`, { signal });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || 'Falha ao consultar o catálogo Orvia Model.');
  }
  return (await res.json()) as ObjaverseSearchResponse;
}

export async function fetchSketchfabItemMeta(
  uid: string,
  signal?: AbortSignal,
): Promise<{
  downloadable: boolean;
  downloadKind: 'objaverse_glb' | 'external_only';
  license: ObjaverseLicenseInfo | null;
}> {
  const res = await fetch(`/api/objaverse/item-meta?uid=${encodeURIComponent(uid)}`, { signal });
  if (!res.ok) {
    throw new Error('Falha ao verificar disponibilidade deste modelo.');
  }
  return (await res.json()) as {
    downloadable: boolean;
    downloadKind: 'objaverse_glb' | 'external_only';
    license: ObjaverseLicenseInfo | null;
  };
}

export interface DownloadedObjaversePayload {
  scene: THREE.Object3D;
  animations: THREE.AnimationClip[];
  files: File[];
  primaryName: string;
  meshCount: number;
  verts: number;
  faces: number;
  bones: number;
  materials: number;
  boundsSize: Vec3;
  sizeBytes: number;
}

function safeFileNameFromItem(item: ObjaverseCatalogItem): string {
  const cleanTitle = item.title
    .replace(/[^\p{L}\p{N}\s\-_]+/gu, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 60) || 'orvia_model';
  const ext = item.downloadKind === 'objaverse_glb' || item.downloadKind === 'smithsonian_glb'
    ? 'glb'
    : (item.fileType || 'glb').toLowerCase();
  return `${cleanTitle}.${ext}`;
}

function resolveCompanionProxyUrl(rawRef: string, baseDirUrl: string | null): string {
  if (/^(data:|blob:)/i.test(rawRef)) return rawRef;
  if (!baseDirUrl) return rawRef;
  try {
    const resolved = new URL(rawRef, baseDirUrl);
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== 'raw.githubusercontent.com') {
      return rawRef;
    }
    return `/api/objaverse/companion?url=${encodeURIComponent(resolved.toString())}`;
  } catch {
    return rawRef;
  }
}

export async function downloadObjaverseAsset(
  item: ObjaverseCatalogItem,
  options?: { signal?: AbortSignal; onProgress?: (loaded: number, total: number) => void },
): Promise<ArrayBuffer> {
  const qs = new URLSearchParams();
  qs.set('source', item.source);
  if (item.source === 'sketchfab' && item.sketchfabUid) {
    qs.set('uid', item.sketchfabUid);
  } else if (item.directRawUrl) {
    qs.set('url', item.directRawUrl);
  } else {
    throw new Error('Este item não possui link de download direto disponível.');
  }

  const res = await fetch(`/api/objaverse/download?${qs.toString()}`, {
    signal: options?.signal,
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Falha ao baixar modelo (HTTP ${res.status}).`);
  }

  const total = Number(res.headers.get('content-length') || 0);
  if (!res.body) {
    return res.arrayBuffer();
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      options?.onProgress?.(loaded, total);
    }
  }
  const merged = new Uint8Array(loaded);
  let pos = 0;
  for (const c of chunks) {
    merged.set(c, pos);
    pos += c.byteLength;
  }
  return merged.buffer;
}

function extractMtlTextureRefs(mtlText: string): string[] {
  const refs = new Set<string>();
  const re = /^\s*(?:map_Kd|map_Ka|map_Ks|map_Ns|map_d|map_Bump|bump|norm|disp)\s+(?:-[a-zA-Z]+\s+[^\s]+\s+)*(.+?)\s*$/gim;
  let m: RegExpExecArray | null;
  while ((m = re.exec(mtlText)) !== null) {
    const val = m[1]?.trim();
    if (val && !/^(data:|blob:|https?:)/i.test(val)) refs.add(val);
  }
  return [...refs];
}

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

export async function fetchAndParseObjaverseModel(
  item: ObjaverseCatalogItem,
  options?: { signal?: AbortSignal; onProgress?: (loaded: number, total: number) => void },
): Promise<DownloadedObjaversePayload> {
  const buf = await downloadObjaverseAsset(item, options);
  const primaryName = safeFileNameFromItem(item);
  const ext = primaryName.split('.').pop()?.toLowerCase() ?? 'glb';

  if (ext === 'glb' || ext === 'gltf') {
    const check = isValidGltfBuffer(buf, ext);
    if (!check.ok) throw new Error(check.error || 'Arquivo 3D inválido ou incompleto.');
  }

  const manager = new THREE.LoadingManager();
  const companionFiles: File[] = [];
  const fetchedCompanionUrls = new Set<string>();
  const blobUrls: string[] = [];
  const blobLookup = new Map<string, string>();

  const registerCompanionFile = (ref: string, file: File) => {
    companionFiles.push(file);
    fetchedCompanionUrls.add(ref);
    const url = URL.createObjectURL(file);
    blobUrls.push(url);
    const cleanRef = ref.split('?')[0].replace(/\\/g, '/').toLowerCase();
    const base = cleanRef.split('/').pop() ?? cleanRef;
    blobLookup.set(cleanRef, url);
    blobLookup.set(base, url);
    blobLookup.set(safeDecode(base), url);
    blobLookup.set(safeDecode(cleanRef), url);
  };

  const fetchCompanion = async (ref: string): Promise<File | null> => {
    if (!item.baseAssetDirUrl || /^(data:|blob:)/i.test(ref)) return null;
    const proxy = resolveCompanionProxyUrl(ref, item.baseAssetDirUrl);
    if (!proxy.startsWith('/api/objaverse/companion')) return null;
    try {
      const cRes = await fetch(proxy, { signal: options?.signal });
      if (!cRes.ok) return null;
      const cBuf = await cRes.arrayBuffer();
      const fileName = safeDecode(ref.split('?')[0].split('/').pop() || 'asset');
      const file = new File([cBuf], fileName);
      registerCompanionFile(ref, file);
      return file;
    } catch {
      return null;
    }
  };

  // Pre-fetch glTF companion .bin and texture files BEFORE parsing so relative URIs resolve reliably
  if (ext === 'gltf' && item.baseAssetDirUrl) {
    try {
      const json = JSON.parse(new TextDecoder().decode(buf)) as {
        buffers?: Array<{ uri?: string }>;
        images?: Array<{ uri?: string }>;
      };
      const refs = new Set<string>();
      for (const b of json.buffers ?? []) {
        if (b.uri && !/^(data:|blob:|https?:)/i.test(b.uri)) refs.add(b.uri);
      }
      for (const im of json.images ?? []) {
        if (im.uri && !/^(data:|blob:|https?:)/i.test(im.uri)) refs.add(im.uri);
      }
      await Promise.all([...refs].slice(0, 24).map((ref) => fetchCompanion(ref)));
    } catch {
      // Validated earlier
    }
  }

  // Pre-fetch OBJ material library + its texture maps BEFORE parsing
  let preloadedMtlText: string | null = null;
  if (ext === 'obj' && item.baseAssetDirUrl) {
    const objText = new TextDecoder().decode(buf);
    const mtlMatch = objText.match(/^\s*mtllib\s+(.+)$/im);
    if (mtlMatch?.[1]) {
      const mtlRef = mtlMatch[1].trim();
      const mtlFile = await fetchCompanion(mtlRef);
      if (mtlFile) {
        try {
          preloadedMtlText = await mtlFile.text();
          const texRefs = extractMtlTextureRefs(preloadedMtlText);
          await Promise.all(texRefs.slice(0, 16).map((tRef) => fetchCompanion(tRef)));
        } catch {
          // Optional textures
        }
      }
    }
  }

  if (item.baseAssetDirUrl && (ext === 'gltf' || ext === 'obj' || ext === 'dae')) {
    manager.setURLModifier((rawRef) => {
      if (/^(data:|blob:)/i.test(rawRef)) return rawRef;
      const clean = rawRef.split('?')[0].replace(/\\/g, '/').toLowerCase();
      const base = clean.split('/').pop() ?? clean;
      const hit = blobLookup.get(clean) ?? blobLookup.get(base) ?? blobLookup.get(safeDecode(base)) ?? blobLookup.get(safeDecode(clean));
      if (hit) return hit;
      return resolveCompanionProxyUrl(rawRef, item.baseAssetDirUrl);
    });
  }

  const parseResult = await (async (): Promise<{
    scene: THREE.Object3D;
    animations: THREE.AnimationClip[];
  }> => {
    try {
      if (ext === 'glb' || ext === 'gltf') {
        const loader = createConfiguredGLTFLoader(manager);
        const gltf = await loader.parseAsync(buf, '');
        return { scene: gltf.scene, animations: gltf.animations ?? [] };
      }
      if (ext === 'obj') {
        const text = new TextDecoder().decode(buf);
        const objLoader = new OBJLoader(manager);
        if (preloadedMtlText) {
          try {
            const mtlLoader = new MTLLoader(manager);
            const mats = mtlLoader.parse(preloadedMtlText, '');
            mats.preload();
            objLoader.setMaterials(mats);
          } catch {
            // Proceed without MTL if syntax is malformed
          }
        }
        return { scene: objLoader.parse(text), animations: [] };
      }
      if (ext === 'fbx') {
        const group = new FBXLoader(manager).parse(buf, '');
        return { scene: group, animations: (group as unknown as { animations?: THREE.AnimationClip[] }).animations ?? [] };
      }
      if (ext === 'stl') {
        const geo = new STLLoader(manager).parse(buf);
        geo.computeVertexNormals();
        return {
          scene: new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#d2d6dc', roughness: 0.52, metalness: 0.08 })),
          animations: [],
        };
      }
      if (ext === 'dae') {
        const text = new TextDecoder().decode(buf);
        const collada = new ColladaLoader(manager).parse(text, '');
        return { scene: collada.scene, animations: (collada as unknown as { animations?: THREE.AnimationClip[] }).animations ?? [] };
      }
      if (ext === 'ply') {
        const geo = new PLYLoader(manager).parse(buf);
        if (!geo.getAttribute('normal')) geo.computeVertexNormals();
        const hasColors = Boolean(geo.getAttribute('color'));
        return {
          scene: new THREE.Mesh(
            geo,
            new THREE.MeshStandardMaterial({ color: hasColors ? '#ffffff' : '#d2d6dc', vertexColors: hasColors, roughness: 0.56, metalness: 0.05 }),
          ),
          animations: [],
        };
      }
      if (ext === '3mf') {
        return { scene: new ThreeMFLoader(manager).parse(buf), animations: [] };
      }
      throw new Error('Formato não suportado para importação direta.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/fetch|network|404/i.test(msg)) {
        throw new Error('Um arquivo complementar deste modelo (textura ou geometria auxiliar) não está disponível no repositório de origem.');
      }
      if (/Unexpected end of JSON|JSON\.parse/i.test(msg)) {
        throw new Error('O arquivo do modelo está incompleto ou corrompido na origem.');
      }
      throw new Error(msg || 'Não foi possível ler este modelo 3D.');
    }
  })();

  // Allow any queued async image decodes backed by blob URLs to finish
  await new Promise((resolve) => setTimeout(resolve, 180));
  void fetchedCompanionUrls;

  parseResult.scene.updateMatrixWorld(true);
  let meshCount = 0;
  let verts = 0;
  let faces = 0;
  const bones = new Set<THREE.Bone>();
  const mats = new Set<string>();
  const box = new THREE.Box3();

  parseResult.scene.traverse((n) => {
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

  if (meshCount === 0) {
    for (const u of blobUrls) URL.revokeObjectURL(u);
    throw new Error('Nenhuma malha 3D válida foi encontrada neste modelo.');
  }

  const size = box.isEmpty() ? new THREE.Vector3(1, 1, 1) : box.getSize(new THREE.Vector3());
  const primaryFile = new File([buf], primaryName);

  // Release temporary companion blob URLs shortly after callers finish reading textures
  if (blobUrls.length) {
    setTimeout(() => {
      for (const u of blobUrls) URL.revokeObjectURL(u);
    }, 30_000);
  }

  return {
    scene: parseResult.scene,
    animations: parseResult.animations,
    files: [primaryFile, ...companionFiles],
    primaryName,
    meshCount,
    verts,
    faces,
    bones: bones.size,
    materials: mats.size,
    boundsSize: [size.x, size.y, size.z],
    sizeBytes: buf.byteLength,
  };
}
