import { Capacitor } from '@capacitor/core';

const OFFLINE_FLAG_KEY = 'orvia.offlineMode';

/**
 * True when the interface runs without the /api backend: inside the packaged
 * APK, or a static build opened with `?offline=1`. Sessions, projects and
 * settings then live on the device and backend features degrade gracefully.
 */
export function isStandaloneApp(): boolean {
  if (typeof window === 'undefined') return false;

  if (Capacitor.isNativePlatform()) {
    const { protocol, hostname } = window.location;
    if (protocol === 'file:') return true;
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  }

  try {
    const flag = new URLSearchParams(window.location.search).get('offline');
    if (flag === '1') {
      localStorage.setItem(OFFLINE_FLAG_KEY, '1');
      return true;
    }
    if (flag === '0') {
      localStorage.removeItem(OFFLINE_FLAG_KEY);
      return false;
    }
    return localStorage.getItem(OFFLINE_FLAG_KEY) === '1';
  } catch {
    return false;
  }
}
