// Background worker: downloads, trims and stores map data.
import { runJob, gzip, gunzip } from './save.js';
import { overview } from './trim.js';
import * as S from './store.js';
const live = new Map();
onmessage = async ({ data: m }) => {
  if (m.type === 'cancel') { for (const c of live.values()) c.abort(); live.clear(); return; }
  const c = new AbortController(); live.set(m.id, c);
  try {
    let r;
    if (m.type === 'job') r = await runJob(m.release, m.job, recs => S.putMany('tiles', recs), c.signal, n => postMessage({ id: m.id, got: n }));
    if (m.type === 'overview') {
      const b = await overview(m.z, m.x, m.y, async (k, z, x, y) => { const v = await S.get('tiles', `${k}/${z}/${x}/${y}`); return v ? gunzip(v) : null; });
      const g = b && b.length ? (await gzip(b)).buffer : null;
      await S.putMany('tiles', [[`n/${m.z}/${m.x}/${m.y}`, g]]); r = g ? g.byteLength : 0;
    }
    postMessage({ id: m.id, ok: true, r });
  } catch (e) { postMessage({ id: m.id, ok: false, name: e.name, error: e.message, gone: e.gone }); }
  live.delete(m.id);
};
