import { pageFullscreen } from './page-fullscreen.mjs';
import { attach, clips, clearClips } from './local-player.mjs';

const video = document.querySelector('video');
pageFullscreen(video);
const status = document.querySelector('p');
const clear = document.querySelector('#clear');
let hls;
function failed() {
  status.textContent = '此地址暂时无法直连，请检查网络或连接服务器重新获取。';
}
for (const clip of clips()) {
  const button = document.createElement('button');
  button.textContent = clip.name;
  button.onclick = () => {
    hls?.destroy();
    video.hidden = false;
    video.onerror = failed;
    status.textContent = clip.name;
    video.onloadedmetadata = () => {
      if (clip.seconds > 0 && clip.seconds < video.duration - 3) video.currentTime = clip.seconds;
    };
    hls = attach(video, clip, failed);
    video.play().catch((e) => {
      if (e.name === 'NotAllowedError') status.textContent = '点击播放器继续';
    });
  };
  document.querySelector('#list').append(button);
  clear.hidden = false;
}
clear.onclick = () => {
  clearClips();
  location.reload();
};
