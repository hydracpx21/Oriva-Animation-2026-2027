/**
 * PRISM ENGINE — Multiplayer Networking System.
 * Built on real server-backed SSE/HTTP transport (/api/mp/*) with:
 * - Room lobby management & presence tracking
 * - Snapshot interpolation buffer for smooth remote players
 * - Client prediction & idempotent RPC/event dispatch
 * - Interest management (radius culling)
 * - Auto-reconnect queue & RTT telemetry
 * - Extensible entity replication registry
 */

import type { Vec3 } from '../../types';
import { multiplayerClient, type MpPlayer, type MpRoomSnapshot, type MpStreamEvent } from './multiplayerClient';
import { engineEvents } from '../core/EventBus';
import { engineSystems, type EngineSystemModule, type QualityTier } from '../systems/SystemRegistry';

export interface SnapshotSample {
  t: number;
  position: Vec3;
  rotation: Vec3;
  velocity: Vec3;
  anim: string;
  hp: number;
  score: number;
}

export interface ReplicatedEntity {
  id: string;
  ownerId: string;
  kind: string;
  state: Record<string, unknown>;
  updatedAt: number;
}

export interface MultiplayerMetricsSnapshot {
  connected: boolean;
  reconnecting: boolean;
  roomCode: string | null;
  playerId: string | null;
  playerCount: number;
  rttMs: number;
  txRateHz: number;
  rxCount: number;
  txCount: number;
  queuedEvents: number;
  replicatedEntities: number;
  interpolationDelayMs: number;
  interestRadius: number;
}

export type RpcHandler = (fromPlayerId: string, payload: unknown, roomCode: string) => void;

export class MultiplayerSystem {
  meta = {
    id: 'multiplayer' as const,
    label: 'Multiplayer',
    category: 'network' as const,
    version: '2.0.0',
    description: 'Sincronização em tempo real via servidor, interpolação de snapshots, RPCs idempotentes, salas e reconexão automática.',
    extensible: true,
  };
  enabled = true;

  private roomCode: string | null = null;
  private roomName: string | null = null;
  private playerId: string | null = null;
  private localName = 'Jogador';
  private localTeam: MpPlayer['team'] = 'blue';
  private unsubscribeStream: (() => void) | null = null;
  private players = new Map<string, MpPlayer>();
  private snapshots = new Map<string, SnapshotSample[]>();
  private entities = new Map<string, ReplicatedEntity>();
  private rpcHandlers = new Map<string, Set<RpcHandler>>();
  private seenEventIds = new Set<string>();
  private pendingQueue: Array<{ type: string; payload: unknown }> = [];

  private sendIntervalSec = 1 / 15; // 15 Hz default (adjustable)
  private sendAccum = 0;
  private interpolationDelayMs = 110;
  private interestRadius = 160;
  private connected = false;
  private reconnecting = false;
  private rttMs = 0;
  private txCount = 0;
  private rxCount = 0;
  private listeners = new Set<(snap: MultiplayerMetricsSnapshot) => void>();
  private reconnectTimer: number | null = null;
  private lastLocalState: Partial<Pick<MpPlayer, 'position' | 'rotation' | 'velocity' | 'hp' | 'score' | 'anim'>> | null = null;

  constructor() {
    const self = this;
    const mod: EngineSystemModule = {
      meta: this.meta,
      get enabled() { return self.enabled; },
      set enabled(v: boolean) { self.enabled = v; },
      getMetrics: () => {
        const m = self.getMetrics();
        return {
          connected: m.connected,
          reconnecting: m.reconnecting,
          roomCode: m.roomCode ?? '',
          playerId: m.playerId ?? '',
          playerCount: m.playerCount,
          rttMs: m.rttMs,
          txRateHz: m.txRateHz,
          rxCount: m.rxCount,
          txCount: m.txCount,
          queuedEvents: m.queuedEvents,
          replicatedEntities: m.replicatedEntities,
          interpolationDelayMs: m.interpolationDelayMs,
          interestRadius: m.interestRadius,
        };
      },
      applyQualityTier: (tier) => self.applyQualityTier(tier),
      reset: () => self.reset(),
    };
    engineSystems.register(mod);
  }

