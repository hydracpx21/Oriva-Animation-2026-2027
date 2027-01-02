/**
 * PRISM Script (PS) — Official Native Runtime for PRISM ENGINE.
 * Compiles `.ps` sources to custom JSON-serializable bytecode and executes them
 * inside isolated Client & Server stack-based VMs directly bound to the 2D/3D core.
 */

import type {
  ExpressionWeights,
  PrismScriptAsset,
  PrismScriptLogEntry,
  PrismScriptRunContext,
  Project,
  Vec3,
} from '../../types';
import type { BlueprintExecutionHost } from '../blueprint/BlueprintRunner';
import { engineEvents } from '../core/EventBus';
import { engineProfiler } from '../core/Profiler';
import { engineSystems, type QualityTier } from '../systems/SystemRegistry';
import { waterSystem } from '../render/WaterSystem';
import { vegetationSystem } from '../render/VegetationSystem';
import { globalIlluminationSystem } from '../render/GlobalIlluminationSystem';
import { worldStreamingSystem } from '../world/WorldStreamingSystem';
import { proceduralAnimationSystem } from '../anim/ProceduralAnimationSystem';
import { destructionSystem } from '../physics/DestructionSystem';
import { spatialAudioSystem, type ReverbPreset } from '../audio/SpatialAudioSystem';
import { resourceRuntimeEngine } from '../runtime/ResourceRuntimeEngine';
import { ALL_GODOT_NODES } from '../scene/godotNodesCatalog';
import { multiplayerSystem } from '../network/MultiplayerSystem';
import {
  consumeMouseLookDelta,
  getGamepadLookVector,
  getInputActionStrength,
  getInputAxis,
  getInputVector,
  isInputActionPressed,
  resolveInputMap,
} from '../input/inputMap';
import {
  compilePrismSource,
  disassembleModule,
  type CompiledModule,
} from './compiler';
import type { PsDiagnostic } from './tokens';
import {
  formatPsValue,
  isPsClosure,
  PrismScriptVM,
  PsRuntimeError,
  psTypeOf,
  type PsBreakpointHit,
  type PsClosure,
  type PsStackFrameInfo,
  type PsValue,
} from './vm';

export interface PsCompileCheckResult {
  valid: boolean;
  diagnostics: PsDiagnostic[];
  error?: string;
  line?: number;
  column?: number;
  durationMs: number;
  bytecodeBytes: number;
  instructionCount: number;
  constantCount: number;
  module: CompiledModule;
}

export interface PsWatchedVariable {
  name: string;
  type: string;
  value: string;
}

export interface PsScriptRuntimeInfo {
  id: string;
  name: string;
  runContext: PrismScriptRunContext;
  targetObjectId: string | null;
  started: boolean;
  error: string | null;
  errorLine?: number;
  hooks: string[];
  lastExecMs: number;
  totalExecMs: number;
  callCount: number;
  pendingTimers: number;
  instructionCount: number;
  bytecodeBytes: number;
  globals: PsWatchedVariable[];
}

export interface PsDebugSnapshot {
  running: boolean;
  paused: boolean;
  ready: boolean;
  clientVmActive: boolean;
  serverVmActive: boolean;
  activeScriptCount: number;
  errorCount: number;
  elapsedSec: number;
  frameCount: number;
  lastFrameMs: number;
  totalInstructions: number;
  totalBytecodeBytes: number;
  breakpoints: Record<string, number[]>;
  breakpointHit: PsBreakpointHit | null;
  callStack: PsStackFrameInfo[];
  scripts: PsScriptRuntimeInfo[];
  logs: PrismScriptLogEntry[];
  scriptErrors: Record<string, string>;
}

interface CompiledScriptInstance {
  script: PrismScriptAsset;
  module: CompiledModule;
  vm: PrismScriptVM;
  env: Map<string, PsValue>;
  exports: Record<string, PsValue>;
  startFn?: PsClosure;
  updateFn?: PsClosure;
  fixedUpdateFn?: PsClosure;
  onCollisionFn?: PsClosure;
  onTriggerFn?: PsClosure;
  onKeyDownFn?: PsClosure;
  onKeyUpFn?: PsClosure;
  onActionPressedFn?: PsClosure;
  onDestroyFn?: PsClosure;
  hooks: string[];
  started: boolean;
  error: string | null;
  errorLine?: number;
  lastExecMs: number;
  totalExecMs: number;
  callCount: number;
  timers: Array<{ id: number; remaining: number; cancelled: boolean; fn: (...args: any[]) => any }>;
}

type LogListener = (entry: PrismScriptLogEntry) => void;

const MAX_LOGS = 250;
const MAX_REMOTE_QUEUE = 128;
const HOOK_NAMES = [
  'Start',
  'Update',
  'FixedUpdate',
  'OnCollision',
  'OnTrigger',
  'OnKeyDown',
  'OnKeyUp',
  'OnActionPressed',
  'OnDestroy',
] as const;

export function normalizePsSource(source: string): string {
  return source.replace(/\r\n?/g, '\n');
}

export function compilePrismScript(source: string, moduleName = 'script.ps'): PsCompileCheckResult {
  const mod = compilePrismSource(normalizePsSource(source), moduleName);
  const firstErr = mod.diagnostics.find((d) => d.severity === 'error');
  return {
    valid: mod.valid,
    diagnostics: mod.diagnostics,
    error: firstErr ? `${moduleName}:${firstErr.line}:${firstErr.col}: ${firstErr.message}` : undefined,
    line: firstErr?.line,
    column: firstErr?.col,
    durationMs: mod.durationMs,
    bytecodeBytes: mod.bytecodeBytes,
    instructionCount: mod.instructionCount,
    constantCount: mod.constantCount,
    module: mod,
  };
}

export function disassemblePrismScript(source: string, moduleName = 'script.ps'): string[] {
  const mod = compilePrismSource(normalizePsSource(source), moduleName);
  return disassembleModule(mod);
}

function safeCloneJson(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  const t = typeof value;
  if (t === 'number' || t === 'string' || t === 'boolean') return value;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return formatPsValue(value);
  }
}

function readVecComponent(v: any, axis: 'x' | 'y' | 'z'): number {
  if (v && typeof v === 'object' && typeof v[axis] === 'number') return v[axis];
  const idx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  if (Array.isArray(v) && typeof v[idx] === 'number') return v[idx];
  return 0;
}

function isVecLike(v: any): boolean {
  if (!v || typeof v !== 'object') return false;
  if (Array.isArray(v)) return v.length >= 2 && typeof v[0] === 'number';
  return typeof v.x === 'number' && typeof v.y === 'number';
}

function parseVec3Args(a: any, b?: any, c?: any, fallback: [number, number, number] = [0, 0, 0]): [number, number, number] {
  if (a && typeof a === 'object') {
    if (typeof a.GetPosition === 'function') {
      const p = a.GetPosition();
      if (isVecLike(p)) return [readVecComponent(p, 'x'), readVecComponent(p, 'y'), readVecComponent(p, 'z')];
    }
    if (isVecLike(a)) return [readVecComponent(a, 'x'), readVecComponent(a, 'y'), readVecComponent(a, 'z')];
  }
  return [
    a === undefined ? fallback[0] : (Number(a) || 0),
    b === undefined ? fallback[1] : (Number(b) || 0),
    c === undefined ? fallback[2] : (Number(c) || 0),
  ];
}

function makeVector2(x = 0, y = 0) {
  const vx = Number(x) || 0;
  const vy = Number(y) || 0;
  const mag = Math.hypot(vx, vy);
  return {
    x: vx,
    y: vy,
    magnitude: mag,
    add: (other: any) => makeVector2(vx + readVecComponent(other, 'x'), vy + readVecComponent(other, 'y')),
    sub: (other: any) => makeVector2(vx - readVecComponent(other, 'x'), vy - readVecComponent(other, 'y')),
    mul: (s: any) =>
      typeof s === 'number'
        ? makeVector2(vx * s, vy * s)
        : makeVector2(vx * readVecComponent(s, 'x'), vy * readVecComponent(s, 'y')),
    normalized: () => (mag > 1e-6 ? makeVector2(vx / mag, vy / mag) : makeVector2(0, 0)),
    distance: (other: any) => Math.hypot(vx - readVecComponent(other, 'x'), vy - readVecComponent(other, 'y')),
    dot: (other: any) => vx * readVecComponent(other, 'x') + vy * readVecComponent(other, 'y'),
    lerp: (other: any, t: number) => {
      const k = Number(t) || 0;
      return makeVector2(vx + (readVecComponent(other, 'x') - vx) * k, vy + (readVecComponent(other, 'y') - vy) * k);
    },
  };
}

function makeVector3(x = 0, y = 0, z = 0) {
  const vx = Number(x) || 0;
  const vy = Number(y) || 0;
  const vz = Number(z) || 0;
  const mag = Math.hypot(vx, vy, vz);
  return {
    x: vx,
    y: vy,
    z: vz,
    magnitude: mag,
    add: (other: any) =>
      makeVector3(vx + readVecComponent(other, 'x'), vy + readVecComponent(other, 'y'), vz + readVecComponent(other, 'z')),
    sub: (other: any) =>
      makeVector3(vx - readVecComponent(other, 'x'), vy - readVecComponent(other, 'y'), vz - readVecComponent(other, 'z')),
    mul: (s: any) =>
      typeof s === 'number'
        ? makeVector3(vx * s, vy * s, vz * s)
        : makeVector3(vx * readVecComponent(s, 'x'), vy * readVecComponent(s, 'y'), vz * readVecComponent(s, 'z')),
    normalized: () => (mag > 1e-6 ? makeVector3(vx / mag, vy / mag, vz / mag) : makeVector3(0, 0, 0)),
    distance: (other: any) =>
      Math.hypot(vx - readVecComponent(other, 'x'), vy - readVecComponent(other, 'y'), vz - readVecComponent(other, 'z')),
    dot: (other: any) =>
      vx * readVecComponent(other, 'x') + vy * readVecComponent(other, 'y') + vz * readVecComponent(other, 'z'),
    cross: (other: any) => {
      const ox = readVecComponent(other, 'x');
      const oy = readVecComponent(other, 'y');
      const oz = readVecComponent(other, 'z');
      return makeVector3(vy * oz - vz * oy, vz * ox - vx * oz, vx * oy - vy * ox);
    },
    lerp: (other: any, t: number) => {
      const k = Number(t) || 0;
      return makeVector3(
        vx + (readVecComponent(other, 'x') - vx) * k,
        vy + (readVecComponent(other, 'y') - vy) * k,
        vz + (readVecComponent(other, 'z') - vz) * k,
      );
    },
  };
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = String(hex || '#ffffff').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  const n = parseInt(full, 16);
  if (!Number.isFinite(n)) return [255, 255, 255];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(Number(v) || 0)));
  return `#${((1 << 24) + (clamp(r) << 16) + (clamp(g) << 8) + clamp(b)).toString(16).slice(1)}`;
}

