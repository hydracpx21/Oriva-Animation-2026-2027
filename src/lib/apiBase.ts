import { Capacitor } from '@capacitor/core';

const STORAGE_KEY = 'ps.api.base';
const BUILD_BASE = normalizeBase((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.['VITE_PS_API_BASE']);

function normalizeBase(raw: string | undefined | null): string {
  const value = (raw ?? '').trim();
  if (!value) return '';
  const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  return withScheme.replace(/\/+$/, '');
}

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** Explicit runtime override (Settings > Rede). */
export function getStoredApiBase(): string {
  try {
    return normalizeBase(localStorage.getItem(STORAGE_KEY));
  } catch {
    return '';
  }
}

/**
 * Base URL of the PS Engine backend used by the app.
 * Empty string means "same origin" (web and desktop, where the server is bundled).
 */
export function getApiBase(): string {
  const stored = getStoredApiBase();
  if (stored) return stored;
  return isNativeApp() ? BUILD_BASE : '';
}

export function setApiBase(raw: string): void {
  try {
    const value = normalizeBase(raw);
    if (value) localStorage.setItem(STORAGE_KEY, value);
    else localStorage.removeItem(STORAGE_KEY);
  } catch { /* ignore storage restrictions */ }
}

export function hasRemoteApi(): boolean {
  return getApiBase() !== '';
}

export function apiUrl(path: string): string {
  const base = getApiBase();
  if (!base || !path.startsWith('/api/')) return path;
  return `${base}${path}`;
}

export function wsUrl(path: string): string {
  const base = getApiBase();
  if (!base || !path.startsWith('/')) return path;
  return `${base.replace(/^http/i, 'ws')}${path}`;
}

export interface ApiProbeResult {
  ok: boolean;
  latencyMs: number | null;
  base: string;
  message: string;
}

export async function probeApiBase(base: string): Promise<ApiProbeResult> {
  const target = normalizeBase(base);
  const url = `${target || ''}/api/health`;
  if (!target && !/^https?:$/.test(window.location.protocol)) {
    return { ok: false, latencyMs: null, base: target, message: 'Servidor integrado indisponível neste build.' };
  }
  const started = performance.now();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'include',
      headers: { 'X-Requested-With': 'Prism' },
      signal: controller.signal,
    });
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    if (!res.ok) return { ok: false, latencyMs, base: target, message: `Servidor respondeu HTTP ${res.status}.` };
    return { ok: true, latencyMs, base: target, message: `Conectado em ${latencyMs} ms.` };
  } catch {
    return { ok: false, latencyMs: null, base: target, message: 'Não foi possível conectar ao servidor.' };
  } finally {
    window.clearTimeout(timer);
  }
}

let installed = false;

/**
 * Native builds serve the UI from https://localhost, so relative /api and /ws
 * requests must be rewritten to the configured backend. Installed once at boot.
 */
export function installApiBaseInterceptors(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  const originalFetch = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const base = getApiBase();
    if (!base) return originalFetch(input, init);

    const rewrite = (url: string): string => (url.startsWith('/api/') ? `${base}${url}` : url);

    if (typeof input === 'string') {
      const url = rewrite(input);
      if (url === input) return originalFetch(input, init);
      return originalFetch(url, withCrossOriginDefaults(init));
    }

    if (input instanceof Request) {
      const url = new URL(input.url, window.location.href);
      if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) {
        return originalFetch(input, init);
      }
      const next = new Request(`${base}${url.pathname}${url.search}`, input);
      return originalFetch(next, withCrossOriginDefaults(init));
    }

    return originalFetch(input, init);
  }) as typeof window.fetch;

  const NativeWebSocket = window.WebSocket;
  class RemappedWebSocket extends NativeWebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      const raw = String(url);
      const base = getApiBase();
      const target = base && raw.startsWith('/ws/') ? `${base.replace(/^http/i, 'ws')}${raw}` : raw;
      super(target, protocols);
    }
  }
  window.WebSocket = RemappedWebSocket as unknown as typeof WebSocket;

  if (typeof window.EventSource === 'function') {
    const NativeEventSource = window.EventSource;
    class RemappedEventSource extends NativeEventSource {
      constructor(url: string | URL, config?: EventSourceInit) {
        const raw = String(url);
        const base = getApiBase();
        super(base && raw.startsWith('/api/') ? `${base}${raw}` : raw, config);
      }
    }
    window.EventSource = RemappedEventSource as unknown as typeof EventSource;
  }
}

function withCrossOriginDefaults(init?: RequestInit): RequestInit {
  const headers = new Headers(init?.headers);
  if (!headers.has('X-Requested-With')) headers.set('X-Requested-With', 'Prism');
  return { credentials: 'include', ...init, headers };
}
