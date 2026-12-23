import { useSyncExternalStore } from 'react';
import { clock } from './clock';

export function useClock() {
  useSyncExternalStore(clock.subscribe, clock.getVersion, clock.getVersion);
  return {
    frame: clock.frame,
    playing: clock.playing,
    fps: clock.fps,
    start: clock.start,
    end: clock.end,
  };
}
