import { createHash, timingSafeEqual } from 'node:crypto';
import { get, put } from '@vercel/blob';

const MONITOR_DIGEST = '931378c0d15c9c4deb994aa7bf4c93ee9ff22c298df7e6661587c7da55311e57';
const sha256 = (value) => createHash('sha256').update(value).digest();

export function createIphoneReminders(statePath, { blob = { get, put }, digest = MONITOR_DIGEST } = {}) {
  const prefix = statePath.replace(/\.json$/, '') + '-iphone-notices';
  const edition = sha256(statePath).toString('hex').slice(0, 16);
  const requestPath = (id) => prefix + '/subscribed/' + id + '.json';
  const deliveredPath = (id) => prefix + '/notified/' + id + '.json';

  async function marked(path) {
    const result = await blob.get(path, { access: 'private', useCache: false });
    if (!result) return false;
    if (result.statusCode !== 200) throw new Error('No se pudo consultar el estado del aviso');
    // The document has no personal data, only a flag.
    if (result.stream) await result.stream.cancel();
    return true;
  }
  function mark(path) {
    return blob.put(path, '{"yes":true}', {
      access: 'private', contentType: 'application/json', allowOverwrite: true, addRandomSuffix: false
    });
  }
  function authorize(value) {
    if (typeof value !== 'string' || !/^Bearer [A-Za-z0-9_-]{43}$/.test(value) || !/^[0-9a-f]{64}$/.test(digest)) return false;
    return timingSafeEqual(sha256(value.slice(7)), Buffer.from(digest,'hex'));
  }

  async function signup(data, giver, { write = false } = {}) {
    const recipient = await data.recipientOf(giver);
    if (!recipient) return { notRevealed: true };
    if ((await data.readWishes(recipient)).length) return { ready: true };
    if (!write) return { registered: await marked(requestPath(giver)) };
    await mark(requestPath(giver));
    // A save concurrent with signup is still visible to the monitor.
    if ((await data.readWishes(recipient)).length) return { ready: true };
    return { registered: true };
  }

  async function due(data, people) {
    const result = [];
    for (let i = 0; i < people.length; i += 5) {
      const group = await Promise.all(people.slice(i, i + 5).map(async ({ id, name }) => {
        if (!await marked(requestPath(id)) || await marked(deliveredPath(id))) return null;
        const recipient = await data.recipientOf(id);
        return recipient && (await data.readWishes(recipient)).length ? { id, name } : null;
      }));
      result.push(...group.filter(Boolean));
    }
    // Only the person to contact. Never send or store their drawn match here.
    return { edition, people: result };
  }

  async function acknowledge(people, payload) {
    if (payload?.edition !== edition) return { wrongEdition: true };
    const valid = new Set(people.map(({ id }) => id));
    const ids = payload?.ids;
    if (!Array.isArray(ids) || ids.length > valid.size || ids.some(id => !valid.has(id))) return { invalid: true };
    let acknowledged = 0;
    for (const id of new Set(ids)) {
      if (await marked(requestPath(id))) {
        await mark(deliveredPath(id));
        acknowledged++;
      }
    }
    return { acknowledged };
  }

  return { authorize, signup, due, acknowledge };
}
