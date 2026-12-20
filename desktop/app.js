const $ = (id) => document.getElementById(id);
const call = (method, ...args) => window.mygo.call('Library.' + method, ...args);
const message = (error) => error?.message || String(error);
const video = $('video');
const seek = $('seek');
const volume = $('volume');
const appearance = $('appearance');
const appearanceForm = $('appearanceForm');
const channelCache = new Map();
const sourceLoads = new Map();
const sourceErrors = new Map();
const categoryCatalog = new Map();
const categoryCache = new Map();
let sources = [];
let plugins = [];
let activeSource = '';
let editing = '';
let selectedPlugin = 'm3u';
let loading = false;
let requestNumber = 0;
let categoryListRequest = 0;
let categoryRequest = 0;
let activeCategory = '';
let categoryEntries = [];
let categoryLoading = false;
let recent = [];
let current = null;
let homeScroll = 0;
let homeFocus = null;
let lastSaveAt = 0;
let writes = Promise.resolve();
let savedAppearance = ['system', 'gold'];

for (const button of document.querySelectorAll('[data-open]')) {
  button.onclick = () => {
    if (button.dataset.open === 'appearance') {
      appearanceForm.elements.theme.value = savedAppearance[0];
      appearanceForm.elements.accent.value = savedAppearance[1];
      $('appearanceMessage').textContent = '';
    }
    $(button.dataset.open).showModal();
  };
}
for (const button of document.querySelectorAll('[data-close]')) {
  button.onclick = () => button.closest('dialog').close();
}

function bindPicker(trigger, menu, place) {
  const buttons = () => Array.from(menu.querySelectorAll('button:not([hidden]):not(:disabled)'));
  const includes = (target) => trigger.contains(target) || menu.contains(target);
  function close(restore = false) {
    if (menu.hidden) return;
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restore) trigger.focus();
  }
  function open() {
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    place?.();
    (menu.querySelector('button[aria-pressed="true"]') || buttons()[0])?.focus();
  }
  trigger.onclick = () => menu.hidden ? open() : close(true);
  const keydown = (event) => {
    if (event.key === 'Escape' && !menu.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      if (menu.hidden) return open();
      const options = buttons();
      const index = options.indexOf(document.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 :
        Math.min(Math.max(index + (event.key === 'ArrowDown' ? 1 : -1), 0), options.length - 1);
      options[next]?.focus();
    }
  };
  trigger.onkeydown = menu.onkeydown = keydown;
  for (const event of ['pointerdown', 'focusin']) {
    document.addEventListener(event, (event) => { if (!includes(event.target)) close(); });
  }
  if (place) {
    const update = () => { if (!menu.hidden) place(); };
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
  }
  return close;
}

const closeSourcePicker = bindPicker($('sourceChoice'), $('sourceMenu'), () => {
  const rect = $('sourceChoice').getBoundingClientRect();
  const menu = $('sourceMenu');
  menu.style.left = rect.left + 'px';
  menu.style.bottom = window.innerHeight - rect.top + 6 + 'px';
  menu.style.width = Math.min(Math.max(rect.width, 216), window.innerWidth - rect.left - 12) + 'px';
  menu.style.maxHeight = Math.max(100, Math.min(rect.top - 14, 360)) + 'px';
});
const closePluginPicker = bindPicker($('sourcePlugin'), $('pluginMenu'));
$('sourceManager').addEventListener('close', () => closePluginPicker());

function pickerOption(label, selected, choose) {
  const button = row(label);
  button.className = 'quiet picker-option';
  button.setAttribute('aria-pressed', String(selected));
  button.append(glyph('check'));
  button.onclick = choose;
  return button;
}

function renderSourceChoice() {
  const entries = sources.length ? [{ id: '', name: '全部订阅' }, ...sources] : [];
  $('sourceLabel').textContent = entries.find((source) => source.id === activeSource)?.name || '订阅';
  $('manageLabel').textContent = sources.length ? '管理来源' : '添加订阅';
  $('refresh').hidden = !sources.length;
  $('sourceOptions').replaceChildren(...entries.map((source) =>
    pickerOption(source.name, source.id === activeSource, () => {
      closeSourcePicker(true);
      if (source.id !== activeSource) void activateSource(source.id);
    })));
}

const navigation = document.querySelectorAll('.side-nav button[data-section]');
for (const button of navigation) {
  button.onclick = () => {
    const section = button.dataset.section;
    $('home').dataset.section = section;
    for (const entry of navigation) {
      if (entry === button) entry.setAttribute('aria-current', 'page');
      else entry.removeAttribute('aria-current');
    }
    for (const shelf of document.querySelectorAll('[data-home-section]')) {
      shelf.hidden = section !== 'home' && shelf.dataset.homeSection !== section;
    }
    $('home').scrollTop = 0;
    if (section === 'video') void loadCategories();
    renderPrograms();
  };
}

