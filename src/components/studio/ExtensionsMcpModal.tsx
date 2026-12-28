import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  Play,
  Plug,
  Plus,
  Puzzle,
  RefreshCw,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  extensionManager,
  PERMISSION_LABELS,
} from '../../engine/extensions/extensionManager';
import {
  DEFAULT_MCP_PERMISSIONS,
  getToolPermission,
  MCP_PERMISSION_INFO,
  mcpManager,
  ORVIA_MCP_TOOLS,
  validateMcpUrl,
} from '../../engine/mcp/mcpClient';
import type {
  ExtensionPermission,
  McpPermission,
  McpServerConfig,
} from '../../types';
import { useStudio } from '../../store/studioStore';
import { clock } from '../../store/clock';

type HubTab = 'extensions' | 'mcp' | 'ai' | 'tools' | 'logs';

interface AiActionProposal {
  tool: string;
  args: Record<string, unknown>;
  reason: string;
  executed?: boolean;
  result?: string;
  error?: string;
}

interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  actions?: AiActionProposal[];
}

interface AiMcpAuthState {
  authorized: boolean;
  permissions: McpPermission[];
  authorizedAt?: number;
}

const AI_AUTH_STORAGE_KEY = 'orvia_ai_mcp_auth_v1';

const ALL_MCP_PERMISSIONS = Object.keys(MCP_PERMISSION_INFO) as McpPermission[];
const AI_MCP_PERMISSIONS = ALL_MCP_PERMISSIONS.filter(
  (p) => p !== 'network:external' && p !== 'ai:invoke',
);
const DEFAULT_AI_PERMISSIONS: McpPermission[] = ['scene:read', 'audio:read'];
const ALL_EXT_PERMISSIONS = Object.keys(PERMISSION_LABELS) as ExtensionPermission[];

const RISK_LABEL: Record<'low' | 'medium' | 'high', string> = {
  low: 'Risco baixo',
  medium: 'Risco médio',
  high: 'Risco alto',
};

const EXT_RISK: Record<ExtensionPermission, 'low' | 'medium' | 'high'> = {
  'scene:read': 'low',
  'audio:read': 'low',
  'ui:notify': 'low',
  'timeline:control': 'medium',
  'mcp:call': 'medium',
  'scene:write': 'high',
  'network:webhook': 'high',
};

function loadAiAuth(): AiMcpAuthState {
  try {
    const raw = localStorage.getItem(AI_AUTH_STORAGE_KEY);
    if (!raw) return { authorized: false, permissions: [] };
    const parsed = JSON.parse(raw) as Partial<AiMcpAuthState>;
    if (!parsed.authorized || !Array.isArray(parsed.permissions)) {
      return { authorized: false, permissions: [] };
    }
    const valid = parsed.permissions.filter((p): p is McpPermission =>
      ALL_MCP_PERMISSIONS.includes(p as McpPermission),
    );
    return { authorized: valid.length > 0, permissions: valid, authorizedAt: parsed.authorizedAt };
  } catch {
    return { authorized: false, permissions: [] };
  }
}

function saveAiAuth(state: AiMcpAuthState) {
  try {
    if (!state.authorized) localStorage.removeItem(AI_AUTH_STORAGE_KEY);
    else localStorage.setItem(AI_AUTH_STORAGE_KEY, JSON.stringify(state));
  } catch { /* ignore quota */ }
}

function safeOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

