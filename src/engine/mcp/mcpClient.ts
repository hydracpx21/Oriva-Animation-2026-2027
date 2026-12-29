import type { McpPermission, McpServerConfig, McpToolInfo } from '../../types';
import { useStudio, activeAction } from '../../store/studioStore';
import { clock } from '../../store/clock';
import { usePlayMode } from '../../store/playMode';
import { generateLipSyncFromText } from '../audio/lipSync';
import { uid } from '../../lib/utils';
import { useAuthStore } from '../../store/authStore';

const STORAGE_KEY = 'orvia_mcp_servers_v2';

export const MCP_PERMISSION_INFO: Record<
  McpPermission,
  { label: string; description: string; risk: 'low' | 'medium' | 'high' }
> = {
  'projects:read': {
    label: 'Listar projetos salvos',
    description: 'Listar nomes, modos e metadados dos projetos .orvia da sua conta.',
    risk: 'low',
  },
  'scene:read': {
    label: 'Ler cena e objetos',
    description: 'Consultar resumo do projeto, objetos, transformações e seleções.',
    risk: 'low',
  },
  'scene:write': {
    label: 'Modificar cena e objetos',
    description: 'Criar, mover, editar materiais, luzes, expressões ou remover objetos.',
    risk: 'high',
  },
  'timeline:control': {
    label: 'Controlar timeline e Play',
    description: 'Alterar frame atual, inserir keyframes e controlar Play/Pause/Stop.',
    risk: 'medium',
  },
  'audio:read': {
    label: 'Ler áudio e diálogos',
    description: 'Listar clipes de áudio e falas de Lip Sync da cena.',
    risk: 'low',
  },
  'physics:write': {
    label: 'Alterar física da cena',
    description: 'Ativar/desativar simulação, gravidade, atrito e restituição.',
    risk: 'medium',
  },
  'style:write': {
    label: 'Alterar estilo visual',
    description: 'Editar configurações globais de estilo e renderização 2D/3D.',
    risk: 'low',
  },
  'ai:invoke': {
    label: 'Acionar assistente IA',
    description: 'Permitir que a IA proponha chamadas MCP para sua revisão.',
    risk: 'medium',
  },
  'network:external': {
    label: 'Conectar a endpoint externo',
    description: 'Trocar mensagens JSON-RPC 2.0 com o servidor HTTP/SSE ou WebSocket informado.',
    risk: 'high',
  },
};

export const DEFAULT_MCP_PERMISSIONS: McpPermission[] = [
  'network:external',
  'scene:read',
  'audio:read',
];

export interface McpLogEntry {
  id: string;
  time: string;
  server: string;
  direction: 'out' | 'in' | 'err' | 'auth';
  method: string;
  payload: string;
}

export interface McpConnectionState {
  status: 'disconnected' | 'pending_auth' | 'connecting' | 'connected' | 'error';
  serverInfo?: { name?: string; version?: string };
  tools: McpToolInfo[];
  requestedPermissions?: McpPermission[];
  error?: string;
}

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: number;
  method: string;
  params?: Record<string, any>;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id?: number;
  result?: any;
  error?: { code: number; message: string; data?: any };
}

function nowTime(): string {
  const d = new Date();
  return d.toLocaleTimeString('pt-BR', { hour12: false });
}

export function validateMcpUrl(url: string, transport: McpServerConfig['transport']): string | null {
  try {
    const parsed = new URL(url.trim());
    if (transport === 'websocket') {
      if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
        return 'Para WebSocket use ws:// ou wss://';
      }
    } else {
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return 'Para HTTP use http:// ou https://';
      }
    }
    return null;
  } catch {
    return 'URL inválida.';
  }
}

function resolveObject(objectIdOrName?: string) {
  const st = useStudio.getState();
  const objs = st.project?.objects ?? [];
  const raw = String(objectIdOrName || '').trim();
  if (raw) {
    const exact = objs.find((o) => o.id === raw || o.name === raw);
    if (exact) return exact;
    const lower = raw.toLowerCase();
    const byName = objs.find((o) => o.name.toLowerCase() === lower);
    if (byName) return byName;
    return null;
  }
  const selId = st.selection.objectIds[0];
  return (selId ? objs.find((o) => o.id === selId) : null) ?? objs[0] ?? null;
}

