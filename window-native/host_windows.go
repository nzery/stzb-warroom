//go:build windows

package main

import (
	"bufio"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

const (
	copyDataSecondInstance = 0x53545A42 // 'STZB'
	miniTopTimerID         = 101
	miniSaveTimerID        = 102
	toolSaveTimerID        = 201
)

type secondInstancePayload struct {
	PageURL    string `json:"pageUrl"`
	BannerOnly bool   `json:"bannerOnly"`
}

type webWindow struct {
	kind           string // "main" | "mini" | "tool"
	hwnd           uintptr
	controller     *iCoreWebView2Controller
	webview        *iCoreWebView2
	allowedOrigin  string
	pendingURL     string
	ready          bool
	navReady       bool
	shown          bool
	allowExternal  bool
	isTool         bool
	dpi            int
	minWidthDIP    int
	minHeightDIP   int
	aspectRatio    float64
	borderless     bool
	borderlessFS   bool
	savedBounds    *Rect
	onClose        func()
	onMessage      func(src, jsonText string)
	onNavResult    func(ok bool, errStatus uint32)
	onProcessFail  func(kind uint32)
	onToolKey      func(vk uint32) bool
	onBoundsChange func()
}

func (w *webWindow) isAlive() bool {
	if w == nil || w.hwnd == 0 {
		return false
	}
	r, _, _ := procIsWindow.Call(w.hwnd)
	return r != 0
}

func (w *webWindow) resizeWebView() {
	if w == nil || w.controller == nil || w.hwnd == 0 {
		return
	}
	var rc w32Rect
	procGetClientRect.Call(w.hwnd, uintptr(unsafe.Pointer(&rc)))
	w.controller.putBounds(rc)
}

func (w *webWindow) navigate(target string) {
	w.pendingURL = target
	if w.webview != nil {
		if err := w.webview.navigate(target); err != nil {
			// Logged by caller if needed.
			_ = err
		}
	}
}

func (w *webWindow) postEvent(event string, data any) {
	if w == nil || w.webview == nil {
		return
	}
	payload, err := json.Marshal(map[string]any{"event": event, "data": data})
	if err != nil {
		return
	}
	w.webview.postWebMessageAsJSON(string(payload))
}

func (w *webWindow) disposeWebView() {
	if w == nil {
		return
	}
	if w.controller != nil {
		w.controller.close()
		w.controller.release()
		w.controller = nil
	}
	if w.webview != nil {
		w.webview.release()
		w.webview = nil
	}
}

type AppHost struct {
	cfg       Config
	diag      *DiagLogger
	bigIcon   uintptr
	smallIcon uintptr
	ipcHwnd   uintptr
	mutexH    uintptr

	env       *iCoreWebView2Environment
	envInit   bool
	envReady  bool
	envQueue  []func()
	wv2Info   webView2RuntimeInfo

	mainWin *webWindow
	miniWin *webWindow
	toolWin *webWindow
	banner  *nativeBanner

	// Live coach isolated child process state (in main process).
	toolMu         sync.Mutex
	toolCmd        *exec.Cmd
	toolStdin      io.WriteCloser
	toolReady      bool
	toolPending    []ToolIPCMessage
	toolLastStatus ToolStatus

	// Tool state (in --tool-only child process).
	toolKey    string
	toolLayout string
	toolOutMu  sync.Mutex

	// UI thread dispatch queue.
	uiMu    sync.Mutex
	uiQueue []func()

	winMap map[uintptr]*webWindow
}

var globalApp *AppHost

func newAppHost(cfg Config) *AppHost {
	app := &AppHost{
		cfg:            cfg,
		diag:           NewDiagLogger(cfg.DiagLog),
		winMap:         map[uintptr]*webWindow{},
		toolLayout:     "landscape",
		toolLastStatus: ToolStatus{Layout: "landscape", Displays: 1},
	}
	app.banner = newNativeBanner(app)
	return app
}

func (a *AppHost) postUI(fn func()) {
	a.uiMu.Lock()
	a.uiQueue = append(a.uiQueue, fn)
	a.uiMu.Unlock()
	if a.ipcHwnd != 0 {
		procPostMessageW.Call(a.ipcHwnd, WM_APP_RUN, 0, 0)
	}
}

func (a *AppHost) drainUIQueue() {
	for {
		a.uiMu.Lock()
		if len(a.uiQueue) == 0 {
			a.uiMu.Unlock()
			return
		}
		batch := a.uiQueue
		a.uiQueue = nil
		a.uiMu.Unlock()
		for _, fn := range batch {
			fn()
		}
	}
}

func (a *AppHost) profileHash() string {
	key := strings.ToLower(filepath.Clean(a.cfg.ActiveProfile()))
	if key == "" || key == "." {
		key = "default"
	}
	sum := sha256.Sum256([]byte(key))
	return hex.EncodeToString(sum[:8])
}

func (a *AppHost) ipcWindowTitle() string {
	return windowClassIPC + "_" + a.profileHash()
}

func (a *AppHost) acquireSingleInstance() bool {
	name := `Local\StzbWarroomWin_` + a.profileHash()
	h, _, err := procCreateMutexW.Call(0, 0, uintptr(unsafe.Pointer(utf16Ptr(name))))
	if h == 0 {
		return true
	}
	if errno, ok := err.(syscall.Errno); ok && errno == ERROR_ALREADY_EXISTS {
		// Hand off our URL / banner flag to the already-running instance.
		title := a.ipcWindowTitle()
		var target uintptr
		for i := 0; i < 20; i++ {
			target, _, _ = procFindWindowW.Call(uintptr(unsafe.Pointer(utf16Ptr(windowClassIPC))), uintptr(unsafe.Pointer(utf16Ptr(title))))
			if target != 0 {
				break
			}
			time.Sleep(50 * time.Millisecond)
		}
		if target != 0 {
			raw, _ := json.Marshal(secondInstancePayload{
				PageURL:    a.cfg.PageURL,
				BannerOnly: a.cfg.BannerOnly,
			})
			cds := w32CopyDataStruct{
				DwData: copyDataSecondInstance,
				CbData: uint32(len(raw)),
				LpData: unsafe.Pointer(&raw[0]),
			}
			procSendMessageW.Call(target, WM_COPYDATA, 0, uintptr(unsafe.Pointer(&cds)))
		}
		return false
	}
	a.mutexH = h
	return true
}

func (a *AppHost) registerWindowClasses() error {
	hInst, _, _ := procGetModuleHandleW.Call(0)
	cursor, _, _ := procLoadCursorW.Call(0, IDC_ARROW)
	// Match app theme background so even a 1-frame resize never flashes black/white.
	mainColorRef := uintptr(0x00FAF6F4) // light #F4F6FA (COLORREF is 0x00BBGGRR)
	if isSystemDarkMode() {
		mainColorRef = uintptr(0x00120E0B) // dark #0B0E12
	}
	mainBrush, _, _ := procCreateSolidBrush.Call(mainColorRef)
	blackBrush, _, _ := procCreateSolidBrush.Call(0x00040404)
	wndProc := syscall.NewCallback(globalWndProc)

	classes := []struct {
		name  string
		brush uintptr
	}{
		{windowClassIPC, 0},
		{windowClassMain, mainBrush},
		{windowClassMini, mainBrush},
		{windowClassTool, blackBrush},
		{windowClassBanner, 0},
	}
	for _, cls := range classes {
		wc := w32WndClassExW{
			CbSize:        uint32(unsafe.Sizeof(w32WndClassExW{})),
			LpfnWndProc:   wndProc,
			HInstance:     hInst,
			HIcon:         a.bigIcon,
			HIconSm:       a.smallIcon,
			HCursor:       cursor,
			HbrBackground: cls.brush,
			LpszClassName: utf16Ptr(cls.name),
		}
		if cls.name == windowClassBanner {
			hand, _, _ := procLoadCursorW.Call(0, IDC_HAND)
			if hand != 0 {
				wc.HCursor = hand
			}
		}
		if atom, _, err := procRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc))); atom == 0 {
			return fmt.Errorf("RegisterClassExW(%s) failed: %v", cls.name, err)
		}
	}
	return nil
}

