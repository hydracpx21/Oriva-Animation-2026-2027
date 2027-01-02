import express, { type Request, type Response, type Router } from 'express';
import { Readable } from 'node:stream';

const FAB_ORIGIN = 'https://www.fab.com';
const CACHE_TTL_MS = 120 * 1000;

const BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const UID_RE = /^[a-zA-Z0-9_-]{6,80}$/;
const FORMAT_CODE_RE = /^[a-z0-9-]{2,32}$/;
const CURSOR_RE = /^[A-Za-z0-9_=+/%-]{1,220}$/;

export type PrismStoreCategory =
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

export interface NormalizedFabLicense {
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
  engineVersions: string[];
  fileSizeMin: number | null;
  fileSizeMax: number | null;
  files: NormalizedFabFormatFile[];
}

export interface NormalizedFabListing {
  uid: string;
  title: string;
  creator: string;
  creatorAvatarUrl: string | null;
  listingType: string;
  prismCategory: PrismStoreCategory;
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
  licenses: NormalizedFabLicense[];
  isFree: boolean;
  isDiscounted: boolean;
  discountPercent: number;
  discountEndDate: string | null;
  effectivePrice: number;
  originalPrice: number;
  currency: string;
  priceFormatted: string;
  originalPriceFormatted: string | null;
  formats: NormalizedFabFormat[];
  prismImportableFormats: string[];
}

const responseCache = new Map<string, { expiresAt: number; data: unknown }>();

const PRISM_IMPORTABLE_CODES = new Set([
  'glb',
  'gltf',
  'fbx',
  'obj',
  'stl',
  'dae',
  'ply',
  '3mf',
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

function getCache<T>(key: string): T | null {
  const hit = responseCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    responseCache.delete(key);
    return null;
  }
  return hit.data as T;
}

function setCache(key: string, data: unknown, ttlMs = CACHE_TTL_MS): void {
  if (responseCache.size > 300) {
    const oldest = responseCache.keys().next().value;
    if (oldest) responseCache.delete(oldest);
  }
  responseCache.set(key, { expiresAt: Date.now() + ttlMs, data });
}

function isPrivateOrIpHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
  if (h.includes(':')) return true;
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
      || host.endsWith('.epicgamescdn.com')
    );
  } catch {
    return false;
  }
}

function isAllowedFabDownloadUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !raw) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) {
      return false;
    }
    const host = u.hostname.toLowerCase();
    if (isPrivateOrIpHost(host)) return false;
    return (
      host.endsWith('.epicgamescdn.com')
      || host.endsWith('.distro.on.epicgames.com')
      || host.endsWith('.on.epicgames.com')
      || host === 'media.fab.com'
      || host.endsWith('.fab.com')
    );
  } catch {
    return false;
  }
}

function stripHtml(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/li>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function formatPrice(price: number, currency = 'USD'): string {
  if (!Number.isFinite(price) || price <= 0) return 'Gratuito';
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(price);
  } catch {
    return `$${price.toFixed(2)}`;
  }
}

/** Parses Fab's priceTier string format like "45da..._USD_9999_1701881420881" */
function parsePriceTierString(raw: unknown): { price: number; currency: string } | null {
  if (typeof raw !== 'string') return null;
  const match = raw.match(/_([A-Z]{3})_(\d+)_/);
  if (!match) return null;
  const currency = match[1];
  const cents = Number.parseInt(match[2], 10);
  if (!Number.isFinite(cents)) return null;
  return { price: cents / 100, currency };
}

function pickBestImage(
  images: unknown,
  minWidth: number,
  maxWidth: number,
  fallbackUrl: unknown,
): string | null {
  if (Array.isArray(images) && images.length > 0) {
    const valid = images
      .filter((im: any) => typeof im?.url === 'string' && isAllowedFabMediaUrl(im.url) && typeof im?.width === 'number')
      .sort((a: any, b: any) => a.width - b.width);
    const inRange = valid.find((im: any) => im.width >= minWidth && im.width <= maxWidth);
    if (inRange) return inRange.url;
    const larger = valid.find((im: any) => im.width >= minWidth);
    if (larger) return larger.url;
    if (valid.length > 0) return valid[valid.length - 1].url;
  }
  return isAllowedFabMediaUrl(fallbackUrl) ? fallbackUrl : null;
}

