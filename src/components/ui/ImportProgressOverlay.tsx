import React from 'react';
import { PrismIcons } from './PrismIcons';
import { useImportProgress } from '../../store/importProgressStore';

export function ImportProgressOverlay() {
  const tasks = useImportProgress((s) => s.tasks);
  if (!tasks.length) return null;
  const active = tasks[tasks.length - 1];
  const pct = active.progress >= 0 ? Math.max(4, Math.min(100, Math.round(active.progress))) : null;

  return (
    <div
      className="fixed bottom-4 right-4 z-[9999] w-[min(340px,calc(100vw-32px))] rounded-xl border border-white/15 bg-[#0e1118]/95 p-3.5 text-[#edf2f7] shadow-2xl pointer-events-auto"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-2.5">
        <PrismIcons.Refresh size={16} className="shrink-0 animate-spin text-[#4da3ff]" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold">
            <span className="truncate">{active.label}</span>
            {pct !== null && (
              <span className="tabular-nums text-[11px] font-medium text-[#93c5fd] shrink-0">
                {pct}%
              </span>
            )}
          </div>
          {active.detail && (
            <p className="mt-0.5 truncate text-[11px] text-[#94a3b8]">
              {active.detail}
            </p>
          )}
        </div>
      </div>
      <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
        <div
          className="h-full rounded-full bg-[#4da3ff] transition-[width] duration-150"
          style={{ width: pct !== null ? `${pct}%` : '45%' }}
        />
      </div>
      {tasks.length > 1 && (
        <p className="mt-1.5 text-[10px] text-[#94a3b8] tabular-nums">
          +{tasks.length - 1} {tasks.length - 1 === 1 ? 'tarefa na fila' : 'tarefas na fila'}
        </p>
      )}
    </div>
  );
}
