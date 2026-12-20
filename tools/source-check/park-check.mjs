// Operational probe. Never write titles, URLs, headers or media to the report.
import { listSources, profiles } from '../../packages/sources/index.mjs';
import { decodeFrame } from '../../apps/server/media.mjs';
import { pathToFileURL } from 'node:url';

function failure(e) {
  const code = String(e.code ?? e.name);
  return /^(?:[A-Z0-9_]{2,30}|TimeoutError|AbortError)$/.test(code) ? code : 'ERROR';
}
export async function probe(source) {
  const result = {
    id: source.id,
    site: source.site,
    feed: false,
    search: false,
    play: false,
    checked: Date.now(),
  };
  async function browse(q) {
    const key = q ? 'search' : 'feed';
    try {
      const { items } = await source.browse(q, 1);
      result[key] = items.length > 0;
      result[key + 'Status'] = items.length ? 'OK' : 'EMPTY';
      return items;
    } catch (e) {
      result[key + 'Status'] = failure(e);
      return [];
    }
  }
  const feed = await browse('');
  const word = feed[0]?.name.normalize('NFKC').match(/[a-z]{2,10}-\d{3,6}|[\p{L}]{2,10}/iu)?.[0];
  let matches = await browse(word || 'love');
  if (
    !matches.length &&
    !['UNSUPPORTED', 'LOGIN_REQUIRED', 'VERIFICATION_REQUIRED', 'CLOUDFLARE'].includes(result.searchStatus)
  )
    matches = await browse(word === 'love' ? 'video' : 'love');
  const candidates = [
    ...new Map([...matches.slice(0, 1), ...feed, ...matches].map((r) => [r.key, r])).values(),
  ];
  for (const item of candidates.slice(0, 2)) {
    try {
      result.stage = 'detail';
      const episodes = await source.adapter.episodes(item.key);
      const line = episodes[0].lines[0];
      result.stage = 'videos';
      const options = await source.adapter.choices(item.key, line.chapter);
      const stream = await source.adapter.stream(item.key, options[0]);
      result.stage = 'media';
      await decodeFrame(source, stream);
      result.decoded = true;
      result.playStatus = stream.hls ? 'HLS' : 'VIDEO';
      result.play = true;
      result.fromSearch = matches.some((r) => r.key === item.key);
      break;
    } catch (e) {
      result.playStatus = failure(e);
    }
  }
  result.ms = Date.now() - result.checked;
  return result;
}
export async function verify(source) {
  const first = await probe(source);
  if (first.play && first.search && first.feed) return first;
  if (first.feedStatus === 'LOGIN_REQUIRED' && first.searchStatus === 'LOGIN_REQUIRED') return first;
  const second = await probe(source);
  return {
    ...(second.play || !first.stage ? second : first),
    attempts: 2,
    search: first.search || second.search,
    feed: first.feed || second.feed,
    searchStatus: first.search ? 'OK' : second.searchStatus,
    feedStatus: first.feed ? 'OK' : second.feedStatus,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sites = process.argv.slice(2);
  const queue = profiles
    .flatMap(listSources)
    .filter((s) => s.type === 'park' && (!sites.length || sites.includes(s.site)));
  if (sites[0] === '--import') {
    const { saveCheck } = await import('../../apps/server/store.mjs');
    const { readFileSync } = await import('node:fs');
    const entries = readFileSync(0, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const configured = profiles.flatMap(listSources).filter((s) => s.type === 'park');
    if (
      entries.length !== configured.length ||
      !configured.every((s) =>
        entries.some(
          (r) =>
            r.id === s.id &&
            r.site === s.site &&
            (!r.play || r.decoded === true) &&
            typeof r.search === 'boolean' &&
            typeof r.play === 'boolean' &&
            typeof r.feed === 'boolean' &&
            Number.isFinite(r.checked),
        ),
      )
    )
      throw Error('Incomplete report');
    for (const entry of entries) saveCheck(entry);
    console.log('Imported', entries.length);
    process.exit(0);
  }
  async function worker() {
    while (queue.length) {
      const source = queue.shift();
      const result = await verify(source);
      console.log(JSON.stringify(result));
    }
  }
  await Promise.all(Array.from({ length: 3 }, worker));
  process.exit(0);
}
