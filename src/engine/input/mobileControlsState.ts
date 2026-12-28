import { isMobileControlsAllowed } from '../../lib/uiMode';

export interface MobileControlSample {
  kind: 'joystick' | 'axis_pad' | 'vertical';
  /** Directional joystick X (-1 left .. +1 right) and Y (-1 down/back .. +1 up/forward). */
  joyX: number;
  joyY: number;
  /** 3D Axis control vector (-1 .. +1). */
  axisX: number;
  axisY: number;
  axisZ: number;
  /** Vertical climb/descend channel (-1 descend .. +1 ascend). */
  vertical: number;
  axisSpace?: 'world' | 'camera';
  verticalMode?: 'move' | 'jump';
  rotateToMovement?: boolean;
  speedScale: number;
  smoothing: number;
  targetObjectId?: string | null;
  active: boolean;
}

export interface MergedMobileInput {
  joyX: number;
  joyY: number;
  axisX: number;
  axisY: number;
  axisZ: number;
  vertical: number;
  jumpRequested: boolean;
  axisSpace: 'world' | 'camera';
  rotateToMovement: boolean;
  speedScale: number;
  targetObjectId: string | null;
  active: boolean;
}

/**
 * Godot 4 Input.get_vector()-style radial scaled deadzone & circular clamping.
 * Eliminates deadzone snap and prevents faster diagonal motion.
 */
export function applyGodotDeadzone(
  rawX: number,
  rawY: number,
  deadzone = 0.12,
  responseCurve = 1.15,
): { x: number; y: number; magnitude: number } {
  const dz = Math.max(0, Math.min(0.6, deadzone));
  const len = Math.hypot(rawX, rawY);
  if (len <= dz || len < 1e-6) {
    return { x: 0, y: 0, magnitude: 0 };
  }
  const scaled = Math.min(1, (len - dz) / Math.max(1e-4, 1 - dz));
  const curved = responseCurve === 1 ? scaled : Math.pow(scaled, Math.max(0.5, responseCurve));
  const nx = rawX / len;
  const ny = rawY / len;
  return {
    x: nx * curved,
    y: ny * curved,
    magnitude: curved,
  };
}

const activeSamples = new Map<string, MobileControlSample>();

const smoothedState: MergedMobileInput = {
  joyX: 0,
  joyY: 0,
  axisX: 0,
  axisY: 0,
  axisZ: 0,
  vertical: 0,
  jumpRequested: false,
  axisSpace: 'world',
  rotateToMovement: true,
  speedScale: 1,
  targetObjectId: null,
  active: false,
};

let pendingJumpPulse = false;
let prevJumpActive = false;

export function setMobileControlSample(id: string, sample: MobileControlSample): void {
  if (!isMobileControlsAllowed()) return;
  if (!sample.active &&
      Math.abs(sample.joyX) < 1e-4 &&
      Math.abs(sample.joyY) < 1e-4 &&
      Math.abs(sample.axisX) < 1e-4 &&
      Math.abs(sample.axisY) < 1e-4 &&
      Math.abs(sample.axisZ) < 1e-4 &&
      Math.abs(sample.vertical) < 1e-4) {
    activeSamples.delete(id);
    return;
  }
  if (sample.verticalMode === 'jump' && sample.vertical > 0.35) {
    if (!prevJumpActive) pendingJumpPulse = true;
    prevJumpActive = true;
  } else if (sample.kind === 'vertical' && sample.verticalMode === 'jump' && sample.vertical <= 0.1) {
    prevJumpActive = false;
  }
  activeSamples.set(id, sample);
}

export function clearMobileControlSample(id: string): void {
  const prev = activeSamples.get(id);
  if (prev?.kind === 'vertical' && prev.verticalMode === 'jump') {
    prevJumpActive = false;
  }
  activeSamples.delete(id);
}

export function clearAllMobileControls(): void {
  activeSamples.clear();
  pendingJumpPulse = false;
  prevJumpActive = false;
  smoothedState.joyX = 0;
  smoothedState.joyY = 0;
  smoothedState.axisX = 0;
  smoothedState.axisY = 0;
  smoothedState.axisZ = 0;
  smoothedState.vertical = 0;
  smoothedState.jumpRequested = false;
  smoothedState.axisSpace = 'world';
  smoothedState.rotateToMovement = true;
  smoothedState.speedScale = 1;
  smoothedState.targetObjectId = null;
  smoothedState.active = false;
}

if (typeof window !== 'undefined') {
  window.addEventListener('blur', clearAllMobileControls);
}

function clamp1(v: number): number {
  return Math.max(-1, Math.min(1, v));
}

