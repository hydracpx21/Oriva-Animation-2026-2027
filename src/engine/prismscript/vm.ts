/**
 * PRISM Script (PS) — Stack-Based Bytecode Virtual Machine & Integrated Debugger.
 * Executes compiled PS modules with full lexical closures (upvalues), classes &
 * inheritance, try/catch exceptions, module imports/exports, events, infinite-loop
 * protection, breakpoints, call-stack inspection, and variable watching.
 */

import { OpCode, type CompiledFunction, type CompiledModule } from './compiler';

export type PsValue = any;

export interface PsUpvalue {
  location: number; // stack index when open
  closed: PsValue;
  isOpen: boolean;
  next: PsUpvalue | null;
}

export interface PsClosure {
  __psKind: 'closure';
  fn: CompiledFunction;
  upvalues: PsUpvalue[];
  moduleName: string;
  boundThis?: PsValue;
}

export interface PsClass {
  __psKind: 'class';
  name: string;
  superClass: PsClass | null;
  methods: Map<string, PsClosure>;
  staticMethods: Map<string, PsClosure>;
  staticFields: Map<string, PsValue>;
  fieldDefaults: Map<string, PsValue>;
}

export interface PsInstance {
  __psKind: 'instance';
  klass: PsClass;
  fields: Map<string, PsValue>;
}

interface CallFrame {
  closure: PsClosure;
  ip: number;
  base: number;
}

interface TryHandler {
  frameDepth: number;
  stackTop: number;
  catchIp: number;
}

export interface PsStackFrameInfo {
  functionName: string;
  moduleName: string;
  line: number;
  col: number;
}

export interface PsVariableInfo {
  name: string;
  type: string;
  value: string;
}

export interface PsBreakpointHit {
  moduleName: string;
  line: number;
  col: number;
  callStack: PsStackFrameInfo[];
  locals: PsVariableInfo[];
}

export interface PsVmHostCallbacks {
  resolveModule?: (fromModule: string, specifier: string) => Record<string, PsValue> | null;
  onEvent?: (eventName: string, handler: (...args: any[]) => any) => void;
  emitEvent?: (eventName: string, args: PsValue[]) => void;
  onBreakpointHit?: (hit: PsBreakpointHit) => void;
}

export class PsRuntimeError extends Error {
  line: number;
  col: number;
  moduleName: string;
  stackFrames: PsStackFrameInfo[];

  constructor(message: string, moduleName: string, line: number, col: number, stackFrames: PsStackFrameInfo[]) {
    super(message);
    this.name = 'PsRuntimeError';
    this.moduleName = moduleName;
    this.line = line;
    this.col = col;
    this.stackFrames = stackFrames;
  }

  format(): string {
    const trace = this.stackFrames
      .slice()
      .reverse()
      .map((f) => `  em ${f.functionName} (${f.moduleName}:${f.line}:${f.col})`)
      .join('\n');
    return `${this.moduleName}:${this.line}:${this.col}: ${this.message}${trace ? `\n${trace}` : ''}`;
  }
}

export function isPsClosure(v: unknown): v is PsClosure {
  return Boolean(v && typeof v === 'object' && (v as PsClosure).__psKind === 'closure');
}

export function isPsClass(v: unknown): v is PsClass {
  return Boolean(v && typeof v === 'object' && (v as PsClass).__psKind === 'class');
}

export function isPsInstance(v: unknown): v is PsInstance {
  return Boolean(v && typeof v === 'object' && (v as PsInstance).__psKind === 'instance');
}

export function psTypeOf(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return 'array';
  if (isPsClosure(v) || typeof v === 'function') return 'function';
  if (isPsClass(v)) return 'class';
  if (isPsInstance(v)) return v.klass.name;
  return typeof v;
}

export function formatPsValue(value: unknown, depth = 0): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (isPsClosure(value)) return `<fn ${value.fn.name}>`;
  if (isPsClass(value)) return `<class ${value.name}>`;
  if (isPsInstance(value)) {
    if (depth >= 2) return `${value.klass.name} {...}`;
    const entries: string[] = [];
    for (const [k, v] of value.fields.entries()) {
      entries.push(`${k}: ${formatPsValue(v, depth + 1)}`);
      if (entries.length >= 12) { entries.push('...'); break; }
    }
    return `${value.klass.name} { ${entries.join(', ')} }`;
  }
  if (typeof value === 'function') return '<native fn>';
  if (depth >= 2) return Array.isArray(value) ? '[...]' : '{...}';
  if (Array.isArray(value)) {
    return `[${value.slice(0, 20).map((v) => formatPsValue(v, depth + 1)).join(', ')}${value.length > 20 ? ', ...' : ''}]`;
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>);
    const parts: string[] = [];
    for (const k of keys.slice(0, 14)) {
      parts.push(`${k}: ${formatPsValue((value as Record<string, unknown>)[k], depth + 1)}`);
    }
    if (keys.length > 14) parts.push('...');
    return `{ ${parts.join(', ')} }`;
  }
  return String(value);
}

function isTruthy(v: unknown): boolean {
  return Boolean(v);
}

function findClassMethod(klass: PsClass | null, name: string): PsClosure | null {
  let cur = klass;
  while (cur) {
    const m = cur.methods.get(name);
    if (m) return m;
    cur = cur.superClass;
  }
  return null;
}

