// The windows of 率土战局: they show the pages the program serves on 127.0.0.1, nothing else.
//
// Started by the program (stzb_warroom/winsys.py) as `<this> <page url> --profile=<folder>`, with
// `--banner-only` for the top-of-screen banners alone. Links to other sites open in the player's own
// browser; the pages get no Node and no permission but copying. One process per profile: a second
// start hands its url to the first, which loads it (the program may have restarted) and comes to the
// front, or starts the banners. The banners outlive the main window: the program keeps running when
// it is closed, and a notice is wanted most while playing.

const { app, BrowserWindow, clipboard, Menu, ipcMain, screen, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const PAGE = /^http:\/\/127\.0\.0\.1:\d+\//;
const BANNER_WIDTH = 640;  // with the room for the shadow (2026-11-02 user: 440 was too narrow for the text)
const args = process.argv.slice(1);
let pageUrl = args.find((arg) => PAGE.test(arg));
const toolOnly = args.includes('--tool-only');
const profile = (args.find((arg) => arg.startsWith('--profile=')) || '').slice('--profile='.length);
const toolProfile = (args.find((arg) => arg.startsWith('--tool-profile=')) || '').slice('--tool-profile='.length);
const toolStorePath = (args.find((arg) => arg.startsWith('--tool-store=')) || '').slice('--tool-store='.length);
const diagLog = (args.find((arg) => arg.startsWith('--diag-log=')) || '').slice('--diag-log='.length);
const bannerOnly = args.includes('--banner-only');

function sanitizeDiag(text) {
  return String(text || '')
    .replace(/([#?&][a-z]=)[^&\s"']+/gi, '$1***')
    .replace(/sta_[A-Za-z0-9_-]{8,}/g, 'sta_***')
    .replace(/\b[a-z]{2,4}_[A-Za-z0-9_-]{12,}/g, '***')
    .replace(/[\r\n]+/g, ' | ')
    .slice(0, 300);
}

function trace(message) {
  if (!diagLog) return;
  try {
    const stamp = new Date().toISOString().slice(11, 23);
    fs.appendFileSync(diagLog, `${stamp} ${sanitizeDiag(message)}\n`, 'utf8');
  } catch {
    // Diagnostics logging must never block window startup.
  }
}

trace(`boot pid=${process.pid} electron=${process.versions.electron || '-'} chrome=${process.versions.chrome || '-'} banner=${bannerOnly ? 1 : 0} tool=${toolOnly ? 1 : 0} profile=${profile ? 1 : 0}`);

process.on('uncaughtException', (err) => {
  const detail = err && (err.stack || err.message) ? (err.stack || err.message) : String(err);
  trace(`uncaughtException: ${detail}`);
  console.error(`uncaughtException: ${sanitizeDiag(detail)}`);
  app.exit(5);
});

process.on('unhandledRejection', (reason) => {
  const detail = reason && (reason.stack || reason.message) ? (reason.stack || reason.message) : String(reason);
  trace(`unhandledRejection: ${detail}`);
  console.error(`unhandledRejection: ${sanitizeDiag(detail)}`);
});

if (!pageUrl && !toolOnly) {
  trace('exit: missing pageUrl');
  app.exit(2);
}
if (toolOnly && toolProfile) app.setPath('userData', toolProfile);
else if (profile) app.setPath('userData', profile);
let origin = pageUrl && new URL(pageUrl).origin;  // the program's, which a restart changes
const icon = process.platform === 'win32'
  ? [path.join(__dirname, 'icon.ico'), path.join(__dirname, '..', 'stzb_warroom', 'ui', 'icon.ico')]
      .find((candidate) => fs.existsSync(candidate))
  : undefined;

let window = null;
let banner = null;
let mini = null;
let toolWindow = null;
let toolKey = '';
let toolKind = 'official';
let toolWindowOrigin = '';
let toolLayout = 'landscape';
let toolExactPhys = null;
let toolReplacing = false;
let toolBorderlessFs = false;
let toolSavedBounds = null;
// In main process: isolated child Electron process hosting the livestream canvas so its GPU/Viz
// compositor and Windows DWM VSync never block or stall the main window across dual displays.
let toolProc = null;
let toolProcReady = false;
let toolPending = [];
let toolLastStatus = { open: false, fullscreen: false, key: '', layout: 'landscape', displays: 1 };

function openOutside(url) {
  if (/^https?:\/\//.test(url)) shell.openExternal(url);
}

function create() {
  let shown = false;
  trace('create-window');
  window = new BrowserWindow({
    width: 1052, height: 662, minWidth: 720, minHeight: 520, title: '工作台', icon,  // an office chat app's size (2026-10-29 user)
    show: false, autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false,
      preload: path.join(__dirname, 'window-preload.js'),
    },
  });
  window.once('ready-to-show', () => { shown = true; trace('ready-to-show'); window.show(); });
  window.webContents.on('did-finish-load', () => { trace('did-finish-load'); });
  window.webContents.on('did-fail-load', (_event, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return;  // -3 is ERR_ABORTED (redirect / navigation replace)
    const msg = `did-fail-load: ${code} ${desc} ${String(url || '').split('?')[0]}`;
    trace(msg);
    console.error(msg);
    if (!shown && !banner && !mini) app.exit(3);
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    const msg = `render-process-gone: ${details.reason} (${details.exitCode})`;
    trace(msg);
    console.error(msg);
    if (!shown && details.reason !== 'clean-exit' && !banner && !mini) app.exit(4);
  });
  window.webContents.on('console-message', (_event, level, message) => {
    if (level >= 3) trace(`console-error: ${message}`);
  });
  window.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
  window.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) { event.preventDefault(); openOutside(url); }
  });
  window.on('closed', () => { window = null; });
  window.loadURL(pageUrl);
}

function bannerUrl() {
  const url = new URL(pageUrl);
  url.pathname = '/banner';
  return url.href;
}

// Above other windows, a borderless game's too, and never taking the focus from it.
function createBanner() {
  if (banner) return;
  banner = new BrowserWindow({
    width: BANNER_WIDTH, height: 120, show: false, frame: false, transparent: true, hasShadow: false, thickFrame: false,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, focusable: false, alwaysOnTop: true, title: '工作台通知', icon,
    webPreferences: {
      contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false,
      backgroundThrottling: false,  // it waits for notices while hidden
      preload: path.join(__dirname, 'banner-preload.js'),
    },
  });
  banner.setAlwaysOnTop(true, 'screen-saver');
  banner.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  banner.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });
  banner.on('closed', () => { banner = null; });
  banner.loadURL(bannerUrl());
}

