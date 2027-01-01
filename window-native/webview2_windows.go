//go:build windows && amd64

package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"unicode/utf16"
	"unsafe"
)

var errWebView2Missing = errors.New("Microsoft Edge WebView2 Runtime not installed")

type guid struct {
	Data1 uint32
	Data2 uint16
	Data3 uint16
	Data4 [8]byte
}

func (g guid) equals(other *guid) bool {
	return other != nil && g.Data1 == other.Data1 && g.Data2 == other.Data2 && g.Data3 == other.Data3 && g.Data4 == other.Data4
}

// Official Microsoft.Web.WebView2 1.0.2903.40 WebView2.h GUIDs.
var (
	iidIUnknown                         = guid{0x00000000, 0x0000, 0x0000, [8]byte{0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46}}
	iidICoreWebView2Environment         = guid{0xb96d755e, 0x0319, 0x4e92, [8]byte{0xa2, 0x96, 0x23, 0x43, 0x6f, 0x46, 0xa1, 0xfc}}
	iidICoreWebView2Controller2         = guid{0xc979903e, 0xd4ca, 0x4228, [8]byte{0x92, 0xeb, 0x47, 0xee, 0x3f, 0xa9, 0x6e, 0xab}}
	iidICoreWebView2Settings2           = guid{0xee9a0f68, 0xf46c, 0x4e32, [8]byte{0xac, 0x23, 0xef, 0x8c, 0xac, 0x22, 0x4d, 0x2a}}
	iidICoreWebView2Settings3           = guid{0xfdb5ab74, 0xaf33, 0x4854, [8]byte{0x84, 0xf0, 0x0a, 0x63, 0x1d, 0xeb, 0x5e, 0xba}}
	iidICoreWebView2EnvironmentOptions  = guid{0x2fde08a8, 0x1e9a, 0x4766, [8]byte{0x8c, 0x05, 0x95, 0xa9, 0xce, 0xb9, 0xd1, 0xc5}}

	iidEnvCompletedHandler          = guid{0x4e8a3389, 0xc9d8, 0x4bd2, [8]byte{0xb6, 0xb5, 0x12, 0x4f, 0xee, 0x6c, 0xc1, 0x4d}}
	iidCtrlCompletedHandler         = guid{0x6c4819f3, 0xc9b7, 0x4260, [8]byte{0x81, 0x27, 0xc9, 0xf5, 0xbd, 0xe7, 0xf6, 0x8c}}
	iidNavStartingHandler           = guid{0x9adbe429, 0xf36d, 0x432b, [8]byte{0x9d, 0xdc, 0xf8, 0x88, 0x1f, 0xbd, 0x76, 0xe3}}
	iidNavCompletedHandler          = guid{0xd33a35bf, 0x1c49, 0x4f98, [8]byte{0x93, 0xab, 0x00, 0x6e, 0x05, 0x33, 0xfe, 0x1c}}
	iidNewWindowRequestedHandler    = guid{0xd4c185fe, 0xc81c, 0x4989, [8]byte{0x97, 0xaf, 0x2d, 0x3f, 0xa7, 0xab, 0x56, 0x51}}
	iidPermissionRequestedHandler   = guid{0x15e1c6a3, 0xc72a, 0x4df3, [8]byte{0x91, 0xd7, 0xd0, 0x97, 0xfb, 0xec, 0x6b, 0xfd}}
	iidProcessFailedHandler         = guid{0x79e0aea4, 0x990b, 0x42d9, [8]byte{0xaa, 0x1d, 0x0f, 0xcc, 0x2e, 0x5b, 0xc7, 0xf1}}
	iidWebMessageReceivedHandler    = guid{0x57213f19, 0x00e6, 0x49fa, [8]byte{0x8e, 0x07, 0x89, 0x8e, 0xa0, 0x1e, 0xcb, 0xd2}}
	iidAcceleratorKeyPressedHandler = guid{0xb29c7e28, 0xfa79, 0x41a8, [8]byte{0x8e, 0x44, 0x65, 0x81, 0x1c, 0x76, 0xdc, 0xb2}}
)

type comProc uintptr

//go:uintptrescapes
func (p comProc) call(a ...uintptr) (uintptr, uintptr, error) {
	return syscall.SyscallN(uintptr(p), a...)
}

type iUnknownVtbl struct {
	QueryInterface comProc
	AddRef         comProc
	Release        comProc
}

// --- Exact WebView2.h VTable definitions (verified against Microsoft.Web.WebView2 1.0.2903.40) ---

type iCoreWebView2EnvironmentVtbl struct {
	iUnknownVtbl
	CreateCoreWebView2Controller     comProc
	CreateWebResourceResponse        comProc
	GetBrowserVersionString          comProc
	AddNewBrowserVersionAvailable    comProc
	RemoveNewBrowserVersionAvailable comProc
}

type iCoreWebView2Environment struct {
	vtbl *iCoreWebView2EnvironmentVtbl
}

func (e *iCoreWebView2Environment) release() {
	if e != nil && e.vtbl != nil {
		e.vtbl.Release.call(uintptr(unsafe.Pointer(e)))
	}
}

func (e *iCoreWebView2Environment) browserVersion() string {
	var ptr *uint16
	hr, _, _ := e.vtbl.GetBrowserVersionString.call(uintptr(unsafe.Pointer(e)), uintptr(unsafe.Pointer(&ptr)))
	if !hrOK(hr) || ptr == nil {
		return ""
	}
	defer procCoTaskMemFree.Call(uintptr(unsafe.Pointer(ptr)))
	return utf16PtrToString(ptr)
}

