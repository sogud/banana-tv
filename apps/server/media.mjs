import { playbackRoutes } from '../../packages/player/routes.mjs';
import { cache, revision } from './cache.mjs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createReadStream, statSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { secret, active, digest, record, measure, db } from './store.mjs';
import { readText, sample, publicMedia } from '../../packages/sources/index.mjs';

import { accessible } from './account.mjs';
const tickets = new Map();
const lifetime = 6 * 3600000;
function sweep() {
  for (const [key, value] of tickets) if (Date.now() >= value.expires) tickets.delete(key);
}
setInterval(sweep, 60000).unref();

function authorize(source, href, child = false) {
  const url = new URL(href);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    (source.connector
      ? !source.origins.has(url.origin)
      : source.custom || source.type === 'provider'
        ? url.protocol !== 'https:'
        : source.type !== 'park' &&
          !source.origins.has(url.origin) &&
          !(child && source.type === 'cms' && url.protocol === 'https:' && (!url.port || url.port === '999')))
  )
    throw Error('Media origin not enabled');
  return url.href;
}

async function resolveStream(source, item, line) {
  if (source.connector) return source.connector.stream(item.key, line);
  let stream;
  if (source.adapter) stream = await source.adapter.stream(item.key, line);
  else if (source.type === 'sample') stream = { local: true, url: 'sample' };
  else {
    // A publisher can rotate CDNs between refreshes. New HTTPS origins use
    // the same pinned, header-free path as external playlist segments.
    const url = authorize(source, line.url, source.type === 'cms' && new URL(line.url).port === '');
    const headers = {};
    if (line.userAgent) headers['user-agent'] = line.userAgent;
    if (line.referer) headers.referer = line.referer;
    if (line.origin) headers.origin = line.origin;
    stream = { url, headers, hls: source.hls || /\.m3u8($|\?)/i.test(url) };
    if (source.custom)
      stream.fetchResource = (href, { method, signal, range }) =>
        publicMedia(href, { method, signal, headers: range ? { range } : {} });
  }
  return stream;
}
export async function checkVideo(source, items) {
  for (const item of items.slice(0, 2)) {
    for (const line of item.episodes[0]?.lines.slice(0, 2) ?? []) {
      try {
        await decodeFrame(source, await resolveStream(source, item, line));
        return true;
      } catch {
        continue;
      }
    }
  }
  return false;
}
export async function openStream(device, source, item, line) {
  const opened = Date.now(),
    stream = await resolveStream(source, item, line);
  sweep();
  if (tickets.size >= 512) throw Error('Too many streams');
  const token = secret();
  const key = stream.hls ? 'index.m3u8' : 'video.mp4';
  tickets.set(token, {
    device,
    opened,
    titleId: item.id,
    source,
    stream,
    vod: item.kind !== 'live',
    segments: new Set(),
    resources: new Map([[key, stream.url]]),
    expires: Date.now() + lifetime,
  });
  const relay = '/stream/' + token + '/' + key;
  return { ...playbackRoutes(device.profile, source, stream, relay), ticket: token };
}
export function rendered(device, body) {
  const ticket = tickets.get(body.ticket);
  if (
    !ticket ||
    ticket.expires <= Date.now() ||
    ticket.device.id !== device.id ||
    device.profile !== ticket.device.profile ||
    !accessible(ticket.device) ||
    ticket.reported ||
    typeof body.ok !== 'boolean'
  )
    return false;
  ticket.reported = true;
  if (ticket.titleId && ticket.device.profile === 'home' && ticket.vod) {
    if (body.ok)
      db.prepare('INSERT OR REPLACE INTO renderedTitles VALUES(?,?)').run(ticket.titleId, Date.now());
    else db.prepare('DELETE FROM renderedTitles WHERE id=?').run(ticket.titleId);
  }
  measure(ticket.source.id, 'render', body.ok, Date.now() - ticket.opened);
  return true;
}

