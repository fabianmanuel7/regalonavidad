import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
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

test('a fresh round retains the private policy and starts with no sessions, wishes or reveals', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const fixedPairs = [[p(5),p(3)],[p(4),p(5)]];
  const stateKey = 'regalonavidad/family-2026-live-config.json';
  const oldDrawKey = 'regalonavidad/family-2026-live/state-v2/draw.json';
  const past = createDrawSampler(people,{ ...policy,fixedPairs }).draw();
  const old = JSON.stringify({ assignments:past });
  const files = new Map([[stateKey,JSON.stringify({policy})],[oldDrawKey,old]]);
  const blob = {
    async get(key) { const v=files.get(key); return v ? { statusCode:200, stream:new Response(v).body } : null; },
    async list({prefix}) { return { blobs: [...files.keys()].filter(k=>k.startsWith(prefix)).map(pathname=>({pathname})), hasMore:false }; },
    async put(key,value,opts) {
      assert.equal(opts.access,'private');
      assert.equal(opts.allowOverwrite,false);
      if(files.has(key)) throw Error('Exists');
      files.set(key,value);
    }
  };
  const live = createLiveDrawConfig({ blob, enabled:true,roundKey:publicKey,round3Key:publicKey });
  assert.equal((await live.edition(people)).cookieName,'santa_family_live_2026');
  const expectedPolicy=createHash('sha256').update(JSON.stringify({...policy,fixedPairs:[]})).digest('hex');
  const extraExcludedEdges = [[p(3),p(7)],[p(3),p(10)],[p(3),p(11)]];
  async function reset(stamp) {
    const data=Buffer.from(JSON.stringify({version:'family-2026-round-2',expectedPolicy:stamp,fixedPairs,extraExcludedEdges}));
    const out={};
    await live.install({method:'POST',headers:{},body:{signed:data.toString('base64url'),signature:sign(null,data,privateKey).toString('base64url')}},{
      writeHead(code){out.code=code;},
      end(body){out.body=JSON.parse(body);}
    },people);
    return out;
  }
  assert.equal((await reset('wrong')).code,409);
  assert.equal(files.size,2);
  const activated=await reset(expectedPolicy);
  assert.deepEqual(activated.body,{active:true, profiles:21, startedEmpty:true, verified:true, blockedPairs:18, fixedPairs:2, siblingGroups:3, directedExclusions:3});
  assert.equal(activated.code,201);
  const { cookieName }=await live.edition(people);
  assert.equal(cookieName,'santa_family_round2_2026');
  const keys=[...files.keys()].filter(k=>k.includes('/family-2026-round-2/'));
  assert.deepEqual(keys,['regalonavidad/family-2026-round-2/state-v2/draw.json']);
  const newDraw=JSON.parse(files.get(keys[0])).assignments;
  assert.equal(new Set(Object.values(newDraw)).size,21);
  for(const [a,b] of fixedPairs) assert.equal(newDraw[a],b);
  for(const [a,b] of extraExcludedEdges) assert.notEqual(newDraw[a],b);
  for(const [a,b] of Object.entries(newDraw)) {
    assert.notEqual(a,b);
    assert.ok(!forbidden.has(a+':'+b));
  }
  assert.equal(files.get(oldDrawKey),old);
  assert.equal((await reset(expectedPolicy)).code,200);
  const testWish = 'regalonavidad/family-2026-round-2/state-v2/wishes/p0.json';
  files.set(testWish, JSON.stringify({ wishes: [{ text:'Test only' }] }));
  const r2Policy = JSON.parse(files.get('regalonavidad/family-2026-round-2-config.json'));
  const data = Buffer.from(JSON.stringify({ version:'family-2026-round-3', expectedPolicy:r2Policy.hash }));
  const result = {};
  await live.install({method:'POST', headers:{},body:{signed:data.toString('base64url'),signature:sign(null,data,privateKey).toString('base64url')}},{
    writeHead(code){result.code=code;},
    end(body){result.body=JSON.parse(body);}
  },people);
  assert.equal(result.code,201);
  assert.deepEqual(result.body,activated.body);
  assert.equal((await live.edition(people)).cookieName,'santa_family_round3_2026');
  assert.deepEqual(JSON.parse(files.get('regalonavidad/family-2026-round-3-config.json')),r2Policy);
  assert.deepEqual([...files.keys()].filter(k=>k.includes('/family-2026-round-3/')),
    ['regalonavidad/family-2026-round-3/state-v2/draw.json']);
  const prepared = JSON.parse(files.get('regalonavidad/family-2026-round-3/state-v2/draw.json')).assignments;
  assert.equal(new Set(Object.values(prepared)).size,21);
  for (const [a,b] of fixedPairs) assert.equal(prepared[a],b);
  for (const [a,b] of extraExcludedEdges) assert.notEqual(prepared[a],b);
  assert.ok(files.has(testWish));
});


