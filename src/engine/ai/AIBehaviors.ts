/**
 * PRISM ENGINE — Modular AI Behavior Tree, Perception, Steering & Squad Module.
 * Designed for continuous extensibility via custom node and steering registries.
 */

import type { Vec3 } from '../../types';

export type BTStatus = 'success' | 'failure' | 'running';

export interface AIBlackboard {
  [key: string]: unknown;
}

export interface BTContext {
  agentId: string;
  dt: number;
  position: Vec3;
  rotationY: number;
  blackboard: AIBlackboard;
  perceivedTargetId: string | null;
  perceivedTargetDist: number;
  perceivedLastPos: Vec3 | null;
  alertLevel: number;
  hearingStimulus: { pos: Vec3; loudness: number; tag: string; ageSec: number } | null;
}

export type BTNodeHandler = (node: BTNodeDef, ctx: BTContext) => BTStatus;

export interface BTNodeDef {
  id: string;
  type: 'selector' | 'sequence' | 'inverter' | 'cooldown' | 'condition' | 'action' | (string & {});
  label?: string;
  conditionKey?: string;
  actionName?: string;
  cooldownSec?: number;
  params?: Record<string, unknown>;
  children?: BTNodeDef[];
}

export interface PerceptionConfig {
  visionRange: number;
  visionFovDeg: number;
  hearingRange: number;
  memoryDurationSec: number;
  alertRiseRate: number;
  alertDecayRate: number;
}

export interface NoiseEvent {
  position: Vec3;
  radius: number;
  loudness: number;
  tag: string;
  sourceId?: string;
  timestamp: number;
}

export const DEFAULT_PERCEPTION: PerceptionConfig = {
  visionRange: 18,
  visionFovDeg: 110,
  hearingRange: 14,
  memoryDurationSec: 6,
  alertRiseRate: 1.6,
  alertDecayRate: 0.35,
};

/** Extensible registry of custom Behavior Tree node types & named actions/conditions. */
export class BehaviorTreeRegistry {
  private nodeHandlers = new Map<string, BTNodeHandler>();
  private conditions = new Map<string, (ctx: BTContext, params?: Record<string, unknown>) => boolean>();
  private actions = new Map<string, (ctx: BTContext, params?: Record<string, unknown>) => BTStatus>();
  private cooldowns = new Map<string, number>();

  constructor() {
    this.registerBuiltins();
  }

  private registerBuiltins(): void {
    this.registerCondition('hasTarget', (ctx) => Boolean(ctx.perceivedTargetId));
    this.registerCondition('targetInRange', (ctx, p) => ctx.perceivedTargetDist <= Number(p?.range ?? 2.2));
    this.registerCondition('isAlert', (ctx, p) => ctx.alertLevel >= Number(p?.threshold ?? 0.5));
    this.registerCondition('heardNoise', (ctx) => ctx.hearingStimulus !== null);
    this.registerCondition('hasMemoryPos', (ctx) => ctx.perceivedLastPos !== null);

    this.registerAction('setState', (ctx, p) => {
      ctx.blackboard.requestedState = String(p?.state ?? 'idle');
      return 'success';
    });
    this.registerAction('investigateNoise', (ctx) => {
      if (!ctx.hearingStimulus) return 'failure';
      ctx.blackboard.goalPos = ctx.hearingStimulus.pos;
      ctx.blackboard.requestedState = 'patrol';
      return 'running';
    });
    this.registerAction('investigateLastSeen', (ctx) => {
      if (!ctx.perceivedLastPos) return 'failure';
      ctx.blackboard.goalPos = ctx.perceivedLastPos;
      ctx.blackboard.requestedState = 'chase';
      return 'running';
    });
  }

  registerNodeType(type: string, handler: BTNodeHandler): void {
    this.nodeHandlers.set(type, handler);
  }

  registerCondition(name: string, fn: (ctx: BTContext, params?: Record<string, unknown>) => boolean): void {
    this.conditions.set(name, fn);
  }

