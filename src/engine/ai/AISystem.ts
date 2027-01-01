import type { AIAgentData, AIState, Project, SceneObject, TerrainData, Transform, Vec3 } from '../../types';
import { sampleTerrainHeight, sampleTerrainNormal } from '../terrain/TerrainSystem';
import { engineEvents } from '../core/EventBus';
import { engineSystems, QUALITY_PROFILES, type EngineSystemModule, type QualityTier } from '../systems/SystemRegistry';
import {
  btRegistry,
  computeFlockingSteering,
  DEFAULT_PERCEPTION,
  defaultCombatBehaviorTree,
  isTargetInVisionCone,
  SquadCoordinator,
  type AIBlackboard,
  type BTNodeDef,
  type NoiseEvent,
  type PerceptionConfig,
} from './AIBehaviors';

export interface NavCell {
  gx: number;
  gz: number;
  walkable: boolean;
  height: number;
}

export class NavGrid {
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
  readonly originX: number;
  readonly originZ: number;
  private blocked: Uint8Array;
  private heights: Float32Array;

  constructor(opts: {
    originX?: number;
    originZ?: number;
    width?: number;
    depth?: number;
    cellSize?: number;
  } = {}) {
    this.cellSize = Math.max(0.5, opts.cellSize ?? 1.0);
    const width = Math.max(4, opts.width ?? 48);
    const depth = Math.max(4, opts.depth ?? 48);
    this.originX = opts.originX ?? -width * 0.5;
    this.originZ = opts.originZ ?? -depth * 0.5;
    this.cols = Math.max(4, Math.ceil(width / this.cellSize));
    this.rows = Math.max(4, Math.ceil(depth / this.cellSize));
    this.blocked = new Uint8Array(this.cols * this.rows);
    this.heights = new Float32Array(this.cols * this.rows);
  }

  worldToGrid(wx: number, wz: number): [number, number] {
    const gx = Math.max(0, Math.min(this.cols - 1, Math.floor((wx - this.originX) / this.cellSize)));
    const gz = Math.max(0, Math.min(this.rows - 1, Math.floor((wz - this.originZ) / this.cellSize)));
    return [gx, gz];
  }

  gridToWorld(gx: number, gz: number): [number, number] {
    return [
      this.originX + (gx + 0.5) * this.cellSize,
      this.originZ + (gz + 0.5) * this.cellSize,
    ];
  }

  isWalkable(gx: number, gz: number): boolean {
    if (gx < 0 || gz < 0 || gx >= this.cols || gz >= this.rows) return false;
    return this.blocked[gz * this.cols + gx] === 0;
  }

  getHeight(gx: number, gz: number): number {
    if (gx < 0 || gz < 0 || gx >= this.cols || gz >= this.rows) return 0;
    return this.heights[gz * this.cols + gx];
  }

  bake(
    objects: SceneObject[],
    maxSlopeDeg = 48,
    agentRadius = 0.45,
  ) {
    this.blocked.fill(0);
    this.heights.fill(0);

    const terrains: Array<{ data: TerrainData; transform: Transform }> = [];
    const obstacles: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }> = [];

    for (const o of objects) {
      if (!o.visible) continue;
      if (o.kind === 'terrain' && o.terrain) {
        terrains.push({ data: o.terrain, transform: o.transform });
        continue;
      }
      const isStaticBody = Boolean(o.physics?.isStatic || o.physics?.bodyType === 'static');
      if (!isStaticBody) continue;
      if (o.mesh?.primitive === 'plane' || o.mesh?.primitive === 'grid') continue;
      const cols = o.physics?.colliders?.length
        ? o.physics.colliders
        : (o.physics?.collider ? [o.physics.collider] : []);
      if (cols.length > 0 && cols.every((c) => c.enabled === false || c.isTrigger)) continue;

      const sx = Math.abs(o.transform.scale[0] || 1);
      const sz = Math.abs(o.transform.scale[2] || 1);
      let halfX = Math.max(0.35, sx * 0.65);
      let halfZ = Math.max(0.35, sz * 0.65);
      let ox = o.transform.position[0];
      let oz = o.transform.position[2];
      const primary = cols.find((c) => c.enabled !== false && !c.isTrigger);
      if (primary) {
        if (primary.shape === 'plane') continue;
        if (primary.center) {
          ox += primary.center[0] * sx;
          oz += primary.center[2] * sz;
        }
        if (primary.size) {
          halfX = Math.max(0.2, Math.abs(primary.size[0]) * 0.5 * sx);
          halfZ = Math.max(0.2, Math.abs(primary.size[2]) * 0.5 * sz);
        } else if (primary.radius !== undefined) {
          const r = Math.max(0.2, primary.radius * Math.max(sx, sz));
          halfX = r;
          halfZ = r;
        } else if (primary.shape === 'polygon' && primary.points?.length) {
          let minPX = Infinity, maxPX = -Infinity;
          for (const [px] of primary.points) {
            if (px < minPX) minPX = px;
            if (px > maxPX) maxPX = px;
          }
          halfX = Math.max(0.2, (maxPX - minPX) * 0.5 * sx);
          halfZ = Math.max(0.2, ((primary.extrudeDepth ?? 1) * 0.5) * sz);
        }
      }
      obstacles.push({
        minX: ox - halfX - agentRadius,
        maxX: ox + halfX + agentRadius,
        minZ: oz - halfZ - agentRadius,
        maxZ: oz + halfZ + agentRadius,
      });
    }

