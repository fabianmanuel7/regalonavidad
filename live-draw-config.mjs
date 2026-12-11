import { createHash, verify } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { get, list, put } from '@vercel/blob';
import { createDrawSampler, normalizeDrawPolicy } from './draw-policy.mjs';

export const LIVE_STATE = 'regalonavidad/family-2026-live/state.json';
const configPath = 'regalonavidad/family-2026-live-config.json';
const KEY = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAbaujm4I+i/aouVpY+ywrFDQ3XYRDd1Owz7aFKAkl+50=\n-----END PUBLIC KEY-----\n";
const PRESET_KEY = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA7TOl54mbY8mzOhySH1HhKom2FAQE5HlUW7k3xiugkKU=\n-----END PUBLIC KEY-----\n";
const DRAW_PATH = LIVE_STATE.replace(/\.json$/, '') + '-v2/draw.json';
const ROUND_KEY = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAVjFnY9lmCAmpczWQ1NJeHzO6Z23JKjD1jilPayPuO8k=\n-----END PUBLIC KEY-----\n";
const ROUND3_KEY = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA55EZ9XsRj+eaWGvX+ea3/8ZhL5rbPfSjQ/zydp4ei6k=\n-----END PUBLIC KEY-----\n";
const ROUND_STATE = 'regalonavidad/family-2026-round-2/state.json';
const ROUND_CONFIG = 'regalonavidad/family-2026-round-2-config.json';
const ROUND_DATA_PREFIX = ROUND_STATE.replace(/\.json$/, '') + '-v2/';
const ROUND_DRAW = ROUND_DATA_PREFIX + 'draw.json';
const ROUND3_STATE = 'regalonavidad/family-2026-round-3/state.json';
const ROUND3_CONFIG = 'regalonavidad/family-2026-round-3-config.json';
const AMEND_KEY = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAwiI26DnNFIxE6NwMhCq3ZHQrj5F8m1HLdG7uUX4BEDM=\n-----END PUBLIC KEY-----\n";
const ROUND3_AMENDMENT = 'regalonavidad/family-2026-round-3-amendment.json';
const ROUND3_DRAW = ROUND3_STATE.replace(/\.json$/, '') + '-v2/draw.json';
const ROUND4_STATE = 'regalonavidad/family-2026-round-4/state.json';
const ROUND4_CONFIG = 'regalonavidad/family-2026-round-4-config.json';
const LIMIT = 8192;
const ROUND4_MISS_TTL_MS = 30_000;
const fingerprint = (policy) => createHash('sha256').update(JSON.stringify(policy)).digest('hex');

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

