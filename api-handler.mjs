import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { createStateAccess } from './state-store.mjs';
import { PARTICIPANTS } from './participants.mjs';

const WISH_LIMIT = 1_900_000;
const COOKIE = 'santa_session';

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
  if (!Array.isArray(value) || value.length > 6) {
    throw Object.assign(new Error('Puedes guardar hasta 6 opciones de regalo.'), { status: 400 });
  }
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

function makeAssignments(participants) {
  const ids = participants.map(p => p.id);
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

const WISH_MEDIA = /^data:(image|audio)\/([\w.+-]+);base64,([A-Za-z0-9+/=\r\n]+)$/;
const INLINE_IMAGE_TYPES = new Set(['jpeg', 'png', 'webp', 'gif', 'avif', 'bmp', 'x-icon']);
function mediaParts(value, type) {
  const match = typeof value === 'string' && WISH_MEDIA.exec(value);
  return match && match[1] === type && (type !== 'image' || INLINE_IMAGE_TYPES.has(match[2])) ? match : null;
}

const REVISION = /^[a-f0-9]{64}$/;
const BLOB_ETAG = /^(?:W\/)?"[A-Za-z0-9_.:+\/-]{1,128}"$/;
function signValidator(token, scope, revision, etag) {
  const value = Buffer.from(etag).toString('base64url');
  const sig = createHmac('sha256', token).update(JSON.stringify([scope, revision, value])).digest('base64url');
  return value + '.' + sig;
}
function verifiedETag(header, token, scope, revision) {
  if (typeof header !== 'string' || !/^[A-Za-z0-9_-]{4,180}\.[A-Za-z0-9_-]{43}$/.test(header) ||
      !REVISION.test(revision || '')) return undefined;
  const value = header.split('.')[0];
  const etag = Buffer.from(value, 'base64url').toString('utf8');
  if (!BLOB_ETAG.test(etag)) return undefined;
  const expected = signValidator(token, scope, revision, etag);
  return expected.length === header.length && timingSafeEqual(Buffer.from(header), Buffer.from(expected)) ? etag : undefined;
}

async function compactRecipient(store, participants, giver, query, req, res, token, cookieName) {
  const id = await store.recipientOf(giver);
  if (!id) return query.get('view') === 'media'
    ? send(res, 404, { error: 'Archivo no disponible.' }) : send(res, 200, { recipient: null });
  const person = participants.find(person => person.id === id);
  if (!person) return send(res, 200, { recipient: null });
  const mediaView = query.get('view') === 'media';
  const requested = query.get('rev');
  const scope = [cookieName, giver, id];
  const snapshot = store.readWishSnapshot
    ? await store.readWishSnapshot(id, mediaView ? undefined :
      verifiedETag(req.headers['x-gift-validator'], token, scope, requested))
    : { wishes: await store.readWishes(id) };
  if (snapshot.unchanged) return send(res, 200, { unchanged: true, revision: requested });
  const wishes = ensureWishIds(snapshot.wishes).map(recipientWish);
  const revision = recipientRevision(id, wishes);
  if (mediaView) {
    const option = query.get('option') || '';
    const slot = query.get('slot') || '';
    const wish = /^\d$/.test(option) && wishes[Number(option)];
    const audio = slot === 'audio';
    const media = wish && (audio ? wish.audio : /^\d$/.test(slot) && wish.photos[Number(slot)]);
    const parts = revision === query.get('rev') && mediaParts(media, audio ? 'audio' : 'image');
    if (!parts) return send(res, 404, { error: 'Archivo no disponible.' });
    const buffer = Buffer.from(parts[3], 'base64');
    const headers = {
      'content-type': parts[1] + '/' + parts[2],
      'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
      'cross-origin-resource-policy': 'same-origin', 'content-security-policy': "default-src 'none'; sandbox",
      'accept-ranges': 'bytes',
    };
    const range = typeof req.headers.range === 'string' && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (range) {
      const start = range[1] ? Number(range[1]) : Math.max(0, buffer.length - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), buffer.length - 1) : buffer.length - 1;
      if (end < start || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
        res.writeHead(416, { ...headers, 'content-range': `bytes */${buffer.length}` });
        return res.end();
      }
      const data = buffer.subarray(start, end + 1);
      res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${buffer.length}`, 'content-length': data.length });
      return res.end(data);
    }
    res.writeHead(200, { ...headers, 'content-length': buffer.length });
    return res.end(buffer);
  }
  const validator = BLOB_ETAG.test(snapshot.etag || '') ? signValidator(token, scope, revision, snapshot.etag) : undefined;
  if (requested === revision) return send(res, 200, { unchanged: true, revision, validator });
  return send(res, 200, {
    revision, validator,
    recipient: { ...person, wishes: compactWishes(wishes, revision) },
  });
}

function recipientRevision(id, wishes) {
  return createHash('sha256').update(id + ':' + JSON.stringify(wishes)).digest('hex');
}
function compactWishes(wishes, revision) {
  const url = (option, slot) => `/api/dashboard?view=media&rev=${revision}&option=${option}&slot=${slot}`;
  return wishes.map((wish, index) => ({
    ...wish,
    // Inline deck thumbnails to avoid one Blob read per visible card.
    photos: wish.photos.map((src, slot) => slot && mediaParts(src, 'image') ? url(index, slot) : src),
    audio: mediaParts(wish.audio, 'audio') ? url(index, 'audio') : wish.audio,
  }));
}

async function dashboard(store, participants, participantId, known = {}, compact = false) {
  const participant = participants.find(p => p.id === participantId);
  const [wishes, recipientId] = await Promise.all([
    known.wishes ?? store.readWishes(participantId),
    Object.hasOwn(known, 'recipientId') ? known.recipientId : store.recipientOf(participantId)
  ]);
  const snapshot = recipientId && (compact && store.readWishSnapshot
    ? await store.readWishSnapshot(recipientId) : { wishes: await store.readWishes(recipientId) });
  const recipient = recipientId
    ? { ...participants.find(p => p.id === recipientId), wishes: ensureWishIds(snapshot.wishes).map(recipientWish) }
    : null;
  return { participant, wishes: ensureWishIds(wishes), recipient, etag: snapshot?.etag };
}

async function participantForSession(store, participants, token) {
  const participantId = await store.readSession(token);
  if (!participants.some(participant => participant.id === participantId)) {
    throw Object.assign(new Error('Elige tu nombre para continuar.'), { status: 401 });
  }
  return participantId;
}

export function createApi(store, { secureCookies = false, giftAlerts, defer = () => {}, participants = PARTICIPANTS, cookieName = COOKIE, deviceNotice = false, drawAssignments, iphoneReminders } = {}) {
  const cookieOptions = `Path=/; HttpOnly; SameSite=Lax${secureCookies ? '; Secure' : ''}`;
  const dataForRequest = store.forRequest ?? (() => createStateAccess(store));
  // Scope local backups to this browser session and edition without exposing its cookie.
  async function ownDashboard(data, participantId, token, req, known) {
    const compact = req.headers['x-gift-delivery'] === 'compact-v1';
    const { etag, ...result } = await dashboard(data, participants, participantId, known, compact);
    if (result.recipient && compact) {
      const revision = recipientRevision(result.recipient.id, result.recipient.wishes);
      result.recipient.wishes = compactWishes(result.recipient.wishes, revision);
      result.revision = revision;
      if (BLOB_ETAG.test(etag || '')) {
        result.validator = signValidator(token, [cookieName, participantId, result.recipient.id], revision, etag);
      }
    }
    return { ...result, draftScope: createHash('sha256').update(cookieName + ':' + token).digest('hex') };
  }
  return async function handleApi(req, res, pathname) {
    try {
      if (req.method === 'GET' && pathname === '/api/participants') {
        return send(res, 200, { participants }, {
          'cache-control': 'public, max-age=300',
          'vercel-cdn-cache-control': 'public, s-maxage=900',
        });
      }

      const data = dataForRequest();
      if (req.method === 'POST' && pathname === '/api/session') {
        const body = await readJson(req);
        const participantId = body?.participantId;
        if (!participants.some((participant) => participant.id === participantId)) {
          return send(res, 400, { error: 'Elige a una persona de la lista.' });
        }
        const previousToken = parseCookies(req)[cookieName];
        if (deviceNotice) {
          const knownHere = previousToken && await data.readSession(previousToken) === participantId;
          if (knownHere) return send(res, 200, await ownDashboard(data, participantId, previousToken, req));
          const firstChoice = await data.claimName(participantId);
          if (!firstChoice && body?.acknowledgeDeviceNotice !== true) {
            return send(res, 409, { code: 'DEVICE_NOTICE', error: 'Este nombre ya fue elegido en otro dispositivo.' });
          }
        }
        const token = randomBytes(32).toString('hex');
        await data.startSession(token, participantId, previousToken);
        return send(res, 200, await ownDashboard(data, participantId, token, req), {
          'set-cookie': `${cookieName}=${token}; ${cookieOptions}; Max-Age=2592000`
        });
      }

      const token = parseCookies(req)[cookieName];
      if (req.method === 'DELETE' && pathname === '/api/session') {
        await data.closeSession(token);
        return send(res, 200, { ok: true }, { 'set-cookie': `${cookieName}=; ${cookieOptions}; Max-Age=0` });
      }

      if (req.method === 'GET' && pathname === '/api/dashboard') {
        const participantId = await participantForSession(data, participants, token);
        const query = new URL(req.url ?? pathname, 'http://localhost').searchParams;
        if (['recipient', 'media'].includes(query.get('view'))) {
          return await compactRecipient(data, participants, participantId, query, req, res, token, cookieName);
        }
        return send(res, 200, await ownDashboard(data, participantId, token, req));
      }

      if (pathname === '/api/iphone-reminder' && ['GET', 'POST'].includes(req.method)) {
        const ua = req.headers['user-agent'] ?? '';
        const apple = /iPhone|iPad|iPod/.test(ua);
        const possibleTablet = /Macintosh/.test(ua);
        if (!iphoneReminders || (!apple && !possibleTablet) ||
            ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) {
          return send(res, 404, { error: 'Aviso no disponible.' });
        }
        if (!apple) {
          const tablet = req.method === 'GET'
            ? new URL(req.url, 'http://localhost').searchParams.get('appleMobile') === '1'
            : (await readJson(req))?.appleMobile === true;
          if (!tablet) return send(res, 404, { error: 'Aviso no disponible.' });
        }
        const person = await participantForSession(data, participants, token);
        const result = await iphoneReminders.signup(data, person, { write: req.method === 'POST' });
        if (result.notRevealed) return send(res, 409, { error: 'Primero gira la ruleta.' });
        return send(res, 200, result);
      }

      if (pathname === '/api/iphone-reminders' && ['GET', 'POST'].includes(req.method)) {
        if (!iphoneReminders?.authorize(req.headers.authorization)) {
          return send(res, 401, { error: 'No autorizado.' });
        }
        if (req.method === 'GET') return send(res, 200, await iphoneReminders.due(data, participants));
        const result = await iphoneReminders.acknowledge(participants, await readJson(req));
        if (result.wrongEdition) return send(res, 409, { error: 'Cambió la ronda del sorteo.' });
        if (result.invalid) return send(res, 400, { error: 'Confirmación inválida.' });
        return send(res, 200, result);
      }

      if (pathname === '/api/gift-alert' && (req.method === 'GET' || req.method === 'POST')) {
        if (!giftAlerts || !/\bAndroid\b/i.test(req.headers['user-agent'] ?? '') ||
            ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) {
          return send(res, 404, { error: 'Los avisos solo están disponibles desde este sitio en Android.' });
        }
        const giver = await participantForSession(data, participants, token);
        const recipient = await data.recipientOf(giver);
        if (!recipient) return send(res, 409, { error: 'Primero gira la ruleta.' });
        if ((await data.readWishes(recipient)).length) return send(res, 200, { ready: true });
        if (req.method === 'GET') return send(res, 200, await giftAlerts.settings());
        if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '') ||
            Number(req.headers['content-length'] ?? 0) > 4096) {
          return send(res, 400, { error: 'La suscripción no tiene un formato válido.' });
        }
        return send(res, 200, await giftAlerts.subscribe(data, giver, recipient, await readJson(req)));
      }

      if (req.method === 'PUT' && pathname === '/api/wishes') {
        const participantId = await participantForSession(data, participants, token);
        const body = await readJson(req);
        const wishes = normalizeWishes(body?.wishes);
        if (Buffer.byteLength(JSON.stringify(wishes)) > WISH_LIMIT) {
          return send(res, 413, { error: 'El pedido es muy grande. Quita alguna foto o acorta la nota de voz.' });
        }
        await data.saveWishes(participantId, wishes);
        if (giftAlerts && wishes.length) {
          defer(giftAlerts.published(data, participantId).catch((error) => {
            console.error('No se pudo enviar un aviso de pedido:', error.name);
          }));
        }
        return send(res, 200, await ownDashboard(data, participantId, token, req, { wishes }));
      }

      if (req.method === 'POST' && pathname === '/api/reveal') {
        const participantId = await participantForSession(data, participants, token);
        const recipientId = await data.reveal(participantId, drawAssignments ?? (() => makeAssignments(participants)));
        return send(res, 200, await ownDashboard(data, participantId, token, req, { recipientId }));
      }

      return send(res, 404, { error: 'No encontramos esa página.' });
    } catch (error) {
      if (!error.status) console.error('Error al procesar el pedido:', error.name);
      return send(res, error.status || 500, { error: error.status ? error.message : 'No pudimos completar la acción. Inténtalo de nuevo.' });
    }
  };
}
