import { indexedFilm, filmRows, startFilms, films } from './film-library.mjs';
import { libraries } from '../../packages/sources/connectors.mjs';
import { aliasesFor, indexVersion, charts, linkEdition, editionKey } from './imdb.mjs';
// The persistent index stores small searchable metadata separately from episode URLs.
// A browsing session keeps its ID order while the index grows in the background.
import { db, save, title } from './store.mjs';
import { observe, ranked, allowed } from './library.mjs';
import { rating } from './ratings.mjs';
import { filterItems, options } from './browse.mjs';
import { reuse } from './cache.mjs';
import { setTimeout as delay } from 'node:timers/promises';

const pageSize = 32;
const snapshots = new Map();
const active = new Map();
const searchPages = new Map();
const cursor = db.prepare('SELECT page,due FROM cursors WHERE source=? AND section=?');
const advance = db.prepare('INSERT OR REPLACE INTO cursors VALUES(?,?,?,?)');
const busy = new Map();
export const indexedTypes = new Set(['cms', 'provider', 'collection', ...libraries]);
function candidates(profile, id) {
  return ranked(profile)
    .map((e) => e.source)
    .filter((s) => indexedTypes.has(s.type) && (!id || s.id === id));
}
function sectionNames(tree, category, genre) {
  const nodes = [...tree.values()].filter((c) => c.category === category);
  const leaves = nodes.filter((c) => c.leaf);
  const pool = leaves.length ? leaves : nodes;
  const narrow = genre ? pool.filter((c) => c.name === genre) : [];
  return (narrow.length ? narrow : pool).map((c) => c.id);
}
async function fetchPage(s, category = '', genre = '', refresh = false) {
  const previous = busy.get(s.id);
  if (previous) await previous.catch(() => {});
  if (busy.has(s.id)) return busy.get(s.id);
  const work = loadPage(s, category, genre, refresh).finally(() => busy.delete(s.id));
  busy.set(s.id, work);
  return work;
}
async function loadPage(s, category, genre, refresh) {
  let sections = [''];
  if (category && s.type === 'cms') {
    const tree = await observe(s, () => s.taxonomy());
    const ids = sectionNames(tree, category, genre);
    if (ids.length) sections = ids;
  }
  // Cycle through leaf categories before fetching the next page of a leaf.
  const now = Date.now();
  const pages = sections
    .map((section) => ({ section, ...cursor.get(s.id, section) }))
    .sort((a, b) => (a.due || 0) - (b.due || 0));
  const entry = pages[0];
  if (!refresh && entry.due > now) return;
  const section = refresh ? '' : entry.section;
  const page = refresh ? 1 : entry.page || 1;
  const data = await observe(s, async () => {
    const feed = await s.browse('', page, section);
    return s.type === 'provider' && !feed.items.length ? s.browse(s.word || '流浪地球', 1) : feed;
  });
  if (s.disabled) return;
  if (data.items.length) {
    save(s.id, data.items);
    snapshot = undefined;
  }
  if (!refresh) {
    const more = data.hasMore && data.items.length > 0;
    advance.run(s.id, section, more ? page + 1 : 1, now + (more ? 0 : 1800000));
    return more || pages.slice(1).some((other) => !other.due || other.due <= now);
  }
}