// The notices alone in a small window kept above the game, to read while playing without going
// back and forth (2026-11-08 player: with a dozen armies coming the list did not fit). It is moved
// and sized like any window, and comes back where it was left. Its size is of what it shows (a
// notice's whole row of a raid of real armies, measured 2026-11-08), not of its frame.
const MINI_SIZE = { width: 480, height: 600 };  // 到达、阵容、玩家、推荐 (app.js leaves out 来源 and 最近兵力)
const MINI_MIN = { width: 360, height: 200 };
const miniFile = () => path.join(app.getPath('userData'), 'notices-window.json');
const TOOL_SPEC = {
  landscape: { size: { width: 1280, height: 720 }, min: { width: 960, height: 540 }, ratio: 16 / 9 },
  classic43: { size: { width: 1080, height: 810 }, min: { width: 720, height: 540 }, ratio: 4 / 3 },
  portrait: { size: { width: 540, height: 960 }, min: { width: 360, height: 640 }, ratio: 9 / 16 },
};
const toolFile = () => toolStorePath || path.join(app.getPath('userData'), 'tool-window.json');

function normalizeToolLayout(raw) {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'portrait' || val === '9:16' || val === '916') return 'portrait';
  if (val === 'classic43' || val === '43' || val === '4:3') return 'classic43';
  return 'landscape';
}

function fitToolSize(reqW, reqH, layout, workArea) {
  const mode = normalizeToolLayout(layout);
  const spec = TOOL_SPEC[mode];
  const maxW = Math.max(spec.min.width, Math.floor(workArea.width));
  const maxH = Math.max(spec.min.height, Math.floor(workArea.height));
  if (mode === 'portrait') {
    const capH = Math.min(maxH, Math.floor(maxW / spec.ratio));
    const h = Math.max(spec.min.height, Math.min(capH, Math.round(reqH || spec.size.height)));
    const w = Math.max(spec.min.width, Math.min(maxW, Math.round(h * spec.ratio)));
    return { width: w, height: h };
  }
  const capW = Math.min(maxW, Math.floor(maxH * spec.ratio));
  const w = Math.max(spec.min.width, Math.min(capW, Math.round(reqW || spec.size.width)));
  const h = Math.max(spec.min.height, Math.min(maxH, Math.round(w / spec.ratio)));
  return { width: w, height: h };
}

function toolFullscreenBounds(layout, display) {
  const mode = normalizeToolLayout(layout);
  const spec = TOOL_SPEC[mode];
  const target = display || screen.getPrimaryDisplay();
  const b = target.bounds;
  if (mode === 'portrait' || mode === 'classic43') {
    let h = b.height;
    let w = Math.round(h * spec.ratio);
    if (w > b.width) {
      w = b.width;
      h = Math.round(w / spec.ratio);
    }
    return {
      x: b.x + Math.round((b.width - w) / 2),
      y: b.y + Math.round((b.height - h) / 2),
      width: w,
      height: h,
    };
  }
  let w = b.width;
  let h = Math.round(w / spec.ratio);
  if (h > b.height) {
    h = b.height;
    w = Math.round(h * spec.ratio);
  }
  return {
    x: b.x + Math.round((b.width - w) / 2),
    y: b.y + Math.round((b.height - h) / 2),
    width: w,
    height: h,
  };
}

function defaultToolBounds(layout, display) {
  const mode = normalizeToolLayout(layout);
  const target = display || screen.getPrimaryDisplay();
  const wa = target.workArea;
  const spec = TOOL_SPEC[mode];
  let wantH = spec.size.height;
  let wantW = spec.size.width;
  if (mode === 'portrait') {
    wantH = Math.max(spec.min.height, wa.height);
    wantW = Math.round(wantH * spec.ratio);
  } else if (mode === 'classic43') {
    wantH = Math.min(1080, Math.max(spec.size.height, Math.round(wa.height * 0.92)));
    wantW = Math.round(wantH * spec.ratio);
  }
  const sz = fitToolSize(wantW, wantH, mode, wa);
  return {
    x: wa.x + Math.max(0, Math.round((wa.width - sz.width) / 2)),
    y: wa.y + Math.max(0, Math.round((wa.height - sz.height) / 2)),
    width: sz.width,
    height: sz.height,
  };
}

