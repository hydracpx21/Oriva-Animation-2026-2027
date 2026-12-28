import { InternalLuauWasmModule, LuauState, Mutable } from 'luau-web';
import type {
  ExpressionWeights,
  LuauLogEntry,
  LuauScriptAsset,
  LuauScriptRunContext,
  Project,
  Vec3,
} from '../../types';
import type { BlueprintExecutionHost } from '../blueprint/BlueprintRunner';
import { engineEvents } from '../core/EventBus';

export interface LuauCompileCheckResult {
  valid: boolean;
  error?: string;
  line?: number;
}

export interface LuauDebugSnapshot {
  running: boolean;
  ready: boolean;
  clientVmActive: boolean;
  serverVmActive: boolean;
  activeScriptCount: number;
  errorCount: number;
  logs: LuauLogEntry[];
  scriptErrors: Record<string, string>;
}

interface CompiledScriptInstance {
  script: LuauScriptAsset;
  envTable: Record<string, any>;
  startFn?: (...args: any[]) => any;
  updateFn?: (...args: any[]) => any;
  fixedUpdateFn?: (...args: any[]) => any;
  onCollisionFn?: (...args: any[]) => any;
  onTriggerFn?: (...args: any[]) => any;
  onKeyDownFn?: (...args: any[]) => any;
  onDestroyFn?: (...args: any[]) => any;
  started: boolean;
  error: string | null;
  timers: Array<{ remaining: number; fn: (...args: any[]) => any }>;
}

type LogListener = (entry: LuauLogEntry) => void;

const MAX_LOGS = 200;
const MAX_REMOTE_QUEUE = 128;

function parseLuauErrorLine(msg: string): number | undefined {
  // Matches formats like `[string "Script.luau"]:12: ...` or `Script.luau:12: ...`
  const m = msg.match(/:(\d+):/);
  if (!m) return undefined;
  const line = Number(m[1]);
  return Number.isFinite(line) && line > 0 ? line : undefined;
}

function safeCloneJson(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  const t = typeof value;
  if (t === 'number' || t === 'string' || t === 'boolean') return value;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return String(value);
  }
}

/**
 * Compiles Luau source using the real official open-source Luau WASM compiler (luau-web).
 * Zero simulated syntax checks.
 */
