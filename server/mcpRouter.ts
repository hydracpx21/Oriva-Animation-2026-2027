import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import express, { type Request, type Response, type Router } from 'express';
import { getAuthenticatedUser, type PublicUser } from './auth';

export type McpScope =
  | 'projects:read'
  | 'scene:read'
  | 'scene:write'
  | 'timeline:control'
  | 'audio:read'
  | 'physics:write'
  | 'style:write';

export type ExternalMcpPermission = McpScope | 'network:external';

export const ALL_MCP_SCOPES: McpScope[] = [
  'projects:read',
  'scene:read',
  'scene:write',
  'timeline:control',
  'audio:read',
  'physics:write',
  'style:write',
];

export const ALL_EXTERNAL_MCP_PERMISSIONS: ExternalMcpPermission[] = [
  'network:external',
  ...ALL_MCP_SCOPES,
];

export const DEFAULT_CONNECTION_SCOPES: McpScope[] = [
  'projects:read',
  'scene:read',
  'audio:read',
];

interface StoredMcpConnection {
  id: string;
  label: string;
  prefix: string;
  tokenHash: string;
  encryptedSecret?: EncryptedTokenPayload | null;
  ownerId: string;
  permissions: McpScope[];
  enabled: boolean;
  createdAt: number;
  expiresAt: number | null;
  lastUsedAt: number | null;
  requestCount: number;
}

export interface PublicMcpConnection {
  id: string;
  label: string;
  prefix: string;
  connectionUrl: string | null;
  linkAvailable: boolean;
  permissions: McpScope[];
  enabled: boolean;
  expired: boolean;
  createdAt: number;
  expiresAt: number | null;
  lastUsedAt: number | null;
  requestCount: number;
}

interface EncryptedTokenPayload {
  iv: string;
  tag: string;
  data: string;
}

interface StoredExternalMcpServer {
  id: string;
  ownerId: string;
  name: string;
  url: string;
  transport: 'http' | 'websocket';
  permissions: ExternalMcpPermission[];
  hasToken: boolean;
  tokenPrefix: string | null;
  encryptedToken?: EncryptedTokenPayload | null;
  authorizedAt: number | null;
  lastStatus: 'disconnected' | 'connected' | 'error';
  lastError: string | null;
  lastConnectedAt: number | null;
  serverInfo: { name?: string; version?: string } | null;
  tools: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>;
  createdAt: number;
}

export interface PublicExternalMcpServer {
  id: string;
  name: string;
  url: string;
  transport: 'http' | 'websocket';
  permissions: ExternalMcpPermission[];
  hasToken: boolean;
  tokenPrefix: string | null;
  tokenLoaded: boolean;
  authorizedAt: number | null;
  lastStatus: 'disconnected' | 'connected' | 'error';
  lastError: string | null;
  lastConnectedAt: number | null;
  serverInfo: { name?: string; version?: string } | null;
  tools: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>;
  createdAt: number;
}

interface McpAuditLog {
  id: string;
  time: number;
  ownerId: string;
  connectionId?: string;
  tokenLabel: string;
  method: string;
  tool?: string;
  status: 'ok' | 'denied' | 'error';
  detail: string;
}

interface McpSession {
  id: string;
  ownerId: string;
  connectionId: string;
  createdAt: number;
  lastActiveAt: number;
}

interface BridgeClient {
  id: string;
  ownerId: string;
  res: Response;
  connectedAt: number;
  heartbeatTimer: ReturnType<typeof setInterval>;
}

interface PendingBridgeCall {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  ownerId: string;
}

interface ExternalSessionState {
  sessionId: string | null;
  rpcId: number;
}

interface McpToolDef {
  name: string;
  description: string;
  permission: McpScope;
  liveOnly?: boolean;
  inputSchema: Record<string, unknown>;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const PROJECTS_DIR = path.resolve(DATA_DIR, 'projects');
const CONNECTIONS_FILE = path.resolve(DATA_DIR, 'mcp-connections.json');
const LEGACY_TOKENS_FILE = path.resolve(DATA_DIR, 'mcp-tokens.json');
const EXTERNAL_FILE = path.resolve(DATA_DIR, 'mcp-external.json');
const AUDIT_FILE = path.resolve(DATA_DIR, 'mcp-audit.json');
const PROJECT_FULL_CACHE_REL = '.orvia-cache/project.full.json';
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12h
const BRIDGE_TIMEOUT_MS = 12_000;
const EXTERNAL_TIMEOUT_MS = 12_000;
const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'];
const VALID_EXPIRY_DAYS = new Set([7, 30, 90]);

const MCP_SERVER_INFO = {
  name: 'ORVIA ENGINE MCP Server',
  version: '1.0.0',
};

const MCP_TOOLS: McpToolDef[] = [
  {
    name: 'orvia.list_projects',
    permission: 'projects:read',
    description: 'Lista os projetos reais (.orvia) salvos na conta do usuário.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'orvia.get_project_details',
    permission: 'scene:read',
    description: 'Retorna manifesto, objetos, materiais, ambiente e configurações de um projeto salvo.',
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string', description: 'ID do projeto .orvia (opcional: usa o mais recente).' } },
    },
  },
  {
    name: 'orvia.get_scene_summary',
    permission: 'scene:read',
    description: 'Retorna resumo da cena ativa (ou último projeto salvo se o editor estiver fechado).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'orvia.list_objects',
    permission: 'scene:read',
    description: 'Lista todos os objetos da cena com ID, nome, tipo, visibilidade e transformação.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'orvia.list_audio_clips',
    permission: 'audio:read',
    description: 'Lista clipes de áudio sincronizados no projeto.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'orvia.create_primitive',
    permission: 'scene:write',
    liveOnly: true,
    description: 'Cria uma primitiva 3D na cena aberta no editor (cube, sphere, cylinder, cone, torus, plane, capsule).',
    inputSchema: {
      type: 'object',
      properties: { kind: { type: 'string', default: 'cube' } },
      required: ['kind'],
    },
  },
  {
    name: 'orvia.create_light',
    permission: 'scene:write',
    liveOnly: true,
    description: 'Cria uma luz real na cena aberta (point, directional, spot, area, ambient).',
    inputSchema: {
      type: 'object',
      properties: { type: { type: 'string', enum: ['point', 'directional', 'spot', 'area', 'ambient'], default: 'point' } },
    },
  },
  {
    name: 'orvia.set_light',
    permission: 'scene:write',
    liveOnly: true,
    description: 'Ajusta propriedades de uma luz existente na cena aberta.',
    inputSchema: {
      type: 'object',
      properties: { objectId: { type: 'string' }, patch: { type: 'object' } },
      required: ['patch'],
    },
  },
  {
    name: 'orvia.create_camera',
    permission: 'scene:write',
    liveOnly: true,
    description: 'Cria uma câmera cinematográfica na cena aberta.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'orvia.delete_object',
    permission: 'scene:write',
    liveOnly: true,
    description: 'Exclui um objeto da cena aberta pelo ID, nome ou seleção atual.',
    inputSchema: {
      type: 'object',
      properties: { objectId: { type: 'string' } },
    },
  },
  {
    name: 'orvia.set_transform',
    permission: 'scene:write',
    liveOnly: true,
    description: 'Define posição, rotação (radianos) ou escala de um objeto na cena aberta.',
    inputSchema: {
      type: 'object',
      properties: {
        objectId: { type: 'string' },
        position: { type: 'array', items: { type: 'number' } },
        rotation: { type: 'array', items: { type: 'number' } },
        scale: { type: 'array', items: { type: 'number' } },
      },
      required: ['objectId'],
    },
  },
  {
    name: 'orvia.set_material',
    permission: 'scene:write',
    liveOnly: true,
    description: 'Ajusta propriedades PBR de um material (color, roughness, metallic, emissive, emissiveIntensity).',
    inputSchema: {
      type: 'object',
      properties: {
        materialId: { type: 'string' },
        color: { type: 'string' },
        roughness: { type: 'number' },
        metallic: { type: 'number' },
        emissive: { type: 'string' },
        emissiveIntensity: { type: 'number' },
      },
    },
  },
  {
    name: 'orvia.set_environment',
    permission: 'scene:write',
    liveOnly: true,
    description: 'Configura ambiente e iluminação global da cena aberta.',
    inputSchema: {
      type: 'object',
      properties: { patch: { type: 'object' } },
      required: ['patch'],
    },
  },
  {
    name: 'orvia.set_physics',
    permission: 'physics:write',
    liveOnly: true,
    description: 'Ativa/desativa simulação física ou ajusta gravidade, atrito e restituição.',
    inputSchema: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        gravity: { type: 'number' },
        friction: { type: 'number' },
        restitution: { type: 'number' },
      },
    },
  },
  {
    name: 'orvia.set_expression',
    permission: 'scene:write',
    liveOnly: true,
    description: 'Define peso de expressão facial (smile, frown, blink, jawOpen, browRaise, squint).',
    inputSchema: {
      type: 'object',
      properties: {
        objectId: { type: 'string' },
        expression: { type: 'string' },
        value: { type: 'number' },
      },
      required: ['objectId', 'expression', 'value'],
    },
  },
  {
    name: 'orvia.set_frame',
    permission: 'timeline:control',
    liveOnly: true,
    description: 'Move a agulha da timeline para um frame específico.',
    inputSchema: {
      type: 'object',
      properties: { frame: { type: 'number' } },
      required: ['frame'],
    },
  },
  {
    name: 'orvia.play_pause',
    permission: 'timeline:control',
    liveOnly: true,
    description: 'Controla o Play Mode real: play, pause, stop, restart ou toggle.',
    inputSchema: {
      type: 'object',
      properties: { action: { type: 'string', enum: ['play', 'pause', 'stop', 'restart', 'toggle'] } },
    },
  },
  {
    name: 'orvia.add_keyframe',
    permission: 'timeline:control',
    liveOnly: true,
    description: 'Grava keyframe de posição, rotação e escala para o objeto no frame atual.',
    inputSchema: {
      type: 'object',
      properties: {
        objectId: { type: 'string' },
        paths: { type: 'array', items: { type: 'string' } },
      },
      required: ['objectId'],
    },
  },
  {
    name: 'orvia.add_dialogue',
    permission: 'scene:write',
    liveOnly: true,
    description: 'Adiciona uma fala com visemas de Lip Sync gerados a partir do texto.',
    inputSchema: {
      type: 'object',
      properties: {
        speaker: { type: 'string' },
        text: { type: 'string' },
        startFrame: { type: 'number' },
        endFrame: { type: 'number' },
        characterId: { type: 'string' },
        emotion: { type: 'string' },
      },
      required: ['text'],
    },
  },
  {
    name: 'orvia.apply_lipsync',
    permission: 'timeline:control',
    liveOnly: true,
    description: 'Aplica os visemas de um diálogo como keyframes reais na ação ativa.',
    inputSchema: {
      type: 'object',
      properties: {
        dialogueId: { type: 'string' },
        intensity: { type: 'number' },
      },
      required: ['dialogueId'],
    },
  },
  {
    name: 'orvia.update_style',
    permission: 'style:write',
    liveOnly: true,
    description: 'Atualiza propriedades de estilo visual 2D/3D do projeto.',
    inputSchema: {
      type: 'object',
      properties: { patch: { type: 'object' } },
      required: ['patch'],
    },
  },
];