export const ORVIA_MCP_TOOLS: Array<McpToolInfo & { permission: McpPermission; run: (args: Record<string, any>) => any }> = [
  {
    name: 'orvia.get_scene_summary',
    permission: 'scene:read',
    description: 'Retorna resumo do projeto atual (objetos, frame, FPS, diálogos, áudios).',
    inputSchema: { type: 'object', properties: {} },
    run: () => {
      const st = useStudio.getState();
      const p = st.project;
      if (!p) return { error: 'Nenhum projeto aberto.' };
      return {
        id: p.id,
        name: p.name,
        frame: Math.round(clock.frame),
        playing: clock.playing,
        fps: p.render.fps,
        objectCount: p.objects.length,
        materialCount: p.materials.length,
        audioClipCount: p.audioClips?.length ?? 0,
        dialogueCount: p.dialogues?.length ?? 0,
        activeActionId: p.activeActionId,
        selectedIds: st.selection.objectIds,
        environmentBackground: p.environment.background,
      };
    },
  },
  {
    name: 'orvia.list_objects',
    permission: 'scene:read',
    description: 'Lista todos os objetos da cena com id, nome, tipo e posição.',
    inputSchema: { type: 'object', properties: {} },
    run: () => {
      const p = useStudio.getState().project;
      if (!p) return { objects: [] };
      return {
        objects: p.objects.map((o) => ({
          id: o.id,
          name: o.name,
          kind: o.kind,
          visible: o.visible,
          position: o.transform.position,
          rotation: o.transform.rotation,
          scale: o.transform.scale,
          hasSkin: Boolean(o.skin),
        })),
      };
    },
  },
  {
    name: 'orvia.create_primitive',
    permission: 'scene:write',
    description: 'Cria uma primitiva 3D na cena (cube, sphere, cylinder, cone, torus, plane, capsule).',
    inputSchema: {
      type: 'object',
      properties: { kind: { type: 'string', default: 'cube' } },
      required: ['kind'],
    },
    run: (args) => {
      const kind = String(args.kind || 'cube');
      useStudio.getState().addPrimitive(kind);
      const sel = useStudio.getState().selection.objectIds[0] ?? null;
      return { created: true, kind, objectId: sel };
    },
  },
  {
    name: 'orvia.create_light',
    permission: 'scene:write',
    description: 'Cria uma luz real na cena (point, directional, spot, area, ambient).',
    inputSchema: {
      type: 'object',
      properties: { type: { type: 'string', enum: ['point', 'directional', 'spot', 'area', 'ambient'], default: 'point' } },
    },
    run: (args) => {
      const type = (['point', 'directional', 'spot', 'area', 'ambient'].includes(args.type) ? args.type : 'point') as any;
      useStudio.getState().addLight(type);
      const sel = useStudio.getState().selection.objectIds[0] ?? null;
      return { created: true, type, objectId: sel };
    },
  },
  {
    name: 'orvia.set_light',
    permission: 'scene:write',
    description: 'Ajusta propriedades de uma luz (intensity, color, temperature, useTemperature, distance, angle, penumbra, width, height, castShadow, shadowRadius).',
    inputSchema: {
      type: 'object',
      properties: {
        objectId: { type: 'string' },
        patch: { type: 'object' },
      },
      required: ['patch'],
    },
    run: (args) => {
      const obj = resolveObject(args.objectId);
      if (!obj || obj.kind !== 'light' || !obj.light) return { error: 'Luz não encontrada.' };
      const patch = args.patch && typeof args.patch === 'object' ? args.patch : {};
      useStudio.getState().updateObject(obj.id, { light: { ...obj.light, ...patch } }, false);
      return { ok: true, objectId: obj.id };
    },
  },
  {
    name: 'orvia.create_camera',
    permission: 'scene:write',
    description: 'Cria uma câmera cinematográfica na cena.',
    inputSchema: { type: 'object', properties: {} },
    run: () => {
      useStudio.getState().addCamera();
      const sel = useStudio.getState().selection.objectIds[0] ?? null;
      return { created: true, objectId: sel };
    },
  },
  {
    name: 'orvia.delete_object',
    permission: 'scene:write',
    description: 'Exclui um objeto da cena pelo ID, nome ou seleção atual.',
    inputSchema: {
      type: 'object',
      properties: { objectId: { type: 'string' } },
    },
    run: (args) => {
      const obj = resolveObject(args.objectId);
      if (!obj) return { error: 'Objeto não encontrado.' };
      const st = useStudio.getState();
      st.setSelection([obj.id]);
      st.deleteSelected();
      return { deleted: true, objectId: obj.id, name: obj.name };
    },
  },
  {
    name: 'orvia.set_transform',
    permission: 'scene:write',
    description: 'Define posição, rotação (radianos) ou escala de um objeto.',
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
    run: (args) => {
      const st = useStudio.getState();
      const obj = resolveObject(args.objectId);
      if (!obj) return { error: 'Objeto não encontrado.' };
      const next = {
        position: (Array.isArray(args.position) && args.position.length === 3 ? args.position : obj.transform.position) as [number, number, number],
        rotation: (Array.isArray(args.rotation) && args.rotation.length === 3 ? args.rotation : obj.transform.rotation) as [number, number, number],
        scale: (Array.isArray(args.scale) && args.scale.length === 3 ? args.scale : obj.transform.scale) as [number, number, number],
      };
      st.setTransform(obj.id, next, false);
      return { ok: true, objectId: obj.id, transform: next };
    },
  },
  {
    name: 'orvia.set_material',
    permission: 'scene:write',
    description: 'Ajusta propriedades PBR de um material (cor, roughness, metallic, emission).',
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
    run: (args) => {
      const st = useStudio.getState();
      const mat = st.project?.materials.find((m) => m.id === args.materialId || m.name === args.materialId)
        ?? st.project?.materials.find((m) => m.id === st.activeMaterialId)
        ?? st.project?.materials[0];
      if (!mat) return { error: 'Nenhum material encontrado.' };
      const patch: Record<string, any> = {};
      if (typeof args.color === 'string') patch.color = args.color;
      if (typeof args.roughness === 'number') patch.roughness = args.roughness;
      if (typeof args.metallic === 'number') patch.metallic = args.metallic;
      if (typeof args.emissive === 'string') patch.emissive = args.emissive;
      if (typeof args.emissiveIntensity === 'number') patch.emissiveIntensity = args.emissiveIntensity;
      st.updateMaterial(mat.id, patch, false);
      return { ok: true, materialId: mat.id, patch };
    },
  },
  {
    name: 'orvia.set_environment',
    permission: 'scene:write',
    description: 'Configura ambiente e iluminação global (fundo, nevoeiro, luz ambiente).',
    inputSchema: {
      type: 'object',
      properties: { patch: { type: 'object' } },
      required: ['patch'],
    },
    run: (args) => {
      if (!args.patch || typeof args.patch !== 'object') return { error: 'Objeto patch inválido.' };
      useStudio.getState().updateEnvironment(args.patch, false);
      return { ok: true };
    },
  },
  {
    name: 'orvia.set_physics',
    permission: 'physics:write',
    description: 'Ativa/desativa simulação física ou ajusta gravidade, atrito e restituição da cena.',
    inputSchema: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        gravity: { type: 'number' },
        friction: { type: 'number' },
        restitution: { type: 'number' },
      },
    },
    run: (args) => {
      const patch: Record<string, any> = {};
      if (typeof args.enabled === 'boolean') patch.enabled = args.enabled;
      if (typeof args.gravity === 'number') patch.gravity = args.gravity;
      if (typeof args.friction === 'number') patch.friction = args.friction;
      if (typeof args.restitution === 'number') patch.restitution = args.restitution;
      useStudio.getState().updatePhysics(patch, false);
      return { ok: true, physics: useStudio.getState().project?.physics };
    },
  },
  {
    name: 'orvia.set_expression',
    permission: 'scene:write',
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
    run: (args) => {
      const valid = ['smile', 'frown', 'blink', 'jawOpen', 'browRaise', 'squint'];
      if (!valid.includes(args.expression)) return { error: 'Expressão inválida.' };
      const obj = resolveObject(args.objectId);
      if (!obj) return { error: 'Objeto não encontrado.' };
      useStudio.getState().setExpression(obj.id, args.expression as any, Number(args.value) || 0, false);
      return { ok: true, objectId: obj.id };
    },
  },
  {
    name: 'orvia.set_frame',
    permission: 'timeline:control',
    description: 'Move a agulha da timeline para um frame específico.',
    inputSchema: {
      type: 'object',
      properties: { frame: { type: 'number' } },
      required: ['frame'],
    },
    run: (args) => {
      const f = Number(args.frame);
      if (!Number.isFinite(f)) return { error: 'Frame inválido.' };
      clock.setFrame(f);
      return { ok: true, frame: clock.frame };
    },
  },
  {
    name: 'orvia.play_pause',
    permission: 'timeline:control',
    description: 'Controla o Play Mode real: play, pause, stop, restart ou toggle.',
    inputSchema: {
      type: 'object',
      properties: { action: { type: 'string', enum: ['play', 'pause', 'stop', 'restart', 'toggle'] } },
    },
    run: (args) => {
      const act = String(args.action || 'toggle');
      const pm = usePlayMode.getState();
      if (act === 'play') pm.play();
      else if (act === 'pause') pm.pause();
      else if (act === 'stop') pm.stop();
      else if (act === 'restart') pm.restart();
      else pm.togglePlayPause();
      return { ok: true, status: usePlayMode.getState().status, frame: Math.round(clock.frame) };
    },
  },
  {
    name: 'orvia.add_keyframe',
    permission: 'timeline:control',
    description: 'Grava keyframe de posição, rotação e escala para o objeto no frame atual.',
    inputSchema: {
      type: 'object',
      properties: {
        objectId: { type: 'string' },
        paths: { type: 'array', items: { type: 'string' } },
      },
      required: ['objectId'],
    },
    run: (args) => {
      const obj = resolveObject(args.objectId);
      if (!obj) return { error: 'Objeto não encontrado.' };
      const paths = Array.isArray(args.paths) && args.paths.length ? args.paths : ['position', 'rotation', 'scale'];
      useStudio.getState().keyframeObject(obj.id, paths);
      return { ok: true, objectId: obj.id, frame: Math.round(clock.frame), paths };
    },
  },
  {
    name: 'orvia.add_dialogue',
    permission: 'scene:write',
    description: 'Adiciona uma fala com visemas de Lip Sync gerados automaticamente a partir do texto.',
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
    run: (args) => {
      const st = useStudio.getState();
      const startFrame = Math.max(0, Math.round(Number(args.startFrame ?? clock.frame)));
      const endFrame = Math.max(startFrame + 6, Math.round(Number(args.endFrame ?? startFrame + 60)));
      const text = String(args.text || '').trim();
      const dlg = {
        id: uid('dlg_'),
        characterId: args.characterId ?? st.project?.objects.find((o) => o.skin)?.id ?? null,
        audioClipId: null,
        speaker: String(args.speaker || 'Personagem'),
        text,
        startFrame,
        endFrame,
        emotion: (['neutral', 'happy', 'sad', 'angry', 'surprised'].includes(args.emotion) ? args.emotion : 'neutral') as any,
        cues: generateLipSyncFromText(text, startFrame, endFrame),
        liveSync: true,
      };
      st.addDialogue(dlg);
      return { ok: true, dialogueId: dlg.id, cues: dlg.cues.length };
    },
  },
  {
    name: 'orvia.apply_lipsync',
    permission: 'timeline:control',
    description: 'Aplica os visemas de um diálogo como keyframes reais na ação ativa.',
    inputSchema: {
      type: 'object',
      properties: {
        dialogueId: { type: 'string' },
        intensity: { type: 'number' },
      },
      required: ['dialogueId'],
    },
    run: (args) => {
      const written = useStudio.getState().bakeDialogueLipSync(String(args.dialogueId), Number(args.intensity ?? 1));
      return { ok: written > 0, keyframesWritten: written };
    },
  },
  {
    name: 'orvia.list_audio_clips',
    permission: 'audio:read',
    description: 'Lista clipes de áudio sincronizados no projeto.',
    inputSchema: { type: 'object', properties: {} },
    run: () => {
      const p = useStudio.getState().project;
      return {
        clips: (p?.audioClips ?? []).map((c) => ({
          id: c.id,
          name: c.name,
          category: c.category,
          startFrame: c.startFrame,
          duration: c.duration,
          volume: c.volume,
          muted: c.muted,
        })),
      };
    },
  },
  {
    name: 'orvia.update_style',
    permission: 'style:write',
    description: 'Atualiza manualmente propriedades de estilo 2D/3D do projeto.',
    inputSchema: {
      type: 'object',
      properties: { patch: { type: 'object' } },
      required: ['patch'],
    },
    run: (args) => {
      if (!args.patch || typeof args.patch !== 'object') return { error: 'Objeto patch inválido.' };
      useStudio.getState().updateProjectStyle(args.patch, false);
      return { ok: true };
    },
  },
];

