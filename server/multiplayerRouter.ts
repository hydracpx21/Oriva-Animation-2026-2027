import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';

export interface MpPlayerState {
  id: string;
  name: string;
  team: 'blue' | 'red' | 'neutral';
  position: [number, number, number];
  rotation: [number, number, number];
  velocity: [number, number, number];
  hp: number;
  score: number;
  anim: string;
  updatedAt: number;
}

interface MpEventRecord {
  id: string;
  type: string;
  fromPlayerId: string;
  payload: unknown;
  at: number;
}

interface MpRoom {
  code: string;
  name: string;
  gameStyle: string;
  maxPlayers: number;
  createdAt: number;
  updatedAt: number;
  players: Map<string, MpPlayerState>;
  entities: Map<string, { id: string; ownerId: string; kind: string; state: Record<string, unknown>; updatedAt: number }>;
  clients: Set<Response>;
  events: MpEventRecord[];
}

const MAX_ROOMS = 64;
const DEFAULT_MAX_PLAYERS = 8;
const MAX_PLAYERS_CAP = 32;
const ROOM_IDLE_TTL_MS = 30 * 60 * 1000;
const PLAYER_IDLE_TTL_MS = 90 * 1000;
const MAX_EVENT_HISTORY = 40;
const MAX_EVENT_PAYLOAD_BYTES = 16_384;
const MAX_ENTITIES_PER_ROOM = 500;

const rooms = new Map<string, MpRoom>();

function safeCode(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 12);
  return cleaned;
}

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[crypto.randomInt(0, chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function safeStr(raw: unknown, fallback: string, maxLen = 40): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().slice(0, maxLen);
  return trimmed || fallback;
}

function safeVec3(raw: unknown, fallback: [number, number, number]): [number, number, number] {
  if (!Array.isArray(raw) || raw.length < 3) return fallback;
  const x = Number(raw[0]);
  const y = Number(raw[1]);
  const z = Number(raw[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return fallback;
  return [
    Math.max(-10000, Math.min(10000, x)),
    Math.max(-10000, Math.min(10000, y)),
    Math.max(-10000, Math.min(10000, z)),
  ];
}

function safeNum(raw: unknown, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function broadcast(room: MpRoom, event: string, data: unknown): void {
  const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of room.clients) {
    try {
      res.write(frame);
    } catch {
      room.clients.delete(res);
    }
  }
}

function serializeRoom(room: MpRoom) {
  return {
    code: room.code,
    name: room.name,
    gameStyle: room.gameStyle,
    maxPlayers: room.maxPlayers,
    playerCount: room.players.size,
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
    players: Array.from(room.players.values()),
    entities: Array.from(room.entities.values()),
    events: room.events.slice(-15),
  };
}

function pruneStale(): void {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    for (const [pid, player] of room.players.entries()) {
      if (now - player.updatedAt > PLAYER_IDLE_TTL_MS) {
        room.players.delete(pid);
        room.updatedAt = now;
        broadcast(room, 'player:left', { playerId: pid });
      }
    }
    if (room.players.size === 0 && room.clients.size === 0 && now - room.updatedAt > ROOM_IDLE_TTL_MS) {
      rooms.delete(code);
    }
  }
}

function safePlayerId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 36);
  return /^[A-Za-z0-9_-]+$/.test(trimmed) ? trimmed : '';
}