func (e *iCoreWebView2Environment) createController(hwnd uintptr, handler *comHandler) error {
	hr, _, _ := e.vtbl.CreateCoreWebView2Controller.call(uintptr(unsafe.Pointer(e)), hwnd, uintptr(unsafe.Pointer(handler)))
	if !hrOK(hr) {
		return fmt.Errorf("CreateCoreWebView2Controller hr=0x%08X", uint32(hr))
	}
	return nil
}

type iCoreWebView2ControllerVtbl struct {
	iUnknownVtbl
	GetIsVisible                      comProc
	PutIsVisible                      comProc
	GetBounds                         comProc
	PutBounds                         comProc
	GetZoomFactor                     comProc
	PutZoomFactor                     comProc
	AddZoomFactorChanged              comProc
	RemoveZoomFactorChanged           comProc
	SetBoundsAndZoomFactor            comProc
	MoveFocus                         comProc
	AddMoveFocusRequested             comProc
	RemoveMoveFocusRequested          comProc
	AddGotFocus                       comProc
	RemoveGotFocus                    comProc
	AddLostFocus                      comProc
	RemoveLostFocus                   comProc
	AddAcceleratorKeyPressed          comProc
	RemoveAcceleratorKeyPressed       comProc
	GetParentWindow                   comProc
	PutParentWindow                   comProc
	NotifyParentWindowPositionChanged comProc
	Close                             comProc
	GetCoreWebView2                   comProc
	// ICoreWebView2Controller2 extension slots:
	GetDefaultBackgroundColor comProc
	PutDefaultBackgroundColor comProc
}

type iCoreWebView2Controller struct {
	vtbl *iCoreWebView2ControllerVtbl
}

func (c *iCoreWebView2Controller) addRef() {
	if c != nil && c.vtbl != nil {
		c.vtbl.AddRef.call(uintptr(unsafe.Pointer(c)))
	}
}

func (c *iCoreWebView2Controller) release() {
	if c != nil && c.vtbl != nil {
		c.vtbl.Release.call(uintptr(unsafe.Pointer(c)))
	}
}

func (c *iCoreWebView2Controller) close() {
	if c != nil && c.vtbl != nil {
		c.vtbl.Close.call(uintptr(unsafe.Pointer(c)))
	}
}

func (c *iCoreWebView2Controller) putVisible(v bool) {
	if c == nil {
		return
	}
	var b uintptr
	if v {
		b = 1
	}
	c.vtbl.PutIsVisible.call(uintptr(unsafe.Pointer(c)), b)
}

// putBounds passes a 16-byte RECT by pointer per Windows x64 ABI (verified amd64-only build tag).
func (c *iCoreWebView2Controller) putBounds(rc w32Rect) {
	if c == nil {
		return
	}
	c.vtbl.PutBounds.call(uintptr(unsafe.Pointer(c)), uintptr(unsafe.Pointer(&rc)))
}

func (c *iCoreWebView2Controller) notifyPositionChanged() {
	if c == nil {
		return
	}
	c.vtbl.NotifyParentWindowPositionChanged.call(uintptr(unsafe.Pointer(c)))
}

func (c *iCoreWebView2Controller) moveFocusProgrammatic() {
	if c == nil {
		return
	}
	c.vtbl.MoveFocus.call(uintptr(unsafe.Pointer(c)), 0)
}

func (c *iCoreWebView2Controller) addAcceleratorKeyPressed(handler *comHandler) {
	var token int64
	c.vtbl.AddAcceleratorKeyPressed.call(uintptr(unsafe.Pointer(c)), uintptr(unsafe.Pointer(handler)), uintptr(unsafe.Pointer(&token)))
}

func (c *iCoreWebView2Controller) coreWebView2() (*iCoreWebView2, error) {
	var wv *iCoreWebView2
	hr, _, _ := c.vtbl.GetCoreWebView2.call(uintptr(unsafe.Pointer(c)), uintptr(unsafe.Pointer(&wv)))
	if !hrOK(hr) || wv == nil {
		return nil, fmt.Errorf("get_CoreWebView2 hr=0x%08X", uint32(hr))
	}
	return wv, nil
}

func (c *iCoreWebView2Controller) setBackgroundColor(a, r, g, b byte) {
	var c2 *iCoreWebView2Controller
	hr, _, _ := c.vtbl.QueryInterface.call(uintptr(unsafe.Pointer(c)), uintptr(unsafe.Pointer(&iidICoreWebView2Controller2)), uintptr(unsafe.Pointer(&c2)))
	if !hrOK(hr) || c2 == nil {
		return
	}
	defer c2.release()
	col := uint32(a) | (uint32(r) << 8) | (uint32(g) << 16) | (uint32(b) << 24)
	c2.vtbl.PutDefaultBackgroundColor.call(uintptr(unsafe.Pointer(c2)), uintptr(col))
}

