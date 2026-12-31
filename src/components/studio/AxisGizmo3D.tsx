import { useEffect, useRef, useState, type RefObject } from 'react';
import * as THREE from 'three';
import type { AxisGizmoDirection, EditorRenderer } from '../../engine/render/editorRenderer';
import { usePlatformInput } from '../../lib/uiMode';

interface AxisGizmo3DProps {
  rendererRef: RefObject<EditorRenderer | null>;
  cameraView: boolean;
  orbitLocked: boolean;
  onExitCameraView: () => void;
}

interface AxisDef {
  id: AxisGizmoDirection;
  label: string;
  title: string;
  dir: [number, number, number];
  positive: boolean;
  color: string;
  hoverColor: string;
  darkColor: string;
  textColor: string;
}

const AXES: readonly AxisDef[] = [
  {
    id: 'px',
    label: 'X',
    title: 'Vista Direita (+X)',
    dir: [1, 0, 0],
    positive: true,
    color: '#ef4d61',
    hoverColor: '#ff7083',
    darkColor: '#8d2a38',
    textColor: '#1a0a0d',
  },
  {
    id: 'nx',
    label: '-X',
    title: 'Vista Esquerda (-X)',
    dir: [-1, 0, 0],
    positive: false,
    color: '#ef4d61',
    hoverColor: '#ff7083',
    darkColor: '#4e1e26',
    textColor: '#ffdce1',
  },
  {
    id: 'py',
    label: 'Y',
    title: 'Vista Superior (+Y)',
    dir: [0, 1, 0],
    positive: true,
    color: '#80cf3c',
    hoverColor: '#9ee85c',
    darkColor: '#477420',
    textColor: '#121d08',
  },
  {
    id: 'ny',
    label: '-Y',
    title: 'Vista Inferior (-Y)',
    dir: [0, -1, 0],
    positive: false,
    color: '#80cf3c',
    hoverColor: '#9ee85c',
    darkColor: '#2c4617',
    textColor: '#e4f8d2',
  },
  {
    id: 'pz',
    label: 'Z',
    title: 'Vista Frontal (+Z)',
    dir: [0, 0, 1],
    positive: true,
    color: '#4690f7',
    hoverColor: '#6eacff',
    darkColor: '#234c88',
    textColor: '#071426',
  },
  {
    id: 'nz',
    label: '-Z',
    title: 'Vista Traseira (-Z)',
    dir: [0, 0, -1],
    positive: false,
    color: '#4690f7',
    hoverColor: '#6eacff',
    darkColor: '#172e50',
    textColor: '#d9e9ff',
  },
];

interface ProjectedAxis {
  axis: AxisDef;
  sx: number;
  sy: number;
  depth: number;
  radius: number;
}

const LOGICAL_SIZE = 92;
const CENTER = LOGICAL_SIZE / 2;
const ARM_LENGTH = 30;
const DISC_RADIUS = 41;
const POS_RADIUS = 9.5;
const NEG_RADIUS = 6.5;
const DRAG_THRESHOLD_MOUSE = 4;
const DRAG_THRESHOLD_TOUCH = 7;