export function getToolPermission(toolName: string): McpPermission {
  return ORVIA_MCP_TOOLS.find((t) => t.name === toolName)?.permission ?? 'scene:write';
}

// Clear any legacy plaintext MCP server tokens previously saved in localStorage.
try {
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem(STORAGE_KEY);
  }
} catch { /* ignore storage restrictions */ }

export interface OfficialMcpConnectionMeta {
  id: string;
  label: string;
  prefix: string;
  connectionUrl: string | null;
  linkAvailable: boolean;
  permissions: McpPermission[];
  enabled: boolean;
  expired: boolean;
  createdAt: number;
  expiresAt: number | null;
  lastUsedAt: number | null;
  requestCount: number;
}

export interface OfficialMcpAuditEntry {
  id: string;
  time: number;
  connectionId?: string;
  tokenLabel: string;
  method: string;
  tool?: string;
  status: 'ok' | 'denied' | 'error';
  detail: string;
}

export interface OfficialMcpConfig {
  protocolVersion: string;
  supportedVersions: string[];
  serverInfo: { name: string; version: string };
  publicBaseUrl?: string;
  isPrivatePreviewHost?: boolean;
  bridgeConnected: boolean;
  bridgeConnections: number;
  activeSessions: number;
  connections: OfficialMcpConnectionMeta[];
  logs: OfficialMcpAuditEntry[];
  tools: Array<{ name: string; description: string; permission: McpPermission; liveOnly: boolean }>;
}