const SKIP_GLOBAL_NAMES = new Set([
  'print', 'warn', 'error', 'assert', 'typeof', 'len', 'range', 'str', 'num', 'bool',
  'keys', 'values', 'parseJson', 'toJson',
  'game', 'script', 'Input', 'Physics', 'Camera', 'Animation', 'Character', 'VFX',
  'Audio', 'World', 'UI', 'Time', 'Vector2', 'Vector3', 'Color', 'Math', 'Prism', 'task', 'Console',
  'AI', 'Net', 'Water', 'ProcAnim', 'Destruction', 'Vegetation', 'SpatialAudio', 'Streaming', 'GI', 'Profiler',
  ...HOOK_NAMES,
]);

export class PrismScriptRuntime {
  private clientVm: PrismScriptVM | null = null;
  private serverVm: PrismScriptVM | null = null;
  private instances = new Map<string, CompiledScriptInstance>();
  private scriptSignatures = new Map<string, string>();
  private modulesByName = new Map<string, CompiledModule>();
  private breakpoints = new Map<string, Set<number>>();
  private breakpointHit: PsBreakpointHit | null = null;
  private logs: PrismScriptLogEntry[] = [];
  private logListeners = new Set<LogListener>();
  private logCounter = 0;
  private timerCounter = 0;
  private isReady = false;
  private paused = false;
  private elapsedSec = 0;
  private fixedAccum = 0;
  private frameCounter = 0;
  private lastFrameMs = 0;
  private currentProject: Project | null = null;
  private currentHost: BlueprintExecutionHost | null = null;
  private timeObj = { deltaTime: 0.016, elapsed: 0, frame: 0, fps: 60 };

  private serverRemoteHandlers = new Map<string, Array<{ inst: CompiledScriptInstance; fn: (...args: any[]) => any }>>();
  private clientRemoteHandlers = new Map<string, Array<{ inst: CompiledScriptInstance; fn: (...args: any[]) => any }>>();
  private customEventHandlers = new Map<string, Array<{ inst: CompiledScriptInstance; fn: (...args: any[]) => any }>>();
  private pendingToServer: Array<{ name: string; payload: unknown }> = [];
  private pendingToClient: Array<{ name: string; payload: unknown }> = [];
  private collisionQueue: Array<{ aId: string; bId: string; impulse: number }> = [];
  private triggerQueue: Array<{ aId: string; bId: string; type: 'enter' | 'stay' | 'exit' }> = [];
  private customEventQueue: Array<{ name: string; payload?: unknown }> = [];

  private liveKeysDown = new Set<string>();
  private pendingKeyDowns: string[] = [];
  private pendingKeyUps: string[] = [];
  private prevActionsDown = new Set<string>();
  private keyDownListener: ((e: KeyboardEvent) => void) | null = null;
  private keyUpListener: ((e: KeyboardEvent) => void) | null = null;
  private unsubscribes: Array<() => void> = [];
  private netRpcUnsubs: Array<() => void> = [];

  constructor() {
    this.bindEngineEvents();
  }

  private bindEngineEvents() {
    this.unbindEvents();
    this.unsubscribes.push(
      engineEvents.on('collision', (ev) => {
        this.collisionQueue.push({ aId: ev.aId, bId: ev.bId, impulse: ev.impulse });
        if (this.collisionQueue.length > 64) this.collisionQueue.shift();
      }),
      engineEvents.on('trigger', (ev) => {
        this.triggerQueue.push({ aId: ev.aId, bId: ev.bId, type: ev.type ?? 'enter' });
        if (this.triggerQueue.length > 64) this.triggerQueue.shift();
      }),
      engineEvents.on('custom', (ev) => {
        this.customEventQueue.push({ name: ev.name, payload: ev.payload });
        if (this.customEventQueue.length > 64) this.customEventQueue.shift();
      }),
    );
  }

  private unbindEvents() {
    for (const u of this.unsubscribes) u();
    this.unsubscribes = [];
  }

  private attachKeyListeners() {
    if (typeof window === 'undefined' || this.keyDownListener) return;
    this.keyDownListener = (e: KeyboardEvent) => {
      const k = e.key === ' ' ? 'Space' : e.key;
      if (!this.liveKeysDown.has(k)) {
        this.pendingKeyDowns.push(k);
        if (e.code && e.code !== k) this.pendingKeyDowns.push(e.code);
      }
      this.liveKeysDown.add(k);
      if (e.code) this.liveKeysDown.add(e.code);
    };
    this.keyUpListener = (e: KeyboardEvent) => {
      const k = e.key === ' ' ? 'Space' : e.key;
      this.liveKeysDown.delete(k);
      if (e.code) this.liveKeysDown.delete(e.code);
      this.pendingKeyUps.push(k);
    };
    window.addEventListener('keydown', this.keyDownListener);
    window.addEventListener('keyup', this.keyUpListener);
  }

  private detachKeyListeners() {
    if (typeof window === 'undefined') return;
    if (this.keyDownListener) {
      window.removeEventListener('keydown', this.keyDownListener);
      this.keyDownListener = null;
    }
    if (this.keyUpListener) {
      window.removeEventListener('keyup', this.keyUpListener);
      this.keyUpListener = null;
    }
  }

  subscribeLogs(listener: LogListener): () => void {
    this.logListeners.add(listener);
    return () => this.logListeners.delete(listener);
  }

  clearLogs() {
    this.logs = [];
  }

  setPaused(paused: boolean) {
    this.paused = Boolean(paused);
    if (!paused) {
      this.breakpointHit = null;
      this.clientVm?.clearBreakpointHit();
      this.serverVm?.clearBreakpointHit();
    }
  }

  isPaused(): boolean {
    return this.paused;
  }

  toggleBreakpoint(moduleName: string, line: number): number[] {
    const set = this.breakpoints.get(moduleName) ?? new Set<number>();
    if (set.has(line)) set.delete(line);
    else set.add(line);
    if (set.size === 0) this.breakpoints.delete(moduleName);
    else this.breakpoints.set(moduleName, set);
    this.syncBreakpointsToVms();
    return [...(this.breakpoints.get(moduleName) ?? [])].sort((a, b) => a - b);
  }

  setBreakpoints(moduleName: string, lines: number[]) {
    const clean = lines.filter((l) => Number.isFinite(l) && l > 0);
    if (clean.length === 0) this.breakpoints.delete(moduleName);
    else this.breakpoints.set(moduleName, new Set(clean));
    this.syncBreakpointsToVms();
  }

  getBreakpoints(moduleName?: string): Record<string, number[]> {
    const out: Record<string, number[]> = {};
    if (moduleName) {
      const s = this.breakpoints.get(moduleName);
      if (s && s.size > 0) out[moduleName] = [...s].sort((a, b) => a - b);
      return out;
    }
    for (const [k, s] of this.breakpoints.entries()) {
      if (s.size > 0) out[k] = [...s].sort((a, b) => a - b);
    }
    return out;
  }

  private syncBreakpointsToVms() {
    this.clientVm?.setBreakpoints(this.breakpoints);
    this.serverVm?.setBreakpoints(this.breakpoints);
  }

  private pushLog(
    scriptId: string,
    scriptName: string,
    runContext: PrismScriptRunContext,
    level: 'info' | 'warn' | 'error',
    message: string,
    line?: number,
  ) {
    const entry: PrismScriptLogEntry = {
      id: `ps_log_${++this.logCounter}`,
      scriptId,
      scriptName,
      runContext,
      level,
      message,
      line,
      timestamp: Date.now(),
    };
    this.logs.push(entry);
    if (this.logs.length > MAX_LOGS) this.logs.shift();
    for (const l of this.logListeners) l(entry);

    if (level === 'error') {
      engineEvents.emit('ps:error', {
        scriptId,
        scriptName,
        runContext,
        error: message,
        line,
      });
    } else {
      engineEvents.emit('ps:log', {
        scriptId,
        scriptName,
        runContext,
        message,
        level,
        line,
      });
    }
  }

  private collectScripts(project: Project): PrismScriptAsset[] {
    const out: PrismScriptAsset[] = [];
    for (const sc of project.prismScripts ?? []) {
      if (sc.enabled) out.push(sc);
    }
    for (const obj of project.objects) {
      if (obj.visible === false) continue;
      for (const sc of obj.prismScripts ?? []) {
        if (sc.enabled) {
          out.push({ ...sc, targetObjectId: sc.targetObjectId ?? obj.id });
        }
      }
    }
    return out;
  }

  private resolveActiveInputMap() {
    const fromHost = this.currentHost?.getInputMap?.();
    if (Array.isArray(fromHost)) return resolveInputMap(fromHost);
    const fromProj = this.currentProject?.inputMap;
    if (Array.isArray(fromProj)) return resolveInputMap(fromProj);
    return [];
  }