function row(name, detail = '') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'row';
  const title = document.createElement('span');
  title.textContent = name;
  button.append(title);
  if (detail) {
    const small = document.createElement('small');
    small.textContent = detail;
    button.append(small);
  }
  return button;
}

function glyph(symbol) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'glyph');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', '#i-' + symbol);
  svg.append(use);
  return svg;
}

function cover(item, detail = '') {
  const button = row(item.name, detail);
  button.className = 'cover';
  const art = document.createElement('span');
  art.className = 'cover-art';
  art.setAttribute('aria-hidden', 'true');
  art.append(glyph(item.kind === 'live' ? 'source' : 'play'));
  if (item.poster) {
    const image = document.createElement('img');
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    image.onerror = () => image.remove();
    image.src = item.poster;
    art.append(image);
  }
  button.prepend(art);
  return button;
}

function showRecent() {
  const shelf = $('recent');
  const scroll = shelf.scrollLeft;
  shelf.replaceChildren(...recent.map((item) => {
    const live = item.kind === 'live';
    const detail = live ? '返回直播' : item.seconds > 0 ? '从 ' + timeLabel(item.seconds) + ' 续播' : '从头播放';
    const button = cover(item.episodeName ? { ...item, name: item.name + ' · ' + item.episodeName } : item, detail);
    button.dataset.url = item.url;
    button.dataset.kind = item.kind;
    button.onclick = () => {
      homeFocus = { id: 'recent', url: item.url, kind: item.kind };
      const program = findRecentProgram(item);
      play(program, item.sourceId, item.seconds, item.episodeName);
    };
    return button;
  }));
  shelf.hidden = !recent.length;
  $('recentEmpty').hidden = !!recent.length;
  shelf.scrollLeft = scroll;
}

function shownSources() {
  return activeSource ? sources.filter((source) => source.id === activeSource) : sources;
}

function categoryChoices() {
  const choices = new Map();
  for (const source of shownSources()) {
    const seen = new Set();
    for (const category of categoryCatalog.get(source.id) || []) {
      if (seen.has(category.name)) continue;
      seen.add(category.name);
      if (!choices.has(category.name)) choices.set(category.name, []);
      choices.get(category.name).push({ sourceId: source.id, categoryId: category.id });
    }
  }
  return choices;
}

async function loadCategories() {
  const request = ++categoryListRequest;
  const filmSources = shownSources().filter((source) => source.plugin === 'cms');
  const strip = $('categories');
  strip.hidden = true;
  const pending = filmSources.filter((source) => !categoryCatalog.has(source.id));
  if (pending.length) $('categoryStatus').textContent = '正在读取影视分类…';
  else if (!activeCategory) $('categoryStatus').textContent = '';
  await Promise.allSettled(pending.map(async (source) => {
    const categories = await call('ReadCategories', source.id);
    if (request === categoryListRequest && sources.includes(source)) categoryCatalog.set(source.id, categories || []);
  }));
  if (request !== categoryListRequest) return;
  const choices = categoryChoices();
  if (pending.length) $('categoryStatus').textContent = choices.size ? '' : '暂时无法读取影视分类。';
  const common = ['电影', '电视剧', '动漫', '综艺', '纪录片', '短剧'];
  const names = ['', ...common.filter((name) => choices.has(name)), ...Array.from(choices.keys()).filter((name) => !common.includes(name))];
  strip.replaceChildren(...names.map((name) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quiet';
    button.textContent = name || '全部';
    button.dataset.category = name;
    button.setAttribute('aria-pressed', String(name === activeCategory));
    button.onclick = () => void selectCategory(name);
    return button;
  }));
  strip.hidden = !choices.size;
}

async function selectCategory(name) {
  const request = ++categoryRequest;
  activeCategory = name;
  categoryEntries = [];
  categoryLoading = !!name;
  for (const button of $('categories').children) {
    button.setAttribute('aria-pressed', String(button.dataset.category === name));
  }
  $('categoryStatus').textContent = categoryLoading ? '正在读取分类节目…' : '';
  $('videoPrograms').scrollLeft = 0;
  renderPrograms();
  if (!name) return;
  const providers = categoryChoices().get(name) || [];
  const results = await Promise.allSettled(providers.map(async ({ sourceId, categoryId }) => {
    const key = sourceId + ':' + categoryId;
    const items = categoryCache.get(key) || await call('ReadCategory', sourceId, categoryId);
    if (request === categoryRequest) categoryCache.set(key, items);
    return items.map((item) => ({ item, sourceId }));
  }));
  if (request !== categoryRequest) return;
  categoryLoading = false;
  categoryEntries = results.flatMap((result) => result.status === 'fulfilled' ? result.value : []);
  $('categoryStatus').textContent = results.some((result) => result.status === 'rejected') ?
    (categoryEntries.length ? '部分订阅暂时无法加载此分类。' : '此分类暂时无法加载。') : '';
  renderPrograms();
}

