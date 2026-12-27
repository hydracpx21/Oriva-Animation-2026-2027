import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStudio } from '../../store/studioStore';
import { usePlayMode } from '../../store/playMode';
import { engineEvents } from '../../engine/core/EventBus';
import { aspectValue, resolveCamera, resolveValidPlayCamera } from '../../engine/camera/cinematic';
import { computeAdaptiveUiFrame, UI2D_DEFAULT_VIEW } from '../../engine/scene/ui2dSync';
import { isMobileOnlyUiKind, useIsMobileDevice } from '../../lib/uiMode';
import {
  applyGodotDeadzone,
  clearMobileControlSample,
  setMobileControlSample,
} from '../../engine/input/mobileControlsState';
import type { SceneObject, Ui2DAnchorPreset, Ui2DData, Ui2DKind } from '../../types';

export const UI2D_CONTAINER_KINDS = new Set<Ui2DKind>([
  'panel', 'vbox', 'hbox', 'grid', 'center', 'margin',
]);

export const UI2D_KIND_LABELS: Record<Ui2DKind, string> = {
  label: 'Label (Texto)',
  button: 'Button (Botão)',
  progress_bar: 'ProgressBar',
  texture_rect: 'TextureRect (Imagem)',
  color_rect: 'ColorRect',
  panel: 'Panel (Painel)',
  vbox: 'VBoxContainer',
  hbox: 'HBoxContainer',
  grid: 'GridContainer',
  center: 'CenterContainer',
  margin: 'MarginContainer',
  line_edit: 'LineEdit (Campo)',
  check_box: 'CheckBox',
  slider: 'HSlider',
  mobile_joystick: 'Joystick Mobile (Direcional)',
  mobile_axis_pad: 'Controle de Eixos XYZ (Mobile)',
  mobile_vertical: 'Botões Subir / Descer (Mobile)',
};

export const UI2D_ANCHOR_LABELS: Record<Ui2DAnchorPreset, string> = {
  top_left: 'Topo Esquerda',
  top_right: 'Topo Direita',
  bottom_left: 'Base Esquerda',
  bottom_right: 'Base Direita',
  center: 'Centro',
  top_wide: 'Topo Largura Total',
  bottom_wide: 'Base Largura Total',
  full_rect: 'Tela Cheia (Full Rect)',
  custom: 'Manual',
};

function anchorStyle(d: Ui2DData): React.CSSProperties {
  const x = d.offsetX ?? 0;
  const y = d.offsetY ?? 0;
  const w = Math.max(16, d.width ?? 160);
  const h = Math.max(16, d.height ?? 40);
  switch (d.anchor) {
    case 'top_right':
      return { right: x, top: y, width: w, height: h };
    case 'bottom_left':
      return { left: x, bottom: y, width: w, height: h };
    case 'bottom_right':
      return { right: x, bottom: y, width: w, height: h };
    case 'center':
      return {
        left: '50%',
        top: '50%',
        width: w,
        height: h,
        transform: `translate(calc(-50% + ${x}px), calc(-50% + ${y}px))`,
      };
    case 'top_wide':
      return { left: x, right: x, top: y, height: h };
    case 'bottom_wide':
      return { left: x, right: x, bottom: y, height: h };
    case 'full_rect':
      return { left: x, top: y, right: x, bottom: y };
    case 'top_left':
    case 'custom':
    default:
      return { left: x, top: y, width: w, height: h };
  }
}

function cssAlign(v?: Ui2DData['alignItems']): React.CSSProperties['alignItems'] {
  if (v === 'start') return 'flex-start';
  if (v === 'end') return 'flex-end';
  return v ?? 'stretch';
}

function cssJustify(v?: Ui2DData['justifyContent']): React.CSSProperties['justifyContent'] {
  if (v === 'start') return 'flex-start';
  if (v === 'end') return 'flex-end';
  if (v === 'between') return 'space-between';
  return v ?? 'flex-start';
}

