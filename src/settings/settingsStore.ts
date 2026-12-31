import { create } from 'zustand';
import { isSupportedLanguage, normalizeLanguage, type LanguageCode, type TKey } from '../i18n';
import { audioEngine } from '../engine/audio/audioEngine';
import { cinematicAudio } from '../audio/cinematicAudio';
import { cloneDefaultInputMap } from '../engine/input/inputMap';
import type { InputActionMapEntry } from '../types';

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

export interface EditorPrefs {
  autoSaveMinutes: number;
  saveOnPlay: boolean;
  confirmOnExit: boolean;
  cameraFov: number;
  cameraSpeed: number;
  defaultGridVisible: boolean;
  gizmoSnapStep: number;
  uiScale: number;
  preserveOriginalFolders: boolean;
}

export interface ImportDefaultsPrefs {
  unitScale: number;
  autoNormalizeScale: boolean;
  centerOrigin: boolean;
  placeOnFloor: boolean;
  importAnimations: boolean;
  doubleSidedMaterials: boolean;
  animSamplingFps: number;
}

export interface AudioPrefs {
  uiSounds: boolean;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  dialogueVolume: number;
  muted: boolean;
}

export interface DebugPrefs {
  showStats: boolean;
  showPhysicsColliders: boolean;
  showPlaySkeleton: boolean;
  verboseLogs: boolean;
}

export type EditorShortcutId =
  | 'save'
  | 'saveAll'
  | 'blueprint'
  | 'undo'
  | 'redo'
  | 'toggleEditMode'
  | 'focusSelection'
  | 'playPause'
  | 'toolSelect'
  | 'toolMove'
  | 'toolRotate'
  | 'toolScale'
  | 'duplicate'
  | 'openSettings';

export const DEFAULT_EDITOR_SHORTCUTS: Record<EditorShortcutId, string> = {
  save: 'Ctrl+S',
  saveAll: 'Ctrl+Shift+S',
  blueprint: 'Ctrl+B',
  undo: 'Ctrl+Z',
  redo: 'Ctrl+Shift+Z',
  toggleEditMode: 'Tab',
  focusSelection: 'F',
  playPause: 'Space',
  toolSelect: 'Q',
  toolMove: 'G',
  toolRotate: 'R',
  toolScale: 'S',
  duplicate: 'Shift+D',
  openSettings: 'Ctrl+,',
};

export const EDITOR_SHORTCUT_LABELS: Record<EditorShortcutId, { label: string; category: string }> = {
  save: { label: 'Salvar Projeto', category: 'Arquivo' },
  saveAll: { label: 'Salvar Tudo (Projeto e Configs)', category: 'Arquivo' },
  openSettings: { label: 'Abrir Configurações do Editor', category: 'Editor' },
  undo: { label: 'Desfazer', category: 'Edição' },
  redo: { label: 'Refazer', category: 'Edição' },
  duplicate: { label: 'Duplicar Seleção', category: 'Edição' },
  toggleEditMode: { label: 'Alternar Modo Objeto / Edição', category: 'Viewport' },
  focusSelection: { label: 'Focar Câmera na Seleção', category: 'Viewport' },
  playPause: { label: 'Reproduzir / Pausar Cena', category: 'Execução' },
  blueprint: { label: 'Abrir Blueprints / Nós', category: 'Programação' },
  toolSelect: { label: 'Ferramenta Selecionar', category: 'Transformação' },
  toolMove: { label: 'Ferramenta Mover', category: 'Transformação' },
  toolRotate: { label: 'Ferramenta Rotacionar', category: 'Transformação' },
  toolScale: { label: 'Ferramenta Escalar', category: 'Transformação' },
};

export function formatShortcutEvent(e: KeyboardEvent): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null;
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.shiftKey) parts.push('Shift');
  if (e.altKey) parts.push('Alt');
  let keyLabel = e.key;
  if (e.code === 'Space' || e.key === ' ') keyLabel = 'Space';
  else if (e.key === ',') keyLabel = ',';
  else if (e.key.length === 1) keyLabel = e.key.toUpperCase();
  parts.push(keyLabel);
  return parts.join('+');
}

