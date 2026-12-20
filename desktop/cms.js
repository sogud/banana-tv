export function load({ body }) {
  let catalog;
  try { catalog = JSON.parse(body.replace(/^\uFEFF/, '')); }
  catch { return { error: '这个地址没有返回 CMS JSON。' }; }
  const names = { 电影片: '电影', 连续剧: '电视剧', 综艺片: '综艺', 动漫片: '动漫', 记录片: '纪录片', 短剧大全: '短剧' };
  const categories = Array.isArray(catalog?.class) ? catalog.class
      .filter((category) => category && /^\d+$/.test(String(category.type_id)) && typeof category.type_name === 'string')
      .map((category) => ({ id: String(category.type_id), name: names[category.type_name] || category.type_name })) : [];
  const list = catalog?.list;
  if (!Array.isArray(list)) return categories.length ? { categories } : { error: '请使用返回影片详情列表的 CMS JSON 地址。' };
  const items = [];
  for (const movie of list) {
    if (typeof movie?.vod_play_url !== 'string' || !movie.vod_name) continue;
    const names = String(movie.vod_play_from || '').split('$$$');
    const byEpisode = new Map();
    for (const [index, group] of movie.vod_play_url.split('$$$').entries()) {
      const entries = group.split('#').flatMap((entry) => {
        const separator = entry.indexOf('$');
        const title = separator < 0 ? '' : entry.slice(0, separator).trim();
        const url = entry.slice(separator + 1).trim();
        if (!/^https?:\/\/[^\s]+\.(?:m3u8|mp4|m4v|webm)(?:[?#][^\s]*)?$/i.test(url)) return [];
        return [{ title, url }];
      });
      for (const [position, { title, url }] of entries.entries()) {
        const number = title.match(/^(?:第\s*)?(\d{1,4})(?:\s*[集话期])?$/)?.[1];
        const key = number ? 'episode:' + Number(number) : entries.length === 1 ? 'feature' : title || 'position:' + position;
        if (!byEpisode.has(key)) {
          if (byEpisode.size >= 160) continue;
          byEpisode.set(key, { name: title || (entries.length === 1 ? '正片' : '第 ' + (position + 1) + ' 集'), lines: [] });
        }
        const episode = byEpisode.get(key);
        if (episode.lines.length < 4 && !episode.lines.some((line) => line.url === url)) {
          episode.lines.push({ name: names[index] || '线路 ' + (index + 1), url });
        }
      }
    }
    const episodes = Array.from(byEpisode.values());
    if (!episodes.length) continue;
    items.push({ name: String(movie.vod_name), kind: 'video', url: episodes[0].lines[0].url,
      episodes, poster: String(movie.vod_pic || ''), group: String(movie.type_name || '') });
  }
  return { items, categories };
}
