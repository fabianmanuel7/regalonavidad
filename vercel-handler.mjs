import { createApi } from './api-handler.mjs';
import { createBlobStore } from './blob-store.mjs';

const namespace = process.env.VERCEL_ENV === 'production' ? 'production' : 'preview';
const handleApi = createApi(createBlobStore(`regalonavidad/${namespace}/state.json`), { secureCookies: true });

export function endpoint(pathname) {
  return (req, res) => handleApi(req, res, pathname);
}