  applyQualityTier(tier: Exclude<QualityTier, 'auto'>): void {
    if (tier === 'android-low') {
      this.sendIntervalSec = 1 / 10;
      this.interpolationDelayMs = 140;
    } else if (tier === 'android-mid') {
      this.sendIntervalSec = 1 / 12;
      this.interpolationDelayMs = 120;
    } else if (tier === 'pc-balanced') {
      this.sendIntervalSec = 1 / 15;
      this.interpolationDelayMs = 100;
    } else {
      this.sendIntervalSec = 1 / 20;
      this.interpolationDelayMs = 80;
    }
  }

  setTickRate(hz: number): void {
    this.sendIntervalSec = 1 / Math.max(2, Math.min(60, hz));
    this.notify();
  }

  setInterpolationDelayMs(ms: number): void {
    this.interpolationDelayMs = Math.max(20, Math.min(400, ms));
    this.notify();
  }

  setInterestRadius(radius: number): void {
    this.interestRadius = Math.max(10, radius);
    this.notify();
  }

  async listRooms() {
    return multiplayerClient.listRooms();
  }

  async createAndJoinRoom(opts: {
    name?: string;
    code?: string;
    gameStyle?: string;
    maxPlayers?: number;
    playerName?: string;
    team?: MpPlayer['team'];
  }): Promise<MpRoomSnapshot> {
    const created = await multiplayerClient.createRoom({
      name: opts.name,
      code: opts.code,
      gameStyle: opts.gameStyle,
      maxPlayers: opts.maxPlayers,
    });
    return this.joinRoom(created.room.code, {
      playerName: opts.playerName,
      team: opts.team,
    });
  }

