'use strict';
// The window's page: shows /api/state, does everything through /api/action.

const ICONS = {
  layers: '<path d="m2 8 10-5 10 5-10 5z" fill="currentColor" stroke="none"/><path d="m3 12 9 4.5 9-4.5M3 16l9 4.5 9-4.5"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/>',
  network: '<path d="M2 8a16 16 0 0 1 20 0M5.5 12a10.5 10.5 0 0 1 13 0M9 16a5 5 0 0 1 6 0M12 20h.01"/>',
  mini: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M11 11h7v6h-7z"/>',
  power: '<path d="M12 3v9M6.5 5.5a9 9 0 1 0 11 0"/>',
  palette: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18Z" fill="currentColor"/>',
  logs: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.2M3 12h.2M3 18h.2"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M9 9h.1M15 9h.1M8.5 14a4 4 0 0 0 7 0"/>',
  send: '<path d="m3 3 18 9-18 9 3-9-3-9ZM6 12h15"/>',
  next: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  iphone: '<rect x="5" y="2" width="14" height="20" rx="3"/><path d="M10 5h4m-4 14h4"/>',
  android: '<path d="M3 16a9 9 0 0 1 18 0ZM7.5 8 5 4M16.5 8 19 4M8 12h.1M16 12h.1M5 20h14"/>',
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h5v-6h4v6h5V9.5"/>',
  bell: '<path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
  gear: '<path d="m10 3 .6-1h2.8l.9 2.7 2 .9 2.7-1.1 2 2-1.1 2.7.9 2 2.2.8v2.4l-2.6.9-.9 2 1 2.3-2 2-2.6-1.2-2 .9L13 24h-2.6l-1-2.7-2-.9-2.5 1.1-2-2L4 17l-.9-2-2.5-1v-2.5l2.6-1 .9-2L3 6l2-2 2.6 1.2 1.9-.8z" transform="translate(1.3 .3) scale(.89)"/><circle cx="12" cy="12" r="3.4"/>',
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
const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg>`;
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
      body: JSON.stringify({ action: 'set_ui', key, value }) })
      .then((reply) => { if (!reply.ok) throw new Error(); }).catch(() => {
        if (['sound', 'desktop', 'theme', 'hiddenBefore'].includes(key)) {
          toast('未能确认这次更改已保存，重开窗口后请检查设置。', true);
        }
      });
  },
};

// Both palettes use the same layout and controls in window.css.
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
  overview: ['运行概览', '运行状态与快捷入口'],
  notices: ['实时通知', ''],
  chat: ['玩家群聊', '大家都在这里交流，有问题随时问'],
  players: ['玩家查询', '按名字查本赛季的玩家和队伍'],
  recommend: ['配队推荐', '根据所选角色的武将和战法查看配队建议'],
  live_coach: ['直播配将', '管理直播时段并打开独立配将画布'],
  prefs: ['提醒设置', '自定义要收哪些通知和手机推送'],
  phone: ['手机连接', '安卓扫码下载独立 App（免开电脑），iPhone 按步骤配置中转与通知'],
  accounts: ['账号管理', '查看已绑定角色，管理电脑和本机通知'],
  settings: ['常规设置', '外观、运行方式与网络组件'],
  diagnostics: ['运行诊断', '检查运行环境，查看运行日志'],
  about: ['关于', ''],
};
const ACCOUNT_STATES = {
  ok: ['正常', 'ok'], pending: ['等待确认', 'warn'], no_role: ['等待游戏登录', 'warn'],
  problem: ['需要处理', 'err'],
  invalid: ['Token 无效', 'err'], offline: ['暂时无法检查', 'warn'], checking: ['检查中', ''],
};
// What the server says an invited account waits for comes first.
const accountState = (a) => (a.state === 'pending' && a.pending
  ? [a.pending.label || '等待核验', 'warn'] : ACCOUNT_STATES[a.state] || ACCOUNT_STATES.checking);
const isNeedLogin = (a) => a.state === 'no_role' || (a.state === 'pending' && a.pending?.label === '还没登录游戏');
const accountDisplay = (a) => (a.role ? roleName(a.role.label) : (a.name && a.name !== '邀请加入' ? a.name : a.token));
function expireCountdownText(expiresAt) {
  const left = Math.max(0, Math.floor(expiresAt - Date.now() / 1000));
  if (left <= 0) return '即将自动失效，失效后即可在此删除';
  const h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60);
  const dur = h > 0 ? `${h} 小时${m ? ` ${m} 分钟` : ''}` : m > 0 ? `${m} 分钟` : '不到 1 分钟';
  return `未登录游戏将在 ${dur} 后自动失效，倒计时结束后即可删除`;
}
const LOGIN_STEPS = '保持助手开启，首次绑定请登录 S2 及以上正式赛季角色。已在游戏里，请彻底退出再登录一次。';
const SHARING = '同赛季的成员能看到你上传的战报，敌情通知仅自己可见。';
const hasRole = (a) => a.state === 'ok' && Boolean(a.role);
const accountNoticesEnabled = (a) => Boolean(a && a.features && a.features.notices === true);
const canNotify = (a) => hasRole(a) && accountNoticesEnabled(a);
const showLocal = (a) => canNotify(a) && a.local_notify !== false;

function normalizeCoachLayout(raw) {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'portrait' || val === '9:16' || val === '916') return 'portrait';
  if (val === 'classic43' || val === '43' || val === '4:3') return 'classic43';
  return 'landscape';
}

function coachLayoutLabel(raw) {
  const val = normalizeCoachLayout(raw);
  if (val === 'portrait') return '竖屏 9:16';
  if (val === 'classic43') return '宽屏 4:3';
  return '横屏 16:9';
}

const LC_DOCK_DEFAULT_STEPS = ['关注点亮粉丝灯牌', '加好友备注抖音名', '阵容录发配将请求'];
const LC_DOCK_THEMES = new Set(['gold', 'crimson', 'jade', 'azure']);
const LC_DOCK_TEMPLATES = [
  {
    key: 'daily',
    label: '模板：日常配主五',
    title: '率土大数据配主五',
    tags: ['全服真实战报', '按红度共存'],
    theme: 'gold',
    notice: '',
    steps: [...LC_DOCK_DEFAULT_STEPS],
  },
  {
    key: 'game',
    label: '模板：游戏实战·照常排队',
    title: '游戏实战中 · 配将照常排',
    tags: ['加好友进队', '马上回配将'],
    theme: 'jade',
    notice: '正在游戏内实战/看战报，加好友发卡池照常按序排队',
    steps: [...LC_DOCK_DEFAULT_STEPS],
  },
  {
    key: 'preview',
    label: '模板：新将热门体系实测',
    title: '新将热门体系实测',
    tags: ['全服真实战报', '新将必带对比'],
    theme: 'crimson',
    notice: '全服真实战报结合必带新将对比，按红度定制主五',
    steps: [...LC_DOCK_DEFAULT_STEPS],
  },
];

function lcParseDockTags(raw) {
  if (Array.isArray(raw)) {
    const out = [];
    for (const item of raw) {
      const t = String(item || '').trim().slice(0, 14);
      if (t && !out.includes(t)) out.push(t);
      if (out.length >= 3) break;
    }
    return out;
  }
  const str = String(raw || '').trim();
  if (!str) return [];
  const out = [];
  for (const part of str.split(/[,，/|·\s]+/)) {
    const t = String(part || '').trim().slice(0, 14);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= 3) break;
  }
  return out;
}

function lcNormalizeDock(raw) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const title = String(src.title || '').trim().slice(0, 24) || '率土大数据配主五';
  const tags = Array.isArray(src.tags)
    ? lcParseDockTags(src.tags)
    : ['全服真实战报', '按红度共存'];
  const rawTheme = String(src.theme || 'gold').trim().toLowerCase();
  const theme = LC_DOCK_THEMES.has(rawTheme) ? rawTheme : 'gold';
  const notice = String(src.notice || '').trim().slice(0, 48);
  const steps = [0, 1, 2].map((idx) => {
    const val = Array.isArray(src.steps) ? String(src.steps[idx] || '').trim().slice(0, 16) : '';
    return val || LC_DOCK_DEFAULT_STEPS[idx];
  });
  const presets = Array.isArray(src.presets)
    ? src.presets.filter((p) => p && typeof p === 'object').slice(0, 6).map((p, idx) => ({
        id: String(p.id || `p${idx + 1}`).trim().slice(0, 24) || `p${idx + 1}`,
        name: String(p.name || p.title || `预设${idx + 1}`).trim().slice(0, 16) || `预设${idx + 1}`,
        title: String(p.title || '').trim().slice(0, 24) || '率土大数据配主五',
        tags: Array.isArray(p.tags) ? lcParseDockTags(p.tags) : ['全服真实战报', '按红度共存'],
        theme: LC_DOCK_THEMES.has(String(p.theme || '').trim().toLowerCase()) ? String(p.theme).trim().toLowerCase() : 'gold',
        notice: String(p.notice || '').trim().slice(0, 48),
        steps: [0, 1, 2].map((sIdx) => {
          const val = Array.isArray(p.steps) ? String(p.steps[sIdx] || '').trim().slice(0, 16) : '';
          return val || LC_DOCK_DEFAULT_STEPS[sIdx];
        }),
      }))
    : [];
  return { title, tags, theme, notice, steps, presets };
}

function lcCurrentDock(st) {
  const raw = (st && (st.remoteOnly || st.localDelegated) && st.serverCards && st.serverCards.dock)
    || (st && st.remote && st.remote.dock)
    || (st && st.data && st.data.dock)
    || null;
  return lcNormalizeDock(raw);
}

const S = {
  data: null, tapped: null, nextFlip: Infinity, page: 'overview', userNavigated: false, autoLandedNotices: false, notices: [], logs: [], n: 0, l: 0,
  hiddenBefore: store.get('hiddenBefore', 0), dismissed: new Set(store.get('dismissed', [])),
  closeAt: {},  // banners closing by themselves: when (banner)
  seenNotices: store.get('seenNotices', 0), loaded: false, accountsKey: '', prefsKey: '', busy: new Set(),
  // The server's pages (玩家信息), as it gave them: {query, data, error, loading, key} each.
  personal: { players: { query: {} }, recommend: { query: {} } },
  queryShare: { acctKey: '', index: null, loading: false, pending: false, data: null, error: '', copied: false, loadSeq: 0, actSeq: 0, copyTimer: null },
  recommendCache: new Map(),
  recommendProgSeq: {},
  personalRole: store.get('personalRole', null),
  battleRole: null, battleRead: null,
  // The server's phone page for the chosen account: {data, error, loading, role, key}.
  phone: {},
  phoneOs: store.get('phoneOs', null),  // the phone page's iPhone / Android
  phoneStep: store.get('phoneStep', {}),  // its step per phone
  phoneSeen: null,  // what the relays saw of the phone: {role, status}
  phoneNtfyOpen: null,  // optional PC-only Android ntfy fold: null=auto (open on error), true/false=manual
  // 群聊: the messages this page has (the newest when it opened, older ones as asked), the program's
  // cursor, whether older ones are kept, and the newest one read (the badge counts those after it);
  // each account's messages are apart, so all of it starts again when the chat's account changes.
  chat: { account: '', messages: [], c: 0, more: false, loading: false, seen: 0, key: '', bottom: true, gone: new Set() },
  liveCoach: {
    index: null, loadedIndex: null, data: null, error: '', loading: false, saving: false, opening: false,
    dockSaving: false, dockTheme: 'gold', dockDraftPresets: null,
    start: '18:00', dur: 180, key: '',
    winOpen: false, winFull: false, winKey: '', displays: 1, remote: null,
    localDelegated: false, localStandby: false,
    remoteOnly: false, remoteRenderer: false, rendererBusy: false, rendererViewUrl: '', rendererSize: null,
    remoteOnline: false, remoteAge: null, remotePollTimer: null,
    remotePollInFlight: false, remoteLastToastSeq: 0, remoteGen: 0,
    remoteRev: -1, remoteStateSeq: -1, remoteEventAbort: null, remoteSleepResolve: null,
    serverCards: null, serverHistory: [], serverHistoryCount: 0, serverHistoryLoadedRev: -1,
    playback: null,
    pairCode: '', pairUrl: '', pairExpiresAt: 0,
    pairLoading: false, pairTimer: null,
    queueTab: 'friends', showPendingFriends: false, queueFilter: '', historyLoading: false,
    onlyNoNote: false, composing: false, deferredRender: false, pointerDown: false,
    moreOpen: false, bgm: null, bgmBusy: false,
    notifiedKeys: new Set(),
    layout: normalizeCoachLayout(store.get('coachLayout', 'landscape')),
    pendingModalCmd: '', noteTarget: null,
  },
  openRows: new Set(),  // the notice rows opened to their lineups (noticeTable)
  clock: 0,  // how far the game's clock is ahead of this computer's (gameNow)
};
const PERSONAL = new Set(['players', 'recommend']);
// 查询 before anything was asked (2026-11-14 user: opening the page asks the server nothing): the box and
// the export buttons as the server last gave them, these until it has. 推荐 has neither and is read when opened.
const PERSONAL_SEARCH = { key: 'name', placeholder: '输入玩家名字，可以只输一部分' };
const PERSONAL_EXPORTS = [{ kind: 'players', label: '导出玩家信息' }, { kind: 'attendance', label: '导出考勤表' }];
const PERSONAL_EMPTY = '输入玩家名字，查看本赛季的玩家信息和队伍。我方、敌方都能查。';
// Whether the page has something asked (a name typed): only then is the server read.
const personalAsked = (view) => view === S.personal.recommend || Boolean(String(view.query?.name ?? '').trim());
// The game's time, epoch seconds: the server's times (an army's landing, a notice's expiry) go by
// it. This computer's clock as the game's time sync set it (the program's clock.offset), which may
// be off by itself (2026-11-11 players: countdowns not right).
const gameNow = () => Date.now() / 1000 + S.clock;

// ---------------------------------------------------------------- server

// /api/action is the window's local connection. A lost reply does not establish
// that a write failed, so never automatically repeat it or declare success.
async function act(action, extra = {}, { quiet = false, signal = undefined } = {}) {
  let message = '窗口暂时连不上本机程序，请等连接恢复后确认操作结果。';
  try {
    const response = await fetch('/api/action', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...extra }),
      ...(signal ? { signal } : {}),
    });
    const value = await response.json().catch(() => null);
    if (!response.ok || value?.ok !== true) {
      if (response.status === 403) message = '窗口连接已失效，请双击 stzb-warroom.exe 重新打开。';
      else if (typeof value?.error === 'string' && /[\u3400-\u9fff]/.test(value.error)) message = value.error;
      else message = '未能确认操作结果，请先查看当前状态。若反复出现，请到“诊断”页查看。';
      throw new Error(message);
    }
    return value.result;
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    if (!quiet) toast(message, true);
    throw new Error(message);
  } finally {
    if (!signal?.aborted) schedule();
  }
}

let timer = null;
function schedule() {
  if (!timer) timer = setTimeout(() => { timer = null; refresh(); }, 60);
}

let refreshing = false, missedStates = 0;
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined;
    const response = await fetch(`/api/state?n=${S.n}&l=${S.l}&c=${S.chat.c}`, { signal });
    if (!response.ok) throw new Error(response.status);
    const data = await response.json();
    missedStates = 0;
    $('gone').classList.add('hidden');
    S.clock = data.clock?.offset || 0;
    let noticeTapped = false;
    for (const notice of data.notices) {
      if (!live(notice)) continue;
      S.notices.push(notice);
      if (notice.tapped) {
        S.tapped = { role: notice.role, place: notice.tapped };
        noticeTapped = true;
      }
      if (S.loaded) announce(notice);
    }
    S.noticeTapped = noticeTapped;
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
    if (++missedStates >= 3) $('gone').classList.remove('hidden');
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
  events.addEventListener('change', schedule);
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
  const stack = $('toasts');
  if (stack.lastElementChild?.textContent === text) return;
  if (stack.childElementCount >= 3) stack.firstElementChild.remove();
  const node = document.createElement('div');
  node.className = 'toast' + (error ? ' error' : '');
  node.textContent = text;
  stack.append(node);
  setTimeout(() => node.remove(), error ? 8000 : Math.min(8000, 3000 + text.length * 50));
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
  return Boolean(d && d.notices_enabled === true);
}

function defaultPage(d = S.data) {
  if (noticesEnabled(d)) return 'notices';
  return personalRoleChoice() ? 'recommend' : 'overview';
}

function render() {
  const d = S.data;
  if (!d) return;
  if (MINI && !noticesEnabled(d)) {
    noticeDrawn = null;
    $('notice-list').innerHTML = `<div class="card empty">${esc(d.notice_banner || '当前暂未开启通知')}</div>`;
    if (typeof window.close === 'function') window.close();
    return;
  }
  if (!MINI && !noticesEnabled(d) && (S.page === 'notices' || S.page === 'prefs' || S.page === 'phone')) {
    return show(defaultPage(d), { auto: true });
  }
  if (!MINI && S.page === 'live_coach' && !liveCoachAccounts(d).length) {
    return show(defaultPage(d), { auto: true });
  }
  if (!MINI && !S.userNavigated && !S.autoLandedNotices && noticesEnabled(d) && S.page === 'overview') {
    S.autoLandedNotices = true;
    return show('notices', { auto: true });
  }
  const gone = withdrawnArmies();
  const visible = visibleNotices(gone);
  if (MINI) { renderRelogin(d); renderNotices(visible, gone); return; }
  renderChrome(d, visible);
  renderBanners(d, visible);
  if (S.page === 'overview') renderOverview(d, visible);
  if (S.page === 'notices') renderNotices(visible, gone);
  if (S.page === 'accounts') renderAccounts(d);
  if (S.page === 'prefs') renderPrefs(d);
  if (PERSONAL.has(S.page)) {
    // Opened before the accounts were known, or its selected role changed: read it now.
    const view = S.personal[S.page], choice = personalRoleChoice();
    if (S.page === 'recommend') syncRecommendProgress(d);
    if (choice && personalAsked(view) && !view.loading && view.role !== choice.roleId) loadPersonal(S.page);
    else renderPersonal(S.page);
  } else if (d.recommend_progress) {
    syncRecommendProgress(d);
  }
  if (S.page === 'phone') renderPhone(d);
  if (S.page === 'live_coach') renderLiveCoach(d);
  if (S.page === 'chat') renderChat(d);
  if (S.page === 'settings') renderSettings(d);
  if (S.page === 'diagnostics') renderChecks(d);
  if (S.page !== 'about') return;
  $('about-version').textContent = d.app_version;
  const safeSite = typeof d.site === 'string' && /^https:\/\//.test(d.site) ? d.site : '';
  $('site-link').classList.toggle('hidden', !safeSite);
  if (safeSite) $('site-link').href = safeSite;
  const visibleUpdate = d.update && !d.update.silent ? d.update : null;
  $('update-state').textContent = visibleUpdate ? UPDATE_STATE[visibleUpdate.state]?.(visibleUpdate.version) || ''
    : d.load_failed ? '上次更新未能启动，当前仍在使用原版本。' : S.updateMessage || '';
}

const goButton = (page, text) => page === S.page ? '' : `<button type="button" class="btn ghost small" data-goto="${page}">${esc(text)}</button>`;
const runButton = (action, text) => `<button type="button" class="btn primary" data-action="${action}">${esc(text)}</button>`;
const accountButton = () => goButton('accounts', '查看账号');
const manualButton = () => '<button type="button" class="link" data-manual="1">已有 Token 或邀请码</button>';

function joinHint(d) {
  if (d.settings?.capture_mode === 'pktmon') return '加入后如弹出 Windows 权限提示，请点“是”。';
  if (d.settings?.capture_mode === 'none') return '加入后请先到“设置”检查网络组件，再登录游戏。';
  return '加入后，保持助手开启，在这台电脑上登录游戏。';
}

// The status of the local program is independent of account checks and the
// last uploaded battle report. Use the same explanation and fix at each entry.
function captureView(d) {
  const c = d.capture || {};
  if (!d.tokens.length) return { cls: 'idle', icon: 'user', title: '先加入，再登录游戏', desc: joinHint(d),
    dot: '', side: '未加入', actions: runButton('join_public', '一键加入') + manualButton() };
  if (d.tokens.every((a) => a.state === 'invalid')) return { cls: 'err', icon: 'alert', title: '账号凭据已失效',
    desc: '请在“账号”页删除标有“Token 无效”的账号，再点“一键加入”。', dot: 'err', side: '账号失效', actions: accountButton() };
  const wait = (title, desc, side, actions = '', icon = 'clock') => ({ cls: 'wait', icon, title, desc, dot: 'wait', side, actions });
  switch (c.state) {
    case 'running':
      if (d.phone?.blind) return wait('未读到手机游戏数据', '手机连接已通过这台电脑，但还没读到游戏数据。请重新抓包，再登录游戏。', '未读到数据', runButton('restart_capture', '重新抓包'), 'alert');
      if (c.lost) return wait('换网后暂未看到游戏连接', '如果还在玩，请重新抓包再登录游戏。已退出游戏可以忽略。', '等待连接', runButton('restart_capture', '重新抓包'), 'alert');
      if (c.retrying) return wait('上传暂时中断', '程序正在自动重试，通知可能延迟。请检查这台电脑的网络。', '上传重试中', goButton('diagnostics', '查看诊断'), 'refresh');
      return { cls: '', icon: 'wave', title: '上报已启动', desc: d.stats?.connections
        ? `已运行 ${duration(Date.now() / 1000 - c.since)}，最近检测到游戏连接。`
        : '暂未看到游戏连接。没在玩时为 0 很正常，玩游戏时请保持助手开启。', dot: 'run', side: d.stats?.connections ? '上报中' : '等待游戏' };
    case 'starting': return wait('正在启动上报', c.backend === 'pktmon' && !c.reusing
      ? '如果出现 Windows 权限确认框，请点“是”。' : '正在准备网络组件，请稍候。', '启动中');
    case 'stopping': return wait('正在停止上报', '正在保存还没上传的数据，请稍候。', '停止中');
    case 'error': {
      const error = c.error || '';
      const missing = error.includes('dumpcap not found');
      const denied = error.includes('pktmon uac cancelled');
      const blocked = error.includes('pktmon elevate failed: WinError 5');
      const account = error.includes('HTTP 401');
      const title = denied ? '未获得 Windows 权限' : blocked ? 'Windows 拒绝了权限请求' : missing ? '未找到可用的网络组件' : '上报已停止';
      const desc = missing && d.settings?.pktmon ? '请在“设置”里切换到 Windows 内置抓包，或重新选择 Wireshark。'
        : c.hint || '请先重试。若仍无法启动，请在“诊断”页查看检查结果。';
      const actions = account ? accountButton() : missing || blocked ? goButton('settings', '检查网络组件')
        : runButton('start', '重试') + (error.includes('pktmon') || error.includes('dumpcap')
          ? goButton('settings', '网络设置') : goButton('diagnostics', '查看诊断'));
      return { cls: 'err', icon: 'alert', title, desc, dot: 'err', side: '上报停止', actions };
    }
    default: return { cls: 'idle', icon: 'pause', title: '上报未启动', desc: '开始上报后，再在这台电脑上登录游戏。', dot: '', side: '未运行', actions: runButton('start', '开始上报') };
  }
}

function renderRelogin(d) {
  const messages = (d.relogin?.messages || []).join('\n');
  const detail = $('relogin-detail'), short = $('m-relogin');
  if (detail.textContent !== messages) detail.textContent = messages;
  short.textContent = d.relogin?.short || '';
  short.title = messages;
  detail.hidden = short.hidden = !messages;
}

function renderChrome(d, visible = visibleNotices()) {
  const view = captureView(d);
  $('side-dot').className = 'dot ' + view.dot;
  $('side-state').textContent = view.side;
  $('side-detail').textContent = `版本 ${d.app_version}`;
  const s = d.stats;
  $('top-stats').classList.toggle('hidden', !d.tokens.length || S.page === 'overview' && !d.relogin?.short);
  $('m-uploaded').textContent = count(s.uploaded);
  $('m-pending').textContent = count(s.pending);
  $('m-last').textContent = s.uploaded_at ? ago(s.uploaded_at) : '-';
  $('m-last-at').title = s.uploaded_at ? '最近一次上传战报 ' + clock(s.uploaded_at, true) : '有新战报上传才会显示时间，与游戏登录无关';
  $('m-conn').textContent = s.connections;
  renderRelogin(d);
  const noticesOn = noticesEnabled(d);
  const ovAccountsTitle = $('ov-accounts-title');
  if (ovAccountsTitle) ovAccountsTitle.textContent = noticesOn ? '账号与手机' : '账号';
  $('nav-notices')?.classList.toggle('hidden', !noticesOn);
  $('nav-prefs')?.classList.toggle('hidden', !noticesOn);
  $('nav-phone')?.classList.toggle('hidden', !noticesOn);
  const liveCoachOn = Array.isArray(d.tokens) && d.tokens.some((a) => a && a.live_coach === true);
  $('nav-live-coach')?.classList.toggle('hidden', !liveCoachOn);
  $('ov-notices-card')?.classList.toggle('hidden', !noticesOn);
  $('open-mini')?.classList.toggle('hidden', MINI || !window.warroomWindow || !noticesOn);
  const unseen = noticesOn ? visible.filter((n) => n.seq > S.seenNotices).length : 0;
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

function renderBanners(d, visible = visibleNotices()) {
  const parts = [];
  const inAccounts = S.page === 'accounts';
  const onboarding = S.page === 'notices' && !visible.length
    || (PERSONAL.has(S.page) || S.page === 'phone') && !d.tokens.some(hasRole);
  const invalid = d.tokens.filter((a) => a.state === 'invalid');
  const allInvalid = invalid.length && invalid.length === d.tokens.length;
  const waiting = d.tokens.filter((a) => a.state === 'problem' || a.state === 'pending' && !isNeedLogin(a));
  const hasRoleHere = d.tokens.some(hasRole);
  if (!inAccounts && invalid.length && !((onboarding || S.page === 'overview') && allInvalid)) {
    const text = d.tokens.some(isNeedLogin) ? '可在“账号”页删除失效的账号。'
      : '请到“账号”页删除失效的账号，需要继续使用时再点“一键加入”。';
    parts.push(banner('error', 'alert', `<b>Token 无效</b>　${esc(invalid.map((a) => a.token).join('、'))} 已失效。${text}`, accountButton()));
  }
  const asking = d.tokens.filter((a) => a.confirm);
  if (!inAccounts && asking.length) {
    parts.push(banner('warn', 'user', `<b>${esc(asking[0].confirm.title)}</b>　${esc(asking.map(accountDisplay).join('、'))}`,
      goButton('accounts', '确认是否本人')));
  }
  if (!inAccounts && (!onboarding || hasRoleHere)) {
    if (waiting.length) {
      parts.push(banner(waiting.some((a) => a.state === 'problem') ? 'error' : 'warn', 'user',
        waiting.map((a) => `${esc(accountDisplay(a))}　${esc(a.problem?.title || accountState(a)[0])}`).join('，'), accountButton()));
    } else if (!hasRoleHere && d.tokens.some(isNeedLogin) && d.capture.state === 'running' && !d.relogin?.messages?.length && !captureView(d).cls) {
      parts.push(banner('info', 'play', LOGIN_STEPS, accountButton()));
    } else if (!hasRoleHere && d.tokens.some((a) => a.state === 'offline')) {
      const offlineErr = d.tokens.find((a) => a.state === 'offline' && a.error)?.error;
      parts.push(banner('warn', 'refresh', esc(offlineErr || '暂时无法确认账号状态，稍后会自动重试。'), accountButton()));
    }
  }
  if (!onboarding && !allInvalid && d.tokens.length && S.page !== 'overview' && S.page !== 'diagnostics') {
    const v = captureView(d);
    if (d.capture.state === 'error' || d.capture.state === 'stopped' || v.icon === 'alert' || d.capture.retrying) {
      parts.push(banner(v.cls === 'err' ? 'error' : 'warn', v.icon, `<b>${esc(v.title)}</b>　${esc(v.desc)}`, v.actions));
    } else if (d.capture.state === 'starting') {
      parts.push(banner('info', 'clock', `<b>${esc(v.title)}</b>　${esc(v.desc)}`));
    }
  }
  if (d.settings?.in_temp_dir) {
    parts.push(banner('warn', 'alert', '<b>程序在临时文件夹中运行</b>　请先退出程序，把完整压缩包解压到固定文件夹，再双击 stzb-warroom.exe。'));
  } else if (d.settings?.window_missing) {
    parts.push(banner('warn', 'alert', '<b>内置窗口文件不完整</b>　浏览器中无法使用置顶小窗和桌面弹窗。请将完整安装包解压到新文件夹后再运行。'));
  }
  if (!noticesEnabled(d) && d.notice_banner && !S.dismissed.has('notice-disabled')) {
    parts.push(banner('info', 'info', esc(d.notice_banner), '', 'notice-disabled'));
  }
  for (const hint of d.hints || []) {
    if (!S.dismissed.has(hint.id)) parts.push(banner('warn', 'info', esc(hint.text), '', hint.id));
  }
  const visibleUpdate = d.update && !d.update.silent ? d.update : null;
  if (visibleUpdate) parts.push(updateBanner(visibleUpdate, d));
  else if (d.load_failed) parts.push(banner('warn', 'info', `下载的新版本 <b>${esc(d.load_failed)}</b> 在这台电脑上没能启动，现在用的还是 ${esc(d.app_version)}。请下载完整安装包，解压后替换原来的程序文件夹。`));
  // The first start of a new version: what it brought, until the player closes it.
  const updatedId = d.updated ? 'updated-' + d.updated.version : '';
  if (d.updated && !S.dismissed.has(updatedId)) {
    S.closeAt.notes = S.closeAt.notes || Date.now() + UPDATED_SHOWN * 1000;
    parts.push(banner('info', 'check', `<b>已更新到 ${esc(d.updated.version)}</b>${releaseNotes(d.updated.notes)}`, '', updatedId, 'notes'));
  }
  const html = parts.join('');
  if ($('banners').dataset.html !== html) { $('banners').innerHTML = html; $('banners').dataset.html = html; tickBanners(); }
}

const UPDATE_STATE = {
  available: (v) => `有新版本 ${v}`,
  unverified: (v) => `发现新版本 ${v}（网络波动，待重新检查）`,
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
  const download = /^https:\/\//.test(u.url || '')
    ? `<a class="btn" href="${esc(u.url)}" target="_blank" rel="noopener">下载完整包</a>` : goButton('about', '查看更新');
  switch (u.state) {
    case 'downloading': return banner('info', 'clock', `正在下载新版本 ${v}…${notes}`);
    case 'ready':
      if (u.auto_restart_at) {
        return banner('info', 'info',
          `新版本 ${v} 已下载，将在 <b data-restart-at="${Math.floor(u.auto_restart_at)}"></b> 秒后自动重启以生效。${notes}`,
          '<button class="btn primary" data-action="restart_for_update">立即重启</button><button class="btn ghost" data-action="defer_update">稍后</button>');
      }
      return banner('info', 'info', `新版本 ${v} 已下载，重启程序后生效。${notes}`, '<button class="btn primary" data-action="restart_for_update">立即重启</button>');
    case 'failed': return banner('warn', 'info', `新版本 ${v} 下载失败。稍后会自动重试，也可在“关于”页点“检查更新”。${notes}`, download);
    case 'unverified': {
      const retry = '<button class="btn primary" data-action="check_update">重新检查</button>';
      const page = /^https:\/\//.test(u.url || '')
        ? `<a class="btn ghost" href="${esc(u.url)}" target="_blank" rel="noopener">前往下载页</a>` : '';
      return banner('warn', 'info', `发现新版本 ${v}，当前更新源网络不稳定，暂无法确认是否支持在线更新。请稍后点“重新检查”，无需急着下载完整包。${notes}`, retry + page);
    }
    default:
      if (d.load_failed === u.version) return banner('warn', 'info', `新版本 ${v} 已下载，但在这台电脑上没能启动，现在用的还是 ${esc(d.app_version)}。请下载完整安装包，解压后替换原来的程序文件夹。${notes}`, download);
      return banner('info', 'info', `发现新版本 ${v}，请下载完整安装包，解压后替换原来的程序文件夹。${notes}`, download);
  }
}

// Keep the reference time still while reports are being uploaded. The normal
// one-second UI refresh must not trigger a new read or replace the selector.
function renderBattleTime(force = false) {
  const choices = personalRoleChoices();
  $('ov-battle').classList.toggle('hidden', !choices.length);
  if (!choices.length) {
    S.battleRead = null;
    S.battleRole = null;
    $('ov-battle-role').innerHTML = '';
    $('ov-battle-role').dataset.html = '';
    $('ov-battle-time').textContent = '';
    return;
  }
  const choice = choices.find(c => c.roleId === S.battleRole)
    || choices.find(c => c.roleId === c.a.role.id) || choices[0];
  const select = $('ov-battle-role');
  const html = choices.map(c => `<option value="${esc(c.roleId)}">${esc(c.server ? c.name + ' · ' + c.server : c.chip)}</option>`).join('');
  if (select.dataset.html !== html) { select.innerHTML = html; select.dataset.html = html; }
  select.disabled = choices.length === 1;
  if (select.value !== String(choice.roleId)) select.value = String(choice.roleId);
  const key = JSON.stringify([choice.index, choice.a.token, choice.roleId, choice.label]);
  if (S.battleRead?.key === key && (!force || S.battleRead.loading)) return;
  const read = S.battleRead = { key, loading: true };
  loadBattleTime(choice, read);
}

async function loadBattleTime(choice, read) {
  const text = $('ov-battle-time'), button = $('ov-battle-refresh');
  text.textContent = '读取中…';
  button.disabled = true;
  button.textContent = '刷新';
  try {
    const result = await act('latest_battle', { index: choice.index, role: choice.roleId }, { quiet: true });
    if (S.battleRead !== read) return;
    if (!result || (result.time !== null && typeof result.time !== 'string')) throw new Error();
    text.textContent = result.time || '暂无战报';
  } catch {
    if (S.battleRead !== read) return;
    text.textContent = '读取失败';
    button.textContent = '重试';
  } finally {
    read.loading = false;
    if (S.battleRead === read) button.disabled = false;
  }
}

$('ov-battle-role').addEventListener('change', () => {
  S.battleRole = Number($('ov-battle-role').value);
  renderBattleTime();
});
$('ov-battle-refresh').addEventListener('click', () => renderBattleTime(true));

function renderOverview(d, visible = visibleNotices()) {
  const view = captureView(d);
  $('hero').className = 'hero ' + view.cls;
  $('hero-icon').innerHTML = icon(view.icon);
  $('hero-title').textContent = view.title;
  $('hero-desc').textContent = d.tokens.length ? view.desc : view.desc + SHARING;
  const actions = view.actions || '';
  if ($('hero-actions').dataset.html !== actions) { $('hero-actions').innerHTML = actions; $('hero-actions').dataset.html = actions; }
  // What the top bar's figures are, said in words (2026-11-07 user: nobody finds the hover tips).
  const st = d.stats, running = d.capture.state === 'running';
  const tile = (symbol, label, value, note, cls = '') => `<div class="ov-stat${cls}"><span>${icon(symbol)}${label}</span><b>${esc(value)}</b><small>${esc(note)}</small></div>`;
  const stats = [
    // Battle reports, not rows (2026-11-13 user); 已上传 counts every launch on this computer.
    tile('upload', '已上传战报', st.uploaded.toLocaleString(), '这台电脑累计上传的战报'),
    tile('clock', '待上传战报', st.pending == null ? '-' : st.pending.toLocaleString(), st.pending == null ? '开始上报后显示' : st.pending ? '网络恢复后会自动补传' : '暂无待上传的战报', st.pending ? ' warn' : ''),
    tile('refresh', '最近上传战报', st.uploaded_at ? ago(st.uploaded_at) : '-', st.uploaded_at ? clock(st.uploaded_at, true) : running ? '有新战报上传才显示时间' : '还没有上传战报'),
    tile('network', '游戏连接', String(st.connections), st.connections ? '最近 5 分钟看到的游戏连接' : '最近 5 分钟没看到：没在玩时正常'),
  ].join('');
  if ($('ov-stats').dataset.html !== stats) { $('ov-stats').innerHTML = stats; $('ov-stats').dataset.html = stats; }
  renderBattleTime();
  // The accounts with their push binding, and the phone through this computer (2026-11-07 user:
  // the push's state is here, not on 账号).
  const noticesOn = noticesEnabled(d);
  const phone = d.phone || { exits: [] };
  const { pipes, problems } = phoneForwarding(phone.exits);
  const rows = d.tokens.map((a) => {
    const [label, cls] = accountState(a);
    const acctNoticesOn = noticesOn && accountNoticesEnabled(a);
    const b = acctNoticesOn && hasRole(a) && a.bark && !a.bark.disabled ? a.bark : null;
    const jump = a.role ? ` data-goto-role="${esc(a.role.id)}" data-goto-step="0"` : '';
    const push = !b ? '' : !b.bound ? `<span class="push">手机推送未绑定</span><button class="link" data-goto="phone"${jump}>去绑定</button>`
      : b.error ? `<span class="push err" title="${esc(b.error)}">推送失败：${esc(b.error)}</span><button class="link" data-goto="phone"${jump}>去看看</button>`
      : `<span class="push ok">已绑定${b.kind === 'ntfy' ? '安卓' : ' iPhone'}</span>`;
    const muted = acctNoticesOn && a.state !== 'invalid' && a.local_notify === false ? '<span class="push">本机已静默</span>' : '';
    const sub = [push, muted].filter(Boolean).join('');
    const labelName = isNeedLogin(a) && !a.role ? '新账号（待登录游戏）' : accountDisplay(a);
    const onlineBadge = a.state === 'ok' && Array.isArray(a.bound_roles) && a.bound_roles.some((r) => r.online)
      ? '<i class="bound-now">在线</i>' : '';
    return `<div class="mini ov-account"><div class="main-text"><b>${esc(labelName)}</b>${onlineBadge}${sub ? `<div class="sub-line">${sub}</div>` : ''}</div><span class="state ${cls}">${esc(label)}</span></div>`;
  });
  if (noticesOn && d.tokens.length && phone.running && !phone.waiting && !phone.enroll) {
    const [text, cls] = pipes ? [`手机正在经这台电脑玩：${pipes} 条游戏连接`, 'ok'] : problems.length ? [problems[0], 'warn'] : ['没有手机经这台电脑玩', ''];
    rows.push(`<div class="mini ov-account"><div class="main-text"><b>手机</b><div class="sub-line"><span class="push ${cls}">${esc(text)}</span></div></div><button class="btn ghost small" data-goto="phone">设置</button></div>`);
  }
  const accounts = rows.join('') || '<div class="empty">还没有账号</div>';
  if ($('ov-accounts').dataset.html !== accounts) { $('ov-accounts').innerHTML = accounts; $('ov-accounts').dataset.html = accounts; }

  const recent = visible.slice(-6).reverse();
  $('ov-notices').innerHTML = recent.length ? recent.map((n) => `<div class="mini"><span class="tag ${esc(n.level)}">${esc(n.tag || '通知')}</span><span class="main-text">${esc(n.title)}</span><span class="time">${clock(n.time)}</span></div>`).join('')
    : `<div class="empty">${d.tokens.some(canNotify) && !d.tokens.some(showLocal) ? '本机通知已关闭' : '暂无通知'}</div>`;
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
  const cd = t.countdown && Array.isArray(t.countdown.at) ? t.countdown : null;
  // Durations grow longer than the original arrival text when the clock starts.
  const minTimeWidth = cd?.draw?.some?.(Boolean) ? 122 : 92;
  const cols = MINI ? '' : `<colgroup>${share.map((w, i) => `<col data-w="${(w * 100 / total).toFixed(1)}"${i === cd?.col ? ` data-time="${minTimeWidth}"` : ''}>`).join('')}</colgroup>`;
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
      return `<tr class="has-detail${open ? ' open' : ''}" data-detail="${esc(id)}" tabindex="0" aria-expanded="${open}" title="点一下${open ? '收起' : '看阵容和战法'}">${cells}</tr>`
        + (open ? `<tr class="detail"><td colspan="${t.columns.filter((h, i) => shown(i)).length}">${detail.map((l) => `<div>${esc(l)}</div>`).join('')}</td></tr>` : '');
    }).join('')}</tbody></table></div>`;
}
// The columns' widths noticeTable gives as data-w, set through the DOM, which the CSP allows.
function colWidths(root) {
  const available = Math.max(1, root.clientWidth - 42);
  for (const group of root.querySelectorAll('colgroup')) {
    const time = group.querySelector('[data-time]');
    const original = Number(time?.dataset.w) || 0;
    const needed = time ? Math.min(40, Number(time.dataset.time) * 100 / available) : 0;
    const scale = needed > original ? (100 - needed) / (100 - original) : 1;
    for (const col of group.children) {
      col.style.width = `${col === time ? Math.max(original, needed) : Number(col.dataset.w) * scale}%`;
    }
  }
}
if (!MINI && typeof ResizeObserver !== 'undefined') {
  let lastWidth = 0;
  new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width;
    if (width && width !== lastWidth) colWidths(entry.target);
    lastWidth = width;
  }).observe($('notice-list'));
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
  for (const el of document.querySelectorAll('#notice-list .countdown')) {
    const label = left(Number(el.dataset.at));
    if (el.textContent !== label) el.textContent = label;
  }
  for (const el of document.querySelectorAll('#notice-list td.cd')) {
    const label = short(Number(el.dataset.at), el.dataset.draw);
    if (el.textContent !== label) el.textContent = label;
    el.classList.toggle('soon', Number(el.dataset.at) - gameNow() < 60);
  }
  if (S.data && (MINI || S.page === 'notices')) renderTapFeedback(S.data);
  if (S.page === 'notices' && gameNow() >= S.nextFlip) renderNotices();  // a raid landed: the order changes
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

