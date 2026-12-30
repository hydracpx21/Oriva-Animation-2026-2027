import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createAuthRouter } from './server/auth';
import { createProjectsFsRouter, createSettingsRouter } from './server/projectsFs';
import { createAiRouter } from './server/aiRouter';
import { createUpdaterRouter } from './server/updaterRouter';
import { createMcpRouter } from './server/mcpRouter';
import { createMultiplayerRouter } from './server/multiplayerRouter';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
const defaultJsonParser = express.json({ limit: '2mb' });
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.path.startsWith('/api/projects')) {
    next();
    return;
  }
  defaultJsonParser(req, res, next);
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true });
});

app.use('/api/auth', createAuthRouter());
app.use('/api/projects', createProjectsFsRouter());
app.use('/api/settings', createSettingsRouter());
app.use('/api/ai', createAiRouter());
app.use('/api/app', createUpdaterRouter());
app.use('/api/mcp', createMcpRouter());
app.use('/api/mp', createMultiplayerRouter());

// Prevent SPA HTML fallback on OAuth/OIDC discovery probes from ChatGPT/external MCP clients
app.get(/^\/\.well-known\/(?:oauth-protected-resource|oauth-authorization-server|openid-configuration)(?:\/.*)?$/, (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(404).json({ error: 'not_found' });
});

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
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(rootDir, 'dist');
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
  app.listen(port, '0.0.0.0', () => {
    console.log(`Orvia Animation server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