function findStaticMethod(klass: PsClass | null, name: string): PsClosure | null {
  let cur = klass;
  while (cur) {
    const m = cur.staticMethods.get(name);
    if (m) return m;
    cur = cur.superClass;
  }
  return null;
}

function collectFieldDefaults(klass: PsClass): Map<string, PsValue> {
  const out = new Map<string, PsValue>();
  const chain: PsClass[] = [];
  let cur: PsClass | null = klass;
  while (cur) {
    chain.push(cur);
    cur = cur.superClass;
  }
  for (let i = chain.length - 1; i >= 0; i--) {
    for (const [k, v] of chain[i].fieldDefaults.entries()) {
      out.set(k, v);
    }
  }
  return out;
}

const MAX_CALL_FRAMES = 128;
const DEFAULT_MAX_INSTRUCTIONS = 250_000;

export class PrismScriptVM {
  private stack: PsValue[] = [];
  private frames: CallFrame[] = [];
  private tryStack: TryHandler[] = [];
  private openUpvalues: PsUpvalue | null = null;
  private globals = new Map<string, PsValue>();
  private constGlobals = new Set<string>();
  private moduleExports = new Map<string, Record<string, PsValue>>();
  private activeExports: Record<string, PsValue> = {};
  private breakpoints = new Map<string, Set<number>>();
  private callbacks: PsVmHostCallbacks;
  private maxInstructions: number;
  private lastBreakpointHit: PsBreakpointHit | null = null;
  private skipNextBpLine: { moduleName: string; line: number } | null = null;

  constructor(callbacks: PsVmHostCallbacks = {}, maxInstructions = DEFAULT_MAX_INSTRUCTIONS) {
    this.callbacks = callbacks;
    this.maxInstructions = maxInstructions;
  }

  defineGlobal(name: string, value: PsValue, isConst = false) {
    this.globals.set(name, value);
    if (isConst) this.constGlobals.add(name);
  }

  getGlobal(name: string): PsValue {
    return this.globals.get(name) ?? null;
  }

  hasGlobal(name: string): boolean {
    return this.globals.has(name);
  }

  getAllGlobals(): Map<string, PsValue> {
    return this.globals;
  }

  getModuleExports(moduleName: string): Record<string, PsValue> | null {
    return this.moduleExports.get(moduleName) ?? null;
  }

  setBreakpoints(bpMap: Map<string, Set<number>>) {
    this.breakpoints = bpMap;
  }

  getLastBreakpointHit(): PsBreakpointHit | null {
    return this.lastBreakpointHit;
  }

  clearBreakpointHit() {
    this.lastBreakpointHit = null;
    this.skipNextBpLine = null;
  }

  /**
   * Executes a compiled module inside this VM and returns its exported symbols.
   * Optionally runs inside an isolated env overlay (`scriptGlobals`) so multiple
   * scripts in the same VM can each define their own `Start`/`Update` hooks without colliding!
   */
  runModule(
    mod: CompiledModule,
    scriptEnv?: Map<string, PsValue>,
  ): { exports: Record<string, PsValue>; env: Map<string, PsValue> } {
    if (!mod.valid) {
      const firstErr = mod.diagnostics.find((d) => d.severity === 'error');
      throw new PsRuntimeError(
        firstErr?.message ?? 'Falha de compilação PRISM Script.',
        mod.name,
        firstErr?.line ?? 1,
        firstErr?.col ?? 1,
        [],
      );
    }

    const prevExports = this.activeExports;
    const modExp: Record<string, PsValue> = {};
    this.activeExports = modExp;
    this.moduleExports.set(mod.name, modExp);

    const env = scriptEnv ?? new Map<string, PsValue>();
    const closure: PsClosure = {
      __psKind: 'closure',
      fn: mod.entry,
      upvalues: [],
      moduleName: mod.name,
    };

    try {
      this.invokeInternal(closure, [], env);
    } finally {
      this.activeExports = prevExports;
    }

    return { exports: modExp, env };
  }

  /**
   * Invokes a PRISM Script closure (e.g., lifecycle hook or event handler) cleanly from host JS.
   */
  callClosure(closure: PsClosure, args: PsValue[] = [], env?: Map<string, PsValue>): PsValue {
    return this.invokeInternal(closure, args, env);
  }

  /**
   * Wraps a PS closure into a plain JS function so native APIs (like `task.delay` or `game.OnEvent`)
   * can execute it seamlessly.
   */
  toJsCallable(value: PsValue, env?: Map<string, PsValue>): ((...args: any[]) => any) | null {
    if (typeof value === 'function') return value;
    if (isPsClosure(value)) {
      return (...args: any[]) => this.invokeInternal(value, args, env);
    }
    return null;
  }

  private captureUpvalue(stackSlot: number): PsUpvalue {
    let prev: PsUpvalue | null = null;
    let cur = this.openUpvalues;
    while (cur && cur.location > stackSlot) {
      prev = cur;
      cur = cur.next;
    }
    if (cur && cur.location === stackSlot) {
      return cur;
    }
    const created: PsUpvalue = { location: stackSlot, closed: null, isOpen: true, next: cur };
    if (!prev) this.openUpvalues = created;
    else prev.next = created;
    return created;
  }