export interface OfficialMcpVerifyResult {
  ok: boolean;
  localOk?: boolean;
  publicReachable?: boolean;
  blockedByPreviewAuth?: boolean;
  testedUrl?: string;
  httpStatus?: number;
  protocolVersion?: string;
  serverInfo?: { name?: string; version?: string };
  toolCount?: number;
  tools?: string[];
  latencyMs?: number;
  error?: string;
}

export interface ExternalMcpServerMeta {
  id: string;
  name: string;
  url: string;
  transport: 'http' | 'websocket';
  permissions: McpPermission[];
  hasToken: boolean;
  tokenPrefix: string | null;
  tokenLoaded: boolean;
  authorizedAt: number | null;
  lastStatus: 'disconnected' | 'connected' | 'error';
  lastError: string | null;
  lastConnectedAt: number | null;
  serverInfo: { name?: string; version?: string } | null;
  tools: McpToolInfo[];
  createdAt: number;
}

function mcpAuthHeaders(json = false): HeadersInit {
  const headers: Record<string, string> = { 'X-Requested-With': 'Orvia' };
  if (json) headers['Content-Type'] = 'application/json';
  const token = useAuthStore.getState().token;
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function readApiError(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string | { message?: string } };
    if (typeof body.error === 'string' && body.error.trim()) return body.error;
    if (body.error && typeof body.error === 'object' && typeof body.error.message === 'string') {
      return body.error.message;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

function parseSseResponses(text: string): JsonRpcResponse[] {
  const responses: JsonRpcResponse[] = [];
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
          if (item && typeof item === 'object') responses.push(item as JsonRpcResponse);
        }
      } else if (parsed && typeof parsed === 'object') {
        responses.push(parsed as JsonRpcResponse);
      }
    } catch { /* ignore SSE control lines */ }
  }
  return responses;
}

