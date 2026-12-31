import { useEffect, useMemo, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useStudio } from '../../store/studioStore';
import { ColorWheelPicker } from '../ui/ColorWheelPicker';
import type { ExportPlatform, ExportPreset } from '../../types';
import {
  ANDROID_PERMISSIONS,
  PLATFORM_META,
  createDefaultPreset,
  getPresetBuildOptions,
  getPresetOutputFiles,
  runPresetExport,
  validatePreset,
  type ExportResult,
} from '../../engine/export/projectExporter';
import { cloneObjectDeep, uid } from '../../lib/utils';

type PrimaryTarget = 'windows' | 'linux' | 'android' | 'ios' | 'web';
type ConfigTab = 'platform' | 'identity' | 'build';

const PRIMARY_TARGETS: {
  id: PrimaryTarget;
  label: string;
  format: string;
}[] = [
  { id: 'windows', label: 'Windows', format: '.exe · NSIS' },
  { id: 'linux', label: 'Linux', format: 'AppImage · .deb' },
  { id: 'android', label: 'Android', format: 'APK · AAB' },
  { id: 'ios', label: 'iOS', format: 'Xcode · .ipa' },
  { id: 'web', label: 'Web', format: 'HTML5 · PWA' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function PlatformMark({ platform, size = 16 }: { platform: ExportPlatform; size?: number }) {
  switch (platform) {
    case 'windows':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M3 5.2 10.6 4.1v7.3H3V5.2Zm8.8-1.3L21 2.5v8.9h-9.2V3.9ZM3 12.6h7.6v7.3L3 18.8v-6.2Zm8.8 0H21v8.9l-9.2-1.4v-7.5Z" />
        </svg>
      );
    case 'linux':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9.5 6.5a2.5 2.5 0 0 1 5 0v2.8c0 1.2 1.8 3.2 2.4 5.2.5 1.8-.3 4-2.1 4.5-.8.2-1.7 0-2.8 0s-2 .2-2.8 0c-1.8-.5-2.6-2.7-2.1-4.5.6-2 2.4-4 2.4-5.2V6.5Z" />
          <path d="M7.5 19.2c-.8.1-1.5.5-1.5 1.1s.8.7 2 .7h1.5m5-1.8c.8.1 1.5.5 1.5 1.1s-.8.7-2 .7H13" />
          <circle cx="10.8" cy="7.2" r=".7" fill="currentColor" stroke="none" />
          <circle cx="13.2" cy="7.2" r=".7" fill="currentColor" stroke="none" />
          <path d="M11 8.8h2l-1 1-1-1Z" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'android':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M16.7 8.4 18 6.1a.5.5 0 1 0-.86-.5l-1.35 2.34a7.7 7.7 0 0 0-7.58 0L6.86 5.6a.5.5 0 1 0-.86.5l1.3 2.3A6.9 6.9 0 0 0 4 14.3h16a6.9 6.9 0 0 0-3.3-5.9ZM9 12a.9.9 0 1 1 0-1.8.9.9 0 0 1 0 1.8Zm6 0a.9.9 0 1 1 0-1.8.9.9 0 0 1 0 1.8ZM5 15.5h14v1.8a2.2 2.2 0 0 1-2.2 2.2H7.2A2.2 2.2 0 0 1 5 17.3v-1.8Z" />
        </svg>
      );
    case 'ios':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M16.9 12.6c0-2.1 1.7-3.2 1.8-3.3-1-1.5-2.6-1.7-3.1-1.7-1.3-.1-2.6.8-3.3.8-.7 0-1.8-.8-2.9-.8-1.5 0-2.9.9-3.6 2.2-1.6 2.7-.4 6.7 1.1 8.9.7 1.1 1.6 2.3 2.8 2.2 1.1 0 1.6-.7 2.9-.7 1.3 0 1.7.7 2.9.7 1.2 0 2-1.1 2.7-2.2.8-1.2 1.2-2.4 1.2-2.5-.1 0-2.5-1-2.5-3.6ZM14.8 6c.6-.7 1-1.7.9-2.7-.9 0-2 .6-2.6 1.3-.6.6-1.1 1.6-.9 2.6 1 .1 2-.5 2.6-1.2Z" />
        </svg>
      );
    case 'web':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <circle cx="12" cy="12" r="8.8" />
          <path d="M3.4 12h17.2M12 3.2c2.5 2.6 3.7 5.5 3.7 8.8s-1.2 6.2-3.7 8.8c-2.5-2.6-3.7-5.5-3.7-8.8s1.2-6.2 3.7-8.8Z" />
        </svg>
      );
    case 'macos':
      return <PrismIcons.Display size={size} />;
  }
}

function presetSummary(p: ExportPreset): string {
  if (p.platform === 'windows') return `${p.windows.arch} · ${p.windows.packaging}`;
  if (p.platform === 'linux') return `${p.linux?.arch ?? 'x64'} · ${p.linux?.packaging ?? 'AppImage'}`;
  if (p.platform === 'android') return `${p.android.format.toUpperCase()} · SDK ${p.android.targetSdk}`;
  if (p.platform === 'ios') return `iOS ${p.ios.minIosVersion}+`;
  if (p.platform === 'macos') return `${p.macos.arch} · .dmg`;
  if (p.web.pwaManifest || p.web.offlineCache) return 'PWA · .zip';
  return p.web.scaling === 'fixed' ? `${p.web.width}×${p.web.height}` : 'HTML5';
}

