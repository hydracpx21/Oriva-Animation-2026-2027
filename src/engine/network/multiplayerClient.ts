import { apiUrl } from '../../lib/apiBase';
export interface MpPlayer {
  id: string;
  name: string;
  team: 'blue' | 'red' | 'neutral';
  position: [number, number, number];
  rotation: [number, number, number];
  velocity: [number, number, number];
  hp: number;
  score: number;
  anim: string;
  updatedAt: number;
}

export interface MpReplicatedEntityDto {
  id: string;
  ownerId: string;
  kind: string;
  state: Record<string, unknown>;
  updatedAt: number;
}

export interface MpRoomSnapshot {
  code: string;
  name: string;
  gameStyle: string;
  maxPlayers: number;
  playerCount: number;
  createdAt: number;
  updatedAt: number;
  players: MpPlayer[];
  entities?: MpReplicatedEntityDto[];
}

export interface MpStreamEvent {
  type: 'init' | 'player:joined' | 'player:state' | 'player:event' | 'player:left';
  data: any;
}

async function jsonReq<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(typeof data?.error === 'string' ? data.error : `HTTP ${res.status}`);
  }
  return data as T;
}

export const multiplayerClient = {
  listRooms(): Promise<{ ok: boolean; rooms: Array<Omit<MpRoomSnapshot, 'players'>> }> {
    return jsonReq('/api/mp/rooms');
  },
  createRoom(opts: { name?: string; code?: string; gameStyle?: string; maxPlayers?: number }): Promise<{ ok: boolean; room: MpRoomSnapshot }> {
    return jsonReq('/api/mp/rooms', { method: 'POST', body: JSON.stringify(opts) });
  },
  joinRoom(
    code: string,
    opts: { name?: string; playerId?: string; team?: MpPlayer['team']; position?: [number, number, number] },
  ): Promise<{ ok: boolean; playerId: string; player: MpPlayer; room: MpRoomSnapshot }> {
    return jsonReq(`/api/mp/rooms/${encodeURIComponent(code)}/join`, {
      method: 'POST',
      body: JSON.stringify(opts),
    });
  },
  sendState(
    code: string,
    playerId: string,
    patch: Partial<Pick<MpPlayer, 'position' | 'rotation' | 'velocity' | 'hp' | 'score' | 'anim'>>,
  ): Promise<{ ok: boolean; player: MpPlayer }> {
    return jsonReq(`/api/mp/rooms/${encodeURIComponent(code)}/state`, {
      method: 'POST',
      body: JSON.stringify({ playerId, ...patch }),
    });
  },
  sendEvent(code: string, playerId: string, type: string, payload?: unknown): Promise<{ ok: boolean }> {
    return jsonReq(`/api/mp/rooms/${encodeURIComponent(code)}/event`, {
      method: 'POST',
      body: JSON.stringify({ playerId, type, payload }),
    });
  },
  leaveRoom(code: string, playerId: string): Promise<{ ok: boolean }> {
    return jsonReq(`/api/mp/rooms/${encodeURIComponent(code)}/leave`, {
      method: 'POST',
      body: JSON.stringify({ playerId }),
    });
  },
  subscribeRoom(code: string, onEvent: (ev: MpStreamEvent) => void): () => void {
    const es = new EventSource(apiUrl(`/api/mp/rooms/${encodeURIComponent(code)}/stream`));
    const bind = (type: MpStreamEvent['type']) => {
      es.addEventListener(type, (e) => {
        try {
          onEvent({ type, data: JSON.parse((e as MessageEvent).data) });
        } catch {
          // Ignore malformed event
        }
      });
    };
    bind('init');
    bind('player:joined');
    bind('player:state');
    bind('player:event');
    bind('player:left');
    return () => {
      es.close();
    };
  },
};
