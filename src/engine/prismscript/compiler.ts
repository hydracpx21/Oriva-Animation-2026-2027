/**
 * PRISM Script (PS) — Bytecode Compiler & Disassembler.
 * Compiles AST nodes into compact, JSON-serializable bytecode chunks
 * supporting lexical scoping, closures (upvalues), classes, inheritance,
 * modules (import/export), events (event/on/emit), and try/catch exceptions.
 */

import type {
  BlockStmt,
  ClassDecl,
  Expr,
  FnDecl,
  FnExpr,
  ParamNode,
  Program,
  Stmt,
  VarDecl,
} from './ast';
import { lexPrismScript } from './lexer';
import { parsePrismScript } from './parser';
import type { PsDiagnostic } from './tokens';

export enum OpCode {
  // Constants & Stack
  CONST = 0,
  NULL = 1,
  TRUE = 2,
  FALSE = 3,
  POP = 4,
  DUP = 5,
  SWAP = 6,

  // Variables & Closures
  LOAD_LOCAL = 10,
  STORE_LOCAL = 11,
  LOAD_UPVALUE = 12,
  STORE_UPVALUE = 13,
  CLOSE_UPVALUE = 14,
  LOAD_GLOBAL = 15,
  STORE_GLOBAL = 16,
  DEFINE_GLOBAL = 17,
  DEFINE_CONST_GLOBAL = 18,

  // Operators
  ADD = 20,
  SUB = 21,
  MUL = 22,
  DIV = 23,
  MOD = 24,
  POW = 25,
  NEG = 26,
  NOT = 27,
  EQ = 28,
  NEQ = 29,
  LT = 30,
  LTE = 31,
  GT = 32,
  GTE = 33,
  TYPEOF = 34,
  CONCAT_STR = 35,

  // Collections & Properties
  NEW_ARRAY = 40,
  NEW_OBJECT = 41,
  GET_PROP = 42,
  GET_PROP_OPT = 43,
  SET_PROP = 44,
  GET_INDEX = 45,
  SET_INDEX = 46,
  MAKE_RANGE = 47,

  // Control Flow
  JUMP = 50,
  JUMP_IF_FALSE = 51,
  JUMP_IF_TRUE = 52,
  JUMP_IF_NOT_NULL = 53,
  LOOP = 54,

  // Functions & Calls
  CLOSURE = 60,
  CALL = 61,
  CALL_METHOD = 62,
  RETURN = 63,

  // Classes & OOP
  CLASS = 70,
  INHERIT = 71,
  METHOD = 72,
  STATIC_METHOD = 73,
  GET_SUPER = 74,
  NEW_INSTANCE = 75,
  INIT_FIELD = 76,
  INIT_STATIC_FIELD = 77,

  // Modules
  IMPORT_MODULE = 80,
  EXPORT_SYMBOL = 81,

  // Events
  ON_EVENT = 85,
  EMIT_EVENT = 86,

  // Exceptions
  SETUP_TRY = 90,
  POP_TRY = 91,
  THROW = 92,
}

export const OPCODE_NAMES: Record<number, string> = Object.fromEntries(
  Object.entries(OpCode)
    .filter(([, v]) => typeof v === 'number')
    .map(([k, v]) => [v as number, k]),
);

export interface UpvalueDescriptor {
  index: number;
  isLocal: boolean;
}

export interface CompiledInstruction {
  op: OpCode;
  arg?: number;
  arg2?: number;
  line: number;
  col: number;
}

export interface CompiledFunction {
  name: string;
  arity: number;
  paramNames: string[];
  localNames: string[];
  instructions: CompiledInstruction[];
  constants: Array<string | number | boolean | null | CompiledFunction>;
  upvalues: UpvalueDescriptor[];
  isMethod?: boolean;
  isConstructor?: boolean;
}

export interface CompiledModule {
  version: 1;
  name: string;
  entry: CompiledFunction;
  exports: string[];
  diagnostics: PsDiagnostic[];
  valid: boolean;
  instructionCount: number;
  constantCount: number;
  bytecodeBytes: number;
  durationMs: number;
}

interface Local {
  name: string;
  depth: number;
  isConst: boolean;
  isCaptured: boolean;
}

interface LoopCtx {
  continueTarget: number;
  breakPatches: number[];
  continuePatches: number[];
  scopeDepth: number;
}

interface CompilerFrame {
  enclosing: CompilerFrame | null;
  fn: CompiledFunction;
  locals: Local[];
  upvalues: UpvalueDescriptor[];
  scopeDepth: number;
  loops: LoopCtx[];
  inClass: boolean;
  hasSuper: boolean;
}

function countChunkStats(fn: CompiledFunction): { instructions: number; constants: number } {
  let instructions = fn.instructions.length;
  let constants = fn.constants.length;
  for (const c of fn.constants) {
    if (c && typeof c === 'object' && 'instructions' in c) {
      const sub = countChunkStats(c);
      instructions += sub.instructions;
      constants += sub.constants;
    }
  }
  return { instructions, constants };
}