  private closeUpvalues(lastSlot: number) {
    while (this.openUpvalues && this.openUpvalues.location >= lastSlot) {
      const uv = this.openUpvalues;
      uv.closed = this.stack[uv.location];
      uv.isOpen = false;
      this.openUpvalues = uv.next;
    }
  }

  private readStackTrace(): PsStackFrameInfo[] {
    return this.frames.map((f) => {
      const insIdx = Math.max(0, Math.min(f.closure.fn.instructions.length - 1, f.ip - 1));
      const ins = f.closure.fn.instructions[insIdx];
      return {
        functionName: f.closure.fn.name,
        moduleName: f.closure.moduleName,
        line: ins?.line ?? 1,
        col: ins?.col ?? 1,
      };
    });
  }

  private readCurrentLocals(): PsVariableInfo[] {
    const f = this.frames[this.frames.length - 1];
    if (!f) return [];
    const out: PsVariableInfo[] = [];
    const names = f.closure.fn.localNames;
    for (let i = 0; i < names.length; i++) {
      const n = names[i];
      if (!n || n.startsWith('__') || n === '<fn>') continue;
      const val = this.stack[f.base + i];
      out.push({ name: n, type: psTypeOf(val), value: formatPsValue(val) });
      if (out.length >= 32) break;
    }
    return out;
  }

  private bindClosureMethod(method: PsClosure, receiver: PsValue): PsClosure {
    return {
      __psKind: 'closure',
      fn: method.fn,
      upvalues: method.upvalues,
      moduleName: method.moduleName,
      boundThis: receiver,
    };
  }

  private getProperty(obj: PsValue, prop: string, optional: boolean, moduleName: string, line: number, col: number): PsValue {
    if (obj === null || obj === undefined) {
      if (optional) return null;
      throw new PsRuntimeError(
        `Não é possível ler propriedade "${prop}" de null.`,
        moduleName,
        line,
        col,
        this.readStackTrace(),
      );
    }

    if (isPsInstance(obj)) {
      if (obj.fields.has(prop)) return obj.fields.get(prop);
      const method = findClassMethod(obj.klass, prop);
      if (method) return this.bindClosureMethod(method, obj);
      return null;
    }

    if (isPsClass(obj)) {
      if (obj.staticFields.has(prop)) return obj.staticFields.get(prop);
      const sm = findStaticMethod(obj, prop);
      if (sm) return sm;
      return null;
    }

    if (Array.isArray(obj)) {
      if (prop === 'length' || prop === 'len') return obj.length;
      if (prop === 'push') return (v: PsValue) => { obj.push(v); return obj.length; };
      if (prop === 'pop') return () => obj.pop() ?? null;
      if (prop === 'shift') return () => obj.shift() ?? null;
      if (prop === 'unshift') return (v: PsValue) => { obj.unshift(v); return obj.length; };
      if (prop === 'slice') return (a = 0, b?: number) => obj.slice(a, b);
      if (prop === 'join') return (sep = ',') => obj.join(String(sep));
      if (prop === 'includes' || prop === 'contains') return (v: PsValue) => obj.includes(v);
      if (prop === 'indexOf') return (v: PsValue) => obj.indexOf(v);
      if (prop === 'reverse') return () => { obj.reverse(); return obj; };
      if (prop === 'clear') return () => { obj.length = 0; return obj; };
      if (prop === 'map') return (cb: PsValue) => {
        const fn = this.toJsCallable(cb);
        return fn ? obj.map((el, idx) => fn(el, idx)) : [];
      };
      if (prop === 'filter') return (cb: PsValue) => {
        const fn = this.toJsCallable(cb);
        return fn ? obj.filter((el, idx) => isTruthy(fn(el, idx))) : [];
      };
      if (prop === 'forEach') return (cb: PsValue) => {
        const fn = this.toJsCallable(cb);
        if (fn) obj.forEach((el, idx) => fn(el, idx));
        return null;
      };
      if (prop === 'find') return (cb: PsValue) => {
        const fn = this.toJsCallable(cb);
        return fn ? (obj.find((el, idx) => isTruthy(fn(el, idx))) ?? null) : null;
      };
    }

    if (typeof obj === 'string') {
      if (prop === 'length' || prop === 'len') return obj.length;
      if (prop === 'upper' || prop === 'toUpperCase') return () => obj.toUpperCase();
      if (prop === 'lower' || prop === 'toLowerCase') return () => obj.toLowerCase();
      if (prop === 'trim') return () => obj.trim();
      if (prop === 'split') return (sep: string) => obj.split(String(sep));
      if (prop === 'replace') return (a: string, b: string) => obj.replaceAll(String(a), String(b));
      if (prop === 'includes' || prop === 'contains') return (s: string) => obj.includes(String(s));
      if (prop === 'startsWith') return (s: string) => obj.startsWith(String(s));
      if (prop === 'endsWith') return (s: string) => obj.endsWith(String(s));
      if (prop === 'slice' || prop === 'substring') return (a: number, b?: number) => obj.slice(a, b);
      if (prop === 'indexOf') return (s: string) => obj.indexOf(String(s));
    }

    if (typeof obj === 'object') {
      if (prop in obj) {
        const val = (obj as Record<string, PsValue>)[prop];
        return val === undefined ? null : val;
      }
      return null;
    }

    return null;
  }