func (a *AppHost) createIPCWindow() error {
	hInst, _, _ := procGetModuleHandleW.Call(0)
	title := a.ipcWindowTitle()
	if a.cfg.ToolOnly {
		title = fmt.Sprintf("%s_tool_%d", windowClassIPC, os.Getpid())
	}
	hwnd, _, err := procCreateWindowExW.Call(
		0,
		uintptr(unsafe.Pointer(utf16Ptr(windowClassIPC))),
		uintptr(unsafe.Pointer(utf16Ptr(title))),
		0,
		0, 0, 0, 0,
		0, 0, hInst, 0,
	)
	if hwnd == 0 {
		return fmt.Errorf("create IPC window failed: %v", err)
	}
	a.ipcHwnd = hwnd
	return nil
}

func (a *AppHost) ensureEnv(readyFn func()) {
	if a.envReady && a.env != nil {
		readyFn()
		return
	}
	a.envQueue = append(a.envQueue, readyFn)
	if a.envInit {
		return
	}
	a.envInit = true
	userDir := a.cfg.ActiveProfile()
	if userDir == "" {
		if base, err := os.UserCacheDir(); err == nil {
			userDir = filepath.Join(base, "stzb-warroom", "window")
		}
	}
	// Separate WebView2 userData subdir to avoid colliding with legacy Electron Cache files.
	wv2Dir := filepath.Join(userDir, "wv2")
	addArgs := a.cfg.AdditionalBrowserArguments()
	a.diag.Trace("wv2-env-create safe=%v args=%q dir=%s", a.cfg.SafeMode, addArgs, wv2Dir)
	started := time.Now()
	info, err := createWebView2Environment(wv2Dir, addArgs, a.diag, func(hr uintptr, env *iCoreWebView2Environment) {
		a.postUI(func() {
			if hr != S_OK || env == nil {
				a.diag.Error("wv2-env-failed hr=0x%08X elapsed=%dms", uint32(hr), time.Since(started).Milliseconds())
				if a.mainWin != nil && !a.mainWin.navReady && !a.banner.isActive() && a.miniWin == nil {
					os.Exit(exitCodeLoadFail)
				}
				return
			}
			a.env = env
			a.envReady = true
			ver := env.browserVersion()
			a.diag.Trace("wv2-env-ready ver=%s elapsed=%dms", ver, time.Since(started).Milliseconds())
			queued := a.envQueue
			a.envQueue = nil
			for _, fn := range queued {
				fn()
			}
		})
	})
	a.wv2Info = info
	if err != nil {
		a.envInit = false
		if errors.Is(err, errWebView2Missing) {
			a.diag.Error("webview2-runtime-missing")
			os.Exit(exitCodeNoWebView2)
		}
		a.diag.Error("wv2-env-error: %v", err)
		os.Exit(exitCodeLoadFail)
	}
}

func (a *AppHost) attachWebView(w *webWindow, bgDark bool) {
	a.ensureEnv(func() {
		if !w.isAlive() || a.env == nil {
			return
		}
		started := time.Now()
		handler := newCOMHandler(func(hr, ctrlPtr uintptr) uintptr {
			var ctrl *iCoreWebView2Controller
			if hr == S_OK && ctrlPtr != 0 {
				ctrl = (*iCoreWebView2Controller)(unsafe.Pointer(ctrlPtr))
				// Must AddRef synchronously inside Invoke before WebView2 releases its callback ref.
				ctrl.addRef()
			}
			a.postUI(func() {
				if !w.isAlive() {
					if ctrl != nil {
						ctrl.close()
						ctrl.release()
					}
					return
				}
				if hr != S_OK || ctrl == nil {
					a.diag.Error("wv2-ctrl-failed kind=%s hr=0x%08X", w.kind, uint32(hr))
					if w.kind == "main" && !w.navReady && !a.banner.isActive() && a.miniWin == nil {
						os.Exit(exitCodeLoadFail)
					}
					return
				}
				wv, err := ctrl.coreWebView2()
				if err != nil {
					a.diag.Error("wv2-core-failed kind=%s err=%v", w.kind, err)
					ctrl.close()
					ctrl.release()
					if w.kind == "main" && !w.navReady && !a.banner.isActive() && a.miniWin == nil {
						os.Exit(exitCodeLoadFail)
					}
					return
				}
				w.controller = ctrl
				w.webview = wv
				w.ready = true

				if bgDark {
					ctrl.setBackgroundColor(255, 4, 4, 4)
				} else if isSystemDarkMode() {
					ctrl.setBackgroundColor(255, 11, 14, 18)
				} else {
					ctrl.setBackgroundColor(255, 244, 246, 250)
				}
				if s := wv.getSettings(); s != nil {
					// Keep context menu on main window (for right-click paste on token input), disable on tool canvas.
					s.configure(!w.isTool, false, w.isTool)
					s.release()
				}
				w.resizeWebView()
				ctrl.putVisible(true)

				// Inject warroomWindow / warroomBridge at document creation.
				if w.kind == "main" || w.kind == "tool" {
					if err := wv.addScriptOnDocumentCreated(BridgeJS()); err != nil {
						a.diag.Error("wv2-bridge-inject kind=%s err=%v", w.kind, err)
					}
				}

				// NavigationStarting: keep window within allowed origin; open external links in default browser.
				wv.addNavigationStarting(newCOMHandler(func(_sender, argsPtr uintptr) uintptr {
					args := (*navStartingArgs)(unsafe.Pointer(argsPtr))
					target := args.uri()
					if target == "" || strings.HasPrefix(target, "about:") {
						return S_OK
					}
					if !SameOrigin(target, w.allowedOrigin) {
						args.putCancel(true)
						if w.allowExternal {
							openExternalURL(target)
						}
					}
					return S_OK
				}))

				// NewWindowRequested: never allow stray popup windows.
				wv.addNewWindowRequested(newCOMHandler(func(_sender, argsPtr uintptr) uintptr {
					args := (*newWindowArgs)(unsafe.Pointer(argsPtr))
					target := args.uri()
					args.putHandled(true)
					if w.allowExternal && target != "" {
						openExternalURL(target)
					}
					return S_OK
				}))

				// PermissionRequested: deny camera/mic/geo/etc; allow only clipboard read/write if asked.
				wv.addPermissionRequested(newCOMHandler(func(_sender, argsPtr uintptr) uintptr {
					args := (*permissionArgs)(unsafe.Pointer(argsPtr))
					// 6 = COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ; state 1 = Allow, 2 = Deny
					if args.kind() == 6 {
						args.putState(1)
					} else {
						args.putState(2)
					}
					return S_OK
				}))

				// NavigationCompleted: diagnostic trace & reveal window.
				wv.addNavigationCompleted(newCOMHandler(func(_sender, argsPtr uintptr) uintptr {
					args := (*navCompletedArgs)(unsafe.Pointer(argsPtr))
					ok, errStatus := args.result()
					a.diag.Trace("nav-done kind=%s ok=%v status=%d elapsed=%dms", w.kind, ok, errStatus, time.Since(started).Milliseconds())
					if w.onNavResult != nil {
						w.onNavResult(ok, errStatus)
					}
					return S_OK
				}))

				// ProcessFailed: log & exit cleanly on fatal renderer crash before first paint.
				wv.addProcessFailed(newCOMHandler(func(_sender, argsPtr uintptr) uintptr {
					args := (*processFailedArgs)(unsafe.Pointer(argsPtr))
					kind := args.kind()
					a.diag.Error("render-process-gone kind=%s failKind=%d", w.kind, kind)
					if w.onProcessFail != nil {
						w.onProcessFail(kind)
					}
					return S_OK
				}))

				// WebMessageReceived: bridge calls from JS.
				if w.onMessage != nil {
					wv.addWebMessageReceived(newCOMHandler(func(_sender, argsPtr uintptr) uintptr {
						args := (*webMessageArgs)(unsafe.Pointer(argsPtr))
						w.onMessage(args.source(), args.json())
						return S_OK
					}))
				}

				// AcceleratorKeyPressed: tool window intercepts F11/F12/DevTools shortcuts.
				if w.onToolKey != nil {
					ctrl.addAcceleratorKeyPressed(newCOMHandler(func(_sender, argsPtr uintptr) uintptr {
						args := (*accelKeyArgs)(unsafe.Pointer(argsPtr))
						keyKind, vk := args.info()
						// 0 = KeyDown, 2 = SystemKeyDown
						if keyKind == 0 || keyKind == 2 {
							if w.onToolKey(vk) {
								args.putHandled(true)
							}
						}
						return S_OK
					}))
				}

				a.diag.Trace("wv2-ctrl-ready kind=%s bpid=%d elapsed=%dms", w.kind, wv.browserProcessID(), time.Since(started).Milliseconds())
				if w.pendingURL != "" {
					if err := wv.navigate(w.pendingURL); err != nil {
						a.diag.Error("wv2-nav-error kind=%s err=%v", w.kind, err)
					}
				}
			})
			return S_OK
		})
		if err := a.env.createController(w.hwnd, handler); err != nil {
			a.diag.Error("createController kind=%s err=%v", w.kind, err)
		}
	})
}

