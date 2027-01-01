import { useEffect, useMemo, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { Brand } from '../ui/Brand';
import { useStudio } from '../../store/studioStore';
import { filterObjectsForMode } from '../../engine/scene/modeIsolation';
import {
  OFFICIAL_INSTITUTIONAL_DOCS,
  type AboutLegalTab,
} from '../../data/aboutLegalDocs';
import { OfficialCreditsView } from './OfficialCreditsView';

/**
 * Painel oficial permanente e somente leitura:
 * Sobre, Créditos & Licenças, Termos de Uso e Política de Privacidade.
 * Nenhuma opção de edição, importação ou override local está disponível na interface.
 */
export function AboutLegalModal() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<AboutLegalTab>('about');

  const docs = OFFICIAL_INSTITUTIONAL_DOCS;
  const project = useStudio((s) => s.project);
  const engineMode = project?.engineMode === '2d' ? '2d' : '3d';
  const modeObjectsCount = useMemo(
    () => (project ? filterObjectsForMode(project.objects, engineMode).length : 0),
    [project, engineMode],
  );

  // Listen to global event so menus, Settings, and ProjectManager can open directly on any tab
  useEffect(() => {
    const onOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tab?: AboutLegalTab }>).detail;
      setTab(detail?.tab ?? 'about');
      setOpen(true);
    };
    window.addEventListener('prism:open-about', onOpen);
    return () => window.removeEventListener('prism:open-about', onOpen);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  const navItems: Array<{ id: AboutLegalTab; label: string; Icon: typeof PrismIcons.Info }> = [
    { id: 'about', label: 'Sobre', Icon: PrismIcons.Info },
    { id: 'credits', label: 'Créditos & Licenças', Icon: PrismIcons.Medal },
    { id: 'terms', label: 'Termos de Uso', Icon: PrismIcons.FileText },
    { id: 'privacy', label: 'Privacidade', Icon: PrismIcons.Shield },
  ];

  const renderLegalView = (docKey: 'terms' | 'privacy') => {
    const legal = docs[docKey];
    return (
      <div className="orl-doc">
        <div className="orl-doc-head">
          <h2>{legal.title}</h2>
          <span className="orl-doc-date mono">
            Registro oficial · {legal.lastUpdated}
          </span>
        </div>

        <div className="oc-immutable-note" role="note">
          <PrismIcons.Lock size={13} />
          <span>{legal.statusNote}</span>
        </div>

        <div className="orl-sections">
          {legal.sections.map((sec) => (
            <article key={sec.id} className="orl-section-card">
              <h3>{sec.title}</h3>
              <p>{sec.body}</p>
            </article>
          ))}
        </div>

        <div className="orl-contact-strip">
          <PrismIcons.Shield size={13} />
          <span>
            Responsável oficial: <strong>{docs.identity.developer}</strong> · Direção:{' '}
            <strong>{docs.identity.director}</strong> · Apoio:{' '}
            <strong>{docs.identity.supportName}</strong> · Região:{' '}
            <strong>{docs.identity.region}</strong>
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
      onClick={() => setOpen(false)}
    >
      <div className="orl-shell" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <header className="orl-header">
          <div className="orl-header-title">
            <span>{docs.identity.appName}</span>
            <span className="orl-header-sep">/</span>
            <span className="orl-header-sub">Registro Oficial &amp; Legal</span>
          </div>

          <div className="orl-header-actions">
            <span
              className="orl-chip oc-readonly-chip"
              title="Documentos oficiais permanentes protegidos contra edição na interface"
            >
              <PrismIcons.Lock size={11} />
              <span>Somente leitura</span>
            </span>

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
                <span>Estúdio</span>
                <b>{docs.identity.developer}</b>
              </div>
              <div className="orl-meta-line">
                <span>Versão</span>
                <b className="mono">{docs.identity.engineVersion}</b>
              </div>
              <div className="orl-meta-line">
                <span>Build</span>
                <b className="mono">v{docs.identity.packageVersion}</b>
              </div>
              <div className="orl-meta-line">
                <span>Base</span>
                <b>{docs.identity.technologyLicense}</b>
              </div>
            </div>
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
                      <span className="orl-chip mono">{docs.identity.engineVersion}</span>
                      <span className="orl-chip mono">Build v{docs.identity.packageVersion}</span>
                      <span className="orl-chip is-accent">{docs.identity.technologyLicense}</span>
                    </div>
                  </div>
                  <p className="orl-hero-tagline">{docs.about.tagline}</p>
                </section>

                <div className="orl-fact-grid">
                  <div className="orl-fact-card">
                    <span>Estúdio</span>
                    <b>{docs.identity.developer}</b>
                  </div>
                  <div className="orl-fact-card">
                    <span>Diretor</span>
                    <b>{docs.identity.director}</b>
                  </div>
                  <div className="orl-fact-card">
                    <span>Apoio</span>
                    <b>{docs.identity.supportName}</b>
                  </div>
                  <div className="orl-fact-card">
                    <span>Região</span>
                    <b>{docs.identity.region}</b>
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
                  <h3>Sobre a {docs.identity.appName}</h3>
                  <p>{docs.about.description}</p>
                  <ul className="orl-highlights">
                    {docs.about.highlights.map((h, i) => (
                      <li key={i}>{h}</li>
                    ))}
                  </ul>
                </section>

                <section className="orl-section-card">
                  <h3>Registro Oficial</h3>
                  <div className="orl-contact-grid">
                    <div>
                      <span>Estúdio</span>
                      <strong>{docs.identity.developer}</strong>
                    </div>
                    <div>
                      <span>Tecnologia</span>
                      <strong>{docs.identity.technologyLicense}</strong>
                    </div>
                    <div>
                      <span>Colaboração</span>
                      <strong>{docs.identity.collaboration}</strong>
                    </div>
                    <div>
                      <span>Região</span>
                      <strong>{docs.identity.region}</strong>
                    </div>
                  </div>
                </section>

                <div className="oc-immutable-note" role="note">
                  <PrismIcons.Lock size={13} />
                  <span>
                    Registro institucional permanente e somente leitura. Alterações podem ser feitas
                    exclusivamente diretamente no código-fonte.
                  </span>
                </div>

                <section className="orl-section-card">
                  <h3>Direitos Autorais</h3>
                  <p>{docs.about.copyrightNotice}</p>
                </section>
              </div>
            )}

            {/* ── CRÉDITOS OFICIAIS (SOMENTE LEITURA) ── */}
            {tab === 'credits' && <OfficialCreditsView />}

            {/* ── TERMOS DE USO (SOMENTE LEITURA) ── */}
            {tab === 'terms' && renderLegalView('terms')}

            {/* ── POLÍTICA DE PRIVACIDADE (SOMENTE LEITURA) ── */}
            {tab === 'privacy' && renderLegalView('privacy')}
          </main>
        </div>
      </div>
    </div>
  );
}
