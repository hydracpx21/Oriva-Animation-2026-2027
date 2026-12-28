import { useCallback, useEffect, useRef, useState } from 'react';
import { isStandaloneApp } from '../lib/appRuntime';

export type NetworkState = 'online' | 'slow' | 'offline';

interface NetworkInformationLike extends EventTarget {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
}

interface NavigatorWithConnection extends Navigator {
  connection?: NetworkInformationLike;
  mozConnection?: NetworkInformationLike;
  webkitConnection?: NetworkInformationLike;
}

const PROBE_TIMEOUT_MS = 5500;
const SLOW_RTT_THRESHOLD_MS = 1200;
const POLL_ONLINE_MS = 12000;
const POLL_SLOW_MS = 5000;
const POLL_OFFLINE_MS = 4000;

function getConnection(): NetworkInformationLike | undefined {
  if (typeof navigator === 'undefined') return undefined;
  const nav = navigator as NavigatorWithConnection;
  return nav.connection ?? nav.mozConnection ?? nav.webkitConnection;
}

function isConnectionHintSlow(conn: NetworkInformationLike | undefined): boolean {
  if (!conn) return false;
  if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g' || conn.effectiveType === '3g') {
    return true;
  }
  if (typeof conn.rtt === 'number' && conn.rtt >= 800) {
    return true;
  }
  if (typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 1.0) {
    return true;
  }
  return false;
}

export function useNetworkStatus() {
  const [status, setStatus] = useState<NetworkState>(() => {
    if (isStandaloneApp()) return 'online';
    if (typeof navigator !== 'undefined' && !navigator.onLine) return 'offline';
    if (isConnectionHintSlow(getConnection())) return 'slow';
    return 'online';
  });
  const [checking, setChecking] = useState(false);
  const [rttMs, setRttMs] = useState<number | null>(null);
  const [restoredFlash, setRestoredFlash] = useState(false);

  const prevStatusRef = useRef<NetworkState>(status);
  const probeInFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const restoreTimerRef = useRef<number | null>(null);

  const applyStatus = useCallback((next: NetworkState, measuredRtt: number | null) => {
    if (!mountedRef.current) return;
    const prev = prevStatusRef.current;
    prevStatusRef.current = next;
    setStatus(next);
    setRttMs(measuredRtt);

    if (next === 'online' && (prev === 'offline' || prev === 'slow')) {
      setRestoredFlash(true);
      if (restoreTimerRef.current !== null) window.clearTimeout(restoreTimerRef.current);
      restoreTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setRestoredFlash(false);
      }, 3200);
    } else if (next !== 'online') {
      if (restoreTimerRef.current !== null) window.clearTimeout(restoreTimerRef.current);
      setRestoredFlash(false);
    }
  }, []);

  const checkConnection = useCallback(async (manual = false) => {
    if (!mountedRef.current) return;
    // The packaged app has no /api backend: a failed probe must never block the UI.
    if (isStandaloneApp()) {
      applyStatus('online', null);
      if (manual) setChecking(false);
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      applyStatus('offline', null);
      return;
    }
    if (probeInFlightRef.current && !manual) return;

    probeInFlightRef.current = true;
    if (manual) setChecking(true);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    const start = performance.now();

    try {
      const response = await fetch(`/api/health?t=${Date.now()}`, {
        method: 'GET',
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache' },
        signal: controller.signal,
      });
      const elapsed = Math.round(performance.now() - start);
      if (!response.ok) {
        applyStatus('offline', null);
        return;
      }
      const connSlow = isConnectionHintSlow(getConnection());
      if (elapsed >= SLOW_RTT_THRESHOLD_MS || connSlow) {
        applyStatus('slow', elapsed);
      } else {
        applyStatus('online', elapsed);
      }
    } catch {
      applyStatus('offline', null);
    } finally {
      window.clearTimeout(timeoutId);
      probeInFlightRef.current = false;
      if (mountedRef.current && manual) {
        // Keep spinner briefly visible so user sees feedback on fast failures
        window.setTimeout(() => {
          if (mountedRef.current) setChecking(false);
        }, 260);
      }
    }
  }, [applyStatus]);

  useEffect(() => {
    mountedRef.current = true;

    const handleOffline = () => {
      applyStatus('offline', null);
    };

    const handleOnline = () => {
      void checkConnection(false);
    };

    const handleConnectionChange = () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        applyStatus('offline', null);
        return;
      }
      if (isConnectionHintSlow(getConnection())) {
        setStatus((curr) => {
          if (curr === 'offline') return curr;
          prevStatusRef.current = 'slow';
          return 'slow';
        });
      }
      void checkConnection(false);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkConnection(false);
      }
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);

    const conn = getConnection();
    conn?.addEventListener?.('change', handleConnectionChange);

    // Initial real probe on mount
    void checkConnection(false);

    return () => {
      mountedRef.current = false;
      if (restoreTimerRef.current !== null) window.clearTimeout(restoreTimerRef.current);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
      conn?.removeEventListener?.('change', handleConnectionChange);
    };
  }, [applyStatus, checkConnection]);

  useEffect(() => {
    if (isStandaloneApp()) return;
    const intervalMs =
      status === 'offline' ? POLL_OFFLINE_MS : status === 'slow' ? POLL_SLOW_MS : POLL_ONLINE_MS;
    const id = window.setInterval(() => {
      void checkConnection(false);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [status, checkConnection]);

  const retryNow = useCallback(async () => {
    await checkConnection(true);
  }, [checkConnection]);

  return { status, checking, rttMs, restoredFlash, retryNow };
}
