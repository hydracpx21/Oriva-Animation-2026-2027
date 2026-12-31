import React, { useCallback, useEffect, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import {
  MCP_PERMISSION_INFO,
  createOfficialMcpConnection,
  fetchOfficialMcpConfig,
  revokeOfficialMcpConnection,
  rotateOfficialMcpConnectionLink,
  updateOfficialMcpConnection,
  verifyOfficialMcpConnectionById,
  type OfficialMcpAuditEntry,
  type OfficialMcpConfig,
  type OfficialMcpConnectionMeta,
  type OfficialMcpVerifyResult,
} from '../../engine/mcp/mcpClient';
import type { McpPermission } from '../../types';

const SERVER_SCOPES: McpPermission[] = [
  'projects:read',
  'scene:read',
  'scene:write',
  'timeline:control',
  'audio:read',
  'physics:write',
  'style:write',
];

const DEFAULT_NEW_SCOPES: McpPermission[] = [
  'projects:read',
  'scene:read',
  'audio:read',
];

const EXPIRATION_OPTIONS: Array<{ label: string; value: string }> = [
  { label: 'Sem expiração', value: '' },
  { label: '7 dias', value: '7' },
  { label: '30 dias', value: '30' },
  { label: '90 dias', value: '90' },
];

const RISK_LABEL: Record<'low' | 'medium' | 'high', string> = {
  low: 'Risco baixo',
  medium: 'Risco médio',
  high: 'Risco alto',
};

function normalizeCustomOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function replaceUrlOrigin(urlStr: string, origin: string | null): string {
  if (!origin) return urlStr;
  try {
    const u = new URL(urlStr);
    return `${origin}${u.pathname}${u.search}`;
  } catch {
    return urlStr;
  }
}

function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return Promise.resolve(ok);
  } catch {
    return Promise.resolve(false);
  }
}

