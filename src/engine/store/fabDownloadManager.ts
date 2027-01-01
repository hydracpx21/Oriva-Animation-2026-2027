import { create } from 'zustand';
import type { FabListingSummary, StoreCategoryId } from './fabStoreClient';

export type FabDownloadStatus =
  | 'checking'
  | 'downloading'
  | 'extracting'
  | 'installing'
  | 'installed'
  | 'cancelled'
  | 'error';

export interface FabDownloadJob {
  id: string;
  listingUid: string;
  title: string;
  creator: string;
  thumbnailUrl: string | null;
  category: StoreCategoryId;
  formatCode: string;
  formatName: string;
  fileUid: string;
  fileName: string;
  licenseLabel: string;
  isFree: boolean;
  status: FabDownloadStatus;
  phaseLabel: string;
  loadedBytes: number;
  totalBytes: number;
  speedBps: number;
  startedAt: number;
  finishedAt: number | null;
  error: string | null;
  installedRecordId: string | null;
  libraryItemId: string | null;
  importedObjectCount: number;
  projectId: string | null;
  projectName: string | null;
}

export interface FabInstalledAssetRecord {
  id: string;
  listingUid: string;
  libraryItemId: string | null;
  title: string;
  creator: string;
  thumbnailUrl: string | null;
  category: StoreCategoryId;
  formatCode: string;
  formatName: string;
  fileUid: string;
  fileName: string;
  fileSize: number;
  licenseLabel: string;
  isFree: boolean;
  installedAt: number;
  projectId: string | null;
  projectName: string | null;
  objectCount: number;
  fabUrl: string;
}

const INSTALLED_STORAGE_KEY = 'prism:fab:installed:v1';

function loadInstalledRecords(): FabInstalledAssetRecord[] {
  try {
    const raw = window.localStorage.getItem(INSTALLED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x) => x && typeof x.id === 'string' && typeof x.listingUid === 'string');
  } catch {
    return [];
  }
}

function saveInstalledRecords(items: FabInstalledAssetRecord[]) {
  try {
    window.localStorage.setItem(INSTALLED_STORAGE_KEY, JSON.stringify(items.slice(0, 200)));
  } catch {
    // ignore quota errors
  }
}

const abortControllers = new Map<string, AbortController>();

interface FabDownloadStoreState {
  jobs: FabDownloadJob[];
  installed: FabInstalledAssetRecord[];
  createJob: (meta: {
    listing: FabListingSummary;
    formatCode: string;
    formatName: string;
    fileUid: string;
    fileName: string;
    totalBytes: number;
    projectId: string | null;
    projectName: string | null;
  }) => { jobId: string; signal: AbortSignal };
  updateJob: (jobId: string, patch: Partial<FabDownloadJob>) => void;
  cancelJob: (jobId: string) => void;
  removeJob: (jobId: string) => void;
  clearFinishedJobs: () => void;
  recordInstalled: (record: Omit<FabInstalledAssetRecord, 'id' | 'installedAt'>) => FabInstalledAssetRecord;
  removeInstalled: (recordId: string) => FabInstalledAssetRecord | null;
}

function primaryLicenseLabel(item: FabListingSummary): string {
  const lic = item.licenses[0];
  if (!lic) return item.isFree ? 'Gratuito Fab' : 'Padrão Fab';
  if (lic.isCc0) return 'CC0';
  if (lic.isCc) return 'CC BY 4.0';
  return `Fab ${lic.name || 'Standard'}`;
}

export const useFabDownloads = create<FabDownloadStoreState>((set, get) => ({
  jobs: [],
  installed: typeof window !== 'undefined' ? loadInstalledRecords() : [],

  createJob: ({ listing, formatCode, formatName, fileUid, fileName, totalBytes, projectId, projectName }) => {
    const jobId = `fdl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const controller = new AbortController();
    abortControllers.set(jobId, controller);

    const job: FabDownloadJob = {
      id: jobId,
      listingUid: listing.uid,
      title: listing.title,
      creator: listing.creator,
      thumbnailUrl: listing.thumbnailSmallUrl ?? listing.thumbnailUrl,
      category: listing.prismCategory,
      formatCode,
      formatName,
      fileUid,
      fileName,
      licenseLabel: primaryLicenseLabel(listing),
      isFree: listing.isFree,
      status: 'checking',
      phaseLabel: 'Verificando licença e acesso na Fab…',
      loadedBytes: 0,
      totalBytes,
      speedBps: 0,
      startedAt: Date.now(),
      finishedAt: null,
      error: null,
      installedRecordId: null,
      libraryItemId: null,
      importedObjectCount: 0,
      projectId,
      projectName,
    };

    set((s) => ({ jobs: [job, ...s.jobs].slice(0, 40) }));
    return { jobId, signal: controller.signal };
  },

  updateJob: (jobId, patch) => {
    if (patch.status === 'installed' || patch.status === 'cancelled' || patch.status === 'error') {
      abortControllers.delete(jobId);
    }
    set((s) => ({
      jobs: s.jobs.map((j) => (j.id === jobId ? { ...j, ...patch } : j)),
    }));
  },

  cancelJob: (jobId) => {
    const ctrl = abortControllers.get(jobId);
    if (ctrl) {
      ctrl.abort();
      abortControllers.delete(jobId);
    }
    set((s) => ({
      jobs: s.jobs.map((j) =>
        j.id === jobId && (j.status === 'checking' || j.status === 'downloading' || j.status === 'extracting' || j.status === 'installing')
          ? {
              ...j,
              status: 'cancelled',
              phaseLabel: 'Download cancelado',
              speedBps: 0,
              finishedAt: Date.now(),
            }
          : j,
      ),
    }));
  },

  removeJob: (jobId) => {
    const ctrl = abortControllers.get(jobId);
    if (ctrl) {
      ctrl.abort();
      abortControllers.delete(jobId);
    }
    set((s) => ({ jobs: s.jobs.filter((j) => j.id !== jobId) }));
  },

  clearFinishedJobs: () => {
    set((s) => ({
      jobs: s.jobs.filter(
        (j) => j.status === 'checking' || j.status === 'downloading' || j.status === 'extracting' || j.status === 'installing',
      ),
    }));
  },

  recordInstalled: (input) => {
    const record: FabInstalledAssetRecord = {
      ...input,
      id: `fin_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      installedAt: Date.now(),
    };
    const next = [record, ...get().installed.filter((r) => !(r.listingUid === record.listingUid && r.fileUid === record.fileUid))];
    saveInstalledRecords(next);
    set({ installed: next });
    return record;
  },

  removeInstalled: (recordId) => {
    const target = get().installed.find((r) => r.id === recordId) ?? null;
    if (!target) return null;
    const next = get().installed.filter((r) => r.id !== recordId);
    saveInstalledRecords(next);
    set({ installed: next });
    return target;
  },
}));

export function isJobActive(status: FabDownloadStatus): boolean {
  return status === 'checking' || status === 'downloading' || status === 'extracting' || status === 'installing';
}

export function formatSpeed(bps: number): string {
  if (!bps || bps <= 0) return '';
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function formatInstalledDate(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}
