import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { create } from 'zustand';
import { isStandaloneApp } from '../lib/appRuntime';
import { getDesktopApi } from '../desktop/desktopBridge';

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

export type UpdatePlatform = 'android' | 'desktop' | 'web';

/** Release assets are platform specific: APK for Android, installer for the PC build. */
export function selectPlatformAsset(release: LatestReleaseInfo, platform: UpdatePlatform): ReleaseAssetInfo | null {
  return platform === 'desktop' ? release.desktop : release.apk;
}

function resolvePlatform(): UpdatePlatform {
  if (getDesktopApi()) return 'desktop';
  if (isNativeAndroid()) return 'android';
  return 'web';
}

interface UpdateCheckApiResponse {
  ok: boolean;
  repo?: string;
  currentVersion: string;
  hasRelease: boolean;
  updateAvailable: boolean;
  latest: LatestReleaseInfo | null;
  error?: string;
}

export interface DownloadProgressPayload {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  phase: 'connecting' | 'downloading' | 'verifying';
}

interface OrviaUpdaterPlugin {
  getAppVersion(): Promise<{ versionName: string; versionCode: number; packageName: string }>;
  canInstallPackages(): Promise<{ allowed: boolean }>;
  openInstallPermissionSettings(): Promise<{ opened: boolean }>;
  downloadAndInstallApk(options: {
    url: string;
    fileName: string;
    sha256?: string;
  }): Promise<{ status: 'permission_required' | 'installer_opened'; fileName: string; sha256: string; size: number }>;
  installDownloadedApk(options: { fileName: string }): Promise<{ status: 'permission_required' | 'installer_opened' }>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (data: DownloadProgressPayload) => void,
  ): Promise<PluginListenerHandle>;
}

const OrviaUpdater = registerPlugin<OrviaUpdaterPlugin>('OrviaUpdater');

const FALLBACK_VERSION = '1.2.0-beta.1';
const DISMISSED_KEY = 'prism.updater.dismissedVersion';
const LEGACY_DISMISSED_KEY = 'orvia.updater.dismissedVersion';
const ALLOWED_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'github-releases.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

function isAllowedGithubUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && ALLOWED_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readDismissedVersion(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY) ?? localStorage.getItem(LEGACY_DISMISSED_KEY);
  } catch {
    return null;
  }
}

function writeDismissedVersion(version: string | null) {
  try {
    if (version) localStorage.setItem(DISMISSED_KEY, version);
    else {
      localStorage.removeItem(DISMISSED_KEY);
      localStorage.removeItem(LEGACY_DISMISSED_KEY);
    }
  } catch { /* ignore */ }
}

export type UpdaterStatus =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'no_release'
  | 'update_available'
  | 'downloading'
  | 'permission_required'
  | 'installer_opened'
  | 'error';

interface UpdaterState {
  currentVersion: string;
  platform: UpdatePlatform;
  isAndroidNative: boolean;
  repo: string;
  status: UpdaterStatus;
  release: LatestReleaseInfo | null;
  error: string | null;
  lastCheckedAt: number | null;
  modalOpen: boolean;
  progress: DownloadProgressPayload | null;
  downloadedFileName: string | null;
  checkForUpdates: (options?: { manual?: boolean }) => Promise<void>;
  openModal: () => void;
  dismissForLater: () => void;
  startUpdate: () => Promise<void>;
  openPermissionAndWait: () => Promise<void>;
  retryInstall: () => Promise<void>;
}

let progressListener: PluginListenerHandle | null = null;
let autoCheckStarted = false;

async function resolveCurrentVersion(): Promise<string> {
  const desktop = getDesktopApi();
  if (desktop) {
    try {
      return (await desktop.getVersion()) || FALLBACK_VERSION;
    } catch {
      return FALLBACK_VERSION;
    }
  }
  if (!isNativeAndroid()) return FALLBACK_VERSION;
  try {
    const info = await OrviaUpdater.getAppVersion();
    return info.versionName || FALLBACK_VERSION;
  } catch {
    return FALLBACK_VERSION;
  }
}

async function ensureProgressListener(set: (partial: Partial<UpdaterState>) => void) {
  if (!isNativeAndroid() || progressListener) return;
  try {
    progressListener = await OrviaUpdater.addListener('downloadProgress', (payload) => {
      set({
        status: 'downloading',
        progress: {
          percent: Math.max(0, Math.min(100, payload.percent ?? 0)),
          downloadedBytes: payload.downloadedBytes ?? 0,
          totalBytes: payload.totalBytes ?? -1,
          phase: payload.phase ?? 'downloading',
        },
      });
    });
  } catch { /* ignore listener failure on unsupported environments */ }
}


interface GithubReleaseAsset {
  name: string;
  size: number;
  browser_download_url: string;
}

interface GithubRelease {
  tag_name?: string;
  name?: string;
  body?: string;
  published_at?: string;
  html_url?: string;
  assets?: GithubReleaseAsset[];
}

function normalizeVersionString(raw: string): string {
  return raw.trim().replace(/^[vV]/, '').split('+')[0].trim();
}

