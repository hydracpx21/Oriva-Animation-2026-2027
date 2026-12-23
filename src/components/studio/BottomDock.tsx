import { useEffect, useRef, useState } from 'react';
import { Boxes, Film, Layers, Pause, Play, SkipBack, SkipForward, Terminal, Workflow, X } from 'lucide-react';
import { useStudio, activeAction } from '../../store/studioStore';
import { clock } from '../../store/clock';
import { useClock } from '../../store/useClock';
import { Timeline } from './Timeline';
import { GraphEditor } from './GraphEditor';
import { AssetsPanel, ConsolePanel } from './AssetsPanel';

const TABS = [
  { id: 'timeline', label: 'Linha do tempo', icon: Film },
  { id: 'dope', label: 'Dope Sheet', icon: Layers },
  { id: 'graph', label: 'Graph Editor', icon: Workflow },
  { id: 'assets', label: 'Arquivos', icon: Boxes },
  { id: 'console', label: 'Console', icon: Terminal },
] as const;

export function BottomDock({ onImportModel, onExport, onExportProject, compact, onClose }: {
  onImportModel: () => void; onExport: (fmt: 'glb' | 'obj') => void; onExportProject: () => void;
  compact?: boolean; onClose?: () => void;
}) {
  const tab = useStudio((s) => s.bottomTab);
  const setTab = useStudio((s) => s.setBottomTab);
  const project = useStudio((s) => s.project);
  const selection = useStudio((s) => s.selection);
  const [height, setHeight] = useState(compact ? 168 : 248);
  useEffect(() => { setHeight(compact ? 168 : 248); }, [compact]);
  const dragRef = useRef<{ y: number; h: number } | null>(null);
  const { frame, playing } = useClock();
  const action = activeAction(project);
  const keys = action?.tracks.reduce((a, t) => a + t.keys.length, 0) ?? 0;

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
          setHeight(Math.max(120, Math.min(window.innerHeight - 260, dragRef.current.h - (e.clientY - dragRef.current.y))));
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
        <div className="row" style={{ gap: 2, marginRight: 8 }}>
          <button className="iconbtn" title="Início" onClick={() => clock.setFrame(0)}><SkipBack size={13} /></button>
          <button className="iconbtn" title={playing ? 'Pausar' : 'Reproduzir'} onClick={() => clock.toggle()}>
            {playing ? <Pause size={13} /> : <Play size={13} />}
          </button>
          <button className="iconbtn" title="Fim" onClick={() => clock.setFrame(project?.render.frameEnd ?? 120)}><SkipForward size={13} /></button>
          <span className="badge mono" style={{ minWidth: 48, justifyContent: 'center' }}>{Math.round(frame)}</span>
        </div>
        <span className="badge">{action?.name ?? 'Ação'}</span>
        <span className="badge">{keys} keyframes</span>
        <span className="badge">{selection.objectIds.length} selecionado(s)</span>
        {onClose && <button className="iconbtn" title="Fechar painel" onClick={onClose}><X size={13} /></button>}
      </div>
      <div className="dock-body">
        {tab === 'timeline' && <Timeline mode="timeline" />}
        {tab === 'dope' && <Timeline mode="dope" />}
        {tab === 'graph' && <GraphEditor />}
        {tab === 'assets' && <AssetsPanel onImportModel={onImportModel} onExport={onExport} onExportProject={onExportProject} />}
        {tab === 'console' && <ConsolePanel />}
      </div>
    </div>
  );
}
