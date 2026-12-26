import * as THREE from 'three';
import { clock } from '../../store/clock';
import { usePlayMode } from '../../store/playMode';
import { useStudio } from '../../store/studioStore';
import { notify } from '../../store/toastStore';
import type { SceneObject } from '../../types';
import { getViewportRenderer } from '../render/bridge';
import type { EditorRenderer } from '../render/editorRenderer';
import type { SceneRuntime } from '../render/sceneRuntime';

const liveKeys = new Set<string>();
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    liveKeys.add(e.code);
    liveKeys.add(e.key.toLowerCase());
  });
  window.addEventListener('keyup', (e) => {
    liveKeys.delete(e.code);
    liveKeys.delete(e.key.toLowerCase());
  });
  window.addEventListener('blur', () => liveKeys.clear());
}

export function getLiveKeys(): Set<string> {
  return liveKeys;
}

export interface ScriptObjectHandle {
  id: string;
  name: string;
  kind: string;
  getPosition: () => [number, number, number];
  setPosition: (x: number, y: number, z: number) => void;
  move: (dx: number, dy: number, dz: number) => void;
  getRotation: () => [number, number, number];
  setRotation: (x: number, y: number, z: number) => void;
  rotate: (dx: number, dy: number, dz: number) => void;
  getScale: () => [number, number, number];
  setScale: (x: number, y: number, z: number) => void;
  applyImpulse: (vx: number, vy: number, vz: number) => boolean;
  setVisible: (v: boolean) => void;
}

export interface LiveOrviaApi {
  readonly frame: number;
  readonly time: number;
  readonly fps: number;
  readonly playStatus: string;
  objects: () => Array<{ id: string; name: string; kind: string; position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number] }>;
  find: (nameOrId: string) => ScriptObjectHandle | null;
  selected: () => ScriptObjectHandle | null;
  getPosition: (nameOrId: string) => [number, number, number] | null;
  setPosition: (nameOrId: string, x: number, y: number, z: number) => boolean;
  move: (nameOrId: string, dx: number, dy: number, dz: number) => boolean;
  getRotation: (nameOrId: string) => [number, number, number] | null;
  setRotation: (nameOrId: string, x: number, y: number, z: number) => boolean;
  rotate: (nameOrId: string, dx: number, dy: number, dz: number) => boolean;
  getScale: (nameOrId: string) => [number, number, number] | null;
  setScale: (nameOrId: string, x: number, y: number, z: number) => boolean;
  setVisible: (nameOrId: string, visible: boolean) => boolean;
  applyImpulse: (nameOrId: string, vx: number, vy: number, vz: number) => boolean;
  jump: (nameOrId?: string) => boolean;
  setLight: (nameOrId: string, patch: { color?: string; intensity?: number; distance?: number; angle?: number; penumbra?: number; temperature?: number }) => boolean;
  setMaterial: (nameOrIdOrMatId: string, patch: { color?: string; roughness?: number; metallic?: number; emissive?: string; emissiveIntensity?: number; opacity?: number }) => boolean;
  setExpression: (nameOrId: string, key: string, value: number) => boolean;
  setCamera: (nameOrId: string) => boolean;
  setFrame: (frame: number) => void;
  play: () => void;
  pause: () => void;
  stop: () => void;
  log: (...args: any[]) => void;
  notify: (msg: string) => void;
  isKeyDown: (key: string) => boolean;
  readonly keys: string[];
}

function resolveObjId(runtime: SceneRuntime | null, nameOrId: string): string | null {
  const proj = useStudio.getState().project;
  if (!proj || !nameOrId) return null;
  if (runtime?.runtimes.has(nameOrId)) return nameOrId;
  const byId = proj.objects.find((o) => o.id === nameOrId);
  if (byId) return byId.id;
  const lower = nameOrId.trim().toLowerCase();
  const byName = proj.objects.find((o) => o.name.toLowerCase() === lower);
  return byName?.id ?? null;
}

