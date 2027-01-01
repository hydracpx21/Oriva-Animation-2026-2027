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

const DOCK_STORAGE_KEY = 'prism:dock:height:v1';

function defaultDockHeight(compact?: boolean) {
  return compact
    ? Math.max(122, Math.min(156, Math.round(window.innerHeight * 0.27)))
    : Math.max(180, Math.min(228, Math.round(window.innerHeight * 0.24)));
}

function readStoredDockHeight(compact?: boolean) {
  try {
    const raw = window.localStorage.getItem(`${DOCK_STORAGE_KEY}:${compact ? 'compact' : 'desktop'}`);
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed >= 104 && parsed <= window.innerHeight - 160) {
      return Math.round(parsed);
    }
  } catch {
    // ignore storage errors
  }
  return defaultDockHeight(compact);
}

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
  const [height, setHeight] = useState(() => readStoredDockHeight(compact));
  const [isDragging, setIsDragging] = useState(false);
  useEffect(() => {
    setHeight(readStoredDockHeight(compact));
  }, [compact]);
  useEffect(() => {
    try {
      window.localStorage.setItem(`${DOCK_STORAGE_KEY}:${compact ? 'compact' : 'desktop'}`, String(Math.round(height)));
    } catch {
      // ignore storage errors
    }
  }, [height, compact]);
  useEffect(() => {
    const onResize = () => {
      const maxH = Math.max(120, window.innerHeight - 170);
      setHeight((prev) => Math.max(104, Math.min(maxH, prev)));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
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
      className={`dock${compact ? ' dock-compact' : ''}${minimized ? ' dock-minimized' : ''}${isDragging ? ' is-resizing' : ''}`}
      style={minimized ? undefined : { height }}
    >
      {!minimized && (
        <div
          className={`dock-resizer${isDragging ? ' is-dragging' : ''}`}
          role="separator"
          aria-orientation="horizontal"
          aria-label="Redimensionar painel inferior"
          aria-valuenow={Math.round(height)}
          tabIndex={0}
          title="Arraste para redimensionar · Duplo clique para restaurar"
          onDoubleClick={() => setHeight(defaultDockHeight(compact))}
          onKeyDown={(e) => {
            const maxH = Math.max(120, window.innerHeight - 170);
            if (e.key === 'ArrowUp') { e.preventDefault(); setHeight((h) => Math.min(maxH, h + 16)); }
            if (e.key === 'ArrowDown') { e.preventDefault(); setHeight((h) => Math.max(104, h - 16)); }
          }}
          onPointerDown={(e) => {
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            dragRef.current = { y: e.clientY, h: height };
            setIsDragging(true);
          }}
          onPointerMove={(e) => {
            if (!dragRef.current) return;
            setHeight(Math.round(Math.max(104, Math.min(window.innerHeight - 170, dragRef.current.h - (e.clientY - dragRef.current.y)))));
          }}
          onPointerUp={() => { dragRef.current = null; setIsDragging(false); }}
          onPointerCancel={() => { dragRef.current = null; setIsDragging(false); }}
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
                <PrismIcons.ChevronDown size={12} />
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
