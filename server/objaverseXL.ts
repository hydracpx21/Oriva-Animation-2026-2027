import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { Readable } from 'node:stream';
import type { Request, Response, Router } from 'express';
import express from 'express';

const gunzipAsync = promisify(gunzip);

const HF_DATASETS_SERVER = 'https://datasets-server.huggingface.co';
const OBJAVERSE_XL_DATASET = 'allenai/objaverse-xl';
const OBJAVERSE_XL_CONFIG = 'default';
const OBJAVERSE_XL_SPLIT = 'train';
const OBJAVERSE_V1_OBJECT_PATHS_URL =
  'https://huggingface.co/datasets/allenai/objaverse/resolve/main/object-paths.json.gz';
const OBJAVERSE_V1_BASE_URL =
  'https://huggingface.co/datasets/allenai/objaverse/resolve/main/';

const ALLOWED_SOURCES = new Set(['sketchfab', 'smithsonian', 'github', 'thingiverse']);
const ALLOWED_FILE_TYPES = new Set(['glb', 'gltf', 'obj', 'fbx', 'stl', 'dae', 'ply', '3mf']);

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'raw.githubusercontent.com',
  '3d-api.si.edu',
  'huggingface.co',
  'us.aws.cdn.hf.co',
  'cas-bridge.xethub.hf.co',
  'cdn-lfs.huggingface.co',
  'cdn-lfs-us-1.huggingface.co',
  'cdn-lfs-eu-1.huggingface.co',
]);

const ALLOWED_THUMB_HOSTS = new Set([
  'media.sketchfab.com',
  '3d-api.si.edu',
]);

const MAX_DOWNLOAD_BYTES = 80 * 1024 * 1024; // 80 MB per on-demand model
const MAX_COMPANION_BYTES = 20 * 1024 * 1024; // 20 MB per companion texture/bin
const MAX_THUMB_BYTES = 5 * 1024 * 1024; // 5 MB per thumbnail preview
const MAX_REDIRECTS = 5;

export interface LicenseInfo {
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
  license: LicenseInfo;
  downloadable: boolean;
  downloadKind: 'objaverse_glb' | 'smithsonian_glb' | 'github_raw' | 'external_only';
  directRawUrl: string | null;
  baseAssetDirUrl: string | null;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

class TtlCache<T> {
  private map = new Map<string, CacheEntry<T>>();
  constructor(private readonly maxEntries: number, private readonly ttlMs: number) {}

  get(key: string): T | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.map.delete(key);
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, customTtlMs?: number) {
    if (this.map.has(key)) this.map.delete(key);
    while (this.map.size >= this.maxEntries) {
      const firstKey = this.map.keys().next().value;
      if (firstKey === undefined) break;
      this.map.delete(firstKey);
    }
    this.map.set(key, { value, expiresAt: Date.now() + (customTtlMs ?? this.ttlMs) });
  }
}

const statsCache = new TtlCache<{
  total: number;
  sources: Record<string, number>;
  updatedAt: string;
}>(4, 60 * 60 * 1000);

const searchCache = new TtlCache<{
  total: number;
  offset: number;
  length: number;
  partial: boolean;
  items: ObjaverseCatalogItem[];
}>(180, 10 * 60 * 1000);

const sketchfabMetaCache = new TtlCache<SketchfabMeta | null>(1200, 6 * 60 * 60 * 1000);

interface SketchfabMeta {
  name: string;
  thumbnail: string | null;
  author: string | null;
  faceCount: number | null;
  vertexCount: number | null;
  categories: string[];
  embedUrl: string | null;
  licenseRaw: string | null;
  licenseUrl: string | null;
  licenseLabel: string | null;
  licenseRequirements: string | null;
  isDownloadable: boolean;
}

// Lazy on-demand Objaverse 1.0 object-paths lookup (UID -> HF GLB path).
// Only fetched once when checking/downloading Sketchfab models, never upfront.
let objectPathsPromise: Promise<Map<string, string>> | null = null;
let objectPathsMap: Map<string, string> | null = null;
let objectPathsFailedAt = 0;

async function ensureObjectPaths(): Promise<Map<string, string> | null> {
  if (objectPathsMap) return objectPathsMap;
  if (objectPathsFailedAt && Date.now() - objectPathsFailedAt < 2 * 60 * 1000) {
    return null;
  }
  if (!objectPathsPromise) {
    objectPathsPromise = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 35_000);
      try {
        const res = await fetchWithSafeRedirects(OBJA_PATHS_START(), {
          signal: controller.signal,
          headers: { 'User-Agent': 'Orvia-Animation/1.0' },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        const jsonBuf = await gunzipAsync(buf);
        const parsed = JSON.parse(jsonBuf.toString('utf8')) as Record<string, string>;
        const map = new Map<string, string>();
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string' && v.startsWith('glbs/') && v.endsWith('.glb')) {
            map.set(k, v);
          }
        }
        objectPathsMap = map;
        objectPathsFailedAt = 0;
        return map;
      } catch {
        objectPathsFailedAt = Date.now();
        objectPathsPromise = null;
        return new Map<string, string>();
      } finally {
        clearTimeout(timer);
      }
    })();
  }
  const result = await objectPathsPromise;
  return result.size > 0 ? result : null;
}

