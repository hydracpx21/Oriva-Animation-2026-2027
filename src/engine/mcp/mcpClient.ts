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

export function loadMcpServers(): McpServerConfig[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveMcpServers(servers: McpServerConfig[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(servers));
  } catch { /* ignore quota */ }
}

class McpClientManager {
  private servers: McpServerConfig[] = loadMcpServers();
  private states = new Map<string, McpConnectionState>();
  private sockets = new Map<string, WebSocket>();
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: number }>();
  private sessions = new Map<string, string>();
  private logs: McpLogEntry[] = [];
  private rpcId = 1;
  private listeners = new Set<() => void>();
  private channel: BroadcastChannel | null = null;
  private bridgeBound = false;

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
    ].slice(0, 80);
    this.emit();
  }

  getServers() { return this.servers; }
  getState(id: string): McpConnectionState {
    return this.states.get(id) ?? { status: 'disconnected', tools: [] };
  }
  getLogs() { return this.logs; }

  clearLogs() {
    this.logs = [];
    this.emit();
  }

  addServer(input: Omit<McpServerConfig, 'id'>): McpServerConfig {
    const server: McpServerConfig = { ...input, id: uid('mcp_') };
    this.servers = [...this.servers, server];
    saveMcpServers(this.servers);
    this.emit();
    return server;
  }

  updateServer(id: string, patch: Partial<McpServerConfig>) {
    this.servers = this.servers.map((s) => (s.id === id ? { ...s, ...patch } : s));
    saveMcpServers(this.servers);
    this.emit();
  }

  removeServer(id: string) {
    this.disconnect(id);
    this.servers = this.servers.filter((s) => s.id !== id);
    this.states.delete(id);
    saveMcpServers(this.servers);
    this.emit();
  }

  private parseSseResponses(text: string): JsonRpcResponse[] {
    const responses: JsonRpcResponse[] = [];
    const normalized = text.replace(/\r\n/g, '\n');
    const blocks = normalized.split('\n\n');
    for (const block of blocks) {
      const dataLines = block
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart());
      if (!dataLines.length) continue;
      const joined = dataLines.join('\n').trim();
      if (!joined) continue;
      try {
        const parsed = JSON.parse(joined);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && typeof item === 'object') responses.push(item as JsonRpcResponse);
          }
        } else if (parsed && typeof parsed === 'object') {
          responses.push(parsed as JsonRpcResponse);
        }
      } catch {
        // Ignore non-JSON SSE control/endpoint lines
      }
    }
    return responses;
  }

  private async sendHttp(server: McpServerConfig, body: JsonRpcRequest | { jsonrpc: '2.0'; method: string; params?: Record<string, any> }, expectReply = true): Promise<JsonRpcResponse> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (server.token?.trim()) headers.Authorization = `Bearer ${server.token.trim()}`;
    const sid = this.sessions.get(server.id);
    if (sid) headers['Mcp-Session-Id'] = sid;

    const res = await fetch(server.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const newSid = res.headers.get('Mcp-Session-Id');
    if (newSid) this.sessions.set(server.id, newSid);

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${res.statusText}`);
    }
    if (!expectReply || res.status === 202 || res.status === 204) {
      return { jsonrpc: '2.0', result: {} };
    }
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('text/event-stream')) {
      const text = await res.text();
      const responses = this.parseSseResponses(text);
      const reqId = 'id' in body ? body.id : undefined;
      const exact = reqId !== undefined ? responses.find((r) => r.id === reqId) : undefined;
      const picked = exact ?? responses.find((r) => r.result !== undefined || r.error !== undefined) ?? responses[0];
      if (!picked) throw new Error('Resposta SSE sem dados JSON-RPC válidos.');
      return picked;
    }
    const text = await res.text();
    if (!text.trim()) return { jsonrpc: '2.0', result: {} };
    return JSON.parse(text) as JsonRpcResponse;
  }

  private sendWs(server: McpServerConfig, body: JsonRpcRequest): Promise<JsonRpcResponse> {
    const ws = this.sockets.get(server.id);
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('WebSocket não conectado.'));
    }
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(body.id);
        reject(new Error('Tempo limite excedido na chamada MCP.'));
      }, 15000);
      this.pending.set(body.id, { resolve, reject, timer });
      ws.send(JSON.stringify(body));
    });
  }

  private async notifyServer(server: McpServerConfig, method: string, params?: Record<string, any>): Promise<void> {
    const payload = { jsonrpc: '2.0' as const, method, params };
    if (server.transport === 'websocket') {
      const ws = this.sockets.get(server.id);
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
      return;
    }
    try {
      await this.sendHttp(server, payload, false);
    } catch {
      // Optional notification
    }
  }

  private async rpc(server: McpServerConfig, method: string, params?: Record<string, any>): Promise<any> {
    const req: JsonRpcRequest = { jsonrpc: '2.0', id: this.rpcId++, method, params };
    this.pushLog(server.name, 'out', method, params ?? {});
    const res = server.transport === 'websocket'
      ? await this.sendWs(server, req)
      : await this.sendHttp(server, req, true);
    if (res.error) {
      this.pushLog(server.name, 'err', method, res.error);
      throw new Error(res.error.message || `Erro MCP (${res.error.code})`);
    }
    this.pushLog(server.name, 'in', method, res.result ?? {});
    return res.result;
  }

  requestConnection(id: string, requestedPermissions?: McpPermission[]) {
    const server = this.servers.find((s) => s.id === id);
    if (!server) return;
    const urlErr = validateMcpUrl(server.url, server.transport);
    if (urlErr) {
      this.states.set(id, { status: 'error', tools: [], error: urlErr });
      this.emit();
      return;
    }
    const requested = Array.from(new Set<McpPermission>([
      'network:external',
      ...(requestedPermissions?.length
        ? requestedPermissions
        : server.permissions?.length
        ? server.permissions
        : DEFAULT_MCP_PERMISSIONS),
    ]));
    this.states.set(id, {
      status: 'pending_auth',
      tools: [],
      requestedPermissions: requested,
    });
    this.pushLog(server.name, 'auth', 'auth/request', {
      origin: (() => { try { return new URL(server.url).origin; } catch { return server.url; } })(),
      permissions: requested,
    });
    this.emit();
  }

  async authorizeAndConnect(id: string, grantedPermissions: McpPermission[]): Promise<void> {
    const server = this.servers.find((s) => s.id === id);
    if (!server) return;
    const unique = Array.from(new Set(grantedPermissions));
    if (!unique.includes('network:external')) {
      const msg = 'Permissão de conexão externa (network:external) é obrigatória para conectar.';
      this.pushLog(server.name, 'auth', 'auth/blocked', msg);
      this.states.set(id, { status: 'error', tools: [], error: msg });
      this.emit();
      return;
    }
    const origin = (() => { try { return new URL(server.url).origin; } catch { return server.url; } })();
    const authorizedAt = Date.now();
    this.servers = this.servers.map((s) =>
      s.id === id ? { ...s, permissions: unique, authorizedAt, authorizedOrigin: origin } : s,
    );
    saveMcpServers(this.servers);
    this.pushLog(server.name, 'auth', 'auth/granted', { origin, permissions: unique });
    await this.connect(id);
  }

  denyConnection(id: string) {
    const server = this.servers.find((s) => s.id === id);
    if (server) {
      this.pushLog(server.name, 'auth', 'auth/denied', 'Usuário recusou a autorização de conexão.');
    }
    this.states.set(id, { status: 'disconnected', tools: [] });
    this.emit();
  }

  revokePermissions(id: string) {
    const server = this.servers.find((s) => s.id === id);
    this.disconnect(id);
    this.servers = this.servers.map((s) =>
      s.id === id ? { ...s, permissions: [], authorizedAt: undefined, authorizedOrigin: undefined } : s,
    );
    saveMcpServers(this.servers);
    if (server) {
      this.pushLog(server.name, 'auth', 'auth/revoked', 'Autorização e permissões revogadas pelo usuário.');
    }
    this.emit();
  }

  async connect(id: string): Promise<void> {
    const server = this.servers.find((s) => s.id === id);
    if (!server) return;
    if (!server.authorizedAt || !server.permissions?.includes('network:external')) {
      this.requestConnection(id, server.permissions);
      return;
    }
    const err = validateMcpUrl(server.url, server.transport);
    if (err) {
      this.states.set(id, { status: 'error', tools: [], error: err });
      this.emit();
      return;
    }
    this.disconnect(id);
    this.states.set(id, { status: 'connecting', tools: [] });
    this.emit();

    try {
      if (server.transport === 'websocket') {
        await new Promise<void>((resolve, reject) => {
          let settled = false;
          const ws = new WebSocket(server.url);
          const timeout = window.setTimeout(() => {
            if (settled) return;
            settled = true;
            ws.close();
            reject(new Error('Tempo limite ao conectar WebSocket.'));
          }, 10000);
          ws.onopen = () => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timeout);
            this.sockets.set(id, ws);
            resolve();
          };
          ws.onerror = () => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timeout);
            reject(new Error('Falha ao conectar via WebSocket.'));
          };
          ws.onmessage = (ev) => {
            try {
              const msg = JSON.parse(String(ev.data)) as JsonRpcResponse;
              if (msg.id && this.pending.has(msg.id)) {
                const entry = this.pending.get(msg.id)!;
                window.clearTimeout(entry.timer);
                this.pending.delete(msg.id);
                entry.resolve(msg);
              }
            } catch { /* ignore malformed frame */ }
          };
          ws.onclose = () => {
            this.sockets.delete(id);
            if (!settled) {
              settled = true;
              window.clearTimeout(timeout);
              reject(new Error('Conexão WebSocket encerrada durante o handshake.'));
              return;
            }
            const cur = this.states.get(id);
            if (cur?.status === 'connected') {
              this.states.set(id, { status: 'disconnected', tools: [] });
              this.emit();
            }
          };
        });
      }

      const initRes = await this.rpc(server, 'initialize', {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        clientInfo: { name: 'Orvia Animation', version: '1.0.0' },
      });
      await this.notifyServer(server, 'notifications/initialized');
      const listRes = await this.rpc(server, 'tools/list', {});
      const tools = Array.isArray(listRes?.tools) ? (listRes.tools as McpToolInfo[]) : [];

      this.states.set(id, {
        status: 'connected',
        serverInfo: initRes?.serverInfo,
        tools,
      });
      this.emit();
    } catch (e: any) {
      const msg = e?.message || 'Erro ao conectar ao servidor MCP (verifique CORS ou URL).';
      this.pushLog(server.name, 'err', 'connect', msg);
      this.states.set(id, { status: 'error', tools: [], error: msg });
      this.emit();
    }
  }

  disconnect(id: string) {
    const ws = this.sockets.get(id);
    if (ws) {
      try { ws.close(); } catch { /* ignore */ }
      this.sockets.delete(id);
    }
    this.sessions.delete(id);
    this.states.set(id, { status: 'disconnected', tools: [] });
    this.emit();
  }

  async callTool(
    serverId: string,
    toolName: string,
    args: Record<string, any>,
    opts?: { grantedPermissions?: McpPermission[] },
  ): Promise<any> {
    if (serverId === 'orvia-local') {
      const tool = ORVIA_MCP_TOOLS.find((t) => t.name === toolName);
      if (!tool) throw new Error(`Ferramenta local "${toolName}" não encontrada.`);
      if (opts?.grantedPermissions && !opts.grantedPermissions.includes(tool.permission)) {
        const msg = `Permissão "${tool.permission}" negada para executar ${toolName}.`;
        this.pushLog('Orvia Host', 'auth', 'perm/denied', msg);
        throw new Error(msg);
      }
      this.pushLog('Orvia Host', 'out', `tools/call:${toolName}`, args);
      const res = tool.run(args);
      this.pushLog('Orvia Host', 'in', `tools/call:${toolName}`, res);
      return res;
    }
    const server = this.servers.find((s) => s.id === serverId);
    if (!server) throw new Error('Servidor MCP não encontrado.');
    if (!server.authorizedAt || !server.permissions?.includes('network:external')) {
      throw new Error('Servidor MCP não autorizado. Solicite e aprove as permissões antes de chamar ferramentas.');
    }
    return this.rpc(server, 'tools/call', { name: toolName, arguments: args });
  }

  exportManifest() {
    const act = activeAction(useStudio.getState().project);
    return {
      protocol: 'mcp',
      protocolVersion: '2024-11-05',
      serverInfo: { name: 'Orvia Animation', version: '1.0.0' },
      transport: { type: 'broadcast-channel', channel: 'orvia-mcp' },
      capabilities: { tools: {} },
      activeAction: act?.name ?? null,
      tools: ORVIA_MCP_TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
    };
  }

  /**
   * Starts the local BroadcastChannel('orvia-mcp') host so companion tabs/tools
   * can send real JSON-RPC 2.0 MCP requests to Orvia Animation.
   */
  bindLocalHost() {
    if (this.bridgeBound) return;
    this.bridgeBound = true;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        this.channel = new BroadcastChannel('orvia-mcp');
        this.channel.onmessage = (ev) => {
          const msg = ev.data as JsonRpcRequest;
          if (!msg || msg.jsonrpc !== '2.0' || !msg.method) return;
          const reply = (response: JsonRpcResponse) => this.channel?.postMessage(response);
          if (msg.method === 'initialize') {
            reply({
              jsonrpc: '2.0',
              id: msg.id,
              result: {
                protocolVersion: '2024-11-05',
                capabilities: { tools: {} },
                serverInfo: { name: 'Orvia Animation', version: '1.0.0' },
              },
            });
          } else if (msg.method === 'tools/list') {
            reply({
              jsonrpc: '2.0',
              id: msg.id,
              result: {
                tools: ORVIA_MCP_TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
              },
            });
          } else if (msg.method === 'tools/call') {
            const name = String(msg.params?.name || '');
            const args = (msg.params?.arguments ?? {}) as Record<string, any>;
            try {
              const res = this.callTool('orvia-local', name, args);
              void Promise.resolve(res).then((data) => {
                reply({
                  jsonrpc: '2.0',
                  id: msg.id,
                  result: { content: [{ type: 'text', text: JSON.stringify(data) }] },
                });
              });
            } catch (e: any) {
              reply({
                jsonrpc: '2.0',
                id: msg.id,
                error: { code: -32000, message: e?.message ?? 'Erro ao executar ferramenta.' },
              });
            }
          }
        };
      }
    } catch { /* ignore unsupported env */ }
  }

  /**
   * Sends a real JSON-RPC 2.0 initialize + tools/list round-trip over
   * BroadcastChannel('orvia-mcp') to verify the local host responds.
   */
  pingLocalHost(): Promise<{ ok: boolean; latencyMs: number; toolCount: number; serverInfo?: any }> {
    this.bindLocalHost();
    const start = performance.now();
    return new Promise((resolve) => {
      if (typeof BroadcastChannel === 'undefined') {
        resolve({ ok: false, latencyMs: 0, toolCount: 0 });
        return;
      }
      const probe = new BroadcastChannel('orvia-mcp');
      const id = this.rpcId++;
      const timer = window.setTimeout(() => {
        probe.close();
        resolve({ ok: false, latencyMs: Math.round(performance.now() - start), toolCount: 0 });
      }, 1500);
      probe.onmessage = (ev) => {
        const res = ev.data as JsonRpcResponse;
        if (res && res.id === id) {
          window.clearTimeout(timer);
          probe.close();
          const toolCount = Array.isArray(res.result?.tools) ? res.result.tools.length : 0;
          this.pushLog('BroadcastChannel', 'in', 'tools/list', { toolCount });
          resolve({
            ok: true,
            latencyMs: Math.max(1, Math.round(performance.now() - start)),
            toolCount,
            serverInfo: res.result,
          });
        }
      };
      this.pushLog('BroadcastChannel', 'out', 'tools/list', { channel: 'orvia-mcp' });
      probe.postMessage({ jsonrpc: '2.0', id, method: 'tools/list' });
    });
  }
  private bridgeAbort: AbortController | null = null;
  private bridgeRetryTimer: number | null = null;
  private bridgeConnected = false;

  isServerBridgeConnected() {
    return this.bridgeConnected;
  }

  /**
   * Connects the open Studio editor to /api/mcp/events via authenticated fetch SSE
   * so external MCP clients (Claude, Cursor, etc.) can invoke real live scene tools.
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
                };
                if (payload.callId && payload.tool) {
                  void this.handleServerBridgeCall(payload.callId, payload.tool, payload.args ?? {});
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

  private async handleServerBridgeCall(callId: string, toolName: string, args: Record<string, any>) {
    let result: any = null;
    let error: string | undefined;
    try {
      result = await this.callTool('orvia-local', toolName, args);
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

export interface OfficialMcpTokenMeta {
  id: string;
  label: string;
  prefix: string;
  permissions: McpPermission[];
  enabled: boolean;
  createdAt: number;
  lastUsedAt: number | null;
  requestCount: number;
}

export interface OfficialMcpAuditEntry {
  id: string;
  time: number;
  tokenLabel: string;
  method: string;
  tool?: string;
  status: 'ok' | 'denied' | 'error';
  detail: string;
}

export interface OfficialMcpConfig {
  endpointUrl: string;
  protocolVersion: string;
  supportedVersions: string[];
  serverInfo: { name: string; version: string };
  bridgeConnected: boolean;
  bridgeConnections: number;
  activeSessions: number;
  tokens: OfficialMcpTokenMeta[];
  logs: OfficialMcpAuditEntry[];
  tools: Array<{ name: string; description: string; permission: McpPermission; liveOnly: boolean }>;
}

export interface OfficialMcpTestResult {
  ok: boolean;
  endpointUrl?: string;
  protocolVersion?: string;
  serverInfo?: { name: string; version: string };
  toolCount?: number;
  projectCount?: number;
  bridgeConnected?: boolean;
  latencyMs?: number;
  error?: string;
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
    const body = (await res.json()) as { error?: string };
    return body.error || fallback;
  } catch {
    return fallback;
  }
}

export async function fetchOfficialMcpConfig(): Promise<OfficialMcpConfig> {
  const res = await fetch('/api/mcp/config', {
    method: 'GET',
    credentials: 'include',
    headers: mcpAuthHeaders(false),
  });
  if (!res.ok) throw new Error(await readApiError(res, 'Não foi possível carregar o endpoint MCP oficial.'));
  return (await res.json()) as OfficialMcpConfig;
}

export async function createOfficialMcpToken(
  label: string,
  permissions: McpPermission[],
): Promise<{ token: string; meta: OfficialMcpTokenMeta; endpointUrl: string }> {
  const res = await fetch('/api/mcp/tokens', {
    method: 'POST',
    credentials: 'include',
    headers: mcpAuthHeaders(true),
    body: JSON.stringify({ label, permissions }),
  });
  if (!res.ok) throw new Error(await readApiError(res, 'Não foi possível gerar o token MCP.'));
  return (await res.json()) as { token: string; meta: OfficialMcpTokenMeta; endpointUrl: string };
}

export async function updateOfficialMcpToken(
  id: string,
  patch: { label?: string; enabled?: boolean; permissions?: McpPermission[] },
): Promise<OfficialMcpTokenMeta> {
  const res = await fetch(`/api/mcp/tokens/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: mcpAuthHeaders(true),
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await readApiError(res, 'Não foi possível atualizar o token MCP.'));
  const data = (await res.json()) as { meta: OfficialMcpTokenMeta };
  return data.meta;
}

export async function revokeOfficialMcpToken(id: string): Promise<void> {
  const res = await fetch(`/api/mcp/tokens/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: mcpAuthHeaders(false),
  });
  if (!res.ok) throw new Error(await readApiError(res, 'Não foi possível revogar o token MCP.'));
}

export async function testOfficialMcpEndpoint(): Promise<OfficialMcpTestResult> {
  const res = await fetch('/api/mcp/test', {
    method: 'POST',
    credentials: 'include',
    headers: mcpAuthHeaders(true),
    body: JSON.stringify({}),
  });
  if (!res.ok) throw new Error(await readApiError(res, 'Falha ao testar o endpoint MCP oficial.'));
  return (await res.json()) as OfficialMcpTestResult;
}