// --- Main Window ---

func (a *AppHost) createMainWindow(hashAfterLoad string) {
	if a.mainWin != nil && a.mainWin.isAlive() {
		a.bringMainToFront(hashAfterLoad)
		return
	}
	a.diag.Trace("create-window")
	displays := getDisplays()
	disp := displays[0]
	dpi := disp.DPI
	style := uint32(WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN)
	winW, winH := adjustWindowSizeForClient(scaleDPI(1052, dpi), scaleDPI(662, dpi), style, 0, dpi)
	if winW > disp.WorkArea.Width {
		winW = disp.WorkArea.Width
	}
	if winH > disp.WorkArea.Height {
		winH = disp.WorkArea.Height
	}
	posX := disp.WorkArea.X + maxInt(0, (disp.WorkArea.Width-winW)/2)
	posY := disp.WorkArea.Y + maxInt(0, (disp.WorkArea.Height-winH)/2)

	hInst, _, _ := procGetModuleHandleW.Call(0)
	hwnd, _, err := procCreateWindowExW.Call(
		0,
		uintptr(unsafe.Pointer(utf16Ptr(windowClassMain))),
		uintptr(unsafe.Pointer(utf16Ptr("工作台"))),
		uintptr(style),
		uintptr(posX), uintptr(posY), uintptr(winW), uintptr(winH),
		0, 0, hInst, 0,
	)
	if hwnd == 0 {
		a.diag.Error("CreateWindowExW main failed: %v", err)
		os.Exit(exitCodeLoadFail)
	}
	applyDarkTitleBar(hwnd, isSystemDarkMode())

	w := &webWindow{
		kind:          "main",
		hwnd:          hwnd,
		allowedOrigin: a.cfg.Origin,
		pendingURL:    a.cfg.PageURL,
		allowExternal: true,
		dpi:           getWindowDPI(hwnd),
		minWidthDIP:   720,
		minHeightDIP:  520,
	}
	w.onNavResult = func(ok bool, errStatus uint32) {
		if ok {
			w.navReady = true
			a.diag.Trace("did-finish-load")
			if hashAfterLoad != "" {
				h := hashAfterLoad
				hashAfterLoad = ""
				w.webview.executeScript(fmt.Sprintf("location.hash = %q", h))
			}
			if !w.shown {
				w.shown = true
				a.diag.Trace("ready-to-show")
				w.resizeWebView()
				procShowWindow.Call(w.hwnd, SW_SHOWNORMAL)
				procUpdateWindow.Call(w.hwnd)
				procSetForegroundWindow.Call(w.hwnd)
			}
			a.sendToolWindowStatus()
		} else if errStatus != 14 { // 14 = OperationCanceled (e.g., 303 redirect from /?k= to /)
			a.diag.Error("did-fail-load: status=%d", errStatus)
			if !w.navReady && !a.banner.isActive() && a.miniWin == nil {
				os.Exit(exitCodeLoadFail)
			}
		}
	}
	w.onProcessFail = func(kind uint32) {
		if !w.navReady && !a.banner.isActive() && a.miniWin == nil {
			os.Exit(exitCodeRenderGone)
		}
	}
	w.onMessage = func(src, raw string) {
		if !SameOrigin(src, a.cfg.Origin) {
			return
		}
		a.handleMainWebMessage(raw)
	}
	w.onClose = func() {
		a.diag.Trace("main-window-closed")
		w.disposeWebView()
		delete(a.winMap, w.hwnd)
		a.mainWin = nil
		// If banner stays alive in tray, release WebView2 environment when no web windows remain so idle RAM drops to ~8MB.
		if a.miniWin == nil && a.env != nil {
			a.env.release()
			a.env = nil
			a.envReady = false
			a.envInit = false
		}
		a.maybeQuitIfIdle()
	}

	a.mainWin = w
	a.winMap[hwnd] = w
	// Keep window hidden until NavigationCompleted(ok=true) so no blank black frame flashes on startup.
	a.attachWebView(w, false)
}

func (a *AppHost) bringMainToFront(hash string) {
	if a.mainWin == nil || !a.mainWin.isAlive() {
		a.createMainWindow(hash)
		return
	}
	if !a.mainWin.navReady {
		// Still loading initial page; wait for onNavResult to reveal without flashing a blank window.
		return
	}
	hwnd := a.mainWin.hwnd
	if hash != "" && a.mainWin.webview != nil {
		a.mainWin.webview.executeScript(fmt.Sprintf("location.hash = %q", hash))
	}
	if r, _, _ := procIsIconic.Call(hwnd); r != 0 {
		procShowWindow.Call(hwnd, SW_RESTORE)
	} else {
		procShowWindow.Call(hwnd, SW_SHOW)
	}
	procSetWindowPos.Call(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE|SWP_NOSIZE|SWP_SHOWWINDOW)
	procSetWindowPos.Call(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE|SWP_NOSIZE|SWP_SHOWWINDOW)
	procSetForegroundWindow.Call(hwnd)
}

func (a *AppHost) showMainWindowFromBanner() {
	a.bringMainToFront("notices")
}

func (a *AppHost) handleMainWebMessage(raw string) {
	var msg struct {
		Type    string          `json:"type"`
		Payload json.RawMessage `json:"payload"`
	}
	if err := json.Unmarshal([]byte(raw), &msg); err != nil {
		return
	}
	switch msg.Type {
	case "mini-open":
		a.openMiniWindow()
	case "tool-open":
		var p struct {
			URL    string `json:"url"`
			Title  string `json:"title"`
			Key    string `json:"key"`
			Reload bool   `json:"reload"`
			Layout string `json:"layout"`
		}
		if json.Unmarshal(msg.Payload, &p) == nil {
			a.openToolInMain(p.URL, p.Title, p.Key, p.Reload, p.Layout)
		}
	case "tool-control":
		var action string
		if json.Unmarshal(msg.Payload, &action) == nil {
			a.controlToolInMain(action)
		}
	case "tool-cmd":
		var cmd map[string]any
		if json.Unmarshal(msg.Payload, &cmd) == nil && cmd != nil {
			a.sendToToolProc(ToolIPCMessage{Type: "cmd", Cmd: cmd})
		}
	}
}

