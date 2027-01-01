import type { AssetCategory, ID } from '../../types';
import { uid } from '../../lib/utils';

export type StoreCategoryId =
  | 'all'
  | 'models'
  | 'characters'
  | 'environments'
  | 'vehicles'
  | 'animations'
  | 'materials'
  | 'textures'
  | 'hdri'
  | 'vfx'
  | 'audio'
  | '2d'
  | 'favorites'
  | 'imported';

export interface StoreCategoryMeta {
  id: StoreCategoryId;
  label: string;
}

export const STORE_CATEGORIES: StoreCategoryMeta[] = [
  { id: 'all', label: 'Explorar' },
  { id: 'models', label: 'Modelos 3D' },
  { id: 'characters', label: 'Personagens' },
  { id: 'environments', label: 'Cenários' },
  { id: 'vehicles', label: 'Veículos' },
  { id: 'animations', label: 'Animações' },
  { id: 'materials', label: 'Materiais' },
  { id: 'textures', label: 'Texturas' },
  { id: 'hdri', label: 'HDRI / Céus' },
  { id: 'vfx', label: 'VFX' },
  { id: 'audio', label: 'Áudio' },
];

export interface FabLicenseInfo {
  uid: string;
  name: string;
  slug: string;
  isCc: boolean;
  isCc0: boolean;
  originalPrice: number;
  price: number;
  discountPercent: number;
  discountEndDate: string | null;
  currency: string;
  priceFormatted: string;
  originalPriceFormatted: string | null;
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
  engineVersions: string[];
  fileSizeMin: number | null;
  fileSizeMax: number | null;
  files: FabFormatFileInfo[];
}

export interface FabListingSummary {
  uid: string;
  title: string;
  creator: string;
  creatorAvatarUrl: string | null;
  listingType: string;
  prismCategory: StoreCategoryId;
  categoryName: string;
  categorySlug: string;
  thumbnailUrl: string | null;
  thumbnailSmallUrl: string | null;
  previewImages: string[];
  videoPreviewUrl: string | null;
  has3DPreview: boolean;
  modelViewerUrl: string | null;
  fabUrl: string;
  description: string;
  polyCount: { min: number | null; max: number | null } | null;
  rating: number | null;
  reviewCount: number;
  publishedAt: string | null;
  isAiGenerated: boolean;
  tags: string[];
  licenses: FabLicenseInfo[];
  isFree: boolean;
  isDiscounted: boolean;
  discountPercent: number;
  discountEndDate: string | null;
  effectivePrice: number;
  originalPrice: number;
  currency: string;
  priceFormatted: string;
  originalPriceFormatted: string | null;
  formats: FabFormatInfo[];
  prismImportableFormats: string[];
}

export interface FabStatusResponse {
  ok: boolean;
  fabReachable: boolean;
}

export interface FabAccessResponse {
  ok: boolean;
  authorized: boolean;
  status?: number;
  reason?: string;
}

export type FabPriceFilter = 'all' | 'free' | 'discounted' | 'paid';
export type FabLicenseFilter = 'all' | 'cc-by' | 'standard';
export type FabSortOption = 'relevance' | 'popular' | 'newest' | 'rating' | 'price_asc' | 'price_desc';

export interface FabSearchQuery {
  q?: string;
  category?: StoreCategoryId;
  format?: string;
  license?: FabLicenseFilter;
  priceFilter?: FabPriceFilter;
  has3dPreview?: boolean;
  sort?: FabSortOption;
  cursor?: string;
  count?: number;
}

/* ------------------------------------------------------------------ */
/* Live Epic Games Fab API Client                                     */
/* ------------------------------------------------------------------ */

export async function fetchFabStatus(): Promise<FabStatusResponse> {
  try {
    const res = await fetch('/api/fab/status', { credentials: 'include' });
    if (!res.ok) throw new Error('status');
    return (await res.json()) as FabStatusResponse;
  } catch {
    return { ok: false, fabReachable: false };
  }
}

export async function fetchFabFeatured(): Promise<{
  ok: boolean;
  results: FabListingSummary[];
  error?: string;
}> {
  try {
    const res = await fetch('/api/fab/featured', { credentials: 'include' });
    const json = (await res.json().catch(() => ({}))) as any;
    if (!res.ok || !json.ok) {
      return { ok: false, results: [], error: json.error || 'Destaques indisponíveis.' };
    }
    return { ok: true, results: Array.isArray(json.results) ? json.results : [] };
  } catch {
    return { ok: false, results: [], error: 'Erro de conexão com a Epic Games Fab.' };
  }
}

