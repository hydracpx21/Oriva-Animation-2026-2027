import { Capacitor } from '@capacitor/core';
import { hasRemoteApi } from './apiBase';

const LEGACY_OFFLINE_FLAG_KEY = 'orvia.offlineMode';

/**
 * True only inside a packaged native Capacitor build serving bundled local assets
 * without a remote /api backend URL configured. Web builds always run online.
 */
export function isStandaloneApp(): boolean {
  if (typeof window === 'undefined') return false;

  try {
    localStorage.removeItem(LEGACY_OFFLINE_FLAG_KEY);
  } catch { /* ignore storage restrictions */ }

  if (hasRemoteApi()) return false;

  if (Capacitor.isNativePlatform()) {
    const { protocol, hostname } = window.location;
    if (protocol === 'file:') return true;
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  }

  return false;
}
