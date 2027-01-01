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
	kind              string // "main" | "mini" | "tool"
	hwnd              uintptr
	controller        *iCoreWebView2Controller
	webview           *iCoreWebView2
	handlers          []*comHandler
	allowedOrigin     string
	pendingURL        string
	ready             bool
	navReady          bool
	shown             bool
	allowExternal     bool
	isTool            bool
	toolKind          string // "official" | "lan_view"
	exactPhysW        int
	exactPhysH        int
	dpi               int
	minWidthDIP       int
	minHeightDIP      int
	aspectRatio       float64
	borderless        bool
	borderlessFS      bool
	suppressDPIChange bool
	savedBounds       *Rect // physical px while toggling fullscreen
	onClose           func()
	onMessage         func(src, jsonText string)
	onNavResult       func(ok bool, errStatus uint32)
	onProcessFail     func(kind uint32)
	onToolKey         func(vk uint32) bool
	onBoundsChange    func()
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
		_ = w.webview.navigate(target)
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

func (w *webWindow) trackHandler(h *comHandler) *comHandler {
	w.handlers = append(w.handlers, h)
	return h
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
	for _, h := range w.handlers {
		h.free()
	}
	w.handlers = nil
}

type AppHost struct {
	cfg       Config
	diag      *DiagLogger
	bigIcon   uintptr
	smallIcon uintptr
	ipcHwnd   uintptr
	mutexH    uintptr

	env      *iCoreWebView2Environment
	envInit  bool
	envReady bool
	envSub   string
	envGen   uint64
	envQueue []func()
	wv2Info  webView2RuntimeInfo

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
	mainColorRef := uintptr(0x00FAF6F4) // light #F4F6FA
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

func (a *AppHost) hasLiveWebWindow() bool {
	return (a.mainWin != nil && a.mainWin.isAlive()) ||
		(a.miniWin != nil && a.miniWin.isAlive()) ||
		(a.toolWin != nil && a.toolWin.isAlive())
}

func (a *AppHost) cleanupFailedWindow(w *webWindow, exitCode int) {
	if w != nil && w.isAlive() {
		procDestroyWindow.Call(w.hwnd)
	}
	if !a.banner.isActive() && !a.hasLiveWebWindow() {
		os.Exit(exitCode)
	}
}

func (a *AppHost) ensureEnv(subdir string, readyFn func()) {
	if subdir == "" {
		subdir = "wv2"
	}
	if a.envReady && a.env != nil && a.envSub == subdir {
		readyFn()
		return
	}
	if a.envSub != "" && a.envSub != subdir {
		a.envGen++
		if a.env != nil {
			a.env.release()
			a.env = nil
		}
		a.envReady = false
		a.envInit = false
		a.envSub = ""
		a.envQueue = nil
	}
	a.envQueue = append(a.envQueue, readyFn)
	if a.envInit {
		return
	}
	a.envInit = true
	a.envSub = subdir
	a.envGen++
	gen := a.envGen
	userDir := a.cfg.ActiveProfile()
	if userDir == "" {
		if base, err := os.UserCacheDir(); err == nil {
			userDir = filepath.Join(base, "stzb-warroom", "window")
		}
	}
	wv2Dir := filepath.Join(userDir, subdir)
	addArgs := a.cfg.AdditionalBrowserArguments()
	a.diag.Trace("wv2-env-create safe=%v args=%q dir=%s", a.cfg.SafeMode, addArgs, wv2Dir)
	started := time.Now()
	info, err := createWebView2Environment(wv2Dir, addArgs, a.diag, func(hr uintptr, env *iCoreWebView2Environment) {
		a.postUI(func() {
			if gen != a.envGen {
				if env != nil {
					env.release()
				}
				return
			}
			if !hrOK(hr) || env == nil {
				a.diag.Error("wv2-env-failed hr=0x%08X elapsed=%dms", uint32(hr), time.Since(started).Milliseconds())
				a.envInit = false
				a.envReady = false
				a.envSub = ""
				a.envQueue = nil
				// Destroy any unshown pending windows so future opens are never permanently locked out.
				if a.mainWin != nil && !a.mainWin.navReady {
					a.cleanupFailedWindow(a.mainWin, exitCodeLoadFail)
				}
				if a.miniWin != nil && !a.miniWin.navReady {
					a.cleanupFailedWindow(a.miniWin, exitCodeLoadFail)
				}
				if a.toolWin != nil && !a.toolWin.navReady {
					a.cleanupFailedWindow(a.toolWin, exitCodeLoadFail)
				}
				return
			}
			// If all web windows closed while environment was initializing, release immediately to save RAM.
			if !a.hasLiveWebWindow() {
				env.release()
				a.envInit = false
				a.envReady = false
				a.envSub = ""
				a.envQueue = nil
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
		a.envSub = ""
		a.envQueue = nil
		code := exitCodeLoadFail
		if errors.Is(err, errWebView2Missing) {
			a.diag.Error("webview2-runtime-missing")
			code = exitCodeNoWebView2
		} else {
			a.diag.Error("wv2-env-error: %v", err)
		}
		// Never kill an active banner-only process when a banner click fails to open WebView2;
		// destroy unshown pending windows and fall back gracefully.
		if a.banner.isActive() {
			if a.mainWin != nil && !a.mainWin.navReady {
				procDestroyWindow.Call(a.mainWin.hwnd)
			}
			if errors.Is(err, errWebView2Missing) && a.cfg.PageURL != "" {
				openExternalURL(BuildHashURL(a.cfg.PageURL, "notices"))
			}
			return
		}
		os.Exit(code)
	}
}

func (a *AppHost) attachWebView(w *webWindow, bgDark bool) {
	subdir := "wv2"
	if w.kind == "tool" && w.toolKind == "lan_view" {
		subdir = "wv2-lan"
	}
	a.ensureEnv(subdir, func() {
		if !w.isAlive() || a.env == nil {
			return
		}
		started := time.Now()
		var ctrlHandler *comHandler
		ctrlHandler = newCOMHandler(iidCtrlCompletedHandler, func(hr, ctrlPtr uintptr) uintptr {
			defer ctrlHandler.free()
			var ctrl *iCoreWebView2Controller
			if hrOK(hr) && ctrlPtr != 0 {
				ctrl = (*iCoreWebView2Controller)(unsafe.Pointer(ctrlPtr))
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
				if !hrOK(hr) || ctrl == nil {
					a.diag.Error("wv2-ctrl-failed kind=%s hr=0x%08X", w.kind, uint32(hr))
					if !w.navReady {
						a.cleanupFailedWindow(w, exitCodeLoadFail)
					}
					return
				}
				wv, err := ctrl.coreWebView2()
				if err != nil {
					a.diag.Error("wv2-core-failed kind=%s err=%v", w.kind, err)
					ctrl.close()
					ctrl.release()
					if !w.navReady {
						a.cleanupFailedWindow(w, exitCodeLoadFail)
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
				enableWebMsg := w.kind == "main" || w.kind == "tool"
				if s := wv.getSettings(); s != nil {
					s.configure(!w.isTool, false, w.isTool, enableWebMsg)
					s.release()
				}
				w.resizeWebView()
				ctrl.putVisible(true)

				if enableWebMsg {
					role := "main"
					if w.kind == "tool" {
						if w.toolKind == "lan_view" {
							role = "lan_view"
						} else {
							role = "official"
						}
					}
					if err := wv.addScriptOnDocumentCreated(BridgeJS(w.allowedOrigin, role)); err != nil {
						a.diag.Error("wv2-bridge-inject kind=%s err=%v", w.kind, err)
					}
				}

				wv.addNavigationStarting(w.trackHandler(newCOMHandler(iidNavStartingHandler, func(_sender, argsPtr uintptr) uintptr {
					args := (*navStartingArgs)(unsafe.Pointer(argsPtr))
					target := args.uri()
					if target == "" || strings.HasPrefix(target, "about:") {
						return S_OK
					}
					if w.kind == "tool" && w.toolKind == "lan_view" {
						parsedNav, okNav := ValidateLanViewURL(target)
						if !okNav || !SameOrigin(parsedNav.String(), w.allowedOrigin) {
							a.diag.Error("tool-nav-cancel kind=lan_view ok=%v", okNav)
							args.putCancel(true)
						}
						return S_OK
					}
					if !SameOrigin(target, w.allowedOrigin) {
						args.putCancel(true)
						if w.allowExternal {
							openExternalURL(target)
						}
					}
					return S_OK
				})))

				wv.addFrameNavigationStarting(w.trackHandler(newCOMHandler(iidNavStartingHandler, func(_sender, argsPtr uintptr) uintptr {
					args := (*navStartingArgs)(unsafe.Pointer(argsPtr))
					target := args.uri()
					if target == "" || strings.HasPrefix(target, "about:") {
						return S_OK
					}
					if w.kind == "tool" && w.toolKind == "lan_view" {
						parsedNav, okNav := ValidateLanViewURL(target)
						if !okNav || !SameOrigin(parsedNav.String(), w.allowedOrigin) {
							args.putCancel(true)
						}
						return S_OK
					}
					if !SameOrigin(target, w.allowedOrigin) {
						args.putCancel(true)
					}
					return S_OK
				})))

				wv.addNewWindowRequested(w.trackHandler(newCOMHandler(iidNewWindowRequestedHandler, func(_sender, argsPtr uintptr) uintptr {
					args := (*newWindowArgs)(unsafe.Pointer(argsPtr))
					target := args.uri()
					args.putHandled(true)
					if w.allowExternal && target != "" {
						openExternalURL(target)
					}
					return S_OK
				})))

				// Deny all browser permission prompts (matches Electron only allowing sanitized clipboard write).
				wv.addPermissionRequested(w.trackHandler(newCOMHandler(iidPermissionRequestedHandler, func(_sender, argsPtr uintptr) uintptr {
					args := (*permissionArgs)(unsafe.Pointer(argsPtr))
					args.putState(2) // COREWEBVIEW2_PERMISSION_STATE_DENY
					return S_OK
				})))

				wv.addNavigationCompleted(w.trackHandler(newCOMHandler(iidNavCompletedHandler, func(_sender, argsPtr uintptr) uintptr {
					args := (*navCompletedArgs)(unsafe.Pointer(argsPtr))
					ok, errStatus := args.result()
					a.diag.Trace("nav-done kind=%s ok=%v status=%d elapsed=%dms", w.kind, ok, errStatus, time.Since(started).Milliseconds())
					if w.onNavResult != nil {
						w.onNavResult(ok, errStatus)
					}
					return S_OK
				})))

				wv.addProcessFailed(w.trackHandler(newCOMHandler(iidProcessFailedHandler, func(_sender, argsPtr uintptr) uintptr {
					args := (*processFailedArgs)(unsafe.Pointer(argsPtr))
					kind := args.kind()
					a.diag.Error("render-process-gone kind=%s failKind=%d", w.kind, kind)
					if w.onProcessFail != nil {
						w.onProcessFail(kind)
					}
					return S_OK
				})))

				if w.onMessage != nil {
					wv.addWebMessageReceived(w.trackHandler(newCOMHandler(iidWebMessageReceivedHandler, func(_sender, argsPtr uintptr) uintptr {
						args := (*webMessageArgs)(unsafe.Pointer(argsPtr))
						w.onMessage(args.source(), args.json())
						return S_OK
					})))
				}

				if w.onToolKey != nil {
					ctrl.addAcceleratorKeyPressed(w.trackHandler(newCOMHandler(iidAcceleratorKeyPressedHandler, func(_sender, argsPtr uintptr) uintptr {
						args := (*accelKeyArgs)(unsafe.Pointer(argsPtr))
						keyKind, vk := args.info()
						if keyKind == 0 || keyKind == 2 {
							if w.onToolKey(vk) {
								args.putHandled(true)
							}
						}
						return S_OK
					})))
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
		if err := a.env.createController(w.hwnd, ctrlHandler); err != nil {
			ctrlHandler.free()
			a.diag.Error("createController kind=%s err=%v", w.kind, err)
			if !w.navReady {
				a.cleanupFailedWindow(w, exitCodeLoadFail)
			}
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
	dpi := NormalizeDPI(disp.DPI)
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
		if !a.banner.isActive() {
			os.Exit(exitCodeLoadFail)
		}
		return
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
		} else if errStatus != 14 { // 14 = OperationCanceled (303 redirect /?k= -> /)
			a.diag.Error("did-fail-load: status=%d", errStatus)
			if !w.navReady {
				a.cleanupFailedWindow(w, exitCodeLoadFail)
			}
		}
	}
	w.onProcessFail = func(kind uint32) {
		// 0 = BROWSER_PROCESS_EXITED, 1 = RENDER_PROCESS_EXITED
		if (kind == 0 || kind == 1) && !w.navReady {
			a.cleanupFailedWindow(w, exitCodeRenderGone)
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
		if a.mainWin == w {
			a.mainWin = nil
		}
		if !a.hasLiveWebWindow() && a.env != nil {
			a.env.release()
			a.env = nil
			a.envReady = false
			a.envInit = false
		}
		a.maybeQuitIfIdle()
	}

	a.mainWin = w
	a.winMap[hwnd] = w
	a.attachWebView(w, false)
}

func (a *AppHost) bringMainToFront(hash string) {
	if a.mainWin == nil || !a.mainWin.isAlive() {
		a.createMainWindow(hash)
		return
	}
	if !a.mainWin.navReady {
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
	// If WebView2 is absent (browser fallback mode), open the browser directly instead of killing the banner process.
	if a.mainWin == nil || !a.mainWin.isAlive() {
		if !detectWebView2Runtime().Found {
			a.diag.Trace("banner-open-browser-fallback")
			openExternalURL(BuildHashURL(a.cfg.PageURL, "notices"))
			return
		}
	}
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
			PhysW  int    `json:"physW"`
			PhysH  int    `json:"physH"`
		}
		if err := json.Unmarshal(msg.Payload, &p); err != nil {
			a.diag.Error("tool-open-unmarshal: %v", err)
			if a.mainWin != nil && a.mainWin.isAlive() {
				a.mainWin.postEvent("tool-toast", "打开窗口参数异常，请重试")
			}
			return
		}
		a.openToolInMain(p.URL, p.Title, p.Key, p.Reload, p.Layout, p.PhysW, p.PhysH)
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

// --- Mini Notices Window (Always-on-top, DIP-compatible storage) ---

func (a *AppHost) miniStorePath() string {
	dir := a.cfg.ActiveProfile()
	if dir == "" {
		return ""
	}
	return filepath.Join(dir, "notices-window.json")
}

func (a *AppHost) openMiniWindow() {
	if a.miniWin != nil && a.miniWin.isAlive() {
		if !a.miniWin.shown {
			return
		}
		if r, _, _ := procIsIconic.Call(a.miniWin.hwnd); r != 0 {
			procShowWindow.Call(a.miniWin.hwnd, SW_RESTORE)
		}
		procSetWindowPos.Call(a.miniWin.hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE|SWP_NOSIZE|SWP_SHOWWINDOW)
		return
	}

	physDisplays := getDisplays()
	dipDisplays := make([]DisplayInfo, len(physDisplays))
	for i, d := range physDisplays {
		dipDisplays[i] = DisplayToDIP(d)
	}
	targetPhys := physDisplays[0]
	dpi := NormalizeDPI(targetPhys.DPI)
	style := uint32(WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_THICKFRAME | WS_MINIMIZEBOX | WS_CLIPCHILDREN)
	exStyle := uint32(WS_EX_TOPMOST)

	winW, winH := adjustWindowSizeForClient(scaleDPI(MiniDefaultSize.Width, dpi), scaleDPI(MiniDefaultSize.Height, dpi), style, exStyle, dpi)
	posX := targetPhys.WorkArea.X + maxInt(0, (targetPhys.WorkArea.Width-winW)/2)
	posY := targetPhys.WorkArea.Y + maxInt(0, (targetPhys.WorkArea.Height-winH)/2)

	if savedDIP, ok := ReadMiniBounds(a.miniStorePath()); ok {
		matchedDIP := PickDisplayForRect(dipDisplays, savedDIP)
		if MiniBoundsVisible(savedDIP, matchedDIP.WorkArea) {
			for i, dd := range dipDisplays {
				if dd.ID == matchedDIP.ID {
					targetPhys = physDisplays[i]
					break
				}
			}
			phys := DIPRectToPhys(savedDIP, targetPhys)
			posX, posY = phys.X, phys.Y
			winW, winH = adjustWindowSizeForClient(phys.Width, phys.Height, style, exStyle, targetPhys.DPI)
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
	w.onNavResult = func(ok bool, errStatus uint32) {
		if ok && !w.shown {
			w.navReady = true
			w.shown = true
			w.resizeWebView()
			procShowWindow.Call(w.hwnd, SW_SHOWNOACTIVATE)
			procSetWindowPos.Call(w.hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_SHOWWINDOW)
		} else if !ok && errStatus != 14 && !w.navReady {
			procDestroyWindow.Call(w.hwnd)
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
		if a.miniWin == w {
			a.miniWin = nil
		}
		if !a.hasLiveWebWindow() && a.env != nil {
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
	a.attachWebView(w, false)
}

func (a *AppHost) saveMiniBoundsNow() {
	if a.miniWin == nil || !a.miniWin.isAlive() || !a.miniWin.shown {
		return
	}
	if r, _, _ := procIsIconic.Call(a.miniWin.hwnd); r != 0 {
		return
	}
	wr := getWindowRect(a.miniWin.hwnd)
	cr := getClientRect(a.miniWin.hwnd)
	disp := PickDisplayForRect(getDisplays(), wr)
	// Store position + client size in logical DIP (compatible with Electron notices-window.json).
	dip := PhysRectToDIP(Rect{X: wr.X, Y: wr.Y, Width: cr.Width, Height: cr.Height}, disp)
	WriteMiniBounds(a.miniStorePath(), dip)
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
		if ba == "--no-sandbox" || ba == "--disable-gpu-sandbox" {
			continue
		}
		childArgs = append(childArgs, ba)
	}

	cmd := exec.Command(exe, childArgs...)
	// Avoid Go's default NUL open for Stderr on Windows systems where Null.sys is disabled.
	cmd.Stderr = io.Discard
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
	if a.toolCmd != cmd {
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
		t := TruncateRunes(strings.TrimSpace(msg.Msg), 160)
		if a.mainWin != nil && a.mainWin.isAlive() && t != "" {
			a.mainWin.postEvent("tool-toast", t)
		}
	}
}

func (a *AppHost) sendToToolProc(msg ToolIPCMessage) {
	a.toolMu.Lock()
	if a.toolCmd == nil || a.toolStdin == nil {
		a.toolMu.Unlock()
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
		a.toolMu.Unlock()
		return
	}
	stdin := a.toolStdin
	a.toolMu.Unlock()
	if raw, err := json.Marshal(msg); err == nil {
		_, _ = stdin.Write(append(raw, '\n'))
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

func (a *AppHost) openToolInMain(rawURL, title, key string, reload bool, layout string, physW, physH int) {
	u, kind, ok := ValidateAnyToolURL(rawURL)
	if !ok {
		scheme, path, hasPort := "", "", false
		if parsed, err := url.Parse(strings.TrimSpace(rawURL)); err == nil {
			scheme, path, hasPort = parsed.Scheme, parsed.Path, parsed.Port() != ""
		}
		a.diag.Error("tool-open-reject scheme=%s path=%s port=%v phys=%dx%d", scheme, path, hasPort, physW, physH)
		if a.mainWin != nil && a.mainWin.isAlive() {
			a.mainWin.postEvent("tool-toast", "播放窗地址校验未通过，请检查外置渲染配置")
		}
		return
	}
	a.diag.Trace("tool-open-req kind=%s key=%s layout=%s phys=%dx%d", kind, key, layout, physW, physH)
	title = TruncateRunes(strings.TrimSpace(title), 40)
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
		PhysW:  physW,
		PhysH:  physH,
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

func (a *AppHost) openToolWindow(rawURL, title, key string, reload bool, layout string, physW, physH int) {
	parsed, toolKind, ok := ValidateAnyToolURL(rawURL)
	if !ok {
		return
	}
	toolOrigin := parsed.Scheme + "://" + parsed.Host
	if title == "" {
		title = "工作台"
	}
	nextLayout := NormalizeToolLayout(layout)
	useExactPhys := toolKind == "lan_view" && physW >= 320 && physH >= 240 && physW <= 7680 && physH <= 4320

	if a.toolWin != nil && a.toolWin.isAlive() {
		if a.toolWin.toolKind != toolKind || !SameOrigin(parsed.String(), a.toolWin.allowedOrigin) {
			// Switching between official HTTPS canvas and LAN video view requires a fresh window/origin binding.
			// Clear a.toolWin before DestroyWindow so onClose does not emit PostQuitMessage in --tool-only mode.
			oldWin := a.toolWin
			a.toolWin = nil
			procDestroyWindow.Call(oldWin.hwnd)
		}
	}

	if a.toolWin != nil && a.toolWin.isAlive() {
		if r, _, _ := procIsIconic.Call(a.toolWin.hwnd); r != 0 {
			procShowWindow.Call(a.toolWin.hwnd, SW_RESTORE)
		}
		switched := key != "" && a.toolKey != "" && key != a.toolKey
		layoutChanged := layout != "" && nextLayout != a.toolLayout
		physChanged := (useExactPhys && (a.toolWin.exactPhysW != physW || a.toolWin.exactPhysH != physH)) ||
			(!useExactPhys && (a.toolWin.exactPhysW != 0 || a.toolWin.exactPhysH != 0))
		if useExactPhys {
			a.toolWin.exactPhysW = physW
			a.toolWin.exactPhysH = physH
		} else {
			a.toolWin.exactPhysW = 0
			a.toolWin.exactPhysH = 0
		}
		if layout != "" || physChanged {
			a.applyToolLayout(nextLayout)
		}
		if reload || switched {
			if key != "" {
				a.toolKey = key
			}
			procSetWindowTextW.Call(a.toolWin.hwnd, uintptr(unsafe.Pointer(utf16Ptr(title))))
			if toolKind == "official" {
				q := parsed.Query()
				q.Set("_r", fmt.Sprintf("%d", time.Now().UnixMilli()))
				parsed.RawQuery = q.Encode()
			}
			a.toolWin.navigate(parsed.String())
		} else {
			if layoutChanged && toolKind == "official" {
				a.toolWin.postEvent("tool-cmd", map[string]any{"type": "set_layout", "layout": nextLayout})
			}
			if a.toolWin.shown {
				procShowWindow.Call(a.toolWin.hwnd, SW_SHOW)
				procSetForegroundWindow.Call(a.toolWin.hwnd)
			}
		}
		a.sendToolWindowStatus()
		return
	}

	a.toolKey = key
	a.toolLayout = nextLayout
	spec := ToolSpecs[nextLayout]
	displays := getDisplays()
	var bounds Rect
	var disp DisplayInfo
	if useExactPhys {
		var okExact bool
		bounds, disp, okExact = ResolveExactPhysToolBounds(physW, physH, displays, nil)
		if !okExact {
			bounds, disp = ResolveToolBounds(a.toolStorePath(), nextLayout, displays, nil)
		}
	} else {
		bounds, disp = ResolveToolBounds(a.toolStorePath(), nextLayout, displays, nil)
	}
	ratio := spec.Ratio
	if useExactPhys {
		ratio = float64(physW) / float64(physH)
	}

	style := uint32(WS_POPUP | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_CLIPCHILDREN)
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
		toolKind:      toolKind,
		exactPhysW:    0,
		exactPhysH:    0,
		borderless:    true,
		dpi:           NormalizeDPI(disp.DPI),
		minWidthDIP:   spec.MinW,
		minHeightDIP:  spec.MinH,
		aspectRatio:   ratio,
	}
	if useExactPhys {
		w.exactPhysW = physW
		w.exactPhysH = physH
		w.minWidthDIP = 320
		w.minHeightDIP = 240
	}
	w.onNavResult = func(ok bool, errStatus uint32) {
		if ok {
			w.navReady = true
			if !w.shown {
				w.shown = true
				w.resizeWebView()
				// Never pass stale initial bounds here; layout/fullscreen/screen may already have changed.
				procSetWindowPos.Call(w.hwnd, 0, 0, 0, 0, 0, SWP_NOMOVE|SWP_NOSIZE|SWP_NOZORDER|SWP_FRAMECHANGED|SWP_SHOWWINDOW)
				procShowWindow.Call(w.hwnd, SW_SHOWNORMAL)
				procUpdateWindow.Call(w.hwnd)
				a.sendToolWindowStatus()
			}
			if w.borderlessFS {
				w.postEvent("tool-cmd", map[string]any{"type": "set_fs", "fullscreen": true})
			}
		} else if errStatus != 14 && !w.navReady {
			a.diag.Error("tool did-fail-load: kind=%s status=%d", w.toolKind, errStatus)
			a.emitToolIPC(ToolIPCMessage{Type: "toast", Msg: fmt.Sprintf("播放窗加载失败（错误码 %d）", errStatus)})
			procDestroyWindow.Call(w.hwnd)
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
		if w.toolKind == "lan_view" {
			if !SameOrigin(src, w.allowedOrigin) {
				return
			}
		} else if _, valid := ValidateToolURL(src); !valid {
			return
		}
		var msg struct {
			Type    string          `json:"type"`
			Payload json.RawMessage `json:"payload"`
		}
		if json.Unmarshal([]byte(raw), &msg) != nil {
			return
		}
		if w.toolKind == "lan_view" {
			switch msg.Type {
			case "tool-drag":
				if !w.borderlessFS && isMouseLeftDown() {
					procReleaseCapture.Call()
					procSendMessageW.Call(w.hwnd, WM_NCLBUTTONDOWN, HTCAPTION, packCursorLParam())
				}
			case "tool-resize":
				var edge int
				if !w.borderlessFS && isMouseLeftDown() && json.Unmarshal(msg.Payload, &edge) == nil && edge >= HTLEFT && edge <= HTBOTTOMRIGHT {
					procReleaseCapture.Call()
					procSendMessageW.Call(w.hwnd, WM_NCLBUTTONDOWN, uintptr(edge), packCursorLParam())
				}
			}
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
				a.emitToolIPC(ToolIPCMessage{Type: "toast", Msg: TruncateRunes(strings.TrimSpace(text), 160)})
			}
		case "tool-copy":
			var text string
			if a.toolKey == "lc:official" && json.Unmarshal(msg.Payload, &text) == nil && text != "" {
				writeClipboardText(TruncateRunes(text, 8192))
			}
		case "tool-drag":
			if !w.borderlessFS && isMouseLeftDown() {
				procReleaseCapture.Call()
				procSendMessageW.Call(w.hwnd, WM_NCLBUTTONDOWN, HTCAPTION, packCursorLParam())
			}
		case "tool-resize":
			var edge int
			if !w.borderlessFS && isMouseLeftDown() && json.Unmarshal(msg.Payload, &edge) == nil && edge >= HTLEFT && edge <= HTBOTTOMRIGHT {
				procReleaseCapture.Call()
				procSendMessageW.Call(w.hwnd, WM_NCLBUTTONDOWN, uintptr(edge), packCursorLParam())
			}
		}
	}
	w.onBoundsChange = func() {
		if !w.borderlessFS && w.toolKind != "lan_view" {
			procSetTimer.Call(w.hwnd, toolSaveTimerID, 500, 0)
		}
	}
	w.onClose = func() {
		procKillTimer.Call(w.hwnd, toolSaveTimerID)
		w.disposeWebView()
		delete(a.winMap, w.hwnd)
		if a.toolWin == w {
			a.toolWin = nil
			a.toolKey = ""
			a.sendToolWindowStatus()
			if a.cfg.ToolOnly {
				procPostQuitMessage.Call(0)
			}
		}
	}

	a.toolWin = w
	a.winMap[hwnd] = w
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
	ratio := spec.Ratio
	if w.exactPhysW > 0 && w.exactPhysH > 0 {
		w.minWidthDIP = 320
		w.minHeightDIP = 240
		ratio = float64(w.exactPhysW) / float64(w.exactPhysH)
	} else {
		w.minWidthDIP = spec.MinW
		w.minHeightDIP = spec.MinH
	}
	if w.borderlessFS {
		fs := ToolFullscreenBounds(mode, curDisp)
		w.aspectRatio = 0
		procSetWindowPos.Call(w.hwnd, 0, uintptr(fs.X), uintptr(fs.Y), uintptr(fs.Width), uintptr(fs.Height), SWP_NOZORDER|SWP_FRAMECHANGED)
	} else if w.exactPhysW > 0 && w.exactPhysH > 0 {
		if next, _, okExact := ResolveExactPhysToolBounds(w.exactPhysW, w.exactPhysH, displays, &curDisp); okExact {
			w.aspectRatio = 0
			procSetWindowPos.Call(w.hwnd, 0, uintptr(next.X), uintptr(next.Y), uintptr(next.Width), uintptr(next.Height), SWP_NOZORDER|SWP_FRAMECHANGED)
			cp := next
			w.savedBounds = &cp
		}
		w.aspectRatio = ratio
	} else {
		cur := getWindowRect(w.hwnd)
		curRatio := float64(cur.Width) / float64(maxInt(1, cur.Height))
		if prev != mode || (curRatio-spec.Ratio > 0.03 || spec.Ratio-curRatio > 0.03) {
			next, _ := ResolveToolBounds(a.toolStorePath(), mode, displays, &curDisp)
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
		if w.exactPhysW > 0 && w.exactPhysH > 0 {
			w.minWidthDIP = 320
			w.minHeightDIP = 240
			ratio := float64(w.exactPhysW) / float64(w.exactPhysH)
			target, _, okExact := ResolveExactPhysToolBounds(w.exactPhysW, w.exactPhysH, displays, &disp)
			if !okExact {
				target, _ = ResolveToolBounds(a.toolStorePath(), a.toolLayout, displays, &disp)
			}
			w.aspectRatio = ratio
			procSetWindowPos.Call(w.hwnd, 0, uintptr(target.X), uintptr(target.Y), uintptr(target.Width), uintptr(target.Height), SWP_NOZORDER|SWP_FRAMECHANGED)
		} else {
			w.minWidthDIP = spec.MinW
			w.minHeightDIP = spec.MinH
			target, _ := ResolveToolBounds(a.toolStorePath(), a.toolLayout, displays, &disp)
			if w.savedBounds != nil {
				r := float64(w.savedBounds.Width) / float64(maxInt(1, w.savedBounds.Height))
				if r-spec.Ratio <= 0.04 && spec.Ratio-r <= 0.04 {
					target = *w.savedBounds
				}
			}
			w.aspectRatio = spec.Ratio
			procSetWindowPos.Call(w.hwnd, 0, uintptr(target.X), uintptr(target.Y), uintptr(target.Width), uintptr(target.Height), SWP_NOZORDER|SWP_FRAMECHANGED)
		}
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
	// Suppress WM_DPICHANGED default suggested rect while moving programmatically across different-DPI displays.
	w.suppressDPIChange = true
	defer func() { w.suppressDPIChange = false }()
	if w.borderlessFS {
		fs := ToolFullscreenBounds(a.toolLayout, target)
		procSetWindowPos.Call(w.hwnd, 0, uintptr(fs.X), uintptr(fs.Y), uintptr(fs.Width), uintptr(fs.Height), SWP_NOZORDER|SWP_FRAMECHANGED)
		w.savedBounds = nil
	} else if w.exactPhysW > 0 && w.exactPhysH > 0 {
		if phys, _, okExact := ResolveExactPhysToolBounds(w.exactPhysW, w.exactPhysH, displays, &target); okExact {
			procSetWindowPos.Call(w.hwnd, 0, uintptr(phys.X), uintptr(phys.Y), uintptr(phys.Width), uintptr(phys.Height), SWP_NOZORDER|SWP_FRAMECHANGED)
			w.dpi = NormalizeDPI(target.DPI)
			cp := phys
			w.savedBounds = &cp
		}
	} else {
		curDIP := PhysRectToDIP(cur, curDisp)
		curDispDIP := DisplayToDIP(curDisp)
		targetDIP := DisplayToDIP(target)
		wasFullH := a.toolLayout == "portrait" && curDIP.Height >= curDispDIP.WorkArea.Height-8
		reqW, reqH := curDIP.Width, curDIP.Height
		if wasFullH {
			reqH = targetDIP.WorkArea.Height
			reqW = (reqH * 9) / 16
		}
		fw, fh := FitToolSize(reqW, reqH, a.toolLayout, targetDIP.WorkArea)
		xDIP := targetDIP.WorkArea.X + (targetDIP.WorkArea.Width-fw)/2
		yDIP := targetDIP.WorkArea.Y + (targetDIP.WorkArea.Height-fh)/2
		phys := DIPRectToPhys(Rect{X: xDIP, Y: yDIP, Width: fw, Height: fh}, target)
		procSetWindowPos.Call(w.hwnd, 0, uintptr(phys.X), uintptr(phys.Y), uintptr(phys.Width), uintptr(phys.Height), SWP_NOZORDER|SWP_FRAMECHANGED)
		w.dpi = NormalizeDPI(target.DPI)
		cp := phys
		w.savedBounds = &cp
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
		if a.toolWin.shown {
			procShowWindow.Call(a.toolWin.hwnd, SW_SHOW)
			procSetForegroundWindow.Call(a.toolWin.hwnd)
		}
	case "close":
		procPostMessageW.Call(a.toolWin.hwnd, WM_CLOSE, 0, 0)
	}
}

func (a *AppHost) maybeQuitIfIdle() {
	if a.cfg.ToolOnly {
		return
	}
	if !a.hasLiveWebWindow() && !a.banner.isActive() {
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
				if !VerifySecondInstanceURL(a.cfg.ActiveProfile(), p.PageURL) {
					a.diag.Error("second-instance-reject")
					return
				}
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
		if !a.banner.isActive() {
			a.banner.start(a.cfg.PageURL)
		}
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
			if cds != nil && cds.DwData == copyDataSecondInstance && cds.CbData > 0 && cds.CbData < 65536 && cds.LpData != nil {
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
				return 0
			}
		case WM_NCHITTEST:
			if w.borderless {
				if w.borderlessFS {
					return HTCLIENT
				}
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
				} else if w.exactPhysW > 0 && w.exactPhysH > 0 {
					// Use physical minimums so 200% DPI does not inflate narrow portrait windows past their exact width.
					minW = minInt(320, w.exactPhysW)
					minH = minInt(240, w.exactPhysH)
				} else if w.isTool {
					disp := PickDisplayForRect(getDisplays(), getWindowRect(hwnd))
					if minW > disp.WorkArea.Width {
						minW = maxInt(320, disp.WorkArea.Width)
					}
					if minH > disp.WorkArea.Height {
						minH = maxInt(240, disp.WorkArea.Height)
					}
				}
				mmi.PtMinTrackSize.X = int32(minW)
				mmi.PtMinTrackSize.Y = int32(minH)
				if w.exactPhysW > 0 && w.exactPhysH > 0 {
					if int(mmi.PtMaxTrackSize.X) > 0 && int(mmi.PtMaxTrackSize.X) < w.exactPhysW {
						mmi.PtMaxTrackSize.X = int32(w.exactPhysW)
					}
					if int(mmi.PtMaxTrackSize.Y) > 0 && int(mmi.PtMaxTrackSize.Y) < w.exactPhysH {
						mmi.PtMaxTrackSize.Y = int32(w.exactPhysH)
					}
				}
				return 0
			}
		case WM_SIZING:
			if w.aspectRatio > 0 && !w.borderlessFS && lparam != 0 {
				rc := (*w32Rect)(unsafe.Pointer(lparam))
				disp := PickDisplayForRect(getDisplays(), Rect{X: int(rc.Left), Y: int(rc.Top), Width: int(rc.Right - rc.Left), Height: int(rc.Bottom - rc.Top)})
				minW := minInt(scaleDPI(w.minWidthDIP, w.dpi), maxInt(320, disp.WorkArea.Width))
				minH := minInt(scaleDPI(w.minHeightDIP, w.dpi), maxInt(240, disp.WorkArea.Height))
				if w.exactPhysW > 0 && w.exactPhysH > 0 {
					minW = minInt(320, w.exactPhysW)
					minH = minInt(240, w.exactPhysH)
				}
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
				if w.shown && w.onBoundsChange != nil {
					w.onBoundsChange()
				}
			}
			return 0
		case WM_MOVE:
			if w.controller != nil {
				w.controller.notifyPositionChanged()
			}
			if w.shown && w.onBoundsChange != nil {
				w.onBoundsChange()
			}
			return 0
		case WM_EXITSIZEMOVE:
			if w.shown && w.onBoundsChange != nil {
				w.onBoundsChange()
			}
			return 0
		case WM_SETFOCUS:
			if w.controller != nil {
				w.controller.moveFocusProgrammatic()
			}
			return 0
		case WM_ACTIVATE:
			if w.kind == "mini" && w.shown && (wparam&0xFFFF) == WA_INACTIVE {
				if r, _, _ := procIsIconic.Call(hwnd); r == 0 {
					procSetWindowPos.Call(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE)
				}
			}
		case WM_DPICHANGED:
			w.dpi = NormalizeDPI(int(wparam & 0xFFFF))
			if lparam != 0 && !w.borderlessFS && !w.suppressDPIChange {
				sug := (*w32Rect)(unsafe.Pointer(lparam))
				if w.exactPhysW > 0 && w.exactPhysH > 0 {
					// Preserve drag anchor (sug.Left, sug.Top) and apply exact physical dimensions on target display.
					displays := getDisplays()
					sugRect := Rect{X: int(sug.Left), Y: int(sug.Top), Width: maxInt(1, int(sug.Right-sug.Left)), Height: maxInt(1, int(sug.Bottom-sug.Top))}
					targetDisp := PickDisplayForRect(displays, sugRect)
					ref := targetDisp.WorkArea
					if w.exactPhysW > ref.Width || w.exactPhysH > ref.Height {
						ref = targetDisp.Bounds
					}
					fw, fh := FitExactPhysSize(w.exactPhysW, w.exactPhysH, ref)
					if fw > 0 && fh > 0 {
						w.suppressDPIChange = true
						procSetWindowPos.Call(hwnd, 0, uintptr(sug.Left), uintptr(sug.Top), uintptr(fw), uintptr(fh), SWP_NOZORDER|SWP_NOACTIVATE)
						w.suppressDPIChange = false
					}
				} else {
					procSetWindowPos.Call(hwnd, 0, uintptr(sug.Left), uintptr(sug.Top), uintptr(sug.Right-sug.Left), uintptr(sug.Bottom-sug.Top), SWP_NOZORDER|SWP_NOACTIVATE)
				}
			}
			w.resizeWebView()
			if w.controller != nil {
				w.controller.notifyPositionChanged()
			}
			return 0
		case WM_TIMER:
			switch wparam {
			case miniTopTimerID:
				if w.shown {
					if r, _, _ := procIsIconic.Call(hwnd); r == 0 {
						procSetWindowPos.Call(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE)
					}
				}
				return 0
			case miniSaveTimerID:
				procKillTimer.Call(hwnd, miniSaveTimerID)
				app.saveMiniBoundsNow()
				return 0
			case toolSaveTimerID:
				procKillTimer.Call(hwnd, toolSaveTimerID)
				if w.shown && !w.borderlessFS {
					if r, _, _ := procIsIconic.Call(hwnd); r == 0 {
						wr := getWindowRect(hwnd)
						disp := PickDisplayForRect(getDisplays(), wr)
						WriteToolBounds(app.toolStorePath(), app.toolLayout, PhysRectToDIP(wr, disp))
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
	if hrOK(hr) || int32(hr) == 1 {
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
						app.openToolWindow(msg.URL, msg.Title, msg.Key, msg.Reload, msg.Layout, msg.PhysW, msg.PhysH)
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
