// Convert the runtime's static H.264/AAC SegmentBase manifest to HLS.
// Only exact ranges from the initialization and SIDX boxes can be fetched.
import { createHash } from 'node:crypto';
function requireMedia(ok) {
  if (!ok) throw Error('Unsupported MP4 index');
}
function sidx(data, offset) {
  requireMedia(data.toString('ascii', 4, 8) === 'sidx' && data.readUInt32BE(0) === data.length);
  const scale = data.readUInt32BE(16),
    version = data[8];
  requireMedia(scale > 0 && version <= 1);
  const skip = version ? Number(data.readBigUInt64BE(28)) : data.readUInt32BE(24);
  let pos = version ? 36 : 28;
  const count = data.readUInt16BE(pos + 2);
  pos += 4;
  requireMedia(count > 0 && count <= 8500 && data.length === pos + count * 12);
  let start = offset + skip;
  const parts = [];
  for (let i = 0; i < count; i++, pos += 12) {
    const length = data.readUInt32BE(pos);
    const seconds = data.readUInt32BE(pos + 4) / scale;
    requireMedia(length > 0 && length <= 32 * 1024 * 1024 && seconds > 0 && Number.isSafeInteger(start));
    parts.push({ start, end: start + length - 1, seconds });
    start += length;
  }
  return parts;
}
export async function segmented(xml, pinned, headers) {
  const tracks = [...xml.matchAll(/<Representation\b[^>]*>[\s\S]*?<\/Representation>/gi)].map((m) => m[0]);
  const origin = 'https://' + createHash('sha256').update(xml).digest('hex').slice(0, 32) + '.invalid/';
  const resources = new Map();
  async function bytes(url, start, end, signal, method = 'GET') {
    const response = await pinned(url, {
      method,
      signal,
      allowPort: new URL(url).port === '8082',
      headers: { ...headers, range: 'bytes=' + start + '-' + end },
    });
    if (
      response.status !== 206 ||
      !response.headers.get('content-range')?.startsWith('bytes ' + start + '-' + end + '/')
    ) {
      await response.body?.cancel();
      throw Error('Invalid media range');
    }
    return response;
  }
  async function track(kind, pattern) {
    const choices = tracks.filter((r) => pattern.test(r));
    const row = choices.find((r) => !r.includes(':8082/')) || choices[0];
    requireMedia(row);
    const url = new URL(row.match(/<BaseURL>([^<]+)<\/BaseURL>/i)?.[1].replaceAll('&amp;', '&'));
    requireMedia(
      url.protocol === 'https:' && !url.username && !url.password && (!url.port || url.port === '8082'),
    );
    const [, first, last] = row.match(/indexRange="(\d+)-(\d+)"/) || [];
    const [, init] = row.match(/<Initialization[^>]+range="0-(\d+)"/) || [];
    requireMedia(+last < 1024 * 1024 && +init < +first);
    const result = await bytes(url.href, +first, +last, AbortSignal.timeout(8000));
    const parts = sidx(Buffer.from(await result.arrayBuffer()), +last + 1);
    function add(name, start, end) {
      const key = origin + kind + '-' + name + '.mp4';
      resources.set(key, { url: url.href, start, end, kind });
      return key;
    }
    const lines = [
      '#EXTM3U',
      '#EXT-X-VERSION:7',
      '#EXT-X-PLAYLIST-TYPE:VOD',
      '#EXT-X-TARGETDURATION:' + Math.ceil(Math.max(...parts.map((p) => p.seconds))),
      '#EXT-X-MAP:URI="' + add('init', 0, +init) + '"',
    ];
    parts.forEach((p, i) => lines.push('#EXTINF:' + p.seconds.toFixed(6) + ',', add(i, p.start, p.end)));
    lines.push('#EXT-X-ENDLIST', '');
    resources.set(origin + kind + '.m3u8', lines.join('\n'));
  }
  await Promise.all([track('video', /codecs="avc1/i), track('audio', /codecs="mp4a/i)]);
  resources.set(
    origin + 'master.m3u8',
    [
      '#EXTM3U',
      '#EXT-X-VERSION:7',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Main",DEFAULT=YES,AUTOSELECT=YES,URI="audio.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH=3000000,AUDIO="a"',
      'video.m3u8',
      '',
    ].join('\n'),
  );
  return {
    url: origin + 'master.m3u8',
    hls: true,
    async fetchResource(href, { method, signal }) {
      const item = resources.get(href);
      requireMedia(item);
      if (typeof item === 'string')
        return new Response(method === 'HEAD' ? null : item, {
          headers: { 'Content-Type': 'application/vnd.apple.mpegurl' },
        });
      const result = await bytes(item.url, item.start, item.end, signal, method);
      return new Response(result.body, {
        headers: { 'content-type': item.kind + '/mp4', 'content-length': String(item.end - item.start + 1) },
      });
    },
  };
}
