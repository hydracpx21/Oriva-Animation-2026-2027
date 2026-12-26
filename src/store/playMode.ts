import { create } from 'zustand';
import { clock } from './clock';
import { audioEngine } from '../engine/audio/audioEngine';
import { getViewportRenderer } from '../engine/render/bridge';
import { useStudio } from './studioStore';
import type { EditMode, SelectionState, Workspace } from '../types';

export type PlayModeStatus = 'stopped' | 'playing' | 'paused';

interface PlayModeState {
  status: PlayModeStatus;
  savedFrame: number;
  savedWorkspace: Workspace | null;
  savedCameraView: boolean;
  savedShowOverlays: boolean;
  savedMode: EditMode;
  savedSelection: SelectionState | null;
  targetId: string | null;
  playerMovementEnabled: boolean;
  useActiveCamera: boolean;
  cleanViewport: boolean;
  speed: number;
  liveFps: number;
  play: () => void;
  pause: () => void;
  togglePlayPause: () => void;
  stop: () => void;
  restart: () => void;
  setSpeed: (speed: number) => void;
  setTargetId: (id: string | null) => void;
  setPlayerMovementEnabled: (value: boolean) => void;
  setUseActiveCamera: (value: boolean) => void;
  setCleanViewport: (value: boolean) => void;
  setLiveFps: (fps: number) => void;
}

function projectHasCamera(): boolean {
  const p = useStudio.getState().project;
  if (!p) return false;
  if (p.activeCameraId && p.objects.some((o) => o.id === p.activeCameraId && o.kind === 'camera')) {
    return true;
  }
  return p.objects.some((o) => o.kind === 'camera');
}

export const usePlayMode = create<PlayModeState>((set, get) => ({
  status: 'stopped',
  savedFrame: 0,
  savedWorkspace: null,
  savedCameraView: false,
  savedShowOverlays: true,
  savedMode: 'object',
  savedSelection: null,
  targetId: null,
  playerMovementEnabled: false,
  useActiveCamera: false,
  cleanViewport: true,
  speed: 1,
  liveFps: 0,

  play: () => {
    const { status, speed } = get();
    if (status === 'playing') return;
    const st = useStudio.getState();
    const isFreshStart = status === 'stopped';
    const savedFrame = isFreshStart ? clock.frame : get().savedFrame;
    const savedWorkspace = isFreshStart ? st.workspace : get().savedWorkspace;
    const savedCameraView = isFreshStart ? st.cameraView : get().savedCameraView;
    const savedShowOverlays = isFreshStart ? st.showOverlays : get().savedShowOverlays;
    const savedMode = isFreshStart ? st.mode : get().savedMode;
    const savedSelection = isFreshStart ? { ...st.selection } : get().savedSelection;
    const useActiveCamera = isFreshStart ? projectHasCamera() : get().useActiveCamera;

    clock.speed = speed;
    clock.onEnded = () => {
      if (get().status === 'playing') {
        audioEngine.stopAll();
        set({ status: 'paused' });
      }
    };
    audioEngine.unlock();
    if (isFreshStart) {
      if (st.workspace === 'nodes') {
        st.setWorkspace('layout');
      }
      if (st.mode !== 'object') {
        st.setMode('object');
      }
      getViewportRenderer()?.resetPlayRuntime(savedFrame);
    }
    set({
      status: 'playing',
      savedFrame,
      savedWorkspace,
      savedCameraView,
      savedShowOverlays,
      savedMode,
      savedSelection,
      useActiveCamera,
      cleanViewport: true,
    });
    clock.play();
    const project = useStudio.getState().project;
    if (project?.audioClips?.length) {
      audioEngine.syncPlayback(project.audioClips, clock.frame, clock.fps, true, speed, isFreshStart);
    }
  },

  pause: () => {
    const { status } = get();
    if (status !== 'playing') return;
    clock.pause();
    audioEngine.stopAll();
    set({ status: 'paused' });
  },

  togglePlayPause: () => {
    const { status, play, pause } = get();
    if (status === 'playing') pause();
    else play();
  },

  stop: () => {
    const {
      status,
      savedFrame,
      savedWorkspace,
      savedCameraView,
      savedShowOverlays,
      savedMode,
      savedSelection,
    } = get();
    clock.onEnded = null;
    clock.pause();
    audioEngine.stopAll();
    if (status !== 'stopped') {
      const st = useStudio.getState();
      clock.setFrame(savedFrame);
      if (savedWorkspace && st.workspace !== savedWorkspace) {
        st.setWorkspace(savedWorkspace);
      }
      st.setCameraView(savedCameraView);
      st.setShowOverlays(savedShowOverlays);
      if (st.mode !== savedMode) {
        st.setMode(savedMode);
      }
      if (savedSelection) {
        useStudio.setState({ selection: savedSelection });
      }
      getViewportRenderer()?.resetPlayRuntime(savedFrame);
    }
    set({
      status: 'stopped',
      savedWorkspace: null,
      savedSelection: null,
      useActiveCamera: false,
      liveFps: 0,
    });
  },

  restart: () => {
    const { status, speed } = get();
    const st = useStudio.getState();
    const isFreshStart = status === 'stopped';
    const savedFrame = isFreshStart ? clock.frame : get().savedFrame;
    const savedWorkspace = isFreshStart ? st.workspace : get().savedWorkspace;
    const savedCameraView = isFreshStart ? st.cameraView : get().savedCameraView;
    const savedShowOverlays = isFreshStart ? st.showOverlays : get().savedShowOverlays;
    const savedMode = isFreshStart ? st.mode : get().savedMode;
    const savedSelection = isFreshStart ? { ...st.selection } : get().savedSelection;
    const useActiveCamera = projectHasCamera();

    clock.speed = speed;
    clock.onEnded = () => {
      if (get().status === 'playing') {
        audioEngine.stopAll();
        set({ status: 'paused' });
      }
    };
    audioEngine.stopAll();
    audioEngine.unlock();
    if (isFreshStart) {
      if (st.workspace === 'nodes') st.setWorkspace('layout');
      if (st.mode !== 'object') st.setMode('object');
    }
    clock.setFrame(clock.start);
    getViewportRenderer()?.resetPlayRuntime(clock.start);
    set({
      status: 'playing',
      savedFrame,
      savedWorkspace,
      savedCameraView,
      savedShowOverlays,
      savedMode,
      savedSelection,
      useActiveCamera,
      cleanViewport: true,
    });
    clock.play();
    const project = useStudio.getState().project;
    if (project?.audioClips?.length) {
      audioEngine.syncPlayback(project.audioClips, clock.start, clock.fps, true, speed, true);
    }
  },

  setSpeed: (speed) => {
    const clamped = Math.max(0.1, Math.min(4, speed));
    clock.speed = clamped;
    set({ speed: clamped });
  },

  setTargetId: (targetId) => set((s) => ({
    targetId,
    playerMovementEnabled: targetId ? s.playerMovementEnabled : false,
  })),

  setPlayerMovementEnabled: (playerMovementEnabled) => set({ playerMovementEnabled }),

  setUseActiveCamera: (useActiveCamera) => set({ useActiveCamera }),

  setCleanViewport: (cleanViewport) => set({ cleanViewport }),

  setLiveFps: (liveFps) => set({ liveFps }),
}));
