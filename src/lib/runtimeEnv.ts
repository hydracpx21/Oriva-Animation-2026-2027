/**
 * Detects whether ORVIA ENGINE is running inside a packaged native Capacitor shell
 * (Android/iOS APK/app serving local bundled assets without the Express server).
 */
export function isNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as Window & {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      getPlatform?: () => string;
    };
  };
  if (typeof win.Capacitor?.isNativePlatform === 'function') {
    try {
      if (win.Capacitor.isNativePlatform()) return true;
    } catch { /* ignore */ }
  }
  if (typeof win.Capacitor?.getPlatform === 'function') {
    try {
      const p = win.Capacitor.getPlatform();
      if (p === 'android' || p === 'ios') return true;
    } catch { /* ignore */ }
  }
  return window.location.protocol === 'capacitor:' || window.location.protocol === 'ionic:';
}
