import { filmProgress, filmTotals } from './film-library.mjs';
import { libraries, libraryURL, seal } from '../../packages/sources/connectors.mjs';
import { allowed, inspectVideo } from './library.mjs';
import { save, probeHealth } from './store.mjs';
import { pinned, readText } from '../../packages/sources/index.mjs';
import { verifyProvider } from '../../tools/source-check/provider-check.mjs';
import { cache, clearRecent, purge } from './cache.mjs';
import { statfsSync } from 'node:fs';
import { db, health, pluginCheck, digest, quality } from './store.mjs';
import { get, put, requireThat } from './account.mjs';
import { allSources, register, forget, sourceVersion } from '../../packages/sources/index.mjs';
import { verify } from '../../tools/source-check/park-check.mjs';
import { saveCheck } from './store.mjs';
function canonical(input) {
  const url = URL.parse(input);
  if (!url) return;
  url.hash = '';
  url.searchParams.sort();
  return url.href.replace(/\/(?=\?|$)/, '');
}
function summary(s) {
  return {
    id: s.id,
    type: s.type === 'park' ? '扩展' : s.type,
    name: s.name,
    loginUrl: s.loginUrl,
    enabled: !s.disabled,
    invalid: s.invalid,
    custom: !!s.custom,
    health: { ...health(s.id), ...quality(s.id) },
    check: pluginCheck(s),
    sync: filmProgress(s.id),
  };
}
const settings = { quality: '自动', switchLine: true, next: true, autoCheck: true };
export const preferences = () => ({ ...settings, ...get('playback') });
for (const row of db.prepare('SELECT config FROM managed').all()) register(JSON.parse(row.config));
for (const s of allSources()) prepareSource(s);
export function prepareSource(s) {
  s.invalid = !!s.disabled;
  s.disabled = s.invalid || !!db.prepare('SELECT 1 FROM muted WHERE id=?').get(s.id);
}
export const cacheLimit = () => get('cacheLimit') ?? 3;
const cacheInfo = () => cache('stats');
export async function dashboard(device) {
  const { bsize, bavail, blocks } = statfsSync(
    process.env.BANANA_DB?.startsWith('/') ? process.env.BANANA_DB : '.',
  );
  const cache = db
    .prepare('SELECT count(*) AS n FROM titles WHERE id NOT IN (SELECT id FROM library)')
    .get().n;
  return {
    preferences: preferences(),
    version: 'Banana Server 2.1',
    sourceVersion: sourceVersion(),
    films:
      device.profile === 'home'
        ? filmTotals(
            new Set(
              allSources()
                .filter((s) => ['cms', 'provider'].includes(s.type) && allowed('home', s.id))
                .map((s) => s.id),
            ),
          )
        : undefined,
    indexed: db.prepare('select count(distinct identity) n from directory join editions using(id)').get().n,
    up: Math.floor(process.uptime()),
    free: bsize * bavail,
    total: bsize * blocks,
    cache,
    storage: await cacheInfo(),
    sources: allSources()
      .filter((s) => !s.adding && s.profiles.includes(device.profile))
      .map(summary),
  };
}
export async function manage(device, b) {
  requireThat(device.admin, 403);
  let changed;
  if (b.action === 'settings') {
    requireThat(
      ['自动', '4K', '1080P', '720P'].includes(b.quality) &&
        ['switchLine', 'next', 'autoCheck'].every((k) => typeof b[k] === 'boolean'),
    );
    put('playback', Object.fromEntries(Object.keys(settings).map((k) => [k, b[k]])));
  } else if (b.action === 'capacity') {
    requireThat([1, 3, 5].includes(b.gb));
    const storage = await cache('resize', b.gb);
    requireThat(storage?.limit === b.gb * 1e9, 503);
    put('cacheLimit', b.gb);
  } else if (b.action === 'purgeMedia') {
    requireThat(await purge(), 503);
  } else if (b.action === 'cleanup') {
    clearRecent();
    db.exec(
      'BEGIN; DELETE FROM titles WHERE id NOT IN (SELECT id FROM library); DELETE FROM editions WHERE id NOT IN (SELECT id FROM titles);DELETE FROM directory WHERE id NOT IN (SELECT id FROM titles);DELETE FROM cursors;COMMIT;',
    );
  } else if (b.action === 'preview') {
    const u = URL.parse(b.url);
    requireThat(
      device.profile === 'home' && u?.protocol === 'https:' && !u.port && !u.username && !u.password,
    );
    const text = await readText(await pinned(u.href, { signal: AbortSignal.timeout(12000) }), 1024 * 1024);
    return { text };
  } else if (b.action === 'add') {
    const url = URL.parse(b.url);
    const library = libraries.includes(b.type);
    requireThat(
      device.profile === 'home' &&
        typeof b.name === 'string' &&
        b.name.trim() &&
        b.name.length <= 48 &&
        typeof b.url === 'string' &&
        b.url.length <= 2048,
    );
    if (library) {
      requireThat(libraryURL(b.type, url));
      requireThat(
        typeof (b.user ?? '') === 'string' &&
          typeof (b.password ?? '') === 'string' &&
          !/[:\r\n]/.test(b.user || ''),
      );
      if (b.type === 'jellyfin') requireThat(/^[a-zA-Z0-9_-]{8,256}$/.test(b.password || ''));
    } else
      requireThat(
        url?.protocol === 'https:' &&
          !url.username &&
          !url.password &&
          !url.port &&
          ['cms', 'm3u'].includes(b.type),
      );
    url.hash = '';
    const identity = canonical(url.href);
    requireThat(!allSources().some((s) => s.url && canonical(s.url) === identity), 409);
    const config = {
      id: 'web-' + digest(b.type + url.href).slice(0, 18),
      name: b.name.trim(),
      type: b.type,
      url: url.href,
      profiles: ['home'],
      custom: true,
      disabled: true,
    };
    requireThat(!allSources().some((s) => s.id === config.id), 409);
    if (library) config.credential = seal(config, b.user || '', b.password);
    const s = register({ ...config, adding: true });
    try {
      const { items, report } = await inspectVideo(s, false);
      requireThat(items.length, 422);
      requireThat(report.play, 424);
      requireThat(allSources().includes(s), 409);
      if (library || s.type === 'cms') save(s.id, items);
      saveCheck(report);
      probeHealth(s.id, true);
      config.disabled = false;
      db.prepare('INSERT INTO managed VALUES(?,?)').run(config.id, JSON.stringify(config));
      s.adding = false;
      s.disabled = false;
      changed = s;
    } catch (error) {
      forget(s);
      throw error;
    }
  } else if (b.action) {
    const s = allSources().find((s) => !s.adding && s.id === b.id && s.profiles.includes(device.profile));
    requireThat(s, 404);
    if (b.action === 'toggle') {
      requireThat(!s.invalid && typeof b.enabled === 'boolean');
      db.prepare(b.enabled ? 'DELETE FROM muted WHERE id=?' : 'INSERT OR IGNORE INTO muted VALUES(?)').run(
        s.id,
      );
      s.disabled = !b.enabled;
    } else if (b.action === 'remove') {
      requireThat(s.custom);
      s.disabled = true;
      forget(s);
      db.prepare('DELETE FROM managed WHERE id=?').run(s.id);
      db.prepare('DELETE FROM muted WHERE id=?').run(s.id);
    } else if (b.action === 'probe') {
      requireThat(!s.disabled);
      changed = s;
      if (s.adapter) {
        const report = s.type === 'provider' ? await verifyProvider(s) : await verify(s);
        if (report.failure === 'busy') requireThat(false, 503);
        saveCheck(report);
        if (report.play) probeHealth(s.id, true);
      } else await inspectVideo(s);
    } else requireThat(false);
  }
  if (['remove', 'probe', 'add', 'toggle'].includes(b.action)) clearRecent();
  if (changed && b.compact) return { source: summary(changed) };
  return dashboard(device);
}
