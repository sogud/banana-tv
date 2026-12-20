// Preserve the upstream parent/child relation: parent IDs often return only
// orphaned titles. A CMS with a flat taxonomy still needs name-based grouping.
export function classify(name = '') {
  if (/解说|预告|资讯|伦理|成人|福利|写真/.test(name)) return '其他';
  if (/短剧|微剧|短爽|短视频/.test(name)) return '短剧';
  if (/纪录|记录/.test(name)) return '纪录片';
  if (/动漫|动画|番剧|卡通|剧场版/.test(name)) return '动漫';
  if (/综艺|晚会|真人秀/.test(name)) return '综艺';
  if (/电影|影片|片$/.test(name)) return '电影';
  if (/剧|连续|电视|美剧|港澳|海外|日韩|泰国/.test(name)) return '剧集';
  if (/动作|爱情|喜剧|科幻|恐怖|战争|惊悚|悬疑|冒险|犯罪/.test(name)) return '电影';
  return '';
}
export function taxonomy(rows) {
  const byId = new Map();
  for (const row of rows || []) {
    if (!/^\d+$/.test(row?.type_id) || !row.type_name) continue;
    byId.set(String(row.type_id), {
      id: String(row.type_id),
      parent: String(row.type_pid ?? 0),
      name: String(row.type_name).trim(),
    });
  }
  const parents = new Set([...byId.values()].map((r) => r.parent));
  for (const c of byId.values()) {
    let group = classify(c.name);
    let parent = byId.get(c.parent);
    for (let depth = 0; parent && depth < 6; depth++, parent = byId.get(parent.parent)) {
      if (!['短剧', '纪录片', '动漫', '其他'].includes(group)) group = classify(parent.name) || group;
    }
    c.category = group;
    c.leaf = !parents.has(c.id);
  }
  return byId;
}
