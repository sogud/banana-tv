import { DatabaseSync } from 'node:sqlite';
import { statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalizeTitle } from '../../packages/core/title-key.mjs';

const file = process.env.BANANA_IMDB;
let index,
  lookup,
  seasonLookup,
  version = 0,
  updating = false;
const matches = new Map();
const versions = new Map();
export function linkEdition(imdb, id) {
  if (versions.size > 150000) versions.clear();
  if (!versions.has(imdb)) versions.set(imdb, new Set());
  versions.get(imdb).add(id);
}
export function linkedEditions(item) {
  if (item.aggregate !== 'cms') return [];
  const imdb = editionKey(match(item));
  return [...(versions.get(imdb) || [])];
}

const day = 86400000;
export function refreshIndex() {
  if (!file) return;
  const stat = statSync(file, { throwIfNoEntry: false });
  if (stat && stat.mtimeMs !== version) {
    const replacement = new DatabaseSync(file, { readOnly: true });
    replacement.exec('PRAGMA cache_size=-8192;PRAGMA trusted_schema=OFF');
    const stmt = replacement.prepare(
      'SELECT f.id,f.kind,f.score,f.votes,f.genres FROM aliases a JOIN films f ON a.id=f.id WHERE a.name=? AND a.year=?',
    );
    index?.close();
    index = replacement;
    lookup = stmt;
    seasonLookup = index.prepare(
      "SELECT f.id,f.year,f.kind,f.score,f.votes,f.genres FROM aliases a JOIN films f ON a.id=f.id WHERE a.name=? AND f.kind='剧集' AND f.year<=? AND (f.untilYear IS NULL OR f.untilYear>=?)",
    );
    matches.clear();
    versions.clear();
    version = stat.mtimeMs;
  }
  if (updating || process.env.BANANA_IMDB_SYNC === 'off' || (stat && Date.now() - version < day - 600000))
    return;
  const full =
    !index || Date.now() - index.prepare('SELECT built FROM sync').get().built >= 7 * day - 3600000;
  const child = spawn(
    process.execPath,
    [
      '--max-old-space-size=384',
      fileURLToPath(new URL('./imdb-sync.mjs', import.meta.url)),
      ...(full ? ['--full'] : []),
    ],
    { stdio: ['ignore', 'inherit', 'inherit'] },
  );
  updating = true;
  child.on('error', () => console.warn('IMDb task unavailable'));
  child.on('close', (code) => {
    updating = false;
    if (code === 0) {
      try {
        refreshIndex();
      } catch {
        console.warn('IMDb reload failed');
      }
    } else console.warn('IMDb update failed, keeping previous index');
  });
}
export function startMetadata() {
  if (!file) return;
  const run = () => {
    try {
      refreshIndex();
    } catch {
      console.warn('IMDb index unavailable');
    }
  };
  run();
  setInterval(run, 3600000).unref();
}
export const indexVersion = () => version;
const code = (id) => 'tt' + String(id).padStart(7, '0');
export const editionKey = (info) => info?.imdb && info.imdb + '#' + (info.season || 0);
function seasonOf(token) {
  if (!token) return 0;
  if (/^\d+$/.test(token)) return +token;
  const digit = (s) => '零一二三四五六七八九'.indexOf(s);
  if (!token.includes('十')) return digit(token);
  const [left, right] = token.split('十');
  return (left ? digit(left) : 1) * 10 + (right ? digit(right) : 0);
}
export function match(item) {
  if (
    !lookup ||
    !item.year ||
    !item.name ||
    !['电影', '剧集', '动漫', '纪录片', '综艺'].includes(item.category)
  )
    return;
  const title = normalizeTitle(item.name);
  if (!title) return;
  const key = item.category + '|' + item.year + '|' + title;
  if (matches.has(key)) return matches.get(key);
  const suffix =
    item.category === '剧集' &&
    title.match(/(?:第([一二三四五六七八九十]{1,3}|\d{1,2})季|(?:season|s)(\d{1,2}))$/);
  const season = suffix ? seasonOf(suffix[1] || suffix[2]) : 0;
  const candidates = season
    ? seasonLookup
        .all(title.slice(0, suffix.index), +item.year, +item.year)
        .filter((r) => (season === 1 ? r.year === +item.year : r.year >= +item.year - season * 3))
    : lookup
        .all(title, String(item.year))
        .filter(
          (r) =>
            item.category === r.kind ||
            (item.category === '动漫' && r.genres.includes('Animation')) ||
            (item.category === '纪录片' && r.genres.includes('Documentary')) ||
            (item.category === '综艺' && r.kind === '剧集'),
        );
  let result;
  if (candidates.length === 1) {
    const r = candidates[0];
    result = {
      imdb: code(r.id),
      season: season || undefined,
      series: r.kind === '剧集',
      score: r.score,
      votes: r.votes,
      ratingSource: 'IMDb',
    };
  }
  if (matches.size >= 40000) matches.clear();
  matches.set(key, result);
  return result;
}
const genres = {
  剧情: 'Drama',
  喜剧: 'Comedy',
  科幻: 'Sci-Fi',
  动作: 'Action',
  爱情: 'Romance',
  惊悚: 'Thriller',
  悬疑: 'Mystery',
  犯罪: 'Crime',
  动画: 'Animation',
  纪录片: 'Documentary',
  冒险: 'Adventure',
  奇幻: 'Fantasy',
  恐怖: 'Horror',
  战争: 'War',
};
export function aliasesFor(q) {
  if (!index || !q) return [];
  return index
    .prepare('SELECT DISTINCT id FROM aliases WHERE name=? LIMIT 30')
    .all(normalizeTitle(q))
    .map((r) => code(r.id));
}
export function charts(params, eligible) {
  if (!index) return { items: [], unavailable: true };
  const sort = params.get('chart'),
    genre = Object.hasOwn(genres, params.get('genre')) ? genres[params.get('genre')] : '';
  const type = params.get('kind') || '';
  const decade = Number(params.get('decade')) || 0;
  const min = Number(params.get('min')) || 0;
  const page = Math.max(1, Math.min(50, parseInt(params.get('page')) || 1));
  const low = sort === '冷门佳片';
  const threshold = Math.max(Number(params.get('count')) || (low ? 1000 : 50000), low ? 1000 : 10000);
  const byVotes = sort === '人气榜';
  const rows = index
    .prepare(
      `SELECT id,name,zh,kind,year,score,votes FROM films
 WHERE ${low ? 'votes>=1000 AND votes<10000 AND score>=7.5' : 'votes>=10000'}
 ${eligible ? 'AND id IN (SELECT value FROM json_each(?))' : ''}
 AND votes>=? AND score>=? AND (?='' OR kind=?) AND (?=0 OR year BETWEEN ? AND ?)
 AND (?='' OR instr(genres,?)>0)
 ORDER BY ${byVotes ? 'votes DESC' : 'score DESC,votes DESC'} LIMIT 25 OFFSET ?`,
    )
    .all(
      ...(eligible ? [JSON.stringify(eligible)] : []),
      threshold,
      min,
      type,
      type,
      decade,
      decade,
      decade + 9,
      genre,
      genre,
      (page - 1) * 24,
    );
  return {
    items: rows.slice(0, 24).map((r) => ({
      imdb: code(r.id),
      name: r.zh || r.name,
      original: r.name,
      year: r.year,
      category: r.kind,
      score: r.score,
      votes: r.votes,
    })),
    genres: Object.keys(genres),
    hasMore: page < 50 && rows.length > 24,
    updated: version,
  };
}
