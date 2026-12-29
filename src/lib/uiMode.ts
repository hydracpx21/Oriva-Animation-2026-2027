import { useEffect, useState } from 'react';

export type UiMode = 'desktop' | 'mobile';

/**
 * True strictly on mobile/touch devices (phones, tablets, touch-emulated mobile browsers).
 * Always returns false on PC desktop mice/trackpads regardless of window width.
 */
export function isMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  if (nav?.userAgentData?.mobile === true) return true;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const hasTouch = (nav?.maxTouchPoints ?? 0) > 0;
  const hasFineMouse = window.matchMedia?.('(any-hover: hover) and (any-pointer: fine)').matches ?? false;
  const mobileUa = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(
    nav?.userAgent ?? '',
  );
  return coarse || mobileUa || (hasTouch && !hasFineMouse);
}

/**
 * True when native mobile touch HUD/controls should be mounted and active:
 * real mobile/touch devices OR compact mobile layout (MobileStudio, width <= 800px).
 * Always returns false on desktop PC mice/trackpads at standard viewport widths.
 */
export function isMobileControlsAllowed(): boolean {
  return isMobileDevice() || detectUiMode() === 'mobile';
}

export function syncMobileDeviceAttr(mobile = isMobileDevice()): boolean {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.mobileDevice = mobile ? 'true' : 'false';
  }
  return mobile;
}

if (typeof document !== 'undefined') {
  syncMobileDeviceAttr();
}

export function useIsMobileDevice(): boolean {
  const [mobile, setMobile] = useState<boolean>(() => syncMobileDeviceAttr());
  useEffect(() => {
    const coarse = window.matchMedia?.('(pointer: coarse)');
    const update = () => setMobile(syncMobileDeviceAttr());
    update();
    coarse?.addEventListener('change', update);
    window.addEventListener('resize', update);
    return () => {
      coarse?.removeEventListener('change', update);
      window.removeEventListener('resize', update);
    };
  }, []);
  return mobile;
}

export function isMobileOnlyUiKind(kind?: string | null): boolean {
  return kind === 'mobile_joystick' || kind === 'mobile_axis_pad' || kind === 'mobile_vertical';
}

export function detectUiMode(): UiMode {
  if (typeof window === 'undefined') return 'desktop';
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  return coarse || isMobileDevice() || window.innerWidth <= 800 ? 'mobile' : 'desktop';
}
