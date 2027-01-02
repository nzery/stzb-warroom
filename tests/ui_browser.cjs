// Optional visual regression pass with a locally installed Chrome and Playwright.
// All requests are intercepted. No live account, clipboard, game or network needed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ui = path.join(__dirname, '../stzb_warroom/ui');
const now = Math.floor(Date.now() / 1000);
const sample = (id, name) => ({
  state: 'ok', role: { id, label: name + ' · 示例同盟 · 体验服' }, token: 'sta_…' + id,
  bark: { bound: false }, name: '邀请加入', site: 'https://example.test/guide/', local_notify: true,
  features: { notices: true },
});
const base = {
  app_version: '1.2.3', site: 'https://example.test', hints: [], logs: [], tokens: [], notices: [],
  capture: { state: 'stopped' }, stats: { uploaded: 0, pending: null, connections: 0 },
  settings: { windows: true, pktmon: true, capture_mode: 'pktmon', autostart_available: true, keep_running: true },
  chat: { state: 'unavailable', messages: [] }, notice_prefs: {}, phone: { running: false, exits: [] },
};
const prefs = {
  note: '对这台电脑上的所有账号生效。', values: { garrison: true, mode: 'passive', push: 'all' },
  groups: [
    { title: '敌情', items: [
      { type: 'choice', key: 'mode', label: '提醒方式', options: [
        { label: '被动（全部）', value: 'passive', help: '敌袭和点开地块都提醒。' },
        { label: '主动（只看我点的）', value: 'active', help: '只提醒点开的地块。' },
      ] },
      { type: 'switch', key: 'garrison', label: '点开地块时提醒', help: '点开地块时列出敌军。' },
    ] },
    { title: '手机推送', items: [{ type: 'choice', key: 'push', label: '推送哪些', options: [
      { value: 'all', label: '全部', help: '推送所有敌情。' }, { value: 'off', label: '不推送', help: '只在电脑上显示。' },
    ] }] },
  ],
};
const ready = {
  ...base, notices_enabled: true, capture: { state: 'running', backend: 'pktmon', since: now - 300 },
  stats: { uploaded: 123456, pending: 0, connections: 2, uploaded_at: now - 600 },
  phone: { running: true, exits: [{ state: 'online', pipes: 0 }] }, tokens: [
    { ...sample(1001, '角色甲'), bark: { bound: true, kind: 'ntfy', android: { topic: 'example' } } },
    sample(1002, '角色乙'),
  ], notice_prefs: prefs,
  chat: { state: 'online', account: 'sample', name: '群友甲', choices: [0, 1], using: 0, online: 53, mention_names: ['群友乙', '群友丙'],
    phone: true, mention_push: false, can_rename: true, pinned: '请勿在群聊里发送个人链接和账号信息。',
    messages: [{ text: '如何设置提醒？', seq: 1, id: 1, time: now - 180, name: '群友乙' },
      { text: '左侧点“提醒”。', seq: 2, id: 2, time: now - 160, name: '群友甲', mine: true }] },
};
const notice = {
  seq: 10, time: now, level: 'info', tag: '查看', title: '要塞附近有 2 支队伍', tapped: '示例', role: 1001,
  view: { blocks: [{ table: { columns: ['到达', '阵容', '玩家', '推荐', '来源', '最近兵力'], key: 1,
    rows: [['待命', '武将甲/武将乙/武将丙', '示例甲', '无', '记录', '未知'], ['驻守', '新队伍', '示例乙', '无', '记录', '未知']],
    countdown: { col: 0, at: [now + 900, null] }, details: [['第一名武将', '第二名武将'], []] } }] },
};
const step = (title, show, pics, check) => ({ title, text: '按图完成此步骤。请勿转发个人配置。', show, pics, check });
const guide = {
  iphone: [step('绑定通知', 'push', ['bark-home', 'bark-copy'], 'push'), step('安装连接软件'),
    step('添加配置', 'node', ['sr-scan']), step('添加规则', 'rules', ['sr-config']), step('打开连接', 'exit', ['sr-connect'], 'connect')],
  android: [step('安卓独立 App', 'push', ['ntfy-add', 'ntfy-subscribe'], 'push')],
};
const androidApp = {
  name: '示例安卓端',
  title: '扫码下载安卓端「示例安卓端」',
  subtitle: '安卓手机直接安装独立 App，免开电脑、连接更稳。',
  copy: 'app-ref',
  qr: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#111"/></svg>',
  steps: ['用手机扫码下载并安装 App。', '打开个人战局网站「API 接入」领取或共用 app_id。', '填入 app_id、开启抓包开关后重登游戏即可。'],
  note: '由热心玩家基于官方 SDK 制作，也可按接入指南自行编译。',
  guide_url: 'https://stzb.nzery.dev/api-guide',
};
const code = { copy: 'sample', qr: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="M2 2h16v16H2z" fill="none" stroke="black"/></svg>' };
const personal = { cards: [{ title: '示例队伍', subtitle: '最近记录', tags: [{ text: '示例', level: 'good' }],
  stats: [{ label: '参考场次', value: 38 }], lines: [{ text: '仅供参考' }],
  table: { columns: ['武将', '兵种', '战法'], rows: [['武将甲', '示例', '战法甲、战法乙']] } }] };

async function open(browser, width, height, theme, mode = '') {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme: theme === 'classic' ? 'dark' : 'light', reducedMotion: 'reduce', locale: 'zh-CN' });
  page.setDefaultTimeout(5000);
  const errors = [], actions = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', line => { if (line.type() === 'error' && !line.text().includes('Failed to load resource')) errors.push(line.text()); });
  const fixture = { data: structuredClone(base), actions, errors };
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('browser')) {
      window.__toolWinListeners = [];
      window.__toolStateListeners = [];
      window.__toolToastListeners = [];
      window.__toolCmds = [];
      window.__toolControls = [];
      window.__emitToolWindow = (st) => window.__toolWinListeners.forEach((fn) => fn(st));
      window.__emitToolState = (st) => window.__toolStateListeners.forEach((fn) => fn(st));
      window.__emitToolToast = (msg) => window.__toolToastListeners.forEach((fn) => fn(msg));
      window.warroomWindow = {
        openMini() {},
        openTool(url, title, key, reload, layout, physW, physH) {
          window.__openedTools = (window.__openedTools || []).concat([{
            url, title, key, reload: Boolean(reload), layout: layout || '', physW: Number(physW) || 0, physH: Number(physH) || 0,
          }]);
        },
        toolControl(action) { window.__toolControls.push(action); },
        toolCmd(cmd) { window.__toolCmds.push(cmd); },
        onToolWindow(fn) { window.__toolWinListeners.push(fn); return () => {}; },
        onToolState(fn) { window.__toolStateListeners.push(fn); return () => {}; },
        onToolToast(fn) { window.__toolToastListeners.push(fn); return () => {}; },
      };
    }
    window.bannerWindow = { fit() {}, open() {}, hide() {}, quit() {} };
  });
  let sent = false;
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    const p = url.pathname;
    if (url.host !== 'localhost') { errors.push('unexpected network request'); return route.abort(); }
    if (p === '/' || p === '/banner') return route.fulfill({
      path: path.join(ui, p === '/' ? 'index.html' : 'banner.html'),
      headers: { 'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob: https:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'" },
    });
    if (p.startsWith('/ui/') && fs.existsSync(path.join(ui, p.slice(4)))) return route.fulfill({ path: path.join(ui, p.slice(4)) });
    if (p === '/api/ui') return route.fulfill({ json: { theme, desktop: true } });
    if (p === '/api/events') return route.fulfill({ status: 204, body: '' });
    if (p === '/api/banners') {
      const items = sent ? [] : [{ title: '桌面弹窗测试', body: '这是一条测试通知。' }];
      const on = !sent;
      sent = true;
      return route.fulfill({ json: { on, after: 1, items } });
    }
    if (p === '/api/state') {
      const data = fixture.data;
      const notices = data.notices.filter(n => n.seq > Number(url.searchParams.get('n')));
      const messages = data.chat.messages.filter(m => m.seq > Number(url.searchParams.get('c')));
      return route.fulfill({ json: { ...data, notices, chat: { ...data.chat, messages } } });
    }
    if (p === '/api/action') {
      const body = req.postDataJSON();
      actions.push(body.action);
      if (fixture.reply) {
        const response = await fixture.reply(body);
        if (response) return route.fulfill(response);
      }
      const result = {
        phone: ({ node: { nodes: [code] }, sub: { android: code }, rules: { rules: code } })[body.part] || { guide, android_app: androidApp },
        phone_status: { status: { checked: 10, check_ok: true, game: null } },
        query_share: { has_link: false, url: null, created_at: null },
        personal, latest_battle: { time: '12-09 23:59:58' }, check_update: { latest: '1.2.3', newer: false },
      }[body.action] || null;
      return route.fulfill({ json: { ok: true, result } });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto('http://localhost/' + mode);
  const shot = async name => {
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => Promise.all([...document.images].map(img => img.decode().catch(() => {}))));
    const overflow = await page.evaluate(() => [...document.querySelectorAll('html,body,.sidebar,.main,.page.active,.toolbar,.setup,.chat,.phone-step-body,.vtoolbar,.modal-card,.roster')]
      .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1).map(el => [el.className, el.scrollWidth, el.clientWidth]));
    assert.deepEqual(overflow, [], name);
    assert.equal(await page.locator('td.cd').evaluateAll(cells => cells.every(el => !el.clientWidth || el.scrollWidth <= el.clientWidth)), true, name + ' countdown clipped');
    assert.equal(await page.locator('.chat-head').evaluateAll(heads => heads.every(el => !el.clientHeight || el.scrollHeight <= el.clientHeight + 1)), true, name + ' chat controls clipped');
    if (process.env.ST_UI_SHOTS) await page.screenshot({ path: path.join(process.env.ST_UI_SHOTS, theme + '-' + width + '-' + name + '.png'), animations: 'disabled' });
  };
  const sync = async data => {
    fixture.data = structuredClone(data);
    await page.evaluate(async () => { while (refreshing) await new Promise(r => setTimeout(r, 10)); await refresh(); });
  };
  return { page, fixture, shot, sync, nav: key => page.click('[data-page="' + key + '"]') };
}

