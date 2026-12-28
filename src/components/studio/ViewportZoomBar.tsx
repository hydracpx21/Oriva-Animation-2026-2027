import { useEffect, useRef } from 'react';
import { ZoomIn } from 'lucide-react';
import type { EditorRenderer } from '../../engine/render/editorRenderer';

/**
 * Compact interactive zoom progress bar showing min, current level, and max limits.
 * Updates DOM refs directly via throttled rAF to avoid React re-renders per frame.
 */
export function ViewportZoomBar({ rendererRef }: { rendererRef: React.RefObject<EditorRenderer | null> }) {
  const fillRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const curRef = useRef<HTMLSpanElement>(null);
  const minRef = useRef<HTMLSpanElement>(null);
  const maxRef = useRef<HTMLSpanElement>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    let rafId = 0;
    let lastTime = 0;
    const tick = (now: number) => {
      if (now - lastTime >= 50) {
        lastTime = now;
        const r = rendererRef.current;
        if (r) {
          const st = r.getZoomState();
          const pct = st.ratio * 100;
          if (fillRef.current) fillRef.current.style.width = `${pct.toFixed(1)}%`;
          if (thumbRef.current) thumbRef.current.style.left = `${pct.toFixed(1)}%`;
          if (curRef.current) {
            const pctText = `${Math.round(pct)}%`;
            curRef.current.textContent = st.mode === 'ortho' ? st.label : `${pctText} · ${st.label}`;
          }
          if (minRef.current) minRef.current.textContent = st.minLabel;
          if (maxRef.current) maxRef.current.textContent = st.maxLabel;
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [rendererRef]);

  const applyClientX = (clientX: number) => {
    const el = trackRef.current;
    const r = rendererRef.current;
    if (!el || !r) return;
    const rect = el.getBoundingClientRect();
    const ratio = (clientX - rect.left) / Math.max(1, rect.width);
    r.setZoomRatio(ratio);
  };

  return (
    <div className="vp-zoom-bar" role="group" aria-label="Nível de zoom">
      <ZoomIn size={11} className="vp-zoom-ico" aria-hidden="true" />
      <span className="vp-zoom-bound" ref={minRef} title="Limite mínimo de zoom">20km</span>
      <div
        ref={trackRef}
        className="vp-zoom-track"
        role="slider"
        aria-label="Zoom da câmera"
        aria-valuemin={0}
        aria-valuemax={100}
        title="Arraste para ajustar o zoom"
        onPointerDown={(e) => {
          e.stopPropagation();
          draggingRef.current = true;
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* noop */ }
          applyClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return;
          e.stopPropagation();
          applyClientX(e.clientX);
        }}
        onPointerUp={(e) => {
          if (!draggingRef.current) return;
          draggingRef.current = false;
          e.stopPropagation();
          try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* noop */ }
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
      >
        <div className="vp-zoom-fill" ref={fillRef} />
        <div className="vp-zoom-thumb" ref={thumbRef} />
      </div>
      <span className="vp-zoom-bound" ref={maxRef} title="Limite máximo de zoom">0.01m</span>
      <span className="vp-zoom-current mono" ref={curRef}>50%</span>
    </div>
  );
}
