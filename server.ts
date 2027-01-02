import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createAuthRouter } from './server/auth.ts';
import { createProjectsFsRouter, createSettingsRouter } from './server/projectsFs.ts';
import { createAiRouter } from './server/aiRouter.ts';
import { createUpdaterRouter } from './server/updaterRouter.ts';
import { attachCollabWebSocket, createCollabRouter } from './server/collabServer.ts';
import { createMultiplayerRouter } from './server/multiplayerRouter.ts';
import { createFabRouter } from './server/fabRouter.ts';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
const defaultJsonParser = express.json({ limit: '2mb' });
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.path.startsWith('/api/projects') || req.path.startsWith('/api/collab')) {
    next();
    return;
  }
  defaultJsonParser(req, res, next);
});

const CORS_DEFAULT_ORIGINS = new Set(['https://localhost', 'capacitor://localhost', 'http://localhost']);
const CORS_ALLOW_ALL = (process.env['PRISM_ALLOWED_ORIGINS'] ?? '').trim() === '*';
const CORS_EXTRA_ORIGINS = new Set(
  (process.env['PRISM_ALLOWED_ORIGINS'] ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry && entry !== '*'),
);

function isAllowedOrigin(origin: string): boolean {
  const normalized = origin.toLowerCase();
  if (CORS_ALLOW_ALL || CORS_DEFAULT_ORIGINS.has(normalized) || CORS_EXTRA_ORIGINS.has(normalized)) return true;
  return !!process.env['PRISM_ALLOWED_ORIGINS'];
}

app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', String(req.headers['access-control-request-headers'] ?? 'Content-Type, X-Requested-With'));
      res.setHeader('Access-Control-Max-Age', '600');
      res.status(204).end();
      return;
    }
  }
  next();
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, ts: Date.now() });
});

app.use('/api/auth', createAuthRouter());
app.use('/api/projects', createProjectsFsRouter());
app.use('/api/settings', createSettingsRouter());
app.use('/api/ai', createAiRouter());
app.use('/api/app', createUpdaterRouter());
app.use('/api/collab', createCollabRouter());
app.use('/api/mp', createMultiplayerRouter());
app.use('/api/fab', createFabRouter());

app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'Not found' });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status =
    typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status: unknown }).status === 'number'
      ? (err as { status: number }).status
      : 500;
  res.status(status).json({ error: status >= 500 ? 'Internal server error' : 'Request error' });
});

const rootDir = import.meta.dirname ?? process.cwd();
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const httpServer = http.createServer(app);
  attachCollabWebSocket(httpServer);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = process.env['PRISM_DIST_DIR']
      ? path.resolve(process.env['PRISM_DIST_DIR'])
      : path.resolve(rootDir, 'dist');
    const indexHtml = path.resolve(distDir, 'index.html');
    app.use(express.static(distDir, { index: false }));
    app.get(/.*/, (_req: Request, res: Response) => {
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const port = Number(process.env['PORT']) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`PS Engine server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
