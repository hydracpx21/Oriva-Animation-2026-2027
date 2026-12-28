import { useEffect, useRef, useState } from 'react';
import {
  Activity, AudioLines, ChevronUp, Clapperboard, Diamond,
  Minus, Terminal, TrendingUp, X,
} from 'lucide-react';
import { useStudio } from '../../store/studioStore';
import { AnimationEditorPanel } from './AnimationEditorPanel';
import { Timeline } from './Timeline';
import { GraphEditor } from './GraphEditor';
import { AudioLipSyncPanel } from './AudioLipSyncPanel';
import { ConsolePanel } from './AssetsPanel';
import { ProfilerPanel } from './ProfilerPanel';
import { useT } from '../../i18n/useT';
import type { TKey } from '../../i18n';

const TABS: ReadonlyArray<{ id: 'anim' | 'dope' | 'graph' | 'audio' | 'profiler' | 'console'; labelKey: TKey; icon: typeof Clapperboard }> = [
  { id: 'anim', labelKey: 'dockAnim', icon: Clapperboard },
  { id: 'dope', labelKey: 'dockDope', icon: Diamond },
  { id: 'graph', labelKey: 'dockGraph', icon: TrendingUp },
  { id: 'audio', labelKey: 'dockAudio', icon: AudioLines },
  { id: 'profiler', labelKey: 'dockProfiler', icon: Activity },
  { id: 'console', labelKey: 'dockConsole', icon: Terminal },
];

export function BottomDock({
  compact,
  minimized = false,
  onMinimize,
  onExpand,
  onClose,
}: {
  compact?: boolean;
  minimized?: boolean;
  onMinimize?: () => void;
  onExpand?: () => void;
  onClose?: () => void;
}) {
  const tab = useStudio((s) => s.bottomTab);
  const setTab = useStudio((s) => s.setBottomTab);
  const project = useStudio((s) => s.project);
  const selection = useStudio((s) => s.selection);
  const [height, setHeight] = useState(() => (compact ? Math.max(122, Math.min(160, Math.round(window.innerHeight * 0.32))) : Math.max(185, Math.min(248, Math.round(window.innerHeight * 0.28)))));
  useEffect(() => {
    setHeight(
      compact
        ? Math.max(122, Math.min(160, Math.round(window.innerHeight * 0.32)))
        : Math.max(185, Math.min(248, Math.round(window.innerHeight * 0.28))),
    );
  }, [compact]);
  const dragRef = useRef<{ y: number; h: number } | null>(null);
  const audioCount = project?.audioClips?.length ?? 0;
  const actionCount = project?.actions?.length ?? 0;
  const t = useT();

  const handleTabClick = (id: 'anim' | 'dope' | 'graph' | 'audio' | 'profiler' | 'console') => {
    if (minimized) {
      setTab(id);
      onExpand?.();
      return;
    }
    setTab(id);
  };

  return (
    <div
      className={`dock${compact ? ' dock-compact' : ''}${minimized ? ' dock-minimized' : ''}`}
      style={minimized ? undefined : { height }}
    >
      {!minimized && (
        <div
          className="dock-resizer"
          onPointerDown={(e) => {
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            dragRef.current = { y: e.clientY, h: height };
          }}
          onPointerMove={(e) => {
            if (!dragRef.current) return;
            setHeight(Math.max(105, Math.min(window.innerHeight - 170, dragRef.current.h - (e.clientY - dragRef.current.y))));
          }}
          onPointerUp={() => { dragRef.current = null; }}
        />
      )}
      <div className="dock-head">
        <div className="dock-tabs" role="tablist" aria-label="Painéis inferiores">
          {TABS.map((item) => {
            const Icon = item.icon;
            const isActive = tab === item.id && !minimized;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`dock-tab${isActive ? ' active' : ''}`}
                onClick={() => handleTabClick(item.id)}
              >
                <Icon size={11} className="dock-tab-icon" />
                <span>{t(item.labelKey)}</span>
              </button>
            );
          })}
        </div>
        <div className="dock-meta-controls">
          {!minimized && (
            <>
              <span className="badge dock-badge-hide">{actionCount} anim.</span>
              <span className="badge dock-badge-hide">{audioCount} áudio(s)</span>
              <span className="badge dock-badge-hide">{selection.objectIds.length} sel.</span>
            </>
          )}
          {minimized ? (
            onExpand && (
              <button
                type="button"
                className="dock-ctrl-btn"
                title="Expandir painel"
                aria-label="Expandir painel"
                onClick={onExpand}
              >
                <ChevronUp size={13} />
              </button>
            )
          ) : (
            onMinimize && (
              <button
                type="button"
                className="dock-ctrl-btn"
                title="Minimizar painel"
                aria-label="Minimizar painel"
                onClick={onMinimize}
              >
                <Minus size={13} />
              </button>
            )
          )}
          {onClose && (
            <button
              type="button"
              className="dock-ctrl-btn dock-ctrl-close"
              title="Fechar painel"
              aria-label="Fechar painel"
              onClick={onClose}
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>
      {!minimized && (
        <div className="dock-body">
          {tab === 'anim' && <AnimationEditorPanel />}
          {tab === 'dope' && <Timeline mode="dope" />}
          {tab === 'graph' && <GraphEditor />}
          {tab === 'audio' && <AudioLipSyncPanel />}
          {tab === 'profiler' && <ProfilerPanel />}
          {tab === 'console' && <ConsolePanel />}
        </div>
      )}
    </div>
  );
}