function containerLayoutStyle(d: Ui2DData): React.CSSProperties {
  const gap = Math.max(0, d.separation ?? 8);
  const pad = Math.max(0, d.padding ?? 8);
  switch (d.kind) {
    case 'vbox':
      return {
        display: 'flex',
        flexDirection: 'column',
        gap,
        padding: pad,
        alignItems: cssAlign(d.alignItems),
        justifyContent: cssJustify(d.justifyContent),
        overflow: 'hidden',
      };
    case 'hbox':
      return {
        display: 'flex',
        flexDirection: 'row',
        gap,
        padding: pad,
        alignItems: cssAlign(d.alignItems ?? 'center'),
        justifyContent: cssJustify(d.justifyContent),
        overflow: 'hidden',
      };
    case 'grid':
      return {
        display: 'grid',
        gridTemplateColumns: `repeat(${Math.max(1, Math.round(d.columns ?? 2))}, minmax(0, 1fr))`,
        gap,
        padding: pad,
        overflow: 'hidden',
      };
    case 'center':
      return {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: pad,
        overflow: 'hidden',
      };
    case 'margin':
      return {
        display: 'flex',
        flexDirection: 'column',
        padding: pad,
        overflow: 'hidden',
      };
    case 'panel':
      return {
        position: 'relative',
        padding: pad,
        overflow: 'hidden',
      };
    default:
      return {};
  }
}

function MobileJoystickWidget({
  obj,
  data,
  isPlaying,
}: {
  obj: SceneObject;
  data: Ui2DData;
  isPlaying: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const pointerIdRef = useRef<number | null>(null);
  const [knobOffset, setKnobOffset] = useState<{ x: number; y: number; vx: number; vy: number }>({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
  });

  useEffect(() => {
    if (!isPlaying) {
      pointerIdRef.current = null;
      setKnobOffset({ x: 0, y: 0, vx: 0, vy: 0 });
      clearMobileControlSample(obj.id);
    }
    return () => {
      clearMobileControlSample(obj.id);
    };
  }, [isPlaying, obj.id]);

  const knobScale = Math.max(0.24, Math.min(0.68, data.knobScale ?? 0.44));
  const deadzone = data.deadzone ?? 0.12;
  const sensitivity = data.sensitivity ?? 1;
  const smoothing = data.smoothing ?? 0.18;
  const showArrows = data.showDirectionArrows !== false;

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = rootRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const maxRadius = Math.max(12, Math.min(rect.width, rect.height) * 0.5 * (1 - knobScale * 0.68));
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(maxRadius, dist);
    const angle = Math.atan2(dy, dx);
    const kx = dist > 1e-4 ? Math.cos(angle) * clampedDist : 0;
    const ky = dist > 1e-4 ? Math.sin(angle) * clampedDist : 0;

    // Raw normalized coordinates (-1..1), Y inverted so pushing up gives +1 forward/up
    const rawX = kx / maxRadius;
    const rawY = -ky / maxRadius;
    const filtered = applyGodotDeadzone(rawX, rawY, deadzone);

    setKnobOffset({
      x: (kx / Math.max(1, rect.width)) * 100,
      y: (ky / Math.max(1, rect.height)) * 100,
      vx: filtered.x,
      vy: filtered.y,
    });

    setMobileControlSample(obj.id, {
      kind: 'joystick',
      joyX: filtered.x,
      joyY: filtered.y,
      axisX: 0,
      axisY: 0,
      axisZ: 0,
      vertical: 0,
      rotateToMovement: data.rotateToMovement !== false,
      speedScale: sensitivity,
      smoothing,
      targetObjectId: data.targetObjectId ?? null,
      active: true,
    });
  };

  const resetStick = () => {
    pointerIdRef.current = null;
    setKnobOffset({ x: 0, y: 0, vx: 0, vy: 0 });
    clearMobileControlSample(obj.id);
  };

  const knobPct = Math.round(knobScale * 100);

  return (
    <div
      ref={rootRef}
      className="ui2d-joystick"
      style={{
        backgroundColor: data.bgColor ?? 'rgba(22, 24, 30, 0.88)',
        pointerEvents: isPlaying ? 'auto' : 'none',
      }}
      onPointerDown={(e) => {
        if (!isPlaying) return;
        e.stopPropagation();
        pointerIdRef.current = e.pointerId;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* noop */ }
        updateFromPointer(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (!isPlaying || pointerIdRef.current !== e.pointerId) return;
        e.stopPropagation();
        updateFromPointer(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        if (!isPlaying || pointerIdRef.current !== e.pointerId) return;
        e.stopPropagation();
        try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* noop */ }
        resetStick();
      }}
      onPointerCancel={(e) => {
        if (!isPlaying || pointerIdRef.current !== e.pointerId) return;
        resetStick();
      }}
    >
      <div
        className="ui2d-joystick-inner-ring"
        style={{ borderColor: data.borderColor ?? 'rgba(255,255,255,0.9)' }}
      />
      {showArrows && (
        <>
          <div className={`ui2d-joystick-arrow is-up${knobOffset.vy > 0.25 ? ' is-active' : ''}`} />
          <div className={`ui2d-joystick-arrow is-down${knobOffset.vy < -0.25 ? ' is-active' : ''}`} />
          <div className={`ui2d-joystick-arrow is-left${knobOffset.vx < -0.25 ? ' is-active' : ''}`} />
          <div className={`ui2d-joystick-arrow is-right${knobOffset.vx > 0.25 ? ' is-active' : ''}`} />
        </>
      )}
      <div
        className="ui2d-joystick-knob"
        style={{
          width: `${knobPct}%`,
          height: `${knobPct}%`,
          backgroundColor: data.knobColor ?? '#4a4e57',
          transform: `translate(${knobOffset.x * 2.2}%, ${knobOffset.y * 2.2}%)`,
        }}
      />
    </div>
  );
}

