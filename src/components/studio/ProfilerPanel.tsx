import { useEffect, useState } from 'react';
import { Activity, Cpu, Layers } from 'lucide-react';
import { engineProfiler, type ProfilerSnapshot } from '../../engine/core/Profiler';

export function ProfilerPanel() {
  const [snap, setSnap] = useState<ProfilerSnapshot>(() => engineProfiler.getSnapshot());

  useEffect(() => {
    return engineProfiler.subscribe((next) => setSnap(next));
  }, []);

  const hist = snap.history.length ? snap.history : [snap.frameTimeMs || 16.67];
  const maxMs = Math.max(20, ...hist);
  const w = 320;
  const h = 64;
  const stepX = hist.length > 1 ? w / (hist.length - 1) : w;
  const pts = hist
    .map((v, i) => `${(i * stepX).toFixed(1)},${(h - Math.min(1, v / maxMs) * (h - 8) - 4).toFixed(1)}`)
    .join(' ');
  const budgetY = (h - Math.min(1, 16.67 / maxMs) * (h - 8) - 4).toFixed(1);

  const subsystems = [
    { label: 'Física & Colisão', ms: snap.timings.physicsMs, color: '#35d6c8' },
    { label: 'IA & Pathfinding', ms: snap.timings.aiMs, color: '#f59e0b' },
    { label: 'Blueprints (VS)', ms: snap.timings.visualScriptMs, color: '#8b7cff' },
    { label: 'Animação & Rig', ms: snap.timings.animMs, color: '#ec4899' },
    { label: 'Partículas & Tecido', ms: snap.timings.simsMs, color: '#fb7185' },
    { label: 'Render GPU / PostFX', ms: snap.timings.renderMs, color: '#4ade80' },
  ];

  const fpsColor = snap.fps >= 50 ? 'var(--ok)' : snap.fps >= 28 ? 'var(--warn)' : 'var(--danger)';

  return (
    <div
      style={{
        height: '100%',
        overflow: 'auto',
        padding: '10px 12px',
        display: 'grid',
        gridTemplateColumns: 'minmax(240px, 1.1fr) minmax(260px, 1.4fr) minmax(180px, 0.9fr)',
        gap: 10,
        background: 'var(--bg-2)',
      }}
    >
      <div className="pro-card" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="row between" style={{ alignItems: 'center' }}>
          <span className="row" style={{ gap: 6, fontSize: 11, fontWeight: 650, color: 'var(--text)' }}>
            <Activity size={13} style={{ color: 'var(--accent)' }} /> Desempenho em Tempo Real
          </span>
          <span className="mono" style={{ fontSize: 11.5, fontWeight: 700, color: fpsColor }}>
            {snap.fps} FPS · {snap.frameTimeMs.toFixed(2)} ms
          </span>
        </div>

        <svg
          viewBox={`0 0 ${w} ${h}`}
          style={{
            width: '100%',
            height: 74,
            background: '#080b11',
            borderRadius: 6,
            border: '1px solid var(--line)',
            display: 'block',
          }}
        >
          <line x1={0} y1={budgetY} x2={w} y2={budgetY} stroke="#4ade80" strokeOpacity={0.35} strokeDasharray="3 3" />
          <polyline fill="none" stroke="#8b7cff" strokeWidth={1.8} points={pts} />
        </svg>

        <div className="row between" style={{ fontSize: 10.5, color: 'var(--muted)' }}>
          <span>Meta 60 FPS: 16.67 ms</span>
          <span>Fixed Steps/frame: {snap.fixedSteps}</span>
        </div>
      </div>

      <div className="pro-card" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 5 }}>
        <div className="row between" style={{ marginBottom: 2 }}>
          <span className="row" style={{ gap: 6, fontSize: 11, fontWeight: 650, color: 'var(--text)' }}>
            <Cpu size={13} style={{ color: 'var(--accent-2)' }} /> Subsistemas CPU (ms)
          </span>
          <span className="mono" style={{ fontSize: 10, color: 'var(--dim)' }}>
            Orçamento 16.67 ms
          </span>
        </div>
        {subsystems.map((sub) => {
          const pct = Math.min(100, (sub.ms / 16.67) * 100);
          return (
            <div key={sub.label} style={{ display: 'grid', gridTemplateColumns: '130px 1fr 48px', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 10.5, color: 'var(--text-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {sub.label}
              </span>
              <div style={{ height: 6, background: '#080b11', borderRadius: 4, border: '1px solid var(--line-soft)', overflow: 'hidden' }}>
                <div style={{ width: `${Math.max(pct, sub.ms > 0 ? 3 : 0)}%`, height: '100%', background: sub.color }} />
              </div>
              <span className="mono" style={{ fontSize: 10, color: 'var(--muted)', textAlign: 'right' }}>
                {sub.ms.toFixed(2)}ms
              </span>
            </div>
          );
        })}
      </div>

      <div className="pro-card" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div className="row" style={{ gap: 6, fontSize: 11, fontWeight: 650, color: 'var(--text)', marginBottom: 2 }}>
          <Layers size={13} style={{ color: 'var(--accent)' }} /> WebGL &amp; Memória
        </div>
        <div className="inspector-stat-pair">
          <div className="inspector-stat"><span>Draw Calls</span><b>{snap.drawCalls}</b></div>
          <div className="inspector-stat"><span>Triângulos</span><b>{snap.triangles.toLocaleString('pt-BR')}</b></div>
          <div className="inspector-stat"><span>Geometrias GPU</span><b>{snap.geometries}</b></div>
          <div className="inspector-stat"><span>Texturas GPU</span><b>{snap.textures}</b></div>
          <div className="inspector-stat"><span>Shaders</span><b>{snap.programs}</b></div>
          <div className="inspector-stat"><span>JS Heap</span><b>{snap.jsHeapMb !== null ? `${snap.jsHeapMb} MB` : 'N/D'}</b></div>
        </div>
      </div>
    </div>
  );
}
