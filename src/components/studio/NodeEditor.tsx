import { useMemo, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useStudio } from '../../store/studioStore';
import { NODE_DEFS, createDefaultGraph, createNode, nodePortColor } from '../../engine/materials/nodegraph';
import type { ShaderLink, ShaderNode } from '../../types';
import { ColorField, NumberField, SelectField } from '../ui/controls';
import { uid } from '../../lib/utils';

const CANVAS_W = 2600;
const CANVAS_H = 1600;
const HEADER = 26;
const BODY_PAD = 6;
const PORT_H = 20;

export function NodeEditor() {
  const project = useStudio((s) => s.project);
  const selection = useStudio((s) => s.selection);
  const activeMaterialId = useStudio((s) => s.activeMaterialId);
  const setActiveMaterial = useStudio((s) => s.setActiveMaterial);
  const setMaterialNodes = useStudio((s) => s.setMaterialNodes);
  const updateMaterial = useStudio((s) => s.updateMaterial);
  const setWorkspace = useStudio((s) => s.setWorkspace);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<{ nodeId: string; port: string; x: number; y: number } | null>(null);
  const [mouse, setMouse] = useState({ x: 0, y: 0 });
  const dragRef = useRef<any>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  const selectedObj = useMemo(() => {
    if (!project || !selection.objectIds.length) return null;
    return project.objects.find((o) => o.id === selection.objectIds[0]) ?? null;
  }, [project, selection.objectIds]);

  const material = useMemo(() => {
    if (!project) return null;
    if (activeMaterialId) {
      const fromActive = project.materials.find((m) => m.id === activeMaterialId);
      if (fromActive) return fromActive;
    }
    if (selectedObj?.kind === 'mesh' && selectedObj.mesh?.materialId) {
      return project.materials.find((m) => m.id === selectedObj.mesh!.materialId) ?? null;
    }
    if (selectedObj?.kind === 'mesh' && selectedObj.mesh) return null;
    return project.materials[0] ?? null;
  }, [project, selectedObj, activeMaterialId]);
  if (!project) return null;

  const graph = material?.nodes ?? null;
  const nodes = graph?.nodes ?? [];
  const links = graph?.links ?? [];

  const commit = (nextNodes: ShaderNode[], nextLinks: ShaderLink[]) => {
    if (!material) return;
    setMaterialNodes(material.id, { nodes: nextNodes, links: nextLinks });
  };

  const updateNode = (id: string, patch: Partial<ShaderNode>, coalesce = true) => {
    if (!material || !graph) return;
    setMaterialNodes(material.id, {
      nodes: graph.nodes.map((n) => (n.id === id ? { ...n, ...patch, params: { ...n.params, ...(patch.params ?? {}) } } : n)),
      links: graph.links,
    });
  };

  const addNode = (type: string) => {
    if (!material) return;
    if (!graph) {
      const g = createDefaultGraph(material);
      setMaterialNodes(material.id, g);
      return;
    }
    const n = createNode(type, 560 + Math.random() * 90, 380 + Math.random() * 80);
    setMaterialNodes(material.id, { nodes: [...graph.nodes, n], links: graph.links });
    setSelectedId(n.id);
  };

  const deleteNode = (id: string) => {
    if (!material || !graph) return;
    const node = graph.nodes.find((n) => n.id === id);
    if (!node || node.type === 'output') return;
    setMaterialNodes(material.id, {
      nodes: graph.nodes.filter((n) => n.id !== id),
      links: graph.links.filter((l) => l.from !== id && l.to !== id),
    });
    setSelectedId(null);
  };

  const duplicateNode = (id: string) => {
    if (!material || !graph) return;
    const node = graph.nodes.find((n) => n.id === id);
    if (!node) return;
    const copy: ShaderNode = { ...structuredClone(node), id: uid('node_'), x: node.x + 26, y: node.y + 26 };
    setMaterialNodes(material.id, { nodes: [...graph.nodes, copy], links: graph.links });
    setSelectedId(copy.id);
  };

  const connect = (from: string, fromPort: string, to: string, toPort: string) => {
    if (!material || !graph || from === to) return;
    const links2 = graph.links.filter((l) => !(l.to === to && l.toPort === toPort));
    links2.push({ id: uid('lnk_'), from, fromPort, to, toPort });
    setMaterialNodes(material.id, { nodes: graph.nodes, links: links2 });
    setPending(null);
  };

  const portPos = (node: ShaderNode, port: string, out: boolean) => {
    const def = NODE_DEFS[node.type];
    const ports = out ? def?.outputs ?? [] : def?.inputs ?? [];
    const idx = Math.max(0, ports.findIndex((p) => p.key === port));
    return {
      x: node.x + (out ? (def?.width ?? 200) - 5 : 5),
      y: node.y + HEADER + BODY_PAD + idx * PORT_H + PORT_H / 2,
    };
  };

  const nodeTitle = (n: ShaderNode) => NODE_DEFS[n.type]?.title ?? n.type;
  const nodeColor = (n: ShaderNode) => {
    if (n.type === 'output') return '#4ade80';
    if (n.type === 'principled') return '#8b7cff';
    if (['noise', 'checker', 'gradient', 'voronoi', 'brick', 'image'].includes(n.type)) return '#35d6c8';
    if (n.type === 'bump') return '#9d7bff';
    return '#8fa3bf';
  };

  const fieldsFor = (node: ShaderNode) => {
    const def = NODE_DEFS[node.type];
    if (!def) return null;
    return Object.entries(def.defaults).map(([key, value]) => {
      if (node.type === 'image' && key === 'assetId') {
        return (
          <div className="node-field" key={key}>
            <span>Imagem</span>
            <SelectField value={String(node.params.assetId ?? '')} onChange={(v) => updateNode(node.id, { params: { assetId: v } })}
              options={[{ value: '', label: '—' }, ...project.textures.map((t) => ({ value: t.id, label: t.name }))]} />
          </div>
        );
      }
      if (typeof value === 'boolean') {
        return (
          <div className="node-field" key={key}>
            <span>{key}</span>
            <input type="checkbox" checked={Boolean(node.params[key])} onChange={(e) => updateNode(node.id, { params: { [key]: e.target.checked } })} />
          </div>
        );
      }
      if (typeof value === 'string' && value.startsWith('#')) {
        return (
          <div className="node-field" key={key}>
            <span>{key.replace(/([A-Z])/g, ' $1')}</span>
            <ColorField value={String(node.params[key] ?? value)} onChange={(v) => updateNode(node.id, { params: { [key]: v } })} />
          </div>
        );
      }
      if (typeof value === 'number') {
        const step = key.startsWith('pos') ? 0.05 : key === 'scale' || key === 'scaleX' || key === 'scaleY' ? 0.5 : 0.05;
        return (
          <div className="node-field" key={key}>
            <span>{key.replace(/([A-Z])/g, ' $1')}</span>
            <NumberField value={Number(node.params[key] ?? value)} step={step} precision={2} onChange={(v) => updateNode(node.id, { params: { [key]: v } })} />
          </div>
        );
      }
      if (key === 'op') {
        return (
          <div className="node-field" key={key}>
            <span>operação</span>
            <SelectField value={String(node.params.op ?? 'multiply')} onChange={(v) => updateNode(node.id, { params: { op: v } })}
              options={['add', 'subtract', 'multiply', 'divide', 'power', 'min', 'max'].map((o) => ({ value: o, label: o }))} />
          </div>
        );
      }
      if (key === 'blend') {
        return (
          <div className="node-field" key={key}>
            <span>mistura</span>
            <SelectField value={String(node.params.blend ?? 'mix')} onChange={(v) => updateNode(node.id, { params: { blend: v } })}
              options={['mix', 'multiply', 'add', 'screen'].map((o) => ({ value: o, label: o }))} />
          </div>
        );
      }
      return null;
    });
  };

  return (
    <div className="node-editor" onPointerMove={(e) => {
      const canvas = canvasRef.current;
      const rect = (canvas ?? e.currentTarget).getBoundingClientRect();
      setMouse({
        x: e.clientX - rect.left + (canvas?.scrollLeft ?? 0),
        y: e.clientY - rect.top + (canvas?.scrollTop ?? 0),
      });
      const d = dragRef.current;
      if (d) {
        const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
        updateNode(d.id, { x: Math.max(0, d.x + dx), y: Math.max(0, d.y + dy) });
      }
    }} onPointerUp={() => { dragRef.current = null; setPending(null); }}>
      <div className="node-toolbar-float">
        <div className="mcp-mode-toggle">
          <button type="button" className="active">Materiais (Shader)</button>
          <button type="button" onClick={() => useStudio.getState().openBlueprintWorkspace()}>Visual Scripting</button>
        </div>
        <SelectField
          size="sm"
          style={{ width: 190 }}
          value={material?.id ?? ''}
          onChange={(v) => setActiveMaterial(v)}
          options={project.materials.map((m) => ({ value: m.id, label: m.name, swatch: m.color }))}
        />
        <SelectField
          size="sm"
          style={{ width: 168 }}
          value=""
          placeholder="Adicionar nó…"
          onChange={(v) => { if (v) addNode(v); }}
          options={Object.entries(NODE_DEFS)
            .filter(([k]) => k !== 'output')
            .map(([k, d]) => ({ value: k, label: d.title }))}
        />
        <button className="btn small" onClick={() => material && setWorkspace('shading')}><PrismIcons.Palette size={12} /> Materiais</button>
      </div>
      <div ref={canvasRef} className="node-canvas">
        <div style={{ position: 'absolute', width: CANVAS_W, height: CANVAS_H }}>
          <svg viewBox={`0 0 ${CANVAS_W} ${CANVAS_H}`} style={{ width: CANVAS_W, height: CANVAS_H }}>
            {links.map((l) => {
              const from = nodes.find((n) => n.id === l.from);
              const to = nodes.find((n) => n.id === l.to);
              if (!from || !to) return null;
              const p1 = portPos(from, l.fromPort, true);
              const p2 = portPos(to, l.toPort, false);
              const d = `M ${p1.x} ${p1.y} C ${p1.x + 70} ${p1.y}, ${p2.x - 70} ${p2.y}, ${p2.x} ${p2.y}`;
              return (
                <path key={l.id} d={d} fill="none" stroke="#5b6680" strokeWidth={2}
                  style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                  onClick={() => material && graph && setMaterialNodes(material.id, { nodes: graph.nodes, links: graph.links.filter((x) => x.id !== l.id) })} />
              );
            })}
            {pending && (() => {
              const node = nodes.find((n) => n.id === pending.nodeId);
              if (!node) return null;
              const p = portPos(node, pending.port, true);
              return <path d={`M ${p.x} ${p.y} C ${p.x + 60} ${p.y}, ${mouse.x - 60} ${mouse.y}, ${mouse.x} ${mouse.y}`} fill="none" stroke="#8b7cff" strokeWidth={1.5} strokeDasharray="4 3" />;
            })()}
          </svg>

          {nodes.map((node) => {
            const def = NODE_DEFS[node.type];
            if (!def) return null;
            return (
              <div key={node.id} className={`node${selectedId === node.id ? ' selected' : ''}`}
                style={{ left: node.x, top: node.y, width: def.width }}
                onPointerDown={(e) => { if (e.target === e.currentTarget) setSelectedId(node.id); }}>
                <div className="node-head" style={{ borderLeft: `3px solid ${nodeColor(node)}` }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelectedId(node.id);
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                    dragRef.current = { id: node.id, sx: e.clientX, sy: e.clientY, x: node.x, y: node.y };
                  }}>
                  <span className="type-dot" style={{ background: nodeColor(node) }} />
                  <span>{nodeTitle(node)}</span>
                  <span style={{ marginLeft: 'auto', color: 'var(--dim)' }}>{node.type === 'output' ? 'saída' : ''}</span>
                </div>
                <div className="node-body">
                  {def.inputs.map((port) => (
                    <div className="node-port in" key={port.key}>
                      <span className="socket" style={{ background: nodePortColor(port.type) }}
                        onPointerUp={(e) => { e.stopPropagation(); if (pending && pending.nodeId !== node.id) connect(pending.nodeId, pending.port, node.id, port.key); }}
                        onClick={() => { if (pending && pending.nodeId !== node.id) { connect(pending.nodeId, pending.port, node.id, port.key); setPending(null); } }} />
                      <span>{port.label}</span>
                    </div>
                  ))}
                  {def.outputs.map((port) => (
                    <div className="node-port out" key={port.key}>
                      <span>{port.label}</span>
                      <span className="socket" style={{ background: nodePortColor(port.type) }}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.closest('.node-editor')?.getBoundingClientRect();
                          setPending({ nodeId: node.id, port: port.key, x: 0, y: 0 });
                          if (rect) setMouse({ x: e.clientX - rect.left, y: e.clientY - rect.top });
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setPending({ nodeId: node.id, port: port.key, x: 0, y: 0 });
                        }} />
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
        <div className="panel-head">Material</div>
        <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {material ? (
            <>
              <div style={{ fontWeight: 600 }}>{material.name}</div>
              <div className="muted" style={{ fontSize: 10 }}>{nodes.length} nós · {links.length} conexões</div>
              {!graph && (
                <button className="btn primary" onClick={() => setMaterialNodes(material.id, createDefaultGraph(material))}>
                  <PrismIcons.NodesRight size={13} /> Criar grafo de nós
                </button>
              )}
              {graph && (
                <>
                  <button className="btn" onClick={() => setMaterialNodes(material.id, createDefaultGraph(material))}>
                    <PrismIcons.NodesRight size={13} /> Reiniciar grafo
                  </button>
                  <button className="btn danger" onClick={() => { setMaterialNodes(material.id, null); }}>
                    <PrismIcons.Xmark size={13} /> Remover grafo
                  </button>
                  <div className="row" style={{ flexWrap: 'wrap', gap: 3, marginTop: 4 }}>
                    {(['noise', 'checker', 'gradient', 'voronoi', 'image', 'mix'] as const).map((t) => (
                      <button key={t} className="btn small" onClick={() => addNode(t)}>{NODE_DEFS[t].title}</button>
                    ))}
                  </div>
                </>
              )}
              <div className="muted" style={{ fontSize: 10, lineHeight: 1.6 }}>
                Conecte a saída BSDF do nó Principado à entrada Superfície da Saída.
                Texturas procedurais são geradas na CPU e compiladas em materiais PBR reais.
              </div>
              {selectedId && (
                <>
                  <div className="panel-head" style={{ marginTop: 8 }}>Nó selecionado</div>
                  {(() => {
                    const n = nodes.find((x) => x.id === selectedId);
                    if (!n) return null;
                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <div className="badge accent">{nodeTitle(n)}</div>
                        {n.type !== 'principled' && n.type !== 'output' && (
                          <button className="btn small" onClick={() => {
                            const target = nodes.find((x) => x.type === 'principled');
                            const out = NODE_DEFS[n.type].outputs.find((o) => o.type === 'color');
                            if (target && out) connect(n.id, out.key, target.id, 'baseColor');
                          }}>Ligar cor ao BSDF</button>
                        )}
                        <button className="btn small" onClick={() => duplicateNode(n.id)}><PrismIcons.Copy size={11} /> Duplicar</button>
                        <button className="btn small danger" onClick={() => deleteNode(n.id)} disabled={n.type === 'output'}><PrismIcons.Trash size={11} /> Excluir nó</button>
                      </div>
                    );
                  })()}
                </>
              )}
              <div className="panel-head" style={{ marginTop: 8 }}>Saída PBR</div>
              <div className="muted" style={{ fontSize: 10, lineHeight: 1.7 }}>
                Cor base, rugosidade, metalicidade, emissão, opacidade e normal são lidos do nó Principado.
                Imagens usam UVs esféricas geradas automaticamente.
              </div>
            </>
          ) : (
            <div className="empty-note">Nenhum material. Crie um na aba Material do inspector.</div>
          )}
        </div>
      </div>
    </div>
  );
}
