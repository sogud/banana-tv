// Resize the existing video in place, including during a direct-to-relay switch.
export function pageFullscreen(video) {
  const stage = video.parentElement;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'page-size';
  button.textContent = '网页全屏';
  stage.append(button);
  const root = document.documentElement;
  let timer;
  const blocked = [];
  function reveal() {
    clearTimeout(timer);
    stage.classList.remove('idle');
    if (!video.paused) timer = setTimeout(() => stage.classList.add('idle'), 2600);
  }
  function resize(expand) {
    root.classList.toggle('page-full', expand);
    button.textContent = expand ? '退出网页全屏' : '网页全屏';
    if (expand) {
      for (let node = stage; node !== document.body; node = node.parentElement) {
        for (const sibling of node.parentElement.children) {
          if (sibling !== node && !sibling.inert) {
            sibling.inert = true;
            blocked.push(sibling);
          }
        }
      }
    } else {
      for (const node of blocked.splice(0)) node.inert = false;
    }
    reveal();
  }
  const expanded = () => root.classList.contains('page-full');
  button.onclick = () => resize(!expanded());
  for (const event of ['pointermove', 'pointerdown', 'focusin']) stage.addEventListener(event, reveal);
  for (const event of ['playing', 'pause', 'error']) video.addEventListener(event, reveal);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && expanded() && !document.fullscreenElement) resize(false);
  });
  return () => { if (expanded()) resize(false); };
}
