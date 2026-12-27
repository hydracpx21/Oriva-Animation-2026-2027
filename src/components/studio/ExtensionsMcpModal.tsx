import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, CheckCircle2, Code2, Copy, Download, Play, Plug, Plus, Puzzle,
  RotateCcw, Save, Settings2, Shield, Trash2, Upload, XCircle,
} from 'lucide-react';
import {
  extensionManager,
  PERMISSION_LABELS,
  STARTER_EXTENSIONS,
} from '../../engine/extensions/extensionManager';
import { mcpManager, ORVIA_MCP_TOOLS } from '../../engine/mcp/mcpClient';
import { downloadText } from '../../storage/projectStorage';
import { useStudio } from '../../store/studioStore';
import { notify } from '../../store/toastStore';
import type { ExtensionManifest, InstalledExtension, McpTransport } from '../../types';
import { Modal, SelectField, Toggle } from '../ui/controls';

const DEFAULT_TOOL_ARGS: Record<string, Record<string, any>> = {
  'orvia.get_scene_summary': {},
  'orvia.list_objects': {},
  'orvia.create_primitive': { kind: 'sphere' },
  'orvia.create_light': { type: 'point' },
  'orvia.set_light': { objectId: '', patch: { color: '#ffffff', intensity: 2, distance: 18, angle: 0.65, penumbra: 0.35, temperature: 5600, useTemperature: false } },
  'orvia.create_camera': {},
  'orvia.delete_object': { objectId: '' },
  'orvia.set_transform': { objectId: '', position: [0, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  'orvia.set_material': { materialId: '', color: '#8b7cff', roughness: 0.4, metallic: 0.1 },
  'orvia.set_environment': { patch: { ambientIntensity: 0.8, fogEnabled: false } },
  'orvia.set_physics': { enabled: true, gravity: 9.81, friction: 0.5, restitution: 0.3 },
  'orvia.set_expression': { objectId: '', expression: 'smile', value: 0.8 },
  'orvia.set_frame': { frame: 30 },
  'orvia.play_pause': { action: 'play' },
  'orvia.add_keyframe': { objectId: '', paths: ['position', 'rotation', 'scale'] },
  'orvia.add_dialogue': { speaker: 'Personagem', text: 'Olá, bem-vindo à cena!', startFrame: 0, endFrame: 60, emotion: 'happy' },
  'orvia.apply_lipsync': { dialogueId: '', intensity: 1 },
  'orvia.list_audio_clips': {},
  'orvia.update_style': { patch: { outlineEnabled: true, outlineWidth: 1.5 } },
};

export function ExtensionsMcpModal({
  initialTab = 'extensions',
  onClose,
}: {
  initialTab?: 'extensions' | 'mcp';
  onClose: () => void;
}) {
  const project = useStudio((s) => s.project);
  const [tab, setTab] = useState<'extensions' | 'mcp'>(initialTab);
  const [, setTick] = useState(0);
  const rerender = () => setTick((n) => n + 1);

  // Extensions UI state
  const [extView, setExtView] = useState<'installed' | 'install' | 'webhook'>('installed');
  const [expandedExtId, setExpandedExtId] = useState<string | null>(null);
  const [editingScriptId, setEditingScriptId] = useState<string | null>(null);
  const [scriptDraft, setScriptDraft] = useState('');
  const [manifestText, setManifestText] = useState('');
  const [whName, setWhName] = useState('Integração Externa');
  const [whUrl, setWhUrl] = useState('');
  const [whEvents, setWhEvents] = useState<Array<'onSave' | 'onRender' | 'onDialogue' | 'manual'>>(['onSave', 'manual']);
  const fileRef = useRef<HTMLInputElement>(null);

  // MCP UI state
  const [srvName, setSrvName] = useState('');
  const [srvUrl, setSrvUrl] = useState('');
  const [srvTransport, setSrvTransport] = useState<McpTransport>('http');
  const [srvToken, setSrvToken] = useState('');
  const [selectedServerId, setSelectedServerId] = useState<string>('orvia-local');
  const [selectedToolName, setSelectedToolName] = useState<string>(ORVIA_MCP_TOOLS[0].name);
  const [toolArgsMode, setToolArgsMode] = useState<'form' | 'json'>('form');
  const [toolFormArgs, setToolFormArgs] = useState<Record<string, any>>({});
  const [toolArgsText, setToolArgsText] = useState('{}');
  const [toolResult, setToolResult] = useState<string | null>(null);
  const [hostPing, setHostPing] = useState<string | null>(null);

  useEffect(() => {
    const u1 = extensionManager.subscribe(rerender);
    const u2 = mcpManager.subscribe(rerender);
    return () => { u1(); u2(); };
  }, []);

  const extensions = extensionManager.getAll();
  const extLogs = extensionManager.getLogs();
  const servers = mcpManager.getServers();
  const mcpLogs = mcpManager.getLogs();

  const objectOptions = useMemo(
    () => (project?.objects ?? []).map((o) => ({ value: o.id, label: `${o.name} (${o.kind})` })),
    [project?.objects],
  );
  const dialogueOptions = useMemo(
    () => (project?.dialogues ?? []).map((d) => ({ value: d.id, label: `${d.speaker}: ${d.text.slice(0, 28)}` })),
    [project?.dialogues],
  );

  // Auto-seed structured form args when tool changes.
  useEffect(() => {
    const base = structuredClone(DEFAULT_TOOL_ARGS[selectedToolName] ?? {});
    if ('objectId' in base && !base.objectId) {
      if (selectedToolName === 'orvia.set_light') {
        const firstLight = project?.objects.find((o) => o.kind === 'light');
        if (firstLight) base.objectId = firstLight.id;
        else if (objectOptions[0]) base.objectId = objectOptions[0].value;
      } else if (objectOptions[0]) {
        base.objectId = objectOptions[0].value;
      }
    }
    if ('dialogueId' in base && !base.dialogueId && dialogueOptions[0]) base.dialogueId = dialogueOptions[0].value;
    setToolFormArgs(base);
    setToolArgsText(JSON.stringify(base, null, 2));
  }, [selectedToolName, objectOptions.length, dialogueOptions.length, project?.objects]);

  const installManifestObj = (raw: any) => {
    const res = extensionManager.install(raw);
    if (!res.ok) notify(res.error, { title: 'Erro ao instalar extensão', variant: 'error' });
    else {
      notify(`Extensão "${res.ext.manifest.name}" instalada e ativa.`, { title: 'Extensão instalada', variant: 'success' });
      setExtView('installed');
      setManifestText('');
    }
  };

  const handleInstallFile = async (file: File | null) => {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      installManifestObj(parsed);
    } catch {
      notify('Arquivo JSON inválido.', { title: 'Erro ao carregar plugin', variant: 'error' });
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const createWebhookExt = () => {
    if (!whUrl.trim()) {
      notify('Informe uma URL HTTP/HTTPS válida para criar o webhook.', { title: 'URL necessária', variant: 'warning' });
      return;
    }
    const id = `custom.webhook-${Date.now().toString(36)}`;
    const manifest: ExtensionManifest = {
      id,
      name: whName.trim() || 'Webhook',
      version: '1.0.0',
      author: 'Usuário',
      description: `Envia eventos para ${whUrl.trim()}`,
      kind: 'webhook',
      permissions: ['scene:read', 'network:webhook', 'ui:notify'],
      configSchema: [
        { key: 'url', label: 'URL do Webhook', type: 'string', defaultValue: whUrl.trim() },
        { key: 'includeObjects', label: 'Incluir lista de objetos', type: 'boolean', defaultValue: false },
      ],
      commands: [{ id: 'send-now', label: 'Disparar agora' }],
      webhookUrl: whUrl.trim(),
      webhookEvents: whEvents,
    };
    installManifestObj(manifest);
    setWhUrl('');
  };

  const toggleWhEvent = (ev: 'onSave' | 'onRender' | 'onDialogue' | 'manual') => {
    setWhEvents((prev) => (prev.includes(ev) ? prev.filter((x) => x !== ev) : [...prev, ev]));
  };

  const activeTools = selectedServerId === 'orvia-local'
    ? ORVIA_MCP_TOOLS
    : mcpManager.getState(selectedServerId).tools;

  // Keep selectedToolName valid when connecting or switching between local/external MCP servers.
  useEffect(() => {
    if (activeTools.length && !activeTools.some((t) => t.name === selectedToolName)) {
      setSelectedToolName(activeTools[0].name);
    }
  }, [selectedServerId, activeTools, selectedToolName]);

  const updateFormArg = (key: string, value: any) => {
    setToolFormArgs((prev) => {
      const next = { ...prev, [key]: value };
      setToolArgsText(JSON.stringify(next, null, 2));
      return next;
    });
  };

  const runTool = async () => {
    try {
      const args = toolArgsMode === 'json'
        ? (toolArgsText.trim() ? JSON.parse(toolArgsText) : {})
        : toolFormArgs;
      const out = await mcpManager.callTool(selectedServerId, selectedToolName, args);
      setToolResult(JSON.stringify(out, null, 2));
      notify(`Ferramenta "${selectedToolName}" executada.`, { title: 'MCP', variant: 'success' });
    } catch (e: any) {
      const msg = e?.message ?? 'Falha ao executar ferramenta.';
      setToolResult(`Erro: ${msg}`);
      notify(msg, { title: 'Erro MCP', variant: 'error' });
    }
  };

  const testLocalHost = async () => {
    setHostPing('Testando canal local…');
    const res = await mcpManager.pingLocalHost();
    if (res.ok) {
      const msg = `Host ativo · ${res.toolCount} ferramentas · ${res.latencyMs}ms`;
      setHostPing(msg);
      notify(msg, { title: 'Host MCP verificado', variant: 'success' });
    } else {
      setHostPing('Host local não respondeu neste ambiente.');
      notify('BroadcastChannel indisponível ou sem resposta.', { title: 'MCP Local', variant: 'warning' });
    }
  };

  const renderConfigField = (ext: InstalledExtension, f: ExtensionManifest['configSchema'][number]) => {
    const val = ext.config[f.key] ?? f.defaultValue;
    if (f.type === 'boolean') {
      return (
        <div key={f.key} className="ext-cfg-row">
          <span>{f.label}</span>
          <Toggle on={Boolean(val)} label={f.label} onChange={(v) => extensionManager.updateConfig(ext.manifest.id, f.key, v)} />
        </div>
      );
    }
    if (f.type === 'select' && f.options) {
      return (
        <div key={f.key} className="ext-cfg-row">
          <span>{f.label}</span>
          <SelectField
            size="xs"
            style={{ width: 150 }}
            value={String(val)}
            onChange={(v) => extensionManager.updateConfig(ext.manifest.id, f.key, v)}
            options={f.options}
          />
        </div>
      );
    }
    if (f.type === 'color') {
      return (
        <div key={f.key} className="ext-cfg-row">
          <span>{f.label}</span>
          <input
            type="color"
            value={String(val || '#8b7cff')}
            onChange={(e) => extensionManager.updateConfig(ext.manifest.id, f.key, e.target.value)}
          />
        </div>
      );
    }
    return (
      <div key={f.key} className="ext-cfg-row">
        <span>{f.label}</span>
        <input
          className="input"
          style={{ width: 190, height: 26 }}
          type={f.type === 'number' ? 'number' : 'text'}
          min={f.min}
          max={f.max}
          step={f.step}
          value={String(val ?? '')}
          onChange={(e) => {
            const next = f.type === 'number' ? Number(e.target.value) : e.target.value;
            extensionManager.updateConfig(ext.manifest.id, f.key, next);
          }}
        />
      </div>
    );
  };

  const renderToolForm = () => {
    if (selectedServerId !== 'orvia-local') {
      const toolDef = activeTools.find((t) => t.name === selectedToolName);
      const props = (toolDef?.inputSchema as any)?.properties as Record<string, any> | undefined;
      if (!props || !Object.keys(props).length) {
        return (
          <div className="mcp-form-hint">
            {activeTools.length
              ? 'Esta ferramenta externa não exige parâmetros (ou use o modo JSON).'
              : 'Conecte o servidor MCP para carregar suas ferramentas reais.'}
          </div>
        );
      }
      return (
        <div className="mcp-form-grid">
          {Object.entries(props).map(([key, schema]) => {
            const type = schema?.type;
            if (type === 'boolean') {
              return (
                <div key={key} className="ext-cfg-row">
                  <span>{key}</span>
                  <Toggle
                    on={Boolean(toolFormArgs[key] ?? schema?.default ?? false)}
                    label={key}
                    onChange={(v) => updateFormArg(key, v)}
                  />
                </div>
              );
            }
            if (type === 'number' || type === 'integer') {
              return (
                <label key={key} className="ext-field">
                  <span>{key}</span>
                  <input
                    className="input"
                    type="number"
                    value={Number(toolFormArgs[key] ?? schema?.default ?? 0)}
                    onChange={(e) => updateFormArg(key, Number(e.target.value) || 0)}
                  />
                </label>
              );
            }
            if (Array.isArray(schema?.enum)) {
              return (
                <label key={key} className="ext-field">
                  <span>{key}</span>
                  <SelectField
                    size="sm"
                    value={String(toolFormArgs[key] ?? schema.enum[0] ?? '')}
                    onChange={(v) => updateFormArg(key, v)}
                    options={schema.enum.map((v: any) => ({ value: String(v), label: String(v) }))}
                  />
                </label>
              );
            }
            return (
              <label key={key} className="ext-field">
                <span>{key}</span>
                <input
                  className="input"
                  value={String(toolFormArgs[key] ?? schema?.default ?? '')}
                  placeholder={schema?.description || key}
                  onChange={(e) => updateFormArg(key, e.target.value)}
                />
              </label>
            );
          })}
        </div>
      );
    }
    switch (selectedToolName) {
      case 'orvia.get_scene_summary':
      case 'orvia.list_objects':
      case 'orvia.list_audio_clips':
      case 'orvia.create_camera':
        return <div className="mcp-form-hint">Esta ferramenta não precisa de parâmetros. Clique em executar para aplicar na cena real.</div>;
      case 'orvia.create_primitive':
        return (
          <div className="mcp-form-grid">
            <label className="ext-field">
              <span>Tipo de primitiva</span>
              <SelectField
                size="sm"
                value={String(toolFormArgs.kind ?? 'sphere')}
                onChange={(v) => updateFormArg('kind', v)}
                options={[
                  { value: 'cube', label: 'Cubo' },
                  { value: 'sphere', label: 'Esfera' },
                  { value: 'cylinder', label: 'Cilindro' },
                  { value: 'cone', label: 'Cone' },
                  { value: 'torus', label: 'Toro' },
                  { value: 'plane', label: 'Plano' },
                  { value: 'capsule', label: 'Cápsula' },
                ]}
              />
            </label>
          </div>
        );
      case 'orvia.create_light':
        return (
          <div className="mcp-form-grid">
            <label className="ext-field">
              <span>Tipo de luz</span>
              <SelectField
                size="sm"
                value={String(toolFormArgs.type ?? 'point')}
                onChange={(v) => updateFormArg('type', v)}
                options={[
                  { value: 'point', label: 'Pontual' },
                  { value: 'directional', label: 'Direcional (Sol)' },
                  { value: 'spot', label: 'Spot' },
                  { value: 'area', label: 'Área (Softbox)' },
                  { value: 'ambient', label: 'Ambiente' },
                ]}
              />
            </label>
          </div>
        );
      case 'orvia.set_light': {
        const patch = (toolFormArgs.patch && typeof toolFormArgs.patch === 'object') ? toolFormArgs.patch : {};
        const setPatch = (k: string, val: any) => updateFormArg('patch', { ...patch, [k]: val });
        const lightOptions = (project?.objects ?? [])
          .filter((o) => o.kind === 'light')
          .map((o) => ({ value: o.id, label: o.name }));
        return (
          <div className="mcp-form-grid">
            <label className="ext-field">
              <span>Luz da cena</span>
              <SelectField
                size="sm"
                value={String(toolFormArgs.objectId ?? '')}
                placeholder={lightOptions.length ? 'Selecione uma luz…' : 'Nenhuma luz na cena'}
                onChange={(v) => updateFormArg('objectId', v)}
                options={lightOptions.length ? lightOptions : objectOptions}
              />
            </label>
            <div className="mcp-two-col">
              <label className="ext-field">
                <span>Cor</span>
                <input className="input" type="color" value={String(patch.color ?? '#ffffff')} onChange={(e) => setPatch('color', e.target.value)} />
              </label>
              <label className="ext-field">
                <span>Intensidade</span>
                <input className="input" type="number" min={0} max={50} step={0.1} value={Number(patch.intensity ?? 2)} onChange={(e) => setPatch('intensity', Number(e.target.value) || 0)} />
              </label>
            </div>
            <div className="mcp-xyz-row">
              <label className="ext-field">
                <span>Alcance</span>
                <input className="input" type="number" min={0} max={200} step={0.5} value={Number(patch.distance ?? 18)} onChange={(e) => setPatch('distance', Number(e.target.value) || 0)} />
              </label>
              <label className="ext-field">
                <span>Ângulo (rad)</span>
                <input className="input" type="number" min={0.05} max={1.55} step={0.05} value={Number(patch.angle ?? 0.65)} onChange={(e) => setPatch('angle', Number(e.target.value) || 0.05)} />
              </label>
              <label className="ext-field">
                <span>Suavidade</span>
                <input className="input" type="number" min={0} max={1} step={0.05} value={Number(patch.penumbra ?? 0.35)} onChange={(e) => setPatch('penumbra', Math.max(0, Math.min(1, Number(e.target.value) || 0)))} />
              </label>
            </div>
            <div className="mcp-two-col">
              <label className="ext-field">
                <span>Temperatura (K)</span>
                <input className="input" type="number" min={1500} max={15000} step={100} value={Number(patch.temperature ?? 5600)} onChange={(e) => setPatch('temperature', Number(e.target.value) || 5600)} />
              </label>
              <div className="ext-cfg-row" style={{ alignSelf: 'end', height: 32 }}>
                <span>Usar Kelvin</span>
                <Toggle on={Boolean(patch.useTemperature)} label="Usar Kelvin" onChange={(v) => setPatch('useTemperature', v)} />
              </div>
            </div>
          </div>
        );
      }
      case 'orvia.delete_object':
        return (
          <div className="mcp-form-grid">
            <label className="ext-field">
              <span>Objeto</span>
              <SelectField
                size="sm"
                value={String(toolFormArgs.objectId ?? '')}
                placeholder="Selecione…"
                onChange={(v) => updateFormArg('objectId', v)}
                options={objectOptions}
              />
            </label>
          </div>
        );
      case 'orvia.set_material':
        return (
          <div className="mcp-form-grid">
            <label className="ext-field">
              <span>Cor</span>
              <input className="input" type="color" value={String(toolFormArgs.color ?? '#8b7cff')} onChange={(e) => updateFormArg('color', e.target.value)} />
            </label>
            <div className="mcp-two-col">
              <label className="ext-field">
                <span>Rugosidade (0–1)</span>
                <input className="input" type="number" min={0} max={1} step={0.05} value={Number(toolFormArgs.roughness ?? 0.4)} onChange={(e) => updateFormArg('roughness', Number(e.target.value) || 0)} />
              </label>
              <label className="ext-field">
                <span>Metálico (0–1)</span>
                <input className="input" type="number" min={0} max={1} step={0.05} value={Number(toolFormArgs.metallic ?? 0.1)} onChange={(e) => updateFormArg('metallic', Number(e.target.value) || 0)} />
              </label>
            </div>
          </div>
        );
      case 'orvia.set_physics':
        return (
          <div className="mcp-form-grid">
            <div className="ext-cfg-row">
              <span>Simulação ativa</span>
              <Toggle on={Boolean(toolFormArgs.enabled ?? true)} label="Ativar física" onChange={(v) => updateFormArg('enabled', v)} />
            </div>
            <div className="mcp-xyz-row">
              <label className="ext-field">
                <span>Gravidade</span>
                <input className="input" type="number" step={0.1} value={Number(toolFormArgs.gravity ?? 9.81)} onChange={(e) => updateFormArg('gravity', Number(e.target.value) || 0)} />
              </label>
              <label className="ext-field">
                <span>Atrito</span>
                <input className="input" type="number" step={0.05} min={0} max={1} value={Number(toolFormArgs.friction ?? 0.5)} onChange={(e) => updateFormArg('friction', Number(e.target.value) || 0)} />
              </label>
              <label className="ext-field">
                <span>Restituição</span>
                <input className="input" type="number" step={0.05} min={0} max={1} value={Number(toolFormArgs.restitution ?? 0.3)} onChange={(e) => updateFormArg('restitution', Number(e.target.value) || 0)} />
              </label>
            </div>
          </div>
        );
      case 'orvia.set_transform': {
        const pos = Array.isArray(toolFormArgs.position) ? toolFormArgs.position : [0, 0, 0];
        return (
          <div className="mcp-form-grid">
            <label className="ext-field">
              <span>Objeto</span>
              <SelectField
                size="sm"
                value={String(toolFormArgs.objectId ?? '')}
                placeholder="Selecione um objeto…"
                onChange={(v) => updateFormArg('objectId', v)}
                options={objectOptions}
              />
            </label>
            <div className="mcp-xyz-row">
              {['X', 'Y', 'Z'].map((axis, i) => (
                <label key={axis} className="ext-field">
                  <span>Pos. {axis}</span>
                  <input
                    className="input"
                    type="number"
                    step={0.1}
                    value={Number(pos[i] ?? 0)}
                    onChange={(e) => {
                      const next = [...pos];
                      next[i] = Number(e.target.value) || 0;
                      updateFormArg('position', next);
                    }}
                  />
                </label>
              ))}
            </div>
          </div>
        );
      }
      case 'orvia.set_expression':
        return (
          <div className="mcp-form-grid">
            <label className="ext-field">
              <span>Objeto / Personagem</span>
              <SelectField
                size="sm"
                value={String(toolFormArgs.objectId ?? '')}
                placeholder="Selecione…"
                onChange={(v) => updateFormArg('objectId', v)}
                options={objectOptions}
              />
            </label>
            <div className="mcp-two-col">
              <label className="ext-field">
                <span>Expressão</span>
                <SelectField
                  size="sm"
                  value={String(toolFormArgs.expression ?? 'smile')}
                  onChange={(v) => updateFormArg('expression', v)}
                  options={[
                    { value: 'smile', label: 'Sorriso' },
                    { value: 'frown', label: 'Tristeza' },
                    { value: 'blink', label: 'Piscar' },
                    { value: 'jawOpen', label: 'Abrir boca' },
                    { value: 'browRaise', label: 'Sobrancelha' },
                    { value: 'squint', label: 'Semicerrar' },
                  ]}
                />
              </label>
              <label className="ext-field">
                <span>Intensidade (0–1)</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={1}
                  step={0.05}
                  value={Number(toolFormArgs.value ?? 0.8)}
                  onChange={(e) => updateFormArg('value', Math.max(0, Math.min(1, Number(e.target.value) || 0)))}
                />
              </label>
            </div>
          </div>
        );
      case 'orvia.set_frame':
        return (
          <div className="mcp-form-grid">
            <label className="ext-field">
              <span>Frame de destino</span>
              <input
                className="input"
                type="number"
                min={0}
                step={1}
                value={Number(toolFormArgs.frame ?? 0)}
                onChange={(e) => updateFormArg('frame', Number(e.target.value) || 0)}
              />
            </label>
          </div>
        );
      case 'orvia.play_pause':
        return (
          <div className="mcp-form-grid">
            <label className="ext-field">
              <span>Ação no Play Mode real</span>
              <SelectField
                size="sm"
                value={String(toolFormArgs.action ?? 'play')}
                onChange={(v) => updateFormArg('action', v)}
                options={[
                  { value: 'play', label: 'Play (Executar)' },
                  { value: 'pause', label: 'Pause (Pausar)' },
                  { value: 'stop', label: 'Stop (Parar e restaurar)' },
                  { value: 'restart', label: 'Restart (Reiniciar)' },
                  { value: 'toggle', label: 'Alternar Play/Pause' },
                ]}
              />
            </label>
          </div>
        );
      case 'orvia.add_keyframe':
        return (
          <div className="mcp-form-grid">
            <label className="ext-field">
              <span>Objeto</span>
              <SelectField
                size="sm"
                value={String(toolFormArgs.objectId ?? '')}
                placeholder="Selecione…"
                onChange={(v) => updateFormArg('objectId', v)}
                options={objectOptions}
              />
            </label>
          </div>
        );
      case 'orvia.add_dialogue':
        return (
          <div className="mcp-form-grid">
            <div className="mcp-two-col">
              <label className="ext-field">
                <span>Personagem / Voz</span>
                <input className="input" value={String(toolFormArgs.speaker ?? '')} onChange={(e) => updateFormArg('speaker', e.target.value)} />
              </label>
              <label className="ext-field">
                <span>Emoção</span>
                <SelectField
                  size="sm"
                  value={String(toolFormArgs.emotion ?? 'neutral')}
                  onChange={(v) => updateFormArg('emotion', v)}
                  options={[
                    { value: 'neutral', label: 'Neutra' },
                    { value: 'happy', label: 'Feliz' },
                    { value: 'sad', label: 'Triste' },
                    { value: 'angry', label: 'Brava' },
                    { value: 'surprised', label: 'Surpresa' },
                  ]}
                />
              </label>
            </div>
            <label className="ext-field">
              <span>Texto da fala</span>
              <input className="input" value={String(toolFormArgs.text ?? '')} onChange={(e) => updateFormArg('text', e.target.value)} />
            </label>
            <div className="mcp-two-col">
              <label className="ext-field">
                <span>Frame inicial</span>
                <input className="input" type="number" value={Number(toolFormArgs.startFrame ?? 0)} onChange={(e) => updateFormArg('startFrame', Number(e.target.value) || 0)} />
              </label>
              <label className="ext-field">
                <span>Frame final</span>
                <input className="input" type="number" value={Number(toolFormArgs.endFrame ?? 60)} onChange={(e) => updateFormArg('endFrame', Number(e.target.value) || 60)} />
              </label>
            </div>
          </div>
        );
      case 'orvia.apply_lipsync':
        return (
          <div className="mcp-form-grid">
            <label className="ext-field">
              <span>Diálogo</span>
              <SelectField
                size="sm"
                value={String(toolFormArgs.dialogueId ?? '')}
                placeholder="Cadastre um diálogo primeiro…"
                onChange={(v) => updateFormArg('dialogueId', v)}
                options={dialogueOptions}
              />
            </label>
            <label className="ext-field">
              <span>Intensidade (0.1–2)</span>
              <input className="input" type="number" min={0.1} max={2} step={0.1} value={Number(toolFormArgs.intensity ?? 1)} onChange={(e) => updateFormArg('intensity', Number(e.target.value) || 1)} />
            </label>
          </div>
        );
      default:
        return (
          <textarea
            className="ext-textarea"
            style={{ minHeight: 92, marginTop: 6 }}
            value={toolArgsText}
            onChange={(e) => setToolArgsText(e.target.value)}
            placeholder='{"patch": {"outlineEnabled": true}}'
          />
        );
    }
  };

  return (
    <Modal
      title="Extensões, Plugins & MCP"
      onClose={onClose}
      wide
      footer={<button className="btn primary" onClick={onClose}>Fechar</button>}
    >
      <div className="ext-modal-tabs">
        <button type="button" className={tab === 'extensions' ? 'active' : ''} onClick={() => setTab('extensions')}>
          <Puzzle size={13} /> Extensões & Plugins ({extensions.length})
        </button>
        <button type="button" className={tab === 'mcp' ? 'active' : ''} onClick={() => setTab('mcp')}>
          <Plug size={13} /> MCP · Protocolo Externo ({servers.length + 1})
        </button>
      </div>

      {tab === 'extensions' && (
        <div className="ext-shell">
          <div className="row" style={{ gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
            <button type="button" className={`btn small${extView === 'installed' ? ' active' : ''}`} onClick={() => setExtView('installed')}>
              Instaladas ({extensions.length})
            </button>
            <button type="button" className={`btn small${extView === 'install' ? ' active' : ''}`} onClick={() => setExtView('install')}>
              <Upload size={11} /> Instalar / Templates
            </button>
            <button type="button" className={`btn small${extView === 'webhook' ? ' active' : ''}`} onClick={() => setExtView('webhook')}>
              <Plus size={11} /> Novo Webhook
            </button>
            <span style={{ flex: 1 }} />
            <button
              type="button"
              className="btn small"
              title="Restaurar extensões padrão removidas"
              onClick={() => extensionManager.restoreDefaults()}
            >
              <RotateCcw size={11} /> Restaurar padrões
            </button>
          </div>

          <input
            ref={fileRef}
            type="file"
            accept=".json,.orvia-ext.json"
            hidden
            onChange={(e) => void handleInstallFile(e.target.files?.[0] ?? null)}
          />

          {extView === 'installed' && (
            <>
              {extensions.length === 0 ? (
                <div className="empty-note" style={{ padding: '24px 12px' }}>
                  Nenhuma extensão instalada. Clique em “Restaurar padrões” ou instale um plugin JSON.
                </div>
              ) : (
                <div className="ext-list">
                  {extensions.map((ext) => {
                    const expanded = expandedExtId === ext.manifest.id;
                    const editingScript = editingScriptId === ext.manifest.id;
                    return (
                      <div key={ext.manifest.id} className={`ext-card${ext.enabled ? '' : ' is-disabled'}`}>
                        <div className="ext-card-head">
                          <div style={{ minWidth: 0 }}>
                            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                              <b>{ext.manifest.name}</b>
                              <span className="badge mono">v{ext.manifest.version}</span>
                              <span className="badge">{ext.manifest.kind}</span>
                            </div>
                            <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>{ext.manifest.description}</div>
                          </div>
                          <span style={{ flex: 1 }} />
                          <div className="row" style={{ gap: 5, flex: 'none' }}>
                            <Toggle
                              on={ext.enabled}
                              label={`Ativar ${ext.manifest.name}`}
                              onChange={(v) => extensionManager.setEnabled(ext.manifest.id, v)}
                            />
                            {ext.manifest.script !== undefined && (
                              <button
                                type="button"
                                className={`btn small icon${editingScript ? ' active' : ''}`}
                                title="Editar script do plugin"
                                onClick={() => {
                                  if (editingScript) {
                                    setEditingScriptId(null);
                                  } else {
                                    setEditingScriptId(ext.manifest.id);
                                    setScriptDraft(ext.manifest.script ?? '');
                                  }
                                }}
                              >
                                <Code2 size={12} />
                              </button>
                            )}
                            <button
                              type="button"
                              className={`btn small icon${expanded ? ' active' : ''}`}
                              title="Configurar parâmetros"
                              onClick={() => setExpandedExtId(expanded ? null : ext.manifest.id)}
                            >
                              <Settings2 size={12} />
                            </button>
                            <button
                              type="button"
                              className="btn small icon"
                              title="Remover extensão"
                              onClick={() => extensionManager.remove(ext.manifest.id)}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>

                        <div className="ext-perms">
                          <Shield size={11} />
                          {ext.manifest.permissions.map((perm) => (
                            <span key={perm} className="ext-perm-tag">{PERMISSION_LABELS[perm]}</span>
                          ))}
                        </div>

                        {ext.manifest.commands.length > 0 && (
                          <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 7 }}>
                            {ext.manifest.commands.map((cmd) => (
                              <button
                                key={cmd.id}
                                type="button"
                                className="btn small primary"
                                disabled={!ext.enabled}
                                title={cmd.description}
                                onClick={() => void extensionManager.runCommand(ext.manifest.id, cmd.id)}
                              >
                                <Play size={10} fill="currentColor" /> {cmd.label}
                              </button>
                            ))}
                          </div>
                        )}

                        {ext.lastError && <div className="ext-err">{ext.lastError}</div>}

                        {expanded && (
                          <div className="ext-config-box">
                            <div className="ext-cfg-title">Configurações</div>
                            {ext.manifest.configSchema.length === 0 ? (
                              <div className="muted" style={{ fontSize: 11 }}>Esta extensão não possui campos configuráveis.</div>
                            ) : (
                              ext.manifest.configSchema.map((f) => renderConfigField(ext, f))
                            )}
                          </div>
                        )}

                        {editingScript && (
                          <div className="ext-config-box">
                            <div className="row between">
                              <span className="ext-cfg-title" style={{ marginBottom: 0 }}>Código da Extensão (Worker isolado)</span>
                              <button
                                type="button"
                                className="btn small primary"
                                onClick={() => {
                                  extensionManager.updateScript(ext.manifest.id, scriptDraft);
                                  setEditingScriptId(null);
                                }}
                              >
                                <Save size={11} /> Salvar código
                              </button>
                            </div>
                            <textarea
                              className="ext-textarea"
                              style={{ minHeight: 140 }}
                              value={scriptDraft}
                              onChange={(e) => setScriptDraft(e.target.value)}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {extLogs.length > 0 && (
                <div className="ext-log-box">
                  <div className="ext-cfg-title" style={{ marginBottom: 3 }}>Registro de execução</div>
                  {extLogs.slice(0, 10).map((l) => (
                    <div key={l.id} className={`ext-log-line${l.level === 'error' ? ' err' : ''}`}>
                      <span className="mono">{l.time}</span> <b>[{l.extName}]</b> {l.message}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {extView === 'install' && (
            <div className="ext-install-pane">
              <div className="ext-cfg-title">Modelos funcionais (SDK Orvia)</div>
              <div className="ext-template-grid">
                {STARTER_EXTENSIONS.map((tpl) => (
                  <div key={tpl.id} className="ext-template-card">
                    <b>{tpl.name}</b>
                    <div className="muted" style={{ fontSize: 11 }}>{tpl.description}</div>
                    <div className="row" style={{ gap: 6, marginTop: 6 }}>
                      <button type="button" className="btn small primary" onClick={() => installManifestObj(tpl)}>
                        <Plus size={11} /> Instalar
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => {
                          downloadText(JSON.stringify(tpl, null, 2), `${tpl.id}.orvia-ext.json`);
                          notify(`Manifesto "${tpl.id}.orvia-ext.json" baixado.`, { title: 'Exportação concluída', variant: 'success' });
                        }}
                      >
                        <Download size={11} /> JSON
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="ext-cfg-title" style={{ marginTop: 12 }}>Instalar arquivo ou manifesto JSON personalizado</div>
              <div className="row" style={{ gap: 6, marginBottom: 6 }}>
                <button type="button" className="btn small" onClick={() => fileRef.current?.click()}>
                  <Upload size={11} /> Carregar .orvia-ext.json
                </button>
              </div>
              <textarea
                className="ext-textarea"
                placeholder='{"id":"meu.plugin","name":"Meu Plugin","version":"1.0.0","permissions":["scene:read","ui:notify"],"commands":[{"id":"run","label":"Executar"}],"script":"await orvia.notify(\"Executado!\");"}'
                value={manifestText}
                onChange={(e) => setManifestText(e.target.value)}
              />
              <button
                type="button"
                className="btn small primary"
                disabled={!manifestText.trim()}
                onClick={() => {
                  try {
                    installManifestObj(JSON.parse(manifestText));
                  } catch {
                    notify('JSON inválido. Verifique a sintaxe.', { title: 'Erro no manifesto', variant: 'error' });
                  }
                }}
              >
                Validar e instalar
              </button>
            </div>
          )}

          {extView === 'webhook' && (
            <div className="ext-webhook-pane">
              <label className="ext-field">
                <span>Nome da integração</span>
                <input className="input" value={whName} onChange={(e) => setWhName(e.target.value)} />
              </label>
              <label className="ext-field">
                <span>URL do Webhook (HTTP / HTTPS)</span>
                <input className="input" placeholder="https://seu-app.exemplo/webhook" value={whUrl} onChange={(e) => setWhUrl(e.target.value)} />
              </label>
              <div className="ext-field">
                <span>Eventos disparados</span>
                <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                  {(['onSave', 'onRender', 'onDialogue', 'manual'] as const).map((ev) => (
                    <label key={ev} className="row" style={{ gap: 5, fontSize: 11.5 }}>
                      <input type="checkbox" checked={whEvents.includes(ev)} onChange={() => toggleWhEvent(ev)} />
                      {ev}
                    </label>
                  ))}
                </div>
              </div>
              <button type="button" className="btn small primary" onClick={createWebhookExt}>
                <Plus size={12} /> Criar e instalar integração
              </button>
            </div>
          )}
        </div>
      )}

      {tab === 'mcp' && (
        <div className="mcp-shell">
          <div className="mcp-grid">
            <div className="mcp-col">
              <div className="ext-cfg-title">Conectar servidor MCP (JSON-RPC 2.0)</div>
              <div className="mcp-add-box">
                <input className="input" placeholder="Nome (ex: Blender / Pipeline)" value={srvName} onChange={(e) => setSrvName(e.target.value)} />
                <input className="input" placeholder="https://... ou ws://localhost:8765" value={srvUrl} onChange={(e) => setSrvUrl(e.target.value)} />
                <div className="row" style={{ gap: 6 }}>
                  <SelectField
                    size="sm"
                    style={{ width: 120 }}
                    value={srvTransport}
                    onChange={(v) => setSrvTransport(v as McpTransport)}
                    options={[
                      { value: 'http', label: 'HTTP / SSE' },
                      { value: 'websocket', label: 'WebSocket' },
                    ]}
                  />
                  <input
                    className="input"
                    style={{ flex: 1 }}
                    type="password"
                    placeholder="Bearer Token (opcional)"
                    value={srvToken}
                    onChange={(e) => setSrvToken(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn small primary"
                    disabled={!srvUrl.trim()}
                    onClick={() => {
                      const created = mcpManager.addServer({
                        name: srvName.trim() || srvUrl.trim(),
                        url: srvUrl.trim(),
                        transport: srvTransport,
                        token: srvToken.trim() || undefined,
                        enabled: true,
                        autoConnect: false,
                      });
                      setSelectedServerId(created.id);
                      setSrvName('');
                      setSrvUrl('');
                      setSrvToken('');
                      void mcpManager.connect(created.id);
                    }}
                  >
                    <Plus size={11} /> Conectar
                  </button>
                </div>
              </div>

              <div className="ext-cfg-title" style={{ marginTop: 10 }}>Servidores</div>
              <div className="mcp-server-list">
                <div
                  className={`mcp-server-row${selectedServerId === 'orvia-local' ? ' selected' : ''}`}
                  onClick={() => {
                    setSelectedServerId('orvia-local');
                    setSelectedToolName(ORVIA_MCP_TOOLS[0].name);
                  }}
                >
                  <CheckCircle2 size={13} color="#34d399" />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b>Orvia MCP Host (Local)</b>
                    <div className="muted" style={{ fontSize: 10 }}>
                      BroadcastChannel: orvia-mcp · {ORVIA_MCP_TOOLS.length} ferramentas reais
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn small icon"
                    title="Testar conexão JSON-RPC local"
                    onClick={(e) => {
                      e.stopPropagation();
                      void testLocalHost();
                    }}
                  >
                    <Activity size={11} />
                  </button>
                  <button
                    type="button"
                    className="btn small icon"
                    title="Baixar manifesto JSON"
                    onClick={(e) => {
                      e.stopPropagation();
                      downloadText(JSON.stringify(mcpManager.exportManifest(), null, 2), 'orvia-mcp-manifest.json');
                      notify('Manifesto MCP exportado em JSON.', { title: 'MCP', variant: 'success' });
                    }}
                  >
                    <Download size={11} />
                  </button>
                  <button
                    type="button"
                    className="btn small icon"
                    title="Copiar manifesto JSON"
                    onClick={(e) => {
                      e.stopPropagation();
                      void navigator.clipboard?.writeText(JSON.stringify(mcpManager.exportManifest(), null, 2));
                      notify('Manifesto MCP copiado para a área de transferência.', { title: 'MCP', variant: 'info' });
                    }}
                  >
                    <Copy size={11} />
                  </button>
                </div>
                {hostPing && <div className="mcp-form-hint">{hostPing}</div>}

                {servers.map((srv) => {
                  const st = mcpManager.getState(srv.id);
                  return (
                    <div
                      key={srv.id}
                      className={`mcp-server-row${selectedServerId === srv.id ? ' selected' : ''}`}
                      onClick={() => {
                        setSelectedServerId(srv.id);
                        if (st.tools[0]) setSelectedToolName(st.tools[0].name);
                      }}
                    >
                      {st.status === 'connected' ? <CheckCircle2 size={13} color="#34d399" /> : <XCircle size={13} color={st.status === 'error' ? '#f87171' : '#64748b'} />}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <b style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{srv.name}</b>
                        <div className="muted mono" style={{ fontSize: 10, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {srv.transport.toUpperCase()} · {st.status}{st.error ? ` — ${st.error}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn small"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (st.status === 'connected') mcpManager.disconnect(srv.id);
                          else void mcpManager.connect(srv.id);
                        }}
                      >
                        {st.status === 'connected' ? 'Desconectar' : st.status === 'connecting' ? '…' : 'Conectar'}
                      </button>
                      <button
                        type="button"
                        className="btn small icon"
                        title="Remover"
                        onClick={(e) => {
                          e.stopPropagation();
                          mcpManager.removeServer(srv.id);
                          if (selectedServerId === srv.id) setSelectedServerId('orvia-local');
                        }}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="mcp-col">
              <div className="row between" style={{ marginBottom: 4 }}>
                <span className="ext-cfg-title" style={{ marginBottom: 0 }}>Executar ferramenta MCP</span>
                <div className="mcp-mode-toggle">
                  <button type="button" className={toolArgsMode === 'form' ? 'active' : ''} onClick={() => setToolArgsMode('form')}>
                    Formulário
                  </button>
                  <button type="button" className={toolArgsMode === 'json' ? 'active' : ''} onClick={() => setToolArgsMode('json')}>
                    JSON
                  </button>
                </div>
              </div>
              <SelectField
                value={selectedToolName}
                onChange={setSelectedToolName}
                options={activeTools.map((t) => ({ value: t.name, label: t.name, hint: t.description }))}
              />
              {activeTools.find((t) => t.name === selectedToolName)?.description && (
                <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                  {activeTools.find((t) => t.name === selectedToolName)?.description}
                </div>
              )}

              {toolArgsMode === 'form' ? (
                renderToolForm()
              ) : (
                <textarea
                  className="ext-textarea"
                  style={{ minHeight: 96, marginTop: 6 }}
                  value={toolArgsText}
                  onChange={(e) => setToolArgsText(e.target.value)}
                  placeholder='{"kind": "sphere"}'
                />
              )}

              <button type="button" className="btn small primary" style={{ marginTop: 8 }} onClick={() => void runTool()}>
                <Play size={11} fill="currentColor" /> Executar ferramenta
              </button>
              {toolResult && <pre className="mcp-result">{toolResult}</pre>}
            </div>
          </div>

          {mcpLogs.length > 0 && (
            <div className="ext-log-box" style={{ marginTop: 10 }}>
              <div className="row between" style={{ marginBottom: 4 }}>
                <span className="muted" style={{ fontSize: 10 }}>Tráfego JSON-RPC 2.0</span>
                <button type="button" className="mini" onClick={() => mcpManager.clearLogs()}>Limpar</button>
              </div>
              {mcpLogs.slice(0, 12).map((l) => (
                <div key={l.id} className={`ext-log-line${l.direction === 'err' ? ' err' : ''}`}>
                  <span className="mono">{l.time}</span> <b>[{l.direction.toUpperCase()} · {l.server}]</b> {l.method}: {l.payload}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
