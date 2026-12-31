import { useState } from 'react';
import { PrismIcons } from '../../ui/PrismIcons';
import { useStudio } from '../../../store/studioStore';
import { notify } from '../../../store/toastStore';
import { getViewportRenderer } from '../../../engine/render/bridge';
import { ColorField, Field, NumberField, SelectField, SliderField, ToggleRow } from '../../ui/controls';
import type { ClothData, HairData } from '../../../types';

export function ClothHairPanel() {
  const project = useStudio((s) => s.project);
  const addCloth = useStudio((s) => s.addCloth);
  const addHair = useStudio((s) => s.addHair);
  const setSelection = useStudio((s) => s.setSelection);
  const cloths = (project?.objects ?? []).filter((o) => o.kind === 'cloth' && o.cloth);
  const hairs = (project?.objects ?? []).filter((o) => o.kind === 'hair' && o.hair);
  const [selectedClothId, setSelectedClothId] = useState(cloths[0]?.id ?? '');
  const [selectedHairId, setSelectedHairId] = useState(hairs[0]?.id ?? '');

  const clothObj = cloths.find((o) => o.id === selectedClothId) ?? cloths[0] ?? null;
  const hairObj = hairs.find((o) => o.id === selectedHairId) ?? hairs[0] ?? null;

  const updateCloth = (patch: Partial<ClothData>) => {
    if (!clothObj) return;
    useStudio.getState().mutate('Ajustar tecido', (p) => {
      const o = p.objects.find((x) => x.id === clothObj.id);
      if (o?.cloth) o.cloth = { ...o.cloth, ...patch };
    }, true);
  };

  const updateHair = (patch: Partial<HairData>) => {
    if (!hairObj) return;
    useStudio.getState().mutate('Ajustar cabelo/pelo', (p) => {
      const o = p.objects.find((x) => x.id === hairObj.id);
      if (o?.hair) o.hair = { ...o.hair, ...patch };
    }, true);
  };

  const resetAll = () => {
    getViewportRenderer()?.runtime.resetSims();
    notify('Simulações de tecido e cabelo reiniciadas.', { title: 'Simulação', variant: 'info' });
  };

  const stepOnce = () => {
    getViewportRenderer()?.runtime.stepSims(1 / 30, true);
  };

  return (
    <div className="pro-panel-grid">
      <div className="pro-card">
        <div className="pro-card-head">
          <PrismIcons.Layers size={14} />
          <b>Cloth Simulation (Tecidos & Roupas)</b>
          <span style={{ flex: 1 }} />
          <button className="btn small primary" onClick={addCloth}><PrismIcons.Plus size={12} /> Novo tecido</button>
        </div>

        {cloths.length ? (
          <>
            <Field label="Malha de tecido">
              <SelectField
                value={clothObj?.id ?? ''}
                onChange={(id) => { setSelectedClothId(id); setSelection([id]); }}
                options={cloths.map((c) => ({ value: c.id, label: c.name }))}
              />
            </Field>
            {clothObj?.cloth && (
              <>
                <div className="pro-two-col">
                  <Field label="Colunas"><NumberField value={clothObj.cloth.cols} step={1} onChange={(v) => updateCloth({ cols: Math.max(4, Math.min(40, Math.round(v))) })} /></Field>
                  <Field label="Linhas"><NumberField value={clothObj.cloth.rows} step={1} onChange={(v) => updateCloth({ rows: Math.max(4, Math.min(40, Math.round(v))) })} /></Field>
                  <Field label="Largura"><NumberField value={clothObj.cloth.width} step={0.1} onChange={(v) => updateCloth({ width: Math.max(0.2, v) })} /></Field>
                  <Field label="Altura"><NumberField value={clothObj.cloth.height} step={0.1} onChange={(v) => updateCloth({ height: Math.max(0.2, v) })} /></Field>
                </div>
                <SliderField label="Rigidez" value={clothObj.cloth.stiffness} min={0.1} max={1} step={0.02} onChange={(v) => updateCloth({ stiffness: v })} />
                <SliderField label="Amortecimento" value={clothObj.cloth.damping} min={0} max={2} step={0.05} onChange={(v) => updateCloth({ damping: v })} format={(v) => v.toFixed(2)} />
                <SliderField label="Gravidade" value={clothObj.cloth.gravity} min={-5} max={25} step={0.1} onChange={(v) => updateCloth({ gravity: v })} />
                <SliderField label="Vento" value={clothObj.cloth.wind} min={-10} max={10} step={0.1} onChange={(v) => updateCloth({ wind: v })} />
                <ToggleRow label="Prender topo" on={clothObj.cloth.pinTop} onChange={(v) => updateCloth({ pinTop: v })} />
                <ToggleRow label="Prender cantos superiores" on={clothObj.cloth.pinCorners} onChange={(v) => updateCloth({ pinCorners: v })} />
                <Field label="Cor do tecido"><ColorField value={clothObj.cloth.color} onChange={(v) => updateCloth({ color: v })} /></Field>
              </>
            )}
          </>
        ) : (
          <div className="empty-note">Nenhum tecido na cena. Clique em “Novo tecido” para criar um pano físico editável.</div>
        )}
      </div>

      <div className="pro-card">
        <div className="pro-card-head">
          <PrismIcons.MagicWand size={14} />
          <b>Hair & Fur System (Cabelos & Pelos)</b>
          <span style={{ flex: 1 }} />
          <button className="btn small primary" onClick={addHair}><PrismIcons.Plus size={12} /> Novo cabelo</button>
        </div>

        {hairs.length ? (
          <>
            <Field label="Sistema de fios">
              <SelectField
                value={hairObj?.id ?? ''}
                onChange={(id) => { setSelectedHairId(id); setSelection([id]); }}
                options={hairs.map((h) => ({ value: h.id, label: h.name }))}
              />
            </Field>
            {hairObj?.hair && (
              <>
                <div className="pro-two-col">
                  <Field label="Fios"><NumberField value={hairObj.hair.strands} step={10} onChange={(v) => updateHair({ strands: Math.max(8, Math.min(400, Math.round(v))) })} /></Field>
                  <Field label="Segmentos"><NumberField value={hairObj.hair.segments} step={1} onChange={(v) => updateHair({ segments: Math.max(2, Math.min(18, Math.round(v))) })} /></Field>
                </div>
                <SliderField label="Comprimento" value={hairObj.hair.length} min={0.1} max={3} step={0.05} onChange={(v) => updateHair({ length: v })} />
                <SliderField label="Raio de implantação" value={hairObj.hair.radius} min={0.05} max={2} step={0.02} onChange={(v) => updateHair({ radius: v })} />
                <SliderField label="Rigidez" value={hairObj.hair.stiffness} min={0.05} max={1} step={0.02} onChange={(v) => updateHair({ stiffness: v })} />
                <SliderField label="Gravidade" value={hairObj.hair.gravity} min={-5} max={10} step={0.05} onChange={(v) => updateHair({ gravity: v })} />
                <SliderField label="Vento" value={hairObj.hair.wind} min={-10} max={10} step={0.1} onChange={(v) => updateHair({ wind: v })} />
                <div className="pro-two-col">
                  <Field label="Cor"><ColorField value={hairObj.hair.color} onChange={(v) => updateHair({ color: v })} /></Field>
                  <Field label="Semente"><NumberField value={hairObj.hair.seed} step={1} onChange={(v) => updateHair({ seed: Math.round(v) })} /></Field>
                </div>
              </>
            )}
          </>
        ) : (
          <div className="empty-note">Nenhum sistema de cabelos/pelos na cena. Clique em “Novo cabelo” para criar.</div>
        )}

        <div className="row" style={{ gap: 6, marginTop: 8 }}>
          <button className="btn" onClick={stepOnce}>Avançar 1 passo físico</button>
          <button className="btn" onClick={resetAll}><PrismIcons.Undo size={13} /> Reiniciar simulações</button>
        </div>
      </div>
    </div>
  );
}
