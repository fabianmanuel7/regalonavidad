import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { createDrawSampler } from '../draw-policy.mjs';
import { createLiveDrawConfig } from '../live-draw-config.mjs';

const people = Array.from({ length: 21 }, (_, i) => ({ id: 'p' + i }));
const p = (n) => people[n].id;
const groups = [[p(2),p(3),p(4)],[p(5),p(6),p(7)],[p(8),p(9)]];
const excluded = [p(0),p(1)];
const others = people.slice(2,11).map(({id})=>id);
const blockedPairs = excluded.flatMap(a => others.map(b => [a,b]));
const forbidden = new Set(blockedPairs.flatMap(([a,b]) => [a+':'+b,b+':'+a]));
const policy = { blockedPairs, halfChanceGroups: groups };
function randomForTest(seed) {
  return (min, max) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return min + Math.floor(seed / 4294967296 * (max - min));
  };
}
function sample(strata) {
  const sampler = createDrawSampler(people, { ...policy, halfChanceGroups: strata }, randomForTest(strata.length ? 9507 : 45));
  const hits = groups.map(() => 0);
  for (let i = 0; i < 14000; i++) {
    const a = sampler.draw();
    assert.equal(new Set(Object.values(a)).size, people.length);
    for (const [from,to] of Object.entries(a)) {
      assert.notEqual(from,to);
      assert.ok(!forbidden.has(from+':'+to));
    }
    groups.forEach((g,j) => { if (g.some(id => g.includes(a[id]))) hits[j]++; });
  }
  return hits.map(x => x / 14000);
}
test('simulated group marginals are halved relative to the hard-constrained draw', () => {
  const baseline = sample([]);
  const result = sample(groups);
  for (let i=0;i<groups.length;i++) assert.ok(Math.abs(result[i] - baseline[i]/2) < .015);
});

test('live draw activation is signed, one-time, empty, and does not expose policy', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const files = new Map();
  let dirty = true;
  const blob = {
    async get(key) { const v=files.get(key); return v ? { statusCode:200, stream:new Response(v).body } : null; },
    async list() { return { blobs: dirty ? [{}] : [] }; },
    async put(key,value,opts) {
      assert.equal(opts.access,'private');
      assert.equal(opts.allowOverwrite,false);
      assert.equal(files.has(key),false);
      files.set(key,value);
    }
  };
  const live = createLiveDrawConfig({ blob, enabled: true, key: publicKey });
  const data = Buffer.from(JSON.stringify({ version:'family-2026-live',policy }));
  const signed = data.toString('base64url');
  const signature = sign(null,data,privateKey).toString('base64url');
  async function install(body) {
    const out = {};
    await live.install({ method:'POST', headers:{}, body }, {
      writeHead(code) { out.code=code; },
      end(value) { out.body=JSON.parse(value); }
    }, people);
    return out;
  }
  assert.equal((await install({ signed, signature:'a'.repeat(86) })).code,403);
  assert.equal((await install({ signed,signature })).code,409);
  assert.equal(files.size,0);
  dirty=false;
  assert.deepEqual(await install({ signed,signature }),{ code:201,body:{active:true,profiles:21,startedEmpty:true} });
  assert.equal((await install({ signed,signature })).code,409);
  assert.equal(Object.keys((await live.read(people)).draw()).length,21);
});

test('a signed preset fixes two edges only while the canonical draw is empty', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const fixed = [[p(5),p(3)],[p(4),p(5)]];
  const stateKey = 'regalonavidad/family-2026-live-config.json';
  const drawKey = 'regalonavidad/family-2026-live/state-v2/draw.json';
  const files = new Map([[stateKey,JSON.stringify({policy})]]);
  const blob = {
    async get(key) { const v=files.get(key); return v ? { statusCode:200, stream:new Response(v).body } : null; },
    async put(key,value,opts) {
      assert.equal(opts.access,'private');
      assert.equal(opts.allowOverwrite,false);
      if (files.has(key)) throw Error('Exists');
      files.set(key,value);
    }
  };
  const live = createLiveDrawConfig({ blob, enabled: true, presetKey: publicKey });
  function reserve(pairs) {
    const data = Buffer.from(JSON.stringify({ version:'family-2026-preset',fixedPairs:pairs }));
    const signed = data.toString('base64url');
    const signature = sign(null,data,privateKey).toString('base64url');
    const out = {};
    return live.install({ method:'POST', headers:{}, body:{signed,signature} }, {
      writeHead(code) { out.code=code; },
      end(value) { out.body=JSON.parse(value); }
    }, people).then(() => out);
  }
  assert.equal((await reserve([[p(2),p(3)]])).code,400);
  assert.deepEqual(await reserve(fixed),{ code:201,body:{reserved:true,existing:false} });
  const stored=files.get(drawKey);
  const { assignments }=JSON.parse(stored);
  assert.equal(new Set(Object.values(assignments)).size,people.length);
  for (const [a,b] of fixed) assert.equal(assignments[a],b);
  for (const [a,b] of Object.entries(assignments)) {
    assert.notEqual(a,b);
    assert.ok(!forbidden.has(a+':'+b));
  }
  assert.deepEqual(await reserve(fixed),{ code:200,body:{reserved:true,existing:true} });
  const blocked=await reserve([[p(5),p(4)]]);
  assert.equal(blocked.code,409);
  assert.equal(blocked.body.code,'DRAW_ALREADY_ASSIGNED');
  assert.equal(files.get(drawKey),stored);
});
