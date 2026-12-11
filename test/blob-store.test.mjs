import assert from 'node:assert/strict';
import http from 'node:http';
import { createECDH, createHash, randomBytes } from 'node:crypto';
import webPush from 'web-push';
import { get as sdkGet } from '@vercel/blob';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';
import { createGiftAlerts } from '../gift-alerts.mjs';
import { createIphoneReminders } from '../iphone-reminders.mjs';
import test from 'node:test';
import { once } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import { createApi } from '../api-handler.mjs';
import { createBlobStore } from '../blob-store.mjs';
import { blobStatePath } from '../vercel-handler.mjs';

const IDS = ['ana', 'luis', 'sofia', 'diego', 'carmen', 'mateo', 'nellvis', 'pedro'];
const stateKey = 'events/preview/state.json';
const drawKey = 'events/preview/state-v2/draw.json';

function mockBlob(legacy) {
  const contents = new Map(legacy ? [[stateKey, JSON.stringify(legacy)]] : []);
  const writes = [];
  let duplicateDrawWrites = 0;
  let hiddenDrawReads = 0;
  return {
    contents,
    writes,
    get duplicateDrawWrites() { return duplicateDrawWrites; },
    async get(name, options) {
      assert.deepEqual(options, { access: 'private', useCache: false });
      const exists = contents.has(name);
      const text = contents.get(name);
      await setImmediate();
      if (name === drawKey && exists && hiddenDrawReads > 0) {
        hiddenDrawReads--;
        return null;
      }
      return exists ? { statusCode: 200, stream: new Response(text).body } : null;
    },
    async del(name) { contents.delete(name); },
    async list({ prefix }) {
      return { blobs: [...contents.keys()].filter(name => name.startsWith(prefix)).map(pathname => ({ pathname })), hasMore: false };
    },
    async put(name, body, options) {
      assert.equal(options.access, 'private');
      assert.equal(options.addRandomSuffix, false);
      assert.equal(options.contentType, 'application/json');
      assert.equal('ifMatch' in options, false);
      await setImmediate();
      if (name === drawKey) assert.equal(options.allowOverwrite, false);
      if (!options.allowOverwrite && contents.has(name)) {
        if (name === drawKey) {
          duplicateDrawWrites++;
          // Simulate one post-conflict read not yet seeing the winning object.
          hiddenDrawReads++;
        }
        throw new Error('Blob already exists');
      }
      writes.push(name);
      contents.set(name, body);
    }
  };
}

async function apiHarness(t, blob, options = {}, instances = IDS.length) {
  // Separate application instances share a Blob service, with no shared
  // in-process queue or cache to accidentally serialize the race.
  const handlers = Array.from({ length: instances }, () => createApi(createBlobStore(stateKey, blob), { secureCookies: true, ...options }));
  let count = 0;
  const server = http.createServer((req, res) => handlers[count++ % handlers.length](req, res, new URL(req.url, 'http://localhost').pathname));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });
  const baseUrl = 'http://127.0.0.1:' + server.address().port;

  async function request(method, path, body, cookie, extraHeaders = {}) {
    const headers = { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...extraHeaders };
    const res = await fetch(baseUrl + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { res, status: res.status, cookie: res.headers.get('set-cookie')?.split(';', 1)[0], data: await res.json() };
  }

  async function login(participantId, previousCookie) {
    const result = await request('POST', '/api/session', { participantId }, previousCookie);
    assert.equal(result.status, 200);
    assert.ok(result.cookie);
    return result.cookie;
  }

  const rawRequest = (method, path, cookie, extraHeaders = {}) => fetch(baseUrl + path, {
    method, headers: { ...(cookie ? { cookie } : {}), ...extraHeaders }
  });
  return { request, login, rawRequest };
}

