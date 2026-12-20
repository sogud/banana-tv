// Run in a separate process so decompressing TSVs and building indexes never block playback.
import { DatabaseSync } from 'node:sqlite';
import { createGunzip } from 'node:zlib';
import { createReadStream, existsSync, renameSync, copyFileSync, rmSync } from 'node:fs';
import { Readable } from 'node:stream';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { osPriority, normalizeTitle } from '../../packages/core/title-key.mjs';
osPriority();
process.umask(0o077);
const path = process.env.BANANA_IMDB;
if (!path) throw Error('Set BANANA_IMDB');
const next = path + '.next';
const full = !existsSync(path) || process.argv.includes('--full');
rmSync(next, { force: true });
if (!full) copyFileSync(path, next);
const db = new DatabaseSync(next);
db.exec('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-24000; PRAGMA temp_store=FILE');
async function scan(name, header, accept) {
  const file = 'title.' + name + '.tsv.gz';
  let body;
  if (process.env.IMDB_INPUT) body = createReadStream(join(process.env.IMDB_INPUT, file));
  else {
    const res = await fetch('https://datasets.imdbws.com/' + file, {
      redirect: 'error',
      signal: AbortSignal.timeout(1800000),
    });
    if (!res.ok) throw Error('IMDb download ' + res.status);
    body = Readable.fromWeb(res.body);
  }
  const zip = createGunzip();
  body.on('error', (e) => zip.destroy(e));
  const reader = createInterface({ input: body.pipe(zip), crlfDelay: Infinity });
  let count = 0;
  for await (const row of reader) {
    if (!count++) {
      if (!row.startsWith(header + '\t')) throw Error('Unknown ' + name + ' format');
      continue;
    }
    accept(row);
  }
  console.log(name, count - 1);
}
db.exec('BEGIN');
if (full) {
  db.exec(`CREATE TABLE films(id INTEGER PRIMARY KEY,kind TEXT,year INTEGER,name TEXT,zh TEXT,genres TEXT,score REAL,votes INTEGER,untilYear INTEGER);
 CREATE TABLE aliases(name TEXT,year INTEGER,id INTEGER,PRIMARY KEY(name,year,id)) WITHOUT ROWID;
 CREATE TABLE sync(built INTEGER)`);
  const ratings = new Map();
  await scan('ratings', 'tconst', (row) => {
    const [id, score, votes] = row.split('\t');
    ratings.set(+id.slice(2), Number(votes) * 101 + Math.round(Number(score) * 10));
  });
  const put = db.prepare('INSERT INTO films VALUES(?,?,?,?,NULL,?,?,?,?)');
  const alias = db.prepare('INSERT OR IGNORE INTO aliases VALUES(?,?,?)');
  const years = new Map();
  const kinds = new Set(['movie', 'tvMovie', 'tvSeries', 'tvMiniSeries']);
  await scan('basics', 'tconst', (row) => {
    const id = Number(row.slice(2, row.indexOf('\t')));
    const packed = ratings.get(id);
    if (!packed) return;
    const [, kind, name, original, adult, y, end, , genres] = row.split('\t');
    if (!kinds.has(kind) || adult !== '0' || !/^\d{4}$/.test(y)) return;
    years.set(id, +y);
    put.run(
      id,
      kind === 'tvSeries' || kind === 'tvMiniSeries' ? '剧集' : '电影',
      +y,
      name,
      genres,
      (packed % 101) / 10,
      Math.floor(packed / 101),
      /^\d{4}$/.test(end) ? Number(end) : null,
    );
    alias.run(normalizeTitle(name), +y, id);
    if (original !== name) alias.run(normalizeTitle(original), +y, id);
  });
  ratings.clear();
  if (years.size < 100000) throw Error('Incomplete title data');
  const localized = db.prepare('UPDATE films SET zh=? WHERE id=? AND (zh IS NULL OR ?=1)');
  await scan('akas', 'titleId', (row) => {
    if (!/\t(?:CN|HK|TW|zh|US|GB)\t/.test(row)) return;
    const id = Number(row.slice(2, row.indexOf('\t')));
    const year = years.get(id);
    if (!year) return;
    const [, , name, region, lang] = row.split('\t');
    if (!['CN', 'TW', 'HK', 'US', 'GB'].includes(region) && lang !== 'zh') return;
    alias.run(normalizeTitle(name), year, id);
    if (/[\u3400-\u9fff]/u.test(name)) localized.run(name, id, Number(region === 'CN'));
  });
  db.prepare('INSERT INTO sync VALUES(?)').run(Date.now());
  db.exec(
    'CREATE INDEX topRated ON films(score DESC,votes DESC) WHERE votes>=10000;CREATE INDEX popular ON films(votes DESC) WHERE votes>=10000;CREATE INDEX hiddenGems ON films(score DESC,votes DESC) WHERE votes>=1000 AND votes<10000 AND score>=7.5',
  );
  if (db.prepare('SELECT count(*) n FROM films WHERE zh IS NOT NULL').get().n < 10000)
    throw Error('Incomplete aliases');
} else {
  const update = db.prepare('UPDATE films SET score=?, votes=? WHERE id=? AND (score<>? OR votes<>?)');
  let n = 0;
  await scan('ratings', 'tconst', (row) => {
    const [key, s, v] = row.split('\t');
    update.run(+s, +v, +key.slice(2), +s, +v);
    n++;
  });
  if (n < 1000000) throw Error('Incomplete scores');
}
db.exec('COMMIT');
console.log(db.prepare('SELECT count(*) titles,count(zh) localized FROM films').get());
if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw Error('Integrity check failed');
db.close();
renameSync(next, path);
