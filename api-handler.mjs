import { randomBytes, randomInt } from 'node:crypto';

const WISH_LIMIT = 1_900_000;
const COOKIE = 'santa_session';
const PARTICIPANTS = [
  { id: 'ana', name: 'Ana' }, { id: 'luis', name: 'Luis' },
  { id: 'sofia', name: 'Sofía' }, { id: 'diego', name: 'Diego' },
  { id: 'carmen', name: 'Carmen' }, { id: 'mateo', name: 'Mateo' },
];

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
  if (req.body !== undefined) return typeof req.body === 'string' ? parseJson(req.body) : req.body;
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > 16 * 1024 * 1024) throw Object.assign(new Error('El pedido es demasiado grande. Quita alguna foto o grabación e inténtalo de nuevo.'), { status: 413 });
    chunks.push(chunk);
  }
  return parseJson(Buffer.concat(chunks).toString('utf8'));
}

function parseJson(body) {
  try { return body ? JSON.parse(body) : {}; }
  catch { throw Object.assign(new Error('El pedido no tiene un formato válido.'), { status: 400 }); }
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

function hasWishId(id) {
  return typeof id === 'string' && id.length < 100 && id.trim().length > 0;
}

function ensureWishIds(wishes) {
  // Preserve existing valid IDs, including IDs that appear later in the
  // array. Older records without unique IDs get stable, non-overlapping ones.
  const used = new Set(wishes.map(wish => wish.id).filter(hasWishId));
  const seen = new Set();
  return wishes.map((wish, index) => {
    if (hasWishId(wish.id) && !seen.has(wish.id)) {
      seen.add(wish.id);
      return wish;
    }

    const base = `wish-${index + 1}`;
    let id = base;
    for (let suffix = 2; used.has(id); suffix++) id = `${base}-${suffix}`;
    used.add(id);
    return { ...wish, id };
  });
}

function normalizeWishes(value) {
  if (!Array.isArray(value) || value.length > 50) throw Object.assign(new Error('wishes must be an array of at most 50 items'), { status: 400 });
  return ensureWishIds(value.map((wish) => {
    if (!wish || typeof wish !== 'object' || Array.isArray(wish)) throw Object.assign(new Error('Invalid wish'), { status: 400 });
    const text = typeof wish.text === 'string' ? wish.text.trim().slice(0, 2000) : '';
    const audio = wish.audio == null ? null : wish.audio;
    const photos = wish.photos == null ? [] : wish.photos;
    if (typeof audio !== 'string' && audio !== null) throw Object.assign(new Error('audio must be a data URL or null'), { status: 400 });
    if (audio && !/^data:audio\/[\w.+-]+;base64,[A-Za-z0-9+/=\r\n]+$/.test(audio)) throw Object.assign(new Error('audio must be a base64 audio data URL'), { status: 400 });
    if (!Array.isArray(photos) || photos.length > 10 || photos.some(photo => typeof photo !== 'string' || !IMAGE_DATA.test(photo))) {
      throw Object.assign(new Error('photos must be an array of base64 image data URLs'), { status: 400 });
    }
    const id = hasWishId(wish.id) ? wish.id : undefined;
    if (wish.canvas == null) return { id, text, audio, photos };
    const canvas = normalizeCanvas(wish.canvas);
    if (canvas.layers.length && !photos.length) throw canvasError('Falta la imagen del Canvas. Abre el editor y vuelve a guardar.');
    return { id, text, audio, photos, isCanvas: true, canvas };
  }).filter((wish) => wish.text || wish.audio || wish.photos.length));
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

function dashboard(state, participantId) {
  const participant = PARTICIPANTS.find(p => p.id === participantId);
  const wishes = ensureWishIds(state.wishes[participantId] || []);
  const recipientId = state.revealed[participantId] && state.assignments?.[participantId];
  const recipient = recipientId
    ? { ...PARTICIPANTS.find(p => p.id === recipientId), wishes: ensureWishIds(state.wishes[recipientId] || []).map(recipientWish) }
    : null;
  return { participant, wishes, recipient };
}

function participantForSession(state, token) {
  if (!token || !Object.hasOwn(state.sessions, token)) {
    throw Object.assign(new Error('Elige tu nombre para continuar.'), { status: 401 });
  }
  return state.sessions[token];
}

export function createApi(store, { secureCookies = false } = {}) {
  const cookieOptions = `Path=/; HttpOnly; SameSite=Lax${secureCookies ? '; Secure' : ''}`;
  return async function handleApi(req, res, pathname) {
    try {
      if (req.method === 'GET' && pathname === '/api/participants') {
        return send(res, 200, { participants: PARTICIPANTS });
      }

      if (req.method === 'POST' && pathname === '/api/session') {
        const body = await readJson(req);
        const participantId = body?.participantId;
        if (!PARTICIPANTS.some((participant) => participant.id === participantId)) {
          return send(res, 400, { error: 'Elige a una persona de la lista.' });
        }
        const token = randomBytes(32).toString('hex');
        const previousToken = parseCookies(req)[COOKIE];
        const state = await store.update((next) => {
          if (previousToken) delete next.sessions[previousToken];
          next.sessions[token] = participantId;
        });
        return send(res, 200, dashboard(state, participantId), {
          'set-cookie': `${COOKIE}=${token}; ${cookieOptions}; Max-Age=2592000`
        });
      }

      const token = parseCookies(req)[COOKIE];
      if (req.method === 'DELETE' && pathname === '/api/session') {
        const state = await store.read();
        if (token && Object.hasOwn(state.sessions, token)) {
          await store.update((next) => { delete next.sessions[token]; });
        }
        return send(res, 200, { ok: true }, { 'set-cookie': `${COOKIE}=; ${cookieOptions}; Max-Age=0` });
      }

      if (req.method === 'GET' && pathname === '/api/dashboard') {
        const state = await store.read();
        return send(res, 200, dashboard(state, participantForSession(state, token)));
      }

      if (req.method === 'PUT' && pathname === '/api/wishes') {
        const body = await readJson(req);
        const wishes = normalizeWishes(body?.wishes);
        if (Buffer.byteLength(JSON.stringify(wishes)) > WISH_LIMIT) {
          return send(res, 413, { error: 'El pedido es muy grande. Quita alguna foto o acorta la nota de voz.' });
        }
        let participantId;
        const state = await store.update((next) => {
          participantId = participantForSession(next, token);
          next.wishes[participantId] = wishes;
        });
        return send(res, 200, dashboard(state, participantId));
      }

      if (req.method === 'POST' && pathname === '/api/reveal') {
        let state = await store.read();
        const participantId = participantForSession(state, token);
        if (!state.revealed[participantId]) {
          state = await store.update((next) => {
            participantForSession(next, token);
            if (!next.wishes[participantId]?.length) {
              throw Object.assign(new Error('Guarda al menos una idea antes de girar.'), { status: 400 });
            }
            next.assignments ||= makeAssignments();
            next.revealed[participantId] = true;
          });
        }
        return send(res, 200, dashboard(state, participantId));
      }

      return send(res, 404, { error: 'No encontramos esa página.' });
    } catch (error) {
      if (!error.status) console.error('Error al procesar el pedido:', error.name);
      return send(res, error.status || 500, { error: error.status ? error.message : 'No pudimos completar la acción. Inténtalo de nuevo.' });
    }
  };
}
