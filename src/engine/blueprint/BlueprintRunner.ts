import type { BlueprintGraph, BlueprintLink, BlueprintNode, ExpressionWeights, InputActionMapEntry, PostProcessingSettings, Project, Vec3 } from '../../types';
import { engineEvents } from '../core/EventBus';
import { BLUEPRINT_NODE_DEFS } from './blueprintNodes';
import type { MergedMobileInput } from '../input/mobileControlsState';

export interface BlueprintExecutionHost {
  getPosition: (id: string) => Vec3;
  getRotation?: (id: string) => Vec3;
  getScale?: (id: string) => Vec3;
  getForwardVector?: (id: string) => Vec3;
  setPosition: (id: string, x: number, y: number, z: number) => void;
  move: (id: string, dx: number, dy: number, dz: number) => void;
  rotate: (id: string, rx: number, ry: number, rz: number) => void;
  setRotation: (id: string, rx: number, ry: number, rz: number) => void;
  setScale: (id: string, sx: number, sy: number, sz: number) => void;
  lookAt?: (id: string, targetPos: Vec3) => void;
  applyImpulse: (id: string, vx: number, vy: number, vz: number) => void;
  setVelocity?: (id: string, vx: number, vy: number, vz: number) => void;
  getVelocity?: (id: string) => Vec3;
  setPhysicsProps?: (id: string, patch: { useGravity?: boolean; isStatic?: boolean; mass?: number; gravityScale?: number; lockRotation?: boolean }) => void;
  moveAndCollide?: (id: string, dx: number, dy: number, dz: number, slide?: boolean) => { hit: boolean; otherId: string; normal: Vec3; point: Vec3; grounded: boolean };
  setColliderProps?: (id: string, colliderIdx: number, patch: { enabled?: boolean; isTrigger?: boolean; collisionLayer?: number; collisionMask?: number }) => void;
  isColliding?: (id: string, otherId?: string) => boolean;
  isGrounded?: (id: string) => boolean;
  getTerrainHeightAt?: (x: number, z: number) => number;
  raycast?: (origin: Vec3, direction: Vec3, maxDistance: number, excludeId?: string) => { bodyId: string; point: Vec3; normal?: Vec3; distance: number } | null;
  setVisible: (id: string, visible: boolean) => void;
  spawnObject?: (templateId: string, pos: Vec3) => string | null;
  destroyObject?: (id: string) => void;
  getPlayerId?: () => string;
  setPlayerController?: (id: string, speed?: number, jumpForce?: number) => void;
  findObject?: (query: string, byTag?: boolean) => string;
  setAIState: (id: string, state: string) => void;
  getAIState?: (id: string) => string;
  setAITarget?: (id: string, targetId: string | null, speed?: number) => void;
  setMaterialColor?: (id: string, color: string) => void;
  setMaterialProps?: (id: string, patch: {
    emissive?: string;
    emissiveIntensity?: number;
    opacity?: number;
    roughness?: number;
    metallic?: number;
    clearcoat?: number;
    clearcoatRoughness?: number;
    transmission?: number;
    ior?: number;
    sheen?: number;
    envMapIntensity?: number;
  }) => void;
  controlParticles?: (id: string, opts: { active?: boolean; burst?: number; rate?: number; color?: string }) => void;
  setLight?: (id: string, patch: { intensity?: number; color?: string }) => void;
  setPostBloom?: (patch: { enabled: boolean; strength?: number; threshold?: number }) => void;
  setPostFx?: (patch: Partial<PostProcessingSettings>) => void;
  setExposure?: (exposure: number) => void;
  setFog?: (patch: { enabled: boolean; color?: string; density?: number }) => void;
  playSound?: (clipId: string, opts?: { volume?: number; loop?: boolean }) => void;
  stopSound?: (clipId: string) => void;
  setMasterVolume?: (volume: number) => void;
  playAnimation?: (actionId: string, opts?: { speed?: number; loop?: boolean }) => void;
  stopAnimation?: () => void;
  setAnimationFrame?: (actionId: string, frame: number) => void;
  getAnimationFrame?: () => number;
  setExpression?: (id: string, expr: keyof ExpressionWeights, weight: number) => void;
  setAnimatorParam?: (id: string, name: string, value: number | boolean) => void;
  getAnimatorParam?: (id: string, name: string) => number | boolean;
  setAnimatorTrigger?: (id: string, name: string) => void;
  resetAnimatorTrigger?: (id: string, name: string) => void;
  getAnimatorState?: (id: string, layerIndex?: number) => string;
  setBonePose?: (id: string, boneIdOrSlot: string, patch: { rotation?: Vec3; position?: Vec3; scale?: Vec3 }) => void;
  getBonePose?: (id: string, boneIdOrSlot: string) => Vec3;
  setIKTarget?: (id: string, constraintIdOrName: string, targetPos?: Vec3, weight?: number, hintPos?: Vec3, enabled?: boolean) => void;
  setLookAtTarget?: (id: string, opts: { targetPos?: Vec3; targetObjectId?: string | null; weight?: number; enabled?: boolean }) => void;
  setFingerPose?: (id: string, side: 'left' | 'right', pose: Record<string, any>) => void;
  setFootGrounding?: (id: string, enabled: boolean, weight?: number) => void;
  setRootMotion?: (id: string, enabled: boolean) => void;
  getActiveCameraId?: () => string;
  setActiveCamera?: (cameraId: string) => void;
  setCameraFov?: (cameraId: string, fov: number) => void;
  getCameraPosition?: (cameraId?: string) => Vec3;
  setCameraPosition?: (cameraId: string | undefined, x: number, y: number, z: number) => void;
  moveCamera?: (cameraId: string | undefined, dx: number, dy: number, dz: number) => void;
  getCameraRotation?: (cameraId?: string) => Vec3;
  setCameraRotation?: (cameraId: string | undefined, rx: number, ry: number, rz: number) => void;
  rotateCamera?: (cameraId: string | undefined, drx: number, dry: number, drz: number) => void;
  lookAtCamera?: (cameraId: string | undefined, targetPos: Vec3) => void;
  getCameraForward?: (cameraId?: string) => Vec3;
  getCameraRight?: (cameraId?: string) => Vec3;
  followCameraTarget?: (cameraId: string | undefined, targetId: string, offset: Vec3, smoothing?: number, lookAtOffset?: Vec3) => void;
  markScriptTransform?: (id: string) => void;
  cameraShake?: (intensity: number, duration: number) => void;
  setUiText?: (id: string, text: string) => void;
  setUiValue?: (id: string, value: number) => void;
  setUiVisible?: (id: string, visible: boolean) => void;
  getUiText?: (id: string) => string;
  getUiValue?: (id: string) => number;
  isKeyDown: (key: string) => boolean;
  getInputMap?: () => InputActionMapEntry[];
  getMobileInput?: () => MergedMobileInput;
  onLog?: (entry: { blueprintId: string; blueprintName: string; message: string; level: 'info' | 'warn' | 'error' }) => void;
}

