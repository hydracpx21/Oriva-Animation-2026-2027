import type { AIState, SystemNode, SystemNodeGraph } from '../../types';
import { engineEvents } from '../core/EventBus';

export interface VisualScriptTargetApi {
  move: (id: string, dx: number, dy: number, dz: number) => void;
  rotate: (id: string, rx: number, ry: number, rz: number) => void;
  applyImpulse: (id: string, vx: number, vy: number, vz: number) => void;
  setVisible: (id: string, visible: boolean) => void;
  setAIState?: (id: string, state: AIState) => void;
  isKeyDown: (key: string) => boolean;
}

export class VisualScriptRunner {
  private started = false;
  private elapsed = 0;
  private timers = new Map<string, number>();
  private collisionQueue: Array<{ aId: string; bId: string; impulse: number }> = [];
  private unsubCollision: (() => void) | null = null;

  constructor() {
    this.unsubCollision = engineEvents.on('collision', (evt) => {
      this.collisionQueue.push({ aId: evt.aId, bId: evt.bId, impulse: evt.impulse });
    });
  }

  reset() {
    this.started = false;
    this.elapsed = 0;
    this.timers.clear();
    this.collisionQueue = [];
  }

  dispose() {
    this.unsubCollision?.();
    this.unsubCollision = null;
    this.reset();
  }

  private evalScalar(
    graph: SystemNodeGraph,
    nodeId: string,
    port: string,
    dt: number,
    api: VisualScriptTargetApi,
    lastImpulse: number,
    depth = 0,
  ): number {
    if (depth > 16) return 0;
    const node = graph.nodes.find((n) => n.id === nodeId);
    if (!node) return 0;

    const readIn = (inPort: string, fallback: number): number => {
      const link = graph.links.find((l) => l.to === nodeId && l.toPort === inPort);
      if (!link) return fallback;
      return this.evalScalar(graph, link.from, link.fromPort, dt, api, lastImpulse, depth + 1);
    };

    switch (node.type) {
      case 'const':
        return Number(node.params.value ?? 0);
      case 'time':
        return port === 'sec' ? this.elapsed : this.elapsed * 60;
      case 'onUpdate':
        return port === 'dt' ? dt : 1;
      case 'onKeyDown':
        return api.isKeyDown(String(node.params.key ?? 'Space')) ? 1 : 0;
      case 'onCollision':
        return lastImpulse;
      case 'math': {
        const a = readIn('a', Number(node.params.a ?? 0));
        const b = readIn('b', Number(node.params.b ?? 1));
        const op = String(node.params.op ?? 'add');
        if (op === 'sub') return a - b;
        if (op === 'mul') return a * b;
        if (op === 'div') return Math.abs(b) > 1e-6 ? a / b : 0;
        if (op === 'abs') return Math.abs(a);
        return a + b;
      }
      case 'clamp': {
        const x = readIn('x', 0);
        return Math.max(Number(node.params.min ?? 0), Math.min(Number(node.params.max ?? 1), x));
      }
      case 'compare': {
        const a = readIn('a', 0);
        const b = readIn('b', Number(node.params.b ?? 0));
        const op = String(node.params.op ?? 'gt');
        if (op === 'lt') return a < b ? 1 : 0;
        if (op === 'eq') return Math.abs(a - b) < 1e-4 ? 1 : 0;
        if (op === 'gte') return a >= b ? 1 : 0;
        if (op === 'lte') return a <= b ? 1 : 0;
        return a > b ? 1 : 0;
      }
      case 'wave': {
        const t = readIn('t', this.elapsed);
        const freq = Number(node.params.frequency ?? 1);
        const amp = Number(node.params.amplitude ?? 1);
        return Number(node.params.offset ?? 0) + Math.sin(t * Math.PI * 2 * freq) * amp;
      }
      default:
        return 0;
    }
  }