export function OfficialMcpEndpointSection({
  onLogsChange,
  onCountChange,
}: {
  onLogsChange?: (logs: OfficialMcpAuditEntry[]) => void;
  onCountChange?: (count: number) => void;
}) {
  const [config, setConfig] = useState<OfficialMcpConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newScopes, setNewScopes] = useState<McpPermission[]>(DEFAULT_NEW_SCOPES);
  const [newExpiry, setNewExpiry] = useState('30');
  const [formBusy, setFormBusy] = useState(false);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [snippetState, setSnippetState] = useState<{ connId: string; mode: 'claude' | 'curl' } | null>(null);
  const [expandedPermId, setExpandedPermId] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [verifyResults, setVerifyResults] = useState<Record<string, OfficialMcpVerifyResult>>({});
  const [busyConnId, setBusyConnId] = useState<string | null>(null);
  const [justCreated, setJustCreated] = useState<{ id: string; label: string; url: string } | null>(null);
  const [customPublicOrigin, setCustomPublicOrigin] = useState('');

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const data = await fetchOfficialMcpConfig();
      setConfig(data);
      onLogsChange?.(data.logs ?? []);
      onCountChange?.(data.connections?.length ?? 0);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao carregar os links MCP.');
    } finally {
      setLoading(false);
    }
  }, [onLogsChange, onCountChange]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const triggerCopy = async (key: string, value: string) => {
    const ok = await copyText(value);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
    }
  };

  const handleCreateConnection = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const label = newLabel.trim();
    if (label.length < 2) {
      setError('Informe um nome para identificar esta conexão (mínimo 2 caracteres).');
      return;
    }
    if (!newScopes.length) {
      setError('Selecione pelo menos uma permissão.');
      return;
    }
    setFormBusy(true);
    try {
      const expiresInDays = newExpiry ? Number(newExpiry) : null;
      const res = await createOfficialMcpConnection({
        label,
        permissions: newScopes,
        expiresInDays,
      });
      setJustCreated({
        id: res.connection.id,
        label: res.connection.label,
        url: res.connectionUrl,
      });
      setNewLabel('');
      setNewScopes(DEFAULT_NEW_SCOPES);
      setNewExpiry('30');
      setCreating(false);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar link MCP.');
    } finally {
      setFormBusy(false);
    }
  };

  const handleToggleEnabled = async (id: string, enabled: boolean) => {
    setError(null);
    setBusyConnId(id);
    try {
      await updateOfficialMcpConnection(id, { enabled });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar conexão.');
    } finally {
      setBusyConnId(null);
    }
  };

  const handleToggleScope = async (conn: OfficialMcpConnectionMeta, scope: McpPermission) => {
    const next = conn.permissions.includes(scope)
      ? conn.permissions.filter((p) => p !== scope)
      : [...conn.permissions, scope];
    if (!next.length) {
      setError('Cada conexão precisa manter pelo menos uma permissão ativa.');
      return;
    }
    setError(null);
    setBusyConnId(conn.id);
    try {
      await updateOfficialMcpConnection(conn.id, { permissions: next });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar permissões.');
    } finally {
      setBusyConnId(null);
    }
  };

  const handleRotate = async (conn: OfficialMcpConnectionMeta) => {
    setError(null);
    setBusyConnId(conn.id);
    try {
      const res = await rotateOfficialMcpConnectionLink(conn.id);
      setJustCreated({
        id: res.connection.id,
        label: res.connection.label,
        url: res.connectionUrl,
      });
      setVerifyResults((prev) => {
        const next = { ...prev };
        delete next[conn.id];
        return next;
      });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao gerar novo link.');
    } finally {
      setBusyConnId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    setBusyConnId(id);
    try {
      await revokeOfficialMcpConnection(id);
      if (expandedPermId === id) setExpandedPermId(null);
      if (snippetState?.connId === id) setSnippetState(null);
      if (justCreated?.id === id) setJustCreated(null);
      setVerifyResults((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir conexão.');
    } finally {
      setBusyConnId(null);
    }
  };

  const resolvedCustomOrigin = normalizeCustomOrigin(customPublicOrigin);
  const hasInvalidCustomOrigin = customPublicOrigin.trim().length > 0 && !resolvedCustomOrigin;

  const runRealVerify = async (connId: string) => {
    if (hasInvalidCustomOrigin) {
      setError('Informe um domínio público HTTPS válido (ex.: https://seu-app.run.app).');
      return;
    }
    setVerifyingId(connId);
    setError(null);
    try {
      const res = await verifyOfficialMcpConnectionById(connId, resolvedCustomOrigin ?? undefined);
      setVerifyResults((prev) => ({ ...prev, [connId]: res }));
      await refresh();
    } finally {
      setVerifyingId(null);
    }
  };

  const connections = config?.connections ?? [];
  const activeCount = connections.filter((c) => c.enabled && !c.expired).length;

  return (
    <section className="oxm-panel oxm-official-panel">
      <div className="oxm-official-head">
        <div className="oxm-official-title-wrap">
          <div className="oxm-official-title-row">
            <PrismIcons.Link size={14} className="oxm-accent-ico" />
            <h4>Link MCP da PRISM ENGINE (entrada)</h4>
            {config && (
              <span className={`oxm-live-dot${config.bridgeConnected ? ' is-online' : ''}`}>
                {config.bridgeConnected ? 'Editor conectado' : 'Editor aguardando'}
              </span>
            )}
          </div>
          <p className="oxm-stage-desc">
            Crie uma conexão para gerar apenas o link direto (sem token separado) pronto para conectar IAs externas via Streamable HTTP / JSON-RPC 2.0.
          </p>
        </div>

        <div className="oxm-actions">
          <button
            type="button"
            className="btn ghost oxm-btn-sm"
            onClick={() => void refresh()}
            disabled={loading}
          >
            <PrismIcons.Refresh size={12} className={loading ? 'net-spin' : ''} />
            <span>Atualizar</span>
          </button>
          <button
            type="button"
            className="btn primary oxm-btn-sm"
            onClick={() => {
              setError(null);
              setCreating((v) => !v);
            }}
          >
            <PrismIcons.Plus size={12} />
            <span>{creating ? 'Fechar' : 'Criar link MCP'}</span>
          </button>
        </div>
      </div>

      {error && <div className="oxm-notice is-error">{error}</div>}

      {config && connections.length > 0 && (
        <div className="oxm-official-meta">
          <span>Protocolo MCP <strong>{config.protocolVersion}</strong></span>
          <span>·</span>
          <span><strong>{config.tools.length}</strong> ferramenta(s)</span>
          <span>·</span>
          <span><strong>{activeCount}</strong> conexão(ões) ativa(s)</span>
          <span>·</span>
          <span><strong>{config.activeSessions}</strong> sessão(ões) externa(s)</span>
        </div>
      )}

      {config?.isPrivatePreviewHost && !resolvedCustomOrigin && (
        <div className="oxm-notice is-warn">
          <strong>Acesso externo bloqueado na prévia privada:</strong> o endereço atual (<code>ais-dev</code>) exige login do Google e redireciona o ChatGPT antes dele chegar ao servidor MCP. Para conectar no ChatGPT, <strong>publique o aplicativo</strong> (URL pública) ou informe um domínio/túnel HTTPS público abaixo.
        </div>
      )}

      {config && (connections.length > 0 || config.isPrivatePreviewHost) && (
        <div className="oxm-origin-row">
          <div className="oxm-field">
            <label htmlFor="oxm-public-origin">Domínio público / Túnel HTTPS (opcional)</label>
            <div className="oxm-origin-input-wrap">
              <input
                id="oxm-public-origin"
                type="url"
                className="oxm-input oxm-mono"
                value={customPublicOrigin}
                onChange={(e) => setCustomPublicOrigin(e.target.value)}
                placeholder={config.publicBaseUrl || 'https://seu-app-publico.run.app'}
              />
              {customPublicOrigin.trim() && (
                <button
                  type="button"
                  className="btn ghost oxm-btn-sm"
                  onClick={() => setCustomPublicOrigin('')}
                >
                  Limpar
                </button>
              )}
            </div>
            {hasInvalidCustomOrigin && (
              <span className="oxm-field-error">Digite uma URL completa começando com https:// ou http://</span>
            )}
          </div>
        </div>
      )}

      {/* Newly created link highlight */}
      {justCreated && (() => {
        const createdDisplayUrl = replaceUrlOrigin(justCreated.url, resolvedCustomOrigin);
        return (
          <div className="oxm-token-reveal">
            <div className="oxm-token-reveal-head">
              <PrismIcons.ShieldCheck size={14} />
              <strong>Link pronto para “{justCreated.label}”</strong>
            </div>
            <p>
              Cole este link diretamente no ChatGPT ou cliente MCP externo — não é necessário informar token ou cabeçalho de autorização.
            </p>
            <div className="oxm-endpoint-box">
              <span className="oxm-endpoint-label">LINK</span>
              <input
                type="text"
                readOnly
                aria-label="Link direto de conexão MCP"
                className="oxm-endpoint-input oxm-mono"
                value={createdDisplayUrl}
                onFocus={(e) => e.currentTarget.select()}
              />
              <button
                type="button"
                className="btn primary oxm-btn-sm"
                onClick={() => void triggerCopy('created-url', createdDisplayUrl)}
              >
                {copiedKey === 'created-url' ? <PrismIcons.Check size={12} /> : <PrismIcons.Copy size={12} />}
                <span>{copiedKey === 'created-url' ? 'Copiado' : 'Copiar link'}</span>
              </button>
              <button
                type="button"
                className="btn ghost oxm-btn-sm"
                onClick={() => setJustCreated(null)}
              >
                Fechar
              </button>
            </div>
          </div>
        );
      })()}

      {/* Creation Form */}
      {creating && (
        <form className="oxm-token-form" onSubmit={(e) => void handleCreateConnection(e)}>
          <div className="oxm-form-grid">
            <div className="oxm-field">
              <label htmlFor="oxm-new-conn-label">Nome da conexão</label>
              <input
                id="oxm-new-conn-label"
                className="oxm-input"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="Ex.: Claude, ChatGPT, Cursor"
                autoFocus
              />
            </div>

            <div className="oxm-field">
              <label htmlFor="oxm-new-conn-exp">Validade do link</label>
              <select
                id="oxm-new-conn-exp"
                className="oxm-select"
                value={newExpiry}
                onChange={(e) => setNewExpiry(e.target.value)}
              >
                {EXPIRATION_OPTIONS.map((opt) => (
                  <option key={opt.label} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="oxm-field">
            <label>Permissões liberadas neste link</label>
            <div className="oxm-perm-list is-compact">
              {SERVER_SCOPES.map((scope) => {
                const info = MCP_PERMISSION_INFO[scope];
                const checked = newScopes.includes(scope);
                return (
                  <label key={scope} className={`oxm-perm-row${checked ? ' is-checked' : ''}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setNewScopes((prev) =>
                          prev.includes(scope)
                            ? prev.filter((p) => p !== scope)
                            : [...prev, scope],
                        )
                      }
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
            <button
              type="button"
              className="btn ghost oxm-btn-sm"
              onClick={() => setCreating(false)}
            >
              Cancelar
            </button>
            <button type="submit" className="btn primary oxm-btn-sm" disabled={formBusy}>
              <PrismIcons.Link size={12} />
              <span>{formBusy ? 'Criando…' : 'Criar link real'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Connections List — empty state shows NO links */}
      <div className="oxm-tokens-list">
        {loading ? (
          <div className="oxm-meta oxm-meta-empty">Carregando conexões MCP…</div>
        ) : connections.length === 0 ? (
          !creating && (
            <div className="oxm-meta oxm-meta-empty">
              Nenhum link MCP criado ainda. Clique em <strong>Criar link MCP</strong> para gerar um endereço real pronto para conectar sua IA externa.
            </div>
          )
        ) : (
          connections.map((conn) => {
            const permsExpanded = expandedPermId === conn.id;
            const isBusy = busyConnId === conn.id;
            const vRes = verifyResults[conn.id];
            const activeSnippet = snippetState?.connId === conn.id ? snippetState.mode : null;
            const statusText = conn.expired
              ? 'Expirada'
              : conn.enabled
                ? 'Ativa'
                : 'Desativada';
            const statusClass = conn.expired
              ? 'is-error'
              : conn.enabled
                ? 'is-connected'
                : '';

            const displayUrl = conn.connectionUrl
              ? replaceUrlOrigin(conn.connectionUrl, resolvedCustomOrigin)
              : null;

            const claudeSnippet = displayUrl
              ? JSON.stringify(
                  {
                    mcpServers: {
                      'orvia-engine': {
                        url: displayUrl,
                      },
                    },
                  },
                  null,
                  2,
                )
              : '';

            const curlSnippet = displayUrl
              ? `curl -X POST "${displayUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "Accept: application/json, text/event-stream" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"mcp-client","version":"1.0"}}}'`
              : '';

            return (
              <div key={conn.id} className="oxm-tok-row">
                <div className="oxm-tok-main">
                  <div className="oxm-row-head">
                    <span className="oxm-row-name">{conn.label}</span>
                    <span className={`oxm-meta oxm-status-text ${statusClass}`}>{statusText}</span>
                    <span className="oxm-meta oxm-mono">{conn.prefix}</span>
                    <span className="oxm-meta">
                      {conn.permissions.length} permissão(ões) · {conn.requestCount} chamada(s)
                      {conn.expiresAt
                        ? ` · Expira em ${new Date(conn.expiresAt).toLocaleDateString('pt-BR')}`
                        : ' · Sem expiração'}
                      {conn.lastUsedAt
                        ? ` · Último uso ${new Date(conn.lastUsedAt).toLocaleTimeString('pt-BR', { hour12: false })}`
                        : ' · Nunca usada'}
                    </span>
                  </div>

                  <div className="oxm-actions">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={conn.enabled}
                      disabled={isBusy || conn.expired}
                      aria-label={conn.enabled ? 'Desativar link' : 'Ativar link'}
                      className={`oxm-switch${conn.enabled && !conn.expired ? ' is-on' : ''}`}
                      onClick={() => void handleToggleEnabled(conn.id, !conn.enabled)}
                    />
                    {conn.linkAvailable && displayUrl && (
                      <button
                        type="button"
                        className="btn ghost oxm-btn-sm"
                        disabled={verifyingId === conn.id}
                        onClick={() => void runRealVerify(conn.id)}
                      >
                        <PrismIcons.Refresh size={12} className={verifyingId === conn.id ? 'net-spin' : ''} />
                        <span>{verifyingId === conn.id ? 'Testando…' : 'Testar'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn ghost oxm-btn-sm"
                      disabled={isBusy}
                      onClick={() => void handleRotate(conn)}
                    >
                      <PrismIcons.Refresh size={12} />
                      <span>Novo link</span>
                    </button>
                    <button
                      type="button"
                      className="btn ghost oxm-btn-sm"
                      onClick={() => setExpandedPermId(permsExpanded ? null : conn.id)}
                    >
                      {permsExpanded ? <PrismIcons.ChevronUp size={12} /> : <PrismIcons.ChevronDown size={12} />}
                      <span>Permissões</span>
                    </button>
                    <button
                      type="button"
                      className="btn danger oxm-btn-sm"
                      disabled={isBusy}
                      aria-label="Excluir conexão"
                      onClick={() => void handleDelete(conn.id)}
                    >
                      <PrismIcons.Trash size={12} />
                    </button>
                  </div>
                </div>

                {conn.linkAvailable && displayUrl ? (
                  <>
                    <div className="oxm-endpoint-box">
                      <span className="oxm-endpoint-label">LINK</span>
                      <input
                        type="text"
                        readOnly
                        aria-label={`Link da conexão ${conn.label}`}
                        className="oxm-endpoint-input oxm-mono"
                        value={displayUrl}
                        onFocus={(e) => e.currentTarget.select()}
                      />
                      <button
                        type="button"
                        className="btn oxm-btn-sm"
                        onClick={() => void triggerCopy(`url-${conn.id}`, displayUrl)}
                      >
                        {copiedKey === `url-${conn.id}` ? <PrismIcons.Check size={12} /> : <PrismIcons.Copy size={12} />}
                        <span>{copiedKey === `url-${conn.id}` ? 'Copiado' : 'Copiar link'}</span>
                      </button>
                    </div>

                    <div className="oxm-snippet-bar">
                      <button
                        type="button"
                        className={`btn ghost oxm-btn-sm${activeSnippet === 'claude' ? ' is-active-btn' : ''}`}
                        onClick={() =>
                          setSnippetState(
                            activeSnippet === 'claude' ? null : { connId: conn.id, mode: 'claude' },
                          )
                        }
                      >
                        JSON (mcpServers)
                      </button>
                      <button
                        type="button"
                        className={`btn ghost oxm-btn-sm${activeSnippet === 'curl' ? ' is-active-btn' : ''}`}
                        onClick={() =>
                          setSnippetState(
                            activeSnippet === 'curl' ? null : { connId: conn.id, mode: 'curl' },
                          )
                        }
                      >
                        Comando curl
                      </button>
                    </div>

                    {activeSnippet && (
                      <div className="oxm-snippet-box">
                        <div className="oxm-snippet-head">
                          <span>
                            {activeSnippet === 'claude'
                              ? 'Configuração pronta (apenas URL)'
                              : 'Teste real HTTP / JSON-RPC 2.0'}
                          </span>
                          <button
                            type="button"
                            className="btn ghost oxm-btn-sm"
                            onClick={() =>
                              void triggerCopy(
                                `snip-${conn.id}`,
                                activeSnippet === 'claude' ? claudeSnippet : curlSnippet,
                              )
                            }
                          >
                            {copiedKey === `snip-${conn.id}` ? <PrismIcons.Check size={12} /> : <PrismIcons.Copy size={12} />}
                            <span>{copiedKey === `snip-${conn.id}` ? 'Copiado' : 'Copiar'}</span>
                          </button>
                        </div>
                        <pre className="oxm-pre">
                          {activeSnippet === 'claude' ? claudeSnippet : curlSnippet}
                        </pre>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="oxm-notice is-warn">
                    Este link continua funcionando nas IAs já conectadas. Clique em <strong>Novo link</strong> para gerar e copiar um novo endereço.
                  </div>
                )}

                {vRes && (
                  <div className={`oxm-notice${vRes.ok ? ' is-ok' : vRes.localOk ? ' is-warn' : ' is-error'}`}>
                    {vRes.ok ? (
                      <>
                        Conexão e handshake confirmados para IAs externas em <strong>{vRes.latencyMs}ms</strong>{' '}
                        · MCP {vRes.protocolVersion} · {vRes.toolCount} ferramenta(s) disponível(is).
                      </>
                    ) : vRes.localOk && vRes.publicReachable === false ? (
                      <>
                        Protocolo MCP válido no servidor ({vRes.toolCount ?? 0} ferramenta(s) em {vRes.latencyMs ?? 0}ms),
                        mas o ChatGPT ainda não consegue acessar esta URL externamente:{' '}
                        <strong>{vRes.error}</strong>
                      </>
                    ) : (
                      vRes.error || 'Falha na validação do link.'
                    )}
                  </div>
                )}

                {permsExpanded && (
                  <div className="oxm-perm-list is-compact oxm-tok-perms">
                    {SERVER_SCOPES.map((scope) => {
                      const info = MCP_PERMISSION_INFO[scope];
                      const checked = conn.permissions.includes(scope);
                      return (
                        <label
                          key={scope}
                          className={`oxm-perm-row${checked ? ' is-checked' : ''}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={isBusy}
                            onChange={() => void handleToggleScope(conn, scope)}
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
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
