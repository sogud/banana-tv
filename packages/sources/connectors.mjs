import { SaxesParser } from 'saxes';
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const libraries = ['webdav', 'openlist', 'jellyfin'];
const local = new Set(
  (process.env.BANANA_LIBRARY_ORIGINS || '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean),
);
export function libraryURL(type, url) {
  if (
    !url ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !['https:', 'http:'].includes(url.protocol) ||
    (!local.has(url.origin) && (url.protocol !== 'https:' || url.port))
  )
    return;
  if (type === 'openlist' && url.pathname === '/') url.pathname = '/dav/';
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url;
}
function key(create) {
  const path = join(
    process.env.BANANA_DB ? dirname(process.env.BANANA_DB) : import.meta.dirname,
    'library.key',
  );
  try {
    return readFileSync(path);
  } catch (e) {
    if (!create || e.code !== 'ENOENT') throw e;
    const secret = randomBytes(32);
    writeFileSync(path, secret, { flag: 'wx', mode: 0o600 });
    return secret;
  }
}
export function seal(config, user, password) {
  if (!password) return;
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', key(true), iv);
  cipher.setAAD(Buffer.from(config.id + config.url));
  const value = JSON.stringify([user, password]);
  return Buffer.concat([iv, cipher.update(value), cipher.final(), cipher.getAuthTag()]).toString('base64');
}
function auth(source) {
  if (!source.credential) return {};
  const data = Buffer.from(source.credential, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key(false), data.subarray(0, 12));
  decipher.setAAD(Buffer.from(source.id + source.url));
  decipher.setAuthTag(data.subarray(-16));
  const [user, password] = JSON.parse(
    Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]),
  );
  return {
    authorization:
      source.type === 'jellyfin'
        ? 'MediaBrowser Token="' + password + '"'
        : 'Basic ' + Buffer.from(user + ':' + password).toString('base64'),
  };
}
function entries(xml) {
  const rows = [],
    parser = new SaxesParser({ xmlns: true });
  let row,
    reading = false;
  parser.on('doctype', () => {
    throw Error('Invalid XML');
  });
  parser.on('opentag', (t) => {
    if (t.local === 'response') row = { href: '' };
    if (!row) return;
    if (t.local === 'href') reading = true;
    if (t.local === 'collection') row.folder = true;
  });
  parser.on('text', (s) => {
    if (reading && row) row.href += s;
  });
  parser.on('closetag', (t) => {
    if (t.local === 'href') reading = false;
    if (t.local === 'response' && row) {
      rows.push(row);
      row = null;
    }
  });
  parser.write(xml).close();
  return rows;
}
function video(url, name, category = '电影', year) {
  return {
    key: url.pathname,
    name,
    year,
    kind: 'video',
    category,
    aggregate: 'cms',
    episodes: [{ name: '正片', lines: [{ url: url.href }] }],
  };
}
export function connector(source, pinned, readText) {
  const root = new URL(source.url),
    jelly = source.type === 'jellyfin';
  function within(u) {
    return (
      u?.origin === root.origin &&
      !u.username &&
      !u.password &&
      u.pathname.startsWith(root.pathname) &&
      !/%2f|%5c|%25/i.test(u.pathname)
    );
  }
  async function request(url, options) {
    if (!libraryURL(source.type, new URL(root)) || !within(url)) throw Error('Library not enabled');
    const opts = { ...options, headers: { ...options.headers, ...auth(source) }, redirect: 'error' };
    const res = await (local.has(root.origin) ? fetch(url, opts) : pinned(url.href, opts));
    if (!res.ok) {
      await res.body?.cancel();
      throw Error('Library unavailable');
    }
    return res;
  }
  let snapshot, loading;
  async function listDav(signal) {
    const queue = [root],
      seen = new Set([root.href]),
      items = [];
    for (let n = 0; queue.length && n < 12 && items.length < 1000; n++) {
      const base = queue.shift();
      const response = await request(base, { method: 'PROPFIND', signal, headers: { depth: '1' } });
      for (const { href, folder } of entries(await readText(response, 2 * 1024 * 1024))) {
        const u = URL.parse(href.trim(), base);
        if (!within(u) || u.search || u.hash || !u.pathname.startsWith(base.pathname)) continue;
        if (folder && !u.pathname.endsWith('/')) u.pathname += '/';
        if (seen.has(u.href)) continue;
        seen.add(u.href);
        if (folder) {
          if (queue.length < 12) queue.push(u);
          continue;
        }
        if (!/\.(mp4|m4v|webm)$/i.test(u.pathname)) continue;
        try {
          items.push(video(u, decodeURIComponent(u.pathname.split('/').pop()).replace(/\.\w+$/, '')));
        } catch {
          continue;
        }
        if (items.length >= 1000) break;
      }
    }
    return { items, until: Date.now() + 300000 };
  }
  return {
    async browse(q = '', page = 1) {
      const offset = (page - 1) * 50,
        signal = AbortSignal.timeout(15000);
      if (jelly) {
        const url = new URL('Items', root);
        url.search = new URLSearchParams({
          Recursive: 'true',
          IncludeItemTypes: 'Movie,Episode',
          StartIndex: offset,
          Limit: 50,
          SortBy: 'SortName',
          ...(q ? { SearchTerm: q } : {}),
        });
        const data = JSON.parse(await readText(await request(url, { signal }), 2 * 1024 * 1024));
        const items = data.Items.filter((x) => /^[\da-f-]{16,40}$/i.test(x.Id) && x.Name).map((x) =>
          video(
            new URL('Videos/' + x.Id + '/stream?Static=true', root),
            x.Type === 'Episode'
              ? [
                  x.SeriesName,
                  x.ParentIndexNumber && 'S' + x.ParentIndexNumber,
                  x.IndexNumber && 'E' + x.IndexNumber,
                  x.Name,
                ]
                  .filter(Boolean)
                  .join(' ')
              : x.Name,
            x.Type === 'Episode' ? '剧集' : '电影',
            x.ProductionYear && String(x.ProductionYear),
          ),
        );
        return { items, hasMore: offset + 50 < data.TotalRecordCount };
      }
      if (!snapshot || snapshot.until < Date.now()) {
        loading ??= listDav(signal).finally(() => {
          loading = null;
        });
        snapshot = await loading;
      }
      const rows = snapshot.items.filter((i) => i.name.toLowerCase().includes(q.toLowerCase()));
      return { items: rows.slice(offset, offset + 50), hasMore: rows.length > offset + 50 };
    },
    stream(key, line) {
      const url = new URL(line.url);
      if (url.pathname !== key || !within(url)) throw Error('Invalid media path');
      return {
        url: url.href,
        fetchResource(href, { method, range, signal }) {
          if (href !== url.href) throw Error('Unexpected resource');
          return request(url, { method, signal, headers: range ? { range } : {} });
        },
      };
    },
  };
}
