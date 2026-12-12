'use strict';
// The window's page: shows /api/state, does everything through /api/action.

const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h5v-6h4v6h5V9.5"/>',
  bell: '<path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  pulse: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  play: '<path d="M8 5v14l11-7z"/>',
  check: '<path d="M5 12.5 10 17 19 7"/>',
  cross: '<path d="M6 6l12 12M18 6 6 18"/>',
  alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.5"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  wave: '<path d="M2 12c2-4 4-4 6 0s4 4 6 0 4-4 6 0"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  question: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5V14M12 17v.5"/>',
  shield: '<path d="M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  swords: '<path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="M13 19l6-6M16 16l4 4M19 21l2-2"/><path d="M9.5 6.5 6 3"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h10"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.5"/><path d="m21 15-5-5L5 19"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg>`;
const $ = (id) => document.getElementById(id);
// The notices alone, in the small window kept above the game (electron/main.js): the main window
// still rings, counts what was seen and keeps the settings.
const MINI = /[?&]mini=1(&|$)/.test(location.search || '');
if (MINI) document.body?.classList.add('mini');
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// The page's own settings (the sound, banners closed, the list cleared, …) are kept by the program:
// the page's storage starts empty at each start, the program listening on another port.
const saved = (() => {
  try {
    const request = new XMLHttpRequest();
    request.open('GET', '/api/ui', false);  // before anything reads them
    request.send();
    return request.status === 200 ? JSON.parse(request.responseText) || {} : {};
  } catch { return {}; }
})();
const store = {
  get(key, fallback) { return Object.prototype.hasOwnProperty.call(saved, key) ? saved[key] : fallback; },
  set(key, value) {
    if (JSON.stringify(saved[key]) === JSON.stringify(value)) return;
    saved[key] = value;
    fetch('/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set_ui', key, value }) }).catch(() => {});
  },
};

// 设置 › 外观: the light colours (app.css) or the dark ones the window had before (classic.css); only the colours change.
function setTheme(theme) {
  const sheet = theme === 'classic' ? '/ui/classic.css' : '/ui/app.css';
  if ($('style').getAttribute('href') !== sheet) $('style').setAttribute('href', sheet);
  document.querySelectorAll('#set-theme input').forEach((input) => {
    input.checked = input.value === (theme === 'classic' ? 'classic' : 'light');
    input.closest('.option').classList.toggle('active', input.checked);
  });
}
setTheme(store.get('theme', 'light'));

const PAGES = {
  overview: ['概览', '运行状态与快捷入口'],
  notices: ['通知', '点开地块和收到敌袭时自动弹出阵容与推荐'],
  chat: ['群聊', '大家都在这里交流，有问题随时问'],
  players: ['查询', '搜玩家名字，看他的主城坐标和主力队伍'],
  recommend: ['推荐', ''],
  prefs: ['提醒设置', '自定义要收哪些通知和手机推送'],
  phone: ['手机', '配置推送软件与连接软件，用手机玩游戏并收通知'],
  accounts: ['账号', '管理你的游戏账号'],
  settings: ['设置', '外观、运行方式与网络组件'],
  diagnostics: ['诊断', '检查运行环境，查看运行日志'],
  about: ['关于', ''],
};
const ACCOUNT_STATES = {
  ok: ['正常', 'ok'], pending: ['等待确认', 'warn'], no_role: ['还没登录过游戏', 'warn'],
  problem: ['数据没有上传', 'err'],
  invalid: ['Token 无效', 'err'], offline: ['连不上服务器', ''], checking: ['检查中', ''],
};
// What the server says an invited account waits for comes first (a public domain's account is
// approved by its first login, nobody approves it).
const accountState = (a) => (a.state === 'pending' && a.pending
  ? [a.pending.label || '等待核验', 'warn'] : ACCOUNT_STATES[a.state] || ['', '']);
const isNeedLogin = (a) => a.state === 'no_role' || (a.state === 'pending' && a.pending?.label === '还没登录游戏');
const accountDisplay = (a) => (a.role ? roleName(a.role.label) : (a.name && a.name !== '邀请加入' ? a.name : a.token));
function expireCountdownText(expiresAt) {
  const left = Math.max(0, Math.floor(expiresAt - Date.now() / 1000));
  if (left <= 0) return '即将自动失效，失效后即可在此删除';
  const h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60);
  const dur = h > 0 ? `${h} 小时${m ? ` ${m} 分钟` : ''}` : m > 0 ? `${m} 分钟` : '不到 1 分钟';
  return `未登录游戏将在 ${dur} 后自动失效，倒计时结束后即可删除`;
}
const LOGIN_STEPS = '直接登录游戏即可（如果已在游戏里，彻底退出重登一次）';

const S = {
  data: null, tapped: null, nextFlip: Infinity, page: 'notices', filter: 'all', notices: [], logs: [], n: 0, l: 0,
  hiddenBefore: store.get('hiddenBefore', 0), dismissed: new Set(store.get('dismissed', [])),
  closeAt: {},  // banners closing by themselves: when (banner)
  seenNotices: store.get('seenNotices', 0), loaded: false, accountsKey: '', prefsKey: '', busy: new Set(),
  // The server's pages (玩家信息), as it gave them: {query, data, error, loading, key} each.
  personal: { players: { query: {} }, recommend: { query: {} } },
  personalRole: store.get('personalRole', null),
  // The server's phone page for the chosen account: {data, error, loading, role, key}.
  phone: {},
  phoneOs: store.get('phoneOs', null),  // the phone page's iPhone / Android
  phoneStep: store.get('phoneStep', {}),  // its step per phone
  phoneSeen: null,  // what the relays saw of the phone: {role, status}
  // 群聊: the messages this page has (the newest when it opened, older ones as asked), the program's
  // cursor, whether older ones are kept, and the newest one read (the badge counts those after it);
  // each account's messages are apart, so all of it starts again when the chat's account changes.
  chat: { account: '', messages: [], c: 0, more: false, loading: false, seen: 0, key: '', bottom: true, gone: new Set() },
  openRows: new Set(),  // the notice rows opened to their lineups (noticeTable)
  clock: 0,  // how far the game's clock is ahead of this computer's (gameNow)
};
const PERSONAL = new Set(['players', 'recommend']);
// 查询 before anything was asked (2026-11-14 user: opening the page asks the server nothing): the box and
// the export buttons as the server last gave them, these until it has. 推荐 has neither and is read when opened.
const PERSONAL_SEARCH = { key: 'name', placeholder: '输入玩家名字，可以只输一部分' };
const PERSONAL_EXPORTS = [{ kind: 'players', label: '导出玩家信息' }, { kind: 'attendance', label: '导出考勤表' }];
const PERSONAL_EMPTY = '输入玩家名字查他的信息和队伍（我方、敌方都能查）。';
// Whether the page has something asked (a name typed): only then is the server read.
const personalAsked = (view) => view === S.personal.recommend || Boolean(String(view.query?.name ?? '').trim());
// The game's time, epoch seconds: the server's times (an army's landing, a notice's expiry) go by
// it. This computer's clock as the game's time sync set it (the program's clock.offset), which may
// be off by itself (2026-11-11 players: countdowns not right).
const gameNow = () => Date.now() / 1000 + S.clock;

// ---------------------------------------------------------------- server

async function act(action, extra = {}, { quiet = false } = {}) {
  try {
    const response = await fetch('/api/action', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...extra }),
    });
    const value = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`);
    return value.result;
  } catch (error) {
    if (!quiet) toast(error.message || String(error), true);
    throw error;
  } finally {
    schedule();
  }
}

let timer = null;
function schedule() {
  if (!timer) timer = setTimeout(() => { timer = null; refresh(); }, 60);
}

let refreshing = false;
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const response = await fetch(`/api/state?n=${S.n}&l=${S.l}&c=${S.chat.c}`);
    if (!response.ok) throw new Error(response.status);
    const data = await response.json();
    S.clock = data.clock?.offset || 0;
    for (const notice of data.notices) {
      if (!live(notice)) continue;
      S.notices.push(notice);
      if (notice.tapped) S.tapped = { role: notice.role, place: notice.tapped };
      if (S.loaded) announce(notice);
    }
    S.notices = S.notices.filter(live);
    if (S.notices.length > 500) S.notices.splice(0, S.notices.length - 500);
    if (data.notices.length) S.n = data.notices[data.notices.length - 1].seq;
    if (data.logs.length) { S.logs.push(...data.logs); S.l = data.logs[data.logs.length - 1].seq; appendLogs(data.logs); }
    if (S.logs.length > 1000) S.logs.splice(0, S.logs.length - 1000);
    takeChat(data.chat);
    S.data = data;
    S.loaded = true;
    render();
  } catch {
    /* the events stream reports a program that is gone */
  } finally {
    refreshing = false;
  }
}

// Which page this is, so the program knows when it closes (and ends unless kept running).
const PAGE = Math.random().toString(36).slice(2) + Date.now().toString(36);
window.addEventListener('pagehide', () => {
  navigator.sendBeacon('/api/action', new Blob([JSON.stringify({ action: 'closing', page: PAGE })], { type: 'application/json' }));
});

function connect() {
  const events = new EventSource('/api/events?page=' + PAGE);
  let failures = 0;
  events.addEventListener('change', () => { failures = 0; $('gone').classList.add('hidden'); schedule(); });
  events.onerror = () => {
    failures += 1;
    if (failures >= 3) $('gone').classList.remove('hidden');
  };
  setInterval(refresh, 1000);  // times shown ("3 分钟前") and stats move without events
}

// ---------------------------------------------------------------- helpers

