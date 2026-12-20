// localStorage that never throws (it can be missing or blocked in sandboxed frames).

const mem = new Map<string, string>();

function store(): Storage | null {
  try {
    const s = window.localStorage;
    s.getItem('zest.probe');
    return s;
  } catch {
    return null;
  }
}

export const ls = {
  get(key: string): string | null {
    try {
      return store()?.getItem(key) ?? mem.get(key) ?? null;
    } catch {
      return mem.get(key) ?? null;
    }
  },
  set(key: string, value: string) {
    mem.set(key, value);
    try {
      store()?.setItem(key, value);
    } catch {
      /* full or blocked: the in-memory copy still works for this visit */
    }
  },
  remove(key: string) {
    mem.delete(key);
    try {
      store()?.removeItem(key);
    } catch {
      /* ignore */
    }
  },
  json<T>(key: string, fallback: T): T {
    try {
      const v = this.get(key);
      return v ? (JSON.parse(v) as T) : fallback;
    } catch {
      return fallback;
    }
  },
  available: () => store() !== null,
};