function renderShelf(id, entries, count = 24) {
  const shelf = $(id);
  const items = entries.slice(0, count).map(({ item, sourceId }) => {
    const live = item.kind === 'live';
    const button = live ? row(item.name) : cover(item);
    if (live) button.prepend(glyph('source'));
    button.dataset.source = sourceId;
    button.dataset.url = item.url;
    button.onclick = () => {
      homeFocus = { id, url: item.url, sourceId };
      playFromSource(item, sourceId);
    };
    return button;
  });
  if (entries.length > count) {
    const more = row('显示更多');
    more.classList.add('shelf-more');
    more.onclick = () => {
      renderShelf(id, entries, count + 24);
      syncSelection();
      shelf.children[count]?.focus();
    };
    items.push(more);
  }
  const scroll = shelf.scrollLeft;
  shelf.replaceChildren(...items);
  shelf.hidden = !items.length;
  shelf.scrollLeft = scroll;
}

function renderPrograms() {
  const selected = shownSources();
  const query = $('search').value.trim().toLocaleLowerCase();
  const programs = { live: [], video: [] };
  const seen = new Set();
  const category = $('home').dataset.section === 'video' && activeCategory;
  const add = (item, sourceId) => {
    if (!(item.name + ' ' + (item.group || '')).toLocaleLowerCase().includes(query)) return;
    const key = item.kind + ':' + item.name.trim().toLocaleLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    programs[item.kind].push({ item, sourceId });
  };
  for (const source of selected) {
    for (const item of channelCache.get(source.id) || []) {
      if (!category || item.kind === 'live') add(item, source.id);
    }
  }
  if (category) for (const { item, sourceId } of categoryEntries) add(item, sourceId);
  if (!activeSource && !query) {
    const domestic = /^(?:CCTV[\s-]*\d|央视|中央电视)|卫视/i;
    programs.live.sort((a, b) => Number(domestic.test(b.item.name)) - Number(domestic.test(a.item.name)));
  }
  renderShelf('livePrograms', programs.live);
  renderShelf('videoPrograms', programs.video);
  for (const [kind, label] of [['live', '频道'], ['video', '影片']]) {
    const empty = $(kind + 'Empty');
    empty.hidden = !!programs[kind].length;
    const waiting = kind === 'video' && category ? categoryLoading : loading;
    empty.textContent = waiting ? '正在读取订阅…' : query ? '没有匹配的' + label + '。' :
      sources.length ? '当前订阅没有可显示的' + label + '。' :
      kind === 'live' ? '添加直播订阅后可选台观看。' : '添加影视订阅后可在这里选片。';
  }
  const failures = selected.filter((source) => sourceErrors.has(source.id));
  $('sourceStatus').textContent = failures.length === 1 ? failures[0].name + ' · ' + sourceErrors.get(failures[0].id) :
    failures.length ? failures.length + ' 条订阅读取失败，可切换来源查看或刷新。' : '';
  $('searchBox').hidden = !sources.length;
  $('refresh').disabled = loading;
  syncSelection();
}

function readSource(id) {
  if (!sourceLoads.has(id)) {
    const source = sources.find((candidate) => candidate.id === id);
    const reading = call('ReadSource', id)
      .then((items) => {
        if (!sources.includes(source)) return;
        channelCache.set(id, items);
        sourceErrors.delete(id);
      })
      .catch((error) => { if (sources.includes(source)) sourceErrors.set(id, message(error)); })
      .finally(() => sourceLoads.delete(id));
    sourceLoads.set(id, reading);
  }
  return sourceLoads.get(id);
}

async function activateSource(id, refresh = false) {
  const request = ++requestNumber;
  if (id !== activeSource) $('search').value = '';
  if (id !== activeSource || refresh) {
    ++categoryRequest;
    activeCategory = '';
    categoryEntries = [];
    categoryLoading = false;
    if (refresh) {
      categoryCatalog.clear();
      categoryCache.clear();
    }
  }
  activeSource = id;
  const pending = shownSources().filter((source) => refresh || !channelCache.has(source.id));
  loading = !!pending.length;
  renderSourceChoice();
  renderPrograms();
  if ($('home').dataset.section === 'video') void loadCategories();
  for (let index = 0; index < pending.length && request === requestNumber; index += 4) {
    await Promise.all(pending.slice(index, index + 4).map((source) => readSource(source.id)));
    if (request !== requestNumber) return;
    loading = index + 4 < pending.length;
    renderPrograms();
  }
}
$('refresh').onclick = () => {
  closeSourcePicker(true);
  void activateSource(activeSource, true);
};
$('search').oninput = renderPrograms;

function renderPluginChoice(selected = selectedPlugin) {
  const chosen = plugins.find((plugin) => plugin.id === selected) || plugins[0];
  selectedPlugin = chosen?.id || 'm3u';
  $('pluginValue').textContent = chosen?.name || '选择插件';
  $('pluginOptions').replaceChildren(...plugins.map((plugin) =>
    pickerOption(plugin.name, plugin.id === selectedPlugin, () => {
      closePluginPicker(true);
      renderPluginChoice(plugin.id);
    })));
}

