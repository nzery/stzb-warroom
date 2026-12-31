// Scoped preload shared by the main local window and the isolated tool window; neither gets Node.
const { contextBridge, ipcRenderer } = require('electron');

const proto = window.location.protocol;
const host = window.location.hostname;
const pathname = window.location.pathname;

const ALLOWED_TOOL_HOST = String((typeof process !== 'undefined' && process.env && process.env.ST_TOOL_HOST) || '').trim().toLowerCase() || 'stzb.nzery.dev';

if (proto === 'http:' && host === '127.0.0.1' && pathname !== '/view') {
  contextBridge.exposeInMainWorld('warroomWindow', {
    openMini: () => ipcRenderer.send('mini-open'),
    openTool: (url, title, key, reload, layout, physW, physH) => ipcRenderer.send('tool-open', url, title, key, Boolean(reload), layout, Number(physW) || 0, Number(physH) || 0),
    toolControl: (action) => ipcRenderer.send('tool-control', action),
    toolCmd: (cmd) => ipcRenderer.send('tool-cmd', cmd),
    onToolState: (fn) => {
      if (typeof fn !== 'function') return () => {};
      const handler = (_e, data) => fn(data);
      ipcRenderer.on('tool-state', handler);
      return () => ipcRenderer.removeListener('tool-state', handler);
    },
    onToolWindow: (fn) => {
      if (typeof fn !== 'function') return () => {};
      const handler = (_e, data) => fn(data);
      ipcRenderer.on('tool-window-status', handler);
      return () => ipcRenderer.removeListener('tool-window-status', handler);
    },
    onToolToast: (fn) => {
      if (typeof fn !== 'function') return () => {};
      const handler = (_e, msg) => fn(msg);
      ipcRenderer.on('tool-toast', handler);
      return () => ipcRenderer.removeListener('tool-toast', handler);
    },
  });
} else if (proto === 'https:' && !window.location.port && pathname === '/live' && host.toLowerCase() === ALLOWED_TOOL_HOST) {
  contextBridge.exposeInMainWorld('warroomBridge', {
    emitState: (state) => ipcRenderer.send('tool-state', state),
    emitToast: (msg) => ipcRenderer.send('tool-toast', String(msg || '')),
    copyText: (text) => ipcRenderer.send('tool-copy', String(text || '')),
    onCommand: (fn) => {
      if (typeof fn !== 'function') return () => {};
      const handler = (_e, cmd) => fn(cmd);
      ipcRenderer.on('tool-cmd', handler);
      return () => ipcRenderer.removeListener('tool-cmd', handler);
    },
  });
}
