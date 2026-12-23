import { useState } from 'react';
import {
  Check, ChevronRight, Languages, LogOut, MonitorCog, Palette, Power,
  RotateCcw, Settings, SlidersHorizontal, Volume2,
} from 'lucide-react';
import { Modal } from '../ui/controls';
import { SoundToggle } from '../cinematic/SoundToggle';
import { useSettings, ACCENTS, type ThemeId, type Density } from '../../settings/settingsStore';
import { LANGUAGES, languageName } from '../../i18n';
import { useT } from '../../i18n/useT';
import { cinematicAudio } from '../../audio/cinematicAudio';

type SettingsTab = 'appearance' | 'language' | 'audio' | 'system';

const THEMES: ThemeId[] = ['dark', 'midnight', 'graphite', 'light', 'system'];

const THEME_SWATCH: Record<ThemeId, [string, string, string]> = {
  dark: ['#07090d', '#0f131b', '#8b7cff'],
  midnight: ['#040712', '#0a1122', '#5b9dff'],
  graphite: ['#0d0f12', '#1a1d22', '#aab4c4'],
  light: ['#eef2f8', '#ffffff', '#5b6cff'],
  system: ['#07090d', '#eef2f8', '#8b7cff'],
};

export function SettingsMenu({ onLogout, onCloseApp }: { onLogout: () => void; onCloseApp: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<SettingsTab>('appearance');
  const [saved, setSaved] = useState(false);
  const theme = useSettings((state) => state.theme);
  const accent = useSettings((state) => state.accent);
  const density = useSettings((state) => state.density);
  const language = useSettings((state) => state.language);
  const reduceMotion = useSettings((state) => state.reduceMotion);
  const setTheme = useSettings((state) => state.setTheme);
  const setAccent = useSettings((state) => state.setAccent);
  const setDensity = useSettings((state) => state.setDensity);
  const setLanguage = useSettings((state) => state.setLanguage);
  const setReduceMotion = useSettings((state) => state.setReduceMotion);
  const reset = useSettings((state) => state.reset);

  const markSaved = () => {
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1600);
  };

  const choose = (action: () => void) => {
    cinematicAudio.prime();
    cinematicAudio.play('click');
    action();
    markSaved();
  };

  const close = () => setOpen(false);

  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof Palette }> = [
    { id: 'appearance', label: t('appearance'), icon: Palette },
    { id: 'language', label: t('language'), icon: Languages },
    { id: 'audio', label: t('audio'), icon: Volume2 },
    { id: 'system', label: t('session'), icon: MonitorCog },
  ];

  return (
    <>
      <button
        type="button"
        className="settings-trigger"
        title={t('settings')}
        aria-label={t('settings')}
        onClick={() => { cinematicAudio.prime(); cinematicAudio.play('click'); setOpen(true); }}
      >
        <Settings size={17} />
      </button>

      {open && (
        <Modal
          title={t('settings')}
          onClose={close}
          wide
          footer={
            <>
              <button
                type="button"
                className="btn ghost settings-reset"
                onClick={() => { reset(); cinematicAudio.play('click'); markSaved(); }}
              >
                <RotateCcw size={13} /> {t('reset')}
              </button>
              <button type="button" className="btn primary" onClick={close}>{t('close')}</button>
            </>
          }
        >
          <div className="settings-head">
            <div>
              <p>{t('settingsSubtitle')}</p>
              <span className="settings-status"><i /> {saved ? '✓' : '●'} {languageName(language)}</span>
            </div>
            <div className="settings-head-badge"><SlidersHorizontal size={14} /> OVER STUDIO</div>
          </div>

          <div className="settings-shell">
            <nav className="settings-nav" aria-label={t('settings')}>
              {tabs.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={tab === item.id ? 'active' : ''}
                    onClick={() => setTab(item.id)}
                  >
                    <Icon size={14} />
                    <span>{item.label}</span>
                    <ChevronRight size={12} />
                  </button>
                );
              })}
              <div className="settings-nav-foot">
                <span>{t('language')}</span>
                <b>{languageName(language)}</b>
              </div>
            </nav>

            <div className="settings-content">
              {tab === 'appearance' && (
                <>
                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>{t('theme')}</h3>
                      <p>{t('themeDesc')}</p>
                    </div>
                    <div className="theme-grid">
                      {THEMES.map((id) => {
                        const swatch = THEME_SWATCH[id];
                        return (
                          <button
                            key={id}
                            type="button"
                            className={`theme-card${theme === id ? ' active' : ''}`}
                            onClick={() => choose(() => setTheme(id))}
                          >
                            <span className="theme-preview" style={{ background: swatch[0] }}>
                              <i style={{ background: swatch[1] }} />
                              <b style={{ background: swatch[2] }} />
                            </span>
                            <span className="theme-name">{t(`theme${id[0].toUpperCase()}${id.slice(1)}` as 'themeDark')}</span>
                            {theme === id && <Check size={13} className="theme-check" />}
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>{t('accent')}</h3>
                      <p>{t('accentDesc')}</p>
                    </div>
                    <div className="accent-grid">
                      {ACCENTS.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className={`accent-swatch${accent === item.id ? ' active' : ''}`}
                          title={item.name}
                          aria-label={item.name}
                          onClick={() => choose(() => setAccent(item.id))}
                          style={{ '--swatch-a': item.a, '--swatch-b': item.b } as React.CSSProperties}
                        >
                          <span />
                          {accent === item.id && <Check size={12} />}
                        </button>
                      ))}
                    </div>
                  </section>

                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>{t('density')}</h3>
                    </div>
                    <div className="settings-segment">
                      {(['comfortable', 'compact'] as Density[]).map((id) => (
                        <button
                          key={id}
                          type="button"
                          className={density === id ? 'active' : ''}
                          onClick={() => choose(() => setDensity(id))}
                        >
                          {id === 'comfortable' ? t('densityComfortable') : t('densityCompact')}
                        </button>
                      ))}
                    </div>
                  </section>
                </>
              )}

              {tab === 'language' && (
                <section className="settings-section">
                  <div className="settings-section-head">
                    <h3>{t('language')}</h3>
                    <p>{t('languageDesc')}</p>
                  </div>
                  <div className="language-grid">
                    {LANGUAGES.map((item) => (
                      <button
                        key={item.code}
                        type="button"
                        className={`language-card${language === item.code ? ' active' : ''}`}
                        onClick={() => choose(() => setLanguage(item.code))}
                      >
                        <span className="language-native">{item.native}</span>
                        <span className="language-region">{item.region}</span>
                        <span className="language-code">{item.code}</span>
                        {language === item.code && <Check size={13} className="language-check" />}
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {tab === 'audio' && (
                <>
                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>{t('audio')}</h3>
                      <p>{t('audioDesc')}</p>
                    </div>
                    <div className="settings-row">
                      <div>
                        <b>{t('interfaceSound')}</b>
                        <span>{t('interfaceSoundDesc')}</span>
                      </div>
                      <SoundToggle />
                    </div>
                  </section>
                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>{t('motion')}</h3>
                      <p>{t('motionDesc')}</p>
                    </div>
                    <div className="settings-row">
                      <div>
                        <b>{t('reduceMotion')}</b>
                        <span>{t('reduceMotionDesc')}</span>
                      </div>
                      <button
                        type="button"
                        className={`switch${reduceMotion ? ' on' : ''}`}
                        aria-pressed={reduceMotion}
                        aria-label={t('reduceMotion')}
                        onClick={() => choose(() => setReduceMotion(!reduceMotion))}
                      />
                    </div>
                  </section>
                </>
              )}

              {tab === 'system' && (
                <>
                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>{t('session')}</h3>
                      <p>{t('sessionDesc')}</p>
                    </div>
                    <div className="settings-actions">
                      <button
                        type="button"
                        className="btn"
                        onClick={() => { close(); onLogout(); }}
                      >
                        <LogOut size={13} /> {t('logout')}
                      </button>
                      <button
                        type="button"
                        className="btn danger"
                        onClick={() => { close(); onCloseApp(); }}
                      >
                        <Power size={13} /> {t('closeApp')}
                      </button>
                    </div>
                  </section>
                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>{t('reset')}</h3>
                      <p>{t('resetDesc')}</p>
                    </div>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => { reset(); cinematicAudio.play('click'); markSaved(); }}
                    >
                      <RotateCcw size={13} /> {t('reset')}
                    </button>
                  </section>
                </>
              )}
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
