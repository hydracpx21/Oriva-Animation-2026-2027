import { create } from 'zustand';
import { isSupportedLanguage, normalizeLanguage, type LanguageCode, type TKey } from '../i18n';
import { audioEngine } from '../engine/audio/audioEngine';
import { cinematicAudio } from '../audio/cinematicAudio';
import { DEFAULT_INPUT_MAP } from '../engine/input/inputMap';
import type { InputActionMapEntry } from '../types';
import { isMobileDevice, setMobileControlsEnabled } from '../lib/uiMode';
import {
  DEFAULT_PERFORMANCE_PREFS,
  PERFORMANCE_PRESETS,
  detectDeviceCapabilities,
  type ConcretePerformanceProfileId,
  type PerformancePrefs,
  type PerformanceProfileId,
} from '../engine/core/performanceOptimizer';
import { engineSystems, profileIdToQualityTier } from '../engine/systems/SystemRegistry';

export type { PerformancePrefs, PerformanceProfileId, ConcretePerformanceProfileId };

export type ThemeId = 'dark' | 'midnight' | 'graphite' | 'light' | 'system';
export type Density = 'comfortable' | 'compact';
export type EngineVersionId = '2026.1.0-lts';

export type SettingsTab =
  | 'editor'
  | 'interface'
  | 'theme'
  | 'display'
  | 'scriptEditor'
  | 'shortcuts'
  | 'inputMap'
  | 'rendering'
  | 'performance'
  | 'physics'
  | 'audio'
  | 'resources'
  | 'import'
  | 'network'
  | 'exportPrefs'
  | 'debug'
  | 'system';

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
  confirmDeleteObject: boolean;
  undoLimit: number;
  cameraFov: number;
  cameraNear: number;
  cameraFar: number;
  cameraSpeed: number;
  orbitDamping: number;
  invertZoom: boolean;
  defaultGridVisible: boolean;
  gizmoSnapStep: number;
  snapAngleDeg: number;
  scaleSnapStep: number;
  uiScale: number;
  autoOpenAnimDock: boolean;
  preserveOriginalFolders: boolean;
}

export interface InterfacePrefs {
  showTooltips: boolean;
  showDockLabels: boolean;
  defaultBottomTab: 'console' | 'profiler' | 'audio' | 'anim' | 'shader';
  monoFontSize: number;
  touchFriendlyControls: boolean;
}

export interface ThemePrefs {
  viewportBgOverride: boolean;
  viewportBgColor: string;
  gridOpacity: number;
  highContrastBorders: boolean;
}

export interface DisplayPrefs {
  stretchMode: 'canvas_items' | 'viewport' | 'disabled';
  stretchAspect: 'keep' | 'keep_width' | 'keep_height' | 'expand' | 'ignore';
  baseWidth: number;
  baseHeight: number;
  defaultOrientation: 'landscape' | 'portrait' | 'sensor';
  allowHighDpi: boolean;
  startFullscreen: boolean;
  mobileControlsEnabled: boolean;
}

export interface ScriptEditorPrefs {
  fontSize: number;
  tabSize: 2 | 4;
  useSpaces: boolean;
  lineNumbers: boolean;
  wordWrap: boolean;
  highlightCurrentLine: boolean;
  autoCloseBrackets: boolean;
  autocompleteEnabled: boolean;
  liveDiagnostics: boolean;
  autoReloadOnSave: boolean;
}

export interface RenderingPrefs {
  rendererBackend: 'forward_plus' | 'mobile' | 'compatibility';
  gpuPowerPreference: 'default' | 'high-performance' | 'low-power';
  hardwareMsaa: 'off' | '2x' | '4x' | '8x';
  preserveDrawingBuffer: boolean;
  quality: 'rascunho' | 'boa' | 'final';
  maxDpr: number;
  resolutionScale: number;
  shadowsEnabled: boolean;
  shadowType: 'pcf_soft' | 'pcf' | 'basic';
  shadowMapSize: 512 | 1024 | 2048 | 4096;
  shadowAutoUpdate: boolean;
  shadowBias: number;
  shadowNormalBias: number;
  shadowDistance: number;
  toneMapping: 'aces' | 'agx' | 'linear' | 'reinhard';
  exposure: number;
  outputColorSpace: 'srgb' | 'srgb-linear';
  ambientIntensityScale: number;
  environmentIntensity: number;
  fogEnabled: boolean;
  bloomEnabled: boolean;
  bloomStrength: number;
  bloomThreshold: number;
  fxaaEnabled: boolean;
  aaMode: 'off' | 'fxaa' | 'smaa';
  ssaoEnabled: boolean;
  ssaoIntensity: number;
  frustumCulling: boolean;
  pauseWhenUnfocused: boolean;
  lowPowerMobileMode: boolean;
  targetFps: 0 | 30 | 60 | 90 | 120;
}

export const DEFAULT_COLLISION_LAYERS = [
  'Mundo / Terreno',
  'Jogador',
  'Inimigos / IA',
  'Projéteis',
  'Gatilhos / Áreas',
  'Objetos Dinâmicos',
  'Veículos',
  'Camada 8',
];

export interface PhysicsPrefs {
  enabled: boolean;
  gravity: number;
  groundY: number;
  fixedHz: number;
  substeps: number;
  restitution: number;
  friction: number;
  sleepThreshold: number;
  maxContactPairs: number;
  showCollisionShapesOnPlay: boolean;
  autoGenerateColliders: boolean;
  collisionLayers: string[];
}

export interface ResourcesPrefs {
  autoPruneOnSave: boolean;
  maxTextureSize: 512 | 1024 | 2048 | 4096;
  textureFilter: 'linear' | 'nearest';
  textureAnisotropy: 1 | 2 | 4 | 8 | 16;
}

export interface ImportDefaultsPrefs {
  unitScale: number;
  autoNormalizeScale: boolean;
  centerOrigin: boolean;
  placeOnFloor: boolean;
  importAnimations: boolean;
  autoBindCharacterStates: boolean;
  doubleSidedMaterials: boolean;
  animSamplingFps: number;
  generateColliders: boolean;
  maxTextureSize: 0 | 512 | 1024 | 2048 | 4096;
  textureFilter: 'linear' | 'nearest';
}

export interface AudioPrefs {
  uiSounds: boolean;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  dialogueVolume: number;
  muted: boolean;
  distanceModel: 'linear' | 'inverse' | 'exponential';
  maxPolyphony: number;
  spatialPanningStrength: number;
}

