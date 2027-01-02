import { create } from 'zustand';
import { isStandaloneApp } from '../lib/appRuntime';

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

const AUTO_SYNC_KEY = 'prism:sync_auto_v1';
const PENDING_PREFIX = 'prism:sync_pending:';

function readBool(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === 'true';
  } catch {
    return fallback;
  }
}

function writeBool(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? 'true' : 'false');
  } catch { /* ignore */ }
}

function readPending(userId: string | null): string[] {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(`${PENDING_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && id.length > 0) : [];
  } catch {
    return [];
  }
}

function writePending(userId: string | null, ids: string[]): void {
  if (!userId) return;
  try {
    if (ids.length === 0) {
      localStorage.removeItem(`${PENDING_PREFIX}${userId}`);
    } else {
      localStorage.setItem(`${PENDING_PREFIX}${userId}`, JSON.stringify(ids));
    }
  } catch { /* ignore */ }
}

interface SyncState {
  status: SyncStatus;
  lastSyncedAt: number | null;
  pendingIds: string[];
  lastError: string | null;
  serverOnline: boolean;
  latencyMs: number | null;
  checkingHealth: boolean;
  autoSync: boolean;
  activeUserId: string | null;
  bindUser: (userId: string | null) => void;
  setStatus: (status: SyncStatus, error?: string | null) => void;
  markSynced: (ts?: number) => void;
  markPending: (projectId: string, userId?: string | null) => void;
  clearPending: (projectId: string, userId?: string | null) => void;
  setAutoSync: (enabled: boolean) => void;
  pingServer: () => Promise<{ online: boolean; latencyMs: number | null }>;
}

export const useSyncStore = create<SyncState>((set, get) => ({
  status: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'idle',
  lastSyncedAt: null,
  pendingIds: [],
  lastError: null,
  serverOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  latencyMs: null,
  checkingHealth: false,
  autoSync: readBool(AUTO_SYNC_KEY, true),
  activeUserId: null,

  bindUser: (userId) => {
    if (get().activeUserId === userId) return;
    set({
      activeUserId: userId,
      pendingIds: readPending(userId),
      lastSyncedAt: null,
      lastError: null,
      status: userId ? (typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'idle') : 'idle',
    });
  },

  setStatus: (status, error = null) => set({ status, lastError: error }),

  markSynced: (ts = Date.now()) => set({
    status: get().pendingIds.length > 0 ? 'offline' : 'synced',
    lastSyncedAt: ts,
    lastError: null,
    serverOnline: true,
  }),

  markPending: (projectId, userId) => {
    const uid = userId ?? get().activeUserId;
    const current = uid === get().activeUserId ? get().pendingIds : readPending(uid);
    if (current.includes(projectId)) return;
    const next = [...current, projectId];
    writePending(uid, next);
    if (uid === get().activeUserId) {
      set({ pendingIds: next });
    }
  },

  clearPending: (projectId, userId) => {
    const uid = userId ?? get().activeUserId;
    const current = uid === get().activeUserId ? get().pendingIds : readPending(uid);
    if (!current.includes(projectId)) return;
    const next = current.filter((id) => id !== projectId);
    writePending(uid, next);
    if (uid === get().activeUserId) {
      set({ pendingIds: next });
    }
  },

  setAutoSync: (enabled) => {
    writeBool(AUTO_SYNC_KEY, enabled);
    set({ autoSync: enabled });
  },

  pingServer: async () => {
    if (isStandaloneApp()) {
      set({ serverOnline: false, latencyMs: null, checkingHealth: false, status: 'offline' });
      return { online: false, latencyMs: null };
    }
    set({ checkingHealth: true });
    const started = performance.now();
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch('/api/health', {
        method: 'GET',
        cache: 'no-store',
        headers: { 'X-Requested-With': 'Prism' },
        signal: controller.signal,
      });
      const elapsed = Math.max(1, Math.round(performance.now() - started));
      if (!res.ok) {
        set({ serverOnline: false, latencyMs: null, checkingHealth: false, status: 'error', lastError: `Servidor respondeu HTTP ${res.status}.` });
        return { online: false, latencyMs: null };
      }
      set((s) => ({
        serverOnline: true,
        latencyMs: elapsed,
        checkingHealth: false,
        status: s.status === 'offline' ? 'idle' : s.status,
        lastError: s.status === 'offline' ? null : s.lastError,
      }));
      return { online: true, latencyMs: elapsed };
    } catch {
      set({ serverOnline: false, latencyMs: null, checkingHealth: false, status: 'offline', lastError: 'Sem conexão com o servidor.' });
      return { online: false, latencyMs: null };
    } finally {
      window.clearTimeout(timer);
    }
  },
}));
