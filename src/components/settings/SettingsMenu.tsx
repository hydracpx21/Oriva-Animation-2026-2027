import { useMemo, useState } from 'react';
import {
  Check, ChevronRight, Cpu, LogOut, MonitorCog, Palette, Power,
  RotateCcw, Settings, User,
} from 'lucide-react';
import { Modal, SelectField, type SelectOption } from '../ui/controls';
import { SoundToggle } from '../cinematic/SoundToggle';
import {
  useSettings,
  ACCENTS,
  ENGINE_VERSIONS,
  type ThemeId,
  type Density,
} from '../../settings/settingsStore';
import { LANGUAGES, type LanguageCode } from '../../i18n';
import { useT } from '../../i18n/useT';
import { useAuthStore } from '../../store/authStore';
import { cinematicAudio } from '../../audio/cinematicAudio';

type SettingsTab = 'appearance' | 'engine' | 'system';
type ChannelFilter = 'all' | 'lts' | 'stable' | 'beta';

const THEMES: ThemeId[] = ['dark', 'midnight', 'graphite', 'light', 'system'];

const THEME_SWATCH: Record<ThemeId, [string, string, string]> = {
  dark: ['#07090d', '#0f131b', '#e2e8f0'],
  midnight: ['#040712', '#0a1122', '#5b9dff'],
  graphite: ['#0d0f12', '#1a1d22', '#aab4c4'],
  light: ['#eef2f8', '#ffffff', '#0b0e14'],
  system: ['#07090d', '#eef2f8', '#94a3b8'],
};

