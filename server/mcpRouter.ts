import crypto from 'node:crypto';
import fs from 'node:fs';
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

export const ALL_MCP_SCOPES: McpScope[] = [
  'projects:read',
  'scene:read',
  'scene:write',
  'timeline:control',
  'audio:read',
  'physics:write',
  'style:write',
];

export const DEFAULT_TOKEN_SCOPES: McpScope[] = [
  'projects:read',
  'scene:read',
  'audio:read',
];

interface StoredMcpToken {
  id: string;
  label: string;
  prefix: string;
  tokenHash: string;
  ownerId: string;
  permissions: McpScope[];
  enabled: boolean;
  createdAt: number;
  lastUsedAt: number | null;
  requestCount: number;
}

export interface PublicMcpToken {
  id: string;
  label: string;
  prefix: string;
  permissions: McpScope[];
  enabled: boolean;
  createdAt: number;
  lastUsedAt: number | null;
  requestCount: number;
}

interface McpAuditLog {
  id: string;
  time: number;
  ownerId: string;
  tokenLabel: string;
  method: string;
  tool?: string;
  status: 'ok' | 'denied' | 'error';
  detail: string;
}

interface McpSession {
  id: string;
  ownerId: string;
  tokenId: string;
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

interface McpToolDef {
  name: string;
  description: string;
  permission: McpScope;
  liveOnly?: boolean;
  inputSchema: Record<string, unknown>;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const PROJECTS_DIR = path.resolve(DATA_DIR, 'projects');
const TOKENS_FILE = path.resolve(DATA_DIR, 'mcp-tokens.json');
const AUDIT_FILE = path.resolve(DATA_DIR, 'mcp-audit.json');
const PROJECT_FULL_CACHE_REL = '.orvia-cache/project.full.json';
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12h
const BRIDGE_TIMEOUT_MS = 12_000;
const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'];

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

function readTokens(): StoredMcpToken[] {
  const parsed = readJsonSafe<{ tokens?: unknown }>(TOKENS_FILE, {});
  return Array.isArray(parsed.tokens) ? (parsed.tokens as StoredMcpToken[]) : [];
}

function writeTokens(tokens: StoredMcpToken[]): void {
  writeJsonAtomic(TOKENS_FILE, 'mcp-tokens', { tokens });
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
  ].slice(0, 120);
  writeJsonAtomic(AUDIT_FILE, 'mcp-audit', { logs: next });
}

function toPublicToken(t: StoredMcpToken): PublicMcpToken {
  return {
    id: t.id,
    label: t.label,
    prefix: t.prefix,
    permissions: t.permissions,
    enabled: t.enabled,
    createdAt: t.createdAt,
    lastUsedAt: t.lastUsedAt,
    requestCount: t.requestCount,
  };
}

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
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

function isValidProjectId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{3,80}$/.test(id);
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

function authenticateMcpToken(rawToken: string | null): StoredMcpToken | null {
  if (!rawToken || !rawToken.startsWith('orvia_mcp_') || rawToken.length < 24) return null;
  const targetHash = hashToken(rawToken);
  const tokens = readTokens();
  for (const t of tokens) {
    if (timingSafeHexEqual(t.tokenHash, targetHash)) {
      return t.enabled ? t : null;
    }
  }
  return null;
}

function recordTokenUsage(tokenId: string): void {
  const tokens = readTokens();
  const idx = tokens.findIndex((t) => t.id === tokenId);
  if (idx < 0) return;
  tokens[idx] = {
    ...tokens[idx],
    lastUsedAt: Date.now(),
    requestCount: (tokens[idx].requestCount || 0) + 1,
  };
  writeTokens(tokens);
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

function dispatchToLiveBridge(ownerId: string, toolName: string, args: Record<string, unknown>): Promise<unknown> {
  const client = getActiveBridgeForOwner(ownerId);
  if (!client) {
    return Promise.reject(new Error('Editor ORVIA ENGINE não está conectado ao bridge em tempo real. Abra o projeto no navegador para executar esta ação.'));
  }
  const callId = `call_${crypto.randomBytes(8).toString('hex')}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingBridgeCalls.delete(callId);
      reject(new Error('Tempo limite aguardando resposta do editor ORVIA ENGINE.'));
    }, BRIDGE_TIMEOUT_MS);
    pendingBridgeCalls.set(callId, { resolve, reject, timer, ownerId });
    try {
      client.res.write(`event: tool_call\ndata: ${JSON.stringify({ callId, tool: toolName, args })}\n\n`);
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

function getSessionFromHeader(req: Request, token: StoredMcpToken): McpSession | null {
  const sid = req.headers['mcp-session-id'];
  if (typeof sid !== 'string' || !sid.trim()) return null;
  const sess = sessions.get(sid.trim());
  if (!sess || sess.ownerId !== token.ownerId || sess.tokenId !== token.id) return null;
  sess.lastActiveAt = Date.now();
  return sess;
}

async function executeMcpToolCall(
  token: StoredMcpToken,
  toolName: string,
  args: Record<string, unknown>,
): Promise<{ isError: boolean; data: unknown }> {
  const def = MCP_TOOLS.find((t) => t.name === toolName);
  if (!def) {
    appendAudit({ ownerId: token.ownerId, tokenLabel: token.label, method: 'tools/call', tool: toolName, status: 'error', detail: 'Ferramenta desconhecida' });
    return { isError: true, data: { error: `Ferramenta desconhecida: "${toolName}".` } };
  }
  if (!token.permissions.includes(def.permission)) {
    appendAudit({ ownerId: token.ownerId, tokenLabel: token.label, method: 'tools/call', tool: toolName, status: 'denied', detail: `Permissão ausente: ${def.permission}` });
    return { isError: true, data: { error: `Permissão "${def.permission}" negada para este token.` } };
  }

  try {
    // 1. Server-native tool: list projects
    if (toolName === 'orvia.list_projects') {
      const projects = listOwnerProjects(token.ownerId);
      appendAudit({ ownerId: token.ownerId, tokenLabel: token.label, method: 'tools/call', tool: toolName, status: 'ok', detail: `${projects.length} projeto(s)` });
      return { isError: false, data: { projects } };
    }

    // 2. Server-native tool: full project details from disk
    if (toolName === 'orvia.get_project_details') {
      const projectId = typeof args.projectId === 'string' ? args.projectId : undefined;
      const snap = readOwnerProjectSnapshot(token.ownerId, projectId);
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
      appendAudit({ ownerId: token.ownerId, tokenLabel: token.label, method: 'tools/call', tool: toolName, status: 'ok', detail: `Projeto "${String(snap.name ?? snap.id)}"` });
      return { isError: false, data };
    }

    // 3. Hybrid read tools: prefer live editor bridge, fall back to saved disk snapshot
    const bridge = getActiveBridgeForOwner(token.ownerId);
    if (!def.liveOnly && !bridge) {
      const snap = readOwnerProjectSnapshot(token.ownerId);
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
        appendAudit({ ownerId: token.ownerId, tokenLabel: token.label, method: 'tools/call', tool: toolName, status: 'ok', detail: 'Lido do snapshot salvo' });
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
        appendAudit({ ownerId: token.ownerId, tokenLabel: token.label, method: 'tools/call', tool: toolName, status: 'ok', detail: `${objs.length} objeto(s) do disco` });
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
        appendAudit({ ownerId: token.ownerId, tokenLabel: token.label, method: 'tools/call', tool: toolName, status: 'ok', detail: `${clips.length} clipe(s) do disco` });
        return { isError: false, data };
      }
    }

    // 4. Live execution through the open Studio editor SSE bridge
    const result = await dispatchToLiveBridge(token.ownerId, toolName, args);
    appendAudit({ ownerId: token.ownerId, tokenLabel: token.label, method: 'tools/call', tool: toolName, status: 'ok', detail: 'Executado no editor ao vivo' });
    return { isError: false, data: result };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro ao executar ferramenta MCP.';
    appendAudit({ ownerId: token.ownerId, tokenLabel: token.label, method: 'tools/call', tool: toolName, status: 'error', detail: msg });
    return { isError: true, data: { error: msg } };
  }
}

async function handleJsonRpcMessage(
  msg: Record<string, unknown>,
  token: StoredMcpToken,
  req: Request,
): Promise<{ response: Record<string, unknown> | null; sessionId?: string }> {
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
      ownerId: token.ownerId,
      tokenId: token.id,
      createdAt: now,
      lastActiveAt: now,
    });
    appendAudit({
      ownerId: token.ownerId,
      tokenLabel: token.label,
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

  // Keep session timestamp fresh when provided
  getSessionFromHeader(req, token);

  if (method === 'tools/list') {
    const visibleTools = MCP_TOOLS.filter((t) => token.permissions.includes(t.permission)).map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    }));
    appendAudit({
      ownerId: token.ownerId,
      tokenLabel: token.label,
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
    const outcome = await executeMcpToolCall(token, toolName, args);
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
    if (!token.permissions.includes('projects:read') && !token.permissions.includes('scene:read')) {
      return {
        response: { jsonrpc: '2.0', id, result: { resources: [] } },
      };
    }
    const projects = listOwnerProjects(token.ownerId);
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
    if (!token.permissions.includes('scene:read')) {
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
    const snap = readOwnerProjectSnapshot(token.ownerId, m[1]);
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

function requireStudioUser(req: Request, res: Response): PublicUser | null {
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Sessão necessária. Entre na sua conta ORVIA ENGINE para gerenciar o MCP.' });
    return null;
  }
  return user;
}

export function createMcpRouter(): Router {
  const router = express.Router();
  router.use(express.json({ limit: '4mb' }));

  // ── CORS preflight strictly for the public Bearer-authenticated MCP endpoint ──
  router.options('/', (req: Request, res: Response) => {
    const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    if (reqOrigin) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept, Mcp-Session-Id');
    res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
    res.setHeader('Access-Control-Max-Age', '600');
    res.status(204).end();
  });

  // ── Official External MCP Streamable HTTP Endpoint (/api/mcp) ──
  router.post('/', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    if (reqOrigin) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
    }

    const rateKey = `mcp:${req.ip || 'remote'}`;
    if (!checkRateLimit(rateKey, 120, 60_000)) {
      res.status(429).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32005, message: 'Limite de requisições excedido. Aguarde um minuto.' },
      });
      return;
    }

    const token = authenticateMcpToken(extractBearer(req));
    if (!token) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="ORVIA ENGINE MCP"');
      res.status(401).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: 'Autenticação necessária. Envie Authorization: Bearer <seu_token_orvia_mcp>.' },
      });
      return;
    }

    recordTokenUsage(token.id);
    const body = req.body;

    if (Array.isArray(body)) {
      const replies: Array<Record<string, unknown>> = [];
      let newSessionId: string | undefined;
      for (const item of body) {
        const out = await handleJsonRpcMessage(item as Record<string, unknown>, token, req);
        if (out.sessionId) newSessionId = out.sessionId;
        if (out.response) replies.push(out.response);
      }
      if (newSessionId) res.setHeader('Mcp-Session-Id', newSessionId);
      if (!replies.length) {
        res.status(202).end();
        return;
      }
      res.json(replies);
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

    const out = await handleJsonRpcMessage(body as Record<string, unknown>, token, req);
    if (out.sessionId) res.setHeader('Mcp-Session-Id', out.sessionId);
    if (!out.response) {
      res.status(202).end();
      return;
    }
    res.json(out.response);
  });

  // ── GET /api/mcp (SSE stream for compatible MCP clients, or JSON metadata) ──
  router.get('/', (req: Request, res: Response) => {
    const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    if (reqOrigin) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Cache-Control', 'no-store');

    const token = authenticateMcpToken(extractBearer(req));
    if (!token) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="ORVIA ENGINE MCP"');
      res.status(401).json({
        error: 'Autenticação Bearer obrigatória para acessar o endpoint MCP da ORVIA ENGINE.',
        protocol: 'mcp',
        authType: 'bearer',
      });
      return;
    }

    const accept = String(req.headers.accept ?? '');
    if (accept.includes('text/event-stream')) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
      res.write(`: orvia-mcp-connected\n\n`);
      const keepAlive = setInterval(() => {
        try {
          res.write(`: keepalive ${Date.now()}\n\n`);
        } catch {
          clearInterval(keepAlive);
        }
      }, 25_000);
      req.on('close', () => clearInterval(keepAlive));
      return;
    }

    res.json({
      protocol: 'mcp',
      protocolVersion: '2025-03-26',
      serverInfo: MCP_SERVER_INFO,
      transport: 'streamable-http',
      endpoint: `${resolvePublicBaseUrl(req)}/api/mcp`,
      authenticatedAs: token.label,
      permissions: token.permissions,
      editorBridgeConnected: countBridgesForOwner(token.ownerId) > 0,
      toolsCount: MCP_TOOLS.filter((t) => token.permissions.includes(t.permission)).length,
    });
  });

  // ── DELETE /api/mcp (Session termination) ──
  router.delete('/', (req: Request, res: Response) => {
    const token = authenticateMcpToken(extractBearer(req));
    if (!token) {
      res.status(401).json({ error: 'Token inválido.' });
      return;
    }
    const sess = getSessionFromHeader(req, token);
    if (sess) sessions.delete(sess.id);
    res.status(204).end();
  });

  // ── Studio Management Routes (require logged-in Studio user) ──
  router.get('/config', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = requireStudioUser(req, res);
    if (!user) return;
    const tokens = readTokens()
      .filter((t) => t.ownerId === user.id)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(toPublicToken);
    const logs = readAuditLogs()
      .filter((l) => l.ownerId === user.id)
      .slice(0, 40);
    const activeSessions = Array.from(sessions.values()).filter(
      (s) => s.ownerId === user.id && Date.now() - s.lastActiveAt <= SESSION_TTL_MS,
    ).length;

    res.json({
      endpointUrl: `${resolvePublicBaseUrl(req)}/api/mcp`,
      protocolVersion: '2025-03-26',
      supportedVersions: SUPPORTED_PROTOCOL_VERSIONS,
      serverInfo: MCP_SERVER_INFO,
      bridgeConnected: countBridgesForOwner(user.id) > 0,
      bridgeConnections: countBridgesForOwner(user.id),
      activeSessions,
      tokens,
      logs,
      tools: MCP_TOOLS.map(({ name, description, permission, liveOnly }) => ({
        name,
        description,
        permission,
        liveOnly: Boolean(liveOnly),
      })),
    });
  });

  router.post('/tokens', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const user = requireStudioUser(req, res);
    if (!user) return;
    if (!checkRateLimit(`mcp-tok:${user.id}`, 30, 60_000)) {
      res.status(429).json({ error: 'Muitas operações de token. Aguarde um instante.' });
      return;
    }

    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
    if (label.length < 2 || label.length > 60) {
      res.status(400).json({ error: 'Informe um nome entre 2 e 60 caracteres para identificar a conexão.' });
      return;
    }
    const permissions = sanitizeScopes(req.body?.permissions ?? DEFAULT_TOKEN_SCOPES);
    if (!permissions.length) {
      res.status(400).json({ error: 'Selecione pelo menos uma permissão.' });
      return;
    }

    const rawSecret = `orvia_mcp_${crypto.randomBytes(32).toString('base64url')}`;
    const stored: StoredMcpToken = {
      id: `mtok_${crypto.randomBytes(8).toString('hex')}`,
      label,
      prefix: `${rawSecret.slice(0, 16)}…`,
      tokenHash: hashToken(rawSecret),
      ownerId: user.id,
      permissions,
      enabled: true,
      createdAt: Date.now(),
      lastUsedAt: null,
      requestCount: 0,
    };

    const tokens = readTokens();
    tokens.push(stored);
    writeTokens(tokens);
    appendAudit({
      ownerId: user.id,
      tokenLabel: stored.label,
      method: 'token/created',
      status: 'ok',
      detail: `Permissões: ${permissions.join(', ')}`,
    });

    res.status(201).json({
      token: rawSecret,
      meta: toPublicToken(stored),
      endpointUrl: `${resolvePublicBaseUrl(req)}/api/mcp`,
    });
  });

  router.patch('/tokens/:id', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const user = requireStudioUser(req, res);
    if (!user) return;

    const id = String(req.params.id ?? '');
    const tokens = readTokens();
    const idx = tokens.findIndex((t) => t.id === id && t.ownerId === user.id);
    if (idx < 0) {
      res.status(404).json({ error: 'Token não encontrado.' });
      return;
    }

    const cur = tokens[idx];
    const nextLabel = typeof req.body?.label === 'string' && req.body.label.trim().length >= 2 && req.body.label.trim().length <= 60
      ? req.body.label.trim()
      : cur.label;
    const nextEnabled = typeof req.body?.enabled === 'boolean' ? req.body.enabled : cur.enabled;
    const nextPerms = req.body?.permissions !== undefined ? sanitizeScopes(req.body.permissions) : cur.permissions;

    if (!nextPerms.length) {
      res.status(400).json({ error: 'O token precisa ter pelo menos uma permissão ativa.' });
      return;
    }

    tokens[idx] = {
      ...cur,
      label: nextLabel,
      enabled: nextEnabled,
      permissions: nextPerms,
    };
    writeTokens(tokens);
    appendAudit({
      ownerId: user.id,
      tokenLabel: nextLabel,
      method: 'token/updated',
      status: 'ok',
      detail: `${nextEnabled ? 'Ativo' : 'Desativado'} · ${nextPerms.length} permissão(ões)`,
    });
    res.json({ meta: toPublicToken(tokens[idx]) });
  });

  router.delete('/tokens/:id', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const user = requireStudioUser(req, res);
    if (!user) return;

    const id = String(req.params.id ?? '');
    const tokens = readTokens();
    const target = tokens.find((t) => t.id === id && t.ownerId === user.id);
    if (!target) {
      res.status(404).json({ error: 'Token não encontrado.' });
      return;
    }

    writeTokens(tokens.filter((t) => !(t.id === id && t.ownerId === user.id)));
    for (const [sid, sess] of sessions.entries()) {
      if (sess.tokenId === id) sessions.delete(sid);
    }
    appendAudit({
      ownerId: user.id,
      tokenLabel: target.label,
      method: 'token/revoked',
      status: 'ok',
      detail: 'Token revogado e sessões encerradas.',
    });
    res.json({ ok: true });
  });

  // ── Live Studio Editor SSE Bridge (connects authenticated browser editor to /api/mcp) ──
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

    req.on('close', () => {
      clearInterval(heartbeatTimer);
      bridgeClients.delete(clientId);
    });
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

  // ── Real Loopback JSON-RPC Probe (authenticated Studio user only) ──
  router.post('/test', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const user = requireStudioUser(req, res);
    if (!user) return;

    const started = performance.now();
    const tempToken: StoredMcpToken = {
      id: 'probe',
      label: 'Teste interno',
      prefix: 'probe',
      tokenHash: '',
      ownerId: user.id,
      permissions: ALL_MCP_SCOPES,
      enabled: true,
      createdAt: Date.now(),
      lastUsedAt: null,
      requestCount: 0,
    };

    try {
      const init = await handleJsonRpcMessage(
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'ORVIA MCP Self-Check', version: '1.0.0' },
          },
        },
        tempToken,
        req,
      );
      if (init.sessionId) sessions.delete(init.sessionId);
      const list = await handleJsonRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, tempToken, req);
      const tools = Array.isArray((list.response?.result as any)?.tools) ? (list.response?.result as any).tools : [];
      const projects = listOwnerProjects(user.id);
      const latencyMs = Math.max(1, Math.round(performance.now() - started));

      res.json({
        ok: true,
        endpointUrl: `${resolvePublicBaseUrl(req)}/api/mcp`,
        protocolVersion: (init.response?.result as any)?.protocolVersion ?? '2025-03-26',
        serverInfo: (init.response?.result as any)?.serverInfo ?? MCP_SERVER_INFO,
        toolCount: tools.length,
        projectCount: projects.length,
        bridgeConnected: countBridgesForOwner(user.id) > 0,
        latencyMs,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Falha no teste JSON-RPC.',
      });
    }
  });

  return router;
}
