import { useEffect, useMemo, useRef, useState } from 'react';
import { PrismIcons } from '../../ui/PrismIcons';
import { useStudio, activeAction } from '../../../store/studioStore';
import { notify } from '../../../store/toastStore';
import { setKeyframe } from '../../../engine/anim/anim';
import {
  evalProceduralRule,
  sampleRuleCurve,
  type ProceduralChannel,
  type ProceduralRule,
  type ProceduralRuleKind,
} from '../../../engine/anim/procedural';
import { Field, NumberField, SelectField, SliderField } from '../../ui/controls';
import type { Vec3 } from '../../../types';

const KIND_OPTIONS: Array<{ value: ProceduralRuleKind; label: string }> = [
  { value: 'wave', label: 'Onda senoidal' },
  { value: 'orbit', label: 'Rotação / Órbita contínua' },
  { value: 'bounce', label: 'Quique (abs sin)' },
  { value: 'pendulum', label: 'Pêndulo amortecido' },
  { value: 'breathing', label: 'Respiração orgânica' },
  { value: 'shake', label: 'Tremor / Ruído controlado' },
];

const CHANNEL_OPTIONS: Array<{ value: ProceduralChannel; label: string }> = [
  { value: 'position.x', label: 'Posição X' },
  { value: 'position.y', label: 'Posição Y' },
  { value: 'position.z', label: 'Posição Z' },
  { value: 'rotation.x', label: 'Rotação X (rad)' },
  { value: 'rotation.y', label: 'Rotação Y (rad)' },
  { value: 'rotation.z', label: 'Rotação Z (rad)' },
  { value: 'scale.uniform', label: 'Escala uniforme' },
  { value: 'scale.x', label: 'Escala X' },
  { value: 'scale.y', label: 'Escala Y' },
  { value: 'scale.z', label: 'Escala Z' },
];