function MobileVerticalWidget({
  obj,
  data,
  isPlaying,
}: {
  obj: SceneObject;
  data: Ui2DData;
  isPlaying: boolean;
}) {
  const [dir, setDir] = useState<-1 | 0 | 1>(0);
  const activePointerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isPlaying) {
      activePointerRef.current = null;
      setDir(0);
      clearMobileControlSample(obj.id);
    }
    return () => {
      clearMobileControlSample(obj.id);
    };
  }, [isPlaying, obj.id]);

  const triggerDir = (nextDir: -1 | 0 | 1) => {
    setDir(nextDir);
    if (nextDir === 0) {
      clearMobileControlSample(obj.id);
      return;
    }
    setMobileControlSample(obj.id, {
      kind: 'vertical',
      joyX: 0,
      joyY: 0,
      axisX: 0,
      axisY: 0,
      axisZ: 0,
      vertical: nextDir,
      verticalMode: data.verticalMode ?? 'move',
      speedScale: data.sensitivity ?? 1,
      smoothing: data.smoothing ?? 0.16,
      targetObjectId: data.targetObjectId ?? null,
      active: true,
    });
  };

  return (
    <div
      className="ui2d-vertical-pad"
      style={{ pointerEvents: isPlaying ? 'auto' : 'none' }}
    >
      <button
        type="button"
        aria-label="Subir"
        className={`ui2d-vertical-btn${dir === 1 ? ' is-active' : ''}`}
        style={{ backgroundColor: data.bgColor ?? 'rgba(24, 26, 32, 0.9)' }}
        onPointerDown={(e) => {
          if (!isPlaying) return;
          e.stopPropagation();
          activePointerRef.current = e.pointerId;
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* noop */ }
          triggerDir(1);
        }}
        onPointerUp={(e) => {
          if (!isPlaying || activePointerRef.current !== e.pointerId) return;
          e.stopPropagation();
          activePointerRef.current = null;
          triggerDir(0);
        }}
        onPointerCancel={() => {
          activePointerRef.current = null;
          triggerDir(0);
        }}
      >
        <span className="ui2d-vertical-tri-up" />
      </button>

      <button
        type="button"
        aria-label="Descer"
        className={`ui2d-vertical-btn${dir === -1 ? ' is-active' : ''}`}
        style={{ backgroundColor: data.bgColor ?? 'rgba(24, 26, 32, 0.9)' }}
        onPointerDown={(e) => {
          if (!isPlaying) return;
          e.stopPropagation();
          activePointerRef.current = e.pointerId;
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* noop */ }
          triggerDir(-1);
        }}
        onPointerUp={(e) => {
          if (!isPlaying || activePointerRef.current !== e.pointerId) return;
          e.stopPropagation();
          activePointerRef.current = null;
          triggerDir(0);
        }}
        onPointerCancel={() => {
          activePointerRef.current = null;
          triggerDir(0);
        }}
      >
        <span className="ui2d-vertical-tri-down" />
      </button>
    </div>
  );
}

type AxisPoleKey = '+x' | '-x' | '+y' | '-y' | '+z' | '-z' | 'free';

