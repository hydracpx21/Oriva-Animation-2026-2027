import { useEffect, useRef, useState } from 'react';
import {
  Activity, AudioLines, Clapperboard, Diamond,
  Terminal, TrendingUp, X,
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

export function BottomDock({ compact, onClose }: {
  compact?: boolean;
  onClose?: () => void;
}) {
  const tab = useStudio((s) => s.bottomTab);
  const setTab = useStudio((s) => s.setBottomTab);
  const project = useStudio((s) => s.project);
  const selection = useStudio((s) => s.selection);
  const [height, setHeight] = useState(compact ? 214 : 284);
  useEffect(() => { setHeight(compact ? 214 : 284); }, [compact]);
  const dragRef = useRef<{ y: number; h: number } | null>(null);
  const audioCount = project?.audioClips?.length ?? 0;
  const actionCount = project?.actions?.length ?? 0;
  const t = useT();

  return (
    <div className="dock" style={{ height }}>
      <div
        style={{ height: 5, cursor: 'ns-resize', background: 'transparent', flex: 'none' }}
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          dragRef.current = { y: e.clientY, h: height };
        }}
        onPointerMove={(e) => {
          if (!dragRef.current) return;
          setHeight(Math.max(150, Math.min(window.innerHeight - 210, dragRef.current.h - (e.clientY - dragRef.current.y))));
        }}
        onPointerUp={() => { dragRef.current = null; }}
      />
      <div className="dock-head">
        <div className="dock-tabs">
          {TABS.map((item) => (
            <button key={item.id} className={`dock-tab${tab === item.id ? ' active' : ''}`} onClick={() => setTab(item.id)}>
              <item.icon size={12} style={{ marginRight: 5, verticalAlign: -2 }} />{t(item.labelKey)}
            </button>
          ))}
        </div>
        <span style={{ flex: 1 }} />
        <span className="badge">{actionCount} anim.</span>
        <span className="badge">{audioCount} áudio(s)</span>
        <span className="badge">{selection.objectIds.length} sel.</span>
        {onClose && <button className="iconbtn" title="Fechar painel" onClick={onClose}><X size={13} /></button>}
      </div>
      <div className="dock-body">
        {tab === 'anim' && <AnimationEditorPanel />}
        {tab === 'dope' && <Timeline mode="dope" />}
        {tab === 'graph' && <GraphEditor />}
        {tab === 'audio' && <AudioLipSyncPanel />}
        {tab === 'profiler' && <ProfilerPanel />}
        {tab === 'console' && <ConsolePanel />}
      </div>
    </div>
  );
}
