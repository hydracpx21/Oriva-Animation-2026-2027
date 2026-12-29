import type {
  ExtensionManifest,
  ExtensionPermission,
  InstalledExtension,
} from '../../types';
import { useStudio } from '../../store/studioStore';
import { clock } from '../../store/clock';
import { usePlayMode } from '../../store/playMode';
import { notify } from '../../store/toastStore';
import { mcpManager } from '../mcp/mcpClient';

const STORAGE_KEY = 'orvia_extensions_v2';

export const PERMISSION_LABELS: Record<ExtensionPermission, string> = {
  'scene:read': 'Ler cena e objetos',
  'scene:write': 'Modificar cena e objetos',
  'timeline:control': 'Controlar timeline e keyframes',
  'audio:read': 'Ler áudios e diálogos',
  'mcp:call': 'Executar ferramentas MCP',
  'network:webhook': 'Enviar requisições webhook (HTTP)',
  'ui:notify': 'Exibir notificações no console',
};

function buildDefaultConfig(manifest: ExtensionManifest): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const field of manifest.configSchema ?? []) {
    out[field.key] = field.defaultValue;
  }
  return out;
}

export function validateExtensionManifest(raw: any): { ok: true; manifest: ExtensionManifest } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'Manifesto JSON inválido.' };
  const id = String(raw.id || '').trim();
  const name = String(raw.name || '').trim();
  const version = String(raw.version || '1.0.0').trim();
  if (!id || !/^[a-zA-Z0-9._-]+$/.test(id)) {
    return { ok: false, error: 'ID inválido (use letras, números, ponto, hífen ou underline).' };
  }
  if (!name) return { ok: false, error: 'Informe o nome da extensão.' };

  const allowedPerms: ExtensionPermission[] = [
    'scene:read', 'scene:write', 'timeline:control', 'audio:read', 'mcp:call', 'network:webhook', 'ui:notify',
  ];
  const permissions: ExtensionPermission[] = Array.isArray(raw.permissions)
    ? raw.permissions.filter((p: any) => allowedPerms.includes(p))
    : ['ui:notify'];

  const kind: ExtensionManifest['kind'] =
    raw.kind === 'webhook' || raw.kind === 'integration' ? raw.kind : 'plugin';

  const manifest: ExtensionManifest = {
    id,
    name,
    version,
    author: String(raw.author || 'Personalizada').trim(),
    description: String(raw.description || '').trim(),
    kind,
    permissions,
    configSchema: Array.isArray(raw.configSchema) ? raw.configSchema : [],
    commands: Array.isArray(raw.commands) ? raw.commands : [],
    webhookUrl: typeof raw.webhookUrl === 'string' ? raw.webhookUrl.trim() : undefined,
    webhookEvents: Array.isArray(raw.webhookEvents) ? raw.webhookEvents : undefined,
    script: typeof raw.script === 'string' ? raw.script : undefined,
  };
  return { ok: true, manifest };
}

