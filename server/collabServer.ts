import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { Router, type Request, type Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { getAuthenticatedUser } from './auth.ts';

export type CollabRole = 'owner' | 'editor' | 'viewer';

export interface CollabPermissions {
  canEdit: boolean;
  canDelete: boolean;
  canSave: boolean;
  canManage: boolean;
}

export interface CollabMemberRecord {
  id: string;
  userId?: string | null;
  nick: string;
  color: string;
  role: CollabRole;
  permissions: CollabPermissions;
  joinedAt: number;
  lastSeenAt: number;
}

export interface CollabJoinRequest {
  id: string;
  userId?: string | null;
  nick: string;
  color: string;
  requestedAt: number;
  device?: string;
}

export interface CollabActivityEntry {
  id: string;
  memberId: string;
  nick: string;
  color: string;
  action: string;
  targetName?: string;
  at: number;
}

export interface CollabPresenceState {
  memberId: string;
  nick: string;
  color: string;
  role: CollabRole;
  online: boolean;
  selectedObjectIds: string[];
  boneId?: string | null;
  cursor3d?: [number, number, number] | null;
  cursorScreen?: [number, number] | null; // normalized 0..1 inside viewport
  cameraPos?: [number, number, number] | null;
  cameraTarget?: [number, number, number] | null;
  mode?: string;
  tool?: string;
  actionLabel?: string;
  updatedAt: number;
}

interface CollabTeamRecord {
  id: string;
  name: string;
  projectId: string;
  projectName: string;
  engineMode: '2d' | '3d';
  inviteCode: string; // 8 numeric digits
  ownerId: string;
  ownerNick: string;
  maxMembers: number;
  rev: number;
  savedRev: number;
  savedAt: number | null;
  savedByNick: string | null;
  createdAt: number;
  updatedAt: number;
  members: CollabMemberRecord[];
  pendingRequests: CollabJoinRequest[];
  activity: CollabActivityEntry[];
}

interface CollabStoreFile {
  teams: CollabTeamRecord[];
}

interface ClientSocketCtx {
  ws: WebSocket;
  teamId: string;
  memberId: string;
  nick: string;
  color: string;
  role: CollabRole;
  isAlive: boolean;
}

interface PendingSocketCtx {
  ws: WebSocket;
  teamId: string;
  requestId: string;
  isAlive: boolean;
}

interface ObjectLock {
  objectId: string;
  memberId: string;
  nick: string;
  color: string;
  expiresAt: number;
}

const MAX_MEMBERS = 10;
const MAX_TEAMS = 128;
const MAX_ACTIVITY = 40;
const MAX_OP_DEDUP = 400;
const LOCK_TTL_MS = 6000;
const MAX_WS_PAYLOAD_BYTES = 12 * 1024 * 1024; // 12 MB for project sync / imports

const DATA_DIR = path.resolve(process.cwd(), 'data');
const TEAMS_FILE = path.resolve(DATA_DIR, 'collab-teams.json');
const SNAPSHOTS_DIR = path.resolve(DATA_DIR, 'collab-snapshots');

const MEMBER_COLORS = [
  '#35d6c8',
  '#8b7cff',
  '#f59e0b',
  '#ec4899',
  '#10b981',
  '#60a5fa',
  '#fb7185',
  '#a3e635',
  '#38bdf8',
  '#c084fc',
];

const SIGNING_SECRET =
  process.env['COLLAB_TOKEN_SECRET']?.trim() ||
  process.env['SESSION_SECRET']?.trim() ||
  crypto.randomBytes(32).toString('hex');

const teams = new Map<string, CollabTeamRecord>();
const snapshotCache = new Map<string, Record<string, unknown>>();
const snapshotDirtyTimers = new Map<string, NodeJS.Timeout>();
const roomSockets = new Map<string, Set<ClientSocketCtx>>();
const pendingSockets = new Map<string, Set<PendingSocketCtx>>();
const roomPresence = new Map<string, Map<string, CollabPresenceState>>();
const roomLocks = new Map<string, Map<string, ObjectLock>>();
const roomOpDedup = new Map<string, string[]>();
const objectLastWrite = new Map<string, Map<string, number>>();
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

let storeLoaded = false;

function ensureDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(SNAPSHOTS_DIR, { recursive: true });
}

