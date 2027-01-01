import { useMemo, useState } from 'react';
import { Brand } from '../ui/Brand';
import { PrismIcons } from '../ui/PrismIcons';
import { OFFICIAL_CREDITS } from '../../data/officialCredits';

function CreditEntryIcon({ id }: { id: string }) {
  switch (id) {
    case 'studio':
      return <PrismIcons.Cubes3 size={17} />;
    case 'director':
      return <PrismIcons.Medal size={15} />;
    case 'support':
      return <PrismIcons.Heart size={15} />;
    case 'region':
      return <PrismIcons.Globe size={15} />;
    case 'technology':
      return <PrismIcons.Layers size={15} />;
    case 'collaboration':
      return <PrismIcons.CodeFork size={15} />;
    default:
      return <PrismIcons.Info size={15} />;
  }
}

/**
 * Página oficial permanente e somente leitura de Créditos da PRISM ENGINE.
 * Não possui qualquer controle de edição, exclusão, importação ou override local.
 */
export function OfficialCreditsView() {
  const [licQuery, setLicQuery] = useState('');
  const [expandedLicId, setExpandedLicId] = useState<string | null>(null);

  const filteredLicenses = useMemo(() => {
    const q = licQuery.trim().toLowerCase();
    if (!q) return OFFICIAL_CREDITS.thirdPartyLicenses;
    return OFFICIAL_CREDITS.thirdPartyLicenses.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        l.license.toLowerCase().includes(q) ||
        l.role.toLowerCase().includes(q),
    );
  }, [licQuery]);

  const studioEntry = OFFICIAL_CREDITS.entries[0];
  const secondaryEntries = OFFICIAL_CREDITS.entries.slice(1);

  return (
    <div className="orl-doc oc-credits-root">
      {/* Cabeçalho Hero Institucional */}
      <section className="oc-hero">
        <div className="oc-hero-top">
          <div className="oc-hero-brand">
            <Brand />
            <div className="oc-hero-meta">
              <span className="orl-chip is-accent">Créditos Oficiais</span>
              <span className="orl-chip oc-readonly-chip" title="Registro permanente protegido contra edição na interface">
                <PrismIcons.Lock size={11} />
                <span>Somente leitura</span>
              </span>
            </div>
          </div>
        </div>

        <p className="oc-hero-lead">{OFFICIAL_CREDITS.intro}</p>

        {/* Destaque principal: Estúdio */}
        {studioEntry && (
          <div className="oc-studio-banner">
            <div className="oc-studio-icon" aria-hidden="true">
              <CreditEntryIcon id={studioEntry.id} />
            </div>
            <div className="oc-studio-copy">
              <span className="orl-role-label">{studioEntry.role}</span>
              <strong className="oc-studio-name">{studioEntry.value}</strong>
              <p>{studioEntry.detail}</p>
            </div>
            {studioEntry.badge && (
              <span className="oc-entry-badge mono">{studioEntry.badge}</span>
            )}
          </div>
        )}
      </section>

      {/* Grade Oficial de Créditos (Permanente) */}
      <section className="oc-grid-wrap" aria-label="Créditos oficiais da PRISM ENGINE">
        <div className="oc-grid">
          {secondaryEntries.map((entry) => (
            <article key={entry.id} className="oc-card">
              <div className="oc-card-head">
                <span className="oc-card-icon" aria-hidden="true">
                  <CreditEntryIcon id={entry.id} />
                </span>
                <span className="orl-role-label">{entry.role}</span>
                {entry.badge && (
                  <span className="oc-entry-badge mono">{entry.badge}</span>
                )}
              </div>
              <div className="oc-card-value">{entry.value}</div>
              <p className="oc-card-detail">{entry.detail}</p>
            </article>
          ))}
        </div>
      </section>

      {/* Aviso de integridade permanente */}
      <div className="oc-immutable-note" role="note">
        <PrismIcons.Shield size={13} />
        <span>
          Estes créditos são permanentes e somente leitura. Modificações podem ser feitas
          exclusivamente diretamente no código-fonte.
        </span>
      </div>

      {/* Licenças de Código Aberto & Terceiros */}
      <section className="orl-licenses-wrap">
        <div className="orl-licenses-head">
          <div>
            <h3>Licenças de Código Aberto &amp; Terceiros</h3>
            <p>{OFFICIAL_CREDITS.thirdPartyIntro}</p>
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
                  {isExpanded ? (
                    <PrismIcons.ChevronDown size={13} />
                  ) : (
                    <PrismIcons.ChevronRight size={13} />
                  )}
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
                    <a
                      href={lib.url}
                      target="_blank"
                      rel="noreferrer"
                      className="orl-lic-link"
                    >
                      <span>Referência oficial da licença</span>
                      <PrismIcons.ExternalLink size={11} />
                    </a>
                  </div>
                )}
              </div>
            );
          })}
          {filteredLicenses.length === 0 && (
            <div className="orl-empty-lic">
              Nenhuma tecnologia encontrada para “{licQuery}”.
            </div>
          )}
        </div>
      </section>

      <footer className="oc-footer">{OFFICIAL_CREDITS.footerNote}</footer>
    </div>
  );
}
