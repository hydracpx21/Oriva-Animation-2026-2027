import { useEffect, useRef, useState } from 'react';
import {
  AudioLines, Clapperboard, Diamond,
  Terminal, TrendingUp, X,
} from 'lucide-react';
import { useStudio } from '../../store/studioStore';
import { AnimationEditorPanel } from './AnimationEditorPanel';
import { Timeline } from './Timeline';
import { GraphEditor } from './GraphEditor';
import { AudioLipSyncPanel } from './AudioLipSyncPanel';
import { ConsolePanel } from './AssetsPanel';

const TABS = [
  { id: 'anim', label: 'Animation Editor', icon: Clapperboard },
  { id: 'dope', label: 'Dope Sheet', icon: Diamond },
  { id: 'graph', label: 'Graph Editor', icon: TrendingUp },
  { id: 'audio', label: 'Áudio & Lip Sync', icon: AudioLines },
  { id: 'console', label: 'Console', icon: Terminal },
] as const;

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
          {TABS.map((t) => (
            <button key={t.id} className={`dock-tab${tab === t.id ? ' active' : ''}`} onClick={() => setTab(t.id)}>
              <t.icon size={12} style={{ marginRight: 5, verticalAlign: -2 }} />{t.label}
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
        {tab === 'console' && <ConsolePanel />}
      </div>
    </div>
  );
}
