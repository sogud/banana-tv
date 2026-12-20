import { filmTitle, filmFamily } from './film-library.mjs';
import { linkedEditions, match, editionKey } from './imdb.mjs';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';

export const digest = (value) => createHash('sha256').update(value).digest('hex');
export const secret = () => randomBytes(32).toString('base64url');

process.umask(0o077);
export const db = new DatabaseSync(process.env.BANANA_DB || new URL('./library.sqlite', import.meta.url));
db.exec(`
  PRAGMA busy_timeout=5000;
  PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS invites(hash TEXT PRIMARY KEY, profile TEXT, expires INTEGER);
  CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, hash TEXT UNIQUE, profile TEXT, name TEXT);
  CREATE TABLE IF NOT EXISTS titles(id TEXT PRIMARY KEY, source TEXT, item TEXT);
  CREATE TABLE IF NOT EXISTS library(profile TEXT, id TEXT, favorite INTEGER DEFAULT 0,
    episode INTEGER DEFAULT 0, seconds REAL DEFAULT 0, updated INTEGER DEFAULT 0, PRIMARY KEY(profile,id));
`);
export function invite() {
  const profile = 'home';
  db.exec('DELETE FROM invites');
  const code = String(randomInt(10000000, 100000000));
  db.prepare('INSERT INTO invites VALUES (?,?,?)').run(digest(code), profile, Date.now() + 300000);
  return code;
}
export function pair(code, name) {
  const row = db
    .prepare('DELETE FROM invites WHERE hash=? AND expires>? RETURNING profile')
    .get(digest(code), Date.now());
  if (!row || row.profile !== 'home') return null;
  return issue(name);
}
export function issue(name) {
  const row = { profile: 'home' };
  const token = secret();
  db.prepare('INSERT INTO devices VALUES (?,?,?,?)').run(randomUUID(), digest(token), row.profile, name);
  return { token, profile: row.profile };
}
export const devices = () => db.prepare('SELECT id,profile,name FROM devices').all();
export const revoke = (id) => db.prepare('DELETE FROM devices WHERE id=?').run(id).changes;
export const identify = (token) =>
  db.prepare('SELECT id,profile FROM devices WHERE hash=?').get(digest(token));
export const active = (id) => !!db.prepare('SELECT 1 FROM devices WHERE id=?').get(id);

