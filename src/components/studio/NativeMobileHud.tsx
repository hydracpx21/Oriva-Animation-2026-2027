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
  /** 'editor' moves the 3D scene camera; 'play' drives the active player & jump impulse. */
  mode?: 'editor' | 'play';
}

/**
 * Native Engine mobile touch HUD:
 * - Bottom-left: Analog 360° virtual joystick with top/bottom white arrows.
 * - Bottom-right: Circular Up (Subir/Pular, +Y) and Down (Descer, -Y) buttons.
 *
 * Strictly mounted on mobile/tablet devices only — never on PC, and hides automatically when external mouse/keyboard hardware is active.
 */
export function NativeMobileHud({ active, mode = 'editor' }: NativeMobileHudProps) {
  const joyRef = useRef<HTMLDivElement>(null);
  const joyPointerRef = useRef<number | null>(null);
  const upPointerRef = useRef<number | null>(null);
  const downPointerRef = useRef<number | null>(null);

  const [knob, setKnob] = useState<{ xPct: number; yPct: number; vx: number; vy: number }>({
    xPct: 0,
    yPct: 0,
    vx: 0,
    vy: 0,
  });
  const [vertDir, setVertDir] = useState<-1 | 0 | 1>(0);

  useEffect(() => {
    const resetAll = () => {
      joyPointerRef.current = null;
      upPointerRef.current = null;
      downPointerRef.current = null;
      setKnob({ xPct: 0, yPct: 0, vx: 0, vy: 0 });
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
      speedScale: mode === 'play' ? 1 : 0.9,
      smoothing: 0.58,
      targetObjectId: null,
      active: true,
    });
  };

  const updateJoystick = (clientX: number, clientY: number) => {
    const el = joyRef.current;
    if (!el || !active) return;
    const rect = el.getBoundingClientRect();
    const size = Math.min(rect.width, rect.height);
    const maxRadius = Math.max(12, size * 0.27);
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
    const filtered = applyGodotDeadzone(rawX, rawY, 0.14, 1.85);

    // Knob width is 44% of container; translate(%) is relative to knob's own box
    const knobSize = Math.max(1, size * 0.44);
    setKnob({
      xPct: (kx / knobSize) * 100,
      yPct: (ky / knobSize) * 100,
      vx: filtered.x,
      vy: filtered.y,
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
      speedScale: 0.95,
      smoothing: 0.62,
      targetObjectId: null,
      active: true,
    });
  };

  const resetJoystick = () => {
    joyPointerRef.current = null;
    setKnob({ xPct: 0, yPct: 0, vx: 0, vy: 0 });
    clearMobileControlSample(NATIVE_JOYSTICK_ID);
  };

  return (
    <div className="native-mobile-hud" aria-label="Controles touch">
      <div
        ref={joyRef}
        className="native-mobile-joy"
        role="application"
        aria-label="Joystick analógico"
        onPointerDown={(e) => {
          if (!active) return;
          e.stopPropagation();
          joyPointerRef.current = e.pointerId;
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
        <span className={`native-mobile-joy-arrow is-up${knob.vy > 0.2 ? ' is-active' : ''}`} aria-hidden="true" />
        <span className={`native-mobile-joy-arrow is-down${knob.vy < -0.2 ? ' is-active' : ''}`} aria-hidden="true" />
        <div
          className="native-mobile-joy-knob"
          style={{ transform: `translate(${knob.xPct.toFixed(2)}%, ${knob.yPct.toFixed(2)}%)` }}
          aria-hidden="true"
        />
      </div>

      <div className="native-mobile-vert">
        <button
          type="button"
          className={`native-mobile-vert-btn${vertDir === 1 ? ' is-active' : ''}`}
          aria-label="Subir"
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
          <span className="native-mobile-tri-up" aria-hidden="true" />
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
          <span className="native-mobile-tri-down" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
