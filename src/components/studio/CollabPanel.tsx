import { useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useCollab, type CollabLookupResult } from '../../store/collabStore';
import { useStudio } from '../../store/studioStore';
import { notify } from '../../store/toastStore';
import { SelectField } from '../ui/controls';

function initialOf(name: string): string {
  const clean = (name || '?').trim();
  return clean ? clean.charAt(0).toUpperCase() : '?';
}

function formatClock(ts: number | null | undefined): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '—';
  }
}

export function CollabAvatar({
  name,
  color,
  size = 'md',
  offline = false,
  title,
}: {
  name: string;
  color: string;
  size?: 'xs' | 'md' | 'lg';
  offline?: boolean;
  title?: string;
}) {
  const cls = `collab-avatar-circle${size === 'lg' ? ' is-lg' : size === 'xs' ? ' is-xs' : ''}${offline ? ' is-offline' : ''}`;
  return (
    <span className={cls} style={{ background: color }} title={title ?? name} aria-label={name}>
      {initialOf(name)}
    </span>
  );
}

export function CollabPanel({
  allowCreate = true,
  onJoinedOrEntered,
}: {
  allowCreate?: boolean;
  onJoinedOrEntered?: () => void;
}) {
  const project = useStudio((s) => s.project);
  const status = useCollab((s) => s.status);
  const nick = useCollab((s) => s.nick);
  const setNick = useCollab((s) => s.setNick);
  const team = useCollab((s) => s.team);
  const memberId = useCollab((s) => s.memberId);
  const rev = useCollab((s) => s.rev);
  const presences = useCollab((s) => s.presences);
  const activity = useCollab((s) => s.activity);
  const pendingJoin = useCollab((s) => s.pendingJoin);
  const lastError = useCollab((s) => s.lastError);
  const savingCloud = useCollab((s) => s.savingCloud);

  const createTeam = useCollab((s) => s.createTeam);
  const lookupTeamByCode = useCollab((s) => s.lookupTeamByCode);
  const requestJoinTeam = useCollab((s) => s.requestJoinTeam);
  const cancelPendingJoin = useCollab((s) => s.cancelPendingJoin);
  const approveRequest = useCollab((s) => s.approveRequest);
  const rejectRequest = useCollab((s) => s.rejectRequest);
  const updateMemberPermissions = useCollab((s) => s.updateMemberPermissions);
  const removeMember = useCollab((s) => s.removeMember);
  const regenerateInviteCode = useCollab((s) => s.regenerateInviteCode);
  const saveProjectToCloud = useCollab((s) => s.saveProjectToCloud);
  const leaveTeam = useCollab((s) => s.leaveTeam);
  const closeTeam = useCollab((s) => s.closeTeam);
  const requestResync = useCollab((s) => s.requestResync);
  const canLocalSave = useCollab((s) => s.canLocalSave);

  const [teamName, setTeamName] = useState('');
  const [maxMembers, setMaxMembers] = useState(10);
  const [createBusy, setCreateBusy] = useState(false);

  const [inviteInput, setInviteInput] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupResult, setLookupResult] = useState<CollabLookupResult | null>(null);
  const [joinBusy, setJoinBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const me = team?.members.find((m) => m.id === memberId) ?? null;
  const isOwner = me?.role === 'owner';

  const handleCreate = async () => {
    setLocalError(null);
    if (!nick.trim()) {
      setLocalError('Informe seu Nick antes de criar a equipe.');
      return;
    }
    setCreateBusy(true);
    try {
      await createTeam({
        name: teamName.trim() || undefined,
        maxMembers: Math.max(2, Math.min(10, maxMembers)),
      });
      setTeamName('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Falha ao criar a equipe.');
    } finally {
      setCreateBusy(false);
    }
  };

  const handleLookup = async () => {
    setLocalError(null);
    setLookupResult(null);
    const digits = inviteInput.replace(/\D+/g, '');
    if (digits.length !== 8) {
      setLocalError('Digite um código de convite com exatamente 8 números.');
      return;
    }
    setLookupBusy(true);
    try {
      const found = await lookupTeamByCode(digits);
      setLookupResult(found);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Equipe não encontrada.');
    } finally {
      setLookupBusy(false);
    }
  };

  const handleRequestJoin = async () => {
    if (!lookupResult) return;
    setLocalError(null);
    if (!nick.trim()) {
      setLocalError('Informe seu Nick para solicitar entrada na equipe.');
      return;
    }
    setJoinBusy(true);
    try {
      const outcome = await requestJoinTeam(lookupResult.id, lookupResult.inviteCode);
      if (outcome === 'approved') {
        setLookupResult(null);
        setInviteInput('');
        onJoinedOrEntered?.();
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Não foi possível solicitar entrada.');
    } finally {
      setJoinBusy(false);
    }
  };

  const handleCopyCode = async () => {
    if (!team) return;
    try {
      await navigator.clipboard.writeText(team.inviteCode);
      setCopiedCode(true);
      notify('Código de 8 dígitos copiado!', 'success');
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      notify(`Código: ${team.inviteCode}`, 'info');
    }
  };

  const statusText =
    status === 'connected'
      ? 'Conectado em tempo real'
      : status === 'reconnecting'
        ? 'Reconectando automaticamente…'
        : status === 'connecting'
          ? 'Conectando ao servidor…'
          : status === 'waiting_approval'
            ? 'Aguardando aprovação do Owner'
            : 'Desconectado';

  return (
    <div className="collab-panel">
      {/* Nick bar (always visible) */}
      <div className="collab-nick-bar">
        <span className="collab-nick-label">
          <PrismIcons.Person size={13} />
          <span>Seu Nick no editor</span>
        </span>
        <input
          type="text"
          className="input collab-nick-input"
          value={nick}
          maxLength={28}
          placeholder="Ex.: Lucas, Ana…"
          onChange={(e) => setNick(e.target.value)}
        />
        <span className="muted" style={{ fontSize: 11, marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span className={`collab-dot is-${status}`} />
          <span>{statusText}</span>
        </span>
      </div>

      {(localError || lastError) && (
        <div className="collab-notice is-error">{localError || lastError}</div>
      )}

      {/* Pending approval waiting state */}
      {pendingJoin && !team && (
        <div className="collab-card">
          <div className="collab-card-head">
            <div>
              <h4 className="collab-card-title">
                <PrismIcons.Clock size={14} />
                Solicitação enviada
              </h4>
              <p className="collab-card-sub">
                Aguardando o Owner aprovar sua entrada em <strong>{pendingJoin.teamName}</strong> ({pendingJoin.projectName}).
                Você entrará automaticamente assim que for aceito.
              </p>
            </div>
            <button type="button" className="btn small danger" onClick={cancelPendingJoin}>
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* NOT IN TEAM: Create team + Join by 8-digit code */}
      {!team && !pendingJoin && (
        <div className={allowCreate ? 'collab-grid-2' : 'collab-panel'}>
          {allowCreate && (
            <section className="collab-card">
              <div className="collab-card-head">
                <div>
                  <h4 className="collab-card-title">
                    <PrismIcons.Persons size={14} />
                    Criar equipe
                  </h4>
                  <p className="collab-card-sub">
                    Crie uma sessão online real deste projeto e convide até 10 pessoas com código de 8 números.
                  </p>
                </div>
              </div>

              <div className="collab-field">
                <label htmlFor="collab-team-name">Nome da equipe</label>
                <input
                  id="collab-team-name"
                  type="text"
                  className="input"
                  maxLength={52}
                  placeholder={project ? `Equipe · ${project.name}` : 'Nome da equipe'}
                  value={teamName}
                  onChange={(e) => setTeamName(e.target.value)}
                />
              </div>

              <div className="collab-field">
                <label>Limite de participantes (máx. 10)</label>
                <SelectField
                  value={String(maxMembers)}
                  onChange={(v) => setMaxMembers(Number(v))}
                  label="Limite de participantes"
                  options={[2, 3, 4, 5, 6, 8, 10].map((n) => ({
                    value: String(n),
                    label: `Até ${n} usuários simultâneos`,
                  }))}
                />
              </div>

              <button
                type="button"
                className="btn primary"
                disabled={createBusy || !project}
                onClick={() => void handleCreate()}
              >
                <PrismIcons.Plus size={14} />
                <span>{createBusy ? 'Criando equipe…' : 'Criar equipe'}</span>
              </button>
            </section>
          )}

          <section className="collab-card">
            <div className="collab-card-head">
              <div>
                <h4 className="collab-card-title">
                  <PrismIcons.Key size={14} />
                  Inserir código de convite
                </h4>
                <p className="collab-card-sub">
                  Digite os 8 números recebidos do Owner para localizar a equipe pela internet e solicitar entrada.
                </p>
              </div>
            </div>

            <div className="collab-field">
              <label htmlFor="collab-invite-code">Código de convite (8 números)</label>
              <div className="collab-code-row">
                <input
                  id="collab-invite-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={8}
                  className="input collab-code-input"
                  placeholder="00000000"
                  value={inviteInput}
                  onChange={(e) => setInviteInput(e.target.value.replace(/\D+/g, '').slice(0, 8))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleLookup();
                  }}
                />
                <button
                  type="button"
                  className="btn primary"
                  disabled={lookupBusy || inviteInput.length !== 8}
                  onClick={() => void handleLookup()}
                >
                  <PrismIcons.Search size={13} />
                  <span>{lookupBusy ? 'Buscando…' : 'Procurar equipe'}</span>
                </button>
              </div>
            </div>

            {lookupResult && (
              <div className="collab-lookup-result">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <strong style={{ fontSize: 13 }}>{lookupResult.name}</strong>
                  <span className="collab-role-tag">{lookupResult.engineMode.toUpperCase()}</span>
                </div>
                <div className="collab-lookup-meta">
                  <span>Projeto: <strong>{lookupResult.projectName}</strong></span>
                  <span>Owner: <strong>{lookupResult.ownerNick}</strong></span>
                  <span>{lookupResult.memberCount}/{lookupResult.maxMembers} membros ({lookupResult.onlineCount} online)</span>
                </div>
                <button
                  type="button"
                  className="btn primary"
                  disabled={joinBusy || (lookupResult.full && !lookupResult.isMember)}
                  onClick={() => void handleRequestJoin()}
                >
                  <PrismIcons.Check size={14} />
                  <span>
                    {lookupResult.isMember
                      ? 'Entrar na equipe'
                      : lookupResult.full
                        ? 'Equipe cheia (máx. 10)'
                        : joinBusy
                          ? 'Enviando solicitação…'
                          : 'Solicitar entrada'}
                  </span>
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ACTIVE TEAM VIEW */}
      {team && (
        <>
          <section className="collab-card">
            <div className="collab-card-head">
              <div>
                <h4 className="collab-card-title">
                  <PrismIcons.Globe size={14} />
                  {team.name}
                  <span className="collab-role-tag is-owner">{team.engineMode.toUpperCase()}</span>
                </h4>
                <p className="collab-card-sub">
                  Projeto: <strong>{team.projectName}</strong> · Rev <strong>#{rev}</strong> · Último salvamento: {formatClock(team.savedAt)}{team.savedByNick ? ` por ${team.savedByNick}` : ''}
                </p>
              </div>
              <div className="oxm-actions">
                <button
                  type="button"
                  className="btn small"
                  title="Sincronizar estado completo do servidor"
                  onClick={() => {
                    requestResync();
                    notify('Sincronizando com o servidor…', 'info');
                  }}
                >
                  <PrismIcons.Refresh size={12} />
                  <span>Sincronizar</span>
                </button>
                <button
                  type="button"
                  className="btn small primary"
                  disabled={savingCloud || !canLocalSave()}
                  onClick={() => void saveProjectToCloud(false)}
                >
                  <PrismIcons.Save size={12} />
                  <span>{savingCloud ? 'Salvando…' : 'Salvar seguro'}</span>
                </button>
                {isOwner ? (
                  <button type="button" className="btn small danger" onClick={() => void closeTeam()}>
                    Encerrar
                  </button>
                ) : (
                  <button type="button" className="btn small danger" onClick={() => void leaveTeam()}>
                    Sair
                  </button>
                )}
              </div>
            </div>

            <div className="collab-invite-box">
              <div>
                <div style={{ fontSize: 10.5, color: 'var(--muted)', fontWeight: 600 }}>
                  Código de convite (compartilhe com até {team.maxMembers} pessoas)
                </div>
                <div className="collab-invite-digits">{team.inviteCode}</div>
              </div>
              <div className="oxm-actions">
                <button type="button" className="btn small" onClick={() => void handleCopyCode()}>
                  {copiedCode ? <PrismIcons.Check size={12} /> : <PrismIcons.Copy size={12} />}
                  <span>{copiedCode ? 'Copiado' : 'Copiar código'}</span>
                </button>
                {isOwner && (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => void regenerateInviteCode().catch((e) => setLocalError(e.message))}
                  >
                    <PrismIcons.Refresh size={12} />
                    <span>Novo código</span>
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Pending requests (Owner only) */}
          {isOwner && team.pendingRequests.length > 0 && (
            <section className="collab-card">
              <div className="collab-card-head">
                <h4 className="collab-card-title">
                  <PrismIcons.Warning size={14} style={{ color: 'var(--warn)' }} />
                  Solicitações pendentes ({team.pendingRequests.length})
                </h4>
              </div>
              <div className="collab-member-list">
                {team.pendingRequests.map((req) => (
                  <div className="collab-member-row" key={req.id}>
                    <CollabAvatar name={req.nick} color={req.color} size="lg" />
                    <div className="collab-member-info">
                      <div className="collab-member-name">
                        <span>{req.nick}</span>
                        {req.device && <span className="collab-role-tag">{req.device}</span>}
                      </div>
                      <div className="collab-member-sub">
                        Solicitou entrada às {formatClock(req.requestedAt)}
                      </div>
                    </div>
                    <div className="oxm-actions">
                      <button
                        type="button"
                        className="btn small primary"
                        onClick={() => void approveRequest(req.id, 'editor').catch((e) => setLocalError(e.message))}
                      >
                        <PrismIcons.Check size={12} /> Aceitar (Editor)
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => void approveRequest(req.id, 'viewer').catch((e) => setLocalError(e.message))}
                      >
                        Visualizador
                      </button>
                      <button
                        type="button"
                        className="btn small danger"
                        onClick={() => void rejectRequest(req.id).catch((e) => setLocalError(e.message))}
                      >
                        Recusar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Participants */}
          <section className="collab-card">
            <div className="collab-card-head">
              <h4 className="collab-card-title">
                <PrismIcons.Persons size={14} />
                Participantes ({team.members.length}/{team.maxMembers}) · {team.onlineCount} online
              </h4>
            </div>
            <div className="collab-member-list">
              {team.members.map((m) => {
                const live = presences[m.id] ?? m.presence;
                const isSelf = m.id === memberId;
                return (
                  <div className="collab-member-row" key={m.id}>
                    <CollabAvatar name={m.nick} color={m.color} size="lg" offline={!m.online} />
                    <div className="collab-member-info">
                      <div className="collab-member-name">
                        <span>{m.nick}{isSelf ? ' (Você)' : ''}</span>
                        <span className={`collab-role-tag${m.role === 'owner' ? ' is-owner' : ''}`}>
                          {m.role === 'owner' ? 'Owner' : m.role === 'editor' ? 'Editor' : 'Visualizador'}
                        </span>
                      </div>
                      <div className="collab-member-sub">
                        <span className={`collab-dot ${m.online ? 'is-connected' : ''}`} />
                        <span>{m.online ? (live?.actionLabel || 'Online no editor') : 'Offline'}</span>
                      </div>
                    </div>

                    {isOwner && m.role !== 'owner' && (
                      <div className="collab-perm-controls">
                        <SelectField
                          size="xs"
                          style={{ width: 118 }}
                          value={m.role}
                          label={`Função de ${m.nick}`}
                          onChange={(v) =>
                            void updateMemberPermissions(m.id, { role: v === 'viewer' ? 'viewer' : 'editor' })
                              .catch((err) => setLocalError(err.message))
                          }
                          options={[
                            { value: 'editor', label: 'Editor' },
                            { value: 'viewer', label: 'Visualizador' },
                          ]}
                        />
                        <button
                          type="button"
                          className={`collab-perm-chip${m.permissions.canEdit ? ' is-on' : ''}`}
                          onClick={() =>
                            void updateMemberPermissions(m.id, { permissions: { canEdit: !m.permissions.canEdit } })
                              .catch((err) => setLocalError(err.message))
                          }
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          className={`collab-perm-chip${m.permissions.canDelete ? ' is-on' : ''}`}
                          onClick={() =>
                            void updateMemberPermissions(m.id, { permissions: { canDelete: !m.permissions.canDelete } })
                              .catch((err) => setLocalError(err.message))
                          }
                        >
                          Excluir
                        </button>
                        <button
                          type="button"
                          className={`collab-perm-chip${m.permissions.canSave ? ' is-on' : ''}`}
                          onClick={() =>
                            void updateMemberPermissions(m.id, { permissions: { canSave: !m.permissions.canSave } })
                              .catch((err) => setLocalError(err.message))
                          }
                        >
                          Salvar
                        </button>
                        <button
                          type="button"
                          className="btn tiny danger"
                          title={`Remover ${m.nick}`}
                          onClick={() => void removeMember(m.id).catch((err) => setLocalError(err.message))}
                        >
                          <PrismIcons.Trash size={11} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Live activity feed */}
          <section className="collab-card">
            <div className="collab-card-head">
              <h4 className="collab-card-title">
                <PrismIcons.ScrollText size={14} />
                Atividade em tempo real
              </h4>
            </div>
            <div className="collab-activity-list">
              {activity.length === 0 ? (
                <div className="muted" style={{ fontSize: 11.5 }}>Nenhuma ação registrada ainda.</div>
              ) : (
                activity.map((item) => (
                  <div className="collab-activity-item" key={item.id}>
                    <CollabAvatar name={item.nick} color={item.color} size="xs" />
                    <span><strong>{item.nick}</strong> {item.action}</span>
                    <span className="collab-activity-time">{formatClock(item.at)}</span>
                  </div>
                ))
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
