import { useEffect, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { cinematicAudio } from '../../audio/cinematicAudio';
import { useT } from '../../i18n/useT';

export function SoundToggle({ className = '' }: { className?: string }) {
  const t = useT();
  const [muted, setMuted] = useState(() => cinematicAudio.isMuted);

  useEffect(() => {
    const unsubscribe = cinematicAudio.subscribe(setMuted);
    cinematicAudio.prime();
    return unsubscribe;
  }, []);

  const toggle = () => {
    if (muted) {
      cinematicAudio.setMuted(false);
      cinematicAudio.prime();
      cinematicAudio.play('click');
    } else {
      cinematicAudio.setMuted(true);
    }
  };

  return (
    <button
      type="button"
      className={`sound-toggle ${className}`.trim()}
      onClick={toggle}
      title={muted ? t('enableSound') : t('muteSound')}
      aria-pressed={!muted}
      aria-label={muted ? t('enableSound') : t('muteSound')}
    >
      {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
      <span>{muted ? t('soundOff') : t('soundOn')}</span>
    </button>
  );
}