function serveFile(req, res) {
  const { size } = statSync(sample);
  const range = req.headers.range;
  let start = 0,
    end = size - 1;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match?.[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else if (match?.[2]) start = Math.max(0, size - Number(match[2]));
    else start = size;
    if (start > end) return res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
  }
  res.writeHead(range ? 206 : 200, {
    'Content-Type': 'video/mp4',
    'Accept-Ranges': 'bytes',
    'Content-Length': end - start + 1,
  });
  if (req.method === 'HEAD') return res.end();
  return pipeline(createReadStream(sample, { start, end }), res);
}

function playlist(body, base, token, ticket) {
  const finished = ticket.vod && /^#EXT-X-ENDLIST/m.test(body);
  function resource(relative, segment = false) {
    const href = authorize(ticket.source, new URL(relative, base).href, true);
    const id = digest(href).slice(0, 32) + (/\.m3u8($|\?)/i.test(href) ? '.m3u8' : '');
    if (ticket.resources.size >= 20000 && !ticket.resources.has(id)) throw Error('Playlist too large');
    ticket.resources.set(id, href);
    if (finished && segment) ticket.segments.add(id);
    return '/stream/' + token + '/' + id;
  }
  if (!body.trimStart().startsWith('#EXTM3U')) throw Error('Invalid playlist');
  return body
    .split(/\r?\n/)
    .map((raw) => {
      const line = raw.trim();
      if (!line) return '';
      if (!line.startsWith('#')) return resource(line, true);
      return line.replace(/URI="([^"]+)"/g, (_, value) => 'URI="' + resource(value) + '"');
    })
    .join('\n');
}

export async function serveStream(req, res, path) {
  const [, , token, key] = path.split('/');
  const ticket = tickets.get(token);
  if (
    !ticket ||
    ticket.expires <= Date.now() ||
    !active(ticket.device.id) ||
    !accessible(ticket.device) ||
    ticket.source.disabled ||
    !ticket.resources.has(key)
  )
    return res.writeHead(403).end();
  try {
    await deliver(req, res, ticket, key, token);
  } catch (error) {
    if (!res.destroyed) playback(ticket, req, false);
    throw error;
  }
}
function playback(ticket, req, ok) {
  if (ticket.measured || req.method !== 'GET') return;
  ticket.measured = true;
  record(ticket.source.id, ok, Date.now() - ticket.opened, true);
}
async function deliver(req, res, ticket, key, token) {
  const { stream, source } = ticket;
  if (stream.local) {
    await serveFile(req, res);
    if (res.statusCode < 300) playback(ticket, req, true);
    return;
  }
  const href = ticket.resources.get(key);
  const headers = { ...stream.headers, 'accept-encoding': 'identity' };
  if (req.headers.range && !key.endsWith('.m3u8')) headers.range = req.headers.range;
  // Never cache manifests, encryption keys, live feeds or unbounded movie files.
  const epoch = revision();
  const canCache =
    ticket.vod &&
    !source.connector &&
    req.method === 'GET' &&
    (ticket.segments.has(key) || (key === 'video.mp4' && headers.range));
  const cacheKey =
    canCache && digest(JSON.stringify(['vod', ticket.device.profile, source.id, href, headers]));
  if (cacheKey) {
    const hit = await cache('get', cacheKey);
    if (hit) {
      playback(ticket, req, true);
      return res.writeHead(hit.status, hit.headers).end(hit.data);
    }
  }
  const abort = new AbortController();
  res.once('close', () => abort.abort());
  const timeout = setTimeout(() => abort.abort(), 20000);
  // A CMS playlist may place its segments on another CDN. Only fetch such
  // children through the public-address pinning transport, without origin headers.
  const external = source.type === 'cms' && !source.custom && !source.origins.has(new URL(href).origin);
  const response = await (
    external
      ? publicMedia(authorize(source, href, true), {
          allowPort: new URL(href).port === '999',
          method: req.method,
          signal: abort.signal,
          headers: headers.range ? { range: headers.range } : {},
        })
      : stream.fetchResource
        ? stream.fetchResource(authorize(source, href), {
            range: headers.range,
            method: req.method,
            signal: abort.signal,
          })
        : fetch(authorize(source, href), {
            headers,
            method: req.method,
            redirect: 'error',
            signal: AbortSignal.any([abort.signal, AbortSignal.timeout(lifetime)]),
          })
  ).finally(() => clearTimeout(timeout));
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status !== 416) playback(ticket, req, false);
    return res.writeHead(response.status === 416 ? 416 : 502).end();
  }
  const type = response.headers.get('content-type') || '';
  if (key.endsWith('.m3u8') || /mpegurl/i.test(type)) {
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    if (req.method === 'HEAD') return res.end();
    return res.end(playlist(await readText(response), response.url || href, token, ticket));
  }
  for (const name of ['accept-ranges', 'content-range', 'content-length']) {
    if (response.headers.has(name) && !response.headers.has('content-encoding'))
      res.setHeader(name, response.headers.get(name));
  }
  res.setHeader('Content-Type', /^(video|audio)\//i.test(type) ? type : 'application/octet-stream');
  res.statusCode = response.status;
  if (!response.body) return res.end();
  const length = Number(res.getHeader('content-length'));
  const retain =
    cacheKey &&
    length > 16 &&
    length <= 8 * 1024 ** 2 &&
    !/text|json/i.test(type) &&
    !/no-store/i.test(response.headers.get('cache-control') || '') &&
    (headers.range ? response.status === 206 && res.hasHeader('content-range') : response.status === 200);
  const chunks = [];
  let total = 0;
  await pipeline(
    response.body,
    async function* (body) {
      for await (const part of body) {
        if (
          part.length &&
          !/text\/|json/i.test(type) &&
          !/\.key($|\?)/i.test(href) &&
          Number(response.headers.get('content-length') || 1024) > 16
        )
          playback(ticket, req, true);
        if (retain && (total += part.length) <= length) chunks.push(part);
        yield part;
      }
    },
    res,
  );
  if (retain && total === length && epoch === revision()) {
    const saved = {};
    for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      if (res.hasHeader(name)) saved[name] = res.getHeader(name);
    }
    void cache('put', cacheKey, {
      data: Buffer.concat(chunks),
      headers: saved,
      status: response.status,
      ttl: 6 * 3600000,
    });
  }
}

