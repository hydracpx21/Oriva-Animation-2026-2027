'use strict';

const { app, BrowserWindow, Menu, ipcMain, shell, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const APP_ROOT = path.join(__dirname, '..');
const DIST_DIR = path.join(APP_ROOT, 'dist');
const SERVER_BUNDLE = path.join(APP_ROOT, 'dist-electron', 'server.cjs');
const DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'github-releases.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);
const MAX_REDIRECTS = 5;

app.setAppUserModelId('com.prism.engine');

// Keep the data folder stable across rebrands so projects and settings survive the rename.
const DATA_DIR = path.join(app.getPath('appData'), 'PS ENGINE');
const LEGACY_DATA_DIR = path.join(app.getPath('appData'), 'PRISM ENGINE');
if (!fs.existsSync(DATA_DIR) && fs.existsSync(LEGACY_DATA_DIR)) {
  try {
    fs.renameSync(LEGACY_DATA_DIR, DATA_DIR);
  } catch {
    // fall back to the legacy folder below
  }
}
app.setPath('userData', fs.existsSync(DATA_DIR) ? DATA_DIR : LEGACY_DATA_DIR);

function isAllowedDownloadUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function waitForServer(port, timeoutMs = 20000) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: 1500 }, (res) => {
        res.resume();
        if (res.statusCode === 200) resolve();
        else retry();
      });
      req.on('timeout', () => req.destroy());
      req.on('error', retry);
    };
    const retry = () => {
      if (Date.now() - startedAt > timeoutMs) reject(new Error('Servidor interno não respondeu.'));
      else setTimeout(attempt, 200);
    };
    attempt();
  });
}

async function startEmbeddedServer() {
  process.env.NODE_ENV = 'production';
  process.env.PRISM_DIST_DIR = DIST_DIR;
  const port = await findFreePort();
  process.env.PORT = String(port);
  // Projects, accounts and settings live inside the user data directory.
  process.chdir(app.getPath('userData'));
  require(SERVER_BUNDLE);
  await waitForServer(port);
  return port;
}

function streamDownload(url, destPath, onProgress, redirectsLeft = MAX_REDIRECTS) {
  return new Promise((resolve, reject) => {
    if (!isAllowedDownloadUrl(url)) {
      reject(new Error('Endereço de download não permitido.'));
      return;
    }
    const req = https.get(url, { headers: { 'User-Agent': 'PS-ENGINE-Updater' } }, (res) => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) {
          reject(new Error('Redirecionamentos demais no download.'));
          return;
        }
        const next = new URL(res.headers.location, url).toString();
        streamDownload(next, destPath, onProgress, redirectsLeft - 1).then(resolve, reject);
        return;
      }
      if (status !== 200) {
        res.resume();
        reject(new Error(`Servidor respondeu HTTP ${status} ao baixar a atualização.`));
        return;
      }

      const totalBytes = Number(res.headers['content-length'] || 0);
      const hash = crypto.createHash('sha256');
      const file = fs.createWriteStream(destPath);
      let downloadedBytes = 0;

      res.on('data', (chunk) => {
        downloadedBytes += chunk.length;
        hash.update(chunk);
        onProgress({
          percent: totalBytes > 0 ? Math.min(100, (downloadedBytes / totalBytes) * 100) : 0,
          downloadedBytes,
          totalBytes: totalBytes || -1,
          phase: 'downloading',
        });
      });
      res.on('error', reject);
      file.on('error', reject);
      file.on('finish', () => {
        file.close(() => resolve({ sha256: hash.digest('hex'), size: downloadedBytes }));
      });
      res.pipe(file);
    });
    req.on('error', reject);
    req.setTimeout(120000, () => req.destroy(new Error('Tempo limite do download esgotado.')));
  });
}

function launchInstaller(filePath) {
  if (process.platform === 'win32') {
    const child = spawn(filePath, ['/S'], { detached: true, stdio: 'ignore' });
    child.unref();
    setTimeout(() => app.quit(), 1500);
    return;
  }
  void shell.openPath(filePath);
}

function registerIpcHandlers() {
  ipcMain.handle('desktop:version', () => app.getVersion());

  ipcMain.handle('desktop:open-external', (_event, rawUrl) => {
    if (typeof rawUrl !== 'string' || !/^https:\/\//i.test(rawUrl)) return false;
    void shell.openExternal(rawUrl);
    return true;
  });

  ipcMain.handle('desktop:download-and-install', async (event, payload) => {
    const url = payload && typeof payload.url === 'string' ? payload.url : '';
    const rawName = payload && typeof payload.fileName === 'string' ? payload.fileName : '';
    const expectedSha = payload && typeof payload.sha256 === 'string' ? payload.sha256.toLowerCase() : '';
    if (!isAllowedDownloadUrl(url)) throw new Error('Endereço de download não permitido.');

    const fileName = (rawName || 'PRISM-ENGINE-Setup.exe').replace(/[^A-Za-z0-9._-]/g, '_');
    const downloadDir = path.join(app.getPath('temp'), 'prism-updates');
    fs.mkdirSync(downloadDir, { recursive: true });
    const destPath = path.join(downloadDir, fileName);

    event.sender.send('desktop:download-progress', {
      percent: 0, downloadedBytes: 0, totalBytes: 0, phase: 'connecting',
    });

    const result = await streamDownload(url, destPath, (progress) => {
      if (!event.sender.isDestroyed()) event.sender.send('desktop:download-progress', progress);
    });

    if (!event.sender.isDestroyed()) {
      event.sender.send('desktop:download-progress', {
        percent: 100, downloadedBytes: result.size, totalBytes: result.size, phase: 'verifying',
      });
    }

    if (expectedSha && expectedSha !== result.sha256) {
      fs.rm(destPath, { force: true }, () => {});
      throw new Error('A verificação SHA-256 falhou. O download foi descartado por segurança.');
    }

    launchInstaller(destPath);
    return { status: 'installer_opened', filePath: destPath, sha256: result.sha256, size: result.size };
  });
}

function createWindow(port) {
  const win = new BrowserWindow({
    width: 1500,
    height: 920,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    backgroundColor: '#04060b',
    autoHideMenuBar: true,
    title: `PS ENGINE ${app.getVersion()}`,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => win.show());

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    const allowed = `http://127.0.0.1:${port}`;
    if (!url.startsWith(allowed)) {
      event.preventDefault();
      if (/^https:\/\//i.test(url)) void shell.openExternal(url);
    }
  });

  void win.loadURL(`http://127.0.0.1:${port}`);
  return win;
}

async function bootstrap() {
  if (!fs.existsSync(DIST_DIR)) {
    dialog.showErrorBox('PS ENGINE', 'Arquivos da interface não encontrados. Reinstale o aplicativo.');
    app.quit();
    return;
  }
  let port;
  try {
    port = await startEmbeddedServer();
  } catch (err) {
    dialog.showErrorBox('PS ENGINE', `Falha ao iniciar o motor interno:\n${err && err.message ? err.message : err}`);
    app.quit();
    return;
  }
  registerIpcHandlers();
  createWindow(port);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    void bootstrap();
  });

  app.on('window-all-closed', () => app.quit());
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void bootstrap();
  });
}
