import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import {
  extensionManager,
  PERMISSION_LABELS,
} from '../../engine/extensions/extensionManager';
import {
  DEFAULT_MCP_PERMISSIONS,
  MCP_PERMISSION_INFO,
  callExternalMcpTool,
  clearOfficialMcpAuditLogs,
  connectExternalMcpServer,
  createExternalMcpServer,
  deleteExternalMcpServer,
  disconnectExternalMcpServer,
  fetchExternalMcpServers,
  mcpManager,
  validateMcpUrl,
  type ExternalMcpServerMeta,
  type OfficialMcpAuditEntry,
} from '../../engine/mcp/mcpClient';
import { OfficialMcpEndpointSection } from './OfficialMcpEndpointSection';
import type {
  ExtensionPermission,
  McpPermission,
} from '../../types';

type HubTab = 'extensions' | 'mcp' | 'logs';

const ALL_MCP_PERMISSIONS = Object.keys(MCP_PERMISSION_INFO) as McpPermission[];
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

  // External MCP servers (proxied securely through the backend)
  const [externalServers, setExternalServers] = useState<ExternalMcpServerMeta[]>([]);
  const [extServersLoading, setExtServersLoading] = useState(false);
  const [extServersError, setExtServersError] = useState<string | null>(null);
  const [inboundCount, setInboundCount] = useState(0);
  const [serverLogs, setServerLogs] = useState<OfficialMcpAuditEntry[]>([]);

  // Add external MCP server form (link only)
  const [addingMcp, setAddingMcp] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpFormBusy, setMcpFormBusy] = useState(false);
  const [mcpFormError, setMcpFormError] = useState<string | null>(null);

  // Explicit MCP server authorization dialog
  const [authServerId, setAuthServerId] = useState<string | null>(null);
  const [authSelectedPerms, setAuthSelectedPerms] = useState<McpPermission[]>([]);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // External tool execution panel
  const [runnerServerId, setRunnerServerId] = useState<string | null>(null);
  const [runnerToolName, setRunnerToolName] = useState('');
  const [runnerArgsText, setRunnerArgsText] = useState('{}');
  const [runnerBusy, setRunnerBusy] = useState(false);
  const [runnerResult, setRunnerResult] = useState<string | null>(null);
  const [runnerError, setRunnerError] = useState<string | null>(null);
  const [clearingLogs, setClearingLogs] = useState(false);

  const loadExternalServers = useCallback(async () => {
    setExtServersLoading(true);
    setExtServersError(null);
    try {
      const data = await fetchExternalMcpServers();
      setExternalServers(data.servers ?? []);
    } catch (err) {
      setExtServersError(
        err instanceof Error ? err.message : 'Falha ao carregar servidores MCP externos.',
      );
    } finally {
      setExtServersLoading(false);
    }
  }, []);

  useEffect(() => {
    const u1 = extensionManager.subscribe(() => forceTick((v) => v + 1));
    const u2 = mcpManager.subscribe(() => forceTick((v) => v + 1));
    return () => { u1(); u2(); };
  }, []);

  useEffect(() => {
    if (tab === 'mcp') {
      void loadExternalServers();
    }
  }, [tab, loadExternalServers]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (authServerId) {
          setAuthServerId(null);
          setAuthError(null);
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
  const mcpLogs = mcpManager.getLogs();

  const authServer = authServerId
    ? externalServers.find((s) => s.id === authServerId) ?? null
    : null;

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
    for (const l of serverLogs) {
      out.push({
        id: l.id,
        time: new Date(l.time).toLocaleTimeString('pt-BR', { hour12: false }),
        source: `MCP · ${l.tokenLabel}`,
        dir: l.status === 'denied' ? 'auth' : l.status === 'error' ? 'err' : 'in',
        method: l.tool ? `${l.method}:${l.tool}` : l.method,
        detail: l.detail,
      });
    }
    return out.sort((a, b) => b.time.localeCompare(a.time)).slice(0, 120);
  }, [mcpLogs, extLogs, serverLogs]);

  const openAuthPrompt = (server: ExternalMcpServerMeta) => {
    const initial = Array.from(new Set<McpPermission>([
      'network:external',
      ...(server.permissions?.length ? server.permissions : DEFAULT_MCP_PERMISSIONS),
    ]));
    setAuthSelectedPerms(initial);
    setAuthError(null);
    setAuthServerId(server.id);
  };

  const confirmAuthAndConnect = async () => {
    if (!authServer) return;
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await connectExternalMcpServer(authServer.id, {
        permissions: authSelectedPerms,
      });
      setExternalServers((prev) =>
        prev.map((s) => (s.id === res.server.id ? res.server : s)),
      );
      if (res.ok) {
        setAuthServerId(null);
        setAuthError(null);
      } else {
        setAuthError(res.error || 'O servidor recusou a conexão.');
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Falha ao conectar ao servidor MCP.');
    } finally {
      setAuthBusy(false);
    }
  };

  const cancelAuthPrompt = () => {
    setAuthServerId(null);
    setAuthError(null);
  };

  const handleDisconnectExternal = async (id: string) => {
    setExtServersError(null);
    try {
      const updated = await disconnectExternalMcpServer(id);
      setExternalServers((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      if (runnerServerId === id) {
        setRunnerServerId(null);
        setRunnerResult(null);
        setRunnerError(null);
      }
    } catch (err) {
      setExtServersError(err instanceof Error ? err.message : 'Erro ao desconectar servidor.');
    }
  };

  const handleDeleteExternal = async (id: string) => {
    setExtServersError(null);
    try {
      await deleteExternalMcpServer(id);
      setExternalServers((prev) => prev.filter((s) => s.id !== id));
      if (runnerServerId === id) {
        setRunnerServerId(null);
        setRunnerResult(null);
        setRunnerError(null);
      }
    } catch (err) {
      setExtServersError(err instanceof Error ? err.message : 'Erro ao remover servidor.');
    }
  };

  const handleRunExternalTool = async (srv: ExternalMcpServerMeta) => {
    if (!runnerToolName) return;
    setRunnerError(null);
    setRunnerResult(null);
    let parsedArgs: Record<string, unknown> = {};
    try {
      const raw = runnerArgsText.trim() ? JSON.parse(runnerArgsText) : {};
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        setRunnerError('Os argumentos devem ser um objeto JSON válido.');
        return;
      }
      parsedArgs = raw as Record<string, unknown>;
    } catch {
      setRunnerError('JSON de argumentos inválido.');
      return;
    }

    setRunnerBusy(true);
    try {
      const result = await callExternalMcpTool(srv.id, runnerToolName, parsedArgs);
      setRunnerResult(JSON.stringify(result, null, 2));
    } catch (err) {
      setRunnerError(err instanceof Error ? err.message : 'Falha ao executar ferramenta.');
    } finally {
      setRunnerBusy(false);
    }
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

  const handleAddMcpServer = async (e: React.FormEvent) => {
    e.preventDefault();
    setMcpFormError(null);
    const name = mcpName.trim();
    const url = mcpUrl.trim();
    if (!name || !url) {
      setMcpFormError('Informe o nome e a URL do servidor MCP.');
      return;
    }
    const urlErr = validateMcpUrl(url, 'http');
    if (urlErr) {
      setMcpFormError(urlErr);
      return;
    }
    setMcpFormBusy(true);
    try {
      const created = await createExternalMcpServer({
        name,
        transport: 'http',
        url,
        permissions: Array.from(new Set<McpPermission>(['network:external', ...DEFAULT_MCP_PERMISSIONS])),
      });
      setExternalServers((prev) => [created, ...prev]);
      setAddingMcp(false);
      setMcpName('');
      setMcpUrl('');
      openAuthPrompt(created);
    } catch (err) {
      setMcpFormError(
        err instanceof Error ? err.message : 'Não foi possível adicionar o servidor MCP externo.',
      );
    } finally {
      setMcpFormBusy(false);
    }
  };

  const handleClearAllLogs = async () => {
    setClearingLogs(true);
    try {
      mcpManager.clearLogs();
      extensionManager.clearLogs();
      await clearOfficialMcpAuditLogs().catch(() => undefined);
      setServerLogs([]);
    } finally {
      setClearingLogs(false);
    }
  };

  const toggleExtPerm = (perm: ExtensionPermission) => {
    if (extKind === 'webhook' && perm === 'network:webhook') return;
    setExtPerms((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const toggleAuthPerm = (perm: McpPermission) => {
    if (perm === 'network:external') return;
    setAuthSelectedPerms((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const mcpCount = inboundCount + externalServers.length;
  const navTabs: Array<{ id: HubTab; label: string; Icon: typeof PrismIcons.Puzzle; count?: number }> = [
    { id: 'extensions', label: 'Extensões', Icon: PrismIcons.Puzzle, count: extensions.length || undefined },
    { id: 'mcp', label: 'Servidores MCP', Icon: PrismIcons.Plug, count: mcpCount || undefined },
    { id: 'logs', label: 'Registro', Icon: PrismIcons.ScrollText, count: combinedLogs.length || undefined },
  ];

  return (
    <div className="oxm-backdrop" onClick={onClose}>
      <div className="oxm-shell" role="dialog" aria-modal="true" aria-label="Extensões e MCP" onClick={(e) => e.stopPropagation()}>
        {/* Clean Single-Row Studio Header */}
        <header className="oxm-header">
          <span className="oxm-title">Extensões e MCP</span>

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
            <PrismIcons.Xmark size={16} />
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
                  {extWizardOpen ? <PrismIcons.Xmark size={14} /> : <PrismIcons.Plus size={14} />}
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
                            <PrismIcons.ArrowRight size={14} />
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
                            <PrismIcons.ArrowLeft size={14} />
                            <span>Voltar</span>
                          </button>
                          <div className="oxm-actions">
                            <button type="button" className="btn ghost" onClick={resetExtWizard}>
                              Cancelar
                            </button>
                            <button type="button" className="btn primary" onClick={handleInstallExtension}>
                              <PrismIcons.ShieldCheck size={14} />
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
                    <PrismIcons.Puzzle size={22} className="oxm-empty-ico" />
                    <h4>Nenhuma extensão instalada</h4>
                    <p>
                      Crie um plugin JavaScript isolado ou conecte um webhook HTTP real para automatizar tarefas no seu projeto.
                    </p>
                    {!extWizardOpen && (
                      <button type="button" className="btn primary" onClick={() => setExtWizardOpen(true)}>
                        <PrismIcons.Plus size={14} />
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
                            <PrismIcons.Play size={12} />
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
                            <PrismIcons.Trash size={12} />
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

          {/* ── 2. SERVIDORES MCP (Real per-connection endpoints + server-side external proxy) ── */}
          {tab === 'mcp' && (
            <>
              <div className="oxm-stage-head">
                <div>
                  <h3 className="oxm-stage-title">Servidores MCP</h3>
                  <p className="oxm-stage-desc">
                    Conexão direta por link com comunicação JSON-RPC 2.0 real via servidor.
                  </p>
                </div>
                <div className="oxm-actions">
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={extServersLoading}
                    onClick={() => void loadExternalServers()}
                  >
                    <PrismIcons.Refresh size={13} className={extServersLoading ? 'net-spin' : ''} />
                    <span>Atualizar</span>
                  </button>
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => {
                      setMcpFormError(null);
                      setAddingMcp((v) => !v);
                    }}
                  >
                    {addingMcp ? <PrismIcons.Xmark size={14} /> : <PrismIcons.Plus size={14} />}
                    <span>{addingMcp ? 'Fechar' : 'Adicionar servidor externo'}</span>
                  </button>
                </div>
              </div>

              <div className="oxm-scroll">
                <OfficialMcpEndpointSection
                  onLogsChange={setServerLogs}
                  onCountChange={setInboundCount}
                />

                <div className="oxm-section-divider">
                  <span>Servidores MCP externos (saída via proxy seguro)</span>
                </div>

                {extServersError && <div className="oxm-notice is-error">{extServersError}</div>}

                {addingMcp && (
                  <form className="oxm-panel" onSubmit={(e) => void handleAddMcpServer(e)}>
                    <div className="oxm-step-bar">
                      <span className="is-current">1. Link do servidor</span>
                      <span className="oxm-sep" aria-hidden="true">/</span>
                      <span>2. Autorização explícita</span>
                    </div>

                    {mcpFormError && <div className="oxm-notice is-error">{mcpFormError}</div>}

                    <div className="oxm-form-stack">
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
                        <label htmlFor="oxm-mcp-url">Link do servidor MCP (HTTP / HTTPS Streamable MCP)</label>
                        <input
                          id="oxm-mcp-url"
                          className="oxm-input oxm-mono"
                          value={mcpUrl}
                          onChange={(e) => setMcpUrl(e.target.value)}
                          placeholder="https://seu-servidor-mcp.com/mcp"
                        />
                      </div>

                      <div className="oxm-actions is-end">
                        <button type="button" className="btn ghost" onClick={() => setAddingMcp(false)}>
                          Cancelar
                        </button>
                        <button type="submit" className="btn primary" disabled={mcpFormBusy}>
                          <PrismIcons.ShieldCheck size={14} />
                          <span>{mcpFormBusy ? 'Salvando…' : 'Revisar e autorizar'}</span>
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                {extServersLoading && externalServers.length === 0 ? (
                  <div className="oxm-meta oxm-meta-empty">Carregando servidores externos…</div>
                ) : externalServers.length === 0 ? (
                  <div className="oxm-empty">
                    <PrismIcons.Plug size={22} className="oxm-empty-ico" />
                    <h4>Nenhum servidor MCP externo configurado</h4>
                    <p>
                      Adicione o link HTTP/HTTPS de um servidor MCP compatível com JSON-RPC 2.0 (Streamable HTTP). A conexão é intermediada pelo servidor sem bloqueios de CORS.
                    </p>
                    {!addingMcp && (
                      <button type="button" className="btn primary" onClick={() => setAddingMcp(true)}>
                        <PrismIcons.Plus size={14} />
                        <span>Adicionar servidor externo</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="oxm-list">
                    {externalServers.map((srv) => {
                      const statusLabel =
                        srv.lastStatus === 'connected'
                          ? 'Conectado'
                          : srv.lastStatus === 'error'
                            ? 'Falha na conexão'
                            : 'Desconectado';
                      const runnerOpen = runnerServerId === srv.id;

                      return (
                        <article key={srv.id} className="oxm-row">
                          <div className="oxm-row-main">
                            <div className="oxm-row-head">
                              <span className="oxm-row-name">{srv.name}</span>
                              <span className={`oxm-meta oxm-status-text is-${srv.lastStatus}`}>
                                {statusLabel} · HTTP
                                {srv.tools.length > 0 ? ` · ${srv.tools.length} ferramenta(s)` : ''}
                                {srv.serverInfo?.name ? ` · ${srv.serverInfo.name}` : ''}
                              </span>
                            </div>
                            <div className="oxm-meta oxm-mono">{srv.url}</div>
                            {srv.authorizedAt && (
                              <div className="oxm-meta oxm-meta-perms">
                                Autorizado em {new Date(srv.authorizedAt).toLocaleTimeString('pt-BR', { hour12: false })}
                              </div>
                            )}
                          </div>

                          <div className="oxm-actions">
                            {srv.lastStatus === 'connected' ? (
                              <>
                                {srv.tools.length > 0 && (
                                  <button
                                    type="button"
                                    className="btn ghost oxm-btn-sm"
                                    onClick={() => {
                                      if (runnerOpen) {
                                        setRunnerServerId(null);
                                      } else {
                                        setRunnerServerId(srv.id);
                                        setRunnerToolName(srv.tools[0]?.name ?? '');
                                        setRunnerArgsText('{}');
                                        setRunnerResult(null);
                                        setRunnerError(null);
                                      }
                                    }}
                                  >
                                    {runnerOpen ? <PrismIcons.ChevronUp size={12} /> : <PrismIcons.ChevronDown size={12} />}
                                    <span>Ferramentas</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn oxm-btn-sm"
                                  onClick={() => void handleDisconnectExternal(srv.id)}
                                >
                                  Desconectar
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="btn primary oxm-btn-sm"
                                onClick={() => openAuthPrompt(srv)}
                              >
                                <PrismIcons.ShieldCheck size={12} />
                                <span>Conectar</span>
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn danger oxm-btn-sm"
                              aria-label="Remover servidor"
                              onClick={() => void handleDeleteExternal(srv.id)}
                            >
                              <PrismIcons.Trash size={12} />
                            </button>
                          </div>

                          {srv.lastError && (
                            <div className="oxm-notice is-error oxm-row-expand">{srv.lastError}</div>
                          )}

                          {runnerOpen && srv.tools.length > 0 && (
                            <div className="oxm-row-expand oxm-token-form">
                              <div className="oxm-form-grid">
                                <div className="oxm-field">
                                  <label htmlFor={`oxm-tool-${srv.id}`}>Ferramenta real descoberta</label>
                                  <select
                                    id={`oxm-tool-${srv.id}`}
                                    className="oxm-select oxm-mono"
                                    value={runnerToolName}
                                    onChange={(e) => {
                                      setRunnerToolName(e.target.value);
                                      setRunnerResult(null);
                                      setRunnerError(null);
                                    }}
                                  >
                                    {srv.tools.map((t) => (
                                      <option key={t.name} value={t.name}>
                                        {t.name}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div className="oxm-field" style={{ justifyContent: 'flex-end' }}>
                                  <button
                                    type="button"
                                    className="btn primary"
                                    disabled={runnerBusy || !runnerToolName}
                                    onClick={() => void handleRunExternalTool(srv)}
                                  >
                                    <PrismIcons.Play size={12} />
                                    <span>{runnerBusy ? 'Executando…' : 'Executar tools/call'}</span>
                                  </button>
                                </div>
                              </div>

                              <div className="oxm-field">
                                <label htmlFor={`oxm-args-${srv.id}`}>Argumentos (JSON)</label>
                                <textarea
                                  id={`oxm-args-${srv.id}`}
                                  className="oxm-textarea"
                                  value={runnerArgsText}
                                  onChange={(e) => setRunnerArgsText(e.target.value)}
                                />
                              </div>

                              {runnerError && <div className="oxm-notice is-error">{runnerError}</div>}
                              {runnerResult && <pre className="oxm-pre">{runnerResult}</pre>}
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {/* ── 3. REGISTRO DE AUDITORIA ── */}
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
                  disabled={combinedLogs.length === 0 || clearingLogs}
                  onClick={() => void handleClearAllLogs()}
                >
                  {clearingLogs ? 'Limpando…' : 'Limpar'}
                </button>
              </div>
              <div className="oxm-scroll">
                {combinedLogs.length === 0 ? (
                  <div className="oxm-empty">
                    <PrismIcons.ScrollText size={22} className="oxm-empty-ico" />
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

        {/* Mandatory External MCP Server Authorization Confirmation Overlay */}
        {authServer && (
          <div className="oxm-auth-overlay" onClick={cancelAuthPrompt}>
            <div className="oxm-auth-dialog" onClick={(e) => e.stopPropagation()}>
              <div className="oxm-auth-head">
                <PrismIcons.ShieldAlert size={20} className="oxm-auth-ico" />
                <div>
                  <h4>Autorizar conexão MCP externa</h4>
                  <p>
                    O servidor <strong>{authServer.name}</strong> será contatado via handshake JSON-RPC 2.0 real. Revise os acessos abaixo antes de confirmar.
                  </p>
                </div>
              </div>

              <div className="oxm-auth-meta">
                <div><span>Origem</span><strong className="oxm-mono">{safeOrigin(authServer.url)}</strong></div>
                <div><span>Endpoint</span><strong className="oxm-mono">{authServer.url}</strong></div>
                <div><span>Transporte</span><strong className="oxm-mono">HTTP / SSE (Proxy)</strong></div>
              </div>

              {authError && <div className="oxm-notice is-error">{authError}</div>}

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
                <button type="button" className="btn ghost" onClick={cancelAuthPrompt} disabled={authBusy}>
                  Recusar
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={authBusy}
                  onClick={() => void confirmAuthAndConnect()}
                >
                  <PrismIcons.ShieldCheck size={14} />
                  <span>{authBusy ? 'Conectando…' : 'Autorizar e conectar'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
