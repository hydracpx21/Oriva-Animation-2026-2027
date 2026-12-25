import { Power, RotateCcw } from 'lucide-react';
import { useT } from '../../i18n/useT';

export function ClosedScreen({ onReopen }: { onReopen: () => void }) {
  const t = useT();
  return (
    <div className="app-closed">
      <div className="app-closed-glow" aria-hidden="true" />
      <div className="app-closed-mark" aria-hidden="true">
        <img src="/assets/orvia-crest.png" alt="" draggable={false} />
      </div>
      <div className="app-closed-kicker">ORVIA ANIMATION</div>
      <h1>{t('closedTitle')}</h1>
      <p>{t('closedDesc')}</p>
      <button type="button" className="btn primary" onClick={onReopen}>
        <RotateCcw size={14} /> {t('closedReopen')}
      </button>
      <div className="app-closed-hint"><Power size={12} /> {t('closedHint')}</div>
    </div>
  );
}