type iCoreWebView2Vtbl struct {
	iUnknownVtbl
	GetSettings                            comProc
	GetSource                              comProc
	Navigate                               comProc
	NavigateToString                       comProc
	AddNavigationStarting                  comProc
	RemoveNavigationStarting               comProc
	AddContentLoading                      comProc
	RemoveContentLoading                   comProc
	AddSourceChanged                       comProc
	RemoveSourceChanged                    comProc
	AddHistoryChanged                      comProc
	RemoveHistoryChanged                   comProc
	AddNavigationCompleted                 comProc
	RemoveNavigationCompleted              comProc
	AddFrameNavigationStarting             comProc
	RemoveFrameNavigationStarting          comProc
	AddFrameNavigationCompleted            comProc
	RemoveFrameNavigationCompleted         comProc
	AddScriptDialogOpening                 comProc
	RemoveScriptDialogOpening              comProc
	AddPermissionRequested                 comProc
	RemovePermissionRequested              comProc
	AddProcessFailed                       comProc
	RemoveProcessFailed                    comProc
	AddScriptToExecuteOnDocumentCreated    comProc
	RemoveScriptToExecuteOnDocumentCreated comProc
	ExecuteScript                          comProc
	CapturePreview                         comProc
	Reload                                 comProc
	PostWebMessageAsJSON                   comProc
	PostWebMessageAsString                 comProc
	AddWebMessageReceived                  comProc
	RemoveWebMessageReceived               comProc
	CallDevToolsProtocolMethod             comProc
	GetBrowserProcessID                    comProc
	GetCanGoBack                           comProc
	GetCanGoForward                        comProc
	GoBack                                 comProc
	GoForward                              comProc
	GetDevToolsProtocolEventReceiver       comProc
	Stop                                   comProc
	AddNewWindowRequested                  comProc
	RemoveNewWindowRequested               comProc
	AddDocumentTitleChanged                comProc
	RemoveDocumentTitleChanged             comProc
	GetDocumentTitle                       comProc
	AddHostObjectToScript                  comProc
	RemoveHostObjectFromScript             comProc
	OpenDevToolsWindow                     comProc
	AddContainsFullScreenElementChanged    comProc
	RemoveContainsFullScreenElementChanged comProc
	GetContainsFullScreenElement           comProc
	AddWebResourceRequested                comProc
	RemoveWebResourceRequested             comProc
	AddWebResourceRequestedFilter          comProc
	RemoveWebResourceRequestedFilter       comProc
	AddWindowCloseRequested                comProc
	RemoveWindowCloseRequested             comProc
}

type iCoreWebView2 struct {
	vtbl *iCoreWebView2Vtbl
}

func (w *iCoreWebView2) release() {
	if w != nil && w.vtbl != nil {
		w.vtbl.Release.call(uintptr(unsafe.Pointer(w)))
	}
}

func (w *iCoreWebView2) navigate(target string) error {
	hr, _, _ := w.vtbl.Navigate.call(uintptr(unsafe.Pointer(w)), uintptr(unsafe.Pointer(utf16Ptr(target))))
	if !hrOK(hr) {
		return fmt.Errorf("Navigate hr=0x%08X", uint32(hr))
	}
	return nil
}

func (w *iCoreWebView2) addScriptOnDocumentCreated(js string) error {
	hr, _, _ := w.vtbl.AddScriptToExecuteOnDocumentCreated.call(uintptr(unsafe.Pointer(w)), uintptr(unsafe.Pointer(utf16Ptr(js))), 0)
	if !hrOK(hr) {
		return fmt.Errorf("AddScriptToExecuteOnDocumentCreated hr=0x%08X", uint32(hr))
	}
	return nil
}

func (w *iCoreWebView2) executeScript(js string) {
	if w == nil {
		return
	}
	w.vtbl.ExecuteScript.call(uintptr(unsafe.Pointer(w)), uintptr(unsafe.Pointer(utf16Ptr(js))), 0)
}

func (w *iCoreWebView2) postWebMessageAsJSON(jsonText string) {
	if w == nil {
		return
	}
	w.vtbl.PostWebMessageAsJSON.call(uintptr(unsafe.Pointer(w)), uintptr(unsafe.Pointer(utf16Ptr(jsonText))))
}

func (w *iCoreWebView2) getSettings() *iCoreWebView2Settings {
	var s *iCoreWebView2Settings
	hr, _, _ := w.vtbl.GetSettings.call(uintptr(unsafe.Pointer(w)), uintptr(unsafe.Pointer(&s)))
	if !hrOK(hr) {
		return nil
	}
	return s
}

func (w *iCoreWebView2) browserProcessID() uint32 {
	var pid uint32
	w.vtbl.GetBrowserProcessID.call(uintptr(unsafe.Pointer(w)), uintptr(unsafe.Pointer(&pid)))
	return pid
}

func (w *iCoreWebView2) addNavigationStarting(h *comHandler) {
	var tok int64
	w.vtbl.AddNavigationStarting.call(uintptr(unsafe.Pointer(w)), uintptr(unsafe.Pointer(h)), uintptr(unsafe.Pointer(&tok)))
}

func (w *iCoreWebView2) addFrameNavigationStarting(h *comHandler) {
	var tok int64
	w.vtbl.AddFrameNavigationStarting.call(uintptr(unsafe.Pointer(w)), uintptr(unsafe.Pointer(h)), uintptr(unsafe.Pointer(&tok)))
}

func (w *iCoreWebView2) addNavigationCompleted(h *comHandler) {
	var tok int64
	w.vtbl.AddNavigationCompleted.call(uintptr(unsafe.Pointer(w)), uintptr(unsafe.Pointer(h)), uintptr(unsafe.Pointer(&tok)))
}

func (w *iCoreWebView2) addNewWindowRequested(h *comHandler) {
	var tok int64
	w.vtbl.AddNewWindowRequested.call(uintptr(unsafe.Pointer(w)), uintptr(unsafe.Pointer(h)), uintptr(unsafe.Pointer(&tok)))
}