  async joinRoom(code: string, opts?: { playerName?: string; playerId?: string; team?: MpPlayer['team']; position?: Vec3 }): Promise<MpRoomSnapshot> {
    this.leave();
    this.localName = opts?.playerName ?? this.localName;
    if (opts?.team) this.localTeam = opts.team;
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const res = await multiplayerClient.joinRoom(code, {
      name: this.localName,
      playerId: opts?.playerId,
      team: this.localTeam,
      position: opts?.position,
    });
    this.rttMs = Math.round(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0) * 10) / 10;
    this.roomCode = res.room.code;
    this.roomName = res.room.name;
    this.playerId = res.playerId;
    this.players.clear();
    for (const p of res.room.players) {
      this.players.set(p.id, p);
      this.pushSnapshot(p);
    }
    this.entities.clear();
    for (const ent of res.room.entities ?? []) {
      if (ent?.id) this.entities.set(ent.id, ent);
    }
    this.openStream(res.room.code);
    this.connected = true;
    this.reconnecting = false;
    void this.flushPendingEvents();
    this.notify();
    engineEvents.emit('net:connected', { roomCode: this.roomCode, playerId: this.playerId });
    return res.room;
  }

  private openStream(code: string): void {
    this.unsubscribeStream?.();
    this.unsubscribeStream = multiplayerClient.subscribeRoom(code, (ev) => this.handleStreamEvent(ev));
  }

  private handleStreamEvent(ev: MpStreamEvent): void {
    this.rxCount++;
    switch (ev.type) {
      case 'init': {
        const room = ev.data as MpRoomSnapshot;
        this.players.clear();
        for (const p of room.players ?? []) {
          this.players.set(p.id, p);
          this.pushSnapshot(p);
        }
        if (Array.isArray(room.entities)) {
          this.entities.clear();
          for (const ent of room.entities) {
            if (ent?.id) this.entities.set(ent.id, ent);
          }
        }
        break;
      }
      case 'player:joined': {
        const p = ev.data?.player as MpPlayer | undefined;
        if (p) {
          this.players.set(p.id, p);
          this.pushSnapshot(p);
        }
        break;
      }
      case 'player:state': {
        const p = ev.data?.player as MpPlayer | undefined;
        if (p) {
          this.players.set(p.id, p);
          this.pushSnapshot(p);
        }
        break;
      }
      case 'player:left': {
        const pid = String(ev.data?.playerId ?? '');
        this.players.delete(pid);
        this.snapshots.delete(pid);
        break;
      }
      case 'player:event': {
        const id = String(ev.data?.id ?? '');
        if (id && this.seenEventIds.has(id)) return; // idempotency guard
        if (id) {
          this.seenEventIds.add(id);
          if (this.seenEventIds.size > 400) {
            const first = this.seenEventIds.values().next().value;
            if (first) this.seenEventIds.delete(first);
          }
        }
        const evType = String(ev.data?.type ?? 'custom');
        const fromId = String(ev.data?.fromPlayerId ?? 'system');
        const payload = ev.data?.payload;

        if (evType === 'entity:sync' && payload && typeof payload === 'object') {
          const rec = payload as ReplicatedEntity;
          if (rec.id) {
            this.entities.set(rec.id, { ...rec, updatedAt: Date.now() });
          }
        }
        const handlers = this.rpcHandlers.get(evType);
        if (handlers && this.roomCode) {
          for (const h of handlers) h(fromId, payload, this.roomCode);
        }
        engineEvents.emit('net:event', { type: evType, fromPlayerId: fromId, payload });
        break;
      }
    }
    this.notify();
  }

  private pushSnapshot(p: MpPlayer): void {
    const arr = this.snapshots.get(p.id) ?? [];
    arr.push({
      t: Date.now(),
      position: [...p.position] as Vec3,
      rotation: [...p.rotation] as Vec3,
      velocity: [...p.velocity] as Vec3,
      anim: p.anim,
      hp: p.hp,
      score: p.score,
    });
    if (arr.length > 24) arr.shift();
    this.snapshots.set(p.id, arr);
  }

  /** Returns interpolated transform for a remote player at (now - interpolationDelayMs). */
  getInterpolatedPlayer(id: string): SnapshotSample | null {
    const arr = this.snapshots.get(id);
    if (!arr || arr.length === 0) return null;
    if (arr.length === 1) return arr[0];
    const renderTime = Date.now() - this.interpolationDelayMs;
    if (renderTime >= arr[arr.length - 1].t) return arr[arr.length - 1];
    if (renderTime <= arr[0].t) return arr[0];
    for (let i = arr.length - 2; i >= 0; i--) {
      const a = arr[i];
      const b = arr[i + 1];
      if (renderTime >= a.t && renderTime <= b.t) {
        const span = Math.max(1, b.t - a.t);
        const f = (renderTime - a.t) / span;
        return {
          t: renderTime,
          position: [
            a.position[0] + (b.position[0] - a.position[0]) * f,
            a.position[1] + (b.position[1] - a.position[1]) * f,
            a.position[2] + (b.position[2] - a.position[2]) * f,
          ],
          rotation: [
            a.rotation[0] + (b.rotation[0] - a.rotation[0]) * f,
            a.rotation[1] + (b.rotation[1] - a.rotation[1]) * f,
            a.rotation[2] + (b.rotation[2] - a.rotation[2]) * f,
          ],
          velocity: [...b.velocity] as Vec3,
          anim: b.anim,
          hp: b.hp,
          score: b.score,
        };
      }
    }
    return arr[arr.length - 1];
  }

  getRemotePlayers(localOrigin?: Vec3): MpPlayer[] {
    const out: MpPlayer[] = [];
    for (const p of this.players.values()) {
      if (p.id === this.playerId) continue;
      if (localOrigin) {
        const d = Math.hypot(
          p.position[0] - localOrigin[0],
          p.position[1] - localOrigin[1],
          p.position[2] - localOrigin[2],
        );
        if (d > this.interestRadius) continue;
      }
      out.push(p);
    }
    return out;
  }

  getAllPlayers(): MpPlayer[] {
    return Array.from(this.players.values());
  }

  getPlayerId(): string {
    return this.playerId ?? '';
  }

  getReplicatedEntities(): ReplicatedEntity[] {
    return Array.from(this.entities.values());
  }

  registerRpc(type: string, handler: RpcHandler): () => void {
    let set = this.rpcHandlers.get(type);
    if (!set) {
      set = new Set();
      this.rpcHandlers.set(type, set);
    }
    set.add(handler);
    return () => set?.delete(handler);
  }

  queueLocalState(patch: Partial<Pick<MpPlayer, 'position' | 'rotation' | 'velocity' | 'hp' | 'score' | 'anim'>>): void {
    this.lastLocalState = { ...(this.lastLocalState ?? {}), ...patch };
  }

  async sendRpc(type: string, payload?: unknown): Promise<boolean> {
    if (!this.roomCode || !this.playerId || !this.connected) {
      this.pendingQueue.push({ type, payload });
      if (this.pendingQueue.length > 100) this.pendingQueue.shift();
      return false;
    }
    try {
      this.txCount++;
      await multiplayerClient.sendEvent(this.roomCode, this.playerId, type, payload);
      return true;
    } catch {
      this.pendingQueue.push({ type, payload });
      this.scheduleReconnect();
      return false;
    }
  }

  syncEntity(id: string, kind: string, state: Record<string, unknown>): Promise<boolean> {
    const entity: ReplicatedEntity = {
      id,
      ownerId: this.playerId ?? 'local',
      kind,
      state,
      updatedAt: Date.now(),
    };
    this.entities.set(id, entity);
    return this.sendRpc('entity:sync', entity);
  }

  private async flushPendingEvents(): Promise<void> {
    if (!this.roomCode || !this.playerId || !this.connected) return;
    while (this.pendingQueue.length > 0) {
      const ev = this.pendingQueue.shift()!;
      try {
        this.txCount++;
        await multiplayerClient.sendEvent(this.roomCode, this.playerId, ev.type, ev.payload);
      } catch {
        this.pendingQueue.unshift(ev);
        this.scheduleReconnect();
        break;
      }
    }
  }

  private scheduleReconnect(): void {
    if (!this.roomCode || this.reconnectTimer !== null) return;
    const savedPlayerId = this.playerId ?? undefined;
    const savedRoomCode = this.roomCode;
    this.reconnecting = true;
    this.notify();
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.roomCode) return;
      void this.joinRoom(savedRoomCode, { playerName: this.localName, playerId: savedPlayerId, team: this.localTeam }).catch(() => {
        this.scheduleReconnect();
      });
    }, 2200);
  }

  step(dt: number): void {
    if (!this.connected || !this.roomCode || !this.playerId || !this.lastLocalState) return;
    this.sendAccum += dt;
    if (this.sendAccum < this.sendIntervalSec) return;
    this.sendAccum = 0;
    const patch = this.lastLocalState;
    this.lastLocalState = null;
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.txCount++;
    void multiplayerClient.sendState(this.roomCode, this.playerId, patch)
      .then(() => {
        this.rttMs = Math.round(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0) * 10) / 10;
      })
      .catch(() => {
        this.connected = false;
        this.scheduleReconnect();
      });
  }

  leave(): void {
    if (this.reconnectTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.unsubscribeStream?.();
    this.unsubscribeStream = null;
    if (this.roomCode && this.playerId) {
      void multiplayerClient.leaveRoom(this.roomCode, this.playerId).catch(() => {});
    }
    this.roomCode = null;
    this.roomName = null;
    this.playerId = null;
    this.connected = false;
    this.reconnecting = false;
    this.players.clear();
    this.snapshots.clear();
    this.notify();
  }

  getRoomInfo() {
    return {
      code: this.roomCode,
      name: this.roomName,
      playerId: this.playerId,
      connected: this.connected,
      reconnecting: this.reconnecting,
      playerCount: this.players.size,
      rttMs: this.rttMs,
    };
  }

  getMetrics(): MultiplayerMetricsSnapshot {
    return {
      connected: this.connected,
      reconnecting: this.reconnecting,
      roomCode: this.roomCode,
      playerId: this.playerId,
      playerCount: this.players.size,
      rttMs: this.rttMs,
      txRateHz: Math.round(1 / this.sendIntervalSec),
      rxCount: this.rxCount,
      txCount: this.txCount,
      queuedEvents: this.pendingQueue.length,
      replicatedEntities: this.entities.size,
      interpolationDelayMs: this.interpolationDelayMs,
      interestRadius: this.interestRadius,
    };
  }

  subscribe(fn: (snap: MultiplayerMetricsSnapshot) => void): () => void {
    this.listeners.add(fn);
    fn(this.getMetrics());
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    const snap = this.getMetrics();
    for (const fn of this.listeners) fn(snap);
  }

  reset(): void {
    this.seenEventIds.clear();
    this.pendingQueue = [];
    this.txCount = 0;
    this.rxCount = 0;
    this.notify();
  }

  dispose(): void {
    this.leave();
    this.listeners.clear();
  }
}

export const multiplayerSystem = new MultiplayerSystem();