test('eight simultaneous saves and reveals share one assignment without losing anyone’s options', async (t) => {
  const blob = mockBlob();
  const { request, login } = await apiHarness(t, blob);
  const cookies = await Promise.all(IDS.map(id => login(id)));

  const noWish = await request('POST', '/api/reveal', undefined, cookies[0]);
  assert.equal(noWish.status, 400);
  assert.equal(blob.contents.has(drawKey), false);

  const saved = await Promise.all(cookies.map((cookie, index) => request('PUT', '/api/wishes', {
    participantId: IDS[(index + 1) % IDS.length],
    wishes: [{ id: 'gift', text: 'Detalle para ' + IDS[index] }, { id: 'backup', text: 'Libro' }],
  }, cookie)));
  for (const [index, result] of saved.entries()) {
    assert.equal(result.status, 200);
    assert.equal(result.data.participant.id, IDS[index], 'session, not body, owns a write');
    assert.deepEqual(result.data.wishes.map(wish => wish.text), ['Detalle para ' + IDS[index], 'Libro']);
    assert.equal(result.data.recipient, null);
  }

  // Start all reveals with no draw. Mix in distinct participants editing
  // their own options; saves and reveals share no mutable global Blob.
  const [reveals, edits] = await Promise.all([
    Promise.all(cookies.map(cookie => request('POST', '/api/reveal', undefined, cookie))),
    Promise.all(cookies.map((cookie, index) => request('PUT', '/api/wishes', { wishes: [
      { id: 'gift', text: 'Detalle editado para ' + IDS[index] },
      { id: 'backup', text: 'Libro' },
    ] }, cookie))),
  ]);
  assert.ok(edits.every(res => res.status === 200));
  assert.ok(reveals.every(res => res.status === 200));
  assert.equal(blob.writes.filter(key => key === drawKey).length, 1);
  assert.ok(blob.duplicateDrawWrites > 0, 'exercise the concurrent first-draw loser');
  assert.ok(!blob.writes.includes(stateKey), 'legacy blob is never rewritten');

  const recipients = reveals.map(({ data }) => data.recipient.id);
  assert.deepEqual([...recipients].sort(), [...IDS].sort());
  assert.ok(recipients.every((recipient, index) => recipient !== IDS[index]));
  const replay = await Promise.all(cookies.map(cookie => request('POST', '/api/reveal', undefined, cookie)));
  for (const [index, result] of replay.entries()) {
    assert.equal(result.status, 200);
    assert.equal(result.data.recipient.id, recipients[index]);
    assert.equal(result.data.wishes[0].text, 'Detalle editado para ' + IDS[index]);
    assert.equal(result.data.recipient.wishes[0].text, 'Detalle editado para ' + recipients[index]);
  }
  assert.equal(blob.writes.filter(key => key === drawKey).length, 1);
});

test('legacy draw, old sessions and options are read without writing or replacing the old blob', async (t) => {
  const legacyToken = 'c'.repeat(64);
  const original = {
    sessions: { [legacyToken]: 'ana' },
    assignments: { ana: 'mateo', mateo: 'carmen', carmen: 'luis', luis: 'diego', diego: 'sofia', sofia: 'ana' },
    revealed: { ana: true },
    wishes: {
      ana: [{ id: 'legacy-a', text: 'Un libro', audio: null, photos: [] }],
      mateo: [{ id: 'legacy-m', text: 'Un tren', audio: null, photos: [] }],
      luis: [{ id: 'legacy-l', text: 'Un juego', audio: null, photos: [] }]
    }
  };
  const blob = mockBlob(original);
  const { request, login } = await apiHarness(t, blob);
  const legacyCookie = 'santa_session=' + legacyToken;
  const existing = await request('GET', '/api/dashboard', undefined, legacyCookie);
  assert.equal(existing.status, 200);
  assert.equal(existing.data.wishes[0].id, 'legacy-a');
  assert.equal(existing.data.recipient.id, 'mateo');
  assert.equal(existing.data.recipient.wishes[0].text, 'Un tren');

  const luis = await login('luis', legacyCookie);
  assert.equal((await request('GET', '/api/dashboard', undefined, legacyCookie)).status, 401);
  const revealed = await request('POST', '/api/reveal', undefined, luis);
  assert.equal(revealed.status, 200);
  assert.equal(revealed.data.recipient.id, 'diego');
  assert.equal(blob.contents.has(drawKey), false, 'never creates a competing draw beside legacy assignments');

  // Empty new data must replace, not revive, the legacy wished content.
  assert.deepEqual((await request('PUT', '/api/wishes', { wishes: [] }, luis)).data.wishes, []);
  assert.deepEqual((await request('GET', '/api/dashboard', undefined, luis)).data.wishes, []);
  assert.equal(blob.contents.get(stateKey), JSON.stringify(original));

  await request('DELETE', '/api/session', undefined, luis);
  assert.equal((await request('GET', '/api/dashboard', undefined, luis)).status, 401);
});

