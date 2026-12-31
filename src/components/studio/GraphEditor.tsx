import { useEffect, useMemo, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useStudio, activeAction } from '../../store/studioStore';
import { useClock } from '../../store/useClock';
import { channelLabel, evaluateTrack } from '../../engine/anim/anim';
import { usePlatformInput } from '../../lib/uiMode';

const COMP_COLORS = ['#ff6b7a', '#7dffa8', '#6aa8ff'];
const PAD = { left: 26, top: 12, right: 16, bottom: 18 };

export function GraphEditor() {
  const { showMouseCommands: showMouse } = usePlatformInput();
  const project = useStudio((s) => s.project);
  const revision = useStudio((s) => s.revision);
  const selection = useStudio((s) => s.selection);
  const updateKeyframe = useStudio((s) => s.updateKeyframe);
  const keyframeObject = useStudio((s) => s.keyframeObject);
  const setTrackInterpolation = useStudio((s) => s.setTrackInterpolation);
  const { frame } = useClock();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 240 });
  const [visible, setVisible] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<{ trackId: string; keyId: string; comp: number } | null>(null);
  const [yZoom, setYZoom] = useState(1);
  const dragRef = useRef<any>(null);

  const action = activeAction(project);
  const tracks = action?.tracks ?? [];
  const start = action?.frameStart ?? 0;
  const end = action?.frameEnd ?? 120;

  useEffect(() => {
    const ids = tracks.filter((t) => selection.objectIds.includes(t.targetId)).map((t) => t.id);
    setVisible(new Set(ids.length ? ids : tracks.slice(0, 3).map((t) => t.id)));
  }, [project?.activeActionId, selection.objectIds.join(','), tracks.length]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const range = useMemo(() => {
    let min = Infinity, max = -Infinity;
    for (const t of tracks) {
      if (!visible.has(t.id)) continue;
      for (const k of t.keys) for (const v of k.value) { min = Math.min(min, v); max = Math.max(max, v); }
    }
    if (!isFinite(min) || !isFinite(max)) return { min: -1, max: 1 };
    if (Math.abs(max - min) < 0.0001) { min -= 1; max += 1; }
    const pad = (max - min) * 0.18;
    return { min: min - pad, max: max + pad };
  }, [tracks, visible, revision]);

  const plotW = Math.max(10, size.w - PAD.left - PAD.right);
  const plotH = Math.max(10, size.h - PAD.top - PAD.bottom);
  const midY = (range.min + range.max) / 2;
  const half = ((range.max - range.min) / 2) / yZoom;
  const vMin = midY - half;
  const vMax = midY + half;
  const toX = (f: number) => PAD.left + ((f - start) / Math.max(1, end - start)) * plotW;
  const toY = (v: number) => PAD.top + (1 - (v - vMin) / Math.max(0.00001, vMax - vMin)) * plotH;
  const fromX = (x: number) => start + ((x - PAD.left) / plotW) * (end - start);
  const fromY = (y: number) => vMin + (1 - (y - PAD.top) / plotH) * (vMax - vMin);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio);
    canvas.width = size.w * dpr;
    canvas.height = size.h * dpr;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    ctx.fillStyle = '#080b10';
    ctx.fillRect(0, 0, size.w, size.h);

    ctx.strokeStyle = '#18202c';
    ctx.lineWidth = 1;
    const step = (end - start) > 240 ? 30 : (end - start) > 120 ? 20 : 10;
    ctx.font = '9px ui-monospace, monospace';
    ctx.fillStyle = '#5e6879';
    for (let f = Math.ceil(start / step) * step; f <= end; f += step) {
      const x = toX(f);
      ctx.beginPath(); ctx.moveTo(x, PAD.top); ctx.lineTo(x, PAD.top + plotH); ctx.stroke();
      ctx.fillText(String(f), x + 3, size.h - 5);
    }
    for (let i = 0; i <= 4; i++) {
      const y = PAD.top + (i / 4) * plotH;
      ctx.beginPath(); ctx.moveTo(PAD.left, y); ctx.lineTo(PAD.left + plotW, y); ctx.stroke();
      const v = vMax - (i / 4) * (vMax - vMin);
      ctx.fillText(v.toFixed(2), 2, y + 3);
    }
    if (vMin < 0 && vMax > 0) {
      ctx.strokeStyle = '#2a3444';
      ctx.beginPath(); ctx.moveTo(PAD.left, toY(0)); ctx.lineTo(PAD.left + plotW, toY(0)); ctx.stroke();
    }

    for (const track of tracks) {
      if (!visible.has(track.id)) continue;
      const comps = track.keys[0]?.value.length ?? 1;
      for (let c = 0; c < comps; c++) {
        const color = comps === 1 ? '#8b7cff' : COMP_COLORS[c % 3];
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let x = 0; x <= plotW; x += 2) {
          const f = fromX(PAD.left + x);
          const v = evaluateTrack(track, f);
          if (!v) continue;
          const y = toY(v[c] ?? 0);
          if (x === 0) ctx.moveTo(PAD.left + x, y); else ctx.lineTo(PAD.left + x, y);
        }
        ctx.stroke();
        for (const k of track.keys) {
          const x = toX(k.frame);
          const y = toY(k.value[c] ?? 0);
          const isSel = selected?.trackId === track.id && selected.keyId === k.id && selected.comp === c;
          ctx.fillStyle = isSel ? '#ffffff' : color;
          ctx.fillRect(x - (isSel ? 4 : 3), y - (isSel ? 4 : 3), isSel ? 8 : 6, isSel ? 8 : 6);
          if (isSel) {
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1;
            const inX = toX(k.frame + k.handleIn[0]);
            const inY = toY((k.value[c] ?? 0) + k.handleIn[1]);
            const outX = toX(k.frame + k.handleOut[0]);
            const outY = toY((k.value[c] ?? 0) + k.handleOut[1]);
            ctx.beginPath(); ctx.moveTo(inX, inY); ctx.lineTo(x, y); ctx.lineTo(outX, outY); ctx.stroke();
            ctx.fillStyle = '#35d6c8';
            ctx.beginPath(); ctx.arc(inX, inY, 3.5, 0, Math.PI * 2); ctx.fill();
            ctx.beginPath(); ctx.arc(outX, outY, 3.5, 0, Math.PI * 2); ctx.fill();
          }
        }
      }
    }

    ctx.strokeStyle = '#8b7cff';
    ctx.lineWidth = 1;
    const px = toX(frame);
    ctx.beginPath(); ctx.moveTo(px, PAD.top); ctx.lineTo(px, PAD.top + plotH); ctx.stroke();
  }, [size, project, revision, visible, selected, frame, yZoom, range, start, end]);

  const hit = (x: number, y: number) => {
    if (selected) {
      const track = tracks.find((t) => t.id === selected.trackId);
      const key = track?.keys.find((k) => k.id === selected.keyId);
      if (track && key) {
        const inX = toX(key.frame + key.handleIn[0]);
        const inY = toY((key.value[selected.comp] ?? 0) + key.handleIn[1]);
        if (Math.hypot(inX - x, inY - y) < 7) return { kind: 'in', track, key, comp: selected.comp };
        const outX = toX(key.frame + key.handleOut[0]);
        const outY = toY((key.value[selected.comp] ?? 0) + key.handleOut[1]);
        if (Math.hypot(outX - x, outY - y) < 7) return { kind: 'out', track, key, comp: selected.comp };
      }
    }
    let best: any = null;
    let bestD = 9;
    for (const track of tracks) {
      if (!visible.has(track.id)) continue;
      const comps = track.keys[0]?.value.length ?? 1;
      for (const key of track.keys) {
        for (let c = 0; c < comps; c++) {
          const d = Math.hypot(toX(key.frame) - x, toY(key.value[c] ?? 0) - y);
          if (d < bestD) { bestD = d; best = { kind: 'key', track, key, comp: c }; }
        }
      }
    }
    return best;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const h = hit(x, y);
    if (!h) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelected({ trackId: h.track.id, keyId: h.key.id, comp: h.comp });
    dragRef.current = { ...h, startX: x, startY: y, startFrame: h.key.frame, startValue: h.key.value[h.comp] ?? 0 };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    if (d.kind === 'key') {
      const nf = Math.max(start, Math.min(end, Math.round(fromX(x))));
      const nv = fromY(y);
      const current = useStudio.getState().project?.actions
        .find((a) => a.id === action?.id)?.tracks.find((t) => t.id === d.track.id)?.keys.find((k) => k.id === d.key.id);
      if (!current) return;
      const value = [...current.value];
      value[d.comp] = Number(nv.toFixed(4));
      updateKeyframe(d.track.id, d.key.id, { frame: nf, value });
    } else {
      const nf = fromX(x);
      const nv = fromY(y);
      const dx = Number((nf - d.key.frame).toFixed(3));
      const dy = Number((nv - (d.key.value[d.comp] ?? 0)).toFixed(4));
      if (d.kind === 'in') updateKeyframe(d.track.id, d.key.id, { handleIn: [Math.min(-0.05, dx), dy] });
      else updateKeyframe(d.track.id, d.key.id, { handleOut: [Math.max(0.05, dx), dy] });
    }
  };

  const onPointerUp = () => { dragRef.current = null; };

  return (
    <div className="graph-shell">
      <div className="graph-toolbar">
        <div className="graph-legend">
          <span><i style={{ background: COMP_COLORS[0] }} />X</span>
          <span><i style={{ background: COMP_COLORS[1] }} />Y</span>
          <span><i style={{ background: COMP_COLORS[2] }} />Z</span>
          <span className="graph-legend-sep">|</span>
          <span className="graph-legend-play">Playhead</span>
        </div>
        <span className="graph-hint">{showMouse ? 'Arraste pontos · roda: zoom Y' : 'Toque e arraste pontos'}</span>
        <span className="spacer" />
        <div className="graph-actions">
          <button type="button" className="btn tiny icon" title="Ajustar zoom" onClick={() => setYZoom(1)}>
            <PrismIcons.Expand size={11} />
          </button>
          <button type="button" className="btn tiny" title="Suavizar curvas" onClick={() => setTrackInterpolation([...visible], 'bezier')}>
            <PrismIcons.Route size={11} /> Bezier
          </button>
          <button type="button" className="btn tiny" title="Interpolação linear" onClick={() => setTrackInterpolation([...visible], 'linear')}>
            <PrismIcons.ChartLine size={11} /> Linear
          </button>
          <button
            type="button"
            className="btn tiny primary"
            title="Keyframe no frame atual"
            disabled={!selection.objectIds.length}
            onClick={() => { for (const id of selection.objectIds) keyframeObject(id, ['position', 'rotation', 'scale']); }}
          >
            <PrismIcons.Diamond size={11} /> Key
          </button>
        </div>
      </div>
      <div className="graph-split">
        <aside className="graph-side">
          <div className="graph-side-title">Canais</div>
          {tracks.length === 0 && <div className="graph-side-empty">Sem keyframes</div>}
          {tracks.map((t) => {
            const obj = project?.objects.find((o) => o.id === t.targetId);
            const on = visible.has(t.id);
            return (
              <button
                type="button"
                key={t.id}
                className={`graph-ch${on ? ' on' : ''}`}
                onClick={() => {
                  setVisible((prev) => {
                    const n = new Set(prev);
                    if (n.has(t.id)) n.delete(t.id);
                    else n.add(t.id);
                    return n;
                  });
                }}
              >
                <span className="sw" style={{ background: on ? 'var(--accent-2)' : 'var(--dim)' }} />
                <span className="graph-ch-lbl">{obj?.name} · {channelLabel(t.path)}</span>
                <span className="graph-ch-cnt">{t.keys.length}</span>
              </button>
            );
          })}
        </aside>
        <div className="graph-wrap" ref={wrapRef}>
          <canvas
            ref={canvasRef}
            className="graph-canvas"
            style={{ width: size.w, height: size.h }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onWheel={(e) => {
              e.preventDefault();
              setYZoom((z) => Math.max(0.2, Math.min(12, z * (e.deltaY > 0 ? 0.9 : 1.1))));
            }}
          />
        </div>
      </div>
    </div>
  );
}
