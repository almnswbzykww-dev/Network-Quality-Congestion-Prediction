const { app, BrowserWindow, dialog } = require('electron');
const { spawn } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const fs = require('node:fs');

let serverProcess = null;
let mainWindow = null;

function findAvailablePort(preferredPort = 3456) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.on('error', () => {
      const ephemeral = net.createServer();
      ephemeral.unref();
      ephemeral.listen(0, '127.0.0.1', () => {
        const addr = ephemeral.address();
        const port = addr && typeof addr === 'object' ? addr.port : 3456;
        ephemeral.close(() => resolve(port));
      });
    });
    server.listen(preferredPort, '127.0.0.1', () => {
      server.close(() => resolve(preferredPort));
    });
  });
}

function waitForHealth(port, timeoutMs = 20000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(`http://127.0.0.1:${port}/api/health`, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
          return;
        }
        retry();
      });
      req.on('error', retry);
      req.setTimeout(1500, () => {
        req.destroy();
        retry();
      });
    };

    const retry = () => {
      if (Date.now() - started > timeoutMs) {
        reject(new Error('Backend health check timed out.'));
        return;
      }
      setTimeout(check, 250);
    };

    check();
  });
}

function resolveAppPaths() {
  const rootDir = app.isPackaged ? app.getAppPath() : path.resolve(__dirname, '..');
  const bundledServer = path.join(rootDir, 'dist-server', 'server.mjs');
  const distDir = path.join(rootDir, 'dist');
  const iconPng = path.join(rootDir, 'build', 'icon.png');
  const iconIco = path.join(rootDir, 'build', 'icon.ico');
  const dataDir = path.join(app.getPath('userData'), 'data');
  return { rootDir, bundledServer, distDir, iconPng, iconIco, dataDir };
}

async function startBackend(port) {
  const { rootDir, bundledServer, distDir, dataDir } = resolveAppPaths();
  fs.mkdirSync(dataDir, { recursive: true });

  if (!fs.existsSync(bundledServer)) {
    throw new Error(`Bundled server not found at ${bundledServer}. Run "npm run build:all" first.`);
  }

  const env = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(port),
    SNQ_DATA_DIR: dataDir,
    SNQ_DIST_DIR: distDir,
    ELECTRON_RUN_AS_NODE: '1',
  };

  serverProcess = spawn(process.execPath, [bundledServer], {
    cwd: rootDir,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  serverProcess.stdout?.on('data', (chunk) => {
    process.stdout.write(`[backend] ${chunk}`);
  });
  serverProcess.stderr?.on('data', (chunk) => {
    process.stderr.write(`[backend:err] ${chunk}`);
  });

  await waitForHealth(port);
}

function stopBackend() {
  if (serverProcess && !serverProcess.killed) {
    try {
      serverProcess.kill();
    } catch {
      // ignore termination race
    }
    serverProcess = null;
  }
}

async function createMainWindow() {
  const { iconPng, iconIco } = resolveAppPaths();
  const windowIcon = process.platform === 'win32' && fs.existsSync(iconIco)
    ? iconIco
    : fs.existsSync(iconPng)
      ? iconPng
      : undefined;

  const port = await findAvailablePort(3456);
  await startBackend(port);

  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1080,
    minHeight: 700,
    title: 'Smart Network Quality Monitor & Congestion Predictor',
    icon: windowIcon,
    backgroundColor: '#02091c',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(`http://127.0.0.1:${port}`);
}

const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      await createMainWindow();
    } catch (err) {
      dialog.showErrorBox(
        'Smart Network Quality Monitor — Startup Error',
        err instanceof Error ? err.message : String(err)
      );
      stopBackend();
      app.quit();
    }
  });

  app.on('before-quit', () => {
    stopBackend();
  });

  app.on('window-all-closed', () => {
    stopBackend();
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