export function compileProgramToBytecode(
  program: Program,
  moduleName = 'main.ps',
  initialDiagnostics: PsDiagnostic[] = [],
): CompiledModule {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const diagnostics: PsDiagnostic[] = [...initialDiagnostics];
  const exportsList: string[] = [];
  let hiddenCounter = 0;

  const addError = (code: string, message: string, line: number, col: number) => {
    diagnostics.push({ severity: 'error', code, message, line, col, phase: 'compile' });
  };

  const makeFrame = (
    enclosing: CompilerFrame | null,
    name: string,
    arity = 0,
    isMethod = false,
    isConstructor = false,
  ): CompilerFrame => {
    const locals: Local[] = [];
    if (isMethod) {
      locals.push({ name: 'this', depth: 0, isConst: true, isCaptured: false });
    } else {
      locals.push({ name: '', depth: 0, isConst: true, isCaptured: false });
    }
    return {
      enclosing,
      fn: {
        name,
        arity,
        paramNames: [],
        localNames: isMethod ? ['this'] : ['<fn>'],
        instructions: [],
        constants: [],
        upvalues: [],
        isMethod,
        isConstructor,
      },
      locals,
      upvalues: [],
      scopeDepth: 0,
      loops: [],
      inClass: enclosing?.inClass ?? false,
      hasSuper: enclosing?.hasSuper ?? false,
    };
  };

  let frame = makeFrame(null, '<module>', 0, false, false);

  const cur = () => frame.fn;

  const emit = (op: OpCode, line: number, col: number, arg?: number, arg2?: number): number => {
    const idx = cur().instructions.length;
    const ins: CompiledInstruction = { op, line, col };
    if (arg !== undefined) ins.arg = arg;
    if (arg2 !== undefined) ins.arg2 = arg2;
    cur().instructions.push(ins);
    return idx;
  };

  const emitJump = (op: OpCode, line: number, col: number): number => {
    return emit(op, line, col, -1);
  };

  const patchJump = (idx: number) => {
    const target = cur().instructions.length;
    cur().instructions[idx].arg = target;
  };

  const emitLoop = (loopStart: number, line: number, col: number) => {
    emit(OpCode.LOOP, line, col, loopStart);
  };

  const addConst = (val: string | number | boolean | null | CompiledFunction): number => {
    if (val === null || typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
      const existing = cur().constants.findIndex((c) => c === val);
      if (existing !== -1) return existing;
    }
    cur().constants.push(val);
    return cur().constants.length - 1;
  };

  const beginScope = () => {
    frame.scopeDepth++;
  };

  const endScope = (line: number, col: number) => {
    frame.scopeDepth--;
    while (frame.locals.length > 0 && frame.locals[frame.locals.length - 1].depth > frame.scopeDepth) {
      const local = frame.locals.pop()!;
      if (local.isCaptured) {
        emit(OpCode.CLOSE_UPVALUE, line, col);
      } else {
        emit(OpCode.POP, line, col);
      }
    }
  };

  const declareLocal = (name: string, isConst: boolean, line: number, col: number): number => {
    if (frame.scopeDepth === 0) return -1;
    for (let i = frame.locals.length - 1; i >= 0; i--) {
      const loc = frame.locals[i];
      if (loc.depth < frame.scopeDepth) break;
      if (loc.name === name) {
        addError('PS3001', `Variável "${name}" já declarada neste escopo.`, line, col);
        break;
      }
    }
    const slot = frame.locals.length;
    frame.locals.push({ name, depth: frame.scopeDepth, isConst, isCaptured: false });
    if (frame.fn.localNames.length <= slot) frame.fn.localNames.push(name);
    else frame.fn.localNames[slot] = name;
    return slot;
  };

  const resolveLocal = (f: CompilerFrame, name: string): { slot: number; isConst: boolean } | null => {
    for (let i = f.locals.length - 1; i >= 0; i--) {
      if (f.locals[i].name === name) {
        return { slot: i, isConst: f.locals[i].isConst };
      }
    }
    return null;
  };

  const addUpvalue = (f: CompilerFrame, index: number, isLocal: boolean): number => {
    for (let i = 0; i < f.upvalues.length; i++) {
      const u = f.upvalues[i];
      if (u.index === index && u.isLocal === isLocal) return i;
    }
    f.upvalues.push({ index, isLocal });
    return f.upvalues.length - 1;
  };

  const resolveUpvalue = (f: CompilerFrame, name: string): number => {
    if (!f.enclosing) return -1;
    const local = resolveLocal(f.enclosing, name);
    if (local !== null) {
      f.enclosing.locals[local.slot].isCaptured = true;
      return addUpvalue(f, local.slot, true);
    }
    const up = resolveUpvalue(f.enclosing, name);
    if (up !== -1) {
      return addUpvalue(f, up, false);
    }
    return -1;
  };

  const compileFunctionBody = (
    name: string,
    params: ParamNode[],
    body: BlockStmt,
    line: number,
    col: number,
    isMethod = false,
    isConstructor = false,
  ): CompiledFunction => {
    const parent = frame;
    frame = makeFrame(parent, name, params.length, isMethod, isConstructor);
    frame.inClass = isMethod;
    frame.hasSuper = isMethod ? parent.hasSuper : false;
    beginScope();

    frame.fn.paramNames = params.map((p) => p.name);
    for (const p of params) {
      const slot = declareLocal(p.name, false, p.line, p.col);
      if (p.defaultValue && slot !== -1) {
        emit(OpCode.LOAD_LOCAL, p.line, p.col, slot);
        emit(OpCode.NULL, p.line, p.col);
        emit(OpCode.NEQ, p.line, p.col);
        const skipDefault = emitJump(OpCode.JUMP_IF_TRUE, p.line, p.col);
        emit(OpCode.POP, p.line, p.col);
        compileExpr(p.defaultValue);
        emit(OpCode.STORE_LOCAL, p.line, p.col, slot);
        const skipAfter = emitJump(OpCode.JUMP, p.line, p.col);
        patchJump(skipDefault);
        emit(OpCode.POP, p.line, p.col);
        patchJump(skipAfter);
      }
    }

    for (const s of body.statements) {
      compileStmt(s);
    }

    // Implicit return
    if (isConstructor) {
      emit(OpCode.LOAD_LOCAL, line, col, 0); // return `this`
    } else {
      emit(OpCode.NULL, line, col);
    }
    emit(OpCode.RETURN, line, col);

    const compiledFn = frame.fn;
    compiledFn.upvalues = [...frame.upvalues];
    frame = parent;
    return compiledFn;
  };

  const compileVarDecl = (stmt: VarDecl) => {
    if (stmt.init) {
      compileExpr(stmt.init);
    } else {
      emit(OpCode.NULL, stmt.line, stmt.col);
    }
    if (frame.scopeDepth > 0) {
      const slot = declareLocal(stmt.name, stmt.isConst, stmt.line, stmt.col);
      // Leave value on stack at slot position (already at top of stack)
      void slot;
    } else {
      const nameConst = addConst(stmt.name);
      emit(stmt.isConst ? OpCode.DEFINE_CONST_GLOBAL : OpCode.DEFINE_GLOBAL, stmt.line, stmt.col, nameConst);
    }
  };

  const compileFnDecl = (stmt: FnDecl) => {
    if (frame.scopeDepth > 0) {
      declareLocal(stmt.name, false, stmt.line, stmt.col);
    }
    const fnObj = compileFunctionBody(stmt.name, stmt.params, stmt.body, stmt.line, stmt.col, false, false);
    const idx = addConst(fnObj);
    emit(OpCode.CLOSURE, stmt.line, stmt.col, idx);
    if (frame.scopeDepth === 0) {
      const nameConst = addConst(stmt.name);
      emit(OpCode.DEFINE_GLOBAL, stmt.line, stmt.col, nameConst);
    }
  };

  const compileClassDecl = (stmt: ClassDecl) => {
    const classNameIdx = addConst(stmt.name);
    emit(OpCode.CLASS, stmt.line, stmt.col, classNameIdx);

    if (frame.scopeDepth > 0) {
      declareLocal(stmt.name, false, stmt.line, stmt.col);
    } else {
      emit(OpCode.DEFINE_GLOBAL, stmt.line, stmt.col, classNameIdx);
    }

    const emitLoadClass = () => {
      const loc = resolveLocal(frame, stmt.name);
      if (loc) emit(OpCode.LOAD_LOCAL, stmt.line, stmt.col, loc.slot);
      else emit(OpCode.LOAD_GLOBAL, stmt.line, stmt.col, classNameIdx);
    };

    const prevHasSuper = frame.hasSuper;
    if (stmt.superClass) {
      const supIdx = addConst(stmt.superClass);
      const supLoc = resolveLocal(frame, stmt.superClass);
      if (supLoc) emit(OpCode.LOAD_LOCAL, stmt.line, stmt.col, supLoc.slot);
      else emit(OpCode.LOAD_GLOBAL, stmt.line, stmt.col, supIdx);
      emitLoadClass();
      emit(OpCode.INHERIT, stmt.line, stmt.col);
      frame.hasSuper = true;
    } else {
      frame.hasSuper = false;
    }

    // Class fields (instance defaults and static fields)
    for (const field of stmt.fields) {
      emitLoadClass();
      if (field.init) compileExpr(field.init);
      else emit(OpCode.NULL, field.line, field.col);
      const fNameIdx = addConst(field.name);
      emit(field.isStatic ? OpCode.INIT_STATIC_FIELD : OpCode.INIT_FIELD, field.line, field.col, fNameIdx);
    }

    // Class methods
    for (const method of stmt.methods) {
      emitLoadClass();
      const fnObj = compileFunctionBody(
        method.name,
        method.params,
        method.body,
        method.line,
        method.col,
        !method.isStatic,
        !method.isStatic && (method.name === 'constructor' || method.name === 'init'),
      );
      const fnIdx = addConst(fnObj);
      emit(OpCode.CLOSURE, method.line, method.col, fnIdx);
      const mNameIdx = addConst(method.name);
      emit(method.isStatic ? OpCode.STATIC_METHOD : OpCode.METHOD, method.line, method.col, mNameIdx);
    }

    frame.hasSuper = prevHasSuper;
  };

  const compileStmt = (stmt: Stmt) => {
    switch (stmt.kind) {
      case 'EmptyStmt':
        return;

      case 'VarDecl':
        compileVarDecl(stmt);
        return;

      case 'FnDecl':
        compileFnDecl(stmt);
        return;

      case 'ClassDecl':
        compileClassDecl(stmt);
        return;

      case 'EventDecl':
        // Event declaration is metadata; emits work with or without explicit decl
        return;

      case 'ImportDecl': {
        const srcIdx = addConst(stmt.source);
        emit(OpCode.IMPORT_MODULE, stmt.line, stmt.col, srcIdx);
        if (stmt.namespaceAlias) {
          if (frame.scopeDepth > 0) {
            declareLocal(stmt.namespaceAlias, true, stmt.line, stmt.col);
          } else {
            emit(OpCode.DEFINE_CONST_GLOBAL, stmt.line, stmt.col, addConst(stmt.namespaceAlias));
          }
          return;
        }
        if (stmt.defaultImport) {
          emit(OpCode.DUP, stmt.line, stmt.col);
          const defIdx = addConst('default');
          emit(OpCode.GET_PROP_OPT, stmt.line, stmt.col, defIdx);
          if (frame.scopeDepth > 0) {
            declareLocal(stmt.defaultImport, true, stmt.line, stmt.col);
          } else {
            emit(OpCode.DEFINE_CONST_GLOBAL, stmt.line, stmt.col, addConst(stmt.defaultImport));
          }
        }
        for (const spec of stmt.specifiers) {
          emit(OpCode.DUP, stmt.line, stmt.col);
          emit(OpCode.GET_PROP, stmt.line, stmt.col, addConst(spec.imported));
          if (frame.scopeDepth > 0) {
            declareLocal(spec.local, true, stmt.line, stmt.col);
          } else {
            emit(OpCode.DEFINE_CONST_GLOBAL, stmt.line, stmt.col, addConst(spec.local));
          }
        }
        emit(OpCode.POP, stmt.line, stmt.col);
        return;
      }

      case 'ExportDecl': {
        compileStmt(stmt.declaration);
        if (stmt.declaration.kind === 'EventDecl') return;
        const symName = stmt.declaration.name;
        exportsList.push(symName);
        const nameIdx = addConst(symName);
        const loc = resolveLocal(frame, symName);
        if (loc) emit(OpCode.LOAD_LOCAL, stmt.line, stmt.col, loc.slot);
        else emit(OpCode.LOAD_GLOBAL, stmt.line, stmt.col, nameIdx);
        emit(OpCode.EXPORT_SYMBOL, stmt.line, stmt.col, nameIdx);
        return;
      }

      case 'OnEventStmt': {
        const nameIdx = addConst(stmt.eventName);
        emit(OpCode.CONST, stmt.line, stmt.col, nameIdx);
        const fnObj = compileFunctionBody(`on_${stmt.eventName}`, stmt.params, stmt.body, stmt.line, stmt.col, false, false);
        const fnIdx = addConst(fnObj);
        emit(OpCode.CLOSURE, stmt.line, stmt.col, fnIdx);
        emit(OpCode.ON_EVENT, stmt.line, stmt.col);
        return;
      }

      case 'BlockStmt':
        beginScope();
        for (const s of stmt.statements) compileStmt(s);
        endScope(stmt.line, stmt.col);
        return;

      case 'ExprStmt':
        compileExpr(stmt.expression);
        emit(OpCode.POP, stmt.line, stmt.col);
        return;

      case 'IfStmt': {
        compileExpr(stmt.condition);
        const thenJump = emitJump(OpCode.JUMP_IF_FALSE, stmt.line, stmt.col);
        emit(OpCode.POP, stmt.line, stmt.col);
        compileStmt(stmt.thenBranch);
        const elseJump = emitJump(OpCode.JUMP, stmt.line, stmt.col);
        patchJump(thenJump);
        emit(OpCode.POP, stmt.line, stmt.col);
        if (stmt.elseBranch) compileStmt(stmt.elseBranch);
        patchJump(elseJump);
        return;
      }

      case 'WhileStmt': {
        const loopStart = cur().instructions.length;
        const loopCtx: LoopCtx = {
          continueTarget: loopStart,
          breakPatches: [],
          continuePatches: [],
          scopeDepth: frame.scopeDepth,
        };
        frame.loops.push(loopCtx);
        compileExpr(stmt.condition);
        const exitJump = emitJump(OpCode.JUMP_IF_FALSE, stmt.line, stmt.col);
        emit(OpCode.POP, stmt.line, stmt.col);
        compileStmt(stmt.body);
        emitLoop(loopStart, stmt.line, stmt.col);
        patchJump(exitJump);
        emit(OpCode.POP, stmt.line, stmt.col);
        frame.loops.pop();
        for (const bp of loopCtx.breakPatches) patchJump(bp);
        return;
      }

      case 'DoWhileStmt': {
        const loopStart = cur().instructions.length;
        const loopCtx: LoopCtx = {
          continueTarget: -1,
          breakPatches: [],
          continuePatches: [],
          scopeDepth: frame.scopeDepth,
        };
        frame.loops.push(loopCtx);
        compileStmt(stmt.body);
        const condStart = cur().instructions.length;
        for (const cp of loopCtx.continuePatches) cur().instructions[cp].arg = condStart;
        compileExpr(stmt.condition);
        const repeatJump = emitJump(OpCode.JUMP_IF_TRUE, stmt.line, stmt.col);
        emit(OpCode.POP, stmt.line, stmt.col);
        const exitJump = emitJump(OpCode.JUMP, stmt.line, stmt.col);
        patchJump(repeatJump);
        emit(OpCode.POP, stmt.line, stmt.col);
        emitLoop(loopStart, stmt.line, stmt.col);
        patchJump(exitJump);
        frame.loops.pop();
        for (const bp of loopCtx.breakPatches) patchJump(bp);
        return;
      }

      case 'ForStmt': {
        beginScope();
        if (stmt.init) {
          if (stmt.init.kind === 'VarDecl') compileVarDecl(stmt.init);
          else {
            compileExpr(stmt.init);
            emit(OpCode.POP, stmt.line, stmt.col);
          }
        }
        let loopStart = cur().instructions.length;
        const loopCtx: LoopCtx = {
          continueTarget: -1,
          breakPatches: [],
          continuePatches: [],
          scopeDepth: frame.scopeDepth,
        };
        frame.loops.push(loopCtx);

        let exitJump = -1;
        if (stmt.condition) {
          compileExpr(stmt.condition);
          exitJump = emitJump(OpCode.JUMP_IF_FALSE, stmt.line, stmt.col);
          emit(OpCode.POP, stmt.line, stmt.col);
        }

        compileStmt(stmt.body);

        const updateStart = cur().instructions.length;
        for (const cp of loopCtx.continuePatches) cur().instructions[cp].arg = updateStart;
        if (stmt.update) {
          compileExpr(stmt.update);
          emit(OpCode.POP, stmt.line, stmt.col);
        }
        emitLoop(loopStart, stmt.line, stmt.col);
        if (exitJump !== -1) {
          patchJump(exitJump);
          emit(OpCode.POP, stmt.line, stmt.col);
        }
        frame.loops.pop();
        for (const bp of loopCtx.breakPatches) patchJump(bp);
        endScope(stmt.line, stmt.col);
        return;
      }

      case 'ForInStmt': {
        beginScope();
        const iterVar = `__iter_${++hiddenCounter}`;
        const idxVar = `__idx_${hiddenCounter}`;
        const lenVar = `__len_${hiddenCounter}`;

        compileExpr(stmt.iterable);
        const iterSlot = declareLocal(iterVar, true, stmt.line, stmt.col);

        emit(OpCode.CONST, stmt.line, stmt.col, addConst(0));
        const idxSlot = declareLocal(idxVar, false, stmt.line, stmt.col);

        emit(OpCode.LOAD_LOCAL, stmt.line, stmt.col, iterSlot);
        emit(OpCode.GET_PROP, stmt.line, stmt.col, addConst('length'));
        const lenSlot = declareLocal(lenVar, true, stmt.line, stmt.col);

        const loopStart = cur().instructions.length;
        const loopCtx: LoopCtx = {
          continueTarget: -1,
          breakPatches: [],
          continuePatches: [],
          scopeDepth: frame.scopeDepth,
        };
        frame.loops.push(loopCtx);

        emit(OpCode.LOAD_LOCAL, stmt.line, stmt.col, idxSlot);
        emit(OpCode.LOAD_LOCAL, stmt.line, stmt.col, lenSlot);
        emit(OpCode.LT, stmt.line, stmt.col);
        const exitJump = emitJump(OpCode.JUMP_IF_FALSE, stmt.line, stmt.col);
        emit(OpCode.POP, stmt.line, stmt.col);

        beginScope();
        emit(OpCode.LOAD_LOCAL, stmt.line, stmt.col, iterSlot);
        emit(OpCode.LOAD_LOCAL, stmt.line, stmt.col, idxSlot);
        emit(OpCode.GET_INDEX, stmt.line, stmt.col);
        declareLocal(stmt.varName, false, stmt.line, stmt.col);
        compileStmt(stmt.body);
        endScope(stmt.line, stmt.col);

        const incStart = cur().instructions.length;
        for (const cp of loopCtx.continuePatches) cur().instructions[cp].arg = incStart;
        emit(OpCode.LOAD_LOCAL, stmt.line, stmt.col, idxSlot);
        emit(OpCode.CONST, stmt.line, stmt.col, addConst(1));
        emit(OpCode.ADD, stmt.line, stmt.col);
        emit(OpCode.STORE_LOCAL, stmt.line, stmt.col, idxSlot);
        emit(OpCode.POP, stmt.line, stmt.col);

        emitLoop(loopStart, stmt.line, stmt.col);
        patchJump(exitJump);
        emit(OpCode.POP, stmt.line, stmt.col);
        frame.loops.pop();
        for (const bp of loopCtx.breakPatches) patchJump(bp);
        endScope(stmt.line, stmt.col);
        return;
      }

      case 'ReturnStmt':
        if (frame.enclosing === null) {
          addError('PS3002', '"return" só pode ser usado dentro de uma função.', stmt.line, stmt.col);
        }
        if (stmt.value) {
          compileExpr(stmt.value);
        } else if (frame.fn.isConstructor) {
          emit(OpCode.LOAD_LOCAL, stmt.line, stmt.col, 0);
        } else {
          emit(OpCode.NULL, stmt.line, stmt.col);
        }
        emit(OpCode.RETURN, stmt.line, stmt.col);
        return;

      case 'BreakStmt': {
        if (frame.loops.length === 0) {
          addError('PS3003', '"break" só pode ser usado dentro de um loop.', stmt.line, stmt.col);
          return;
        }
        const loop = frame.loops[frame.loops.length - 1];
        for (let i = frame.locals.length - 1; i >= 0 && frame.locals[i].depth > loop.scopeDepth; i--) {
          emit(frame.locals[i].isCaptured ? OpCode.CLOSE_UPVALUE : OpCode.POP, stmt.line, stmt.col);
        }
        loop.breakPatches.push(emitJump(OpCode.JUMP, stmt.line, stmt.col));
        return;
      }

      case 'ContinueStmt': {
        if (frame.loops.length === 0) {
          addError('PS3004', '"continue" só pode ser usado dentro de um loop.', stmt.line, stmt.col);
          return;
        }
        const loop = frame.loops[frame.loops.length - 1];
        for (let i = frame.locals.length - 1; i >= 0 && frame.locals[i].depth > loop.scopeDepth; i--) {
          emit(frame.locals[i].isCaptured ? OpCode.CLOSE_UPVALUE : OpCode.POP, stmt.line, stmt.col);
        }
        if (loop.continueTarget >= 0) {
          emitLoop(loop.continueTarget, stmt.line, stmt.col);
        } else {
          loop.continuePatches.push(emitJump(OpCode.JUMP, stmt.line, stmt.col));
        }
        return;
      }

      case 'ThrowStmt':
        compileExpr(stmt.argument);
        emit(OpCode.THROW, stmt.line, stmt.col);
        return;

      case 'TryStmt': {
        const tryJump = emitJump(OpCode.SETUP_TRY, stmt.line, stmt.col);
        compileStmt(stmt.tryBlock);
        emit(OpCode.POP_TRY, stmt.line, stmt.col);
        const endJump = emitJump(OpCode.JUMP, stmt.line, stmt.col);
        patchJump(tryJump);
        beginScope();
        if (stmt.catchParam) {
          declareLocal(stmt.catchParam, false, stmt.catchBlock.line, stmt.catchBlock.col);
        } else {
          emit(OpCode.POP, stmt.catchBlock.line, stmt.catchBlock.col);
        }
        for (const s of stmt.catchBlock.statements) compileStmt(s);
        endScope(stmt.catchBlock.line, stmt.catchBlock.col);
        patchJump(endJump);
        return;
      }
    }
  };

  const emitLoadIdent = (name: string, line: number, col: number) => {
    const loc = resolveLocal(frame, name);
    if (loc !== null) {
      emit(OpCode.LOAD_LOCAL, line, col, loc.slot);
      return;
    }
    const up = resolveUpvalue(frame, name);
    if (up !== -1) {
      emit(OpCode.LOAD_UPVALUE, line, col, up);
      return;
    }
    emit(OpCode.LOAD_GLOBAL, line, col, addConst(name));
  };

  const emitStoreIdent = (name: string, line: number, col: number) => {
    const loc = resolveLocal(frame, name);
    if (loc !== null) {
      if (loc.isConst) {
        addError('PS3005', `Não é permitido reatribuir a constante "${name}".`, line, col);
      }
      emit(OpCode.STORE_LOCAL, line, col, loc.slot);
      return;
    }
    const up = resolveUpvalue(frame, name);
    if (up !== -1) {
      emit(OpCode.STORE_UPVALUE, line, col, up);
      return;
    }
    emit(OpCode.STORE_GLOBAL, line, col, addConst(name));
  };

  const emitCompoundOp = (op: string, line: number, col: number) => {
    switch (op) {
      case '+=': emit(OpCode.ADD, line, col); break;
      case '-=': emit(OpCode.SUB, line, col); break;
      case '*=': emit(OpCode.MUL, line, col); break;
      case '/=': emit(OpCode.DIV, line, col); break;
      case '%=': emit(OpCode.MOD, line, col); break;
    }
  };

  const compileExpr = (expr: Expr) => {
    switch (expr.kind) {
      case 'LiteralExpr':
        if (expr.value === null) emit(OpCode.NULL, expr.line, expr.col);
        else if (expr.value === true) emit(OpCode.TRUE, expr.line, expr.col);
        else if (expr.value === false) emit(OpCode.FALSE, expr.line, expr.col);
        else emit(OpCode.CONST, expr.line, expr.col, addConst(expr.value));
        return;

      case 'TemplateExpr': {
        emit(OpCode.CONST, expr.line, expr.col, addConst(expr.quasis[0] ?? ''));
        for (let i = 0; i < expr.expressions.length; i++) {
          compileExpr(expr.expressions[i]);
          emit(OpCode.CONCAT_STR, expr.line, expr.col);
          const q = expr.quasis[i + 1] ?? '';
          if (q.length > 0) {
            emit(OpCode.CONST, expr.line, expr.col, addConst(q));
            emit(OpCode.CONCAT_STR, expr.line, expr.col);
          }
        }
        return;
      }

      case 'IdentifierExpr':
        emitLoadIdent(expr.name, expr.line, expr.col);
        return;

      case 'ThisExpr':
        if (!frame.inClass) {
          addError('PS3006', '"this" só pode ser usado dentro de um método de classe.', expr.line, expr.col);
        }
        emitLoadIdent('this', expr.line, expr.col);
        return;

      case 'SuperExpr':
        if (!frame.inClass || !frame.hasSuper) {
          addError('PS3007', '"super" só pode ser usado dentro de uma subclasse.', expr.line, expr.col);
          emit(OpCode.NULL, expr.line, expr.col);
          return;
        }
        emitLoadIdent('this', expr.line, expr.col);
        emit(OpCode.GET_SUPER, expr.line, expr.col, addConst(expr.method));
        return;

      case 'ArrayExpr':
        for (const el of expr.elements) compileExpr(el);
        emit(OpCode.NEW_ARRAY, expr.line, expr.col, expr.elements.length);
        return;

      case 'ObjectExpr':
        for (const p of expr.properties) {
          emit(OpCode.CONST, expr.line, expr.col, addConst(p.key));
          compileExpr(p.value);
        }
        emit(OpCode.NEW_OBJECT, expr.line, expr.col, expr.properties.length);
        return;

      case 'UnaryExpr':
        compileExpr(expr.operand);
        if (expr.op === '-') emit(OpCode.NEG, expr.line, expr.col);
        else if (expr.op === '!' || expr.op === 'not') emit(OpCode.NOT, expr.line, expr.col);
        else if (expr.op === 'typeof') emit(OpCode.TYPEOF, expr.line, expr.col);
        return;

      case 'BinaryExpr': {
        // Compile-time constant folding for pure numeric literals
        if (expr.left.kind === 'LiteralExpr' && expr.right.kind === 'LiteralExpr') {
          const lv = expr.left.value;
          const rv = expr.right.value;
          if (typeof lv === 'number' && typeof rv === 'number') {
            let folded: number | boolean | null = null;
            if (expr.op === '+') folded = lv + rv;
            else if (expr.op === '-') folded = lv - rv;
            else if (expr.op === '*') folded = lv * rv;
            else if (expr.op === '/' && rv !== 0) folded = lv / rv;
            else if (expr.op === '%' && rv !== 0) folded = lv % rv;
            else if (expr.op === '**') folded = lv ** rv;
            else if (expr.op === '==') folded = lv === rv;
            else if (expr.op === '!=') folded = lv !== rv;
            else if (expr.op === '<') folded = lv < rv;
            else if (expr.op === '<=') folded = lv <= rv;
            else if (expr.op === '>') folded = lv > rv;
            else if (expr.op === '>=') folded = lv >= rv;
            if (folded !== null) {
              if (folded === true) emit(OpCode.TRUE, expr.line, expr.col);
              else if (folded === false) emit(OpCode.FALSE, expr.line, expr.col);
              else emit(OpCode.CONST, expr.line, expr.col, addConst(folded));
              return;
            }
          }
        }
        compileExpr(expr.left);
        compileExpr(expr.right);
        switch (expr.op) {
          case '+': emit(OpCode.ADD, expr.line, expr.col); break;
          case '-': emit(OpCode.SUB, expr.line, expr.col); break;
          case '*': emit(OpCode.MUL, expr.line, expr.col); break;
          case '/': emit(OpCode.DIV, expr.line, expr.col); break;
          case '%': emit(OpCode.MOD, expr.line, expr.col); break;
          case '**': emit(OpCode.POW, expr.line, expr.col); break;
          case '==': emit(OpCode.EQ, expr.line, expr.col); break;
          case '!=': emit(OpCode.NEQ, expr.line, expr.col); break;
          case '<': emit(OpCode.LT, expr.line, expr.col); break;
          case '<=': emit(OpCode.LTE, expr.line, expr.col); break;
          case '>': emit(OpCode.GT, expr.line, expr.col); break;
          case '>=': emit(OpCode.GTE, expr.line, expr.col); break;
        }
        return;
      }

      case 'LogicalExpr':
        if (expr.op === 'and') {
          compileExpr(expr.left);
          const endJump = emitJump(OpCode.JUMP_IF_FALSE, expr.line, expr.col);
          emit(OpCode.POP, expr.line, expr.col);
          compileExpr(expr.right);
          patchJump(endJump);
        } else {
          compileExpr(expr.left);
          const endJump = emitJump(OpCode.JUMP_IF_TRUE, expr.line, expr.col);
          emit(OpCode.POP, expr.line, expr.col);
          compileExpr(expr.right);
          patchJump(endJump);
        }
        return;

      case 'NullishExpr': {
        compileExpr(expr.left);
        const endJump = emitJump(OpCode.JUMP_IF_NOT_NULL, expr.line, expr.col);
        emit(OpCode.POP, expr.line, expr.col);
        compileExpr(expr.right);
        patchJump(endJump);
        return;
      }

      case 'RangeExpr':
        compileExpr(expr.start);
        compileExpr(expr.end);
        emit(OpCode.MAKE_RANGE, expr.line, expr.col);
        return;

      case 'TernaryExpr': {
        compileExpr(expr.condition);
        const elseJump = emitJump(OpCode.JUMP_IF_FALSE, expr.line, expr.col);
        emit(OpCode.POP, expr.line, expr.col);
        compileExpr(expr.consequent);
        const endJump = emitJump(OpCode.JUMP, expr.line, expr.col);
        patchJump(elseJump);
        emit(OpCode.POP, expr.line, expr.col);
        compileExpr(expr.alternate);
        patchJump(endJump);
        return;
      }

      case 'AssignExpr': {
        const t = expr.target;
        if (t.kind === 'IdentifierExpr') {
          if (expr.op === '=') {
            compileExpr(expr.value);
          } else {
            emitLoadIdent(t.name, expr.line, expr.col);
            compileExpr(expr.value);
            emitCompoundOp(expr.op, expr.line, expr.col);
          }
          emitStoreIdent(t.name, expr.line, expr.col);
        } else if (t.kind === 'MemberExpr') {
          const propIdx = addConst(t.property);
          if (expr.op === '=') {
            compileExpr(t.object);
            compileExpr(expr.value);
          } else {
            compileExpr(t.object);
            emit(OpCode.DUP, expr.line, expr.col);
            emit(OpCode.GET_PROP, expr.line, expr.col, propIdx);
            compileExpr(expr.value);
            emitCompoundOp(expr.op, expr.line, expr.col);
          }
          emit(OpCode.SET_PROP, expr.line, expr.col, propIdx);
        } else if (t.kind === 'IndexExpr') {
          if (expr.op === '=') {
            compileExpr(t.object);
            compileExpr(t.index);
            compileExpr(expr.value);
          } else {
            compileExpr(t.object);
            compileExpr(t.index);
            emit(OpCode.DUP, expr.line, expr.col); // wait — simpler: re-evaluate pair via temp? Use simple compile below
            // Rewrite cleanly without stack gymnastics:
            cur().instructions.pop(); // remove DUP
            compileExpr(t.object);
            compileExpr(t.index);
            emit(OpCode.GET_INDEX, expr.line, expr.col);
            compileExpr(expr.value);
            emitCompoundOp(expr.op, expr.line, expr.col);
          }
          emit(OpCode.SET_INDEX, expr.line, expr.col);
        }
        return;
      }

      case 'UpdateExpr': {
        const t = expr.target;
        const deltaOp = expr.op === '++' ? OpCode.ADD : OpCode.SUB;
        if (t.kind === 'IdentifierExpr') {
          emitLoadIdent(t.name, expr.line, expr.col);
          if (!expr.prefix) emit(OpCode.DUP, expr.line, expr.col);
          emit(OpCode.CONST, expr.line, expr.col, addConst(1));
          emit(deltaOp, expr.line, expr.col);
          emitStoreIdent(t.name, expr.line, expr.col);
          if (!expr.prefix) {
            emit(OpCode.POP, expr.line, expr.col);
          }
        } else if (t.kind === 'MemberExpr') {
          const propIdx = addConst(t.property);
          compileExpr(t.object);
          emit(OpCode.DUP, expr.line, expr.col);
          emit(OpCode.GET_PROP, expr.line, expr.col, propIdx);
          emit(OpCode.CONST, expr.line, expr.col, addConst(1));
          emit(deltaOp, expr.line, expr.col);
          emit(OpCode.SET_PROP, expr.line, expr.col, propIdx);
          if (!expr.prefix) {
            emit(OpCode.CONST, expr.line, expr.col, addConst(1));
            emit(expr.op === '++' ? OpCode.SUB : OpCode.ADD, expr.line, expr.col);
          }
        } else {
          compileExpr(t.object);
          compileExpr(t.index);
          compileExpr(t.object);
          compileExpr(t.index);
          emit(OpCode.GET_INDEX, expr.line, expr.col);
          emit(OpCode.CONST, expr.line, expr.col, addConst(1));
          emit(deltaOp, expr.line, expr.col);
          emit(OpCode.SET_INDEX, expr.line, expr.col);
          if (!expr.prefix) {
            emit(OpCode.CONST, expr.line, expr.col, addConst(1));
            emit(expr.op === '++' ? OpCode.SUB : OpCode.ADD, expr.line, expr.col);
          }
        }
        return;
      }

      case 'MemberExpr':
        compileExpr(expr.object);
        emit(expr.optional ? OpCode.GET_PROP_OPT : OpCode.GET_PROP, expr.line, expr.col, addConst(expr.property));
        return;

      case 'IndexExpr':
        compileExpr(expr.object);
        compileExpr(expr.index);
        emit(OpCode.GET_INDEX, expr.line, expr.col);
        return;

      case 'CallExpr':
        if (expr.callee.kind === 'MemberExpr' && !expr.callee.optional) {
          compileExpr(expr.callee.object);
          for (const a of expr.args) compileExpr(a);
          emit(OpCode.CALL_METHOD, expr.line, expr.col, addConst(expr.callee.property), expr.args.length);
          return;
        }
        compileExpr(expr.callee);
        for (const a of expr.args) compileExpr(a);
        emit(OpCode.CALL, expr.line, expr.col, expr.args.length);
        return;

      case 'NewExpr':
        compileExpr(expr.callee);
        for (const a of expr.args) compileExpr(a);
        emit(OpCode.NEW_INSTANCE, expr.line, expr.col, expr.args.length);
        return;

      case 'FnExpr': {
        const fnExpr: FnExpr = expr;
        const fnObj = compileFunctionBody(
          fnExpr.name ?? '<lambda>',
          fnExpr.params,
          fnExpr.body,
          fnExpr.line,
          fnExpr.col,
          false,
          false,
        );
        emit(OpCode.CLOSURE, fnExpr.line, fnExpr.col, addConst(fnObj));
        return;
      }

      case 'EmitExpr':
        emit(OpCode.CONST, expr.line, expr.col, addConst(expr.eventName));
        for (const a of expr.args) compileExpr(a);
        emit(OpCode.EMIT_EVENT, expr.line, expr.col, expr.args.length);
        return;
    }
  };

  for (const stmt of program.body) {
    compileStmt(stmt);
  }
  emit(OpCode.NULL, 1, 1);
  emit(OpCode.RETURN, 1, 1);

  const stats = countChunkStats(frame.fn);
  const serialized = JSON.stringify(frame.fn);
  const durationMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  const hasError = diagnostics.some((d) => d.severity === 'error');

  return {
    version: 1,
    name: moduleName,
    entry: frame.fn,
    exports: exportsList,
    diagnostics,
    valid: !hasError,
    instructionCount: stats.instructions,
    constantCount: stats.constants,
    bytecodeBytes: serialized.length,
    durationMs,
  };
}

