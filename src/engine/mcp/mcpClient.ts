import type { McpServerConfig, McpToolInfo } from '../../types';
import { useStudio, activeAction } from '../../store/studioStore';
import { clock } from '../../store/clock';
import { usePlayMode } from '../../store/playMode';
import { generateLipSyncFromText } from '../audio/lipSync';
import { uid } from '../../lib/utils';

const STORAGE_KEY = 'orvia_mcp_servers_v1';

export interface McpLogEntry {
  id: string;
  time: string;
  server: string;
  direction: 'out' | 'in' | 'err';
  method: string;
  payload: string;
}

export interface McpConnectionState {
  status: 'disconnected' | 'connecting' | 'connected' | 'error';
  serverInfo?: { name?: string; version?: string };
  tools: McpToolInfo[];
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

export const ORVIA_MCP_TOOLS: Array<McpToolInfo & { run: (args: Record<string, any>) => any }> = [
  {
    name: 'orvia.get_scene_summary',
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
      };
    },
  },
  {
    name: 'orvia.list_objects',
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
    name: 'orvia.set_transform',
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
      const obj = st.project?.objects.find((o) => o.id === args.objectId);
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
    name: 'orvia.set_expression',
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
      useStudio.getState().setExpression(String(args.objectId), args.expression as any, Number(args.value) || 0, false);
      return { ok: true };
    },
  },
  {
    name: 'orvia.set_frame',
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
      const paths = Array.isArray(args.paths) && args.paths.length ? args.paths : ['position', 'rotation', 'scale'];
      useStudio.getState().keyframeObject(String(args.objectId), paths);
      return { ok: true, frame: Math.round(clock.frame), paths };
    },
  },
  {
    name: 'orvia.add_dialogue',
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

  private async sendHttp(server: McpServerConfig, body: JsonRpcRequest): Promise<JsonRpcResponse> {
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
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('text/event-stream')) {
      const text = await res.text();
      const dataLine = text.split('\n').find((l) => l.startsWith('data:'));
      if (!dataLine) throw new Error('Resposta SSE sem dados JSON-RPC.');
      return JSON.parse(dataLine.slice(5).trim()) as JsonRpcResponse;
    }
    return (await res.json()) as JsonRpcResponse;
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

  private async rpc(server: McpServerConfig, method: string, params?: Record<string, any>): Promise<any> {
    const req: JsonRpcRequest = { jsonrpc: '2.0', id: this.rpcId++, method, params };
    this.pushLog(server.name, 'out', method, params ?? {});
    const res = server.transport === 'websocket'
      ? await this.sendWs(server, req)
      : await this.sendHttp(server, req);
    if (res.error) {
      this.pushLog(server.name, 'err', method, res.error);
      throw new Error(res.error.message || `Erro MCP (${res.error.code})`);
    }
    this.pushLog(server.name, 'in', method, res.result ?? {});
    return res.result;
  }

  async connect(id: string): Promise<void> {
    const server = this.servers.find((s) => s.id === id);
    if (!server) return;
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
          const ws = new WebSocket(server.url);
          const timeout = window.setTimeout(() => {
            ws.close();
            reject(new Error('Tempo limite ao conectar WebSocket.'));
          }, 10000);
          ws.onopen = () => {
            window.clearTimeout(timeout);
            this.sockets.set(id, ws);
            resolve();
          };
          ws.onerror = () => {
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

  async callTool(serverId: string, toolName: string, args: Record<string, any>): Promise<any> {
    if (serverId === 'orvia-local') {
      const tool = ORVIA_MCP_TOOLS.find((t) => t.name === toolName);
      if (!tool) throw new Error(`Ferramenta local "${toolName}" não encontrada.`);
      this.pushLog('Orvia Host', 'out', `tools/call:${toolName}`, args);
      const res = tool.run(args);
      this.pushLog('Orvia Host', 'in', `tools/call:${toolName}`, res);
      return res;
    }
    const server = this.servers.find((s) => s.id === serverId);
    if (!server) throw new Error('Servidor MCP não encontrado.');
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
}

export const mcpManager = new McpClientManager();
