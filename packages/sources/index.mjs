import { readBundle, atomic } from './bundle.mjs';
import { clearRecent } from '../core/reuse.mjs';
import { collections } from './collections.mjs';
import { libraries, connector } from './connectors.mjs';
import { provider } from './provider.mjs';
import { classify, taxonomy } from '../core/categories.mjs';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { load as m3u } from '../../desktop/m3u.js';
import { load as cms } from '../../desktop/cms.js';
import { park } from './park.mjs';

const incoming = process.env.BANANA_BUNDLE;
const cached = process.env.BANANA_BUNDLE_STATE;
const local = new URL('../../apps/server/sources.json', import.meta.url);
const baseline = JSON.parse(
  readFileSync(
    process.env.BANANA_CONFIG ||
      (existsSync(local) ? local : new URL('../../apps/server/sources.example.json', import.meta.url)),
  ),
);
export const profiles = baseline.profiles;
let active;
export const sourceVersion = () => (active ? { version: active.version, revision: active.revision } : null);
export const tvBundle = () => active?.tv;
const bundled = '/app/clients/web/assets/source-index.json';
const manifests = new Map(
  existsSync(bundled) ? JSON.parse(readFileSync(bundled, 'utf8')).map((r) => [r.source, r.manifest]) : [],
);
let sources = new Map();
export function allowed(profile, id) {
  const source = sources.get(id);
  return source?.profiles.includes(profile) && !source.disabled ? source : undefined;
}
export const listSources = (profile) => [...sources.values()].filter((s) => allowed(profile, s.id));
export const sample = new URL('../../apps/tv/src/main/res/raw/mountain_loop.mp4', import.meta.url);
export const poster = new URL(
  '../../apps/tv/src/main/res/drawable-nodpi/mountain_poster.jpg',
  import.meta.url,
);

