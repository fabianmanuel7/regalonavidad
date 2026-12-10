import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { del, get, put } from '@vercel/blob';
import webPush from 'web-push';

const androidPushHosts = new Set(['fcm.googleapis.com', 'updates.push.services.mozilla.com']);
const digest = (value) => createHash('sha256').update(value).digest('hex');
const invalid = () => Object.assign(new Error('No pudimos activar avisos en este navegador Android.'), { status: 400 });

export function validateAndroidSubscription(value) {
  const { endpoint, keys } = value ?? {};
  if (typeof endpoint !== 'string' || endpoint.length > 1024 ||
      typeof keys?.p256dh !== 'string' || typeof keys?.auth !== 'string' ||
      !/^[A-Za-z0-9_-]{87}$/.test(keys.p256dh) ||
      !/^[A-Za-z0-9_-]{22}$/.test(keys.auth)) throw invalid();
  let url;
  try { url = new URL(endpoint); } catch { throw invalid(); }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
      !androidPushHosts.has(url.hostname) ||
      !(url.hostname === 'fcm.googleapis.com' ? /^\/fcm\/send\/[^/]+$/.test(url.pathname)
        : /^\/wpush\/v\d+\/[^/]+$/.test(url.pathname))) throw invalid();
  return { endpoint: url.href, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

export function createGiftAlerts(statePath, {
  blob = { get, put, del },
  transport = webPush,
  subject = 'https://regalonavidad-one.vercel.app/',
  delay = sleep
} = {}) {
  const prefix = statePath.replace(/\.json$/, '') + '-push';
  const keyPath = prefix + '/vapid.json';
  const slot = (giver) => prefix + '/subscriptions/' + giver + '.json';

  async function read(path) {
    const result = await blob.get(path, { access: 'private', useCache: false });
    if (!result) return null;
    if (result.statusCode !== 200 || !result.stream) throw new Error('Missing alert document');
    return new Response(result.stream).json();
  }
  async function write(path, value, allowOverwrite) {
    return blob.put(path, JSON.stringify(value), {
      access: 'private', addRandomSuffix: false, allowOverwrite, contentType: 'application/json'
    });
  }
  async function getKeys() {
    const current = await read(keyPath);
    if (current) return current;
    const keys = transport.generateVAPIDKeys();
    try {
      await write(keyPath, keys, false);
      return keys;
    } catch (error) {
      for (const ms of [0, 50, 150, 400]) {
        if (ms) await delay(ms);
        const winner = await read(keyPath);
        if (winner) return winner;
      }
      throw error;
    }
  }
  async function settings() {
    const { publicKey } = await getKeys();
    return { publicKey };
  }
  async function subscribe(data, giver, recipient, body) {
    const subscription = validateAndroidSubscription(body);
    if ((await data.readWishes(recipient)).length) return { ready: true };
    // Keep just the latest Android subscription for this giver; no phone number.
    await write(slot(giver), { recipient, subscription }, true);
    return { ready: Boolean((await data.readWishes(recipient)).length) };
  }
  async function published(data, recipient) {
    const giver = await data.giverFor(recipient);
    if (!giver) return;
    const current = await read(slot(giver));
    if (!current || current.recipient !== recipient) return;
    // Validate again at the network boundary. No user-selected host or redirects.
    const subscription = validateAndroidSubscription(current.subscription);
    const key = digest(giver + ':' + recipient + ':' + subscription.endpoint);
    const receipt = prefix + '/receipts/' + key + '.json';
    if (await read(receipt)) return;
    if (!(await data.readWishes(recipient)).length) return;
    const vapid = await getKeys();
    try {
      await write(receipt, { claimed: true }, false);
    } catch (error) {
      const status = error.statusCode ?? error.status;
      if (status === 409 || status === 412 || error.name === 'BlobAlreadyExistsError' || await read(receipt)) return;
      throw error;
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await transport.sendNotification(subscription, JSON.stringify({ tag: 'pedido-listo-' + key.slice(0, 16) }), {
          vapidDetails: { ...vapid, subject }, TTL: 86_400, timeout: 2500, topic: key.slice(0, 32)
        });
        return; // Keep the claim as the receipt; edits must not notify again.
      } catch (error) {
        const status = error.statusCode;
        if (status === 404 || status === 410) return; // dead subscription; don't resend to it
        if (status && status !== 429 && status < 500) break;
        if (attempt < 2) await delay(250 * (attempt + 1));
      }
    }
    // Another successful save can retry after a transient provider failure.
    await blob.del(receipt);
  }
  return { settings, subscribe, published };
}