function sameOriginPath(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    if (typeof window !== 'undefined' && u.origin === window.location.origin) {
      return `${u.pathname}${u.search}`;
    }
    return urlStr;
  } catch {
    return urlStr;
  }
}

export async function fetchOfficialMcpConfig(): Promise<OfficialMcpConfig> {
  const res = await fetch('/api/mcp/config', {
    method: 'GET',
    credentials: 'include',
    headers: mcpAuthHeaders(false),
  });
  if (!res.ok) throw new Error(await readApiError(res, 'Não foi possível carregar o painel MCP.'));
  return (await res.json()) as OfficialMcpConfig;
}

export async function createOfficialMcpConnection(input: {
  label: string;
  permissions: McpPermission[];
  expiresInDays?: number | null;
}): Promise<{ connectionUrl: string; connection: OfficialMcpConnectionMeta }> {
  const res = await fetch('/api/mcp/connections', {
    method: 'POST',
    credentials: 'include',
    headers: mcpAuthHeaders(true),
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await readApiError(res, 'Não foi possível criar o link MCP.'));
  return (await res.json()) as { connectionUrl: string; connection: OfficialMcpConnectionMeta };
}

export async function updateOfficialMcpConnection(
  id: string,
  patch: { label?: string; enabled?: boolean; permissions?: McpPermission[]; expiresInDays?: number | null },
): Promise<OfficialMcpConnectionMeta> {
  const res = await fetch(`/api/mcp/connections/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: mcpAuthHeaders(true),
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await readApiError(res, 'Não foi possível atualizar a conexão MCP.'));
  const data = (await res.json()) as { connection: OfficialMcpConnectionMeta };
  return data.connection;
}

export async function rotateOfficialMcpConnectionLink(
  id: string,
  expiresInDays?: number | null,
): Promise<{ connectionUrl: string; connection: OfficialMcpConnectionMeta }> {
  const res = await fetch(`/api/mcp/connections/${encodeURIComponent(id)}/rotate`, {
    method: 'POST',
    credentials: 'include',
    headers: mcpAuthHeaders(true),
    body: JSON.stringify(expiresInDays !== undefined ? { expiresInDays } : {}),
  });
  if (!res.ok) throw new Error(await readApiError(res, 'Não foi possível gerar um novo link MCP.'));
  return (await res.json()) as { connectionUrl: string; connection: OfficialMcpConnectionMeta };
}

export async function revokeOfficialMcpConnection(id: string): Promise<void> {
  const res = await fetch(`/api/mcp/connections/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: mcpAuthHeaders(false),
  });
  if (!res.ok) throw new Error(await readApiError(res, 'Não foi possível excluir a conexão MCP.'));
}