export function ProceduralAnimPanel() {
  const project = useStudio((s) => s.project);
  const objects = project?.objects ?? [];
  const selectedId = useStudio((s) => s.selection.objectIds[0] ?? '');
  const [rawTargetId, setTargetId] = useState(selectedId || objects[0]?.id || '');
  const targetId = objects.some((o) => o.id === rawTargetId)
    ? rawTargetId
    : (objects.some((o) => o.id === selectedId) ? selectedId : (objects[0]?.id ?? ''));
  const [rule, setRule] = useState<ProceduralRule>({
    kind: 'wave',
    channel: 'position.y',
    amplitude: 0.75,
    frequency: 2,
    phase: 0,
    damping: 0,
    offset: 0,
    seed: 12,
    startFrame: 0,
    endFrame: project?.render.frameEnd ?? 120,
    step: 2,
  });

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const curve = useMemo(() => sampleRuleCurve(rule, 96), [rule]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const w = c.width;
    const h = c.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, w, h);

    // grid
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const y = (h / 4) * i;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }

    const minV = Math.min(...curve, -0.1);
    const maxV = Math.max(...curve, 0.1);
    const span = Math.max(0.001, maxV - minV);
    const pad = 16;

    // zero line
    if (minV < 0 && maxV > 0) {
      const zy = h - pad - ((0 - minV) / span) * (h - pad * 2);
      ctx.strokeStyle = 'rgba(148,163,184,0.28)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(0, zy); ctx.lineTo(w, zy); ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.strokeStyle = '#35d6c8';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    curve.forEach((v, i) => {
      const x = (i / (curve.length - 1)) * w;
      const y = h - pad - ((v - minV) / span) * (h - pad * 2);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px monospace';
    ctx.fillText(`máx ${maxV.toFixed(2)}`, 8, 12);
    ctx.fillText(`mín ${minV.toFixed(2)}`, 8, h - 4);
  }, [curve]);

  const bake = () => {
    const obj = objects.find((o) => o.id === targetId);
    if (!obj) {
      notify('Selecione um objeto alvo primeiro.', { title: 'Procedural', variant: 'warning' });
      return;
    }
    const step = Math.max(1, Math.round(rule.step));
    let baked = 0;
    useStudio.getState().mutate('Gravar animação procedural', (p) => {
      const action = activeAction(p);
      const target = p.objects.find((o) => o.id === obj.id);
      if (!action || !target) return;
      const basePos: Vec3 = [...target.transform.position];
      const baseRot: Vec3 = [...target.transform.rotation];
      const baseScale: Vec3 = [...target.transform.scale];

      for (let f = rule.startFrame; f <= rule.endFrame; f += step) {
        const val = evalProceduralRule(rule, f);
        if (rule.channel.startsWith('position.')) {
          const vec: Vec3 = [...basePos];
          if (rule.channel === 'position.x') vec[0] = val;
          if (rule.channel === 'position.y') vec[1] = val;
          if (rule.channel === 'position.z') vec[2] = val;
          setKeyframe(action, target.id, 'position', f, vec, 'linear');
        } else if (rule.channel.startsWith('rotation.')) {
          const vec: Vec3 = [...baseRot];
          if (rule.channel === 'rotation.x') vec[0] = val;
          if (rule.channel === 'rotation.y') vec[1] = val;
          if (rule.channel === 'rotation.z') vec[2] = val;
          setKeyframe(action, target.id, 'rotation', f, vec, 'linear');
        } else {
          const vec: Vec3 = [...baseScale];
          if (rule.channel === 'scale.uniform') {
            vec[0] = Math.max(0.05, val);
            vec[1] = Math.max(0.05, val);
            vec[2] = Math.max(0.05, val);
          }
          if (rule.channel === 'scale.x') vec[0] = Math.max(0.05, val);
          if (rule.channel === 'scale.y') vec[1] = Math.max(0.05, val);
          if (rule.channel === 'scale.z') vec[2] = Math.max(0.05, val);
          setKeyframe(action, target.id, 'scale', f, vec, 'linear');
        }
        baked++;
      }
      if (rule.endFrame > action.frameEnd) action.frameEnd = rule.endFrame;
    });
    notify(`${baked} keyframes gravados em “${obj.name}”.`, { title: 'Regra procedural aplicada', variant: 'success' });
  };

  return (
    <div className="pro-panel-grid">
      <div className="pro-card">
        <div className="pro-card-head">
          <PrismIcons.ChartLine size={14} />
          <b>Regras e parâmetros editáveis</b>
        </div>
        <Field label="Objeto alvo">
          <SelectField
            value={targetId}
            onChange={setTargetId}
            options={objects.map((o) => ({ value: o.id, label: `${o.name} (${o.kind})` }))}
          />
        </Field>
        <div className="pro-two-col">
          <Field label="Tipo de regra">
            <SelectField
              value={rule.kind}
              onChange={(v) => setRule((r) => ({ ...r, kind: v as ProceduralRuleKind }))}
              options={KIND_OPTIONS}
            />
          </Field>
          <Field label="Canal animado">
            <SelectField
              value={rule.channel}
              onChange={(v) => setRule((r) => ({ ...r, channel: v as ProceduralChannel }))}
              options={CHANNEL_OPTIONS}
            />
          </Field>
        </div>
        <SliderField label="Amplitude" value={rule.amplitude} min={0} max={5} step={0.05} onChange={(v) => setRule((r) => ({ ...r, amplitude: v }))} />
        <SliderField label="Frequência (ciclos)" value={rule.frequency} min={0.1} max={12} step={0.1} onChange={(v) => setRule((r) => ({ ...r, frequency: v }))} />
        <SliderField label="Fase (rad)" value={rule.phase} min={-Math.PI} max={Math.PI} step={0.05} onChange={(v) => setRule((r) => ({ ...r, phase: v }))} />
        <SliderField label="Amortecimento" value={rule.damping} min={0} max={2} step={0.02} onChange={(v) => setRule((r) => ({ ...r, damping: v }))} />
        <SliderField label="Deslocamento base (offset)" value={rule.offset} min={-5} max={5} step={0.05} onChange={(v) => setRule((r) => ({ ...r, offset: v }))} />
      </div>

      <div className="pro-card">
        <div className="pro-card-head">
          <PrismIcons.Diamond size={14} />
          <b>Curva ao vivo e gravação</b>
        </div>
        <canvas ref={canvasRef} width={440} height={160} className="mocap-canvas" />
        <div className="pro-two-col">
          <Field label="Frame inicial"><NumberField value={rule.startFrame} step={1} onChange={(v) => setRule((r) => ({ ...r, startFrame: Math.round(v) }))} /></Field>
          <Field label="Frame final"><NumberField value={rule.endFrame} step={1} onChange={(v) => setRule((r) => ({ ...r, endFrame: Math.max(r.startFrame + 1, Math.round(v)) }))} /></Field>
          <Field label="Passo (frames)"><NumberField value={rule.step} step={1} onChange={(v) => setRule((r) => ({ ...r, step: Math.max(1, Math.round(v)) }))} /></Field>
          <Field label="Semente (ruído)"><NumberField value={rule.seed} step={1} onChange={(v) => setRule((r) => ({ ...r, seed: Math.round(v) }))} /></Field>
        </div>
        <button className="btn primary" disabled={!targetId} onClick={bake}>
          <PrismIcons.Diamond size={13} /> Gravar keyframes na timeline
        </button>
      </div>
    </div>
  );
}
