import { type PointerEvent as ReactPointerEvent, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PrismIcons } from '../ui/PrismIcons';
import { useStudio } from '../../store/studioStore';
import { clock } from '../../store/clock';
import {
  type AnimDragPayload,
  formatClipDuration,
  isPointInsideAnimDropzone,
  resolveModelAnimationInfo,
  useAnimDrag,
} from '../../engine/anim/modelAnimations';

function GripDotsIcon() {
  return (
    <svg width="10" height="12" viewBox="0 0 10 12" fill="currentColor" aria-hidden="true" className="anim-grip-dots">
      <circle cx="3" cy="2.5" r="1.1" />
      <circle cx="7" cy="2.5" r="1.1" />
      <circle cx="3" cy="6" r="1.1" />
      <circle cx="7" cy="6" r="1.1" />
      <circle cx="3" cy="9.5" r="1.1" />
      <circle cx="7" cy="9.5" r="1.1" />
    </svg>
  );
}

/**
 * Shared pointer-event drag starter that works reliably on both PC (mouse)
 * and Android/iOS (touch/stylus) without relying on HTML5 Drag-and-Drop.
 */
function usePointerAnimDrag(onExtract: (payload: AnimDragPayload) => void, onTap?: (payload: AnimDragPayload) => void) {
  const dragSessionRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    moved: boolean;
    payload: AnimDragPayload;
  } | null>(null);

  const handlePointerDown = (e: ReactPointerEvent<HTMLElement>, payload: AnimDragPayload) => {
    // Only primary mouse button or touch/pen
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // Ignore clicks on nested buttons (like direct extract icon button)
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-anim-action="true"]')) return;

    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    dragSessionRef.current = { pointerId, startX, startY, moved: false, payload };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
    };

    const onMove = (ev: PointerEvent) => {
      const s = dragSessionRef.current;
      if (!s || ev.pointerId !== s.pointerId) return;
      const dx = ev.clientX - s.startX;
      const dy = ev.clientY - s.startY;
      const dist = Math.hypot(dx, dy);
      if (!s.moved) {
        if (dist < 8) return;
        s.moved = true;
        useAnimDrag.getState().startDrag(s.payload, ev.clientX, ev.clientY);
      }
      if (ev.cancelable) ev.preventDefault();
      const over = isPointInsideAnimDropzone(ev.clientX, ev.clientY);
      useAnimDrag.getState().updatePointer(ev.clientX, ev.clientY, over);
    };

    const onUp = (ev: PointerEvent) => {
      const s = dragSessionRef.current;
      if (!s || ev.pointerId !== s.pointerId) return;
      cleanup();
      dragSessionRef.current = null;
      if (s.moved) {
        const over = isPointInsideAnimDropzone(ev.clientX, ev.clientY);
        useAnimDrag.getState().endDrag();
        if (over) {
          onExtract(s.payload);
        }
      } else {
        onTap?.(s.payload);
      }
    };

    const onCancel = (ev: PointerEvent) => {
      const s = dragSessionRef.current;
      if (!s || ev.pointerId !== s.pointerId) return;
      cleanup();
      dragSessionRef.current = null;
      if (s.moved) {
        useAnimDrag.getState().endDrag();
      }
    };

    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
  };

  return handlePointerDown;
}

/**
 * Floating drag ghost rendered via portal while dragging an animation clip
 * with mouse or finger anywhere in the editor.
 */
