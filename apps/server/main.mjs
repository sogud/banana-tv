import { tvIndex, directItem } from './tv-index.mjs';
import { startMetadata } from './imdb.mjs';
import { showInfo, showPoster } from './tvmaze.mjs';
import { rating } from './ratings.mjs';
import {
  indexedTypes,
  invalidateCatalog,
  chartPage,
  directory,
  startSync,
  findAlternates,
} from './directory.mjs';
import { startCache, cache, reuse, revision } from './cache.mjs';
import { account, session, accessible } from './account.mjs';
import { manage, preferences, cacheLimit, prepareSource } from './management.mjs';
import { category, filters, filterItems, options, remember, sections } from './browse.mjs';
import { createServer } from 'node:http';
import { createServer as secureServer } from 'node:https';
import { readFile } from 'node:fs/promises';
import { profiles, poster, watchSources, sourceVersion, tvBundle } from '../../packages/sources/index.mjs';
import { api } from '../../packages/sdk/api.mjs';
import * as store from './store.mjs';
import { allowed, cards, detail, selected, observe, ranked } from './library.mjs';
import { openStream, serveStream, rendered } from './media.mjs';

const port = Number(process.env.BANANA_PORT || 18787);
const host = process.env.BANANA_HOST || '127.0.0.1';
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid BANANA_PORT');
watchSources(prepareSource, invalidateCatalog);
startMetadata();
startCache(cacheLimit());
startSync();
const assets = new Map();
for (const [path, file, type] of [
  ['/', '../web/index.html', 'text/html; charset=utf-8'],
  ['/app.webmanifest', '../web/app.webmanifest', 'application/manifest+json'],
  ['/pwa.mjs', '../web/pwa.mjs', 'text/javascript'],
  ['/sw.js', '../web/sw.js', 'text/javascript'],
  ['/local-player.mjs', '../web/local-player.mjs', 'text/javascript'],
  ['/offline.mjs', '../web/offline.mjs', 'text/javascript'],
  ['/offline.html', '../web/offline.html', 'text/html; charset=utf-8'],
  ...[180, 192, 512].map((n) => [`/icon-${n}.png`, `../web/icon-${n}.png`, 'image/png']),
  ['/management.mjs', '../web/management.mjs', 'text/javascript'],
  ['/client.mjs', '../web/client.mjs', 'text/javascript'],
  ['/page-fullscreen.mjs', '../web/page-fullscreen.mjs', 'text/javascript'],
  ['/page-fullscreen.css', '../web/page-fullscreen.css', 'text/css'],
  ['/style.css', '../web/style.css', 'text/css'],
  ['/types/routes.mjs', '../../packages/types/routes.mjs', 'text/javascript'],
  ['/shared/api.mjs', '../../packages/sdk/api.mjs', 'text/javascript'],
  ['/hls.js', '../../node_modules/hls.js/dist/hls.min.js', 'text/javascript'],
  ['/sample.jpg', poster, 'image/jpeg'],
])
  assets.set(path, { type, body: await readFile(new URL(file, import.meta.url)) });