const localSearch = new Set((process.env.BANANA_LOCAL_SEARCH_IDS || '').split(','));
async function supplement(sources, filter, q, page, failures) {
  const work = sources.filter((s) => s.type === 'cms' || q || sources.length === 1);
  // Prefer independent publishers; keep their alternate interfaces as backups.
  const hosts = new Set();
  const queue = work.filter((s) => {
    if (q && localSearch.has(s.id)) return false;
    const host = s.type === 'cms' ? new URL(s.url).hostname : s.id;
    if (hosts.has(host)) return false;
    hosts.add(host);
    return true;
  });
  let more = false;
  async function next(queue, budget = Infinity) {
    const deadline = Date.now() + budget;
    while (queue.length && Date.now() < deadline) {
      const s = queue.shift();
      try {
        if (q) {
          const hasNext = await reuse(JSON.stringify(['find', s.id, q, page]), 90000, async () => {
            const data = await observe(s, () => s.browse(q, page), 'search');
            if (!s.disabled && data.items.length) {
              save(s.id, data.items);
              snapshot = undefined;
            }
            return data.hasMore && data.items.length > 0;
          });
          if (hasNext) more = true;
        } else if (await fetchPage(s, filter.category, filter.genre)) more = true;
      } catch {
        failures.push(s.name);
      }
    }
  }
  const cms = queue.filter((s) => s.type !== 'provider' && (!s.connector || sources.length === 1 || q));
  await Promise.all([
    next(
      queue.filter((s) => s.type === 'provider'),
      12000,
    ),
    ...Array.from({ length: Math.min(3, cms.length) }, () => next(cms)),
  ]);
  return more;
}

// One bounded snapshot across pages and charts. The server is the sole writer
// of directory rows. Reading a page never waits for an IMDb or TVmaze request.
let snapshot;
function indexedRows(sources) {
  const ids = JSON.stringify(sources.map((s) => s.id).sort());
  const version = indexVersion();
  if (snapshot?.ids === ids && snapshot.version === version && snapshot.until > Date.now()) return snapshot;
  const raw = db
    .prepare(
      `SELECT d.id,d.source,d.category,d.name,d.info,e.identity,v.stamp as played
 FROM directory d JOIN editions e USING(id) LEFT JOIN renderedTitles v USING(id)
 WHERE d.source IN (SELECT value FROM json_each(?)) ORDER BY d.stamp DESC,d.id LIMIT 30000`,
    )
    .all(ids);
  const since = Date.now() - 7 * 86400000;
  const mapped = new Map();
  const live = new Set(sources.map((s) => s.id));
  const played = new Set(
    db
      .prepare('SELECT id FROM renderedTitles WHERE stamp>=?')
      .all(since)
      .map((r) => r.id),
  );
  const catalog = new Map();
  for (const { info, ...r } of raw) {
    const old = indexedFilm(r.id);
    const metadata = JSON.parse(info);
    if (old && old.updated >= (metadata.updated || 0)) continue;
    Object.assign(r, metadata);
    Object.assign(r, rating(r), { verified: r.played >= since });
    if (r.imdb) r.identity = editionKey(r);
    catalog.set(r.id, r);
  }
  const rows = [...catalog.values()];
  for (const r of filmRows()) {
    if (!live.has(r.source) || catalog.has(r.id)) continue;
    r.verified = played.has(r.id);
    rows.push(r);
  }
  for (const r of rows) {
    if (r.imdb) {
      linkEdition(r.identity, r.id);
      const old = mapped.get(r.imdb);
      if (
        !old ||
        (r.season || 0) < (old.season || 0) ||
        (r.season === old.season && !old.verified && r.verified)
      )
        mapped.set(r.imdb, r);
    }
  }
  rows.sort((a, b) => (b.updated || 0) - (a.updated || 0));
  snapshot = {
    ids,
    version,
    until: Date.now() + 120000,
    rows,
    mapped,
    facets: new Map(),
    results: new Map(),
  };
  return snapshot;
}
export function invalidateCatalog() {
  snapshot = undefined;
}
export function chartPage(params) {
  const { mapped, rows } = indexedRows(candidates('home', ''));
  const scope = params.get('scope');
  const matches =
    scope === '最近播过' ? new Map(rows.filter((r) => r.imdb && r.verified).map((r) => [r.imdb, r])) : mapped;
  const page = charts(params, scope ? [...matches.keys()].map((k) => Number(k.slice(2))) : undefined);
  if (page.items.length) {
    for (const item of page.items) {
      const row = matches.get(item.imdb);
      if (row && allowed('home', row.source)) {
        item.id = row.id;
        item.season = row.season;
        item.verified = row.verified;
        item.hasCover = true;
      }
    }
  }
  return page;
}
function read(sources, filter, q) {
  if (!sources.length) return { rows: [], facets: options([]) };
  const data = indexedRows(sources);
  const cacheKey = JSON.stringify([filter, q]);
  if (data.results.has(cacheKey)) return data.results.get(cacheKey);
  const term = q.toLowerCase();
  const aliases = term ? new Set(aliasesFor(term)) : null;
  const rows = data.rows.filter(
    (r) =>
      (!filter.category || r.category === filter.category) &&
      (!term || r.name.toLowerCase().includes(term) || aliases.has(r.imdb)),
  );
  if (q && !filter.sort)
    rows.sort(
      (a, b) =>
        Number(!!b.imdb) - Number(!!a.imdb) ||
        (a.imdb && a.imdb === b.imdb ? (a.season || 0) - (b.season || 0) : 0),
    );
  const key = filter.category || '';
  let facets = !q && data.facets.get(key);
  if (!facets) {
    facets = options(rows);
    if (!q && data.facets.size < 12) data.facets.set(key, facets);
  }
  const seen = new Set();
  const filtered = filterItems(rows, filter).filter((r) => {
    if (seen.has(r.identity)) return false;
    seen.add(r.identity);
    return true;
  });
  const result = { rows: filtered, facets };
  if (data.results.size >= 10) data.results.delete(data.results.keys().next().value);
  data.results.set(cacheKey, result);
  return result;
}