function loadInstalled(): InstalledExtension[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveInstalled(items: InstalledExtension[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch { /* ignore quota */ }
}

function validateWebhookUrl(url: string): boolean {
  try {
    const u = new URL(url.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export interface ExtensionLogEntry {
  id: string;
  time: string;
  extName: string;
  message: string;
  level: 'info' | 'error';
}

class ExtensionManager {
  private items: InstalledExtension[] = loadInstalled();
  private logs: ExtensionLogEntry[] = [];
  private listeners = new Set<() => void>();

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  private emit() {
    for (const fn of this.listeners) fn();
  }

  private log(extName: string, message: string, level: 'info' | 'error' = 'info', toast = false) {
    const time = new Date().toLocaleTimeString('pt-BR', { hour12: false });
    this.logs = [{ id: `${Date.now()}-${Math.random()}`, time, extName, message, level }, ...this.logs].slice(0, 60);
    useStudio.getState().log(`[EXT:${extName}] ${message}`);
    if (toast) {
      notify(message, { title: extName, variant: level === 'error' ? 'error' : 'success' });
    }
    this.emit();
  }

  getAll(): InstalledExtension[] { return this.items; }
  getLogs(): ExtensionLogEntry[] { return this.logs; }

  install(manifestInput: any): { ok: true; ext: InstalledExtension } | { ok: false; error: string } {
    const v = validateExtensionManifest(manifestInput);
    if (!v.ok) return v;
    const existingIdx = this.items.findIndex((i) => i.manifest.id === v.manifest.id);
    const ext: InstalledExtension = {
      manifest: v.manifest,
      enabled: true,
      config: existingIdx >= 0
        ? { ...buildDefaultConfig(v.manifest), ...this.items[existingIdx].config }
        : buildDefaultConfig(v.manifest),
      installedAt: Date.now(),
    };
    if (existingIdx >= 0) {
      this.items = this.items.map((item, idx) => (idx === existingIdx ? ext : item));
    } else {
      this.items = [...this.items, ext];
    }
    saveInstalled(this.items);
    this.log(ext.manifest.name, `Extensão v${ext.manifest.version} instalada.`);
    return { ok: true, ext };
  }

  setEnabled(id: string, enabled: boolean) {
    this.items = this.items.map((i) => (i.manifest.id === id ? { ...i, enabled } : i));
    saveInstalled(this.items);
    const found = this.items.find((i) => i.manifest.id === id);
    if (found) this.log(found.manifest.name, enabled ? 'Ativada.' : 'Desativada.');
  }

  updateConfig(id: string, key: string, value: string | number | boolean) {
    this.items = this.items.map((i) =>
      i.manifest.id === id ? { ...i, config: { ...i.config, [key]: value } } : i,
    );
    saveInstalled(this.items);
    this.emit();
  }

  remove(id: string) {
    const found = this.items.find((i) => i.manifest.id === id);
    this.items = this.items.filter((i) => i.manifest.id !== id);
    saveInstalled(this.items);
    if (found) this.log(found.manifest.name, 'Removida.', 'info', true);
    else this.emit();
  }

  updateScript(id: string, script: string) {
    this.items = this.items.map((i) =>
      i.manifest.id === id ? { ...i, manifest: { ...i.manifest, script }, lastError: undefined } : i,
    );
    saveInstalled(this.items);
    const found = this.items.find((i) => i.manifest.id === id);
    if (found) this.log(found.manifest.name, 'Script atualizado.', 'info', true);
    else this.emit();
  }

  clearLogs() {
    this.logs = [];
    this.emit();
  }

  private async runHostRpc(ext: InstalledExtension, method: string, args: any[]): Promise<any> {
    const perms = new Set(ext.manifest.permissions);
    const st = useStudio.getState();
    const p = st.project;
    const requirePerm = (perm: ExtensionPermission) => {
      if (!perms.has(perm)) throw new Error(`Permissão "${perm}" não declarada pelo manifesto.`);
    };

    switch (method) {
      case 'getSceneSummary':
        requirePerm('scene:read');
        return {
          id: p?.id ?? null,
          name: p?.name ?? null,
          frame: Math.round(clock.frame),
          fps: p?.render.fps ?? 30,
          objectCount: p?.objects.length ?? 0,
          selectedIds: st.selection.objectIds,
        };
      case 'listObjects':
        requirePerm('scene:read');
        return (p?.objects ?? []).map((o) => ({
          id: o.id,
          name: o.name,
          kind: o.kind,
          position: o.transform.position,
          rotation: o.transform.rotation,
          scale: o.transform.scale,
        }));
      case 'getSelection':
        requirePerm('scene:read');
        return st.selection.objectIds;
      case 'selectObject':
        requirePerm('scene:read');
        st.setSelection(Array.isArray(args[0]) ? args[0] : (args[0] ? [String(args[0])] : []));
        return true;
      case 'createPrimitive':
        requirePerm('scene:write');
        st.addPrimitive(String(args[0] || 'cube'));
        return useStudio.getState().selection.objectIds[0] ?? null;
      case 'createLight':
        requirePerm('scene:write');
        st.addLight((args[0] as any) || 'point');
        return useStudio.getState().selection.objectIds[0] ?? null;
      case 'createCamera':
        requirePerm('scene:write');
        st.addCamera();
        return useStudio.getState().selection.objectIds[0] ?? null;
      case 'duplicateSelected':
        requirePerm('scene:write');
        st.duplicateSelected();
        return useStudio.getState().selection.objectIds;
      case 'deleteObject':
        requirePerm('scene:write');
        if (args[0]) st.setSelection([String(args[0])]);
        st.deleteSelected();
        return true;
      case 'setTransform': {
        requirePerm('scene:write');
        const id = String(args[0]);
        const patch = args[1] || {};
        const obj = p?.objects.find((o) => o.id === id);
        if (!obj) throw new Error('Objeto não encontrado.');
        st.setTransform(id, {
          position: patch.position ?? obj.transform.position,
          rotation: patch.rotation ?? obj.transform.rotation,
          scale: patch.scale ?? obj.transform.scale,
        }, false);
        return true;
      }
      case 'setMaterial': {
        requirePerm('scene:write');
        const matId = String(args[0] || st.activeMaterialId || '');
        if (!matId) throw new Error('Material não especificado.');
        st.updateMaterial(matId, args[1] || {}, false);
        return true;
      }
      case 'setEnvironment':
        requirePerm('scene:write');
        st.updateEnvironment(args[0] || {}, false);
        return true;
      case 'setPhysics':
        requirePerm('scene:write');
        st.updatePhysics(args[0] || {}, false);
        return true;
      case 'setExpression':
        requirePerm('scene:write');
        st.setExpression(String(args[0]), args[1], Number(args[2]) || 0, false);
        return true;
      case 'setLight': {
        requirePerm('scene:write');
        const id = String(args[0]);
        const patch = args[1] || {};
        const obj = p?.objects.find((o) => o.id === id && o.kind === 'light');
        if (!obj?.light) throw new Error('Luz não encontrada.');
        st.updateObject(id, { light: { ...obj.light, ...patch } }, false);
        return true;
      }
      case 'applyImpulse': {
        requirePerm('scene:write');
        const id = String(args[0]);
        const vx = Number(args[1]) || 0;
        const vy = Number(args[2]) || 0;
        const vz = Number(args[3]) || 0;
        const rt = (await import('../render/bridge')).getViewportRenderer()?.runtime;
        if (!rt) return false;
        const { Vector3 } = await import('three');
        const v = new Vector3(vx, vy, vz);
        const len = Math.max(0.1, v.length());
        return rt.applyPlayImpulse(id, v, len);
      }
      case 'setFrame':
        requirePerm('timeline:control');
        clock.setFrame(Number(args[0]) || 0);
        return clock.frame;
      case 'addKeyframe':
        requirePerm('timeline:control');
        st.keyframeObject(String(args[0]), Array.isArray(args[1]) ? args[1] : ['position', 'rotation', 'scale']);
        return true;
      case 'playPause':
        requirePerm('timeline:control');
        if (args[0] === 'play') usePlayMode.getState().play();
        else if (args[0] === 'pause') usePlayMode.getState().pause();
        else if (args[0] === 'stop') usePlayMode.getState().stop();
        else if (args[0] === 'restart') usePlayMode.getState().restart();
        else usePlayMode.getState().togglePlayPause();
        return usePlayMode.getState().status === 'playing';
      case 'getDialogues':
        requirePerm('audio:read');
        return p?.dialogues ?? [];
      case 'callMcp': {
        requirePerm('mcp:call');
        const targetServer = String(args[0] || 'orvia-local');
        const granted = ext.manifest.permissions.filter((p) =>
          p === 'scene:read' || p === 'scene:write' || p === 'timeline:control' || p === 'audio:read',
        );
        return mcpManager.callTool(
          targetServer,
          String(args[1]),
          args[2] ?? {},
          targetServer === 'orvia-local' ? { grantedPermissions: granted } : undefined,
        );
      }
      case 'notify':
        requirePerm('ui:notify');
        this.log(ext.manifest.name, String(args[0] ?? ''), 'info', true);
        return true;
      default:
        throw new Error(`Método host não suportado: ${method}`);
    }
  }

  private runInSandboxedWorker(ext: InstalledExtension, commandId: string): Promise<void> {
    const code = ext.manifest.script || '';
    const workerSource = `
      let nextId = 1;
      const waiting = new Map();
      self.onmessage = async (ev) => {
        const msg = ev.data;
        if (msg.type === 'rpc-reply') {
          const entry = waiting.get(msg.id);
          if (!entry) return;
          waiting.delete(msg.id);
          if (msg.error) entry.reject(new Error(msg.error));
          else entry.resolve(msg.result);
          return;
        }
        if (msg.type === 'run') {
          const call = (method, ...args) => new Promise((resolve, reject) => {
            const id = nextId++;
            waiting.set(id, { resolve, reject });
            self.postMessage({ type: 'rpc', id, method, args });
          });
          const orvia = {
            getSceneSummary: () => call('getSceneSummary'),
            listObjects: () => call('listObjects'),
            getSelection: () => call('getSelection'),
            selectObject: (id) => call('selectObject', id),
            createPrimitive: (kind) => call('createPrimitive', kind),
            createLight: (type) => call('createLight', type),
            createCamera: () => call('createCamera'),
            duplicateSelected: () => call('duplicateSelected'),
            deleteObject: (id) => call('deleteObject', id),
            setTransform: (id, patch) => call('setTransform', id, patch),
            setMaterial: (id, patch) => call('setMaterial', id, patch),
            setEnvironment: (patch) => call('setEnvironment', patch),
            setPhysics: (patch) => call('setPhysics', patch),
            setExpression: (id, expr, val) => call('setExpression', id, expr, val),
            setLight: (id, patch) => call('setLight', id, patch),
            applyImpulse: (id, vx, vy, vz) => call('applyImpulse', id, vx, vy, vz),
            setFrame: (f) => call('setFrame', f),
            addKeyframe: (id, paths) => call('addKeyframe', id, paths),
            playPause: (action) => call('playPause', action),
            getDialogues: () => call('getDialogues'),
            callMcp: (serverId, tool, args) => call('callMcp', serverId, tool, args),
            notify: (message) => call('notify', message),
          };
          try {
            const fn = new Function('orvia', 'config', 'commandId', 'return (async () => { ' + msg.code + ' })();');
            const out = await fn(orvia, msg.config, msg.commandId);
            self.postMessage({ type: 'done', out: out === undefined ? null : out });
          } catch (err) {
            self.postMessage({ type: 'error', error: err && err.message ? err.message : String(err) });
          }
        }
      };
    `;
    const blob = new Blob([workerSource], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);

    return new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        worker.terminate();
        URL.revokeObjectURL(url);
        reject(new Error('Tempo limite da extensão excedido (15s).'));
      }, 15000);

      const cleanup = () => {
        window.clearTimeout(timeout);
        worker.terminate();
        URL.revokeObjectURL(url);
      };

      worker.onmessage = async (ev) => {
        const msg = ev.data;
        if (msg.type === 'rpc') {
          try {
            const result = await this.runHostRpc(ext, msg.method, msg.args ?? []);
            worker.postMessage({ type: 'rpc-reply', id: msg.id, result });
          } catch (err: any) {
            worker.postMessage({ type: 'rpc-reply', id: msg.id, error: err?.message ?? String(err) });
          }
        } else if (msg.type === 'done') {
          cleanup();
          if (msg.out !== null && msg.out !== undefined) {
            this.log(ext.manifest.name, `Resultado: ${typeof msg.out === 'string' ? msg.out : JSON.stringify(msg.out)}`);
          }
          resolve();
        } else if (msg.type === 'error') {
          cleanup();
          reject(new Error(msg.error));
        }
      };

      worker.onerror = (err) => {
        cleanup();
        reject(new Error(err.message || 'Erro no Worker isolado.'));
      };

      worker.postMessage({ type: 'run', code, config: ext.config, commandId });
    });
  }

  private async sendWebhook(ext: InstalledExtension, eventName: string, extra?: Record<string, any>) {
    const url = String(ext.config.url || ext.manifest.webhookUrl || '').trim();
    if (!url || !validateWebhookUrl(url)) {
      throw new Error('Configure uma URL HTTP/HTTPS válida para o webhook.');
    }
    const p = useStudio.getState().project;
    const payload: Record<string, any> = {
      source: 'orvia-animation',
      event: eventName,
      timestamp: new Date().toISOString(),
      project: p ? { id: p.id, name: p.name, frame: Math.round(clock.frame), fps: p.render.fps, objectCount: p.objects.length } : null,
      extra: extra ?? null,
    };
    if (ext.config.includeObjects && p) {
      payload.objects = p.objects.map((o) => ({ id: o.id, name: o.name, kind: o.kind }));
    }
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`Webhook retornou HTTP ${res.status}.`);
    this.log(ext.manifest.name, `Evento "${eventName}" enviado (HTTP ${res.status}).`);
  }

  async runCommand(id: string, commandId: string): Promise<void> {
    const ext = this.items.find((i) => i.manifest.id === id);
    if (!ext) return;
    if (!ext.enabled) {
      this.log(ext.manifest.name, 'Ative a extensão antes de executar comandos.', 'error');
      return;
    }

    try {
      if (ext.manifest.kind === 'webhook') {
        await this.sendWebhook(ext, 'manual', { commandId });
      } else if (ext.manifest.script?.trim()) {
        await this.runInSandboxedWorker(ext, commandId);
      } else {
        throw new Error('Extensão sem script ou endpoint configurado.');
      }

      this.items = this.items.map((i) =>
        i.manifest.id === id ? { ...i, lastRunAt: Date.now(), lastError: undefined } : i,
      );
      saveInstalled(this.items);
      this.emit();
    } catch (e: any) {
      const msg = e?.message || 'Erro ao executar extensão.';
      this.items = this.items.map((i) =>
        i.manifest.id === id ? { ...i, lastError: msg } : i,
      );
      saveInstalled(this.items);
      this.log(ext.manifest.name, msg, 'error', true);
    }
  }

  emitEvent(eventName: 'onSave' | 'onRender' | 'onDialogue', extra?: Record<string, any>) {
    for (const ext of this.items) {
      if (!ext.enabled || ext.manifest.kind !== 'webhook') continue;
      if (ext.manifest.webhookEvents?.includes(eventName)) {
        void this.sendWebhook(ext, eventName, extra).catch((e) => {
          this.log(ext.manifest.name, e?.message ?? 'Falha ao enviar webhook.', 'error');
        });
      }
    }
  }
}

export const extensionManager = new ExtensionManager();