// --- Mini Notices Window (Always-on-top) ---

func (a *AppHost) miniStorePath() string {
	dir := a.cfg.ActiveProfile()
	if dir == "" {
		return ""
	}
	return filepath.Join(dir, "notices-window.json")
}

func (a *AppHost) openMiniWindow() {
	if a.miniWin != nil && a.miniWin.isAlive() {
		if r, _, _ := procIsIconic.Call(a.miniWin.hwnd); r != 0 {
			procShowWindow.Call(a.miniWin.hwnd, SW_RESTORE)
		}
		procSetWindowPos.Call(a.miniWin.hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE|SWP_NOSIZE|SWP_SHOWWINDOW)
		return
	}

	displays := getDisplays()
	disp := displays[0]
	dpi := disp.DPI
	style := uint32(WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_THICKFRAME | WS_MINIMIZEBOX | WS_CLIPCHILDREN)
	exStyle := uint32(WS_EX_TOPMOST)

	clientW := scaleDPI(MiniDefaultSize.Width, dpi)
	clientH := scaleDPI(MiniDefaultSize.Height, dpi)
	winW, winH := adjustWindowSizeForClient(clientW, clientH, style, exStyle, dpi)
	posX := disp.WorkArea.X + maxInt(0, (disp.WorkArea.Width-winW)/2)
	posY := disp.WorkArea.Y + maxInt(0, (disp.WorkArea.Height-winH)/2)

	if saved, ok := ReadMiniBounds(a.miniStorePath()); ok {
		d := PickDisplayForRect(displays, saved)
		if MiniBoundsVisible(saved, d.WorkArea) {
			posX, posY = saved.X, saved.Y
			winW, winH = adjustWindowSizeForClient(saved.Width, saved.Height, style, exStyle, d.DPI)
		}
	}

	hInst, _, _ := procGetModuleHandleW.Call(0)
	hwnd, _, err := procCreateWindowExW.Call(
		uintptr(exStyle),
		uintptr(unsafe.Pointer(utf16Ptr(windowClassMini))),
		uintptr(unsafe.Pointer(utf16Ptr("通知 · 置顶"))),
		uintptr(style),
		uintptr(posX), uintptr(posY), uintptr(winW), uintptr(winH),
		0, 0, hInst, 0,
	)
	if hwnd == 0 {
		a.diag.Error("CreateWindowExW mini failed: %v", err)
		return
	}
	applyDarkTitleBar(hwnd, isSystemDarkMode())

	w := &webWindow{
		kind:          "mini",
		hwnd:          hwnd,
		allowedOrigin: a.cfg.Origin,
		pendingURL:    BuildMiniURL(a.cfg.PageURL),
		allowExternal: true,
		dpi:           getWindowDPI(hwnd),
		minWidthDIP:   MiniMinSize.Width,
		minHeightDIP:  MiniMinSize.Height,
	}
	w.onNavResult = func(ok bool, _ uint32) {
		if ok && !w.shown {
			w.navReady = true
			w.shown = true
			w.resizeWebView()
			procShowWindow.Call(w.hwnd, SW_SHOWNOACTIVATE)
			procSetWindowPos.Call(w.hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_SHOWWINDOW)
		}
	}
	w.onBoundsChange = func() {
		procSetTimer.Call(w.hwnd, miniSaveTimerID, 500, 0)
	}
	w.onClose = func() {
		procKillTimer.Call(w.hwnd, miniTopTimerID)
		procKillTimer.Call(w.hwnd, miniSaveTimerID)
		w.disposeWebView()
		delete(a.winMap, w.hwnd)
		a.miniWin = nil
		if a.mainWin == nil && a.env != nil {
			a.env.release()
			a.env = nil
			a.envReady = false
			a.envInit = false
		}
		a.maybeQuitIfIdle()
	}

	a.miniWin = w
	a.winMap[hwnd] = w
	procSetTimer.Call(hwnd, miniTopTimerID, 3000, 0)
	// Keep mini window hidden until first page load completes so no blank frame flashes.
	a.attachWebView(w, false)
}

func (a *AppHost) saveMiniBoundsNow() {
	if a.miniWin == nil || !a.miniWin.isAlive() {
		return
	}
	if r, _, _ := procIsIconic.Call(a.miniWin.hwnd); r != 0 {
		return
	}
	wr := getWindowRect(a.miniWin.hwnd)
	cr := getClientRect(a.miniWin.hwnd)
	WriteMiniBounds(a.miniStorePath(), Rect{X: wr.X, Y: wr.Y, Width: cr.Width, Height: cr.Height})
}

// --- Isolated Livestream Tool Window (parent <-> child NDJSON IPC) ---

func (a *AppHost) toolStorePath() string {
	if a.cfg.ToolStorePath != "" {
		return a.cfg.ToolStorePath
	}
	dir := a.cfg.ActiveProfile()
	if dir == "" {
		return ""
	}
	return filepath.Join(dir, "tool-window.json")
}

func (a *AppHost) sendToolWindowStatus() {
	displays := len(getDisplays())
	if a.cfg.ToolOnly {
		open := a.toolWin != nil && a.toolWin.isAlive()
		st := ToolStatus{
			Open:       open,
			Fullscreen: open && a.toolWin.borderlessFS,
			Key:        "",
			Layout:     "landscape",
			Displays:   displays,
		}
		if open {
			st.Key = a.toolKey
			st.Layout = a.toolLayout
		}
		a.emitToolIPC(ToolIPCMessage{Type: "status", Status: &st})
		return
	}
	if a.mainWin == nil || !a.mainWin.isAlive() {
		return
	}
	a.toolMu.Lock()
	alive := a.toolCmd != nil && a.toolCmd.ProcessState == nil
	st := a.toolLastStatus
	a.toolMu.Unlock()
	open := alive && st.Open
	out := ToolStatus{
		Open:       open,
		Fullscreen: open && st.Fullscreen,
		Key:        "",
		Layout:     "landscape",
		Displays:   displays,
	}
	if open {
		out.Key = st.Key
		out.Layout = NormalizeToolLayout(st.Layout)
	}
	a.mainWin.postEvent("tool-window-status", out)
}

func (a *AppHost) emitToolIPC(msg ToolIPCMessage) {
	raw, err := json.Marshal(msg)
	if err != nil {
		return
	}
	a.toolOutMu.Lock()
	_, _ = os.Stdout.Write(append(raw, '\n'))
	a.toolOutMu.Unlock()
}

