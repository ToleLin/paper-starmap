// Saved graphs live in IndexedDB (they are too big for localStorage). If IndexedDB is not
// available (private mode, blocked storage) everything still works for the current session.

const DB_NAME = 'paper-starmap';
const DB_VERSION = 1;
const STORE = 'graphs';
export const MAX_SAVED_GRAPHS = 60;

let dbPromise = null;
const memory = new Map();

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise(resolve => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: 'id' });
          store.createIndex('savedAt', 'savedAt');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function run(mode, fn) {
  return open().then(db => {
    if (!db) return null;
    return new Promise((resolve, reject) => {
      let result;
      const tx = db.transaction(STORE, mode);
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
      const req = fn(tx.objectStore(STORE));
      if (req) req.onsuccess = () => { result = req.result; };
    });
  }).catch(() => null);
}

/** What the history list shows for one saved graph. */
export function summarize(graph, savedAt = Date.now()) {
  const origins = graph.nodes.filter(n => n.isOrigin);
  return {
    id: graph.id,
    savedAt,
    createdAt: graph.createdAt,
    provider: graph.provider,
    title: origins.map(o => o.title).join(' + ') || graph.id,
    originYear: origins[0]?.year ?? null,
    originAuthors: (origins[0]?.authors || []).slice(0, 3).map(a => a.name),
    originCount: origins.length,
    nodeCount: graph.nodes.length,
  };
}

export async function saveGraph(graph) {
  const record = { id: graph.id, savedAt: Date.now(), summary: summarize(graph), graph };
  record.summary.savedAt = record.savedAt;
  memory.set(record.id, record);
  await run('readwrite', store => store.put(record));
  await prune();
  return record.summary;
}

export async function listGraphs() {
  const all = await run('readonly', store => store.getAll());
  const records = all && all.length ? all : [...memory.values()];
  return records.map(r => r.summary).sort((a, b) => b.savedAt - a.savedAt);
}

export async function loadGraph(id) {
  const record = await run('readonly', store => store.get(id));
  return (record || memory.get(id))?.graph || null;
}

export async function deleteGraph(id) {
  memory.delete(id);
  await run('readwrite', store => store.delete(id));
}

export async function clearGraphs() {
  memory.clear();
  await run('readwrite', store => store.clear());
}

async function prune() {
  const list = await listGraphs();
  for (const old of list.slice(MAX_SAVED_GRAPHS)) await deleteGraph(old.id);
}