  private execFromNode(
    graph: SystemNodeGraph,
    node: SystemNode,
    dt: number,
    api: VisualScriptTargetApi,
    lastImpulse: number,
    visited = new Set<string>(),
  ) {
    if (visited.has(node.id)) return;
    visited.add(node.id);

    const resolveTarget = () => String(node.params.targetId || graph.targetObjectId || '');
    const followPort = (outPort: string) => {
      const nextLinks = graph.links.filter((l) => l.from === node.id && l.fromPort === outPort);
      for (const l of nextLinks) {
        const targetNode = graph.nodes.find((n) => n.id === l.to);
        if (targetNode) this.execFromNode(graph, targetNode, dt, api, lastImpulse, visited);
      }
    };

    switch (node.type) {
      case 'onStart':
      case 'onUpdate':
      case 'onKeyDown':
      case 'onCollision':
        followPort('exec');
        break;
      case 'branch': {
        const link = graph.links.find((l) => l.to === node.id && l.toPort === 'cond');
        const cond = link ? this.evalScalar(graph, link.from, link.fromPort, dt, api, lastImpulse) : 0;
        followPort(cond > 0.5 ? 'true' : 'false');
        break;
      }
      case 'timer': {
        const interval = Math.max(0.05, Number(node.params.interval ?? 1));
        const acc = (this.timers.get(node.id) ?? 0) + dt;
        if (acc >= interval) {
          this.timers.set(node.id, node.params.repeat === false ? -999999 : acc - interval);
          followPort('tick');
        } else {
          this.timers.set(node.id, acc);
        }
        break;
      }
      case 'moveAction': {
        const id = resolveTarget();
        if (id) {
          const speedLink = graph.links.find((l) => l.to === node.id && l.toPort === 'speed');
          const speed = speedLink
            ? this.evalScalar(graph, speedLink.from, speedLink.fromPort, dt, api, lastImpulse)
            : Number(node.params.speed ?? 1);
          const mul = speed * dt;
          api.move(
            id,
            Number(node.params.dx ?? 0) * mul,
            Number(node.params.dy ?? 0) * mul,
            Number(node.params.dz ?? 0) * mul,
          );
        }
        followPort('done');
        break;
      }
      case 'rotateAction': {
        const id = resolveTarget();
        if (id) {
          const speedLink = graph.links.find((l) => l.to === node.id && l.toPort === 'speed');
          const speed = speedLink
            ? this.evalScalar(graph, speedLink.from, speedLink.fromPort, dt, api, lastImpulse)
            : Number(node.params.speed ?? 1);
          const mul = speed * dt;
          api.rotate(
            id,
            Number(node.params.rx ?? 0) * mul,
            Number(node.params.ry ?? 0) * mul,
            Number(node.params.rz ?? 0) * mul,
          );
        }
        followPort('done');
        break;
      }
      case 'impulseAction': {
        const id = resolveTarget();
        if (id) {
          api.applyImpulse(
            id,
            Number(node.params.vx ?? 0),
            Number(node.params.vy ?? 5.5),
            Number(node.params.vz ?? 0),
          );
        }
        followPort('done');
        break;
      }
      case 'visibleAction': {
        const id = resolveTarget();
        if (id) api.setVisible(id, Boolean(node.params.visible ?? true));
        followPort('done');
        break;
      }
      case 'aiStateAction': {
        const id = resolveTarget();
        if (id && api.setAIState) {
          api.setAIState(id, String(node.params.state ?? 'chase') as AIState);
        }
        followPort('done');
        break;
      }
      default:
        break;
    }
  }

  step(graph: SystemNodeGraph | undefined, dt: number, api: VisualScriptTargetApi) {
    if (!graph || !graph.enabled || graph.nodes.length === 0) return;
    this.elapsed += dt;

    if (!this.started) {
      this.started = true;
      for (const n of graph.nodes) {
        if (n.type === 'onStart') {
          this.execFromNode(graph, n, dt, api, 0);
        }
      }
    }

    for (const n of graph.nodes) {
      if (n.type === 'onUpdate') {
        this.execFromNode(graph, n, dt, api, 0);
      } else if (n.type === 'onKeyDown') {
        if (api.isKeyDown(String(n.params.key ?? 'Space'))) {
          this.execFromNode(graph, n, dt, api, 0);
        }
      }
    }

    if (this.collisionQueue.length > 0) {
      const evts = this.collisionQueue.splice(0, this.collisionQueue.length);
      for (const n of graph.nodes) {
        if (n.type !== 'onCollision') continue;
        const filterId = String(n.params.targetId || graph.targetObjectId || '');
        for (const ev of evts) {
          if (!filterId || ev.aId === filterId || ev.bId === filterId) {
            this.execFromNode(graph, n, dt, api, ev.impulse);
          }
        }
      }
    }
  }
}
