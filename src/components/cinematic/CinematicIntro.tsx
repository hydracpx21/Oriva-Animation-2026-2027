import { useEffect, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { SoundToggle } from './SoundToggle';
import { runBootTasks, runRevealTasks } from './bootTasks';
import { cinematicAudio } from '../../audio/cinematicAudio';
import { useT } from '../../i18n/useT';
import { useSettings } from '../../settings/settingsStore';

interface Props {
  mode: 'boot' | 'reveal';
  onComplete: () => void;
}

const BOOT_MIN_MS = 9000;
const REVEAL_MIN_MS = 9000;
const REDUCED_MS = 9000;
const EXIT_MS = 520;

export function CinematicIntro({ mode, onComplete }: Props) {
  const t = useT();
  const reduceMotion = useSettings((s) => s.reduceMotion);
  const [stage, setStage] = useState(0);
  const [exiting, setExiting] = useState(false);
  const [logoError, setLogoError] = useState(false);

  const doneRef = useRef(false);
  const initReadyRef = useRef(false);
  const animReadyRef = useRef(false);
  const timers = useRef<number[]>([]);
  const completeRef = useRef(onComplete);
  completeRef.current = onComplete;

  useEffect(() => {
    const controller = new AbortController();
    const prefersReduced =
      reduceMotion ||
      (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    const minMs = prefersReduced
      ? REDUCED_MS
      : mode === 'boot'
        ? BOOT_MIN_MS
        : REVEAL_MIN_MS;

    const at = (ms: number, fn: () => void) => {
      timers.current.push(window.setTimeout(fn, ms));
    };

    const tryExit = () => {
      if (doneRef.current || !initReadyRef.current || !animReadyRef.current) return;
      doneRef.current = true;
      setExiting(true);
      cinematicAudio.play('whoosh');
      at(prefersReduced ? 200 : EXIT_MS, () => {
        if (!controller.signal.aborted) completeRef.current();
      });
    };

    const initRunner = mode === 'boot' ? runBootTasks : runRevealTasks;
    void initRunner(controller.signal).then(() => {
      if (controller.signal.aborted) return;
      initReadyRef.current = true;
      tryExit();
    });

    cinematicAudio.prime();
    if (mode === 'boot') {
      cinematicAudio.play('riser');
    } else {
      cinematicAudio.play('success');
    }

    if (prefersReduced) {
      setStage(3);
      at(minMs, () => {
        animReadyRef.current = true;
        tryExit();
      });
    } else if (mode === 'boot') {
      at(120, () => setStage(1));
      at(1800, () => {
        setStage(2);
        cinematicAudio.play('impact');
      });
      at(5400, () => {
        setStage(3);
        cinematicAudio.play('shimmer');
      });
      at(minMs, () => {
        animReadyRef.current = true;
        tryExit();
      });
    } else {
      at(100, () => setStage(1));
      at(1600, () => setStage(2));
      at(5200, () => setStage(3));
      at(minMs, () => {
        animReadyRef.current = true;
        tryExit();
      });
    }

    return () => {
      controller.abort();
      timers.current.forEach((id) => window.clearTimeout(id));
      timers.current = [];
    };
  }, [mode, reduceMotion]);

  const skip = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
    setExiting(true);
    cinematicAudio.play('click');
    window.setTimeout(() => completeRef.current(), 220);
  };

  const skipRef = useRef<() => void>(() => undefined);
  skipRef.current = skip;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        skipRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div
      className={`cine-intro mode-${mode} stage-${stage}${exiting ? ' is-exiting' : ''}`}
      role="region"
      aria-label="PRISM ENGINE"
    >
      <div className="ci-backdrop" aria-hidden="true" />
      <div className="ci-grid-floor" aria-hidden="true" />
      <div className="ci-beam" aria-hidden="true" />
      <div className="ci-horizon" aria-hidden="true" />

      <div className="ci-stage">
        <div className="ci-brand-lockup">
          <div className="ci-brand-glow" aria-hidden="true" />
          <div className="ci-brand-frame">
            {!logoError ? (
              <img
                src="/assets/aistudio/download_e48a30da.webp"
                alt="PRISM ENGINE"
                className="ci-logo"
                draggable={false}
                onError={() => setLogoError(true)}
              />
            ) : (
              <span className="ci-logo-text">PRISM ENGINE</span>
            )}
            <div className="ci-sheen" aria-hidden="true" />
          </div>
        </div>
        <div className="ci-rail" aria-hidden="true">
          <span className="ci-rail-fill" />
        </div>
      </div>

      <div className="ci-controls">
        {mode === 'boot' && <SoundToggle />}
        <button type="button" className="ci-skip" onClick={skip}>
          {t('skipIntro')} <PrismIcons.ArrowRight size={13} />
        </button>
      </div>
    </div>
  );
}
