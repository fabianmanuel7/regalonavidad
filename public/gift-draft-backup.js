// Drafts stay in this browser: nothing is sent before "Guardar y continuar".
const STORE = 'wishes';
const KEY = 'current';
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;

export function createGiftDraftBackup() {
  let database;
  const ready = new Promise((resolve) => {
    try {
      const request = indexedDB.open('regalonavidad-drafts', 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => {
        database = request.result;
        database.onversionchange = () => {
          database.close();
          database = undefined;
        };
        resolve();
      };
      request.onerror = request.onblocked = () => resolve();
    } catch { resolve(); }
  });

  return {
    async read(scope, base) {
      await ready;
      if (!database || !scope || !base) return null;
      return new Promise((resolve) => {
        try {
          const request = database.transaction(STORE).objectStore(STORE).get(KEY);
          request.onsuccess = () => {
            const saved = request.result;
            resolve(saved?.scope === scope && saved.base === base && Date.now() - saved.savedAt < MAX_AGE
              && saved.drafts?.length >= 1 && saved.drafts.length <= 6 ? saved : null);
          };
          request.onerror = () => resolve(null);
        } catch { resolve(null); }
      });
    },
    save(snapshot) {
      if (!database) return;
      try {
        // Queue the write at the edit itself, not on unload (which mobile can skip).
        database.transaction(STORE, 'readwrite').objectStore(STORE).put({ ...snapshot, savedAt: Date.now() }, KEY);
      } catch { /* Blocking or clearing browser storage must not prevent publishing. */ }
    },
    clear(scope, base) {
      if (!database) return;
      try {
        const store = database.transaction(STORE, 'readwrite').objectStore(STORE);
        const request = store.get(KEY);
        request.onsuccess = () => {
          if (request.result?.scope === scope && request.result.base === base) store.delete(KEY);
        };
      } catch { /* The server has already saved the published options. */ }
    }
  };
}

export async function giftDraftBase(wishes) {
  try {
    const bytes = new TextEncoder().encode(JSON.stringify(wishes));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  } catch { return null; }
}
