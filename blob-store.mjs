import { createHash } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { get, put } from '@vercel/blob';
import { hydrateState, requireWishes } from './state-store.mjs';
import { PARTICIPANTS, recipientInDraw } from './participants.mjs';

const SESSION_LIFETIME_MS = 2_592_000_000;
const SESSION_TOKEN = /^[0-9a-f]{64}$/;
const DRAW_READ_DELAYS = [0, 25, 75, 150, 300, 500];

export function createBlobStore(pathname, blob = { get, put }, participants = PARTICIPANTS) {
  const prefix = pathname.replace(/\.json$/, '') + '-v2';
  const drawPath = `${prefix}/draw.json`;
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

  function forRequest() {
    // Old state is never overwritten by the new implementation. Fetch it once
    // only if a requested document still lives in the old layout.
    let legacyRead;
    const legacy = () => legacyRead ??= readJson(pathname).then((state) => hydrateState(state || {}));

    async function readWishes(id) {
      const current = await readJson(wishPath(id));
      return current === null ? (await legacy()).wishes[id] || [] : current.wishes;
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

    async function startSession(token, participantId, previousToken) {
      await closeSession(previousToken);
      await writeJson(sessionPath(token), { participantId, expiresAt: Date.now() + SESSION_LIFETIME_MS }, false);
    }

    async function readRevealed(id) {
      const current = await readJson(revealPath(id));
      return current === null ? Boolean((await legacy()).revealed[id]) : current.revealed === true;
    }

    async function readAssignments() {
      const current = await readJson(drawPath);
      if (current) return current.assignments;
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
        return proposed;
      } catch (error) {
        // The SDK may report a duplicate as a generic BlobError. A successful
        // read of the canonical name is the only acceptable competing winner.
        for (const wait of DRAW_READ_DELAYS) {
          if (wait) await setTimeout(wait);
          const winner = await readJson(drawPath);
          if (winner?.assignments) return winner.assignments;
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

    return { readWishes, saveWishes, readSession, closeSession, startSession, recipientOf, giverFor, reveal };
  }

  return { forRequest };
}