function OBJA_PATHS_START(): string {
  return OBJAVERSE_V1_OBJECT_PATHS_URL;
}

function isPrivateOrBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().trim();
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (h === '169.254.169.254' || h === 'metadata.google.internal') return true;
  // IPv4 literal check
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
  }
  // IPv6 loopback / private
  if (h.includes(':') && (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80'))) {
    return true;
  }
  return false;
}

function isAllowedDownloadUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrBlockedHost(host)) return null;
  const allowed =
    ALLOWED_DOWNLOAD_HOSTS.has(host)
    || host.endsWith('.hf.co')
    || host.endsWith('.huggingface.co');
  if (!allowed) return null;
  return parsed;
}

async function fetchWithSafeRedirects(
  initialUrl: string,
  init: RequestInit = {},
  allowAnyHfCdn = true,
): Promise<globalThis.Response> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const parsed = isAllowedDownloadUrl(currentUrl);
    if (!parsed) {
      throw new Error('Blocked download host');
    }
    if (!allowAnyHfCdn && !ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase())) {
      throw new Error('Blocked redirect host');
    }
    const res = await fetch(parsed.toString(), {
      ...init,
      redirect: 'manual',
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error('Redirect without location');
      currentUrl = new URL(location, parsed).toString();
      continue;
    }
    return res;
  }
  throw new Error('Too many redirects');
}

function isAllowedThumbUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrBlockedHost(host)) return null;
  if (!ALLOWED_THUMB_HOSTS.has(host)) return null;
  return parsed;
}

async function fetchThumbWithSafeRedirects(
  initialUrl: string,
  init: RequestInit = {},
): Promise<globalThis.Response> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const parsed = isAllowedThumbUrl(currentUrl);
    if (!parsed) {
      throw new Error('Blocked thumbnail host');
    }
    const res = await fetch(parsed.toString(), {
      ...init,
      redirect: 'manual',
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error('Redirect without location');
      currentUrl = new URL(location, parsed).toString();
      continue;
    }
    return res;
  }
  throw new Error('Too many redirects');
}

function toProxiedThumbUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const parsed = isAllowedThumbUrl(rawUrl);
  if (!parsed) return null;
  return `/api/objaverse/thumb?url=${encodeURIComponent(parsed.toString())}`;
}