export function matchesShortcut(e: KeyboardEvent, combo: string | undefined): boolean {
  if (!combo) return false;
  const tokens = combo.split('+').map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (!tokens.length) return false;
  const needCtrl = tokens.includes('ctrl') || tokens.includes('cmd') || tokens.includes('meta');
  const needShift = tokens.includes('shift');
  const needAlt = tokens.includes('alt');
  const mainKey = tokens.filter((t) => !['ctrl', 'cmd', 'meta', 'shift', 'alt'].includes(t))[0];
  if (!mainKey) return false;
  const hasCtrl = e.ctrlKey || e.metaKey;
  if (hasCtrl !== needCtrl || e.shiftKey !== needShift || e.altKey !== needAlt) return false;
  if (mainKey === 'space') return e.code === 'Space' || e.key === ' ';
  if (mainKey === 'tab') return e.key === 'Tab';
  return e.key.toLowerCase() === mainKey || e.code.toLowerCase() === mainKey;
}

const DEFAULT_EDITOR_PREFS: EditorPrefs = {
  autoSaveMinutes: 5,
  saveOnPlay: false,
  confirmOnExit: true,
  cameraFov: 50,
  cameraSpeed: 1.0,
  defaultGridVisible: true,
  gizmoSnapStep: 0.25,
  uiScale: 1.0,
  preserveOriginalFolders: true,
};

const DEFAULT_IMPORT_PREFS: ImportDefaultsPrefs = {
  unitScale: 1,
  autoNormalizeScale: true,
  centerOrigin: true,
  placeOnFloor: false,
  importAnimations: true,
  doubleSidedMaterials: false,
  animSamplingFps: 30,
};

const DEFAULT_AUDIO_PREFS: AudioPrefs = {
  uiSounds: !cinematicAudio.isMuted,
  masterVolume: 1.0,
  musicVolume: 0.85,
  sfxVolume: 1.0,
  dialogueVolume: 1.0,
  muted: false,
};

const DEFAULT_DEBUG_PREFS: DebugPrefs = {
  showStats: false,
  showPhysicsColliders: false,
  showPlaySkeleton: false,
  verboseLogs: false,
};

const STORAGE_KEY_V2 = 'over_studio_settings_v2';
const STORAGE_KEY_V1 = 'over_studio_settings_v1';

