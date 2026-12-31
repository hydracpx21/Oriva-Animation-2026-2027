import { PrismIcons } from '../ui/PrismIcons';
import { useT } from '../../i18n/useT';

export function ClosedScreen({ onReopen }: { onReopen: () => void }) {
  const t = useT();
  return (
    <div className="app-closed">
      <div className="app-closed-glow" aria-hidden="true" />
      <div className="app-closed-mark" aria-hidden="true">
        <img src="/assets/aistudio/download_e48a30da.webp" alt="" draggable={false} />
      </div>
      <div className="app-closed-kicker">PRISM ENGINE</div>
      <h1>{t('closedTitle')}</h1>
      <p>{t('closedDesc')}</p>
      <button type="button" className="btn primary" onClick={onReopen}>
        <PrismIcons.Refresh size={14} /> {t('closedReopen')}
      </button>
      <div className="app-closed-hint"><PrismIcons.Power size={12} /> {t('closedHint')}</div>
    </div>
  );
}