function ago(seconds) {
  if (!seconds) return '-';
  const delta = Math.max(0, Date.now() / 1000 - seconds);
  if (delta < 10) return '刚刚';
  if (delta < 60) return `${Math.floor(delta)} 秒前`;
  if (delta < 3600) return `${Math.floor(delta / 60)} 分钟前`;
  if (delta < 86400) return `${Math.floor(delta / 3600)} 小时前`;
  return `${Math.floor(delta / 86400)} 天前`;
}
// A count as it fits the top bar: 128,456 up to 99,999, then 12.8万 (2026-11-07 user: room for big ones).
function count(n) {
  if (n == null) return '-';
  return n < 100000 ? n.toLocaleString() : `${(n / 10000).toFixed(n < 1000000 ? 1 : 0).replace(/\.0$/, '')}万`;
}
function clock(seconds, withDate = false) {
  const date = new Date(seconds * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return withDate ? `${date.getMonth() + 1}月${date.getDate()}日 ${time}` : time;
}
function duration(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h} 小时 ${m} 分` : m ? `${m} 分钟` : `${s} 秒`;
}
const roleName = (label) => String(label || '').split(' · ')[0];
function toast(text, error = false) {
  const node = document.createElement('div');
  node.className = 'toast' + (error ? ' error' : '');
  node.textContent = text;
  $('toasts').append(node);
  setTimeout(() => node.remove(), error ? 6000 : 3000);
}
function setBusy(button, busy, label) {
  if (!button) return;
  if (busy) { button.dataset.label = button.innerHTML; button.innerHTML = `<span class="spin"></span>${esc(label || '')}`; }
  else if (button.dataset.label) button.innerHTML = button.dataset.label;
  button.disabled = busy;
}
async function withBusy(button, label, work) {
  setBusy(button, true, label);
  try { return await work(); } finally { setBusy(button, false); }
}

// ---------------------------------------------------------------- alarms

let audio = null;
function beep() {
  try {
    audio = audio || new AudioContext();
    const now = audio.currentTime;
    for (const [at, freq] of [[0, 880], [0.22, 660], [0.44, 880]]) {
      const osc = audio.createOscillator(), gain = audio.createGain();
      osc.frequency.value = freq; osc.type = 'sine';
      gain.gain.setValueAtTime(0.0001, now + at);
      gain.gain.exponentialRampToValueAtTime(0.25, now + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.2);
      osc.connect(gain).connect(audio.destination);
      osc.start(now + at); osc.stop(now + at + 0.21);
    }
  } catch { /* no audio */ }
}
// A notice is shown until the time the server gave it (`expires`, epoch seconds), then cleared.
function live(notice) {
  return typeof notice.expires !== 'number' || notice.expires > gameNow();
}
setInterval(() => {
  const before = S.notices.length;
  S.notices = S.notices.filter(live);
  if (S.notices.length !== before) render();
}, 15000);
function announce(notice) {
  if (MINI) return;
  if (notice.level !== 'alarm' || notice.hidden) return;
  if (store.get('sound', true)) beep();
}

// ---------------------------------------------------------------- rendering

function noticesEnabled(d = S.data) {
  return d ? d.notices_enabled !== false : true;
}

function defaultPage(d = S.data) {
  if (noticesEnabled(d)) return 'notices';
  return personalRoleChoice() ? 'recommend' : 'overview';
}

function render() {
  const d = S.data;
  if (!d) return;
  if (MINI && !noticesEnabled(d)) {
    $('notice-list').innerHTML = `<div class="card empty">${esc(d.notice_banner || '当前暂未开启通知')}</div>`;
    if (typeof window.close === 'function') window.close();
    return;
  }
  if (!MINI && !noticesEnabled(d) && (S.page === 'notices' || S.page === 'prefs' || S.page === 'phone')) {
    return show(defaultPage(d));
  }
  renderChrome(d);
  renderBanners(d);
  renderOverview(d);
  if (S.page === 'notices') renderNotices();
  renderAccounts(d);
  renderPrefs(d);
  if (PERSONAL.has(S.page)) {
    // Opened before the accounts were known, or its selected role changed: read it now.
    const view = S.personal[S.page], choice = personalRoleChoice();
    if (choice && personalAsked(view) && !view.loading && !view.error && view.role !== choice.roleId) loadPersonal(S.page);
    else renderPersonal(S.page);
  }
  if (S.page === 'phone') renderPhone(d);
  if (S.page === 'chat') renderChat(d);
  renderSettings(d);
  renderChecks(d);
  $('about-version').textContent = d.app_version;
  $('site-link').classList.toggle('hidden', !d.site);
  if (d.site) $('site-link').href = d.site;
  $('update-state').textContent = d.update ? UPDATE_STATE[d.update.state](d.update.version) : '';
}

function captureView(d) {
  const c = d.capture;
  if (!d.tokens.length) return { cls: 'idle', icon: 'user', title: '还没有添加账号', desc: '点“一键加入”，再登录游戏就能用。', dot: '', side: '未开始' };
  switch (c.state) {
    case 'running': if (d.phone?.blind) return { cls: 'wait', icon: 'alert', title: '手机的游戏数据没有抓到', desc: '手机正在经这台电脑玩游戏，但电脑没抓到数据，战报不会上传。点“重新抓包”试试；开着 VPN 或代理的话先关掉。', dot: 'wait', side: '没抓到数据' };
      if (c.lost) return { cls: 'wait', icon: 'alert', title: '换网络后没抓到游戏数据', desc: '电脑刚换了网络，之后没再抓到游戏数据，通知和战报都会中断。还在玩的话点“重新抓包”；没在玩可以不管，这条提示过几分钟会消失。', dot: 'wait', side: '没抓到数据' };
      return { cls: '', icon: 'wave', title: '正在上报', desc: `已运行 ${duration(Date.now() / 1000 - c.since)}。正常玩游戏就行，窗口可以直接最小化。`, dot: 'run', side: '上报中' };
    case 'starting': return { cls: 'wait', icon: 'clock', title: '正在启动…',
      desc: c.backend === 'pktmon' && !c.reusing ? '正在启动 Windows 内置抓包… 如果系统弹出权限提示，请点“是”。' : '正在启动网络组件。',
      dot: 'wait', side: '启动中' };
    case 'stopping': return { cls: 'wait', icon: 'clock', title: '正在停止…', desc: '正在把没上传完的数据保存好。', dot: 'wait', side: '停止中' };
    case 'error': return { cls: 'err', icon: 'alert', title: '上报已停止', desc: c.hint || c.error || '', dot: 'err', side: '出错' };
    default: return { cls: 'idle', icon: 'pause', title: '上报没有运行', desc: '点“开始上报”启动。没有运行时游戏数据不会上传。', dot: '', side: '未运行' };
  }
}

function renderChrome(d) {
  const view = captureView(d);
  $('side-dot').className = 'dot ' + view.dot;
  $('side-state').textContent = view.side;
  $('side-detail').textContent = `版本 ${d.app_version}`;
  const s = d.stats;
  $('m-uploaded').textContent = count(s.uploaded);
  $('m-pending').textContent = count(s.pending);
  $('m-last').textContent = s.uploaded_at ? ago(s.uploaded_at) : '-';
  $('m-last-at').title = s.uploaded_at ? '最近一次上传战报 ' + clock(s.uploaded_at) : (d.capture.state === 'running' ? '游戏里打开战报后上传' : '还没有上传战报');
  $('m-conn').textContent = s.connections;
  const messages = (d.relogin?.messages || []).join('\n');
  const detail = $('relogin-detail'), short = $('m-relogin');
  if (detail.textContent !== messages) detail.textContent = messages;
  short.textContent = d.relogin?.short || '';
  short.title = messages;
  detail.hidden = short.hidden = !messages;
  const noticesOn = noticesEnabled(d);
  $('nav-notices')?.classList.toggle('hidden', !noticesOn);
  $('nav-prefs')?.classList.toggle('hidden', !noticesOn);
  $('nav-phone')?.classList.toggle('hidden', !noticesOn);
  $('ov-notices-card')?.classList.toggle('hidden', !noticesOn);
  $('open-mini')?.classList.toggle('hidden', MINI || !window.warroomWindow || !noticesOn);
  const unseen = noticesOn ? S.notices.filter((n) => n.seq > S.seenNotices && !n.hidden).length : 0;
  $('badge-notices').textContent = !noticesOn || S.page === 'notices' || !unseen ? '' : unseen > 99 ? '99+' : unseen;
  const unread = S.chat.messages.filter((m) => !m.mine && m.seq > S.chat.seen).length;
  $('badge-chat').textContent = S.page === 'chat' || !unread ? '' : unread > 99 ? '99+' : unread;
  const problems = d.tokens.filter((a) => a.state === 'invalid' || a.state === 'problem').length;
  $('badge-accounts').textContent = problems || '';
  document.title = MINI ? '通知 · 置顶' : d.capture.state === 'error' || problems ? '工作台 · 需要处理' : '工作台';
}

// A banner with an id can be closed: a button that says so, the × alone was too small to be seen
// (2026-11-07 user). `closes`: it closes by itself at S.closeAt[closes] (ms), counting down on the button.
function banner(kind, iconName, text, actions = '', id = '', closes = '') {
  const left = closes ? `<span class="left" data-closes="${esc(closes)}"></span>` : '';
  return `<div class="banner ${kind}"${id ? ` data-id="${esc(id)}"` : ''}><i>${icon(iconName)}</i><div class="text">${text}</div>${actions}${id ? `<button class="btn close" data-dismiss="1">${icon('cross')}关闭${left}</button>` : ''}</div>`;
}
function tickBanners() {
  for (const el of document.querySelectorAll('#banners [data-closes]')) {
    const name = el.dataset.closes;
    // Not while the mouse is on it: someone reading the notes.
    if (el.closest('.banner').matches(':hover')) S.closeAt[name] = Math.max(S.closeAt[name], Date.now() + 5000);
    const left = Math.ceil((S.closeAt[name] - Date.now()) / 1000);
    if (left <= 0) { closeBanner(el.closest('.banner').dataset.id); return; }
    el.textContent = `（${left} 秒）`;
  }
  for (const el of document.querySelectorAll('#banners [data-restart-at]')) {
    const left = Math.max(0, Math.ceil(Number(el.dataset.restartAt) - Date.now() / 1000));
    el.textContent = left;
  }
  for (const el of document.querySelectorAll('[data-expire-at]')) {
    const text = expireCountdownText(Number(el.dataset.expireAt));
    if (el.textContent !== text) el.textContent = text;
  }
}
function closeBanner(id) {
  S.dismissed.add(id);
  store.set('dismissed', [...S.dismissed].slice(-50));
  render();
}
setInterval(tickBanners, 1000);
// The notes of the version just updated to stay this long, then close by themselves (2026-11-07 user).
const UPDATED_SHOWN = 30;

function renderBanners(d) {
  const parts = [];
  const invalid = d.tokens.filter((a) => a.state === 'invalid');
  if (invalid.length) {
    parts.push(banner('error', 'alert', `<b>${invalid.length === d.tokens.length ? 'Token 无效' : `有 ${invalid.length} 个 Token 无效`}</b>：${esc(invalid.map((a) => a.token).join('、'))} 已失效，这些账号的数据不会上传。请到“账号”页删除后，重新点“一键加入”。`,
      S.page === 'accounts' ? '' : '<button class="btn danger" data-goto="accounts">去处理</button>'));
  }
  const asking = d.tokens.filter((a) => a.confirm);
  if (asking.length) {
    parts.push(banner('warn', 'user', `<b>${esc(asking[0].confirm.title)}</b>：${esc(asking.map((a) => a.role ? roleName(a.role.label) : a.name || a.token).join('、'))}。到“账号”页回答是不是你本人。`,
      '<button class="btn primary" data-goto="accounts">去回答</button>'));
  }
  const hasOk = d.tokens.some((a) => a.state === 'ok');
  const waiting = d.tokens.filter((a) => ['pending', 'no_role', 'problem'].includes(a.state));
  const needLoginOnly = waiting.length > 0 && waiting.every(isNeedLogin);
  const captureBlocked = d.capture.state === 'error' || d.capture.state === 'starting';
  if (needLoginOnly && !hasOk) {
    if (!captureBlocked && (S.page !== 'notices' || S.notices.some((n) => n.seq > S.hiddenBefore && !n.hidden))) {
      parts.push(banner('info', 'play',
        '<b>账号已就绪</b>：直接登录一次游戏就能开始用（已在游戏里请重登一次）。',
        S.page === 'accounts' ? '' : '<button class="btn primary" data-goto="accounts">查看状态</button>'));
    }
  } else if (!needLoginOnly && waiting.length) {
    parts.push(banner(waiting.some((a) => a.state === 'problem') ? 'error' : 'warn', 'user',
      `<b>账号还不能收通知</b>：${waiting.map((a) => `${esc(accountDisplay(a))} ${esc(accountState(a)[0])}`).join('；')}`,
      S.page === 'accounts' ? '' : '<button class="btn primary" data-goto="accounts">去看看</button>'));
  }
  if (!d.tokens.length && S.page !== 'notices') {
    parts.push(banner('info', 'user', '点一下「一键加入」，再登录游戏就能开始用。',
      '<button class="btn primary" data-action="join_public">一键加入</button>'));
  }
  // On the overview the status card says it already.
  if (d.capture.state === 'error' && S.page !== 'overview' && !(invalid.length && invalid.length === d.tokens.length)) {
    const needWireshark = (d.capture.error || '').includes('dumpcap not found');
    parts.push(banner('error', 'alert', `<b>上报已停止</b>：${esc(d.capture.hint || d.capture.error)}`,
      needWireshark ? '<button class="btn danger" data-goto="settings">去设置</button>' : '<button class="btn danger" data-action="start">重试</button>'));
  }
  if (d.settings?.in_temp_dir) {
    parts.push(banner('warn', 'alert', '<b>检测到程序正在压缩包临时目录中运行</b>：关闭压缩软件后文件会被清理，可能导致窗口打不开且开机启动无效。请先把整个压缩包解压到固定文件夹（如 D:\\率土战局）后再运行。'));
  } else if (d.settings?.window_missing) {
    parts.push(banner('warn', 'alert', '<b>内置窗口缺少必要文件</b>：已自动改用浏览器打开，上报和通知不受影响。如需恢复独立窗口，请重新完整解压安装包，并将解压目录加入杀毒软件白名单。'));
  }
  if (!noticesEnabled(d) && d.notice_banner && !S.dismissed.has('notice-disabled')) {
    parts.push(banner('info', 'info', esc(d.notice_banner), '', 'notice-disabled'));
  }
  for (const hint of d.hints) {
    if (!S.dismissed.has(hint.id)) parts.push(banner('warn', 'info', esc(hint.text), '', hint.id));
  }
  if (d.update) parts.push(updateBanner(d.update, d));
  else if (d.load_failed) parts.push(banner('warn', 'info', `下载的新版本 <b>${esc(d.load_failed)}</b> 在这台电脑上没能启动，现在用的还是 ${esc(d.app_version)}。请下载完整安装包，解压后替换原来的程序文件夹。`));
  // The first start of a new version: what it brought, until the player closes it.
  const updatedId = d.updated ? 'updated-' + d.updated.version : '';
  if (d.updated && !S.dismissed.has(updatedId)) {
    S.closeAt.notes = S.closeAt.notes || Date.now() + UPDATED_SHOWN * 1000;
    parts.push(banner('info', 'check', `<b>已更新到 ${esc(d.updated.version)}</b>${releaseNotes(d.updated.notes, true)}`, '', updatedId, 'notes'));
  }
  const html = parts.join('');
  if ($('banners').dataset.html !== html) { $('banners').innerHTML = html; $('banners').dataset.html = html; tickBanners(); }
}

const UPDATE_STATE = {
  available: (v) => `有新版本 ${v}`,
  downloading: (v) => `正在下载新版本 ${v}…`,
  ready: (v) => `新版本 ${v} 已下载，重启程序后生效`,
  failed: (v) => `新版本 ${v} 自动下载失败`,
};

// A release's notes, as it wrote them (the server's text), folded unless `open`.
function releaseNotes(notes, open = false) {
  if (!notes) return '';
  return `<details class="release-notes"${open ? ' open' : ''}><summary>这次更新了什么</summary><div class="notes-body">${esc(notes)}</div></details>`;
}

function updateBanner(u, d = {}) {
  const v = `<b>${esc(u.version)}</b>`;
  const notes = releaseNotes(u.notes);
  const download = `<a class="btn" href="${esc(u.url)}" target="_blank" rel="noopener">下载</a>`;
  switch (u.state) {
    case 'downloading': return banner('info', 'clock', `正在下载新版本 ${v}…${notes}`);
    case 'ready':
      if (u.auto_restart_at) {
        return banner('info', 'info',
          `新版本 ${v} 已下载，将在 <b data-restart-at="${Math.floor(u.auto_restart_at)}"></b> 秒后自动重启以生效。${notes}`,
          '<button class="btn primary" data-action="restart_for_update">立即重启</button><button class="btn ghost" data-action="defer_update">稍后</button>');
      }
      return banner('info', 'info', `新版本 ${v} 已下载，重启程序后生效。${notes}`, '<button class="btn primary" data-action="restart_for_update">立即重启</button>');
    case 'failed': return banner('warn', 'info', `新版本 ${v} 自动下载失败（${esc(u.error || '')}），稍后会再试，也可以下载完整安装包。${notes}`, download);
    default:
      if (d.load_failed === u.version) return banner('warn', 'info', `新版本 ${v} 已下载，但在这台电脑上没能启动，现在用的还是 ${esc(d.app_version)}。请下载完整安装包，解压后替换原来的程序文件夹。${notes}`, download);
      return banner('info', 'info', `发现新版本 ${v}，请下载完整安装包，解压后替换原来的程序文件夹。${notes}`, download);
  }
}

function renderOverview(d) {
  const view = captureView(d);
  $('hero').className = 'hero ' + view.cls;
  $('hero-icon').innerHTML = icon(view.icon);
  $('hero-title').textContent = view.title;
  $('hero-desc').textContent = view.desc;
  const errText = d.capture.error || '';
  const actions = view.cls === 'err' && errText.includes('dumpcap not found')
    ? '<button class="btn primary" data-action="open_installer">安装 Wireshark</button><button class="btn" data-goto="settings">手动选择 dumpcap</button>'
    : view.cls === 'err' && errText.includes('pktmon')
    ? '<button class="btn primary" data-action="start">重试（允许权限）</button><button class="btn" data-action="open_installer">或安装 Wireshark</button>'
    : view.cls === 'err'
    ? '<button class="btn primary" data-action="start">重试</button>'
    : !d.tokens.length ? '<button class="btn primary" data-action="join_public">一键加入</button><button class="btn ghost" data-goto="accounts">手动输入</button>'
    : view.cls === 'wait' && d.capture.state === 'running' ? '<button class="btn primary" data-action="restart_capture">重新抓包</button>'
    : view.cls === 'idle' ? '<button class="btn primary" data-action="start">开始上报</button>' : '';
  if ($('hero-actions').dataset.html !== actions) { $('hero-actions').innerHTML = actions; $('hero-actions').dataset.html = actions; }
  // What the top bar's figures are, said in words (2026-11-07 user: nobody finds the hover tips).
  const st = d.stats, running = d.capture.state === 'running';
  const tile = (label, value, note, cls = '') => `<div class="ov-stat${cls}"><span>${label}</span><b>${esc(value)}</b><small>${esc(note)}</small></div>`;
  const stats = [
    // Battle reports, not rows (2026-11-13 user); 已上传 counts every launch on this computer.
    tile('已上传战报', st.uploaded.toLocaleString(), '这台电脑累计上传的战报'),
    tile('待上传战报', st.pending == null ? '-' : st.pending.toLocaleString(), st.pending ? '网络断了先存在本机，连上后补传' : '没有积压，都传上去了', st.pending ? ' warn' : ''),
    tile('最近上传战报', st.uploaded_at ? ago(st.uploaded_at) : '-', st.uploaded_at ? clock(st.uploaded_at) : running ? '游戏里打开战报后上传' : '还没有上传'),
    tile('游戏连接', String(st.connections), st.connections ? '最近 5 分钟看到的游戏连接' : '最近 5 分钟没看到：没在玩时正常'),
  ].join('');
  if ($('ov-stats').dataset.html !== stats) { $('ov-stats').innerHTML = stats; $('ov-stats').dataset.html = stats; }
  // The accounts with their push binding, and the phone through this computer (2026-11-07 user:
  // the push's state is here, not on 账号).
  const noticesOn = noticesEnabled(d);
  const phone = d.phone || { exits: [] };
  const { pipes, problems } = phoneForwarding(phone.exits);
  const rows = d.tokens.map((a) => {
    const [label, cls] = accountState(a);
    const acctNoticesOn = noticesOn && !(a.features && a.features.notices === false);
    const b = acctNoticesOn && a.state !== 'invalid' && a.bark && !a.bark.disabled ? a.bark : null;
    const jump = a.role ? ` data-goto-role="${esc(a.role.id)}" data-goto-step="0"` : '';
    const push = !b ? '' : !b.bound ? `<span class="push warn">手机推送未绑定</span><button class="link" data-goto="phone"${jump}>去绑定</button>`
      : b.error ? `<span class="push err" title="${esc(b.error)}">推送失败：${esc(b.error)}</span><button class="link" data-goto="phone"${jump}>去看看</button>`
      : `<span class="push ok">推送到${b.kind === 'ntfy' ? '安卓' : ' iPhone'}</span>`;
    const muted = acctNoticesOn && a.state !== 'invalid' && a.local_notify === false ? '<span class="push">本机已静默</span>' : '';
    const sub = [push, muted].filter(Boolean).join('');
    const labelName = a.role ? roleName(a.role.label) : (a.name && a.name !== '邀请加入' ? a.name : '新账号（待登录游戏）');
    return `<div class="mini ov-account"><div class="main-text"><b>${esc(labelName)}</b>${sub ? `<div class="sub-line">${sub}</div>` : ''}</div><span class="state ${cls}">${label}</span></div>`;
  });
  if (noticesOn && d.tokens.length && phone.running && !phone.waiting && !phone.enroll) {
    const [text, cls] = pipes ? [`手机正在经这台电脑玩：${pipes} 条游戏连接`, 'ok'] : problems.length ? [problems[0], 'warn'] : ['没有手机经这台电脑玩', ''];
    rows.push(`<div class="mini ov-account"><div class="main-text"><b>手机</b><div class="sub-line"><span class="push ${cls}">${esc(text)}</span></div></div><button class="btn ghost small" data-goto="phone">设置</button></div>`);
  }
  const accounts = rows.join('') || '<div class="empty">还没有账号</div>';
  if ($('ov-accounts').dataset.html !== accounts) { $('ov-accounts').innerHTML = accounts; $('ov-accounts').dataset.html = accounts; }

  const gone = withdrawnArmies();
  const recent = latestOfPlaces(S.notices.filter((n) => n.seq > S.hiddenBefore && !n.hidden && !withdrawnAll(n, gone)))
    .filter((n) => !landedAll(n, gone)).slice(-6).reverse();
  $('ov-notices').innerHTML = recent.length ? recent.map((n) => `<div class="mini"><span class="tag ${esc(n.level)}">${esc(n.tag || '通知')}</span><span class="main-text">${esc(n.title)}</span><span class="time">${clock(n.time)}</span></div>`).join('')
    : '<div class="empty">还没有通知。登录游戏并上报后，敌袭等通知会显示在这里。</div>';
}

// Enemy armies come as a small table (`view.blocks`, the server's: text and tables in order), a row an
// army. Each row stays on one line within the notice: columns share the width as the server says
// (`widths`, so the tables of all notices line up) or else by their longest text, and a cell too
// long for its column ends in … with the whole text on hover. The table's `key` column (the
// enemy lineup) stands out. Its `countdown` column (when each army lands, the server's epoch
// seconds in `at`, `draw` for one that attacks again then) counts down in the row, and a row
// whose army landed goes (2026-10-14 user: what is left is what is still to come, even when the
// player taps no other place); a table whose rows all went goes with the lines before it (its
// group's name, where its armies went). A row whose army a recall named (`armies`, the server's, a
// row's army id; `gone`, withdrawnArmies) goes too (2026-10-16 user). Any other notice is its text.
function rowsLeft(t, gone = new Set()) {
  const at = t.countdown && Array.isArray(t.countdown.at) ? t.countdown.at : [];
  const armies = Array.isArray(t.armies) ? t.armies : [];
  return ((t && t.rows) || []).map((row, r) => [row, r])
    .filter(([, r]) => !(typeof at[r] === 'number' && at[r] <= gameNow()) && !gone.has(armies[r]));
}
const MINI_LEAVES_OUT = new Set(['来源', '最近兵力']);
const textWidth = (value) => [...String(value)].reduce((n, ch) => n + (ch.charCodeAt(0) > 0xff ? 2 : 1), 0);
// A row with `details` (the server's lines of the army's lineup, a hero a line) opens under itself
// when clicked, and again closes (2026-11-08 players: the whole lineup by hand, the table one line
// an army); which are open (S.openRows, `key` the notice's and table's) stays across redraws.
function noticeTable(t, gone, key = '') {
  const kept = rowsLeft(t, gone);
  const rows = kept.map(([row]) => row);
  if (!rows.length) return '';
  // +3: a cell's padding, about three half-width characters
  const widths = t.columns.map((h, i) => 3 + Math.min(40, Math.max(4, textWidth(h), ...rows.map((row) => textWidth(row[i] ?? '')))));
  const given = Array.isArray(t.widths) && t.widths.length === t.columns.length && t.widths.every((w) => w > 0);
  const share = given ? t.widths : widths;
  const total = share.reduce((a, b) => a + b, 0);
  // The page's CSP (style-src 'self') drops a style attribute: colWidths sets them from data-w.
  // The small window lets each column take what it holds (mini.css caps the long ones): the
  // server's shares are for the main window's width (2026-11-08 user: a small window, all of a row).
  const cols = MINI ? '' : `<colgroup>${share.map((w) => `<col data-w="${(w * 100 / total).toFixed(1)}">`).join('')}</colgroup>`;
  const cd = t.countdown && Array.isArray(t.countdown.at) ? t.countdown : null;
  const cellOf = (c, i, r) => {
    const at = cd && i === cd.col ? cd.at[r] : null;
    if (typeof at === 'number') {
      return `<td class="cd" data-at="${at}"${cd.draw && cd.draw[r] ? ' data-draw="1"' : ''} title="${esc(c)}">${esc(c)}</td>`;
    }
    return `<td title="${esc(c)}"${i === t.key ? ' class="key"' : ''}>${esc(c)}</td>`;
  };
  // The small window leaves out 来源 and 最近兵力, to be narrower (2026-11-08 user).
  const shown = (i) => !MINI || !MINI_LEAVES_OUT.has(t.columns[i]);
  return `<div class="vtable"><table class="${MINI ? 'auto' : 'fit'}">${cols}<thead><tr>${t.columns.map((h, i) => (shown(i) ? `<th>${esc(h)}</th>` : '')).join('')}</tr></thead>
    <tbody>${kept.map(([row, r]) => {
      const cells = row.map((c, i) => (shown(i) ? cellOf(c, i, r) : '')).join('');
      const detail = Array.isArray(t.details) && Array.isArray(t.details[r]) && t.details[r].length ? t.details[r] : null;
      if (!detail || !key) return `<tr>${cells}</tr>`;
      const id = `${key}:${r}`, open = S.openRows.has(id);
      return `<tr class="has-detail${open ? ' open' : ''}" data-detail="${esc(id)}" title="点一下${open ? '收起' : '看阵容和战法'}">${cells}</tr>`
        + (open ? `<tr class="detail"><td colspan="${t.columns.filter((h, i) => shown(i)).length}">${detail.map((l) => `<div>${esc(l)}</div>`).join('')}</td></tr>` : '');
    }).join('')}</tbody></table></div>`;
}
// The columns' widths noticeTable gives as data-w, set through the DOM, which the CSP allows.
function colWidths(root) {
  for (const col of root.querySelectorAll('col[data-w]')) col.style.width = `${col.dataset.w}%`;
}
// A notice of tables whose rows have all landed (or went back) has nothing left to tell.
function landedAll(n, gone) {
  const tables = (n.view?.blocks || []).filter((b) => b.table?.countdown || b.table?.armies);
  return tables.length > 0 && (n.view.blocks || []).every((b) => !b.table || !rowsLeft(b.table, gone).length);
}
// When the next row lands, for the list to drop it then.
function nextRowLanding(n) {
  return Math.min(Infinity, ...(n.view?.blocks || []).flatMap((b) => (b.table?.countdown?.at || [])
    .filter((at) => typeof at === 'number' && at > gameNow())));
}
const countsDown = (n) => (n.view?.blocks || []).some((b) => b.table?.countdown);
function noticeBody(n, gone) {
  const v = n.view;
  if (!v || !Array.isArray(v.blocks)) return n.body ? `<div class="body">${esc(n.body)}</div>` : '';
  const text = (t) => (t ? `<div class="line">${esc(t)}</div>` : '');
  const parts = [];
  let lines = [];
  for (const b of v.blocks) {
    if (!b.table) { lines.push(text(b.text)); continue; }
    const table = noticeTable(b.table, gone, `${n.seq}:${v.blocks.indexOf(b)}`);
    if (table || !(b.table.rows || []).length) parts.push(...lines, table);
    lines = [];
  }
  return `<div class="body view">${[...parts, ...lines].join('')}</div>`;
}

// A notice of raids still to come (`arrivals`, the server's, epoch seconds ascending) stays above
// the others, the soonest first, counting down to its next one; once they have all landed it goes
// back among the others by when it came. Armies a recall notice names (`withdrawn`) went back: they
// are not counted down to, and a notice of `withdrawn_drops` (one attack) all of whose armies did goes.
// The recall notice itself is `hidden`: only what it names is used (2026-10-16 user).
function withdrawnArmies() {
  return new Set(S.notices.flatMap((n) => (Array.isArray(n.withdrawn) ? n.withdrawn : [])));
}

function nextArrival(n, gone) {
  const now = gameNow();
  if (!Array.isArray(n.arrivals)) return undefined;
  const armies = Array.isArray(n.armies) ? n.armies : [];
  return n.arrivals.find((t, i) => typeof t === 'number' && t > now && !gone.has(armies[i]));
}

function withdrawnAll(n, gone) {
  return n.withdrawn_drops && Array.isArray(n.armies) && n.armies.length > 0 && n.armies.every((a) => gone.has(a));
}

function left(at) {
  const s = Math.max(0, Math.ceil(at - gameNow()));
  return s >= 60 ? `还有 ${Math.floor(s / 60)}分${String(s % 60).padStart(2, '0')}秒` : `还有 ${s}秒`;
}

// '1分05秒' to an army's landing in its row, '打平 1分05秒' to one attacking again; '已到' after.
function short(at, draw) {
  const s = Math.ceil(at - gameNow());
  if (s <= 0) return '已到';
  return (draw ? '打平 ' : '') + (s >= 60 ? `${Math.floor(s / 60)}分${String(s % 60).padStart(2, '0')}秒` : `${s}秒`);
}

function tickCountdowns() {
  for (const el of document.querySelectorAll('#notice-list .countdown')) el.textContent = left(Number(el.dataset.at));
  for (const el of document.querySelectorAll('#notice-list td.cd')) {
    el.textContent = short(Number(el.dataset.at), el.dataset.draw);
    el.classList.toggle('soon', Number(el.dataset.at) - gameNow() < 60);
  }
  if (gameNow() >= S.nextFlip) renderNotices();  // a raid landed: the order changes
}
setInterval(tickCountdowns, 1000);

// A place the player tapped (`tapped`, the server's) is told anew at each tap that finds a change:
// only its latest notice is shown, and the latest tapped place's stays above all, until the
// player taps another (2026-10-14 user). One place for all the accounts: the one an account tapped
// stayed above all after the player went over to another account (2026-10-17 user).
function latestOfPlaces(notices) {
  const latest = new Map();
  for (const n of notices) if (n.tapped) latest.set(`${n.role}:${n.tapped}`, n.seq);
  return notices.filter((n) => !n.tapped || latest.get(`${n.role}:${n.tapped}`) === n.seq);
}

function noticesEmpty() {
  if (MINI || S.filter !== 'all' || !S.data) {
    return `<div class="card empty">${S.filter === 'all' ? '还没有通知' : '没有这一类的通知'}</div>`;
  }
  const tokens = S.data.tokens || [];
  if (!tokens.length) {
    const pktmon = S.data.settings?.capture_mode === 'pktmon';
    const step1 = pktmon
      ? '点下方<b>「一键加入」</b>（随后系统弹出权限提示时点<b>「是」</b>即可开始上报）。'
      : '点下方<b>「一键加入」</b>。';
    return `<div class="card guide-card">
      <h3>两步开始使用</h3>
      <ol class="guide-steps">
        <li>${step1}</li>
        <li>登录《率土之滨》（已经在游戏里的，彻底退出重登一次）。</li>
      </ol>
      <p>之后在游戏里点开地块或收到敌袭，这里就会自动显示敌军阵容和推荐队伍。</p>
      <div class="row-actions">
        <button class="btn primary" type="button" data-action="join_public">一键加入</button>
        <button class="btn ghost" type="button" data-goto="accounts">手动输入 Token</button>
      </div>
    </div>`;
  }
  const cap = S.data.capture || {};
  if (cap.state === 'starting') {
    const waitDesc = cap.backend === 'pktmon' && !cap.reusing
      ? '请在弹出的 Windows 权限确认框中点<b>「是」</b>（只在本次启动时需要确认，之后增删账号不会再弹）。'
      : '正在准备网络组件，请稍候…';
    return `<div class="card guide-card"><h3>正在启动上报…</h3><p>${waitDesc}</p></div>`;
  }
  const allInvalid = tokens.every((a) => a.state === 'invalid');
  if (cap.state === 'error' && !allInvalid) {
    const errText = cap.error || '';
    const isUac = errText.includes('pktmon uac cancelled');
    const isElevateDenied = errText.includes('pktmon elevate failed: WinError 5');
    const needWireshark = errText.includes('dumpcap not found');
    const title = isUac ? '需要允许一次系统权限才能开始上报' : isElevateDenied ? '系统拒绝了管理员权限提升' : '上报还没启动';
    const desc = isUac
      ? '刚才未授予管理员权限，程序还不能读取游戏数据。点下方「重试（允许权限）」，在弹出的系统窗口中点「是」即可；不想每次确认也可以安装 Wireshark。'
      : esc(cap.hint || errText || '网络组件启动失败，请重试。');
    const btns = needWireshark
      ? '<button class="btn primary" type="button" data-action="open_installer">安装 Wireshark</button><button class="btn ghost" type="button" data-goto="settings">手动选择</button>'
      : errText.includes('pktmon')
      ? '<button class="btn primary" type="button" data-action="start">重试（允许权限）</button><button class="btn ghost" type="button" data-action="open_installer">或安装 Wireshark</button>'
      : '<button class="btn primary" type="button" data-action="start">重试</button><button class="btn ghost" type="button" data-goto="diagnostics">查看诊断</button>';
    return `<div class="card guide-card"><h3>${title}</h3><p>${desc}</p><div class="row-actions">${btns}</div></div>`;
  }
  if (tokens.every((a) => a.state === 'checking')) {
    return '<div class="card guide-card"><h3>正在准备账号…</h3><p>正在连接服务器确认账号状态，请稍候。</p></div>';
  }
  if (tokens.every(isNeedLogin)) {
    return `<div class="card guide-card">
      <h3>最后一步：登录一次游戏</h3>
      <p>电脑直接玩，无需配置手机。请先保持本软件开启，再打开并登录《率土之滨》（已经在游戏里的，彻底退出重登一次）。进游戏后点开一块<b>有敌军</b>的地块或要塞，这里会立刻显示阵容和推荐队伍。</p>
      <ul class="guide-faq">
        <li><b>登录后右上角「游戏连接」仍为 0</b>：内置抓包在部分电脑、热点或 USB 网卡上兼容性一般，可到左侧「设置」安装 <b>Wireshark</b>（保持勾选 <b>Npcap</b>，装完<b>重启电脑</b>）。</li>
        <li><b>支持范围</b>：支持电脑本地客户端与模拟器（如 MuMu），暂不支持云游戏。</li>
      </ul>
      <div class="row-actions">
        <button class="btn ghost" type="button" data-goto="accounts">查看账号状态</button>
      </div>
    </div>`;
  }
  const hasOk = tokens.some((a) => a.state === 'ok' && a.role);
  if (hasOk) {
    return `<div class="card guide-card">
      <h3>已经就绪，去游戏里点地试试吧</h3>
      <p>电脑直接玩即可，无需配置手机。在游戏里点开<b>有敌军</b>的地块或要塞，或收到敌袭时，这里会自动显示敌军阵容、倒计时和推荐队伍。</p>
      <div class="guide-faq-title">电脑端常见问题</div>
      <ul class="guide-faq">
        <li><b>点地没反应</b>：点自己或盟友的空地不会触发，请点有敌军驻守或调动的地块/要塞；若确认有敌军仍无提示，请<b>彻底退出游戏重登一次</b>（需先开本软件再登游戏）。</li>
        <li><b>右上角「游戏连接」为 0</b>：确认「概览」显示「正在上报」；中途切过 Wi-Fi、热点或刚打开软件时，彻底退出游戏重登即可（显示 1、2、4 等大于 0 的数字均属正常）。</li>
        <li><b>一直抓不到登录或换网失效</b>：可到左侧「设置」安装 <b>Wireshark</b>（安装时保持勾选 <b>Npcap</b>，装完<b>重启电脑</b>），兼容性最好；仅支持电脑本地客户端与模拟器，不支持云游戏。</li>
        <li><b>弹窗延迟或偶尔没弹出</b>：常见于本地网络波动或开启了加速器/代理，建议关闭游戏加速器后重试；清空列表后重新点一次地块即可再次显示。</li>
        <li><b>同电脑多开 / 换电脑玩</b>：每个号在「账号」页点一次「一键加入」再登游戏即可，无需删除旧账号；换新电脑时按原设备或手机推送里的确认提示放行。</li>
      </ul>
    </div>`;
  }
  return '<div class="card empty">还没有通知</div>';
}

function renderNotices() {
  const gone = withdrawnArmies();
  const list = latestOfPlaces(S.notices.filter((n) => n.seq > S.hiddenBefore && !n.hidden && (S.filter === 'all' || n.level === S.filter)
    && !withdrawnAll(n, gone))).filter((n) => !landedAll(n, gone)).reverse();
  const pinned = list.filter((n) => n.tapped && S.tapped && S.tapped.role === n.role && S.tapped.place === n.tapped);
  const others = list.filter((n) => !pinned.includes(n));
  const coming = others.map((n) => [n, nextArrival(n, gone)]).filter(([, at]) => at).sort((a, b) => a[1] - b[1]);
  const rest = others.filter((n) => !nextArrival(n, gone));
  S.nextFlip = Math.min(Infinity, ...list.map((n) => Math.min(nextArrival(n, gone) || Infinity, nextRowLanding(n))));
  const card = (n, at) => {
    // A notice whose table counts down in its rows says when it came; else when its raid lands.
    const when = at && !countsDown(n) ? `<span class="when countdown" data-at="${at}" title="${clock(at)} 到"></span>`
      : `<span class="when" title="${clock(n.time, true)}">${clock(n.time)}</span>`;
    return `<article class="notice ${esc(n.level)}${at ? ' coming' : ''}"><span class="tag ${esc(n.level)}">${esc(n.tag || '通知')}</span>
      <div class="title">${esc(n.title)}</div>
      ${when}
      ${noticeBody(n, gone)}</article>`;
  };
  const group = (label, cards) => (cards.length ? `<div class="notice-group">${label}</div>${cards.join('')}` : '');
  const html = list.length
    ? group('刚点开的地点 · 点别处才换', pinned.map((n) => card(n, nextArrival(n, gone))))
      + group('还没打到 · 先到的在上', coming.map(([n, at]) => card(n, at)))
      + ((pinned.length || coming.length) && rest.length ? '<div class="notice-group">其他通知</div>' : '')
      + rest.map((n) => card(n)).join('')
    : noticesEmpty();
  if ($('notice-list').dataset.html !== html) {
    $('notice-list').innerHTML = html; $('notice-list').dataset.html = html; colWidths($('notice-list'));
  }
  tickCountdowns();
  if (S.notices.length && !MINI) { S.seenNotices = S.notices[S.notices.length - 1].seq; store.set('seenNotices', S.seenNotices); }
}

function renderAccounts(d) {
  const key = JSON.stringify(d.tokens);
  if (key === S.accountsKey) return;
  S.accountsKey = key;
  const hasOk = d.tokens.some((a) => a.state === 'ok');
  const hasNeedLogin = d.tokens.some(isNeedLogin);
  $('add-public')?.classList.toggle('hidden', hasNeedLogin);
  $('account-list').innerHTML = d.tokens.map((a, index) => {
    const [label, cls] = accountState(a);
    const role = a.role ? a.role.label : '';
    const title = a.state === 'invalid' ? '无效的 Token' : a.role ? roleName(role) : (a.name && a.name !== '邀请加入' ? a.name : '新账号（待登录游戏）');
    const expireAt = Number(a.pending?.expires_at) || 0;
    const expireSpan = expireAt > 0
      ? `<span data-expire-at="${expireAt}">${esc(expireCountdownText(expireAt))}</span>`
      : '超过 24 小时未登录游戏会自动失效，失效后即可删除';
    let problem = '';
    if (a.state === 'problem') problem = `<div class="account-problem"><b>${esc(a.problem.title)}</b><br>${esc(a.problem.text)}</div>`;
    else if (a.state === 'invalid') problem = '<div class="account-problem">这个 Token 已失效，数据不会上传。请点下方「删除账号」，再重新点「一键加入」添加即可。</div>';
    else if (a.state === 'pending' && a.pending && hasOk && isNeedLogin(a)) problem = `<div class="account-problem warn"><b>${esc(a.pending.title)}</b><br>当前已有正常运行的账号。若你只玩 1 个网易账号，可忽略此项（不影响正常使用），${expireSpan}。若要在同电脑多开另一个网易账号，登录该账号即可绑定。</div>`;
    else if (a.state === 'pending' && a.pending) problem = `<div class="account-problem warn"><b>${esc(a.pending.title)}</b><br>${esc(a.pending.text)}${expireAt > 0 ? `<br><span class="muted">${expireSpan}。</span>` : ''}</div>`;
    else if (a.state === 'pending') problem = '<div class="account-problem warn">这个账号正在等待确认，通过后自动开始接收通知和推送。</div>';
    else if (a.state === 'no_role') problem = `<div class="account-problem warn">还没收到这个账号的游戏登录。${LOGIN_STEPS}。若只是切同一网易账号下的其他角色，无需新建账号，直接登录即可自动共用原账号。</div>`;
    // A new device of this account asks whether it is the player's (the server's words, 2026-11-12).
    // A new computer joining may be an internet cafe's (the server's `temp`): 是我，临时用.
    if (a.confirm) problem = `<div class="account-problem warn"><b>${esc(a.confirm.title)}</b><br>${esc(a.confirm.text)}
      <div class="row-actions"><button class="btn primary small" data-action="rejoin_answer" data-index="${index}" data-answer="yes" data-confirm="确定是你本人？">是我</button>
      ${a.confirm.temp ? `<button class="btn ghost small" data-action="rejoin_answer" data-index="${index}" data-answer="temp" data-confirm="确定是你本人在网吧等别人的电脑上用？那台电脑 12 小时不用就自动失效。">是我，临时用（网吧）</button>` : ''}
      <button class="btn ghost small danger-text" data-action="rejoin_answer" data-index="${index}" data-answer="no">不是我</button></div></div>` + problem;
    else if (a.state === 'offline') problem = `<div class="account-problem warn">暂时连不上服务器（${esc(a.error || '')}），稍后会自动重试。</div>`;
    // The name and state first, what it is next, then what can be done with it (2026-11-07 user:
    // the page was hard to read). Push is bound on 手机 and shown on 概览.
    const site = a.state !== 'invalid' && /^https:\/\//.test(a.site || '')
      ? `<a class="btn primary small" href="${esc(a.site)}" target="_blank" rel="noopener">打开网站</a>
        <button class="btn ghost small" data-copy-site="${index}" type="button">复制网站链接</button><span class="muted hint">链接只发给自己人</span>` : '';
    // The account's computers (the server's words, 2026-11-17): shown once it has more than one.
    const computers = Array.isArray(a.computers) && a.computers.length > 1
      ? `<div class="computers"><div class="computers-head">这个账号的电脑</div>${a.computers.map((c) => `<div class="computer">
          <span><b>${esc(c.label)}${c.this ? '<span class="state ok">这台</span>' : ''}</b><small>${esc(c.text)}</small></span>
          ${c.stop && !c.this ? `<button class="btn ghost small danger-text" data-action="stop_computer" data-index="${index}" data-device="${esc(c.id)}"
            data-confirm="停用这台电脑？那台电脑上的本程序马上不能再用这个账号。">停用</button>` : ''}</div>`).join('')}</div>` : '';
    const temporary = a.computer && a.computer.kind === 'temp'
      ? '<div class="account-problem warn">这是临时电脑：关掉本程序时自动删除这个账号，12 小时不用也会自动失效。</div>' : '';
    const bound = Array.isArray(a.bound_roles) && a.bound_roles.length ? a.bound_roles : [];
    const retired = Number(a.retired_roles) || 0;
    const onlineCount = bound.filter((r) => r.online).length;
    const rolePill = (r) => {
      const sub = [r.server, r.union].filter(Boolean).join(' · ');
      const active = r.online || (onlineCount === 0 && r.current);
      const badge = r.online ? '<i class="bound-now">在线</i>' : (active ? '<i class="bound-now">当前</i>' : '');
      return `<span class="bound-role${active ? ' current' : ''}"><b>${esc(r.name || roleName(r.label))}</b>${sub ? `<small>${esc(sub)}</small>` : ''}${badge}</span>`;
    };
    let boundRolesHtml = '';
    if (bound.length > 1) {
      const summary = [
        `${bound.length} 个活跃`,
        onlineCount > 1 ? `${onlineCount} 个同时在线` : '',
        retired > 0 ? `已归档 ${retired} 个旧赛季角色` : '',
      ].filter(Boolean).join('，');
      const head = `已绑定角色（${summary}）`;
      const visible = bound.slice(0, 4).map(rolePill).join('');
      const extra = bound.length > 4
        ? `<details class="bound-more"><summary>展开其余 ${bound.length - 4} 个角色</summary><div class="bound-role-list">${bound.slice(4).map(rolePill).join('')}</div></details>`
        : '';
      boundRolesHtml = `<div class="account-roles"><div class="account-roles-head">${esc(head)}</div><div class="bound-role-list">${visible}</div>${extra}</div>`;
    }
    const roleCount = bound.length > 1 ? '' : (retired > 0 ? `已归档 ${retired} 个旧赛季角色` : '');
    const facts = [role ? role.split(' · ').slice(1).join(' · ') : '还没有角色信息', roleCount, a.name, `<span class="token-text">${esc(a.token)}</span>`]
      .filter(Boolean).map((f, i, all) => (i === all.length - 1 ? f : esc(f))).join(' · ');
    const accountNoticesOn = !(a.features && a.features.notices === false);
    const localNotify = a.state !== 'invalid' && accountNoticesOn
      ? `<div class="account-notify" title="关掉后只在这台电脑静默，抓包上报、手机中转和手机推送不受影响"><span>本机通知</span><label class="switch"><input type="checkbox" data-local-notify="${index}"${a.local_notify !== false ? ' checked' : ''}><span></span></label></div>`
      : '';
    return `<div class="card account ${a.state === 'invalid' ? 'invalid' : ''}">
      <div class="account-head"><span class="avatar">${esc(title.slice(0, 1))}</span>
        <div class="who"><b>${esc(title)}<span class="state ${cls}">${label}</span></b><small>${facts}</small></div>${localNotify}</div>
      ${boundRolesHtml}${problem}${temporary}${computers}
      <div class="account-actions">${site}${a.removable ? `<button class="btn ghost small danger-text" data-action="remove_token" data-index="${index}" data-confirm="${
        a.computer && a.computer.kind !== 'own' ? '在这台电脑上删除这个账号？这台电脑会停用，别的电脑照常。' : '删除这个账号？'}">删除账号</button>` : ''}</div></div>`;
  }).join('') || '<div class="card empty">还没有账号。直接点下面的“一键加入”即可使用。</div>';
}

// The notice settings: the page as the server gives it (texts and all), the same for every account.
function renderPrefs(d) {
  const p = d.notice_prefs || {};
  const key = JSON.stringify([p, d.tokens.length]);
  if (key === S.prefsKey) return;
  S.prefsKey = key;
  if (!d.tokens.length) {
    $('prefs').innerHTML = `<div class="card guide-card"><h3>先一键加入，再设置提醒</h3>
      <p>点下方「一键加入」，就能自定义要收哪些通知和手机推送。</p>
      <div class="row-actions"><button class="btn primary" type="button" data-action="join_public">一键加入</button></div></div>`;
    return;
  }
  if (!p.groups) {
    $('prefs').innerHTML = `<div class="card empty">${esc(p.error || '正在读取通知设置…')}</div>`;
    return;
  }
  const values = p.values || {};
  // One line a setting: its name and one line of help, the switch or the choices beside it; a
  // choice's help is the chosen option's (2026-11-07 user: short, on one screen, no scrolling).
  const item = (it) => {
    if (it.type === 'switch') {
      return `<div class="pref"><div class="pref-text"><b>${esc(it.label)}</b><small>${esc(it.help)}</small></div>
        <label class="switch"><input type="checkbox" data-pref="${esc(it.key)}"${values[it.key] ? ' checked' : ''}><span></span></label></div>`;
    }
    const chosen = (it.options || []).find((o) => o.value === values[it.key]);
    return `<div class="pref choice"><div class="pref-text"><b>${esc(it.label)}</b><small>${esc(chosen ? chosen.help : it.help)}</small></div>
      <div class="segmented">${(it.options || []).map((o) => `<label class="${o === chosen ? 'active' : ''}" title="${esc(o.help)}">
        <input type="radio" name="pref-${esc(it.key)}" data-pref="${esc(it.key)}" value="${esc(o.value)}"${o === chosen ? ' checked' : ''}>${esc(o.label)}</label>`).join('')}</div></div>`;
  };
  $('prefs').innerHTML = (p.note ? `<p class="muted prefs-note">${esc(p.note)}</p>` : '')
    + (p.error ? banner('warn', 'info', esc(p.error)) : '')
    + `<div class="pref-groups">${p.groups.map((g) => `<div class="card pref-group"><h3>${esc(g.title)}</h3>${g.items.map(item).join('')}</div>`).join('')}</div>`;
}

// ---------------------------------------------------------------- the server's pages (玩家信息)
// Pages the server makes (texts, filters and all): cards of tags, figures, lines and a table.

// The accounts these pages can be about: approved, with a role the server has seen.
function personalAccounts() {
  return (S.data?.tokens || []).map((a, index) => ({ a, index })).filter(({ a }) => a.state === 'ok' && a.role);
}
function personalAccount() {
  const list = personalAccounts();
  return list.find(({ a }) => a.role.id === S.personalRole) || list[0] || null;
}
function personalRoleChoices() {
  const out = [];
  const seen = new Set();
  for (const { a, index } of personalAccounts()) {
    const roles = Array.isArray(a.bound_roles) && a.bound_roles.length
      ? a.bound_roles
      : [{ id: a.role.id, name: roleName(a.role.label), server: '', label: a.role.label, current: true }];
    for (const r of roles) {
      if (!r || !r.id || seen.has(r.id)) continue;
      seen.add(r.id);
      out.push({ a, index, roleId: r.id, name: r.name || roleName(r.label), server: r.server || '', label: r.label || '' });
    }
  }
  const counts = {};
  for (const c of out) counts[c.name] = (counts[c.name] || 0) + 1;
  return out.map((c) => ({ ...c, chip: counts[c.name] > 1 && c.server ? `${c.name}（${c.server}）` : c.name }));
}
function personalRoleChoice() {
  const list = personalRoleChoices();
  return list.find((c) => c.roleId === S.personalRole) || list[0] || null;
}

async function loadPersonal(page) {
  const view = S.personal[page];
  const choice = personalRoleChoice();
  if (!choice) { view.data = null; view.error = null; renderPersonal(page); return; }
  view.loading = true;
  renderPersonal(page);
  const role = choice.roleId;
  // Only the newest request of the page counts: an older one answering late (another player,
  // filter or account chosen meanwhile) must not put back what was chosen before.
  const seq = view.seq = (view.seq || 0) + 1;
  const newest = () => S.personal[page] === view && view.seq === seq;
  const current = () => newest() && personalRoleChoice()?.roleId === role;  // not another role meanwhile
  try {
    const data = await act('personal', { index: choice.index, role, page, query: view.query }, { quiet: true });
    if (current()) { view.data = data; view.error = null; view.role = role; }
  } catch (error) {
    if (current()) view.error = error.message || String(error);
  } finally {
    if (newest()) {
      view.loading = false;
      renderPersonal(page);
    }
  }
}

const level = (value) => (['good', 'bad', 'warn', 'muted'].includes(value) ? ` ${value}` : '');
function cell(value) {
  if (value && typeof value === 'object') return `<span class="lv${level(value.level)}">${esc(value.text)}</span>`;
  return esc(value);
}

function viewCard(c) {
  const tags = (c.tags || []).map((t) => `<span class="vtag${level(t.level)}">${esc(t.text)}</span>`).join('');
  const stats = (c.stats || []).map((t) => `<div class="vstat"><span>${esc(t.label)}</span><b class="lv${level(t.level)}">${esc(t.value)}</b></div>`).join('');
  const lines = (c.lines || []).map((l) => `<li class="lv${level(l.level)}">${esc(l.text)}</li>`).join('');
  const table = c.table && c.table.rows?.length ? `<div class="vtable"><table>${c.table.columns?.length ? `<thead><tr>${c.table.columns.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>` : ''}
    <tbody>${c.table.rows.map((row) => `<tr>${row.map((v) => `<td>${cell(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '';
  return `<div class="card vcard${c.wide ? ' wide' : ''}"><div class="vhead"><div class="vtitle"><h3>${esc(c.title)}</h3>${c.subtitle ? `<small>${esc(c.subtitle)}</small>` : ''}</div>
    ${tags ? `<div class="vtags">${tags}</div>` : ''}</div>
    ${stats ? `<div class="vstats">${stats}</div>` : ''}${lines ? `<ul class="vlines">${lines}</ul>` : ''}${table}</div>`;
}

function renderPersonal(page) {
  const view = S.personal[page];
  const choices = personalRoleChoices();
  const choice = personalRoleChoice();
  const key = JSON.stringify([view.data, view.error, view.loading, S.exporting, choices.map((c) => [c.roleId, c.chip]), choice?.roleId]);
  const box = $('personal-' + page);
  if (!box || key === view.key) return;
  view.key = key;
  if (!choice) {
    const hasTokens = Boolean((S.data?.tokens || []).length);
    box.innerHTML = hasTokens
      ? `<div class="card guide-card"><h3>先登录一次游戏</h3>
          <p>直接打开并登录《率土之滨》（已在游戏里请退出重登），认出角色后就能查看。</p>
          <div class="row-actions"><button class="btn ghost" type="button" data-goto="accounts">查看账号状态</button></div></div>`
      : `<div class="card guide-card"><h3>先一键加入</h3>
          <p>点下方「一键加入」，登录一次游戏后就能查看。</p>
          <div class="row-actions"><button class="btn primary" type="button" data-action="join_public">一键加入</button></div></div>`;
    return;
  }
  const d = view.data;
  const who = choices.length > 1 ? `<div class="vfilter"><span>角色</span><div class="chips">${choices.map((c) =>
    `<button class="chip${c.roleId === choice.roleId ? ' active' : ''}" data-prole="${esc(c.roleId)}">${esc(c.chip)}</button>`).join('')}</div></div>` : '';
  const filters = (d?.filters || []).map((f) => `<div class="vfilter"><span>${esc(f.label)}</span><div class="chips">${f.options.map((o) =>
    `<button class="chip${o.value === f.value ? ' active' : ''}" data-pfilter="${esc(f.key)}" data-value="${esc(o.value)}">${esc(o.label)}</button>`).join('')}</div></div>`).join('');
  const asked = personalAsked(view);
  const refresh = !asked ? '' : `<button class="btn ghost small" data-prefresh="1"${view.loading ? ' disabled' : ''}>${view.loading ? '<span class="spin"></span>读取中' : `${icon('refresh').replace('<svg', '<svg width="14" height="14"')}刷新`}</button>`;
  // A page with a box to type in (玩家信息: the name); what is typed goes as the server's `search.key`.
  const search = page !== 'players' ? d?.search : d?.search || view.search || store.get('personalSearch', null) || PERSONAL_SEARCH;
  if (page === 'players' && d?.search) { view.search = d.search; store.set('personalSearch', { key: d.search.key, placeholder: d.search.placeholder }); }
  const box2 = search ? `<form class="inline-form vsearch" data-psearch="${esc(search.key)}"><input type="text" autocomplete="off" spellcheck="false"
    maxlength="40" value="${esc(view.query[search.key] ?? search.value ?? '')}" placeholder="${esc(search.placeholder || '')}">
    <button class="btn primary" type="submit"${view.loading ? ' disabled' : ''}>查询</button></form>` : '';
  // The exports the server offers (导出玩家信息, 导出考勤表): Excel files saved where the user picks.
  if (page === 'players' && Array.isArray(d?.exports)) store.set('personalExports', d.exports);
  const exports = page !== 'players' ? [] : (Array.isArray(d?.exports) ? d.exports : null) || store.get('personalExports', null) || PERSONAL_EXPORTS;
  const exportBtn = exports.map((e) => `<button class="btn small" data-pexport="${esc(e.kind)}"${S.exporting ? ' disabled' : ''}>${
    S.exporting === e.kind ? '<span class="spin"></span>正在导出' : esc(e.label)}</button>`).join('');
  const toolbar = `<div class="vtoolbar"><div class="vfilters">${box2}${who}${filters}</div><div class="vactions">${refresh}${exportBtn}</div></div>`;
  let body;
  if (view.error) body = banner('warn', 'info', esc(view.error));
  else if (!d && !asked) body = `<div class="card empty">${PERSONAL_EMPTY}</div>`;
  else if (!d) body = '<div class="card empty">正在读取…</div>';
  else body = (d.note ? `<p class="muted prefs-note">${esc(d.note)}</p>` : '')
    // layout 'grid': the cards side by side as the width allows (玩家信息: five armies at a glance);
    // a `wide` card takes a whole row (the player's own, above their armies).
    + (d.cards.length ? `<div class="vcards${d.layout === 'grid' ? ' grid' : ''}">${d.cards.map(viewCard).join('')}</div>`
      : `<div class="card empty">${esc(d.empty || '没有内容')}</div>`)
    + (d.page && d.page.pages > 1 ? `<div class="pager"><button class="btn ghost small" data-ppage="${d.page.page - 1}"${d.page.page <= 1 ? ' disabled' : ''}>上一页</button>
      <span>第 ${d.page.page} / ${d.page.pages} 页，共 ${d.page.total} 条</span>
      <button class="btn ghost small" data-ppage="${d.page.page + 1}"${d.page.page >= d.page.pages ? ' disabled' : ''}>下一页</button></div>` : '');
  box.innerHTML = toolbar + body;
}

async function exportFile(page, kind) {
  const choice = personalRoleChoice();
  if (!choice || S.exporting) return;
  S.exporting = kind;
  renderPersonal(page);
  try {
    const done = await act('export', { index: choice.index, role: choice.roleId, kind }, { quiet: true });
    if (done && done.cancelled) return;
    const who = kind === 'attendance' ? '名成员' : '名玩家';
    toast(`已导出${done.players != null ? ` ${done.players} ${who}` : ''}，保存在：${done.path}`);
  } catch (error) {
    toast(error.message || String(error), true);
  } finally {
    S.exporting = null;
    renderPersonal(page);
  }
}

function personalClick(event) {
  if (!PERSONAL.has(S.page)) return false;
  const view = S.personal[S.page];
  const role = event.target.closest('[data-prole]');
  const filter = event.target.closest('[data-pfilter]');
  const pager = event.target.closest('[data-ppage]');
  const exporter = event.target.closest('[data-pexport]');
  if (exporter) {
    exportFile(S.page, exporter.dataset.pexport);
    return true;
  }
  if (role) {
    S.personalRole = Number(role.dataset.prole);
    store.set('personalRole', S.personalRole);
    for (const name of PERSONAL) S.personal[name] = { query: {} };  // its teams are other teams
  } else if (filter) {
    view.query = { ...view.query, [filter.dataset.pfilter]: filter.dataset.value, page: 1 };
  } else if (pager) {
    view.query = { ...view.query, page: Number(pager.dataset.ppage) };
  } else if (!event.target.closest('[data-prefresh]')) {
    return false;
  }
  if (personalAsked(S.personal[S.page])) loadPersonal(S.page);
  else renderPersonal(S.page);
  return true;
}

// ---------------------------------------------------------------- the phone through this computer
// The server's steps (texts and checks) as it made them, one at a time; a step's QR code is shown
// as an image, so nothing the server sends runs here. The page asks for the steps when it opens
// and for a QR code when its step is shown (2026-11-07 user: the whole page at once was slow).

// Only the latest call's answer is shown: a read that set out before a reset and comes back after
// it would put back the QR code the reset just revoked.
let phoneCall = 0;

// What an answer has: the steps, or one QR code (a server from before 2026-11-07 asked for a part gives the
// whole page: all of it is taken).
function takePhone(view, data) {
  if (!data || typeof data !== 'object') return;
  if ('problem' in data) view.problem = data.problem;
  if (data.guide) view.guide = data.guide;
  view.parts = view.parts || {};
  if (Array.isArray(data.nodes) && data.nodes.length) view.parts.node = data.nodes[0];
  if (data.rules) view.parts.rules = data.rules;
  if (data.android) view.parts.sub = data.android;
}

// `part`: 'guide' (the steps) or a step's QR code ('node', 'rules', 'sub'); `reset` a new key first
// (the whole page comes back).
async function loadPhone(part = 'guide', reset = false, manual = false) {
  const account = personalAccount();
  if (!account) { S.phone = {}; renderPhone(S.data); return; }
  const role = account.a.role.id;
  if (S.phone.role !== role) S.phone = { role };
  const view = S.phone;
  const call = ++phoneCall;
  view.loading = part;
  view.feedback = null;
  if (manual) view.progress = reset ? '正在更换钥匙…' : '正在刷新二维码…';
  if (reset) {
    delete view.parts?.node;
    delete view.parts?.sub;
  }
  renderPhone(S.data);
  let rotated = false;
  try {
    if (reset) {
      const reply = await act('phone', { index: account.index, reset: true }, { quiet: true });
      if (call !== phoneCall || S.phone !== view) return;
      if (reply.problem) throw new Error(reply.problem);
      takePhone(view, { guide: reply.guide, problem: null });
      rotated = true;
      view.progress = '已更换钥匙，正在读取新二维码…';
      renderPhone(S.data);
    }
    const data = await act('phone', { index: account.index, part }, { quiet: true });
    if (call !== phoneCall || S.phone !== view) return;
    takePhone(view, data);
    if (data.selection && view.parts[part]) view.parts[part].selection = data.selection;
    if (manual && !data.problem) {
      if (!view.parts[part]) throw new Error('暂时取不到二维码，请重试');
      view.feedback = {
        part,
        text: reset ? '已更换线路并生成新二维码，请先在手机里删掉旧的“率土战局”再重新导入。' : '二维码已刷新。',
      };
    }
    view.error = null;
  } catch (error) {
    if (call === phoneCall && S.phone === view) {
      const message = (rotated ? '钥匙已更换，获取新二维码失败：' : '') + (error.message || String(error));
      if (view.parts?.[part]) view.feedback = { part, text: message };
      else view.error = message;
    }
  } finally {
    if (call === phoneCall && S.phone === view) {
      view.loading = null;
      view.progress = null;
      renderPhone(S.data);
    }
  }
}

const svgImage = (svg) => `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
const copyLink = (text, label) => `<button class="link" data-copy-text="${esc(text)}">${esc(label)}</button>`;

// Problems of the exits, at the top of the page (nothing while all is well).
const EXIT_PROBLEMS = {
  refused: '这台电脑暂时无法接入手机线路，请稍后再试。',
  busy: '另一台电脑正在用这个账号转发手机的游戏连接：手机会经那台电脑出去。要用这台，先关掉那台电脑上的本程序。',
  unreachable: '连不上中转，正在重试；手机暂时连不上游戏，可更换线路后再重新扫码。',
};

// A failure on one route only describes that route. An open game connection
// is direct evidence that this computer is already forwarding.
function phoneForwarding(exits = []) {
  const pipes = exits.reduce((sum, exit) => sum + (exit.pipes || 0), 0);
  if (pipes) return { pipes, problems: [], states: [] };
  const states = [...new Set(exits.map((exit) => exit.state))];
  const messages = states.length === 1 ? EXIT_PROBLEMS : {
    busy: '部分手机线路已由另一台电脑接入。',
    refused: '部分手机线路暂时无法接入，请稍后再试。',
    unreachable: '部分手机线路连接失败，正在重试；可更换线路后再重新扫码。',
  };
  return { pipes, problems: states.map((state) => messages[state]).filter(Boolean), states };
}

function phoneProblems(p, forwarding, canSwitch = false) {
  if (!p.running) return [banner('warn', 'info', '上报没有运行，手机现在连不上游戏；到“概览”看原因。')];
  const { problems, states = [] } = forwarding;
  const messages = states.length === 1 ? EXIT_PROBLEMS : {
    busy: '部分手机线路已由另一台电脑接入。',
    refused: '部分手机线路暂时无法接入，请稍后再试。',
    unreachable: '部分手机线路连接失败，正在重试；可更换线路后再重新扫码。',
  };
  if (!states.length) return problems.map((message) => banner('warn', 'info', esc(message)));
  return states.map((state) => {
    const message = messages[state];
    if (!message) return '';
    const action = state === 'unreachable' && canSwitch
      ? '<button class="btn" type="button" data-phone-switch="1">更换线路</button>' : '';
    return banner('warn', 'info', esc(message), action);
  }).filter(Boolean);
}

// Other local accounts that already bound the same phone push type (Bark or ntfy), deduplicated by address.
function reusablePushSources(index, os) {
  const want = os === 'android' ? 'ntfy' : os === 'iphone' ? 'bark' : null;
  if (!want) return [];
  const seen = new Set();
  const sources = [];
  (S.data?.tokens || []).forEach((other, i) => {
    if (i === index || other.state === 'invalid') return;
    const b = other.bark;
    if (!b || !b.bound || b.kind !== want) return;
    const key = b.android?.topic || b.binding;
    if (key && seen.has(key)) return;
    if (key) seen.add(key);
    const label = other.role ? roleName(other.role.label) : (other.name || other.token);
    sources.push({ index: i, label });
  });
  return sources;
}

// The push binding of one account (Bark on an iPhone, ntfy on Android), under the step's text.
function pushBlock(a, index, os) {
  if (!a.bark) return '<p class="muted">这个账号暂时不能绑定推送。</p>';
  if (a.bark.bound) {
    const phone = a.bark.kind === 'ntfy' ? '安卓手机' : 'iPhone';
    const ntfy = a.bark.kind === 'ntfy' ? a.bark.android : null;
    const sub = ntfy ? `<p class="phone-sub">在 ntfy 里点右下角“+”手动添加：主题 <code>${esc(ntfy.topic)}</code> ${copyLink(ntfy.topic, '复制')}，
      勾选“使用其他服务器”，<button class="link" data-copy-phone="push">复制服务器地址</button> 后粘贴</p>` : '';
    return `${sub}<div class="row-actions"><span class="token-text">已绑定 ${phone}</span></div>
      <div class="row-actions"><button class="btn ghost small" data-action="bark_test" data-index="${index}">发测试推送</button>
      <button class="btn ghost small" data-action="bark_unbind" data-index="${index}" data-confirm="解绑后这台${phone}不再收到推送，确定吗？">解绑</button></div>`;
  }
  const sources = reusablePushSources(index, os);
  const reuse = sources.length
    ? `<div class="row-actions">${sources.map((src) => `<button class="btn primary" data-bark-copy="${index}" data-source="${src.index}">直接共用「${esc(src.label)}」的${os === 'android' ? '安卓推送（免重新订阅）' : ' iPhone 推送'}</button>`).join('')}</div>`
    : '';
  if (os === 'android') {
    const cls = sources.length ? 'btn' : 'btn primary';
    const text = sources.length ? '或新建独立安卓推送' : '绑定安卓';
    return `${reuse}<div class="row-actions"><button class="${cls}" data-action="ntfy_bind" data-index="${index}">${text}</button></div>`;
  }
  return `${reuse}<form class="inline-form phone-bark" data-bark-form="${index}"><input type="password" data-bark-input="${index}" spellcheck="false" autocomplete="off" placeholder="粘贴 Bark 里的地址和 Key">
    <button class="btn ${sources.length ? '' : 'primary'}" type="submit">绑定</button></form>`;
}

// The step's screenshots (the server's `pics`), the window's own files: only the names it has, so
// nothing the server sends becomes an address. Each marks in red what to tap; a click shows it big.
const PHONE_PICS = new Set(['bark-home', 'bark-copy', 'sr-scan', 'sr-config', 'sr-connect', 'ntfy-add', 'ntfy-subscribe',
  'ntfy-autostart', 'ntfy-battery', 'v2-scan', 'v2-start']);
function phonePics(step) {
  const names = (Array.isArray(step.pics) ? step.pics : []).filter((name) => PHONE_PICS.has(name));
  if (!names.length) return '';
  return `<div class="phone-pics">${names.map((name) => `<img src="/ui/phone/${name}.webp" alt="图示" title="点击看大图" data-phone-pic="/ui/phone/${name}.webp">`).join('')}
    <p class="small-note muted">照红框点，图上的数字是先后顺序；点图看大图。</p></div>`;
}

// Which step of the phone's guide the player is on, per phone (kept, so the page opens where they were).
function phoneStep(os) { return Number((S.phoneStep || {})[os]) || 0; }

// How a step is confirmed (the server's `check`): the push binding there; the relays seeing the
// phone (the connectivity test, a game connection) or refusing its other apps' connections.
function phoneCheck(step, account, pipes) {
  const line = (cls, text) => `<p class="phone-check ${cls}">${cls === 'ok' ? '✓ ' : cls === 'bad' ? '✗ ' : ''}${esc(text)}</p>`;
  if (step.check === 'push') {
    const bark = account.a.bark;
    if (!bark || !bark.bound) return line('wait', '还没绑定。绑定后手机会收到一条测试通知。');
    return bark.error ? line('bad', `已绑定，但上一条推送失败：${bark.error}`) : line('ok', '已绑定：敌情通知会按“提醒”页的设置推送到这台手机。');
  }
  if (step.check !== 'connect') return '';
  const seen = S.phoneSeen && S.phoneSeen.role === account.a.role.id ? S.phoneSeen.status : undefined;
  if (pipes) return line('ok', `手机已连上：正在经这台电脑转发 ${pipes} 条游戏连接。`);
  if (S.data?.phone?.enroll) return line('bad', '还没有扫码开通手机线路：请先点“上一步”回到扫码步骤，扫完二维码后再来检查。');
  if (seen === undefined) return line('wait', '正在检查手机连上了没有……');
  if (seen === null) return '';  // the server cannot tell
  if (seen.misrouted) return line('bad', '小火箭把其他应用的连接也交给了这个节点，规则没生效：回到上一步，在小火箭“配置”页点这份配置选“使用配置”；首页“全局路由”选“配置”，不要选“代理”。');
  if (seen.game !== null && seen.game < 600) return line('ok', '手机已连上，最近有游戏连接经过中转。');
  if (seen.checked !== null && seen.checked < 600) {
    return seen.check_ok ? line('ok', '手机已连上：连通性测试通过，可以进游戏了。')
      : line('bad', '手机连到了中转，但这台电脑没连上中转：看这个页面顶部的提示。');
  }
  return line('wait', '还没看到手机连上来。照上面做完后，这里每 10 秒自动检查一次。');
}

// While the connect step is shown, ask the server every 10 s what the relays saw of the phone.
let phoneTimer = null;
function watchPhone(on) {
  if (!on) { clearTimeout(phoneTimer); phoneTimer = null; return; }
  if (phoneTimer) return;
  const tick = async () => {
    const account = personalAccount();
    if (S.page !== 'phone' || !account) { phoneTimer = null; return; }
    try {
      const reply = await act('phone_status', { index: account.index }, { quiet: true });
      S.phoneSeen = { role: account.a.role.id, status: reply ? reply.status : null };
    } catch { /* tried again next time */ }
    renderPhone(S.data);
    if (phoneTimer) phoneTimer = setTimeout(tick, 10000);
  };
  phoneTimer = setTimeout(tick, 0);
}

// The QR codes a step shows (the server's `show`), their part of the page and what copying gives.
const PHONE_QR = {
  node: { alt: '节点的二维码', copy: '复制节点链接', keyed: true },
  rules: { alt: '规则的二维码', copy: '复制规则地址' },  // the same for everyone: nothing to reset
  sub: { alt: '订阅的二维码', copy: '复制订阅地址', keyed: true },
};

// The page: the account / phone / step choosers on one line, then the step: its QR code on the
// left (2026-11-07 user: easier on the eye), its text, check and what to do on the right, and
// 上一步 / 下一步 at the card's bottom, where they stay. It fits the window without scrolling.
function iphoneGuideUrl(site) {
  if (!/^https:\/\//.test(site || '')) return '';
  try {
    const u = new URL(site);
    const base = u.pathname.endsWith('/') ? u.pathname : `${u.pathname}/`;
    return `${u.origin}${base}iphone-guide`;
  } catch {
    return '';
  }
}

function renderPhone(d) {
  if (!d) return;
  const p = d.phone || { exits: [] };
  const view = S.phone;
  const accounts = personalAccounts();
  const account = personalAccount();
  const os = S.phoneOs === 'iphone' || S.phoneOs === 'android' ? S.phoneOs : null;
  const forwarding = phoneForwarding(p.exits);
  const problems = phoneProblems(p, forwarding, Boolean(account)).join('');
  if (S.phoneProblems !== problems) { S.phoneProblems = problems; $('phone-status').innerHTML = problems; }
  const pipes = forwarding.pipes;
  const steps = os && view.guide ? view.guide[os] || [] : [];
  const at = Math.min(phoneStep(os), Math.max(steps.length - 1, 0));
  const step = steps[at];
  watchPhone(S.page === 'phone' && Boolean(account) && step?.check === 'connect');
  const qrPart = step && PHONE_QR[step.show] ? step.show : null;
  const { key: _drawn, ...shown } = view;
  const key = JSON.stringify([shown, accounts.map(({ a }) => [a.role.id, a.bark?.bound, a.bark?.kind, a.bark?.binding, a.site]), account?.a.role.id, account?.a.bark, account?.a.site, os, pipes, S.phoneStep, S.phoneSeen]);
  if (key === view.key) return;
  const box = $('phone-box');
  if (!account) {
    view.key = key;
    const hasTokens = Boolean((d.tokens || []).length);
    box.innerHTML = hasTokens
      ? `<div class="card guide-card"><h3>先登录一次游戏</h3>
          <p>直接登录一次《率土之滨》（已在游戏里请退出重登），认出角色后就能在这里按步骤配置用手机玩并收通知。</p>
          <div class="row-actions"><button class="btn ghost" type="button" data-goto="accounts">查看账号状态</button></div></div>`
      : `<div class="card guide-card"><h3>先一键加入，再设置手机</h3>
          <p>点下方「一键加入」，登录一次游戏后就能在这里按步骤配置用手机玩并收通知。</p>
          <div class="row-actions"><button class="btn primary" type="button" data-action="join_public">一键加入</button></div></div>`;
    return;
  }
  if (view.role !== account.a.role.id || (!view.guide && view.problem === undefined && !view.error && !view.loading)) { loadPhone(); return; }
  if (qrPart && !(view.parts || {})[qrPart] && !view.loading && !view.error && !view.problem) { loadPhone(qrPart); return; }
  view.key = key;
  const typed = [...document.querySelectorAll('#phone-box [data-bark-input]')].map((input) => input.value)[0] || '';
  const chips = (name, items) => `<div class="vfilter"><span>${name}</span><div class="chips">${items}</div></div>`;
  const who = accounts.length > 1 ? chips('账号', accounts.map(({ a }) =>
    `<button class="chip${a.role.id === account.a.role.id ? ' active' : ''}" data-phone-role="${esc(a.role.id)}">${esc(roleName(a.role.label))}</button>`).join('')) : '';
  const phones = chips('手机', [['iphone', 'iPhone'], ['android', '安卓']].map(([id, label]) =>
    `<button class="chip${os === id ? ' active' : ''}" data-phone-os="${id}">${label}</button>`).join(''));
  const dots = steps.length ? `<div class="phone-dots">${steps.map((st, i) => `<button class="phone-dot${i === at ? ' active' : ''}${i < at ? ' done' : ''}" data-phone-step="${i}" title="${esc(st.title)}">${i + 1}</button>`).join('')}</div>` : '';
  const multiNote = accounts.length > 1
    ? '<p class="phone-multi-note muted">同一台电脑的多个账号共用一个手机节点即可，无需每个号都重复扫码；只需在第 1 步给每个账号绑定推送。</p>' : '';
  const guideUrl = os === 'iphone' ? iphoneGuideUrl(account.a.site) : '';
  const guideBar = guideUrl
    ? `<div class="phone-guide-bar"><a class="btn primary small" href="${esc(guideUrl)}" target="_blank" rel="noopener">打开苹果必看避坑指南（图文）</a>`
      + `<button class="btn ghost small" type="button" data-copy-text="${esc(guideUrl)}">复制指南链接</button>`
      + '<span class="muted">专属链接，可发到自己手机对照查看（别外传）</span></div>'
    : '';
  const bar = `<div class="phone-bar">${who}${phones}${dots}</div>${multiNote}${guideBar}`;
  let body;
  if (view.error) body = banner('warn', 'info', `${esc(view.error)}`, '<button class="btn" data-phone-retry="1">重试</button>');
  else if (view.problem) body = banner('warn', 'info', esc(view.problem));
  else if (!view.guide) body = '<div class="card empty">正在读取…</div>';
  else if (!os) body = `<div class="card guide-card">
    <h3>选择你的手机</h3>
    <p>用手机玩需要<b>推送软件</b>（收通知）和<b>连接软件</b>（把手机游戏数据经电脑上报）两个软件配合使用，缺一不可：选好手机后请按步骤一直做到最后一步。</p>
    <p class="muted">iPhone 用 Bark + 小火箭（Shadowrocket）；安卓用 ntfy + v2rayNG（手机玩时电脑保持开机并运行本程序）。</p>
    <div class="row-actions">
      <button class="btn primary" type="button" data-phone-os="iphone">我是 iPhone</button>
      <button class="btn primary" type="button" data-phone-os="android">我是安卓手机</button>
    </div></div>`;
  else if (!step) body = banner('warn', 'info', '服务器还没有这种手机的步骤，请稍后再试。');
  else {
    let media = '', extra = '';
    if (qrPart) {
      const part = view.parts[qrPart];
      media = part && part.qr ? `<img class="qr" alt="${PHONE_QR[qrPart].alt}" src="${svgImage(part.qr)}">`
        : part ? '<div class="qr-none">服务器没给二维码，复制下面的地址到手机上导入</div>' : '<div class="qr-none"><span class="spin dark"></span></div>';
      extra = part?.copy ? `<p class="phone-links"><button class="link" data-copy-phone="${esc(part.copy)}">${PHONE_QR[qrPart].copy}</button>（手机上扫不了码时用）</p>` : '';
      if (part?.selection) extra += `<p class="muted">本机测速 ${esc(part.selection.ms)} ms</p>`;
      if (PHONE_QR[qrPart].keyed && (part || view.progress)) {
        const disabled = view.loading ? ' disabled' : '';
        extra += `<p><button class="btn" data-phone-refresh="${qrPart}"${disabled}>更换线路 / 重置二维码</button></p>`;
        if (view.progress) extra += `<p role="status"><span class="spin dark"></span> ${esc(view.progress)}</p>`;
        else if (view.feedback?.part === qrPart) extra += `<p role="status">${esc(view.feedback.text)}</p>`;
      }
    } else if (step.show === 'push') extra = pushBlock(account.a, account.index, os);
    body = `<div class="card phone-step${media ? '' : ' single'}">
      <div class="phone-step-body">${media ? `<div class="phone-step-media">${media}</div>` : ''}
        <div class="phone-step-text"><h3><span class="step-no">${at + 1}</span>${esc(step.title)}</h3><p>${esc(step.text)}</p>
          ${phoneCheck(step, account, pipes)}${extra}${phonePics(step)}</div></div>
      <div class="phone-step-nav"><button class="btn ghost" data-phone-step="${at - 1}"${at ? '' : ' disabled'}>上一步</button>
        <span class="muted">第 ${at + 1} / ${steps.length} 步</span>
        <button class="btn primary${at < steps.length - 1 ? '' : ' invisible'}" data-phone-step="${at + 1}">下一步</button></div></div>`;
  }
  box.innerHTML = bar + body;
  document.querySelectorAll('#phone-box [data-bark-input]').forEach((input) => { input.value = typed; });
}


async function phoneClick(event) {
  if (S.page !== 'phone') return false;
  const phoneCopy = event.target.closest('[data-copy-phone]');
  if (phoneCopy) {
    try {
      const text = await act('phone_copy', { index: personalAccount().index, handle: phoneCopy.dataset.copyPhone }, { quiet: true });
      await navigator.clipboard.writeText(text);
      toast('已复制');
    } catch { toast('复制失败，请刷新后重试', true); }
    return true;
  }
  const copy = event.target.closest('[data-copy-text]');
  if (copy) {
    try { await navigator.clipboard.writeText(copy.dataset.copyText); toast('已复制'); }
    catch { toast('复制失败', true); }
    return true;
  }
  const pic = event.target.closest('[data-phone-pic]');
  if (pic) { chatViewer(pic.dataset.phonePic); return true; }
  const stepButton = event.target.closest('[data-phone-step]');
  if (stepButton && !stepButton.disabled) {
    S.phoneStep = { ...(S.phoneStep || {}), [S.phoneOs]: Math.max(0, Number(stepButton.dataset.phoneStep)) };
    store.set('phoneStep', S.phoneStep);
    renderPhone(S.data);
    return true;
  }
  const phone = event.target.closest('[data-phone-os]');
  if (phone) {
    S.phoneOs = phone.dataset.phoneOs;
    store.set('phoneOs', S.phoneOs);
    renderPhone(S.data);
    return true;
  }
  const role = event.target.closest('[data-phone-role]');
  if (role) {
    S.personalRole = Number(role.dataset.phoneRole);
    store.set('personalRole', S.personalRole);
    for (const name of PERSONAL) S.personal[name] = { query: {} };
    const picked = personalAccounts().find(({ a }) => a.role.id === S.personalRole);
    if (picked && (!picked.a.bark || !picked.a.bark.bound) && (S.phoneOs === 'iphone' || S.phoneOs === 'android')) {
      S.phoneStep = { ...(S.phoneStep || {}), [S.phoneOs]: 0 };
      store.set('phoneStep', S.phoneStep);
    }
    S.phone = {};
    loadPhone();
    return true;
  }
  const copyPush = event.target.closest('[data-bark-copy]');
  if (copyPush) {
    try {
      await withBusy(copyPush, '绑定中', () => act('bark_copy', {
        index: Number(copyPush.dataset.barkCopy),
        source: Number(copyPush.dataset.source),
      }));
      toast('已共用手机推送，手机无需重复设置');
      S.accountsKey = '';
      renderPhone(S.data);
    } catch { /* act said why */ }
    return true;
  }
  const switchLine = event.target.closest('[data-phone-switch]');
  if (switchLine) {
    if (S.phone.loading) return true;
    const account = personalAccount();
    if (!account) return true;
    if (!confirm('确定更换线路并重置二维码吗？旧的手机节点和订阅将失效，换完后请先删掉手机里旧的“率土战局”再重新扫码。')) return true;
    let os = S.phoneOs === 'iphone' || S.phoneOs === 'android' ? S.phoneOs : null;
    if (!os) {
      os = account.a.bark?.kind === 'ntfy' ? 'android' : 'iphone';
      S.phoneOs = os;
      store.set('phoneOs', os);
    }
    const targetPart = os === 'android' ? 'sub' : 'node';
    const steps = S.phone.guide?.[os] || [];
    const targetIdx = steps.findIndex((st) => st.show === targetPart);
    if (targetIdx >= 0) {
      S.phoneStep = { ...(S.phoneStep || {}), [os]: targetIdx };
      store.set('phoneStep', S.phoneStep);
    }
    loadPhone(targetPart, true, true);
    return true;
  }
  const refresh = event.target.closest('[data-phone-refresh]');
  if (refresh) {
    if (S.phone.loading) return true;
    if (confirm('确定更换线路并重置二维码吗？旧的手机节点和订阅将失效，换完后请先删掉手机里旧的“率土战局”再重新扫码。')) {
      loadPhone(refresh.dataset.phoneRefresh, true, true);
    }
    return true;
  }
  if (event.target.closest('[data-phone-retry]')) { S.phone.error = null; renderPhone(S.data); return true; }
  return false;
}

function renderSettings(d) {
  const s = d.settings;
  const autostart = $('set-autostart');
  autostart.checked = s.autostart;
  autostart.disabled = !s.autostart_available;
  autostart.closest('.setting').title = s.autostart_available ? '' : '只有打包好的 Windows 程序可以设置';
  $('set-keep').checked = s.keep_running;
  const mode = s.capture_mode || (s.dumpcap ? 'dumpcap' : 'none');
  const autostartDesc = $('autostart-desc');
  if (autostartDesc) {
    autostartDesc.textContent = mode === 'pktmon'
      ? '登录 Windows 后自动在后台开始上报，不弹窗口（使用内置抓包时开机会弹一次权限确认，安装 Wireshark 可免弹窗）。'
      : '登录 Windows 后自动在后台开始上报，不弹窗口；这样启动时，关掉窗口也不会停。';
  }
  $('capture-mode').textContent = mode === 'pktmon'
    ? 'Windows 内置抓包（免装 Wireshark，仅首次启动时在系统权限弹窗点“是”）'
    : mode === 'dumpcap' ? 'Wireshark（dumpcap，免权限弹窗）'
    : '没有找到可用的抓包组件，请安装 Wireshark';
  const backendBox = $('set-capture-backend');
  if (backendBox) {
    const canSwitch = Boolean(s.windows && s.pktmon);
    backendBox.classList.toggle('hidden', !canSwitch);
    const chosen = s.capture_backend || 'auto';
    backendBox.querySelectorAll('input').forEach((input) => {
      input.checked = input.value === chosen;
      input.disabled = input.value === 'dumpcap' && !s.dumpcap;
      input.closest('.option').classList.toggle('active', input.checked);
    });
  }
  $('dumpcap-path').textContent = s.dumpcap ? `${s.dumpcap}${s.dumpcap_picked ? '（手动选择）' : '（自动找到）'}`
    : s.pktmon ? '未安装（当前使用 Windows 内置抓包，无需安装）' : '没有找到，请安装 Wireshark 或手动选择';
  $('forget-dumpcap').classList.toggle('hidden', !s.dumpcap_picked);
  $('pick-dumpcap').disabled = !s.windows;
}

function renderChecks(d) {
  const row = (ok, name, text) => `<div class="check-row ${ok === null ? 'unknown' : ok ? 'ok' : 'bad'}"><i>${icon(ok === null ? 'question' : ok ? 'check' : 'cross')}</i><b>${name}</b><span>${esc(text)}</span></div>`;
  const accounts = d.tokens;
  const offline = accounts.length && accounts.every((a) => a.state === 'offline');
  const serverOk = !offline && accounts.some((a) => a.state !== 'checking');
  const hasOk = accounts.some((a) => a.state === 'ok');
  const accountOk = accounts.length
    ? (hasOk && accounts.every((a) => a.state === 'ok' || isNeedLogin(a)) ? true
      : accounts.every((a) => a.state === 'checking') ? null : false)
    : false;
  const accountText = accounts.length
    ? accounts.map((a) => `${accountDisplay(a)} ${accountState(a)[0]}`).join('；')
    : '还没有添加账号';
  const mode = d.settings.capture_mode || (d.settings.dumpcap ? 'dumpcap' : 'none');
  const netText = mode === 'pktmon' ? 'Windows 内置抓包（无需 Wireshark）'
    : d.settings.dumpcap || '没有找到可用的抓包组件（Wireshark）';
  const rows = [
    row(serverOk ? true : offline ? false : null, '服务器', offline ? '连接异常' : serverOk ? '已连接' : '未检查'),
    row(accountOk, '账号', accountText),
    row(mode !== 'none', '网络组件', netText),
    row(d.capture.state === 'running' ? true : d.capture.state === 'error' ? false : null, '上报', d.capture.state === 'running' ? '运行中' : d.capture.error || '未运行'),
    row(d.stats.connections > 0 ? true : null, '连接', d.stats.connections > 0 ? `${d.stats.connections} 条` : '最近 5 分钟没有看到游戏连接（没在玩游戏时正常）'),
  ];
  const html = rows.join('');
  if ($('checks').dataset.html !== html) { $('checks').innerHTML = html; $('checks').dataset.html = html; }
}

function appendLogs(lines) {
  const box = $('log');
  const fragment = document.createDocumentFragment();
  for (const line of lines) {
    const div = document.createElement('div');
    div.className = line.level === 'info' ? '' : line.level;
    div.innerHTML = `<span class="t">${clock(line.time)}</span>${esc(line.text)}`;
    fragment.append(div);
  }
  box.append(fragment);
  while (box.childElementCount > 1000) box.firstElementChild.remove();
  if ($('log-follow').checked) box.scrollTop = box.scrollHeight;
}

// ---------------------------------------------------------------- 群聊

const CHAT_KEEP = 500;  // messages the page holds; older ones are asked for again
const chatSeenKey = () => `chatSeen:${S.chat.account}`;
function takeChat(chat) {
  if (!chat || !Array.isArray(chat.messages)) return;
  if ((chat.account || '') !== S.chat.account) {
    closeChatAt();
    const stale = S.chat.c !== 0;
    Object.assign(S.chat, { account: chat.account || '', messages: [], c: 0, more: false, key: '', bottom: true });
    S.chat.seen = store.get(chatSeenKey(), store.get('chatSeen', 0));  // before v1.13.2: one for all
    if (stale) { schedule(); return; }  // asked after the other account's: ask again for the newest
  }
  const first = !S.chat.c;
  const fresh = chat.messages.filter((m) => m.seq > S.chat.c);
  if (fresh.length) {
    S.chat.messages.push(...fresh);
    S.chat.c = fresh[fresh.length - 1].seq;
  }
  // Read past the newest this account has: not its own (the "one for all" of before v1.13.2, on a
  // new account), and no message would count as unread until the numbers caught up with it.
  if (S.chat.seen > S.chat.c) { S.chat.seen = S.chat.c; store.set(chatSeenKey(), S.chat.c); }
  // Recalled since the page got them (chat.py Chat._forget): shown recalled in place.
  const recalled = new Set(chat.recalled || []);
  for (const m of S.chat.messages) {
    if (recalled.has(m.seq) && !m.recalled) Object.assign(m, { recalled: true, text: '撤回了一条消息', image: undefined });
  }
  S.chat.recalled = recalled.size;
  if (first) S.chat.more = chat.oldest != null && S.chat.messages.length > 0 && chat.oldest < S.chat.messages[0].seq;
  if (S.chat.messages.length > CHAT_KEEP) { S.chat.messages.splice(0, S.chat.messages.length - CHAT_KEEP); S.chat.more = true; }
}
const CHAT_STATES = {
  online: (c) => [c.online != null ? `在线 ${c.online} 人` : '已连接', ''],
  connecting: () => ['连接中…', ''],
  offline: (c) => [c.error || '连不上群聊，稍后自动重连', 'err'],
  unavailable: () => ['添加账号并登录游戏后就能群聊', 'err'],
};
function chatClock(seconds) {
  const date = new Date(seconds * 1000), now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (date.toDateString() === now.toDateString()) return time;
  return `${date.getFullYear() !== now.getFullYear() ? date.getFullYear() + '年' : ''}${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
}
// A special avatar the administrator gave (server 2026-11-13): drawn from the server's data (chat.avatar_of
// kept only what is right), so a new look needs no new client. The CSP drops style attributes: the
// colours go on as CSS variables once the list is drawn (chatLooks), by the index in data-look.
const AVATAR_FX = { pulse: 'av-pulse 2.4s ease-in-out infinite', float: 'av-float 3s ease-in-out infinite',
  rainbow: 'av-rainbow 6s linear infinite', shine: 'av-shine 3.2s ease-in-out infinite' };
function lookAvatar(look, shown, looks) {
  const index = looks.push(look) - 1;
  const cls = ['av', 'custom', `shape-${look.shape || 'square'}`, ...(look.fx || []).map((n) => `fx-${n}`),
    ...(look.badge && look.badge_pos === 'top' ? ['badge-top'] : [])];
  const badge = look.badge ? ` data-badge="${esc(look.badge)}"` : '';
  return `<span class="${cls.join(' ')}${look.badge ? ' badged' : ''}" data-look="${index}"${badge}${look.tag ? ` title="${esc(look.tag)}"` : ''}>${esc(look.text || shown || '?')}</span>`;
}
function chatLooks(list, looks) {
  if (!looks.length) return;
  for (const node of list.querySelectorAll('[data-look]')) {
    const look = looks[Number(node.dataset.look)];
    if (!look) continue;
    if (node.classList.contains('av')) {
      const bg = look.bg || [];
      if (bg.length) node.style.setProperty('--av-bg', bg.length === 1 ? bg[0] : `linear-gradient(135deg, ${bg.join(', ')})`);
      if (look.fg) node.style.setProperty('--av-fg', look.fg);
      if (look.glow) node.style.setProperty('--av-glow', look.glow);
      if (look.badge_bg) node.style.setProperty('--av-badge-bg', look.badge_bg);
      if (look.badge_fg) node.style.setProperty('--av-badge-fg', look.badge_fg);
      const shadow = ['0 0 0 2px var(--av-gap)'];
      if (look.ring) shadow.push(`0 0 0 4px ${look.ring}`);
      if (look.ring2) shadow.push(`0 0 0 ${look.ring ? 6 : 4}px ${look.ring2}`);
      if (look.glow) shadow.push(`0 0 12px 3px ${look.glow}`);
      node.style.setProperty('--av-shadow', shadow.join(', '));
      const moves = (look.fx || []).map((n) => AVATAR_FX[n]).filter(Boolean);
      if (moves.length) node.style.animation = moves.join(', ');
    } else {
      if (look.tag_bg) node.style.background = look.tag_bg;
      if (look.tag_fg) node.style.color = look.tag_fg;
    }
  }
}
function avatar(m, looks) {
  const { name, official, level, staff } = m;
  if (official) return '<span class="av official" title="率土战局官方">率</span>';
  const text = String(name);
  const shown = text.includes('的') ? text.split('的').pop()[0] : text[0];
  if (m.avatar) return lookAvatar(m.avatar, shown, looks);
  // A 管理员 (2026-11-12): round, its own colours and a star, apart from the level-3 players it is sent as.
  if (staff) return `<span class="av staff" title="管理员">${esc(shown || '?')}</span>`;
  const lv = Number.isInteger(level) && level >= 1 && level <= 3 ? ` lv${level}` : '';
  let hash = 0;
  for (const ch of text) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return `<span class="av c${hash % 6}${lv}">${esc(shown || '?')}</span>`;
}
function renderChat(d) {
  const c = d.chat || { state: 'connecting' };
  const [stateText, stateClass] = (CHAT_STATES[c.state] || CHAT_STATES.connecting)(c);
  $('chat-state').textContent = stateText;
  $('chat-state').className = stateClass;
  // One's own name in the bar above the messages, always in sight (2026-11-08 players did not know
  // theirs: it was a line above the oldest message, scrolled away as the chat opens at the newest).
  const canRename = c.state === 'online' && c.can_rename === true;
  const renameBtn = canRename
    ? ' <button class="link chat-rename-btn" id="chat-rename-open" type="button" data-chat-rename="1" title="每个网易账号仅可修改一次昵称">修改昵称</button>'
    : '';
  const me = c.name ? `我在群里叫 <strong>${esc(c.name)}</strong>${renameBtn}` : '';
  if ($('chat-me').innerHTML !== me) $('chat-me').innerHTML = me;
  if (!canRename && $('chat-rename-modal') && !$('chat-rename-modal').hidden) closeChatRename();
  // The note the server pins above the room's messages (2026-11-15: how to give feedback).
  const pinned = c.pinned ? `📌 ${c.pinned}` : '';
  if ($('chat-pinned').textContent !== pinned) $('chat-pinned').textContent = pinned;
  $('chat-pinned').hidden = !pinned;
  // Which account speaks (2026-10-31 user: testing with another account without removing one).
  const choices = (c.choices || []).filter((index) => d.tokens[index]);
  const whoKey = JSON.stringify([choices, c.using, choices.map((index) => d.tokens[index].role?.label || d.tokens[index].name || '')]);
  if (whoKey !== S.chat.whoKey) {
    S.chat.whoKey = whoKey;
    $('chat-who').innerHTML = choices.length > 1 ? `<span>用哪个账号聊</span><div class="chips">${choices.map((index) => {
      const a = d.tokens[index];
      return `<button class="chip${index === c.using ? ' active' : ''}" data-chat-use="${index}">${esc(a.role ? roleName(a.role.label) : a.name || a.token)}</button>`;
    }).join('')}</div>` : '';
  }
  // @ pushes (2026-11-12): an admin's @ always reaches the phone; another player's only when switched on.
  $('chat-opts').hidden = c.state !== 'online' || typeof c.mention_push !== 'boolean';
  if (!S.busy.has('chat-mention')) $('chat-mention').checked = c.mention_push === true;
  $('chat-mention').disabled = !c.phone;
  // Said on hovering 通知提醒, not beside it (2026-11-13 user).
  $('chat-mention-tip').title = c.phone ? '勾选后其他成员 @ 你时也推送到手机；管理员 @ 你一定会推送' : '先在“手机”页绑定手机，@ 你时才能推送';
  const canSend = c.state === 'online';
  $('chat-text').disabled = !canSend;
  $('chat-at-button').disabled = !canSend;
  if (!canSend) closeChatAt();
  if (!S.busy.has('chat')) $('chat-submit').disabled = !canSend;
  $('chat-image-button').disabled = !canSend;
  const list = $('chat-list'), messages = S.chat.messages;
  const last = messages.length ? messages[messages.length - 1].seq : 0;
  if (last > S.chat.seen) { S.chat.seen = last; store.set(chatSeenKey(), last); }
  if (S.page === 'chat' && !document.hidden) chatReportPresence(false);
  const key = `${messages.length}:${messages[0]?.seq}:${last}:${S.chat.more}:${S.chat.loading}:${c.name}:${S.chat.gone.size}:${S.chat.recalled}:${c.admin}`;
  if (key === S.chat.key) return;
  S.chat.key = key;
  const atBottom = S.chat.bottom || list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  const parts = [], looks = [];
  if (S.chat.more) parts.push(`<button class="link chat-more" data-chat-older="1">${S.chat.loading ? '加载中…' : '查看更早的消息'}</button>`);
  let previous = 0;
  for (const m of messages) {
    if (m.time - previous > 300) parts.push(`<div class="chat-time">${esc(chatClock(m.time))}</div>`);
    previous = m.time;
    if (m.recalled) { parts.push(`<div class="chat-tip">${m.mine ? '你' : esc(m.name)}撤回了一条消息</div>`); continue; }
    // One's own within the server's minutes (said in hello), any for an admin; a late one the server refuses.
    const recall = m.id && (c.admin || (m.mine && c.recall && Date.now() / 1000 - m.time < c.recall))
      ? `<button class="link recall" data-chat-recall="${m.id}" data-mine="${m.mine ? 1 : ''}">撤回</button>` : '';
    const at = !m.mine && c.name && m.text.includes(`@${c.name}`);  // someone @s me
    parts.push(`<div class="msg${m.mine ? ' mine' : ''}${m.official ? ' official' : ''}${at ? ' at' : ''}">${avatar(m, looks)}<div class="col"><span class="who">${esc(m.name)}${m.official ? '<b class="tag-official">官方</b>' : m.staff ? '<b class="tag-staff">管理员</b>' : ''}${!m.official && m.avatar?.tag ? `<b class="tag-av" data-look="${looks.length - 1}">${esc(m.avatar.tag)}</b>` : ''}</span>${chatBody(m)}${recall}</div></div>`);
  }
  if (!messages.length) parts.push('<div class="empty">还没有消息。打个招呼吧</div>');
  list.innerHTML = parts.join('');
  chatLooks(list, looks);
  if (atBottom) list.scrollTop = list.scrollHeight;
  S.chat.bottom = false;
}
// Images and emoji as in WeChat / WeCom (2026-11-11 user): images pasted, dropped or picked wait above the
// input as thumbnails and go with 发送 (each its own message, before the text); the emoji panel puts
// one at the cursor and closes, the latest picks first next time.
const CHAT_IMAGE_MAX = 1000 * 1024;  // the server takes 1 MB
const CHAT_ANIMATED_MAX = 2 * 1024 * 1024;  // a 动图 is sent as it is, up to 2 MB (2026-11-12)
// Whether an image file moves (a GIF of several frames, an animated WebP or PNG): sent as it is, never made still.
async function chatAnimated(file) {
  if (!['image/gif', 'image/webp', 'image/png'].includes(file.type)) return false;
  const bytes = new Uint8Array(await file.slice(0, Math.min(file.size, CHAT_ANIMATED_MAX + 1)).arrayBuffer());
  const text = (from, to) => String.fromCharCode(...bytes.subarray(from, to));
  if (file.type === 'image/gif') {
    let frames = 0;
    for (let i = 0; i + 2 < bytes.length && frames < 2; i += 1) if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 0x04) frames += 1;
    return frames > 1;
  }
  if (file.type === 'image/webp') return text(12, 16) === 'VP8X' && (bytes[20] & 0x02) !== 0;
  for (let i = 8; i + 8 <= bytes.length;) {  // PNG chunks: acTL comes before the first IDAT
    const length = ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
    const kind = text(i + 4, i + 8);
    if (kind === 'acTL') return true;
    if (kind === 'IDAT') return false;
    i += 12 + length;
  }
  return false;
}
const CHAT_IMAGE_SIDE = 1920;
const CHAT_IMAGES_AT_ONCE = 9;
const CHAT_SEND_GAP = 1100;  // ms between two messages: the server takes one a second
const CHAT_EMOJI = ('😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 😉 😌 😍 🥰 😘 😋 😛 😜 🤪 😎 🤩 🥳 😏 😒 😞 😔 😟 '
  + '😕 🙁 😣 😖 😫 😩 🥺 😢 😭 😤 😠 😡 🤬 🤯 😳 🥵 🥶 😱 😨 😰 😥 😓 🤗 🤔 🤭 🤫 😶 😐 😑 😬 🙄 '
  + '😯 😮 😲 🥱 😴 🤤 😪 😵 🤐 🥴 🤢 🤮 🤧 😷 🤒 🤕 🤑 🤠 😈 👿 💩 👻 💀 🤡 🙈 🙉 🙊 👍 👎 👌 ✌️ 🤞 '
  + '🤝 👏 🙌 🙏 💪 👊 ✊ 👋 🤙 👉 👆 ❤️ 💔 💯 🔥 🎉 ✨ ⭐ 🌹 🍺 ☕ 🎁 💰 ⚔️ 🛡️ 🏹 🐴 🏰 🚩 ✅ ❌ ❓ ❗').split(' ');
const chatPending = [];  // { file, url } waiting for 发送
function chatImageSize(w, h, side = 240) {
  const scale = Math.min(1, side / w, side / h);
  return [Math.max(40, Math.round(w * scale)), Math.max(40, Math.round(h * scale))];
}
function chatBody(m) {
  if (!m.image) return `<div class="bubble">${esc(m.text)}</div>`;
  if (S.chat.gone.has(m.image.name)) return '<div class="bubble gone">[图片已过期]</div>';
  const [width, height] = chatImageSize(m.image.w, m.image.h);
  const src = `/api/chat-image/${encodeURIComponent(m.image.name)}`;
  return `<div class="bubble pic"><img class="chat-img" src="${esc(src)}" width="${width}" height="${height}" alt="图片" title="点击查看大图" data-chat-view="${esc(src)}" data-image="${esc(m.image.name)}"></div>`;
}
// An image the page cannot show (gone after a week): said so, and not asked for again at every render.
$('chat-list').addEventListener('error', (event) => {
  const name = event.target?.dataset?.image;
  if (name && !S.chat.gone.has(name)) { S.chat.gone.add(name); render(); }
}, true);
function chatViewer(src) {
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = (event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } };
  const overlay = document.createElement('div');
  overlay.className = 'chat-viewer';
  overlay.title = '点击关闭';
  const image = document.createElement('img');
  image.src = src;
  image.alt = '图片';
  overlay.append(image);
  overlay.addEventListener('click', close);
  document.addEventListener('keydown', onKey, true);
  document.body.append(overlay);
}
// As it is sent: a GIF small enough kept (it moves), the rest drawn again as WebP, at most
// CHAT_IMAGE_SIDE a side and CHAT_IMAGE_MAX bytes -> { blob, w, h }.
async function chatShrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const node = new Image();
      node.onload = () => resolve(node);
      node.onerror = () => reject(new Error('这个文件不是图片，或者打不开'));
      node.src = url;
    });
    const w = image.naturalWidth, h = image.naturalHeight;
    if (!w || !h) throw new Error('这个文件不是图片，或者打不开');
    if (await chatAnimated(file)) {
      if (file.size > CHAT_ANIMATED_MAX) throw new Error('动图太大了，最多 2 MB');
      return { blob: file, w, h };
    }
    if (file.type === 'image/gif' && file.size <= CHAT_IMAGE_MAX) return { blob: file, w, h };
    let side = Math.min(CHAT_IMAGE_SIDE, Math.max(w, h));
    for (let quality = 0.85; ; quality -= 0.15) {
      const scale = side / Math.max(w, h);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      let blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
      if (!blob || blob.type !== 'image/webp') blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (!blob) throw new Error('图片处理失败');
      if (blob.size <= CHAT_IMAGE_MAX) return { blob, w: canvas.width, h: canvas.height };
      if (quality < 0.5) { side = Math.round(side * 0.7); quality = 1; }
      if (side < 200) throw new Error('图片太大了');
    }
  } finally { URL.revokeObjectURL(url); }
}
function chatBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1] || '');
    reader.onerror = () => reject(new Error('图片读取失败'));
    reader.readAsDataURL(blob);
  });
}
function chatDrawPending() {
  const box = $('chat-pending');
  box.hidden = !chatPending.length;
  box.replaceChildren(...chatPending.map((item) => {
    const node = document.createElement('div');
    node.className = 'chat-pending-item';
    const image = document.createElement('img');
    image.src = item.url;
    image.alt = '待发送的图片';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'chat-pending-remove';
    remove.title = remove.ariaLabel = '不发这张';
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      URL.revokeObjectURL(item.url);
      chatPending.splice(chatPending.indexOf(item), 1);
      chatDrawPending();
    });
    node.append(image, remove);
    return node;
  }));
}
function chatAddImages(list) {
  const images = [...list].filter((f) => f.type.startsWith('image/'));
  if (list.length && !images.length) toast('只能发图片', true);
  for (const file of images) {
    if (chatPending.length >= CHAT_IMAGES_AT_ONCE) { toast(`一次最多 ${CHAT_IMAGES_AT_ONCE} 张`, true); break; }
    chatPending.push({ file, url: URL.createObjectURL(file) });
  }
  chatDrawPending();
  $('chat-text').focus();
}
function chatRecent() {
  const kept = store.get('chatEmojiRecent', []);
  return Array.isArray(kept) ? kept.filter((e) => CHAT_EMOJI.includes(e)).slice(0, 8) : [];
}
function chatEmojiPanel() {
  const grid = (list) => `<div class="chat-emoji-grid">${list.map((e) => `<button type="button" class="chat-emoji-item" data-emoji="${esc(e)}">${esc(e)}</button>`).join('')}</div>`;
  const recent = chatRecent();
  $('chat-emoji').innerHTML = (recent.length ? `<div class="chat-emoji-title">最近使用</div>${grid(recent)}` : '')
    + `<div class="chat-emoji-title">所有表情</div>${grid(CHAT_EMOJI)}`;
}
function chatInsert(emoji) {
  const input = $('chat-text');
  const start = input.selectionStart ?? input.value.length, end = input.selectionEnd ?? start;
  input.value = input.value.slice(0, start) + emoji + input.value.slice(end);
  input.selectionStart = input.selectionEnd = start + emoji.length;
  store.set('chatEmojiRecent', [emoji, ...chatRecent().filter((e) => e !== emoji)].slice(0, 8));
  $('chat-emoji').hidden = true;
  chatCount();
  input.focus();
}
$('chat-emoji-button').addEventListener('click', (event) => {
  event.stopPropagation();
  const panel = $('chat-emoji');
  const opening = panel.hidden;
  if (opening) chatEmojiPanel();
  panel.hidden = !opening;
  if (opening) panel.scrollTop = 0;  // the recent ones in sight (a hidden panel keeps no scroll)
});
$('chat-emoji').addEventListener('click', (event) => {
  event.stopPropagation();
  const item = event.target.closest('[data-emoji]');
  if (item) chatInsert(item.dataset.emoji);
});
document.addEventListener('click', () => { $('chat-emoji').hidden = true; });
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    $('chat-emoji').hidden = true;
    if ($('chat-rename-modal') && !$('chat-rename-modal').hidden) closeChatRename();
  }
});
function openChatRename() {
  const modal = $('chat-rename-modal'), input = $('chat-rename-input'), err = $('chat-rename-err');
  if (!modal || !input) return;
  input.value = '';
  if (err) { err.textContent = ''; err.hidden = true; }
  modal.hidden = false;
  if (typeof input.focus === 'function') input.focus();
}
function closeChatRename() {
  const modal = $('chat-rename-modal'), err = $('chat-rename-err');
  if (modal) modal.hidden = true;
  if (err) { err.textContent = ''; err.hidden = true; }
}
async function submitChatRename() {
  if (S.busy.has('chat-rename')) return;
  const input = $('chat-rename-input'), err = $('chat-rename-err'), btn = $('chat-rename-submit');
  const name = (input?.value || '').trim();
  const showErr = (msg) => { if (err) { err.textContent = msg; err.hidden = !msg; } };
  if (!name) return showErr('请输入新昵称');
  if (name.length < 2 || name.length > 12) return showErr('昵称要 2–12 个字');
  showErr('');
  S.busy.add('chat-rename');
  try {
    const r = await withBusy(btn, '修改中', () => act('chat_rename', { name }));
    if (S.data?.chat && r && r.name) {
      S.data.chat.name = r.name;
      S.data.chat.can_rename = r.can_rename === true;
      for (const m of S.chat.messages) if (m.mine) m.name = r.name;
      S.chat.key = '';
    }
    closeChatRename();
    render();
    toast(`昵称已修改为「${(r && r.name) || name}」`);
  } catch (error) {
    showErr((error && error.message) || '修改失败，稍后再试');
  } finally {
    S.busy.delete('chat-rename');
  }
}
$('chat-rename-cancel')?.addEventListener('click', closeChatRename);
$('chat-rename-modal')?.addEventListener('click', (event) => {
  if (event.target === $('chat-rename-modal')) closeChatRename();
});
$('chat-image-button').addEventListener('click', () => $('chat-file').click());
$('chat-mention').addEventListener('change', async () => {
  const on = $('chat-mention').checked;
  S.busy.add('chat-mention');
  try { await act('chat_mention_push', { on }); } catch { $('chat-mention').checked = !on; } finally { S.busy.delete('chat-mention'); }
});
$('chat-file').addEventListener('change', () => { chatAddImages($('chat-file').files); $('chat-file').value = ''; });
// A screenshot or a copied image pasted: only when no text comes with it (a spreadsheet's cells also give a picture).
$('chat-text').addEventListener('paste', (event) => {
  const files = [...(event.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
  if (files.length && !event.clipboardData.getData('text/plain')) { event.preventDefault(); chatAddImages(files); }
});
// A file dropped anywhere would otherwise open in the window in place of the page.
document.addEventListener('dragover', (event) => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); });
document.addEventListener('drop', (event) => {
  if (!event.dataTransfer?.files.length) return;
  event.preventDefault();
  if (S.page === 'chat') chatAddImages(event.dataTransfer.files);
});
async function chatOlder() {
  if (S.chat.loading || !S.chat.messages.length) return;
  S.chat.loading = true;
  render();
  const list = $('chat-list'), height = list.scrollHeight, messages = S.chat.messages;
  try {
    const older = await act('chat_older', { before: S.chat.messages[0].seq });
    if (messages !== S.chat.messages) return;  // 等待历史消息时已切换账号
    messages.unshift(...older);
    S.chat.more = older.length >= 30;
  } catch { /* shown */ } finally {
    S.chat.loading = false;
    S.chat.key = '';
    render();
    if (messages === S.chat.messages) list.scrollTop += list.scrollHeight - height;  // stays at what was read
  }
}
function chatCount() {
  const length = $('chat-text').value.length;
  $('chat-count').textContent = length > 400 ? `${length}/500` : '';
  $('chat-count').className = length > 500 ? 'over' : '';
}
const atPanel = $('chat-at'), chatInput = $('chat-text');
let chatAt = null;
function closeChatAt() {
  chatAt = null;
  atPanel.hidden = true;
  atPanel.innerHTML = '';
}
function updateChatAt() {
  const end = chatInput.selectionStart;
  if (chatInput.disabled || end !== chatInput.selectionEnd) return closeChatAt();
  const match = /[@＠]([^\s@＠]*)$/.exec(chatInput.value.slice(0, end));
  if (!match) return closeChatAt();
  const query = match[1].toLowerCase();
  const names = (S.data.chat?.mention_names || []).filter(name => name.toLowerCase().includes(query));
  if (!names.length) return closeChatAt();
  chatAt = { start: match.index, end, names, index: 0 };
  $('chat-emoji').hidden = true;
  atPanel.innerHTML = names.map((name, i) =>
    `<button type="button" tabindex="-1" role="option" aria-selected="${i === 0}" data-at="${i}">${esc(name)}</button>`).join('');
  atPanel.hidden = false;
  atPanel.scrollTop = 0;
}
function chooseChatAt(index) {
  if (!chatAt || !chatAt.names[index]) return;
  const { start, end, names } = chatAt;
  if (chatInput.selectionStart !== end || chatInput.selectionEnd !== end) return closeChatAt();
  const text = `@${names[index]} `;
  if (chatInput.value.length - (end - start) + text.length > chatInput.maxLength) {
    closeChatAt();
    return toast('消息太长了，最多 500 个字', true);
  }
  chatInput.setRangeText(text, start, end, 'end');
  closeChatAt();
  chatCount();
  chatInput.focus();
}
$('chat-at-button').addEventListener('click', () => {
  chatInput.focus();
  const { selectionStart: start, selectionEnd: end } = chatInput;
  // 已经输入部分昵称时，点击按钮继续筛选，不再追加一个 @。
  if (start === end) {
    updateChatAt();
    if (chatAt) return;
  }
  if (start === end && chatInput.value.length >= chatInput.maxLength) return;
  chatInput.setRangeText('@', start, end, 'end');
  chatCount();
  updateChatAt();
});
atPanel.addEventListener('mousedown', event => event.preventDefault());
atPanel.addEventListener('click', event => chooseChatAt(Number(event.target.dataset.at)));
chatInput.addEventListener('blur', closeChatAt);
chatInput.addEventListener('selectionchange', () => {
  if (chatAt && (chatInput.selectionStart !== chatAt.end || chatInput.selectionEnd !== chatAt.end)) closeChatAt();
});
chatInput.addEventListener('compositionend', updateChatAt);
chatInput.addEventListener('input', event => {
  chatCount();
  if (!event.isComposing) updateChatAt();
});