const sessions = new Map<string, McpSession>();
const bridgeClients = new Map<string, BridgeClient>();
const pendingBridgeCalls = new Map<string, PendingBridgeCall>();
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
const externalMemoryTokens = new Map<string, string>();
const externalSessions = new Map<string, ExternalSessionState>();
const connectionMemorySecrets = new Map<string, string>();

function getOptionalEncryptionKey(): Buffer | null {
  const raw = process.env['ORVIA_MCP_KEY']?.trim();
  if (!raw || raw.length < 16) return null;
  return crypto.createHash('sha256').update(raw).digest();
}

function encryptSecret(plaintext: string): EncryptedTokenPayload | null {
  const key = getOptionalEncryptionKey();
  if (!key) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: enc.toString('base64'),
  };
}

function decryptSecret(payload: EncryptedTokenPayload | null | undefined): string | null {
  if (!payload) return null;
  const key = getOptionalEncryptionKey();
  if (!key) return null;
  try {
    const iv = Buffer.from(payload.iv, 'base64');
    const tag = Buffer.from(payload.tag, 'base64');
    const data = Buffer.from(payload.data, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function resolveExternalToken(srv: StoredExternalMcpServer): string | null {
  const mem = externalMemoryTokens.get(srv.id);
  if (mem) return mem;
  if (srv.encryptedToken) {
    const dec = decryptSecret(srv.encryptedToken);
    if (dec) {
      externalMemoryTokens.set(srv.id, dec);
      return dec;
    }
  }
  return null;
}

function resolveConnectionSecret(conn: StoredMcpConnection): string | null {
  const mem = connectionMemorySecrets.get(conn.id);
  if (mem) return mem;
  if (conn.encryptedSecret) {
    const dec = decryptSecret(conn.encryptedSecret);
    if (dec) {
      connectionMemorySecrets.set(conn.id, dec);
      return dec;
    }
  }
  return null;
}

function checkRateLimit(key: string, max: number, windowMs: number): boolean {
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

function assertInside(baseDir: string, target: string): string {
  const resolved = path.resolve(target);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Caminho inválido.');
  }
  return resolved;
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    assertInside(DATA_DIR, filePath);
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath: string, prefix: string, data: unknown): void {
  assertInside(DATA_DIR, filePath);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpFile = assertInside(
    DATA_DIR,
    path.resolve(DATA_DIR, `${prefix}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`),
  );
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpFile, filePath);
  } catch (err) {
    try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch { /* ignore */ }
    throw err;
  }
}

function readConnections(): StoredMcpConnection[] {
  const parsed = readJsonSafe<{ connections?: unknown }>(CONNECTIONS_FILE, {});
  if (Array.isArray(parsed.connections)) {
    return parsed.connections as StoredMcpConnection[];
  }
  // One-time migration from legacy mcp-tokens.json if present (never auto-creates connections)
  if (fs.existsSync(LEGACY_TOKENS_FILE)) {
    const legacy = readJsonSafe<{ tokens?: unknown }>(LEGACY_TOKENS_FILE, {});
    if (Array.isArray(legacy.tokens) && legacy.tokens.length > 0) {
      const migrated: StoredMcpConnection[] = (legacy.tokens as Array<Record<string, unknown>>)
        .filter((t) => typeof t.id === 'string' && typeof t.tokenHash === 'string' && typeof t.ownerId === 'string')
        .map((t) => ({
          id: `mconn_${String(t.id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24)}`,
          label: typeof t.label === 'string' ? t.label : 'Conexão MCP',
          prefix: typeof t.prefix === 'string' ? t.prefix : 'orvia_mcp_…',
          tokenHash: String(t.tokenHash),
          ownerId: String(t.ownerId),
          permissions: sanitizeScopes(t.permissions),
          enabled: Boolean(t.enabled),
          createdAt: Number(t.createdAt) || Date.now(),
          expiresAt: null,
          lastUsedAt: typeof t.lastUsedAt === 'number' ? t.lastUsedAt : null,
          requestCount: Number(t.requestCount) || 0,
        }))
        .filter((c) => c.permissions.length > 0);
      writeConnections(migrated);
      return migrated;
    }
  }
  return [];
}

function writeConnections(connections: StoredMcpConnection[]): void {
  writeJsonAtomic(CONNECTIONS_FILE, 'mcp-connections', { connections });
}

function readExternalServers(): StoredExternalMcpServer[] {
  const parsed = readJsonSafe<{ servers?: unknown }>(EXTERNAL_FILE, {});
  return Array.isArray(parsed.servers) ? (parsed.servers as StoredExternalMcpServer[]) : [];
}

function writeExternalServers(servers: StoredExternalMcpServer[]): void {
  writeJsonAtomic(EXTERNAL_FILE, 'mcp-external', { servers });
}

function readAuditLogs(): McpAuditLog[] {
  const parsed = readJsonSafe<{ logs?: unknown }>(AUDIT_FILE, {});
  return Array.isArray(parsed.logs) ? (parsed.logs as McpAuditLog[]) : [];
}

function appendAudit(entry: Omit<McpAuditLog, 'id' | 'time'>): void {
  const logs = readAuditLogs();
  const next: McpAuditLog[] = [
    {
      id: `mcpa_${crypto.randomBytes(6).toString('hex')}`,
      time: Date.now(),
      ...entry,
      detail: String(entry.detail).slice(0, 600),
    },
    ...logs,
  ].slice(0, 150);
  writeJsonAtomic(AUDIT_FILE, 'mcp-audit', { logs: next });
}

function isExpired(conn: StoredMcpConnection): boolean {
  return conn.expiresAt !== null && conn.expiresAt <= Date.now();
}

function buildConnectionUrl(req: Request, connId: string, secret?: string | null): string {
  const base = `${resolvePublicBaseUrl(req)}/api/mcp/c/${encodeURIComponent(connId)}`;
  return secret ? `${base}/${encodeURIComponent(secret)}` : base;
}

function toPublicConnection(req: Request, c: StoredMcpConnection): PublicMcpConnection {
  const secret = resolveConnectionSecret(c);
  return {
    id: c.id,
    label: c.label,
    prefix: c.prefix,
    connectionUrl: secret ? buildConnectionUrl(req, c.id, secret) : null,
    linkAvailable: Boolean(secret),
    permissions: c.permissions,
    enabled: c.enabled,
    expired: isExpired(c),
    createdAt: c.createdAt,
    expiresAt: c.expiresAt,
    lastUsedAt: c.lastUsedAt,
    requestCount: c.requestCount,
  };
}

function toPublicExternal(srv: StoredExternalMcpServer): PublicExternalMcpServer {
  const hasSecretLoaded = !srv.hasToken || Boolean(externalMemoryTokens.get(srv.id) || (srv.encryptedToken && getOptionalEncryptionKey()));
  return {
    id: srv.id,
    name: srv.name,
    url: srv.url,
    transport: srv.transport,
    permissions: srv.permissions,
    hasToken: srv.hasToken,
    tokenPrefix: srv.tokenPrefix,
    tokenLoaded: hasSecretLoaded,
    authorizedAt: srv.authorizedAt,
    lastStatus: srv.lastStatus,
    lastError: srv.lastError,
    lastConnectedAt: srv.lastConnectedAt,
    serverInfo: srv.serverInfo,
    tools: srv.tools,
    createdAt: srv.createdAt,
  };
}

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function generateLinkSecret(): { raw: string; prefix: string; hash: string } {
  const raw = crypto.randomBytes(24).toString('base64url');
  return {
    raw,
    prefix: `…${raw.slice(-6)}`,
    hash: hashToken(raw),
  };
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  try {
    const a = Buffer.from(aHex, 'hex');
    const b = Buffer.from(bHex, 'hex');
    if (a.length === 0 || a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function sanitizeScopes(raw: unknown): McpScope[] {
  if (!Array.isArray(raw)) return [];
  const valid = new Set<string>(ALL_MCP_SCOPES);
  const out = new Set<McpScope>();
  for (const item of raw) {
    if (typeof item === 'string' && valid.has(item)) {
      out.add(item as McpScope);
    }
  }
  return Array.from(out);
}

function sanitizeExternalPermissions(raw: unknown): ExternalMcpPermission[] {
  if (!Array.isArray(raw)) return [];
  const valid = new Set<string>(ALL_EXTERNAL_MCP_PERMISSIONS);
  const out = new Set<ExternalMcpPermission>();
  for (const item of raw) {
    if (typeof item === 'string' && valid.has(item)) {
      out.add(item as ExternalMcpPermission);
    }
  }
  return Array.from(out);
}

function computeExpiryFromDays(days: unknown): number | null {
  if (days === null || days === undefined || days === 0 || days === 'never') return null;
  const n = Number(days);
  if (!VALID_EXPIRY_DAYS.has(n)) return null;
  return Date.now() + n * 24 * 60 * 60 * 1000;
}

function isValidProjectId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{3,80}$/.test(id);
}

function isValidConnectionId(id: string): boolean {
  return /^mconn_[a-zA-Z0-9_-]{8,48}$/.test(id);
}

function isValidCsrfOrigin(req: Request): boolean {
  if (req.headers['x-requested-with'] === 'Orvia') return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    const forwardedHost = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0].trim();
    if (!forwardedHost) return false;
    return parsed.host.toLowerCase() === forwardedHost.toLowerCase();
  } catch {
    return false;
  }
}

function resolvePublicBaseUrl(req: Request): string {
  const envAppUrl = process.env['APP_URL']?.trim();
  if (envAppUrl) {
    try {
      const parsed = new URL(envAppUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch { /* fall through to request headers */ }
  }
  const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim().toLowerCase();
  const proto = forwardedProto === 'https' || forwardedProto === 'http'
    ? forwardedProto
    : req.secure
      ? 'https'
      : 'http';
  const rawHost = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '127.0.0.1:3000').split(',')[0].trim();
  const host = /^[a-zA-Z0-9.:[\]-]{1,253}$/.test(rawHost) ? rawHost : '127.0.0.1:3000';
  return `${proto}://${host}`;
}

function extractBearer(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  return token.length > 0 ? token : null;
}

function isPrivateOrBlockedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (normalized.startsWith('::ffff:')) {
    return isPrivateOrBlockedIp(normalized.slice(7));
  }
  const version = net.isIP(normalized);
  if (version === 4) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (version === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // unique local
    if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) return true; // link-local
    if (normalized.startsWith('ff')) return true; // multicast
    return false;
  }
  return true;
}

