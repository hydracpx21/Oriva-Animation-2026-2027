import type { CharacterMovementConfig, InputActionMapEntry, InputBinding } from '../../types';
import { getPlatformInputState, isPhysicalKeyboardEvent } from '../../lib/uiMode';

export const DEFAULT_INPUT_MAP: InputActionMapEntry[] = [
  {
    name: 'move_forward',
    label: 'Mover para frente',
    deadzone: 0.15,
    bindings: [
      { kind: 'key', code: 'KeyW' },
      { kind: 'key', code: 'ArrowUp' },
      { kind: 'gamepad_axis', axis: 1, dir: -1 },
    ],
  },
  {
    name: 'move_backward',
    label: 'Mover para trás',
    deadzone: 0.15,
    bindings: [
      { kind: 'key', code: 'KeyS' },
      { kind: 'key', code: 'ArrowDown' },
      { kind: 'gamepad_axis', axis: 1, dir: 1 },
    ],
  },
  {
    name: 'move_left',
    label: 'Mover para esquerda',
    deadzone: 0.15,
    bindings: [
      { kind: 'key', code: 'KeyA' },
      { kind: 'key', code: 'ArrowLeft' },
      { kind: 'gamepad_axis', axis: 0, dir: -1 },
    ],
  },
  {
    name: 'move_right',
    label: 'Mover para direita',
    deadzone: 0.15,
    bindings: [
      { kind: 'key', code: 'KeyD' },
      { kind: 'key', code: 'ArrowRight' },
      { kind: 'gamepad_axis', axis: 0, dir: 1 },
    ],
  },
  {
    name: 'jump',
    label: 'Pular',
    deadzone: 0.2,
    bindings: [
      { kind: 'key', code: 'Space' },
      { kind: 'gamepad_button', index: 0 },
    ],
  },
  {
    name: 'sprint',
    label: 'Correr (Sprint)',
    deadzone: 0.2,
    bindings: [
      { kind: 'key', code: 'ShiftLeft' },
      { kind: 'key', code: 'ShiftRight' },
      { kind: 'gamepad_button', index: 10 },
    ],
  },
  {
    name: 'crouch',
    label: 'Agachar',
    deadzone: 0.2,
    bindings: [
      { kind: 'key', code: 'ControlLeft' },
      { kind: 'key', code: 'KeyC' },
      { kind: 'gamepad_button', index: 1 },
    ],
  },
  {
    name: 'interact',
    label: 'Interagir',
    deadzone: 0.2,
    bindings: [
      { kind: 'key', code: 'KeyE' },
      { kind: 'gamepad_button', index: 2 },
    ],
  },
  {
    name: 'primary_action',
    label: 'Ação Principal / Ataque',
    deadzone: 0.2,
    bindings: [
      { kind: 'mouse', button: 0 },
      { kind: 'gamepad_button', index: 7 },
    ],
  },
  {
    name: 'secondary_action',
    label: 'Ação Secundária / Mira',
    deadzone: 0.2,
    bindings: [
      { kind: 'mouse', button: 2 },
      { kind: 'gamepad_button', index: 6 },
    ],
  },
  {
    name: 'pause_menu',
    label: 'Pausar / Menu',
    deadzone: 0.2,
    bindings: [
      { kind: 'key', code: 'Escape' },
      { kind: 'gamepad_button', index: 9 },
    ],
  },
];

export const DEFAULT_CHARACTER_MOVEMENT: CharacterMovementConfig = {
  enabled: true,
  moveSpeed: 4.4,
  sprintMultiplier: 1.65,
  crouchMultiplier: 0.55,
  jumpForce: 5.8,
  gravityScale: 1.0,
  acceleration: 18,
  deceleration: 16,
  airControl: 0.45,
  rotationSpeed: 12,
  mouseSensitivity: 1.0,
  invertY: false,
  controlMode: 'camera_relative',
  gamepadEnabled: true,
  rotateToMovement: true,
  autoAnimate: true,
  idleActionId: null,
  walkActionId: null,
  runActionId: null,
  jumpActionId: null,
};

export function resolveCharacterConfig(cfg?: Partial<CharacterMovementConfig> | null): CharacterMovementConfig {
  return {
    ...DEFAULT_CHARACTER_MOVEMENT,
    ...(cfg ?? {}),
  };
}

