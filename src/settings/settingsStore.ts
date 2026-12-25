import { create } from 'zustand';
import { isSupportedLanguage, normalizeLanguage, type LanguageCode } from '../i18n';

export type ThemeId = 'dark' | 'midnight' | 'graphite' | 'light' | 'system';
export type Density = 'comfortable' | 'compact';

export interface Accent {
  id: string;
  name: string;
  a: string;
  b: string;
}

export const ACCENTS: Accent[] = [
  { id: 'violet', name: 'Violeta', a: '#8b7cff', b: '#35d6c8' },
  { id: 'cyan', name: 'Ciano', a: '#35d6c8', b: '#7c9cff' },
  { id: 'amber', name: 'Âmbar', a: '#ffb545', b: '#ff7a59' },
  { id: 'rose', name: 'Rosa', a: '#ff6f9f', b: '#a78bfa' },
  { id: 'blue', name: 'Azul', a: '#5b9dff', b: '#35d6c8' },
  { id: 'green', name: 'Verde', a: '#4ade80', b: '#35d6c8' },
];

const STORAGE_KEY = 'over_studio_settings_v1';

interface StoredSettings {
  theme: ThemeId;
  accent: string;
  density: Density;
  language: LanguageCode;
  reduceMotion: boolean;
}

function detectInitialLanguage(): LanguageCode {
  if (typeof navigator === 'undefined') return 'en';
  return normalizeLanguage(navigator.language);
}

const DEFAULT_SETTINGS: StoredSettings = {
  theme: 'dark',
  accent: 'violet',
  density: 'comfortable',
  language: 'en',
  reduceMotion: false,
};

function readSettings(): StoredSettings {
  const fallbackLang = detectInitialLanguage();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, language: fallbackLang };
    const parsed = JSON.parse(raw) as Partial<StoredSettings>;
    const language: LanguageCode = isSupportedLanguage(parsed.language)
      ? parsed.language
      : fallbackLang;
    const next: StoredSettings = {
      theme: parsed.theme && ['dark', 'midnight', 'graphite', 'light', 'system'].includes(parsed.theme) ? parsed.theme : DEFAULT_SETTINGS.theme,
      accent: ACCENTS.some((accent) => accent.id === parsed.accent) ? parsed.accent! : DEFAULT_SETTINGS.accent,
      density: parsed.density === 'compact' ? 'compact' : 'comfortable',
      language,
      reduceMotion: parsed.reduceMotion === true,
    };
    if (!isSupportedLanguage(parsed.language)) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    }
    return next;
  } catch {
    return { ...DEFAULT_SETTINGS, language: fallbackLang };
  }
}

function hexToRgb(hex: string): string {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  const number = Number.parseInt(full, 16);
  return `${(number >> 16) & 255}, ${(number >> 8) & 255}, ${number & 255}`;
}

export function applySettings(settings: StoredSettings): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const accent = ACCENTS.find((item) => item.id === settings.accent) ?? ACCENTS[0];
  const resolvedTheme = settings.theme === 'system'
    ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
    : settings.theme;
  root.dataset.theme = resolvedTheme;
  root.dataset.themePreference = settings.theme;
  root.dataset.density = settings.density;
  root.dataset.reduceMotion = settings.reduceMotion ? 'true' : 'false';
  root.lang = settings.language;
  root.style.setProperty('--accent', accent.a);
  root.style.setProperty('--accent-2', accent.b);
  root.style.setProperty('--accent-soft', `rgba(${hexToRgb(accent.a)}, 0.14)`);
  root.style.setProperty('--accent-line', `rgba(${hexToRgb(accent.a)}, 0.45)`);
}

interface SettingsState extends StoredSettings {
  setTheme: (theme: ThemeId) => void;
  setAccent: (accent: string) => void;
  setDensity: (density: Density) => void;
  setLanguage: (language: LanguageCode) => void;
  setReduceMotion: (reduce: boolean) => void;
  reset: () => void;
}

const initial = readSettings();
applySettings(initial);

export const useSettings = create<SettingsState>((set, get) => {
  const update = (patch: Partial<StoredSettings>) => {
    const next = { ...get(), ...patch };
    const stored: StoredSettings = {
      theme: next.theme,
      accent: next.accent,
      density: next.density,
      language: next.language,
      reduceMotion: next.reduceMotion,
    };
    applySettings(stored);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(stored)); } catch { /* ignore */ }
    set(patch);
  };
  return {
    ...initial,
    setTheme: (theme) => update({ theme }),
    setAccent: (accent) => update({ accent }),
    setDensity: (density) => update({ density }),
    setLanguage: (language) => update({ language }),
    setReduceMotion: (reduceMotion) => update({ reduceMotion }),
    reset: () => update(DEFAULT_SETTINGS),
  };
});

if (typeof window !== 'undefined') {
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    const state = useSettings.getState();
    if (state.theme === 'system') applySettings(state);
  });
}
