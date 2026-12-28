import { pageFullscreen } from './page-fullscreen.mjs';
import { attach, keep, clearClips } from './local-player.mjs';
import { management } from './management.mjs';
import { api, setupIssue, usernameOf } from '/shared/api.mjs';

const $ = (id) => document.getElementById(id);
const video = document.querySelector('video');
const exitPageFullscreen = pageFullscreen(video);
let token = sessionStorage.getItem('banana.device') || localStorage.getItem('banana.device');
let lastReported;
let view = 'all',
  page = 1,
  current,
  playing,
  hls,
  generation = 0;
const message = (value) => {
  $('notice').textContent = value;
};
const clock = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
function show(id) {
  if (id !== 'detail') exitPageFullscreen();
  for (const section of document.querySelectorAll('main>section')) section.hidden = section.id !== id;
  $('browseNav').hidden = id !== 'library';
  $('space').hidden = id === 'connect';
  $('device').hidden = id === 'connect';
  if (id === 'connect') $('settings').close();
  if (id === 'connect') {
    $('profile').textContent = '';
    $('metrics').replaceChildren();
    $('sources').replaceChildren();
    $('query').value = '';
    $('cards').replaceChildren();
    releaseCovers();
    view = 'all';
    page = 1;
  }
  message('');
}
async function request(path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (grant && path !== api.account) headers['X-Space'] = grant;
  const active = token,
    scope = grant;
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers,
    body: JSON.stringify(body),
    keepalive: path === api.progress || body?.action === 'lock',
    signal: AbortSignal.timeout(
      path === api.admin
        ? 240000
        : path === api.play && pref.switchLine && $('line').length > 1
          ? 14000
          : 40000,
    ),
  });
  if (active !== token || scope !== grant) throw Error('已切换模式');
  if (!response.ok && path === api.account && body?.action === 'setup') {
    if (response.status === 403)
      throw Error('首次设置授权已失效。请在 Mac mini 重新双击「管理中心.command」。');
    if (response.status === 409) throw Error('首次设置状态已变化，请刷新页面后登录或重新打开设置链接。');
    if (response.status === 400) throw Error('请检查用户名、登录密码和模式 PIN，密码和 PIN 不能相同。');
    throw Error('管理员账号创建失败（' + response.status + '），请刷新后重试。');
  }
  if (response.status === 401) {
    forgetToken();
    reset();
    await start();
    throw Error('请重新登录');
  }
  if (response.status === 423) {
    reset();
    await start();
    throw Error('Banana 模式已锁定');
  }
  if (path === api.admin && !response.ok) {
    const message = {
      400: '请检查地址、类型和凭据，内网媒体库需先在服务器允许该地址。',
      409: '该地址已存在，请在来源列表查看。',
      422: '读取不到可用的视频，请检查目录、权限和账号。',
      424: '目录可读，但未解码出视频首帧，已跳过。',
      426: '请在 Mac mini 本机或 HTTPS 页面填写凭据。',
      503: '检测服务正忙，请稍后再试。',
    }[response.status];
    if (message) throw Error(message);
  }
  if (response.status === 403) throw Error('账号、密码或模式 PIN 不正确，或权限不足。');
  if (response.status === 409) throw Error('设置已变化，请刷新后重试。');
  if (response.ok && grant) touch();
  if (!response.ok)
    throw Error(
      response.status === 429 ? '操作太频繁，请稍后重试。' : '请求失败，请检查来源或选择其他线路。',
    );
  return path === api.cover ? response.blob() : response.json();
}
function run(task) {
  return (event) => {
    event?.preventDefault();
    task(event).catch((error) => {
      if ($('unlock').open) $('pinError').textContent = error.message;
      else if ($('settings').open) $('feedback').textContent = error.message;
      else message(error.message);
    });
  };
}
function element(tag, value, style) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (style) node.className = style;
  return node;
}
function sources(data) {
  const hidden = data.hidden || [];
  const isPrivate = data.profile === 'private';
  $('chartTab').hidden = isPrivate;
  $('credits').hidden = isPrivate;
  const label = isPrivate ? '扩展数据源' : '媒体来源';
  $('sourceHeading').textContent = label;
  $('sources').setAttribute('aria-label', label);
  $('engine').hidden = !isPrivate;
  const selected = $('sources').value;
  $('sources').replaceChildren(
    new Option('全部来源', ''),
    ...data.sources.map(
      (s) => new Option(s.name + (s.check && s.check.search === false ? ' · 仅浏览' : ''), s.id),
    ),
  );
  if (data.sources.some((s) => s.id === selected)) $('sources').value = selected;
  $('status').textContent = isPrivate
    ? '扩展数据源 · ' + data.sources.length
    : data.sources.length + ' 个来源';
  $('summary').textContent =
    data.sources.length + ' 个可选' + (hidden.length ? ' · ' + hidden.length + ' 个已过滤' : '');
  const rows = $('metrics');
  rows.replaceChildren();
  for (const entry of [...data.sources, ...hidden]) {
    const { name, health: h, check: c } = entry;
    const row = element('div', '', 'metric');
    const unavailable = hidden.includes(entry);
    const title = element('b', name + (h.lastOk ? ' · ' + h.score + ' 分' : ''));
    const rate = h.plays ? '首段 ' + Math.round((100 * h.started) / h.plays) + '%' : '';
    const stat =
      c && c.search !== undefined
        ? [
            c.search ? '可搜索' : c.searchStatus === 'UNSUPPORTED' ? '无搜索功能' : '搜索未通过',
            c.decoded
              ? '已解码'
              : c.play
                ? '已读取媒体'
                : [c.searchStatus, c.feedStatus, c.playStatus].includes('LOGIN_REQUIRED')
                  ? '需登录'
                  : [c.playStatus, c.feedStatus].includes('CLOUDFLARE')
                    ? '需站点验证'
                    : c.failure === 'busy'
                      ? '服务繁忙，稍后复查'
                      : c.failure === 'timeout'
                        ? '检测超时'
                        : {
                            search: '未找到测试影片',
                            detail: '详情未通过',
                            resolve: '线路未解析',
                            decode: '解码未通过',
                          }[c.stage] || '播放未通过',
          ].join(' · ')
        : [
            h.requests ? h.latency + ' ms' : '待访问',
            h.requests ? '失败 ' + h.failures + '/' + h.requests : '',
            rate,
          ]
            .filter(Boolean)
            .join(' · ');
    row.append(
      title,
      element('small', stat),
      element(
        'span',
        unavailable
          ? h.retry
            ? '等待复查'
            : c?.pending
              ? '复查中'
              : '已过滤'
          : h.retry
            ? '复查中'
            : c && !c.search
              ? '仅浏览'
              : c
                ? '可用'
                : h.requests
                  ? '已访问'
                  : '待检测',
        unavailable || h.retry ? 'dim' : '',
      ),
    );
    if (entry.loginUrl) {
      const a = element('a', '去官网登录 ↗');
      a.href = entry.loginUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      row.append(a, element('small', '仅在官网登录，账号不会同步到 Banana TV。'));
    }
    rows.append(row);
  }
}
const link = new URLSearchParams(location.hash.slice(1));
if (location.hash) history.replaceState(null, '', location.pathname);
const account = (action, body = {}) => request(api.account, { ...body, action });
let library,
  grant = '',
  setup = false,
  category = '',
  facets = {},
  pref = {},
  expiry;