func (w *iCoreWebView2) addPermissionRequested(h *comHandler) {
	var tok int64
	w.vtbl.AddPermissionRequested.call(uintptr(unsafe.Pointer(w)), uintptr(unsafe.Pointer(h)), uintptr(unsafe.Pointer(&tok)))
}

func (w *iCoreWebView2) addProcessFailed(h *comHandler) {
	var tok int64
	w.vtbl.AddProcessFailed.call(uintptr(unsafe.Pointer(w)), uintptr(unsafe.Pointer(h)), uintptr(unsafe.Pointer(&tok)))
}

func (w *iCoreWebView2) addWebMessageReceived(h *comHandler) {
	var tok int64
	w.vtbl.AddWebMessageReceived.call(uintptr(unsafe.Pointer(w)), uintptr(unsafe.Pointer(h)), uintptr(unsafe.Pointer(&tok)))
}

type iCoreWebView2SettingsVtbl struct {
	iUnknownVtbl
	GetIsScriptEnabled                  comProc
	PutIsScriptEnabled                  comProc
	GetIsWebMessageEnabled              comProc
	PutIsWebMessageEnabled              comProc
	GetAreDefaultScriptDialogsEnabled   comProc
	PutAreDefaultScriptDialogsEnabled   comProc
	GetIsStatusBarEnabled               comProc
	PutIsStatusBarEnabled               comProc
	GetAreDevToolsEnabled               comProc
	PutAreDevToolsEnabled               comProc
	GetAreDefaultContextMenusEnabled    comProc
	PutAreDefaultContextMenusEnabled    comProc
	GetAreHostObjectsAllowed            comProc
	PutAreHostObjectsAllowed            comProc
	GetIsZoomControlEnabled             comProc
	PutIsZoomControlEnabled             comProc
	GetIsBuiltInErrorPageEnabled        comProc
	PutIsBuiltInErrorPageEnabled        comProc
	// ICoreWebView2Settings2:
	GetUserAgent comProc
	PutUserAgent comProc
	// ICoreWebView2Settings3:
	GetAreBrowserAcceleratorKeysEnabled comProc
	PutAreBrowserAcceleratorKeysEnabled comProc
}

type iCoreWebView2Settings struct {
	vtbl *iCoreWebView2SettingsVtbl
}

func (s *iCoreWebView2Settings) release() {
	if s != nil && s.vtbl != nil {
		s.vtbl.Release.call(uintptr(unsafe.Pointer(s)))
	}
}

func (s *iCoreWebView2Settings) configure(allowContextMenu, allowDevTools, forceASCIIUA, enableWebMessage bool) {
	if s == nil {
		return
	}
	boolArg := func(v bool) uintptr {
		if v {
			return 1
		}
		return 0
	}
	s.vtbl.PutIsScriptEnabled.call(uintptr(unsafe.Pointer(s)), 1)
	s.vtbl.PutIsWebMessageEnabled.call(uintptr(unsafe.Pointer(s)), boolArg(enableWebMessage))
	s.vtbl.PutAreDefaultScriptDialogsEnabled.call(uintptr(unsafe.Pointer(s)), 1)
	s.vtbl.PutIsStatusBarEnabled.call(uintptr(unsafe.Pointer(s)), 0)
	s.vtbl.PutAreDevToolsEnabled.call(uintptr(unsafe.Pointer(s)), boolArg(allowDevTools))
	s.vtbl.PutAreDefaultContextMenusEnabled.call(uintptr(unsafe.Pointer(s)), boolArg(allowContextMenu))
	s.vtbl.PutAreHostObjectsAllowed.call(uintptr(unsafe.Pointer(s)), 0)
	s.vtbl.PutIsZoomControlEnabled.call(uintptr(unsafe.Pointer(s)), 0)

	if forceASCIIUA {
		var s2 *iCoreWebView2Settings
		if hr, _, _ := s.vtbl.QueryInterface.call(uintptr(unsafe.Pointer(s)), uintptr(unsafe.Pointer(&iidICoreWebView2Settings2)), uintptr(unsafe.Pointer(&s2))); hrOK(hr) && s2 != nil {
			var uaPtr *uint16
			if hr2, _, _ := s2.vtbl.GetUserAgent.call(uintptr(unsafe.Pointer(s2)), uintptr(unsafe.Pointer(&uaPtr))); hrOK(hr2) && uaPtr != nil {
				ua := utf16PtrToString(uaPtr)
				procCoTaskMemFree.Call(uintptr(unsafe.Pointer(uaPtr)))
				asciiUA := SanitizeASCIIUA(ua)
				if asciiUA != "" && asciiUA != ua {
					s2.vtbl.PutUserAgent.call(uintptr(unsafe.Pointer(s2)), uintptr(unsafe.Pointer(utf16Ptr(asciiUA))))
				}
			}
			s2.release()
		}
	}
	// Disable Edge native browser shortcuts (Ctrl+P, Ctrl+S, Ctrl+F, F5, Alt+Left);
	// standard text editing (Ctrl+C/V/X/A) and AcceleratorKeyPressed (F11) continue to work.
	var s3 *iCoreWebView2Settings
	if hr, _, _ := s.vtbl.QueryInterface.call(uintptr(unsafe.Pointer(s)), uintptr(unsafe.Pointer(&iidICoreWebView2Settings3)), uintptr(unsafe.Pointer(&s3))); hrOK(hr) && s3 != nil {
		s3.vtbl.PutAreBrowserAcceleratorKeysEnabled.call(uintptr(unsafe.Pointer(s3)), 0)
		s3.release()
	}
}

