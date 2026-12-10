import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { BlobPreconditionFailedError } from '@vercel/blob';
import { createBlobStore } from '../blob-store.mjs';

function mockBlob() {
  let content;
  let version = 0;
  return {
    async get(_name, options) {
      assert.deepEqual(options, { access: 'private', useCache: false });
      const result = content === undefined ? null : {
        statusCode: 200,
        blob: { etag: `"${version}"` },
        stream: new Response(content).body
      };
      await setImmediate();
      return result;
    },
    async put(_name, body, options) {
      assert.equal(options.access, 'private');
      assert.equal(options.addRandomSuffix, false);
      if (options.allowOverwrite && options.ifMatch !== `"${version}"`) {
        throw new BlobPreconditionFailedError();
      }
      if (!options.allowOverwrite && content !== undefined) {
        throw new Error('Blob already exists');
      }
      content = body;
      version++;
    }
  };
}

test('concurrent instances create one state without losing other writes', async () => {
  const shared = mockBlob();
  const stores = Array.from({ length: 6 }, () => createBlobStore('test.json', shared));

  await Promise.all(stores.map((store, index) => store.update((state) => {
    state.wishes[index] = [{ text: String(index) }];
    state.assignments ??= { firstWriter: index };
  })));

  const state = await stores[0].read();
  assert.equal(Object.keys(state.wishes).length, 6);
  assert.equal(state.assignments.firstWriter, 0);

  await Promise.all(stores.map((store, index) => store.update((next) => { next.revealed[index] = true; })));
  const latest = await stores[0].read();
  assert.equal(Object.keys(latest.revealed).length, 6);
  assert.deepEqual(latest.assignments, state.assignments);
});
