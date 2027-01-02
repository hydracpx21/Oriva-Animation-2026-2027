import { useEffect, useMemo, useRef, useState } from 'react';
import { PrismIcons } from './ui/PrismIcons';
import { SelectField, type SelectOption } from './ui/controls';
import { ColorWheelPicker } from './ui/ColorWheelPicker';
import { ACCENTS, useSettings, type ThemeId } from '../settings/settingsStore';
import { LANGUAGES, type LanguageCode } from '../i18n';
import { useT } from '../i18n/useT';
import { useAuthStore } from '../store/authStore';
import { useSyncStore } from '../storage/syncStore';
import { cinematicAudio } from '../audio/cinematicAudio';
import {
  LATEST_WHATS_NEW_ID,
  WHATS_NEW_ITEMS,
  WHATS_NEW_SEEN_KEY,
  type WhatsNewCategory,
} from '../data/whatsNew';

type QuickTab = 'appearance' | 'network' | 'news';

const NEWS_ICON: Record<WhatsNewCategory, keyof typeof PrismIcons> = {
  export: 'Rocket',
  multiplayer: 'Persons',
  engine: 'Bolt',
  animation: 'Filmstrip',
  hud: 'Layers',
  sync: 'Cloud',
};

const THEMES: ThemeId[] = ['dark', 'midnight', 'graphite', 'light', 'system'];

const THEME_SWATCH: Record<ThemeId, [string, string, string]> = {
  dark: ['#07090d', '#0f131b', '#35d6c8'],
  midnight: ['#040712', '#0a1122', '#5b9dff'],
  graphite: ['#0d0f12', '#1a1d22', '#aab4c4'],
  light: ['#eef2f8', '#ffffff', '#0b0e14'],
  system: ['#07090d', '#eef2f8', '#35d6c8'],
};

const SCALE_PRESETS = [0.9, 1.0, 1.1, 1.2];

function formatClock(ts: number | null): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '—';
  }
}

interface QuickSettingsPanelProps {
  onSyncNow: () => Promise<void>;
  syncBusy?: boolean;
  onNotify?: (msg: string) => void;
}

