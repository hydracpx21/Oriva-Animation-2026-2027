import { useEffect, useRef, useState } from 'react';
import {
  applyGodotDeadzone,
  clearAllMobileControls,
  clearMobileControlSample,
  setMobileControlSample,
} from '../../engine/input/mobileControlsState';

const NATIVE_JOYSTICK_ID = '__native_mobile_joystick__';
const NATIVE_VERTICAL_ID = '__native_mobile_vertical__';

interface NativeMobileHudProps {
  /** True when the mobile touch HUD is active. */
  active: boolean;
  /** 'editor' moves the 3D/2D scene camera; 'play' drives the active player & jump impulse. */
  mode?: 'editor' | 'play';
}

/**
 * Native Engine mobile touch HUD:
 * - Bottom-left: Modernized analog 360° virtual joystick with smooth spring return & directional arc.
 * - Bottom-right: Circular Up (Subir/Pular, +Y) and Down (Descer, -Y) buttons with crisp SVG chevrons.
 *
 * Disabled by default; enabled cleanly from Configurações -> Tela.
 */
export function NativeMobileHud({ active, mode = 'editor' }: NativeMobileHudProps) {
  const joyRef = useRef<HTMLDivElement>(null);
  const joyPointerRef = useRef<number | null>(null);
  const upPointerRef = useRef<number | null>(null);
  const downPointerRef = useRef<number | null>(null);

  const [dragging, setDragging] = useState(false);
  const [knob, setKnob] = useState<{
    xPct: number;
    yPct: number;
    vx: number;
    vy: number;
    deg: number;
    mag: number;
  }>({
    xPct: 0,
    yPct: 0,
    vx: 0,
    vy: 0,
    deg: 0,
    mag: 0,
  });
  const [vertDir, setVertDir] = useState<-1 | 0 | 1>(0);

  useEffect(() => {
    const resetAll = () => {
      joyPointerRef.current = null;
      upPointerRef.current = null;
      downPointerRef.current = null;
      setDragging(false);
      setKnob({ xPct: 0, yPct: 0, vx: 0, vy: 0, deg: 0, mag: 0 });
      setVertDir(0);
      clearAllMobileControls();
    };

    if (!active) {
      resetAll();
    }

    window.addEventListener('blur', resetAll);
    return () => {
      window.removeEventListener('blur', resetAll);
      clearMobileControlSample(NATIVE_JOYSTICK_ID);
      clearMobileControlSample(NATIVE_VERTICAL_ID);
    };
  }, [active]);

  const emitVertical = (nextDir: -1 | 0 | 1) => {
    setVertDir(nextDir);
    if (nextDir === 0 || !active) {
      clearMobileControlSample(NATIVE_VERTICAL_ID);
      return;
    }
    setMobileControlSample(NATIVE_VERTICAL_ID, {
      kind: 'vertical',
      joyX: 0,
      joyY: 0,
      axisX: 0,
      axisY: 0,
      axisZ: 0,
      vertical: nextDir,
      verticalMode: mode === 'play' ? 'jump' : 'move',
      speedScale: mode === 'play' ? 1 : 0.92,
      smoothing: 0.4,
      targetObjectId: null,
      active: true,
    });
  };

  const updateJoystick = (clientX: number, clientY: number) => {
    const el = joyRef.current;
    if (!el || !active) return;
    const rect = el.getBoundingClientRect();
    const size = Math.min(rect.width, rect.height);
    const maxRadius = Math.max(12, size * 0.28);
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(maxRadius, dist);
    const angle = Math.atan2(dy, dx);
    const kx = dist > 1e-4 ? Math.cos(angle) * clamped : 0;
    const ky = dist > 1e-4 ? Math.sin(angle) * clamped : 0;

    // Normalize (-1..1), inverting Y so pushing upward produces +1 forward
    const rawX = kx / maxRadius;
    const rawY = -ky / maxRadius;
    const filtered = applyGodotDeadzone(rawX, rawY, 0.1, 1.35);

    // Knob width is 42% of container; translate(%) is relative to knob's own box
    const knobSize = Math.max(1, size * 0.42);
    const deg = (angle * 180) / Math.PI + 90;
    setKnob({
      xPct: (kx / knobSize) * 100,
      yPct: (ky / knobSize) * 100,
      vx: filtered.x,
      vy: filtered.y,
      deg,
      mag: filtered.magnitude,
    });

    setMobileControlSample(NATIVE_JOYSTICK_ID, {
      kind: 'joystick',
      joyX: filtered.x,
      joyY: filtered.y,
      axisX: 0,
      axisY: 0,
      axisZ: 0,
      vertical: 0,
      rotateToMovement: true,
      speedScale: 0.96,
      smoothing: 0.42,
      targetObjectId: null,
      active: true,
    });
  };

  const resetJoystick = () => {
    joyPointerRef.current = null;
    setDragging(false);
    setKnob({ xPct: 0, yPct: 0, vx: 0, vy: 0, deg: 0, mag: 0 });
    clearMobileControlSample(NATIVE_JOYSTICK_ID);
  };

  return (
    <div className="native-mobile-hud" aria-label="Controles mobile na tela">
      <div
        ref={joyRef}
        className={`native-mobile-joy${dragging ? ' is-dragging' : ''}`}
        role="application"
        aria-label="Joystick analógico"
        onPointerDown={(e) => {
          if (!active) return;
          e.stopPropagation();
          joyPointerRef.current = e.pointerId;
          setDragging(true);
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* noop */ }
          updateJoystick(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (!active || joyPointerRef.current !== e.pointerId) return;
          e.stopPropagation();
          updateJoystick(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          if (joyPointerRef.current !== e.pointerId) return;
          e.stopPropagation();
          try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* noop */ }
          resetJoystick();
        }}
        onPointerCancel={(e) => {
          if (joyPointerRef.current !== e.pointerId) return;
          resetJoystick();
        }}
      >
        <div className="native-mobile-joy-ring" aria-hidden="true" />
        <div className="native-mobile-joy-track" aria-hidden="true" />
        <svg
          className="native-mobile-joy-arc"
          viewBox="0 0 100 100"
          style={{
            opacity: knob.mag > 0.04 ? Math.min(1, 0.35 + knob.mag * 0.65) : 0,
            transform: `rotate(${knob.deg.toFixed(1)}deg)`,
          }}
          aria-hidden="true"
        >
          <path
            d="M 28 14 A 42 42 0 0 1 72 14"
            fill="none"
            stroke="#35d6c8"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
        </svg>

        <svg
          className={`native-mobile-joy-chev is-up${knob.vy > 0.18 ? ' is-active' : ''}`}
          viewBox="0 0 16 10"
          aria-hidden="true"
        >
          <path d="M2.5 7.5 L8 2.2 L13.5 7.5" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <svg
          className={`native-mobile-joy-chev is-down${knob.vy < -0.18 ? ' is-active' : ''}`}
          viewBox="0 0 16 10"
          aria-hidden="true"
        >
          <path d="M2.5 2.5 L8 7.8 L13.5 2.5" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <svg
          className={`native-mobile-joy-chev is-left${knob.vx < -0.18 ? ' is-active' : ''}`}
          viewBox="0 0 10 16"
          aria-hidden="true"
        >
          <path d="M7.5 2.5 L2.2 8 L7.5 13.5" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <svg
          className={`native-mobile-joy-chev is-right${knob.vx > 0.18 ? ' is-active' : ''}`}
          viewBox="0 0 10 16"
          aria-hidden="true"
        >
          <path d="M2.5 2.5 L7.8 8 L2.5 13.5" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
        </svg>

        <div
          className={`native-mobile-joy-knob${dragging ? ' is-dragging' : ''}`}
          style={{ transform: `translate(${knob.xPct.toFixed(2)}%, ${knob.yPct.toFixed(2)}%)` }}
          aria-hidden="true"
        >
          <span className="native-mobile-joy-core" />
        </div>
      </div>

      <div className="native-mobile-vert">
        <button
          type="button"
          className={`native-mobile-vert-btn${vertDir === 1 ? ' is-active' : ''}`}
          aria-label={mode === 'play' ? 'Pular / Subir' : 'Subir'}
          onPointerDown={(e) => {
            if (!active) return;
            e.stopPropagation();
            upPointerRef.current = e.pointerId;
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* noop */ }
            emitVertical(1);
          }}
          onPointerUp={(e) => {
            if (upPointerRef.current !== e.pointerId) return;
            e.stopPropagation();
            try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* noop */ }
            upPointerRef.current = null;
            emitVertical(downPointerRef.current !== null ? -1 : 0);
          }}
          onPointerCancel={(e) => {
            if (upPointerRef.current !== e.pointerId) return;
            upPointerRef.current = null;
            emitVertical(downPointerRef.current !== null ? -1 : 0);
          }}
        >
          <svg className="native-mobile-vert-icon" viewBox="0 0 20 20" aria-hidden="true">
            <path d="M4.5 12.5 L10 6.8 L15.5 12.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        <button
          type="button"
          className={`native-mobile-vert-btn${vertDir === -1 ? ' is-active' : ''}`}
          aria-label="Descer"
          onPointerDown={(e) => {
            if (!active) return;
            e.stopPropagation();
            downPointerRef.current = e.pointerId;
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* noop */ }
            emitVertical(-1);
          }}
          onPointerUp={(e) => {
            if (downPointerRef.current !== e.pointerId) return;
            e.stopPropagation();
            try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* noop */ }
            downPointerRef.current = null;
            emitVertical(upPointerRef.current !== null ? 1 : 0);
          }}
          onPointerCancel={(e) => {
            if (downPointerRef.current !== e.pointerId) return;
            downPointerRef.current = null;
            emitVertical(upPointerRef.current !== null ? 1 : 0);
          }}
        >
          <svg className="native-mobile-vert-icon" viewBox="0 0 20 20" aria-hidden="true">
            <path d="M4.5 7.5 L10 13.2 L15.5 7.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
    </div>
  );
}