function check(condition, status = 400) {
  if (!condition) throw Object.assign(Error('Invalid request'), { status });
}
async function jsonBody(req) {
  check(req.headers['content-type']?.split(';')[0] === 'application/json', 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    check((size += chunk.length) <= 4096, 413);
    chunks.push(chunk);
  }
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks));
  } catch {
    check(false);
  }
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value;
}
function present(item, profile, summary = false) {
  const source = allowed(profile, item.source);
  const state = store.state(profile, item.id);
  const metadata = profile === 'home' ? rating(item) : {};
  const poster = source.type === 'sample' ? '/sample.jpg' : undefined;
  return {
    id: item.id,
    name: item.name,
    kind: item.kind,
    category: category(item),
    year: item.year,
    area: item.area,
    genre: item.genre,
    ...metadata,
    verified: item.verified,
    quality: item.quality,
    hits: item.hits,
    published: item.updated,
    dynamic: source.type === 'park',
    group: item.group,
    credit: source.type === 'collection' ? item.group : undefined,
    source: item.count > 1 ? item.count + ' 个来源' : source.name,
    poster,
    hasCover:
      !!(metadata.series && showPoster(metadata.imdb)) ||
      (['park', 'cms', 'provider', 'collection'].includes(source.type) &&
        typeof item.poster === 'string' &&
        item.poster.startsWith('https://')),
    ...state,
    episodes: summary
      ? undefined
      : item.episodes.map((ep) => ({
          name: ep.name,
          lines: ep.lines.map((line, i) => line.name || String(i + 1)),
        })),
  };
}
// Keep a stable provider order and first page for each card during pagination.
const searches = new Map();
async function catalog(device, params) {
  const { profile } = device;
  let search, indexed;
  const filter = filters(params);
  const mode = params.get('view') || 'all';
  const q = (params.get('q') || '').trim();
  const page = Number(params.get('page') || 1);
  const id = params.get('source');
  check(
    q.length <= 120 &&
      Number.isInteger(page) &&
      page >= 1 &&
      page <=
        (profile === 'home' &&
        mode === 'all' &&
        filter.category !== '直播' &&
        (!id || indexedTypes.has(allowed(profile, id)?.type))
          ? 50000
          : 500),
  );
  if (q && page === 1 && mode === 'all') remember(profile, q);
  if (id) check(allowed(profile, id), 404);
  const failures = [];
  let items,
    hasMore = false;
  if (mode === 'recent' || mode === 'favorites') {
    items = store
      .history(profile, mode === 'favorites')
      .filter(
        (item) =>
          allowed(profile, item.source) &&
          (!id || item.source === id) &&
          item.name.toLowerCase().includes(q.toLowerCase()),
      )
      .slice((page - 1) * 100, page * 100 + 1);
    hasMore = items.length > 100;
    items = items.slice(0, 100);
  } else if (
    profile === 'home' &&
    filter.category !== '直播' &&
    (!id || indexedTypes.has(allowed(profile, id)?.type))
  ) {
    indexed = await directory(device, filter, q, page, id, failures);
    items = indexed.items;
    hasMore = indexed.hasMore;
    if (!q && !id && !Object.values(filter).some(Boolean) && page === 1 && !items.length) {
      const sample = ranked(profile).find((e) => e.source.type === 'sample')?.source;
      if (sample) items = store.save(sample.id, (await sample.browse('', 1)).items);
    }
  } else {
    let available = ranked(profile)
      .filter((entry) => entry.source.type !== 'park' || (q ? entry.check.search : entry.check.feed))
      .map((entry) => entry.source)
      .filter((source) => !id || source.id === id);
    if (filter.category)
      available = available.filter((s) =>
        filter.category === '直播'
          ? s.type === 'm3u'
          : s.type !== 'm3u' && (!s.category || s.category === filter.category),
      );
    const searchKey = JSON.stringify([profile, q, filter]);
    if (!id && available.length > 4) {
      search = searches.get(device.id);
      if (page === 1 || !search || search.q !== searchKey) {
        if (searches.size >= 256) searches.delete(searches.keys().next().value);
        search = { q: searchKey, available, first: new Map() };
        searches.set(device.id, search);
      }
      available = search.available.filter((source) => available.includes(source));
    }
    // A mixed library spans independent providers. Page by provider first, so the
    // home screen never fans out to every provider in a large installation.
    const grouped = available.length > 4;
    const batches = Math.ceil(available.length / 4) || 1;
    const offset = ((page - 1) % batches) * 4;
    const sources = grouped ? available.slice(offset, offset + 4) : available;
    const providerPage = grouped ? Math.floor((page - 1) / batches) + 1 : page;
    hasMore = grouped && (offset + 4 < available.length || search.more === true);
    if (search && offset === 0) search.more = false;
    const results = await Promise.allSettled(
      sources.map(async (source) => {
        const memo = JSON.stringify(['feed', profile, source.id, q, providerPage, filter.category]);
        const pageData = await reuse(
          memo,
          source.type === 'm3u' ? 10000 : 60000,
          async () => {
            const result = await observe(source, () => source.browse(q, providerPage, filter.category));
            if (source.category) for (const item of result.items) item.category = source.category;
            const items = store.save(source.id, result.items);
            return { items, hasMore: result.hasMore };
          },
          source.type === 'cms' && !q && !filter.category && providerPage === 1 ? 240000 : 0,
        );
        if (pageData.hasMore) {
          hasMore = true;
          if (search) search.more = true;
        }
        return pageData.items;
      }),
    );
    items = results.flatMap((result, i) => {
      if (result.status === 'fulfilled') return result.value;
      failures.push(sources[i].name);
      return [];
    });
  }
  items = items.filter((item) => allowed(profile, item.source));
  if (!indexed) items = items.map((item) => ({ ...item, ...rating(item) }));
  const facets = indexed?.facets ?? options(items);
  const savedList = mode === 'recent' || mode === 'favorites';
  const unique = cards(profile, indexed ? items : filterItems(items, filter), savedList).filter((item) => {
    if (!search) return true;
    const first = search.first.get(item.id);
    if (first && first < page) return false;
    search.first.set(item.id, page);
    return true;
  });
  const results = unique.map((item) => present(item, profile, true));
  const shelves = [];
  if (mode === 'all' && !q && !id && page === 1 && !Object.values(filter).some(Boolean)) {
    const recent = store
      .history(profile, false)
      .filter((i) => allowed(profile, i.source))
      .slice(0, 10)
      .map((i) => present(i, profile, true));
    if (recent.length) shelves.push({ title: '继续观看', items: recent });
    const latest = results.filter((i) => i.published).sort((a, b) => b.published - a.published);
    if (latest.length) shelves.push({ title: '最近更新', items: latest.slice(0, 10) });
    const hot = results.filter((i) => i.hits).sort((a, b) => b.hits - a.hits);
    if (hot.length) shelves.push({ title: '热门推荐', items: hot.slice(0, 10) });
    for (const c of [...new Set(results.map((i) => i.category))]) {
      const subset = results.filter((i) => i.category === c);
      if (subset.length >= 3) shelves.push({ title: c, items: subset.slice(0, 10) });
    }
  }
  return {
    profile,
    facets,
    shelves,
    items: results,
    failures,
    hasMore,
    total: indexed?.total,
    pending: indexed?.pending,
  };
}

