import { create } from 'zustand';

export interface ImportTaskStatus {
  id: string;
  label: string;
  detail: string;
  progress: number; // 0..100 or -1 for indeterminate
}

interface ImportProgressStore {
  tasks: ImportTaskStatus[];
  startTask: (id: string, label: string, detail?: string, progress?: number) => void;
  updateTask: (id: string, patch: Partial<Omit<ImportTaskStatus, 'id'>>) => void;
  finishTask: (id: string) => void;
}

export const useImportProgress = create<ImportProgressStore>((set) => ({
  tasks: [],
  startTask: (id, label, detail = '', progress = 0) => set((s) => ({
    tasks: [...s.tasks.filter((t) => t.id !== id), { id, label, detail, progress }],
  })),
  updateTask: (id, patch) => set((s) => ({
    tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)),
  })),
  finishTask: (id) => set((s) => ({
    tasks: s.tasks.filter((t) => t.id !== id),
  })),
}));

export async function runWithImportProgress<T>(
  label: string,
  fn: (report: (detail: string, progress?: number) => void) => Promise<T>,
): Promise<T> {
  const id = `imp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const store = useImportProgress.getState();
  store.startTask(id, label, 'Iniciando…', 5);
  try {
    return await fn((detail, progress) => {
      useImportProgress.getState().updateTask(id, {
        detail,
        ...(typeof progress === 'number' ? { progress: Math.max(0, Math.min(100, progress)) } : {}),
      });
    });
  } finally {
    useImportProgress.getState().finishTask(id);
  }
}
