// Only public IMDb identifiers leave this host. Never send search strings or private listings.
import { db } from './store.mjs';
import { setTimeout as delay } from 'node:timers/promises';
db.exec('CREATE TABLE IF NOT EXISTS showInfo(imdb TEXT PRIMARY KEY,data TEXT,until INTEGER)');
const read = db.prepare('SELECT data,until FROM showInfo WHERE imdb=?');
const write = db.prepare('INSERT OR REPLACE INTO showInfo VALUES(?,?,?)');
const jobs = new Map();
let queue = Promise.resolve(),
  after = 0;
async function get(path) {
  await delay(Math.max(0, after - Date.now()));
  after = Date.now() + 650;
  const r = await fetch('https://api.tvmaze.com/' + path, {
    signal: AbortSignal.timeout(6000),
    headers: { 'User-Agent': 'BananaTV/1.0 personal media catalog' },
  });
  if (r.status === 429) after = Date.now() + 60000;
  if (r.status === 404) return null;
  if (!r.ok) throw Error('TVmaze unavailable');
  return r.json();
}
export function showInfo(imdb) {
  if (!/^tt\d{7,10}$/.test(imdb)) return {};
  const old = read.get(imdb);
  const cached = old ? JSON.parse(old.data) : {};
  if (old?.until > Date.now()) return cached;
  if (jobs.has(imdb)) return jobs.get(imdb);
  if (jobs.size >= 4) return cached;
  const job = queue
    .then(async () => {
      const info = await get('lookup/shows?imdb=' + imdb);
      const value = {};
      if (info && info.externals?.imdb === imdb && Number.isSafeInteger(info.id)) {
        value.url = 'https://www.tvmaze.com/shows/' + info.id;
        value.name = info.name;
        value.poster = info.image?.medium;
        const episodes = await get('shows/' + info.id + '/episodes');
        value.episodes = (episodes || []).slice(0, 1000).map((e) => [e.season, e.number, e.name]);
        value.seasons = new Set(value.episodes.map((e) => e[0])).size;
      }
      write.run(imdb, JSON.stringify(value), Date.now() + (info ? 7 : 1) * 86400000);
      db.exec(
        'DELETE FROM showInfo WHERE imdb IN (SELECT imdb FROM showInfo ORDER BY until DESC LIMIT -1 OFFSET 300)',
      );
      return value;
    })
    .catch(() => {
      write.run(imdb, JSON.stringify(cached), Date.now() + 900000);
      return cached;
    })
    .finally(() => jobs.delete(imdb));
  jobs.set(imdb, job);
  queue = job.catch(() => {});
  return job;
}
export function showPoster(imdb) {
  const poster = JSON.parse(read.get(imdb)?.data || '{}').poster;
  return /^https:\/\/static\.tvmaze\.com\/uploads\//.test(poster) ? poster : undefined;
}