function renderSavedSources() {
  const items = sources.map((source) => {
    const button = row(source.name);
    button.setAttribute('aria-current', String(source.id === editing));
    button.onclick = () => editSource(source);
    return button;
  });
  $('savedSources').replaceChildren(...items);
}

function editSource(source = null) {
  closePluginPicker();
  editing = source?.id || '';
  $('sourceTitle').textContent = editing ? '编辑订阅' : '添加订阅';
  $('sourceURL').value = source?.url || '';
  $('sourceName').value = source?.name || '';
  $('sourceMessage').textContent = '';
  $('removeSource').hidden = !editing;
  $('removeSource').textContent = '移除订阅';
  renderPluginChoice(source?.plugin || 'm3u');
  renderSavedSources();
}

function managerTab(tab) {
  closePluginPicker();
  const subscriptions = tab === 'subscriptions';
  $('subscriptionsTab').setAttribute('aria-pressed', String(subscriptions));
  $('pluginsTab').setAttribute('aria-pressed', String(!subscriptions));
  $('subscriptionsPanel').hidden = !subscriptions;
  $('pluginsPanel').hidden = subscriptions;
}

function openManager() {
  editSource(sources.find((source) => source.id === activeSource) || sources[0]);
  managerTab('subscriptions');
  $('sourceManager').showModal();
  if (!editing) $('sourceURL').focus();
}
$('manage').onclick = () => { closeSourcePicker(true); openManager(); };
$('newSource').onclick = () => { editSource(); $('sourceURL').focus(); };
$('subscriptionsTab').onclick = () => managerTab('subscriptions');
$('pluginsTab').onclick = () => {
  $('pluginMessage').textContent = '';
  renderInstalled();
  managerTab('plugins');
};

function setSourceBusy(busy) {
  for (const element of document.querySelectorAll('#subscriptionsPanel button, #sourceForm input')) {
    element.disabled = busy;
  }
}

$('sourceForm').onsubmit = async (event) => {
  event.preventDefault();
  const draft = { id: editing, name: $('sourceName').value, url: $('sourceURL').value, plugin: selectedPlugin };
  setSourceBusy(true);
  $('sourceMessage').textContent = '正在读取节目并保存…';
  try {
    const { source, items } = await call('SaveSource', draft);
    const index = sources.findIndex((item) => item.id === source.id);
    if (index < 0) sources.push(source);
    else sources[index] = source;
    channelCache.set(source.id, items);
    sourceErrors.delete(source.id);
    categoryCatalog.delete(source.id);
    categoryCache.clear();
    if (activeCategory) void selectCategory('');
    void activateSource(activeSource);
    $('sourceManager').close();
  } catch (error) {
    $('sourceMessage').textContent = message(error);
  } finally {
    setSourceBusy(false);
  }
};
$('removeSource').onclick = async () => {
  const button = $('removeSource');
  if (button.textContent === '移除订阅') {
    button.textContent = '确认移除';
    return;
  }
  const id = editing;
  setSourceBusy(true);
  try {
    await call('RemoveSource', id);
    sources = sources.filter((source) => source.id !== id);
    channelCache.delete(id);
    sourceErrors.delete(id);
    categoryCatalog.delete(id);
    categoryCache.clear();
    if (activeCategory) void selectCategory('');
    void activateSource(activeSource === id ? '' : activeSource);
    editSource();
  } catch (error) {
    $('sourceMessage').textContent = message(error);
  } finally {
    setSourceBusy(false);
  }
};

function renderInstalled() {
  const rows = [];
  for (const plugin of plugins) {
    const item = document.createElement('div');
    item.className = 'plugin';
    const title = document.createElement('strong');
    title.textContent = plugin.name;
    item.append(title);
    if (!plugin.removable) {
      const info = document.createElement('small');
      info.className = 'hint';
      info.textContent = '内置适配器';
      item.append(info);
    } else {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'quiet danger';
      remove.textContent = '移除';
      remove.onclick = async () => {
        if (remove.textContent === '移除') {
          remove.textContent = '确认移除';
          return;
        }
        remove.disabled = true;
        try {
          await call('RemovePlugin', plugin.id);
          plugins = plugins.filter((item) => item.id !== plugin.id);
          renderInstalled();
          renderPluginChoice();
          $('pluginMessage').textContent = '插件已移除。';
        } catch (error) {
          $('pluginMessage').textContent = message(error);
          remove.disabled = false;
          remove.textContent = '移除';
        }
      };
      item.append(remove);
    }
    rows.push(item);
  }
  $('installedPlugins').replaceChildren(...rows);
}
$('installPlugin').onclick = async () => {
  $('installPlugin').disabled = true;
  $('pluginMessage').textContent = '';
  try {
    const plugin = await call('InstallPlugin');
    if (!plugin) return;
    if (!plugins.some((item) => item.id === plugin.id)) plugins.push(plugin);
    renderInstalled();
    renderPluginChoice();
    $('pluginMessage').textContent = '已安装 ' + plugin.name;
  } catch (error) {
    $('pluginMessage').textContent = message(error);
  } finally {
    $('installPlugin').disabled = false;
  }
};

