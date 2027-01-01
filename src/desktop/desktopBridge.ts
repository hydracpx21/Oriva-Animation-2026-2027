import type { DownloadProgressPayload } from '../updater/updateService';

export interface DesktopDownloadResult {
  status: 'installer_opened';
  filePath: string;
  sha256: string;
  size: number;
}

/**
 * API exposed by the Electron shell (`electron/preload.cjs`). It is absent in
 * the browser and in the Android build, so every call site must feature-check.
 */
export interface PrismDesktopApi {
  isDesktop: true;
  platform: string;
  getVersion: () => Promise<string>;
  downloadAndInstall: (payload: { url: string; fileName: string; sha256?: string }) => Promise<DesktopDownloadResult>;
  openExternal: (url: string) => Promise<boolean>;
  onDownloadProgress: (listener: (payload: DownloadProgressPayload) => void) => () => void;
}

declare global {
  interface Window {
    prismDesktop?: PrismDesktopApi;
  }
}

export function getDesktopApi(): PrismDesktopApi | null {
  if (typeof window === 'undefined') return null;
  const api = window.prismDesktop;
  return api && api.isDesktop ? api : null;
}

export function isDesktopApp(): boolean {
  return getDesktopApi() !== null;
}

export function desktopPlatformLabel(): string {
  const api = getDesktopApi();
  if (!api) return '';
  if (api.platform === 'win32') return 'Windows';
  if (api.platform === 'darwin') return 'macOS';
  return 'Linux';
}
