import express, { type Request, type Response, type Router } from 'express';

const FAB_ORIGIN = 'https://www.fab.com';
const CACHE_TTL_MS = 90 * 1000;

const BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const UID_RE = /^[a-zA-Z0-9_-]{6,80}$/;
const FORMAT_CODE_RE = /^[a-z0-9-]{2,32}$/;
const CURSOR_RE = /^[A-Za-z0-9_=+/%-]{1,160}$/;

export type PrismStoreCategory =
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

export interface NormalizedFabLicense {
  uid: string;
  name: string;
  slug: string;
  isCc: boolean;
  isCc0: boolean;
  price: number;
  currency: string;
  priceFormatted: string;
}

export interface NormalizedFabFormatFile {
  uid: string;
  name: string;
  fileSize: number | null;
}

export interface NormalizedFabFormat {
  code: string;
  name: string;
  groupName: string;
  extensions: string[];
  prismCompatible: boolean;
  fileSizeMin: number | null;
  fileSizeMax: number | null;
  files: NormalizedFabFormatFile[];
}

export interface NormalizedFabListing {
  uid: string;
  title: string;
  creator: string;
  creatorUrl: string | null;
  listingType: string;
  prismCategory: PrismStoreCategory;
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
  licenses: NormalizedFabLicense[];
  isFree: boolean;
  priceFormatted: string;
  formats: NormalizedFabFormat[];
  prismImportableFormats: string[];
}

const responseCache = new Map<string, { expiresAt: number; data: unknown }>();
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

const PRISM_IMPORTABLE_CODES = new Set([
  'glb',
  'gltf',
  'fbx',
  'obj',
  'stl',
  'dae',
  'ply',
  '3mf',
  'additional-files',
]);

const PRISM_IMPORTABLE_EXTS = new Set([
  'glb',
  'gltf',
  'fbx',
  'obj',
  'stl',
  'dae',
  'ply',
  '3mf',
  'zip',
  'hdr',
  'exr',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'wav',
  'mp3',
  'ogg',
  'flac',
  'm4a',
]);

function checkRateLimit(key: string, max = 60, windowMs = 60_000): boolean {
  const now = Date.now();
  const cur = rateBuckets.get(key);
  if (!cur || cur.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (cur.count >= max) return false;
  cur.count += 1;
  return true;
}

function getCache<T>(key: string): T | null {
  const hit = responseCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    responseCache.delete(key);
    return null;
  }
  return hit.data as T;
}

function setCache(key: string, data: unknown): void {
  if (responseCache.size > 250) {
    const oldest = responseCache.keys().next().value;
    if (oldest) responseCache.delete(oldest);
  }
  responseCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, data });
}

function isPrivateOrIpHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
  if (h.includes(':')) return true; // IPv6 literal
  return false;
}

function isAllowedFabMediaUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !raw) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) {
      return false;
    }
    const host = u.hostname.toLowerCase();
    if (isPrivateOrIpHost(host)) return false;
    return (
      host === 'media.fab.com'
      || host === 'static.fab.com'
      || host === 'www.fab.com'
      || host === 'fab.com'
      || host.endsWith('.fab.com')
      || host.endsWith('.epicgames.com')
      || host.endsWith('.epicgames.dev')
    );
  } catch {
    return false;
  }
}

function stripHtml(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatUsdPrice(price: number, currency = 'USD'): string {
  if (!Number.isFinite(price) || price <= 0) return 'Gratuito';
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(price);
  } catch {
    return `$${price.toFixed(2)}`;
  }
}

function inferPrismCategory(raw: any): PrismStoreCategory {
  const lt = String(raw?.listingType ?? '').toLowerCase();
  const catSlug = String(raw?.category?.slug ?? '').toLowerCase();
  const title = String(raw?.title ?? '').toLowerCase();
  const tags = Array.isArray(raw?.tags) ? raw.tags.map((t: any) => String(t?.slug ?? t?.name ?? '')).join(' ').toLowerCase() : '';

  if (lt === 'audio' || catSlug.includes('sound') || catSlug.includes('audio') || catSlug.includes('music')) return 'audio';
  if (lt === 'animation' || catSlug.includes('animation')) return 'animations';
  if (lt === 'hdri' || catSlug === 'skies' || catSlug.startsWith('environments')) return 'environments';
  if (lt === 'material') {
    if (/(pbr|texture|seamless|albedo|normal|roughness|surface|brick|wood|stone|metal|fabric)/.test(`${title} ${tags}`)) {
      return 'textures';
    }
    return 'materials';
  }
  if (catSlug.includes('characters-creatures') || /\b(character|humanoid|hero|rigged|avatar|npc|monster|creature)\b/.test(title)) {
    return 'characters';
  }
  if (/(2d|sprite|ui kit|hud|icon pack|pixel art|tilemap|gui)/.test(`${title} ${catSlug} ${tags}`)) {
    return '2d';
  }
  if (/(skybox|hdri|panorama|environment|biome|landscape)/.test(`${title} ${catSlug}`)) {
    return 'environments';
  }
  return 'models';
}

