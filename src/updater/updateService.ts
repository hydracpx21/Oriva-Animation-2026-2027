import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { create } from 'zustand';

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
  apk: ReleaseAssetInfo;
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

const FALLBACK_VERSION = '1.0.0';
const DISMISSED_KEY = 'orvia.updater.dismissedVersion';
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
    return localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

function writeDismissedVersion(version: string | null) {
  try {
    if (version) localStorage.setItem(DISMISSED_KEY, version);
    else localStorage.removeItem(DISMISSED_KEY);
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

export const useUpdaterStore = create<UpdaterState>((set, get) => ({
  currentVersion: FALLBACK_VERSION,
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
    set({ currentVersion, isAndroidNative: isNativeAndroid() });

    try {
      const qs = new URLSearchParams({
        current: currentVersion,
        ...(manual ? { force: '1' } : {}),
      });
      const res = await fetch(`/api/app/update?${qs.toString()}`, {
        method: 'GET',
        cache: 'no-store',
        headers: { 'X-Requested-With': 'Orvia' },
      });
      const data = (await res.json().catch(() => null)) as UpdateCheckApiResponse | null;
      if (!res.ok || !data) {
        throw new Error(data?.error || 'Não foi possível consultar as atualizações no GitHub Releases.');
      }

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

      if (!isAllowedGithubUrl(data.latest.apk.downloadUrl)) {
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
    const { release } = get();
    if (!release) return;
    if (!isAllowedGithubUrl(release.apk.downloadUrl)) {
      set({ status: 'error', error: 'Endereço de download não permitido.' });
      return;
    }

    if (!isNativeAndroid()) {
      // Browser/desktop fallback: trigger safe direct download from official GitHub Release
      const anchor = document.createElement('a');
      anchor.href = release.apk.downloadUrl;
      anchor.rel = 'noopener noreferrer';
      anchor.download = release.apk.name;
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
        totalBytes: release.apk.size || -1,
        phase: 'connecting',
      },
    });

    try {
      const result = await OrviaUpdater.downloadAndInstallApk({
        url: release.apk.downloadUrl,
        fileName: release.apk.name,
        ...(release.apk.sha256 ? { sha256: release.apk.sha256 } : {}),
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
    const fileName = get().downloadedFileName || get().release?.apk.name;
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