export function createLiveOrviaApi(renderer?: EditorRenderer | null): LiveOrviaApi {
  const activeRenderer = renderer ?? getViewportRenderer();
  const runtime = activeRenderer?.runtime ?? null;

  const isPlayingLive = () => usePlayMode.getState().status !== 'stopped';

  const makeHandle = (id: string): ScriptObjectHandle | null => {
    const obj = useStudio.getState().project?.objects.find((o) => o.id === id);
    const rt = runtime?.runtimes.get(id);
    if (!obj && !rt) return null;
    const readPos = (): [number, number, number] => {
      if (rt) return [rt.group.position.x, rt.group.position.y, rt.group.position.z];
      return [...(obj!.transform.position as [number, number, number])];
    };
    const readRot = (): [number, number, number] => {
      if (rt) return [rt.group.rotation.x, rt.group.rotation.y, rt.group.rotation.z];
      return [...(obj!.transform.rotation as [number, number, number])];
    };
    const readScale = (): [number, number, number] => {
      if (rt) return [rt.group.scale.x, rt.group.scale.y, rt.group.scale.z];
      return [...(obj!.transform.scale as [number, number, number])];
    };
    return {
      id,
      name: obj?.name ?? rt?.group.name ?? id,
      kind: obj?.kind ?? rt?.kind ?? 'mesh',
      getPosition: readPos,
      setPosition: (x, y, z) => { api.setPosition(id, x, y, z); },
      move: (dx, dy, dz) => { api.move(id, dx, dy, dz); },
      getRotation: readRot,
      setRotation: (x, y, z) => { api.setRotation(id, x, y, z); },
      rotate: (dx, dy, dz) => { api.rotate(id, dx, dy, dz); },
      getScale: readScale,
      setScale: (x, y, z) => { api.setScale(id, x, y, z); },
      applyImpulse: (vx, vy, vz) => api.applyImpulse(id, vx, vy, vz),
      setVisible: (v) => { api.setVisible(id, v); },
    };
  };

  const api: LiveOrviaApi = {
    get frame() { return Math.round(clock.frame); },
    get time() { return clock.frame / Math.max(1, clock.fps); },
    get fps() { return clock.fps; },
    get playStatus() { return usePlayMode.getState().status; },

    objects: () => {
      const proj = useStudio.getState().project;
      if (!proj) return [];
      return proj.objects.map((o) => {
        const rt = runtime?.runtimes.get(o.id);
        return {
          id: o.id,
          name: o.name,
          kind: o.kind,
          position: rt ? [rt.group.position.x, rt.group.position.y, rt.group.position.z] : [...o.transform.position],
          rotation: rt ? [rt.group.rotation.x, rt.group.rotation.y, rt.group.rotation.z] : [...o.transform.rotation],
          scale: rt ? [rt.group.scale.x, rt.group.scale.y, rt.group.scale.z] : [...o.transform.scale],
        };
      });
    },

    find: (nameOrId) => {
      const id = resolveObjId(runtime, nameOrId);
      return id ? makeHandle(id) : null;
    },

    selected: () => {
      const id = useStudio.getState().selection.objectIds[0];
      return id ? makeHandle(id) : null;
    },

    getPosition: (nameOrId) => {
      const id = resolveObjId(runtime, nameOrId);
      if (!id) return null;
      const rt = runtime?.runtimes.get(id);
      if (rt) return [rt.group.position.x, rt.group.position.y, rt.group.position.z];
      const obj = useStudio.getState().project?.objects.find((o) => o.id === id);
      return obj ? [...obj.transform.position] : null;
    },

    setPosition: (nameOrId, x, y, z) => {
      const id = resolveObjId(runtime, nameOrId);
      if (!id) return false;
      if (isPlayingLive() && runtime) {
        return runtime.setLiveTransform(id, { position: [x, y, z] });
      }
      const st = useStudio.getState();
      const obj = st.project?.objects.find((o) => o.id === id);
      if (!obj) return false;
      st.setTransform(id, { ...obj.transform, position: [x, y, z] }, false);
      return true;
    },

    move: (nameOrId, dx, dy, dz) => {
      const cur = api.getPosition(nameOrId);
      if (!cur) return false;
      return api.setPosition(nameOrId, cur[0] + dx, cur[1] + dy, cur[2] + dz);
    },

    getRotation: (nameOrId) => {
      const id = resolveObjId(runtime, nameOrId);
      if (!id) return null;
      const rt = runtime?.runtimes.get(id);
      if (rt) return [rt.group.rotation.x, rt.group.rotation.y, rt.group.rotation.z];
      const obj = useStudio.getState().project?.objects.find((o) => o.id === id);
      return obj ? [...obj.transform.rotation] : null;
    },

    setRotation: (nameOrId, x, y, z) => {
      const id = resolveObjId(runtime, nameOrId);
      if (!id) return false;
      if (isPlayingLive() && runtime) {
        return runtime.setLiveTransform(id, { rotation: [x, y, z] });
      }
      const st = useStudio.getState();
      const obj = st.project?.objects.find((o) => o.id === id);
      if (!obj) return false;
      st.setTransform(id, { ...obj.transform, rotation: [x, y, z] }, false);
      return true;
    },

    rotate: (nameOrId, dx, dy, dz) => {
      const cur = api.getRotation(nameOrId);
      if (!cur) return false;
      return api.setRotation(nameOrId, cur[0] + dx, cur[1] + dy, cur[2] + dz);
    },

    getScale: (nameOrId) => {
      const id = resolveObjId(runtime, nameOrId);
      if (!id) return null;
      const rt = runtime?.runtimes.get(id);
      if (rt) return [rt.group.scale.x, rt.group.scale.y, rt.group.scale.z];
      const obj = useStudio.getState().project?.objects.find((o) => o.id === id);
      return obj ? [...obj.transform.scale] : null;
    },

    setScale: (nameOrId, x, y, z) => {
      const id = resolveObjId(runtime, nameOrId);
      if (!id) return false;
      if (isPlayingLive() && runtime) {
        return runtime.setLiveTransform(id, { scale: [x, y, z] });
      }
      const st = useStudio.getState();
      const obj = st.project?.objects.find((o) => o.id === id);
      if (!obj) return false;
      st.setTransform(id, { ...obj.transform, scale: [x, y, z] }, false);
      return true;
    },

    setVisible: (nameOrId, visible) => {
      const id = resolveObjId(runtime, nameOrId);
      if (!id) return false;
      if (isPlayingLive() && runtime) {
        return runtime.setLiveVisible(id, visible);
      }
      useStudio.getState().updateObject(id, { visible }, false);
      return true;
    },

    applyImpulse: (nameOrId, vx, vy, vz) => {
      const id = resolveObjId(runtime, nameOrId);
      if (!id || !runtime) return false;
      const dir = new THREE.Vector3(vx, vy, vz);
      const len = dir.length();
      if (len < 1e-6) return false;
      return runtime.applyPlayImpulse(id, dir, len);
    },

    jump: (nameOrId) => {
      const id = nameOrId ? resolveObjId(runtime, nameOrId) : usePlayMode.getState().targetId;
      if (!id || !runtime) return false;
      return runtime.triggerPlayJump(id);
    },

    setLight: (nameOrId, patch) => {
      const id = resolveObjId(runtime, nameOrId);
      if (!id) return false;
      if (isPlayingLive() && runtime) {
        return runtime.setLiveLight(id, patch);
      }
      const st = useStudio.getState();
      const obj = st.project?.objects.find((o) => o.id === id && o.kind === 'light');
      if (!obj?.light) return false;
      st.updateObject(id, { light: { ...obj.light, ...patch } }, false);
      return true;
    },

    setMaterial: (nameOrIdOrMatId, patch) => {
      const st = useStudio.getState();
      const p = st.project;
      if (!p) return false;
      let matId = p.materials.find((m) => m.id === nameOrIdOrMatId)?.id;
      if (!matId) {
        const objId = resolveObjId(runtime, nameOrIdOrMatId);
        const obj = objId ? p.objects.find((o) => o.id === objId) : null;
        if (obj?.mesh?.materialId) matId = obj.mesh.materialId;
        else if (isPlayingLive() && runtime && objId) {
          return runtime.setLiveMaterial(objId, patch);
        }
      }
      if (!matId) return false;
      if (isPlayingLive() && runtime) {
        return runtime.setLiveMaterialByMatId(matId, patch);
      }
      st.updateMaterial(matId, patch, false);
      return true;
    },

    setExpression: (nameOrId, key, value) => {
      const id = resolveObjId(runtime, nameOrId);
      if (!id) return false;
      if (isPlayingLive() && runtime) {
        return runtime.setLiveExpression(id, key as any, value);
      }
      useStudio.getState().setExpression(id, key as any, value, false);
      return true;
    },

    setCamera: (nameOrId) => {
      const id = resolveObjId(runtime, nameOrId);
      if (!id) return false;
      if (isPlayingLive()) {
        useStudio.getState().setActiveCamera(id);
        usePlayMode.getState().setUseActiveCamera(true);
        return true;
      }
      useStudio.getState().setActiveCamera(id);
      return true;
    },

    setFrame: (f) => { clock.setFrame(Number(f) || 0); },
    play: () => { usePlayMode.getState().play(); },
    pause: () => { usePlayMode.getState().pause(); },
    stop: () => { usePlayMode.getState().stop(); },
    log: (...args) => {
      const txt = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
      useStudio.getState().log(`[JS] ${txt}`);
    },
    notify: (msg) => {
      notify(String(msg), { title: 'Script JavaScript', variant: 'info' });
      useStudio.getState().log(`[JS] ${String(msg)}`);
    },
    isKeyDown: (key) => {
      if (!key) return false;
      return liveKeys.has(key) || liveKeys.has(key.toLowerCase());
    },
    get keys() { return Array.from(liveKeys); },
  };

  return api;
}

