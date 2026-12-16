import { verify } from 'node:crypto';
import { Readable } from 'node:stream';
import { get, put } from '@vercel/blob';

export const FAMILY_STATE_PATH = 'regalonavidad/family-2026/state.json';
const prefix = 'regalonavidad/family-2026';
const rosterPath = prefix + '/roster.json';
const portraitPath = (id) => prefix + '/portraits/' + id + '.webp';
const slug = /^[a-z][a-z0-9-]{0,39}$/;
const MAX_BODY = 2_000_000;
const INSTALL_KEY = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAS3hjcw77qFZ/xhg6jRL6RyrGGOIPHGhG/3y/grKpvbA=\n-----END PUBLIC KEY-----\n";

function json(res, code, value) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}

async function bodyOf(req) {
  if (Number(req.headers['content-length'] ?? 0) > MAX_BODY) throw Error('body');
  if (req.body !== undefined) {
    if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) {
      if (Buffer.byteLength(req.body) > MAX_BODY) throw Error('body');
      return JSON.parse(req.body.toString());
    }
    return req.body;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Error('body');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

function verifiedBundle(bundle, key) {
  const { signed, signature } = bundle ?? {};
  if (typeof signed !== 'string' || signed.length > MAX_BODY ||
      typeof signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(signature)) throw Error('signature');
  const payload = Buffer.from(signed, 'base64url');
  if (!verify(null, payload, key, Buffer.from(signature, 'base64url'))) throw Error('signature');
  const data = JSON.parse(payload.toString('utf8'));
  if (data.event !== 'family-2026' || !Array.isArray(data.people) ||
      data.people.length !== 21) throw Error('roster');
  const seen = new Set();
  return data.people.map(({ id, name, webp }) => {
    if (typeof id !== 'string' || !slug.test(id) || seen.has(id) ||
        typeof name !== 'string' || name !== name.trim() || !/^[\p{L}][\p{L}\p{M} .'-]{0,49}$/u.test(name) ||
        typeof webp !== 'string' || webp.length > 200_000) throw Error('profile');
    const photo = Buffer.from(webp, 'base64');
    if (photo.length < 20 || photo.toString('ascii', 0, 4) !== 'RIFF' ||
        photo.toString('ascii', 8, 12) !== 'WEBP') throw Error('photo');
    seen.add(id);
    return { id, name, photo };
  });
}

export function createFamilyRoster({
  blob = { get, put },
  enabled = process.env.VERCEL_ENV === 'production',
  key = INSTALL_KEY
} = {}) {
  let installed;
  let missedAt = 0;
  let rosterRead;
  async function roster() {
    if (!enabled) return null;
    if (installed) return installed;
    if (Date.now() - missedAt < 2000) return null;
    return rosterRead ??= loadRoster().finally(() => { rosterRead = undefined; });
  }
  async function loadRoster() {
    const result = await blob.get(rosterPath, { access: 'private', useCache: false });
    if (!result) {
      missedAt = Date.now();
      return null;
    }
    if (result.statusCode !== 200 || !result.stream) throw Error('family roster unreadable');
    installed = await new Response(result.stream).json();
    return installed;
  }
  async function install(req, res) {
    if (!enabled || req.method !== 'POST') return json(res, 404, { error: 'No encontrado.' });
    let people;
    try { people = verifiedBundle(await bodyOf(req), key); }
    catch { return json(res, 403, { error: 'Carga no autorizada o formato inválido.' }); }
    missedAt = 0;
    if (installed || await loadRoster()) return json(res, 409, { error: 'La familia ya está cargada.' });
    for (let i = 0; i < people.length; i += 5) {
      await Promise.all(people.slice(i, i + 5).map(({ id, photo }) =>
        blob.put(portraitPath(id), photo, {
          access: 'private', contentType: 'image/webp', addRandomSuffix: false, allowOverwrite: true
        })));
    }
    const manifest = people.map(({ id, name }) => ({ id, name, portraitUrl: '/api/family-portrait?id=' + id }));
    await blob.put(rosterPath, JSON.stringify(manifest), {
      access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: false
    });
    installed = manifest;
    return json(res, 201, { installed: manifest.length });
  }
  async function portrait(req, res) {
    if (!enabled || req.method !== 'GET') return json(res, 404, { error: 'No encontrado.' });
    const query = new URL(req.url, 'https://regalonavidad-one.vercel.app').searchParams;
    const id = query.get('id');
    const versioned = query.get('v') === 'family-2026-1';
    if (!id || !slug.test(id) || !(await roster())?.some((p) => p.id === id)) {
      return json(res, 404, { error: 'No encontrado.' });
    }
    const result = await blob.get(portraitPath(id), { access: 'private', useCache: false });
    if (!result || result.statusCode !== 200 || !result.stream) return json(res, 404, { error: 'No encontrado.' });
    res.writeHead(200, {
      'content-type': 'image/webp',
      'cache-control': versioned ? 'public, max-age=604800, immutable' : 'public, max-age=3600',
      'vercel-cdn-cache-control': 'public, s-maxage=86400',
      'x-content-type-options': 'nosniff'
    });
    await new Promise((ok, fail) => {
      const stream = Readable.fromWeb(result.stream);
      stream.on('error', fail);
      res.once('finish', ok);
      res.once('close', ok);
      stream.pipe(res);
    });
  }
  return { roster, install, portrait };
}