async function check(browser, width, height, theme) {
  const { page, fixture, shot, sync, nav } = await open(browser, width, height, theme);
  const text = selector => page.locator(selector).innerText();
  // Fail-closed before online permission verification: notices/prefs/phone/live/mini stay hidden on overview.
  await page.waitForSelector('#hero-actions [data-action="join_public"]');
  for (const sel of ['#nav-notices', '#nav-prefs', '#nav-phone', '#nav-live-coach', '#ov-notices-card', '#open-mini']) {
    assert.equal(await page.locator(sel).isHidden(), true, sel + ' must be hidden before permission verified');
  }
  await shot('first');
  await page.click('#hero-actions [data-manual]');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'add-token');
  await nav('overview');
  const pending = { ...base, tokens: [{ state: 'pending', token: 'sta_…0001', pending: { label: '还没登录游戏', title: '等待登录', text: '请登录。' } }],
    capture: { state: 'starting', backend: 'pktmon' } };
  await sync(pending);
  assert.match(await text('#hero-desc'), /Windows 权限/);
  await sync({ ...pending, capture: { state: 'error', error: 'pktmon uac cancelled', hint: '点“重试”，在 Windows 权限提示中选“是”。' } });
  assert.equal(await page.locator('.main [data-action="start"]:visible').count(), 1);
  await shot('denied');
  await sync({ ...pending, capture: ready.capture });
  await shot('login');
  await sync(ready);
  await nav('notices');
  await shot('empty');
  assert.ok((await text('#notice-list')).length < 85);
  await page.click('.notice-help summary');
  await sync(ready);
  assert.equal(await page.locator('.notice-help').getAttribute('open'), '');
  await shot('help');
  await sync({ ...ready, tokens: ready.tokens.map(a => ({ ...a, local_notify: false })) });
  assert.match(await text('#notice-list'), /本机通知已关闭/);
  await sync(ready);
  for (const key of ['chat', 'overview', 'players', 'recommend', 'prefs', 'phone', 'accounts', 'settings', 'diagnostics', 'about']) {
    if (key === 'recommend') {
      fixture.reply = ({ action, query }) => action === 'personal' && { json: { ok: true, result: {
        roster: { columns: ['位置', '大营', '中军', '前锋'], badge: true, summary: '查看说明' },
        note: '示例说明', filters: [{ key: 'size', label: '数量', value: '5',
          options: ['5', '4', '3'].map(value => ({ value, label: '主 ' + value + ' 队' })) },
          { key: 'extra', label: '选项', checkbox: '示例开关', value: query.extra || '0' }],
        cards: Array.from({ length: query.extra === '1' ? 5 : 1 }, (_, i) => ({
          title: '阵容' + i, subtitle: '第 ' + (i + 1) + ' 队',
          tags: [{ text: i < 4 ? '现有队伍' : '新增推荐', level: i < 4 ? null : 'warn' },
            ...['均衡交换比 1.20', '胜 55%', '平 10%', '败 35%', '10红 · 高红', '参考中红 130 场', '克 武将甲/武将乙/武将丙'].map(text => ({ text }))],
          table: { rows: ['大营', '中军', '前锋'].map(pos => [pos, '示例武将(阵营 · 兵种) 5红',
            i === 4 ? '示例战法(研究30%)、示例战法' : '示例战法、示例战法']) },
        })),
      } } };
    }
    await nav(key);
    if (key === 'players') {
      assert.ok(!fixture.actions.includes('personal'));
      // Empty state displays mobile query-share guide card with generate button & zero overflow.
      await page.waitForSelector('#personal-players .qs-card');
      await shot('players-empty');
      await page.fill('[data-psearch] input', '示例');
      await page.press('[data-psearch] input', 'Enter');
    }
    if (['players', 'recommend'].includes(key)) await page.waitForSelector('#page-' + key + ' .vcard');
    if (key === 'recommend') {
      const box = page.getByRole('checkbox', { name: '示例开关' });
      assert.equal(await box.isChecked(), false);
      await page.getByText('示例开关').click();
      await page.waitForSelector('#page-recommend tbody:nth-of-type(5)');
      assert.equal(await box.isChecked(), true);
      await page.click('#page-recommend [data-prefresh]');
      await page.waitForSelector('#page-recommend tbody:nth-of-type(5)');
      assert.equal(await page.locator('#page-recommend tbody b').count(), 15);
      assert.equal(await page.locator('.main').evaluate(el => el.scrollHeight <= el.clientHeight + 1), true,
        'all five recommendations should fit without scrolling');
      await shot('checked');
      await page.click('.roster-note summary');
      assert.equal(await page.locator('.roster-note').evaluate(el => el.open), true);
      await box.press('Space');
      await page.waitForSelector('#page-recommend .vcard');
      assert.equal(await page.locator('#page-recommend .vcard').count(), 1);
      assert.equal(await box.isChecked(), false);
      fixture.reply = null;
    }
    if (key === 'about') {
      await page.click('#check-update');
      await page.getByText('已经是最新版本').waitFor();
    }
    if (key === 'phone') await page.waitForSelector('[data-phone-os="iphone"]');
    if (key === 'overview') await page.getByText('12-09 23:59:58').waitFor();
    const header = await page.locator('.topbar').boundingBox();
    assert.ok(header && header.height <= 42, `${theme} ${width} ${key}: header ${header?.height}`);
    if (key === 'chat') {
      const chat = await page.locator('.chat-list').boundingBox();
      assert.ok(chat && chat.y <= 133, `chat starts at ${chat?.y}`);
    }
    assert.equal(await page.locator('#nav [aria-current=page]').getAttribute('data-page'), key);
    assert.equal(await page.locator('.sidebar').evaluate(el => el.scrollHeight <= el.clientHeight + 1), true, 'navigation fits');
    await shot(key);
    if (key === 'chat') {
      await page.click('#chat-rename-open');
      await page.locator('#chat-rename-input').waitFor();
      await shot('nickname');
      await page.click('#chat-rename-cancel');
      await page.click('#chat-emoji-button i');
      await page.locator('#chat-emoji').waitFor();
      await shot('emoji');
      await page.click('#chat-at-button');
      await page.locator('#chat-at').waitFor();
      await shot('mention');
      await page.click('[data-at="0"]');
      assert.equal(await page.inputValue('#chat-text'), '@群友乙 ');
    }
    if (key === 'settings') {
      const other = theme === 'classic' ? 'light' : 'classic';
      for (const value of [other, theme]) {
        await page.click(`#set-theme .option:has([value="${value}"]) .swatch`);
        await page.waitForFunction(v => getComputedStyle(document.documentElement).colorScheme === v,
          value === 'classic' ? 'dark' : 'light');
      }
      await page.locator('#dumpcap-path').scrollIntoViewIfNeeded();
      await shot('network');
    }
    if (key === 'phone') {
      // Defaults to Android standalone App with prominent OS switch
      assert.equal(await page.locator('[data-phone-os="android"]').getAttribute('aria-selected'), 'true');
      await page.waitForSelector('.phone-app-card .qr');
      assert.equal(await page.locator('.phone-ntfy-fold').evaluate(el => el.open), false);
      await page.click('[data-phone-ntfy-toggle]');
      assert.equal(await page.locator('.phone-ntfy-fold').evaluate(el => el.open), true);
      await shot('android-ntfy');
      await page.click('[data-phone-ntfy-toggle]');
      assert.equal(await page.locator('.phone-ntfy-fold').evaluate(el => el.open), false);
      await page.click('[data-phone-os="iphone"]');
      assert.equal(await page.locator('[data-phone-os="iphone"]').getAttribute('aria-selected'), 'true');
      for (let i = 0; i < 5; i++) {
        await page.click('.phone-dot[data-phone-step="' + i + '"]');
        assert.equal(await page.locator('.phone-dot[aria-current=step]').getAttribute('data-phone-step'), String(i));
        if (['node', 'sub', 'rules'].includes(guide.iphone[i].show)) await page.waitForSelector('.qr');
        if (!i) assert.doesNotMatch(await text('#phone-box'), /ntfy/);
        if (i === 4) await page.getByText(/最近一次连通性测试通过/).waitFor();
        await shot('iphone' + i);
      }
      await page.click('[data-phone-os="android"]');
      await page.waitForSelector('.phone-app-card .qr');
    }
  }
  await nav('notices');
  const label = '再次查看 土地 L7 (301,402)，暂无新敌情';
  await sync({ ...ready, notices: [notice], tokens: ready.tokens.map(a => ({ ...a, tap: { text: label, at: Date.now()/1000 } })) });
  assert.equal(await text('#notice-tools #tap-feedback'), label);
  assert.equal(await page.locator('#notice-list .notice-group').count(), 0);
  assert.equal(await text('#notice-list .tag.current'), '刚点开');
  const layout = await page.evaluate(() => {
    const rect = id => document.querySelector(id).getBoundingClientRect();
    return { first: rect('#notice-list .notice').top, tap: rect('#tap-feedback').right,
      tools: rect('.toolbar-right').left, bottom: rect('#tap-feedback').bottom, top: rect('.toolbar-right').top };
  });
  assert.ok(layout.first <= (width < 900 ? 116 : 90), JSON.stringify(layout));
  assert.ok(layout.tap <= layout.tools || layout.bottom <= layout.top, 'tap must not cover buttons');
  await shot('notice');
  await page.focus('tr.has-detail');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('tr.detail').count(), 1);
  await shot('detail');
  await page.keyboard.press('Space');
  assert.equal(await page.locator('tr.detail').count(), 0);
  assert.equal(await page.locator('#filters').count(), 0);
  await page.waitForSelector('.notice');
  const card = await page.locator('.notice').elementHandle();
  await sync({ ...ready, notices: [notice] });
  assert.equal(await card.evaluate(el => el.isConnected), true, 'stable refresh should keep the card');
  await sync({ ...ready, notices: [notice], clock: { offset: 1000 } });
  assert.doesNotMatch(await text('#notice-list'), /示例甲/);
  assert.match(await text('#notice-list'), /示例乙/);
  const newer = structuredClone(notice);
  newer.seq = 11;
  newer.view.blocks[0].table.armies = [5, 6];
  await sync({ ...ready, notices: [newer] });
  assert.equal(await page.locator('.notice').count(), 1);
  assert.match(await text('#notice-list'), /示例甲/);
  await sync({ ...ready, notices: [{ seq: 12, hidden: true, withdrawn: [6] }] });
  assert.doesNotMatch(await text('#notice-list'), /示例乙/);
  const history = Array.from({ length: 7 }, (_, i) => ({ ...notice, seq: 13 + i, tapped: undefined,
    title: '示例要塞附近有 2 支队伍', level: i === 6 ? 'alarm' : i === 5 ? 'warn' : 'info', tag: i === 6 ? '敌袭' : '查看' }));
  await sync({ ...ready, notices: history });
  await shot('history');
  await page.locator('.main').evaluate(el => el.scrollTop = el.scrollHeight);
  assert.ok((await page.locator('#notice-tools').boundingBox()).y >= 0, 'toolbar stays visible');
  await page.click('#clear-notices');
  await page.waitForSelector('.notice-help');
  assert.deepEqual(fixture.errors, []);
  await page.close();
  console.log(theme, width, 'all pages passed');
}

