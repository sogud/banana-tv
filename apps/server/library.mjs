import { reuse } from './cache.mjs';
import { checkVideo } from './media.mjs';
import { verifyProvider } from '../../tools/source-check/provider-check.mjs';
import * as store from './store.mjs';
import { get } from './account.mjs';
import { verify } from '../../tools/source-check/park-check.mjs';
import { allowed as configured, listSources, profiles } from '../../packages/sources/index.mjs';

export function allowed(profile, id) {
  const source = configured(profile, id);
  if (!source || !source.adapter) return source;
  const check = store.pluginCheck(source);
  return check?.play && (source.type !== 'provider' || check.search) ? source : undefined;
}
export function ranked(profile, includeHidden = false) {
  return listSources(profile)
    .map((source) => ({
      source,
      health: { ...store.health(source.id), ...store.quality(source.id) },
      check: store.pluginCheck(source),
    }))
    .filter(
      ({ source, health, check }) =>
        includeHidden ||
        (!health.retry && (!source.adapter || (check?.play && (source.type !== 'provider' || check.search)))),
    )
    .sort((a, b) => Number(!!a.health.retry) - Number(!!b.health.retry) || b.health.score - a.health.score);
}

// Probe one plugin at a time. A good catalog alone cannot restore a broken stream.
let checking = false;
async function recheck() {
  if (checking || get('playback')?.autoCheck === false) return;
  const now = Date.now();
  const due = profiles
    .flatMap(listSources)
    .filter((s) => s.adapter)
    .find((source) => {
      const result = store.pluginCheck(source);
      if (!result) return true;
      const retry = store.health(source.id).retry;
      if (result.pending) return now >= result.retryAt;
      const hours = result.play && result.search ? 24 : 6;
      return (retry > result.checked && retry <= now) || now - result.checked >= hours * 3600000;
    });
  if (!due) return;
  checking = true;
  try {
    const result = due.type === 'provider' ? await verifyProvider(due) : await verify(due);
    const prior = store.pluginCheck(due);
    // A busy local bridge tells us nothing about the upstream. Retain the last
    // verdict, and retry transient failures once before hiding a working site.
    const gated = [result.feedStatus, result.searchStatus, result.playStatus].some((code) =>
      ['LOGIN_REQUIRED', 'VERIFICATION_REQUIRED', 'CLOUDFLARE'].includes(code),
    );
    if (
      !result.play &&
      (result.failure === 'busy' ||
        (prior?.play && !prior.pending && !gated && now - prior.checked < 48 * 3600000))
    ) {
      store.saveCheck({
        ...(prior ?? result),
        pending: true,
        failure: result.failure,
        retryAt: Date.now() + 10 * 60000,
      });
      return;
    }
    store.saveCheck(result);
    if (result.play && store.health(due.id).retry) store.probeHealth(due.id, true);
  } catch {
    console.warn('Plugin check failed', due.id);
  } finally {
    checking = false;
  }
}
if (process.env.BANANA_PLUGIN_RECHECK !== 'off') setInterval(recheck, 60000).unref();

export async function observe(source, task, stage = 'feed') {
  const start = Date.now();
  try {
    const value = await task();
    store.record(source.id, true, Date.now() - start, false, stage);
    return value;
  } catch (error) {
    if (!['BRIDGE_BUSY', 'LOGIN_REQUIRED', 'VERIFICATION_REQUIRED'].includes(error.code))
      store.record(source.id, false, Date.now() - start, false, stage);
    throw error;
  }
}
let probing = false;
async function recover() {
  if (probing || get('playback')?.autoCheck === false) return;
  probing = true;
  try {
    const sources = new Set(profiles.flatMap(listSources));
    for (const source of sources) {
      if (source.adapter) continue;
      const { retry } = store.health(source.id);
      if (!retry || retry > Date.now()) continue;
      await inspectVideo(source);
      break;
    }
  } finally {
    probing = false;
  }
}
setInterval(recover, 60000).unref();

function family(profile, item) {
  if (!item.aggregate) return [item];
  const rows = store
    .editions(item)
    .filter((row) => allowed(profile, row.source) && !store.health(row.source).retry);
  return rows.length ? rows : [item];
}
export function cards(profile, items, keepEdition = false) {
  const seen = new Set(),
    cards = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    const rows = family(profile, item);
    for (const row of rows) seen.add(row.id);
    // Saved lists must retain the edition that owns the progress or favorite.
    const preferred = keepEdition ? item : rows[0];
    cards.push({
      ...item,
      id: preferred.id,
      source: preferred.source,
      poster: preferred.poster,
      count: new Set(rows.map((row) => row.source)).size,
    });
  }
  return cards;
}