export function ExtensionsMcpModal({
  initialTab,
  onClose,
}: {
  initialTab: 'extensions' | 'mcp';
  onClose: () => void;
}) {
  const [tab, setTab] = useState<HubTab>(initialTab === 'mcp' ? 'mcp' : 'extensions');
  const [, forceTick] = useState(0);

  // Guided extension install flow (manifest handled internally — no .json import UI)
  const [extWizardOpen, setExtWizardOpen] = useState(false);
  const [extWizardStep, setExtWizardStep] = useState<1 | 2>(1);
  const [extKind, setExtKind] = useState<'plugin' | 'webhook'>('plugin');
  const [extName, setExtName] = useState('');
  const [extDesc, setExtDesc] = useState('');
  const [extWebhookUrl, setExtWebhookUrl] = useState('');
  const [extScript, setExtScript] = useState('const scene = await orvia.getSceneSummary();\nreturn scene;');
  const [extPerms, setExtPerms] = useState<ExtensionPermission[]>(['scene:read', 'ui:notify']);
  const [extError, setExtError] = useState<string | null>(null);
  const [editingScriptId, setEditingScriptId] = useState<string | null>(null);
  const [editingScriptText, setEditingScriptText] = useState('');

  // Guided MCP server connection flow
  const [addingMcp, setAddingMcp] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [mcpTransport, setMcpTransport] = useState<McpServerConfig['transport']>('http');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpToken, setMcpToken] = useState('');
  const [mcpReqPerms, setMcpReqPerms] = useState<McpPermission[]>([...DEFAULT_MCP_PERMISSIONS]);
  const [mcpFormError, setMcpFormError] = useState<string | null>(null);
  const [probeMsg, setProbeMsg] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);

  // Explicit MCP server authorization dialog
  const [authServerId, setAuthServerId] = useState<string | null>(null);
  const [authSelectedPerms, setAuthSelectedPerms] = useState<McpPermission[]>([]);

  // Explicit AI ↔ MCP authorization state
  const [aiAuth, setAiAuth] = useState<AiMcpAuthState>(() => loadAiAuth());
  const [aiDraftPerms, setAiDraftPerms] = useState<McpPermission[]>(() => {
    const saved = loadAiAuth();
    return saved.permissions.length ? saved.permissions : [...DEFAULT_AI_PERMISSIONS];
  });
  const [aiEditingPerms, setAiEditingPerms] = useState(false);
  const [aiStatus, setAiStatus] = useState<{
    checked: boolean;
    configured: boolean;
    model?: string;
    provider?: string;
  }>({ checked: false, configured: false });
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiMessages, setAiMessages] = useState<AiMessage[]>([]);

  // Tools runner state
  const [toolServerId, setToolServerId] = useState<string>('orvia-local');
  const [selectedToolName, setSelectedToolName] = useState<string>(ORVIA_MCP_TOOLS[0].name);
  const [toolArgsJson, setToolArgsJson] = useState<string>('{}');
  const [toolResult, setToolResult] = useState<string | null>(null);
  const [toolError, setToolError] = useState<string | null>(null);
  const [toolBusy, setToolBusy] = useState(false);

  useEffect(() => {
    mcpManager.bindLocalHost();
    const u1 = extensionManager.subscribe(() => forceTick((v) => v + 1));
    const u2 = mcpManager.subscribe(() => forceTick((v) => v + 1));
    return () => { u1(); u2(); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/ai/status')
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled) {
          setAiStatus({
            checked: true,
            configured: Boolean(d?.configured),
            model: d?.model,
            provider: d?.provider,
          });
        }
      })
      .catch(() => {
        if (!cancelled) setAiStatus({ checked: true, configured: false });
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (authServerId) {
          mcpManager.denyConnection(authServerId);
          setAuthServerId(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [authServerId, onClose]);

  const extensions = extensionManager.getAll();
  const extLogs = extensionManager.getLogs();
  const servers = mcpManager.getServers();
  const mcpLogs = mcpManager.getLogs();

  const authServer = authServerId ? servers.find((s) => s.id === authServerId) ?? null : null;

  const combinedLogs = useMemo(() => {
    const out: Array<{ id: string; time: string; source: string; dir: string; method: string; detail: string }> = [];
    for (const l of mcpLogs) {
      out.push({ id: l.id, time: l.time, source: l.server, dir: l.direction, method: l.method, detail: l.payload });
    }
    for (const l of extLogs) {
      out.push({
        id: l.id,
        time: l.time,
        source: l.extName,
        dir: l.level === 'error' ? 'err' : 'in',
        method: 'extension',
        detail: l.message,
      });
    }
    return out.sort((a, b) => b.time.localeCompare(a.time)).slice(0, 120);
  }, [mcpLogs, extLogs]);

  const availableTools = useMemo(() => {
    if (toolServerId === 'orvia-local') {
      return ORVIA_MCP_TOOLS.map((t) => ({
        name: t.name,
        description: t.description,
        permission: t.permission,
        inputSchema: t.inputSchema,
      }));
    }
    const st = mcpManager.getState(toolServerId);
    return (st.tools ?? []).map((t) => ({
      name: t.name,
      description: t.description ?? '',
      permission: 'network:external' as McpPermission,
      inputSchema: t.inputSchema,
    }));
  }, [toolServerId, servers]);

  const activeTool = availableTools.find((t) => t.name === selectedToolName) ?? availableTools[0] ?? null;

  const openAuthPrompt = (server: McpServerConfig) => {
    const initial = Array.from(new Set<McpPermission>([
      'network:external',
      ...(server.permissions?.length ? server.permissions : DEFAULT_MCP_PERMISSIONS),
    ]));
    mcpManager.requestConnection(server.id, initial);
    setAuthSelectedPerms(initial);
    setAuthServerId(server.id);
  };

  const confirmAuthAndConnect = async () => {
    if (!authServer) return;
    const id = authServer.id;
    const perms = [...authSelectedPerms];
    setAuthServerId(null);
    await mcpManager.authorizeAndConnect(id, perms);
  };

  const cancelAuthPrompt = () => {
    if (authServerId) mcpManager.denyConnection(authServerId);
    setAuthServerId(null);
  };

  const resetExtWizard = () => {
    setExtWizardOpen(false);
    setExtWizardStep(1);
    setExtKind('plugin');
    setExtName('');
    setExtDesc('');
    setExtWebhookUrl('');
    setExtScript('const scene = await orvia.getSceneSummary();\nreturn scene;');
    setExtPerms(['scene:read', 'ui:notify']);
    setExtError(null);
  };

  const advanceExtStep = () => {
    setExtError(null);
    if (!extName.trim()) {
      setExtError('Informe o nome da extensão.');
      return;
    }
    if (extKind === 'webhook') {
      try {
        const u = new URL(extWebhookUrl.trim());
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          setExtError('Use uma URL HTTP ou HTTPS válida.');
          return;
        }
      } catch {
        setExtError('Informe uma URL HTTP/HTTPS válida para o webhook.');
        return;
      }
      setExtPerms((prev) => Array.from(new Set<ExtensionPermission>([...prev, 'network:webhook'])));
    } else if (!extScript.trim()) {
      setExtError('Informe o código JavaScript do plugin.');
      return;
    }
    setExtWizardStep(2);
  };

  const handleInstallExtension = () => {
    setExtError(null);
    const slug = extName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'plugin';
    const manifest = {
      id: `orvia.user.${slug}.${Date.now().toString(36)}`,
      name: extName.trim(),
      version: '1.0.0',
      author: 'Usuário',
      description: extDesc.trim(),
      kind: extKind,
      permissions: extKind === 'webhook'
        ? Array.from(new Set<ExtensionPermission>([...extPerms, 'network:webhook']))
        : extPerms,
      configSchema: extKind === 'webhook'
        ? [
            { key: 'url', label: 'URL do Webhook', type: 'string', defaultValue: extWebhookUrl.trim() },
            { key: 'includeObjects', label: 'Incluir objetos', type: 'boolean', defaultValue: false },
          ]
        : [],
      commands: [{ id: 'run', label: extKind === 'webhook' ? 'Enviar webhook' : 'Executar script' }],
      webhookUrl: extKind === 'webhook' ? extWebhookUrl.trim() : undefined,
      webhookEvents: extKind === 'webhook' ? ['manual'] : undefined,
      script: extKind === 'plugin' ? extScript : undefined,
    };
    const res = extensionManager.install(manifest);
    if (!res.ok) {
      setExtError(res.error);
      return;
    }
    resetExtWizard();
  };

  const handleAddMcpServer = (e: React.FormEvent) => {
    e.preventDefault();
    setMcpFormError(null);
    const name = mcpName.trim();
    const url = mcpUrl.trim();
    if (!name || !url) {
      setMcpFormError('Informe o nome e a URL do servidor MCP.');
      return;
    }
    const urlErr = validateMcpUrl(url, mcpTransport);
    if (urlErr) {
      setMcpFormError(urlErr);
      return;
    }
    const created = mcpManager.addServer({
      name,
      transport: mcpTransport,
      url,
      token: mcpToken.trim() || undefined,
      enabled: true,
      autoConnect: false,
      permissions: Array.from(new Set<McpPermission>(['network:external', ...mcpReqPerms])),
    });
    setAddingMcp(false);
    setMcpName('');
    setMcpUrl('');
    setMcpToken('');
    openAuthPrompt(created);
  };

  const authorizeAiSession = () => {
    const granted: McpPermission[] = Array.from(
      new Set<McpPermission>(['ai:invoke', ...aiDraftPerms]),
    );
    const next: AiMcpAuthState = {
      authorized: true,
      permissions: granted,
      authorizedAt: Date.now(),
    };
    setAiAuth(next);
    saveAiAuth(next);
    setAiEditingPerms(false);
    setAiError(null);
  };

  const revokeAiSession = () => {
    const cleared: AiMcpAuthState = { authorized: false, permissions: [] };
    setAiAuth(cleared);
    saveAiAuth(cleared);
    setAiEditingPerms(false);
    setAiMessages([]);
    setAiError(null);
  };

  const handleRunTool = async () => {
    if (!activeTool) return;
    setToolBusy(true);
    setToolError(null);
    setToolResult(null);
    try {
      const args = toolArgsJson.trim() ? JSON.parse(toolArgsJson) : {};
      const out = await mcpManager.callTool(toolServerId, activeTool.name, args);
      setToolResult(JSON.stringify(out, null, 2));
    } catch (e: any) {
      setToolError(e?.message || 'Erro ao executar ferramenta.');
    } finally {
      setToolBusy(false);
    }
  };

  const handleAskAi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiAuth.authorized) return;
    const prompt = aiPrompt.trim();
    if (!prompt || aiBusy) return;
    setAiError(null);
    setAiBusy(true);
    const userMsg: AiMessage = { id: `u_${Date.now()}`, role: 'user', text: prompt };
    setAiMessages((prev) => [...prev, userMsg]);
    setAiPrompt('');

    try {
      const st = useStudio.getState();
      const p = st.project;
      const authorizedTools = ORVIA_MCP_TOOLS.filter((t) =>
        aiAuth.permissions.includes(t.permission),
      );
      const res = await fetch('/api/ai/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          sceneSummary: p
            ? {
                name: p.name,
                mode: p.engineMode ?? '3d',
                frame: Math.round(clock.frame),
                fps: p.render.fps,
                objectCount: p.objects.length,
                materialCount: p.materials.length,
                selectedIds: st.selection.objectIds,
              }
            : {},
          objects: (p?.objects ?? []).slice(0, 60).map((o) => ({
            id: o.id,
            name: o.name,
            kind: o.kind,
            position: o.transform.position,
          })),
          tools: authorizedTools.map(({ name, description, permission, inputSchema }) => ({
            name,
            description,
            permission,
            inputSchema,
          })),
          history: aiMessages.slice(-8).map((m) => ({ role: m.role, text: m.text })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `Erro HTTP ${res.status}`);
      const actions: AiActionProposal[] = Array.isArray(data?.actions)
        ? data.actions.map((a: any) => ({
            tool: String(a.tool),
            args: a.args && typeof a.args === 'object' ? a.args : {},
            reason: String(a.reason || ''),
          }))
        : [];
      setAiMessages((prev) => [
        ...prev,
        { id: `a_${Date.now()}`, role: 'assistant', text: String(data?.reply || ''), actions },
      ]);
    } catch (err: any) {
      setAiError(err?.message || 'Falha ao consultar a IA.');
    } finally {
      setAiBusy(false);
    }
  };

  const executeAiAction = async (msgId: string, actionIdx: number) => {
    if (!aiAuth.authorized) return;
    const msg = aiMessages.find((m) => m.id === msgId);
    const act = msg?.actions?.[actionIdx];
    if (!act || act.executed) return;
    try {
      const out = await mcpManager.callTool('orvia-local', act.tool, act.args, {
        grantedPermissions: aiAuth.permissions,
      });
      setAiMessages((prev) =>
        prev.map((m) =>
          m.id !== msgId
            ? m
            : {
                ...m,
                actions: m.actions?.map((a, idx) =>
                  idx === actionIdx ? { ...a, executed: true, result: JSON.stringify(out) } : a,
                ),
              },
        ),
      );
    } catch (e: any) {
      setAiMessages((prev) =>
        prev.map((m) =>
          m.id !== msgId
            ? m
            : {
                ...m,
                actions: m.actions?.map((a, idx) =>
                  idx === actionIdx ? { ...a, error: e?.message || 'Erro ao executar.' } : a,
                ),
              },
        ),
      );
    }
  };

  const toggleExtPerm = (perm: ExtensionPermission) => {
    if (extKind === 'webhook' && perm === 'network:webhook') return;
    setExtPerms((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const toggleMcpReqPerm = (perm: McpPermission) => {
    if (perm === 'network:external') return;
    setMcpReqPerms((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const toggleAuthPerm = (perm: McpPermission) => {
    if (perm === 'network:external') return;
    setAuthSelectedPerms((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const toggleAiDraftPerm = (perm: McpPermission) => {
    setAiDraftPerms((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const navTabs: Array<{ id: HubTab; label: string; Icon: typeof Puzzle; count?: number }> = [
    { id: 'extensions', label: 'Extensões', Icon: Puzzle, count: extensions.length || undefined },
    { id: 'mcp', label: 'Servidores MCP', Icon: Plug, count: servers.length || undefined },
    { id: 'ai', label: 'IA', Icon: Bot },
    { id: 'tools', label: 'Ferramentas', Icon: Wrench },
    { id: 'logs', label: 'Registro', Icon: ScrollText, count: combinedLogs.length || undefined },
  ];

  const showAiAuthGate = !aiAuth.authorized || aiEditingPerms;

  return (
    <div className="oxm-backdrop" onClick={onClose}>
      <div className="oxm-shell" role="dialog" aria-modal="true" aria-label="Extensões, MCP e IA" onClick={(e) => e.stopPropagation()}>
        {/* Clean Single-Row Studio Header */}
        <header className="oxm-header">
          <span className="oxm-title">Extensões, MCP e IA</span>

          <nav className="oxm-tabs" aria-label="Seções">
            {navTabs.map(({ id, label, Icon, count }) => (
              <button
                key={id}
                type="button"
                className={`oxm-tab${tab === id ? ' is-active' : ''}`}
                onClick={() => setTab(id)}
              >
                <Icon size={13} />
                <span>{label}</span>
                {count !== undefined && <span className="oxm-tab-count">{count}</span>}
              </button>
            ))}
          </nav>

          <button type="button" className="oxm-icon-btn" onClick={onClose} aria-label="Fechar">
            <X size={16} />
          </button>
        </header>

        <main className="oxm-stage">
          {/* ── 1. EXTENSÕES (Guided 2-step install, internal manifest) ── */}
          {tab === 'extensions' && (
            <>
              <div className="oxm-stage-head">
                <div>
                  <h3 className="oxm-stage-title">Extensões</h3>
                  <p className="oxm-stage-desc">
                    Plugins em Web Worker isolado e integrações webhook HTTP reais.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => {
                    if (extWizardOpen) resetExtWizard();
                    else {
                      setExtWizardStep(1);
                      setExtWizardOpen(true);
                    }
                  }}
                >
                  {extWizardOpen ? <X size={14} /> : <Plus size={14} />}
                  <span>{extWizardOpen ? 'Fechar formulário' : 'Nova extensão'}</span>
                </button>
              </div>

              <div className="oxm-scroll">
                {extWizardOpen && (
                  <section className="oxm-panel">
                    <div className="oxm-step-bar">
                      <span className={extWizardStep === 1 ? 'is-current' : ''}>1. Configuração</span>
                      <span className="oxm-sep" aria-hidden="true">/</span>
                      <span className={extWizardStep === 2 ? 'is-current' : ''}>2. Permissões e instalação</span>
                    </div>

                    {extError && <div className="oxm-notice is-error">{extError}</div>}

                    {extWizardStep === 1 ? (
                      <div className="oxm-form-stack">
                        <div className="oxm-form-grid">
                          <div className="oxm-field">
                            <label htmlFor="oxm-ext-name">Nome</label>
                            <input
                              id="oxm-ext-name"
                              className="oxm-input"
                              value={extName}
                              onChange={(e) => setExtName(e.target.value)}
                              placeholder="Ex.: Automação de iluminação"
                              autoFocus
                            />
                          </div>
                          <div className="oxm-field">
                            <label>Tipo</label>
                            <div className="oxm-segmented" role="radiogroup" aria-label="Tipo de extensão">
                              <button
                                type="button"
                                role="radio"
                                aria-checked={extKind === 'plugin'}
                                className={`oxm-seg-btn${extKind === 'plugin' ? ' is-active' : ''}`}
                                onClick={() => setExtKind('plugin')}
                              >
                                Plugin
                              </button>
                              <button
                                type="button"
                                role="radio"
                                aria-checked={extKind === 'webhook'}
                                className={`oxm-seg-btn${extKind === 'webhook' ? ' is-active' : ''}`}
                                onClick={() => setExtKind('webhook')}
                              >
                                Webhook HTTP
                              </button>
                            </div>
                          </div>
                        </div>

                        <div className="oxm-field">
                          <label htmlFor="oxm-ext-desc">Descrição (opcional)</label>
                          <input
                            id="oxm-ext-desc"
                            className="oxm-input"
                            value={extDesc}
                            onChange={(e) => setExtDesc(e.target.value)}
                            placeholder="Resumo curto da ação executada"
                          />
                        </div>

                        {extKind === 'webhook' ? (
                          <div className="oxm-field">
                            <label htmlFor="oxm-ext-url">Endpoint HTTP / HTTPS</label>
                            <input
                              id="oxm-ext-url"
                              className="oxm-input oxm-mono"
                              value={extWebhookUrl}
                              onChange={(e) => setExtWebhookUrl(e.target.value)}
                              placeholder="https://seu-servidor.com/webhook"
                            />
                          </div>
                        ) : (
                          <div className="oxm-field">
                            <label htmlFor="oxm-ext-script">Script JavaScript</label>
                            <textarea
                              id="oxm-ext-script"
                              className="oxm-textarea"
                              value={extScript}
                              onChange={(e) => setExtScript(e.target.value)}
                            />
                          </div>
                        )}

                        <div className="oxm-actions is-end">
                          <button type="button" className="btn ghost" onClick={resetExtWizard}>
                            Cancelar
                          </button>
                          <button type="button" className="btn primary" onClick={advanceExtStep}>
                            <span>Revisar permissões</span>
                            <ArrowRight size={14} />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="oxm-form-stack">
                        <div className="oxm-review-line">
                          <strong>{extName.trim()}</strong>
                          <span className="oxm-sep" aria-hidden="true">·</span>
                          <span>{extKind === 'webhook' ? `Webhook (${safeOrigin(extWebhookUrl)})` : 'Plugin em Web Worker isolado'}</span>
                        </div>

                        <div className="oxm-perm-list">
                          {ALL_EXT_PERMISSIONS.map((perm) => {
                            const checked = extPerms.includes(perm);
                            const risk = EXT_RISK[perm];
                            const locked = extKind === 'webhook' && perm === 'network:webhook';
                            return (
                              <label key={perm} className={`oxm-perm-row${checked ? ' is-checked' : ''}`}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={locked}
                                  onChange={() => toggleExtPerm(perm)}
                                />
                                <span className="oxm-perm-label">{PERMISSION_LABELS[perm]}</span>
                                <span className={`oxm-risk is-${risk}`}>{RISK_LABEL[risk]}</span>
                              </label>
                            );
                          })}
                        </div>

                        <div className="oxm-actions is-between">
                          <button type="button" className="btn ghost" onClick={() => setExtWizardStep(1)}>
                            <ArrowLeft size={14} />
                            <span>Voltar</span>
                          </button>
                          <div className="oxm-actions">
                            <button type="button" className="btn ghost" onClick={resetExtWizard}>
                              Cancelar
                            </button>
                            <button type="button" className="btn primary" onClick={handleInstallExtension}>
                              <ShieldCheck size={14} />
                              <span>Autorizar e instalar</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </section>
                )}

                {extensions.length === 0 ? (
                  <div className="oxm-empty">
                    <Puzzle size={22} className="oxm-empty-ico" />
                    <h4>Nenhuma extensão instalada</h4>
                    <p>
                      Crie um plugin JavaScript isolado ou conecte um webhook HTTP real para automatizar tarefas no seu projeto.
                    </p>
                    {!extWizardOpen && (
                      <button type="button" className="btn primary" onClick={() => setExtWizardOpen(true)}>
                        <Plus size={14} />
                        <span>Nova extensão</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="oxm-list">
                    {extensions.map((ext) => (
                      <article key={ext.manifest.id} className="oxm-row">
                        <div className="oxm-row-main">
                          <div className="oxm-row-head">
                            <span className="oxm-row-name">{ext.manifest.name}</span>
                            <span className="oxm-meta">
                              {ext.manifest.kind === 'webhook' ? 'Webhook HTTP' : 'Plugin'}
                              {' · '}v{ext.manifest.version}
                              {' · '}{ext.enabled ? 'Ativa' : 'Inativa'}
                              {' · '}{ext.manifest.permissions.length} permissão(ões)
                            </span>
                          </div>
                          {ext.manifest.description && (
                            <p className="oxm-row-desc">{ext.manifest.description}</p>
                          )}
                          <div className="oxm-meta oxm-meta-perms">
                            {ext.manifest.permissions.map((p) => PERMISSION_LABELS[p] ?? p).join(' · ')}
                          </div>
                        </div>

                        <div className="oxm-actions">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={ext.enabled}
                            aria-label={ext.enabled ? 'Desativar extensão' : 'Ativar extensão'}
                            className={`oxm-switch${ext.enabled ? ' is-on' : ''}`}
                            onClick={() => extensionManager.setEnabled(ext.manifest.id, !ext.enabled)}
                          />
                          <button
                            type="button"
                            className="btn primary oxm-btn-sm"
                            disabled={!ext.enabled}
                            onClick={() => void extensionManager.runCommand(ext.manifest.id, ext.manifest.commands[0]?.id ?? 'run')}
                          >
                            <Play size={12} />
                            <span>Executar</span>
                          </button>
                          {ext.manifest.kind === 'plugin' && (
                            <button
                              type="button"
                              className="btn oxm-btn-sm"
                              onClick={() => {
                                if (editingScriptId === ext.manifest.id) {
                                  setEditingScriptId(null);
                                } else {
                                  setEditingScriptId(ext.manifest.id);
                                  setEditingScriptText(ext.manifest.script ?? '');
                                }
                              }}
                            >
                              {editingScriptId === ext.manifest.id ? 'Fechar' : 'Editar'}
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn danger oxm-btn-sm"
                            aria-label="Remover extensão"
                            onClick={() => extensionManager.remove(ext.manifest.id)}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>

                        {ext.manifest.kind === 'webhook' && (
                          <div className="oxm-row-expand">
                            <input
                              className="oxm-input oxm-mono"
                              value={String(ext.config.url ?? ext.manifest.webhookUrl ?? '')}
                              onChange={(e) => extensionManager.updateConfig(ext.manifest.id, 'url', e.target.value)}
                              placeholder="https://..."
                              aria-label="URL do Webhook"
                            />
                          </div>
                        )}

                        {ext.manifest.kind === 'plugin' && editingScriptId === ext.manifest.id && (
                          <div className="oxm-row-expand">
                            <textarea
                              className="oxm-textarea"
                              value={editingScriptText}
                              onChange={(e) => setEditingScriptText(e.target.value)}
                            />
                            <div className="oxm-actions is-end" style={{ marginTop: 8 }}>
                              <button type="button" className="btn ghost oxm-btn-sm" onClick={() => setEditingScriptId(null)}>
                                Cancelar
                              </button>
                              <button
                                type="button"
                                className="btn primary oxm-btn-sm"
                                onClick={() => {
                                  extensionManager.updateScript(ext.manifest.id, editingScriptText);
                                  setEditingScriptId(null);
                                }}
                              >
                                Salvar script
                              </button>
                            </div>
                          </div>
                        )}

                        {ext.lastError && <div className="oxm-notice is-error oxm-row-expand">{ext.lastError}</div>}
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {/* ── 2. SERVIDORES MCP (Real JSON-RPC + Mandatory Auth Gate) ── */}
          {tab === 'mcp' && (
            <>
              <div className="oxm-stage-head">
                <div>
                  <h3 className="oxm-stage-title">Servidores MCP</h3>
                  <p className="oxm-stage-desc">
                    Conexões JSON-RPC 2.0 reais com confirmação obrigatória de permissões antes de conectar.
                  </p>
                </div>
                <div className="oxm-actions">
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={probing}
                    onClick={async () => {
                      setProbing(true);
                      const res = await mcpManager.pingLocalHost();
                      setProbing(false);
                      setProbeMsg(
                        res.ok
                          ? `Host local respondeu em ${res.latencyMs}ms · ${res.toolCount} ferramentas disponíveis.`
                          : 'Canal local indisponível neste navegador.',
                      );
                    }}
                  >
                    <RefreshCw size={13} />
                    <span>{probing ? 'Testando…' : 'Testar host local'}</span>
                  </button>
                  <button type="button" className="btn primary" onClick={() => setAddingMcp((v) => !v)}>
                    {addingMcp ? <X size={14} /> : <Plus size={14} />}
                    <span>{addingMcp ? 'Fechar' : 'Adicionar servidor'}</span>
                  </button>
                </div>
              </div>

              <div className="oxm-scroll">
                {probeMsg && <div className="oxm-notice">{probeMsg}</div>}

                {addingMcp && (
                  <form className="oxm-panel" onSubmit={handleAddMcpServer}>
                    <div className="oxm-step-bar">
                      <span className="is-current">1. Endpoint e credenciais</span>
                      <span className="oxm-sep" aria-hidden="true">/</span>
                      <span>2. Autorização explícita</span>
                    </div>

                    {mcpFormError && <div className="oxm-notice is-error">{mcpFormError}</div>}

                    <div className="oxm-form-stack">
                      <div className="oxm-form-grid">
                        <div className="oxm-field">
                          <label htmlFor="oxm-mcp-name">Nome</label>
                          <input
                            id="oxm-mcp-name"
                            className="oxm-input"
                            value={mcpName}
                            onChange={(e) => setMcpName(e.target.value)}
                            placeholder="Ex.: Servidor MCP do estúdio"
                            autoFocus
                          />
                        </div>
                        <div className="oxm-field">
                          <label>Transporte</label>
                          <div className="oxm-segmented" role="radiogroup" aria-label="Transporte MCP">
                            <button
                              type="button"
                              role="radio"
                              aria-checked={mcpTransport === 'http'}
                              className={`oxm-seg-btn${mcpTransport === 'http' ? ' is-active' : ''}`}
                              onClick={() => setMcpTransport('http')}
                            >
                              HTTP / SSE
                            </button>
                            <button
                              type="button"
                              role="radio"
                              aria-checked={mcpTransport === 'websocket'}
                              className={`oxm-seg-btn${mcpTransport === 'websocket' ? ' is-active' : ''}`}
                              onClick={() => setMcpTransport('websocket')}
                            >
                              WebSocket
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="oxm-form-grid">
                        <div className="oxm-field">
                          <label htmlFor="oxm-mcp-url">URL do endpoint</label>
                          <input
                            id="oxm-mcp-url"
                            className="oxm-input oxm-mono"
                            value={mcpUrl}
                            onChange={(e) => setMcpUrl(e.target.value)}
                            placeholder={mcpTransport === 'websocket' ? 'wss://servidor/mcp' : 'https://servidor/mcp'}
                          />
                        </div>
                        <div className="oxm-field">
                          <label htmlFor="oxm-mcp-token">Token Bearer (opcional)</label>
                          <input
                            id="oxm-mcp-token"
                            className="oxm-input oxm-mono"
                            type="password"
                            value={mcpToken}
                            onChange={(e) => setMcpToken(e.target.value)}
                            placeholder="Autenticação opcional"
                          />
                        </div>
                      </div>

                      <div className="oxm-field">
                        <label>Permissões solicitadas na etapa seguinte</label>
                        <div className="oxm-perm-list">
                          {ALL_MCP_PERMISSIONS.map((perm) => {
                            const info = MCP_PERMISSION_INFO[perm];
                            const checked = mcpReqPerms.includes(perm);
                            return (
                              <label key={perm} className={`oxm-perm-row${checked ? ' is-checked' : ''}`}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={perm === 'network:external'}
                                  onChange={() => toggleMcpReqPerm(perm)}
                                />
                                <span className="oxm-perm-info">
                                  <span className="oxm-perm-label">{info.label}</span>
                                  <span className="oxm-perm-desc">{info.description}</span>
                                </span>
                                <span className={`oxm-risk is-${info.risk}`}>{RISK_LABEL[info.risk]}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>

                      <div className="oxm-actions is-end">
                        <button type="button" className="btn ghost" onClick={() => setAddingMcp(false)}>
                          Cancelar
                        </button>
                        <button type="submit" className="btn primary">
                          <ShieldCheck size={14} />
                          <span>Revisar e autorizar</span>
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                {servers.length === 0 ? (
                  <div className="oxm-empty">
                    <Plug size={22} className="oxm-empty-ico" />
                    <h4>Nenhum servidor MCP configurado</h4>
                    <p>
                      Adicione um endpoint HTTP/SSE ou WebSocket compatível com JSON-RPC 2.0. Nenhuma conexão é aberta antes da sua autorização explícita.
                    </p>
                    {!addingMcp && (
                      <button type="button" className="btn primary" onClick={() => setAddingMcp(true)}>
                        <Plus size={14} />
                        <span>Adicionar servidor</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="oxm-list">
                    {servers.map((srv) => {
                      const st = mcpManager.getState(srv.id);
                      const statusLabel =
                        st.status === 'connected' ? 'Conectado' :
                        st.status === 'connecting' ? 'Conectando…' :
                        st.status === 'pending_auth' ? 'Aguardando autorização' :
                        st.status === 'error' ? 'Falha na conexão' : 'Desconectado';
                      return (
                        <article key={srv.id} className="oxm-row">
                          <div className="oxm-row-main">
                            <div className="oxm-row-head">
                              <span className="oxm-row-name">{srv.name}</span>
                              <span className={`oxm-meta oxm-status-text is-${st.status}`}>
                                {statusLabel} · {srv.transport.toUpperCase()}
                                {st.tools.length > 0 ? ` · ${st.tools.length} ferramenta(s)` : ''}
                              </span>
                            </div>
                            <div className="oxm-meta oxm-mono">{srv.url}</div>
                            {srv.authorizedAt && srv.permissions?.length ? (
                              <div className="oxm-meta oxm-meta-perms">
                                Autorizado em {new Date(srv.authorizedAt).toLocaleTimeString('pt-BR', { hour12: false })}
                                {' · '}
                                {srv.permissions.map((p) => MCP_PERMISSION_INFO[p]?.label ?? p).join(' · ')}
                              </div>
                            ) : (
                              <div className="oxm-meta oxm-meta-perms">
                                Aguardando confirmação de permissões para conectar.
                              </div>
                            )}
                          </div>

                          <div className="oxm-actions">
                            {st.status === 'connected' ? (
                              <>
                                <button type="button" className="btn oxm-btn-sm" onClick={() => mcpManager.disconnect(srv.id)}>
                                  Desconectar
                                </button>
                                <button type="button" className="btn danger oxm-btn-sm" onClick={() => mcpManager.revokePermissions(srv.id)}>
                                  Revogar
                                </button>
                              </>
                            ) : (
                              <button type="button" className="btn primary oxm-btn-sm" onClick={() => openAuthPrompt(srv)}>
                                <ShieldCheck size={12} />
                                <span>Conectar</span>
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn danger oxm-btn-sm"
                              aria-label="Remover servidor"
                              onClick={() => mcpManager.removeServer(srv.id)}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>

                          {st.error && <div className="oxm-notice is-error oxm-row-expand">{st.error}</div>}
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {/* ── 3. ASSISTENTE IA VIA MCP (Mandatory Permission Gate) ── */}
          {tab === 'ai' && (
            <div className="oxm-ai-wrap">
              <div className="oxm-stage-head">
                <div>
                  <h3 className="oxm-stage-title">Assistente IA via MCP</h3>
                  <p className="oxm-stage-desc">
                    {aiAuth.authorized
                      ? `Autorizado · ${aiAuth.permissions.filter((p) => p !== 'ai:invoke').length} permissão(ões) ativa(s)${aiStatus.model ? ` · ${aiStatus.model}` : ''}`
                      : 'Autorize explicitamente as permissões MCP antes de conectar a IA ao projeto.'}
                  </p>
                </div>
                {aiAuth.authorized && (
                  <div className="oxm-actions">
                    <button
                      type="button"
                      className="btn ghost oxm-btn-sm"
                      onClick={() => {
                        setAiDraftPerms(aiAuth.permissions.filter((p) => p !== 'ai:invoke'));
                        setAiEditingPerms((v) => !v);
                      }}
                    >
                      {aiEditingPerms ? 'Voltar ao chat' : 'Permissões'}
                    </button>
                    <button type="button" className="btn danger oxm-btn-sm" onClick={revokeAiSession}>
                      Revogar acesso
                    </button>
                  </div>
                )}
              </div>

              {aiStatus.checked && !aiStatus.configured && (
                <div className="oxm-banner-pad">
                  <div className="oxm-notice is-warn">
                    A integração do servidor de IA ainda não está configurada neste ambiente.
                  </div>
                </div>
              )}

              {showAiAuthGate ? (
                <div className="oxm-scroll">
                  <section className="oxm-auth-card">
                    <div className="oxm-auth-head">
                      <ShieldAlert size={20} className="oxm-auth-ico" />
                      <div>
                        <h4>{aiAuth.authorized ? 'Atualizar permissões da IA' : 'Autorizar conexão da IA via MCP'}</h4>
                        <p>
                          A IA solicita acesso controlado ao host MCP local da Orvia Engine. Escolha exatamente o que ela pode consultar ou propor antes de estabelecer a conexão.
                        </p>
                      </div>
                    </div>

                    <div className="oxm-perm-list">
                      {AI_MCP_PERMISSIONS.map((perm) => {
                        const info = MCP_PERMISSION_INFO[perm];
                        const checked = aiDraftPerms.includes(perm);
                        return (
                          <label key={perm} className={`oxm-perm-row${checked ? ' is-checked' : ''}`}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleAiDraftPerm(perm)}
                            />
                            <span className="oxm-perm-info">
                              <span className="oxm-perm-label">{info.label}</span>
                              <span className="oxm-perm-desc">{info.description}</span>
                            </span>
                            <span className={`oxm-risk is-${info.risk}`}>{RISK_LABEL[info.risk]}</span>
                          </label>
                        );
                      })}
                    </div>

                    <div className="oxm-actions is-between">
                      <span className="oxm-meta">
                        Nenhuma ação é executada na cena sem sua confirmação individual.
                      </span>
                      <div className="oxm-actions">
                        {aiEditingPerms && (
                          <button type="button" className="btn ghost" onClick={() => setAiEditingPerms(false)}>
                            Cancelar
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn primary"
                          disabled={aiDraftPerms.length === 0}
                          onClick={authorizeAiSession}
                        >
                          <ShieldCheck size={14} />
                          <span>{aiAuth.authorized ? 'Salvar permissões' : 'Autorizar e conectar IA'}</span>
                        </button>
                      </div>
                    </div>
                  </section>
                </div>
              ) : (
                <>
                  <div className="oxm-ai-messages">
                    {aiMessages.length === 0 && (
                      <div className="oxm-empty">
                        <Bot size={22} className="oxm-empty-ico" />
                        <h4>IA conectada ao MCP</h4>
                        <p>
                          Descreva o que deseja inspecionar ou alterar na cena atual. As ações propostas usam apenas as permissões concedidas e aguardam sua confirmação antes de rodar.
                        </p>
                      </div>
                    )}

                    {aiMessages.map((msg) => (
                      <div key={msg.id} className={`oxm-msg is-${msg.role}`}>
                        <div className="oxm-msg-text">{msg.text}</div>
                        {msg.actions && msg.actions.length > 0 && (
                          <div className="oxm-msg-actions">
                            {msg.actions.map((act, idx) => {
                              const perm = getToolPermission(act.tool);
                              const info = MCP_PERMISSION_INFO[perm];
                              const allowed = aiAuth.permissions.includes(perm);
                              return (
                                <div key={`${msg.id}_${idx}`} className="oxm-action-row">
                                  <div className="oxm-action-info">
                                    <div className="oxm-action-head">
                                      <code className="oxm-mono">{act.tool}</code>
                                      <span className={`oxm-risk is-${info.risk}`}>{info.label}</span>
                                    </div>
                                    <div className="oxm-row-desc">{act.reason}</div>
                                    <div className="oxm-meta oxm-mono">{JSON.stringify(act.args)}</div>
                                    {act.error && <div className="oxm-notice is-error">{act.error}</div>}
                                    {act.executed && (
                                      <div className="oxm-notice is-ok">Executada: {act.result}</div>
                                    )}
                                  </div>
                                  {act.executed ? (
                                    <span className="oxm-done-label">
                                      <Check size={12} /> Executada
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      className="btn primary oxm-btn-sm"
                                      disabled={!allowed}
                                      title={allowed ? 'Executar esta chamada MCP' : 'Permissão não concedida'}
                                      onClick={() => void executeAiAction(msg.id, idx)}
                                    >
                                      Executar
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                    {aiError && <div className="oxm-notice is-error">{aiError}</div>}
                  </div>

                  <form className="oxm-ai-composer" onSubmit={handleAskAi}>
                    <input
                      className="oxm-input"
                      value={aiPrompt}
                      onChange={(e) => setAiPrompt(e.target.value)}
                      placeholder="Descreva a tarefa ou consulta para a cena atual…"
                      disabled={aiBusy}
                    />
                    <button type="submit" className="btn primary" disabled={aiBusy || !aiPrompt.trim()}>
                      {aiBusy ? 'Consultando…' : 'Enviar'}
                    </button>
                  </form>
                </>
              )}
            </div>
          )}

          {/* ── 4. FERRAMENTAS MCP ── */}
          {tab === 'tools' && (
            <>
              <div className="oxm-stage-head">
                <div>
                  <h3 className="oxm-stage-title">Ferramentas</h3>
                  <p className="oxm-stage-desc">
                    Execute chamadas diretas no host local ou em servidores MCP conectados.
                  </p>
                </div>
                <select
                  className="oxm-select"
                  style={{ width: 220 }}
                  value={toolServerId}
                  onChange={(e) => setToolServerId(e.target.value)}
                >
                  <option value="orvia-local">Host local (ORVIA)</option>
                  {servers
                    .filter((s) => mcpManager.getState(s.id).status === 'connected')
                    .map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                </select>
              </div>

              <div className="oxm-tools-split">
                <div className="oxm-tools-list">
                  {availableTools.map((t) => (
                    <button
                      key={t.name}
                      type="button"
                      className={`oxm-tool-item${activeTool?.name === t.name ? ' is-active' : ''}`}
                      onClick={() => {
                        setSelectedToolName(t.name);
                        setToolResult(null);
                        setToolError(null);
                      }}
                    >
                      <span className="oxm-mono">{t.name}</span>
                    </button>
                  ))}
                </div>

                <div className="oxm-tool-detail">
                  {activeTool ? (
                    <>
                      <div className="oxm-row-head">
                        <code className="oxm-tool-name">{activeTool.name}</code>
                        <span className={`oxm-risk is-${MCP_PERMISSION_INFO[activeTool.permission]?.risk ?? 'low'}`}>
                          {MCP_PERMISSION_INFO[activeTool.permission]?.label ?? activeTool.permission}
                        </span>
                      </div>
                      <p className="oxm-row-desc">{activeTool.description}</p>
                      <div className="oxm-field" style={{ marginTop: 14 }}>
                        <label htmlFor="oxm-tool-args">Argumentos (JSON)</label>
                        <textarea
                          id="oxm-tool-args"
                          className="oxm-textarea"
                          value={toolArgsJson}
                          onChange={(e) => setToolArgsJson(e.target.value)}
                        />
                      </div>
                      <div className="oxm-actions" style={{ marginTop: 10 }}>
                        <button type="button" className="btn primary" disabled={toolBusy} onClick={() => void handleRunTool()}>
                          <Play size={13} />
                          <span>{toolBusy ? 'Executando…' : 'Executar'}</span>
                        </button>
                      </div>
                      {toolError && <div className="oxm-notice is-error" style={{ marginTop: 10 }}>{toolError}</div>}
                      {toolResult && <pre className="oxm-pre">{toolResult}</pre>}
                    </>
                  ) : (
                    <div className="oxm-meta">Nenhuma ferramenta disponível neste servidor.</div>
                  )}
                </div>
              </div>
            </>
          )}

          {/* ── 5. REGISTRO DE AUDITORIA ── */}
          {tab === 'logs' && (
            <>
              <div className="oxm-stage-head">
                <div>
                  <h3 className="oxm-stage-title">Registro</h3>
                  <p className="oxm-stage-desc">
                    Autorizações MCP, chamadas JSON-RPC e execuções de extensões.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={combinedLogs.length === 0}
                  onClick={() => {
                    mcpManager.clearLogs();
                    extensionManager.clearLogs();
                  }}
                >
                  Limpar
                </button>
              </div>
              <div className="oxm-scroll">
                {combinedLogs.length === 0 ? (
                  <div className="oxm-empty">
                    <ScrollText size={22} className="oxm-empty-ico" />
                    <h4>Nenhum evento registrado</h4>
                    <p>As autorizações, chamadas MCP e execuções aparecerão aqui.</p>
                  </div>
                ) : (
                  <div className="oxm-log-table">
                    {combinedLogs.map((l) => (
                      <div key={l.id} className="oxm-log-row">
                        <span className="oxm-log-time">{l.time}</span>
                        <span className={`oxm-log-dir is-${l.dir}`}>{l.dir.toUpperCase()}</span>
                        <span className="oxm-log-src">{l.source}</span>
                        <span className="oxm-log-detail">
                          <strong>{l.method}</strong> {l.detail}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </main>

        {/* Mandatory MCP Server Authorization Confirmation Overlay */}
        {authServer && (
          <div className="oxm-auth-overlay" onClick={cancelAuthPrompt}>
            <div className="oxm-auth-dialog" onClick={(e) => e.stopPropagation()}>
              <div className="oxm-auth-head">
                <ShieldAlert size={20} className="oxm-auth-ico" />
                <div>
                  <h4>Autorizar conexão MCP</h4>
                  <p>
                    O servidor <strong>{authServer.name}</strong> solicita permissão para conectar-se à Orvia Engine. Revise os acessos abaixo antes de confirmar.
                  </p>
                </div>
              </div>

              <div className="oxm-auth-meta">
                <div><span>Origem</span><strong className="oxm-mono">{safeOrigin(authServer.url)}</strong></div>
                <div><span>Endpoint</span><strong className="oxm-mono">{authServer.url}</strong></div>
                <div><span>Transporte</span><strong className="oxm-mono">{authServer.transport.toUpperCase()}</strong></div>
              </div>

              <div className="oxm-perm-list is-compact">
                {ALL_MCP_PERMISSIONS.map((perm) => {
                  const info = MCP_PERMISSION_INFO[perm];
                  const checked = authSelectedPerms.includes(perm);
                  return (
                    <label key={perm} className={`oxm-perm-row${checked ? ' is-checked' : ''}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={perm === 'network:external'}
                        onChange={() => toggleAuthPerm(perm)}
                      />
                      <span className="oxm-perm-info">
                        <span className="oxm-perm-label">{info.label}</span>
                        <span className="oxm-perm-desc">{info.description}</span>
                      </span>
                      <span className={`oxm-risk is-${info.risk}`}>{RISK_LABEL[info.risk]}</span>
                    </label>
                  );
                })}
              </div>

              <div className="oxm-actions is-end">
                <button type="button" className="btn ghost" onClick={cancelAuthPrompt}>
                  Recusar
                </button>
                <button type="button" className="btn primary" onClick={() => void confirmAuthAndConnect()}>
                  <ShieldCheck size={14} />
                  <span>Autorizar e conectar</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
