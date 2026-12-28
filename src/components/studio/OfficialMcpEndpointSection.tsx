import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  MCP_PERMISSION_INFO,
  createOfficialMcpToken,
  fetchOfficialMcpConfig,
  revokeOfficialMcpToken,
  testOfficialMcpEndpoint,
  updateOfficialMcpToken,
  type OfficialMcpAuditEntry,
  type OfficialMcpConfig,
  type OfficialMcpTestResult,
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

const RISK_LABEL: Record<'low' | 'medium' | 'high', string> = {
  low: 'Risco baixo',
  medium: 'Risco médio',
  high: 'Risco alto',
};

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
}: {
  onLogsChange?: (logs: OfficialMcpAuditEntry[]) => void;
}) {
  const [config, setConfig] = useState<OfficialMcpConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newScopes, setNewScopes] = useState<McpPermission[]>(DEFAULT_NEW_SCOPES);
  const [formBusy, setFormBusy] = useState(false);

  const [revealedToken, setRevealedToken] = useState<{ label: string; value: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [snippetMode, setSnippetMode] = useState<'none' | 'claude' | 'curl'>('none');
  const [expandedTokenId, setExpandedTokenId] = useState<string | null>(null);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<OfficialMcpTestResult | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const data = await fetchOfficialMcpConfig();
      setConfig(data);
      onLogsChange?.(data.logs ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao carregar o endpoint MCP oficial.');
    } finally {
      setLoading(false);
    }
  }, [onLogsChange]);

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

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const label = newLabel.trim();
    if (label.length < 2) {
      setError('Informe um nome para identificar o cliente de IA (mínimo 2 caracteres).');
      return;
    }
    if (!newScopes.length) {
      setError('Selecione pelo menos uma permissão.');
      return;
    }
    setFormBusy(true);
    try {
      const res = await createOfficialMcpToken(label, newScopes);
      setRevealedToken({ label: res.meta.label, value: res.token });
      setNewLabel('');
      setNewScopes(DEFAULT_NEW_SCOPES);
      setCreating(false);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao gerar token.');
    } finally {
      setFormBusy(false);
    }
  };

  const handleToggleEnabled = async (id: string, enabled: boolean) => {
    setError(null);
    try {
      await updateOfficialMcpToken(id, { enabled });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar token.');
    }
  };

  const handleToggleTokenScope = async (id: string, current: McpPermission[], scope: McpPermission) => {
    const next = current.includes(scope)
      ? current.filter((p) => p !== scope)
      : [...current, scope];
    if (!next.length) {
      setError('Cada token precisa manter pelo menos uma permissão ativa.');
      return;
    }
    setError(null);
    try {
      await updateOfficialMcpToken(id, { permissions: next });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar permissões.');
    }
  };

  const handleRevoke = async (id: string) => {
    setError(null);
    try {
      await revokeOfficialMcpToken(id);
      if (expandedTokenId === id) setExpandedTokenId(null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao revogar token.');
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setError(null);
    setTestResult(null);
    try {
      const res = await testOfficialMcpEndpoint();
      setTestResult(res);
      await refresh();
    } catch (err) {
      setTestResult({
        ok: false,
        error: err instanceof Error ? err.message : 'Falha ao testar endpoint.',
      });
    } finally {
      setTesting(false);
    }
  };

  const endpointUrl = config?.endpointUrl || `${window.location.origin}/api/mcp`;
  const tokenPlaceholder = revealedToken?.value ?? '<SEU_TOKEN_ORVIA_MCP>';

  const claudeSnippet = JSON.stringify(
    {
      mcpServers: {
        'orvia-engine': {
          url: endpointUrl,
          headers: {
            Authorization: `Bearer ${tokenPlaceholder}`,
          },
        },
      },
    },
    null,
    2,
  );

  const curlSnippet = `curl -X POST "${endpointUrl}" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -H "Authorization: Bearer ${tokenPlaceholder}" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl-check","version":"1.0"}}}'`;

  return (
    <section className="oxm-panel oxm-official-panel">
      <div className="oxm-official-head">
        <div className="oxm-official-title-wrap">
          <div className="oxm-official-title-row">
            <Link2 size={14} className="oxm-accent-ico" />
            <h4>Endpoint Oficial ORVIA ENGINE (MCP)</h4>
            {config && (
              <span className={`oxm-live-dot${config.bridgeConnected ? ' is-online' : ''}`}>
                {config.bridgeConnected ? 'Bridge ao vivo' : 'Editor desconectado'}
              </span>
            )}
          </div>
          <p className="oxm-stage-desc">
            Conecte Claude e outros clientes MCP externos via Streamable HTTP (JSON-RPC 2.0) com token Bearer e permissões granulares.
          </p>
        </div>

        <div className="oxm-actions">
          <button
            type="button"
            className="btn ghost oxm-btn-sm"
            disabled={testing}
            onClick={() => void handleTest()}
          >
            <RefreshCw size={12} className={testing ? 'net-spin' : ''} />
            <span>{testing ? 'Testando…' : 'Testar endpoint'}</span>
          </button>
          <button
            type="button"
            className="btn primary oxm-btn-sm"
            onClick={() => setCreating((v) => !v)}
          >
            <Plus size={12} />
            <span>{creating ? 'Fechar' : 'Novo token'}</span>
          </button>
        </div>
      </div>

      {error && <div className="oxm-notice is-error">{error}</div>}

      {/* Official URL Bar with Copy */}
      <div className="oxm-endpoint-box">
        <span className="oxm-endpoint-label">URL</span>
        <input
          type="text"
          readOnly
          aria-label="Endereço oficial MCP da ORVIA ENGINE"
          className="oxm-endpoint-input oxm-mono"
          value={endpointUrl}
          onFocus={(e) => e.currentTarget.select()}
        />
        <button
          type="button"
          className="btn oxm-btn-sm"
          onClick={() => void triggerCopy('url', endpointUrl)}
        >
          {copiedKey === 'url' ? <Check size={12} /> : <Copy size={12} />}
          <span>{copiedKey === 'url' ? 'Copiado' : 'Copiar URL'}</span>
        </button>
      </div>

      {config && (
        <div className="oxm-official-meta">
          <span>Protocolo MCP <strong>{config.protocolVersion}</strong></span>
          <span>·</span>
          <span><strong>{config.tools.length}</strong> ferramentas disponíveis</span>
          <span>·</span>
          <span><strong>{config.tokens.filter((t) => t.enabled).length}</strong> token(s) ativo(s)</span>
          <span>·</span>
          <span><strong>{config.activeSessions}</strong> sessão(ões) externa(s)</span>
        </div>
      )}

      {testResult && (
        <div className={`oxm-notice${testResult.ok ? ' is-ok' : ' is-error'}`}>
          {testResult.ok ? (
            <>
              Endpoint respondeu em <strong>{testResult.latencyMs}ms</strong> · MCP {testResult.protocolVersion} · {testResult.toolCount} ferramenta(s) · {testResult.projectCount} projeto(s) salvo(s) · {testResult.bridgeConnected ? 'Bridge do editor conectado' : 'Modo leitura em disco (abra o projeto para edição ao vivo)'}.
            </>
          ) : (
            testResult.error || 'Falha no teste do endpoint.'
          )}
        </div>
      )}

      {/* One-time Token Reveal Banner */}
      {revealedToken && (
        <div className="oxm-token-reveal">
          <div className="oxm-token-reveal-head">
            <ShieldCheck size={14} />
            <strong>Token gerado para “{revealedToken.label}”</strong>
          </div>
          <p>
            Copie este segredo agora — por segurança, apenas o hash criptográfico fica salvo no servidor.
          </p>
          <div className="oxm-endpoint-box">
            <input
              type="text"
              readOnly
              className="oxm-endpoint-input oxm-mono"
              value={revealedToken.value}
              onFocus={(e) => e.currentTarget.select()}
            />
            <button
              type="button"
              className="btn primary oxm-btn-sm"
              onClick={() => void triggerCopy('new-token', revealedToken.value)}
            >
              {copiedKey === 'new-token' ? <Check size={12} /> : <Copy size={12} />}
              <span>{copiedKey === 'new-token' ? 'Copiado' : 'Copiar token'}</span>
            </button>
            <button
              type="button"
              className="btn ghost oxm-btn-sm"
              onClick={() => setRevealedToken(null)}
            >
              Ocultar
            </button>
          </div>
        </div>
      )}

      {/* Token Creation Form */}
      {creating && (
        <form className="oxm-token-form" onSubmit={(e) => void handleCreateToken(e)}>
          <div className="oxm-field">
            <label htmlFor="oxm-new-tok-label">Nome da integração</label>
            <input
              id="oxm-new-tok-label"
              className="oxm-input"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="Ex.: Claude Desktop, Cursor, IA do Estúdio"
              autoFocus
            />
          </div>

          <div className="oxm-field">
            <label>Permissões concedidas a este token</label>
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
                          prev.includes(scope) ? prev.filter((p) => p !== scope) : [...prev, scope],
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
            <button type="button" className="btn ghost oxm-btn-sm" onClick={() => setCreating(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn primary oxm-btn-sm" disabled={formBusy}>
              <KeyRound size={12} />
              <span>{formBusy ? 'Gerando…' : 'Gerar token seguro'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Integration Snippets (Claude / MCP Client JSON / curl) */}
      <div className="oxm-snippet-bar">
        <span className="oxm-snippet-label">Configuração pronta:</span>
        <button
          type="button"
          className={`btn ghost oxm-btn-sm${snippetMode === 'claude' ? ' is-active-btn' : ''}`}
          onClick={() => setSnippetMode((m) => (m === 'claude' ? 'none' : 'claude'))}
        >
          Claude / Cliente MCP (JSON)
        </button>
        <button
          type="button"
          className={`btn ghost oxm-btn-sm${snippetMode === 'curl' ? ' is-active-btn' : ''}`}
          onClick={() => setSnippetMode((m) => (m === 'curl' ? 'none' : 'curl'))}
        >
          Comando curl
        </button>
      </div>

      {snippetMode !== 'none' && (
        <div className="oxm-snippet-box">
          <div className="oxm-snippet-head">
            <span>{snippetMode === 'claude' ? 'Configuração JSON (mcpServers)' : 'Teste HTTP / JSON-RPC 2.0'}</span>
            <button
              type="button"
              className="btn ghost oxm-btn-sm"
              onClick={() => void triggerCopy('snippet', snippetMode === 'claude' ? claudeSnippet : curlSnippet)}
            >
              {copiedKey === 'snippet' ? <Check size={12} /> : <Copy size={12} />}
              <span>{copiedKey === 'snippet' ? 'Copiado' : 'Copiar'}</span>
            </button>
          </div>
          <pre className="oxm-pre">{snippetMode === 'claude' ? claudeSnippet : curlSnippet}</pre>
        </div>
      )}

      {/* Token List & Permission Manager */}
      <div className="oxm-tokens-list">
        {loading ? (
          <div className="oxm-meta">Carregando configuração MCP oficial…</div>
        ) : !config?.tokens.length ? (
          <div className="oxm-meta oxm-meta-empty">
            Nenhum token ativo. Gere um token acima para autenticar Claude ou outra ferramenta de IA externa.
          </div>
        ) : (
          config.tokens.map((tok) => {
            const expanded = expandedTokenId === tok.id;
            return (
              <div key={tok.id} className="oxm-tok-row">
                <div className="oxm-tok-main">
                  <div className="oxm-row-head">
                    <span className="oxm-row-name">{tok.label}</span>
                    <span className="oxm-meta oxm-mono">{tok.prefix}</span>
                    <span className="oxm-meta">
                      {tok.permissions.length} permissão(ões) · {tok.requestCount} chamada(s)
                      {tok.lastUsedAt
                        ? ` · Último uso ${new Date(tok.lastUsedAt).toLocaleTimeString('pt-BR', { hour12: false })}`
                        : ' · Nunca usado'}
                    </span>
                  </div>
                  <div className="oxm-actions">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={tok.enabled}
                      aria-label={tok.enabled ? 'Desativar token' : 'Ativar token'}
                      className={`oxm-switch${tok.enabled ? ' is-on' : ''}`}
                      onClick={() => void handleToggleEnabled(tok.id, !tok.enabled)}
                    />
                    <button
                      type="button"
                      className="btn ghost oxm-btn-sm"
                      onClick={() => setExpandedTokenId(expanded ? null : tok.id)}
                    >
                      {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                      <span>Permissões</span>
                    </button>
                    <button
                      type="button"
                      className="btn danger oxm-btn-sm"
                      aria-label="Revogar token"
                      onClick={() => void handleRevoke(tok.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {expanded && (
                  <div className="oxm-perm-list is-compact oxm-tok-perms">
                    {SERVER_SCOPES.map((scope) => {
                      const info = MCP_PERMISSION_INFO[scope];
                      const checked = tok.permissions.includes(scope);
                      return (
                        <label key={scope} className={`oxm-perm-row${checked ? ' is-checked' : ''}`}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => void handleToggleTokenScope(tok.id, tok.permissions, scope)}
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