function timeLabel(seconds) {
  const whole = Math.max(0, Math.floor(seconds));
  const part = (value) => String(value).padStart(2, '0');
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  return (hours ? hours + ':' + part(minutes) : minutes) + ':' + part(whole % 60);
}
function setStatus(text) { $('status').textContent = text; }
function isCurrentMedia() { return !!current?.url && video.currentSrc === current.url; }

function setControl(button, icon, label) {
  $(button).title = label;
  $(button).setAttribute('aria-label', label);
  if (icon) $(icon[0]).setAttribute('href', icon[1]);
}

function syncPlayButton() {
  const paused = video.paused || video.ended;
  $('playToggle').disabled = !!current?.preparing;
  setControl('playToggle', ['playIcon', paused ? '#i-play' : '#i-pause'], current?.failed ? '重试播放' : paused ? '播放' : '暂停');
}

function syncTimeline() {
  const duration = isCurrentMedia() && Number.isFinite(video.duration) ? video.duration : 0;
  const position = duration > 0 ? video.currentTime : 0;
  seek.max = duration || 1;
  seek.value = position;
  seek.disabled = !duration;
  $('rewind').disabled = !duration;
  $('forward').disabled = !duration;
  seek.style.setProperty('--progress', duration ? (position / duration) * 100 + '%' : '0%');
  seek.setAttribute('aria-valuetext', timeLabel(position) + ' / ' + timeLabel(duration));
  $('elapsed').textContent = timeLabel(position);
  $('duration').textContent = timeLabel(duration);
}

function showPlaybackError(selection, reason) {
  selection.failed = true;
  selection.preparing = false;
  clearTimeout(selection.timer);
  video.pause();
  setStatus('播放失败');
  const canSwitch = !!selection.remaining.length;
  $('playbackErrorText').textContent = canSwitch ? '当前线路中断，切换后会保留播放进度。' : reason;
  $('switchLine').hidden = !canSwitch;
  $('playbackError').hidden = false;
  syncPlayButton();
}

function handlePlaybackFailure(selection) {
  if (current !== selection || selection.failed || $('player').hidden) return;
  if (!selection.started && selection.remaining.length) {
    selection.failed = true;
    void preparePlayback(selection, true);
  } else {
    showPlaybackError(selection, '当前节目没有可用线路。');
  }
}

function watchBuffer(selection) {
  if (!selection || selection.timer || selection.failed) return;
  selection.timer = setTimeout(() => {
    selection.timer = null;
    handlePlaybackFailure(selection);
  }, selection.started ? 14000 : 10000);
}

function startPlayback(selection) {
  $('playbackError').hidden = true;
  const address = selection.url;
  watchBuffer(selection);
  video.play().catch((error) => {
    if (current !== selection || selection.url !== address || $('player').hidden || error.name === 'AbortError') return;
    if (error.name === 'NotAllowedError') {
      clearTimeout(selection.timer);
      selection.timer = null;
      setStatus('点击播放开始观看');
    } else handlePlaybackFailure(selection);
  });
  syncPlayButton();
}

async function preparePlayback(selection, alternate = false) {
  const request = ++selection.request;
  clearTimeout(selection.timer);
  selection.timer = null;
  selection.url = '';
  selection.preparing = true;
  selection.failed = false;
  video.removeAttribute('src');
  video.load();
  $('playbackError').hidden = true;
  syncTimeline();
  syncPlayButton();
  setStatus(alternate ? '正在尝试备用线路…' : '正在检查线路…');
  const active = () => current === selection && selection.request === request && !$('player').hidden;
  while (selection.remaining.length) {
    const batch = selection.remaining.slice(0, 8);
    try {
      const route = await call('PreparePlayback', batch);
      if (!active()) return;
      selection.remaining.splice(route.index, 1);
      selection.url = route.url;
      selection.preparing = false;
      video.src = route.url;
      setStatus('正在载入…');
      startPlayback(selection);
      return;
    } catch (error) {
      if (!active()) return;
      selection.remaining.splice(0, batch.length);
      if (!selection.remaining.length) showPlaybackError(selection, message(error));
    }
  }
}

function togglePlayback() {
  if (!current || current.preparing) return;
  if (current.failed || video.error) {
    current.remaining = [...current.lines];
    current.resumeAt = current.position;
    void preparePlayback(current);
    return;
  }
  if (video.paused || video.ended) startPlayback(current);
  else video.pause();
}

function seekTo(position) {
  if (!isCurrentMedia() || current.item.kind === 'live' || !Number.isFinite(video.duration)) return;
  video.currentTime = Math.min(Math.max(position, 0), video.duration);
  syncTimeline();
}

