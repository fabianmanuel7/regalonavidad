import { createHash } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { get, list, put } from '@vercel/blob';
import { hydrateState, requireWishes } from './state-store.mjs';
import { PARTICIPANTS, recipientInDraw } from './participants.mjs';

const SESSION_LIFETIME_MS = 2_592_000_000;
const SESSION_TOKEN = /^[0-9a-f]{64}$/;
const DRAW_READ_DELAYS = [0, 25, 75, 150, 300, 500];

export function createBlobStore(pathname, blob = { get, list, put }, participants = PARTICIPANTS, { v2Only = false } = {}) {
  const prefix = pathname.replace(/\.json$/, '') + '-v2';
  const drawPath = `${prefix}/draw.json`;
  const claimsReadyPath = `${prefix}/name-claims-seeded.json`;
  const claimPath = (id) => `${prefix}/name-claims/${id}.json`;
  let initialization;
  let immutableAssignments;
  const wishPath = (id) => `${prefix}/wishes/${id}.json`;
  const revealPath = (id) => `${prefix}/revealed/${id}.json`;
  const sessionPath = (token) => `${prefix}/sessions/${createHash('sha256').update(token).digest('hex')}.json`;

  async function readJson(key) {
    const result = await blob.get(key, { access: 'private', useCache: false });
    if (!result) return null;
    if (result.statusCode !== 200 || !result.stream) throw new Error('Vercel Blob returned no document');
    return new Response(result.stream).json();
  }

  function writeJson(key, value, allowOverwrite) {
    return blob.put(key, JSON.stringify(value), {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite,
      contentType: 'application/json'
    });
  }

  // Only the family edition calls this. Existing session documents contain an
  // id and expiry, never a raw cookie or a contact address.
  async function createClaim(id) {
    const path = claimPath(id);
    if (await readJson(path)) return false;
    try {
      await writeJson(path, { claimed: true }, false);
      return true;
    } catch (error) {
      for (const wait of [0, 25, 75, 200]) {
        if (wait) await setTimeout(wait);
        if (await readJson(path)) return false;
      }
      throw error;
    }
  }

  async function seedClaims() {
    if (await readJson(claimsReadyPath) || typeof blob.list !== 'function') return;
    const ids = new Set(participants.map(p => p.id));
    const seen = new Set();
    let cursor;
    do {
      const page = await blob.list({ prefix: `${prefix}/sessions/`, limit: 100, cursor });
      for (let i = 0; i < page.blobs.length; i += 8) {
        const matches = await Promise.all(page.blobs.slice(i, i + 8).map(item => readJson(item.pathname)));
        for (const session of matches) if (ids.has(session?.participantId)) seen.add(session.participantId);
      }
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor && seen.size < ids.size);
    await Promise.all([...seen].map(createClaim));
    try { await writeJson(claimsReadyPath, { done: true }, false); }
    catch (error) { if (!(await readJson(claimsReadyPath))) throw error; }
  }

  function forRequest() {
    // Old state is never overwritten by the new implementation. Fetch it once
    // only if a requested document still lives in the old layout.
    let legacyRead;
    const legacy = () => legacyRead ??= (v2Only ? Promise.resolve(hydrateState({}))
      : readJson(pathname).then((state) => hydrateState(state || {})));

    async function readWishSnapshot(id, ifNoneMatch) {
      const current = await blob.get(wishPath(id), {
        access: 'private', useCache: false, ...(ifNoneMatch ? { ifNoneMatch } : {}),
      });
      if (!current) return { wishes: (await legacy()).wishes[id] || [] };
      if (current.statusCode === 304 && ifNoneMatch) return { unchanged: true };
      if (current.statusCode !== 200 || !current.stream) throw new Error('Vercel Blob returned no wish document');
      const { wishes } = await new Response(current.stream).json();
      return { wishes, etag: current.blob?.etag };
    }
    async function readWishes(id) {
      return (await readWishSnapshot(id)).wishes;
    }

    function saveWishes(id, wishes) {
      // Each participant owns a complete replacement document, including the
      // empty array. No other participant rewrites it or competes for its ETag.
      return writeJson(wishPath(id), { wishes }, true);
    }

    async function readSession(token) {
      if (!SESSION_TOKEN.test(token || '')) return null;
      const current = await readJson(sessionPath(token));
      if (current) return current.expiresAt > Date.now() ? current.participantId : null;
      const state = await legacy();
      return Object.hasOwn(state.sessions, token) ? state.sessions[token] : null;
    }

    async function closeSession(token) {
      if (!await readSession(token)) return;
      // A tombstone also revokes cookies created by the old implementation.
      await writeJson(sessionPath(token), { participantId: null, expiresAt: 0 }, true);
    }

    async function claimName(id) {
      // A temporary list failure shouldn't lock people out of a test draw.
      await (initialization ??= seedClaims().catch((error) => {
        initialization = undefined;
        console.error('No se pudo comprobar las sesiones anteriores:', error.name);
      }));
      if (!await createClaim(id)) return false;
      return !await readRevealed(id) && !(await readWishes(id)).length;
    }

    async function startSession(token, participantId, previousToken) {
      await closeSession(previousToken);
      await writeJson(sessionPath(token), { participantId, expiresAt: Date.now() + SESSION_LIFETIME_MS }, false);
    }

    async function readRevealed(id) {
      const current = await readJson(revealPath(id));
      return current === null ? Boolean((await legacy()).revealed[id]) : current.revealed === true;
    }

    async function readAssignments() {
      if (immutableAssignments) return immutableAssignments;
      const current = await readJson(drawPath);
      // Only memoize the confirmed, create-only draw for this exact round.
      // Never retain a miss or cache editable wishes, sessions or reveal flags.
      if (current?.assignments) return immutableAssignments = current.assignments;
      return (await legacy()).assignments;
    }

    async function ensureAssignments(makeAssignments) {
      const existing = await readAssignments();
      if (existing) return existing;
      const proposed = makeAssignments();
      try {
        // This name is create-only in every instance. The upload itself picks
        // the only winner; no caller ever overwrites it with its own proposal.
        await writeJson(drawPath, { assignments: proposed }, false);
        return immutableAssignments = proposed;
      } catch (error) {
        // The SDK may report a duplicate as a generic BlobError. A successful
        // read of the canonical name is the only acceptable competing winner.
        for (const wait of DRAW_READ_DELAYS) {
          if (wait) await setTimeout(wait);
          const winner = await readJson(drawPath);
          if (winner?.assignments) return immutableAssignments = winner.assignments;
        }
        throw error;
      }
    }

    async function recipientOf(id) {
      if (!await readRevealed(id)) return null;
      return recipientInDraw(await readAssignments(), id);
    }

    async function giverFor(recipient) {
      const assignments = await readAssignments();
      const giver = participants.find(({ id }) => recipientInDraw(assignments, id) === recipient)?.id;
      return giver && await readRevealed(giver) ? giver : null;
    }

    async function reveal(id, makeAssignments) {
      if (await readRevealed(id)) return recipientInDraw(await readAssignments(), id);
      requireWishes(await readWishes(id));
      const assignments = await ensureAssignments(makeAssignments);
      await writeJson(revealPath(id), { revealed: true }, true);
      return recipientInDraw(assignments, id);
    }

    return { readWishes, readWishSnapshot, saveWishes, readSession, closeSession, startSession, claimName, recipientOf, giverFor, reveal };
  }

  return { forRequest };
}