  private setProperty(obj: PsValue, prop: string, val: PsValue, moduleName: string, line: number, col: number) {
    if (obj === null || obj === undefined) {
      throw new PsRuntimeError(
        `Não é possível atribuir propriedade "${prop}" em null.`,
        moduleName,
        line,
        col,
        this.readStackTrace(),
      );
    }
    if (isPsInstance(obj)) {
      obj.fields.set(prop, val);
      return;
    }
    if (isPsClass(obj)) {
      obj.staticFields.set(prop, val);
      return;
    }
    if (typeof obj === 'object') {
      (obj as Record<string, PsValue>)[prop] = val;
      return;
    }
    throw new PsRuntimeError(
      `Propriedade "${prop}" não pode ser atribuída em tipo ${psTypeOf(obj)}.`,
      moduleName,
      line,
      col,
      this.readStackTrace(),
    );
  }

  private lookupGlobal(name: string, env?: Map<string, PsValue>): PsValue {
    if (env && env.has(name)) return env.get(name);
    if (this.globals.has(name)) return this.globals.get(name);
    return undefined;
  }

  private assignGlobal(name: string, val: PsValue, env?: Map<string, PsValue>): boolean {
    if (env && env.has(name)) {
      env.set(name, val);
      return true;
    }
    if (this.globals.has(name)) {
      if (this.constGlobals.has(name)) return false;
      this.globals.set(name, val);
      return true;
    }
    if (env) {
      env.set(name, val);
      return true;
    }
    return false;
  }