export interface NetworkPrefs {
  requestTimeoutMs: number;
  autoReconnectCollab: boolean;
  offlineMode: boolean;
  collabServerUrl: string;
}

export interface ExportPrefs {
  defaultPlatform: 'web' | 'android' | 'windows' | 'linux' | 'macos' | 'ios';
  minifyExports: boolean;
  includeDebugSymbols: boolean;
  bundleOfflinePrismScript: boolean;
  compressAssets: boolean;
}

export interface DebugPrefs {
  showStats: boolean;
  showFrameGraph: boolean;
  showPhysicsColliders: boolean;
  showPlaySkeleton: boolean;
  showAxes: boolean;
  showWireframeOverlay: boolean;
  showSafeAreaGuides: boolean;
  breakOnScriptError: boolean;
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
  | 'toggleGrid'
  | 'toggleColliders'
  | 'toggleFullscreen'
  | 'openSettings'
  | 'openInputMap';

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
  toggleGrid: 'Shift+G',
  toggleColliders: 'Shift+C',
  toggleFullscreen: 'F11',
  openSettings: 'Ctrl+,',
  openInputMap: 'Ctrl+Shift+I',
};

export const EDITOR_SHORTCUT_LABELS: Record<EditorShortcutId, { label: string; category: string }> = {
  save: { label: 'Salvar Projeto', category: 'Arquivo' },
  saveAll: { label: 'Salvar Tudo (Projeto e Configs)', category: 'Arquivo' },
  openSettings: { label: 'Abrir Configurações do Editor', category: 'Editor' },
  openInputMap: { label: 'Abrir Input Map (Controles)', category: 'Editor' },
  toggleFullscreen: { label: 'Alternar Tela Cheia', category: 'Editor' },
  undo: { label: 'Desfazer', category: 'Edição' },
  redo: { label: 'Refazer', category: 'Edição' },
  duplicate: { label: 'Duplicar Seleção', category: 'Edição' },
  toggleEditMode: { label: 'Alternar Modo Objeto / Edição', category: 'Viewport' },
  focusSelection: { label: 'Focar Câmera na Seleção', category: 'Viewport' },
  toggleGrid: { label: 'Mostrar / Ocultar Grade', category: 'Viewport' },
  toggleColliders: { label: 'Mostrar / Ocultar Colisores', category: 'Viewport' },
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
  if (mainKey === ',') return e.key === ',' || e.code === 'Comma';
  return e.key.toLowerCase() === mainKey || e.code.toLowerCase() === mainKey;
}

const DEFAULT_EDITOR_PREFS: EditorPrefs = {
  autoSaveMinutes: 5,
  saveOnPlay: false,
  confirmOnExit: true,
  confirmDeleteObject: false,
  undoLimit: 60,
  cameraFov: 45,
  cameraNear: 0.05,
  cameraFar: 5000,
  cameraSpeed: 1.0,
  orbitDamping: 0.09,
  invertZoom: false,
  defaultGridVisible: true,
  gizmoSnapStep: 0.25,
  snapAngleDeg: 15,
  scaleSnapStep: 0.1,
  uiScale: 1.0,
  autoOpenAnimDock: true,
  preserveOriginalFolders: true,
};

const DEFAULT_INTERFACE_PREFS: InterfacePrefs = {
  showTooltips: true,
  showDockLabels: true,
  defaultBottomTab: 'anim',
  monoFontSize: 11.5,
  touchFriendlyControls: false,
};

const DEFAULT_THEME_PREFS: ThemePrefs = {
  viewportBgOverride: false,
  viewportBgColor: '#1b1f27',
  gridOpacity: 0.85,
  highContrastBorders: false,
};

const DEFAULT_DISPLAY_PREFS: DisplayPrefs = {
  stretchMode: 'canvas_items',
  stretchAspect: 'keep',
  baseWidth: 1280,
  baseHeight: 720,
  defaultOrientation: 'landscape',
  allowHighDpi: true,
  startFullscreen: false,
  mobileControlsEnabled: false,
};

const DEFAULT_SCRIPT_EDITOR_PREFS: ScriptEditorPrefs = {
  fontSize: 12.5,
  tabSize: 2,
  useSpaces: true,
  lineNumbers: true,
  wordWrap: false,
  highlightCurrentLine: true,
  autoCloseBrackets: true,
  autocompleteEnabled: true,
  liveDiagnostics: true,
  autoReloadOnSave: true,
};

const DEFAULT_RENDERING_PREFS: RenderingPrefs = {
  rendererBackend: 'forward_plus',
  gpuPowerPreference: 'high-performance',
  hardwareMsaa: '2x',
  preserveDrawingBuffer: true,
  quality: 'boa',
  maxDpr: 2,
  resolutionScale: 1.0,
  shadowsEnabled: true,
  shadowType: 'pcf_soft',
  shadowMapSize: 2048,
  shadowAutoUpdate: true,
  shadowBias: -0.0005,
  shadowNormalBias: 0.02,
  shadowDistance: 40,
  toneMapping: 'aces',
  exposure: 1.08,
  outputColorSpace: 'srgb',
  ambientIntensityScale: 1.0,
  environmentIntensity: 0.8,
  fogEnabled: true,
  bloomEnabled: true,
  bloomStrength: 0.22,
  bloomThreshold: 0.85,
  fxaaEnabled: true,
  aaMode: 'fxaa',
  ssaoEnabled: false,
  ssaoIntensity: 0.55,
  frustumCulling: true,
  pauseWhenUnfocused: false,
  lowPowerMobileMode: true,
  targetFps: 60,
};

const DEFAULT_PHYSICS_PREFS: PhysicsPrefs = {
  enabled: true,
  gravity: 9.81,
  groundY: 0,
  fixedHz: 60,
  substeps: 2,
  restitution: 0.25,
  friction: 0.72,
  sleepThreshold: 0.05,
  maxContactPairs: 256,
  showCollisionShapesOnPlay: false,
  autoGenerateColliders: false,
  collisionLayers: [...DEFAULT_COLLISION_LAYERS],
};

const DEFAULT_RESOURCES_PREFS: ResourcesPrefs = {
  autoPruneOnSave: false,
  maxTextureSize: 2048,
  textureFilter: 'linear',
  textureAnisotropy: 4,
};

const DEFAULT_IMPORT_PREFS: ImportDefaultsPrefs = {
  unitScale: 1,
  autoNormalizeScale: true,
  centerOrigin: true,
  placeOnFloor: false,
  importAnimations: true,
  autoBindCharacterStates: true,
  doubleSidedMaterials: false,
  animSamplingFps: 30,
  generateColliders: false,
  maxTextureSize: 0,
  textureFilter: 'linear',
};

