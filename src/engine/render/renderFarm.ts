import { uid } from '../../lib/utils';

export type FarmNodeKind = 'local' | 'tab-worker' | 'http';
export type FarmNodeStatus = 'online' | 'busy' | 'offline';

export interface FarmNode {
  id: string;
  name: string;
  kind: FarmNodeKind;
  endpoint?: string;
  enabled: boolean;
  status: FarmNodeStatus;
  lastPingMs?: number;
  completedFrames: number;
}

export type FarmChunkStatus = 'queued' | 'rendering' | 'done' | 'error';

export interface FarmChunk {
  id: string;
  startFrame: number;
  endFrame: number;
  assignedNodeId: string | null;
  status: FarmChunkStatus;
  progress: number;
  error?: string;
  thumbs: Array<{ frame: number; dataUrl: string }>;
}

export interface FarmJob {
  id: string;
  name: string;
  width: number;
  height: number;
  startFrame: number;
  endFrame: number;
  chunkSize: number;
  step: number;
  status: 'queued' | 'running' | 'paused' | 'done' | 'cancelled';
  createdAt: number;
  chunks: FarmChunk[];
}

export interface FarmStateSnapshot {
  nodes: FarmNode[];
  jobs: FarmJob[];
  workerActive: boolean;
  workerId: string;
}

const STORAGE_KEY = 'orvia.renderFarm.nodes.v1';
const CHANNEL_NAME = 'orvia-render-farm';

type LocalRenderer = (width: number, height: number, frame: number) => Promise<string>;
type Listener = () => void;

class RenderFarmManager {
  private nodes: FarmNode[] = [];
  private jobs: FarmJob[] = [];
  private channel: BroadcastChannel | null = null;
  private workerActive = false;
  private workerId = uid('tab_');
  private localRenderer: LocalRenderer | null = null;
  private listeners = new Set<Listener>();
  private running = false;
  private paused = false;

  constructor() {
    this.loadNodes();
  }