  registerAction(name: string, fn: (ctx: BTContext, params?: Record<string, unknown>) => BTStatus): void {
    this.actions.set(name, fn);
  }

  list(): string[] {
    return [
      ...Array.from(this.conditions.keys()).map((k) => `cond:${k}`),
      ...Array.from(this.actions.keys()).map((k) => `act:${k}`),
    ];
  }

  evaluate(node: BTNodeDef, ctx: BTContext): BTStatus {
    const custom = this.nodeHandlers.get(node.type);
    if (custom) return custom(node, ctx);

    switch (node.type) {
      case 'selector': {
        for (const child of node.children ?? []) {
          const r = this.evaluate(child, ctx);
          if (r !== 'failure') return r;
        }
        return 'failure';
      }
      case 'sequence': {
        for (const child of node.children ?? []) {
          const r = this.evaluate(child, ctx);
          if (r !== 'success') return r;
        }
        return 'success';
      }
      case 'inverter': {
        const first = node.children?.[0];
        if (!first) return 'failure';
        const r = this.evaluate(first, ctx);
        if (r === 'running') return 'running';
        return r === 'success' ? 'failure' : 'success';
      }
      case 'cooldown': {
        const key = `${ctx.agentId}:${node.id}`;
        const remain = Math.max(0, (this.cooldowns.get(key) ?? 0) - ctx.dt);
        this.cooldowns.set(key, remain);
        if (remain > 0) return 'failure';
        const first = node.children?.[0];
        if (!first) return 'failure';
        const r = this.evaluate(first, ctx);
        if (r === 'success') this.cooldowns.set(key, node.cooldownSec ?? 1.5);
        return r;
      }
      case 'condition': {
        const fn = node.conditionKey ? this.conditions.get(node.conditionKey) : undefined;
        return fn && fn(ctx, node.params) ? 'success' : 'failure';
      }
      case 'action': {
        const fn = node.actionName ? this.actions.get(node.actionName) : undefined;
        return fn ? fn(ctx, node.params) : 'failure';
      }
      default:
        return 'failure';
    }
  }

  resetCooldowns(agentId?: string): void {
    if (!agentId) {
      this.cooldowns.clear();
      return;
    }
    const prefix = `${agentId}:`;
    for (const k of [...this.cooldowns.keys()]) {
      if (k.startsWith(prefix)) this.cooldowns.delete(k);
    }
  }
}

export const btRegistry = new BehaviorTreeRegistry();

/** Checks whether targetPos lies inside agent's vision cone (2D XZ plane). */
export function isTargetInVisionCone(
  origin: Vec3,
  yawRad: number,
  target: Vec3,
  cfg: PerceptionConfig,
): { visible: boolean; distance: number; angleDeg: number } {
  const dx = target[0] - origin[0];
  const dz = target[2] - origin[2];
  const distance = Math.hypot(dx, target[1] - origin[1], dz);
  if (distance > cfg.visionRange) {
    return { visible: false, distance, angleDeg: 180 };
  }
  if (distance < 0.001) return { visible: true, distance: 0, angleDeg: 0 };
  const fx = Math.sin(yawRad);
  const fz = Math.cos(yawRad);
  const flatLen = Math.hypot(dx, dz) || 1;
  const dot = Math.max(-1, Math.min(1, (dx / flatLen) * fx + (dz / flatLen) * fz));
  const angleDeg = (Math.acos(dot) * 180) / Math.PI;
  return { visible: angleDeg <= cfg.visionFovDeg * 0.5, distance, angleDeg };
}