test('rejects a seventh option without replacing an existing six-option request', async (t) => {
  const { request, login } = await apiHarness(t, mockBlob());
  const cookie = await login('sofia');
  const wishes = Array.from({ length: 6 }, (_, index) => ({ id: 'gift-' + index, text: 'Regalo ' + index }));
  const stored = await request('PUT', '/api/wishes', { wishes }, cookie);
  assert.equal(stored.status, 200);
  const rejected = await request('PUT', '/api/wishes', { wishes: [...wishes, { text: 'Otra idea' }] }, cookie);
  assert.equal(rejected.status, 400);
  assert.equal((await request('GET', '/api/dashboard', undefined, cookie)).data.wishes.length, 6);
});


test('production storage path stays stable and preview deployment paths are isolated', () => {
  const first = 'regalonavidad-first.vercel.app';
  const second = 'regalonavidad-second.vercel.app';
  assert.equal(blobStatePath({ VERCEL_ENV: 'production', VERCEL_URL: first }), 'regalonavidad/production/state.json');
  assert.equal(blobStatePath({ VERCEL_ENV: 'preview', VERCEL_URL: first }), `regalonavidad/preview/${first}/state.json`);
  assert.notEqual(blobStatePath({ VERCEL_ENV: 'preview', VERCEL_URL: first }), blobStatePath({ VERCEL_ENV: 'preview', VERCEL_URL: second }));
  assert.equal(blobStatePath({ VERCEL_ENV: 'preview', VERCEL_URL: '../production' }), 'regalonavidad/preview/state.json');
  assert.equal(blobStatePath({}), 'regalonavidad/preview/state.json');
});


test('new test profiles can join a saved six-person draw without changing it', async (t) => {
  const assignments = { ana: 'mateo', mateo: 'carmen', carmen: 'luis', luis: 'diego', diego: 'sofia', sofia: 'ana' };
  const saved = JSON.stringify({ assignments });
  const blob = mockBlob();
  blob.contents.set(drawKey, saved);
  const { request, login } = await apiHarness(t, blob);
  const people = await request('GET', '/api/participants');
  assert.equal(people.data.participants.length, 8);
  assert.deepEqual(people.data.participants.slice(-2), [{ id: 'nellvis', name: 'Nellvis' }, { id: 'pedro', name: 'Pedro' }]);
  const ids = ['nellvis', 'pedro', 'ana'];
  const cookies = await Promise.all(ids.map(loginId => login(loginId)));
  const before = await Promise.all(cookies.map(cookie => request('GET', '/api/dashboard', undefined, cookie)));
  assert.ok(before.every(({ data }) => data.recipient === null));
  await Promise.all(cookies.map((cookie, i) => request('PUT', '/api/wishes', { wishes: [{ text: 'Pedido ' + ids[i] }] }, cookie)));
  const reveals = await Promise.all(cookies.map(cookie => request('POST', '/api/reveal', undefined, cookie)));
  const recipients = ['pedro', 'nellvis', assignments.ana];
  assert.deepEqual(reveals.map(({ data }) => data.recipient.id), recipients);
  const revisited = await Promise.all(cookies.map(cookie => request('GET', '/api/dashboard', undefined, cookie)));
  assert.deepEqual(revisited.map(({ data }) => data.recipient.id), recipients);
  assert.equal(blob.contents.get(drawKey), saved);
  assert.ok(!blob.writes.includes(drawKey));
});