test('one-way exclusions do not forbid the reverse direction', () => {
  const edges = [[p(11),p(12)],[p(11),p(13)],[p(11),p(14)]];
  const sampler = createDrawSampler(people,{...policy,excludedEdges:edges},randomForTest(49678));
  const reversed = new Set();
  for (let i=0;i<5000;i++) {
    const a=sampler.draw();
    for(const [x,y] of edges) {
      assert.notEqual(a[x],y);
      if(a[y]===x)reversed.add(y);
    }
  }
  assert.equal(reversed.size,edges.length);
});

test('directed amendments preserve a compliant draw and only start a new round when explicitly allowed', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const base = { ...policy, fixedPairs:[[p(5),p(3)],[p(4),p(5)]], excludedEdges:[[p(3),p(7)],[p(3),p(10)],[p(3),p(11)]] };
  const hash=createHash('sha256').update(JSON.stringify(base)).digest('hex');
  const draw3='regalonavidad/family-2026-round-3/state-v2/draw.json';
  const config3='regalonavidad/family-2026-round-3-config.json';
  const wish3='regalonavidad/family-2026-round-3/state-v2/wishes/p12.json';
  const assignments=createDrawSampler(people,base).draw();
  const original=JSON.stringify({assignments,policyHash:hash});
  const files=new Map([[draw3,original],[config3,JSON.stringify({policy:base,hash})],[wish3,'{}']]);
  const blob={
    async get(key){const v=files.get(key);return v?{statusCode:200,stream:new Response(v).body}:null;},
    async list({prefix}){return {blobs:[...files.keys()].filter(k=>k.startsWith(prefix)).map(pathname=>({pathname})),hasMore:false};},
    async put(key,value,opts){assert.equal(opts.access,'private');assert.equal(opts.allowOverwrite,false);if(files.has(key))throw Error('Exists');files.set(key,value);}
  };
  const live=createLiveDrawConfig({blob,enabled:true,amendKey:publicKey});
  async function amend(extraExcludedEdges,allowReset) {
    const data=Buffer.from(JSON.stringify({version:'family-2026-round-3-amendment',expectedPolicy:hash,extraExcludedEdges,allowReset}));
    const out={}; await live.install({method:'POST',headers:{},body:{signed:data.toString('base64url'),signature:sign(null,data,privateKey).toString('base64url')}},{
      writeHead(code){out.code=code;},end(value){out.body=JSON.parse(value);}
    },people);return out;
  }
  const chosen=assignments[p(12)];
  const other=people.find(({id})=>id!==p(12)&&id!==chosen).id;
  const incompatible=[[p(12),chosen]];
  assert.equal((await amend(incompatible,false)).body.code,'NEEDS_RESET');
  assert.equal(files.size,3);
  const compatible=[[p(12),other]];
  assert.deepEqual(await amend(compatible,true),{code:200,body:{verified:true,reset:false,directedExclusions:4}});
  assert.equal(files.get(draw3),original);
  assert.ok(files.has(wish3));
  assert.equal((await live.edition(people)).cookieName,'santa_family_round3_2026');
  // A separate signed activation can reset only if a requested edge conflicts.
  files.delete('regalonavidad/family-2026-round-3-amendment.json');
  const next=await amend(incompatible,true);
  assert.equal(next.code,201);
  assert.equal(next.body.startedEmpty,true);
  assert.equal((await live.edition(people)).cookieName,'santa_family_round4_2026');
  const raised=JSON.parse(files.get('regalonavidad/family-2026-round-4/state-v2/draw.json')).assignments;
  assert.notEqual(raised[p(12)],chosen);
  assert.equal(files.get(draw3),original);
  assert.ok(files.has(wish3));
});

test('warm dashboard coalesces round 4 misses briefly, but mutations see activation immediately', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const people = Array.from({ length: 21 }, (_, i) => ({ id: 'p' + i, name: String(i) }));
  const rounds = { 'regalonavidad/family-2026-round-3-config.json': { policy: { blockedPairs: [], halfChanceGroups: [] } } };
  const r4 = 'regalonavidad/family-2026-round-4-config.json';
  let lookups = 0;
  const blob = { async get(key) {
    if (key === r4) lookups++;
    return rounds[key] ? { statusCode: 200, stream: new Response(JSON.stringify(rounds[key])).body } : null;
  } };
  const config = createLiveDrawConfig({ enabled: true, blob });
  const reads = () => config.edition(people, { allowReadCache: true });
  const mutations = () => config.edition(people);
  assert.match((await reads()).statePath, /round-3/);
  await Promise.all(Array.from({ length: 8 }, reads));
  assert.equal(lookups, 1);
  t.mock.timers.tick(30_001);
  await Promise.all(Array.from({ length: 8 }, reads));
  assert.equal(lookups, 2);
  rounds[r4] = rounds['regalonavidad/family-2026-round-3-config.json'];
  assert.match((await reads()).statePath, /round-3/);
  assert.match((await mutations()).statePath, /round-4/);
  assert.match((await reads()).statePath, /round-4/);
  assert.equal(lookups, 3);
});