export function SettingsMenu({
  onCloseApp,
  onLogout,
  hideTrigger = false,
}: {
  onCloseApp: () => void;
  onLogout?: () => void;
  hideTrigger?: boolean;
}) {
  const t = useT();
  const user = useAuthStore((s) => s.user);
  const open = useSettings((s) => s.open);
  const setOpen = useSettings((s) => s.setOpen);
  const [tab, setTab] = useState<SettingsTab>('appearance');
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>('all');
  const [saved, setSaved] = useState(false);

  const engineVersion = useSettings((s) => s.engineVersion);
  const theme = useSettings((s) => s.theme);
  const accent = useSettings((s) => s.accent);
  const customColor = useSettings((s) => s.customColor);
  const density = useSettings((s) => s.density);
  const language = useSettings((s) => s.language);
  const reduceMotion = useSettings((s) => s.reduceMotion);

  const setEngineVersion = useSettings((s) => s.setEngineVersion);
  const setTheme = useSettings((s) => s.setTheme);
  const setAccent = useSettings((s) => s.setAccent);
  const setCustomColor = useSettings((s) => s.setCustomColor);
  const setDensity = useSettings((s) => s.setDensity);
  const setLanguage = useSettings((s) => s.setLanguage);
  const setReduceMotion = useSettings((s) => s.setReduceMotion);
  const reset = useSettings((s) => s.reset);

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

  const activeRelease = useMemo(
    () => ENGINE_VERSIONS.find((v) => v.id === engineVersion) ?? ENGINE_VERSIONS[0],
    [engineVersion],
  );

  const filteredVersions = useMemo(
    () => channelFilter === 'all'
      ? ENGINE_VERSIONS
      : ENGINE_VERSIONS.filter((v) => v.channel === channelFilter),
    [channelFilter],
  );

  const languageOptions: SelectOption[] = useMemo(
    () => LANGUAGES.map((item) => ({
      value: item.code,
      label: `${item.flag}  ${item.native}`,
      hint: `${item.region} · ${item.code.toUpperCase()}`,
    })),
    [],
  );

  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof Palette }> = [
    { id: 'appearance', label: t('appearanceAndLanguage'), icon: Palette },
    { id: 'engine', label: t('engineVersionNav'), icon: Cpu },
    { id: 'system', label: t('session'), icon: MonitorCog },
  ];

  const channelLabel = (ch: 'lts' | 'stable' | 'beta') =>
    ch === 'lts'
      ? t('engineVersionChannelLts')
      : ch === 'stable'
        ? t('engineVersionChannelStable')
        : t('engineVersionChannelBeta');

  return (
    <>
      {!hideTrigger && (
        <button
          type="button"
          className="settings-trigger"
          title={t('settings')}
          aria-label={t('settings')}
          onClick={() => {
            cinematicAudio.prime();
            cinematicAudio.play('click');
            setOpen(true);
          }}
        >
          <Settings size={17} />
        </button>
      )}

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
              {saved && (
                <span className="settings-status">
                  <Check size={12} /> {t('savedPrefs')}
                </span>
              )}
            </div>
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
            </nav>

            <div className="settings-content">
              {tab === 'appearance' && (
                <>
                  {/* Language Dropdown */}
                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>{t('language')}</h3>
                      <p>{t('languageDesc')}</p>
                    </div>
                    <div className="settings-dropdown-row">
                      <SelectField
                        label={t('languageSelectLabel')}
                        value={language}
                        onChange={(val) => choose(() => setLanguage(val as LanguageCode))}
                        options={languageOptions}
                        searchable={false}
                      />
                    </div>
                  </section>

                  {/* Theme Selector */}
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

                  {/* Button & UI Element Color (Black Default) */}
                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>{t('accent')}</h3>
                      <p>{t('accentDesc')}</p>
                    </div>
                    <div className="accent-palette-wrap">
                      <div className="accent-grid">
                        {ACCENTS.map((item) => {
                          const label = t(item.nameKey);
                          return (
                            <button
                              key={item.id}
                              type="button"
                              className={`accent-swatch${accent === item.id ? ' active' : ''}`}
                              title={label}
                              aria-label={label}
                              onClick={() => choose(() => setAccent(item.id))}
                              style={{ '--swatch-a': item.a, '--swatch-b': item.b } as React.CSSProperties}
                            >
                              <span />
                              {accent === item.id && <Check size={11} />}
                            </button>
                          );
                        })}

                        <label
                          className={`accent-custom${accent === 'custom' ? ' active' : ''}`}
                          title={t('customColor')}
                        >
                          <input
                            type="color"
                            value={customColor}
                            aria-label={t('customColor')}
                            onChange={(e) => choose(() => setCustomColor(e.target.value))}
                          />
                          <span className="accent-custom-dot" style={{ background: customColor }} />
                          <span className="accent-custom-label">{t('customColor')}</span>
                        </label>
                      </div>

                      <div className="accent-live-preview" aria-label="Color preview">
                        <span className="btn primary small" style={{ pointerEvents: 'none' }}>
                          {t('previewPrimaryBtn')}
                        </span>
                        <span className="btn small active" style={{ pointerEvents: 'none' }}>
                          {t('previewActiveState')}
                        </span>
                      </div>
                    </div>
                  </section>

                  {/* Interface Density */}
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

              {tab === 'engine' && (
                <section className="settings-section">
                  <div className="settings-section-head">
                    <h3>{t('engineVersion')}</h3>
                    <p>{t('engineVersionDesc')}</p>
                  </div>

                  {/* Unity Hub-style active version summary */}
                  <div className="hub-active-banner">
                    <div className="hub-active-meta">
                      <span className="hub-version-num">{activeRelease.version}</span>
                      <span className="hub-version-sep" aria-hidden="true">·</span>
                      <span className="hub-channel-text">{channelLabel(activeRelease.channel)}</span>
                      <span className="hub-version-sep" aria-hidden="true">·</span>
                      <span className="hub-date-text">{activeRelease.releasedAt}</span>
                    </div>
                    <span className="hub-active-flag">{t('engineVersionSelected')}</span>
                  </div>

                  {/* Channel filter bar */}
                  <div className="settings-segment" style={{ marginBottom: 12 }}>
                    {(['all', 'lts', 'stable', 'beta'] as ChannelFilter[]).map((ch) => (
                      <button
                        key={ch}
                        type="button"
                        className={channelFilter === ch ? 'active' : ''}
                        onClick={() => setChannelFilter(ch)}
                      >
                        {ch === 'all'
                          ? t('engineVersionChannelAll')
                          : channelLabel(ch)}
                      </button>
                    ))}
                  </div>

                  {/* Organized version list */}
                  <div className="hub-version-list" role="radiogroup" aria-label={t('engineVersion')}>
                    {filteredVersions.map((ver) => {
                      const isActive = ver.id === engineVersion;
                      return (
                        <button
                          key={ver.id}
                          type="button"
                          role="radio"
                          aria-checked={isActive}
                          className={`hub-version-row${isActive ? ' active' : ''}`}
                          onClick={() => choose(() => setEngineVersion(ver.id))}
                        >
                          <div className="hub-row-main">
                            <div className="hub-row-title">
                              <span className="hub-version-num">{ver.version}</span>
                              <span className="hub-version-sep" aria-hidden="true">·</span>
                              <span className="hub-channel-text">{channelLabel(ver.channel)}</span>
                              {ver.recommended && (
                                <>
                                  <span className="hub-version-sep" aria-hidden="true">·</span>
                                  <span className="hub-rec-text">{t('engineVersionRecommended')}</span>
                                </>
                              )}
                              <span className="hub-version-sep" aria-hidden="true">·</span>
                              <span className="hub-date-text">{ver.releasedAt}</span>
                            </div>
                            <div className="hub-row-desc">{t(ver.summaryKey)}</div>
                          </div>
                          <span className={`hub-row-action${isActive ? ' is-selected' : ''}`}>
                            {isActive ? (
                              <>
                                <Check size={12} /> {t('engineVersionSelected')}
                              </>
                            ) : (
                              t('engineVersionSelectBtn')
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {tab === 'system' && (
                <>
                  {user && (
                    <section className="settings-section">
                      <div className="settings-section-head">
                        <h3>Conta</h3>
                        <p>Gerencie a conta conectada nesta sessão do editor.</p>
                      </div>
                      <div className="settings-account-card">
                        <div className="settings-account-avatar" aria-hidden="true">
                          {user.name
                            .trim()
                            .split(/\s+/)
                            .slice(0, 2)
                            .map((part) => part[0]?.toUpperCase() ?? '')
                            .join('') || <User size={16} />}
                        </div>
                        <div className="settings-account-info">
                          <b>{user.name}</b>
                          <span>{user.email}</span>
                        </div>
                        {onLogout && (
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => { close(); onLogout(); }}
                          >
                            <LogOut size={13} /> Sair da conta
                          </button>
                        )}
                      </div>
                    </section>
                  )}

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

                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>{t('sessionTitle')}</h3>
                      <p>{t('sessionDesc')}</p>
                    </div>
                    <div className="settings-actions">
                      <button
                        type="button"
                        className="btn"
                        onClick={() => { reset(); cinematicAudio.play('click'); markSaved(); }}
                      >
                        <RotateCcw size={13} /> {t('reset')}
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
                </>
              )}
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