async function chatSend() {
  closeChatAt();
  const input = $('chat-text');
  const text = input.value.trim();
  if ((!text && !chatPending.length) || S.busy.has('chat')) return;
  if (text.length > 500) return toast('消息太长了，最多 500 个字', true);
  S.busy.add('chat');
  try {
    await withBusy($('chat-submit'), '', async () => {
      let first = true;
      while (chatPending.length) {  // what did not go stays, to be sent again
        const item = chatPending[0];
        let shrunk;
        try { shrunk = await chatShrink(item.file); } catch (error) { toast(error.message, true); throw error; }
        if (!first) await new Promise((resolve) => setTimeout(resolve, CHAT_SEND_GAP));
        first = false;
        await act('chat_image', { type: shrunk.blob.type, data: await chatBase64(shrunk.blob), w: shrunk.w, h: shrunk.h });
        URL.revokeObjectURL(item.url);
        chatPending.shift();
        chatDrawPending();
        S.chat.bottom = true;
      }
      if (text) {
        if (!first) await new Promise((resolve) => setTimeout(resolve, CHAT_SEND_GAP));
        await act('chat_send', { text });
        input.value = '';
        chatCount();
      }
    });
    S.chat.bottom = true;
  } catch { /* shown */ } finally {
    S.busy.delete('chat');
    render();
    input.focus();
  }
}
$('chat-text').addEventListener('keydown', (event) => {
  // Enter sends; not while an input method is still composing (Chinese is typed that way).
  if (event.isComposing || event.keyCode === 229) return;
  if (chatAt && !event.shiftKey) {
    if (event.key === 'Escape') return closeChatAt();
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      return chooseChatAt(chatAt.index);
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const n = chatAt.names.length;
      atPanel.children[chatAt.index].setAttribute('aria-selected', 'false');
      chatAt.index = (chatAt.index + (event.key === 'ArrowDown' ? 1 : -1) + n) % n;
      const item = atPanel.children[chatAt.index];
      item.setAttribute('aria-selected', 'true');
      item.scrollIntoView({ block: 'nearest' });
      return;
    }
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    chatSend();
  }
});


