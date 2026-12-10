import http from 'node:http';
import { randomBytes, randomInt } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), 'data'));
const DB_FILE = path.join(DATA_DIR, 'secret-santa.json');
const PUBLIC_DIR = fileURLToPath(new URL('./public', import.meta.url));
const COOKIE = 'santa_session';
const PARTICIPANTS = [
  { id: 'ana', name: 'Ana' }, { id: 'luis', name: 'Luis' },
  { id: 'sofia', name: 'Sofía' }, { id: 'diego', name: 'Diego' },
  { id: 'carmen', name: 'Carmen' }, { id: 'mateo', name: 'Mateo' },
];

let state;
let writes = Promise.resolve();

function initialState() { return { wishes: {}, assignments: null, sessions: {}, revealed: {} }; }

async function loadState() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const parsed = JSON.parse(await fs.readFile(DB_FILE, 'utf8'));
    return { ...initialState(), ...parsed, wishes: parsed.wishes || {}, sessions: parsed.sessions || {} };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const fresh = initialState();
    await persist(fresh);
    return fresh;
  }
}

async function persist(next) {
  const tmp = `${DB_FILE}.${process.pid}.${randomBytes(5).toString('hex')}.tmp`;
  try {
    await fs.writeFile(tmp, JSON.stringify(next), { mode: 0o600 });
    await fs.rename(tmp, DB_FILE);
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

function updateState(update) {
  const operation = writes.then(async () => {
    const next = {
      ...state,
      sessions: { ...state.sessions },
      wishes: { ...state.wishes },
      revealed: { ...state.revealed }
    };
    update(next);
    await persist(next);
    state = next;
  });
  writes = operation.catch(() => {});
  return operation;
}

function send(res, status, data, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(data));
}

function parseCookies(req) {
  const result = Object.create(null);
  for (const item of (req.headers.cookie || '').split(';')) {
    const idx = item.indexOf('=');
    if (idx > 0) result[item.slice(0, idx).trim()] = item.slice(idx + 1).trim();
  }
  return result;
}

async function readJson(req) {
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > 16 * 1024 * 1024) throw Object.assign(new Error('El pedido es demasiado grande. Quita alguna foto o grabación e inténtalo de nuevo.'), { status: 413 });
    chunks.push(chunk);
  }
  try { return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; }
  catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}

const IMAGE_DATA = /^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=\r\n]+$/;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function canvasError(message = 'No se pudo guardar uno de los elementos del Canvas.') {
  return Object.assign(new Error(message), { status: 400 });
}

function canvasNumber(value, min, max) {
  if (!Number.isFinite(value)) throw canvasError();
  return Math.max(min, Math.min(value, max));
}

function canvasColor(value) {
  if (typeof value !== 'string' || !HEX_COLOR.test(value)) throw canvasError();
  return value;
}

function normalizeCanvas(canvas) {
  if (!Array.isArray(canvas?.layers)) throw canvasError();
  if (canvas.layers.length > 350) throw canvasError('El Canvas admite hasta 350 elementos.');
  let pointCount = 0;
  const layers = canvas.layers.map((layer) => {
    if (!layer || typeof layer !== 'object') throw canvasError();
    const { type } = layer;
    if (type === 'stroke') {
      if (!Array.isArray(layer.points) || layer.points.length === 0) throw canvasError();
      pointCount += layer.points.length;
      if (pointCount > 40_000) throw canvasError('El dibujo contiene demasiados trazos para guardarse.');
      const points = layer.points.map((point) => {
        if (!Array.isArray(point) || point.length !== 2) throw canvasError();
        return [canvasNumber(point[0], -1, 2), canvasNumber(point[1], -1, 2)];
      });
      return { type, points, color: canvasColor(layer.color), width: canvasNumber(layer.width, 0.0005, 0.1) };
    }

    if (type !== 'text' && type !== 'image') throw canvasError();
    const pose = {
      x: canvasNumber(layer.x, -1, 2),
      y: canvasNumber(layer.y, -1, 2),
      scale: canvasNumber(layer.scale, 0.03, 12),
      rotation: canvasNumber(layer.rotation, -10000, 10000)
    };
    if (type === 'text') {
      if (typeof layer.text !== 'string' || !layer.text.trim()) throw canvasError();
      return { type, ...pose, text: layer.text.slice(0, 1000), color: canvasColor(layer.color) };
    }
    if (typeof layer.src !== 'string' || !IMAGE_DATA.test(layer.src)) throw canvasError();
    return { type, ...pose, src: layer.src };
  });
  return { layers };
}