func (a *AppHost) ensureToolProc() {
	a.toolMu.Lock()
	if a.toolCmd != nil && a.toolCmd.ProcessState == nil {
		a.toolMu.Unlock()
		return
	}
	exe, err := os.Executable()
	if err != nil {
		a.toolMu.Unlock()
		return
	}
	toolProfile := filepath.Join(a.cfg.ActiveProfile(), "tool-profile")
	childArgs := []string{
		"--tool-only",
		"--tool-profile=" + toolProfile,
		"--tool-store=" + a.toolStorePath(),
	}
	if a.cfg.DiagLog != "" {
		childArgs = append(childArgs, "--diag-log="+a.cfg.DiagLog)
	}
	for _, ba := range a.cfg.BrowserArgs {
		childArgs = append(childArgs, ba)
	}

	cmd := exec.Command(exe, childArgs...)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		a.toolMu.Unlock()
		return
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		a.toolMu.Unlock()
		return
	}
	a.diag.Trace("spawn-tool-proc")
	if err := cmd.Start(); err != nil {
		_ = stdin.Close()
		a.toolMu.Unlock()
		a.diag.Error("spawn-tool-proc failed: %v", err)
		return
	}
	a.toolCmd = cmd
	a.toolStdin = stdin
	a.toolReady = false
	a.toolPending = nil
	a.toolMu.Unlock()

	go func() {
		sc := bufio.NewScanner(stdout)
		sc.Buffer(make([]byte, 64*1024), 4*1024*1024)
		for sc.Scan() {
			var msg ToolIPCMessage
			if err := json.Unmarshal(sc.Bytes(), &msg); err != nil {
				continue
			}
			a.postUI(func() {
				a.handleToolProcMessage(cmd, msg)
			})
		}
		_ = cmd.Wait()
		a.postUI(func() {
			a.toolMu.Lock()
			if a.toolCmd == cmd {
				a.toolCmd = nil
				a.toolStdin = nil
				a.toolReady = false
				a.toolPending = nil
				a.toolLastStatus = ToolStatus{Layout: "landscape", Displays: 1}
			}
			a.toolMu.Unlock()
			a.diag.Trace("tool-proc-exit")
			a.sendToolWindowStatus()
		})
	}()
}

func (a *AppHost) handleToolProcMessage(cmd *exec.Cmd, msg ToolIPCMessage) {
	a.toolMu.Lock()
	same := a.toolCmd == cmd
	if !same {
		a.toolMu.Unlock()
		return
	}
	if msg.Type == "ready" {
		a.toolReady = true
		queued := a.toolPending
		a.toolPending = nil
		a.toolMu.Unlock()
		for _, item := range queued {
			a.sendToToolProc(item)
		}
		return
	}
	if msg.Type == "status" && msg.Status != nil {
		a.toolLastStatus = *msg.Status
		a.toolMu.Unlock()
		a.sendToolWindowStatus()
		return
	}
	a.toolMu.Unlock()

	switch msg.Type {
	case "state":
		if a.mainWin != nil && a.mainWin.isAlive() && msg.State != nil {
			a.mainWin.postEvent("tool-state", msg.State)
		}
	case "toast":
		t := strings.TrimSpace(msg.Msg)
		if a.mainWin != nil && a.mainWin.isAlive() && t != "" {
			if len(t) > 160 {
				t = t[:160]
			}
			a.mainWin.postEvent("tool-toast", t)
		}
	}
}

func (a *AppHost) sendToToolProc(msg ToolIPCMessage) {
	a.toolMu.Lock()
	defer a.toolMu.Unlock()
	if a.toolCmd == nil || a.toolStdin == nil {
		return
	}
	if !a.toolReady {
		if msg.Type == "open" {
			filtered := a.toolPending[:0]
			for _, it := range a.toolPending {
				if it.Type != "open" {
					filtered = append(filtered, it)
				}
			}
			a.toolPending = filtered
		}
		if len(a.toolPending) < 32 {
			a.toolPending = append(a.toolPending, msg)
		}
		return
	}
	if raw, err := json.Marshal(msg); err == nil {
		_, _ = a.toolStdin.Write(append(raw, '\n'))
	}
}

func (a *AppHost) stopToolProc() {
	a.toolMu.Lock()
	cmd := a.toolCmd
	stdin := a.toolStdin
	a.toolCmd = nil
	a.toolStdin = nil
	a.toolReady = false
	a.toolPending = nil
	a.toolLastStatus = ToolStatus{Layout: "landscape", Displays: 1}
	a.toolMu.Unlock()
	if stdin != nil {
		if raw, err := json.Marshal(ToolIPCMessage{Type: "quit"}); err == nil {
			_, _ = stdin.Write(append(raw, '\n'))
		}
		_ = stdin.Close()
	}
	if cmd != nil && cmd.Process != nil {
		go func() {
			time.Sleep(600 * time.Millisecond)
			_ = cmd.Process.Kill()
		}()
	}
}

func (a *AppHost) openToolInMain(rawURL, title, key string, reload bool, layout string) {
	u, ok := ValidateToolURL(rawURL)
	if !ok {
		return
	}
	if len(title) > 40 {
		title = string([]rune(title)[:minInt(40, len([]rune(title)))])
	}
	if title == "" {
		title = "工作台"
	}
	a.ensureToolProc()
	a.sendToToolProc(ToolIPCMessage{
		Type:   "open",
		URL:    u.String(),
		Title:  title,
		Key:    key,
		Reload: reload,
		Layout: NormalizeToolLayout(layout),
	})
}

func (a *AppHost) controlToolInMain(action string) {
	a.toolMu.Lock()
	alive := a.toolCmd != nil
	a.toolMu.Unlock()
	if !alive {
		a.sendToolWindowStatus()
		return
	}
	a.sendToToolProc(ToolIPCMessage{Type: "control", Action: action})
}

// --- Tool Window Implementation (runs inside --tool-only child process) ---

