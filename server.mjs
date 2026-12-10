import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi } from './api-handler.mjs';
import { createFileStore } from './state-store.mjs';

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), 'data'));
const DB_FILE = path.join(DATA_DIR, 'secret-santa.json');
const PUBLIC_DIR = fileURLToPath(new URL('./public', import.meta.url));
const handleApi = createApi(createFileStore(DB_FILE), { deviceNotice: true });

async function serveStatic(req, res, pathname) {
  const relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.resolve(PUBLIC_DIR, relative);
  if (!file.startsWith(`${PUBLIC_DIR}${path.sep}`)) return false;
  try {
    const content = await fs.readFile(file);
    const ext = path.extname(file);
    const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2' };
    res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream' });
    res.end(content);
    return true;
  } catch { return false; }
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname.startsWith('/api/')) return handleApi(req, res, pathname);
  try {
    if (req.method === 'GET' && await serveStatic(req, res, pathname)) return;
    res.writeHead(404).end();
  } catch {
    res.writeHead(400).end();
  }
});

server.listen(PORT, HOST, () => console.log(`Secret Santa server listening on http://${HOST}:${PORT}`));