const chatPresence = { viewing: null, read: 0, at: 0 };
function chatReportPresence(force) {
  const viewing = S.page === 'chat' && !document.hidden;
  let readId = 0;
  if (viewing) {
    for (const m of S.chat.messages) {
      if (Number.isInteger(m.id) && m.id > readId) readId = m.id;
    }
  }
  const now = Date.now();
  if (!force && viewing === chatPresence.viewing && (readId <= chatPresence.read || now - chatPresence.at < 8000)) return;
  chatPresence.viewing = viewing;
  if (readId > chatPresence.read) chatPresence.read = readId;
  chatPresence.at = now;
  const payload = { action: 'chat_presence', viewing };
  if (readId > 0) payload.read_id = readId;
  fetch('/api/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: !viewing,
  }).catch(() => {});
}
document.addEventListener('visibilitychange', () => chatReportPresence(true));
window.addEventListener('pagehide', () => {
  if (chatPresence.viewing) {
    chatPresence.viewing = false;
    fetch('/api/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'chat_presence', viewing: false }),
      keepalive: true,
    }).catch(() => {});
  }
});

// ---------------------------------------------------------------- navigation and actions

function show(page) {
  if (MINI) page = 'notices';
  else if (S.data && !noticesEnabled(S.data) && (page === 'notices' || page === 'prefs' || page === 'phone')) page = defaultPage(S.data);
  S.page = page;
  // The steps and keyed QR codes are read again when opening the phone page so server-side failover
  // immediately surfaces the new QR code; the static rules QR stays cached.
  if (page === 'phone') {
    const rules = S.phone.parts?.rules ? { rules: S.phone.parts.rules } : undefined;
    S.phone = S.phone.role ? { role: S.phone.role, ...(rules ? { parts: rules } : {}) } : {};
  }
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.page === page));
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === 'page-' + page));
  $('page-title').textContent = PAGES[page][0];
  $('page-sub').textContent = PAGES[page][1];
  if (!MINI) history.replaceState(null, '', '#' + page);
  chatReportPresence(true);
  render();
  if (page === 'notices') window.getSelection?.()?.removeAllRanges?.();
  if (page === 'diagnostics') $('log').scrollTop = $('log').scrollHeight;
  if (page === 'chat') { S.chat.bottom = true; S.chat.key = ''; render(); $('chat-text').focus(); }
  // Shown as it was left; read only when a name was asked for another account meanwhile.
  if (PERSONAL.has(page)) {
    const view = S.personal[page], choice = personalRoleChoice();
    if (choice && personalAsked(view) && !view.loading && view.role !== choice.roleId) loadPersonal(page);
  }
}

