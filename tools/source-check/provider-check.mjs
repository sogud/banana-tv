import { allSources } from '../../packages/sources/index.mjs';
import { decodeFrame } from '../../apps/server/media.mjs';
import { saveCheck, pluginCheck, probeHealth } from '../../apps/server/store.mjs';
import { pathToFileURL } from 'node:url';

export async function verifyProvider(source, alternate = false) {
  const check = {
    id: source.id,
    site: source.site,
    search: false,
    play: false,
    feed: false,
    checked: Date.now(),
    stage: 'search',
  };
  const phases = ['search', 'detail', 'resolve', 'decode'];
  function failed(stage, e) {
    if (phases.indexOf(stage) < phases.indexOf(check.stage)) return;
    check.stage = stage;
    check.failure =
      e.code === 'BRIDGE_BUSY'
        ? 'busy'
        : e.name === 'TimeoutError' || e.code === 'TIMEOUT'
          ? 'timeout'
          : e.message === 'Unsupported transport'
            ? 'transport'
            : e.code === 'LOGIN_REQUIRED'
              ? 'login'
              : e.message === 'Empty detail'
                ? 'empty'
                : e.code === 'DECODE'
                  ? 'decode'
                  : 'upstream';
  }
  let items = [];
  async function search(word) {
    try {
      items = (await source.browse(word, 1)).items;
    } catch (e) {
      failed('search', e);
    }
  }
  await search(alternate ? '三体' : source.word || '流浪地球');
  if (!items.length && check.failure !== 'busy') {
    let word;
    try {
      const feed = await source.browse('', 1);
      check.feed = feed.items.length > 0;
      word = feed.items[0]?.name
        .trim()
        .split(/[（(：: ]/)[0]
        .slice(0, 12);
    } catch (e) {
      failed('search', e);
    }
    if (check.failure !== 'busy') await search(word || (alternate ? '流浪地球' : '三体'));
  }
  check.search = items.length > 0;
  if (!check.search && !check.failure) check.failure = 'empty';
  for (const item of items.slice(0, 2)) {
    try {
      const episodes = await source.adapter.episodes(item.key);
      for (const line of episodes[0].lines.slice(0, 2)) {
        let stage = 'resolve';
        try {
          const stream = await source.adapter.stream(item.key, line);
          stage = 'decode';
          await decodeFrame(source, stream);
          check.play = check.decoded = check.fromSearch = true;
          check.stage = 'verified';
          break;
        } catch (e) {
          failed(stage, e);
        }
      }
      if (check.play) break;
    } catch (e) {
      failed('detail', e);
    }
  }
  if (check.play) delete check.failure;
  check.ms = Date.now() - check.checked;
  return check;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ids = process.argv.slice(2).filter((a) => a.startsWith('tv-'));
  const sources = allSources().filter(
    (s) => s.type === 'provider' && !s.disabled && (!ids.length || ids.includes(s.id)),
  );
  if (process.argv.includes('--import')) {
    const { createInterface } = await import('node:readline');
    for await (const line of createInterface({ input: process.stdin })) {
      const report = JSON.parse(line);
      const s = sources.find((s) => s.id === report.id);
      if (
        !s ||
        typeof report.play !== 'boolean' ||
        !Number.isFinite(report.checked) ||
        (report.play && !(report.search && report.decoded && report.fromSearch))
      )
        throw Error('Invalid check');
      const prior = pluginCheck(s);
      if (prior?.checked > report.checked || (prior?.play && !report.play)) continue;
      saveCheck({ ...report, site: s.site });
      if (report.play) probeHealth(s.id, true);
    }
  } else
    for (const source of sources) {
      const { site, ...check } = await verifyProvider(source, process.argv.includes('--alternate'));
      console.log(JSON.stringify(check));
    }
}