export interface StoredSettings {
  engineVersion: EngineVersionId;
  theme: ThemeId;
  accent: string;
  customColor: string;
  density: Density;
  language: LanguageCode;
  reduceMotion: boolean;
  editor: EditorPrefs;
  importDefaults: ImportDefaultsPrefs;
  audio: AudioPrefs;
  debug: DebugPrefs;
  shortcuts: Record<EditorShortcutId, string>;
  defaultInputMap: InputActionMapEntry[];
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
  editor: DEFAULT_EDITOR_PREFS,
  importDefaults: DEFAULT_IMPORT_PREFS,
  audio: DEFAULT_AUDIO_PREFS,
  debug: DEFAULT_DEBUG_PREFS,
  shortcuts: DEFAULT_EDITOR_SHORTCUTS,
  defaultInputMap: cloneDefaultInputMap(),
};

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeLoadedSettings(raw: Partial<StoredSettings>, base: StoredSettings): StoredSettings {
  const validAccent = raw.accent === 'custom' || ACCENTS.some((a) => a.id === raw.accent);
  const ed = (raw.editor ?? {}) as Partial<EditorPrefs>;
  const imp = (raw.importDefaults ?? {}) as Partial<ImportDefaultsPrefs>;
  const aud = (raw.audio ?? {}) as Partial<AudioPrefs>;
  const dbg = (raw.debug ?? {}) as Partial<DebugPrefs>;
  const sc = (raw.shortcuts ?? {}) as Partial<Record<EditorShortcutId, string>>;
  const sanitizedShortcuts = { ...base.shortcuts };
  (Object.keys(DEFAULT_EDITOR_SHORTCUTS) as EditorShortcutId[]).forEach((k) => {
    if (typeof sc[k] === 'string' && sc[k]!.trim()) sanitizedShortcuts[k] = sc[k]!.trim();
  });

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
    editor: {
      autoSaveMinutes: clampNum(ed.autoSaveMinutes, 0, 60, base.editor.autoSaveMinutes),
      saveOnPlay: typeof ed.saveOnPlay === 'boolean' ? ed.saveOnPlay : base.editor.saveOnPlay,
      confirmOnExit: typeof ed.confirmOnExit === 'boolean' ? ed.confirmOnExit : base.editor.confirmOnExit,
      cameraFov: clampNum(ed.cameraFov, 25, 110, base.editor.cameraFov),
      cameraSpeed: clampNum(ed.cameraSpeed, 0.2, 5, base.editor.cameraSpeed),
      defaultGridVisible: typeof ed.defaultGridVisible === 'boolean' ? ed.defaultGridVisible : base.editor.defaultGridVisible,
      gizmoSnapStep: clampNum(ed.gizmoSnapStep, 0.01, 10, base.editor.gizmoSnapStep),
      uiScale: clampNum(ed.uiScale, 0.85, 1.25, base.editor.uiScale),
      preserveOriginalFolders: typeof ed.preserveOriginalFolders === 'boolean'
        ? ed.preserveOriginalFolders
        : base.editor.preserveOriginalFolders,
    },
    importDefaults: {
      unitScale: clampNum(imp.unitScale, 0.001, 100, base.importDefaults.unitScale),
      autoNormalizeScale: typeof imp.autoNormalizeScale === 'boolean'
        ? imp.autoNormalizeScale
        : base.importDefaults.autoNormalizeScale,
      centerOrigin: typeof imp.centerOrigin === 'boolean' ? imp.centerOrigin : base.importDefaults.centerOrigin,
      placeOnFloor: typeof imp.placeOnFloor === 'boolean' ? imp.placeOnFloor : base.importDefaults.placeOnFloor,
      importAnimations: typeof imp.importAnimations === 'boolean' ? imp.importAnimations : base.importDefaults.importAnimations,
      doubleSidedMaterials: typeof imp.doubleSidedMaterials === 'boolean'
        ? imp.doubleSidedMaterials
        : base.importDefaults.doubleSidedMaterials,
      animSamplingFps: clampNum(imp.animSamplingFps, 12, 120, base.importDefaults.animSamplingFps),
    },
    audio: {
      uiSounds: typeof aud.uiSounds === 'boolean' ? aud.uiSounds : base.audio.uiSounds,
      masterVolume: clampNum(aud.masterVolume, 0, 2, base.audio.masterVolume),
      musicVolume: clampNum(aud.musicVolume, 0, 2, base.audio.musicVolume),
      sfxVolume: clampNum(aud.sfxVolume, 0, 2, base.audio.sfxVolume),
      dialogueVolume: clampNum(aud.dialogueVolume, 0, 2, base.audio.dialogueVolume),
      muted: typeof aud.muted === 'boolean' ? aud.muted : base.audio.muted,
    },
    debug: {
      showStats: typeof dbg.showStats === 'boolean' ? dbg.showStats : base.debug.showStats,
      showPhysicsColliders: typeof dbg.showPhysicsColliders === 'boolean' ? dbg.showPhysicsColliders : base.debug.showPhysicsColliders,
      showPlaySkeleton: typeof dbg.showPlaySkeleton === 'boolean' ? dbg.showPlaySkeleton : base.debug.showPlaySkeleton,
      verboseLogs: typeof dbg.verboseLogs === 'boolean' ? dbg.verboseLogs : base.debug.verboseLogs,
    },
    shortcuts: sanitizedShortcuts,
    defaultInputMap: Array.isArray(raw.defaultInputMap) && raw.defaultInputMap.length > 0
      ? raw.defaultInputMap
      : base.defaultInputMap,
  };
}

