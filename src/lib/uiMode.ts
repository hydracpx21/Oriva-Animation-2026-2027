import { useEffect, useState } from 'react';
import type { Ui2DKind } from '../types';

export type UiMode = 'desktop' | 'mobile';

/**
 * True strictly on mobile/touch devices (phones, tablets, touch-emulated mobile browsers).
 * Always returns false on PC desktop mice/trackpads regardless of window width.
 */
export function isMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const hasTouch = (navigator?.maxTouchPoints ?? 0) > 0;
  const hasFineMouse = window.matchMedia?.('(any-hover: hover) and (any-pointer: fine)').matches ?? false;
  const mobileUa = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(
    navigator?.userAgent ?? '',
  );
  return coarse || mobileUa || (hasTouch && !hasFineMouse);
}

export function useIsMobileDevice(): boolean {
  const [mobile, setMobile] = useState<boolean>(isMobileDevice);
  useEffect(() => {
    const coarse = window.matchMedia?.('(pointer: coarse)');
    const update = () => setMobile(isMobileDevice());
    coarse?.addEventListener('change', update);
    window.addEventListener('resize', update);
    return () => {
      coarse?.removeEventListener('change', update);
      window.removeEventListener('resize', update);
    };
  }, []);
  return mobile;
}

export function isMobileOnlyUiKind(kind?: Ui2DKind | null): boolean {
  return kind === 'mobile_joystick' || kind === 'mobile_axis_pad' || kind === 'mobile_vertical';
}

export function detectUiMode(): UiMode {
  if (typeof window === 'undefined') return 'desktop';
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  return coarse || window.innerWidth <= 800 ? 'mobile' : 'desktop';
}