// --- EventArgs VTables (verified against official WebView2.h) ---

type navStartingArgsVtbl struct {
	iUnknownVtbl
	GetUri             comProc
	GetIsUserInitiated comProc
	GetIsRedirected    comProc
	GetRequestHeaders  comProc
	GetCancel          comProc
	PutCancel          comProc
	GetNavigationId    comProc
}

type navStartingArgs struct{ vtbl *navStartingArgsVtbl }

func (a *navStartingArgs) uri() string {
	var p *uint16
	if hr, _, _ := a.vtbl.GetUri.call(uintptr(unsafe.Pointer(a)), uintptr(unsafe.Pointer(&p))); hrOK(hr) && p != nil {
		defer procCoTaskMemFree.Call(uintptr(unsafe.Pointer(p)))
		return utf16PtrToString(p)
	}
	return ""
}

func (a *navStartingArgs) putCancel(cancel bool) {
	var v uintptr
	if cancel {
		v = 1
	}
	a.vtbl.PutCancel.call(uintptr(unsafe.Pointer(a)), v)
}

type navCompletedArgsVtbl struct {
	iUnknownVtbl
	GetIsSuccess      comProc
	GetWebErrorStatus comProc
	GetNavigationId   comProc
}

type navCompletedArgs struct{ vtbl *navCompletedArgsVtbl }

func (a *navCompletedArgs) result() (bool, uint32) {
	var ok int32
	var status uint32
	a.vtbl.GetIsSuccess.call(uintptr(unsafe.Pointer(a)), uintptr(unsafe.Pointer(&ok)))
	a.vtbl.GetWebErrorStatus.call(uintptr(unsafe.Pointer(a)), uintptr(unsafe.Pointer(&status)))
	return ok != 0, status
}

type newWindowArgsVtbl struct {
	iUnknownVtbl
	GetUri             comProc
	PutNewWindow       comProc
	GetNewWindow       comProc
	PutHandled         comProc
	GetHandled         comProc
	GetIsUserInitiated comProc
	GetDeferral        comProc
	GetWindowFeatures  comProc
}

type newWindowArgs struct{ vtbl *newWindowArgsVtbl }

func (a *newWindowArgs) uri() string {
	var p *uint16
	if hr, _, _ := a.vtbl.GetUri.call(uintptr(unsafe.Pointer(a)), uintptr(unsafe.Pointer(&p))); hrOK(hr) && p != nil {
		defer procCoTaskMemFree.Call(uintptr(unsafe.Pointer(p)))
		return utf16PtrToString(p)
	}
	return ""
}

func (a *newWindowArgs) putHandled(handled bool) {
	var v uintptr
	if handled {
		v = 1
	}
	a.vtbl.PutHandled.call(uintptr(unsafe.Pointer(a)), v)
}

type permissionArgsVtbl struct {
	iUnknownVtbl
	GetUri             comProc
	GetPermissionKind  comProc
	GetIsUserInitiated comProc
	GetState           comProc
	PutState           comProc
	GetDeferral        comProc
}

type permissionArgs struct{ vtbl *permissionArgsVtbl }

func (a *permissionArgs) putState(state uint32) {
	a.vtbl.PutState.call(uintptr(unsafe.Pointer(a)), uintptr(state))
}

type processFailedArgsVtbl struct {
	iUnknownVtbl
	GetProcessFailedKind comProc
}

type processFailedArgs struct{ vtbl *processFailedArgsVtbl }

func (a *processFailedArgs) kind() uint32 {
	var k uint32
	a.vtbl.GetProcessFailedKind.call(uintptr(unsafe.Pointer(a)), uintptr(unsafe.Pointer(&k)))
	return k
}

type webMessageArgsVtbl struct {
	iUnknownVtbl
	GetSource                comProc
	GetWebMessageAsJson      comProc
	TryGetWebMessageAsString comProc
}

type webMessageArgs struct{ vtbl *webMessageArgsVtbl }

func (a *webMessageArgs) source() string {
	var p *uint16
	if hr, _, _ := a.vtbl.GetSource.call(uintptr(unsafe.Pointer(a)), uintptr(unsafe.Pointer(&p))); hrOK(hr) && p != nil {
		defer procCoTaskMemFree.Call(uintptr(unsafe.Pointer(p)))
		return utf16PtrToString(p)
	}
	return ""
}

func (a *webMessageArgs) json() string {
	var p *uint16
	if hr, _, _ := a.vtbl.GetWebMessageAsJson.call(uintptr(unsafe.Pointer(a)), uintptr(unsafe.Pointer(&p))); hrOK(hr) && p != nil {
		defer procCoTaskMemFree.Call(uintptr(unsafe.Pointer(p)))
		return utf16PtrToString(p)
	}
	return ""
}

type accelKeyArgsVtbl struct {
	iUnknownVtbl
	GetKeyEventKind      comProc
	GetVirtualKey        comProc
	GetKeyEventLParam    comProc
	GetPhysicalKeyStatus comProc
	GetHandled           comProc
	PutHandled           comProc
}

type accelKeyArgs struct{ vtbl *accelKeyArgsVtbl }

func (a *accelKeyArgs) info() (kind uint32, vk uint32) {
	a.vtbl.GetKeyEventKind.call(uintptr(unsafe.Pointer(a)), uintptr(unsafe.Pointer(&kind)))
	a.vtbl.GetVirtualKey.call(uintptr(unsafe.Pointer(a)), uintptr(unsafe.Pointer(&vk)))
	return kind, vk
}

