import { useMemo, useState } from 'react';
import { PrismIcons } from '../../ui/PrismIcons';
import { useStudio, activeAction } from '../../../store/studioStore';
import { clock } from '../../../store/clock';
import { notify } from '../../../store/toastStore';
import { setKeyframe } from '../../../engine/anim/anim';
import { Field, NumberField, SelectField, SliderField, TextField } from '../../ui/controls';
import { uid } from '../../../lib/utils';
import type { ExpressionWeights } from '../../../types';

const CHANNELS: Array<{ key: keyof ExpressionWeights; label: string }> = [
  { key: 'smile', label: 'Sorriso' },
  { key: 'frown', label: 'Tristeza / Sobrancelha baixa' },
  { key: 'blink', label: 'Piscar (pálpebras)' },
  { key: 'jawOpen', label: 'Abertura da boca' },
  { key: 'browRaise', label: 'Elevar sobrancelhas' },
  { key: 'squint', label: 'Semicerrar olhos' },
];

const EMPTY_EXPR: ExpressionWeights = {
  smile: 0,
  frown: 0,
  blink: 0,
  jawOpen: 0,
  browRaise: 0,
  squint: 0,
};

export function FacialAnimPanel() {
  const project = useStudio((s) => s.project);
  const setExpression = useStudio((s) => s.setExpression);
  const objects = useMemo(
    () => (project?.objects ?? []).filter((o) => o.kind === 'mesh' || o.kind === 'armature'),
    [project?.objects],
  );
  const [targetId, setTargetId] = useState(objects[0]?.id ?? '');
  const [slotName, setSlotName] = useState('');
  const [blinkStart, setBlinkStart] = useState(0);
  const [blinkEnd, setBlinkEnd] = useState(120);
  const [blinkInterval, setBlinkInterval] = useState(48);
  const [blinkDuration, setBlinkDuration] = useState(4);
  const [blinkIntensity, setBlinkIntensity] = useState(1);

  const target = objects.find((o) => o.id === targetId) ?? objects[0] ?? null;
  const expr: ExpressionWeights = { ...EMPTY_EXPR, ...(target?.expressions ?? {}) };
  const slots = project?.expressionSlots ?? [];

  const applySlot = (w: ExpressionWeights) => {
    if (!target) return;
    for (const ch of CHANNELS) {
      setExpression(target.id, ch.key, w[ch.key] ?? 0, false);
    }
    notify('Expressão carregada no personagem.', { title: 'Facial Animation', variant: 'info' });
  };

  const saveSlot = () => {
    if (!target) return;
    const label = slotName.trim() || `Expressão ${slots.length + 1}`;
    useStudio.getState().mutate('Salvar expressão facial', (p) => {
      p.expressionSlots = [
        ...(p.expressionSlots ?? []),
        { id: uid('expr_'), name: label, weights: { ...expr } },
      ];
    });
    setSlotName('');
    notify(`“${label}” salva nos slots do projeto.`, { title: 'Slot criado', variant: 'success' });
  };

  const removeSlot = (id: string) => {
    useStudio.getState().mutate('Remover slot facial', (p) => {
      p.expressionSlots = (p.expressionSlots ?? []).filter((s) => s.id !== id);
    });
  };

  const bakeExpression = () => {
    if (!target) return;
    const f = Math.round(clock.frame);
    useStudio.getState().mutate('Gravar keyframes faciais', (p) => {
      const action = activeAction(p);
      if (!action) return;
      for (const ch of CHANNELS) {
        setKeyframe(action, target.id, `expression.${ch.key}`, f, [expr[ch.key]], 'bezier');
      }
    });
    notify(`Expressão gravada no frame ${f}.`, { title: 'Keyframes faciais', variant: 'success' });
  };

  const generateBlinkCycle = () => {
    if (!target) return;
    const step = Math.max(6, Math.round(blinkInterval));
    const dur = Math.max(2, Math.round(blinkDuration));
    let count = 0;
    useStudio.getState().mutate('Gerar ciclo manual de piscadas', (p) => {
      const action = activeAction(p);
      if (!action) return;
      for (let f = blinkStart + step; f + dur <= blinkEnd; f += step) {
        setKeyframe(action, target.id, 'expression.blink', f, [0], 'linear');
        setKeyframe(action, target.id, 'expression.blink', f + Math.max(1, Math.floor(dur / 2)), [blinkIntensity], 'bezier');
        setKeyframe(action, target.id, 'expression.blink', f + dur, [0], 'linear');
        count++;
      }
    });
    notify(`${count} piscada(s) gravada(s) manualmente na timeline.`, { title: 'Ciclo de piscadas', variant: 'success' });
  };

  return (
    <div className="pro-panel-grid">
      <div className="pro-card">
        <div className="pro-card-head">
          <PrismIcons.Smile size={14} />
          <b>Controle manual de blendshapes</b>
        </div>
        <Field label="Personagem / Malha alvo">
          <SelectField
            value={target?.id ?? ''}
            onChange={setTargetId}
            options={objects.map((o) => ({ value: o.id, label: `${o.name} (${o.kind})` }))}
          />
        </Field>
        {target ? (
          <>
            {CHANNELS.map((ch) => (
              <SliderField
                key={ch.key}
                label={ch.label}
                value={expr[ch.key]}
                min={0}
                max={1}
                step={0.01}
                onChange={(v) => setExpression(target.id, ch.key, v, true)}
                format={(v) => `${Math.round(v * 100)}%`}
              />
            ))}
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button className="btn primary" onClick={bakeExpression}>
                <PrismIcons.Diamond size={13} /> Gravar no frame {Math.round(clock.frame)}
              </button>
              <button className="btn" onClick={() => applySlot(EMPTY_EXPR)}>Zerar rosto</button>
            </div>
          </>
        ) : (
          <div className="empty-note">Adicione uma malha ou personagem à cena.</div>
        )}
      </div>

      <div className="pro-card">
        <div className="pro-card-head">
          <PrismIcons.Bookmark size={14} />
          <b>Biblioteca manual de emoções</b>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <div style={{ flex: 1 }}>
            <TextField value={slotName} onChange={setSlotName} placeholder="Ex.: Surpresa, Alegria, Raiva…" />
          </div>
          <button className="btn primary" disabled={!target} onClick={saveSlot}>Salvar atual</button>
        </div>
        <div className="pro-sublist" style={{ maxHeight: 160, overflowY: 'auto' }}>
          {!slots.length && <div className="empty-note">Nenhum slot salvo. Ajuste os controles ao lado e salve suas expressões.</div>}
          {slots.map((s) => (
            <div className="pro-list-row" key={s.id}>
              <span>{s.name}</span>
              <div className="row" style={{ gap: 4 }}>
                <button className="btn small" onClick={() => applySlot(s.weights)}>Aplicar</button>
                <button className="iconbtn" onClick={() => removeSlot(s.id)} title="Remover"><PrismIcons.Trash size={12} /></button>
              </div>
            </div>
          ))}
        </div>

        <div className="pro-card-head" style={{ marginTop: 10 }}>
          <PrismIcons.Bolt size={14} />
          <b>Ciclo manual de piscadas</b>
        </div>
        <div className="pro-two-col">
          <Field label="Início"><NumberField value={blinkStart} step={1} onChange={(v) => setBlinkStart(Math.round(v))} /></Field>
          <Field label="Fim"><NumberField value={blinkEnd} step={1} onChange={(v) => setBlinkEnd(Math.round(v))} /></Field>
          <Field label="Intervalo (fr)"><NumberField value={blinkInterval} step={1} onChange={(v) => setBlinkInterval(Math.round(v))} /></Field>
          <Field label="Duração (fr)"><NumberField value={blinkDuration} step={1} onChange={(v) => setBlinkDuration(Math.round(v))} /></Field>
        </div>
        <SliderField label="Intensidade" value={blinkIntensity} min={0.1} max={1} step={0.05} onChange={setBlinkIntensity} />
        <button className="btn" disabled={!target} onClick={generateBlinkCycle}>
          <PrismIcons.Diamond size={13} /> Gravar piscadas na timeline
        </button>
      </div>
    </div>
  );
}
