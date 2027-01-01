import { useEffect, useState } from 'react';

export type UiMode = 'desktop' | 'mobile';
export type InputPreferenceMode = 'hardware' | 'touch';

export interface PlatformInputState {
  /** Strictly true only on phones and tablets — never on PC regardless of viewport width. */
  isMobile: boolean;
  /** Desktop PC or mobile/tablet with an external keyboard connected & detected. */
  hasExternalKeyboard: boolean;
  /** Desktop PC or mobile/tablet with an external mouse/fine pointer connected & detected. */
  hasExternalMouse: boolean;
  /** True when at least one external peripheral (keyboard or mouse) is available on mobile. */
  hasAnyExternalPeripheral: boolean;
  /** Active input interaction mode ('touch' or 'hardware'). Always 'hardware' on PC. */
  activeInputMode: InputPreferenceMode;
  /** Show keyboard shortcut hints/labels/modals & allow keyboard editor commands. */
  showKeyboardCommands: boolean;
  /** Show mouse-specific hints/commands. */
  showMouseCommands: boolean;
  /** Mount & activate virtual touch HUD (joystick + touch buttons). Disabled by default; enabled in Configurações -> Tela. */
  showTouchControls: boolean;
}

/**
 * True strictly on mobile/tablet devices (phones, tablets, iPadOS).
 * Never uses viewport width so narrow PC browser windows always remain desktop PC.
 */
export function isMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  if (nav?.userAgentData?.mobile === true) return true;
  const ua = nav?.userAgent ?? '';
  const hasTouch = (nav?.maxTouchPoints ?? 0) > 0;
  const isIpadDesktopUa = /Macintosh/i.test(ua) && hasTouch && (nav?.maxTouchPoints ?? 0) > 1;
  const mobileUa =
    isIpadDesktopUa ||
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet/i.test(ua);
  if (mobileUa) return true;
  const primaryCoarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const hasFineMouse = window.matchMedia?.('(any-hover: hover) and (any-pointer: fine)').matches ?? false;
  return primaryCoarse && hasTouch && !hasFineMouse;
}

function queryFineMouseConnected(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(any-hover: hover) and (any-pointer: fine)').matches;
}

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return Boolean(/INPUT|TEXTAREA|SELECT/.test(el.tagName) || el.isContentEditable);
}

/**
 * Distinguishes physical/Bluetooth keyboard events from mobile Android/iOS IME soft-keyboard input.
 */
export function isPhysicalKeyboardEvent(e: KeyboardEvent): boolean {
  if (!e.isTrusted || e.isComposing) return false;
  if (e.key === 'Unidentified' || e.keyCode === 229 || e.which === 229) return false;
  if (!e.code && !e.key) return false;
  const editable = isEditableTarget(e.target);
  if (!editable) return true;
  if (e.ctrlKey || e.metaKey || e.altKey) return true;
  if (/^F([1-9]|1[0-2])$/.test(e.key) || /^F([1-9]|1[0-2])$/.test(e.code)) return true;
  if (e.code === 'Escape' || e.code === 'Tab' || e.code.startsWith('Arrow')) return true;
  if (e.code === 'Home' || e.code === 'End' || e.code === 'PageUp' || e.code === 'PageDown') return true;
  return false;
}

let internalMobile = isMobileDevice();
let internalExtKeyboard = !internalMobile;
let internalExtMouse = !internalMobile;
let internalActiveMode: InputPreferenceMode = internalMobile ? 'touch' : 'hardware';
let internalMobileControlsEnabled = false;
let listenersBound = false;
const subscribers = new Set<() => void>();

function buildState(): PlatformInputState {
  const mobile = isMobileDevice();
  internalMobile = mobile;
  if (!mobile) {
    return {
      isMobile: false,
      hasExternalKeyboard: true,
      hasExternalMouse: true,
      hasAnyExternalPeripheral: true,
      activeInputMode: 'hardware',
      showKeyboardCommands: true,
      showMouseCommands: true,
      showTouchControls: internalMobileControlsEnabled,
    };
  }
  const hasKbd = internalExtKeyboard;
  const hasMouse = internalExtMouse;
  const hasAny = hasKbd || hasMouse;
  const activeMode: InputPreferenceMode = hasAny ? internalActiveMode : 'touch';
  const hardwareActive = hasAny && activeMode === 'hardware';
  return {
    isMobile: true,
    hasExternalKeyboard: hasKbd,
    hasExternalMouse: hasMouse,
    hasAnyExternalPeripheral: hasAny,
    activeInputMode: activeMode,
    showKeyboardCommands: hasKbd && hardwareActive,
    showMouseCommands: hasMouse && hardwareActive,
    showTouchControls: internalMobileControlsEnabled,
  };
}

