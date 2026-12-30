// Everything the phone keeps lives in one IndexedDB database.
let dbp;
export function db() {
  return dbp ??= new Promise((ok, no) => {
    const r = indexedDB.open('nobars', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('tiles'); r.result.createObjectStore('meta'); };
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); r.result.onclose = () => { dbp = null; }; ok(r.result); };
    r.onerror = () => { dbp = null; no(r.error); };
  });
}
const done = t => new Promise((ok, no) => { t.oncomplete = () => ok(); t.onerror = t.onabort = () => no(t.error || new Error('Storage failed')); });
const ask = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
export async function get(store, key) { return ask((await db()).transaction(store).objectStore(store).get(key)); }
export async function put(store, key, val) { const t = (await db()).transaction(store, 'readwrite'); t.objectStore(store).put(val, key); return done(t); }
export async function putMany(store, recs) { const t = (await db()).transaction(store, 'readwrite'), s = t.objectStore(store); for (const [k, v] of recs) v === null ? s.delete(k) : s.put(v, k); return done(t); }
export async function keys(store, prefix) { return ask((await db()).transaction(store).objectStore(store).getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff'))); }
export async function delMany(store, ks) { return putMany(store, ks.map(k => [k, null])); }