function normalizeFormats(rawFormats: any[]): NormalizedFabFormat[] {
  if (!Array.isArray(rawFormats)) return [];
  const out: NormalizedFabFormat[] = [];
  for (const f of rawFormats) {
    const ft = f?.assetFormatType ?? {};
    const code = String(ft.code ?? '').toLowerCase();
    if (!code) continue;
    const extensions = Array.isArray(ft.extensions) ? ft.extensions.map((x: unknown) => String(x).toLowerCase()) : [];
    const files: NormalizedFabFormatFile[] = Array.isArray(f?.files)
      ? f.files.map((file: any) => ({
          uid: String(file?.uid ?? ''),
          name: String(file?.name ?? 'asset'),
          fileSize: typeof file?.fileSize === 'number' ? file.fileSize : null,
        }))
      : [];
    const fileHasImportableExt = files.some((fl) => {
      const ext = fl.name.split('.').pop()?.toLowerCase() ?? '';
      return PRISM_IMPORTABLE_EXTS.has(ext);
    });
    const prismCompatible =
      PRISM_IMPORTABLE_CODES.has(code)
      || extensions.some((ext: string) => PRISM_IMPORTABLE_EXTS.has(ext))
      || fileHasImportableExt;

    out.push({
      code,
      name: String(ft.name ?? code.toUpperCase()),
      groupName: String(ft.groupName ?? 'Formats'),
      extensions,
      prismCompatible,
      fileSizeMin: typeof f?.fileSizesRange?.lower === 'number' ? f.fileSizesRange.lower : null,
      fileSizeMax: typeof f?.fileSizesRange?.upper === 'number' ? f.fileSizesRange.upper : null,
      files,
    });
  }
  return out;
}

