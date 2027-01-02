import { Router, type Request, type Response } from 'express';

const DEFAULT_REPO = 'hydracpx21/Prism-Engine';
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'github-releases.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);
const SHA256_PATTERN = /\b([a-fA-F0-9]{64})\b/;
const CACHE_TTL_MS = 5 * 60 * 1000;

export interface ReleaseAssetInfo {
  name: string;
  size: number;
  downloadUrl: string;
  sha256: string | null;
}

export interface LatestReleaseInfo {
  version: string;
  tagName: string;
  name: string;
  notes: string;
  publishedAt: string;
  htmlUrl: string;
  apk: ReleaseAssetInfo | null;
  desktop: ReleaseAssetInfo | null;
}

interface CacheEntry {
  fetchedAt: number;
  repo: string;
  release: LatestReleaseInfo | null;
}

let cache: CacheEntry | null = null;

function resolveRepo(): string {
  const configured = (process.env.PRISM_GITHUB_REPO ?? process.env.ORVIA_GITHUB_REPO ?? '').trim();
  if (configured && REPO_PATTERN.test(configured)) return configured;
  return DEFAULT_REPO;
}

function isAllowedGithubUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^[vV]/, '').split('+')[0].trim();
}

export function compareVersions(aRaw: string, bRaw: string): number {
  const aClean = normalizeVersion(aRaw);
  const bClean = normalizeVersion(bRaw);
  const [aBase, aPre = ''] = aClean.split('-', 2);
  const [bBase, bPre = ''] = bClean.split('-', 2);

  const aParts = aBase.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const bParts = bBase.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const maxLen = Math.max(aParts.length, bParts.length, 3);

  for (let i = 0; i < maxLen; i += 1) {
    const av = aParts[i] ?? 0;
    const bv = bParts[i] ?? 0;
    if (av !== bv) return av > bv ? 1 : -1;
  }

  if (!aPre && bPre) return 1;
  if (aPre && !bPre) return -1;
  if (aPre && bPre) return aPre.localeCompare(bPre);
  return 0;
}

function buildGithubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'PRISM-ENGINE-Updater',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const token = (process.env.GITHUB_READ_TOKEN || process.env.GITHUB_WRITE_TOKEN || '').trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

interface GithubAsset {
  name?: string;
  size?: number;
  browser_download_url?: string;
  content_type?: string;
}

interface GithubReleaseResponse {
  tag_name?: string;
  name?: string;
  body?: string;
  published_at?: string;
  html_url?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GithubAsset[];
}

