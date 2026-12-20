import { DatabaseSync } from 'node:sqlite';
export const filmPath = process.env.BANANA_FILMS;
export function openFilms() {
  const db = new DatabaseSync(filmPath);
  db.exec(`PRAGMA busy_timeout=5000;PRAGMA journal_mode=WAL;PRAGMA synchronous=NORMAL;PRAGMA cache_size=-8192;
 CREATE TABLE IF NOT EXISTS film(
 id TEXT PRIMARY KEY,source TEXT NOT NULL,key INTEGER NOT NULL,name TEXT NOT NULL,category TEXT NOT NULL,
 year TEXT,genre TEXT,area TEXT,quality TEXT,poster TEXT,score REAL,hits INTEGER,updated INTEGER,doubanId TEXT,identity TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS film_source ON film(source,category);
 CREATE INDEX IF NOT EXISTS film_identity ON film(identity);
 CREATE INDEX IF NOT EXISTS film_recent ON film(updated DESC);
 CREATE TABLE IF NOT EXISTS scan(source TEXT,section TEXT,category TEXT,next INTEGER,pages INTEGER,total INTEGER,seen INTEGER,firstId INTEGER,PRIMARY KEY(source,section));
 CREATE TABLE IF NOT EXISTS runs(source TEXT PRIMARY KEY,sections INTEGER,finished INTEGER);
 CREATE TABLE IF NOT EXISTS watermark(source TEXT PRIMARY KEY,stamp INTEGER);
 `);
  return db;
}