    const minNormalY = Math.cos((maxSlopeDeg * Math.PI) / 180);
    for (let gz = 0; gz < this.rows; gz++) {
      for (let gx = 0; gx < this.cols; gx++) {
        const [wx, wz] = this.gridToWorld(gx, gz);
        const idx = gz * this.cols + gx;

        if (terrains.length > 0) {
          let bestH: number | null = null;
          let slopeBlocked = false;
          for (const t of terrains) {
            const h = sampleTerrainHeight(t.data, t.transform, wx, wz);
            if (h !== null && (bestH === null || h > bestH)) {
              bestH = h;
              const n = sampleTerrainNormal(t.data, t.transform, wx, wz);
              if (n[1] < minNormalY) slopeBlocked = true;
            }
          }
          if (bestH !== null) this.heights[idx] = bestH;
          if (slopeBlocked) {
            this.blocked[idx] = 1;
            continue;
          }
        }

        for (const ob of obstacles) {
          if (wx >= ob.minX && wx <= ob.maxX && wz >= ob.minZ && wz <= ob.maxZ) {
            this.blocked[idx] = 1;
            break;
          }
        }
      }
    }
  }
}

export function findPath(
  grid: NavGrid,
  startX: number,
  startZ: number,
  goalX: number,
  goalZ: number,
): Vec3[] {
  const [sx, sz] = grid.worldToGrid(startX, startZ);
  let [tx, tz] = grid.worldToGrid(goalX, goalZ);

  // If goal cell is blocked, pick closest walkable neighbor within radius 3
  if (!grid.isWalkable(tx, tz)) {
    let bestDist = Infinity;
    let found: [number, number] | null = null;
    for (let r = 1; r <= 3; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          const cx = tx + dx;
          const cz = tz + dz;
          if (!grid.isWalkable(cx, cz)) continue;
          const d = Math.hypot(dx, dz);
          if (d < bestDist) {
            bestDist = d;
            found = [cx, cz];
          }
        }
      }
      if (found) break;
    }
    const fallbackHit = found as [number, number] | null;
    if (!fallbackHit) return [[goalX, grid.getHeight(tx, tz), goalZ]];
    tx = fallbackHit[0];
    tz = fallbackHit[1];
  }

  if (sx === tx && sz === tz) {
    return [[goalX, grid.getHeight(tx, tz), goalZ]];
  }

  const total = grid.cols * grid.rows;
  const gScore = new Float32Array(total).fill(Infinity);
  const fScore = new Float32Array(total).fill(Infinity);
  const cameFrom = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const inOpen = new Uint8Array(total);
  const open: number[] = [];

  const idxOf = (x: number, z: number) => z * grid.cols + x;
  const heuristic = (ax: number, az: number, bx: number, bz: number) => {
    const dx = Math.abs(ax - bx);
    const dz = Math.abs(az - bz);
    return (dx + dz) + (Math.SQRT2 - 2) * Math.min(dx, dz);
  };

  const startIdx = idxOf(sx, sz);
  const goalIdx = idxOf(tx, tz);
  gScore[startIdx] = 0;
  fScore[startIdx] = heuristic(sx, sz, tx, tz);
  open.push(startIdx);
  inOpen[startIdx] = 1;

  const dirs: Array<[number, number, number]> = [
    [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
    [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
  ];

  let iterations = 0;
  const maxIter = Math.min(8000, total);
  while (open.length > 0 && iterations++ < maxIter) {
    let bestPos = 0;
    for (let i = 1; i < open.length; i++) {
      if (fScore[open[i]] < fScore[open[bestPos]]) bestPos = i;
    }
    const cur = open[bestPos];
    open.splice(bestPos, 1);
    inOpen[cur] = 0;

    if (cur === goalIdx) {
      const path: Vec3[] = [];
      let p = cur;
      while (p !== -1 && p !== startIdx) {
        const px = p % grid.cols;
        const pz = Math.floor(p / grid.cols);
        const [wx, wz] = grid.gridToWorld(px, pz);
        path.push([wx, grid.getHeight(px, pz), wz]);
        p = cameFrom[p];
      }
      path.reverse();
      if (path.length > 0) {
        path[path.length - 1] = [goalX, grid.getHeight(tx, tz), goalZ];
      }
      return path;
    }

    closed[cur] = 1;
    const cx = cur % grid.cols;
    const cz = Math.floor(cur / grid.cols);

    for (const [dx, dz, cost] of dirs) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (!grid.isWalkable(nx, nz)) continue;
      if (dx !== 0 && dz !== 0) {
        if (!grid.isWalkable(cx + dx, cz) || !grid.isWalkable(cx, cz + dz)) continue;
      }
      const nIdx = idxOf(nx, nz);
      if (closed[nIdx]) continue;
      const tentG = gScore[cur] + cost;
      if (tentG < gScore[nIdx]) {
        cameFrom[nIdx] = cur;
        gScore[nIdx] = tentG;
        fScore[nIdx] = tentG + heuristic(nx, nz, tx, tz);
        if (!inOpen[nIdx]) {
          open.push(nIdx);
          inOpen[nIdx] = 1;
        }
      }
    }
  }

  return [[goalX, grid.getHeight(tx, tz), goalZ]];
}