export function compilePrismSource(source: string, moduleName = 'script.ps'): CompiledModule {
  const lex = lexPrismScript(source);
  const parsed = parsePrismScript(lex.tokens, lex.diagnostics);
  return compileProgramToBytecode(parsed.program, moduleName, parsed.diagnostics);
}

/**
 * Disassembles a compiled PRISM Script module into human-readable bytecode listing
 * for the native Debugger / Bytecode inspector.
 */
export function disassembleModule(mod: CompiledModule): string[] {
  const lines: string[] = [];

  const dumpFn = (fn: CompiledFunction, indent = '') => {
    lines.push(`${indent};; fn ${fn.name} (arity=${fn.arity}, upvalues=${fn.upvalues.length}, ops=${fn.instructions.length})`);
    for (let i = 0; i < fn.instructions.length; i++) {
      const ins = fn.instructions[i];
      const opName = (OPCODE_NAMES[ins.op] ?? `OP_${ins.op}`).padEnd(18);
      const ipStr = String(i).padStart(4, '0');
      const lineStr = `L${ins.line}`.padStart(4);
      let extra = '';
      if (ins.arg !== undefined) {
        extra = ` ${ins.arg}`;
        if (
          ins.op === OpCode.CONST ||
          ins.op === OpCode.LOAD_GLOBAL ||
          ins.op === OpCode.STORE_GLOBAL ||
          ins.op === OpCode.DEFINE_GLOBAL ||
          ins.op === OpCode.DEFINE_CONST_GLOBAL ||
          ins.op === OpCode.GET_PROP ||
          ins.op === OpCode.GET_PROP_OPT ||
          ins.op === OpCode.SET_PROP ||
          ins.op === OpCode.CALL_METHOD ||
          ins.op === OpCode.CLASS ||
          ins.op === OpCode.METHOD ||
          ins.op === OpCode.STATIC_METHOD ||
          ins.op === OpCode.IMPORT_MODULE ||
          ins.op === OpCode.EXPORT_SYMBOL ||
          ins.op === OpCode.GET_SUPER ||
          ins.op === OpCode.INIT_FIELD ||
          ins.op === OpCode.INIT_STATIC_FIELD ||
          ins.op === OpCode.CLOSURE
        ) {
          const c = fn.constants[ins.arg];
          if (c && typeof c === 'object' && 'instructions' in c) {
            extra += ` <fn ${c.name}>`;
          } else {
            extra += ` ${JSON.stringify(c)}`;
          }
        }
      }
      if (ins.arg2 !== undefined) extra += `, argc=${ins.arg2}`;
      lines.push(`${indent}  ${ipStr}  ${lineStr}  ${opName}${extra}`);
    }
    for (const c of fn.constants) {
      if (c && typeof c === 'object' && 'instructions' in c) {
        lines.push('');
        dumpFn(c, indent + '  ');
      }
    }
  };

  lines.push(`;; PRISM Script Bytecode v${mod.version} — ${mod.name}`);
  lines.push(`;; ${mod.instructionCount} instruções · ${mod.constantCount} constantes · ${mod.bytecodeBytes} bytes`);
  lines.push('');
  dumpFn(mod.entry);
  return lines;
}