export async function readText(response, limit = 8 * 1024 * 1024) {
  if (!response.ok) throw Error('Source unavailable');
  const buffers = [];
  let size = 0;
  for await (const part of response.body) {
    if ((size += part.length) > limit) throw Error('Response too large');
    buffers.push(part);
  }
  return Buffer.concat(buffers).toString();
}
function normalize(item, base) {
  const episodes = item.episodes || [{ name: item.name, lines: item.lines || [{ url: item.url }] }];
  for (const ep of episodes) for (const line of ep.lines) line.url = new URL(line.url, base).href;
  return {
    name: item.name,
    kind: item.kind,
    group: item.group || '',
    episodes,
    key: item.key ?? [item.group, item.name, new URL(item.url, base).pathname],
    poster: item.poster,
    year: item.year,
    ...item.metadata,
  };
}
// GitHub release downloads issue a new signed asset URL for each request.
export async function pinned(url, options = {}) {
  const { fetchPinnedResource, configureFakeIpAllowed } =
    await import('/app/clients/web/packages/source-host/dist/index.js');
  configureFakeIpAllowed(process.env.BANANA_ALLOW_FAKE_IP === 'true');
  return fetchPinnedResource(url, undefined, { ...options, followRedirects: false });
}
// Media publishers can hand off to a CDN. Revalidate each hop, never forward
// origin-specific headers across hosts, and leave subscriptions and credentials out.
export async function publicMedia(href, options = {}) {
  let current = new URL(href);
  for (let hop = 0; hop <= 3; hop++) {
    const res = await pinned(current.href, options);
    if (![301, 302, 303, 307, 308].includes(res.status)) return res;
    const location = res.headers.get('location');
    await res.body?.cancel();
    const next = location && URL.parse(location, current);
    if (!next || next.protocol !== 'https:' || next.port || next.username || next.password)
      throw Error('Invalid media redirect');
    if (current.origin !== next.origin)
      options = {
        ...options,
        allowPort: false,
        headers: options.headers?.range ? { range: options.headers.range } : {},
      };
    current = next;
  }
  throw Error('Too many redirects');
}
async function subscription(endpoint, custom) {
  if (custom) return readText(await pinned(endpoint.href, { signal: AbortSignal.timeout(12000) }));
  const signal = AbortSignal.timeout(12000);
  let response = await fetch(endpoint, { signal, redirect: 'manual' });
  if (response.status === 302 && endpoint.origin === 'https://github.com') {
    const target = new URL(response.headers.get('location'), endpoint);
    if (target.origin === 'https://release-assets.githubusercontent.com') {
      await response.body?.cancel();
      response = await fetch(target, { signal, redirect: 'error' });
    }
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw Error('HTTP ' + response.status);
  }
  return readText(response);
}
export function subscriptions() {
  return [...sources.values()].filter((s) => ['cms', 'm3u'].includes(s.type));
}
async function browse(source, query, page, inspect = false, category = '', params) {
  const { type, name, url } = source;
  if (source.connector) return source.connector.browse(query, page);
  if (source.adapter) return source.adapter.browse(query, page);
  let items;
  if (type === 'sample') {
    items = [
      {
        key: 'spring',
        name: 'Spring · 山谷',
        kind: 'video',
        group: 'Blender Foundation · CC BY 4.0 · 静音剪辑',
        url: 'file:sample',
      },
    ];
  } else if (type === 'direct') {
    items = [{ key: 'direct', name, kind: 'video', url }];
  } else {
    const endpoint = new URL(url);
    if (type === 'cms') {
      if (category && !query) {
        const classes = await source.taxonomy();
        const selected = classes.get(String(category));
        if (selected) endpoint.searchParams.set('t', selected.id);
      }
      endpoint.searchParams.set('ac', 'detail');
      endpoint.searchParams.set('pg', String(page));
      if (query) endpoint.searchParams.set('wd', query);
      for (const [k, v] of Object.entries(params || {})) endpoint.searchParams.set(k, String(v));
    }
    const body = await subscription(endpoint, source.custom || source.migratedFrom);
    if (type === 'cms') {
      const payload = JSON.parse(body.replace(/^\uFEFF/, ''));
      if (!Array.isArray(payload.list) && Number(payload.total) === 0 && Number(payload.code) === 1)
        payload.list = [];
      if (!Array.isArray(payload.list) || Number(payload.code) === 0) throw Error('Invalid CMS response');
      const movies = payload.list.slice(0, 200).flatMap((movie) => {
        const { items } = cms({ body: JSON.stringify({ list: [movie] }) });
        return (items || []).map((item) =>
          normalize(
            {
              ...item,
              year: String(movie.vod_year || '').match(/(?:19|20)\d{2}/)?.[0],
              metadata: {
                category:
                  source.tree?.get(String(movie.type_id))?.category ||
                  classify(movie.type_name) ||
                  classify(movie.type_name_1) ||
                  '其他',
                genre: [movie.type_name, movie.vod_class].filter(Boolean).join(','),
                area: movie.vod_area,
                score: Number(movie.vod_score) || 0,
                doubanId: Number(movie.vod_douban_id) > 0 ? String(movie.vod_douban_id) : undefined,
                hits: Number(movie.vod_hits) || 0,
                updated:
                  Date.parse(
                    String(movie.vod_time || '').replace(
                      /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)$/,
                      '$1T$2+08:00',
                    ),
                  ) || 0,
                quality: String(movie.vod_remarks || '')
                  .match(/4k|1080p|720p/i)?.[0]
                  .toUpperCase(),
              },
              key: movie.vod_id ?? item.name,
            },
            url,
          ),
        );
      });
      return {
        items: movies,
        hasMore: page < Number(payload.pagecount),
        page: Number(payload.page),
        pages: Number(payload.pagecount),
        total: Number(payload.total),
        raw: payload.list.length,
        first: payload.list[0]?.vod_id,
      };
    }
    const result = m3u({ body });
    if (result.error) throw Error('Invalid subscription');
    items = (result.items || []).filter((item) => {
      const u = URL.parse(item.url, url);
      return u && ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password;
    });
  }
  const entries = items.map((item) => normalize(item, url));
  if (inspect) return { items: entries };
  const matches = entries.filter((item) => item.name.toLowerCase().includes(query.toLowerCase()));
  return { items: matches.slice((page - 1) * 100, page * 100), hasMore: matches.length > page * 100 };
}

if (!Array.isArray(profiles) || !profiles.length || profiles.some((p) => !/^[-\w]{1,40}$/.test(p)))
  throw Error('Invalid profiles');
export const allSources = () => [...sources.values()];
export const forget = (s) => sources.delete(s.id);

if (profiles.includes('home'))
  for (const source of collections) {
    if (source.type === 'cms') {
      source.catalogPage = (page, params) =>
        browse(source, '', page, false, '', { ...params, pagesize: 100 });
      source.byId = async (key) => {
        const data = await browse(source, '', 1, false, '', { ids: key });
        const item = data.items.find((r) => String(r.key) === String(key));
        if (!item) throw Error('Unavailable edition');
        return { ...item, aggregate: 'cms' };
      };
    }
    source.inspect = () => source.browse();
    sources.set(source.id, source);
  }