function normalizeWishes(value) {
  if (!Array.isArray(value) || value.length > 50) throw Object.assign(new Error('wishes must be an array of at most 50 items'), { status: 400 });
  return value.map((wish, index) => {
    if (!wish || typeof wish !== 'object' || Array.isArray(wish)) throw Object.assign(new Error('Invalid wish'), { status: 400 });
    const text = typeof wish.text === 'string' ? wish.text.trim().slice(0, 2000) : '';
    const audio = wish.audio == null ? null : wish.audio;
    const photos = wish.photos == null ? [] : wish.photos;
    if (typeof audio !== 'string' && audio !== null) throw Object.assign(new Error('audio must be a data URL or null'), { status: 400 });
    if (audio && !/^data:audio\/[\w.+-]+;base64,[A-Za-z0-9+/=\r\n]+$/.test(audio)) throw Object.assign(new Error('audio must be a base64 audio data URL'), { status: 400 });
    if (!Array.isArray(photos) || photos.length > 10 || photos.some(photo => typeof photo !== 'string' || !IMAGE_DATA.test(photo))) {
      throw Object.assign(new Error('photos must be an array of base64 image data URLs'), { status: 400 });
    }
    const id = typeof wish.id === 'string' && wish.id.length < 100 ? wish.id : `wish-${index + 1}`;
    if (wish.canvas == null) return { id, text, audio, photos };
    const canvas = normalizeCanvas(wish.canvas);
    if (canvas.layers.length && !photos.length) throw canvasError('Falta la imagen del Canvas. Abre el editor y vuelve a guardar.');
    return { id, text, audio, photos, isCanvas: true, canvas };
  }).filter((wish) => wish.text || wish.audio || wish.photos.length);
}

function makeAssignments() {
  const ids = PARTICIPANTS.map(p => p.id);
  let shuffled;
  do {
    shuffled = [...ids];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
  } while (shuffled.some((id, index) => id === ids[index]));
  return Object.fromEntries(ids.map((id, index) => [id, shuffled[index]]));
}

function recipientWish({ canvas, ...wish }) {
  if (!canvas) return wish;
  const canvasText = canvas.layers
    .filter((layer) => layer.type === 'text')
    .map((layer) => layer.text)
    .join('. ')
    .slice(0, 2000);
  return { ...wish, isCanvas: true, canvasText };
}

function dashboard(participantId) {
  const participant = PARTICIPANTS.find(p => p.id === participantId);
  const wishes = state.wishes[participantId] || [];
  const recipientId = state.revealed[participantId] && state.assignments?.[participantId];
  const recipient = recipientId
    ? { ...PARTICIPANTS.find(p => p.id === recipientId), wishes: (state.wishes[recipientId] || []).map(recipientWish) }
    : null;
  return { participant, wishes, recipient };
}

async function serveStatic(req, res, pathname) {
  const relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.resolve(PUBLIC_DIR, relative);
  if (!file.startsWith(`${PUBLIC_DIR}${path.sep}`)) return false;
  try {
    const content = await fs.readFile(file);
    const ext = path.extname(file);
    const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
    res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream' });
    res.end(content);
    return true;
  } catch { return false; }
}

const server = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && pathname === '/api/participants') return send(res, 200, { participants: PARTICIPANTS });
    if (req.method === 'POST' && pathname === '/api/session') {
      const body = await readJson(req);
      if (!PARTICIPANTS.some(p => p.id === body?.participantId)) return send(res, 400, { error: 'Elige a una persona de la lista.' });
      const token = randomBytes(32).toString('hex');
      await updateState((next) => { next.sessions[token] = body.participantId; });
      return send(res, 200, dashboard(body.participantId), { 'set-cookie': `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000` });
    }
    if (req.method === 'DELETE' && pathname === '/api/session') {
      const token = parseCookies(req)[COOKIE];
      if (token && Object.hasOwn(state.sessions, token)) {
        await updateState((next) => { delete next.sessions[token]; });
      }
      return send(res, 200, { ok: true }, { 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` });
    }
    const token = parseCookies(req)[COOKIE];
    const participantId = token && Object.hasOwn(state.sessions, token) && state.sessions[token];
    if (req.method === 'GET' && pathname === '/api/dashboard') {
      if (!participantId) return send(res, 401, { error: 'Elige tu nombre para continuar.' });
      return send(res, 200, dashboard(participantId));
    }
    if (req.method === 'PUT' && pathname === '/api/wishes') {
      if (!participantId) return send(res, 401, { error: 'Elige tu nombre para continuar.' });
      const body = await readJson(req);
      const wishes = normalizeWishes(body?.wishes);
      await updateState((next) => { next.wishes[participantId] = wishes; });
      return send(res, 200, dashboard(participantId));
    }
    if (req.method === 'POST' && pathname === '/api/reveal') {
      if (!participantId) return send(res, 401, { error: 'Elige tu nombre para continuar.' });
      if (!state.revealed[participantId]) {
        await updateState((next) => {
          if (!next.wishes[participantId]?.length) {
            throw Object.assign(new Error('Guarda al menos una idea antes de girar.'), { status: 400 });
          }
          next.assignments ||= makeAssignments();
          next.revealed[participantId] = true;
        });
      }
      return send(res, 200, dashboard(participantId));
    }
    if (req.method === 'GET' && await serveStatic(req, res, pathname)) return;
    return send(res, 404, { error: 'Not found' });
  } catch (error) {
    return send(res, error.status || 500, { error: error.status ? error.message : 'No pudimos completar la acción. Inténtalo de nuevo.' });
  }
});

state = await loadState();
server.listen(PORT, HOST, () => console.log(`Secret Santa server listening on http://${HOST}:${PORT}`));
