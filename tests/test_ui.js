// Run with node tests/test_ui.js; no browser or third-party packages needed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const ui = path.join(__dirname, '../stzb_warroom/ui');
const html = fs.readFileSync(path.join(ui, 'index.html'), 'utf8');
const nodes = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => {
  const classes = new Set();
  return [match[1], {
    listeners: {}, addEventListener(type, fn) { this.listeners[type] ??= fn; },
    classList: {
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      toggle(c, force) { const on = force === undefined ? !classes.has(c) : Boolean(force); on ? classes.add(c) : classes.delete(c); return on; },
      contains(c) { return classes.has(c); },
    },
    closest() { return {}; }, querySelectorAll() { return []; },
    attrs: {}, dataset: {}, getAttribute(name) { return this.attrs[name] ?? null; }, setAttribute(name, value) { this.attrs[name] = value; },
  }];
}));
assert.equal(nodes.has('quit'), false);
assert.equal(nodes.has('filters'), false);
assert.match(html, /id="notice-tools">\s*<span id="tap-feedback"[^>]*><\/span>\s*<div class="toolbar-right">/);
let resolveFetch;
let requests = 0;
const docListeners = new Map();
const winListeners = new Map();
let selection = { isCollapsed: true, anchorNode: null, focusNode: null, cleared: 0, removeAllRanges() { this.cleared++; }, containsNode() { return false; } };
const context = vm.createContext({
  winListeners,
  document: {
    getElementById: (id) => nodes.get(id) || null,
    querySelectorAll: () => [],
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
  },
  window: {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    getSelection: () => selection,
  },
  localStorage: { getItem: () => null, setItem() {} },
  history: { replaceState() {} }, location: { hash: '', search: '' },
  setTimeout() { return 1; }, clearTimeout() {}, setInterval() {}, btoa,
  EventSource: class { addEventListener() {} },
  fetch: (url) => {
    if (String(url || '').startsWith('/api/action')) return Promise.resolve({ ok: true, json: async () => ({ ok: true }) });
    requests++; return new Promise((resolve) => { resolveFetch = resolve; });
  },
});

