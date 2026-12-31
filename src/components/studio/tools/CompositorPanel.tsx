import { useEffect, useRef, useState } from 'react';
import { PrismIcons } from '../../ui/PrismIcons';
import { useStudio } from '../../../store/studioStore';
import { clock } from '../../../store/clock';
import { notify } from '../../../store/toastStore';
import { getViewportRenderer } from '../../../engine/render/bridge';
import { composeFrameToCanvas, preloadCompositorImages } from '../../../engine/render/compositorRender';
import { ColorField, Field, NumberField, SelectField, SliderField, TextField } from '../../ui/controls';
import { uid } from '../../../lib/utils';
import type { CompositorBlend, CompositorGrade, CompositorLayer, CompositorState } from '../../../types';

const DEFAULT_COMP: CompositorState = {
  layers: [
    { id: 'bg-default', name: 'Fundo Sólido 2D', kind: 'solid', visible: true, opacity: 1, blend: 'source-over', x: 0, y: 0, scale: 1, rotation: 0, color: '#0b1020', colorB: '#1a233d' },
    { id: 'vp-default', name: 'Camada 3D (Viewport)', kind: 'viewport', visible: true, opacity: 1, blend: 'source-over', x: 0, y: 0, scale: 1, rotation: 0 },
  ],
  grade: { exposure: 1, contrast: 1, saturation: 1, hue: 0, vignette: 0.15 },
};

const BLEND_OPTIONS: Array<{ value: CompositorBlend; label: string }> = [
  { value: 'source-over', label: 'Normal' },
  { value: 'multiply', label: 'Multiplicar' },
  { value: 'screen', label: 'Tela (Screen)' },
  { value: 'overlay', label: 'Sobrepor (Overlay)' },
  { value: 'lighter', label: 'Aditivo (Lighter)' },
];