// Use the playback proxy's exact HLS rewriting and request permissions, but a
// private loopback listener with no library access or persistent stream ticket.
export async function decodeFrame(source, stream) {
  const token = secret();
  const name = stream.hls ? 'index.m3u8' : 'video.mp4';
  const ticket = { stream, source, measured: true, resources: new Map([[name, stream.url]]) };
  const server = createServer((req, res) => {
    const [, route, id, key] = req.url.split('/');
    if (route !== 'stream' || id !== token || !ticket.resources.has(key)) return res.writeHead(403).end();
    deliver(req, res, ticket, key, token).catch(() => res.destroy());
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const { stdout } = await promisify(execFile)(
      'ffmpeg',
      [
        '-nostdin',
        '-loglevel',
        'error',
        '-protocol_whitelist',
        'http,tcp,crypto',
        ...(source.type === 'collection' ? ['-analyzeduration', '250000', '-probesize', '65536'] : []),
        ...(stream.hls ? ['-f', 'hls', '-allowed_extensions', 'ALL', '-extension_picky', '0'] : []),
        '-i',
        `http://127.0.0.1:${server.address().port}/stream/${token}/${name}`,
        '-threads',
        '2',
        '-map',
        '0:v:0',
        '-frames:v',
        '1',
        '-f',
        'framemd5',
        '-',
      ],
      { timeout: 25000, killSignal: 'SIGKILL', maxBuffer: 65536 },
    );
    if (!/^0,/m.test(stdout)) throw Error();
  } catch (error) {
    throw Object.assign(Error('No decoded video frame'), { code: error.killed ? 'TIMEOUT' : 'DECODE' });
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