  private makeObjectHandle(objectId: string) {
    const getProj = () => this.currentProject;
    const getHost = () => this.currentHost;
    const findObj = () => getProj()?.objects.find((o) => o.id === objectId || o.name === objectId) ?? null;
    const objMeta = findObj();
    const resolvedId = objMeta?.id ?? objectId;

    return {
      id: resolvedId,
      name: objMeta?.name ?? resolvedId,
      kind: objMeta?.kind ?? 'empty',
      GetName: () => findObj()?.name ?? resolvedId,
      GetKind: () => findObj()?.kind ?? 'empty',
      GetParent: () => {
        const pid = findObj()?.parentId;
        return pid ? this.makeObjectHandle(pid) : null;
      },
      GetChildren: () => {
        const proj = getProj();
        if (!proj) return [];
        return proj.objects.filter((o) => o.parentId === resolvedId).map((o) => this.makeObjectHandle(o.id));
      },
      HasTag: (tag: string) => Boolean(tag && findObj()?.tags?.includes(String(tag).trim())),
      Destroy: () => getHost()?.destroyObject?.(resolvedId),
      GetPosition: () => {
        const p = getHost()?.getPosition(resolvedId) ?? [0, 0, 0];
        return makeVector3(p[0], p[1], p[2]);
      },
      SetPosition: (x: any, y?: any, z?: any) => {
        const [px, py, pz] = parseVec3Args(x, y, z);
        getHost()?.setPosition(resolvedId, px, py, pz);
      },
      GetPosition2D: () => {
        const p = getHost()?.getPosition(resolvedId) ?? [0, 0, 0];
        return makeVector2(p[0], p[1]);
      },
      SetPosition2D: (x: any, y?: any) => {
        const cur = getHost()?.getPosition(resolvedId) ?? [0, 0, 0];
        const [px, py] = parseVec3Args(x, y, 0, [cur[0], cur[1], cur[2]]);
        getHost()?.setPosition(resolvedId, px, py, cur[2]);
      },
      Move: (dx: any, dy?: any, dz?: any) => {
        const [mx, my, mz] = parseVec3Args(dx, dy, dz);
        getHost()?.move(resolvedId, mx, my, mz);
      },
      GetRotation: () => {
        const r = getHost()?.getRotation?.(resolvedId) ?? [0, 0, 0];
        return makeVector3(r[0], r[1], r[2]);
      },
      SetRotation: (rx: any, ry?: any, rz?: any) => {
        const [ax, ay, az] = parseVec3Args(rx, ry, rz);
        getHost()?.setRotation(resolvedId, ax, ay, az);
      },
      Rotate: (dx: any, dy?: any, dz?: any) => {
        const [ax, ay, az] = parseVec3Args(dx, dy, dz);
        getHost()?.rotate(resolvedId, ax, ay, az);
      },
      GetScale: () => {
        const s = getHost()?.getScale?.(resolvedId) ?? [1, 1, 1];
        return makeVector3(s[0], s[1], s[2]);
      },
      SetScale: (sx: any, sy?: any, sz?: any) => {
        if (typeof sx === 'number' && sy === undefined && sz === undefined) {
          getHost()?.setScale(resolvedId, sx, sx, sx);
          return;
        }
        const [ax, ay, az] = parseVec3Args(sx, sy, sz, [1, 1, 1]);
        getHost()?.setScale(resolvedId, ax, ay, az);
      },
      GetForward: () => {
        const f = getHost()?.getForwardVector?.(resolvedId) ?? [0, 0, -1];
        return makeVector3(f[0], f[1], f[2]);
      },
      LookAt: (x: any, y?: any, z?: any) => {
        if (typeof x === 'string') {
          const found = this.currentProject?.objects.find((o) => o.id === x || o.name === x);
          const tid = found?.id ?? getHost()?.findObject?.(x) ?? x;
          const pos = getHost()?.getPosition(tid);
          if (pos) getHost()?.lookAt?.(resolvedId, pos);
          return;
        }
        const target = parseVec3Args(x, y, z);
        getHost()?.lookAt?.(resolvedId, target);
      },
      SetVisible: (visible: boolean) => getHost()?.setVisible(resolvedId, Boolean(visible)),
      ApplyImpulse: (vx: any, vy?: any, vz?: any) => {
        const [ix, iy, iz] = parseVec3Args(vx, vy, vz);
        getHost()?.applyImpulse(resolvedId, ix, iy, iz);
      },
      SetVelocity: (vx: any, vy?: any, vz?: any) => {
        const [ix, iy, iz] = parseVec3Args(vx, vy, vz);
        getHost()?.setVelocity?.(resolvedId, ix, iy, iz);
      },
      GetVelocity: () => {
        const v = getHost()?.getVelocity?.(resolvedId) ?? [0, 0, 0];
        return makeVector3(v[0], v[1], v[2]);
      },
      MoveAndCollide: (dx: any, dy?: any, dz?: any, slide = true) => {
        let mx = 0;
        let my = 0;
        let mz = 0;
        let useSlide = slide;
        if (isVecLike(dx)) {
          mx = readVecComponent(dx, 'x');
          my = readVecComponent(dx, 'y');
          mz = readVecComponent(dx, 'z');
          if (typeof dy === 'boolean') useSlide = dy;
        } else {
          mx = Number(dx) || 0;
          my = Number(dy) || 0;
          mz = Number(dz) || 0;
        }
        const res = getHost()?.moveAndCollide?.(resolvedId, mx, my, mz, Boolean(useSlide));
        return res
          ? { hit: res.hit, otherId: res.otherId, grounded: res.grounded, normal: makeVector3(res.normal[0], res.normal[1], res.normal[2]) }
          : { hit: false, otherId: '', grounded: false, normal: makeVector3(0, 1, 0) };
      },
      IsGrounded: () => Boolean(getHost()?.isGrounded?.(resolvedId)),
      IsColliding: (otherId?: string) => Boolean(getHost()?.isColliding?.(resolvedId, otherId)),
      SetPhysics: (props: Record<string, any>) => {
        if (!props || typeof props !== 'object') return;
        getHost()?.setPhysicsProps?.(resolvedId, {
          useGravity: typeof props.useGravity === 'boolean' ? props.useGravity : undefined,
          isStatic: typeof props.isStatic === 'boolean' ? props.isStatic : undefined,
          mass: typeof props.mass === 'number' ? props.mass : undefined,
          gravityScale: typeof props.gravityScale === 'number' ? props.gravityScale : undefined,
          lockRotation: typeof props.lockRotation === 'boolean' ? props.lockRotation : undefined,
        });
      },
      SetColor: (hex: string) => {
        if (typeof hex === 'string') getHost()?.setMaterialColor?.(resolvedId, hex);
      },
      SetMaterial: (props: Record<string, any>) => {
        if (props && typeof props === 'object') getHost()?.setMaterialProps?.(resolvedId, props);
      },
      SetLight: (props: Record<string, any>) => {
        if (props && typeof props === 'object') {
          getHost()?.setLight?.(resolvedId, {
            intensity: typeof props.intensity === 'number' ? props.intensity : undefined,
            color: typeof props.color === 'string' ? props.color : undefined,
          });
        }
      },
      SetParticles: (props: Record<string, any>) => {
        if (props && typeof props === 'object') getHost()?.controlParticles?.(resolvedId, props);
      },
      SetAIState: (state: string) => {
        if (typeof state === 'string') getHost()?.setAIState(resolvedId, state);
      },
      GetAIState: () => getHost()?.getAIState?.(resolvedId) ?? 'idle',
      SetAITarget: (targetId: string | null, speed?: number) =>
        getHost()?.setAITarget?.(resolvedId, targetId || null, speed),
      SetExpression: (expr: string, weight: number) =>
        getHost()?.setExpression?.(resolvedId, expr as keyof ExpressionWeights, Number(weight) || 0),
      PlayAnimation: (actionId: string, speed = 1, loop = true) =>
        getHost()?.playAnimation?.(String(actionId), { speed: Number(speed) || 1, loop: Boolean(loop) }),
      SetAnimatorFloat: (param: string, value: number) =>
        getHost()?.setAnimatorParam?.(resolvedId, String(param), Number(value) || 0),
      GetAnimatorFloat: (param: string) => Number(getHost()?.getAnimatorParam?.(resolvedId, String(param)) ?? 0),
      SetAnimatorInt: (param: string, value: number) =>
        getHost()?.setAnimatorParam?.(resolvedId, String(param), Math.round(Number(value) || 0)),
      GetAnimatorInt: (param: string) => Math.round(Number(getHost()?.getAnimatorParam?.(resolvedId, String(param)) ?? 0)),
      SetAnimatorBool: (param: string, value: boolean) =>
        getHost()?.setAnimatorParam?.(resolvedId, String(param), Boolean(value)),
      GetAnimatorBool: (param: string) => Boolean(getHost()?.getAnimatorParam?.(resolvedId, String(param))),
      SetAnimatorTrigger: (param: string) => getHost()?.setAnimatorTrigger?.(resolvedId, String(param)),
      ResetAnimatorTrigger: (param: string) => getHost()?.resetAnimatorTrigger?.(resolvedId, String(param)),
      GetAnimatorState: (layerIdx = 0) => getHost()?.getAnimatorState?.(resolvedId, Number(layerIdx) || 0) ?? '',
      SetBoneRotation: (bone: string, rx: number, ry: number, rz: number) =>
        getHost()?.setBonePose?.(resolvedId, String(bone), { rotation: [Number(rx) || 0, Number(ry) || 0, Number(rz) || 0] }),
      GetBoneRotation: (bone: string) => {
        const r = getHost()?.getBonePose?.(resolvedId, String(bone)) ?? [0, 0, 0];
        return makeVector3(r[0], r[1], r[2]);
      },
      SetBonePosition: (bone: string, px: number, py: number, pz: number) =>
        getHost()?.setBonePose?.(resolvedId, String(bone), { position: [Number(px) || 0, Number(py) || 0, Number(pz) || 0] }),
      SetBoneScale: (bone: string, sx: number, sy: number, sz: number) =>
        getHost()?.setBonePose?.(resolvedId, String(bone), { scale: [Number(sx) || 1, Number(sy) || 1, Number(sz) || 1] }),
      SetIKTarget: (constraint: string, x: number, y: number, z: number, weight = 1) =>
        getHost()?.setIKTarget?.(resolvedId, String(constraint), [Number(x) || 0, Number(y) || 0, Number(z) || 0], Number(weight), undefined, true),
      SetIKWeight: (constraint: string, weight: number) =>
        getHost()?.setIKTarget?.(resolvedId, String(constraint), undefined, Number(weight) || 0),
      SetLookAt: (x: number, y: number, z: number, weight = 1) =>
        getHost()?.setLookAtTarget?.(resolvedId, {
          targetPos: [Number(x) || 0, Number(y) || 0, Number(z) || 0],
          targetObjectId: null,
          weight: Number(weight) || 0,
          enabled: Number(weight) > 0,
        }),
      SetFingerPose: (side: string, pose: Record<string, any>) =>
        getHost()?.setFingerPose?.(resolvedId, String(side).toLowerCase().startsWith('l') ? 'left' : 'right', pose && typeof pose === 'object' ? pose : {}),
      SetFootGrounding: (enabled: boolean, weight?: number) =>
        getHost()?.setFootGrounding?.(resolvedId, Boolean(enabled), weight !== undefined ? Number(weight) : undefined),
      SetRootMotion: (enabled: boolean) => getHost()?.setRootMotion?.(resolvedId, Boolean(enabled)),
      SetActiveCamera: () => getHost()?.setActiveCamera?.(resolvedId),
      SetFOV: (fov: number) => getHost()?.setCameraFov?.(resolvedId, Number(fov) || 50),
      SetText: (text: string) => getHost()?.setUiText?.(resolvedId, String(text ?? '')),
      GetText: () => getHost()?.getUiText?.(resolvedId) ?? '',
      SetValue: (value: number) => getHost()?.setUiValue?.(resolvedId, Number(value) || 0),
      GetValue: () => getHost()?.getUiValue?.(resolvedId) ?? 0,
      SetUIVisible: (visible: boolean) => getHost()?.setUiVisible?.(resolvedId, Boolean(visible)),
    };
  }

