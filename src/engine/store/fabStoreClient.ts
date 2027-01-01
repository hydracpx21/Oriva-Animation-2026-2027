import type {
  ActionData,
  AssetCategory,
  AssetLibraryItem,
  AudioCategory,
  ID,
  MaterialData,
  SceneObject,
  TextureAsset,
  Track,
} from '../../types';
import { getBuiltinAssetLibrary } from '../assets/assetLibrary';
import { createHumanoidArmature, createMannequinMesh, boneId, skinBinding } from '../rig/humanoid';
import { baseObject, defaultMaterial, uid } from '../../lib/utils';

export type StoreCategoryId =
  | 'all'
  | 'models'
  | 'characters'
  | 'animations'
  | 'textures'
  | 'materials'
  | 'environments'
  | 'audio'
  | '2d'
  | 'imported';

export interface StoreCategoryMeta {
  id: StoreCategoryId;
  label: string;
}

export const STORE_CATEGORIES: StoreCategoryMeta[] = [
  { id: 'all', label: 'Todos' },
  { id: 'models', label: 'Modelos 3D' },
  { id: 'characters', label: 'Personagens' },
  { id: 'animations', label: 'Animações' },
  { id: 'textures', label: 'Texturas PBR' },
  { id: 'materials', label: 'Materiais' },
  { id: 'environments', label: 'Ambientes' },
  { id: 'audio', label: 'Sons' },
  { id: '2d', label: 'Recursos 2D' },
  { id: 'imported', label: 'Importados' },
];

export interface FabLicenseInfo {
  uid: string;
  name: string;
  slug: string;
  isCc: boolean;
  isCc0: boolean;
  price: number;
  currency: string;
  priceFormatted: string;
}

export interface FabFormatFileInfo {
  uid: string;
  name: string;
  fileSize: number | null;
}

export interface FabFormatInfo {
  code: string;
  name: string;
  groupName: string;
  extensions: string[];
  prismCompatible: boolean;
  fileSizeMin: number | null;
  fileSizeMax: number | null;
  files: FabFormatFileInfo[];
}

export interface FabListingSummary {
  uid: string;
  title: string;
  creator: string;
  creatorUrl: string | null;
  listingType: string;
  prismCategory: StoreCategoryId;
  categoryName: string;
  categorySlug: string;
  thumbnailUrl: string | null;
  previewImages: string[];
  videoPreviewUrl: string | null;
  has3DPreview: boolean;
  modelPreviewUrl: string | null;
  fabUrl: string;
  description: string;
  polyCount: { min: number | null; max: number | null } | null;
  tags: string[];
  licenses: FabLicenseInfo[];
  isFree: boolean;
  priceFormatted: string;
  formats: FabFormatInfo[];
  prismImportableFormats: string[];
}

export interface FabStatusResponse {
  ok: boolean;
  fabReachable: boolean;
}

export interface PrismPbrPack {
  materialName: string;
  color: string;
  roughness: number;
  metallic: number;
  emissive: string;
  emissiveIntensity: number;
  pattern: 'metal' | 'stone' | 'wood' | 'concrete' | 'gold' | 'scifi';
}

export interface PrismEnvSpec {
  name: string;
  topColor: string;
  horizonColor: string;
  bottomColor: string;
  sunColor: string;
  sunElevation: number;
  stars?: boolean;
}

export interface PrismAudioSpec {
  name: string;
  audioCategory: AudioCategory;
  durationSec: number;
  kind: 'footstep' | 'sword' | 'ui_click' | 'scifi_hum' | 'impact';
}

export interface PrismSpriteSpec {
  name: string;
  width: number;
  height: number;
  kind: 'hud_panel' | 'tactical_btn' | 'crosshair' | 'energy_core' | 'star_collectible';
}

export interface PrismNativeStoreItem {
  id: string;
  kind: 'model' | 'character' | 'animation' | 'pbr_texture' | 'material' | 'environment' | 'audio' | 'sprite2d';
  category: Exclude<StoreCategoryId, 'all' | 'imported'>;
  title: string;
  creator: string;
  description: string;
  licenseLabel: string;
  priceFormatted: string;
  tags: string[];
  formatLabel: string;
  assetItem?: AssetLibraryItem;
  actionClip?: ActionData;
  pbrPack?: PrismPbrPack;
  envSpec?: PrismEnvSpec;
  audioSpec?: PrismAudioSpec;
  spriteSpec?: PrismSpriteSpec;
  thumbnailDataUrl?: string;
}

export type UnifiedStoreEntry =
  | { source: 'fab'; id: string; item: FabListingSummary }
  | { source: 'prism'; id: string; item: PrismNativeStoreItem }
  | { source: 'imported'; id: string; item: AssetLibraryItem };

