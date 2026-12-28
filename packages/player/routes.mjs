// Only public home media may leave the relay. Never forward source credentials,
// custom subscription URLs, connector tokens or adapter-specific transports.
export function playbackRoutes(profile, source, stream, relay) {
  const result = { url: relay, hls: !!stream.hls };
  if (profile !== 'home' || source.directPlay === false || source.custom || source.migratedFrom ||
      source.connector || source.adapter || stream.fetchResource || Object.keys(stream.headers || {}).length ||
      !(source.type === 'cms' || (source.type === 'direct' && source.directPlay === true))) return result;
  const url = URL.parse(stream.url);
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
      !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) ||
      /\.(?:local|lan|home|internal|localhost|invalid|arpa)$/i.test(url.hostname) ||
      url.search || !/\.(?:m3u8|mp4|webm|m4v)$/i.test(url.pathname)) return result;
  return { ...result, directUrl: url.href, directTimeoutMs: 6000 };
}