async function main() {
  // Execute every startup binding against the real HTML IDs (removed buttons must not break startup).
  vm.runInContext(fs.readFileSync(path.join(ui, 'app.js'), 'utf8'), context);
  assert.equal(requests, 1);
  // 设置 › 外观: light unless the dark colours were chosen; only the stylesheet changes.
  assert.equal(nodes.get('style').getAttribute('href'), '/ui/app.css');
  vm.runInContext("setTheme('classic')", context);
  assert.equal(nodes.get('style').getAttribute('href'), '/ui/classic.css');
  vm.runInContext("setTheme('light')", context);
  assert.equal(nodes.get('style').getAttribute('href'), '/ui/app.css');
  vm.runInContext('render = () => {}; appendLogs = () => {}; announce = () => {};', context);
  await vm.runInContext('refresh()', context);
  await vm.runInContext('refresh()', context);
  assert.equal(requests, 1, 'polling and SSE must share the in-flight refresh');
  resolveFetch({ ok: true, json: async () => ({ notices: [{ seq: 1 }], logs: [] }) });
  await new Promise(setImmediate);
  assert.equal(vm.runInContext('S.notices.length', context), 1);
  assert.equal(vm.runInContext('S.n', context), 1);
  const failure = vm.runInContext('refresh()', context);
  resolveFetch({ ok: false, status: 503 });
  await failure;
  const recovery = vm.runInContext('refresh()', context);
  assert.equal(requests, 3, 'a failed refresh must not block later refreshes');
  resolveFetch({ ok: true, json: async () => ({ notices: [{ seq: 2 }], logs: [] }) });
  await recovery;
  assert.equal(vm.runInContext('S.notices.length', context), 2);
  // a notice past the time the server gave it is dropped, an old one already held as well
  vm.runInContext('S.notices[0].expires = Date.now() / 1000 - 1', context);
  const expiring = vm.runInContext('refresh()', context);
  resolveFetch({ ok: true, json: async () => ({ notices: [{ seq: 3, expires: Date.now() / 1000 + 600 },
    { seq: 4, expires: Date.now() / 1000 - 5 }], logs: [] }) });
  await expiring;
  assert.deepEqual(Array.from(vm.runInContext('S.notices.map((n) => n.seq)', context)), [2, 3]);
  // every update state has its banner; a downloaded one restarts, unverified asks to retry, others link the whole package
  for (const state of ['available', 'unverified', 'downloading', 'ready', 'failed']) {
    const html = vm.runInContext(`updateBanner({ version: '9.0.0', url: 'https://site.test/x.zip', state: '${state}', error: 'e' })`, context);
    assert.equal(html.includes('restart_for_update'), state === 'ready', state);
    assert.equal(html.includes('defer_update'), false, state);
    assert.equal(html.includes('data-action="check_update"'), state === 'unverified', state);
    assert.equal(html.includes('>下载完整包<'), state === 'available' || state === 'failed', state);
    assert.equal(html.includes('请下载完整安装包'), state === 'available', state);
    assert.equal(html.includes('https://site.test/x.zip'), state === 'available' || state === 'failed' || state === 'unverified', state);
    assert.ok(vm.runInContext(`UPDATE_STATE['${state}']('9.0.0')`, context).includes('9.0.0'));
  }
  const unverifiedNoUrl = vm.runInContext(`updateBanner({ version: '9.0.0', url: 'javascript:alert(1)', state: 'unverified' })`, context);
  assert.ok(unverifiedNoUrl.includes('data-action="check_update"') && !unverifiedNoUrl.includes('前往下载页') && !unverifiedNoUrl.includes('javascript:'), unverifiedNoUrl);
  const autoHtml = vm.runInContext(`updateBanner({ version: '9.0.0', url: 'https://site.test/x.zip', state: 'ready', auto_restart_at: 1800000060 })`, context);
  assert.ok(autoHtml.includes('data-restart-at="1800000060"') && autoHtml.includes('restart_for_update') && autoHtml.includes('defer_update'), autoHtml);
  // a page about the account's own armies is drawn as the server gave it, its texts escaped
  vm.runInContext(`S.data = { notices_enabled: true, tokens: [{ state: 'ok', role: { id: 7, label: '甲 · 某盟' }, features: { notices: true } }, { state: 'ok', role: { id: 8, label: '乙' }, features: { notices: true } }] };
    S.personal.players = { query: { name: '<张' }, role: 7, data: { note: '说明', search: { key: 'name', value: '<张', placeholder: '输入玩家名字' },
      filters: [{ key: 'player', label: '玩家', value: '张三',
      options: [{ value: '张三', label: '张三（敌盟）' }, { value: 'npc', label: '张三丰（我方）' }] }],
      cards: [{ title: '<曹操队>', subtitle: null, tags: [{ text: '可以出征', level: 'good' }], stats: [{ label: '交换比', value: '1.50', level: 'good' }],
        lines: [{ text: '打不过：孙权', level: 'bad' }], table: { columns: ['时间', '结果'], rows: [['10-13 09:00', { text: '胜', level: 'good' }]] } }],
      empty: null, page: { page: 2, pages: 3, total: 50 } } };
    renderPersonal('players');`, context);
  const drawn = nodes.get('personal-players').innerHTML;
  assert.ok(drawn.includes('&lt;曹操队&gt;') && !drawn.includes('<曹操队>'), 'texts are escaped');
  for (const part of ['data-prole="8"', 'data-pfilter="player" data-value="npc"', 'data-ppage="3"', 'lv good', '打不过：孙权', '第 2 / 3 页',
    'data-psearch="name"', 'value="&lt;张"', 'placeholder="输入玩家名字"']) {
    assert.ok(drawn.includes(part), part);
  }
  // 甲 then 乙 asked quickly: 甲 answering last (or failing) does not put 甲 back, nor end 乙's loading
  vm.runInContext(`S.personalRole = 7; S.personal.players = { query: {} }; pending = [];
    act = (name, args) => new Promise((resolve, reject) => pending.push({ args, resolve, reject }));`, context);
  for (const name of ['甲', '乙']) vm.runInContext(`S.personal.players.query = { name: '${name}' }; loadPersonal('players');`, context);
  const answer = (i, how, value) => vm.runInContext('pending', context)[i][how](value);
  answer(1, 'resolve', { cards: [], empty: '乙' });
  await new Promise(setImmediate);
  answer(0, 'resolve', { cards: [], empty: '甲' });
  await new Promise(setImmediate);
  assert.equal(vm.runInContext('S.personal.players.data.empty', context), '乙');
  vm.runInContext(`loadPersonal('players'); loadPersonal('players');`, context);
  answer(2, 'reject', new Error('旧的失败'));
  await new Promise(setImmediate);
  assert.equal(vm.runInContext('S.personal.players.error ?? null', context), null);
  assert.equal(vm.runInContext('S.personal.players.loading', context), true, 'the newest is still loading');
  answer(3, 'resolve', { cards: [], empty: '乙' });
  await new Promise(setImmediate);
  assert.equal(vm.runInContext('S.personal.players.loading', context), false);
  // A checkbox is a server-defined filter. Keep other choices and ignore stale responses.
  vm.runInContext(`S.page = 'recommend'; pending = [];
    const exampleView = { cards: [], filters: [{ key: 'extra', label: '选项', checkbox: '<示例>', value: '0',
      options: [{ value: '1', label: '旧按钮' }] }] };
    S.personal.recommend = { role: 7, query: { size: '5' }, data: exampleView };
    renderPersonal('recommend');
    const flip = (checked) => personalClick({ target: { closest: selector => selector === '[data-pfilter]'
      ? { type: 'checkbox', dataset: { pfilter: 'extra' }, checked } : null } });`, context);
  const filterHtml = () => nodes.get('personal-recommend').innerHTML;
  assert.ok(filterHtml().includes('type="checkbox" data-pfilter="extra">&lt;示例&gt;'));
  assert.ok(!filterHtml().includes('旧按钮'));
  vm.runInContext('flip(true)', context);
  assert.equal(vm.runInContext('pending[0].args.query.extra', context), '1');
  assert.equal(vm.runInContext('pending[0].args.query.size', context), '5');
  assert.ok(filterHtml().includes('data-pfilter="extra" checked'));
  vm.runInContext('flip(false)', context);
  assert.equal(vm.runInContext('pending[1].args.query.extra', context), '0');
  vm.runInContext('pending[1].resolve(exampleView); pending[0].resolve({cards: [], empty: "过期"})', context);
  await new Promise(setImmediate);
  assert.ok(!filterHtml().includes('过期') && !filterHtml().includes('data-pfilter="extra" checked'));
  // The compact layout shows all positions and keeps hidden rows hidden. Every string is escaped.
  const roster = vm.runInContext(`rosterTable({ roster: { columns: ['队伍', '甲', '乙', '丙'], badge: true },
    cards: [
      { title: '示例', subtitle: '一', tags: [{ text: '<来源>' }, { text: '示例红度' }],
        table: { rows: [['甲', '<将一>', '战法甲'], ['乙', '将二', '战法乙'], ['丙', '将三', { text: '待解锁', level: 'muted' }]] } },
      { title: '待解锁阵容', subtitle: '二', tags: [{ text: '新增' }, { text: '示例说明' }, { text: '<提示>', level: 'warn' }] },
    ] })`, context);
  assert.ok(roster.includes('&lt;将一&gt;') && roster.includes('&lt;来源&gt;') && roster.includes('&lt;提示&gt;'));
  assert.ok(roster.includes('战法甲') && roster.includes('战法乙') && roster.includes('待解锁阵容'));
  assert.equal((roster.match(/<tbody/g) || []).length, 2);
  // the phone page: pick the phone, then the server's steps one at a time; QR codes only as images, texts escaped
  // the phone page: defaults to Android standalone App with prominent OS switch; iPhone keeps its 5-step wizard
  vm.runInContext(`S.page = 'phone'; S.phoneOs = null; S.phoneStep = {}; S.phoneSeen = null; S.phoneNtfyOpen = null;
    S.data.tokens.forEach((t) => { t.bark = { bound: false }; });
    act = async () => ({ status: null });
    S.data.phone = { enabled: true, running: true, waiting: false, exits: [{ relay: 'relay.example', state: 'online', since: 1, pipes: 0 }] };
    S.phone = { role: 7, problem: null,
      androidApp: {
        name: '<示例端>', title: '扫码下载<安卓端>', subtitle: '免开电脑',
        copy: 'ref_app', qr: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        steps: ['扫码安装', '填写 <app_id>'], note: '热心玩家制作',
        guide_url: 'javascript:alert(1)',
      },
      parts: {
        node: { copy: 'ref1', name: '率土战局', host: 'relay.example', link: 'vless://k@relay.example:443?type=ws#x',
          qr: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' },
        rules: { copy: 'ref2', link: 'https://api.example/v1/phone/r.conf', qr: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', steps: [] },
        sub: { copy: 'ref3', sub: 'https://api.example/v1/phone/sub?k=<x>', qr: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', steps: [] } },
      guide: { notice: '服务端文案 <测试>', iphone: [{ title: '<通知>', text: 'Bark', show: 'push', check: 'push' }, { title: '装', text: '装好', show: null, check: null },
                        { title: '扫节点', text: '首页', show: 'node', check: null, pics: ['sr-scan', '../x" onerror="alert(1)'] }, { title: '扫规则', text: '配置页', show: 'rules', check: null },
                        { title: '打开连接', text: '测速', show: 'exit', check: 'connect' }],
               android: [{ title: '通知', text: 'ntfy', show: 'push', check: 'push' }, { title: '扫订阅', text: 'v2rayNG', show: 'sub', check: null },
                         { title: '启动', text: '进游戏', show: 'exit', check: 'connect' }] } };
    renderPhone(S.data);`, context);
  let phone = nodes.get('phone-box').innerHTML;
  assert.ok(phone.includes('phone-os-switch') && phone.includes('data-phone-os="android"') && phone.includes('data-phone-os="iphone"'), phone);
  assert.ok(phone.includes('aria-selected="true" data-phone-os="android"'), 'defaults to Android when no preference saved');
  assert.ok(phone.includes('扫码下载&lt;安卓端&gt;') && phone.includes('填写 &lt;app_id&gt;') && phone.includes('data-copy-phone="ref_app"'), phone);
  assert.ok(phone.includes('src="data:image/svg+xml;base64,') && !phone.includes('<svg xmlns') && !phone.includes('<script>'), 'android app QR SVG is never inlined');
  assert.ok(!phone.includes('javascript:alert(1)'), 'unsafe guide_url rejected');
  assert.ok(phone.includes('phone-ntfy-fold') && !phone.includes('phone-ntfy-fold" open'), 'optional PC-only ntfy fold collapsed by default');
  assert.equal(nodes.get('phone-status').innerHTML, '', 'no idle banner on the phone page');
  // Missing QR and data: URL degrade cleanly without broken <img> or unsafe href
  vm.runInContext(`S.phone.androidApp = { ...S.phone.androidApp, qr: null, copy: null, guide_url: 'data:text/html,<script>alert(1)</script>' }; renderPhone(S.data);`, context);
  phone = nodes.get('phone-box').innerHTML;
  assert.ok(phone.includes('暂未配置下载二维码') && !phone.includes('<img class="qr"') && !phone.includes('data:text/html'), phone);
  // Restore QR and verify relay exit warnings stay hidden in Android standalone App mode
  vm.runInContext(`S.phone.androidApp = { ...S.phone.androidApp, copy: 'ref_app', qr: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' };
    S.data.phone.exits = [{ state: 'unreachable' }]; renderPhone(S.data);`, context);
  assert.equal(nodes.get('phone-status').innerHTML, '', 'no relay warning in Android App mode');
  // Expanding optional ntfy fold updates state and keeps it open across re-renders
  await vm.runInContext("phoneClick({ preventDefault(){}, target: { closest: (s) => s === '[data-phone-ntfy-toggle]' ? { dataset: { phoneNtfyToggle: '1' } } : null } })", context);
  assert.ok(nodes.get('phone-box').innerHTML.includes('phone-ntfy-fold" open'));
  // Bound ntfy with push error auto-opens fold, and clicking summary MUST collapse it cleanly (tri-state)
  vm.runInContext(`S.phoneNtfyOpen = null; S.data.tokens.forEach((t) => { t.bark = { bound: true, kind: 'ntfy', error: '推送超时', android: { topic: 'abcd' } }; }); renderPhone(S.data);`, context);
  assert.ok(nodes.get('phone-box').innerHTML.includes('phone-ntfy-fold" open'), 'ntfy error auto-opens fold');
  await vm.runInContext("phoneClick({ preventDefault(){}, target: { closest: (s) => s === '[data-phone-ntfy-toggle]' ? { dataset: { phoneNtfyToggle: '1' }, closest: () => ({ open: true }) } : null } })", context);
  assert.ok(!nodes.get('phone-box').innerHTML.includes('phone-ntfy-fold" open'), 'user can collapse fold even when ntfy has error');
  await vm.runInContext("phoneClick({ preventDefault(){}, target: { closest: (s) => s === '[data-phone-ntfy-toggle]' ? { dataset: { phoneNtfyToggle: '1' }, closest: () => ({ open: false }) } : null } })", context);
  assert.ok(nodes.get('phone-box').innerHTML.includes('phone-ntfy-fold" open'), 'user can re-expand fold');
  // Bound Bark (iPhone) user with no saved phoneOs stays on iPhone automatically
  vm.runInContext(`S.phoneOs = null; S.phoneNtfyOpen = null; S.data.phone.exits = [{ relay: 'relay.example', state: 'online', since: 1, pipes: 0 }];
    S.data.tokens.forEach((t) => { t.bark = { bound: true, kind: 'bark' }; }); renderPhone(S.data);`, context);
  assert.ok(nodes.get('phone-box').innerHTML.includes('aria-selected="true" data-phone-os="iphone"'), 'bound Bark users default to iPhone');
  vm.runInContext(`S.data.tokens.forEach((t) => { t.bark = { bound: false }; });`, context);
  const at = (step) => { vm.runInContext(`S.phoneStep = { [S.phoneOs]: ${step} }; renderPhone(S.data);`, context); return nodes.get('phone-box').innerHTML; };
  vm.runInContext(`S.phoneOs = 'iphone';`, context);
  phone = at(0);
  assert.ok(phone.includes('<p>Bark</p>') && !phone.includes('服务端文案'), phone);
  assert.ok(phone.includes('第 1 / 5 步') && phone.includes('&lt;通知&gt;') && phone.includes('data-bark-form') && phone.includes('还没绑定'), phone);
  assert.ok(phone.includes('data-phone-step="1"') && phone.includes('disabled>上一步'), 'the first step: next only');
  phone = at(1);
  assert.ok(phone.includes('phone-step single') && !phone.includes('<img'), 'a step without anything to show');
  phone = at(2);
  assert.ok(phone.includes('扫节点') && phone.includes('alt="节点的二维码"') && (phone.match(/<img class="qr"/g) || []).length === 1, phone);
  assert.ok(phone.includes('src="data:image/svg+xml;base64,') && !phone.includes('<svg xmlns') && !phone.includes('<script>'), 'the server\'s SVG is never inlined');
  assert.ok(!phone.includes("relay.example") && phone.includes('data-copy-phone="ref1"') && phone.includes('data-phone-refresh="node"') && !phone.includes('data-phone-revoke'));
  // the step's screenshots: the window's own files, only the names it has
  assert.ok(phone.includes('src="/ui/phone/sr-scan.webp"') && (phone.match(/data-phone-pic=/g) || []).length === 1 && !phone.includes('onerror'), phone);
  phone = at(3);
  assert.ok(!phone.includes('api.example') && phone.includes('data-copy-phone="ref2"'));
  assert.ok(phone.includes('alt="规则的二维码"') && !phone.includes('节点的二维码'), phone);
  assert.ok(!phone.includes('data-phone-refresh') && !phone.includes('data-phone-revoke'), 'the rules are the same for everyone: nothing to reset');
  // the connect step's check: what the relays saw of the phone
  const check = (seen, pipes = 0) => {
    vm.runInContext(`S.phoneSeen = ${seen === undefined ? 'null' : JSON.stringify({ role: 7, status: seen })}; S.data.phone.exits[0].pipes = ${pipes};`, context);
    return at(4);
  };
  phone = at(4);
  assert.ok(phone.includes('第 5 / 5 步') && phone.includes('invisible" data-phone-step="5"'), 'the last step: no next (its place kept)');
  assert.ok(check({ checked: null, check_ok: false, game: null, misrouted: 0 }).includes('还没看到手机连上来'));
  assert.ok(check({ checked: 30, check_ok: true, game: null, misrouted: 0 }).includes('✓ 手机已连上，最近一次连通性测试通过'));
  assert.ok(check({ checked: 30, check_ok: false, game: null, misrouted: 0 }).includes('这台电脑没连上中转'));
  assert.ok(check({ checked: 30, check_ok: true, game: null, misrouted: 9 }).includes('规则没生效'), 'misrouted wins over a passed test');
  assert.ok(check({ checked: null, check_ok: false, game: 40, misrouted: 0 }).includes('最近有游戏连接经过中转'));
  assert.ok(check(null, 2).includes('正在经这台电脑转发 2 条'));
  // Bound Android ntfy push inside Android App mode: shows topic and copy handle without leaking ntfy URL
  vm.runInContext(`S.phoneOs = 'android'; S.data.tokens.forEach((t) => { t.bark = { bound: true, kind: 'ntfy', address: 'https://ntfy.example/abcd…',
    android: { server: 'https://ntfy.example', topic: 'abcd1234', qr: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' } }; }); renderPhone(S.data);`, context);
  phone = nodes.get('phone-box').innerHTML;
  assert.ok(phone.includes('data-copy-text="abcd1234"') && phone.includes('右下角“+”'), phone);
  assert.ok(!phone.includes('ntfy.example') && phone.includes('data-copy-phone="push"'), phone);
  // Only an explicit click asks for the link, never place the returned text in the page.
  const copiedPhone = [];
  context.toast = () => {};
  context.navigator = { clipboard: { writeText: (text) => copiedPhone.push(text) } };
  const savedAct = context.act;
  context.act = async (action, params) => {
    assert.equal(action, 'phone_copy');
    assert.equal(params.index, 0);
    return 'https://private.example/' + params.handle;
  };
  await vm.runInContext("phoneClick({ target: { closest: (s) => s === '[data-copy-phone]' ? { dataset: { copyPhone: 'push' } } : null } })", context);
  assert.deepEqual(copiedPhone, ['https://private.example/push']);
  assert.ok(!nodes.get('phone-box').innerHTML.includes('private.example'));
  context.act = savedAct;
  // Older server without android_app gracefully falls back to guide.android steps
  vm.runInContext(`S.phone.androidApp = null; S.phoneOs = 'android';`, context);
  phone = at(1);
  assert.ok(!phone.includes("api.example") && phone.includes('data-copy-phone="ref3"') && phone.includes('data-phone-refresh="sub"') && !phone.includes('data-phone-revoke'), phone);
  phone = at(9);
  assert.ok(phone.includes('第 3 / 3 步'), 'a step past the end is the last');
  // legacy saved phoneOs='ally' falls back to Android default without showing any ally phone UI
  vm.runInContext(`S.phoneOs = 'ally'; S.data.tokens.forEach((t) => { t.bark = { bound: false }; }); renderPhone(S.data);`, context);
  phone = nodes.get('phone-box').innerHTML;
  assert.ok(phone.includes('aria-selected="true" data-phone-os="android"') && !phone.includes('盟友手机') && !phone.includes('帮盟友收推送'), phone);
  // Relay warnings on iPhone mode: waiting route must not override active forwarding pipes
  vm.runInContext(`S.phoneOs = 'iphone'; S.data.phone.exits = ['busy', 'busy', 'unreachable', 'online'].map((state) => ({ state })); renderPhone(S.data);`, context);
  const warnings = nodes.get('phone-status').innerHTML;
  assert.equal((warnings.match(/部分手机线路已由另一台电脑接入/g) || []).length, 1);
  assert.ok(warnings.includes('部分手机线路连接失败') && !warnings.includes('先关掉'));
  vm.runInContext(`S.data.capture = {state: 'running', since: 1}; S.data.stats = {uploaded: 0, connections: 1};
    S.data.phone.exits[3].pipes = 1; renderPhone(S.data); renderOverview(S.data);`, context);
  const active = nodes.get('phone-status').innerHTML;
  assert.equal(active, '', active);
  assert.ok(nodes.get('ov-accounts').innerHTML.includes('手机正在经这台电脑玩：1 条游戏连接'));
  vm.runInContext(`S.data.phone.exits = [{state:'busy'}, {state:'busy'}]; renderPhone(S.data); renderOverview(S.data);`, context);
  assert.equal((nodes.get('phone-status').innerHTML.match(/另一台电脑正在用/g) || []).length, 1);
  assert.ok(nodes.get('ov-accounts').innerHTML.includes('另一台电脑正在用'));
  vm.runInContext(`S.data.phone = { running: false, waiting: false, exits: [] }; renderPhone(S.data);`, context);
  assert.ok(nodes.get('phone-status').innerHTML.includes('上报没有运行'));
  vm.runInContext(`S.data.phone = { running: true, waiting: false, enroll: true, exits: [] }; renderPhone(S.data); renderOverview(S.data);`, context);
  assert.equal(nodes.get('phone-status').innerHTML, '');
  assert.ok(!nodes.get('ov-accounts').innerHTML.includes('没有手机经这台电脑玩'));
  vm.runInContext(`S.page = 'phone'; S.phoneOs = 'iphone'; S.phoneStep = { iphone: 4 }; S.phone.key = null; renderPhone(S.data);`, context);
  assert.ok(nodes.get('phone-box').innerHTML.includes('还没有扫码开通手机线路'));
  // onboarding cards on notices page when empty: no tokens -> starting/UAC -> UAC error -> need login -> ready
  vm.runInContext(`const savedTokens = S.data.tokens; S.page = 'notices'; S.notices = []; S.data.tokens = []; S.data.hints = [];
    S.data.settings = { capture_mode: 'pktmon' }; S.data.capture = { state: 'stopped' };
    renderBanners(S.data); renderNotices(); renderPrefs(S.data); renderPersonal('players');`, context);
  assert.ok(nodes.get('notice-list').innerHTML.includes('一键加入'));
  assert.ok(nodes.get('notice-list').innerHTML.includes('权限提示'), 'pktmon onboarding mentions UAC upfront');
  assert.ok(nodes.get('prefs').innerHTML.includes('data-action="join_public"'), 'prefs empty state has direct one-click button');
  assert.ok(nodes.get('personal-players').innerHTML.includes('data-action="join_public"'), 'personal empty state has direct one-click button');
  assert.ok(!(nodes.get('banners')?.innerHTML || '').includes('还没有添加账号'), 'do not duplicate no-account banner on notices page');
  vm.runInContext(`S.data.tokens = [{ state: 'pending', name: '邀请加入', pending: { label: '还没登录游戏', title: '还没登录游戏', text: '登录' } }];
    S.data.capture = { state: 'starting', backend: 'pktmon', reusing: false };
    renderBanners(S.data); renderNotices();`, context);
  assert.ok(nodes.get('notice-list').innerHTML.includes('Windows 权限确认框'), 'starting pktmon guides user to click Yes');
  assert.ok(!(nodes.get('banners')?.innerHTML || '').includes('账号已就绪'), 'do not show ready-to-login banner while waiting for UAC');
  vm.runInContext(`S.data.capture = { state: 'error', backend: 'pktmon', error: 'pktmon uac cancelled: administrator permission was declined', hint: '未授予管理员权限' };
    renderBanners(S.data); renderNotices();`, context);
  assert.ok(nodes.get('notice-list').innerHTML.includes('未获得 Windows 权限') && nodes.get('notice-list').innerHTML.includes('data-action="start"'));
  assert.ok(!nodes.get('banners').innerHTML.includes('未授予管理员权限'), 'only one recovery action for UAC');
  assert.ok(!(nodes.get('banners')?.innerHTML || '').includes('账号已就绪'), 'do not contradict UAC error with ready-to-login banner');
  vm.runInContext(`S.data.capture = { state: 'running', backend: 'pktmon', since: 1 };
    renderBanners(S.data); renderNotices(); renderAccounts(S.data);`, context);
  assert.ok(nodes.get('notice-list').innerHTML.includes('登录游戏，绑定角色'));
  assert.ok(nodes.get('account-list').innerHTML.includes('新账号（待登录游戏）'));
  vm.runInContext(`S.data.tokens = savedTokens; S.data.phone = { running: true, waiting: false, exits: [] }; S.phone.key = null; S.page = 'overview'; watchPhone(false);`, context);
  vm.runInContext(`S.phone = { role: 7, problem: '还没审核通过' }; renderPhone(S.data);`, context);
  assert.ok(nodes.get('phone-box').innerHTML.includes('还没审核通过'));
  // the page asks for the steps when it opens and for a QR code when its step is shown (2026-11-07 user)
  {
    const asked = [];
    vm.runInContext(`personalAccount = () => ({ index: 0, a: { role: { id: 7 }, bark: { bound: false } } });
      personalAccounts = () => [personalAccount()]; toast = () => {}; S.page = 'phone'; S.phoneOs = 'iphone'; S.phoneStep = { iphone: 2 };`, context);
    context.act = (name, extra) => new Promise((resolve) => asked.push({ resolve, extra }));
    vm.runInContext(`S.phone = {}; renderPhone(S.data);`, context);
    assert.deepEqual(asked.map((q) => q.extra.part), ['guide']);
    asked[0].resolve({ problem: null, guide: { iphone: [{ title: '通知', text: '', show: 'push' }, { title: '装', text: '' },
      { title: '扫节点', text: '', show: 'node' }] } });
    await new Promise(setImmediate);
    assert.deepEqual(asked.map((q) => q.extra.part), ['guide', 'node'], 'the node step asks for its QR code only');
    assert.ok(nodes.get('phone-box').innerHTML.includes('spin dark'), 'the QR code is on its way');
    asked[1].resolve({ problem: null, nodes: [{ copy: 'ref4', qr: '<svg></svg>' }] });
    await new Promise(setImmediate);
    assert.ok(nodes.get('phone-box').innerHTML.includes('data-copy-phone="ref4"'));
    vm.runInContext(`S.phone.key = null; renderPhone(S.data);`, context);
    assert.equal(asked.length, 2, 'what was read is not asked again');
    // a server from before 2026-11-07 answers a part with the whole page: all of it is taken
    vm.runInContext(`S.phone = {}; renderPhone(S.data);`, context);
    asked[2].resolve({ problem: null, guide: { iphone: [{ title: '扫规则', text: '', show: 'rules' }] },
      nodes: [{ link: 'vless://n', qr: '' }], rules: { link: 'r', qr: '' }, android: { sub: 's', qr: '' } });
    await new Promise(setImmediate);
    assert.equal(asked.length, 3);
    assert.deepEqual(Object.keys(vm.runInContext('S.phone.parts', context)).sort(), ['node', 'rules', 'sub']);
  }
  // a read that set out before a reset and comes back after it does not put back the revoked QR code
  {
    const replies = [];
    context.act = (name, extra) => new Promise((resolve) => replies.push({ resolve, reset: extra.reset }));
    vm.runInContext(`S.phone = { role: 7 };`, context);
    const read = vm.runInContext(`loadPhone('node')`, context);
    const reset = vm.runInContext(`loadPhone('node', true, true)`, context);
    assert.ok(replies[1].reset);
    replies[1].resolve({ problem: null, guide: {}, nodes: [{ link: 'new', qr: '' }] });
    await new Promise(setImmediate);
    replies[0].resolve({ problem: null, nodes: [{ link: 'old', qr: '' }] });
    await read;
    assert.strictEqual(vm.runInContext('S.phone.parts?.node', context), undefined);
    assert.strictEqual(vm.runInContext('S.phone.progress', context), '已重置，正在读取新二维码…');
    replies[2].resolve({ nodes: [{ copy: 'selected', qr: '' }], selection: { host: 'one.example', ms: 42 } });
    await reset;
    assert.ok(vm.runInContext('S.phone.feedback.text', context).includes('重新导入'));
    assert.strictEqual(vm.runInContext('S.phone.parts.node.copy', context), 'selected');
    assert.strictEqual(vm.runInContext('S.phone.parts.node.selection.ms', context), 42);
    assert.strictEqual(vm.runInContext('S.phone.loading', context), null);
  }
  // clicking 刷新二维码 always resets and revokes the old key after confirmation
  {
    const calls = [];
    const oldConfirm = context.confirm;
    let allowed = false;
    context.confirm = () => allowed;
    context.act = (name, extra) => {
      calls.push({ ...extra });
      return Promise.resolve(extra.reset ? { problem: null, guide: {} } : { problem: null, nodes: [{ link: 'vless://fresh', qr: '' }] });
    };
    const click = { target: { closest: (sel) => (sel === '[data-phone-refresh]' ? { dataset: { phoneRefresh: 'node' } } : null) } };
    vm.runInContext(`S.page = 'phone'; S.phone = { role: 7 };`, context);
    await context.phoneClick(click);
    assert.equal(calls.length, 0, 'cancel keeps the current QR code');
    allowed = true;
    await context.phoneClick(click);
    await new Promise(setImmediate);
    await new Promise(setImmediate);
    assert.deepEqual(calls, [{ index: 0, reset: true }, { index: 0, part: 'node' }]);
    // unreachable banner shows a one-click 更换线路 action that jumps to the scan step and resets
    calls.length = 0;
    vm.runInContext(`S.data.phone = { running: true, waiting: false, exits: [{ state: 'unreachable', pipes: 0 }] };
      S.phone = { role: 7, guide: { iphone: [{ title: '通知', show: 'push' }, { title: '装' }, { title: '扫节点', show: 'node' }, { title: '连接', check: 'connect' }] }, parts: { rules: { link: 'r', qr: '' }, node: { link: 'old', qr: '' } } };
      S.phoneOs = 'iphone'; S.phoneStep = { iphone: 3 }; S.phoneProblems = ''; renderPhone(S.data);`, context);
    assert.ok(nodes.get('phone-status').innerHTML.includes('data-phone-switch="1"'), 'unreachable banner exposes switch action');
    const switchClick = { target: { closest: (sel) => (sel === '[data-phone-switch]' ? {} : null) } };
    await context.phoneClick(switchClick);
    await new Promise(setImmediate);
    await new Promise(setImmediate);
    assert.equal(vm.runInContext('S.phoneStep.iphone', context), 2, 'jumps to the QR scan step');
    assert.deepEqual(calls, [{ index: 0, reset: true }, { index: 0, part: 'node' }]);
    // re-opening the phone page drops cached node/sub QR codes while keeping static rules
    vm.runInContext(`S.phone = { role: 7, parts: { node: { link: 'old' }, sub: { sub: 'old' }, rules: { link: 'r' } } };
      S.data.phone = { running: true, waiting: false, exits: [] }; show('phone');`, context);
    assert.deepEqual(Object.keys(vm.runInContext('S.phone.parts || {}', context)), ['rules']);
    context.confirm = oldConfirm;
  }
  // big counts fit the top bar
  assert.deepEqual(['99999', '128456', '1234567'].map((n) => vm.runInContext(`count(${n})`, context)), ['99,999', '12.8万', '123万']);
  // enemy armies are a table, a row an army, each row on one line; texts escaped; another notice is its body
  assert.ok(vm.runInContext(`noticeBody({ body: '<b>' })`, context).includes('&lt;b&gt;'));
  assert.ok(vm.runInContext(`noticeBody({ body: '旧格式', view: { head: 'x' } })`, context).includes('旧格式'));
  const place = vm.runInContext(`noticeBody({ body: '全文', view: { blocks: [{ text: '1. 甲 驻守' },
    { table: { columns: ['阵容', '玩家', '战法'], rows: [['曹操', '1', '<x>']], key: 0 } }, { text: '2. 乙' }] } })`, context);
  assert.ok(place.includes('class="key">曹操</td>') && !place.includes('class="key">1<'), 'the key column stands out');
  for (const part of ['1. 甲 驻守', '>曹操</td>', '&lt;x&gt;', '2. 乙']) assert.ok(place.includes(part), part);
  assert.ok(!place.includes('全文'));
  assert.ok(place.includes('<td title="&lt;x&gt;">') && place.includes('<colgroup>'), 'one line, the whole text on hover');
  const widths = vm.runInContext(`noticeTable({ columns: ['玩家', '阵容'], rows: [['甲', '庞统 红4、程昱 红1、刘备 红5']] })`, context)
    .match(/data-w="([\d.]+)"/g).map((w) => parseFloat(w.slice(8)));
  assert.ok(widths[1] > widths[0] && Math.abs(widths[0] + widths[1] - 100) < 0.5, String(widths));
  // the server's widths, the same for every notice so that their tables line up
  const fixed = vm.runInContext(`noticeTable({ columns: ['玩家', '阵容'], widths: [3, 1], rows: [['甲', '庞统/程昱/刘备']] })`, context)
    .match(/data-w="([\d.]+)"/g).map((w) => parseFloat(w.slice(8)));
  assert.deepEqual(fixed, [75, 25]);
  // notice tables must not render per-row copy buttons even when the server still sends `copy`
  const copied = vm.runInContext(`noticeTable({ columns: ['玩家', '阵容'], rows: [['甲', '曹操'], ['乙', '刘备']],
    copy: ['甲 曹操 "8红"，推荐无', '乙 刘备'] })`, context);
  assert.ok(!copied.includes('row-copy') && !copied.includes('data-copy-row') && !copied.includes('>复制<'), copied);
  assert.match(copied, /<td title="曹操">曹操<\/td><\/tr>/);
  // notices page, overview recent notices, and mini always-on-top window block selection and copying (including Ctrl+C)
  const fire = (type, init = {}) => {
    let prevented = false;
    const event = { target: null, preventDefault() { prevented = true; }, ...init };
    for (const fn of docListeners.get(type) || []) fn(event);
    return prevented;
  };
  const nodeIn = (selector) => ({ nodeType: 1, closest: (q) => (q.split(/\s*,\s*/).includes(selector) ? {} : null) });
  vm.runInContext(`S.page = 'notices'`, context);
  assert.equal(fire('copy', { target: nodeIn('#page-notices') }), true);
  assert.equal(fire('cut', { target: nodeIn('#page-notices') }), true);
  assert.equal(fire('selectstart', { target: nodeIn('#page-notices') }), true);
  assert.equal(fire('dragstart', { target: nodeIn('#page-notices') }), true);
  assert.equal(fire('contextmenu', { target: nodeIn('#page-notices') }), true);
  assert.equal(fire('keydown', { target: null, ctrlKey: true, key: 'c', code: 'KeyC' }), true);
  assert.equal(fire('keydown', { target: null, ctrlKey: true, key: 'C', code: 'KeyC' }), true);
  assert.equal(fire('keydown', { target: null, ctrlKey: true, key: 'x', code: 'KeyX' }), true);
  assert.equal(fire('keydown', { target: null, ctrlKey: true, key: 'a', code: 'KeyA' }), true);
  assert.equal(fire('keydown', { target: null, ctrlKey: true, key: 'Insert', code: 'Insert' }), true);
  assert.equal(fire('keydown', { target: null, metaKey: true, key: 'c', code: 'KeyC' }), true);
  // overview recent notices block copy/select too, while other pages keep copy working
  vm.runInContext(`S.page = 'overview'`, context);
  assert.equal(fire('copy', { target: nodeIn('#ov-notices') }), true);
  assert.equal(fire('selectstart', { target: nodeIn('#ov-notices') }), true);
  assert.equal(fire('keydown', { target: nodeIn('#ov-notices'), ctrlKey: true, key: 'c', code: 'KeyC' }), true);
  selection = { isCollapsed: false, anchorNode: nodeIn('#ov-notices'), focusNode: null, cleared: 0, removeAllRanges() { this.cleared++; }, containsNode() { return false; } };
  assert.equal(fire('copy', { target: nodeIn('#other') }), true);
  assert.equal(fire('keydown', { target: nodeIn('#other'), ctrlKey: true, key: 'c', code: 'KeyC' }), true);
  selection = { isCollapsed: true, anchorNode: null, focusNode: null, cleared: 0, removeAllRanges() { this.cleared++; }, containsNode() { return false; } };
  vm.runInContext(`S.page = 'chat'`, context);
  assert.equal(fire('copy', { target: nodeIn('#chat-list') }), false);
  assert.equal(fire('keydown', { target: nodeIn('textarea'), ctrlKey: true, key: 'c', code: 'KeyC' }), false);
  assert.equal(fire('selectstart', { target: nodeIn('#chat-list') }), false);
  vm.runInContext(`S.page = 'diagnostics'`, context);
  assert.equal(fire('copy', { target: nodeIn('#log') }), false);
  assert.equal(fire('keydown', { target: nodeIn('#log'), ctrlKey: true, key: 'c', code: 'KeyC' }), false);
  // mini always-on-top window blocks copy and Ctrl+C unconditionally
  {
    const miniListeners = new Map();
    const miniCtx = vm.createContext({
      document: {
        body: { classList: { add() {} } },
        getElementById: (id) => nodes.get(id) || null,
        querySelectorAll: () => [],
        addEventListener(type, fn) {
          if (!miniListeners.has(type)) miniListeners.set(type, []);
          miniListeners.get(type).push(fn);
        },
      },
      window: { addEventListener() {}, getSelection: () => ({ isCollapsed: true, removeAllRanges() {} }) },
      localStorage: { getItem: () => null, setItem() {} },
      history: { replaceState() {} }, location: { hash: '', search: '?mini=1' },
      setTimeout() { return 1; }, clearTimeout() {}, setInterval() {}, btoa,
      EventSource: class { addEventListener() {} },
      fetch: () => new Promise(() => {}),
    });
    vm.runInContext(fs.readFileSync(path.join(ui, 'app.js'), 'utf8'), miniCtx);
    vm.runInContext(`renderTapFeedback({capture:{state:'running'}, tokens:[{state:'ok', role:'示例', stream:false,
      features:{notices:true}, tap:{text:'已收到点地', at:Date.now()/1000}}]})`, miniCtx);
    assert.ok(nodes.get('tap-feedback').hidden);
    assert.equal(nodes.get('tap-feedback').textContent, '');
    assert.match(nodes.get('notice-connection').textContent, /正在重连/);
    const fireMini = (type, init = {}) => {
      let prevented = false;
      const event = { target: null, preventDefault() { prevented = true; }, ...init };
      for (const fn of miniListeners.get(type) || []) fn(event);
      return prevented;
    };
    assert.equal(fireMini('copy'), true);
    assert.equal(fireMini('cut'), true);
    assert.equal(fireMini('selectstart'), true);
    assert.equal(fireMini('dragstart'), true);
    assert.equal(fireMini('contextmenu'), true);
    assert.equal(fireMini('keydown', { ctrlKey: true, key: 'c', code: 'KeyC' }), true);
    assert.equal(fireMini('keydown', { ctrlKey: true, key: 'a', code: 'KeyA' }), true);
    assert.equal(fireMini('keydown', { ctrlKey: true, key: 'Insert', code: 'Insert' }), true);
  }
  // Both palettes load with the same protected notification layout.
  assert.match(html, /<link rel="stylesheet" href="\/ui\/window.css">/);
  for (const palette of ['app.css', 'classic.css']) {
    const sheet = `window.css + ${palette}`;
    const css = ['window.css', palette].map(name => fs.readFileSync(path.join(ui, name), 'utf8')).join('\n');
    assert.equal(css.includes('.row-copy'), false, `${sheet} must remove .row-copy`);
    assert.match(css, /#page-notices\s*\{[^}]*user-select:\s*none/, sheet);
    assert.match(css, /#ov-notices\s*\{[^}]*user-select:\s*none/, sheet);
  }
  assert.match(fs.readFileSync(path.join(ui, 'mini.css'), 'utf8'), /body\.mini\s*\{[^}]*user-select:\s*none/);
  // when each army lands counts down in its row, not a line of its own
  const later = Math.floor(Date.now() / 1000) + 600;
  const rows = vm.runInContext(`noticeTable({ columns: ['到达', '阵容'], key: 1,
    countdown: { col: 0, at: [${later}, null], draw: [true, false] }, rows: [['21:33:02', '甲'], ['已驻守', '乙']] })`, context);
  assert.ok(rows.includes(`<td class="cd" data-at="${later}" data-draw="1" title="21:33:02">`), rows);
  assert.ok(rows.includes('<td title="已驻守">已驻守</td>'), 'an army staying does not count down');
  assert.equal(vm.runInContext(`short(Date.now() / 1000 + 65, '1')`, context), '打平 1分05秒');
  assert.equal(vm.runInContext(`short(Date.now() / 1000 - 1)`, context), '已到');
  // countdowns go by the game's clock (the program's clock.offset), not this computer's
  vm.runInContext('S.clock = 120', context);
  assert.equal(vm.runInContext(`short(Date.now() / 1000 + 185)`, context), '1分05秒');
  assert.equal(vm.runInContext(`short(Date.now() / 1000 + 60)`, context), '已到');
  vm.runInContext('S.clock = 0', context);
  // a row whose army landed goes; a table left with none goes with its group's lines; then the notice
  const soon = Math.floor(Date.now() / 1000) + 600;
  const landed = vm.runInContext(`({ view: { blocks: [{ text: '来袭 2 支' },
    { table: { columns: ['到达', '阵容'], countdown: { col: 0, at: [1, 2] }, rows: [['a', '甲'], ['b', '乙']] } },
    { text: '驻守 1 支' }, { table: { columns: ['到达', '阵容'], countdown: { col: 0, at: [null] }, rows: [['已驻守', '丙']] } }] } })`, context);
  context.landed = landed;
  const drawn2 = vm.runInContext('noticeBody(landed)', context);
  assert.ok(!drawn2.includes('来袭 2 支') && !drawn2.includes('甲') && drawn2.includes('驻守 1 支') && drawn2.includes('丙'), drawn2);
  assert.equal(vm.runInContext('landedAll(landed)', context), false);  // one stays
  const partly = vm.runInContext(`noticeTable({ columns: ['到达', '阵容'], countdown: { col: 0, at: [1, ${soon}] }, rows: [['a', '甲'], ['b', '乙']] })`, context);
  assert.ok(!partly.includes('甲') && partly.includes(`data-at="${soon}"`), partly);
  assert.equal(vm.runInContext(`landedAll({ view: { blocks: [{ table: { columns: ['到达'], countdown: { col: 0, at: [1] }, rows: [['a']] } }] } })`, context), true);
  // a row whose army a recall named goes, and with all of them the notice (2026-10-16 user)
  const recalled = vm.runInContext(`noticeTable({ columns: ['到达', '阵容'], countdown: { col: 0, at: [${soon}, ${soon}] },
    armies: [7, 8], rows: [['a', '甲'], ['b', '乙']] }, new Set([7]))`, context);
  assert.ok(!recalled.includes('甲') && recalled.includes('乙'), recalled);
  assert.equal(vm.runInContext(`landedAll({ view: { blocks: [{ table: { columns: ['到达'], countdown: { col: 0, at: [${soon}] },
    armies: [7], rows: [['a']] } }] } }, new Set([7]))`, context), true);
  // the recall notice itself is not shown; what it names is still used
  vm.runInContext(`S.notices = [{ seq: 1, title: '撤回', hidden: true, withdrawn: [7] }]`, context);
  assert.deepEqual([...vm.runInContext('withdrawnArmies()', context)], [7]);
  // a tapped place's latest notice only
  const kept = vm.runInContext(`latestOfPlaces([{ seq: 1, role: 1, tapped: '9' }, { seq: 2, role: 1 },
    { seq: 3, role: 1, tapped: '9' }, { seq: 4, role: 2, tapped: '9' }]).map((n) => n.seq)`, context);
  assert.deepEqual([...kept], [2, 3, 4]);
  // the place tapped last stays above all, whichever account tapped it (2026-10-17 user)
  nodes.get('notice-list').dataset = {};
  vm.runInContext(`colWidths = () => {}; S.hiddenBefore = 0`, context);
  vm.runInContext(`S.data = { notices_enabled: true, tokens: [
    { state: 'ok', features: { notices: true }, role: { id: 7, label: '角色甲 · 盟 · 1区' }, roles: [{ id: 7, name: '角色甲（1区）' }, { id: 9, name: '角色丙（2区）' }] },
    { state: 'ok', features: { notices: true }, role: { id: 8, label: '角色乙 · 盟 · 1区' }, roles: [{ id: 8, name: '角色乙（1区）' }] },
  ] }; S.tapped = { role: 8, place: '5' }; S.notices = [
    { seq: 1, role: 7, tapped: '9', level: 'info', title: '甲点开', view: { blocks: [] } },
    { seq: 2, role: 8, tapped: '5', level: 'info', tag: '查看', title: '乙点开', view: { blocks: [] } }]; renderNotices();`, context);
  const noticeHtml = vm.runInContext(`document.getElementById('notice-list').innerHTML`, context);
  assert.ok(noticeHtml.indexOf('乙点开') < noticeHtml.indexOf('甲点开'), noticeHtml);
  assert.match(noticeHtml, /current">刚点开<\/span>/);
  assert.doesNotMatch(noticeHtml, /notice-group|其他通知|还没打到/);
  vm.runInContext(`S.data.tokens[1].tap = {role:8, place:'6', at:Date.now()/1000, stamp:10, text:'已收到点地'};
    renderNotices(); delete S.data.tokens[1].tap;`, context);
  assert.doesNotMatch(nodes.get('notice-list').innerHTML, /刚点开/);
  assert.ok(!noticeHtml.includes('class="who"') && !noticeHtml.includes('角色甲') && !noticeHtml.includes('角色乙'), noticeHtml);
  assert.ok(noticeHtml.includes('<div class="title">乙点开</div>') && noticeHtml.includes('<div class="title">甲点开</div>'), noticeHtml);
  // settings & checks reflect built-in Windows PktMon capture cleanly without requiring Wireshark
  vm.runInContext(`renderSettings({ server: 'https://api.example', settings: { autostart: false, autostart_available: false,
    keep_running: true, dumpcap: null, dumpcap_picked: null, pktmon: true, capture_mode: 'pktmon', capture_backend: 'auto', windows: true } });
    renderChecks({ server: 'https://api.example', tokens: [{ token: 'sta_…1234', state: 'ok' }],
      settings: { dumpcap: null, pktmon: true, capture_mode: 'pktmon' }, capture: { state: 'running', backend: 'pktmon' }, stats: { connections: 1 } });`, context);
  assert.ok(nodes.get('capture-mode').textContent.includes('Windows 内置抓包'));
  assert.equal(nodes.get('set-capture-backend').classList.contains('hidden'), false);
  assert.ok(nodes.get('autostart-desc').textContent.includes('仅 Windows 整合包'));
  assert.ok(nodes.get('dumpcap-path').textContent.includes('无需安装'));
  assert.ok(nodes.get('checks').innerHTML.includes('Windows 内置抓包'));
  vm.runInContext(`renderSettings({ server: 'https://api.example', settings: { autostart: false, autostart_available: false,
    keep_running: true, dumpcap: '/usr/bin/dumpcap', dumpcap_picked: null, pktmon: false, capture_mode: 'dumpcap', capture_backend: 'auto', windows: false } });`, context);
  assert.equal(nodes.get('set-capture-backend').classList.contains('hidden'), true);
  // one-click account generation is the primary action without redundant confirm; manual invite/Token form is folded away
  assert.ok(html.includes('btn primary add-public-btn') && html.includes('data-action="join_public"'));
  assert.ok(!html.includes('add-public-btn" type="button" data-action="join_public" data-confirm='));
  assert.ok(html.includes('<details class="add-manual">') && html.indexOf('data-action="join_public"') < html.indexOf('id="add-form"'));
  // per-account local notification toggle on 账号 & muted badge on 概览; reuse push button and multi-account note on 手机
  vm.runInContext(`
    S.data = {
      notices_enabled: true,
      capture: { state: 'running', since: 1 },
      stats: { uploaded: 0, pending: 0, uploaded_at: 0, connections: 0 },
      phone: { running: true, waiting: false, exits: [] },
      tokens: [
        { token: 'sta_…1111', state: 'ok', local_notify: true, features: { notices: true }, role: { id: 101, label: '甲 · 盟 · 服' },
          bark: { bound: true, kind: 'ntfy', address: 'https://ntfy.example/aaaa…', android: { server: 'https://ntfy.example', topic: 'aaaa1111' } } },
        { token: 'sta_…2222', state: 'ok', local_notify: false, features: { notices: true }, role: { id: 202, label: '乙 · 盟 · 服' },
          bark: { bound: false } },
      ],
    };
    S.accountsKey = '';
    renderAccounts(S.data);
    renderOverview(S.data);
  `, context);
  const accHtml = nodes.get('account-list').innerHTML;
  assert.ok(accHtml.includes('data-local-notify="0" checked') && accHtml.includes('data-local-notify="1">'), accHtml);
  const ovHtml = nodes.get('ov-accounts').innerHTML;
  assert.ok(ovHtml.includes('本机已静默') && ovHtml.includes('data-goto-role="202" data-goto-step="0"'), ovHtml);
  vm.runInContext(`
    personalAccounts = () => (S.data?.tokens || []).map((a, index) => ({ a, index })).filter(({ a }) => a.state === 'ok' && a.role);
    personalAccount = () => personalAccounts().find(({ a }) => a.role.id === S.personalRole) || personalAccounts()[0] || null;
    S.personalRole = 202; S.page = 'phone'; S.phoneOs = 'android'; S.phoneStep = { android: 0 };
    S.phone = { role: 202, problem: null, guide: { android: [{ title: '绑定通知', text: '说明', show: 'push', check: 'push' }] } };
    renderPhone(S.data);
  `, context);
  const multiPhone = nodes.get('phone-box').innerHTML;
  assert.ok(multiPhone.includes('data-bark-copy="1" data-source="0"') && multiPhone.includes('直接共用「甲」的安卓推送'), multiPhone);
  assert.ok(!multiPhone.includes('共用一个手机节点'), 'Android mode omits computer-relay multi-account node note');
  vm.runInContext(`S.phoneOs = 'iphone'; S.phone.guide.iphone = [{ title: '绑定通知', text: '说明', show: 'push', check: 'push' }]; renderPhone(S.data);`, context);
  assert.ok(nodes.get('phone-box').innerHTML.includes('同一台电脑的多个账号共用一个手机节点即可'));
  assert.equal(nodes.has('server-origin'), false, 'settings must not expose API server URL');
  assert.equal(nodes.has('state-dir'), false, 'settings must not expose data folder path');
  assert.equal(nodes.has('open-folder'), false, 'settings must not expose open data folder button');
  assert.equal(html.includes('数据文件夹'), false, 'settings HTML must not contain data folder section');
  assert.equal(vm.runInContext(`PAGES.settings[1].includes('数据')`, context), false, 'settings subtitle must not mention data');
  vm.runInContext(`
    renderChecks({
      tokens: [{ token: 'sta_…1111', state: 'ok', role: { id: 101, label: '甲' } }],
      settings: { capture_mode: 'dumpcap', dumpcap: 'C:/Wireshark/dumpcap.exe' },
      capture: { state: 'running', error: null },
      stats: { connections: 1 },
    });
  `, context);
  assert.ok(nodes.get('checks').innerHTML.includes('已连接'), nodes.get('checks').innerHTML);
  vm.runInContext(`
    renderChecks({
      tokens: [{ token: 'sta_…1111', state: 'offline' }],
      settings: { capture_mode: 'dumpcap', dumpcap: 'C:/Wireshark/dumpcap.exe' },
      capture: { state: 'running', error: null },
      stats: { connections: 0 },
    });
  `, context);
  assert.ok(nodes.get('checks').innerHTML.includes('连接异常'), nodes.get('checks').innerHTML);
  // ok account + stray unlogged account: stays ok (no red cross) in checks, no misleading login banner,
  // hides one-click add button, and shows expiration countdown
  const expireAt = Math.floor(Date.now() / 1000) + 5 * 3600 + 20 * 60;
  vm.runInContext(`
    S.page = 'overview'; S.accountsKey = '';
    S.data = {
      capture: { state: 'running', since: 1 },
      stats: { uploaded: 10, pending: 0, uploaded_at: 1, connections: 1 },
      phone: { running: true, waiting: false, exits: [] },
      settings: { capture_mode: 'dumpcap', dumpcap: 'C:/Wireshark/dumpcap.exe' },
      hints: [],
      tokens: [
        { token: 'sta_…1111', state: 'ok', name: '邀请加入', role: { id: 101, label: '甲 · 某盟 · X1' }, bark: { bound: false } },
        { token: 'sta_…2222', state: 'pending', name: '邀请加入',
          pending: { label: '还没登录游戏', title: '还没登录游戏', text: '直接登录游戏即可。', expires_at: ${expireAt} } },
      ],
    };
    renderChecks(S.data); renderBanners(S.data); renderAccounts(S.data); renderOverview(S.data);
  `, context);
  const okChecks = nodes.get('checks').innerHTML;
  assert.ok(!okChecks.includes('check-row bad'), okChecks);
  assert.ok(okChecks.includes('甲 正常') && okChecks.includes('sta_…2222 还没登录游戏'), okChecks);
  assert.equal(nodes.get('banners').innerHTML, '', 'no banner when an ok account already exists alongside an unlogged one');
  assert.equal(nodes.get('add-public').classList.contains('hidden'), true, 'hide one-click join while an unbound account exists');
  const strayCard = nodes.get('account-list').innerHTML;
  assert.ok(strayCard.includes('可忽略此项') && strayCard.includes('自动失效，倒计时结束后即可删除') && strayCard.includes(`data-expire-at="${expireAt}"`), strayCard);
  assert.ok(nodes.get('ov-accounts').innerHTML.includes('新账号（待登录游戏）'), nodes.get('ov-accounts').innerHTML);
  // removing the unlogged account brings back the one-click button
  vm.runInContext(`S.data.tokens = [S.data.tokens[0]]; S.accountsKey = ''; renderAccounts(S.data);`, context);
  assert.equal(nodes.get('add-public').classList.contains('hidden'), false, 'show one-click join once no unbound account remains');
  // ok + invalid still flags red cross in checks
  vm.runInContext(`
    renderChecks({
      tokens: [
        { token: 'sta_…1111', state: 'ok', role: { id: 101, label: '甲' } },
        { token: 'sta_…3333', state: 'invalid' },
      ],
      settings: { capture_mode: 'dumpcap', dumpcap: 'C:/Wireshark/dumpcap.exe' },
      capture: { state: 'running', error: null },
      stats: { connections: 1 },
    });
  `, context);
  assert.ok(nodes.get('checks').innerHTML.includes('check-row bad'), nodes.get('checks').innerHTML);
  // invalid token prompts user to delete and re-add via one-click join instead of contacting admin
  vm.runInContext(`
    S.page = 'overview'; S.accountsKey = '';
    const invData = {
      app_version: '1.40.9',
      capture: { state: 'running', since: 1 },
      stats: { uploaded: 0, pending: 0, uploaded_at: 0, connections: 0 },
      settings: { capture_mode: 'dumpcap', dumpcap: 'C:/Wireshark/dumpcap.exe' },
      hints: [],
      tokens: [{ token: 'sta_…3333', state: 'invalid', removable: true }],
    };
    renderBanners(invData); renderAccounts(invData); renderOverview(invData);
  `, context);
  const invBanner = nodes.get('banners').innerHTML;
  const invCard = nodes.get('account-list').innerHTML;
  assert.equal(invBanner, '', 'the overview already offers the account fix');
  assert.ok(nodes.get('hero-desc').textContent.includes('删除') && nodes.get('hero-desc').textContent.includes('一键加入'));
  assert.ok(invCard.includes('删除账号') && invCard.includes('一键加入') && !invCard.includes('管理员'), invCard);
  // dynamic notices visibility: notices_enabled=false hides notices/prefs nav & overview card, redirects off notices/prefs,
  // hides per-account local_notify switch, and shows notice_banner; re-enabling restores nav & overview card
  vm.runInContext(`
    act = async () => ({ cards: [], empty: '暂无推荐' });
    S.page = 'notices'; S.accountsKey = ''; S.dismissed = new Set();
    S.data = {
      app_version: '1.40.7',
      notices_enabled: false,
      notice_banner: '当前仅开启战报同步与推荐功能，实时通知暂未开启',
      capture: { state: 'running', since: 1 },
      stats: { uploaded: 10, pending: 0, uploaded_at: 1, connections: 1 },
      phone: { running: true, waiting: false, exits: [] },
      settings: { capture_mode: 'dumpcap', dumpcap: 'C:/Wireshark/dumpcap.exe' },
      hints: [],
      tokens: [{ token: 'sta_…1111', state: 'ok', local_notify: true, features: { notices: false },
        role: { id: 101, label: '甲 · 某盟 · X1' }, bark: { bound: false } }],
    };
    renderChrome(S.data); renderBanners(S.data); renderOverview(S.data); renderAccounts(S.data); show('phone');
  `, context);
  assert.equal(nodes.get('nav-notices').classList.contains('hidden'), true);
  assert.equal(nodes.get('nav-prefs').classList.contains('hidden'), true);
  assert.equal(nodes.get('nav-phone').classList.contains('hidden'), true);
  assert.equal(nodes.get('ov-notices-card').classList.contains('hidden'), true);
  assert.equal(nodes.get('ov-accounts').innerHTML.includes('去绑定'), false);
  assert.equal(nodes.get('ov-accounts').innerHTML.includes('data-goto="phone"'), false);
  assert.equal(vm.runInContext('S.page', context), 'recommend');
  assert.ok(nodes.get('banners').innerHTML.includes('当前仅开启战报同步与推荐功能'), nodes.get('banners').innerHTML);
  assert.equal(nodes.get('account-list').innerHTML.includes('data-local-notify'), false);
  vm.runInContext(`
    S.data.notices_enabled = true; S.data.notice_banner = null; S.data.tokens[0].features = { notices: true };
    S.accountsKey = ''; renderChrome(S.data); renderOverview(S.data); renderAccounts(S.data); show('notices');
  `, context);
  assert.equal(nodes.get('nav-notices').classList.contains('hidden'), false);
  assert.equal(nodes.get('nav-prefs').classList.contains('hidden'), false);
  assert.equal(nodes.get('nav-phone').classList.contains('hidden'), false);
  assert.equal(nodes.get('ov-notices-card').classList.contains('hidden'), false);
  assert.equal(nodes.get('ov-accounts').innerHTML.includes('去绑定'), true);
  assert.equal(vm.runInContext('S.page', context), 'notices');
  assert.equal(nodes.get('account-list').innerHTML.includes('data-local-notify'), true);
  // fail-closed before online verification (S.data=null, missing notices_enabled, or offline startup)
  vm.runInContext(`
    S.data = null; S.page = 'overview'; S.userNavigated = false; S.autoLandedNotices = false;
    show('notices', { auto: true });
  `, context);
  assert.equal(vm.runInContext('S.page', context), 'overview');
  assert.equal(vm.runInContext('noticesEnabled(null)', context), false);
  vm.runInContext(`
    S.data = {
      app_version: '1.40.56',
      capture: { state: 'idle' },
      stats: { uploaded: 0, pending: 0, uploaded_at: 0, connections: 0 },
      phone: { running: false, waiting: false, exits: [] },
      settings: { capture_mode: 'dumpcap' },
      hints: [],
      tokens: [{ token: 'sta_…1111', state: 'offline', error: '无法连接服务器' }],
    };
    renderChrome(S.data);
  `, context);
  assert.equal(nodes.get('nav-notices').classList.contains('hidden'), true);
  assert.equal(nodes.get('nav-prefs').classList.contains('hidden'), true);
  assert.equal(nodes.get('nav-phone').classList.contains('hidden'), true);
  assert.equal(nodes.get('ov-notices-card').classList.contains('hidden'), true);
  assert.equal(vm.runInContext('S.page', context), 'overview');
  assert.equal(vm.runInContext('defaultPage(S.data)', context), 'overview');
  // once online verification confirms notices_enabled=true, notices/prefs/phone become visible
  vm.runInContext(`
    S.data.notices_enabled = true;
    S.data.tokens[0] = { token: 'sta_…1111', state: 'ok', local_notify: true, features: { notices: true },
      role: { id: 101, label: '甲 · 某盟 · X1' }, bark: { bound: false } };
    renderChrome(S.data);
    show(defaultPage(S.data), { auto: true });
  `, context);
  assert.equal(nodes.get('nav-notices').classList.contains('hidden'), false);
  assert.equal(nodes.get('nav-prefs').classList.contains('hidden'), false);
  assert.equal(nodes.get('nav-phone').classList.contains('hidden'), false);
  assert.equal(vm.runInContext('S.page', context), 'notices');
  assert.equal(nodes.get('ov-accounts-title').textContent, '账号与手机');
  // round-trip: revoke permission -> hides nav & updates overview card title; manual navigation prevents auto-land steal
  vm.runInContext(`
    S.data.notices_enabled = false;
    S.data.tokens[0].features = { notices: false };
    S.userNavigated = false; S.autoLandedNotices = false;
    renderChrome(S.data);
    show('accounts');  // user explicitly clicks accounts before permission arrives
    S.data.notices_enabled = true;
    S.data.tokens[0].features = { notices: true };
    renderChrome(S.data);
  `, context);
  assert.equal(vm.runInContext('S.userNavigated', context), true);
  assert.equal(vm.runInContext('S.page', context), 'accounts');
  // hashchange to restricted page while unverified must not pull user off current page
  vm.runInContext(`
    S.data.notices_enabled = false; S.page = 'accounts';
    location.hash = '#notices';
    const hc = (winListeners.get('hashchange') || []);
    hc.forEach((fn) => fn());
  `, context);
  assert.equal(vm.runInContext('S.page', context), 'accounts');
  // one-time chat nickname rename button: shown only when online and can_rename===true, hidden once renamed
  vm.runInContext(`
    S.chat.messages = [{ seq: 1, id: 10, name: '沉稳的赤兔', text: '测试', time: 100, mine: true }];
    S.chat.key = '';
    S.data.chat = { state: 'online', name: '沉稳的赤兔', online: 5, can_rename: true, mention_push: false, phone: false };
    renderChat(S.data);
  `, context);
  assert.ok(nodes.get('chat-me').innerHTML.includes('data-chat-rename="1"'), nodes.get('chat-me').innerHTML);
  vm.runInContext(`
    openChatRename();
    $('chat-rename-input').value = '江东周郎';
    act = async (action, payload) => {
      assertRename = { action, payload };
      return { name: '江东周郎', can_rename: false };
    };
    toast = () => {};
    render = () => renderChat(S.data);
  `, context);
  assert.equal(nodes.get('chat-rename-modal').hidden, false);
  await vm.runInContext('submitChatRename()', context);
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(assertRename)', context)), { action: 'chat_rename', payload: { name: '江东周郎' } });
  assert.equal(nodes.get('chat-rename-modal').hidden, true);
  assert.ok(nodes.get('chat-me').innerHTML.includes('江东周郎'), nodes.get('chat-me').innerHTML);
  assert.equal(nodes.get('chat-me').innerHTML.includes('data-chat-rename="1"'), false, 'rename entry must disappear once renamed');
  assert.equal(vm.runInContext('S.chat.messages[0].name', context), '江东周郎');
  // Both entry points use the same bounded, newest-first set of visible speakers.
  const input = nodes.get('chat-text'), panel = nodes.get('chat-at');
  const names = () => Array.from(vm.runInContext('chatAt.names', context));
  Object.assign(input, {
    value: '前后', selectionStart: 1, selectionEnd: 1, maxLength: 500, focus() {},
    setRangeText(text, start, end) {
      this.value = this.value.slice(0, start) + text + this.value.slice(end);
      this.selectionStart = this.selectionEnd = start + text.length;
    },
  });
  vm.runInContext(`
    S.data.chat.mention_names = ['战局助手', '甲', '乙'];
  `, context);
  nodes.get('chat-at-button').listeners.click();
  assert.deepEqual(names(), ['战局助手', '甲', '乙']);
  assert.equal(input.value, '前@后');
  panel.children = names().map(() => ({ setAttribute() {}, scrollIntoView() {} }));
  const key = (key, isComposing = false) => input.listeners.keydown({ key, isComposing, preventDefault() {} });
  key('ArrowDown');
  key('Enter', true);
  assert.equal(input.value, '前@后');
  key('Enter');
  assert.equal(input.value, '前@甲 后');
  assert.equal(panel.hidden, true);
  input.setRangeText('＠乙', 4, 4);
  input.listeners.input({});
  nodes.get('chat-at-button').listeners.click();
  assert.equal(input.value, '前@甲 ＠乙后');
  assert.deepEqual(names(), ['乙']);
  panel.listeners.click({ target: { dataset: { at: '0' } } });
  assert.equal(input.value, '前@甲 @乙 后');
  await vm.runInContext(`
    act = async (action, payload) => { sentChat = { action, payload }; };
    render = () => {};
    chatSend();
  `, context);
  assert.equal(vm.runInContext('sentChat.action', context), 'chat_send');
  assert.equal(vm.runInContext('sentChat.payload.text', context), '前@甲 @乙 后');
  input.value = '@演示角色';
  input.selectionStart = input.selectionEnd = input.value.length;
  input.listeners.input({});
  assert.equal(panel.hidden, true, 'role annotations must not be searchable');
  input.value = '前@甲 @乙 后';
  input.setRangeText('@', 7, 7);
  input.listeners.input({});
  key('Escape');
  assert.equal(panel.hidden, true);
  input.listeners.input({});
  await vm.runInContext(`
    act = async () => {
      takeChat({account:'other', messages:[]});
      return [{ name:'旧群友', seq:1 }];
    };
    chatOlder();
  `, context);
  assert.equal(vm.runInContext('S.chat.messages.length', context), 0);
  assert.equal(panel.hidden, true);
  // The ready state keeps help collapsed, with no phone setup or settings wall.
  vm.runInContext(`
    S.notices = [];
    S.data.capture = { state: 'running', since: 1 };
    S.data.tokens = [{ key: 'k1', state: 'ok', role: '角色A', features: { notices: true }, bark: { bound: false } }];
    renderNotices();
  `, context);
  const emptyReadyHtml = nodes.get('notice-list').innerHTML;
  assert.ok(emptyReadyHtml.includes('无需配置手机'), emptyReadyHtml);
  assert.ok(emptyReadyHtml.includes('暂无通知') && emptyReadyHtml.includes('<details class="notice-help">'), emptyReadyHtml);
  assert.ok(!emptyReadyHtml.includes('guide-faq') && !emptyReadyHtml.includes('已经就绪'));
  assert.equal(emptyReadyHtml.includes('data-goto="phone"'), false, 'empty notice card must not show phone setup button');
  assert.equal(emptyReadyHtml.includes('data-goto="prefs"'), false, 'empty notice card must not show prefs button');
  vm.runInContext(`S.data.capture = {state:'running'}; S.data.tokens = [{state:'ok', role:{id:7}, features:{notices:true},
    uploaded_game:true, stream:true, tap:{text:'已收到点地 土地 L7 (301,402)，暂无敌军信息', at:Date.now()/1000}}]; renderNotices()`, context);
  const tapBox = nodes.get('tap-feedback');
  assert.equal(tapBox.hidden, false);
  assert.equal(tapBox.textContent, '已收到点地 土地 L7 (301,402)，暂无敌军信息');
  assert.ok(nodes.get('notice-list').innerHTML.includes('游戏数据已上传，通知已连接'));
  vm.runInContext(`S.data.tokens[0].tap.text = '再次查看 土地 L7 (301,402)，暂无新敌情'; renderNotices()`, context);
  assert.equal(tapBox.textContent, '再次查看 土地 L7 (301,402)，暂无新敌情');
  vm.runInContext(`S.data.tokens[0].uploaded_game = false; S.data.tokens[0].received_tap = true; renderNotices()`, context);
  assert.ok(!nodes.get('notice-list').innerHTML.includes('等待游戏数据'));
  vm.runInContext(`S.data.capture.retrying = true; renderNotices()`, context);
  assert.ok(!tapBox.hidden, 'a tap from another device does not depend on local uploads');
  vm.runInContext(`S.data.capture.retrying = false; S.data.tokens[0].stream = false; renderNotices()`, context);
  assert.match(nodes.get('notice-connection').textContent, /通知连接中断/);
  assert.doesNotMatch(tapBox.textContent, /通知连接/);
  vm.runInContext(`S.data.tokens.push({state:'ok', role:'示例乙', features:{notices:true}, stream:true,
    tap:{text:'已收到点地 北门要塞 (302,403)', at:Date.now()/1000 + 1}}); renderNotices()`, context);
  assert.equal(tapBox.textContent, '已收到点地 北门要塞 (302,403)');
  vm.runInContext(`S.data.tokens.pop()`, context);
  vm.runInContext(`S.data.tokens[0].tap.at -= 30; S.data.tokens[0].stream = true; renderNotices()`, context);
  assert.ok(tapBox.hidden);
  assert.ok(nodes.get('notice-connection').hidden);
  // Pinning regression: A pinned -> new tap without coordinates clears old pin; ordinary redraws,
  // cross-device notices, and 12s tap expiry must not mis-clear or revive stale pins.
  vm.runInContext(`{
    const nowSec = Date.now() / 1000;
    S.notices = [
      { seq: 501, time: nowSec - 20, expires: nowSec + 600, role: 7, category: 'garrison', level: 'info', tag: '查看', title: '地块A', body: 'A队', tapped: '100' },
      { seq: 502, time: nowSec - 10, expires: nowSec + 600, role: 7, category: 'garrison', level: 'info', tag: '查看', title: '地块C', body: 'C队', tapped: '300' },
    ];
    S.tapped = { role: 7, place: '100' };
    S.tapSeen = null;
    S.noticeTapped = false;
    S.data.tokens = [{ state: 'ok', role: { id: 7 }, features: { notices: true }, stream: true,
      tap: { text: '已收到点地 地块A', at: nowSec, role: 7, stamp: 1001, place: '100' } }];
    renderNotices();
  }`, context);
  const noticeTitles = () => [...nodes.get('notice-list').innerHTML.matchAll(/<div class="title">([^<]+)<\/div>/g)].map((m) => m[1]);
  assert.deepEqual(noticeTitles(), ['地块A', '地块C'], 'place A should be pinned first');
  assert.ok(nodes.get('notice-list').innerHTML.includes('刚点开'));
  // Ordinary redraw without a new tap preserves A pinned.
  vm.runInContext(`renderNotices()`, context);
  assert.deepEqual(noticeTitles(), ['地块A', '地块C']);
  // New tap B without coordinates clears old pin A so latest order resumes and A is no longer 刚点开.
  vm.runInContext(`{
    const nowSec = Date.now() / 1000;
    S.data.tokens[0].tap = { text: '已收到点地 无坐标回执', at: nowSec, role: 7, stamp: 1002, place: null };
    renderNotices();
  }`, context);
  assert.equal(vm.runInContext('S.tapped', context), null);
  assert.deepEqual(noticeTitles(), ['地块C', '地块A']);
  assert.ok(!nodes.get('notice-list').innerHTML.includes('刚点开'));
  // Cross-device notice arrives for C while old no-place tap B is still within 12s: ordinary redraw must not clear C.
  vm.runInContext(`
    S.tapped = { role: 7, place: '300' };
    renderNotices();
  `, context);
  assert.deepEqual({ ...vm.runInContext('S.tapped', context) }, { role: 7, place: '300' });
  assert.ok(nodes.get('notice-list').innerHTML.includes('刚点开'));
  // 12s tap banner expiry must not clear C's pin.
  vm.runInContext(`
    S.data.tokens[0].tap.at -= 30;
    renderNotices();
  `, context);
  assert.deepEqual({ ...vm.runInContext('S.tapped', context) }, { role: 7, place: '300' });
  assert.ok(nodes.get('notice-list').innerHTML.includes('刚点开'));
  // Another cross-device tap without coordinates (different seq, no stamp) clears C's pin.
  vm.runInContext(`{
    const nowSec = Date.now() / 1000;
    S.data.tokens[0].tap = { text: '再次查看 空地', at: nowSec, role: 7, stamp: 0, seq: 9, place: null };
    renderNotices();
  }`, context);
  assert.equal(vm.runInContext('S.tapped', context), null);
  assert.ok(!nodes.get('notice-list').innerHTML.includes('刚点开'));
  vm.runInContext(`S.notices = [];`, context);
  // 群聊: 复制群聊地址 generates a link and copies it without requiring phone push.
  assert.ok(html.includes('id="chat-web-logout"') && html.includes('>复制群聊地址</button>'));
  const chatLinkCopied = [];
  const chatLinkToasts = [];
  context.confirm = () => true;
  context.navigator = { clipboard: { writeText: async (text) => { chatLinkCopied.push(text); } } };
  context.toast = (msg, err) => { chatLinkToasts.push([msg, Boolean(err)]); };
  vm.runInContext(`act = async (action) => action === 'chat_web_logout' ? { ok: true, link: 'https://example.test/chat#k=wck_sample' } : null;`, context);
  const webLinkBtn = nodes.get('chat-web-logout');
  webLinkBtn.innerHTML = '复制群聊地址';
  const clickListener = docListeners.get('click').at(-1);
  await clickListener({ target: { closest: (sel) => (sel === '#chat-web-logout' ? webLinkBtn : null) } });
  assert.deepEqual(chatLinkCopied, ['https://example.test/chat#k=wck_sample']);
  assert.equal(webLinkBtn.innerHTML, '复制群聊地址');
  assert.equal(webLinkBtn.disabled, false);
  assert.equal(chatLinkToasts.at(-1)[1], false);
  context.navigator = { clipboard: { writeText: async () => { throw new Error('denied'); } } };
  await clickListener({ target: { closest: (sel) => (sel === '#chat-web-logout' ? webLinkBtn : null) } });
  assert.equal(chatLinkToasts.at(-1)[1], true);
  // Single active role shows inline 在线 badge without adding an extra bound-roles section;
  // multi-role keeps 在线 on its role pill without duplicating it in the card header;
  // computer rows keep full text in title attribute for single-line compact truncation.
  vm.runInContext(`
    S.accountsKey = '';
    S.data = {
      capture: { state: 'running', since: 1 },
      stats: { uploaded: 10, pending: 0, uploaded_at: 1, connections: 1 },
      phone: { running: false, waiting: false, exits: [] },
      settings: { capture_mode: 'dumpcap', dumpcap: 'dumpcap' },
      hints: [],
      tokens: [
        {
          token: 'sta_…1111', state: 'ok', role: { id: 101, label: '甲 · 某盟 · S1' },
          bound_roles: [{ id: 101, name: '甲', server: 'S1', union: '某盟', current: true, online: true }],
          retired_roles: 2,
          computers: [
            { id: 'own', label: '第一台电脑', text: '最近使用 12-24 01:40 · 示例地A', this: true, stop: false },
            { id: 12, label: '服务器托管', text: '最近使用 12-24 01:41 · 示例地B', this: false, stop: true },
          ],
          bark: { bound: false },
        },
        {
          token: 'sta_…2222', state: 'ok', role: { id: 201, label: '乙 · 某盟 · S2' },
          bound_roles: [
            { id: 201, name: '乙', server: 'S2', union: '某盟', current: true, online: true },
            { id: 202, name: '乙小号', server: '备战区', union: '', current: false, online: false },
          ],
          bark: { bound: false },
        },
        {
          token: 'sta_…3333', state: 'ok', role: { id: 301, label: '丙 · 某盟 · S3' },
          bound_roles: [{ id: 301, name: '丙', server: 'S3', union: '某盟', current: true, online: false }],
          bark: { bound: false },
        },
      ],
    };
    renderAccounts(S.data);
    renderOverview(S.data);
  `, context);
  const onlineAccHtml = nodes.get('account-list').innerHTML;
  assert.ok(onlineAccHtml.includes('<b>甲<span class="state ok">正常</span><i class="bound-now">在线</i></b>'), onlineAccHtml);
  assert.ok(onlineAccHtml.includes('<b>乙<span class="state ok">正常</span></b>'), onlineAccHtml);
  assert.ok(!onlineAccHtml.includes('<b>乙<span class="state ok">正常</span><i class="bound-now">在线</i></b>'), onlineAccHtml);
  assert.ok(onlineAccHtml.includes('<b>丙<span class="state ok">正常</span></b>'), onlineAccHtml);
  assert.ok(!onlineAccHtml.includes('<b>丙<span class="state ok">正常</span><i class="bound-now">在线</i></b>'), onlineAccHtml);
  assert.ok(onlineAccHtml.includes('<small title="最近使用 12-24 01:41 · 示例地B">最近使用 12-24 01:41 · 示例地B</small>'), onlineAccHtml);
  const onlineOvHtml = nodes.get('ov-accounts').innerHTML;
  assert.ok(onlineOvHtml.includes('<b>甲</b><i class="bound-now">在线</i>'), onlineOvHtml);
  assert.ok(onlineOvHtml.includes('<b>乙</b><i class="bound-now">在线</i>'), onlineOvHtml);
  assert.ok(onlineOvHtml.includes('<b>丙</b>') && !onlineOvHtml.includes('<b>丙</b><i class="bound-now">在线</i>'), onlineOvHtml);

  // Recommend showcase view: rich cards + live unlock progress jump (zero fetch) + cross-tier auto unlock + filter cache.
  const recFetches = [];
  const recToasts = [];
  context.toast = (msg, err) => { recToasts.push([msg, Boolean(err)]); };
  await vm.runInContext(`(async () => {
    S.page = 'recommend';
    S.personalRole = 101;
    S.recommendCache.clear();
    S.recommendProgSeq = {};
    const makeSampleShowcase = (reports, unlocked) => ({
      cards: [{ title: '示例队1', subtitle: '第 1 队', tags: [], table: { rows: [] } }],
      note: '当前同盟战报 ' + reports + '/2000 场',
      filters: [{ key: 'top', label: '出队', value: '5', options: [{ value: '5', label: '主 5 队' }] }],
      showcase: {
        mode: 'roster',
        top: 5,
        wander: false,
        summary: { team_count: 2, sum_ratio: 2.84, avg_ratio: 1.42, avg_win: 53.5, total_red: 18,
          grade: { code: 'S+', title: '银河战舰', level: 'sp' } },
        unlock: { mode: 'alliance', reports, max_reports: 2000, unlocked, top: 5, next_threshold: 2000, remaining: Math.max(0, 2000 - reports) },
        teams: [
          {
            index: 1, name: '将甲/将乙/将丙', red: 10, tier_label: '高红', ratio: 1.52, ratio_level: 'bad',
            fights: 620, fights_text: '620 场', rates: { win: 58, draw: 24, loss: 18 }, counters: ['敌甲/敌乙/敌丙'],
            lock_mode: null, lock_hint: null,
            heroes: [
              { pos: '大营', name: '将甲', country: '蜀', unit: '步', red: 5, img: 'https://example.test/h1.jpg',
                tactics: [{ name: '战法一', type: 3, type_label: '主动', img: 'https://example.test/t2.png' }] },
              { pos: '中军', name: '将乙(4星)', star: 4, country: '魏', unit: '骑', red: 4, img: 'https://example.test/h2.jpg',
                tactics: [{ name: '战法二', type: 2, type_label: '指挥', img: 'https://example.test/t1.png', progress: 40 }] },
              { pos: '前锋', name: '将丙', country: '吴', unit: '弓', red: 0, img: '',
                tactics: [{ name: '战法三', type: 1, type_label: '被动', img: '' }] },
            ],
          },
          {
            index: 2, name: '将丁/将戊/将己', red: 8, tier_label: '中红', ratio: 1.32, ratio_level: 'bad',
            fights: 410, fights_text: '410 场', rates: { win: 49, draw: 26, loss: 25 }, counters: [],
            lock_mode: unlocked >= 2 ? null : 'tactics', lock_hint: unlocked >= 2 ? null : '满 2000 场解锁战法',
            heroes: [
              { pos: '大营', name: '将丁', country: '群', unit: '骑', red: 2, img: '',
                tactics: unlocked >= 2 ? [{ name: '已解锁战法', type: 4, type_label: '追击', img: '' }] : [{ locked: true }, { locked: true }] },
            ],
          },
        ],
      },
    });
    globalThis.__recState = { reports: 1894, unlocked: 1 };
    act = async (action, payload) => {
      if (action === 'personal') {
        __recPush(payload);
        return makeSampleShowcase(globalThis.__recState.reports, globalThis.__recState.unlocked);
      }
      return null;
    };
    S.personal.recommend = { query: { top: '5' } };
    await loadPersonal('recommend');
    // Cached repeat load with same query must NOT hit server.
    await loadPersonal('recommend');
    // In-place progress update (same unlock tier) updates bar directly with zero fetch.
    syncRecommendProgress({ recommend_progress: { '101': { reports: 1940, unlocked: 1, seq: 11 } } });
  })()`, Object.assign(context, { __recPush: (p) => recFetches.push(p) }));
  assert.equal(recFetches.length, 1, 'second identical load and same-tier progress must not re-fetch');
  const scHtml1 = nodes.get('personal-recommend').innerHTML;
  assert.ok(scHtml1.includes('sc-kpi-bar') && scHtml1.includes('银河战舰') && scHtml1.includes('1940 / 2000 场'), scHtml1);
  assert.ok(scHtml1.includes('待解锁') && !scHtml1.includes('已解锁战法'), scHtml1);
  // 4-star max red hero renders exactly 4 full stars + 满红 (no 5th dim star).
  assert.ok(scHtml1.includes('将乙(4星)') && scHtml1.includes('<span class="sc-stars-gems"><span class="s-full">★</span><span class="s-full">★</span><span class="s-full">★</span><span class="s-full">★</span></span><span class="sc-stars-lbl">满红</span>'), scHtml1);
  assert.ok(!scHtml1.includes('style='), 'showcase HTML must have zero inline style attributes for strict CSP');
  // Cross-tier unlock pushes unlocked=2 -> auto silent refresh unlocks team 2 and toasts!
  await vm.runInContext(`(async () => {
    globalThis.__recState.reports = 2000; globalThis.__recState.unlocked = 2;
    syncRecommendProgress({ recommend_progress: { '101': { reports: 2000, unlocked: 2, seq: 12 } } });
    await new Promise((r) => setTimeout(r, 10));
  })()`, context);
  assert.equal(recFetches.length, 2, 'cross-tier unlock must auto-refresh');
  const scHtml2 = nodes.get('personal-recommend').innerHTML;
  assert.ok(scHtml2.includes('已解锁战法'), scHtml2);
  assert.ok(recToasts.some(([msg, err]) => !err && msg.includes('自动解锁') || msg.includes('全部解锁')));

  // Must-include hero single-select popover: renders toolbar trigger + searchable grid with zero inline styles.
  vm.runInContext(`(() => {
    const d = S.personal.recommend.data;
    d.showcase.must = {
      selected: null,
      selected_label: '',
      options: [
        { id: 100807, name: '司马懿', label: '司马懿(晋步)', country: '晋', unit: '步', red: 0, img: '' },
        { id: 100024, name: '荀彧', label: '荀彧(魏骑)', country: '魏', unit: '骑', red: 5, img: '' },
      ],
    };
    S.personal.recommend.mustOpen = true;
    S.personal.recommend.mustFilter = '';
    S.personal.recommend.key = '';
    renderPersonal('recommend');
  })()`, context);
  const mustHtml = nodes.get('personal-recommend').innerHTML;
  assert.ok(mustHtml.includes('data-must-toggle="1"') && mustHtml.includes('司马懿(晋步)') && mustHtml.includes('荀彧(魏骑)'), mustHtml);
  assert.ok(!mustHtml.includes('style='), 'must picker HTML must have zero inline style attributes');
  const filteredHtml = vm.runInContext(`renderMustHeroItems(S.personal.recommend.data.showcase.must.options, null, '司马')`, context);
  assert.ok(filteredHtml.includes('司马懿(晋步)') && !filteredHtml.includes('荀彧(魏骑)'), filteredHtml);

  // Better-top prompt bar: stays visible even alongside unlock bar, does not duplicate better_hint
  // inside unlock details or plain prefs-note, escapes HTML, guards invalid targets, and switches via personalClick.
  const betterHtmlLocked = vm.runInContext(`(() => {
    const d = S.personal.recommend.data;
    d.showcase.top = 5;
    d.showcase.unlock = { mode: 'alliance', reports: 500, max_reports: 2000, unlocked: 2, top: 5, next_threshold: 1000, remaining: 500 };
    d.showcase.better_top = 4;
    d.showcase.better_hint = '当前按主 5 队需凑满 5 队，可切换主 4 队对比 <tag>。';
    d.note = '保留 3 队，新增推荐 2 队。' + d.showcase.better_hint + '同盟战报达标后自动解锁。';
    S.personal.recommend.mustOpen = false;
    S.personal.recommend.key = '';
    renderPersonal('recommend');
    return $('personal-recommend').innerHTML;
  })()`, context);
  assert.ok(betterHtmlLocked.includes('sc-better-bar') && betterHtmlLocked.includes('sc-unlock-bar'), betterHtmlLocked);
  assert.ok(betterHtmlLocked.includes('data-pfilter="top" data-value="4"') && betterHtmlLocked.includes('切主 4 队对比'), betterHtmlLocked);
  assert.ok(betterHtmlLocked.includes('&lt;tag&gt;') && !betterHtmlLocked.includes('<tag>'), betterHtmlLocked);
  assert.equal(betterHtmlLocked.split('可切换主 4 队对比').length - 1, 1, 'better_hint must not duplicate into unlock help');
  assert.ok(!betterHtmlLocked.includes('style='), 'better-top bar HTML must have zero inline style attributes');
  const betterHtmlMixed = vm.runInContext(`(() => {
    const d = S.personal.recommend.data;
    d.showcase.unlock = null;
    d.note = '保留 3 队，新增推荐 2 队。' + d.showcase.better_hint;
    S.personal.recommend.key = '';
    renderPersonal('recommend');
    return $('personal-recommend').innerHTML;
  })()`, context);
  assert.ok(betterHtmlMixed.includes('sc-better-bar') && betterHtmlMixed.includes('prefs-note') && betterHtmlMixed.includes('保留 3 队'), betterHtmlMixed);
  assert.equal(betterHtmlMixed.split('可切换主 4 队对比').length - 1, 1, 'better_hint must not duplicate into prefs-note');
  const betterHtmlNoDup = vm.runInContext(`(() => {
    const d = S.personal.recommend.data;
    d.note = d.showcase.better_hint;
    S.personal.recommend.key = '';
    renderPersonal('recommend');
    return $('personal-recommend').innerHTML;
  })()`, context);
  assert.ok(betterHtmlNoDup.includes('sc-better-bar') && !betterHtmlNoDup.includes('prefs-note'), betterHtmlNoDup);
  const betterHtmlInvalid = vm.runInContext(`(() => {
    const d = S.personal.recommend.data;
    d.showcase.better_top = 5;
    S.personal.recommend.key = '';
    renderPersonal('recommend');
    return $('personal-recommend').innerHTML;
  })()`, context);
  assert.ok(!betterHtmlInvalid.includes('sc-better-bar'), 'better_top >= top must not render bar');
  // Simulate clicking the 1-click switch button via personalClick: updates top=4 while keeping keep/wander.
  const clickedQuery = await vm.runInContext(`(async () => {
    S.personal.recommend.query = { top: '5', keep: '1', wander: '0' };
    const fakeBtn = { type: 'button', dataset: { pfilter: 'top', value: '4' } };
    const fakeEv = { target: { closest: (sel) => (sel === '[data-pfilter]' ? fakeBtn : null) } };
    personalClick(fakeEv);
    await new Promise((r) => setTimeout(r, 10));
    return S.personal.recommend.query;
  })()`, context);
  assert.equal(clickedQuery.top, '4');
  assert.equal(clickedQuery.keep, '1');
  assert.equal(clickedQuery.wander, '0');
  const betterHtmlCleared = vm.runInContext(`(() => {
    const d = S.personal.recommend.data;
    d.showcase.better_top = null;
    d.showcase.better_hint = null;
    S.personal.recommend.key = '';
    renderPersonal('recommend');
    return $('personal-recommend').innerHTML;
  })()`, context);
  assert.ok(!betterHtmlCleared.includes('sc-better-bar'), betterHtmlCleared);

  // 3-way tool window layout helpers (16:9 / 4:3 / 9:16) in UI & Electron main geometry
  for (const [raw, want, label] of [
    ['landscape', 'landscape', '横屏 16:9'],
    ['16:9', 'landscape', '横屏 16:9'],
    ['classic43', 'classic43', '宽屏 4:3'],
    ['4:3', 'classic43', '宽屏 4:3'],
    ['43', 'classic43', '宽屏 4:3'],
    ['portrait', 'portrait', '竖屏 9:16'],
    ['9:16', 'portrait', '竖屏 9:16'],
    ['916', 'portrait', '竖屏 9:16'],
    ['invalid', 'landscape', '横屏 16:9'],
    [null, 'landscape', '横屏 16:9'],
  ]) {
    assert.equal(vm.runInContext(`normalizeCoachLayout(${JSON.stringify(raw)})`, context), want);
    assert.equal(vm.runInContext(`coachLayoutLabel(${JSON.stringify(raw)})`, context), label);
  }
  const mainSrc = fs.readFileSync(path.join(__dirname, '../electron/main.js'), 'utf8');
  const startIdx = mainSrc.indexOf('const TOOL_SPEC = {');
  const endIdx = mainSrc.indexOf('function readToolStore()');
  assert.ok(startIdx > 0 && endIdx > startIdx, 'electron/main.js tool geometry block must be extractable');
  const geomCtx = vm.createContext({
    path,
    app: { getPath: () => '/tmp' },
    toolStorePath: '',
    screen: { getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }) },
  });
  vm.runInContext(mainSrc.slice(startIdx, endIdx), geomCtx);
  const displays = [
    { name: '1080p', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
    { name: '1080p-150dpi', bounds: { x: 0, y: 0, width: 1280, height: 720 }, workArea: { x: 0, y: 0, width: 1280, height: 680 } },
    { name: '1366x768', bounds: { x: 0, y: 0, width: 1366, height: 768 }, workArea: { x: 0, y: 0, width: 1366, height: 728 } },
    { name: '1440p', bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, workArea: { x: 1920, y: 0, width: 2560, height: 1400 } },
    { name: '4k', bounds: { x: 0, y: 0, width: 3840, height: 2160 }, workArea: { x: 0, y: 0, width: 3840, height: 2110 } },
    { name: 'vertical-2nd', bounds: { x: 1920, y: 0, width: 1080, height: 1920 }, workArea: { x: 1920, y: 0, width: 1080, height: 1880 } },
  ];
  for (const disp of displays) {
    for (const [mode, wantRatio] of [['landscape', 16 / 9], ['classic43', 4 / 3], ['portrait', 9 / 16]]) {
      geomCtx.__d = disp;
      const defB = vm.runInContext(`defaultToolBounds(${JSON.stringify(mode)}, __d)`, geomCtx);
      const fsB = vm.runInContext(`toolFullscreenBounds(${JSON.stringify(mode)}, __d)`, geomCtx);
      const spec = vm.runInContext(`TOOL_SPEC[${JSON.stringify(mode)}]`, geomCtx);
      assert.ok(defB.width >= spec.min.width && defB.height >= spec.min.height, `${disp.name} ${mode} default below min`);
      assert.ok(defB.width <= disp.workArea.width + 1 && defB.height <= disp.workArea.height + 1, `${disp.name} ${mode} default exceeds workArea`);
      assert.ok(Math.abs((defB.width / defB.height) - wantRatio) < 0.015, `${disp.name} ${mode} default ratio drift: ${defB.width}x${defB.height}`);
      assert.ok(fsB.width <= disp.bounds.width && fsB.height <= disp.bounds.height, `${disp.name} ${mode} fs exceeds bounds`);
      assert.ok(fsB.x >= disp.bounds.x && fsB.y >= disp.bounds.y, `${disp.name} ${mode} fs origin out of bounds`);
      assert.ok(Math.abs((fsB.width / fsB.height) - wantRatio) < 0.015, `${disp.name} ${mode} fs ratio drift: ${fsB.width}x${fsB.height}`);
    }
  }
  assert.equal(vm.runInContext(`normalizeToolLayout('4:3')`, geomCtx), 'classic43');
  assert.equal(vm.runInContext(`normalizeToolLayout('43')`, geomCtx), 'classic43');
  assert.equal(vm.runInContext(`normalizeToolLayout('9:16')`, geomCtx), 'portrait');
  assert.equal(vm.runInContext(`normalizeToolLayout('unknown')`, geomCtx), 'landscape');

  // 4:3 live dock config helpers: normalize, tag split, fallback & caps
  assert.deepEqual(
    JSON.parse(vm.runInContext(`JSON.stringify(lcParseDockTags('全服真实战报，按红度共存 / 现场测 / 第四项'))`, context)),
    ['全服真实战报', '按红度共存', '现场测'],
  );
  assert.deepEqual(
    JSON.parse(vm.runInContext(`JSON.stringify(lcParseDockTags(''))`, context)),
    [],
  );
  const normDock = JSON.parse(vm.runInContext(`JSON.stringify(lcNormalizeDock({
    title: '  实战演示·配将照常排  ',
    tags: [],
    theme: 'bad_theme',
    notice: '正在打城',
    steps: ['步骤一', '', '步骤三'],
    presets: Array.from({ length: 8 }, (_, i) => ({ id: 'id' + i, name: '预设' + i, title: 'T' + i, theme: 'jade' })),
  }))`, context));
  assert.equal(normDock.title, '实战演示·配将照常排');
  assert.deepEqual(normDock.tags, []);
  assert.equal(normDock.theme, 'gold');
  assert.equal(normDock.notice, '正在打城');
  assert.deepEqual(normDock.steps, ['步骤一', '加好友备注抖音名', '步骤三']);
  assert.equal(normDock.presets.length, 6);

  // Silent update is hidden from banners/about; chat mention push hides when notices are disabled
  const silentHidden = vm.runInContext(`(() => {
    const d = {
      app_version: '1.40.27',
      site: '',
      tokens: [{ state: 'ok', approved: true, role: { id: 1, label: '甲 · 盟 · 100区' }, features: { notices: false } }],
      capture: { state: 'running', connections: 1 },
      notices_enabled: false,
      settings: {},
      update: { version: '1.40.28', state: 'ready', notes: '', silent: true },
      chat: { state: 'online', name: '路人甲', using: 0, mention_push: false, phone: false, messages: [] },
    };
    S.data = d;
    S.page = 'about';
    render();
    const aboutText = $('update-state').textContent;
    const bannerHtml = $('banners').innerHTML;
    S.page = 'chat';
    renderChat(d);
    const mentionHidden = $('chat-mention-tip').classList.contains('hidden');
    const optsHidden = $('chat-opts').hidden;
    return { aboutText, hasUpdateBanner: bannerHtml.includes('1.40.28'), mentionHidden, optsHidden };
  })()`, context);
  assert.equal(silentHidden.aboutText, '');
  assert.equal(silentHidden.hasUpdateBanner, false);
  assert.equal(silentHidden.mentionHidden, true);
  assert.equal(silentHidden.optsHidden, false);

  console.log('UI startup and refresh regression checks passed');
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
