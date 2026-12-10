import { createApi } from './api-handler.mjs';
import { createBlobStore } from './blob-store.mjs';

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

const handleApi = createApi(createBlobStore(blobStatePath(process.env)), { secureCookies: true });

export function endpoint(pathname) {
  return (req, res) => handleApi(req, res, pathname);
}