const titleNames = {
  minimum: '评分下限',
  ratingSource: '评分来源',
  votes: '评价人数',
  availability: '播放记录',
  genre: '类型',
  area: '地区',
  year: '年份',
  quality: '清晰度',
  sort: '排序',
};
function touch() {
  clearTimeout(expiry);
  if (grant) expiry = setTimeout(() => location.reload(), 1800000);
}
function reset() {
  exitPageFullscreen();
  generation++;
  selectedCard = null;
  stop(false);
  clearTimeout(expiry);
  grant = '';
  view = 'all';
  page = 1;
  category = '';
  current = null;
  library = null;
  facets = {};
  $('picker').close();
  $('pickSource').textContent = '全部来源';
  $('query').value = '';
  $('pass').value = '';
  for (const id of [
    'shelves',
    'history',
    'categories',
    'filters',
    'activeFilters',
    'cards',
    'metrics',
    'pickerList',
    'routes',
    'episodeGrid',
    'sourceList',
    'sources',
    'episode',
    'line',
    'title',
    'description',
    'preview',
    'rankingRows',
    'showInfo',
  ])
    $(id).replaceChildren();
  releaseCovers();
  $('settings').close();
  $('unlock').close();
}
function forgetToken() {
  clearClips();
  localStorage.removeItem('banana.device');
  sessionStorage.removeItem('banana.device');
  token = null;
}
async function lock() {
  const old = grant;
  reset();
  if (old) await account('lock').catch(() => {});
  await start();
}
async function metrics() {
  const key = token,
    space = grant;
  const data = await request(api.sources);
  if (key !== token || space !== grant) return;
  library = data;
  pref = data.preferences;
  $('profile').textContent = data.admin ? '管理中心' : '设备';
  $('space').textContent = grant ? '退出模式' : 'Banana 模式';
  sources(data);
  renderCategories();
  renderHistory();
}
const manage = management({ $, request, run, account, element, reload: metrics, lock });
$('device').onclick = run(() => manage(library, 'devices'));
$('status').onclick = run(() => {
  $('picker').close();
  return manage(library, 'sources');
});
$('space').onclick = run(async () => {
  if (grant) return lock();
  $('pass').value = '';
  $('pinError').textContent = '';
  $('unlock').showModal();
  $('pass').focus();
});
$('cancelPin').onclick = () => $('unlock').close();
$('pinForm').onsubmit = run(async () => {
  const result = await account('unlock', { pin: $('pass').value });
  reset();
  grant = result.grant;
  touch();
  await start();
});
async function start() {
  const status = await account('status', { key: link.get('setup') });
  if (!status.initialized || !token) {
    show('connect');
    setup = !status.initialized;
    $('pair').hidden = setup && !status.canSetup;
    $('welcome').textContent = setup ? '设置 Banana TV' : '登录 Banana TV';
    $('hint').textContent = setup
      ? status.canSetup
        ? '用户名可用中文或邮箱。登录密码至少 8 位，模式 PIN 用 4 至 8 位数字，两者不能相同。'
        : '请在原来已配对的私人浏览器中设置账号，或在 Mac mini 双击「管理中心.command」。'
      : '用管理员账号登录。电视请在管理中心添加。';
    $('newPin').hidden = !setup;
    $('newPin').required = setup;
    $('pair').elements.password.autocomplete = setup ? 'new-password' : 'current-password';
    $('sign').textContent = setup ? '创建管理员账号' : '登录';
    return;
  }
  await metrics();
  if (!library) return;
  if (link.has('tv') && library.admin) {
    const id = link.get('tv');
    link.delete('tv');
    if (confirm('允许刚才扫码的电视加入 Banana TV？Banana 模式仍需 PIN。')) {
      try {
        await account('approve', { id });
        alert('电视已获准连接。');
      } catch {
        alert('二维码已过期，请在电视上重新生成。');
      }
    }
  }
  await browse();
}
function clearFormError() {
  $('formError').hidden = true;
  for (const field of $('pair').querySelectorAll('[aria-invalid]')) field.removeAttribute('aria-invalid');
}
$('pair').oninput = clearFormError;
$('pair').onsubmit = run(async () => {
  if ($('sign').disabled) return;
  clearFormError();
  const form = $('pair');
  const values = Object.fromEntries(new FormData(form));
  values.username = usernameOf(values.username);
  const issue = setup
    ? setupIssue(values)
    : !values.username
      ? ['username', '请输入用户名。']
      : !values.password
        ? ['password', '请输入登录密码。']
        : null;
  const feedback = $('formError');
  if (issue) {
    const field = form.elements.namedItem(issue[0]);
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', 'formError');
    field.after(feedback);
    feedback.textContent = issue[1];
    feedback.hidden = false;
    field.focus();
    return;
  }
  let result;
  $('sign').disabled = true;
  try {
    result = await account(setup ? 'setup' : 'login', { ...values, key: link.get('setup') });
  } catch (error) {
    $('sign').before(feedback);
    feedback.textContent =
      error instanceof TypeError ? '无法连接 Banana TV，请检查网络后重试。' : error.message;
    feedback.hidden = false;
    return;
  } finally {
    $('sign').disabled = false;
  }
  forgetToken();
  token = result.token;
  ($('remember').checked ? localStorage : sessionStorage).setItem('banana.device', token);
  $('pair').reset();
  link.delete('setup');
  await start();
});
$('logout').onclick = run(async () => {
  stop();
  await account('logout');
  reset();
  forgetToken();
  await start();
});
function chip(value, active, fn) {
  const button = element('button', value);
  button.setAttribute('aria-pressed', String(active));
  button.onclick = run(fn);
  return button;
}
function renderHistory() {
  const list = library.history || [];
  $('history').replaceChildren(
    ...list.map((q) =>
      chip(q, false, async () => {
        $('query').value = q;
        await search();
      }),
    ),
  );
  if (list.length)
    $('history').append(
      chip('清除记录', false, async () => {
        await request(api.clear, {});
        library.history = [];
        renderHistory();
      }),
    );
}
function renderCategories() {
  $('categories').replaceChildren(
    ...['', ...library.categories.filter((name) => name !== '直播')].map((c) =>
      chip(c || '全部', category === c, async () => {
        category = c;
        view = 'all';
        facets = {};
        page = 1;
        $('query').value = '';
        $('sources').value = '';
        renderCategories();
        await browse();
      }),
    ),
  );
}
function renderFilters(data) {
  $('filters').replaceChildren();
  const entries = Object.entries(titleNames).filter(([key]) => data.facets[key]?.length || facets[key]);
  if (!entries.length) return;
  const tools = element('div', '', 'filterTools');
  $('filters').append(tools);
  const applyFacet = async (key, value) => {
    facets[key] = value;
    page = 1;
    await browse();
  };
  for (const sort of data.facets.sort || []) {
    const on = facets.sort === sort;
    tools.append(chip(sort === '评分' ? '高分' : sort, on, () => applyFacet('sort', on ? '' : sort)));
  }
  const selected = Object.entries(facets).filter(([key, value]) => key !== 'sort' && value);
  const filterButton = chip('筛选', selected.length > 0, async () => {
    const draft = { ...facets };
    openPicker('筛选影片');
    for (const [key, title] of entries) {
      const group = element('div', '', 'pillGroup');
      const options = [...new Set(['', ...(data.facets[key] || []), facets[key] || ''])];
      for (const v of options) {
        const choice = chip(v || '不限', (draft[key] || '') === v, async () => {
          draft[key] = v;
          for (const b of group.children) b.setAttribute('aria-pressed', String(b === choice));
        });
        group.append(choice);
      }
      $('pickerList').append(element('h3', title), group);
    }
    const apply = chip('查看结果', false, async () => {
      facets = draft;
      page = 1;
      $('picker').close();
      await browse();
    });
    apply.className = 'primary apply';
    $('pickerList').append(apply);
  });
  filterButton.prepend($('filterIcon').content.cloneNode(true));
  $('filters').append(filterButton);
  for (const [key, value] of selected) {
    const remove = chip(value + ' ×', false, () => applyFacet(key, ''));
    remove.setAttribute('aria-label', '移除' + titleNames[key] + '条件 ' + value);
    $('activeFilters').append(remove);
  }
  if (selected.length > 1)
    $('activeFilters').append(chip('重置', false, async () => {
      facets = {};
      page = 1;
      await browse();
    }));
}
function openPicker(title) {
  $('status').hidden = true;
  $('pickerTitle').textContent = title;
  $('pickerList').replaceChildren();
  $('picker').showModal();
  $('picker').scrollTop = 0;
}
$('dismissPicker').onclick = () => $('picker').close();
function pickOptions(select, title) {
  openPicker(title);
  $('status').hidden = select !== $('sources');
  const group = element('div', '', 'pillGroup');
  for (const option of select.options) {
    group.append(
      chip(option.text, option.selected, async () => {
        $('picker').close();
        if (option.selected) return;
        select.selectedIndex = option.index;
        select.dispatchEvent(new Event('change'));
      }),
    );
  }
  $('pickerList').append(group);
  group.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
}
// Keep the full category rail available on narrow screens.
const phoneLayout = matchMedia('(max-width: 600px)');
function positionSourcePicker() {
  const row = phoneLayout.matches ? $('browseNav') : $('categories').parentElement;
  row.append($('pickSource'));
}
phoneLayout.addEventListener('change', positionSourcePicker);
positionSourcePicker();
$('pickSource').onclick = () => pickOptions($('sources'), '选择来源');
$('allEpisodes').onclick = () => pickOptions($('episode'), '全部选集');
function home(data) {
  const recent = data.shelves.find((shelf) => shelf.title === '继续观看');
  if (!recent?.items.length) return;
  const row = element('div', '', 'rail shelf');
  const heading = element('div', '', 'resumeHeading');
  heading.append(element('h2', recent.title));
  for (const [direction, label] of [[-1, '上一组'], [1, '下一组']]) {
    const arrow = element('button', direction < 0 ? '‹' : '›');
    arrow.setAttribute('aria-label', label);
    arrow.onclick = () => row.scrollBy({ left: direction * row.clientWidth * 0.8, behavior: 'smooth' });
    if (recent.items.length > 1) heading.append(arrow);
  }
  row.append(...recent.items.map(card));
  $('shelves').append(heading, row);
}
async function search() {
  view = 'all';
  page = 1;
  category = '';
  facets = {};
  renderCategories();
  await browse();
}
const covers = new Set();
const coverRequests = new Map();
let busyCovers = 0;
const waiting = [];
async function fetchCover(id) {
  if (busyCovers >= 3) await new Promise((resolve) => waiting.push(resolve));
  busyCovers++;
  try {
    if (!coverRequests.has(id)) return null;
    return await request(api.cover, { id });
  } finally {
    busyCovers--;
    waiting.shift()?.();
  }
}
const observer = new IntersectionObserver(
  (entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      const id = target.dataset.id;
      if (!coverRequests.has(id))
        coverRequests.set(
          id,
          Promise.resolve().then(() => fetchCover(id)),
        );
      coverRequests
        .get(id)
        .then((blob) => {
          if (!blob || !target.isConnected) return;
          const image = new Image();
          image.alt = '';
          const url = URL.createObjectURL(blob);
          covers.add(url);
          image.onload = () => target.replaceWith(image);
          image.src = url;
        })
        .catch(() => {}); // The title artwork stays in place if a cover is unavailable.
    }
  },
  { rootMargin: '200px 0px' },
);
function releaseCovers() {
  coverRequests.clear();
  observer.disconnect();
  for (const url of covers) URL.revokeObjectURL(url);
  covers.clear();
  $('preview').replaceChildren();
}
let listY = 0,
  selectedCard;