func (a *accelKeyArgs) putHandled(handled bool) {
	var v uintptr
	if handled {
		v = 1
	}
	a.vtbl.PutHandled.call(uintptr(unsafe.Pointer(a)), v)
}

// --- Scoped COM event/completion handler with strict IID matching & leak-free disposal ---

type comHandlerVtbl struct {
	iUnknownVtbl
	Invoke comProc
}

type comHandler struct {
	vtbl        *comHandlerVtbl
	id          uintptr
	expectedIID guid
}

var (
	handlerMu      sync.Mutex
	handlerNextID  uintptr = 1
	handlerFuncs           = map[uintptr]func(arg1, arg2 uintptr) uintptr{}
	handlerObjects         = map[uintptr]*comHandler{}
	sharedHandlerVtbl      = comHandlerVtbl{
		iUnknownVtbl: iUnknownVtbl{
			QueryInterface: comProc(syscall.NewCallback(comHandlerQI)),
			AddRef:         comProc(syscall.NewCallback(comHandlerAddRef)),
			Release:        comProc(syscall.NewCallback(comHandlerRelease)),
		},
		Invoke: comProc(syscall.NewCallback(comHandlerInvoke)),
	}
)

func newCOMHandler(expectedIID guid, fn func(arg1, arg2 uintptr) uintptr) *comHandler {
	handlerMu.Lock()
	id := handlerNextID
	handlerNextID++
	h := &comHandler{vtbl: &sharedHandlerVtbl, id: id, expectedIID: expectedIID}
	handlerFuncs[id] = fn
	handlerObjects[id] = h
	handlerMu.Unlock()
	return h
}

func (h *comHandler) free() {
	if h == nil {
		return
	}
	handlerMu.Lock()
	delete(handlerFuncs, h.id)
	delete(handlerObjects, h.id)
	handlerMu.Unlock()
}

func comHandlerQI(this, riid, ppv uintptr) uintptr {
	if ppv == 0 {
		return 0x80004003 // E_POINTER
	}
	h := (*comHandler)(unsafe.Pointer(this))
	req := (*guid)(unsafe.Pointer(riid))
	if iidIUnknown.equals(req) || h.expectedIID.equals(req) {
		*(*uintptr)(unsafe.Pointer(ppv)) = this
		return S_OK
	}
	*(*uintptr)(unsafe.Pointer(ppv)) = 0
	return E_NOINTERFACE
}

func comHandlerAddRef(this uintptr) uintptr  { return 1 }
func comHandlerRelease(this uintptr) uintptr { return 1 }

func comHandlerInvoke(this, arg1, arg2 uintptr) uintptr {
	h := (*comHandler)(unsafe.Pointer(this))
	handlerMu.Lock()
	fn := handlerFuncs[h.id]
	handlerMu.Unlock()
	if fn != nil {
		return fn(arg1, arg2)
	}
	return S_OK
}

// --- ICoreWebView2EnvironmentOptions COM object ---

type envOptionsVtbl struct {
	iUnknownVtbl
	GetAdditionalBrowserArguments             comProc
	PutAdditionalBrowserArguments             comProc
	GetLanguage                               comProc
	PutLanguage                               comProc
	GetTargetCompatibleBrowserVersion         comProc
	PutTargetCompatibleBrowserVersion         comProc
	GetAllowSingleSignOnUsingOSPrimaryAccount comProc
	PutAllowSingleSignOnUsingOSPrimaryAccount comProc
}

type envOptionsCOM struct {
	vtbl           *envOptionsVtbl
	additionalArgs string
	language       string
	targetVersion  string
	allowSSO       bool
}

var (
	envOptMu             sync.Mutex
	activeEnvOpt         *envOptionsCOM
	sharedEnvOptionsVtbl = envOptionsVtbl{
		iUnknownVtbl: iUnknownVtbl{
			QueryInterface: comProc(syscall.NewCallback(envOptQI)),
			AddRef:         comProc(syscall.NewCallback(comHandlerAddRef)),
			Release:        comProc(syscall.NewCallback(comHandlerRelease)),
		},
		GetAdditionalBrowserArguments:             comProc(syscall.NewCallback(envOptGetArgs)),
		PutAdditionalBrowserArguments:             comProc(syscall.NewCallback(envOptNop)),
		GetLanguage:                               comProc(syscall.NewCallback(envOptGetLang)),
		PutLanguage:                               comProc(syscall.NewCallback(envOptNop)),
		GetTargetCompatibleBrowserVersion:         comProc(syscall.NewCallback(envOptGetVer)),
		PutTargetCompatibleBrowserVersion:         comProc(syscall.NewCallback(envOptNop)),
		GetAllowSingleSignOnUsingOSPrimaryAccount: comProc(syscall.NewCallback(envOptGetSSO)),
		PutAllowSingleSignOnUsingOSPrimaryAccount: comProc(syscall.NewCallback(envOptNop)),
	}
)

func newEnvOptions(additionalArgs, lang string) *envOptionsCOM {
	opt := &envOptionsCOM{
		vtbl:           &sharedEnvOptionsVtbl,
		additionalArgs: additionalArgs,
		language:       lang,
		targetVersion:  "86.0.616.0",
		allowSSO:       false,
	}
	envOptMu.Lock()
	activeEnvOpt = opt
	envOptMu.Unlock()
	return opt
}

