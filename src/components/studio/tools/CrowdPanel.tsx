import { useState } from 'react';
import { PrismIcons } from '../../ui/PrismIcons';
import { useStudio } from '../../../store/studioStore';
import { notify } from '../../../store/toastStore';
import { uid } from '../../../lib/utils';
import { ColorField, Field, NumberField, SelectField, SliderField, TextField, Vec3Field } from '../../ui/controls';
import type { CrowdBehavior, CrowdGroupData } from '../../../types';

const BEHAVIOR_OPTIONS: Array<{ value: CrowdBehavior; label: string }> = [
  { value: 'idle', label: 'Parado (respiração / olhar)' },
  { value: 'walk', label: 'Caminhada livre em direção' },
  { value: 'march', label: 'Marcha sincronizada' },
  { value: 'orbit', label: 'Órbita circular' },
  { value: 'scatter', label: 'Dispersão em todas as direções' },
];

export function CrowdPanel() {
  const project = useStudio((s) => s.project);
  const groups = project?.crowdGroups ?? [];
  const [activeId, setActiveId] = useState(groups[0]?.id ?? '');
  const active = groups.find((g) => g.id === activeId) ?? groups[0] ?? null;

  const addGroup = () => {
    const g: CrowdGroupData = {
      id: uid('crowd_'),
      name: `Multidão ${groups.length + 1}`,
      enabled: true,
      count: 16,
      areaWidth: 8,
      areaDepth: 6,
      origin: [0, 0, -2],
      behavior: 'walk',
      speed: 1.4,
      directionDeg: 0,
      scatter: 0.7,
      scaleMin: 0.85,
      scaleMax: 1.15,
      colorBase: '#60a5fa',
      colorVariance: 0.55,
      phaseOffset: 0,
      seed: Math.floor(Math.random() * 900 + 10),
      limbSwing: 1.0,
    };
    useStudio.getState().mutate('Criar grupo de multidão', (p) => {
      p.crowdGroups = [...(p.crowdGroups ?? []), g];
    });
    setActiveId(g.id);
    notify(`Grupo “${g.name}” adicionado à viewport.`, { title: 'Crowd Animation', variant: 'success' });
  };

  const updateGroup = (id: string, patch: Partial<CrowdGroupData>, coalesce = true) => {
    useStudio.getState().mutate('Editar multidão', (p) => {
      p.crowdGroups = (p.crowdGroups ?? []).map((g) => (g.id === id ? { ...g, ...patch } : g));
    }, coalesce);
  };

  const removeGroup = (id: string) => {
    useStudio.getState().mutate('Remover multidão', (p) => {
      p.crowdGroups = (p.crowdGroups ?? []).filter((g) => g.id !== id);
    });
    notify('Grupo de multidão removido.', { title: 'Crowd Animation', variant: 'info' });
  };

  return (
    <div className="pro-panel-grid">
      <div className="pro-card">
        <div className="pro-card-head">
          <PrismIcons.Persons size={14} />
          <b>Grupos de multidão na cena</b>
          <span style={{ flex: 1 }} />
          <button className="btn small primary" onClick={addGroup}><PrismIcons.Plus size={12} /> Novo grupo</button>
        </div>
        <div className="pro-sublist" style={{ maxHeight: 260, overflowY: 'auto' }}>
          {!groups.length && (
            <div className="empty-note">Nenhum grupo criado. Clique em “Novo grupo” para gerar personagens articulados reais na viewport 3D.</div>
          )}
          {groups.map((g) => (
            <div
              key={g.id}
              className={`pro-list-row${active?.id === g.id ? ' active' : ''}`}
              onClick={() => setActiveId(g.id)}
              style={{ cursor: 'pointer' }}
            >
              <div>
                <b>{g.name}</b>
                <div className="muted" style={{ fontSize: 10 }}>{g.count} agentes · {g.behavior}</div>
              </div>
              <div className="row" style={{ gap: 4 }}>
                <button
                  className="iconbtn"
                  title={g.enabled ? 'Ocultar' : 'Mostrar'}
                  onClick={(e) => { e.stopPropagation(); updateGroup(g.id, { enabled: !g.enabled }, false); }}
                >
                  {g.enabled ? <PrismIcons.Eye size={13} /> : <PrismIcons.EyeSlash size={13} />}
                </button>
                <button
                  className="iconbtn"
                  title="Excluir"
                  onClick={(e) => { e.stopPropagation(); removeGroup(g.id); }}
                >
                  <PrismIcons.Trash size={13} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="pro-card">
        <div className="pro-card-head">
          <PrismIcons.Persons size={14} />
          <b>Parâmetros manuais do grupo</b>
        </div>
        {active ? (
          <>
            <Field label="Nome"><TextField value={active.name} onChange={(v) => updateGroup(active.id, { name: v }, true)} /></Field>
            <Field label="Comportamento">
              <SelectField
                value={active.behavior}
                onChange={(v) => updateGroup(active.id, { behavior: v as CrowdBehavior }, false)}
                options={BEHAVIOR_OPTIONS}
              />
            </Field>
            <div className="pro-two-col">
              <Field label="Quantidade"><NumberField value={active.count} step={1} onChange={(v) => updateGroup(active.id, { count: Math.max(1, Math.min(120, Math.round(v))) })} /></Field>
              <Field label="Semente"><NumberField value={active.seed} step={1} onChange={(v) => updateGroup(active.id, { seed: Math.round(v) })} /></Field>
              <Field label="Largura área"><NumberField value={active.areaWidth} step={0.5} onChange={(v) => updateGroup(active.id, { areaWidth: Math.max(1, v) })} /></Field>
              <Field label="Profundidade"><NumberField value={active.areaDepth} step={0.5} onChange={(v) => updateGroup(active.id, { areaDepth: Math.max(1, v) })} /></Field>
            </div>
            <Field label="Origem XYZ"><Vec3Field value={active.origin} onChange={(v) => updateGroup(active.id, { origin: v })} /></Field>
            <SliderField label="Velocidade" value={active.speed} min={0} max={6} step={0.1} onChange={(v) => updateGroup(active.id, { speed: v })} />
            <SliderField label="Direção (graus)" value={active.directionDeg} min={-180} max={180} step={1} onChange={(v) => updateGroup(active.id, { directionDeg: v })} format={(v) => `${Math.round(v)}°`} />
            <SliderField label="Dispersão" value={active.scatter} min={0} max={4} step={0.1} onChange={(v) => updateGroup(active.id, { scatter: v })} />
            <SliderField label="Balanço de braços/pernas" value={active.limbSwing} min={0} max={2} step={0.05} onChange={(v) => updateGroup(active.id, { limbSwing: v })} />
            <div className="pro-two-col">
              <Field label="Escala mín."><NumberField value={active.scaleMin} step={0.05} onChange={(v) => updateGroup(active.id, { scaleMin: Math.max(0.2, v) })} /></Field>
              <Field label="Escala máx."><NumberField value={active.scaleMax} step={0.05} onChange={(v) => updateGroup(active.id, { scaleMax: Math.max(active.scaleMin, v) })} /></Field>
            </div>
            <div className="pro-two-col">
              <Field label="Cor base"><ColorField value={active.colorBase} onChange={(v) => updateGroup(active.id, { colorBase: v })} /></Field>
              <SliderField label="Variação de cor" value={active.colorVariance} min={0} max={1} step={0.02} onChange={(v) => updateGroup(active.id, { colorVariance: v })} />
            </div>
          </>
        ) : (
          <div className="empty-note">Selecione ou crie um grupo para editar posição, comportamento e aparência.</div>
        )}
      </div>
    </div>
  );
}