async function assertSafeExternalUrl(rawUrl: string, transport: 'http' | 'websocket'): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('URL do servidor MCP inválida.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Não inclua usuário ou senha na URL. Use o campo Token Bearer.');
  }
  if (transport === 'http') {
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Para HTTP/Streamable HTTP, informe uma URL http:// ou https:// válida.');
    }
  } else {
    if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') {
      throw new Error('Para WebSocket, informe uma URL ws:// ou wss:// válida.');
    }
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === 'metadata.google.internal') {
    throw new Error('Endereços locais ou internos não são permitidos pelo servidor.');
  }
  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      throw new Error('Endereços IP privados ou de loopback não são permitidos.');
    }
    return parsed;
  }
  try {
    const records = await dns.lookup(host, { all: true });
    if (!records.length) {
      throw new Error('Não foi possível resolver o host do servidor MCP externo.');
    }
    for (const rec of records) {
      if (isPrivateOrBlockedIp(rec.address)) {
        throw new Error('O host do servidor MCP aponta para uma rede privada ou loopback não permitida.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('permitid')) throw err;
    throw new Error(`Falha ao resolver DNS de "${host}". Verifique o endereço informado.`);
  }
  return parsed;
}

function parseSseJsonRpc(text: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const normalized = text.replace(/\r\n/g, '\n');
  for (const block of normalized.split('\n\n')) {
    const dataLines = block
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart());
    if (!dataLines.length) continue;
    const joined = dataLines.join('\n').trim();
    if (!joined || joined === '[DONE]') continue;
    try {
      const parsed = JSON.parse(joined);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === 'object') out.push(item as Record<string, unknown>);
        }
      } else if (parsed && typeof parsed === 'object') {
        out.push(parsed as Record<string, unknown>);
      }
    } catch { /* ignore non-JSON control lines */ }
  }
  return out;
}

async function sendExternalJsonRpc(
  srv: StoredExternalMcpServer,
  rawToken: string | null,
  body: Record<string, unknown>,
  expectReply = true,
): Promise<{ reply: Record<string, unknown>; sessionId: string | null }> {
  const safeUrl = await assertSafeExternalUrl(srv.url, 'http');
  const state = externalSessions.get(srv.id) ?? { sessionId: null, rpcId: 1 };
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'User-Agent': 'ORVIA-ENGINE-MCP-Client/1.0',
  };
  if (rawToken) headers.Authorization = `Bearer ${rawToken}`;
  if (state.sessionId) headers['Mcp-Session-Id'] = state.sessionId;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EXTERNAL_TIMEOUT_MS);
  try {
    const res = await fetch(safeUrl.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: controller.signal,
    });
    if (res.status >= 300 && res.status < 400) {
      throw new Error(`O servidor MCP externo respondeu com redirecionamento (${res.status}), bloqueado por segurança. Informe a URL final direta.`);
    }
    const newSid = res.headers.get('mcp-session-id');
    if (newSid) {
      state.sessionId = newSid;
      externalSessions.set(srv.id, state);
    }
    if (!res.ok) {
      let detail = res.statusText || 'Erro HTTP';
      try {
        const errText = await res.text();
        if (errText) {
          try {
            const parsedErr = JSON.parse(errText) as { error?: string | { message?: string }; message?: string };
            detail = typeof parsedErr.error === 'string'
              ? parsedErr.error
              : parsedErr.error?.message || parsedErr.message || errText.slice(0, 200);
          } catch {
            detail = errText.slice(0, 200);
          }
        }
      } catch { /* ignore */ }
      if (res.status === 401 || res.status === 403) {
        throw new Error(`Autenticação rejeitada pelo servidor externo (HTTP ${res.status}): ${detail}`);
      }
      throw new Error(`Servidor externo respondeu HTTP ${res.status}: ${detail}`);
    }
    if (!expectReply || res.status === 202 || res.status === 204) {
      return { reply: { jsonrpc: '2.0', result: {} }, sessionId: newSid ?? state.sessionId };
    }
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/event-stream')) {
      const text = await res.text();
      const msgs = parseSseJsonRpc(text);
      const reqId = body.id;
      const matched = reqId !== undefined ? msgs.find((m) => m.id === reqId) : undefined;
      const picked = matched ?? msgs.find((m) => 'result' in m || 'error' in m) ?? msgs[0];
      if (!picked) throw new Error('O servidor respondeu SSE sem payload JSON-RPC válido.');
      return { reply: picked, sessionId: newSid ?? state.sessionId };
    }
    const rawText = await res.text();
    if (!rawText.trim()) return { reply: { jsonrpc: '2.0', result: {} }, sessionId: newSid ?? state.sessionId };
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    return { reply: parsed, sessionId: newSid ?? state.sessionId };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`Tempo limite (${Math.round(EXTERNAL_TIMEOUT_MS / 1000)}s) aguardando resposta do servidor MCP externo.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function closeExternalRemoteSession(srv: StoredExternalMcpServer, rawToken: string | null): Promise<void> {
  const state = externalSessions.get(srv.id);
  externalSessions.delete(srv.id);
  if (!state?.sessionId || srv.transport !== 'http') return;
  try {
    const safeUrl = await assertSafeExternalUrl(srv.url, 'http');
    const headers: Record<string, string> = { 'Mcp-Session-Id': state.sessionId };
    if (rawToken) headers.Authorization = `Bearer ${rawToken}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      await fetch(safeUrl.toString(), { method: 'DELETE', headers, redirect: 'manual', signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  } catch { /* best-effort remote session cleanup */ }
}