export function evaluateSceneConsoleCommand(code: string): string {
  const trimmed = code.trim();
  if (!trimmed) return '';
  const orvia = createLiveOrviaApi();
  try {
    const fn = new Function(
      'orvia',
      'THREE',
      `"use strict";
      try {
        return eval(${JSON.stringify(trimmed)});
      } catch (e) {
        return (function() { ${trimmed} })();
      }`,
    );
    const res = fn(orvia, THREE);
    const out = res === undefined
      ? 'OK'
      : typeof res === 'string'
        ? res
        : JSON.stringify(res);
    useStudio.getState().log(`> ${trimmed} → ${out}`);
    return out;
  } catch (err: any) {
    const msg = err?.message ?? String(err);
    useStudio.getState().log(`> ${trimmed} [ERRO] ${msg}`);
    return `Erro: ${msg}`;
  }
}

interface CompiledScript {
  id: string;
  name: string;
  objectId: string | null;
  started: boolean;
  mode: 'pending' | 'hooks' | 'inline';
  onStart?: (orvia: LiveOrviaApi, self: ScriptObjectHandle | null) => void;
  onUpdate?: (orvia: LiveOrviaApi, self: ScriptObjectHandle | null, dt: number) => void;
  initAndExtract?: (orvia: LiveOrviaApi, self: ScriptObjectHandle | null, dt: number) => {
    onStart: ((orvia: LiveOrviaApi, self: ScriptObjectHandle | null) => void) | null;
    onUpdate: ((orvia: LiveOrviaApi, self: ScriptObjectHandle | null, dt: number) => void) | null;
  };
  inlineFn?: (orvia: LiveOrviaApi, self: ScriptObjectHandle | null, dt: number, three: typeof THREE) => void;
  errored?: boolean;
}