const DEFAULT_AUDIO_PREFS: AudioPrefs = {
  uiSounds: !cinematicAudio.isMuted,
  masterVolume: 1.0,
  musicVolume: 0.85,
  sfxVolume: 1.0,
  dialogueVolume: 1.0,
  muted: false,
  distanceModel: 'inverse',
  maxPolyphony: 32,
  spatialPanningStrength: 1.0,
};

const DEFAULT_NETWORK_PREFS: NetworkPrefs = {
  requestTimeoutMs: 10000,
  autoReconnectCollab: true,
  offlineMode: false,
  collabServerUrl: '',
};

const DEFAULT_EXPORT_PREFS: ExportPrefs = {
  defaultPlatform: 'web',
  minifyExports: true,
  includeDebugSymbols: false,
  bundleOfflinePrismScript: true,
  compressAssets: true,
};

const DEFAULT_DEBUG_PREFS: DebugPrefs = {
  showStats: false,
  showFrameGraph: false,
  showPhysicsColliders: false,
  showPlaySkeleton: false,
  showAxes: true,
  showWireframeOverlay: false,
  showSafeAreaGuides: false,
  breakOnScriptError: false,
  verboseLogs: false,
};

const STORAGE_KEY_V2 = 'over_studio_settings_v2';
const STORAGE_KEY_V1 = 'over_studio_settings_v1';
const LEGACY_INPUT_MAP_NAMES = new Set(DEFAULT_INPUT_MAP.map((a) => a.name));

function isExactLegacyDefaultInputMap(list: unknown): boolean {
  if (!Array.isArray(list) || list.length !== LEGACY_INPUT_MAP_NAMES.size) return false;
  return list.every((item) => item && typeof item === 'object' && LEGACY_INPUT_MAP_NAMES.has((item as { name?: string }).name ?? ''));
}