export function cloneDefaultInputMap(): InputActionMapEntry[] {
  return DEFAULT_INPUT_MAP.map((entry) => ({
    ...entry,
    bindings: entry.bindings.map((b) => ({ ...b })),
  }));
}

export function resolveInputMap(custom?: InputActionMapEntry[] | null): InputActionMapEntry[] {
  if (!custom || custom.length === 0) return cloneDefaultInputMap();
  return custom;
}

const liveMouseButtons = new Set<number>();
const liveGlobalKeys = new Set<string>();
let globalListenersBound = false;

function ensureGlobalInputListeners() {
  if (globalListenersBound || typeof window === 'undefined') return;
  globalListenersBound = true;
  window.addEventListener('keydown', (e) => {
    if (!isPhysicalKeyboardEvent(e)) return;
    if (e.code) liveGlobalKeys.add(e.code);
    if (e.key) liveGlobalKeys.add(e.key.toLowerCase());
  }, { passive: true });
  window.addEventListener('keyup', (e) => {
    if (e.code) liveGlobalKeys.delete(e.code);
    if (e.key) liveGlobalKeys.delete(e.key.toLowerCase());
  }, { passive: true });
  window.addEventListener('mousedown', (e) => {
    if (getPlatformInputState().showKeyboardCommands) {
      liveMouseButtons.add(e.button);
    }
  }, { passive: true });
  window.addEventListener('mouseup', (e) => {
    liveMouseButtons.delete(e.button);
  }, { passive: true });
  const clearAll = () => {
    liveMouseButtons.clear();
    liveGlobalKeys.clear();
  };
  window.addEventListener('blur', clearAll);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearAll();
  });
}

ensureGlobalInputListeners();

export function getConnectedGamepads(): Gamepad[] {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
  const pads = navigator.getGamepads();
  const list: Gamepad[] = [];
  for (let i = 0; i < pads.length; i++) {
    const gp = pads[i];
    if (gp && gp.connected) list.push(gp);
  }
  return list;
}

export function getInputActionStrength(
  actionName: string,
  inputMap?: InputActionMapEntry[] | null,
  keys?: Set<string> | null,
  opts?: { allowGamepad?: boolean },
): number {
  ensureGlobalInputListeners();
  const list = inputMap && inputMap.length ? inputMap : DEFAULT_INPUT_MAP;
  const entry = list.find((a) => a.name === actionName);
  if (!entry) return 0;

  const allowKbdMouse = getPlatformInputState().showKeyboardCommands;
  const allowGamepad = opts?.allowGamepad ?? true;
  const dz = Math.max(0.02, Math.min(0.9, entry.deadzone ?? 0.15));
  const keySet = keys ?? liveGlobalKeys;
  const gamepads = allowGamepad ? getConnectedGamepads() : [];

  let maxStrength = 0;
  for (const b of entry.bindings) {
    if (b.kind === 'key') {
      if (!allowKbdMouse) continue;
      if (keySet.has(b.code) || keySet.has(b.code.replace(/^Key/, '').toLowerCase())) {
        return 1;
      }
    } else if (b.kind === 'mouse') {
      if (!allowKbdMouse) continue;
      if (liveMouseButtons.has(b.button)) return 1;
    } else if (b.kind === 'gamepad_button') {
      for (const gp of gamepads) {
        const btn = gp.buttons[b.index];
        if (btn && (btn.pressed || btn.value > dz)) {
          maxStrength = Math.max(maxStrength, Math.min(1, btn.value || (btn.pressed ? 1 : 0)));
        }
      }
    } else if (b.kind === 'gamepad_axis') {
      for (const gp of gamepads) {
        const val = gp.axes[b.axis] ?? 0;
        if (b.dir < 0 && val < -dz) {
          const s = Math.min(1, (-val - dz) / Math.max(1e-4, 1 - dz));
          maxStrength = Math.max(maxStrength, s);
        } else if (b.dir > 0 && val > dz) {
          const s = Math.min(1, (val - dz) / Math.max(1e-4, 1 - dz));
          maxStrength = Math.max(maxStrength, s);
        }
      }
    }
  }
  return maxStrength;
}

export function isInputActionPressed(
  actionName: string,
  inputMap?: InputActionMapEntry[] | null,
  keys?: Set<string> | null,
  opts?: { allowGamepad?: boolean },
): boolean {
  return getInputActionStrength(actionName, inputMap, keys, opts) > 0.1;
}

