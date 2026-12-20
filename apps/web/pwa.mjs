const standalone = matchMedia('(display-mode: standalone)');
const ios =
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = () => standalone.matches || navigator.standalone === true;
const buttons = document.querySelectorAll('[data-install]');
const help = document.getElementById('installHelp');
let prompt;
function update() {
  for (const button of buttons) button.hidden = installed() || (!ios && !prompt);
}
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  prompt = event;
  update();
});
window.addEventListener('appinstalled', () => {
  prompt = null;
  update();
});
standalone.addEventListener?.('change', update);
for (const button of buttons)
  button.onclick = async () => {
    if (!prompt) {
      help.showModal();
      return;
    }
    const offer = prompt;
    prompt = null;
    try {
      await offer.prompt();
    } finally {
      update();
    }
  };
update();
if (window.isSecureContext && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {});
}
