import { PrismIcons } from './ui/PrismIcons';
import { useT } from '../i18n/useT';

export const DOATIVA_CAMPAIGN_URL =
  'https://www.doativa.com/apoie-a-manutencao-e-melhorias-do-orvia';

interface SupportOrviaPageProps {
  onBack: () => void;
}

export function SupportOrviaPage({ onBack }: SupportOrviaPageProps) {
  const t = useT();

  const pillars = [
    {
      icon: PrismIcons.Wrench,
      title: t('supportPillar1Title'),
      description: t('supportPillar1Desc'),
    },
    {
      icon: PrismIcons.Compass,
      title: t('supportPillar2Title'),
      description: t('supportPillar2Desc'),
    },
    {
      icon: PrismIcons.Layers,
      title: t('supportPillar3Title'),
      description: t('supportPillar3Desc'),
    },
  ];

  return (
    <div className="support-page">
      <div className="support-page-inner">
        <button type="button" className="support-back" onClick={onBack}>
          <PrismIcons.ArrowLeft size={14} />
          <span>{t('supportBack')}</span>
        </button>

        <header className="support-hero">
          <div className="support-brand-mark" aria-hidden="true">
            <img src="/assets/aistudio/download_e48a30da.webp" alt="" draggable={false} />
          </div>
          <div className="support-eyebrow">{t('supportEyebrow')}</div>
          <h1>{t('supportOrvia')}</h1>
          <p className="support-lead">{t('supportLead')}</p>
        </header>

        <section className="support-pillars" aria-label={t('supportOrvia')}>
          {pillars.map((item) => {
            const Icon = item.icon;
            return (
              <article className="support-pillar" key={item.title}>
                <div className="support-pillar-icon" aria-hidden="true">
                  <Icon size={16} />
                </div>
                <h2>{item.title}</h2>
                <p>{item.description}</p>
              </article>
            );
          })}
        </section>

        <section className="support-cta-card">
          <div className="support-cta-copy">
            <h2>{t('supportCtaTitle')}</h2>
            <p>{t('supportCtaDesc')}</p>
            <div className="support-trust">
              <PrismIcons.ShieldCheck size={14} aria-hidden="true" />
              <span>{t('supportTrust')}</span>
            </div>
          </div>

          <div className="support-cta-actions">
            <a
              href={DOATIVA_CAMPAIGN_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="support-cta-btn"
            >
              <PrismIcons.Heart size={15} aria-hidden="true" />
              <span>{t('supportCtaButton')}</span>
              <PrismIcons.ExternalLink size={13} aria-hidden="true" />
            </a>
            <button type="button" className="btn ghost" onClick={onBack}>
              {t('supportContinue')}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
