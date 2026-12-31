import { useEffect, useState } from 'react';
import { PrismIcons } from '../../ui/PrismIcons';
import { useStudio } from '../../../store/studioStore';
import { notify } from '../../../store/toastStore';
import { renderFarm, type FarmJob, type FarmStateSnapshot } from '../../../engine/render/renderFarm';
import { Field, NumberField, TextField, Toggle } from '../../ui/controls';

export function RenderFarmPanel() {
  const project = useStudio((s) => s.project);
  const [snap, setSnap] = useState<FarmStateSnapshot>(() => renderFarm.getSnapshot());
  const [nodeName, setNodeName] = useState('');
  const [nodeUrl, setNodeUrl] = useState('http://127.0.0.1:4100');
  const [jobName, setJobName] = useState('');
  const [startFrame, setStartFrame] = useState(0);
  const [endFrame, setEndFrame] = useState(project?.render.frameEnd ?? 48);
  const [chunkSize, setChunkSize] = useState(6);
  const [step, setStep] = useState(4);
  const [width, setWidth] = useState(640);
  const [height, setHeight] = useState(360);

  useEffect(() => {
    const sync = () => setSnap(renderFarm.getSnapshot());
    const unsub = renderFarm.subscribe(sync);
    renderFarm.discoverTabWorkers();
    return unsub;
  }, []);

  const addNode = () => {
    if (!nodeUrl.trim()) return;
    renderFarm.addHttpNode(nodeName || 'Worker Remoto', nodeUrl);
    setNodeName('');
    notify('Nó de renderização adicionado à farm.', { title: 'Render Farm', variant: 'success' });
  };

  const createAndRun = (autoStart: boolean) => {
    const job = renderFarm.createJob({
      name: jobName || `${project?.name ?? 'Cena'} (${startFrame}–${endFrame})`,
      width,
      height,
      startFrame,
      endFrame,
      chunkSize,
      step,
    });
    setJobName('');
    notify(`Lote criado com ${job.chunks.length} bloco(s).`, { title: 'Render Farm', variant: 'info' });
    if (autoStart) void renderFarm.startJob(job.id);
  };

  const downloadManifest = (job: FarmJob) => {
    const blob = new Blob([renderFarm.exportJobManifest(job)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `farm-${job.id}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="pro-panel-grid">
      <div className="pro-card">
        <div className="pro-card-head">
          <PrismIcons.Server size={14} />
          <b>Computadores & Workers</b>
          <span style={{ flex: 1 }} />
          <button className="btn small" onClick={() => renderFarm.discoverTabWorkers()}>
            <PrismIcons.Refresh size={12} /> Buscar abas
          </button>
        </div>

        <div className="pro-sublist" style={{ maxHeight: 190, overflowY: 'auto' }}>
          {snap.nodes.map((n) => (
            <div className="pro-list-row" key={n.id}>
              <div>
                <div className="row" style={{ gap: 6 }}>
                  <span className={`farm-dot ${n.status}`} />
                  <b>{n.name}</b>
                </div>
                <div className="muted mono" style={{ fontSize: 10 }}>
                  {n.kind}{n.endpoint ? ` · ${n.endpoint}` : ''} · {n.completedFrames} fr
                  {n.lastPingMs !== undefined ? ` · ${n.lastPingMs}ms` : ''}
                </div>
              </div>
              <div className="row" style={{ gap: 5 }}>
                <Toggle on={n.enabled} onChange={() => renderFarm.toggleNode(n.id)} />
                <button className="btn small" onClick={() => void renderFarm.pingNode(n.id)}>Ping</button>
                {n.id !== 'local-main' && (
                  <button className="iconbtn" onClick={() => renderFarm.removeNode(n.id)}><PrismIcons.Trash size={12} /></button>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="pro-card-head" style={{ marginTop: 8 }}>
          <PrismIcons.Plus size={13} />
          <b>Conectar nó HTTP externo</b>
        </div>
        <div className="pro-two-col">
          <Field label="Nome"><TextField value={nodeName} onChange={setNodeName} placeholder="PC Render 02" /></Field>
          <Field label="URL do worker"><TextField value={nodeUrl} onChange={setNodeUrl} placeholder="http://192.168.0.15:4100" /></Field>
        </div>
        <button className="btn primary" onClick={addNode}><PrismIcons.Plus size={13} /> Adicionar nó</button>
        <div className="muted" style={{ fontSize: 10.5, lineHeight: 1.5 }}>
          Você pode abrir outra aba do Orvia Animation no navegador para dividir blocos automaticamente via BroadcastChannel, ou apontar workers HTTP que aceitem <code>GET /health</code> e <code>POST /render</code>.
        </div>
      </div>

      <div className="pro-card">
        <div className="pro-card-head">
          <PrismIcons.Play size={14} />
          <b>Fila de renderização distribuída</b>
        </div>
        <Field label="Nome do lote"><TextField value={jobName} onChange={setJobName} placeholder="Ex.: Cena Final" /></Field>
        <div className="pro-two-col">
          <Field label="Início (fr)"><NumberField value={startFrame} step={1} onChange={(v) => setStartFrame(Math.round(v))} /></Field>
          <Field label="Fim (fr)"><NumberField value={endFrame} step={1} onChange={(v) => setEndFrame(Math.max(startFrame, Math.round(v)))} /></Field>
          <Field label="Frames/bloco"><NumberField value={chunkSize} step={1} onChange={(v) => setChunkSize(Math.max(1, Math.round(v)))} /></Field>
          <Field label="Passo"><NumberField value={step} step={1} onChange={(v) => setStep(Math.max(1, Math.round(v)))} /></Field>
          <Field label="Largura"><NumberField value={width} step={16} onChange={(v) => setWidth(Math.max(160, Math.round(v)))} /></Field>
          <Field label="Altura"><NumberField value={height} step={16} onChange={(v) => setHeight(Math.max(90, Math.round(v)))} /></Field>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button className="btn primary" onClick={() => createAndRun(true)}><PrismIcons.Play size={12} /> Criar e distribuir</button>
          <button className="btn" onClick={() => createAndRun(false)}>Apenas enfileirar</button>
        </div>

        <div className="pro-sublist" style={{ maxHeight: 210, overflowY: 'auto' }}>
          {!snap.jobs.length && <div className="empty-note">Nenhum lote na fila.</div>}
          {snap.jobs.map((job) => {
            const done = job.chunks.filter((c) => c.status === 'done').length;
            const pct = job.chunks.length ? Math.round((done / job.chunks.length) * 100) : 0;
            return (
              <div className="farm-job-card" key={job.id}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <div>
                    <b>{job.name}</b>
                    <div className="muted mono" style={{ fontSize: 10 }}>
                      {job.status.toUpperCase()} · {done}/{job.chunks.length} blocos ({pct}%) · {job.width}×{job.height}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 4 }}>
                    {job.status !== 'running' && (
                      <button className="iconbtn" title="Iniciar" onClick={() => void renderFarm.startJob(job.id)}><PrismIcons.Play size={12} /></button>
                    )}
                    {job.status === 'running' && (
                      <button className="iconbtn" title="Pausar" onClick={() => renderFarm.pauseJob(job.id)}><PrismIcons.Pause size={12} /></button>
                    )}
                    {job.chunks.some((c) => c.status === 'error') && (
                      <button className="iconbtn" title="Reprocessar falhas" onClick={() => renderFarm.retryFailed(job.id)}><PrismIcons.Undo size={12} /></button>
                    )}
                    <button className="iconbtn" title="Cancelar" onClick={() => renderFarm.cancelJob(job.id)}><PrismIcons.Stop size={11} /></button>
                    <button className="iconbtn" title="Exportar manifesto JSON" onClick={() => downloadManifest(job)}><PrismIcons.Download size={12} /></button>
                    <button className="iconbtn" title="Excluir" onClick={() => renderFarm.deleteJob(job.id)}><PrismIcons.Trash size={12} /></button>
                  </div>
                </div>
                <div className="farm-bar"><div className="farm-bar-fill" style={{ width: `${pct}%` }} /></div>
                <div className="farm-thumbs">
                  {job.chunks.flatMap((c) => c.thumbs).slice(-6).map((t) => (
                    <img key={t.frame} src={t.dataUrl} alt={`f${t.frame}`} title={`Frame ${t.frame}`} />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