export function AnimDragOverlay() {
  const active = useAnimDrag((s) => s.active);
  const payload = useAnimDrag((s) => s.payload);
  const x = useAnimDrag((s) => s.x);
  const y = useAnimDrag((s) => s.y);
  const overDropzone = useAnimDrag((s) => s.overDropzone);

  if (!active || !payload || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={`anim-drag-ghost${overDropzone ? ' is-ready' : ''}`}
      style={{ transform: `translate3d(${Math.round(x - 68)}px, ${Math.round(y - 46)}px, 0)` }}
      aria-hidden="true"
    >
      <PrismIcons.Filmstrip size={13} className="anim-drag-ghost-icon" />
      <div className="anim-drag-ghost-text">
        <span className="anim-drag-ghost-name">{payload.actionName}</span>
        <span className="anim-drag-ghost-sub">
          {overDropzone ? 'Solte para extrair' : `${payload.seconds} · ${payload.frames}f`}
        </span>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Contextual floating animation strip shown at the bottom of the Viewport
 * whenever a 3D model containing original animations is selected.
 * Users can drag any clip straight onto the viewport with finger or mouse
 * to extract it into the Animation editor and auto-open the Animação tab.
 */
export function ModelAnimDragStrip({
  dockOpen = false,
  compact = false,
  onNotify,
}: {
  dockOpen?: boolean;
  compact?: boolean;
  onNotify?: (msg: string) => void;
}) {
  const project = useStudio((s) => s.project);
  const selectionIds = useStudio((s) => s.selection.objectIds);
  const activeActionId = useStudio((s) => s.project?.activeActionId ?? null);
  const bottomTab = useStudio((s) => s.bottomTab);
  const setActiveAction = useStudio((s) => s.setActiveAction);
  const extractAnimationToEditor = useStudio((s) => s.extractAnimationToEditor);
  const extractAllModelAnimations = useStudio((s) => s.extractAllModelAnimations);
  const [dismissedForId, setDismissedForId] = useState<string | null>(null);

  const fps = project?.render.fps ?? 30;
  const info = useMemo(
    () => resolveModelAnimationInfo(project, selectionIds),
    [project, selectionIds],
  );

  const rootKey = info.rootObj?.id ?? null;

  const extractOne = (payload: AnimDragPayload) => {
    const id = extractAnimationToEditor(payload.actionId, payload.targetObjectId);
    if (id) {
      onNotify?.(`Animação “${payload.actionName}” extraída para o editor de Animação.`);
    }
  };

  const previewClip = (payload: AnimDragPayload) => {
    setActiveAction(payload.actionId);
    if (!clock.playing) clock.play();
  };

  const handlePointerDown = usePointerAnimDrag(extractOne, previewClip);

  if (!project || !info.targetObj || info.originalClips.length === 0) return null;
  if (dockOpen && bottomTab === 'anim') return null;
  if (dismissedForId && dismissedForId === rootKey) return null;

  const modelName = info.rootObj?.name ?? info.targetObj.name;

  return (
    <div
      className={`anim-drag-strip${compact ? ' is-compact' : ''}`}
      aria-label="Animações do modelo selecionado"
    >
      <div className="anim-drag-strip-meta" title={modelName}>
        <PrismIcons.Filmstrip size={12} className="anim-strip-icon" />
        <span className="anim-strip-label">{info.originalClips.length}</span>
      </div>

      <div className="anim-drag-strip-chips" role="list">
        {info.originalClips.map((clip) => {
          const { frames, seconds } = formatClipDuration(clip, fps);
          const extracted = info.extractedBySourceId[clip.id];
          const isPreviewing = activeActionId === clip.id || (extracted && activeActionId === extracted.id);
          const payload: AnimDragPayload = {
            actionId: clip.id,
            actionName: clip.name,
            targetObjectId: info.targetObj?.id ?? null,
            frames,
            seconds,
            isExtracted: Boolean(extracted),
          };
          return (
            <div
              key={clip.id}
              role="listitem"
              className={`anim-clip-chip${isPreviewing ? ' is-active' : ''}${extracted ? ' is-extracted' : ''}`}
              draggable={false}
              onDragStart={(e) => e.preventDefault()}
              onPointerDown={(e) => handlePointerDown(e, payload)}
              title={`Arraste “${clip.name}” para a cena para extrair ao editor de Animação · Toque para visualizar`}
            >
              <GripDotsIcon />
              <span className="anim-clip-chip-name">{clip.name}</span>
              <span className="anim-clip-chip-dur">{seconds}</span>
              {extracted && <PrismIcons.Check size={10} className="anim-clip-chip-check" />}
            </div>
          );
        })}
      </div>

      <div className="anim-drag-strip-actions">
        {info.originalClips.length > 1 && (
          <button
            type="button"
            className="anim-strip-btn"
            title="Extrair todas as animações originais para o editor"
            onClick={() => {
              const count = extractAllModelAnimations(info.targetObj!.id);
              if (count > 0) {
                onNotify?.(`${count} animação(ões) extraída(s) preservando as originais.`);
              }
            }}
          >
            <PrismIcons.Download size={11} />
            <span>Todas</span>
          </button>
        )}
        <button
          type="button"
          className="anim-strip-btn anim-strip-close"
          title="Ocultar faixa de animações"
          aria-label="Ocultar faixa de animações"
          onClick={() => setDismissedForId(rootKey)}
        >
          <PrismIcons.Xmark size={11} />
        </button>
      </div>
    </div>
  );
}

/**
 * Inspector section listing ALL original animations of the selected 3D model,
 * supporting both mouse (PC) and touch (Android) drag directly onto the workspace.
 */
export function ModelAnimationsInspectorSection({
  objectId,
}: {
  objectId: string;
}) {
  const project = useStudio((s) => s.project);
  const activeActionId = useStudio((s) => s.project?.activeActionId ?? null);
  const setActiveAction = useStudio((s) => s.setActiveAction);
  const extractAnimationToEditor = useStudio((s) => s.extractAnimationToEditor);
  const extractAllModelAnimations = useStudio((s) => s.extractAllModelAnimations);

  const info = useMemo(
    () => resolveModelAnimationInfo(project, [objectId]),
    [project, objectId],
  );

  const fps = project?.render.fps ?? 30;

  const handlePointerDown = usePointerAnimDrag(
    (payload) => {
      extractAnimationToEditor(payload.actionId, payload.targetObjectId);
    },
    (payload) => {
      setActiveAction(payload.actionId);
      if (!clock.playing) clock.play();
    },
  );

  if (!project || !info.targetObj || info.originalClips.length === 0) return null;

  return (
    <div className="insp-anim-card">
      <div className="insp-anim-head">
        <div className="insp-anim-title">
          <PrismIcons.Filmstrip size={12} />
          <span>Animações do Modelo ({info.originalClips.length})</span>
        </div>
        {info.originalClips.length > 1 && (
          <button
            type="button"
            className="btn tiny"
            title="Extrair todas preservando as originais"
            onClick={() => extractAllModelAnimations(info.targetObj!.id)}
          >
            Extrair todas
          </button>
        )}
      </div>
      <div className="insp-anim-hint">
        Arraste qualquer animação para a cena para extrair no editor.
      </div>
      <div className="insp-anim-list" role="list">
        {info.originalClips.map((clip) => {
          const { frames, seconds } = formatClipDuration(clip, fps);
          const extracted = info.extractedBySourceId[clip.id];
          const isActive = activeActionId === clip.id || (extracted && activeActionId === extracted.id);
          const payload: AnimDragPayload = {
            actionId: clip.id,
            actionName: clip.name,
            targetObjectId: info.targetObj?.id ?? null,
            frames,
            seconds,
            isExtracted: Boolean(extracted),
          };
          return (
            <div
              key={clip.id}
              role="listitem"
              className={`insp-anim-row${isActive ? ' is-active' : ''}`}
              draggable={false}
              onDragStart={(e) => e.preventDefault()}
              onPointerDown={(e) => handlePointerDown(e, payload)}
              title="Arraste para a cena para extrair · Toque para visualizar"
            >
              <span className="insp-anim-grip" aria-hidden="true">
                <GripDotsIcon />
              </span>
              <span className="insp-anim-name">{clip.name}</span>
              <span className="insp-anim-meta mono">{seconds} · {clip.tracks.length}t</span>
              <button
                type="button"
                data-anim-action="true"
                className={`insp-anim-extract-btn${extracted ? ' is-done' : ''}`}
                title={extracted ? 'Abrir cópia extraída no editor de Animação' : 'Extrair para o editor de Animação'}
                onClick={(e) => {
                  e.stopPropagation();
                  extractAnimationToEditor(clip.id, info.targetObj?.id ?? null);
                }}
              >
                {extracted ? <PrismIcons.Check size={11} /> : <PrismIcons.Download size={11} />}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
