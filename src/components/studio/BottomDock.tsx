import { useEffect, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useStudio } from '../../store/studioStore';
import { AnimationEditorPanel } from './AnimationEditorPanel';
import { Timeline } from './Timeline';
import { GraphEditor } from './GraphEditor';
import { AudioLipSyncPanel } from './AudioLipSyncPanel';
import { ConsolePanel } from './AssetsPanel';
import { ProfilerPanel } from './ProfilerPanel';
import { useT } from '../../i18n/useT';
import type { TKey } from '../../i18n';

const TABS: ReadonlyArray<{ id: 'anim'; labelKey: TKey; icon: typeof PrismIcons.Filmstrip }> = [
  { id: 'anim', labelKey: 'dockAnim', icon: PrismIcons.Filmstrip },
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
                <PrismIcons.ChevronUp size={13} />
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
                <PrismIcons.Minus size={13} />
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
              <PrismIcons.Xmark size={13} />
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