  private invokeInternal(closure: PsClosure, args: PsValue[], env?: Map<string, PsValue>): PsValue {
    const startFrameDepth = this.frames.length;
    const startStackLen = this.stack.length;
    const startTryLen = this.tryStack.length;

    const pushFrame = (fnClosure: PsClosure, argCount: number, receiver?: PsValue) => {
      if (this.frames.length >= MAX_CALL_FRAMES) {
        throw new PsRuntimeError(
          'Stack overflow: profundidade máxima de chamadas atingida.',
          fnClosure.moduleName,
          1,
          1,
          this.readStackTrace(),
        );
      }
      const base = this.stack.length - argCount - 1;
      if (receiver !== undefined) {
        this.stack[base] = receiver;
      } else if (fnClosure.boundThis !== undefined) {
        this.stack[base] = fnClosure.boundThis;
      }
      // Pad missing optional/default arguments with null
      while (argCount < fnClosure.fn.arity) {
        this.stack.push(null);
        argCount++;
      }
      this.frames.push({ closure: fnClosure, ip: 0, base });
    };

    const callValue = (callee: PsValue, argc: number, line: number, col: number, modName: string, receiver?: PsValue): boolean => {
      if (isPsClosure(callee)) {
        pushFrame(callee, argc, receiver);
        return true; // pushed frame
      }
      if (typeof callee === 'function') {
        const callArgs = argc > 0 ? this.stack.splice(this.stack.length - argc, argc) : [];
        this.stack.pop(); // callee
        // Convert any PS closure callback arguments into callable JS wrappers
        const wrappedArgs = callArgs.map((a) => (isPsClosure(a) ? (...cbArgs: any[]) => this.invokeInternal(a, cbArgs, env) : a));
        const res = receiver !== undefined ? callee.apply(receiver, wrappedArgs) : callee(...wrappedArgs);
        this.stack.push(res === undefined ? null : res);
        return false;
      }
      if (isPsClass(callee)) {
        const instance: PsInstance = {
          __psKind: 'instance',
          klass: callee,
          fields: collectFieldDefaults(callee),
        };
        const callArgs = argc > 0 ? this.stack.splice(this.stack.length - argc, argc) : [];
        this.stack.pop();
        const ctor = findClassMethod(callee, 'constructor') ?? findClassMethod(callee, 'init');
        if (ctor) {
          this.stack.push(instance);
          for (const a of callArgs) this.stack.push(a);
          pushFrame(ctor, callArgs.length, instance);
          return true;
        }
        this.stack.push(instance);
        return false;
      }
      throw new PsRuntimeError(
        `Valor do tipo "${psTypeOf(callee)}" não é chamável.`,
        modName,
        line,
        col,
        this.readStackTrace(),
      );
    };

    const throwValue = (errVal: PsValue, line: number, col: number, modName: string): boolean => {
      if (this.tryStack.length > startTryLen) {
        const handler = this.tryStack.pop()!;
        while (this.frames.length > handler.frameDepth) {
          const popped = this.frames.pop()!;
          this.closeUpvalues(popped.base);
        }
        this.closeUpvalues(handler.stackTop);
        this.stack.length = handler.stackTop;
        const active = this.frames[this.frames.length - 1];
        active.ip = handler.catchIp;
        this.stack.push(errVal);
        return true;
      }
      const msg = typeof errVal === 'string' ? errVal : formatPsValue(errVal);
      throw new PsRuntimeError(msg, modName, line, col, this.readStackTrace());
    };

    // Seed initial call frame
    this.stack.push(closure.boundThis ?? closure);
    for (const a of args) this.stack.push(a);
    pushFrame(closure, args.length, closure.boundThis);

    let stepCount = 0;

    try {
      while (this.frames.length > startFrameDepth) {
        const frame = this.frames[this.frames.length - 1];
        const fn = frame.closure.fn;
        const ins = fn.instructions[frame.ip++];
        if (!ins) {
          this.closeUpvalues(frame.base);
          this.stack.length = frame.base;
          this.frames.pop();
          this.stack.push(null);
          continue;
        }

        if (++stepCount > this.maxInstructions) {
          throw new PsRuntimeError(
            `Limite de instruções excedido (${this.maxInstructions}). Possível loop infinito.`,
            frame.closure.moduleName,
            ins.line,
            ins.col,
            this.readStackTrace(),
          );
        }

        // Breakpoint check (only fires when debugger callback is attached)
        if (this.callbacks.onBreakpointHit && this.breakpoints.size > 0) {
          const bpLines = this.breakpoints.get(frame.closure.moduleName);
          if (bpLines && bpLines.has(ins.line)) {
            if (
              !this.skipNextBpLine ||
              this.skipNextBpLine.moduleName !== frame.closure.moduleName ||
              this.skipNextBpLine.line !== ins.line
            ) {
              this.skipNextBpLine = { moduleName: frame.closure.moduleName, line: ins.line };
              const hit: PsBreakpointHit = {
                moduleName: frame.closure.moduleName,
                line: ins.line,
                col: ins.col,
                callStack: this.readStackTrace(),
                locals: this.readCurrentLocals(),
              };
              this.lastBreakpointHit = hit;
              this.callbacks.onBreakpointHit(hit);
            }
          } else if (this.skipNextBpLine && this.skipNextBpLine.line !== ins.line) {
            this.skipNextBpLine = null;
          }
        }

        const modName = frame.closure.moduleName;
        const constants = fn.constants;

        switch (ins.op) {
          case OpCode.CONST:
            this.stack.push(constants[ins.arg!]);
            break;
          case OpCode.NULL:
            this.stack.push(null);
            break;
          case OpCode.TRUE:
            this.stack.push(true);
            break;
          case OpCode.FALSE:
            this.stack.push(false);
            break;
          case OpCode.POP:
            this.stack.pop();
            break;
          case OpCode.DUP:
            this.stack.push(this.stack[this.stack.length - 1]);
            break;
          case OpCode.SWAP: {
            const a = this.stack[this.stack.length - 1];
            this.stack[this.stack.length - 1] = this.stack[this.stack.length - 2];
            this.stack[this.stack.length - 2] = a;
            break;
          }

          case OpCode.LOAD_LOCAL:
            this.stack.push(this.stack[frame.base + ins.arg!]);
            break;
          case OpCode.STORE_LOCAL:
            this.stack[frame.base + ins.arg!] = this.stack[this.stack.length - 1];
            break;
          case OpCode.LOAD_UPVALUE: {
            const uv = frame.closure.upvalues[ins.arg!];
            this.stack.push(uv.isOpen ? this.stack[uv.location] : uv.closed);
            break;
          }
          case OpCode.STORE_UPVALUE: {
            const uv = frame.closure.upvalues[ins.arg!];
            const val = this.stack[this.stack.length - 1];
            if (uv.isOpen) this.stack[uv.location] = val;
            else uv.closed = val;
            break;
          }
          case OpCode.CLOSE_UPVALUE:
            this.closeUpvalues(this.stack.length - 1);
            this.stack.pop();
            break;

          case OpCode.DEFINE_GLOBAL: {
            const name = String(constants[ins.arg!]);
            const val = this.stack.pop();
            if (env) env.set(name, val);
            else this.globals.set(name, val);
            break;
          }
          case OpCode.DEFINE_CONST_GLOBAL: {
            const name = String(constants[ins.arg!]);
            const val = this.stack.pop();
            if (env) env.set(name, val);
            else {
              this.globals.set(name, val);
              this.constGlobals.add(name);
            }
            break;
          }
          case OpCode.LOAD_GLOBAL: {
            const name = String(constants[ins.arg!]);
            const val = this.lookupGlobal(name, env);
            if (val === undefined) {
              this.stack.push(null);
            } else {
              this.stack.push(val);
            }
            break;
          }
          case OpCode.STORE_GLOBAL: {
            const name = String(constants[ins.arg!]);
            const val = this.stack[this.stack.length - 1];
            const ok = this.assignGlobal(name, val, env);
            if (!ok) {
              throwValue(`Não é possível reatribuir a constante global "${name}".`, ins.line, ins.col, modName);
            }
            break;
          }

          case OpCode.ADD: {
            const b = this.stack.pop();
            const a = this.stack.pop();
            if (typeof a === 'string' || typeof b === 'string') {
              this.stack.push(`${formatPsValue(a)}${formatPsValue(b)}`);
            } else if (a && b && typeof a === 'object' && typeof b === 'object' && 'x' in a && 'y' in a && 'x' in b && 'y' in b) {
              // Native Vector2 / Vector3 addition operator support!
              if ('z' in a && 'z' in b) {
                const v3Ctor = this.globals.get('Vector3');
                this.stack.push(
                  v3Ctor?.new
                    ? v3Ctor.new((Number(a.x) || 0) + (Number(b.x) || 0), (Number(a.y) || 0) + (Number(b.y) || 0), (Number(a.z) || 0) + (Number(b.z) || 0))
                    : { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z },
                );
              } else {
                const v2Ctor = this.globals.get('Vector2');
                this.stack.push(
                  v2Ctor?.new
                    ? v2Ctor.new((Number(a.x) || 0) + (Number(b.x) || 0), (Number(a.y) || 0) + (Number(b.y) || 0))
                    : { x: a.x + b.x, y: a.y + b.y },
                );
              }
            } else {
              this.stack.push((Number(a) || 0) + (Number(b) || 0));
            }
            break;
          }
          case OpCode.CONCAT_STR: {
            const b = this.stack.pop();
            const a = this.stack.pop();
            this.stack.push(`${formatPsValue(a)}${formatPsValue(b)}`);
            break;
          }
          case OpCode.SUB: {
            const b = this.stack.pop();
            const a = this.stack.pop();
            if (a && b && typeof a === 'object' && typeof b === 'object' && 'x' in a && 'y' in a && 'x' in b && 'y' in b) {
              if ('z' in a && 'z' in b) {
                const v3Ctor = this.globals.get('Vector3');
                this.stack.push(
                  v3Ctor?.new
                    ? v3Ctor.new((Number(a.x) || 0) - (Number(b.x) || 0), (Number(a.y) || 0) - (Number(b.y) || 0), (Number(a.z) || 0) - (Number(b.z) || 0))
                    : { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z },
                );
              } else {
                const v2Ctor = this.globals.get('Vector2');
                this.stack.push(
                  v2Ctor?.new
                    ? v2Ctor.new((Number(a.x) || 0) - (Number(b.x) || 0), (Number(a.y) || 0) - (Number(b.y) || 0))
                    : { x: a.x - b.x, y: a.y - b.y },
                );
              }
            } else {
              this.stack.push((Number(a) || 0) - (Number(b) || 0));
            }
            break;
          }
          case OpCode.MUL: {
            const b = this.stack.pop();
            const a = this.stack.pop();
            if (a && typeof a === 'object' && 'x' in a && 'y' in a && typeof b === 'number') {
              if ('z' in a) {
                const v3Ctor = this.globals.get('Vector3');
                this.stack.push(v3Ctor?.new ? v3Ctor.new(a.x * b, a.y * b, a.z * b) : { x: a.x * b, y: a.y * b, z: a.z * b });
              } else {
                const v2Ctor = this.globals.get('Vector2');
                this.stack.push(v2Ctor?.new ? v2Ctor.new(a.x * b, a.y * b) : { x: a.x * b, y: a.y * b });
              }
            } else if (typeof a === 'number' && b && typeof b === 'object' && 'x' in b && 'y' in b) {
              if ('z' in b) {
                const v3Ctor = this.globals.get('Vector3');
                this.stack.push(v3Ctor?.new ? v3Ctor.new(a * b.x, a * b.y, a * b.z) : { x: a * b.x, y: a * b.y, z: a * b.z });
              } else {
                const v2Ctor = this.globals.get('Vector2');
                this.stack.push(v2Ctor?.new ? v2Ctor.new(a * b.x, a * b.y) : { x: a * b.x, y: a * b.y });
              }
            } else {
              this.stack.push((Number(a) || 0) * (Number(b) || 0));
            }
            break;
          }
          case OpCode.DIV: {
            const b = this.stack.pop();
            const a = this.stack.pop();
            this.stack.push((Number(a) || 0) / (Number(b) || 0));
            break;
          }
          case OpCode.MOD: {
            const b = this.stack.pop();
            const a = this.stack.pop();
            this.stack.push((Number(a) || 0) % (Number(b) || 0));
            break;
          }
          case OpCode.POW: {
            const b = this.stack.pop();
            const a = this.stack.pop();
            this.stack.push((Number(a) || 0) ** (Number(b) || 0));
            break;
          }
          case OpCode.NEG: {
            const a = this.stack.pop();
            if (a && typeof a === 'object' && 'x' in a && 'y' in a) {
              this.stack.push('z' in a ? { x: -a.x, y: -a.y, z: -a.z } : { x: -a.x, y: -a.y });
            } else {
              this.stack.push(-(Number(a) || 0));
            }
            break;
          }
          case OpCode.NOT:
            this.stack.push(!isTruthy(this.stack.pop()));
            break;
          case OpCode.EQ: {
            const b = this.stack.pop();
            const a = this.stack.pop();
            this.stack.push(a === b);
            break;
          }
          case OpCode.NEQ: {
            const b = this.stack.pop();
            const a = this.stack.pop();
            this.stack.push(a !== b);
            break;
          }
          case OpCode.LT: {
            const b = this.stack.pop();
            const a = this.stack.pop();
            this.stack.push(a < b);
            break;
          }
          case OpCode.LTE: {
            const b = this.stack.pop();
            const a = this.stack.pop();
            this.stack.push(a <= b);
            break;
          }
          case OpCode.GT: {
            const b = this.stack.pop();
            const a = this.stack.pop();
            this.stack.push(a > b);
            break;
          }
          case OpCode.GTE: {
            const b = this.stack.pop();
            const a = this.stack.pop();
            this.stack.push(a >= b);
            break;
          }
          case OpCode.TYPEOF:
            this.stack.push(psTypeOf(this.stack.pop()));
            break;

          case OpCode.NEW_ARRAY: {
            const count = ins.arg ?? 0;
            const arr = count > 0 ? this.stack.splice(this.stack.length - count, count) : [];
            this.stack.push(arr);
            break;
          }
          case OpCode.NEW_OBJECT: {
            const count = ins.arg ?? 0;
            const obj: Record<string, PsValue> = {};
            const start = this.stack.length - count * 2;
            for (let i = 0; i < count; i++) {
              const k = String(this.stack[start + i * 2]);
              obj[k] = this.stack[start + i * 2 + 1];
            }
            this.stack.length = start;
            this.stack.push(obj);
            break;
          }
          case OpCode.MAKE_RANGE: {
            const end = Math.round(Number(this.stack.pop()) || 0);
            const start = Math.round(Number(this.stack.pop()) || 0);
            const out: number[] = [];
            const step = start <= end ? 1 : -1;
            const maxItems = 10_000;
            for (let n = start; step > 0 ? n < end : n > end; n += step) {
              out.push(n);
              if (out.length >= maxItems) break;
            }
            this.stack.push(out);
            break;
          }
          case OpCode.GET_PROP: {
            const prop = String(constants[ins.arg!]);
            const target = this.stack.pop();
            try {
              this.stack.push(this.getProperty(target, prop, false, modName, ins.line, ins.col));
            } catch (e) {
              if (e instanceof PsRuntimeError) throwValue(e.message, ins.line, ins.col, modName);
              else throw e;
            }
            break;
          }
          case OpCode.GET_PROP_OPT: {
            const prop = String(constants[ins.arg!]);
            const target = this.stack.pop();
            this.stack.push(this.getProperty(target, prop, true, modName, ins.line, ins.col));
            break;
          }
          case OpCode.SET_PROP: {
            const prop = String(constants[ins.arg!]);
            const val = this.stack.pop();
            const target = this.stack.pop();
            try {
              this.setProperty(target, prop, val, modName, ins.line, ins.col);
              this.stack.push(val);
            } catch (e) {
              if (e instanceof PsRuntimeError) throwValue(e.message, ins.line, ins.col, modName);
              else throw e;
            }
            break;
          }
          case OpCode.GET_INDEX: {
            const idx = this.stack.pop();
            const target = this.stack.pop();
            if (target === null || target === undefined) {
              throwValue('Não é possível indexar valor null.', ins.line, ins.col, modName);
              break;
            }
            if (Array.isArray(target) || typeof target === 'string') {
              const i = Number(idx);
              const val = i < 0 ? target[target.length + i] : target[i];
              this.stack.push(val === undefined ? null : val);
            } else if (isPsInstance(target)) {
              const val = target.fields.get(String(idx));
              this.stack.push(val === undefined ? null : val);
            } else {
              const val = target[idx];
              this.stack.push(val === undefined ? null : val);
            }
            break;
          }
          case OpCode.SET_INDEX: {
            const val = this.stack.pop();
            const idx = this.stack.pop();
            const target = this.stack.pop();
            if (target === null || target === undefined) {
              throwValue('Não é possível atribuir índice em valor null.', ins.line, ins.col, modName);
              break;
            }
            if (isPsInstance(target)) {
              target.fields.set(String(idx), val);
            } else {
              target[idx] = val;
            }
            this.stack.push(val);
            break;
          }

          case OpCode.JUMP:
            frame.ip = ins.arg!;
            break;
          case OpCode.JUMP_IF_FALSE:
            if (!isTruthy(this.stack[this.stack.length - 1])) frame.ip = ins.arg!;
            break;
          case OpCode.JUMP_IF_TRUE:
            if (isTruthy(this.stack[this.stack.length - 1])) frame.ip = ins.arg!;
            break;
          case OpCode.JUMP_IF_NOT_NULL: {
            const top = this.stack[this.stack.length - 1];
            if (top !== null && top !== undefined) frame.ip = ins.arg!;
            break;
          }
          case OpCode.LOOP:
            frame.ip = ins.arg!;
            break;

          case OpCode.CLOSURE: {
            const fnProto = constants[ins.arg!] as CompiledFunction;
            const upvalues: PsUpvalue[] = fnProto.upvalues.map((desc) =>
              desc.isLocal ? this.captureUpvalue(frame.base + desc.index) : frame.closure.upvalues[desc.index],
            );
            const newClosure: PsClosure = {
              __psKind: 'closure',
              fn: fnProto,
              upvalues,
              moduleName: modName,
            };
            this.stack.push(newClosure);
            break;
          }

          case OpCode.CALL: {
            const argc = ins.arg ?? 0;
            const callee = this.stack[this.stack.length - 1 - argc];
            try {
              callValue(callee, argc, ins.line, ins.col, modName);
            } catch (e) {
              if (e instanceof PsRuntimeError) throwValue(e.message, ins.line, ins.col, modName);
              else throw e;
            }
            break;
          }

          case OpCode.CALL_METHOD: {
            const methodName = String(constants[ins.arg!]);
            const argc = ins.arg2 ?? 0;
            const receiverIdx = this.stack.length - 1 - argc;
            const receiver = this.stack[receiverIdx];
            try {
              const member = this.getProperty(receiver, methodName, false, modName, ins.line, ins.col);
              this.stack[receiverIdx] = member;
              const passReceiver = isPsInstance(receiver) && isPsClosure(member) ? receiver : undefined;
              callValue(member, argc, ins.line, ins.col, modName, passReceiver);
            } catch (e) {
              if (e instanceof PsRuntimeError) throwValue(e.message, ins.line, ins.col, modName);
              else throw e;
            }
            break;
          }

          case OpCode.NEW_INSTANCE: {
            const argc = ins.arg ?? 0;
            const callee = this.stack[this.stack.length - 1 - argc];
            try {
              callValue(callee, argc, ins.line, ins.col, modName);
            } catch (e) {
              if (e instanceof PsRuntimeError) throwValue(e.message, ins.line, ins.col, modName);
              else throw e;
            }
            break;
          }

          case OpCode.RETURN: {
            const result = this.stack.pop();
            this.closeUpvalues(frame.base);
            this.frames.pop();
            if (this.frames.length === startFrameDepth) {
              this.stack.length = startStackLen;
              return result === undefined ? null : result;
            }
            this.stack.length = frame.base;
            this.stack.push(result === undefined ? null : result);
            break;
          }

          case OpCode.CLASS: {
            const name = String(constants[ins.arg!]);
            const klass: PsClass = {
              __psKind: 'class',
              name,
              superClass: null,
              methods: new Map(),
              staticMethods: new Map(),
              staticFields: new Map(),
              fieldDefaults: new Map(),
            };
            this.stack.push(klass);
            break;
          }
          case OpCode.INHERIT: {
            const sub = this.stack.pop();
            const sup = this.stack.pop();
            if (!isPsClass(sup) || !isPsClass(sub)) {
              throwValue('Superclasse inválida em "extends".', ins.line, ins.col, modName);
              break;
            }
            sub.superClass = sup;
            break;
          }
          case OpCode.METHOD: {
            const name = String(constants[ins.arg!]);
            const method = this.stack.pop() as PsClosure;
            const klass = this.stack.pop() as PsClass;
            klass.methods.set(name, method);
            break;
          }
          case OpCode.STATIC_METHOD: {
            const name = String(constants[ins.arg!]);
            const method = this.stack.pop() as PsClosure;
            const klass = this.stack.pop() as PsClass;
            klass.staticMethods.set(name, method);
            break;
          }
          case OpCode.INIT_FIELD: {
            const name = String(constants[ins.arg!]);
            const val = this.stack.pop();
            const klass = this.stack.pop() as PsClass;
            klass.fieldDefaults.set(name, val);
            break;
          }
          case OpCode.INIT_STATIC_FIELD: {
            const name = String(constants[ins.arg!]);
            const val = this.stack.pop();
            const klass = this.stack.pop() as PsClass;
            klass.staticFields.set(name, val);
            break;
          }
          case OpCode.GET_SUPER: {
            const methodName = String(constants[ins.arg!]);
            const receiver = this.stack.pop() as PsInstance;
            if (!isPsInstance(receiver) || !receiver.klass.superClass) {
              throwValue(`Super método "${methodName}" não encontrado.`, ins.line, ins.col, modName);
              break;
            }
            const method = findClassMethod(receiver.klass.superClass, methodName);
            if (!method) {
              throwValue(`Super método "${methodName}" não encontrado em ${receiver.klass.superClass.name}.`, ins.line, ins.col, modName);
              break;
            }
            this.stack.push(this.bindClosureMethod(method, receiver));
            break;
          }

          case OpCode.IMPORT_MODULE: {
            const spec = String(constants[ins.arg!]);
            const resolved = this.callbacks.resolveModule?.(modName, spec) ?? this.moduleExports.get(spec) ?? null;
            if (!resolved) {
              throwValue(`Módulo "${spec}" não encontrado.`, ins.line, ins.col, modName);
              break;
            }
            this.stack.push(resolved);
            break;
          }
          case OpCode.EXPORT_SYMBOL: {
            const name = String(constants[ins.arg!]);
            const val = this.stack.pop();
            this.activeExports[name] = val;
            break;
          }

          case OpCode.ON_EVENT: {
            const handlerClosure = this.stack.pop();
            const evName = String(this.stack.pop() ?? '');
            const fn = this.toJsCallable(handlerClosure, env);
            if (fn && this.callbacks.onEvent) {
              this.callbacks.onEvent(evName, fn);
            }
            break;
          }
          case OpCode.EMIT_EVENT: {
            const argc = ins.arg ?? 0;
            const argsArr = argc > 0 ? this.stack.splice(this.stack.length - argc, argc) : [];
            const evName = String(this.stack.pop() ?? '');
            this.callbacks.emitEvent?.(evName, argsArr);
            this.stack.push(null);
            break;
          }

          case OpCode.SETUP_TRY:
            this.tryStack.push({
              frameDepth: this.frames.length,
              stackTop: this.stack.length,
              catchIp: ins.arg!,
            });
            break;
          case OpCode.POP_TRY:
            this.tryStack.pop();
            break;
          case OpCode.THROW: {
            const errVal = this.stack.pop();
            throwValue(errVal, ins.line, ins.col, modName);
            break;
          }
        }
      }
    } finally {
      while (this.frames.length > startFrameDepth) {
        const f = this.frames.pop()!;
        this.closeUpvalues(f.base);
      }
      this.tryStack.length = startTryLen;
      this.stack.length = startStackLen;
    }

    return null;
  }
}