export function QuickSettingsPanel({ onSyncNow, syncBusy = false, onNotify }: QuickSettingsPanelProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<QuickTab>('appearance');
  const rootRef = useRef<HTMLDivElement>(null);

  const user = useAuthStore((s) => s.user);
  const theme = useSettings((s) => s.theme);
  const accent = useSettings((s) => s.accent);
  const customColor = useSettings((s) => s.customColor);
  const language = useSettings((s) => s.language);
  const uiScale = useSettings((s) => s.editor.uiScale);
  const network = useSettings((s) => s.network);
  const setTheme = useSettings((s) => s.setTheme);
  const setAccent = useSettings((s) => s.setAccent);
  const setCustomColor = useSettings((s) => s.setCustomColor);
  const setLanguage = useSettings((s) => s.setLanguage);
  const updateEditorPrefs = useSettings((s) => s.updateEditorPrefs);
  const updateNetworkPrefs = useSettings((s) => s.updateNetworkPrefs);

  const syncStatus = useSyncStore((s) => s.status);
  const lastSyncedAt = useSyncStore((s) => s.lastSyncedAt);
  const pendingCount = useSyncStore((s) => s.pendingIds.length);
  const syncError = useSyncStore((s) => s.lastError);
  const serverOnline = useSyncStore((s) => s.serverOnline);
  const latencyMs = useSyncStore((s) => s.latencyMs);
  const checkingHealth = useSyncStore((s) => s.checkingHealth);
  const autoSync = useSyncStore((s) => s.autoSync);
  const setAutoSync = useSyncStore((s) => s.setAutoSync);
  const pingServer = useSyncStore((s) => s.pingServer);

  const [seenNewsId, setSeenNewsId] = useState<string>(() => {
    try {
      return localStorage.getItem(WHATS_NEW_SEEN_KEY) ?? '';
    } catch {
      return '';
    }
  });

  const languageOptions: SelectOption[] = useMemo(
    () => LANGUAGES.map((item) => ({
      value: item.code,
      label: `${item.flag}  ${item.native}`,
      hint: item.code.toUpperCase(),
    })),
    [],
  );

  useEffect(() => {
    if (!open) return;
    void pingServer();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (!rootRef.current) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('.ui-select-menu') || target?.closest('.ui-select-portal')) return;
      if (!rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open, pingServer]);

  const hasUnreadNews = Boolean(LATEST_WHATS_NEW_ID) && seenNewsId !== LATEST_WHATS_NEW_ID;
  const markNewsSeen = () => {
    if (!LATEST_WHATS_NEW_ID || seenNewsId === LATEST_WHATS_NEW_ID) return;
    setSeenNewsId(LATEST_WHATS_NEW_ID);
    try {
      localStorage.setItem(WHATS_NEW_SEEN_KEY, LATEST_WHATS_NEW_ID);
    } catch {
      // Ignore storage errors
    }
  };
  const isBusySync = syncBusy || syncStatus === 'syncing';
  const initials = (user?.name || 'CR')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  const syncLabel =
    isBusySync ? 'Sincronizando…'
      : syncStatus === 'offline' ? (pendingCount > 0 ? `Offline · ${pendingCount} pendente(s)` : 'Offline')
        : syncStatus === 'error' ? 'Erro na sincronização'
          : syncStatus === 'synced' ? `Sincronizado (${formatClock(lastSyncedAt)})`
            : pendingCount > 0 ? `${pendingCount} pendente(s)` : 'Pronto';

  const clickFeedback = (fn: () => void) => {
    cinematicAudio.prime();
    cinematicAudio.play('click');
    fn();
  };

  return (
    <div className="pmx-qs-anchor" ref={rootRef}>
      <button
        type="button"
        className={`pmx-qs-trigger${open ? ' active' : ''}`}
        title="Configurações Rápidas"
        aria-label="Configurações Rápidas"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => clickFeedback(() => setOpen((v) => !v))}
      >
        <PrismIcons.Sliders size={15} />
        {(hasUnreadNews || syncStatus === 'error' || pendingCount > 0) && (
          <span
            className={`pmx-qs-dot${hasUnreadNews ? ' is-accent' : syncStatus === 'error' ? ' is-danger' : ' is-warn'}`}
            aria-hidden="true"
          />
        )}
      </button>

      {open && (
        <>
          <div className="pmx-qs-backdrop" aria-hidden="true" onClick={() => setOpen(false)} />
          <div
            className="pmx-qs-panel"
            role="dialog"
            aria-label="Configurações Rápidas"
          >
            <div className="pmx-qs-head">
              <div className="pmx-qs-title">
                <PrismIcons.Sliders size={14} />
                <b>Configurações Rápidas</b>
              </div>
              <button
                type="button"
                className="pmx-qs-close"
                aria-label={t('close')}
                onClick={() => setOpen(false)}
              >
                <PrismIcons.Xmark size={14} />
              </button>
            </div>

            <div className="pmx-qs-tabs" role="tablist" aria-label="Categorias">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'appearance'}
                className={tab === 'appearance' ? 'active' : ''}
                onClick={() => clickFeedback(() => setTab('appearance'))}
              >
                <PrismIcons.Palette size={13} />
                <span>Aparência</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'network'}
                className={tab === 'network' ? 'active' : ''}
                onClick={() => clickFeedback(() => setTab('network'))}
              >
                <PrismIcons.Globe size={13} />
                <span>Rede</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'news'}
                className={tab === 'news' ? 'active' : ''}
                onClick={() => clickFeedback(() => {
                  setTab('news');
                  markNewsSeen();
                })}
              >
                <PrismIcons.ScrollText size={13} />
                <span>Novidades</span>
                {hasUnreadNews && <i className="pmx-qs-tab-dot" aria-hidden="true" />}
              </button>
            </div>

            <div className="pmx-qs-body">
              {tab === 'appearance' && (
                <div className="pmx-qs-stack">
                  <div className="pmx-qs-group">
                    <span className="pmx-qs-label">{t('language')}</span>
                    <SelectField
                      size="sm"
                      value={language}
                      onChange={(val) => clickFeedback(() => setLanguage(val as LanguageCode))}
                      options={languageOptions}
                      searchable={false}
                    />
                  </div>

                  <div className="pmx-qs-group">
                    <span className="pmx-qs-label">{t('theme')}</span>
                    <div className="pmx-qs-themes">
                      {THEMES.map((id) => {
                        const swatch = THEME_SWATCH[id];
                        const label = t(`theme${id[0].toUpperCase()}${id.slice(1)}` as 'themeDark');
                        return (
                          <button
                            key={id}
                            type="button"
                            className={`pmx-qs-theme-btn${theme === id ? ' active' : ''}`}
                            onClick={() => clickFeedback(() => setTheme(id))}
                            title={label}
                          >
                            <span className="pmx-qs-theme-chip" style={{ background: swatch[0] }}>
                              <i style={{ background: swatch[1] }} />
                              <b style={{ background: swatch[2] }} />
                            </span>
                            <span>{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="pmx-qs-group">
                    <span className="pmx-qs-label">Cores</span>
                    <div className="pmx-qs-accents">
                      {ACCENTS.map((item) => {
                        const label = t(item.nameKey);
                        const active = accent === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            className={`pmx-qs-swatch${active ? ' active' : ''}`}
                            title={label}
                            aria-label={label}
                            onClick={() => clickFeedback(() => setAccent(item.id))}
                            style={{
                              background: `linear-gradient(135deg, ${item.a} 0%, ${item.a} 56%, ${item.b} 100%)`,
                            }}
                          >
                            {active && <PrismIcons.Check size={11} />}
                          </button>
                        );
                      })}
                      <ColorWheelPicker
                        variant="accent"
                        value={customColor}
                        label={t('customColor')}
                        className={accent === 'custom' ? 'active' : ''}
                        onChange={(hex) => clickFeedback(() => setCustomColor(hex))}
                      />
                    </div>
                  </div>

                  <div className="pmx-qs-group">
                    <div className="pmx-qs-label-row">
                      <span className="pmx-qs-label">Escala da interface</span>
                      <span className="pmx-qs-value tabular-nums">{Math.round(uiScale * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      className="pmx-qs-range"
                      min={0.85}
                      max={1.25}
                      step={0.05}
                      value={uiScale}
                      aria-label="Escala da interface"
                      onChange={(e) => updateEditorPrefs({ uiScale: Number(e.target.value) })}
                    />
                    <div className="pmx-qs-presets">
                      {SCALE_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className={Math.abs(uiScale - preset) < 0.01 ? 'active' : ''}
                          onClick={() => clickFeedback(() => updateEditorPrefs({ uiScale: preset }))}
                        >
                          {Math.round(preset * 100)}%
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'network' && (
                <div className="pmx-qs-stack">
                  <div className="pmx-qs-status-card">
                    <div className="pmx-qs-status-head">
                      <span className={`pmx-qs-conn-dot${serverOnline ? ' is-on' : ' is-off'}`} />
                      <div className="pmx-qs-status-meta">
                        <b>{checkingHealth ? 'Verificando servidor…' : serverOnline ? 'Servidor conectado' : 'Sem conexão'}</b>
                        <span>
                          {serverOnline
                            ? latencyMs !== null ? `Latência: ${latencyMs} ms` : 'Conexão ativa'
                            : 'Modo local ativo até reconectar'}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="pmx-qs-mini-btn"
                        disabled={checkingHealth}
                        title="Testar conexão agora"
                        onClick={() => void pingServer()}
                      >
                        <PrismIcons.Refresh size={12} />
                      </button>
                    </div>

                    {user && (
                      <div className="pmx-qs-account-row">
                        <span className="pmx-qs-avatar" aria-hidden="true">{initials || <PrismIcons.Person size={12} />}</span>
                        <div className="pmx-qs-account-info">
                          <b title={user.name}>{user.name}</b>
                          <span title={user.email}>{user.email}</span>
                        </div>
                        <PrismIcons.Shield size={13} className="pmx-qs-shield" />
                      </div>
                    )}

                    <div className="pmx-qs-sync-row">
                      <span className="pmx-qs-sync-text">
                        <PrismIcons.Cloud size={12} />
                        <span>{syncLabel}</span>
                      </span>
                      <button
                        type="button"
                        className="pmx-qs-action-btn"
                        disabled={isBusySync || !user}
                        onClick={() => void onSyncNow()}
                      >
                        {isBusySync ? 'Sincronizando…' : 'Sincronizar'}
                      </button>
                    </div>
                    {syncError && syncStatus !== 'synced' && (
                      <div className="pmx-qs-note is-warn">
                        <PrismIcons.Warning size={12} />
                        <span>{syncError}</span>
                      </div>
                    )}
                  </div>

                  <div className="pmx-qs-toggle-row">
                    <div>
                      <b>Sincronização automática</b>
                      <span>Envia e atualiza projetos ao abrir ou reconectar.</span>
                    </div>
                    <button
                      type="button"
                      className={`switch${autoSync ? ' on' : ''}`}
                      aria-pressed={autoSync}
                      aria-label="Sincronização automática"
                      onClick={() => clickFeedback(() => setAutoSync(!autoSync))}
                    />
                  </div>

                  <div className="pmx-qs-toggle-row">
                    <div>
                      <b>Modo offline</b>
                      <span>Mantém preferências locais sem sincronizar.</span>
                    </div>
                    <button
                      type="button"
                      className={`switch${network.offlineMode ? ' on' : ''}`}
                      aria-pressed={network.offlineMode}
                      aria-label="Modo offline"
                      onClick={() => clickFeedback(() => {
                        const next = !network.offlineMode;
                        updateNetworkPrefs({ offlineMode: next });
                        onNotify?.(next ? 'Modo offline ativado.' : 'Modo online restaurado.');
                      })}
                    />
                  </div>

                  <div className="pmx-qs-group">
                    <div className="pmx-qs-label-row">
                      <span className="pmx-qs-label">Timeout de rede</span>
                      <span className="pmx-qs-value tabular-nums">{Math.round(network.requestTimeoutMs / 1000)} s</span>
                    </div>
                    <input
                      type="range"
                      className="pmx-qs-range"
                      min={2000}
                      max={30000}
                      step={1000}
                      value={network.requestTimeoutMs}
                      aria-label="Timeout de rede"
                      onChange={(e) => updateNetworkPrefs({ requestTimeoutMs: Number(e.target.value) })}
                    />
                  </div>
                </div>
              )}

              {tab === 'news' && (
                <div className="pmx-qs-stack">
                  <div className="pmx-qs-news-head">
                    <span className="pmx-qs-label">Novidades da PRISM ENGINE</span>
                    <span className="pmx-qs-news-count tabular-nums">{WHATS_NEW_ITEMS.length}</span>
                  </div>

                  <div className="pmx-qs-news-list" role="list" aria-label="Novidades">
                    {WHATS_NEW_ITEMS.map((item) => {
                      const Icon = PrismIcons[NEWS_ICON[item.category]] ?? PrismIcons.ScrollText;
                      return (
                        <article
                          key={item.id}
                          role="listitem"
                          className={`pmx-qs-news-item${item.highlight ? ' is-highlight' : ''}`}
                        >
                          <div className="pmx-qs-news-icon" aria-hidden="true">
                            <Icon size={13} />
                          </div>
                          <div className="pmx-qs-news-body">
                            <div className="pmx-qs-news-meta">
                              <span className="pmx-qs-news-tag">{item.tag}</span>
                              {item.highlight && <span className="pmx-qs-news-new">Novo</span>}
                            </div>
                            <b>{item.title}</b>
                            <p>{item.description}</p>
                          </div>
                        </article>
                      );
                    })}
                  </div>

                  <p className="pmx-qs-footnote">
                    Recursos e melhorias recentes disponíveis diretamente na engine.
                  </p>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
