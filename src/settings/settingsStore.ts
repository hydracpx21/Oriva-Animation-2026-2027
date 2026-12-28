import { create } from 'zustand';
import { isSupportedLanguage, normalizeLanguage, type LanguageCode, type TKey } from '../i18n';
import { isNativeApp } from '../lib/runtimeEnv';

export type ThemeId = 'dark' | 'midnight' | 'graphite' | 'light' | 'system';
export type Density = 'comfortable' | 'compact';
export type EngineVersionId = '2026.1.0-lts';

export interface EngineVersionInfo {
  id: EngineVersionId;
  version: string;
  channel: 'lts';
  releasedAt: string;
  recommended?: boolean;
  summaryKey: 'engineSummary2026Lts';
}

export const ENGINE_VERSIONS: EngineVersionInfo[] = [
  {
    id: '2026.1.0-lts',
    version: '2026.1.0 LTS',
    channel: 'lts',
    releasedAt: '2026-11',
    recommended: true,
    summaryKey: 'engineSummary2026Lts',
  },
];

export interface Accent {
  id: string;
  nameKey: TKey;
  a: string;
  b: string;
}

export const ACCENTS: Accent[] = [
  { id: 'black', nameKey: 'colorBlack', a: '#0a0d12', b: '#35d6c8' },
  { id: 'violet', nameKey: 'colorViolet', a: '#8b7cff', b: '#35d6c8' },
  { id: 'blue', nameKey: 'colorBlue', a: '#5b9dff', b: '#35d6c8' },
  { id: 'cyan', nameKey: 'colorCyan', a: '#14b8a6', b: '#5b9dff' },
  { id: 'emerald', nameKey: 'colorEmerald', a: '#22c55e', b: '#35d6c8' },
  { id: 'amber', nameKey: 'colorAmber', a: '#f59e0b', b: '#ff7a59' },
  { id: 'rose', nameKey: 'colorRose', a: '#f43f5e', b: '#a78bfa' },
];

const STORAGE_KEY_V2 = 'over_studio_settings_v2';
const STORAGE_KEY_V1 = 'over_studio_settings_v1';

interface StoredSettings {
  engineVersion: EngineVersionId;
  theme: ThemeId;
  accent: string;
  customColor: string;
  density: Density;
  language: LanguageCode;
  reduceMotion: boolean;
}

function detectInitialLanguage(): LanguageCode {
  if (typeof navigator === 'undefined') return 'pt';
  return normalizeLanguage(navigator.language);
}

function isValidHex(val: unknown): val is string {
  return typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim());
}

const DEFAULT_SETTINGS: StoredSettings = {
  engineVersion: '2026.1.0-lts',
  theme: 'dark',
  accent: 'black',
  customColor: '#0a0d12',
  density: 'comfortable',
  language: 'pt',
  reduceMotion: false,
};

function readSettings(): StoredSettings {
  const fallbackLang = detectInitialLanguage();
  try {
    const rawV2 = localStorage.getItem(STORAGE_KEY_V2);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as Partial<StoredSettings>;
      const validAccent = parsed.accent === 'custom' || ACCENTS.some((a) => a.id === parsed.accent);
      return {
        engineVersion: ENGINE_VERSIONS.some((v) => v.id === parsed.engineVersion)
          ? parsed.engineVersion!
          : DEFAULT_SETTINGS.engineVersion,
        theme: parsed.theme && ['dark', 'midnight', 'graphite', 'light', 'system'].includes(parsed.theme)
          ? parsed.theme
          : DEFAULT_SETTINGS.theme,
        accent: validAccent ? parsed.accent! : DEFAULT_SETTINGS.accent,
        customColor: isValidHex(parsed.customColor) ? parsed.customColor : DEFAULT_SETTINGS.customColor,
        density: parsed.density === 'compact' ? 'compact' : 'comfortable',
        language: isSupportedLanguage(parsed.language) ? parsed.language : fallbackLang,
        reduceMotion: parsed.reduceMotion === true,
      };
    }

    // One-time migration from v1 preserving user's theme/language/density while applying black default button color
    const rawV1 = localStorage.getItem(STORAGE_KEY_V1);
    if (rawV1) {
      const parsed = JSON.parse(rawV1) as Partial<StoredSettings>;
      const migrated: StoredSettings = {
        engineVersion: DEFAULT_SETTINGS.engineVersion,
        theme: parsed.theme && ['dark', 'midnight', 'graphite', 'light', 'system'].includes(parsed.theme)
          ? parsed.theme
          : DEFAULT_SETTINGS.theme,
        accent: DEFAULT_SETTINGS.accent,
        customColor: DEFAULT_SETTINGS.customColor,
        density: parsed.density === 'compact' ? 'compact' : 'comfortable',
        language: isSupportedLanguage(parsed.language) ? parsed.language : fallbackLang,
        reduceMotion: parsed.reduceMotion === true,
      };
      try { localStorage.setItem(STORAGE_KEY_V2, JSON.stringify(migrated)); } catch { /* ignore */ }
      return migrated;
    }

    return { ...DEFAULT_SETTINGS, language: fallbackLang };
  } catch {
    return { ...DEFAULT_SETTINGS, language: fallbackLang };
  }
}

