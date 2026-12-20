function liveItem(name, group, raw, options = {}) {
  const [url, extra = ''] = raw.split('|', 2);
  const line = { ...options, url: url.trim() };
  const names = { 'user-agent': 'userAgent', referer: 'referer', origin: 'origin' };
  for (const parameter of extra.split('&')) {
    const index = parameter.indexOf('=');
    if (index < 0) continue;
    const key = names[parameter.slice(0, index).toLowerCase()];
    if (!key) continue;
    try { line[key] = decodeURIComponent(parameter.slice(index + 1)); } catch {}
  }
  return { name, group, url: line.url, kind: 'live', lines: [line] };
}

export function load({ body }) {
  const lines = body.trimStart().split(/\r?\n/);
  if (!/^#EXTM3U(?:\s|$)/.test(lines[0].trim())) {
    if (!lines.some((line) => /,\s*#genre#\s*$/i.test(line))) {
      return { error: '这个地址没有返回 M3U 或分组文本频道列表。' };
    }
    const items = [];
    let group = '';
    for (const raw of lines) {
      const separator = raw.indexOf(',');
      if (separator < 0) continue;
      const name = raw.slice(0, separator).trim();
      const url = raw.slice(separator + 1).trim();
      if (url.toLowerCase() === '#genre#') group = name;
      else if (/^https?:\/\//i.test(url)) {
        for (const address of url.split(/#(?=https?:\/\/)/i)) items.push(liveItem(name, group, address));
      }
    }
    return { items };
  }
  const items = [];
  let name = '';
  let group = '';
  let options = {};
  for (const raw of lines.slice(1)) {
    const line = raw.trim();
    if (line.startsWith('#EXT-X-')) {
      return { error: '这是 HLS 视频地址，请用「打开视频」播放。' };
    }
    if (line.startsWith('#EXTINF:')) {
      options = {};
      let quoted = false;
      for (let i = 0; i < line.length; i++) {
        if (line[i] === '"') quoted = !quoted;
        if (line[i] !== ',' || quoted) continue;
        name = line.slice(i + 1).trim();
        group = line.slice(0, i).match(/\bgroup-title="([^"]*)"/)?.[1] || '';
        break;
      }
    } else if (line.startsWith('#EXTGRP:')) {
      group = line.slice(8).trim();
    } else if (line.startsWith('#EXTVLCOPT:http-user-agent=')) {
      options.userAgent = line.slice('#EXTVLCOPT:http-user-agent='.length).trim();
    } else if (line.startsWith('#EXTVLCOPT:http-referrer=')) {
      options.referer = line.slice('#EXTVLCOPT:http-referrer='.length).trim();
    } else if (line && !line.startsWith('#')) {
      items.push(liveItem(name, group, line, options));
      name = group = '';
      options = {};
    }
  }
  return { items };
}