export interface StoredSettings {
  engineVersion: EngineVersionId;
  theme: ThemeId;
  accent: string;
  customColor: string;
  density: Density;
  language: LanguageCode;
  reduceMotion: boolean;
  editor: EditorPrefs;
  interfacePrefs: InterfacePrefs;
  themePrefs: ThemePrefs;
  display: DisplayPrefs;
  scriptEditor: ScriptEditorPrefs;
  rendering: RenderingPrefs;
  performance: PerformancePrefs;
  physics: PhysicsPrefs;
  resources: ResourcesPrefs;
  importDefaults: ImportDefaultsPrefs;
  audio: AudioPrefs;
  network: NetworkPrefs;
  exportPrefs: ExportPrefs;
  debug: DebugPrefs;
  shortcuts: Record<EditorShortcutId, string>;
  defaultInputMap: InputActionMapEntry[];
  inputMapEmptyMigrated?: boolean;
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
  interfacePrefs: DEFAULT_INTERFACE_PREFS,
  themePrefs: DEFAULT_THEME_PREFS,
  display: DEFAULT_DISPLAY_PREFS,
  scriptEditor: DEFAULT_SCRIPT_EDITOR_PREFS,
  rendering: DEFAULT_RENDERING_PREFS,
  performance: DEFAULT_PERFORMANCE_PREFS,
  physics: DEFAULT_PHYSICS_PREFS,
  resources: DEFAULT_RESOURCES_PREFS,
  importDefaults: DEFAULT_IMPORT_PREFS,
  audio: DEFAULT_AUDIO_PREFS,
  network: DEFAULT_NETWORK_PREFS,
  exportPrefs: DEFAULT_EXPORT_PREFS,
  debug: DEFAULT_DEBUG_PREFS,
  shortcuts: DEFAULT_EDITOR_SHORTCUTS,
  defaultInputMap: [],
  inputMapEmptyMigrated: true,
};

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeLoadedSettings(raw: Partial<StoredSettings>, base: StoredSettings): StoredSettings {
  const validAccent = raw.accent === 'custom' || ACCENTS.some((a) => a.id === raw.accent);
  const ed = (raw.editor ?? {}) as Partial<EditorPrefs>;
  const ui = (raw.interfacePrefs ?? {}) as Partial<InterfacePrefs>;
  const th = (raw.themePrefs ?? {}) as Partial<ThemePrefs>;
  const disp = (raw.display ?? {}) as Partial<DisplayPrefs>;
  const sed = (raw.scriptEditor ?? {}) as Partial<ScriptEditorPrefs>;
  const ren = (raw.rendering ?? {}) as Partial<RenderingPrefs>;
  const perf = (raw.performance ?? {}) as Partial<PerformancePrefs>;
  const phy = (raw.physics ?? {}) as Partial<PhysicsPrefs>;
  const res = (raw.resources ?? {}) as Partial<ResourcesPrefs>;
  const imp = (raw.importDefaults ?? {}) as Partial<ImportDefaultsPrefs>;
  const aud = (raw.audio ?? {}) as Partial<AudioPrefs>;
  const net = (raw.network ?? {}) as Partial<NetworkPrefs>;
  const exp = (raw.exportPrefs ?? {}) as Partial<ExportPrefs>;
  const dbg = (raw.debug ?? {}) as Partial<DebugPrefs>;
  const sc = (raw.shortcuts ?? {}) as Partial<Record<EditorShortcutId, string>>;
  const sanitizedShortcuts = { ...base.shortcuts };
  (Object.keys(DEFAULT_EDITOR_SHORTCUTS) as EditorShortcutId[]).forEach((k) => {
    if (typeof sc[k] === 'string' && sc[k]!.trim()) sanitizedShortcuts[k] = sc[k]!.trim();
  });

  const validShadowSizes = [512, 1024, 2048, 4096];
  const validTexSizes = [0, 512, 1024, 2048, 4096];
  const validFps = [0, 30, 60, 90, 120];
  const validAniso = [1, 2, 4, 8, 16];
  const layers = Array.isArray(phy.collisionLayers) && phy.collisionLayers.length === 8
    ? phy.collisionLayers.map((l, i) => (typeof l === 'string' && l.trim() ? l.trim().slice(0, 28) : DEFAULT_COLLISION_LAYERS[i]))
    : [...base.physics.collisionLayers];

  const resolvedInputMap = !raw.inputMapEmptyMigrated && isExactLegacyDefaultInputMap(raw.defaultInputMap)
    ? []
    : Array.isArray(raw.defaultInputMap)
      ? raw.defaultInputMap
      : [];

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
      confirmDeleteObject: typeof ed.confirmDeleteObject === 'boolean' ? ed.confirmDeleteObject : base.editor.confirmDeleteObject,
      undoLimit: Math.round(clampNum(ed.undoLimit, 10, 200, base.editor.undoLimit)),
      cameraFov: clampNum(ed.cameraFov, 25, 110, base.editor.cameraFov),
      cameraNear: clampNum(ed.cameraNear, 0.01, 2, base.editor.cameraNear),
      cameraFar: clampNum(ed.cameraFar, 50, 10000, base.editor.cameraFar),
      cameraSpeed: clampNum(ed.cameraSpeed, 0.2, 5, base.editor.cameraSpeed),
      orbitDamping: clampNum(ed.orbitDamping, 0.01, 0.4, base.editor.orbitDamping),
      invertZoom: typeof ed.invertZoom === 'boolean' ? ed.invertZoom : base.editor.invertZoom,
      defaultGridVisible: typeof ed.defaultGridVisible === 'boolean' ? ed.defaultGridVisible : base.editor.defaultGridVisible,
      gizmoSnapStep: clampNum(ed.gizmoSnapStep, 0.01, 10, base.editor.gizmoSnapStep),
      snapAngleDeg: clampNum(ed.snapAngleDeg, 1, 90, base.editor.snapAngleDeg),
      scaleSnapStep: clampNum(ed.scaleSnapStep, 0.01, 2, base.editor.scaleSnapStep),
      uiScale: clampNum(ed.uiScale, 0.85, 1.25, base.editor.uiScale),
      autoOpenAnimDock: typeof ed.autoOpenAnimDock === 'boolean' ? ed.autoOpenAnimDock : base.editor.autoOpenAnimDock,
      preserveOriginalFolders: typeof ed.preserveOriginalFolders === 'boolean'
        ? ed.preserveOriginalFolders
        : base.editor.preserveOriginalFolders,
    },
    interfacePrefs: {
      showTooltips: typeof ui.showTooltips === 'boolean' ? ui.showTooltips : base.interfacePrefs.showTooltips,
      showDockLabels: typeof ui.showDockLabels === 'boolean' ? ui.showDockLabels : base.interfacePrefs.showDockLabels,
      defaultBottomTab: ui.defaultBottomTab && ['console', 'profiler', 'audio', 'anim', 'shader'].includes(ui.defaultBottomTab)
        ? ui.defaultBottomTab
        : base.interfacePrefs.defaultBottomTab,
      monoFontSize: clampNum(ui.monoFontSize, 9.5, 16, base.interfacePrefs.monoFontSize),
      touchFriendlyControls: typeof ui.touchFriendlyControls === 'boolean'
        ? ui.touchFriendlyControls
        : base.interfacePrefs.touchFriendlyControls,
    },
    themePrefs: {
      viewportBgOverride: typeof th.viewportBgOverride === 'boolean' ? th.viewportBgOverride : base.themePrefs.viewportBgOverride,
      viewportBgColor: isValidHex(th.viewportBgColor) ? th.viewportBgColor : base.themePrefs.viewportBgColor,
      gridOpacity: clampNum(th.gridOpacity, 0, 1, base.themePrefs.gridOpacity),
      highContrastBorders: typeof th.highContrastBorders === 'boolean' ? th.highContrastBorders : base.themePrefs.highContrastBorders,
    },
    display: {
      stretchMode: disp.stretchMode && ['canvas_items', 'viewport', 'disabled'].includes(disp.stretchMode)
        ? disp.stretchMode
        : base.display.stretchMode,
      stretchAspect: disp.stretchAspect && ['keep', 'keep_width', 'keep_height', 'expand', 'ignore'].includes(disp.stretchAspect)
        ? disp.stretchAspect
        : base.display.stretchAspect,
      baseWidth: Math.round(clampNum(disp.baseWidth, 320, 7680, base.display.baseWidth)),
      baseHeight: Math.round(clampNum(disp.baseHeight, 240, 4320, base.display.baseHeight)),
      defaultOrientation: disp.defaultOrientation && ['landscape', 'portrait', 'sensor'].includes(disp.defaultOrientation)
        ? disp.defaultOrientation
        : base.display.defaultOrientation,
      allowHighDpi: typeof disp.allowHighDpi === 'boolean' ? disp.allowHighDpi : base.display.allowHighDpi,
      startFullscreen: typeof disp.startFullscreen === 'boolean' ? disp.startFullscreen : base.display.startFullscreen,
      mobileControlsEnabled: typeof disp.mobileControlsEnabled === 'boolean'
        ? disp.mobileControlsEnabled
        : base.display.mobileControlsEnabled,
    },
    scriptEditor: {
      fontSize: clampNum(sed.fontSize, 10, 22, base.scriptEditor.fontSize),
      tabSize: sed.tabSize === 4 ? 4 : 2,
      useSpaces: typeof sed.useSpaces === 'boolean' ? sed.useSpaces : base.scriptEditor.useSpaces,
      lineNumbers: typeof sed.lineNumbers === 'boolean' ? sed.lineNumbers : base.scriptEditor.lineNumbers,
      wordWrap: typeof sed.wordWrap === 'boolean' ? sed.wordWrap : base.scriptEditor.wordWrap,
      highlightCurrentLine: typeof sed.highlightCurrentLine === 'boolean' ? sed.highlightCurrentLine : base.scriptEditor.highlightCurrentLine,
      autoCloseBrackets: typeof sed.autoCloseBrackets === 'boolean' ? sed.autoCloseBrackets : base.scriptEditor.autoCloseBrackets,
      autocompleteEnabled: typeof sed.autocompleteEnabled === 'boolean' ? sed.autocompleteEnabled : base.scriptEditor.autocompleteEnabled,
      liveDiagnostics: typeof sed.liveDiagnostics === 'boolean' ? sed.liveDiagnostics : base.scriptEditor.liveDiagnostics,
      autoReloadOnSave: typeof sed.autoReloadOnSave === 'boolean' ? sed.autoReloadOnSave : base.scriptEditor.autoReloadOnSave,
    },
    rendering: {
      rendererBackend: ren.rendererBackend && ['forward_plus', 'mobile', 'compatibility'].includes(ren.rendererBackend)
        ? ren.rendererBackend
        : base.rendering.rendererBackend,
      gpuPowerPreference: ren.gpuPowerPreference && ['default', 'high-performance', 'low-power'].includes(ren.gpuPowerPreference)
        ? ren.gpuPowerPreference
        : base.rendering.gpuPowerPreference,
      hardwareMsaa: ren.hardwareMsaa && ['off', '2x', '4x', '8x'].includes(ren.hardwareMsaa)
        ? ren.hardwareMsaa
        : base.rendering.hardwareMsaa,
      preserveDrawingBuffer: typeof ren.preserveDrawingBuffer === 'boolean'
        ? ren.preserveDrawingBuffer
        : base.rendering.preserveDrawingBuffer,
      quality: ren.quality && ['rascunho', 'boa', 'final'].includes(ren.quality) ? ren.quality : base.rendering.quality,
      maxDpr: clampNum(ren.maxDpr, 0.5, 3, base.rendering.maxDpr),
      resolutionScale: clampNum(ren.resolutionScale, 0.5, 1, base.rendering.resolutionScale),
      shadowsEnabled: typeof ren.shadowsEnabled === 'boolean' ? ren.shadowsEnabled : base.rendering.shadowsEnabled,
      shadowType: ren.shadowType && ['pcf_soft', 'pcf', 'basic'].includes(ren.shadowType) ? ren.shadowType : base.rendering.shadowType,
      shadowMapSize: (validShadowSizes.includes(Number(ren.shadowMapSize)) ? Number(ren.shadowMapSize) : base.rendering.shadowMapSize) as RenderingPrefs['shadowMapSize'],
      shadowAutoUpdate: typeof ren.shadowAutoUpdate === 'boolean' ? ren.shadowAutoUpdate : base.rendering.shadowAutoUpdate,
      shadowBias: clampNum(ren.shadowBias, -0.01, 0.01, base.rendering.shadowBias),
      shadowNormalBias: clampNum(ren.shadowNormalBias, 0, 0.2, base.rendering.shadowNormalBias),
      shadowDistance: clampNum(ren.shadowDistance, 10, 200, base.rendering.shadowDistance),
      toneMapping: ren.toneMapping && ['aces', 'agx', 'linear', 'reinhard'].includes(ren.toneMapping) ? ren.toneMapping : base.rendering.toneMapping,
      exposure: clampNum(ren.exposure, 0.2, 3, base.rendering.exposure),
      outputColorSpace: ren.outputColorSpace === 'srgb-linear' ? 'srgb-linear' : 'srgb',
      ambientIntensityScale: clampNum(ren.ambientIntensityScale, 0.2, 2.5, base.rendering.ambientIntensityScale),
      environmentIntensity: clampNum(ren.environmentIntensity, 0, 3, base.rendering.environmentIntensity),
      fogEnabled: typeof ren.fogEnabled === 'boolean' ? ren.fogEnabled : base.rendering.fogEnabled,
      bloomEnabled: typeof ren.bloomEnabled === 'boolean' ? ren.bloomEnabled : base.rendering.bloomEnabled,
      bloomStrength: clampNum(ren.bloomStrength, 0, 2, base.rendering.bloomStrength),
      bloomThreshold: clampNum(ren.bloomThreshold, 0.1, 2, base.rendering.bloomThreshold),
      fxaaEnabled: typeof ren.fxaaEnabled === 'boolean' ? ren.fxaaEnabled : base.rendering.fxaaEnabled,
      aaMode: ren.aaMode && ['off', 'fxaa', 'smaa'].includes(ren.aaMode)
        ? ren.aaMode
        : (ren.fxaaEnabled === false ? 'off' : base.rendering.aaMode),
      ssaoEnabled: typeof ren.ssaoEnabled === 'boolean' ? ren.ssaoEnabled : base.rendering.ssaoEnabled,
      ssaoIntensity: clampNum(ren.ssaoIntensity, 0, 1.5, base.rendering.ssaoIntensity),
      frustumCulling: typeof ren.frustumCulling === 'boolean' ? ren.frustumCulling : base.rendering.frustumCulling,
      pauseWhenUnfocused: typeof ren.pauseWhenUnfocused === 'boolean' ? ren.pauseWhenUnfocused : base.rendering.pauseWhenUnfocused,
      lowPowerMobileMode: typeof ren.lowPowerMobileMode === 'boolean' ? ren.lowPowerMobileMode : base.rendering.lowPowerMobileMode,
      targetFps: (validFps.includes(Number(ren.targetFps)) ? Number(ren.targetFps) : base.rendering.targetFps) as RenderingPrefs['targetFps'],
    },
    performance: {
      profile: perf.profile && ['auto', 'ultra-low', 'eco', 'balanced', 'quality', 'custom'].includes(perf.profile)
        ? perf.profile
        : base.performance.profile,
      dynamicResolution: typeof perf.dynamicResolution === 'boolean' ? perf.dynamicResolution : base.performance.dynamicResolution,
      minResolutionScale: clampNum(perf.minResolutionScale, 0.5, 0.95, base.performance.minResolutionScale),
      adaptiveTargetFps: ([30, 45, 60].includes(Number(perf.adaptiveTargetFps)) ? Number(perf.adaptiveTargetFps) : base.performance.adaptiveTargetFps) as PerformancePrefs['adaptiveTargetFps'],
      ramBudgetMb: Math.round(clampNum(perf.ramBudgetMb, 128, 4096, base.performance.ramBudgetMb)),
      vramBudgetMb: Math.round(clampNum(perf.vramBudgetMb, 128, 4096, base.performance.vramBudgetMb)),
      autoMemoryCleanup: typeof perf.autoMemoryCleanup === 'boolean' ? perf.autoMemoryCleanup : base.performance.autoMemoryCleanup,
      cleanupIntervalSec: Math.round(clampNum(perf.cleanupIntervalSec, 10, 180, base.performance.cleanupIntervalSec)),
      textureStreaming: typeof perf.textureStreaming === 'boolean' ? perf.textureStreaming : base.performance.textureStreaming,
      generateMipmaps: typeof perf.generateMipmaps === 'boolean' ? perf.generateMipmaps : base.performance.generateMipmaps,
      lazyResourceLoading: typeof perf.lazyResourceLoading === 'boolean' ? perf.lazyResourceLoading : base.performance.lazyResourceLoading,
      distanceCullingEnabled: typeof perf.distanceCullingEnabled === 'boolean' ? perf.distanceCullingEnabled : base.performance.distanceCullingEnabled,
      maxDrawDistance: Math.round(clampNum(perf.maxDrawDistance, 20, 1000, base.performance.maxDrawDistance)),
      meshLodEnabled: typeof perf.meshLodEnabled === 'boolean' ? perf.meshLodEnabled : base.performance.meshLodEnabled,
      lodBias: clampNum(perf.lodBias, 0.4, 1.8, base.performance.lodBias),
      particleDensityScale: clampNum(perf.particleDensityScale, 0.25, 1.5, base.performance.particleDensityScale),
      transmissionEnabled: typeof perf.transmissionEnabled === 'boolean' ? perf.transmissionEnabled : base.performance.transmissionEnabled,
      skipOffscreenSims: typeof perf.skipOffscreenSims === 'boolean' ? perf.skipOffscreenSims : base.performance.skipOffscreenSims,
      reflectionProbeQuality: perf.reflectionProbeQuality && ['off', 'low', 'medium', 'high'].includes(perf.reflectionProbeQuality)
        ? perf.reflectionProbeQuality
        : base.performance.reflectionProbeQuality,
      disablePostMsaa: typeof perf.disablePostMsaa === 'boolean' ? perf.disablePostMsaa : base.performance.disablePostMsaa,
      physicsThrottleOnLowFps: typeof perf.physicsThrottleOnLowFps === 'boolean' ? perf.physicsThrottleOnLowFps : base.performance.physicsThrottleOnLowFps,
    },
    physics: {
      enabled: typeof phy.enabled === 'boolean' ? phy.enabled : base.physics.enabled,
      gravity: clampNum(phy.gravity, -40, 40, base.physics.gravity),
      groundY: clampNum(phy.groundY, -100, 100, base.physics.groundY),
      fixedHz: Math.round(clampNum(phy.fixedHz, 20, 240, base.physics.fixedHz)),
      substeps: Math.round(clampNum(phy.substeps, 1, 8, base.physics.substeps)),
      restitution: clampNum(phy.restitution, 0, 1, base.physics.restitution),
      friction: clampNum(phy.friction, 0, 1.5, base.physics.friction),
      sleepThreshold: clampNum(phy.sleepThreshold, 0.005, 1, base.physics.sleepThreshold),
      maxContactPairs: Math.round(clampNum(phy.maxContactPairs, 32, 2048, base.physics.maxContactPairs)),
      showCollisionShapesOnPlay: typeof phy.showCollisionShapesOnPlay === 'boolean' ? phy.showCollisionShapesOnPlay : base.physics.showCollisionShapesOnPlay,
      autoGenerateColliders: typeof phy.autoGenerateColliders === 'boolean' ? phy.autoGenerateColliders : base.physics.autoGenerateColliders,
      collisionLayers: layers,
    },
    resources: {
      autoPruneOnSave: typeof res.autoPruneOnSave === 'boolean' ? res.autoPruneOnSave : base.resources.autoPruneOnSave,
      maxTextureSize: ([512, 1024, 2048, 4096].includes(Number(res.maxTextureSize)) ? Number(res.maxTextureSize) : base.resources.maxTextureSize) as ResourcesPrefs['maxTextureSize'],
      textureFilter: res.textureFilter === 'nearest' ? 'nearest' : 'linear',
      textureAnisotropy: (validAniso.includes(Number(res.textureAnisotropy)) ? Number(res.textureAnisotropy) : base.resources.textureAnisotropy) as ResourcesPrefs['textureAnisotropy'],
    },
    importDefaults: {
      unitScale: clampNum(imp.unitScale, 0.0001, 10000, base.importDefaults.unitScale),
      autoNormalizeScale: typeof imp.autoNormalizeScale === 'boolean'
        ? imp.autoNormalizeScale
        : base.importDefaults.autoNormalizeScale,
      centerOrigin: typeof imp.centerOrigin === 'boolean' ? imp.centerOrigin : base.importDefaults.centerOrigin,
      placeOnFloor: typeof imp.placeOnFloor === 'boolean' ? imp.placeOnFloor : base.importDefaults.placeOnFloor,
      importAnimations: typeof imp.importAnimations === 'boolean' ? imp.importAnimations : base.importDefaults.importAnimations,
      autoBindCharacterStates: typeof imp.autoBindCharacterStates === 'boolean'
        ? imp.autoBindCharacterStates
        : base.importDefaults.autoBindCharacterStates,
      doubleSidedMaterials: typeof imp.doubleSidedMaterials === 'boolean'
        ? imp.doubleSidedMaterials
        : base.importDefaults.doubleSidedMaterials,
      animSamplingFps: clampNum(imp.animSamplingFps, 12, 120, base.importDefaults.animSamplingFps),
      generateColliders: typeof imp.generateColliders === 'boolean' ? imp.generateColliders : base.importDefaults.generateColliders,
      maxTextureSize: (validTexSizes.includes(Number(imp.maxTextureSize)) ? Number(imp.maxTextureSize) : base.importDefaults.maxTextureSize) as ImportDefaultsPrefs['maxTextureSize'],
      textureFilter: imp.textureFilter === 'nearest' ? 'nearest' : 'linear',
    },
    audio: {
      uiSounds: typeof aud.uiSounds === 'boolean' ? aud.uiSounds : base.audio.uiSounds,
      masterVolume: clampNum(aud.masterVolume, 0, 2, base.audio.masterVolume),
      musicVolume: clampNum(aud.musicVolume, 0, 2, base.audio.musicVolume),
      sfxVolume: clampNum(aud.sfxVolume, 0, 2, base.audio.sfxVolume),
      dialogueVolume: clampNum(aud.dialogueVolume, 0, 2, base.audio.dialogueVolume),
      muted: typeof aud.muted === 'boolean' ? aud.muted : base.audio.muted,
      distanceModel: aud.distanceModel && ['linear', 'inverse', 'exponential'].includes(aud.distanceModel)
        ? aud.distanceModel
        : base.audio.distanceModel,
      maxPolyphony: Math.round(clampNum(aud.maxPolyphony, 8, 128, base.audio.maxPolyphony)),
      spatialPanningStrength: clampNum(aud.spatialPanningStrength, 0, 2, base.audio.spatialPanningStrength),
    },
    network: {
      requestTimeoutMs: Math.round(clampNum(net.requestTimeoutMs, 2000, 30000, base.network.requestTimeoutMs)),
      autoReconnectCollab: typeof net.autoReconnectCollab === 'boolean' ? net.autoReconnectCollab : base.network.autoReconnectCollab,
      offlineMode: typeof net.offlineMode === 'boolean' ? net.offlineMode : base.network.offlineMode,
      collabServerUrl: typeof net.collabServerUrl === 'string' ? net.collabServerUrl.trim().slice(0, 240) : base.network.collabServerUrl,
    },
    exportPrefs: {
      defaultPlatform: exp.defaultPlatform && ['web', 'android', 'windows', 'linux', 'macos', 'ios'].includes(exp.defaultPlatform)
        ? exp.defaultPlatform
        : base.exportPrefs.defaultPlatform,
      minifyExports: typeof exp.minifyExports === 'boolean' ? exp.minifyExports : base.exportPrefs.minifyExports,
      includeDebugSymbols: typeof exp.includeDebugSymbols === 'boolean' ? exp.includeDebugSymbols : base.exportPrefs.includeDebugSymbols,
      bundleOfflinePrismScript: typeof exp.bundleOfflinePrismScript === 'boolean' ? exp.bundleOfflinePrismScript : base.exportPrefs.bundleOfflinePrismScript,
      compressAssets: typeof exp.compressAssets === 'boolean' ? exp.compressAssets : base.exportPrefs.compressAssets,
    },
    debug: {
      showStats: typeof dbg.showStats === 'boolean' ? dbg.showStats : base.debug.showStats,
      showFrameGraph: typeof dbg.showFrameGraph === 'boolean' ? dbg.showFrameGraph : base.debug.showFrameGraph,
      showPhysicsColliders: typeof dbg.showPhysicsColliders === 'boolean' ? dbg.showPhysicsColliders : base.debug.showPhysicsColliders,
      showPlaySkeleton: typeof dbg.showPlaySkeleton === 'boolean' ? dbg.showPlaySkeleton : base.debug.showPlaySkeleton,
      showAxes: typeof dbg.showAxes === 'boolean' ? dbg.showAxes : base.debug.showAxes,
      showWireframeOverlay: typeof dbg.showWireframeOverlay === 'boolean' ? dbg.showWireframeOverlay : base.debug.showWireframeOverlay,
      showSafeAreaGuides: typeof dbg.showSafeAreaGuides === 'boolean' ? dbg.showSafeAreaGuides : base.debug.showSafeAreaGuides,
      breakOnScriptError: typeof dbg.breakOnScriptError === 'boolean' ? dbg.breakOnScriptError : base.debug.breakOnScriptError,
      verboseLogs: typeof dbg.verboseLogs === 'boolean' ? dbg.verboseLogs : base.debug.verboseLogs,
    },
    shortcuts: sanitizedShortcuts,
    defaultInputMap: resolvedInputMap,
    inputMapEmptyMigrated: true,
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
  root.dataset.highContrast = settings.themePrefs?.highContrastBorders ? 'true' : 'false';
  root.dataset.hideDockLabels = settings.interfacePrefs?.showDockLabels === false ? 'true' : 'false';
  root.dataset.touchUi = (isMobileDevice() && settings.interfacePrefs?.touchFriendlyControls) ? 'true' : 'false';
  root.lang = settings.language;

  const scale = clampNum(settings.editor?.uiScale, 0.85, 1.25, 1);
  root.style.setProperty('--ui-scale', String(scale));
  root.style.setProperty('--mono-font-size', `${clampNum(settings.interfacePrefs?.monoFontSize, 9.5, 16, 11.5)}px`);
  root.style.setProperty('--ps-font-size', `${clampNum(settings.scriptEditor?.fontSize, 10, 22, 12.5)}px`);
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

  // Live quality tier & audio sync
  if (settings.performance?.profile) {
    engineSystems.setQualityTier(profileIdToQualityTier(settings.performance.profile));
  }
  if (settings.audio) {
    audioEngine.setMasterVolume(settings.audio.masterVolume);
    audioEngine.setMasterMuted(settings.audio.muted);
    audioEngine.setBusVolume('music', settings.audio.musicVolume);
    audioEngine.setBusVolume('sfx', settings.audio.sfxVolume);
    audioEngine.setBusVolume('dialogue', settings.audio.dialogueVolume);
    cinematicAudio.setMuted(!settings.audio.uiSounds || settings.audio.muted);
  }
  setMobileControlsEnabled(Boolean(settings.display?.mobileControlsEnabled));
}

