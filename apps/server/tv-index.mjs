import { films } from './film-library.mjs';
import { directSites } from '../../packages/sources/direct.mjs';
import { tvBundle, listSources, sourceVersion } from '../../packages/sources/index.mjs';
import { allowed } from './library.mjs';

const mappings = () => directSites(tvBundle(), listSources('home'));
export function directItem(item, sites = mappings()) {
  const site = sites.get(item.source);
  if (!site || item.key == null) return;
  const key = String(item.key);
  if (!key || key.length > 512) return;
  return { site, key, image: /^https:\/\//i.test(item.poster) ? item.poster : '' };
}

// Both film writers allocate a fresh rowid on material changes. Advance past
// filtered rows too, otherwise one disabled provider can stall every TV.
const batch = films?.prepare(
  'SELECT rowid,id,source,key,name,category,year,genre,poster,updated FROM film WHERE rowid>? ORDER BY rowid LIMIT 800',
);
export function tvIndex(cursor) {
  const sites = new Map([...mappings()].filter(([id]) => allowed('home', id)));
  const version = sourceVersion()?.revision || 0;
  const rows = batch?.all(cursor) || [];
  const items = [];
  for (const row of rows) {
    if (typeof row.key === 'string' && row.key.startsWith('p:')) row.key = row.key.slice(2);
    const direct = directItem(row, sites);
    if (!direct) continue;
    items.push([row.id, direct.site, direct.key, row.name, row.category, row.year || '',
      row.genre || '', direct.image, row.updated || 0]);
  }
  return { version, sites: [...sites.values()], items, cursor: rows.at(-1)?.rowid ?? cursor, more: rows.length === 800 };
}