function atomicWriteJson(filePath: string, data: unknown): void {
  ensureDirs();
  const dir = path.dirname(filePath);
  const tmp = path.resolve(dir, `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
  fs.renameSync(tmp, filePath);
}

function safeTeamId(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(s)) return '';
  return s;
}

function snapshotFilePath(teamId: string): string | null {
  const clean = safeTeamId(teamId);
  if (!clean) return null;
  const resolved = path.resolve(SNAPSHOTS_DIR, `${clean}.json`);
  if (!resolved.startsWith(SNAPSHOTS_DIR + path.sep)) return null;
  return resolved;
}

function persistTeams(): void {
  try {
    const data: CollabStoreFile = { teams: Array.from(teams.values()) };
    atomicWriteJson(TEAMS_FILE, data);
  } catch (err) {
    console.warn('[collab] Falha ao salvar equipes:', err);
  }
}

function loadTeamsOnce(): void {
  if (storeLoaded) return;
  storeLoaded = true;
  ensureDirs();
  try {
    if (fs.existsSync(TEAMS_FILE)) {
      const raw = fs.readFileSync(TEAMS_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<CollabStoreFile>;
      if (Array.isArray(parsed?.teams)) {
        for (const t of parsed.teams) {
          if (t && typeof t.id === 'string' && /^\d{8}$/.test(t.inviteCode)) {
            teams.set(t.id, t);
          }
        }
      }
    }
  } catch (err) {
    console.warn('[collab] Falha ao carregar equipes:', err);
  }
}

function loadSnapshot(teamId: string): Record<string, unknown> | null {
  if (snapshotCache.has(teamId)) return snapshotCache.get(teamId) ?? null;
  const fp = snapshotFilePath(teamId);
  if (!fp || !fs.existsSync(fp)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      snapshotCache.set(teamId, parsed as Record<string, unknown>);
      return parsed as Record<string, unknown>;
    }
  } catch (err) {
    console.warn('[collab] Falha ao carregar snapshot:', err);
  }
  return null;
}

function saveSnapshotImmediate(teamId: string, snap: Record<string, unknown>): void {
  const fp = snapshotFilePath(teamId);
  if (!fp) return;
  snapshotCache.set(teamId, snap);
  const existingTimer = snapshotDirtyTimers.get(teamId);
  if (existingTimer) {
    clearTimeout(existingTimer);
    snapshotDirtyTimers.delete(teamId);
  }
  try {
    atomicWriteJson(fp, snap);
  } catch (err) {
    console.warn('[collab] Falha ao salvar snapshot:', err);
  }
}

function scheduleSnapshotPersist(teamId: string): void {
  if (snapshotDirtyTimers.has(teamId)) return;
  const timer = setTimeout(() => {
    snapshotDirtyTimers.delete(teamId);
    const snap = snapshotCache.get(teamId);
    const fp = snapshotFilePath(teamId);
    if (!snap || !fp) return;
    try {
      atomicWriteJson(fp, snap);
    } catch (err) {
      console.warn('[collab] Falha ao persistir snapshot em lote:', err);
    }
  }, 450);
  timer.unref?.();
  snapshotDirtyTimers.set(teamId, timer);
}

function deleteSnapshotFile(teamId: string): void {
  snapshotCache.delete(teamId);
  const existingTimer = snapshotDirtyTimers.get(teamId);
  if (existingTimer) {
    clearTimeout(existingTimer);
    snapshotDirtyTimers.delete(teamId);
  }
  const fp = snapshotFilePath(teamId);
  if (fp && fs.existsSync(fp)) {
    try { fs.unlinkSync(fp); } catch { /* ignore */ }
  }
}

function checkRateLimit(key: string, max = 60, windowMs = 60_000): boolean {
  const now = Date.now();
  const cur = rateBuckets.get(key);
  if (!cur || cur.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (cur.count >= max) return false;
  cur.count += 1;
  return true;
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

function sanitizeNick(raw: unknown, fallback = 'Criador'): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\r\n\t\u0000-\u001f]+/g, ' ').trim().slice(0, 28);
  return cleaned || fallback;
}

function sanitizeText(raw: unknown, fallback: string, maxLen = 64): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\r\n\t\u0000-\u001f]+/g, ' ').trim().slice(0, maxLen);
  return cleaned || fallback;
}

function sanitizeInviteCode(raw: unknown): string {
  const digits = String(raw ?? '').replace(/\D+/g, '');
  return digits.length === 8 ? digits : '';
}

function generateInviteCode(): string {
  const existing = new Set(Array.from(teams.values()).map((t) => t.inviteCode));
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < 8; i++) {
      code += String(crypto.randomInt(0, 10));
    }
    if (!existing.has(code)) return code;
  }
  return String(crypto.randomInt(10_000_000, 99_999_999));
}

function pickColor(index: number): string {
  return MEMBER_COLORS[Math.abs(index) % MEMBER_COLORS.length];
}

function defaultPermissionsForRole(role: CollabRole): CollabPermissions {
  if (role === 'owner') {
    return { canEdit: true, canDelete: true, canSave: true, canManage: true };
  }
  if (role === 'editor') {
    return { canEdit: true, canDelete: true, canSave: true, canManage: false };
  }
  return { canEdit: false, canDelete: false, canSave: false, canManage: false };
}

function signToken(payload: { teamId: string; memberId: string; kind: 'member' | 'request' }): string {
  const body = Buffer.from(JSON.stringify({ ...payload, iat: Date.now() })).toString('base64url');
  const sig = crypto.createHmac('sha256', SIGNING_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token: string | undefined | null): { teamId: string; memberId: string; kind: 'member' | 'request' } | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', SIGNING_SECRET).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (
      typeof parsed?.teamId === 'string' &&
      typeof parsed?.memberId === 'string' &&
      (parsed?.kind === 'member' || parsed?.kind === 'request')
    ) {
      return { teamId: parsed.teamId, memberId: parsed.memberId, kind: parsed.kind };
    }
  } catch {
    return null;
  }
  return null;
}

function extractBearerOrHeader(req: Request): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    const t = auth.slice(7).trim();
    if (t) return t;
  }
  const custom = req.headers['x-collab-token'];
  if (typeof custom === 'string' && custom.trim()) return custom.trim();
  return null;
}

function resolveMemberFromRequest(req: Request, team: CollabTeamRecord): CollabMemberRecord | null {
  const token = extractBearerOrHeader(req);
  const claims = verifyToken(token);
  if (claims && claims.kind === 'member' && claims.teamId === team.id) {
    const m = team.members.find((x) => x.id === claims.memberId);
    if (m) return m;
  }
  const authUser = getAuthenticatedUser(req);
  if (authUser) {
    const byUser = team.members.find((x) => x.userId && x.userId === authUser.id);
    if (byUser) return byUser;
  }
  return null;
}

function getRoomSockets(teamId: string): Set<ClientSocketCtx> {
  let set = roomSockets.get(teamId);
  if (!set) {
    set = new Set();
    roomSockets.set(teamId, set);
  }
  return set;
}

function getPendingSockets(teamId: string): Set<PendingSocketCtx> {
  let set = pendingSockets.get(teamId);
  if (!set) {
    set = new Set();
    pendingSockets.set(teamId, set);
  }
  return set;
}

function getRoomPresence(teamId: string): Map<string, CollabPresenceState> {
  let map = roomPresence.get(teamId);
  if (!map) {
    map = new Map();
    roomPresence.set(teamId, map);
  }
  return map;
}

function getRoomLocks(teamId: string): Map<string, ObjectLock> {
  let map = roomLocks.get(teamId);
  if (!map) {
    map = new Map();
    roomLocks.set(teamId, map);
  }
  return map;
}

function pruneExpiredLocks(teamId: string): ObjectLock[] {
  const now = Date.now();
  const locks = getRoomLocks(teamId);
  const expired: ObjectLock[] = [];
  for (const [objId, lock] of locks.entries()) {
    if (lock.expiresAt <= now) {
      locks.delete(objId);
      expired.push(lock);
    }
  }
  return expired;
}

function getOnlineMemberIds(teamId: string): Set<string> {
  const ids = new Set<string>();
  const sockets = roomSockets.get(teamId);
  if (sockets) {
    for (const s of sockets) {
      if (s.ws.readyState === WebSocket.OPEN) ids.add(s.memberId);
    }
  }
  return ids;
}

function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // ignore closed socket race
  }
}

function broadcastRoom(teamId: string, payload: unknown, exceptMemberId?: string): void {
  const sockets = roomSockets.get(teamId);
  if (!sockets) return;
  const serialized = JSON.stringify(payload);
  for (const ctx of sockets) {
    if (exceptMemberId && ctx.memberId === exceptMemberId) continue;
    if (ctx.ws.readyState !== WebSocket.OPEN) continue;
    try {
      ctx.ws.send(serialized);
    } catch {
      // ignore closed socket race
    }
  }
}

function pushActivity(team: CollabTeamRecord, memberId: string, nick: string, color: string, action: string, targetName?: string): CollabActivityEntry {
  const entry: CollabActivityEntry = {
    id: `act_${crypto.randomBytes(5).toString('hex')}`,
    memberId,
    nick,
    color,
    action: sanitizeText(action, 'Atualizou a cena', 96),
    targetName: targetName ? sanitizeText(targetName, '', 48) || undefined : undefined,
    at: Date.now(),
  };
  team.activity.unshift(entry);
  if (team.activity.length > MAX_ACTIVITY) team.activity.length = MAX_ACTIVITY;
  return entry;
}

function serializeTeam(team: CollabTeamRecord, viewerMemberId?: string | null) {
  const onlineIds = getOnlineMemberIds(team.id);
  const viewer = viewerMemberId ? team.members.find((m) => m.id === viewerMemberId) : null;
  const isOwner = viewer?.role === 'owner';
  const presenceMap = getRoomPresence(team.id);
  pruneExpiredLocks(team.id);
  const locks = Array.from(getRoomLocks(team.id).values());

  return {
    id: team.id,
    name: team.name,
    projectId: team.projectId,
    projectName: team.projectName,
    engineMode: team.engineMode,
    inviteCode: team.inviteCode,
    ownerId: team.ownerId,
    ownerNick: team.ownerNick,
    maxMembers: team.maxMembers,
    rev: team.rev,
    savedRev: team.savedRev,
    savedAt: team.savedAt,
    savedByNick: team.savedByNick,
    createdAt: team.createdAt,
    updatedAt: team.updatedAt,
    onlineCount: onlineIds.size,
    members: team.members.map((m) => ({
      ...m,
      online: onlineIds.has(m.id),
      presence: presenceMap.get(m.id) ?? null,
    })),
    pendingRequests: isOwner ? team.pendingRequests : [],
    pendingCount: team.pendingRequests.length,
    locks,
    activity: team.activity.slice(0, 20),
  };
}

function broadcastTeamUpdate(team: CollabTeamRecord): void {
  const sockets = roomSockets.get(team.id);
  if (!sockets) return;
  for (const ctx of sockets) {
    if (ctx.ws.readyState !== WebSocket.OPEN) continue;
    sendJson(ctx.ws, {
      type: 'collab:team_updated',
      team: serializeTeam(team, ctx.memberId),
    });
  }
}

function findTeamByInviteCode(code: string): CollabTeamRecord | null {
  for (const t of teams.values()) {
    if (t.inviteCode === code) return t;
  }
  return null;
}

function recordOpId(teamId: string, opId: string): boolean {
  if (!opId) return true;
  let arr = roomOpDedup.get(teamId);
  if (!arr) {
    arr = [];
    roomOpDedup.set(teamId, arr);
  }
  if (arr.includes(opId)) return false;
  arr.push(opId);
  if (arr.length > MAX_OP_DEDUP) arr.shift();
  return true;
}

function safeVec3(raw: unknown): [number, number, number] | null {
  if (!Array.isArray(raw) || raw.length < 3) return null;
  const x = Number(raw[0]);
  const y = Number(raw[1]);
  const z = Number(raw[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return [
    Math.max(-50_000, Math.min(50_000, x)),
    Math.max(-50_000, Math.min(50_000, y)),
    Math.max(-50_000, Math.min(50_000, z)),
  ];
}

function safeVec2Norm(raw: unknown): [number, number] | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const x = Number(raw[0]);
  const y = Number(raw[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))];
}

function applySceneOpToSnapshot(
  snap: Record<string, unknown>,
  op: Record<string, unknown>,
  teamId: string,
): { applied: boolean; reason?: string; affectedObjectId?: string; actionLabel?: string } {
  const kind = String(op.kind ?? '');
  const objects = Array.isArray(snap.objects) ? (snap.objects as Array<Record<string, unknown>>) : [];
  const materials = Array.isArray(snap.materials) ? (snap.materials as Array<Record<string, unknown>>) : [];
  const actions = Array.isArray(snap.actions) ? (snap.actions as Array<Record<string, unknown>>) : [];
  snap.objects = objects;
  snap.materials = materials;
  snap.actions = actions;

  let lwwMap = objectLastWrite.get(teamId);
  if (!lwwMap) {
    lwwMap = new Map();
    objectLastWrite.set(teamId, lwwMap);
  }
  const opTs = typeof op.ts === 'number' && Number.isFinite(op.ts) ? op.ts : Date.now();

  switch (kind) {
    case 'object:upsert': {
      const obj = op.object as Record<string, unknown> | undefined;
      if (!obj || typeof obj.id !== 'string') return { applied: false, reason: 'Objeto inválido.' };
      const idx = objects.findIndex((o) => o?.id === obj.id);
      if (idx >= 0) {
        objects[idx] = obj;
        lwwMap.set(obj.id, opTs);
        return { applied: true, affectedObjectId: obj.id, actionLabel: `Atualizou ${String(obj.name ?? obj.id)}` };
      }
      objects.push(obj);
      lwwMap.set(obj.id, opTs);
      return { applied: true, affectedObjectId: obj.id, actionLabel: `Adicionou ${String(obj.name ?? 'objeto')}` };
    }
    case 'object:transform': {
      const objectId = String(op.objectId ?? '');
      const transform = op.transform as Record<string, unknown> | undefined;
      if (!objectId || !transform) return { applied: false, reason: 'Transform inválido.' };
      const obj = objects.find((o) => o?.id === objectId);
      if (!obj) return { applied: false, reason: 'Objeto não encontrado na cena.' };
      const lastTs = lwwMap.get(objectId) ?? 0;
      if (opTs < lastTs) return { applied: false, reason: 'Conflito: versão mais recente já aplicada.' };
      obj.transform = transform;
      lwwMap.set(objectId, opTs);
      return { applied: true, affectedObjectId: objectId };
    }
    case 'object:patch': {
      const objectId = String(op.objectId ?? '');
      const patch = op.patch as Record<string, unknown> | undefined;
      if (!objectId || !patch || typeof patch !== 'object') return { applied: false, reason: 'Patch inválido.' };
      const obj = objects.find((o) => o?.id === objectId);
      if (!obj) return { applied: false, reason: 'Objeto não encontrado na cena.' };
      const { id: _ignoreId, ...safePatch } = patch;
      Object.assign(obj, safePatch);
      lwwMap.set(objectId, opTs);
      return { applied: true, affectedObjectId: objectId, actionLabel: `Editou ${String(obj.name ?? 'objeto')}` };
    }
    case 'object:delete': {
      const ids = Array.isArray(op.objectIds)
        ? op.objectIds.filter((x): x is string => typeof x === 'string')
        : typeof op.objectId === 'string'
          ? [op.objectId]
          : [];
      if (!ids.length) return { applied: false, reason: 'ID ausente.' };
      const idSet = new Set(ids);
      const before = objects.length;
      snap.objects = objects.filter((o) => !idSet.has(String(o?.id ?? '')));
      for (const id of ids) lwwMap.delete(id);
      if ((snap.objects as unknown[]).length === before) return { applied: false, reason: 'Nada para remover.' };
      return { applied: true, affectedObjectId: ids[0], actionLabel: `Removeu ${ids.length} objeto(s)` };
    }
    case 'material:upsert': {
      const mat = op.material as Record<string, unknown> | undefined;
      if (!mat || typeof mat.id !== 'string') return { applied: false, reason: 'Material inválido.' };
      const idx = materials.findIndex((m) => m?.id === mat.id);
      if (idx >= 0) materials[idx] = mat;
      else materials.push(mat);
      return { applied: true, actionLabel: `Editou material ${String(mat.name ?? '')}` };
    }
    case 'material:delete': {
      const matId = String(op.materialId ?? '');
      if (!matId) return { applied: false, reason: 'ID do material ausente.' };
      snap.materials = materials.filter((m) => String(m?.id ?? '') !== matId);
      return { applied: true, actionLabel: 'Removeu um material' };
    }
    case 'action:upsert': {
      const action = op.action as Record<string, unknown> | undefined;
      if (!action || typeof action.id !== 'string') return { applied: false, reason: 'Animação inválida.' };
      const idx = actions.findIndex((a) => a?.id === action.id);
      if (idx >= 0) actions[idx] = action;
      else actions.push(action);
      return { applied: true, actionLabel: `Atualizou animação ${String(action.name ?? '')}` };
    }
    case 'environment:patch': {
      const patch = op.patch as Record<string, unknown> | undefined;
      if (!patch || typeof patch !== 'object') return { applied: false, reason: 'Ambiente inválido.' };
      const curEnv = (snap.environment && typeof snap.environment === 'object' ? snap.environment : {}) as Record<string, unknown>;
      snap.environment = { ...curEnv, ...patch };
      return { applied: true, actionLabel: 'Atualizou ambiente/iluminação' };
    }
    case 'project:sync': {
      const next = op.snapshot as Record<string, unknown> | undefined;
      if (!next || typeof next !== 'object' || Array.isArray(next)) {
        return { applied: false, reason: 'Snapshot inválido.' };
      }
      // Preserve immutable project identity
      const keepId = snap.id;
      for (const k of Object.keys(snap)) {
        if (!(k in next)) delete snap[k];
      }
      Object.assign(snap, next);
      if (keepId) snap.id = keepId;
      return { applied: true, actionLabel: String(op.label ?? 'Sincronizou a cena') };
    }
    default:
      return { applied: false, reason: `Operação desconhecida: ${kind}` };
  }
}

export function createCollabRouter(): Router {
  loadTeamsOnce();
  const router = Router();
  router.use(express.json({ limit: '16mb' }));
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // ── Lookup team by 8-digit invite code (public summary only) ──
  router.get('/teams/lookup', (req: Request, res: Response) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`lookup:${ip}`, 40, 60_000)) {
      res.status(429).json({ error: 'Muitas buscas em pouco tempo. Aguarde alguns segundos.' });
      return;
    }
    const code = sanitizeInviteCode(req.query.code);
    if (!code) {
      res.status(400).json({ error: 'Informe um código de convite válido com 8 números.' });
      return;
    }
    const team = findTeamByInviteCode(code);
    if (!team) {
      res.status(404).json({ error: 'Nenhuma equipe encontrada para este código de convite.' });
      return;
    }
    const viewer = resolveMemberFromRequest(req, team);
    const onlineIds = getOnlineMemberIds(team.id);
    res.json({
      ok: true,
      team: {
        id: team.id,
        name: team.name,
        projectName: team.projectName,
        engineMode: team.engineMode,
        inviteCode: team.inviteCode,
        ownerNick: team.ownerNick,
        memberCount: team.members.length,
        maxMembers: team.maxMembers,
        onlineCount: onlineIds.size,
        full: team.members.length >= team.maxMembers,
        isMember: Boolean(viewer),
        isOwner: viewer?.role === 'owner',
      },
    });
  });

  // ── List teams for current authenticated user ──
  router.get('/teams/my', (req: Request, res: Response) => {
    const authUser = getAuthenticatedUser(req);
    const token = extractBearerOrHeader(req);
    const claims = verifyToken(token);
    const list: ReturnType<typeof serializeTeam>[] = [];
    for (const team of teams.values()) {
      const matched =
        (authUser && team.members.find((m) => m.userId === authUser.id)) ||
        (claims && claims.kind === 'member' && claims.teamId === team.id
          ? team.members.find((m) => m.id === claims.memberId)
          : null);
      if (matched) list.push(serializeTeam(team, matched.id));
    }
    res.json({ ok: true, teams: list.sort((a, b) => b.updatedAt - a.updatedAt) });
  });

  // ── Create team & generate 8-digit random invite code ──
  router.post('/teams', (req: Request, res: Response) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`create:${ip}`, 20, 60_000)) {
      res.status(429).json({ error: 'Limite de criação atingido. Tente novamente em instantes.' });
      return;
    }
    if (teams.size >= MAX_TEAMS) {
      res.status(429).json({ error: 'Limite de equipes ativas atingido no servidor.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const project = body.project as Record<string, unknown> | undefined;
    if (!project || typeof project !== 'object' || typeof project.id !== 'string') {
      res.status(400).json({ error: 'Projeto inválido para criar a equipe.' });
      return;
    }
    const authUser = getAuthenticatedUser(req);
    const ownerNick = sanitizeNick(body.nick || authUser?.name, 'Owner');
    const projectName = sanitizeText(project.name, 'Projeto', 64);
    const teamName = sanitizeText(body.name, `Equipe · ${projectName}`, 52);
    const engineMode: '2d' | '3d' = project.engineMode === '2d' ? '2d' : '3d';
    const maxMembers = Math.max(2, Math.min(MAX_MEMBERS, Math.round(Number(body.maxMembers) || MAX_MEMBERS)));

    const now = Date.now();
    const teamId = `team_${crypto.randomBytes(6).toString('hex')}`;
    const ownerMemberId = `mem_${crypto.randomBytes(6).toString('hex')}`;
    const inviteCode = generateInviteCode();

    const ownerMember: CollabMemberRecord = {
      id: ownerMemberId,
      userId: authUser?.id ?? null,
      nick: ownerNick,
      color: pickColor(0),
      role: 'owner',
      permissions: defaultPermissionsForRole('owner'),
      joinedAt: now,
      lastSeenAt: now,
    };

    const team: CollabTeamRecord = {
      id: teamId,
      name: teamName,
      projectId: sanitizeText(project.id, teamId, 80),
      projectName,
      engineMode,
      inviteCode,
      ownerId: ownerMemberId,
      ownerNick,
      maxMembers,
      rev: 1,
      savedRev: 1,
      savedAt: now,
      savedByNick: ownerNick,
      createdAt: now,
      updatedAt: now,
      members: [ownerMember],
      pendingRequests: [],
      activity: [],
    };

    pushActivity(team, ownerMemberId, ownerNick, ownerMember.color, 'Criou a equipe online', teamName);
    teams.set(teamId, team);
    saveSnapshotImmediate(teamId, project);
    persistTeams();

    const memberToken = signToken({ teamId, memberId: ownerMemberId, kind: 'member' });
    res.status(201).json({
      ok: true,
      token: memberToken,
      memberId: ownerMemberId,
      team: serializeTeam(team, ownerMemberId),
    });
  });

  // ── Request to join team via 8-digit invite code ──
  router.post('/teams/:teamId/request-join', (req: Request, res: Response) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`reqjoin:${ip}`, 30, 60_000)) {
      res.status(429).json({ error: 'Muitas solicitações. Aguarde um instante.' });
      return;
    }
    const teamId = safeTeamId(req.params.teamId);
    const team = teams.get(teamId);
    if (!team) {
      res.status(404).json({ error: 'Equipe não encontrada.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const code = sanitizeInviteCode(body.inviteCode);
    if (!code || code !== team.inviteCode) {
      res.status(403).json({ error: 'Código de convite inválido para esta equipe.' });
      return;
    }
    if (team.members.length >= team.maxMembers) {
      res.status(409).json({ error: `A equipe já atingiu o limite máximo de ${team.maxMembers} participantes.` });
      return;
    }

    const authUser = getAuthenticatedUser(req);
    const nick = sanitizeNick(body.nick || authUser?.name, 'Convidado');

    // If authenticated user is already a member, return a valid member token immediately
    if (authUser) {
      const existing = team.members.find((m) => m.userId === authUser.id);
      if (existing) {
        existing.nick = nick;
        existing.lastSeenAt = Date.now();
        persistTeams();
        const token = signToken({ teamId: team.id, memberId: existing.id, kind: 'member' });
        res.json({
          ok: true,
          status: 'approved',
          token,
          memberId: existing.id,
          team: serializeTeam(team, existing.id),
          project: loadSnapshot(team.id),
        });
        return;
      }
    }

    // Check existing pending request by same userId or exact nick
    const existingPending = authUser
      ? team.pendingRequests.find((r) => r.userId === authUser.id)
      : team.pendingRequests.find((r) => r.nick.toLowerCase() === nick.toLowerCase());

    const reqId = existingPending?.id ?? `req_${crypto.randomBytes(6).toString('hex')}`;
    const device = sanitizeText(body.device, 'Web', 24);
    if (!existingPending) {
      const joinReq: CollabJoinRequest = {
        id: reqId,
        userId: authUser?.id ?? null,
        nick,
        color: pickColor(team.members.length + team.pendingRequests.length),
        requestedAt: Date.now(),
        device,
      };
      team.pendingRequests.push(joinReq);
      team.updatedAt = Date.now();
      persistTeams();
      broadcastRoom(team.id, { type: 'collab:request', request: joinReq });
      broadcastTeamUpdate(team);
    }

    const requestToken = signToken({ teamId: team.id, memberId: reqId, kind: 'request' });
    res.status(202).json({
      ok: true,
      status: 'pending',
      requestId: reqId,
      requestToken,
      teamName: team.name,
      projectName: team.projectName,
    });
  });

  // ── Poll status of a pending join request (also pushed via WebSocket!) ──
  router.get('/teams/:teamId/request-status', (req: Request, res: Response) => {
    const teamId = safeTeamId(req.params.teamId);
    const team = teams.get(teamId);
    if (!team) {
      res.status(404).json({ error: 'Equipe não encontrada.' });
      return;
    }
    const token = extractBearerOrHeader(req);
    const claims = verifyToken(token);
    if (!claims || claims.teamId !== team.id) {
      res.status(401).json({ error: 'Token de solicitação inválido.' });
      return;
    }
    if (claims.kind === 'member') {
      const mem = team.members.find((m) => m.id === claims.memberId);
      if (!mem) {
        res.json({ ok: true, status: 'rejected' });
        return;
      }
      res.json({
        ok: true,
        status: 'approved',
        token,
        memberId: mem.id,
        team: serializeTeam(team, mem.id),
        project: loadSnapshot(team.id),
      });
      return;
    }
    // Still pending or recently approved? Check if memberId was migrated on approval
    const approvedMem = team.members.find((m) => m.id === claims.memberId);
    if (approvedMem) {
      const memberToken = signToken({ teamId: team.id, memberId: approvedMem.id, kind: 'member' });
      res.json({
        ok: true,
        status: 'approved',
        token: memberToken,
        memberId: approvedMem.id,
        team: serializeTeam(team, approvedMem.id),
        project: loadSnapshot(team.id),
      });
      return;
    }
    const stillPending = team.pendingRequests.some((r) => r.id === claims.memberId);
    res.json({ ok: true, status: stillPending ? 'pending' : 'rejected' });
  });

  // ── Approve join request (Owner only) ──
  router.post('/teams/:teamId/approve', (req: Request, res: Response) => {
    const teamId = safeTeamId(req.params.teamId);
    const team = teams.get(teamId);
    if (!team) {
      res.status(404).json({ error: 'Equipe não encontrada.' });
      return;
    }
    const actor = resolveMemberFromRequest(req, team);
    if (!actor || (actor.role !== 'owner' && !actor.permissions.canManage)) {
      res.status(403).json({ error: 'Apenas o Owner pode aprovar participantes.' });
      return;
    }
    if (team.members.length >= team.maxMembers) {
      res.status(409).json({ error: `Limite máximo de ${team.maxMembers} participantes atingido.` });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const requestId = String(body.requestId ?? '').trim();
    const role: CollabRole = body.role === 'viewer' ? 'viewer' : 'editor';
    const idx = team.pendingRequests.findIndex((r) => r.id === requestId);
    if (idx < 0) {
      res.status(404).json({ error: 'Solicitação não encontrada ou já respondida.' });
      return;
    }
    const reqRec = team.pendingRequests[idx];
    team.pendingRequests.splice(idx, 1);

    const now = Date.now();
    // Reuse requestId as memberId so requester's request-status poll also resolves cleanly
    const member: CollabMemberRecord = {
      id: reqRec.id,
      userId: reqRec.userId ?? null,
      nick: reqRec.nick,
      color: reqRec.color || pickColor(team.members.length),
      role,
      permissions: defaultPermissionsForRole(role),
      joinedAt: now,
      lastSeenAt: now,
    };
    team.members.push(member);
    team.updatedAt = now;
    const act = pushActivity(team, actor.id, actor.nick, actor.color, `Aprovou ${member.nick} como ${role === 'viewer' ? 'Visualizador' : 'Editor'}`, member.nick);
    persistTeams();

    const memberToken = signToken({ teamId: team.id, memberId: member.id, kind: 'member' });
    const snapshot = loadSnapshot(team.id);

    // Notify waiting socket immediately
    const pendSet = pendingSockets.get(team.id);
    if (pendSet) {
      for (const ps of pendSet) {
        if (ps.requestId === requestId) {
          sendJson(ps.ws, {
            type: 'collab:approved',
            token: memberToken,
            memberId: member.id,
            team: serializeTeam(team, member.id),
            project: snapshot,
          });
        }
      }
    }

    broadcastRoom(team.id, { type: 'collab:activity', entry: act });
    broadcastTeamUpdate(team);
    res.json({ ok: true, member, team: serializeTeam(team, actor.id) });
  });

  // ── Reject join request (Owner only) ──
  router.post('/teams/:teamId/reject', (req: Request, res: Response) => {
    const teamId = safeTeamId(req.params.teamId);
    const team = teams.get(teamId);
    if (!team) {
      res.status(404).json({ error: 'Equipe não encontrada.' });
      return;
    }
    const actor = resolveMemberFromRequest(req, team);
    if (!actor || (actor.role !== 'owner' && !actor.permissions.canManage)) {
      res.status(403).json({ error: 'Apenas o Owner pode recusar solicitações.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const requestId = String(body.requestId ?? '').trim();
    const idx = team.pendingRequests.findIndex((r) => r.id === requestId);
    if (idx < 0) {
      res.status(404).json({ error: 'Solicitação não encontrada.' });
      return;
    }
    const [removed] = team.pendingRequests.splice(idx, 1);
    team.updatedAt = Date.now();
    persistTeams();

    const pendSet = pendingSockets.get(team.id);
    if (pendSet) {
      for (const ps of pendSet) {
        if (ps.requestId === requestId) {
          sendJson(ps.ws, { type: 'collab:rejected', message: `Solicitação recusada por ${actor.nick}.` });
        }
      }
    }
    broadcastTeamUpdate(team);
    res.json({ ok: true, rejectedNick: removed.nick, team: serializeTeam(team, actor.id) });
  });

  // ── Update member permissions / role (Owner only) ──
  router.patch('/teams/:teamId/members/:memberId', (req: Request, res: Response) => {
    const teamId = safeTeamId(req.params.teamId);
    const team = teams.get(teamId);
    if (!team) {
      res.status(404).json({ error: 'Equipe não encontrada.' });
      return;
    }
    const actor = resolveMemberFromRequest(req, team);
    if (!actor || actor.role !== 'owner') {
      res.status(403).json({ error: 'Apenas o Owner pode alterar permissões.' });
      return;
    }
    const targetId = String(req.params.memberId ?? '').trim();
    const target = team.members.find((m) => m.id === targetId);
    if (!target) {
      res.status(404).json({ error: 'Participante não encontrado.' });
      return;
    }
    if (target.role === 'owner') {
      res.status(400).json({ error: 'As permissões do Owner não podem ser reduzidas.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    if (body.role === 'editor' || body.role === 'viewer') {
      target.role = body.role;
      target.permissions = defaultPermissionsForRole(body.role);
    }
    if (body.permissions && typeof body.permissions === 'object') {
      const p = body.permissions as Record<string, unknown>;
      if (typeof p.canEdit === 'boolean') target.permissions.canEdit = p.canEdit;
      if (typeof p.canDelete === 'boolean') target.permissions.canDelete = p.canDelete;
      if (typeof p.canSave === 'boolean') target.permissions.canSave = p.canSave;
    }
    team.updatedAt = Date.now();
    const act = pushActivity(team, actor.id, actor.nick, actor.color, `Atualizou permissões de ${target.nick}`, target.nick);
    persistTeams();
    broadcastRoom(team.id, { type: 'collab:activity', entry: act });
    broadcastTeamUpdate(team);
    res.json({ ok: true, member: target, team: serializeTeam(team, actor.id) });
  });

  // ── Remove / kick member or leave team ──
  router.delete('/teams/:teamId/members/:memberId', (req: Request, res: Response) => {
    const teamId = safeTeamId(req.params.teamId);
    const team = teams.get(teamId);
    if (!team) {
      res.status(404).json({ error: 'Equipe não encontrada.' });
      return;
    }
    const actor = resolveMemberFromRequest(req, team);
    if (!actor) {
      res.status(401).json({ error: 'Acesso não autorizado.' });
      return;
    }
    const targetId = String(req.params.memberId ?? '').trim();
    const target = team.members.find((m) => m.id === targetId);
    if (!target) {
      res.json({ ok: true });
      return;
    }
    const isSelf = actor.id === target.id;
    if (!isSelf && actor.role !== 'owner') {
      res.status(403).json({ error: 'Apenas o Owner pode remover outros participantes.' });
      return;
    }
    if (target.role === 'owner' && !isSelf) {
      res.status(400).json({ error: 'Não é possível remover o Owner.' });
      return;
    }
    if (target.role === 'owner' && isSelf) {
      // Closing the team when Owner leaves via DELETE member is prevented; use DELETE team instead
      res.status(400).json({ error: 'Use "Encerrar equipe" para finalizar a sessão do Owner.' });
      return;
    }

    team.members = team.members.filter((m) => m.id !== targetId);
    getRoomPresence(team.id).delete(targetId);
    const locks = getRoomLocks(team.id);
    for (const [objId, lock] of locks.entries()) {
      if (lock.memberId === targetId) locks.delete(objId);
    }

    // Close removed member's sockets
    const sockets = roomSockets.get(team.id);
    if (sockets) {
      for (const s of sockets) {
        if (s.memberId === targetId) {
          sendJson(s.ws, {
            type: 'collab:kicked',
            message: isSelf ? 'Você saiu da equipe.' : `Você foi removido da equipe por ${actor.nick}.`,
          });
          try { s.ws.close(4003, 'removed'); } catch { /* ignore */ }
          sockets.delete(s);
        }
      }
    }

    const act = pushActivity(
      team,
      actor.id,
      actor.nick,
      actor.color,
      isSelf ? 'Saiu da equipe' : `Removeu ${target.nick} da equipe`,
      target.nick,
    );
    team.updatedAt = Date.now();
    persistTeams();
    broadcastRoom(team.id, { type: 'collab:activity', entry: act });
    broadcastRoom(team.id, { type: 'presence:left', memberId: targetId });
    broadcastTeamUpdate(team);
    res.json({ ok: true, team: serializeTeam(team, actor.id) });
  });

  // ── Regenerate 8-digit invite code (Owner only) ──
  router.post('/teams/:teamId/regenerate-code', (req: Request, res: Response) => {
    const teamId = safeTeamId(req.params.teamId);
    const team = teams.get(teamId);
    if (!team) {
      res.status(404).json({ error: 'Equipe não encontrada.' });
      return;
    }
    const actor = resolveMemberFromRequest(req, team);
    if (!actor || actor.role !== 'owner') {
      res.status(403).json({ error: 'Apenas o Owner pode gerar um novo código.' });
      return;
    }
    team.inviteCode = generateInviteCode();
    team.updatedAt = Date.now();
    const act = pushActivity(team, actor.id, actor.nick, actor.color, 'Gerou um novo código de convite');
    persistTeams();
    broadcastRoom(team.id, { type: 'collab:activity', entry: act });
    broadcastTeamUpdate(team);
    res.json({ ok: true, inviteCode: team.inviteCode, team: serializeTeam(team, actor.id) });
  });

  // ── Delete / close team (Owner only) ──
  router.delete('/teams/:teamId', (req: Request, res: Response) => {
    const teamId = safeTeamId(req.params.teamId);
    const team = teams.get(teamId);
    if (!team) {
      res.json({ ok: true });
      return;
    }
    const actor = resolveMemberFromRequest(req, team);
    if (!actor || actor.role !== 'owner') {
      res.status(403).json({ error: 'Apenas o Owner pode encerrar a equipe.' });
      return;
    }
    broadcastRoom(team.id, { type: 'collab:closed', message: `A equipe "${team.name}" foi encerrada por ${actor.nick}.` });
    const sockets = roomSockets.get(team.id);
    if (sockets) {
      for (const s of sockets) {
        try { s.ws.close(4004, 'closed'); } catch { /* ignore */ }
      }
      roomSockets.delete(team.id);
    }
    pendingSockets.delete(team.id);
    roomPresence.delete(team.id);
    roomLocks.delete(team.id);
    roomOpDedup.delete(team.id);
    objectLastWrite.delete(team.id);
    teams.delete(team.id);
    deleteSnapshotFile(team.id);
    persistTeams();
    res.json({ ok: true });
  });

  // ── Get authoritative team state & saved project snapshot ──
  router.get('/teams/:teamId/project', (req: Request, res: Response) => {
    const teamId = safeTeamId(req.params.teamId);
    const team = teams.get(teamId);
    if (!team) {
      res.status(404).json({ error: 'Equipe não encontrada.' });
      return;
    }
    const actor = resolveMemberFromRequest(req, team);
    if (!actor) {
      res.status(401).json({ error: 'Acesso restrito aos participantes da equipe.' });
      return;
    }
    const snapshot = loadSnapshot(team.id);
    res.json({
      ok: true,
      rev: team.rev,
      team: serializeTeam(team, actor.id),
      project: snapshot,
    });
  });

  // ── Safe server-authoritative save with revision conflict control ──
  router.post('/teams/:teamId/save', (req: Request, res: Response) => {
    const teamId = safeTeamId(req.params.teamId);
    const team = teams.get(teamId);
    if (!team) {
      res.status(404).json({ error: 'Equipe não encontrada.' });
      return;
    }
    const actor = resolveMemberFromRequest(req, team);
    if (!actor) {
      res.status(401).json({ error: 'Acesso não autorizado.' });
      return;
    }
    if (actor.role !== 'owner' && !actor.permissions.canSave) {
      res.status(403).json({ error: 'Você não tem permissão para salvar o projeto da equipe.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const project = body.project as Record<string, unknown> | undefined;
    const baseRev = typeof body.baseRev === 'number' ? body.baseRev : team.rev;
    if (!project || typeof project !== 'object' || Array.isArray(project)) {
      res.status(400).json({ error: 'Snapshot do projeto inválido.' });
      return;
    }
    if (body.force !== true && baseRev < team.rev) {
      // Soft conflict warning — server has newer collaborative edits
      res.status(409).json({
        error: 'Existem alterações mais recentes de outros participantes na nuvem. Sincronize antes de sobrescrever.',
        serverRev: team.rev,
      });
      return;
    }

    const now = Date.now();
    team.rev += 1;
    team.savedRev = team.rev;
    team.savedAt = now;
    team.savedByNick = actor.nick;
    team.projectName = sanitizeText(project.name, team.projectName, 64);
    team.engineMode = project.engineMode === '2d' ? '2d' : '3d';
    team.updatedAt = now;
    saveSnapshotImmediate(team.id, project);
    const act = pushActivity(team, actor.id, actor.nick, actor.color, 'Salvou o projeto com segurança na nuvem', team.projectName);
    persistTeams();

    broadcastRoom(team.id, {
      type: 'collab:saved',
      rev: team.rev,
      savedAt: now,
      savedByNick: actor.nick,
      activity: act,
    });
    broadcastTeamUpdate(team);
    res.json({ ok: true, rev: team.rev, savedAt: now, savedByNick: actor.nick });
  });

  return router;
}

export function attachCollabWebSocket(server: http.Server): WebSocketServer {
  loadTeamsOnce();
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });

  server.on('upgrade', (req, socket, head) => {
    try {
      const host = req.headers.host || 'localhost:3000';
      const url = new URL(req.url || '/', `http://${host}`);
      if (url.pathname !== '/ws/collab') return;
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } catch {
      socket.destroy();
    }
  });

  const heartbeat = setInterval(() => {
    for (const [teamId, sockets] of roomSockets.entries()) {
      for (const ctx of sockets) {
        if (!ctx.isAlive) {
          try { ctx.ws.terminate(); } catch { /* ignore */ }
          sockets.delete(ctx);
          getRoomPresence(teamId).delete(ctx.memberId);
          broadcastRoom(teamId, { type: 'presence:left', memberId: ctx.memberId });
          const team = teams.get(teamId);
          if (team) broadcastTeamUpdate(team);
          continue;
        }
        ctx.isAlive = false;
        try { ctx.ws.ping(); } catch { /* ignore */ }
      }
      // Also expire stale object locks
      const expired = pruneExpiredLocks(teamId);
      if (expired.length) {
        for (const lock of expired) {
          broadcastRoom(teamId, { type: 'lock:released', objectId: lock.objectId, memberId: lock.memberId });
        }
      }
    }
    for (const [, set] of pendingSockets.entries()) {
      for (const ps of set) {
        if (!ps.isAlive) {
          try { ps.ws.terminate(); } catch { /* ignore */ }
          set.delete(ps);
          continue;
        }
        ps.isAlive = false;
        try { ps.ws.ping(); } catch { /* ignore */ }
      }
    }
  }, 20_000);
  heartbeat.unref?.();

  wss.on('connection', (ws) => {
    let memberCtx: ClientSocketCtx | null = null;
    let pendingCtx: PendingSocketCtx | null = null;

    ws.on('pong', () => {
      if (memberCtx) memberCtx.isAlive = true;
      if (pendingCtx) pendingCtx.isAlive = true;
    });

    ws.on('message', (rawBuf) => {
      let msg: Record<string, unknown>;
      try {
        const text = typeof rawBuf === 'string' ? rawBuf : rawBuf.toString('utf8');
        msg = JSON.parse(text) as Record<string, unknown>;
        if (!msg || typeof msg !== 'object') return;
      } catch {
        return;
      }

      const type = String(msg.type ?? '');

      // ── Wait channel for pending join request approval ──
      if (type === 'auth:pending') {
        const token = typeof msg.token === 'string' ? msg.token : '';
        const claims = verifyToken(token);
        if (!claims || claims.kind !== 'request') {
          sendJson(ws, { type: 'error', message: 'Token de solicitação inválido.' });
          ws.close(4001, 'invalid');
          return;
        }
        const team = teams.get(claims.teamId);
        if (!team) {
          sendJson(ws, { type: 'collab:rejected', message: 'Equipe não encontrada.' });
          ws.close(4004, 'not_found');
          return;
        }
        const approved = team.members.find((m) => m.id === claims.memberId);
        if (approved) {
          const memberToken = signToken({ teamId: team.id, memberId: approved.id, kind: 'member' });
          sendJson(ws, {
            type: 'collab:approved',
            token: memberToken,
            memberId: approved.id,
            team: serializeTeam(team, approved.id),
            project: loadSnapshot(team.id),
          });
          return;
        }
        pendingCtx = { ws, teamId: team.id, requestId: claims.memberId, isAlive: true };
        getPendingSockets(team.id).add(pendingCtx);
        sendJson(ws, { type: 'pending:ok', teamId: team.id, requestId: claims.memberId });
        return;
      }

      // ── Main authenticated room handshake ──
      if (type === 'auth') {
        const token = typeof msg.token === 'string' ? msg.token : '';
        const claims = verifyToken(token);
        if (!claims || claims.kind !== 'member') {
          sendJson(ws, { type: 'error', code: 'INVALID_TOKEN', message: 'Token de colaboração inválido.' });
          ws.close(4001, 'unauthorized');
          return;
        }
        const team = teams.get(claims.teamId);
        if (!team) {
          sendJson(ws, { type: 'collab:closed', message: 'Equipe não existe mais.' });
          ws.close(4004, 'team_not_found');
          return;
        }
        const member = team.members.find((m) => m.id === claims.memberId);
        if (!member) {
          sendJson(ws, { type: 'collab:kicked', message: 'Você não faz mais parte desta equipe.' });
          ws.close(4003, 'removed');
          return;
        }

        // Update nick if caller sent an updated one
        if (typeof msg.nick === 'string' && msg.nick.trim()) {
          member.nick = sanitizeNick(msg.nick, member.nick);
          if (member.role === 'owner') team.ownerNick = member.nick;
        }
        member.lastSeenAt = Date.now();

        // Remove stale pending context if socket upgraded
        if (pendingCtx) {
          getPendingSockets(pendingCtx.teamId).delete(pendingCtx);
          pendingCtx = null;
        }

        // Detach previous context for same socket if re-authing
        if (memberCtx) {
          getRoomSockets(memberCtx.teamId).delete(memberCtx);
        }

        // Replace duplicate socket for same member if reconnecting cleanly
        const sockets = getRoomSockets(team.id);
        for (const existing of sockets) {
          if (existing.memberId === member.id && existing.ws !== ws) {
            try { existing.ws.close(4000, 'reconnected'); } catch { /* ignore */ }
            sockets.delete(existing);
          }
        }

        // Guard max simultaneous online connections
        if (sockets.size >= MAX_MEMBERS) {
          sendJson(ws, { type: 'error', code: 'ROOM_FULL', message: `Sala cheia (máximo ${MAX_MEMBERS} usuários simultâneos).` });
          ws.close(4008, 'room_full');
          return;
        }

        memberCtx = {
          ws,
          teamId: team.id,
          memberId: member.id,
          nick: member.nick,
          color: member.color,
          role: member.role,
          isAlive: true,
        };
        sockets.add(memberCtx);

        const presenceMap = getRoomPresence(team.id);
        const pres: CollabPresenceState = {
          memberId: member.id,
          nick: member.nick,
          color: member.color,
          role: member.role,
          online: true,
          selectedObjectIds: [],
          boneId: null,
          cursor3d: null,
          cursorScreen: null,
          cameraPos: null,
          cameraTarget: null,
          mode: 'object',
          tool: 'select',
          actionLabel: 'Conectado',
          updatedAt: Date.now(),
        };
        presenceMap.set(member.id, pres);

        const wantSnapshot = msg.includeSnapshot !== false;
        sendJson(ws, {
          type: 'init',
          memberId: member.id,
          rev: team.rev,
          team: serializeTeam(team, member.id),
          project: wantSnapshot ? loadSnapshot(team.id) : null,
          presences: Array.from(presenceMap.values()),
        });

        broadcastRoom(team.id, { type: 'presence:state', presence: pres }, member.id);
        broadcastTeamUpdate(team);
        persistTeams();
        return;
      }

      if (!memberCtx) {
        sendJson(ws, { type: 'error', message: 'Autentique-se antes de enviar eventos.' });
        return;
      }

      const team = teams.get(memberCtx.teamId);
      if (!team) {
        sendJson(ws, { type: 'collab:closed', message: 'Equipe encerrada.' });
        ws.close(4004, 'closed');
        return;
      }
      const member = team.members.find((m) => m.id === memberCtx!.memberId);
      if (!member) {
        sendJson(ws, { type: 'collab:kicked', message: 'Acesso revogado.' });
        ws.close(4003, 'removed');
        return;
      }

      member.lastSeenAt = Date.now();

      switch (type) {
        case 'ping':
          sendJson(ws, { type: 'pong', t: Date.now(), rev: team.rev });
          break;

        case 'presence:update': {
          const presenceMap = getRoomPresence(team.id);
          const cur = presenceMap.get(member.id) ?? {
            memberId: member.id,
            nick: member.nick,
            color: member.color,
            role: member.role,
            online: true,
            selectedObjectIds: [],
            updatedAt: Date.now(),
          };
          if (typeof msg.nick === 'string' && msg.nick.trim()) {
            const nextNick = sanitizeNick(msg.nick, member.nick);
            if (nextNick !== member.nick) {
              member.nick = nextNick;
              memberCtx.nick = nextNick;
              cur.nick = nextNick;
              if (member.role === 'owner') team.ownerNick = nextNick;
              broadcastTeamUpdate(team);
            }
          }
          if (Array.isArray(msg.selectedObjectIds)) {
            cur.selectedObjectIds = msg.selectedObjectIds
              .filter((id): id is string => typeof id === 'string')
              .slice(0, 40);
          }
          if (msg.boneId === null || typeof msg.boneId === 'string') cur.boneId = msg.boneId as string | null;
          if (msg.cursor3d === null) cur.cursor3d = null;
          else {
            const v = safeVec3(msg.cursor3d);
            if (v) cur.cursor3d = v;
          }
          if (msg.cursorScreen === null) cur.cursorScreen = null;
          else {
            const v2 = safeVec2Norm(msg.cursorScreen);
            if (v2) cur.cursorScreen = v2;
          }
          if (msg.cameraPos === null) cur.cameraPos = null;
          else {
            const v = safeVec3(msg.cameraPos);
            if (v) cur.cameraPos = v;
          }
          if (msg.cameraTarget === null) cur.cameraTarget = null;
          else {
            const v = safeVec3(msg.cameraTarget);
            if (v) cur.cameraTarget = v;
          }
          if (typeof msg.mode === 'string') cur.mode = sanitizeText(msg.mode, 'object', 24);
          if (typeof msg.tool === 'string') cur.tool = sanitizeText(msg.tool, 'select', 24);
          if (typeof msg.actionLabel === 'string') cur.actionLabel = sanitizeText(msg.actionLabel, '', 64);
          cur.online = true;
          cur.role = member.role;
          cur.color = member.color;
          cur.updatedAt = Date.now();
          presenceMap.set(member.id, cur);

          broadcastRoom(team.id, { type: 'presence:state', presence: cur }, member.id);
          break;
        }

        case 'lock:acquire': {
          const objectId = String(msg.objectId ?? '').trim();
          if (!objectId) return;
          if (member.role !== 'owner' && !member.permissions.canEdit) {
            sendJson(ws, { type: 'lock:denied', objectId, reason: 'Modo somente leitura.' });
            return;
          }
          pruneExpiredLocks(team.id);
          const locks = getRoomLocks(team.id);
          const existing = locks.get(objectId);
          if (existing && existing.memberId !== member.id) {
            sendJson(ws, { type: 'lock:denied', objectId, holder: existing });
            return;
          }
          const lock: ObjectLock = {
            objectId,
            memberId: member.id,
            nick: member.nick,
            color: member.color,
            expiresAt: Date.now() + LOCK_TTL_MS,
          };
          locks.set(objectId, lock);
          broadcastRoom(team.id, { type: 'lock:acquired', lock });
          break;
        }

        case 'lock:release': {
          const objectId = String(msg.objectId ?? '').trim();
          if (!objectId) return;
          const locks = getRoomLocks(team.id);
          const existing = locks.get(objectId);
          if (existing && existing.memberId === member.id) {
            locks.delete(objectId);
            broadcastRoom(team.id, { type: 'lock:released', objectId, memberId: member.id });
          }
          break;
        }

        case 'scene:op': {
          const op = (msg.op && typeof msg.op === 'object' ? msg.op : null) as Record<string, unknown> | null;
          if (!op) return;
          const opId = typeof op.opId === 'string' ? op.opId : '';
          const opKind = String(op.kind ?? '');

          // Server-side permission enforcement
          if (opKind === 'object:delete' || opKind === 'material:delete') {
            if (member.role !== 'owner' && !member.permissions.canDelete) {
              sendJson(ws, { type: 'op:reject', opId, reason: 'Sem permissão para excluir objetos.', rev: team.rev });
              return;
            }
          } else if (member.role !== 'owner' && !member.permissions.canEdit) {
            sendJson(ws, { type: 'op:reject', opId, reason: 'Você está no modo Visualizador (somente leitura).', rev: team.rev });
            return;
          }

          // Idempotency guard (handles reconnection retries & duplicate broadcasts)
          if (opId && !recordOpId(team.id, opId)) {
            sendJson(ws, { type: 'op:ack', opId, rev: team.rev, deduped: true });
            return;
          }

          // Conflict check against active edit locks
          const targetObjId =
            typeof op.objectId === 'string'
              ? op.objectId
              : typeof (op.object as Record<string, unknown> | undefined)?.id === 'string'
                ? String((op.object as Record<string, unknown>).id)
                : '';
          if (targetObjId) {
            pruneExpiredLocks(team.id);
            const lock = getRoomLocks(team.id).get(targetObjId);
            if (lock && lock.memberId !== member.id) {
              sendJson(ws, {
                type: 'op:reject',
                opId,
                reason: `Objeto em edição por ${lock.nick}.`,
                rev: team.rev,
                holder: lock,
              });
              return;
            }
          }

          let snap = loadSnapshot(team.id);
          if (!snap) {
            snap = { id: team.projectId, name: team.projectName, engineMode: team.engineMode, objects: [], materials: [], actions: [] };
          }
          const result = applySceneOpToSnapshot(snap, op, team.id);
          if (!result.applied) {
            sendJson(ws, { type: 'op:reject', opId, reason: result.reason || 'Operação rejeitada.', rev: team.rev });
            return;
          }

          team.rev += 1;
          team.updatedAt = Date.now();
          if (typeof snap.name === 'string' && snap.name.trim()) {
            team.projectName = sanitizeText(snap.name, team.projectName, 64);
          }
          if (snap.engineMode === '2d' || snap.engineMode === '3d') {
            team.engineMode = snap.engineMode;
          }

          if (opKind === 'project:sync') {
            saveSnapshotImmediate(team.id, snap);
          } else {
            scheduleSnapshotPersist(team.id);
          }

          sendJson(ws, { type: 'op:ack', opId, rev: team.rev });
          broadcastRoom(
            team.id,
            {
              type: 'scene:op',
              op,
              rev: team.rev,
              author: { memberId: member.id, nick: member.nick, color: member.color },
            },
            member.id,
          );

          if (result.actionLabel && opKind !== 'object:transform') {
            const act = pushActivity(team, member.id, member.nick, member.color, result.actionLabel);
            broadcastRoom(team.id, { type: 'collab:activity', entry: act });
          }
          break;
        }

        case 'activity:action': {
          const text = sanitizeText(msg.action, '', 80);
          if (!text) return;
          const act = pushActivity(team, member.id, member.nick, member.color, text, typeof msg.targetName === 'string' ? msg.targetName : undefined);
          broadcastRoom(team.id, { type: 'collab:activity', entry: act });
          break;
        }

        case 'resync': {
          const presenceMap = getRoomPresence(team.id);
          sendJson(ws, {
            type: 'init',
            memberId: member.id,
            rev: team.rev,
            team: serializeTeam(team, member.id),
            project: loadSnapshot(team.id),
            presences: Array.from(presenceMap.values()),
          });
          break;
        }

        default:
          break;
      }
    });

    ws.on('close', () => {
      if (pendingCtx) {
        getPendingSockets(pendingCtx.teamId).delete(pendingCtx);
        pendingCtx = null;
      }
      if (memberCtx) {
        const { teamId, memberId } = memberCtx;
        const sockets = roomSockets.get(teamId);
        if (sockets) sockets.delete(memberCtx);
        // Only mark offline if no other active socket for this member remains
        const stillConnected = sockets && Array.from(sockets).some((s) => s.memberId === memberId && s.ws.readyState === WebSocket.OPEN);
        if (!stillConnected) {
          getRoomPresence(teamId).delete(memberId);
          const locks = getRoomLocks(teamId);
          for (const [objId, lock] of locks.entries()) {
            if (lock.memberId === memberId) {
              locks.delete(objId);
              broadcastRoom(teamId, { type: 'lock:released', objectId: objId, memberId });
            }
          }
          broadcastRoom(teamId, { type: 'presence:left', memberId });
          const team = teams.get(teamId);
          if (team) broadcastTeamUpdate(team);
        }
        memberCtx = null;
      }
    });
  });

  return wss;
}