function parseHexRgb(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  const num = Number.parseInt(full, 16);
  if (!Number.isFinite(num)) return [10, 13, 18];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbCss(rgb: [number, number, number]): string {
  return `${rgb[0]}, ${rgb[1]}, ${rgb[2]}`;
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const ch = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

function shiftHex(rgb: [number, number, number], delta: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const hex = (n: number) => clamp(n).toString(16).padStart(2, '0');
  return `#${hex(rgb[0] + delta)}${hex(rgb[1] + delta)}${hex(rgb[2] + delta)}`;
}

export function applySettings(settings: StoredSettings): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const preset = ACCENTS.find((item) => item.id === settings.accent);
  const primaryHex = settings.accent === 'custom'
    ? (isValidHex(settings.customColor) ? settings.customColor : DEFAULT_SETTINGS.customColor)
    : (preset?.a ?? ACCENTS[0].a);
  const secondaryHex = preset?.b ?? '#35d6c8';

  const resolvedTheme = settings.theme === 'system'
    ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
    : settings.theme;
  const isLight = resolvedTheme === 'light';

  root.dataset.theme = resolvedTheme;
  root.dataset.themePreference = settings.theme;
  root.dataset.density = settings.density;
  root.dataset.reduceMotion = settings.reduceMotion ? 'true' : 'false';
  root.dataset.engineVersion = settings.engineVersion;
  root.dataset.accentId = settings.accent;
  root.lang = settings.language;

  const rgb = parseHexRgb(primaryHex);
  const lum = relativeLuminance(rgb);
  const isVeryDark = lum < 0.07;

  const btnBg = primaryHex;
  const btnHover = lum > 0.75 ? shiftHex(rgb, -24) : shiftHex(rgb, isVeryDark ? 16 : 20);
  const btnText = lum > 0.5 ? '#0b0e14' : '#ffffff';
  const btnBorder = isVeryDark
    ? (isLight ? '#0a0d12' : 'rgba(255, 255, 255, 0.24)')
    : `rgba(${rgbCss(rgb)}, 0.78)`;
  const accentFg = isVeryDark
    ? (isLight ? '#0a0d12' : '#eef1f7')
    : (isLight && lum > 0.55 ? shiftHex(rgb, -90) : primaryHex);
  const accentSoft = isVeryDark
    ? (isLight ? 'rgba(10, 13, 18, 0.09)' : 'rgba(255, 255, 255, 0.09)')
    : `rgba(${rgbCss(rgb)}, ${isLight ? 0.12 : 0.15})`;
  const accentLine = isVeryDark
    ? (isLight ? 'rgba(10, 13, 18, 0.34)' : 'rgba(255, 255, 255, 0.30)')
    : `rgba(${rgbCss(rgb)}, 0.48)`;

  root.style.setProperty('--btn-primary-bg', btnBg);
  root.style.setProperty('--btn-primary-hover', btnHover);
  root.style.setProperty('--btn-primary-text', btnText);
  root.style.setProperty('--btn-primary-border', btnBorder);
  root.style.setProperty('--btn-primary-shadow', isVeryDark
    ? '0 1px 0 rgba(255, 255, 255, 0.08) inset, 0 6px 16px rgba(0, 0, 0, 0.35)'
    : `0 1px 0 rgba(255, 255, 255, 0.16) inset, 0 6px 18px rgba(${rgbCss(rgb)}, 0.25)`);

  root.style.setProperty('--accent', primaryHex);
  root.style.setProperty('--accent-fg', accentFg);
  root.style.setProperty('--accent-2', isVeryDark && !isLight ? '#cbd5e1' : secondaryHex);
  root.style.setProperty('--accent-soft', accentSoft);
  root.style.setProperty('--accent-line', accentLine);
}

interface SettingsState extends StoredSettings {
  open: boolean;
  setOpen: (open: boolean) => void;
  setEngineVersion: (version: EngineVersionId) => void;
  setTheme: (theme: ThemeId) => void;
  setAccent: (accent: string) => void;
  setCustomColor: (hex: string) => void;
  setDensity: (density: Density) => void;
  setLanguage: (language: LanguageCode) => void;
  setReduceMotion: (reduce: boolean) => void;
  reset: () => void;
}

const initial = readSettings();
applySettings(initial);

export function getStoredSettingsSnapshot(): StoredSettings {
  const s = useSettings.getState();
  return {
    engineVersion: s.engineVersion,
    theme: s.theme,
    accent: s.accent,
    customColor: s.customColor,
    density: s.density,
    language: s.language,
    reduceMotion: s.reduceMotion,
  };
}

let settingsSyncTimer: number | null = null;

async function pushSettingsToDiskNow(stored: StoredSettings): Promise<void> {
  if (isNativeApp()) return;
  const { saveDiskSettings } = await import('../storage/orviaFsClient');
  await saveDiskSettings(stored as unknown as Record<string, unknown>);
}

function scheduleSettingsDiskSync(stored: StoredSettings): void {
  if (typeof window === 'undefined' || isNativeApp()) return;
  if (settingsSyncTimer !== null) window.clearTimeout(settingsSyncTimer);
  settingsSyncTimer = window.setTimeout(() => {
    settingsSyncTimer = null;
    void pushSettingsToDiskNow(stored).catch(() => { /* keep localStorage copy */ });
  }, 220);
}

export async function flushSettingsToDisk(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (settingsSyncTimer !== null) {
    window.clearTimeout(settingsSyncTimer);
    settingsSyncTimer = null;
  }
  const stored = getStoredSettingsSnapshot();
  try { localStorage.setItem(STORAGE_KEY_V2, JSON.stringify(stored)); } catch { /* ignore */ }
  await pushSettingsToDiskNow(stored);
}

function sanitizeLoadedSettings(raw: Partial<StoredSettings>, base: StoredSettings): StoredSettings {
  const validAccent = raw.accent === 'custom' || ACCENTS.some((a) => a.id === raw.accent);
  return {
    engineVersion: ENGINE_VERSIONS.some((v) => v.id === raw.engineVersion)
      ? raw.engineVersion!
      : base.engineVersion,
    theme: raw.theme && ['dark', 'midnight', 'graphite', 'light', 'system'].includes(raw.theme)
      ? raw.theme
      : base.theme,
    accent: validAccent ? raw.accent! : base.accent,
    customColor: isValidHex(raw.customColor) ? raw.customColor : base.customColor,
    density: raw.density === 'compact' ? 'compact' : raw.density === 'comfortable' ? 'comfortable' : base.density,
    language: isSupportedLanguage(raw.language) ? raw.language : base.language,
    reduceMotion: typeof raw.reduceMotion === 'boolean' ? raw.reduceMotion : base.reduceMotion,
  };
}

export const useSettings = create<SettingsState>((set, get) => {
  const update = (patch: Partial<StoredSettings>) => {
    const next = { ...get(), ...patch };
    const stored: StoredSettings = {
      engineVersion: next.engineVersion,
      theme: next.theme,
      accent: next.accent,
      customColor: next.customColor,
      density: next.density,
      language: next.language,
      reduceMotion: next.reduceMotion,
    };
    applySettings(stored);
    try { localStorage.setItem(STORAGE_KEY_V2, JSON.stringify(stored)); } catch { /* ignore */ }
    scheduleSettingsDiskSync(stored);
    set(patch);
  };
  return {
    ...initial,
    open: false,
    setOpen: (open) => set({ open }),
    setEngineVersion: (engineVersion) => update({ engineVersion }),
    setTheme: (theme) => update({ theme }),
    setAccent: (accent) => update({ accent }),
    setCustomColor: (hex) => {
      if (!isValidHex(hex)) return;
      update({ customColor: hex, accent: 'custom' });
    },
    setDensity: (density) => update({ density }),
    setLanguage: (language) => update({ language }),
    setReduceMotion: (reduceMotion) => update({ reduceMotion }),
    reset: () => update({ ...DEFAULT_SETTINGS, language: detectInitialLanguage() }),
  };
});

if (typeof window !== 'undefined') {
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    const state = useSettings.getState();
    if (state.theme === 'system') applySettings(state);
  });

  if (!isNativeApp()) {
    void import('../storage/orviaFsClient')
      .then(({ fetchDiskSettings }) => fetchDiskSettings<Partial<StoredSettings>>())
      .then((remote) => {
        if (!remote || Object.keys(remote).length === 0) return;
        const merged = sanitizeLoadedSettings(remote, getStoredSettingsSnapshot());
        applySettings(merged);
        try { localStorage.setItem(STORAGE_KEY_V2, JSON.stringify(merged)); } catch { /* ignore */ }
        useSettings.setState(merged);
      })
      .catch(() => { /* fallback cleanly to localStorage */ });
  }
}
