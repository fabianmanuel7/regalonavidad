import { promises as fs } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { recipientInDraw } from './participants.mjs';

export function hydrateState(saved = {}) {
  return { wishes: {}, assignments: null, sessions: {}, revealed: {}, ...saved };
}

export function createFileStore(filename) {
  let writes = Promise.resolve();

  async function read() {
    try {
      return hydrateState(JSON.parse(await fs.readFile(filename, 'utf8')));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return hydrateState();
    }
  }

  function update(change) {
    const operation = writes.then(async () => {
      const state = await read();
      change(state);
      await fs.mkdir(path.dirname(filename), { recursive: true });
      const temporary = `${filename}.${process.pid}.${randomBytes(5).toString('hex')}.tmp`;
      try {
        await fs.writeFile(temporary, JSON.stringify(state), { mode: 0o600 });
        await fs.rename(temporary, filename);
      } finally {
        await fs.rm(temporary, { force: true });
      }
      return state;
    });
    writes = operation.catch(() => {});
    return operation;
  }

  return { read, update };
}


export function requireWishes(wishes) {
  if (!wishes?.length) {
    throw Object.assign(new Error('Guarda al menos una idea antes de girar.'), { status: 400 });
  }
}

// Local/file mode keeps its serialized single-document transaction and uses
// the same operation contract as hosted Blob mode.
export function createStateAccess(store) {
  async function readWishes(id) {
    return (await store.read()).wishes[id] || [];
  }

  async function saveWishes(id, wishes) {
    await store.update((state) => { state.wishes[id] = wishes; });
  }

  async function readSession(token) {
    const state = await store.read();
    return token && Object.hasOwn(state.sessions, token) ? state.sessions[token] : null;
  }

  async function claimName(id) {
    let first = false;
    await store.update(state => {
      state.claimedNames ||= {};
      first = !Object.hasOwn(state.claimedNames, id) && !Object.values(state.sessions).includes(id) &&
        !state.revealed[id] && !state.wishes[id]?.length;
      state.claimedNames[id] = true;
    });
    return first;
  }

  async function startSession(token, participantId, previousToken) {
    await store.update((state) => {
      if (previousToken) delete state.sessions[previousToken];
      state.sessions[token] = participantId;
    });
  }

  async function closeSession(token) {
    if (await readSession(token)) await store.update((state) => { delete state.sessions[token]; });
  }

  async function recipientOf(id) {
    const state = await store.read();
    return state.revealed[id] ? recipientInDraw(state.assignments, id) : null;
  }

  async function reveal(id, makeAssignments) {
    const current = await store.read();
    if (current.revealed[id]) return recipientInDraw(current.assignments, id);
    const state = await store.update((next) => {
      if (!next.revealed[id]) {
        requireWishes(next.wishes[id]);
        next.assignments ||= makeAssignments();
        next.revealed[id] = true;
      }
    });
    return recipientInDraw(state.assignments, id);
  }

  return { readWishes, saveWishes, readSession, closeSession, startSession, claimName, recipientOf, reveal };
}