let cachedState: PlatformInputState = buildState();

function syncDocumentDataset(st: PlatformInputState): void {
  if (typeof document === 'undefined') return;
  const ds = document.documentElement.dataset;
  ds.mobileDevice = st.isMobile ? 'true' : 'false';
  ds.hwKeyboard = st.showKeyboardCommands ? 'true' : 'false';
  ds.hwMouse = st.showMouseCommands ? 'true' : 'false';
  ds.hwCommands = (st.showKeyboardCommands || st.showMouseCommands) ? 'true' : 'false';
  ds.touchHud = st.showTouchControls ? 'true' : 'false';
}

function refreshAndNotify(): void {
  const next = buildState();
  const changed =
    next.isMobile !== cachedState.isMobile ||
    next.hasExternalKeyboard !== cachedState.hasExternalKeyboard ||
    next.hasExternalMouse !== cachedState.hasExternalMouse ||
    next.activeInputMode !== cachedState.activeInputMode ||
    next.showKeyboardCommands !== cachedState.showKeyboardCommands ||
    next.showMouseCommands !== cachedState.showMouseCommands ||
    next.showTouchControls !== cachedState.showTouchControls;
  cachedState = next;
  syncDocumentDataset(next);
  if (changed) {
    for (const cb of subscribers) cb();
  }
}

export function noteExternalKeyboardEvent(e: KeyboardEvent): boolean {
  if (!isMobileDevice()) return true;
  if (!isPhysicalKeyboardEvent(e)) return false;
  internalExtKeyboard = true;
  internalActiveMode = 'hardware';
  refreshAndNotify();
  return true;
}

export function setMobileTouchOverride(): void {
  if (!isMobileDevice()) return;
  internalActiveMode = 'touch';
  refreshAndNotify();
}

export function setMobileHardwareMode(): void {
  if (!isMobileDevice()) return;
  if (internalExtKeyboard || internalExtMouse) {
    internalActiveMode = 'hardware';
    refreshAndNotify();
  }
}

export function setMobileControlsEnabled(enabled: boolean): void {
  const next = Boolean(enabled);
  if (internalMobileControlsEnabled === next) return;
  internalMobileControlsEnabled = next;
  refreshAndNotify();
}

export function getMobileControlsEnabled(): boolean {
  return internalMobileControlsEnabled;
}