/* ------------------------------------------------------------------ */
/* Fab API Client                                                     */
/* ------------------------------------------------------------------ */

export async function fetchFabStatus(): Promise<FabStatusResponse> {
  try {
    const res = await fetch('/api/fab/status', { credentials: 'include' });
    if (!res.ok) throw new Error('status');
    return (await res.json()) as FabStatusResponse;
  } catch {
    return {
      ok: false,
      fabReachable: false,
    };
  }
}

export interface FabSearchQuery {
  q?: string;
  category?: StoreCategoryId;
  format?: string;
  license?: 'all' | 'cc0' | 'cc-by' | 'standard';
  isFree?: boolean;
  has3dPreview?: boolean;
  sort?: 'relevance' | 'newest' | 'popular' | 'price_asc';
  cursor?: string;
  count?: number;
}

export async function searchFabCatalog(query: FabSearchQuery): Promise<{
  ok: boolean;
  results: FabListingSummary[];
  nextCursor: string | null;
  error?: string;
}> {
  const params = new URLSearchParams();
  if (query.q?.trim()) params.set('q', query.q.trim());
  if (query.category && query.category !== 'all' && query.category !== 'imported') {
    params.set('category', query.category);
  }
  if (query.format && query.format !== 'all') params.set('format', query.format);
  if (query.license && query.license !== 'all') params.set('license', query.license);
  if (query.isFree) params.set('isFree', '1');
  if (query.has3dPreview) params.set('has3dPreview', '1');
  if (query.sort) params.set('sort', query.sort);
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.count) params.set('count', String(query.count));

  try {
    const res = await fetch(`/api/fab/search?${params.toString()}`, { credentials: 'include' });
    const json = (await res.json().catch(() => ({}))) as any;
    if (!res.ok || !json.ok) {
      return { ok: false, results: [], nextCursor: null, error: json.error || 'Catálogo Fab indisponível.' };
    }
    return {
      ok: true,
      results: Array.isArray(json.results) ? json.results : [],
      nextCursor: json.nextCursor ?? null,
    };
  } catch {
    return { ok: false, results: [], nextCursor: null, error: 'Erro de rede ao consultar a Epic Games Fab.' };
  }
}

export async function fetchFabListingDetail(uid: string): Promise<{ ok: boolean; listing?: FabListingSummary; error?: string }> {
  try {
    const res = await fetch(`/api/fab/listings/${encodeURIComponent(uid)}`, { credentials: 'include' });
    const json = (await res.json().catch(() => ({}))) as any;
    if (!res.ok || !json.ok || !json.listing) {
      return { ok: false, error: json.error || 'Detalhes indisponíveis.' };
    }
    return { ok: true, listing: json.listing as FabListingSummary };
  } catch {
    return { ok: false, error: 'Falha ao buscar detalhes do listing Fab.' };
  }
}

/* ------------------------------------------------------------------ */
/* Procedural PRISM Native Asset Generators (Ready for Direct Import) */
/* ------------------------------------------------------------------ */

function buildAnimationClip(
  name: string,
  frameEnd: number,
  targetArmatureObjId: string,
  tracksDef: Array<{ bone: string; keys: Array<{ frame: number; value: [number, number, number] }> }>,
): ActionData {
  const id = uid('act_');
  const tracks: Track[] = tracksDef.map((t) => ({
    id: uid('trk_'),
    targetId: targetArmatureObjId,
    path: `bone.${boneId(t.bone)}.rotation`,
    keys: t.keys.map((k) => ({
      id: uid('key_'),
      frame: k.frame,
      value: k.value,
      interp: 'bezier',
      handleIn: [0, 0],
      handleOut: [0, 0],
    })),
  }));
  return { id, name, frameStart: 0, frameEnd, loop: true, tracks };
}