func (a *AppHost) openToolWindow(rawURL, title, key string, reload bool, layout string) {
	parsed, ok := ValidateToolURL(rawURL)
	if !ok {
		return
	}
	toolOrigin := parsed.Scheme + "://" + parsed.Host
	if title == "" {
		title = "工作台"
	}
	nextLayout := NormalizeToolLayout(layout)

	if a.toolWin != nil && a.toolWin.isAlive() {
		if r, _, _ := procIsIconic.Call(a.toolWin.hwnd); r != 0 {
			procShowWindow.Call(a.toolWin.hwnd, SW_RESTORE)
		}
		switched := key != "" && a.toolKey != "" && key != a.toolKey
		layoutChanged := layout != "" && nextLayout != a.toolLayout
		if layout != "" {
			a.applyToolLayout(nextLayout)
		}
		if reload || switched {
			if key != "" {
				a.toolKey = key
			}
			procSetWindowTextW.Call(a.toolWin.hwnd, uintptr(unsafe.Pointer(utf16Ptr(title))))
			q := parsed.Query()
			q.Set("_r", fmt.Sprintf("%d", time.Now().UnixMilli()))
			parsed.RawQuery = q.Encode()
			a.toolWin.navigate(parsed.String())
		} else {
			if layoutChanged {
				a.toolWin.postEvent("tool-cmd", map[string]any{"type": "set_layout", "layout": nextLayout})
			}
			procShowWindow.Call(a.toolWin.hwnd, SW_SHOW)
			procSetForegroundWindow.Call(a.toolWin.hwnd)
		}
		a.sendToolWindowStatus()
		return
	}

	a.toolKey = key
	a.toolLayout = nextLayout
	spec := ToolSpecs[nextLayout]
	displays := getDisplays()
	bounds := ResolveToolBounds(a.toolStorePath(), nextLayout, displays, nil)

	style := uint32(WS_POPUP | WS_THICKFRAME | WS_MINIMIZEBOX | WS_CLIPCHILDREN)
	hInst, _, _ := procGetModuleHandleW.Call(0)
	hwnd, _, err := procCreateWindowExW.Call(
		0,
		uintptr(unsafe.Pointer(utf16Ptr(windowClassTool))),
		uintptr(unsafe.Pointer(utf16Ptr(title))),
		uintptr(style),
		uintptr(bounds.X), uintptr(bounds.Y), uintptr(bounds.Width), uintptr(bounds.Height),
		0, 0, hInst, 0,
	)
	if hwnd == 0 {
		a.diag.Error("CreateWindowExW tool failed: %v", err)
		return
	}

	w := &webWindow{
		kind:          "tool",
		hwnd:          hwnd,
		allowedOrigin: toolOrigin,
		pendingURL:    parsed.String(),
		allowExternal: false,
		isTool:        true,
		borderless:    true,
		dpi:           getWindowDPI(hwnd),
		minWidthDIP:   spec.MinW,
		minHeightDIP:  spec.MinH,
		aspectRatio:   spec.Ratio,
	}
	w.onNavResult = func(ok bool, _ uint32) {
		if ok {
			w.navReady = true
			if !w.shown {
				w.shown = true
				w.resizeWebView()
				procSetWindowPos.Call(w.hwnd, 0, uintptr(bounds.X), uintptr(bounds.Y), uintptr(bounds.Width), uintptr(bounds.Height), SWP_NOZORDER|SWP_FRAMECHANGED|SWP_SHOWWINDOW)
				procShowWindow.Call(w.hwnd, SW_SHOWNORMAL)
				procUpdateWindow.Call(w.hwnd)
				a.sendToolWindowStatus()
			}
			if w.borderlessFS {
				w.postEvent("tool-cmd", map[string]any{"type": "set_fs", "fullscreen": true})
			}
		}
	}
	w.onToolKey = func(vk uint32) bool {
		alt := isKeyDown(VK_MENU)
		ctrl := isKeyDown(VK_CONTROL)
		shift := isKeyDown(VK_SHIFT)
		if alt && vk == VK_TAB {
			return false
		}
		if vk == VK_F11 {
			a.setToolBorderlessFS(!w.borderlessFS)
			return true
		}
		if vk == VK_F12 ||
			(ctrl && shift && (vk == 'I' || vk == 'J' || vk == 'C')) ||
			(ctrl && (vk == 'L' || vk == 'U')) ||
			(alt && vk == 'D') {
			return true
		}
		return false
	}
	w.onMessage = func(src, raw string) {
		if !SameOrigin(src, toolOrigin) {
			return
		}
		var msg struct {
			Type    string          `json:"type"`
			Payload json.RawMessage `json:"payload"`
		}
		if json.Unmarshal([]byte(raw), &msg) != nil {
			return
		}
		switch msg.Type {
		case "tool-state":
			var st map[string]any
			if json.Unmarshal(msg.Payload, &st) == nil && st != nil {
				if lay, ok := st["layout"].(string); ok {
					norm := NormalizeToolLayout(lay)
					if (lay == "portrait" || lay == "classic43" || lay == "landscape") && norm != a.toolLayout {
						a.applyToolLayout(norm)
					}
				}
				a.emitToolIPC(ToolIPCMessage{Type: "state", State: st})
			}
		case "tool-toast":
			var text string
			if json.Unmarshal(msg.Payload, &text) == nil && strings.TrimSpace(text) != "" {
				a.emitToolIPC(ToolIPCMessage{Type: "toast", Msg: strings.TrimSpace(text)})
			}
		case "tool-copy":
			var text string
			if a.toolKey == "lc:official" && json.Unmarshal(msg.Payload, &text) == nil && text != "" {
				if len(text) > 8192 {
					text = text[:8192]
				}
				writeClipboardText(text)
			}
		case "tool-drag":
			if !w.borderlessFS {
				procReleaseCapture.Call()
				procSendMessageW.Call(w.hwnd, WM_NCLBUTTONDOWN, HTCAPTION, 0)
			}
		}
	}
	w.onBoundsChange = func() {
		if !w.borderlessFS {
			procSetTimer.Call(w.hwnd, toolSaveTimerID, 500, 0)
		}
	}
	w.onClose = func() {
		procKillTimer.Call(w.hwnd, toolSaveTimerID)
		w.disposeWebView()
		delete(a.winMap, w.hwnd)
		a.toolWin = nil
		a.toolKey = ""
		a.sendToolWindowStatus()
		if a.cfg.ToolOnly {
			procPostQuitMessage.Call(0)
		}
	}

	a.toolWin = w
	a.winMap[hwnd] = w
	// Keep tool canvas hidden until initial load finishes so no blank black box flashes before render.
	procSetWindowPos.Call(hwnd, 0, uintptr(bounds.X), uintptr(bounds.Y), uintptr(bounds.Width), uintptr(bounds.Height), SWP_NOZORDER|SWP_FRAMECHANGED|SWP_NOACTIVATE)
	a.attachWebView(w, true)
	a.sendToolWindowStatus()
}

func (a *AppHost) applyToolLayout(nextLayout string) {
	mode := NormalizeToolLayout(nextLayout)
	prev := a.toolLayout
	a.toolLayout = mode
	w := a.toolWin
	if w == nil || !w.isAlive() {
		a.sendToolWindowStatus()
		return
	}
	spec := ToolSpecs[mode]
	displays := getDisplays()
	curDisp := PickDisplayForRect(displays, getWindowRect(w.hwnd))
	w.minWidthDIP = spec.MinW
	w.minHeightDIP = spec.MinH
	if w.borderlessFS {
		fs := ToolFullscreenBounds(mode, curDisp)
		w.aspectRatio = 0
		procSetWindowPos.Call(w.hwnd, 0, uintptr(fs.X), uintptr(fs.Y), uintptr(fs.Width), uintptr(fs.Height), SWP_NOZORDER|SWP_FRAMECHANGED)
	} else {
		cur := getWindowRect(w.hwnd)
		curRatio := float64(cur.Width) / float64(maxInt(1, cur.Height))
		if prev != mode || (curRatio-spec.Ratio > 0.03 || spec.Ratio-curRatio > 0.03) {
			next := ResolveToolBounds(a.toolStorePath(), mode, displays, &curDisp)
			w.aspectRatio = 0
			procSetWindowPos.Call(w.hwnd, 0, uintptr(next.X), uintptr(next.Y), uintptr(next.Width), uintptr(next.Height), SWP_NOZORDER|SWP_FRAMECHANGED)
			cp := next
			w.savedBounds = &cp
		}
		w.aspectRatio = spec.Ratio
	}
	a.sendToolWindowStatus()
}

func (a *AppHost) setToolBorderlessFS(on bool) {
	w := a.toolWin
	if w == nil || !w.isAlive() || on == w.borderlessFS {
		return
	}
	spec := ToolSpecs[a.toolLayout]
	displays := getDisplays()
	if on {
		if r, _, _ := procIsIconic.Call(w.hwnd); r != 0 {
			procShowWindow.Call(w.hwnd, SW_RESTORE)
		}
		cur := getWindowRect(w.hwnd)
		cp := cur
		w.savedBounds = &cp
		disp := PickDisplayForRect(displays, cur)
		fs := ToolFullscreenBounds(a.toolLayout, disp)
		w.borderlessFS = true
		w.aspectRatio = 0
		procSetWindowPos.Call(w.hwnd, 0, uintptr(fs.X), uintptr(fs.Y), uintptr(fs.Width), uintptr(fs.Height), SWP_NOZORDER|SWP_FRAMECHANGED)
	} else {
		cur := getWindowRect(w.hwnd)
		disp := PickDisplayForRect(displays, cur)
		w.borderlessFS = false
		w.minWidthDIP = spec.MinW
		w.minHeightDIP = spec.MinH
		target := ResolveToolBounds(a.toolStorePath(), a.toolLayout, displays, &disp)
		if w.savedBounds != nil {
			r := float64(w.savedBounds.Width) / float64(maxInt(1, w.savedBounds.Height))
			if r-spec.Ratio <= 0.04 && spec.Ratio-r <= 0.04 {
				target = *w.savedBounds
			}
		}
		w.aspectRatio = spec.Ratio
		procSetWindowPos.Call(w.hwnd, 0, uintptr(target.X), uintptr(target.Y), uintptr(target.Width), uintptr(target.Height), SWP_NOZORDER|SWP_FRAMECHANGED)
	}
	w.postEvent("tool-cmd", map[string]any{"type": "set_fs", "fullscreen": w.borderlessFS})
	a.sendToolWindowStatus()
}

