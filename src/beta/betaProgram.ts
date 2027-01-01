import { create } from 'zustand';

/**
 * Official beta window. The tests run until 01/02/2027 (America/Sao_Paulo);
 * once that instant passes the program is closed for every build, without a
 * server round-trip.
 */
export const BETA_STARTED_AT = '2026-12-28T00:00:00-03:00';
export const BETA_ENDS_AT = '2027-02-01T00:00:00-03:00';
export const BETA_ENDS_LABEL = '01/02/2027';
export const BETA_STARTED_LABEL = '28/12/2026';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const ACK_KEY = 'prism.beta.endedAcknowledged';

export type BetaPhase = 'beta' | 'ended';

export interface BetaStatus {
  phase: BetaPhase;
  startedAt: number;
  endsAt: number;
  daysLeft: number;
  hoursLeft: number;
}

export function getBetaStatus(now: number = Date.now()): BetaStatus {
  const endsAt = Date.parse(BETA_ENDS_AT);
  const startedAt = Date.parse(BETA_STARTED_AT);
  const remaining = endsAt - now;
  if (remaining <= 0) {
    return { phase: 'ended', startedAt, endsAt, daysLeft: 0, hoursLeft: 0 };
  }
  return {
    phase: 'beta',
    startedAt,
    endsAt,
    daysLeft: Math.ceil(remaining / DAY_MS),
    hoursLeft: Math.ceil(remaining / HOUR_MS),
  };
}

export function formatBetaCountdown(status: BetaStatus): string {
  if (status.phase === 'ended') return 'Beta encerrado';
  if (status.daysLeft <= 1) return `${status.hoursLeft}h restantes`;
  return `${status.daysLeft} dias restantes`;
}

function readAcknowledged(): boolean {
  try {
    return localStorage.getItem(ACK_KEY) === BETA_ENDS_AT;
  } catch {
    return false;
  }
}

interface BetaProgramState {
  open: boolean;
  endedAcknowledged: boolean;
  openProgram: () => void;
  closeProgram: () => void;
  acknowledgeEnded: () => void;
}

export const useBetaProgram = create<BetaProgramState>((set) => ({
  open: false,
  endedAcknowledged: readAcknowledged(),
  openProgram: () => set({ open: true }),
  closeProgram: () => set({ open: false }),
  acknowledgeEnded: () => {
    try {
      localStorage.setItem(ACK_KEY, BETA_ENDS_AT);
    } catch { /* storage may be unavailable */ }
    set({ open: false, endedAcknowledged: true });
  },
}));