export function createMultiplayerRouter(): Router {
  const router = Router();

  const timer = setInterval(pruneStale, 60_000);
  timer.unref?.();

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/rooms', (_req: Request, res: Response) => {
    pruneStale();
    const list = Array.from(rooms.values())
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((r) => ({
        code: r.code,
        name: r.name,
        gameStyle: r.gameStyle,
        maxPlayers: r.maxPlayers,
        playerCount: r.players.size,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      }));
    res.json({ ok: true, rooms: list });
  });

  router.post('/rooms', (req: Request, res: Response) => {
    pruneStale();
    if (rooms.size >= MAX_ROOMS) {
      res.status(429).json({ error: 'Limite de salas ativas atingido.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const requestedCode = safeCode(body.code);
    const code = requestedCode && !rooms.has(requestedCode) ? requestedCode : generateRoomCode();
    const now = Date.now();
    const room: MpRoom = {
      code,
      name: safeStr(body.name, `Sala ${code}`, 48),
      gameStyle: safeStr(body.gameStyle, 'multiplayer', 24),
      maxPlayers: Math.round(safeNum(body.maxPlayers, DEFAULT_MAX_PLAYERS, 2, MAX_PLAYERS_CAP)),
      createdAt: now,
      updatedAt: now,
      players: new Map(),
      entities: new Map(),
      clients: new Set(),
      events: [],
    };
    rooms.set(code, room);
    res.status(201).json({ ok: true, room: serializeRoom(room) });
  });

  router.get('/rooms/:code', (req: Request, res: Response) => {
    const code = safeCode(req.params.code);
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ error: 'Sala não encontrada.' });
      return;
    }
    res.json({ ok: true, room: serializeRoom(room) });
  });

  router.post('/rooms/:code/join', (req: Request, res: Response) => {
    const code = safeCode(req.params.code);
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ error: 'Sala não encontrada.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const existingId = safePlayerId(body.playerId);
    const playerId = existingId || `p_${crypto.randomBytes(6).toString('hex')}`;
    const existingPlayer = room.players.get(playerId);
    const isNew = !existingPlayer;

    if (isNew && room.players.size >= room.maxPlayers) {
      res.status(409).json({ error: 'Sala cheia.' });
      return;
    }

    const slot = room.players.size;
    const team: MpPlayerState['team'] =
      body.team === 'blue' || body.team === 'red' || body.team === 'neutral'
        ? body.team
        : existingPlayer?.team ?? (slot % 2 === 0 ? 'blue' : 'red');
    const spawnPos: [number, number, number] = team === 'blue' ? [-8, 1, 0] : [8, 1, 0];
    const now = Date.now();
    const player: MpPlayerState = {
      id: playerId,
      name: safeStr(body.name, existingPlayer?.name ?? `Jogador ${slot + 1}`, 28),
      team,
      position: body.position !== undefined ? safeVec3(body.position, existingPlayer?.position ?? spawnPos) : (existingPlayer?.position ?? spawnPos),
      rotation: body.rotation !== undefined ? safeVec3(body.rotation, existingPlayer?.rotation ?? [0, team === 'blue' ? Math.PI / 2 : -Math.PI / 2, 0]) : (existingPlayer?.rotation ?? [0, team === 'blue' ? Math.PI / 2 : -Math.PI / 2, 0]),
      velocity: existingPlayer?.velocity ?? [0, 0, 0],
      hp: existingPlayer?.hp ?? 100,
      score: existingPlayer?.score ?? 0,
      anim: existingPlayer?.anim ?? 'idle',
      updatedAt: now,
    };

    room.players.set(playerId, player);
    room.updatedAt = now;
    if (isNew) {
      broadcast(room, 'player:joined', { player });
    }
    res.json({ ok: true, playerId, player, room: serializeRoom(room) });
  });

  router.post('/rooms/:code/state', (req: Request, res: Response) => {
    const code = safeCode(req.params.code);
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ error: 'Sala não encontrada.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const playerId = safePlayerId(body.playerId);
    if (!playerId) {
      res.status(400).json({ error: 'playerId inválido.' });
      return;
    }
    const player = room.players.get(playerId);
    if (!player) {
      res.status(404).json({ error: 'Jogador não registrado na sala.' });
      return;
    }
    const now = Date.now();
    if (body.position !== undefined) player.position = safeVec3(body.position, player.position);
    if (body.rotation !== undefined) player.rotation = safeVec3(body.rotation, player.rotation);
    if (body.velocity !== undefined) player.velocity = safeVec3(body.velocity, player.velocity);
    if (body.hp !== undefined) player.hp = safeNum(body.hp, player.hp, 0, 1000);
    if (body.score !== undefined) player.score = Math.round(safeNum(body.score, player.score, -1_000_000, 1_000_000));
    if (body.anim !== undefined) player.anim = safeStr(body.anim, player.anim, 24);
    player.updatedAt = now;
    room.updatedAt = now;

    broadcast(room, 'player:state', { player });
    res.json({ ok: true, player });
  });

  router.post('/rooms/:code/event', (req: Request, res: Response) => {
    const code = safeCode(req.params.code);
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ error: 'Sala não encontrada.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawPlayerId = safePlayerId(body.playerId);
    const playerId = rawPlayerId || 'system';
    const type = safeStr(body.type, 'custom', 32);
    const rawPayload = body.payload;
    let payload: unknown = null;
    if (rawPayload !== undefined && rawPayload !== null) {
      let encoded = '';
      try {
        encoded = JSON.stringify(rawPayload);
      } catch {
        res.status(400).json({ error: 'Payload inválido ou circular.' });
        return;
      }
      if (Buffer.byteLength(encoded, 'utf8') > MAX_EVENT_PAYLOAD_BYTES) {
        res.status(413).json({ error: `Payload excede o limite de ${MAX_EVENT_PAYLOAD_BYTES} bytes.` });
        return;
      }
      try {
        payload = JSON.parse(encoded);
      } catch {
        res.status(400).json({ error: 'Payload JSON inválido.' });
        return;
      }
    }
    const now = Date.now();
    const player = rawPlayerId ? room.players.get(rawPlayerId) : undefined;
    if (player) player.updatedAt = now;

    if (type === 'entity:sync' && payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const rec = payload as Record<string, unknown>;
      const entityId = safeStr(rec.id, '', 64);
      if (entityId) {
        if (!room.entities.has(entityId) && room.entities.size >= MAX_ENTITIES_PER_ROOM) {
          const oldest = room.entities.keys().next().value;
          if (oldest) room.entities.delete(oldest);
        }
        const entityState = rec.state && typeof rec.state === 'object' && !Array.isArray(rec.state)
          ? (rec.state as Record<string, unknown>)
          : {};
        const entity = {
          id: entityId,
          ownerId: safePlayerId(rec.ownerId) || playerId,
          kind: safeStr(rec.kind, 'entity', 32),
          state: entityState,
          updatedAt: now,
        };
        room.entities.set(entityId, entity);
        payload = entity;
      }
    } else if (type === 'entity:remove' && payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const entityId = safeStr((payload as Record<string, unknown>).id, '', 64);
      if (entityId) room.entities.delete(entityId);
    }

    const ev: MpEventRecord = {
      id: `ev_${crypto.randomBytes(5).toString('hex')}`,
      type,
      fromPlayerId: playerId,
      payload,
      at: now,
    };
    room.events.push(ev);
    if (room.events.length > MAX_EVENT_HISTORY) room.events.shift();
    room.updatedAt = now;
    broadcast(room, 'player:event', ev);
    res.json({ ok: true, event: ev });
  });

  router.post('/rooms/:code/leave', (req: Request, res: Response) => {
    const code = safeCode(req.params.code);
    const room = rooms.get(code);
    if (!room) {
      res.json({ ok: true });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const playerId = safeStr(body.playerId, '', 36);
    if (room.players.delete(playerId)) {
      room.updatedAt = Date.now();
      broadcast(room, 'player:left', { playerId });
    }
    res.json({ ok: true });
  });

  router.get('/rooms/:code/stream', (req: Request, res: Response) => {
    const code = safeCode(req.params.code);
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ error: 'Sala não encontrada.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    room.clients.add(res);
    res.write(`event: init\ndata: ${JSON.stringify(serializeRoom(room))}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        room.clients.delete(res);
      }
    }, 20_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      room.clients.delete(res);
    });
  });

  return router;
}
