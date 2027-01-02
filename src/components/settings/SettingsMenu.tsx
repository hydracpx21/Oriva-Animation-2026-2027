import { useMemo, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { ColorField, Modal, SelectField, type SelectOption } from '../ui/controls';
import { ColorWheelPicker } from '../ui/ColorWheelPicker';
import { SoundToggle } from '../cinematic/SoundToggle';
import { InputMapTab } from './InputMapTab';
import { ShortcutsTab } from './ShortcutsTab';
import { PerformanceTab } from './PerformanceTab';
import {
  useSettings,
  ACCENTS,
  ENGINE_VERSIONS,
  exportSettingsJsonString,
  type Density,
  type SettingsTab,
  type ThemeId,
} from '../../settings/settingsStore';
import { useStudio } from '../../store/studioStore';
import { LANGUAGES, type LanguageCode } from '../../i18n';
import { useT } from '../../i18n/useT';
import { useAuthStore } from '../../store/authStore';
import { cinematicAudio } from '../../audio/cinematicAudio';
import { audioEngine } from '../../engine/audio/audioEngine';
import { openAboutLegal } from '../../data/aboutLegalDocs';
import { isMobileDevice, usePlatformInput } from '../../lib/uiMode';
import { getApiBase, getStoredApiBase, probeApiBase, setApiBase, type ApiProbeResult } from '../../lib/apiBase';

const THEMES: ThemeId[] = ['dark', 'midnight', 'graphite', 'light', 'system'];

const THEME_SWATCH: Record<ThemeId, [string, string, string]> = {
  dark: ['#07090d', '#0f131b', '#e2e8f0'],
  midnight: ['#040712', '#0a1122', '#5b9dff'],
  graphite: ['#0d0f12', '#1a1d22', '#aab4c4'],
  light: ['#eef2f8', '#ffffff', '#0b0e14'],
  system: ['#07090d', '#eef2f8', '#94a3b8'],
};

interface TabMeta {
  id: SettingsTab;
  label: string;
  group: string;
  icon: typeof PrismIcons.Palette;
  keywords: string;
}

interface GpuInfo {
  api: string;
  renderer: string;
  maxTextureSize: string;
  maxAnisotropy: string;
}

let cachedGpuInfo: GpuInfo | null = null;
function detectGpuInfo(): GpuInfo {
  if (cachedGpuInfo) return cachedGpuInfo;
  const fallback: GpuInfo = {
    api: 'Indisponível',
    renderer: 'Não detectado',
    maxTextureSize: '—',
    maxAnisotropy: '—',
  };
  if (typeof document === 'undefined') return fallback;
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') || c.getContext('webgl')) as WebGLRenderingContext | WebGL2RenderingContext | null;
    if (!gl) return fallback;
    const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    const dbgExt = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = dbgExt
      ? String(gl.getParameter(dbgExt.UNMASKED_RENDERER_WEBGL) || gl.getParameter(gl.RENDERER))
      : String(gl.getParameter(gl.RENDERER));
    const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const anisoExt = gl.getExtension('EXT_texture_filter_anisotropic');
    const maxAniso = anisoExt ? gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    cachedGpuInfo = {
      api: isWebGL2 ? 'WebGL 2.0' : 'WebGL 1.0',
      renderer,
      maxTextureSize: `${maxTex} px`,
      maxAnisotropy: `${maxAniso}x`,
    };
    return cachedGpuInfo;
  } catch {
    return fallback;
  }
}

const SETTINGS_TABS: TabMeta[] = [
  { id: 'editor', label: 'Editor', group: 'GERAL', icon: PrismIcons.Sliders, keywords: 'autosave salvamento undo desfazer camera fov near far zoom velocidade snap grade dock animacao' },
  { id: 'interface', label: 'Interface', group: 'GERAL', icon: PrismIcons.LayoutColumns, keywords: 'idioma language densidade fonte tooltips dock abas touch celular movimento reduzir' },
  { id: 'theme', label: 'Tema', group: 'GERAL', icon: PrismIcons.Palette, keywords: 'tema theme cor accent viewport fundo grade contraste' },
  { id: 'display', label: 'Tela / Janela', group: 'GERAL', icon: PrismIcons.Frame, keywords: 'tela janela display resolucao stretch aspect orientacao fullscreen hidpi' },
  { id: 'scriptEditor', label: 'PRISM Script (PS)', group: 'GERAL', icon: PrismIcons.FileCode, keywords: 'script prism ps codigo editor fonte tab linhas wrap autocomplete diagnostico reload' },
  { id: 'shortcuts', label: 'Atalhos', group: 'CONTROLES', icon: PrismIcons.Keyboard, keywords: 'atalhos shortcuts teclas teclado bind' },
  { id: 'inputMap', label: 'Input Map', group: 'CONTROLES', icon: PrismIcons.Compass, keywords: 'input map controle gamepad joystick teclado mouse acoes personagem movimento' },
  { id: 'rendering', label: 'Rendering', group: 'MOTOR', icon: PrismIcons.Layers3D, keywords: 'render rendering gpu webgl forward mobile compatibility msaa sombras shadow dpr resolucao tone mapping exposicao bloom fxaa smaa ssao oclusao antialiasing fps culling neblina iluminacao desempenho' },
  { id: 'performance', label: 'Otimização', group: 'MOTOR', icon: PrismIcons.Cpu, keywords: 'otimizacao desempenho performance ram vram memoria cpu gpu android celular fraco notebook perfil eco ultra leve streaming mipmap lazy culling distancia resolucao dinamica msaa limpeza' },
  { id: 'physics', label: 'Física', group: 'MOTOR', icon: PrismIcons.Bolt, keywords: 'fisica physics gravidade chao colisor camadas hz substeps atrito restituicao sleep contatos' },
  { id: 'audio', label: 'Áudio', group: 'MOTOR', icon: PrismIcons.Volume, keywords: 'audio som volume musica sfx dialogo mute distancia polifonia panning' },
  { id: 'resources', label: 'Recursos', group: 'PROJETO', icon: PrismIcons.Database, keywords: 'recursos resources limpar prune textura filtro anisotropia' },
  { id: 'import', label: 'Importação', group: 'PROJETO', icon: PrismIcons.Import, keywords: 'importacao import modelo glb fbx esqueleto animacao escala origem chao colisor textura' },
  { id: 'network', label: 'Rede', group: 'PROJETO', icon: PrismIcons.Globe, keywords: 'rede network timeout collab colaboracao offline servidor url' },
  { id: 'exportPrefs', label: 'Exportação', group: 'PROJETO', icon: PrismIcons.Export, keywords: 'export exportacao build minificar debug prismscript offline comprimir plataforma' },
  { id: 'debug', label: 'Depuração', group: 'PROJETO', icon: PrismIcons.Bug, keywords: 'debug depuracao fps stats grafico wireframe colisores esqueleto ossos eixos safe area logs' },
  { id: 'system', label: 'Sistema', group: 'SISTEMA', icon: PrismIcons.Display, keywords: 'sistema conta versao lts exportar importar json reset legal sobre sair' },
];

function ToggleRow({
  title,
  desc,
  checked,
  onChange,
}: {
  title: string;
  desc: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="settings-row">
      <div>
        <b>{title}</b>
        <span>{desc}</span>
      </div>
      <button
        type="button"
        className={`switch${checked ? ' on' : ''}`}
        aria-pressed={checked}
        aria-label={title}
        onClick={() => onChange(!checked)}
      />
    </div>
  );
}