function readSettings(): StoredSettings {
  const fallbackLang = detectInitialLanguage();
  const base = { ...DEFAULT_SETTINGS, language: fallbackLang };
  try {
    const rawV2 = localStorage.getItem(STORAGE_KEY_V2);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as Partial<StoredSettings>;
      return sanitizeLoadedSettings(parsed, base);
    }
    const rawV1 = localStorage.getItem(STORAGE_KEY_V1);
    if (rawV1) {
      const parsed = JSON.parse(rawV1) as Partial<StoredSettings>;
      const migrated = sanitizeLoadedSettings({ ...parsed, accent: DEFAULT_SETTINGS.accent }, base);
      try { localStorage.setItem(STORAGE_KEY_V2, JSON.stringify(migrated)); } catch { /* ignore */ }
      return migrated;
    }
    return base;
  } catch {
    return base;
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

  const scale = clampNum(settings.editor?.uiScale, 0.85, 1.25, 1);
  root.style.setProperty('--ui-scale', String(scale));
  root.style.fontSize = `${Math.round(scale * 16 * 100) / 100}px`;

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

  // Live audio sync
  if (settings.audio) {
    audioEngine.setMasterVolume(settings.audio.masterVolume);
    audioEngine.setMasterMuted(settings.audio.muted);
    audioEngine.setBusVolume('music', settings.audio.musicVolume);
    audioEngine.setBusVolume('sfx', settings.audio.sfxVolume);
    audioEngine.setBusVolume('dialogue', settings.audio.dialogueVolume);
    cinematicAudio.setMuted(!settings.audio.uiSounds || settings.audio.muted);
  }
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
  updateEditorPrefs: (patch: Partial<EditorPrefs>) => void;
  updateImportDefaults: (patch: Partial<ImportDefaultsPrefs>) => void;
  updateAudioPrefs: (patch: Partial<AudioPrefs>) => void;
  updateDebugPrefs: (patch: Partial<DebugPrefs>) => void;
  setShortcut: (id: EditorShortcutId, combo: string) => void;
  resetShortcuts: () => void;
  setDefaultInputMap: (actions: InputActionMapEntry[]) => void;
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
    editor: s.editor,
    importDefaults: s.importDefaults,
    audio: s.audio,
    debug: s.debug,
    shortcuts: s.shortcuts,
    defaultInputMap: s.defaultInputMap,
  };
}

let settingsSyncTimer: number | null = null;

async function pushSettingsToDiskNow(stored: StoredSettings): Promise<void> {
  const { saveDiskSettings } = await import('../storage/orviaFsClient');
  await saveDiskSettings(stored as unknown as Record<string, unknown>);
}

function scheduleSettingsDiskSync(stored: StoredSettings): void {
  if (typeof window === 'undefined') return;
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
      editor: next.editor,
      importDefaults: next.importDefaults,
      audio: next.audio,
      debug: next.debug,
      shortcuts: next.shortcuts,
      defaultInputMap: next.defaultInputMap,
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
    updateEditorPrefs: (patch) => update({ editor: { ...get().editor, ...patch } }),
    updateImportDefaults: (patch) => update({ importDefaults: { ...get().importDefaults, ...patch } }),
    updateAudioPrefs: (patch) => update({ audio: { ...get().audio, ...patch } }),
    updateDebugPrefs: (patch) => update({ debug: { ...get().debug, ...patch } }),
    setShortcut: (id, combo) => update({ shortcuts: { ...get().shortcuts, [id]: combo } }),
    resetShortcuts: () => update({ shortcuts: { ...DEFAULT_EDITOR_SHORTCUTS } }),
    setDefaultInputMap: (defaultInputMap) => update({ defaultInputMap }),
    reset: () => update({
      ...DEFAULT_SETTINGS,
      language: detectInitialLanguage(),
      defaultInputMap: cloneDefaultInputMap(),
      shortcuts: { ...DEFAULT_EDITOR_SHORTCUTS },
    }),
  };
});

if (typeof window !== 'undefined') {
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    const state = useSettings.getState();
    if (state.theme === 'system') applySettings(state);
  });

  // Hydrate persisted engine settings from disk once on startup (if available)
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
