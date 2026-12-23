import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronRight } from 'lucide-react';
import { SoundToggle } from './SoundToggle';
import { cinematicAudio } from '../../audio/cinematicAudio';
import { useT } from '../../i18n/useT';

interface Props {
  mode: 'boot' | 'reveal';
  onComplete: () => void;
}

const STAR_COUNT = 34;
const INTRO_MS = 10_000;
const EXIT_MS = 600;

function CinematicMark() {
  return (
    <svg className="ci-mark-svg" viewBox="0 0 220 220" role="img" aria-label="Over Studio Animation">
      <defs>
        <linearGradient id="ciGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.52" stopColor="#b9b1ff" />
          <stop offset="1" stopColor="#35d6c8" />
        </linearGradient>
        <radialGradient id="ciGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#8b7cff" stopOpacity="0.55" />
          <stop offset="0.55" stopColor="#8b7cff" stopOpacity="0.12" />
          <stop offset="1" stopColor="#8b7cff" stopOpacity="0" />
        </radialGradient>
        <filter id="ciBlur">
          <feGaussianBlur stdDeviation="7" />
        </filter>
      </defs>
      <circle cx="110" cy="110" r="98" fill="url(#ciGlow)" filter="url(#ciBlur)" />
      <circle className="ci-halo" cx="110" cy="110" r="76" fill="none" stroke="url(#ciGrad)" strokeWidth="1.2" opacity="0.3" />
      <circle className="ci-halo ci-halo-2" cx="110" cy="110" r="88" fill="none" stroke="#8b7cff" strokeWidth="0.8" strokeDasharray="2 8" opacity="0.45" />
      <g className="ci-tick">
        <path d="M110 14v9M110 197v9M14 110h9M197 110h9" stroke="#8b95a9" strokeWidth="1.4" />
        <path d="M110 4v4M110 212v4M4 110h4M212 110h4" stroke="#35d6c8" strokeWidth="0.8" opacity="0.7" />
      </g>
      <circle className="ci-orbit" cx="110" cy="110" r="64" fill="none" stroke="#8b7cff" strokeWidth="1.4" strokeDasharray="120 282" />
      <path className="ci-o" d="M110 56a54 54 0 1 1-0.1 0" fill="none" stroke="url(#ciGrad)" strokeWidth="6.5" strokeLinecap="round" />
      <path className="ci-o-shine" d="M66 110a44 44 0 0 1 44-44" fill="none" stroke="#fff" strokeWidth="1" opacity="0.65" strokeLinecap="round" />
      <circle className="ci-core" cx="110" cy="110" r="12" fill="#0b0e14" stroke="#35d6c8" strokeWidth="1.6" />
      <circle className="ci-core-dot" cx="110" cy="110" r="3.4" fill="#35d6c8" />
      <path className="ci-cross" d="M110 96v28M96 110h28" stroke="#8b7cff" strokeWidth="0.8" opacity="0.45" />
    </svg>
  );
}

export function CinematicIntro({ mode, onComplete }: Props) {
  const t = useT();
  const [stage, setStage] = useState(0);
  const [exiting, setExiting] = useState(false);
  const doneRef = useRef(false);
  const timers = useRef<number[]>([]);
  const completeRef = useRef(onComplete);
  completeRef.current = onComplete;

  useEffect(() => {
    const at = (ms: number, fn: () => void) => {
      timers.current.push(window.setTimeout(fn, ms));
    };
    const finish = () => {
      if (doneRef.current) return;
      doneRef.current = true;
      completeRef.current();
    };

    cinematicAudio.prime();
    if (mode === 'boot') {
      cinematicAudio.play('riser');
      setStage(1);
      at(650, () => setStage(2));
      at(1320, () => { setStage(3); cinematicAudio.play('impact'); });
      at(2700, () => cinematicAudio.play('shimmer'));
      at(INTRO_MS - EXIT_MS, () => setExiting(true));
      at(INTRO_MS, finish);
    } else {
      cinematicAudio.play('success');
      setStage(1);
      at(700, () => setStage(2));
      at(INTRO_MS - EXIT_MS, () => { setExiting(true); cinematicAudio.play('whoosh'); });
      at(INTRO_MS, finish);
    }
    return () => {
      timers.current.forEach((id) => window.clearTimeout(id));
      timers.current = [];
    };
  }, [mode]);

  const skip = () => {
    if (doneRef.current) return;
    setExiting(true);
    window.setTimeout(() => {
      if (doneRef.current) return;
      doneRef.current = true;
      completeRef.current();
    }, 280);
  };

  return (
    <div className={`cine-intro ${mode} stage-${stage}${exiting ? ' is-exiting' : ''}`}>
      {mode === 'boot' ? (
        <>
          <div className="ci-space" aria-hidden="true" />
          <div className="ci-stars" aria-hidden="true">
            {Array.from({ length: STAR_COUNT }).map((_, i) => (
              <i
                key={i}
                style={{
                  '--x': `${(i * 37 + 11) % 100}%`,
                  '--y': `${(i * 61 + 7) % 100}%`,
                  '--d': `${3 + (i % 7) * 0.45}s`,
                  '--delay': `${(i % 9) * 0.22}s`,
                  '--s': `${1 + (i % 3) * 0.7}px`,
                } as React.CSSProperties}
              />
            ))}
          </div>
          <div className="ci-beam beam-a" aria-hidden="true" />
          <div className="ci-beam beam-b" aria-hidden="true" />
          <div className="ci-frame" aria-hidden="true">
            <span className="tl" /><span className="tr" /><span className="bl" /><span className="br" />
          </div>

          <div className="ci-center">
            <div className="ci-mark-wrap">
              <div className="ci-mark-glow" aria-hidden="true" />
              <CinematicMark />
            </div>
            <div className="ci-wordmark">
              <div className="ci-word">
                {'OVER'.split('').map((letter, i) => (
                  <span key={i} style={{ '--i': i } as React.CSSProperties}>{letter}</span>
                ))}
              </div>
              <div className="ci-subword">
                {'STUDIO ANIMATION'.split('').map((letter, i) => (
                  <span key={i} style={{ '--i': i } as React.CSSProperties}>{letter === ' ' ? '\u00a0' : letter}</span>
                ))}
              </div>
            </div>
            <div className="ci-tagline">
              <span className="ci-rule" /> {t('tagline')} <span className="ci-rule" />
            </div>
          </div>

          <div className="ci-bottom">
            <div className="ci-progress"><span /></div>
            <div className="ci-bottom-row">
              <span className="ci-loading"><i /> {t('initializing')}</span>
              <div className="ci-bottom-actions">
                <SoundToggle />
                <button type="button" className="ci-skip" onClick={skip}>
                  {t('skipIntro')} <ArrowRight size={13} />
                </button>
              </div>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="ci-reveal-bg" aria-hidden="true" />
          <div className="ci-curtain left" aria-hidden="true" />
          <div className="ci-curtain right" aria-hidden="true" />
          <div className="ci-reveal-content">
            <div className="ci-reveal-mark"><CinematicMark /></div>
            <div className="ci-reveal-eyebrow">{t('sessionAuthenticated')}</div>
            <h2>{t('welcomeStudio')}</h2>
            <p>{t('studioReady')}</p>
            <div className="ci-reveal-progress"><span /></div>
            <div className="ci-reveal-hint"><ChevronRight size={13} /> {t('openingProjectManager')}</div>
            <button type="button" className="ci-skip ci-reveal-skip" onClick={skip}>
              {t('enterNow')} <ArrowRight size={13} />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