export class SceneScriptRunner {
  private scripts: CompiledScript[] = [];
  private sig = '';

  compile(objects: SceneObject[], projectScripts: Array<{ id: string; name: string; enabled: boolean; code: string }> = []) {
    const entries: Array<{ id: string; name: string; objectId: string | null; code: string }> = [];
    for (const o of objects) {
      if (o.script?.enabled && o.script.code.trim()) {
        entries.push({ id: `obj:${o.id}`, name: o.name, objectId: o.id, code: o.script.code });
      }
    }
    for (const ps of projectScripts) {
      if (ps.enabled && ps.code.trim()) {
        entries.push({ id: `proj:${ps.id}`, name: ps.name, objectId: null, code: ps.code });
      }
    }
    const nextSig = JSON.stringify(entries);
    if (nextSig === this.sig) return;
    this.sig = nextSig;
    this.scripts = entries.map((e) => {
      try {
        // Validate JS syntax and compile factories WITHOUT executing user code yet
        const boundFactory = new Function(
          'THREE',
          `return function(__orvia, __self, __dt) {
            const orvia = __orvia;
            const self = __self;
            const dt = __dt;
            ${e.code}
            return {
              onStart: typeof onStart === 'function' ? onStart : null,
              onUpdate: typeof onUpdate === 'function' ? onUpdate : null,
            };
          };`,
        )(THREE);
        const inlineFn = new Function('orvia', 'self', 'dt', 'THREE', e.code) as (
          orvia: LiveOrviaApi,
          self: ScriptObjectHandle | null,
          dt: number,
          three: typeof THREE,
        ) => void;
        return {
          id: e.id,
          name: e.name,
          objectId: e.objectId,
          started: false,
          mode: 'pending',
          initAndExtract: boundFactory,
          inlineFn,
        };
      } catch (err: any) {
        useStudio.getState().log(`[JS:${e.name}] Erro de sintaxe: ${err?.message ?? String(err)}`);
        return {
          id: e.id,
          name: e.name,
          objectId: e.objectId,
          started: true,
          mode: 'inline',
          errored: true,
        };
      }
    });
  }

  reset() {
    this.sig = '';
    this.scripts = [];
  }

  step(renderer: EditorRenderer, dt: number) {
    if (!this.scripts.length) return;
    const orvia = createLiveOrviaApi(renderer);
    for (const s of this.scripts) {
      if (s.errored) continue;
      const self = s.objectId ? orvia.find(s.objectId) : null;
      try {
        if (!s.started) {
          s.started = true;
          const extracted = s.initAndExtract?.(orvia, self, dt);
          if (extracted && (extracted.onStart || extracted.onUpdate)) {
            s.mode = 'hooks';
            s.onStart = extracted.onStart ?? undefined;
            s.onUpdate = extracted.onUpdate ?? undefined;
            s.onStart?.(orvia, self);
            s.onUpdate?.(orvia, self, dt);
          } else {
            // initAndExtract already executed top-level inline code for this first frame
            s.mode = 'inline';
          }
          continue;
        }
        if (s.mode === 'hooks') {
          s.onUpdate?.(orvia, self, dt);
        } else if (s.mode === 'inline') {
          s.inlineFn?.(orvia, self, dt, THREE);
        }
      } catch (err: any) {
        s.errored = true;
        useStudio.getState().log(`[JS:${s.name}] Erro em execução: ${err?.message ?? String(err)}`);
      }
    }
  }
}