const MESSAGES = {
  bark_test: '已发送测试推送，看看手机有没有收到', ntfy_bind: '已生成安卓推送主题，请在 ntfy 里手动添加订阅', bark_unbind: '已解绑手机推送', remove_token: '已删除账号',
  open_installer: '正在打开 Wireshark 安装程序，或在浏览器里下载', defer_update: '已暂缓自动重启，需要时可随时点“立即重启”',
};

document.addEventListener('click', async (event) => {
  const nav = event.target.closest('[data-page]');
  if (nav) return show(nav.dataset.page);
  const goto = event.target.closest('[data-goto]');
  if (goto) {
    if (goto.dataset.goto === 'phone' && goto.dataset.gotoRole) {
      S.personalRole = Number(goto.dataset.gotoRole);
      store.set('personalRole', S.personalRole);
      for (const name of PERSONAL) S.personal[name] = { query: {} };
      if (S.phoneOs !== 'iphone' && S.phoneOs !== 'android') {
        const picked = personalAccounts().find(({ a }) => a.role.id === S.personalRole);
        const kind = picked?.a.bark?.kind;
        S.phoneOs = kind === 'ntfy' ? 'android' : kind === 'bark' ? 'iphone' : '';
        store.set('phoneOs', S.phoneOs);
      }
      if (goto.dataset.gotoStep !== undefined && (S.phoneOs === 'iphone' || S.phoneOs === 'android')) {
        S.phoneStep = { ...(S.phoneStep || {}), [S.phoneOs]: Number(goto.dataset.gotoStep) };
        store.set('phoneStep', S.phoneStep);
      }
      S.phone = {};
    }
    return show(goto.dataset.goto);
  }
  if (event.target.closest('[data-chat-older]')) return chatOlder();
  if (event.target.closest('[data-chat-rename]')) return openChatRename();
  if (event.target.closest('#chat-web-logout')) {
    if (!confirm('把手机群聊链接推送到你手机？之前发过的旧链接会马上失效（链接泄漏了也点这里换一条）。')) return;
    try { const r = await act('chat_web_logout'); toast((r && r.message) || '已发出', !(r && r.ok)); } catch { /* act said why */ }
    return;
  }
  const recall = event.target.closest('[data-chat-recall]');
  if (recall) {
    if (!recall.dataset.mine && !confirm('撤回这条别人的消息？撤回后所有人都看不到了。')) return;
    try { await act('chat_recall', { id: Number(recall.dataset.chatRecall) }); } catch { /* act said why */ }
    return;
  }
  const view = event.target.closest('[data-chat-view]');
  if (view) return chatViewer(view.dataset.chatView);
  const army = event.target.closest('tr[data-detail]');
  if (army) {
    const id = army.dataset.detail;
    if (!S.openRows.delete(id)) S.openRows.add(id);
    if (S.openRows.size > 200) S.openRows.delete(S.openRows.values().next().value);
    return renderNotices();
  }
  const chatUse = event.target.closest('[data-chat-use]');
  if (chatUse) {
    if (chatUse.classList.contains('active')) return;
    try { await act('chat_use', { index: Number(chatUse.dataset.chatUse) }); } catch { /* act said why */ }
    return;
  }
  if (personalClick(event)) return;
  if (await phoneClick(event)) return;
  const dismiss = event.target.closest('[data-dismiss]');
  if (dismiss) return closeBanner(dismiss.closest('.banner').dataset.id);
  const copy = event.target.closest('[data-copy-site]');
  if (copy) {
    try { await navigator.clipboard.writeText(S.data.tokens[Number(copy.dataset.copySite)].site); toast('链接已复制'); }
    catch { toast('复制失败，请点“打开”后在浏览器里复制地址', true); }
    return;
  }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  if (button.dataset.confirm && !confirm(button.dataset.confirm)) return;
  const action = button.dataset.action;
  if (action === 'join_public') {
    const tokens = S.data?.tokens || [];
    if (tokens.some(isNeedLogin)) {
      toast('已有还没登录游戏的账号，直接登录游戏绑定即可，无需重复生成', true);
      return;
    }
    if (tokens.some((a) => a.state === 'ok')
        && !confirm('当前已有正常运行的账号。同一网易账号的不同区角色共用这 1 个账号，直接登录切换即可，无需再添加。\n\n只有要在同一台电脑上登录第二个不同的网易账号时，才需要再生成一个。确定要添加新账号吗？')) {
      return;
    }
  }
  const extra = button.dataset.index !== undefined ? { index: Number(button.dataset.index) } : {};
  if (button.dataset.answer) extra.answer = button.dataset.answer;
  if (button.dataset.device) extra.device = Number(button.dataset.device);
  try {
    const result = await withBusy(button, '', () => act(action, extra));
    if (MESSAGES[action]) toast(MESSAGES[action]);
    if (action === 'join_public') toast((result && result.joined) || '已一键加入');
    if (action === 'rejoin_answer') { toast((result && result.text) || '已回答'); S.accountsKey = ''; }
    if (action === 'stop_computer') { toast((result && result.text) || '已停用'); S.accountsKey = ''; }
    if (action === 'remove_token' || action === 'join_public') S.accountsKey = '';
  } catch { /* shown */ }
});

