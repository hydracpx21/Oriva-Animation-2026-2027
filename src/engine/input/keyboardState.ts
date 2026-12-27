/**
 * Global live keyboard state tracker used by Engine Play Mode and Visual Scripting Blueprints.
 */

const liveKeys = new Set<string>();
let initialized = false;

function ensureKeyboardListeners() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  window.addEventListener('keydown', (e) => {
    liveKeys.add(e.code);
    liveKeys.add(e.key.toLowerCase());
  });
  window.addEventListener('keyup', (e) => {
    liveKeys.delete(e.code);
    liveKeys.delete(e.key.toLowerCase());
  });
  window.addEventListener('blur', () => {
    liveKeys.clear();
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