export async function compileLuauScript(
  source: string,
  chunkName = 'script.luau',
): Promise<LuauCompileCheckResult> {
  let state: LuauState | null = null;
  try {
    state = await LuauState.createAsync({});
    const result = state.loadstring(source, chunkName, false);
    if (typeof result === 'string') {
      return { valid: false, error: result, line: parseLuauErrorLine(result) };
    }
    return { valid: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { valid: false, error: message, line: parseLuauErrorLine(message) };
  } finally {
    try {
      state?.destroy();
    } catch {
      // Already destroyed
    }
  }
}

/**
 * Official Luau Scripting Runtime for ORVIA ENGINE.
 * Powered by `luau-web` (real compiled open-source Luau C++ source in WebAssembly).
 * Provides:
 * - Isolated `server` and `client` Luau VMs (strict client-server separation).
 * - Sandboxed APIs with no direct DOM/JS/network exposure.
 * - Full real-time control of transforms, physics, cameras, lights, materials, particles, AI, audio, animations, and UI 2D.
 * - Safe RemoteEvent messaging between Client and Server VMs.
 */
export class LuauRuntime {
  private serverVm: LuauState | null = null;
  private clientVm: LuauState | null = null;
  private instances = new Map<string, CompiledScriptInstance>();
  private serverRemoteHandlers = new Map<string, Array<(...args: any[]) => any>>();
  private clientRemoteHandlers = new Map<string, Array<(...args: any[]) => any>>();
  private customEventHandlers = new Map<string, Array<(...args: any[]) => any>>();
  private pendingToServer: Array<{ name: string; payload: unknown }> = [];
  private pendingToClient: Array<{ name: string; payload: unknown }> = [];
  private collisionQueue: Array<{ aId: string; bId: string; impulse: number }> = [];
  private triggerQueue: Array<{ aId: string; bId: string; type: 'enter' | 'stay' | 'exit' }> = [];
  private customEventQueue: Array<{ name: string; payload?: unknown }> = [];
  private logs: LuauLogEntry[] = [];
  private logListeners = new Set<LogListener>();
  private prevKeysDown = new Set<string>();
  private unsubscribes: Array<() => void> = [];
  private initPromise: Promise<void> | null = null;
  private initGeneration = 0;
  private isReady = false;
  private isBusy = false;
  private elapsedSec = 0;
  private fixedAccum = 0;
  private frameCounter = 0;
  private currentHost: BlueprintExecutionHost | null = null;
  private currentProject: Project | null = null;
  private activeLogContext: { id: string; name: string; runContext: LuauScriptRunContext } = {
    id: 'runtime',
    name: 'LuauVM',
    runContext: 'shared',
  };
  private logCounter = 0;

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

  subscribeLogs(listener: LogListener): () => void {
    this.logListeners.add(listener);
    return () => this.logListeners.delete(listener);
  }

  clearLogs() {
    this.logs = [];
  }

  private pushLog(
    scriptId: string,
    scriptName: string,
    runContext: LuauScriptRunContext,
    level: 'info' | 'warn' | 'error',
    message: string,
  ) {
    const entry: LuauLogEntry = {
      id: `log_${++this.logCounter}`,
      scriptId,
      scriptName,
      runContext,
      level,
      message,
      line: level === 'error' ? parseLuauErrorLine(message) : undefined,
      timestamp: Date.now(),
    };
    this.logs.push(entry);
    if (this.logs.length > MAX_LOGS) this.logs.shift();
    for (const l of this.logListeners) l(entry);
  }

  getDebugSnapshot(): LuauDebugSnapshot {
    const scriptErrors: Record<string, string> = {};
    let errorCount = 0;
    for (const inst of this.instances.values()) {
      if (inst.error) {
        scriptErrors[inst.script.id] = inst.error;
        errorCount++;
      }
    }
    return {
      running: this.isReady,
      ready: this.isReady,
      clientVmActive: Boolean(this.clientVm && !this.clientVm.destroyed),
      serverVmActive: Boolean(this.serverVm && !this.serverVm.destroyed),
      activeScriptCount: this.instances.size,
      errorCount,
      logs: [...this.logs],
      scriptErrors,
    };
  }

  reset() {
    this.initGeneration++;
    this.initPromise = null;
    this.isReady = false;
    this.isBusy = false;
    this.instances.clear();
    this.serverRemoteHandlers.clear();
    this.clientRemoteHandlers.clear();
    this.customEventHandlers.clear();
    this.pendingToServer = [];
    this.pendingToClient = [];
    this.collisionQueue = [];
    this.triggerQueue = [];
    this.customEventQueue = [];
    this.prevKeysDown.clear();
    this.elapsedSec = 0;
    this.fixedAccum = 0;
    this.frameCounter = 0;
    try { this.serverVm?.destroy(); } catch { /* noop */ }
    try { this.clientVm?.destroy(); } catch { /* noop */ }
    this.serverVm = null;
    this.clientVm = null;
  }

  dispose() {
    this.reset();
    this.unbindEvents();
    this.logListeners.clear();
  }

  private collectScripts(project: Project): LuauScriptAsset[] {
    const out: LuauScriptAsset[] = [];
    for (const sc of project.luauScripts ?? []) {
      if (sc.enabled) out.push(sc);
    }
    for (const obj of project.objects) {
      if (obj.visible === false) continue;
      for (const sc of obj.luauScripts ?? []) {
        if (sc.enabled) {
          out.push({ ...sc, targetObjectId: sc.targetObjectId ?? obj.id });
        }
      }
    }
    return out;
  }

  private makeObjectHandle(objectId: string) {
    const getProj = () => this.currentProject;
    const getHost = () => this.currentHost;
    const findObj = () => getProj()?.objects.find((o) => o.id === objectId || o.name === objectId) ?? null;

    const objMeta = findObj();
    const resolvedId = objMeta?.id ?? objectId;

    return Mutable({
      id: resolvedId,
      name: objMeta?.name ?? resolvedId,
      kind: objMeta?.kind ?? 'empty',
      GetPosition: () => {
        const p = getHost()?.getPosition(resolvedId) ?? [0, 0, 0];
        return { x: p[0], y: p[1], z: p[2] };
      },
      SetPosition: (x: number, y: number, z: number) => {
        getHost()?.setPosition(resolvedId, Number(x) || 0, Number(y) || 0, Number(z) || 0);
      },
      Move: (dx: number, dy: number, dz: number) => {
        getHost()?.move(resolvedId, Number(dx) || 0, Number(dy) || 0, Number(dz) || 0);
      },
      GetRotation: () => {
        const r = getHost()?.getRotation?.(resolvedId) ?? [0, 0, 0];
        return { x: r[0], y: r[1], z: r[2] };
      },
      SetRotation: (rx: number, ry: number, rz: number) => {
        getHost()?.setRotation(resolvedId, Number(rx) || 0, Number(ry) || 0, Number(rz) || 0);
      },
      Rotate: (dx: number, dy: number, dz: number) => {
        getHost()?.rotate(resolvedId, Number(dx) || 0, Number(dy) || 0, Number(dz) || 0);
      },
      GetScale: () => {
        const s = getHost()?.getScale?.(resolvedId) ?? [1, 1, 1];
        return { x: s[0], y: s[1], z: s[2] };
      },
      SetScale: (sx: number, sy: number, sz: number) => {
        getHost()?.setScale(resolvedId, Number(sx) || 1, Number(sy) || 1, Number(sz) || 1);
      },
      GetForward: () => {
        const f = getHost()?.getForwardVector?.(resolvedId) ?? [0, 0, -1];
        return { x: f[0], y: f[1], z: f[2] };
      },
      LookAt: (x: number, y: number, z: number) => {
        getHost()?.lookAt?.(resolvedId, [Number(x) || 0, Number(y) || 0, Number(z) || 0]);
      },
      SetVisible: (visible: boolean) => {
        getHost()?.setVisible(resolvedId, Boolean(visible));
      },
      ApplyImpulse: (vx: number, vy: number, vz: number) => {
        getHost()?.applyImpulse(resolvedId, Number(vx) || 0, Number(vy) || 0, Number(vz) || 0);
      },
      SetVelocity: (vx: number, vy: number, vz: number) => {
        getHost()?.setVelocity?.(resolvedId, Number(vx) || 0, Number(vy) || 0, Number(vz) || 0);
      },
      GetVelocity: () => {
        const v = getHost()?.getVelocity?.(resolvedId) ?? [0, 0, 0];
        return { x: v[0], y: v[1], z: v[2] };
      },
      MoveAndCollide: (dx: number, dy: number, dz: number, slide = true) => {
        const res = getHost()?.moveAndCollide?.(
          resolvedId,
          Number(dx) || 0,
          Number(dy) || 0,
          Number(dz) || 0,
          Boolean(slide),
        );
        if (!res) return { hit: false, otherId: '', grounded: false };
        return { hit: res.hit, otherId: res.otherId, grounded: res.grounded };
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
      SetAITarget: (targetId: string | null, speed?: number) => {
        getHost()?.setAITarget?.(resolvedId, targetId || null, speed);
      },
      SetExpression: (expr: string, weight: number) => {
        getHost()?.setExpression?.(resolvedId, expr as keyof ExpressionWeights, Number(weight) || 0);
      },
      SetActiveCamera: () => getHost()?.setActiveCamera?.(resolvedId),
      SetFOV: (fov: number) => getHost()?.setCameraFov?.(resolvedId, Number(fov) || 50),
      SetText: (text: string) => getHost()?.setUiText?.(resolvedId, String(text ?? '')),
      GetText: () => getHost()?.getUiText?.(resolvedId) ?? '',
      SetValue: (value: number) => getHost()?.setUiValue?.(resolvedId, Number(value) || 0),
      GetValue: () => getHost()?.getUiValue?.(resolvedId) ?? 0,
      SetUIVisible: (visible: boolean) => getHost()?.setUiVisible?.(resolvedId, Boolean(visible)),
    });
  }

  private buildSandboxEnv(runContext: LuauScriptRunContext, ownerScript?: LuauScriptAsset) {
    const getHost = () => this.currentHost;
    const getProj = () => this.currentProject;

    const remoteApi = {
      FireServer: (eventName: string, payload?: unknown) => {
        if (runContext === 'server') {
          this.pushLog(ownerScript?.id ?? 'vm', ownerScript?.name ?? 'Server', runContext, 'warn', 'FireServer ignorado dentro da VM Server.');
          return;
        }
        if (this.pendingToServer.length < MAX_REMOTE_QUEUE) {
          this.pendingToServer.push({ name: String(eventName), payload: safeCloneJson(payload) });
        }
      },
      OnServerEvent: (eventName: string, fn: (...args: any[]) => any) => {
        if (runContext === 'client') {
          this.pushLog(ownerScript?.id ?? 'vm', ownerScript?.name ?? 'Client', runContext, 'warn', 'OnServerEvent só pode ser registrado na VM Server.');
          return;
        }
        if (typeof fn !== 'function') return;
        const list = this.serverRemoteHandlers.get(eventName) ?? [];
        list.push(fn);
        this.serverRemoteHandlers.set(eventName, list);
      },
      FireClient: (eventName: string, payload?: unknown) => {
        if (runContext === 'client') {
          this.pushLog(ownerScript?.id ?? 'vm', ownerScript?.name ?? 'Client', runContext, 'warn', 'FireClient ignorado dentro da VM Client.');
          return;
        }
        if (this.pendingToClient.length < MAX_REMOTE_QUEUE) {
          this.pendingToClient.push({ name: String(eventName), payload: safeCloneJson(payload) });
        }
      },
      OnClientEvent: (eventName: string, fn: (...args: any[]) => any) => {
        if (runContext === 'server') {
          this.pushLog(ownerScript?.id ?? 'vm', ownerScript?.name ?? 'Server', runContext, 'warn', 'OnClientEvent só pode ser registrado na VM Client.');
          return;
        }
        if (typeof fn !== 'function') return;
        const list = this.clientRemoteHandlers.get(eventName) ?? [];
        list.push(fn);
        this.clientRemoteHandlers.set(eventName, list);
      },
    };

    const gameApi = {
      GetObject: (query: string) => {
        const host = getHost();
        const proj = getProj();
        if (!proj) return null;
        const direct = proj.objects.find((o) => o.id === query || o.name === query);
        if (direct) return this.makeObjectHandle(direct.id);
        const foundId = host?.findObject?.(query, false);
        return foundId ? this.makeObjectHandle(foundId) : null;
      },
      FindObjectByTag: (tag: string) => {
        const foundId = getHost()?.findObject?.(tag, true);
        return foundId ? this.makeObjectHandle(foundId) : null;
      },
      GetPlayer: () => {
        const pid = getHost()?.getPlayerId?.();
        return pid ? this.makeObjectHandle(pid) : null;
      },
      Spawn: (templateId: string, x = 0, y = 0, z = 0) => {
        const spawned = getHost()?.spawnObject?.(String(templateId), [Number(x) || 0, Number(y) || 0, Number(z) || 0]);
        return spawned ? this.makeObjectHandle(spawned) : null;
      },
      Destroy: (idOrName: string) => {
        getHost()?.destroyObject?.(String(idOrName));
      },
      EmitEvent: (eventName: string, payload?: unknown) => {
        this.customEventQueue.push({ name: String(eventName), payload: safeCloneJson(payload) });
      },
      OnEvent: (eventName: string, fn: (...args: any[]) => any) => {
        if (typeof fn !== 'function') return;
        const list = this.customEventHandlers.get(String(eventName)) ?? [];
        list.push(fn);
        this.customEventHandlers.set(String(eventName), list);
      },
    };

    const vector3Api = {
      new: (x = 0, y = 0, z = 0) => {
        const vx = Number(x) || 0;
        const vy = Number(y) || 0;
        const vz = Number(z) || 0;
        const mag = Math.hypot(vx, vy, vz);
        return {
          x: vx,
          y: vy,
          z: vz,
          magnitude: mag,
          distance: (other: { x?: number; y?: number; z?: number }) =>
            Math.hypot(vx - (Number(other?.x) || 0), vy - (Number(other?.y) || 0), vz - (Number(other?.z) || 0)),
          dot: (other: { x?: number; y?: number; z?: number }) =>
            vx * (Number(other?.x) || 0) + vy * (Number(other?.y) || 0) + vz * (Number(other?.z) || 0),
          lerp: (other: { x?: number; y?: number; z?: number }, t: number) => {
            const k = Number(t) || 0;
            return {
              x: vx + ((Number(other?.x) || 0) - vx) * k,
              y: vy + ((Number(other?.y) || 0) - vy) * k,
              z: vz + ((Number(other?.z) || 0) - vz) * k,
            };
          },
        };
      },
    };

    const timeTable = {
      deltaTime: 0.016,
      elapsed: this.elapsedSec,
      frame: this.frameCounter,
    };

    return {
      print: (...args: any[]) => {
        const ctx = this.activeLogContext;
        this.pushLog(ctx.id, ctx.name, ctx.runContext, 'info', args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join('\t'));
      },
      warn: (...args: any[]) => {
        const ctx = this.activeLogContext;
        this.pushLog(ctx.id, ctx.name, ctx.runContext, 'warn', args.map((a) => String(a)).join('\t'));
      },
      Orvia: { Remote: remoteApi, RunContext: runContext },
      game: gameApi,
      Vector3: vector3Api,
      Time: timeTable,
      Input: {
        IsKeyDown: (key: string) => {
          const h = getHost();
          if (!h) return false;
          if (h.isKeyDown(key)) return true;
          if (key.startsWith('Key')) return h.isKeyDown(key.slice(3).toLowerCase());
          if (key === 'Space') return h.isKeyDown(' ');
          return false;
        },
        GetMobileVector: () => {
          const m = getHost()?.getMobileInput?.();
          return m ? { x: m.joyX, y: m.joyY, vertical: m.vertical } : { x: 0, y: 0, vertical: 0 };
        },
      },
      Physics: {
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
            point: { x: hit.point[0], y: hit.point[1], z: hit.point[2] },
          };
        },
        GetTerrainHeight: (x: number, z: number) =>
          getHost()?.getTerrainHeightAt?.(Number(x) || 0, Number(z) || 0) ?? 0,
      },
      Camera: {
        GetActive: () => getHost()?.getActiveCameraId?.() ?? '',
        SetActive: (id: string) => getHost()?.setActiveCamera?.(String(id)),
        SetFOV: (id: string, fov: number) => getHost()?.setCameraFov?.(String(id), Number(fov) || 50),
        Shake: (intensity: number, duration: number) => getHost()?.cameraShake?.(Number(intensity) || 0.25, Number(duration) || 0.2),
      },
      Audio: {
        Play: (clipId: string, volume = 1, loop = false) =>
          getHost()?.playSound?.(String(clipId), { volume: Number(volume) || 1, loop: Boolean(loop) }),
        Stop: (clipId: string) => getHost()?.stopSound?.(String(clipId)),
        SetMasterVolume: (vol: number) => getHost()?.setMasterVolume?.(Number(vol) || 1),
      },
      Animation: {
        Play: (actionId: string, speed = 1, loop = true) =>
          getHost()?.playAnimation?.(String(actionId), { speed: Number(speed) || 1, loop: Boolean(loop) }),
        Stop: () => getHost()?.stopAnimation?.(),
        SetFrame: (actionId: string, frame: number) => getHost()?.setAnimationFrame?.(String(actionId), Number(frame) || 0),
        GetFrame: () => getHost()?.getAnimationFrame?.() ?? 0,
      },
      World: {
        SetFog: (enabled: boolean, color?: string, density?: number) =>
          getHost()?.setFog?.({ enabled: Boolean(enabled), color, density }),
        SetBloom: (enabled: boolean, strength?: number, threshold?: number) =>
          getHost()?.setPostBloom?.({ enabled: Boolean(enabled), strength, threshold }),
        SetExposure: (val: number) => getHost()?.setExposure?.(Number(val) || 1),
      },
      UI: {
        SetText: (id: string, text: string) => getHost()?.setUiText?.(String(id), String(text ?? '')),
        GetText: (id: string) => getHost()?.getUiText?.(String(id)) ?? '',
        SetValue: (id: string, val: number) => getHost()?.setUiValue?.(String(id), Number(val) || 0),
        GetValue: (id: string) => getHost()?.getUiValue?.(String(id)) ?? 0,
        SetVisible: (id: string, visible: boolean) => getHost()?.setUiVisible?.(String(id), Boolean(visible)),
      },
      task: {
        delay: (seconds: number, fn: (...args: any[]) => any) => {
          if (typeof fn !== 'function') return;
          const active = this.instances.get(this.activeLogContext.id);
          if (active) active.timers.push({ remaining: Math.max(0, Number(seconds) || 0), fn });
        },
      },
      script: ownerScript
        ? {
            id: ownerScript.id,
            name: ownerScript.name,
            runContext: ownerScript.runContext,
            objectId: ownerScript.targetObjectId,
            object: ownerScript.targetObjectId ? this.makeObjectHandle(ownerScript.targetObjectId) : null,
          }
        : null,
    };
  }

  private async initializeForProject(project: Project, generation: number) {
    const scripts = this.collectScripts(project);
    if (!scripts.length) {
      this.isReady = true;
      return;
    }

    // Redirect Luau WASM print/warn/error into the ORVIA Debugger Console.
    InternalLuauWasmModule.fprint = (...args: any[]) => {
      const ctx = this.activeLogContext;
      this.pushLog(ctx.id, ctx.name, ctx.runContext, 'info', args.map(String).join(' '));
    };
    InternalLuauWasmModule.fprintwarn = (...args: any[]) => {
      const ctx = this.activeLogContext;
      this.pushLog(ctx.id, ctx.name, ctx.runContext, 'warn', args.map(String).join(' '));
    };
    InternalLuauWasmModule.fprinterr = (...args: any[]) => {
      const ctx = this.activeLogContext;
      this.pushLog(ctx.id, ctx.name, ctx.runContext, 'error', args.map(String).join(' '));
    };

    const serverVm = await LuauState.createAsync({});
    const clientVm = await LuauState.createAsync({});

    if (generation !== this.initGeneration) {
      try { serverVm.destroy(); } catch { /* noop */ }
      try { clientVm.destroy(); } catch { /* noop */ }
      return;
    }

    this.serverVm = serverVm;
    this.clientVm = clientVm;

    for (const sc of scripts) {
      if (generation !== this.initGeneration) return;
      const vm = sc.runContext === 'server' ? serverVm : clientVm;
      const sandbox = this.buildSandboxEnv(sc.runContext, sc);
      const inst: CompiledScriptInstance = {
        script: sc,
        envTable: sandbox,
        started: false,
        error: null,
        timers: [],
      };
      this.instances.set(sc.id, inst);
      this.activeLogContext = { id: sc.id, name: sc.name, runContext: sc.runContext };

      try {
        // Expose isolated globals into VM for this script, wrap lifecycle capture in a closure
        for (const [k, v] of Object.entries(sandbox)) {
          vm.env.set(k, v, true);
        }
        const wrappedSource = `
local __orvia_exports = {}
do
${sc.source}
if type(Start) == "function" then __orvia_exports.Start = Start end
if type(Update) == "function" then __orvia_exports.Update = Update end
if type(FixedUpdate) == "function" then __orvia_exports.FixedUpdate = FixedUpdate end
if type(OnCollision) == "function" then __orvia_exports.OnCollision = OnCollision end
if type(OnTrigger) == "function" then __orvia_exports.OnTrigger = OnTrigger end
if type(OnKeyDown) == "function" then __orvia_exports.OnKeyDown = OnKeyDown end
if type(OnDestroy) == "function" then __orvia_exports.OnDestroy = OnDestroy end
end
return __orvia_exports
`;
        const chunk = vm.loadstring(wrappedSource, sc.name || 'script.luau', true);
        const res = await chunk();
        const exportsObj = Array.isArray(res) ? res[0] : res;
        if (exportsObj && typeof exportsObj === 'object') {
          const getExp = (key: string) =>
            typeof exportsObj.get === 'function' ? exportsObj.get(key) : exportsObj[key];
          inst.startFn = getExp('Start');
          inst.updateFn = getExp('Update');
          inst.fixedUpdateFn = getExp('FixedUpdate');
          inst.onCollisionFn = getExp('OnCollision');
          inst.onTriggerFn = getExp('OnTrigger');
          inst.onKeyDownFn = getExp('OnKeyDown');
          inst.onDestroyFn = getExp('OnDestroy');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        inst.error = msg;
        this.pushLog(sc.id, sc.name, sc.runContext, 'error', msg);
      }
    }

    this.isReady = true;
  }

  private async safeCall(inst: CompiledScriptInstance, fn: ((...args: any[]) => any) | undefined, args: any[]) {
    if (!fn || inst.error) return;
    const vm = inst.script.runContext === 'server' ? this.serverVm : this.clientVm;
    if (!vm || vm.destroyed) return;
    this.activeLogContext = { id: inst.script.id, name: inst.script.name, runContext: inst.script.runContext };
    // Keep Time & script bound to the running instance before invoking
    try {
      vm.env.set('script', inst.envTable.script, true);
      vm.env.set('Time', {
        deltaTime: inst.envTable.Time?.deltaTime ?? 0.016,
        elapsed: this.elapsedSec,
        frame: this.frameCounter,
      }, true);
      await fn(...args);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      inst.error = msg;
      this.pushLog(inst.script.id, inst.script.name, inst.script.runContext, 'error', msg);
    }
  }

  /**
   * Non-blocking per-frame step invoked during Play Mode (editor & standalone runtime).
   */
  stepProject(project: Project, dt: number, host: BlueprintExecutionHost) {
    this.currentProject = project;
    this.currentHost = host;
    const clampedDt = Math.max(0.0001, Math.min(0.1, dt));

    if (!this.isReady) {
      if (!this.initPromise) {
        const hasScripts = this.collectScripts(project).length > 0;
        if (!hasScripts) return;
        const gen = this.initGeneration;
        this.initPromise = this.initializeForProject(project, gen).catch((err) => {
          this.pushLog('runtime', 'LuauVM', 'shared', 'error', err instanceof Error ? err.message : String(err));
        });
      }
      return;
    }

    if (this.instances.size === 0 || this.isBusy) return;
    this.isBusy = true;
    this.elapsedSec += clampedDt;
    this.frameCounter++;
    this.fixedAccum += clampedDt;

    void this.runFrameAsync(clampedDt, host).finally(() => {
      this.isBusy = false;
    });
  }

  private async runFrameAsync(dt: number, host: BlueprintExecutionHost) {
    // 1. Run Start() once per script
    for (const inst of this.instances.values()) {
      if (!inst.started && !inst.error) {
        inst.started = true;
        inst.envTable.Time = { deltaTime: dt, elapsed: this.elapsedSec, frame: this.frameCounter };
        await this.safeCall(inst, inst.startFn, []);
      }
    }

    // 2. Deliver RemoteEvent Client <-> Server messages (isolated queues)
    if (this.pendingToServer.length) {
      const msgs = this.pendingToServer.splice(0, this.pendingToServer.length);
      for (const m of msgs) {
        const handlers = this.serverRemoteHandlers.get(m.name);
        if (handlers) {
          for (const h of handlers) {
            try { await h(m.payload); } catch (err) {
              this.pushLog('remote', `Remote:${m.name}`, 'server', 'error', err instanceof Error ? err.message : String(err));
            }
          }
        }
      }
    }
    if (this.pendingToClient.length) {
      const msgs = this.pendingToClient.splice(0, this.pendingToClient.length);
      for (const m of msgs) {
        const handlers = this.clientRemoteHandlers.get(m.name);
        if (handlers) {
          for (const h of handlers) {
            try { await h(m.payload); } catch (err) {
              this.pushLog('remote', `Remote:${m.name}`, 'client', 'error', err instanceof Error ? err.message : String(err));
            }
          }
        }
      }
    }

    // 3. Deliver custom events
    if (this.customEventQueue.length) {
      const events = this.customEventQueue.splice(0, this.customEventQueue.length);
      for (const ev of events) {
        const handlers = this.customEventHandlers.get(ev.name);
        if (handlers) {
          for (const h of handlers) {
            try { await h(ev.payload); } catch (err) {
              this.pushLog('event', `Event:${ev.name}`, 'shared', 'error', err instanceof Error ? err.message : String(err));
            }
          }
        }
      }
    }

    // 4. Deliver physics collisions & triggers
    if (this.collisionQueue.length) {
      const cols = this.collisionQueue.splice(0, this.collisionQueue.length);
      for (const ev of cols) {
        for (const inst of this.instances.values()) {
          if (!inst.onCollisionFn || inst.error) continue;
          const target = inst.script.targetObjectId;
          if (!target || target === ev.aId) {
            await this.safeCall(inst, inst.onCollisionFn, [ev.bId, ev.impulse]);
          } else if (target === ev.bId) {
            await this.safeCall(inst, inst.onCollisionFn, [ev.aId, ev.impulse]);
          }
        }
      }
    }
    if (this.triggerQueue.length) {
      const trigs = this.triggerQueue.splice(0, this.triggerQueue.length);
      for (const ev of trigs) {
        for (const inst of this.instances.values()) {
          if (!inst.onTriggerFn || inst.error) continue;
          const target = inst.script.targetObjectId;
          if (!target || target === ev.aId) {
            await this.safeCall(inst, inst.onTriggerFn, [ev.bId, ev.type]);
          } else if (target === ev.bId) {
            await this.safeCall(inst, inst.onTriggerFn, [ev.aId, ev.type]);
          }
        }
      }
    }

    // 5. Key-down edge detection
    const checkKeys = ['Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyF', 'KeyQ', 'KeyR', 'ShiftLeft', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
    for (const key of checkKeys) {
      const isDown = host.isKeyDown(key) || (key.startsWith('Key') && host.isKeyDown(key.slice(3).toLowerCase())) || (key === 'Space' && host.isKeyDown(' '));
      const wasDown = this.prevKeysDown.has(key);
      if (isDown && !wasDown) {
        this.prevKeysDown.add(key);
        for (const inst of this.instances.values()) {
          if (inst.onKeyDownFn && !inst.error) {
            await this.safeCall(inst, inst.onKeyDownFn, [key]);
          }
        }
      } else if (!isDown && wasDown) {
        this.prevKeysDown.delete(key);
      }
    }

    // 6. Advance task.delay timers
    for (const inst of this.instances.values()) {
      if (!inst.timers.length || inst.error) continue;
      for (let i = inst.timers.length - 1; i >= 0; i--) {
        inst.timers[i].remaining -= dt;
        if (inst.timers[i].remaining <= 0) {
          const timer = inst.timers.splice(i, 1)[0];
          await this.safeCall(inst, timer.fn, []);
        }
      }
    }

    // 7. FixedUpdate (60 Hz) & Update(dt)
    const runFixed = this.fixedAccum >= 1 / 60;
    if (runFixed) this.fixedAccum %= 1 / 60;
    for (const inst of this.instances.values()) {
      if (inst.error) continue;
      inst.envTable.Time = { deltaTime: dt, elapsed: this.elapsedSec, frame: this.frameCounter };
      if (runFixed && inst.fixedUpdateFn) {
        await this.safeCall(inst, inst.fixedUpdateFn, [1 / 60]);
      }
      if (inst.updateFn) {
        await this.safeCall(inst, inst.updateFn, [dt]);
      }
    }
  }
}
