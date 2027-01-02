import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStudio } from '../../store/studioStore';
import { useSettings } from '../../settings/settingsStore';
import { usePlayMode } from '../../store/playMode';
import { engineEvents } from '../../engine/core/EventBus';
import { aspectValue, resolveCamera, resolveValidPlayCamera } from '../../engine/camera/cinematic';
import {
  buildHudHierarchyLookup,
  isUi2DVisibleInHierarchy,
  resolveEngineMode,
  resolveHudSourceObjects,
} from '../../engine/scene/modeIsolation';
import { computeAdaptiveUiFrame, UI2D_DEFAULT_VIEW } from '../../engine/scene/ui2dSync';
import { isMobileOnlyUiKind } from '../../lib/uiMode';
import type { SceneObject, Ui2DAnchorPreset, Ui2DData, Ui2DKind, Vec3 } from '../../types';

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

export function Ui2DOverlay() {
  const project = useStudio((s) => s.project);
  const selection = useStudio((s) => s.selection);
  const tool = useStudio((s) => s.tool);
  const snap = useStudio((s) => s.snap);
  const cameraView = useStudio((s) => s.cameraView);
  const setSelection = useStudio((s) => s.setSelection);
  const updateUi2D = useStudio((s) => s.updateUi2D);
  const setTransform = useStudio((s) => s.setTransform);
  const playStatus = usePlayMode((s) => s.status);
  const playUseActiveCam = usePlayMode((s) => s.useActiveCamera);
  const ui2dOverrides = usePlayMode((s) => s.ui2dOverrides);
  const setUi2DOverride = usePlayMode((s) => s.setUi2DOverride);
  const isPlaying = playStatus !== 'stopped';
  const [layerEl, setLayerEl] = useState<HTMLDivElement | null>(null);
  const [layerSize, setLayerSize] = useState({ w: UI2D_DEFAULT_VIEW.width, h: UI2D_DEFAULT_VIEW.height });
  const dragRef = useRef<{
    id: string;
    mode: 'move' | 'resize' | 'rotate';
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    origPos: Vec3;
    origRot: Vec3;
    origScale: Vec3;
    centerX: number;
    centerY: number;
    startAngle: number;
    anchor: Ui2DAnchorPreset;
  } | null>(null);

  useEffect(() => {
    if (!layerEl) return;
    const updateSize = () => {
      const w = layerEl.clientWidth;
      const h = layerEl.clientHeight;
      if (w > 0 && h > 0) {
        setLayerSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
      }
    };
    const ro = new ResizeObserver(updateSize);
    ro.observe(layerEl);
    window.addEventListener('resize', updateSize);
    updateSize();
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, [layerEl]);

  const engineMode = resolveEngineMode(project);
  const is3dMode = engineMode === '3d';

  const aspectRatio = useMemo(() => {
    if (!project) return null;
    if (isPlaying) {
      if (!playUseActiveCam) return null;
    } else if (!cameraView) {
      return null;
    }
    const camObj = resolveValidPlayCamera(project, project.activeCameraId);
    if (!camObj?.camera) return null;
    return aspectValue(resolveCamera(camObj.camera).aspect);
  }, [project, isPlaying, playUseActiveCam, cameraView]);

  const frame = useMemo(
    () => computeAdaptiveUiFrame(layerSize.w, layerSize.h, aspectRatio),
    [layerSize.w, layerSize.h, aspectRatio],
  );

  const hudResolvedAll = useMemo(
    () => resolveHudSourceObjects(project, { ignoreHudEnabled: true }),
    [project],
  );

  const hasSelectedHudNode = useMemo(
    () => !isPlaying && selection.objectIds.some((id) => hudResolvedAll.objects.some((o) => o.id === id)),
    [isPlaying, selection.objectIds, hudResolvedAll.objects],
  );

  const hudVisible = Boolean(project && (engineMode === '2d' || project.hudEnabled !== false || hasSelectedHudNode || isPlaying));

  const uiNodes = useMemo(() => {
    if (!project || !hudVisible) return [] as SceneObject[];
    const colVis = hudResolvedAll.collectionVisibility;
    const lookup = buildHudHierarchyLookup(project, hudResolvedAll.objects);
    const getOvVis = isPlaying ? (id: string) => ui2dOverrides[id]?.visible : undefined;
    return hudResolvedAll.objects.filter((o) => {
      if (!o.ui2d) return false;
      if (isMobileOnlyUiKind(o.ui2d.kind)) return false;
      return isUi2DVisibleInHierarchy(o, lookup, colVis, getOvVis);
    });
  }, [project, hudVisible, hudResolvedAll, isPlaying, ui2dOverrides]);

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
  if (uiNodes.length === 0) return null;

  const beginDrag = (
    e: React.PointerEvent,
    obj: SceneObject,
    mode: 'move' | 'resize' | 'rotate',
    nodeEl?: HTMLElement | null,
  ) => {
    if (isPlaying || !obj.ui2d || obj.locked) return;
    e.stopPropagation();
    const alreadySelected = selection.objectIds.includes(obj.id);
    setSelection([obj.id]);
    if (mode === 'move' && tool === 'select' && !alreadySelected) {
      return;
    }
    const d = obj.ui2d;
    const rectEl = nodeEl ?? (e.currentTarget as HTMLElement).closest('.ui2d-node') ?? (e.currentTarget as HTMLElement);
    const rect = rectEl.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const startAngle = Math.atan2(e.clientY - cy, e.clientX - cx);
    dragRef.current = {
      id: obj.id,
      mode,
      startX: e.clientX,
      startY: e.clientY,
      origX: d.offsetX ?? 0,
      origY: d.offsetY ?? 0,
      origW: d.width ?? 160,
      origH: d.height ?? 40,
      origPos: [...obj.transform.position] as Vec3,
      origRot: [...obj.transform.rotation] as Vec3,
      origScale: [...obj.transform.scale] as Vec3,
      centerX: cx,
      centerY: cy,
      startAngle,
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
    const ed = useSettings.getState().editor;
    if (drag.mode === 'rotate') {
      const ang = Math.atan2(e.clientY - drag.centerY, e.clientX - drag.centerX);
      let delta = -(ang - drag.startAngle);
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      let nextRz = drag.origRot[2] + delta;
      if (snap) {
        const stepRad = (Math.max(1, ed.snapAngleDeg || 15) * Math.PI) / 180;
        nextRz = Math.round(nextRz / stepRad) * stepRad;
      }
      setTransform(
        drag.id,
        {
          position: drag.origPos,
          rotation: [drag.origRot[0], drag.origRot[1], nextRz],
          scale: drag.origScale,
        },
        true,
      );
    } else if (drag.mode === 'resize') {
      const step = snap ? Math.max(4, Math.round((ed.gizmoSnapStep || 0.25) * 32)) : 1;
      const w = Math.max(24, Math.round((drag.origW + dx) / step) * step);
      const h = Math.max(20, Math.round((drag.origH + dy) / step) * step);
      updateUi2D(drag.id, { width: w, height: h }, true);
    } else {
      const step = snap ? Math.max(4, Math.round((ed.gizmoSnapStep || 0.25) * 32)) : 1;
      const rawX = drag.anchor === 'top_right' || drag.anchor === 'bottom_right'
        ? drag.origX - dx
        : drag.origX + dx;
      const rawY = drag.anchor === 'bottom_left' || drag.anchor === 'bottom_right'
        ? drag.origY - dy
        : drag.origY + dy;
      updateUi2D(drag.id, {
        offsetX: Math.round(rawX / step) * step,
        offsetY: Math.round(rawY / step) * step,
      }, true);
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
      d.kind === 'slider';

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
      cursor: isPlaying
        ? undefined
        : tool === 'scale'
          ? 'nwse-resize'
          : tool === 'rotate'
            ? 'grab'
            : tool === 'move'
              ? 'move'
              : 'pointer',
      ...(isContainer ? containerLayoutStyle(d) : {}),
    };

    const tex = d.textureId ? project.textures.find((t) => t.id === d.textureId) : undefined;
    const min = d.min ?? 0;
    const max = d.max ?? 100;
    const val = d.value ?? 0;
    const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
    const bodyDragMode: 'move' | 'resize' | 'rotate' =
      tool === 'scale' ? 'resize' : tool === 'rotate' ? 'rotate' : 'move';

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
        onPointerDown={(e) => beginDrag(e, obj, bodyDragMode)}
        onPointerMove={onDragMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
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
            style={{ pointerEvents: isPlaying ? 'auto' : 'none', touchAction: 'manipulation' }}
            onPointerDown={(e) => {
              if (isPlaying) e.stopPropagation();
            }}
            onPointerMove={(e) => {
              if (isPlaying) e.stopPropagation();
            }}
            onPointerUp={(e) => {
              if (isPlaying) e.stopPropagation();
            }}
            onTouchStart={(e) => {
              if (isPlaying) e.stopPropagation();
            }}
            onTouchMove={(e) => {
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
            style={{
              padding: `0 ${d.padding ?? 10}px`,
              pointerEvents: isPlaying ? 'auto' : 'none',
              touchAction: 'manipulation',
            }}
            value={d.text ?? ''}
            placeholder={d.placeholder ?? 'Digite aqui...'}
            onPointerDown={(e) => {
              if (isPlaying) e.stopPropagation();
            }}
            onPointerMove={(e) => {
              if (isPlaying) e.stopPropagation();
            }}
            onPointerUp={(e) => {
              if (isPlaying) e.stopPropagation();
            }}
            onTouchStart={(e) => {
              if (isPlaying) e.stopPropagation();
            }}
            onTouchMove={(e) => {
              if (isPlaying) e.stopPropagation();
            }}
            onKeyDown={(e) => {
              if (isPlaying) {
                e.stopPropagation();
                e.nativeEvent.stopPropagation();
              }
            }}
            onKeyUp={(e) => {
              if (isPlaying) {
                e.stopPropagation();
                e.nativeEvent.stopPropagation();
              }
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
            role="checkbox"
            aria-checked={Boolean(d.checked)}
            tabIndex={isPlaying ? 0 : -1}
            style={{ pointerEvents: isPlaying ? 'auto' : 'none', touchAction: 'manipulation' }}
            onPointerDown={(e) => {
              if (isPlaying) e.stopPropagation();
            }}
            onPointerMove={(e) => {
              if (isPlaying) e.stopPropagation();
            }}
            onPointerUp={(e) => {
              if (isPlaying) e.stopPropagation();
            }}
            onTouchStart={(e) => {
              if (isPlaying) e.stopPropagation();
            }}
            onTouchMove={(e) => {
              if (isPlaying) e.stopPropagation();
            }}
            onKeyDown={(e) => {
              if (!isPlaying) return;
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                e.nativeEvent.stopPropagation();
                const next = !d.checked;
                setUi2DOverride(obj.id, { checked: next });
                engineEvents.emit('custom', {
                  name: `ui:${obj.name}:toggled`,
                  payload: { id: obj.id, name: obj.name, checked: next },
                });
              }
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
              style={{
                accentColor: d.fillColor ?? '#6366f1',
                pointerEvents: isPlaying ? 'auto' : 'none',
                touchAction: 'none',
              }}
              onPointerDown={(e) => {
                if (isPlaying) e.stopPropagation();
              }}
              onPointerMove={(e) => {
                if (isPlaying) e.stopPropagation();
              }}
              onPointerUp={(e) => {
                if (isPlaying) e.stopPropagation();
              }}
              onTouchStart={(e) => {
                if (isPlaying) e.stopPropagation();
              }}
              onTouchMove={(e) => {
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

        {isContainer && (
          children.length > 0
            ? children.map((child) => renderNode(child, true, d.kind))
            : !isPlaying && <div className="ui2d-container-hint">{UI2D_KIND_LABELS[d.kind]} (arraste filhos no Outliner)</div>
        )}

        {isSelected && !isPlaying && d.anchor !== 'full_rect' && (
          <div
            className="ui2d-resize-handle"
            title="Redimensionar"
            onPointerDown={(e) => beginDrag(e, obj, 'resize', e.currentTarget.parentElement)}
            onPointerMove={onDragMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          />
        )}
        {isSelected && !isPlaying && tool === 'rotate' && (
          <div
            className="ui2d-rotate-handle"
            title="Girar"
            onPointerDown={(e) => beginDrag(e, obj, 'rotate', e.currentTarget.parentElement)}
            onPointerMove={onDragMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          />
        )}
      </div>
    );
  };

  const roots = byParent.get('__root__') ?? [];
  const isEditingHudIn3d = !isPlaying && is3dMode;
  return (
    <div ref={setLayerEl} className={`ui2d-layer${isPlaying ? ' is-playing' : ''}`}>
      <div
        className={`ui2d-stage${isEditingHudIn3d ? ' is-hud-in-3d' : ''}`}
        style={{
          left: frame.left,
          top: frame.top,
          width: frame.logicalWidth,
          height: frame.logicalHeight,
          transform: `scale(${frame.scale})`,
          transformOrigin: 'top left',
        }}
      >
        {isEditingHudIn3d && (
          <div className="ui2d-hud-frame-tag">
            {hudResolvedAll.sourceSceneName ? `Overlay · ${hudResolvedAll.sourceSceneName}` : 'Overlay 2D'}
          </div>
        )}
        {roots.map((obj) => renderNode(obj, false))}
      </div>
    </div>
  );
}