function analyzeLicense(
  rawInput: string | null | undefined,
  extraUrl?: string | null,
  extraLabel?: string | null,
): LicenseInfo {
  const raw = (rawInput ?? extraLabel ?? '').trim() || null;
  const low = (raw ?? '').toLowerCase();

  if (!raw || low === 'null' || low === 'none' || low === 'unknown' || low === 'other') {
    return {
      raw,
      code: 'UNKNOWN',
      label: 'Não especificada',
      url: extraUrl ?? null,
      commercialUse: 'unknown',
      attributionRequired: null,
      shareAlike: false,
      requiresReview: true,
      summary: 'A licença não foi informada automaticamente. Verifique o repositório original antes de usar em projetos comerciais.',
    };
  }

  if (low.includes('zero') || low.includes('cc0') || low.includes('public domain') || low.includes('unlicense')) {
    return {
      raw,
      code: 'CC0',
      label: 'CC0 / Domínio Público',
      url: extraUrl ?? 'https://creativecommons.org/publicdomain/zero/1.0/',
      commercialUse: 'allowed',
      attributionRequired: false,
      shareAlike: false,
      requiresReview: false,
      summary: 'Uso livre, inclusive comercial, sem obrigatoriedade de atribuição.',
    };
  }

  if (low.includes('non-commercial') || low.includes('noncommercial') || /\bby-nc\b/.test(low)) {
    const sa = low.includes('sharealike') || low.includes('share-alike') || low.includes('-sa');
    const nd = low.includes('no derivatives') || low.includes('noderivs') || low.includes('-nd');
    return {
      raw,
      code: nd ? 'CC BY-NC-ND' : sa ? 'CC BY-NC-SA' : 'CC BY-NC',
      label: nd ? 'CC BY-NC-ND' : sa ? 'CC BY-NC-SA' : 'CC BY-NC',
      url: extraUrl ?? 'https://creativecommons.org/licenses/by-nc/4.0/',
      commercialUse: 'restricted',
      attributionRequired: true,
      shareAlike: sa,
      requiresReview: true,
      summary: nd
        ? 'Somente uso não comercial, com atribuição e sem obras derivadas.'
        : sa
          ? 'Somente uso não comercial, com atribuição e compartilhamento sob a mesma licença.'
          : 'Somente uso não comercial e exige atribuição ao autor.',
    };
  }

  if (low.includes('no derivatives') || low.includes('noderivs') || /\bby-nd\b/.test(low)) {
    return {
      raw,
      code: 'CC BY-ND',
      label: 'CC BY-ND',
      url: extraUrl ?? 'https://creativecommons.org/licenses/by-nd/4.0/',
      commercialUse: 'allowed',
      attributionRequired: true,
      shareAlike: false,
      requiresReview: true,
      summary: 'Permite uso comercial com atribuição, mas não permite redistribuir modificações.',
    };
  }

  if (low.includes('sharealike') || low.includes('share-alike') || /\bby-sa\b/.test(low)) {
    return {
      raw,
      code: 'CC BY-SA',
      label: 'CC BY-SA',
      url: extraUrl ?? 'https://creativecommons.org/licenses/by-sa/4.0/',
      commercialUse: 'allowed',
      attributionRequired: true,
      shareAlike: true,
      requiresReview: true,
      summary: 'Permite uso comercial com atribuição; obras derivadas devem usar a mesma licença.',
    };
  }

  if (low.includes('creative commons') || low.includes('attribution') || /\bcc[- ]by\b/.test(low)) {
    return {
      raw,
      code: 'CC BY',
      label: 'CC BY (Atribuição)',
      url: extraUrl ?? 'https://creativecommons.org/licenses/by/4.0/',
      commercialUse: 'allowed',
      attributionRequired: true,
      shareAlike: false,
      requiresReview: false,
      summary: 'Permite uso comercial e modificações, desde que dê crédito ao autor.',
    };
  }

  if (low.includes('mit license') || low === 'mit') {
    return {
      raw,
      code: 'MIT',
      label: 'MIT License',
      url: extraUrl ?? 'https://opensource.org/licenses/MIT',
      commercialUse: 'allowed',
      attributionRequired: true,
      shareAlike: false,
      requiresReview: false,
      summary: 'Licença permissiva: permite uso comercial e edição mantendo o aviso de copyright.',
    };
  }

  if (low.includes('apache')) {
    return {
      raw,
      code: 'APACHE-2.0',
      label: 'Apache License 2.0',
      url: extraUrl ?? 'https://www.apache.org/licenses/LICENSE-2.0',
      commercialUse: 'allowed',
      attributionRequired: true,
      shareAlike: false,
      requiresReview: false,
      summary: 'Permite uso comercial e modificações mantendo créditos e aviso de licença.',
    };
  }

  if (low.includes('bsd')) {
    return {
      raw,
      code: 'BSD',
      label: raw,
      url: extraUrl ?? 'https://opensource.org/licenses/BSD-3-Clause',
      commercialUse: 'allowed',
      attributionRequired: true,
      shareAlike: false,
      requiresReview: false,
      summary: 'Licença permissiva com aviso de copyright.',
    };
  }

  if (low.includes('gpl') || low.includes('agpl') || low.includes('lgpl') || low.includes('mpl')) {
    return {
      raw,
      code: 'COPYLEFT',
      label: raw,
      url: extraUrl ?? 'https://www.gnu.org/licenses/gpl-3.0.html',
      commercialUse: 'allowed',
      attributionRequired: true,
      shareAlike: true,
      requiresReview: true,
      summary: 'Licença copyleft: redistribuições podem exigir a mesma licença aberta.',
    };
  }

  return {
    raw,
    code: 'CUSTOM',
    label: raw.length > 36 ? `${raw.slice(0, 34)}…` : raw,
    url: extraUrl ?? null,
    commercialUse: 'unknown',
    attributionRequired: null,
    shareAlike: false,
    requiresReview: true,
    summary: 'Licença personalizada. Revise o texto original antes de utilizar em produção.',
  };
}