func (a *AppHost) moveToolNextScreen() {
	w := a.toolWin
	if w == nil || !w.isAlive() {
		return
	}
	displays := getDisplays()
	if len(displays) <= 1 {
		return
	}
	cur := getWindowRect(w.hwnd)
	curDisp := PickDisplayForRect(displays, cur)
	idx := 0
	for i, d := range displays {
		if d.ID == curDisp.ID {
			idx = i
			break
		}
	}
	target := displays[(idx+1)%len(displays)]
	if r, _, _ := procIsIconic.Call(w.hwnd); r != 0 {
		procShowWindow.Call(w.hwnd, SW_RESTORE)
	}
	if w.borderlessFS {
		fs := ToolFullscreenBounds(a.toolLayout, target)
		procSetWindowPos.Call(w.hwnd, 0, uintptr(fs.X), uintptr(fs.Y), uintptr(fs.Width), uintptr(fs.Height), SWP_NOZORDER|SWP_FRAMECHANGED)
		w.savedBounds = nil
	} else {
		wasFullH := a.toolLayout == "portrait" && cur.Height >= curDisp.WorkArea.Height-8
		reqW, reqH := cur.Width, cur.Height
		if wasFullH {
			reqH = target.WorkArea.Height
			reqW = (reqH * 9) / 16
		}
		fw, fh := FitToolSize(reqW, reqH, a.toolLayout, target.WorkArea)
		x := target.WorkArea.X + (target.WorkArea.Width-fw)/2
		y := target.WorkArea.Y + (target.WorkArea.Height-fh)/2
		procSetWindowPos.Call(w.hwnd, 0, uintptr(x), uintptr(y), uintptr(fw), uintptr(fh), SWP_NOZORDER|SWP_FRAMECHANGED)
		b := Rect{X: x, Y: y, Width: fw, Height: fh}
		w.savedBounds = &b
	}
	a.sendToolWindowStatus()
}

func (a *AppHost) controlToolWindow(action string) {
	if action == "status" {
		a.sendToolWindowStatus()
		if a.toolWin != nil && a.toolWin.isAlive() {
			a.toolWin.postEvent("tool-cmd", map[string]any{"type": "reopen_state"})
		}
		return
	}
	if a.toolWin == nil || !a.toolWin.isAlive() {
		a.sendToolWindowStatus()
		if a.cfg.ToolOnly && action == "close" {
			procPostQuitMessage.Call(0)
		}
		return
	}
	switch action {
	case "fullscreen":
		a.setToolBorderlessFS(!a.toolWin.borderlessFS)
	case "next_screen":
		a.moveToolNextScreen()
	case "focus":
		if r, _, _ := procIsIconic.Call(a.toolWin.hwnd); r != 0 {
			procShowWindow.Call(a.toolWin.hwnd, SW_RESTORE)
		}
		procShowWindow.Call(a.toolWin.hwnd, SW_SHOW)
		procSetForegroundWindow.Call(a.toolWin.hwnd)
	case "close":
		procPostMessageW.Call(a.toolWin.hwnd, WM_CLOSE, 0, 0)
	}
}

func (a *AppHost) maybeQuitIfIdle() {
	if a.cfg.ToolOnly {
		return
	}
	if (a.mainWin == nil || !a.mainWin.isAlive()) &&
		(a.miniWin == nil || !a.miniWin.isAlive()) &&
		!a.banner.isActive() {
		a.stopToolProc()
		procPostQuitMessage.Call(0)
	}
}

func (a *AppHost) handleSecondInstance(p secondInstancePayload) {
	a.diag.Trace("second-instance banner=%v", p.BannerOnly)
	moved := false
	if p.PageURL != "" && rePageURL.MatchString(p.PageURL) {
		if u, err := url.Parse(p.PageURL); err == nil {
			newOrigin := u.Scheme + "://" + u.Host
			if newOrigin != a.cfg.Origin {
				moved = true
				a.cfg.Origin = newOrigin
				a.cfg.PageURL = p.PageURL
				if a.mainWin != nil {
					a.mainWin.allowedOrigin = newOrigin
				}
				if a.miniWin != nil {
					a.miniWin.allowedOrigin = newOrigin
					a.miniWin.navigate(BuildMiniURL(p.PageURL))
				}
				if a.banner.isActive() {
					a.banner.updateURL(p.PageURL)
				}
			}
		}
	}
	if p.BannerOnly {
		a.banner.start(a.cfg.PageURL)
		return
	}
	if a.mainWin == nil || !a.mainWin.isAlive() {
		a.createMainWindow("")
		return
	}
	if moved {
		a.mainWin.navigate(a.cfg.PageURL)
	}
	a.bringMainToFront("")
}