export function CompositorPanel() {
  const project = useStudio((s) => s.project);
  const comp: CompositorState = project?.compositor ?? DEFAULT_COMP;
  const [selectedId, setSelectedId] = useState(comp.layers[0]?.id ?? '');
  const [vpDataUrl, setVpDataUrl] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const imgCache = useRef<Map<string, HTMLImageElement>>(new Map());

  const saveComp = (next: CompositorState, coalesce = true) => {
    useStudio.getState().mutate('Editar compositor', (p) => {
      p.compositor = next;
    }, coalesce);
  };

  const capture3D = async () => {
    const r = getViewportRenderer();
    if (!r) return;
    try {
      const url = await r.captureImage(960, 540, Math.round(clock.frame));
      setVpDataUrl(url);
      notify('Camada 3D atualizada da viewport.', { title: 'Compositor', variant: 'info' });
    } catch {
      notify('Não foi possível capturar a viewport 3D.', { title: 'Erro', variant: 'error' });
    }
  };

  useEffect(() => {
    void capture3D();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const render = async () => {
      const c = canvasRef.current;
      if (!c) return;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      let vpImg: HTMLImageElement | null = null;
      if (vpDataUrl) {
        try {
          vpImg = await new Promise<HTMLImageElement>((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = reject;
            img.src = vpDataUrl;
          });
        } catch {
          vpImg = null;
        }
      }
      await preloadCompositorImages(comp, imgCache.current);
      if (cancelled) return;
      composeFrameToCanvas(ctx, c.width, c.height, vpImg, comp, imgCache.current);
    };
    void render();
    return () => { cancelled = true; };
  }, [comp, vpDataUrl]);

  const active = comp.layers.find((l) => l.id === selectedId) ?? comp.layers[0] ?? null;

  const addLayer = (layer: CompositorLayer) => {
    saveComp({ ...comp, layers: [...comp.layers, layer] }, false);
    setSelectedId(layer.id);
  };

  const updateLayer = (id: string, patch: Partial<CompositorLayer>) => {
    saveComp({ ...comp, layers: comp.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) }, true);
  };

  const moveLayer = (id: string, dir: -1 | 1) => {
    const idx = comp.layers.findIndex((l) => l.id === id);
    const dst = idx + dir;
    if (idx < 0 || dst < 0 || dst >= comp.layers.length) return;
    const arr = [...comp.layers];
    [arr[idx], arr[dst]] = [arr[dst], arr[idx]];
    saveComp({ ...comp, layers: arr }, false);
  };

  const removeLayer = (id: string) => {
    saveComp({ ...comp, layers: comp.layers.filter((l) => l.id !== id) }, false);
  };

  const updateGrade = (patch: Partial<CompositorGrade>) => {
    saveComp({ ...comp, grade: { ...comp.grade, ...patch } }, true);
  };

  const onAddImage = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      addLayer({
        id: uid('lyr_'),
        name: file.name,
        kind: 'image',
        visible: true,
        opacity: 1,
        blend: 'source-over',
        x: 0,
        y: 0,
        scale: 1,
        rotation: 0,
        imageUrl: String(reader.result),
      });
    };
    reader.readAsDataURL(file);
    if (fileRef.current) fileRef.current.value = '';
  };

  const exportPNG = () => {
    const c = canvasRef.current;
    if (!c) return;
    const a = document.createElement('a');
    a.href = c.toDataURL('image/png');
    a.download = `composicao-frame-${Math.round(clock.frame)}.png`;
    a.click();
    notify('Composição 2D+3D exportada em PNG.', { title: 'Compositor', variant: 'success' });
  };

  return (
    <div className="pro-panel-grid">
      <div className="pro-card">
        <div className="pro-card-head">
          <PrismIcons.Layers size={14} />
          <b>Visualização 2D + 3D</b>
          <span style={{ flex: 1 }} />
          <button className="btn small" onClick={() => void capture3D()}><PrismIcons.Refresh size={12} /> Atualizar 3D</button>
          <button className="btn small primary" onClick={exportPNG}><PrismIcons.Download size={12} /> Exportar PNG</button>
        </div>
        <canvas ref={canvasRef} width={960} height={540} className="mocap-canvas" />
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => onAddImage(e.target.files?.[0] ?? null)} />
          <button className="btn small" onClick={() => fileRef.current?.click()}><PrismIcons.Picture size={12} /> Imagem 2D</button>
          <button className="btn small" onClick={() => addLayer({ id: uid('lyr_'), name: 'Texto 2D', kind: 'text', visible: true, opacity: 1, blend: 'source-over', x: 0, y: 0, scale: 1, rotation: 0, text: 'Orvia Animation', color: '#ffffff', fontSize: 48 })}><PrismIcons.Font size={12} /> Texto</button>
          <button className="btn small" onClick={() => addLayer({ id: uid('lyr_'), name: 'Cor sólida', kind: 'solid', visible: true, opacity: 0.4, blend: 'overlay', x: 0, y: 0, scale: 1, rotation: 0, color: '#35d6c8', colorB: '#8b7cff' })}><PrismIcons.Square size={12} /> Cor / Gradiente</button>
        </div>
        <div className="pro-sublist" style={{ maxHeight: 150, overflowY: 'auto' }}>
          {comp.layers.map((l, idx) => (
            <div
              key={l.id}
              className={`pro-list-row${active?.id === l.id ? ' active' : ''}`}
              style={{ cursor: 'pointer' }}
              onClick={() => setSelectedId(l.id)}
            >
              <span><b>{l.name}</b> <span className="muted" style={{ fontSize: 10 }}>({l.kind})</span></span>
              <div className="row" style={{ gap: 2 }}>
                <button className="iconbtn" onClick={(e) => { e.stopPropagation(); moveLayer(l.id, -1); }} disabled={idx === 0}><PrismIcons.ArrowUp size={11} /></button>
                <button className="iconbtn" onClick={(e) => { e.stopPropagation(); moveLayer(l.id, 1); }} disabled={idx === comp.layers.length - 1}><PrismIcons.ArrowDown size={11} /></button>
                <button className="iconbtn" onClick={(e) => { e.stopPropagation(); updateLayer(l.id, { visible: !l.visible }); }}>{l.visible ? <PrismIcons.Eye size={12} /> : <PrismIcons.EyeSlash size={12} />}</button>
                <button className="iconbtn" onClick={(e) => { e.stopPropagation(); removeLayer(l.id); }}><PrismIcons.Trash size={12} /></button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="pro-card">
        <div className="pro-card-head">
          <PrismIcons.Layers size={14} />
          <b>Propriedades da camada</b>
        </div>
        {active ? (
          <>
            <Field label="Nome"><TextField value={active.name} onChange={(v) => updateLayer(active.id, { name: v })} /></Field>
            <Field label="Modo de mesclagem"><SelectField value={active.blend} onChange={(v) => updateLayer(active.id, { blend: v as CompositorBlend })} options={BLEND_OPTIONS} /></Field>
            <SliderField label="Opacidade" value={active.opacity} min={0} max={1} step={0.02} onChange={(v) => updateLayer(active.id, { opacity: v })} />
            <div className="pro-two-col">
              <Field label="Posição X"><NumberField value={active.x} step={4} onChange={(v) => updateLayer(active.id, { x: v })} /></Field>
              <Field label="Posição Y"><NumberField value={active.y} step={4} onChange={(v) => updateLayer(active.id, { y: v })} /></Field>
              <Field label="Escala"><NumberField value={active.scale} step={0.05} onChange={(v) => updateLayer(active.id, { scale: Math.max(0.05, v) })} /></Field>
              <Field label="Rotação (°)"><NumberField value={active.rotation} step={1} onChange={(v) => updateLayer(active.id, { rotation: v })} /></Field>
            </div>
            {active.kind === 'solid' && (
              <div className="pro-two-col">
                <Field label="Cor topo"><ColorField value={active.color ?? '#0b1020'} onChange={(v) => updateLayer(active.id, { color: v })} /></Field>
                <Field label="Cor base"><ColorField value={active.colorB ?? '#1a233d'} onChange={(v) => updateLayer(active.id, { colorB: v })} /></Field>
              </div>
            )}
            {active.kind === 'text' && (
              <>
                <Field label="Texto"><TextField value={active.text ?? ''} onChange={(v) => updateLayer(active.id, { text: v })} /></Field>
                <div className="pro-two-col">
                  <Field label="Cor"><ColorField value={active.color ?? '#ffffff'} onChange={(v) => updateLayer(active.id, { color: v })} /></Field>
                  <Field label="Tamanho"><NumberField value={active.fontSize ?? 42} step={2} onChange={(v) => updateLayer(active.id, { fontSize: Math.max(10, v) })} /></Field>
                </div>
              </>
            )}
          </>
        ) : (
          <div className="empty-note">Selecione uma camada.</div>
        )}

        <div className="pro-card-head" style={{ marginTop: 10 }}>
          <b>Color Grading Manual (Global)</b>
        </div>
        <SliderField label="Exposição" value={comp.grade.exposure} min={0.2} max={2} step={0.02} onChange={(v) => updateGrade({ exposure: v })} />
        <SliderField label="Contraste" value={comp.grade.contrast} min={0.2} max={2} step={0.02} onChange={(v) => updateGrade({ contrast: v })} />
        <SliderField label="Saturação" value={comp.grade.saturation} min={0} max={2.5} step={0.02} onChange={(v) => updateGrade({ saturation: v })} />
        <SliderField label="Matiz (Hue)" value={comp.grade.hue} min={-180} max={180} step={1} onChange={(v) => updateGrade({ hue: v })} format={(v) => `${Math.round(v)}°`} />
        <SliderField label="Vinheta" value={comp.grade.vignette} min={0} max={0.9} step={0.02} onChange={(v) => updateGrade({ vignette: v })} />
      </div>
    </div>
  );
}
