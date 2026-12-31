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
  timeTable: { deltaTime: number; elapsed: number; frame: number };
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

const ISOLATED_RUNNER_LUA = `
return function(chunk, sandbox)
  local base = getfenv(1)
  local env = setmetatable({}, {
    __index = function(_, k)
      local v = sandbox[k]
      if v ~= nil then return v end
      return base[k]
    end
  })
  setfenv(chunk, env)
  chunk()
  local hooks = {}
  local names = {"Start", "Update", "FixedUpdate", "OnCollision", "OnTrigger", "OnKeyDown", "OnDestroy"}
  for _, n in ipairs(names) do
    local fn = rawget(env, n)
    if type(fn) == "function" then
      hooks[n] = fn
    end
  end
  return hooks
end
`;

function silenceLuauInteropWarnings() {
  try {
    InternalLuauWasmModule.options?.set('LUA_INTEROP_CORE_SILENCE_WARNINGS', true);
  } catch {
    // Ignore if module options are not initialized yet
  }
}

export function normalizeLuauSource(source: string): string {
  return source.replace(/\r\n?/g, '\n');
}

export function parseLuauErrorLine(msg: string): number | undefined {
  if (!msg) return undefined;
  const bracketed = msg.match(/\[string "[^"]*"\]:(\d+):/);
  if (bracketed) {
    const n = Number(bracketed[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  const colonMatch = msg.match(/:(\d+):/);
  if (!colonMatch) return undefined;
  const line = Number(colonMatch[1]);
  return Number.isFinite(line) && line > 0 ? line : undefined;
}

export function formatLuauErrorMessage(raw: string): string {
  const cleaned = raw.replace(/\[string "([^"]*)"\]:(\d+):/g, '$1:$2:').trim();
  return cleaned;
}

function isInternalInteropNoise(message: string): boolean {
  return (
    /still running while closing/i.test(message) ||
    /illegal state: lua globals key/i.test(message) ||
    /LUA_INTEROP_/i.test(message)
  );
}

function formatLuauPrintArg(value: unknown, depth = 0): string {
  if (value === null || value === undefined) return 'nil';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (depth >= 2) return '{...}';

  if (Array.isArray(value)) {
    return `[${value.map((v) => formatLuauPrintArg(v, depth + 1)).join(', ')}]`;
  }
  if (value instanceof Map) {
    const parts: string[] = [];
    for (const [k, v] of value.entries()) {
      if (typeof k === 'symbol') continue;
      parts.push(`${String(k)} = ${formatLuauPrintArg(v, depth + 1)}`);
      if (parts.length >= 16) {
        parts.push('...');
        break;
      }
    }
    return `{ ${parts.join(', ')} }`;
  }
  if (typeof value === 'object') {
    const anyVal = value as any;
    if (typeof anyVal.keys === 'function' && typeof anyVal.get === 'function') {
      try {
        const keys = anyVal.keys() as any[];
        const parts: string[] = [];
        for (const k of keys) {
          parts.push(`${String(k)} = ${formatLuauPrintArg(anyVal.get(k), depth + 1)}`);
          if (parts.length >= 16) {
            parts.push('...');
            break;
          }
        }
        return `{ ${parts.join(', ')} }`;
      } catch {
        return String(value);
      }
    }
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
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
 * Wraps object methods so both Luau colon calls (`obj:Method(a, b)`) and
 * dot calls (`obj.Method(a, b)`) receive arguments without `self` shifting parameters.
 */
function withColonSupport<T extends Record<string, any>>(obj: T, useMutable = false): T {
  const target: any = useMutable ? Mutable(obj) : obj;
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (typeof val === 'function') {
      const wrapped = (...args: any[]) => {
        if (args.length > 0 && args[0] === target) {
          return val(...args.slice(1));
        }
        return val(...args);
      };
      if (useMutable) {
        target.set(key, wrapped);
      } else {
        target[key] = wrapped;
      }
    }
  }
  return target;
}

// Shared serialized compiler state for fast real-time syntax checking via official Luau WASM.
let sharedCompilerState: LuauState | null = null;
let compileQueue: Promise<void> = Promise.resolve();

async function getCompilerState(): Promise<LuauState> {
  silenceLuauInteropWarnings();
  if (sharedCompilerState && !sharedCompilerState.destroyed) {
    return sharedCompilerState;
  }
  sharedCompilerState = await LuauState.createAsync({});
  silenceLuauInteropWarnings();
  return sharedCompilerState;
}

/**
 * Compiles Luau source using the real official open-source Luau WASM compiler (`luau-web`).
 * Zero simulated syntax checks. Serialized via a single reusable compiler VM so live checks
 * never leak WASM states or trigger interop shutdown warnings.
 */
export function compileLuauScript(
  source: string,
  chunkName = 'script.luau',
): Promise<LuauCompileCheckResult> {
  const normalized = normalizeLuauSource(source);
  const safeChunk = (chunkName || 'script.luau').trim() || 'script.luau';

  const run = async (): Promise<LuauCompileCheckResult> => {
    try {
      const state = await getCompilerState();
      const result = state.loadstring(normalized, safeChunk, false);
      if (typeof result === 'string') {
        const cleaned = formatLuauErrorMessage(result);
        return {
          valid: false,
          error: cleaned,
          line: parseLuauErrorLine(result) ?? parseLuauErrorLine(cleaned),
        };
      }
      return { valid: true };
    } catch (err) {
      // Reset compiler state on fatal WASM error so subsequent checks recover cleanly
      try {
        if (sharedCompilerState && !sharedCompilerState.destroyed) {
          sharedCompilerState.destroy();
        }
      } catch {
        // Ignore cleanup failure
      }
      sharedCompilerState = null;
      const raw = err instanceof Error ? err.message : String(err);
      const cleaned = formatLuauErrorMessage(raw);
      return {
        valid: false,
        error: cleaned,
        line: parseLuauErrorLine(raw) ?? parseLuauErrorLine(cleaned),
      };
    }
  };

  const task = compileQueue.then(run, run);
  compileQueue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

/**
 * Official Luau Scripting Runtime for PRISM ENGINE.
 * Powered by `luau-web` (real compiled open-source Luau C++ source in WebAssembly).
 */
export class LuauRuntime {
  private serverVm: LuauState | null = null;
  private clientVm: LuauState | null = null;
  private serverRunner: ((chunk: any, sandbox: any) => Promise<any>) | null = null;
  private clientRunner: ((chunk: any, sandbox: any) => Promise<any>) | null = null;
  private instances = new Map<string, CompiledScriptInstance>();
  private serverRemoteHandlers = new Map<string, Array<{ inst: CompiledScriptInstance; fn: (...args: any[]) => any }>>();
  private clientRemoteHandlers = new Map<string, Array<{ inst: CompiledScriptInstance; fn: (...args: any[]) => any }>>();
  private customEventHandlers = new Map<string, Array<{ inst: CompiledScriptInstance; fn: (...args: any[]) => any }>>();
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
    rawMessage: string,
  ) {
    const message = level === 'error' ? formatLuauErrorMessage(rawMessage) : rawMessage;
    const line = level === 'error' ? (parseLuauErrorLine(rawMessage) ?? parseLuauErrorLine(message)) : undefined;
    const entry: LuauLogEntry = {
      id: `log_${++this.logCounter}`,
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
      engineEvents.emit('luau:error', {
        scriptId,
        scriptName,
        runContext,
        error: message,
        line,
      });
    } else {
      engineEvents.emit('luau:log', {
        scriptId,
        scriptName,
        runContext,
        message,
        level,
        line,
      });
    }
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
    this.serverRunner = null;
    this.clientRunner = null;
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
    try {
      if (this.serverVm && !this.serverVm.destroyed) this.serverVm.destroy();
    } catch {
      /* noop */
    }
    try {
      if (this.clientVm && !this.clientVm.destroyed) this.clientVm.destroy();
    } catch {
      /* noop */
    }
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

    return withColonSupport(
      {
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
      },
      true,
    );
  }

  private buildSandboxEnv(
    runContext: LuauScriptRunContext,
    ownerScript: LuauScriptAsset,
    getInstance: () => CompiledScriptInstance,
  ) {
    const getHost = () => this.currentHost;
    const getProj = () => this.currentProject;

    const remoteApi = withColonSupport({
      FireServer: (eventName: string, payload?: unknown) => {
        if (runContext === 'server') {
          this.pushLog(
            ownerScript.id,
            ownerScript.name,
            runContext,
            'warn',
            'FireServer ignorado dentro da VM Server.',
          );
          return;
        }
        if (this.pendingToServer.length < MAX_REMOTE_QUEUE) {
          this.pendingToServer.push({ name: String(eventName), payload: safeCloneJson(payload) });
        }
      },
      OnServerEvent: (eventName: string, fn: (...args: any[]) => any) => {
        if (runContext === 'client') {
          this.pushLog(
            ownerScript.id,
            ownerScript.name,
            runContext,
            'warn',
            'OnServerEvent só pode ser registrado na VM Server.',
          );
          return;
        }
        if (typeof fn !== 'function') return;
        const list = this.serverRemoteHandlers.get(String(eventName)) ?? [];
        list.push({ inst: getInstance(), fn });
        this.serverRemoteHandlers.set(String(eventName), list);
      },
      FireClient: (eventName: string, payload?: unknown) => {
        if (runContext === 'client') {
          this.pushLog(
            ownerScript.id,
            ownerScript.name,
            runContext,
            'warn',
            'FireClient ignorado dentro da VM Client.',
          );
          return;
        }
        if (this.pendingToClient.length < MAX_REMOTE_QUEUE) {
          this.pendingToClient.push({ name: String(eventName), payload: safeCloneJson(payload) });
        }
      },
      OnClientEvent: (eventName: string, fn: (...args: any[]) => any) => {
        if (runContext === 'server') {
          this.pushLog(
            ownerScript.id,
            ownerScript.name,
            runContext,
            'warn',
            'OnClientEvent só pode ser registrado na VM Client.',
          );
          return;
        }
        if (typeof fn !== 'function') return;
        const list = this.clientRemoteHandlers.get(String(eventName)) ?? [];
        list.push({ inst: getInstance(), fn });
        this.clientRemoteHandlers.set(String(eventName), list);
      },
    });

    const gameApi = withColonSupport({
      GetObject: (query: string) => {
        const host = getHost();
        const proj = getProj();
        if (!proj) return null;
        const direct = proj.objects.find((o) => o.id === query || o.name === query);
        if (direct) return this.makeObjectHandle(direct.id);
        const foundId = host?.findObject?.(String(query), false);
        return foundId ? this.makeObjectHandle(foundId) : null;
      },
      FindObjectByTag: (tag: string) => {
        const foundId = getHost()?.findObject?.(String(tag), true);
        return foundId ? this.makeObjectHandle(foundId) : null;
      },
      GetPlayer: () => {
        const pid = getHost()?.getPlayerId?.();
        return pid ? this.makeObjectHandle(pid) : null;
      },
      Spawn: (templateId: string, x = 0, y = 0, z = 0) => {
        const spawned = getHost()?.spawnObject?.(String(templateId), [
          Number(x) || 0,
          Number(y) || 0,
          Number(z) || 0,
        ]);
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
        list.push({ inst: getInstance(), fn });
        this.customEventHandlers.set(String(eventName), list);
      },
    });

    const makeVector3 = (x = 0, y = 0, z = 0) => {
      const vx = Number(x) || 0;
      const vy = Number(y) || 0;
      const vz = Number(z) || 0;
      const mag = Math.hypot(vx, vy, vz);
      return withColonSupport({
        x: vx,
        y: vy,
        z: vz,
        magnitude: mag,
        distance: (other: any) => {
          const ox = typeof other?.get === 'function' ? other.get('x') : other?.x;
          const oy = typeof other?.get === 'function' ? other.get('y') : other?.y;
          const oz = typeof other?.get === 'function' ? other.get('z') : other?.z;
          return Math.hypot(vx - (Number(ox) || 0), vy - (Number(oy) || 0), vz - (Number(oz) || 0));
        },
        dot: (other: any) => {
          const ox = typeof other?.get === 'function' ? other.get('x') : other?.x;
          const oy = typeof other?.get === 'function' ? other.get('y') : other?.y;
          const oz = typeof other?.get === 'function' ? other.get('z') : other?.z;
          return vx * (Number(ox) || 0) + vy * (Number(oy) || 0) + vz * (Number(oz) || 0);
        },
        lerp: (other: any, t: number) => {
          const ox = typeof other?.get === 'function' ? other.get('x') : other?.x;
          const oy = typeof other?.get === 'function' ? other.get('y') : other?.y;
          const oz = typeof other?.get === 'function' ? other.get('z') : other?.z;
          const k = Number(t) || 0;
          return makeVector3(
            vx + ((Number(ox) || 0) - vx) * k,
            vy + ((Number(oy) || 0) - vy) * k,
            vz + ((Number(oz) || 0) - vz) * k,
          );
        },
      });
    };

    const vector3Api = withColonSupport({
      new: (x = 0, y = 0, z = 0) => makeVector3(x, y, z),
    });

    const timeTable = Mutable({
      deltaTime: 0.016,
      elapsed: this.elapsedSec,
      frame: this.frameCounter,
    });

    const inputApi = withColonSupport({
      IsKeyDown: (key: string) => {
        const h = getHost();
        if (!h || typeof key !== 'string') return false;
        if (h.isKeyDown(key)) return true;
        if (key.startsWith('Key')) return h.isKeyDown(key.slice(3).toLowerCase());
        if (key === 'Space') return h.isKeyDown(' ');
        return false;
      },
      GetMobileVector: () => {
        const m = getHost()?.getMobileInput?.();
        return m ? { x: m.joyX, y: m.joyY, vertical: m.vertical } : { x: 0, y: 0, vertical: 0 };
      },
    });

    const physicsApi = withColonSupport({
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
    });

    const cameraApi = withColonSupport({
      GetActive: () => getHost()?.getActiveCameraId?.() ?? '',
      SetActive: (id: string) => getHost()?.setActiveCamera?.(String(id)),
      SetFOV: (id: string, fov: number) => getHost()?.setCameraFov?.(String(id), Number(fov) || 50),
      Shake: (intensity: number, duration: number) =>
        getHost()?.cameraShake?.(Number(intensity) || 0.25, Number(duration) || 0.2),
    });

    const audioApi = withColonSupport({
      Play: (clipId: string, volume = 1, loop = false) =>
        getHost()?.playSound?.(String(clipId), { volume: Number(volume) || 1, loop: Boolean(loop) }),
      Stop: (clipId: string) => getHost()?.stopSound?.(String(clipId)),
      SetMasterVolume: (vol: number) => getHost()?.setMasterVolume?.(Number(vol) || 1),
    });

    const animationApi = withColonSupport({
      Play: (actionId: string, speed = 1, loop = true) =>
        getHost()?.playAnimation?.(String(actionId), { speed: Number(speed) || 1, loop: Boolean(loop) }),
      Stop: () => getHost()?.stopAnimation?.(),
      SetFrame: (actionId: string, frame: number) =>
        getHost()?.setAnimationFrame?.(String(actionId), Number(frame) || 0),
      GetFrame: () => getHost()?.getAnimationFrame?.() ?? 0,
    });

    const worldApi = withColonSupport({
      SetFog: (enabled: boolean, color?: string, density?: number) =>
        getHost()?.setFog?.({ enabled: Boolean(enabled), color, density }),
      SetBloom: (enabled: boolean, strength?: number, threshold?: number) =>
        getHost()?.setPostBloom?.({ enabled: Boolean(enabled), strength, threshold }),
      SetExposure: (val: number) => getHost()?.setExposure?.(Number(val) || 1),
    });

    const uiApi = withColonSupport({
      SetText: (id: string, text: string) => getHost()?.setUiText?.(String(id), String(text ?? '')),
      GetText: (id: string) => getHost()?.getUiText?.(String(id)) ?? '',
      SetValue: (id: string, val: number) => getHost()?.setUiValue?.(String(id), Number(val) || 0),
      GetValue: (id: string) => getHost()?.getUiValue?.(String(id)) ?? 0,
      SetVisible: (id: string, visible: boolean) => getHost()?.setUiVisible?.(String(id), Boolean(visible)),
    });

    const taskApi = withColonSupport({
      delay: (seconds: number, fn: (...args: any[]) => any) => {
        if (typeof fn !== 'function') return;
        const inst = getInstance();
        inst.timers.push({ remaining: Math.max(0, Number(seconds) || 0), fn });
      },
    });

    const env = {
      print: (...args: any[]) => {
        this.pushLog(
          ownerScript.id,
          ownerScript.name,
          runContext,
          'info',
          args.map((a) => formatLuauPrintArg(a)).join('\t'),
        );
      },
      warn: (...args: any[]) => {
        this.pushLog(
          ownerScript.id,
          ownerScript.name,
          runContext,
          'warn',
          args.map((a) => formatLuauPrintArg(a)).join('\t'),
        );
      },
      Prism: { Remote: remoteApi, RunContext: runContext },
      Orvia: { Remote: remoteApi, RunContext: runContext },
      game: gameApi,
      Vector3: vector3Api,
      Time: timeTable,
      Input: inputApi,
      Physics: physicsApi,
      Camera: cameraApi,
      Audio: audioApi,
      Animation: animationApi,
      World: worldApi,
      UI: uiApi,
      task: taskApi,
      script: {
        id: ownerScript.id,
        name: ownerScript.name,
        runContext: ownerScript.runContext,
        objectId: ownerScript.targetObjectId,
        object: ownerScript.targetObjectId ? this.makeObjectHandle(ownerScript.targetObjectId) : null,
      },
    };

    return { env, timeTable };
  }

  private async initializeForProject(project: Project, generation: number) {
    silenceLuauInteropWarnings();
    const scripts = this.collectScripts(project);
    if (!scripts.length) {
      this.isReady = true;
      return;
    }

    // Silence luau-web internal warnings; real user print/warn/errors go through sandbox/catch.
    InternalLuauWasmModule.fprint = () => {};
    InternalLuauWasmModule.fprintwarn = (msg: any) => {
      const s = String(msg ?? '');
      if (isInternalInteropNoise(s)) return;
    };
    InternalLuauWasmModule.fprinterr = () => {};

    const serverVm = await LuauState.createAsync({});
    const clientVm = await LuauState.createAsync({});
    silenceLuauInteropWarnings();

    if (generation !== this.initGeneration) {
      try { serverVm.destroy(); } catch { /* noop */ }
      try { clientVm.destroy(); } catch { /* noop */ }
      return;
    }

    const serverRunnerRes = await serverVm.loadstring(ISOLATED_RUNNER_LUA, '__prism_server_runner', true)();
    const clientRunnerRes = await clientVm.loadstring(ISOLATED_RUNNER_LUA, '__prism_client_runner', true)();

    if (generation !== this.initGeneration) {
      try { serverVm.destroy(); } catch { /* noop */ }
      try { clientVm.destroy(); } catch { /* noop */ }
      return;
    }

    this.serverVm = serverVm;
    this.clientVm = clientVm;
    this.serverRunner = Array.isArray(serverRunnerRes) ? serverRunnerRes[0] : serverRunnerRes;
    this.clientRunner = Array.isArray(clientRunnerRes) ? clientRunnerRes[0] : clientRunnerRes;

    for (const sc of scripts) {
      if (generation !== this.initGeneration) return;
      const vm = sc.runContext === 'server' ? serverVm : clientVm;
      const runner = sc.runContext === 'server' ? this.serverRunner : this.clientRunner;
      if (!runner) continue;

      let instRef!: CompiledScriptInstance;
      const { env, timeTable } = this.buildSandboxEnv(sc.runContext, sc, () => instRef);
      instRef = {
        script: sc,
        envTable: env,
        timeTable,
        started: false,
        error: null,
        timers: [],
      };
      this.instances.set(sc.id, instRef);

      try {
        const normalizedSource = normalizeLuauSource(sc.source);
        const chunk = vm.loadstring(normalizedSource, sc.name || 'script.luau', true);
        const res = await runner(chunk, env);
        if (generation !== this.initGeneration) return;

        const exportsObj = Array.isArray(res) ? res[0] : res;
        if (exportsObj && typeof exportsObj === 'object') {
          const getExp = (key: string) =>
            typeof exportsObj.get === 'function' ? exportsObj.get(key) : exportsObj[key];
          instRef.startFn = getExp('Start');
          instRef.updateFn = getExp('Update');
          instRef.fixedUpdateFn = getExp('FixedUpdate');
          instRef.onCollisionFn = getExp('OnCollision');
          instRef.onTriggerFn = getExp('OnTrigger');
          instRef.onKeyDownFn = getExp('OnKeyDown');
          instRef.onDestroyFn = getExp('OnDestroy');
        }
      } catch (err) {
        if (generation !== this.initGeneration) return;
        const raw = err instanceof Error ? err.message : String(err);
        const formatted = formatLuauErrorMessage(raw);
        instRef.error = formatted;
        this.pushLog(sc.id, sc.name, sc.runContext, 'error', raw);
      }
    }

    if (generation === this.initGeneration) {
      this.isReady = true;
    }
  }

  private async safeCall(
    inst: CompiledScriptInstance,
    fn: ((...args: any[]) => any) | undefined,
    args: any[],
    generation: number,
  ) {
    if (!fn || inst.error || generation !== this.initGeneration) return;
    const vm = inst.script.runContext === 'server' ? this.serverVm : this.clientVm;
    if (!vm || vm.destroyed) return;
    try {
      inst.timeTable.elapsed = this.elapsedSec;
      inst.timeTable.frame = this.frameCounter;
      await fn(...args);
    } catch (err) {
      if (generation !== this.initGeneration) return;
      const raw = err instanceof Error ? err.message : String(err);
      const formatted = formatLuauErrorMessage(raw);
      inst.error = formatted;
      this.pushLog(inst.script.id, inst.script.name, inst.script.runContext, 'error', raw);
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
          if (gen !== this.initGeneration) return;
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
    const gen = this.initGeneration;

    void this.runFrameAsync(clampedDt, host, gen).finally(() => {
      if (gen === this.initGeneration) {
        this.isBusy = false;
      }
    });
  }

  private async runFrameAsync(dt: number, host: BlueprintExecutionHost, generation: number) {
    if (generation !== this.initGeneration) return;

    // 1. Run Start() once per script
    for (const inst of this.instances.values()) {
      if (generation !== this.initGeneration) return;
      if (!inst.started && !inst.error) {
        inst.started = true;
        inst.timeTable.deltaTime = dt;
        await this.safeCall(inst, inst.startFn, [], generation);
      }
    }

    // 2. Deliver RemoteEvent Client <-> Server messages (isolated queues)
    if (this.pendingToServer.length) {
      const msgs = this.pendingToServer.splice(0, this.pendingToServer.length);
      for (const m of msgs) {
        const handlers = this.serverRemoteHandlers.get(m.name);
        if (handlers) {
          for (const h of handlers) {
            await this.safeCall(h.inst, h.fn, [m.payload], generation);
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
            await this.safeCall(h.inst, h.fn, [m.payload], generation);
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
            await this.safeCall(h.inst, h.fn, [ev.payload], generation);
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
            await this.safeCall(inst, inst.onCollisionFn, [ev.bId, ev.impulse], generation);
          } else if (target === ev.bId) {
            await this.safeCall(inst, inst.onCollisionFn, [ev.aId, ev.impulse], generation);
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
            await this.safeCall(inst, inst.onTriggerFn, [ev.bId, ev.type], generation);
          } else if (target === ev.bId) {
            await this.safeCall(inst, inst.onTriggerFn, [ev.aId, ev.type], generation);
          }
        }
      }
    }

    // 5. Key-down edge detection
    const checkKeys = [
      'Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyF', 'KeyQ', 'KeyR',
      'ShiftLeft', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    ];
    for (const key of checkKeys) {
      const isDown =
        host.isKeyDown(key) ||
        (key.startsWith('Key') && host.isKeyDown(key.slice(3).toLowerCase())) ||
        (key === 'Space' && host.isKeyDown(' '));
      const wasDown = this.prevKeysDown.has(key);
      if (isDown && !wasDown) {
        this.prevKeysDown.add(key);
        for (const inst of this.instances.values()) {
          if (inst.onKeyDownFn && !inst.error) {
            await this.safeCall(inst, inst.onKeyDownFn, [key], generation);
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
          await this.safeCall(inst, timer.fn, [], generation);
        }
      }
    }

    // 7. FixedUpdate (60 Hz) & Update(dt)
    const runFixed = this.fixedAccum >= 1 / 60;
    if (runFixed) this.fixedAccum %= 1 / 60;
    for (const inst of this.instances.values()) {
      if (generation !== this.initGeneration) return;
      if (inst.error) continue;
      inst.timeTable.deltaTime = dt;
      if (runFixed && inst.fixedUpdateFn) {
        await this.safeCall(inst, inst.fixedUpdateFn, [1 / 60], generation);
      }
      if (inst.updateFn) {
        await this.safeCall(inst, inst.updateFn, [dt], generation);
      }
    }
  }
}