document.addEventListener('submit', async (event) => {
  const form = event.target;
  event.preventDefault();
  if (form.id === 'chat-form') {
    chatSend();
  } else if (form.id === 'chat-rename-form') {
    submitChatRename();
  } else if (form.id === 'add-form') {
    const input = $('add-token');
    const button = form.querySelector('button');
    try {
      const result = await withBusy(button, '添加中', () => act('add_token', { token: input.value }));
      input.value = '';
      toast(result && result.joined ? result.joined : '已添加，正在检查这个 Token');
      S.accountsKey = '';
    } catch { /* shown */ }
  } else if (form.dataset.psearch !== undefined) {
    // A new name: the page from its start, the player chosen before no longer meant.
    const view = S.personal[S.page];
    if (!view) return;
    const { show } = view.query;
    view.query = { [form.dataset.psearch]: form.querySelector('input').value.trim(), page: 1, ...(show ? { show } : {}) };
    if (personalAsked(view)) loadPersonal(S.page);
    else { view.seq = (view.seq || 0) + 1; view.data = null; view.error = null; view.loading = false; renderPersonal(S.page); }
  } else if (form.dataset.barkForm !== undefined) {
    const index = Number(form.dataset.barkForm);
    const input = form.querySelector('input');
    const button = form.querySelector('button');
    try {
      await withBusy(button, '绑定中', () => act('bark_bind', { index, address: input.value }));
      toast('绑定成功，手机应该收到了一条测试通知');
      S.accountsKey = '';
    } catch { /* shown */ }
  }
});