export function buildPbrMapsFromPack(pack: PrismPbrPack, size = 512): {
  albedoUrl: string;
  normalUrl: string;
  roughnessUrl: string;
} {
  const albedoC = document.createElement('canvas');
  const roughC = document.createElement('canvas');
  const normC = document.createElement('canvas');
  albedoC.width = roughC.width = normC.width = size;
  albedoC.height = roughC.height = normC.height = size;

  const aCtx = albedoC.getContext('2d')!;
  const rCtx = roughC.getContext('2d')!;
  const nCtx = normC.getContext('2d')!;

  aCtx.fillStyle = pack.color;
  aCtx.fillRect(0, 0, size, size);

  const roughBase = Math.round(Math.max(15, Math.min(245, pack.roughness * 255)));
  rCtx.fillStyle = `rgb(${roughBase},${roughBase},${roughBase})`;
  rCtx.fillRect(0, 0, size, size);

  nCtx.fillStyle = 'rgb(128,128,255)';
  nCtx.fillRect(0, 0, size, size);

  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  if (pack.pattern === 'metal' || pack.pattern === 'gold') {
    for (let y = 0; y < size; y += 2) {
      const alpha = (rand() - 0.5) * 0.14;
      aCtx.fillStyle = alpha > 0 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${Math.abs(alpha)})`;
      aCtx.fillRect(0, y, size, 1);
      const rVal = Math.max(10, Math.min(250, roughBase + Math.round((rand() - 0.5) * 42)));
      rCtx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
      rCtx.fillRect(0, y, size, 2);
      const ny = 128 + Math.round((rand() - 0.5) * 20);
      nCtx.fillStyle = `rgb(128,${ny},255)`;
      nCtx.fillRect(0, y, size, 1);
    }
  } else if (pack.pattern === 'wood') {
    for (let i = 0; i < 420; i++) {
      const y = rand() * size;
      const h = 1 + rand() * 3.5;
      aCtx.fillStyle = rand() > 0.5 ? 'rgba(38,20,8,0.18)' : 'rgba(220,175,130,0.09)';
      aCtx.fillRect(0, y, size, h);
      const ny = 128 + Math.round((rand() - 0.5) * 32);
      nCtx.fillStyle = `rgb(128,${ny},255)`;
      nCtx.fillRect(0, y, size, h);
    }
    for (let p = 1; p < 4; p++) {
      const px = Math.round((p * size) / 4);
      aCtx.fillStyle = 'rgba(20,10,5,0.45)';
      aCtx.fillRect(px - 1, 0, 2, size);
      nCtx.fillStyle = 'rgb(95,128,245)';
      nCtx.fillRect(px - 1, 0, 2, size);
    }
  } else if (pack.pattern === 'stone' || pack.pattern === 'concrete') {
    for (let i = 0; i < 1600; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 1 + rand() * (pack.pattern === 'stone' ? 14 : 6);
      const dark = rand() > 0.45;
      aCtx.fillStyle = dark ? 'rgba(0,0,0,0.14)' : 'rgba(255,255,255,0.08)';
      aCtx.beginPath();
      aCtx.arc(x, y, r, 0, Math.PI * 2);
      aCtx.fill();

      const rv = Math.max(40, Math.min(250, roughBase + Math.round((rand() - 0.5) * 55)));
      rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rCtx.fillRect(x, y, r, r);

      const nx = 128 + Math.round((rand() - 0.5) * 46);
      const ny = 128 + Math.round((rand() - 0.5) * 46);
      nCtx.fillStyle = `rgb(${nx},${ny},242)`;
      nCtx.fillRect(x, y, Math.max(2, r * 0.7), Math.max(2, r * 0.7));
    }
  } else if (pack.pattern === 'scifi') {
    const step = size / 4;
    aCtx.strokeStyle = 'rgba(12, 22, 36, 0.85)';
    aCtx.lineWidth = 4;
    nCtx.strokeStyle = 'rgb(110, 110, 240)';
    nCtx.lineWidth = 4;
    for (let x = 0; x <= size; x += step) {
      aCtx.beginPath();
      aCtx.moveTo(x, 0);
      aCtx.lineTo(x, size);
      aCtx.stroke();
      nCtx.beginPath();
      nCtx.moveTo(x, 0);
      nCtx.lineTo(x, size);
      nCtx.stroke();
    }
    for (let y = 0; y <= size; y += step) {
      aCtx.beginPath();
      aCtx.moveTo(0, y);
      aCtx.lineTo(size, y);
      aCtx.stroke();
      nCtx.beginPath();
      nCtx.moveTo(0, y);
      nCtx.lineTo(size, y);
      nCtx.stroke();
    }
    aCtx.fillStyle = pack.emissive || '#38bdf8';
    aCtx.fillRect(step * 0.25, step * 0.45, step * 0.5, 6);
    aCtx.fillRect(step * 2.25, step * 2.45, step * 0.5, 6);
  }

  return {
    albedoUrl: albedoC.toDataURL('image/png'),
    normalUrl: normC.toDataURL('image/png'),
    roughnessUrl: roughC.toDataURL('image/png'),
  };
}

export function buildEquirectangularEnvDataUrl(spec: PrismEnvSpec, width = 1024, height = 512): string {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, spec.topColor);
  grad.addColorStop(0.5, spec.horizonColor);
  grad.addColorStop(0.54, spec.bottomColor);
  grad.addColorStop(1, spec.bottomColor);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  if (spec.stars) {
    let s = 9182;
    const rnd = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    ctx.fillStyle = '#e2e8f0';
    for (let i = 0; i < 240; i++) {
      const x = rnd() * width;
      const y = rnd() * height * 0.48;
      const sz = 0.7 + rnd() * 1.4;
      ctx.globalAlpha = 0.35 + rnd() * 0.65;
      ctx.fillRect(x, y, sz, sz);
    }
    ctx.globalAlpha = 1;
  }

  const sunX = width * 0.68;
  const sunY = height * (0.48 - Math.max(0.05, Math.min(0.42, spec.sunElevation)));
  const glow = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, width * 0.14);
  glow.addColorStop(0, '#ffffff');
  glow.addColorStop(0.16, spec.sunColor);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(sunX, sunY, width * 0.14, 0, Math.PI * 2);
  ctx.fill();

  return c.toDataURL('image/png');
}

export function buildWavBlobFromAudioSpec(spec: PrismAudioSpec): Blob {
  const sampleRate = 22050;
  const totalSamples = Math.max(1024, Math.floor(sampleRate * spec.durationSec));
  const pcm = new Int16Array(totalSamples);

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const env = Math.max(0, 1 - t / spec.durationSec);
    let sample = 0;
    if (spec.kind === 'footstep') {
      const thump = Math.sin(2 * Math.PI * (95 - 50 * t) * t) * Math.exp(-t * 24);
      const grit = (Math.sin(i * 12.9898) * 43758.5453 % 1) * 0.25 * Math.exp(-t * 32);
      sample = thump * 0.65 + grit;
    } else if (spec.kind === 'sword') {
      const sweep = 420 + 1100 * Math.exp(-t * 10);
      sample = (Math.sin(2 * Math.PI * sweep * t) * 0.35 + ((Math.sin(i * 91.1) % 1) * 0.2)) * Math.exp(-t * 7);
    } else if (spec.kind === 'ui_click') {
      sample = Math.sin(2 * Math.PI * 1120 * t) * Math.exp(-t * 65) * 0.6;
    } else if (spec.kind === 'scifi_hum') {
      const lfo = 1 + 0.08 * Math.sin(2 * Math.PI * 2.5 * t);
      sample = (Math.sin(2 * Math.PI * 110 * lfo * t) * 0.4 + Math.sin(2 * Math.PI * 220 * t) * 0.18) * (0.6 + 0.4 * Math.min(1, t * 4)) * Math.min(1, (spec.durationSec - t) * 5);
    } else {
      sample = (Math.sin(2 * Math.PI * (140 * Math.exp(-t * 4)) * t) + 0.35 * Math.sin(2 * Math.PI * 620 * t) * Math.exp(-t * 12)) * env * 0.7;
    }
    pcm[i] = Math.max(-32767, Math.min(32767, Math.round(sample * 28000)));
  }

  const wavBuf = new ArrayBuffer(44 + pcm.byteLength);
  const view = new DataView(wavBuf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcm.byteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcm.byteLength, true);
  new Int16Array(wavBuf, 44).set(pcm);
  return new Blob([wavBuf], { type: 'audio/wav' });
}

export function buildSprite2DDataUrl(spec: PrismSpriteSpec): string {
  const c = document.createElement('canvas');
  c.width = spec.width;
  c.height = spec.height;
  const ctx = c.getContext('2d')!;
  const w = spec.width;
  const h = spec.height;
  ctx.clearRect(0, 0, w, h);

  if (spec.kind === 'hud_panel') {
    ctx.fillStyle = 'rgba(13, 18, 28, 0.92)';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(12, 12, w - 24, h - 24, 16);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
    ctx.fillRect(28, 28, w - 56, 22);
  } else if (spec.kind === 'tactical_btn') {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#6d28d9');
    g.addColorStop(1, '#3b82f6');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(14, 14, w - 28, h - 28, 20);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 3;
    ctx.stroke();
  } else if (spec.kind === 'crosshair') {
    const cx = w / 2;
    const cy = h / 2;
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, w * 0.28, 0, Math.PI * 2);
    ctx.stroke();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.beginPath();
      ctx.moveTo(cx + dx * w * 0.14, cy + dy * h * 0.14);
      ctx.lineTo(cx + dx * w * 0.4, cy + dy * h * 0.4);
      ctx.stroke();
    }
    ctx.fillStyle = '#f43f5e';
    ctx.beginPath();
    ctx.arc(cx, cy, 5, 0, Math.PI * 2);
    ctx.fill();
  } else if (spec.kind === 'energy_core') {
    const cx = w / 2;
    const cy = h / 2;
    const g = ctx.createRadialGradient(cx, cy, 6, cx, cy, w * 0.42);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.3, '#38bdf8');
    g.addColorStop(0.7, '#2563eb');
    g.addColorStop(1, 'rgba(37,99,235,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, w * 0.42, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const cx = w / 2;
    const cy = h / 2;
    ctx.fillStyle = '#facc15';
    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? w * 0.38 : w * 0.17;
      const a = (i * Math.PI) / 5 - Math.PI / 2;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  return c.toDataURL('image/png');
}

let cachedNativeStore: PrismNativeStoreItem[] | null = null;

export function getPrismNativeStoreCatalog(): PrismNativeStoreItem[] {
  if (cachedNativeStore) return cachedNativeStore;

  const builtinAssets = getBuiltinAssetLibrary();
  const mappedAssets: PrismNativeStoreItem[] = builtinAssets.map((asset) => {
    const isChar = asset.category === 'characters';
    return {
      id: `prism:${asset.id}`,
      kind: isChar ? 'character' : 'model',
      category: isChar ? 'characters' : 'models',
      title: asset.name,
      creator: 'PRISM Studio Essentials',
      description: asset.description ?? 'Modelo 3D pronto para cena.',
      licenseLabel: 'CC0 · Uso Livre PRISM',
      priceFormatted: 'Gratuito',
      tags: asset.tags,
      formatLabel: asset.stats.bones > 0 ? `Rig ${asset.stats.bones} ossos · PRISM` : `${asset.stats.faces} faces · PRISM`,
      assetItem: asset,
    };
  });

  // Rigged preview base for Animation items
  const buildAnimPreviewItem = (clip: ActionData): AssetLibraryItem => {
    const armId = 'anim_preview_arm';
    const mat = defaultMaterial('Preview Manequim');
    mat.color = '#7c8ba6';
    const arm: SceneObject = {
      ...baseObject('armature', 'Manequim Preview', 'col_default'),
      id: armId,
      armature: createHumanoidArmature(),
    };
    const body: SceneObject = {
      ...baseObject('mesh', 'Corpo Preview', 'col_default'),
      id: `${armId}_body`,
      parentId: armId,
      mesh: { ...createMannequinMesh(), primitive: 'mannequin', materialId: mat.id },
      skin: skinBinding(armId, 4),
    };
    return {
      id: `anim_preview_${clip.id}`,
      name: clip.name,
      category: 'characters',
      description: `Animação humanoid (${clip.frameEnd} frames @ 30 FPS).`,
      tags: ['animação', 'humanoide'],
      builtin: true,
      objects: [arm, body],
      materials: [mat],
      textures: [],
      actions: [clip],
      stats: { objects: 2, verts: Math.floor(body.mesh!.positions.length / 3), faces: body.mesh!.faces.length, bones: arm.armature!.bones.length, clips: 1 },
      createdAt: 1,
    };
  };

  const animPreviewArmId = 'anim_preview_arm';
  const animClips: Array<{ title: string; desc: string; clip: ActionData }> = [
    {
      title: 'Idle Respiração Natural',
      desc: 'Ciclo suave de respiração e equilíbrio para personagens humanoides.',
      clip: buildAnimationClip('Idle_Respiracao', 60, animPreviewArmId, [
        { bone: 'chest', keys: [{ frame: 0, value: [0, 0, 0] }, { frame: 30, value: [0.05, 0, 0] }, { frame: 60, value: [0, 0, 0] }] },
        { bone: 'upper_arm.L', keys: [{ frame: 0, value: [0, 0, 0.12] }, { frame: 30, value: [0, 0, 0.16] }, { frame: 60, value: [0, 0, 0.12] }] },
        { bone: 'upper_arm.R', keys: [{ frame: 0, value: [0, 0, -0.12] }, { frame: 30, value: [0, 0, -0.16] }, { frame: 60, value: [0, 0, -0.12] }] },
      ]),
    },
    {
      title: 'Caminhada Cíclica (Walk Loop)',
      desc: 'Passada contínua com contra-rotação de braços e pernas pronta para Mecanim.',
      clip: buildAnimationClip('Walk_Loop', 32, animPreviewArmId, [
        { bone: 'thigh.L', keys: [{ frame: 0, value: [0.45, 0, 0] }, { frame: 16, value: [-0.42, 0, 0] }, { frame: 32, value: [0.45, 0, 0] }] },
        { bone: 'thigh.R', keys: [{ frame: 0, value: [-0.42, 0, 0] }, { frame: 16, value: [0.45, 0, 0] }, { frame: 32, value: [-0.42, 0, 0] }] },
        { bone: 'shin.L', keys: [{ frame: 0, value: [-0.12, 0, 0] }, { frame: 16, value: [-0.52, 0, 0] }, { frame: 32, value: [-0.12, 0, 0] }] },
        { bone: 'shin.R', keys: [{ frame: 0, value: [-0.52, 0, 0] }, { frame: 16, value: [-0.12, 0, 0] }, { frame: 32, value: [-0.52, 0, 0] }] },
        { bone: 'upper_arm.L', keys: [{ frame: 0, value: [-0.35, 0, 0] }, { frame: 16, value: [0.35, 0, 0] }, { frame: 32, value: [-0.35, 0, 0] }] },
        { bone: 'upper_arm.R', keys: [{ frame: 0, value: [0.35, 0, 0] }, { frame: 16, value: [-0.35, 0, 0] }, { frame: 32, value: [0.35, 0, 0] }] },
      ]),
    },
    {
      title: 'Corrida Dinâmica (Run Sprint)',
      desc: 'Ciclo de corrida energética com inclinação de tronco e impulso.',
      clip: buildAnimationClip('Run_Sprint', 20, animPreviewArmId, [
        { bone: 'spine', keys: [{ frame: 0, value: [0.22, 0, 0] }, { frame: 10, value: [0.26, 0, 0] }, { frame: 20, value: [0.22, 0, 0] }] },
        { bone: 'thigh.L', keys: [{ frame: 0, value: [0.78, 0, 0] }, { frame: 10, value: [-0.68, 0, 0] }, { frame: 20, value: [0.78, 0, 0] }] },
        { bone: 'thigh.R', keys: [{ frame: 0, value: [-0.68, 0, 0] }, { frame: 10, value: [0.78, 0, 0] }, { frame: 20, value: [-0.68, 0, 0] }] },
        { bone: 'upper_arm.L', keys: [{ frame: 0, value: [-0.65, 0, 0] }, { frame: 10, value: [0.65, 0, 0] }, { frame: 20, value: [-0.65, 0, 0] }] },
        { bone: 'upper_arm.R', keys: [{ frame: 0, value: [0.65, 0, 0] }, { frame: 10, value: [-0.65, 0, 0] }, { frame: 20, value: [0.65, 0, 0] }] },
      ]),
    },
    {
      title: 'Golpe Lateral (Sword Slash)',
      desc: 'Animação de ataque para mão direita compatível com acessórios acoplados.',
      clip: buildAnimationClip('Sword_Slash', 28, animPreviewArmId, [
        { bone: 'chest', keys: [{ frame: 0, value: [0, -0.35, 0] }, { frame: 12, value: [0, 0.45, 0] }, { frame: 28, value: [0, 0, 0] }] },
        { bone: 'upper_arm.R', keys: [{ frame: 0, value: [-0.4, 0, 0] }, { frame: 12, value: [-1.35, 0, 0] }, { frame: 28, value: [-0.2, 0, 0] }] },
        { bone: 'forearm.R', keys: [{ frame: 0, value: [-0.3, 0, 0] }, { frame: 12, value: [-0.85, 0, 0] }, { frame: 28, value: [-0.25, 0, 0] }] },
      ]),
    },
  ];

  const animItems: PrismNativeStoreItem[] = animClips.map((a, idx) => ({
    id: `prism:anim_${idx}`,
    kind: 'animation',
    category: 'animations',
    title: a.title,
    creator: 'PRISM Animation Lab',
    description: a.desc,
    licenseLabel: 'CC0 · Uso Livre PRISM',
    priceFormatted: 'Gratuito',
    tags: ['animação', 'keyframe', 'humanoide'],
    formatLabel: `${a.clip.frameEnd}f @ 30fps`,
    actionClip: a.clip,
    assetItem: buildAnimPreviewItem(a.clip),
  }));

  const pbrPacks: Array<{ title: string; category: 'textures' | 'materials'; desc: string; pack: PrismPbrPack }> = [
    {
      title: 'Alumínio Escovado PBR',
      category: 'textures',
      desc: 'Conjunto PBR 512px com mapas Albedo, Normal e Roughness para superfícies metálicas.',
      pack: { materialName: 'Alumínio Escovado', color: '#aeb9c9', roughness: 0.28, metallic: 0.92, emissive: '#000000', emissiveIntensity: 0, pattern: 'metal' },
    },
    {
      title: 'Pedra Vulcânica Rugosa',
      category: 'textures',
      desc: 'Textura PBR mineral com micro-relevo para terrenos, ruínas e cenários naturais.',
      pack: { materialName: 'Pedra Vulcânica', color: '#4c525e', roughness: 0.86, metallic: 0.04, emissive: '#000000', emissiveIntensity: 0, pattern: 'stone' },
    },
    {
      title: 'Carvalho Nobre (Tábuas)',
      category: 'textures',
      desc: 'Textura PBR de madeira com veios naturais e juntas entre tábuas.',
      pack: { materialName: 'Carvalho Nobre', color: '#8a5a36', roughness: 0.62, metallic: 0.02, emissive: '#000000', emissiveIntensity: 0, pattern: 'wood' },
    },
    {
      title: 'Ouro Polido Studio',
      category: 'materials',
      desc: 'Material metálico calibrado para joias, coroas, armas e reflexos especulares.',
      pack: { materialName: 'Ouro Polido', color: '#f3c14b', roughness: 0.18, metallic: 0.96, emissive: '#000000', emissiveIntensity: 0, pattern: 'gold' },
    },
    {
      title: 'Painel Sci-Fi Emissivo',
      category: 'materials',
      desc: 'Material modular futurista com grade metálica, mapa normal e faixas emissivas ciano.',
      pack: { materialName: 'Painel Sci-Fi', color: '#1e293b', roughness: 0.34, metallic: 0.78, emissive: '#38bdf8', emissiveIntensity: 1.4, pattern: 'scifi' },
    },
    {
      title: 'Concreto Arquitetônico',
      category: 'materials',
      desc: 'Material PBR fosco com microgranularidade realista para arquitetura e exteriores.',
      pack: { materialName: 'Concreto Urbano', color: '#7d8590', roughness: 0.82, metallic: 0.05, emissive: '#000000', emissiveIntensity: 0, pattern: 'concrete' },
    },
  ];

  const pbrItems: PrismNativeStoreItem[] = pbrPacks.map((entry, idx) => ({
    id: `prism:pbr_${idx}`,
    kind: entry.category === 'textures' ? 'pbr_texture' : 'material',
    category: entry.category,
    title: entry.title,
    creator: 'PRISM Material Lab',
    description: entry.desc,
    licenseLabel: 'CC0 · PBR Maps',
    priceFormatted: 'Gratuito',
    tags: ['pbr', 'albedo', 'normal', 'roughness'],
    formatLabel: 'Albedo + Normal + Roughness',
    pbrPack: entry.pack,
  }));

  const envSpecs: Array<{ title: string; desc: string; spec: PrismEnvSpec }> = [
    {
      title: 'Céu Studio Diurno 360°',
      desc: 'Panorama equiretangular equilibrado para iluminação diurna externa e reflexos limpos.',
      spec: { name: 'Ceu Studio Diurno', topColor: '#1d4ed8', horizonColor: '#bae6fd', bottomColor: '#334155', sunColor: '#fffbeb', sunElevation: 0.25 },
    },
    {
      title: 'Pôr do Sol Dourado HDR',
      desc: 'Ambiente quente de fim de tarde com luz direcional dourada e gradiente atmosférico.',
      spec: { name: 'Por do Sol Dourado', topColor: '#312e81', horizonColor: '#fb923c', bottomColor: '#1e1b4b', sunColor: '#fde047', sunElevation: 0.09 },
    },
    {
      title: 'Noite Estrelada & Lua',
      desc: 'Céu noturno estelar com brilho lunar suave para cenas noturnas e Sci-Fi.',
      spec: { name: 'Noite Estrelada', topColor: '#020617', horizonColor: '#1e293b', bottomColor: '#090d16', sunColor: '#cbd5e1', sunElevation: 0.28, stars: true },
    },
  ];

  const envItems: PrismNativeStoreItem[] = envSpecs.map((e, idx) => ({
    id: `prism:env_${idx}`,
    kind: 'environment',
    category: 'environments',
    title: e.title,
    creator: 'PRISM Atmosphere',
    description: e.desc,
    licenseLabel: 'CC0 · Skybox 360°',
    priceFormatted: 'Gratuito',
    tags: ['skybox', 'hdri', 'ambiente', '360'],
    formatLabel: 'Equiretangular 1024×512',
    envSpec: e.spec,
  }));

  const audioSpecs: Array<{ title: string; desc: string; spec: PrismAudioSpec }> = [
    {
      title: 'Passo em Pedra (SFX)',
      desc: 'Efeito sonoro curto de passo para sincronização com ciclos de caminhada.',
      spec: { name: 'Passo Pedra', audioCategory: 'sfx', durationSec: 0.35, kind: 'footstep' },
    },
    {
      title: 'Golpe de Espada (Whoosh)',
      desc: 'Corte metálico rápido para combate e animações de ataque.',
      spec: { name: 'Golpe Espada', audioCategory: 'sfx', durationSec: 0.55, kind: 'sword' },
    },
    {
      title: 'Clique Tático UI',
      desc: 'Sinal limpo de confirmação para botões e menus HUD.',
      spec: { name: 'UI Click', audioCategory: 'sfx', durationSec: 0.16, kind: 'ui_click' },
    },
    {
      title: 'Motor Sci-Fi Ambiente (Loop)',
      desc: 'Zumbido grave contínuo para naves, reatores e cenários futuristas.',
      spec: { name: 'Motor Sci-Fi', audioCategory: 'music', durationSec: 2.0, kind: 'scifi_hum' },
    },
    {
      title: 'Impacto Metálico Pesado',
      desc: 'Colisão ressonante para escudos, armaduras e física de objetos.',
      spec: { name: 'Impacto Metal', audioCategory: 'sfx', durationSec: 0.85, kind: 'impact' },
    },
  ];

  const audioItems: PrismNativeStoreItem[] = audioSpecs.map((s, idx) => ({
    id: `prism:aud_${idx}`,
    kind: 'audio',
    category: 'audio',
    title: s.title,
    creator: 'PRISM Audio Foley',
    description: s.desc,
    licenseLabel: 'CC0 · WAV 22kHz',
    priceFormatted: 'Gratuito',
    tags: ['áudio', 'sfx', 'wav', s.spec.audioCategory],
    formatLabel: `WAV · ${s.spec.durationSec.toFixed(2)}s`,
    audioSpec: s.spec,
  }));

  const spriteSpecs: Array<{ title: string; desc: string; spec: PrismSpriteSpec }> = [
    {
      title: 'Painel HUD Tático',
      desc: 'Moldura 2D translúcida com borda ciano para interfaces de jogo.',
      spec: { name: 'Painel HUD', width: 512, height: 280, kind: 'hud_panel' },
    },
    {
      title: 'Botão Ação Prisma',
      desc: 'Sprite de botão estilizado pronto para TextureRect 2D.',
      spec: { name: 'Botao Prisma', width: 380, height: 120, kind: 'tactical_btn' },
    },
    {
      title: 'Mira Crosshair FPS',
      desc: 'Retícula vetorial nítida com ponto central para câmera em primeira/terceira pessoa.',
      spec: { name: 'Crosshair FPS', width: 256, height: 256, kind: 'crosshair' },
    },
    {
      title: 'Orbe Núcleo Energia',
      desc: 'Sprite 2D brilhante com canal alfa para coletáveis e partículas.',
      spec: { name: 'Orbe Energia', width: 256, height: 256, kind: 'energy_core' },
    },
    {
      title: 'Estrela Coletável 2D',
      desc: 'Ícone clássico dourado em alta resolução com fundo transparente.',
      spec: { name: 'Estrela Coletavel', width: 256, height: 256, kind: 'star_collectible' },
    },
  ];

  const spriteItems: PrismNativeStoreItem[] = spriteSpecs.map((sp, idx) => ({
    id: `prism:2d_${idx}`,
    kind: 'sprite2d',
    category: '2d',
    title: sp.title,
    creator: 'PRISM 2D UI Kit',
    description: sp.desc,
    licenseLabel: 'CC0 · PNG Alfa',
    priceFormatted: 'Gratuito',
    tags: ['2d', 'hud', 'sprite', 'ui'],
    formatLabel: `PNG ${sp.spec.width}×${sp.spec.height}`,
    spriteSpec: sp.spec,
    thumbnailDataUrl: buildSprite2DDataUrl(sp.spec),
  }));

  cachedNativeStore = [
    ...mappedAssets,
    ...animItems,
    ...pbrItems,
    ...envItems,
    ...audioItems,
    ...spriteItems,
  ];
  return cachedNativeStore;
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function buildTextureAndMaterialFromPbr(pack: PrismPbrPack): {
  material: MaterialData;
  textures: TextureAsset[];
} {
  const maps = buildPbrMapsFromPack(pack, 512);
  const albedoTex: TextureAsset = {
    id: uid('tex_'),
    name: `${pack.materialName}_Albedo.png`,
    dataUrl: maps.albedoUrl,
    width: 512,
    height: 512,
  };
  const normalTex: TextureAsset = {
    id: uid('tex_'),
    name: `${pack.materialName}_Normal.png`,
    dataUrl: maps.normalUrl,
    width: 512,
    height: 512,
  };
  const roughTex: TextureAsset = {
    id: uid('tex_'),
    name: `${pack.materialName}_Roughness.png`,
    dataUrl: maps.roughnessUrl,
    width: 512,
    height: 512,
  };
  const mat = defaultMaterial(pack.materialName);
  mat.color = '#ffffff';
  mat.roughness = pack.roughness;
  mat.metallic = pack.metallic;
  mat.emissive = pack.emissive;
  mat.emissiveIntensity = pack.emissiveIntensity;
  mat.textureId = albedoTex.id;
  mat.normalTextureId = normalTex.id;
  mat.roughnessTextureId = roughTex.id;
  return { material: mat, textures: [albedoTex, normalTex, roughTex] };
}

export function prismCategoryToAssetCategory(cat: StoreCategoryId): AssetCategory {
  if (cat === 'characters') return 'characters';
  return 'imported';
}

export function uidForImport(): ID {
  return uid('obj_');
}
