import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { PrismIcons } from '../ui/PrismIcons';
import type {
  VfxBlendMode,
  VfxBurstEvent,
  VfxColorStop,
  VfxEffectData,
  VfxEmitterShape,
  VfxKeyframe,
  VfxKeyframeProperty,
  VfxKeyframeTrack,
  VfxLayer,
  VfxLayerKind,
  VfxMeshShape,
  VfxParticleShape,
} from '../../types';
import {
  DEFAULT_VFX_FRAGMENT_SHADER,
  DEFAULT_VFX_PROGRAM_CODE,
  DEFAULT_VFX_VERTEX_SHADER,
  VfxInstanceRuntime,
  createDefaultVfxData,
  createVfxLayer,
  validateGlslProgram,
} from '../../engine/vfx/vfxEngine';
import { useStudio } from '../../store/studioStore';
import { notify } from '../../store/toastStore';
import { createDiskFile, writeDiskFile } from '../../storage/orviaFsClient';
import { uid } from '../../lib/utils';

type RightTab = 'props' | 'shader' | 'script';
type LeftTab = 'layers' | 'bursts' | 'tracks';

const LAYER_KIND_LABELS: Record<VfxLayerKind, string> = {
  particles: 'Partículas',
  ribbon: 'Trilha / Ribbon',
  mesh: 'Malha VFX',
  shader_quad: 'Shader GLSL',
};

const TRACK_PROPERTIES: Array<{ value: VfxKeyframeProperty; label: string }> = [
  { value: 'emissionRate', label: 'Taxa de Emissão (×)' },
  { value: 'scale', label: 'Escala (×)' },
  { value: 'speed', label: 'Velocidade (×)' },
  { value: 'intensity', label: 'Intensidade (×)' },
  { value: 'opacity', label: 'Opacidade (×)' },
  { value: 'posX', label: 'Posição X (Δ)' },
  { value: 'posY', label: 'Posição Y (Δ)' },
  { value: 'posZ', label: 'Posição Z (Δ)' },
  { value: 'rotY', label: 'Rotação Y (rad)' },
  { value: 'rotZ', label: 'Rotação Z (rad)' },
];

