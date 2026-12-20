import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { openFilms, filmPath } from './films.mjs';
import { rating } from './ratings.mjs';
import { editionKey, indexVersion } from './imdb.mjs';

export const films = filmPath ? openFilms() : null;
const byId = films?.prepare('SELECT * FROM film WHERE id=?');
const related = films?.prepare('SELECT * FROM film WHERE identity=?');
const nextBatch = films?.prepare(
  'SELECT rowid,id,source,name,category,year,genre,area,quality,score,hits,updated,doubanId,identity FROM film WHERE rowid>? ORDER BY rowid LIMIT 400',
);
const asCard = (row) =>
  row && {
    ...row,
    key: typeof row.key === 'string' && row.key.startsWith('p:') ? row.key.slice(2) : row.key,
    aggregate: 'cms',
    kind: 'video',
    episodes: [],
  };
export const filmTitle = (id) => asCard(byId?.get(id));
export function filmFamily(identity, links) {
  if (!films) return [];
  const rows = related.all(identity);
  for (const id of links) {
    if (rows.some((r) => r.id === id)) continue;
    const row = byId.get(id);
    if (row) rows.push(row);
  }
  return rows.map(asCard);
}

// Only keep small filter fields resident. Posters, episode lists and URLs are
// resolved separately. Yield between batches so playback can start during boot.
const cards = new Map();
const strings = new Map();
function shared(value) {
  if (!value) return value;
  const pooled = strings.get(value);
  if (pooled) return pooled;
  if (strings.size < 20000) strings.set(value, value);
  return value;
}
export const indexedFilm = (id) => cards.get(id);

let totals;
let last = 0,
  version,
  loading = false;
async function refresh(invalidate) {
  if (loading) return;
  loading = true;
  try {
    if (version !== indexVersion()) {
      version = indexVersion();
      last = 0;
    }
    let changed = false;
    for (;;) {
      const batch = nextBatch.all(last);
      if (!batch.length) break;
      for (const row of batch) {
        const info = rating(row);
        const { id, source, name, category, year, genre, area, quality, hits, updated } = row;
        cards.set(id, {
          id,
          source: shared(source),
          name,
          category: shared(category),
          year: shared(year),
          genre: shared(genre),
          area: shared(area),
          quality: shared(quality),
          verified: false,
          hits,
          updated,
          identity: editionKey(info) || row.identity,
          imdb: info.imdb,
          season: info.season,
          series: info.series,
          votes: info.votes,
          score: info.score,
          ratingSource: info.ratingSource,
        });
        last = row.rowid;
      }
      changed = true;
      await yieldTurn();
    }
    if (changed) {
      totals = undefined;
      invalidate();
    }
  } finally {
    loading = false;
  }
}
export function filmRows() {
  return cards.values();
}
export function startFilms(invalidate) {
  if (!films) return;
  const load = () => refresh(invalidate).catch(() => console.warn('Film metadata refresh deferred'));
  load();
  setInterval(load, 30000).unref();
  if (process.env.BANANA_INDEX === 'off') return;
  if (process.env.BANANA_FILM_IDS) schedule([]);
  if (process.env.BANANA_FILM_PROVIDERS === 'on') schedule(['--providers']);
  function schedule(args) {
    let running = false;
    function run() {
      if (running) return;
      running = true;
      const worker = spawn(
        process.execPath,
        [fileURLToPath(new URL('../../tools/source-sync/film-sync.mjs', import.meta.url)), ...args],
        {
          stdio: ['ignore', 'inherit', 'inherit'],
        },
      );
      worker.on('error', () => console.warn('Catalog process unavailable'));
      worker.on('close', (code) => {
        running = false;
        if (code !== 0) console.warn('Catalog sync incomplete, retry scheduled');
        load();
      });
    }
    setTimeout(run, 15000).unref();
    setInterval(run, 30 * 60000).unref();
  }
}

const progress = films?.prepare(
  `SELECT sections,finished,
 (SELECT count(*) FROM scan WHERE source=runs.source AND next>pages) done,
 (SELECT count(*) FROM film WHERE source=runs.source AND category='电影') movies,
 (SELECT count(*) FROM film WHERE source=runs.source AND category='剧集') shows
 FROM runs WHERE source=?`,
);
export function filmProgress(id) {
  return progress?.get(id);
}

// Reuse the same identity as the browser filters, including seasons.
export function filmTotals(active) {
  if (!films || !cards.size || loading) return;
  const key = JSON.stringify([...active].sort());
  if (totals?.key === key) return totals.value;
  const movies = new Set(),
    shows = new Set();
  for (const r of cards.values())
    if (active.has(r.source)) {
      (r.category === '电影' ? movies : shows).add(r.identity);
    }
  totals = { key, value: { movies: movies.size, shows: shows.size } };
  return totals.value;
}
