import {
  ArrowUpFromLine, Bone, Box, Brush, CircleDashed, Component, Expand, Eye, EyeOff,
  FlipHorizontal2, Grid2x2, Hand, Layers, Link2, Minimize2, MousePointer2, Move3d,
  PaintBucket, PenLine, Rotate3d, Scaling, Scan, Scissors, SquareDashed, Trash2, Ungroup, Waves,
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
  const selectLinkedGeometry = useStudio((s) => s.selectLinkedGeometry);
  const hideSelected = useStudio((s) => s.hideSelected);
  const revealHidden = useStudio((s) => s.revealHidden);
  const separateSelectedGeometry = useStudio((s) => s.separateSelectedGeometry);
  const deleteGeometrySelection = useStudio((s) => s.deleteGeometrySelection);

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
      <button className={`toolbtn${mode === 'object' ? ' active' : ''}`} title="Modo objeto (Tab)" onClick={() => { setMode('object'); setTool('select'); }}>
        <MousePointer2 size={17} />
      </button>
      <button className={`toolbtn${mode === 'edit' ? ' active' : ''}`} title="Modo edição de malha (Tab)" onClick={() => setMode('edit')}>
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
      {btn('select', MousePointer2, TOOL_LABELS.select)}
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
          <div className="divider" />
          <div className="group-label">Partes</div>
          <button className="toolbtn" title="Selecionar ilha ligada (L)" onClick={() => selectLinkedGeometry()}>
            <Link2 size={16} />
          </button>
          <button className="toolbtn" title="Ocultar seleção (H)" onClick={() => hideSelected()}>
            <EyeOff size={16} />
          </button>
          <button className="toolbtn" title="Revelar ocultos (Alt+H)" onClick={() => revealHidden()}>
            <Eye size={16} />
          </button>
          <button className="toolbtn" title="Separar seleção como objeto (P)" onClick={() => separateSelectedGeometry('selection')}>
            <Ungroup size={16} />
          </button>
          <button className="toolbtn" title="Excluir vértices/arestas/faces (Del)" onClick={() => deleteGeometrySelection()}>
            <Trash2 size={16} />
          </button>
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
