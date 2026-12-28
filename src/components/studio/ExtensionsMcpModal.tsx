import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Play,
  Plug,
  Plus,
  Puzzle,
  RefreshCw,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  extensionManager,
  PERMISSION_LABELS,
} from '../../engine/extensions/extensionManager';
import {
  DEFAULT_MCP_PERMISSIONS,
  MCP_PERMISSION_INFO,
  mcpManager,
  validateMcpUrl,
  type OfficialMcpAuditEntry,
} from '../../engine/mcp/mcpClient';
import { OfficialMcpEndpointSection } from './OfficialMcpEndpointSection';
import type {
  ExtensionPermission,
  McpPermission,
  McpServerConfig,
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

  // Guided MCP server connection flow
  const [addingMcp, setAddingMcp] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [mcpTransport, setMcpTransport] = useState<McpServerConfig['transport']>('http');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpToken, setMcpToken] = useState('');
  const [mcpFormError, setMcpFormError] = useState<string | null>(null);
  const [probeMsg, setProbeMsg] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [serverLogs, setServerLogs] = useState<OfficialMcpAuditEntry[]>([]);

  // Explicit MCP server authorization dialog
  const [authServerId, setAuthServerId] = useState<string | null>(null);
  const [authSelectedPerms, setAuthSelectedPerms] = useState<McpPermission[]>([]);

  useEffect(() => {
    mcpManager.bindLocalHost();
    const u1 = extensionManager.subscribe(() => forceTick((v) => v + 1));
    const u2 = mcpManager.subscribe(() => forceTick((v) => v + 1));
    return () => { u1(); u2(); };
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
      permissions: Array.from(new Set<McpPermission>(['network:external', ...DEFAULT_MCP_PERMISSIONS])),
    });
    setAddingMcp(false);
    setMcpName('');
    setMcpUrl('');
    setMcpToken('');
    openAuthPrompt(created);
  };

  const toggleExtPerm = (perm: ExtensionPermission) => {
    if (extKind === 'webhook' && perm === 'network:webhook') return;
    setExtPerms((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const toggleAuthPerm = (perm: McpPermission) => {
    if (perm === 'network:external') return;
    setAuthSelectedPerms((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const navTabs: Array<{ id: HubTab; label: string; Icon: typeof Puzzle; count?: number }> = [
    { id: 'extensions', label: 'Extensões', Icon: Puzzle, count: extensions.length || undefined },
    { id: 'mcp', label: 'Servidores MCP', Icon: Plug, count: servers.length || undefined },
    { id: 'logs', label: 'Registro', Icon: ScrollText, count: combinedLogs.length || undefined },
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
                <OfficialMcpEndpointSection onLogsChange={setServerLogs} />

                <div className="oxm-section-divider">
                  <span>Servidores MCP externos (saída)</span>
                </div>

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
                    O servidor <strong>{authServer.name}</strong> solicita permissão para conectar-se à ORVIA ENGINE. Revise os acessos abaixo antes de confirmar.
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
