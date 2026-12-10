import { randomInt } from 'node:crypto';

export function normalizeDrawPolicy(people, value) {
  const ids = new Set(people.map(p => p.id));
  if (!value || !Array.isArray(value.blockedPairs) || !Array.isArray(value.halfChanceGroups) ||
      value.blockedPairs.length > 100 || value.halfChanceGroups.length > 5) {
    throw new Error('Invalid draw policy');
  }
  const used = new Set();
  for (const pair of value.blockedPairs) {
    if (!Array.isArray(pair) || pair.length !== 2 || pair[0] === pair[1] ||
        pair.some(id => !ids.has(id))) throw new Error('Invalid blocked pair');
  }
  for (const group of value.halfChanceGroups) {
    if (!Array.isArray(group) || group.length < 2 || group.length > ids.size - 2) {
      throw new Error('Invalid draw group');
    }
    for (const id of group) {
      if (!ids.has(id) || used.has(id)) throw new Error('Invalid or repeated draw-group member');
      used.add(id);
    }
  }
  const excludedEdges = value.excludedEdges ?? [];
  if (!Array.isArray(excludedEdges) || excludedEdges.length > 100) throw new Error('Invalid directed exclusions');
  for (const pair of excludedEdges) {
    if (!Array.isArray(pair) || pair.length !== 2 || pair[0] === pair[1] ||
        pair.some(id => !ids.has(id))) throw new Error('Invalid directed exclusion');
  }
  const fixedPairs = value.fixedPairs ?? [];
  const fixedGivers = new Set();
  const fixedRecipients = new Set();
  if (!Array.isArray(fixedPairs) || fixedPairs.length > ids.size) throw new Error('Invalid pinned assignments');
  for (const pair of fixedPairs) {
    if (!Array.isArray(pair) || pair.length !== 2) throw new Error('Invalid pinned assignment');
    const [a, b] = pair;
    if (!ids.has(a) || !ids.has(b) || a === b || fixedGivers.has(a) || fixedRecipients.has(b) ||
        value.blockedPairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a)) ||
        excludedEdges.some(([x,y]) => x === a && y === b) ||
        value.halfChanceGroups.some(g => g.includes(a) && g.includes(b))) {
      throw new Error('Pinned assignment contradicts another rule');
    }
    fixedGivers.add(a);
    fixedRecipients.add(b);
  }
  return { blockedPairs: value.blockedPairs, halfChanceGroups: value.halfChanceGroups, fixedPairs,
    ...(excludedEdges.length ? { excludedEdges } : {}) };
}

export function createDrawSampler(people, value, pick = randomInt) {
  const { blockedPairs, halfChanceGroups, fixedPairs, excludedEdges = [] } = normalizeDrawPolicy(people, value);
  const ids = people.map(p => p.id);
  const n = ids.length;
  const index = new Map(ids.map((id, i) => [id, i]));
  const allowed = ids.map((_, i) => Uint8Array.from(ids, (_, j) => Number(i !== j)));
  for (const [a, b] of blockedPairs) {
    allowed[index.get(a)][index.get(b)] = 0;
    allowed[index.get(b)][index.get(a)] = 0;
  }
  for (const [a, b] of excludedEdges) allowed[index.get(a)][index.get(b)] = 0;
  const flags = new Uint8Array(n);
  halfChanceGroups.forEach((group, g) => group.forEach(id => { flags[index.get(id)] = 1 << g; }));
  // The order improves early rejection, without affecting the probability of a permutation.
  const fixed = new Map(fixedPairs.map(([a,b]) => [index.get(a), index.get(b)]));
  const fixedRecipients = new Set(fixed.values());
  const recipients = ids.map((_, i) => i).filter(i => !fixedRecipients.has(i));
  const givers = ids.map((_, i) => i).filter(i => !fixed.has(i)).sort((a, b) =>
    allowed[a].reduce((x, y) => x + y, 0) - allowed[b].reduce((x, y) => x + y, 0));
  const free = givers.length;
  const pool = new Uint8Array(free);
  const chosen = new Uint8Array(n);
  for (const [giver, recipient] of fixed) chosen[giver] = recipient;

  function uniform(want = -1) {
    attempts: for (let attempt = 0; attempt < 250_000; attempt++) {
      pool.set(recipients);
      let mask = 0;
      for (let i = 0; i < free; i++) {
        const j = pick(i, free);
        const giver = givers[i];
        const recipient = pool[j];
        if (!allowed[giver][recipient]) continue attempts;
        mask |= flags[giver] & flags[recipient];
        if (want >= 0 && (mask & ~want)) continue attempts;
        pool[j] = pool[i];
        chosen[giver] = recipient;
      }
      if (want < 0 || mask === want) {
        return { mask, assignments: Object.fromEntries(ids.map((id, i) => [id, ids[chosen[i]]])) };
      }
    }
    throw new Error('No eligible draw found');
  }

  return {
    draw() {
      const base = uniform();
      let target = base.mask;
      // Thin the events binary per group, then sample within the new stratum.
      // This halves each marginal exactly, even when events aren't independent.
      for (let bit = 1; bit <= base.mask; bit <<= 1) {
        if ((base.mask & bit) && pick(0, 2) === 0) target &= ~bit;
      }
      return target === base.mask ? base.assignments : uniform(target).assignments;
    }
  };
}
