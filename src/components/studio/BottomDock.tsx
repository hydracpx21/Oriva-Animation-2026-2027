import { useEffect, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useStudio } from '../../store/studioStore';
import { AnimationEditorPanel } from './AnimationEditorPanel';
import { Timeline } from './Timeline';
import { GraphEditor } from './GraphEditor';
import { AudioLipSyncPanel } from './AudioLipSyncPanel';
import { ConsolePanel } from './AssetsPanel';
import { ProfilerPanel } from './ProfilerPanel';
import { ShaderDockPanel } from './ShaderDockPanel';
import { SystemsPanel } from './SystemsPanel';
import { useT } from '../../i18n/useT';
import type { TKey } from '../../i18n';

export type BottomDockTabId = 'console' | 'profiler' | 'systems' | 'audio' | 'anim' | 'shader' | 'dope' | 'graph';

const TABS: ReadonlyArray<{ id: 'console' | 'profiler' | 'systems' | 'audio' | 'anim' | 'shader'; labelKey: TKey; icon: typeof PrismIcons.Terminal }> = [
  { id: 'console', labelKey: 'dockConsole', icon: PrismIcons.Terminal },
  { id: 'systems', labelKey: 'dockSystems', icon: PrismIcons.Sliders },
  { id: 'profiler', labelKey: 'dockProfiler', icon: PrismIcons.Bug },
  { id: 'audio', labelKey: 'dockAudio', icon: PrismIcons.Volume },
  { id: 'anim', labelKey: 'dockAnim', icon: PrismIcons.Filmstrip },
  { id: 'shader', labelKey: 'dockShader', icon: PrismIcons.Droplet },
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
  const logCount = useStudio((s) => s.console.length);
  const [height, setHeight] = useState(() =>
    compact
      ? Math.max(118, Math.min(148, Math.round(window.innerHeight * 0.28)))
      : Math.max(168, Math.min(212, Math.round(window.innerHeight * 0.24))),
  );
  useEffect(() => {
    setHeight(
      compact
        ? Math.max(118, Math.min(148, Math.round(window.innerHeight * 0.28)))
        : Math.max(168, Math.min(212, Math.round(window.innerHeight * 0.24))),
    );
  }, [compact]);
  const dragRef = useRef<{ y: number; h: number } | null>(null);
  const t = useT();

  const handleTabClick = (id: 'console' | 'profiler' | 'systems' | 'audio' | 'anim' | 'shader') => {
    if (minimized) {
      setTab(id);
      onExpand?.();
      return;
    }
    if (tab === id) {
      onMinimize?.();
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
            setHeight(Math.max(104, Math.min(window.innerHeight - 170, dragRef.current.h - (e.clientY - dragRef.current.y))));
          }}
          onPointerUp={() => { dragRef.current = null; }}
        />
      )}
      <div className="dock-head">
        <div className="dock-tabs" role="tablist" aria-label="Ferramentas inferiores">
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
                {item.id === 'console' && logCount > 0 && (
                  <span className="dock-tab-count">{logCount}</span>
                )}
              </button>
            );
          })}
        </div>
        <div className="dock-meta-controls">
          {minimized ? (
            onExpand && (
              <button
                type="button"
                className="dock-ctrl-btn"
                title="Expandir painel inferior"
                aria-label="Expandir painel inferior"
                onClick={onExpand}
              >
                <PrismIcons.ChevronUp size={12} />
              </button>
            )
          ) : (
            onMinimize && (
              <button
                type="button"
                className="dock-ctrl-btn"
                title="Minimizar painel inferior"
                aria-label="Minimizar painel inferior"
                onClick={onMinimize}
              >
                <PrismIcons.Minus size={12} />
              </button>
            )
          )}
          {onClose && (
            <button
              type="button"
              className="dock-ctrl-btn dock-ctrl-close"
              title="Ocultar barra inferior"
              aria-label="Ocultar barra inferior"
              onClick={onClose}
            >
              <PrismIcons.Xmark size={12} />
            </button>
          )}
        </div>
      </div>
      {!minimized && (
        <div className="dock-body">
          {tab === 'console' && <ConsolePanel />}
          {tab === 'systems' && <SystemsPanel />}
          {tab === 'profiler' && <ProfilerPanel />}
          {tab === 'audio' && <AudioLipSyncPanel />}
          {tab === 'anim' && <AnimationEditorPanel />}
          {tab === 'shader' && <ShaderDockPanel />}
          {tab === 'dope' && <Timeline mode="dope" />}
          {tab === 'graph' && <GraphEditor />}
        </div>
      )}
    </div>
  );
}
