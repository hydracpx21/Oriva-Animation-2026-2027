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
import {
  consumeMouseLookDelta,
  getGamepadLookVector,
  getInputActionStrength,
  getInputAxis,
  getInputVector,
  isInputActionPressed,
  resolveInputMap,
} from '../input/inputMap';

export interface LuauCompileCheckResult {
  valid: boolean;
  error?: string;
  line?: number;
  column?: number;
  durationMs?: number;
}

export interface LuauWatchedVariable {
  name: string;
  type: string;
  value: string;
}

export interface LuauScriptRuntimeInfo {
  id: string;
  name: string;
  runContext: LuauScriptRunContext;
  targetObjectId: string | null;
  started: boolean;
  error: string | null;
  errorLine?: number;
  hooks: string[];
  lastExecMs: number;
  totalExecMs: number;
  callCount: number;
  pendingTimers: number;
  globals: LuauWatchedVariable[];
}

export interface LuauDebugSnapshot {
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
  scripts: LuauScriptRuntimeInfo[];
  logs: LuauLogEntry[];
  scriptErrors: Record<string, string>;
}

interface CompiledScriptInstance {
  script: LuauScriptAsset;
  envTable: Record<string, any>;
  luauEnv: any;
  timeTable: { deltaTime: number; elapsed: number; frame: number };
  startFn?: (...args: any[]) => any;
  updateFn?: (...args: any[]) => any;
  fixedUpdateFn?: (...args: any[]) => any;
  onCollisionFn?: (...args: any[]) => any;
  onTriggerFn?: (...args: any[]) => any;
  onKeyDownFn?: (...args: any[]) => any;
  onKeyUpFn?: (...args: any[]) => any;
  onActionPressedFn?: (...args: any[]) => any;
  onDestroyFn?: (...args: any[]) => any;
  hooks: string[];
  started: boolean;
  error: string | null;
  lastExecMs: number;
  totalExecMs: number;
  callCount: number;
  timers: Array<{ id: number; remaining: number; cancelled: boolean; fn: (...args: any[]) => any }>;
}

type LogListener = (entry: LuauLogEntry) => void;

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
const HOOK_NAME_SET = new Set<string>(HOOK_NAMES);

