/**
 * Generates a self-contained, zero-dependency JavaScript VM that executes
 * pre-compiled PRISM Script (PS) JSON bytecode directly inside exported games.
 * No WASM, no external vendor scripts, 100% offline-capable.
 */

export function buildStandalonePrismScriptVmSource(): string {
  return `
/* === PRISM Script (PS) Standalone Bytecode VM v1 === */
function createPrismScriptVm(callbacks) {
  callbacks = callbacks || {};
  var globals = new Map();
  var constGlobals = new Set();
  var moduleExports = new Map();
  var activeExports = {};
  var stack = [];
  var frames = [];
  var tryStack = [];
  var openUpvalues = null;
  var MAX_FRAMES = 128;
  var MAX_OPS = 250000;

  function isClosure(v) { return !!(v && typeof v === 'object' && v.__psKind === 'closure'); }
  function isClass(v) { return !!(v && typeof v === 'object' && v.__psKind === 'class'); }
  function isInstance(v) { return !!(v && typeof v === 'object' && v.__psKind === 'instance'); }
  function typeOfPs(v) {
    if (v === null || v === undefined) return 'null';
    if (Array.isArray(v)) return 'array';
    if (isClosure(v) || typeof v === 'function') return 'function';
    if (isClass(v)) return 'class';
    if (isInstance(v)) return v.klass.name;
    return typeof v;
  }
  function fmtPs(v, d) {
    d = d || 0;
    if (v === null || v === undefined) return 'null';
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (isClosure(v)) return '<fn ' + v.fn.name + '>';
    if (isClass(v)) return '<class ' + v.name + '>';
    if (isInstance(v)) return v.klass.name + ' {}';
    if (typeof v === 'function') return '<native fn>';
    if (d >= 2) return Array.isArray(v) ? '[...]' : '{...}';
    if (Array.isArray(v)) return '[' + v.slice(0, 16).map(function(x){ return fmtPs(x, d + 1); }).join(', ') + ']';
    if (typeof v === 'object') {
      try { return JSON.stringify(v); } catch(_) { return '[object]'; }
    }
    return String(v);
  }
  function findMethod(klass, name) {
    var cur = klass;
    while (cur) {
      if (cur.methods.has(name)) return cur.methods.get(name);
      cur = cur.superClass;
    }
    return null;
  }
  function findStatic(klass, name) {
    var cur = klass;
    while (cur) {
      if (cur.staticMethods.has(name)) return cur.staticMethods.get(name);
      cur = cur.superClass;
    }
    return null;
  }
  function captureUpvalue(slot) {
    var prev = null, cur = openUpvalues;
    while (cur && cur.location > slot) { prev = cur; cur = cur.next; }
    if (cur && cur.location === slot) return cur;
    var uv = { location: slot, closed: null, isOpen: true, next: cur };
    if (!prev) openUpvalues = uv; else prev.next = uv;
    return uv;
  }
  function closeUpvalues(last) {
    while (openUpvalues && openUpvalues.location >= last) {
      var uv = openUpvalues;
      uv.closed = stack[uv.location];
      uv.isOpen = false;
      openUpvalues = uv.next;
    }
  }
  function bindMethod(m, recv) {
    return { __psKind: 'closure', fn: m.fn, upvalues: m.upvalues, moduleName: m.moduleName, boundThis: recv };
  }
  function getProp(obj, prop, opt) {
    if (obj === null || obj === undefined) {
      if (opt) return null;
      throw new Error('Propriedade "' + prop + '" em null.');
    }
    if (isInstance(obj)) {
      if (obj.fields.has(prop)) return obj.fields.get(prop);
      var m = findMethod(obj.klass, prop);
      return m ? bindMethod(m, obj) : null;
    }
    if (isClass(obj)) {
      if (obj.staticFields.has(prop)) return obj.staticFields.get(prop);
      return findStatic(obj, prop) || null;
    }
    if (Array.isArray(obj)) {
      if (prop === 'length' || prop === 'len') return obj.length;
      if (prop === 'push') return function(v){ obj.push(v); return obj.length; };
      if (prop === 'pop') return function(){ return obj.pop() ?? null; };
      if (prop === 'slice') return function(a,b){ return obj.slice(a,b); };
      if (prop === 'join') return function(s){ return obj.join(s == null ? ',' : String(s)); };
      if (prop === 'includes' || prop === 'contains') return function(v){ return obj.includes(v); };
      if (prop === 'indexOf') return function(v){ return obj.indexOf(v); };
      if (prop === 'reverse') return function(){ obj.reverse(); return obj; };
      if (prop === 'clear') return function(){ obj.length = 0; return obj; };
      if (prop === 'map') return function(cb){ return obj.map(function(x,i){ return invokeValue(cb, [x, i]); }); };
      if (prop === 'filter') return function(cb){ return obj.filter(function(x,i){ return !!invokeValue(cb, [x, i]); }); };
      if (prop === 'forEach') return function(cb){ obj.forEach(function(x,i){ invokeValue(cb, [x, i]); }); return null; };
    }
    if (typeof obj === 'string') {
      if (prop === 'length' || prop === 'len') return obj.length;
      if (prop === 'upper' || prop === 'toUpperCase') return function(){ return obj.toUpperCase(); };
      if (prop === 'lower' || prop === 'toLowerCase') return function(){ return obj.toLowerCase(); };
      if (prop === 'trim') return function(){ return obj.trim(); };
      if (prop === 'split') return function(s){ return obj.split(String(s)); };
      if (prop === 'includes' || prop === 'contains') return function(s){ return obj.includes(String(s)); };
      if (prop === 'startsWith') return function(s){ return obj.startsWith(String(s)); };
      if (prop === 'endsWith') return function(s){ return obj.endsWith(String(s)); };
      if (prop === 'replace') return function(a,b){ return obj.replace(String(a), String(b)); };
      if (prop === 'slice') return function(a,b){ return obj.slice(a, b); };
    }
    var val = obj[prop];
    return val === undefined ? null : val;
  }
  function setProp(obj, prop, val) {
    if (obj === null || obj === undefined) throw new Error('Atribuição em null: "' + prop + '".');
    if (isInstance(obj)) { obj.fields.set(prop, val); return; }
    if (isClass(obj)) { obj.staticFields.set(prop, val); return; }
    obj[prop] = val;
  }
  function addOp(a, b) {
    if (typeof a === 'string' || typeof b === 'string') return fmtPs(a) + fmtPs(b);
    if (a && b && typeof a === 'object' && typeof b === 'object' && typeof a.x === 'number' && typeof b.x === 'number') {
      if (typeof a.z === 'number' || typeof b.z === 'number') return { x: a.x + b.x, y: (a.y||0) + (b.y||0), z: (a.z||0) + (b.z||0) };
      return { x: a.x + b.x, y: (a.y||0) + (b.y||0) };
    }
    return (Number(a) || 0) + (Number(b) || 0);
  }
  function subOp(a, b) {
    if (a && b && typeof a === 'object' && typeof b === 'object' && typeof a.x === 'number' && typeof b.x === 'number') {
      if (typeof a.z === 'number' || typeof b.z === 'number') return { x: a.x - b.x, y: (a.y||0) - (b.y||0), z: (a.z||0) - (b.z||0) };
      return { x: a.x - b.x, y: (a.y||0) - (b.y||0) };
    }
    return (Number(a) || 0) - (Number(b) || 0);
  }
  function mulOp(a, b) {
    if (a && typeof a === 'object' && typeof a.x === 'number' && typeof b === 'number') {
      return typeof a.z === 'number' ? { x: a.x * b, y: (a.y||0) * b, z: a.z * b } : { x: a.x * b, y: (a.y||0) * b };
    }
    if (b && typeof b === 'object' && typeof b.x === 'number' && typeof a === 'number') {
      return typeof b.z === 'number' ? { x: b.x * a, y: (b.y||0) * a, z: b.z * a } : { x: b.x * a, y: (b.y||0) * a };
    }
    return (Number(a) || 0) * (Number(b) || 0);
  }
  function invokeValue(callee, args, env) {
    if (typeof callee === 'function') return callee.apply(null, args);
    if (isClosure(callee)) return runClosure(callee, args, env);
    if (isClass(callee)) {
      var inst = { __psKind: 'instance', klass: callee, fields: new Map() };
      var chain = [], cur = callee;
      while (cur) { chain.push(cur); cur = cur.superClass; }
      for (var i = chain.length - 1; i >= 0; i--) {
        chain[i].fieldDefaults.forEach(function(v, k){ inst.fields.set(k, v); });
      }
      var ctor = findMethod(callee, 'constructor') || findMethod(callee, 'init');
      if (ctor) runClosure(bindMethod(ctor, inst), args, env);
      return inst;
    }
    throw new Error('Valor não chamável: ' + fmtPs(callee));
  }
  function runClosure(closure, args, env) {
    var baseDepth = frames.length;
    var baseStack = stack.length;
    var baseTry = tryStack.length;
    if (frames.length >= MAX_FRAMES) throw new Error('Stack overflow.');
    var base = stack.length;
    stack.push(closure.boundThis !== undefined ? closure.boundThis : closure);
    for (var p = 0; p < closure.fn.arity; p++) stack.push(p < args.length ? args[p] : null);
    frames.push({ closure: closure, ip: 0, base: base });
    var ops = 0;
    while (frames.length > baseDepth) {
      if (++ops > MAX_OPS) throw new Error('Limite de instruções excedido (loop infinito).');
      var f = frames[frames.length - 1];
      var ins = f.closure.fn.instructions[f.ip++];
      if (!ins) {
        var rBase = f.base;
        closeUpvalues(rBase);
        stack.length = rBase;
        frames.pop();
        stack.push(null);
        continue;
      }
      var c = f.closure.fn.constants;
      var op = ins.op;
      try {
        switch (op) {
          case 0: stack.push(c[ins.arg]); break;
          case 1: stack.push(null); break;
          case 2: stack.push(true); break;
          case 3: stack.push(false); break;
          case 4: stack.pop(); break;
          case 5: stack.push(stack[stack.length - 1]); break;
          case 6: { var a = stack.pop(), b = stack.pop(); stack.push(a, b); break; }
          case 10: stack.push(stack[f.base + ins.arg]); break;
          case 11: stack[f.base + ins.arg] = stack[stack.length - 1]; break;
          case 12: { var uv = f.closure.upvalues[ins.arg]; stack.push(uv.isOpen ? stack[uv.location] : uv.closed); break; }
          case 13: { var uv2 = f.closure.upvalues[ins.arg]; if (uv2.isOpen) stack[uv2.location] = stack[stack.length - 1]; else uv2.closed = stack[stack.length - 1]; break; }
          case 14: closeUpvalues(stack.length - 1); stack.pop(); break;
          case 15: {
            var gn = c[ins.arg];
            if (env && env.has(gn)) stack.push(env.get(gn));
            else if (globals.has(gn)) stack.push(globals.get(gn));
            else stack.push(null);
            break;
          }
          case 16: {
            var gn2 = c[ins.arg], v2 = stack[stack.length - 1];
            if (env && env.has(gn2)) env.set(gn2, v2);
            else if (!constGlobals.has(gn2)) globals.set(gn2, v2);
            break;
          }
          case 17: {
            var gn3 = c[ins.arg], v3 = stack.pop();
            if (env) env.set(gn3, v3); else globals.set(gn3, v3);
            break;
          }
          case 18: {
            var gn4 = c[ins.arg], v4 = stack.pop();
            if (env) env.set(gn4, v4); else { globals.set(gn4, v4); constGlobals.add(gn4); }
            break;
          }
          case 20: { var r = stack.pop(), l = stack.pop(); stack.push(addOp(l, r)); break; }
          case 21: { var r2 = stack.pop(), l2 = stack.pop(); stack.push(subOp(l2, r2)); break; }
          case 22: { var r3 = stack.pop(), l3 = stack.pop(); stack.push(mulOp(l3, r3)); break; }
          case 23: { var r4 = stack.pop(), l4 = stack.pop(); stack.push((Number(l4)||0) / (Number(r4)||1)); break; }
          case 24: { var r5 = stack.pop(), l5 = stack.pop(); stack.push((Number(l5)||0) % (Number(r5)||1)); break; }
          case 25: { var r6 = stack.pop(), l6 = stack.pop(); stack.push(Math.pow(Number(l6)||0, Number(r6)||0)); break; }
          case 26: stack.push(-(Number(stack.pop()) || 0)); break;
          case 27: stack.push(!stack.pop()); break;
          case 28: { var rq = stack.pop(), lq = stack.pop(); stack.push(lq === rq); break; }
          case 29: { var rn = stack.pop(), ln = stack.pop(); stack.push(ln !== rn); break; }
          case 30: { var rl = stack.pop(), ll = stack.pop(); stack.push(ll < rl); break; }
          case 31: { var rle = stack.pop(), lle = stack.pop(); stack.push(lle <= rle); break; }
          case 32: { var rg = stack.pop(), lg = stack.pop(); stack.push(lg > rg); break; }
          case 33: { var rge = stack.pop(), lge = stack.pop(); stack.push(lge >= rge); break; }
          case 34: stack.push(typeOfPs(stack.pop())); break;
          case 35: { var rs = stack.pop(), ls = stack.pop(); stack.push(fmtPs(ls) + fmtPs(rs)); break; }
          case 40: {
            var cnt = ins.arg || 0, arr = new Array(cnt);
            for (var ai = cnt - 1; ai >= 0; ai--) arr[ai] = stack.pop();
            stack.push(arr); break;
          }
          case 41: {
            var ec = ins.arg || 0, obj = {};
            for (var oi = 0; oi < ec; oi++) { var ov = stack.pop(), ok = fmtPs(stack.pop()); obj[ok] = ov; }
            stack.push(obj); break;
          }
          case 42: stack.push(getProp(stack.pop(), c[ins.arg], false)); break;
          case 43: stack.push(getProp(stack.pop(), c[ins.arg], true)); break;
          case 44: { var pv = stack.pop(), po = stack.pop(); setProp(po, c[ins.arg], pv); stack.push(pv); break; }
          case 45: { var idx = stack.pop(), io = stack.pop(); stack.push(io == null ? null : (io[idx] === undefined ? null : io[idx])); break; }
          case 46: { var iv = stack.pop(), ii = stack.pop(), io2 = stack.pop(); if (io2 != null) io2[ii] = iv; stack.push(iv); break; }
          case 47: {
            var en = Number(stack.pop())||0, st = Number(stack.pop())||0, out = [];
            if (st <= en) for (var ri = st; ri < en && out.length < 10000; ri++) out.push(ri);
            else for (var ri2 = st; ri2 > en && out.length < 10000; ri2--) out.push(ri2);
            stack.push(out); break;
          }
          case 50: f.ip = ins.arg; break;
          case 51: if (!stack[stack.length - 1]) f.ip = ins.arg; break;
          case 52: if (stack[stack.length - 1]) f.ip = ins.arg; break;
          case 53: { var tn = stack[stack.length - 1]; if (tn !== null && tn !== undefined) f.ip = ins.arg; break; }
          case 54: f.ip = ins.arg; break;
          case 60: {
            var fnObj = c[ins.arg];
            var uvs = (fnObj.upvalues || []).map(function(d){ return d.isLocal ? captureUpvalue(f.base + d.index) : f.closure.upvalues[d.index]; });
            stack.push({ __psKind: 'closure', fn: fnObj, upvalues: uvs, moduleName: f.closure.moduleName });
            break;
          }
          case 61: {
            var argc = ins.arg || 0, cargs = new Array(argc);
            for (var ci = argc - 1; ci >= 0; ci--) cargs[ci] = stack.pop();
            var callee = stack.pop();
            stack.push(invokeValue(callee, cargs, env));
            break;
          }
          case 62: {
            var mName = c[ins.arg], margc = ins.arg2 || 0, margs = new Array(margc);
            for (var mi = margc - 1; mi >= 0; mi--) margs[mi] = stack.pop();
            var recv = stack.pop();
            var mem = getProp(recv, mName, false);
            if (isClosure(mem)) {
              if (mem.boundThis === undefined && isInstance(recv)) mem = bindMethod(mem, recv);
              stack.push(runClosure(mem, margs, env));
            } else if (typeof mem === 'function') {
              stack.push(mem.apply(recv, margs));
            } else {
              throw new Error('Método "' + mName + '" não encontrado.');
            }
            break;
          }
          case 63: {
            var rv = stack.pop();
            var retBase = f.base;
            closeUpvalues(retBase);
            stack.length = retBase;
            frames.pop();
            stack.push(rv === undefined ? null : rv);
            break;
          }
          case 70: {
            stack.push({ __psKind: 'class', name: c[ins.arg], superClass: null, methods: new Map(), staticMethods: new Map(), staticFields: new Map(), fieldDefaults: new Map() });
            break;
          }
          case 71: {
            var sub = stack.pop(), sup = stack.pop();
            if (isClass(sub) && isClass(sup)) sub.superClass = sup;
            break;
          }
          case 72: { var mCl = stack.pop(), kl = stack.pop(); if (isClass(kl) && isClosure(mCl)) kl.methods.set(c[ins.arg], mCl); break; }
          case 73: { var sCl = stack.pop(), kl2 = stack.pop(); if (isClass(kl2) && isClosure(sCl)) kl2.staticMethods.set(c[ins.arg], sCl); break; }
          case 74: {
            var supName = c[ins.arg], ths = stack.pop();
            var sm = isInstance(ths) ? findMethod(ths.klass.superClass, supName) : null;
            stack.push(sm ? bindMethod(sm, ths) : null);
            break;
          }
          case 75: {
            var nargc = ins.arg || 0, nargs = new Array(nargc);
            for (var ni = nargc - 1; ni >= 0; ni--) nargs[ni] = stack.pop();
            stack.push(invokeValue(stack.pop(), nargs, env));
            break;
          }
          case 76: { var fv = stack.pop(), kl3 = stack.pop(); if (isClass(kl3)) kl3.fieldDefaults.set(c[ins.arg], fv); break; }
          case 77: { var sfv = stack.pop(), kl4 = stack.pop(); if (isClass(kl4)) kl4.staticFields.set(c[ins.arg], sfv); break; }
          case 80: {
            var spec = c[ins.arg];
            var exp = (callbacks.resolveModule && callbacks.resolveModule(f.closure.moduleName, spec)) || moduleExports.get(spec) || {};
            stack.push(exp); break;
          }
          case 81: { activeExports[c[ins.arg]] = stack.pop(); break; }
          case 85: {
            var eh = stack.pop(), en2 = fmtPs(stack.pop());
            if (callbacks.onEvent) callbacks.onEvent(en2, function(){ var a = Array.prototype.slice.call(arguments); return invokeValue(eh, a, env); });
            break;
          }
          case 86: {
            var eargc = ins.arg || 0, eargs = new Array(eargc);
            for (var ei = eargc - 1; ei >= 0; ei--) eargs[ei] = stack.pop();
            var evn = fmtPs(stack.pop());
            if (callbacks.emitEvent) callbacks.emitEvent(evn, eargs);
            stack.push(null); break;
          }
          case 90: tryStack.push({ frameDepth: frames.length, stackTop: stack.length, catchIp: ins.arg }); break;
          case 91: if (tryStack.length > baseTry) tryStack.pop(); break;
          case 92: { var tv = stack.pop(); throw tv; }
        }
      } catch (err) {
        if (tryStack.length > baseTry) {
          var th = tryStack.pop();
          while (frames.length > th.frameDepth) {
            var pf = frames.pop();
            closeUpvalues(pf.base);
          }
          stack.length = th.stackTop;
          stack.push(err instanceof Error ? err.message : err);
          frames[frames.length - 1].ip = th.catchIp;
          continue;
        }
        frames.length = baseDepth;
        stack.length = baseStack;
        tryStack.length = baseTry;
        throw err;
      }
    }
    return stack.pop();
  }

  return {
    defineGlobal: function(k, v, isC) { globals.set(k, v); if (isC) constGlobals.add(k); },
    getModuleExports: function(k) { return moduleExports.get(k) || null; },
    runModule: function(mod, env) {
      var prev = activeExports;
      var exps = {};
      activeExports = exps;
      moduleExports.set(mod.name, exps);
      var scriptEnv = env || new Map();
      var cl = { __psKind: 'closure', fn: mod.entry, upvalues: [], moduleName: mod.name };
      try { runClosure(cl, [], scriptEnv); } finally { activeExports = prev; }
      return { exports: exps, env: scriptEnv };
    },
    callClosure: function(cl, args, env) { return isClosure(cl) ? runClosure(cl, args || [], env) : null; },
    toJsCallable: function(v, env) {
      if (typeof v === 'function') return v;
      if (isClosure(v)) return function(){ return runClosure(v, Array.prototype.slice.call(arguments), env); };
      return null;
    },
    isClosure: isClosure,
    format: fmtPs,
    typeOf: typeOfPs,
  };
}
/* === End PRISM Script Standalone VM === */
`;
}
