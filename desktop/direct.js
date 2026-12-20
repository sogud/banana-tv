export function load({ url }) {
  const segment = url.split(/[?#]/, 1)[0].split('/').filter(Boolean).pop() || '视频';
  let name = segment;
  try { name = decodeURIComponent(segment); } catch {}
  return { items: [{ name, url, kind: 'video' }] };
}