function normalizeListing(raw: any): NormalizedFabListing {
  const uid = String(raw?.uid ?? '');
  const licenses: NormalizedFabLicense[] = Array.isArray(raw?.licenses)
    ? raw.licenses.map((l: any) => {
        const pt = l?.priceTier ?? {};
        const effective = typeof pt.discountedPrice === 'number' ? pt.discountedPrice : (typeof pt.price === 'number' ? pt.price : 0);
        const currency = String(pt.currencyCode ?? 'USD');
        return {
          uid: String(l?.uid ?? ''),
          name: String(l?.name ?? 'Standard'),
          slug: String(l?.slug ?? 'standard'),
          isCc: Boolean(l?.isCc),
          isCc0: Boolean(l?.isCc0),
          price: effective,
          currency,
          priceFormatted: formatUsdPrice(effective, currency),
        };
      })
    : [];

  const minPrice = licenses.length ? Math.min(...licenses.map((l) => l.price)) : (raw?.isFree ? 0 : 0);
  const isFree = Boolean(raw?.isFree) || (licenses.length > 0 && minPrice <= 0);
  const priceFormatted = isFree ? 'Gratuito' : formatUsdPrice(minPrice, licenses[0]?.currency || 'USD');

  const previewImages: string[] = [];
  let videoPreviewUrl: string | null = null;
  let modelPreviewUrl: string | null = null;
  let has3DPreview = false;

  if (Array.isArray(raw?.thumbnails)) {
    for (const t of raw.thumbnails) {
      const candidate = t?.mediaUrl ?? t?.url;
      if (isAllowedFabMediaUrl(candidate) && !previewImages.includes(candidate)) {
        previewImages.push(candidate);
      }
    }
  }
  if (Array.isArray(raw?.medias)) {
    for (const m of raw.medias) {
      const mType = String(m?.type ?? '').toLowerCase();
      if (mType === 'model') {
        has3DPreview = true;
        if (isAllowedFabMediaUrl(m?.mediaUrl)) modelPreviewUrl = m.mediaUrl;
      } else if (mType === 'video' && isAllowedFabMediaUrl(m?.mediaUrl)) {
        if (!videoPreviewUrl) videoPreviewUrl = m.mediaUrl;
      } else if (mType === 'image') {
        const imgs = Array.isArray(m?.images) ? m.images : [];
        const preferred =
          imgs.find((im: any) => im?.width >= 640 && im?.width <= 1280)
          ?? imgs[imgs.length - 1];
        const candidate = preferred?.url ?? m?.mediaUrl;
        if (isAllowedFabMediaUrl(candidate) && !previewImages.includes(candidate)) {
          previewImages.push(candidate);
        }
      }
    }
  }

  const formats = normalizeFormats(raw?.assetFormats ?? []);
  const prismImportableFormats = Array.from(
    new Set(formats.filter((f) => f.prismCompatible).map((f) => f.code)),
  );

  let polyCount: { min: number | null; max: number | null } | null = null;
  for (const af of raw?.assetFormats ?? []) {
    const pr = af?.technicalSpecs?.polygonsCountRange;
    if (pr && (typeof pr.lower === 'number' || typeof pr.upper === 'number')) {
      polyCount = {
        min: typeof pr.lower === 'number' ? pr.lower : null,
        max: typeof pr.upper === 'number' ? pr.upper : null,
      };
      break;
    }
  }

  const tags: string[] = Array.isArray(raw?.tags)
    ? raw.tags.map((t: any) => String(t?.name ?? '')).filter(Boolean).slice(0, 12)
    : [];

  return {
    uid,
    title: String(raw?.title ?? 'Asset Fab'),
    creator: String(raw?.user?.sellerName ?? 'Creator Fab'),
    creatorUrl: isAllowedFabMediaUrl(raw?.user?.profileUrl) ? raw.user.profileUrl : null,
    listingType: String(raw?.listingType ?? '3d-model'),
    prismCategory: inferPrismCategory(raw),
    categoryName: String(raw?.category?.name ?? '3D'),
    categorySlug: String(raw?.category?.slug ?? ''),
    thumbnailUrl: previewImages[0] ?? null,
    previewImages: previewImages.slice(0, 8),
    videoPreviewUrl,
    has3DPreview,
    modelPreviewUrl,
    fabUrl: `${FAB_ORIGIN}/listings/${encodeURIComponent(uid)}`,
    description: stripHtml(raw?.description),
    polyCount,
    tags,
    licenses,
    isFree,
    priceFormatted,
    formats,
    prismImportableFormats,
  };
}

function buildFabHeaders(accessToken?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': BROWSER_UA,
    Accept: 'application/json',
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  return headers;
}