$('filters').addEventListener('click', (event) => {
  const chip = event.target.closest('[data-filter]');
  if (!chip) return;
  S.filter = chip.dataset.filter;
  document.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === chip));
  renderNotices();
});
$('clear-notices').addEventListener('click', () => {
  S.hiddenBefore = S.n;
  store.set('hiddenBefore', S.hiddenBefore);
  render();
  renderNotices();
});
$('opt-sound').checked = store.get('sound', true);
$('opt-sound').addEventListener('change', (e) => { store.set('sound', e.target.checked); if (e.target.checked) beep(); });
const showDesktop = (on) => { $('opt-desktop').checked = on; $('test-desktop').classList.toggle('hidden', !on); };
showDesktop(store.get('desktop', false));
$('opt-desktop').addEventListener('change', (e) => {
  showDesktop(e.target.checked);
  store.set('desktop', e.target.checked);
});
$('test-desktop').addEventListener('click', () => act('banner_test').catch(() => {}));
$('open-mini').classList.toggle('hidden', MINI || !window.warroomWindow);  // only in the program's own window
$('open-mini').addEventListener('click', () => window.warroomWindow?.openMini());

document.addEventListener('change', async (event) => {
  const localNotify = event.target.closest('[data-local-notify]');
  if (localNotify) {
    const index = Number(localNotify.dataset.localNotify);
    const enabled = localNotify.checked;
    localNotify.disabled = true;
    try {
      await act('set_local_notify', { index, enabled });
      toast(enabled ? '已开启该账号的本机通知' : '已关闭该账号的本机通知（上报和手机推送不受影响）');
    } catch {
      localNotify.checked = !enabled;
    } finally {
      localNotify.disabled = false;
      S.accountsKey = '';
      render();
    }
    return;
  }
  const input = event.target.closest('[data-pref]');
  if (!input) return;
  const value = input.type === 'checkbox' ? input.checked : input.value;
  document.querySelectorAll('[data-pref]').forEach((node) => { node.disabled = true; });
  try {
    await act('set_notice_pref', { key: input.dataset.pref, value });
    toast('已保存，这台电脑上的所有账号都按这个设置');
  } catch { /* shown */ } finally {
    S.prefsKey = '';  // drawn again from what was saved (or what was there before)
    render();
  }
});