export function ExportProjectDialog({ onClose }: { onClose: () => void }) {
  const project = useStudio((s) => s.project);
  const mutate = useStudio((s) => s.mutate);
  const presets = project?.exportPresets ?? [];

  const [selectedId, setSelectedId] = useState<string | null>(() => presets[0]?.id ?? null);
  const [tab, setTab] = useState<ConfigTab>('platform');
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [lastResult, setLastResult] = useState<ExportResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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
        if (addMenuOpen) setAddMenuOpen(false);
        else onClose();
      }
    };
    const onDown = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [addMenuOpen, onClose]);

  const selected = presets.find((p) => p.id === selectedId) ?? null;

  const validationErrors = useMemo(
    () => (selected ? validatePreset(selected) : []),
    [selected],
  );

  const outputFiles = useMemo(
    () => (selected ? getPresetOutputFiles(selected) : []),
    [selected],
  );

  const sceneStats = useMemo(() => {
    if (!project) return { objects: 0, materials: 0, cameras: 0, blueprints: 0 };
    const bpCount =
      (project.blueprints?.filter((b) => b?.enabled).length ?? 0) +
      project.objects.filter((o) => o.visible !== false && o.blueprint?.enabled).length;
    return {
      objects: project.objects.filter((o) => o.visible !== false).length,
      materials: project.materials.length,
      cameras: project.objects.filter((o) => o.kind === 'camera').length,
      blueprints: bpCount,
    };
  }, [project]);

  if (!project) return null;

  const createPresetFor = (platform: ExportPlatform) => {
    const next = createDefaultPreset(platform, project);
    const sameCount = presets.filter((p) => p.platform === platform).length;
    if (sameCount > 0) {
      next.name = `${PLATFORM_META[platform].label} ${sameCount + 1}`;
    }
    mutate(`Adicionar preset ${PLATFORM_META[platform].label}`, (proj) => {
      proj.exportPresets = [...(proj.exportPresets ?? []), next];
    });
    setSelectedId(next.id);
    setTab('platform');
    setAddMenuOpen(false);
    setLastResult(null);
    setErrorMsg(null);
  };

  const selectTargetPlatform = (platform: PrimaryTarget) => {
    const existing = presets.find((p) => p.platform === platform);
    if (existing) {
      setSelectedId(existing.id);
      setLastResult(null);
      setErrorMsg(null);
      return;
    }
    createPresetFor(platform);
  };

  const updateSelected = (updater: (p: ExportPreset) => void) => {
    if (!selected) return;
    setLastResult(null);
    setErrorMsg(null);
    mutate(
      'Atualizar preset de exportação',
      (proj) => {
        const target = (proj.exportPresets ?? []).find((p) => p.id === selected.id);
        if (target) updater(target);
      },
      true,
    );
  };

  const updateBuild = (patch: Partial<NonNullable<ExportPreset['build']>>) => {
    updateSelected((p) => {
      p.build = { ...getPresetBuildOptions(p), ...patch };
    });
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
    setLastResult(null);
    setErrorMsg(null);
  };

  const deleteSelected = () => {
    if (!selected) return;
    const id = selected.id;
    mutate('Remover preset de exportação', (proj) => {
      proj.exportPresets = (proj.exportPresets ?? []).filter((p) => p.id !== id);
    });
    setLastResult(null);
    setErrorMsg(null);
  };

  const handleIconUpload = (file: File | null) => {
    if (!file || !selected) return;
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Use uma imagem PNG, JPG ou WebP.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      updateSelected((p) => {
        p.iconDataUrl = dataUrl;
      });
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
    if (!selected || exporting || validationErrors.length > 0) return;
    setExporting(true);
    setErrorMsg(null);
    setLastResult(null);
    try {
      const result = await runPresetExport(project, selected);
      setLastResult(result);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha ao exportar o projeto.');
    } finally {
      setExporting(false);
    }
  };

  const exportCtaLabel = () => {
    if (!selected) return 'Exportar';
    if (exporting) return 'Exportando…';
    if (selected.platform === 'android') return `Exportar ${selected.android.format.toUpperCase()}`;
    if (selected.platform === 'web') {
      return selected.web.pwaManifest || selected.web.offlineCache ? 'Exportar PWA (.zip)' : 'Exportar HTML5';
    }
    return `Exportar ${PLATFORM_META[selected.platform].label}`;
  };

  const buildOpts = selected ? getPresetBuildOptions(selected) : null;
  const outputExtLabel = selected
    ? selected.platform === 'web' && !selected.web.pwaManifest && !selected.web.offlineCache
      ? '.html'
      : '.zip'
    : '';

  return (
    <div
      className="oxp-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="oxp-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="oxp-shell">
        {/* Compact single-row header */}
        <header className="oxp-header">
          <div className="oxp-header-id">
            <h2 id="oxp-title" className="oxp-title">Exportar projeto</h2>
            <span className="oxp-meta">
              {project.name}
              <span aria-hidden="true"> · </span>
              {project.engineMode === '2d' ? '2D' : '3D'}
            </span>
          </div>
          <button
            type="button"
            className="oxp-close"
            onClick={onClose}
            aria-label="Fechar"
          >
            <PrismIcons.Xmark size={15} />
          </button>
        </header>

        {/* Horizontal platform selector strip */}
        <div className="oxp-targets" role="tablist" aria-label="Destinos de compilação">
          {PRIMARY_TARGETS.map((t) => {
            const count = presets.filter((p) => p.platform === t.id).length;
            const active = selected?.platform === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`oxp-target${active ? ' is-active' : ''}`}
                onClick={() => selectTargetPlatform(t.id)}
              >
                <span className="oxp-target-icon">
                  <PlatformMark platform={t.id} size={17} />
                </span>
                <span className="oxp-target-copy">
                  <span className="oxp-target-name">{t.label}</span>
                  <span className="oxp-target-fmt">
                    {t.format}
                    {count > 0 ? ` · ${count}` : ''}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        {/* Horizontal 2-column studio body */}
        <div className="oxp-body">
          {/* Left: Presets rail */}
          <aside className="oxp-rail" aria-label="Presets de exportação">
            <div className="oxp-rail-head" ref={addMenuRef}>
              <span className="oxp-rail-title">
                Presets{presets.length > 0 ? ` (${presets.length})` : ''}
              </span>
              <button
                type="button"
                className="oxp-rail-add"
                onClick={() => setAddMenuOpen((v) => !v)}
                title="Novo preset"
                aria-expanded={addMenuOpen}
              >
                <PrismIcons.Plus size={13} />
                <span>Novo</span>
              </button>

              {addMenuOpen && (
                <div className="oxp-menu" role="menu">
                  {PRIMARY_TARGETS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="menuitem"
                      className="oxp-menu-item"
                      onClick={() => createPresetFor(t.id)}
                    >
                      <PlatformMark platform={t.id} size={14} />
                      <span>{t.label}</span>
                      <span className="oxp-menu-fmt">{t.format}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="oxp-preset-list">
              {presets.length === 0 ? (
                <div className="oxp-preset-empty">
                  Selecione um destino acima para criar um preset.
                </div>
              ) : (
                presets.map((p) => {
                  const active = selected?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`oxp-preset${active ? ' is-active' : ''}`}
                      onClick={() => {
                        setSelectedId(p.id);
                        setLastResult(null);
                        setErrorMsg(null);
                      }}
                    >
                      <span className="oxp-preset-glyph">
                        {p.iconDataUrl ? (
                          <img src={p.iconDataUrl} alt="" />
                        ) : (
                          <PlatformMark platform={p.platform} size={14} />
                        )}
                      </span>
                      <span className="oxp-preset-text">
                        <span className="oxp-preset-name">{p.name || PLATFORM_META[p.platform].label}</span>
                        <span className="oxp-preset-sub">{presetSummary(p)}</span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            {selected && (
              <div className="oxp-rail-foot">
                <button
                  type="button"
                  className="btn ghost small oxp-rail-action"
                  onClick={duplicateSelected}
                >
                  <PrismIcons.Copy size={12} />
                  <span>Duplicar</span>
                </button>
                <button
                  type="button"
                  className="btn ghost small oxp-rail-action is-danger"
                  onClick={deleteSelected}
                >
                  <PrismIcons.Trash size={12} />
                  <span>Excluir</span>
                </button>
              </div>
            )}
          </aside>

          {/* Right: Active preset configuration */}
          <section className="oxp-stage">
            {!selected ? (
              <div className="oxp-empty">
                <p>Escolha Windows, Linux, Android, iOS ou Web na barra superior para configurar e exportar.</p>
                <div className="oxp-empty-row">
                  {PRIMARY_TARGETS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className="btn"
                      onClick={() => createPresetFor(t.id)}
                    >
                      <PlatformMark platform={t.id} size={14} />
                      <span>{t.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                <div className="oxp-stage-bar">
                  <div className="oxp-name-wrap">
                    <PlatformMark platform={selected.platform} size={15} />
                    <input
                      className="oxp-name-input"
                      value={selected.name}
                      aria-label="Nome do preset"
                      placeholder="Nome do preset"
                      onChange={(e) =>
                        updateSelected((p) => {
                          p.name = e.target.value;
                        })
                      }
                    />
                  </div>

                  <nav className="oxp-tabs" role="tablist" aria-label="Seções de configuração">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === 'platform'}
                      className={`oxp-tab${tab === 'platform' ? ' is-active' : ''}`}
                      onClick={() => setTab('platform')}
                    >
                      {PLATFORM_META[selected.platform].label}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === 'identity'}
                      className={`oxp-tab${tab === 'identity' ? ' is-active' : ''}`}
                      onClick={() => setTab('identity')}
                    >
                      Identidade
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === 'build'}
                      className={`oxp-tab${tab === 'build' ? ' is-active' : ''}`}
                      onClick={() => setTab('build')}
                    >
                      Build
                    </button>
                  </nav>
                </div>

                <div className="oxp-content">
                  {/* Platform-specific settings */}
                  {tab === 'platform' && selected.platform === 'windows' && (
                    <div className="oxp-form">
                      <div className="oxp-grid-2">
                        <label className="oxp-field">
                          <span className="oxp-label">Executável (.exe)</span>
                          <input
                            className="oxp-input oxp-mono"
                            value={selected.windows.binaryName}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.windows.binaryName = e.target.value;
                              })
                            }
                          />
                        </label>
                        <label className="oxp-field">
                          <span className="oxp-label">Arquitetura</span>
                          <select
                            className="oxp-input"
                            value={selected.windows.arch}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.windows.arch = e.target.value as ExportPreset['windows']['arch'];
                              })
                            }
                          >
                            <option value="x64">64-bit (x64)</option>
                            <option value="ia32">32-bit (x86)</option>
                            <option value="arm64">ARM64</option>
                          </select>
                        </label>
                      </div>

                      <div className="oxp-grid-2">
                        <div className="oxp-field">
                          <span className="oxp-label">Formato</span>
                          <div className="oxp-seg">
                            <button
                              type="button"
                              className={selected.windows.packaging === 'nsis' ? 'is-active' : ''}
                              onClick={() =>
                                updateSelected((p) => {
                                  p.windows.packaging = 'nsis';
                                })
                              }
                            >
                              Instalador NSIS
                            </button>
                            <button
                              type="button"
                              className={selected.windows.packaging === 'portable' ? 'is-active' : ''}
                              onClick={() =>
                                updateSelected((p) => {
                                  p.windows.packaging = 'portable';
                                })
                              }
                            >
                              Portátil (.exe)
                            </button>
                          </div>
                        </div>

                        <div className="oxp-field">
                          <span className="oxp-label">Subsistema</span>
                          <div className="oxp-seg">
                            <button
                              type="button"
                              className={selected.windows.subsystem === 'gui' ? 'is-active' : ''}
                              onClick={() =>
                                updateSelected((p) => {
                                  p.windows.subsystem = 'gui';
                                })
                              }
                            >
                              GUI (janela)
                            </button>
                            <button
                              type="button"
                              className={selected.windows.subsystem === 'console' ? 'is-active' : ''}
                              onClick={() =>
                                updateSelected((p) => {
                                  p.windows.subsystem = 'console';
                                })
                              }
                            >
                              Console / DevTools
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="oxp-row-flags">
                        <label className="oxp-check">
                          <input
                            type="checkbox"
                            checked={selected.fullscreen}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.fullscreen = e.target.checked;
                              })
                            }
                          />
                          <span>Iniciar em tela cheia</span>
                        </label>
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
                    const patchLin = (patch: Partial<typeof lin>) =>
                      updateSelected((p) => {
                        p.linux = { ...lin, ...patch };
                      });
                    return (
                      <div className="oxp-form">
                        <div className="oxp-grid-2">
                          <label className="oxp-field">
                            <span className="oxp-label">Nome do binário</span>
                            <input
                              className="oxp-input oxp-mono"
                              value={lin.binaryName}
                              onChange={(e) => patchLin({ binaryName: e.target.value })}
                            />
                          </label>
                          <label className="oxp-field">
                            <span className="oxp-label">Categoria (.desktop)</span>
                            <input
                              className="oxp-input"
                              value={lin.category}
                              onChange={(e) => patchLin({ category: e.target.value })}
                            />
                          </label>
                        </div>

                        <div className="oxp-grid-2">
                          <div className="oxp-field">
                            <span className="oxp-label">Empacotamento</span>
                            <div className="oxp-seg">
                              {(['AppImage', 'deb', 'tar.gz'] as const).map((pkg) => (
                                <button
                                  key={pkg}
                                  type="button"
                                  className={lin.packaging === pkg ? 'is-active' : ''}
                                  onClick={() => patchLin({ packaging: pkg })}
                                >
                                  {pkg}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="oxp-field">
                            <span className="oxp-label">Arquitetura</span>
                            <div className="oxp-seg">
                              <button
                                type="button"
                                className={lin.arch === 'x64' ? 'is-active' : ''}
                                onClick={() => patchLin({ arch: 'x64' })}
                              >
                                x86_64
                              </button>
                              <button
                                type="button"
                                className={lin.arch === 'arm64' ? 'is-active' : ''}
                                onClick={() => patchLin({ arch: 'arm64' })}
                              >
                                ARM64
                              </button>
                            </div>
                          </div>
                        </div>

                        <div className="oxp-row-flags">
                          <label className="oxp-check">
                            <input
                              type="checkbox"
                              checked={selected.fullscreen}
                              onChange={(e) =>
                                updateSelected((p) => {
                                  p.fullscreen = e.target.checked;
                                })
                              }
                            />
                            <span>Iniciar em tela cheia</span>
                          </label>
                        </div>
                      </div>
                    );
                  })()}

                  {tab === 'platform' && selected.platform === 'android' && (
                    <div className="oxp-form">
                      <div className="oxp-grid-2">
                        <div className="oxp-field">
                          <span className="oxp-label">Formato de saída</span>
                          <div className="oxp-seg">
                            <button
                              type="button"
                              className={selected.android.format === 'apk' ? 'is-active' : ''}
                              onClick={() =>
                                updateSelected((p) => {
                                  p.android.format = 'apk';
                                })
                              }
                            >
                              APK (instalação direta)
                            </button>
                            <button
                              type="button"
                              className={selected.android.format === 'aab' ? 'is-active' : ''}
                              onClick={() =>
                                updateSelected((p) => {
                                  p.android.format = 'aab';
                                })
                              }
                            >
                              AAB (Play Store)
                            </button>
                          </div>
                        </div>

                        <label className="oxp-field">
                          <span className="oxp-label">Package Name</span>
                          <input
                            className="oxp-input oxp-mono"
                            placeholder="com.empresa.meujogo"
                            value={selected.android.packageName}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.android.packageName = e.target.value;
                              })
                            }
                          />
                        </label>
                      </div>

                      <div className="oxp-grid-4">
                        <label className="oxp-field">
                          <span className="oxp-label">Min SDK</span>
                          <input
                            className="oxp-input oxp-num"
                            type="number"
                            min={21}
                            max={35}
                            value={selected.android.minSdk}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.android.minSdk = Number(e.target.value) || 24;
                              })
                            }
                          />
                        </label>
                        <label className="oxp-field">
                          <span className="oxp-label">Target SDK</span>
                          <input
                            className="oxp-input oxp-num"
                            type="number"
                            min={26}
                            max={35}
                            value={selected.android.targetSdk}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.android.targetSdk = Number(e.target.value) || 34;
                              })
                            }
                          />
                        </label>
                        <label className="oxp-field">
                          <span className="oxp-label">Keystore</span>
                          <input
                            className="oxp-input oxp-mono"
                            value={selected.android.keystorePath}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.android.keystorePath = e.target.value;
                              })
                            }
                          />
                        </label>
                        <label className="oxp-field">
                          <span className="oxp-label">Alias</span>
                          <input
                            className="oxp-input oxp-mono"
                            value={selected.android.keystoreAlias}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.android.keystoreAlias = e.target.value;
                              })
                            }
                          />
                        </label>
                      </div>

                      <div className="oxp-grid-split">
                        <div className="oxp-field">
                          <span className="oxp-label">Permissões AndroidManifest.xml</span>
                          <div className="oxp-checks-grid">
                            {ANDROID_PERMISSIONS.map((perm) => (
                              <label key={perm.id} className="oxp-check">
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

                        <div className="oxp-field">
                          <span className="oxp-label">Fundo do ícone</span>
                          <div className="oxp-color">
                            <ColorWheelPicker
                              variant="swatch"
                              label="Fundo do ícone"
                              value={selected.android.adaptiveIconBg}
                              onChange={(hex) =>
                                updateSelected((p) => {
                                  p.android.adaptiveIconBg = hex;
                                })
                              }
                            />
                            <input
                              className="oxp-input oxp-mono"
                              value={selected.android.adaptiveIconBg}
                              onChange={(e) =>
                                updateSelected((p) => {
                                  p.android.adaptiveIconBg = e.target.value;
                                })
                              }
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {tab === 'platform' && selected.platform === 'ios' && (
                    <div className="oxp-form">
                      <div className="oxp-grid-2">
                        <label className="oxp-field">
                          <span className="oxp-label">Bundle Identifier</span>
                          <input
                            className="oxp-input oxp-mono"
                            placeholder="com.empresa.meujogo"
                            value={selected.ios.bundleId}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.ios.bundleId = e.target.value;
                              })
                            }
                          />
                        </label>
                        <label className="oxp-field">
                          <span className="oxp-label">Categoria App Store</span>
                          <input
                            className="oxp-input oxp-mono"
                            value={selected.ios.category}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.ios.category = e.target.value;
                              })
                            }
                          />
                        </label>
                      </div>

                      <div className="oxp-grid-2">
                        <label className="oxp-field">
                          <span className="oxp-label">Apple Team ID</span>
                          <input
                            className="oxp-input oxp-mono"
                            placeholder="ABCDE12345"
                            value={selected.ios.teamId}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.ios.teamId = e.target.value;
                              })
                            }
                          />
                        </label>
                        <label className="oxp-field">
                          <span className="oxp-label">iOS mínimo</span>
                          <input
                            className="oxp-input oxp-mono oxp-num"
                            placeholder="14.0"
                            value={selected.ios.minIosVersion}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.ios.minIosVersion = e.target.value;
                              })
                            }
                          />
                        </label>
                      </div>

                      <div className="oxp-grid-2">
                        <label className="oxp-field">
                          <span className="oxp-label">Uso de câmera (Info.plist)</span>
                          <input
                            className="oxp-input"
                            value={selected.ios.cameraUsage}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.ios.cameraUsage = e.target.value;
                              })
                            }
                          />
                        </label>
                        <label className="oxp-field">
                          <span className="oxp-label">Uso de microfone (Info.plist)</span>
                          <input
                            className="oxp-input"
                            value={selected.ios.microphoneUsage}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.ios.microphoneUsage = e.target.value;
                              })
                            }
                          />
                        </label>
                      </div>

                      <div className="oxp-row-flags">
                        <label className="oxp-check">
                          <input
                            type="checkbox"
                            checked={selected.ios.requiresFullScreen}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.ios.requiresFullScreen = e.target.checked;
                              })
                            }
                          />
                          <span>Exigir tela cheia (UIRequiresFullScreen)</span>
                        </label>
                      </div>
                    </div>
                  )}

                  {tab === 'platform' && selected.platform === 'macos' && (
                    <div className="oxp-form">
                      <div className="oxp-grid-2">
                        <label className="oxp-field">
                          <span className="oxp-label">Bundle Identifier</span>
                          <input
                            className="oxp-input oxp-mono"
                            value={selected.macos.bundleId}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.macos.bundleId = e.target.value;
                              })
                            }
                          />
                        </label>
                        <label className="oxp-field">
                          <span className="oxp-label">macOS mínimo</span>
                          <input
                            className="oxp-input oxp-mono oxp-num"
                            value={selected.macos.minMacVersion}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.macos.minMacVersion = e.target.value;
                              })
                            }
                          />
                        </label>
                      </div>
                      <div className="oxp-grid-2">
                        <label className="oxp-field">
                          <span className="oxp-label">Arquitetura</span>
                          <select
                            className="oxp-input"
                            value={selected.macos.arch}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.macos.arch = e.target.value as ExportPreset['macos']['arch'];
                              })
                            }
                          >
                            <option value="universal">Universal (Apple Silicon + Intel)</option>
                            <option value="arm64">Apple Silicon (arm64)</option>
                            <option value="x64">Intel (x86_64)</option>
                          </select>
                        </label>
                        <label className="oxp-field">
                          <span className="oxp-label">Categoria macOS</span>
                          <input
                            className="oxp-input oxp-mono"
                            value={selected.macos.category}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.macos.category = e.target.value;
                              })
                            }
                          />
                        </label>
                      </div>
                      <label className="oxp-check">
                        <input
                          type="checkbox"
                          checked={selected.macos.hardenedRuntime}
                          onChange={(e) =>
                            updateSelected((p) => {
                              p.macos.hardenedRuntime = e.target.checked;
                            })
                          }
                        />
                        <span>Hardened Runtime</span>
                      </label>
                    </div>
                  )}

                  {tab === 'platform' && selected.platform === 'web' && (
                    <div className="oxp-form">
                      <div className="oxp-grid-2">
                        <label className="oxp-field">
                          <span className="oxp-label">Título da página</span>
                          <input
                            className="oxp-input"
                            value={selected.web.title}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.web.title = e.target.value;
                              })
                            }
                          />
                        </label>

                        <div className="oxp-field">
                          <span className="oxp-label">Cor de fundo</span>
                          <div className="oxp-color">
                            <ColorWheelPicker
                              variant="swatch"
                              label="Cor de fundo"
                              value={selected.web.backgroundColor}
                              onChange={(hex) =>
                                updateSelected((p) => {
                                  p.web.backgroundColor = hex;
                                })
                              }
                            />
                            <input
                              className="oxp-input oxp-mono"
                              value={selected.web.backgroundColor}
                              onChange={(e) =>
                                updateSelected((p) => {
                                  p.web.backgroundColor = e.target.value;
                                })
                              }
                            />
                          </div>
                        </div>
                      </div>

                      <div className="oxp-grid-2">
                        <div className="oxp-field">
                          <span className="oxp-label">Escala do canvas</span>
                          <div className="oxp-seg">
                            <button
                              type="button"
                              className={selected.web.scaling === 'responsive' ? 'is-active' : ''}
                              onClick={() =>
                                updateSelected((p) => {
                                  p.web.scaling = 'responsive';
                                })
                              }
                            >
                              Responsivo
                            </button>
                            <button
                              type="button"
                              className={selected.web.scaling === 'fixed' ? 'is-active' : ''}
                              onClick={() =>
                                updateSelected((p) => {
                                  p.web.scaling = 'fixed';
                                })
                              }
                            >
                              Tamanho fixo
                            </button>
                          </div>
                        </div>

                        {selected.web.scaling === 'fixed' ? (
                          <div className="oxp-grid-2">
                            <label className="oxp-field">
                              <span className="oxp-label">Largura (px)</span>
                              <input
                                className="oxp-input oxp-num"
                                type="number"
                                min={320}
                                value={selected.web.width}
                                onChange={(e) =>
                                  updateSelected((p) => {
                                    p.web.width = Math.max(320, Number(e.target.value) || 1280);
                                  })
                                }
                              />
                            </label>
                            <label className="oxp-field">
                              <span className="oxp-label">Altura (px)</span>
                              <input
                                className="oxp-input oxp-num"
                                type="number"
                                min={200}
                                value={selected.web.height}
                                onChange={(e) =>
                                  updateSelected((p) => {
                                    p.web.height = Math.max(200, Number(e.target.value) || 720);
                                  })
                                }
                              />
                            </label>
                          </div>
                        ) : (
                          <div className="oxp-field">
                            <span className="oxp-label">Orientação</span>
                            <select
                              className="oxp-input"
                              value={selected.orientation}
                              onChange={(e) =>
                                updateSelected((p) => {
                                  p.orientation = e.target.value as ExportPreset['orientation'];
                                })
                              }
                            >
                              <option value="any">Automática</option>
                              <option value="landscape">Paisagem</option>
                              <option value="portrait">Retrato</option>
                            </select>
                          </div>
                        )}
                      </div>

                      <div className="oxp-checks-grid">
                        <label className="oxp-check">
                          <input
                            type="checkbox"
                            checked={selected.web.fullscreenButton}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.web.fullscreenButton = e.target.checked;
                              })
                            }
                          />
                          <span>Botão de tela cheia</span>
                        </label>
                        <label className="oxp-check">
                          <input
                            type="checkbox"
                            checked={selected.web.touchControls}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.web.touchControls = e.target.checked;
                              })
                            }
                          />
                          <span>Dica de controles (PC e toque)</span>
                        </label>
                        <label className="oxp-check">
                          <input
                            type="checkbox"
                            checked={selected.web.pwaManifest}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.web.pwaManifest = e.target.checked;
                              })
                            }
                          />
                          <span>Manifesto PWA (.zip)</span>
                        </label>
                        <label className="oxp-check">
                          <input
                            type="checkbox"
                            checked={selected.web.offlineCache}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.web.offlineCache = e.target.checked;
                              })
                            }
                          />
                          <span>Service Worker offline (.zip)</span>
                        </label>
                      </div>
                    </div>
                  )}

                  {/* Identity & App Icon */}
                  {tab === 'identity' && (
                    <div className="oxp-identity">
                      <div className="oxp-icon-col">
                        <div
                          className="oxp-icon-box"
                          style={
                            selected.platform === 'android'
                              ? { background: selected.android.adaptiveIconBg }
                              : undefined
                          }
                        >
                          {selected.iconDataUrl ? (
                            <img src={selected.iconDataUrl} alt="Ícone do app" />
                          ) : (
                            <PrismIcons.Picture size={24} />
                          )}
                        </div>
                        <input
                          ref={iconInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          hidden
                          onChange={(e) => handleIconUpload(e.target.files?.[0] ?? null)}
                        />
                        <div className="oxp-icon-actions">
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => iconInputRef.current?.click()}
                          >
                            <PrismIcons.Upload size={12} />
                            <span>{selected.iconDataUrl ? 'Trocar' : 'Ícone'}</span>
                          </button>
                          {selected.iconDataUrl && (
                            <button
                              type="button"
                              className="btn ghost small"
                              onClick={() =>
                                updateSelected((p) => {
                                  p.iconDataUrl = null;
                                })
                              }
                            >
                              Remover
                            </button>
                          )}
                        </div>
                        <span className="oxp-icon-hint">PNG 1024×1024</span>
                      </div>

                      <div className="oxp-form oxp-identity-fields">
                        <div className="oxp-grid-2">
                          <label className="oxp-field">
                            <span className="oxp-label">Nome do aplicativo</span>
                            <input
                              className="oxp-input"
                              value={selected.appName}
                              onChange={(e) =>
                                updateSelected((p) => {
                                  p.appName = e.target.value;
                                })
                              }
                            />
                          </label>
                          <label className="oxp-field">
                            <span className="oxp-label">Orientação</span>
                            <select
                              className="oxp-input"
                              value={selected.orientation}
                              onChange={(e) =>
                                updateSelected((p) => {
                                  p.orientation = e.target.value as ExportPreset['orientation'];
                                })
                              }
                            >
                              <option value="any">Automática</option>
                              <option value="landscape">Paisagem</option>
                              <option value="portrait">Retrato</option>
                            </select>
                          </label>
                        </div>

                        <div className="oxp-grid-4">
                          <label className="oxp-field">
                            <span className="oxp-label">Versão</span>
                            <input
                              className="oxp-input oxp-mono oxp-num"
                              placeholder="1.0.0"
                              value={selected.versionName}
                              onChange={(e) =>
                                updateSelected((p) => {
                                  p.versionName = e.target.value;
                                })
                              }
                            />
                          </label>
                          <label className="oxp-field">
                            <span className="oxp-label">Build</span>
                            <input
                              className="oxp-input oxp-mono oxp-num"
                              type="number"
                              min={1}
                              value={selected.versionCode}
                              onChange={(e) =>
                                updateSelected((p) => {
                                  p.versionCode = Math.max(1, Number(e.target.value) || 1);
                                })
                              }
                            />
                          </label>
                          <label className="oxp-field">
                            <span className="oxp-label">Autor</span>
                            <input
                              className="oxp-input"
                              value={selected.author}
                              onChange={(e) =>
                                updateSelected((p) => {
                                  p.author = e.target.value;
                                })
                              }
                            />
                          </label>
                          <label className="oxp-field">
                            <span className="oxp-label">Copyright</span>
                            <input
                              className="oxp-input"
                              value={selected.copyright}
                              onChange={(e) =>
                                updateSelected((p) => {
                                  p.copyright = e.target.value;
                                })
                              }
                            />
                          </label>
                        </div>

                        <label className="oxp-field">
                          <span className="oxp-label">Descrição</span>
                          <textarea
                            className="oxp-input oxp-textarea"
                            rows={2}
                            value={selected.description}
                            onChange={(e) =>
                              updateSelected((p) => {
                                p.description = e.target.value;
                              })
                            }
                          />
                        </label>
                      </div>
                    </div>
                  )}

                  {/* Real Build Options & Package Preview */}
                  {tab === 'build' && buildOpts && (
                    <div className="oxp-build">
                      <div className="oxp-form">
                        <div className="oxp-field">
                          <span className="oxp-label">Compressão do pacote (.zip)</span>
                          <div className="oxp-seg">
                            <button
                              type="button"
                              className={buildOpts.compression === 'store' ? 'is-active' : ''}
                              onClick={() => updateBuild({ compression: 'store' })}
                            >
                              Sem
                            </button>
                            <button
                              type="button"
                              className={buildOpts.compression === 'balanced' ? 'is-active' : ''}
                              onClick={() => updateBuild({ compression: 'balanced' })}
                            >
                              Padrão
                            </button>
                            <button
                              type="button"
                              className={buildOpts.compression === 'max' ? 'is-active' : ''}
                              onClick={() => updateBuild({ compression: 'max' })}
                            >
                              Máxima
                            </button>
                          </div>
                        </div>

                        <div className="oxp-switch-list">
                          <label className="oxp-switch-row">
                            <span>Incluir project.json</span>
                            <input
                              type="checkbox"
                              checked={buildOpts.includeProjectJson}
                              onChange={(e) => updateBuild({ includeProjectJson: e.target.checked })}
                            />
                          </label>
                          <label className="oxp-switch-row">
                            <span>Incluir guia de build (.md)</span>
                            <input
                              type="checkbox"
                              checked={buildOpts.includeBuildGuide}
                              onChange={(e) => updateBuild({ includeBuildGuide: e.target.checked })}
                            />
                          </label>
                          <label className="oxp-switch-row">
                            <span>Minificar HTML exportado</span>
                            <input
                              type="checkbox"
                              checked={buildOpts.minifyHtml}
                              onChange={(e) => updateBuild({ minifyHtml: e.target.checked })}
                            />
                          </label>
                          <label className="oxp-switch-row">
                            <span>Exibir HUD com título na cena</span>
                            <input
                              type="checkbox"
                              checked={buildOpts.showHud}
                              onChange={(e) => updateBuild({ showHud: e.target.checked })}
                            />
                          </label>
                          <label className="oxp-switch-row">
                            <span>Logs de depuração no runtime</span>
                            <input
                              type="checkbox"
                              checked={buildOpts.debugLogs}
                              onChange={(e) => updateBuild({ debugLogs: e.target.checked })}
                            />
                          </label>
                        </div>
                      </div>

                      <div className="oxp-manifest">
                        <div className="oxp-manifest-head">
                          <span className="oxp-label">Conteúdo do pacote ({outputExtLabel})</span>
                          <span className="oxp-manifest-meta oxp-num">
                            {outputFiles.length} {outputFiles.length === 1 ? 'arquivo' : 'arquivos'}
                          </span>
                        </div>

                        <ul className="oxp-file-list">
                          {outputFiles.map((file) => (
                            <li key={file} className="oxp-file-item">
                              <PrismIcons.FileCode size={12} aria-hidden="true" />
                              <span>{file}</span>
                            </li>
                          ))}
                        </ul>

                        <div className="oxp-scene-line oxp-num">
                          <span>{sceneStats.objects} obj</span>
                          <span aria-hidden="true">·</span>
                          <span>{sceneStats.materials} mat</span>
                          <span aria-hidden="true">·</span>
                          <span>{sceneStats.cameras} cam</span>
                          <span aria-hidden="true">·</span>
                          <span>{sceneStats.blueprints} bp</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        </div>

        {/* Compact horizontal footer */}
        <footer className="oxp-footer">
          <div className="oxp-footer-status">
            {errorMsg ? (
              <span className="oxp-msg is-err">{errorMsg}</span>
            ) : validationErrors.length > 0 ? (
              <span className="oxp-msg is-warn">{validationErrors[0]}</span>
            ) : lastResult ? (
              <span className="oxp-msg is-ok">
                <PrismIcons.Check size={13} aria-hidden="true" />
                <span>
                  {lastResult.filename} · {formatBytes(lastResult.sizeBytes)}
                  {lastResult.isZip ? ` · ${lastResult.fileCount} arquivos` : ''}
                </span>
              </span>
            ) : selected ? (
              <span className="oxp-msg">
                {PLATFORM_META[selected.platform].label} · {presetSummary(selected)} · {outputExtLabel}
              </span>
            ) : (
              <span className="oxp-msg">Selecione um destino</span>
            )}
          </div>

          <div className="oxp-footer-actions">
            <button type="button" className="btn ghost" onClick={onClose}>
              Fechar
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={!selected || exporting || validationErrors.length > 0}
              onClick={() => void handleExport()}
            >
              {exporting ? (
                <PrismIcons.Refresh size={14} className="oxp-spin" />
              ) : (
                <PrismIcons.Download size={14} />
              )}
              <span>{exportCtaLabel()}</span>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