function syncVolume() {
  const muted = video.muted || video.volume === 0;
  volume.value = muted ? 0 : video.volume;
  volume.style.setProperty('--progress', Number(volume.value) * 100 + '%');
  setControl('mute', ['volumeIcon', muted ? '#i-muted' : '#i-volume'], muted ? '开启声音' : '静音');
}

async function toggleFullscreen() {
  try {
    const stage = $('stage');
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (stage.requestFullscreen) await stage.requestFullscreen();
    else if (video.webkitSupportsFullscreen) video.webkitEnterFullscreen();
    else setStatus('当前窗口无法进入全屏');
  } catch {
    setStatus('当前窗口无法进入全屏');
  }
}

function showPlayer(visible) {
  if (visible) closeSourcePicker();
  $('player').hidden = $('watchHeading').hidden = !visible;
  $('home').hidden = $('homeHeading').hidden = $('sidebar').hidden = visible;
  document.body.dataset.view = visible ? 'player' : 'browse';
}

function goHome() {
  video.pause();
  if (current?.item.kind !== 'live') saveProgress(true);
  if (current) {
    clearTimeout(current.timer);
    current.request++;
    current.url = '';
  }
  video.removeAttribute('src');
  video.load();
  showPlayer(false);
  showRecent();
  $('home').scrollTop = homeScroll;
  const target = homeFocus && Array.from($(homeFocus.id).children).find((button) =>
    button.dataset.url === homeFocus.url && button.dataset.kind === homeFocus.kind &&
    button.dataset.source === homeFocus.sourceId);
  (target || document.querySelector('.side-nav [aria-current="page"]')).focus({ preventScroll: true });
}

$('back').onclick = goHome;
$('playToggle').onclick = video.onclick = togglePlayback;
$('switchLine').onclick = () => {
  if (!current?.remaining.length) return;
  current.resumeAt = current.position;
  void preparePlayback(current, true);
};
$('rewind').onclick = () => seekTo(video.currentTime - 10);
$('forward').onclick = () => seekTo(video.currentTime + 10);
seek.oninput = () => seekTo(Number(seek.value));
$('mute').onclick = () => {
  if (video.volume === 0) video.volume = .5;
  else video.muted = !video.muted;
};
volume.oninput = () => {
  video.volume = Number(volume.value);
  video.muted = false;
};
$('fullscreen').onclick = toggleFullscreen;
document.addEventListener('fullscreenchange', () => {
  const fullscreen = !!document.fullscreenElement;
  setControl('fullscreen', ['fullIcon', fullscreen ? '#i-unfull' : '#i-full'], fullscreen ? '退出全屏' : '全屏');
});
video.addEventListener('volumechange', syncVolume);
syncVolume();

function saveProgress(force) {
  if (!isCurrentMedia() || !current.started) return;
  const live = current.item.kind === 'live';
  if (!live && !Number.isFinite(video.duration)) return;
  if (!force && Date.now() - lastSaveAt < 5000) return;
  lastSaveAt = Date.now();
  const { name, url, kind, poster, group } = current.item;
  const item = { name, url, kind, poster, group, lines: current.lines.slice(0, 8), episodeName: current.episodeName,
    sourceId: current.sourceId, seconds: live || current.ended ? 0 : current.position };
  recent = [item, ...recent.filter((saved) => saved.url !== item.url || saved.kind !== item.kind)].slice(0, 24);
  writes = writes.then(() => call('SaveResume', item)).catch((error) => {
    if ($('player').hidden) $('sourceStatus').textContent = message(error);
    else setStatus(message(error));
  });
}

function episodeKey(name) {
  const number = String(name || '').match(/^(?:第\s*)?(\d{1,4})(?:\s*[集话期])?$/)?.[1];
  return number ? 'episode:' + Number(number) : String(name || '').toLowerCase();
}

function channelKey(name) {
  const normalized = name.trim().toLowerCase().replace(/\s+/g, '');
  const cctv = normalized.match(/^cctv-?(\d{1,2})(?!\d)/);
  return cctv ? 'cctv-' + cctv[1] : normalized;
}

function candidateLines(item, episode) {
  const lines = [];
  const seen = new Set();
  const add = (items) => {
    for (const line of items) {
      if (!line.url) continue;
      const key = [line.url, line.userAgent, line.referer, line.origin].join('\0');
      if (!seen.has(key)) {
        seen.add(key);
        lines.push(line);
      }
    }
  };
  add(episode?.lines || item.lines || [{ url: item.url }]);
  const lists = Array.from(channelCache.values());
  lists.push(categoryEntries.map(({ item }) => item));
  for (const list of lists) {
    for (const candidate of list) {
      if (candidate.kind !== item.kind) continue;
      if (item.kind === 'live' && channelKey(item.name) === channelKey(candidate.name)) {
        add(candidate.lines || [{ url: candidate.url }]);
      } else if (item.kind === 'video' && candidate.name === item.name) {
        const name = episode?.name || item.episodeName;
        const alternatives = candidate.episodes || [];
        const match = name ? alternatives.find((entry) => episodeKey(entry.name) === episodeKey(name)) : alternatives.length === 1 ? alternatives[0] : null;
        if (match) add(match.lines);
        else if (!name && !alternatives.length) add(candidate.lines || [{ url: candidate.url }]);
      }
      if (lines.length >= 16) return lines.slice(0, 16);
    }
  }
  return lines;
}

