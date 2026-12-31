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
// iPhone cuts the database connection while the app is asleep and does not say so.
// The next request then fails, so drop the dead connection, open a new one and try again.
async function using(f) {
  for (let n = 0; ; n++) {
    try { return await f(await db()); }
    catch (e) { if (n >= 2 || /quota/i.test(e?.name + e?.message)) throw e; try { (await dbp)?.close(); } catch { /* already gone */ } dbp = null; await new Promise(r => setTimeout(r, 60 * (n + 1))); }
  }
}
export const get = (store, key) => using(d => ask(d.transaction(store).objectStore(store).get(key)));
export const put = (store, key, val) => using(d => { const t = d.transaction(store, 'readwrite'); t.objectStore(store).put(val, key); return done(t); });
export const putMany = (store, recs) => using(d => { const t = d.transaction(store, 'readwrite'), s = t.objectStore(store); for (const [k, v] of recs) v === null ? s.delete(k) : s.put(v, k); return done(t); });
export const keys = (store, prefix) => using(d => ask(d.transaction(store).objectStore(store).getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff'))));
export const delMany = (store, ks) => putMany(store, ks.map(k => [k, null]));