function episodeKey(ep, index, episodes) {
  const title = ep.name.normalize('NFKC').trim().toLowerCase();
  const number = /^(?:第\s*|ep\s*)?(\d+)\s*[集话期]?(?:\s*(?:完结|大结局))?$/.exec(title);
  if (number) return 'ep' + Number(number[1]);
  if (episodes.length === 1 && !/预告|花絮|特辑/.test(title)) return 'movie';
  return title || '#' + index;
}
// Pin the exact ordered choices returned to this device. Another search can
// discover new versions or reorder providers between detail and play.
const selections = new Map();
export function selected(device, id) {
  return selections.get(device.id + ':' + id);
}
export async function detail(device, item, episode = 0) {
  const rows = family(device.profile, item);
  const ordered = ranked(device.profile).map(({ source }) => source.id);
  const groups = new Map();
  const hasStatic = rows.some((r) => !allowed(device.profile, r.source)?.adapter && r.episodes.length);
  const loaded = await Promise.all(
    rows.map(async (row) => {
      const source = allowed(device.profile, row.source);
      if (source.type === 'cms' && !row.episodes.length) {
        try {
          const full = await reuse('vod:' + row.id, 300000, () =>
            observe(source, () => source.byId(row.key), 'detail'),
          );
          if (!source.disabled) store.save(source.id, [full]);
          row.episodes = full.episodes;
        } catch {
          return null;
        }
      } else if (source.adapter) {
        try {
          const load = observe(source, () => source.adapter.episodes(row.key), 'detail');
          row.episodes =
            hasStatic && source.type === 'provider'
              ? await Promise.race([
                  load,
                  new Promise((_, reject) => setTimeout(() => reject(Error('Slow alternate')), 1800).unref()),
                ])
              : await load;
          store.save(row.source, [row]);
        } catch {
          return null;
        }
      } else store.measure(source.id, 'detail', !!row.episodes.length, 0);
      return { row, source };
    }),
  );
  for (const { row, source } of loaded.filter(Boolean)) {
    row.episodes.forEach((ep, index, episodes) => {
      const key = episodeKey(ep, index, episodes);
      if (!groups.has(key)) groups.set(key, { name: ep.name, lines: [] });
      for (const line of ep.lines) groups.get(key).lines.push({ source, row, line });
    });
  }
  const episodes = [...groups.values()];
  if (!episodes.length) throw Error('No playable episodes');
  const active = episodes[episode] ?? episodes[0];
  active.lines = (
    await Promise.all(
      active.lines.map(async (choice) => {
        const { source, row, line } = choice;
        if (source.type !== 'park') return [choice];
        try {
          const variants = await source.adapter.choices(row.key, line.chapter);
          return variants.map((line) => ({ source, row, line }));
        } catch {
          return [choice];
        }
      }),
    )
  ).flat();
  for (const ep of episodes) {
    const rank = (id) => (ordered.includes(id) ? ordered.indexOf(id) : Infinity);
    ep.lines.sort((a, b) => rank(a.source.id) - rank(b.source.id));
    const seen = new Set();
    ep.lines = ep.lines.filter((c) => {
      if (!c.line.url) return true;
      const key = JSON.stringify([c.line.url, c.line.referer, c.line.userAgent]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    // Try a different provider before falling back to a second line of the same one.
    const primary = new Set(),
      alternates = [];
    ep.lines = ep.lines
      .filter((c) => {
        if (primary.has(c.source.id)) {
          alternates.push(c);
          return false;
        }
        primary.add(c.source.id);
        return true;
      })
      .concat(alternates);
    ep.lines.forEach((choice, index) => {
      const { source, line } = choice;
      choice.name = [source.name, line.name || (ep.lines.length > 1 ? '线路 ' + (index + 1) : '')]
        .filter(Boolean)
        .join(' · ');
    });
  }
  const result = { ...item, count: new Set(rows.map((row) => row.source)).size, episodes };
  if (selections.size >= 256) selections.delete(selections.keys().next().value);
  selections.set(device.id + ':' + item.id, result);
  return result;
}

export async function inspectVideo(source, persist = true) {
  const checked = Date.now();
  let items = [],
    play = false;
  try {
    ({ items } = await source.inspect());
    play = await checkVideo(source, items);
  } catch {}
  const report = {
    id: source.id,
    checked,
    ms: Date.now() - checked,
    play,
    feed: !!items.length,
    stage: play ? 'verified' : items.length ? 'decode' : 'feed',
  };
  if (persist && !source.disabled) {
    store.saveCheck(report);
    store.probeHealth(source.id, play);
  }
  return { items, report };
}
