import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2, Copy, Download, Globe, ImagePlus, Info, Laptop, Monitor, Plus,
  Smartphone, Terminal, Trash2, Upload, X,
} from 'lucide-react';
import { useStudio } from '../../store/studioStore';
import type { ExportPlatform, ExportPreset } from '../../types';
import {
  ANDROID_PERMISSIONS,
  PLATFORM_META,
  createDefaultPreset,
  downloadPresetJson,
  runPresetExport,
} from '../../engine/export/projectExporter';
import { cloneObjectDeep, uid } from '../../lib/utils';

const PLATFORM_ORDER: ExportPlatform[] = ['windows', 'linux', 'android', 'ios', 'macos', 'web'];

function PlatformIcon({ platform, size = 15 }: { platform: ExportPlatform; size?: number }) {
  switch (platform) {
    case 'windows': return <Monitor size={size} />;
    case 'linux': return <Terminal size={size} />;
    case 'android': return <Smartphone size={size} />;
    case 'ios': return <Smartphone size={size} />;
    case 'macos': return <Laptop size={size} />;
    case 'web': return <Globe size={size} />;
  }
}

export function ExportProjectDialog({ onClose }: { onClose: () => void }) {
  const project = useStudio((s) => s.project);
  const mutate = useStudio((s) => s.mutate);
  const presets = project?.exportPresets ?? [];

  const [selectedId, setSelectedId] = useState<string | null>(() => presets[0]?.id ?? null);
  const [addOpen, setAddOpen] = useState(false);
  const [tab, setTab] = useState<'general' | 'platform' | 'icon'>('general');
  const [exporting, setExporting] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const iconInputRef = useRef<HTMLInputElement>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!presets.length) {
      if (selectedId !== null) setSelectedId(null);
      return;
    }
    if (!selectedId || !presets.some((p) => p.id === selectedId)) {
      setSelectedId(presets[0].id);
    }
  }, [presets, selectedId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (addOpen) setAddOpen(false);
        else onClose();
      }
    };
    const onDown = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [addOpen, onClose]);

  if (!project) return null;

  const selected = presets.find((p) => p.id === selectedId) ?? null;

  const addPreset = (platform: ExportPlatform) => {
    const next = createDefaultPreset(platform, project);
    mutate(`Adicionar preset de exportação ${PLATFORM_META[platform].label}`, (proj) => {
      proj.exportPresets = [...(proj.exportPresets ?? []), next];
    });
    setSelectedId(next.id);
    setTab('platform');
    setAddOpen(false);
    setStatus(null);
  };

  const updateSelected = (updater: (p: ExportPreset) => void) => {
    if (!selected) return;
    mutate('Atualizar preset de exportação', (proj) => {
      const list = proj.exportPresets ?? [];
      const target = list.find((p) => p.id === selected.id);
      if (target) updater(target);
    }, true);
  };

  const duplicateSelected = () => {
    if (!selected) return;
    const copy = cloneObjectDeep(selected);
    copy.id = uid('exp_');
    copy.name = `${selected.name} (cópia)`;
    mutate('Duplicar preset de exportação', (proj) => {
      proj.exportPresets = [...(proj.exportPresets ?? []), copy];
    });
    setSelectedId(copy.id);
  };

  const deleteSelected = () => {
    if (!selected) return;
    const id = selected.id;
    mutate('Remover preset de exportação', (proj) => {
      proj.exportPresets = (proj.exportPresets ?? []).filter((p) => p.id !== id);
    });
    setStatus(null);
  };

  const handleIconUpload = (file: File | null) => {
    if (!file || !selected) return;
    if (!file.type.startsWith('image/')) {
      setStatus({ ok: false, text: 'Selecione um arquivo de imagem válido (PNG, JPG ou WebP).' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      updateSelected((p) => { p.iconDataUrl = dataUrl; });
      setStatus({ ok: true, text: `Ícone “${file.name}” aplicado ao preset.` });
    };
    reader.readAsDataURL(file);
    if (iconInputRef.current) iconInputRef.current.value = '';
  };

  const togglePermission = (perm: string) => {
    if (!selected) return;
    updateSelected((p) => {
      const has = p.android.permissions.includes(perm);
      p.android.permissions = has
        ? p.android.permissions.filter((x) => x !== perm)
        : [...p.android.permissions, perm];
    });
  };

  const handleExport = async () => {
    if (!selected || exporting) return;
    setExporting(true);
    setStatus(null);
    try {
      const filename = await runPresetExport(project, selected);
      setStatus({
        ok: true,
        text:
          selected.platform === 'web' && !selected.web.pwaManifest && !selected.web.offlineCache
            ? `Exportação real concluída: ${filename} (pronto para abrir no navegador).`
            : `Pacote real exportado: ${filename} (com configs nativas, ícone e guia de build).`,
      });
    } catch (e: unknown) {
      setStatus({
        ok: false,
        text: e instanceof Error ? e.message : 'Falha ao gerar o pacote de exportação.',
      });
    } finally {
      setExporting(false);
    }
  };

  const exportButtonLabel = () => {
    if (!selected) return 'Exportar';
    if (exporting) return 'Exportando...';
    if (selected.platform === 'android') {
      return `Exportar pacote ${selected.android.format.toUpperCase()} (.zip)`;
    }
    if (selected.platform === 'windows') return 'Exportar pacote Windows (.zip)';
    if (selected.platform === 'linux') return 'Exportar pacote Linux (.zip)';
    if (selected.platform === 'ios') return 'Exportar pacote App Store (.zip)';
    if (selected.platform === 'macos') return 'Exportar pacote macOS (.zip)';
    if (selected.web.pwaManifest || selected.web.offlineCache) return 'Exportar Web PWA (.zip)';
    return 'Exportar Web (.html)';
  };

  return (
    <div
      className="exp-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="exp-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="exp-dialog">
        <header className="exp-head">
          <div>
            <h2 id="exp-title">Exportar Projeto</h2>
            <span className="exp-sub">{project.name} · {project.engineMode === '2d' ? '2D' : '3D'}</span>
          </div>
          <button type="button" className="g4-close" onClick={onClose} aria-label="Fechar">
            <X size={16} />
          </button>
        </header>

        <div className="exp-body">
          {/* Left: Presets */}
          <aside className="exp-sidebar">
            <div className="exp-side-top" ref={addMenuRef}>
              <span>Presets</span>
              <button
                type="button"
                className="exp-add-btn"
                onClick={() => setAddOpen((v) => !v)}
              >
                <Plus size={13} />
                <span>Adicionar</span>
              </button>

              {addOpen && (
                <div className="exp-add-menu" role="menu" aria-label="Adicionar dispositivo">
                  {PLATFORM_ORDER.map((pl) => (
                    <button
                      key={pl}
                      type="button"
                      role="menuitem"
                      className="exp-add-item"
                      onClick={() => addPreset(pl)}
                    >
                      <PlatformIcon platform={pl} size={14} />
                      <div className="exp-add-text">
                        <b>{PLATFORM_META[pl].label}</b>
                        <span>{PLATFORM_META[pl].subtitle}</span>
                      </div>
                      <span className="exp-add-badge">{PLATFORM_META[pl].badge}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="exp-preset-list">
              {presets.length === 0 ? (
                <div className="exp-preset-empty">
                  Nenhum dispositivo adicionado. Clique em <b>Adicionar</b>.
                </div>
              ) : (
                presets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`exp-preset-item${selectedId === p.id ? ' active' : ''}`}
                    onClick={() => { setSelectedId(p.id); setStatus(null); }}
                  >
                    <span className="exp-preset-icon">
                      {p.iconDataUrl ? (
                        <img src={p.iconDataUrl} alt="" />
                      ) : (
                        <PlatformIcon platform={p.platform} size={14} />
                      )}
                    </span>
                    <div className="exp-preset-info">
                      <b>{p.name}</b>
                      <span>
                        {PLATFORM_META[p.platform].label}
                        {p.platform === 'android' ? ` · ${p.android.format.toUpperCase()}` : ''}
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>

            {selected && (
              <div className="exp-side-actions">
                <button type="button" className="g4-browse-btn exp-mini-btn" onClick={duplicateSelected} title="Duplicar preset">
                  <Copy size={12} /> Duplicar
                </button>
                <button type="button" className="g4-browse-btn exp-mini-btn danger" onClick={deleteSelected} title="Remover preset">
                  <Trash2 size={12} /> Remover
                </button>
              </div>
            )}
          </aside>

          {/* Right: Empty state or manual preset config */}
          <section className="exp-main">
            {!selected ? (
              <div className="exp-empty-stage">
                <div className="exp-empty-box">
                  <Download size={28} strokeWidth={1.5} />
                  <h3>Nenhum preset de exportação configurado</h3>
                  <p>
                    Clique em <b>Adicionar</b> para escolher o dispositivo de destino (Windows, Android APK/AAB, iOS App Store, macOS ou Web) e configurar tudo manualmente.
                  </p>
                  <button
                    type="button"
                    className="g4-btn-create exp-empty-add"
                    onClick={() => setAddOpen(true)}
                  >
                    <Plus size={14} /> Adicionar dispositivo
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="exp-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'general'}
                    className={tab === 'general' ? 'active' : ''}
                    onClick={() => setTab('general')}
                  >
                    Geral
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'platform'}
                    className={tab === 'platform' ? 'active' : ''}
                    onClick={() => setTab('platform')}
                  >
                    {PLATFORM_META[selected.platform].label}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'icon'}
                    className={tab === 'icon' ? 'active' : ''}
                    onClick={() => setTab('icon')}
                  >
                    Ícone do Projeto
                  </button>
                </div>

                <div className="exp-fields">
                  {tab === 'general' && (
                    <div className="exp-grid">
                      <label className="g4-field">
                        <span className="g4-label">Nome do Preset</span>
                        <input
                          className="g4-input"
                          value={selected.name}
                          onChange={(e) => updateSelected((p) => { p.name = e.target.value; })}
                        />
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">Nome do Aplicativo / Jogo</span>
                        <input
                          className="g4-input"
                          value={selected.appName}
                          onChange={(e) => updateSelected((p) => { p.appName = e.target.value; })}
                        />
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">Versão (Version Name)</span>
                        <input
                          className="g4-input"
                          placeholder="1.0.0"
                          value={selected.versionName}
                          onChange={(e) => updateSelected((p) => { p.versionName = e.target.value; })}
                        />
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">Build / Version Code</span>
                        <input
                          className="g4-input"
                          type="number"
                          min={1}
                          value={selected.versionCode}
                          onChange={(e) => updateSelected((p) => { p.versionCode = Math.max(1, Number(e.target.value) || 1); })}
                        />
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">Autor / Empresa</span>
                        <input
                          className="g4-input"
                          value={selected.author}
                          onChange={(e) => updateSelected((p) => { p.author = e.target.value; })}
                        />
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">Copyright</span>
                        <input
                          className="g4-input"
                          value={selected.copyright}
                          onChange={(e) => updateSelected((p) => { p.copyright = e.target.value; })}
                        />
                      </label>
                      <label className="g4-field exp-span-2">
                        <span className="g4-label">Descrição</span>
                        <textarea
                          className="g4-input exp-textarea"
                          rows={2}
                          value={selected.description}
                          onChange={(e) => updateSelected((p) => { p.description = e.target.value; })}
                        />
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">Orientação</span>
                        <select
                          className="g4-input"
                          value={selected.orientation}
                          onChange={(e) => updateSelected((p) => { p.orientation = e.target.value as ExportPreset['orientation']; })}
                        >
                          <option value="landscape">Paisagem (Landscape)</option>
                          <option value="portrait">Retrato (Portrait)</option>
                          <option value="any">Automática (Qualquer)</option>
                        </select>
                      </label>
                      <label className="exp-check exp-check-bottom">
                        <input
                          type="checkbox"
                          checked={selected.fullscreen}
                          onChange={(e) => updateSelected((p) => { p.fullscreen = e.target.checked; })}
                        />
                        <span>Iniciar em tela cheia</span>
                      </label>
                    </div>
                  )}

                  {tab === 'platform' && selected.platform === 'windows' && (
                    <div className="exp-grid">
                      <label className="g4-field">
                        <span className="g4-label">Nome do Executável (.exe)</span>
                        <input
                          className="g4-input"
                          value={selected.windows.binaryName}
                          onChange={(e) => updateSelected((p) => { p.windows.binaryName = e.target.value; })}
                        />
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">Arquitetura</span>
                        <select
                          className="g4-input"
                          value={selected.windows.arch}
                          onChange={(e) => updateSelected((p) => { p.windows.arch = e.target.value as ExportPreset['windows']['arch']; })}
                        >
                          <option value="x64">64-bit (x64)</option>
                          <option value="ia32">32-bit (x86)</option>
                          <option value="arm64">ARM64</option>
                        </select>
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">Formato de Distribuição</span>
                        <select
                          className="g4-input"
                          value={selected.windows.packaging}
                          onChange={(e) => updateSelected((p) => { p.windows.packaging = e.target.value as ExportPreset['windows']['packaging']; })}
                        >
                          <option value="nsis">Instalador Windows (.exe NSIS)</option>
                          <option value="portable">Executável Portátil (.exe)</option>
                        </select>
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">Subsistema</span>
                        <select
                          className="g4-input"
                          value={selected.windows.subsystem}
                          onChange={(e) => updateSelected((p) => { p.windows.subsystem = e.target.value as ExportPreset['windows']['subsystem']; })}
                        >
                          <option value="gui">Windows GUI (sem console)</option>
                          <option value="console">Console (com janela de logs)</option>
                        </select>
                      </label>
                      <div className="exp-note exp-span-2">
                        <Info size={14} />
                        <span>
                          O navegador gera o pacote real de build Windows (<code>electron-builder.json</code>, <code>main.js</code>, <code>package.json</code>, ícone e jogo). Execute <code>npm install && npm run build</code> para compilar o <b>.exe</b> final assinado.
                        </span>
                      </div>
                    </div>
                  )}

                  {tab === 'platform' && selected.platform === 'linux' && (() => {
                    const lin = selected.linux ?? {
                      binaryName: selected.appName.toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'meu-jogo',
                      arch: 'x64' as const,
                      packaging: 'AppImage' as const,
                      category: 'Game',
                    };
                    const updateLin = (patch: Partial<typeof lin>) =>
                      updateSelected((p) => { p.linux = { ...lin, ...patch }; });
                    return (
                      <div className="exp-grid">
                        <label className="g4-field">
                          <span className="g4-label">Nome do Binário</span>
                          <input
                            className="g4-input"
                            value={lin.binaryName}
                            onChange={(e) => updateLin({ binaryName: e.target.value })}
                          />
                        </label>
                        <label className="g4-field">
                          <span className="g4-label">Arquitetura</span>
                          <select
                            className="g4-input"
                            value={lin.arch}
                            onChange={(e) => updateLin({ arch: e.target.value as typeof lin.arch })}
                          >
                            <option value="x64">64-bit (x86_64)</option>
                            <option value="arm64">ARM64 (aarch64)</option>
                          </select>
                        </label>
                        <label className="g4-field">
                          <span className="g4-label">Empacotamento</span>
                          <select
                            className="g4-input"
                            value={lin.packaging}
                            onChange={(e) => updateLin({ packaging: e.target.value as typeof lin.packaging })}
                          >
                            <option value="AppImage">AppImage (Portátil universal)</option>
                            <option value="deb">Pacote Debian / Ubuntu (.deb)</option>
                            <option value="tar.gz">Arquivo compactado (.tar.gz)</option>
                          </select>
                        </label>
                        <label className="g4-field">
                          <span className="g4-label">Categoria Desktop (.desktop)</span>
                          <input
                            className="g4-input"
                            value={lin.category}
                            onChange={(e) => updateLin({ category: e.target.value })}
                          />
                        </label>
                        <div className="exp-note exp-span-2">
                          <Info size={14} />
                          <span>
                            Gera pacote Electron Builder para Linux (<code>electron-builder.json</code>, arquivo <code>.desktop</code>, ícone e jogo) pronto para gerar <b>.{lin.packaging}</b>.
                          </span>
                        </div>
                      </div>
                    );
                  })()}

                  {tab === 'platform' && selected.platform === 'android' && (
                    <div className="exp-grid">
                      <div className="g4-field exp-span-2">
                        <span className="g4-label">Formato de Exportação Android</span>
                        <div className="g4-mode-row">
                          <button
                            type="button"
                            className={`g4-mode-btn${selected.android.format === 'apk' ? ' active' : ''}`}
                            onClick={() => updateSelected((p) => { p.android.format = 'apk'; })}
                          >
                            <span>APK</span>
                            <small>Instalação direta</small>
                          </button>
                          <button
                            type="button"
                            className={`g4-mode-btn${selected.android.format === 'aab' ? ' active' : ''}`}
                            onClick={() => updateSelected((p) => { p.android.format = 'aab'; })}
                          >
                            <span>AAB</span>
                            <small>Google Play Store</small>
                          </button>
                        </div>
                      </div>
                      <label className="g4-field exp-span-2">
                        <span className="g4-label">Package Name (Application ID)</span>
                        <input
                          className="g4-input"
                          placeholder="com.empresa.meujogo"
                          value={selected.android.packageName}
                          onChange={(e) => updateSelected((p) => { p.android.packageName = e.target.value; })}
                        />
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">Min SDK</span>
                        <input
                          className="g4-input"
                          type="number"
                          min={21}
                          max={35}
                          value={selected.android.minSdk}
                          onChange={(e) => updateSelected((p) => { p.android.minSdk = Number(e.target.value) || 24; })}
                        />
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">Target SDK</span>
                        <input
                          className="g4-input"
                          type="number"
                          min={26}
                          max={35}
                          value={selected.android.targetSdk}
                          onChange={(e) => updateSelected((p) => { p.android.targetSdk = Number(e.target.value) || 34; })}
                        />
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">Caminho da Keystore (build local)</span>
                        <input
                          className="g4-input"
                          placeholder="keystore/release.jks"
                          value={selected.android.keystorePath}
                          onChange={(e) => updateSelected((p) => { p.android.keystorePath = e.target.value; })}
                        />
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">Alias da Keystore</span>
                        <input
                          className="g4-input"
                          placeholder="release"
                          value={selected.android.keystoreAlias}
                          onChange={(e) => updateSelected((p) => { p.android.keystoreAlias = e.target.value; })}
                        />
                      </label>
                      <label className="g4-field exp-span-2">
                        <span className="g4-label">Cor de fundo do ícone adaptativo</span>
                        <div className="exp-color-row">
                          <input
                            type="color"
                            value={selected.android.adaptiveIconBg}
                            onChange={(e) => updateSelected((p) => { p.android.adaptiveIconBg = e.target.value; })}
                          />
                          <input
                            className="g4-input"
                            value={selected.android.adaptiveIconBg}
                            onChange={(e) => updateSelected((p) => { p.android.adaptiveIconBg = e.target.value; })}
                          />
                        </div>
                      </label>
                      <div className="g4-field exp-span-2">
                        <span className="g4-label">Permissões do AndroidManifest.xml</span>
                        <div className="exp-perms">
                          {ANDROID_PERMISSIONS.map((perm) => (
                            <label key={perm.id} className="exp-check">
                              <input
                                type="checkbox"
                                checked={selected.android.permissions.includes(perm.id)}
                                onChange={() => togglePermission(perm.id)}
                              />
                              <span>{perm.label}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                      <div className="exp-note exp-span-2">
                        <Info size={14} />
                        <span>
                          Senhas da keystore não são salvas no projeto por segurança (use variáveis de ambiente no Gradle). O pacote inclui <code>AndroidManifest.xml</code>, <code>build.gradle</code>, ícone e guia para gerar o <b>.{selected.android.format}</b> real.
                        </span>
                      </div>
                    </div>
                  )}

                  {tab === 'platform' && selected.platform === 'ios' && (
                    <div className="exp-grid">
                      <label className="g4-field exp-span-2">
                        <span className="g4-label">Bundle Identifier</span>
                        <input
                          className="g4-input"
                          placeholder="com.empresa.meujogo"
                          value={selected.ios.bundleId}
                          onChange={(e) => updateSelected((p) => { p.ios.bundleId = e.target.value; })}
                        />
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">Apple Team ID</span>
                        <input
                          className="g4-input"
                          placeholder="ABCDE12345"
                          value={selected.ios.teamId}
                          onChange={(e) => updateSelected((p) => { p.ios.teamId = e.target.value; })}
                        />
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">iOS mínimo</span>
                        <input
                          className="g4-input"
                          placeholder="14.0"
                          value={selected.ios.minIosVersion}
                          onChange={(e) => updateSelected((p) => { p.ios.minIosVersion = e.target.value; })}
                        />
                      </label>
                      <label className="g4-field exp-span-2">
                        <span className="g4-label">Categoria da App Store</span>
                        <input
                          className="g4-input"
                          value={selected.ios.category}
                          onChange={(e) => updateSelected((p) => { p.ios.category = e.target.value; })}
                        />
                      </label>
                      <label className="g4-field exp-span-2">
                        <span className="g4-label">Descrição de uso de Câmera (NSCameraUsageDescription)</span>
                        <input
                          className="g4-input"
                          value={selected.ios.cameraUsage}
                          onChange={(e) => updateSelected((p) => { p.ios.cameraUsage = e.target.value; })}
                        />
                      </label>
                      <label className="g4-field exp-span-2">
                        <span className="g4-label">Descrição de uso de Microfone (NSMicrophoneUsageDescription)</span>
                        <input
                          className="g4-input"
                          value={selected.ios.microphoneUsage}
                          onChange={(e) => updateSelected((p) => { p.ios.microphoneUsage = e.target.value; })}
                        />
                      </label>
                      <label className="exp-check exp-span-2">
                        <input
                          type="checkbox"
                          checked={selected.ios.requiresFullScreen}
                          onChange={(e) => updateSelected((p) => { p.ios.requiresFullScreen = e.target.checked; })}
                        />
                        <span>Exigir tela cheia (UIRequiresFullScreen)</span>
                      </label>
                      <div className="exp-note exp-span-2">
                        <Info size={14} />
                        <span>
                          O pacote inclui <code>Info.plist</code>, <code>ExportOptions.plist</code> (App Store), <code>AppIcon-1024</code> e guia para arquivar e enviar pelo Xcode no macOS.
                        </span>
                      </div>
                    </div>
                  )}

                  {tab === 'platform' && selected.platform === 'macos' && (
                    <div className="exp-grid">
                      <label className="g4-field exp-span-2">
                        <span className="g4-label">Bundle Identifier</span>
                        <input
                          className="g4-input"
                          value={selected.macos.bundleId}
                          onChange={(e) => updateSelected((p) => { p.macos.bundleId = e.target.value; })}
                        />
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">macOS mínimo</span>
                        <input
                          className="g4-input"
                          value={selected.macos.minMacVersion}
                          onChange={(e) => updateSelected((p) => { p.macos.minMacVersion = e.target.value; })}
                        />
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">Arquitetura</span>
                        <select
                          className="g4-input"
                          value={selected.macos.arch}
                          onChange={(e) => updateSelected((p) => { p.macos.arch = e.target.value as ExportPreset['macos']['arch']; })}
                        >
                          <option value="universal">Universal (Apple Silicon + Intel)</option>
                          <option value="arm64">Apple Silicon (arm64)</option>
                          <option value="x64">Intel (x86_64)</option>
                        </select>
                      </label>
                      <label className="g4-field exp-span-2">
                        <span className="g4-label">Categoria macOS</span>
                        <input
                          className="g4-input"
                          value={selected.macos.category}
                          onChange={(e) => updateSelected((p) => { p.macos.category = e.target.value; })}
                        />
                      </label>
                      <label className="exp-check exp-span-2">
                        <input
                          type="checkbox"
                          checked={selected.macos.hardenedRuntime}
                          onChange={(e) => updateSelected((p) => { p.macos.hardenedRuntime = e.target.checked; })}
                        />
                        <span>Hardened Runtime (recomendado para notarização Apple)</span>
                      </label>
                      <div className="exp-note exp-span-2">
                        <Info size={14} />
                        <span>
                          Gera pacote Electron Builder para macOS (<code>entitlements.mac.plist</code>, <code>electron-builder.json</code>, ícone e jogo) pronto para gerar o <b>.dmg</b> / <b>.app</b>.
                        </span>
                      </div>
                    </div>
                  )}

                  {tab === 'platform' && selected.platform === 'web' && (
                    <div className="exp-grid">
                      <label className="g4-field exp-span-2">
                        <span className="g4-label">Título da Página</span>
                        <input
                          className="g4-input"
                          value={selected.web.title}
                          onChange={(e) => updateSelected((p) => { p.web.title = e.target.value; })}
                        />
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">Escala do Canvas</span>
                        <select
                          className="g4-input"
                          value={selected.web.scaling}
                          onChange={(e) => updateSelected((p) => { p.web.scaling = e.target.value as ExportPreset['web']['scaling']; })}
                        >
                          <option value="responsive">Responsivo (100% da tela)</option>
                          <option value="fixed">Tamanho fixo</option>
                        </select>
                      </label>
                      <label className="g4-field">
                        <span className="g4-label">Cor de fundo</span>
                        <div className="exp-color-row">
                          <input
                            type="color"
                            value={selected.web.backgroundColor}
                            onChange={(e) => updateSelected((p) => { p.web.backgroundColor = e.target.value; })}
                          />
                          <input
                            className="g4-input"
                            value={selected.web.backgroundColor}
                            onChange={(e) => updateSelected((p) => { p.web.backgroundColor = e.target.value; })}
                          />
                        </div>
                      </label>
                      {selected.web.scaling === 'fixed' && (
                        <>
                          <label className="g4-field">
                            <span className="g4-label">Largura (px)</span>
                            <input
                              className="g4-input"
                              type="number"
                              min={320}
                              value={selected.web.width}
                              onChange={(e) => updateSelected((p) => { p.web.width = Math.max(320, Number(e.target.value) || 1280); })}
                            />
                          </label>
                          <label className="g4-field">
                            <span className="g4-label">Altura (px)</span>
                            <input
                              className="g4-input"
                              type="number"
                              min={200}
                              value={selected.web.height}
                              onChange={(e) => updateSelected((p) => { p.web.height = Math.max(200, Number(e.target.value) || 720); })}
                            />
                          </label>
                        </>
                      )}
                      <div className="exp-perms exp-span-2">
                        <label className="exp-check">
                          <input
                            type="checkbox"
                            checked={selected.web.fullscreenButton}
                            onChange={(e) => updateSelected((p) => { p.web.fullscreenButton = e.target.checked; })}
                          />
                          <span>Botão de tela cheia</span>
                        </label>
                        <label className="exp-check">
                          <input
                            type="checkbox"
                            checked={selected.web.touchControls}
                            onChange={(e) => updateSelected((p) => { p.web.touchControls = e.target.checked; })}
                          />
                          <span>Dica de controles (PC e toque)</span>
                        </label>
                        <label className="exp-check">
                          <input
                            type="checkbox"
                            checked={selected.web.pwaManifest}
                            onChange={(e) => updateSelected((p) => { p.web.pwaManifest = e.target.checked; })}
                          />
                          <span>Gerar manifest.webmanifest (PWA — exporta .zip)</span>
                        </label>
                        <label className="exp-check">
                          <input
                            type="checkbox"
                            checked={selected.web.offlineCache}
                            onChange={(e) => updateSelected((p) => { p.web.offlineCache = e.target.checked; })}
                          />
                          <span>Incluir Service Worker offline (exporta .zip)</span>
                        </label>
                      </div>
                    </div>
                  )}

                  {tab === 'icon' && (
                    <div className="exp-icon-pane">
                      <div
                        className="exp-icon-preview"
                        style={{
                          background: selected.platform === 'android' ? selected.android.adaptiveIconBg : '#181c23',
                        }}
                      >
                        {selected.iconDataUrl ? (
                          <img src={selected.iconDataUrl} alt="Ícone do projeto" />
                        ) : (
                          <ImagePlus size={32} />
                        )}
                      </div>
                      <div className="exp-icon-controls">
                        <b>Ícone do Projeto</b>
                        <p>
                          Envie manualmente uma imagem quadrada (recomendado <b>1024×1024 PNG</b> para App Store, Play Store, Windows e macOS). O arquivo real será incluído no pacote exportado.
                        </p>
                        <input
                          ref={iconInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          hidden
                          onChange={(e) => handleIconUpload(e.target.files?.[0] ?? null)}
                        />
                        <div className="exp-icon-btns">
                          <button
                            type="button"
                            className="g4-btn-create"
                            onClick={() => iconInputRef.current?.click()}
                          >
                            <Upload size={13} /> {selected.iconDataUrl ? 'Trocar ícone' : 'Enviar ícone'}
                          </button>
                          {selected.iconDataUrl && (
                            <button
                              type="button"
                              className="g4-btn-cancel"
                              onClick={() => updateSelected((p) => { p.iconDataUrl = null; })}
                            >
                              Remover
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {status && (
                  <div className={`exp-status${status.ok ? ' ok' : ' err'}`}>
                    {status.ok ? <CheckCircle2 size={14} /> : <Info size={14} />}
                    <span>{status.text}</span>
                  </div>
                )}
              </>
            )}
          </section>
        </div>

        <footer className="exp-footer">
          <button type="button" className="g4-btn-cancel" onClick={onClose}>
            Fechar
          </button>
          <div className="g4-footer-btns">
            {selected && (
              <button
                type="button"
                className="g4-btn-cancel"
                onClick={() => downloadPresetJson(selected)}
              >
                Exportar Config (.json)
              </button>
            )}
            <button
              type="button"
              className="g4-btn-create"
              disabled={!selected || exporting}
              onClick={() => void handleExport()}
            >
              {exportButtonLabel()}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
