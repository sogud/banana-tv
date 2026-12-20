// Keep blob I/O off the playback event loop. No credentials, raw URLs or
// account data in this disposable database. Only the main server starts it.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

let maintenance = 0;
let worker,
  seq = 0,
  queued = 0;
const pending = new Map();
export function startCache(limit) {
  const path =
    (process.env.BANANA_DB || fileURLToPath(new URL('./library.sqlite', import.meta.url))) + '.cache';
  worker = new Worker(new URL(import.meta.url), { workerData: { path, limit } });
  worker.on('message', ({ id, value }) => {
    pending.get(id)?.(value);
    pending.delete(id);
  });
  worker.on('error', () => console.warn('Media cache unavailable'));
  worker.on('exit', () => {
    worker = null;
    for (const done of pending.values()) done(null);
    pending.clear();
  });
}

export async function cache(op, key, value) {
  if (!worker) return null;
  const control = op === 'purge' || op === 'resize';
  if (maintenance && (op === 'get' || op === 'put')) return null;
  if (control) maintenance++;
  const bytes = value?.data?.length || 0;
  if ((op === 'put' || op === 'get') && (pending.size >= 40 || queued + bytes > 32 * 1024 ** 2)) return null;
  queued += bytes;
  try {
    return await new Promise((resolve) => {
      const id = ++seq;
      pending.set(id, resolve);
      worker.postMessage({ id, op, key, value });
    });
  } finally {
    queued -= bytes;
    if (control) maintenance--;
  }
}

import { clearRecent } from '../../packages/core/reuse.mjs';
export { clearRecent, reuse } from '../../packages/core/reuse.mjs';
let epoch = 0;
export async function purge() {
  epoch++;
  clearRecent();
  return cache('purge');
}
export const revision = () => epoch;

if (!isMainThread && workerData?.path) {
  const db = new DatabaseSync(workerData.path);
  db.exec(`PRAGMA auto_vacuum=FULL; PRAGMA journal_mode=MEMORY; PRAGMA synchronous=OFF;
    CREATE TABLE IF NOT EXISTS blobs(k TEXT PRIMARY KEY,t INTEGER,expires INTEGER,meta TEXT,data BLOB);
    CREATE INDEX IF NOT EXISTS lru ON blobs(t);`);
  const size = db.prepare('PRAGMA page_size').get().page_size;
  const used = () => db.prepare('PRAGMA page_count').get().page_count * size;
  const remove = db.prepare('DELETE FROM blobs WHERE k IN (SELECT k FROM blobs ORDER BY t LIMIT 8)');
  let limit,
    hits = 0;
  function trim(extra = 0) {
    while (used() + extra > limit && remove.run().changes) {}
  }
  function resize(gb) {
    limit = gb * 1e9;
    trim();
    db.exec('PRAGMA max_page_count=' + Math.floor(limit / size));
  }
  const read = db.prepare('SELECT meta,data FROM blobs WHERE k=? AND expires>?');
  const touch = db.prepare('UPDATE blobs SET t=? WHERE k=?');
  const write = db.prepare('INSERT OR REPLACE INTO blobs VALUES(?,?,?,?,?)');
  resize(workerData.limit);
  parentPort.on('message', ({ id, op, key, value }) => {
    let answer = null;
    try {
      const now = Date.now();
      if (op === 'get') {
        const row = read.get(key, now);
        if (row) {
          touch.run(now, key);
          hits++;
          answer = { ...JSON.parse(row.meta), data: row.data };
        }
      } else if (op === 'put') {
        const { data, ttl, ...meta } = value;
        trim(data.length + 65536);
        write.run(key, now, now + ttl, JSON.stringify(meta), data);
      } else if (op === 'resize') resize(key);
      else if (op === 'purge') {
        // Bound rollback memory when clearing several gigabytes of segments.
        while (remove.run().changes) {}
        hits = 0;
      }
      if (['stats', 'purge', 'resize'].includes(op)) answer = { bytes: used(), limit, hits };
    } catch {
      /* A miss or full disk must never break playback. */
    }
    parentPort.postMessage({ id, value: answer });
  });
}