export function createLiveDrawConfig({ blob = { get, list, put }, enabled = process.env.VERCEL_ENV === 'production', key = KEY, presetKey = PRESET_KEY, roundKey = ROUND_KEY, round3Key = ROUND3_KEY, amendKey = AMEND_KEY } = {}) {
  let configured;
  let nextRound;
  let lastRound4Miss = -Infinity;
  let round4Read;
  function checkRound4() {
    if (round4Read) return round4Read;
    const started = Date.now();
    return round4Read = readPrivate(ROUND4_CONFIG).then((config) => {
      if (!config) lastRound4Miss = started;
      return config;
    }).finally(() => { round4Read = undefined; });
  }
  async function readPrivate(path) {
    const result = await blob.get(path, { access: 'private', useCache: false });
    if (!result) return null;
    if (result.statusCode !== 200 || !result.stream) throw new Error('Live draw data unreadable');
    return new Response(result.stream).json();
  }
  async function read(people) {
    if (!enabled) return null;
    if (configured) return configured;
    const record = await readPrivate(configPath);
    if (!record) return null;
    configured = createDrawSampler(people, record.policy);
    return configured;
  }
  async function reservePreset(res, people, fixedPairs) {
    const record = await readPrivate(configPath);
    if (!record) return reply(res, 409, { error: 'El sorteo definitivo no está activo.' });
    let policy;
    try {
      if (!Array.isArray(fixedPairs) || !fixedPairs.length) throw new Error('Missing preset');
      policy = normalizeDrawPolicy(people, { ...record.policy, fixedPairs });
    } catch { return reply(res, 400, { error: 'La configuración no es compatible.' }); }

    function finish(existing) {
      if (!fixedPairs.every(([a,b]) => existing.assignments?.[a] === b)) {
        return reply(res, 409, { code: 'DRAW_ALREADY_ASSIGNED', error: 'El sorteo ya estaba generado. No cambió ningún resultado.' });
      }
      return reply(res, 200, { reserved: true, existing: true });
    }

    const previous = await readPrivate(DRAW_PATH);
    if (previous) return finish(previous);
    const assignments = createDrawSampler(people, policy).draw();
    try {
      // Use the exact same create-only destination as the first reveal.
      // Neither side can overwrite a draw that has already won the race.
      await blob.put(DRAW_PATH, JSON.stringify({ assignments }), {
        access: 'private', addRandomSuffix: false, allowOverwrite: false, contentType: 'application/json'
      });
    } catch (error) {
      for (const delay of [0, 30, 100, 250, 500]) {
        if (delay) await sleep(delay);
        const existing = await readPrivate(DRAW_PATH);
        if (existing) return finish(existing);
      }
      throw error;
    }
    return reply(res, 201, { reserved: true, existing: false });
  }
  async function edition(people, { allowReadCache = false } = {}) {
    if (!enabled) return null;
    if (nextRound?.statePath === ROUND4_STATE) return nextRound;
    // Only reads may tolerate a short negative cache. Mutations always check
    // the authoritative config so a warm instance cannot write an old round.
    if (allowReadCache && nextRound?.statePath === ROUND3_STATE &&
        Date.now() - lastRound4Miss < ROUND4_MISS_TTL_MS) return nextRound;
    const replacement = await checkRound4();
    if (replacement) {
      nextRound = { statePath: ROUND4_STATE, cookieName: 'santa_family_round4_2026', draw: createDrawSampler(people, replacement.policy).draw };
      return nextRound;
    }
    if (nextRound?.statePath === ROUND3_STATE || nextRound?.statePath === ROUND4_STATE) return nextRound;
    const latest = await readPrivate(ROUND3_CONFIG);
    if (nextRound?.statePath === ROUND4_STATE) return nextRound;
    if (latest) {
      const overlay = await readPrivate(ROUND3_AMENDMENT);
      const base = normalizeDrawPolicy(people, latest.policy);
      const effective = overlay?.baseHash === fingerprint(base) ? overlay.policy : base;
      if (nextRound?.statePath === ROUND4_STATE) return nextRound;
      nextRound = { statePath: ROUND3_STATE, cookieName: 'santa_family_round3_2026', draw: createDrawSampler(people, effective).draw };
      return nextRound;
    }
    if (nextRound) return nextRound;
    const newer = await readPrivate(ROUND_CONFIG);
    if (nextRound) return nextRound;
    if (newer) {
      nextRound = { statePath: ROUND_STATE, cookieName: 'santa_family_round2_2026', draw: createDrawSampler(people, newer.policy).draw };
      return nextRound;
    }
    const original = await read(people);
    return nextRound ?? (original && { statePath: LIVE_STATE, cookieName: 'santa_family_live_2026', draw: original.draw });
  }

  async function resetRound(res, people, data, amendedPolicy = null) {
    const carry = data.version === 'family-2026-round-3';
    const targetState = amendedPolicy ? ROUND4_STATE : carry ? ROUND3_STATE : ROUND_STATE;
    const targetConfig = amendedPolicy ? ROUND4_CONFIG : carry ? ROUND3_CONFIG : ROUND_CONFIG;
    const dataPrefix = targetState.replace(/\.json$/, '') + '-v2/';
    const targetDraw = dataPrefix + 'draw.json';
    const cookieName = amendedPolicy ? 'santa_family_round4_2026' : carry ? 'santa_family_round3_2026' : 'santa_family_round2_2026';
    const previous = await readPrivate(amendedPolicy ? ROUND3_CONFIG : carry ? ROUND_CONFIG : configPath);
    if (!previous) return reply(res, 409, { error: 'El sorteo anterior no está disponible.' });
    const previousPolicy = normalizeDrawPolicy(people, previous.policy);
    const previousHash = fingerprint(previousPolicy);
    if (data.expectedPolicy !== previousHash) return reply(res, 409, { error: 'Las reglas anteriores no coinciden.' });

    let policy;
    try {
      if (amendedPolicy || carry) {
        policy = amendedPolicy ?? previousPolicy;
        if (!policy.fixedPairs.length) throw new Error('No fixed assignments to preserve');
      } else {
        if (!Array.isArray(data.fixedPairs) || !data.fixedPairs.length) throw new Error('Missing fixed assignments');
        if (data.extraExcludedEdges !== undefined && !Array.isArray(data.extraExcludedEdges)) throw new Error('Invalid exclusions');
        policy = normalizeDrawPolicy(people, { ...previousPolicy, fixedPairs: data.fixedPairs,
          excludedEdges: [...(previousPolicy.excludedEdges ?? []), ...(data.extraExcludedEdges ?? [])] });
      }
    } catch { return reply(res, 400, { error: 'El ajuste no es compatible.' }); }

    const originalDraw = await readPrivate(amendedPolicy ? ROUND3_DRAW : carry ? ROUND_DRAW : DRAW_PATH);
    if (!originalDraw || !policy.fixedPairs.every(([a,b]) => originalDraw.assignments?.[a] === b)) {
      return reply(res, 409, { error: 'Las asignaciones fijas previas no coinciden.' });
    }
    const hash = fingerprint(policy);
    async function alreadyActive() {
      const existing = await readPrivate(targetConfig);
      if (!existing) return false;
      if (existing.hash !== hash) {
        reply(res, 409, { error: 'Ya hay otra configuración para la ronda.' });
      } else {
        reply(res, 200, { active: true, alreadyActive: true, verified: true });
      }
      return true;
    }
    if (await alreadyActive()) return;
    const [store, alerts, legacy] = await Promise.all([
      blob.list({ prefix: dataPrefix, limit: 2 }),
      blob.list({ prefix: targetState.replace(/\.json$/, '') + '-push/', limit: 1 }),
      readPrivate(targetState)
    ]);
    if (legacy || alerts.blobs.length || store.hasMore || store.blobs.some(b => b.pathname !== targetDraw)) {
      return reply(res, 409, { error: 'La nueva ronda ya contiene datos.' });
    }

    // Prepare the canonical result before exposing the new edition, never a reveal.
    const sampler = createDrawSampler(people, policy);
    const existingDraw = await readPrivate(targetDraw);
    if (existingDraw && existingDraw.policyHash !== hash) {
      return reply(res, 409, { error: 'La nueva ronda contiene un sorteo distinto.' });
    }
    if (!existingDraw) {
      try {
        await blob.put(targetDraw, JSON.stringify({ assignments: sampler.draw(), policyHash: hash }), {
          access: 'private', addRandomSuffix: false, allowOverwrite: false, contentType: 'application/json'
        });
      } catch (error) {
        const winner = await readPrivate(targetDraw);
        if (winner?.policyHash !== hash) throw error;
      }
    }
    try {
      await blob.put(targetConfig, JSON.stringify({ policy, hash }), {
        access: 'private', addRandomSuffix: false, allowOverwrite: false, contentType: 'application/json'
      });
    } catch (error) {
      if (await alreadyActive()) return;
      throw error;
    }
    nextRound = { statePath: targetState, cookieName, draw: sampler.draw };
    return reply(res, 201, { active: true, profiles: people.length, startedEmpty: true,
      verified: true, blockedPairs: policy.blockedPairs.length, fixedPairs: policy.fixedPairs.length, siblingGroups: policy.halfChanceGroups.length,
      directedExclusions: policy.excludedEdges?.length ?? 0 });
  }

  async function addExclusions(res, people, data) {
    const previous = await readPrivate(ROUND3_CONFIG);
    if (!previous) return reply(res, 409, { error: 'La ronda anterior no está activa.' });
    const base = normalizeDrawPolicy(people, previous.policy);
    const baseHash = fingerprint(base);
    if (data.expectedPolicy !== baseHash) return reply(res, 409, { error: 'Las reglas anteriores no coinciden.' });
    let policy;
    try {
      if (!Array.isArray(data.extraExcludedEdges) || data.extraExcludedEdges.length === 0) throw new Error('Missing exclusions');
      const excludedEdges = [...new Map([...(base.excludedEdges ?? []), ...data.extraExcludedEdges]
        .map(edge => [JSON.stringify(edge), edge])).values()];
      policy = normalizeDrawPolicy(people, { ...base, excludedEdges });
    } catch { return reply(res, 400, { error: 'Las exclusiones no son compatibles.' }); }

    const hash = fingerprint(policy);
    const next = await readPrivate(ROUND4_CONFIG);
    if (next) {
      return next.hash === hash
        ? reply(res, 200, { verified: true, reset: true, alreadyActive: true })
        : reply(res, 409, { error: 'Hay una ronda diferente activa.' });
    }
    const original = await readPrivate(ROUND3_DRAW);
    if (!original?.assignments || original.policyHash !== baseHash) {
      return reply(res, 409, { error: 'El sorteo canónico no coincide con la política.' });
    }
    if (data.extraExcludedEdges.some(([a,b]) => original.assignments[a] === b)) {
      if (data.allowReset !== true) return reply(res, 409, { code: 'NEEDS_RESET', error: 'Se necesita una ronda nueva.' });
      return resetRound(res, people, data, policy);
    }

    const amendment = await readPrivate(ROUND3_AMENDMENT);
    if (amendment && amendment.hash !== hash) return reply(res, 409, { error: 'Ya existe un ajuste distinto.' });
    if (!amendment) {
      try {
        await blob.put(ROUND3_AMENDMENT, JSON.stringify({ baseHash, hash, policy }), {
          access: 'private', addRandomSuffix: false, allowOverwrite: false, contentType: 'application/json'
        });
      } catch (error) {
        const winner = await readPrivate(ROUND3_AMENDMENT);
        if (winner?.hash !== hash) throw error;
      }
    }
    if (nextRound?.statePath === ROUND3_STATE) nextRound = undefined;
    return reply(res, 200, { verified: true, reset: false, directedExclusions: policy.excludedEdges.length });
  }

  async function install(req, res, people) {
    if (!enabled || req.method !== 'POST' || !people?.length) return reply(res, 404, { error: 'No encontrado.' });
    let data;
    let policy;
    try {
      const { signed, signature } = await readBody(req);
      if (typeof signed !== 'string' || signed.length > LIMIT || !/^[a-zA-Z0-9_-]{86}$/.test(signature ?? '')) throw new Error('Format');
      const bytes = Buffer.from(signed, 'base64url');
      data = JSON.parse(bytes.toString());
      const isPreset = data.version === 'family-2026-preset';
      const isReset = data.version === 'family-2026-round-2';
      const isRepeat = data.version === 'family-2026-round-3';
      const isAmendment = data.version === 'family-2026-round-3-amendment';
      const verifier = isAmendment ? amendKey : isRepeat ? round3Key : isReset ? roundKey : isPreset ? presetKey : key;
      if (!verify(null, bytes, verifier, Buffer.from(signature, 'base64url'))) throw new Error('Signature');
      if (isAmendment) return addExclusions(res, people, data);
      if (isReset || isRepeat) return resetRound(res, people, data);
      if (isPreset) return reservePreset(res, people, data.fixedPairs);
      if (data.version !== 'family-2026-live') throw new Error('Edition');
      policy = normalizeDrawPolicy(people, data.policy);
    } catch {
      return reply(res, 403, { error: 'No autorizado.' });
    }
    if (await read(people)) return reply(res, 409, { error: 'El sorteo ya está activo.' });
    const existing = await Promise.all([LIVE_STATE.replace(/\.json$/, '') + '-v2/', LIVE_STATE.replace(/\.json$/, '') + '-push/'].map(prefix =>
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
  return { read, edition, install };
}