export interface AgentAdapter {
  id: string;
  getPosition: () => Vec3;
  setPosition: (x: number, y: number, z: number) => void;
  moveWithCollision?: (dx: number, dy: number, dz: number) => void;
  getRotationY: () => number;
  setRotationY: (ry: number) => void;
}

interface AgentMemory {
  state: AIState;
  waypointIndex: number;
  path: Vec3[];
  pathIndex: number;
  repathTimer: number;
  attackCooldown: number;
  alertLevel: number;
  lastSeenPos: Vec3 | null;
  lastSeenAgeSec: number;
  lastNoise: { pos: Vec3; loudness: number; tag: string; ageSec: number } | null;
  blackboard: AIBlackboard;
  lastVelocity: Vec3;
}

export class AISystem {
  meta = {
    id: 'ai' as const,
    label: 'IA de NPCs',
    category: 'gameplay' as const,
    version: '2.0.0',
    description: 'NavGrid A*, Árvores de Comportamento (BT) extensíveis, percepção (visão/audição/memória), flocking e coordenação de esquadrão.',
    extensible: true,
  };
  enabled = true;
  navGrid: NavGrid;
  readonly squads = new SquadCoordinator();
  private memory = new Map<string, AgentMemory>();
  private runtimeStates = new Map<string, AIState>();
  private runtimeTargets = new Map<string, string | null>();
  private runtimeSpeeds = new Map<string, number>();
  private customTrees = new Map<string, BTNodeDef>();
  private perceptionOverrides = new Map<string, Partial<PerceptionConfig>>();
  private noiseEvents: NoiseEvent[] = [];
  private useBehaviorTrees = true;
  private maxAgentsPerFrame = 64;
  private btTicksLastFrame = 0;
  private pathsComputed = 0;
  private activeAgentCount = 0;

  constructor(navGrid?: NavGrid) {
    this.navGrid = navGrid ?? new NavGrid();
    const self = this;
    const mod: EngineSystemModule = {
      meta: this.meta,
      get enabled() { return self.enabled; },
      set enabled(v: boolean) { self.enabled = v; },
      getMetrics: () => self.getMetrics(),
      applyQualityTier: (tier) => self.applyQualityTier(tier),
      reset: () => self.reset(),
    };
    engineSystems.register(mod);
  }

