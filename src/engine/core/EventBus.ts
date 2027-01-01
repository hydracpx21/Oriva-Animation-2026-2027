export type EngineEventMap = {
  'scene:awake': { projectId: string };
  'scene:start': { projectId: string };
  'scene:stop': { projectId: string };
  collision: { aId: string; bId: string; normal: [number, number, number]; point?: [number, number, number]; impulse: number };
  trigger: { aId: string; bId: string; type: 'enter' | 'stay' | 'exit' };
  'ai:state': { objectId: string; from: string; to: string };
  'blueprint:log': { blueprintId: string; source: string; message: string; level: 'info' | 'warn' | 'error' };
  'blueprint:error': { blueprintId: string; source: string; error: string };
  'ps:log': {
    scriptId: string;
    scriptName: string;
    runContext: 'client' | 'server' | 'shared';
    message: string;
    level: 'info' | 'warn';
    line?: number;
  };
  'ps:error': {
    scriptId: string;
    scriptName: string;
    runContext: 'client' | 'server' | 'shared';
    error: string;
    line?: number;
  };
  'asset:loaded': { id: string; kind: 'geometry' | 'texture' | 'material' | 'audio' };
  'asset:disposed': { id: string; kind: 'geometry' | 'texture' | 'material' | 'audio' };
  'net:connected': { roomCode: string | null; playerId: string | null };
  'net:event': { type: string; fromPlayerId: string; payload: unknown };
  custom: { name: string; payload?: unknown };
};

export type EngineEventName = keyof EngineEventMap;
type Listener<K extends EngineEventName> = (payload: EngineEventMap[K]) => void;

/**
 * Typed pub/sub EventBus connecting Physics, AI, Blueprints Visual Scripting, and Audio.
 */
export class EngineEventBus {
  private listeners = new Map<EngineEventName, Set<Listener<any>>>();

  on<K extends EngineEventName>(event: K, fn: Listener<K>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(fn);
    return () => {
      set?.delete(fn);
    };
  }

  emit<K extends EngineEventName>(event: K, payload: EngineEventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set || set.size === 0) return;
    for (const fn of [...set]) {
      try {
        fn(payload);
      } catch {
        // Isolate subscriber exceptions so engine loop stays stable
      }
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}

export const engineEvents = new EngineEventBus();