function inferPrismCategory(raw: any): PrismStoreCategory {
  const lt = String(raw?.listingType ?? '').toLowerCase();
  const catSlug = String(raw?.category?.slug ?? '').toLowerCase();
  const catPath = String(raw?.category?.path ?? '').toLowerCase();
  const title = String(raw?.title ?? '').toLowerCase();
  const tags = Array.isArray(raw?.tags)
    ? raw.tags.map((t: any) => String(t?.slug ?? t?.name ?? '')).join(' ').toLowerCase()
    : '';

  if (lt === 'audio' || catSlug.includes('sound') || catSlug.includes('audio') || catSlug.includes('music')) return 'audio';
  if (lt === 'vfx') return 'vfx';
  if (lt === 'animation' || catSlug.includes('animation')) return 'animations';
  if (lt === 'hdri' || catSlug === 'skies') return 'hdri';
  if (lt === 'material') {
    if (/(texture|pbr|seamless|albedo|normal|roughness|brick|wood|stone|grass|rock|fabric|caustics)/.test(`${title} ${tags}`)) {
      return 'textures';
    }
    return 'materials';
  }
  if (catSlug.startsWith('vehicles-transportation') || catPath.startsWith('vehicles-transportation')) return 'vehicles';
  if (catSlug.startsWith('characters-creatures') || catPath.startsWith('characters-creatures')) return 'characters';
  if (catSlug.startsWith('environments') || catPath.startsWith('environments')) return 'environments';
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
      ? f.files
          .filter((file: any) => file && typeof file.uid === 'string' && file.uid.length > 0)
          .map((file: any) => ({
            uid: String(file.uid),
            name: String(file.name ?? `${code}.zip`),
            fileSize: typeof file.fileSize === 'number' ? file.fileSize : null,
          }))
      : [];
    const fileHasImportableExt = files.some((fl) => {
      const ext = fl.name.split('.').pop()?.toLowerCase() ?? '';
      return PRISM_IMPORTABLE_EXTS.has(ext);
    });
    const prismCompatible =
      PRISM_IMPORTABLE_CODES.has(code)
      || extensions.some((ext: string) => PRISM_IMPORTABLE_EXTS.has(ext))
      || (code === 'additional-files' && fileHasImportableExt);

    const engineVersions = Array.isArray(f?.technicalSpecs?.unrealEngineEngineVersions)
      ? f.technicalSpecs.unrealEngineEngineVersions.slice(-6).map((v: unknown) => String(v).replace('_', ' '))
      : [];

    out.push({
      code,
      name: String(ft.name ?? code.toUpperCase()),
      groupName: String(ft.groupName ?? 'Formats'),
      extensions,
      prismCompatible,
      engineVersions,
      fileSizeMin: typeof f?.fileSizesRange?.lower === 'number' ? f.fileSizesRange.lower : null,
      fileSizeMax: typeof f?.fileSizesRange?.upper === 'number' ? f.fileSizesRange.upper : null,
      files,
    });
  }
  return out;
}