  applyQualityTier(tier: Exclude<QualityTier, 'auto'>): void {
    this.maxAgentsPerFrame = QUALITY_PROFILES[tier].aiMaxUpdatesPerFrame;
  }

  setBehaviorTreeEnabled(on: boolean): void {
    this.useBehaviorTrees = on;
  }

  setAgentBehaviorTree(agentId: string, tree: BTNodeDef): void {
    this.customTrees.set(agentId, tree);
  }

  setAgentPerception(agentId: string, cfg: Partial<PerceptionConfig>): void {
    this.perceptionOverrides.set(agentId, cfg);
  }

  emitNoise(pos: Vec3, radius = 12, loudness = 1, tag = 'sound', sourceId?: string): void {
    this.noiseEvents.push({ position: pos, radius: Math.max(0.5, radius), loudness, tag, sourceId, timestamp: Date.now() });
    if (this.noiseEvents.length > 64) this.noiseEvents.shift();
  }

  getAgentDebugInfo(agentId: string) {
    const m = this.memory.get(agentId);
    if (!m) return null;
    return {
      state: m.state,
      alertLevel: Math.round(m.alertLevel * 100) / 100,
      hasLastSeen: Boolean(m.lastSeenPos),
      pathLength: m.path.length,
      hasNoise: Boolean(m.lastNoise),
    };
  }

  getMetrics() {
    return {
      activeAgents: this.activeAgentCount,
      btTicks: this.btTicksLastFrame,
      pathsComputed: this.pathsComputed,
      noiseQueue: this.noiseEvents.length,
      navCols: this.navGrid.cols,
      navRows: this.navGrid.rows,
      btEnabled: this.useBehaviorTrees,
    };
  }

  reset(project?: Project | null) {
    this.memory.clear();
    this.runtimeStates.clear();
    this.runtimeTargets.clear();
    this.runtimeSpeeds.clear();
    this.noiseEvents = [];
    this.squads.clear();
    this.btTicksLastFrame = 0;
    this.pathsComputed = 0;
    this.activeAgentCount = 0;
    btRegistry.resetCooldowns();
    if (project) {
      this.bakeFromProject(project);
    }
  }

  bakeFromProject(project: Project) {
    let minX = -24, maxX = 24, minZ = -24, maxZ = 24;
    for (const o of project.objects) {
      if (o.kind === 'terrain' && o.terrain) {
        const hw = (o.terrain.width * Math.abs(o.transform.scale[0] || 1)) * 0.5;
        const hd = (o.terrain.depth * Math.abs(o.transform.scale[2] || 1)) * 0.5;
        minX = Math.min(minX, o.transform.position[0] - hw);
        maxX = Math.max(maxX, o.transform.position[0] + hw);
        minZ = Math.min(minZ, o.transform.position[2] - hd);
        maxZ = Math.max(maxZ, o.transform.position[2] + hd);
      } else {
        minX = Math.min(minX, o.transform.position[0] - 8);
        maxX = Math.max(maxX, o.transform.position[0] + 8);
        minZ = Math.min(minZ, o.transform.position[2] - 8);
        maxZ = Math.max(maxZ, o.transform.position[2] + 8);
      }
    }
    const width = Math.min(160, Math.max(24, maxX - minX));
    const depth = Math.min(160, Math.max(24, maxZ - minZ));
    this.navGrid = new NavGrid({
      originX: (minX + maxX) * 0.5 - width * 0.5,
      originZ: (minZ + maxZ) * 0.5 - depth * 0.5,
      width,
      depth,
      cellSize: 1.0,
    });
    this.navGrid.bake(project.objects);
  }

  setState(agentId: string, state: AIState) {
    this.runtimeStates.set(agentId, state);
    const mem = this.memory.get(agentId);
    if (mem && mem.state !== state) {
      const prev = mem.state;
      mem.state = state;
      mem.path = [];
      engineEvents.emit('ai:state', { objectId: agentId, from: prev, to: state });
    }
  }

  getState(agentId: string): AIState | undefined {
    return this.memory.get(agentId)?.state ?? this.runtimeStates.get(agentId);
  }

  setTarget(agentId: string, targetObjectId: string | null) {
    this.runtimeTargets.set(agentId, targetObjectId);
    const mem = this.memory.get(agentId);
    if (mem) mem.path = [];
  }