export async function clearOfficialMcpAuditLogs(): Promise<void> {
  const res = await fetch('/api/mcp/logs', {
    method: 'DELETE',
    credentials: 'include',
    headers: mcpAuthHeaders(false),
  });
  if (!res.ok) throw new Error(await readApiError(res, 'Não foi possível limpar os logs MCP.'));
}

/**
 * Tests both the local MCP server handshake and real external reachability (e.g., whether ChatGPT
 * can reach the public connection URL without being blocked by private preview login redirects).
 */
export async function verifyOfficialMcpConnectionById(
  id: string,
  customBaseUrl?: string,
): Promise<OfficialMcpVerifyResult> {
  const res = await fetch(`/api/mcp/connections/${encodeURIComponent(id)}/verify`, {
    method: 'POST',
    credentials: 'include',
    headers: mcpAuthHeaders(true),
    body: JSON.stringify(customBaseUrl?.trim() ? { customBaseUrl: customBaseUrl.trim() } : {}),
  });
  const data = (await res.json().catch(() => ({}))) as OfficialMcpVerifyResult & { error?: string };
  if (!res.ok && data.ok === undefined) {
    return {
      ok: false,
      httpStatus: res.status,
      error: data.error || `Falha ao verificar endpoint (HTTP ${res.status}).`,
    };
  }
  return data;
}

/**
 * Performs a REAL end-to-end HTTP Streamable MCP handshake (initialize -> notifications/initialized
 * -> tools/list -> DELETE session) directly against the connection link (no separate Bearer token).
 */
export async function verifyOfficialMcpConnection(
  connectionUrl: string,
): Promise<OfficialMcpVerifyResult> {
  const cleanUrl = connectionUrl.trim();
  if (!cleanUrl) {
    return { ok: false, error: 'Link de conexão MCP inválido.' };
  }
  const target = sameOriginPath(cleanUrl);
  const started = performance.now();
  let sessionId: string | null = null;
  const baseHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };

  try {
    const initRes = await fetch(target, {
      method: 'POST',
      headers: baseHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'ORVIA ENGINE Verifier', version: '1.0.0' },
        },
      }),
    });

    sessionId = initRes.headers.get('mcp-session-id');
    if (!initRes.ok) {
      const msg = await readApiError(initRes, `Servidor respondeu HTTP ${initRes.status}`);
      return { ok: false, httpStatus: initRes.status, error: msg };
    }

    const initCt = (initRes.headers.get('content-type') || '').toLowerCase();
    const initText = await initRes.text();
    const initJson = initCt.includes('text/event-stream')
      ? parseSseResponses(initText)[0]
      : (JSON.parse(initText) as JsonRpcResponse);
    if (initJson?.error) {
      return { ok: false, httpStatus: initRes.status, error: initJson.error.message };
    }

    const sessHeaders = sessionId ? { ...baseHeaders, 'Mcp-Session-Id': sessionId } : baseHeaders;
    await fetch(target, {
      method: 'POST',
      headers: sessHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    }).catch(() => undefined);

    const listRes = await fetch(target, {
      method: 'POST',
      headers: sessHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    });
    if (!listRes.ok) {
      const msg = await readApiError(listRes, `tools/list falhou (HTTP ${listRes.status})`);
      return { ok: false, httpStatus: listRes.status, error: msg };
    }
    const listCt = (listRes.headers.get('content-type') || '').toLowerCase();
    const listText = await listRes.text();
    const listJson = listCt.includes('text/event-stream')
      ? parseSseResponses(listText)[0]
      : (JSON.parse(listText) as JsonRpcResponse);
    if (listJson?.error) {
      return { ok: false, httpStatus: listRes.status, error: listJson.error.message };
    }

    const toolsArr = Array.isArray(listJson?.result?.tools)
      ? (listJson.result.tools as Array<{ name?: string }>).map((t) => String(t.name ?? '')).filter(Boolean)
      : [];

    if (sessionId) {
      await fetch(target, {
        method: 'DELETE',
        headers: sessHeaders,
      }).catch(() => undefined);
    }

    return {
      ok: true,
      httpStatus: listRes.status,
      protocolVersion: String(initJson?.result?.protocolVersion ?? '2025-03-26'),
      serverInfo: initJson?.result?.serverInfo,
      toolCount: toolsArr.length,
      tools: toolsArr,
      latencyMs: Math.max(1, Math.round(performance.now() - started)),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha na comunicação HTTP com o endpoint MCP.',
    };
  }
}