async function fetchSha256FromAsset(shaUrl: string): Promise<string | null> {
  if (!isAllowedGithubUrl(shaUrl)) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(shaUrl, {
        headers: { 'User-Agent': 'PRISM-ENGINE-Updater' },
        redirect: 'follow',
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const text = await res.text();
      if (text.length > 2048) return null;
      const match = SHA256_PATTERN.exec(text);
      return match ? match[1].toLowerCase() : null;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

async function describeAsset(assets: GithubAsset[], asset: GithubAsset | undefined): Promise<ReleaseAssetInfo | null> {
  if (!asset?.name || !asset.browser_download_url) return null;
  const assetName = asset.name.replace(/[^A-Za-z0-9._-]/g, '_');
  const expectedShaAsset = assets.find((candidate) => {
    const name = (candidate.name ?? '').toLowerCase();
    const target = asset.name!.toLowerCase();
    return (
      (name === `${target}.sha256` || name === `${target}.sha256sum`) &&
      typeof candidate.browser_download_url === 'string' &&
      isAllowedGithubUrl(candidate.browser_download_url)
    );
  });
  const sha256 = expectedShaAsset?.browser_download_url
    ? await fetchSha256FromAsset(expectedShaAsset.browser_download_url)
    : null;
  return {
    name: assetName,
    size: typeof asset.size === 'number' && asset.size >= 0 ? asset.size : 0,
    downloadUrl: asset.browser_download_url,
    sha256,
  };
}

async function fetchLatestOfficialRelease(repo: string, force: boolean): Promise<LatestReleaseInfo | null> {
  const now = Date.now();
  if (!force && cache && cache.repo === repo && now - cache.fetchedAt < CACHE_TTL_MS) {
    return cache.release;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  let res: globalThis.Response;
  try {
    res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      method: 'GET',
      headers: buildGithubHeaders(),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 404) {
    cache = { fetchedAt: now, repo, release: null };
    return null;
  }

  if (!res.ok) {
    throw new Error(`GitHub Releases retornou HTTP ${res.status}.`);
  }

  const data = (await res.json()) as GithubReleaseResponse;
  if (data.draft || data.prerelease || !data.tag_name) {
    cache = { fetchedAt: now, repo, release: null };
    return null;
  }

  const assets = Array.isArray(data.assets) ? data.assets : [];
  const allowed = (a: GithubAsset) => isAllowedGithubUrl(a.browser_download_url ?? '');
  const lowerName = (a: GithubAsset) => (a.name ?? '').toLowerCase();

  const apkAssets = assets.filter((a) => lowerName(a).endsWith('.apk') && allowed(a));
  const exeAssets = assets.filter((a) => lowerName(a).endsWith('.exe') && allowed(a));

  const brandMatches = (name: string) => name.includes('ps-engine') || name.includes('ps_engine') || name.includes('prism');

  const chosenApk =
    apkAssets.find((a) => brandMatches(lowerName(a)))
    ?? apkAssets.find((a) => lowerName(a).includes('orvia'))
    ?? apkAssets[0];

  const chosenExe =
    exeAssets.find((a) => brandMatches(lowerName(a)) && lowerName(a).includes('setup'))
    ?? exeAssets.find((a) => brandMatches(lowerName(a)))
    ?? exeAssets.find((a) => lowerName(a).includes('setup'))
    ?? exeAssets[0];

  if ((!chosenApk?.name || !chosenApk.browser_download_url) && (!chosenExe?.name || !chosenExe.browser_download_url)) {
    cache = { fetchedAt: now, repo, release: null };
    return null;
  }

  const [apk, desktop] = await Promise.all([
    describeAsset(assets, chosenApk),
    describeAsset(assets, chosenExe),
  ]);

  const htmlUrl = typeof data.html_url === 'string' && isAllowedGithubUrl(data.html_url)
    ? data.html_url
    : `https://github.com/${repo}/releases`;

  const info: LatestReleaseInfo = {
    version: normalizeVersion(data.tag_name),
    tagName: data.tag_name.trim(),
    name: (data.name ?? `PRISM ENGINE ${data.tag_name}`).trim().slice(0, 120),
    notes: typeof data.body === 'string' ? data.body.trim().slice(0, 2000) : '',
    publishedAt: typeof data.published_at === 'string' ? data.published_at : '',
    htmlUrl,
    apk,
    desktop,
  };

  cache = { fetchedAt: now, repo, release: info };
  return info;
}

export function createUpdaterRouter(): Router {
  const router = Router();

  router.get('/update', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const repo = resolveRepo();
    const rawCurrent = typeof req.query.current === 'string' ? req.query.current : '1.0.0';
    const currentVersion = normalizeVersion(rawCurrent.slice(0, 32)) || '1.0.0';
    const force = req.query.force === '1' || req.query.force === 'true';

    try {
      const release = await fetchLatestOfficialRelease(repo, force);
      if (!release) {
        res.json({
          ok: true,
          repo,
          currentVersion,
          hasRelease: false,
          updateAvailable: false,
          latest: null,
        });
        return;
      }

      const updateAvailable = compareVersions(release.version, currentVersion) > 0;
      res.json({
        ok: true,
        repo,
        currentVersion,
        hasRelease: true,
        updateAvailable,
        latest: release,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Não foi possível verificar atualizações.';
      res.status(502).json({
        ok: false,
        repo,
        currentVersion,
        hasRelease: false,
        updateAvailable: false,
        latest: null,
        error: message,
      });
    }
  });

  return router;
}
