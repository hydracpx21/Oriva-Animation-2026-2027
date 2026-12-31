import { useCallback, useEffect, useState } from 'react';
import { getViewportRenderer } from '../engine/render/bridge';
import { useStudio } from '../store/studioStore';

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

type OrientationWithLock = ScreenOrientation & {
  lock?: (orientation: 'landscape' | 'landscape-primary') => Promise<void>;
  unlock?: () => void;
};

function getNativeFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as FullscreenDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

export function tryLockLandscapeOrientation(): void {
  if (typeof screen === 'undefined') return;
  try {
    const orientation = screen.orientation as OrientationWithLock | undefined;
    void orientation?.lock?.('landscape').catch(() => {});
  } catch {
    // Orientation lock may require user gesture or be unsupported on this browser
  }
}

function scheduleRendererResize(): () => void {
  const timers: number[] = [];
  const run = () => {
    try {
      getViewportRenderer()?.resize();
    } catch {
      // Ignore if renderer is not mounted yet
    }
  };
  run();
  const raf = requestAnimationFrame(run);
  for (const ms of [80, 220, 420]) {
    timers.push(window.setTimeout(run, ms));
  }
  return () => {
    cancelAnimationFrame(raf);
    for (const id of timers) window.clearTimeout(id);
  };
}

function syncViewportCssVars(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const vv = window.visualViewport;
  const height = Math.round(vv?.height ?? window.innerHeight);
  const width = Math.round(vv?.width ?? window.innerWidth);
  if (height > 0) {
    document.documentElement.style.setProperty('--prism-vh', `${height}px`);
  }
  if (width > 0) {
    document.documentElement.style.setProperty('--prism-vw', `${width}px`);
  }
}

/**
 * Manages full-screen editor mode across PC and mobile browsers/WebViews.
 * Combines native Fullscreen API with a CSS full-screen fallback so the editor
 * never shrinks, hides panels, or collapses when native fullscreen is blocked
 * or when mobile browsers animate orientation/safe-area changes.
 */
export function useFullscreenEditor(lockLandscapeOnMobile = false) {
  const [nativeFullscreen, setNativeFullscreen] = useState<boolean>(() => Boolean(getNativeFullscreenElement()));
  const [cssFullscreen, setCssFullscreen] = useState(false);

  const isFullscreen = nativeFullscreen || cssFullscreen;

  useEffect(() => {
    let cancelResize = () => {};

    const syncAll = () => {
      syncViewportCssVars();
      setNativeFullscreen(Boolean(getNativeFullscreenElement()));
      cancelResize();
      cancelResize = scheduleRendererResize();
    };

    syncAll();

    const vv = window.visualViewport;
    window.addEventListener('resize', syncAll);
    window.addEventListener('orientationchange', syncAll);
    document.addEventListener('fullscreenchange', syncAll);
    document.addEventListener('webkitfullscreenchange', syncAll);
    vv?.addEventListener('resize', syncAll);
    vv?.addEventListener('scroll', syncAll);

    return () => {
      cancelResize();
      window.removeEventListener('resize', syncAll);
      window.removeEventListener('orientationchange', syncAll);
      document.removeEventListener('fullscreenchange', syncAll);
      document.removeEventListener('webkitfullscreenchange', syncAll);
      vv?.removeEventListener('resize', syncAll);
      vv?.removeEventListener('scroll', syncAll);
    };
  }, []);

  useEffect(() => {
    if (!isFullscreen) return;
    const cancel = scheduleRendererResize();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && cssFullscreen && !getNativeFullscreenElement()) {
        if (useStudio.getState().screenMode) return;
        setCssFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      cancel();
      window.removeEventListener('keydown', onKey);
    };
  }, [isFullscreen, cssFullscreen]);

  const enterFullscreen = useCallback(async () => {
    setCssFullscreen(true);
    syncViewportCssVars();
    try {
      const el = document.documentElement as FullscreenElement;
      if (!getNativeFullscreenElement()) {
        if (el.requestFullscreen) {
          await el.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
        } else if (el.webkitRequestFullscreen) {
          await el.webkitRequestFullscreen();
        }
      }
    } catch {
      // Fallback CSS fullscreen remains active without breaking the editor
    }
    if (lockLandscapeOnMobile) {
      tryLockLandscapeOrientation();
    }
    syncViewportCssVars();
    scheduleRendererResize();
  }, [lockLandscapeOnMobile]);

  const exitFullscreen = useCallback(async () => {
    setCssFullscreen(false);
    try {
      const doc = document as FullscreenDocument;
      if (getNativeFullscreenElement()) {
        if (doc.exitFullscreen) {
          await doc.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      }
    } catch {
      // Ignore exit errors
    }
    syncViewportCssVars();
    scheduleRendererResize();
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (isFullscreen) {
      await exitFullscreen();
    } else {
      await enterFullscreen();
    }
  }, [isFullscreen, enterFullscreen, exitFullscreen]);

  return {
    isFullscreen,
    enterFullscreen,
    exitFullscreen,
    toggleFullscreen,
  };
}