export async function findAlternates(profile, item) {
  if (profile !== 'home' || item.aggregate !== 'cms' || !item.name || item.name.length > 80) return;
  // Multiple subscriptions often point to one publisher. Spend the bounded
  // lookup on distinct hosts, including when the first two editions are aliases.
  const pool = candidates(profile, '').filter((s) => s.type === 'cms');
  const known = new Set(
    db
      .prepare(
        'SELECT d.source FROM directory d JOIN editions e USING(id) WHERE e.identity=(SELECT identity FROM editions WHERE id=?)',
      )
      .all(item.id)
      .map((r) => r.source),
  );
  if (films) {
    const rows = films
      .prepare('SELECT source FROM film WHERE identity=(SELECT identity FROM film WHERE id=?)')
      .all(item.id);
    for (const row of rows) known.add(row.source);
  }
  const hosts = new Set(pool.filter((s) => known.has(s.id)).map((s) => new URL(s.url).hostname));
  if (hosts.size >= 2) return;
  const sources = pool
    .filter((s) => {
      const host = new URL(s.url).hostname;
      if (hosts.has(host)) return false;
      hosts.add(host);
      return true;
    })
    .slice(0, 4);
  await Promise.race([supplement(sources, {}, item.name, 1, []), delay(1250, undefined, { ref: false })]);
}