function authenticateConnectionRequest(
  rawKey: string | null,
  expectedConnId?: string,
): { ok: true; conn: StoredMcpConnection } | { ok: false; status: number; message: string } {
  if (!rawKey || rawKey.length < 24 || rawKey.length > 160 || !/^[a-zA-Z0-9_-]+$/.test(rawKey)) {
    return { ok: false, status: 401, message: 'Link de conexão MCP inválido ou incompleto.' };
  }
  const targetHash = hashToken(rawKey);
  const connections = readConnections();

  if (expectedConnId) {
    const target = connections.find((c) => c.id === expectedConnId);
    if (!target) {
      return { ok: false, status: 404, message: 'Conexão MCP não encontrada.' };
    }
    if (!timingSafeHexEqual(target.tokenHash, targetHash)) {
      appendAudit({
        ownerId: target.ownerId,
        connectionId: target.id,
        tokenLabel: target.label,
        method: 'auth/failed',
        status: 'denied',
        detail: 'Chave do link não corresponde a esta conexão.',
      });
      return { ok: false, status: 401, message: 'Link de conexão MCP inválido ou expirado.' };
    }
    if (!target.enabled) {
      return { ok: false, status: 403, message: 'Esta conexão MCP está desativada no painel.' };
    }
    if (isExpired(target)) {
      return { ok: false, status: 401, message: 'Este link MCP expirou. Gere um novo link no painel.' };
    }
    return { ok: true, conn: target };
  }

  for (const c of connections) {
    if (timingSafeHexEqual(c.tokenHash, targetHash)) {
      if (!c.enabled) {
        return { ok: false, status: 403, message: 'Esta conexão MCP está desativada no painel.' };
      }
      if (isExpired(c)) {
        return { ok: false, status: 401, message: 'Este link MCP expirou. Gere um novo link no painel.' };
      }
      return { ok: true, conn: c };
    }
  }
  return { ok: false, status: 401, message: 'Link de conexão MCP não reconhecido.' };
}

function recordConnectionUsage(connId: string): void {
  const connections = readConnections();
  const idx = connections.findIndex((c) => c.id === connId);
  if (idx < 0) return;
  connections[idx] = {
    ...connections[idx],
    lastUsedAt: Date.now(),
    requestCount: (connections[idx].requestCount || 0) + 1,
  };
  writeConnections(connections);
}

function listOwnerProjects(ownerId: string): Array<Record<string, unknown>> {
  if (!fs.existsSync(PROJECTS_DIR)) return [];
  const results: Array<Record<string, unknown>> = [];
  for (const entry of fs.readdirSync(PROJECTS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory() || !isValidProjectId(entry.name)) continue;
    const projectDir = assertInside(PROJECTS_DIR, path.resolve(PROJECTS_DIR, entry.name));
    const manifestPath = assertInside(projectDir, path.resolve(projectDir, 'Projeto.orvia'));
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
      const manifestOwner = typeof manifest.ownerId === 'string' ? manifest.ownerId : null;
      if (manifestOwner !== ownerId) continue;
      results.push({
        id: manifest.id ?? entry.name,
        name: manifest.name ?? entry.name,
        engineMode: manifest.engineMode ?? '3d',
        objectCount: manifest.objectCount ?? 0,
        createdAt: manifest.createdAt ?? 0,
        updatedAt: manifest.updatedAt ?? 0,
        mainScene: manifest.mainScene ?? 'Scenes/Principal.oscene',
      });
    } catch { /* skip malformed manifest */ }
  }
  results.sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
  return results;
}