export async function searchFabCatalog(query: FabSearchQuery): Promise<{
  ok: boolean;
  results: FabListingSummary[];
  nextCursor: string | null;
  error?: string;
}> {
  const params = new URLSearchParams();
  if (query.q?.trim()) params.set('q', query.q.trim());
  if (query.category && query.category !== 'all' && query.category !== 'imported' && query.category !== 'favorites') {
    params.set('category', query.category);
  }
  if (query.format && query.format !== 'all') params.set('format', query.format);
  if (query.license && query.license !== 'all') params.set('license', query.license);
  if (query.priceFilter && query.priceFilter !== 'all') params.set('priceFilter', query.priceFilter);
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

export async function fetchFabListingDetail(listingUid: string): Promise<{
  ok: boolean;
  listing?: FabListingSummary;
  error?: string;
}> {
  try {
    const res = await fetch(`/api/fab/listings/${encodeURIComponent(listingUid)}`, { credentials: 'include' });
    const json = (await res.json().catch(() => ({}))) as any;
    if (!res.ok || !json.ok || !json.listing) {
      return { ok: false, error: json.error || 'Detalhes indisponíveis.' };
    }
    return { ok: true, listing: json.listing as FabListingSummary };
  } catch {
    return { ok: false, error: 'Falha ao buscar detalhes do listing Fab.' };
  }
}

export async function checkFabFileAccess(
  listingUid: string,
  formatCode: string,
  fileUid: string,
): Promise<FabAccessResponse> {
  try {
    const params = new URLSearchParams({ format: formatCode, fileUid });
    const res = await fetch(
      `/api/fab/listings/${encodeURIComponent(listingUid)}/access?${params.toString()}`,
      { credentials: 'include' },
    );
    const json = (await res.json().catch(() => ({}))) as FabAccessResponse;
    return {
      ok: Boolean(json?.ok),
      authorized: Boolean(json?.authorized),
      status: json?.status,
      reason: json?.reason,
    };
  } catch {
    return { ok: false, authorized: false, reason: 'Erro ao verificar autorização na Fab.' };
  }
}

export async function downloadAuthorizedFabFile(
  listingUid: string,
  formatCode: string,
  fileUid: string,
  fileName: string,
  onProgress?: (loadedBytes: number, totalBytes: number) => void,
  signal?: AbortSignal,
): Promise<File> {
  const params = new URLSearchParams({
    format: formatCode,
    fileUid,
    name: fileName,
  });
  const res = await fetch(
    `/api/fab/listings/${encodeURIComponent(listingUid)}/download?${params.toString()}`,
    { credentials: 'include', signal },
  );
  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error || `Falha no download autorizado (${res.status}).`);
  }

  const totalBytes = Number(res.headers.get('content-length') || 0);
  if (!res.body || !onProgress) {
    const blob = await res.blob();
    return new File([blob], fileName, { type: blob.type || 'application/octet-stream' });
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
      onProgress(loaded, totalBytes);
    }
  }
  const blob = new Blob(chunks as BlobPart[], { type: res.headers.get('content-type') || 'application/octet-stream' });
  return new File([blob], fileName, { type: blob.type });
}

/* ------------------------------------------------------------------ */
/* Favorites Persistence (localStorage)                               */
/* ------------------------------------------------------------------ */

const FAVORITES_KEY = 'prism:fab:favorites:v1';

export function loadFabFavorites(): FabListingSummary[] {
  try {
    const raw = window.localStorage.getItem(FAVORITES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x) => x && typeof x.uid === 'string' && typeof x.title === 'string');
  } catch {
    return [];
  }
}

export function saveFabFavorites(items: FabListingSummary[]): void {
  try {
    window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(items.slice(0, 120)));
  } catch {
    // ignore storage quota errors
  }
}

export function toggleFabFavoriteItem(
  current: FabListingSummary[],
  item: FabListingSummary,
): { next: FabListingSummary[]; added: boolean } {
  const exists = current.some((x) => x.uid === item.uid);
  const next = exists ? current.filter((x) => x.uid !== item.uid) : [item, ...current];
  saveFabFavorites(next);
  return { next, added: !exists };
}

/* ------------------------------------------------------------------ */
/* Formatting Utilities                                               */
/* ------------------------------------------------------------------ */

export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatCategoryLabel(cat: StoreCategoryId): string {
  switch (cat) {
    case 'models': return 'Modelo 3D';
    case 'characters': return 'Personagem';
    case 'environments': return 'Cenário';
    case 'vehicles': return 'Veículo';
    case 'animations': return 'Animação';
    case 'materials': return 'Material';
    case 'textures': return 'Textura';
    case 'hdri': return 'HDRI / Céu';
    case 'vfx': return 'VFX';
    case 'audio': return 'Áudio';
    case '2d': return '2D';
    case 'favorites': return 'Favoritos';
    case 'imported': return 'Importados';
    default: return 'Asset';
  }
}

export function formatDiscountEndDate(iso: string | null): string | null {
  if (!iso) return null;
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return null;
  }
}

export function formatPolyRange(poly: { min: number | null; max: number | null } | null): string | null {
  if (!poly) return null;
  const fmt = (n: number) =>
    n >= 1_000_000
      ? `${(n / 1_000_000).toFixed(1)}M`
      : n >= 1000
        ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}K`
        : String(n);
  if (poly.min && poly.max && poly.min !== poly.max) return `${fmt(poly.min)} – ${fmt(poly.max)}`;
  if (poly.min) return fmt(poly.min);
  if (poly.max) return fmt(poly.max);
  return null;
}

export function prismCategoryToAssetCategory(cat: StoreCategoryId): AssetCategory {
  if (cat === 'characters') return 'characters';
  return 'imported';
}

export function uidForImport(): ID {
  return uid('obj_');
}