export async function directory(device, filter, q, page, id, failures) {
  const profile = device.profile;
  const sources = candidates(profile, id);
  const key = JSON.stringify([profile, id, filter, q]);
  const start = (page - 1) * pageSize;
  let data = read(sources, filter, q);
  const previous = snapshots.get(device.id);
  const moreNeeded = data.rows.length < start + pageSize + 1;
  const search = q && (page === 1 || moreNeeded);
  let pending = false;
  if (
    sources.length &&
    (search ||
      (moreNeeded && !filter.minimum && !filter.votes && !filter.availability && !filter.ratingSource))
  ) {
    const jobKey = JSON.stringify([key, page]);
    let work = active.get(jobKey);
    if (!work && active.size < 12) {
      work = (async () => {
        // A single publisher can return fewer rows than one client page.
        // Fetch lookahead rows before offering the next page, with bounded work.
        const state = searchPages.get(key);
        let upstreamPage = state?.until > Date.now() ? state.page : 1;
        for (let offset = 0; offset < 4; offset++) {
          const more = await supplement(sources, filter, q, upstreamPage, failures);
          if (!more) break;
          if (q) {
            upstreamPage++;
            if (searchPages.size >= 128) searchPages.delete(searchPages.keys().next().value);
            searchPages.set(key, { page: upstreamPage, until: Date.now() + 1800000 });
          }
          if (sources.length !== 1 || read(sources, filter, q).rows.length > start + pageSize) break;
        }
      })().finally(() => active.delete(jobKey));
      active.set(jobKey, work);
    }
    if (work) {
      const wait = q && data.rows.length > start ? 120 : data.rows.length >= start + pageSize ? 500 : 5500;
      pending = await Promise.race([work.then(() => false), delay(wait, true, { ref: false })]);
      data = read(candidates(profile, id), filter, q);
    }
  }
  let ordered = data.rows;
  if (page > 1 && previous?.key === key && previous.base !== data.rows) {
    const byId = new Map(data.rows.map((r) => [r.identity, r]));
    ordered = [];
    for (const identity of previous.order) {
      const row = byId.get(identity);
      if (row) {
        ordered.push(row);
        byId.delete(identity);
      }
    }
    ordered.push(...byId.values());
  }
  if (page > 1 && previous?.key === key && previous.base === data.rows) ordered = previous.rows;
  if (snapshots.size >= 8 && !snapshots.has(device.id)) snapshots.delete(snapshots.keys().next().value);
  if (previous?.rows !== ordered || previous.key !== key)
    snapshots.set(device.id, { key, base: data.rows, rows: ordered, order: ordered.map((r) => r.identity) });
  const items = ordered
    .slice(start, start + pageSize)
    .map((r) => ({ ...title(r.id), verified: r.verified }))
    .filter((r) => r && allowed(profile, r.source));
  return {
    items,
    facets: data.facets,
    total: ordered.length,
    pending,
    hasMore: ordered.length > start + pageSize,
  };
}

const rotation = ['', '电影', '剧集', '动漫', '综艺', '电影', '剧集', '纪录片', '短剧'];
let turn = 0,
  syncing = false;
export async function sync() {
  if (syncing) return;
  syncing = true;
  try {
    const sources = candidates('home', '').sort((a, b) => a.id.localeCompare(b.id));
    if (!sources.length) return;
    const s = sources[turn % sources.length];
    const i = Math.floor(turn / sources.length);
    const category = rotation[i % rotation.length];
    turn++;
    if (s.type !== 'cms' && category) return;
    if (['电影', '剧集'].includes(category) && process.env.BANANA_FILM_IDS?.split(',').includes(s.id)) return;
    await fetchPage(s, category, '', !category && i > 0 && !s.connector);
  } finally {
    syncing = false;
  }
}
// Bound unreferenced catalog rows while retaining favorites and progress.
function prune() {
  db.exec(`BEGIN;
    DELETE FROM titles WHERE id IN (
      SELECT id FROM directory WHERE id NOT IN (SELECT id FROM library)
      ORDER BY stamp DESC LIMIT -1 OFFSET 30000
    );
    DELETE FROM directory WHERE id NOT IN (SELECT id FROM titles);
    DELETE FROM editions WHERE id NOT IN (SELECT id FROM titles);
    DELETE FROM renderedTitles WHERE stamp < (unixepoch()-604800)*1000 OR id NOT IN (SELECT id FROM titles);
    COMMIT;`);
}
export async function warm() {
  const sources = candidates('home', '').filter((s) => s.type === 'cms');
  for (const category of ['电影', '剧集', '动漫', '综艺', '纪录片', '短剧']) {
    const failures = [];
    await supplement(sources, { category }, '', 1, failures);
    console.log(
      category,
      read(sources, { category }, '').rows.length,
      'titles',
      failures.length,
      'unavailable',
    );
  }
}
export function startSync() {
  startFilms(invalidateCatalog);
  for (const s of candidates('home', '').filter((s) => s.type === 'collection'))
    void s.inspect().then(({ items }) => save(s.id, items));
  if (process.env.BANANA_INDEX === 'off') return;
  const run = () => sync().catch(() => console.warn('Source index update deferred'));
  setInterval(() => {
    try {
      prune();
    } catch {
      if (db.isTransaction) db.exec('ROLLBACK');
      console.warn('Index maintenance deferred');
    }
  }, 3600000).unref();
  setTimeout(run, 3000).unref();
  setInterval(run, 15000).unref();
}