async function fetchFabJson(url: string, init?: RequestInit): Promise<{ status: number; data: any }> {
  const res = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

export function createFabRouter(): Router {
  const router = express.Router();

  router.get('/status', async (_req: Request, res: Response) => {
    let fabReachable = true;
    const cachedPing = getCache<boolean>('fab:ping');
    if (cachedPing === null) {
      try {
        const probe = await fetch(`${FAB_ORIGIN}/i/listings/search?count=1`, {
          headers: buildFabHeaders(),
          signal: AbortSignal.timeout(6000),
        });
        fabReachable = probe.ok;
        setCache('fab:ping', fabReachable);
      } catch {
        fabReachable = false;
      }
    } else {
      fabReachable = cachedPing;
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      fabReachable,
    });
  });

  router.get('/search', async (req: Request, res: Response) => {
    const ip = req.ip || 'local';
    if (!checkRateLimit(`search:${ip}`, 90, 60_000)) {
      res.status(429).json({ ok: false, error: 'Limite de consultas atingido. Aguarde alguns segundos.' });
      return;
    }

    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
    const category = (typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : 'all') as PrismStoreCategory;
    const format = typeof req.query.format === 'string' ? req.query.format.trim().toLowerCase() : 'all';
    const license = typeof req.query.license === 'string' ? req.query.license.trim().toLowerCase() : 'all';
    const isFree = req.query.isFree === '1' || req.query.isFree === 'true';
    const has3dPreview = req.query.has3dPreview === '1' || req.query.has3dPreview === 'true';
    const sortRaw = typeof req.query.sort === 'string' ? req.query.sort.trim() : 'relevance';
    const cursor = typeof req.query.cursor === 'string' && CURSOR_RE.test(req.query.cursor) ? req.query.cursor : '';
    const countNum = Math.min(36, Math.max(1, Number.parseInt(String(req.query.count ?? '24'), 10) || 24));

    const params = new URLSearchParams();
    params.set('count', String(countNum));

    let effectiveQuery = q;
    switch (category) {
      case 'models':
        params.set('listing_types', '3d-model');
        break;
      case 'characters':
        params.set('listing_types', '3d-model');
        params.set('categories', 'characters-creatures');
        break;
      case 'animations':
        params.set('listing_types', 'animation');
        break;
      case 'textures':
        params.set('listing_types', 'material');
        if (!effectiveQuery) effectiveQuery = 'seamless pbr texture';
        break;
      case 'materials':
        params.set('listing_types', 'material');
        break;
      case 'environments':
        params.set('listing_types', 'hdri');
        break;
      case 'audio':
        params.set('listing_types', 'audio');
        break;
      case '2d':
        if (!effectiveQuery) effectiveQuery = '2d sprite ui';
        break;
      default:
        break;
    }

    if (effectiveQuery) params.set('q', effectiveQuery);
    if (format && format !== 'all' && FORMAT_CODE_RE.test(format)) {
      params.set('asset_formats', format);
    }
    if (isFree) params.set('is_free', '1');
    if (has3dPreview) params.set('has_3d_preview', '1');
    if (license === 'cc0') params.set('licenses', 'cc0');
    else if (license === 'cc-by') params.set('licenses', 'cc-by');
    else if (license === 'standard') params.set('licenses', 'standard');

    const sortAllow: Record<string, string> = {
      relevance: 'relevance',
      newest: '-createdAt',
      popular: '-likesCount',
      price_asc: 'price',
    };
    if (sortRaw && sortAllow[sortRaw] && sortAllow[sortRaw] !== 'relevance') {
      params.set('sort_by', sortAllow[sortRaw]);
    }
    if (cursor) params.set('cursor', cursor);

    const cacheKey = `search:${params.toString()}`;
    const cached = getCache<any>(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    try {
      const targetUrl = `${FAB_ORIGIN}/i/listings/search?${params.toString()}`;
      const fabRes = await fetchFabJson(targetUrl, { headers: buildFabHeaders() });
      if (fabRes.status < 200 || fabRes.status >= 300 || !fabRes.data) {
        res.status(502).json({
          ok: false,
          error: `Epic Games Fab respondeu com status ${fabRes.status}.`,
          results: [],
        });
        return;
      }

      const rawResults = Array.isArray(fabRes.data?.results) ? fabRes.data.results : [];
      const results = rawResults.map((item: any) => normalizeListing(item));
      const payload = {
        ok: true,
        source: 'fab',
        results,
        nextCursor: fabRes.data?.cursors?.next ?? null,
        prevCursor: fabRes.data?.cursors?.previous ?? null,
      };
      setCache(cacheKey, payload);
      res.json(payload);
    } catch {
      res.status(502).json({
        ok: false,
        error: 'Não foi possível consultar o catálogo da Epic Games Fab no momento.',
        results: [],
      });
    }
  });

  router.get('/listings/:uid', async (req: Request, res: Response) => {
    const uid = String(req.params.uid ?? '').trim();
    if (!UID_RE.test(uid)) {
      res.status(400).json({ ok: false, error: 'UID de listing Fab inválido.' });
      return;
    }

    const cacheKey = `listing:${uid}`;
    const cached = getCache<any>(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    try {
      const [detailRes, formatsRes] = await Promise.all([
        fetchFabJson(`${FAB_ORIGIN}/i/listings/${encodeURIComponent(uid)}`, {
          headers: buildFabHeaders(),
        }),
        fetchFabJson(`${FAB_ORIGIN}/i/listings/${encodeURIComponent(uid)}/asset-formats`, {
          headers: buildFabHeaders(),
        }),
      ]);

      if (detailRes.status === 404 || !detailRes.data) {
        res.status(404).json({ ok: false, error: 'Asset não encontrado na Epic Games Fab.' });
        return;
      }
      if (detailRes.status < 200 || detailRes.status >= 300) {
        res.status(502).json({ ok: false, error: `Fab retornou status ${detailRes.status}.` });
        return;
      }

      const raw = { ...detailRes.data };
      if (formatsRes.status >= 200 && formatsRes.status < 300 && Array.isArray(formatsRes.data)) {
        raw.assetFormats = formatsRes.data;
      }

      const normalized = normalizeListing(raw);
      const payload = { ok: true, listing: normalized };
      setCache(cacheKey, payload);
      res.json(payload);
    } catch {
      res.status(502).json({ ok: false, error: 'Falha ao carregar detalhes do asset na Fab.' });
    }
  });

  return router;
}