const AXIS_POLES: Array<{
  key: Exclude<AxisPoleKey, 'free'>;
  x: number;
  y: number;
  color: string;
  stroke: string;
  label?: string;
  vec: [number, number, number];
}> = [
  { key: '+y', x: 50, y: 17, color: '#84cc16', stroke: '#a3e635', label: 'Y', vec: [0, 1, 0] },
  { key: '-y', x: 50, y: 83, color: 'rgba(101, 163, 13, 0.56)', stroke: '#84cc16', vec: [0, -1, 0] },
  { key: '+x', x: 80, y: 63, color: '#ef4444', stroke: '#f87171', label: 'X', vec: [1, 0, 0] },
  { key: '-x', x: 20, y: 37, color: 'rgba(185, 28, 28, 0.56)', stroke: '#ef4444', vec: [-1, 0, 0] },
  { key: '+z', x: 20, y: 63, color: '#3b82f6', stroke: '#60a5fa', label: 'Z', vec: [0, 0, 1] },
  { key: '-z', x: 80, y: 37, color: 'rgba(37, 99, 235, 0.56)', stroke: '#3b82f6', vec: [0, 0, -1] },
];

function MobileAxisPadWidget({
  obj,
  data,
  isPlaying,
}: {
  obj: SceneObject;
  data: Ui2DData;
  isPlaying: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const pointerIdRef = useRef<number | null>(null);
  const activePoleRef = useRef<AxisPoleKey>('free');
  const [activePole, setActivePole] = useState<AxisPoleKey | null>(null);
  const [puckPos, setPuckPos] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!isPlaying) {
      pointerIdRef.current = null;
      setActivePole(null);
      setPuckPos(null);
      clearMobileControlSample(obj.id);
    }
    return () => {
      clearMobileControlSample(obj.id);
    };
  }, [isPlaying, obj.id]);

  const deadzone = data.deadzone ?? 0.1;
  const sensitivity = data.sensitivity ?? 1;
  const smoothing = data.smoothing ?? 0.18;
  const invertY = Boolean(data.invertY);
  const invertZ = Boolean(data.invertZ);

  const emitVector = (ax: number, ay: number, az: number) => {
    const sy = invertY ? -ay : ay;
    const sz = invertZ ? -az : az;
    setMobileControlSample(obj.id, {
      kind: 'axis_pad',
      joyX: 0,
      joyY: 0,
      axisX: ax,
      axisY: sy,
      axisZ: sz,
      vertical: 0,
      axisSpace: data.axisSpace ?? 'world',
      rotateToMovement: Boolean(data.rotateToMovement),
      speedScale: sensitivity,
      smoothing,
      targetObjectId: data.targetObjectId ?? null,
      active: true,
    });
  };

  const handlePointer = (clientX: number, clientY: number, isDown: boolean) => {
    const el = rootRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = ((clientX - rect.left) / Math.max(1, rect.width)) * 100;
    const ny = ((clientY - rect.top) / Math.max(1, rect.height)) * 100;

    if (isDown) {
      let bestPole: AxisPoleKey = 'free';
      let bestDist = 17;
      for (const p of AXIS_POLES) {
        const d = Math.hypot(nx - p.x, ny - p.y);
        if (d < bestDist) {
          bestDist = d;
          bestPole = p.key;
        }
      }
      activePoleRef.current = bestPole;
    }

    const mode = activePoleRef.current;
    if (mode !== 'free') {
      const pole = AXIS_POLES.find((p) => p.key === mode)!;
      setActivePole(mode);
      setPuckPos({ x: pole.x, y: pole.y });
      emitVector(pole.vec[0], pole.vec[1], pole.vec[2]);
      return;
    }

    // Smooth free-drag projection from center (50, 50)
    const rawX = Math.max(-1, Math.min(1, (nx - 50) / 36));
    const rawY = Math.max(-1, Math.min(1, -(ny - 50) / 36));
    const dz = applyGodotDeadzone(rawX, rawY, deadzone);

    // Map drag direction to dominant 3D axis component(s) cleanly
    const ax = dz.x;
    let ay = 0;
    let az = 0;
    if (Math.abs(dz.y) > Math.abs(dz.x) * 0.45) {
      ay = dz.y;
    } else {
      // Diagonal left-down / right-up contributes Z depth smoothly
      az = (-dz.x * 0.35 + -dz.y * 0.65);
    }
    const maxMag = Math.max(1, Math.hypot(ax, ay, az));
    setActivePole('free');
    setPuckPos({ x: Math.max(14, Math.min(86, nx)), y: Math.max(14, Math.min(86, ny)) });
    emitVector(ax / maxMag, ay / maxMag, az / maxMag);
  };

  const resetPad = () => {
    pointerIdRef.current = null;
    activePoleRef.current = 'free';
    setActivePole(null);
    setPuckPos(null);
    clearMobileControlSample(obj.id);
  };

  return (
    <div
      ref={rootRef}
      className="ui2d-axis-pad"
      style={{ pointerEvents: isPlaying ? 'auto' : 'none' }}
      onPointerDown={(e) => {
        if (!isPlaying) return;
        e.stopPropagation();
        pointerIdRef.current = e.pointerId;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* noop */ }
        handlePointer(e.clientX, e.clientY, true);
      }}
      onPointerMove={(e) => {
        if (!isPlaying || pointerIdRef.current !== e.pointerId) return;
        e.stopPropagation();
        handlePointer(e.clientX, e.clientY, false);
      }}
      onPointerUp={(e) => {
        if (!isPlaying || pointerIdRef.current !== e.pointerId) return;
        e.stopPropagation();
        try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* noop */ }
        resetPad();
      }}
      onPointerCancel={() => {
        resetPad();
      }}
    >
      <svg viewBox="0 0 100 100" className="ui2d-axis-svg" aria-hidden="true">
        {/* Negative muted orbs (behind stems, Godot 4 style) */}
        {AXIS_POLES.filter((p) => !p.label).map((p) => {
          const active = activePole === p.key;
          return (
            <circle
              key={p.key}
              cx={p.x}
              cy={p.y}
              r={active ? 11.5 : 9.5}
              fill={p.color}
              stroke={p.stroke}
              strokeWidth={active ? 2.4 : 1.6}
            />
          );
        })}

        {/* Axis stems from center (50, 50) to positive X, Y, Z orbs */}
        <line x1="50" y1="50" x2="50" y2="17" stroke="#84cc16" strokeWidth="3.2" strokeLinecap="round" />
        <line x1="50" y1="50" x2="80" y2="63" stroke="#ef4444" strokeWidth="3.2" strokeLinecap="round" />
        <line x1="50" y1="50" x2="20" y2="63" stroke="#3b82f6" strokeWidth="3.2" strokeLinecap="round" />

        {/* Center pivot */}
        <circle cx="50" cy="50" r="3" fill="rgba(241, 245, 249, 0.85)" />

        {/* Active drag indicator */}
        {puckPos && activePole === 'free' && (
          <circle
            cx={puckPos.x}
            cy={puckPos.y}
            r="6"
            fill="rgba(255, 255, 255, 0.45)"
            stroke="#ffffff"
            strokeWidth="1.5"
          />
        )}

        {/* Positive X, Y, Z orbs */}
        {AXIS_POLES.filter((p) => Boolean(p.label)).map((p) => {
          const active = activePole === p.key;
          return (
            <g key={p.key}>
              <circle
                cx={p.x}
                cy={p.y}
                r={active ? 12.2 : 10.5}
                fill={p.color}
                stroke={active ? '#ffffff' : p.stroke}
                strokeWidth={active ? 2.2 : 1}
              />
              <text
                x={p.x}
                y={p.y + 0.8}
                textAnchor="middle"
                dominantBaseline="central"
                fill="#0b0f17"
                fontSize="11.5"
                fontWeight="700"
                style={{ pointerEvents: 'none', userSelect: 'none' }}
              >
                {p.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function Ui2DOverlay() {
  const isMobileDevice = useIsMobileDevice();
  const project = useStudio((s) => s.project);
  const selection = useStudio((s) => s.selection);
  const cameraView = useStudio((s) => s.cameraView);
  const setSelection = useStudio((s) => s.setSelection);
  const updateUi2D = useStudio((s) => s.updateUi2D);
  const playStatus = usePlayMode((s) => s.status);
  const ui2dOverrides = usePlayMode((s) => s.ui2dOverrides);
  const setUi2DOverride = usePlayMode((s) => s.setUi2DOverride);
  const isPlaying = playStatus !== 'stopped';
  const layerRef = useRef<HTMLDivElement>(null);
  const [layerSize, setLayerSize] = useState({ w: UI2D_DEFAULT_VIEW.width, h: UI2D_DEFAULT_VIEW.height });
  const dragRef = useRef<{
    id: string;
    mode: 'move' | 'resize';
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    anchor: Ui2DAnchorPreset;
  } | null>(null);

  useEffect(() => {
    const el = layerRef.current;
    if (!el) return;
    const updateSize = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        setLayerSize({ w: el.clientWidth, h: el.clientHeight });
      }
    };
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    updateSize();
    return () => ro.disconnect();
  }, []);

  const aspectRatio = useMemo(() => {
    if (!project) return null;
    if (!isPlaying && !cameraView) return null;
    const camObj = resolveValidPlayCamera(project, project.activeCameraId);
    if (!camObj?.camera) return null;
    return aspectValue(resolveCamera(camObj.camera).aspect);
  }, [project, isPlaying, cameraView]);

  const frame = useMemo(
    () => computeAdaptiveUiFrame(layerSize.w, layerSize.h, aspectRatio),
    [layerSize.w, layerSize.h, aspectRatio],
  );

  const uiNodes = useMemo(() => {
    if (!project) return [] as SceneObject[];
    const colVis = new Map(project.collections.map((c) => [c.id, c.visible]));
    return project.objects.filter((o) => {
      if (!o.ui2d) return false;
      if (isMobileOnlyUiKind(o.ui2d.kind) && !isMobileDevice) return false;
      if (!(colVis.get(o.collectionId) ?? true)) return false;
      const ov = isPlaying ? ui2dOverrides[o.id] : undefined;
      return ov?.visible !== undefined ? ov.visible : o.visible;
    });
  }, [project, isPlaying, ui2dOverrides, isMobileDevice]);

  const byParent = useMemo(() => {
    const map = new Map<string, SceneObject[]>();
    const idSet = new Set(uiNodes.map((n) => n.id));
    for (const obj of uiNodes) {
      const parentKey = obj.parentId && idSet.has(obj.parentId) ? obj.parentId : '__root__';
      const list = map.get(parentKey) ?? [];
      list.push(obj);
      map.set(parentKey, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => (a.ui2d?.zIndex ?? 0) - (b.ui2d?.zIndex ?? 0));
    }
    return map;
  }, [uiNodes]);

  if (!project) return null;
  if (isPlaying && !resolveValidPlayCamera(project, project.activeCameraId)) return null;
  if (uiNodes.length === 0) return null;

  const beginDrag = (
    e: React.PointerEvent,
    obj: SceneObject,
    mode: 'move' | 'resize',
  ) => {
    if (isPlaying || !obj.ui2d || obj.locked) return;
    e.stopPropagation();
    setSelection([obj.id]);
    const d = obj.ui2d;
    dragRef.current = {
      id: obj.id,
      mode,
      startX: e.clientX,
      startY: e.clientY,
      origX: d.offsetX ?? 0,
      origY: d.offsetY ?? 0,
      origW: d.width ?? 160,
      origH: d.height ?? 40,
      anchor: d.anchor,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onDragMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    e.stopPropagation();
    const s = Math.max(0.2, frame.scale);
    const dx = (e.clientX - drag.startX) / s;
    const dy = (e.clientY - drag.startY) / s;
    if (drag.mode === 'resize') {
      updateUi2D(drag.id, {
        width: Math.max(24, Math.round(drag.origW + dx)),
        height: Math.max(20, Math.round(drag.origH + dy)),
      }, true);
    } else {
      const nextX = drag.anchor === 'top_right' || drag.anchor === 'bottom_right'
        ? drag.origX - dx
        : drag.origX + dx;
      const nextY = drag.anchor === 'bottom_left' || drag.anchor === 'bottom_right'
        ? drag.origY - dy
        : drag.origY + dy;
      updateUi2D(drag.id, { offsetX: Math.round(nextX), offsetY: Math.round(nextY) }, true);
    }
  };

  const endDrag = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* noop */ }
  };

  const renderNode = (obj: SceneObject, inContainer: boolean, parentKind?: Ui2DKind): React.ReactNode => {
    const ov = isPlaying ? ui2dOverrides[obj.id] : undefined;
    const d: Ui2DData = ov
      ? {
          ...obj.ui2d!,
          ...(ov.text !== undefined ? { text: ov.text } : {}),
          ...(ov.value !== undefined ? { value: ov.value } : {}),
          ...(ov.checked !== undefined ? { checked: ov.checked } : {}),
          ...(ov.bgColor !== undefined ? { bgColor: ov.bgColor } : {}),
          ...(ov.fillColor !== undefined ? { fillColor: ov.fillColor } : {}),
          ...(ov.textColor !== undefined ? { textColor: ov.textColor } : {}),
          ...(ov.opacity !== undefined ? { opacity: ov.opacity } : {}),
        }
      : obj.ui2d!;
    const isSelected = !isPlaying && selection.objectIds.includes(obj.id);
    const isContainer = UI2D_CONTAINER_KINDS.has(d.kind);
    const isFlexOrGridChild = inContainer && parentKind !== 'panel';
    const children = byParent.get(obj.id) ?? [];
    const isInteractivePlayWidget =
      d.kind === 'button' ||
      d.kind === 'line_edit' ||
      d.kind === 'check_box' ||
      d.kind === 'slider' ||
      isMobileOnlyUiKind(d.kind);

    const borderWidth = d.borderWidth ?? 0;
    const baseAnchor = isFlexOrGridChild
      ? {
          minWidth: Math.min(d.width ?? 120, 48),
          minHeight: Math.min(d.height ?? 32, 24),
          width: parentKind === 'grid' || parentKind === 'vbox' ? '100%' : d.width,
          height: d.height,
          flexShrink: 0,
        }
      : {
          position: 'absolute' as const,
          ...anchorStyle(d),
        };
    const rzDeg = -((obj.transform.rotation?.[2] ?? 0) * 180) / Math.PI;
    const sx = obj.transform.scale?.[0] ?? 1;
    const sy = obj.transform.scale?.[1] ?? 1;
    const hasRotOrScale = Math.abs(rzDeg) > 0.05 || Math.abs(sx - 1) > 0.002 || Math.abs(sy - 1) > 0.002;
    const baseTransform = 'transform' in baseAnchor && typeof baseAnchor.transform === 'string' ? baseAnchor.transform : '';
    const combinedTransform = [
      baseTransform,
      hasRotOrScale ? `rotate(${rzDeg.toFixed(2)}deg) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})` : '',
    ].filter(Boolean).join(' ');

    const style: React.CSSProperties = {
      ...baseAnchor,
      ...(combinedTransform ? { transform: combinedTransform, transformOrigin: 'center center' } : {}),
      zIndex: d.zIndex ?? 1,
      opacity: d.opacity ?? 1,
      backgroundColor: d.bgColor ?? 'transparent',
      borderStyle: borderWidth > 0 ? 'solid' : 'none',
      borderWidth,
      borderColor: d.borderColor ?? 'transparent',
      borderRadius: d.borderRadius ?? 0,
      color: d.textColor ?? '#f1f5f9',
      fontSize: d.fontSize ?? 14,
      fontWeight: d.fontWeight ?? 500,
      pointerEvents: isPlaying ? (isInteractivePlayWidget ? 'auto' : 'none') : 'auto',
      ...(isContainer ? containerLayoutStyle(d) : {}),
    };

    const tex = d.textureId ? project.textures.find((t) => t.id === d.textureId) : undefined;
    const min = d.min ?? 0;
    const max = d.max ?? 100;
    const val = d.value ?? 0;
    const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;

    return (
      <div
        key={obj.id}
        className={[
          'ui2d-node',
          !isFlexOrGridChild ? 'is-root' : '',
          isPlaying ? 'is-playing' : 'is-editor',
          isSelected ? 'is-selected' : '',
        ].filter(Boolean).join(' ')}
        style={style}
        onPointerDown={(e) => beginDrag(e, obj, 'move')}
        onPointerMove={onDragMove}
        onPointerUp={endDrag}
        onClick={(e) => {
          if (!isPlaying) e.stopPropagation();
        }}
      >
        {isSelected && <div className="ui2d-node-badge">{obj.name} · {d.kind}</div>}

        {d.kind === 'label' && (
          <div
            className="ui2d-label"
            style={{
              justifyContent:
                d.textAlign === 'center' ? 'center' : d.textAlign === 'right' ? 'flex-end' : 'flex-start',
              textAlign: d.textAlign ?? 'left',
            }}
          >
            {d.text ?? 'Texto'}
          </div>
        )}

        {d.kind === 'button' && (
          <button
            type="button"
            className="ui2d-btn"
            style={{ pointerEvents: isPlaying ? 'auto' : 'none' }}
            onPointerDown={(e) => {
              if (isPlaying) e.stopPropagation();
            }}
            onClick={(e) => {
              if (!isPlaying) return;
              e.stopPropagation();
              engineEvents.emit('custom', {
                name: `ui:${obj.name}:pressed`,
                payload: { id: obj.id, name: obj.name, text: d.text },
              });
              engineEvents.emit('custom', {
                name: '__ui_button_pressed__',
                payload: { id: obj.id, name: obj.name, text: d.text },
              });
            }}
          >
            {d.text ?? 'Botão'}
          </button>
        )}

        {d.kind === 'progress_bar' && (
          <div className="ui2d-progress">
            <div
              className="ui2d-progress-fill"
              style={{ width: `${pct}%`, backgroundColor: d.fillColor ?? '#22c55e' }}
            />
            {d.showPercentage !== false && (
              <span className="ui2d-progress-label">{Math.round(pct)}%</span>
            )}
          </div>
        )}

        {d.kind === 'texture_rect' && (
          tex ? (
            <img
              src={tex.dataUrl}
              alt={obj.name}
              draggable={false}
              style={{
                width: '100%',
                height: '100%',
                display: 'block',
                objectFit: d.objectFit ?? 'contain',
              }}
            />
          ) : (
            <div className="ui2d-texture-empty">Selecione uma textura</div>
          )
        )}

        {d.kind === 'line_edit' && (
          <input
            type="text"
            className="ui2d-line-edit"
            style={{ padding: `0 ${d.padding ?? 10}px`, pointerEvents: isPlaying ? 'auto' : 'none' }}
            value={d.text ?? ''}
            placeholder={d.placeholder ?? 'Digite aqui...'}
            onPointerDown={(e) => {
              if (isPlaying) e.stopPropagation();
            }}
            onChange={(e) => {
              if (isPlaying) {
                setUi2DOverride(obj.id, { text: e.target.value });
                engineEvents.emit('custom', {
                  name: `ui:${obj.name}:changed`,
                  payload: { id: obj.id, name: obj.name, text: e.target.value },
                });
              } else {
                updateUi2D(obj.id, { text: e.target.value }, true);
              }
            }}
          />
        )}

        {d.kind === 'check_box' && (
          <div
            className="ui2d-checkbox"
            onPointerDown={(e) => {
              if (isPlaying) e.stopPropagation();
            }}
            onClick={(e) => {
              if (!isPlaying) return;
              e.stopPropagation();
              const next = !d.checked;
              setUi2DOverride(obj.id, { checked: next });
              engineEvents.emit('custom', {
                name: `ui:${obj.name}:toggled`,
                payload: { id: obj.id, name: obj.name, checked: next },
              });
            }}
          >
            <span
              className="ui2d-checkbox-box"
              style={{
                backgroundColor: d.checked ? (d.fillColor ?? '#6366f1') : 'rgba(15,23,42,0.75)',
                borderColor: d.checked ? (d.fillColor ?? '#6366f1') : '#64748b',
              }}
            >
              {d.checked ? '✓' : ''}
            </span>
            <span>{d.text ?? 'Ativado'}</span>
          </div>
        )}

        {d.kind === 'slider' && (
          <div className="ui2d-slider">
            <input
              type="range"
              min={min}
              max={max}
              value={val}
              style={{ accentColor: d.fillColor ?? '#6366f1', pointerEvents: isPlaying ? 'auto' : 'none' }}
              onPointerDown={(e) => {
                if (isPlaying) e.stopPropagation();
              }}
              onChange={(e) => {
                const next = Number(e.target.value);
                if (isPlaying) {
                  setUi2DOverride(obj.id, { value: next });
                  engineEvents.emit('custom', {
                    name: `ui:${obj.name}:changed`,
                    payload: { id: obj.id, name: obj.name, value: next },
                  });
                } else {
                  updateUi2D(obj.id, { value: next }, true);
                }
              }}
            />
          </div>
        )}

        {d.kind === 'mobile_joystick' && (
          <MobileJoystickWidget obj={obj} data={d} isPlaying={isPlaying} />
        )}

        {d.kind === 'mobile_vertical' && (
          <MobileVerticalWidget obj={obj} data={d} isPlaying={isPlaying} />
        )}

        {d.kind === 'mobile_axis_pad' && (
          <MobileAxisPadWidget obj={obj} data={d} isPlaying={isPlaying} />
        )}

        {isContainer && (
          children.length > 0
            ? children.map((child) => renderNode(child, true, d.kind))
            : !isPlaying && <div className="ui2d-container-hint">{UI2D_KIND_LABELS[d.kind]} (arraste filhos no Outliner)</div>
        )}

        {isSelected && !isPlaying && d.anchor !== 'full_rect' && (
          <div
            className="ui2d-resize-handle"
            onPointerDown={(e) => beginDrag(e, obj, 'resize')}
            onPointerMove={onDragMove}
            onPointerUp={endDrag}
          />
        )}
      </div>
    );
  };

  const roots = byParent.get('__root__') ?? [];
  return (
    <div ref={layerRef} className={`ui2d-layer${isPlaying ? ' is-playing' : ''}`}>
      <div
        className="ui2d-stage"
        style={{
          left: frame.left,
          top: frame.top,
          width: frame.logicalWidth,
          height: frame.logicalHeight,
          transform: `scale(${frame.scale})`,
          transformOrigin: 'top left',
        }}
      >
        {roots.map((obj) => renderNode(obj, false))}
      </div>
    </div>
  );
}