  setSpeed(agentId: string, speed: number) {
    this.runtimeSpeeds.set(agentId, Math.max(0.05, speed));
  }

  step(
    dt: number,
    project: Project,
    adapters: Map<string, AgentAdapter>,
    sampleTerrainAt?: (x: number, z: number) => number | null,
  ) {
    if (dt <= 0) return;
    const is2d = project.engineMode === '2d';
    const agents = project.objects.filter((o) => o.visible && o.aiAgent?.enabled);
    if (!agents.length) return;

    const obstacles = project.objects.filter((o) => {
      if (!o.visible) return false;
      if (!(o.physics?.isStatic || o.physics?.bodyType === 'static')) return false;
      if (o.mesh?.primitive === 'plane' || o.mesh?.primitive === 'grid') return false;
      const cols = o.physics?.colliders?.length
        ? o.physics.colliders
        : (o.physics?.collider ? [o.physics.collider] : []);
      if (cols.some((c) => c.shape === 'plane' && c.enabled !== false)) return false;
      if (cols.length > 0 && cols.every((c) => c.enabled === false || c.isTrigger)) return false;
      return true;
    });

    this.btTicksLastFrame = 0;
    const nowMs = Date.now();
    this.noiseEvents = this.noiseEvents.filter((n) => nowMs - n.timestamp < 5000);
    const agentNeighbors: Array<{ id: string; pos: Vec3; vel: Vec3 }> = [];
    for (const obj of agents) {
      const ad = adapters.get(obj.id);
      if (!ad) continue;
      agentNeighbors.push({ id: obj.id, pos: ad.getPosition(), vel: this.memory.get(obj.id)?.lastVelocity ?? [0, 0, 0] });
    }
    this.activeAgentCount = agents.length;
    const budget = Math.max(1, this.maxAgentsPerFrame);
    const agentsToRun = agents.length > budget ? agents.slice(0, budget) : agents;

    for (const obj of agentsToRun) {
      const cfg: AIAgentData = obj.aiAgent!;
      const adapter = adapters.get(obj.id);
      if (!adapter) continue;

      let mem = this.memory.get(obj.id);
      if (!mem) {
        mem = {
          state: this.runtimeStates.get(obj.id) ?? cfg.state ?? 'idle',
          waypointIndex: 0,
          path: [],
          pathIndex: 0,
          repathTimer: 0,
          attackCooldown: 0,
          alertLevel: 0,
          lastSeenPos: null,
          lastSeenAgeSec: 0,
          lastNoise: null,
          blackboard: {},
          lastVelocity: [0, 0, 0],
        };
        this.memory.set(obj.id, mem);
      }

      const pos = adapter.getPosition();
      const effTargetId = this.runtimeTargets.has(obj.id) ? this.runtimeTargets.get(obj.id) : cfg.targetObjectId;
      const targetAdapter = effTargetId ? adapters.get(effTargetId) : undefined;
      const targetPos = targetAdapter ? targetAdapter.getPosition() : null;
      const distToTarget = targetPos
        ? (is2d
          ? Math.hypot(targetPos[0] - pos[0], targetPos[1] - pos[1])
          : Math.hypot(targetPos[0] - pos[0], targetPos[2] - pos[2]))
        : Infinity;

      // Sensory Perception: FOV Vision Cone + Hearing + Memory decay
      const percep: PerceptionConfig = {
        ...DEFAULT_PERCEPTION,
        visionRange: Math.max(DEFAULT_PERCEPTION.visionRange, cfg.detectionRadius * 1.4),
        ...(this.perceptionOverrides.get(obj.id) ?? {}),
      };
      let perceivedTargetId: string | null = null;
      if (targetPos) {
        const cone = is2d
          ? { visible: distToTarget <= percep.visionRange, distance: distToTarget }
          : isTargetInVisionCone(pos, adapter.getRotationY(), targetPos, percep);
        if (cone.visible || distToTarget <= cfg.detectionRadius * 0.65) {
          perceivedTargetId = effTargetId ?? null;
          mem.lastSeenPos = [...targetPos] as Vec3;
          mem.lastSeenAgeSec = 0;
          mem.alertLevel = Math.min(1, mem.alertLevel + percep.alertRiseRate * dt);
        }
      }
      if (!perceivedTargetId) {
        mem.alertLevel = Math.max(0, mem.alertLevel - percep.alertDecayRate * dt);
        if (mem.lastSeenPos) {
          mem.lastSeenAgeSec += dt;
          if (mem.lastSeenAgeSec > percep.memoryDurationSec) mem.lastSeenPos = null;
        }
      }
      mem.lastNoise = null;
      for (let ni = this.noiseEvents.length - 1; ni >= 0; ni--) {
        const ev = this.noiseEvents[ni];
        if (ev.sourceId === obj.id) continue;
        const dNoise = Math.hypot(ev.position[0] - pos[0], ev.position[2] - pos[2]);
        if (dNoise <= Math.max(ev.radius, percep.hearingRange)) {
          mem.lastNoise = { pos: ev.position, loudness: ev.loudness, tag: ev.tag, ageSec: (nowMs - ev.timestamp) / 1000 };
          mem.alertLevel = Math.min(1, mem.alertLevel + 0.35 * dt);
          break;
        }
      }

      if (this.useBehaviorTrees) {
        this.btTicksLastFrame++;
        const tree = this.customTrees.get(obj.id) ?? defaultCombatBehaviorTree;
        mem.blackboard.requestedState = undefined;
        mem.blackboard.goalPos = undefined;
        btRegistry.evaluate(tree, {
          agentId: obj.id,
          dt,
          position: pos,
          rotationY: adapter.getRotationY(),
          blackboard: mem.blackboard,
          perceivedTargetId,
          perceivedTargetDist: distToTarget,
          perceivedLastPos: mem.lastSeenPos,
          alertLevel: mem.alertLevel,
          hearingStimulus: mem.lastNoise,
        });
      }

      // FSM transitions
      const prevState = mem.state;
      let nextState = mem.state;
      if (targetPos) {
        if (mem.state === 'flee') {
          if (distToTarget > cfg.detectionRadius * 1.4) {
            nextState = cfg.waypoints.length > 0 ? 'patrol' : 'idle';
          }
        } else if (distToTarget <= Math.max(0.4, cfg.attackRadius)) {
          nextState = 'attack';
        } else if (distToTarget <= Math.max(cfg.attackRadius, cfg.detectionRadius)) {
          nextState = 'chase';
        } else if (mem.state === 'chase' || mem.state === 'attack') {
          nextState = cfg.waypoints.length > 0 ? 'patrol' : 'idle';
        }
      }
      if (nextState === 'idle' && cfg.waypoints.length > 0 && cfg.state === 'patrol') {
        nextState = 'patrol';
      }
      if (nextState !== prevState) {
        mem.state = nextState;
        this.runtimeStates.set(obj.id, nextState);
        mem.path = [];
        engineEvents.emit('ai:state', { objectId: obj.id, from: prevState, to: nextState });
      }

      mem.repathTimer = Math.max(0, mem.repathTimer - dt);
      mem.attackCooldown = Math.max(0, mem.attackCooldown - dt);

      if (mem.state === 'idle' || mem.state === 'attack') {
        if (targetPos && !is2d) {
          const desiredYaw = Math.atan2(targetPos[0] - pos[0], targetPos[2] - pos[2]);
          let diff = desiredYaw - adapter.getRotationY();
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          adapter.setRotationY(adapter.getRotationY() + diff * Math.min(1, dt * 8));
        }
        continue;
      }

      // Compute goal vector
      let goal: Vec3 | null = null;
      if (mem.state === 'chase' && targetPos) {
        if (distToTarget > Math.max(0.2, cfg.stoppingDistance)) {
          goal = targetPos;
        }
      } else if (mem.state === 'flee' && targetPos) {
        const dx = pos[0] - targetPos[0];
        const dy = pos[1] - targetPos[1];
        const dz = pos[2] - targetPos[2];
        const len = Math.hypot(dx, is2d ? dy : dz) || 1;
        goal = is2d
          ? [pos[0] + (dx / len) * 6, pos[1] + (dy / len) * 6, pos[2]]
          : [pos[0] + (dx / len) * 6, pos[1], pos[2] + (dz / len) * 6];
      } else if (mem.state === 'patrol' && cfg.waypoints.length > 0) {
        const wp = cfg.waypoints[mem.waypointIndex % cfg.waypoints.length];
        const dWp = is2d
          ? Math.hypot(wp[0] - pos[0], wp[1] - pos[1])
          : Math.hypot(wp[0] - pos[0], wp[2] - pos[2]);
        if (dWp <= Math.max(0.45, cfg.stoppingDistance)) {
          if (mem.waypointIndex + 1 < cfg.waypoints.length) {
            mem.waypointIndex++;
          } else if (cfg.patrolLoop) {
            mem.waypointIndex = 0;
          } else {
            mem.state = 'idle';
            continue;
          }
          mem.path = [];
        }
        goal = cfg.waypoints[mem.waypointIndex % cfg.waypoints.length];
      }

      if (!goal) continue;

      // Pathfind on 3D NavGrid
      let steerTarget: Vec3 = goal;
      if (!is2d) {
        if (mem.repathTimer <= 0 || mem.path.length === 0) {
          mem.path = findPath(this.navGrid, pos[0], pos[2], goal[0], goal[2]);
          this.pathsComputed++;
          mem.pathIndex = 0;
          mem.repathTimer = 0.25;
        }
        while (mem.pathIndex < mem.path.length - 1) {
          const curWp = mem.path[mem.pathIndex];
          if (Math.hypot(curWp[0] - pos[0], curWp[2] - pos[2]) < 0.65) {
            mem.pathIndex++;
          } else {
            break;
          }
        }
        steerTarget = mem.path[mem.pathIndex] ?? goal;
      }

      let dirX = steerTarget[0] - pos[0];
      let dirY = is2d ? steerTarget[1] - pos[1] : 0;
      let dirZ = is2d ? 0 : steerTarget[2] - pos[2];
      const dist = is2d ? Math.hypot(dirX, dirY) : Math.hypot(dirX, dirZ);
      if (dist < 0.05) continue;
      dirX /= dist;
      dirY /= dist;
      dirZ /= dist;

      // Local obstacle avoidance steering
      if (cfg.avoidObstacles && !is2d) {
        for (const ob of obstacles) {
          const ox = pos[0] - ob.transform.position[0];
          const oz = pos[2] - ob.transform.position[2];
          const obDist = Math.hypot(ox, oz);
          const avoidRad = Math.max(ob.transform.scale[0], ob.transform.scale[2]) * 0.9 + 1.1;
          if (obDist > 0.001 && obDist < avoidRad) {
            const push = (avoidRad - obDist) / avoidRad;
            dirX += (ox / obDist) * push * 1.4;
            dirZ += (oz / obDist) * push * 1.4;
          }
        }
        const nLen = Math.hypot(dirX, dirZ) || 1;
        dirX /= nLen;
        dirZ /= nLen;
      }

      // Flocking / separation steering across nearby AI agents
      if (!is2d && agentNeighbors.length > 1) {
        const flock = computeFlockingSteering(
          pos,
          mem.lastVelocity,
          agentNeighbors.filter((n) => n.id !== obj.id),
        );
        dirX += flock[0] * 0.45;
        dirZ += flock[2] * 0.45;
        const flLen = Math.hypot(dirX, dirZ) || 1;
        dirX /= flLen;
        dirZ /= flLen;
      }

      const effSpeed = this.runtimeSpeeds.get(obj.id) ?? cfg.speed;
      const stepDist = Math.min(dist, Math.max(0.1, effSpeed) * dt);
      const stepX = dirX * stepDist;
      const stepZ = is2d ? 0 : dirZ * stepDist;
      mem.lastVelocity = [dirX * effSpeed, 0, is2d ? 0 : dirZ * effSpeed];

      if (adapter.moveWithCollision) {
        const hasGravity = Boolean(obj.physics?.gravity && (obj.physics?.enabled || obj.physics?.bodyType !== 'static'));
        const stepY = is2d ? (hasGravity ? 0 : dirY * stepDist) : 0;
        adapter.moveWithCollision(stepX, stepY, stepZ);
      } else {
        const nextX = pos[0] + stepX;
        const nextY = is2d ? pos[1] + dirY * stepDist : (sampleTerrainAt?.(nextX, pos[2] + stepZ) ?? pos[1]);
        const nextZ = pos[2] + stepZ;
        adapter.setPosition(nextX, nextY, nextZ);
      }
      if (!is2d) {
        const yaw = Math.atan2(dirX, dirZ);
        let diff = yaw - adapter.getRotationY();
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        adapter.setRotationY(adapter.getRotationY() + diff * Math.min(1, dt * 10));
      }
    }
  }
}
