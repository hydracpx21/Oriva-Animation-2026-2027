import { create } from 'zustand';
import { clock } from './clock';
import { audioEngine } from '../engine/audio/audioEngine';
import { getViewportRenderer } from '../engine/render/bridge';
import { useStudio } from './studioStore';

export type PlayModeStatus = 'stopped' | 'playing' | 'paused';

interface PlayModeState {
  status: PlayModeStatus;
  savedFrame: number;
  targetId: string | null;
  useActiveCamera: boolean;
  cleanViewport: boolean;
  speed: number;
  liveFps: number;
  lastInteraction: string | null;
  play: () => void;
  pause: () => void;
  togglePlayPause: () => void;
  stop: () => void;
  restart: () => void;
  setSpeed: (speed: number) => void;
  setTargetId: (id: string | null) => void;
  setUseActiveCamera: (value: boolean) => void;
  setCleanViewport: (value: boolean) => void;
  setLiveFps: (fps: number) => void;
  setLastInteraction: (msg: string | null) => void;
}

export const usePlayMode = create<PlayModeState>((set, get) => ({
  status: 'stopped',
  savedFrame: 0,
  targetId: null,
  useActiveCamera: false,
  cleanViewport: true,
  speed: 1,
  liveFps: 0,
  lastInteraction: null,

  play: () => {
    const { status, speed } = get();
    if (status === 'playing') return;
    const savedFrame = status === 'stopped' ? clock.frame : get().savedFrame;
    clock.speed = speed;
    clock.onEnded = () => {
      if (get().status === 'playing') {
        audioEngine.stopAll();
        set({ status: 'paused' });
      }
    };
    audioEngine.unlock();
    if (status === 'stopped') {
      getViewportRenderer()?.resetPlayRuntime(savedFrame);
    }
    set({ status: 'playing', savedFrame, lastInteraction: null });
    clock.play();
    const project = useStudio.getState().project;
    if (project?.audioClips?.length) {
      audioEngine.syncPlayback(project.audioClips, clock.frame, clock.fps, true, speed, status === 'stopped');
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
    const { status, savedFrame } = get();
    clock.onEnded = null;
    clock.pause();
    audioEngine.stopAll();
    if (status !== 'stopped') {
      clock.setFrame(savedFrame);
      getViewportRenderer()?.resetPlayRuntime(savedFrame);
    }
    set({ status: 'stopped', liveFps: 0, lastInteraction: null });
  },

  restart: () => {
    const { status, speed } = get();
    const savedFrame = status === 'stopped' ? clock.frame : get().savedFrame;
    clock.speed = speed;
    clock.onEnded = () => {
      if (get().status === 'playing') {
        audioEngine.stopAll();
        set({ status: 'paused' });
      }
    };
    audioEngine.stopAll();
    audioEngine.unlock();
    clock.setFrame(clock.start);
    getViewportRenderer()?.resetPlayRuntime(clock.start);
    set({ status: 'playing', savedFrame, lastInteraction: null });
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

  setTargetId: (targetId) => set({ targetId }),

  setUseActiveCamera: (useActiveCamera) => set({ useActiveCamera }),

  setCleanViewport: (cleanViewport) => set({ cleanViewport }),

  setLiveFps: (liveFps) => set({ liveFps }),

  setLastInteraction: (lastInteraction) => set({ lastInteraction }),
}));
