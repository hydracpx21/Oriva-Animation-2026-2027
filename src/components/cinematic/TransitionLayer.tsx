import { PrismIcons } from '../ui/PrismIcons';
import { useT } from '../../i18n/useT';

export type TransitionMode = 'open' | 'close' | 'logout' | 'shutdown';
export type TransitionStage = 'cover' | 'reveal';

interface Props {
  mode: TransitionMode;
  stage: TransitionStage;
  rect?: DOMRect | null;
  label?: string;
  sublabel?: string;
  onSkip?: () => void;
}

/**
 * Full-screen transition layer shown when entering or exiting a project.
 * Displays exclusively the application name, with an optional skip control
 * so users can proceed immediately when desired.
 */
export function TransitionLayer({ mode, stage, onSkip }: Props) {
  const t = useT();
  return (
    <div
      className={`cine-transition mode-${mode} stage-${stage}`}
      role="status"
      aria-live="polite"
      aria-label="PRISM ENGINE"
    >
      <div className="ct-surface" aria-hidden="true" />
      <div className="ct-app-wrap">
        <img
          src="/assets/aistudio/download_e48a30da.webp"
          alt="PRISM ENGINE"
          className="ct-logo"
          draggable={false}
        />
      </div>
      {onSkip && stage === 'cover' && mode !== 'shutdown' && (
        <button type="button" className="ct-skip" onClick={onSkip}>
          {t('skipIntro')} <PrismIcons.ArrowRight size={13} />
        </button>
      )}
    </div>
  );
}
