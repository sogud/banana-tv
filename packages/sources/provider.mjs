import { segmented } from '../player/segments.mjs';
import { readFileSync } from 'node:fs';
import { classify } from '../core/categories.mjs';
import { reuse } from '../core/reuse.mjs';

const auth = process.env.BANANA_PROVIDER_KEY
  ? readFileSync(process.env.BANANA_PROVIDER_KEY, 'utf8').trim()
  : '';
let chain = Promise.resolve(),
  queued = 0;
function busy() {
  return Object.assign(Error('Provider bridge busy'), { code: 'BRIDGE_BUSY' });
}
async function invoke(site, params) {
  if (!auth || queued >= 10) throw busy();
  const deadline = Date.now() + 26000;
  queued++;
  const task = chain.then(async () => {
    for (;;) {
      const left = deadline - Date.now();
      if (left < 1000) throw busy();
      const port = Number(process.env.BANANA_PROVIDER_PORT ?? 18862);
      const response = await fetch(`http://host.docker.internal:${port}/invoke`, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(left),
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Provider-Key': auth },
        body: JSON.stringify({ site, ...params }),
      }).catch((error) => {
        if (error.name !== 'TypeError') throw error;
        return null;
      });
      if (!response) {
        await new Promise((done) => setTimeout(done, 1200));
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 503) {
          await new Promise((done) => setTimeout(done, 800));
          continue;
        }
        throw Error('Provider unavailable');
      }
      return response.json();
    }
  });
  chain = task.catch(() => {}).finally(() => queued--);
  return task;
}
export function provider(source, pinned) {
  const { site } = source;
  return {
    async sections() {
      const data = await invoke(site, { op: 'sections' });
      return data.sections.map((t) => ({ ...t, category: classify(t.name) }));
    },
    section(section, page) {
      return invoke(site, { op: 'section', section, page });
    },
    async browse(q, page) {
      const data = await invoke(site, { op: 'browse', q, page });
      return {
        items: data.items.map((m) => ({
          ...m,
          year: String(m.year || '').match(/(?:19|20)\d{2}/)?.[0] || '',
          kind: 'video',
          category: classify(m.group) || '其他',
          genre: m.group,
          episodes: [],
          aggregate: 'cms',
        })),
        hasMore: data.hasMore,
      };
    },
    async episodes(id) {
      const data = await reuse(JSON.stringify(['provider', site, id]), 60000, () =>
        invoke(site, { op: 'detail', id }),
      );
      const out = new Map();
      data.lines.forEach((line, index) =>
        line.episodes.slice(0, 300).forEach((title, episode) => {
          const name = title || String(episode + 1);
          if (!out.has(name)) out.set(name, { name, lines: [] });
          out.get(name).lines.push({ name: line.name, line: index, episode });
        }),
      );
      if (!out.size) throw Error('Empty detail');
      return [...out.values()];
    },
    async stream(id, line) {
      const media = await invoke(site, { op: 'resolve', id, line: line.line, episode: line.episode });
      const headers = {};
      for (const [k, v] of Object.entries(media.header || {})) {
        if (/^(user-agent|referer|origin)$/i.test(k) && typeof v === 'string' && !/[\r\n]/.test(v))
          headers[k.toLowerCase()] = v;
      }
      if (media.manifest) return segmented(media.manifest, pinned, headers);
      const url = new URL(media.url);
      if (url.protocol !== 'https:' || url.username || url.password) throw Error('Unsupported transport');
      return {
        url: url.href,
        headers,
        hls: media.format === 'hls' || /\.m3u8($|\?)/i.test(url.href),
        fetchResource: (href, { method, signal, range }) =>
          pinned(href, { method, signal, headers: { ...headers, ...(range ? { range } : {}) } }),
      };
    },
  };
}
