import assert from 'node:assert/strict';
import test from 'node:test';
import { createApi } from '../api-handler.mjs';

const PHOTO = 'data:image/png;base64,YWJj';
const AUDIO = 'data:audio/webm;base64,YWJj';
const EDITABLE = {
  layers: [{ type: 'text', text: 'Una bufanda roja', color: '#b7253e', x: 0.4, y: 0.5, scale: 1.25, rotation: 0.1 }]
};

function harness(initial = {}) {
  let state = { wishes: {}, assignments: null, sessions: {}, revealed: {}, ...structuredClone(initial) };
  const store = {
    async read() { return structuredClone(state); },
    async update(change) {
      const next = structuredClone(state);
      change(next);
      state = next;
      return structuredClone(state);
    }
  };
  const handleApi = createApi(store, { secureCookies: true });

  async function request(method, pathname, body, cookie) {
    const reply = {};
    const req = { method, body, headers: cookie ? { cookie } : {} };
    const res = {
      writeHead(status, headers) { Object.assign(reply, { status, headers }); },
      end(bodyString) { reply.data = JSON.parse(bodyString); }
    };
    await handleApi(req, res, pathname);
    return reply;
  }

  async function login(participantId) {
    const response = await request('POST', '/api/session', { participantId });
    assert.equal(response.status, 200);
    assert.match(response.headers['set-cookie'], /; HttpOnly; SameSite=Lax; Secure;/);
    return response.headers['set-cookie'].split(';', 1)[0];
  }

  return { request, login };
}

test('multi-card requests retain order and owner layers, exposing only previews to the assigned person', async () => {
  const { request, login } = harness({ assignments: { ana: 'luis', luis: 'ana' } });
  const ana = await login('ana');
  const luis = await login('luis');
  assert.equal((await request('POST', '/api/reveal', undefined, luis)).status, 400);

  const wishes = [
    { id: 'option-a', text: 'Libro', audio: AUDIO, photos: [] },
    { id: 'blank', text: '', audio: null, photos: [], canvas: { layers: [] } },
    { id: 'option-b', text: '', audio: null, photos: [PHOTO], canvas: EDITABLE },
  ];
  const saved = await request('PUT', '/api/wishes', { wishes }, ana);
  assert.equal(saved.status, 200);
  assert.equal(saved.headers['cache-control'], 'no-store');
  assert.deepEqual(saved.data.wishes.map(({ id }) => id), ['option-a', 'option-b']);
  assert.deepEqual(saved.data.wishes[1].canvas, EDITABLE);
  assert.deepEqual((await request('GET', '/api/dashboard', undefined, ana)).data.wishes, saved.data.wishes);

  assert.deepEqual((await request('GET', '/api/dashboard', undefined, luis)).data.wishes, []);
  assert.equal((await request('GET', '/api/dashboard', undefined, luis)).data.recipient, null);
  assert.equal((await request('GET', '/api/dashboard')).status, 401);

  await request('PUT', '/api/wishes', { wishes: [{ id: 'other', text: 'Calcetines' }] }, luis);
  const revealed = await request('POST', '/api/reveal', undefined, luis);
  assert.equal(revealed.status, 200);
  assert.equal(revealed.data.recipient.id, 'ana');
  assert.deepEqual(revealed.data.recipient.wishes, [
    { id: 'option-a', text: 'Libro', audio: AUDIO, photos: [] },
    { id: 'option-b', text: '', audio: null, photos: [PHOTO], isCanvas: true, canvasText: 'Una bufanda roja' },
  ]);

  const tooLarge = 'data:image/png;base64,' + 'A'.repeat(975_000);
  const rejected = await request('PUT', '/api/wishes', { wishes: [
    { id: 'big-1', photos: [tooLarge] },
    { id: 'big-2', photos: [tooLarge] },
  ] }, ana);
  assert.equal(rejected.status, 413);
  assert.deepEqual((await request('GET', '/api/dashboard', undefined, ana)).data.wishes, saved.data.wishes);
});

test('legacy cards get stable distinct IDs without renaming valid IDs or discarding wishes', async () => {
  const legacy = [
    { text: 'Uno', audio: null, photos: [] },
    { id: 'wish-1', text: 'Dos', audio: null, photos: [] },
    { id: 'wish-1', text: 'Tres', audio: null, photos: [] },
    { id: '  ', text: 'Cuatro', audio: null, photos: [] },
  ];
  const { request, login } = harness({ wishes: { ana: legacy } });
  const ana = await login('ana');
  const first = await request('GET', '/api/dashboard', undefined, ana);
  const repeated = await request('GET', '/api/dashboard', undefined, ana);
  assert.deepEqual(first.data.wishes, repeated.data.wishes);
  assert.deepEqual(first.data.wishes.map(wish => wish.text), legacy.map(wish => wish.text));
  assert.deepEqual(first.data.wishes.map(wish => wish.id), ['wish-1-2', 'wish-1', 'wish-3', 'wish-4']);
  const persisted = await request('PUT', '/api/wishes', { wishes: legacy }, ana);
  assert.deepEqual(persisted.data.wishes, first.data.wishes);
});

test('the local draft scope stays stable across refreshes but is unique to a session', async () => {
  const { request, login } = harness();
  const firstCookie = await login('ana');
  const secondCookie = await login('ana');
  const first = await request('GET', '/api/dashboard', undefined, firstCookie);
  const second = await request('GET', '/api/dashboard', undefined, secondCookie);
  assert.match(first.data.draftScope, /^[0-9a-f]{64}$/);
  assert.notEqual(first.data.draftScope, firstCookie.split('=')[1]);
  assert.notEqual(first.data.draftScope, second.data.draftScope);
  assert.equal((await request('GET', '/api/dashboard', undefined, firstCookie)).data.draftScope, first.data.draftScope);
  const published = await request('PUT', '/api/wishes', { wishes: [{ text: 'Libro' }] }, firstCookie);
  assert.equal(published.data.draftScope, first.data.draftScope);
});
