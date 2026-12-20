import { reuse } from '../core/reuse.mjs';
// One isolated host per private library. Only image-bundled, checksummed scripts run.
import { readFile } from 'node:fs/promises';
const root = '/app/clients/web';
const hosts = new Map();

async function createHost(profile) {
  const { SourceHost, configureFakeIpAllowed } = await import(root + '/packages/source-host/dist/index.js');
  const { BrowserNetworkExecutor } = await import(root + '/apps/browser-worker/dist/network-executor.js');
  const asset = async (file) => JSON.parse(await readFile(root + '/assets/' + file + '.json', 'utf8'));
  configureFakeIpAllowed(process.env.BANANA_ALLOW_FAKE_IP === 'true');
  const host = new SourceHost(
    root + '/apps/source-runner/dist/index.js',
    (await asset('application')).pluginAppVersion,
    {
      runtimePath: root + '/assets/runtime/park_runtime.js',
      pluginDirectory: '/tmp/banana-' + profile,
      browserExecutor: new BrowserNetworkExecutor(),
      idleMs: 60000,
      maxSources: 6,
    },
  );
  const scripts = (await asset('source-index')).filter(
    ({ manifest: m }) => m.type === 'video' && m.category !== 'live' && m.capabilities?.videos,
  );
  await host.bootstrapBundled(scripts, root + '/assets/sources');
  return host;
}
export function park({ site, profiles: [profile] }) {
  async function runtime() {
    if (!hosts.has(profile))
      hosts.set(
        profile,
        createHost(profile).catch((error) => {
          hosts.delete(profile);
          throw error;
        }),
      );
    return hosts.get(profile);
  }
  async function call(method, params) {
    const host = await runtime();
    const record = host.registry.get(site);
    if (!record?.enabled) throw Error('Unavailable plugin');
    const { manifest, packagePath } = record;
    if (method === 'feed') params.key = manifest.defaultFeed ?? manifest.feeds?.[0]?.key;
    return host.invoke(manifest, packagePath, method, params, { timeoutMs: 12500 });
  }
  async function videos(id, chapterId) {
    const rows = await reuse(JSON.stringify(['variants', profile, site, id, chapterId]), 15000, () =>
      call('videos', { id, chapterId, episodeId: chapterId }),
    );
    const valid = rows
      .filter((row) => /^https?:\/\//i.test(row.url))
      .sort((a, b) => Number(!!b.preferred) - Number(!!a.preferred));
    if (!valid.length) throw Error('No native stream');
    return valid;
  }
  const label = (row, i) => String(row.label || row.quality || row.format || i + 1).slice(0, 80);
  return {
    async browse(keyword, page) {
      const result = keyword
        ? await call('search', { keyword, page, filters: {} })
        : await call('feed', { page, options: {} });
      const entries = Array.isArray(result)
        ? result
        : (result.items ?? result.sections?.flatMap((s) => s.items));
      return {
        hasMore: result.hasNext === true,
        items: entries
          .filter((row) => row?.id && row.title && !row.blocked && !row.previewOnly)
          .slice(0, 200)
          .map((row) => ({
            key: String(row.id),
            name: String(row.title),
            code: row.workCode,
            category: '视频',
            genre: Array.isArray(row.tags)
              ? row.tags
                  .filter((t) => typeof t === 'string')
                  .slice(0, 6)
                  .join(',')
              : '',
            year: String(row.year || '').match(/(?:19|20)\d{2}/)?.[0],
            updated: Date.parse(row.publishedAt || row.date) || 0,
            hits: Number(row.views) || 0,
            score: Number(row.rating) || 0,
            poster: typeof row.cover === 'string' ? row.cover : row.cover?.url,
            kind: 'video',
            group: site,
            episodes: [],
          })),
      };
    },
    async cover(url, signal) {
      return (await runtime()).fetchResource(site, url, { image: true, signal });
    },
    async episodes(id) {
      const detail = await call('detail', { id });
      if (detail.blocked || detail.previewOnly) throw Error('Unavailable');
      const chapters = detail.chapters ?? [{ id: detail.singleChapterId ?? '_', title: '正片' }];
      return chapters
        .filter((c) => c.id != null)
        .map((c) => ({ name: String(c.title || '') || '正片', lines: [{ chapter: c.id }] }));
    },
    async choices(id, chapter) {
      return (await videos(id, chapter)).map((row, i) => ({ chapter, name: label(row, i), variant: i }));
    },
    async stream(id, line) {
      const host = await runtime();
      const rows = await videos(id, line.chapter);
      const row =
        line.variant === undefined
          ? rows[0]
          : (rows.find((r, i) => i === line.variant && label(r, i) === line.name) ??
            rows.find((r, i) => label(r, i) === line.name));
      if (!row) throw Error('Variant expired');
      const mediaContext = host.mediaContext(site, row);
      return {
        url: row.url,
        hls: row.format === 'hls' || /\.m3u8($|\?)/i.test(row.url),
        fetchResource: (url, options) => host.fetchResource(site, url, { ...options, mediaContext }),
      };
    },
  };
}