function readToolStore() {
  try {
    const raw = JSON.parse(fs.readFileSync(toolFile(), 'utf8'));
    if (!raw || typeof raw !== 'object') return {};
    if (Number.isFinite(raw.width) && Number.isFinite(raw.height)) {
      return { landscape: raw };
    }
    return raw;
  } catch {
    return {};
  }
}

function writeToolBounds(layout, b) {
  try {
    const store = readToolStore();
    store[layout] = { x: b.x, y: b.y, width: b.width, height: b.height, v: 2 };
    fs.writeFileSync(toolFile(), JSON.stringify(store));
  } catch { /* ignore */ }
}

function miniUrl() {
  const url = new URL(pageUrl);
  url.pathname = '/';
  url.hash = '';
  url.searchParams.set('mini', '1');
  return url.href;
}

function miniBounds() {
  const fallback = { ...MINI_SIZE };
  try {
    const saved = JSON.parse(fs.readFileSync(miniFile(), 'utf8'));
    const bounds = { x: saved.x, y: saved.y, width: Math.max(MINI_MIN.width, saved.width), height: Math.max(MINI_MIN.height, saved.height) };
    if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return fallback;
    // Still on a screen (one may have been unplugged since): else where windows open.
    const { workArea } = screen.getDisplayMatching(bounds);
    const seen = Math.min(bounds.x + bounds.width, workArea.x + workArea.width) - Math.max(bounds.x, workArea.x) >= 80
      && bounds.y >= workArea.y - 8 && bounds.y < workArea.y + workArea.height - 40;
    return seen ? bounds : fallback;
  } catch { return fallback; }
}

function keepMiniOnTop() {
  if (mini && !mini.isMinimized()) mini.setAlwaysOnTop(true, 'screen-saver');  // a game gone fullscreen may have taken the top
}

function openMini() {
  if (mini) {
    if (mini.isMinimized()) mini.restore();
    keepMiniOnTop();
    return mini.show();
  }
  mini = new BrowserWindow({
    ...miniBounds(), useContentSize: true, minWidth: MINI_MIN.width, minHeight: MINI_MIN.height, title: '通知 · 置顶', icon,
    show: false, autoHideMenuBar: true, minimizable: true, maximizable: false, fullscreenable: false, alwaysOnTop: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false },
  });
  keepMiniOnTop();
  mini.once('ready-to-show', () => mini.showInactive());  // the game keeps the keyboard
  mini.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
  mini.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) { event.preventDefault(); openOutside(url); }
  });
  mini.on('blur', keepMiniOnTop);
  const timer = setInterval(keepMiniOnTop, 3000);
  let saving = null;
  const save = () => {
    clearTimeout(saving);
    saving = setTimeout(() => {
      if (!mini || mini.isMinimized()) return;
      const [x, y] = mini.getPosition(), [width, height] = mini.getContentSize();
      try { fs.writeFileSync(miniFile(), JSON.stringify({ x, y, width, height })); } catch { /* kept where it was */ }
    }, 500);
  };
  mini.on('moved', save);
  mini.on('resized', save);
  mini.on('closed', () => { clearInterval(timer); clearTimeout(saving); mini = null; });
  mini.loadURL(miniUrl());
}

function toolBounds(layout = 'landscape', preferredDisplay = null) {
  const mode = normalizeToolLayout(layout);
  const fallback = defaultToolBounds(mode, preferredDisplay);
  try {
    const saved = readToolStore()[mode];
    if (!saved || ![saved.x, saved.y, saved.width, saved.height].every(Number.isFinite)) return fallback;
    const disp = preferredDisplay || screen.getDisplayMatching({
      x: saved.x, y: saved.y, width: Math.max(100, saved.width), height: Math.max(100, saved.height),
    });
    if (mode === 'portrait' && saved.v !== 2) {
      return defaultToolBounds(mode, disp);
    }
    const wa = disp.workArea;
    const sz = fitToolSize(saved.width, saved.height, mode, wa);
    const x = Math.min(Math.max(wa.x, Math.round(saved.x)), wa.x + Math.max(0, wa.width - sz.width));
    const y = Math.min(Math.max(wa.y, Math.round(saved.y)), wa.y + Math.max(0, wa.height - sz.height));
    return { x, y, width: sz.width, height: sz.height };
  } catch {
    return fallback;
  }
}

function sendToolWindowStatus() {
  const displays = screen.getAllDisplays().length;
  if (toolOnly) {
    const open = Boolean(toolWindow && !toolWindow.isDestroyed());
    const status = {
      open,
      fullscreen: Boolean(open && toolBorderlessFs),
      key: open ? toolKey : '',
      layout: open ? toolLayout : 'landscape',
      displays,
    };
    if (typeof process.send === 'function' && process.connected) {
      try { process.send({ type: 'status', status }); } catch { /* parent gone */ }
    }
    return;
  }
  if (!window || window.isDestroyed()) return;
  const alive = Boolean(toolProc && !toolProc.killed && toolProc.exitCode === null);
  const open = alive && Boolean(toolLastStatus.open);
  window.webContents.send('tool-window-status', {
    open,
    fullscreen: Boolean(open && toolLastStatus.fullscreen),
    key: open ? String(toolLastStatus.key || '') : '',
    layout: open ? normalizeToolLayout(toolLastStatus.layout) : 'landscape',
    displays,
  });
}