// Use the same visible set for the badge, the overview and the list.
function visibleNotices(gone = withdrawnArmies()) {
  return latestOfPlaces(S.notices.filter((n) => n.seq > S.hiddenBefore && !n.hidden && live(n) && !withdrawnAll(n, gone)))
    .filter((n) => !landedAll(n, gone));
}

function guideCard({ icon: mark, title, desc, actions, cls = '' }, extra = '') {
  return `<div class="guide-card setup ${cls}"><i aria-hidden="true">${icon(mark)}</i>
    <h3>${esc(title)}</h3>${desc ? `<p>${esc(desc)}</p>` : ''}
    ${actions ? `<div class="row-actions">${actions}</div>` : ''}${extra}</div>`;
}

function noticeHelp(d) {
  const hasLinks = d.stats?.connections > 0;
  const tip = hasLinks ? '游戏连接有记录。请在“账号”里核对角色，再查看“提醒”里的点地和过滤设置。'
    : '如果正在玩，请先开助手，再彻底退出游戏重登。支持本机游戏和模拟器，云游戏无法识别。';
  return `<details class="notice-help"><summary>收不到通知？</summary><div>
    <p>${tip}</p>
    <p>过期和撤回的敌情会自动消失。电脑上玩无需配置手机。</p>
    <div class="row-actions">${goButton(hasLinks ? 'accounts' : 'settings', hasLinks ? '查看账号' : '检查网络组件')}${goButton('diagnostics', '查看诊断')}</div>
    </div></details>`;
}

// Show one next step. Network setup only gates pages that need the first
// login. A role already available for queries does not require live capture.
function setupGuide(d, notices = false) {
  const tokens = d.tokens || [];
  const capture = captureView(d);
  if (!tokens.length) return guideCard(capture, `<small>${SHARING}</small>`);
  if (capture.cls) return guideCard(capture);
  if (notices && tokens.some(canNotify) && !tokens.some(showLocal)) {
    return guideCard({ icon: 'bell', title: '本机通知已关闭', desc: '需要在这台电脑看通知时，请在“账号”页打开对应账号的“本机通知”。', actions: accountButton() });
  }
  if (notices && tokens.some(showLocal)) {
    if (d.relogin?.messages?.length) return guideCard({ icon: 'bell', title: '暂无通知' });
    if ((d.notice_prefs?.values?.mode === 'incoming' || d.notice_prefs?.values?.garrison === false) && !d.notice_prefs.error) {
      return guideCard({ icon: 'bell', title: '暂无通知', desc: '当前提醒方式为“仅敌袭”，点开地块不会提醒。', actions: goButton('prefs', '查看提醒设置') });
    }
    const active = tokens.filter(showLocal);
    if (active.every(a => a.stream === false)) return guideCard({ icon: 'refresh', title: '通知连接中断',
      desc: '正在重新连接。若持续收不到通知，请检查网络和账号状态。', actions: goButton('diagnostics', '查看诊断') });
    if (active.some(a => a.received_tap && !a.uploaded_game && a.stream === true)) return guideCard({ icon: 'bell',
      title: '通知已连接', desc: '已收到点地，新的敌情会显示在这里。' }, noticeHelp(d));
    if (active.some(a => a.uploaded_game && a.stream === true)) return guideCard({ icon: 'bell',
      title: '游戏数据已上传，通知已连接', desc: '在游戏里点开有敌军的地块或要塞试试，结果会显示在这里。' }, noticeHelp(d));
    if (active.some(a => a.uploaded_game && a.stream == null)) return guideCard({ icon: 'clock',
      title: '游戏数据已上传，正在连接通知', desc: '连接后，在游戏里点开有敌军的地块或要塞。' });
    if (active.some(a => a.role?.id && !a.uploaded_game)) return guideCard({ icon: 'play',
      title: '角色已绑定，等待游戏数据', desc: d.stats?.connections ? '请在游戏里点开地块试试。仍没反应时，请退出游戏再登录。' : '请在这台电脑上进入游戏，已在游戏里请退出再登录。' }, noticeHelp(d));
    const desc = d.stats?.connections === 0 ? '进入游戏后，符合提醒设置的敌情会显示在这里。'
      : '在游戏里点开有敌军的地块或要塞，符合提醒设置的敌情会显示在这里。';
    return guideCard({ icon: 'bell', title: '暂无通知', desc }, noticeHelp(d));
  }
  const issue = tokens.find((a) => a.state === 'problem' || a.state === 'pending' && !isNeedLogin(a));
  if (issue) return guideCard({ icon: 'user', title: issue.problem?.title || accountState(issue)[0],
    desc: issue.pending?.text || '请到“账号”页查看详情，无需重复加入。', actions: accountButton() });
  if (tokens.some(isNeedLogin)) {
    return guideCard({ icon: 'play', title: '登录游戏，绑定角色', desc: LOGIN_STEPS, actions: accountButton() },
      notices ? noticeHelp(d) : '');
  }
  if (tokens.some((a) => a.state === 'offline')) {
    const offlineErr = tokens.find((a) => a.state === 'offline' && a.error)?.error;
    const isBlocked = offlineErr && offlineErr.includes('杀毒软件');
    return guideCard({ icon: isBlocked ? 'alert' : 'refresh',
      title: isBlocked ? '连接被杀毒软件或代理拦截' : '暂时无法确认账号状态',
      desc: offlineErr ? `${offlineErr}。处理后程序会自动重试，无需删除账号。` : '请检查网络，程序会自动重试。无需删除账号。',
      actions: runButton('refresh_accounts', '重新检查') + goButton('diagnostics', '查看诊断') });
  }
  if (tokens.some((a) => a.state === 'checking')) return guideCard({ icon: 'clock', title: '正在检查账号…' });
  return guideCard({ icon: 'user', title: '暂无可用角色', desc: '请在“账号”页查看角色状态。', actions: accountButton() });
}

function noticesEmpty() {
  if (!S.data) return '<div class="empty">正在读取通知…</div>';
  if (MINI) {
    const d = S.data;
    const text = !d.tokens.length ? '请在主窗口加入账号'
      : d.tokens.every((a) => a.state === 'invalid') ? '请在主窗口检查账号'
      : captureView(d).cls ? captureView(d).title
      : !d.tokens.some(canNotify) ? '请在主窗口查看账号状态'
      : d.tokens.some(canNotify) && !d.tokens.some(showLocal) ? '本机通知已关闭' : '暂无通知';
    return `<div class="empty">${esc(text)}</div>`;
  }
  return setupGuide(S.data, true);
}

function latestTap(active) {
  const now = Date.now() / 1000;
  let latest;
  for (const a of active) {
    if (!a.tap || now - a.tap.at >= 12) continue;
    if (!latest || (a.tap.stamp && latest.tap.stamp ? a.tap.stamp > latest.tap.stamp : a.tap.at > latest.tap.at)) latest = a;
  }
  return latest;
}

function renderTapFeedback(d) {
  const active = (d.tokens || []).filter(showLocal);
  const current = latestTap(active);
  const tap = !MINI && current;
  const text = tap ? tap.tap.text : '';
  let warning = '';
  if (d.capture?.state === 'running' && active.length && !d.relogin?.messages?.length) {
    if (d.capture.retrying || d.capture.lost || d.phone?.blind) {
      if (MINI) warning = captureView(d).title;
    } else {
      const offline = tap?.stream === false ? tap : active.find(a => a.stream === false);
      if (offline && (tap || MINI || active.length > 1 || visibleNotices().length)) {
        const who = active.length > 1 ? `${accountDisplay(offline)} ` : '';
        warning = `${who}通知连接中断，正在重连`;
      }
    }
  }
  for (const [box, value] of [[$('tap-feedback'), text], [$('notice-connection'), warning]]) {
    if (box.textContent !== value) box.textContent = value;
    box.hidden = !value;
  }
  return current?.tap;
}

function tapKey(tap) {
  if (!tap) return null;
  if (tap.stamp) return `${tap.role ?? ''}|s:${tap.stamp}`;
  if (tap.seq) return `${tap.role ?? ''}|q:${tap.seq}`;
  return `${tap.role ?? ''}|a:${tap.at ?? ''}|p:${tap.place ?? ''}|t:${tap.text ?? ''}`;
}

// A sequence identifies an immutable notice. Rebuild its rows only for new
// content or a change in the view, including recalls and timed arrivals.
let noticeDrawn = null;
function renderNotices(visible, gone = withdrawnArmies()) {
  visible ??= visibleNotices(gone);
  const recent = S.data && renderTapFeedback(S.data);
  const noticeTapped = S.noticeTapped;
  S.noticeTapped = false;
  const recentKey = tapKey(recent);
  if (recentKey && recentKey !== S.tapSeen) {
    S.tapSeen = recentKey;
    // A new tap without a card (or without coordinates) must not leave the old place marked as current.
    if (recent.place) S.tapped = { role: recent.role, place: recent.place };
    else if (!noticeTapped) S.tapped = null;
  }
  const list = [...visible].reverse();
  const showTools = visible.length || S.data?.tokens?.some(showLocal);
  $('notice-tools').classList.toggle('hidden', !showTools);
  $('clear-notices').classList.toggle('hidden', !visible.length);
  const key = list.length ? JSON.stringify([list.map((n) => n.seq), [...gone], S.tapped, [...S.openRows], S.clock]) : null;
  if (key && key === noticeDrawn && gameNow() < S.nextFlip) {
    tickCountdowns();
    return;
  }
  const pinned = list.filter((n) => n.tapped && S.tapped && S.tapped.role === n.role && S.tapped.place === n.tapped);
  const others = list.filter((n) => !pinned.includes(n));
  const coming = others.map((n) => [n, nextArrival(n, gone)]).filter(([, at]) => at).sort((a, b) => a[1] - b[1]);
  const rest = others.filter((n) => !nextArrival(n, gone));
  S.nextFlip = Math.min(Infinity, ...list.map((n) => Math.min(nextArrival(n, gone) || Infinity, nextRowLanding(n))));
  const card = (n, at, latest = false) => {
    const current = latest && (n.category === 'garrison' || n.tag === '查看');
    const tag = current ? '刚点开' : n.tag || '通知';
    // A notice whose table counts down in its rows says when it came; else when its raid lands.
    const when = at && !countsDown(n) ? `<span class="when countdown" data-at="${at}" title="${clock(at)} 到"></span>`
      : `<span class="when" title="${clock(n.time, true)}">${clock(n.time)}</span>`;
    return `<article class="notice ${esc(n.level)}${at ? ' coming' : ''}"><span class="tag ${esc(n.level)}${current ? ' current' : ''}">${esc(tag)}</span>
      <div class="title">${esc(n.title)}</div>
      ${when}
      ${noticeBody(n, gone)}</article>`;
  };
  const html = list.length
    ? pinned.map((n) => card(n, nextArrival(n, gone), true)).join('')
      + coming.map(([n, at]) => card(n, at)).join('')
      + rest.map((n) => card(n)).join('')
    : noticesEmpty();
  const root = $('notice-list');
  if (key || noticeDrawn || root.dataset.html !== html) {
    const helpOpen = root.querySelector?.('.notice-help')?.open;
    root.innerHTML = html;
    root.dataset.html = key ? '' : html;
    if (helpOpen && !key) root.querySelector('.notice-help')?.setAttribute('open', '');
    if (!MINI && key) colWidths(root);
  }
  noticeDrawn = key;
  tickCountdowns();
  if (S.notices.length && !MINI) {
    S.seenNotices = S.notices[S.notices.length - 1].seq;
    store.set('seenNotices', S.seenNotices);
  }
}

function renderAccounts(d) {
  const key = JSON.stringify([d.tokens, d.capture?.state, d.settings?.capture_mode]);
  if (key === S.accountsKey) return;
  S.accountsKey = key;
  const hasOk = d.tokens.some((a) => a.state === 'ok');
  const hasNeedLogin = d.tokens.some(isNeedLogin);
  $('add-public')?.classList.toggle('hidden', hasNeedLogin);
  $('add-help').textContent = joinHint(d) + SHARING;
  const running = d.capture?.state === 'running';
  $('account-list').innerHTML = d.tokens.map((a, index) => {
    const [label, cls] = accountState(a);
    const role = a.role ? a.role.label : '';
    const title = a.state === 'invalid' ? '已失效的账号' : a.role ? roleName(role)
      : (a.name && a.name !== '邀请加入' ? a.name : isNeedLogin(a) ? '新账号（待登录游戏）' : '已添加的账号');
    const expireAt = Number(a.pending?.expires_at) || 0;
    const expireSpan = expireAt > 0
      ? `<span data-expire-at="${expireAt}">${esc(expireCountdownText(expireAt))}</span>`
      : '未绑定的账号会自动失效，失效后即可删除';
    let problem = '';
    if (a.state === 'problem') problem = `<div class="account-problem"><b>${esc(a.problem?.title || '账号需要处理')}</b><br>${esc(a.problem?.text || '请稍后重试，仍无法使用时请联系管理员。')}</div>`;
    else if (a.state === 'invalid') problem = `<div class="account-problem">这个账号已失效。请点下方“删除账号”，${hasNeedLogin ? '再用待登录的账号绑定角色。' : '需要继续使用时再点“一键加入”。'}</div>`;
    else if (isNeedLogin(a) && !running) problem = '<div class="account-problem warn">请先完成上报启动，再登录游戏。无需重复加入。</div>';
    else if (a.state === 'pending' && a.pending && hasOk && isNeedLogin(a)) problem = `<div class="account-problem warn"><b>${esc(a.pending.title)}</b><br>当前已有正常运行的账号。若你只玩 1 个网易账号，可忽略此项（不影响正常使用），${expireSpan}。若要在同电脑多开另一个网易账号，登录该账号即可绑定。</div>`;
    else if (a.state === 'pending' && a.pending) problem = `<div class="account-problem warn"><b>${esc(a.pending.title)}</b><br>${esc(a.pending.text)}${expireAt > 0 ? `<br><span class="muted">${expireSpan}。</span>` : ''}</div>`;
    else if (a.state === 'pending') problem = '<div class="account-problem warn">账号正在等待确认，请勿重复加入。</div>';
    else if (a.state === 'no_role') problem = `<div class="account-problem warn">${LOGIN_STEPS}</div>`;
    // A new device of this account asks whether it is the player's (the server's words, 2026-11-12).
    // A new computer joining may be an internet cafe's (the server's `temp`): 是我，临时用.
    if (a.confirm) problem = `<div class="account-problem warn"><b>${esc(a.confirm.title)}</b><br>${esc(a.confirm.text)}
      <div class="row-actions"><button class="btn primary small" data-action="rejoin_answer" data-index="${index}" data-answer="yes" data-confirm="确定是你本人？">是我</button>
      ${a.confirm.temp ? `<button class="btn ghost small" data-action="rejoin_answer" data-index="${index}" data-answer="temp" data-confirm="确定是你本人在网吧等别人的电脑上用？那台电脑 12 小时不用就自动失效。">是我，临时用（网吧）</button>` : ''}
      <button class="btn ghost small danger-text" data-action="rejoin_answer" data-index="${index}" data-answer="no">不是我</button></div></div>` + problem;
    else if (a.state === 'offline') problem = `<div class="account-problem warn">${esc(a.error || '暂时无法确认账号状态')}。程序会自动重试，无需删除账号。
      <div class="row-actions">${runButton('refresh_accounts', '重新检查')}</div></div>`;
    // The name and state first, what it is next, then what can be done with it (2026-11-07 user:
    // the page was hard to read). Push is bound on 手机 and shown on 概览.
    const site = hasRole(a) && /^https:\/\//.test(a.site || '')
      ? `<a class="btn primary small" href="${esc(a.site)}" target="_blank" rel="noopener">打开网站</a>
        <button class="btn ghost small" data-copy-site="${index}" type="button">复制网站链接</button><span class="muted hint">个人链接，请勿外传</span>` : '';
    // The account's computers (the server's words, 2026-11-17): shown once it has more than one.
    const computers = Array.isArray(a.computers) && a.computers.length > 1
      ? `<div class="computers"><div class="computers-head">这个账号的电脑</div>${a.computers.map((c) => `<div class="computer">
          <span><b>${esc(c.label)}${c.this ? '<span class="state ok">这台</span>' : ''}</b><small title="${esc(c.text)}">${esc(c.text)}</small></span>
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
    const facts = [role ? role.split(' · ').slice(1).join(' · ') : '', roleCount, a.name !== '邀请加入' && a.name !== title ? a.name : '', `<span class="token-text">${esc(a.token)}</span>`]
      .filter(Boolean).map((f, i, all) => (i === all.length - 1 ? f : esc(f))).join(' · ');
    const accountNoticesOn = accountNoticesEnabled(a);
    const localNotify = a.state !== 'invalid' && accountNoticesOn
      ? `<div class="account-notify" title="只控制这台电脑的通知，上报和手机推送不受影响"><span>本机通知</span><label class="switch"><input type="checkbox" aria-label="${esc(title)}的本机通知" data-local-notify="${index}"${a.local_notify !== false ? ' checked' : ''}><span></span></label></div>`
      : '';
    const singleOnline = a.state === 'ok' && bound.length === 1 && onlineCount > 0 ? '<i class="bound-now">在线</i>' : '';
    return `<div class="card account ${a.state === 'invalid' ? 'invalid' : ''}">
      <div class="account-head"><span class="avatar">${esc(title.slice(0, 1))}</span>
        <div class="who"><b>${esc(title)}<span class="state ${cls}">${esc(label)}</span>${singleOnline}</b><small>${facts}</small></div>${localNotify}</div>
      ${boundRolesHtml}${problem}${temporary}${computers}
      <div class="account-actions">${site}${a.removable ? `<button class="btn ghost small danger-text" data-action="remove_token" data-index="${index}" data-confirm="${
        a.computer && a.computer.kind !== 'own' ? '从这台电脑移除账号并停用这台电脑？其他电脑仍可使用。' : '从这台电脑移除这个账号？不会删除游戏角色。'}">删除账号</button>` : ''}</div></div>`;
  }).join('');
}

// The notice settings: the page as the server gives it (texts and all), the same for every account.
function renderPrefs(d) {
  const p = d.notice_prefs || {};
  const key = JSON.stringify([p, d.tokens.map((a) => [a.state, a.features?.notices]), d.settings?.capture_mode]);
  if (key === S.prefsKey) return;
  S.prefsKey = key;
  if (!d.tokens.length) {
    $('prefs').innerHTML = setupGuide(d);
    return;
  }
  if (d.tokens.every((a) => a.state === 'invalid' || !accountNoticesEnabled(a))) {
    $('prefs').innerHTML = guideCard({ icon: 'user', title: '暂无可设置提醒的账号', actions: accountButton() });
    return;
  }
  if (!p.groups) {
    $('prefs').innerHTML = p.error ? banner('warn', 'info', esc(p.error), runButton('refresh_accounts', '重新读取'))
      : '<div class="card empty">正在读取通知设置…</div>';
    return;
  }
  const values = p.values || {};
  // One line a setting: its name and one line of help, the switch or the choices beside it; a
  // choice's help is the chosen option's (2026-11-07 user: short, on one screen, no scrolling).
  const item = (it) => {
    if (it.type === 'switch') {
      return `<div class="pref"><div class="pref-text"><b>${esc(it.label)}</b><small>${esc(it.help)}</small></div>
        <label class="switch"><input type="checkbox" aria-label="${esc(it.label)}" data-pref="${esc(it.key)}"${values[it.key] ? ' checked' : ''}><span></span></label></div>`;
    }
    const chosen = (it.options || []).find((o) => o.value === values[it.key]);
    return `<div class="pref choice"><div class="pref-text"><b>${esc(it.label)}</b><small>${esc(chosen ? chosen.help : it.help)}</small></div>
      <div class="segmented">${(it.options || []).map((o) => `<label class="${o === chosen ? 'active' : ''}" title="${esc(o.help)}">
        <input type="radio" name="pref-${esc(it.key)}" data-pref="${esc(it.key)}" value="${esc(o.value)}"${o === chosen ? ' checked' : ''}>${esc(o.label)}</label>`).join('')}</div></div>`;
  };
  $('prefs').innerHTML = (p.note ? `<p class="muted prefs-note">${esc(p.note)}</p>` : '')
    + (p.error ? banner('warn', 'info', esc(p.error), runButton('refresh_accounts', '重新同步')) : '')
    + `<div class="pref-groups">${p.groups.map((g) => `<div class="card pref-group"><h3>${esc(g.title)}</h3>${g.items.map(item).join('')}</div>`).join('')}</div>`;
}

// ---------------------------------------------------------------- the server's pages (玩家信息)
// Pages the server makes (texts, filters and all): cards of tags, figures, lines and a table.