export function save(source, items) {
  const index = db.prepare('INSERT OR REPLACE INTO directory VALUES(?,?,?,?,?,?)');
  const put = db.prepare('INSERT OR REPLACE INTO titles VALUES (?,?,?)');
  const group = db.prepare(
    'INSERT INTO editions VALUES (?,?) ON CONFLICT(id) DO UPDATE SET identity=excluded.identity',
  );
  db.exec('BEGIN');
  try {
    const result = items.map((item) => {
      const id = digest(JSON.stringify([source, item.key])).slice(0, 32);
      // A browse result may omit episodes fetched earlier by another device.
      if (!item.episodes.length) item.episodes = title(id)?.episodes ?? [];
      put.run(id, source, JSON.stringify(item));
      group.run(id, identity(item, id));
      if (item.aggregate === 'cms') {
        const { genre, area, quality, year, score, hits, updated, doubanId } = item;
        index.run(
          id,
          source,
          item.category || '其他',
          item.name,
          JSON.stringify({ genre, area, quality, year, score, hits, updated, doubanId }),
          Date.now(),
        );
      }
      return { id, source, ...item };
    });
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
export function title(id) {
  const row = db.prepare('SELECT * FROM titles WHERE id=?').get(id);
  const saved = row && { id, source: row.source, ...JSON.parse(row.item) };
  const full = filmTitle(id);
  return full && (!saved || full.updated > saved.updated) ? full : saved;
}
export function state(profile, id) {
  return (
    db
      .prepare('SELECT favorite,episode,seconds,updated FROM library WHERE profile=? AND id=?')
      .get(profile, id) ?? { favorite: 0, episode: 0, seconds: 0, updated: 0 }
  );
}
export function history(profile, favorites) {
  return db
    .prepare(
      'SELECT id FROM library WHERE profile=? AND ' +
        (favorites ? 'favorite=1' : 'updated>0 AND seconds>0') +
        ' ORDER BY updated DESC',
    )
    .all(profile)
    .map((row) => title(row.id))
    .filter(Boolean);
}
export function progress(profile, id, episode, seconds, updated = Date.now()) {
  db.prepare(
    `INSERT INTO library(profile,id,episode,seconds,updated) VALUES (?,?,?,?,?)
    ON CONFLICT(profile,id) DO UPDATE SET episode=excluded.episode,seconds=excluded.seconds,updated=excluded.updated`,
  ).run(profile, id, episode, seconds, updated);
}
export function favorite(profile, id, enabled) {
  db.prepare(
    `INSERT INTO library(profile,id,favorite) VALUES (?,?,?)
    ON CONFLICT(profile,id) DO UPDATE SET favorite=excluded.favorite`,
  ).run(profile, id, Number(enabled));
}

db.exec(`
  CREATE TABLE IF NOT EXISTS directory(id TEXT PRIMARY KEY, source TEXT, category TEXT, name TEXT, info TEXT, stamp INTEGER);
  CREATE INDEX IF NOT EXISTS directory_filter ON directory(category,source);
  CREATE INDEX IF NOT EXISTS directory_source ON directory(source);
  CREATE TABLE IF NOT EXISTS cursors(source TEXT,section TEXT,page INTEGER,due INTEGER,PRIMARY KEY(source,section));
  CREATE TABLE IF NOT EXISTS measurements(source TEXT,stage TEXT,count INTEGER,ok INTEGER,ms INTEGER,lastOk INTEGER,PRIMARY KEY(source,stage));
  CREATE TABLE IF NOT EXISTS renderedTitles(id TEXT PRIMARY KEY, stamp INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS editions(id TEXT PRIMARY KEY, identity TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS same_title ON editions(identity);
  CREATE TABLE IF NOT EXISTS health(source TEXT PRIMARY KEY, requests INTEGER DEFAULT 0,
    failures INTEGER DEFAULT 0, latency INTEGER DEFAULT 0, plays INTEGER DEFAULT 0,
    started INTEGER DEFAULT 0, streak INTEGER DEFAULT 0, retry INTEGER DEFAULT 0);
`);
function identity(item, id) {
  if (!item.aggregate) return id;
  const name = item.name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
  const code = String(item.code || name).match(/^([a-z]{2,10})[-_ ](\d{3,6})(?:\s|$)/i);
  if (item.aggregate === 'park' && code) return JSON.stringify(['code', code[1].toLowerCase(), code[2]]);
  return JSON.stringify([item.aggregate, name, String(item.year || '').trim()]);
}
export function editions(item) {
  const related = linkedEditions(item);
  const group = identity(item, item.id);
  const rows = db
    .prepare(
      `SELECT titles.* FROM editions JOIN titles USING(id)
    WHERE identity=? OR editions.id IN (SELECT value FROM json_each(?)) ORDER BY editions.rowid`,
    )
    .all(group, JSON.stringify(related))
    .map((row) => ({ ...JSON.parse(row.item), id: row.id, source: row.source }));
  const combined = new Map(rows.map((r) => [r.id, r]));
  for (const r of filmFamily(group, related)) {
    const old = combined.get(r.id);
    if (!old || r.updated > old.updated) combined.set(r.id, r);
  }
  const all = [...combined.values()];
  if (!related.length) return all;
  const expected = editionKey(match(item));
  return all.filter((row) => row.id === item.id || editionKey(match(row)) === expected);
}

export function measure(id, stage, ok, ms) {
  db.prepare(
    `INSERT INTO measurements VALUES(?,?,1,?,?,?)
  ON CONFLICT(source,stage) DO UPDATE SET count=count+1,ok=ok+excluded.ok,
  ms=round(ms*0.8+excluded.ms*0.2),lastOk=max(lastOk,excluded.lastOk)`,
  ).run(id, stage, Number(ok), Math.max(0, ms), ok ? Date.now() : 0);
}
export function quality(id) {
  const stages = db.prepare('SELECT * FROM measurements WHERE source=?').all(id);
  let score = 0,
    lastOk = 0;
  const weights = { feed: 8, search: 12, detail: 10, play: 25, render: 45 };
  for (const [stage, weight] of Object.entries(weights)) {
    const r = stages.find((x) => x.stage === stage);
    if (r) lastOk = Math.max(lastOk, r.lastOk);
    score += weight * (r ? ((r.ok + 1) / (r.count + 2)) * Math.max(0.5, 1 - r.ms / 30000) : 0.5);
  }
  return { score: Math.round(score), lastOk, stages: Object.fromEntries(stages.map((r) => [r.stage, r])) };
}
export function health(id) {
  return (
    db.prepare('SELECT * FROM health WHERE source=?').get(id) ?? {
      requests: 0,
      failures: 0,
      latency: 0,
      plays: 0,
      started: 0,
      streak: 0,
      retry: 0,
    }
  );
}
export function record(id, ok, ms, play = false, stage = play ? 'play' : 'feed') {
  measure(id, stage, ok, ms);
  const h = health(id);
  if (play) {
    h.plays++;
    if (ok) h.started++;
  } else {
    h.requests++;
    if (!ok) h.failures++;
    h.latency = Math.round(h.latency ? h.latency * 0.7 + ms * 0.3 : ms);
  }
  // Successful catalog reads cannot clear a playback outage before a probe.
  if (!ok) h.streak++;
  else if (play || !h.retry) h.streak = 0;
  if (h.streak >= 2 && !ok) h.retry = Date.now() + Math.min(3600000, 300000 * 2 ** (h.streak - 2));
  if (!h.streak) h.retry = 0;
  db.prepare('INSERT OR REPLACE INTO health VALUES (?,?,?,?,?,?,?,?)').run(
    id,
    h.requests,
    h.failures,
    h.latency,
    h.plays,
    h.started,
    h.streak,
    h.retry,
  );
}

db.exec('CREATE TABLE IF NOT EXISTS pluginChecks (source TEXT PRIMARY KEY, report TEXT NOT NULL)');
export function pluginCheck(source) {
  const entry = db.prepare('SELECT report FROM pluginChecks WHERE source=?').get(source.id);
  if (!entry) return;
  const report = JSON.parse(entry.report);
  return report.site === source.site ? report : undefined;
}
export function saveCheck(report) {
  db.prepare('INSERT OR REPLACE INTO pluginChecks VALUES (?,?)').run(report.id, JSON.stringify(report));
}

export function probeHealth(id, ok) {
  if (ok) db.prepare('UPDATE health SET retry=0,streak=0 WHERE source=?').run(id);
  else {
    const h = health(id);
    const retry = Date.now() + Math.min(3600000, 300000 * 2 ** Math.max(0, h.streak - 1));
    db.prepare('INSERT OR REPLACE INTO health VALUES (?,?,?,?,?,?,?,?)').run(
      id,
      h.requests,
      h.failures,
      h.latency,
      h.plays,
      h.started,
      h.streak + 1,
      retry,
    );
  }
}