function normalizeListing(raw: any): NormalizedFabListing {
  const uid = String(raw?.uid ?? '');
  const sp = raw?.startingPrice && typeof raw.startingPrice === 'object' ? raw.startingPrice : null;

  const licenses: NormalizedFabLicense[] = Array.isArray(raw?.licenses)
    ? raw.licenses.map((l: any) => {
        const ptRaw = l?.priceTier;
        let originalPrice = 0;
        let effectivePrice = 0;
        let currency = 'USD';
        let discountPercent = 0;
        let discountEndDate: string | null = null;

        if (ptRaw && typeof ptRaw === 'object') {
          currency = String(ptRaw.currencyCode ?? 'USD');
          originalPrice = typeof ptRaw.price === 'number' ? ptRaw.price : 0;
          effectivePrice = typeof ptRaw.discountedPrice === 'number' ? ptRaw.discountedPrice : originalPrice;
          discountPercent =
            typeof ptRaw.effectiveDiscountPercentage === 'number'
              ? ptRaw.effectiveDiscountPercentage
              : (originalPrice > 0 && effectivePrice < originalPrice
                  ? Math.round((1 - effectivePrice / originalPrice) * 100)
                  : 0);
          discountEndDate = typeof ptRaw.discountEndDate === 'string' ? ptRaw.discountEndDate : null;
        } else if (typeof ptRaw === 'string') {
          const parsed = parsePriceTierString(ptRaw);
          if (parsed) {
            originalPrice = parsed.price;
            effectivePrice = parsed.price;
            currency = parsed.currency;
          }
          // Apply startingPrice discount if this license matches startingPrice's tier
          if (sp && sp.priceTierId === ptRaw) {
            if (typeof sp.price === 'number') originalPrice = sp.price;
            if (typeof sp.discountedPrice === 'number') effectivePrice = sp.discountedPrice;
            if (typeof sp.effectiveDiscountPercentage === 'number') discountPercent = sp.effectiveDiscountPercentage;
            if (typeof sp.discountEndDate === 'string') discountEndDate = sp.discountEndDate;
          }
        }

        const isCc = Boolean(l?.isCc);
        const isCc0 = Boolean(l?.isCc0);
        const hasDiscount = originalPrice > 0 && effectivePrice < originalPrice;
        return {
          uid: String(l?.uid ?? ''),
          name: String(l?.name ?? (isCc0 ? 'CC0' : isCc ? 'CC BY 4.0' : 'Standard')),
          slug: String(l?.slug ?? (isCc ? 'cc-by' : 'standard')).toLowerCase(),
          isCc,
          isCc0,
          originalPrice,
          price: effectivePrice,
          discountPercent,
          discountEndDate,
          currency,
          priceFormatted: formatPrice(effectivePrice, currency),
          originalPriceFormatted: hasDiscount ? formatPrice(originalPrice, currency) : null,
        };
      })
    : [];

  const spCurrency = String(sp?.currencyCode ?? licenses[0]?.currency ?? 'USD');
  const spOriginal = typeof sp?.price === 'number' ? sp.price : null;
  const spDiscounted = typeof sp?.discountedPrice === 'number' ? sp.discountedPrice : null;

  const minLicenseOriginal = licenses.length ? Math.min(...licenses.map((l) => l.originalPrice)) : 0;
  const minLicenseEffective = licenses.length ? Math.min(...licenses.map((l) => l.price)) : 0;

  const originalPrice = spOriginal !== null ? spOriginal : minLicenseOriginal;
  const effectivePrice =
    spDiscounted !== null
      ? spDiscounted
      : (licenses.length ? minLicenseEffective : (spOriginal ?? 0));

  const discountPercent =
    typeof sp?.effectiveDiscountPercentage === 'number'
      ? Math.round(sp.effectiveDiscountPercentage)
      : (originalPrice > 0 && effectivePrice < originalPrice
          ? Math.round((1 - effectivePrice / originalPrice) * 100)
          : Math.max(0, ...licenses.map((l) => l.discountPercent)));

  const discountEndDate =
    typeof sp?.discountEndDate === 'string'
      ? sp.discountEndDate
      : (licenses.find((l) => l.discountEndDate)?.discountEndDate ?? null);

  const isDiscounted = originalPrice > 0 && effectivePrice < originalPrice;
  const isFree = Boolean(raw?.isFree) || effectivePrice <= 0;
  const priceFormatted = isFree ? 'Gratuito' : formatPrice(effectivePrice, spCurrency);
  const originalPriceFormatted = isDiscounted ? formatPrice(originalPrice, spCurrency) : null;

  const previewImages: string[] = [];
  let thumbnailUrl: string | null = null;
  let thumbnailSmallUrl: string | null = null;
  let videoPreviewUrl: string | null = null;
  let modelViewerUrl: string | null = null;
  let has3DPreview = false;

  if (Array.isArray(raw?.thumbnails)) {
    for (const t of raw.thumbnails) {
      const large = pickBestImage(t?.images, 960, 1920, t?.mediaUrl ?? t?.url);
      const small = pickBestImage(t?.images, 480, 960, t?.mediaUrl ?? t?.url);
      if (large && !thumbnailUrl) thumbnailUrl = large;
      if (small && !thumbnailSmallUrl) thumbnailSmallUrl = small;
      if (large && !previewImages.includes(large)) previewImages.push(large);
    }
  }
  if (Array.isArray(raw?.medias)) {
    for (const m of raw.medias) {
      const mType = String(m?.type ?? '').toLowerCase();
      if (mType === 'model') {
        has3DPreview = true;
        if (isAllowedFabMediaUrl(m?.mediaUrl)) modelViewerUrl = m.mediaUrl;
      } else if (mType === 'video' && isAllowedFabMediaUrl(m?.mediaUrl)) {
        if (!videoPreviewUrl) videoPreviewUrl = m.mediaUrl;
      } else if (mType === 'image') {
        const candidate = pickBestImage(m?.images, 960, 1920, m?.mediaUrl);
        if (candidate && !previewImages.includes(candidate)) {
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

  const avgRatingRaw =
    typeof raw?.ratings?.averageRating === 'number'
      ? raw.ratings.averageRating
      : (typeof raw?.averageRating === 'number' ? raw.averageRating : null);
  const reviewCountRaw =
    typeof raw?.ratings?.total === 'number'
      ? raw.ratings.total
      : (typeof raw?.reviewCount === 'number' ? raw.reviewCount : 0);

  const tags: string[] = Array.isArray(raw?.tags)
    ? raw.tags.map((t: any) => String(t?.name ?? '')).filter(Boolean).slice(0, 16)
    : [];

  return {
    uid,
    title: String(raw?.title ?? 'Asset Fab'),
    creator: String(raw?.user?.sellerName ?? 'Creator Fab'),
    creatorAvatarUrl: isAllowedFabMediaUrl(raw?.user?.profileImageUrl) ? raw.user.profileImageUrl : null,
    listingType: String(raw?.listingType ?? '3d-model'),
    prismCategory: inferPrismCategory(raw),
    categoryName: String(raw?.category?.name ?? '3D'),
    categorySlug: String(raw?.category?.slug ?? ''),
    thumbnailUrl: thumbnailUrl ?? previewImages[0] ?? null,
    thumbnailSmallUrl: thumbnailSmallUrl ?? thumbnailUrl ?? previewImages[0] ?? null,
    previewImages: previewImages.slice(0, 14),
    videoPreviewUrl,
    has3DPreview,
    modelViewerUrl,
    fabUrl: `${FAB_ORIGIN}/listings/${encodeURIComponent(uid)}`,
    description: stripHtml(raw?.description),
    polyCount,
    rating: avgRatingRaw !== null && reviewCountRaw > 0 ? Math.round(avgRatingRaw * 10) / 10 : null,
    reviewCount: reviewCountRaw,
    publishedAt: typeof raw?.publishedAt === 'string' ? raw.publishedAt : null,
    isAiGenerated: Boolean(raw?.isAiGenerated),
    tags,
    licenses,
    isFree,
    isDiscounted,
    discountPercent,
    discountEndDate,
    effectivePrice,
    originalPrice,
    currency: spCurrency,
    priceFormatted,
    originalPriceFormatted,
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

function sanitizeDownloadFilename(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_{2,}/g, '_').slice(0, 200);
  return cleaned || 'fab_asset.zip';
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
        setCache('fab:ping', fabReachable, 60_000);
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

  /** Curated real featured listings from live Fab API for the Hero showcase banner */
  router.get('/featured', async (_req: Request, res: Response) => {
    const cacheKey = 'fab:featured:v3';
    const cached = getCache<any>(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    try {
      const [envRes, vehRes, topRes, freeRes] = await Promise.all([
        fetchFabJson(`${FAB_ORIGIN}/i/listings/search?listing_types=3d-model&categories=environments&sort_by=-rating&count=8`, {
          headers: buildFabHeaders(),
        }),
        fetchFabJson(`${FAB_ORIGIN}/i/listings/search?listing_types=3d-model&categories=vehicles-transportation&sort_by=-rating&count=8`, {
          headers: buildFabHeaders(),
        }),
        fetchFabJson(`${FAB_ORIGIN}/i/listings/search?listing_types=3d-model&categories=characters-creatures&sort_by=-rating&count=8`, {
          headers: buildFabHeaders(),
        }),
        fetchFabJson(`${FAB_ORIGIN}/i/listings/search?licenses=cc-by&asset_formats=glb&sort_by=-rating&count=8`, {
          headers: buildFabHeaders(),
        }),
      ]);

      const picks: NormalizedFabListing[] = [];
      const seen = new Set<string>();
      const pickBest = (rawList: unknown, max: number) => {
        if (!Array.isArray(rawList)) return;
        const normalized = rawList
          .filter((r) => !r?.isMature)
          .map((r) => normalizeListing(r))
          .filter((n) => Boolean(n.uid && n.thumbnailUrl && !seen.has(n.uid)));
        // Prefer reviewed, high-rated assets so hero slides reflect flagship Fab items
        normalized.sort((a, b) => {
          const revDiff = Math.min(b.reviewCount, 50) - Math.min(a.reviewCount, 50);
          if (revDiff !== 0) return revDiff;
          return (b.rating ?? 0) - (a.rating ?? 0);
        });
        for (const n of normalized.slice(0, max)) {
          seen.add(n.uid);
          picks.push(n);
        }
      };

      pickBest(envRes.data?.results, 2);
      pickBest(vehRes.data?.results, 2);
      pickBest(topRes.data?.results, 1);
      pickBest(freeRes.data?.results, 1);

      const payload = { ok: true, results: picks.slice(0, 6) };
      setCache(cacheKey, payload, 5 * 60_000);
      res.json(payload);
    } catch {
      res.status(502).json({ ok: false, results: [], error: 'Falha ao carregar destaques da Fab.' });
    }
  });

  router.get('/search', async (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const category = (typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : 'all') as PrismStoreCategory;
    const format = typeof req.query.format === 'string' ? req.query.format.trim().toLowerCase() : 'all';
    const license = typeof req.query.license === 'string' ? req.query.license.trim().toLowerCase() : 'all';
    const priceFilter = typeof req.query.priceFilter === 'string'
      ? req.query.priceFilter.trim().toLowerCase()
      : (req.query.isFree === '1' || req.query.isFree === 'true' ? 'free' : 'all');
    const has3dPreview = req.query.has3dPreview === '1' || req.query.has3dPreview === 'true';
    const sortRaw = typeof req.query.sort === 'string' ? req.query.sort.trim() : 'relevance';
    const cursor = typeof req.query.cursor === 'string' && CURSOR_RE.test(req.query.cursor) ? req.query.cursor : '';
    const parsedCount = Number.parseInt(String(req.query.count ?? '24'), 10);
    const countNum = Number.isFinite(parsedCount) && parsedCount > 0 ? parsedCount : 24;

    const params = new URLSearchParams();
    params.set('count', String(priceFilter === 'free' || priceFilter === 'paid' ? Math.max(36, countNum) : countNum));

    let effectiveQuery = q;
    switch (category) {
      case 'models':
        params.set('listing_types', '3d-model');
        break;
      case 'characters':
        params.set('listing_types', '3d-model');
        params.set('categories', 'characters-creatures');
        break;
      case 'environments':
        params.set('listing_types', '3d-model');
        params.set('categories', 'environments');
        break;
      case 'vehicles':
        params.set('listing_types', '3d-model');
        params.set('categories', 'vehicles-transportation');
        break;
      case 'animations':
        params.set('listing_types', 'animation');
        break;
      case 'materials':
        params.set('listing_types', 'material');
        break;
      case 'textures':
        params.set('listing_types', 'material');
        if (!effectiveQuery) effectiveQuery = 'texture';
        break;
      case 'hdri':
        params.set('listing_types', 'hdri');
        break;
      case 'vfx':
        params.set('listing_types', 'vfx');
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
    if (has3dPreview) params.set('has_3d_preview', '1');

    // Only send validated license choices accepted by Fab's API
    if (license === 'cc-by') params.set('licenses', 'cc-by');
    else if (license === 'standard') params.set('licenses', 'standard');

    // Price filtering using Fab-supported params
    if (priceFilter === 'discounted') {
      params.set('is_discounted', '1');
    }

    const sortAllow: Record<string, string> = {
      relevance: '',
      newest: '-createdAt',
      popular: '-likesCount',
      rating: '-rating',
      price_asc: 'price',
      price_desc: '-price',
    };
    const effectiveSort =
      priceFilter === 'free' && (sortRaw === 'relevance' || sortRaw === 'price_asc')
        ? 'price'
        : (sortAllow[sortRaw] ?? '');
    if (effectiveSort) {
      params.set('sort_by', effectiveSort);
    }
    if (cursor) params.set('cursor', cursor);

    const cacheKey = `search:v2:${params.toString()}:${priceFilter}`;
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
      let results = rawResults
        .filter((item: any) => item && !item.isMature)
        .map((item: any) => normalizeListing(item));

      // Apply exact client-visible price filtering since Fab's search ignores is_free=1
      if (priceFilter === 'free') {
        results = results.filter((r: NormalizedFabListing) => r.isFree || r.effectivePrice <= 0);
      } else if (priceFilter === 'paid') {
        results = results.filter((r: NormalizedFabListing) => !r.isFree && r.effectivePrice > 0);
      }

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
        error: 'Não foi possível consultar o catálogo oficial da Epic Games Fab no momento.',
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

    const cacheKey = `listing:v2:${uid}`;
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
      setCache(cacheKey, payload, 5 * 60_000);
      res.json(payload);
    } catch {
      res.status(502).json({ ok: false, error: 'Falha ao carregar detalhes do asset na Fab.' });
    }
  });

  /** Checks whether Fab authorizes direct download for a specific listing format + file */
  router.get('/listings/:uid/access', async (req: Request, res: Response) => {
    const uid = String(req.params.uid ?? '').trim();
    const format = String(req.query.format ?? '').trim().toLowerCase();
    const fileUid = String(req.query.fileUid ?? '').trim();
    if (!UID_RE.test(uid) || !FORMAT_CODE_RE.test(format) || !UID_RE.test(fileUid)) {
      res.status(400).json({ ok: false, authorized: false, error: 'Parâmetros inválidos.' });
      return;
    }

    const cacheKey = `access:${uid}:${format}:${fileUid}`;
    const cached = getCache<any>(cacheKey);
    if (cached) {
      res.setHeader('Cache-Control', 'no-store');
      res.json(cached);
      return;
    }

    try {
      const infoUrl = `${FAB_ORIGIN}/i/listings/${encodeURIComponent(uid)}/asset-formats/${encodeURIComponent(format)}/files/${encodeURIComponent(fileUid)}/download-info`;
      const infoRes = await fetchFabJson(infoUrl, {
        headers: buildFabHeaders(),
      });
      const rawUrl = infoRes.data?.downloadInfo?.[0]?.downloadUrl;
      const authorized = infoRes.status >= 200 && infoRes.status < 300 && isAllowedFabDownloadUrl(rawUrl);
      const isDenied = infoRes.status === 401 || infoRes.status === 403;

      const payload = {
        ok: true,
        authorized,
        status: infoRes.status,
        reason: authorized
          ? 'Download direto liberado pela Fab.'
          : isDenied
            ? 'Este asset é pago ou restrito na Fab. Importe um arquivo local (.glb, .fbx, .obj ou .zip) se já o possuir.'
            : 'Este formato não permite download direto pela API da Fab.',
      };
      setCache(cacheKey, payload, 60_000);
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch {
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        authorized: false,
        reason: 'Não foi possível verificar disponibilidade de download na Fab agora.',
      });
    }
  });

  /** Safe streaming proxy for Fab-authorized downloadable assets (respecting licenses) */
  router.get('/listings/:uid/download', async (req: Request, res: Response) => {
    const uid = String(req.params.uid ?? '').trim();
    const format = String(req.query.format ?? '').trim().toLowerCase();
    const fileUid = String(req.query.fileUid ?? '').trim();
    const rawName = String(req.query.name ?? `${format}_asset.zip`);
    if (!UID_RE.test(uid) || !FORMAT_CODE_RE.test(format) || !UID_RE.test(fileUid)) {
      res.status(400).json({ ok: false, error: 'Parâmetros de download inválidos.' });
      return;
    }

    try {
      const infoUrl = `${FAB_ORIGIN}/i/listings/${encodeURIComponent(uid)}/asset-formats/${encodeURIComponent(format)}/files/${encodeURIComponent(fileUid)}/download-info`;
      const infoRes = await fetchFabJson(infoUrl, {
        headers: buildFabHeaders(),
      });
      const signedUrl = infoRes.data?.downloadInfo?.[0]?.downloadUrl;

      if (infoRes.status === 401 || infoRes.status === 403) {
        res.status(403).json({
          ok: false,
          error: 'Este asset é pago ou restrito na Fab e não permite download direto.',
        });
        return;
      }
      if (infoRes.status < 200 || infoRes.status >= 300 || !isAllowedFabDownloadUrl(signedUrl)) {
        res.status(403).json({
          ok: false,
          error: 'Download direto não autorizado pela Fab para este formato.',
        });
        return;
      }

      const abortController = new AbortController();
      const onClientClose = () => {
        if (!res.writableEnded) abortController.abort();
      };
      res.on('close', onClientClose);

      const streamBodyToRes = (body: NonNullable<globalThis.Response['body']>) => {
        const nodeStream = Readable.fromWeb(body as any);
        const cleanup = () => {
          res.off('close', onClientClose);
          res.off('error', onResError);
          if (!res.writableEnded) {
            nodeStream.destroy();
            abortController.abort();
          }
        };
        const onResError = () => cleanup();
        nodeStream.on('error', (streamErr: any) => {
          if (streamErr?.name === 'AbortError' || streamErr?.code === 'ERR_STREAM_PREMATURE_CLOSE') {
            return;
          }
          if (!res.headersSent) {
            res.status(502).json({ ok: false, error: 'Falha ao transferir arquivo autorizado da Fab.' });
          } else if (!res.writableEnded) {
            res.destroy(streamErr);
          }
        });
        res.on('error', onResError);
        res.once('close', () => {
          nodeStream.destroy();
        });
        res.once('finish', () => {
          res.off('close', onClientClose);
          res.off('error', onResError);
        });
        nodeStream.pipe(res);
      };

      const fileRes = await fetch(signedUrl, {
        headers: { 'User-Agent': BROWSER_UA },
        redirect: 'manual',
        signal: abortController.signal,
      });

      if (fileRes.status >= 300 && fileRes.status < 400) {
        const loc = fileRes.headers.get('location');
        fileRes.body?.cancel().catch(() => {});
        if (!loc || !isAllowedFabDownloadUrl(loc)) {
          res.off('close', onClientClose);
          res.status(502).json({ ok: false, error: 'Redirecionamento de download não permitido.' });
          return;
        }
        const redirectedRes = await fetch(loc, {
          headers: { 'User-Agent': BROWSER_UA },
          redirect: 'error',
          signal: abortController.signal,
        });
        if (!redirectedRes.ok || !redirectedRes.body) {
          res.off('close', onClientClose);
          res.status(502).json({ ok: false, error: `Falha ao baixar arquivo da CDN (${redirectedRes.status}).` });
          return;
        }
        const rLen = Number(redirectedRes.headers.get('content-length') || 0);
        const safeName = sanitizeDownloadFilename(rawName);
        res.setHeader('Content-Type', redirectedRes.headers.get('content-type') || 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
        if (rLen > 0) res.setHeader('Content-Length', String(rLen));
        res.setHeader('Cache-Control', 'no-store');
        streamBodyToRes(redirectedRes.body);
        return;
      }

      if (!fileRes.ok || !fileRes.body) {
        res.off('close', onClientClose);
        res.status(502).json({ ok: false, error: `CDN da Fab retornou status ${fileRes.status}.` });
        return;
      }

      const contentLen = Number(fileRes.headers.get('content-length') || 0);
      const safeName = sanitizeDownloadFilename(rawName);
      res.setHeader('Content-Type', fileRes.headers.get('content-type') || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      if (contentLen > 0) res.setHeader('Content-Length', String(contentLen));
      res.setHeader('Cache-Control', 'no-store');
      streamBodyToRes(fileRes.body);
    } catch (err: any) {
      if (err?.name === 'AbortError' || err?.code === 'ERR_STREAM_PREMATURE_CLOSE') return;
      if (!res.headersSent) {
        res.status(502).json({ ok: false, error: 'Falha ao transferir arquivo autorizado da Fab.' });
      }
    }
  });

  return router;
}
