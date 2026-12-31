package main

import (
	"fmt"
	"strings"
)

// BridgeJS returns the exact document-start script injected into WebView2 so the existing
// stzb_warroom/ui/app.js and remote /live pages work without any code changes.
func BridgeJS() string {
	host := AllowedToolHost()
	return fmt.Sprintf(`(function() {
  if (window.__stzbBridgeInstalled) return;
  window.__stzbBridgeInstalled = true;
  var proto = window.location.protocol;
  var host = window.location.hostname;
  var pathname = window.location.pathname;
  var allowedToolHost = %q;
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
    try {
      if (window.chrome && window.chrome.webview) {
        window.chrome.webview.postMessage({ type: type, payload: payload });
      }
    } catch (_) {}
  }

  if (window.chrome && window.chrome.webview) {
    window.chrome.webview.addEventListener('message', function(event) {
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

  if (proto === 'http:' && host === '127.0.0.1') {
    window.warroomWindow = Object.freeze({
      openMini: function() { post('mini-open', null); },
      openTool: function(url, title, key, reload, layout) {
        post('tool-open', {
          url: String(url || ''),
          title: String(title || ''),
          key: String(key || ''),
          reload: Boolean(reload),
          layout: String(layout || 'landscape')
        });
      },
      toolControl: function(action) { post('tool-control', String(action || '')); },
      toolCmd: function(cmd) { if (cmd && typeof cmd === 'object') post('tool-cmd', cmd); },
      onToolState: function(fn) { return addListener('tool-state', fn); },
      onToolWindow: function(fn) { return addListener('tool-window-status', fn); },
      onToolToast: function(fn) { return addListener('tool-toast', fn); }
    });
  } else if (proto === 'https:' && !window.location.port && pathname === '/live' && host.toLowerCase() === allowedToolHost) {
    window.warroomBridge = Object.freeze({
      emitState: function(state) { if (state && typeof state === 'object') post('tool-state', state); },
      emitToast: function(msg) { post('tool-toast', String(msg || '')); },
      copyText: function(text) { post('tool-copy', String(text || '')); },
      onCommand: function(fn) { return addListener('tool-cmd', fn); }
    });
    // Native Win32 drag bridge for CSS -webkit-app-region: drag regions in frameless tool canvas.
    document.addEventListener('mousedown', function(e) {
      if (e.button !== 0 || e.defaultPrevented) return;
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
})();`, strings.ToLower(host))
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
