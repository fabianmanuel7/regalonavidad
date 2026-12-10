import { waitUntil } from '@vercel/functions';
import { createGiftAlerts } from './gift-alerts.mjs';
import { createApi } from './api-handler.mjs';
import { createBlobStore } from './blob-store.mjs';
import { createFamilyRoster, FAMILY_STATE_PATH } from './family-roster.mjs';

export function blobStatePath({ VERCEL_ENV, VERCEL_URL, VERCEL_GIT_COMMIT_SHA }) {
  if (VERCEL_ENV === 'production') return 'regalonavidad/production/state.json';

  // Isolate previews so smoke tests cannot overwrite other preview sessions
  // or the production draw. Local use retains the previous preview path.
  const deployment = VERCEL_ENV === 'preview' && (
    /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/.test(VERCEL_URL || '') ? VERCEL_URL
      : /^[a-f0-9]{40}$/.test(VERCEL_GIT_COMMIT_SHA || '') ? VERCEL_GIT_COMMIT_SHA
        : null
  );
  return deployment ? `regalonavidad/preview/${deployment}/state.json` : 'regalonavidad/preview/state.json';
}

const statePath = blobStatePath(process.env);
const handleDemo = createApi(createBlobStore(statePath), {
  secureCookies: true,
  giftAlerts: createGiftAlerts(statePath),
  defer: waitUntil
});

const family = createFamilyRoster();
let handleFamily;

export function endpoint(pathname) {
  return async (req, res) => {
    try {
      if (pathname === '/api/family-install') return await family.install(req, res);
      if (pathname === '/api/family-portrait') return await family.portrait(req, res);
      const participants = await family.roster();
      if (!participants) return await handleDemo(req, res, pathname);
      handleFamily ??= createApi(createBlobStore(FAMILY_STATE_PATH, undefined, participants), {
        participants,
        cookieName: 'santa_family_2026',
        deviceNotice: true,
        secureCookies: true,
        giftAlerts: createGiftAlerts(FAMILY_STATE_PATH),
        defer: waitUntil
      });
      return await handleFamily(req, res, pathname);
    } catch (error) {
      console.error('Error al cargar la edición familiar:', error.name);
      if (res.headersSent) return res.end();
      res.writeHead(503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ error: 'No pudimos cargar la edición familiar. Inténtalo de nuevo.' }));
    }
  };
}
