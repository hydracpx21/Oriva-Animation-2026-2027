import { useEffect, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { engineProfiler, type ProfilerSnapshot } from '../../engine/core/Profiler';
import { engineSystems } from '../../engine/systems/SystemRegistry';

function downloadText(filename: string, text: string, mime: string) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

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
    { label: 'IA de NPCs', ms: snap.timings.aiMs, color: '#f59e0b' },
    { label: 'Scripts / VS', ms: snap.timings.visualScriptMs + snap.timings.scriptMs, color: '#8b7cff' },
    { label: 'Multiplayer', ms: snap.timings.multiplayerMs, color: '#38bdf8' },
    { label: 'Água 3D', ms: snap.timings.waterMs, color: '#0ea5e9' },
    { label: 'Anim. Procedural', ms: snap.timings.proceduralAnimMs, color: '#ec4899' },
    { label: 'Destruição Física', ms: snap.timings.destructionMs, color: '#f97316' },
    { label: 'Vegetação', ms: snap.timings.vegetationMs, color: '#84cc16' },
    { label: 'Áudio Espacial', ms: snap.timings.spatialAudioMs, color: '#a855f7' },
    { label: 'World Streaming', ms: snap.timings.streamingMs, color: '#14b8a6' },
    { label: 'Iluminação Global', ms: snap.timings.giMs, color: '#eab308' },
    { label: 'Render WebGL', ms: snap.timings.renderMs, color: '#4ade80' },
  ];

  const fpsColor = snap.fps >= 50 ? 'var(--ok)' : snap.fps >= 28 ? 'var(--warn)' : 'var(--danger)';

  return (
    <div className="profiler-root">
      <div className="profiler-toolbar">
        <button
          type="button"
          className="systems-btn"
          onClick={() => engineProfiler.setPaused(!snap.paused)}
        >
          {snap.paused ? <PrismIcons.Play size={11} /> : <PrismIcons.Pause size={11} />}
          {snap.paused ? 'Retomar' : 'Pausar'}
        </button>
        <button type="button" className="systems-btn" onClick={() => engineProfiler.clear()}>
          Limpar
        </button>
        <button
          type="button"
          className="systems-btn"
          onClick={() => downloadText('prism-profiler.json', engineProfiler.exportJson(), 'application/json')}
        >
          <PrismIcons.Download size={11} /> JSON
        </button>
        <button
          type="button"
          className="systems-btn"
          onClick={() => downloadText('prism-profiler.csv', engineProfiler.exportCsv(), 'text/csv')}
        >
          <PrismIcons.Download size={11} /> CSV
        </button>
        <span className="profiler-advisor">{snap.stats.advice}</span>
        <button
          type="button"
          className="systems-btn primary"
          onClick={() => {
            engineSystems.setQualityTier(snap.stats.recommendedTier);
            window.dispatchEvent(
              new CustomEvent('prism:system-action', {
                detail: { type: 'setQualityTier', payload: { tier: snap.stats.recommendedTier } },
              }),
            );
          }}
        >
          Aplicar {snap.stats.recommendedTier}
        </button>
      </div>

      <div className="profiler-grid">
        <div className="profiler-card">
          <div className="profiler-card-head">
            <span className="profiler-card-title">
              <PrismIcons.ChartLine size={12} style={{ color: 'var(--accent-2)' }} /> Desempenho
            </span>
            <span className="mono profiler-fps" style={{ color: fpsColor }}>
              {snap.fps} FPS · {snap.frameTimeMs.toFixed(1)} ms
            </span>
          </div>

          <svg viewBox={`0 0 ${w} ${h}`} className="profiler-chart">
            <line x1={0} y1={budgetY} x2={w} y2={budgetY} stroke="#4ade80" strokeOpacity={0.35} strokeDasharray="3 3" />
            <polyline fill="none" stroke="var(--accent-2)" strokeWidth={1.8} points={pts} />
          </svg>

          <div className="profiler-card-foot">
            <span>Avg {snap.stats.avgMs}ms · P95 {snap.stats.p95Ms}ms</span>
            <span>P99 {snap.stats.p99Ms}ms · Max {snap.stats.maxMs}ms</span>
          </div>
        </div>

        <div className="profiler-card">
          <div className="profiler-card-head">
            <span className="profiler-card-title">
              <PrismIcons.Cpu size={12} style={{ color: 'var(--accent-2)' }} /> Subsistemas CPU (ms)
            </span>
            <span className="mono profiler-sub-budget">16.67 ms</span>
          </div>
          <div className="profiler-bars">
            {subsystems.map((sub) => {
              const pct = Math.min(100, (sub.ms / 16.67) * 100);
              return (
                <div key={sub.label} className="profiler-bar-row">
                  <span className="profiler-bar-lbl">{sub.label}</span>
                  <div className="profiler-bar-track">
                    <div style={{ width: `${Math.max(pct, sub.ms > 0 ? 3 : 0)}%`, height: '100%', background: sub.color }} />
                  </div>
                  <span className="mono profiler-bar-val">{sub.ms.toFixed(2)}ms</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="profiler-card">
          <div className="profiler-card-head">
            <span className="profiler-card-title">
              <PrismIcons.Layers size={12} style={{ color: 'var(--accent-2)' }} /> WebGL &amp; Memória
            </span>
          </div>
          <div className="inspector-stat-pair">
            <div className="inspector-stat"><span>Draw Calls</span><b>{snap.drawCalls}</b></div>
            <div className="inspector-stat"><span>Triângulos</span><b>{snap.triangles.toLocaleString('pt-BR')}</b></div>
            <div className="inspector-stat"><span>Geometrias</span><b>{snap.geometries}</b></div>
            <div className="inspector-stat"><span>Texturas</span><b>{snap.textures}</b></div>
            <div className="inspector-stat"><span>Shaders</span><b>{snap.programs}</b></div>
            <div className="inspector-stat"><span>JS Heap</span><b>{snap.jsHeapMb !== null ? `${snap.jsHeapMb} MB` : 'N/D'}</b></div>
          </div>
        </div>
      </div>
    </div>
  );
}