function findRecentProgram(item) {
  const list = channelCache.get(item.sourceId) || [];
  return list.find((program) => program.name === item.name &&
    (program.url === item.url || program.episodes?.some((episode) => episode.lines[0].url === item.url))) || item;
}

function play(item, sourceId = '', resumeAt = 0, episodeName = '') {
  if (current?.item.kind !== 'live' && !$('player').hidden) saveProgress(true);
  clearTimeout(current?.timer);
  const wasHome = !$('home').hidden;
  if (wasHome) homeScroll = $('home').scrollTop;
  const episode = item.episodes?.find((entry) => episodeKey(entry.name) === episodeKey(episodeName)) || item.episodes?.[0];
  const url = new URL(episode?.lines[0]?.url || item.url).href;
  const lines = candidateLines(item, episode);
  const selection = { item: { ...item, url }, program: item, sourceId, episodeName: episode?.name || episodeName,
    resumeAt, position: resumeAt, started: false, ended: false, url: '', lines, remaining: [...lines], request: 0 };
  current = selection;
  showPlayer(true);
  const live = item.kind === 'live';
  $('timeline').hidden = $('skipControls').hidden = live;
  $('liveBadge').hidden = !live;
  $('episodes').hidden = !(item.episodes?.length > 1);
  $('title').textContent = item.episodes?.length > 1 ? item.name + ' · ' + selection.episodeName : item.name;
  void preparePlayback(selection);
  syncSelection();
  if (wasHome) {
    $('back').focus({ preventScroll: true });
  }
}

function recentSeconds(item) {
  return recent.find((saved) => saved.url === new URL(item.url).href && saved.kind === item.kind)?.seconds || 0;
}

function playFromSource(item, sourceId) {
  const saved = item.kind === 'video' && recent.find((entry) => entry.kind === 'video' && entry.sourceId === sourceId && entry.name === item.name);
  play(item, sourceId, saved?.seconds || recentSeconds(item), saved?.episodeName);
}

$('episodes').onclick = () => {
  const { program, sourceId, episodeName } = current;
  const entries = program.episodes || [];
  $('episodeOptions').replaceChildren(...entries.map((episode) => {
    const button = row(episode.name);
    button.setAttribute('aria-current', String(episode.name === episodeName));
    button.onclick = () => {
      $('episodePicker').close();
      if (episode.name !== episodeName) play(program, sourceId, recentSeconds({ ...program, url: episode.lines[0].url }), episode.name);
    };
    return button;
  }));
  $('episodePicker').showModal();
  $('episodeOptions').querySelector('[aria-current="true"]')?.focus();
};

function nearbyLive() {
  if (current?.item.kind !== 'live') return { list: [], index: -1 };
  const list = channelCache.get(current.sourceId) || [];
  const seen = new Set();
  const live = list.filter((item) => {
    const name = item.name.trim().toLocaleLowerCase();
    if (item.kind !== 'live' || seen.has(name)) return false;
    seen.add(name);
    return true;
  });
  return { list: live, index: live.findIndex((item) => item.url === current.item.url && item.name === current.item.name) };
}

function syncSelection() {
  for (const button of document.querySelectorAll('.shelf button[data-source]')) {
    const selected = !!current && button.dataset.source === current.sourceId && button.dataset.url === current.item.url;
    button.setAttribute('aria-current', String(selected));
  }
  const { list: live, index } = nearbyLive();
  $('stepControls').hidden = index < 0 || live.length < 2;
  $('previous').disabled = index <= 0;
  $('next').disabled = index < 0 || index >= live.length - 1;
}

function stepChannel(delta) {
  const { list, index } = nearbyLive();
  if (index < 0 || !list[index + delta]) return;
  playFromSource(list[index + delta], current.sourceId);
}
$('previous').onclick = () => stepChannel(-1);
$('next').onclick = () => stepChannel(1);
for (const shelf of document.querySelectorAll('.shelf')) {
  shelf.onkeydown = (event) => {
    const target = event.target;
    let next = { ArrowLeft: target.previousElementSibling, ArrowRight: target.nextElementSibling,
      Home: shelf.firstElementChild, End: shelf.lastElementChild }[event.key];
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && getComputedStyle(shelf).display === 'grid') {
      const index = Array.from(shelf.children).indexOf(target);
      const columns = getComputedStyle(shelf).gridTemplateColumns.split(' ').length;
      next = shelf.children[index + (event.key === 'ArrowUp' ? -columns : columns)];
    }
    if (!next) return;
    event.preventDefault();
    next.focus();
  };
}