export function VfxEditorWorkspace() {
  const open = useStudio((s) => s.vfxWorkspaceOpen);
  const target = useStudio((s) => s.vfxTarget);
  const project = useStudio((s) => s.project);
  const closeVfxEditor = useStudio((s) => s.closeVfxEditor);
  const updateObjectVfx = useStudio((s) => s.updateObjectVfx);
  const updateVfxFileData = useStudio((s) => s.updateVfxFileData);

  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [leftTab, setLeftTab] = useState<LeftTab>('layers');
  const [rightTab, setRightTab] = useState<RightTab>('props');
  const [playing, setPlaying] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [shaderStatus, setShaderStatus] = useState<{ ok: boolean; error: string | null } | null>(null);
  const [programError, setProgramError] = useState<string | null>(null);

  const mountRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<VfxInstanceRuntime | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const playingRef = useRef(true);
  playingRef.current = playing;

  const effectData: VfxEffectData | null = useMemo(() => {
    if (!target) return null;
    if (target.kind === 'file') return target.data;
    const obj = project?.objects.find((o) => o.id === target.objectId);
    if (!obj) return null;
    return obj.vfx ?? createDefaultVfxData(obj.name);
  }, [target, project]);

  const effectRef = useRef<VfxEffectData | null>(null);
  effectRef.current = effectData;

  useEffect(() => {
    if (!open || !effectData) return;
    if (!selectedLayerId || !effectData.layers.some((l) => l.id === selectedLayerId)) {
      setSelectedLayerId(effectData.layers[0]?.id ?? null);
    }
  }, [open, effectData, selectedLayerId]);

  const selectedLayer = useMemo(
    () => effectData?.layers.find((l) => l.id === selectedLayerId) ?? effectData?.layers[0] ?? null,
    [effectData, selectedLayerId],
  );

  const applyEffectPatch = (patch: Partial<VfxEffectData>, coalesce = false) => {
    if (!target) return;
    if (target.kind === 'object') {
      updateObjectVfx(target.objectId, patch, coalesce);
    } else {
      updateVfxFileData(patch, project?.id);
    }
  };

  const updateLayer = (layerId: string, patch: Partial<VfxLayer>, coalesce = false) => {
    if (!effectData) return;
    const layers = effectData.layers.map((l) => (l.id === layerId ? { ...l, ...patch } : l));
    applyEffectPatch({ layers }, coalesce);
  };

  const addLayer = (kind: VfxLayerKind) => {
    if (!effectData) return;
    const layer = createVfxLayer(kind);
    applyEffectPatch({ layers: [...effectData.layers, layer] });
    setSelectedLayerId(layer.id);
    setLeftTab('layers');
  };

  const duplicateLayer = (layer: VfxLayer) => {
    if (!effectData) return;
    const clone: VfxLayer = {
      ...JSON.parse(JSON.stringify(layer)),
      id: uid('vfxl_'),
      name: `${layer.name} (cópia)`,
    };
    applyEffectPatch({ layers: [...effectData.layers, clone] });
    setSelectedLayerId(clone.id);
  };

  const removeLayer = (layerId: string) => {
    if (!effectData || effectData.layers.length <= 1) {
      notify('O efeito precisa manter ao menos uma camada.', { title: 'VFX', variant: 'warning' });
      return;
    }
    const layers = effectData.layers.filter((l) => l.id !== layerId);
    applyEffectPatch({ layers });
    if (selectedLayerId === layerId) setSelectedLayerId(layers[0]?.id ?? null);
  };

  const moveLayer = (layerId: string, dir: -1 | 1) => {
    if (!effectData) return;
    const idx = effectData.layers.findIndex((l) => l.id === layerId);
    const nextIdx = idx + dir;
    if (idx < 0 || nextIdx < 0 || nextIdx >= effectData.layers.length) return;
    const layers = [...effectData.layers];
    const [item] = layers.splice(idx, 1);
    layers.splice(nextIdx, 0, item);
    applyEffectPatch({ layers });
  };

  const addBurst = () => {
    if (!effectData) return;
    const b: VfxBurstEvent = {
      id: uid('burst_'),
      time: Number((currentTime % Math.max(0.2, effectData.duration)).toFixed(2)),
      count: 25,
      layerId: selectedLayer?.id ?? 'all',
    };
    applyEffectPatch({ bursts: [...(effectData.bursts || []), b] });
  };

  const updateBurst = (id: string, patch: Partial<VfxBurstEvent>) => {
    if (!effectData) return;
    applyEffectPatch({
      bursts: (effectData.bursts || []).map((b) => (b.id === id ? { ...b, ...patch } : b)),
    });
  };

  const removeBurst = (id: string) => {
    if (!effectData) return;
    applyEffectPatch({
      bursts: (effectData.bursts || []).filter((b) => b.id !== id),
    });
  };

  const addTrack = () => {
    if (!effectData) return;
    const dur = Math.max(0.2, effectData.duration || 3);
    const tr: VfxKeyframeTrack = {
      id: uid('tr_'),
      layerId: selectedLayer?.id ?? 'root',
      property: 'scale',
      keys: [
        { id: uid('kf_'), time: 0, value: 0.5, interp: 'smooth' },
        { id: uid('kf_'), time: Number((dur * 0.5).toFixed(2)), value: 1.5, interp: 'smooth' },
        { id: uid('kf_'), time: Number(dur.toFixed(2)), value: 0.2, interp: 'smooth' },
      ],
    };
    applyEffectPatch({ tracks: [...(effectData.tracks || []), tr] });
  };

  const updateTrack = (id: string, patch: Partial<VfxKeyframeTrack>) => {
    if (!effectData) return;
    applyEffectPatch({
      tracks: (effectData.tracks || []).map((t) => (t.id === id ? { ...t, ...patch } : t)),
    });
  };

  const removeTrack = (id: string) => {
    if (!effectData) return;
    applyEffectPatch({
      tracks: (effectData.tracks || []).filter((t) => t.id !== id),
    });
  };

  const addKeyframe = (track: VfxKeyframeTrack) => {
    const kf: VfxKeyframe = {
      id: uid('kf_'),
      time: Number((currentTime % Math.max(0.2, effectData?.duration || 3)).toFixed(2)),
      value: 1,
      interp: 'smooth',
    };
    const keys = [...track.keys, kf].sort((a, b) => a.time - b.time);
    updateTrack(track.id, { keys });
  };

  const updateKeyframe = (track: VfxKeyframeTrack, kfId: string, patch: Partial<VfxKeyframe>) => {
    const keys = track.keys
      .map((k) => (k.id === kfId ? { ...k, ...patch } : k))
      .sort((a, b) => a.time - b.time);
    updateTrack(track.id, { keys });
  };

  const removeKeyframe = (track: VfxKeyframeTrack, kfId: string) => {
    updateTrack(track.id, { keys: track.keys.filter((k) => k.id !== kfId) });
  };

  const handleSaveAsFile = async () => {
    if (!effectData || !project) return;
    const safe = effectData.name.replace(/[^\w\-]+/g, '_') || 'EfeitoVFX';
    const relPath = target?.kind === 'file' ? target.path : `VFX/${safe}.ovfx`;
    const payload = JSON.stringify({ format: '.ovfx', version: 1, ...effectData, assetPath: relPath }, null, 2);
    try {
      if (target?.kind === 'file') {
        await writeDiskFile(project.id, relPath, payload);
      } else {
        try {
          await createDiskFile(project.id, relPath, payload);
        } catch {
          await writeDiskFile(project.id, relPath, payload);
        }
      }
      notify(`Arquivo VFX salvo em ${relPath}.`, { title: 'VFX salvo', variant: 'success' });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Falha ao salvar arquivo .ovfx.', { title: 'Erro', variant: 'error' });
    }
  };

  const handleCompileGlsl = () => {
    if (!selectedLayer) return;
    const res = validateGlslProgram(
      selectedLayer.vertexShader || DEFAULT_VFX_VERTEX_SHADER,
      selectedLayer.fragmentShader || DEFAULT_VFX_FRAGMENT_SHADER,
    );
    setShaderStatus(res);
    if (res.ok) {
      notify('Shader GLSL compilado sem erros.', { title: 'Shader VFX', variant: 'success' });
    }
  };

  // Dedicated Three.js live viewport for the isolated VFX scene
  useEffect(() => {
    if (!open || !mountRef.current || !effectRef.current) return;
    const host = mountRef.current;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor('#0a0d14', 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
    camera.position.set(3.2, 2.2, 4.2);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 0.5, 0);
    controls.update();

    const grid = new THREE.GridHelper(10, 20, '#2a3346', '#161c28');
    scene.add(grid);
    gridRef.current = grid;

    const axes = new THREE.AxesHelper(0.75);
    axes.position.set(0, 0.005, 0);
    scene.add(axes);

    const amb = new THREE.AmbientLight('#c8d5ef', 0.8);
    const dir = new THREE.DirectionalLight('#ffffff', 1.2);
    dir.position.set(4, 6, 4);
    scene.add(amb, dir);

    const vfxRt = new VfxInstanceRuntime(effectRef.current);
    scene.add(vfxRt.group);
    runtimeRef.current = vfxRt;

    const resize = () => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    let raf = 0;
    let last = performance.now();
    let uiTick = 0;

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      controls.update();
      vfxRt.setPlaying(playingRef.current);
      if (playingRef.current) {
        vfxRt.step(dt, camera);
      }
      renderer.render(scene, camera);

      uiTick += dt;
      if (uiTick >= 0.08) {
        uiTick = 0;
        const dur = Math.max(0.2, effectRef.current?.duration || 3);
        const t = effectRef.current?.loop ? vfxRt.getTime() % dur : Math.min(vfxRt.getTime(), dur);
        setCurrentTime(t);
        setProgramError(vfxRt.lastProgramError);
      }
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      vfxRt.dispose();
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      axes.geometry.dispose();
      (axes.material as THREE.Material).dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === host) {
        host.removeChild(renderer.domElement);
      }
      runtimeRef.current = null;
      gridRef.current = null;
    };
  }, [open, target?.kind, target?.kind === 'object' ? target.objectId : target?.path]);

  // Sync edits into live preview runtime without recreating WebGL context
  useEffect(() => {
    if (runtimeRef.current && effectData) {
      runtimeRef.current.updateData(effectData);
    }
  }, [effectData]);

  useEffect(() => {
    if (gridRef.current) {
      gridRef.current.visible = showGrid;
    }
  }, [showGrid]);

  if (!open || !effectData) return null;

  const duration = Math.max(0.2, effectData.duration || 3);
  const progressPct = Math.max(0, Math.min(100, (currentTime / duration) * 100));

  return (
    <div
      className="fixed inset-0 z-[120] flex flex-col bg-[#0b0e14] text-[var(--text)]"
      role="dialog"
      aria-modal="true"
      aria-label="Cena VFX Separada"
    >
      {/* Top Header */}
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-[var(--line)] bg-[#10141d] px-3">
        <div className="flex items-center gap-2 font-semibold text-xs">
          <PrismIcons.SparklesFill size={15} className="text-sky-400" />
          <span>Editor VFX</span>
          <span className="text-[var(--dim)]">·</span>
          <input
            type="text"
            className="h-6 w-44 rounded border border-[var(--line)] bg-[#0b0e14] px-2 text-xs font-medium text-[var(--text)] outline-none focus:border-[var(--accent)]"
            value={effectData.name}
            onChange={(e) => applyEffectPatch({ name: e.target.value }, true)}
            aria-label="Nome do efeito VFX"
          />
          <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
            {target?.kind === 'file' ? target.path : 'Cena Separada'}
          </span>
        </div>

        <span className="flex-1" />

        <button
          type="button"
          className="btn small"
          onClick={() => {
            runtimeRef.current?.triggerBurst(25, selectedLayer?.id ?? 'all');
          }}
          title="Disparar Burst manual"
        >
          <PrismIcons.Bolt size={12} /> Burst
        </button>
        <button
          type="button"
          className="btn small"
          onClick={() => {
            runtimeRef.current?.reset();
            setCurrentTime(0);
          }}
          title="Reiniciar efeito"
        >
          <PrismIcons.Undo size={12} /> Reiniciar
        </button>
        <button
          type="button"
          className={`btn small ${showGrid ? 'primary' : ''}`}
          onClick={() => setShowGrid((v) => !v)}
          title="Mostrar/ocultar grade"
        >
          Grade
        </button>
        <button
          type="button"
          className="btn small primary"
          onClick={() => void handleSaveAsFile()}
          title="Salvar efeito como arquivo .ovfx no projeto"
        >
          <PrismIcons.FileArrowDown size={12} /> Salvar .ovfx
        </button>
        <button
          type="button"
          className="btn small ghost"
          onClick={closeVfxEditor}
          title="Fechar editor VFX e voltar à cena"
        >
          <PrismIcons.Xmark size={14} /> Fechar
        </button>
      </div>

      {/* Main Workspace Split */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Panel: Layers / Bursts / Tracks */}
        <aside className="flex w-64 shrink-0 flex-col border-r border-[var(--line)] bg-[#0f131b]">
          <div className="flex border-b border-[var(--line)] text-[11px] font-medium">
            <button
              type="button"
              className={`flex-1 py-2 text-center ${leftTab === 'layers' ? 'border-b-2 border-[var(--accent)] text-[var(--text)]' : 'text-[var(--muted)] hover:text-[var(--text)]'}`}
              onClick={() => setLeftTab('layers')}
            >
              Camadas ({effectData.layers.length})
            </button>
            <button
              type="button"
              className={`flex-1 py-2 text-center ${leftTab === 'bursts' ? 'border-b-2 border-[var(--accent)] text-[var(--text)]' : 'text-[var(--muted)] hover:text-[var(--text)]'}`}
              onClick={() => setLeftTab('bursts')}
            >
              Bursts ({effectData.bursts?.length ?? 0})
            </button>
            <button
              type="button"
              className={`flex-1 py-2 text-center ${leftTab === 'tracks' ? 'border-b-2 border-[var(--accent)] text-[var(--text)]' : 'text-[var(--muted)] hover:text-[var(--text)]'}`}
              onClick={() => setLeftTab('tracks')}
            >
              Anim ({effectData.tracks?.length ?? 0})
            </button>
          </div>

          {leftTab === 'layers' && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="grid grid-cols-2 gap-1 border-b border-[var(--line)] p-2">
                {(['particles', 'ribbon', 'mesh', 'shader_quad'] as VfxLayerKind[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    className="btn small justify-start text-[10px]"
                    onClick={() => addLayer(k)}
                  >
                    <PrismIcons.Plus size={11} /> {LAYER_KIND_LABELS[k]}
                  </button>
                ))}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-1.5 space-y-1">
                {effectData.layers.map((layer, idx) => {
                  const active = layer.id === selectedLayer?.id;
                  return (
                    <div
                      key={layer.id}
                      onClick={() => setSelectedLayerId(layer.id)}
                      className={`group flex cursor-pointer items-center gap-1.5 rounded border px-2 py-1.5 text-[11px] ${
                        active
                          ? 'border-[var(--accent)] bg-[#1b2232] text-[var(--text)]'
                          : 'border-transparent bg-[#121722] text-[var(--muted)] hover:border-[var(--line)] hover:text-[var(--text)]'
                      }`}
                    >
                      {layer.kind === 'particles' ? <PrismIcons.Flame size={12} className="shrink-0 text-amber-400" />
                        : layer.kind === 'shader_quad' ? <PrismIcons.Code size={12} className="shrink-0 text-sky-400" />
                          : <PrismIcons.Layers size={12} className="shrink-0 text-violet-400" />}
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{layer.name}</div>
                        <div className="text-[9.5px] text-[var(--dim)]">{LAYER_KIND_LABELS[layer.kind]}</div>
                      </div>
                      <button
                        type="button"
                        className="rounded p-0.5 hover:bg-white/10"
                        title={layer.enabled ? 'Desativar camada' : 'Ativar camada'}
                        onClick={(e) => { e.stopPropagation(); updateLayer(layer.id, { enabled: !layer.enabled }); }}
                      >
                        {layer.enabled ? <PrismIcons.Eye size={11} /> : <PrismIcons.EyeSlash size={11} className="opacity-50" />}
                      </button>
                      <button
                        type="button"
                        className="hidden rounded p-0.5 hover:bg-white/10 group-hover:inline-flex"
                        title="Subir"
                        disabled={idx === 0}
                        onClick={(e) => { e.stopPropagation(); moveLayer(layer.id, -1); }}
                      >
                        <PrismIcons.ArrowUp size={10} />
                      </button>
                      <button
                        type="button"
                        className="hidden rounded p-0.5 hover:bg-white/10 group-hover:inline-flex"
                        title="Descer"
                        disabled={idx === effectData.layers.length - 1}
                        onClick={(e) => { e.stopPropagation(); moveLayer(layer.id, 1); }}
                      >
                        <PrismIcons.ArrowDown size={10} />
                      </button>
                      <button
                        type="button"
                        className="hidden rounded p-0.5 hover:bg-white/10 group-hover:inline-flex"
                        title="Duplicar"
                        onClick={(e) => { e.stopPropagation(); duplicateLayer(layer); }}
                      >
                        <PrismIcons.Copy size={10} />
                      </button>
                      <button
                        type="button"
                        className="hidden rounded p-0.5 text-rose-400 hover:bg-rose-500/20 group-hover:inline-flex"
                        title="Remover"
                        onClick={(e) => { e.stopPropagation(); removeLayer(layer.id); }}
                      >
                        <PrismIcons.Trash size={10} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {leftTab === 'bursts' && (
            <div className="flex min-h-0 flex-1 flex-col p-2 gap-2 overflow-y-auto">
              <button type="button" className="btn small primary w-full" onClick={addBurst}>
                <PrismIcons.Plus size={12} /> Novo Burst no tempo atual
              </button>
              {(!effectData.bursts || effectData.bursts.length === 0) && (
                <div className="text-[11px] text-[var(--dim)] text-center py-4">
                  Nenhum evento de burst configurado.
                </div>
              )}
              {(effectData.bursts || []).map((b) => (
                <div key={b.id} className="rounded border border-[var(--line)] bg-[#131824] p-2 space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-amber-300 flex items-center gap-1"><PrismIcons.Bolt size={11} /> Burst</span>
                    <button type="button" className="text-rose-400 hover:text-rose-300" onClick={() => removeBurst(b.id)}>
                      <PrismIcons.Trash size={11} />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <label className="block">
                      <span className="text-[9.5px] text-[var(--dim)]">Tempo (s)</span>
                      <input
                        type="number"
                        step={0.05}
                        min={0}
                        max={duration}
                        value={b.time}
                        onChange={(e) => updateBurst(b.id, { time: Number(e.target.value) || 0 })}
                        className="mt-0.5 w-full rounded border border-[var(--line)] bg-[#0b0e14] px-1.5 py-0.5 text-[11px]"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[9.5px] text-[var(--dim)]">Qtd.</span>
                      <input
                        type="number"
                        step={1}
                        min={1}
                        max={500}
                        value={b.count}
                        onChange={(e) => updateBurst(b.id, { count: Math.max(1, Number(e.target.value) || 1) })}
                        className="mt-0.5 w-full rounded border border-[var(--line)] bg-[#0b0e14] px-1.5 py-0.5 text-[11px]"
                      />
                    </label>
                  </div>
                  <select
                    value={b.layerId}
                    onChange={(e) => updateBurst(b.id, { layerId: e.target.value })}
                    className="w-full rounded border border-[var(--line)] bg-[#0b0e14] px-1.5 py-1 text-[11px]"
                  >
                    <option value="all">Todas as camadas</option>
                    {effectData.layers.map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}

          {leftTab === 'tracks' && (
            <div className="flex min-h-0 flex-1 flex-col p-2 gap-2 overflow-y-auto">
              <button type="button" className="btn small primary w-full" onClick={addTrack}>
                <PrismIcons.Plus size={12} /> Nova Trilha Keyframe
              </button>
              {(!effectData.tracks || effectData.tracks.length === 0) && (
                <div className="text-[11px] text-[var(--dim)] text-center py-4">
                  Adicione trilhas para animar escala, emissão, intensidade ou posição manualmente.
                </div>
              )}
              {(effectData.tracks || []).map((tr) => (
                <div key={tr.id} className="rounded border border-[var(--line)] bg-[#131824] p-2 space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between gap-1">
                    <select
                      value={tr.property}
                      onChange={(e) => updateTrack(tr.id, { property: e.target.value as VfxKeyframeProperty })}
                      className="min-w-0 flex-1 rounded border border-[var(--line)] bg-[#0b0e14] px-1.5 py-0.5 text-[10.5px]"
                    >
                      {TRACK_PROPERTIES.map((p) => (
                        <option key={p.value} value={p.value}>{p.label}</option>
                      ))}
                    </select>
                    <button type="button" className="text-rose-400 hover:text-rose-300" onClick={() => removeTrack(tr.id)}>
                      <PrismIcons.Trash size={11} />
                    </button>
                  </div>
                  <select
                    value={tr.layerId}
                    onChange={(e) => updateTrack(tr.id, { layerId: e.target.value })}
                    className="w-full rounded border border-[var(--line)] bg-[#0b0e14] px-1.5 py-0.5 text-[10.5px]"
                  >
                    <option value="root">Raiz (todas)</option>
                    {effectData.layers.map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                  <div className="space-y-1">
                    {tr.keys.map((kf) => (
                      <div key={kf.id} className="flex items-center gap-1">
                        <input
                          type="number"
                          step={0.05}
                          min={0}
                          max={duration}
                          value={kf.time}
                          onChange={(e) => updateKeyframe(tr, kf.id, { time: Number(e.target.value) || 0 })}
                          className="w-14 rounded border border-[var(--line)] bg-[#0b0e14] px-1 py-0.5 text-[10px]"
                          title="Tempo (s)"
                        />
                        <input
                          type="number"
                          step={0.1}
                          value={kf.value}
                          onChange={(e) => updateKeyframe(tr, kf.id, { value: Number(e.target.value) || 0 })}
                          className="w-14 rounded border border-[var(--line)] bg-[#0b0e14] px-1 py-0.5 text-[10px]"
                          title="Valor"
                        />
                        <select
                          value={kf.interp}
                          onChange={(e) => updateKeyframe(tr, kf.id, { interp: e.target.value as VfxKeyframe['interp'] })}
                          className="min-w-0 flex-1 rounded border border-[var(--line)] bg-[#0b0e14] px-1 py-0.5 text-[10px]"
                        >
                          <option value="linear">Lin</option>
                          <option value="smooth">Suave</option>
                          <option value="step">Step</option>
                        </select>
                        <button type="button" className="text-rose-400" onClick={() => removeKeyframe(tr, kf.id)}>
                          <PrismIcons.Xmark size={10} />
                        </button>
                      </div>
                    ))}
                    <button type="button" className="btn small w-full text-[10px]" onClick={() => addKeyframe(tr)}>
                      <PrismIcons.Plus size={10} /> Keyframe ({currentTime.toFixed(2)}s)
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </aside>

        {/* Center: Live Isolated 3D VFX Viewport */}
        <main className="relative flex min-w-0 flex-1 flex-col bg-[#0a0d14]">
          <div ref={mountRef} className="min-h-0 w-full flex-1 [&_canvas]:block [&_canvas]:h-full [&_canvas]:w-full" />
          <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-2 rounded border border-white/10 bg-black/50 px-2 py-1 text-[10px] text-[var(--muted)] backdrop-blur-sm">
            <span>Cena VFX Isolada</span>
            <span>·</span>
            <span>Arraste para orbitar · Scroll para zoom</span>
          </div>
          {programError && (
            <div className="absolute bottom-3 left-3 right-3 flex items-center gap-2 rounded border border-rose-500/40 bg-rose-950/90 px-3 py-1.5 text-[11px] text-rose-200">
              <PrismIcons.CircleExclamation size={13} className="shrink-0" />
              <span className="truncate font-mono">{programError}</span>
            </div>
          )}
        </main>

        {/* Right Panel: Manual Layer Inspector / GLSL / Script */}
        <aside className="flex w-80 shrink-0 flex-col border-l border-[var(--line)] bg-[#0f131b]">
          <div className="flex border-b border-[var(--line)] text-[11px] font-medium">
            <button
              type="button"
              className={`flex flex-1 items-center justify-center gap-1 py-2 ${rightTab === 'props' ? 'border-b-2 border-[var(--accent)] text-[var(--text)]' : 'text-[var(--muted)] hover:text-[var(--text)]'}`}
              onClick={() => setRightTab('props')}
            >
              <PrismIcons.Sliders size={11} /> Parâmetros
            </button>
            <button
              type="button"
              className={`flex flex-1 items-center justify-center gap-1 py-2 ${rightTab === 'shader' ? 'border-b-2 border-[var(--accent)] text-[var(--text)]' : 'text-[var(--muted)] hover:text-[var(--text)]'}`}
              onClick={() => setRightTab('shader')}
            >
              <PrismIcons.SparklesFill size={11} /> GLSL
            </button>
            <button
              type="button"
              className={`flex flex-1 items-center justify-center gap-1 py-2 ${rightTab === 'script' ? 'border-b-2 border-[var(--accent)] text-[var(--text)]' : 'text-[var(--muted)] hover:text-[var(--text)]'}`}
              onClick={() => setRightTab('script')}
            >
              <PrismIcons.Code size={11} /> Script
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3 text-[11px] space-y-3">
            {rightTab === 'props' && selectedLayer && (
              <>
                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--dim)]">Camada</div>
                  <input
                    type="text"
                    value={selectedLayer.name}
                    onChange={(e) => updateLayer(selectedLayer.id, { name: e.target.value }, true)}
                    className="w-full rounded border border-[var(--line)] bg-[#0b0e14] px-2 py-1 text-xs"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    <label>
                      <span className="text-[9.5px] text-[var(--dim)]">Tipo</span>
                      <select
                        value={selectedLayer.kind}
                        onChange={(e) => updateLayer(selectedLayer.id, { kind: e.target.value as VfxLayerKind })}
                        className="mt-0.5 w-full rounded border border-[var(--line)] bg-[#0b0e14] px-1.5 py-1"
                      >
                        <option value="particles">Partículas</option>
                        <option value="ribbon">Trilha / Ribbon</option>
                        <option value="mesh">Malha VFX</option>
                        <option value="shader_quad">Shader GLSL</option>
                      </select>
                    </label>
                    <label>
                      <span className="text-[9.5px] text-[var(--dim)]">Blend Mode</span>
                      <select
                        value={selectedLayer.blendMode}
                        onChange={(e) => updateLayer(selectedLayer.id, { blendMode: e.target.value as VfxBlendMode })}
                        className="mt-0.5 w-full rounded border border-[var(--line)] bg-[#0b0e14] px-1.5 py-1"
                      >
                        <option value="additive">Aditivo</option>
                        <option value="screen">Screen</option>
                        <option value="normal">Normal</option>
                        <option value="multiply">Multiplicar</option>
                      </select>
                    </label>
                  </div>
                </div>

                {selectedLayer.kind === 'particles' && (
                  <div className="space-y-2 border-t border-[var(--line)] pt-2.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--dim)]">Emissor & Física</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <label>
                        <span className="text-[9.5px] text-[var(--dim)]">Forma Emissor</span>
                        <select
                          value={selectedLayer.emitterShape}
                          onChange={(e) => updateLayer(selectedLayer.id, { emitterShape: e.target.value as VfxEmitterShape })}
                          className="mt-0.5 w-full rounded border border-[var(--line)] bg-[#0b0e14] px-1.5 py-1"
                        >
                          <option value="point">Ponto</option>
                          <option value="sphere">Esfera</option>
                          <option value="box">Caixa</option>
                          <option value="disc">Disco</option>
                          <option value="cone">Cone</option>
                          <option value="ring">Anel</option>
                        </select>
                      </label>
                      <label>
                        <span className="text-[9.5px] text-[var(--dim)]">Sprite</span>
                        <select
                          value={selectedLayer.particleShape}
                          onChange={(e) => updateLayer(selectedLayer.id, { particleShape: e.target.value as VfxParticleShape })}
                          className="mt-0.5 w-full rounded border border-[var(--line)] bg-[#0b0e14] px-1.5 py-1"
                        >
                          <option value="soft">Suave</option>
                          <option value="spark">Faísca</option>
                          <option value="ring">Anel</option>
                          <option value="star">Estrela</option>
                          <option value="smoke">Fumaça</option>
                          <option value="slash">Corte</option>
                          <option value="diamond">Diamante</option>
                        </select>
                      </label>
                    </div>
                    <VfxNum label="Máx. Partículas" value={selectedLayer.maxParticles} min={10} max={4000} step={10}
                      onChange={(v) => updateLayer(selectedLayer.id, { maxParticles: Math.round(v) })} />
                    <VfxNum label="Taxa Emissão (/s)" value={selectedLayer.emissionRate} min={0} max={500} step={1}
                      onChange={(v) => updateLayer(selectedLayer.id, { emissionRate: v }, true)} />
                    <VfxNum label="Vida (s)" value={selectedLayer.lifetime} min={0.1} max={10} step={0.05}
                      onChange={(v) => updateLayer(selectedLayer.id, { lifetime: v }, true)} />
                    <VfxNum label="Raio Emissor" value={selectedLayer.emitterRadius} min={0} max={5} step={0.05}
                      onChange={(v) => updateLayer(selectedLayer.id, { emitterRadius: v }, true)} />
                    <VfxNum label="Velocidade" value={selectedLayer.speed} min={0} max={20} step={0.1}
                      onChange={(v) => updateLayer(selectedLayer.id, { speed: v }, true)} />
                    <VfxNum label="Dispersão" value={selectedLayer.spread} min={0} max={4} step={0.05}
                      onChange={(v) => updateLayer(selectedLayer.id, { spread: v }, true)} />
                    <VfxNum label="Gravidade" value={selectedLayer.gravity} min={-20} max={20} step={0.1}
                      onChange={(v) => updateLayer(selectedLayer.id, { gravity: v }, true)} />
                    <VfxNum label="Arrasto (Drag)" value={selectedLayer.drag} min={0} max={5} step={0.05}
                      onChange={(v) => updateLayer(selectedLayer.id, { drag: v }, true)} />
                    <VfxNum label="Turbulência" value={selectedLayer.turbulence} min={0} max={5} step={0.05}
                      onChange={(v) => updateLayer(selectedLayer.id, { turbulence: v }, true)} />
                    <VfxNum label="Vórtice" value={selectedLayer.vortex} min={-10} max={10} step={0.1}
                      onChange={(v) => updateLayer(selectedLayer.id, { vortex: v }, true)} />
                    <VfxNum label="Tamanho Inicial" value={selectedLayer.sizeStart} min={0.02} max={4} step={0.02}
                      onChange={(v) => updateLayer(selectedLayer.id, { sizeStart: v }, true)} />
                    <VfxNum label="Tamanho Final" value={selectedLayer.sizeEnd} min={0} max={4} step={0.02}
                      onChange={(v) => updateLayer(selectedLayer.id, { sizeEnd: v }, true)} />
                    <VfxNum label="Giro (rad/s)" value={selectedLayer.spinSpeed} min={-15} max={15} step={0.1}
                      onChange={(v) => updateLayer(selectedLayer.id, { spinSpeed: v }, true)} />
                  </div>
                )}

                {selectedLayer.kind === 'ribbon' && (
                  <div className="space-y-2 border-t border-[var(--line)] pt-2.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--dim)]">Trilha / Ribbon</div>
                    <VfxNum label="Comprimento (pts)" value={selectedLayer.trailLength} min={4} max={120} step={1}
                      onChange={(v) => updateLayer(selectedLayer.id, { trailLength: Math.round(v) })} />
                    <VfxNum label="Largura" value={selectedLayer.trailWidth} min={0.02} max={2} step={0.02}
                      onChange={(v) => updateLayer(selectedLayer.id, { trailWidth: v }, true)} />
                    <VfxNum label="Raio de Órbita" value={selectedLayer.orbitRadius} min={0.05} max={5} step={0.05}
                      onChange={(v) => updateLayer(selectedLayer.id, { orbitRadius: v }, true)} />
                    <VfxNum label="Vel. de Órbita" value={selectedLayer.orbitSpeed} min={0} max={15} step={0.1}
                      onChange={(v) => updateLayer(selectedLayer.id, { orbitSpeed: v }, true)} />
                    <VfxNum label="Ondulação" value={selectedLayer.turbulence} min={0} max={3} step={0.05}
                      onChange={(v) => updateLayer(selectedLayer.id, { turbulence: v }, true)} />
                  </div>
                )}

                {(selectedLayer.kind === 'mesh' || selectedLayer.kind === 'shader_quad') && (
                  <div className="space-y-2 border-t border-[var(--line)] pt-2.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--dim)]">Malha & Escala</div>
                    {selectedLayer.kind === 'mesh' && (
                      <>
                        <select
                          value={selectedLayer.meshShape}
                          onChange={(e) => updateLayer(selectedLayer.id, { meshShape: e.target.value as VfxMeshShape })}
                          className="w-full rounded border border-[var(--line)] bg-[#0b0e14] px-1.5 py-1"
                        >
                          <option value="ring">Anel</option>
                          <option value="sphere">Esfera</option>
                          <option value="cone">Cone</option>
                          <option value="cylinder">Cilindro</option>
                          <option value="slash_arc">Arco de Corte</option>
                          <option value="icosphere">Icoesfera</option>
                        </select>
                        <label className="flex items-center gap-2 text-[11px]">
                          <input
                            type="checkbox"
                            checked={selectedLayer.wireframe}
                            onChange={(e) => updateLayer(selectedLayer.id, { wireframe: e.target.checked })}
                          />
                          Wireframe
                        </label>
                      </>
                    )}
                    <VfxNum label="Escala Inicial" value={selectedLayer.scaleStart} min={0.05} max={8} step={0.05}
                      onChange={(v) => updateLayer(selectedLayer.id, { scaleStart: v }, true)} />
                    <VfxNum label="Escala Final" value={selectedLayer.scaleEnd} min={0.05} max={10} step={0.05}
                      onChange={(v) => updateLayer(selectedLayer.id, { scaleEnd: v }, true)} />
                    <VfxNum label="Rotação Y (rad/s)" value={selectedLayer.rotSpeed?.[1] ?? 0} min={-12} max={12} step={0.1}
                      onChange={(v) => updateLayer(selectedLayer.id, { rotSpeed: [selectedLayer.rotSpeed?.[0] ?? 0, v, selectedLayer.rotSpeed?.[2] ?? 0] }, true)} />
                  </div>
                )}

                {/* Color Ramp Editor */}
                <div className="space-y-2 border-t border-[var(--line)] pt-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--dim)]">Gradiente de Cor</span>
                    <button
                      type="button"
                      className="btn small text-[9.5px]"
                      onClick={() => {
                        const stops: VfxColorStop[] = [
                          ...(selectedLayer.colorStops || []),
                          { t: 0.5, color: '#38bdf8', alpha: 1 },
                        ].sort((a, b) => a.t - b.t);
                        updateLayer(selectedLayer.id, { colorStops: stops });
                      }}
                    >
                      <PrismIcons.Plus size={10} /> Cor
                    </button>
                  </div>
                  <div className="space-y-1">
                    {(selectedLayer.colorStops || []).map((st, idx) => (
                      <div key={idx} className="flex items-center gap-1.5">
                        <input
                          type="color"
                          value={st.color}
                          onChange={(e) => {
                            const stops = [...selectedLayer.colorStops];
                            stops[idx] = { ...st, color: e.target.value };
                            updateLayer(selectedLayer.id, { colorStops: stops }, true);
                          }}
                          className="h-6 w-7 cursor-pointer rounded border border-[var(--line)] bg-transparent p-0"
                        />
                        <input
                          type="number"
                          min={0}
                          max={1}
                          step={0.05}
                          value={st.t}
                          onChange={(e) => {
                            const stops = [...selectedLayer.colorStops];
                            stops[idx] = { ...st, t: Math.max(0, Math.min(1, Number(e.target.value) || 0)) };
                            updateLayer(selectedLayer.id, { colorStops: stops.sort((a, b) => a.t - b.t) }, true);
                          }}
                          className="w-14 rounded border border-[var(--line)] bg-[#0b0e14] px-1 py-0.5 text-[10px]"
                          title="Posição (0..1)"
                        />
                        <input
                          type="number"
                          min={0}
                          max={1}
                          step={0.05}
                          value={st.alpha}
                          onChange={(e) => {
                            const stops = [...selectedLayer.colorStops];
                            stops[idx] = { ...st, alpha: Math.max(0, Math.min(1, Number(e.target.value) || 0)) };
                            updateLayer(selectedLayer.id, { colorStops: stops }, true);
                          }}
                          className="w-14 rounded border border-[var(--line)] bg-[#0b0e14] px-1 py-0.5 text-[10px]"
                          title="Alpha (0..1)"
                        />
                        {selectedLayer.colorStops.length > 1 && (
                          <button
                            type="button"
                            className="text-rose-400"
                            onClick={() => {
                              const stops = selectedLayer.colorStops.filter((_, i) => i !== idx);
                              updateLayer(selectedLayer.id, { colorStops: stops });
                            }}
                          >
                            <PrismIcons.Trash size={11} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}

            {rightTab === 'shader' && selectedLayer && (
              <div className="space-y-2.5">
                <label className="flex items-center justify-between gap-2 rounded border border-[var(--line)] bg-[#131824] px-2 py-1.5">
                  <span className="font-medium">Ativar Shader GLSL</span>
                  <input
                    type="checkbox"
                    checked={selectedLayer.shaderEnabled}
                    onChange={(e) => updateLayer(selectedLayer.id, { shaderEnabled: e.target.checked })}
                  />
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <label>
                    <span className="text-[9.5px] text-[var(--dim)]">Cor A</span>
                    <input
                      type="color"
                      value={selectedLayer.shaderColorA || '#38bdf8'}
                      onChange={(e) => updateLayer(selectedLayer.id, { shaderColorA: e.target.value }, true)}
                      className="mt-0.5 block h-7 w-full rounded border border-[var(--line)] bg-transparent p-0"
                    />
                  </label>
                  <label>
                    <span className="text-[9.5px] text-[var(--dim)]">Cor B</span>
                    <input
                      type="color"
                      value={selectedLayer.shaderColorB || '#f97316'}
                      onChange={(e) => updateLayer(selectedLayer.id, { shaderColorB: e.target.value }, true)}
                      className="mt-0.5 block h-7 w-full rounded border border-[var(--line)] bg-transparent p-0"
                    />
                  </label>
                </div>
                <VfxNum label="Intensidade" value={selectedLayer.shaderIntensity ?? 1.5} min={0.1} max={6} step={0.1}
                  onChange={(v) => updateLayer(selectedLayer.id, { shaderIntensity: v }, true)} />
                <VfxNum label="Escala Ruído" value={selectedLayer.shaderNoiseScale ?? 2.5} min={0.2} max={12} step={0.1}
                  onChange={(v) => updateLayer(selectedLayer.id, { shaderNoiseScale: v }, true)} />
                <VfxNum label="Vel. Scroll UV" value={selectedLayer.shaderScrollSpeed ?? 0.8} min={-5} max={5} step={0.1}
                  onChange={(v) => updateLayer(selectedLayer.id, { shaderScrollSpeed: v }, true)} />
                <label className="block">
                  <span className="text-[10px] font-semibold text-[var(--dim)]">Vertex Shader (GLSL)</span>
                  <textarea
                    rows={7}
                    spellCheck={false}
                    value={selectedLayer.vertexShader || DEFAULT_VFX_VERTEX_SHADER}
                    onChange={(e) => updateLayer(selectedLayer.id, { vertexShader: e.target.value }, true)}
                    className="mt-1 w-full rounded border border-[var(--line)] bg-[#070a0f] p-2 font-mono text-[10px] leading-relaxed text-sky-200 outline-none focus:border-[var(--accent)]"
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] font-semibold text-[var(--dim)]">Fragment Shader (GLSL)</span>
                  <textarea
                    rows={12}
                    spellCheck={false}
                    value={selectedLayer.fragmentShader || DEFAULT_VFX_FRAGMENT_SHADER}
                    onChange={(e) => updateLayer(selectedLayer.id, { fragmentShader: e.target.value }, true)}
                    className="mt-1 w-full rounded border border-[var(--line)] bg-[#070a0f] p-2 font-mono text-[10px] leading-relaxed text-emerald-200 outline-none focus:border-[var(--accent)]"
                  />
                </label>
                <button type="button" className="btn small primary w-full" onClick={handleCompileGlsl}>
                  Compilar e Validar GLSL
                </button>
                {shaderStatus && (
                  <div className={`flex items-start gap-1.5 rounded border p-2 text-[10px] ${shaderStatus.ok ? 'border-emerald-500/40 bg-emerald-950/50 text-emerald-200' : 'border-rose-500/40 bg-rose-950/60 text-rose-200'}`}>
                    {shaderStatus.ok ? <PrismIcons.CircleCheck size={12} className="shrink-0 mt-0.5" /> : <PrismIcons.CircleExclamation size={12} className="shrink-0 mt-0.5" />}
                    <span className="font-mono break-words">{shaderStatus.ok ? 'Shader válido.' : shaderStatus.error}</span>
                  </div>
                )}
              </div>
            )}

            {rightTab === 'script' && (
              <div className="flex h-full flex-col gap-2">
                <div className="text-[10px] leading-relaxed text-[var(--muted)]">
                  Programa manual executado em tempo real a cada frame. Use <code className="text-sky-300">ctx.time</code>, <code className="text-sky-300">ctx.progress</code>, <code className="text-sky-300">ctx.layer(0)</code> e <code className="text-sky-300">ctx.burst(n)</code>.
                </div>
                <textarea
                  rows={18}
                  spellCheck={false}
                  value={effectData.programCode ?? DEFAULT_VFX_PROGRAM_CODE}
                  onChange={(e) => applyEffectPatch({ programCode: e.target.value }, true)}
                  className="min-h-[260px] flex-1 rounded border border-[var(--line)] bg-[#070a0f] p-2 font-mono text-[10.5px] leading-relaxed text-amber-100 outline-none focus:border-[var(--accent)]"
                />
                {programError && (
                  <div className="rounded border border-rose-500/40 bg-rose-950/60 p-2 font-mono text-[10px] text-rose-200">
                    {programError}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Bottom Timeline Scrubber */}
      <footer className="flex h-14 shrink-0 items-center gap-3 border-t border-[var(--line)] bg-[#10141d] px-3">
        <button
          type="button"
          className="btn small primary"
          onClick={() => {
            const next = !playing;
            setPlaying(next);
            applyEffectPatch({ playing: next });
          }}
        >
          {playing ? <PrismIcons.Pause size={12} /> : <PrismIcons.Play size={12} />}
          {playing ? 'Pausar' : 'Reproduzir'}
        </button>

        <span className="w-20 font-mono text-[11px] text-[var(--muted)]">
          {currentTime.toFixed(2)}s / {duration.toFixed(2)}s
        </span>

        <div className="relative flex flex-1 items-center">
          <div className="relative h-6 w-full rounded border border-[var(--line)] bg-[#0b0e14]">
            <div
              className="pointer-events-none absolute inset-y-0 left-0 bg-[var(--accent)]/20"
              style={{ width: `${progressPct}%` }}
            />
            {(effectData.bursts || []).map((b) => (
              <div
                key={b.id}
                className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-amber-400"
                style={{ left: `${Math.max(0, Math.min(100, (b.time / duration) * 100))}%` }}
                title={`Burst ${b.count}x em ${b.time}s`}
              />
            ))}
            {(effectData.tracks || []).flatMap((tr) =>
              tr.keys.map((k) => (
                <div
                  key={k.id}
                  className="pointer-events-none absolute top-1 h-2 w-2 -translate-x-1 rotate-45 bg-sky-400"
                  style={{ left: `${Math.max(0, Math.min(100, (k.time / duration) * 100))}%` }}
                />
              )),
            )}
            <input
              type="range"
              min={0}
              max={duration}
              step={0.01}
              value={Math.min(duration, currentTime)}
              onChange={(e) => {
                const t = Number(e.target.value) || 0;
                setPlaying(false);
                setCurrentTime(t);
                runtimeRef.current?.seek(t);
              }}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              aria-label="Linha do tempo VFX"
            />
            <div
              className="pointer-events-none absolute inset-y-0 w-0.5 bg-[var(--accent)]"
              style={{ left: `${progressPct}%` }}
            />
          </div>
        </div>

        <label className="flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
          <input
            type="checkbox"
            checked={effectData.loop !== false}
            onChange={(e) => applyEffectPatch({ loop: e.target.checked })}
          />
          Loop
        </label>

        <label className="flex items-center gap-1 text-[11px] text-[var(--muted)]">
          <span>Dur.</span>
          <input
            type="number"
            min={0.2}
            max={30}
            step={0.5}
            value={duration}
            onChange={(e) => applyEffectPatch({ duration: Math.max(0.2, Number(e.target.value) || 3) })}
            className="w-14 rounded border border-[var(--line)] bg-[#0b0e14] px-1.5 py-0.5 text-[11px]"
          />
        </label>

        <label className="flex items-center gap-1 text-[11px] text-[var(--muted)]">
          <span>Vel.</span>
          <input
            type="number"
            min={0.1}
            max={4}
            step={0.1}
            value={effectData.playbackSpeed ?? 1}
            onChange={(e) => applyEffectPatch({ playbackSpeed: Math.max(0.1, Number(e.target.value) || 1) })}
            className="w-12 rounded border border-[var(--line)] bg-[#0b0e14] px-1.5 py-0.5 text-[11px]"
          />
        </label>
      </footer>
    </div>
  );
}

function VfxNum({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block space-y-0.5">
      <div className="flex items-center justify-between text-[10px]">
        <span className="text-[var(--muted)]">{label}</span>
        <span className="font-mono text-[var(--dim)]">{Number.isFinite(value) ? Number(value.toFixed(2)) : 0}</span>
      </div>
      <div className="flex items-center gap-1.5">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={Number.isFinite(value) ? value : min}
          onChange={(e) => onChange(Number(e.target.value))}
          className="h-1 flex-1 accent-[var(--accent)]"
        />
        <input
          type="number"
          min={min}
          max={max}
          step={step}
          value={Number.isFinite(value) ? value : 0}
          onChange={(e) => onChange(Number(e.target.value) || 0)}
          className="w-14 rounded border border-[var(--line)] bg-[#0b0e14] px-1 py-0.5 font-mono text-[10px]"
        />
      </div>
    </label>
  );
}
