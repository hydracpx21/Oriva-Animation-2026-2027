type FullscreenDoc = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenEl = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

const USER_EXITED_KEY = 'prism:fs_user_exited';

export function isAppFullscreen(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as FullscreenDoc;
  return Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement);
}

function syncViewportVars(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const vv = window.visualViewport;
  const h = Math.round(vv?.height ?? window.innerHeight);
  const w = Math.round(vv?.width ?? window.innerWidth);
  if (h > 0) document.documentElement.style.setProperty('--prism-vh', `${h}px`);
  if (w > 0) document.documentElement.style.setProperty('--prism-vw', `${w}px`);
  document.documentElement.dataset.fullscreen = isAppFullscreen() ? 'true' : 'false';
}

export async function enterAppFullscreen(): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  if (isAppFullscreen()) {
    syncViewportVars();
    return true;
  }
  const el = document.documentElement as FullscreenEl;
  try {
    sessionStorage.removeItem(USER_EXITED_KEY);
  } catch {
    // Ignore storage restriction
  }
  try {
    if (typeof el.requestFullscreen === 'function') {
      await el.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
      syncViewportVars();
      return true;
    }
    if (typeof el.webkitRequestFullscreen === 'function') {
      await el.webkitRequestFullscreen();
      syncViewportVars();
      return true;
    }
  } catch {
    // Browsers may block programmatic fullscreen until the first user gesture
  }
  syncViewportVars();
  return false;
}

export async function exitAppFullscreen(): Promise<void> {
  if (typeof document === 'undefined') return;
  try {
    sessionStorage.setItem(USER_EXITED_KEY, '1');
  } catch {
    // Ignore storage restriction
  }
  const doc = document as FullscreenDoc;
  try {
    if (isAppFullscreen()) {
      if (typeof doc.exitFullscreen === 'function') {
        await doc.exitFullscreen();
      } else if (typeof doc.webkitExitFullscreen === 'function') {
        await doc.webkitExitFullscreen();
      }
    }
  } catch {
    // Ignore exit failures
  }
  syncViewportVars();
}

export async function toggleAppFullscreen(): Promise<boolean> {
  if (isAppFullscreen()) {
    await exitAppFullscreen();
    return false;
  }
  return enterAppFullscreen();
}

function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia?.('(display-mode: fullscreen)').matches) return true;
    if (window.matchMedia?.('(display-mode: standalone)').matches) return true;
    if ((navigator as { standalone?: boolean }).standalone === true) return true;
  } catch {
    // Ignore matchMedia errors
  }
  return false;
}

/**
 * Automatically enables fullscreen on app launch:
 * - Attempts native fullscreen immediately (hiding Android system bars via navigationUI: 'hide').
 * - If the browser requires a user gesture, triggers fullscreen on the very first interaction.
 * - Tracks fullscreen state and viewport CSS variables (--prism-vh / --prism-vw) for Android and PC.
 */
export function initAutoFullscreen(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  let disposed = false;
  let gestureBound = false;
  let hadFullscreen = isAppFullscreen();

  const onFullscreenChange = () => {
    const active = isAppFullscreen();
    if (hadFullscreen && !active) {
      try {
        sessionStorage.setItem(USER_EXITED_KEY, '1');
      } catch {
        // Ignore
      }
    }
    hadFullscreen = active;
    syncViewportVars();
  };

  const removeGestureListeners = () => {
    if (!gestureBound) return;
    gestureBound = false;
    window.removeEventListener('pointerdown', onFirstGesture, true);
    window.removeEventListener('touchstart', onFirstGesture, true);
    window.removeEventListener('click', onFirstGesture, true);
    window.removeEventListener('keydown', onFirstGesture, true);
  };

  const onFirstGesture = () => {
    if (disposed) return;
    removeGestureListeners();
    try {
      if (sessionStorage.getItem(USER_EXITED_KEY) === '1') return;
    } catch {
      // Ignore
    }
    if (!isAppFullscreen()) {
      void enterAppFullscreen();
    }
  };

  syncViewportVars();

  const vv = window.visualViewport;
  window.addEventListener('resize', syncViewportVars);
  window.addEventListener('orientationchange', syncViewportVars);
  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);
  vv?.addEventListener('resize', syncViewportVars);
  vv?.addEventListener('scroll', syncViewportVars);

  let alreadyExited = false;
  try {
    alreadyExited = sessionStorage.getItem(USER_EXITED_KEY) === '1';
  } catch {
    // Ignore
  }

  if (!isStandaloneMode() && !alreadyExited && !isAppFullscreen()) {
    void enterAppFullscreen().then((entered) => {
      if (disposed || entered || isAppFullscreen()) return;
      gestureBound = true;
      window.addEventListener('pointerdown', onFirstGesture, { capture: true, passive: true });
      window.addEventListener('touchstart', onFirstGesture, { capture: true, passive: true });
      window.addEventListener('click', onFirstGesture, { capture: true, passive: true });
      window.addEventListener('keydown', onFirstGesture, { capture: true, passive: true });
    });
  }

  return () => {
    disposed = true;
    removeGestureListeners();
    window.removeEventListener('resize', syncViewportVars);
    window.removeEventListener('orientationchange', syncViewportVars);
    document.removeEventListener('fullscreenchange', onFullscreenChange);
    document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
    vv?.removeEventListener('resize', syncViewportVars);
    vv?.removeEventListener('scroll', syncViewportVars);
  };
}