// ── External MCP Server API (server-side proxy: real JSON-RPC, CORS-free, SSRF-safe) ──
export async function fetchExternalMcpServers(): Promise<{ servers: ExternalMcpServerMeta[]; encryptionConfigured: boolean }> {
  const res = await fetch('/api/mcp/external', {
    method: 'GET',
    credentials: 'include',
    headers: mcpAuthHeaders(false),
  });
  if (!res.ok) throw new Error(await readApiError(res, 'Não foi possível carregar servidores MCP externos.'));
  return (await res.json()) as { servers: ExternalMcpServerMeta[]; encryptionConfigured: boolean };
}

export async function createExternalMcpServer(input: {
  name: string;
  url: string;
  transport: McpServerConfig['transport'];
  token?: string;
  permissions?: McpPermission[];
}): Promise<ExternalMcpServerMeta> {
  const res = await fetch('/api/mcp/external', {
    method: 'POST',
    credentials: 'include',
    headers: mcpAuthHeaders(true),
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await readApiError(res, 'Não foi possível adicionar o servidor MCP externo.'));
  const data = (await res.json()) as { server: ExternalMcpServerMeta };
  return data.server;
}

export async function updateExternalMcpServer(
  id: string,
  patch: { name?: string; url?: string; transport?: McpServerConfig['transport']; token?: string; permissions?: McpPermission[] },
): Promise<ExternalMcpServerMeta> {
  const res = await fetch(`/api/mcp/external/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: mcpAuthHeaders(true),
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await readApiError(res, 'Não foi possível atualizar o servidor MCP externo.'));
  const data = (await res.json()) as { server: ExternalMcpServerMeta };
  return data.server;
}

export async function connectExternalMcpServer(
  id: string,
  input: { permissions: McpPermission[]; token?: string },
): Promise<{ ok: boolean; latencyMs?: number; protocolVersion?: string; server: ExternalMcpServerMeta; error?: string }> {
  const res = await fetch(`/api/mcp/external/${encodeURIComponent(id)}/connect`, {
    method: 'POST',
    credentials: 'include',
    headers: mcpAuthHeaders(true),
    body: JSON.stringify(input),
  });
  const data = (await res.json()) as { ok: boolean; latencyMs?: number; protocolVersion?: string; server: ExternalMcpServerMeta; error?: string };
  if (!res.ok && !data.server) {
    throw new Error(data.error || 'Falha ao conectar ao servidor MCP externo.');
  }
  return data;
}

export async function disconnectExternalMcpServer(id: string): Promise<ExternalMcpServerMeta> {
  const res = await fetch(`/api/mcp/external/${encodeURIComponent(id)}/disconnect`, {
    method: 'POST',
    credentials: 'include',
    headers: mcpAuthHeaders(true),
    body: JSON.stringify({}),
  });
  if (!res.ok) throw new Error(await readApiError(res, 'Falha ao desconectar servidor externo.'));
  const data = (await res.json()) as { server: ExternalMcpServerMeta };
  return data.server;
}

export async function callExternalMcpTool(
  id: string,
  tool: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const res = await fetch(`/api/mcp/external/${encodeURIComponent(id)}/call`, {
    method: 'POST',
    credentials: 'include',
    headers: mcpAuthHeaders(true),
    body: JSON.stringify({ tool, arguments: args }),
  });
  const data = (await res.json()) as { ok?: boolean; result?: unknown; error?: string };
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || 'Erro ao executar ferramenta no servidor MCP externo.');
  }
  return data.result ?? {};
}

export async function deleteExternalMcpServer(id: string): Promise<void> {
  const res = await fetch(`/api/mcp/external/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: mcpAuthHeaders(false),
  });
  if (!res.ok) throw new Error(await readApiError(res, 'Falha ao remover servidor MCP externo.'));
}

class McpClientManager {
  private logs: McpLogEntry[] = [];
  private listeners = new Set<() => void>();
  private bridgeAbort: AbortController | null = null;
  private bridgeRetryTimer: number | null = null;
  private bridgeConnected = false;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  private emit() {
    for (const fn of this.listeners) fn();
  }

  private pushLog(server: string, direction: McpLogEntry['direction'], method: string, payload: unknown) {
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
    this.logs = [
      { id: uid('ml_'), time: nowTime(), server, direction, method, payload: text.slice(0, 1200) },
      ...this.logs,
    ].slice(0, 100);
    this.emit();
  }

  getLogs() { return this.logs; }

  clearLogs() {
    this.logs = [];
    this.emit();
  }

  isServerBridgeConnected() {
    return this.bridgeConnected;
  }