func allocCoTaskUTF16(s string) *uint16 {
	u16 := utf16.Encode([]rune(s + "\x00"))
	ptr, _, _ := procCoTaskMemAlloc.Call(uintptr(len(u16) * 2))
	if ptr == 0 {
		return nil
	}
	copy(unsafe.Slice((*uint16)(unsafe.Pointer(ptr)), len(u16)), u16)
	return (*uint16)(unsafe.Pointer(ptr))
}

func envOptQI(this, riid, ppv uintptr) uintptr {
	if ppv == 0 {
		return 0x80004003
	}
	req := (*guid)(unsafe.Pointer(riid))
	if iidIUnknown.equals(req) || iidICoreWebView2EnvironmentOptions.equals(req) {
		*(*uintptr)(unsafe.Pointer(ppv)) = this
		return S_OK
	}
	*(*uintptr)(unsafe.Pointer(ppv)) = 0
	return E_NOINTERFACE
}

func envOptNop(this, _ uintptr) uintptr { return 1 } // S_FALSE

func envOptGetArgs(this uintptr, out **uint16) uintptr {
	opt := (*envOptionsCOM)(unsafe.Pointer(this))
	*out = allocCoTaskUTF16(opt.additionalArgs)
	return S_OK
}

func envOptGetLang(this uintptr, out **uint16) uintptr {
	opt := (*envOptionsCOM)(unsafe.Pointer(this))
	*out = allocCoTaskUTF16(opt.language)
	return S_OK
}

func envOptGetVer(this uintptr, out **uint16) uintptr {
	opt := (*envOptionsCOM)(unsafe.Pointer(this))
	*out = allocCoTaskUTF16(opt.targetVersion)
	return S_OK
}

func envOptGetSSO(this uintptr, out *int32) uintptr {
	opt := (*envOptionsCOM)(unsafe.Pointer(this))
	if opt.allowSSO {
		*out = 1
	} else {
		*out = 0
	}
	return S_OK
}

// --- Dual-mode WebView2 Runtime discovery & cached DLL loader ---

type webView2RuntimeInfo struct {
	Found   bool
	Source  string // "loader-dll" | "embedded-dll" | "missing"
	Channel string
	Version string
	DLLPath string
}

var wv2Channels = []struct {
	name string
	guid string
}{
	{"stable", "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"},
	{"beta", "{2CD8A007-E189-409D-A2C8-9AF4EF3C72AA}"},
	{"dev", "{0D50BFEC-CD6A-4F9A-964C-C7416E3ACB10}"},
	{"canary", "{65C35B14-6C1D-4122-AC46-7148CC9D6497}"},
}

var (
	wv2DLLMu    sync.Mutex
	wv2DLLCache = map[string]*syscall.DLL{}
)

func loadCachedDLL(dllPath string) (*syscall.DLL, error) {
	wv2DLLMu.Lock()
	defer wv2DLLMu.Unlock()
	if d, ok := wv2DLLCache[dllPath]; ok {
		return d, nil
	}
	var d *syscall.DLL
	if procLoadLibraryExW.Find() == nil {
		h, _, err := procLoadLibraryExW.Call(
			uintptr(unsafe.Pointer(utf16Ptr(dllPath))),
			0,
			loadLibrarySearchDLLLoadDir|loadLibrarySearchSystem32,
		)
		if h != 0 {
			d = &syscall.DLL{Name: dllPath, Handle: syscall.Handle(h)}
		} else {
			// Fall back to standard LoadDLL on legacy Windows without KB2533623 flags.
			var err2 error
			d, err2 = syscall.LoadDLL(dllPath)
			if err2 != nil {
				return nil, err
			}
		}
	} else {
		var err error
		d, err = syscall.LoadDLL(dllPath)
		if err != nil {
			return nil, err
		}
	}
	wv2DLLCache[dllPath] = d
	return d, nil
}

func compareDottedVersion(a, b string) int {
	pa := strings.Split(a, ".")
	pb := strings.Split(b, ".")
	n := len(pa)
	if len(pb) > n {
		n = len(pb)
	}
	for i := 0; i < n; i++ {
		var va, vb int
		if i < len(pa) {
			va, _ = strconv.Atoi(pa[i])
		}
		if i < len(pb) {
			vb, _ = strconv.Atoi(pb[i])
		}
		if va != vb {
			if va > vb {
				return 1
			}
			return -1
		}
	}
	return 0
}

