import { useEffect, useRef } from 'react';
import { useStudio } from '../../store/studioStore';
import { useClock } from '../../store/useClock';
import { usePlayMode } from '../../store/playMode';
import { audioEngine } from '../../engine/audio/audioEngine';
import { renderFarm } from '../../engine/render/renderFarm';
import { getViewportRenderer } from '../../engine/render/bridge';
import { hasAnyUnsavedChanges } from '../../storage/saveCoordinator';
import { getPlatformInputState, noteExternalKeyboardEvent } from '../../lib/uiMode';
import { matchesShortcut, useSettings } from '../../settings/settingsStore';

export function useStudioServices(options: {
  onSave: () => Promise<void>;
  onSaveAll?: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const project = useStudio((s) => s.project);
  const autoSaveMinutes = useSettings((s) => s.editor.autoSaveMinutes);
  const saveOnPlay = useSettings((s) => s.editor.saveOnPlay);
  const { frame, fps } = useClock();
  const playStatus = usePlayMode((s) => s.status);
  const playSpeed = usePlayMode((s) => s.speed);

  const saveRef = useRef(options.onSave);
  const saveAllRef = useRef(options.onSaveAll ?? options.onSave);
  const notifyRef = useRef(options.onNotify);
  const prevPlayStatusRef = useRef(playStatus);
  saveRef.current = options.onSave;
  saveAllRef.current = options.onSaveAll ?? options.onSave;
  notifyRef.current = options.onNotify;

  // Auto-save timer driven by Editor settings (0 = disabled)
  useEffect(() => {
    if (!project?.id || !autoSaveMinutes || autoSaveMinutes <= 0) return;
    const ms = Math.max(15000, autoSaveMinutes * 60 * 1000);
    const timer = window.setInterval(() => {
      if (hasAnyUnsavedChanges()) {
        void saveRef.current();
      }
    }, ms);
    return () => window.clearInterval(timer);
  }, [project?.id, autoSaveMinutes]);

  // Save on Play option
  useEffect(() => {
    const prev = prevPlayStatusRef.current;
    prevPlayStatusRef.current = playStatus;
    if (prev === 'stopped' && playStatus === 'playing' && saveOnPlay && hasAnyUnsavedChanges()) {
      void saveRef.current();
    }
  }, [playStatus, saveOnPlay]);

  useEffect(() => {
    const pointer = { x: -1, y: -1 };
    const onPointerMove = (e: PointerEvent) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!hasAnyUnsavedChanges()) return;
      e.preventDefault();
      e.returnValue = '';
    };
    const onPageHide = () => {
      if (hasAnyUnsavedChanges()) {
        void saveRef.current();
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && hasAnyUnsavedChanges()) {
        void saveRef.current();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (!noteExternalKeyboardEvent(e) && !getPlatformInputState().showKeyboardCommands) return;
      const target = e.target as HTMLElement | null;
      const typing = Boolean(target && (/INPUT|TEXTAREA|SELECT/.test(target.tagName) || target.isContentEditable));
      const st = useStudio.getState();
      const settings = useSettings.getState();
      const sc = settings.shortcuts;
      const r = getViewportRenderer();

      if (matchesShortcut(e, sc.openSettings)) {
        e.preventDefault();
        settings.setOpen(!settings.open);
        return;
      }
      if (matchesShortcut(e, sc.openInputMap)) {
        e.preventDefault();
        settings.openToTab('inputMap');
        return;
      }
      if (settings.open) return;

      if (matchesShortcut(e, sc.saveAll)) {
        e.preventDefault();
        void saveAllRef.current();
        return;
      }
      if (matchesShortcut(e, sc.save)) {
        e.preventDefault();
        void saveRef.current();
        return;
      }
      if (matchesShortcut(e, sc.blueprint)) {
        e.preventDefault();
        if (st.blueprintWorkspaceOpen) st.closeBlueprintWorkspace();
        else st.openBlueprintWorkspace();
        return;
      }
      if (matchesShortcut(e, sc.toggleFullscreen)) {
        e.preventDefault();
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        else void document.documentElement.requestFullscreen?.().catch(() => {});
        return;
      }
      if (st.blueprintWorkspaceOpen) return;
      if (typing) return;

      if (matchesShortcut(e, sc.playPause)) {
        if (usePlayMode.getState().status !== 'playing') {
          e.preventDefault();
          usePlayMode.getState().play();
        }
        return;
      }
      if (e.key === 'Escape') {
        if (usePlayMode.getState().status !== 'stopped') {
          usePlayMode.getState().stop();
        } else if (st.screenMode) {
          st.setScreenMode(false);
        } else {
          st.setMode('object');
        }
        return;
      }
      if (usePlayMode.getState().status !== 'stopped') return;

      if (matchesShortcut(e, sc.redo) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y')) {
        e.preventDefault();
        st.redo();
        return;
      }
      if (matchesShortcut(e, sc.undo)) {
        e.preventDefault();
        st.undo();
        return;
      }
      if (matchesShortcut(e, sc.toggleGrid)) {
        e.preventDefault();
        const next = !settings.editor.defaultGridVisible;
        settings.updateEditorPrefs({ defaultGridVisible: next });
        notifyRef.current(next ? 'Grade da viewport ativada.' : 'Grade da viewport ocultada.');
        return;
      }
      if (matchesShortcut(e, sc.toggleColliders)) {
        e.preventDefault();
        const next = !settings.debug.showPhysicsColliders;
        settings.updateDebugPrefs({ showPhysicsColliders: next });
        if (st.project) {
          st.mutate('Alternar colisores', (p) => {
            p.debugConfig = {
              showStats: p.debugConfig?.showStats ?? settings.debug.showStats,
              showPhysicsColliders: next,
              showPlaySkeleton: p.debugConfig?.showPlaySkeleton ?? settings.debug.showPlaySkeleton,
              showAxes: p.debugConfig?.showAxes ?? settings.debug.showAxes,
              verboseLogs: p.debugConfig?.verboseLogs ?? settings.debug.verboseLogs,
            };
          }, true);
        }
        notifyRef.current(next ? 'Colisores visíveis.' : 'Colisores ocultos.');
        return;
      }
      if (matchesShortcut(e, sc.toggleEditMode)) {
        e.preventDefault();
        st.setMode(st.mode === 'edit' ? 'object' : 'edit');
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (st.mode === 'object') st.deleteSelected();
        else if (st.mode === 'edit') st.deleteGeometrySelection();
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'k') {
        for (const id of st.selection.objectIds) st.keyframeObject(id, ['position', 'rotation', 'scale']);
        return;
      }
      if (matchesShortcut(e, sc.focusSelection)) { r?.focusSelection(); return; }
      if (key === 'a' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        if (e.altKey) {
          if (st.mode === 'edit') st.setEditSelection({ vertices: [], edges: [], faces: [] });
          else st.setSelection([]);
        } else if (st.mode === 'edit') {
          st.selectAllGeometry();
        } else {
          st.setSelection(st.project?.objects.map((o) => o.id) ?? []);
        }
        return;
      }
      if (key === 'l' && !e.ctrlKey && !e.metaKey && st.mode === 'edit') {
        e.preventDefault();
        if (st.selection.faces.length || st.selection.edges.length || st.selection.vertices.length) {
          st.selectLinkedGeometry();
        } else if (pointer.x >= 0 && r) {
          const hit = r.raycastScene(pointer.x, pointer.y);
          if (hit) {
            const hitObj = st.project?.objects.find((o) => o.id === hit.objectId && o.kind === 'mesh');
            if (hitObj) {
              if (st.selection.objectIds[0] !== hit.objectId) st.setSelection([hit.objectId]);
              const tri = r.runtime.triFaceMap(hit.objectId)?.[hit.faceIndex] ?? -1;
              useStudio.getState().selectLinkedGeometry(tri >= 0 ? tri : undefined);
              return;
            }
          }
          notifyRef.current('Aponte sobre uma parte da malha ou selecione um elemento e pressione L.');
        }
        return;
      }
      if (key === 'h' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        if (e.altKey) st.revealHidden();
        else if (e.shiftKey) st.hideUnselected();
        else st.hideSelected();
        return;
      }
      if (key === 'p' && !e.ctrlKey && !e.metaKey && st.mode === 'edit') {
        e.preventDefault();
        st.separateSelectedGeometry('selection');
        return;
      }
      if (e.key === '1' && st.mode === 'edit') { st.setSelectMode('vertex'); return; }
      if (e.key === '2' && st.mode === 'edit') { st.setSelectMode('edge'); return; }
      if (e.key === '3' && st.mode === 'edit') { st.setSelectMode('face'); return; }
      if (e.code === 'Numpad1') { r?.setView('front'); return; }
      if (e.code === 'Numpad3') { r?.setView('right'); return; }
      if (e.code === 'Numpad7') { r?.setView('top'); return; }
      if (e.code === 'Numpad5' || e.key === '5') { st.setOrthographic(!st.orthographic); return; }
      if (matchesShortcut(e, sc.duplicate)) { st.duplicateSelected(); return; }
      if (matchesShortcut(e, sc.toolSelect)) { st.setTool('select'); return; }
      if (matchesShortcut(e, sc.toolMove)) { st.setTool('move'); return; }
      if (matchesShortcut(e, sc.toolRotate)) { st.setTool('rotate'); return; }
      if (matchesShortcut(e, sc.toolScale)) { st.setTool('scale'); return; }
      if (key === 'e') { st.setTool('extrude'); if (st.mode !== 'edit') st.setMode('edit'); return; }
      if (key === 'i') { st.setTool('inset'); if (st.mode !== 'edit') st.setMode('edit'); }
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('keydown', onKey);
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  useEffect(() => {
    renderFarm.setLocalRenderer(async (w, h, f) => {
      const r = getViewportRenderer();
      if (!r) throw new Error('Viewport indisponível para renderizar frame.');
      return r.captureImage(w, h, f);
    });
    renderFarm.bindWorker();
    return () => {
      renderFarm.unbindWorker();
      renderFarm.setLocalRenderer(null);
      usePlayMode.getState().stop();
      audioEngine.stopAll();
    };
  }, []);

  useEffect(() => {
    if (project?.id) {
      usePlayMode.getState().stop();
    }
  }, [project?.id]);

  useEffect(() => {
    if (project?.audioClips?.length) {
      audioEngine.preloadClips(project.audioClips);
    }
  }, [project?.id, project?.audioClips?.length]);

  useEffect(() => {
    audioEngine.syncPlayback(project?.audioClips ?? [], frame, fps, playStatus === 'playing', playSpeed);
  }, [project?.audioClips, frame, fps, playStatus, playSpeed]);
}