test('Android opt-in uses a private subscription and sends one generic alert after publication', async (t) => {
  const blob = mockBlob({ assignments: { ana: 'luis', luis: 'ana' }, revealed: { ana: true } });
  const pending = [];
  const calls = [];
  const giftAlerts = createGiftAlerts(stateKey, { blob, delay: async () => {}, transport: {
    generateVAPIDKeys: () => webPush.generateVAPIDKeys(),
    sendNotification: async (sub, body, options) => {
      // Exercise real encryption and signing without contacting a push provider.
      const encrypted = webPush.generateRequestDetails(sub, body, options);
      assert.ok(encrypted.headers.Authorization);
      calls.push(JSON.parse(body));
    }
  } });
  const { request, login } = await apiHarness(t, blob, { giftAlerts, defer: task => pending.push(task) });
  const ana = await login('ana');
  const luis = await login('luis');
  const android = { 'user-agent': 'Mozilla/5.0 (Linux; Android 15) Chrome/145 Mobile', 'sec-fetch-site': 'same-origin' };
  assert.equal((await request('GET', '/api/gift-alert', undefined, ana, { 'user-agent': 'iPhone' })).status, 404);
  assert.equal((await request('GET', '/api/gift-alert', undefined, null, android)).status, 401);
  assert.equal((await request('GET', '/api/gift-alert', undefined, luis, android)).status, 409);
  const keyReads = await Promise.all([1, 2].map(() => request('GET', '/api/gift-alert', undefined, ana, android)));
  assert.deepEqual(keyReads[0].data, keyReads[1].data);
  assert.deepEqual(Object.keys(keyReads[0].data), ['publicKey']);
  const ecdh = createECDH('prime256v1');
  const keys = { p256dh: ecdh.generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url') };
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/test-token', keys };
  assert.equal((await request('POST', '/api/gift-alert', sub, ana, { ...android, 'sec-fetch-site': 'cross-site' })).status, 404);
  assert.equal((await request('POST', '/api/gift-alert', { ...sub, endpoint: 'https://example.invalid/fcm/send/test' }, ana, android)).status, 400);
  assert.deepEqual((await request('POST', '/api/gift-alert', sub, ana, android)).data, { ready: false });
  assert.equal(calls.length, 0);
  const writes = await Promise.all([1, 2, 3].map(i => request('PUT', '/api/wishes', { wishes: [{ text: 'Pedido ' + i }] }, luis)));
  assert.ok(writes.every(w => w.status === 200));
  await Promise.all(pending);
  assert.equal(calls.length, 1);
  assert.deepEqual(Object.keys(calls[0]), ['tag']);
  assert.match(calls[0].tag, /^pedido-listo-[0-9a-f]{16}$/);
  assert.deepEqual((await request('POST', '/api/gift-alert', sub, ana, android)).data, { ready: true });
  assert.ok((await request('GET', '/api/dashboard', undefined, ana)).data.recipient.wishes.length);
});

test('device notice recognizes prior and competing selections without collecting e-mail', async (t) => {
  const blob = mockBlob();
  const older = await apiHarness(t, blob);
  const ana = await older.login('ana');
  const current = await apiHarness(t, blob, { deviceNotice: true });
  const stale = await current.request('POST', '/api/session', { participantId: 'ana' });
  assert.equal(stale.status, 409);
  assert.equal(stale.data.code, 'DEVICE_NOTICE');
  assert.equal(stale.cookie, undefined);
  assert.equal((await current.request('POST', '/api/session', { participantId: 'ana' }, ana)).status, 200);
  const accepted = await current.request('POST', '/api/session', {
    participantId: 'ana', acknowledgeDeviceNotice: true, email: 'not-stored@example.invalid'
  });
  assert.equal(accepted.status, 200);
  assert.ok(accepted.cookie);
  assert.equal((await current.request('GET', '/api/dashboard', undefined, ana)).status, 200);
  const simultaneous = await Promise.all([1, 2].map(() => current.request('POST', '/api/session', { participantId: 'luis' })));
  assert.deepEqual(simultaneous.map(r => r.status).sort(), [200, 409]);
  assert.ok([...blob.contents.values()].every(body => !body.includes('not-stored@example.invalid')));
});

test('iPhone reminder queues only the person to contact after the matched wish is published', async (t) => {
  const blob = mockBlob({ assignments: { ana: 'luis', luis: 'ana' }, revealed: { ana: true } });
  const known = 'A'.repeat(43);
  const monitor = { authorization: 'Bearer ' + known };
  const digest = createHash('sha256').update(known).digest('hex');
  const iphoneReminders = createIphoneReminders(stateKey, { blob, digest });
  const { request, login } = await apiHarness(t, blob, { iphoneReminders });
  const a = await login('ana'), b = await login('luis');
  const ios = { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'sec-fetch-site': 'same-origin' };
  const android = { 'user-agent': 'Mozilla/5.0 Android', 'sec-fetch-site': 'same-origin' };
  const tablet = { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)', 'sec-fetch-site': 'same-origin' };
  assert.equal((await request('GET', '/api/iphone-reminders')).status, 401);
  assert.equal((await request('GET', '/api/iphone-reminder', undefined, a, android)).status, 404);
  assert.equal((await request('GET', '/api/iphone-reminder', undefined, a, tablet)).status, 404);
  assert.equal((await request('GET', '/api/iphone-reminder', undefined, null, ios)).status, 401);
  assert.equal((await request('POST', '/api/iphone-reminder', undefined, b, ios)).status, 409);
  assert.deepEqual((await request('GET', '/api/iphone-reminder?appleMobile=1', undefined, a, tablet)).data, {registered:false});
  assert.deepEqual((await request('POST', '/api/iphone-reminder', undefined, a, ios)).data, {registered:true});
  assert.deepEqual((await request('GET', '/api/iphone-reminder', undefined, a, ios)).data, {registered:true});
  assert.deepEqual((await request('GET', '/api/iphone-reminders', undefined, undefined, monitor)).data.people, []);
  assert.equal((await request('PUT', '/api/wishes', { wishes: [{ text: 'No exponer' }] }, b)).status, 200);
  assert.deepEqual((await request('POST', '/api/iphone-reminder', undefined, a, ios)).data, {ready:true});
  const { data: due } = await request('GET', '/api/iphone-reminders', undefined, undefined, monitor);
  assert.deepEqual(due.people, [{id:'ana',name:'Ana'}]);
  assert.doesNotMatch(JSON.stringify(due),/Luis|luis|No exponer/);
  assert.equal((await request('POST', '/api/iphone-reminders', {edition:'stale',ids:['ana']},undefined,monitor)).status,409);
  assert.deepEqual((await request('POST', '/api/iphone-reminders', {edition:due.edition,ids:['ana']},undefined,monitor)).data,{acknowledged:1});
  assert.deepEqual((await request('GET', '/api/iphone-reminders', undefined, undefined, monitor)).data.people, []);
});

test('compact refresh avoids loading own wish; lazy media remains private and backward compatible', async (t) => {
  const blob = mockBlob();
  const reads = [];
  const previousGet = blob.get;
  let conditionals = 0;
  blob.get = async (name, { ifNoneMatch, ...opts }) => {
    reads.push(name);
    if (ifNoneMatch) conditionals++;
    const result = await previousGet(name, opts);
    if (!result || !name.includes('/wishes/')) return result;
    const etag = '"' + createHash('sha1').update(blob.contents.get(name)).digest('hex') + '"';
    if (etag === ifNoneMatch) {
      await result.stream.cancel();
      return { statusCode: 304, stream: null, blob: { etag } };
    }
    return { ...result, blob: { etag } };
  };
  const { login, request, rawRequest } = await apiHarness(t, blob, {
    drawAssignments: () => Object.fromEntries(IDS.map((id, index) => [id, IDS[(index + 1) % IDS.length]]))
  }, 1);
  const participants = await request('GET', '/api/participants');
  assert.match(participants.res.headers.get('cache-control'), /^public/);
  assert.match(participants.res.headers.get('vercel-cdn-cache-control'), /s-maxage/);
  assert.equal(participants.res.headers.get('set-cookie'), null);
  const giver = await login(IDS[0]);
  const recipient = await login(IDS[1]);
  const other = await login(IDS[2]);
  const firstPhoto = 'data:image/webp;base64,YWJjZA==';
  const secondPhoto = 'data:image/webp;base64,ZWZnaA==';
  const note = 'data:audio/webm;base64,aWprbA==';
  const personal = await request('PUT', '/api/wishes', { wishes: [{ text: 'Personal' }] }, giver);
  assert.equal(personal.res.status, 200);
  const options = [{ text: 'Delivered', photos: [firstPhoto, secondPhoto], audio: note }];
  assert.equal((await request('PUT', '/api/wishes', { wishes: options }, recipient)).res.status, 200);
  assert.deepEqual((await request('GET', '/api/dashboard?view=recipient', undefined, giver)).data, { recipient: null });
  const compact = await request('POST', '/api/reveal', undefined, giver, { 'X-Gift-Delivery': 'compact-v1' });
  assert.equal(compact.res.status, 200);
  const [wish] = compact.data.recipient.wishes;
  assert.equal(wish.photos[0], firstPhoto);
  assert.match(wish.photos[1], /^\/api\/dashboard\?view=media/);
  assert.match(wish.audio, /^\/api\/dashboard\?view=media/);
  assert.equal(compact.data.wishes[0].text, 'Personal');
  const legacy = await request('GET', '/api/dashboard', undefined, giver);
  assert.equal(legacy.data.recipient.wishes[0].audio, note);
  assert.deepEqual(legacy.data.recipient.wishes[0].photos, [firstPhoto, secondPhoto]);
  reads.length = 0;
  const before = blob.writes.length;
  assert.match(compact.data.validator, /^[A-Za-z0-9_.-]+$/);
  const refreshUrl = '/api/dashboard?view=recipient&rev=' + compact.data.revision;
  const refresh = await request('GET', refreshUrl, undefined, giver, { 'X-Gift-Validator': compact.data.validator });
  assert.equal(conditionals, 1);
  assert.equal(refresh.res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(refresh.data, { unchanged: true, revision: compact.data.revision });
  assert.equal(reads.length, 3);
  assert.equal(reads.some(key => key === drawKey), false);
  assert.equal(reads.some(key => key.endsWith('/wishes/' + IDS[0] + '.json')), false);
  const forged = 'eA.' + 'A'.repeat(43);
  assert.equal((await request('GET', refreshUrl, undefined, giver, { 'X-Gift-Validator': forged })).data.unchanged, true);
  assert.equal(conditionals, 1); // unauthenticated validator fell back, not forwarded
  const otherSession = await login(IDS[0]);
  assert.equal((await request('GET', refreshUrl, undefined, otherSession, { 'X-Gift-Validator': compact.data.validator })).data.unchanged, true);
  assert.equal(conditionals, 1); // identical wish, but different session
  const media = await rawRequest('GET', wish.audio, giver, { range: 'bytes=1-2', 'X-Gift-Validator': compact.data.validator });
  assert.equal(conditionals, 1); // old media URLs are still authorized and validated separately
  assert.equal(media.status, 206);
  assert.equal(media.headers.get('content-range'), 'bytes 1-2/4');
  assert.match(media.headers.get('cache-control'), /no-store/);
  assert.equal(await media.text(), 'jk');
  assert.equal(await (await rawRequest('GET', wish.photos[1], giver)).text(), 'efgh');
  assert.equal((await rawRequest('GET', wish.audio)).status, 401);
  assert.equal((await rawRequest('GET', wish.audio, other)).status, 404);
  assert.equal(blob.writes.length, before + 1); // only the deliberate second login inserted a session
  await request('PUT', '/api/wishes', { wishes: [{ text: 'Unrelated wish' }] }, other);
  await request('POST', '/api/reveal', undefined, other);
  assert.equal((await rawRequest('GET', wish.audio, other)).status, 404);
  await request('PUT', '/api/wishes', { wishes: [{ ...options[0], text: 'Edited' }] }, recipient);
  const changed = await request('GET', refreshUrl, undefined, giver, { 'X-Gift-Validator': compact.data.validator });
  assert.equal(conditionals, 2);
  assert.notEqual(changed.data.revision, compact.data.revision);
  assert.equal(changed.data.recipient.wishes[0].text, 'Edited');
  assert.equal((await rawRequest('GET', wish.audio, giver)).status, 404);
  await request('DELETE', '/api/session', undefined, giver);
  assert.equal((await rawRequest('GET', changed.data.recipient.wishes[0].audio, giver)).status, 401);
});


test('v2-only store returns pending with one lookup and the default keeps legacy fallback', async () => {
  const blob = mockBlob({ wishes: { ana: [{ text: 'Old edition' }] } });
  const original = blob.get;
  const reads = [];
  blob.get = (path, options) => {
    reads.push(path);
    return original(path, options);
  };
  assert.deepEqual(await createBlobStore(stateKey, blob, undefined, { v2Only: true }).forRequest().readWishes('ana'), []);
  assert.deepEqual(reads, ['events/preview/state-v2/wishes/ana.json']);
  reads.length = 0;
  assert.deepEqual(await createBlobStore(stateKey, blob).forRequest().readWishes('ana'), [{ text: 'Old edition' }]);
  assert.deepEqual(reads, ['events/preview/state-v2/wishes/ana.json', stateKey]);
});

test('pinned Blob SDK does not download a conditionally unchanged private wish', async (t) => {
  const etag = '"stable-etag"';
  const originalDispatcher = getGlobalDispatcher();
  const agent = new MockAgent();
  agent.disableNetConnect();
  setGlobalDispatcher(agent);
  t.after(async () => {
    setGlobalDispatcher(originalDispatcher);
    await agent.close();
  });
  agent.get('https://sdkmock.private.blob.vercel-storage.com').intercept({
    path: '/test/wishes/p1.json?cache=0', method: 'GET', headers: { 'if-none-match': etag },
  }).reply(304, '', { headers: { etag } });
  const doc = await sdkGet('test/wishes/p1.json', {
    token: 'vercel_blob_rw_sdkmock_testtoken', access: 'private', useCache: false, ifNoneMatch: etag
  });
  agent.assertNoPendingInterceptors();
  assert.equal(doc.statusCode, 304);
  assert.equal(doc.stream, null);
  assert.equal(doc.blob.etag, etag);
});