  private loadNodes() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length) {
          this.nodes = parsed.map((n: FarmNode) => ({
            ...n,
            status: n.kind === 'local' ? 'online' : 'offline',
          }));
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    this.nodes = [
      {
        id: 'local-main',
        name: 'Este computador (Viewport)',
        kind: 'local',
        enabled: true,
        status: 'online',
        lastPingMs: 1,
        completedFrames: 0,
      },
    ];
  }

  private saveNodes() {
    try {
      const persist = this.nodes.filter((n) => n.kind !== 'tab-worker');
      localStorage.setItem(STORAGE_KEY, JSON.stringify(persist));
    } catch {
      // ignore
    }
  }

  private emit() {
    this.listeners.forEach((fn) => fn());
  }

  subscribe(fn: Listener) {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  getSnapshot(): FarmStateSnapshot {
    return {
      nodes: this.nodes.map((n) => ({ ...n })),
      jobs: this.jobs.map((j) => ({ ...j, chunks: j.chunks.map((c) => ({ ...c, thumbs: [...c.thumbs] })) })),
      workerActive: this.workerActive,
      workerId: this.workerId,
    };
  }

  setLocalRenderer(fn: LocalRenderer | null) {
    this.localRenderer = fn;
  }

  bindWorker() {
    if (this.channel || typeof BroadcastChannel === 'undefined') return;
    this.channel = new BroadcastChannel(CHANNEL_NAME);
    this.workerActive = true;
    this.channel.onmessage = async (ev) => {
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'ping') {
        this.channel?.postMessage({ type: 'pong', workerId: this.workerId, name: `Aba ${this.workerId.slice(-4)}` });
      } else if (msg.type === 'pong' && msg.workerId && msg.workerId !== this.workerId) {
        this.registerTabWorker(String(msg.workerId), String(msg.name || 'Aba remota'));
      } else if (msg.type === 'render-request' && msg.targetWorkerId === this.workerId && this.localRenderer) {
        try {
          const dataUrl = await this.localRenderer(msg.width, msg.height, msg.frame);
          this.channel?.postMessage({
            type: 'render-result',
            requestId: msg.requestId,
            workerId: this.workerId,
            frame: msg.frame,
            dataUrl,
          });
        } catch (e: any) {
          this.channel?.postMessage({
            type: 'render-result',
            requestId: msg.requestId,
            workerId: this.workerId,
            frame: msg.frame,
            error: e?.message ?? 'Erro ao renderizar na aba trabalhadora.',
          });
        }
      }
    };
    this.channel.postMessage({ type: 'ping', workerId: this.workerId });
    this.emit();
  }

  unbindWorker() {
    if (this.channel) {
      this.channel.close();
      this.channel = null;
    }
    this.workerActive = false;
    this.emit();
  }

  discoverTabWorkers() {
    if (!this.channel) this.bindWorker();
    this.channel?.postMessage({ type: 'ping', workerId: this.workerId });
  }

  private registerTabWorker(workerId: string, name: string) {
    const existing = this.nodes.find((n) => n.id === workerId);
    if (existing) {
      existing.status = 'online';
      existing.lastPingMs = 2;
    } else {
      this.nodes.push({
        id: workerId,
        name: `${name} (Navegador)`,
        kind: 'tab-worker',
        enabled: true,
        status: 'online',
        lastPingMs: 2,
        completedFrames: 0,
      });
    }
    this.emit();
  }

  addHttpNode(name: string, endpoint: string) {
    const clean = endpoint.trim().replace(/\/$/, '');
    if (!clean) return;
    this.nodes.push({
      id: uid('node_'),
      name: name.trim() || clean,
      kind: 'http',
      endpoint: clean,
      enabled: true,
      status: 'offline',
      completedFrames: 0,
    });
    this.saveNodes();
    this.emit();
  }

  toggleNode(id: string) {
    const n = this.nodes.find((x) => x.id === id);
    if (!n) return;
    n.enabled = !n.enabled;
    this.saveNodes();
    this.emit();
  }

  removeNode(id: string) {
    if (id === 'local-main') return;
    this.nodes = this.nodes.filter((n) => n.id !== id);
    this.saveNodes();
    this.emit();
  }

  async pingNode(id: string): Promise<boolean> {
    const n = this.nodes.find((x) => x.id === id);
    if (!n) return false;
    if (n.kind === 'local') {
      n.status = 'online';
      n.lastPingMs = 1;
      this.emit();
      return true;
    }
    if (n.kind === 'tab-worker') {
      this.discoverTabWorkers();
      return n.status === 'online';
    }
    if (!n.endpoint) return false;
    const t0 = performance.now();
    try {
      const res = await fetch(`${n.endpoint}/health`, { method: 'GET' });
      n.lastPingMs = Math.round(performance.now() - t0);
      n.status = res.ok ? 'online' : 'offline';
      this.emit();
      return res.ok;
    } catch {
      n.status = 'offline';
      n.lastPingMs = undefined;
      this.emit();
      return false;
    }
  }

  createJob(opts: {
    name: string;
    width: number;
    height: number;
    startFrame: number;
    endFrame: number;
    chunkSize: number;
    step: number;
  }): FarmJob {
    const start = Math.round(opts.startFrame);
    const end = Math.max(start, Math.round(opts.endFrame));
    const size = Math.max(1, Math.round(opts.chunkSize));
    const step = Math.max(1, Math.round(opts.step));
    const chunks: FarmChunk[] = [];
    for (let f = start; f <= end; f += size * step) {
      const cfEnd = Math.min(end, f + (size - 1) * step);
      chunks.push({
        id: uid('chk_'),
        startFrame: f,
        endFrame: cfEnd,
        assignedNodeId: null,
        status: 'queued',
        progress: 0,
        thumbs: [],
      });
    }
    const job: FarmJob = {
      id: uid('job_'),
      name: opts.name.trim() || `Lote ${start}–${end}`,
      width: Math.max(160, Math.round(opts.width)),
      height: Math.max(90, Math.round(opts.height)),
      startFrame: start,
      endFrame: end,
      chunkSize: size,
      step,
      status: 'queued',
      createdAt: Date.now(),
      chunks,
    };
    this.jobs.unshift(job);
    this.emit();
    return job;
  }

  pauseJob(jobId: string) {
    const j = this.jobs.find((x) => x.id === jobId);
    if (!j || j.status !== 'running') return;
    this.paused = true;
    j.status = 'paused';
    this.emit();
  }

  cancelJob(jobId: string) {
    const j = this.jobs.find((x) => x.id === jobId);
    if (!j) return;
    j.status = 'cancelled';
    j.chunks.forEach((c) => {
      if (c.status === 'queued' || c.status === 'rendering') c.status = 'error';
    });
    this.running = false;
    this.paused = false;
    this.emit();
  }

  retryFailed(jobId: string) {
    const j = this.jobs.find((x) => x.id === jobId);
    if (!j) return;
    j.chunks.forEach((c) => {
      if (c.status === 'error') {
        c.status = 'queued';
        c.progress = 0;
        c.error = undefined;
      }
    });
    j.status = 'queued';
    this.emit();
  }

  deleteJob(jobId: string) {
    this.jobs = this.jobs.filter((x) => x.id !== jobId);
    this.emit();
  }

  private renderViaTabWorker(workerId: string, width: number, height: number, frame: number): Promise<string> {
    return new Promise((resolve, reject) => {
      if (!this.channel) return reject(new Error('Canal BroadcastChannel indisponível.'));
      const requestId = uid('req_');
      const timer = setTimeout(() => {
        this.channel?.removeEventListener('message', handler);
        reject(new Error('Tempo esgotado aguardando aba trabalhadora.'));
      }, 15000);
      const handler = (ev: MessageEvent) => {
        const msg = ev.data;
        if (msg?.type === 'render-result' && msg.requestId === requestId) {
          clearTimeout(timer);
          this.channel?.removeEventListener('message', handler);
          if (msg.error) reject(new Error(msg.error));
          else resolve(String(msg.dataUrl));
        }
      };
      this.channel.addEventListener('message', handler);
      this.channel.postMessage({ type: 'render-request', requestId, targetWorkerId: workerId, width, height, frame });
    });
  }

  async startJob(jobId: string) {
    const job = this.jobs.find((x) => x.id === jobId);
    if (!job || !this.localRenderer) return;
    this.paused = false;
    this.running = true;
    job.status = 'running';
    this.emit();

    const activeNodes = this.nodes.filter((n) => n.enabled && (n.kind === 'local' || n.status === 'online'));
    if (!activeNodes.length) {
      job.status = 'paused';
      this.running = false;
      this.emit();
      return;
    }

    let cursor = 0;
    const workers = activeNodes.map(async (node) => {
      while (!this.paused && job.status === 'running') {
        const idx = cursor++;
        if (idx >= job.chunks.length) break;
        const chunk = job.chunks[idx];
        if (chunk.status !== 'queued') continue;

        chunk.assignedNodeId = node.id;
        chunk.status = 'rendering';
        chunk.progress = 0;
        node.status = 'busy';
        this.emit();

        try {
          const frames: number[] = [];
          for (let f = chunk.startFrame; f <= chunk.endFrame; f += job.step) frames.push(f);
          for (let i = 0; i < frames.length; i++) {
            if (this.paused || job.status !== 'running') {
              chunk.status = 'queued';
              break;
            }
            const frame = frames[i];
            let dataUrl = '';
            if (node.kind === 'http' && node.endpoint) {
              const res = await fetch(`${node.endpoint}/render`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ jobId: job.id, frame, width: job.width, height: job.height }),
              });
              if (!res.ok) throw new Error(`HTTP ${res.status} no nó ${node.name}`);
              const body = await res.json();
              dataUrl = String(body?.dataUrl ?? '');
            } else if (node.kind === 'tab-worker') {
              dataUrl = await this.renderViaTabWorker(node.id, job.width, job.height, frame);
            } else {
              dataUrl = await this.localRenderer!(job.width, job.height, frame);
            }
            if (dataUrl) chunk.thumbs.push({ frame, dataUrl });
            chunk.progress = Math.round(((i + 1) / frames.length) * 100);
            node.completedFrames += 1;
            this.emit();
          }
          if (chunk.status === 'rendering') {
            chunk.status = 'done';
            chunk.progress = 100;
          }
        } catch (e: any) {
          chunk.status = 'error';
          chunk.error = e?.message ?? 'Erro desconhecido';
        } finally {
          node.status = 'online';
          this.emit();
        }
      }
    });

    await Promise.all(workers);
    if (job.status === 'running') {
      const anyError = job.chunks.some((c) => c.status === 'error');
      const allDone = job.chunks.every((c) => c.status === 'done');
      job.status = allDone ? 'done' : anyError ? 'paused' : 'paused';
    }
    this.running = false;
    this.emit();
  }

  exportJobManifest(job: FarmJob): string {
    return JSON.stringify({
      version: 1,
      exportedAt: new Date().toISOString(),
      job: {
        ...job,
        chunks: job.chunks.map((c) => ({ ...c, thumbs: c.thumbs.map((t) => ({ frame: t.frame, hasData: Boolean(t.dataUrl) })) })),
      },
      nodes: this.nodes.map((n) => ({ id: n.id, name: n.name, kind: n.kind, endpoint: n.endpoint, completedFrames: n.completedFrames })),
    }, null, 2);
  }
}

export const renderFarm = new RenderFarmManager();