function damp(cur: number, target: number, smoothing: number, dt: number): number {
  const s = Math.max(0, Math.min(0.95, smoothing));
  // Godot 4-style heavier, weighted acceleration & smooth coast-down deceleration.
  const isAccelerating = Math.abs(target) > Math.abs(cur) + 1e-4 && Math.sign(target) === (cur === 0 ? Math.sign(target) : Math.sign(cur));
  const baseRate = s <= 0.01 ? 24 : Math.max(2.2, (1 - s) * 12.5);
  const rate = isAccelerating ? baseRate * 1.1 : baseRate * 0.78;
  const alpha = 1 - Math.exp(-rate * Math.max(0.001, dt));
  const next = cur + (target - cur) * alpha;
  return Math.abs(target) < 1e-4 && Math.abs(next) < 0.003 ? 0 : next;
}

/**
 * Advances and returns the smoothed mobile virtual input for the current simulation frame.
 * Returns zeroed state immediately when not running on a mobile device.
 */
export function stepMobileControls(dt: number, consumeJump = true): MergedMobileInput {
  if (!isMobileControlsAllowed()) {
    if (smoothedState.active) clearAllMobileControls();
    return smoothedState;
  }

  let tJoyX = 0;
  let tJoyY = 0;
  let tAxisX = 0;
  let tAxisY = 0;
  let tAxisZ = 0;
  let tVert = 0;
  let speedScale = 1;
  let smoothing = 0.56;
  let axisSpace: 'world' | 'camera' = 'world';
  let rotateToMovement = true;
  let targetObjectId: string | null = null;
  let hasActive = false;

  for (const s of activeSamples.values()) {
    if (s.active) hasActive = true;
    tJoyX += s.joyX * s.speedScale;
    tJoyY += s.joyY * s.speedScale;
    tAxisX += s.axisX * s.speedScale;
    tAxisY += s.axisY * s.speedScale;
    tAxisZ += s.axisZ * s.speedScale;
    if (s.verticalMode !== 'jump') {
      tVert += s.vertical * s.speedScale;
    } else if (s.vertical < 0) {
      // Allow downward descend even when verticalMode is 'jump'
      tVert += s.vertical * s.speedScale;
    }
    smoothing = Math.max(smoothing, s.smoothing ?? 0.18);
    if (s.kind === 'axis_pad') {
      if (s.axisSpace) axisSpace = s.axisSpace;
      if (s.rotateToMovement !== undefined) rotateToMovement = s.rotateToMovement;
    } else if (s.kind === 'joystick' && s.rotateToMovement !== undefined) {
      rotateToMovement = s.rotateToMovement;
    }
    if (s.speedScale) speedScale = Math.max(speedScale, s.speedScale);
    if (s.targetObjectId) targetObjectId = s.targetObjectId;
  }

  // Clamp joystick radially
  const jLen = Math.hypot(tJoyX, tJoyY);
  if (jLen > Math.max(1, speedScale)) {
    const k = Math.max(1, speedScale) / jLen;
    tJoyX *= k;
    tJoyY *= k;
  }

  smoothedState.joyX = damp(smoothedState.joyX, tJoyX, smoothing, dt);
  smoothedState.joyY = damp(smoothedState.joyY, tJoyY, smoothing, dt);
  smoothedState.axisX = damp(smoothedState.axisX, clamp1(tAxisX), smoothing, dt);
  smoothedState.axisY = damp(smoothedState.axisY, clamp1(tAxisY), smoothing, dt);
  smoothedState.axisZ = damp(smoothedState.axisZ, clamp1(tAxisZ), smoothing, dt);
  smoothedState.vertical = damp(smoothedState.vertical, clamp1(tVert), smoothing, dt);
  smoothedState.axisSpace = axisSpace;
  smoothedState.rotateToMovement = rotateToMovement;
  smoothedState.speedScale = speedScale;
  smoothedState.targetObjectId = targetObjectId;
  smoothedState.active =
    hasActive ||
    Math.abs(smoothedState.joyX) > 1e-3 ||
    Math.abs(smoothedState.joyY) > 1e-3 ||
    Math.abs(smoothedState.axisX) > 1e-3 ||
    Math.abs(smoothedState.axisY) > 1e-3 ||
    Math.abs(smoothedState.axisZ) > 1e-3 ||
    Math.abs(smoothedState.vertical) > 1e-3;

  if (consumeJump) {
    smoothedState.jumpRequested = pendingJumpPulse;
    pendingJumpPulse = false;
  } else {
    smoothedState.jumpRequested = pendingJumpPulse;
  }

  return smoothedState;
}

export function peekMobileControls(): MergedMobileInput {
  return smoothedState;
}
