let catalogVersion;
import { api } from '/shared/api.mjs';
export function management({ $, request, run, account, element, reload, lock }) {
  let current = 'devices',
    admin,
    profile,
    timer;
  const tabs = {
    devices: 'devices',
    sources: 'sourcePanel',
    prefs: 'prefs',
    account: 'account',
    system: 'system',
  };
  function action(label, fn) {
    const button = element('button', label);
    button.onclick = run(async () => {
      button.disabled = true;
      try {
        await fn();
      } finally {
        button.disabled = false;
      }
    });
    return button;
  }
  const submit = (id, task) =>
    ($(id).onsubmit = run(async (e) => {
      const form = e.currentTarget;
      const values = Object.fromEntries(new FormData(form));
      const button = form.querySelector('button');
      button.disabled = true;
      try {
        await task(values);
        if (id !== 'playSettings') form.reset();
      } finally {
        button.disabled = false;
      }
    }));
  const note = (value) => ($('feedback').textContent = value);
  function render(data) {
    const disk = data.storage;
    $('capacity').disabled = !disk;
    $('purgeMedia').disabled = !disk;
    $('capacity').value = String(disk ? disk.limit / 1e9 : 3);
    $('storage').textContent = disk
      ? '已用 ' +
        (disk.bytes / 1e6).toFixed(1) +
        ' MB / ' +
        disk.limit / 1e9 +
        ' GB · 本次启动命中 ' +
        disk.hits +
        ' 次'
      : '缓存不可用，播放仍可继续。';
    $('quality').value = data.preferences.quality;
    $('nextEpisode').checked = data.preferences.next;
    $('switchLine').checked = data.preferences.switchLine;
    $('autoCheck').checked = data.preferences.autoCheck;
    $('service').textContent = [
      data.version,
      '运行 ' + Math.ceil(data.up / 60) + ' 分钟',
      '可用空间 ' + (data.free / 1073741824).toFixed(1) + ' GB',
      data.films
        ? '全量库去重后 · 电影 ' +
          data.films.movies.toLocaleString('zh-CN') +
          ' 部 · 剧集 ' +
          data.films.shows.toLocaleString('zh-CN') +
          ' 部'
        : '',
      '临时目录 ' + data.cache + ' 条',
    ]
      .filter(Boolean)
      .join(' · ');
    catalogVersion = data.sourceVersion?.version;
    inventory = data.sources.sort((a, b) => b.health.score - a.health.score);
    showSources();
  }
  let inventory = [],
    limit = 20,
    batch;
  function state(s) {
    if (!s.enabled || s.invalid) return 'off';
    if (
      s.health.retry ||
      s.check?.play === false ||
      (s.type === 'provider' && !s.check?.search) ||
      (s.type === '扩展' && !s.check)
    )
      return 'failed';
    return 'ready';
  }
  function matches() {
    const q = $('sourceQuery').value.trim().toLowerCase(),
      filter = $('sourceState').value;
    return inventory.filter(
      (s) =>
        (filter === 'all' || state(s) === filter) && [s.name, s.type].join(' ').toLowerCase().includes(q),
    );
  }
  function showSources() {
    const rows = matches(),
      failed = rows.filter((s) => state(s) === 'failed');
    $('retryFailed').disabled = !!batch || !failed.length;
    $('retryFailed').textContent = '复检失败项 (' + failed.length + ')';
    $('summary').textContent =
      inventory.filter((s) => state(s) === 'ready').length +
      ' 个可选 · ' +
      inventory.filter((s) => state(s) === 'failed').length +
      ' 个待复检';
    $('sourceCount').textContent =
      (catalogVersion ? '片源包 ' + catalogVersion + ' · ' : '') + rows.length + ' 个来源 · 按起播表现排序';
    const list = $('sourceList');
    list.replaceChildren();
    if (!rows.length) list.append(element('p', '没有符合条件的来源'));
    for (const s of rows.slice(0, limit)) {
      const row = element('div', '', 'sourceRow'),
        h = s.health,
        c = s.check,
        r = h.stages?.render;
      const label =
        {
          cms: '影视',
          provider: '插件',
          collection: '公开影片',
          m3u: '直播',
          sample: '本地短片',
          direct: '直连',
          jellyfin: 'Jellyfin',
          webdav: 'WebDAV',
          openlist: 'OpenList',
        }[s.type] || s.type;
      const reason = {
        feed: '目录不可用',
        search: '搜索无结果',
        detail: '无详情',
        resolve: '解析失败',
        decode: '首帧失败',
      }[c?.stage];
      const status = s.invalid
        ? '同步时已过滤'
        : !s.enabled
          ? '已停用'
          : c?.failure === 'unconfirmed'
            ? '仅通过一次'
            : c?.pending
              ? '等待复检'
              : c?.failure === 'busy'
                ? '服务繁忙'
                : c?.failure === 'timeout'
                  ? '检测超时'
                  : c?.failure === 'login'
                    ? '需要登录'
                    : c?.play === false
                      ? reason || '检测未通过'
                      : h.retry
                        ? '暂停推荐'
                        : c?.play
                          ? c.search === false
                            ? '仅浏览'
                            : '解码通过'
                          : '已启用';
      row.append(element('b', s.name), element('em', status));
      const stats = [
        label,
        h.lastOk ? '综合 ' + h.score + ' 分' : '',
        r?.count
          ? '起播 ' +
            Math.round((100 * r.ok) / r.count) +
            '%（' +
            r.ok +
            '/' +
            r.count +
            '） · ' +
            (r.ms / 1000).toFixed(1) +
            ' 秒'
          : h.plays
            ? '首段 ' + h.started + '/' + h.plays
            : '暂无起播记录',
        c?.checked
          ? '检测 ' +
            new Date(c.checked).toLocaleString('zh-CN', {
              month: 'numeric',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })
          : '',
      ];
      row.append(element('small', stats.filter(Boolean).join(' · ')));
      if (s.sync) {
        const { movies, shows, finished, sections, done } = s.sync;
        const status =
          finished && done >= sections
            ? '上次同步 ' +
              new Date(finished).toLocaleString('zh-CN', {
                month: 'numeric',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })
            : '分类同步 ' + done + '/' + sections;
        row.append(
          element(
            'small',
            '电影 ' +
              movies.toLocaleString('zh-CN') +
              ' 部 · 剧集 ' +
              shows.toLocaleString('zh-CN') +
              ' 部 · ' +
              status,
          ),
        );
      }
      const actions = element('div', '', 'actions');
      if (s.loginUrl) {
        const link = element('a', '官网登录');
        link.href = s.loginUrl;
        link.target = '_blank';
        link.rel = 'noreferrer noopener';
        actions.append(link);
      }
      if (!s.invalid)
        actions.append(
          action(s.enabled ? '停用' : '启用', () =>
            update({ action: 'toggle', id: s.id, enabled: !s.enabled }),
          ),
        );
      if (s.enabled)
        actions.append(
          action('检测', async () => {
            note('正在检查 ' + s.name);
            await update({ action: 'probe', id: s.id });
          }),
        );
      if (s.custom)
        actions.append(
          action('移除', async () => {
            if (confirm('移除这个来源？')) await update({ action: 'remove', id: s.id });
          }),
        );
      row.append(actions);
      list.append(row);
    }
    if (rows.length > limit)
      list.append(
        action('显示更多', async () => {
          limit += 20;
          showSources();
        }),
      );
  }
  $('sourceQuery').oninput = $('sourceState').onchange = () => {
    limit = 20;
    showSources();
  };
  function fields() {
    const f = $('subscribe').elements,
      t = $('sourceType').value,
      library = ['openlist', 'webdav', 'jellyfin'].includes(t),
      jelly = t === 'jellyfin';
    $('credentials').hidden = !library;
    f.user.hidden = f.user.disabled = !library || jelly;
    f.password.disabled = !library || !isSecureContext;
    f.password.required = jelly;
    $('subscribe').querySelector('button').disabled = jelly && !isSecureContext;
    f.password.placeholder = jelly ? 'Jellyfin API 密钥' : '应用密码（可选）';
    f.url.placeholder = library
      ? t === 'openlist'
        ? 'OpenList 地址或 /dav/ 目录'
        : '媒体库地址'
      : 'HTTPS 订阅地址';
    $('libraryHelp').textContent =
      (isSecureContext ? '凭据仅保存在服务器。' : '带密码的来源请在 Mac mini 用 localhost 或 HTTPS 添加。') +
      '内网地址需加入服务器允许列表。' +
      (jelly ? '使用原始视频流。' : '支持 MP4、M4V、WebM。');
  }
  $('sourceType').onchange = () => {
    $('subscribe').elements.password.value = '';
    fields();
  };
  function resetPreview() {
    $('candidates').replaceChildren();
    $('previewNote').textContent = '';
    $('importAll').hidden = true;
  }
  function preview() {
    resetPreview();
    const text = $('batchText').value.trim();
    let rows;
    if (/^[\[{]/.test(text)) {
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        throw Error('JSON 格式有误，请检查文件。');
      }
      rows = Array.isArray(data) ? data : data?.sites;
      if (!Array.isArray(rows)) throw Error('未找到 TVBox 的 sites 列表。');
    } else
      rows = text
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => {
          const m = line.match(/^\s*(?:(.+?)[,，\t]\s*)?(https:\/\/\S+)\s*$/i);
          return { name: m?.[1], api: m?.[2] };
        });
    const seen = new Set();
    for (const row of rows) {
      if (seen.size >= 50) break;
      if (row?.type != null && !['1', 'cms', 'm3u'].includes(String(row.type))) continue;
      const u = URL.parse(typeof row === 'string' ? row : row?.api || row?.url);
      if (
        !u ||
        u.protocol !== 'https:' ||
        u.port ||
        ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) ||
        u.username ||
        u.password ||
        u.href.length > 2048 ||
        /\.(js|jar|py)$/i.test(u.pathname)
      )
        continue;
      u.hash = '';
      if (seen.has(u.href)) continue;
      seen.add(u.href);
      const name = String(row?.name || u.hostname)
          .trim()
          .slice(0, 48),
        type = row?.type === 'm3u' || /\.m3u$/i.test(u.pathname) ? 'm3u' : 'cms';
      const label = element('label', ''),
        box = element('input', '');
      box.type = 'checkbox';
      box.checked = true;
      box.item = { name, type, url: u.href };
      label.append(box, element('span', name + ' · ' + u.hostname));
      $('candidates').append(label);
    }
    $('previewNote').textContent =
      seen.size + ' 项待检测，跳过 ' + (rows.length - seen.size) + ' 项（重复、不支持或超过 50 项）';
    $('importAll').hidden = !seen.size;
  }
  $('batchPreview').onclick = run(async () => preview());
  $('batchText').oninput = resetPreview;
  $('batchFile').onchange = run(async () => {
    const file = $('batchFile').files[0];
    if (!file) return;
    if (file.size > 1048576) throw Error('文件不能超过 1 MB');
    $('batchText').value = await file.text();
    preview();
  });
  $('fetchBox').onclick = run(async () => {
    const { text } = await request(api.admin, { action: 'preview', url: $('batchText').value.trim() });
    $('batchText').value = text;
    preview();
  });
  async function processBatch(rows, add) {
    if (batch) return;
    if (!rows.length) {
      note('请先选择一个来源');
      return;
    }
    note('');
    $('cancelBatch').textContent = '停止';
    const job = (batch = { stop: false });
    $('batchStatus').hidden = false;
    $('batchStatus').scrollIntoView({ block: 'nearest' });
    $('batchBox').open = false;
    $('batchErrors').replaceChildren();
    $('importAll').disabled = $('retryFailed').disabled = true;
    let done = 0,
      passed = 0;
    try {
      for (const row of rows) {
        if (job.stop || job !== batch) break;
        $('batchProgress').textContent = done + 1 + ' / ' + rows.length + ' · ' + row.name;
        try {
          const data = await request(
            api.admin,
            add ? { action: 'add', ...row, compact: true } : { action: 'probe', id: row.id, compact: true },
          );
          if (batch !== job) return;
          if (!add && !data.source.check?.play) throw Error('未通过复检');
          passed++;
        } catch (e) {
          if (job !== batch) return;
          $('batchErrors').append(element('small', row.name + ' · ' + e.message));
        }
        done++;
      }
      if (job !== batch) return;
      $('batchProgress').textContent =
        (job.stop ? '已停止 · ' : '') +
        '已检测 ' +
        done +
        ' 项，' +
        (add ? '已添加 ' : '通过 ') +
        passed +
        ' 项';
      await update({});
      await reload();
    } finally {
      if (job === batch) {
        batch = null;
        $('cancelBatch').textContent = '收起';
        $('importAll').disabled = false;
        showSources();
      }
    }
  }
  $('cancelBatch').onclick = () => {
    if (!batch) {
      $('batchStatus').hidden = true;
      return;
    }
    if (batch) {
      batch.stop = true;
      $('batchProgress').textContent = '当前项结束后停止';
    }
  };
  $('importAll').onclick = run(() =>
    processBatch(
      [...$('candidates').querySelectorAll('input:checked')].map((box) => box.item),
      true,
    ),
  );
  $('retryFailed').onclick = run(() =>
    processBatch(
      matches().filter((s) => state(s) === 'failed'),
      false,
    ),
  );
  async function update(body) {
    const data = await request(api.admin, body);
    if (!$('settings').open) return;
    render(data);
    if (body.action) {
      note(body.action === 'probe' ? '检测已结束，请查看来源状态。' : '已保存');
      await reload();
    }
  }
  async function devices() {
    const data = await account('devices');
    $('address').textContent = data.address || location.origin;
    $('usernameLabel').textContent = '管理员 · ' + data.username;
    $('deviceList').replaceChildren(
      ...data.devices.map((d) => {
        const row = element('div', '', 'overview');
        row.append(
          element('span', d.name),
          d.current
            ? element('small', '此设备')
            : action('移除', async () => {
                if (confirm('让这台设备退出登录？')) {
                  await account('revoke', { id: d.id });
                  await devices();
                }
              }),
        );
        return row;
      }),
    );
  }
  async function tab(id) {
    current = id;
    note('');
    for (const [key, value] of Object.entries(tabs)) $(value).hidden = key !== id;
    for (const b of document.querySelectorAll('[data-tab]'))
      b.setAttribute('aria-pressed', String(b.dataset.tab === id));
    if (admin) {
      if (['devices', 'account'].includes(id)) await devices();
      else await update({});
    } else await reload();
  }
  for (const button of document.querySelectorAll('[data-tab]'))
    button.onclick = run(() => tab(button.dataset.tab));
  $('invite').onclick = run(async () => {
    const { code } = await account('invite');
    $('pairCode').textContent = code + ' · 单次有效，5 分钟内使用。重新生成会使旧码失效。';
    clearTimeout(timer);
    timer = setTimeout(() => ($('pairCode').textContent = ''), 300000);
  });

  $('refresh').onclick = run(() => tab(current));
  $('close').onclick = () => $('settings').close();
  $('settings').onclose = () => {
    clearTimeout(timer);
    $('pairCode').textContent = '';
    $('change').reset();
    $('subscribe').reset();
    batch = null;
    inventory = [];
    limit = 20;
    $('batchStatus').hidden = true;
    $('batchErrors').replaceChildren();
    $('importAll').disabled = false;
    $('batchText').value = $('batchFile').value = $('sourceQuery').value = '';
    $('sourceState').value = 'all';
    resetPreview();
    fields();
    $('sourceList').replaceChildren();
    $('deviceList').replaceChildren();
  };
  $('capacity').onchange = run(async () => {
    $('capacity').disabled = true;
    try {
      await update({ action: 'capacity', gb: Number($('capacity').value) });
    } finally {
      $('capacity').disabled = false;
    }
  });
  $('purgeMedia').onclick = run(async () => {
    if (confirm('清空所有模式的海报和点播缓存？收藏和进度会保留。')) await update({ action: 'purgeMedia' });
  });
  $('purge').onclick = run(async () => {
    if (confirm('清理未收藏、无进度的目录缓存？')) await update({ action: 'cleanup' });
  });
  submit('subscribe', async (values) => {
    note('正在读取目录并解码视频首帧…');
    await update({ action: 'add', ...values });
    $('subscribe').reset();
    fields();
    $('addSource').open = false;
  });
  submit('change', async (values) => {
    await account('change', values);
    $('settings').close();
    await lock();
    alert('账号设置已更新');
  });
  submit('playSettings', () =>
    update({
      action: 'settings',
      quality: $('quality').value,
      switchLine: $('switchLine').checked,
      next: $('nextEpisode').checked,
      autoCheck: $('autoCheck').checked,
    }),
  );
  return async (data, requested) => {
    admin = data.admin;
    profile = data.profile;
    $('tabs').hidden = !admin;
    $('addSource').hidden = !admin || profile === 'private';
    $('sourceTools').hidden = !admin;
    $('batchBox').hidden = $('addSource').hidden;
    fields();
    $('metrics').hidden = admin;
    $('manageTitle').textContent = admin ? '管理中心' : '设备与来源';
    $('settings').showModal();
    await tab(admin ? requested : 'sources');
  };
}
