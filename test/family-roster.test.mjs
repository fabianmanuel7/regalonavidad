import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { Writable } from 'node:stream';
import { createFamilyRoster } from '../family-roster.mjs';

test('family import verifies signature, publishes all portraits then the immutable manifest', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const files = new Map();
  const blob = {
    async get(key) {
      return files.has(key) ? { statusCode: 200, stream: new Response(files.get(key)).body } : null;
    },
    async put(key, value, options) {
      assert.equal(options.access, 'private');
      if (!options.allowOverwrite) assert.equal(files.has(key), false);
      files.set(key, value);
    }
  };
  const fake = Buffer.from('RIFF0123WEBPportrait bytes');
  const people = Array.from({ length: 21 }, (_, i) => ({ id: 'persona-' + i, name: 'Persona ' + String.fromCharCode(65 + i), webp: fake.toString('base64') }));
  const payload = Buffer.from(JSON.stringify({ event: 'family-2026', people }));
  const request = { method: 'POST', headers: {}, body: { signed: payload.toString('base64url'), signature: sign(null, payload, privateKey).toString('base64url') } };
  async function reply(fn, req) {
    const result = {};
    await fn(req, { writeHead(code) { result.code = code; }, end(body) { result.body = JSON.parse(body); } });
    return result;
  }
  const family = createFamilyRoster({ enabled: true, blob, key: publicKey });
  assert.equal((await reply(family.install, { ...request, body: { ...request.body, signature: 'a'.repeat(86) } })).code, 403);
  assert.equal(files.size, 0);
  assert.deepEqual(await reply(family.install, request), { code: 201, body: { installed: 21 } });
  assert.equal(files.size, 22);
  assert.match(Array.from(files.keys()).at(-1), /\/roster.json$/);
  assert.deepEqual((await family.roster())[0], { id: 'persona-0', name: 'Persona A', portraitUrl: '/api/family-portrait?id=persona-0' });
  const portrait = new Writable({ write(chunk, _encoding, cb) { chunks.push(chunk); cb(); } });
  const chunks = [];
  let head;
  portrait.writeHead = (status, headers) => { head = { status, headers }; };
  await family.portrait({ method: 'GET', url: '/api/family-portrait?id=persona-0&v=family-2026-1' }, portrait);
  assert.equal(head.status, 200);
  assert.match(head.headers['cache-control'], /immutable/);
  assert.match(head.headers['vercel-cdn-cache-control'], /s-maxage/);
  assert.deepEqual(Buffer.concat(chunks), fake);
  assert.equal((await reply(family.install, request)).code, 409);
  assert.equal((await reply(createFamilyRoster({ enabled: false, blob, key: publicKey }).install, request)).code, 404);
});

test('the family edition draws all 21 afresh and ignores the demo cookie', async () => {
  const { createApi } = await import('../api-handler.mjs');
  const people = Array.from({ length: 21 }, (_, i) => ({ id: 'family-' + i, name: 'Persona ' + i }));
  const state = { wishes: {}, assignments: null, revealed: {}, sessions: { old: people[0].id } };
  const handle = createApi({
    read: async () => structuredClone(state),
    update: async (callback) => { callback(state); return structuredClone(state); }
  }, { participants: people, cookieName: 'santa_family_2026' });
  async function req(method, path, body, cookie) {
    const result = {};
    await handle({ method, body, headers: { cookie } }, {
      writeHead(code, headers) { result.code = code; result.cookie = headers['set-cookie']?.split(';')[0]; },
      end(body) { result.body = JSON.parse(body); }
    }, path);
    return result;
  }
  assert.equal((await req('GET', '/api/dashboard', undefined, 'santa_session=old')).code, 401);
  const winners = [];
  for (const person of people) {
    const session = await req('POST', '/api/session', { participantId: person.id });
    assert.equal(session.code, 200);
    assert.match(session.cookie, /^santa_family_2026=/);
    assert.equal((await req('PUT', '/api/wishes', { wishes: [{ text: 'Pedido local' }] }, session.cookie)).code, 200);
    const result = await req('POST', '/api/reveal', undefined, session.cookie);
    assert.equal(result.code, 200);
    assert.notEqual(result.body.recipient.id, person.id);
    winners.push(result.body.recipient.id);
  }
  assert.equal(new Set(winners).size, people.length);
});

test('simultaneous reads share one Blob call even when it fails, then retry', async () => {
  let gets = 0, rejectFirst, resolveSecond;
  const first = new Promise((_, reject) => { rejectFirst = reject; });
  const second = new Promise(resolve => { resolveSecond = resolve; });
  const family = createFamilyRoster({ enabled: true, blob: { get: () => ++gets === 1 ? first : second } });
  const failed = Promise.allSettled(Array.from({ length: 21 }, () => family.roster()));
  assert.equal(gets, 1);
  rejectFirst(new Error('temporary error'));
  assert.ok((await failed).every(x => x.status === 'rejected'));
  const success = Promise.all(Array.from({ length: 21 }, () => family.roster()));
  assert.equal(gets, 2);
  const people = [{ id: 'example' }];
  resolveSecond({ statusCode: 200, stream: new Response(JSON.stringify(people)).body });
  assert.deepEqual(await success, Array.from({ length: 21 }, () => people));
  assert.deepEqual(await family.roster(), people);
  assert.equal(gets, 2);
});