export function compareVersionStrings(aRaw: string, bRaw: string): number {
  const [aBase, aPre = ''] = normalizeVersionString(aRaw).split('-', 2);
  const [bBase, bPre = ''] = normalizeVersionString(bRaw).split('-', 2);
  const aParts = aBase.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const bParts = bBase.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(aParts.length, bParts.length, 3);
  for (let i = 0; i < len; i += 1) {
    const av = aParts[i] ?? 0;
    const bv = bParts[i] ?? 0;
    if (av !== bv) return av > bv ? 1 : -1;
  }
  if (!aPre && bPre) return 1;
  if (aPre && !bPre) return -1;
  if (aPre && bPre) return aPre.localeCompare(bPre);
  return 0;
}

/**
 * The packaged app cannot reach the /api backend, so it reads the official
 * GitHub Releases feed directly. The release payload keeps the same shape the
 * server returns, which lets the rest of the updater stay unchanged.
 */
async function fetchReleaseFromGithub(currentVersion: string, repo: string): Promise<UpdateCheckApiResponse> {
  const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
    cache: 'no-store',
  });
  if (res.status === 404) {
    return { ok: true, repo, currentVersion, hasRelease: false, updateAvailable: false, latest: null };
  }
  if (!res.ok) {
    throw new Error(
      res.status === 403
        ? 'Limite de consultas ao GitHub atingido. Tente novamente em alguns minutos.'
        : `GitHub respondeu ${res.status} ao consultar as releases.`,
    );
  }

  const release = (await res.json()) as GithubRelease;
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const apkAsset = assets.find((a) => /\.apk$/i.test(a.name));
  const tagName = release.tag_name ?? '';
  if (!apkAsset || !tagName) {
    return { ok: true, repo, currentVersion, hasRelease: false, updateAvailable: false, latest: null };
  }

  let sha256: string | null = null;
  const shaAsset = assets.find((a) => a.name === `${apkAsset.name}.sha256`);
  if (shaAsset) {
    try {
      const shaRes = await fetch(shaAsset.browser_download_url, { cache: 'no-store' });
      if (shaRes.ok) {
        const text = await shaRes.text();
        const match = text.match(/\b[a-fA-F0-9]{64}\b/);
        if (match) sha256 = match[0].toLowerCase();
      }
    } catch {
      // Checksum is optional; the APK stays installable without it.
    }
  }

  const latest: LatestReleaseInfo = {
    version: normalizeVersionString(tagName),
    tagName,
    name: release.name || tagName,
    notes: release.body || '',
    publishedAt: release.published_at || new Date().toISOString(),
    htmlUrl: release.html_url || `https://github.com/${repo}/releases`,
    apk: {
      name: apkAsset.name,
      size: apkAsset.size,
      downloadUrl: apkAsset.browser_download_url,
      sha256,
    },
    desktop: null,
  };

  return {
    ok: true,
    repo,
    currentVersion,
    hasRelease: true,
    updateAvailable: compareVersionStrings(latest.version, currentVersion) > 0,
    latest,
  };
}