function sendToToolProc(msg) {
  if (!toolProc || toolProc.killed || toolProc.exitCode !== null) return false;
  if (!toolProcReady) {
    if (msg.type === 'open') {
      toolPending = toolPending.filter((item) => item.type !== 'open');
    }
    if (toolPending.length < 32) toolPending.push(msg);
    return true;
  }
  try {
    toolProc.send(msg);
    return true;
  } catch {
    return false;
  }
}

function stopToolProc() {
  const proc = toolProc;
  toolProc = null;
  toolProcReady = false;
  toolPending = [];
  toolLastStatus = { open: false, fullscreen: false, key: '', layout: 'landscape', displays: 1 };
  if (!proc || proc.killed || proc.exitCode !== null) return;
  try { proc.send({ type: 'quit' }); } catch { /* ignore */ }
  setTimeout(() => {
    try {
      if (!proc.killed && proc.exitCode === null) proc.kill();
    } catch { /* ignore */ }
  }, 600);
}

function ensureToolProc() {
  if (toolProc && !toolProc.killed && toolProc.exitCode === null) return toolProc;
  const entryArgs = app.isPackaged ? [] : [process.argv[1] || __filename];
  const toolUserDir = path.join(app.getPath('userData'), 'tool-profile');
  const childArgs = [
    ...entryArgs,
    '--tool-only',
    `--tool-profile=${toolUserDir}`,
    `--tool-store=${toolFile()}`,
  ];
  if (diagLog) childArgs.push(`--diag-log=${diagLog}`);
  toolProcReady = false;
  toolPending = [];
  trace('spawn-tool-proc');
  const child = spawn(process.execPath, childArgs, {
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    env: { ...process.env },
    windowsHide: false,
  });
  toolProc = child;
  child.on('message', (msg) => {
    if (toolProc !== child || !msg || typeof msg !== 'object') return;
    if (msg.type === 'ready') {
      toolProcReady = true;
      const queued = toolPending;
      toolPending = [];
      for (const item of queued) sendToToolProc(item);
      return;
    }
    if (msg.type === 'status' && msg.status && typeof msg.status === 'object') {
      toolLastStatus = {
        open: Boolean(msg.status.open),
        fullscreen: Boolean(msg.status.fullscreen),
        key: String(msg.status.key || ''),
        layout: normalizeToolLayout(msg.status.layout),
        displays: Number(msg.status.displays) || screen.getAllDisplays().length,
      };
      sendToolWindowStatus();
    } else if (msg.type === 'state' && msg.state && typeof msg.state === 'object') {
      if (window && !window.isDestroyed()) window.webContents.send('tool-state', msg.state);
    } else if (msg.type === 'toast' && typeof msg.msg === 'string' && msg.msg.trim()) {
      if (window && !window.isDestroyed()) window.webContents.send('tool-toast', msg.msg.trim().slice(0, 160));
    }
  });
  child.on('error', (err) => {
    trace(`tool-proc-error: ${err && err.message ? err.message : String(err)}`);
    if (toolProc === child) {
      toolProc = null;
      toolProcReady = false;
      toolPending = [];
      toolLastStatus = { open: false, fullscreen: false, key: '', layout: 'landscape', displays: 1 };
      sendToolWindowStatus();
    }
  });
  child.on('exit', (code, signal) => {
    trace(`tool-proc-exit code=${code} signal=${signal || '-'}`);
    if (toolProc === child) {
      toolProc = null;
      toolProcReady = false;
      toolPending = [];
      toolLastStatus = { open: false, fullscreen: false, key: '', layout: 'landscape', displays: 1 };
      sendToolWindowStatus();
    }
  });
  return child;
}

function isPrivateIPv4(host) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(host || ''));
  if (!m) return false;
  const o = m.slice(1).map((x) => Number(x));
  if (o.some((n) => n < 0 || n > 255)) return false;
  return o[0] === 10 || o[0] === 127 || (o[0] === 172 && o[1] >= 16 && o[1] <= 31) || (o[0] === 192 && o[1] === 168);
}

function classifyToolUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ''));
  } catch {
    return null;
  }
  if (parsed.protocol === 'https:' && !parsed.port && parsed.pathname === '/live'
      && parsed.hostname.toLowerCase() === ALLOWED_TOOL_HOST) {
    return { parsed, kind: 'official' };
  }
  if (parsed.protocol === 'http:' && parsed.port && !parsed.username && !parsed.password
      && parsed.pathname === '/view' && !parsed.search && !parsed.hash && isPrivateIPv4(parsed.hostname)) {
    const port = Number(parsed.port);
    if (Number.isInteger(port) && port >= 1 && port <= 65535) {
      return { parsed, kind: 'lan_view' };
    }
  }
  return null;
}

function exactPhysBoundsDip(physW, physH, display) {
  const target = display || screen.getPrimaryDisplay();
  const scale = target.scaleFactor || 1;
  const wantW = Math.max(320, Math.round(physW / scale));
  const wantH = Math.max(240, Math.round(physH / scale));
  const ref = (wantW <= target.workArea.width && wantH <= target.workArea.height) ? target.workArea : target.bounds;
  let w = wantW;
  let h = wantH;
  if (w > ref.width || h > ref.height) {
    const ratio = physW / physH;
    w = Math.min(wantW, ref.width);
    h = Math.round(w / ratio);
    if (h > ref.height) {
      h = ref.height;
      w = Math.round(h * ratio);
    }
  }
  w = Math.max(320, Math.min(ref.width, w));
  h = Math.max(240, Math.min(ref.height, h));
  return {
    x: ref.x + Math.max(0, Math.round((ref.width - w) / 2)),
    y: ref.y + Math.max(0, Math.round((ref.height - h) / 2)),
    width: w,
    height: h,
  };
}