function ensurePlatformListeners(): void {
  if (listenersBound || typeof window === 'undefined') return;
  listenersBound = true;

  let prevFineMatch = queryFineMouseConnected();

  const onCoarseChange = () => {
    const nowMobile = isMobileDevice();
    const wasMobile = internalMobile;
    internalMobile = nowMobile;
    if (!nowMobile) {
      internalExtMouse = true;
      internalExtKeyboard = true;
      internalActiveMode = 'hardware';
    } else if (!wasMobile && nowMobile) {
      // Switching into mobile mode (e.g. tablet detach / device toggle): start clean in touch mode.
      internalExtMouse = false;
      internalExtKeyboard = false;
      internalActiveMode = 'touch';
    }
    prevFineMatch = queryFineMouseConnected();
    refreshAndNotify();
  };

  const onFineChange = () => {
    const fine = queryFineMouseConnected();
    const wasFine = prevFineMatch;
    prevFineMatch = fine;
    const nowMobile = isMobileDevice();
    internalMobile = nowMobile;
    if (!nowMobile) {
      internalExtMouse = true;
      internalExtKeyboard = true;
      internalActiveMode = 'hardware';
    } else if (fine && !wasFine) {
      internalExtMouse = true;
      internalActiveMode = 'hardware';
    } else if (!fine && wasFine) {
      internalExtMouse = false;
      if (!internalExtKeyboard) {
        internalActiveMode = 'touch';
      }
    }
    refreshAndNotify();
  };

  const onHidDisconnect = () => {
    if (!isMobileDevice()) return;
    internalExtKeyboard = false;
    internalExtMouse = false;
    internalActiveMode = 'touch';
    prevFineMatch = queryFineMouseConnected();
    refreshAndNotify();
  };

  const coarseMq = window.matchMedia?.('(pointer: coarse)');
  const fineMq = window.matchMedia?.('(any-hover: hover) and (any-pointer: fine)');
  coarseMq?.addEventListener('change', onCoarseChange);
  fineMq?.addEventListener('change', onFineChange);

  window.addEventListener(
    'pointerdown',
    (e: PointerEvent) => {
      if (!isMobileDevice()) return;
      if (e.pointerType === 'mouse') {
        internalExtMouse = true;
        internalActiveMode = 'hardware';
        refreshAndNotify();
      } else if (e.pointerType === 'touch') {
        const fineNow = queryFineMouseConnected();
        let dirty = false;
        if (!fineNow && internalExtMouse) {
          internalExtMouse = false;
          dirty = true;
        }
        if (internalActiveMode !== 'touch') {
          internalActiveMode = 'touch';
          dirty = true;
        }
        if (dirty) refreshAndNotify();
      }
    },
    { capture: true, passive: true },
  );

  window.addEventListener(
    'pointermove',
    (e: PointerEvent) => {
      if (!isMobileDevice()) return;
      if (e.pointerType === 'mouse' && (!internalExtMouse || internalActiveMode !== 'hardware')) {
        internalExtMouse = true;
        internalActiveMode = 'hardware';
        refreshAndNotify();
      }
    },
    { capture: true, passive: true },
  );

  window.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      if (!isMobileDevice()) return;
      if (isPhysicalKeyboardEvent(e)) {
        internalExtKeyboard = true;
        internalActiveMode = 'hardware';
        refreshAndNotify();
      }
    },
    { capture: true },
  );

  // Detect USB/Bluetooth HID keyboard/mouse unplug events when supported (Chromium Android)
  const navHid = (navigator as Navigator & {
    hid?: { addEventListener?: (t: string, cb: () => void) => void };
  }).hid;
  navHid?.addEventListener?.('disconnect', onHidDisconnect);

  syncDocumentDataset(cachedState);
}

if (typeof document !== 'undefined') {
  ensurePlatformListeners();
  syncDocumentDataset(cachedState);
}

export function getPlatformInputState(): PlatformInputState {
  ensurePlatformListeners();
  return cachedState;
}

/**
 * True strictly on mobile/tablet devices when touch virtual HUD controls should be active.
 * Always false on PC desktop and hides cleanly while hardware peripherals are actively used on mobile.
 */
export function isMobileControlsAllowed(): boolean {
  return getPlatformInputState().showTouchControls;
}

/** True on PC, or on mobile only when an external physical keyboard has been detected. */
export function isPlayKeyboardAllowed(): boolean {
  return getPlatformInputState().showKeyboardCommands;
}

export function syncMobileDeviceAttr(mobile = isMobileDevice()): boolean {
  if (mobile !== internalMobile) refreshAndNotify();
  else syncDocumentDataset(cachedState);
  return mobile;
}

export function usePlatformInput(): PlatformInputState {
  const [state, setState] = useState<PlatformInputState>(() => getPlatformInputState());
  useEffect(() => {
    ensurePlatformListeners();
    setState(getPlatformInputState());
    const onUpdate = () => setState(getPlatformInputState());
    subscribers.add(onUpdate);
    return () => {
      subscribers.delete(onUpdate);
    };
  }, []);
  return state;
}

export function useIsMobileDevice(): boolean {
  return usePlatformInput().isMobile;
}

export function isMobileOnlyUiKind(kind?: string | null): boolean {
  return kind === 'mobile_joystick' || kind === 'mobile_axis_pad' || kind === 'mobile_vertical';
}

export function detectUiMode(): UiMode {
  return isMobileDevice() ? 'mobile' : 'desktop';
}