/** Steering flocking force (separation + alignment + cohesion) for natural NPC crowds & squads. */
export function computeFlockingSteering(
  agentPos: Vec3,
  agentVel: Vec3,
  neighbors: Array<{ pos: Vec3; vel: Vec3 }>,
  separationRadius = 2.4,
  neighborRadius = 6.5,
): Vec3 {
  let sepX = 0, sepZ = 0, sepCount = 0;
  let aliX = 0, aliZ = 0, aliCount = 0;
  let cohX = 0, cohZ = 0, cohCount = 0;

  for (const n of neighbors) {
    const dx = agentPos[0] - n.pos[0];
    const dz = agentPos[2] - n.pos[2];
    const d = Math.hypot(dx, dz);
    if (d < 0.001 || d > neighborRadius) continue;

    if (d < separationRadius) {
      const inv = 1 / Math.max(0.15, d);
      sepX += (dx * inv) * ((separationRadius - d) / separationRadius);
      sepZ += (dz * inv) * ((separationRadius - d) / separationRadius);
      sepCount++;
    }
    aliX += n.vel[0];
    aliZ += n.vel[2];
    aliCount++;
    cohX += n.pos[0];
    cohZ += n.pos[2];
    cohCount++;
  }

  let outX = 0, outZ = 0;
  if (sepCount > 0) {
    outX += (sepX / sepCount) * 1.8;
    outZ += (sepZ / sepCount) * 1.8;
  }
  if (aliCount > 0) {
    outX += (aliX / aliCount - agentVel[0]) * 0.45;
    outZ += (aliZ / aliCount - agentVel[2]) * 0.45;
  }
  if (cohCount > 0) {
    outX += (cohX / cohCount - agentPos[0]) * 0.25;
    outZ += (cohZ / cohCount - agentPos[2]) * 0.25;
  }
  return [outX, 0, outZ];
}

/** Squad token coordinator so only a configurable number of NPCs attack simultaneously. */
export class SquadCoordinator {
  private attackTokens = new Map<string, Set<string>>();

  requestAttackToken(squadId: string, agentId: string, maxSimultaneous = 2): boolean {
    let set = this.attackTokens.get(squadId);
    if (!set) {
      set = new Set();
      this.attackTokens.set(squadId, set);
    }
    if (set.has(agentId)) return true;
    if (set.size >= Math.max(1, maxSimultaneous)) return false;
    set.add(agentId);
    return true;
  }

  releaseAttackToken(squadId: string, agentId: string): void {
    this.attackTokens.get(squadId)?.delete(agentId);
  }

  clear(): void {
    this.attackTokens.clear();
  }
}

export const defaultCombatBehaviorTree: BTNodeDef = {
  id: 'root',
  type: 'selector',
  label: 'NPC Root Selector',
  children: [
    {
      id: 'attack-seq',
      type: 'sequence',
      label: 'Attack Target',
      children: [
        { id: 'c-has-target', type: 'condition', conditionKey: 'hasTarget' },
        { id: 'c-in-range', type: 'condition', conditionKey: 'targetInRange', params: { range: 2.2 } },
        { id: 'a-attack', type: 'action', actionName: 'setState', params: { state: 'attack' } },
      ],
    },
    {
      id: 'chase-seq',
      type: 'sequence',
      label: 'Chase Target',
      children: [
        { id: 'c-has-target2', type: 'condition', conditionKey: 'hasTarget' },
        { id: 'a-chase', type: 'action', actionName: 'setState', params: { state: 'chase' } },
      ],
    },
    {
      id: 'investigate-noise',
      type: 'sequence',
      label: 'Investigate Noise',
      children: [
        { id: 'c-heard', type: 'condition', conditionKey: 'heardNoise' },
        { id: 'a-noise', type: 'action', actionName: 'investigateNoise' },
      ],
    },
    {
      id: 'investigate-mem',
      type: 'sequence',
      label: 'Investigate Last Seen',
      children: [
        { id: 'c-mem', type: 'condition', conditionKey: 'hasMemoryPos' },
        { id: 'a-mem', type: 'action', actionName: 'investigateLastSeen' },
      ],
    },
    {
      id: 'patrol-fallback',
      type: 'action',
      actionName: 'setState',
      params: { state: 'patrol' },
    },
  ],
};