function openToolInMain(rawUrl, title, key = '', reload = false, layout = 'landscape', physW = 0, physH = 0) {
  const hit = classifyToolUrl(rawUrl);
  if (!hit) return;
  ensureToolProc();
  sendToToolProc({
    type: 'open',
    url: hit.parsed.href,
    title: String(title || '工作台').slice(0, 40),
    key: String(key || ''),
    reload: Boolean(reload),
    layout: normalizeToolLayout(layout),
    physW: Number(physW) > 0 ? Math.round(Number(physW)) : 0,
    physH: Number(physH) > 0 ? Math.round(Number(physH)) : 0,
  });
}

function controlToolInMain(action) {
  const act = String(action || '');
  if (!toolProc || toolProc.killed || toolProc.exitCode !== null) {
    toolLastStatus = { open: false, fullscreen: false, key: '', layout: 'landscape', displays: 1 };
    sendToolWindowStatus();
    return;
  }
  sendToToolProc({ type: 'control', action: act });
}

function applyToolLayout(nextLayout) {
  const mode = normalizeToolLayout(nextLayout);
  const prev = toolLayout;
  toolLayout = mode;
  if (!toolWindow || toolWindow.isDestroyed()) {
    sendToolWindowStatus();
    return;
  }
  const spec = TOOL_SPEC[mode];
  const curDisplay = screen.getDisplayMatching(toolWindow.getBounds());
  if (toolBorderlessFs) {
    const fsBounds = toolFullscreenBounds(mode, curDisplay);
    toolWindow.setResizable(true);
    toolWindow.setMinimumSize(Math.min(spec.min.width, fsBounds.width), Math.min(spec.min.height, fsBounds.height));
    toolWindow.setAspectRatio(0);
    toolWindow.setBounds(fsBounds);
    toolWindow.setResizable(false);
  } else {
    toolWindow.setMinimumSize(spec.min.width, spec.min.height);
    const cur = toolWindow.getBounds();
    const curRatio = cur.width / Math.max(1, cur.height);
    if (prev !== mode || Math.abs(curRatio - spec.ratio) > 0.03) {
      const nextBounds = toolBounds(mode, curDisplay);
      toolWindow.setAspectRatio(0);
      toolWindow.setBounds(nextBounds);
      toolSavedBounds = nextBounds;
    }
    toolWindow.setAspectRatio(spec.ratio);
  }
  sendToolWindowStatus();
}

function setToolBorderlessFs(on) {
  if (!toolWindow || toolWindow.isDestroyed()) return;
  const next = Boolean(on);
  if (next === toolBorderlessFs) return;
  const spec = TOOL_SPEC[toolLayout];
  if (next) {
    if (toolWindow.isMinimized()) toolWindow.restore();
    toolSavedBounds = toolWindow.getBounds();
    const display = screen.getDisplayMatching(toolSavedBounds);
    const fsBounds = toolFullscreenBounds(toolLayout, display);
    toolBorderlessFs = true;
    toolWindow.setResizable(true);
    toolWindow.setMinimumSize(Math.min(spec.min.width, fsBounds.width), Math.min(spec.min.height, fsBounds.height));
    toolWindow.setAspectRatio(0);
    toolWindow.setBounds(fsBounds);
    toolWindow.setResizable(false);
  } else {
    const curDisplay = screen.getDisplayMatching(toolWindow.getBounds());
    toolBorderlessFs = false;
    toolWindow.setResizable(true);
    if (toolExactPhys) {
      toolWindow.setMinimumSize(320, 240);
      const nb = exactPhysBoundsDip(toolExactPhys.w, toolExactPhys.h, curDisplay);
      toolWindow.setAspectRatio(0);
      toolWindow.setBounds(nb);
      toolWindow.setAspectRatio(toolExactPhys.w / toolExactPhys.h);
      toolSavedBounds = nb;
    } else {
      toolWindow.setMinimumSize(spec.min.width, spec.min.height);
      const savedOk = toolSavedBounds
        && Math.abs((toolSavedBounds.width / Math.max(1, toolSavedBounds.height)) - spec.ratio) <= 0.04;
      toolWindow.setAspectRatio(0);
      toolWindow.setBounds(savedOk ? toolSavedBounds : toolBounds(toolLayout, curDisplay));
      toolWindow.setAspectRatio(spec.ratio);
    }
  }
  toolWindow.webContents.send('tool-cmd', { type: 'set_fs', fullscreen: toolBorderlessFs });
  sendToolWindowStatus();
}

