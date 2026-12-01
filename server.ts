import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { apiRouter } from './server/routes.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveDistDir(): string {
  if (process.env.SNQ_DIST_DIR?.trim()) {
    return path.resolve(process.env.SNQ_DIST_DIR.trim());
  }
  const direct = path.resolve(__dirname, 'dist');
  if (fs.existsSync(direct)) return direct;
  const parent = path.resolve(__dirname, '..', 'dist');
  if (fs.existsSync(parent)) return parent;
  return direct;
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '150mb' }));
  app.use(express.raw({ type: 'application/octet-stream', limit: '150mb' }));
  app.use('/api', apiRouter);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = resolveDistDir();
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Smart Network Quality Monitor server running at http://localhost:${PORT}`);
  });
}

startServer();
