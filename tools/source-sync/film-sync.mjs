import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { register, allSources } from '../../packages/sources/index.mjs';
import { openFilms } from '../../apps/server/films.mjs';
process.umask(0o077);
const db = openFilms();
const library = new DatabaseSync(process.env.BANANA_DB, { readOnly: true });
library.exec('PRAGMA busy_timeout=5000');
const managed = library.prepare('SELECT config FROM managed WHERE id=?');
const muted = library.prepare('SELECT 1 FROM muted WHERE id=?');
const configured = new Map(allSources().map((s) => [s.id, s]));
function enabled(id) {
  return !muted.get(id) && (configured.has(id) || managed.get(id));
}
const state = db.prepare('SELECT * FROM scan WHERE source=? AND section=?');
const advance = db.prepare('INSERT OR REPLACE INTO scan VALUES(?,?,?,?,?,?,?,?)');
const mark = db.prepare('INSERT OR REPLACE INTO watermark VALUES(?,?)');
const put = db.prepare(`INSERT INTO film VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
rowid=excluded.rowid,name=excluded.name,category=excluded.category,year=excluded.year,genre=excluded.genre,area=excluded.area,
quality=excluded.quality,poster=excluded.poster,score=excluded.score,hits=excluded.hits,updated=excluded.updated,
doubanId=excluded.doubanId,identity=excluded.identity WHERE excluded.updated>film.updated OR (excluded.updated=0 AND film.updated=0 AND
(excluded.name<>film.name OR excluded.year<>film.year OR excluded.poster<>film.poster))`);
const hour = 3600000;
const wanted = (t) => ['电影', '剧集'].includes(t.category);
function write(s, result, progress, checkpoint) {
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const i of result.items) {
      const plugin = s.type === 'provider';
      if (!wanted(i) || (plugin ? typeof i.key !== 'string' || !i.key : !Number.isSafeInteger(i.key)))
        continue;
      const id = createHash('sha256')
        .update(JSON.stringify([s.id, i.key]))
        .digest('hex')
        .slice(0, 32);
      const identity = JSON.stringify([
        'cms',
        i.name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase(),
        i.year || '',
      ]);
      put.run(
        id,
        s.id,
        plugin ? 'p:' + i.key : i.key,
        i.name,
        i.category,
        i.year || '',
        i.genre || '',
        i.area || '',
        i.quality || '',
        i.poster || '',
        i.score || 0,
        i.hits || 0,
        i.updated,
        i.doubanId || null,
        identity,
      );
    }
    if (progress) advance.run(...progress);
    checkpoint?.();
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
async function read(s, page, params, firstId) {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (!enabled(s.id)) throw Error('paused');
    try {
      const r = await s.catalogPage(page, params);
      if (
        !Number.isSafeInteger(r.total) ||
        r.total < 0 ||
        !Number.isSafeInteger(r.pages) ||
        r.pages < 0 ||
        r.pages > 100000 ||
        (r.total > 0 && (r.page !== page || !r.raw || r.pages < page || r.first === firstId)) ||
        (!r.total && page > 1)
      )
        throw Error('pagination');
      return r;
    } catch (e) {
      if (attempt === 3) throw e;
      await pause(1500 * 2 ** attempt);
    }
  }
}
// Give incremental jobs their next slot even during a slow initial import.
const deadline = Date.now() + 25 * 60000;
async function run(s) {
  const sections = [...(await s.taxonomy()).values()].filter(wanted);
  if (!sections.length) throw Error('taxonomy');
  db.prepare(
    'INSERT INTO runs VALUES(?,?,0) ON CONFLICT(source) DO UPDATE SET sections=excluded.sections',
  ).run(s.id, sections.length);
  const started = Date.now();
  let stamp = db.prepare('SELECT stamp FROM watermark WHERE source=?').get(s.id)?.stamp;
  if (!stamp) {
    stamp = started;
    mark.run(s.id, stamp);
  }
  let errors = 0;
  for (const t of sections) {
    const saved = state.get(s.id, t.id);
    if (saved && saved.next > saved.pages) continue;
    let seen = saved?.seen || 0,
      first = saved?.firstId ?? null;
    try {
      for (let page = saved?.next || 1; ; page++) {
        if (Date.now() >= deadline) return;
        const data = await read(s, page, { t: t.id }, first);
        seen += data.raw;
        first = data.first ?? null;
        write(s, data, [s.id, t.id, t.category, page + 1, data.pages, data.total, seen, first]);
        if (!data.hasMore) break;
        await pause(180);
      }
    } catch (e) {
      if (!enabled(s.id)) return;
      console.warn('Catalog deferred', s.id, t.id, e.code || e.name);
      errors++;
    }
  }
  // The overlap covers changing page boundaries and the upstream clock's hour rounding.
  const until = Date.now();
  const h = Math.max(2, Math.ceil((until - stamp) / hour) + 1);
  let first = null;
  for (let page = 1; ; page++) {
    const data = await read(s, page, { h }, first);
    write(s, data);
    first = data.first ?? null;
    if (!data.hasMore) break;
    await pause(250);
  }
  mark.run(s.id, until);
  if (!errors) db.prepare('UPDATE runs SET finished=? WHERE source=?').run(until, s.id);
  console.log('Catalog refreshed', s.id, sections.length, 'sections', errors, 'deferred');
  if (errors) process.exitCode = 1;
}
const ids = new Set((process.env.BANANA_FILM_IDS || '').split(',').filter(Boolean));
async function syncSource(id) {
  if (!enabled(id)) return;
  try {
    const s = configured.get(id) ?? register(JSON.parse(managed.get(id).config));
    if (s.type === 'cms' && !s.disabled && s.profiles.join() === 'home') await run(s);
  } catch (e) {
    console.warn('Catalog update failed', id, e.code || e.name);
    process.exitCode = 1;
  }
}
if (process.argv.includes('--providers')) {
  const { syncProviders } = await import('./film-providers.mjs');
  await syncProviders({ db, library, enabled, write, state, sources: [...configured.values()] });
} else {
  const complete = new Set(
    db
      .prepare('SELECT source FROM runs WHERE finished>0')
      .all()
      .map((r) => r.source),
  );
  const queue = [...ids].sort((a, b) => Number(complete.has(b)) - Number(complete.has(a)));
  await Promise.all(
    Array.from({ length: Math.min(6, queue.length) }, async () => {
      while (queue.length) await syncSource(queue.shift());
    }),
  );
}
