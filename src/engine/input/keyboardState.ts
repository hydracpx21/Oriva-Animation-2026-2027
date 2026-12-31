import { noteExternalKeyboardEvent } from '../../lib/uiMode';

/**
 * Global live keyboard state tracker used by Engine Play Mode and Visual Scripting Blueprints.
 * Filters out Android/iOS soft-keyboard IME virtual events (keyCode 229 / Unidentified).
 */

const liveKeys = new Set<string>();
let initialized = false;

function isSoftVirtualKey(e: KeyboardEvent): boolean {
  return !e.isTrusted || e.isComposing || e.key === 'Unidentified' || e.keyCode === 229 || e.which === 229;
}

function ensureKeyboardListeners() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  window.addEventListener('keydown', (e) => {
    if (isSoftVirtualKey(e)) return;
    if (!noteExternalKeyboardEvent(e)) return;
    if (e.code) liveKeys.add(e.code);
    if (e.key) liveKeys.add(e.key.toLowerCase());
  });
  window.addEventListener('keyup', (e) => {
    if (e.code) liveKeys.delete(e.code);
    if (e.key) liveKeys.delete(e.key.toLowerCase());
  });
  window.addEventListener('blur', () => {
    liveKeys.clear();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) liveKeys.clear();
  });
}

export function getLiveKeys(): Set<string> {
  ensureKeyboardListeners();
  return liveKeys;
}

export function isLiveKeyDown(key: string): boolean {
  const keys = getLiveKeys();
  const clean = key.trim();
  if (!clean) return false;
  if (keys.has(clean) || keys.has(clean.toLowerCase())) return true;
  if (clean.toLowerCase() === 'space' || clean === ' ') return keys.has('Space') || keys.has(' ');
  if (clean.startsWith('Key')) {
    const letter = clean.slice(3).toLowerCase();
    return keys.has(letter);
  }
  return false;
}
