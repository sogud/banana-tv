import { match } from './imdb.mjs';
// An optional operator-supplied, licensed metadata export. Never infer Douban
// provenance from a CMS score or Jellyfin's generic CommunityRating.
import { readFile } from 'node:fs/promises';
let ratings = new Map();
const key = (r) =>
  JSON.stringify([r.category, r.name.normalize('NFKC').trim().toLowerCase(), String(r.year)]);
async function refresh() {
  const next = new Map();
  const rows = JSON.parse(await readFile(process.env.BANANA_RATINGS, 'utf8'));
  if (!Array.isArray(rows)) throw Error('Invalid ratings');
  for (const r of rows) {
    if (
      !/^\d{1,12}$/.test(String(r.subjectId)) ||
      !/^\d{4}$/.test(String(r.year)) ||
      typeof r.name !== 'string' ||
      !r.name.trim() ||
      !r.category ||
      !Number.isFinite(r.score) ||
      r.score <= 0 ||
      r.score > 10 ||
      !Number.isSafeInteger(r.votes) ||
      r.votes < 1
    )
      throw Error('Invalid rating');
    const id = key(r);
    next.set(
      id,
      next.has(id)
        ? null
        : { score: r.score, votes: r.votes, ratingSource: '豆瓣', subjectId: String(r.subjectId) },
    );
  }
  ratings = next;
}
if (process.env.BANANA_RATINGS) {
  await refresh();
  setInterval(() => refresh().catch(() => console.warn('Rating refresh rejected')), 600000).unref();
}
export function rating(item) {
  const licensed = item.year && ratings.size && ratings.get(key(item));
  if (licensed && (!item.doubanId || String(item.doubanId) === licensed.subjectId)) return licensed;
  const known = match(item);
  if (known) return known;
  const score = Number(item.score);
  return score > 0 && score <= 10 ? { score, ratingSource: '片源', votes: 0 } : { score: 0, votes: 0 };
}
