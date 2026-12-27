import { useMemo, useRef, useState } from 'react';
import { Copy, KeyRound, RotateCcw, Trash2, Workflow } from 'lucide-react';
import { useStudio, activeAction } from '../../store/studioStore';
import { useClock } from '../../store/useClock';
import { notify } from '../../store/toastStore';
import { setKeyframe } from '../../engine/anim/anim';
import {
  SYSTEM_NODE_DEFS,
  createDefaultSystemGraph,
  createSystemNode,
  evaluateSystemGraph,
} from '../../engine/nodes/systemGraph';
import { filterObjectsForMode, resolveEngineMode } from '../../engine/scene/modeIsolation';
import { NumberField, SelectField, TextField, Toggle } from '../ui/controls';
import { uid } from '../../lib/utils';
import type { SystemNode, SystemNodeGraph, Vec3 } from '../../types';

const CANVAS_W = 2400;
const CANVAS_H = 1400;
const HEADER = 26;
const BODY_PAD = 6;
const PORT_H = 20;

export function SystemNodeEditor({ onSwitchToShaders }: { onSwitchToShaders: () => void }) {
  const project = useStudio((s) => s.project);
  const { frame, fps } = useClock();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<{ nodeId: string; port: string } | null>(null);
  const [mouse, setMouse] = useState({ x: 0, y: 0 });
  const [bakeStart, setBakeStart] = useState(0);
  const [bakeEnd, setBakeEnd] = useState(project?.render.frameEnd ?? 120);
  const [bakeStep, setBakeStep] = useState(2);
  const dragRef = useRef<{ id: string; sx: number; sy: number; x: number; y: number } | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  const graph: SystemNodeGraph = useMemo(
    () => project?.systemGraph ?? createDefaultSystemGraph(project?.objects[0]?.id ?? null),
    [project?.systemGraph, project?.objects],
  );
  const evalNow = useMemo(() => evaluateSystemGraph(graph, frame, fps), [graph, frame, fps]);

  if (!project) return null;

  const commit = (next: SystemNodeGraph, coalesce = true) => {
    useStudio.getState().mutate('Editar grafo de sistemas', (p) => {
      p.systemGraph = next;
    }, coalesce);
  };

  const engineMode = resolveEngineMode(project);
  const modeObjects = useMemo(
    () => filterObjectsForMode(project?.objects ?? [], engineMode),
    [project?.objects, engineMode],
  );
  const targetObj = modeObjects.find((o) => o.id === graph.targetObjectId) ?? modeObjects[0] ?? null;

  const updateNode = (id: string, patch: Partial<SystemNode>) => {
    commit({
      ...graph,
      nodes: graph.nodes.map((n) =>
        n.id === id ? { ...n, ...patch, params: { ...n.params, ...(patch.params ?? {}) } } : n,
      ),
    }, true);
  };

  const addNode = (type: SystemNode['type']) => {
    const n = createSystemNode(type, 320 + Math.random() * 140, 140 + Math.random() * 120);
    commit({ ...graph, nodes: [...graph.nodes, n] }, false);
    setSelectedId(n.id);
  };

  const deleteNode = (id: string) => {
    const n = graph.nodes.find((x) => x.id === id);
    if (!n || n.type === 'output_transform') return;
    commit({
      ...graph,
      nodes: graph.nodes.filter((x) => x.id !== id),
      links: graph.links.filter((l) => l.from !== id && l.to !== id),
    }, false);
    setSelectedId(null);
  };

  const duplicateNode = (id: string) => {
    const n = graph.nodes.find((x) => x.id === id);
    if (!n || n.type === 'output_transform') return;
    const copy: SystemNode = { ...structuredClone(n), id: uid('sn_'), x: n.x + 28, y: n.y + 28 };
    commit({ ...graph, nodes: [...graph.nodes, copy] }, false);
    setSelectedId(copy.id);
  };

  const connect = (from: string, fromPort: string, to: string, toPort: string) => {
    if (from === to) return;
    const nextLinks = graph.links.filter((l) => !(l.to === to && l.toPort === toPort));
    nextLinks.push({ id: uid('sl_'), from, fromPort, to, toPort });
    commit({ ...graph, links: nextLinks }, false);
    setPending(null);
  };

  const portPos = (node: SystemNode, port: string, out: boolean) => {
    const def = SYSTEM_NODE_DEFS[node.type];
    const ports = out ? def.outputs : def.inputs;
    const idx = Math.max(0, ports.findIndex((p) => p.key === port));
    return {
      x: node.x + (out ? def.width - 5 : 5),
      y: node.y + HEADER + BODY_PAD + idx * PORT_H + PORT_H / 2,
    };
  };

  const bakeToObject = () => {
    if (!targetObj) {
      notify('Selecione um objeto alvo primeiro.', { title: 'Node Editor', variant: 'warning' });
      return;
    }
    const step = Math.max(1, Math.round(bakeStep));
    let count = 0;
    useStudio.getState().mutate('Gravar grafo de sistemas na timeline', (p) => {
      const action = activeAction(p);
      const t = p.objects.find((o) => o.id === targetObj.id);
      if (!action || !t) return;
      const basePos: Vec3 = [...t.transform.position];
      const baseRot: Vec3 = [...t.transform.rotation];
      const baseScale: Vec3 = [...t.transform.scale];
      for (let f = bakeStart; f <= bakeEnd; f += step) {
        const res = evaluateSystemGraph(graph, f, p.render.fps || 24);
        if (res.px !== undefined || res.py !== undefined || res.pz !== undefined) {
          setKeyframe(action, t.id, 'position', f, [
            res.px ?? basePos[0],
            res.py ?? basePos[1],
            res.pz ?? basePos[2],
          ], 'linear');
        }
        if (res.rx !== undefined || res.ry !== undefined || res.rz !== undefined) {
          setKeyframe(action, t.id, 'rotation', f, [
            res.rx ?? baseRot[0],
            res.ry ?? baseRot[1],
            res.rz ?? baseRot[2],
          ], 'linear');
        }
        if (res.sc !== undefined) {
          const s = Math.max(0.05, res.sc);
          setKeyframe(action, t.id, 'scale', f, [s, s, s], 'linear');
        } else {
          void baseScale;
        }
        count++;
      }
      if (bakeEnd > action.frameEnd) action.frameEnd = bakeEnd;
    });
    notify(`${count} frame(s) compilados do grafo para “${targetObj.name}”.`, { title: 'Sistema aplicado', variant: 'success' });
  };

  const fieldsFor = (node: SystemNode) => {
    const entries = Object.entries(node.params);
    return entries.map(([key, val]) => {
      if (key === 'targetId') {
        return (
          <div className="node-field" key={key}>
            <span>alvo</span>
            <SelectField
              size="xs"
              value={String(val)}
              onChange={(v) => updateNode(node.id, { params: { targetId: v } })}
              options={[
                { value: '', label: '(Alvo do grafo)' },
                ...modeObjects.map((o) => ({ value: o.id, label: o.name })),
              ]}
            />
          </div>
        );
      }
      if (key === 'key') {
        return (
          <div className="node-field" key={key}>
            <span>tecla</span>
            <SelectField
              size="xs"
              value={String(val)}
              onChange={(v) => updateNode(node.id, { params: { key: v } })}
              options={[
                { value: 'Space', label: 'Espaço' },
                { value: 'KeyW', label: 'W' },
                { value: 'KeyA', label: 'A' },
                { value: 'KeyS', label: 'S' },
                { value: 'KeyD', label: 'D' },
                { value: 'KeyE', label: 'E' },
                { value: 'KeyF', label: 'F' },
                { value: 'ShiftLeft', label: 'Shift' },
                { value: 'Enter', label: 'Enter' },
              ]}
            />
          </div>
        );
      }
      if (key === 'state') {
        return (
          <div className="node-field" key={key}>
            <span>estado</span>
            <SelectField
              size="xs"
              value={String(val)}
              onChange={(v) => updateNode(node.id, { params: { state: v } })}
              options={[
                { value: 'idle', label: 'Ocioso (Idle)' },
                { value: 'patrol', label: 'Patrulha' },
                { value: 'chase', label: 'Perseguir' },
                { value: 'attack', label: 'Atacar' },
                { value: 'flee', label: 'Fugir' },
              ]}
            />
          </div>
        );
      }
      if (key === 'shape') {
        return (
          <div className="node-field" key={key}>
            <span>forma</span>
            <SelectField
              size="xs"
              value={String(val)}
              onChange={(v) => updateNode(node.id, { params: { shape: v } })}
              options={[
                { value: 'sin', label: 'Seno' },
                { value: 'cos', label: 'Cosseno' },
                { value: 'tri', label: 'Triangular' },
                { value: 'square', label: 'Quadrada' },
                { value: 'saw', label: 'Dente de serra' },
              ]}
            />
          </div>
        );
      }
      if (key === 'op') {
        const opts = node.type === 'compare'
          ? [
              { value: 'gt', label: 'Maior (>)' },
              { value: 'gte', label: 'Maior igual (>=)' },
              { value: 'lt', label: 'Menor (<)' },
              { value: 'lte', label: 'Menor igual (<=)' },
              { value: 'eq', label: 'Igual (==)' },
              { value: 'neq', label: 'Diferente (!=)' },
            ]
          : [
              { value: 'add', label: 'Somar' },
              { value: 'sub', label: 'Subtrair' },
              { value: 'mul', label: 'Multiplicar' },
              { value: 'div', label: 'Dividir' },
              { value: 'pow', label: 'Potência' },
              { value: 'abs', label: 'Absoluto' },
            ];
        return (
          <div className="node-field" key={key}>
            <span>op</span>
            <SelectField
              size="xs"
              value={String(val)}
              onChange={(v) => updateNode(node.id, { params: { op: v } })}
              options={opts}
            />
          </div>
        );
      }
      if (typeof val === 'boolean') {
        return (
          <div className="node-field" key={key}>
            <span>{key}</span>
            <Toggle on={val} label={key} onChange={(v) => updateNode(node.id, { params: { [key]: v } })} />
          </div>
        );
      }
      if (typeof val === 'number') {
        return (
          <div className="node-field" key={key}>
            <span>{key}</span>
            <NumberField value={val} step={0.1} onChange={(v) => updateNode(node.id, { params: { [key]: v } })} />
          </div>
        );
      }
      if (typeof val === 'string') {
        return (
          <div className="node-field" key={key}>
            <span>{key}</span>
            <TextField value={val} onChange={(v) => updateNode(node.id, { params: { [key]: v } })} />
          </div>
        );
      }
      return null;
    });
  };

  return (
    <div
      className="node-editor"
      onPointerMove={(e) => {
        const canvas = canvasRef.current;
        const rect = (canvas ?? e.currentTarget).getBoundingClientRect();
        setMouse({
          x: e.clientX - rect.left + (canvas?.scrollLeft ?? 0),
          y: e.clientY - rect.top + (canvas?.scrollTop ?? 0),
        });
        const d = dragRef.current;
        if (d) {
          updateNode(d.id, { x: Math.max(0, d.x + (e.clientX - d.sx)), y: Math.max(0, d.y + (e.clientY - d.sy)) });
        }
      }}
      onPointerUp={() => { dragRef.current = null; setPending(null); }}
    >
      <div className="node-toolbar-float">
        <div className="mcp-mode-toggle">
          <button type="button" onClick={onSwitchToShaders}>Materiais (Shader)</button>
          <button type="button" className="active">Sistemas & Regras</button>
        </div>
        <SelectField
          size="sm"
          style={{ width: 175 }}
          value={targetObj?.id ?? ''}
          onChange={(v) => commit({ ...graph, targetObjectId: v }, false)}
          options={modeObjects.map((o) => ({ value: o.id, label: o.name }))}
        />
        <SelectField
          size="sm"
          style={{ width: 160 }}
          value=""
          placeholder="Adicionar nó…"
          onChange={(v) => { if (v) addNode(v as SystemNode['type']); }}
          options={Object.entries(SYSTEM_NODE_DEFS)
            .filter(([k]) => k !== 'output_transform')
            .map(([k, d]) => ({ value: k, label: d.title }))}
        />
        <div className="row" style={{ gap: 6, padding: '0 8px', height: 28, borderRadius: 7, background: 'rgba(13,17,24,.9)', border: '1px solid var(--line)', fontSize: 11, color: 'var(--text-2)' }}>
          <Toggle on={Boolean(graph.enabled)} label="Ao vivo na cena" onChange={(v) => commit({ ...graph, enabled: v }, false)} />
          <span>Ao vivo na cena</span>
        </div>
      </div>

      <div ref={canvasRef} className="node-canvas">
        <div style={{ position: 'absolute', width: CANVAS_W, height: CANVAS_H }}>
          <svg viewBox={`0 0 ${CANVAS_W} ${CANVAS_H}`} style={{ width: CANVAS_W, height: CANVAS_H }}>
            {graph.links.map((l) => {
              const from = graph.nodes.find((n) => n.id === l.from);
              const to = graph.nodes.find((n) => n.id === l.to);
              if (!from || !to) return null;
              const p1 = portPos(from, l.fromPort, true);
              const p2 = portPos(to, l.toPort, false);
              const d = `M ${p1.x} ${p1.y} C ${p1.x + 70} ${p1.y}, ${p2.x - 70} ${p2.y}, ${p2.x} ${p2.y}`;
              return (
                <path
                  key={l.id}
                  d={d}
                  fill="none"
                  stroke="#35d6c8"
                  strokeOpacity={0.75}
                  strokeWidth={2.2}
                  style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                  onClick={() => commit({ ...graph, links: graph.links.filter((x) => x.id !== l.id) }, false)}
                />
              );
            })}
            {pending && (() => {
              const node = graph.nodes.find((n) => n.id === pending.nodeId);
              if (!node) return null;
              const p = portPos(node, pending.port, true);
              return (
                <path
                  d={`M ${p.x} ${p.y} C ${p.x + 60} ${p.y}, ${mouse.x - 60} ${mouse.y}, ${mouse.x} ${mouse.y}`}
                  fill="none"
                  stroke="#8b7cff"
                  strokeWidth={1.6}
                  strokeDasharray="4 3"
                />
              );
            })()}
          </svg>

          {graph.nodes.map((node) => {
            const def = SYSTEM_NODE_DEFS[node.type];
            return (
              <div
                key={node.id}
                className={`node${selectedId === node.id ? ' selected' : ''}`}
                style={{ left: node.x, top: node.y, width: def.width }}
                onPointerDown={(e) => { if (e.target === e.currentTarget) setSelectedId(node.id); }}
              >
                <div
                  className="node-head"
                  style={{ borderLeft: `3px solid ${def.color}` }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelectedId(node.id);
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                    dragRef.current = { id: node.id, sx: e.clientX, sy: e.clientY, x: node.x, y: node.y };
                  }}
                >
                  <span className="type-dot" style={{ background: def.color }} />
                  <span>{def.title}</span>
                </div>
                <div className="node-body">
                  {def.inputs.map((port) => (
                    <div className="node-port in" key={port.key}>
                      <span
                        className="socket"
                        style={{ background: '#35d6c8' }}
                        onPointerUp={(e) => {
                          e.stopPropagation();
                          if (pending && pending.nodeId !== node.id) connect(pending.nodeId, pending.port, node.id, port.key);
                        }}
                        onClick={() => {
                          if (pending && pending.nodeId !== node.id) {
                            connect(pending.nodeId, pending.port, node.id, port.key);
                          }
                        }}
                      />
                      <span>{port.label}</span>
                    </div>
                  ))}
                  {def.outputs.map((port) => (
                    <div className="node-port out" key={port.key}>
                      <span>{port.label}</span>
                      <span
                        className="socket"
                        style={{ background: '#a78bfa' }}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.closest('.node-editor')?.getBoundingClientRect();
                          setPending({ nodeId: node.id, port: port.key });
                          if (rect) setMouse({ x: e.clientX - rect.left, y: e.clientY - rect.top });
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setPending({ nodeId: node.id, port: port.key });
                        }}
                      />
                    </div>
                  ))}
                  {fieldsFor(node)}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="node-inspector">
        <div className="panel-head">Sistema de Nós</div>
        <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="muted" style={{ fontSize: 10.5 }}>
            {graph.nodes.length} nós · {graph.links.length} conexões · frame {Math.round(frame)}
          </div>
          <div className="pro-card" style={{ padding: 8 }}>
            <div className="muted" style={{ fontSize: 10, fontWeight: 700, marginBottom: 4 }}>SAÍDA AVALIADA AGORA</div>
            {Object.keys(evalNow).length ? (
              Object.entries(evalNow).map(([k, v]) => (
                <div className="row" style={{ justifyContent: 'space-between', fontSize: 11 }} key={k}>
                  <span className="mono">{k}</span>
                  <b className="mono" style={{ color: '#5ef2c6' }}>{Number(v).toFixed(3)}</b>
                </div>
              ))
            ) : (
              <div className="muted" style={{ fontSize: 10.5 }}>Conecte um nó à entrada de “Saída: Objeto”.</div>
            )}
          </div>

          <div className="pro-two-col">
            <label className="node-mini-lbl">Início <NumberField value={bakeStart} step={1} onChange={(v) => setBakeStart(Math.round(v))} /></label>
            <label className="node-mini-lbl">Fim <NumberField value={bakeEnd} step={1} onChange={(v) => setBakeEnd(Math.max(bakeStart + 1, Math.round(v)))} /></label>
          </div>
          <label className="node-mini-lbl">Passo (frames) <NumberField value={bakeStep} step={1} onChange={(v) => setBakeStep(Math.max(1, Math.round(v)))} /></label>

          <button className="btn primary" disabled={!targetObj} onClick={bakeToObject}>
            <KeyRound size={13} /> Gravar keyframes
          </button>
          <button className="btn" onClick={() => commit(createDefaultSystemGraph(targetObj?.id ?? null), false)}>
            <RotateCcw size={13} /> Reiniciar grafo
          </button>

          <div className="muted" style={{ fontSize: 10, fontWeight: 700, marginTop: 4 }}>VISUAL SCRIPTING (PLAY MODE)</div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 4 }}>
            {(['onStart', 'onUpdate', 'onKeyDown', 'onCollision', 'compare', 'branch', 'timer', 'moveAction', 'rotateAction', 'impulseAction', 'visibleAction', 'aiStateAction'] as const).map((t) => (
              <button key={t} className="btn tiny" onClick={() => addNode(t)}>
                <Workflow size={10} /> {SYSTEM_NODE_DEFS[t].title.replace(/^(Evento|Lógica|Fluxo|Ação):\s*/i, '')}
              </button>
            ))}
          </div>

          <div className="muted" style={{ fontSize: 10, fontWeight: 700, marginTop: 4 }}>MATEMÁTICA &amp; ONDAS</div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 4 }}>
            {(['time', 'const', 'wave', 'noise', 'math', 'clamp', 'map', 'mix'] as const).map((t) => (
              <button key={t} className="btn tiny" onClick={() => addNode(t)}>
                <Workflow size={10} /> {SYSTEM_NODE_DEFS[t].title.split(' ')[0]}
              </button>
            ))}
          </div>

          {selectedId && (() => {
            const n = graph.nodes.find((x) => x.id === selectedId);
            if (!n || n.type === 'output_transform') return null;
            return (
              <div className="row" style={{ gap: 6, marginTop: 6 }}>
                <button className="btn small" onClick={() => duplicateNode(n.id)}><Copy size={11} /> Duplicar</button>
                <button className="btn small danger" onClick={() => deleteNode(n.id)}><Trash2 size={11} /> Excluir</button>
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
}