const ISOLATED_RUNNER_LUA = `
return function(chunk, sandbox)
  local base = getfenv(1)
  local function __unpackList(r)
    if r == nil then return {} end
    local n = r.n
    if type(n) ~= "number" then return {} end
    local out = {}
    for i = 1, n do
      out[i] = r["_" .. i]
    end
    return out
  end
  local function __wrapObj(h)
    if h == nil then return nil end
    local w
    w = setmetatable({}, {
      __index = function(_, k)
        if k == "GetChildren" then
          return function(self)
            local list = __unpackList(h.GetChildren())
            for i = 1, #list do list[i] = __wrapObj(list[i]) end
            return list
          end
        end
        if k == "GetParent" then
          return function(self)
            return __wrapObj(h.GetParent())
          end
        end
        local v = h[k]
        if type(v) == "function" then
          return function(...)
            local first = select(1, ...)
            if first == w then
              return v(select(2, ...))
            end
            return v(...)
          end
        end
        return v
      end
    })
    return w
  end
  local __rawGame = sandbox.game
  local __wrappedGame
  __wrappedGame = __rawGame and setmetatable({}, {
    __index = function(_, k)
      if k == "GetObjects" then
        return function(self)
          local list = __unpackList(__rawGame.GetObjects())
          for i = 1, #list do list[i] = __wrapObj(list[i]) end
          return list
        end
      end
      if k == "GetObjectsByTag" then
        return function(self, tag)
          local a = (self == __wrappedGame) and tag or self
          local list = __unpackList(__rawGame.GetObjectsByTag(a))
          for i = 1, #list do list[i] = __wrapObj(list[i]) end
          return list
        end
      end
      if k == "GetObject" or k == "FindObjectByTag" or k == "GetPlayer" or k == "Spawn" then
        return function(...)
          local first = select(1, ...)
          if first == __wrappedGame then
            return __wrapObj(__rawGame[k](select(2, ...)))
          end
          return __wrapObj(__rawGame[k](...))
        end
      end
      local v = __rawGame[k]
      if type(v) == "function" then
        return function(...)
          local first = select(1, ...)
          if first == __wrappedGame then
            return v(select(2, ...))
          end
          return v(...)
        end
      end
      return v
    end
  }) or nil
  local __rawScript = sandbox.script
  local __wrappedScript = __rawScript and setmetatable({}, {
    __index = function(_, k)
      if k == "object" then return __wrapObj(__rawScript.object) end
      return __rawScript[k]
    end
  }) or nil
  local env = setmetatable({}, {
    __index = function(_, k)
      if k == "game" and __wrappedGame then return __wrappedGame end
      if k == "script" and __wrappedScript then return __wrappedScript end
      local v = sandbox[k]
      if v ~= nil then return v end
      return base[k]
    end
  })
  setfenv(chunk, env)
  chunk()
  local hooks = {}
  local names = {"Start", "Update", "FixedUpdate", "OnCollision", "OnTrigger", "OnKeyDown", "OnKeyUp", "OnActionPressed", "OnDestroy"}
  for _, n in ipairs(names) do
    local fn = rawget(env, n)
    if type(fn) == "function" then
      hooks[n] = fn
    end
  end
  return hooks, env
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

export function parseLuauErrorColumn(msg: string): number | undefined {
  if (!msg) return undefined;
  const m = msg.match(/:(\d+):(\d+):/);
  if (!m) return undefined;
  const col = Number(m[2]);
  return Number.isFinite(col) && col > 0 ? col : undefined;
}

export function formatLuauErrorMessage(raw: string): string {
  return raw.replace(/\[string "([^"]*)"\]:(\d+):/g, '$1:$2:').trim();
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
  if (typeof value === 'function') return 'function';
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
        const keys = Array.from(anyVal.keys());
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

function safeCloneJson(value: unknown, depth = 0, seen?: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value;
  const t = typeof value;
  if (t === 'number' || t === 'string' || t === 'boolean') return value;
  if (t === 'function' || t === 'symbol' || t === 'bigint') return undefined;
  if (depth > 16) return undefined;
  if (t === 'object') {
    const obj = value as any;
    const tracker = seen ?? new WeakSet<object>();
    if (tracker.has(obj)) return undefined;
    tracker.add(obj);
    // luau-web exposes Lua tables as JS proxies with .keys() and .get(k)
    if (typeof obj.keys === 'function' && typeof obj.get === 'function') {
      try {
        const entries: Array<[string | number, unknown]> = [];
        let allSeqInt = true;
        let maxIdx = 0;
        let count = 0;
        for (const rawKey of obj.keys()) {
          if (count++ >= 256) break;
          const v = safeCloneJson(obj.get(rawKey), depth + 1, tracker);
          if (v === undefined) continue;
          if (typeof rawKey === 'number' && Number.isInteger(rawKey) && rawKey >= 1) {
            if (rawKey > maxIdx) maxIdx = rawKey;
            entries.push([rawKey, v]);
          } else {
            allSeqInt = false;
            entries.push([String(rawKey), v]);
          }
        }
        if (allSeqInt && entries.length > 0 && maxIdx === entries.length) {
          const arr = new Array(maxIdx);
          for (const [k, v] of entries) arr[(k as number) - 1] = v;
          return arr;
        }
        const plain: Record<string, unknown> = {};
        for (const [k, v] of entries) plain[String(k)] = v;
        return plain;
      } catch {
        return {};
      }
    }
    if (Array.isArray(obj)) {
      return obj.slice(0, 256).map((item) => safeCloneJson(item, depth + 1, tracker));
    }
    const plain: Record<string, unknown> = {};
    let count = 0;
    for (const k of Object.keys(obj)) {
      if (count++ >= 256) break;
      const v = safeCloneJson(obj[k], depth + 1, tracker);
      if (v !== undefined) plain[k] = v;
    }
    return plain;
  }
  return String(value);
}

function readLuauGlobals(env: any): LuauWatchedVariable[] {
  if (!env || typeof env.keys !== 'function' || typeof env.get !== 'function') return [];
  const out: LuauWatchedVariable[] = [];
  try {
    for (const rawKey of env.keys()) {
      const name = String(rawKey);
      if (HOOK_NAME_SET.has(name)) continue;
      const val = env.get(rawKey);
      const t = val === null || val === undefined ? 'nil' : typeof val;
      if (t === 'function') continue;
      const typeLabel =
        val instanceof Map
          ? 'table'
          : Array.isArray(val)
            ? 'array'
            : t === 'object' && val !== null
              ? 'table'
              : t;
      out.push({
        name,
        type: typeLabel,
        value: formatLuauPrintArg(val),
      });
      if (out.length >= 40) break;
    }
  } catch {
    // Ignore transient env inspection issues
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function readVecComponent(obj: any, key: 'x' | 'y' | 'z'): number {
  if (!obj) return 0;
  const raw = typeof obj.get === 'function' ? obj.get(key) : obj[key];
  return Number(raw) || 0;
}

function packLuaList(items: any[]): Record<string, any> {
  const out: Record<string, any> = { n: items.length };
  for (let i = 0; i < items.length; i++) out[`_${i + 1}`] = items[i];
  return out;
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

// Shared serialized compiler state for real-time syntax checking via official Luau WASM.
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
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      const state = await getCompilerState();
      const result = state.loadstring(normalized, safeChunk, false);
      const durationMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
      if (typeof result === 'string') {
        const cleaned = formatLuauErrorMessage(result);
        return {
          valid: false,
          error: cleaned,
          line: parseLuauErrorLine(result) ?? parseLuauErrorLine(cleaned),
          column: parseLuauErrorColumn(result) ?? parseLuauErrorColumn(cleaned),
          durationMs,
        };
      }
      return { valid: true, durationMs };
    } catch (err) {
      try {
        if (sharedCompilerState && !sharedCompilerState.destroyed) {
          sharedCompilerState.destroy();
        }
      } catch {
        // Ignore cleanup failure
      }
      sharedCompilerState = null;
      const durationMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
      const raw = err instanceof Error ? err.message : String(err);
      const cleaned = formatLuauErrorMessage(raw);
      return {
        valid: false,
        error: cleaned,
        line: parseLuauErrorLine(raw) ?? parseLuauErrorLine(cleaned),
        column: parseLuauErrorColumn(raw) ?? parseLuauErrorColumn(cleaned),
        durationMs,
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
  private liveKeysDown = new Set<string>();
  private pendingKeyDowns: string[] = [];
  private pendingKeyUps: string[] = [];
  private prevKeysFallback = new Set<string>();
  private prevActionsDown = new Set<string>();
  private keyListenersAttached = false;
  private unsubscribes: Array<() => void> = [];
  private initPromise: Promise<void> | null = null;
  private initGeneration = 0;
  private isReady = false;
  private isBusy = false;
  private paused = false;
  private elapsedSec = 0;
  private fixedAccum = 0;
  private frameCounter = 0;
  private lastFrameMs = 0;
  private currentHost: BlueprintExecutionHost | null = null;
  private currentProject: Project | null = null;
  private logCounter = 0;
  private timerCounter = 0;

  constructor() {
    this.bindEngineEvents();
  }

  private onWinKeyDown = (e: KeyboardEvent) => {
    const code = e.code || e.key;
    if (!code) return;
    if (!this.liveKeysDown.has(code)) {
      this.liveKeysDown.add(code);
      if (this.pendingKeyDowns.length < 64) this.pendingKeyDowns.push(code);
    }
  };

  private onWinKeyUp = (e: KeyboardEvent) => {
    const code = e.code || e.key;
    if (!code) return;
    if (this.liveKeysDown.delete(code)) {
      if (this.pendingKeyUps.length < 64) this.pendingKeyUps.push(code);
    }
  };

  private onWinBlur = () => {
    for (const k of this.liveKeysDown) {
      if (this.pendingKeyUps.length < 64) this.pendingKeyUps.push(k);
    }
    this.liveKeysDown.clear();
  };

  private attachKeyListeners() {
    if (this.keyListenersAttached || typeof window === 'undefined') return;
    window.addEventListener('keydown', this.onWinKeyDown);
    window.addEventListener('keyup', this.onWinKeyUp);
    window.addEventListener('blur', this.onWinBlur);
    this.keyListenersAttached = true;
  }

  private detachKeyListeners() {
    if (!this.keyListenersAttached || typeof window === 'undefined') return;
    window.removeEventListener('keydown', this.onWinKeyDown);
    window.removeEventListener('keyup', this.onWinKeyUp);
    window.removeEventListener('blur', this.onWinBlur);
    this.keyListenersAttached = false;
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

  setPaused(paused: boolean) {
    this.paused = Boolean(paused);
  }

  isPaused(): boolean {
    return this.paused;
  }

  /**
   * Executes a single simulation frame while paused (real step-frame debugger control).
   */
  stepSingleFrame(dt = 1 / 60): boolean {
    if (!this.isReady || this.isBusy || this.instances.size === 0 || !this.currentHost) {
      return false;
    }
    const clampedDt = Math.max(0.0001, Math.min(0.1, dt));
    this.isBusy = true;
    this.elapsedSec += clampedDt;
    this.frameCounter++;
    this.fixedAccum += clampedDt;
    const gen = this.initGeneration;
    const host = this.currentHost;
    void this.runFrameAsync(clampedDt, host, gen).finally(() => {
      if (gen === this.initGeneration) this.isBusy = false;
    });
    return true;
  }

  /**
   * Hot-reloads a single Luau script inside the running VM (calls old OnDestroy, swaps hooks).
   */
  async reloadScript(script: LuauScriptAsset): Promise<boolean> {
    if (!this.isReady) return false;
    const gen = this.initGeneration;
    const existing = this.instances.get(script.id);
    if (existing) {
      await this.invokeOnDestroy(existing);
      this.removeHandlersForInstance(existing);
      this.instances.delete(script.id);
    }
    if (!script.enabled) return true;

    let vm = script.runContext === 'server' ? this.serverVm : this.clientVm;
    let runner = script.runContext === 'server' ? this.serverRunner : this.clientRunner;
    if (!vm || vm.destroyed || !runner) {
      const created = await LuauState.createAsync({});
      silenceLuauInteropWarnings();
      const rRes = await created.loadstring(
        ISOLATED_RUNNER_LUA,
        script.runContext === 'server' ? '__prism_server_runner' : '__prism_client_runner',
        true,
      )();
      if (gen !== this.initGeneration) {
        try { created.destroy(); } catch { /* noop */ }
        return false;
      }
      const rFn = Array.isArray(rRes) ? rRes[0] : rRes;
      if (script.runContext === 'server') {
        this.serverVm = created;
        this.serverRunner = rFn;
      } else {
        this.clientVm = created;
        this.clientRunner = rFn;
      }
      vm = created;
      runner = rFn;
    }

    const ok = await this.loadScriptIntoVm(script, vm, runner!, gen);
    if (ok) {
      this.pushLog(script.id, script.name, script.runContext, 'info', 'Script recarregado (hot-reload).');
    }
    return ok;
  }

  private removeHandlersForInstance(inst: CompiledScriptInstance) {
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
    const scripts: LuauScriptRuntimeInfo[] = [];
    let errorCount = 0;
    for (const inst of this.instances.values()) {
      if (inst.error) {
        scriptErrors[inst.script.id] = inst.error;
        errorCount++;
      }
      scripts.push({
        id: inst.script.id,
        name: inst.script.name,
        runContext: inst.script.runContext,
        targetObjectId: inst.script.targetObjectId,
        started: inst.started,
        error: inst.error,
        errorLine: inst.error ? parseLuauErrorLine(inst.error) : undefined,
        hooks: inst.hooks,
        lastExecMs: inst.lastExecMs,
        totalExecMs: inst.totalExecMs,
        callCount: inst.callCount,
        pendingTimers: inst.timers.filter((t) => !t.cancelled).length,
        globals: readLuauGlobals(inst.luauEnv),
      });
    }
    return {
      running: this.isReady && !this.paused,
      paused: this.paused,
      ready: this.isReady,
      clientVmActive: Boolean(this.clientVm && !this.clientVm.destroyed),
      serverVmActive: Boolean(this.serverVm && !this.serverVm.destroyed),
      activeScriptCount: this.instances.size,
      errorCount,
      elapsedSec: this.elapsedSec,
      frameCount: this.frameCounter,
      lastFrameMs: this.lastFrameMs,
      scripts,
      logs: [...this.logs],
      scriptErrors,
    };
  }

  private async invokeOnDestroy(inst: CompiledScriptInstance) {
    if (!inst.onDestroyFn || inst.error) return;
    const vm = inst.script.runContext === 'server' ? this.serverVm : this.clientVm;
    if (!vm || vm.destroyed) return;
    try {
      await inst.onDestroyFn();
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      this.pushLog(inst.script.id, inst.script.name, inst.script.runContext, 'error', raw);
    }
  }

  private clearRuntimeState() {
    this.initGeneration++;
    this.initPromise = null;
    this.isReady = false;
    this.isBusy = false;
    this.paused = false;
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
    this.liveKeysDown.clear();
    this.pendingKeyDowns = [];
    this.pendingKeyUps = [];
    this.prevKeysFallback.clear();
    this.prevActionsDown.clear();
    this.elapsedSec = 0;
    this.fixedAccum = 0;
    this.frameCounter = 0;
    this.lastFrameMs = 0;
    this.detachKeyListeners();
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

  /**
   * Gracefully runs every script's OnDestroy hook before tearing down the VMs.
   */
  async shutdown(): Promise<void> {
    const toDestroy = [...this.instances.values()].filter((i) => i.started && i.onDestroyFn && !i.error);
    for (const inst of toDestroy) {
      await this.invokeOnDestroy(inst);
    }
    this.clearRuntimeState();
  }

  reset() {
    // Attempt synchronous invocation of OnDestroy hooks before destroying VMs
    for (const inst of this.instances.values()) {
      if (!inst.started || !inst.onDestroyFn || inst.error) continue;
      try {
        const res = inst.onDestroyFn();
        if (res && typeof res.catch === 'function') {
          res.catch(() => { /* swallow during teardown */ });
        }
      } catch {
        /* swallow during teardown */
      }
    }
    this.clearRuntimeState();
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

    return withColonSupport(
      {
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
          if (!proj) return packLuaList([]);
          return packLuaList(
            proj.objects
              .filter((o) => o.parentId === resolvedId)
              .map((o) => this.makeObjectHandle(o.id)),
          );
        },
        HasTag: (tag: string) => {
          const t = String(tag ?? '').trim();
          return Boolean(t && findObj()?.tags?.includes(t));
        },
        Destroy: () => {
          getHost()?.destroyObject?.(resolvedId);
        },
        GetPosition: () => {
          const p = getHost()?.getPosition(resolvedId) ?? [0, 0, 0];
          return { x: p[0], y: p[1], z: p[2] };
        },
        SetPosition: (x: number, y: number, z: number) => {
          getHost()?.setPosition(resolvedId, Number(x) || 0, Number(y) || 0, Number(z) || 0);
        },
        GetPosition2D: () => {
          const p = getHost()?.getPosition(resolvedId) ?? [0, 0, 0];
          return { x: p[0], y: p[1] };
        },
        SetPosition2D: (x: number, y: number) => {
          const cur = getHost()?.getPosition(resolvedId) ?? [0, 0, 0];
          getHost()?.setPosition(resolvedId, Number(x) || 0, Number(y) || 0, cur[2]);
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
        PlayAnimation: (actionId: string, speed = 1, loop = true) => {
          getHost()?.playAnimation?.(String(actionId), { speed: Number(speed) || 1, loop: Boolean(loop) });
        },
        SetAnimatorFloat: (param: string, value: number) => {
          getHost()?.setAnimatorParam?.(resolvedId, String(param), Number(value) || 0);
        },
        GetAnimatorFloat: (param: string) => Number(getHost()?.getAnimatorParam?.(resolvedId, String(param)) ?? 0),
        SetAnimatorInt: (param: string, value: number) => {
          getHost()?.setAnimatorParam?.(resolvedId, String(param), Math.round(Number(value) || 0));
        },
        GetAnimatorInt: (param: string) => Math.round(Number(getHost()?.getAnimatorParam?.(resolvedId, String(param)) ?? 0)),
        SetAnimatorBool: (param: string, value: boolean) => {
          getHost()?.setAnimatorParam?.(resolvedId, String(param), Boolean(value));
        },
        GetAnimatorBool: (param: string) => Boolean(getHost()?.getAnimatorParam?.(resolvedId, String(param))),
        SetAnimatorTrigger: (param: string) => {
          getHost()?.setAnimatorTrigger?.(resolvedId, String(param));
        },
        ResetAnimatorTrigger: (param: string) => {
          getHost()?.resetAnimatorTrigger?.(resolvedId, String(param));
        },
        GetAnimatorState: (layerIdx = 0) => getHost()?.getAnimatorState?.(resolvedId, Number(layerIdx) || 0) ?? '',
        SetBoneRotation: (boneIdOrSlot: string, rx: number, ry: number, rz: number) => {
          getHost()?.setBonePose?.(resolvedId, String(boneIdOrSlot), {
            rotation: [Number(rx) || 0, Number(ry) || 0, Number(rz) || 0],
          });
        },
        GetBoneRotation: (boneIdOrSlot: string) => {
          const r = getHost()?.getBonePose?.(resolvedId, String(boneIdOrSlot)) ?? [0, 0, 0];
          return { x: r[0], y: r[1], z: r[2] };
        },
        SetBonePosition: (boneIdOrSlot: string, px: number, py: number, pz: number) => {
          getHost()?.setBonePose?.(resolvedId, String(boneIdOrSlot), {
            position: [Number(px) || 0, Number(py) || 0, Number(pz) || 0],
          });
        },
        SetBoneScale: (boneIdOrSlot: string, sx: number, sy: number, sz: number) => {
          getHost()?.setBonePose?.(resolvedId, String(boneIdOrSlot), {
            scale: [Number(sx) || 1, Number(sy) || 1, Number(sz) || 1],
          });
        },
        SetIKTarget: (constraintNameOrId: string, x: number, y: number, z: number, weight?: number) => {
          getHost()?.setIKTarget?.(
            resolvedId,
            String(constraintNameOrId),
            [Number(x) || 0, Number(y) || 0, Number(z) || 0],
            weight !== undefined ? Number(weight) : 1,
            undefined,
            true,
          );
        },
        SetIKWeight: (constraintNameOrId: string, weight: number) => {
          getHost()?.setIKTarget?.(resolvedId, String(constraintNameOrId), undefined, Number(weight) || 0);
        },
        SetLookAt: (x: number, y: number, z: number, weight = 1) => {
          getHost()?.setLookAtTarget?.(resolvedId, {
            targetPos: [Number(x) || 0, Number(y) || 0, Number(z) || 0],
            targetObjectId: null,
            weight: Number(weight) || 0,
            enabled: Number(weight) > 0,
          });
        },
        SetFingerPose: (side: string, pose: Record<string, any>) => {
          const handSide = String(side).toLowerCase().startsWith('l') ? 'left' : 'right';
          getHost()?.setFingerPose?.(resolvedId, handSide, pose && typeof pose === 'object' ? pose : {});
        },
        SetFootGrounding: (enabled: boolean, weight?: number) => {
          getHost()?.setFootGrounding?.(resolvedId, Boolean(enabled), weight !== undefined ? Number(weight) : undefined);
        },
        SetRootMotion: (enabled: boolean) => {
          getHost()?.setRootMotion?.(resolvedId, Boolean(enabled));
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
          this.pushLog(ownerScript.id, ownerScript.name, runContext, 'warn', 'FireServer ignorado dentro da VM Server.');
          return;
        }
        if (this.pendingToServer.length < MAX_REMOTE_QUEUE) {
          this.pendingToServer.push({ name: String(eventName), payload: safeCloneJson(payload) });
        }
      },
      OnServerEvent: (eventName: string, fn: (...args: any[]) => any) => {
        if (runContext === 'client') {
          this.pushLog(ownerScript.id, ownerScript.name, runContext, 'warn', 'OnServerEvent só pode ser registrado na VM Server.');
          return;
        }
        if (typeof fn !== 'function') return;
        const list = this.serverRemoteHandlers.get(String(eventName)) ?? [];
        list.push({ inst: getInstance(), fn });
        this.serverRemoteHandlers.set(String(eventName), list);
      },
      FireClient: (eventName: string, payload?: unknown) => {
        if (runContext === 'client') {
          this.pushLog(ownerScript.id, ownerScript.name, runContext, 'warn', 'FireClient ignorado dentro da VM Client.');
          return;
        }
        if (this.pendingToClient.length < MAX_REMOTE_QUEUE) {
          this.pendingToClient.push({ name: String(eventName), payload: safeCloneJson(payload) });
        }
      },
      OnClientEvent: (eventName: string, fn: (...args: any[]) => any) => {
        if (runContext === 'server') {
          this.pushLog(ownerScript.id, ownerScript.name, runContext, 'warn', 'OnClientEvent só pode ser registrado na VM Client.');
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
      GetObjects: () => {
        const proj = getProj();
        if (!proj) return packLuaList([]);
        return packLuaList(proj.objects.map((o) => this.makeObjectHandle(o.id)));
      },
      GetObjectCount: () => getProj()?.objects.length ?? 0,
      GetEngineMode: () => (getProj()?.engineMode === '2d' ? '2d' : '3d'),
      FindObjectByTag: (tag: string) => {
        const foundId = getHost()?.findObject?.(String(tag), true);
        if (foundId) return this.makeObjectHandle(foundId);
        const direct = getProj()?.objects.find((o) => o.tags?.includes(String(tag)));
        return direct ? this.makeObjectHandle(direct.id) : null;
      },
      GetObjectsByTag: (tag: string) => {
        const proj = getProj();
        if (!proj) return packLuaList([]);
        const t = String(tag);
        return packLuaList(proj.objects.filter((o) => o.tags?.includes(t)).map((o) => this.makeObjectHandle(o.id)));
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

    const makeVector2 = (x = 0, y = 0) => {
      const vx = Number(x) || 0;
      const vy = Number(y) || 0;
      const mag = Math.hypot(vx, vy);
      return withColonSupport({
        x: vx,
        y: vy,
        magnitude: mag,
        normalized: () => (mag > 1e-6 ? makeVector2(vx / mag, vy / mag) : makeVector2(0, 0)),
        distance: (other: any) => Math.hypot(vx - readVecComponent(other, 'x'), vy - readVecComponent(other, 'y')),
        dot: (other: any) => vx * readVecComponent(other, 'x') + vy * readVecComponent(other, 'y'),
        lerp: (other: any, t: number) => {
          const k = Number(t) || 0;
          return makeVector2(
            vx + (readVecComponent(other, 'x') - vx) * k,
            vy + (readVecComponent(other, 'y') - vy) * k,
          );
        },
      });
    };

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
        normalized: () => (mag > 1e-6 ? makeVector3(vx / mag, vy / mag, vz / mag) : makeVector3(0, 0, 0)),
        distance: (other: any) =>
          Math.hypot(
            vx - readVecComponent(other, 'x'),
            vy - readVecComponent(other, 'y'),
            vz - readVecComponent(other, 'z'),
          ),
        dot: (other: any) =>
          vx * readVecComponent(other, 'x') +
          vy * readVecComponent(other, 'y') +
          vz * readVecComponent(other, 'z'),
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
      });
    };

    const timeTable = Mutable({
      deltaTime: 0.016,
      elapsed: this.elapsedSec,
      frame: this.frameCounter,
    });

    const isKeyPressedNow = (key: string) => {
      const h = getHost();
      if (!h || typeof key !== 'string') return false;
      if (this.liveKeysDown.has(key) || h.isKeyDown(key)) return true;
      if (key.startsWith('Key')) return h.isKeyDown(key.slice(3).toLowerCase());
      if (key === 'Space') return h.isKeyDown(' ');
      return false;
    };

    const inputApi = withColonSupport({
      IsKeyDown: isKeyPressedNow,
      IsActionPressed: (action: string) => {
        if (typeof window === 'undefined') return false;
        return isInputActionPressed(String(action), this.resolveActiveInputMap(), this.liveKeysDown.size ? this.liveKeysDown : null);
      },
      GetActionStrength: (action: string) => {
        if (typeof window === 'undefined') return 0;
        return getInputActionStrength(String(action), this.resolveActiveInputMap(), this.liveKeysDown.size ? this.liveKeysDown : null);
      },
      GetAxis: (negAction: string, posAction: string) => {
        if (typeof window === 'undefined') return 0;
        return getInputAxis(String(negAction), String(posAction), this.resolveActiveInputMap(), this.liveKeysDown.size ? this.liveKeysDown : null);
      },
      GetVector: (negX: string, posX: string, negY: string, posY: string) => {
        if (typeof window === 'undefined') return { x: 0, y: 0 };
        const v = getInputVector(
          String(negX),
          String(posX),
          String(negY),
          String(posY),
          this.resolveActiveInputMap(),
          this.liveKeysDown.size ? this.liveKeysDown : null,
        );
        return { x: v.x, y: v.y };
      },
      GetMouseDelta: () => {
        if (typeof window === 'undefined') return { x: 0, y: 0 };
        return consumeMouseLookDelta();
      },
      GetGamepadVector: (deadzone = 0.15) => {
        if (typeof window === 'undefined') return { x: 0, y: 0 };
        return getGamepadLookVector(Number(deadzone) || 0.15);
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
          normal: hit.normal ? { x: hit.normal[0], y: hit.normal[1], z: hit.normal[2] } : { x: 0, y: 1, z: 0 },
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

    const resolveDefaultAnimTarget = (targetId?: string) => {
      if (targetId) return String(targetId);
      return ownerScript.targetObjectId || getHost()?.getPlayerId?.() || '';
    };

    const animationApi = withColonSupport({
      Play: (actionId: string, speed = 1, loop = true) =>
        getHost()?.playAnimation?.(String(actionId), { speed: Number(speed) || 1, loop: Boolean(loop) }),
      Stop: () => getHost()?.stopAnimation?.(),
      SetFrame: (actionId: string, frame: number) =>
        getHost()?.setAnimationFrame?.(String(actionId), Number(frame) || 0),
      GetFrame: () => getHost()?.getAnimationFrame?.() ?? 0,
      SetFloat: (targetId: string, param: string, value: number) =>
        getHost()?.setAnimatorParam?.(resolveDefaultAnimTarget(targetId), String(param), Number(value) || 0),
      SetBool: (targetId: string, param: string, value: boolean) =>
        getHost()?.setAnimatorParam?.(resolveDefaultAnimTarget(targetId), String(param), Boolean(value)),
      SetTrigger: (targetId: string, param: string) =>
        getHost()?.setAnimatorTrigger?.(resolveDefaultAnimTarget(targetId), String(param)),
      ResetTrigger: (targetId: string, param: string) =>
        getHost()?.resetAnimatorTrigger?.(resolveDefaultAnimTarget(targetId), String(param)),
      GetState: (targetId?: string, layerIdx = 0) =>
        getHost()?.getAnimatorState?.(resolveDefaultAnimTarget(targetId), Number(layerIdx) || 0) ?? '',
      SetBoneRotation: (targetId: string, boneIdOrSlot: string, rx: number, ry: number, rz: number) =>
        getHost()?.setBonePose?.(resolveDefaultAnimTarget(targetId), String(boneIdOrSlot), {
          rotation: [Number(rx) || 0, Number(ry) || 0, Number(rz) || 0],
        }),
      SetIKTarget: (targetId: string, constraint: string, x: number, y: number, z: number, weight = 1) =>
        getHost()?.setIKTarget?.(
          resolveDefaultAnimTarget(targetId),
          String(constraint),
          [Number(x) || 0, Number(y) || 0, Number(z) || 0],
          Number(weight) || 0,
          undefined,
          true,
        ),
      SetLookAt: (targetId: string, x: number, y: number, z: number, weight = 1) =>
        getHost()?.setLookAtTarget?.(resolveDefaultAnimTarget(targetId), {
          targetPos: [Number(x) || 0, Number(y) || 0, Number(z) || 0],
          targetObjectId: null,
          weight: Number(weight) || 0,
          enabled: Number(weight) > 0,
        }),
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
        if (typeof fn !== 'function') return null;
        const inst = getInstance();
        const entry = {
          id: ++this.timerCounter,
          remaining: Math.max(0, Number(seconds) || 0),
          cancelled: false,
          fn,
        };
        inst.timers.push(entry);
        return withColonSupport({
          cancel: () => {
            entry.cancelled = true;
          },
        });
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
      Vector2: withColonSupport({ new: (x = 0, y = 0) => makeVector2(x, y) }),
      Vector3: withColonSupport({ new: (x = 0, y = 0, z = 0) => makeVector3(x, y, z) }),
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

  private async loadScriptIntoVm(
    sc: LuauScriptAsset,
    vm: LuauState,
    runner: (chunk: any, sandbox: any) => Promise<any>,
    generation: number,
  ): Promise<boolean> {
    let instRef!: CompiledScriptInstance;
    const { env, timeTable } = this.buildSandboxEnv(sc.runContext, sc, () => instRef);
    instRef = {
      script: sc,
      envTable: env,
      luauEnv: null,
      timeTable,
      hooks: [],
      started: false,
      error: null,
      lastExecMs: 0,
      totalExecMs: 0,
      callCount: 0,
      timers: [],
    };
    this.instances.set(sc.id, instRef);

    try {
      const normalizedSource = normalizeLuauSource(sc.source);
      const chunk = vm.loadstring(normalizedSource, sc.name || 'script.luau', true);
      const res = await runner(chunk, env);
      if (generation !== this.initGeneration) return false;

      const exportsObj = Array.isArray(res) ? res[0] : res;
      const envObj = Array.isArray(res) ? res[1] : null;
      instRef.luauEnv = envObj;

      if (exportsObj && typeof exportsObj === 'object') {
        const getExp = (key: string) =>
          typeof exportsObj.get === 'function' ? exportsObj.get(key) : exportsObj[key];
        instRef.startFn = getExp('Start');
        instRef.updateFn = getExp('Update');
        instRef.fixedUpdateFn = getExp('FixedUpdate');
        instRef.onCollisionFn = getExp('OnCollision');
        instRef.onTriggerFn = getExp('OnTrigger');
        instRef.onKeyDownFn = getExp('OnKeyDown');
        instRef.onKeyUpFn = getExp('OnKeyUp');
        instRef.onActionPressedFn = getExp('OnActionPressed');
        instRef.onDestroyFn = getExp('OnDestroy');
        instRef.hooks = HOOK_NAMES.filter((n) => typeof getExp(n) === 'function');
      }
      return true;
    } catch (err) {
      if (generation !== this.initGeneration) return false;
      const raw = err instanceof Error ? err.message : String(err);
      const formatted = formatLuauErrorMessage(raw);
      instRef.error = formatted;
      this.pushLog(sc.id, sc.name, sc.runContext, 'error', raw);
      return false;
    }
  }

  private async initializeForProject(project: Project, generation: number) {
    silenceLuauInteropWarnings();
    const scripts = this.collectScripts(project);
    if (!scripts.length) {
      this.isReady = true;
      return;
    }

    this.attachKeyListeners();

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
      await this.loadScriptIntoVm(sc, vm, runner, generation);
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
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      inst.timeTable.elapsed = this.elapsedSec;
      inst.timeTable.frame = this.frameCounter;
      await fn(...args);
      const dtMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
      inst.lastExecMs = dtMs;
      inst.totalExecMs += dtMs;
      inst.callCount++;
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

    if (this.paused || this.instances.size === 0 || this.isBusy) return;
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
    const frameStart = typeof performance !== 'undefined' ? performance.now() : Date.now();

    // 1. Run Start() once per script
    for (const inst of this.instances.values()) {
      if (generation !== this.initGeneration) return;
      if (!inst.started && !inst.error) {
        inst.started = true;
        inst.timeTable.deltaTime = dt;
        await this.safeCall(inst, inst.startFn, [], generation);
      }
    }

    // 2. Deliver RemoteEvent Client <-> Server messages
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

    // 5. Dynamic keyboard edge detection (OnKeyDown / OnKeyUp) + host fallback for headless tests
    if (this.pendingKeyDowns.length) {
      const pressed = this.pendingKeyDowns.splice(0, this.pendingKeyDowns.length);
      for (const key of pressed) {
        for (const inst of this.instances.values()) {
          if (inst.onKeyDownFn && !inst.error) {
            await this.safeCall(inst, inst.onKeyDownFn, [key], generation);
          }
        }
      }
    }
    if (this.pendingKeyUps.length) {
      const released = this.pendingKeyUps.splice(0, this.pendingKeyUps.length);
      for (const key of released) {
        for (const inst of this.instances.values()) {
          if (inst.onKeyUpFn && !inst.error) {
            await this.safeCall(inst, inst.onKeyUpFn, [key], generation);
          }
        }
      }
    }
    if (!this.keyListenersAttached) {
      const checkKeys = [
        'Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyF', 'KeyQ', 'KeyR', 'KeyC',
        'ShiftLeft', 'Enter', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      ];
      for (const key of checkKeys) {
        const isDown =
          host.isKeyDown(key) ||
          (key.startsWith('Key') && host.isKeyDown(key.slice(3).toLowerCase())) ||
          (key === 'Space' && host.isKeyDown(' '));
        const wasDown = this.prevKeysFallback.has(key);
        if (isDown && !wasDown) {
          this.prevKeysFallback.add(key);
          for (const inst of this.instances.values()) {
            if (inst.onKeyDownFn && !inst.error) {
              await this.safeCall(inst, inst.onKeyDownFn, [key], generation);
            }
          }
        } else if (!isDown && wasDown) {
          this.prevKeysFallback.delete(key);
          for (const inst of this.instances.values()) {
            if (inst.onKeyUpFn && !inst.error) {
              await this.safeCall(inst, inst.onKeyUpFn, [key], generation);
            }
          }
        }
      }
    }

    // 6. Godot-style Input Map action edge detection (OnActionPressed)
    if (typeof window !== 'undefined') {
      const map = this.resolveActiveInputMap();
      for (const entry of map) {
        const pressed = isInputActionPressed(entry.name, map, this.liveKeysDown.size ? this.liveKeysDown : null);
        const wasPressed = this.prevActionsDown.has(entry.name);
        if (pressed && !wasPressed) {
          this.prevActionsDown.add(entry.name);
          for (const inst of this.instances.values()) {
            if (inst.onActionPressedFn && !inst.error) {
              await this.safeCall(inst, inst.onActionPressedFn, [entry.name], generation);
            }
          }
        } else if (!pressed && wasPressed) {
          this.prevActionsDown.delete(entry.name);
        }
      }
    }

    // 7. Advance task.delay timers (supports cancellation)
    for (const inst of this.instances.values()) {
      if (!inst.timers.length || inst.error) continue;
      for (let i = inst.timers.length - 1; i >= 0; i--) {
        const t = inst.timers[i];
        if (t.cancelled) {
          inst.timers.splice(i, 1);
          continue;
        }
        t.remaining -= dt;
        if (t.remaining <= 0) {
          inst.timers.splice(i, 1);
          await this.safeCall(inst, t.fn, [], generation);
        }
      }
    }

    // 8. FixedUpdate (60 Hz) & Update(dt)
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

    this.lastFrameMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - frameStart;
  }
}
