import { promises as fs } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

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