function moveToolNextScreen() {
  if (!toolWindow || toolWindow.isDestroyed()) return;
  const displays = screen.getAllDisplays();
  if (displays.length <= 1) return;
  const curBounds = toolWindow.getBounds();
  const curDisplay = screen.getDisplayMatching(curBounds);
  const idx = displays.findIndex((d) => d.id === curDisplay.id);
  const target = displays[(idx + 1 + displays.length) % displays.length];
  if (toolWindow.isMinimized()) toolWindow.restore();
  if (toolBorderlessFs) {
    const spec = TOOL_SPEC[toolLayout];
    const fsBounds = toolFullscreenBounds(toolLayout, target);
    toolWindow.setResizable(true);
    toolWindow.setMinimumSize(Math.min(spec.min.width, fsBounds.width), Math.min(spec.min.height, fsBounds.height));
    toolWindow.setAspectRatio(0);
    toolWindow.setBounds(fsBounds);
    toolWindow.setResizable(false);
    toolSavedBounds = null;
  } else if (toolExactPhys) {
    const nb = exactPhysBoundsDip(toolExactPhys.w, toolExactPhys.h, target);
    toolWindow.setAspectRatio(0);
    toolWindow.setBounds(nb);
    toolWindow.setAspectRatio(toolExactPhys.w / toolExactPhys.h);
    toolSavedBounds = nb;
  } else {
    const wasFullHeight = toolLayout === 'portrait' && curBounds.height >= curDisplay.workArea.height - 8;
    const reqH = wasFullHeight ? target.workArea.height : curBounds.height;
    const reqW = wasFullHeight ? Math.round((reqH * 9) / 16) : curBounds.width;
    const sz = fitToolSize(reqW, reqH, toolLayout, target.workArea);
    const x = target.workArea.x + Math.round((target.workArea.width - sz.width) / 2);
    const y = target.workArea.y + Math.round((target.workArea.height - sz.height) / 2);
    toolWindow.setBounds({ x, y, width: sz.width, height: sz.height });
    toolSavedBounds = { x, y, width: sz.width, height: sz.height };
  }
  sendToolWindowStatus();
}

const ALLOWED_TOOL_HOST = String(process.env.ST_TOOL_HOST || '').trim().toLowerCase() || 'stzb.nzery.dev';

function openTool(rawUrl, title, key = '', reload = false, layout = 'landscape', physW = 0, physH = 0) {
  const hit = classifyToolUrl(rawUrl);
  if (!hit) return;
  const { parsed, kind } = hit;
  const toolOrigin = parsed.origin;
  const winTitle = String(title || '工作台').slice(0, 40);
  const nextKey = String(key || '');
  const nextLayout = normalizeToolLayout(layout);
  const nextExact = (kind === 'lan_view' && physW >= 320 && physH >= 240 && physW <= 7680 && physH <= 4320)
    ? { w: Math.round(physW), h: Math.round(physH) }
    : null;
  let replacingOld = null;
  if (toolWindow && !toolWindow.isDestroyed() && (toolKind !== kind || toolWindowOrigin !== toolOrigin)) {
    replacingOld = toolWindow;
    toolReplacing = true;
    toolWindow = null;
  }
  if (toolWindow && !toolWindow.isDestroyed()) {
    if (toolWindow.isMinimized()) toolWindow.restore();
    const switched = Boolean(nextKey && toolKey && nextKey !== toolKey);
    const layoutChanged = Boolean(layout && nextLayout !== toolLayout);
    toolExactPhys = nextExact;
    if (nextExact) {
      const curDisplay = screen.getDisplayMatching(toolWindow.getBounds());
      toolLayout = nextLayout;
      if (toolBorderlessFs) {
        const fsBounds = toolFullscreenBounds(nextLayout, curDisplay);
        toolWindow.setResizable(true);
        toolWindow.setMinimumSize(Math.min(320, fsBounds.width), Math.min(240, fsBounds.height));
        toolWindow.setAspectRatio(0);
        toolWindow.setBounds(fsBounds);
        toolWindow.setResizable(false);
      } else {
        const nb = exactPhysBoundsDip(nextExact.w, nextExact.h, curDisplay);
        toolWindow.setMinimumSize(320, 240);
        toolWindow.setAspectRatio(0);
        toolWindow.setBounds(nb);
        toolWindow.setAspectRatio(nextExact.w / nextExact.h);
        toolSavedBounds = nb;
      }
    } else if (layout) {
      applyToolLayout(nextLayout);
    }
    if (reload || switched) {
      if (nextKey) toolKey = nextKey;
      toolWindow.setTitle(winTitle);
      if (kind === 'official') {
        parsed.searchParams.set('_r', String(Date.now()));
      }
      toolWindow.loadURL(parsed.href);
    } else {
      if (layoutChanged && kind === 'official') {
        toolWindow.webContents.send('tool-cmd', { type: 'set_layout', layout: nextLayout });
      }
      toolWindow.show();
      toolWindow.focus();
    }
    sendToolWindowStatus();
    return;
  }
  toolKey = nextKey;
  toolKind = kind;
  toolWindowOrigin = toolOrigin;
  toolLayout = nextLayout;
  toolExactPhys = nextExact;
  toolBorderlessFs = false;
  toolSavedBounds = null;
  const spec = TOOL_SPEC[toolLayout];
  const bounds = nextExact ? exactPhysBoundsDip(nextExact.w, nextExact.h) : toolBounds(toolLayout);
  const ratio = nextExact ? (nextExact.w / nextExact.h) : spec.ratio;
  // Frameless normal window locked to the active 16:9, 4:3, or 9:16 aspect ratio:
  // keeps Alt+Tab 100% responsive and gives zero-letterbox window capture without manual cropping.
  const webPrefs = {
    contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, devTools: false,
    partition: 'ephemeral-tool',
  };
  if (kind === 'official') {
    webPrefs.preload = path.join(__dirname, 'window-preload.js');
  }
  toolWindow = new BrowserWindow({
    ...bounds,
    minWidth: nextExact ? 320 : spec.min.width,
    minHeight: nextExact ? 240 : spec.min.height,
    title: winTitle, icon,
    frame: false, show: false, fullscreenable: false, backgroundColor: '#040404',
    webPreferences: webPrefs,
  });
  if (replacingOld) {
    try { replacingOld.destroy(); } finally { toolReplacing = false; }
  }
  toolWindow.setAspectRatio(ratio);
  const toolSess = toolWindow.webContents.session;
  const toolAllowed = new Set(['clipboard-sanitized-write']);
  toolSess.setPermissionRequestHandler((_c, perm, cb) => cb(toolAllowed.has(perm)));
  toolSess.setPermissionCheckHandler((_c, perm) => toolAllowed.has(perm));

  const asciiUa = toolWindow.webContents.getUserAgent().replace(/[^\x20-\x7E]+/g, 'stzb-warroom');
  toolWindow.webContents.setUserAgent(asciiUa);
  toolWindow.once('ready-to-show', () => {
    if (toolWindow && !toolWindow.isDestroyed()) {
      toolWindow.show();
      sendToolWindowStatus();
    }
  });
  toolWindow.webContents.on('did-finish-load', () => {
    if (toolWindow && !toolWindow.isDestroyed() && toolBorderlessFs) {
      toolWindow.webContents.send('tool-cmd', { type: 'set_fs', fullscreen: true });
    }
  });
  toolWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  toolWindow.webContents.on('will-navigate', (event, url) => {
    try {
      const target = new URL(url);
      if (target.origin !== toolOrigin) {
        event.preventDefault();
      } else if (kind === 'lan_view' && (target.pathname !== '/view' || target.search || target.hash)) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  });
  toolWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const k = String(input.key || '').toLowerCase();
    if (input.alt && k === 'tab') return;
    if (k === 'f11') {
      event.preventDefault();
      setToolBorderlessFs(!toolBorderlessFs);
      return;
    }
    const ctrl = input.control || input.meta;
    if (k === 'f12' || (ctrl && input.shift && ['i', 'j', 'c'].includes(k))
        || (ctrl && ['l', 'u'].includes(k)) || (input.alt && k === 'd')) {
      event.preventDefault();
    }
  });
  let saving = null;
  const save = () => {
    clearTimeout(saving);
    saving = setTimeout(() => {
      if (!toolWindow || toolWindow.isDestroyed() || toolWindow.isMinimized() || toolBorderlessFs || toolKind === 'lan_view') return;
      const b = toolWindow.getBounds();
      writeToolBounds(toolLayout, b);
    }, 500);
  };
  toolWindow.on('moved', save);
  toolWindow.on('resized', save);
  toolWindow.on('closed', () => {
    clearTimeout(saving);
    if (toolReplacing) return;
    toolWindow = null;
    toolKey = '';
    toolBorderlessFs = false;
    toolSavedBounds = null;
    sendToolWindowStatus();
    if (toolOnly) app.quit();
  });
  toolWindow.loadURL(parsed.href);
  sendToolWindowStatus();
}