interface PendingDelay {
  remainingSec: number;
  resumeNodeId: string;
  resumePin: string;
}

interface BlueprintInstanceState {
  graphId: string;
  started: boolean;
  variables: Map<string, any>;
  doOnceFired: Set<string>;
  flipFlopIsA: Map<string, boolean>;
  gateOpen: Map<string, boolean>;
  delays: PendingDelay[];
  prevKeysDown: Set<string>;
  prevKeysForRelease: Set<string>;
  transientOutputs: Map<string, Record<string, any>>;
  recentExecuted: Map<string, number>;
  recentLinks: Map<string, number>;
}

export interface BlueprintDebugSnapshot {
  variables: Record<string, any>;
  recentNodeIds: string[];
  recentLinkIds: string[];
  activeDelayCount: number;
}

const MAX_EXEC_STEPS_PER_FRAME = 1024;
const MAX_CALL_DEPTH = 32;

function toNumber(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toVec3(v: unknown, fallback: Vec3 = [0, 0, 0]): Vec3 {
  if (Array.isArray(v) && v.length >= 3) {
    return [toNumber(v[0], fallback[0]), toNumber(v[1], fallback[1]), toNumber(v[2], fallback[2])];
  }
  return [...fallback];
}

function matchKey(host: BlueprintExecutionHost, key: string): boolean {
  if (!key) return false;
  if (host.isKeyDown(key)) return true;
  if (key.startsWith('Key')) return host.isKeyDown(key.slice(3).toLowerCase());
  if (key === 'Space') return host.isKeyDown(' ');
  return false;
}

/**
 * Deterministic Unreal-style Blueprint graph execution engine.
 * Supports per-object and project-level Blueprints, events, flow control,
 * typed variables, pure evaluation memoization, custom functions, and live debug watches.
 */
export class BlueprintRunner {
  private states = new Map<string, BlueprintInstanceState>();
  private collisionQueue: Array<{ aId: string; bId: string; impulse: number; normal: Vec3; point: Vec3 }> = [];
  private triggerQueue: Array<{ aId: string; bId: string; type: 'enter' | 'stay' | 'exit' }> = [];
  private aiStateQueue: Array<{ objectId: string; from: string; to: string }> = [];
  private customEventQueue: Array<{ name: string; payload?: unknown }> = [];
  private elapsedSec = 0;
  private unsubscribes: Array<() => void> = [];

  constructor() {
    this.bindEngineEvents();
  }

  private bindEngineEvents() {
    this.dispose();
    this.unsubscribes.push(
      engineEvents.on('collision', (ev) => {
        this.collisionQueue.push({
          aId: ev.aId,
          bId: ev.bId,
          impulse: ev.impulse,
          normal: ev.normal ?? [0, 1, 0],
          point: ev.point ?? [0, 0, 0],
        });
        if (this.collisionQueue.length > 64) this.collisionQueue.shift();
      }),
      engineEvents.on('trigger', (ev) => {
        this.triggerQueue.push({ aId: ev.aId, bId: ev.bId, type: ev.type ?? 'enter' });
        if (this.triggerQueue.length > 64) this.triggerQueue.shift();
      }),
      engineEvents.on('ai:state', (ev) => {
        this.aiStateQueue.push({ objectId: ev.objectId, from: ev.from, to: ev.to });
        if (this.aiStateQueue.length > 64) this.aiStateQueue.shift();
      }),
      engineEvents.on('custom', (ev) => {
        this.customEventQueue.push({ name: ev.name, payload: ev.payload });
        if (this.customEventQueue.length > 64) this.customEventQueue.shift();
      }),
    );
  }

  reset() {
    this.states.clear();
    this.collisionQueue = [];
    this.triggerQueue = [];
    this.aiStateQueue = [];
    this.customEventQueue = [];
    this.elapsedSec = 0;
  }

  dispose() {
    for (const u of this.unsubscribes) u();
    this.unsubscribes = [];
  }

  emitCustomEvent(name: string, payload?: unknown) {
    this.customEventQueue.push({ name, payload });
  }

  getDebugSnapshot(blueprintId: string, blueprint?: BlueprintGraph): BlueprintDebugSnapshot {
    const st = this.states.get(blueprintId);
    const variables: Record<string, any> = {};
    if (blueprint) {
      for (const v of blueprint.variables) {
        variables[v.name] = st?.variables.has(v.id) ? st.variables.get(v.id) : v.defaultValue;
      }
    }
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const recentNodeIds: string[] = [];
    const recentLinkIds: string[] = [];
    if (st) {
      for (const [nodeId, ts] of st.recentExecuted.entries()) {
        if (now - ts < 380) recentNodeIds.push(nodeId);
        else st.recentExecuted.delete(nodeId);
      }
      for (const [linkId, ts] of st.recentLinks.entries()) {
        if (now - ts < 380) recentLinkIds.push(linkId);
        else st.recentLinks.delete(linkId);
      }
    }
    return {
      variables,
      recentNodeIds,
      recentLinkIds,
      activeDelayCount: st?.delays.length ?? 0,
    };
  }

  stepProject(project: Project, dt: number, host: BlueprintExecutionHost) {
    const safeDt = Math.max(0.0001, Math.min(0.1, dt));
    this.elapsedSec += safeDt;

    const graphs: Array<{ graph: BlueprintGraph; ownerId: string | null }> = [];
    for (const bp of project.blueprints ?? []) {
      if (bp?.enabled) graphs.push({ graph: bp, ownerId: bp.targetObjectId ?? null });
    }
    for (const obj of project.objects) {
      if (obj.blueprint?.enabled) {
        graphs.push({ graph: obj.blueprint, ownerId: obj.blueprint.targetObjectId || obj.id });
      }
    }

    if (graphs.length === 0) {
      this.collisionQueue.length = 0;
      this.triggerQueue.length = 0;
      this.aiStateQueue.length = 0;
      this.customEventQueue.length = 0;
      return;
    }

    const collisions = this.collisionQueue.splice(0);
    const triggers = this.triggerQueue.splice(0);
    const aiChanges = this.aiStateQueue.splice(0);
    const customEvents = this.customEventQueue.splice(0);

    for (const entry of graphs) {
      this.stepGraph(entry.graph, entry.ownerId, safeDt, host, collisions, triggers, aiChanges, customEvents);
    }
  }

  private ensureState(graph: BlueprintGraph): BlueprintInstanceState {
    let st = this.states.get(graph.id);
    if (!st) {
      st = {
        graphId: graph.id,
        started: false,
        variables: new Map(),
        doOnceFired: new Set(),
        flipFlopIsA: new Map(),
        gateOpen: new Map(),
        delays: [],
        prevKeysDown: new Set(),
        prevKeysForRelease: new Set(),
        transientOutputs: new Map(),
        recentExecuted: new Map(),
        recentLinks: new Map(),
      };
      for (const v of graph.variables) {
        st.variables.set(v.id, Array.isArray(v.defaultValue) ? [...v.defaultValue] : v.defaultValue);
      }
      this.states.set(graph.id, st);
    } else {
      // Sync newly added variables from live editor edits
      for (const v of graph.variables) {
        if (!st.variables.has(v.id)) {
          st.variables.set(v.id, Array.isArray(v.defaultValue) ? [...v.defaultValue] : v.defaultValue);
        }
      }
    }
    return st;
  }

  private stepGraph(
    graph: BlueprintGraph,
    ownerId: string | null,
    dt: number,
    host: BlueprintExecutionHost,
    collisions: Array<{ aId: string; bId: string; impulse: number; normal: Vec3; point: Vec3 }>,
    triggers: Array<{ aId: string; bId: string; type: 'enter' | 'stay' | 'exit' }>,
    aiChanges: Array<{ objectId: string; from: string; to: string }>,
    customEvents: Array<{ name: string; payload?: unknown }>,
  ) {
    const st = this.ensureState(graph);
    const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
    const inLinkMap = new Map<string, BlueprintLink>();
    const outLinksMap = new Map<string, BlueprintLink[]>();

    for (const l of graph.links) {
      inLinkMap.set(`${l.toNodeId}:${l.toPin}`, l);
      const outKey = `${l.fromNodeId}:${l.fromPin}`;
      const list = outLinksMap.get(outKey) ?? [];
      list.push(l);
      outLinksMap.set(outKey, list);
    }

    const pureMemo = new Map<string, any>();
    let execCounter = 0;

    const markActive = (nodeId: string) => {
      st.recentExecuted.set(nodeId, typeof performance !== 'undefined' ? performance.now() : Date.now());
    };

    const resolveTargetId = (node: BlueprintNode, fallbackOwnerId: string | null): string => {
      const explicit = String(node.params.targetId ?? '');
      if (explicit) return explicit;
      return fallbackOwnerId ?? '';
    };

    const evalInput = (node: BlueprintNode, pinKey: string, fallback: any, visiting = new Set<string>()): any => {
      const link = inLinkMap.get(`${node.id}:${pinKey}`);
      if (link) {
        return evalOutput(link.fromNodeId, link.fromPin, visiting);
      }
      const def = BLUEPRINT_NODE_DEFS[node.type]?.inputs.find((p) => p.key === pinKey);
      if (node.params && node.params[pinKey] !== undefined) return node.params[pinKey];
      if (fallback !== undefined) return fallback;
      return def?.defaultValue;
    };

    const evalOutput = (nodeId: string, pinKey: string, visiting = new Set<string>()): any => {
      const cacheKey = `${nodeId}:${pinKey}`;
      if (pureMemo.has(cacheKey)) return pureMemo.get(cacheKey);
      if (visiting.has(cacheKey)) return undefined;

      const node = nodeMap.get(nodeId);
      if (!node) return undefined;

      const transient = st.transientOutputs.get(nodeId);
      if (transient && pinKey in transient) {
        return transient[pinKey];
      }

      visiting.add(cacheKey);
      let result: any;

      switch (node.type) {
        case 'var_get':
        case 'var_set': {
          const varId = String(node.params.varId ?? '');
          result = st.variables.get(varId);
          break;
        }
        case 'const_number':
          result = toNumber(node.params.value, 0);
          break;
        case 'const_boolean':
          result = Boolean(node.params.value);
          break;
        case 'const_string':
          result = String(node.params.value ?? '');
          break;
        case 'const_vec3':
          result = [toNumber(node.params.x, 0), toNumber(node.params.y, 0), toNumber(node.params.z, 0)] as Vec3;
          break;
        case 'pure_self':
          result = ownerId ?? '';
          break;
        case 'pure_get_player': {
          const pId = host.getPlayerId?.() ?? '';
          result = pinKey === 'location'
            ? (pId ? host.getPosition(pId) : [0, 0, 0])
            : pId;
          break;
        }
        case 'pure_get_object':
          result = String(node.params.objectId ?? '');
          break;
        case 'pure_find_object': {
          const q = String(node.params.query ?? '');
          const byTag = node.params.findMode === 'tag';
          const foundId = q ? (host.findObject?.(q, byTag) ?? '') : '';
          result = pinKey === 'found' ? Boolean(foundId) : foundId;
          break;
        }
        case 'pure_get_position': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId), visiting) ?? '');
          const pos: Vec3 = tgt ? host.getPosition(tgt) : [0, 0, 0];
          if (pinKey === 'location') result = pos;
          else if (pinKey === 'x') result = pos[0];
          else if (pinKey === 'y') result = pos[1];
          else if (pinKey === 'z') result = pos[2];
          break;
        }
        case 'pure_get_rotation': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId), visiting) ?? '');
          result = tgt ? (host.getRotation?.(tgt) ?? [0, 0, 0]) : [0, 0, 0];
          break;
        }
        case 'pure_get_scale': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId), visiting) ?? '');
          result = tgt ? (host.getScale?.(tgt) ?? [1, 1, 1]) : [1, 1, 1];
          break;
        }
        case 'pure_forward_vector': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId), visiting) ?? '');
          result = tgt ? (host.getForwardVector?.(tgt) ?? [0, 0, -1]) : [0, 0, -1];
          break;
        }
        case 'pure_get_velocity': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId), visiting) ?? '');
          const vel: Vec3 = tgt ? (host.getVelocity?.(tgt) ?? [0, 0, 0]) : [0, 0, 0];
          result = pinKey === 'speed' ? Math.hypot(vel[0], vel[1], vel[2]) : vel;
          break;
        }
        case 'pure_is_grounded': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId), visiting) ?? '');
          result = tgt ? Boolean(host.isGrounded?.(tgt)) : false;
          break;
        }
        case 'pure_is_colliding': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId), visiting) ?? '');
          const other = String(evalInput(node, 'other', node.params.otherId ?? '', visiting) ?? '');
          result = tgt ? Boolean(host.isColliding?.(tgt, other || undefined)) : false;
          break;
        }
        case 'pure_terrain_height': {
          const x = toNumber(evalInput(node, 'x', node.params.x ?? 0, visiting), 0);
          const z = toNumber(evalInput(node, 'z', node.params.z ?? 0, visiting), 0);
          result = host.getTerrainHeightAt?.(x, z) ?? 0;
          break;
        }
        case 'pure_get_ai_state': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId), visiting) ?? '');
          result = tgt ? (host.getAIState?.(tgt) ?? 'idle') : 'idle';
          break;
        }
        case 'pure_get_animation_frame':
          result = host.getAnimationFrame?.() ?? 0;
          break;
        case 'pure_get_active_camera':
          result = host.getActiveCameraId?.() ?? '';
          break;
        case 'pure_get_ui_value': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId), visiting) ?? '');
          result = tgt ? (host.getUiValue?.(tgt) ?? 0) : 0;
          break;
        }
        case 'pure_get_ui_text': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId), visiting) ?? '');
          result = tgt ? (host.getUiText?.(tgt) ?? '') : '';
          break;
        }
        case 'pure_is_key_down':
          result = matchKey(host, String(node.params.key ?? 'Space'));
          break;
        case 'pure_input_axis': {
          const axis = String(node.params.axis ?? 'horizontal');
          const mob = host.getMobileInput?.();
          if (axis === 'vertical') {
            const pos = matchKey(host, 'KeyW') || matchKey(host, 'ArrowUp') ? 1 : 0;
            const neg = matchKey(host, 'KeyS') || matchKey(host, 'ArrowDown') ? 1 : 0;
            result = Math.max(-1, Math.min(1, pos - neg + (mob?.joyY ?? 0)));
          } else if (axis === 'vertical_y') {
            result = Math.max(-1, Math.min(1, (mob?.vertical ?? 0) + (mob?.axisY ?? 0)));
          } else if (axis === 'axis_z') {
            result = Math.max(-1, Math.min(1, mob?.axisZ ?? 0));
          } else {
            const pos = matchKey(host, 'KeyD') || matchKey(host, 'ArrowRight') ? 1 : 0;
            const neg = matchKey(host, 'KeyA') || matchKey(host, 'ArrowLeft') ? 1 : 0;
            result = Math.max(-1, Math.min(1, pos - neg + (mob?.joyX ?? 0) + (mob?.axisX ?? 0)));
          }
          break;
        }
        case 'pure_mobile_input': {
          const mob = host.getMobileInput?.();
          if (pinKey === 'joyX') result = mob?.joyX ?? 0;
          else if (pinKey === 'joyY') result = mob?.joyY ?? 0;
          else if (pinKey === 'vertical') result = mob?.vertical ?? 0;
          else if (pinKey === 'axisX') result = mob?.axisX ?? 0;
          else if (pinKey === 'axisY') result = mob?.axisY ?? 0;
          else if (pinKey === 'axisZ') result = mob?.axisZ ?? 0;
          else if (pinKey === 'active') result = Boolean(mob?.active);
          else result = 0;
          break;
        }
        case 'pure_distance': {
          const a = toVec3(evalInput(node, 'a', [0, 0, 0], visiting));
          const b = toVec3(evalInput(node, 'b', [0, 0, 0], visiting));
          result = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
          break;
        }
        case 'pure_make_vec3': {
          const x = toNumber(evalInput(node, 'x', node.params.x ?? 0, visiting));
          const y = toNumber(evalInput(node, 'y', node.params.y ?? 0, visiting));
          const z = toNumber(evalInput(node, 'z', node.params.z ?? 0, visiting));
          result = [x, y, z] as Vec3;
          break;
        }
        case 'pure_break_vec3': {
          const v = toVec3(evalInput(node, 'vec', [0, 0, 0], visiting));
          if (pinKey === 'x') result = v[0];
          else if (pinKey === 'y') result = v[1];
          else result = v[2];
          break;
        }
        case 'pure_vec3_add': {
          const a = toVec3(evalInput(node, 'a', [0, 0, 0], visiting));
          const b = toVec3(evalInput(node, 'b', [0, 0, 0], visiting));
          result = [a[0] + b[0], a[1] + b[1], a[2] + b[2]] as Vec3;
          break;
        }
        case 'pure_scale_vec3': {
          const v = toVec3(evalInput(node, 'vec', node.params.vec ?? [1, 0, 0], visiting));
          const s = toNumber(evalInput(node, 'scale', node.params.scale ?? 1, visiting), 1);
          result = [v[0] * s, v[1] * s, v[2] * s] as Vec3;
          break;
        }
        case 'pure_math': {
          const a = toNumber(evalInput(node, 'a', node.params.a ?? 0, visiting));
          const b = toNumber(evalInput(node, 'b', node.params.b ?? 1, visiting));
          const op = String(node.params.op ?? 'add');
          if (op === 'sub' || op === 'subtract') result = a - b;
          else if (op === 'mul' || op === 'multiply') result = a * b;
          else if (op === 'div' || op === 'divide') result = b === 0 ? 0 : a / b;
          else if (op === 'mod') result = b === 0 ? 0 : a % b;
          else if (op === 'min') result = Math.min(a, b);
          else if (op === 'max') result = Math.max(a, b);
          else if (op === 'pow') result = Math.pow(a, b);
          else result = a + b;
          break;
        }
        case 'pure_lerp': {
          const a = toNumber(evalInput(node, 'a', node.params.a ?? 0, visiting));
          const b = toNumber(evalInput(node, 'b', node.params.b ?? 1, visiting));
          const alpha = toNumber(evalInput(node, 'alpha', node.params.alpha ?? 0.5, visiting), 0.5);
          result = a + (b - a) * alpha;
          break;
        }
        case 'pure_clamp': {
          const val = toNumber(evalInput(node, 'value', node.params.value ?? 0, visiting));
          const mn = toNumber(evalInput(node, 'min', node.params.min ?? 0, visiting));
          const mx = toNumber(evalInput(node, 'max', node.params.max ?? 1, visiting));
          result = Math.max(mn, Math.min(mx, val));
          break;
        }
        case 'pure_compare': {
          const a = toNumber(evalInput(node, 'a', node.params.a ?? 0, visiting));
          const b = toNumber(evalInput(node, 'b', node.params.b ?? 0, visiting));
          const op = String(node.params.op ?? '>');
          if (op === '==' || op === 'eq') result = Math.abs(a - b) < 1e-6;
          else if (op === '!=' || op === 'ne') result = Math.abs(a - b) >= 1e-6;
          else if (op === '>=') result = a >= b;
          else if (op === '<') result = a < b;
          else if (op === '<=') result = a <= b;
          else result = a > b;
          break;
        }
        case 'pure_logic': {
          const a = Boolean(evalInput(node, 'a', node.params.a ?? true, visiting));
          const b = Boolean(evalInput(node, 'b', node.params.b ?? true, visiting));
          const op = String(node.params.op ?? 'and');
          if (op === 'or') result = a || b;
          else if (op === 'not') result = !a;
          else if (op === 'xor') result = a !== b;
          else result = a && b;
          break;
        }
        case 'pure_wave': {
          const t = toNumber(evalInput(node, 'time', this.elapsedSec, visiting), this.elapsedSec);
          const f = toNumber(evalInput(node, 'freq', node.params.freq ?? 2, visiting), 2);
          const amp = toNumber(evalInput(node, 'amp', node.params.amp ?? 1, visiting), 1);
          result = Math.sin(t * f) * amp;
          break;
        }
        case 'pure_random_range': {
          const min = toNumber(evalInput(node, 'min', node.params.min ?? 0, visiting), 0);
          const max = toNumber(evalInput(node, 'max', node.params.max ?? 10, visiting), 10);
          result = min + Math.random() * (max - min);
          break;
        }
        case 'pure_time':
          result = this.elapsedSec;
          break;
        default:
          result = undefined;
      }

      visiting.delete(cacheKey);
      pureMemo.set(cacheKey, result);
      return result;
    };

    const followExec = (fromNodeId: string, fromPin: string, depth = 0) => {
      if (depth > MAX_CALL_DEPTH || execCounter > MAX_EXEC_STEPS_PER_FRAME) return;
      const links = outLinksMap.get(`${fromNodeId}:${fromPin}`);
      if (!links || links.length === 0) return;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      for (const link of links) {
        st.recentLinks.set(link.id, now);
        executeNode(link.toNodeId, link.toPin, depth + 1);
      }
    };

    const executeNode = (nodeId: string, inPin: string, depth = 0) => {
      if (depth > MAX_CALL_DEPTH || ++execCounter > MAX_EXEC_STEPS_PER_FRAME) return;
      const node = nodeMap.get(nodeId);
      if (!node) return;
      markActive(nodeId);

      switch (node.type) {
        case 'flow_branch': {
          const cond = Boolean(evalInput(node, 'condition', node.params.condition ?? true));
          followExec(nodeId, cond ? 'true' : 'false', depth);
          break;
        }
        case 'flow_sequence': {
          followExec(nodeId, 'then0', depth);
          followExec(nodeId, 'then1', depth);
          followExec(nodeId, 'then2', depth);
          break;
        }
        case 'flow_flipflop': {
          const curIsA = st.flipFlopIsA.get(nodeId) ?? true;
          st.transientOutputs.set(nodeId, { isA: curIsA });
          st.flipFlopIsA.set(nodeId, !curIsA);
          followExec(nodeId, curIsA ? 'a' : 'b', depth);
          break;
        }
        case 'flow_do_once': {
          if (inPin === 'reset') {
            st.doOnceFired.delete(nodeId);
            return;
          }
          if (!st.doOnceFired.has(nodeId)) {
            st.doOnceFired.add(nodeId);
            followExec(nodeId, 'completed', depth);
          }
          break;
        }
        case 'flow_gate': {
          const isOpen = st.gateOpen.has(nodeId)
            ? st.gateOpen.get(nodeId)!
            : !Boolean(node.params.startClosed);
          if (inPin === 'open') {
            st.gateOpen.set(nodeId, true);
            return;
          }
          if (inPin === 'close') {
            st.gateOpen.set(nodeId, false);
            return;
          }
          if (inPin === 'toggle') {
            st.gateOpen.set(nodeId, !isOpen);
            return;
          }
          if (isOpen) {
            followExec(nodeId, 'exit', depth);
          }
          break;
        }
        case 'flow_for_loop': {
          const first = Math.round(toNumber(evalInput(node, 'firstIndex', node.params.firstIndex ?? 0), 0));
          const last = Math.round(toNumber(evalInput(node, 'lastIndex', node.params.lastIndex ?? 3), 3));
          const maxIter = Math.min(last, first + 256);
          for (let i = first; i <= maxIter; i++) {
            st.transientOutputs.set(nodeId, { index: i });
            pureMemo.delete(`${nodeId}:index`);
            followExec(nodeId, 'loopBody', depth + 1);
            if (execCounter > MAX_EXEC_STEPS_PER_FRAME) break;
          }
          followExec(nodeId, 'completed', depth);
          break;
        }
        case 'flow_delay': {
          const dur = Math.max(0, toNumber(evalInput(node, 'duration', node.params.duration ?? 1), 1));
          if (dur <= 0.0001) {
            followExec(nodeId, 'completed', depth);
          } else {
            st.delays.push({ remainingSec: dur, resumeNodeId: nodeId, resumePin: 'completed' });
          }
          break;
        }
        case 'var_set': {
          const varId = String(node.params.varId ?? '');
          const nextVal = evalInput(node, 'value', node.params.value);
          if (varId) {
            const valCopy = Array.isArray(nextVal) ? [...nextVal] : nextVal;
            st.variables.set(varId, valCopy);
            pureMemo.delete(`${nodeId}:value`);
            // Invalidate any var_get nodes pointing to same variable in this pass
            for (const gNode of graph.nodes) {
              if (gNode.type === 'var_get' && gNode.params.varId === varId) {
                pureMemo.delete(`${gNode.id}:value`);
              }
            }
          }
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'func_call': {
          const fnId = String(node.params.funcId ?? '');
          if (fnId) {
            const entryNode = graph.nodes.find((n) => n.type === 'func_entry' && n.params.funcId === fnId);
            if (entryNode) {
              markActive(entryNode.id);
              followExec(entryNode.id, 'exec', depth + 1);
            }
          }
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'func_trigger_event': {
          const eventName = String(node.params.eventName ?? '').trim();
          if (eventName) {
            this.customEventQueue.push({ name: eventName });
            engineEvents.emit('custom', { name: eventName });
          }
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_move': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const delta = toVec3(evalInput(node, 'delta', node.params.delta ?? [0, 0, -2]));
          const speed = toNumber(evalInput(node, 'speed', node.params.speed ?? 1), 1);
          const mul = node.params.useDeltaTime === false ? speed : speed * dt;
          if (tgt) host.move(tgt, delta[0] * mul, delta[1] * mul, delta[2] * mul);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_position': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const loc = toVec3(evalInput(node, 'location', node.params.location ?? [0, 0, 0]));
          if (tgt) host.setPosition(tgt, loc[0], loc[1], loc[2]);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_rotate': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const rot = toVec3(evalInput(node, 'deltaRot', node.params.deltaRot ?? [0, 1.5, 0]));
          const speed = toNumber(evalInput(node, 'speed', node.params.speed ?? 1), 1);
          const mul = node.params.useDeltaTime === false ? speed : speed * dt;
          if (tgt) host.rotate(tgt, rot[0] * mul, rot[1] * mul, rot[2] * mul);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_rotation': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const rot = toVec3(evalInput(node, 'rotation', node.params.rotation ?? [0, 0, 0]));
          if (tgt) host.setRotation(tgt, rot[0], rot[1], rot[2]);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_scale': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const sc = toVec3(evalInput(node, 'scale', node.params.scale ?? [1, 1, 1]), [1, 1, 1]);
          if (tgt) host.setScale(tgt, Math.max(0.01, sc[0]), Math.max(0.01, sc[1]), Math.max(0.01, sc[2]));
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_apply_impulse': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const imp = toVec3(evalInput(node, 'impulse', node.params.impulse ?? [0, 6, 0]));
          if (tgt) host.applyImpulse(tgt, imp[0], imp[1], imp[2]);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_apply_force': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const force = toVec3(evalInput(node, 'force', node.params.force ?? [0, 12, 0]));
          if (tgt) host.applyImpulse(tgt, force[0] * dt, force[1] * dt, force[2] * dt);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_visible': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const vis = Boolean(evalInput(node, 'visible', node.params.visible ?? true));
          if (tgt) host.setVisible(tgt, vis);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_ai_state': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const state = String(evalInput(node, 'state', node.params.state ?? 'chase') ?? 'chase');
          if (tgt) host.setAIState(tgt, state);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_ai_target': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const chase = String(evalInput(node, 'chaseTarget', node.params.chaseTargetId ?? '') ?? '');
          const speed = toNumber(evalInput(node, 'speed', node.params.speed ?? 3.5), 3.5);
          if (tgt) host.setAITarget?.(tgt, chase || null, speed);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_player': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const speed = toNumber(evalInput(node, 'speed', node.params.speed ?? 5), 5);
          const jumpForce = toNumber(evalInput(node, 'jumpForce', node.params.jumpForce ?? 6), 6);
          if (tgt) host.setPlayerController?.(tgt, speed, jumpForce);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_player_move': {
          const pId = host.getPlayerId?.() || resolveTargetId(node, ownerId);
          const dir = toVec3(evalInput(node, 'direction', node.params.direction ?? [0, 0, -1]));
          const speed = toNumber(evalInput(node, 'speed', node.params.speed ?? 5), 5);
          if (pId) {
            host.move(pId, dir[0] * speed * dt, dir[1] * speed * dt, dir[2] * speed * dt);
          }
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_player_jump': {
          const pId = host.getPlayerId?.() || resolveTargetId(node, ownerId);
          const force = toNumber(evalInput(node, 'force', node.params.force ?? 6.5), 6.5);
          const reqGround = Boolean(evalInput(node, 'requireGrounded', node.params.requireGrounded ?? true));
          if (pId && (!reqGround || !host.isGrounded || host.isGrounded(pId))) {
            host.applyImpulse(pId, 0, force, 0);
          }
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_look_at': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const objTarget = String(evalInput(node, 'lookAtObj', '') ?? '');
          const pos = objTarget
            ? host.getPosition(objTarget)
            : toVec3(evalInput(node, 'lookAtPos', node.params.lookAtPos ?? [0, 0, 0]));
          if (tgt) host.lookAt?.(tgt, pos);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_spawn_object': {
          const tpl = String(evalInput(node, 'template', node.params.templateId ?? resolveTargetId(node, ownerId)) ?? '');
          const loc = toVec3(evalInput(node, 'location', node.params.location ?? [0, 2, 0]));
          const spawned = tpl ? (host.spawnObject?.(tpl, loc) ?? '') : '';
          st.transientOutputs.set(nodeId, { spawned });
          pureMemo.delete(`${nodeId}:spawned`);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_destroy_object': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          if (tgt) host.destroyObject?.(tgt);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_velocity': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const vel = toVec3(evalInput(node, 'velocity', node.params.velocity ?? [0, 5, 0]));
          if (tgt) host.setVelocity?.(tgt, vel[0], vel[1], vel[2]);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_physics': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const useGravity = Boolean(evalInput(node, 'useGravity', node.params.useGravity ?? true));
          const isStatic = Boolean(evalInput(node, 'isStatic', node.params.isStatic ?? false));
          const mass = toNumber(evalInput(node, 'mass', node.params.mass ?? 1), 1);
          if (tgt) host.setPhysicsProps?.(tgt, { useGravity, isStatic, mass });
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_move_and_collide': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const delta = toVec3(evalInput(node, 'delta', node.params.delta ?? [1, 0, 0]));
          const slide = Boolean(evalInput(node, 'slide', node.params.slide ?? true));
          const mul = node.params.useDeltaTime === false ? 1 : dt;
          const res = tgt && host.moveAndCollide
            ? host.moveAndCollide(tgt, delta[0] * mul, delta[1] * mul, delta[2] * mul, slide)
            : { hit: false, otherId: '', normal: [0, 0, 0] as Vec3, point: [0, 0, 0] as Vec3, grounded: false };
          st.transientOutputs.set(nodeId, {
            hit: res.hit,
            otherObject: res.otherId,
            hitNormal: res.normal,
            hitPoint: res.point,
            grounded: res.grounded,
          });
          pureMemo.delete(`${nodeId}:hit`);
          pureMemo.delete(`${nodeId}:otherObject`);
          pureMemo.delete(`${nodeId}:hitNormal`);
          pureMemo.delete(`${nodeId}:hitPoint`);
          pureMemo.delete(`${nodeId}:grounded`);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_collider': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const colliderIndex = Math.max(0, Math.round(toNumber(node.params.colliderIndex ?? 0, 0)));
          const enabled = Boolean(evalInput(node, 'enabled', node.params.enabled ?? true));
          const isTrigger = Boolean(evalInput(node, 'isTrigger', node.params.isTrigger ?? false));
          const collisionLayer = Math.max(0, Math.round(toNumber(evalInput(node, 'layer', node.params.layer ?? 1), 1)));
          const collisionMask = Math.max(0, Math.round(toNumber(evalInput(node, 'mask', node.params.mask ?? 1), 1)));
          if (tgt) {
            host.setColliderProps?.(tgt, colliderIndex, { enabled, isTrigger, collisionLayer, collisionMask });
          }
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_raycast': {
          const origin = toVec3(evalInput(node, 'origin', node.params.origin ?? [0, 1, 0]));
          const direction = toVec3(evalInput(node, 'direction', node.params.direction ?? [0, 0, -1]), [0, 0, -1]);
          const maxDistance = Math.max(0.1, toNumber(evalInput(node, 'maxDistance', node.params.maxDistance ?? 50), 50));
          const ignoreId = String(evalInput(node, 'ignore', ownerId ?? '') ?? '');
          const hit = host.raycast?.(origin, direction, maxDistance, ignoreId || undefined) ?? null;
          st.transientOutputs.set(nodeId, {
            hitObject: hit?.bodyId ?? '',
            hitPoint: hit?.point ?? [0, 0, 0],
            hitNormal: hit?.normal ?? [0, 0, 0],
            distance: hit?.distance ?? maxDistance,
            didHit: Boolean(hit),
          });
          pureMemo.delete(`${nodeId}:hitObject`);
          pureMemo.delete(`${nodeId}:hitPoint`);
          pureMemo.delete(`${nodeId}:hitNormal`);
          pureMemo.delete(`${nodeId}:distance`);
          pureMemo.delete(`${nodeId}:didHit`);
          followExec(nodeId, hit ? 'hitExec' : 'missExec', depth);
          break;
        }
        case 'fn_vfx_particles': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const active = Boolean(evalInput(node, 'active', node.params.active ?? true));
          const burst = toNumber(evalInput(node, 'burstCount', node.params.burstCount ?? 24), 24);
          const rate = toNumber(evalInput(node, 'rate', node.params.rate ?? 30), 30);
          const color = String(evalInput(node, 'color', node.params.color ?? '#35d6c8') ?? '#35d6c8');
          if (tgt) host.controlParticles?.(tgt, { active, burst, rate, color });
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_light': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const intensity = toNumber(evalInput(node, 'intensity', node.params.intensity ?? 2.5), 2.5);
          const color = String(evalInput(node, 'color', node.params.color ?? '#ffffff') ?? '#ffffff');
          if (tgt) host.setLight?.(tgt, { intensity, color });
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_material_color': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const color = String(evalInput(node, 'color', node.params.color ?? '#35d6c8') ?? '#35d6c8');
          if (tgt) host.setMaterialColor?.(tgt, color);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_material_props': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const emissive = String(evalInput(node, 'emissive', node.params.emissive ?? '#38bdf8') ?? '#38bdf8');
          const emissiveIntensity = toNumber(evalInput(node, 'emissiveIntensity', node.params.emissiveIntensity ?? 1.5), 1.5);
          const opacity = Math.max(0, Math.min(1, toNumber(evalInput(node, 'opacity', node.params.opacity ?? 1), 1)));
          if (tgt) host.setMaterialProps?.(tgt, { emissive, emissiveIntensity, opacity });
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_material_pbr': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const roughness = Math.max(0, Math.min(1, toNumber(evalInput(node, 'roughness', node.params.roughness ?? 0.35), 0.35)));
          const metallic = Math.max(0, Math.min(1, toNumber(evalInput(node, 'metallic', node.params.metallic ?? 0), 0)));
          const clearcoat = Math.max(0, Math.min(1, toNumber(evalInput(node, 'clearcoat', node.params.clearcoat ?? 0), 0)));
          const transmission = Math.max(0, Math.min(1, toNumber(evalInput(node, 'transmission', node.params.transmission ?? 0), 0)));
          const emissiveIntensity = Math.max(0, toNumber(evalInput(node, 'emissiveIntensity', node.params.emissiveIntensity ?? 0), 0));
          const envMapIntensity = Math.max(0, Math.min(4, toNumber(evalInput(node, 'envMapIntensity', node.params.envMapIntensity ?? 1), 1)));
          if (tgt) {
            host.setMaterialProps?.(tgt, {
              roughness,
              metallic,
              clearcoat,
              transmission,
              emissiveIntensity,
              envMapIntensity,
            });
          }
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_post_bloom': {
          const enabled = Boolean(evalInput(node, 'enabled', node.params.enabled ?? true));
          const strength = toNumber(evalInput(node, 'strength', node.params.strength ?? 0.6), 0.6);
          const threshold = toNumber(evalInput(node, 'threshold', node.params.threshold ?? 0.75), 0.75);
          host.setPostBloom?.({ enabled, strength, threshold });
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_post_fx': {
          const toneMapping = String(node.params.toneMapping ?? 'agx') as PostProcessingSettings['toneMapping'];
          const vignetteStrength = Math.max(0, Math.min(0.95, toNumber(evalInput(node, 'vignetteStrength', node.params.vignetteStrength ?? 0.2), 0.2)));
          const contrastBoost = Math.max(0.5, Math.min(1.6, toNumber(evalInput(node, 'contrastBoost', node.params.contrastBoost ?? 1.05), 1.05)));
          const saturationBoost = Math.max(0, Math.min(2, toNumber(evalInput(node, 'saturationBoost', node.params.saturationBoost ?? 1.05), 1.05)));
          const chromaticAberration = Math.max(0, Math.min(2, toNumber(evalInput(node, 'chromaticAberration', node.params.chromaticAberration ?? 0), 0)));
          const fxaaEnabled = Boolean(evalInput(node, 'fxaaEnabled', node.params.fxaaEnabled ?? true));
          host.setPostFx?.({
            toneMapping,
            vignetteStrength,
            contrastBoost,
            saturationBoost,
            chromaticAberration,
            fxaaEnabled,
          });
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_exposure': {
          const exposure = toNumber(evalInput(node, 'exposure', node.params.exposure ?? 1.2), 1.2);
          host.setExposure?.(exposure);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_fog': {
          const enabled = Boolean(evalInput(node, 'enabled', node.params.enabled ?? true));
          const color = String(evalInput(node, 'color', node.params.color ?? '#0b1220') ?? '#0b1220');
          const density = toNumber(evalInput(node, 'density', node.params.density ?? 0.04), 0.04);
          host.setFog?.({ enabled, color, density });
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_play_sound': {
          const clipId = String(node.params.clipId ?? '');
          const volume = toNumber(evalInput(node, 'volume', node.params.volume ?? 1), 1);
          const loop = Boolean(evalInput(node, 'loop', node.params.loop ?? false));
          if (clipId) host.playSound?.(clipId, { volume, loop });
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_stop_sound': {
          const clipId = String(node.params.clipId ?? '');
          if (clipId) host.stopSound?.(clipId);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_master_volume': {
          const volume = toNumber(evalInput(node, 'volume', node.params.volume ?? 1), 1);
          host.setMasterVolume?.(volume);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_play_animation': {
          const actionId = String(node.params.actionId ?? '');
          const speed = toNumber(evalInput(node, 'speed', node.params.speed ?? 1), 1);
          const loop = Boolean(evalInput(node, 'loop', node.params.loop ?? true));
          if (actionId) host.playAnimation?.(actionId, { speed, loop });
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_stop_animation': {
          host.stopAnimation?.();
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_animation_frame': {
          const actionId = String(node.params.actionId ?? '');
          const frame = toNumber(evalInput(node, 'frame', node.params.frame ?? 0), 0);
          host.setAnimationFrame?.(actionId, frame);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_expression': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const expr = String(node.params.expression ?? 'smile') as keyof ExpressionWeights;
          const weight = Math.max(0, Math.min(1, toNumber(evalInput(node, 'weight', node.params.weight ?? 1), 1)));
          if (tgt) host.setExpression?.(tgt, expr, weight);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_active_camera': {
          const camId = String(evalInput(node, 'camera', node.params.cameraId ?? '') ?? '');
          if (camId) host.setActiveCamera?.(camId);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_camera_fov': {
          const camId = String(evalInput(node, 'camera', node.params.cameraId ?? '') ?? '');
          const fov = toNumber(evalInput(node, 'fov', node.params.fov ?? 60), 60);
          if (camId) host.setCameraFov?.(camId, fov);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_camera_look_at': {
          const camId = String(evalInput(node, 'camera', node.params.cameraId ?? host.getActiveCameraId?.() ?? '') ?? '');
          const objTarget = String(evalInput(node, 'lookAtObj', '') ?? '');
          const pos = objTarget
            ? host.getPosition(objTarget)
            : toVec3(evalInput(node, 'lookAtPos', node.params.lookAtPos ?? [0, 0, 0]));
          if (camId) host.lookAt?.(camId, pos);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_camera_shake': {
          const intensity = toNumber(evalInput(node, 'intensity', node.params.intensity ?? 0.35), 0.35);
          const duration = toNumber(evalInput(node, 'duration', node.params.duration ?? 0.4), 0.4);
          host.cameraShake?.(intensity, duration);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_ui_text': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const rawText = evalInput(node, 'text', node.params.text ?? '');
          const text = Array.isArray(rawText)
            ? `[${rawText.map((v) => (typeof v === 'number' ? v.toFixed(2) : String(v))).join(', ')}]`
            : String(rawText ?? '');
          if (tgt) host.setUiText?.(tgt, text);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_ui_value': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const value = toNumber(evalInput(node, 'value', node.params.value ?? 0), 0);
          if (tgt) host.setUiValue?.(tgt, value);
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_set_ui_visible': {
          const tgt = String(evalInput(node, 'target', resolveTargetId(node, ownerId)) ?? '');
          const vis = Boolean(evalInput(node, 'visible', node.params.visible ?? true));
          if (tgt) {
            if (host.setUiVisible) host.setUiVisible(tgt, vis);
            else host.setVisible(tgt, vis);
          }
          followExec(nodeId, 'exec', depth);
          break;
        }
        case 'fn_print_string': {
          const rawMsg = evalInput(node, 'message', node.params.message ?? '');
          const msg = Array.isArray(rawMsg)
            ? `[${rawMsg.map((v) => (typeof v === 'number' ? v.toFixed(2) : String(v))).join(', ')}]`
            : String(rawMsg ?? '');
          host.onLog?.({
            blueprintId: graph.id,
            blueprintName: graph.name,
            message: msg,
            level: 'info',
          });
          engineEvents.emit('blueprint:log', {
            blueprintId: graph.id,
            source: graph.name,
            message: msg,
            level: 'info',
          });
          followExec(nodeId, 'exec', depth);
          break;
        }
        default:
          break;
      }
    };

    // 1. Resume expired Delay timers
    if (st.delays.length > 0) {
      const remaining: PendingDelay[] = [];
      const toResume: PendingDelay[] = [];
      for (const d of st.delays) {
        d.remainingSec -= dt;
        if (d.remainingSec <= 1e-6) toResume.push(d);
        else remaining.push(d);
      }
      st.delays = remaining;
      for (const d of toResume) {
        followExec(d.resumeNodeId, d.resumePin, 0);
      }
    }

    // 2. Event BeginPlay (once per Play session)
    if (!st.started) {
      st.started = true;
      for (const node of graph.nodes) {
        if (node.type === 'event_begin_play') {
          markActive(node.id);
          followExec(node.id, 'exec', 0);
        }
      }
    }

    // 3. Event Tick & Input Events
    for (const node of graph.nodes) {
      if (node.type === 'event_tick') {
        st.transientOutputs.set(node.id, { deltaTime: dt });
        markActive(node.id);
        followExec(node.id, 'exec', 0);
      } else if (node.type === 'event_key_input') {
        const key = String(node.params.key ?? 'KeyW');
        const down = matchKey(host, key);
        st.transientOutputs.set(node.id, { pressed: down });
        if (down) {
          markActive(node.id);
          followExec(node.id, 'exec', 0);
        }
      } else if (node.type === 'event_key_pressed') {
        const key = String(node.params.key ?? 'Space');
        const down = matchKey(host, key);
        const wasDown = st.prevKeysDown.has(key);
        if (down && !wasDown) {
          markActive(node.id);
          followExec(node.id, 'exec', 0);
        }
        if (down) st.prevKeysDown.add(key);
        else st.prevKeysDown.delete(key);
      } else if (node.type === 'event_key_released') {
        const key = String(node.params.key ?? 'Space');
        const down = matchKey(host, key);
        const wasDown = st.prevKeysForRelease.has(key);
        if (!down && wasDown) {
          markActive(node.id);
          followExec(node.id, 'exec', 0);
        }
        if (down) st.prevKeysForRelease.add(key);
        else st.prevKeysForRelease.delete(key);
      }
    }

    // 4. Physics Collision Events
    if (collisions.length > 0) {
      for (const node of graph.nodes) {
        if (node.type !== 'event_collision') continue;
        const listenId = resolveTargetId(node, ownerId);
        for (const col of collisions) {
          if (!listenId || col.aId === listenId || col.bId === listenId) {
            const isB = col.bId === listenId;
            const other = isB ? col.aId : col.bId;
            const normal: Vec3 = isB
              ? [-col.normal[0], -col.normal[1], -col.normal[2]]
              : [...col.normal];
            st.transientOutputs.set(node.id, {
              otherObject: other,
              impulse: col.impulse,
              hitNormal: normal,
              hitPoint: [...col.point],
            });
            markActive(node.id);
            followExec(node.id, 'exec', 0);
          }
        }
      }
    }

    // 5. Overlap / Trigger Enter & Exit Events
    if (triggers.length > 0) {
      for (const node of graph.nodes) {
        if (node.type !== 'event_trigger' && node.type !== 'event_trigger_exit') continue;
        const wantExit = node.type === 'event_trigger_exit';
        const listenId = resolveTargetId(node, ownerId);
        for (const tr of triggers) {
          if (wantExit ? tr.type !== 'exit' : tr.type !== 'enter') continue;
          if (!listenId || tr.aId === listenId || tr.bId === listenId) {
            const other = tr.aId === listenId ? tr.bId : tr.aId;
            st.transientOutputs.set(node.id, { otherObject: other });
            markActive(node.id);
            followExec(node.id, 'exec', 0);
          }
        }
      }
    }

    // 6. AI State Changed Events
    if (aiChanges.length > 0) {
      for (const node of graph.nodes) {
        if (node.type !== 'event_ai_state') continue;
        const listenId = resolveTargetId(node, ownerId);
        for (const ev of aiChanges) {
          if (!listenId || ev.objectId === listenId) {
            st.transientOutputs.set(node.id, { agent: ev.objectId, newState: ev.to });
            markActive(node.id);
            followExec(node.id, 'exec', 0);
          }
        }
      }
    }

    // 7. Custom Events & UI Button Events
    if (customEvents.length > 0) {
      for (const node of graph.nodes) {
        if (node.type === 'event_custom') {
          const targetEv = String(node.params.eventName ?? '').trim();
          for (const ce of customEvents) {
            if (targetEv && ce.name === targetEv) {
              markActive(node.id);
              followExec(node.id, 'exec', 0);
            }
          }
        } else if (node.type === 'event_ui_button') {
          const listenId = resolveTargetId(node, ownerId);
          for (const ce of customEvents) {
            if (ce.name === '__ui_button_pressed__') {
              const payload = (ce.payload ?? {}) as { id?: string; name?: string };
              if (!listenId || payload.id === listenId || payload.name === listenId) {
                st.transientOutputs.set(node.id, { buttonObject: payload.id ?? '' });
                markActive(node.id);
                followExec(node.id, 'exec', 0);
              }
            }
          }
        }
      }
    }
  }
}