  async callTool(
    serverId: string,
    toolName: string,
    args: Record<string, any>,
    opts?: { grantedPermissions?: McpPermission[] },
  ): Promise<any> {
    if (serverId === 'orvia-local') {
      const tool = ORVIA_MCP_TOOLS.find((t) => t.name === toolName);
      if (!tool) throw new Error(`Ferramenta "${toolName}" não encontrada.`);
      if (!opts?.grantedPermissions || !opts.grantedPermissions.includes(tool.permission)) {
        const msg = `Permissão "${tool.permission}" negada para executar ${toolName}.`;
        this.pushLog('ORVIA MCP', 'auth', 'perm/denied', msg);
        throw new Error(msg);
      }
      this.pushLog('ORVIA MCP', 'out', `tools/call:${toolName}`, args);
      const res = tool.run(args);
      this.pushLog('ORVIA MCP', 'in', `tools/call:${toolName}`, res);
      return res;
    }

    this.pushLog('MCP Externo', 'out', `tools/call:${toolName}`, args);
    try {
      const res = await callExternalMcpTool(serverId, toolName, args);
      this.pushLog('MCP Externo', 'in', `tools/call:${toolName}`, res);
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao chamar servidor externo.';
      this.pushLog('MCP Externo', 'err', `tools/call:${toolName}`, msg);
      throw err;
    }
  }

  /**
   * Connects the authenticated Studio editor to /api/mcp/events via SSE so real external MCP
   * requests (authenticated via per-connection Bearer tokens) can execute permitted live scene tools.
   */
  startServerBridge() {
    if (this.bridgeAbort) return;
    if (typeof fetch === 'undefined' || typeof AbortController === 'undefined') return;
    const auth = useAuthStore.getState();
    if (!auth.user) return;

    const controller = new AbortController();
    this.bridgeAbort = controller;

    const connectLoop = async () => {
      try {
        const headers: Record<string, string> = {
          Accept: 'text/event-stream',
          'X-Requested-With': 'Orvia',
        };
        const currentToken = useAuthStore.getState().token;
        if (currentToken) headers.Authorization = `Bearer ${currentToken}`;

        const res = await fetch('/api/mcp/events', {
          method: 'GET',
          credentials: 'include',
          headers,
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          throw new Error(`HTTP ${res.status}`);
        }
        this.bridgeConnected = true;
        this.emit();

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!controller.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          buffer = buffer.replace(/\r\n/g, '\n');

          let sepIdx = buffer.indexOf('\n\n');
          while (sepIdx >= 0) {
            const block = buffer.slice(0, sepIdx);
            buffer = buffer.slice(sepIdx + 2);
            sepIdx = buffer.indexOf('\n\n');

            const lines = block.split('\n');
            let eventName = 'message';
            const dataLines: string[] = [];
            for (const line of lines) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
            }
            if (eventName === 'tool_call' && dataLines.length > 0) {
              try {
                const payload = JSON.parse(dataLines.join('\n')) as {
                  callId?: string;
                  tool?: string;
                  args?: Record<string, any>;
                  permissions?: McpPermission[];
                };
                if (payload.callId && payload.tool) {
                  void this.handleServerBridgeCall(
                    payload.callId,
                    payload.tool,
                    payload.args ?? {},
                    Array.isArray(payload.permissions) ? payload.permissions : [],
                  );
                }
              } catch { /* ignore malformed SSE event */ }
            }
          }
        }
      } catch {
        // Reconnect gently unless explicitly stopped
      } finally {
        if (this.bridgeConnected) {
          this.bridgeConnected = false;
          this.emit();
        }
        if (!controller.signal.aborted && this.bridgeAbort === controller) {
          this.bridgeRetryTimer = window.setTimeout(() => {
            if (!controller.signal.aborted && this.bridgeAbort === controller) {
              void connectLoop();
            }
          }, 4000);
        }
      }
    };

    void connectLoop();
  }

  stopServerBridge() {
    if (this.bridgeRetryTimer !== null) {
      window.clearTimeout(this.bridgeRetryTimer);
      this.bridgeRetryTimer = null;
    }
    if (this.bridgeAbort) {
      this.bridgeAbort.abort();
      this.bridgeAbort = null;
    }
    if (this.bridgeConnected) {
      this.bridgeConnected = false;
      this.emit();
    }
  }

  private async handleServerBridgeCall(
    callId: string,
    toolName: string,
    args: Record<string, any>,
    grantedPermissions: McpPermission[],
  ) {
    let result: any = null;
    let error: string | undefined;
    try {
      result = await this.callTool('orvia-local', toolName, args, { grantedPermissions });
    } catch (e: any) {
      error = e?.message || 'Erro ao executar ferramenta no editor.';
    }
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'Orvia',
      };
      const currentToken = useAuthStore.getState().token;
      if (currentToken) headers.Authorization = `Bearer ${currentToken}`;
      await fetch('/api/mcp/bridge-result', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify(error ? { callId, error } : { callId, result }),
      });
    } catch { /* ignore transport errors during teardown */ }
  }
}

export const mcpManager = new McpClientManager();