function prettifyTitle(raw: string): string {
  const withoutExt = raw.replace(/\.(glb|gltf|obj|fbx|stl|dae|ply|3mf)$/i, '');
  let decoded = withoutExt;
  try {
    decoded = decodeURIComponent(withoutExt);
  } catch {
    // keep raw
  }
  const spaced = decoded
    .replace(/[-_]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  if (!spaced) return 'Modelo 3D';
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function githubBlobToRaw(fileIdentifier: string): { rawUrl: string; baseDirUrl: string; repo: string; fileName: string } | null {
  try {
    const u = new URL(fileIdentifier);
    if (u.hostname.toLowerCase() !== 'github.com') return null;
    const parts = u.pathname.split('/').filter(Boolean);
    const blobIdx = parts.indexOf('blob');
    if (blobIdx < 2 || parts.length <= blobIdx + 2) return null;
    const owner = parts[0];
    const repo = parts[1];
    const refAndPath = parts.slice(blobIdx + 1);
    const rawPath = refAndPath.join('/');
    const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${rawPath}`;
    const lastSlash = rawUrl.lastIndexOf('/');
    const baseDirUrl = lastSlash > 0 ? rawUrl.slice(0, lastSlash + 1) : rawUrl;
    const fileName = decodeURIComponent(parts[parts.length - 1] ?? 'model');
    return { rawUrl, baseDirUrl, repo: `${owner}/${repo}`, fileName };
  } catch {
    return null;
  }
}

function extractSketchfabUid(fileIdentifier: string): string | null {
  const m = fileIdentifier.match(/sketchfab\.com\/3d-models\/(?:.*-)?([0-9a-f]{32})/i);
  return m ? m[1].toLowerCase() : null;
}

function safeParseJson(str: string | null | undefined): Record<string, unknown> {
  if (!str) return {};
  try {
    const v = JSON.parse(str);
    return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function fetchSketchfabMeta(uid: string): Promise<SketchfabMeta | null> {
  const cached = sketchfabMetaCache.get(uid);
  if (cached !== undefined) return cached;
  if (!/^[0-9a-f]{32}$/i.test(uid)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(`https://api.sketchfab.com/v3/models/${uid}`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Orvia-Animation/1.0' },
    });
    if (!res.ok) {
      sketchfabMetaCache.set(uid, null, 10 * 60 * 1000);
      return null;
    }
    const d = (await res.json()) as {
      name?: string;
      embedUrl?: string;
      faceCount?: number;
      vertexCount?: number;
      isDownloadable?: boolean;
      user?: { displayName?: string };
      categories?: Array<{ name?: string }>;
      license?: { fullName?: string; label?: string; url?: string; requirements?: string };
      thumbnails?: { images?: Array<{ width?: number; url?: string }> };
    };
    const imgs = (d.thumbnails?.images ?? []).filter((im) => typeof im.url === 'string' && im.url.startsWith('https://'));
    imgs.sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
    const thumb = imgs.find((im) => (im.width ?? 0) >= 256 && (im.width ?? 0) <= 800)?.url ?? imgs[0]?.url ?? null;

    const meta: SketchfabMeta = {
      name: typeof d.name === 'string' && d.name.trim() ? d.name.trim() : 'Modelo Sketchfab',
      thumbnail: thumb,
      author: typeof d.user?.displayName === 'string' ? d.user.displayName : null,
      faceCount: typeof d.faceCount === 'number' ? d.faceCount : null,
      vertexCount: typeof d.vertexCount === 'number' ? d.vertexCount : null,
      categories: (d.categories ?? []).map((c) => c.name ?? '').filter(Boolean),
      embedUrl: typeof d.embedUrl === 'string' && d.embedUrl.startsWith('https://sketchfab.com/') ? d.embedUrl : null,
      licenseRaw: d.license?.fullName ?? d.license?.label ?? null,
      licenseLabel: d.license?.label ?? d.license?.fullName ?? null,
      licenseUrl: typeof d.license?.url === 'string' && d.license.url.startsWith('http') ? d.license.url : null,
      licenseRequirements: d.license?.requirements ?? null,
      isDownloadable: Boolean(d.isDownloadable),
    };
    sketchfabMetaCache.set(uid, meta);
    return meta;
  } catch {
    sketchfabMetaCache.set(uid, null, 2 * 60 * 1000);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, idx: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) return;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

interface RawHfRow {
  row_idx: number;
  row: {
    fileIdentifier: string;
    source: string;
    license: string | null;
    fileType: string;
    sha256: string;
    metadata: string | null;
  };
}

function escapeSqlLike(term: string): string {
  return term
    .replace(/\\/g, '')
    .replace(/'/g, "''")
    .replace(/[%_]/g, '')
    .trim();
}

function sanitizeSearchTerm(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[^\p{L}\p{N}\s\-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function buildWhereClause(params: {
  source: string;
  fileType: string;
  license: string;
  query: string;
  matchMetadataToo: boolean;
}): string {
  const parts: string[] = [];

  if (params.source && params.source !== 'all' && ALLOWED_SOURCES.has(params.source)) {
    parts.push(`"source"='${params.source}'`);
  }

  if (params.fileType && params.fileType !== 'all' && ALLOWED_FILE_TYPES.has(params.fileType)) {
    parts.push(`"fileType"='${params.fileType}'`);
  }

  switch (params.license) {
    case 'cc0':
      parts.push(`("license" ILIKE '%Zero%' OR "license" ILIKE '%CC0%')`);
      break;
    case 'cc-by':
      parts.push(`("license" ILIKE '%Attribution%' AND "license" NOT ILIKE '%Non-Commercial%')`);
      break;
    case 'mit':
      parts.push(`"license" ILIKE '%MIT%'`);
      break;
    case 'apache':
      parts.push(`"license" ILIKE '%Apache%'`);
      break;
    case 'commercial':
      parts.push(
        `("license" ILIKE '%Zero%' OR "license" ILIKE '%MIT%' OR "license" ILIKE '%Apache%' OR "license" ILIKE '%BSD%' OR ("license" ILIKE '%Attribution%' AND "license" NOT ILIKE '%Non-Commercial%'))`,
      );
      break;
    case 'specified':
      parts.push(`"license" IS NOT NULL`);
      break;
    default:
      break;
  }

  if (params.query) {
    const tokens = params.query
      .split(' ')
      .map(escapeSqlLike)
      .filter((t) => t.length >= 2)
      .slice(0, 3);
    for (const tok of tokens) {
      if (params.matchMetadataToo) {
        parts.push(`("fileIdentifier" ILIKE '%${tok}%' OR "metadata" ILIKE '%${tok}%')`);
      } else {
        parts.push(`"fileIdentifier" ILIKE '%${tok}%'`);
      }
    }
  }

  return parts.join(' AND ');
}

async function queryHfRows(
  endpoint: 'rows' | 'search' | 'filter',
  params: Record<string, string | number>,
  timeoutMs = 15_000,
): Promise<{ rows: RawHfRow[]; num_rows_total: number; partial: boolean }> {
  const qs = new URLSearchParams({
    dataset: OBJAVERSE_XL_DATASET,
    config: OBJAVERSE_XL_CONFIG,
    split: OBJAVERSE_XL_SPLIT,
  });
  for (const [k, v] of Object.entries(params)) {
    qs.set(k, String(v));
  }
  const url = `${HF_DATASETS_SERVER}/${endpoint}?${qs.toString()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Orvia-Animation/1.0' },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Orvia Model API HTTP ${res.status}: ${text.slice(0, 160)}`);
    }
    const json = (await res.json()) as {
      rows?: RawHfRow[];
      num_rows_total?: number;
      partial?: boolean;
    };
    return {
      rows: Array.isArray(json.rows) ? json.rows : [],
      num_rows_total: typeof json.num_rows_total === 'number' ? json.num_rows_total : 0,
      partial: Boolean(json.partial),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function normalizeRow(raw: RawHfRow, objPaths: Map<string, string> | null): Promise<ObjaverseCatalogItem | null> {
  const r = raw.row;
  if (!r || !r.fileIdentifier) return null;
  const source = ALLOWED_SOURCES.has(r.source)
    ? (r.source as ObjaverseCatalogItem['source'])
    : 'github';
  const fileType = (r.fileType || 'glb').toLowerCase();
  const meta = safeParseJson(r.metadata);

  let title = 'Modelo 3D';
  let author: string | null = null;
  let repo: string | null = null;
  let thumbnail: string | null = null;
  let sketchfabUid: string | null = null;
  let embedUrl: string | null = null;
  let faceCount: number | null = null;
  let vertexCount: number | null = null;
  let categories: string[] = [];
  let downloadable = false;
  let downloadKind: ObjaverseCatalogItem['downloadKind'] = 'external_only';
  let directRawUrl: string | null = null;
  let baseAssetDirUrl: string | null = null;
  let license = analyzeLicense(r.license);

  if (source === 'sketchfab') {
    const uid = extractSketchfabUid(r.fileIdentifier);
    sketchfabUid = uid;
    embedUrl = uid ? `https://sketchfab.com/models/${uid}/embed` : null;
    title = uid ? `Modelo ${uid.slice(0, 8).toUpperCase()}` : 'Modelo Sketchfab';
    if (uid && objPaths?.has(uid)) {
      downloadable = true;
      downloadKind = 'objaverse_glb';
    }
    if (uid) {
      const sfMeta = await fetchSketchfabMeta(uid);
      if (sfMeta) {
        title = sfMeta.name;
        thumbnail = toProxiedThumbUrl(sfMeta.thumbnail);
        author = sfMeta.author;
        faceCount = sfMeta.faceCount;
        vertexCount = sfMeta.vertexCount;
        categories = sfMeta.categories;
        if (sfMeta.embedUrl) embedUrl = sfMeta.embedUrl;
        if (sfMeta.licenseRaw || sfMeta.licenseLabel) {
          license = analyzeLicense(sfMeta.licenseRaw ?? r.license, sfMeta.licenseUrl, sfMeta.licenseLabel);
        }
      }
    }
  } else if (source === 'smithsonian') {
    const metaTitle = typeof meta.title === 'string' ? meta.title.trim() : '';
    const lastSeg = r.fileIdentifier.split('/').pop() ?? 'smithsonian.glb';
    title = metaTitle || prettifyTitle(lastSeg);
    author = 'Smithsonian Institution';
    categories = ['Ciência & História'];
    if (r.fileIdentifier.startsWith('https://3d-api.si.edu/')) {
      directRawUrl = r.fileIdentifier;
      downloadable = true;
      downloadKind = 'smithsonian_glb';
    }
  } else if (source === 'github') {
    const parsed = githubBlobToRaw(r.fileIdentifier);
    if (parsed) {
      title = prettifyTitle(parsed.fileName);
      repo = parsed.repo;
      author = parsed.repo.split('/')[0] ?? null;
      directRawUrl = parsed.rawUrl;
      baseAssetDirUrl = parsed.baseDirUrl;
      downloadable = ALLOWED_FILE_TYPES.has(fileType);
      downloadKind = downloadable ? 'github_raw' : 'external_only';
    } else {
      const lastSeg = r.fileIdentifier.split('/').pop() ?? 'model';
      title = prettifyTitle(lastSeg);
    }
  } else if (source === 'thingiverse') {
    const fn = typeof meta.filename === 'string' ? meta.filename.trim() : '';
    title = fn ? prettifyTitle(fn) : 'Modelo Thingiverse';
    author = 'Thingiverse';
    categories = ['Impressão 3D'];
    downloadable = false;
    downloadKind = 'external_only';
  }

  return {
    id: `${source}:${r.sha256 || raw.row_idx}`,
    sha256: r.sha256 || '',
    title,
    source,
    fileType,
    fileIdentifier: r.fileIdentifier,
    sourceUrl: r.fileIdentifier,
    author,
    repo,
    thumbnail,
    sketchfabUid,
    embedUrl,
    faceCount,
    vertexCount,
    categories,
    license,
    downloadable,
    downloadKind,
    directRawUrl,
    baseAssetDirUrl,
  };
}

export function createObjaverseRouter(): Router {
  const router = express.Router();

  // 1. Live stats from AllenAI Objaverse-XL (cached 1h)
  router.get('/stats', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'public, max-age=1800');
    const cached = statsCache.get('global');
    if (cached) {
      res.json(cached);
      return;
    }
    try {
      const sizeRes = await fetch(
        `${HF_DATASETS_SERVER}/size?dataset=${encodeURIComponent(OBJAVERSE_XL_DATASET)}`,
        { headers: { 'User-Agent': 'Orvia-Animation/1.0' } },
      );
      if (!sizeRes.ok) throw new Error(`HTTP ${sizeRes.status}`);
      const sizeJson = (await sizeRes.json()) as { size?: { dataset?: { num_rows?: number } } };
      const total = sizeJson.size?.dataset?.num_rows ?? 10850997;

      let allOk = true;
      const sourceEntries = await Promise.all(
        ['github', 'thingiverse', 'sketchfab', 'smithsonian'].map(async (src) => {
          try {
            const r = await queryHfRows('filter', { where: `"source"='${src}'`, offset: 0, length: 1 }, 20_000);
            return [src, r.num_rows_total] as const;
          } catch {
            allOk = false;
            return [src, 0] as const;
          }
        }),
      );
      const sources: Record<string, number> = {};
      for (const [k, v] of sourceEntries) sources[k] = v;

      const payload = {
        total,
        sources,
        updatedAt: new Date().toISOString(),
      };
      if (allOk) statsCache.set('global', payload);
      else statsCache.set('global', payload, 30_000);
      res.json(payload);
    } catch {
      res.status(502).json({ error: 'Não foi possível consultar as estatísticas do Orvia Model no momento.' });
    }
  });

  // 2. Live search & filtered browse across 10.8M+ models
  router.get('/search', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'public, max-age=120');

    const query = sanitizeSearchTerm(typeof req.query['q'] === 'string' ? req.query['q'] : '');
    const sourceRaw = typeof req.query['source'] === 'string' ? req.query['source'].toLowerCase() : 'all';
    const source = sourceRaw === 'all' || ALLOWED_SOURCES.has(sourceRaw) ? sourceRaw : 'all';
    const fileTypeRaw = typeof req.query['fileType'] === 'string' ? req.query['fileType'].toLowerCase() : 'all';
    const fileType = fileTypeRaw === 'all' || ALLOWED_FILE_TYPES.has(fileTypeRaw) ? fileTypeRaw : 'all';
    const licenseRaw = typeof req.query['license'] === 'string' ? req.query['license'].toLowerCase() : 'all';
    const license = ['all', 'commercial', 'cc0', 'cc-by', 'mit', 'apache', 'specified'].includes(licenseRaw)
      ? licenseRaw
      : 'all';
    const offset = Math.max(0, Math.min(10_000_000, Math.floor(Number(req.query['offset']) || 0)));
    const length = Math.max(1, Math.min(24, Math.floor(Number(req.query['length']) || 12)));

    const cacheKey = JSON.stringify({ query, source, fileType, license, offset, length });
    const cached = searchCache.get(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    try {
      let hfResult: { rows: RawHfRow[]; num_rows_total: number; partial: boolean };
      const hasStructuredFilter = source !== 'all' || fileType !== 'all' || license !== 'all';
      const fetchLength = Math.min(48, Math.max(length * 2, length + 8));

      if (query && !hasStructuredFilter) {
        hfResult = await queryHfRows('search', { query, offset, length: fetchLength }, 15_000);
      } else if (hasStructuredFilter || query) {
        const where = buildWhereClause({
          source,
          fileType,
          license,
          query,
          matchMetadataToo: source === 'smithsonian' || source === 'thingiverse' || Boolean(query && !hasStructuredFilter),
        });
        if (!where) {
          hfResult = await queryHfRows('rows', { offset, length: fetchLength }, 15_000);
        } else {
          hfResult = await queryHfRows('filter', { where, offset, length: fetchLength }, 16_000);
        }
      } else {
        hfResult = await queryHfRows('rows', { offset, length: fetchLength }, 15_000);
      }

      const needsSketchfabPaths = hfResult.rows.some((r) => r.row?.source === 'sketchfab');
      const objPaths = needsSketchfabPaths
        ? await Promise.race([
            ensureObjectPaths(),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
          ])
        : null;

      const normalized = await mapWithConcurrency(hfResult.rows, 6, (row) => normalizeRow(row, objPaths));
      const seenKeys = new Set<string>();
      const seenTitles = new Set<string>();
      const isFeaturedSketchfab = !query && source === 'sketchfab';
      const items: ObjaverseCatalogItem[] = [];

      for (const item of normalized) {
        if (!item) continue;
        if (isFeaturedSketchfab && (!item.thumbnail || !item.downloadable)) continue;
        const idKey = item.sha256 || item.sketchfabUid || item.directRawUrl || item.id;
        const titleKey = item.title
          .toLowerCase()
          .replace(/[^a-z0-9\p{L}]+/gu, ' ')
          .replace(/\b(obj\d+|object|model|mesh|low\s*poly|free|3d)\b/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (seenKeys.has(idKey)) continue;
        if (titleKey && titleKey.length >= 2 && seenTitles.has(titleKey)) continue;
        seenKeys.add(idKey);
        if (titleKey && titleKey.length >= 2) seenTitles.add(titleKey);
        items.push(item);
        if (items.length >= length) break;
      }

      const payload = {
        total: hfResult.num_rows_total,
        offset,
        length,
        partial: hfResult.partial,
        items,
      };
      searchCache.set(cacheKey, payload);
      res.json(payload);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Erro ao consultar Orvia Model';
      res.status(502).json({ error: msg });
    }
  });

  // 3. On-demand item lookup / verify Sketchfab direct GLB availability & license
  router.get('/item-meta', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const uid = typeof req.query['uid'] === 'string' ? req.query['uid'].toLowerCase().trim() : '';
    if (!/^[0-9a-f]{32}$/.test(uid)) {
      res.status(400).json({ error: 'Identificador inválido.' });
      return;
    }
    const [sfMeta, objPaths] = await Promise.all([
      fetchSketchfabMeta(uid),
      ensureObjectPaths(),
    ]);
    const hasGlb = Boolean(objPaths?.has(uid));
    res.json({
      uid,
      downloadable: hasGlb,
      downloadKind: hasGlb ? 'objaverse_glb' : 'external_only',
      meta: sfMeta,
      license: sfMeta
        ? analyzeLicense(sfMeta.licenseRaw, sfMeta.licenseUrl, sfMeta.licenseLabel)
        : null,
    });
  });

  // 4. On-demand secure model download proxy (SSRF-protected, size-capped, streaming)
  router.get('/download', async (req: Request, res: Response) => {
    const source = typeof req.query['source'] === 'string' ? req.query['source'].toLowerCase() : '';
    const uid = typeof req.query['uid'] === 'string' ? req.query['uid'].toLowerCase().trim() : '';
    const rawUrl = typeof req.query['url'] === 'string' ? req.query['url'].trim() : '';

    let targetUrl: string | null = null;

    if (source === 'sketchfab' && /^[0-9a-f]{32}$/.test(uid)) {
      const map = await ensureObjectPaths();
      const relPath = map?.get(uid);
      if (!relPath) {
        res.status(404).json({
          error: 'Este modelo não possui cópia GLB direta no acervo Orvia Model. Abra a página oficial para verificar o download.',
        });
        return;
      }
      targetUrl = `${OBJAVERSE_V1_BASE_URL}${relPath}`;
    } else if (source === 'smithsonian' || source === 'github') {
      const parsed = isAllowedDownloadUrl(rawUrl);
      if (!parsed) {
        res.status(400).json({ error: 'URL de download não permitida.' });
        return;
      }
      const host = parsed.hostname.toLowerCase();
      if (source === 'smithsonian' && host !== '3d-api.si.edu') {
        res.status(400).json({ error: 'Origem inválida para Smithsonian.' });
        return;
      }
      if (source === 'github' && host !== 'raw.githubusercontent.com') {
        res.status(400).json({ error: 'Origem inválida para GitHub.' });
        return;
      }
      targetUrl = parsed.toString();
    } else {
      res.status(400).json({ error: 'Fonte não suportada para download direto.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    const clearTimer = () => clearTimeout(timer);
    try {
      const upstream = await fetchWithSafeRedirects(targetUrl, {
        signal: controller.signal,
        headers: { 'User-Agent': 'Orvia-Animation/1.0' },
      });
      if (!upstream.ok || !upstream.body) {
        clearTimer();
        res.status(upstream.status === 404 ? 404 : 502).json({
          error: `Falha ao baixar o modelo remoto (HTTP ${upstream.status}).`,
        });
        return;
      }
      // Note: Node fetch transparently decompresses gzip/br/deflate, so upstream
      // Content-Length only reflects the transfer size when no Content-Encoding is set.
      const hasEncoding = Boolean(upstream.headers.get('content-encoding'));
      const declaredLen = hasEncoding ? 0 : Number(upstream.headers.get('content-length') || 0);
      if (declaredLen > MAX_DOWNLOAD_BYTES) {
        clearTimer();
        controller.abort();
        res.status(413).json({
          error: `Modelo excede o limite de ${(MAX_DOWNLOAD_BYTES / (1024 * 1024)).toFixed(0)} MB para importação direta.`,
        });
        return;
      }

      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=1800');
      if (declaredLen > 0) res.setHeader('Content-Length', String(declaredLen));

      const nodeStream = Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream);
      let bytes = 0;
      nodeStream.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MAX_DOWNLOAD_BYTES) {
          clearTimer();
          controller.abort();
          nodeStream.destroy(new Error('File size limit exceeded'));
        }
      });
      nodeStream.on('end', clearTimer);
      nodeStream.on('error', () => {
        clearTimer();
        if (!res.headersSent) res.status(502).end();
        else res.destroy();
      });
      res.on('close', () => {
        clearTimer();
        if (!res.writableEnded) {
          controller.abort();
          nodeStream.destroy();
        }
      });
      nodeStream.pipe(res);
    } catch {
      clearTimer();
      if (!res.headersSent) {
        res.status(502).json({ error: 'Tempo esgotado ou falha de conexão ao baixar o modelo.' });
      }
    }
  });

  // 5. On-demand companion asset proxy for GitHub-hosted glTF/OBJ textures, .bin, and .mtl files
  router.get('/companion', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query['url'] === 'string' ? req.query['url'].trim() : '';
    const parsed = isAllowedDownloadUrl(rawUrl);
    if (!parsed || parsed.hostname.toLowerCase() !== 'raw.githubusercontent.com') {
      res.status(400).json({ error: 'URL de recurso auxiliar não permitida.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    const clearTimer = () => clearTimeout(timer);
    try {
      const upstream = await fetchWithSafeRedirects(parsed.toString(), {
        signal: controller.signal,
        headers: { 'User-Agent': 'Orvia-Animation/1.0' },
      });
      if (!upstream.ok || !upstream.body) {
        clearTimer();
        res.status(upstream.status === 404 ? 404 : 502).end();
        return;
      }
      const hasEncoding = Boolean(upstream.headers.get('content-encoding'));
      const declaredLen = hasEncoding ? 0 : Number(upstream.headers.get('content-length') || 0);
      if (declaredLen > MAX_COMPANION_BYTES) {
        clearTimer();
        controller.abort();
        res.status(413).end();
        return;
      }
      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      const safeType = /^(image\/(png|jpeg|jpg|webp|gif)|application\/octet-stream|text\/plain|model\/)/i.test(contentType)
        ? contentType
        : 'application/octet-stream';
      res.setHeader('Content-Type', safeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=1800');
      if (declaredLen > 0) res.setHeader('Content-Length', String(declaredLen));

      const nodeStream = Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream);
      let bytes = 0;
      nodeStream.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MAX_COMPANION_BYTES) {
          clearTimer();
          controller.abort();
          nodeStream.destroy(new Error('Companion size limit exceeded'));
        }
      });
      nodeStream.on('end', clearTimer);
      nodeStream.on('error', () => {
        clearTimer();
        if (!res.headersSent) res.status(502).end();
        else res.destroy();
      });
      res.on('close', () => {
        clearTimer();
        if (!res.writableEnded) {
          controller.abort();
          nodeStream.destroy();
        }
      });
      nodeStream.pipe(res);
    } catch {
      clearTimer();
      if (!res.headersSent) res.status(502).end();
    }
  });

  // 6. Same-origin thumbnail proxy (strict host allowlist, image-only, size-capped)
  router.get('/thumb', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query['url'] === 'string' ? req.query['url'].trim() : '';
    const parsed = isAllowedThumbUrl(rawUrl);
    if (!parsed) {
      res.status(400).json({ error: 'URL de miniatura não permitida.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    const clearTimer = () => clearTimeout(timer);
    try {
      const upstream = await fetchThumbWithSafeRedirects(parsed.toString(), {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Orvia-Animation/1.0',
          Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
        },
      });
      if (!upstream.ok || !upstream.body) {
        clearTimer();
        res.status(upstream.status === 404 ? 404 : 502).end();
        return;
      }
      const hasEncoding = Boolean(upstream.headers.get('content-encoding'));
      const declaredLen = hasEncoding ? 0 : Number(upstream.headers.get('content-length') || 0);
      if (declaredLen > MAX_THUMB_BYTES) {
        clearTimer();
        controller.abort();
        res.status(413).end();
        return;
      }
      const contentType = (upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!/^image\/(jpeg|jpg|png|webp|gif|avif)$/.test(contentType)) {
        clearTimer();
        res.status(415).end();
        return;
      }

      res.setHeader('Content-Type', contentType === 'image/jpg' ? 'image/jpeg' : contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      if (declaredLen > 0) res.setHeader('Content-Length', String(declaredLen));

      const nodeStream = Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream);
      let bytes = 0;
      nodeStream.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MAX_THUMB_BYTES) {
          clearTimer();
          controller.abort();
          nodeStream.destroy(new Error('Thumbnail size limit exceeded'));
        }
      });
      nodeStream.on('end', clearTimer);
      nodeStream.on('error', () => {
        clearTimer();
        if (!res.headersSent) res.status(502).end();
        else res.destroy();
      });
      res.on('close', () => {
        clearTimer();
        if (!res.writableEnded) {
          controller.abort();
          nodeStream.destroy();
        }
      });
      nodeStream.pipe(res);
    } catch {
      clearTimer();
      if (!res.headersSent) res.status(502).end();
    }
  });

  return router;
}