function controlTool(action) {
  if (action === 'status') {
    sendToolWindowStatus();
    if (toolWindow && !toolWindow.isDestroyed()) {
      toolWindow.webContents.send('tool-cmd', { type: 'reopen_state' });
    }
    return;
  }
  if (!toolWindow || toolWindow.isDestroyed()) {
    sendToolWindowStatus();
    if (toolOnly && action === 'close') app.quit();
    return;
  }
  if (action === 'fullscreen') {
    setToolBorderlessFs(!toolBorderlessFs);
  } else if (action === 'next_screen') {
    moveToolNextScreen();
  } else if (action === 'focus') {
    if (toolWindow.isMinimized()) toolWindow.restore();
    toolWindow.show();
    toolWindow.focus();
  } else if (action === 'close') {
    toolWindow.close();
  }
}

function fromBanner(event) {
  return banner && event.sender === banner.webContents;
}

// A banner asks for this: unlike a program the player just started, it may not be allowed the front.
function showWindow() {
  if (!window) return create();
  window.webContents.executeJavaScript("location.hash = 'notices'").catch(() => {});
  if (window.isMinimized()) window.restore();
  window.setAlwaysOnTop(true);
  window.show();
  window.focus();
  window.setAlwaysOnTop(false);
}

if (toolOnly) {
  // Isolated Electron process dedicated exclusively to the livestream canvas window.
  // Exits automatically if the parent IPC channel disconnects so no orphan process remains.
  process.on('disconnect', () => { app.quit(); });
  app.on('window-all-closed', () => { if (!toolReplacing) app.quit(); });
  ipcMain.on('tool-state', (event, state) => {
    if (toolKind === 'official' && toolWindow && !toolWindow.isDestroyed() && event.sender === toolWindow.webContents
        && state && typeof state === 'object') {
      if (state.layout === 'portrait' || state.layout === 'classic43' || state.layout === 'landscape') {
        if (state.layout !== toolLayout) applyToolLayout(state.layout);
      }
      if (typeof process.send === 'function' && process.connected) {
        try { process.send({ type: 'state', state }); } catch { /* parent gone */ }
      }
    }
  });
  ipcMain.on('tool-toast', (event, msg) => {
    if (toolKind === 'official' && toolWindow && !toolWindow.isDestroyed() && event.sender === toolWindow.webContents
        && typeof msg === 'string' && msg.trim()) {
      if (typeof process.send === 'function' && process.connected) {
        try { process.send({ type: 'toast', msg: msg.trim().slice(0, 160) }); } catch { /* parent gone */ }
      }
    }
  });
  ipcMain.on('tool-copy', (event, text) => {
    if (toolKind === 'official' && toolWindow && !toolWindow.isDestroyed() && event.sender === toolWindow.webContents
        && toolKey === 'lc:official' && typeof text === 'string' && text) {
      clipboard.writeText(text.slice(0, 8192));
    }
  });
  app.whenReady().then(() => {
    trace('tool-proc-ready');
    Menu.setApplicationMenu(null);
    process.on('message', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'open') {
        openTool(msg.url, msg.title, msg.key, Boolean(msg.reload), msg.layout, Number(msg.physW) || 0, Number(msg.physH) || 0);
      } else if (msg.type === 'control') {
        controlTool(String(msg.action || ''));
      } else if (msg.type === 'cmd' && msg.cmd && typeof msg.cmd === 'object') {
        if (toolWindow && !toolWindow.isDestroyed()) {
          toolWindow.webContents.send('tool-cmd', msg.cmd);
        }
      } else if (msg.type === 'quit') {
        if (toolWindow && !toolWindow.isDestroyed()) toolWindow.destroy();
        app.quit();
      }
    });
    if (typeof process.send === 'function' && process.connected) {
      try { process.send({ type: 'ready' }); } catch { /* parent gone */ }
    }
  });
} else if (pageUrl && !app.requestSingleInstanceLock()) {
  trace('single-instance-denied');
  app.exit(0);
} else if (pageUrl) {
  trace('single-instance-ok');
  app.on('second-instance', (event, argv) => {
    trace(`second-instance banner=${argv.includes('--banner-only') ? 1 : 0}`);
    const url = argv.find((arg) => PAGE.test(arg));
    let moved = false;
    if (url && new URL(url).origin !== origin) {
      let authorized = false;
      if (profile) {
        try {
          const meta = JSON.parse(fs.readFileSync(path.join(path.dirname(profile), 'window.json'), 'utf8'));
          authorized = Boolean(meta && typeof meta.url === 'string' && meta.url === url);
        } catch {
          authorized = false;
        }
      }
      if (authorized) {
        moved = true;
        origin = new URL(url).origin;
        pageUrl = url;
        if (banner) banner.loadURL(bannerUrl());
        if (mini) mini.loadURL(miniUrl());
      } else {
        trace('second-instance-url-rejected');
      }
    }
    if (argv.includes('--banner-only')) return createBanner();
    if (!window) return create();
    if (moved) window.loadURL(url);
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });
  app.on('child-process-gone', (_event, details) => {
    const msg = `child-process-gone: ${details.type} ${details.reason} (${details.exitCode})`;
    trace(msg);
    console.error(msg);
  });
  app.on('before-quit', () => { stopToolProc(); });
  app.on('window-all-closed', () => { stopToolProc(); app.quit(); });
  ipcMain.handle('banner-fit', (event, height) => {
    if (!fromBanner(event)) return;
    // On the screen the player is at (the game's, when there are several).
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    banner.setBounds({
      x: workArea.x + Math.round((workArea.width - BANNER_WIDTH) / 2), y: workArea.y,
      width: BANNER_WIDTH, height: Math.min(Math.max(1, Math.round(Number(height)) || 1), workArea.height),
    });
    banner.setAlwaysOnTop(true, 'screen-saver');  // a game that went fullscreen since may have taken the top
    banner.showInactive();
  });
  ipcMain.on('mini-open', (event) => { if (window && event.sender === window.webContents) openMini(); });
  ipcMain.on('tool-open', (event, url, title, key, reload, layout, physW, physH) => {
    if (window && event.sender === window.webContents) openToolInMain(url, title, key, Boolean(reload), layout, Number(physW) || 0, Number(physH) || 0);
  });
  ipcMain.on('tool-control', (event, action) => { if (window && event.sender === window.webContents) controlToolInMain(String(action || '')); });
  ipcMain.on('tool-cmd', (event, cmd) => {
    if (window && event.sender === window.webContents && cmd && typeof cmd === 'object') {
      sendToToolProc({ type: 'cmd', cmd });
    }
  });
  ipcMain.on('banner-hide', (event) => { if (fromBanner(event)) banner.hide(); });
  ipcMain.on('banner-open', (event) => { if (fromBanner(event)) showWindow(); });
  ipcMain.on('banner-quit', (event) => {
    if (!fromBanner(event)) return;
    banner.destroy();
    if (!window) app.quit();
  });
  app.whenReady().then(() => {
    trace('app-ready');
    Menu.setApplicationMenu(null);
    const session = require('electron').session.defaultSession;
    const allowed = new Set(['clipboard-sanitized-write']);  // 复制诊断信息
    session.setPermissionRequestHandler((contents, permission, callback) => callback(allowed.has(permission)));
    session.setPermissionCheckHandler((contents, permission) => allowed.has(permission));
    if (bannerOnly) createBanner();
    else create();
  });
}