function RangeRow({
  title,
  desc,
  value,
  min,
  max,
  step,
  suffix = '',
  onChange,
}: {
  title: string;
  desc: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onChange: (next: number) => void;
}) {
  const decimals = step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return (
    <div className="settings-row settings-range-row">
      <div>
        <b>{title}</b>
        <span>{desc}</span>
      </div>
      <div className="settings-range-ctrl">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <span className="settings-range-val">{value.toFixed(decimals)}{suffix}</span>
      </div>
    </div>
  );
}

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
  const project = useStudio((s) => s.project);
  const updatePhysics = useStudio((s) => s.updatePhysics);
  const updatePostProcessing = useStudio((s) => s.updatePostProcessing);
  const pruneUnusedResources = useStudio((s) => s.pruneUnusedResources);
  const mutateProject = useStudio((s) => s.mutate);

  const open = useSettings((s) => s.open);
  const setOpen = useSettings((s) => s.setOpen);
  const tab = useSettings((s) => s.activeTab);
  const setTab = useSettings((s) => s.setActiveTab);

  const [saved, setSaved] = useState(false);
  const [search, setSearch] = useState('');
  const [pruneMsg, setPruneMsg] = useState<string | null>(null);
  const [jsonStatus, setJsonStatus] = useState<string | null>(null);
  const [apiBaseValue, setApiBaseValue] = useState(() => getStoredApiBase());
  const [apiProbe, setApiProbe] = useState<ApiProbeResult | null>(null);
  const [apiBusy, setApiBusy] = useState(false);
  const importJsonRef = useRef<HTMLInputElement>(null);

  const engineVersion = useSettings((s) => s.engineVersion);
  const theme = useSettings((s) => s.theme);
  const accent = useSettings((s) => s.accent);
  const customColor = useSettings((s) => s.customColor);
  const density = useSettings((s) => s.density);
  const language = useSettings((s) => s.language);
  const reduceMotion = useSettings((s) => s.reduceMotion);
  const editor = useSettings((s) => s.editor);
  const interfacePrefs = useSettings((s) => s.interfacePrefs);
  const themePrefs = useSettings((s) => s.themePrefs);
  const display = useSettings((s) => s.display);
  const { showKeyboardCommands: showKbd } = usePlatformInput();
  const scriptEditor = useSettings((s) => s.scriptEditor);
  const rendering = useSettings((s) => s.rendering);
  const physics = useSettings((s) => s.physics);
  const resources = useSettings((s) => s.resources);
  const importDefaults = useSettings((s) => s.importDefaults);
  const audio = useSettings((s) => s.audio);
  const network = useSettings((s) => s.network);
  const exportPrefs = useSettings((s) => s.exportPrefs);
  const debug = useSettings((s) => s.debug);

  const setEngineVersion = useSettings((s) => s.setEngineVersion);
  const setTheme = useSettings((s) => s.setTheme);
  const setAccent = useSettings((s) => s.setAccent);
  const setCustomColor = useSettings((s) => s.setCustomColor);
  const setDensity = useSettings((s) => s.setDensity);
  const setLanguage = useSettings((s) => s.setLanguage);
  const setReduceMotion = useSettings((s) => s.setReduceMotion);
  const updateEditorPrefs = useSettings((s) => s.updateEditorPrefs);
  const updateInterfacePrefs = useSettings((s) => s.updateInterfacePrefs);
  const updateThemePrefs = useSettings((s) => s.updateThemePrefs);
  const updateDisplayPrefs = useSettings((s) => s.updateDisplayPrefs);
  const updateScriptEditorPrefs = useSettings((s) => s.updateScriptEditorPrefs);
  const updateRenderingPrefs = useSettings((s) => s.updateRenderingPrefs);
  const updatePhysicsPrefs = useSettings((s) => s.updatePhysicsPrefs);
  const updateResourcesPrefs = useSettings((s) => s.updateResourcesPrefs);
  const updateImportDefaults = useSettings((s) => s.updateImportDefaults);
  const updateAudioPrefs = useSettings((s) => s.updateAudioPrefs);
  const updateNetworkPrefs = useSettings((s) => s.updateNetworkPrefs);
  const updateExportPrefs = useSettings((s) => s.updateExportPrefs);
  const updateDebugPrefs = useSettings((s) => s.updateDebugPrefs);
  const importSettingsJson = useSettings((s) => s.importSettingsJson);
  const reset = useSettings((s) => s.reset);
  const gpuInfo = useMemo(() => (open ? detectGpuInfo() : null), [open]);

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
  const activeRelease = ENGINE_VERSIONS[0];

  const languageOptions: SelectOption[] = useMemo(
    () => LANGUAGES.map((item) => ({
      value: item.code,
      label: `${item.flag}  ${item.native}`,
      hint: `${item.region} · ${item.code.toUpperCase()}`,
    })),
    [],
  );

  const filteredTabs = useMemo(() => {
    const base = showKbd ? SETTINGS_TABS : SETTINGS_TABS.filter((item) => item.id !== 'shortcuts');
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q) ||
        item.keywords.includes(q),
    );
  }, [search, showKbd]);

  const effectiveTab: SettingsTab = filteredTabs.some((item) => item.id === tab)
    ? tab
    : (filteredTabs[0]?.id ?? tab);

  const groupedTabs = useMemo(() => {
    const groups = new Map<string, TabMeta[]>();
    for (const item of filteredTabs) {
      const list = groups.get(item.group) ?? [];
      list.push(item);
      groups.set(item.group, list);
    }
    return Array.from(groups.entries());
  }, [filteredTabs]);

  const applyRenderingToProject = () => {
    if (!project) return;
    updatePostProcessing({
      toneMapping: rendering.toneMapping,
      exposureBoost: rendering.exposure,
      bloomEnabled: rendering.bloomEnabled,
      bloomStrength: rendering.bloomStrength,
      bloomThreshold: rendering.bloomThreshold,
      fxaaEnabled: rendering.aaMode !== 'off',
      aaMode: rendering.aaMode,
      ssaoEnabled: rendering.ssaoEnabled,
      ssaoIntensity: rendering.ssaoIntensity,
    }, true);
    mutateProject('Aplicar qualidade de rendering ao projeto', (p) => {
      p.render.quality = rendering.quality;
    }, true);
    markSaved();
  };

  const applyPhysicsToProject = () => {
    if (!project) return;
    updatePhysics({
      enabled: physics.enabled,
      gravity: physics.gravity,
      groundY: physics.groundY,
      fixedHz: physics.fixedHz,
      substeps: physics.substeps,
      restitution: physics.restitution,
      friction: physics.friction,
    }, true);
    markSaved();
  };

  const applyAudioToProject = () => {
    if (!project) return;
    mutateProject('Aplicar configurações de áudio ao projeto', (p) => {
      p.audioConfig = {
        masterVolume: audio.masterVolume,
        musicVolume: audio.musicVolume,
        sfxVolume: audio.sfxVolume,
        dialogueVolume: audio.dialogueVolume,
        muted: audio.muted,
        distanceModel: audio.distanceModel,
      };
    }, true);
    markSaved();
  };

  const applyDebugToProject = (patch: Partial<typeof debug>) => {
    updateDebugPrefs(patch);
    if (project) {
      mutateProject('Atualizar depuração do projeto', (p) => {
        p.debugConfig = {
          showStats: patch.showStats ?? p.debugConfig?.showStats ?? debug.showStats,
          showPhysicsColliders: patch.showPhysicsColliders ?? p.debugConfig?.showPhysicsColliders ?? debug.showPhysicsColliders,
          showPlaySkeleton: patch.showPlaySkeleton ?? p.debugConfig?.showPlaySkeleton ?? debug.showPlaySkeleton,
          showAxes: patch.showAxes ?? p.debugConfig?.showAxes ?? debug.showAxes,
          verboseLogs: patch.verboseLogs ?? p.debugConfig?.verboseLogs ?? debug.verboseLogs,
        };
      }, true);
    }
    markSaved();
  };

  const handleExportJson = () => {
    const raw = exportSettingsJsonString();
    const blob = new Blob([raw], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'prism-engine-settings.json';
    a.click();
    URL.revokeObjectURL(url);
    setJsonStatus('Configurações exportadas em JSON.');
  };

  const handleImportJson = async (file?: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const ok = importSettingsJson(text);
      setJsonStatus(ok ? 'Configurações importadas com sucesso.' : 'Arquivo JSON inválido.');
      if (ok) markSaved();
    } catch {
      setJsonStatus('Falha ao ler arquivo JSON.');
    } finally {
      if (importJsonRef.current) importJsonRef.current.value = '';
    }
  };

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
          <PrismIcons.Settings size={17} />
        </button>
      )}

      {open && (
        <Modal
          title="Configurações do Editor — PS Engine"
          onClose={close}
          wide
          className="settings-modal"
          footer={
            <>
              <button
                type="button"
                className="btn ghost settings-reset"
                onClick={() => { reset(); cinematicAudio.play('click'); markSaved(); }}
              >
                <PrismIcons.Undo size={13} /> Restaurar Tudo
              </button>
              <button type="button" className="btn primary" onClick={close}>{t('close')}</button>
            </>
          }
        >
          <div className="settings-head">
            <div>
              <p>Preferências persistentes aplicadas em tempo real ao editor e aos projetos em execução.</p>
              {saved && (
                <span className="settings-status">
                  <PrismIcons.Check size={12} /> {t('savedPrefs')}
                </span>
              )}
            </div>
            <div className="settings-search-box settings-head-search">
              <PrismIcons.Search size={13} />
              <input
                className="input"
                placeholder="Filtrar configurações..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button type="button" className="settings-search-clear" onClick={() => setSearch('')} aria-label="Limpar busca">
                  <PrismIcons.Xmark size={11} />
                </button>
              )}
            </div>
          </div>

          <div className="settings-shell settings-shell-godot">
            <nav className="settings-nav" aria-label="Categorias de configurações">
              {groupedTabs.map(([group, items]) => (
                <div key={group} className="settings-nav-group">
                  <div className="settings-nav-group-label">{group}</div>
                  {items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={effectiveTab === item.id ? 'active' : ''}
                        onClick={() => setTab(item.id)}
                      >
                        <Icon size={15} />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
              {!groupedTabs.length && (
                <div className="settings-nav-empty">Nenhuma categoria encontrada.</div>
              )}
            </nav>

            <div className="settings-content">
              {effectiveTab === 'editor' && (
                <div className="settings-stack">
                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Salvamento &amp; Histórico</h3>
                      <p>Controle o salvamento automático, confirmação ao sair e limite de desfazer.</p>
                    </div>
                    <div className="settings-rows">
                      <RangeRow
                        title="Salvamento automático"
                        desc="Intervalo em minutos (0 desativa o salvamento automático)."
                        value={editor.autoSaveMinutes}
                        min={0}
                        max={30}
                        step={1}
                        suffix=" min"
                        onChange={(v) => { updateEditorPrefs({ autoSaveMinutes: v }); markSaved(); }}
                      />
                      <ToggleRow
                        title="Salvar ao iniciar Play"
                        desc="Salva o projeto automaticamente antes de entrar no modo de execução."
                        checked={editor.saveOnPlay}
                        onChange={(v) => choose(() => updateEditorPrefs({ saveOnPlay: v }))}
                      />
                      <ToggleRow
                        title="Confirmar ao sair com alterações pendentes"
                        desc="Mostra aviso antes de fechar o editor se houver dados não salvos."
                        checked={editor.confirmOnExit}
                        onChange={(v) => choose(() => updateEditorPrefs({ confirmOnExit: v }))}
                      />
                      <ToggleRow
                        title="Confirmar antes de excluir objeto"
                        desc="Exibe confirmação ao remover objetos da cena."
                        checked={editor.confirmDeleteObject}
                        onChange={(v) => choose(() => updateEditorPrefs({ confirmDeleteObject: v }))}
                      />
                      <RangeRow
                        title="Limite de histórico (Undo/Redo)"
                        desc="Quantidade máxima de ações mantidas para desfazer/refazer."
                        value={editor.undoLimit}
                        min={10}
                        max={200}
                        step={5}
                        onChange={(v) => { updateEditorPrefs({ undoLimit: v }); markSaved(); }}
                      />
                    </div>
                  </section>

                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Câmera &amp; Viewport do Editor</h3>
                      <p>Aplicado imediatamente à câmera principal da viewport 3D.</p>
                    </div>
                    <div className="settings-rows">
                      <RangeRow
                        title="Campo de visão (FOV)"
                        desc="Ângulo vertical da câmera em perspectiva."
                        value={editor.cameraFov}
                        min={25}
                        max={110}
                        step={1}
                        suffix="°"
                        onChange={(v) => { updateEditorPrefs({ cameraFov: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Velocidade da câmera"
                        desc="Multiplicador de deslocamento e zoom no editor."
                        value={editor.cameraSpeed}
                        min={0.2}
                        max={5}
                        step={0.1}
                        suffix="x"
                        onChange={(v) => { updateEditorPrefs({ cameraSpeed: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Amortecimento da órbita (Damping)"
                        desc="Suavidade de rotação e pan da câmera orbital."
                        value={editor.orbitDamping}
                        min={0.01}
                        max={0.4}
                        step={0.01}
                        onChange={(v) => { updateEditorPrefs({ orbitDamping: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Passo de Snap (Posição)"
                        desc="Incremento em metros usado pelo snap do gizmo."
                        value={editor.gizmoSnapStep}
                        min={0.05}
                        max={2}
                        step={0.05}
                        suffix=" m"
                        onChange={(v) => { updateEditorPrefs({ gizmoSnapStep: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Snap de Rotação"
                        desc="Incremento em graus usado ao rotacionar com snap."
                        value={editor.snapAngleDeg}
                        min={1}
                        max={90}
                        step={1}
                        suffix="°"
                        onChange={(v) => { updateEditorPrefs({ snapAngleDeg: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Snap de Escala"
                        desc="Incremento usado ao escalar objetos com snap ativo."
                        value={editor.scaleSnapStep}
                        min={0.05}
                        max={1}
                        step={0.05}
                        suffix="x"
                        onChange={(v) => { updateEditorPrefs({ scaleSnapStep: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Plano próximo da câmera (Near Clip)"
                        desc="Distância mínima renderizada pela câmera 3D."
                        value={editor.cameraNear}
                        min={0.01}
                        max={2}
                        step={0.01}
                        suffix=" m"
                        onChange={(v) => { updateEditorPrefs({ cameraNear: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Plano distante da câmera (Far Clip)"
                        desc="Distância máxima renderizada pela câmera 3D."
                        value={editor.cameraFar}
                        min={100}
                        max={10000}
                        step={100}
                        suffix=" m"
                        onChange={(v) => { updateEditorPrefs({ cameraFar: v }); markSaved(); }}
                      />
                      <ToggleRow
                        title="Inverter direção do zoom"
                        desc="Inverte o scroll do mouse / pinça ao aproximar a câmera."
                        checked={editor.invertZoom}
                        onChange={(v) => choose(() => updateEditorPrefs({ invertZoom: v }))}
                      />
                      <ToggleRow
                        title="Mostrar grade por padrão"
                        desc="Exibe a grade de referência ao abrir cenas 3D."
                        checked={editor.defaultGridVisible}
                        onChange={(v) => choose(() => updateEditorPrefs({ defaultGridVisible: v }))}
                      />
                      <ToggleRow
                        title="Abrir aba de Animação ao importar modelo animado"
                        desc="Abre automaticamente o dock inferior com as animações detectadas."
                        checked={editor.autoOpenAnimDock}
                        onChange={(v) => choose(() => updateEditorPrefs({ autoOpenAnimDock: v }))}
                      />
                    </div>
                  </section>
                </div>
              )}

              {effectiveTab === 'interface' && (
                <div className="settings-stack">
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

                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Layout &amp; Escala</h3>
                      <p>Ajustes imediatos de ergonomia para monitores desktop e telas compactas.</p>
                    </div>
                    <div className="settings-rows">
                      <RangeRow
                        title="Escala da interface"
                        desc="Redimensiona painéis, textos e botões proporcionalmente."
                        value={editor.uiScale}
                        min={0.85}
                        max={1.25}
                        step={0.05}
                        suffix="x"
                        onChange={(v) => { updateEditorPrefs({ uiScale: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Tamanho da fonte monoespaçada"
                        desc="Usada no console, profiler e editores de código."
                        value={interfacePrefs.monoFontSize}
                        min={9.5}
                        max={16}
                        step={0.5}
                        suffix=" px"
                        onChange={(v) => { updateInterfacePrefs({ monoFontSize: v }); markSaved(); }}
                      />
                      <div className="settings-row">
                        <div>
                          <b>{t('density')}</b>
                          <span>Espaçamento interno dos painéis e listas.</span>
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
                      </div>
                      <ToggleRow
                        title="Exibir rótulos nas abas do dock"
                        desc="Quando desligado, exibe apenas ícones para ganhar espaço vertical."
                        checked={interfacePrefs.showDockLabels}
                        onChange={(v) => choose(() => updateInterfacePrefs({ showDockLabels: v }))}
                      />
                      <ToggleRow
                        title="Exibir dicas de ferramenta (Tooltips)"
                        desc="Mostra descrições curtas ao passar o mouse sobre controles."
                        checked={interfacePrefs.showTooltips}
                        onChange={(v) => choose(() => updateInterfacePrefs({ showTooltips: v }))}
                      />
                      <div className="settings-row">
                        <div>
                          <b>Aba padrão do dock inferior</b>
                          <span>Qual painel abre automaticamente ao iniciar o editor.</span>
                        </div>
                        <div className="settings-segment">
                          {([
                            ['anim', 'Anim'],
                            ['console', 'Console'],
                            ['profiler', 'Profiler'],
                            ['audio', 'Áudio'],
                            ['shader', 'Shader'],
                          ] as const).map(([id, lbl]) => (
                            <button
                              key={id}
                              type="button"
                              className={interfacePrefs.defaultBottomTab === id ? 'active' : ''}
                              onClick={() => choose(() => updateInterfacePrefs({ defaultBottomTab: id }))}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>
                      {isMobileDevice() && (
                        <ToggleRow
                          title="Controles ampliados para toque (Celular/Tablet)"
                          desc="Aumenta a área de toque de botões, abas e linhas das configurações."
                          checked={interfacePrefs.touchFriendlyControls}
                          onChange={(v) => choose(() => updateInterfacePrefs({ touchFriendlyControls: v }))}
                        />
                      )}
                      <ToggleRow
                        title={t('reduceMotion')}
                        desc={t('reduceMotionDesc')}
                        checked={reduceMotion}
                        onChange={(v) => choose(() => setReduceMotion(v))}
                      />
                    </div>
                  </section>
                </div>
              )}

              {effectiveTab === 'display' && (
                <div className="settings-stack">
                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Janela &amp; Escala de Exibição (Godot 4 Display)</h3>
                      <p>Define resolução base, modo de escala e orientação padrão para Play Mode e exportação.</p>
                    </div>
                    <div className="settings-rows">
                      <div className="settings-row">
                        <div>
                          <b>Largura base (Viewport)</b>
                          <span>Resolução horizontal de referência em pixels.</span>
                        </div>
                        <input
                          type="number"
                          className="input settings-num-input"
                          min={320}
                          max={7680}
                          value={display.baseWidth}
                          onChange={(e) => { updateDisplayPrefs({ baseWidth: Number(e.target.value) || 1280 }); markSaved(); }}
                        />
                      </div>
                      <div className="settings-row">
                        <div>
                          <b>Altura base (Viewport)</b>
                          <span>Resolução vertical de referência em pixels.</span>
                        </div>
                        <input
                          type="number"
                          className="input settings-num-input"
                          min={240}
                          max={4320}
                          value={display.baseHeight}
                          onChange={(e) => { updateDisplayPrefs({ baseHeight: Number(e.target.value) || 720 }); markSaved(); }}
                        />
                      </div>
                      <div className="settings-row">
                        <div>
                          <b>Modo de Stretch</b>
                          <span>Como a cena e a UI 2D se adaptam ao tamanho da tela.</span>
                        </div>
                        <div className="settings-segment">
                          {([
                            ['canvas_items', 'Canvas Items'],
                            ['viewport', 'Viewport'],
                            ['disabled', 'Desativado'],
                          ] as const).map(([id, lbl]) => (
                            <button
                              key={id}
                              type="button"
                              className={display.stretchMode === id ? 'active' : ''}
                              onClick={() => choose(() => updateDisplayPrefs({ stretchMode: id }))}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="settings-row">
                        <div>
                          <b>Proporção (Aspect)</b>
                          <span>Comportamento ao redimensionar em telas com outro formato.</span>
                        </div>
                        <div className="settings-select-compact">
                          <SelectField
                            value={display.stretchAspect}
                            onChange={(v) => choose(() => updateDisplayPrefs({ stretchAspect: v as typeof display.stretchAspect }))}
                            searchable={false}
                            options={[
                              { value: 'keep', label: 'Manter (Keep)' },
                              { value: 'keep_width', label: 'Manter Largura' },
                              { value: 'keep_height', label: 'Manter Altura' },
                              { value: 'expand', label: 'Expandir (Expand)' },
                              { value: 'ignore', label: 'Ignorar (Esticar)' },
                            ]}
                          />
                        </div>
                      </div>
                      <div className="settings-row">
                        <div>
                          <b>Orientação padrão (Celular)</b>
                          <span>Aplicada ao exportar para Android/iOS ou PWA.</span>
                        </div>
                        <div className="settings-segment">
                          {([
                            ['landscape', 'Paisagem'],
                            ['portrait', 'Retrato'],
                            ['sensor', 'Auto'],
                          ] as const).map(([id, lbl]) => (
                            <button
                              key={id}
                              type="button"
                              className={display.defaultOrientation === id ? 'active' : ''}
                              onClick={() => choose(() => updateDisplayPrefs({ defaultOrientation: id }))}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>
                      <ToggleRow
                        title="Permitir HiDPI (Retina)"
                        desc="Usa a densidade nativa de pixels da tela quando suportado."
                        checked={display.allowHighDpi}
                        onChange={(v) => choose(() => updateDisplayPrefs({ allowHighDpi: v }))}
                      />
                      <ToggleRow
                        title="Iniciar em tela cheia no Play/Export"
                        desc="Solicita modo fullscreen automaticamente ao executar o jogo."
                        checked={display.startFullscreen}
                        onChange={(v) => choose(() => updateDisplayPrefs({ startFullscreen: v }))}
                      />
                      <ToggleRow
                        title="Controles mobile na tela (Joystick e botões)"
                        desc="Exibe o joystick analógico e botões verticais na viewport para jogar ou testar controles touch (desativado por padrão)."
                        checked={display.mobileControlsEnabled}
                        onChange={(v) => choose(() => updateDisplayPrefs({ mobileControlsEnabled: v }))}
                      />
                    </div>
                  </section>
                </div>
              )}

              {effectiveTab === 'scriptEditor' && (
                <div className="settings-stack">
                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Editor de Código (PRISM Script)</h3>
                      <p>Preferências de digitação, formatação e diagnóstico em tempo real do editor nativo .ps.</p>
                    </div>
                    <div className="settings-rows">
                      <RangeRow
                        title="Tamanho da fonte do código"
                        desc="Aplicado imediatamente ao editor PRISM Script (PS)."
                        value={scriptEditor.fontSize}
                        min={10}
                        max={22}
                        step={0.5}
                        suffix=" px"
                        onChange={(v) => { updateScriptEditorPrefs({ fontSize: v }); markSaved(); }}
                      />
                      <div className="settings-row">
                        <div>
                          <b>Tamanho da indentação (Tab)</b>
                          <span>Número de espaços por nível de recuo.</span>
                        </div>
                        <div className="settings-segment">
                          {([2, 4] as const).map((sz) => (
                            <button
                              key={sz}
                              type="button"
                              className={scriptEditor.tabSize === sz ? 'active' : ''}
                              onClick={() => choose(() => updateScriptEditorPrefs({ tabSize: sz }))}
                            >
                              {sz} espaços
                            </button>
                          ))}
                        </div>
                      </div>
                      <ToggleRow
                        title="Usar espaços em vez de Tab"
                        desc="Converte tecla Tab para espaços automaticamente."
                        checked={scriptEditor.useSpaces}
                        onChange={(v) => choose(() => updateScriptEditorPrefs({ useSpaces: v }))}
                      />
                      <ToggleRow
                        title="Mostrar numeração de linhas"
                        desc="Exibe a calha com o número de cada linha."
                        checked={scriptEditor.lineNumbers}
                        onChange={(v) => choose(() => updateScriptEditorPrefs({ lineNumbers: v }))}
                      />
                      <ToggleRow
                        title="Quebra de linha automática (Word Wrap)"
                        desc="Evita rolagem horizontal em linhas longas."
                        checked={scriptEditor.wordWrap}
                        onChange={(v) => choose(() => updateScriptEditorPrefs({ wordWrap: v }))}
                      />
                      <ToggleRow
                        title="Destacar linha atual"
                        desc="Realça a linha onde o cursor está posicionado."
                        checked={scriptEditor.highlightCurrentLine}
                        onChange={(v) => choose(() => updateScriptEditorPrefs({ highlightCurrentLine: v }))}
                      />
                      <ToggleRow
                        title="Fechar colchetes e aspas automaticamente"
                        desc="Completa pares (), {}, [] e aspas ao digitar."
                        checked={scriptEditor.autoCloseBrackets}
                        onChange={(v) => choose(() => updateScriptEditorPrefs({ autoCloseBrackets: v }))}
                      />
                      <ToggleRow
                        title="Autocomplete contextual"
                        desc="Sugere APIs da PS Engine, objetos da cena e ações do Input Map."
                        checked={scriptEditor.autocompleteEnabled}
                        onChange={(v) => choose(() => updateScriptEditorPrefs({ autocompleteEnabled: v }))}
                      />
                      <ToggleRow
                        title="Diagnóstico de sintaxe em tempo real"
                        desc="Compila scripts em segundo plano para apontar erros de linha."
                        checked={scriptEditor.liveDiagnostics}
                        onChange={(v) => choose(() => updateScriptEditorPrefs({ liveDiagnostics: v }))}
                      />
                      <ToggleRow
                        title="Recarregar script automaticamente ao salvar (Hot-Reload)"
                        desc="Atualiza o script na VM em execução durante o Play Mode."
                        checked={scriptEditor.autoReloadOnSave}
                        onChange={(v) => choose(() => updateScriptEditorPrefs({ autoReloadOnSave: v }))}
                      />
                    </div>
                  </section>
                </div>
              )}

              {effectiveTab === 'theme' && (
                <div className="settings-stack">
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
                            {theme === id && <PrismIcons.Check size={13} className="theme-check" />}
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
                              {accent === item.id && <PrismIcons.Check size={11} />}
                            </button>
                          );
                        })}
                        <ColorWheelPicker
                          variant="accent"
                          value={customColor}
                          label={t('customColor')}
                          className={accent === 'custom' ? 'active' : ''}
                          onChange={(hex) => choose(() => setCustomColor(hex))}
                        />
                      </div>
                      <div className="accent-live-preview" aria-label="Color preview">
                        <span className="btn primary small" style={{ pointerEvents: 'none' }}>{t('previewPrimaryBtn')}</span>
                        <span className="btn small active" style={{ pointerEvents: 'none' }}>{t('previewActiveState')}</span>
                      </div>
                    </div>
                  </section>

                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Viewport &amp; Contraste</h3>
                      <p>Personalize o fundo da cena no editor, opacidade da grade e contraste de bordas.</p>
                    </div>
                    <div className="settings-rows">
                      <ToggleRow
                        title="Sobrescrever cor de fundo da viewport"
                        desc="Substitui o fundo do ambiente apenas no modo edição."
                        checked={themePrefs.viewportBgOverride}
                        onChange={(v) => choose(() => updateThemePrefs({ viewportBgOverride: v }))}
                      />
                      {themePrefs.viewportBgOverride && (
                        <div className="settings-row">
                          <div>
                            <b>Cor de fundo da viewport</b>
                            <span>Aplicada instantaneamente na cena 3D.</span>
                          </div>
                          <ColorField
                            label=""
                            value={themePrefs.viewportBgColor}
                            onChange={(v) => { updateThemePrefs({ viewportBgColor: v }); markSaved(); }}
                          />
                        </div>
                      )}
                      <RangeRow
                        title="Opacidade da grade"
                        desc="Ajusta a visibilidade das linhas de referência no chão."
                        value={themePrefs.gridOpacity}
                        min={0.05}
                        max={1}
                        step={0.05}
                        onChange={(v) => { updateThemePrefs({ gridOpacity: v }); markSaved(); }}
                      />
                      <ToggleRow
                        title="Bordas de alto contraste"
                        desc="Aumenta a definição das linhas divisórias entre painéis."
                        checked={themePrefs.highContrastBorders}
                        onChange={(v) => choose(() => updateThemePrefs({ highContrastBorders: v }))}
                      />
                    </div>
                  </section>
                </div>
              )}

              {effectiveTab === 'shortcuts' && showKbd && <ShortcutsTab onMarkSaved={markSaved} />}

              {effectiveTab === 'inputMap' && <InputMapTab onMarkSaved={markSaved} />}

              {effectiveTab === 'rendering' && (
                <div className="settings-stack">
                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Renderizador &amp; GPU</h3>
                      <p>Seleção do backend WebGL, perfil de energia da GPU, MSAA e informações de hardware detectadas.</p>
                    </div>
                    {gpuInfo && (
                      <div className="gpu-info-grid" style={{ marginBottom: 10 }}>
                        <div className="gpu-info-cell">
                          <span>API Gráfica</span>
                          <b>{gpuInfo.api}</b>
                        </div>
                        <div className="gpu-info-cell">
                          <span>GPU / Renderer</span>
                          <b title={gpuInfo.renderer}>{gpuInfo.renderer}</b>
                        </div>
                        <div className="gpu-info-cell">
                          <span>Textura Máxima</span>
                          <b>{gpuInfo.maxTextureSize}</b>
                        </div>
                        <div className="gpu-info-cell">
                          <span>Anisotropia Máx.</span>
                          <b>{gpuInfo.maxAnisotropy}</b>
                        </div>
                      </div>
                    )}
                    <div className="settings-rows">
                      <div className="settings-row">
                        <div>
                          <b>Renderizador (Backend)</b>
                          <span>Forward+ para PC, Mobile para equilíbrio, Compatibility para aparelhos leves.</span>
                        </div>
                        <div className="settings-segment">
                          {([
                            ['forward_plus', 'Forward+'],
                            ['mobile', 'Mobile'],
                            ['compatibility', 'Compatibility'],
                          ] as const).map(([id, lbl]) => (
                            <button
                              key={id}
                              type="button"
                              className={rendering.rendererBackend === id ? 'active' : ''}
                              onClick={() => choose(() => updateRenderingPrefs({ rendererBackend: id }))}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="settings-row">
                        <div>
                          <b>Preferência de GPU</b>
                          <span>Dica enviada ao contexto WebGL ao iniciar/recarregar o editor.</span>
                        </div>
                        <div className="settings-segment">
                          {([
                            ['high-performance', 'Dedicada / Alta'],
                            ['default', 'Padrão'],
                            ['low-power', 'Economia'],
                          ] as const).map(([id, lbl]) => (
                            <button
                              key={id}
                              type="button"
                              className={rendering.gpuPowerPreference === id ? 'active' : ''}
                              onClick={() => choose(() => updateRenderingPrefs({ gpuPowerPreference: id }))}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="settings-row">
                        <div>
                          <b>Anti-aliasing de hardware (MSAA)</b>
                          <span>Ativado na inicialização do renderer WebGL (requer recarregar para trocar off/on).</span>
                        </div>
                        <div className="settings-segment">
                          {(['off', '2x', '4x', '8x'] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              className={rendering.hardwareMsaa === m ? 'active' : ''}
                              onClick={() => choose(() => updateRenderingPrefs({ hardwareMsaa: m }))}
                            >
                              {m === 'off' ? 'Desl.' : m.toUpperCase()}
                            </button>
                          ))}
                        </div>
                      </div>
                      <ToggleRow
                        title="Preservar buffer de desenho"
                        desc="Necessário para capturas de tela e exportação de imagem direta da viewport."
                        checked={rendering.preserveDrawingBuffer}
                        onChange={(v) => choose(() => updateRenderingPrefs({ preserveDrawingBuffer: v }))}
                      />
                    </div>
                  </section>

                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Qualidade &amp; Resolução</h3>
                      <p>Ajuste a nitidez e a carga de preenchimento de pixels em tempo real.</p>
                    </div>
                    <div className="settings-rows">
                      <div className="settings-row">
                        <div>
                          <b>Qualidade geral</b>
                          <span>Preset de renderização aplicado à cena.</span>
                        </div>
                        <div className="settings-segment">
                          {(['rascunho', 'boa', 'final'] as const).map((q) => (
                            <button
                              key={q}
                              type="button"
                              className={rendering.quality === q ? 'active' : ''}
                              onClick={() => choose(() => updateRenderingPrefs({ quality: q }))}
                            >
                              {q === 'rascunho' ? 'Rascunho' : q === 'boa' ? 'Boa' : 'Final'}
                            </button>
                          ))}
                        </div>
                      </div>
                      <RangeRow
                        title="Resolução máxima (Pixel Ratio / DPR)"
                        desc="Reduza para melhorar FPS em dispositivos móveis ou telas 4K."
                        value={rendering.maxDpr}
                        min={0.5}
                        max={3}
                        step={0.25}
                        suffix="x"
                        onChange={(v) => { updateRenderingPrefs({ maxDpr: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Escala de resolução (Render Scale)"
                        desc="Fator multiplicador da resolução interna da viewport 3D."
                        value={rendering.resolutionScale}
                        min={0.5}
                        max={1}
                        step={0.05}
                        suffix="x"
                        onChange={(v) => { updateRenderingPrefs({ resolutionScale: v }); markSaved(); }}
                      />
                    </div>
                  </section>

                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Iluminação, Cor &amp; Pós-Processamento</h3>
                      <p>Tone mapping HDR, luz ambiente, ambiente IBL, neblina, bloom, SSAO e antialiasing.</p>
                    </div>
                    <div className="settings-rows">
                      <div className="settings-row">
                        <div>
                          <b>Tone Mapping</b>
                          <span>Curva de conversão HDR para a tela.</span>
                        </div>
                        <div className="settings-segment">
                          {(['aces', 'agx', 'reinhard', 'linear'] as const).map((tm) => (
                            <button
                              key={tm}
                              type="button"
                              className={rendering.toneMapping === tm ? 'active' : ''}
                              onClick={() => choose(() => updateRenderingPrefs({ toneMapping: tm }))}
                            >
                              {tm.toUpperCase()}
                            </button>
                          ))}
                        </div>
                      </div>
                      <RangeRow
                        title="Exposição"
                        desc="Multiplicador de brilho antes do tone mapping."
                        value={rendering.exposure}
                        min={0.2}
                        max={3}
                        step={0.05}
                        onChange={(v) => { updateRenderingPrefs({ exposure: v }); markSaved(); }}
                      />
                      <div className="settings-row">
                        <div>
                          <b>Espaço de cor de saída</b>
                          <span>sRGB é o padrão para monitores e celulares.</span>
                        </div>
                        <div className="settings-segment">
                          {([
                            ['srgb', 'sRGB'],
                            ['srgb-linear', 'Linear'],
                          ] as const).map(([id, lbl]) => (
                            <button
                              key={id}
                              type="button"
                              className={rendering.outputColorSpace === id ? 'active' : ''}
                              onClick={() => choose(() => updateRenderingPrefs({ outputColorSpace: id }))}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>
                      <RangeRow
                        title="Intensidade da luz ambiente"
                        desc="Multiplica luzes Ambient e Hemisphere na viewport."
                        value={rendering.ambientIntensityScale}
                        min={0.2}
                        max={2.5}
                        step={0.05}
                        suffix="x"
                        onChange={(v) => { updateRenderingPrefs({ ambientIntensityScale: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Intensidade do ambiente (IBL)"
                        desc="Força dos reflexos e iluminação global do environment map."
                        value={rendering.environmentIntensity}
                        min={0}
                        max={3}
                        step={0.05}
                        suffix="x"
                        onChange={(v) => { updateRenderingPrefs({ environmentIntensity: v }); markSaved(); }}
                      />
                      <ToggleRow
                        title="Neblina da cena (Fog)"
                        desc="Permite ativar ou suprimir rapidamente a neblina atmosférica na viewport."
                        checked={rendering.fogEnabled}
                        onChange={(v) => choose(() => updateRenderingPrefs({ fogEnabled: v }))}
                      />
                      <ToggleRow
                        title="Bloom"
                        desc="Brilho suave em superfícies emissivas e pontos claros."
                        checked={rendering.bloomEnabled}
                        onChange={(v) => choose(() => updateRenderingPrefs({ bloomEnabled: v }))}
                      />
                      {rendering.bloomEnabled && (
                        <>
                          <RangeRow
                            title="Intensidade do Bloom"
                            desc="Força do halo luminoso."
                            value={rendering.bloomStrength}
                            min={0}
                            max={2}
                            step={0.05}
                            onChange={(v) => { updateRenderingPrefs({ bloomStrength: v }); markSaved(); }}
                          />
                          <RangeRow
                            title="Limiar do Bloom (Threshold)"
                            desc="Brilho mínimo necessário para emitir halo."
                            value={rendering.bloomThreshold}
                            min={0.1}
                            max={2}
                            step={0.05}
                            onChange={(v) => { updateRenderingPrefs({ bloomThreshold: v }); markSaved(); }}
                          />
                        </>
                      )}
                      <div className="settings-row">
                        <div>
                          <b>Antialiasing em Pós-Processamento</b>
                          <span>FXAA é ultraleve; SMAA oferece bordas mais nítidas em PC e celulares médios/altos.</span>
                        </div>
                        <div className="settings-segment">
                          {([
                            ['off', 'Desl.'],
                            ['fxaa', 'FXAA'],
                            ['smaa', 'SMAA'],
                          ] as const).map(([id, lbl]) => (
                            <button
                              key={id}
                              type="button"
                              className={rendering.aaMode === id ? 'active' : ''}
                              onClick={() => choose(() => updateRenderingPrefs({ aaMode: id, fxaaEnabled: id !== 'off' }))}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>
                      <ToggleRow
                        title="Oclusão Ambiental (SSAO)"
                        desc="Escurece cantos e pontos de contato para dar profundidade estilo Unity (requer WebGL 2)."
                        checked={rendering.ssaoEnabled}
                        onChange={(v) => choose(() => updateRenderingPrefs({ ssaoEnabled: v }))}
                      />
                      {rendering.ssaoEnabled && (
                        <RangeRow
                          title="Intensidade do SSAO"
                          desc="Força das sombras de contato entre superfícies próximas."
                          value={rendering.ssaoIntensity}
                          min={0.1}
                          max={2}
                          step={0.05}
                          onChange={(v) => { updateRenderingPrefs({ ssaoIntensity: v }); markSaved(); }}
                        />
                      )}
                    </div>
                  </section>

                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Sombras</h3>
                      <p>Qualidade do shadow map, resolução, alcance e correção de acne/peter-panning.</p>
                    </div>
                    <div className="settings-rows">
                      <ToggleRow
                        title="Sombras dinâmicas"
                        desc="Ativa ou desativa shadow mapping em tempo real."
                        checked={rendering.shadowsEnabled}
                        onChange={(v) => choose(() => updateRenderingPrefs({ shadowsEnabled: v }))}
                      />
                      <div className="settings-row">
                        <div>
                          <b>Filtro de sombras</b>
                          <span>PCF Soft oferece bordas mais suaves.</span>
                        </div>
                        <div className="settings-segment">
                          {([
                            ['pcf_soft', 'PCF Soft'],
                            ['pcf', 'PCF'],
                            ['basic', 'Básica'],
                          ] as const).map(([id, lbl]) => (
                            <button
                              key={id}
                              type="button"
                              className={rendering.shadowType === id ? 'active' : ''}
                              onClick={() => choose(() => updateRenderingPrefs({ shadowType: id }))}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="settings-row">
                        <div>
                          <b>Resolução do Shadow Map</b>
                          <span>Mapas maiores geram sombras mais nítidas usando mais VRAM.</span>
                        </div>
                        <div className="settings-segment">
                          {([512, 1024, 2048, 4096] as const).map((sz) => (
                            <button
                              key={sz}
                              type="button"
                              className={rendering.shadowMapSize === sz ? 'active' : ''}
                              onClick={() => choose(() => updateRenderingPrefs({ shadowMapSize: sz }))}
                            >
                              {sz}
                            </button>
                          ))}
                        </div>
                      </div>
                      <ToggleRow
                        title="Atualização automática de sombras"
                        desc="Desligue para congelar sombras estáticas e ganhar FPS."
                        checked={rendering.shadowAutoUpdate}
                        onChange={(v) => choose(() => updateRenderingPrefs({ shadowAutoUpdate: v }))}
                      />
                      <RangeRow
                        title="Alcance das sombras direcionais"
                        desc="Tamanho da área coberta pela câmera de sombra da luz principal."
                        value={rendering.shadowDistance}
                        min={10}
                        max={200}
                        step={5}
                        suffix=" m"
                        onChange={(v) => { updateRenderingPrefs({ shadowDistance: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Shadow Bias"
                        desc="Ajuste fino para reduzir artefatos de auto-sombreamento."
                        value={rendering.shadowBias}
                        min={-0.01}
                        max={0.01}
                        step={0.0005}
                        onChange={(v) => { updateRenderingPrefs({ shadowBias: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Shadow Normal Bias"
                        desc="Empurra a sombra ao longo da normal da superfície."
                        value={rendering.shadowNormalBias}
                        min={0}
                        max={0.2}
                        step={0.005}
                        onChange={(v) => { updateRenderingPrefs({ shadowNormalBias: v }); markSaved(); }}
                      />
                    </div>
                  </section>

                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Desempenho &amp; Culling</h3>
                      <p>Limite de FPS, frustum culling e otimizações automáticas para celular e notebook.</p>
                    </div>
                    <div className="settings-rows">
                      <div className="settings-row">
                        <div>
                          <b>Meta / Limite de FPS</b>
                          <span>Taxa máxima de atualização do loop de renderização.</span>
                        </div>
                        <div className="settings-segment">
                          {([0, 30, 60, 90, 120] as const).map((f) => (
                            <button
                              key={f}
                              type="button"
                              className={rendering.targetFps === f ? 'active' : ''}
                              onClick={() => choose(() => updateRenderingPrefs({ targetFps: f }))}
                            >
                              {f === 0 ? 'Livre' : f}
                            </button>
                          ))}
                        </div>
                      </div>
                      <ToggleRow
                        title="Frustum Culling"
                        desc="Ignora malhas fora do campo de visão da câmera para economizar GPU."
                        checked={rendering.frustumCulling}
                        onChange={(v) => choose(() => updateRenderingPrefs({ frustumCulling: v }))}
                      />
                      <ToggleRow
                        title="Pausar renderização em segundo plano"
                        desc="Suspende o loop 3D quando a aba está oculta para poupar bateria."
                        checked={rendering.pauseWhenUnfocused}
                        onChange={(v) => choose(() => updateRenderingPrefs({ pauseWhenUnfocused: v }))}
                      />
                      <ToggleRow
                        title="Perfil econômico automático no celular"
                        desc="Limita DPR máximo em smartphones para evitar superaquecimento."
                        checked={rendering.lowPowerMobileMode}
                        onChange={(v) => choose(() => updateRenderingPrefs({ lowPowerMobileMode: v }))}
                      />
                    </div>
                    {project && (
                      <div className="settings-apply-bar">
                        <button type="button" className="btn small primary" onClick={applyRenderingToProject}>
                          <PrismIcons.Check size={12} /> Aplicar ao Projeto Atual ({project.name})
                        </button>
                      </div>
                    )}
                  </section>
                </div>
              )}

              {effectiveTab === 'performance' && (
                <PerformanceTab onSaved={markSaved} onNavigateTab={setTab} />
              )}

              {effectiveTab === 'physics' && (
                <div className="settings-stack">
                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Simulação de Física</h3>
                      <p>Valores padrão para novos projetos e sincronização direta com a cena aberta.</p>
                    </div>
                    <div className="settings-rows">
                      <ToggleRow
                        title="Física habilitada"
                        desc="Ativa simulação de gravidade, colisões e corpos rígidos no Play Mode."
                        checked={physics.enabled}
                        onChange={(v) => choose(() => updatePhysicsPrefs({ enabled: v }))}
                      />
                      <RangeRow
                        title="Gravidade"
                        desc="Aceleração vertical padrão em m/s²."
                        value={physics.gravity}
                        min={0}
                        max={30}
                        step={0.1}
                        suffix=" m/s²"
                        onChange={(v) => { updatePhysicsPrefs({ gravity: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Plano do chão (Y)"
                        desc="Altura global do plano de colisão do solo."
                        value={physics.groundY}
                        min={-20}
                        max={20}
                        step={0.1}
                        suffix=" m"
                        onChange={(v) => { updatePhysicsPrefs({ groundY: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Taxa fixa (Fixed Hz)"
                        desc="Frequência de passos da simulação física."
                        value={physics.fixedHz}
                        min={30}
                        max={120}
                        step={5}
                        suffix=" Hz"
                        onChange={(v) => { updatePhysicsPrefs({ fixedHz: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Substeps"
                        desc="Subdivisões por passo para maior estabilidade em colisões rápidas."
                        value={physics.substeps}
                        min={1}
                        max={8}
                        step={1}
                        onChange={(v) => { updatePhysicsPrefs({ substeps: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Restituição (Quique)"
                        desc="Elasticidade padrão das colisões."
                        value={physics.restitution}
                        min={0}
                        max={1}
                        step={0.05}
                        onChange={(v) => { updatePhysicsPrefs({ restitution: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Atrito"
                        desc="Resistência ao deslizamento."
                        value={physics.friction}
                        min={0}
                        max={1.5}
                        step={0.05}
                        onChange={(v) => { updatePhysicsPrefs({ friction: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Limiar de repouso (Sleep Threshold)"
                        desc="Velocidade mínima para corpos rígidos entrarem em repouso."
                        value={physics.sleepThreshold}
                        min={0.01}
                        max={0.5}
                        step={0.01}
                        onChange={(v) => { updatePhysicsPrefs({ sleepThreshold: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Máx. de pares de contato"
                        desc="Limite de colisões simultâneas resolvidas por frame."
                        value={physics.maxContactPairs}
                        min={32}
                        max={2048}
                        step={32}
                        onChange={(v) => { updatePhysicsPrefs({ maxContactPairs: v }); markSaved(); }}
                      />
                      <ToggleRow
                        title="Mostrar formas de colisão no Play Mode"
                        desc="Mantém contornos de colisão visíveis ao executar a cena."
                        checked={physics.showCollisionShapesOnPlay}
                        onChange={(v) => choose(() => updatePhysicsPrefs({ showCollisionShapesOnPlay: v }))}
                      />
                      <ToggleRow
                        title="Gerar colisores ao importar"
                        desc="Cria cápsula para personagens rigados e caixa para malhas estáticas."
                        checked={importDefaults.generateColliders}
                        onChange={(v) => choose(() => updateImportDefaults({ generateColliders: v }))}
                      />
                    </div>
                    {project && (
                      <div className="settings-apply-bar">
                        <button type="button" className="btn small primary" onClick={applyPhysicsToProject}>
                          <PrismIcons.Check size={12} /> Aplicar Física ao Projeto Atual ({project.name})
                        </button>
                      </div>
                    )}
                  </section>

                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Camadas de Colisão</h3>
                      <p>Nomes legíveis para organizar filtros de colisão (estilo Godot 4).</p>
                    </div>
                    <div className="settings-layers-grid">
                      {physics.collisionLayers.map((layerName, i) => (
                        <label key={i} className="settings-layer-item">
                          <span>L{i + 1}</span>
                          <input
                            className="input"
                            value={layerName}
                            onChange={(e) => {
                              const next = [...physics.collisionLayers];
                              next[i] = e.target.value;
                              updatePhysicsPrefs({ collisionLayers: next });
                              markSaved();
                            }}
                          />
                        </label>
                      ))}
                    </div>
                  </section>
                </div>
              )}

              {effectiveTab === 'audio' && (
                <div className="settings-stack">
                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Mixer &amp; Barramentos de Áudio</h3>
                      <p>
                        Aplicado imediatamente ao Web Audio Engine
                        {audioEngine.getSampleRate() ? ` · ${audioEngine.getSampleRate()} Hz` : ''}.
                      </p>
                    </div>
                    <div className="settings-rows">
                      <div className="settings-row">
                        <div>
                          <b>{t('interfaceSound')}</b>
                          <span>{t('interfaceSoundDesc')}</span>
                        </div>
                        <SoundToggle />
                      </div>
                      <ToggleRow
                        title="Silenciar tudo (Mute)"
                        desc="Silencia instantaneamente todos os barramentos de áudio."
                        checked={audio.muted}
                        onChange={(v) => choose(() => updateAudioPrefs({ muted: v }))}
                      />
                      <RangeRow
                        title="Volume Master"
                        desc="Ganho geral da engine."
                        value={audio.masterVolume}
                        min={0}
                        max={2}
                        step={0.05}
                        suffix="x"
                        onChange={(v) => { updateAudioPrefs({ masterVolume: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Música"
                        desc="Barramento de trilhas e música de fundo."
                        value={audio.musicVolume}
                        min={0}
                        max={2}
                        step={0.05}
                        suffix="x"
                        onChange={(v) => { updateAudioPrefs({ musicVolume: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Efeitos (SFX)"
                        desc="Passos, impactos, interações e efeitos sonoros."
                        value={audio.sfxVolume}
                        min={0}
                        max={2}
                        step={0.05}
                        suffix="x"
                        onChange={(v) => { updateAudioPrefs({ sfxVolume: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Diálogo / Voz"
                        desc="Vozes e narração sincronizada."
                        value={audio.dialogueVolume}
                        min={0}
                        max={2}
                        step={0.05}
                        suffix="x"
                        onChange={(v) => { updateAudioPrefs({ dialogueVolume: v }); markSaved(); }}
                      />
                      <div className="settings-row">
                        <div>
                          <b>Modelo de atenuação 3D</b>
                          <span>Curva padrão de queda de volume com a distância.</span>
                        </div>
                        <div className="settings-segment">
                          {(['linear', 'inverse', 'exponential'] as const).map((dm) => (
                            <button
                              key={dm}
                              type="button"
                              className={audio.distanceModel === dm ? 'active' : ''}
                              onClick={() => choose(() => updateAudioPrefs({ distanceModel: dm }))}
                            >
                              {dm === 'linear' ? 'Linear' : dm === 'inverse' ? 'Inverso' : 'Exponencial'}
                            </button>
                          ))}
                        </div>
                      </div>
                      <RangeRow
                        title="Polifonia máxima"
                        desc="Quantidade máxima de vozes simultâneas reproduzidas pelo motor de áudio."
                        min={8}
                        max={128}
                        step={4}
                        value={audio.maxPolyphony}
                        onChange={(v) => { updateAudioPrefs({ maxPolyphony: v }); markSaved(); }}
                      />
                      <RangeRow
                        title="Intensidade de panorâmica espacial"
                        desc="Controla o quão marcada é a separação estéreo/3D por posição."
                        min={0}
                        max={2}
                        step={0.05}
                        value={audio.spatialPanningStrength}
                        suffix="x"
                        onChange={(v) => { updateAudioPrefs({ spatialPanningStrength: v }); markSaved(); }}
                      />
                    </div>
                    <div className="settings-apply-bar">
                      <button type="button" className="btn small" onClick={() => { audioEngine.unlock(); audioEngine.playTestTone('sfx'); }}>
                        <PrismIcons.Volume size={12} /> Testar SFX
                      </button>
                      <button type="button" className="btn small" onClick={() => { audioEngine.unlock(); audioEngine.playTestTone('music'); }}>
                        <PrismIcons.Music size={12} /> Testar Música
                      </button>
                      {project && (
                        <button type="button" className="btn small primary" onClick={applyAudioToProject}>
                          <PrismIcons.Check size={12} /> Salvar no Projeto
                        </button>
                      )}
                    </div>
                  </section>
                </div>
              )}

              {effectiveTab === 'resources' && (
                <div className="settings-stack">
                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Recursos &amp; Otimização</h3>
                      <p>Gerencie texturas, filtragem e limpeza automática de ativos não utilizados.</p>
                    </div>
                    <div className="settings-rows">
                      <ToggleRow
                        title="Limpar recursos órfãos ao salvar"
                        desc="Remove materiais e texturas sem uso automaticamente."
                        checked={resources.autoPruneOnSave}
                        onChange={(v) => choose(() => updateResourcesPrefs({ autoPruneOnSave: v }))}
                      />
                      <div className="settings-row">
                        <div>
                          <b>Resolução máxima padrão de textura</b>
                          <span>Limite recomendado para manter baixo uso de VRAM.</span>
                        </div>
                        <div className="settings-segment">
                          {([512, 1024, 2048, 4096] as const).map((sz) => (
                            <button
                              key={sz}
                              type="button"
                              className={resources.maxTextureSize === sz ? 'active' : ''}
                              onClick={() => choose(() => updateResourcesPrefs({ maxTextureSize: sz }))}
                            >
                              {sz}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="settings-row">
                        <div>
                          <b>Filtragem padrão de textura</b>
                          <span>Nearest preserva pixels nítidos em jogos pixel art / retro.</span>
                        </div>
                        <div className="settings-segment">
                          {(['linear', 'nearest'] as const).map((f) => (
                            <button
                              key={f}
                              type="button"
                              className={resources.textureFilter === f ? 'active' : ''}
                              onClick={() => choose(() => updateResourcesPrefs({ textureFilter: f }))}
                            >
                              {f === 'linear' ? 'Linear' : 'Nearest'}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="settings-row">
                        <div>
                          <b>Filtragem anisotrópica</b>
                          <span>Melhora nitidez de texturas vistas em ângulo raso.</span>
                        </div>
                        <div className="settings-segment">
                          {([1, 2, 4, 8, 16] as const).map((a) => (
                            <button
                              key={a}
                              type="button"
                              className={resources.textureAnisotropy === a ? 'active' : ''}
                              onClick={() => choose(() => updateResourcesPrefs({ textureAnisotropy: a }))}
                            >
                              {a}x
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                    {project && (
                      <div className="settings-apply-bar">
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => {
                            const res = pruneUnusedResources();
                            setPruneMsg(`Removidos ${res.removedMaterials} material(is) e ${res.removedTextures} textura(s) sem uso.`);
                          }}
                        >
                          <PrismIcons.Trash size={12} /> Limpar recursos sem uso agora
                        </button>
                        {pruneMsg && <span className="settings-inline-note">{pruneMsg}</span>}
                      </div>
                    )}
                  </section>
                </div>
              )}

              {effectiveTab === 'import' && (
                <div className="settings-stack">
                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Padrões de Importação 3D (GLB / GLTF / FBX / OBJ)</h3>
                      <p>Aplicados automaticamente ao importar modelos pelo topo, drag-and-drop, explorador ou navegador de modelos.</p>
                    </div>
                    <div className="settings-rows">
                      <RangeRow
                        title="Escala de unidade padrão"
                        desc="Multiplicador aplicado caso o modelo não seja normalizado."
                        value={importDefaults.unitScale}
                        min={0.01}
                        max={10}
                        step={0.01}
                        suffix="x"
                        onChange={(v) => { updateImportDefaults({ unitScale: v }); markSaved(); }}
                      />
                      <ToggleRow
                        title="Normalizar escala automaticamente"
                        desc="Ajusta modelos importados para escala humana/cenário realista em metros."
                        checked={importDefaults.autoNormalizeScale}
                        onChange={(v) => choose(() => updateImportDefaults({ autoNormalizeScale: v }))}
                      />
                      <ToggleRow
                        title="Centralizar origem (X/Z)"
                        desc="Posiciona o pivô do modelo no centro da sua base."
                        checked={importDefaults.centerOrigin}
                        onChange={(v) => choose(() => updateImportDefaults({ centerOrigin: v }))}
                      />
                      <ToggleRow
                        title="Apoiar no chão (Y = 0)"
                        desc="Desloca o modelo verticalmente para tocar o plano do solo."
                        checked={importDefaults.placeOnFloor}
                        onChange={(v) => choose(() => updateImportDefaults({ placeOnFloor: v }))}
                      />
                      <ToggleRow
                        title="Importar esqueleto e animações"
                        desc="Detecta armatures, ossos e todos os clipes de animação embutidos."
                        checked={importDefaults.importAnimations}
                        onChange={(v) => choose(() => updateImportDefaults({ importAnimations: v }))}
                      />
                      <ToggleRow
                        title="Vincular estados automaticamente (Idle / Walk / Run / Jump)"
                        desc="Conecta animações detectadas ao controlador de personagem pelo nome do clipe."
                        checked={importDefaults.autoBindCharacterStates}
                        onChange={(v) => choose(() => updateImportDefaults({ autoBindCharacterStates: v }))}
                      />
                      <ToggleRow
                        title="Materiais dupla-face (DoubleSided)"
                        desc="Renderiza ambos os lados das faces em malhas finas."
                        checked={importDefaults.doubleSidedMaterials}
                        onChange={(v) => choose(() => updateImportDefaults({ doubleSidedMaterials: v }))}
                      />
                      <ToggleRow
                        title="Gerar colisores automaticamente"
                        desc="Adiciona cápsula em personagens rigados e caixa em malhas estáticas."
                        checked={importDefaults.generateColliders}
                        onChange={(v) => choose(() => updateImportDefaults({ generateColliders: v }))}
                      />
                      <RangeRow
                        title="FPS de amostragem de animações"
                        desc="Taxa usada para converter curvas de animação importadas."
                        value={importDefaults.animSamplingFps}
                        min={12}
                        max={60}
                        step={1}
                        suffix=" fps"
                        onChange={(v) => { updateImportDefaults({ animSamplingFps: v }); markSaved(); }}
                      />
                    </div>
                  </section>
                </div>
              )}

              {effectiveTab === 'network' && (
                <div className="settings-stack">
                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Rede &amp; Colaboração</h3>
                      <p>Timeouts de requisições, reconexão automática e modo offline.</p>
                    </div>
                    <div className="settings-rows">
                      <RangeRow
                        title="Timeout de requisições"
                        desc="Tempo limite antes de cancelar operações de rede."
                        value={network.requestTimeoutMs}
                        min={2000}
                        max={30000}
                        step={1000}
                        suffix=" ms"
                        onChange={(v) => { updateNetworkPrefs({ requestTimeoutMs: v }); markSaved(); }}
                      />
                      <ToggleRow
                        title="Reconexão automática na colaboração"
                        desc="Tenta restabelecer sessões WebSocket após quedas breves."
                        checked={network.autoReconnectCollab}
                        onChange={(v) => choose(() => updateNetworkPrefs({ autoReconnectCollab: v }))}
                      />
                      <ToggleRow
                        title="Modo offline"
                        desc="Evita chamadas externas e usa apenas recursos locais."
                        checked={network.offlineMode}
                        onChange={(v) => choose(() => updateNetworkPrefs({ offlineMode: v }))}
                      />
                      <div className="settings-row">
                        <div>
                          <b>Servidor PS Engine (API)</b>
                          <span>
                            Endereço do backend que entrega Fab, colaboração, multiplayer e sincronização.
                            {getApiBase() ? ` Em uso: ${getApiBase()}` : ' Em uso: servidor integrado do app.'}
                          </span>
                        </div>
                        <div className="settings-inline-field">
                          <input
                            className="input settings-url-input"
                            placeholder="https://api.seu-dominio.com"
                            value={apiBaseValue}
                            onChange={(e) => setApiBaseValue(e.target.value)}
                            onBlur={() => { setApiBase(apiBaseValue); setApiProbe(null); }}
                          />
                          <button
                            type="button"
                            className="btn btn-ghost"
                            disabled={apiBusy}
                            onClick={async () => {
                              setApiBusy(true);
                              setApiBase(apiBaseValue);
                              const result = await probeApiBase(apiBaseValue);
                              setApiProbe(result);
                              setApiBusy(false);
                            }}
                          >
                            {apiBusy ? 'Testando…' : 'Testar'}
                          </button>
                        </div>
                      </div>
                      {apiProbe ? (
                        <p className={`settings-hint ${apiProbe.ok ? 'is-ok' : 'is-error'}`}>
                          {apiProbe.ok ? '✔' : '✖'} {apiProbe.message}
                        </p>
                      ) : null}
                      <div className="settings-row">
                        <div>
                          <b>URL customizada do servidor Collab</b>
                          <span>Opcional. Deixe vazio para usar o servidor integrado.</span>
                        </div>
                        <input
                          className="input settings-url-input"
                          placeholder="ws://localhost:3000"
                          value={network.collabServerUrl}
                          onChange={(e) => { updateNetworkPrefs({ collabServerUrl: e.target.value }); markSaved(); }}
                        />
                      </div>
                    </div>
                  </section>
                </div>
              )}

              {effectiveTab === 'exportPrefs' && (
                <div className="settings-stack">
                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Padrões de Exportação</h3>
                      <p>Preferências aplicadas ao gerar builds Web, PWA, Android ou Desktop.</p>
                    </div>
                    <div className="settings-rows">
                      <div className="settings-row">
                        <div>
                          <b>Plataforma padrão</b>
                          <span>Selecionada automaticamente ao abrir o diálogo de exportação.</span>
                        </div>
                        <div className="settings-select-compact">
                          <SelectField
                            value={exportPrefs.defaultPlatform}
                            onChange={(v) => choose(() => updateExportPrefs({ defaultPlatform: v as typeof exportPrefs.defaultPlatform }))}
                            searchable={false}
                            options={[
                              { value: 'web', label: 'Web / HTML5 / PWA' },
                              { value: 'android', label: 'Android (Capacitor)' },
                              { value: 'windows', label: 'Windows' },
                              { value: 'linux', label: 'Linux' },
                              { value: 'macos', label: 'macOS' },
                              { value: 'ios', label: 'iOS' },
                            ]}
                          />
                        </div>
                      </div>
                      <ToggleRow
                        title="Minificar saída de exportação"
                        desc="Reduz o tamanho do HTML e scripts gerados no build final."
                        checked={exportPrefs.minifyExports}
                        onChange={(v) => choose(() => updateExportPrefs({ minifyExports: v }))}
                      />
                      <ToggleRow
                        title="Incluir símbolos de depuração"
                        desc="Mantém nomes legíveis e logs extras úteis para testar builds."
                        checked={exportPrefs.includeDebugSymbols}
                        onChange={(v) => choose(() => updateExportPrefs({ includeDebugSymbols: v }))}
                      />
                      <ToggleRow
                        title="Incluir VM PRISM Script offline"
                        desc="Empacota a VM bytecode nativa no jogo exportado sem dependências externas."
                        checked={exportPrefs.bundleOfflinePrismScript}
                        onChange={(v) => choose(() => updateExportPrefs({ bundleOfflinePrismScript: v }))}
                      />
                      <ToggleRow
                        title="Comprimir ativos na exportação"
                        desc="Reduz o tamanho total do pacote exportado."
                        checked={exportPrefs.compressAssets}
                        onChange={(v) => choose(() => updateExportPrefs({ compressAssets: v }))}
                      />
                    </div>
                  </section>
                </div>
              )}

              {effectiveTab === 'debug' && (
                <div className="settings-stack">
                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Depuração &amp; Diagnóstico</h3>
                      <p>Overlays em tempo real na viewport e ferramentas de inspeção do Play Mode.</p>
                    </div>
                    <div className="settings-rows">
                      <ToggleRow
                        title="Mostrar HUD de FPS & Estatísticas"
                        desc="Exibe FPS, tempo de frame, draw calls, triângulos e controles conectados na viewport."
                        checked={debug.showStats}
                        onChange={(v) => applyDebugToProject({ showStats: v })}
                      />
                      <ToggleRow
                        title="Mostrar gráfico de frame time"
                        desc="Complementa o HUD de FPS com histórico visual de variação."
                        checked={debug.showFrameGraph}
                        onChange={(v) => applyDebugToProject({ showFrameGraph: v })}
                      />
                      <ToggleRow
                        title="Sobreposição Wireframe na viewport"
                        desc="Exibe a malha triangular dos objetos para inspecionar topologia."
                        checked={debug.showWireframeOverlay}
                        onChange={(v) => applyDebugToProject({ showWireframeOverlay: v })}
                      />
                      <ToggleRow
                        title="Mostrar colisores de física"
                        desc="Desenha caixas, esferas e cápsulas de colisão na cena."
                        checked={debug.showPhysicsColliders}
                        onChange={(v) => applyDebugToProject({ showPhysicsColliders: v })}
                      />
                      <ToggleRow
                        title="Mostrar esqueleto durante o Play Mode"
                        desc="Exibe os ossos e juntas do rig enquanto o personagem se move."
                        checked={debug.showPlaySkeleton}
                        onChange={(v) => applyDebugToProject({ showPlaySkeleton: v })}
                      />
                      <ToggleRow
                        title="Mostrar eixos principais (XYZ)"
                        desc="Mantém visível o gizmo de eixos na viewport 3D."
                        checked={debug.showAxes}
                        onChange={(v) => applyDebugToProject({ showAxes: v })}
                      />
                      <ToggleRow
                        title="Guias de área segura (Safe Area)"
                        desc="Útil para verificar margens de notch/botões em celulares."
                        checked={debug.showSafeAreaGuides}
                        onChange={(v) => applyDebugToProject({ showSafeAreaGuides: v })}
                      />
                      <ToggleRow
                        title="Pausar VM PRISM Script ao ocorrer erro em script"
                        desc="Interrompe automaticamente o Play Mode para inspecionar variáveis."
                        checked={debug.breakOnScriptError}
                        onChange={(v) => applyDebugToProject({ breakOnScriptError: v })}
                      />
                      <ToggleRow
                        title="Logs detalhados (Verbose)"
                        desc="Registra mais eventos de importação, física e runtime no console."
                        checked={debug.verboseLogs}
                        onChange={(v) => applyDebugToProject({ verboseLogs: v })}
                      />
                    </div>
                  </section>
                </div>
              )}

              {effectiveTab === 'system' && (
                <div className="settings-stack">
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
                            .join('') || <PrismIcons.Person size={16} />}
                        </div>
                        <div className="settings-account-info">
                          <b>{user.name}</b>
                          <span>{user.email}</span>
                        </div>
                        {onLogout && (
                          <button type="button" className="btn small" onClick={() => { close(); onLogout(); }}>
                            <PrismIcons.LogOut size={13} /> Sair da conta
                          </button>
                        )}
                      </div>
                    </section>
                  )}

                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>{t('engineVersion')}</h3>
                      <p>{t('engineVersionDesc')}</p>
                    </div>
                    <div className="hub-active-banner">
                      <div className="hub-active-meta">
                        <span className="hub-version-num">{activeRelease.version}</span>
                        <span className="hub-version-sep" aria-hidden="true">·</span>
                        <span className="hub-channel-text">{t('engineVersionChannelLts')}</span>
                        <span className="hub-version-sep" aria-hidden="true">·</span>
                        <span className="hub-date-text">{activeRelease.releasedAt}</span>
                      </div>
                      <button
                        type="button"
                        className="hub-active-flag"
                        onClick={() => choose(() => setEngineVersion(activeRelease.id))}
                      >
                        {engineVersion === activeRelease.id ? t('engineVersionSelected') : activeRelease.version}
                      </button>
                    </div>
                  </section>

                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Backup das Configurações</h3>
                      <p>Exporte ou importe todas as preferências do editor, atalhos e Input Map em JSON.</p>
                    </div>
                    <div className="settings-actions">
                      <button type="button" className="btn small" onClick={handleExportJson}>
                        <PrismIcons.Download size={13} /> Exportar JSON
                      </button>
                      <button type="button" className="btn small" onClick={() => importJsonRef.current?.click()}>
                        <PrismIcons.Upload size={13} /> Importar JSON
                      </button>
                      <input
                        ref={importJsonRef}
                        type="file"
                        accept="application/json,.json"
                        hidden
                        onChange={(e) => void handleImportJson(e.target.files?.[0])}
                      />
                    </div>
                    {jsonStatus && <div className="settings-inline-note">{jsonStatus}</div>}
                  </section>

                  <section className="settings-section">
                    <div className="settings-section-head">
                      <h3>Institucional &amp; Legal</h3>
                      <p>DMC Studio Power · PS Engine · Créditos oficiais permanentes e licenças de código aberto.</p>
                    </div>
                    <div className="settings-actions">
                      <button type="button" className="btn small" onClick={() => { close(); openAboutLegal('about'); }}>
                        <PrismIcons.Info size={13} /> Sobre
                      </button>
                      <button type="button" className="btn small" onClick={() => { close(); openAboutLegal('credits'); }}>
                        <PrismIcons.Medal size={13} /> Créditos &amp; Licenças
                      </button>
                      <button type="button" className="btn small" onClick={() => { close(); openAboutLegal('terms'); }}>
                        <PrismIcons.FileText size={13} /> Termos de Uso
                      </button>
                      <button type="button" className="btn small" onClick={() => { close(); openAboutLegal('privacy'); }}>
                        <PrismIcons.Shield size={13} /> Privacidade
                      </button>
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
                        <PrismIcons.Undo size={13} /> {t('reset')}
                      </button>
                      <button
                        type="button"
                        className="btn danger"
                        onClick={() => { close(); onCloseApp(); }}
                      >
                        <PrismIcons.Power size={13} /> {t('closeApp')}
                      </button>
                    </div>
                  </section>
                </div>
              )}
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