async function handle(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' blob:; media-src 'self' blob: https: http:; connect-src 'self' https:; worker-src blob: 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  );
  const { pathname: path, searchParams: params } = new URL(req.url, 'http://localhost');
  const post = req.method === 'POST';
  check(post || req.method === 'GET' || req.method === 'HEAD', 405);
  if (req.headers.origin)
    check(
      URL.parse(req.headers.origin)?.origin ===
        (req.socket.encrypted ? 'https://' : 'http://') + req.headers.host,
      403,
    );
  if (!post && assets.has(path)) {
    const { body, type } = assets.get(path);
    if (path === '/offline.html')
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'self'; media-src blob: https:; connect-src 'self' https:; worker-src 'self' blob:; img-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      );
    return res.writeHead(200, { 'Content-Type': type }).end(body);
  }
  if (!post && path.startsWith('/stream/')) return serveStream(req, res, path);
  const send = (value) =>
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
  check(Object.values(api).includes(path), 404);
  if (path === api.health && !post) return send({ status: 'ok' });
  const body = post ? await jsonBody(req) : {};
  const token = /^Bearer ([\w-]+)$/.exec(req.headers.authorization || '')?.[1] || '';
  const action = path === api.pair ? 'pair' : path === api.logout ? 'logout' : body.action;
  const device = session(
    token,
    [api.account, api.logout, api.pair].includes(path) ? null : req.headers['x-space'],
  );
  if (post && [api.account, api.logout, api.pair].includes(path))
    return send(await account(action, body, device));
  check(device && profiles.includes(device.profile), 401);
  const { profile } = device;
  if (path === api.tvIndex && !post) {
    const cursor = Number(params.get('after') || 0);
    check(profile === 'home', 403);
    check(Number.isSafeInteger(cursor) && cursor >= 0);
    return send(tvIndex(cursor));
  }
  if (path === api.sourceBundle && !post) {
    check(profile === 'home' && tvBundle(), 404);
    return send(tvBundle());
  }
  if (path === api.rendered && post) {
    const accepted = rendered(device, body);
    if (accepted) invalidateCatalog();
    return send({ accepted });
  }
  if (path === api.admin && post) {
    if (body.action === 'add' && body.password)
      check(req.socket.encrypted || /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(req.headers.host), 426);
    const data = await manage(device, body);
    if (body.action && body.action !== 'preview') invalidateCatalog();
    check(store.active(device.id), 401);
    check(accessible(device), 423);
    return send(data);
  }
  if (path === api.clear && post) {
    store.db.prepare('DELETE FROM queries WHERE profile=?').run(profile);
    return send({ cleared: true });
  }
  if (path === api.sources && !post) {
    const entries = ranked(profile, true).map(({ source: { id, name, type, loginUrl }, health, check }) => ({
      id,
      name,
      type,
      loginUrl,
      health,
      check,
    }));
    return send({
      profile,
      sourceVersion: sourceVersion(),
      admin: device.admin,
      preferences: preferences(),
      history: remember(profile, ''),
      categories:
        profile === 'home' ? sections : [...new Set(ranked(profile).map((r) => r.source.category || '视频'))],
      sources: entries.filter((s) => !s.health.retry && allowed(profile, s.id)),
      hidden: entries.filter((s) => s.health.retry || !allowed(profile, s.id)),
    });
  }
  if (path === api.charts && !post) {
    check(profile === 'home', 403);
    return send(chartPage(params));
  }
  if (path === api.catalog && !post) {
    const value = await catalog(device, params);
    check(accessible(device), 423);
    if (params.get('tv') === '1' && profile === 'home') {
      for (const card of value.items) {
        const item = store.title(card.id);
        if (item && allowed(profile, item.source)) card.direct = directItem(item);
      }
    }
    return send(value);
  }
  check(post && [api.show, api.cover, api.detail, api.play, api.progress, api.favorite].includes(path), 405);
  check(typeof body.id === 'string');
  const item = store.title(body.id);
  const source = item && allowed(profile, item.source);
  check(source, 404);
  if (path === api.show) {
    const info = rating(item);
    check(profile === 'home' && info.series, 404);
    const data = await showInfo(info.imdb);
    check(store.active(device.id) && allowed(profile, item.source), 403);
    return send(data);
  }
  if (path === api.cover) {
    if (profile === 'home' && !item.poster?.startsWith('https://')) {
      const info = rating(item);
      if (info.series) item.poster = showPoster(info.imdb);
    }
    check(
      ['park', 'cms', 'provider', 'collection'].includes(source.type) &&
        typeof item.poster === 'string' &&
        item.poster.startsWith('https://'),
      404,
    );
    const key = store.digest(JSON.stringify(['cover', profile, source.id, item.poster]));
    const epoch = revision();
    const cover = await reuse(key, 0, async () => {
      const hit = await cache('get', key);
      if (hit) return hit;
      const signal = AbortSignal.timeout(8000);
      let upstream;
      if (source.type === 'park') upstream = await source.adapter.cover(item.poster, signal);
      else {
        const { fetchPinnedResource, configureFakeIpAllowed } =
          await import('/app/clients/web/packages/source-host/dist/index.js');
        configureFakeIpAllowed(process.env.BANANA_ALLOW_FAKE_IP === 'true');
        upstream = await fetchPinnedResource(item.poster, undefined, { signal, followRedirects: false });
      }
      const type = upstream.headers.get('content-type')?.split(';')[0];
      if (!upstream.ok || !['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(type)) {
        await upstream.body?.cancel();
        check(false, 404);
      }
      const chunks = [];
      let size = 0;
      for await (const part of upstream.body) {
        check((size += part.length) <= 3 * 1024 * 1024, 413);
        chunks.push(part);
      }
      const data = Buffer.concat(chunks);
      if (epoch === revision()) void cache('put', key, { data, type, ttl: 86400000 });
      return { type, data };
    });
    check(store.active(device.id) && accessible(device) && allowed(profile, item.source), 403);
    return res.writeHead(200, { 'Content-Type': cover.type }).end(cover.data);
  }
  if (path === api.detail) {
    const episode = body.episode ?? store.state(profile, item.id).episode;
    check(Number.isInteger(episode) && episode >= 0);
    if (source.type === 'cms') await findAlternates(profile, item);
    const result = await detail(device, item, episode);
    check(accessible(device), 423);
    return send(present(result, profile));
  }
  if (path === api.favorite) {
    check(typeof body.enabled === 'boolean');
    store.favorite(profile, item.id, body.enabled);
  } else {
    const chosen = selected(device, item.id);
    // A local TV never opens a proxy session. Validate its edition against
    // the signed direct catalog instead of requiring a prior server play.
    const direct = path === api.progress && body.direct === true && profile === 'home' && directItem(item);
    check(Number.isInteger(body.episode) && body.episode >= 0 &&
      (direct ? body.episode < 10000 : (chosen ?? item).episodes[body.episode]));
    if (path === api.play) {
      check(chosen, 409);
      const choice = chosen.episodes[body.episode].lines[body.line ?? 0];
      check(Number.isInteger(body.line ?? 0) && choice);
      check(allowed(profile, choice.source.id), 404);
      const start = Date.now();
      try {
        return send(await openStream(device, choice.source, choice.row, choice.line));
      } catch (error) {
        if (!['BRIDGE_BUSY', 'LOGIN_REQUIRED', 'VERIFICATION_REQUIRED'].includes(error.code))
          store.record(choice.source.id, false, Date.now() - start, true);
        throw error;
      }
    }
    check(item.kind !== 'live' && Number.isFinite(body.seconds) && body.seconds >= 0 && body.seconds < 1e8);
    const now = Date.now();
    const playedAt = direct && Number.isSafeInteger(body.playedAt) && body.playedAt > 0
      ? Math.min(now, body.playedAt) : now;
    if (playedAt >= store.state(profile, item.id).updated)
      store.progress(profile, item.id, body.episode, body.seconds, playedAt);
  }
  send(store.state(profile, item.id));
}
const handler = (req, res) =>
  handle(req, res).catch((error) => {
    if (res.headersSent) return res.destroy();
    const status =
      Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : 502;
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: status }));
  });
const { BANANA_TLS_CERT: cert, BANANA_TLS_KEY: key } = process.env;
if (cert || key) {
  if (!cert || !key) throw Error('Both TLS files are required');
  const tlsPort = Number(process.env.BANANA_TLS_PORT || 18788);
  if (!Number.isInteger(tlsPort) || tlsPort < 1 || tlsPort > 65535 || tlsPort === port)
    throw Error('Invalid TLS port');
  secureServer(
    { cert: await readFile(cert), key: await readFile(key), minVersion: 'TLSv1.2' },
    handler,
  ).listen(tlsPort, host);
}
createServer(handler).listen(port, host, () => console.log('Banana Server listening on port', port));
