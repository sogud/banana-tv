import { classify } from '../../packages/core/categories.mjs';
import { db } from './store.mjs';
export const sections = ['电影', '剧集', '动漫', '综艺', '纪录片', '短剧', '直播'];
export function category(item) {
  if (item.kind === 'live') return '直播';
  if (item.category) return item.category;
  return classify(item.group) || '其他';
}
export function filters(params) {
  return Object.fromEntries(
    [
      'category',
      'genre',
      'area',
      'year',
      'quality',
      'sort',
      'minimum',
      'votes',
      'ratingSource',
      'availability',
    ].map((key) => [key, (params.get(key) || '').slice(0, 40)]),
  );
}
export function options(items) {
  const fields = {};
  for (const key of ['category', 'genre', 'area', 'year', 'quality']) {
    const values = new Set();
    const distinct = new Set();
    for (const item of items) distinct.add(key === 'category' ? category(item) : item[key]);
    for (const value of distinct) {
      const parts = key === 'category' ? [value] : String(value || '').split(/[,，/、\s]+/);
      for (const part of parts) if (part && part.length < 24) values.add(part);
    }
    const sorted = [...values].sort();
    fields[key] = key === 'year' ? sorted.slice(-60) : sorted.slice(0, 60);
  }
  fields.year.reverse();
  fields.sort = [
    ['updated', '最新'],
    ['hits', '热门'],
    ['score', '评分'],
  ]
    .filter(([key]) => items.some((item) => item[key] > 0))
    .map(([, name]) => name);
  if (items.some((i) => i.score > 0)) {
    fields.minimum = ['7 分以上', '8 分以上', '8.5 分以上', '9 分以上'];
    fields.ratingSource = [...new Set(items.map((i) => i.ratingSource).filter(Boolean))];
  }
  if (items.some((i) => i.votes > 0)) fields.votes = ['1 万人以上', '5 万人以上', '10 万人以上'];
  if (items.some((i) => i.verified)) fields.availability = ['近 7 天播过'];
  fields.picks = fields.sort
    .map((sort) =>
      sort === '评分'
        ? { name: '高分优先 · 8 分以上', sort, minimum: '8 分以上' }
        : { name: sort === '最新' ? '最近更新' : sort, sort },
    )
    .reverse();
  return fields;
}
export function filterItems(items, filter) {
  const conditions = Object.entries(filter).filter(([k, v]) => v && k !== 'sort');
  const result = !conditions.length
    ? filter.sort
      ? [...items]
      : items
    : items.filter((item) =>
        conditions.every(
          ([key, value]) =>
            !value ||
            key === 'sort' ||
            (key === 'minimum'
              ? item.score >= parseFloat(value)
              : key === 'votes'
                ? item.votes >= parseFloat(value) * 10000
                : key === 'availability'
                  ? value === '近 7 天播过' && item.verified
                  : key === 'category'
                    ? category(item) === value
                    : String(item[key] || '')
                        .split(/[,，/、\s]+/)
                        .includes(value)),
        ),
      );
  const key = { 最新: 'updated', 热门: 'hits', 评分: 'score' }[filter.sort];
  if (key)
    result.sort(
      (a, b) => (b[key] || 0) - (a[key] || 0) || (key === 'score' ? (b.votes || 0) - (a.votes || 0) : 0),
    );
  return result;
}
export function remember(profile, q) {
  if (q) {
    db.prepare('INSERT OR REPLACE INTO queries VALUES(?,?,?)').run(profile, q, Date.now());
    db.prepare(
      'DELETE FROM queries WHERE profile=? AND q NOT IN (SELECT q FROM queries WHERE profile=? ORDER BY t DESC LIMIT 12)',
    ).run(profile, profile);
  }
  return db
    .prepare('SELECT q FROM queries WHERE profile=? ORDER BY t DESC')
    .all(profile)
    .map((row) => row.q);
}
