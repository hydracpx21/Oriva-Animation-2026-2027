import { useEffect, useMemo, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useStudio, activeAction } from '../../store/studioStore';
import { clock } from '../../store/clock';
import { useClock } from '../../store/useClock';
import { channelLabel } from '../../engine/anim/anim';
import { normalizeProjectStyle } from '../../engine/style/animationStyle';
import type { SceneObject, Track } from '../../types';
import { SelectField } from '../ui/controls';

type Mode = 'timeline' | 'dope';

export function Timeline({ mode }: { mode: Mode }) {
  const project = useStudio((s) => s.project);
  const selection = useStudio((s) => s.selection);
  const updateKeyframe = useStudio((s) => s.updateKeyframe);
  const deleteKeyframe = useStudio((s) => s.deleteKeyframe);
  const deleteTrack = useStudio((s) => s.deleteTrack);
  const keyframeObject = useStudio((s) => s.keyframeObject);
  const deleteKeysAtFrame = useStudio((s) => s.deleteKeysAtFrame);
  const addAction = useStudio((s) => s.addAction);
  const duplicateAction = useStudio((s) => s.duplicateAction);
  const setActiveAction = useStudio((s) => s.setActiveAction);
  const setActionRange = useStudio((s) => s.setActionRange);
  const autoKey = useStudio((s) => s.autoKey);
  const setAutoKey = useStudio((s) => s.setAutoKey);
  const setTrackInterpolation = useStudio((s) => s.setTrackInterpolation);
  const updateProjectStyle = useStudio((s) => s.updateProjectStyle);
  const { frame } = useClock();
  const [ppf, setPpf] = useState(9);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [loop, setLoop] = useState(true);
  const [channelFilter, setChannelFilter] = useState('');
  const dragRef = useRef<any>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const action = activeAction(project);
  const start = action?.frameStart ?? 0;
  const end = action?.frameEnd ?? 120;
  const duration = Math.max(1, end - start);
  const width = duration * ppf;

  useEffect(() => {
    clock.loop = loop;
  }, [loop]);

  const ticks = useMemo(() => {
    const step = ppf >= 16 ? 5 : ppf >= 10 ? 10 : ppf >= 6 ? 20 : ppf >= 3 ? 30 : ppf >= 1 ? 120 : 240;
    const out: number[] = [];
    for (let f = Math.ceil(start / step) * step; f <= end; f += step) out.push(f);
    return out;
  }, [ppf, start, end]);

  if (!project || !action) return null;

  const objectsWithTracks = project.objects.filter((o) => action.tracks.some((t) => t.targetId === o.id));
  const groups: Array<{ object: SceneObject; tracks: Track[] }> = [];
  for (const o of objectsWithTracks) {
    groups.push({ object: o, tracks: action.tracks.filter((t) => t.targetId === o.id) });
  }
  for (const id of selection.objectIds) {
    if (objectsWithTracks.some((o) => o.id === id)) continue;
    const o = project.objects.find((x) => x.id === id);
    if (o) groups.push({ object: o, tracks: [] });
  }

  const keyCode = (trackId: string, keyId: string) => `${trackId}:${keyId}`;
  const toggleKey = (code: string, additive: boolean) => {
    setSelectedKeys((prev) => {
      const next = new Set(additive ? prev : []);
      if (additive && next.has(code)) next.delete(code); else next.add(code);
      return next;
    });
  };

  const setFrameFromEvent = (clientX: number, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const f = start + (clientX - rect.left) / ppf;
    clock.setFrame(Math.round(f));
  };

  const deleteSelected = () => {
    for (const code of selectedKeys) {
      const [trackId, keyId] = code.split(':');
      deleteKeyframe(trackId, keyId);
    }
    setSelectedKeys(new Set());
  };

  const applyInterp = (interp: 'bezier' | 'linear' | 'constant') => {
    const ids = new Set<string>();
    for (const t of action.tracks) if (selection.objectIds.includes(t.targetId)) ids.add(t.id);
    for (const code of selectedKeys) ids.add(code.split(':')[0]);
    if (!ids.size) for (const t of action.tracks) ids.add(t.id);
    setTrackInterpolation([...ids], interp);
  };

  return (
    <div className="timeline">
      <div className="tl-toolbar">
        <div className="tl-group">
          <SelectField
            size="sm"
            style={{ width: 132 }}
            value={action.id}
            onChange={(v) => setActiveAction(v)}
            options={project.actions.map((a) => ({ value: a.id, label: a.name }))}
          />
          <button type="button" className="btn tiny icon" title="Nova ação" onClick={addAction}><PrismIcons.Plus size={11} /></button>
          <button type="button" className="btn tiny icon" title="Duplicar ação" onClick={duplicateAction}><PrismIcons.Copy size={11} /></button>
        </div>
        <span className="tl-sep" />
        <div className="tl-group">
          <input className="num tl-num" type="number" value={start}
            onChange={(e) => setActionRange(action.id, Number(e.target.value), end)} title="Início" />
          <span className="dim">→</span>
          <input className="num tl-num" type="number" value={end}
            onChange={(e) => setActionRange(action.id, start, Number(e.target.value))} title="Fim" />
          <button type="button" className={`tl-icon-btn${loop ? ' active' : ''}`} title="Repetir" onClick={() => setLoop(!loop)}><PrismIcons.Refresh size={12} /></button>
        </div>
        <span className="tl-sep" />
        <div className="tl-group">
          <button type="button" className="btn tiny" onClick={() => { for (const id of selection.objectIds) keyframeObject(id, ['position', 'rotation', 'scale']); }} disabled={!selection.objectIds.length}>
            <PrismIcons.Diamond size={11} /> Key
          </button>
          <button type="button" className="btn tiny icon" onClick={() => { for (const id of selection.objectIds) deleteKeysAtFrame(id); }} disabled={!selection.objectIds.length} title="Excluir keyframes no frame atual">
            <PrismIcons.Trash size={11} />
          </button>
          {selectedKeys.size > 0 && (
            <button type="button" className="btn tiny danger" onClick={deleteSelected} title="Excluir keyframes selecionados">
              Excluir {selectedKeys.size}
            </button>
          )}
        </div>
        <span className="tl-sep" />
        <div className="tl-group">
          {mode === 'dope' ? (
            <>
              <input className="input tl-filter" placeholder="Filtrar canais…" value={channelFilter}
                onChange={(e) => setChannelFilter(e.target.value)} />
              <button type="button" className="btn tiny" onClick={() => setCollapsed(new Set())}>Expandir</button>
              <button type="button" className="btn tiny" onClick={() => setCollapsed(new Set(groups.map((g) => g.object.id)))}>Recolher</button>
            </>
          ) : (
            <>
              <SelectField
                size="sm"
                style={{ width: 108 }}
                value=""
                placeholder="Curva…"
                onChange={(v) => { if (v) applyInterp(v as any); }}
                options={[
                  { value: 'bezier', label: 'Bezier' },
                  { value: 'linear', label: 'Linear' },
                  { value: 'constant', label: 'Constante' },
                ]}
              />
              <button type="button" className={`btn tiny${autoKey ? ' active' : ''}`} onClick={() => setAutoKey(!autoKey)}>Auto-key</button>
            </>
          )}
        </div>
        <span className="tl-sep" />
        <label className="tl-group tl-step-lbl" title="Passo manual de frames (1 = fluido, 2 = em 2s, 3 = em 3s)">
          <span>Passo</span>
          <input
            className="num tl-num-sm"
            type="number"
            min={1}
            max={12}
            step={1}
            value={normalizeProjectStyle(project.style).frameStep}
            onChange={(e) => {
              const v = Math.max(1, Math.min(12, Math.round(Number(e.target.value) || 1)));
              updateProjectStyle({ frameStep: v }, false);
            }}
          />
        </label>
        <span className="spacer" />
        <div className="tl-group">
          <button type="button" className="tl-icon-btn" title="Menos zoom" onClick={() => setPpf(Math.max(0.5, Number((ppf - (ppf <= 3 ? 0.5 : 2)).toFixed(1))))}><PrismIcons.Collapse size={12} /></button>
          <input type="range" className="tl-zoom-range" min={0.5} max={40} step={0.5} value={ppf} onChange={(e) => setPpf(Number(e.target.value))} />
          <button type="button" className="tl-icon-btn" title="Mais zoom" onClick={() => setPpf(Math.min(40, Number((ppf + (ppf < 3 ? 0.5 : 2)).toFixed(1))))}><PrismIcons.Plus size={12} /></button>
        </div>
      </div>
      <div className="tl-scroll" ref={scrollRef}>
        <div className="tl-grid" style={{ width: 188 + width }}>
          <div className="tl-ruler" style={{ marginLeft: 188 }}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setFrameFromEvent(e.clientX, e.currentTarget); }}
            onPointerMove={(e) => { if (e.buttons & 1) setFrameFromEvent(e.clientX, e.currentTarget); }}>
            {ticks.map((f) => (
              <div key={f} className="tl-tick" style={{ left: (f - start) * ppf }}>
                <span>{f}</span>
              </div>
            ))}
            <div className="tl-playhead-label" style={{ left: (frame - start) * ppf + 6 }}>{Math.round(frame)}</div>
          </div>
          {groups.length === 0 && <div className="empty-note">Nenhuma faixa de animação. Selecione um objeto e insira um keyframe.</div>}
          {groups.map(({ object, tracks: allTracks }) => {
            const q = channelFilter.trim().toLowerCase();
            const tracks = mode === 'dope' && q
              ? allTracks.filter((t) => channelLabel(t.path).toLowerCase().includes(q) || object.name.toLowerCase().includes(q))
              : allTracks;
            if (mode === 'dope' && q && tracks.length === 0 && !object.name.toLowerCase().includes(q)) return null;
            const isCollapsed = collapsed.has(object.id);
            const hasKeys = tracks.some((t) => t.keys.length);
            return (
              <div key={object.id}>
                <div className="tl-row" style={{ background: '#0c1017' }}>
                  <div className="tl-label" style={{ fontWeight: 650, color: 'var(--text)' }}>
                    {tracks.length > 0 && (
                      <button className="mini" style={{ width: 16, height: 16, border: 'none', background: 'transparent', color: 'var(--muted)' }}
                        onClick={() => setCollapsed((prev) => { const n = new Set(prev); if (n.has(object.id)) n.delete(object.id); else n.add(object.id); return n; })}>
                        {isCollapsed ? <PrismIcons.ChevronRight size={11} /> : <PrismIcons.ChevronDown size={11} />}
                      </button>
                    )}
                    <span style={{ width: 5, height: 5, borderRadius: '50%', background: hasKeys ? 'var(--accent-2)' : 'var(--dim)' }} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{object.name}</span>
                    <span className="sub" style={{ marginLeft: 'auto' }}>{tracks.reduce((a, t) => a + t.keys.length, 0)}k</span>
                  </div>
                  <div className="tl-track" style={{ width }}
                    onPointerDown={(e) => { setFrameFromEvent(e.clientX, e.currentTarget); }}>
                    {tracks.flatMap((t) => t.keys.map((k) => (
                      <div key={`${t.id}${k.id}`} className="tl-key summary" style={{ left: (k.frame - start) * ppf }}
                        title={`${channelLabel(t.path)} · frame ${k.frame}`} />
                    )))}
                  </div>
                </div>
                {!isCollapsed && tracks.map((track) => (
                  <div className="tl-row" key={track.id}>
                    <div className="tl-label" style={{ paddingLeft: 22, color: 'var(--muted)' }}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{channelLabel(track.path)}</span>
                      <button className="mini" title="Excluir faixa" style={{ marginLeft: 'auto' }}
                        onClick={() => deleteTrack(track.id)}><PrismIcons.Trash size={10} /></button>
                    </div>
                    <div className="tl-track" style={{ width }}
                      onPointerDown={(e) => { setFrameFromEvent(e.clientX, e.currentTarget); }}>
                      {track.keys.map((k) => {
                        const code = keyCode(track.id, k.id);
                        const active = selectedKeys.has(code);
                        return (
                          <div key={k.id} className={`tl-key${active ? ' selected' : ''}`} style={{ left: (k.frame - start) * ppf }}
                            title={`${channelLabel(track.path)} · frame ${k.frame}`}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                              toggleKey(code, e.shiftKey);
                              clock.setFrame(k.frame);
                              dragRef.current = { trackId: track.id, keyId: k.id, startX: e.clientX, startFrame: k.frame };
                            }}
                            onPointerMove={(e) => {
                              const d = dragRef.current;
                              if (!d || d.trackId !== track.id || d.keyId !== k.id) return;
                              const nf = Math.max(start, Math.round(d.startFrame + (e.clientX - d.startX) / ppf));
                              updateKeyframe(track.id, k.id, { frame: nf });
                            }}
                            onPointerUp={() => { dragRef.current = null; }}
                          />
                        );
                      })}
                    </div>
                  </div>
                ))}
                {!isCollapsed && tracks.length === 0 && (
                  <div className="tl-row">
                    <div className="tl-label" style={{ paddingLeft: 22, color: 'var(--dim)' }}>sem faixas</div>
                    <div className="tl-track" style={{ width }} />
                  </div>
                )}
              </div>
            );
          })}
          <div className="tl-playhead" style={{ left: 188 + (frame - start) * ppf }} />
        </div>
      </div>
    </div>
  );
}