export function AxisGizmo3D({
  rendererRef,
  cameraView,
  orbitLocked,
  onExitCameraView,
}: AxisGizmo3DProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hoverAxisRef = useRef<AxisGizmoDirection | null>(null);
  const widgetHoveredRef = useRef(false);
  const draggingRef = useRef(false);
  const dragStateRef = useRef<{
    pointerId: number;
    pointerType: string;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
    hitAxis: AxisGizmoDirection | null;
  } | null>(null);
  const projectedRef = useRef<ProjectedAxis[]>([]);
  const cameraViewRef = useRef(cameraView);
  const orbitLockedRef = useRef(orbitLocked);
  const onExitCamRef = useRef(onExitCameraView);
  const { showMouseCommands: showMouse } = usePlatformInput();
  const idleTooltip = showMouse
    ? 'Arraste para orbitar · clique em X/Y/Z para alinhar'
    : 'Arraste para orbitar · toque em X/Y/Z para alinhar';
  const [tooltip, setTooltip] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [hoverAxis, setHoverAxis] = useState<AxisGizmoDirection | null>(null);

  cameraViewRef.current = cameraView;
  orbitLockedRef.current = orbitLocked;
  onExitCamRef.current = onExitCameraView;

  const pickAxisAt = (clientX: number, clientY: number): AxisGizmoDirection | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const scaleX = LOGICAL_SIZE / rect.width;
    const scaleY = LOGICAL_SIZE / rect.height;
    const lx = (clientX - rect.left) * scaleX;
    const ly = (clientY - rect.top) * scaleY;

    const list = projectedRef.current;
    // Check front-to-back (highest depth first) so the visibly foreground cap wins
    for (let i = list.length - 1; i >= 0; i--) {
      const item = list[i];
      const hitRadius = item.radius + 4;
      const dx = lx - item.sx;
      const dy = ly - item.sy;
      if (dx * dx + dy * dy <= hitRadius * hitRadius) {
        return item.axis.id;
      }
    }
    return null;
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(LOGICAL_SIZE * dpr);
    canvas.height = Math.round(LOGICAL_SIZE * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const camQuat = new THREE.Quaternion();
    const invQuat = new THREE.Quaternion();
    const vec = new THREE.Vector3();
    let lastSig = '';
    let rafId = 0;

    const drawFrame = () => {
      rafId = requestAnimationFrame(drawFrame);
      const r = rendererRef.current;
      if (r) {
        r.getViewCameraQuaternion(camQuat);
      } else {
        camQuat.identity();
      }
      const hovered = hoverAxisRef.current;
      const widgetHot = widgetHoveredRef.current || draggingRef.current;
      const locked = orbitLockedRef.current;
      const sig = `${camQuat.x.toFixed(4)},${camQuat.y.toFixed(4)},${camQuat.z.toFixed(4)},${camQuat.w.toFixed(4)}|${hovered ?? ''}|${widgetHot ? 1 : 0}|${locked ? 1 : 0}`;
      if (sig === lastSig) return;
      lastSig = sig;

      invQuat.copy(camQuat).invert();

      const projected: ProjectedAxis[] = AXES.map((axis) => {
        vec.set(axis.dir[0], axis.dir[1], axis.dir[2]).applyQuaternion(invQuat);
        const depth = vec.z; // +1 toward viewer, -1 away from viewer
        const sx = CENTER + vec.x * ARM_LENGTH;
        const sy = CENTER - vec.y * ARM_LENGTH;
        const depthScale = 0.86 + (depth + 1) * 0.14; // 0.86 (back) .. 1.14 (front)
        const baseR = axis.positive ? POS_RADIUS : NEG_RADIUS;
        const radius = baseR * depthScale;
        return { axis, sx, sy, depth, radius };
      });
      projected.sort((a, b) => a.depth - b.depth);
      projectedRef.current = projected;

      ctx.clearRect(0, 0, LOGICAL_SIZE, LOGICAL_SIZE);

      // Subtle Godot 4 translucent circular backdrop
      ctx.beginPath();
      ctx.arc(CENTER, CENTER, DISC_RADIUS, 0, Math.PI * 2);
      ctx.fillStyle = widgetHot ? 'rgba(18, 24, 34, 0.72)' : 'rgba(12, 16, 24, 0.36)';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = widgetHot ? 'rgba(255, 255, 255, 0.22)' : 'rgba(255, 255, 255, 0.08)';
      ctx.stroke();

      // Slight origin depth fade divider: draw back axes first, origin hub, then front axes
      let drewHub = false;
      const drawHub = () => {
        if (drewHub) return;
        drewHub = true;
        ctx.beginPath();
        ctx.arc(CENTER, CENTER, 2.4, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(225, 232, 245, 0.78)';
        ctx.fill();
      };

      for (const item of projected) {
        if (!drewHub && item.depth >= 0) {
          drawHub();
        }
        const { axis, sx, sy, depth, radius } = item;
        const isHovered = hovered === axis.id;
        const drawR = isHovered ? radius + 1.4 : radius;
        const alpha = depth < 0
          ? (isHovered ? 1 : (axis.positive ? 0.62 : 0.42))
          : (isHovered ? 1 : (axis.positive ? 0.98 : 0.76));

        // Compute shaft end trimmed at cap boundary so line never bleeds inside translucent negative cap
        const dx = sx - CENTER;
        const dy = sy - CENTER;
        const len = Math.hypot(dx, dy);
        if (len > drawR * 0.75) {
          const ux = dx / len;
          const uy = dy / len;
          const ex = sx - ux * (drawR - (axis.positive ? 1.5 : 0.2));
          const ey = sy - uy * (drawR - (axis.positive ? 1.5 : 0.2));
          ctx.save();
          ctx.globalAlpha = axis.positive ? Math.max(0.45, alpha) : (isHovered ? 0.88 : Math.min(0.48, alpha));
          ctx.beginPath();
          ctx.moveTo(CENTER, CENTER);
          ctx.lineTo(ex, ey);
          ctx.lineCap = 'round';
          ctx.lineWidth = axis.positive ? (isHovered ? 3.2 : 2.6) : (isHovered ? 2.2 : 1.5);
          ctx.strokeStyle = isHovered ? axis.hoverColor : axis.color;
          ctx.stroke();
          ctx.restore();
        }

        // Draw axis endpoint sphere cap
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(sx, sy, drawR, 0, Math.PI * 2);

        if (axis.positive || isHovered) {
          const grad = ctx.createRadialGradient(
            sx - drawR * 0.3,
            sy - drawR * 0.32,
            drawR * 0.12,
            sx,
            sy,
            drawR,
          );
          if (isHovered) {
            grad.addColorStop(0, '#ffffff');
            grad.addColorStop(0.28, axis.hoverColor);
            grad.addColorStop(1, axis.color);
          } else {
            grad.addColorStop(0, axis.hoverColor);
            grad.addColorStop(0.6, axis.color);
            grad.addColorStop(1, axis.darkColor);
          }
          ctx.fillStyle = grad;
          ctx.fill();
          if (isHovered) {
            ctx.lineWidth = 1.4;
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
            ctx.stroke();
          }
        } else {
          ctx.fillStyle = axis.darkColor;
          ctx.fill();
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = axis.color;
          ctx.stroke();
        }

        // Label (always crisp on +X/+Y/+Z, revealed on hover for -X/-Y/-Z)
        if (axis.positive || isHovered) {
          ctx.fillStyle = isHovered && !axis.positive ? '#0e131b' : axis.textColor;
          ctx.font = axis.positive
            ? `700 ${depth > 0.3 ? 10.5 : 9.5}px ui-sans-serif, system-ui, -apple-system, sans-serif`
            : '700 7.5px ui-sans-serif, system-ui, -apple-system, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(axis.label, sx, sy + 0.5);
        }
        ctx.restore();
      }
      drawHub();
    };

    drawFrame();
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [rendererRef]);

  const updateHover = (next: AxisGizmoDirection | null) => {
    if (hoverAxisRef.current === next) return;
    hoverAxisRef.current = next;
    setHoverAxis(next);
    if (next) {
      const def = AXES.find((a) => a.id === next);
      setTooltip(def ? `${def.title} · arraste para orbitar` : 'Arraste para orbitar');
    } else {
      setTooltip(null);
    }
  };

  const handlePointerEnter = () => {
    widgetHoveredRef.current = true;
  };

  const handlePointerLeave = () => {
    if (!draggingRef.current) {
      widgetHoveredRef.current = false;
      updateHover(null);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    if (e.button !== 0 && e.pointerType !== 'touch') return;
    const hitAxis = pickAxisAt(e.clientX, e.clientY);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    draggingRef.current = true;
    setIsDragging(true);
    widgetHoveredRef.current = true;
    updateHover(hitAxis);
    dragStateRef.current = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
      hitAxis,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    const ds = dragStateRef.current;
    if (!ds || ds.pointerId !== e.pointerId) {
      updateHover(pickAxisAt(e.clientX, e.clientY));
      return;
    }

    const totalDist = Math.hypot(e.clientX - ds.startX, e.clientY - ds.startY);
    const threshold = ds.pointerType === 'touch' ? DRAG_THRESHOLD_TOUCH : DRAG_THRESHOLD_MOUSE;
    if (!ds.moved && totalDist >= threshold) {
      ds.moved = true;
      if (cameraViewRef.current && !orbitLockedRef.current) {
        rendererRef.current?.setCameraView(false, rendererRef.current.activeCameraId);
        onExitCamRef.current();
      }
    }

    if (ds.moved) {
      const dx = e.clientX - ds.lastX;
      const dy = e.clientY - ds.lastY;
      rendererRef.current?.orbitByDelta(dx, dy);
    }
    ds.lastX = e.clientX;
    ds.lastY = e.clientY;
  };

  const finishPointer = (e: React.PointerEvent<HTMLCanvasElement>, cancelled: boolean) => {
    e.stopPropagation();
    const ds = dragStateRef.current;
    if (!ds || ds.pointerId !== e.pointerId) return;
    dragStateRef.current = null;
    draggingRef.current = false;
    setIsDragging(false);
    e.currentTarget.releasePointerCapture?.(e.pointerId);

    if (!cancelled && !ds.moved && ds.hitAxis && !orbitLockedRef.current) {
      const r = rendererRef.current;
      if (r) {
        if (cameraViewRef.current) {
          r.setCameraView(false, r.activeCameraId);
          onExitCamRef.current();
        }
        r.animateViewToAxis(ds.hitAxis);
      }
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const inside = (
      e.clientX >= rect.left
      && e.clientX <= rect.right
      && e.clientY >= rect.top
      && e.clientY <= rect.bottom
    );
    if (!inside) {
      widgetHoveredRef.current = false;
      updateHover(null);
    } else {
      updateHover(pickAxisAt(e.clientX, e.clientY));
    }
  };

  return (
    <div
      className={`axis-gizmo-3d${isDragging ? ' is-dragging' : ''}${hoverAxis ? ' is-axis-hover' : ''}${orbitLocked ? ' is-locked' : ''}`}
      title={orbitLocked ? 'Câmera travada' : (tooltip ?? idleTooltip)}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onDoubleClick={(e) => { e.preventDefault(); e.stopPropagation(); }}
    >
      <canvas
        ref={canvasRef}
        aria-label="Gizmo de Eixos 3D"
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishPointer(e, false)}
        onPointerCancel={(e) => finishPointer(e, true)}
      />
    </div>
  );
}