export function getInputAxis(
  negAction: string,
  posAction: string,
  inputMap?: InputActionMapEntry[] | null,
  keys?: Set<string> | null,
  opts?: { allowGamepad?: boolean },
): number {
  const neg = getInputActionStrength(negAction, inputMap, keys, opts);
  const pos = getInputActionStrength(posAction, inputMap, keys, opts);
  return Math.max(-1, Math.min(1, pos - neg));
}

export function getInputVector(
  negX: string,
  posX: string,
  negY: string,
  posY: string,
  inputMap?: InputActionMapEntry[] | null,
  keys?: Set<string> | null,
  opts?: { allowGamepad?: boolean },
): { x: number; y: number } {
  let x = getInputAxis(negX, posX, inputMap, keys, opts);
  let y = getInputAxis(negY, posY, inputMap, keys, opts);
  const len = Math.hypot(x, y);
  if (len > 1) {
    x /= len;
    y /= len;
  }
  return { x, y };
}

const KEY_LABELS: Record<string, string> = {
  Space: 'Espaço',
  ShiftLeft: 'Shift Esq.',
  ShiftRight: 'Shift Dir.',
  ControlLeft: 'Ctrl Esq.',
  ControlRight: 'Ctrl Dir.',
  AltLeft: 'Alt Esq.',
  AltRight: 'Alt Dir.',
  Escape: 'Esc',
  Enter: 'Enter',
  Backspace: 'Backspace',
  Tab: 'Tab',
  ArrowUp: 'Seta ↑',
  ArrowDown: 'Seta ↓',
  ArrowLeft: 'Seta ←',
  ArrowRight: 'Seta →',
};

const GAMEPAD_BTN_LABELS = [
  'A / Cruz (0)',
  'B / Círculo (1)',
  'X / Quadrado (2)',
  'Y / Triângulo (3)',
  'LB / L1 (4)',
  'RB / R1 (5)',
  'LT / L2 (6)',
  'RT / R2 (7)',
  'Select / Back (8)',
  'Start / Menu (9)',
  'L3 (10)',
  'R3 (11)',
  'D-Pad ↑ (12)',
  'D-Pad ↓ (13)',
  'D-Pad ← (14)',
  'D-Pad → (15)',
];

const MOUSE_BTN_LABELS = ['Botão Esq.', 'Botão Meio', 'Botão Dir.', 'Botão Lateral 4', 'Botão Lateral 5'];

export function formatInputBinding(binding: InputBinding): string {
  switch (binding.kind) {
    case 'key':
      if (KEY_LABELS[binding.code]) return KEY_LABELS[binding.code];
      if (binding.code.startsWith('Key')) return `Tecla ${binding.code.slice(3)}`;
      if (binding.code.startsWith('Digit')) return `Tecla ${binding.code.slice(5)}`;
      if (binding.code.startsWith('Numpad')) return `Num ${binding.code.slice(6)}`;
      return binding.code;
    case 'mouse':
      return `Mouse · ${MOUSE_BTN_LABELS[binding.button] ?? `Botão ${binding.button}`}`;
    case 'gamepad_button':
      return `Controle · ${GAMEPAD_BTN_LABELS[binding.index] ?? `Botão ${binding.index}`}`;
    case 'gamepad_axis': {
      const axisName =
        binding.axis === 0 ? 'Analógico Esq. X' :
        binding.axis === 1 ? 'Analógico Esq. Y' :
        binding.axis === 2 ? 'Analógico Dir. X' :
        binding.axis === 3 ? 'Analógico Dir. Y' : `Eixo ${binding.axis}`;
      const dirSym = binding.axis === 1 || binding.axis === 3
        ? (binding.dir < 0 ? '↑' : '↓')
        : (binding.dir < 0 ? '←' : '→');
      return `Controle · ${axisName} ${dirSym}`;
    }
  }
}

export function bindingEquals(a: InputBinding, b: InputBinding): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'key' && b.kind === 'key') return a.code === b.code;
  if (a.kind === 'mouse' && b.kind === 'mouse') return a.button === b.button;
  if (a.kind === 'gamepad_button' && b.kind === 'gamepad_button') return a.index === b.index;
  if (a.kind === 'gamepad_axis' && b.kind === 'gamepad_axis') return a.axis === b.axis && a.dir === b.dir;
  return false;
}