async function checkResponsive(browser) {
  const { page, fixture, sync, nav, shot } = await open(browser, 704, 480, 'classic');
  const longName = '示例玩家昵称很长';
  const tokens = [sample(1001, longName), sample(1002, longName + '乙')];
  await sync({ ...ready, tokens, chat: { ...ready.chat, name: '示例群聊昵称较长' } });
  for (const key of ['chat', 'accounts', 'phone']) {
    await nav(key);
    if (key === 'phone') await page.click('[data-phone-os="android"]');
    await shot('long-' + key);
  }
  await nav('notices');
  const tap = { text: '再次查看 示例要塞 (301,402)，暂无新敌情', at: Date.now() / 1000 };
  await sync({ ...ready, tokens: tokens.map(t => ({ ...t, tap })), notices: [notice] });
  for (const [width, height] of [[900, 596], [901, 597], [951, 699], [1280, 700], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    const layout = await page.evaluate(() => {
      const rail = document.querySelector('.sidebar');
      const tap = document.querySelector('#tap-feedback').getBoundingClientRect();
      const tools = document.querySelector('.toolbar-right').getBoundingClientRect();
      return { fits: rail.scrollHeight <= rail.clientHeight + 1, clear: tap.right <= tools.left || tap.bottom <= tools.top };
    });
    assert.deepEqual(layout, { fits: true, clear: true }, `window ${width} × ${height}`);
  }
  assert.deepEqual(fixture.errors, []);
  await page.close();
}

async function checkBattleTime(browser) {
  const { page, fixture, sync, nav, shot } = await open(browser, 704, 480, 'light');
  const reads = [], ok = time => ({ json: { ok: true, result: { time } } });
  let release, reply = () => ok('12-09 23:59:58');
  fixture.reply = body => {
    if (body.action !== 'latest_battle') return;
    reads.push([body.index, body.role]);
    return reply();
  };
  const first = { ...ready.tokens[0], bound_roles: [
    { id: 1001, name: '角色甲', server: '一服' }, { id: 1003, name: '角色甲', server: '二服' },
  ] };
  const accounts = { ...ready, tokens: [first, ready.tokens[1]] };
  await sync(accounts);
  assert.equal(reads.length, 0);
  await nav('overview');
  const time = page.locator('#ov-battle-time'), choose = page.locator('#ov-battle-role');
  const refresh = page.locator('#ov-battle-refresh');
  const waitTime = value => page.waitForFunction(s => document.getElementById('ov-battle-time').textContent === s, value);
  await waitTime('12-09 23:59:58');
  await sync({ ...accounts, stats: { ...ready.stats, uploaded_at: now, uploaded: 123480 } });
  assert.deepEqual(reads, [[0, 1001]], 'new uploads leave the reference time unchanged');
  assert.equal(await time.innerText(), '12-09 23:59:58');
  const started = new Promise(begin => {
    reply = () => new Promise(resolve => { release = resolve; begin(); });
  });
  await choose.selectOption('1003');
  await waitTime('读取中…');
  await started;
  assert.ok(await refresh.isDisabled());
  reply = () => ok('12-10 00:04:05');
  await choose.selectOption('1002');
  await waitTime('12-10 00:04:05');
  assert.deepEqual(reads, [[0, 1001], [0, 1003], [1, 1002]]);
  const late = page.waitForResponse(r => r.url().endsWith('/api/action') && r.request().postDataJSON().role === 1003);
  release(ok('12-09 10:10:10'));
  await (await late).finished();
  await sync(accounts);
  assert.equal(await time.innerText(), '12-10 00:04:05', 'a late response cannot overwrite a new role');
  reply = () => ({ status: 503, json: { error: '测试错误' } });
  await refresh.click();
  await waitTime('读取失败');
  assert.equal(await refresh.innerText(), '重试');
  assert.equal(await time.innerText(), '读取失败');
  reply = () => ok(null);
  await refresh.click();
  await waitTime('暂无战报');
  await sync({ ...ready, tokens: [ready.tokens[0]] });
  await page.waitForFunction(() => !document.getElementById('ov-battle-refresh').disabled);
  assert.ok(await choose.isDisabled());
  assert.deepEqual(reads.at(-1), [0, 1001]);
  await shot('latest-single');
  await sync(base);
  assert.ok(!await page.locator('#ov-battle').isVisible());
  assert.equal(await time.textContent(), '');
  assert.deepEqual(fixture.errors, []);
  await page.close();
}

async function checkRecovery(browser) {
  const { page, fixture, shot, sync, nav } = await open(browser, 704, 480, 'light');
  const text = selector => page.locator(selector).innerText();
  const toasts = page.locator('#toasts');
  const resetToast = () => toasts.evaluate(el => el.replaceChildren());
  const failure = error => ({ status: 400, json: { error } });
  const ok = result => ({ json: { ok: true, result } });
  const one = { ...ready, tokens: [ready.tokens[1]] };
  const mute = { ...one, notice_prefs: { ...prefs, values: { garrison: false } } };
  await page.waitForSelector('#hero-actions [data-action="join_public"]');
  for (const key of ['chat', 'players', 'recommend', 'accounts', 'settings', 'diagnostics', 'about', 'overview']) {
    await nav(key);
    assert.ok(await page.locator('.main [data-action="join_public"]:visible').count() <= 1, key + ' repeated join');
    assert.doesNotMatch(await text('.main'), /上报已停止|账号已就绪|连不上游戏/);
    if (key === 'diagnostics') assert.equal(await page.locator('#send-diag').isVisible(), false);
    if (key === 'overview') assert.doesNotMatch(await text('.main'), /没有积压|都传上去了/);
  }
  let release;
  fixture.reply = ({ action }) => action === 'join_public' && new Promise(r => { release = r; });
  await page.click('#hero-actions [data-action="join_public"]');
  await page.getByText('加入中').waitFor();
  await nav('accounts');
  await page.click('#add-public button');
  assert.equal(fixture.actions.filter(k => k === 'join_public').length, 1);
  release(failure('暂时无法加入，请稍后再试。'));
  await toasts.getByText(/暂时无法加入/).waitFor();
  await resetToast();
  fixture.reply = undefined;
  await sync(one);
  await nav('notices');
  for (const [token, expected] of [
    [{ state: 'checking' }, /正在检查账号/],
    [{ state: 'pending', pending: { label: '等原电脑确认', title: '请确认' } }, /等原电脑确认/],
    [{ state: 'problem', problem: { title: '账号需要处理', text: '请确认' } }, /账号需要处理/],
    [{ state: 'invalid', removable: true }, /Token 无效/],
    [{ state: 'offline', error: '网络连接超时' }, /无法确认账号状态/],
  ]) {
    await sync({ ...one, tokens: [{ token: 'sta_…1001', ...token }] });
    assert.match(await text('#notice-list'), expected);
    assert.doesNotMatch(await text('#notice-list'), /登录游戏，绑定角色|点开有敌军/);
    assert.equal((await text('#banners')).trim(), '');
  }
  await sync({ ...one, capture: { state: 'stopped' } });
  assert.match(await text('#notice-list'), /开始上报/);
  await sync({ ...one, capture: { ...one.capture, retrying: true } });
  assert.match(await text('#notice-list'), /自动重试/);
  await sync({ ...one, capture: { ...one.capture, lost: true } });
  assert.match(await text('#notice-list'), /重新抓包/);
  await sync({ ...one, phone: { ...one.phone, blind: true } });
  assert.match(await text('#notice-list'), /未读到手机游戏数据/);
  await sync({ ...one, relogin: { short: '请重登', messages: ['请重新登录游戏。'] } });
  assert.doesNotMatch(await text('#notice-list'), /点开有敌军/);
  assert.equal(await text('#relogin-detail'), '请重新登录游戏。');
  await sync({ ...one, capture: { state: 'error', error: 'dumpcap not found' } });
  await page.click('#notice-list [data-goto="settings"]');
  await page.locator('#capture-mode').waitFor();
  assert.ok(await page.locator('#capture-mode').evaluate(el => el.getBoundingClientRect().bottom < innerHeight));
  await nav('notices');
  await sync(mute);
  await page.click('#notice-list [data-goto="prefs"]');
  fixture.reply = ({ action }) => action === 'set_notice_pref' && ok({ partial: true });
  await page.click('.pref .switch');
  await toasts.getByText(/部分账号未保存成功/).waitFor();
  await resetToast();
  await sync(ready);
  await nav('players');
  // Test full mobile query-share flow in empty card + modal (ensure -> reset -> revoke with confirm modal).
  let qsState = { has_link: false, url: null, created_at: null };
  fixture.reply = (body) => {
    if (body.action === 'query_share') {
      if (body.op === 'ensure') qsState = { has_link: true, url: 'https://stzb.nzery.dev/' + 'q'.repeat(43) + '/', created_at: '2027-01-01T07:00:00Z' };
      else if (body.op === 'reset') qsState = { has_link: true, url: 'https://stzb.nzery.dev/' + 'r'.repeat(43) + '/', created_at: '2027-01-01T07:05:00Z' };
      else if (body.op === 'revoke') qsState = { has_link: false, url: null, created_at: null };
      return ok(qsState);
    }
    if (body.action === 'personal') return failure('临时错误，请重试。');
    return null;
  };
  await page.waitForSelector('#personal-players [data-qs-action="ensure"]');
  await page.click('#personal-players [data-qs-action="ensure"]');
  await page.locator('#personal-players .qs-url-bar code', { hasText: 'q'.repeat(10) }).waitFor();
  await page.click('[data-pquery-share]');
  await page.locator('#query-share-modal:not([hidden])').waitFor();
  await page.click('#query-share-modal [data-qs-action="reset"]');
  await page.locator('#lc-confirm-modal:not([hidden])').waitFor();
  // Pressing Escape cancels only the top confirm modal without closing the underlying share modal.
  await page.keyboard.press('Escape');
  await page.locator('#lc-confirm-modal[hidden]').waitFor({ state: 'attached' });
  await page.locator('#query-share-modal:not([hidden])').waitFor();
  await page.click('#query-share-modal [data-qs-action="reset"]');
  await page.locator('#lc-confirm-modal:not([hidden])').waitFor();
  await page.click('#lc-confirm-ok');
  await page.locator('#query-share-modal .qs-url-bar code', { hasText: 'r'.repeat(10) }).waitFor();
  await page.click('#query-share-modal [data-qs-action="revoke"]');
  await page.locator('#lc-confirm-modal:not([hidden])').waitFor();
  await page.click('#lc-confirm-ok');
  await page.locator('#query-share-modal [data-qs-action="ensure"]').waitFor();
  await page.click('#qs-modal-close');
  await page.locator('#query-share-modal[hidden]').waitFor({ state: 'attached' });
  await resetToast();
  fixture.reply = ({ action }) => action === 'personal' && failure('临时错误，请重试。');
  await page.fill('[data-psearch] input', '示例');
  await page.press('[data-psearch] input', 'Enter');
  await page.waitForSelector('#personal-players .banner');
  fixture.reply = ({ action }) => action === 'personal' && new Promise(r => { release = r; });
  await page.click('[data-prefresh]');
  await page.getByText('正在查询玩家…').waitFor();
  await page.fill('[data-psearch] input', '下一位');
  release(ok(personal));
  await page.waitForSelector('#personal-players .vcard');
  assert.equal(await page.inputValue('[data-psearch] input'), '下一位');
  await nav('chat');
  await sync({ ...ready, chat: { ...ready.chat, state: 'offline', error: '正在自动重连' } });
  for (const id of ['chat-text', 'chat-emoji-button', 'chat-image-button', 'chat-at-button', 'chat-submit']) {
    assert.equal(await page.isDisabled('#' + id), true);
  }
  await sync(ready);
  fixture.reply = ({ action }) => action === 'chat_send' && new Promise(r => { release = r; });
  await page.fill('#chat-text', '第一条');
  await page.press('#chat-text', 'Enter');
  await page.getByText('发送中', { exact: true }).waitFor();
  await page.fill('#chat-text', '第二条');
  release(ok({}));
  await page.waitForSelector('#chat-submit:enabled');
  assert.equal(await page.inputValue('#chat-text'), '第二条');
  fixture.reply = ({ action }) => action === 'chat_send' && failure('发送失败，请稍后重试');
  await page.press('#chat-text', 'Enter');
  await toasts.getByText(/发送失败/).waitFor();
  assert.equal(await page.inputValue('#chat-text'), '第二条');
  await resetToast();
  await nav('phone');
  await page.click('[data-phone-os="iphone"]');
  await page.click('[data-phone-role="1002"]');
  await page.fill('[data-bark-input]', 'example draft');
  await page.click('[data-phone-role="1001"]');
  await page.waitForSelector('[data-action="bark_unbind"]');
  await page.click('[data-phone-role="1002"]');
  assert.equal(await page.inputValue('[data-bark-input]'), '');
  fixture.reply = ({ action, part }) => action === 'phone' && part === 'node' && ok({ nodes: [] });
  await page.click('[data-phone-step="2"]');
  await page.getByText(/暂时取不到二维码/).waitFor();
  const attempts = fixture.actions.filter(a => a === 'phone').length;
  await sync(ready);
  assert.equal(fixture.actions.filter(a => a === 'phone').length, attempts);
  fixture.reply = undefined;
  await page.click('[data-phone-retry]');
  await page.waitForSelector('.qr');
  await nav('about');
  fixture.reply = ({ action }) => action === 'check_update' && ({ status: 502, body: 'bad gateway' });
  await page.click('#check-update');
  await page.getByText(/未能确认操作结果/).waitFor();
  assert.doesNotMatch(await text('#update-state'), /最新版本|502|gateway/);
  await sync({ ...ready, update: { state: 'ready', version: '2.0.0', auto_restart_at: now + 300, notes: '这是一条测试说明。' } });
  await page.click('.release-notes summary');
  await shot('update');
  await nav('notices');
  await page.evaluate(() => sessionStorage.setItem('browser', 'true'));
  await page.reload();
  await page.waitForSelector('#notice-tools:not(.hidden)');
  for (const id of ['open-mini', 'desktop-toggle', 'test-desktop']) assert.equal(await page.locator('#' + id).isVisible(), false);
  assert.deepEqual(fixture.errors, []);
  await page.close();
  console.log('failure, retry, draft and fallback checks passed');
}

async function checkLiveTool(browser) {
  const slots = [
    { start: '14:00', end: '16:00', label: '14:00 - 16:00', kind: 'booked', tag: '已被预约' },
    { start: '18:00', end: '21:00', label: '18:00 - 21:00', kind: 'self', tag: '我的时段' },
    { start: '22:00', end: '24:00', label: '22:00 - 24:00', kind: 'reserved', tag: '官方直播' },
  ];
  const enabledData = {
    ...ready,
    tokens: [
      { ...ready.tokens[0], live_coach: true },
      { ...ready.tokens[1], live_coach: true },
    ],
  };
  for (const theme of ['light', 'classic']) {
    for (const [width, height] of [[1036, 622], [704, 480]]) {
      const { page, fixture, sync, shot } = await open(browser, width, height, theme);
      await sync(ready);
      assert.equal(await page.locator('#nav-live-coach').isVisible(), false);
      const savedUi = {};
      const remoteCmds = [];
      const remotePolls = [];
      const queueOps = [];
      let remotePollHistoryReply = null;
      let queueReplyFn = null;
      let remotePollReply = { ok: true, online: false, age_sec: null, mode: '', rev: 1, state_seq: 0, playback: null, cards: null };
      fixture.reply = (body) => {
        if (body.action === 'set_ui') {
          savedUi[body.key] = body.value;
          return { json: { ok: true, result: null } };
        }
        if (body.action === 'live_coach_info') {
          const isSecond = body.index === 1;
          return { json: { ok: true, result: {
            streamer_id: isSecond ? 2 : 1,
            name: isSecond ? '示例副号' : '示例主播',
            friend_name: isSecond ? '示例乙（备战区）' : '示例甲（备战区）',
            live_start: isSecond ? '19:00' : '18:00',
            live_end: isSecond ? '22:00' : '21:00',
            live_window: isSecond ? '19:00 - 22:00' : '18:00 - 21:00',
            effective_window: isSecond ? '18:45 - 22:15' : '17:45 - 21:15',
            configured: true, in_window: !isSecond, phase: isSecond ? 'closed' : 'open',
            grace_minutes: 15, can_edit: true, cooldown_remaining: 0, slots,
          } } };
        }
        if (body.action === 'live_coach_window') {
          return { json: { ok: true, result: {
            streamer_id: body.index === 1 ? 2 : 1,
            name: body.index === 1 ? '示例副号' : '示例主播',
            friend_name: '示例甲（备战区）',
            live_start: body.live_start, live_end: body.live_end,
            live_window: `${body.live_start} - ${body.live_end}`,
            effective_window: `${body.live_start} - ${body.live_end}`,
            configured: true, in_window: true, phase: 'open',
            grace_minutes: 15, can_edit: false, cooldown_remaining: 86400, slots,
          } } };
        }
        if (body.action === 'live_coach_open') {
          if (body.mode === 'mobile') {
            return { json: { ok: true, result: {
              url: 'https://example.test/live#o=tok_demo',
              mobile_url: 'https://example.test/live?mobile=1&layout=portrait#o=tok_demo',
              pair_url: 'https://stzb.nzery.dev/live?mobile=1',
              pair_code: '482917',
              pair_expires_in: 120,
              mode: 'mobile',
              title: '示例画布',
              key: `lc:${body.index + 1}`,
            } } };
          }
          return { json: { ok: true, result: { url: 'https://example.test/live#o=tok_demo', title: '示例画布', key: `lc:${body.index + 1}` } } };
        }
        if (body.action === 'live_coach_remote_poll') {
          remotePolls.push(body);
          if (body.history && remotePollHistoryReply) {
            return { json: { ok: true, result: remotePollHistoryReply } };
          }
          return { json: { ok: true, result: remotePollReply } };
        }
        if (body.action === 'live_coach_remote_cmd') {
          remoteCmds.push(body.cmd);
          return { json: { ok: true, result: { ok: true, seq: remoteCmds.length, online: true } } };
        }
        if (body.action === 'live_coach_queue') {
          queueOps.push(body.body);
          if (queueReplyFn) {
            const custom = queueReplyFn(body.body);
            if (custom && typeof custom === 'object' && custom.json && Object.prototype.hasOwnProperty.call(custom.json, 'ok')) {
              return custom;
            }
            return { json: { ok: true, result: custom } };
          }
          if (body.body && body.body.action === 'set_dock') {
            return { json: { ok: true, result: { rev: 2, waiting_queue: [], friend_queue: [], history: [], history_count: 0, dock: body.body.dock } } };
          }
          return { json: { ok: true, result: { rev: 2, waiting_queue: [], friend_queue: [], history: [], history_count: 0 } } };
        }
        return null;
      };
      await sync(enabledData);
      assert.equal(await page.locator('#nav-live-coach').isVisible(), true);
      await page.click('#nav-live-coach');
      await page.locator('#page-live_coach.active #lc-open-btn').waitFor();
      await page.locator('#lc-account-select').waitFor();
      if (width === 1036) await shot(`live-coach-${theme}`);

      // Conflict check against 22:00-24:00 disables Save
      await page.selectOption('#lc-start-select', '21:00');
      await page.selectOption('#lc-dur-select', '120');
      assert.equal(await page.isDisabled('#lc-save-btn'), true);
      assert.match(await page.locator('#lc-msg').innerText(), /冲突/);

      // Switch to 2nd enabled account, pick 4:3 wide layout & edit 4:3 Bottom Dock before opening canvas
      await page.selectOption('#lc-account-select', '1');
      await page.locator('#page-live_coach h2', { hasText: '示例副号' }).waitFor();
      await page.click('[data-lc-layout="classic43"]');
      assert.equal(await page.locator('[data-lc-layout="classic43"]').evaluate((n) => n.classList.contains('active')), true);

      // 4:3 Bottom Dock editor modal on pre-live setup page
      const beforeDockOps = queueOps.length;
      await page.click('[data-lc-dock-open="1"]');
      await page.locator('#lc-dock-modal:not([hidden])').waitFor();
      await page.click('[data-dock-tpl="game"]');
      assert.equal(await page.inputValue('#lc-dock-title'), '游戏实战中 · 配将照常排');
      await page.fill('#lc-dock-title', '今晚实测新主五');
      await page.fill('#lc-dock-tags', '真实战报, 按红度定制');
      await page.fill('#lc-dock-notice', '正在看实战，加好友照常排');
      await page.click('[data-dock-theme="crimson"]');
      await page.click('#lc-dock-save-preset');
      await page.locator('.lc-dock-preset-apply', { hasText: '今晚实测新主五' }).waitFor();
      await page.click('#lc-dock-submit');
      await page.locator('#lc-dock-modal[hidden]').waitFor({ state: 'attached' });
      assert.ok(queueOps.length >= beforeDockOps + 2, 'Dock preset save & form submit must call live_coach_queue');
      const lastDockOp = queueOps[queueOps.length - 1];
      assert.equal(lastDockOp.action, 'set_dock');
      assert.equal(lastDockOp.dock.title, '今晚实测新主五');
      assert.equal(lastDockOp.dock.theme, 'crimson');
      assert.deepEqual(lastDockOp.dock.tags, ['真实战报', '按红度定制']);
      assert.equal(lastDockOp.dock.presets.length, 1);
      // Deleting a preset must NOT push unsaved form draft fields live; reset restores defaults; failure keeps modal open
      await page.click('[data-lc-dock-open="1"]');
      await page.locator('#lc-dock-modal:not([hidden])').waitFor();
      await page.fill('#lc-dock-title', '半成品草稿不应上屏');
      const beforeDelOps = queueOps.length;
      await page.click('.lc-dock-preset-del');
      await page.locator('.lc-dock-empty-p').waitFor();
      const delOp = queueOps[queueOps.length - 1];
      assert.equal(queueOps.length, beforeDelOps + 1);
      assert.equal(delOp.action, 'set_dock');
      assert.equal('title' in delOp.dock, false, 'Deleting a preset must only send { presets }, never unsaved form draft');
      assert.deepEqual(delOp.dock.presets, []);
      await page.click('#lc-dock-reset');
      await page.waitForFunction(() => document.getElementById('lc-dock-title')?.value === '率土大数据配主五');
      assert.equal(queueOps[queueOps.length - 1].dock.reset, true);
      queueReplyFn = () => ({ status: 500, json: { ok: false, error: '保存模拟失败' } });
      await page.fill('#lc-dock-title', '失败测试标题');
      await page.click('#lc-dock-save-preset');
      await page.locator('#lc-dock-err', { hasText: '保存模拟失败' }).waitFor();
      assert.equal(await page.locator('.lc-dock-preset-apply').count(), 0, 'Failed preset save must not corrupt draft presets');
      queueReplyFn = null;
      await page.keyboard.press('Escape');
      await page.locator('#lc-dock-modal[hidden]').waitFor({ state: 'attached' });

      await page.click('#lc-open-btn');
      await page.waitForFunction(() => (window.__openedTools || []).length === 1);
      const opened = await page.evaluate(() => window.__openedTools || []);
      assert.equal(opened[0].key, 'lc:2');
      assert.equal(opened[0].layout, 'classic43');
      assert.equal(new URL(opened[0].url).searchParams.get('layout'), 'classic43');

      // Save valid non-conflicting slot while canvas is still closed
      await page.selectOption('#lc-start-select', '16:00');
      await page.selectOption('#lc-dur-select', '120');
      assert.equal(await page.isDisabled('#lc-save-btn'), false);
      await page.click('#lc-save-btn');
      await page.locator('#lc-msg', { hasText: /24 小时/ }).waitFor();

      // Simulate isolated canvas window running & streaming live state back to main deck
      await page.evaluate(() => {
        window.__emitToolWindow({ open: true, fullscreen: false, key: 'lc:2' });
        window.__lastSnap = {
          connected: true, unauthorized: false, standby: false, gateMessage: '',
          official: false, allowCopy: true, hideBar: true, pureMode: false, showGuide: false, cutoffActive: false, layout: 'classic43',
          view: 'roster', top: 5, wander: false, maskName: false, confirmedDone: false, viewingHistory: false,
          analyzing: false, loading: false, advancing: false, hasPendingNew: true, selectedCardId: 'c1',
          session: { daily_goal: 100, completed_count: 28, goal_reached: false },
          friendCount: 74,
          current: { id: 'c1', name: '荆州太守', douyin: '老铁888', hero_count: 86, five_red_count: 14, season_label: '正式服', sum_ratio: 6.42, avg_ratio: 1.28, team_count: 5, is_history: false },
          waitingQueue: [
            { id: 'c1', rank: 1, name: '荆州太守', douyin: '老铁888', hero_count: 86, five_red_count: 14, time: '21:10:02', active: true },
            { id: 'c2', rank: 2, name: '益州先锋', douyin: '率土小王', hero_count: 62, five_red_count: 6, time: '21:11:30', active: false },
          ],
          friendQueue: [
            { char_id: 'u9', rank: 1, name: '江东少年', douyin: '小周', stage: 'card_sent', time: '21:12:00', age: '1分' },
          ],
          history: [
            { id: 'c0', name: '幽州老将', douyin: '大牛', hero_count: 75, five_red_count: 9, status: 'done', time: '20:55:10', active: false },
            { id: 'c9', name: '凉州铁骑', douyin: '阿飞', hero_count: 68, five_red_count: 7, status: 'done', time: '20:42:18', active: false },
          ],
        };
        window.__emitToolState(window.__lastSnap);
      });
      await page.locator('.lc-remote-card .lc-now-name', { hasText: '荆州太守' }).waitFor();
      // Schedule/booking block must be hidden once canvas is running
      assert.equal(await page.locator('#lc-start-select').count(), 0);
      assert.equal(await page.locator('.lc-slots').count(), 0);
      // Wide viewport fills full window height with zero outer scrollbar and places tabbed queue rail on the right
      if (width >= 1000) {
        const boxes = await page.evaluate(() => {
          const main = document.querySelector('.main');
          const deck = document.querySelector('.lc-remote-card')?.getBoundingClientRect();
          const rail = document.querySelector('.lc-queue-rail')?.getBoundingClientRect();
          const topOps = document.querySelector('.lc-live-ops');
          return {
            mainScrollH: main.scrollHeight,
            mainClientH: main.clientHeight,
            deck,
            rail,
            hasMoreBtn: Boolean(topOps?.querySelector('#lc-more-btn')),
            hasTopReset: Boolean(topOps?.querySelector('[data-lc-cmd="reset_session"]')),
            hasTopClear: Boolean(topOps?.querySelector('[data-lc-cmd="clear_all"]')),
            hasRemovedControls: Boolean(document.querySelector('[data-lc-cmd="toggle_wander"],[data-lc-cmd="toggle_mask"],[data-lc-cmd="toggle_layout"],[data-lc-cmd="toggle_guide"],.lc-dock-strip')),
          };
        });
        assert.ok(boxes.mainScrollH <= boxes.mainClientH + 2, `Main pane should not scroll vertically: ${boxes.mainScrollH} > ${boxes.mainClientH}`);
        assert.ok(boxes.rail.left >= boxes.deck.right - 2, 'Queue rail should sit to the right of the remote deck');
        assert.ok(boxes.rail.height >= 420, `Queue rail should fill full viewport height, got ${boxes.rail.height}`);
        assert.equal(boxes.hasMoreBtn, true, 'Compact 更多 menu should sit in top bar');
        assert.equal(boxes.hasTopReset, true, '新场次 should sit in top bar 更多 menu');
        assert.equal(boxes.hasTopClear, true, '清空 should sit in top bar 更多 menu');
        assert.equal(boxes.hasRemovedControls, false, 'Removed low-frequency toggles and dock strip must not clutter live deck');
      }
      if (width === 1036) {
        await shot(`live-coach-remote-${theme}`);
        // Verify zero vertical layout shift between busy and empty-queue states
        const busyGeom = await page.evaluate(() => ({
          nextTop: document.querySelector('[data-lc-cmd="next"]')?.getBoundingClientRect().top || 0,
          ctrlTop: document.querySelector('.lc-ctrl-row')?.getBoundingClientRect().top || 0,
          railTop: document.querySelector('.lc-qlist')?.getBoundingClientRect().top || 0,
        }));
        await page.evaluate(() => {
          window.__emitToolState({
            ...window.__lastSnap,
            current: null, selectedCardId: null, waitingQueue: [], friendQueue: [],
          });
        });
        await page.locator('.lc-now-name', { hasText: '当前空闲' }).waitFor();
        await shot(`live-coach-empty-${theme}`);
        const idleGeom = await page.evaluate(() => ({
          nextTop: document.querySelector('[data-lc-cmd="next"]')?.getBoundingClientRect().top || 0,
          ctrlTop: document.querySelector('.lc-ctrl-row')?.getBoundingClientRect().top || 0,
          railTop: document.querySelector('.lc-qlist')?.getBoundingClientRect().top || 0,
        }));
        assert.ok(Math.abs(idleGeom.nextTop - busyGeom.nextTop) <= 2, `Core action row jumped between empty (${idleGeom.nextTop}) and busy (${busyGeom.nextTop})`);
        assert.ok(Math.abs(idleGeom.ctrlTop - busyGeom.ctrlTop) <= 2, `Ctrl row jumped between empty (${idleGeom.ctrlTop}) and busy (${busyGeom.ctrlTop})`);
        assert.ok(Math.abs(idleGeom.railTop - busyGeom.railTop) <= 2, `Queue list top jumped between empty (${idleGeom.railTop}) and busy (${busyGeom.railTop})`);
        await page.evaluate(() => window.__emitToolState(window.__lastSnap));
        await page.locator('.lc-now-name', { hasText: '荆州太守' }).waitFor();
      }

      // Receiving identical state snapshot must NOT rebuild DOM
      const sameNode = await page.evaluate(() => {
        const before = document.querySelector('.lc-remote-card');
        window.__emitToolState(window.__lastSnap || null);
        return document.querySelector('.lc-remote-card') === before;
      });
      assert.equal(sameNode, true);

      // Canvas toast relays cleanly into main window toast
      await page.evaluate(() => window.__emitToolToast('已复制配将方案'));
      await page.locator('#toasts .toast', { hasText: '已复制配将方案' }).waitFor();

      // V hotkey still relays toggle_layout and persists layout state
      const beforeLayoutCmds = await page.evaluate(() => window.__toolCmds.length);
      await page.keyboard.press('v');
      await page.waitForFunction((n) => window.__toolCmds.length > n, beforeLayoutCmds);
      assert.equal(await page.evaluate(() => window.__toolCmds[window.__toolCmds.length - 1].type), 'toggle_layout');
      for (const nextL of ['portrait', 'landscape', 'classic43']) {
        await page.evaluate((l) => window.__emitToolState({ ...window.__lastSnap, layout: l }), nextL);
        await page.waitForTimeout(30);
        assert.equal(savedUi.coachLayout, nextL);
      }

      await page.click('#lc-more-btn');
      await page.locator('#lc-more-menu:not([hidden])').waitFor();
      await page.click('#lc-win-full');
      await page.click('[data-lc-cmd="next"]');
      await page.click('[data-lc-cmd="top_4"]');
      await page.locator('#lc-friend-list', { hasText: '江东少年' }).waitFor();
      await page.fill('#lc-queue-search', '小周');
      await page.locator('.lc-qlist [data-lc-group="friends"]', { hasText: '江东少年' }).waitFor();
      // Unified search across all 3 queues: from Friends tab, searching a Waiting or History viewer finds them immediately!
      await page.fill('#lc-queue-search', '阿飞');
      await page.locator('.lc-qlist [data-lc-group="history"]', { hasText: '凉州铁骑' }).waitFor();
      assert.equal(await page.locator('.lc-qlist [data-lc-group="waiting"]').count(), 0);
      await page.fill('#lc-queue-search', '州');
      await page.locator('.lc-qlist [data-lc-group="waiting"]', { hasText: '益州先锋' }).waitFor();
      await page.locator('.lc-qlist [data-lc-group="history"]', { hasText: '凉州铁骑' }).waitFor();
      // Typing in search box must NOT fire single-key shortcuts; Esc blurs back to hotkeys
      const beforeSearchCmds = await page.evaluate(() => window.__toolCmds.length);
      await page.keyboard.press('Space');
      await page.keyboard.press('w');
      assert.equal(await page.evaluate(() => window.__toolCmds.length), beforeSearchCmds);
      await page.keyboard.press('Escape');
      await page.fill('#lc-queue-search', '');
      await page.keyboard.press('Escape');

      // Q cycles right-hand tabs: friends -> waiting -> history -> friends with zero list-top jump
      const friendsListTop = await page.evaluate(() => document.querySelector('.lc-qlist')?.getBoundingClientRect().top || 0);
      await page.keyboard.press('q');
      await page.locator('#lc-wait-list', { hasText: '益州先锋' }).waitFor();
      const waitListTop = await page.evaluate(() => document.querySelector('.lc-qlist')?.getBoundingClientRect().top || 0);
      assert.ok(Math.abs(waitListTop - friendsListTop) <= 2, `Queue list top jumped on tab switch: friends=${friendsListTop} wait=${waitListTop}`);
      // Unified search + '/' shortcut + autoMode phase change must NOT tear down focused input!
      await page.evaluate(() => {
        window.__emitToolState({ ...window.__lastSnap, autoMode: true, autoPhase: 'preview' });
      });
      await page.locator('.lc-auto-badge', { hasText: '自动·主五' }).waitFor();
      assert.equal(await page.locator('.lc-auto-badge').innerText(), '自动·主五');
      await page.keyboard.press('/');
      await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'lc-queue-search');
      await page.evaluate(() => { window.__waitInpRef = document.getElementById('lc-queue-search'); });
      await page.fill('#lc-queue-search', '益州');
      await page.locator('.lc-qlist [data-lc-group="waiting"]', { hasText: '益州先锋' }).waitFor();
      await page.evaluate(() => {
        window.__emitToolState({ ...window.__lastSnap, autoMode: true, autoPhase: 'gap_sim' });
      });
      await page.locator('.lc-auto-badge', { hasText: '自动·补强主五' }).waitFor();
      assert.equal(await page.locator('.lc-auto-badge').innerText(), '自动·补强主五');
      const sameWaitInp = await page.evaluate(() => document.getElementById('lc-queue-search') === window.__waitInpRef && document.activeElement === window.__waitInpRef);
      assert.equal(sameWaitInp, true, 'autoMode update must NOT replace or blur focused queue search input');

      // Note editing modal works directly from filtered search list & survives live autoMode state updates!
      const beforeNoteCnt = await page.evaluate(() => window.__toolCmds.length);
      await page.locator('.lc-qlist [data-lc-note-edit]').first().click();
      await page.locator('#lc-note-modal:not([hidden]) #lc-note-input').waitFor();
      const noteInpW = await page.evaluate(() => document.getElementById('lc-note-input').getBoundingClientRect().width);
      assert.ok(noteInpW >= 240, `Note modal input must be wide & usable, got ${noteInpW}px`);
      if (width === 1036 && theme === 'light') await shot('live-coach-note-modal');
      // Incoming state refresh while typing must NOT close modal or reset typed text
      await page.fill('#lc-note-input', '补填抖音');
      await page.evaluate(() => {
        window.__emitToolState({ ...window.__lastSnap, autoMode: true, autoPhase: 'gap', autoRemainSec: 4 });
      });
      assert.equal(await page.locator('#lc-note-input').inputValue(), '补填抖音');
      // Esc cancels without sending set_note
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#lc-note-modal').isHidden(), true);
      assert.equal(await page.evaluate(() => window.__toolCmds.length), beforeNoteCnt);
      // Re-open, type and Enter commits set_note + optimistically updates visible UI
      await page.locator('.lc-qlist [data-lc-note-edit]').first().click();
      await page.locator('#lc-note-modal:not([hidden]) #lc-note-input').waitFor();
      await page.fill('#lc-note-input', '补填抖音');
      await page.keyboard.press('Enter');
      await page.waitForFunction((n) => window.__toolCmds.length > n, beforeNoteCnt);
      const lastNoteCmd = await page.evaluate(() => window.__toolCmds[window.__toolCmds.length - 1]);
      assert.equal(lastNoteCmd.type, 'set_note');
      assert.equal(lastNoteCmd.note, '补填抖音');
      await page.locator('.lc-qlist', { hasText: '补填抖音' }).waitFor();
      // Clear note via modal 清空备注 button
      const beforeClrNote = await page.evaluate(() => window.__toolCmds.length);
      await page.locator('.lc-qlist [data-lc-note-edit]').first().click();
      await page.locator('#lc-note-modal:not([hidden]) #lc-note-clear').click();
      await page.waitForFunction((n) => window.__toolCmds.length > n, beforeClrNote);
      assert.equal(await page.evaluate(() => window.__toolCmds[window.__toolCmds.length - 1].note), '');
      // Clear search via inline × button
      await page.locator('#lc-search-clear').click();
      assert.equal(await page.locator('#lc-queue-search').inputValue(), '');
      await page.evaluate(() => {
        window.__emitToolState({ ...window.__lastSnap, autoMode: false, autoPhase: 'idle', autoRemainSec: 0 });
      });

      await page.keyboard.press('q');
      await page.locator('#lc-queue-search').waitFor();
      const histListTop = await page.evaluate(() => document.querySelector('.lc-qlist')?.getBoundingClientRect().top || 0);
      assert.ok(Math.abs(histListTop - friendsListTop) <= 2, `Queue list top jumped on history tab: friends=${friendsListTop} history=${histListTop}`);
      await page.fill('#lc-queue-search', '阿飞');
      await page.locator('.lc-qlist [data-lc-group="history"]', { hasText: '凉州铁骑' }).waitFor();
      assert.equal(await page.locator('.lc-qlist', { hasText: '幽州老将' }).count(), 0);
      await page.locator('.lc-qlist [data-lc-cmd="select_history"]').click();
      // Clicking any tab clears unified search and returns to that tab cleanly
      await page.click('[data-lc-qtab="friends"]');
      assert.equal(await page.locator('#lc-queue-search').inputValue(), '');
      await page.locator('#lc-friend-list', { hasText: '江东少年' }).waitFor();
      // Regression: toggling 未备注 during search triggers full re-render; clearing search via input must restore #lc-toggle-pending!
      await page.fill('#lc-queue-search', '小周');
      await page.click('#lc-toggle-nonote');
      await page.click('#lc-toggle-nonote');
      await page.fill('#lc-queue-search', '');
      await page.locator('#lc-toggle-pending:not([hidden])').waitFor();
      await page.keyboard.press('Escape');

      // 清空 requires explicit modal confirmation via 更多 menu (cancel does nothing; confirm sends clear_all)
      const beforeClearCnt = await page.evaluate(() => window.__toolCmds.length);
      await page.click('#lc-more-btn');
      await page.locator('#lc-more-menu:not([hidden])').waitFor();
      await page.click('.lc-more-menu [data-lc-cmd="clear_all"]');
      await page.locator('#lc-confirm-modal:not([hidden])').waitFor();
      await page.click('#lc-confirm-cancel');
      assert.equal(await page.locator('#lc-confirm-modal').isHidden(), true);
      assert.equal(await page.evaluate(() => window.__toolCmds.length), beforeClearCnt);
      await page.click('#lc-more-btn');
      await page.locator('#lc-more-menu:not([hidden])').waitFor();
      await page.click('.lc-more-menu [data-lc-cmd="clear_all"]');
      await page.locator('#lc-confirm-modal:not([hidden])').waitFor();
      await page.click('#lc-confirm-ok');
      assert.equal(await page.locator('#lc-confirm-modal').isHidden(), true);

      // Keyboard shortcuts: Space toggles roster <-> gap, 3/5 top, W/M/J/G/-/+/F
      await page.keyboard.press('Space');
      await page.keyboard.press('3');
      await page.keyboard.press('w');
      await page.keyboard.press('m');
      await page.keyboard.press('j');
      await page.keyboard.press('g');
      await page.keyboard.press('-');
      await page.keyboard.press('+');
      await page.keyboard.press('f');

      // Space during analyzing sends skip_ceremony; gap phase renders auto badge cleanly
      // Also verify dual-display topbar never clips #lc-account-select and gap try-row stays scrollable/clickable
      await page.evaluate(() => {
        window.__emitToolWindow({ open: true, fullscreen: false, key: 'lc:2', displays: 2 });
        window.__emitToolState({
          ...window.__lastSnap,
          view: 'gap',
          tryOptions: [
            { value: 'h1', label: '+曹操' }, { value: 's1', label: '+垒实' },
            { value: 'both', label: '+两者同时' }, { value: 'alt', label: '+替代方案' },
          ],
          analyzing: true, autoMode: true, autoPhase: 'gap',
        });
      });
      await page.locator('.lc-auto-badge', { hasText: '自动·补强' }).waitFor();
      assert.equal(await page.locator('.lc-auto-badge').innerText(), '自动·补强');
      const barFit = await page.evaluate(() => {
        const bar = document.querySelector('.lc-live-bar')?.getBoundingClientRect();
        const sel = document.getElementById('lc-account-select')?.getBoundingClientRect();
        const card = document.querySelector('.lc-remote-card');
        const cardStyle = card ? getComputedStyle(card).overflowY : '';
        return {
          selInside: Boolean(bar && sel && sel.left >= bar.left - 1 && sel.right <= bar.right + 1 && sel.width >= 60),
          cardScrollable: card ? (card.scrollHeight <= card.clientHeight + 2 || cardStyle === 'auto' || cardStyle === 'scroll') : false,
        };
      });
      assert.equal(barFit.selInside, true, `Account select clipped in topbar at ${width}x${height}`);
      assert.equal(barFit.cardScrollable, true, `Left remote card clipped without scroll on gap try-row at ${width}x${height}`);
      await page.locator('.lc-try-row [data-lc-try="h1"]').click();
      // Standby state auto-closes open note modal so stale noteTarget cannot fire
      await page.locator('.lc-now-edit').click();
      await page.locator('#lc-note-modal:not([hidden])').waitFor();
      await page.evaluate(() => window.__emitToolState({ ...window.__lastSnap, standby: true }));
      assert.equal(await page.locator('#lc-note-modal').isHidden(), true, 'standby state must auto-close open note modal');
      await page.evaluate(() => {
        window.__emitToolState({ ...window.__lastSnap, analyzing: true, autoMode: true, autoPhase: 'gap' });
      });
      await page.locator('.lc-auto-badge', { hasText: '自动·补强' }).waitFor();
      await page.keyboard.press('Space');
      await page.evaluate(() => {
        window.__emitToolState({ ...window.__lastSnap, view: 'gap', analyzing: false, autoMode: false });
      });
      await page.keyboard.press('Space');
      await page.evaluate(() => {
        window.__emitToolState({
          ...window.__lastSnap,
          view: 'roster',
          mustHero: 100478,
          mustOptions: [
            { id: 100478, label: '陆逊·S2', red: 5, isNewMeta: true },
            { id: 100800, label: '蒋琬·XP', red: 0, isNewMeta: false },
          ],
        });
      });
      await page.locator('.lc-now-badges .tag', { hasText: '必带·陆逊·S2' }).waitFor();
      const optTexts = await page.locator('#lc-must-select option').allTextContents();
      assert.ok(optTexts.some((t) => t.includes('陆逊·S2 (满红 · 新)')), `must option format mismatch: ${JSON.stringify(optTexts)}`);
      assert.ok(optTexts.some((t) => t.includes('蒋琬·XP (白板)')), `0-red must option should show 白板: ${JSON.stringify(optTexts)}`);
      // Focus select -> defer incoming snapshot -> press Escape to blur and flush deferredRender without changing value
      await page.locator('#lc-must-select').focus();
      await page.evaluate(() => {
        window.__emitToolState({
          ...window.__lastSnap,
          view: 'roster',
          mustHero: 100478,
          mustOptions: [
            { id: 100478, label: '陆逊·S2', red: 5, isNewMeta: true },
            { id: 100800, label: '蒋琬·XP', red: 0, isNewMeta: false },
          ],
          cutoffActive: true,
        });
      });
      await page.keyboard.press('Escape');
      await page.locator('#lc-more-menu [data-lc-cmd="toggle_cutoff"].is-warn').waitFor({ state: 'attached' });
      await page.selectOption('#lc-must-select', '100800');
      await page.click('[data-lc-cmd="clear_must"]');
      // Switching to gap view must disable #lc-must-select
      await page.evaluate(() => {
        window.__emitToolState({ ...window.__lastSnap, view: 'gap', mustHero: null, mustOptions: [] });
      });
      assert.equal(await page.locator('#lc-must-select').isDisabled(), true, 'gap view must disable #lc-must-select');

      const cmds = await page.evaluate(() => ({ cmds: window.__toolCmds, ctrls: window.__toolControls }));
      assert.ok(cmds.ctrls.includes('fullscreen'));
      assert.ok(cmds.ctrls.includes('focus'));
      assert.ok(cmds.cmds.some((c) => c.type === 'next'));
      assert.ok(cmds.cmds.some((c) => c.type === 'set_top' && c.top === 4));
      assert.ok(cmds.cmds.some((c) => c.type === 'set_top' && c.top === 3));
      assert.ok(cmds.cmds.some((c) => c.type === 'set_view' && c.view === 'gap'));
      assert.ok(cmds.cmds.some((c) => c.type === 'set_view' && c.view === 'roster'));
      assert.ok(cmds.cmds.some((c) => c.type === 'skip_ceremony'));
      assert.ok(cmds.cmds.some((c) => c.type === 'toggle_wander'));
      assert.ok(cmds.cmds.some((c) => c.type === 'set_must' && c.hero === 100800));
      assert.ok(cmds.cmds.some((c) => c.type === 'set_must' && c.hero === null));
      assert.ok(cmds.cmds.some((c) => c.type === 'toggle_mask'));
      assert.ok(cmds.cmds.some((c) => c.type === 'toggle_cutoff'));
      assert.ok(cmds.cmds.some((c) => c.type === 'toggle_guide'));
      assert.ok(cmds.cmds.some((c) => c.type === 'goal_delta' && c.delta === -10));
      assert.ok(cmds.cmds.some((c) => c.type === 'goal_delta' && c.delta === 10));
      assert.ok(cmds.cmds.some((c) => c.type === 'select_card' && c.id === 'c9' && c.isHistory === true));
      assert.ok(cmds.cmds.some((c) => c.type === 'clear_all'));

      // Unauthorized state offers one-click in-place reconnect (reload=true)
      await page.evaluate(() => window.__emitToolState({
        connected: false, unauthorized: true, standby: false, gateMessage: '当前状态已失效',
      }));
      await page.locator('#lc-reconnect-btn').waitFor();
      await page.click('#lc-reconnect-btn');
      await page.waitForFunction(() => (window.__openedTools || []).length === 2);
      const reconnected = await page.evaluate(() => window.__openedTools[1]);
      assert.equal(reconnected.reload, true);

      // Mobile pure-screen remote-only mode (no local Electron window opened!)
      const mobileServerCards = {
        rev: 5,
        active_id: 'c1',
        waiting_queue: [
          { id: 'c1', char_id: 'mc1', sender: '荆州太守', douyin_note: '老铁888', hero_count: 86, five_red_count: 14, opened_at: 1798111300 },
          { id: 'c2', char_id: 'mc2', sender: '益州先锋', douyin_note: '率土小王', hero_count: 62, five_red_count: 6, opened_at: 1798111360 },
        ],
        friend_queue: [
          { char_id: 'u9b', sender: '江东晚发卡', douyin_note: '小晚', stage: 'card_sent', applied_at: 1798111100, accepted_at: 1798111110, card_sent_at: 1798111260 },
          { char_id: 'u9', sender: '江东少年', douyin_note: '小周', stage: 'card_sent', applied_at: 1798111200, accepted_at: 1798111205, card_sent_at: 1798111210 },
          {
            char_id: 'u10', sender: '西凉义士', douyin_note: '', stage: 'accepted', card_opened: true,
            chat_candidates: [{ text: '林河', recommended: true, source: 'ai' }, { text: '老哥', recommended: false, source: 'chat' }],
            recent_chats: ['老哥', '林河'],
            applied_at: Math.floor(Date.now() / 1000) - 960, accepted_at: Math.floor(Date.now() / 1000) - 900,
          },
        ],
        cards: [
          { id: 'c1', char_id: 'mc1', sender: '荆州太守', douyin_note: '老铁888', hero_count: 86, five_red_count: 14, opened_at: 1798111300 },
          { id: 'c2', char_id: 'mc2', sender: '益州先锋', douyin_note: '率土小王', hero_count: 62, five_red_count: 6, opened_at: 1798111360 },
        ],
        history: [],
        history_count: 1,
        history_omitted: true,
        session: { daily_goal: 100, completed_count: 28, goal_reached: false },
        friend_count: 74,
      };
      remotePollReply = { ok: true, online: false, age_sec: null, mode: '', rev: 5, state_seq: 0, playback: null, cards: mobileServerCards };
      remotePollHistoryReply = {
        ok: true, online: true, age_sec: 0.4, mode: 'mobile', rev: 5, state_seq: 1,
        playback: null,
        cards: {
          ...mobileServerCards,
          history_omitted: false,
          history: [{ id: 'h1', char_id: 'hc1', sender: '凉州历史哥', douyin_note: '老凉', hero_count: 70, five_red_count: 8, status: 'done', completed_at: 1798110000 }],
        },
      };
      queueReplyFn = (qbody) => {
        if (qbody.action === 'set_note') {
          const item = mobileServerCards.friend_queue.find((x) => x.char_id === qbody.char_id);
          if (item) {
            item.douyin_note = qbody.note;
            if (qbody.note) item.chat_candidates = [];
          }
          mobileServerCards.rev += 1;
        }
        // Mirror real server store.list_cards() payload which includes legacy `cards` Array!
        return { ...mobileServerCards, cards: [...mobileServerCards.waiting_queue] };
      };
      await page.evaluate(() => window.__emitToolWindow({ open: false, fullscreen: false, key: '' }));
      await page.locator('#lc-mobile-btn').waitFor();
      const openCntBeforeMobile = await page.evaluate(() => (window.__openedTools || []).length);
      await page.click('#lc-mobile-btn');
      await page.locator('#lc-pair-modal:not([hidden]) #lc-pair-code', { hasText: '482 917' }).waitFor();
      assert.equal(await page.evaluate(() => (window.__openedTools || []).length), openCntBeforeMobile, 'Mobile mode must NOT open local Electron window');
      await page.locator('.lc-live-bar .state', { hasText: '等待手机配对' }).waitFor();
      // Even while phone is OFFLINE, right-hand queue rail is live from authoritative server cards and edits go straight to live_coach_queue!
      await page.click('#lc-pair-close');
      await page.locator('#lc-friend-list', { hasText: '江东少年' }).waitFor();
      const friendOrder = await page.evaluate(() => Array.from(document.querySelectorAll('#lc-friend-list .lc-qname')).map((el) => el.textContent));
      assert.deepEqual(friendOrder, ['江东少年', '江东晚发卡', '西凉义士'], `Expected card_sent sorted by card_sent_at then accepted, got ${friendOrder.join(',')}`);
      await page.locator('#lc-friend-list', { hasText: '久未发请求' }).waitFor();
      await page.locator('#lc-friend-list', { hasText: '发请求 ' }).first().waitFor();
      await page.locator('#lc-queue-search').waitFor();
      // Unified search in offline mode triggers on-demand history=1 fetch directly from Friends tab without losing focus!
      await page.fill('#lc-queue-search', '凉州历史');
      await page.locator('.lc-qlist [data-lc-group="history"]', { hasText: '凉州历史哥' }).waitFor({ timeout: 4000 });
      assert.ok(remotePolls.some((p) => Boolean(p.history)), 'Unified search must trigger on-demand history=1 fetch');
      const beforeSearchReqOps = queueOps.length;
      await page.locator('.lc-qlist [data-lc-cmd="requeue_card"]').first().click();
      await page.waitForTimeout(80);
      assert.equal(queueOps[beforeSearchReqOps]?.action, 'requeue_card', 'Unified search requeue_card must work directly');
      assert.equal(queueOps[beforeSearchReqOps]?.include_history, true, 'Unified search queue write must include_history: true');
      // Waiting tab in offline mode clears search, hides '上屏' (canvas offline), and sends exact server action names promote_card / skip_card
      await page.click('[data-lc-qtab="waiting"]');
      assert.equal(await page.locator('#lc-queue-search').inputValue(), '');
      await page.locator('#lc-wait-list', { hasText: '益州先锋' }).waitFor();
      assert.equal(await page.locator('#lc-wait-list [data-lc-cmd="select_card"]').count(), 0, 'Offline queue must hide select_card button');
      const beforePromOps = queueOps.length;
      await page.locator('#lc-wait-list [data-lc-cmd="promote_card"]').first().click();
      await page.waitForFunction(() => true);
      await page.waitForTimeout(80);
      assert.equal(queueOps[beforePromOps]?.action, 'promote_card', 'promote_card must send exact server action name');
      const beforeSkipOps = queueOps.length;
      await page.locator('#lc-wait-list [data-lc-cmd="skip_card"]').first().click();
      await page.waitForTimeout(80);
      assert.equal(queueOps[beforeSkipOps]?.action, 'skip_card', 'skip_card must send exact server action name');
      await page.click('[data-lc-qtab="friends"]');
      const beforeQueueOps = queueOps.length;
      await page.locator('#lc-friend-list [data-lc-note-edit]').first().click();
      await page.locator('#lc-note-modal:not([hidden]) #lc-note-input').waitFor();
      await page.fill('#lc-note-input', '离线直改');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('#lc-friend-list')?.innerText.includes('离线直改'));
      // Regression guard: legacy `cards` Array returned by live_coach_queue must NEVER wipe friend_queue or waiting_queue!
      assert.equal(await page.locator('#lc-friend-list .lc-qitem').count(), 3, 'live_coach_queue response with legacy cards Array must NOT empty friend_queue');
      assert.equal(queueOps.length, beforeQueueOps + 1, 'Queue note edit must go directly to live_coach_queue');
      assert.equal(queueOps[queueOps.length - 1].action, 'set_note');
      assert.equal(queueOps[queueOps.length - 1].note, '离线直改');
      assert.ok(remotePolls.some((p) => p.wait === 25), 'Desktop event loop must issue 25s long-poll');

      // B3 regression guard: navigating away to another page & returning MUST resume event loop cleanly (no dead loop!)
      await page.click('[data-page="overview"]');
      await page.locator('#page-overview.active').waitFor();
      const pollCountBeforeReturn = remotePolls.length;
      await page.click('#nav-live-coach');
      await page.locator('#page-live_coach.active').waitFor();
      await page.waitForTimeout(150);
      assert.ok(remotePolls.length > pollCountBeforeReturn, 'Returning to live_coach page must restart event loop without deadlock');

      // Simulate phone coming online with SLIM playback snapshot (no embedded queues!) -> merges cleanly with serverCards
      const slimMobilePlayback = {
        connected: true, unauthorized: false, standby: false, gateMessage: '',
        official: false, allowCopy: true, hideBar: true, pureMode: false, showGuide: false, cutoffActive: false,
        layout: 'portrait', view: 'roster', top: 5, wander: false, maskName: false, confirmedDone: false,
        viewingHistory: false, analyzing: false, loading: false, advancing: false, autoMode: false, autoPhase: 'idle',
        selectedCardId: 'c1', currentId: 'c1', currentTeamCount: 5, currentSumRatio: 6.42, currentAvgRatio: 1.28,
        tryTarget: '', tryOptions: [],
      };
      remotePollReply = { ok: true, online: true, age_sec: 0.4, mode: 'mobile', rev: mobileServerCards.rev, state_seq: 1, playback: slimMobilePlayback };
      remotePollHistoryReply.playback = slimMobilePlayback;
      await page.locator('.lc-live-bar .state', { hasText: '手机已连接' }).waitFor({ timeout: 4000 });
      assert.equal(await page.locator('#lc-pair-modal').isHidden(), true, 'Pairing modal must auto-close once phone connects');
      await page.locator('.lc-remote-card .lc-now-name', { hasText: '荆州太守' }).waitFor();

      // Switching to History tab triggers on-demand history=1 fetch & requeue_card sends exact action + include_history:true
      await page.click('[data-lc-qtab="history"]');
      await page.locator('#lc-wait-list', { hasText: '凉州历史哥' }).waitFor({ timeout: 4000 });
      assert.ok(remotePolls.some((p) => Boolean(p.history)), 'History tab must trigger on-demand history=1 fetch');
      const beforeReqOps = queueOps.length;
      await page.locator('#lc-wait-list [data-lc-cmd="requeue_card"]').first().click();
      await page.waitForTimeout(80);
      assert.equal(queueOps[beforeReqOps]?.action, 'requeue_card', 'requeue_card must send exact server action name');
      assert.equal(queueOps[beforeReqOps]?.include_history, true, 'History tab queue write must request include_history: true');
      await page.click('[data-lc-qtab="friends"]');

      // Async late events from closing local Electron window must NOT wipe or overwrite mobile remote state
      await page.evaluate(() => {
        window.__emitToolWindow({ open: false, fullscreen: false, key: '' });
        window.__emitToolState({ ...window.__lastSnap, layout: 'landscape', view: 'gap' });
      });
      assert.equal(await page.locator('.lc-live-bar .state', { hasText: '手机已连接' }).isVisible(), true);
      // Mobile remote-only hides layout/guide/copy controls and blocks V/G/C keys
      assert.equal(await page.locator('[data-lc-cmd="toggle_layout"]').count(), 0);
      assert.equal(await page.locator('[data-lc-cmd="toggle_guide"]').count(), 0);
      assert.equal(await page.locator('[data-lc-cmd="copy"]').count(), 0);
      const beforeBlockedCount = remoteCmds.length;
      await page.keyboard.press('v');
      await page.keyboard.press('g');
      await page.keyboard.press('c');
      await page.waitForTimeout(80);
      assert.equal(remoteCmds.length, beforeBlockedCount, 'V/G/C hotkeys must be blocked in mobile remote-only mode');

      await page.keyboard.press('Space');
      await page.waitForTimeout(150);
      assert.ok(remoteCmds.some((c) => c && c.type === 'set_view' && c.view === 'gap'), 'Keyboard Space in mobile remote-only mode must forward set_view command');

      // Queue reply copy button works in BOTH friend_queue (before opening card) and waiting_queue
      await page.evaluate(() => {
        window.__copiedTexts = [];
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { writeText: async (txt) => { window.__copiedTexts.push(txt); } },
        });
      });
      await page.click('[data-lc-qtab="friends"]');
      await page.locator('[data-lc-copy-friend]').first().waitFor();
      // card_sent is always sorted ahead of accepted
      assert.equal(await page.locator('[data-lc-copy-friend]').first().innerText(), '复制通知');
      await page.locator('[data-lc-copy-friend]').first().click();
      await page.waitForFunction(() => (window.__copiedTexts || []).length >= 1);
      const copiedFriendReply = await page.evaluate(() => window.__copiedTexts[0]);
      assert.match(copiedFriendReply, /卡池信息已录入/);
      assert.match(copiedFriendReply, /删除好友是正常流程/);
      assert.match(copiedFriendReply, /预计约 4 分钟/);
      assert.equal(await page.locator('[data-lc-copy-friend]').first().innerText(), '已通知');

      const remindBtn = page.locator('[data-lc-copy-friend="u10"]');
      assert.equal(await remindBtn.innerText(), '催发请求');
      await remindBtn.click();
      await page.waitForFunction(() => (window.__copiedTexts || []).length >= 2);
      const copiedRemind = await page.evaluate(() => window.__copiedTexts[1]);
      assert.match(copiedRemind, /请先回复你的抖音昵称，并把配将请求发给我/);
      assert.equal(await remindBtn.innerText(), '已催发');

      // One-click private chat candidate chip sets Douyin note without opening modal
      const candChip = page.locator('[data-lc-quick-note="林河"][data-lc-char="u10"]');
      await candChip.waitFor();
      assert.ok((await candChip.innerText()).includes('★ 林河'), 'AI-recommended candidate chip must show star marker');
      const opsBeforeQuick = queueOps.length;
      await candChip.click();
      await page.waitForFunction(() => document.querySelector('#lc-friend-list')?.innerText.includes('林河'));
      assert.equal(queueOps[opsBeforeQuick]?.action, 'set_note');
      assert.equal(queueOps[opsBeforeQuick]?.char_id, 'u10');
      assert.equal(queueOps[opsBeforeQuick]?.note, '林河');

      // Layout zero-shift check during autoMode roster <-> gap transitions (try-row renders on demand in gap view)
      const topBeforeGap = await page.locator('.lc-ctrl-row').evaluate((el) => Math.round(el.getBoundingClientRect().top));
      const subHBefore = await page.locator('.lc-now-sub').evaluate((el) => Math.round(el.getBoundingClientRect().height));
      remotePollReply = {
        ok: true, online: true, age_sec: 0.2, mode: 'mobile', rev: mobileServerCards.rev, state_seq: 2,
        playback: {
          ...slimMobilePlayback,
          autoMode: true, autoPhase: 'gap', autoPaceTier: '蓄水', view: 'gap',
          tryOptions: [{ value: 'h100021', label: '+曹操' }, { value: 'both', label: '+两者' }],
        },
      };
      await page.locator('.lc-try-row [data-lc-try="h100021"]').waitFor({ timeout: 4000 });
      const topDuringGap = await page.locator('.lc-ctrl-row').evaluate((el) => Math.round(el.getBoundingClientRect().top));
      const subHDuring = await page.locator('.lc-now-sub').evaluate((el) => Math.round(el.getBoundingClientRect().height));
      assert.equal(topDuringGap, topBeforeGap, `Ctrl row shifted vertically on roster->gap: ${topBeforeGap} -> ${topDuringGap}`);
      assert.equal(subHDuring, subHBefore, `Now-sub row height changed: ${subHBefore} -> ${subHDuring}`);

      // In autoMode (5-minute sweet-spot), newly sent card_sent replies must quote >= 5 minutes!
      await page.locator('[data-lc-copy-friend]').first().click();
      await page.waitForFunction((n) => (window.__copiedTexts || []).length > n, 2);
      const copiedAutoSweet = await page.evaluate(() => window.__copiedTexts.at(-1));
      assert.match(copiedAutoSweet, /预计约 5 分钟/, `Expected 5-min sweet-spot ETA in autoMode, got: ${copiedAutoSweet}`);
      assert.match(copiedAutoSweet, /请到抖音直播间等待截屏保存/, `Expected Douyin screenshot hint, got: ${copiedAutoSweet}`);

      await page.click('[data-lc-qtab="waiting"]');
      await page.locator('[data-lc-copy-reply]').first().waitFor();
      const beforeWaitCopyCnt = await page.evaluate(() => (window.__copiedTexts || []).length);
      await page.locator('[data-lc-copy-reply]').nth(1).click();
      await page.waitForFunction((n) => (window.__copiedTexts || []).length > n, beforeWaitCopyCnt);
      const copiedReply = await page.evaluate(() => window.__copiedTexts.at(-1));
      assert.match(copiedReply, /卡池信息已录入/);
      assert.match(copiedReply, /删除好友是正常流程/);
      assert.match(copiedReply, /预计约 2 分钟/);
      assert.equal(await page.locator('[data-lc-copy-reply]').nth(1).innerText(), '已通知');

      // Exit remote-only mode round-trip cleanly restores landing view
      await page.click('#lc-remote-exit');
      await page.locator('#lc-mobile-btn').waitFor();

      // Optional LAN external renderer flow: configure -> one-click start with exact physical pixels -> toggle layout V -> stop
      const lanStarts = [];
      let lanStopped = 0;
      const prevReply = fixture.reply;
      fixture.reply = (body) => {
        if (body.action === 'live_coach_renderer_set') {
          const url = body.url || '';
          fixture.data.settings = { ...fixture.data.settings, live_coach_renderer: url };
          return { json: { ok: true, result: { url } } };
        }
        if (body.action === 'live_coach_renderer_start') {
          lanStarts.push(body);
          const lay = body.layout || 'landscape';
          const dims = lay === 'classic43' ? [1440, 1080] : (lay === 'portrait' ? [1080, 1920] : [1920, 1080]);
          return {
            json: {
              ok: true,
              result: {
                ok: true,
                view_url: 'http://10.0.0.2:18080/view',
                layout: lay,
                width: dims[0],
                height: dims[1],
                title: '官方直播',
                key: 'lc:official',
                output_mode: 'webrtc',
              },
            },
          };
        }
        if (body.action === 'live_coach_renderer_stop') {
          lanStopped += 1;
          return { json: { ok: true, result: { ok: true } } };
        }
        if (body.action === 'live_coach_bgm') {
          if (body.op === 'next') return { json: { ok: true, result: { available: true, playing: true, paused: false, title: '轻古风五声', count: 2 } } };
          if (body.op === 'toggle') return { json: { ok: true, result: { available: true, playing: false, paused: true, title: '轻古风五声', count: 2 } } };
          return { json: { ok: true, result: { available: true, playing: true, paused: false, title: '舒缓钢琴', count: 2 } } };
        }
        return prevReply(body);
      };

      await page.click('#lc-renderer-cfg');
      await page.locator('#lc-renderer-modal:not([hidden])').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('#lc-renderer-modal[hidden]').waitFor({ state: 'attached' });
      await page.click('#lc-renderer-cfg');
      await page.locator('#lc-renderer-modal:not([hidden])').waitFor();
      await page.fill('#lc-renderer-input', 'http://10.0.0.2:18080');
      await page.click('#lc-renderer-submit');
      await page.locator('#lc-renderer-btn').waitFor();
      await page.click('[data-lc-layout="landscape"]');

      // Direct mode switch on live-coach page: stream mode must NOT open local view window on start or layout switch
      await page.locator('#lc-renderer-mode-pick [data-lc-rmode="stream"]').waitFor();
      await page.click('#lc-renderer-mode-pick [data-lc-rmode="stream"]');
      const openedBeforeStreamStart = await page.evaluate(() => (window.__openedTools || []).length);
      await page.click('#lc-renderer-btn');
      await page.locator('#lc-renderer-stop').waitFor();
      await page.locator('#lc-renderer-mode-live [data-lc-rmode="stream"].active').waitFor();
      assert.equal(lanStarts.length, 1);
      assert.equal(lanStarts[0].preview, undefined, 'Cold start must not send retired preview flag');
      assert.equal(
        await page.evaluate(() => (window.__openedTools || []).length),
        openedBeforeStreamStart,
        'Stream mode must not open local view window on start',
      );
      // Reloading in stream mode must still NOT open local view window
      await page.click('#lc-more-btn');
      await page.locator('#lc-more-menu:not([hidden]) #lc-renderer-restart').waitFor();
      await page.click('#lc-renderer-restart');
      await page.waitForFunction(() => {
        const b = document.querySelector('#lc-renderer-stop');
        return b && !b.disabled;
      });
      assert.equal(lanStarts.length, 2);
      assert.equal(
        await page.evaluate(() => (window.__openedTools || []).length),
        openedBeforeStreamStart,
        'Stream mode must not open local view window on reload',
      );
      // Layout switch (V hotkey) in stream mode must also NOT open local view window
      await page.keyboard.press('v');
      await page.waitForFunction(() => {
        const b = document.querySelector('#lc-renderer-stop');
        return b && !b.disabled && document.querySelector('#lc-live-bar, .lc-live-bar')?.textContent?.includes('1440×1080');
      });
      assert.equal(lanStarts.length, 3);
      assert.equal(
        await page.evaluate(() => (window.__openedTools || []).length),
        openedBeforeStreamStart,
        'Stream mode must not open local view window on layout switch',
      );
      // Switch layout back to landscape before testing window mode
      await page.keyboard.press('v');
      await page.waitForFunction(() => {
        const b = document.querySelector('#lc-renderer-stop');
        return b && !b.disabled && document.querySelector('.lc-live-bar')?.textContent?.includes('1080×1920');
      });
      await page.keyboard.press('v');
      await page.waitForFunction(() => {
        const b = document.querySelector('#lc-renderer-stop');
        return b && !b.disabled && document.querySelector('.lc-live-bar')?.textContent?.includes('1920×1080');
      });
      const startsBeforeModeSwitch = lanStarts.length;
      // Switching directly to window mode in live bar opens local view window without restarting renderer
      await page.click('#lc-renderer-mode-live [data-lc-rmode="window"]');
      await page.locator('#lc-renderer-mode-live [data-lc-rmode="window"].active').waitFor();
      assert.equal(lanStarts.length, startsBeforeModeSwitch, 'Live mode switch must not restart GPU pipeline');
      const lastOpened = await page.evaluate(() => (window.__openedTools || []).at(-1));
      assert.equal(lastOpened.url, 'http://10.0.0.2:18080/view');
      assert.equal(lastOpened.key, 'lc:lan');
      assert.equal(lastOpened.physW, 1920);
      assert.equal(lastOpened.physH, 1080);

      // Switching back to stream mode while live closes local view window without stopping renderer
      await page.evaluate(() => window.__emitToolWindow({ open: true, fullscreen: false, key: 'lc:lan', layout: 'landscape', displays: 1 }));
      const closesBeforeStreamToggle = await page.evaluate(() => (window.__toolControls || []).filter((x) => x === 'close').length);
      await page.click('#lc-renderer-mode-live [data-lc-rmode="stream"]');
      assert.equal(
        await page.evaluate(() => (window.__toolControls || []).filter((x) => x === 'close').length),
        closesBeforeStreamToggle + 1,
        'Switching to stream mode while live must close open lc:lan preview window',
      );
      await page.evaluate(() => window.__emitToolWindow({ open: false, fullscreen: false, key: '', layout: 'landscape', displays: 1 }));

      // Switch back to window mode for the remaining window/hotkey checks
      await page.click('#lc-renderer-mode-live [data-lc-rmode="window"]');
      await page.locator('#lc-renderer-mode-live [data-lc-rmode="window"].active').waitFor();

      // Minimal BGM track switcher renders when LAN renderer exposes BGM (zero volume sliders)
      await page.locator('.lc-bgm-bar .lc-bgm-name', { hasText: '舒缓钢琴' }).waitFor();
      assert.equal(await page.locator('.lc-bgm-bar input[type="range"]').count(), 0, 'BGM bar must not expose volume slider');
      await page.click('[data-lc-bgm="next"]');
      await page.locator('.lc-bgm-bar .lc-bgm-name', { hasText: '轻古风五声' }).waitFor();
      await page.click('[data-lc-bgm="toggle"]');
      await page.locator('[data-lc-bgm="toggle"]', { hasText: '▶' }).waitFor();

      // Simulate playback online -> close local view window -> reopen view window via 更多 menu without restarting renderer
      await page.evaluate(() => window.__emitToolWindow({ open: true, fullscreen: false, key: 'lc:lan', layout: 'landscape', displays: 1 }));
      await page.click('#lc-more-btn');
      await page.locator('#lc-more-menu:not([hidden]) #lc-win-close').waitFor();
      await page.click('#lc-more-btn');
      await page.evaluate(() => window.__emitToolWindow({ open: false, fullscreen: false, key: '', layout: 'landscape', displays: 1 }));
      await page.click('#lc-more-btn');
      await page.locator('#lc-more-menu:not([hidden]) #lc-renderer-view').waitFor();
      const openedBeforeReopen = await page.evaluate(() => (window.__openedTools || []).length);
      const startsBeforeReopen = lanStarts.length;
      await page.click('#lc-renderer-view');
      assert.equal(await page.evaluate(() => (window.__openedTools || []).length), openedBeforeReopen + 1);
      assert.equal(lanStarts.length, startsBeforeReopen, 'Reopening view window must not restart GPU pipeline');

      // Press V hotkey to switch layout -> restarts renderer at 4:3 (1440x1080) and resizes window
      await page.evaluate(() => window.__emitToolWindow({ open: true, fullscreen: false, key: 'lc:lan', layout: 'landscape', displays: 1 }));
      await page.keyboard.press('v');
      await page.waitForFunction(() => (window.__openedTools || []).some((x) => x.physW === 1440 && x.physH === 1080));
      assert.equal(lanStarts.length, startsBeforeReopen + 1);
      assert.equal(lanStarts.at(-1).layout, 'classic43');

      // Stop remote renderer closes view window, stops GPU pipeline, and exits cleanly
      const stoppedBeforeFinal = lanStopped;
      await page.click('#lc-renderer-stop');
      await page.locator('#lc-renderer-btn').waitFor();
      assert.equal(lanStopped, stoppedBeforeFinal + 1);

      assert.deepEqual(fixture.errors, []);
      await page.close();
    }
  }
  console.log('live tool page checks passed');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.ST_UI_BROWSER, headless: true });
  try {
    for (const theme of ['light', 'classic']) {
      for (const [width, height] of [[1036, 622], [704, 480]]) await check(browser, width, height, theme);
      const mini = await open(browser, 360, 200, theme, '?mini=1');
      await mini.sync(ready);
      await mini.shot('mini-empty');
      assert.equal(await mini.page.locator('.main').evaluate(el => el.clientWidth), 360);
      await mini.sync({ ...ready, notices: [notice], tokens: ready.tokens.map(a => ({ ...a,
        tap: { text: '已收到点地', at: Date.now()/1000 } })) });
      assert.equal(await mini.page.locator('#tap-feedback').isVisible(), false);
      await mini.shot('mini');
      assert.deepEqual(mini.fixture.errors, []);
      await mini.page.close();
    }
    await checkResponsive(browser);
    await checkBattleTime(browser);
    await checkRecovery(browser);
    await checkLiveTool(browser);
    // Unified client-controlled local canvas (?ctrl=client): client owns server queue/poll/recommend,
    // serves local canvas RPC over IPC, pushes sync_cards back, and keeps sync alive across tab switches.
    {
      const { page, fixture, sync } = await open(browser, 1036, 622, 'light');
      const enabledOne = {
        ...ready,
        tokens: [
          { ...ready.tokens[0], live_coach: true },
          { ...ready.tokens[1], live_coach: true },
        ],
      };
      const recCalls = [];
      const qCalls = [];
      const pollCalls = [];
      let rev = 5;
      let cardsData = {
        rev,
        active_id: 'c1',
        waiting_queue: [
          { id: 'c1', char_id: 'u1', sender: '本地甲', douyin_note: '抖音甲', status: 'queued', hero_count: 88, five_red_count: 14, opened_at: 1700000010, first_opened_at: 1700000010 },
          { id: 'c2', char_id: 'u2', sender: '本地乙', douyin_note: '抖音乙', status: 'queued', hero_count: 70, five_red_count: 8, opened_at: 1700000020, first_opened_at: 1700000020 },
        ],
        friend_queue: [],
        history: [],
        history_omitted: true,
        history_count: 1,
        session: { daily_goal: 100, completed_count: 3, goal_reached: false },
        friend_count: 20,
      };
      fixture.reply = (body) => {
        if (body.action === 'set_ui') return { json: { ok: true, result: null } };
        if (body.action === 'live_coach_info') {
          const second = body.index === 1;
          return { json: { ok: true, result: {
            streamer_id: second ? 2 : 1, official: !second, name: second ? '合作副号' : '官方主播', friend_name: '官方好友',
            configured: false, in_window: true, phase: 'open', grace_minutes: 15, can_edit: false, slots: [],
          } } };
        }
        if (body.action === 'live_coach_open') {
          return { json: { ok: true, result: { url: 'https://example.test/live#o=tok_demo', title: '工作台', key: body.index === 1 ? 'lc:2' : 'lc:official', layout: 'landscape' } } };
        }
        if (body.action === 'live_coach_remote_poll') {
          pollCalls.push(body);
          if (body.history) {
            return { json: { ok: true, result: { ok: true, rev, cards: { ...cardsData, history_omitted: false, history: [{ id: 'h1', sender: '历史甲', douyin_note: '历史抖音', status: 'done', hero_count: 60, five_red_count: 5 }] } } } };
          }
          if (body.wait > 0 && body.rev === rev) {
            return new Promise((resolve) => setTimeout(() => resolve({ json: { ok: true, result: { ok: true, rev } } }), 600));
          }
          return { json: { ok: true, result: { ok: true, rev, cards: cardsData } } };
        }
        if (body.action === 'live_coach_recommend') {
          recCalls.push(body);
          return { json: { ok: true, result: { empty: false, view: body.view || 'roster', top: body.top || 5, card: { id: body.card || 'c1', sender: '本地甲', status: 'queued' }, teams: [] } } };
        }
        if (body.action === 'live_coach_queue') {
          qCalls.push(body.body);
          rev += 1;
          cardsData = {
            ...cardsData,
            rev,
            waiting_queue: cardsData.waiting_queue.map((x) => (x.id === body.body.id && body.body.action === 'set_note' ? { ...x, douyin_note: body.body.note } : x)),
          };
          return { json: { ok: true, result: cardsData } };
        }
        return null;
      };
      await sync(enabledOne);
      await page.click('#nav-live-coach');
      await page.locator('#lc-open-btn').waitFor();
      await page.click('#lc-open-btn');
      await page.waitForFunction(() => (window.__openedTools || []).length === 1);
      const openedUrl = await page.evaluate(() => window.__openedTools[0].url);
      assert.equal(new URL(openedUrl).searchParams.get('ctrl'), 'client', 'Local canvas must launch with ctrl=client');

      // Canvas opens and emits slim delegated playback state + RPC requests for cards (history=0) & recommend
      await page.evaluate(() => {
        window.__toolCmds = [];
        window.__toolCtrls = [];
        const origCmd = window.warroomWindow.toolCmd;
        const origCtrl = window.warroomWindow.toolControl;
        window.warroomWindow.toolCmd = (c) => { window.__toolCmds.push(c); return origCmd(c); };
        window.warroomWindow.toolControl = (a) => { window.__toolCtrls.push(a); return origCtrl(a); };
        window.__emitToolWindow({ open: true, fullscreen: false, key: 'lc:official' });
        window.__emitToolState({
          slim: true, delegated: true, connected: true, official: true, allowCopy: true,
          layout: 'landscape', view: 'roster', top: 5, currentId: 'c1', selectedCardId: 'c1',
        });
        window.__emitToolState({ __rpc: true, id: 101, method: 'GET', path: '/api/coach/cards?history=0' });
        window.__emitToolState({ __rpc: true, id: 102, method: 'GET', path: '/api/coach/recommend?card=c1&top=5&view=roster' });
      });
      await page.waitForFunction(() => (window.__toolCmds || []).some((c) => c.type === 'rpc_res' && c.id === 101 && c.ok));
      await page.waitForFunction(() => (window.__toolCmds || []).some((c) => c.type === 'rpc_res' && c.id === 102 && c.ok));
      assert.ok(recCalls.some((r) => r.card === 'c1' && r.top === 5), 'Client must proxy recommend RPC via live_coach_recommend');
      await page.locator('.lc-remote-card .lc-now-name', { hasText: '本地甲' }).waitFor();

      // Queue write from main deck goes directly to live_coach_queue and pushes sync_cards to local canvas
      await page.click('[data-lc-qtab="waiting"]');
      await page.locator('[data-lc-cmd="promote_card"][data-lc-id="c2"]').click();
      await page.waitForFunction(() => (window.__toolCmds || []).some((c) => c.type === 'sync_cards' && c.cards && c.cards.rev >= 6));
      assert.ok(qCalls.some((q) => q.action === 'promote_card' && q.id === 'c2'), 'Local canvas queue action must go directly to live_coach_queue');

      // H2: Keyboard shortcut 'l' loads history in local delegated mode
      await page.keyboard.press('l');
      await page.locator('#lc-wait-list', { hasText: '历史甲' }).waitFor();
      assert.ok(pollCalls.some((p) => p.history === 1), 'Shortcut L must trigger history=1 load in local delegated mode');

      // B1: Switching account closes old local canvas and rejects any stale racing RPC from old canvas
      await page.selectOption('#lc-account-select', '1');
      await page.locator('#lc-open-btn').waitFor();
      const closedCtrls = await page.evaluate(() => window.__toolCtrls || []);
      assert.ok(closedCtrls.includes('close'), 'Account switch must close old delegated local canvas');
      await page.evaluate(() => {
        window.__emitToolState({ __rpc: true, id: 199, method: 'POST', path: '/api/coach/queue', body: { action: 'complete', id: 'c1' } });
      });
      await page.waitForFunction(() => (window.__toolCmds || []).some((c) => c.type === 'rpc_res' && c.id === 199 && c.ok === false && c.unauthorized === true));
      assert.equal(qCalls.some((q) => q.action === 'complete'), false, 'Stale RPC from old account canvas must NEVER write to new account');

      assert.deepEqual(fixture.errors, []);
      await page.close();
    }
    // Real-CSS visibility check: #chat-mention-tip must actually be invisible (not overridden by display:inline-flex)
    // when notices are disabled, while #chat-web-logout stays visible; and silent update shows no update banner.
    {
      const pg = await open(browser, 1036, 622, 'light');
      const liteChat = {
        ...ready,
        notices_enabled: false,
        tokens: ready.tokens.map((a) => ({ ...a, features: { notices: false } })),
        update: { version: '9.9.9', state: 'ready', notes: '', silent: true },
        chat: { state: 'online', name: '路人甲', using: 0, mention_push: false, phone: false, messages: [] },
      };
      await pg.sync(liteChat);
      assert.equal(await pg.page.locator('#banners').innerText().then((t) => t.includes('9.9.9')), false);
      await pg.page.click('[data-page="chat"]');
      await pg.page.locator('#chat-web-logout').waitFor({ state: 'visible' });
      assert.equal(await pg.page.locator('#chat-mention-tip').isVisible(), false, 'chat-mention-tip must be hidden in real CSS');
      assert.equal(await pg.page.locator('#chat-web-logout').isVisible(), true, 'chat-web-logout must remain visible');
      // Mixed multi-account: notices_enabled=true overall, but active chat speaker has features.notices=false
      await pg.sync({
        ...liteChat,
        notices_enabled: true,
        tokens: [
          { ...ready.tokens[0], features: { notices: false } },
          { ...ready.tokens[0], token: 'sta_b', name: '二号', features: { notices: true } },
        ],
        chat: { state: 'online', name: '路人甲', using: 0, mention_push: false, phone: false, messages: [] },
      });
      assert.equal(await pg.page.locator('#chat-mention-tip').isVisible(), false, 'per-speaker notices=false must hide chat-mention-tip');
      await pg.sync({
        ...liteChat,
        notices_enabled: true,
        tokens: [
          { ...ready.tokens[0], features: { notices: false } },
          { ...ready.tokens[0], token: 'sta_b', name: '二号', features: { notices: true } },
        ],
        chat: { state: 'online', name: '路人乙', using: 1, mention_push: false, phone: true, messages: [] },
      });
      assert.equal(await pg.page.locator('#chat-mention-tip').isVisible(), true, 'notices=true speaker must show chat-mention-tip');
      assert.deepEqual(pg.fixture.errors, []);
      await pg.page.close();
    }
    for (const theme of ['light', 'classic']) {
      const popup = await open(browser, 640, 120, theme, 'banner');
      await popup.page.waitForSelector('.banner.in');
      await popup.shot('popup');
      await popup.page.locator('.banner').dispatchEvent('pointercancel');
      assert.equal(await popup.page.locator('.banner.dragging').count(), 0);
      await popup.page.click('.banner');
      await popup.page.locator('.banner').waitFor({ state: 'detached' });
      assert.deepEqual(popup.fixture.errors, []);
      await popup.page.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