function loading(text = '') {
  $('loading').textContent = text;
  $('loading').hidden = !text;
}
function overlay(text) {
  loading();
  $('play').disabled = false;
  $('play').textContent = text;
  $('play').hidden = false;
}
function updateCaption(button, item) {
  const caption = button.querySelector('small');
  button.setAttribute('aria-label', (item.seconds ? '继续观看 ' : '播放 ') + item.name);
  caption.textContent = [
    item.seconds ? clock(item.seconds) : '',
    item.year || item.category,
    item.genre || item.area || item.source,
    item.verified ? '近 7 天播过' : '',
    item.favorite ? '已收藏' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
function seriesInfo(item) {
  const box = $('showInfo');
  box.hidden = true;
  box.replaceChildren();
  if (!item.series || grant) return;
  request(api.show, { id: item.id })
    .then((data) => {
      if (current?.id !== item.id || !data.url || grant) return;
      const link = element('a', 'TVmaze ↗');
      link.href = data.url;
      link.rel = 'noreferrer';
      link.target = '_blank';
      const detail = element('details', '');
      detail.append(element('summary', data.name + ' · ' + data.seasons + ' 季 · 分集资料'));
      detail.ontoggle = () => {
        if (!detail.open || detail.childElementCount > 1) return;
        const list = element('ol', '');
        for (const [season, number, name] of data.episodes)
          list.append(element('li', 'S' + season + ' E' + number + '  ' + name));
        detail.append(list);
      };
      box.replaceChildren(detail, link);
      box.hidden = false;
    })
    .catch(() => {
      /* Optional show notes must never interrupt playback. */
    });
}
function card(item) {
  const button = document.createElement('button');
  button.className = 'card';
  button.setAttribute('aria-label', (item.seconds ? '继续观看 ' : '播放 ') + item.name);
  const art = document.createElement(item.poster ? 'img' : 'span');
  button.dataset.tone = String(parseInt(item.id.slice(0, 2), 16) % 6);
  if (item.poster) {
    art.src = item.poster;
    art.alt = '';
  } else {
    art.className = 'art';
    const mark = item.name.match(/^[A-Za-z]{2,10}-[0-9]+/)?.[0] || Array.from(item.name).slice(0, 5).join('');
    art.append(element('span', mark), element('i', item.kind === 'live' ? 'LIVE' : '▶'));
  }
  const title = document.createElement('b'),
    caption = document.createElement('small');
  title.textContent = item.name;
  button.dataset.movie = item.id;
  button.append(art, title, caption);
  if (item.score > 0) {
    const badge = element('span', '★ ' + item.score, 'scoreBadge');
    badge.title = (item.ratingSource || '片源评分') + (item.votes ? ' · ' + item.votes.toLocaleString() + ' 人评价' : '');
    button.append(badge);
  }
  updateCaption(button, item);
  if (item.hasCover) {
    art.dataset.id = item.id;
    observer.observe(art);
  }
  button.onclick = run(async () => {
    const key = ++generation;
    listY = window.scrollY;
    selectedCard = button;
    history.pushState({ watch: true }, '');
    show('detail');
    current = null;
    $('title').textContent = item.name;
    $('description').textContent = '';
    $('showInfo').hidden = true;
    $('choices').hidden = $('favorite').hidden = $('nextClip').hidden = $('play').hidden = true;
    $('preview').dataset.tone = button.dataset.tone;
    $('preview').replaceChildren(button.firstElementChild.cloneNode(true));
    window.scrollTo(0, 0);
    loading('正在加载影片…');
    try {
      const data = await request(api.detail, { id: item.id });
      if (key !== generation) return;
      current = data;
    } catch (error) {
      if (key !== generation) return;
      loading('影片加载失败，请返回选择其他来源');
      throw error;
    }
    $('favorite').hidden = false;
    $('title').textContent = current.name;
    seriesInfo(current);
    $('description').textContent = [
      current.source,
      current.category,
      current.year,
      current.area,
      current.credit,
      current.quality,
      current.ratingSource ? current.ratingSource + ' ' + current.score : '',
      current.votes ? current.votes.toLocaleString() + ' 人评分' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    $('episode').replaceChildren(...current.episodes.map((ep, i) => new Option(ep.name, String(i))));
    $('episode').selectedIndex = current.episodes[current.episode] ? current.episode : 0;
    choices();
    updateFavorite();
    if (!$('play').disabled) await play();
    else loading('暂无可播放线路');
  });
  return button;
}
let board = '高分榜',
  chartFilters = {};
async function rankings(key) {
  const low = board === '冷门佳片';
  $('boards').replaceChildren(
    ...['高分榜', '人气榜', '冷门佳片', '年代榜'].map((name) =>
      chip(name, board === name, async () => {
        board = name;
        page = 1;
        chartFilters = name === '年代榜' ? { decade: 2010 } : {};
        await browse();
      }),
    ),
  );
  $('rankingRows').replaceChildren();
  $('chartFilters').replaceChildren();
  $('chartHint').textContent = '';
  const data = await request(api.charts + '?' + new URLSearchParams({ chart: board, page, ...chartFilters }));
  if (key !== generation) return;
  if (data.unavailable) return message('本地评分库正在准备中。');
  const decades = [2020, 2010, 2000, 1990, 1980, 1970, 1960, 1950, 1940, 1930, 1920];
  const settings = [
    ['scope', '片源', ['已收录', '最近播过']],
    ['kind', '分类', ['电影', '剧集']],
    ['genre', '类型', data.genres],
    ['decade', '年代', decades],
    ['min', '最低评分', [7, 8, 8.5, 9]],
    ...(low ? [] : [['count', '评价人数', [10000, 50000, 100000, 500000]]]),
  ];
  for (const [key, label, values] of settings) {
    const format = (v) =>
      key === 'decade'
        ? v + ' 年代'
        : key === 'min'
          ? v + ' 分以上'
          : key === 'count'
            ? v / 10000 + ' 万人以上'
            : v;
    const active = chartFilters[key];
    $('chartFilters').append(
      chip(active ? format(active) : label + ' ⌄', !!active, async () => {
        openPicker(label);
        const group = element('div', '', 'pillGroup');
        for (const value of key === 'decade' && board === '年代榜' ? values : ['', ...values]) {
          group.append(
            chip(
              value ? format(value) : key === 'count' ? '默认 5 万人以上' : '不限',
              (active || '') === value,
              async () => {
                chartFilters[key] = value;
                page = 1;
                $('picker').close();
                await browse();
              },
            ),
          );
        }
        $('pickerList').append(group);
      }),
    );
  }
  $('chartHint').textContent =
    'IMDb · ' +
    (low
      ? '7.5 分起，1,000 至 9,999 人评分'
      : (board === '人气榜' ? '按评分人数排序' : '按评分排序') +
        '，至少 ' +
        (chartFilters.count || 50000) / 10000 +
        ' 万人评分') +
    ' · ' +
    new Date(data.updated).toLocaleDateString() +
    ' 更新';
  for (const [i, item] of data.items.entries()) {
    const rank = i + 1 + (page - 1) * 24;
    const row = element('button', '', 'rankRow');
    const info = element('span', '', 'rankInfo');
    info.append(
      element('b', item.name),
      element('small', [item.year, item.category, item.votes.toLocaleString() + ' 人评分'].join(' · ')),
    );
    row.append(
      element('span', String(rank).padStart(2, '0'), 'rankNumber'),
      info,
      element('strong', '★ ' + item.score.toFixed(1)),
      element(
        'span',
        item.id
          ? item.season
            ? '第 ' + item.season + ' 季'
            : item.verified
              ? '最近播过'
              : '已收录'
          : '找片源',
        'rankState',
      ),
    );
    if (item.id) {
      row.classList.add('available');
      row.onclick = () => {
        const target = card({ ...item, ratingSource: 'IMDb', hasCover: false, source: 'IMDb' });
        target.click();
        selectedCard = row;
      };
    } else
      row.onclick = run(async () => {
        $('query').value = item.name;
        $('sources').value = '';
        await search();
      });
    $('rankingRows').append(row);
  }
  $('pages').hidden = page === 1 && !data.hasMore;
  $('page').textContent = String(page);
  $('prev').disabled = page === 1;
  $('next').disabled = !data.hasMore;
  message(data.items.length ? '' : '没有符合条件的影片，试试放宽筛选。');
}
async function browse(refreshing = false) {
  stop();
  const key = ++generation;
  show('library');
  $('shelves').replaceChildren();
  $('filters').replaceChildren();
  $('activeFilters').replaceChildren();
  $('history').hidden = true;
  $('categories').hidden = view !== 'all';
  if (!category) $('categories').scrollLeft = 0;
  for (const button of document.querySelectorAll('[data-view]'))
    button.setAttribute('aria-pressed', String(view === button.dataset.view));
  releaseCovers();
  $('cards').replaceChildren();
  $('pages').hidden = true;
  $('collection').textContent = '';
  message('正在加载…');
  const selected = $('sources').selectedOptions[0];
  $('pickSource').textContent = (selected?.text || '全部来源') + ' ⌄';
  const inCharts = view === 'charts';
  $('rankings').hidden = !inCharts;
  $('collection').parentElement.hidden = inCharts;
  $('pickSource').hidden = inCharts;
  $('library').classList.toggle('charts', inCharts);
  if (inCharts) return rankings(key);
  if (view === 'all' && selected?.text.endsWith(' · 仅浏览') && $('query').value.trim())
    return message('此来源仅支持浏览，请清空关键词或切换来源。');
  const data = await request(
    api.catalog +
      '?' +
      new URLSearchParams({
        view,
        page,
        category,
        ...facets,
        q: $('query').value,
        source: $('sources').value,
      }),
  );
  if (key !== generation) return;
  renderFilters(data);
  if (
    view === 'all' &&
    page === 1 &&
    !category &&
    !$('query').value.trim() &&
    !$('sources').value &&
    !Object.values(facets).some(Boolean)
  )
    home(data);
  const q = $('query').value.trim();
  if (q) {
    library.history = [q, ...library.history.filter((v) => v !== q)].slice(0, 12);
    renderHistory();
  }
  $('collection').textContent = $('query').value.trim()
    ? '搜索结果'
    : { recent: '继续观看', favorites: '我的收藏', all: category || '全部影片' }[view];
  if (data.total) $('collection').append(element('small', data.total.toLocaleString()));
  $('cards').replaceChildren(...data.items.map(card));
  $('pages').hidden = page === 1 && !data.hasMore;
  $('page').textContent = String(page);
  $('prev').disabled = page === 1;
  $('next').disabled = !data.hasMore;
  if (data.pending) {
    message('正在补充其他来源…');
    const refresh = element('button', '更新片单');
    refresh.onclick = run(browse);
    $('notice').append(refresh);
    if (!data.items.length && !refreshing) {
      setTimeout(() => {
        if (key === generation) browse(true).catch((e) => message(e.message));
      }, 2500);
    }
    return;
  }
  message(
    data.failures.length && !data.items.length
      ? '以下来源暂时不可用：' + data.failures.join('、')
      : data.items.length
        ? ''
        : '暂无内容，请切换来源或搜索条件。',
  );
}
$('back').onclick = () => history.back();
window.addEventListener('popstate', () => {
  if ($('detail').hidden) return;
  stop();
  if (current) {
    for (const card of document.querySelectorAll('.card[data-movie]')) {
      if (card.dataset.movie === current.id) updateCaption(card, current);
    }
  }
  show('library');
  selectedCard?.focus({ preventScroll: true });
  window.scrollTo(0, listY);
  selectedCard = null;
});
$('query').onfocus = () => ($('history').hidden = false);
$('search').onsubmit = $('sources').onchange = run(search);
for (const button of document.querySelectorAll('[data-view]'))
  button.onclick = run(async () => {
    view = button.dataset.view;
    facets = {};
    category = '';
    $('sources').value = '';
    renderCategories();
    page = 1;
    $('query').value = '';
    await browse();
  });
$('prev').onclick = run(async () => {
  page--;
  window.scrollTo(0, 0);
  await browse();
});
$('next').onclick = run(async () => {
  page++;
  window.scrollTo(0, 0);
  await browse();
});
function updateFavorite() {
  $('favorite').textContent = current.favorite ? '取消收藏' : '收藏';
}
$('favorite').onclick = run(async () => {
  const data = await request(api.favorite, { id: current.id, enabled: !current.favorite });
  current.favorite = data.favorite;
  updateFavorite();
});
function choices() {
  const index = $('episode').selectedIndex;
  const lines = current.episodes[index]?.lines || [];
  $('line').replaceChildren(
    ...lines.map((line, i) => new Option(line === String(i + 1) ? '线路 ' + line : line, String(i))),
  );
  $('episodeBlock').hidden = current.episodes.length < 2;
  $('lineBlock').hidden = lines.length < 2;
  $('choices').hidden = lines.length < 2 && current.episodes.length < 2;
  $('nextClip').hidden = index + 1 >= current.episodes.length;
  const quality = lines.findIndex((v) => v.toUpperCase().includes(pref.quality));
  if (quality >= 0) $('line').selectedIndex = quality;
  renderChoices();
  $('play').disabled = !lines.length;
  $('play').textContent =
    current.seconds && current.episode === index ? '继续 ' + clock(current.seconds) : '播放';
  if (!lines.length) message('该来源暂时没有可播放的选集。');
}
function renderChoices() {
  const eps = $('episode'),
    lines = $('line');
  $('routes').replaceChildren(
    ...Array.from(lines.options, (option, i) =>
      chip(option.text, option.selected, async () => {
        if (lines.disabled) return;
        lines.selectedIndex = i;
        await play();
      }),
    ),
  );
  const route = $('routes').querySelector('[aria-pressed=true]');
  if (route) $('routes').scrollLeft = route.offsetLeft - $('routes').offsetLeft;
  $('allEpisodes').textContent = '全部 ' + eps.length + ' 集 ›';
  const start = Math.max(0, Math.min(eps.length - 12, eps.selectedIndex - 5));
  $('episodeGrid').replaceChildren(
    ...Array.from(eps.options)
      .slice(start, start + 12)
      .map((option) => {
        const btn = chip(option.text, option.selected, async () => {
          if (eps.disabled || option.selected) return;
          eps.selectedIndex = option.index;
          await switchEpisode();
        });
        btn.title = option.text;
        return btn;
      }),
  );
}
async function switchEpisode() {
  loading('正在切换选集…');
  stop();
  const episode = $('episode').selectedIndex;
  if (current.dynamic) {
    const key = ++generation;
    $('play').disabled = true;
    $('allEpisodes').disabled = true;
    $('episode').disabled = true;
    $('line').disabled = true;
    try {
      const next = await request(api.detail, { id: current.id, episode });
      if (key !== generation) return;
      current = next;
    } catch (error) {
      if (key !== generation) return;
      loading('该集暂时无法加载，请重新选集');
      throw error;
    } finally {
      $('allEpisodes').disabled = false;
      $('episode').disabled = false;
      $('line').disabled = false;
    }
  }
  choices();
  if (!$('play').disabled) await play();
  else loading('暂无可播放线路');
}
$('episode').onchange = run(switchEpisode);
$('nextClip').onclick = run(async () => {
  if ($('episode').disabled || $('episode').selectedIndex + 1 >= current.episodes.length) return;
  $('episode').selectedIndex++;
  await switchEpisode();
});
$('line').onchange = run(() => play());
function save() {
  if (!playing?.started || !video.readyState || current.kind === 'live') return;
  const seconds = video.ended ? 0 : video.currentTime;
  if (seconds === lastReported) return;
  lastReported = seconds;
  current.seconds = seconds;
  current.episode = playing.episode;
  const clip = playing;
  request(api.progress, { id: clip.id, episode: clip.episode, seconds }).catch(() => {
    if (playing === clip && lastReported === seconds) lastReported = undefined;
    message('播放进度尚未同步。');
  });
}
let startup;
function stop(report = true) {
  $('keepClip').hidden = true;
  video.onloadedmetadata = video.onerror = null;
  clearTimeout(startup);
  if (report) save();
  playing = null;
  generation++;
  hls?.destroy();
  hls = null;
  video.pause();
  video.removeAttribute('src');
  video.load();
  video.hidden = true;
  $('play').hidden = true;
}
let tried = new Set();
function reportStart(ok) {
  if (!playing?.ticket) return;
  const ticket = playing.ticket;
  delete playing.ticket;
  request(api.rendered, { ticket, ok }).catch(() => {});
}
async function failover(key) {
  if (key !== generation) return;
  clearTimeout(startup);
  if (playing?.relay) {
    const { relay, ticket, id, episode, line } = playing;
    if (playing.started && video.currentTime > 0) {
      current.seconds = video.currentTime;
      current.episode = episode;
    }
    stop(false);
    loading('直连不畅，正在改用服务器中转…');
    return openRoute({ id, episode, line }, { ...relay, ticket });
  }
  reportStart(false);
  if (pref.switchLine) {
    const i = Array.from($('line').options).findIndex((_, i) => !tried.has(i));
    if (i >= 0) {
      $('line').selectedIndex = i;
      return play(true);
    }
  }
  exitPageFullscreen();
  stop(false);
  overlay('重新播放');
  message('播放失败，请重试或切换线路。');
}
async function play(retry = false) {
  if (retry !== true) tried.clear();
  stop();
  message('');
  loading(retry ? '正在切换线路…' : '正在缓冲…');
  const key = generation;
  const pick = { id: current.id, episode: $('episode').selectedIndex, line: $('line').selectedIndex };
  tried.add(pick.line);
  renderChoices();
  let result;
  try {
    result = await request(api.play, pick);
  } catch {
    return failover(key);
  }
  if (key !== generation) return;
  openRoute(pick, result);
}
function openRoute(pick, result) {
  const key = generation;
  const direct = !grant && result.directUrl?.startsWith('https://') && result.url.startsWith('/stream/');
  lastReported = undefined;
  playing = { ...pick, ticket: result.ticket };
  if (direct) {
    playing.relay = { url: result.url, hls: result.hls };
    playing.local = { url: result.directUrl, hls: result.hls,
      name: current.name + ' · ' + current.episodes[pick.episode].name };
  }
  video.hidden = false;
  function watchStart() {
    if (key !== generation) return;
    if (document.hidden) startup = setTimeout(watchStart, 5000);
    else failover(key);
  }
  startup = setTimeout(watchStart, direct ? result.directTimeoutMs || 6000 : pref.switchLine && $('line').length > 1 ? 15000 : 30000);
  // The bundled silent sample needs no audio permission on mobile browsers.
  video.muted = current.poster === '/sample.jpg';
  video.onloadedmetadata = () => {
    if (current.episode === pick.episode && current.seconds && current.kind !== 'live')
      video.currentTime = current.seconds;
    message('');
    video.play().catch((error) => {
      if (key !== generation || !video.paused) return;
      if (error.name === 'NotAllowedError') {
        clearTimeout(startup);
        overlay('点击播放');
      } else if (error.name !== 'AbortError') failover(key);
    });
  };
  video.onerror = () => failover(key);
  const height = { '4K': 2160, '1080P': 1080, '720P': 720 }[pref.quality];
  hls = attach(video, direct ? playing.local : result, () => failover(key), height);
}
$('keepClip').onclick = run(async () => {
  if (!playing?.local || grant) return;
  keep({ ...playing.local, seconds: video.currentTime });
  $('keepClip').hidden = true;
  message('已保存在本机，可在独立播放中打开。');
});
$('play').onclick = run(async () => {
  if (playing && !video.error && $('play').textContent === '点击播放') {
    try {
      await video.play();
    } catch (e) {
      if (e.name === 'NotAllowedError') message('请点视频左下角的播放键。');
      else if (e.name !== 'AbortError') await failover(generation);
    }
  } else await play();
});
video.onplaying = () => {
  if (!playing) return;
  if (!playing.started && playing.local && current.kind !== 'live') $('keepClip').hidden = false;
  playing.started = true;
  clearTimeout(startup);
  reportStart(true);
  loading();
  $('play').hidden = true;
  message('');
};
video.onwaiting = () => {
  if (playing && !video.paused && $('play').hidden) {
    loading('正在缓冲…');
    if (playing.started && playing.relay) {
      const key = generation;
      clearTimeout(startup);
      startup = setTimeout(() => {
        if (!video.paused && video.readyState < 3 && !document.hidden) failover(key);
      }, 8000);
    }
  }
};
video.onpause = save;
video.onended = () => {
  save();
  if (pref.next && playing && playing.episode + 1 < current.episodes.length) $('nextClip').click();
};
window.addEventListener('pagehide', () => {
  save();
  if (grant) {
    $('picker').close();
    $('pickerList').replaceChildren();
    request(api.account, { action: 'lock' }).catch(() => {});
    reset();
  }
});
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});
setInterval(() => {
  if (!video.paused) save();
}, 5000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) save();
});
function launch() {
  $('connection').hidden = true;
  start().catch((error) => {
    if (error instanceof TypeError || error.name === 'TimeoutError') {
      $('connection').hidden = false;
      message('');
    } else message(error.message);
  });
}
$('reconnect').onclick = launch;
window.addEventListener('online', () => {
  if (!$('connection').hidden) launch();
});
launch();
