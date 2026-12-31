import { useEffect, useMemo, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { Brand } from '../ui/Brand';
import { useStudio } from '../../store/studioStore';
import { filterObjectsForMode } from '../../engine/scene/modeIsolation';
import {
  exportDocsAsJson,
  exportDocsAsMarkdown,
  loadInstitutionalDocs,
  resetInstitutionalDocs,
  saveInstitutionalDocs,
  type AboutLegalTab,
  type LegalSection,
  type OrviaInstitutionalDocs,
} from '../../data/aboutLegalDocs';

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function AboutLegalModal() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<AboutLegalTab>('about');
  const [docs, setDocs] = useState<OrviaInstitutionalDocs>(() => loadInstitutionalDocs());
  const [draft, setDraft] = useState<OrviaInstitutionalDocs | null>(null);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [licQuery, setLicQuery] = useState('');
  const [expandedLicId, setExpandedLicId] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  const project = useStudio((s) => s.project);
  const engineMode = project?.engineMode === '2d' ? '2d' : '3d';
  const modeObjectsCount = useMemo(
    () => (project ? filterObjectsForMode(project.objects, engineMode).length : 0),
    [project, engineMode],
  );

  // Listen to global event so Ajuda menu and Settings can open directly on any tab
  useEffect(() => {
    const onOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tab?: AboutLegalTab }>).detail;
      setDocs(loadInstitutionalDocs());
      setTab(detail?.tab ?? 'about');
      setEditing(false);
      setDraft(null);
      setNotice(null);
      setOpen(true);
    };
    window.addEventListener('orvia:open-about', onOpen);
    return () => window.removeEventListener('orvia:open-about', onOpen);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editing) {
          setEditing(false);
          setDraft(null);
        } else {
          setOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, editing]);

  const active = editing && draft ? draft : docs;

  const filteredLicenses = useMemo(() => {
    const q = licQuery.trim().toLowerCase();
    if (!q) return active.credits.thirdPartyLicenses;
    return active.credits.thirdPartyLicenses.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        l.license.toLowerCase().includes(q) ||
        l.role.toLowerCase().includes(q),
    );
  }, [active.credits.thirdPartyLicenses, licQuery]);

  if (!open) return null;

  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((cur) => (cur === msg ? null : cur)), 2800);
  };

  const startEdit = () => {
    setDraft(JSON.parse(JSON.stringify(docs)) as OrviaInstitutionalDocs);
    setEditing(true);
    setNotice(null);
  };

  const cancelEdit = () => {
    setDraft(null);
    setEditing(false);
  };

  const saveEdit = () => {
    if (!draft) return;
    const today = new Date().toISOString().slice(0, 10);
    const updated: OrviaInstitutionalDocs = {
      ...draft,
      lastUpdated: today,
    };
    saveInstitutionalDocs(updated);
    setDocs(updated);
    setDraft(null);
    setEditing(false);
    showNotice('Documentos salvos localmente.');
  };

  const handleReset = () => {
    const fresh = resetInstitutionalDocs();
    setDocs(fresh);
    if (editing) setDraft(JSON.parse(JSON.stringify(fresh)) as OrviaInstitutionalDocs);
    showNotice('Documentos padrão restaurados.');
  };

  const handleImportJson = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as OrviaInstitutionalDocs;
      if (!parsed.identity || !parsed.about || !parsed.credits || !parsed.terms || !parsed.privacy) {
        throw new Error('Formato inválido.');
      }
      saveInstitutionalDocs(parsed);
      setDocs(parsed);
      if (editing) setDraft(parsed);
      showNotice(`Importado de “${file.name}”.`);
    } catch {
      showNotice('Arquivo JSON inválido. Use um arquivo exportado pela PRISM ENGINE.');
    } finally {
      if (importRef.current) importRef.current.value = '';
    }
  };

  const updateLegalSection = (
    docKey: 'terms' | 'privacy',
    sectionId: string,
    patch: Partial<LegalSection>,
  ) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        [docKey]: {
          ...prev[docKey],
          sections: prev[docKey].sections.map((s) => (s.id === sectionId ? { ...s, ...patch } : s)),
        },
      };
    });
  };

  const addLegalSection = (docKey: 'terms' | 'privacy') => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextNum = prev[docKey].sections.length + 1;
      return {
        ...prev,
        [docKey]: {
          ...prev[docKey],
          sections: [
            ...prev[docKey].sections,
            {
              id: `${docKey[0]}_${Date.now()}`,
              title: `${nextNum}. Nova Seção`,
              body: '',
            },
          ],
        },
      };
    });
  };

  const removeLegalSection = (docKey: 'terms' | 'privacy', sectionId: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        [docKey]: {
          ...prev[docKey],
          sections: prev[docKey].sections.filter((s) => s.id !== sectionId),
        },
      };
    });
  };

  const navItems: Array<{ id: AboutLegalTab; label: string; Icon: typeof PrismIcons.Info }> = [
    { id: 'about', label: 'Sobre', Icon: PrismIcons.Info },
    { id: 'credits', label: 'Créditos & Licenças', Icon: PrismIcons.Medal },
    { id: 'terms', label: 'Termos de Uso', Icon: PrismIcons.FileText },
    { id: 'privacy', label: 'Privacidade', Icon: PrismIcons.Shield },
  ];

  const renderLegalView = (docKey: 'terms' | 'privacy') => {
    const legal = active[docKey];
    return (
      <div className="orl-doc">
        <div className="orl-doc-head">
          {editing && draft ? (
            <input
              className="orl-input orl-input-title"
              value={legal.title}
              onChange={(e) =>
                setDraft({ ...draft, [docKey]: { ...draft[docKey], title: e.target.value } })
              }
            />
          ) : (
            <h2>{legal.title}</h2>
          )}
          <span className="orl-doc-date mono">
            Atualizado em:{' '}
            {editing && draft ? (
              <input
                type="date"
                className="orl-date-input mono"
                value={legal.lastUpdated}
                onChange={(e) =>
                  setDraft({ ...draft, [docKey]: { ...draft[docKey], lastUpdated: e.target.value } })
                }
              />
            ) : (
              legal.lastUpdated
            )}
          </span>
        </div>

        <div className="orl-note-banner">
          <PrismIcons.Info size={13} />
          {editing && draft ? (
            <textarea
              className="orl-textarea orl-textarea-sm"
              value={legal.statusNote}
              onChange={(e) =>
                setDraft({ ...draft, [docKey]: { ...draft[docKey], statusNote: e.target.value } })
              }
            />
          ) : (
            <span>{legal.statusNote}</span>
          )}
        </div>

        <div className="orl-sections">
          {legal.sections.map((sec) => (
            <article key={sec.id} className="orl-section-card">
              {editing && draft ? (
                <>
                  <div className="orl-sec-edit-row">
                    <input
                      className="orl-input"
                      value={sec.title}
                      onChange={(e) => updateLegalSection(docKey, sec.id, { title: e.target.value })}
                    />
                    <button
                      type="button"
                      className="orl-icon-btn is-danger"
                      title="Remover seção"
                      aria-label="Remover seção"
                      onClick={() => removeLegalSection(docKey, sec.id)}
                    >
                      <PrismIcons.Trash size={13} />
                    </button>
                  </div>
                  <textarea
                    className="orl-textarea"
                    rows={4}
                    value={sec.body}
                    onChange={(e) => updateLegalSection(docKey, sec.id, { body: e.target.value })}
                  />
                </>
              ) : (
                <>
                  <h3>{sec.title}</h3>
                  <p>{sec.body}</p>
                </>
              )}
            </article>
          ))}
        </div>

        {editing && draft && (
          <button type="button" className="btn small" onClick={() => addLegalSection(docKey)}>
            <PrismIcons.Plus size={13} /> Adicionar seção
          </button>
        )}

        <div className="orl-contact-strip">
          <PrismIcons.Envelope size={13} />
          <span>
            Contato oficial ({docKey === 'privacy' ? 'Privacidade / Dados' : 'Geral / Jurídico'}):{' '}
            <strong>
              {(docKey === 'privacy' ? active.identity.privacyEmail : active.identity.contactEmail) ||
                active.identity.contactEmail ||
                'Não informado — edite este documento para definir'}
            </strong>
          </span>
        </div>
      </div>
    );
  };

  return (
    <div
      className="orl-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Sobre, Créditos e Informações Legais da PRISM ENGINE"
      onClick={() => {
        if (!editing) setOpen(false);
      }}
    >
      <div className="orl-shell" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <header className="orl-header">
          <div className="orl-header-title">
            <span>PRISM ENGINE</span>
            <span className="orl-header-sep">/</span>
            <span className="orl-header-sub">Institucional &amp; Legal</span>
          </div>

          <div className="orl-header-actions">
            {editing ? (
              <>
                <button type="button" className="btn small ghost" onClick={cancelEdit}>
                  Cancelar
                </button>
                <button type="button" className="btn small primary" onClick={saveEdit}>
                  <PrismIcons.Save size={12} /> Salvar
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="btn small ghost"
                  onClick={() =>
                    downloadTextFile(
                      'orvia-engine-documentos.md',
                      exportDocsAsMarkdown(docs),
                      'text/markdown;charset=utf-8',
                    )
                  }
                  title="Exportar documentos em Markdown"
                >
                  <PrismIcons.Download size={12} /> MD
                </button>
                <button
                  type="button"
                  className="btn small ghost"
                  onClick={() =>
                    downloadTextFile(
                      'orvia-engine-documentos.json',
                      exportDocsAsJson(docs),
                      'application/json;charset=utf-8',
                    )
                  }
                  title="Exportar documentos editáveis em JSON"
                >
                  <PrismIcons.Download size={12} /> JSON
                </button>
                <button
                  type="button"
                  className="btn small"
                  onClick={startEdit}
                  title="Editar textos, contatos e seções legais"
                >
                  <PrismIcons.Pencil size={12} /> Editar
                </button>
              </>
            )}

            <button
              type="button"
              className="orl-close-btn"
              onClick={() => setOpen(false)}
              aria-label="Fechar"
            >
              <PrismIcons.Xmark size={16} />
            </button>
          </div>
        </header>

        {notice && (
          <div className="orl-notice-toast" role="status">
            {notice}
          </div>
        )}

        <div className="orl-body">
          {/* Sidebar Navigation */}
          <aside className="orl-sidebar">
            <nav className="orl-nav" aria-label="Seções institucionais">
              {navItems.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  className={`orl-nav-item${tab === id ? ' is-active' : ''}`}
                  onClick={() => setTab(id)}
                >
                  <Icon size={14} />
                  <span>{label}</span>
                </button>
              ))}
            </nav>

            <div className="orl-sidebar-meta">
              <div className="orl-meta-line">
                <span>Versão</span>
                <b className="mono">{active.identity.engineVersion}</b>
              </div>
              <div className="orl-meta-line">
                <span>Build</span>
                <b className="mono">v{active.identity.packageVersion}</b>
              </div>
              <div className="orl-meta-line">
                <span>Base</span>
                <b>{active.identity.primaryTech}</b>
              </div>
            </div>

            {editing && (
              <div className="orl-sidebar-edit-tools">
                <button
                  type="button"
                  className="btn small ghost"
                  onClick={() => importRef.current?.click()}
                >
                  <PrismIcons.Upload size={12} /> Importar JSON
                </button>
                <button type="button" className="btn small ghost" onClick={handleReset}>
                  <PrismIcons.Undo size={12} /> Restaurar padrão
                </button>
              </div>
            )}
          </aside>

          {/* Main Content Pane */}
          <main className="orl-main">
            {/* ── SOBRE ── */}
            {tab === 'about' && (
              <div className="orl-doc">
                <section className="orl-hero-card">
                  <div className="orl-hero-brand">
                    <Brand />
                    <div className="orl-hero-meta">
                      <span className="orl-chip mono">{active.identity.engineVersion}</span>
                      <span className="orl-chip mono">Build v{active.identity.packageVersion}</span>
                      <span className="orl-chip is-accent">{active.identity.primaryTech}</span>
                    </div>
                  </div>
                  {editing && draft ? (
                    <input
                      className="orl-input"
                      value={active.about.tagline}
                      onChange={(e) =>
                        setDraft({ ...draft, about: { ...draft.about, tagline: e.target.value } })
                      }
                    />
                  ) : (
                    <p className="orl-hero-tagline">{active.about.tagline}</p>
                  )}
                </section>

                <div className="orl-fact-grid">
                  <div className="orl-fact-card">
                    <span>Desenvolvedora</span>
                    <b>{active.identity.developer}</b>
                  </div>
                  <div className="orl-fact-card">
                    <span>Proprietário</span>
                    <b className="orl-jp">{active.identity.owner}</b>
                  </div>
                  <div className="orl-fact-card">
                    <span>Nome de apoio</span>
                    <b>{active.identity.supportName}</b>
                  </div>
                  <div className="orl-fact-card">
                    <span>Tecnologia principal</span>
                    <b>{active.identity.primaryTech}</b>
                  </div>
                </div>

                {project && (
                  <div className="orl-fact-grid is-three">
                    <div className="orl-fact-card is-compact">
                      <span>Objetos na cena ({engineMode.toUpperCase()})</span>
                      <b className="mono">{modeObjectsCount}</b>
                    </div>
                    <div className="orl-fact-card is-compact">
                      <span>Materiais</span>
                      <b className="mono">{project.materials.length}</b>
                    </div>
                    <div className="orl-fact-card is-compact">
                      <span>Animações</span>
                      <b className="mono">{project.actions.length}</b>
                    </div>
                  </div>
                )}

                <section className="orl-section-card">
                  <h3>Sobre a {active.identity.appName}</h3>
                  {editing && draft ? (
                    <textarea
                      className="orl-textarea"
                      rows={4}
                      value={active.about.description}
                      onChange={(e) =>
                        setDraft({ ...draft, about: { ...draft.about, description: e.target.value } })
                      }
                    />
                  ) : (
                    <p>{active.about.description}</p>
                  )}

                  <ul className="orl-highlights">
                    {active.about.highlights.map((h, i) => (
                      <li key={i}>{h}</li>
                    ))}
                  </ul>
                </section>

                <section className="orl-section-card">
                  <h3>Contato Oficial &amp; Identificação</h3>
                  {editing && draft ? (
                    <div className="orl-form-grid">
                      <label className="orl-field">
                        <span>Desenvolvedora</span>
                        <input
                          className="orl-input"
                          value={draft.identity.developer}
                          onChange={(e) =>
                            setDraft({ ...draft, identity: { ...draft.identity, developer: e.target.value } })
                          }
                        />
                      </label>
                      <label className="orl-field">
                        <span>Proprietário</span>
                        <input
                          className="orl-input"
                          value={draft.identity.owner}
                          onChange={(e) =>
                            setDraft({ ...draft, identity: { ...draft.identity, owner: e.target.value } })
                          }
                        />
                      </label>
                      <label className="orl-field">
                        <span>Nome de apoio</span>
                        <input
                          className="orl-input"
                          value={draft.identity.supportName}
                          onChange={(e) =>
                            setDraft({ ...draft, identity: { ...draft.identity, supportName: e.target.value } })
                          }
                        />
                      </label>
                      <label className="orl-field">
                        <span>Ano de copyright</span>
                        <input
                          className="orl-input"
                          value={draft.identity.copyrightYear}
                          onChange={(e) =>
                            setDraft({ ...draft, identity: { ...draft.identity, copyrightYear: e.target.value } })
                          }
                        />
                      </label>
                      <label className="orl-field">
                        <span>E-mail oficial</span>
                        <input
                          className="orl-input"
                          placeholder="ex.: contato@..."
                          value={draft.identity.contactEmail}
                          onChange={(e) =>
                            setDraft({ ...draft, identity: { ...draft.identity, contactEmail: e.target.value } })
                          }
                        />
                      </label>
                      <label className="orl-field">
                        <span>E-mail de privacidade (DPO)</span>
                        <input
                          className="orl-input"
                          placeholder="ex.: privacidade@..."
                          value={draft.identity.privacyEmail}
                          onChange={(e) =>
                            setDraft({ ...draft, identity: { ...draft.identity, privacyEmail: e.target.value } })
                          }
                        />
                      </label>
                      <label className="orl-field">
                        <span>Website oficial</span>
                        <input
                          className="orl-input"
                          placeholder="https://..."
                          value={draft.identity.website}
                          onChange={(e) =>
                            setDraft({ ...draft, identity: { ...draft.identity, website: e.target.value } })
                          }
                        />
                      </label>
                      <label className="orl-field">
                        <span>Sede / Localização</span>
                        <input
                          className="orl-input"
                          placeholder="Cidade / País"
                          value={draft.identity.headquarters}
                          onChange={(e) =>
                            setDraft({ ...draft, identity: { ...draft.identity, headquarters: e.target.value } })
                          }
                        />
                      </label>
                    </div>
                  ) : (
                    <div className="orl-contact-grid">
                      <div>
                        <span>E-mail oficial</span>
                        <strong>{active.identity.contactEmail || 'Não informado'}</strong>
                      </div>
                      <div>
                        <span>Canal de privacidade</span>
                        <strong>{active.identity.privacyEmail || 'Não informado'}</strong>
                      </div>
                      <div>
                        <span>Website</span>
                        <strong>{active.identity.website || 'Não informado'}</strong>
                      </div>
                      <div>
                        <span>Sede</span>
                        <strong>{active.identity.headquarters || 'Não informado'}</strong>
                      </div>
                    </div>
                  )}
                </section>

                <section className="orl-section-card">
                  <h3>Direitos Autorais</h3>
                  {editing && draft ? (
                    <textarea
                      className="orl-textarea"
                      rows={3}
                      value={active.about.copyrightNotice}
                      onChange={(e) =>
                        setDraft({ ...draft, about: { ...draft.about, copyrightNotice: e.target.value } })
                      }
                    />
                  ) : (
                    <p>{active.about.copyrightNotice}</p>
                  )}
                </section>
              </div>
            )}

            {/* ── CRÉDITOS & LICENÇAS ── */}
            {tab === 'credits' && (
              <div className="orl-doc">
                <div className="orl-doc-head">
                  <h2>Créditos Oficiais</h2>
                  <span className="orl-doc-date mono">{active.identity.appName}</span>
                </div>

                {editing && draft ? (
                  <textarea
                    className="orl-textarea"
                    rows={2}
                    value={active.credits.intro}
                    onChange={(e) =>
                      setDraft({ ...draft, credits: { ...draft.credits, intro: e.target.value } })
                    }
                  />
                ) : (
                  <p className="orl-lead">{active.credits.intro}</p>
                )}

                <div className="orl-team-grid">
                  {active.credits.team.map((member) => (
                    <article key={member.id} className="orl-team-card">
                      {editing && draft ? (
                        <div className="orl-team-edit">
                          <input
                            className="orl-input"
                            value={member.role}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                credits: {
                                  ...draft.credits,
                                  team: draft.credits.team.map((t) =>
                                    t.id === member.id ? { ...t, role: e.target.value } : t,
                                  ),
                                },
                              })
                            }
                          />
                          <input
                            className="orl-input"
                            value={member.name}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                credits: {
                                  ...draft.credits,
                                  team: draft.credits.team.map((t) =>
                                    t.id === member.id ? { ...t, name: e.target.value } : t,
                                  ),
                                },
                              })
                            }
                          />
                          <textarea
                            className="orl-textarea orl-textarea-sm"
                            value={member.detail}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                credits: {
                                  ...draft.credits,
                                  team: draft.credits.team.map((t) =>
                                    t.id === member.id ? { ...t, detail: e.target.value } : t,
                                  ),
                                },
                              })
                            }
                          />
                          <button
                            type="button"
                            className="btn tiny danger"
                            onClick={() =>
                              setDraft({
                                ...draft,
                                credits: {
                                  ...draft.credits,
                                  team: draft.credits.team.filter((t) => t.id !== member.id),
                                },
                              })
                            }
                          >
                            <PrismIcons.Trash size={11} /> Remover
                          </button>
                        </div>
                      ) : (
                        <>
                          <span className="orl-role-label">{member.role}</span>
                          <b className="orl-team-name">{member.name}</b>
                          <p>{member.detail}</p>
                        </>
                      )}
                    </article>
                  ))}
                </div>

                {editing && draft && (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        credits: {
                          ...draft.credits,
                          team: [
                            ...draft.credits.team,
                            { id: `tm_${Date.now()}`, role: 'Colaboração', name: '', detail: '' },
                          ],
                        },
                      })
                    }
                  >
                    <PrismIcons.Plus size={13} /> Adicionar crédito
                  </button>
                )}

                <section className="orl-licenses-wrap">
                  <div className="orl-licenses-head">
                    <div>
                      <h3>Licenças de Código Aberto &amp; Terceiros</h3>
                      <p>{active.credits.thirdPartyIntro}</p>
                    </div>
                    <div className="orl-search">
                      <PrismIcons.Search size={12} />
                      <input
                        value={licQuery}
                        onChange={(e) => setLicQuery(e.target.value)}
                        placeholder="Filtrar biblioteca..."
                        aria-label="Filtrar bibliotecas de terceiros"
                      />
                      {licQuery && (
                        <button type="button" onClick={() => setLicQuery('')} aria-label="Limpar busca">
                          <PrismIcons.Xmark size={11} />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="orl-lic-list">
                    {filteredLicenses.map((lib) => {
                      const isExpanded = expandedLicId === lib.id;
                      return (
                        <div key={lib.id} className={`orl-lic-row${isExpanded ? ' is-open' : ''}`}>
                          <button
                            type="button"
                            className="orl-lic-head"
                            onClick={() => setExpandedLicId(isExpanded ? null : lib.id)}
                          >
                            {isExpanded ? <PrismIcons.ChevronDown size={13} /> : <PrismIcons.ChevronRight size={13} />}
                            <span className="orl-lic-name">
                              <strong>{lib.name}</strong>
                              <span className="mono orl-lic-ver">{lib.version}</span>
                            </span>
                            <span className="orl-lic-role">{lib.role}</span>
                            <span className="orl-lic-badge mono">{lib.license}</span>
                          </button>

                          {isExpanded && (
                            <div className="orl-lic-detail">
                              <div className="orl-lic-copy">{lib.copyright}</div>
                              <p>{lib.notice}</p>
                              <a href={lib.url} target="_blank" rel="noreferrer" className="orl-lic-link">
                                <span>Referência oficial da licença</span>
                                <PrismIcons.ExternalLink size={11} />
                              </a>
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {filteredLicenses.length === 0 && (
                      <div className="orl-empty-lic">Nenhuma tecnologia encontrada para “{licQuery}”.</div>
                    )}
                  </div>
                </section>
              </div>
            )}

            {/* ── TERMOS DE USO ── */}
            {tab === 'terms' && renderLegalView('terms')}

            {/* ── POLÍTICA DE PRIVACIDADE ── */}
            {tab === 'privacy' && renderLegalView('privacy')}
          </main>
        </div>

        <input
          ref={importRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => void handleImportJson(e.target.files?.[0] ?? null)}
        />
      </div>
    </div>
  );
}
