import { useEffect, useMemo, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import {
  extensionManager,
  PERMISSION_LABELS,
} from '../../engine/extensions/extensionManager';
import { useCollab } from '../../store/collabStore';
import { CollabPanel } from './CollabPanel';
import type { ExtensionPermission } from '../../types';

export type HubModalTab = 'extensions' | 'collab' | 'logs';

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
  initialTab: 'extensions' | 'collab';
  onClose: () => void;
}) {
  const [tab, setTab] = useState<HubModalTab>(initialTab === 'collab' ? 'collab' : 'extensions');
  const [, forceTick] = useState(0);

  const collabTeam = useCollab((s) => s.team);
  const collabActivity = useCollab((s) => s.activity);
  const collabPendingCount = collabTeam?.pendingRequests.length ?? 0;

  // Guided extension install flow
  const [extWizardOpen, setExtWizardOpen] = useState(false);
  const [extWizardStep, setExtWizardStep] = useState<1 | 2>(1);
  const [extKind, setExtKind] = useState<'plugin' | 'webhook'>('plugin');
  const [extName, setExtName] = useState('');
  const [extDesc, setExtDesc] = useState('');
  const [extWebhookUrl, setExtWebhookUrl] = useState('');
  const [extScript, setExtScript] = useState('const scene = await prism.getSceneSummary();\nreturn scene;');
  const [extPerms, setExtPerms] = useState<ExtensionPermission[]>(['scene:read', 'ui:notify']);
  const [extError, setExtError] = useState<string | null>(null);
  const [editingScriptId, setEditingScriptId] = useState<string | null>(null);
  const [editingScriptText, setEditingScriptText] = useState('');

  useEffect(() => {
    const unsub = extensionManager.subscribe(() => forceTick((v) => v + 1));
    return () => { unsub(); };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const extensions = extensionManager.getAll();
  const extLogs = extensionManager.getLogs();

  const combinedLogs = useMemo(() => {
    const out: Array<{ id: string; time: string; source: string; dir: string; method: string; detail: string }> = [];
    for (const l of extLogs) {
      out.push({
        id: l.id,
        time: l.time,
        source: l.extName,
        dir: l.level === 'error' ? 'err' : 'in',
        method: 'plugin',
        detail: l.message,
      });
    }
    for (const a of collabActivity) {
      out.push({
        id: a.id,
        time: new Date(a.at).toLocaleTimeString('pt-BR', { hour12: false }),
        source: `Equipe · ${a.nick}`,
        dir: 'in',
        method: 'collab',
        detail: a.action,
      });
    }
    return out.sort((a, b) => b.time.localeCompare(a.time)).slice(0, 120);
  }, [extLogs, collabActivity]);

  const resetExtWizard = () => {
    setExtWizardOpen(false);
    setExtWizardStep(1);
    setExtKind('plugin');
    setExtName('');
    setExtDesc('');
    setExtWebhookUrl('');
    setExtScript('const scene = await prism.getSceneSummary();\nreturn scene;');
    setExtPerms(['scene:read', 'ui:notify']);
    setExtError(null);
  };

  const advanceExtStep = () => {
    setExtError(null);
    if (!extName.trim()) {
      setExtError('Informe o nome do plugin.');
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
      id: `prism.user.${slug}.${Date.now().toString(36)}`,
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
            { key: 'url', label: 'URL do Webhook', type: 'string' as const, defaultValue: extWebhookUrl.trim() },
            { key: 'includeObjects', label: 'Incluir objetos', type: 'boolean' as const, defaultValue: false },
          ]
        : [],
      commands: [{ id: 'run', label: extKind === 'webhook' ? 'Enviar webhook' : 'Executar script' }],
      webhookUrl: extKind === 'webhook' ? extWebhookUrl.trim() : undefined,
      webhookEvents: extKind === 'webhook' ? ['manual' as const] : undefined,
      script: extKind === 'plugin' ? extScript : undefined,
    };
    const res = extensionManager.install(manifest);
    if (!res.ok) {
      setExtError(res.error);
      return;
    }
    resetExtWizard();
  };

  const toggleExtPerm = (perm: ExtensionPermission) => {
    if (extKind === 'webhook' && perm === 'network:webhook') return;
    setExtPerms((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const navTabs: Array<{ id: HubModalTab; label: string; Icon: typeof PrismIcons.Puzzle; count?: number }> = [
    { id: 'extensions', label: 'Plugins', Icon: PrismIcons.Puzzle, count: extensions.length || undefined },
    {
      id: 'collab',
      label: 'Colaboração',
      Icon: PrismIcons.Persons,
      count: collabPendingCount || collabTeam?.onlineCount || undefined,
    },
    { id: 'logs', label: 'Registro', Icon: PrismIcons.ScrollText, count: combinedLogs.length || undefined },
  ];

  return (
    <div className="oxm-backdrop" onClick={onClose}>
      <div className="oxm-shell" role="dialog" aria-modal="true" aria-label="Plugins e Colaboração" onClick={(e) => e.stopPropagation()}>
        <header className="oxm-header">
          <span className="oxm-title">Plugins e Colaboração</span>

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
          {tab === 'extensions' && (
            <>
              <div className="oxm-stage-head">
                <div>
                  <h3 className="oxm-stage-title">Plugins</h3>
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
                  <span>{extWizardOpen ? 'Fechar formulário' : 'Novo plugin'}</span>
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
                            <div className="oxm-segmented" role="radiogroup" aria-label="Tipo de plugin">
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
                    <h4>Nenhum plugin instalado</h4>
                    <p>
                      Crie um plugin JavaScript isolado ou conecte um webhook HTTP real para automatizar tarefas no seu projeto.
                    </p>
                    {!extWizardOpen && (
                      <button type="button" className="btn primary" onClick={() => setExtWizardOpen(true)}>
                        <PrismIcons.Plus size={14} />
                        <span>Novo plugin</span>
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
                            aria-label={ext.enabled ? 'Desativar plugin' : 'Ativar plugin'}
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
                            aria-label="Remover plugin"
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

          {tab === 'collab' && (
            <>
              <div className="oxm-stage-head">
                <div>
                  <h3 className="oxm-stage-title">Colaboração Online</h3>
                  <p className="oxm-stage-desc">
                    Edite o mesmo projeto simultaneamente pela internet (até 10 usuários em tempo real no PC e Android).
                  </p>
                </div>
              </div>
              <div className="oxm-scroll">
                <CollabPanel />
              </div>
            </>
          )}

          {tab === 'logs' && (
            <>
              <div className="oxm-stage-head">
                <div>
                  <h3 className="oxm-stage-title">Registro</h3>
                  <p className="oxm-stage-desc">
                    Execuções de plugins e atividades recentes da equipe online.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={extLogs.length === 0}
                  onClick={() => extensionManager.clearLogs()}
                >
                  Limpar plugins
                </button>
              </div>
              <div className="oxm-scroll">
                {combinedLogs.length === 0 ? (
                  <div className="oxm-empty">
                    <PrismIcons.ScrollText size={22} className="oxm-empty-ico" />
                    <h4>Nenhum evento registrado</h4>
                    <p>As execuções de plugins e ações da equipe aparecerão aqui.</p>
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
      </div>
    </div>
  );
}
