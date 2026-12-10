import { BlobPreconditionFailedError, get, put } from '@vercel/blob';
import { setTimeout } from 'node:timers/promises';
import { hydrateState } from './state-store.mjs';

export function createBlobStore(pathname, blob = { get, put }) {
  async function readVersion() {
    const result = await blob.get(pathname, { access: 'private', useCache: false });
    if (!result) return { state: hydrateState(), etag: null };
    if (result.statusCode !== 200 || !result.blob.etag) {
      throw new Error('Vercel Blob returned no state version');
    }
    const snapshot = await new Response(result.stream).json();
    return { state: hydrateState(snapshot), etag: result.blob.etag };
  }

  async function read() {
    return (await readVersion()).state;
  }

  async function update(change) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const { state, etag } = await readVersion();
      change(state);
      try {
        await blob.put(pathname, JSON.stringify(state), {
          access: 'private',
          addRandomSuffix: false,
          allowOverwrite: Boolean(etag),
          contentType: 'application/json',
          ...(etag ? { ifMatch: etag } : {})
        });
        return state;
      } catch (error) {
        // The initial write also fails safely if another request created the blob first.
        if (!(error instanceof BlobPreconditionFailedError) && (etag || !(await readVersion()).etag)) {
          throw error;
        }
        await setTimeout(Math.min(25 * 2 ** attempt, 200) + Math.random() * 25);
      }
    }
    throw Object.assign(new Error('Alguien más está guardando cambios. Vuelve a intentarlo.'), { status: 503 });
  }

  return { read, update };
}
