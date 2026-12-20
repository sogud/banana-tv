import { createHash } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { classify } from '../../packages/core/categories.mjs';
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32);

// Plugin page counts are often placeholders. Keep the head and backfill
// cursors independent so a multi-day import also picks up new releases.
export async function syncProviders({ db, library, enabled, write, state, sources }) {
  db.exec(`CREATE TABLE IF NOT EXISTS pluginPages(source TEXT,section TEXT,fingerprint TEXT,page INTEGER,PRIMARY KEY(source,section,fingerprint));
 CREATE TABLE IF NOT EXISTS pluginHeads(source TEXT,section TEXT,keys TEXT,PRIMARY KEY(source,section));`);
  const checked = library.prepare('SELECT report FROM pluginChecks WHERE source=?');
  const pageSeen = db.prepare('SELECT page FROM pluginPages WHERE source=? AND section=? AND fingerprint=?');
  const remember = db.prepare('INSERT OR REPLACE INTO pluginPages VALUES(?,?,?,?)');
  const head = db.prepare('SELECT keys FROM pluginHeads WHERE source=? AND section=?');
  const mark = db.prepare('INSERT OR REPLACE INTO pluginHeads VALUES(?,?,?)');
  const eligible = (s) => {
    if (s.type !== 'provider' || s.disabled || !enabled(s.id) || s.profiles.join() !== 'home') return false;
    const check = JSON.parse(checked.get(s.id)?.report || 'null');
    return check?.site === s.site && !check.pending && check.search && check.play;
  };
  const queue = [];
  const until = Date.now() + 29 * 60000;
  for (const s of sources.filter(eligible)) {
    if (Date.now() >= until) break;
    try {
      const unique = new Map();
      for (const t of await s.adapter.sections()) {
        if (!['电影', '剧集'].includes(t.category) || /漫剧|短剧|微剧|解说/.test(t.name)) continue;
        unique.set(hash(t.id), t);
      }
      if (!unique.size) continue;
      db.prepare(
        'INSERT INTO runs VALUES(?,?,0) ON CONFLICT(source) DO UPDATE SET sections=excluded.sections',
      ).run(s.id, unique.size);
      const run = { left: unique.size };
      for (const [section, t] of unique) {
        const keys = JSON.parse(head.get(s.id, section)?.keys || '[]');
        queue.push({ s, t, section, run, keys, front: keys.length > 0, page: 1, seen: new Set() });
      }
    } catch {
      console.warn('Catalog sections deferred', s.id);
    }
  }
  while (queue.length && Date.now() < until) {
    const job = queue.shift();
    const { s, t, section, run } = job;
    if (!eligible(s)) continue;
    try {
      await pause(350);
      const prev = state.get(s.id, section);
      const page = job.front ? job.page : prev?.next || 1;
      if (page > 100000) throw Error('page limit');
      const data = await s.adapter.section(t.id, page);
      if (data.page > 0 && data.page !== page) throw Error('unexpected page');
      const keys = data.items.map((i) => i.key);
      const fingerprint = hash(keys);
      if (!keys.length && (page === 1 || (prev?.pages > page && prev.pages < 999))) throw Error('empty');
      if (job.seen.has(fingerprint) || (!job.front && pageSeen.get(s.id, section, fingerprint)))
        throw Error('repeated');
      job.seen.add(fingerprint);
      if (page === 1) job.head = keys;
      // A reported page count of one can be an absent pagination field.
      // Probe beyond it when the upstream has no consistent total.
      const end =
        !keys.length ||
        (data.pages === page &&
          data.total > 0 &&
          data.total <= (job.front ? 0 : prev?.seen || 0) + keys.length);
      const items = data.items
        .filter((i) => !['其他', '短剧', '动漫', '综艺', '纪录片'].includes(classify(i.group)))
        .map((i) => ({
          key: i.key,
          name: i.name,
          category: t.category,
          genre: i.group || t.name,
          year: String(i.year || '').match(/(?:19|20)\d{2}/)?.[0] || '',
          poster: /^https:\/\//i.test(i.poster) ? i.poster : '',
          updated: 0,
        }));
      if (job.front) {
        const overlap = keys.filter((k) => job.keys.includes(k)).length;
        const reached = end || overlap >= Math.min(3, job.keys.length);
        write(s, { items }, null, () => {
          if (reached) mark.run(s.id, section, JSON.stringify(job.head));
        });
        job.page++;
        if (!reached) {
          queue.push(job);
          continue;
        }
        job.front = false;
        job.seen.clear();
        if (prev && prev.next <= prev.pages) {
          queue.push(job);
          continue;
        }
      } else {
        const seen = (prev?.seen || 0) + keys.length;
        write(
          s,
          { items },
          [
            s.id,
            section,
            t.category,
            page + 1,
            end ? page : Math.max(page + 1, data.pages),
            end ? seen : data.total >= seen && data.total < 10000000 ? data.total : 0,
            seen,
            null,
          ],
          () => {
            remember.run(s.id, section, fingerprint, page);
            if (page === 1) mark.run(s.id, section, JSON.stringify(keys));
          },
        );
        if (!end) {
          queue.push(job);
          continue;
        }
      }
      if (!--run.left) db.prepare('UPDATE runs SET finished=? WHERE source=?').run(Date.now(), s.id);
    } catch (e) {
      console.warn(
        'Catalog page deferred',
        s.id,
        section.slice(0, 6),
        ['empty', 'repeated', 'unexpected page'].includes(e.message) ? e.message : e.code || e.name,
      );
    }
  }
}
