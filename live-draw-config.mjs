import { verify } from 'node:crypto';
import { get, list, put } from '@vercel/blob';
import { createDrawSampler, normalizeDrawPolicy } from './draw-policy.mjs';

export const LIVE_STATE = 'regalonavidad/family-2026-live/state.json';
const configPath = 'regalonavidad/family-2026-live-config.json';
const KEY = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAbaujm4I+i/aouVpY+ywrFDQ3XYRDd1Owz7aFKAkl+50=\n-----END PUBLIC KEY-----\n";
const LIMIT = 8192;

function reply(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  return res.end(JSON.stringify(payload));
}

async function readBody(req) {
  if (Number(req.headers['content-length'] || 0) > LIMIT) throw new Error('Size');
  if (req.body !== undefined) {
    const source = Buffer.isBuffer(req.body) ? req.body.toString() : req.body;
    if (typeof source !== 'string') return source;
    if (source.length > LIMIT) throw new Error('Size');
    return JSON.parse(source);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > LIMIT) throw new Error('Size');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

export function createLiveDrawConfig({ blob = { get, list, put }, enabled = process.env.VERCEL_ENV === 'production', key = KEY } = {}) {
  let configured;
  async function read(people) {
    if (!enabled) return null;
    if (configured) return configured;
    const result = await blob.get(configPath, { access: 'private', useCache: false });
    if (!result) return null;
    if (result.statusCode !== 200 || !result.stream) throw new Error('Live draw config unreadable');
    const { policy } = await new Response(result.stream).json();
    configured = createDrawSampler(people, policy);
    return configured;
  }
  async function install(req, res, people) {
    if (!enabled || req.method !== 'POST' || !people?.length) return reply(res, 404, { error: 'No encontrado.' });
    let policy;
    try {
      const { signed, signature } = await readBody(req);
      if (typeof signed !== 'string' || signed.length > LIMIT || !/^[a-zA-Z0-9_-]{86}$/.test(signature ?? '')) throw new Error('Format');
      const bytes = Buffer.from(signed, 'base64url');
      if (!verify(null, bytes, key, Buffer.from(signature, 'base64url'))) throw new Error('Signature');
      const data = JSON.parse(bytes.toString());
      if (data.version !== 'family-2026-live') throw new Error('Edition');
      policy = normalizeDrawPolicy(people, data.policy);
    } catch {
      return reply(res, 403, { error: 'No autorizado.' });
    }
    if (await read(people)) return reply(res, 409, { error: 'El sorteo ya está activo.' });
    const existing = await Promise.all(['regalonavidad/family-2026-live-v2/', 'regalonavidad/family-2026-live-push/'].map(prefix =>
      blob.list({ prefix, limit: 1 })));
    if (existing.some(page => page.blobs.length) ||
        await blob.get(LIVE_STATE, { access: 'private', useCache: false })) {
      return reply(res, 409, { error: 'La edición no está vacía.' });
    }
    // Validate feasibility with a real sample before mutating the live pointer.
    const sampler = createDrawSampler(people, policy);
    sampler.draw();
    try {
      await blob.put(configPath, JSON.stringify({ policy }), {
        access: 'private', addRandomSuffix: false, allowOverwrite: false, contentType: 'application/json'
      });
    } catch (error) {
      if (await read(people)) return reply(res, 409, { error: 'El sorteo ya está activo.' });
      throw error;
    }
    configured = sampler;
    return reply(res, 201, { active: true, profiles: people.length, startedEmpty: true });
  }
  return { read, install };
}
