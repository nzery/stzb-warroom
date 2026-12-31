package main

import (
	"fmt"
	"strings"
)

// BridgeJS returns the document-start script injected into WebView2 so the existing
// stzb_warroom/ui/app.js and remote /live pages work without code changes.
// Scoped strictly by explicit window role ("main", "official", "lan_view") and expectedOrigin.
func BridgeJS(expectedOrigin, role string) string {
	host := AllowedToolHost()
	return fmt.Sprintf(`(function() {
  if (window.top !== window) return;
  if (window.__stzbBridgeInstalled) return;
  window.__stzbBridgeInstalled = true;
  var proto = window.location.protocol;
  var host = window.location.hostname;
  var pathname = window.location.pathname;
  var origin = window.location.origin;
  var expectedOrigin = %q;
  var bridgeRole = %q;
  var allowedToolHost = %q;
  var wv = window.chrome && window.chrome.webview;
  var sendMsg = wv && typeof wv.postMessage === 'function' ? wv.postMessage.bind(wv) : null;
  var listeners = Object.create(null);

  function addListener(ev, fn) {
    if (typeof fn !== 'function') return function() {};
    var arr = listeners[ev] || (listeners[ev] = []);
    arr.push(fn);
    return function() {
      var idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    };
  }

  function post(type, payload) {
    if (!sendMsg) return;
    try { sendMsg({ type: type, payload: payload }); } catch (_) {}
  }

  if (wv && typeof wv.addEventListener === 'function') {
    wv.addEventListener('message', function(event) {
      var msg = event && event.data;
      if (typeof msg === 'string') {
        try { msg = JSON.parse(msg); } catch (_) { return; }
      }
      if (!msg || typeof msg !== 'object' || !msg.event) return;
      var arr = listeners[msg.event];
      if (!arr || !arr.length) return;
      for (var i = 0; i < arr.length; i++) {
        try { arr[i](msg.data); } catch (_) {}
      }
    });
  }

  if (bridgeRole === 'main' && proto === 'http:' && host === '127.0.0.1' && (!expectedOrigin || origin === expectedOrigin)) {
    window.warroomWindow = Object.freeze({
      openMini: function() { post('mini-open', null); },
      openTool: function(url, title, key, reload, layout, physW, physH) {
        post('tool-open', {
          url: String(url || ''),
          title: String(title || ''),
          key: String(key || ''),
          reload: Boolean(reload),
          layout: String(layout || 'landscape'),
          physW: Number(physW) > 0 ? Math.round(Number(physW)) : 0,
          physH: Number(physH) > 0 ? Math.round(Number(physH)) : 0
        });
      },
      toolControl: function(action) { post('tool-control', String(action || '')); },
      toolCmd: function(cmd) { if (cmd && typeof cmd === 'object') post('tool-cmd', cmd); },
      onToolState: function(fn) { return addListener('tool-state', fn); },
      onToolWindow: function(fn) { return addListener('tool-window-status', fn); },
      onToolToast: function(fn) { return addListener('tool-toast', fn); }
    });
  } else if ((bridgeRole === 'official' && proto === 'https:' && !window.location.port && pathname === '/live' && host.toLowerCase() === allowedToolHost)
      || (bridgeRole === 'lan_view' && proto === 'http:' && pathname === '/view' && expectedOrigin && origin === expectedOrigin)) {
    var isOfficialTool = (bridgeRole === 'official');
    var toolFullscreen = false;
    addListener('tool-cmd', function(cmd) {
      if (cmd && cmd.type === 'set_fs') toolFullscreen = Boolean(cmd.fullscreen);
    });
    if (isOfficialTool) {
      window.warroomBridge = Object.freeze({
        emitState: function(state) { if (state && typeof state === 'object') post('tool-state', state); },
        emitToast: function(msg) { post('tool-toast', String(msg || '')); },
        copyText: function(text) { post('tool-copy', String(text || '')); },
        onCommand: function(fn) { return addListener('tool-cmd', fn); }
      });
    }

    // Frameless edge resize (6px hot zone) + CSS -webkit-app-region: drag bridge.
    var EDGE = 6;
    function hitEdge(x, y) {
      if (toolFullscreen) return 0;
      var w = window.innerWidth, h = window.innerHeight;
      var l = x < EDGE, r = x >= w - EDGE, t = y < EDGE, b = y >= h - EDGE;
      if (t && l) return 13; // HTTOPLEFT
      if (t && r) return 14; // HTTOPRIGHT
      if (b && l) return 16; // HTBOTTOMLEFT
      if (b && r) return 17; // HTBOTTOMRIGHT
      if (l) return 10;      // HTLEFT
      if (r) return 11;      // HTRIGHT
      if (t) return 12;      // HTTOP
      if (b) return 15;      // HTBOTTOM
      return 0;
    }
    var EDGE_CURSOR = { 10: 'ew-resize', 11: 'ew-resize', 12: 'ns-resize', 15: 'ns-resize', 13: 'nwse-resize', 17: 'nwse-resize', 14: 'nesw-resize', 16: 'nesw-resize' };
    document.addEventListener('mousemove', function(e) {
      var edge = hitEdge(e.clientX, e.clientY);
      var cur = EDGE_CURSOR[edge] || '';
      if (document.documentElement.style.cursor !== cur) document.documentElement.style.cursor = cur;
    }, true);
    document.addEventListener('mousedown', function(e) {
      if (e.button !== 0 || e.defaultPrevented) return;
      var edge = hitEdge(e.clientX, e.clientY);
      if (edge) {
        e.preventDefault();
        post('tool-resize', edge);
        return;
      }
      var el = e.target;
      while (el && el.nodeType === 1) {
        var tag = el.tagName;
        if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'A') return;
        var st = window.getComputedStyle(el);
        var reg = (st.getPropertyValue('-webkit-app-region') || st.getPropertyValue('app-region') || '').trim();
        if (reg === 'no-drag') return;
        if (reg === 'drag') {
          e.preventDefault();
          post('tool-drag', null);
          return;
        }
        el = el.parentElement;
      }
    }, true);
  }
})();`, expectedOrigin, role, strings.ToLower(host))
}

// ToolStatus mirrors electron/main.js tool-window-status payload.
type ToolStatus struct {
	Open       bool   `json:"open"`
	Fullscreen bool   `json:"fullscreen"`
	Key        string `json:"key"`
	Layout     string `json:"layout"`
	Displays   int    `json:"displays"`
}

// ToolIPCMessage is NDJSON exchanged over stdin/stdout between main and --tool-only child process.
type ToolIPCMessage struct {
	Type   string         `json:"type"`
	URL    string         `json:"url,omitempty"`
	Title  string         `json:"title,omitempty"`
	Key    string         `json:"key,omitempty"`
	Reload bool           `json:"reload,omitempty"`
	Layout string         `json:"layout,omitempty"`
	PhysW  int            `json:"physW,omitempty"`
	PhysH  int            `json:"physH,omitempty"`
	Action string         `json:"action,omitempty"`
	Cmd    map[string]any `json:"cmd,omitempty"`
	Status *ToolStatus    `json:"status,omitempty"`
	State  map[string]any `json:"state,omitempty"`
	Msg    string         `json:"msg,omitempty"`
}

// BannerItem matches /api/banners JSON item schema.
type BannerItem struct {
	Title   string   `json:"title"`
	Body    string   `json:"body"`
	Expires *float64 `json:"expires,omitempty"`
}

type BannerPollResponse struct {
	On    bool         `json:"on"`
	After int          `json:"after"`
	Clock float64      `json:"clock"`
	Items []BannerItem `json:"items"`
}
