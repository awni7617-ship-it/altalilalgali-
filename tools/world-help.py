"""Pull every hospital, police and fire station, fuel station, pharmacy, drinking water point and public toilet
on earth out of an Overture release, as the three tables build-help.mjs reads. Needs pyarrow and requests.
Usage: world-help.py outdir release [processes]       e.g. world-help.py /tmp/help 2026-12-16.0"""
import re, sys, os, time, concurrent.futures as cf, requests, pyarrow as pa, pyarrow.parquet as pq, pyarrow.compute as pc
out, release, jobs = sys.argv[1], sys.argv[2], int((sys.argv + ['3'])[3])
STORE, STEP = 'https://overturemaps-us-west-2.s3.amazonaws.com/', 16_000_000
KINDS = 'pharmacy|drug_store|hospital|emergency|urgent_care|police|fire_station|fueling_station|gas_station|fuel'
text = lambda a: a.cast(pa.string())
clean = lambda s: re.sub(r'[\t\r\n]', ' ', s or '')
english = lambda c: next((v for k, v in c or [] if k == 'en'), '')

def files(kind):
    page = requests.get(f'{STORE}?list-type=2&prefix=release/{release}/{kind}/', timeout=60).text
    return [(k, int(n)) for k, n in re.findall(r'<Key>([^<]+)</Key>.*?<Size>(\d+)</Size>', page)]

def load(key, size): # a whole file into memory, eight pieces at a time
    ses, whole = requests.Session(), bytearray(size)
    def piece(i):
        end = min(size, i + STEP)
        for t in range(6):
            try:
                r = ses.get(STORE + key, headers={'Range': f'bytes={i}-{end - 1}'}, timeout=60)
                if r.status_code == 206 and len(r.content) == end - i: whole[i:end] = r.content; return
            except requests.RequestException: pass
            time.sleep(.5 * 2 ** t)
        raise IOError(f'{key} at {i}')
    with cf.ThreadPoolExecutor(8) as pool: list(pool.map(piece, range(0, size, STEP)))
    return pq.ParquetFile(pa.BufferReader(pa.py_buffer(whole)))

def groups(p, columns): # a few row groups at a time
    n = p.num_row_groups
    for g in range(0, n, 64): yield p.read_row_groups(list(range(g, min(n, g + 64))), columns=columns, use_threads=False).combine_chunks()

NAMES = ['names.primary', 'names.common.key_value.key', 'names.common.key_value.value']
def places(f):
    rows = []
    for t in groups(load(*f), ['taxonomy.primary', 'taxonomy.hierarchy.list.element', 'basic_category', 'operating_status', 'confidence', *NAMES, 'bbox.xmin', 'bbox.ymin', 'phones.list.element', 'addresses.list.element.country']):
        levels = pc.binary_join(pc.struct_field(t['taxonomy'].combine_chunks(), 'hierarchy').cast(pa.list_(pa.string())), '>')
        cat = pc.coalesce(levels, text(t['basic_category'].combine_chunks()), pa.scalar(''))
        sure = pc.greater_equal(pc.fill_null(t['confidence'].combine_chunks(), 1), .5)
        there = pc.not_equal(pc.fill_null(text(t['operating_status'].combine_chunks()), ''), 'permanently_closed')
        keep = pc.and_(pc.match_substring_regex(cat, KINDS), pc.and_(sure, there))
        for r, c in zip(t.filter(keep).to_pylist(), cat.filter(keep).to_pylist()):
            n = r['names'] or {}
            if not n.get('primary'): continue
            land = ((r['addresses'] or [{}])[0] or {}).get('country') or ''
            rows.append((clean(n['primary']), clean(english(n.get('common'))), c, round(r['bbox']['xmin'], 5), round(r['bbox']['ymin'], 5), round(1 if r['confidence'] is None else r['confidence'], 2), clean((r['phones'] or [''])[0]), land))
    return rows

def mapped(f, classes):
    for t in groups(load(*f), ['class', 'bbox.xmin', 'bbox.ymin', 'bbox.xmax', 'bbox.ymax', *NAMES]):
        for r in t.filter(pc.is_in(text(t['class'].combine_chunks()), pa.array(classes))).to_pylist():
            n, b = r['names'] or {}, r['bbox']
            yield r['class'], clean(n.get('primary')), clean(english(n.get('common'))), round((b['xmin'] + b['xmax']) / 2, 5), round((b['ymin'] + b['ymax']) / 2, 5), round(b['xmax'] - b['xmin'], 5), round(b['ymax'] - b['ymin'], 5)

def grounds(f): return [r[1:] for r in mapped(f, ['hospital'])]
def water(f): return [(r[0], r[1], r[3], r[4]) for r in mapped(f, ['drinking_water', 'toilets'])]

if __name__ == '__main__':
    os.makedirs(out, exist_ok=True)
    with cf.ProcessPoolExecutor(jobs) as pool:
        for table, work, kind in (('places', places, 'theme=places/type=place'), ('ground', grounds, 'theme=base/type=land_use'), ('infra', water, 'theme=base/type=infrastructure')):
            t0, n, todo = time.time(), 0, files(kind)[:int(os.environ.get('ONLY', 999))] # ONLY=1 tries the first file of each
            with open(f'{out}/{table}.tsv', 'w') as o:
                for rows in pool.map(work, todo): n += len(rows); o.writelines('\t'.join(map(str, r)) + '\n' for r in rows)
            print(f'{table}: {n} rows from {len(todo)} files in {time.time() - t0:.0f} s', flush=True)
