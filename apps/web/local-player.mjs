// This list is local to the browser. Never store relay tickets or account state.
const key = 'banana.localClips';
export function clips() {
  try {
    return JSON.parse(localStorage.getItem(key) || '[]').filter(
      (clip) => typeof clip.url === 'string' && /^https:\/\/[^?#]+$/i.test(clip.url),
    );
  } catch {
    return [];
  }
}
export function keep(clip) {
  const rest = clips().filter((item) => item.url !== clip.url);
  localStorage.setItem(key, JSON.stringify([clip, ...rest].slice(0, 30)));
}
export function clearClips() {
  localStorage.removeItem(key);
}

export function attach(video, route, fail, height) {
  if (!route.hls || video.canPlayType('application/vnd.apple.mpegurl') || !window.Hls?.isSupported()) {
    video.src = route.url;
    return null;
  }
  const hls = new Hls({
    maxBufferLength: 45, maxMaxBufferLength: 90, backBufferLength: 30, maxBufferSize: 32 * 1024 * 1024,
  });
  hls.on(Hls.Events.ERROR, (_, data) => { if (data.fatal) fail(); });
  if (height) hls.on(Hls.Events.MANIFEST_PARSED, () => {
    const cap = hls.levels.findLastIndex((l) => l.height > 0 && l.height <= height);
    if (cap >= 0) hls.autoLevelCapping = cap;
  });
  hls.loadSource(route.url);
  hls.attachMedia(video);
  return hls;
}
