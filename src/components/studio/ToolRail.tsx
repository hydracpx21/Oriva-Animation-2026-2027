import {
  ArrowUpFromLine, Bone, Box, Brush, CircleDashed, Component, Expand, FlipHorizontal2,
  Grid2x2, Hand, Layers, Minimize2, MousePointer2, Move3d, PaintBucket, PenLine, Rotate3d,
  Scaling, Scan, Scissors, SquareDashed, Waves,
} from 'lucide-react';
import { useStudio } from '../../store/studioStore';
import type { ToolId } from '../../types';

const TOOL_LABELS: Record<string, string> = {
  select: 'Selecionar (Q)', move: 'Mover (G)', rotate: 'Girar (R)', scale: 'Escalar (S)',
  extrude: 'Extrudar (E)', inset: 'Inserir face (I)', subdivide: 'Subdividir',
  loopcut: 'Cortar laço', bevel: 'Chanfro', merge: 'Mesclar', fill: 'Preencher furo', flip: 'Inverter normais',
  sculptDraw: 'Esculpir · Desenhar', sculptSmooth: 'Esculpir · Suavizar', sculptInflate: 'Esculpir · Inflar',
  sculptPinch: 'Esculpir · Pinçar', sculptFlatten: 'Esculpir · Achatar', sculptGrab: 'Esculpir · Puxar',
};

export function ToolRail() {
  const tool = useStudio((s) => s.tool);
  const setTool = useStudio((s) => s.setTool);
  const mode = useStudio((s) => s.mode);
  const setMode = useStudio((s) => s.setMode);
  const setWorkspace = useStudio((s) => s.setWorkspace);

  const btn = (id: ToolId, Icon: any, label: string) => (
    <button key={id} className={`toolbtn${tool === id ? ' active' : ''}`} title={label}
      onClick={() => {
        setTool(id);
        if (id === 'sculptDraw' || id.startsWith('sculpt')) { if (mode !== 'sculpt') setWorkspace('sculpt'); }
      }}>
      <Icon size={17} />
    </button>
  );

  return (
    <div className="toolrail">
      <button className={`toolbtn${mode === 'object' ? ' active' : ''}`} title="Modo objeto" onClick={() => { setMode('object'); setTool('select'); }}>
        <MousePointer2 size={17} />
      </button>
      <button className={`toolbtn${mode === 'edit' ? ' active' : ''}`} title="Modo edição de malha" onClick={() => setMode('edit')}>
        <Scan size={17} />
      </button>
      <button className={`toolbtn${mode === 'sculpt' ? ' active' : ''}`} title="Modo escultura" onClick={() => setWorkspace('sculpt')}>
        <Brush size={17} />
      </button>
      <button className={`toolbtn${mode === 'pose' ? ' active' : ''}`} title="Modo pose (rigging)" onClick={() => setWorkspace('rig')}>
        <Bone size={17} />
      </button>

      <div className="divider" />
      <div className="group-label">Transformar</div>
      {btn('move', Move3d, TOOL_LABELS.move)}
      {btn('rotate', Rotate3d, TOOL_LABELS.rotate)}
      {btn('scale', Scaling, TOOL_LABELS.scale)}

      {mode === 'edit' && (
        <>
          <div className="divider" />
          <div className="group-label">Malha</div>
          {btn('extrude', ArrowUpFromLine, TOOL_LABELS.extrude)}
          {btn('inset', SquareDashed, TOOL_LABELS.inset)}
          {btn('subdivide', Grid2x2, TOOL_LABELS.subdivide)}
          {btn('loopcut', Scissors, TOOL_LABELS.loopcut)}
          {btn('bevel', CircleDashed, TOOL_LABELS.bevel)}
          {btn('merge', Component, TOOL_LABELS.merge)}
          {btn('fill', PaintBucket, TOOL_LABELS.fill)}
          {btn('flip', FlipHorizontal2, TOOL_LABELS.flip)}
        </>
      )}

      {mode === 'sculpt' && (
        <>
          <div className="divider" />
          <div className="group-label">Pincéis</div>
          {btn('sculptDraw', PenLine, TOOL_LABELS.sculptDraw)}
          {btn('sculptSmooth', Waves, TOOL_LABELS.sculptSmooth)}
          {btn('sculptInflate', Expand, TOOL_LABELS.sculptInflate)}
          {btn('sculptPinch', Minimize2, TOOL_LABELS.sculptPinch)}
          {btn('sculptFlatten', Layers, TOOL_LABELS.sculptFlatten)}
          {btn('sculptGrab', Hand, TOOL_LABELS.sculptGrab)}
        </>
      )}

      {mode === 'object' && (
        <>
          <div className="divider" />
          <div className="group-label">Adicionar</div>
          <button className="toolbtn" title="Adicionar objeto pela hierarquia" onClick={() => {
            const el = document.querySelector('[data-add-object]') as HTMLButtonElement | null;
            el?.click();
          }}><Box size={17} /></button>
        </>
      )}
    </div>
  );
}
