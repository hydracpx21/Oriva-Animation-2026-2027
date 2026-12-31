import { useEffect, useRef } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import type { EditorRenderer } from '../../engine/render/editorRenderer';

/**
 * Compact interactive zoom progress bar showing min, current level, and max limits.
 * Appears ONLY while zooming/dragging the slider and fades out automatically after inactivity.
 */
export function ViewportZoomBar({ rendererRef }: { rendererRef: React.RefObject<EditorRenderer | null> }) {
  const barRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const curRef = useRef<HTMLSpanElement>(null);
  const minRef = useRef<HTMLSpanElement>(null);
  const maxRef = useRef<HTMLSpanElement>(null);
  const draggingRef = useRef(false);
  const lastRatioRef = useRef<number | null>(null);
  const lastLabelRef = useRef<string | null>(null);
  const hideTimerRef = useRef<number | null>(null);

  const reveal = () => {
    const bar = barRef.current;
    if (bar && !bar.classList.contains('is-visible')) {
      bar.classList.add('is-visible');
    }
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (!draggingRef.current) {
      hideTimerRef.current = window.setTimeout(() => {
        barRef.current?.classList.remove('is-visible');
        hideTimerRef.current = null;
      }, 1350);
    }
  };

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

          if (lastRatioRef.current === null) {
            lastRatioRef.current = st.ratio;
            lastLabelRef.current = st.label;
          } else {
            const changed =
              Math.abs(st.ratio - lastRatioRef.current) > 0.0015 ||
              st.label !== lastLabelRef.current;
            if (changed) {
              lastRatioRef.current = st.ratio;
              lastLabelRef.current = st.label;
              reveal();
            }
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [rendererRef]);

  const applyClientX = (clientX: number) => {
    const el = trackRef.current;
    const r = rendererRef.current;
    if (!el || !r) return;
    const rect = el.getBoundingClientRect();
    const ratio = (clientX - rect.left) / Math.max(1, rect.width);
    r.setZoomRatio(ratio);
    reveal();
  };

  return (
    <div ref={barRef} className="vp-zoom-bar" role="group" aria-label="Nível de zoom">
      <PrismIcons.Search size={11} className="vp-zoom-ico" aria-hidden="true" />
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
          reveal();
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
          reveal();
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
          reveal();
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
