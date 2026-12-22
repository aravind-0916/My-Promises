/* store.js: tiny IndexedDB key/value store (window.Store). Falls back to memory, so it never throws. */
(function () {
  'use strict';
  const DB = 'my-promises', OS = 'kv', mem = new Map();
  let dbp = null;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res) => {
      try {
        const r = indexedDB.open(DB, 1);
        r.onupgradeneeded = () => r.result.createObjectStore(OS);
        r.onsuccess = () => res(r.result);
        r.onerror = r.onblocked = () => res(null);
      } catch (e) { res(null); }
    });
    return dbp;
  }
  async function run(mode, fn) {
    const db = await open();
    if (!db) return undefined;
    return new Promise((res) => {
      try {
        const tx = db.transaction(OS, mode), rq = fn(tx.objectStore(OS));
        tx.oncomplete = () => res(rq.result === undefined ? null : rq.result);
        tx.onerror = tx.onabort = () => res(undefined);
      } catch (e) { res(undefined); }
    });
  }
  window.Store = {
    async get(k) { const v = await run('readonly', (s) => s.get(k)); return v === undefined || v === null ? mem.get(k) : v; },
    async set(k, v) { const r = await run('readwrite', (s) => s.put(v, k)); if (r === undefined) mem.set(k, v); return r !== undefined; },
    async del(k) { mem.delete(k); await run('readwrite', (s) => s.delete(k)); },
    async keys(prefix = '') { const v = (await run('readonly', (s) => s.getAllKeys())) || []; return [...new Set([...v, ...mem.keys()])].filter((k) => String(k).startsWith(prefix)); },
  };
})();