function readOwnerProjectSnapshot(ownerId: string, projectId?: string): Record<string, unknown> | null {
  const list = listOwnerProjects(ownerId);
  if (!list.length) return null;
  const targetId = projectId && isValidProjectId(projectId)
    ? projectId
    : String(list[0].id ?? '');
  if (!targetId || !isValidProjectId(targetId)) return null;
  if (!list.some((p) => String(p.id) === targetId)) return null;
  const projectDir = assertInside(PROJECTS_DIR, path.resolve(PROJECTS_DIR, targetId));
  const fullPath = assertInside(projectDir, path.resolve(projectDir, PROJECT_FULL_CACHE_REL));
  if (!fs.existsSync(fullPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(fullPath, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function getActiveBridgeForOwner(ownerId: string): BridgeClient | null {
  let latest: BridgeClient | null = null;
  for (const client of bridgeClients.values()) {
    if (client.ownerId === ownerId) {
      if (!latest || client.connectedAt > latest.connectedAt) latest = client;
    }
  }
  return latest;
}

function countBridgesForOwner(ownerId: string): number {
  let n = 0;
  for (const client of bridgeClients.values()) {
    if (client.ownerId === ownerId) n += 1;
  }
  return n;
}

function dispatchToLiveBridge(
  conn: StoredMcpConnection,
  toolName: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const client = getActiveBridgeForOwner(conn.ownerId);
  if (!client) {
    return Promise.reject(new Error('Editor ORVIA ENGINE não está conectado ao bridge em tempo real. Abra o projeto no navegador para executar esta ação.'));
  }
  const callId = `call_${crypto.randomBytes(8).toString('hex')}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingBridgeCalls.delete(callId);
      reject(new Error('Tempo limite aguardando resposta do editor ORVIA ENGINE.'));
    }, BRIDGE_TIMEOUT_MS);
    pendingBridgeCalls.set(callId, { resolve, reject, timer, ownerId: conn.ownerId });
    try {
      // Forward the connection's granted permissions so the editor also enforces them (defense-in-depth).
      client.res.write(
        `event: tool_call\ndata: ${JSON.stringify({ callId, tool: toolName, args, permissions: conn.permissions })}\n\n`,
      );
    } catch {
      clearTimeout(timer);
      pendingBridgeCalls.delete(callId);
      bridgeClients.delete(client.id);
      reject(new Error('Conexão em tempo real com o editor foi encerrada.'));
    }
  });
}

function pruneSessions(): void {
  const now = Date.now();
  for (const [id, sess] of sessions.entries()) {
    if (now - sess.lastActiveAt > SESSION_TTL_MS) {
      sessions.delete(id);
    }
  }
}

function invalidateConnectionSessions(connectionId: string): void {
  for (const [sid, sess] of sessions.entries()) {
    if (sess.connectionId === connectionId) sessions.delete(sid);
  }
}

function getSessionFromHeader(req: Request, conn: StoredMcpConnection): { present: boolean; session: McpSession | null } {
  const raw = req.headers['mcp-session-id'];
  if (typeof raw !== 'string' || !raw.trim()) return { present: false, session: null };
  pruneSessions();
  const sess = sessions.get(raw.trim());
  if (!sess || sess.ownerId !== conn.ownerId || sess.connectionId !== conn.id) {
    return { present: true, session: null };
  }
  sess.lastActiveAt = Date.now();
  return { present: true, session: sess };
}

async function executeMcpToolCall(
  conn: StoredMcpConnection,
  toolName: string,
  args: Record<string, unknown>,
): Promise<{ isError: boolean; data: unknown }> {
  const def = MCP_TOOLS.find((t) => t.name === toolName);
  if (!def) {
    appendAudit({ ownerId: conn.ownerId, connectionId: conn.id, tokenLabel: conn.label, method: 'tools/call', tool: toolName, status: 'error', detail: 'Ferramenta desconhecida' });
    return { isError: true, data: { error: `Ferramenta desconhecida: "${toolName}".` } };
  }
  if (!conn.permissions.includes(def.permission)) {
    appendAudit({ ownerId: conn.ownerId, connectionId: conn.id, tokenLabel: conn.label, method: 'tools/call', tool: toolName, status: 'denied', detail: `Permissão ausente: ${def.permission}` });
    return { isError: true, data: { error: `Permissão "${def.permission}" negada para esta conexão.` } };
  }

  try {
    if (toolName === 'orvia.list_projects') {
      const projects = listOwnerProjects(conn.ownerId);
      appendAudit({ ownerId: conn.ownerId, connectionId: conn.id, tokenLabel: conn.label, method: 'tools/call', tool: toolName, status: 'ok', detail: `${projects.length} projeto(s)` });
      return { isError: false, data: { projects } };
    }

    if (toolName === 'orvia.get_project_details') {
      const projectId = typeof args.projectId === 'string' ? args.projectId : undefined;
      const snap = readOwnerProjectSnapshot(conn.ownerId, projectId);
      if (!snap) {
        return { isError: true, data: { error: 'Nenhum projeto salvo encontrado no disco para esta conta.' } };
      }
      const objects = Array.isArray(snap.objects) ? snap.objects : [];
      const materials = Array.isArray(snap.materials) ? snap.materials : [];
      const audioClips = Array.isArray(snap.audioClips) ? snap.audioClips : [];
      const data = {
        id: snap.id,
        name: snap.name,
        engineMode: snap.engineMode ?? '3d',
        render: snap.render ?? {},
        environment: snap.environment ?? {},
        physics: snap.physics ?? {},
        objectCount: objects.length,
        materialCount: materials.length,
        audioClipCount: audioClips.length,
        objects: objects.map((o: any) => ({
          id: o.id,
          name: o.name,
          kind: o.kind,
          visible: o.visible,
          transform: o.transform,
          godotClass: o.godotNode?.className ?? null,
        })),
        materials: materials.map((m: any) => ({
          id: m.id,
          name: m.name,
          color: m.color,
          roughness: m.roughness,
          metallic: m.metallic,
        })),
      };
      appendAudit({ ownerId: conn.ownerId, connectionId: conn.id, tokenLabel: conn.label, method: 'tools/call', tool: toolName, status: 'ok', detail: `Projeto "${String(snap.name ?? snap.id)}"` });
      return { isError: false, data };
    }

    const bridge = getActiveBridgeForOwner(conn.ownerId);
    if (!def.liveOnly && !bridge) {
      const snap = readOwnerProjectSnapshot(conn.ownerId);
      if (!snap) {
        return { isError: true, data: { error: 'Nenhum projeto aberto ou salvo encontrado.' } };
      }
      if (toolName === 'orvia.get_scene_summary') {
        const data = {
          source: 'saved_disk_snapshot',
          id: snap.id,
          name: snap.name,
          engineMode: snap.engineMode ?? '3d',
          fps: (snap.render as any)?.fps ?? 24,
          objectCount: Array.isArray(snap.objects) ? snap.objects.length : 0,
          materialCount: Array.isArray(snap.materials) ? snap.materials.length : 0,
          audioClipCount: Array.isArray(snap.audioClips) ? snap.audioClips.length : 0,
          dialogueCount: Array.isArray(snap.dialogues) ? snap.dialogues.length : 0,
          environmentBackground: (snap.environment as any)?.background ?? null,
        };
        appendAudit({ ownerId: conn.ownerId, connectionId: conn.id, tokenLabel: conn.label, method: 'tools/call', tool: toolName, status: 'ok', detail: 'Lido do snapshot salvo' });
        return { isError: false, data };
      }
      if (toolName === 'orvia.list_objects') {
        const objs = Array.isArray(snap.objects) ? snap.objects : [];
        const data = {
          source: 'saved_disk_snapshot',
          objects: objs.map((o: any) => ({
            id: o.id,
            name: o.name,
            kind: o.kind,
            visible: o.visible,
            position: o.transform?.position ?? [0, 0, 0],
            rotation: o.transform?.rotation ?? [0, 0, 0],
            scale: o.transform?.scale ?? [1, 1, 1],
            hasSkin: Boolean(o.skin),
          })),
        };
        appendAudit({ ownerId: conn.ownerId, connectionId: conn.id, tokenLabel: conn.label, method: 'tools/call', tool: toolName, status: 'ok', detail: `${objs.length} objeto(s) do disco` });
        return { isError: false, data };
      }
      if (toolName === 'orvia.list_audio_clips') {
        const clips = Array.isArray(snap.audioClips) ? snap.audioClips : [];
        const data = {
          source: 'saved_disk_snapshot',
          clips: clips.map((c: any) => ({
            id: c.id,
            name: c.name,
            category: c.category,
            startFrame: c.startFrame,
            duration: c.duration,
            volume: c.volume,
            muted: c.muted,
          })),
        };
        appendAudit({ ownerId: conn.ownerId, connectionId: conn.id, tokenLabel: conn.label, method: 'tools/call', tool: toolName, status: 'ok', detail: `${clips.length} clipe(s) do disco` });
        return { isError: false, data };
      }
    }

    const result = await dispatchToLiveBridge(conn, toolName, args);
    appendAudit({ ownerId: conn.ownerId, connectionId: conn.id, tokenLabel: conn.label, method: 'tools/call', tool: toolName, status: 'ok', detail: 'Executado no editor ao vivo' });
    return { isError: false, data: result };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro ao executar ferramenta MCP.';
    appendAudit({ ownerId: conn.ownerId, connectionId: conn.id, tokenLabel: conn.label, method: 'tools/call', tool: toolName, status: 'error', detail: msg });
    return { isError: true, data: { error: msg } };
  }
}

async function handleJsonRpcMessage(
  msg: Record<string, unknown>,
  conn: StoredMcpConnection,
  req: Request,
): Promise<{ response: Record<string, unknown> | null; sessionId?: string; httpStatus?: number }> {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return {
      response: {
        jsonrpc: '2.0',
        id: msg?.id ?? null,
        error: { code: -32600, message: 'Requisição JSON-RPC 2.0 inválida.' },
      },
    };
  }

  const id = msg.id;
  const method = msg.method;
  const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Record<string, unknown>;

  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return { response: null };
  }

  if (method === 'ping') {
    return { response: { jsonrpc: '2.0', id, result: {} } };
  }

  if (method === 'initialize') {
    pruneSessions();
    const requestedVersion = typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-03-26';
    const negotiated = SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVersion)
      ? requestedVersion
      : '2025-03-26';
    const sessionId = `orvia_sess_${crypto.randomBytes(16).toString('base64url')}`;
    const now = Date.now();
    sessions.set(sessionId, {
      id: sessionId,
      ownerId: conn.ownerId,
      connectionId: conn.id,
      createdAt: now,
      lastActiveAt: now,
    });
    appendAudit({
      ownerId: conn.ownerId,
      connectionId: conn.id,
      tokenLabel: conn.label,
      method: 'initialize',
      status: 'ok',
      detail: `Sessão criada (${negotiated})`,
    });
    return {
      sessionId,
      response: {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: negotiated,
          capabilities: {
            tools: { listChanged: false },
            resources: { listChanged: false },
          },
          serverInfo: MCP_SERVER_INFO,
        },
      },
    };
  }

  const sessCheck = getSessionFromHeader(req, conn);
  if (sessCheck.present && !sessCheck.session) {
    return {
      httpStatus: 404,
      response: {
        jsonrpc: '2.0',
        id: id ?? null,
        error: { code: -32004, message: 'Sessão MCP inválida ou expirada. Execute initialize novamente.' },
      },
    };
  }

  if (method === 'tools/list') {
    const visibleTools = MCP_TOOLS.filter((t) => conn.permissions.includes(t.permission)).map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    }));
    appendAudit({
      ownerId: conn.ownerId,
      connectionId: conn.id,
      tokenLabel: conn.label,
      method: 'tools/list',
      status: 'ok',
      detail: `${visibleTools.length} ferramenta(s) autorizada(s)`,
    });
    return {
      response: {
        jsonrpc: '2.0',
        id,
        result: { tools: visibleTools },
      },
    };
  }

  if (method === 'tools/call') {
    const toolName = typeof params.name === 'string' ? params.name : '';
    const args = (params.arguments && typeof params.arguments === 'object'
      ? params.arguments
      : {}) as Record<string, unknown>;
    const outcome = await executeMcpToolCall(conn, toolName, args);
    return {
      response: {
        jsonrpc: '2.0',
        id,
        result: {
          isError: outcome.isError,
          content: [{ type: 'text', text: JSON.stringify(outcome.data) }],
        },
      },
    };
  }

  if (method === 'resources/list') {
    if (!conn.permissions.includes('projects:read') && !conn.permissions.includes('scene:read')) {
      return {
        response: { jsonrpc: '2.0', id, result: { resources: [] } },
      };
    }
    const projects = listOwnerProjects(conn.ownerId);
    return {
      response: {
        jsonrpc: '2.0',
        id,
        result: {
          resources: projects.map((p) => ({
            uri: `orvia://projects/${String(p.id)}`,
            name: String(p.name),
            description: `Projeto ORVIA ENGINE (${String(p.engineMode).toUpperCase()}, ${String(p.objectCount)} objetos)`,
            mimeType: 'application/json',
          })),
        },
      },
    };
  }

  if (method === 'resources/read') {
    if (!conn.permissions.includes('scene:read')) {
      return {
        response: {
          jsonrpc: '2.0',
          id,
          error: { code: -32003, message: 'Permissão "scene:read" negada para ler recursos.' },
        },
      };
    }
    const uri = typeof params.uri === 'string' ? params.uri : '';
    const m = /^orvia:\/\/projects\/([a-zA-Z0-9_-]{3,80})$/.exec(uri);
    if (!m) {
      return {
        response: {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'URI de recurso inválida.' },
        },
      };
    }
    const snap = readOwnerProjectSnapshot(conn.ownerId, m[1]);
    if (!snap) {
      return {
        response: {
          jsonrpc: '2.0',
          id,
          error: { code: -32004, message: 'Projeto não encontrado.' },
        },
      };
    }
    return {
      response: {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [
            {
              uri,
              mimeType: 'application/json',
              text: JSON.stringify(snap),
            },
          ],
        },
      },
    };
  }

  if (id === undefined) {
    return { response: null };
  }

  return {
    response: {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Método MCP não suportado: "${method}".` },
    },
  };
}

function applyExternalMcpCorsHeaders(req: Request, res: Response): void {
  const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  if (reqOrigin) {
    try {
      const parsed = new URL(reqOrigin);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        res.setHeader('Access-Control-Allow-Origin', parsed.origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
      }
    } catch { /* ignore malformed origin */ }
  }
}

async function handleMcpPost(
  req: Request,
  res: Response,
  expectedConnId?: string,
  pathSecret?: string,
): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  applyExternalMcpCorsHeaders(req, res);

  const rateKey = `mcp:${req.ip || 'remote'}:${expectedConnId ?? 'root'}`;
  if (!checkRateLimit(rateKey, 120, 60_000)) {
    res.status(429).json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32005, message: 'Limite de requisições excedido. Aguarde um minuto.' },
    });
    return;
  }

  const suppliedKey = pathSecret ?? extractBearer(req);
  const auth = authenticateConnectionRequest(suppliedKey, expectedConnId);
  if (!auth.ok) {
    res.status(auth.status).json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32001, message: auth.message },
    });
    return;
  }

  const conn = auth.conn;
  recordConnectionUsage(conn.id);
  const body = req.body;

  if (Array.isArray(body)) {
    const replies: Array<Record<string, unknown>> = [];
    let newSessionId: string | undefined;
    let statusCode = 200;
    for (const item of body) {
      const out = await handleJsonRpcMessage(item as Record<string, unknown>, conn, req);
      if (out.sessionId) newSessionId = out.sessionId;
      if (out.httpStatus) statusCode = out.httpStatus;
      if (out.response) replies.push(out.response);
    }
    if (newSessionId) res.setHeader('Mcp-Session-Id', newSessionId);
    if (!replies.length) {
      res.status(202).end();
      return;
    }
    res.status(statusCode).json(replies);
    return;
  }

  if (!body || typeof body !== 'object') {
    res.status(400).json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Corpo JSON inválido.' },
    });
    return;
  }

  const out = await handleJsonRpcMessage(body as Record<string, unknown>, conn, req);
  if (out.sessionId) res.setHeader('Mcp-Session-Id', out.sessionId);
  if (!out.response) {
    res.status(202).end();
    return;
  }
  res.status(out.httpStatus ?? 200).json(out.response);
}

function handleMcpGet(
  req: Request,
  res: Response,
  expectedConnId?: string,
  pathSecret?: string,
): void {
  res.setHeader('Cache-Control', 'no-store');
  applyExternalMcpCorsHeaders(req, res);

  const suppliedKey = pathSecret ?? extractBearer(req);
  const auth = authenticateConnectionRequest(suppliedKey, expectedConnId);
  if (!auth.ok) {
    res.status(auth.status).json({
      error: auth.message,
      protocol: 'mcp',
    });
    return;
  }

  const conn = auth.conn;
  const accept = String(req.headers.accept ?? '');
  if (accept.includes('text/event-stream')) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(': orvia-mcp-connected\n\n');
    const keepAlive = setInterval(() => {
      try {
        res.write(`: keepalive ${Date.now()}\n\n`);
      } catch {
        clearInterval(keepAlive);
      }
    }, 25_000);
    const cleanup = () => clearInterval(keepAlive);
    req.on('close', cleanup);
    res.on('error', cleanup);
    return;
  }

  res.json({
    protocol: 'mcp',
    protocolVersion: '2025-03-26',
    serverInfo: MCP_SERVER_INFO,
    transport: 'streamable-http',
    connectionId: conn.id,
    authenticatedAs: conn.label,
    permissions: conn.permissions,
    editorBridgeConnected: countBridgesForOwner(conn.ownerId) > 0,
    toolsCount: MCP_TOOLS.filter((t) => conn.permissions.includes(t.permission)).length,
  });
}

function handleMcpDelete(
  req: Request,
  res: Response,
  expectedConnId?: string,
  pathSecret?: string,
): void {
  applyExternalMcpCorsHeaders(req, res);
  const suppliedKey = pathSecret ?? extractBearer(req);
  const auth = authenticateConnectionRequest(suppliedKey, expectedConnId);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.message });
    return;
  }
  const sessCheck = getSessionFromHeader(req, auth.conn);
  if (sessCheck.session) sessions.delete(sessCheck.session.id);
  res.status(204).end();
}

function handleMcpOptions(req: Request, res: Response): void {
  applyExternalMcpCorsHeaders(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept, Mcp-Session-Id');
  res.setHeader('Access-Control-Max-Age', '600');
  res.status(204).end();
}

function requireStudioUser(req: Request, res: Response): PublicUser | null {
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Sessão necessária. Entre na sua conta ORVIA ENGINE para gerenciar conexões MCP.' });
    return null;
  }
  return user;
}

export function createMcpRouter(): Router {
  const router = express.Router();
  router.use(express.json({ limit: '4mb' }));

  // ── Per-Connection Direct Capability-Link MCP Streamable HTTP Endpoints (/api/mcp/c/:connId/:linkKey) ──
  router.options('/c/:connId/:linkKey', handleMcpOptions);
  router.post('/c/:connId/:linkKey', (req: Request, res: Response) => {
    const connId = String(req.params.connId ?? '');
    const linkKey = String(req.params.linkKey ?? '');
    if (!isValidConnectionId(connId)) {
      res.status(404).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32004, message: 'Link de conexão MCP inválido.' },
      });
      return;
    }
    void handleMcpPost(req, res, connId, linkKey);
  });
  router.get('/c/:connId/:linkKey', (req: Request, res: Response) => {
    const connId = String(req.params.connId ?? '');
    const linkKey = String(req.params.linkKey ?? '');
    if (!isValidConnectionId(connId)) {
      res.status(404).json({ error: 'Link de conexão MCP inválido.' });
      return;
    }
    handleMcpGet(req, res, connId, linkKey);
  });
  router.delete('/c/:connId/:linkKey', (req: Request, res: Response) => {
    const connId = String(req.params.connId ?? '');
    const linkKey = String(req.params.linkKey ?? '');
    if (!isValidConnectionId(connId)) {
      res.status(404).json({ error: 'Link de conexão MCP inválido.' });
      return;
    }
    handleMcpDelete(req, res, connId, linkKey);
  });

  // Legacy /c/:connId without secret key in path (rejects unauthenticated access)
  router.options('/c/:connId', handleMcpOptions);
  router.post('/c/:connId', (req: Request, res: Response) => {
    const connId = String(req.params.connId ?? '');
    if (!isValidConnectionId(connId)) {
      res.status(404).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32004, message: 'ID de conexão MCP inválido.' },
      });
      return;
    }
    void handleMcpPost(req, res, connId);
  });
  router.get('/c/:connId', (req: Request, res: Response) => {
    const connId = String(req.params.connId ?? '');
    if (!isValidConnectionId(connId)) {
      res.status(404).json({ error: 'ID de conexão MCP inválido.' });
      return;
    }
    handleMcpGet(req, res, connId);
  });
  router.delete('/c/:connId', (req: Request, res: Response) => {
    const connId = String(req.params.connId ?? '');
    if (!isValidConnectionId(connId)) {
      res.status(404).json({ error: 'ID de conexão MCP inválido.' });
      return;
    }
    handleMcpDelete(req, res, connId);
  });

  // Root /api/mcp (never public without valid secret key)
  router.options('/', handleMcpOptions);
  router.post('/', (req: Request, res: Response) => void handleMcpPost(req, res));
  router.get('/', (req: Request, res: Response) => handleMcpGet(req, res));
  router.delete('/', (req: Request, res: Response) => handleMcpDelete(req, res));

  // ── Studio Management Routes: Inbound Connections (created from scratch) ──
  router.get('/config', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = requireStudioUser(req, res);
    if (!user) return;
    const connections = readConnections()
      .filter((c) => c.ownerId === user.id)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((c) => toPublicConnection(req, c));
    const logs = readAuditLogs()
      .filter((l) => l.ownerId === user.id)
      .slice(0, 50);
    pruneSessions();
    const activeSessions = Array.from(sessions.values()).filter(
      (s) => s.ownerId === user.id,
    ).length;

    // Never expose a default/predefined endpointUrl or placeholder token when no connection exists.
    res.json({
      protocolVersion: '2025-03-26',
      supportedVersions: SUPPORTED_PROTOCOL_VERSIONS,
      serverInfo: MCP_SERVER_INFO,
      bridgeConnected: countBridgesForOwner(user.id) > 0,
      bridgeConnections: countBridgesForOwner(user.id),
      activeSessions,
      connections,
      logs,
      tools: MCP_TOOLS.map(({ name, description, permission, liveOnly }) => ({
        name,
        description,
        permission,
        liveOnly: Boolean(liveOnly),
      })),
    });
  });

  router.post('/connections', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const user = requireStudioUser(req, res);
    if (!user) return;
    if (!checkRateLimit(`mcp-conn:${user.id}`, 30, 60_000)) {
      res.status(429).json({ error: 'Muitas criações de conexão. Aguarde um instante.' });
      return;
    }

    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
    if (label.length < 2 || label.length > 60) {
      res.status(400).json({ error: 'Informe um nome entre 2 e 60 caracteres para a conexão.' });
      return;
    }
    const permissions = sanitizeScopes(req.body?.permissions);
    if (!permissions.length) {
      res.status(400).json({ error: 'Selecione pelo menos uma permissão para esta conexão.' });
      return;
    }

    const expiresAt = computeExpiryFromDays(req.body?.expiresInDays);
    const { raw, prefix, hash } = generateLinkSecret();
    const id = `mconn_${crypto.randomBytes(10).toString('hex')}`;
    const stored: StoredMcpConnection = {
      id,
      label,
      prefix,
      tokenHash: hash,
      encryptedSecret: encryptSecret(raw),
      ownerId: user.id,
      permissions,
      enabled: true,
      createdAt: Date.now(),
      expiresAt,
      lastUsedAt: null,
      requestCount: 0,
    };

    const connections = readConnections();
    connections.push(stored);
    writeConnections(connections);
    connectionMemorySecrets.set(id, raw);

    const connectionUrl = buildConnectionUrl(req, stored.id, raw);
    appendAudit({
      ownerId: user.id,
      connectionId: stored.id,
      tokenLabel: stored.label,
      method: 'connection/created',
      status: 'ok',
      detail: `Link MCP criado · Permissões: ${permissions.join(', ')}${expiresAt ? ` · Expira em ${new Date(expiresAt).toLocaleDateString('pt-BR')}` : ''}`,
    });

    res.status(201).json({
      connectionUrl,
      connection: toPublicConnection(req, stored),
    });
  });

  router.patch('/connections/:id', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const user = requireStudioUser(req, res);
    if (!user) return;

    const id = String(req.params.id ?? '');
    const connections = readConnections();
    const idx = connections.findIndex((c) => c.id === id && c.ownerId === user.id);
    if (idx < 0) {
      res.status(404).json({ error: 'Conexão não encontrada.' });
      return;
    }

    const cur = connections[idx];
    const nextLabel = typeof req.body?.label === 'string' && req.body.label.trim().length >= 2 && req.body.label.trim().length <= 60
      ? req.body.label.trim()
      : cur.label;
    const nextEnabled = typeof req.body?.enabled === 'boolean' ? req.body.enabled : cur.enabled;
    const nextPerms = req.body?.permissions !== undefined ? sanitizeScopes(req.body.permissions) : cur.permissions;
    const nextExpiry = req.body?.expiresInDays !== undefined
      ? computeExpiryFromDays(req.body.expiresInDays)
      : cur.expiresAt;

    if (!nextPerms.length) {
      res.status(400).json({ error: 'A conexão precisa manter pelo menos uma permissão ativa.' });
      return;
    }

    connections[idx] = {
      ...cur,
      label: nextLabel,
      enabled: nextEnabled,
      permissions: nextPerms,
      expiresAt: nextExpiry,
    };
    writeConnections(connections);
    if (!nextEnabled) invalidateConnectionSessions(id);

    appendAudit({
      ownerId: user.id,
      connectionId: id,
      tokenLabel: nextLabel,
      method: 'connection/updated',
      status: 'ok',
      detail: `${nextEnabled ? 'Ativa' : 'Desativada'} · ${nextPerms.length} permissão(ões)`,
    });
    res.json({ connection: toPublicConnection(req, connections[idx]) });
  });

  router.post('/connections/:id/rotate', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const user = requireStudioUser(req, res);
    if (!user) return;

    const id = String(req.params.id ?? '');
    const connections = readConnections();
    const idx = connections.findIndex((c) => c.id === id && c.ownerId === user.id);
    if (idx < 0) {
      res.status(404).json({ error: 'Conexão não encontrada.' });
      return;
    }

    const { raw, prefix, hash } = generateLinkSecret();
    const expiresAt = req.body?.expiresInDays !== undefined
      ? computeExpiryFromDays(req.body.expiresInDays)
      : connections[idx].expiresAt && connections[idx].expiresAt <= Date.now()
        ? null
        : connections[idx].expiresAt;

    connections[idx] = {
      ...connections[idx],
      prefix,
      tokenHash: hash,
      encryptedSecret: encryptSecret(raw),
      expiresAt,
      enabled: true,
    };
    writeConnections(connections);
    connectionMemorySecrets.set(id, raw);
    invalidateConnectionSessions(id);

    const connectionUrl = buildConnectionUrl(req, id, raw);
    appendAudit({
      ownerId: user.id,
      connectionId: id,
      tokenLabel: connections[idx].label,
      method: 'connection/rotated',
      status: 'ok',
      detail: 'Novo link gerado; link anterior invalidado imediatamente.',
    });

    res.json({
      connectionUrl,
      connection: toPublicConnection(req, connections[idx]),
    });
  });

  router.delete('/connections/:id', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const user = requireStudioUser(req, res);
    if (!user) return;

    const id = String(req.params.id ?? '');
    const connections = readConnections();
    const target = connections.find((c) => c.id === id && c.ownerId === user.id);
    if (!target) {
      res.status(404).json({ error: 'Conexão não encontrada.' });
      return;
    }

    writeConnections(connections.filter((c) => !(c.id === id && c.ownerId === user.id)));
    connectionMemorySecrets.delete(id);
    invalidateConnectionSessions(id);
    appendAudit({
      ownerId: user.id,
      connectionId: id,
      tokenLabel: target.label,
      method: 'connection/revoked',
      status: 'ok',
      detail: 'Conexão excluída, link revogado e sessões encerradas.',
    });
    res.json({ ok: true });
  });

  router.delete('/logs', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const user = requireStudioUser(req, res);
    if (!user) return;
    const logs = readAuditLogs().filter((l) => l.ownerId !== user.id);
    writeJsonAtomic(AUDIT_FILE, 'mcp-audit', { logs });
    res.json({ ok: true });
  });

  // ── External MCP Server Proxy Routes (real HTTP/JSON-RPC from server, CORS-free, SSRF-safe) ──
  router.get('/external', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = requireStudioUser(req, res);
    if (!user) return;
    const servers = readExternalServers()
      .filter((s) => s.ownerId === user.id)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(toPublicExternal);
    res.json({ servers, encryptionConfigured: Boolean(getOptionalEncryptionKey()) });
  });

  router.post('/external', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const user = requireStudioUser(req, res);
    if (!user) return;

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const transport: 'http' | 'websocket' = req.body?.transport === 'websocket' ? 'websocket' : 'http';
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const permissions = sanitizeExternalPermissions(req.body?.permissions);

    if (name.length < 2 || name.length > 60) {
      res.status(400).json({ error: 'Informe um nome entre 2 e 60 caracteres.' });
      return;
    }
    if (!rawUrl) {
      res.status(400).json({ error: 'Informe a URL do servidor MCP externo.' });
      return;
    }

    try {
      await assertSafeExternalUrl(rawUrl, transport);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'URL inválida.' });
      return;
    }

    const id = `mext_${crypto.randomBytes(10).toString('hex')}`;
    const hasToken = rawToken.length > 0;
    if (hasToken) externalMemoryTokens.set(id, rawToken);

    const record: StoredExternalMcpServer = {
      id,
      ownerId: user.id,
      name,
      url: rawUrl,
      transport,
      permissions: permissions.includes('network:external') ? permissions : ['network:external', ...permissions],
      hasToken,
      tokenPrefix: hasToken ? `${rawToken.slice(0, 8)}…` : null,
      encryptedToken: hasToken ? encryptSecret(rawToken) : null,
      authorizedAt: null,
      lastStatus: 'disconnected',
      lastError: null,
      lastConnectedAt: null,
      serverInfo: null,
      tools: [],
      createdAt: Date.now(),
    };

    const servers = readExternalServers();
    servers.push(record);
    writeExternalServers(servers);
    appendAudit({
      ownerId: user.id,
      tokenLabel: record.name,
      method: 'external/created',
      status: 'ok',
      detail: `${transport.toUpperCase()} · ${new URL(rawUrl).origin}`,
    });

    res.status(201).json({ server: toPublicExternal(record) });
  });

  router.patch('/external/:id', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const user = requireStudioUser(req, res);
    if (!user) return;

    const id = String(req.params.id ?? '');
    const servers = readExternalServers();
    const idx = servers.findIndex((s) => s.id === id && s.ownerId === user.id);
    if (idx < 0) {
      res.status(404).json({ error: 'Servidor externo não encontrado.' });
      return;
    }

    const cur = servers[idx];
    const nextUrl = typeof req.body?.url === 'string' && req.body.url.trim() ? req.body.url.trim() : cur.url;
    const nextTransport: 'http' | 'websocket' =
      req.body?.transport === 'websocket' || req.body?.transport === 'http' ? req.body.transport : cur.transport;
    if (nextUrl !== cur.url || nextTransport !== cur.transport) {
      try {
        await assertSafeExternalUrl(nextUrl, nextTransport);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'URL inválida.' });
        return;
      }
    }

    const nextName = typeof req.body?.name === 'string' && req.body.name.trim().length >= 2 && req.body.name.trim().length <= 60
      ? req.body.name.trim()
      : cur.name;
    const nextPerms = req.body?.permissions !== undefined ? sanitizeExternalPermissions(req.body.permissions) : cur.permissions;

    let hasToken = cur.hasToken;
    let tokenPrefix = cur.tokenPrefix;
    let encryptedToken = cur.encryptedToken ?? null;
    if (typeof req.body?.token === 'string') {
      const tok = req.body.token.trim();
      if (tok) {
        externalMemoryTokens.set(id, tok);
        hasToken = true;
        tokenPrefix = `${tok.slice(0, 8)}…`;
        encryptedToken = encryptSecret(tok);
      } else {
        externalMemoryTokens.delete(id);
        hasToken = false;
        tokenPrefix = null;
        encryptedToken = null;
      }
    }

    servers[idx] = {
      ...cur,
      name: nextName,
      url: nextUrl,
      transport: nextTransport,
      permissions: nextPerms,
      hasToken,
      tokenPrefix,
      encryptedToken,
    };
    writeExternalServers(servers);
    res.json({ server: toPublicExternal(servers[idx]) });
  });

  router.post('/external/:id/connect', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const user = requireStudioUser(req, res);
    if (!user) return;
    if (!checkRateLimit(`mcp-ext-conn:${user.id}`, 20, 60_000)) {
      res.status(429).json({ error: 'Muitas tentativas de conexão. Aguarde um instante.' });
      return;
    }

    const id = String(req.params.id ?? '');
    const servers = readExternalServers();
    const idx = servers.findIndex((s) => s.id === id && s.ownerId === user.id);
    if (idx < 0) {
      res.status(404).json({ error: 'Servidor externo não encontrado.' });
      return;
    }

    const srv = servers[idx];
    const permissions = req.body?.permissions !== undefined
      ? sanitizeExternalPermissions(req.body.permissions)
      : srv.permissions;
    if (!permissions.includes('network:external')) {
      res.status(400).json({ error: 'A permissão de conexão externa (network:external) é obrigatória.' });
      return;
    }

    let rawToken = resolveExternalToken(srv);
    if (typeof req.body?.token === 'string' && req.body.token.trim()) {
      rawToken = req.body.token.trim();
      externalMemoryTokens.set(srv.id, rawToken);
      srv.hasToken = true;
      srv.tokenPrefix = `${rawToken.slice(0, 8)}…`;
      srv.encryptedToken = encryptSecret(rawToken);
    }

    if (srv.transport === 'websocket') {
      res.status(400).json({
        error: 'Conexão proxy via servidor suporta Streamable HTTP / SSE (http/https). Para WebSocket, utilize conexão direta no cliente.',
      });
      return;
    }

    const started = performance.now();
    try {
      await closeExternalRemoteSession(srv, rawToken);
      externalSessions.set(srv.id, { sessionId: null, rpcId: 1 });

      const initOut = await sendExternalJsonRpc(srv, rawToken, {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: { tools: {} },
          clientInfo: { name: 'ORVIA ENGINE', version: '1.0.0' },
        },
      });
      if (initOut.reply.error) {
        const errMsg = (initOut.reply.error as { message?: string }).message || 'Erro no initialize do servidor externo.';
        throw new Error(errMsg);
      }

      // Send initialized notification (best effort per MCP spec)
      try {
        await sendExternalJsonRpc(
          srv,
          rawToken,
          { jsonrpc: '2.0', method: 'notifications/initialized' },
          false,
        );
      } catch { /* ignore notification rejection */ }

      const listOut = await sendExternalJsonRpc(srv, rawToken, {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
        params: {},
      });
      if (listOut.reply.error) {
        const errMsg = (listOut.reply.error as { message?: string }).message || 'Erro em tools/list do servidor externo.';
        throw new Error(errMsg);
      }

      const initResult = (initOut.reply.result ?? {}) as Record<string, unknown>;
      const listResult = (listOut.reply.result ?? {}) as Record<string, unknown>;
      const tools = Array.isArray(listResult.tools)
        ? (listResult.tools as Array<Record<string, unknown>>)
            .filter((t) => typeof t?.name === 'string')
            .map((t) => ({
              name: String(t.name),
              description: typeof t.description === 'string' ? t.description : undefined,
              inputSchema: t.inputSchema && typeof t.inputSchema === 'object' ? (t.inputSchema as Record<string, unknown>) : undefined,
            }))
        : [];

      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      const updated: StoredExternalMcpServer = {
        ...srv,
        permissions,
        authorizedAt: Date.now(),
        lastStatus: 'connected',
        lastError: null,
        lastConnectedAt: Date.now(),
        serverInfo: (initResult.serverInfo && typeof initResult.serverInfo === 'object')
          ? (initResult.serverInfo as { name?: string; version?: string })
          : null,
        tools,
      };
      servers[idx] = updated;
      writeExternalServers(servers);
      appendAudit({
        ownerId: user.id,
        tokenLabel: updated.name,
        method: 'external/connected',
        status: 'ok',
        detail: `${tools.length} ferramenta(s) · ${latencyMs}ms`,
      });
      res.json({
        ok: true,
        latencyMs,
        protocolVersion: typeof initResult.protocolVersion === 'string' ? initResult.protocolVersion : '2025-03-26',
        server: toPublicExternal(updated),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao conectar ao servidor MCP externo.';
      servers[idx] = {
        ...srv,
        permissions,
        lastStatus: 'error',
        lastError: msg,
      };
      writeExternalServers(servers);
      appendAudit({
        ownerId: user.id,
        tokenLabel: srv.name,
        method: 'external/connect_error',
        status: 'error',
        detail: msg,
      });
      res.status(502).json({
        ok: false,
        error: msg,
        server: toPublicExternal(servers[idx]),
      });
    }
  });

  router.post('/external/:id/disconnect', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const user = requireStudioUser(req, res);
    if (!user) return;
    const id = String(req.params.id ?? '');
    const servers = readExternalServers();
    const idx = servers.findIndex((s) => s.id === id && s.ownerId === user.id);
    if (idx < 0) {
      res.status(404).json({ error: 'Servidor externo não encontrado.' });
      return;
    }
    await closeExternalRemoteSession(servers[idx], resolveExternalToken(servers[idx]));
    servers[idx] = {
      ...servers[idx],
      lastStatus: 'disconnected',
      lastError: null,
    };
    writeExternalServers(servers);
    res.json({ ok: true, server: toPublicExternal(servers[idx]) });
  });

  router.post('/external/:id/call', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const user = requireStudioUser(req, res);
    if (!user) return;
    if (!checkRateLimit(`mcp-ext-call:${user.id}`, 60, 60_000)) {
      res.status(429).json({ error: 'Limite de chamadas externas excedido. Aguarde um instante.' });
      return;
    }

    const id = String(req.params.id ?? '');
    const servers = readExternalServers();
    const srv = servers.find((s) => s.id === id && s.ownerId === user.id);
    if (!srv) {
      res.status(404).json({ error: 'Servidor externo não encontrado.' });
      return;
    }
    if (!srv.authorizedAt || !srv.permissions.includes('network:external')) {
      res.status(403).json({ error: 'Autorize e conecte este servidor antes de executar ferramentas.' });
      return;
    }
    const toolName = typeof req.body?.tool === 'string' ? req.body.tool.trim() : '';
    const args = req.body?.arguments && typeof req.body.arguments === 'object' ? (req.body.arguments as Record<string, unknown>) : {};
    if (!toolName) {
      res.status(400).json({ error: 'Informe o nome da ferramenta MCP.' });
      return;
    }

    const rawToken = resolveExternalToken(srv);
    if (srv.hasToken && !rawToken) {
      res.status(401).json({
        error: 'Token Bearer não está carregado em memória após reinício do servidor. Reconecte informando o token.',
      });
      return;
    }

    const state = externalSessions.get(srv.id) ?? { sessionId: null, rpcId: 3 };
    const rpcId = state.rpcId++;
    externalSessions.set(srv.id, state);

    try {
      const out = await sendExternalJsonRpc(srv, rawToken, {
        jsonrpc: '2.0',
        id: rpcId,
        method: 'tools/call',
        params: { name: toolName, arguments: args },
      });
      if (out.reply.error) {
        const msg = (out.reply.error as { message?: string }).message || 'Erro retornado pelo servidor MCP externo.';
        appendAudit({ ownerId: user.id, tokenLabel: srv.name, method: 'external/call', tool: toolName, status: 'error', detail: msg });
        res.status(502).json({ ok: false, error: msg });
        return;
      }
      appendAudit({ ownerId: user.id, tokenLabel: srv.name, method: 'external/call', tool: toolName, status: 'ok', detail: 'Chamada executada com sucesso' });
      res.json({ ok: true, result: out.reply.result ?? {} });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao executar ferramenta no servidor MCP externo.';
      appendAudit({ ownerId: user.id, tokenLabel: srv.name, method: 'external/call', tool: toolName, status: 'error', detail: msg });
      res.status(502).json({ ok: false, error: msg });
    }
  });

  router.delete('/external/:id', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const user = requireStudioUser(req, res);
    if (!user) return;

    const id = String(req.params.id ?? '');
    const servers = readExternalServers();
    const target = servers.find((s) => s.id === id && s.ownerId === user.id);
    if (!target) {
      res.status(404).json({ error: 'Servidor externo não encontrado.' });
      return;
    }

    await closeExternalRemoteSession(target, resolveExternalToken(target));
    externalMemoryTokens.delete(id);
    writeExternalServers(servers.filter((s) => !(s.id === id && s.ownerId === user.id)));
    appendAudit({
      ownerId: user.id,
      tokenLabel: target.name,
      method: 'external/removed',
      status: 'ok',
      detail: 'Servidor externo removido e credenciais limpas.',
    });
    res.json({ ok: true });
  });

  // ── Live Studio Editor SSE Bridge (connects authenticated browser editor to /api/mcp/c/:connId) ──
  router.get('/events', (req: Request, res: Response) => {
    const user = requireStudioUser(req, res);
    if (!user) return;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const clientId = `br_${crypto.randomBytes(8).toString('hex')}`;
    const heartbeatTimer = setInterval(() => {
      try {
        res.write(`event: ping\ndata: ${Date.now()}\n\n`);
      } catch {
        clearInterval(heartbeatTimer);
        bridgeClients.delete(clientId);
      }
    }, 20_000);

    bridgeClients.set(clientId, {
      id: clientId,
      ownerId: user.id,
      res,
      connectedAt: Date.now(),
      heartbeatTimer,
    });
    res.write(`event: ready\ndata: ${JSON.stringify({ clientId, connected: true })}\n\n`);

    const cleanup = () => {
      clearInterval(heartbeatTimer);
      bridgeClients.delete(clientId);
    };
    req.on('close', cleanup);
    res.on('error', cleanup);
  });

  router.post('/bridge-result', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const user = requireStudioUser(req, res);
    if (!user) return;

    const callId = typeof req.body?.callId === 'string' ? req.body.callId : '';
    const pending = pendingBridgeCalls.get(callId);
    if (!pending || pending.ownerId !== user.id) {
      res.status(404).json({ error: 'Chamada não encontrada ou expirada.' });
      return;
    }
    clearTimeout(pending.timer);
    pendingBridgeCalls.delete(callId);

    if (req.body?.error) {
      pending.reject(new Error(String(req.body.error)));
    } else {
      pending.resolve(req.body?.result ?? {});
    }
    res.json({ ok: true });
  });

  return router;
}