func findEmbeddedDLLFromClients(root uintptr, chName, chGUID string) (webView2RuntimeInfo, bool) {
	subKey := `Software\Microsoft\EdgeUpdate\Clients\` + chGUID
	pv, ok := regReadString(root, subKey, "pv", true)
	if !ok || pv == "" || pv == "0.0.0.0" || compareDottedVersion(pv, "86.0.616.0") < 0 {
		return webView2RuntimeInfo{}, false
	}
	var baseDirs []string
	if loc, ok := regReadString(root, subKey, "location", true); ok && loc != "" {
		baseDirs = append(baseDirs, loc)
	}
	if root == HKEY_LOCAL_MACHINE {
		if pf86 := os.Getenv("ProgramFiles(x86)"); pf86 != "" {
			baseDirs = append(baseDirs, filepath.Join(pf86, "Microsoft", "EdgeWebView", "Application"))
		}
		if pf := os.Getenv("ProgramFiles"); pf != "" {
			baseDirs = append(baseDirs, filepath.Join(pf, "Microsoft", "EdgeWebView", "Application"))
		}
	} else {
		if local := os.Getenv("LOCALAPPDATA"); local != "" {
			baseDirs = append(baseDirs, filepath.Join(local, "Microsoft", "EdgeWebView", "Application"))
		}
	}
	for _, base := range baseDirs {
		dllPath := filepath.Join(base, pv, "EBWebView", "x64", "EmbeddedBrowserWebView.dll")
		if st, err := os.Stat(dllPath); err == nil && !st.IsDir() {
			return webView2RuntimeInfo{
				Found:   true,
				Source:  "embedded-dll",
				Channel: chName,
				Version: pv,
				DLLPath: dllPath,
			}, true
		}
	}
	return webView2RuntimeInfo{}, false
}

func detectWebView2Runtime() webView2RuntimeInfo {
	var detected webView2RuntimeInfo
	for _, ch := range wv2Channels {
		subKey := `Software\Microsoft\EdgeUpdate\ClientState\` + ch.guid
		for _, root := range []uintptr{HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER} {
			ebDir, ok := regReadString(root, subKey, "EBWebView", true)
			if ok && ebDir != "" {
				ver := filepath.Base(ebDir)
				if compareDottedVersion(ver, "86.0.616.0") >= 0 {
					dllPath := filepath.Join(ebDir, "EBWebView", "x64", "EmbeddedBrowserWebView.dll")
					if st, err := os.Stat(dllPath); err == nil && !st.IsDir() {
						detected = webView2RuntimeInfo{
							Found:   true,
							Source:  "embedded-dll",
							Channel: ch.name,
							Version: ver,
							DLLPath: dllPath,
						}
						break
					}
				}
			}
			// Fallback to Clients\{GUID} pv + location for fresh Win11 preinstalled runtimes.
			if info, found := findEmbeddedDLLFromClients(root, ch.name, ch.guid); found {
				detected = info
				break
			}
		}
		if detected.Found {
			break
		}
	}

	if detected.Found {
		return detected
	}

	if exe, err := os.Executable(); err == nil {
		loaderPath := filepath.Join(filepath.Dir(exe), "WebView2Loader.dll")
		if st, err := os.Stat(loaderPath); err == nil && !st.IsDir() {
			return webView2RuntimeInfo{
				Found:   true,
				Source:  "loader-dll",
				Channel: "loader",
				Version: "unknown",
				DLLPath: loaderPath,
			}
		}
	}

	detected.Source = "missing"
	return detected
}

func createWebView2Environment(userDataDir, additionalArgs string, diag *DiagLogger, onReady func(hr uintptr, env *iCoreWebView2Environment)) (webView2RuntimeInfo, error) {
	info := detectWebView2Runtime()
	diag.Trace("wv2-detect found=%v src=%s ch=%s ver=%s dll=%s", info.Found, info.Source, info.Channel, info.Version, info.DLLPath)
	if !info.Found {
		return info, errWebView2Missing
	}

	if userDataDir != "" {
		_ = os.MkdirAll(userDataDir, 0o755)
	}
	opts := newEnvOptions(additionalArgs, "zh-CN")
	var handler *comHandler
	handler = newCOMHandler(iidEnvCompletedHandler, func(hr, envPtr uintptr) uintptr {
		defer handler.free()
		var env *iCoreWebView2Environment
		if hrOK(hr) && envPtr != 0 {
			raw := (*iCoreWebView2Environment)(unsafe.Pointer(envPtr))
			var qiEnv *iCoreWebView2Environment
			if qiHR, _, _ := raw.vtbl.QueryInterface.call(envPtr, uintptr(unsafe.Pointer(&iidICoreWebView2Environment)), uintptr(unsafe.Pointer(&qiEnv))); hrOK(qiHR) && qiEnv != nil {
				env = qiEnv
			} else {
				raw.vtbl.AddRef.call(envPtr)
				env = raw
			}
		}
		onReady(hr, env)
		return S_OK
	})

	dll, err := loadCachedDLL(info.DLLPath)
	if err != nil {
		handler.free()
		return info, fmt.Errorf("load %s failed: %w", info.Source, err)
	}

	if info.Source == "loader-dll" {
		proc, err := dll.FindProc("CreateCoreWebView2EnvironmentWithOptions")
		if err != nil {
			handler.free()
			return info, fmt.Errorf("CreateCoreWebView2EnvironmentWithOptions missing: %w", err)
		}
		hr, _, _ := proc.Call(
			0,
			uintptr(unsafe.Pointer(utf16Ptr(userDataDir))),
			uintptr(unsafe.Pointer(opts)),
			uintptr(unsafe.Pointer(handler)),
		)
		if !hrOK(hr) {
			handler.free()
			if uint32(hr) == 0x80070002 {
				return info, errWebView2Missing
			}
			return info, fmt.Errorf("CreateCoreWebView2EnvironmentWithOptions hr=0x%08X", uint32(hr))
		}
		return info, nil
	}

	proc, err := dll.FindProc("CreateWebViewEnvironmentWithOptionsInternal")
	if err != nil {
		handler.free()
		return info, fmt.Errorf("CreateWebViewEnvironmentWithOptionsInternal missing: %w", err)
	}
	const (
		checkRunning     = 1
		runtimeInstalled = 0
	)
	hr, _, _ := proc.Call(
		checkRunning,
		runtimeInstalled,
		uintptr(unsafe.Pointer(utf16Ptr(userDataDir))),
		uintptr(unsafe.Pointer(opts)),
		uintptr(unsafe.Pointer(handler)),
	)
	if !hrOK(hr) {
		handler.free()
		return info, fmt.Errorf("CreateWebViewEnvironmentWithOptionsInternal hr=0x%08X", uint32(hr))
	}
	return info, nil
}