export const useUpdaterStore = create<UpdaterState>((set, get) => ({
  currentVersion: FALLBACK_VERSION,
  platform: resolvePlatform(),
  isAndroidNative: isNativeAndroid(),
  repo: 'hydracpx21/Oriva-Animation-2026-2027',
  status: 'idle',
  release: null,
  error: null,
  lastCheckedAt: null,
  modalOpen: false,
  progress: null,
  downloadedFileName: null,

  checkForUpdates: async (options) => {
    const manual = Boolean(options?.manual);
    if (get().status === 'downloading' || get().status === 'checking') return;

    set({ status: 'checking', error: null });
    const currentVersion = await resolveCurrentVersion();
    const platform = resolvePlatform();
    set({ currentVersion, platform, isAndroidNative: isNativeAndroid() });

    try {
      const data = isStandaloneApp()
        ? await fetchReleaseFromGithub(currentVersion, get().repo)
        : await (async () => {
            const qs = new URLSearchParams({
              current: currentVersion,
              ...(manual ? { force: '1' } : {}),
            });
            const res = await fetch(`/api/app/update?${qs.toString()}`, {
              method: 'GET',
              cache: 'no-store',
              headers: { 'X-Requested-With': 'Prism' },
            });
            const payload = (await res.json().catch(() => null)) as UpdateCheckApiResponse | null;
            if (!res.ok || !payload) {
              throw new Error(payload?.error || 'Não foi possível consultar as atualizações no GitHub Releases.');
            }
            return payload;
          })();

      const now = Date.now();
      if (!data.hasRelease || !data.latest) {
        set({
          repo: data.repo ?? get().repo,
          status: 'no_release',
          release: null,
          lastCheckedAt: now,
          error: null,
        });
        return;
      }

      const asset = selectPlatformAsset(data.latest, platform);
      if (data.updateAvailable && !asset) {
        set({
          repo: data.repo ?? get().repo,
          status: 'no_release',
          release: null,
          lastCheckedAt: now,
          error:
            platform === 'desktop'
              ? 'A release mais recente ainda não inclui o instalador para PC.'
              : 'A release mais recente ainda não inclui o APK do Android.',
        });
        return;
      }

      if (asset && !isAllowedGithubUrl(asset.downloadUrl)) {
        throw new Error('Link de download fora do domínio oficial do GitHub Releases.');
      }

      if (data.updateAvailable) {
        const dismissed = readDismissedVersion();
        const shouldOpenModal = manual || dismissed !== data.latest.version;
        set({
          repo: data.repo ?? get().repo,
          status: 'update_available',
          release: data.latest,
          lastCheckedAt: now,
          error: null,
          modalOpen: shouldOpenModal,
          progress: null,
          downloadedFileName: null,
        });
      } else {
        set({
          repo: data.repo ?? get().repo,
          status: 'up_to_date',
          release: data.latest,
          lastCheckedAt: now,
          error: null,
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Falha ao verificar atualizações.';
      set({
        status: 'error',
        error: message,
        lastCheckedAt: Date.now(),
      });
    }
  },

  openModal: () => {
    if (get().release) {
      set({ modalOpen: true });
    }
  },

  dismissForLater: () => {
    const state = get();
    if (state.status === 'downloading') return;
    if (state.release?.version) {
      writeDismissedVersion(state.release.version);
    }
    set({ modalOpen: false });
  },

  startUpdate: async () => {
    const { release, platform } = get();
    if (!release) return;
    const asset = selectPlatformAsset(release, platform);
    if (!asset) {
      set({ status: 'error', error: 'Esta release não tem arquivo para a sua plataforma.' });
      return;
    }
    if (!isAllowedGithubUrl(asset.downloadUrl)) {
      set({ status: 'error', error: 'Endereço de download não permitido.' });
      return;
    }

    const desktop = getDesktopApi();
    if (desktop) {
      set({
        status: 'downloading',
        error: null,
        progress: { percent: 0, downloadedBytes: 0, totalBytes: asset.size || -1, phase: 'connecting' },
      });
      const unsubscribe = desktop.onDownloadProgress((payload) => {
        set({
          status: 'downloading',
          progress: {
            percent: Math.max(0, Math.min(100, payload.percent ?? 0)),
            downloadedBytes: payload.downloadedBytes ?? 0,
            totalBytes: payload.totalBytes ?? -1,
            phase: payload.phase ?? 'downloading',
          },
        });
      });
      try {
        const result = await desktop.downloadAndInstall({
          url: asset.downloadUrl,
          fileName: asset.name,
          ...(asset.sha256 ? { sha256: asset.sha256 } : {}),
        });
        set({
          status: 'installer_opened',
          downloadedFileName: result.filePath,
          progress: null,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Falha ao baixar ou executar o instalador.';
        set({ status: 'error', error: message, progress: null });
      } finally {
        unsubscribe();
      }
      return;
    }

    if (!isNativeAndroid()) {
      // Browser fallback: trigger safe direct download from the official GitHub Release
      const anchor = document.createElement('a');
      anchor.href = asset.downloadUrl;
      anchor.rel = 'noopener noreferrer';
      anchor.download = asset.name;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      set({ status: 'installer_opened', error: null });
      return;
    }

    await ensureProgressListener(set);
    set({
      status: 'downloading',
      error: null,
      progress: {
        percent: 0,
        downloadedBytes: 0,
        totalBytes: asset.size || -1,
        phase: 'connecting',
      },
    });

    try {
      const result = await OrviaUpdater.downloadAndInstallApk({
        url: asset.downloadUrl,
        fileName: asset.name,
        ...(asset.sha256 ? { sha256: asset.sha256 } : {}),
      });
      if (result.status === 'permission_required') {
        set({
          status: 'permission_required',
          downloadedFileName: result.fileName,
          progress: null,
        });
      } else {
        set({
          status: 'installer_opened',
          downloadedFileName: result.fileName,
          progress: null,
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Falha ao baixar ou instalar o APK.';
      set({
        status: 'error',
        error: message,
        progress: null,
      });
    }
  },

  openPermissionAndWait: async () => {
    if (!isNativeAndroid()) return;
    try {
      await OrviaUpdater.openInstallPermissionSettings();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Não foi possível abrir as configurações do Android.';
      set({ status: 'error', error: message });
    }
  },

  retryInstall: async () => {
    const state = get();
    const fileName = state.downloadedFileName
      || (state.release ? selectPlatformAsset(state.release, state.platform)?.name : undefined);
    if (!isNativeAndroid() || !fileName) return;
    set({ error: null });
    try {
      const res = await OrviaUpdater.installDownloadedApk({ fileName });
      if (res.status === 'permission_required') {
        set({ status: 'permission_required' });
      } else {
        set({ status: 'installer_opened' });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Não foi possível iniciar a instalação do APK.';
      set({ status: 'error', error: message });
    }
  },
}));

export function initAutoUpdateCheck() {
  if (autoCheckStarted || typeof window === 'undefined') return;
  autoCheckStarted = true;
  // Delay slightly so boot/editor renders immediately with zero startup lag
  window.setTimeout(() => {
    void useUpdaterStore.getState().checkForUpdates({ manual: false });
  }, 2400);
}