video.addEventListener('loadedmetadata', () => {
  if (!isCurrentMedia() || current.item.kind === 'live' || !Number.isFinite(video.duration)) return;
  if (current.resumeAt > 0 && current.resumeAt < video.duration) video.currentTime = current.resumeAt;
  current.resumeAt = 0;
  syncTimeline();
});
video.addEventListener('playing', () => {
  if (!isCurrentMedia()) return;
  clearTimeout(current.timer);
  current.timer = null;
  syncPlayButton();
  setStatus(current.item.kind === 'live' ? '正在直播' : '正在播放');
  if (!current.started || current.ended) {
    current.started = true;
    current.ended = false;
    saveProgress(true);
  }
});
video.addEventListener('pause', () => {
  syncPlayButton();
  if (!isCurrentMedia()) return;
  clearTimeout(current.timer);
  current.timer = null;
  if (!current.started || video.ended || current.failed) return;
  setStatus('已暂停');
  if (current.item.kind !== 'live' && !$('player').hidden) saveProgress(true);
});
video.addEventListener('seeked', () => {
  if (!isCurrentMedia() || current.item.kind === 'live') return;
  current.position = video.currentTime;
  saveProgress(true);
});
video.addEventListener('timeupdate', () => {
  if (!isCurrentMedia() || current.item.kind === 'live') return;
  current.position = video.currentTime;
  syncTimeline();
  saveProgress(false);
});
video.addEventListener('durationchange', syncTimeline);
video.addEventListener('ended', () => {
  if (!isCurrentMedia()) return;
  clearTimeout(current.timer);
  current.timer = null;
  current.ended = true;
  syncPlayButton();
  if (current.item.kind !== 'live') saveProgress(true);
  setStatus('播放结束');
});
video.addEventListener('waiting', () => {
  if (!isCurrentMedia() || video.paused || current.failed) return;
  setStatus('正在缓冲…');
  watchBuffer(current);
});
video.addEventListener('error', () => { if (isCurrentMedia()) handlePlaybackFailure(current); });

$('videoForm').onsubmit = async (event) => {
  event.preventDefault();
  $('openButton').disabled = true;
  $('videoMessage').textContent = '正在打开…';
  try {
    const item = await call('OpenVideo', $('address').value);
    $('openVideo').close();
    $('videoMessage').textContent = '';
    if ($('player').hidden) homeFocus = null;
    play(item, '', recentSeconds(item));
  } catch (error) {
    $('videoMessage').textContent = message(error);
  } finally {
    $('openButton').disabled = false;
  }
};

function applyAppearance(theme, accent) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.accent = accent;
}

function appearanceSelection() {
  const { theme, accent } = appearanceForm.elements;
  return [theme.value, accent.value];
}

appearanceForm.onchange = () => applyAppearance(...appearanceSelection());
appearance.addEventListener('close', () => applyAppearance(...savedAppearance));
appearance.addEventListener('cancel', (event) => {
  if ($('saveAppearance').disabled) event.preventDefault();
});
appearanceForm.onsubmit = async (event) => {
  event.preventDefault();
  if ($('saveAppearance').disabled) return;
  const values = appearanceSelection();
  const controls = appearanceForm.querySelectorAll('fieldset, button');
  for (const control of controls) control.disabled = true;
  try {
    await call('Appearance', ...values);
    savedAppearance = values;
    $('appearanceMessage').textContent = '';
    appearance.close();
  } catch (error) {
    $('appearanceMessage').textContent = message(error);
  } finally {
    for (const control of controls) control.disabled = false;
  }
};

document.addEventListener('keydown', (event) => {
  if (document.querySelector('dialog[open]')) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f' && !$('home').hidden && !$('searchBox').hidden) {
    event.preventDefault();
    $('search').focus();
  } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'o') {
    event.preventDefault();
    $('openVideo').showModal();
  } else if (event.key === 'Escape' && !$('player').hidden && !document.fullscreenElement) {
    goHome();
  } else if (!$('player').hidden && !event.target.closest?.('input, select, video') && !event.metaKey && !event.ctrlKey && !event.altKey) {
    if (event.key === '[') stepChannel(-1);
    if (event.key === ']') stepChannel(1);
    if (event.key.toLowerCase() === 'f') toggleFullscreen();
    if (event.key === ' ' && !event.target.closest?.('button')) {
      event.preventDefault();
      togglePlayback();
    }
  }
});

Promise.all([call('State'), call('Plugins')]).then(([state, installed]) => {
  sources = state.sources || [];
  plugins = installed;
  savedAppearance = [state.theme || 'system', state.accent || 'gold'];
  if (!appearance.open) applyAppearance(...savedAppearance);
  recent = state.recent || [];
  showRecent();
  void activateSource('');
}).catch((error) => { $('sourceStatus').textContent = message(error); });
