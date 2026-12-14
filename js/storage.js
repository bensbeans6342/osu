// Tiny IndexedDB wrapper with an in-memory fallback (e.g. private browsing).
const DB_NAME = 'cooker';
const VERSION = 1;
let dbp = null;
const mem = { sets: new Map(), files: new Map(), skins: new Map(), scores: new Map() };
let useMem = false;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((res) => {
    let req;
    try { req = indexedDB.open(DB_NAME, VERSION); } catch { useMem = true; return res(null); }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of ['sets', 'files', 'skins', 'scores']) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
    };
    req.onsuccess = () => res(req.result);
    req.onerror = () => { useMem = true; res(null); };
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then(db => {
    if (!db || useMem) return fn(null);
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      let result;
      Promise.resolve(fn(s)).then(r => { result = r; });
      t.oncomplete = () => res(result);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  });
}

const req2p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function put(store, key, value) {
  await open();
  if (useMem) { mem[store].set(key, value); return; }
  try {
    await tx(store, 'readwrite', s => req2p(s.put(value, key)));
  } catch (e) {
    // Safari can refuse Blobs in some modes; keep it in memory for this session
    mem[store].set(key, value); useMemFor.add(store);
    console.warn('IndexedDB put failed, using memory', e);
  }
}
const useMemFor = new Set();

export async function get(store, key) {
  await open();
  if (useMem || mem[store].has(key)) return mem[store].get(key);
  return tx(store, 'readonly', s => req2p(s.get(key)));
}

export async function del(store, key) {
  await open();
  mem[store].delete(key);
  if (useMem) return;
  return tx(store, 'readwrite', s => req2p(s.delete(key)));
}

export async function all(store) {
  await open();
  const out = [...mem[store].entries()];
  if (useMem) return out;
  const fromDb = await tx(store, 'readonly', async s => {
    const [keys, vals] = await Promise.all([req2p(s.getAllKeys()), req2p(s.getAll())]);
    return keys.map((k, i) => [k, vals[i]]);
  });
  const seen = new Set(out.map(e => e[0]));
  for (const e of fromDb || []) if (!seen.has(e[0])) out.push(e);
  return out;
}

export async function persistent() {
  try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch { /* ignore */ }
  return false;
}