  private createVm(runContext: PrismScriptRunContext): PrismScriptVM {
    const vm: PrismScriptVM = new PrismScriptVM({
      resolveModule: (_from: string, specifier: string): Record<string, unknown> | null => {
        const clean = specifier.replace(/^\.\//, '');
        const candidates = [clean, clean.endsWith('.ps') ? clean : `${clean}.ps`];
        for (const key of candidates) {
          const existing: Record<string, unknown> | null = vm.getModuleExports(key);
          if (existing) return existing;
          const mod = this.modulesByName.get(key);
          if (mod && mod.valid) {
            const res = vm.runModule(mod);
            return res.exports;
          }
        }
        return null;
      },
      onEvent: (eventName, handler) => {
        const active = this.findInstanceByActiveVm(vm);
        if (!active) return;
        const list = this.customEventHandlers.get(eventName) ?? [];
        list.push({ inst: active, fn: handler });
        this.customEventHandlers.set(eventName, list);
      },
      emitEvent: (eventName, args) => {
        this.customEventQueue.push({ name: eventName, payload: args[0] });
        if (this.customEventQueue.length > 64) this.customEventQueue.shift();
      },
      onBreakpointHit: (hit) => {
        this.breakpointHit = hit;
        this.paused = true;
        this.pushLog('debugger', hit.moduleName, runContext, 'warn', `Breakpoint atingido na linha ${hit.line}.`, hit.line);
      },
    });

    this.installStandardGlobals(vm, runContext);
    vm.setBreakpoints(this.breakpoints);
    return vm;
  }

  private findInstanceByActiveVm(vm: PrismScriptVM): CompiledScriptInstance | null {
    for (const inst of this.instances.values()) {
      if (inst.vm === vm) return inst;
    }
    return null;
  }

  private installStandardGlobals(vm: PrismScriptVM, runContext: PrismScriptRunContext) {
    const getHost = () => this.currentHost;
    const getProj = () => this.currentProject;

    const isKeyPressedNow = (key: string) => {
      const h = getHost();
      if (!h || typeof key !== 'string') return false;
      if (this.liveKeysDown.has(key) || h.isKeyDown(key)) return true;
      if (key.startsWith('Key')) return h.isKeyDown(key.slice(3).toLowerCase());
      if (key === 'Space') return h.isKeyDown(' ');
      return false;
    };

    const resolveTarget = (id?: string) => id ? String(id) : getHost()?.getPlayerId?.() || '';

    const remoteApi = {
      FireServer: (eventName: string, payload?: unknown) => {
        if (runContext === 'server') return;
        if (this.pendingToServer.length < MAX_REMOTE_QUEUE) {
          this.pendingToServer.push({ name: String(eventName), payload: safeCloneJson(payload) });
        }
      },
      OnServerEvent: (eventName: string, fn: PsValue) => {
        if (runContext === 'client') return;
        const cb = vm.toJsCallable(fn);
        if (!cb) return;
        const inst = this.findInstanceByActiveVm(vm);
        if (!inst) return;
        const list = this.serverRemoteHandlers.get(String(eventName)) ?? [];
        list.push({ inst, fn: cb });
        this.serverRemoteHandlers.set(String(eventName), list);
      },
      FireClient: (eventName: string, payload?: unknown) => {
        if (runContext === 'client') return;
        if (this.pendingToClient.length < MAX_REMOTE_QUEUE) {
          this.pendingToClient.push({ name: String(eventName), payload: safeCloneJson(payload) });
        }
      },
      OnClientEvent: (eventName: string, fn: PsValue) => {
        if (runContext === 'server') return;
        const cb = vm.toJsCallable(fn);
        if (!cb) return;
        const inst = this.findInstanceByActiveVm(vm);
        if (!inst) return;
        const list = this.clientRemoteHandlers.get(String(eventName)) ?? [];
        list.push({ inst, fn: cb });
        this.clientRemoteHandlers.set(String(eventName), list);
      },
    };

    vm.defineGlobal('game', {
      GetObject: (query: string) => {
        const proj = getProj();
        if (!proj) return null;
        const direct = proj.objects.find((o) => o.id === query || o.name === query);
        if (direct) return this.makeObjectHandle(direct.id);
        const foundId = getHost()?.findObject?.(String(query), false);
        return foundId ? this.makeObjectHandle(foundId) : null;
      },
      GetObjects: () => (getProj()?.objects ?? []).map((o) => this.makeObjectHandle(o.id)),
      GetObjectCount: () => getProj()?.objects.length ?? 0,
      GetEngineMode: () => (getProj()?.engineMode === '2d' ? '2d' : '3d'),
      FindObjectByTag: (tag: string) => {
        const foundId = getHost()?.findObject?.(String(tag), true);
        if (foundId) return this.makeObjectHandle(foundId);
        const direct = getProj()?.objects.find((o) => o.tags?.includes(String(tag)));
        return direct ? this.makeObjectHandle(direct.id) : null;
      },
      GetObjectsByTag: (tag: string) =>
        (getProj()?.objects ?? []).filter((o) => o.tags?.includes(String(tag))).map((o) => this.makeObjectHandle(o.id)),
      GetPlayer: () => {
        const pid = getHost()?.getPlayerId?.();
        return pid ? this.makeObjectHandle(pid) : null;
      },
      Spawn: (templateId: string, x = 0, y = 0, z = 0) => {
        const spawned = getHost()?.spawnObject?.(String(templateId), [Number(x) || 0, Number(y) || 0, Number(z) || 0]);
        return spawned ? this.makeObjectHandle(spawned) : null;
      },
      Destroy: (idOrName: string) => getHost()?.destroyObject?.(String(idOrName)),
      EmitEvent: (eventName: string, payload?: unknown) => {
        this.customEventQueue.push({ name: String(eventName), payload: safeCloneJson(payload) });
      },
      OnEvent: (eventName: string, fn: PsValue) => {
        const cb = vm.toJsCallable(fn);
        const inst = this.findInstanceByActiveVm(vm);
        if (!cb || !inst) return;
        const list = this.customEventHandlers.get(String(eventName)) ?? [];
        list.push({ inst, fn: cb });
        this.customEventHandlers.set(String(eventName), list);
      },
    }, true);

    vm.defineGlobal('Input', {
      IsKeyDown: isKeyPressedNow,
      IsActionPressed: (action: string) =>
        typeof window !== 'undefined'
          ? isInputActionPressed(String(action), this.resolveActiveInputMap(), this.liveKeysDown.size ? this.liveKeysDown : null)
          : false,
      GetActionStrength: (action: string) =>
        typeof window !== 'undefined'
          ? getInputActionStrength(String(action), this.resolveActiveInputMap(), this.liveKeysDown.size ? this.liveKeysDown : null)
          : 0,
      GetAxis: (neg: string, pos: string) =>
        typeof window !== 'undefined'
          ? getInputAxis(String(neg), String(pos), this.resolveActiveInputMap(), this.liveKeysDown.size ? this.liveKeysDown : null)
          : 0,
      GetVector: (negX: string, posX: string, negY: string, posY: string) => {
        if (typeof window === 'undefined') return makeVector2(0, 0);
        const v = getInputVector(String(negX), String(posX), String(negY), String(posY), this.resolveActiveInputMap(), this.liveKeysDown.size ? this.liveKeysDown : null);
        return makeVector2(v.x, v.y);
      },
      GetMouseDelta: () => {
        const d = typeof window !== 'undefined' ? consumeMouseLookDelta() : { x: 0, y: 0 };
        return makeVector2(d.x, d.y);
      },
      GetGamepadVector: (deadzone = 0.15) => {
        const v = typeof window !== 'undefined' ? getGamepadLookVector(Number(deadzone) || 0.15) : { x: 0, y: 0 };
        return makeVector2(v.x, v.y);
      },
      GetMobileVector: () => {
        const m = getHost()?.getMobileInput?.();
        return makeVector3(m?.joyX ?? 0, m?.joyY ?? 0, m?.vertical ?? 0);
      },
    }, true);

    vm.defineGlobal('Physics', {
      Raycast: (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist = 100, excludeId?: string) => {
        const hit = getHost()?.raycast?.(
          [Number(ox) || 0, Number(oy) || 0, Number(oz) || 0] as Vec3,
          [Number(dx) || 0, Number(dy) || -1, Number(dz) || 0] as Vec3,
          Number(maxDist) || 100,
          excludeId,
        );
        if (!hit) return null;
        return {
          bodyId: hit.bodyId,
          distance: hit.distance,
          point: makeVector3(hit.point[0], hit.point[1], hit.point[2]),
          normal: hit.normal ? makeVector3(hit.normal[0], hit.normal[1], hit.normal[2]) : makeVector3(0, 1, 0),
        };
      },
      GetTerrainHeight: (x: number, z: number) => getHost()?.getTerrainHeightAt?.(Number(x) || 0, Number(z) || 0) ?? 0,
      MoveAndCollide: (id: string, dx: number, dy: number, dz = 0, slide = true) =>
        getHost()?.moveAndCollide?.(String(id), Number(dx) || 0, Number(dy) || 0, Number(dz) || 0, Boolean(slide)) ?? { hit: false, otherId: '', grounded: false },
      ApplyImpulse: (id: string, vx: number, vy: number, vz: number) =>
        getHost()?.applyImpulse(String(id), Number(vx) || 0, Number(vy) || 0, Number(vz) || 0),
      SetVelocity: (id: string, vx: number, vy: number, vz: number) =>
        getHost()?.setVelocity?.(String(id), Number(vx) || 0, Number(vy) || 0, Number(vz) || 0),
      IsGrounded: (id: string) => Boolean(getHost()?.isGrounded?.(String(id))),
      IsColliding: (id: string, otherId?: string) => Boolean(getHost()?.isColliding?.(String(id), otherId)),
      SetProps: (id: string, props: Record<string, any>) => {
        if (props && typeof props === 'object') getHost()?.setPhysicsProps?.(String(id), props);
      },
    }, true);

    vm.defineGlobal('Camera', {
      GetActive: () => getHost()?.getActiveCameraId?.() ?? '',
      SetActive: (id: any) => {
        const cid = typeof id === 'object' && id?.id ? String(id.id) : String(id ?? '');
        getHost()?.setActiveCamera?.(cid);
      },
      SetFOV: (a: any, b?: any) => {
        if (b === undefined) {
          getHost()?.setCameraFov?.('', Number(a) || 50);
        } else {
          const cid = typeof a === 'object' && a?.id ? String(a.id) : String(a ?? '');
          getHost()?.setCameraFov?.(cid, Number(b) || 50);
        }
      },
      Shake: (intensity: number, duration: number) =>
        getHost()?.cameraShake?.(Number(intensity) || 0.25, Number(duration) || 0.2),
      GetPosition: (id?: any) => {
        const cid = typeof id === 'object' && id?.id ? String(id.id) : (typeof id === 'string' ? id : undefined);
        const p = getHost()?.getCameraPosition?.(cid) ?? [0, 0, 0];
        return makeVector3(p[0], p[1], p[2]);
      },
      SetPosition: (a: any, b?: any, c?: any, d?: any) => {
        if (typeof a === 'string' || (a && typeof a === 'object' && typeof a.id === 'string' && !isVecLike(a))) {
          const cid = typeof a === 'object' ? String(a.id) : a;
          const [x, y, z] = parseVec3Args(b, c, d);
          getHost()?.setCameraPosition?.(cid, x, y, z);
        } else {
          const [x, y, z] = parseVec3Args(a, b, c);
          getHost()?.setCameraPosition?.(undefined, x, y, z);
        }
      },
      Move: (a: any, b?: any, c?: any, d?: any) => {
        if (typeof a === 'string' || (a && typeof a === 'object' && typeof a.id === 'string' && !isVecLike(a))) {
          const cid = typeof a === 'object' ? String(a.id) : a;
          const [dx, dy, dz] = parseVec3Args(b, c, d);
          getHost()?.moveCamera?.(cid, dx, dy, dz);
        } else {
          const [dx, dy, dz] = parseVec3Args(a, b, c);
          getHost()?.moveCamera?.(undefined, dx, dy, dz);
        }
      },
      GetRotation: (id?: any) => {
        const cid = typeof id === 'object' && id?.id ? String(id.id) : (typeof id === 'string' ? id : undefined);
        const r = getHost()?.getCameraRotation?.(cid) ?? [0, 0, 0];
        return makeVector3(r[0], r[1], r[2]);
      },
      SetRotation: (a: any, b?: any, c?: any, d?: any) => {
        if (typeof a === 'string' || (a && typeof a === 'object' && typeof a.id === 'string' && !isVecLike(a))) {
          const cid = typeof a === 'object' ? String(a.id) : a;
          const [rx, ry, rz] = parseVec3Args(b, c, d);
          getHost()?.setCameraRotation?.(cid, rx, ry, rz);
        } else {
          const [rx, ry, rz] = parseVec3Args(a, b, c);
          getHost()?.setCameraRotation?.(undefined, rx, ry, rz);
        }
      },
      Rotate: (a: any, b?: any, c?: any, d?: any) => {
        if (typeof a === 'string' || (a && typeof a === 'object' && typeof a.id === 'string' && !isVecLike(a))) {
          const cid = typeof a === 'object' ? String(a.id) : a;
          const [drx, dry, drz] = parseVec3Args(b, c, d);
          getHost()?.rotateCamera?.(cid, drx, dry, drz);
        } else {
          const [drx, dry, drz] = parseVec3Args(a, b, c);
          getHost()?.rotateCamera?.(undefined, drx, dry, drz);
        }
      },
      LookAt: (a: any, b?: any, c?: any, d?: any) => {
        const h = getHost();
        if (!h?.lookAtCamera) return;
        const proj = this.currentProject;
        if (typeof a === 'string') {
          const isCam = proj?.objects.some((o) => (o.id === a || o.name === a) && o.kind === 'camera');
          if (isCam && b !== undefined) {
            if (typeof b === 'string') {
              const pos = h.getPosition(resolveTarget(b));
              if (pos) h.lookAtCamera(a, pos);
            } else {
              h.lookAtCamera(a, parseVec3Args(b, c, d));
            }
          } else {
            const pos = h.getPosition(resolveTarget(a));
            if (pos) h.lookAtCamera(undefined, pos);
          }
          return;
        }
        if (a && typeof a === 'object' && typeof a.GetPosition === 'function' && b !== undefined) {
          const pos = typeof b === 'string' ? h.getPosition(resolveTarget(b)) : parseVec3Args(b, c, d);
          if (pos) h.lookAtCamera(String(a.id ?? ''), pos);
          return;
        }
        h.lookAtCamera(undefined, parseVec3Args(a, b, c));
      },
      GetForward: (id?: any) => {
        const cid = typeof id === 'object' && id?.id ? String(id.id) : (typeof id === 'string' ? id : undefined);
        const f = getHost()?.getCameraForward?.(cid) ?? [0, 0, -1];
        return makeVector3(f[0], f[1], f[2]);
      },
      GetRight: (id?: any) => {
        const cid = typeof id === 'object' && id?.id ? String(id.id) : (typeof id === 'string' ? id : undefined);
        const r = getHost()?.getCameraRight?.(cid) ?? [1, 0, 0];
        return makeVector3(r[0], r[1], r[2]);
      },
      Follow: (a: any, b?: any, c?: any, d?: any, e?: any) => {
        const h = getHost();
        if (!h?.followCameraTarget) return;
        const proj = this.currentProject;
        const resolveId = (v: any) => {
          if (v && typeof v === 'object' && typeof v.id === 'string') return String(v.id);
          return resolveTarget(typeof v === 'string' ? v : undefined);
        };
        const aName = a && typeof a === 'object' && typeof a.id === 'string' ? a.id : (typeof a === 'string' ? a : '');
        const aIsCam = Boolean(aName && proj?.objects.some((o) => (o.id === aName || o.name === aName) && o.kind === 'camera'));
        if (aIsCam && (typeof b === 'string' || (b && typeof b === 'object' && typeof b.id === 'string'))) {
          const tid = resolveId(b);
          const off = isVecLike(c) ? parseVec3Args(c) : ([0, 3, 6] as [number, number, number]);
          const smooth = typeof d === 'number' ? d : 8;
          const lookOff = isVecLike(e) ? parseVec3Args(e) : undefined;
          h.followCameraTarget(aName, tid, off, smooth, lookOff);
        } else {
          const tid = resolveId(a);
          const off = isVecLike(b) ? parseVec3Args(b) : ([0, 3, 6] as [number, number, number]);
          const smooth = typeof c === 'number' ? c : 8;
          const lookOff = isVecLike(d) ? parseVec3Args(d) : undefined;
          h.followCameraTarget(undefined, tid, off, smooth, lookOff);
        }
      },
    }, true);

    vm.defineGlobal('Animation', {
      Play: (actionId: string, speed = 1, loop = true) =>
        getHost()?.playAnimation?.(String(actionId), { speed: Number(speed) || 1, loop: Boolean(loop) }),
      Stop: () => getHost()?.stopAnimation?.(),
      SetFrame: (actionId: string, frame: number) => getHost()?.setAnimationFrame?.(String(actionId), Number(frame) || 0),
      GetFrame: () => getHost()?.getAnimationFrame?.() ?? 0,
      SetFloat: (targetId: string, param: string, value: number) =>
        getHost()?.setAnimatorParam?.(resolveTarget(targetId), String(param), Number(value) || 0),
      SetBool: (targetId: string, param: string, value: boolean) =>
        getHost()?.setAnimatorParam?.(resolveTarget(targetId), String(param), Boolean(value)),
      SetTrigger: (targetId: string, param: string) =>
        getHost()?.setAnimatorTrigger?.(resolveTarget(targetId), String(param)),
      ResetTrigger: (targetId: string, param: string) =>
        getHost()?.resetAnimatorTrigger?.(resolveTarget(targetId), String(param)),
      GetState: (targetId?: string, layer = 0) =>
        getHost()?.getAnimatorState?.(resolveTarget(targetId), Number(layer) || 0) ?? '',
      SetBoneRotation: (targetId: string, bone: string, rx: number, ry: number, rz: number) =>
        getHost()?.setBonePose?.(resolveTarget(targetId), String(bone), { rotation: [Number(rx) || 0, Number(ry) || 0, Number(rz) || 0] }),
      SetIKTarget: (targetId: string, constraint: string, x: number, y: number, z: number, weight = 1) =>
        getHost()?.setIKTarget?.(resolveTarget(targetId), String(constraint), [Number(x) || 0, Number(y) || 0, Number(z) || 0], Number(weight), undefined, true),
      SetLookAt: (targetId: string, x: number, y: number, z: number, weight = 1) =>
        getHost()?.setLookAtTarget?.(resolveTarget(targetId), {
          targetPos: [Number(x) || 0, Number(y) || 0, Number(z) || 0],
          targetObjectId: null,
          weight: Number(weight) || 0,
          enabled: Number(weight) > 0,
        }),
    }, true);

    vm.defineGlobal('Character', {
      GetPlayer: () => {
        const pid = getHost()?.getPlayerId?.();
        return pid ? this.makeObjectHandle(pid) : null;
      },
      Configure: (id: string, speed?: number, jumpForce?: number) =>
        getHost()?.setPlayerController?.(resolveTarget(id), speed, jumpForce),
      Move: (id: any, dx: any, dy?: any, dz?: any, slide = true) => {
        const tid = typeof id === 'object' && id?.id ? String(id.id) : resolveTarget(typeof id === 'string' ? id : undefined);
        let mx = 0;
        let my = 0;
        let mz = 0;
        let useSlide = slide;
        if (isVecLike(dx)) {
          mx = readVecComponent(dx, 'x');
          my = readVecComponent(dx, 'y');
          mz = readVecComponent(dx, 'z');
          if (typeof dy === 'boolean') useSlide = dy;
        } else {
          mx = Number(dx) || 0;
          my = Number(dy) || 0;
          mz = Number(dz) || 0;
        }
        const res = getHost()?.moveAndCollide?.(tid, mx, my, mz, Boolean(useSlide));
        return res
          ? { hit: res.hit, otherId: res.otherId, grounded: res.grounded, normal: makeVector3(res.normal[0], res.normal[1], res.normal[2]) }
          : { hit: false, otherId: '', grounded: false, normal: makeVector3(0, 1, 0) };
      },
      Jump: (id: any, force = 6.5) => {
        const h = getHost();
        const tid = typeof id === 'object' && id?.id ? String(id.id) : resolveTarget(typeof id === 'string' ? id : undefined);
        if (!h || !tid) return false;
        if (h.isGrounded && !h.isGrounded(tid)) return false;
        const cur = h.getVelocity?.(tid) ?? [0, 0, 0];
        h.setVelocity?.(tid, cur[0], Number(force) || 6.5, cur[2]);
        return true;
      },
      IsGrounded: (id: any) => {
        const tid = typeof id === 'object' && id?.id ? String(id.id) : resolveTarget(typeof id === 'string' ? id : undefined);
        return Boolean(getHost()?.isGrounded?.(tid));
      },
      GetVelocity: (id: any) => {
        const tid = typeof id === 'object' && id?.id ? String(id.id) : resolveTarget(typeof id === 'string' ? id : undefined);
        const v = getHost()?.getVelocity?.(tid) ?? [0, 0, 0];
        return makeVector3(v[0], v[1], v[2]);
      },
      SetVelocity: (id: any, vx: any, vy?: any, vz?: any) => {
        const tid = typeof id === 'object' && id?.id ? String(id.id) : resolveTarget(typeof id === 'string' ? id : undefined);
        const [ix, iy, iz] = parseVec3Args(vx, vy, vz);
        getHost()?.setVelocity?.(tid, ix, iy, iz);
      },
      SetExpression: (id: string, expr: string, weight: number) =>
        getHost()?.setExpression?.(resolveTarget(id), expr as keyof ExpressionWeights, Number(weight) || 0),
      SetFootGrounding: (id: string, enabled: boolean, weight?: number) =>
        getHost()?.setFootGrounding?.(resolveTarget(id), Boolean(enabled), weight),
      SetRootMotion: (id: string, enabled: boolean) =>
        getHost()?.setRootMotion?.(resolveTarget(id), Boolean(enabled)),
      SetFingerPose: (id: string, side: string, pose: Record<string, any>) =>
        getHost()?.setFingerPose?.(resolveTarget(id), String(side).toLowerCase().startsWith('l') ? 'left' : 'right', pose && typeof pose === 'object' ? pose : {}),
      SetLookAt: (id: string, x: number, y: number, z: number, weight = 1) =>
        getHost()?.setLookAtTarget?.(resolveTarget(id), {
          targetPos: [Number(x) || 0, Number(y) || 0, Number(z) || 0],
          targetObjectId: null,
          weight: Number(weight) || 0,
          enabled: Number(weight) > 0,
        }),
    }, true);

    vm.defineGlobal('VFX', {
      Burst: (id: string, count = 24, color?: string) =>
        getHost()?.controlParticles?.(String(id), { active: true, burst: Math.max(1, Math.round(Number(count) || 24)), color }),
      SetActive: (id: string, active: boolean) => getHost()?.controlParticles?.(String(id), { active: Boolean(active) }),
      SetRate: (id: string, rate: number) => getHost()?.controlParticles?.(String(id), { rate: Number(rate) || 0 }),
      SetColor: (id: string, hex: string) => getHost()?.controlParticles?.(String(id), { color: String(hex) }),
      SetPostFx: (patch: Record<string, any>) => {
        if (patch && typeof patch === 'object') getHost()?.setPostFx?.(patch);
      },
      SetBloom: (enabled: boolean, strength?: number, threshold?: number) =>
        getHost()?.setPostBloom?.({ enabled: Boolean(enabled), strength, threshold }),
      SetFog: (enabled: boolean, color?: string, density?: number) =>
        getHost()?.setFog?.({ enabled: Boolean(enabled), color, density }),
    }, true);

    vm.defineGlobal('Audio', {
      Play: (clipId: string, volume = 1, loop = false) =>
        getHost()?.playSound?.(String(clipId), { volume: Number(volume) || 1, loop: Boolean(loop) }),
      Stop: (clipId: string) => getHost()?.stopSound?.(String(clipId)),
      SetMasterVolume: (vol: number) => getHost()?.setMasterVolume?.(Number(vol) || 1),
    }, true);

    vm.defineGlobal('World', {
      SetFog: (enabled: boolean, color?: string, density?: number) =>
        getHost()?.setFog?.({ enabled: Boolean(enabled), color, density }),
      SetBloom: (enabled: boolean, strength?: number, threshold?: number) =>
        getHost()?.setPostBloom?.({ enabled: Boolean(enabled), strength, threshold }),
      SetExposure: (val: number) => getHost()?.setExposure?.(Number(val) || 1),
      SetPostFx: (patch: Record<string, any>) => {
        if (patch && typeof patch === 'object') getHost()?.setPostFx?.(patch);
      },
    }, true);

    vm.defineGlobal('UI', {
      SetText: (id: string, text: string) => getHost()?.setUiText?.(String(id), String(text ?? '')),
      GetText: (id: string) => getHost()?.getUiText?.(String(id)) ?? '',
      SetValue: (id: string, val: number) => getHost()?.setUiValue?.(String(id), Number(val) || 0),
      GetValue: (id: string) => getHost()?.getUiValue?.(String(id)) ?? 0,
      SetVisible: (id: string, visible: boolean) => getHost()?.setUiVisible?.(String(id), Boolean(visible)),
    }, true);

    vm.defineGlobal('AI', {
      SetState: (id: string, state: string) => getHost()?.setAIState?.(String(id), String(state)),
      GetState: (id: string) => getHost()?.getAIState?.(String(id)) ?? 'idle',
      SetTarget: (id: string, targetId: string | null, speed?: number) =>
        getHost()?.setAITarget?.(String(id), targetId ? String(targetId) : null, speed),
      GetMetrics: () => {
        const mod = engineSystems.get('ai');
        return mod ? mod.getMetrics() : {};
      },
    }, true);

    vm.defineGlobal('Net', {
      CreateRoom: (opts?: Record<string, unknown>) => multiplayerSystem.createAndJoinRoom(opts ?? {}),
      JoinRoom: (code: string, opts?: Record<string, unknown>) => multiplayerSystem.joinRoom(String(code), opts as any),
      LeaveRoom: () => multiplayerSystem.leave(),
      ListRooms: () => multiplayerSystem.listRooms(),
      GetRoomInfo: () => multiplayerSystem.getRoomInfo(),
      GetPlayers: () => multiplayerSystem.getAllPlayers(),
      GetRemotePlayers: (origin?: [number, number, number]) => multiplayerSystem.getRemotePlayers(origin),
      GetPlayerId: () => multiplayerSystem.getPlayerId(),
      SetLocalState: (patch: Record<string, unknown>) => {
        if (patch && typeof patch === 'object') multiplayerSystem.queueLocalState(patch as any);
      },
      SendRpc: (type: string, payload?: unknown) => multiplayerSystem.sendRpc(String(type), payload),
      OnEvent: (type: string, fn: PsValue) => {
        const cb = vm.toJsCallable(fn);
        if (!cb) return () => {};
        const unsub = multiplayerSystem.registerRpc(String(type), (fromId, payload, roomCode) => {
          try {
            cb(fromId, payload, roomCode);
          } catch (err) {
            this.pushLog('runtime', 'Net', runContext, 'error', err instanceof Error ? err.message : String(err));
          }
        });
        this.netRpcUnsubs.push(unsub);
        return unsub;
      },
      SyncEntity: (id: string, kind: string, state: Record<string, unknown>) =>
        multiplayerSystem.syncEntity(String(id), String(kind), state),
      GetEntities: () => multiplayerSystem.getReplicatedEntities(),
      GetMetrics: () => multiplayerSystem.getMetrics(),
      IsConnected: () => multiplayerSystem.getMetrics().connected,
    }, true);

    vm.defineGlobal('Water', {
      SampleHeight: (x: number, z: number) => waterSystem.sampleHeightAt(Number(x) || 0, Number(z) || 0),
      SampleNormal: (x: number, z: number) => waterSystem.sampleNormalAt(Number(x) || 0, Number(z) || 0),
      ComputeBuoyancy: (x: number, y: number, z: number, radius = 0.5, density = 0.65) =>
        waterSystem.computeBuoyancyForce([Number(x) || 0, Number(y) || 0, Number(z) || 0], Number(radius) || 0.5, Number(density) || 0.65),
      GetMetrics: () => waterSystem.getMetrics(),
    }, true);

    vm.defineGlobal('ProcAnim', {
      SolveTwoBone: (
        root: [number, number, number],
        target: [number, number, number],
        pole: [number, number, number],
        lenA: number,
        lenB: number,
      ) => proceduralAnimationSystem.solveTwoBone(root, target, pole, Number(lenA) || 1, Number(lenB) || 1),
      SolveFabrik: (points: Array<[number, number, number]>, target: [number, number, number], iterations?: number) =>
        proceduralAnimationSystem.solveFabrik(points, target, iterations),
      SolveCcd: (points: Array<[number, number, number]>, target: [number, number, number], iterations?: number) =>
        proceduralAnimationSystem.solveCcd(points, target, iterations),
      GetMetrics: () => proceduralAnimationSystem.getMetrics(),
    }, true);

    vm.defineGlobal('Destruction', {
      RepairAll: () => destructionSystem.repairAll(),
      ClearDebris: () => destructionSystem.clearDebris(),
      GetStates: () => destructionSystem.getStates(),
      GetMetrics: () => destructionSystem.getMetrics(),
    }, true);

    vm.defineGlobal('Vegetation', {
      GetMetrics: () => vegetationSystem.getMetrics(),
      SetEnabled: (enabled: boolean) => engineSystems.setEnabled('vegetation', Boolean(enabled)),
    }, true);

    vm.defineGlobal('SpatialAudio', {
      Start: () => spatialAudioSystem.start(),
      Stop: () => spatialAudioSystem.stop(),
      IsRunning: () => spatialAudioSystem.isRunning(),
      PlayPing: (x: number, y: number, z: number, freq = 440, dur = 0.25, vol = 0.35) =>
        spatialAudioSystem.playOneShot([Number(x) || 0, Number(y) || 0, Number(z) || 0], Number(freq) || 440, Number(dur) || 0.25, Number(vol) || 0.35),
      SetReverb: (preset: string) => spatialAudioSystem.setReverbPreset(preset as ReverbPreset),
      SetVolume: (vol: number) => spatialAudioSystem.setMasterVolume(Number(vol) || 0.8),
      GetMetrics: () => spatialAudioSystem.getMetrics(),
    }, true);

    vm.defineGlobal('Streaming', {
      GetChunks: () => worldStreamingSystem.getChunkList(),
      GetMetrics: () => worldStreamingSystem.getMetrics(),
    }, true);

    vm.defineGlobal('GI', {
      GetMetrics: () => globalIlluminationSystem.getMetrics(),
      SetEnabled: (enabled: boolean) => engineSystems.setEnabled('globalIllumination', Boolean(enabled)),
    }, true);

    vm.defineGlobal('Profiler', {
      Mark: (label: string) => engineProfiler.mark(String(label)),
      SetQualityTier: (tier: string) => engineSystems.setQualityTier(tier as QualityTier),
      GetSnapshot: () => engineProfiler.getSnapshot(),
      ExportJson: () => engineProfiler.exportJson(),
    }, true);

    vm.defineGlobal('Time', this.timeObj, true);
    vm.defineGlobal('Vector2', { new: makeVector2, zero: makeVector2(0, 0), one: makeVector2(1, 1) }, true);
    vm.defineGlobal('Vector3', { new: makeVector3, zero: makeVector3(0, 0, 0), one: makeVector3(1, 1, 1), up: makeVector3(0, 1, 0), forward: makeVector3(0, 0, -1) }, true);
    vm.defineGlobal('Color', {
      rgb: rgbToHex,
      hex: (h: string) => (String(h).startsWith('#') ? String(h) : `#${String(h)}`),
      lerp: (a: string, b: string, t: number) => {
        const k = Math.max(0, Math.min(1, Number(t) || 0));
        const [ar, ag, ab] = hexToRgb(a);
        const [br, bg, bb] = hexToRgb(b);
        return rgbToHex(ar + (br - ar) * k, ag + (bg - ag) * k, ab + (bb - ab) * k);
      },
    }, true);
    vm.defineGlobal('Math', {
      PI: Math.PI,
      abs: Math.abs,
      sin: Math.sin,
      cos: Math.cos,
      tan: Math.tan,
      atan2: Math.atan2,
      sqrt: Math.sqrt,
      pow: Math.pow,
      floor: Math.floor,
      ceil: Math.ceil,
      round: Math.round,
      min: Math.min,
      max: Math.max,
      clamp: (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x)),
      lerp: (a: number, b: number, t: number) => a + (b - a) * t,
      random: (min?: number, max?: number) => {
        if (min === undefined) return Math.random();
        if (max === undefined) return Math.random() * min;
        return min + Math.random() * (max - min);
      },
      deg: (rad: number) => (rad * 180) / Math.PI,
      rad: (deg: number) => (deg * Math.PI) / 180,
    }, true);
    vm.defineGlobal('Prism', { Remote: remoteApi, RunContext: runContext }, true);
    vm.defineGlobal('Console', {
      log: (...args: any[]) => this.pushLog('runtime', 'Console', runContext, 'info', args.map((a) => formatPsValue(a)).join('\t')),
      warn: (...args: any[]) => this.pushLog('runtime', 'Console', runContext, 'warn', args.map((a) => formatPsValue(a)).join('\t')),
      error: (...args: any[]) => this.pushLog('runtime', 'Console', runContext, 'error', args.map((a) => formatPsValue(a)).join('\t')),
    }, true);

    // Core stdlib builtins
    vm.defineGlobal('print', (...args: any[]) => {
      this.pushLog('runtime', 'PS', runContext, 'info', args.map((a) => formatPsValue(a)).join('\t'));
    }, true);
    vm.defineGlobal('warn', (...args: any[]) => {
      this.pushLog('runtime', 'PS', runContext, 'warn', args.map((a) => formatPsValue(a)).join('\t'));
    }, true);
    vm.defineGlobal('error', (...args: any[]) => {
      this.pushLog('runtime', 'PS', runContext, 'error', args.map((a) => formatPsValue(a)).join('\t'));
    }, true);
    vm.defineGlobal('assert', (cond: any, msg = 'Asserção falhou.') => {
      if (!cond) throw new Error(String(msg));
    }, true);
    vm.defineGlobal('typeof', psTypeOf, true);
    vm.defineGlobal('len', (v: any) => {
      if (v === null || v === undefined) return 0;
      if (typeof v === 'string' || Array.isArray(v)) return v.length;
      if (typeof v === 'object') return Object.keys(v).length;
      return 0;
    }, true);
    vm.defineGlobal('range', (start: number, end?: number, step = 1) => {
      const s = end === undefined ? 0 : Number(start) || 0;
      const e = end === undefined ? Number(start) || 0 : Number(end) || 0;
      const st = step === 0 ? 1 : Number(step) || 1;
      const out: number[] = [];
      if (st > 0) for (let i = s; i < e && out.length < 10_000; i += st) out.push(i);
      else for (let i = s; i > e && out.length < 10_000; i += st) out.push(i);
      return out;
    }, true);
    vm.defineGlobal('str', (v: any) => formatPsValue(v), true);
    vm.defineGlobal('num', (v: any, fb = 0) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : fb;
    }, true);
    vm.defineGlobal('bool', (v: any) => Boolean(v), true);
    vm.defineGlobal('keys', (v: any) => (v && typeof v === 'object' ? Object.keys(v) : []), true);
    vm.defineGlobal('values', (v: any) => (v && typeof v === 'object' ? Object.values(v) : []), true);
    vm.defineGlobal('parseJson', (text: string) => JSON.parse(String(text)), true);
    vm.defineGlobal('toJson', (v: any) => JSON.stringify(v), true);
    vm.defineGlobal('Resources', {
      Count: () => ALL_GODOT_NODES.length,
      List: (domain?: string) => {
        const d = domain ? String(domain).trim().toLowerCase() : '';
        return ALL_GODOT_NODES
          .filter((n) => !d || (n.domain || 'core').toLowerCase() === d)
          .map((n) => n.className);
      },
      Get: (target: string, key: string) =>
        resourceRuntimeEngine.getProperty(this.currentProject, String(target), String(key)),
      Set: (target: string, key: string, value: string | number | boolean) =>
        resourceRuntimeEngine.setProperty(this.currentProject, String(target), String(key), value),
      Trigger: (target: string, action = 'pulse', payload?: number) =>
        resourceRuntimeEngine.trigger(this.currentProject, String(target), String(action), typeof payload === 'number' ? payload : undefined),
      GetState: (targetId: string) => resourceRuntimeEngine.getState(String(targetId)) ?? null,
      Reset: () => resourceRuntimeEngine.reset(),
      GetMetrics: () => resourceRuntimeEngine.getMetrics(),
      SnapToGrid: (x: number, y: number, z: number, cellSize = 1) =>
        resourceRuntimeEngine.snapToGrid([Number(x) || 0, Number(y) || 0, Number(z) || 0], Number(cellSize) || 1),
      MeasureDistance: (x1: number, y1: number, z1: number, x2: number, y2: number, z2: number) =>
        resourceRuntimeEngine.measureDistance(
          [Number(x1) || 0, Number(y1) || 0, Number(z1) || 0],
          [Number(x2) || 0, Number(y2) || 0, Number(z2) || 0],
        ),
    }, true);
  }

  private createScriptEnv(sc: PrismScriptAsset, vm: PrismScriptVM, getInst: () => CompiledScriptInstance): Map<string, PsValue> {
    const env = new Map<string, PsValue>();
    env.set('script', {
      id: sc.id,
      name: sc.name,
      runContext: sc.runContext,
      objectId: sc.targetObjectId,
      object: sc.targetObjectId ? this.makeObjectHandle(sc.targetObjectId) : null,
    });
    env.set('print', (...args: any[]) => {
      this.pushLog(sc.id, sc.name, sc.runContext, 'info', args.map((a) => formatPsValue(a)).join('\t'));
    });
    env.set('warn', (...args: any[]) => {
      this.pushLog(sc.id, sc.name, sc.runContext, 'warn', args.map((a) => formatPsValue(a)).join('\t'));
    });
    env.set('error', (...args: any[]) => {
      this.pushLog(sc.id, sc.name, sc.runContext, 'error', args.map((a) => formatPsValue(a)).join('\t'));
    });
    env.set('task', {
      delay: (seconds: number, fn: PsValue) => {
        const cb = vm.toJsCallable(fn, env);
        if (!cb) return null;
        const entry = {
          id: ++this.timerCounter,
          remaining: Math.max(0, Number(seconds) || 0),
          cancelled: false,
          fn: cb,
        };
        getInst().timers.push(entry);
        return { cancel: () => { entry.cancelled = true; } };
      },
    });
    return env;
  }

  private loadScript(sc: PrismScriptAsset, vm: PrismScriptVM): CompiledScriptInstance {
    const mod = compilePrismSource(normalizePsSource(sc.source), sc.name || `${sc.id}.ps`);
    this.modulesByName.set(mod.name, mod);

    let inst!: CompiledScriptInstance;
    const env = this.createScriptEnv(sc, vm, () => inst);
    inst = {
      script: sc,
      module: mod,
      vm,
      env,
      exports: {},
      hooks: [],
      started: false,
      error: null,
      lastExecMs: 0,
      totalExecMs: 0,
      callCount: 0,
      timers: [],
    };
    this.instances.set(sc.id, inst);

    if (!mod.valid) {
      const firstErr = mod.diagnostics.find((d) => d.severity === 'error');
      const msg = firstErr ? `${mod.name}:${firstErr.line}:${firstErr.col}: ${firstErr.message}` : 'Erro de compilação PS.';
      inst.error = msg;
      inst.errorLine = firstErr?.line;
      this.pushLog(sc.id, sc.name, sc.runContext, 'error', msg, firstErr?.line);
      return inst;
    }

    try {
      const res = vm.runModule(mod, env);
      inst.exports = res.exports;
      for (const h of HOOK_NAMES) {
        const val = env.get(h) ?? res.exports[h];
        if (isPsClosure(val)) {
          inst.hooks.push(h);
          if (h === 'Start') inst.startFn = val;
          else if (h === 'Update') inst.updateFn = val;
          else if (h === 'FixedUpdate') inst.fixedUpdateFn = val;
          else if (h === 'OnCollision') inst.onCollisionFn = val;
          else if (h === 'OnTrigger') inst.onTriggerFn = val;
          else if (h === 'OnKeyDown') inst.onKeyDownFn = val;
          else if (h === 'OnKeyUp') inst.onKeyUpFn = val;
          else if (h === 'OnActionPressed') inst.onActionPressedFn = val;
          else if (h === 'OnDestroy') inst.onDestroyFn = val;
        }
      }
    } catch (err) {
      this.recordError(inst, err);
    }

    return inst;
  }

  private recordError(inst: CompiledScriptInstance, err: unknown) {
    if (err instanceof PsRuntimeError) {
      const msg = err.format();
      inst.error = msg;
      inst.errorLine = err.line;
      this.pushLog(inst.script.id, inst.script.name, inst.script.runContext, 'error', msg, err.line);
      return;
    }
    const raw = err instanceof Error ? err.message : String(err);
    inst.error = raw;
    this.pushLog(inst.script.id, inst.script.name, inst.script.runContext, 'error', raw);
  }

  private invokeHook(inst: CompiledScriptInstance, fn: PsClosure | undefined, args: PsValue[] = []) {
    if (!fn || inst.error) return;
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      inst.vm.callClosure(fn, args, inst.env);
      inst.callCount++;
    } catch (err) {
      this.recordError(inst, err);
    } finally {
      const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
      inst.lastExecMs = elapsed;
      inst.totalExecMs += elapsed;
    }
  }

  private scriptSignature(sc: PrismScriptAsset): string {
    return `${sc.name}\0${sc.enabled ? 1 : 0}\0${sc.runContext}\0${sc.targetObjectId ?? ''}\0${sc.source}`;
  }

  private initProject(project: Project, host: BlueprintExecutionHost) {
    this.currentProject = project;
    this.currentHost = host;
    this.attachKeyListeners();

    const scripts = this.collectScripts(project);
    this.modulesByName.clear();
    this.scriptSignatures.clear();
    for (const sc of scripts) {
      const mod = compilePrismSource(normalizePsSource(sc.source), sc.name || `${sc.id}.ps`);
      this.modulesByName.set(mod.name, mod);
      this.scriptSignatures.set(sc.id, this.scriptSignature(sc));
    }

    const needsClient = scripts.some((s) => s.runContext !== 'server');
    const needsServer = scripts.some((s) => s.runContext === 'server' || s.runContext === 'shared');

    if (needsClient && !this.clientVm) this.clientVm = this.createVm('client');
    if (needsServer && !this.serverVm) this.serverVm = this.createVm('server');

    for (const sc of scripts) {
      if (sc.runContext === 'server') {
        if (this.serverVm) this.loadScript(sc, this.serverVm);
      } else {
        if (this.clientVm) this.loadScript(sc, this.clientVm);
      }
    }

    this.isReady = true;
  }

  syncProjectScripts(project: Project): void {
    this.currentProject = project;
    if (!this.isReady) return;
    const scripts = this.collectScripts(project);
    const activeIds = new Set(scripts.map((s) => s.id));
    let anyChanged = false;

    for (const id of [...this.instances.keys()]) {
      if (!activeIds.has(id)) {
        const prev = this.instances.get(id);
        if (prev) {
          if (prev.started && prev.onDestroyFn && !prev.error) {
            this.invokeHook(prev, prev.onDestroyFn);
          }
          this.pruneHandlers(prev);
        }
        this.instances.delete(id);
        this.scriptSignatures.delete(id);
        anyChanged = true;
      }
    }

    for (const sc of scripts) {
      const sig = this.scriptSignature(sc);
      if (this.scriptSignatures.get(sc.id) !== sig) {
        anyChanged = true;
        this.reloadScript(sc);
      }
    }

    if (anyChanged) {
      this.modulesByName.clear();
      for (const sc of scripts) {
        const existing = this.instances.get(sc.id);
        if (existing) {
          this.modulesByName.set(existing.module.name, existing.module);
        } else {
          const mod = compilePrismSource(normalizePsSource(sc.source), sc.name || `${sc.id}.ps`);
          this.modulesByName.set(mod.name, mod);
        }
      }
    }
  }

  stepProject(project: Project, dt: number, host: BlueprintExecutionHost) {
    this.currentProject = project;
    this.currentHost = host;
    const scripts = this.collectScripts(project);

    if (!this.isReady) {
      if (scripts.length === 0) return;
      this.initProject(project, host);
    } else {
      this.syncProjectScripts(project);
    }
    if (scripts.length === 0 || this.paused) return;

    const clampedDt = Math.max(0.0001, Math.min(0.1, dt));
    this.elapsedSec += clampedDt;
    this.frameCounter++;
    this.fixedAccum += clampedDt;
    this.runFrame(clampedDt);
  }

  stepSingleFrame(dt = 1 / 60): boolean {
    if (!this.isReady || this.instances.size === 0 || !this.currentHost) return false;
    const clampedDt = Math.max(0.0001, Math.min(0.1, dt));
    this.elapsedSec += clampedDt;
    this.frameCounter++;
    this.fixedAccum += clampedDt;
    this.runFrame(clampedDt);
    return true;
  }

  private runFrame(dt: number) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.timeObj.deltaTime = dt;
    this.timeObj.elapsed = this.elapsedSec;
    this.timeObj.frame = this.frameCounter;
    this.timeObj.fps = Math.round(1 / Math.max(0.001, dt));

    // 1) Start hooks
    for (const inst of this.instances.values()) {
      if (!inst.started && !inst.error) {
        inst.started = true;
        this.invokeHook(inst, inst.startFn);
      }
    }

    // 2) Flush remote queues (Client <-> Server)
    while (this.pendingToServer.length > 0) {
      const msg = this.pendingToServer.shift()!;
      const handlers = this.serverRemoteHandlers.get(msg.name) ?? [];
      for (const h of handlers) {
        try { h.fn(msg.payload); } catch (err) { this.recordError(h.inst, err); }
      }
    }
    while (this.pendingToClient.length > 0) {
      const msg = this.pendingToClient.shift()!;
      const handlers = this.clientRemoteHandlers.get(msg.name) ?? [];
      for (const h of handlers) {
        try { h.fn(msg.payload); } catch (err) { this.recordError(h.inst, err); }
      }
    }

    // 3) Flush custom events
    while (this.customEventQueue.length > 0) {
      const ev = this.customEventQueue.shift()!;
      const handlers = this.customEventHandlers.get(ev.name) ?? [];
      for (const h of handlers) {
        try { h.fn(ev.payload); } catch (err) { this.recordError(h.inst, err); }
      }
    }

    // 4) Flush collisions & triggers
    while (this.collisionQueue.length > 0) {
      const col = this.collisionQueue.shift()!;
      for (const inst of this.instances.values()) {
        if (!inst.onCollisionFn || inst.error) continue;
        const targetId = inst.script.targetObjectId;
        if (!targetId) {
          this.invokeHook(inst, inst.onCollisionFn, [col.aId, col.impulse, col.bId]);
        } else if (col.aId === targetId) {
          this.invokeHook(inst, inst.onCollisionFn, [col.bId, col.impulse]);
        } else if (col.bId === targetId) {
          this.invokeHook(inst, inst.onCollisionFn, [col.aId, col.impulse]);
        }
      }
    }
    while (this.triggerQueue.length > 0) {
      const tr = this.triggerQueue.shift()!;
      for (const inst of this.instances.values()) {
        if (!inst.onTriggerFn || inst.error) continue;
        const targetId = inst.script.targetObjectId;
        if (!targetId || tr.aId === targetId) {
          this.invokeHook(inst, inst.onTriggerFn, [tr.bId, tr.type]);
        } else if (tr.bId === targetId) {
          this.invokeHook(inst, inst.onTriggerFn, [tr.aId, tr.type]);
        }
      }
    }

    // 5) Keyboard & InputMap actions
    while (this.pendingKeyDowns.length > 0) {
      const k = this.pendingKeyDowns.shift()!;
      for (const inst of this.instances.values()) {
        if (inst.onKeyDownFn) this.invokeHook(inst, inst.onKeyDownFn, [k]);
      }
    }
    while (this.pendingKeyUps.length > 0) {
      const k = this.pendingKeyUps.shift()!;
      for (const inst of this.instances.values()) {
        if (inst.onKeyUpFn) this.invokeHook(inst, inst.onKeyUpFn, [k]);
      }
    }
    if (typeof window !== 'undefined') {
      const map = this.resolveActiveInputMap();
      for (const entry of map) {
        const down = isInputActionPressed(entry.name, map, this.liveKeysDown.size ? this.liveKeysDown : null);
        if (down && !this.prevActionsDown.has(entry.name)) {
          for (const inst of this.instances.values()) {
            if (inst.onActionPressedFn) this.invokeHook(inst, inst.onActionPressedFn, [entry.name]);
          }
        }
        if (down) this.prevActionsDown.add(entry.name);
        else this.prevActionsDown.delete(entry.name);
      }
    }

    // 6) FixedUpdate (60 Hz)
    const fixedStep = 1 / 60;
    let fixedSteps = 0;
    while (this.fixedAccum >= fixedStep && fixedSteps < 4) {
      this.fixedAccum -= fixedStep;
      fixedSteps++;
      for (const inst of this.instances.values()) {
        if (inst.fixedUpdateFn) this.invokeHook(inst, inst.fixedUpdateFn, [fixedStep]);
      }
    }

    // 7) Timers (task.delay)
    for (const inst of this.instances.values()) {
      if (inst.timers.length === 0) continue;
      const keep: typeof inst.timers = [];
      for (const timer of inst.timers) {
        if (timer.cancelled) continue;
        timer.remaining -= dt;
        if (timer.remaining <= 0) {
          try { timer.fn(); } catch (err) { this.recordError(inst, err); }
        } else {
          keep.push(timer);
        }
      }
      inst.timers = keep;
    }

    // 8) Update(dt)
    for (const inst of this.instances.values()) {
      if (inst.updateFn) this.invokeHook(inst, inst.updateFn, [dt]);
    }

    this.lastFrameMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  }

  reloadScript(script: PrismScriptAsset): boolean {
    if (!this.isReady) {
      const mod = compilePrismSource(normalizePsSource(script.source), script.name || `${script.id}.ps`);
      this.modulesByName.set(mod.name, mod);
      if (!mod.valid) {
        const firstErr = mod.diagnostics.find((d) => d.severity === 'error');
        const msg = firstErr ? `${mod.name}:${firstErr.line}:${firstErr.col}: ${firstErr.message}` : 'Erro de compilação PS.';
        this.pushLog(script.id, script.name, script.runContext, 'error', msg, firstErr?.line);
        return false;
      }
      return true;
    }
    const prev = this.instances.get(script.id);
    if (prev) {
      if (prev.started && prev.onDestroyFn && !prev.error) {
        this.invokeHook(prev, prev.onDestroyFn);
      }
      this.pruneHandlers(prev);
      this.instances.delete(script.id);
    }
    if (!script.enabled) {
      this.scriptSignatures.delete(script.id);
      return true;
    }

    this.scriptSignatures.set(script.id, this.scriptSignature(script));
    let vm = script.runContext === 'server' ? this.serverVm : this.clientVm;
    if (!vm) {
      vm = this.createVm(script.runContext === 'server' ? 'server' : 'client');
      if (script.runContext === 'server') this.serverVm = vm;
      else this.clientVm = vm;
    }
    const inst = this.loadScript(script, vm);
    if (!inst.error) {
      this.pushLog(script.id, script.name, script.runContext, 'info', 'Script recarregado (hot-reload).');
    }
    return !inst.error;
  }

  private pruneHandlers(inst: CompiledScriptInstance) {
    const prune = (map: Map<string, Array<{ inst: CompiledScriptInstance; fn: (...args: any[]) => any }>>) => {
      for (const [k, list] of map.entries()) {
        const next = list.filter((h) => h.inst !== inst);
        if (next.length === 0) map.delete(k);
        else map.set(k, next);
      }
    };
    prune(this.serverRemoteHandlers);
    prune(this.clientRemoteHandlers);
    prune(this.customEventHandlers);
  }

  getBytecodeDisassembly(script: PrismScriptAsset): string[] {
    const active = this.instances.get(script.id);
    if (active) return disassembleModule(active.module);
    return disassemblePrismScript(script.source, script.name || `${script.id}.ps`);
  }

  getDebugSnapshot(): PsDebugSnapshot {
    const scriptErrors: Record<string, string> = {};
    const scripts: PsScriptRuntimeInfo[] = [];
    let errorCount = 0;
    let totalInstructions = 0;
    let totalBytecodeBytes = 0;

    for (const inst of this.instances.values()) {
      if (inst.error) {
        scriptErrors[inst.script.id] = inst.error;
        errorCount++;
      }
      totalInstructions += inst.module.instructionCount;
      totalBytecodeBytes += inst.module.bytecodeBytes;

      const globals: PsWatchedVariable[] = [];
      for (const [k, v] of inst.env.entries()) {
        if (SKIP_GLOBAL_NAMES.has(k) || isPsClosure(v)) continue;
        globals.push({ name: k, type: psTypeOf(v), value: formatPsValue(v) });
        if (globals.length >= 24) break;
      }

      scripts.push({
        id: inst.script.id,
        name: inst.script.name,
        runContext: inst.script.runContext,
        targetObjectId: inst.script.targetObjectId,
        started: inst.started,
        error: inst.error,
        errorLine: inst.errorLine,
        hooks: inst.hooks,
        lastExecMs: inst.lastExecMs,
        totalExecMs: inst.totalExecMs,
        callCount: inst.callCount,
        pendingTimers: inst.timers.filter((t) => !t.cancelled).length,
        instructionCount: inst.module.instructionCount,
        bytecodeBytes: inst.module.bytecodeBytes,
        globals,
      });
    }

    const activeHit = this.breakpointHit ?? this.clientVm?.getLastBreakpointHit() ?? this.serverVm?.getLastBreakpointHit() ?? null;

    return {
      running: this.isReady && !this.paused,
      paused: this.paused,
      ready: this.isReady,
      clientVmActive: Boolean(this.clientVm),
      serverVmActive: Boolean(this.serverVm),
      activeScriptCount: this.instances.size,
      errorCount,
      elapsedSec: this.elapsedSec,
      frameCount: this.frameCounter,
      lastFrameMs: this.lastFrameMs,
      totalInstructions,
      totalBytecodeBytes,
      breakpoints: this.getBreakpoints(),
      breakpointHit: activeHit,
      callStack: activeHit?.callStack ?? [],
      scripts,
      logs: [...this.logs],
      scriptErrors,
    };
  }

  shutdown() {
    for (const inst of this.instances.values()) {
      if (inst.started && inst.onDestroyFn && !inst.error) {
        this.invokeHook(inst, inst.onDestroyFn);
      }
    }
    this.reset();
  }

  reset() {
    this.isReady = false;
    this.paused = false;
    this.breakpointHit = null;
    this.instances.clear();
    this.scriptSignatures.clear();
    this.modulesByName.clear();
    this.serverRemoteHandlers.clear();
    this.clientRemoteHandlers.clear();
    this.customEventHandlers.clear();
    for (const unsub of this.netRpcUnsubs) unsub();
    this.netRpcUnsubs = [];
    this.pendingToServer = [];
    this.pendingToClient = [];
    this.collisionQueue = [];
    this.triggerQueue = [];
    this.customEventQueue = [];
    this.liveKeysDown.clear();
    this.pendingKeyDowns = [];
    this.pendingKeyUps = [];
    this.prevActionsDown.clear();
    this.elapsedSec = 0;
    this.fixedAccum = 0;
    this.frameCounter = 0;
    this.lastFrameMs = 0;
    this.clientVm = null;
    this.serverVm = null;
    this.detachKeyListeners();
  }

  dispose() {
    this.reset();
    this.unbindEvents();
    this.logListeners.clear();
  }
}