interface SettingsState extends StoredSettings {
  open: boolean;
  activeTab: SettingsTab;
  setOpen: (open: boolean) => void;
  openToTab: (tab: SettingsTab) => void;
  setActiveTab: (tab: SettingsTab) => void;
  setEngineVersion: (version: EngineVersionId) => void;
  setTheme: (theme: ThemeId) => void;
  setAccent: (accent: string) => void;
  setCustomColor: (hex: string) => void;
  setDensity: (density: Density) => void;
  setLanguage: (language: LanguageCode) => void;
  setReduceMotion: (reduce: boolean) => void;
  updateEditorPrefs: (patch: Partial<EditorPrefs>) => void;
  updateInterfacePrefs: (patch: Partial<InterfacePrefs>) => void;
  updateThemePrefs: (patch: Partial<ThemePrefs>) => void;
  updateDisplayPrefs: (patch: Partial<DisplayPrefs>) => void;
  updateScriptEditorPrefs: (patch: Partial<ScriptEditorPrefs>) => void;
  updateRenderingPrefs: (patch: Partial<RenderingPrefs>) => void;
  updatePerformancePrefs: (patch: Partial<PerformancePrefs>) => void;
  applyPerformanceProfile: (profile: Exclude<PerformanceProfileId, 'custom'>) => void;
  updatePhysicsPrefs: (patch: Partial<PhysicsPrefs>) => void;
  updateResourcesPrefs: (patch: Partial<ResourcesPrefs>) => void;
  updateImportDefaults: (patch: Partial<ImportDefaultsPrefs>) => void;
  updateAudioPrefs: (patch: Partial<AudioPrefs>) => void;
  updateNetworkPrefs: (patch: Partial<NetworkPrefs>) => void;
  updateExportPrefs: (patch: Partial<ExportPrefs>) => void;
  updateDebugPrefs: (patch: Partial<DebugPrefs>) => void;
  setShortcut: (id: EditorShortcutId, combo: string) => void;
  resetShortcuts: () => void;
  setDefaultInputMap: (actions: InputActionMapEntry[]) => void;
  importSettingsJson: (raw: string) => boolean;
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
    interfacePrefs: s.interfacePrefs,
    themePrefs: s.themePrefs,
    display: s.display,
    scriptEditor: s.scriptEditor,
    rendering: s.rendering,
    performance: s.performance,
    physics: s.physics,
    resources: s.resources,
    importDefaults: s.importDefaults,
    audio: s.audio,
    network: s.network,
    exportPrefs: s.exportPrefs,
    debug: s.debug,
    shortcuts: s.shortcuts,
    defaultInputMap: s.defaultInputMap,
    inputMapEmptyMigrated: true,
  };
}