$('set-theme').addEventListener('change', (e) => { store.set('theme', e.target.value); setTheme(e.target.value); });
$('set-capture-backend').addEventListener('change', (e) => {
  const value = e.target.value;
  act('set_setting', { name: 'capture_backend', value }).then(() => toast('已切换抓包方式，正在重新启动上报')).catch(() => render());
});
$('set-autostart').addEventListener('change', (e) => act('set_setting', { name: 'autostart', value: e.target.checked }).catch(() => {}));
$('set-keep').addEventListener('change', (e) => act('set_setting', { name: 'keep_running', value: e.target.checked }).catch(() => {}));
$('pick-dumpcap').addEventListener('click', (e) => withBusy(e.currentTarget, '等待选择', async () => {
  const path = await act('pick_dumpcap');
  if (path) { toast('已选择 ' + path); if (S.data && S.data.capture.state !== 'running') act('start', {}, { quiet: true }).catch(() => {}); }
}).catch(() => {}));
$('forget-dumpcap').addEventListener('click', () => act('forget_dumpcap').catch(() => {}));
$('install-wireshark').addEventListener('click', () => act('open_installer').then(() => toast(MESSAGES.open_installer)).catch(() => {}));
$('check-update').addEventListener('click', (e) => withBusy(e.currentTarget, '检查中', async () => {
  const result = await act('check_update');
  toast(result.repair || (result.newer ? `有新版本 ${result.latest}` : `已经是最新版本（${S.data.app_version}）`));
}).catch(() => {}));
$('send-diag').addEventListener('click', (e) => withBusy(e.currentTarget, '发送中', async () => {
  const sent = await act('send_diagnostics');
  toast(`已发送给管理员（编号 ${sent.id}）`);
}).catch(() => {}));
$('copy-diag').addEventListener('click', (e) => withBusy(e.currentTarget, '收集中', async () => {
  const text = await act('diagnostics');
  try { await navigator.clipboard.writeText(text); toast('诊断信息已复制，粘贴发给管理员即可'); }
  catch { toast('复制失败，请在日志里手动选择复制', true); }
}).catch(() => {}));

// Notices (the notices page, the always-on-top mini window, and overview's recent notices)
// are read-only and cannot be selected or copied.
function isEditableTarget(node) {
  const el = node && node.nodeType === 1 ? node : node?.parentElement;
  return Boolean(el && typeof el.closest === 'function' && el.closest('input, textarea, [contenteditable=""], [contenteditable="true"]'));
}
function isNoticeProtectedNode(node) {
  if (MINI) return true;
  const el = node && node.nodeType === 1 ? node : node?.parentElement;
  if (!el || typeof el.closest !== 'function') return false;
  return Boolean(el.closest('#page-notices, #ov-notices'));
}
function selectionTouchesNotice() {
  if (MINI || S.page === 'notices') return true;
  const sel = typeof window.getSelection === 'function' ? window.getSelection() : null;
  if (!sel || sel.isCollapsed) return false;
  if (isNoticeProtectedNode(sel.anchorNode) || isNoticeProtectedNode(sel.focusNode)) return true;
  if (S.page === 'overview' && typeof sel.containsNode === 'function') {
    const ov = $('ov-notices');
    if (ov && sel.containsNode(ov, true)) return true;
  }
  return false;
}
function blockNoticeCopyEvent(event) {
  if (!MINI && isEditableTarget(event.target)) return;
  if (MINI || S.page === 'notices' || isNoticeProtectedNode(event.target) || selectionTouchesNotice()) {
    event.preventDefault();
  }
}
function blockNoticeSelectEvent(event) {
  if (!MINI && isEditableTarget(event.target)) return;
  if (MINI || isNoticeProtectedNode(event.target)) event.preventDefault();
}
function blockNoticeCopyKey(event) {
  if (!MINI && isEditableTarget(event.target)) return;
  if (!(event.ctrlKey || event.metaKey)) return;
  const key = String(event.key || '').toLowerCase();
  const code = String(event.code || '');
  const isCopyOrCut = key === 'c' || key === 'x' || key === 'insert' || code === 'KeyC' || code === 'KeyX' || code === 'Insert';
  const isSelectAll = key === 'a' || code === 'KeyA';
  if (!isCopyOrCut && !isSelectAll) return;
  const blocked = MINI || S.page === 'notices' || isNoticeProtectedNode(event.target) || (isCopyOrCut && selectionTouchesNotice());
  if (!blocked) return;
  event.preventDefault();
  window.getSelection?.()?.removeAllRanges?.();
}
document.addEventListener('copy', blockNoticeCopyEvent, true);
document.addEventListener('cut', blockNoticeCopyEvent, true);
document.addEventListener('selectstart', blockNoticeSelectEvent, true);
document.addEventListener('dragstart', blockNoticeSelectEvent, true);
document.addEventListener('contextmenu', blockNoticeSelectEvent, true);
document.addEventListener('keydown', blockNoticeCopyKey, true);

document.querySelectorAll('[data-icon]').forEach((node) => { node.innerHTML = icon(node.dataset.icon); });
// Notices are what the window is for (2026-10-14 user): it opens on them; what needs doing
// elsewhere (an account to fix, the capture stopped) is a banner above them with a way there.
window.addEventListener('hashchange', () => {  // a top-of-screen banner was clicked
  const page = location.hash.slice(1);
  if (PAGES[page] && page !== S.page) show(page);
});
const first = location.hash.slice(1) || 'notices';
show(PAGES[first] ? first : 'notices');
refresh();
connect();