func globalWndProc(hwnd uintptr, msg uint32, wparam, lparam uintptr) uintptr {
	app := globalApp
	if app == nil {
		r, _, _ := procDefWindowProcW.Call(hwnd, uintptr(msg), wparam, lparam)
		return r
	}

	if hwnd == app.ipcHwnd {
		switch msg {
		case WM_APP_RUN:
			app.drainUIQueue()
			return 0
		case WM_COPYDATA:
			cds := (*w32CopyDataStruct)(unsafe.Pointer(lparam))
			if cds != nil && cds.DwData == copyDataSecondInstance && cds.CbData > 0 && cds.CbData < 65536 {
				raw := unsafe.Slice((*byte)(cds.LpData), cds.CbData)
				var p secondInstancePayload
				if json.Unmarshal(raw, &p) == nil {
					app.handleSecondInstance(p)
				}
			}
			return 1
		}
		r, _, _ := procDefWindowProcW.Call(hwnd, uintptr(msg), wparam, lparam)
		return r
	}

	if app.banner != nil && hwnd == app.banner.hwnd {
		if ret, handled := app.banner.handleWndProc(hwnd, msg, wparam, lparam); handled {
			return ret
		}
		r, _, _ := procDefWindowProcW.Call(hwnd, uintptr(msg), wparam, lparam)
		return r
	}

	w := app.winMap[hwnd]
	if w != nil {
		switch msg {
		case WM_ERASEBKGND:
			if w.ready {
				return 1
			}
		case WM_NCCALCSIZE:
			if w.borderless && wparam != 0 {
				return 0 // Frameless client fills full window rect.
			}
		case WM_NCHITTEST:
			if w.borderless && !w.borderlessFS {
				x := int(int16(lparam & 0xFFFF))
				y := int(int16((lparam >> 16) & 0xFFFF))
				rc := getWindowRect(hwnd)
				edge := scaleDPI(6, w.dpi)
				onL := x < rc.X+edge
				onR := x >= rc.X+rc.Width-edge
				onT := y < rc.Y+edge
				onB := y >= rc.Y+rc.Height-edge
				switch {
				case onT && onL:
					return HTTOPLEFT
				case onT && onR:
					return HTTOPRIGHT
				case onB && onL:
					return HTBOTTOMLEFT
				case onB && onR:
					return HTBOTTOMRIGHT
				case onL:
					return HTLEFT
				case onR:
					return HTRIGHT
				case onT:
					return HTTOP
				case onB:
					return HTBOTTOM
				}
				return HTCLIENT
			}
		case WM_GETMINMAXINFO:
			if lparam != 0 && w.minWidthDIP > 0 && w.minHeightDIP > 0 {
				mmi := (*w32MinMaxInfo)(unsafe.Pointer(lparam))
				minW := scaleDPI(w.minWidthDIP, w.dpi)
				minH := scaleDPI(w.minHeightDIP, w.dpi)
				if w.borderlessFS {
					minW, minH = 320, 240
				}
				mmi.PtMinTrackSize.X = int32(minW)
				mmi.PtMinTrackSize.Y = int32(minH)
				return 0
			}
		case WM_SIZING:
			if w.aspectRatio > 0 && !w.borderlessFS && lparam != 0 {
				rc := (*w32Rect)(unsafe.Pointer(lparam))
				minW := scaleDPI(w.minWidthDIP, w.dpi)
				minH := scaleDPI(w.minHeightDIP, w.dpi)
				adj := ConstrainAspectRect(
					Rect{X: int(rc.Left), Y: int(rc.Top), Width: int(rc.Right - rc.Left), Height: int(rc.Bottom - rc.Top)},
					int(wparam), w.aspectRatio, minW, minH,
				)
				rc.Left = int32(adj.X)
				rc.Top = int32(adj.Y)
				rc.Right = int32(adj.X + adj.Width)
				rc.Bottom = int32(adj.Y + adj.Height)
				return 1
			}
		case WM_SIZE:
			if wparam != SIZE_MINIMIZED {
				w.resizeWebView()
				if w.onBoundsChange != nil {
					w.onBoundsChange()
				}
			}
			return 0
		case WM_MOVE:
			if w.controller != nil {
				w.controller.notifyPositionChanged()
			}
			if w.onBoundsChange != nil {
				w.onBoundsChange()
			}
			return 0
		case WM_EXITSIZEMOVE:
			if w.onBoundsChange != nil {
				w.onBoundsChange()
			}
			return 0
		case WM_SETFOCUS:
			if w.controller != nil {
				w.controller.moveFocusProgrammatic()
			}
			return 0
		case WM_ACTIVATE:
			if w.kind == "mini" && (wparam&0xFFFF) == WA_INACTIVE {
				if r, _, _ := procIsIconic.Call(hwnd); r == 0 {
					procSetWindowPos.Call(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE)
				}
			}
		case WM_DPICHANGED:
			w.dpi = int(wparam & 0xFFFF)
			if lparam != 0 && !w.borderlessFS {
				sug := (*w32Rect)(unsafe.Pointer(lparam))
				procSetWindowPos.Call(hwnd, 0, uintptr(sug.Left), uintptr(sug.Top), uintptr(sug.Right-sug.Left), uintptr(sug.Bottom-sug.Top), SWP_NOZORDER|SWP_NOACTIVATE)
			}
			w.resizeWebView()
			if w.controller != nil {
				w.controller.notifyPositionChanged()
			}
			return 0
		case WM_TIMER:
			switch wparam {
			case miniTopTimerID:
				if r, _, _ := procIsIconic.Call(hwnd); r == 0 {
					procSetWindowPos.Call(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE)
				}
				return 0
			case miniSaveTimerID:
				procKillTimer.Call(hwnd, miniSaveTimerID)
				app.saveMiniBoundsNow()
				return 0
			case toolSaveTimerID:
				procKillTimer.Call(hwnd, toolSaveTimerID)
				if !w.borderlessFS {
					if r, _, _ := procIsIconic.Call(hwnd); r == 0 {
						WriteToolBounds(app.toolStorePath(), app.toolLayout, getWindowRect(hwnd))
					}
				}
				return 0
			}
		case WM_CLOSE:
			procDestroyWindow.Call(hwnd)
			return 0
		case WM_DESTROY:
			if w.onClose != nil {
				w.onClose()
			}
			return 0
		}
	}
	r, _, _ := procDefWindowProcW.Call(hwnd, uintptr(msg), wparam, lparam)
	return r
}

func main() {
	runtime.LockOSThread()
	dpiMode := initDPIAwareness()

	cfg := ParseArgs(os.Args[1:])
	app := newAppHost(cfg)
	globalApp = app

	defer func() {
		if r := recover(); r != nil {
			app.diag.Error("panic: %v", r)
			os.Exit(exitCodePanic)
		}
	}()

	displays := getDisplays()
	app.diag.Trace(
		"boot pid=%d engine=%s win=%s dpi=%s displays=%s banner=%v tool=%v safe=%v profile=%v",
		os.Getpid(), shellVersion, windowsBuildDiag(), dpiMode, formatDisplaysDiag(displays),
		cfg.BannerOnly, cfg.ToolOnly, cfg.SafeMode, cfg.Profile != "",
	)

	if cfg.PageURL == "" && !cfg.ToolOnly {
		app.diag.Trace("exit: missing pageUrl")
		os.Exit(exitCodeMissingArg)
	}

	hr, _, _ := procCoInitializeEx.Call(0, COINIT_APARTMENTTHREADED)
	if hr == S_OK || hr == 1 {
		defer procCoUninitialize.Call()
	}

	if !cfg.ToolOnly && !app.acquireSingleInstance() {
		app.diag.Trace("single-instance-handoff")
		os.Exit(0)
	}
	app.diag.Trace("single-instance-ok")

	app.bigIcon, app.smallIcon = loadAppIcons()
	if err := app.registerWindowClasses(); err != nil {
		app.diag.Error("register classes: %v", err)
		os.Exit(exitCodePanic)
	}
	if err := app.createIPCWindow(); err != nil {
		app.diag.Error("ipc window: %v", err)
		os.Exit(exitCodePanic)
	}

	if cfg.ToolOnly {
		app.diag.Trace("tool-proc-ready")
		go func() {
			sc := bufio.NewScanner(os.Stdin)
			sc.Buffer(make([]byte, 64*1024), 4*1024*1024)
			for sc.Scan() {
				var msg ToolIPCMessage
				if err := json.Unmarshal(sc.Bytes(), &msg); err != nil {
					continue
				}
				app.postUI(func() {
					switch msg.Type {
					case "open":
						app.openToolWindow(msg.URL, msg.Title, msg.Key, msg.Reload, msg.Layout)
					case "control":
						app.controlToolWindow(msg.Action)
					case "cmd":
						if app.toolWin != nil && app.toolWin.isAlive() && msg.Cmd != nil {
							app.toolWin.postEvent("tool-cmd", msg.Cmd)
						}
					case "quit":
						if app.toolWin != nil && app.toolWin.isAlive() {
							procDestroyWindow.Call(app.toolWin.hwnd)
						}
						procPostQuitMessage.Call(0)
					}
				})
			}
			// Parent disconnected: exit cleanly so no orphan process remains.
			app.postUI(func() {
				if app.toolWin != nil && app.toolWin.isAlive() {
					procDestroyWindow.Call(app.toolWin.hwnd)
				}
				procPostQuitMessage.Call(0)
			})
		}()
		app.emitToolIPC(ToolIPCMessage{Type: "ready"})
	} else if cfg.BannerOnly {
		app.banner.start(cfg.PageURL)
	} else {
		// Pre-check WebView2 before creating main window so missing runtime returns exitCodeNoWebView2 cleanly.
		info := detectWebView2Runtime()
		app.diag.Trace("wv2-precheck found=%v src=%s ch=%s ver=%s", info.Found, info.Source, info.Channel, info.Version)
		if !info.Found {
			app.diag.Error("webview2-runtime-missing")
			os.Exit(exitCodeNoWebView2)
		}
		app.createMainWindow("")
	}

	var msg w32Msg
	for {
		ret, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
		if int32(ret) <= 0 {
			break
		}
		procTranslateMessage.Call(uintptr(unsafe.Pointer(&msg)))
		procDispatchMessageW.Call(uintptr(unsafe.Pointer(&msg)))
	}
	app.stopToolProc()
	if app.env != nil {
		app.env.release()
		app.env = nil
	}
}