let settingsSyncTimer: number | null = null;

async function pushSettingsToDiskNow(stored: StoredSettings): Promise<void> {
  if (stored.network?.offlineMode) return;
  const { useAuthStore } = await import('../store/authStore');
  if (!useAuthStore.getState().user) return;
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

export async function hydrateSettingsFromServer(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const { useAuthStore } = await import('../store/authStore');
    if (!useAuthStore.getState().user) return false;
    const { fetchDiskSettings } = await import('../storage/orviaFsClient');
    const remote = await fetchDiskSettings<Partial<StoredSettings>>();
    if (!remote || Object.keys(remote).length === 0) return false;
    const current = getStoredSettingsSnapshot();
    const merged = sanitizeLoadedSettings({
      ...remote,
      editor: { ...current.editor, ...(remote.editor ?? {}) },
      network: { ...current.network, ...(remote.network ?? {}) },
    }, current);
    applySettings(merged);
    try { localStorage.setItem(STORAGE_KEY_V2, JSON.stringify(merged)); } catch { /* ignore */ }
    useSettings.setState(merged);
    return true;
  } catch {
    return false;
  }
}

export function exportSettingsJsonString(): string {
  return JSON.stringify(getStoredSettingsSnapshot(), null, 2);
}

export function getImportOptionsFromSettings() {
  const imp = useSettings.getState().importDefaults;
  return {
    unitScale: imp.unitScale,
    autoNormalizeScale: imp.autoNormalizeScale,
    centerOrigin: imp.centerOrigin,
    placeOnFloor: imp.placeOnFloor,
    importAnimations: imp.importAnimations,
    doubleSidedMaterials: imp.doubleSidedMaterials,
    animSamplingFps: imp.animSamplingFps,
    maxTextureSize: imp.maxTextureSize,
    textureFilter: imp.textureFilter,
    generateColliders: imp.generateColliders,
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
      editor: next.editor,
      interfacePrefs: next.interfacePrefs,
      themePrefs: next.themePrefs,
      display: next.display,
      scriptEditor: next.scriptEditor,
      rendering: next.rendering,
      performance: next.performance,
      physics: next.physics,
      resources: next.resources,
      importDefaults: next.importDefaults,
      audio: next.audio,
      network: next.network,
      exportPrefs: next.exportPrefs,
      debug: next.debug,
      shortcuts: next.shortcuts,
      defaultInputMap: next.defaultInputMap,
      inputMapEmptyMigrated: true,
    };
    applySettings(stored);
    try { localStorage.setItem(STORAGE_KEY_V2, JSON.stringify(stored)); } catch { /* ignore */ }
    scheduleSettingsDiskSync(stored);
    set(patch);
  };
  return {
    ...initial,
    open: false,
    activeTab: 'editor',
    setOpen: (open) => set({ open }),
    openToTab: (activeTab) => set({ activeTab, open: true }),
    setActiveTab: (activeTab) => set({ activeTab }),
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
    updateInterfacePrefs: (patch) => update({ interfacePrefs: { ...get().interfacePrefs, ...patch } }),
    updateThemePrefs: (patch) => update({ themePrefs: { ...get().themePrefs, ...patch } }),
    updateDisplayPrefs: (patch) => update({ display: { ...get().display, ...patch } }),
    updateScriptEditorPrefs: (patch) => update({ scriptEditor: { ...get().scriptEditor, ...patch } }),
    updateRenderingPrefs: (patch) => {
      const next = { ...get().rendering, ...patch };
      if (patch.aaMode !== undefined) {
        next.fxaaEnabled = patch.aaMode !== 'off';
      } else if (patch.fxaaEnabled !== undefined) {
        next.aaMode = patch.fxaaEnabled ? (next.aaMode === 'smaa' ? 'smaa' : 'fxaa') : 'off';
      }
      update({ rendering: next });
    },
    updatePerformancePrefs: (patch) => {
      const current = get().performance;
      const nextProfile: PerformanceProfileId = patch.profile ?? 'custom';
      update({ performance: { ...current, ...patch, profile: nextProfile } });
    },
    applyPerformanceProfile: (profile) => {
      const targetId: ConcretePerformanceProfileId = profile === 'auto'
        ? detectDeviceCapabilities().recommendedProfile
        : profile;
      const preset = PERFORMANCE_PRESETS[targetId];
      const cur = get();
      engineSystems.setQualityTier(profileIdToQualityTier(profile));
      update({
        performance: { ...preset.performance, profile },
        rendering: { ...cur.rendering, ...preset.rendering },
        resources: { ...cur.resources, ...preset.resources },
        physics: { ...cur.physics, ...preset.physics },
      });
    },
    updatePhysicsPrefs: (patch) => update({ physics: { ...get().physics, ...patch } }),
    updateResourcesPrefs: (patch) => update({ resources: { ...get().resources, ...patch } }),
    updateImportDefaults: (patch) => update({ importDefaults: { ...get().importDefaults, ...patch } }),
    updateAudioPrefs: (patch) => update({ audio: { ...get().audio, ...patch } }),
    updateNetworkPrefs: (patch) => update({ network: { ...get().network, ...patch } }),
    updateExportPrefs: (patch) => update({ exportPrefs: { ...get().exportPrefs, ...patch } }),
    updateDebugPrefs: (patch) => update({ debug: { ...get().debug, ...patch } }),
    setShortcut: (id, combo) => update({ shortcuts: { ...get().shortcuts, [id]: combo } }),
    resetShortcuts: () => update({ shortcuts: { ...DEFAULT_EDITOR_SHORTCUTS } }),
    setDefaultInputMap: (defaultInputMap) => update({ defaultInputMap, inputMapEmptyMigrated: true }),
    importSettingsJson: (raw) => {
      try {
        const parsed = JSON.parse(raw) as Partial<StoredSettings>;
        if (!parsed || typeof parsed !== 'object') return false;
        const sanitized = sanitizeLoadedSettings(parsed, getStoredSettingsSnapshot());
        update(sanitized);
        return true;
      } catch {
        return false;
      }
    },
    reset: () => update({
      ...DEFAULT_SETTINGS,
      language: detectInitialLanguage(),
      defaultInputMap: [],
      inputMapEmptyMigrated: true,
      shortcuts: { ...DEFAULT_EDITOR_SHORTCUTS },
    }),
  };
});

if (typeof window !== 'undefined') {
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    const state = useSettings.getState();
    if (state.theme === 'system') applySettings(state);
  });
}
