import { useEffect, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { SoundToggle } from './SoundToggle';
import { JapaneseCinemaCanvas } from './JapaneseCinemaCanvas';
import { runBootTasks, runRevealTasks } from './bootTasks';
import { cinematicAudio } from '../../audio/cinematicAudio';
import { useT } from '../../i18n/useT';
import { useSettings } from '../../settings/settingsStore';

interface Props {
  mode: 'boot' | 'reveal';
  onComplete: () => void;
}

const BOOT_MIN_MS = 6200;
const REVEAL_MIN_MS = 1650;
const REDUCED_MS = 950;
const EXIT_MS = 760;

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
      at(prefersReduced ? 220 : EXIT_MS, () => {
        if (!controller.signal.aborted) completeRef.current();
      });
    };

    // Real background initialization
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
      at(70, () => setStage(1));
      at(950, () => {
        setStage(2);
        cinematicAudio.play('impact');
      });
      at(2550, () => {
        setStage(3);
        cinematicAudio.play('shimmer');
      });
      at(minMs, () => {
        animReadyRef.current = true;
        tryExit();
      });
    } else {
      at(40, () => setStage(2));
      at(450, () => setStage(3));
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
    if (doneRef.current || !initReadyRef.current) return;
    doneRef.current = true;
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
    setExiting(true);
    cinematicAudio.play('click');
    window.setTimeout(() => completeRef.current(), 380);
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
      aria-label="Orvia Animation"
    >
      <div className="ci-obsidian" aria-hidden="true" />
      <JapaneseCinemaCanvas mode={mode} />

      <div className="ci-horizon" aria-hidden="true" />

      <div className="ci-shoji left" aria-hidden="true" />
      <div className="ci-shoji right" aria-hidden="true" />

      <div className="ci-kagikakko" aria-hidden="true">
        <span className="tl" />
        <span className="tr" />
        <span className="bl" />
        <span className="br" />
      </div>

      <div className="ci-center">
        <div className="ci-logo-stage">
          <div className="ci-logo-halo" aria-hidden="true" />
          <div className="ci-logo-shell">
            {!logoError ? (
              <img
                src="/assets/orvia-logo.png"
                alt="Orvia Animation"
                className="ci-logo-img"
                draggable={false}
                onError={() => setLogoError(true)}
              />
            ) : (
              <span className="ci-logo-fallback">ORVIA ANIMATION</span>
            )}
            <div className="ci-logo-sheen" aria-hidden="true" />
          </div>
        </div>
      </div>

      {mode === 'boot' && (
        <div className="ci-corner-actions">
          <SoundToggle />
          <button type="button" className="ci-skip" onClick={skip}>
            {t('skipIntro')} <ArrowRight size={13} />
          </button>
        </div>
      )}
    </div>
  );
}