let bundledIds = new Set();
function install(config, providers, release, prepare) {
  if (JSON.stringify(config.profiles) !== JSON.stringify(profiles) || !config.sources.length)
    throw Error('Incompatible profiles');
  const next = new Map([...sources].filter(([id]) => !bundledIds.has(id)));
  const ids = new Set();
  for (const source of [
    ...config.sources,
    ...providers.map((p) => ({ ...p, type: 'provider', profiles: ['home'] })),
  ]) {
    const old = sources.get(source.id);
    if (old && (old.type !== source.type || JSON.stringify(old.profiles) !== JSON.stringify(source.profiles)))
      throw Error('Incompatible source identity');
    register(source, next);
    ids.add(source.id);
    prepare?.(source);
  }
  if (release && cached && release.save) atomic(cached, JSON.stringify(release.envelope));
  sources = next;
  bundledIds = ids;
  active = release?.data;
  clearRecent();
}
let observed;
function update(path, prepare, persist) {
  try {
    const ts = statSync(path).mtimeMs;
    if (persist && ts === observed) return false;
    const release = readBundle(path);
    if (active && release.data.revision <= active.revision) {
      if (persist) observed = ts;
      return false;
    }
    const { config, providers } = release.data;
    install(config, providers, { ...release, save: persist }, prepare);
    if (persist) observed = ts;
    return true;
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Source update rejected, retaining prior catalog');
    return false;
  }
}
if (cached) update(cached, null, false);
if (incoming && !active) update(incoming, null, false);
if (!active)
  install(
    baseline,
    process.env.BANANA_PROVIDERS ? JSON.parse(readFileSync(process.env.BANANA_PROVIDERS)) : [],
  );
export function watchSources(prepare, changed) {
  if (!incoming) return;
  if (active && cached && !existsSync(cached)) {
    const initial = readBundle(incoming);
    if (initial.data.revision === active.revision) atomic(cached, JSON.stringify(initial.envelope));
  }
  const refresh = () => {
    if (update(incoming, prepare, true)) {
      changed();
      console.log('Source bundle activated', active.revision);
    }
  };
  refresh();
  setInterval(refresh, 60000).unref();
}
export function register(source, target = sources) {
  if (
    typeof source.id !== 'string' ||
    !/^[-\w]{1,48}$/.test(source.id) ||
    target.has(source.id) ||
    !source.name ||
    ![...libraries, 'sample', 'm3u', 'cms', 'direct', 'park', 'provider'].includes(source.type) ||
    !Array.isArray(source.profiles) ||
    !source.profiles.length ||
    !source.profiles.every((p) => profiles.includes(p))
  )
    throw Error('Invalid source configuration');
  if (libraries.includes(source.type)) source.connector = connector(source, pinned, readText);
  if (source.type === 'provider') {
    if (!source.site || source.profiles.length !== 1 || source.profiles[0] !== 'home')
      throw Error('Invalid provider');
    source.adapter = provider(source, publicMedia);
  }
  if (!['sample', 'park', 'provider'].includes(source.type)) {
    const url = new URL(source.url);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      throw Error('Invalid origin');
    source.origins = new Set([url.origin, ...(source.mediaOrigins || []).map((v) => new URL(v).origin)]);
  }
  if (source.type === 'park') {
    if (!source.site || source.profiles.length !== 1 || source.profiles.includes('home'))
      throw Error('Park requires a dedicated private profile');
    // Older synced configurations included the engine brand in site labels.
    source.name = source.name.replace(/^(?:Hentai\s+)?Park\s*[·:：-]\s*/i, '') || source.site;
    source.category =
      {
        adult: '综合',
        aiDrama: '短剧',
        anime: '动漫',
        asmr: 'ASMR',
        jav: '影视',
        recording: '录播',
        shortvideo: '短视频',
      }[manifests.get(source.site)?.category] || '其他';
    const login = URL.parse(manifests.get(source.site)?.account?.loginUrl);
    if (login?.protocol === 'https:' && !login.username && !login.password && !login.search && !login.hash)
      source.loginUrl = login.href;
    source.adapter = park(source);
  }
  if (source.type === 'cms')
    source.taxonomy = async () => {
      if (source.tree && source.until > Date.now()) return source.tree;
      if (!source.loading) {
        const lookup = new URL(source.url);
        lookup.searchParams.set('ac', 'list');
        source.loading = subscription(lookup, source.custom || source.migratedFrom)
          .then((body) => {
            const tree = taxonomy(JSON.parse(body.replace(/^\uFEFF/, '')).class);
            source.tree = tree;
            source.until = Date.now() + (tree.size ? 21600000 : 300000);
            return tree;
          })
          .finally(() => {
            source.loading = null;
          });
      }
      return source.loading;
    };
  source.browse = async (q, page, category) => {
    const result = await browse(source, q, page, false, category);
    if (['cms', 'park'].includes(source.type)) for (const item of result.items) item.aggregate = source.type;
    return result;
  };
  if (source.type === 'cms') {
    source.catalogPage = (page, params) => browse(source, '', page, false, '', { ...params, pagesize: 100 });
    source.byId = async (key) => {
      const data = await browse(source, '', 1, false, '', { ids: key });
      const item = data.items.find((r) => String(r.key) === String(key));
      if (!item) throw Error('Unavailable edition');
      return { ...item, aggregate: 'cms' };
    };
  }
  source.inspect = () => browse(source, '', 1, true);
  target.set(source.id, source);
  return source;
}