// The accounts these pages can be about: approved, with a role the server has seen.
function personalAccounts() {
  return (S.data?.tokens || []).map((a, index) => ({ a, index })).filter(({ a }) => hasRole(a));
}
function personalAccount() {
  const list = personalAccounts().filter(({ a }) => canNotify(a));
  return list.find(({ a }) => a.role.id === S.personalRole || a.bound_roles?.some((r) => r.id === S.personalRole)) || list[0] || null;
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

const RECOMMEND_CACHE_TTL = 30000;

function recommendCacheKey(role, query) {
  const entries = Object.entries(query || {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${role}|${JSON.stringify(entries)}`;
}

function clearRecommendCache(roleId) {
  const prefix = `${roleId}|`;
  for (const key of Array.from(S.recommendCache.keys())) {
    if (roleId == null || key.startsWith(prefix)) S.recommendCache.delete(key);
  }
}

function syncRecommendProgress(d) {
  const map = d && d.recommend_progress;
  if (!map || typeof map !== 'object') return;
  for (const [roleKey, prog] of Object.entries(map)) {
    const seq = Number(prog && prog.seq) || 0;
    if (!seq || seq <= (S.recommendProgSeq[roleKey] || 0)) continue;
    S.recommendProgSeq[roleKey] = seq;
    clearRecommendCache(Number(roleKey));
    const choice = personalRoleChoice();
    const view = S.personal.recommend;
    if (S.page !== 'recommend' || !choice || String(choice.roleId) !== roleKey || !view.data) continue;
    const sc = view.data.showcase;
    const cur = sc && sc.unlock;
    const newReports = Number(prog.reports);
    const newUnlocked = Number(prog.unlocked);
    const prevUnlocked = cur ? Number(cur.unlocked || 0) : 0;
    const prevReports = cur && cur.reports != null ? Number(cur.reports) : -1;
    if (cur && Number.isFinite(newUnlocked) && newUnlocked > prevUnlocked) {
      const maxRep = Number(cur.max_reports || 2000);
      loadPersonal('recommend', { force: true, silent: true }).then((ok) => {
        if (ok) toast(newReports >= maxRep ? '同盟战报已达标，配队推荐已全部解锁' : '同盟战报已达标，配队推荐已自动解锁新队伍');
      });
    } else if (cur && cur.mode === 'alliance' && Number.isFinite(newReports) && newReports > prevReports) {
      cur.reports = newReports;
      if (cur.next_threshold != null) cur.remaining = Math.max(0, Number(cur.next_threshold) - newReports);
      if (typeof view.data.note === 'string') {
        view.data.note = view.data.note.replace(/(\d+)(\/\d+\s*场)/g, `${newReports}$2`);
      }
      if (sc.mode === 'locked' && typeof sc.lock_message === 'string') {
        sc.lock_message = sc.lock_message.replace(/(\d+)(\/\d+\s*场)/g, `${newReports}$2`);
      }
      view.key = '';
      renderPersonal('recommend');
    }
  }
}

async function loadPersonal(page, opts = {}) {
  const view = S.personal[page];
  const choice = personalRoleChoice();
  if (!choice) { view.data = null; view.error = null; renderPersonal(page); return false; }
  const role = choice.roleId;
  const force = Boolean(opts && opts.force);
  const silent = Boolean(opts && opts.silent);
  if (page === 'recommend' && !force) {
    const hit = S.recommendCache.get(recommendCacheKey(role, view.query));
    if (hit && Date.now() - hit.at < RECOMMEND_CACHE_TTL) {
      view.role = role;
      view.data = hit.data;
      view.error = null;
      view.loading = false;
      renderPersonal(page);
      return true;
    }
  }
  if (role !== view.role) view.data = null;
  view.role = role;
  view.error = null;
  if (!silent || !view.data) {
    view.loading = true;
    renderPersonal(page);
  }
  // Only the newest request of the page counts: an older one answering late (another player,
  // filter or account chosen meanwhile) must not put back what was chosen before.
  const seq = view.seq = (view.seq || 0) + 1;
  const newest = () => S.personal[page] === view && view.seq === seq;
  const current = () => newest() && personalRoleChoice()?.roleId === role;  // not another role meanwhile
  let ok = false;
  try {
    const data = await act('personal', { index: choice.index, role, page, query: view.query }, { quiet: true });
    if (!Array.isArray(data?.cards)) throw new Error('暂时读不到内容，请点“重试”。');
    if (current()) {
      view.data = data;
      ok = true;
      if (page === 'recommend') {
        const ckey = recommendCacheKey(role, view.query);
        S.recommendCache.set(ckey, { at: Date.now(), data });
        if (S.recommendCache.size > 24) S.recommendCache.delete(S.recommendCache.keys().next().value);
      }
    }
  } catch (error) {
    if (current() && (!silent || !view.data)) view.error = error.message || String(error);
  } finally {
    if (newest()) {
      view.loading = false;
      if (!current()) view.role = null;
      renderPersonal(page);
    }
  }
  return ok;
}

const safeHttpsUrl = (u) => (typeof u === 'string' && u.startsWith('https://') ? u : '');

function scSplitNum(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '<span class="sc-num-int">—</span>';
  const [i, d] = Number(val).toFixed(2).split('.');
  return `<span class="sc-num-split"><span class="sc-num-int">${esc(i)}</span><span class="sc-num-dec">.${esc(d)}</span></span>`;
}

function scWdlBar(rates) {
  if (!rates) return '';
  const w = Math.max(0, Math.min(100, Number(rates.win) || 0));
  const d = Math.max(0, Math.min(100 - w, Number(rates.draw) || 0));
  const l = Math.max(0, 100 - w - d);
  const segs = [['w', w], ['d', d], ['l', l]].filter(([, v]) => v > 0);
  let x = 0;
  const rects = segs.map(([cls, v], idx) => {
    const shrink = idx < segs.length - 1 ? Math.min(1.2, v * 0.4) : 0;
    const rw = Math.max(0.6, v - shrink);
    const out = `<rect class="sc-wdl-${cls}" x="${x.toFixed(2)}" y="0" width="${rw.toFixed(2)}" height="5" rx="2"></rect>`;
    x += v;
    return out;
  }).join('');
  return `<div class="sc-wdl"><div class="sc-wdl-nums"><span class="sc-w">胜${w}%</span><span class="sc-d">平${d}%</span><span class="sc-l">败${l}%</span></div>`
    + `<svg class="sc-wdl-svg" viewBox="0 0 100 5" preserveAspectRatio="none" aria-hidden="true"><rect class="sc-wdl-bg" x="0" y="0" width="100" height="5" rx="2.5"></rect>${rects}</svg></div>`;
}

function scStars(red, star) {
  const maxStars = Math.max(1, Math.min(5, Number(star) || 5));
  const r = Math.max(0, Math.min(maxStars, Number(red) || 0));
  const full = r >= maxStars;
  const cls = full ? 'is-full' : (r > 0 ? 'is-red' : 'is-zero');
  let gems = '';
  for (let i = 0; i < maxStars; i++) {
    gems += `<span class="${i < r ? (full ? 's-full' : 's-on') : 's-off'}">★</span>`;
  }
  const lbl = full ? '满红' : (r > 0 ? `${r}红` : '白板');
  return `<div class="sc-stars ${cls}"><span class="sc-stars-gems">${gems}</span><span class="sc-stars-lbl">${lbl}</span></div>`;
}

function scHeroCard(hero) {
  const c = hero.country || '群';
  const img = safeHttpsUrl(hero.img);
  const fallbackName = (hero.name || '?').slice(0, 2);
  const tactics = (hero.tactics || []).map((t) => {
    if (t.locked) {
      return '<div class="sc-tactic is-locked"><span class="sc-lock-dot" aria-hidden="true"></span><span class="sc-tactic-name">待解锁</span></div>';
    }
    const tImg = safeHttpsUrl(t.img);
    const title = t.type_label ? `${t.name}（${t.type_label}）` : (t.name || '');
    const prog = t.progress ? `<span class="sc-tactic-prog">${esc(t.progress)}%</span>` : '';
    const badge = t.is_new ? '<span class="sc-tactic-new">补</span>' : '';
    return `<div class="sc-tactic st-${Number(t.type) || 0}${t.is_new ? ' is-new' : ''}" title="${esc(title)}">`
      + (tImg ? `<img class="sc-tactic-img" src="${esc(tImg)}" alt="" referrerpolicy="no-referrer" decoding="async"><span class="sc-tactic-dot sc-fallback-hidden" aria-hidden="true"></span>`
        : '<span class="sc-tactic-dot" aria-hidden="true"></span>')
      + `<span class="sc-tactic-name">${esc(t.name)}</span>${prog}${badge}</div>`;
  }).join('');
  return `<div class="sc-hero country-${esc(c)}${hero.is_new ? ' is-new-hero' : ''}">`
    + `<div class="sc-hero-art">`
    + `<div class="sc-hero-fallback${img ? ' sc-fallback-hidden' : ''}">${esc(fallbackName)}</div>`
    + (img ? `<img class="sc-hero-img" src="${esc(img)}" alt="${esc(hero.name || '')}" referrerpolicy="no-referrer" decoding="async">` : '')
    + `<div class="sc-hero-vignette" aria-hidden="true"></div>`
    + (hero.country ? `<span class="sc-faction">${esc(hero.country)}</span>` : '')
    + (hero.unit ? `<span class="sc-unit">${esc(hero.pos || '')}${hero.unit ? '·' + esc(hero.unit) : ''}</span>` : (hero.pos ? `<span class="sc-unit">${esc(hero.pos)}</span>` : ''))
    + (hero.is_new ? '<span class="sc-new-seal">待补</span>' : '')
    + `<div class="sc-hero-ov"><div class="sc-hero-name">${esc(hero.name)}</div>${scStars(hero.red, hero.star)}</div>`
    + `</div><div class="sc-tactics">${tactics}</div></div>`;
}

function scTeamCard(team, featured, wander) {
  const rank = String(team.index || 1).padStart(2, '0');
  const ratioCls = team.ratio_level === 'bad' ? 'is-hot' : (team.ratio_level === 'good' ? 'is-cool' : '');
  const showWin = Boolean(wander && team.rates);
  const badgeHtml = team.badge ? `<span class="sc-badge${level(team.badge_level)}">${esc(team.badge)}</span>` : '';
  const lockTag = team.lock_hint ? `<span class="sc-badge warn">${esc(team.lock_hint)}</span>` : '';
  const metaHtml = `<span class="sc-tier">${esc(team.red)}红 · ${esc(team.tier_label)}</span>`
    + (team.fights_text ? `<span class="sc-fights">${esc(team.fights_text)}</span>` : '');
  const metricHtml = showWin
    ? `<div class="sc-score"><div class="sc-score-cap">胜率</div><div class="sc-score-val is-hot"><span class="sc-num-int">${esc(team.rates.win)}</span><span class="sc-num-dec">%</span></div></div>`
    : `<div class="sc-score"><div class="sc-score-cap">交换比</div><div class="sc-score-val ${ratioCls}">${scSplitNum(team.ratio)}</div></div>`;
  const countersHtml = (team.counters && team.counters.length)
    ? `<div class="sc-foot"><span class="sc-foot-cap">克制</span>${team.counters.slice(0, 3).map((c) => `<span class="sc-foot-chip">${esc(c)}</span>`).join('')}</div>`
    : '';
  if (team.lock_mode === 'hidden') {
    return `<article class="vcard sc-team is-hidden-team${featured ? ' is-featured' : ''}">`
      + `<div class="sc-team-head"><div class="sc-head-l"><span class="sc-rank">${rank}</span><div class="sc-head-title"><h3>${esc(team.name)}</h3><div class="sc-head-meta">${badgeHtml}${metaHtml}${lockTag}</div></div></div>`
      + `<div class="sc-head-r">${scWdlBar(team.rates)}${metricHtml}</div></div>`
      + `<div class="sc-locked-body"><div class="sc-locked-title">同盟战报达标后将自动解锁并展开完整阵容</div>`
      + (team.lock_hint ? `<div class="sc-locked-sub">${esc(team.lock_hint)}</div>` : '')
      + `</div>${countersHtml}</article>`;
  }
  const trioHtml = `<div class="sc-trio">${(team.heroes || []).map(scHeroCard).join('')}</div>`;
  const cls = `vcard sc-team rank-${Math.min(Number(team.index) || 1, 5)}${featured ? ' is-featured' : ''}${team.highlight ? ' is-highlight' : ''}${team.lock_mode === 'tactics' ? ' is-tactics-locked' : ''}`;
  return `<article class="${cls}">`
    + `<div class="sc-team-head"><div class="sc-head-l"><span class="sc-rank">${rank}</span><div class="sc-head-title"><div class="sc-title-row"><h3>${esc(team.name)}</h3>${badgeHtml}${lockTag}</div><div class="sc-head-meta">${metaHtml}</div></div></div>`
    + `<div class="sc-head-r">${scWdlBar(team.rates)}${metricHtml}</div></div>`
    + `${trioHtml}${countersHtml}</article>`;
}

function scUnlockBar(unlock, noteText, totalTeams) {
  if (!unlock) return '';
  if (unlock.mode === 'open') return '';
  const top = totalTeams || unlock.top || 5;
  if (unlock.unlocked >= top) return '';
  if (unlock.mode === 'alliance') {
    const reports = Math.max(0, Number(unlock.reports || 0));
    const maxRep = Math.max(1, Number(unlock.max_reports || unlock.next_threshold || 1));
    const pct = Math.min(100, Math.round((reports / maxRep) * 1000) / 10);
    const nextNeed = Number(unlock.next_threshold || maxRep);
    const rem = Math.max(0, nextNeed - reports);
    const unlockedN = Math.max(0, Number(unlock.unlocked || 0));
    const sub = rem > 0
      ? `再同步 <b>${rem}</b> 场自动解锁第 ${unlockedN + 1} 队（达标自动展开，无需手动刷新）`
      : '战报已达标，正在自动解锁…';
    return `<div class="sc-unlock-bar"><div class="sc-unlock-top"><div class="sc-unlock-left"><span class="sc-unlock-dot" aria-hidden="true"></span><strong>同盟战报解锁进度</strong><span class="sc-unlock-nums">${reports} / ${maxRep} 场</span></div>`
      + `<div class="sc-unlock-sub">${sub}</div></div>`
      + `<svg class="sc-unlock-svg" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect class="sc-unlock-bg" x="0" y="0" width="100" height="6" rx="3"></rect><rect class="sc-unlock-fill" x="0" y="0" width="${pct}" height="6" rx="3"></rect></svg>`
      + (noteText ? `<details class="sc-unlock-help"><summary>查看同步方法</summary><p>${esc(noteText)}</p></details>` : '')
      + `</div>`;
  }
  const msg = unlock.mode === 'prep'
    ? `当前位于备战区，已解锁前 ${unlock.unlocked} 队完整战法；进入正式赛季并同步同盟战报后将自动解锁全部队伍。`
    : '当前尚未加入同盟，已解锁第 1 队完整战法；加入同盟并同步战报后将自动解锁全部队伍。';
  return `<div class="sc-unlock-bar is-notice"><div class="sc-unlock-top"><div class="sc-unlock-left"><span class="sc-unlock-dot" aria-hidden="true"></span><strong>解锁提示</strong></div><div class="sc-unlock-sub">${esc(msg)}</div></div></div>`;
}

function scKpiBar(summary, wander) {
  if (!summary || !summary.team_count) return '';
  const avgCls = summary.avg_ratio > 1 ? 'is-hot' : (summary.avg_ratio > 0 && summary.avg_ratio < 1 ? 'is-cool' : '');
  const g = summary.grade || null;
  const gradeHtml = g
    ? `<div class="sc-grade lv-${esc(g.level || 'a')}"><span class="sc-grade-code">${esc(g.code)}</span><span class="sc-grade-title">${esc(g.title)}</span></div>`
    : '';
  return `<div class="sc-kpi-bar">`
    + `<div class="sc-kpis">`
    + `<div class="sc-kpi"><span>主${Number(summary.team_count || 0)}总交换比</span><b class="${avgCls}">${Number(summary.sum_ratio || 0).toFixed(2)}</b></div>`
    + `<div class="sc-kpi"><span>队均交换比</span><b class="${avgCls}">${Number(summary.avg_ratio || 0).toFixed(2)}</b></div>`
    + `<div class="sc-kpi"><span>队均胜率</span><b class="${wander ? 'is-hot' : ''}">${Number(summary.avg_win || 0).toFixed(1)}%</b></div>`
    + `<div class="sc-kpi"><span>上阵红度</span><b class="is-gold">${Number(summary.total_red || 0)}红</b></div>`
    + `</div>${gradeHtml}</div>`;
}

function scGapPanel(kind, item, gap, wander, top) {
  const isHero = kind === 'hero';
  const simRed = isHero && item ? Number(item.sim_red || 0) : 0;
  const isNearest = Boolean(item && item.nearest);
  const kicker = isNearest
    ? (isHero ? '最刚需武将 · 破局优先' : '最刚需战法 · 破局优先')
    : (isHero ? (simRed > 0 ? `最刚需武将 · ${simRed}红潜力测算` : '最刚需武将 · 白板测算') : '最刚需战法 · 单补测算');
  if (!item) {
    const baseCount = Number(gap.base_count || 0);
    const cov = gap.coverage || {};
    let desc;
    if (baseCount === 0) {
      desc = isHero ? '当前暂未凑齐完整主队，单补白板武将暂不足以直接成型，建议先积累核心武将与战法。'
        : '当前暂未凑齐完整主队，单补 1 个战法暂不足以直接成型，建议先积累核心武将与战法。';
    } else if (baseCount < top) {
      desc = isHero ? `当前仅配出 ${baseCount} 队，单补白板武将暂未带来明显提升，建议继续积累核心将池。`
        : `当前仅配出 ${baseCount} 队，单补 1 个战法暂未带来明显提升，建议继续拆解核心战法。`;
    } else if (isHero) {
      const cTxt = cov.total_heroes ? `（已拥有常用主力武将 ${cov.owned_heroes}/${cov.total_heroes}）` : '';
      desc = `当前主 ${top} 队武将已较完整${cTxt}，单补白板或 3 红武将暂无明显提升。`;
    } else {
      const cTxt = cov.total_skills ? `（已集齐常用学习战法 ${cov.owned_skills}/${cov.total_skills}）` : '';
      desc = `当前主 ${top} 队战法已较完整${cTxt}，单补 1 个战法暂无明显提升。`;
    }
    return `<section class="vcard sc-gap-panel"><div class="sc-gap-head"><span class="sc-gap-kicker">${kicker}</span><span class="sc-badge muted">暂无明显刚需</span></div>`
      + `<div class="sc-gap-empty">${esc(desc)}</div></section>`;
  }
  const target = item.target || {};
  const img = safeHttpsUrl(target.img);
  let visual;
  if (isHero) {
    const seal = isNearest ? '破局首选' : (simRed > 0 ? `${simRed}红潜力` : '最刚需');
    visual = `<div class="sc-gap-art country-${esc(target.country || '群')}">`
      + `<div class="sc-hero-fallback${img ? ' sc-fallback-hidden' : ''}">${esc((target.short_name || target.name || '?').slice(0, 2))}</div>`
      + (img ? `<img class="sc-hero-img" src="${esc(img)}" alt="${esc(target.name || '')}" referrerpolicy="no-referrer" decoding="async">` : '')
      + `<span class="sc-new-seal">${esc(seal)}</span></div>`;
  } else {
    visual = `<div class="sc-gap-orb st-${Number(target.type) || 0}">`
      + (img ? `<img class="sc-tactic-img sc-gap-orb-img" src="${esc(img)}" alt="" referrerpolicy="no-referrer" decoding="async"><span class="sc-tactic-dot sc-fallback-hidden" aria-hidden="true"></span>`
        : '<span class="sc-tactic-dot" aria-hidden="true"></span>')
      + `</div>`;
  }
  const stats = isNearest
    ? [
        ['目标队交换比', item.focus && item.focus.ratio != null ? Number(item.focus.ratio).toFixed(2) : '—', 'is-hot'],
        ['目标队胜率', item.focus && item.focus.rates ? `${item.focus.rates.win}%` : '—', 'is-gold'],
        ['实战样本', item.focus ? (item.focus.fights_text || `${item.focus.fights} 场`) : '—', ''],
      ]
    : (wander
        ? [
            ['当前队均胜率', `${Number(item.base_win || 0).toFixed(1)}%`, ''],
            ['补齐后胜率', `${Number(item.new_win || 0).toFixed(1)}%`, 'is-hot'],
            ['核心队胜率', item.focus && item.focus.rates ? `${item.focus.rates.win}%` : '—', 'is-gold'],
          ]
        : [
            ['当前总交换比', Number(item.base_sum || 0).toFixed(2), ''],
            ['补齐后总交换比', Number(item.new_sum || 0).toFixed(2), 'is-hot'],
            ['核心队交换比', item.focus && item.focus.ratio != null ? Number(item.focus.ratio).toFixed(2) : '—', 'is-gold'],
          ]);
  const sub = isNearest
    ? (item.missing_labels && item.missing_labels.length ? `需协同补齐：${item.missing_labels.join('、')}` : '距成型最近，补齐关键拼图即可出队')
    : (isHero
        ? `${target.country || ''}${target.base_type || ''} · ${simRed > 0 ? `按 ${simRed} 红潜力测算显著跃升` : '补齐白板即可激活/跃升核心主力'}`
        : `${target.type_label || '学习'}战法 · 补齐即可激活/跃升核心主力`);
  const simBtn = !isNearest && item.try_val
    ? `<button type="button" class="btn small sc-sim-btn" data-ptry="${esc(item.try_val)}">模拟全套方案 →</button>`
    : '';
  const focusHtml = item.focus ? `<div class="sc-gap-focus">${scTeamCard(item.focus, false, wander)}</div>` : '';
  return `<section class="vcard sc-gap-panel">`
    + `<div class="sc-gap-head"><span class="sc-gap-kicker">${kicker}</span><span class="sc-gap-lift">${esc(item.lift || '')}</span></div>`
    + `<div class="sc-gap-show">${visual}<div class="sc-gap-detail">`
    + `<div class="sc-gap-name-row"><h3>${esc(target.name || '')}</h3>${simBtn}</div>`
    + `<div class="sc-gap-sub">${esc(sub)}</div>`
    + `<div class="sc-gap-kpis">${stats.map(([l, v, c]) => `<div class="sc-gap-kpi"><span>${l}</span><b class="${c}">${esc(v)}</b></div>`).join('')}</div>`
    + `</div></div>${focusHtml}</section>`;
}

function scBetterTopBar(sc) {
  const target = Number(sc && sc.better_top);
  const curTop = Number(sc && sc.top) || 5;
  if (!Number.isInteger(target) || target < 3 || target >= curTop || target > 4) return '';
  const wander = Boolean(sc && sc.wander);
  const hint = (sc && sc.better_hint)
    ? String(sc.better_hint)
    : `当前方案精简为主 ${target} 队时，整体单队${wander ? '胜率' : '强度'}更高。`;
  return `<div class="sc-better-bar">`
    + `<div class="sc-better-l"><span class="sc-better-tag">精简更强</span><span class="sc-better-txt">${esc(hint)}</span></div>`
    + `<button type="button" class="btn small sc-better-btn" data-pfilter="top" data-value="${target}">切主 ${target} 队对比</button>`
    + `</div>`;
}

function showcaseView(d) {
  const sc = d && d.showcase;
  if (!sc || typeof sc !== 'object') return '';
  const wander = Boolean(sc.wander);
  if (sc.mode === 'locked') {
    const bar = scUnlockBar(sc.unlock, '', sc.top);
    return `<div class="sc-wrap">${bar}<div class="vcard sc-locked-card"><div class="sc-locked-title">刚需补强待解锁</div><p>${esc(sc.lock_message || d.empty || '')}</p></div></div>`;
  }
  if (sc.mode === 'gap' && sc.gap) {
    const noteHtml = d.note ? `<p class="muted prefs-note">${esc(d.note)}</p>` : '';
    return `<div class="sc-wrap">${noteHtml}<div class="sc-gap-grid">`
      + scGapPanel('hero', sc.gap.hero, sc.gap, wander, sc.top || 5)
      + scGapPanel('skill', sc.gap.skill, sc.gap, wander, sc.top || 5)
      + `</div></div>`;
  }
  const teams = sc.teams || [];
  if (!teams.length) return '';
  const kpiHtml = scKpiBar(sc.summary, wander);
  const betterHtml = scBetterTopBar(sc);
  let cleanNote = d.note ? String(d.note) : '';
  if (cleanNote && betterHtml && sc.better_hint) {
    cleanNote = cleanNote.replace(String(sc.better_hint), '').trim();
  }
  const unlockHtml = scUnlockBar(sc.unlock, cleanNote, teams.length);
  const noteHtml = (!unlockHtml && cleanNote) ? `<p class="muted prefs-note">${esc(cleanNote)}</p>` : '';
  const oddFeatured = teams.length === 1 || teams.length === 3 || teams.length === 5;
  const boardCls = `sc-board${teams.length === 1 ? ' is-single' : ''}`;
  const cardsHtml = teams.map((t, idx) => scTeamCard(t, oddFeatured && idx === 0, wander)).join('');
  return `<div class="sc-wrap">${kpiHtml}${betterHtml}${unlockHtml}${noteHtml}<div class="${boardCls}">${cardsHtml}</div></div>`;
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

// One row per team, with positions across the page. Use only the cells and
// labels supplied by the page, including previews without any visible rows.
function rosterTable(d) {
  const columns = d.roster?.columns;
  if (!Array.isArray(columns) || columns.length !== 4 || !d.cards.length) return '';
  const groups = d.cards.map((c) => {
    const tags = c.tags || [];
    const badge = d.roster.badge && tags[0];
    const rest = tags.slice(badge ? 1 : 0);
    const rows = c.table?.rows;
    const hint = !rows && rest.length > 1 ? rest.pop() : null;
    const extra = rest.length === 1 ? rest[0] : null;
    const title = `<th scope="row" title="${esc(c.title)}"><strong>${esc(c.subtitle)}</strong>
      ${badge ? `<span class="roster-badge${level(badge.level)}">${esc(badge.text)}</span>` : ''}
      ${extra ? `<small>${esc(extra.text)}</small>` : ''}</th>`;
    const entries = rows?.length === 3 ? rows.map((row) =>
      `<td><b>${cell(row[1])}</b><span>${cell(row[2])}</span></td>`).join('')
      : `<td colspan="3" class="muted">${esc(c.title)}${hint ? `　${cell(hint)}` : ''}</td>`;
    const details = !extra && rest.length ? `<tr><td colspan="4" class="roster-info"><div>${rest.map((t) =>
      `<span class="lv${level(t.level)}">${esc(t.text)}</span>`).join('')}</div></td></tr>` : '';
    return `<tbody class="vcard"><tr>${title}${entries}</tr>${details}</tbody>`;
  }).join('');
  return `<div class="roster"><table><thead><tr>${columns.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>${groups}</table></div>`;
}

function qsAccountKey(choice) {
  if (!choice) return '';
  const tok = choice.a?.token || choice.a?.name || '';
  return `${choice.index}:${tok}`;
}

function safeQueryShareUrl(qs) {
  const u = qs?.data?.has_link && typeof qs.data.url === 'string' ? qs.data.url : '';
  return u.startsWith('https://') ? u : '';
}

function resetQueryShareState(nextKey = '', nextIndex = null) {
  const qs = S.queryShare;
  clearTimeout(qs.copyTimer);
  qs.loadSeq += 1;
  qs.actSeq += 1;
  qs.acctKey = nextKey;
  qs.index = nextIndex;
  qs.loading = false;
  qs.pending = false;
  qs.data = null;
  qs.error = '';
  qs.copied = false;
}

function selectPersonalRole(roleId) {
  if (roleId === personalRoleChoice()?.roleId) return;
  S.personalRole = roleId;
  store.set('personalRole', roleId);
  for (const name of PERSONAL) S.personal[name] = { query: {} };
  const nextChoice = personalRoleChoice();
  if (S.page === 'players' && nextChoice && S.queryShare.acctKey !== qsAccountKey(nextChoice)) {
    loadQueryShare(nextChoice, { quiet: true });
  }
  if (personalAsked(S.personal[S.page])) loadPersonal(S.page);
  else renderPersonal(S.page);
}

function formatQueryShareTime(iso) {
  if (!iso || typeof iso !== 'string') return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(dt.getMonth() + 1)}-${p(dt.getDate())} ${p(dt.getHours())}:${p(dt.getMinutes())}`;
}

function renderQuerySharePanel(qs, { inModal = false } = {}) {
  const safeUrl = safeQueryShareUrl(qs);
  const steps = `<div class="qs-steps">
    <div class="qs-step"><span class="qs-step-num">1</span><b>一键生成链接</b><p>生成属于你当前赛季的独立只读网址</p></div>
    <div class="qs-step"><span class="qs-step-num">2</span><b>发到手机或战友</b><p>复制后发给微信文件传输助手或盟友</p></div>
    <div class="qs-step"><span class="qs-step-num">3</span><b>手机点开即查</b><p>免装软件，手机浏览器输入名字就能查队伍</p></div>
  </div>`;
  let actionHtml;
  if (qs.loading && !qs.data) {
    actionHtml = '<div class="qs-status-line"><span><span class="spin"></span>正在读取手机链接状态…</span></div>';
  } else if (qs.error && !qs.data) {
    actionHtml = `<div class="qs-status-line"><span>${esc(qs.error)}</span><button type="button" class="btn ghost small" data-qs-retry="1">重试</button></div>`;
  } else if (safeUrl) {
    const createdTxt = formatQueryShareTime(qs.data.created_at);
    const meta = createdTxt ? `创建于 ${createdTxt} · 仅限查询本赛季玩家信息` : '仅限查询本赛季玩家信息，不影响账号安全';
    actionHtml = `<div class="qs-url-bar">
        <code title="${esc(safeUrl)}">${esc(safeUrl)}</code>
        <button type="button" class="btn primary small" data-qs-copy="1"${qs.pending ? ' disabled' : ''}>${qs.copied ? '已复制' : '复制链接'}</button>
        <a class="btn ghost small" href="${esc(safeUrl)}" target="_blank" rel="noopener">打开</a>
      </div>
      <div class="qs-foot">
        <span>${esc(meta)}</span>
        <div class="qs-ops">
          <button type="button" class="btn ghost small" data-qs-action="reset"${qs.pending ? ' disabled' : ''}>${qs.pending ? '处理中…' : '重置链接'}</button>
          <button type="button" class="btn ghost small danger-text" data-qs-action="revoke"${qs.pending ? ' disabled' : ''}>停用</button>
        </div>
      </div>`;
  } else {
    actionHtml = `<div class="qs-create-bar">
      <button type="button" class="btn primary" data-qs-action="ensure"${qs.pending ? ' disabled' : ''}>${qs.pending ? '<span class="spin"></span>正在生成…' : '生成手机查询链接'}</button>
      <span class="muted">生成后可随时一键复制、重置或停用，重置后旧链接立即失效。</span>
    </div>`;
  }
  if (inModal) return steps + actionHtml;
  const pill = qs.loading && !qs.data
    ? '<span class="state">读取中</span>'
    : (safeUrl ? '<span class="state ok">已启用</span>' : '<span class="state">未启用</span>');
  return `<section class="qs-card" aria-label="手机浏览器查询链接">
    <div class="qs-head">
      <div class="qs-head-left">
        <span class="qs-head-ico" aria-hidden="true">${icon('phone')}</span>
        <div>
          <h3>手机浏览器也能查 · 专属只读链接</h3>
          <small>不用守在电脑前，手机点开链接即可随时搜索本赛季玩家队伍与战报记录</small>
        </div>
      </div>
      ${pill}
    </div>
    ${steps}
    ${actionHtml}
  </section>`;
}

function renderQueryShareModal() {
  const modal = $('query-share-modal');
  if (!modal || modal.hidden) return;
  const qs = S.queryShare;
  const pill = $('qs-modal-pill');
  const body = $('qs-modal-body');
  const has = Boolean(safeQueryShareUrl(qs));
  if (pill) {
    pill.textContent = qs.loading && !qs.data ? '读取中' : (has ? '已启用' : '未启用');
    pill.className = has ? 'state ok' : 'state';
  }
  if (body) body.innerHTML = renderQuerySharePanel(qs, { inModal: true });
}

function openQueryShareModal() {
  const modal = $('query-share-modal');
  const choice = personalRoleChoice();
  if (!modal || !choice) return;
  modal.hidden = false;
  if (S.queryShare.acctKey !== qsAccountKey(choice)) {
    resetQueryShareState(qsAccountKey(choice), choice.index);
  }
  renderQueryShareModal();
  if (!S.queryShare.pending) {
    loadQueryShare(choice, { force: true, quiet: true });
  }
}

function closeQueryShareModal() {
  const modal = $('query-share-modal');
  if (modal) modal.hidden = true;
}

async function loadQueryShare(choice, { force = false, quiet = true } = {}) {
  const qs = S.queryShare;
  if (!choice || !Number.isInteger(choice.index)) return;
  const key = qsAccountKey(choice);
  if (!force && qs.acctKey === key && (qs.loading || qs.data !== null)) return;
  if (qs.acctKey !== key) {
    resetQueryShareState(key, choice.index);
  }
  const loadSeq = ++qs.loadSeq;
  const actBaseline = qs.actSeq;
  qs.index = choice.index;
  qs.loading = true;
  qs.error = '';
  renderQueryShareModal();
  if (S.page === 'players') renderPersonal('players');
  try {
    const res = await act('query_share', { index: choice.index }, { quiet });
    if (qs.loadSeq !== loadSeq || qs.actSeq !== actBaseline || qs.acctKey !== key) return;
    qs.data = res && typeof res === 'object' ? res : { has_link: false, url: null, created_at: null };
    qs.error = '';
  } catch (error) {
    if (qs.loadSeq !== loadSeq || qs.actSeq !== actBaseline || qs.acctKey !== key) return;
    if (!qs.data) qs.error = error.message || '暂时无法读取手机链接';
  } finally {
    if (qs.loadSeq === loadSeq) {
      qs.loading = false;
      renderQueryShareModal();
      if (S.page === 'players') renderPersonal('players');
    }
  }
}

async function runQueryShareAction(op) {
  const qs = S.queryShare;
  const choice = personalRoleChoice();
  if (!choice || qs.pending) return;
  const key = qsAccountKey(choice);
  if (qs.acctKey !== key) {
    resetQueryShareState(key, choice.index);
  }
  const actSeq = ++qs.actSeq;
  qs.index = choice.index;
  qs.pending = true;
  qs.error = '';
  renderQueryShareModal();
  if (S.page === 'players') renderPersonal('players');
  try {
    const res = await act('query_share', { index: choice.index, op }, { quiet: true });
    if (qs.actSeq !== actSeq || qs.acctKey !== key) return;
    qs.data = res && typeof res === 'object' ? res : { has_link: false, url: null, created_at: null };
    qs.copied = false;
    const msg = op === 'ensure'
      ? '已生成手机查询链接，可直接复制使用'
      : (op === 'reset' ? '已重置链接，旧链接已立即失效' : '已停用手机查询链接');
    toast(msg);
  } catch (error) {
    if (qs.actSeq !== actSeq || qs.acctKey !== key) return;
    toast(error.message || '操作失败，请稍后重试', true);
  } finally {
    if (qs.actSeq === actSeq) {
      qs.pending = false;
      renderQueryShareModal();
      if (S.page === 'players') renderPersonal('players');
    }
  }
}

async function copyQueryShareUrl() {
  const qs = S.queryShare;
  const url = safeQueryShareUrl(qs);
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    qs.copied = true;
    clearTimeout(qs.copyTimer);
    qs.copyTimer = setTimeout(() => {
      qs.copied = false;
      renderQueryShareModal();
      if (S.page === 'players') renderPersonal('players');
    }, 1800);
    renderQueryShareModal();
    if (S.page === 'players') renderPersonal('players');
    toast('手机查询链接已复制，发到手机浏览器打开即可使用');
  } catch {
    toast('未能复制到剪贴板，请手动选中上方链接复制', true);
  }
}

function renderMustHeroItems(options, selectedId, filterText) {
  const kw = String(filterText || '').trim().toLowerCase();
  const list = kw
    ? options.filter((o) =>
      `${o.name || ''} ${o.label || ''} ${o.country || ''} ${o.unit || ''}`.toLowerCase().includes(kw))
    : options;
  if (!list.length) return '<div class="must-empty">没有匹配的可选武将</div>';
  return list.map((o) => {
    const active = selectedId && Number(o.id) === Number(selectedId);
    const meta = [o.country, o.unit].filter(Boolean).join('');
    const redTxt = o.red > 0 ? `${o.red}红` : '白板';
    const safeImg = safeHttpsUrl(o.img);
    const av = safeImg ? `<img class="must-av" src="${esc(safeImg)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '';
    return `<button type="button" class="must-item${active ? ' active' : ''}" data-must-pick="${esc(o.id)}" title="${esc(o.label || o.name)}">${av}<span class="must-meta"><b>${esc(o.label || o.name)}</b><small>${esc(meta ? `${meta} · ${redTxt}` : redTxt)}</small></span></button>`;
  }).join('');
}

function renderMustPicker(d, view) {
  const sc = d?.showcase;
  if (!sc || sc.mode !== 'roster' || !sc.must) return '';
  const must = sc.must;
  const options = Array.isArray(must.options) ? must.options : [];
  const selectedId = must.selected ? Number(must.selected) : null;
  if (!selectedId && !options.length) return '';
  const open = Boolean(view.mustOpen);
  const btnLabel = selectedId ? (must.selected_label || '已指定') : '自动最优';
  const clearBtn = selectedId
    ? '<button type="button" class="chip must-clear" data-must-clear="1" title="恢复自动最优" aria-label="恢复自动最优">×</button>'
    : '';
  const pop = open ? `<div class="must-pop" data-must-pop="1">
    <div class="must-pop-head">
      <input type="text" class="must-search" id="must-hero-search" autocomplete="off" spellcheck="false" placeholder="搜武将名、阵营或兵种…" value="${esc(view.mustFilter || '')}">
      ${selectedId ? '<button type="button" class="btn ghost small" data-must-clear="1">恢复自动</button>' : ''}
    </div>
    <div class="must-pop-hint">按本号可配强度排序（单选 1 名核心武将）</div>
    <div class="must-grid" id="must-hero-grid">${renderMustHeroItems(options, selectedId, view.mustFilter || '')}</div>
  </div>` : '';
  return `<div class="vfilter must-wrap"><span>必带</span><div class="chips"><button type="button" class="chip must-btn${selectedId ? ' active' : ''}" data-must-toggle="1" aria-expanded="${open ? 'true' : 'false'}">${esc(btnLabel)} ▾</button>${clearBtn}</div>${pop}</div>`;
}

function renderPersonal(page) {
  const view = S.personal[page];
  const choices = personalRoleChoices();
  const choice = personalRoleChoice();
  const box = $('personal-' + page);
  if (!box) return;
  if (!choice) {
    const html = setupGuide(S.data);
    if (view.key !== html) { view.key = html; box.innerHTML = html; }
    return;
  }
  const qs = S.queryShare;
  const curQsKey = qsAccountKey(choice);
  if (page === 'players' && qs.acctKey !== curQsKey && !qs.loading) {
    loadQueryShare(choice, { quiet: true });
  }
  const qsSnap = page === 'players'
    ? [qs.acctKey, qs.loading, qs.pending, qs.data, qs.error, qs.copied]
    : null;
  const key = JSON.stringify([view.data, view.error, view.loading, view.query, Boolean(view.mustOpen), S.exporting, qsSnap, choices.map((c) => [c.roleId, c.chip]), choice.roleId]);
  if (key === view.key) return;
  view.key = key;
  const d = view.role === choice.roleId ? view.data : null;
  const who = choices.length < 2 ? '' : page === 'recommend'
    ? `<select class="roster-role" aria-label="角色" data-prole-select>${choices.map((c) =>
      `<option value="${esc(c.roleId)}"${c.roleId === choice.roleId ? ' selected' : ''}>${esc(c.chip)}</option>`).join('')}</select>`
    : `<div class="vfilter"><span>角色</span><div class="chips">${choices.map((c) =>
      `<button class="chip${c.roleId === choice.roleId ? ' active' : ''}" data-prole="${esc(c.roleId)}">${esc(c.chip)}</button>`).join('')}</div></div>`;
  const filters = (d?.filters || []).map((f) => {
    const value = view.loading || view.error ? (view.query[f.key] ?? f.value) : f.value;
    const control = f.checkbox
      ? `<label class="check"><input type="checkbox" data-pfilter="${esc(f.key)}"${value === '1' ? ' checked' : ''}>${esc(f.checkbox)}</label>`
      : `<div class="chips">${f.options.map((o) =>
        `<button class="chip${o.value === value ? ' active' : ''}" data-pfilter="${esc(f.key)}" data-value="${esc(o.value)}">${esc(o.label)}</button>`).join('')}</div>`;
    return `<div class="vfilter"><span>${esc(f.label)}</span>${control}</div>`;
  }).join('') + (page === 'recommend' ? renderMustPicker(d, view) : '');
  const asked = personalAsked(view);
  const refresh = !asked || view.error ? '' : `<button class="btn ghost small" data-prefresh="1"${view.loading ? ' disabled' : ''}>${view.loading ? '<span class="spin"></span>读取中' : `${icon('refresh').replace('<svg', '<svg width="14" height="14"')}刷新`}</button>`;
  // A page with a box to type in (玩家信息: the name); what is typed goes as the server's `search.key`.
  const search = page !== 'players' ? d?.search : d?.search || view.search || store.get('personalSearch', null) || PERSONAL_SEARCH;
  if (page === 'players' && d?.search) { view.search = d.search; store.set('personalSearch', { key: d.search.key, placeholder: d.search.placeholder }); }
  const box2 = search ? `<form class="inline-form vsearch" data-psearch="${esc(search.key)}"><input type="text" autocomplete="off" spellcheck="false"
    aria-label="玩家名字" maxlength="40" value="${esc(view.draft ?? view.query[search.key] ?? search.value ?? '')}" placeholder="${esc(search.placeholder || '')}">
    <button class="btn primary" type="submit"${view.loading ? ' disabled' : ''}>查询</button></form>` : '';
  // The exports the server offers (导出玩家信息, 导出考勤表): Excel files saved where the user picks.
  if (page === 'players' && Array.isArray(d?.exports)) store.set('personalExports', d.exports);
  const exports = page !== 'players' ? [] : (Array.isArray(d?.exports) ? d.exports : null) || store.get('personalExports', null) || PERSONAL_EXPORTS;
  const exportBtn = exports.map((e) => `<button class="btn small" data-pexport="${esc(e.kind)}"${S.exporting ? ' disabled' : ''}>${
    S.exporting === e.kind ? '<span class="spin"></span>正在导出' : esc(e.label)}</button>`).join('');
  const qsActive = page === 'players' && qs.acctKey === curQsKey && Boolean(safeQueryShareUrl(qs));
  const shareBtn = page === 'players'
    ? `<button class="btn ghost small" type="button" data-pquery-share="1" title="生成手机浏览器可用的独立只读查询链接">${qsActive ? '<span class="qs-dot" aria-hidden="true"></span>' : ''}手机链接</button>`
    : '';
  const toolbar = `<div class="vtoolbar"><div class="vfilters">${box2}${who}${filters}</div><div class="vactions">${refresh}${shareBtn}${exportBtn}</div></div>`;
  let body;
  if (view.error) body = banner('warn', 'info', esc(view.error), '<button type="button" class="btn" data-prefresh="1">重试</button>');
  else if (view.loading) body = `<div class="card empty" role="status">${page === 'players' ? '正在查询玩家…' : '正在读取配队建议…'}</div>`;
  else if (!d && !asked) {
    body = page === 'players'
      ? `<div class="qs-empty-wrap">
          <div class="qs-search-intro">
            <i aria-hidden="true">${icon('search')}</i>
            <div>
              <h3>查本赛季玩家队伍</h3>
              <p>${PERSONAL_EMPTY}支持模糊搜索，可查看主力阵容、近期战报与主城位置。</p>
            </div>
          </div>
          ${renderQuerySharePanel(qs, { inModal: false })}
        </div>`
      : `<div class="empty search-empty">${icon('search')}${PERSONAL_EMPTY}</div>`;
  }
  else if (!d) body = '<div class="card empty">正在读取…</div>';
  else {
    const rich = page === 'recommend' ? showcaseView(d) : '';
    body = rich || ((d.roster?.summary
      ? `<details class="muted prefs-note roster-note"><summary>${esc(d.roster.summary)}</summary>${esc(d.note)}</details>`
      : d.note ? `<p class="muted prefs-note">${esc(d.note)}</p>` : '')
      // layout 'grid': the cards side by side as the width allows (玩家信息: five armies at a glance);
      // a `wide` card takes a whole row (the player's own, above their armies).
      + (rosterTable(d) || (d.cards.length ? `<div class="vcards${d.layout === 'grid' ? ' grid' : ''}">${d.cards.map(viewCard).join('')}</div>`
        : `<div class="card empty">${esc(d.empty || '没有内容')}</div>`))
      + (d.page && Number(d.page.pages) > 1 ? `<div class="pager"><button class="btn ghost small" data-ppage="${Number(d.page.page) - 1}"${Number(d.page.page) <= 1 ? ' disabled' : ''}>上一页</button>
        <span>第 ${Number(d.page.page)} / ${Number(d.page.pages)} 页，共 ${Number(d.page.total)} 条</span>
        <button class="btn ghost small" data-ppage="${Number(d.page.page) + 1}"${Number(d.page.page) >= Number(d.page.pages) ? ' disabled' : ''}>下一页</button></div>` : ''));
  }
  const input = box.querySelector?.('[data-psearch] input');
  const focused = input && input === document.activeElement;
  box.innerHTML = toolbar + body;
  if (focused) {
    const next = box.querySelector('[data-psearch] input');
    next?.focus({ preventScroll: true });
    next?.setSelectionRange(input.selectionStart, input.selectionEnd);
  } else if (page === 'recommend' && view.mustOpen) {
    const ms = box.querySelector('#must-hero-search');
    ms?.focus({ preventScroll: true });
  }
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
  const mustToggle = event.target.closest('[data-must-toggle]');
  const mustPick = event.target.closest('[data-must-pick]');
  const mustClear = event.target.closest('[data-must-clear]');
  if (mustToggle) {
    view.mustOpen = !view.mustOpen;
    if (!view.mustOpen) view.mustFilter = '';
    renderPersonal(S.page);
    return true;
  }
  if (mustPick) {
    const id = String(mustPick.dataset.mustPick || '');
    view.mustOpen = false;
    view.mustFilter = '';
    view.query = { ...view.query, must: id, page: 1 };
    loadPersonal(S.page);
    return true;
  }
  if (mustClear) {
    view.mustOpen = false;
    view.mustFilter = '';
    const next = { ...view.query, page: 1 };
    delete next.must;
    view.query = next;
    loadPersonal(S.page);
    return true;
  }
  if (S.page === 'recommend' && view.mustOpen && !event.target.closest('[data-must-pop]')) {
    view.mustOpen = false;
    view.mustFilter = '';
    renderPersonal('recommend');
  }
  const role = event.target.closest('[data-prole]');
  const filter = event.target.closest('[data-pfilter]');
  const ptry = event.target.closest('[data-ptry]');
  const pager = event.target.closest('[data-ppage]');
  const exporter = event.target.closest('[data-pexport]');
  const pshare = event.target.closest('[data-pquery-share]');
  const qsAct = event.target.closest('[data-qs-action]');
  const qsCopy = event.target.closest('[data-qs-copy]');
  const qsRetry = event.target.closest('[data-qs-retry]');
  const prefresh = event.target.closest('[data-prefresh]');
  if (pshare) {
    openQueryShareModal();
    return true;
  }
  if (qsCopy) {
    copyQueryShareUrl();
    return true;
  }
  if (qsRetry) {
    const c = personalRoleChoice();
    if (c) loadQueryShare(c, { force: true, quiet: true });
    return true;
  }
  if (qsAct) {
    const op = qsAct.dataset.qsAction;
    if (op === 'ensure') runQueryShareAction('ensure');
    else if (op === 'reset' || op === 'revoke') lcOpenConfirmModal(`qs_${op}`);
    return true;
  }
  if (exporter) {
    exportFile(S.page, exporter.dataset.pexport);
    return true;
  }
  if (role) {
    selectPersonalRole(Number(role.dataset.prole));
    return true;
  } else if (ptry) {
    view.query = { ...view.query, view: 'gap', try: ptry.dataset.ptry, page: 1 };
  } else if (filter) {
    const value = filter.type === 'checkbox' ? (filter.checked ? '1' : '0') : filter.dataset.value;
    const next = { ...view.query, [filter.dataset.pfilter]: value, page: 1 };
    if (filter.dataset.pfilter === 'view' && value !== 'gap') delete next.try;
    if (filter.dataset.pfilter === 'view' && value === 'gap') delete next.must;
    view.query = next;
  } else if (pager) {
    view.query = { ...view.query, page: Number(pager.dataset.ppage) };
  } else if (!prefresh) {
    return false;
  }
  if (personalAsked(S.personal[S.page])) loadPersonal(S.page, { force: Boolean(prefresh) });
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
  if ('android_app' in data) view.androidApp = data.android_app;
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
  if (manual) view.progress = reset ? '正在重置手机配置…' : '正在刷新二维码…';
  if (reset) {
    view.parts = {};
    S.phoneSeen = null;
    watchPhone(false);
  }
  renderPhone(S.data);
  let rotated = false;
  try {
    if (reset) {
      const reply = await act('phone', { index: account.index, reset: true }, { quiet: true });
      if (call !== phoneCall || S.phone !== view) return;
      if (reply.problem) throw new Error(reply.problem);
      takePhone(view, { guide: reply.guide, android_app: reply.android_app, problem: null });
      rotated = true;
      view.progress = '已重置，正在读取新二维码…';
      renderPhone(S.data);
    }
    const data = await act('phone', { index: account.index, part }, { quiet: true });
    if (call !== phoneCall || S.phone !== view) return;
    if (!data || (!data.problem && part === 'guide' && !data.guide)) throw new Error('未能读取手机设置，请重试。');
    if (rotated && data.problem) throw new Error(data.problem);
    takePhone(view, data);
    if (!data.problem && part !== 'guide' && !view.parts[part]) throw new Error('暂时取不到二维码，请重试。');
    if (data.selection && view.parts[part]) view.parts[part].selection = data.selection;
    if (manual && !data.problem) {
      view.feedback = {
        part,
        text: reset ? '已生成新二维码。请先在手机里删掉旧的“率土战局”，再重新导入。' : '二维码已刷新。',
      };
    }
    view.error = null;
  } catch (error) {
    if (call === phoneCall && S.phone === view) {
      const message = (rotated ? '旧二维码已失效。未能读取新二维码。' : '') + (error.message || '请稍后重试。');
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
  if (!p.running) return [banner('warn', 'info', '上报没有运行，这台电脑暂时不能转发手机游戏连接。', goButton('overview', '查看概览'))];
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
  if (!a.bark || a.bark.disabled) return '<p class="muted">这个账号暂时不能绑定推送。</p>';
  if (a.bark.bound) {
    const phone = a.bark.kind === 'ntfy' ? '安卓手机' : 'iPhone';
    const ntfy = os === 'android' && a.bark.kind === 'ntfy' ? a.bark.android : null;
    const sub = ntfy ? `<p class="phone-sub">点 ntfy 右下角“+”。主题 <code>${esc(ntfy.topic)}</code> ${copyLink(ntfy.topic, '复制主题')}　
      <button class="link" data-copy-phone="push">复制服务器地址</button>（请勿外传）</p>` : '';
    return `${sub}<div class="row-actions"><span class="muted">已绑定 ${phone}</span>
      <button class="btn ghost small" data-action="bark_test" data-index="${index}">${(a.bark.kind === 'ntfy') !== (os === 'android') ? `给${phone}` : ''}发测试推送</button>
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
  return `${reuse}<form class="inline-form phone-bark" data-bark-form="${index}"><input type="password" aria-label="Bark 地址和 Key" data-bark-input="${index}" spellcheck="false" autocomplete="off" placeholder="粘贴 Bark 里的地址和 Key">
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

// Which phone system is shown: remember explicit choice; otherwise keep bound iPhone users on
// iPhone and default everyone else to Android (standalone App).
function resolvePhoneOs(account) {
  if (S.phoneOs === 'android' || S.phoneOs === 'iphone') return S.phoneOs;
  return account?.a?.bark?.kind === 'bark' ? 'iphone' : 'android';
}

// Which step of the phone's guide the player is on, per phone (kept, so the page opens where they were).
function phoneStep(os) { return Number((S.phoneStep || {})[os]) || 0; }

// How a step is confirmed (the server's `check`): the push binding there; the relays seeing the
// phone (the connectivity test, a game connection) or refusing its other apps' connections.
function phoneCheck(step, account, pipes, os = resolvePhoneOs(account)) {
  const line = (cls, text) => `<p class="phone-check ${cls}">${cls === 'ok' ? '✓ ' : cls === 'bad' ? '✗ ' : ''}${esc(text)}</p>`;
  if (step.check === 'push') {
    const bark = account.a.bark;
    if (!bark || bark.disabled) return '';
    if (!bark.bound) return line('wait', '还没绑定');
    if (bark.kind && (bark.kind === 'ntfy') !== (os === 'android')) {
      return line('wait', '已绑定另一种手机。若要改用当前手机接收推送，请先解绑，再重新绑定。');
    }
    if (bark.error) return line('bad', `上一条推送失败。${bark.error}`);
    if (S.data?.notice_prefs?.values?.push === 'off' && !S.data.notice_prefs.error) return line('wait', '已绑定，但“提醒”页关闭了手机推送。');
    return line('ok', bark.kind === 'ntfy' ? '主题已生成。请完成订阅并测试推送。' : '可点“发测试推送”确认手机能收到。');
  }
  if (step.check !== 'connect') return '';
  const seen = S.phoneSeen && S.phoneSeen.role === account.a.role.id ? S.phoneSeen.status : undefined;
  if (pipes) return line('ok', `手机已连上，正在经这台电脑转发 ${pipes} 条游戏连接。${personalAccounts().length > 1 ? '（所有账号合计）' : ''}`);
  if (S.data?.phone?.running === false) return '';
  if (S.data?.phone?.enroll) return line('wait', '还没有扫码开通手机线路。请回到扫码步骤完成配置，再来检查。');
  if (seen === undefined) return line('wait', '正在检查手机连上了没有……');
  if (!seen) return line('wait', '暂时无法确认手机连接，稍后会自动检查。');
  if (seen.misrouted) return line('bad', os === 'android'
    ? '连接规则没生效。请重新检查手机连接设置。'
    : '连接规则没生效。请在小火箭“配置”页选择“使用配置”，再把首页的“全局路由”设为“配置”。');
  if (Number.isFinite(seen.game) && seen.game < 600 && (!Number.isFinite(seen.checked) || seen.game <= seen.checked)) {
    return line('ok', '最近有游戏连接经过中转。当前连接数可在“概览”查看。');
  }
  if (Number.isFinite(seen.checked) && seen.checked < 600) {
    return seen.check_ok ? line('ok', '手机已连上，最近一次连通性测试通过。')
      : line('bad', '上次测试时手机已连上中转，但这台电脑没连上中转。请检查电脑网络后再测。');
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
    const timer = phoneTimer;
    let status = null;
    try {
      const reply = await act('phone_status', { index: account.index }, { quiet: true });
      status = reply?.status || null;
    } catch { /* tried again next time */ }
    if (phoneTimer !== timer) return;
    if (personalAccount()?.a.role.id === account.a.role.id) {
      S.phoneSeen = { role: account.a.role.id, status };
      renderPhone(S.data);
    }
    if (phoneTimer === timer) phoneTimer = setTimeout(tick, 10000);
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

function renderAndroidAppBody(appInfo, account) {
  let media = appInfo.qr
    ? `<img class="qr" alt="安卓端下载二维码" src="${svgImage(appInfo.qr)}">`
    : '<div class="qr-none">暂未配置下载二维码，请查看接入指南或联系管理员。</div>';
  if (appInfo.copy) {
    media += `<p class="phone-links"><button class="link" data-copy-phone="${esc(appInfo.copy)}">复制下载链接</button></p>`;
  }
  const steps = Array.isArray(appInfo.steps) ? appInfo.steps.filter((s) => typeof s === 'string' && s) : [];
  const stepList = steps.length
    ? `<ol class="phone-app-steps">${steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : '';
  const siteUrl = safeHttpsUrl(account.a.site);
  const guideUrl = safeHttpsUrl(appInfo.guide_url);
  const actions = [
    siteUrl ? `<a class="btn primary" href="${esc(siteUrl)}" target="_blank" rel="noopener">打开网站获取 API 接入</a>` : '',
    guideUrl ? `<a class="btn ghost" href="${esc(guideUrl)}" target="_blank" rel="noopener">安卓自研接入指南</a>` : '',
  ].filter(Boolean).join('');
  const bark = account.a.bark;
  const boundNtfy = Boolean(bark && bark.bound && bark.kind === 'ntfy');
  const ntfyError = Boolean(boundNtfy && bark.error);
  const openNtfy = S.phoneNtfyOpen === null ? ntfyError : Boolean(S.phoneNtfyOpen);
  const ntfySummary = boundNtfy
    ? `已绑定安卓消息推送（ntfy）${ntfyError ? ' · 上次推送失败' : ''} · 点击管理 / 解绑`
    : '仅在电脑上玩？展开绑定安卓消息推送（ntfy）';
  const ntfyFold = bark && !bark.disabled
    ? `<details class="card phone-ntfy-fold"${openNtfy ? ' open' : ''}>
        <summary data-phone-ntfy-toggle="1"><span>${esc(ntfySummary)}</span></summary>
        <div class="phone-ntfy-body">
          <p class="muted">只在电脑玩游戏、想用安卓手机收敌袭推送时才需要配置 ntfy（用上方安卓 App 玩游戏无需配置）。</p>
          ${phoneCheck({ check: 'push' }, account, 0, 'android')}
          ${pushBlock(account.a, account.index, 'android')}
          ${phonePics({ pics: ['ntfy-add', 'ntfy-subscribe', 'ntfy-autostart', 'ntfy-battery'] })}
        </div>
      </details>` : '';
  return `<div class="card phone-step phone-app-card">
    <div class="phone-step-body">
      <div class="phone-step-media">${media}</div>
      <div class="phone-step-text">
        <h3>${esc(appInfo.title || '扫码下载安卓端 App')}</h3>
        ${appInfo.subtitle ? `<p class="phone-app-sub">${esc(appInfo.subtitle)}</p>` : ''}
        ${stepList}
        ${actions ? `<div class="row-actions">${actions}</div>` : ''}
        ${appInfo.note ? `<p class="muted phone-qr-note">${esc(appInfo.note)}</p>` : ''}
      </div>
    </div>
  </div>${ntfyFold}`;
}

function renderPhone(d) {
  if (!d) return;
  const p = d.phone || { exits: [] };
  const view = S.phone;
  const accounts = personalAccounts().filter(({ a }) => canNotify(a));
  const account = personalAccount();
  const os = account ? resolvePhoneOs(account) : 'android';
  const useAndroidApp = os === 'android' && Boolean(view.androidApp && typeof view.androidApp === 'object');
  const forwarding = phoneForwarding(p.exits);
  // Relay exit warnings only matter for iPhone computer-relay (or legacy Android relay fallback).
  const showRelayStatus = os === 'iphone' || (!useAndroidApp && Boolean(view.guide));
  const problems = !account || !showRelayStatus || (!p.running && d.capture?.state !== 'running')
    ? '' : phoneProblems(p, forwarding, Boolean(view.guide)).join('');
  if (S.phoneProblems !== problems) { S.phoneProblems = problems; $('phone-status').innerHTML = problems; }
  const pipes = forwarding.pipes;
  const steps = !useAndroidApp && view.guide ? view.guide[os] || [] : [];
  const at = Math.min(phoneStep(os), Math.max(steps.length - 1, 0));
  const step = steps[at];
  watchPhone(S.page === 'phone' && Boolean(account) && !useAndroidApp && step?.check === 'connect' && !view.error && !view.problem && !view.loading);
  const qrPart = !useAndroidApp && step && PHONE_QR[step.show] ? step.show : null;
  const { key: _drawn, ...shown } = view;
  const key = account ? JSON.stringify([shown, accounts.map(({ a, index }) =>
    [index, a.role.id, a.role.label, a.bark?.bound, a.bark?.kind, a.bark?.binding, a.site]), account.a.role.id, account.a.bark, os, pipes, p.enroll, p.running,
    S.phoneStep, S.phoneSeen, S.phoneNtfyOpen, d.notice_prefs?.values?.push, d.notice_prefs?.error]) : setupGuide(d);
  if (key === view.key) return;
  const box = $('phone-box');
  if (!account) {
    view.key = key;
    box.innerHTML = key;
    return;
  }
  if (view.role !== account.a.role.id || (!view.guide && view.problem === undefined && !view.error && !view.loading)) { loadPhone(); return; }
  if (qrPart && !(view.parts || {})[qrPart] && !view.loading && !view.error && !view.problem) { loadPhone(qrPart); return; }
  view.key = key;
  const oldInput = box.querySelector?.('[data-bark-input]');
  const typed = oldInput?.dataset.barkRole === String(account.a.role.id) ? oldInput.value : '';
  const chips = (name, items) => `<div class="vfilter"><span>${name}</span><div class="chips">${items}</div></div>`;
  const osSwitch = `<div class="phone-os-switch" role="tablist" aria-label="选择手机系统">
    <button class="phone-os-btn${os === 'android' ? ' active' : ''}" type="button" role="tab" aria-selected="${os === 'android'}" data-phone-os="android">
      <span class="phone-os-ico">${icon('android')}</span>
      <span class="phone-os-meta"><b>安卓手机</b><small>扫码下载 App · 免开电脑</small></span>
      ${os === 'android' ? '<span class="phone-os-tag">当前</span>' : ''}
    </button>
    <button class="phone-os-btn${os === 'iphone' ? ' active' : ''}" type="button" role="tab" aria-selected="${os === 'iphone'}" data-phone-os="iphone">
      <span class="phone-os-ico">${icon('iphone')}</span>
      <span class="phone-os-meta"><b>iPhone（苹果）</b><small>小火箭 + Bark 电脑中转</small></span>
      ${os === 'iphone' ? '<span class="phone-os-tag">当前</span>' : ''}
    </button>
  </div>`;
  const who = accounts.length > 1 ? chips('账号', accounts.map(({ a }) =>
    `<button class="chip${a.role.id === account.a.role.id ? ' active' : ''}" data-phone-role="${esc(a.role.id)}">${esc(roleName(a.role.label))}</button>`).join('')) : '';
  const dots = !useAndroidApp && steps.length > 1 ? `<div class="phone-dots">${steps.map((st, i) => `<button class="phone-dot${i === at ? ' active' : ''}${i < at ? ' done' : ''}" data-phone-step="${i}" aria-label="第 ${i + 1} 步：${esc(st.title)}"${i === at ? ' aria-current="step"' : ''} title="${esc(st.title)}">${i + 1}</button>`).join('')}</div>` : '';
  const multiNote = os === 'iphone' && accounts.length > 1
    ? '<p class="phone-multi-note muted">同一台电脑的多个账号共用一个手机节点即可，无需每个号都重复扫码；只需在第 1 步给每个账号绑定推送。</p>' : '';
  const guideUrl = os === 'iphone' ? iphoneGuideUrl(account.a.site) : '';
  const guideBar = guideUrl
    ? `<div class="phone-guide-bar"><a class="btn ghost small" href="${esc(guideUrl)}" target="_blank" rel="noopener">苹果必看避坑指南</a>`
      + `<button class="btn ghost small" type="button" data-copy-text="${esc(guideUrl)}">复制指南链接</button>`
      + '<span class="muted">个人链接，请勿外传</span></div>'
    : '';
  const subBar = who || dots ? `<div class="phone-bar">${who}${dots}</div>` : '';
  const bar = `${osSwitch}${subBar}${multiNote}${guideBar}`;
  let body;
  if (view.error) body = banner('warn', 'info', `${esc(view.error)}`, '<button class="btn" data-phone-retry="1">重试</button>');
  else if (view.problem) body = banner('warn', 'info', esc(view.problem), '<button class="btn" data-phone-retry="1">重试</button>');
  else if (!view.guide) body = '<div class="card empty">正在读取…</div>';
  else if (useAndroidApp) body = renderAndroidAppBody(view.androidApp, account);
  else if (!step) body = banner('warn', 'info', '服务器还没有这种手机的步骤，请稍后再试。');
  else {
    let media = '', extra = '';
    if (qrPart) {
      const part = view.parts[qrPart];
      media = part && part.qr ? `<img class="qr" alt="${PHONE_QR[qrPart].alt}" src="${svgImage(part.qr)}">`
        : part ? `<div class="qr-none">${part.copy ? '暂无二维码，请复制地址到手机上导入。' : '未能读取二维码，请重新打开“手机”页。'}</div>`
          : '<div class="qr-none" role="status"><span class="spin dark"></span>正在读取二维码…</div>';
      if (part?.copy) media += `<p class="phone-links"><button class="link" data-copy-phone="${esc(part.copy)}">${PHONE_QR[qrPart].copy}</button></p>`;
      if (part?.selection) extra += `<p class="muted">本机测速 ${esc(part.selection.ms)} ms</p>`;
      if (PHONE_QR[qrPart].keyed && (part || view.progress)) {
        const disabled = view.loading ? ' disabled' : '';
        extra += `<p class="muted phone-qr-note">配置码和链接仅供本人使用，请勿外传。</p><p><button class="btn ghost small" data-phone-refresh="${qrPart}"${disabled}>更换线路 / 重置二维码</button></p>`;
        if (view.progress) extra += `<p role="status"><span class="spin dark"></span> ${esc(view.progress)}</p>`;
        else if (view.feedback?.part === qrPart) extra += `<p role="status">${esc(view.feedback.text)}</p>`;
      }
    } else if (step.show === 'push') extra = pushBlock(account.a, account.index, os);
    const nav = steps.length > 1
      ? `<div class="phone-step-nav"><button class="btn ghost" data-phone-step="${at - 1}"${at ? '' : ' disabled'}>上一步</button>
        <span class="muted">第 ${at + 1} / ${steps.length} 步</span>
        <button class="btn primary${at < steps.length - 1 ? '' : ' invisible'}" data-phone-step="${at + 1}">下一步</button></div>`
      : '';
    body = `<div class="card phone-step${media ? '' : ' single'}">
      <div class="phone-step-body">${media ? `<div class="phone-step-media">${media}</div>` : ''}
        <div class="phone-step-text"><h3>${steps.length > 1 ? `<span class="step-no">${at + 1}</span>` : ''}${esc(step.title)}</h3><p>${esc(step.text)}</p>
          ${phoneCheck(step, account, pipes, os)}${extra}${phonePics(step)}</div></div>
      ${nav}</div>`;
  }
  box.innerHTML = bar + body;
  document.querySelectorAll('#phone-box [data-bark-input]').forEach((input) => {
    input.dataset.barkRole = String(account.a.role.id);
    input.value = typed;
  });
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
  const ntfyToggle = event.target.closest('[data-phone-ntfy-toggle]');
  if (ntfyToggle) {
    event.preventDefault?.();
    const details = ntfyToggle.closest?.('details');
    const account = personalAccount();
    const autoOpen = Boolean(account?.a?.bark?.bound && account.a.bark.kind === 'ntfy' && account.a.bark.error);
    const current = details ? Boolean(details.open) : (S.phoneNtfyOpen === null ? autoOpen : Boolean(S.phoneNtfyOpen));
    S.phoneNtfyOpen = !current;
    renderPhone(S.data);
    return true;
  }
  const pic = event.target.closest('[data-phone-pic]');
  if (pic) { chatViewer(pic.dataset.phonePic); return true; }
  const stepButton = event.target.closest('[data-phone-step]');
  if (stepButton && !stepButton.disabled) {
    const os = resolvePhoneOs(personalAccount());
    S.phoneStep = { ...(S.phoneStep || {}), [os]: Math.max(0, Number(stepButton.dataset.phoneStep)) };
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
    const os = resolvePhoneOs(picked);
    if (picked && (!picked.a.bark || !picked.a.bark.bound)) {
      S.phoneStep = { ...(S.phoneStep || {}), [os]: 0 };
      store.set('phoneStep', S.phoneStep);
    }
    S.phone = {};
    S.phoneSeen = null;
    S.phoneNtfyOpen = null;
    watchPhone(false);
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
  if (event.target.closest('[data-phone-retry]')) {
    if (S.phone.loading) return true;
    S.phone.error = null;
    delete S.phone.problem;
    loadPhone();
    return true;
  }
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
  $('autostart-desc').textContent = !s.autostart_available ? '仅 Windows 整合包支持开机自动启动。'
    : '登录 Windows 后在后台运行，关掉窗口也会继续上报。' + (mode === 'pktmon' ? '使用内置抓包时可能需要确认权限。' : '');
  $('capture-mode').textContent = mode === 'pktmon'
    ? 'Windows 内置抓包。每次启动时如弹出权限提示，请点“是”。'
    : mode === 'dumpcap' ? 'Wireshark（dumpcap）'
    : s.pktmon ? '未找到指定的 Wireshark，请改用内置抓包或重新选择文件。'
    : '未找到可用的网络组件。请安装 Wireshark，或手动选择 dumpcap.exe。';
  $('install-help').textContent = (s.pktmon ? '内置方式能正常上报时无需安装。' : '') + '安装时保留 Npcap，完成后重启电脑。';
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
    : mode === 'pktmon' ? '未找到。当前使用 Windows 内置抓包，无需安装。' : '未找到，请安装 Wireshark 或手动选择';
  $('forget-dumpcap').classList.toggle('hidden', !s.dumpcap_picked);
  $('pick-dumpcap').disabled = !s.windows;
}

function renderChecks(d) {
  const row = (ok, name, text) => `<div class="check-row ${ok === null ? 'unknown' : ok ? 'ok' : 'bad'}"><i>${icon(ok === null ? 'question' : ok ? 'check' : 'cross')}</i><b>${name}</b><span>${esc(text)}</span></div>`;
  const accounts = d.tokens;
  const offline = accounts.filter((a) => a.state === 'offline').length;
  const responded = accounts.some((a) => !['checking', 'offline'].includes(a.state));
  const accountOk = accounts.some((a) => a.state === 'invalid' || a.state === 'problem') ? false
    : accounts.some((a) => a.state === 'ok') && accounts.every((a) => a.state === 'ok' || isNeedLogin(a)) ? true : null;
  const accountText = accounts.length ? accounts.map((a) => `${accountDisplay(a)} ${accountState(a)[0]}`).join('，') : '还没有添加账号';
  const mode = d.settings.capture_mode || (d.settings.dumpcap ? 'dumpcap' : 'none');
  const netText = mode === 'pktmon' ? 'Windows 内置抓包（无需 Wireshark）'
    : d.settings.dumpcap || (d.settings.pktmon ? '指定的文件不可用，可到“设置”切换到内置抓包' : '未找到 Wireshark，请在“设置”里安装或手动选择');
  const v = captureView(d);
  const on = d.capture.state === 'running';
  const canSend = accounts.some((a) => a.state !== 'invalid');
  $('send-diag').classList.toggle('hidden', !canSend);
  $('diag-help').textContent = (canSend ? '发送失败时可复制诊断信息。' : '暂无可用账号，请复制诊断信息。')
    + '内容包括角色、运行环境和近期日志，请仅私下发给管理员。';
  const offlineErr = accounts.find((a) => a.state === 'offline' && a.error)?.error;
  const rows = [
    row(offline ? (responded ? null : false) : responded ? true : null, '服务器',
      offline ? (responded ? '部分账号暂时无法检查，正在重试' : (offlineErr || '连接异常，正在自动重试')) : responded ? '上次检查已连接' : '尚未检查'),
    row(accountOk, '账号', accountText),
    row(mode !== 'none', '网络组件', netText),
    row(v.cls === 'err' ? false : v.cls ? null : on, '上报', v.cls ? `${v.title}。${v.desc}` : '运行中'),
    row(on && d.stats.connections > 0 ? true : null, '游戏连接', !on ? '开始上报后检查' : d.stats.connections > 0
      ? `最近 5 分钟看到 ${d.stats.connections} 条游戏连接` : '最近 5 分钟未看到游戏连接。没在玩时为 0 很正常。'),
  ];
  if (accounts.some(canNotify)) rows.push(row(accounts.filter(canNotify).every(showLocal) || null, '本机通知', accounts.filter(canNotify).map((a) =>
    `${accountDisplay(a)} ${a.local_notify === false ? '已关闭' : '已开启'}`).join('，') + '（可在“账号”页调整）'));
  const html = rows.join('');
  if ($('checks').dataset.html !== html) { $('checks').innerHTML = html; $('checks').dataset.html = html; }
}

function appendLogs(lines) {
  const box = $('log');
  const fragment = document.createDocumentFragment();
  for (const line of lines) {
    const div = document.createElement('div');
    div.className = line.level === 'info' ? '' : line.level;
    const message = line.text
      .replace(/^notifications interrupted:\s*certificate untrusted$/i, '通知连接被杀毒软件或代理拦截（如卡巴斯基“扫描加密连接”），请将本程序目录加入白名单或关闭加密扫描')
      .replace(/^notifications interrupted:\s*certificate time invalid$/i, '通知连接失败：电脑系统日期或时间不准，请先校准系统时间')
      .replace(/^notifications interrupted:.*/, '通知连接中断，正在自动重连')
      .replace(/^notifications unavailable:.*/, '暂时无法接收通知，正在自动重试')
      .replace(/^notifications resumed$/, '通知连接已恢复')
      .replace(/^upload deferred:.*/, '上传暂缓，程序会自动重试');
    div.innerHTML = `<span class="t">${clock(line.time)}</span>${esc(message)}`;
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
  unavailable: () => ['暂时无法群聊', ''],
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
  const safeTok = (v) => String(v || '').replace(/[^a-z0-9_-]/gi, '');
  const cls = ['av', 'custom', `shape-${safeTok(look.shape) || 'square'}`,
    ...(look.fx || []).map((n) => `fx-${safeTok(n)}`),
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
  const me = c.name ? `群昵称 <strong>${esc(c.name)}</strong>${renameBtn}` : '';
  if ($('chat-me').innerHTML !== me) $('chat-me').innerHTML = me;
  if (!canRename && $('chat-rename-modal') && !$('chat-rename-modal').hidden) closeChatRename();
  // The note the server pins above the room's messages (2026-11-15: how to give feedback).
  const pinned = c.pinned || '';
  if ($('chat-pinned').textContent !== pinned) $('chat-pinned').textContent = pinned;
  $('chat-pinned').hidden = !pinned;
  // Which account speaks (2026-10-31 user: testing with another account without removing one).
  const choices = (c.choices || []).filter((index) => d.tokens[index]);
  const whoKey = JSON.stringify([choices, c.using, choices.map((index) => d.tokens[index].role?.label || d.tokens[index].name || '')]);
  if (whoKey !== S.chat.whoKey) {
    S.chat.whoKey = whoKey;
    $('chat-who').innerHTML = choices.length > 1 ? `<span>发言账号</span><div class="chips">${choices.map((index) => {
      const a = d.tokens[index];
      return `<button class="chip${index === c.using ? ' active' : ''}" data-chat-use="${index}">${esc(a.role ? roleName(a.role.label) : a.name || a.token)}</button>`;
    }).join('')}</div>` : '';
  }
  // @ pushes (2026-11-12): an admin's @ always reaches the phone; another player's only when switched on.
  const chatNoticesOn = noticesEnabled(d) && accountNoticesEnabled(d.tokens?.[c.using]);
  $('chat-opts').hidden = c.state !== 'online' || typeof c.mention_push !== 'boolean';
  $('chat-mention-tip').classList.toggle('hidden', !chatNoticesOn);
  if (!S.busy.has('chat-mention')) $('chat-mention').checked = c.mention_push === true;
  $('chat-mention').disabled = !chatNoticesOn || !c.phone;
  // Said on hovering 通知提醒, not beside it (2026-11-13 user).
  $('chat-mention-tip').title = c.phone ? '勾选后其他成员 @ 你时也会发出手机推送' : '先绑定手机推送，才能接收群聊提醒';
  const canSend = c.state === 'online';
  $('chat-text').disabled = !canSend;
  $('chat-text').placeholder = canSend ? '说点什么…（Enter 发送，Shift+Enter 换行）' : '连接后可以发送消息';
  $('chat-at-button').disabled = !canSend;
  $('chat-emoji-button').disabled = !canSend;
  if (!canSend) { closeChatAt(); $('chat-emoji').hidden = true; }
  if (!S.busy.has('chat')) $('chat-submit').disabled = !canSend;
  $('chat-image-button').disabled = !canSend;
  const list = $('chat-list'), messages = S.chat.messages;
  const last = messages.length ? messages[messages.length - 1].seq : 0;
  if (last > S.chat.seen) { S.chat.seen = last; store.set(chatSeenKey(), last); }
  if (S.page === 'chat' && !document.hidden) chatReportPresence(false);
  const key = `${messages.length}:${messages[0]?.seq}:${last}:${S.chat.more}:${S.chat.loading}:${c.name}:${S.chat.gone.size}:${S.chat.recalled}:${c.admin}:${c.state}:${d.tokens.length}`;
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
      ? `<button class="link recall" data-chat-recall="${esc(m.id)}" data-mine="${m.mine ? 1 : ''}">撤回</button>` : '';
    const at = !m.mine && c.name && m.text.includes(`@${c.name}`);  // someone @s me
    parts.push(`<div class="msg${m.mine ? ' mine' : ''}${m.official ? ' official' : ''}${at ? ' at' : ''}">${avatar(m, looks)}<div class="col"><span class="who">${esc(m.name)}${m.official ? '<b class="tag-official">官方</b>' : m.staff ? '<b class="tag-staff">管理员</b>' : ''}${!m.official && m.avatar?.tag ? `<b class="tag-av" data-look="${looks.length - 1}">${esc(m.avatar.tag)}</b>` : ''}</span>${chatBody(m)}${recall}</div></div>`);
  }
  if (!messages.length) {
    if (!d.tokens.length) parts.push(guideCard({ icon: 'chat', title: '加入后即可使用群聊', actions: goButton('accounts', '添加账号') }));
    else if (c.state === 'unavailable') parts.push(guideCard({ icon: 'chat', title: '等待可用的账号', actions: accountButton() }));
    else parts.push(`<div class="empty">${canSend ? '还没有消息。打个招呼吧' : c.state === 'offline' ? '连接恢复后会自动接收新消息' : '正在连接群聊…'}</div>`);
  }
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
const CHAT_SEND_GAP = 1100;  // minimum gap (ms) between consecutive chat messages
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
  if (S.chat.gone.has(m.image.name)) return '<div class="bubble expired">[图片已过期]</div>';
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
  if ($('chat-text').disabled) return toast('等群聊连上后再添加图片。', true);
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
document.addEventListener('click', (ev) => {
  $('chat-emoji').hidden = true;
  if (S.page === 'live_coach' && S.liveCoach.moreOpen && !(ev && ev.target && ev.target.closest && ev.target.closest('.lc-more-wrap'))) {
    S.liveCoach.moreOpen = false;
    S.liveCoach.key = '';
    renderLiveCoach(S.data);
  }
});
document.addEventListener('keydown', (event) => {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Escape') {
    $('chat-emoji').hidden = true;
    if ($('lc-confirm-modal') && !$('lc-confirm-modal').hidden) lcCloseConfirmModal();
    else if ($('query-share-modal') && !$('query-share-modal').hidden) closeQueryShareModal();
    else if ($('chat-rename-modal') && !$('chat-rename-modal').hidden) closeChatRename();
    else if ($('lc-note-modal') && !$('lc-note-modal').hidden) lcCloseNoteModal();
    else if ($('lc-dock-modal') && !$('lc-dock-modal').hidden) lcCloseDockModal();
    else if ($('lc-renderer-modal') && !$('lc-renderer-modal').hidden) lcCloseRendererModal();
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
    const r = await withBusy(btn, '修改中', () => act('chat_rename', { name }, { quiet: true }));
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
  const draft = input.value, text = draft.trim(), account = S.chat.account;
  if (input.disabled || (!text && !chatPending.length) || S.busy.has('chat')) return;
  if (text.length > 500) return toast('消息太长了，最多 500 个字', true);
  S.busy.add('chat');
  try {
    await withBusy($('chat-submit'), '发送中', async () => {
      let first = true;
      // Only send attachments present when Send was pressed. A newly typed
      // draft or newly attached picture is for the next message.
      for (const item of [...chatPending]) {
        if (!chatPending.includes(item)) continue;
        let shrunk;
        let data;
        try {
          shrunk = await chatShrink(item.file);
          data = await chatBase64(shrunk.blob);
        } catch (error) { toast(error.message || '图片读取失败，请重新选择。', true); throw error; }
        if (!first) await new Promise((resolve) => setTimeout(resolve, CHAT_SEND_GAP));
        if (!chatPending.includes(item)) continue;
        if (account !== S.chat.account) return toast('群聊账号已切换，请确认剩余内容后再发送。', true);
        first = false;
        await act('chat_image', { type: shrunk.blob.type, data, w: shrunk.w, h: shrunk.h });
        URL.revokeObjectURL(item.url);
        const index = chatPending.indexOf(item);
        if (index !== -1) chatPending.splice(index, 1);
        chatDrawPending();
        S.chat.bottom = true;
      }
      if (text) {
        if (!first) await new Promise((resolve) => setTimeout(resolve, CHAT_SEND_GAP));
        if (account !== S.chat.account) return toast('群聊账号已切换，请确认内容后再发送。', true);
        await act('chat_send', { text });
        if (input.value === draft && S.chat.account === account) input.value = '';
        chatCount();
      }
    });
    S.chat.bottom = true;
  } catch { /* shown */ } finally {
    S.busy.delete('chat');
    render();
    if (S.page === 'chat') input.focus();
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

function show(page, opts = {}) {
  if (!opts.auto) S.userNavigated = true;
  if (MINI) page = 'notices';
  else if (!noticesEnabled(S.data) && (page === 'notices' || page === 'prefs' || page === 'phone')) page = S.data ? defaultPage(S.data) : 'overview';
  else if (page === 'live_coach' && (!S.data || !liveCoachAccounts(S.data).length)) page = S.data ? defaultPage(S.data) : 'overview';
  const changed = page !== S.page;
  if (changed && S.page === 'overview') S.battleRead = null;
  if (changed && S.page === 'phone') watchPhone(false);
  if (changed && S.page === 'live_coach') {
    lcCloseConfirmModal();
    lcCloseNoteModal();
    lcClosePairModal();
    lcCloseDockModal();
    lcCloseRendererModal();
    // Keep server sync alive while the local delegated canvas window stays open on another screen.
    if (S.liveCoach.remoteOnly) lcStopRemotePoll();
  }
  S.page = page;
  // The steps and keyed QR codes are read again when opening the phone page so server-side failover
  // immediately surfaces the new QR code; the static rules QR stays cached.
  if (page === 'phone') {
    S.phoneSeen = null;
    watchPhone(false);
    const rules = S.phone.parts?.rules ? { rules: S.phone.parts.rules } : undefined;
    S.phone = S.phone.role ? { role: S.phone.role, ...(rules ? { parts: rules } : {}) } : {};
  }
  if (page === 'live_coach') {
    window.warroomWindow?.toolControl?.('status');
  }
  document.querySelectorAll('.nav-item[data-page]').forEach((b) => {
    b.classList.toggle('active', b.dataset.page === page);
    const meta = PAGES[b.dataset.page];
    if (meta) b.title = meta[1] || meta[0];
    if (b.dataset.page === page) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === 'page-' + page));
  $('page-title').textContent = PAGES[page][0];
  if (!MINI) history.replaceState(null, '', '#' + page);
  chatReportPresence(true);
  render();
  if (changed) document.querySelector?.('.main')?.scrollTo(0, 0);
  if (page === 'notices') window.getSelection?.()?.removeAllRanges?.();
  if (page === 'diagnostics') $('log').scrollTop = $('log').scrollHeight;
  if (page === 'chat') { S.chat.bottom = true; S.chat.key = ''; render(); $('chat-text').focus(); }
  if (page === 'live_coach') {
    const picked = liveCoachChoice();
    if (picked) loadLiveCoach(picked.index, { force: true });
    if (S.liveCoach.remoteOnly || (S.liveCoach.winOpen && S.liveCoach.localDelegated && !S.liveCoach.remoteEventAbort && !S.liveCoach.remoteSleepResolve)) {
      lcStartRemotePoll();
    }
  }
}

const MESSAGES = {
  bark_test: '测试推送已发出，请在手机上确认是否收到', ntfy_bind: '已生成安卓推送主题，请在 ntfy 里添加订阅', bark_unbind: '已解绑手机推送', remove_token: '已从这台电脑移除账号',
  refresh_accounts: '正在重新检查，请留意账号状态', defer_update: '已暂缓自动重启，需要时可随时点“立即重启”',
};
const ACTION_PROGRESS = {
  join_public: '加入中', start: '启动中', restart_capture: '重启中', refresh_accounts: '检查中', remove_token: '移除中',
  rejoin_answer: '提交中', stop_computer: '停用中', bark_test: '发送中', bark_unbind: '解绑中', ntfy_bind: '绑定中',
  open_installer: '正在打开', restart_for_update: '重启中', check_update: '检查中',
};

function installerResult(result) {
  toast(result === 'installer' ? '已打开安装程序，请保留 Npcap，安装后重启电脑。' : '请在浏览器里下载 Wireshark，安装时保留 Npcap。');
}

document.addEventListener('click', async (event) => {
  const nav = event.target.closest('[data-page]');
  if (nav) return show(nav.dataset.page);
  if (event.target.closest('[data-manual]')) {
    show('accounts');
    const input = $('add-token');
    input.closest('details').open = true;
    input.focus();
    return;
  }
  const goto = event.target.closest('[data-goto]');
  if (goto) {
    if (goto.dataset.goto === 'phone' && goto.dataset.gotoRole) {
      S.personalRole = Number(goto.dataset.gotoRole);
      store.set('personalRole', S.personalRole);
      for (const name of PERSONAL) S.personal[name] = { query: {} };
      const picked = personalAccounts().find(({ a }) => a.role.id === S.personalRole);
      const kind = picked?.a.bark?.kind;
      if (kind === 'bark') {
        S.phoneOs = 'iphone';
        store.set('phoneOs', S.phoneOs);
      } else if (kind === 'ntfy') {
        S.phoneOs = 'android';
        store.set('phoneOs', S.phoneOs);
        S.phoneNtfyOpen = true;
      } else if (S.phoneOs !== 'iphone' && S.phoneOs !== 'android') {
        S.phoneOs = 'android';
        store.set('phoneOs', S.phoneOs);
      }
      if (goto.dataset.gotoStep !== undefined && S.phoneOs === 'iphone') {
        S.phoneStep = { ...(S.phoneStep || {}), iphone: Number(goto.dataset.gotoStep) };
        store.set('phoneStep', S.phoneStep);
      }
      S.phone = {};
      S.phoneSeen = null;
      watchPhone(false);
    }
    show(goto.dataset.goto);
    if (goto.dataset.goto === 'settings') $('set-capture-backend').closest('.card').scrollIntoView({ block: 'start' });
    return;
  }
  if (event.target.closest('[data-chat-older]')) return chatOlder();
  if (event.target.closest('[data-chat-rename]')) return openChatRename();
  const webLink = event.target.closest('#chat-web-logout');
  if (webLink) {
    if (!confirm('复制新的群聊地址？之前用过的旧地址会马上失效（地址泄漏了也点这里换一条）。')) return;
    try {
      const r = await withBusy(webLink, '生成中', () => act('chat_web_logout'));
      if (r && r.link) {
        try {
          await navigator.clipboard.writeText(r.link);
          toast('群聊地址已复制，请勿外传；可在手机或浏览器中打开。');
        } catch {
          toast('已生成新地址，但复制失败，请稍后重试。', true);
        }
      } else {
        toast((r && r.message) || '暂时无法获取群聊地址', !(r && r.ok));
      }
    } catch { /* act said why */ }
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
    const focused = document.activeElement === army;
    renderNotices();
    if (focused) document.querySelector(`tr[data-detail="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    return;
  }
  const chatUse = event.target.closest('[data-chat-use]');
  if (chatUse) {
    if (chatUse.classList.contains('active')) return;
    if (S.busy.has('chat')) return toast('消息正在发送，请稍后再切换账号。');
    if (($('chat-text').value.trim() || chatPending.length) && !confirm('有尚未发送的内容。切换后将使用另一个账号发送，确定切换吗？')) return;
    try { await act('chat_use', { index: Number(chatUse.dataset.chatUse) }); } catch { /* act said why */ }
    return;
  }
  if (personalClick(event)) return;
  if (await phoneClick(event)) return;
  const dismiss = event.target.closest('[data-dismiss]');
  if (dismiss) return closeBanner(dismiss.closest('.banner').dataset.id);
  const copy = event.target.closest('[data-copy-site]');
  if (copy) {
    try { await navigator.clipboard.writeText(S.data.tokens[Number(copy.dataset.copySite)].site); toast('个人链接已复制，请勿外传。'); }
    catch { toast('复制失败，请点“打开网站”后在浏览器里复制地址', true); }
    return;
  }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  if (button.dataset.confirm && !confirm(button.dataset.confirm)) return;
  const action = button.dataset.action;
  if (action === 'join_public') {
    if (S.busy.has('adding')) return;
    const tokens = S.data?.tokens || [];
    if (tokens.some(isNeedLogin)) {
      toast('已有待登录的账号，请按“账号”页提示完成绑定。', true);
      return;
    }
    if (tokens.some((a) => a.state === 'checking')) return toast('正在检查已添加的账号，请稍候。');
    if (tokens.some((a) => a.state === 'ok')
        && !confirm('同一网易账号切区或切角色，直接登录游戏即可。\n\n确定要添加另一个网易账号吗？')) {
      return;
    }
  }
  const extra = button.dataset.index !== undefined ? { index: Number(button.dataset.index) } : {};
  if (button.dataset.answer) extra.answer = button.dataset.answer;
  if (button.dataset.device) extra.device = Number(button.dataset.device);
  try {
    if (action === 'join_public') S.busy.add('adding');
    const result = await withBusy(button, ACTION_PROGRESS[action], () => act(action, extra));
    if (MESSAGES[action]) toast(MESSAGES[action]);
    if (action === 'open_installer') installerResult(result);
    if (action === 'check_update') toast((result && result.repair) || (result && result.newer ? '已重新检查更新' : '已经是最新版本'));
    if (action === 'join_public') toast('已加入，请按窗口提示完成游戏登录。');
    if (action === 'rejoin_answer') { toast((result && result.text) || '已回答'); S.accountsKey = ''; }
    if (action === 'stop_computer') { toast((result && result.text) || '已停用'); S.accountsKey = ''; }
    if (action === 'remove_token') resetQueryShareState();
    if (action === 'remove_token' || action === 'join_public') S.accountsKey = '';
  } catch { /* shown */ } finally {
    if (action === 'join_public') S.busy.delete('adding');
  }
});

document.addEventListener('keydown', (event) => {
  if ((event.key === 'Enter' || event.key === ' ') && event.target?.matches?.('tr[data-detail]')) {
    event.preventDefault();
    event.target.click();
  }
});
document.addEventListener('input', (event) => {
  if (S.page === 'players' && event.target.closest('[data-psearch]')) S.personal.players.draft = event.target.value;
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
    if (S.busy.has('adding')) return;
    if (!input.value.trim()) { input.focus(); return toast('请先粘贴 Token 或邀请码。首次使用可直接点“一键加入”。', true); }
    S.busy.add('adding');
    try {
      const result = await withBusy(button, '添加中', () => act('add_token', { token: input.value }));
      input.value = '';
      toast(result?.existing ? '这个账号已添加，无需重复添加。' : result?.joined || '已添加，正在检查账号。');
      S.accountsKey = '';
    } catch { /* shown */ } finally { S.busy.delete('adding'); }
  } else if (form.dataset.psearch !== undefined) {
    // A new name: the page from its start, the player chosen before no longer meant.
    const view = S.personal[S.page];
    if (!view) return;
    const { show } = view.query;
    delete view.draft;
    view.query = { [form.dataset.psearch]: form.querySelector('input').value.trim(), page: 1, ...(show ? { show } : {}) };
    if (personalAsked(view)) loadPersonal(S.page);
    else { view.seq = (view.seq || 0) + 1; view.data = null; view.error = null; view.loading = false; renderPersonal(S.page); }
  } else if (form.dataset.barkForm !== undefined) {
    const index = Number(form.dataset.barkForm);
    const input = form.querySelector('input');
    const button = form.querySelector('button');
    if (!input.value.trim()) { input.focus(); return toast('请先粘贴 Bark 里的“地址和 Key”。', true); }
    try {
      await withBusy(button, '绑定中', () => act('bark_bind', { index, address: input.value.trim() }));
      input.value = '';
      toast('已绑定，请在 iPhone 上确认是否收到测试通知。');
      S.accountsKey = '';
    } catch { /* shown */ }
  }
});


$('clear-notices').addEventListener('click', () => {
  S.hiddenBefore = S.n;
  store.set('hiddenBefore', S.hiddenBefore);
  render();
});
$('opt-sound').checked = store.get('sound', true);
$('opt-sound').addEventListener('change', (e) => { store.set('sound', e.target.checked); if (e.target.checked) beep(); });
$('desktop-toggle').classList.toggle('hidden', !window.warroomWindow);
const showDesktop = (on) => {
  $('opt-desktop').checked = on;
  $('test-desktop').classList.toggle('hidden', !window.warroomWindow || !on);
};
showDesktop(store.get('desktop', false));
$('opt-desktop').addEventListener('change', (e) => {
  showDesktop(e.target.checked);
  store.set('desktop', e.target.checked);
});
$('test-desktop').addEventListener('click', () => act('banner_test').catch(() => {}));
$('open-mini').classList.toggle('hidden', MINI || !window.warroomWindow || !noticesEnabled());  // fail-closed until verified
$('open-mini').addEventListener('click', () => window.warroomWindow?.openMini());

// ---------------------------------------------------------------- live tool page

function liveCoachAccounts(d = S.data) {
  return (d?.tokens || [])
    .map((a, index) => ({ index, a, label: a?.role?.label || accountDisplay(a) }))
    .filter(({ a }) => a && a.live_coach === true);
}

function liveCoachChoice(d = S.data) {
  const list = liveCoachAccounts(d);
  if (!list.length) return null;
  const hit = list.find((item) => item.index === S.liveCoach.index);
  if (hit) return hit;
  S.liveCoach.index = list[0].index;
  return list[0];
}

function lcParseHm(str) {
  if (!str) return null;
  if (str === '24:00') return 1440;
  const m = /^(\d{2}):(\d{2})$/.exec(str);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function lcFmtEnd(mins) {
  const m = ((mins % 1440) + 1440) % 1440;
  if (m === 0) return '24:00';
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function lcSegs(s, e) {
  if (s === null || e === null || s === e) return [];
  if (e === 0 || e === 1440) return [[s, 1440]];
  if (s < e) return [[s, e]];
  return [[s, 1440], [0, e]];
}

function lcOverlap(a, b) {
  for (const [a1, a2] of a) {
    for (const [b1, b2] of b) {
      if (Math.max(a1, b1) < Math.min(a2, b2)) return true;
    }
  }
  return false;
}

function lcEvaluate(data, startStr, durMins) {
  const sMin = lcParseHm(startStr);
  const eMin = sMin === null ? 0 : (sMin + durMins) % 1440;
  const endStr = lcFmtEnd(eMin);
  const range = `${startStr} - ${endStr}`;
  if (!data) return { range, endStr, kind: '', text: '', canSave: false };
  if (!data.can_edit) {
    const rem = Number(data.cooldown_remaining) || 0;
    const hrs = Math.floor(rem / 3600);
    const mins = Math.max(1, Math.ceil((rem % 3600) / 60));
    return {
      range, endStr, kind: 'warn', canSave: false,
      text: `每 24 小时仅可自助修改 1 次，约 ${hrs ? `${hrs} 小时 ` : ''}${mins} 分钟后可再次修改；如需临时调整请联系管理员。`,
    };
  }
  const cand = lcSegs(sMin, eMin === 0 ? 1440 : eMin);
  const hit = (data.slots || []).find((slot) => {
    if (slot.kind === 'self') return false;
    return lcOverlap(cand, lcSegs(lcParseHm(slot.start), lcParseHm(slot.end)));
  });
  if (hit) {
    return { range, endStr, kind: 'error', canSave: false, text: `与${hit.tag}（${hit.label}）时间冲突，请另选空闲时段。` };
  }
  return { range, endStr, kind: 'info', canSave: true, text: `该时段空闲可预约（${range}，含开播前后 15 分钟自动宽限）。` };
}

function lcSyncDraft(data) {
  if (!data) return;
  const sMin = lcParseHm(data.live_start);
  const eMin = lcParseHm(data.live_end);
  if (sMin !== null && sMin % 30 === 0) S.liveCoach.start = data.live_start;
  if (sMin !== null && eMin !== null) {
    const diff = ((eMin - sMin) + 1440) % 1440;
    if (diff >= 60 && diff <= 240 && diff % 30 === 0) S.liveCoach.dur = diff;
  }
}

async function loadLiveCoach(index, { force = false } = {}) {
  const st = S.liveCoach;
  if (!force && st.loading && st.index === index) return;
  st.index = index;
  st.loading = true;
  st.error = '';
  st.key = '';
  renderLiveCoach(S.data);
  try {
    const res = await act('live_coach_info', { index }, { silent: true });
    if (st.index !== index) return;
    st.data = res;
    st.loadedIndex = index;
    lcSyncDraft(res);
  } catch (e) {
    if (st.index !== index) return;
    st.error = e?.message || '读取失败，请稍后重试';
  } finally {
    if (st.index === index) {
      st.loading = false;
      st.key = '';
      renderLiveCoach(S.data);
    }
  }
}

function lcUpdateBookingPreview() {
  const st = S.liveCoach;
  const ev = lcEvaluate(st.data, st.start, st.dur);
  const prev = $('lc-preview');
  if (prev) prev.textContent = ev.range;
  const msg = $('lc-msg');
  if (msg) {
    msg.className = `banner lc-msg ${ev.kind || 'info'}`;
    msg.hidden = !ev.text;
    const textEl = msg.querySelector('.text');
    if (textEl) textEl.textContent = ev.text;
  }
  const btn = $('lc-save-btn');
  if (btn) btn.disabled = st.saving || !ev.canSave;
}

function lcStopRemotePoll() {
  const st = S.liveCoach;
  st.remoteGen += 1;
  if (st.remotePollTimer) {
    clearTimeout(st.remotePollTimer);
    st.remotePollTimer = null;
  }
  if (st.remoteSleepResolve) {
    const fn = st.remoteSleepResolve;
    st.remoteSleepResolve = null;
    try { fn(); } catch { /* ignore */ }
  }
  if (st.remoteEventAbort) {
    try { st.remoteEventAbort.abort(); } catch { /* ignore */ }
    st.remoteEventAbort = null;
  }
}

function lcSleepInterruptible(st, ms) {
  return new Promise((resolve) => {
    st.remoteSleepResolve = resolve;
    st.remotePollTimer = setTimeout(() => {
      st.remotePollTimer = null;
      if (st.remoteSleepResolve === resolve) st.remoteSleepResolve = null;
      resolve();
    }, ms);
  });
}

function lcUpdatePairModalDom() {
  const modal = $('lc-pair-modal');
  if (!modal || modal.hidden) return;
  const st = S.liveCoach;
  const codeEl = $('lc-pair-code');
  const ttlEl = $('lc-pair-ttl');
  const urlEl = $('lc-pair-url');
  const statusEl = $('lc-pair-status');
  const refBtn = $('lc-pair-refresh');
  const copyBtn = $('lc-pair-copy');
  if (urlEl) urlEl.textContent = st.pairUrl || '正在获取访问网址…';
  if (copyBtn) copyBtn.disabled = !st.pairUrl;
  if (refBtn) refBtn.disabled = st.pairLoading;
  if (statusEl) {
    statusEl.textContent = st.remoteOnline ? '手机已连接' : '等待手机配对';
    statusEl.className = `state ${st.remoteOnline ? 'ok' : 'warn'}`;
  }
  if (st.pairLoading) {
    if (codeEl) codeEl.textContent = '··· ···';
    if (ttlEl) ttlEl.textContent = '正在获取一次性配对码…';
    return;
  }
  const rem = st.pairExpiresAt > Date.now() ? Math.ceil((st.pairExpiresAt - Date.now()) / 1000) : 0;
  if (st.pairCode && rem > 0) {
    if (codeEl) codeEl.textContent = `${st.pairCode.slice(0, 3)} ${st.pairCode.slice(3)}`;
    if (ttlEl) ttlEl.textContent = `单次有效 · 剩余 ${rem} 秒`;
  } else {
    if (codeEl) codeEl.textContent = '已过期';
    if (ttlEl) ttlEl.textContent = '配对码已过期，点左下角「刷新配对码」重新获取';
  }
}

function lcClosePairModal() {
  const modal = $('lc-pair-modal');
  if (modal) modal.hidden = true;
  if (S.liveCoach.pairTimer) {
    clearInterval(S.liveCoach.pairTimer);
    S.liveCoach.pairTimer = null;
  }
}

async function lcRefreshPairCode(index) {
  const st = S.liveCoach;
  if (st.pairLoading) return;
  const targetIdx = Number.isInteger(index) ? index : st.index;
  if (!Number.isInteger(targetIdx)) return;
  const gen = st.remoteGen;
  st.pairLoading = true;
  lcUpdatePairModalDom();
  try {
    const res = await act('live_coach_open', { index: targetIdx, mode: 'mobile' });
    if (gen !== st.remoteGen || st.index !== targetIdx) return;
    if (res && typeof res.pair_code === 'string' && res.pair_code.length === 6) {
      st.pairCode = res.pair_code;
      st.pairUrl = typeof res.pair_url === 'string' && res.pair_url.startsWith('https://') ? res.pair_url : '';
      st.pairExpiresAt = Date.now() + (Number(res.pair_expires_in) || 120) * 1000;
    }
  } catch { /* act shows toast */ } finally {
    st.pairLoading = false;
    lcUpdatePairModalDom();
  }
}

function lcOpenPairModal(index, { forceRefresh = false } = {}) {
  const modal = $('lc-pair-modal');
  if (!modal) return;
  const st = S.liveCoach;
  modal.hidden = false;
  if (st.pairTimer) clearInterval(st.pairTimer);
  st.pairTimer = setInterval(lcUpdatePairModalDom, 1000);
  lcUpdatePairModalDom();
  const expired = !st.pairCode || st.pairExpiresAt <= Date.now() + 5000;
  if (forceRefresh || expired) {
    lcRefreshPairCode(index);
  }
}

function lcFmtClock(ts) {
  const n = Number(ts) || 0;
  if (!n) return '';
  const d = new Date(n * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function lcFmtWaitAge(ts) {
  const n = Number(ts) || 0;
  if (!n) return '';
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - n));
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)}分钟`;
  return `${Math.floor(diff / 3600)}小时`;
}

function lcBuildMergedRemote(st) {
  const pb = st.playback && typeof st.playback === 'object' ? st.playback : null;
  const sc = st.serverCards && typeof st.serverCards === 'object' ? st.serverCards : null;
  if (!pb && !sc) return null;
  // Backward compatibility: if backend/test returned legacy full snapshot with embedded queues and no serverCards
  if (pb && !sc && Array.isArray(pb.waitingQueue)) return pb;

  // Strictly respect canvas playback currentId/selectedCardId when online; never fabricate a current card on empty screen
  const activeId = pb ? (pb.currentId || pb.selectedCardId || null) : null;
  const rawWait = sc && Array.isArray(sc.waiting_queue) ? sc.waiting_queue : (pb && Array.isArray(pb.waitingQueue) ? pb.waitingQueue : null);
  const rawFriends = sc && Array.isArray(sc.friend_queue) ? sc.friend_queue : (pb && Array.isArray(pb.friendQueue) ? pb.friendQueue : null);
  const rawHist = sc
    ? (st.serverHistoryLoadedRev >= 0 ? st.serverHistory : (Array.isArray(sc.history) && !sc.history_omitted ? sc.history : []))
    : (pb && Array.isArray(pb.history) ? pb.history : []);

  const waitingQueue = Array.isArray(rawWait)
    ? rawWait.map((item, idx) => (item.rank !== undefined && item.name !== undefined ? { ...item, active: item.id === activeId } : {
      id: item.id,
      char_id: item.char_id || '',
      rank: idx + 1,
      name: item.sender || `配将卡 ${item.id}`,
      douyin: item.douyin_note || '',
      note_source: item.note_source || '',
      auto_noted: Boolean(item.auto_noted),
      hero_count: Number(item.hero_count) || 0,
      five_red_count: Number(item.five_red_count) || 0,
      time: lcFmtClock(item.first_opened_at || item.opened_at),
      applied_at: Number(item.applied_at) || 0,
      first_opened_at: Number(item.first_opened_at || item.opened_at) || 0,
      active: item.id === activeId,
    }))
    : [];
  const friendQueue = Array.isArray(rawFriends)
    ? rawFriends.map((item, idx) => (item.rank !== undefined && item.name !== undefined ? item : {
      char_id: item.char_id || '',
      rank: idx + 1,
      name: item.sender || `主公 #${String(idx + 1).padStart(2, '0')}`,
      douyin: item.douyin_note || '',
      note_source: item.note_source || '',
      auto_noted: Boolean(item.auto_noted),
      card_opened: Boolean(item.card_opened),
      chat_candidates: Array.isArray(item.chat_candidates) ? item.chat_candidates : [],
      recent_chats: Array.isArray(item.recent_chats) ? item.recent_chats : [],
      stage: item.stage || 'pending',
      time: lcFmtClock(item.stage === 'card_sent' ? (item.card_sent_at || item.accepted_at || item.applied_at) : (item.stage === 'accepted' ? (item.accepted_at || item.applied_at) : item.applied_at)),
      age: lcFmtWaitAge(item.stage === 'accepted' ? (item.accepted_at || item.applied_at) : item.applied_at),
      applied_at: Number(item.applied_at) || 0,
      accepted_at: Number(item.accepted_at) || 0,
      card_sent_at: Number(item.card_sent_at) || 0,
    }))
    : [];
  const history = Array.isArray(rawHist)
    ? rawHist.map((item) => (item.name !== undefined && item.sender === undefined ? { ...item, active: item.id === activeId } : {
      id: item.id,
      char_id: item.char_id || '',
      name: item.sender || `配将卡 ${item.id}`,
      douyin: item.douyin_note || '',
      note_source: item.note_source || '',
      auto_noted: Boolean(item.auto_noted),
      hero_count: Number(item.hero_count) || 0,
      five_red_count: Number(item.five_red_count) || 0,
      status: item.status || 'done',
      time: lcFmtClock(item.completed_at || item.opened_at),
      active: item.id === activeId,
    }))
    : [];

  let current = pb && pb.current ? { ...pb.current } : null;
  if (!current && pb && activeId && !pb.unauthorized && !pb.standby) {
    const rawPool = [...(sc?.waiting_queue || []), ...(st.serverHistory || [])];
    const match = rawPool.find((x) => x && x.id === activeId);
    if (match) {
      current = {
        id: match.id,
        char_id: match.char_id || '',
        name: match.sender || `配将卡 ${match.id}`,
        douyin: match.douyin_note || '',
        hero_count: Number(match.hero_count) || 0,
        five_red_count: Number(match.five_red_count) || 0,
        season_label: match.season_label || '',
        sum_ratio: typeof pb.currentSumRatio === 'number' ? pb.currentSumRatio : null,
        avg_ratio: typeof pb.currentAvgRatio === 'number' ? pb.currentAvgRatio : null,
        team_count: Number(pb.currentTeamCount) || 0,
        is_history: Boolean(pb.viewingHistory),
      };
    }
  } else if (current && sc) {
    // Sync latest edited douyin note from authoritative serverCards into active current header
    const rawPool = [...(sc.waiting_queue || []), ...(st.serverHistory || [])];
    const match = rawPool.find((x) => x && x.id === current.id);
    if (match && typeof match.douyin_note === 'string') {
      current.douyin = match.douyin_note;
    }
  }

  const histCount = sc && typeof sc.history_count === 'number'
    ? sc.history_count
    : Math.max(st.serverHistoryCount || 0, history.length);

  const dockCfg = lcNormalizeDock((sc && sc.dock) || (pb && pb.dock) || (st.data && st.data.dock));

  if (!pb) {
    // Phone/canvas offline, but server authoritative queues are live and editable!
    return {
      connected: false,
      unauthorized: false,
      standby: false,
      canvasOffline: true,
      session: (sc && sc.session) || { daily_goal: 100, completed_count: 0 },
      dock: dockCfg,
      friendCount: sc && typeof sc.friend_count === 'number' ? sc.friend_count : null,
      waitingQueue,
      friendQueue,
      history,
      historyCount: histCount,
      current: null,
    };
  }
  return {
    ...pb,
    canvasOffline: false,
    session: (sc && sc.session) || pb.session || { daily_goal: 100, completed_count: 0 },
    dock: dockCfg,
    friendCount: sc && typeof sc.friend_count === 'number' ? sc.friend_count : (pb.friendCount ?? null),
    current,
    waitingQueue,
    friendQueue,
    history,
    historyCount: histCount,
  };
}

function lcApplyServerCards(st, cards) {
  if (!cards || typeof cards !== 'object' || Array.isArray(cards)) return;
  if (typeof cards.rev === 'number' && st.remoteRev >= 0 && cards.rev < st.remoteRev) {
    if (!cards.history_omitted && Array.isArray(cards.history) && st.serverHistoryLoadedRev < cards.rev) {
      st.serverHistory = cards.history;
      st.serverHistoryLoadedRev = cards.rev;
      st.remote = lcBuildMergedRemote(st);
    }
    return;
  }
  st.serverCards = cards;
  if (cards.dock && typeof cards.dock === 'object' && st.data) {
    st.data.dock = lcNormalizeDock(cards.dock);
  }
  if (typeof cards.rev === 'number') st.remoteRev = cards.rev;
  if (typeof cards.history_count === 'number') st.serverHistoryCount = cards.history_count;
  if (!cards.history_omitted && Array.isArray(cards.history)) {
    st.serverHistory = cards.history;
    st.serverHistoryLoadedRev = st.remoteRev;
  }
  st.remote = lcBuildMergedRemote(st);
}

function lcLocalCanvasMatchesAccount(st) {
  if (!st || st.remoteOnly || !st.winOpen) return false;
  if (!Number.isInteger(st.index) || st.loadedIndex !== st.index) return false;
  const expectKey = lcExpectedKey(st.data);
  if (!expectKey || !st.winKey) return false;
  return st.winKey === expectKey;
}

function lcIsLocalDelegated(st) {
  return Boolean(st && st.localDelegated && lcLocalCanvasMatchesAccount(st));
}

function lcExitLocalDelegated({ closeWin = false } = {}) {
  const st = S.liveCoach;
  const shouldClose = closeWin && st.winOpen && !st.remoteOnly;
  st.remoteGen += 1;
  lcStopRemotePoll();
  st.localDelegated = false;
  st.localStandby = false;
  st.remote = null;
  st.playback = null;
  st.serverCards = null;
  st.serverHistory = [];
  st.serverHistoryCount = 0;
  st.serverHistoryLoadedRev = -1;
  st.remoteRev = -1;
  st.remoteStateSeq = -1;
  st.queueFilter = '';
  st.historyLoading = false;
  if (shouldClose) {
    st.winOpen = false;
    st.winKey = '';
    window.warroomWindow?.toolControl?.('close');
  }
}

function lcShouldPollServer(st) {
  if (!st || !Number.isInteger(st.index)) return false;
  if (st.remoteOnly) return S.page === 'live_coach';
  return lcIsLocalDelegated(st);
}

function lcPushCardsToLocalCanvas(st, cards) {
  if (!lcIsLocalDelegated(st) || !cards || typeof cards !== 'object' || !window.warroomWindow?.toolCmd) return;
  window.warroomWindow.toolCmd({ type: 'sync_cards', cards });
}

function lcExtractCardsPayload(res) {
  if (res && res.cards && typeof res.cards === 'object' && !Array.isArray(res.cards)) return res.cards;
  if (res && Array.isArray(res.waiting_queue)) return res;
  return null;
}

async function lcHandleLocalCanvasRpc(rpc) {
  const st = S.liveCoach;
  const id = Number(rpc && rpc.id);
  if (!Number.isInteger(id)) return;
  const sendRes = (payload) => {
    if (window.warroomWindow?.toolCmd) {
      window.warroomWindow.toolCmd({ type: 'rpc_res', id, ...payload });
    }
  };
  if (!lcLocalCanvasMatchesAccount(st)) {
    sendRes({ ok: false, status: 404, unauthorized: true, error: '当前画布已切换账号，请重新打开' });
    return;
  }
  const reqIdx = st.index;
  const reqKey = st.winKey;
  const method = String(rpc.method || 'GET').toUpperCase();
  const rawPath = String(rpc.path || '');
  const [pathOnly, rawQuery = ''] = rawPath.split('?');
  const stillSame = () => lcLocalCanvasMatchesAccount(st) && st.index === reqIdx && st.winKey === reqKey;
  try {
    if (method === 'GET' && pathOnly === '/api/coach/cards') {
      const sp = new URLSearchParams(rawQuery);
      const wantHist = sp.get('history') !== '0';
      if (!wantHist && st.serverCards && st.remoteRev >= 0) {
        sendRes({ ok: true, status: 200, data: st.serverCards });
        return;
      }
      const res = await act('live_coach_remote_poll', {
        index: reqIdx, rev: -1, wait: 0, history: wantHist ? 1 : 0,
      }, { quiet: true });
      if (!stillSame()) return;
      if (res && res.standby) {
        st.localStandby = true;
        sendRes({
          ok: false,
          status: 403,
          data: {
            outside_window: true,
            live_window: st.data?.live_window || res?.cards?.display?.live_window || '',
            grace_minutes: st.data?.grace_minutes || 15,
            display: (res.cards && res.cards.display) || null,
          },
          error: '当前不在直播时段',
        });
        return;
      }
      const cards = lcExtractCardsPayload(res);
      if (cards) {
        lcApplyServerCards(st, cards);
        st.key = '';
        if (S.page === 'live_coach') renderLiveCoach(S.data);
      }
      sendRes({ ok: true, status: 200, data: cards || st.serverCards || {} });
      return;
    }
    if (method === 'GET' && pathOnly === '/api/coach/recommend') {
      const sp = new URLSearchParams(rawQuery);
      const payload = { index: reqIdx };
      const card = sp.get('card');
      if (card) payload.card = card;
      const top = Number(sp.get('top'));
      if ([3, 4, 5].includes(top)) payload.top = top;
      if (sp.has('wander')) payload.wander = sp.get('wander') === '1';
      const view = sp.get('view');
      if (view === 'roster' || view === 'gap') payload.view = view;
      const must = Number(sp.get('must'));
      if (Number.isInteger(must) && must > 0) payload.must = must;
      const tryTarget = sp.get('try');
      if (tryTarget) payload.try_target = tryTarget;
      const res = await act('live_coach_recommend', payload, { quiet: true });
      if (!stillSame()) return;
      if (res && res.outside_window) {
        st.localStandby = true;
        sendRes({ ok: false, status: 403, data: res, error: String(res.error || '当前不在直播时段') });
        return;
      }
      st.localStandby = false;
      sendRes({ ok: true, status: 200, data: res || {} });
      return;
    }
    if (method === 'POST' && (pathOnly === '/api/coach/queue' || pathOnly === '/api/coach/delete')) {
      const qBody = pathOnly === '/api/coach/delete'
        ? { action: 'delete_card', id: String(rpc.body?.id || ''), include_history: lcNeedHistory(st) }
        : (rpc.body && typeof rpc.body === 'object' ? { ...rpc.body } : {});
      if (lcNeedHistory(st) && qBody.include_history === undefined) qBody.include_history = true;
      const res = await act('live_coach_queue', { index: reqIdx, body: qBody }, { quiet: true });
      if (!stillSame()) return;
      const cards = lcExtractCardsPayload(res);
      if (cards) {
        if (cards.history_omitted) st.serverHistoryLoadedRev = -1;
        lcApplyServerCards(st, cards);
        st.key = '';
        if (S.page === 'live_coach') renderLiveCoach(S.data);
      }
      sendRes({ ok: true, status: 200, data: cards || res || {} });
      return;
    }
    sendRes({ ok: false, status: 400, error: '不支持的画布请求' });
  } catch (err) {
    if (!stillSame()) return;
    const msg = String(err?.message || '操作未完成，请稍后再试');
    const unauth = msg.includes('未开通') || msg.includes('不存在');
    sendRes({ ok: false, status: unauth ? 404 : 500, unauthorized: unauth, error: msg });
  }
}

function lcNeedHistory(st) {
  return Boolean(st && (st.queueTab === 'history' || String(st.queueFilter || '').trim()));
}

async function lcEnsureHistoryLoaded() {
  const st = S.liveCoach;
  if ((!st.remoteOnly && !lcIsLocalDelegated(st)) || !Number.isInteger(st.index)) return;
  if (st.serverHistoryLoadedRev === st.remoteRev && st.remoteRev >= 0) return;
  if (st.historyLoading) return;
  const reqIdx = st.index;
  const gen = st.remoteGen;
  st.historyLoading = true;
  if (S.page === 'live_coach' && String(st.queueFilter || '').trim()) lcRefreshFilteredList();
  try {
    const res = await act('live_coach_remote_poll', { index: reqIdx, rev: -1, wait: 0, history: 1 }, { quiet: true });
    if (gen !== st.remoteGen || (!st.remoteOnly && !lcIsLocalDelegated(st)) || st.index !== reqIdx || !res) return;
    st.historyLoading = false;
    if (res.cards) {
      lcApplyServerCards(st, res.cards);
      st.key = '';
      if (S.page === 'live_coach') {
        const activeEl = document.activeElement;
        if (activeEl && activeEl.id === 'lc-queue-search') {
          lcRefreshFilteredList();
        } else {
          renderLiveCoach(S.data);
        }
      }
    }
  } catch { /* ignore transient error */ } finally {
    if (gen === st.remoteGen && st.index === reqIdx && st.historyLoading) {
      st.historyLoading = false;
      if (S.page === 'live_coach' && String(st.queueFilter || '').trim()) lcRefreshFilteredList();
    }
  }
}

async function lcRunRemoteEventLoop(gen) {
  const st = S.liveCoach;
  let backoffMs = 1000;
  while (lcShouldPollServer(st) && gen === st.remoteGen && Number.isInteger(st.index)) {
    const reqIdx = st.index;
    const isLocal = lcIsLocalDelegated(st);
    const t0 = Date.now();
    const isFirst = isLocal ? (st.remoteRev < 0) : (st.remoteRev < 0 && st.remoteStateSeq < 0);
    const wantWait = isFirst ? 0 : 25;
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    st.remoteEventAbort = ctrl;
    try {
      const payload = {
        index: reqIdx,
        rev: st.remoteRev,
        wait: wantWait,
        history: lcNeedHistory(st) ? 1 : 0,
      };
      if (!isLocal) {
        payload.state_seq = st.remoteStateSeq;
        if (!isFirst) payload.online = st.remoteOnline ? 1 : 0;
      }
      const res = await act(
        'live_coach_remote_poll',
        payload,
        { quiet: true, signal: ctrl ? ctrl.signal : undefined },
      );
      if (st.remoteEventAbort === ctrl) st.remoteEventAbort = null;
      if (gen !== st.remoteGen || !lcShouldPollServer(st) || st.index !== reqIdx) break;
      if (!res || typeof res !== 'object') {
        await lcSleepInterruptible(st, 1000);
        continue;
      }
      backoffMs = 1000;
      let changed = false;
      const prevRev = st.remoteRev;
      if (typeof res.rev === 'number' && res.rev !== prevRev) {
        changed = true;
      }
      if (res.cards && typeof res.cards === 'object') {
        if (typeof res.cards.rev === 'number' && res.cards.rev !== prevRev) changed = true;
        lcApplyServerCards(st, res.cards);
        if (isLocal && changed) lcPushCardsToLocalCanvas(st, res.cards);
      }
      if (isLocal) {
        const nextStandby = Boolean(res.standby);
        if (nextStandby !== st.localStandby) {
          st.localStandby = nextStandby;
          window.warroomWindow?.toolCmd?.({
            type: 'sync_standby',
            standby: nextStandby,
            live_window: st.data?.live_window || res?.cards?.display?.live_window || '',
            grace_minutes: st.data?.grace_minutes || 15,
          });
        }
        st.remote = lcBuildMergedRemote(st);
        if (S.page === 'live_coach') renderLiveCoach(S.data);
      } else {
        const prevOnline = st.remoteOnline;
        const nextOnline = Boolean(res.online);
        if (nextOnline !== prevOnline) changed = true;
        st.remoteOnline = nextOnline;
        st.remoteAge = typeof res.age_sec === 'number' ? res.age_sec : null;
        if (typeof res.state_seq === 'number' && res.state_seq !== st.remoteStateSeq) {
          st.remoteStateSeq = res.state_seq;
          changed = true;
        }
        const pb = (res.playback && typeof res.playback === 'object')
          ? res.playback
          : (res.snapshot && typeof res.snapshot === 'object' ? res.snapshot : null);
        if (pb) {
          st.playback = pb;
          if (!st.remoteRenderer && (pb.layout === 'portrait' || pb.layout === 'classic43' || pb.layout === 'landscape')) {
            st.layout = pb.layout;
            store.set('coachLayout', pb.layout);
          }
          const tSeq = Number(pb.lastToastSeq) || 0;
          const tTxt = String(pb.lastToastText || '').trim();
          if (tSeq > st.remoteLastToastSeq) {
            if (st.remoteLastToastSeq > 0 && tTxt) toast(tTxt);
            st.remoteLastToastSeq = tSeq;
          }
        } else if (!st.remoteOnline) {
          st.playback = null;
        }
        st.remote = lcBuildMergedRemote(st);
        if (!prevOnline && st.remoteOnline) {
          toast(st.remoteRenderer ? '远程渲染画布已连接，可在本页直接遥控' : '手机纯屏画布已连接，可在本页直接遥控');
          lcClosePairModal();
        }
        lcUpdatePairModalDom();
        if (S.page === 'live_coach') renderLiveCoach(S.data);
      }
      if (lcNeedHistory(st) && st.serverHistoryLoadedRev !== st.remoteRev && st.remoteRev >= 0) {
        lcEnsureHistoryLoaded();
      }
      // Guard against tight spin in standby or if mock/legacy server replies immediately with no delta
      if (res.standby) {
        await lcSleepInterruptible(st, 8000);
        continue;
      }
      const elapsed = Date.now() - t0;
      if (!isFirst && !changed && elapsed < 250) {
        await lcSleepInterruptible(st, 600);
      }
    } catch (err) {
      if (st.remoteEventAbort === ctrl) st.remoteEventAbort = null;
      if (err?.name === 'AbortError' || gen !== st.remoteGen) break;
      const msg = String(err?.message || '');
      if (gen === st.remoteGen && (msg.includes('未开通') || msg.includes('无权限') || msg.includes('不存在'))) {
        if (st.remoteOnly) {
          lcExitRemoteOnly();
          toast(msg || '当前账号暂无法使用手机遥控');
        }
        break;
      }
      await lcSleepInterruptible(st, backoffMs);
      backoffMs = Math.min(8000, backoffMs * 2);
    }
  }
}

function lcStartRemotePoll() {
  lcStopRemotePoll();
  const st = S.liveCoach;
  if (!lcShouldPollServer(st)) return;
  const gen = st.remoteGen;
  lcRunRemoteEventLoop(gen);
}

function lcExitRemoteOnly() {
  const st = S.liveCoach;
  st.remoteGen += 1;
  st.remoteOnly = false;
  st.remoteRenderer = false;
  st.rendererBusy = false;
  st.rendererViewUrl = '';
  st.rendererSize = null;
  st.remoteOnline = false;
  st.remoteAge = null;
  st.remote = null;
  st.playback = null;
  st.serverCards = null;
  st.serverHistory = [];
  st.serverHistoryCount = 0;
  st.serverHistoryLoadedRev = -1;
  st.remoteRev = -1;
  st.remoteStateSeq = -1;
  st.remoteLastToastSeq = 0;
  st.queueFilter = '';
  st.historyLoading = false;
  st.pairCode = '';
  st.pairUrl = '';
  st.pairExpiresAt = 0;
  st.moreOpen = false;
  st.bgm = null;
  st.bgmBusy = false;
  st.notifiedKeys.clear();
  lcStopRemotePoll();
  lcClosePairModal();
  lcCloseConfirmModal();
  lcCloseNoteModal();
  lcCloseDockModal();
  lcCloseRendererModal();
  st.key = '';
  if (S.page === 'live_coach') renderLiveCoach(S.data);
}

function lcRendererUrl(d = S.data) {
  const raw = d && d.settings && typeof d.settings.live_coach_renderer === 'string'
    ? d.settings.live_coach_renderer.trim()
    : '';
  return raw;
}

function lcRendererMode() {
  const raw = store.get('coachRendererMode', '');
  if (raw === 'stream' || raw === 'window') return raw;
  if (store.get('coachRendererAutoView', null) === false) return 'stream';
  return 'window';
}

function lcSetRendererMode(mode) {
  const norm = mode === 'stream' ? 'stream' : 'window';
  store.set('coachRendererMode', norm);
  store.set('coachRendererAutoView', norm === 'window');
  return norm;
}

function lcSyncRendererModalMode(mode) {
  const norm = mode === 'stream' ? 'stream' : 'window';
  const wrap = $('lc-renderer-modal-mode');
  if (!wrap) return;
  wrap.dataset.mode = norm;
  wrap.querySelectorAll('[data-lc-modal-rmode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lcModalRmode === norm);
  });
}

function lcCloseRendererModal() {
  const modal = $('lc-renderer-modal');
  if (modal) modal.hidden = true;
  const err = $('lc-renderer-err');
  if (err) { err.hidden = true; err.textContent = ''; }
}

function lcOpenRendererModal() {
  const modal = $('lc-renderer-modal');
  const inp = $('lc-renderer-input');
  const clr = $('lc-renderer-clear');
  const err = $('lc-renderer-err');
  if (!modal || !inp) return;
  const cur = lcRendererUrl(S.data);
  inp.value = cur;
  lcSyncRendererModalMode(lcRendererMode());
  if (clr) clr.disabled = !cur;
  if (err) { err.hidden = true; err.textContent = ''; }
  modal.hidden = false;
  inp.focus({ preventScroll: true });
  inp.select();
}

async function lcSaveRendererUrl(raw) {
  const err = $('lc-renderer-err');
  const modeWrap = $('lc-renderer-modal-mode');
  if (err) { err.hidden = true; err.textContent = ''; }
  try {
    const res = await act('live_coach_renderer_set', { url: String(raw || '').trim() }, { quiet: true });
    if (S.data && S.data.settings) S.data.settings.live_coach_renderer = (res && res.url) || '';
    if (modeWrap && String(raw || '').trim()) {
      lcSetRendererMode(modeWrap.dataset.mode || lcRendererMode());
    }
    lcCloseRendererModal();
    S.liveCoach.key = '';
    if (S.page === 'live_coach') renderLiveCoach(S.data);
    toast(res && res.url ? '已保存外置局域网渲染配置' : '已清除外置局域网渲染配置');
  } catch (e) {
    if (err) { err.textContent = e?.message || '保存失败'; err.hidden = false; }
    else toast(e?.message || '保存失败', true);
  }
}

$('lc-renderer-modal-mode')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-lc-modal-rmode]');
  if (!btn) return;
  lcSyncRendererModalMode(btn.dataset.lcModalRmode);
});

$('lc-renderer-cancel')?.addEventListener('click', lcCloseRendererModal);
$('lc-renderer-modal')?.addEventListener('click', (e) => {
  if (e.target === $('lc-renderer-modal')) lcCloseRendererModal();
});
$('lc-renderer-clear')?.addEventListener('click', () => lcSaveRendererUrl(''));
$('lc-renderer-form')?.addEventListener('submit', (e) => {
  e.preventDefault();
  lcSaveRendererUrl($('lc-renderer-input')?.value || '');
});

function lcOpenRendererViewWindow(st, titleOverride = '') {
  if (!st.rendererViewUrl) {
    toast('当前远程渲染未返回播放窗地址', true);
    return;
  }
  const w = st.rendererSize?.w || 0;
  const h = st.rendererSize?.h || 0;
  const title = titleOverride || `${st.data?.name || '工作台'} · 远程画布`;
  if (window.warroomWindow?.openTool) {
    try {
      window.warroomWindow.openTool(st.rendererViewUrl, title, 'lc:lan', true, st.layout, w, h);
    } catch (err) {
      toast(`打开播放窗失败：${err?.message || err}`, true);
    }
  } else {
    window.open(st.rendererViewUrl, '_blank', 'noopener');
  }
}

async function lcFetchBgm(op = 'status') {
  const st = S.liveCoach;
  if (!st.remoteRenderer) return;
  const isCtrl = op !== 'status';
  if (isCtrl && st.bgmBusy) return;
  if (isCtrl) {
    st.bgmBusy = true;
    st.key = '';
    if (S.page === 'live_coach') renderLiveCoach(S.data);
  }
  try {
    const res = await act('live_coach_bgm', { op }, { quiet: !isCtrl });
    if (st.remoteRenderer && res && typeof res === 'object') {
      st.bgm = res.available ? {
        available: true,
        playing: Boolean(res.playing),
        paused: Boolean(res.paused),
        title: String(res.title || ''),
        count: Number(res.count) || 0,
      } : null;
    }
  } catch { /* act handles toast on explicit action */ } finally {
    if (isCtrl) st.bgmBusy = false;
    st.key = '';
    if (S.page === 'live_coach') renderLiveCoach(S.data);
  }
}

async function lcStartRemoteRenderer(index, layoutOverride = null, { keepExisting = false } = {}) {
  const st = S.liveCoach;
  if (st.rendererBusy || st.opening) return;
  const targetIdx = Number.isInteger(index) ? index : st.index;
  if (!Number.isInteger(targetIdx)) return;
  const chosenLayout = normalizeCoachLayout(layoutOverride || st.layout);
  const startGen = (st.rendererGen = (st.rendererGen || 0) + 1);
  const startRemoteGen = st.remoteGen;
  st.rendererBusy = true;
  st.key = '';
  if (S.page === 'live_coach') renderLiveCoach(S.data);
  try {
    const body = { index: targetIdx, layout: chosenLayout };
    const res = await act('live_coach_renderer_start', body);
    if (startGen !== st.rendererGen || startRemoteGen !== st.remoteGen || st.index !== targetIdx) return;
    const effLayout = normalizeCoachLayout(res?.layout || chosenLayout);
    st.layout = effLayout;
    store.set('coachLayout', effLayout);
    st.rendererViewUrl = typeof res?.view_url === 'string' ? res.view_url : '';
    st.rendererSize = (res?.width > 0 && res?.height > 0) ? { w: res.width, h: res.height } : null;
    if (!keepExisting || !st.remoteOnly) {
      st.remoteGen += 1;
      st.remoteOnly = true;
      st.remoteRenderer = true;
      st.remoteOnline = false;
      st.remoteAge = null;
      st.remote = null;
      st.playback = null;
      st.serverCards = null;
      st.serverHistory = [];
      st.serverHistoryCount = 0;
      st.serverHistoryLoadedRev = -1;
      st.remoteRev = -1;
      st.remoteStateSeq = -1;
      st.remoteLastToastSeq = 0;
      st.pairCode = '';
      st.pairUrl = '';
      st.pairExpiresAt = 0;
      lcStartRemotePoll();
    } else {
      st.remoteRenderer = true;
      st.remoteOnline = false;
    }
    const mode = lcRendererMode();
    if (mode === 'window' && st.rendererViewUrl && window.warroomWindow?.openTool) {
      lcOpenRendererViewWindow(st, `${res?.title || '工作台'} · 远程画布`);
    } else if (st.winOpen) {
      window.warroomWindow?.toolControl?.('close');
    }
    const sizeText = st.rendererSize ? `${st.rendererSize.w}×${st.rendererSize.h}` : coachLayoutLabel(effLayout);
    toast(st.rendererViewUrl
      ? (mode === 'window'
        ? `远程渲染已启动（${sizeText}，本地窗口），已自动连接画布`
        : `远程渲染已启动（${sizeText}，流模式），未打开本机预览窗`)
      : `远程渲染已启动（${sizeText}），无播放窗模式`);
    lcFetchBgm('status');
  } catch { /* act shows toast */ } finally {
    if (startGen === st.rendererGen) st.rendererBusy = false;
    st.key = '';
    if (S.page === 'live_coach') renderLiveCoach(S.data);
  }
}

async function lcStopRemoteRenderer(index) {
  const st = S.liveCoach;
  if (st.rendererBusy) return;
  const targetIdx = Number.isInteger(index) ? index : st.index;
  st.rendererGen = (st.rendererGen || 0) + 1;
  st.rendererBusy = true;
  st.key = '';
  if (S.page === 'live_coach') renderLiveCoach(S.data);
  let stopOk = true;
  try {
    if (st.winOpen && st.winKey === 'lc:lan') {
      window.warroomWindow?.toolControl?.('close');
    }
    if (Number.isInteger(targetIdx)) {
      await act('live_coach_renderer_stop', { index: targetIdx }, { quiet: true }).catch(() => { stopOk = false; });
    }
    toast(stopOk
      ? '已停止远程渲染并退出遥控'
      : '已退出遥控，但未能联系远程渲染主机，请确认远端已停止', !stopOk);
  } finally {
    st.rendererBusy = false;
    lcExitRemoteOnly();
  }
}

$('lc-pair-close')?.addEventListener('click', lcClosePairModal);
$('lc-pair-modal')?.addEventListener('click', (e) => {
  if (e.target === $('lc-pair-modal')) lcClosePairModal();
});
$('lc-pair-refresh')?.addEventListener('click', () => lcRefreshPairCode(S.liveCoach.index));
$('lc-pair-copy')?.addEventListener('click', async () => {
  const url = S.liveCoach.pairUrl || '';
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    toast('已复制手机访问网址');
  } catch {
    toast(url);
  }
});

function lcDirectQueuePayload(cmd, st) {
  if (!cmd || typeof cmd !== 'object') return null;
  const t = cmd.type;
  const wantHist = lcNeedHistory(st);
  const withHist = (obj) => (wantHist ? { ...obj, include_history: true } : obj);
  if (t === 'set_note') {
    const out = { action: 'set_note', note: String(cmd.note || '') };
    if (cmd.id) out.id = String(cmd.id);
    if (cmd.char_id) out.char_id = String(cmd.char_id);
    return withHist(out);
  }
  if (t === 'promote_card' && cmd.id) return withHist({ action: 'promote_card', id: String(cmd.id) });
  if (t === 'skip_card' && cmd.id) return withHist({ action: 'skip_card', id: String(cmd.id) });
  if (t === 'requeue_card' && cmd.id) return withHist({ action: 'requeue_card', id: String(cmd.id) });
  if (t === 'complete_card' && cmd.id) return withHist({ action: 'complete', id: String(cmd.id) });
  if (t === 'remove_friend' && cmd.char_id) return withHist({ action: 'remove_friend', char_id: String(cmd.char_id) });
  if (t === 'delete_card' && cmd.id) return withHist({ action: 'delete_card', id: String(cmd.id) });
  if (t === 'clear_all') return withHist({ action: 'delete_card', id: 'all' });
  if (t === 'reset_session') return withHist({ action: 'reset_session', clear_queues: true, clear_history: false });
  if (t === 'goal_delta') {
    const curGoal = Number(st.remote?.session?.daily_goal || st.data?.daily_goal) || 100;
    const minG = Number(st.data?.min_goal) || (st.data?.official ? 10 : 20);
    const maxG = Number(st.data?.max_goal) || (st.data?.official ? 300 : 100);
    const nextGoal = Math.max(minG, Math.min(maxG, curGoal + (Number(cmd.delta) || 0)));
    return { action: 'set_goal', goal: nextGoal };
  }
  return null;
}

function lcSendCmd(cmd) {
  const st = S.liveCoach;
  if (st.remoteOnly && st.remoteRenderer && cmd && (cmd.type === 'toggle_layout' || cmd.type === 'set_layout')) {
    const order = ['landscape', 'classic43', 'portrait'];
    const cur = normalizeCoachLayout(st.layout);
    const next = cmd.type === 'set_layout'
      ? normalizeCoachLayout(cmd.layout)
      : order[(order.indexOf(cur) + 1) % order.length];
    lcStartRemoteRenderer(st.index, next, { keepExisting: true });
    return;
  }
  const useUnifiedQueue = st.remoteOnly || lcIsLocalDelegated(st);
  if (useUnifiedQueue) {
    if (!Number.isInteger(st.index)) return;
    const qBody = lcDirectQueuePayload(cmd, st);
    if (qBody) {
      // Unified control plane: queue mutations ALWAYS go directly to api.nzery.dev/v1/client/live-coach/queue
      // across local WebView2, Ubuntu stream mode, and mobile mode.
      act('live_coach_queue', { index: st.index, body: qBody })
        .then((res) => {
          const cards = lcExtractCardsPayload(res);
          if (cards) {
            const prevRev = st.remoteRev;
            if (cards.history_omitted) st.serverHistoryLoadedRev = -1;
            lcApplyServerCards(st, cards);
            if (!(typeof cards.rev === 'number' && prevRev >= 0 && cards.rev <= prevRev)) {
              lcPushCardsToLocalCanvas(st, cards);
            }
            st.key = '';
            if (S.page === 'live_coach') renderLiveCoach(S.data);
            if (lcNeedHistory(st) && st.serverHistoryLoadedRev !== st.remoteRev) {
              lcEnsureHistoryLoaded();
            }
          }
        })
        .catch(() => {});
      return;
    }
    if (st.remoteOnly) {
      act('live_coach_remote_cmd', { index: st.index, cmd }, { quiet: true }).catch(() => {});
      return;
    }
  }
  if (!window.warroomWindow?.toolCmd) return;
  window.warroomWindow.toolCmd(cmd);
}

function lcOpenConfirmModal(cmd) {
  const modal = $('lc-confirm-modal');
  const title = $('lc-confirm-title');
  const desc = $('lc-confirm-desc');
  const okBtn = $('lc-confirm-ok');
  if (!modal || !title || !desc || !okBtn) return;
  S.liveCoach.pendingModalCmd = cmd;
  if (cmd === 'clear_all') {
    title.textContent = '确认清空全部记录？';
    desc.textContent = '将清空当前待配队列与今日全部历史配将记录，操作不可撤销。请确认不再需要回看补截后再继续。';
    desc.className = 'modal-warn is-danger';
    okBtn.textContent = '确认清空';
    okBtn.className = 'btn danger small';
  } else if (cmd === 'qs_reset') {
    title.textContent = '确认重置手机查询链接？';
    desc.textContent = '将生成一条新的只读查询链接，旧链接会立即失效，已发到手机或群里的旧网址需要重新复制。';
    desc.className = 'modal-warn';
    okBtn.textContent = '确认重置';
    okBtn.className = 'btn primary small';
  } else if (cmd === 'qs_revoke') {
    title.textContent = '确认停用手机查询链接？';
    desc.textContent = '停用后当前链接会立即失效，需要时可随时重新生成新链接。';
    desc.className = 'modal-warn is-danger';
    okBtn.textContent = '确认停用';
    okBtn.className = 'btn danger small';
  } else {
    title.textContent = '确认开启新场次？';
    desc.textContent = '本场进度将归零并清空当前排队队列（今日已完成历史记录会保留），适合新一场开播前使用。';
    desc.className = 'modal-warn';
    okBtn.textContent = '确认开启新场次';
    okBtn.className = 'btn primary small';
  }
  modal.hidden = false;
  $('lc-confirm-cancel')?.focus();
}

function lcCloseConfirmModal() {
  const modal = $('lc-confirm-modal');
  if (modal) modal.hidden = true;
  S.liveCoach.pendingModalCmd = '';
}

$('lc-confirm-cancel')?.addEventListener('click', lcCloseConfirmModal);
$('lc-confirm-modal')?.addEventListener('click', (e) => {
  if (e.target === $('lc-confirm-modal')) lcCloseConfirmModal();
});
$('lc-confirm-ok')?.addEventListener('click', () => {
  const cmd = S.liveCoach.pendingModalCmd;
  lcCloseConfirmModal();
  if (cmd === 'clear_all') lcSendCmd({ type: 'clear_all' });
  else if (cmd === 'reset_session') lcSendCmd({ type: 'reset_session' });
  else if (cmd === 'qs_reset') runQueryShareAction('reset');
  else if (cmd === 'qs_revoke') runQueryShareAction('revoke');
});

$('qs-modal-close')?.addEventListener('click', closeQueryShareModal);
$('query-share-modal')?.addEventListener('click', (e) => {
  if (e.target === $('query-share-modal')) { closeQueryShareModal(); return; }
  const copy = e.target.closest('[data-qs-copy]');
  const retry = e.target.closest('[data-qs-retry]');
  const actBtn = e.target.closest('[data-qs-action]');
  if (copy) { copyQueryShareUrl(); return; }
  if (retry) {
    const c = personalRoleChoice();
    if (c) loadQueryShare(c, { force: true, quiet: true });
    return;
  }
  if (actBtn) {
    const op = actBtn.dataset.qsAction;
    if (op === 'ensure') runQueryShareAction('ensure');
    else if (op === 'reset' || op === 'revoke') lcOpenConfirmModal(`qs_${op}`);
  }
});

function lcOpenNoteModal({ id = '', charId = '', name = '', note = '' } = {}) {
  const modal = $('lc-note-modal');
  const targetEl = $('lc-note-target');
  const inp = $('lc-note-input');
  const clearBtn = $('lc-note-clear');
  if (!modal || !inp) return;
  const cleanId = String(id || '').trim();
  const cleanChar = String(charId || '').trim();
  if (!cleanId && !cleanChar) return;
  const curNote = String(note || '').trim();
  S.liveCoach.noteTarget = { id: cleanId, charId: cleanChar, name: String(name || '').trim() };
  if (targetEl) {
    targetEl.textContent = S.liveCoach.noteTarget.name
      ? `观众：${S.liveCoach.noteTarget.name}${curNote ? `（当前备注：${curNote}）` : '（尚未备注抖音昵称）'}`
      : '输入或修改该观众的抖音昵称';
  }
  inp.value = curNote;
  if (clearBtn) clearBtn.disabled = !curNote;
  S.liveCoach.composing = false;
  modal.hidden = false;
  inp.focus({ preventScroll: true });
  inp.select();
}

function lcCloseNoteModal() {
  const modal = $('lc-note-modal');
  const inp = $('lc-note-input');
  if (inp && document.activeElement === inp) inp.blur();
  if (modal) modal.hidden = true;
  S.liveCoach.noteTarget = null;
  S.liveCoach.composing = false;
  if (S.page === 'live_coach' && S.liveCoach.deferredRender && !S.liveCoach.pointerDown) {
    S.liveCoach.key = '';
    renderLiveCoach(S.data);
  }
}

function lcApplyLocalNote({ id = '', charId = '', note = '' }) {
  const r = S.liveCoach.remote;
  if (!r || typeof r !== 'object') return;
  const hit = (item) => Boolean(
    item && ((id && String(item.id || '') === id) || (charId && String(item.char_id || '') === charId))
  );
  if (hit(r.current)) r.current = { ...r.current, douyin: note };
  if (Array.isArray(r.waitingQueue)) {
    r.waitingQueue = r.waitingQueue.map((item) => (hit(item) ? { ...item, douyin: note } : item));
  }
  if (Array.isArray(r.friendQueue)) {
    r.friendQueue = r.friendQueue.map((item) => (hit(item) ? { ...item, douyin: note } : item));
  }
  if (Array.isArray(r.history)) {
    r.history = r.history.map((item) => (hit(item) ? { ...item, douyin: note } : item));
  }
}

function lcCommitNoteModal(rawValue) {
  const target = S.liveCoach.noteTarget;
  if (!target) return;
  const clean = String(rawValue ?? '').trim().slice(0, 32);
  lcCloseNoteModal();
  lcApplyLocalNote({ id: target.id, charId: target.charId, note: clean });
  lcSendCmd({ type: 'set_note', id: target.id, char_id: target.charId, note: clean });
  S.liveCoach.key = '';
  if (S.page === 'live_coach') {
    const activeEl = document.activeElement;
    if (activeEl && activeEl.id === 'lc-queue-search') {
      lcRefreshFilteredList();
    } else {
      renderLiveCoach(S.data);
    }
  }
}

$('lc-note-cancel')?.addEventListener('click', lcCloseNoteModal);
$('lc-note-modal')?.addEventListener('click', (e) => {
  if (e.target === $('lc-note-modal')) lcCloseNoteModal();
});
$('lc-note-clear')?.addEventListener('click', () => lcCommitNoteModal(''));
$('lc-note-input')?.addEventListener('compositionstart', () => { S.liveCoach.composing = true; });
$('lc-note-input')?.addEventListener('compositionend', () => { S.liveCoach.composing = false; });
$('lc-note-input')?.addEventListener('keydown', (e) => {
  if ((e.isComposing || e.keyCode === 229) && e.key === 'Enter') {
    e.preventDefault();
  }
});
$('lc-note-form')?.addEventListener('submit', (e) => {
  e.preventDefault();
  if (S.liveCoach.composing) return;
  lcCommitNoteModal($('lc-note-input')?.value || '');
});

function lcSetDockThemeUi(theme) {
  const val = LC_DOCK_THEMES.has(theme) ? theme : 'gold';
  S.liveCoach.dockTheme = val;
  document.querySelectorAll('#lc-dock-theme-group [data-dock-theme]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.dockTheme === val);
  });
}

function lcFillDockForm(cfg) {
  const d = lcNormalizeDock(cfg);
  if ($('lc-dock-title')) $('lc-dock-title').value = d.title;
  if ($('lc-dock-tags')) $('lc-dock-tags').value = d.tags.join(', ');
  if ($('lc-dock-notice')) $('lc-dock-notice').value = d.notice;
  for (let i = 0; i < 3; i += 1) {
    const el = $(`lc-dock-step-${i}`);
    if (el) el.value = d.steps[i] || LC_DOCK_DEFAULT_STEPS[i];
  }
  lcSetDockThemeUi(d.theme);
}

function lcReadDockFormFields() {
  return {
    title: String($('lc-dock-title')?.value || '').trim().slice(0, 24) || '率土大数据配主五',
    tags: lcParseDockTags($('lc-dock-tags')?.value || ''),
    theme: LC_DOCK_THEMES.has(S.liveCoach.dockTheme) ? S.liveCoach.dockTheme : 'gold',
    notice: String($('lc-dock-notice')?.value || '').trim().slice(0, 48),
    steps: [0, 1, 2].map((i) => String($(`lc-dock-step-${i}`)?.value || '').trim().slice(0, 16) || LC_DOCK_DEFAULT_STEPS[i]),
  };
}

function lcRenderDockPresetsUi() {
  const box = $('lc-dock-presets');
  const tplBox = $('lc-dock-tpls');
  const presets = Array.isArray(S.liveCoach.dockDraftPresets) ? S.liveCoach.dockDraftPresets : [];
  if (box) {
    if (!presets.length) {
      box.innerHTML = '<span class="muted lc-dock-empty-p">暂无自定义预设，调好下方文案后可点右上角「存为预设」</span>';
    } else {
      box.innerHTML = presets.map((p) => `
        <span class="lc-dock-preset-chip is-${esc(p.theme || 'gold')}">
          <button type="button" class="lc-dock-preset-apply" data-dock-preset-apply="${esc(p.id)}" title="点击立即应用并同步到直播画布">${esc(p.name)}</button>
          <button type="button" class="lc-dock-preset-del" data-dock-preset-del="${esc(p.id)}" title="删除该预设" aria-label="删除预设">×</button>
        </span>
      `).join('');
    }
  }
  if (tplBox) {
    tplBox.innerHTML = LC_DOCK_TEMPLATES.map((t) => `
      <button type="button" class="btn ghost small lc-dock-tpl-btn" data-dock-tpl="${esc(t.key)}">${esc(t.label)}</button>
    `).join('');
  }
}

function lcOpenDockModal() {
  const modal = $('lc-dock-modal');
  const errEl = $('lc-dock-err');
  if (!modal) return;
  const cur = lcCurrentDock(S.liveCoach);
  S.liveCoach.dockDraftPresets = cur.presets.map((p) => ({ ...p, tags: [...p.tags], steps: [...p.steps] }));
  lcFillDockForm(cur);
  lcRenderDockPresetsUi();
  if (errEl) { errEl.textContent = ''; errEl.hidden = true; }
  S.liveCoach.composing = false;
  modal.hidden = false;
  $('lc-dock-title')?.focus({ preventScroll: true });
}

function lcCloseDockModal() {
  const modal = $('lc-dock-modal');
  if (modal) modal.hidden = true;
  S.liveCoach.dockDraftPresets = null;
  S.liveCoach.composing = false;
  if (S.page === 'live_coach' && S.liveCoach.deferredRender && !S.liveCoach.pointerDown) {
    S.liveCoach.key = '';
    renderLiveCoach(S.data);
  }
}

async function lcSaveDock(dockPayload, { toastMsg = '已更新 4:3 底部看板', closeModal = false } = {}) {
  const st = S.liveCoach;
  const picked = liveCoachChoice(S.data);
  const idx = Number.isInteger(st.index) ? st.index : picked?.index;
  if (!Number.isInteger(idx) || st.dockSaving) return false;
  const errEl = $('lc-dock-err');
  const submitBtn = $('lc-dock-submit');
  st.dockSaving = true;
  if (submitBtn) submitBtn.disabled = true;
  if (errEl) { errEl.textContent = ''; errEl.hidden = true; }
  try {
    const res = await act('live_coach_queue', {
      index: idx,
      body: { action: 'set_dock', dock: dockPayload },
    }, { quiet: true });
    const cards = res && res.cards && typeof res.cards === 'object' && !Array.isArray(res.cards)
      ? res.cards
      : (res && Array.isArray(res.waiting_queue) ? res : null);
    const savedDock = lcNormalizeDock((cards && cards.dock) || dockPayload);
    if (st.data) st.data.dock = savedDock;
    const prevDockRev = st.remoteRev;
    if ((st.remoteOnly || st.localDelegated) && cards) {
      if (cards.history_omitted) st.serverHistoryLoadedRev = -1;
      lcApplyServerCards(st, cards);
    } else if (st.remote) {
      st.remote = { ...st.remote, dock: savedDock };
    }
    if (st.winOpen && !st.remoteOnly && window.warroomWindow?.toolCmd) {
      if (st.localDelegated && cards) {
        if (!(typeof cards.rev === 'number' && prevDockRev >= 0 && cards.rev <= prevDockRev)) {
          lcPushCardsToLocalCanvas(st, cards);
        }
      } else {
        window.warroomWindow.toolCmd({ type: 'sync_dock', dock: savedDock });
      }
    }
    if (closeModal) lcCloseDockModal();
    st.key = '';
    if (S.page === 'live_coach') renderLiveCoach(S.data);
    if (toastMsg) toast(toastMsg);
    return savedDock;
  } catch (err) {
    const msg = String(err?.message || '保存失败，请稍后再试');
    if (errEl && $('lc-dock-modal') && !$('lc-dock-modal').hidden) {
      errEl.textContent = msg;
      errEl.hidden = false;
    } else {
      toast(msg);
    }
    return null;
  } finally {
    st.dockSaving = false;
    if (submitBtn) submitBtn.disabled = false;
  }
}

$('lc-dock-cancel')?.addEventListener('click', lcCloseDockModal);
$('lc-dock-modal')?.addEventListener('click', async (e) => {
  if (e.target === $('lc-dock-modal')) {
    lcCloseDockModal();
    return;
  }
  const themeBtn = e.target.closest('[data-dock-theme]');
  if (themeBtn) {
    lcSetDockThemeUi(themeBtn.dataset.dockTheme || 'gold');
    return;
  }
  const tplBtn = e.target.closest('[data-dock-tpl]');
  if (tplBtn) {
    const tpl = LC_DOCK_TEMPLATES.find((x) => x.key === tplBtn.dataset.dockTpl);
    if (tpl) lcFillDockForm(tpl);
    return;
  }
  const applyBtn = e.target.closest('[data-dock-preset-apply]');
  if (applyBtn) {
    if (S.liveCoach.dockSaving) return;
    const pid = applyBtn.dataset.dockPresetApply;
    const presets = Array.isArray(S.liveCoach.dockDraftPresets) ? S.liveCoach.dockDraftPresets : [];
    const hit = presets.find((x) => x.id === pid);
    if (hit) {
      const saved = await lcSaveDock({
        title: hit.title,
        tags: hit.tags,
        theme: hit.theme,
        notice: hit.notice,
        steps: hit.steps,
        presets,
      }, { toastMsg: `已切至底栏预设「${hit.name}」`, closeModal: true });
      if (saved && $('lc-dock-modal') && !$('lc-dock-modal').hidden) {
        lcFillDockForm(saved);
      }
    }
    return;
  }
  const delBtn = e.target.closest('[data-dock-preset-del]');
  if (delBtn) {
    if (S.liveCoach.dockSaving) return;
    const pid = delBtn.dataset.dockPresetDel;
    const prev = Array.isArray(S.liveCoach.dockDraftPresets) ? S.liveCoach.dockDraftPresets : [];
    const nextPresets = prev.filter((x) => x.id !== pid);
    // Only send { presets } so unsaved form edits are never pushed live as a side effect of deleting a preset.
    const saved = await lcSaveDock({ presets: nextPresets }, { toastMsg: '已删除底栏预设', closeModal: false });
    if (saved) {
      S.liveCoach.dockDraftPresets = saved.presets.map((p) => ({ ...p, tags: [...p.tags], steps: [...p.steps] }));
      lcRenderDockPresetsUi();
    }
  }
});
$('lc-dock-save-preset')?.addEventListener('click', async () => {
  if (S.liveCoach.dockSaving) return;
  const fields = lcReadDockFormFields();
  const prev = Array.isArray(S.liveCoach.dockDraftPresets) ? [...S.liveCoach.dockDraftPresets] : [];
  if (prev.length >= 6) {
    const errEl = $('lc-dock-err');
    if (errEl) {
      errEl.textContent = '最多保存 6 个快捷预设，请先删除旧预设再新增。';
      errEl.hidden = false;
    }
    return;
  }
  const pid = `p_${Date.now().toString(36)}`;
  const pName = fields.title.slice(0, 16) || `预设${prev.length + 1}`;
  const nextPresets = [...prev, { id: pid, name: pName, ...fields }];
  const saved = await lcSaveDock({ ...fields, presets: nextPresets }, { toastMsg: `已保存并同步预设「${pName}」`, closeModal: false });
  if (saved) {
    S.liveCoach.dockDraftPresets = saved.presets.map((p) => ({ ...p, tags: [...p.tags], steps: [...p.steps] }));
    lcRenderDockPresetsUi();
  }
});
$('lc-dock-reset')?.addEventListener('click', async () => {
  if (S.liveCoach.dockSaving) return;
  const presets = Array.isArray(S.liveCoach.dockDraftPresets) ? S.liveCoach.dockDraftPresets : lcCurrentDock(S.liveCoach).presets;
  const saved = await lcSaveDock({ reset: true, presets }, { toastMsg: '4:3 底栏已恢复默认文案', closeModal: false });
  if (saved) {
    S.liveCoach.dockDraftPresets = saved.presets.map((p) => ({ ...p, tags: [...p.tags], steps: [...p.steps] }));
    lcFillDockForm(saved);
    lcRenderDockPresetsUi();
  }
});
$('lc-dock-form')?.addEventListener('compositionstart', () => { S.liveCoach.composing = true; });
$('lc-dock-form')?.addEventListener('compositionend', () => { S.liveCoach.composing = false; });
$('lc-dock-form')?.addEventListener('keydown', (e) => {
  if ((e.isComposing || e.keyCode === 229) && e.key === 'Enter') {
    e.preventDefault();
  }
});
$('lc-dock-form')?.addEventListener('submit', (e) => {
  e.preventDefault();
  if (S.liveCoach.composing || S.liveCoach.dockSaving) return;
  const fields = lcReadDockFormFields();
  const presets = Array.isArray(S.liveCoach.dockDraftPresets) ? S.liveCoach.dockDraftPresets : lcCurrentDock(S.liveCoach).presets;
  lcSaveDock({ ...fields, presets }, { toastMsg: '已同步至 4:3 直播底栏', closeModal: true });
});

function lcExpectedKey(info) {
  if (!info) return '';
  if (info.official) return 'lc:official';
  return info.streamer_id ? `lc:${info.streamer_id}` : '';
}

if (!MINI && window.warroomWindow) {
  window.warroomWindow.onToolWindow?.((status) => {
    if (!status || typeof status !== 'object') return;
    const st = S.liveCoach;
    const prevKey = st.winKey;
    st.winOpen = Boolean(status.open);
    st.winFull = Boolean(status.fullscreen);
    st.winKey = String(status.key || '');
    if (Number.isInteger(status.displays) && status.displays > 0) st.displays = status.displays;
    if (!st.remoteOnly && (!st.winOpen || (prevKey && st.winKey && st.winKey !== prevKey))) {
      if (!st.winOpen) {
        lcExitLocalDelegated({ closeWin: false });
      }
      lcCloseConfirmModal();
      lcCloseNoteModal();
      lcCloseDockModal();
    } else if (lcIsLocalDelegated(st) && !st.remoteEventAbort && !st.remoteSleepResolve) {
      st.remoteGen += 1;
      lcStartRemotePoll();
    }
    st.key = '';
    if (S.page === 'live_coach') renderLiveCoach(S.data);
  });
  window.warroomWindow.onToolState?.((snapshot) => {
    if (!snapshot || typeof snapshot !== 'object') return;
    if (snapshot.__rpc === true) {
      lcHandleLocalCanvasRpc(snapshot);
      return;
    }
    const st = S.liveCoach;
    if (st.remoteOnly) return;
    st.winOpen = true;
    if (snapshot.delegated || snapshot.slim) {
      if (!lcLocalCanvasMatchesAccount(st)) return;
      const wasDelegated = st.localDelegated;
      st.localDelegated = true;
      st.playback = snapshot;
      st.remote = lcBuildMergedRemote(st);
      if (!wasDelegated || (!st.remoteEventAbort && !st.remoteSleepResolve)) {
        st.remoteGen += 1;
        lcStartRemotePoll();
      }
    } else {
      st.localDelegated = false;
      st.remote = snapshot;
    }
    if (snapshot.unauthorized || snapshot.standby) {
      lcCloseConfirmModal();
      lcCloseNoteModal();
      lcCloseDockModal();
    }
    if (snapshot.dock && typeof snapshot.dock === 'object' && st.data) {
      st.data.dock = lcNormalizeDock(snapshot.dock);
    }
    if (snapshot.layout === 'portrait' || snapshot.layout === 'classic43' || snapshot.layout === 'landscape') {
      st.layout = snapshot.layout;
      store.set('coachLayout', snapshot.layout);
    }
    if (S.page === 'live_coach') renderLiveCoach(S.data);
  });
  window.warroomWindow.onToolToast?.((msg) => {
    if (typeof msg === 'string' && msg.trim()) toast(msg.trim());
  });
}

function lcRenderBookingInner(info, startOptions, durOptions, slotsHtml, ev, editLocked, st) {
  if (info && info.official) {
    return `
      <p class="lc-foot-note">当前账号默认全天不限时开放，无需自助预约时段。</p>
      ${(info.slots || []).length ? `<p class="lc-section-label">当前已排期时段（仅供参考）</p><div class="lc-slots">${slotsHtml}</div>` : ''}
    `;
  }
  return `
    <p class="lc-section-label">当前已占用时段（不可重叠，整点可无缝衔接）</p>
    <div class="lc-slots">${slotsHtml}</div>
    <p class="lc-section-label">自助设置我的直播时段</p>
    <div class="lc-book-bar">
      <label class="lc-field">
        <span>开播时间</span>
        <select id="lc-start-select"${editLocked ? ' disabled' : ''}>${startOptions.join('')}</select>
      </label>
      <label class="lc-field">
        <span>直播时长</span>
        <select id="lc-dur-select"${editLocked ? ' disabled' : ''}>${durOptions.join('')}</select>
      </label>
      <div class="lc-field">
        <span>预计时段</span>
        <div class="lc-preview" id="lc-preview">${esc(ev.range)}</div>
      </div>
      <button type="button" class="btn primary" id="lc-save-btn"${st.saving || !ev.canSave ? ' disabled' : ''}>${st.saving ? '保存中…' : '保存时段'}</button>
    </div>
    <div class="banner lc-msg ${ev.kind || 'info'}" id="lc-msg"${ev.text ? '' : ' hidden'}>
      <i>${icon('info')}</i>
      <div class="text">${esc(ev.text)}</div>
    </div>
    <p class="lc-foot-note">系统自动在开播前 15 分钟与下播后 15 分钟宽限；每 24 小时可自助修改 1 次，如需临时紧急调整请联系管理员。</p>
  `;
}

function lcNoteBtnHtml({ id = '', charId = '', name = '', note = '', cls = '' }) {
  const hasNote = Boolean(note);
  return `<button type="button" class="btn ghost${hasNote ? '' : ' lc-note-missing'}${cls ? ` ${cls}` : ''}" data-lc-note-edit="1" data-lc-note-id="${esc(id || '')}" data-lc-note-char="${esc(charId || '')}" data-lc-note-name="${esc(name || '')}" data-lc-note-val="${esc(note || '')}">${hasNote ? '改备注' : '补备注'}</button>`;
}

const LC_SWEET_SPOT_SEC = 300;

function lcPaceStepSec(queueLen, autoMode, cutoffActive = false) {
  if (!autoMode) return 120;
  if (cutoffActive) return 46;
  if (queueLen >= 8) return 46;
  if (queueLen >= 4) return 68;
  return 90;
}

function lcComputeQueueEtaMinutes(item, waitList, autoMode = false, { pendingEntry = false, cutoffActive = false, nowSec = Date.now() / 1000 } = {}) {
  const list = Array.isArray(waitList) ? waitList : [];
  if (pendingEntry) {
    const step = lcPaceStepSec(list.length + 1, autoMode, cutoffActive);
    const queueSec = list.length * step;
    const effSec = (!cutoffActive && autoMode) ? Math.max(LC_SWEET_SPOT_SEC, queueSec) : Math.max(60, queueSec);
    return Math.max(cutoffActive ? 1 : (autoMode ? 5 : 1), Math.round(effSec / 60));
  }
  const rawRank = Number(item.rank) || (list.findIndex((x) => x && x.id === item.id) + 1) || 1;
  const ahead = Math.max(0, rawRank - 1);
  const step = lcPaceStepSec(list.length, autoMode, cutoffActive);
  const queueSec = ahead * step;
  const entered = Number(item.first_opened_at || item.opened_at) || 0;
  const sweetRem = (!cutoffActive && autoMode && entered > 0)
    ? Math.max(0, Math.min(LC_SWEET_SPOT_SEC, (entered + LC_SWEET_SPOT_SEC) - nowSec))
    : 0;
  const effSec = Math.max(queueSec, sweetRem);
  if (effSec < 45) return 0;
  return Math.max(1, Math.round(effSec / 60));
}

function lcBuildQueueReplyText(item, waitList, autoMode = false, { pendingEntry = false, cutoffActive = false } = {}) {
  if (!item || typeof item !== 'object') return '';
  const list = Array.isArray(waitList) ? waitList : [];
  const hasNote = Boolean(String(item.douyin || '').trim());
  if (pendingEntry) {
    const matched = item.char_id
      ? list.find((x) => x && x.char_id && String(x.char_id) === String(item.char_id))
      : null;
    if (matched) return lcBuildQueueReplyText(matched, list, autoMode, { pendingEntry: false, cutoffActive });
    if (item.stage === 'accepted') {
      return hasNote
        ? '好友已通过，请尽快发送配将请求给我，收到后就帮你录入排队。'
        : '好友已通过，请先回复你的抖音昵称，并把配将请求发给我，收到后就帮你录入排队。';
    }
    const etaMin = lcComputeQueueEtaMinutes(item, list, autoMode, { pendingEntry: true, cutoffActive });
    if (!hasNote) {
      return `配将请求已收到，请直接回复你的抖音昵称，备注好后立刻排进直播间队列，预计约 ${etaMin} 分钟播放，请到抖音直播间等待截屏保存避免错过。好友位有限，删除好友是正常流程，不影响排队。`;
    }
    if (list.length === 0 && (!autoMode || cutoffActive)) {
      return '卡池信息已录入，直播间马上播放你的配将结果，请到抖音直播间等待截屏保存避免错过。好友位有限，删除好友是正常流程，不影响排队。';
    }
    return `卡池信息已录入，直播间预计约 ${etaMin} 分钟播放你的配将结果，请到抖音直播间等待截屏保存避免错过。好友位有限，删除好友是正常流程，不影响排队。`;
  }
  if (item.active) {
    return '卡池信息已录入，直播间正在播放你的配将结果，快去抖音直播间截屏保存吧。好友位有限，删除好友是正常流程，不影响查看。';
  }
  const etaMin = lcComputeQueueEtaMinutes(item, list, autoMode, { pendingEntry: false, cutoffActive });
  if (!hasNote) {
    const waitPart = etaMin > 0 ? `预计约 ${etaMin} 分钟播放` : '即将播放';
    return `配将请求已收到，请直接回复你的抖音昵称，备注好后立刻排进直播间队列，${waitPart}，请到抖音直播间等待截屏保存避免错过。好友位有限，删除好友是正常流程，不影响排队。`;
  }
  if (etaMin <= 0) {
    return '卡池信息已录入，直播间马上播放你的配将结果，请到抖音直播间等待截屏保存避免错过。好友位有限，删除好友是正常流程，不影响排队。';
  }
  return `卡池信息已录入，直播间预计约 ${etaMin} 分钟播放你的配将结果，请到抖音直播间等待截屏保存避免错过。好友位有限，删除好友是正常流程，不影响排队。`;
}

function lcRenderWaitRows(waitList, st, { kwOverride = null, emptyFallback = true } = {}) {
  const kw = String(kwOverride !== null ? kwOverride : (st.queueFilter || '')).trim().toLowerCase();
  const filtered = waitList.filter((item) => {
    if (st.onlyNoNote && item.douyin) return false;
    if (!kw) return true;
    return (item.douyin || '').toLowerCase().includes(kw) || (item.name || '').toLowerCase().includes(kw);
  });
  if (!filtered.length) {
    if (!emptyFallback) return '';
    if (kw || st.onlyNoNote) return `<div class="empty">未在待配队列中匹配到符合条件的观众。</div>`;
    return '<div class="empty">待配队列为空，点开观众配将请求后按入队先后排入（不插队）。</div>';
  }
  return filtered.map((item, idx) => {
    const rank = item.rank || (idx + 1);
    const nKey = `w:${item.id}`;
    const cKey = item.char_id ? `f:${item.char_id}` : '';
    const sent = st.notifiedKeys.has(nKey) || (cKey && st.notifiedKeys.has(cKey));
    return `
      <div class="lc-qitem${item.active ? ' is-active' : ''}">
        <div class="lc-qitem-head">
          <div class="lc-qitem-title">
            <span class="lc-qrank">${String(rank).padStart(2, '0')}</span>
            <span class="lc-qname" title="${esc(item.name)}">${esc(item.name)}</span>
            ${item.active ? '<span class="tag">当前</span>' : ''}
          </div>
          ${item.douyin
            ? `<span class="lc-douyin-wrap"><span class="lc-douyin-hi" title="${esc(item.douyin)}">${esc(item.douyin)}</span>${item.auto_noted ? '<span class="tag lc-auto-note-tag" title="已自动备注，可点改备注调整">自动</span>' : ''}</span>`
            : '<span class="tag warn">未备注</span>'}
        </div>
        <div class="lc-qitem-foot">
          <div class="lc-qitem-meta">${Number(item.hero_count) || 0} 将 · ${Number(item.five_red_count) || 0} 满红${item.time ? ` · ${esc(item.time)}` : ''}</div>
          <div class="lc-qitem-btns">
            <button type="button" class="btn ghost lc-copy-btn${sent ? ' is-sent' : ''}" data-lc-copy-reply="${esc(item.id)}" title="复制排队与删好友说明，直接粘贴回复游戏内聊天">${sent ? '已通知' : '复制通知'}</button>
            ${lcNoteBtnHtml({ id: item.id, charId: item.char_id || '', name: item.name, note: item.douyin || '' })}
            ${!item.active && !st.remote?.canvasOffline ? `<button type="button" class="btn ghost" data-lc-cmd="select_card" data-lc-id="${esc(item.id)}">上屏</button>` : ''}
            ${rank > 1 ? `<button type="button" class="btn ghost" data-lc-cmd="promote_card" data-lc-id="${esc(item.id)}">置顶</button>` : ''}
            <button type="button" class="btn ghost" data-lc-cmd="skip_card" data-lc-id="${esc(item.id)}">跳过</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function lcRenderHistoryRows(histList, st, { kwOverride = null, emptyFallback = true } = {}) {
  const kw = String(kwOverride !== null ? kwOverride : (st.queueFilter || '')).trim().toLowerCase();
  const filtered = histList.filter((item) => {
    if (st.onlyNoNote && item.douyin) return false;
    if (!kw) return true;
    return (item.douyin || '').toLowerCase().includes(kw) || (item.name || '').toLowerCase().includes(kw);
  });
  if (!filtered.length) {
    if (!emptyFallback) return '';
    if (kw || st.onlyNoNote) return `<div class="empty">未在历史记录中匹配到符合条件的观众。</div>`;
    return '<div class="empty">暂无今日已完成记录。</div>';
  }
  return filtered.map((item) => `
      <div class="lc-qitem${item.active ? ' is-active' : ''}">
        <div class="lc-qitem-head">
          <div class="lc-qitem-title">
            <span class="lc-qname" title="${esc(item.name)}">${esc(item.name)}</span>
            ${item.status === 'skipped' ? '<span class="tag">已跳过</span>' : ''}
          </div>
          ${item.douyin
            ? `<span class="lc-douyin-wrap"><span class="lc-douyin-hi" title="${esc(item.douyin)}">${esc(item.douyin)}</span>${item.auto_noted ? '<span class="tag lc-auto-note-tag" title="已自动备注，可点改备注调整">自动</span>' : ''}</span>`
            : '<span class="tag warn">未备注</span>'}
        </div>
        <div class="lc-qitem-foot">
          <div class="lc-qitem-meta">${Number(item.hero_count) || 0} 将 · ${Number(item.five_red_count) || 0} 满红${item.time ? ` · ${esc(item.time)}` : ''}</div>
          <div class="lc-qitem-btns">
            ${lcNoteBtnHtml({ id: item.id, charId: item.char_id || '', name: item.name, note: item.douyin || '' })}
            ${!st.remote?.canvasOffline ? `<button type="button" class="btn ghost" data-lc-cmd="select_history" data-lc-id="${esc(item.id)}">回看</button>` : ''}
            <button type="button" class="btn ghost" data-lc-cmd="requeue_card" data-lc-id="${esc(item.id)}">重入队</button>
            <button type="button" class="btn ghost" data-lc-cmd="delete_card" data-lc-id="${esc(item.id)}">删除</button>
          </div>
        </div>
      </div>
    `).join('');
}

function lcRenderFriendRows(friendList, st, { kwOverride = null, includePending = false, emptyFallback = true } = {}) {
  const activeOnly = friendList.filter((item) => item.stage === 'card_sent' || item.stage === 'accepted');
  const pool = (includePending || st.showPendingFriends) ? friendList : activeOnly;
  const kw = String(kwOverride !== null ? kwOverride : (st.queueFilter || '')).trim().toLowerCase();
  const filtered = pool.filter((item) => {
    if (st.onlyNoNote && item.douyin) return false;
    if (!kw) return true;
    return (item.douyin || '').toLowerCase().includes(kw) || (item.name || '').toLowerCase().includes(kw);
  });
  if (!filtered.length) {
    if (!emptyFallback) return '';
    if (kw || st.onlyNoNote) return `<div class="empty">未匹配到符合条件的观众。</div>`;
    return st.showPendingFriends
      ? '<div class="empty">当前没有待发配将请求或新申请的观众。</div>'
      : '<div class="empty">当前没有已通过好友等待发配将请求的观众，通过好友后会显示在此处。</div>';
  }
  const stageMap = {
    card_sent: ['已发请求', ' lc-stage-sent'],
    accepted: ['待发请求', ' lc-stage-wait'],
    pending: ['待同意', ''],
  };
  const stageOrder = { card_sent: 0, accepted: 1, pending: 2 };
  const stageTs = (it) => {
    if (it.stage === 'card_sent') return Number(it.card_sent_at || it.accepted_at || it.applied_at) || 0;
    if (it.stage === 'accepted') return Number(it.accepted_at || it.applied_at) || 0;
    return Number(it.applied_at) || 0;
  };
  const ordered = filtered.slice().sort((a, b) => {
    const oa = stageOrder[a.stage] ?? 1;
    const ob = stageOrder[b.stage] ?? 1;
    if (oa !== ob) return oa - ob;
    const ta = stageTs(a);
    const tb = stageTs(b);
    if (ta && tb && ta !== tb) return ta - tb;
    return (Number(a.rank) || 0) - (Number(b.rank) || 0);
  });
  const nowSec = Date.now() / 1000;
  return ordered.map((item, idx) => {
    const [sLbl, sCls] = stageMap[item.stage] || ['待发请求', ' lc-stage-wait'];
    const pos = idx + 1;
    const fSent = item.stage === 'card_sent' && st.notifiedKeys.has(`f:${item.char_id}`);
    const rSent = item.stage === 'accepted' && st.notifiedKeys.has(`r:${item.char_id}`);
    const acceptedRef = Number(item.accepted_at || item.applied_at) || 0;
    const isStale = item.stage === 'accepted' && acceptedRef > 0 && (nowSec - acceptedRef) >= 720;
    const metaLabel = item.stage === 'card_sent'
      ? `发请求 ${esc(item.time || '—')}`
      : (item.stage === 'accepted'
        ? `已通过 ${esc(item.time || '—')}${item.age ? ` (${esc(item.age)})` : ''}`
        : `申请 ${esc(item.time || '—')}${item.age ? ` (${esc(item.age)})` : ''}`);
    return `
      <div class="lc-qitem${item.stage === 'card_sent' ? ' is-active' : ''}">
        <div class="lc-qitem-head">
          <div class="lc-qitem-title">
            <span class="lc-qrank">${String(pos).padStart(2, '0')}</span>
            <span class="tag${sCls}">${esc(sLbl)}</span>
            ${!item.douyin && item.card_opened ? '<span class="tag lc-stage-opened" title="已点开卡池暂存，补备注后自动入队">已点卡</span>' : ''}
            ${isStale ? '<span class="tag">久未发请求</span>' : ''}
            <span class="lc-qname" title="${esc(item.name)}">${esc(item.name)}</span>
          </div>
          ${item.douyin
            ? `<span class="lc-douyin-wrap"><span class="lc-douyin-hi" title="${esc(item.douyin)}">${esc(item.douyin)}</span>${item.auto_noted ? '<span class="tag lc-auto-note-tag" title="已自动备注，可点改备注调整">自动</span>' : ''}</span>`
            : '<span class="tag warn">未备注</span>'}
        </div>
        ${!item.douyin && ((Array.isArray(item.chat_candidates) && item.chat_candidates.length) || (Array.isArray(item.recent_chats) && item.recent_chats.length))
          ? `<div class="lc-cand-row">${
              Array.isArray(item.chat_candidates) && item.chat_candidates.length
                ? `<span class="lc-cand-lbl">私聊候选</span>${item.chat_candidates.slice(0, 4).map((c) => `<button type="button" class="btn ghost lc-cand-chip${c.recommended ? ' is-rec' : ''}" data-lc-quick-note="${esc(c.text)}" data-lc-char="${esc(item.char_id)}" data-lc-name="${esc(item.name)}" title="点击直接设为该观众抖音备注">${c.recommended ? '★ ' : ''}${esc(c.text)}</button>`).join('')}`
                : `<span class="lc-cand-lbl">私聊</span><span class="lc-cand-msg" title="${esc(item.recent_chats.join(' / '))}">「${esc(item.recent_chats[item.recent_chats.length - 1])}」</span>`
            }</div>`
          : ''}
        <div class="lc-qitem-foot">
          <div class="lc-qitem-meta">${metaLabel}</div>
          <div class="lc-qitem-btns">
            ${item.stage === 'card_sent'
              ? `<button type="button" class="btn ghost lc-copy-btn${fSent ? ' is-sent' : ''}" data-lc-copy-friend="${esc(item.char_id)}" title="点开卡池前一键复制排队与删好友说明，直接粘贴回复游戏聊天">${fSent ? '已通知' : '复制通知'}</button>`
              : (item.stage === 'accepted'
                ? `<button type="button" class="btn ghost${rSent ? ' lc-copy-btn is-sent' : ''}" data-lc-copy-friend="${esc(item.char_id)}" title="一键复制提醒对方尽快发配将请求的话术">${rSent ? '已催发' : '催发请求'}</button>`
                : '')}
            ${lcNoteBtnHtml({ charId: item.char_id, name: item.name, note: item.douyin || '' })}
            <button type="button" class="btn ghost" data-lc-cmd="remove_friend" data-lc-char="${esc(item.char_id)}">移除</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function lcCountQueueMatches(list, kw, onlyNoNote) {
  if (!Array.isArray(list) || !list.length) return 0;
  let cnt = 0;
  for (const item of list) {
    if (onlyNoNote && item.douyin) continue;
    if (!kw || (item.douyin || '').toLowerCase().includes(kw) || (item.name || '').toLowerCase().includes(kw)) cnt += 1;
  }
  return cnt;
}

function lcRenderUnifiedSearchRows(r, st) {
  const rawKw = String(st.queueFilter || '').trim();
  const kw = rawKw.toLowerCase();
  const waitList = Array.isArray(r.waitingQueue) ? r.waitingQueue : [];
  const friendList = Array.isArray(r.friendQueue) ? r.friendQueue : [];
  const histList = Array.isArray(r.history) ? r.history : [];

  const fCnt = lcCountQueueMatches(friendList, kw, st.onlyNoNote);
  const wCnt = lcCountQueueMatches(waitList, kw, st.onlyNoNote);
  const hCnt = lcCountQueueMatches(histList, kw, st.onlyNoNote);
  const total = fCnt + wCnt + hCnt;

  const sections = [];
  if (fCnt > 0) {
    sections.push(`
      <div class="lc-qgroup" data-lc-group="friends">
        <div class="lc-qgroup-head"><span class="lc-qdot is-friend" aria-hidden="true"></span><span>待发请求</span><span class="cnt">${fCnt}</span></div>
        ${lcRenderFriendRows(friendList, st, { kwOverride: kw, includePending: true, emptyFallback: false })}
      </div>
    `);
  }
  if (wCnt > 0) {
    sections.push(`
      <div class="lc-qgroup" data-lc-group="waiting">
        <div class="lc-qgroup-head"><span class="lc-qdot is-wait" aria-hidden="true"></span><span>待配队列</span><span class="cnt">${wCnt}</span></div>
        ${lcRenderWaitRows(waitList, st, { kwOverride: kw, emptyFallback: false })}
      </div>
    `);
  }
  if (hCnt > 0) {
    sections.push(`
      <div class="lc-qgroup" data-lc-group="history">
        <div class="lc-qgroup-head"><span class="lc-qdot is-hist" aria-hidden="true"></span><span>历史记录</span><span class="cnt">${hCnt}</span></div>
        ${lcRenderHistoryRows(histList, st, { kwOverride: kw, emptyFallback: false })}
      </div>
    `);
  }

  if (total === 0) {
    if (st.historyLoading) {
      return '<div class="empty">正在全队列检索（同步历史记录中）…</div>';
    }
    return `<div class="empty">未在待发请求、待配队列或历史记录中匹配到「${esc(rawKw)}」。</div>`;
  }
  const loadingHint = st.historyLoading ? ' · 正在同步历史…' : '';
  return `
    <div class="lc-qsearch-summary">全队列匹配 <strong>${total}</strong> 条${loadingHint}</div>
    ${sections.join('')}
  `;
}

function lcRenderQueueListHtml(r, st) {
  const kw = String(st.queueFilter || '').trim();
  if (kw) return lcRenderUnifiedSearchRows(r, st);
  const activeTab = (st.queueTab === 'waiting' || st.queueTab === 'history') ? st.queueTab : 'friends';
  if (activeTab === 'friends') return lcRenderFriendRows(Array.isArray(r.friendQueue) ? r.friendQueue : [], st, { kwOverride: '' });
  if (activeTab === 'waiting') return lcRenderWaitRows(Array.isArray(r.waitingQueue) ? r.waitingQueue : [], st, { kwOverride: '' });
  return lcRenderHistoryRows(Array.isArray(r.history) ? r.history : [], st, { kwOverride: '' });
}

function lcRenderQueueRail(st, r) {
  const waitList = Array.isArray(r.waitingQueue) ? r.waitingQueue : [];
  const friendList = Array.isArray(r.friendQueue) ? r.friendQueue : [];
  const histList = Array.isArray(r.history) ? r.history : [];
  const histCnt = typeof r.historyCount === 'number' ? r.historyCount : histList.length;
  const activeFriends = friendList.filter((x) => x.stage === 'card_sent' || x.stage === 'accepted');
  const cardWaitCount = activeFriends.length;
  const pendingFriendCount = friendList.filter((x) => x.stage === 'pending').length;
  const activeTab = (st.queueTab === 'waiting' || st.queueTab === 'history') ? st.queueTab : 'friends';
  const searching = Boolean(String(st.queueFilter || '').trim());

  const tabPool = searching
    ? [...friendList, ...waitList, ...histList]
    : (activeTab === 'friends'
      ? (st.showPendingFriends ? friendList : activeFriends)
      : (activeTab === 'waiting' ? waitList : histList));
  const noNoteCnt = tabPool.filter((x) => !x.douyin).length;
  const noNoteBtnHtml = `<button type="button" class="btn ghost small${st.onlyNoNote ? ' is-on' : ''}" id="lc-toggle-nonote" title="仅显示未备注抖音名的观众">未备注${noNoteCnt ? ` (${noNoteCnt})` : ''}</button>`;
  const pendingBtnHtml = activeTab === 'friends'
    ? `<button type="button" class="btn ghost small lc-kbd-btn${st.showPendingFriends ? ' is-on' : ''}" id="lc-toggle-pending"${searching ? ' hidden' : ''} title="切换是否显示未同意好友（快捷键 P）">
        <span>${st.showPendingFriends ? '仅看待发' : `未同意 (${pendingFriendCount})`}</span><kbd>P</kbd>
      </button>`
    : '';
  const listId = activeTab === 'friends' ? 'lc-friend-list' : 'lc-wait-list';
  const rowsHtml = lcRenderQueueListHtml(r, st);

  return `
      <aside class="card lc-queue-rail lc-queue-card" aria-label="直播配将排队管理">
        <div class="lc-col-head lc-rail-head">
          <div class="lc-qtabs lc-qtabs-full${searching ? ' is-searching' : ''}" role="tablist">
            <button type="button" class="lc-qtab${!searching && activeTab === 'friends' ? ' active' : ''}" data-lc-qtab="friends"><span class="lc-qdot is-friend" aria-hidden="true"></span>待发请求<span class="cnt">${cardWaitCount}</span></button>
            <button type="button" class="lc-qtab${!searching && activeTab === 'waiting' ? ' active' : ''}" data-lc-qtab="waiting"><span class="lc-qdot is-wait" aria-hidden="true"></span>待配队列<span class="cnt">${waitList.length}</span></button>
            <button type="button" class="lc-qtab${!searching && activeTab === 'history' ? ' active' : ''}" data-lc-qtab="history" title="切换到历史记录（快捷键 L）">历史<span class="cnt">${histCnt}</span></button>
          </div>
          <kbd class="lc-seg-kbd" title="按 Q 键在待发请求 / 待配队列 / 历史间切换">Q</kbd>
        </div>
        <div class="lc-qtools">
          <div class="lc-search-bar">
            <input type="text" id="lc-queue-search" value="${esc(st.queueFilter || '')}" placeholder="搜全队列：待发 / 待配 / 历史…" autocomplete="off">
            ${st.queueFilter ? '<button type="button" class="lc-search-clear" id="lc-search-clear" title="清空搜索">×</button>' : '<kbd class="lc-input-kbd" title="按 / 键快速聚焦全队列搜索，按 Esc 退出">/</kbd>'}
          </div>
          ${noNoteBtnHtml}
          ${pendingBtnHtml}
        </div>
        <div class="lc-qlist" id="${listId}">${rowsHtml}</div>
      </aside>
  `;
}

function lcRenderRemoteDeck(st) {
  const r = st.remote;
  if (!r || r.unauthorized || r.standby || r.canvasOffline) {
    const offlineWithQueues = Boolean(r && r.canvasOffline);
    const tagTxt = (!r || offlineWithQueues) ? '连接画布中…' : (r.standby ? '未到开播时段' : '状态已失效');
    const tagCls = (!r || offlineWithQueues) ? 'tag' : 'tag warn';
    const msgTxt = (!r || offlineWithQueues)
      ? (st.remoteRenderer
        ? '远程渲染主机正在载入画布（右侧队列已实时同步，可直接改备注或复制通知），通常 2～4 秒内自动连上。'
        : (st.remoteOnly
          ? '手机画布尚未连线（右侧队列已实时同步，可直接改备注或复制通知）。点下方按钮获取 6 位配对码即可连上手机遥控。'
          : '正在同步画布状态，稍候即可在主屏直接完成全部操作。'))
      : (r.gateMessage || (r.standby ? '当前不在直播时段，到时间后画布将自动切入。' : '当前状态已失效，请重新连接画布。'));
    const waitActionHtml = (!r || offlineWithQueues) && st.remoteRenderer
      ? `<div class="lc-reconnect-bar"><button type="button" class="btn primary" id="lc-renderer-restart-inline"${st.rendererBusy ? ' disabled' : ''}>${st.rendererBusy ? '<span class="spin"></span>正在同步…' : '重新启动并自动登录'}</button></div>`
      : ((!r || offlineWithQueues) && st.remoteOnly
        ? '<div class="lc-reconnect-bar"><button type="button" class="btn primary" id="lc-pair-open-inline">查看 6 位手机配对码</button></div>'
        : (r && r.unauthorized ? `<div class="lc-reconnect-bar"><button type="button" class="btn primary" id="lc-reconnect-btn"${st.opening ? ' disabled' : ''}>${st.opening ? '<span class="spin"></span>正在重连…' : `<i>${icon('refresh')}</i>重新连接画布`}</button></div>` : ''));
    const rightRailHtml = offlineWithQueues
      ? lcRenderQueueRail(st, r)
      : `
        <aside class="card lc-queue-rail lc-queue-card" aria-label="直播配将排队管理">
          <div class="lc-col-head lc-rail-head">
            <div class="lc-qtabs lc-qtabs-full" role="tablist">
              <button type="button" class="lc-qtab active" disabled><span class="lc-qdot is-friend" aria-hidden="true"></span>待发请求<span class="cnt">0</span></button>
              <button type="button" class="lc-qtab" disabled><span class="lc-qdot is-wait" aria-hidden="true"></span>待配队列<span class="cnt">0</span></button>
              <button type="button" class="lc-qtab" disabled>历史<span class="cnt">0</span></button>
            </div>
            <kbd class="lc-seg-kbd">Q</kbd>
          </div>
          <div class="lc-qlist"><div class="empty">${!r ? '正在同步服务端队列…' : '暂不可用，请待画布恢复后操作。'}</div></div>
        </aside>`;
    return `
      <div class="lc-workspace">
        <div class="card lc-remote-card">
          <div class="card-head">
            <h3><i>${icon('sliders')}</i>${st.remoteRenderer ? '远程渲染遥控台' : (st.remoteOnly ? '手机纯屏遥控台' : '主屏遥控台')}</h3>
            <span class="${tagCls}">${(!r || offlineWithQueues) && st.remoteRenderer ? '远程画布连接中' : ((!r || offlineWithQueues) && st.remoteOnly ? '等待手机配对' : tagTxt)}</span>
          </div>
          <div class="banner ${(!r || offlineWithQueues) ? 'info' : 'warn'} lc-msg">
            <i>${icon((!r || offlineWithQueues) ? 'info' : 'alert')}</i>
            <div class="text">${esc(msgTxt)}</div>
          </div>
          ${waitActionHtml}
        </div>
        ${rightRailHtml}
      </div>
    `;
  }

  const cur = r.current;
  const sess = r.session || { daily_goal: 100, completed_count: 0 };
  const goal = Math.max(1, Number(sess.daily_goal) || 100);
  const done = Math.max(0, Number(sess.completed_count) || 0);
  const pct = Math.min(100, Math.round((done / goal) * 100));
  const hasCard = Boolean(cur);
  const waitList = Array.isArray(r.waitingQueue) ? r.waitingQueue : [];
  const friendList = Array.isArray(r.friendQueue) ? r.friendQueue : [];
  const activeFriends = friendList.filter((x) => x.stage === 'card_sent' || x.stage === 'accepted');
  const cardWaitCount = activeFriends.length;
  const pendingFriendCount = friendList.filter((x) => x.stage === 'pending').length;
  const autoOn = Boolean(r.autoMode);
  const autoPhaseLabel = lcAutoPhaseLabel(r);

  const mustOptions = Array.isArray(r.mustOptions) ? r.mustOptions : [];
  const mustHeroId = Number(r.mustHero) > 0 ? Number(r.mustHero) : null;
  const mustMatch = mustHeroId ? mustOptions.find((o) => Number(o.id) === mustHeroId) : null;
  const mustHeroName = (mustMatch && (mustMatch.label || mustMatch.name)) || (mustHeroId ? `#${mustHeroId}` : '');

  // Fixed-height 3-row viewer + progress card (identical geometry whether idle or active)
  const statusBadges = [
    mustHeroId ? `<span class="tag warn">必带·${esc(mustHeroName)}</span>` : '',
    autoOn ? `<span class="tag lc-auto-badge" id="lc-auto-badge">${esc(autoPhaseLabel)}</span>` : '',
    cur && cur.is_history ? '<span class="tag warn">历史补截中</span>' : '',
    r.analyzing ? '<button type="button" class="btn ghost lc-kbd-btn" data-lc-cmd="skip_ceremony">跳过动画<kbd>Space</kbd></button>' : '',
  ].filter(Boolean).join('');

  const nowHeadHtml = cur
    ? `
      <div class="lc-now-head">
        <div class="lc-now-id">
          <span class="lc-now-name" title="${esc(cur.name)}">${esc(cur.name)}</span>
          ${cur.douyin ? `<span class="tag" title="抖音 · ${esc(cur.douyin)}">抖音 · ${esc(cur.douyin)}</span>` : '<span class="tag warn">未备注</span>'}
          ${cur.season_label ? `<span class="tag">${esc(cur.season_label)}</span>` : ''}
        </div>
        ${lcNoteBtnHtml({ id: cur.id, charId: cur.char_id || '', name: cur.name, note: cur.douyin || '', cls: 'lc-now-edit' })}
      </div>
      <div class="lc-now-sub">
        <span class="lc-now-stats">${Number(cur.hero_count) || 0} 将 · ${Number(cur.five_red_count) || 0} 满红${typeof cur.sum_ratio === 'number' && Number.isFinite(cur.sum_ratio) ? ` · ${Number(cur.team_count) || 0} 队总交换比 ${cur.sum_ratio.toFixed(2)}` : ''}</span>
        <div class="lc-now-badges">${statusBadges}</div>
      </div>
    `
    : `
      <div class="lc-now-head">
        <div class="lc-now-id">
          <span class="lc-now-name is-idle">当前空闲 · 等待观众发配将请求</span>
          ${r.cutoffActive ? '<span class="tag warn">已截单</span>' : ''}
        </div>
        <button type="button" class="btn ghost lc-now-edit" disabled>补备注</button>
      </div>
      <div class="lc-now-sub">
        <span class="lc-now-stats">待配 ${waitList.length} 位 · 待发请求 ${cardWaitCount} 位${pendingFriendCount ? ` · 未同意 ${pendingFriendCount} 位` : ''}</span>
        <div class="lc-now-badges">${statusBadges}</div>
      </div>
    `;

  const canMust = Boolean(hasCard && r.view !== 'gap' && mustOptions.length);
  const mustOptsHtml = [
    `<option value=""${!mustHeroId ? ' selected' : ''}>全局最优（不锁定）</option>`,
    ...mustOptions.map((o) => {
      const oid = Number(o.id);
      const lbl = o.label || o.name || `#${oid}`;
      const redNum = Number(o.red) || 0;
      const redTxt = redNum >= 5 ? '满红' : (redNum > 0 ? `${redNum}红` : '白板');
      const tagTxt = (o.isNewMeta || o.is_new_meta) ? ' · 新' : '';
      return `<option value="${oid}"${mustHeroId === oid ? ' selected' : ''}>${esc(lbl)} (${redTxt}${tagTxt})</option>`;
    }),
  ].join('');
  const mustRowHtml = `<div class="lc-must-row${canMust ? '' : ' is-idle'}">
        <span class="lc-try-lbl">必带武将</span>
        <select id="lc-must-select" class="lc-must-select" aria-label="必带武将"${canMust ? '' : ' disabled'}>${mustOptsHtml}</select>
        ${mustHeroId ? '<button type="button" class="btn ghost small lc-must-clear" data-lc-cmd="clear_must" title="恢复全局最优方案">清除</button>' : ''}
      </div>`;

  const tryOptions = Array.isArray(r.tryOptions) ? r.tryOptions : [];
  const hasTryBtns = Boolean(r.view === 'gap' && tryOptions.length);
  const tryRowHtml = hasTryBtns
    ? `<div class="lc-try-row">
        <span class="lc-try-lbl">模拟补强</span>
        <div class="lc-try-btns"><button type="button" class="btn ghost small${!r.tryTarget ? ' is-on' : ''}" data-lc-try="">补强概览</button>${tryOptions.map((o) => `<button type="button" class="btn ghost small${r.tryTarget === o.value ? ' is-on' : ''}" data-lc-try="${esc(o.value)}">${esc(o.label)}</button>`).join('')}</div>
      </div>`
    : '';

  const bgm = st.remoteRenderer ? st.bgm : null;
  const bgmBarHtml = bgm && bgm.available
    ? `<div class="lc-bgm-bar">
        <div class="lc-bgm-info" title="${esc(bgm.title || '暂无背景音乐')}">
          <span class="lc-bgm-icon" aria-hidden="true">♪</span>
          <span class="lc-bgm-name">${esc(bgm.count ? (bgm.title || '未命名曲目') : '歌单为空（请在外置渲染服务页面上传音频）')}</span>
        </div>
        <div class="lc-bgm-ops">
          <button type="button" class="btn ghost small" data-lc-bgm="prev"${st.bgmBusy || !bgm.count ? ' disabled' : ''} title="上一首">⏮</button>
          <button type="button" class="btn ghost small${bgm.playing ? ' is-on' : ''}" data-lc-bgm="toggle"${st.bgmBusy || !bgm.count ? ' disabled' : ''} title="${bgm.playing ? '暂停音乐' : '播放音乐'}">${bgm.playing ? '⏸' : '▶'}</button>
          <button type="button" class="btn ghost small" data-lc-bgm="next"${st.bgmBusy || !bgm.count ? ' disabled' : ''} title="下一首">⏭</button>
        </div>
      </div>`
    : '';

  return `
    <div class="lc-workspace">
      <div class="card lc-remote-card">
        <div class="lc-remote-top">
          ${nowHeadHtml}
          <div class="lc-now-progress">
            <div class="lc-goal-box">
              <span class="lc-goal-lbl">本场进度</span>
              <div class="lc-goal-track"><div class="lc-goal-fill" data-pct="${pct}"></div></div>
              <strong class="lc-goal-val">${done} / ${goal}</strong>
            </div>
          </div>
        </div>

        <div class="lc-flow-actions">
          <button type="button" class="btn primary lc-kbd-btn" data-lc-cmd="next"${(!hasCard && !waitList.length) || r.advancing ? ' disabled' : ''}>
            <i>${icon(hasCard ? 'check' : 'play')}</i><span>${hasCard ? (r.viewingHistory ? '返回队列下一位' : '完成并下一位') : (waitList.length ? '下一位上屏' : '等待观众发请求')}</span><kbd>Enter</kbd>
          </button>
          <button type="button" class="btn ghost lc-kbd-btn${autoOn ? ' is-auto-on' : ''}" data-lc-cmd="toggle_auto" title="自动轮播（快捷键 A）">
            <i>${icon(autoOn ? 'pause' : 'play')}</i><span id="lc-auto-btn-lbl">${autoOn ? `${esc(autoPhaseLabel)} · 停止` : '开启自动轮播'}</span><kbd>A</kbd>
          </button>
        </div>

        <div class="lc-param-stack">
          <div class="lc-mode-row">
            <div class="lc-seg" role="group" aria-label="视图（Space 切换主五/补强，B 切换补强主五）">
              <button type="button" class="${r.view !== 'gap' && !r.gapSimulated ? 'active' : ''}" data-lc-cmd="view_roster">主五</button>
              <button type="button" class="${r.view === 'gap' && !r.gapSimulated ? 'active' : ''}" data-lc-cmd="view_gap">补强</button>
              <button type="button" class="${r.gapSimulated ? 'active' : ''}" data-lc-cmd="toggle_gap_sim"${!hasCard ? ' disabled' : ''} title="补强后主五（快捷键 B）">补强主五</button>
            </div>
            <div class="lc-seg lc-seg-top" role="group" aria-label="出队数（按 5 / 4 / 3 切换）">
              <button type="button" class="${r.top === 5 ? 'active' : ''}" data-lc-cmd="top_5">5队</button>
              <button type="button" class="${r.top === 4 ? 'active' : ''}" data-lc-cmd="top_4">4队</button>
              <button type="button" class="${r.top === 3 ? 'active' : ''}" data-lc-cmd="top_3">3队</button>
            </div>
          </div>
          <div class="lc-ctrl-row">
            ${mustRowHtml}
            <button type="button" class="btn ghost lc-toggle-btn lc-kbd-btn${r.pureMode ? ' is-on' : ''}" data-lc-cmd="toggle_pure" title="隐藏或显示画布排队栏（快捷键 H）"><span>${r.pureMode ? '显示队列' : '隐藏队列'}</span><kbd>H</kbd></button>
          </div>
          ${tryRowHtml}
          ${bgmBarHtml}
        </div>
      </div>

      ${lcRenderQueueRail(st, r)}
    </div>
  `;
}

function lcRefreshFilteredList() {
  const st = S.liveCoach;
  const r = st.remote;
  if (!r) return;
  const root = $('live-coach-root');
  if (!root) return;
  const searching = Boolean(String(st.queueFilter || '').trim());
  const tabsWrap = root.querySelector('.lc-qtabs');
  if (tabsWrap) {
    tabsWrap.classList.toggle('is-searching', searching);
    const activeTab = (st.queueTab === 'waiting' || st.queueTab === 'history') ? st.queueTab : 'friends';
    tabsWrap.querySelectorAll('[data-lc-qtab]').forEach((btn) => {
      btn.classList.toggle('active', !searching && btn.dataset.lcQtab === activeTab);
    });
  }
  const pendingBtn = $('lc-toggle-pending');
  if (pendingBtn) pendingBtn.hidden = searching;
  const nonoteBtn = $('lc-toggle-nonote');
  if (nonoteBtn) {
    const waitList = Array.isArray(r.waitingQueue) ? r.waitingQueue : [];
    const friendList = Array.isArray(r.friendQueue) ? r.friendQueue : [];
    const histList = Array.isArray(r.history) ? r.history : [];
    const activeFriends = friendList.filter((x) => x.stage === 'card_sent' || x.stage === 'accepted');
    const activeTab = (st.queueTab === 'waiting' || st.queueTab === 'history') ? st.queueTab : 'friends';
    const pool = searching
      ? [...friendList, ...waitList, ...histList]
      : (activeTab === 'friends' ? (st.showPendingFriends ? friendList : activeFriends) : (activeTab === 'waiting' ? waitList : histList));
    const cnt = pool.filter((x) => !x.douyin).length;
    nonoteBtn.textContent = `未备注${cnt ? ` (${cnt})` : ''}`;
  }
  const box = root.querySelector('.lc-qlist');
  if (box) box.innerHTML = lcRenderQueueListHtml(r, st);
}

function lcAutoPhaseLabel(r) {
  if (!r || !r.autoMode) return '';
  let base = {
    waiting: '自动待命',
    analyzing: '自动·推演',
    preview: '自动·主五',
    pure: '自动·主五',
    gap: '自动·补强',
    gap_sim: '自动·补强主五',
    standby: '自动·倒计时',
  }[r.autoPhase] || '自动运行中';
  if (r.autoPhase === 'standby' && Number(r.autoStandbyUntil) > Date.now()) {
    const sec = Math.max(0, Math.ceil((Number(r.autoStandbyUntil) - Date.now()) / 1000));
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    base = `自动·倒计时 ${mm}:${ss}`;
  } else if (r.autoPaceTier) {
    base = `${base}·${r.autoPaceTier}`;
  }
  return base;
}

function renderLiveCoach(d = S.data) {
  const root = $('live-coach-root');
  if (!root) return;
  const st = S.liveCoach;
  const list = liveCoachAccounts(d);
  if (!list.length) {
    lcCloseRendererModal();
    if (st.remoteOnly) lcExitRemoteOnly();
    if (st.localDelegated) lcExitLocalDelegated({ closeWin: true });
    root.innerHTML = '<div class="card empty">当前电脑没有已开通该功能的账号。</div>';
    return;
  }
  const prevIdx = st.index;
  const picked = liveCoachChoice(d);
  if (!st.remoteOnly && st.localDelegated && prevIdx !== null && picked.index !== prevIdx) {
    lcExitLocalDelegated({ closeWin: true });
  }
  if (st.remoteOnly && prevIdx !== null && picked.index !== prevIdx) {
    if (st.remoteRenderer) {
      if (st.winOpen && st.winKey === 'lc:lan') window.warroomWindow?.toolControl?.('close');
      lcExitRemoteOnly();
      return;
    }
    st.remoteGen += 1;
    st.remoteOnline = false;
    st.remoteAge = null;
    st.remote = null;
    st.playback = null;
    st.serverCards = null;
    st.serverHistory = [];
    st.serverHistoryCount = 0;
    st.serverHistoryLoadedRev = -1;
    st.remoteRev = -1;
    st.remoteStateSeq = -1;
    st.remoteLastToastSeq = 0;
    st.queueFilter = '';
    st.historyLoading = false;
    st.pairCode = '';
    st.pairUrl = '';
    st.pairExpiresAt = 0;
    st.notifiedKeys.clear();
    lcClosePairModal();
    lcCloseConfirmModal();
    lcCloseNoteModal();
    lcCloseDockModal();
    lcCloseRendererModal();
    lcStartRemotePoll();
  }
  if (st.composing) {
    st.deferredRender = true;
    return;
  }
  // Never tear down the DOM while the host is typing in any search box or editing a viewer note
  // (e.g. during autoMode phase transitions every few seconds); update lightweight badges/list in place.
  const activeEl = document.activeElement;
  const activeLcInput = Boolean(
    activeEl && root.contains(activeEl) && (
      (activeEl.tagName === 'INPUT' && activeEl.id === 'lc-queue-search')
      || (activeEl.tagName === 'SELECT' && activeEl.id === 'lc-must-select')
    )
  );
  if (activeLcInput || st.pointerDown) {
    st.deferredRender = true;
    if (st.remote && st.remote.autoMode) {
      const lbl = lcAutoPhaseLabel(st.remote);
      const badge = $('lc-auto-badge');
      if (badge && badge.textContent !== lbl) badge.textContent = lbl;
      const btnLbl = $('lc-auto-btn-lbl');
      const nextBtnTxt = `${lbl} · 停止`;
      if (btnLbl && btnLbl.textContent !== nextBtnTxt) btnLbl.textContent = nextBtnTxt;
    }
    if (!st.pointerDown && activeEl && activeEl.id === 'lc-queue-search') {
      lcRefreshFilteredList();
    }
    return;
  }
  st.deferredRender = false;
  if (st.loadedIndex !== picked.index && !st.loading && !st.error) {
    loadLiveCoach(picked.index);
  }
  const info = st.loadedIndex === picked.index ? st.data : null;
  const expectKey = lcExpectedKey(info);
  const localCanvasActive = Boolean(st.winOpen && expectKey && (!st.winKey || st.winKey === expectKey));
  const canvasActive = Boolean(st.remoteOnly || localCanvasActive);

  const rendererUrl = lcRendererUrl(d);
  const rendererMode = lcRendererMode();
  const remoteKeyObj = st.remote ? { ...st.remote, autoRemainSec: 0 } : null;
  const key = JSON.stringify([
    list.map((x) => `${x.index}:${x.label}`),
    picked.index, st.loading, st.error, st.saving, st.opening, st.rendererBusy, rendererUrl, rendererMode,
    st.winOpen, st.winFull, st.winKey, st.remoteOnly, st.remoteRenderer, st.rendererViewUrl, st.rendererSize, st.remoteOnline, st.layout, st.displays, st.queueTab, st.showPendingFriends,
    st.onlyNoNote, st.queueFilter, st.historyLoading, st.moreOpen, st.bgmBusy, st.bgm,
    info ? [info.official, info.name, info.friend_name, info.live_window, info.phase, info.in_window, info.can_edit, info.cooldown_remaining, info.slots, info.dock] : null,
    remoteKeyObj,
  ]);
  if (st.key === key) {
    if (st.remote && st.remote.autoMode) {
      const lbl = lcAutoPhaseLabel(st.remote);
      const badge = $('lc-auto-badge');
      if (badge && badge.textContent !== lbl) badge.textContent = lbl;
      const btnLbl = $('lc-auto-btn-lbl');
      const nextBtnTxt = `${lbl} · 停止`;
      if (btnLbl && btnLbl.textContent !== nextBtnTxt) btnLbl.textContent = nextBtnTxt;
    }
    return;
  }
  st.key = key;

  const phaseMap = {
    open: ['开播中', 'ok', ''],
    grace_before: ['开播预热', 'ok', ''],
    grace_after: ['收尾宽限', 'warn', 'wait'],
    closed: ['未到时段', 'warn', 'wait'],
  };
  const [stateLabel, stateCls, heroCls] = canvasActive
    ? (st.remoteRenderer
      ? [st.remoteOnline ? (st.rendererSize ? `远程渲染中 · ${st.rendererSize.w}×${st.rendererSize.h}` : '远程画布已连接') : '远程画布连接中', st.remoteOnline ? 'ok' : 'warn', '']
      : (st.remoteOnly
        ? [st.remoteOnline ? '手机已连接' : '等待手机配对', st.remoteOnline ? 'ok' : 'warn', '']
        : [st.winFull ? '画布全屏中' : '画布运行中', 'ok', '']))
    : (info
      ? (info.configured ? (phaseMap[info.phase] || ['未到时段', 'warn', 'wait']) : ['不限时', 'ok', ''])
      : (st.error ? ['读取失败', 'err', 'err'] : ['读取中', '', 'idle']));

  const heroTitle = info ? info.name : '直播配将';
  const heroDesc = canvasActive
    ? '画布默认显示无边框独立画面（支持 16:9 / 4:3 / 9:16 窗口采集或全屏推流），所有切人与设置都在下方主屏遥控台完成。'
    : (info
      ? (info.configured
        ? `约定直播时段 ${info.live_window}（含前后 ${info.grace_minutes || 15} 分钟宽限），点右侧打开独立画布并在本页遥控。`
        : '当前全天不限时开放，点右侧打开独立直播画布（支持 16:9 / 4:3 / 9:16），所有操作可在本页直接完成。')
      : (st.error || '正在读取当前账号的直播配置…'));

  const acctControl = list.length > 1
    ? `<select id="lc-account-select" aria-label="选择直播账号"${st.rendererBusy ? ' disabled' : ''}>${list.map((item) => `<option value="${item.index}"${item.index === picked.index ? ' selected' : ''}>${esc(item.label)}</option>`).join('')}</select>`
    : `<strong>${esc(picked.label)}</strong>`;

  const startOptions = [];
  for (let m = 0; m < 1440; m += 30) {
    const v = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    startOptions.push(`<option value="${v}"${v === st.start ? ' selected' : ''}>${v}</option>`);
  }
  const durOptions = [];
  for (let dur = 60; dur <= 240; dur += 30) {
    const h = dur / 60;
    const lbl = Number.isInteger(h) ? `${h} 小时` : `${h.toFixed(1)} 小时`;
    durOptions.push(`<option value="${dur}"${dur === st.dur ? ' selected' : ''}>${lbl}</option>`);
  }

  const slotsHtml = info
    ? ((info.slots || []).length
      ? info.slots.map((s) => `<span class="lc-slot${s.kind === 'reserved' ? ' is-reserved' : s.kind === 'self' ? ' is-self' : ''}"><span>${esc(s.label)}</span><span class="lc-slot-tag">${esc(s.tag)}</span></span>`).join('')
      : '<span class="muted">当前暂无已占用时段</span>')
    : '<span class="muted">正在读取预约表…</span>';

  const ev = lcEvaluate(info, st.start, st.dur);
  const editLocked = !info || !info.can_edit || st.saving;

  const heroActions = canvasActive
    ? `
      <button type="button" class="btn ghost" id="lc-win-full">${st.winFull ? '退出全屏 (F11)' : '画布全屏 (F11)'}</button>
      <button type="button" class="btn ghost" id="lc-win-focus">前置画布</button>
      <button type="button" class="btn ghost" id="lc-win-close">关闭画布</button>
    `
    : `
      <button type="button" class="btn ghost" id="lc-refresh-btn"${st.loading ? ' disabled' : ''}><i>${icon('refresh')}</i>刷新</button>
      <button type="button" class="btn ghost" id="lc-mobile-btn"${st.rendererBusy || st.opening ? ' disabled' : ''} title="不在本机开画布，直接用手机纯屏推流并由本机远程遥控"><i>${icon('phone')}</i>手机纯屏开播</button>
      ${rendererUrl ? `<button type="button" class="btn primary" id="lc-renderer-btn"${st.rendererBusy || st.opening ? ' disabled' : ''} title="${rendererMode === 'stream' ? '一键启动局域网外置渲染（流模式，不打开本机预览播放窗）' : '一键启动局域网外置渲染并自动打开本机预览播放窗'}">${st.rendererBusy ? '<span class="spin"></span>正在启动远程…' : `<i>${icon('play')}</i>远程渲染开播`}</button>` : ''}
      <button type="button" class="btn ${rendererUrl ? 'ghost' : 'primary'}" id="lc-open-btn"${st.opening || st.rendererBusy ? ' disabled' : ''}>${st.opening ? '<span class="spin"></span>正在打开…' : `<i>${icon('play')}</i>${st.winOpen ? '切换到此账号画布' : '打开直播画布'}`}</button>
    `;

  const statsStrip = canvasActive ? '' : `
    <div class="lc-meta-line">
      <span>展示名 <b>${esc(info ? info.name : '—')}</b></span>
      <span>加好友 <b>${esc(info ? info.friend_name : '—')}</b></span>
      <span class="${info && info.configured && !info.in_window ? 'is-warn' : ''}">时段 <b>${esc(info ? info.live_window : '—')}</b></span>
    </div>
  `;

  const bookingBody = lcRenderBookingInner(info, startOptions, durOptions, slotsHtml, ev, editLocked, st);
  const bookingSection = canvasActive
    ? ''
    : (info && info.official
      ? ((info.slots || []).length ? `
        <div class="card">
          <div class="card-head">
            <h3><i>${icon('clock')}</i>当前已排期时段（仅供参考）</h3>
            <span class="tag">不限时</span>
          </div>
          <div class="lc-slots is-compact">${slotsHtml}</div>
        </div>
      ` : '')
      : `
        <div class="card">
          <div class="card-head">
            <h3><i>${icon('clock')}</i>直播时段预约（北京时间）</h3>
            <span class="tag${info && !info.can_edit ? ' warn' : ''}">${info && !info.can_edit ? '24 小时冷却中' : '单次 1～4 小时'}</span>
          </div>
          ${bookingBody}
        </div>
      `);

  const tipsSection = '';

  const prevWaitScroll = root.querySelector('#lc-wait-list')?.scrollTop || 0;
  const prevFriendScroll = root.querySelector('#lc-friend-list')?.scrollTop || 0;
  const fc = st.remote && typeof st.remote.friendCount === 'number' ? st.remote.friendCount : null;
  const fcCls = fc !== null ? (fc >= 98 ? ' full' : fc >= 90 ? ' warn' : '') : '';
  const sessDisabled = !st.remote || st.remote.unauthorized || st.remote.standby;
  const winMenuItems = st.remoteRenderer
    ? `
      ${st.rendererViewUrl ? (st.winOpen && st.winKey === 'lc:lan' ? `
        ${st.displays > 1 ? '<button type="button" class="lc-more-item" id="lc-win-screen"><span>移至下块屏</span><kbd>S</kbd></button>' : ''}
        <button type="button" class="lc-more-item" id="lc-win-full"><span>${st.winFull ? '退出全屏' : '窗口全屏'}</span><kbd>F11</kbd></button>
        <button type="button" class="lc-more-item" id="lc-win-focus"><span>前置窗口</span><kbd>F</kbd></button>
        <button type="button" class="lc-more-item" id="lc-win-close"><span>关闭播放窗</span></button>
      ` : '<button type="button" class="lc-more-item" id="lc-renderer-view"><span>打开播放窗</span></button>') : ''}
      <button type="button" class="lc-more-item" id="lc-renderer-restart"${st.rendererBusy ? ' disabled' : ''}><span>${st.rendererBusy ? '同步中…' : '重载远程渲染'}</span></button>
    `
    : (st.remoteOnly
      ? '<button type="button" class="lc-more-item" id="lc-pair-btn"><span>查看手机配对码</span></button>'
      : `
        ${st.displays > 1 ? '<button type="button" class="lc-more-item" id="lc-win-screen"><span>移至下块屏</span><kbd>S</kbd></button>' : ''}
        <button type="button" class="lc-more-item" id="lc-win-full"><span>${st.winFull ? '退出全屏' : '画布全屏'}</span><kbd>F11</kbd></button>
        <button type="button" class="lc-more-item" id="lc-win-focus"><span>前置画布</span><kbd>F</kbd></button>
      `);
  const stopBtnHtml = st.remoteRenderer
    ? `<button type="button" class="btn ghost lc-danger-ghost" id="lc-renderer-stop"${st.rendererBusy ? ' disabled' : ''}>停止远程</button>`
    : (st.remoteOnly
      ? '<button type="button" class="btn ghost" id="lc-remote-exit">退出遥控</button>'
      : '<button type="button" class="btn ghost" id="lc-win-close">关闭画布</button>');

  const topBlock = canvasActive
    ? `
      <div class="lc-live-bar">
        <div class="lc-live-meta">
          <strong>${esc(heroTitle)}</strong>
          <span class="state ${stateCls}">${esc(stateLabel)}</span>
          <span class="lc-friend-pill${fcCls}">好友 ${fc !== null ? fc : '--'}/100</span>
          ${list.length > 1 ? acctControl : ''}
        </div>
        <div class="lc-live-ops">
          ${st.remoteRenderer ? `
            <div class="lc-seg lc-seg-compact" id="lc-renderer-mode-live" role="group" aria-label="远程渲染模式">
              <button type="button" class="${rendererMode === 'window' ? 'active' : ''}" data-lc-rmode="window" title="本地窗口模式：打开本机预览播放窗">本地窗口</button>
              <button type="button" class="${rendererMode === 'stream' ? 'active' : ''}" data-lc-rmode="stream" title="流模式：不打开本机预览播放窗">流模式</button>
            </div>
          ` : ''}
          <div class="lc-more-wrap">
            <button type="button" class="btn ghost${st.moreOpen ? ' is-on' : ''}" id="lc-more-btn" aria-expanded="${st.moreOpen ? 'true' : 'false'}">更多 ▾</button>
            <div class="lc-more-menu" id="lc-more-menu"${st.moreOpen ? '' : ' hidden'}>
              <button type="button" class="lc-more-item" data-lc-cmd="refresh"${sessDisabled || st.remote?.loading ? ' disabled' : ''}><span>刷新队列</span><kbd>R</kbd></button>
              <button type="button" class="lc-more-item" data-lc-cmd="goal_plus"${sessDisabled ? ' disabled' : ''}><span>今日目标 +10</span><kbd>+</kbd></button>
              <button type="button" class="lc-more-item" data-lc-cmd="goal_minus"${sessDisabled ? ' disabled' : ''}><span>今日目标 -10</span><kbd>-</kbd></button>
              <button type="button" class="lc-more-item${st.remote?.cutoffActive ? ' is-warn' : ''}" data-lc-cmd="toggle_cutoff"${sessDisabled ? ' disabled' : ''}><span>${st.remote?.cutoffActive ? '取消截单提示' : '开启截单提示'}</span><kbd>J</kbd></button>
              <div class="lc-more-sep"></div>
              ${winMenuItems}
              <div class="lc-more-sep"></div>
              <button type="button" class="lc-more-item" data-lc-cmd="reset_session"${sessDisabled ? ' disabled' : ''}><span>开启新场次</span></button>
              <button type="button" class="lc-more-item is-danger" data-lc-cmd="clear_all"${sessDisabled ? ' disabled' : ''}><span>清空全部记录</span></button>
            </div>
          </div>
          ${stopBtnHtml}
        </div>
      </div>
    `
    : `
      <div class="overview-summary lc-summary">
        <div class="hero ${heroCls}">
          <div class="hero-icon">${icon('layers')}</div>
          <div class="hero-text">
            <div class="lc-title-row">
              <h2>${esc(heroTitle)}</h2>
              <span class="state ${stateCls}">${esc(stateLabel)}</span>
            </div>
            <p>${esc(heroDesc)}</p>
          </div>
          <div class="hero-actions">${heroActions}</div>
        </div>
        ${statsStrip}
        <div class="lc-acct-bar">
          ${list.length > 1 ? `<span>账号</span>${acctControl}` : ''}
          <div class="lc-seg" id="lc-layout-pick" role="group" aria-label="画布方向">
            <button type="button" class="${st.layout === 'landscape' ? 'active' : ''}" data-lc-layout="landscape">横屏 16:9</button>
            <button type="button" class="${st.layout === 'classic43' ? 'active' : ''}" data-lc-layout="classic43">宽屏 4:3</button>
            <button type="button" class="${st.layout === 'portrait' ? 'active' : ''}" data-lc-layout="portrait">竖屏 9:16</button>
          </div>
          <button type="button" class="btn ghost small" data-lc-dock-open="1">4:3 底栏</button>
          <button type="button" class="btn ghost small${rendererUrl ? ' is-on' : ''}" id="lc-renderer-cfg">${rendererUrl ? '外置渲染 · 已配' : '外置渲染'}</button>
          ${rendererUrl ? `
            <div class="lc-seg" id="lc-renderer-mode-pick" role="group" aria-label="远程渲染模式">
              <button type="button" class="${rendererMode === 'window' ? 'active' : ''}" data-lc-rmode="window" title="远程渲染启动或重载时自动打开本机预览播放窗">本地窗口</button>
              <button type="button" class="${rendererMode === 'stream' ? 'active' : ''}" data-lc-rmode="stream" title="流模式：仅启动远程渲染，不打开本机预览播放窗">流模式</button>
            </div>
          ` : ''}
        </div>
      </div>
    `;

  root.innerHTML = `
    ${topBlock}
    ${canvasActive ? lcRenderRemoteDeck(st) : ''}
    ${bookingSection}
    ${tipsSection}
  `;

  root.querySelectorAll('.lc-goal-fill[data-pct]').forEach((node) => {
    node.style.width = `${Math.max(0, Math.min(100, Number(node.dataset.pct) || 0))}%`;
  });
  const nextWaitList = root.querySelector('#lc-wait-list');
  if (nextWaitList && prevWaitScroll > 0) nextWaitList.scrollTop = prevWaitScroll;
  const nextFriendList = root.querySelector('#lc-friend-list');
  if (nextFriendList && prevFriendScroll > 0) nextFriendList.scrollTop = prevFriendScroll;

  $('lc-account-select')?.addEventListener('change', (e) => {
    const nextIdx = Number(e.target.value);
    if (!Number.isInteger(nextIdx) || nextIdx === st.index) return;
    lcCloseNoteModal();
    lcCloseConfirmModal();
    lcClosePairModal();
    lcCloseDockModal();
    lcCloseRendererModal();
    st.index = nextIdx;
    st.data = null;
    st.loadedIndex = null;
    st.queueFilter = '';
    st.historyLoading = false;
    st.notifiedKeys.clear();
    if (st.remoteRenderer) {
      if (st.winOpen && st.winKey === 'lc:lan') window.warroomWindow?.toolControl?.('close');
      lcExitRemoteOnly();
    } else if (st.remoteOnly) {
      st.remoteGen += 1;
      st.remote = null;
      st.playback = null;
      st.serverCards = null;
      st.serverHistory = [];
      st.serverHistoryCount = 0;
      st.serverHistoryLoadedRev = -1;
      st.remoteRev = -1;
      st.remoteStateSeq = -1;
      st.remoteOnline = false;
      st.remoteAge = null;
      st.remoteLastToastSeq = 0;
      st.pairCode = '';
      st.pairUrl = '';
      st.pairExpiresAt = 0;
      lcStartRemotePoll();
    } else if (st.localDelegated) {
      lcExitLocalDelegated({ closeWin: true });
    }
    loadLiveCoach(nextIdx, { force: true });
  });
  root.querySelectorAll('[data-lc-layout]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = normalizeCoachLayout(btn.dataset.lcLayout);
      if (next === st.layout) return;
      st.layout = next;
      store.set('coachLayout', next);
      if (st.winOpen || st.remoteOnly) lcSendCmd({ type: 'set_layout', layout: next });
      st.key = '';
      renderLiveCoach(S.data);
    });
  });
  $('lc-refresh-btn')?.addEventListener('click', () => loadLiveCoach(picked.index, { force: true }));
  $('lc-mobile-btn')?.addEventListener('click', () => {
    st.remoteGen += 1;
    st.remoteOnly = true;
    st.remoteRenderer = false;
    st.rendererViewUrl = '';
    st.rendererSize = null;
    st.remoteOnline = false;
    st.remoteAge = null;
    st.remote = null;
    st.playback = null;
    st.serverCards = null;
    st.serverHistory = [];
    st.serverHistoryCount = 0;
    st.serverHistoryLoadedRev = -1;
    st.remoteRev = -1;
    st.remoteStateSeq = -1;
    st.remoteLastToastSeq = 0;
    st.queueFilter = '';
    st.historyLoading = false;
    st.pairCode = '';
    st.pairUrl = '';
    st.pairExpiresAt = 0;
    if (st.winOpen) window.warroomWindow?.toolControl?.('close');
    st.key = '';
    renderLiveCoach(S.data);
    lcStartRemotePoll();
    lcOpenPairModal(picked.index, { forceRefresh: true });
  });
  $('lc-more-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    st.moreOpen = !st.moreOpen;
    st.key = '';
    renderLiveCoach(S.data);
  });
  $('lc-pair-btn')?.addEventListener('click', () => { st.moreOpen = false; lcOpenPairModal(picked.index, { forceRefresh: false }); });
  $('lc-pair-open-inline')?.addEventListener('click', () => lcOpenPairModal(picked.index, { forceRefresh: false }));
  $('lc-remote-exit')?.addEventListener('click', lcExitRemoteOnly);
  $('lc-renderer-cfg')?.addEventListener('click', lcOpenRendererModal);
  $('lc-renderer-btn')?.addEventListener('click', () => lcStartRemoteRenderer(picked.index));
  $('lc-renderer-restart')?.addEventListener('click', () => { st.moreOpen = false; lcStartRemoteRenderer(picked.index, st.layout, { keepExisting: true }); });
  $('lc-renderer-restart-inline')?.addEventListener('click', () => lcStartRemoteRenderer(picked.index, st.layout, { keepExisting: true }));
  $('lc-renderer-stop')?.addEventListener('click', () => lcStopRemoteRenderer(picked.index));
  $('lc-win-screen')?.addEventListener('click', (e) => { e.currentTarget.blur(); st.moreOpen = false; window.warroomWindow?.toolControl?.('next_screen'); st.key = ''; renderLiveCoach(S.data); });
  $('lc-win-full')?.addEventListener('click', (e) => { e.currentTarget.blur(); st.moreOpen = false; window.warroomWindow?.toolControl?.('fullscreen'); st.key = ''; renderLiveCoach(S.data); });
  $('lc-win-focus')?.addEventListener('click', (e) => { e.currentTarget.blur(); st.moreOpen = false; window.warroomWindow?.toolControl?.('focus'); st.key = ''; renderLiveCoach(S.data); });
  $('lc-win-close')?.addEventListener('click', (e) => { e.currentTarget.blur(); st.moreOpen = false; window.warroomWindow?.toolControl?.('close'); });
  $('lc-toggle-pending')?.addEventListener('click', (e) => {
    e.currentTarget.blur();
    st.showPendingFriends = !st.showPendingFriends;
    st.key = '';
    renderLiveCoach(S.data);
  });
  $('lc-toggle-nonote')?.addEventListener('click', (e) => {
    e.currentTarget.blur();
    st.onlyNoNote = !st.onlyNoNote;
    st.key = '';
    renderLiveCoach(S.data);
  });

  const syncSearchClearBtn = (inp) => {
    const bar = inp?.closest('.lc-search-bar');
    if (!bar) return;
    const hasVal = Boolean(inp.value);
    const oldClear = bar.querySelector('#lc-search-clear');
    const oldKbd = bar.querySelector('.lc-input-kbd');
    if (hasVal && !oldClear) {
      if (oldKbd) oldKbd.remove();
      const clr = document.createElement('button');
      clr.type = 'button';
      clr.className = 'lc-search-clear';
      clr.id = 'lc-search-clear';
      clr.title = '清空搜索';
      clr.textContent = '×';
      bar.appendChild(clr);
    } else if (!hasVal && oldClear) {
      oldClear.remove();
      const kbd = document.createElement('kbd');
      kbd.className = 'lc-input-kbd';
      kbd.title = '按 / 键快速聚焦搜索，按 Esc 退出';
      kbd.textContent = '/';
      bar.appendChild(kbd);
    }
  };

  const qSearchInp = $('lc-queue-search');
  if (qSearchInp) {
    qSearchInp.addEventListener('compositionstart', () => { st.composing = true; });
    qSearchInp.addEventListener('compositionend', () => { st.composing = false; });
    qSearchInp.addEventListener('blur', () => {
      st.composing = false;
      setTimeout(() => {
        if (S.page === 'live_coach' && st.deferredRender && !st.pointerDown && (!$('lc-note-modal') || $('lc-note-modal').hidden)) {
          st.key = '';
          renderLiveCoach(S.data);
        }
      }, 0);
    });
    qSearchInp.addEventListener('input', (e) => {
      st.queueFilter = e.target.value;
      syncSearchClearBtn(e.target);
      lcRefreshFilteredList();
      if (String(st.queueFilter || '').trim() && (st.remoteOnly || lcIsLocalDelegated(st))) {
        lcEnsureHistoryLoaded();
      }
    });
  }
  $('lc-must-select')?.addEventListener('blur', () => {
    setTimeout(() => {
      if (S.page === 'live_coach' && st.deferredRender && !st.pointerDown && (!$('lc-note-modal') || $('lc-note-modal').hidden)) {
        st.key = '';
        renderLiveCoach(S.data);
      }
    }, 0);
  });
  $('lc-start-select')?.addEventListener('change', (e) => {
    st.start = e.target.value;
    lcUpdateBookingPreview();
  });
  $('lc-dur-select')?.addEventListener('change', (e) => {
    st.dur = Number(e.target.value) || 120;
    lcUpdateBookingPreview();
  });
  $('lc-save-btn')?.addEventListener('click', async () => {
    if (st.saving) return;
    const evNow = lcEvaluate(st.data, st.start, st.dur);
    if (!evNow.canSave) return;
    st.saving = true;
    st.key = '';
    renderLiveCoach(S.data);
    try {
      const res = await act('live_coach_window', { index: picked.index, live_start: st.start, live_end: evNow.endStr });
      st.data = res;
      st.loadedIndex = picked.index;
      lcSyncDraft(res);
      toast(`直播时段已更新为 ${res.live_window}`);
    } catch { /* act shows toast */ } finally {
      st.saving = false;
      st.key = '';
      renderLiveCoach(S.data);
    }
  });
  const launchCanvas = async (reload = false) => {
    if (st.opening) return;
    if (st.remoteOnly) lcExitRemoteOnly();
    st.opening = true;
    st.key = '';
    renderLiveCoach(S.data);
    try {
      const res = await act('live_coach_open', { index: picked.index });
      if (res && typeof res.url === 'string' && res.url.startsWith('https://')) {
        const chosenLayout = normalizeCoachLayout(st.layout);
        let launchUrl = res.url;
        try {
          const u = new URL(res.url);
          u.searchParams.set('layout', chosenLayout);
          launchUrl = u.href;
        } catch { /* keep raw url */ }
        if (window.warroomWindow?.openTool) {
          try {
            const u2 = new URL(launchUrl);
            u2.searchParams.set('ctrl', 'client');
            launchUrl = u2.href;
          } catch { /* keep raw url */ }
          st.remoteGen += 1;
          st.localDelegated = true;
          st.localStandby = false;
          st.remote = null;
          st.playback = null;
          st.serverCards = null;
          st.serverHistory = [];
          st.serverHistoryCount = 0;
          st.serverHistoryLoadedRev = -1;
          st.remoteRev = -1;
          st.remoteStateSeq = -1;
          st.queueFilter = '';
          st.historyLoading = false;
          window.warroomWindow.openTool(launchUrl, res.title || '工作台', res.key || '', reload, chosenLayout);
        } else {
          window.open(launchUrl, '_blank', 'noopener');
        }
      }
    } catch { /* act shows toast */ } finally {
      st.opening = false;
      st.key = '';
      renderLiveCoach(S.data);
    }
  };
  $('lc-open-btn')?.addEventListener('click', () => launchCanvas(false));
  $('lc-reconnect-btn')?.addEventListener('click', () => launchCanvas(true));

  root.querySelectorAll('[data-lc-qtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.lcQtab;
      const hadFilter = Boolean(String(st.queueFilter || '').trim());
      if (tab && (tab !== st.queueTab || hadFilter)) {
        st.queueTab = tab;
        if (hadFilter) st.queueFilter = '';
        st.key = '';
        renderLiveCoach(S.data);
        if (tab === 'history' && (st.remoteOnly || lcIsLocalDelegated(st))) lcEnsureHistoryLoaded();
      }
    });
  });
}

if (!MINI) {
  // Single delegated click handler on #live-coach-root so filtered list rows, note edit buttons,
  // search clear buttons, and deck commands ALWAYS fire cleanly (even while search input was focused).
  $('live-coach-root')?.addEventListener('click', (ev) => {
    const st = S.liveCoach;
    const blurLcSearch = () => {
      const a = document.activeElement;
      if (a && ['lc-queue-search', 'lc-must-select'].includes(a.id)) a.blur();
    };
    const bgmBtn = ev.target.closest('[data-lc-bgm]');
    if (bgmBtn && !bgmBtn.disabled) {
      blurLcSearch();
      bgmBtn.blur();
      lcFetchBgm(bgmBtn.dataset.lcBgm || 'status');
      return;
    }
    const rmodeBtn = ev.target.closest('[data-lc-rmode]');
    if (rmodeBtn && !rmodeBtn.disabled) {
      blurLcSearch();
      rmodeBtn.blur();
      const prevMode = lcRendererMode();
      const nextMode = lcSetRendererMode(rmodeBtn.dataset.lcRmode);
      if (nextMode !== prevMode) {
        if (st.remoteRenderer) {
          if (nextMode === 'stream') {
            if (st.winOpen && st.winKey === 'lc:lan') window.warroomWindow?.toolControl?.('close');
            toast('已切到流模式，不再自动打开本机预览窗');
          } else {
            if (st.rendererViewUrl && !(st.winOpen && st.winKey === 'lc:lan')) {
              lcOpenRendererViewWindow(st);
            }
            toast('已切到本地窗口模式');
          }
        }
        st.key = '';
        renderLiveCoach(S.data);
      }
      return;
    }
    const rendererViewBtn = ev.target.closest('#lc-renderer-view');
    if (rendererViewBtn && !rendererViewBtn.disabled) {
      blurLcSearch();
      rendererViewBtn.blur();
      st.moreOpen = false;
      lcOpenRendererViewWindow(st);
      st.key = '';
      renderLiveCoach(S.data);
      return;
    }
    const clearBtn = ev.target.closest('#lc-search-clear');
    if (clearBtn) {
      blurLcSearch();
      st.queueFilter = '';
      st.key = '';
      renderLiveCoach(S.data);
      return;
    }
    const copyReplyBtn = ev.target.closest('[data-lc-copy-reply],[data-lc-copy-friend]');
    if (copyReplyBtn && !copyReplyBtn.disabled) {
      blurLcSearch();
      copyReplyBtn.blur();
      const r = st.remote;
      const wlist = Array.isArray(r?.waitingQueue) ? r.waitingQueue : [];
      const flist = Array.isArray(r?.friendQueue) ? r.friendQueue : [];
      let text = '';
      let okMsg = '';
      let markKey = '';
      let markLabel = '';
      if (copyReplyBtn.hasAttribute('data-lc-copy-friend')) {
        const charId = copyReplyBtn.dataset.lcCopyFriend || '';
        const fitem = flist.find((x) => x && String(x.char_id) === String(charId));
        if (!fitem) return;
        text = lcBuildQueueReplyText(fitem, wlist, Boolean(r?.autoMode), { pendingEntry: true, cutoffActive: Boolean(r?.cutoffActive) });
        if (fitem.stage === 'accepted') {
          okMsg = fitem.douyin ? `已复制「${fitem.name}」的催发请求提醒` : `已复制「${fitem.name}」的催发请求与抖音昵称提醒`;
          markKey = `r:${fitem.char_id}`;
          markLabel = '已催发';
        } else {
          okMsg = fitem.douyin ? `已复制「${fitem.name}」的排队与删好友说明` : `已复制「${fitem.name}」的排队与索要抖音昵称说明`;
          markKey = `f:${fitem.char_id}`;
          markLabel = '已通知';
        }
      } else {
        const targetId = copyReplyBtn.dataset.lcCopyReply || '';
        const item = wlist.find((x) => x && String(x.id) === String(targetId));
        if (!item) return;
        text = lcBuildQueueReplyText(item, wlist, Boolean(r?.autoMode), { cutoffActive: Boolean(r?.cutoffActive) });
        okMsg = item.active
          ? `已复制「${item.name}」的正在播放通知`
          : `已复制「${item.name}」的排队与删好友说明`;
        markKey = `w:${item.id}`;
        markLabel = '已通知';
      }
      if (!text) return;
      const onCopied = () => {
        if (markKey) {
          if (st.notifiedKeys.size > 400) st.notifiedKeys.clear();
          st.notifiedKeys.add(markKey);
        }
        copyReplyBtn.classList.add('lc-copy-btn', 'is-sent');
        if (markLabel) copyReplyBtn.textContent = markLabel;
        toast(okMsg);
      };
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(onCopied).catch(() => {
          try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            const ok = Boolean(document.execCommand('copy'));
            ta.remove();
            if (ok) onCopied();
            else toast(text);
          } catch { toast(text); }
        });
      } else {
        toast(text);
      }
      return;
    }
    const quickNoteBtn = ev.target.closest('[data-lc-quick-note]');
    if (quickNoteBtn && !quickNoteBtn.disabled) {
      blurLcSearch();
      quickNoteBtn.blur();
      const charId = String(quickNoteBtn.dataset.lcChar || '').trim();
      const note = String(quickNoteBtn.dataset.lcQuickNote || '').trim().slice(0, 32);
      const who = String(quickNoteBtn.dataset.lcName || '').trim();
      if (!charId || !note) return;
      lcApplyLocalNote({ charId, note });
      lcSendCmd({ type: 'set_note', char_id: charId, note });
      toast(who ? `已为「${who}」备注抖音名：${note}` : `已备注抖音名：${note}`);
      S.liveCoach.key = '';
      if (S.page === 'live_coach') renderLiveCoach(S.data);
      return;
    }
    const dockOpenBtn = ev.target.closest('[data-lc-dock-open]');
    if (dockOpenBtn && !dockOpenBtn.disabled) {
      blurLcSearch();
      dockOpenBtn.blur();
      lcOpenDockModal();
      return;
    }
    const dockPresetBtn = ev.target.closest('[data-lc-dock-preset]');
    if (dockPresetBtn && !dockPresetBtn.disabled) {
      blurLcSearch();
      dockPresetBtn.blur();
      const pid = dockPresetBtn.dataset.lcDockPreset;
      const cur = lcCurrentDock(S.liveCoach);
      const hit = (cur.presets || []).find((x) => x.id === pid);
      if (hit) {
        lcSaveDock({
          title: hit.title,
          tags: hit.tags,
          theme: hit.theme,
          notice: hit.notice,
          steps: hit.steps,
          presets: cur.presets,
        }, { toastMsg: `已切至底栏预设「${hit.name}」`, closeModal: false });
      }
      return;
    }
    const noteBtn = ev.target.closest('[data-lc-note-edit]');
    if (noteBtn && !noteBtn.disabled) {
      noteBtn.blur();
      lcOpenNoteModal({
        id: noteBtn.dataset.lcNoteId || '',
        charId: noteBtn.dataset.lcNoteChar || '',
        name: noteBtn.dataset.lcNoteName || '',
        note: noteBtn.dataset.lcNoteVal || '',
      });
      return;
    }
    const tryBtn = ev.target.closest('[data-lc-try]');
    if (tryBtn && !tryBtn.disabled) {
      blurLcSearch();
      tryBtn.blur();
      lcSendCmd({ type: 'set_try', target: tryBtn.dataset.lcTry || '' });
      return;
    }
    const cmdBtn = ev.target.closest('[data-lc-cmd]');
    if (cmdBtn && !cmdBtn.disabled) {
      blurLcSearch();
      cmdBtn.blur();
      const cmd = cmdBtn.dataset.lcCmd;
      const id = cmdBtn.dataset.lcId || '';
      const charId = cmdBtn.dataset.lcChar || '';
      if (st.moreOpen) {
        st.moreOpen = false;
        st.key = '';
        renderLiveCoach(S.data);
      }
      if (cmd === 'reset_session' || cmd === 'clear_all') {
        lcOpenConfirmModal(cmd);
        return;
      }
      const map = {
        next: { type: 'next' },
        confirm: { type: 'confirm' },
        refresh: { type: 'refresh' },
        skip_ceremony: { type: 'skip_ceremony' },
        view_roster: { type: 'set_view', view: 'roster' },
        view_gap: { type: 'set_view', view: 'gap' },
        toggle_gap_sim: { type: 'toggle_gap_sim' },
        top_5: { type: 'set_top', top: 5 },
        top_4: { type: 'set_top', top: 4 },
        top_3: { type: 'set_top', top: 3 },
        toggle_layout: { type: 'toggle_layout' },
        toggle_wander: { type: 'toggle_wander' },
        clear_must: { type: 'set_must', hero: null },
        toggle_mask: { type: 'toggle_mask' },
        toggle_pure: { type: 'toggle_pure' },
        toggle_auto: { type: 'toggle_auto' },
        toggle_cutoff: { type: 'toggle_cutoff' },
        toggle_guide: { type: 'toggle_guide' },
        copy: { type: 'copy' },
        goal_minus: { type: 'goal_delta', delta: -10 },
        goal_plus: { type: 'goal_delta', delta: 10 },
        select_card: { type: 'select_card', id, isHistory: false },
        select_history: { type: 'select_card', id, isHistory: true },
        promote_card: { type: 'promote_card', id },
        requeue_card: { type: 'requeue_card', id },
        complete_card: { type: 'complete_card', id },
        skip_card: { type: 'skip_card', id },
        remove_friend: { type: 'remove_friend', char_id: charId },
        delete_card: { type: 'delete_card', id },
      };
      if (map[cmd]) lcSendCmd(map[cmd]);
    }
  });
  document.addEventListener('pointerdown', (ev) => {
    if (S.page !== 'live_coach') return;
    if (ev.target && ev.target.closest && ev.target.closest('select')) return;
    const root = $('live-coach-root');
    if (root && root.contains(ev.target)) S.liveCoach.pointerDown = true;
  }, true);
  const clearLcPointer = () => {
    if (!S.liveCoach.pointerDown) return;
    S.liveCoach.pointerDown = false;
    setTimeout(() => {
      if (S.page === 'live_coach' && S.liveCoach.deferredRender && !S.liveCoach.pointerDown) {
        S.liveCoach.key = '';
        renderLiveCoach(S.data);
      }
    }, 0);
  };
  document.addEventListener('pointerup', clearLcPointer, true);
  document.addEventListener('pointercancel', clearLcPointer, true);
  window.addEventListener('blur', clearLcPointer);

  document.addEventListener('keydown', (ev) => {
    if (S.page !== 'live_coach' || (!S.liveCoach.winOpen && !S.liveCoach.remoteOnly)) return;
    if (ev.isComposing || ev.keyCode === 229) return;
    if (document.querySelector('.modal-mask:not([hidden])')) return;
    if (['lc-queue-search', 'lc-must-select'].includes(ev.target?.id) && ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      ev.target.blur();
      return;
    }
    if (isEditableTarget(ev.target) || ev.target?.tagName === 'SELECT') return;
    const k = String(ev.key || '').toLowerCase();
    const noMod = !ev.ctrlKey && !ev.metaKey && !ev.altKey;
    if (S.liveCoach.winOpen && (!S.liveCoach.remoteOnly || S.liveCoach.remoteRenderer)) {
      if (k === 'f11') {
        ev.preventDefault();
        ev.stopPropagation();
        window.warroomWindow?.toolControl?.('fullscreen');
        return;
      }
      if (noMod && k === 'f') {
        ev.preventDefault();
        ev.stopPropagation();
        window.warroomWindow?.toolControl?.('focus');
        return;
      }
      if (noMod && k === 's' && S.liveCoach.displays > 1) {
        ev.preventDefault();
        ev.stopPropagation();
        window.warroomWindow?.toolControl?.('next_screen');
        return;
      }
    }
    const r = S.liveCoach.remote;
    if (!r || r.unauthorized || r.standby) return;
    const hasCard = Boolean(r.current);
    const waitList = Array.isArray(r.waitingQueue) ? r.waitingQueue : [];
    if (noMod && ev.code === 'Space') {
      ev.preventDefault();
      ev.stopPropagation();
      if (r.analyzing) {
        lcSendCmd({ type: 'skip_ceremony' });
      } else {
        lcSendCmd({ type: 'set_view', view: r.view === 'gap' ? 'roster' : 'gap' });
      }
    } else if (noMod && ev.key === 'Enter') {
      ev.preventDefault();
      ev.stopPropagation();
      if ((hasCard || waitList.length) && !r.advancing) lcSendCmd({ type: 'next' });
    } else if (noMod && k === 'k') {
      ev.preventDefault();
      if (hasCard) lcSendCmd({ type: 'confirm' });
    } else if (noMod && k === 'r') {
      ev.preventDefault();
      if (!r.loading) lcSendCmd({ type: 'refresh', force: Boolean(ev.shiftKey) });
    } else if (noMod && k === 'b') {
      ev.preventDefault();
      if (hasCard) lcSendCmd({ type: 'toggle_gap_sim' });
    } else if (noMod && k === 'h') {
      ev.preventDefault();
      lcSendCmd({ type: 'toggle_pure' });
    } else if (noMod && k === 'a') {
      ev.preventDefault();
      ev.stopPropagation();
      lcSendCmd({ type: 'toggle_auto' });
    } else if (noMod && k === 'v' && (!S.liveCoach.remoteOnly || S.liveCoach.remoteRenderer)) {
      ev.preventDefault();
      lcSendCmd({ type: 'toggle_layout' });
    } else if (noMod && k === 'w') {
      ev.preventDefault();
      lcSendCmd({ type: 'toggle_wander' });
    } else if (noMod && k === 'm') {
      ev.preventDefault();
      lcSendCmd({ type: 'toggle_mask' });
    } else if (noMod && k === 'j') {
      ev.preventDefault();
      lcSendCmd({ type: 'toggle_cutoff' });
    } else if (noMod && k === 'g' && !S.liveCoach.remoteOnly) {
      ev.preventDefault();
      lcSendCmd({ type: 'toggle_guide' });
    } else if (noMod && (ev.key === '5' || ev.key === '4' || ev.key === '3')) {
      ev.preventDefault();
      lcSendCmd({ type: 'set_top', top: Number(ev.key) });
    } else if (noMod && (ev.key === '-' || ev.code === 'Minus' || ev.code === 'NumpadSubtract')) {
      ev.preventDefault();
      lcSendCmd({ type: 'goal_delta', delta: -10 });
    } else if (noMod && (ev.key === '+' || ev.key === '=' || ev.code === 'Equal' || ev.code === 'NumpadAdd')) {
      ev.preventDefault();
      lcSendCmd({ type: 'goal_delta', delta: 10 });
    } else if (noMod && k === 'c' && r.allowCopy && hasCard && !S.liveCoach.remoteOnly) {
      ev.preventDefault();
      lcSendCmd({ type: 'copy' });
    } else if (noMod && k === 'q') {
      ev.preventDefault();
      const st = S.liveCoach;
      const order = ['friends', 'waiting', 'history'];
      const curIdx = order.indexOf(st.queueTab);
      st.queueTab = order[(curIdx + 1) % order.length];
      st.queueFilter = '';
      st.key = '';
      renderLiveCoach(S.data);
      if (st.queueTab === 'history' && (st.remoteOnly || lcIsLocalDelegated(st))) lcEnsureHistoryLoaded();
    } else if (noMod && k === 'l') {
      ev.preventDefault();
      const st = S.liveCoach;
      st.queueTab = st.queueTab === 'history' ? 'friends' : 'history';
      st.queueFilter = '';
      st.key = '';
      renderLiveCoach(S.data);
      if (st.queueTab === 'history' && (st.remoteOnly || lcIsLocalDelegated(st))) lcEnsureHistoryLoaded();
    } else if (noMod && k === 'p') {
      ev.preventDefault();
      const st = S.liveCoach;
      st.showPendingFriends = !st.showPendingFriends;
      st.queueTab = 'friends';
      st.queueFilter = '';
      st.key = '';
      renderLiveCoach(S.data);
    } else if (noMod && ev.key === '/') {
      ev.preventDefault();
      const inp = $('lc-queue-search');
      if (inp) {
        inp.focus({ preventScroll: true });
        inp.select();
      }
    }
  }, true);
}

document.addEventListener('change', async (event) => {
  if (event.target.id === 'lc-must-select') {
    const raw = String(event.target.value || '').trim();
    const hero = /^\d+$/.test(raw) ? Number(raw) : null;
    S.liveCoach.pointerDown = false;
    event.target.blur();
    lcSendCmd({ type: 'set_must', hero });
    if (S.page === 'live_coach' && S.liveCoach.deferredRender) {
      S.liveCoach.deferredRender = false;
      S.liveCoach.key = '';
      renderLiveCoach(S.data);
    }
    return;
  }
  if (event.target.matches?.('[data-prole-select]')) {
    selectPersonalRole(Number(event.target.value));
    return;
  }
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
    const result = await act('set_notice_pref', { key: input.dataset.pref, value });
    if (result?.partial) toast('部分账号未保存成功，程序会自动重试。', true);
    else toast('提醒设置已保存');
  } catch { /* shown */ } finally {
    S.prefsKey = '';  // drawn again from what was saved (or what was there before)
    render();
  }
});

$('set-theme').addEventListener('change', (e) => { store.set('theme', e.target.value); setTheme(e.target.value); });
$('set-capture-backend').addEventListener('change', (e) => {
  const value = e.target.value;
  act('set_setting', { name: 'capture_backend', value }).then(() => toast(S.data.tokens.length
    ? '已切换抓包方式，正在重新启动上报' : '已保存，添加账号后使用')).catch(() => render());
});
$('set-autostart').addEventListener('change', (e) => act('set_setting', { name: 'autostart', value: e.target.checked }).catch(() => {}));
$('set-keep').addEventListener('change', (e) => act('set_setting', { name: 'keep_running', value: e.target.checked }).catch(() => {}));
$('pick-dumpcap').addEventListener('click', (e) => withBusy(e.currentTarget, '等待选择', async () => {
  const path = await act('pick_dumpcap');
  if (path) {
    const usingBuiltIn = S.data.settings.capture_backend === 'pktmon';
    toast(usingBuiltIn ? '路径已保存。要使用 Wireshark，请切换抓包方式。' : '路径已保存，下次启动上报时使用。');
    if (!usingBuiltIn && S.data.tokens.length && ['stopped', 'error'].includes(S.data.capture.state)) await act('start');
  }
}).catch(() => {}));
$('forget-dumpcap').addEventListener('click', () => act('forget_dumpcap').then(() => toast('已恢复自动查找，下次启动上报时使用。')).catch(() => {}));
$('install-wireshark').addEventListener('click', (e) => withBusy(e.currentTarget, '正在打开', () => act('open_installer')).then(installerResult).catch(() => {}));
$('check-update').addEventListener('click', (e) => withBusy(e.currentTarget, '检查中', async () => {
  S.updateMessage = '正在检查更新…';
  try {
    const result = await act('check_update', {}, { quiet: true });
    S.updateMessage = result.repair || (result.newer ? `有新版本 ${result.latest}` : '已经是最新版本');
  } catch (error) {
    S.updateMessage = error.message;
    if (S.data.update || S.data.load_failed) toast(error.message, true);
  }
  render();
}));
$('send-diag').addEventListener('click', (e) => withBusy(e.currentTarget, '发送中', async () => {
  const sent = await act('send_diagnostics');
  toast(`已发送给管理员（编号 ${sent.id}）`);
}).catch(() => {}));
$('copy-diag').addEventListener('click', (e) => withBusy(e.currentTarget, '收集中', async () => {
  const text = await act('diagnostics');
  try { await navigator.clipboard.writeText(text); toast('诊断信息已复制，粘贴发给管理员即可'); }
  catch { toast('未能写入剪贴板，请检查复制权限后重试。', true); }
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
document.addEventListener('error', (event) => {
  const el = event.target;
  if (!el || el.tagName !== 'IMG') return;
  if (el.classList?.contains('sc-hero-img')) {
    el.classList.add('sc-fallback-hidden');
    el.previousElementSibling?.classList?.remove('sc-fallback-hidden');
  } else if (el.classList?.contains('sc-tactic-img')) {
    el.classList.add('sc-fallback-hidden');
    el.nextElementSibling?.classList?.remove('sc-fallback-hidden');
  } else if (el.classList?.contains('must-av')) {
    el.classList.add('sc-fallback-hidden');
  }
}, true);

document.addEventListener('input', (event) => {
  if (event.target?.id !== 'must-hero-search') return;
  const view = S.personal.recommend;
  view.mustFilter = event.target.value;
  const grid = $('must-hero-grid');
  const must = view.data?.showcase?.must;
  if (grid && must) {
    grid.innerHTML = renderMustHeroItems(Array.isArray(must.options) ? must.options : [], must.selected || null, view.mustFilter);
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && S.page === 'recommend' && S.personal.recommend.mustOpen) {
    S.personal.recommend.mustOpen = false;
    S.personal.recommend.mustFilter = '';
    renderPersonal('recommend');
  }
});

document.querySelectorAll('[data-icon]').forEach((node) => { node.innerHTML = icon(node.dataset.icon); });
// Notices are what the window is for (2026-10-14 user): it opens on them; what needs doing
// elsewhere (an account to fix, the capture stopped) is a banner above them with a way there.
window.addEventListener('hashchange', () => {  // a top-of-screen banner was clicked
  const page = location.hash.slice(1);
  if (!PAGES[page] || page === S.page) return;
  if (!noticesEnabled(S.data) && (page === 'notices' || page === 'prefs' || page === 'phone')) return;
  if (page === 'live_coach' && (!S.data || !liveCoachAccounts(S.data).length)) return;
  show(page);
});
const rawHash = location.hash.slice(1);
const first = rawHash && PAGES[rawHash] ? rawHash : 'overview';
if (rawHash && rawHash !== 'notices' && rawHash !== 'overview' && PAGES[rawHash]) S.userNavigated = true;
show(first, { auto: true });
refresh();
connect();
if (!MINI) {
  // Lightweight local 1s countdown text tick for remote standby screen (zero DOM rebuild, zero network)
  setInterval(() => {
    if (S.page !== 'live_coach') return;
    const r = S.liveCoach.remote;
    if (!r || !r.autoMode || r.autoPhase !== 'standby' || !(Number(r.autoStandbyUntil) > 0)) return;
    const lbl = lcAutoPhaseLabel(r);
    const badge = $('lc-auto-badge');
    if (badge && badge.textContent !== lbl) badge.textContent = lbl;
    const btnLbl = $('lc-auto-btn-lbl');
    const nextBtnTxt = `${lbl} · 停止`;
    if (btnLbl && btnLbl.textContent !== nextBtnTxt) btnLbl.textContent = nextBtnTxt;
  }, 1000);
}
