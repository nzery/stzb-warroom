//go:build windows

package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"unicode/utf16"
	"unsafe"
)

var (
	modKernel32 = syscall.NewLazyDLL("kernel32.dll")
	modUser32   = syscall.NewLazyDLL("user32.dll")
	modGdi32    = syscall.NewLazyDLL("gdi32.dll")
	modOle32    = syscall.NewLazyDLL("ole32.dll")
	modShell32  = syscall.NewLazyDLL("shell32.dll")
	modAdvapi32 = syscall.NewLazyDLL("advapi32.dll")
	modShcore   = syscall.NewLazyDLL("shcore.dll")
	modDwmapi   = syscall.NewLazyDLL("dwmapi.dll")

	procSetDefaultDllDirectories = modKernel32.NewProc("SetDefaultDllDirectories")
	procLoadLibraryExW           = modKernel32.NewProc("LoadLibraryExW")
)

const (
	loadLibrarySearchDLLLoadDir = 0x00000100
	loadLibrarySearchSystem32   = 0x00000800
)

func init() {
	// Restrict implicit DLL searches (shcore, dwmapi, gdiplus, etc.) to System32 to block DLL hijacking.
	if procSetDefaultDllDirectories.Find() == nil {
		procSetDefaultDllDirectories.Call(loadLibrarySearchSystem32)
	}
}

var (

	procRegisterClassExW              = modUser32.NewProc("RegisterClassExW")
	procCreateWindowExW               = modUser32.NewProc("CreateWindowExW")
	procDestroyWindow                 = modUser32.NewProc("DestroyWindow")
	procShowWindow                    = modUser32.NewProc("ShowWindow")
	procUpdateWindow                  = modUser32.NewProc("UpdateWindow")
	procSetWindowPos                  = modUser32.NewProc("SetWindowPos")
	procGetWindowRect                 = modUser32.NewProc("GetWindowRect")
	procGetClientRect                 = modUser32.NewProc("GetClientRect")
	procSetWindowTextW                = modUser32.NewProc("SetWindowTextW")
	procDefWindowProcW                = modUser32.NewProc("DefWindowProcW")
	procGetMessageW                   = modUser32.NewProc("GetMessageW")
	procTranslateMessage              = modUser32.NewProc("TranslateMessage")
	procDispatchMessageW              = modUser32.NewProc("DispatchMessageW")
	procPostMessageW                  = modUser32.NewProc("PostMessageW")
	procSendMessageW                  = modUser32.NewProc("SendMessageW")
	procPostQuitMessage               = modUser32.NewProc("PostQuitMessage")
	procSetForegroundWindow           = modUser32.NewProc("SetForegroundWindow")
	procIsIconic                      = modUser32.NewProc("IsIconic")
	procIsWindow                      = modUser32.NewProc("IsWindow")
	procFindWindowW                   = modUser32.NewProc("FindWindowW")
	procLoadImageW                    = modUser32.NewProc("LoadImageW")
	procLoadIconW                     = modUser32.NewProc("LoadIconW")
	procLoadCursorW                   = modUser32.NewProc("LoadCursorW")
	procGetCursorPos                  = modUser32.NewProc("GetCursorPos")
	procGetMonitorInfoW               = modUser32.NewProc("GetMonitorInfoW")
	procEnumDisplayMonitors           = modUser32.NewProc("EnumDisplayMonitors")
	procAdjustWindowRectEx            = modUser32.NewProc("AdjustWindowRectEx")
	procAdjustWindowRectExForDpi      = modUser32.NewProc("AdjustWindowRectExForDpi")
	procGetDpiForWindow               = modUser32.NewProc("GetDpiForWindow")
	procSetProcessDpiAwarenessContext = modUser32.NewProc("SetProcessDpiAwarenessContext")
	procSetProcessDPIAware            = modUser32.NewProc("SetProcessDPIAware")
	procSetTimer                      = modUser32.NewProc("SetTimer")
	procKillTimer                     = modUser32.NewProc("KillTimer")
	procOpenClipboard                 = modUser32.NewProc("OpenClipboard")
	procCloseClipboard                = modUser32.NewProc("CloseClipboard")
	procEmptyClipboard                = modUser32.NewProc("EmptyClipboard")
	procSetClipboardData              = modUser32.NewProc("SetClipboardData")
	procGetKeyState                   = modUser32.NewProc("GetKeyState")
	procGetAsyncKeyState              = modUser32.NewProc("GetAsyncKeyState")
	procSetCapture                    = modUser32.NewProc("SetCapture")
	procReleaseCapture                = modUser32.NewProc("ReleaseCapture")
	procTrackMouseEvent               = modUser32.NewProc("TrackMouseEvent")
	procUpdateLayeredWindow           = modUser32.NewProc("UpdateLayeredWindow")
	procGetDC                         = modUser32.NewProc("GetDC")
	procReleaseDC                     = modUser32.NewProc("ReleaseDC")

	procGetModuleHandleW = modKernel32.NewProc("GetModuleHandleW")
	procCreateMutexW     = modKernel32.NewProc("CreateMutexW")
	procGlobalAlloc      = modKernel32.NewProc("GlobalAlloc")
	procGlobalLock       = modKernel32.NewProc("GlobalLock")
	procGlobalUnlock     = modKernel32.NewProc("GlobalUnlock")
	procGlobalFree       = modKernel32.NewProc("GlobalFree")

	procCreateCompatibleDC = modGdi32.NewProc("CreateCompatibleDC")
	procDeleteDC           = modGdi32.NewProc("DeleteDC")
	procCreateDIBSection   = modGdi32.NewProc("CreateDIBSection")
	procSelectObject       = modGdi32.NewProc("SelectObject")
	procDeleteObject       = modGdi32.NewProc("DeleteObject")
	procCreateSolidBrush   = modGdi32.NewProc("CreateSolidBrush")

	procCoInitializeEx = modOle32.NewProc("CoInitializeEx")
	procCoUninitialize = modOle32.NewProc("CoUninitialize")
	procCoTaskMemAlloc = modOle32.NewProc("CoTaskMemAlloc")
	procCoTaskMemFree  = modOle32.NewProc("CoTaskMemFree")

	procShellExecuteW = modShell32.NewProc("ShellExecuteW")

	procRegOpenKeyExW    = modAdvapi32.NewProc("RegOpenKeyExW")
	procRegQueryValueExW = modAdvapi32.NewProc("RegQueryValueExW")
	procRegCloseKey      = modAdvapi32.NewProc("RegCloseKey")
	procGetDpiForMonitor = modShcore.NewProc("GetDpiForMonitor")
	procDwmSetWindowAttr = modDwmapi.NewProc("DwmSetWindowAttribute")
)

const (
	WS_OVERLAPPED       = 0x00000000
	WS_POPUP            = 0x80000000
	WS_CAPTION          = 0x00C00000
	WS_SYSMENU          = 0x00080000
	WS_THICKFRAME       = 0x00040000
	WS_MINIMIZEBOX      = 0x00020000
	WS_MAXIMIZEBOX      = 0x00010000
	WS_CLIPCHILDREN     = 0x02000000
	WS_OVERLAPPEDWINDOW = WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX

	WS_EX_TOPMOST    = 0x00000008
	WS_EX_TOOLWINDOW = 0x00000080
	WS_EX_LAYERED    = 0x00080000
	WS_EX_NOACTIVATE = 0x08000000

	SW_HIDE           = 0
	SW_SHOWNORMAL     = 1
	SW_SHOWNOACTIVATE = 4
	SW_SHOW           = 5
	SW_RESTORE        = 9

	HWND_TOPMOST   = ^uintptr(0) // -1
	HWND_NOTOPMOST = ^uintptr(1) // -2

	SWP_NOSIZE       = 0x0001
	SWP_NOMOVE       = 0x0002
	SWP_NOZORDER     = 0x0004
	SWP_NOACTIVATE   = 0x0010
	SWP_FRAMECHANGED = 0x0020
	SWP_SHOWWINDOW   = 0x0040

	WM_DESTROY        = 0x0002
	WM_MOVE           = 0x0003
	WM_SIZE           = 0x0005
	WM_ACTIVATE       = 0x0006
	WM_SETFOCUS       = 0x0007
	WM_CLOSE          = 0x0010
	WM_ERASEBKGND     = 0x0014
	WM_MOUSEACTIVATE  = 0x0021
	WM_GETMINMAXINFO  = 0x0024
	WM_COPYDATA       = 0x004A
	WM_NCCALCSIZE     = 0x0083
	WM_NCHITTEST      = 0x0084
	WM_NCLBUTTONDOWN  = 0x00A1
	WM_TIMER          = 0x0113
	WM_MOUSEMOVE      = 0x0200
	WM_LBUTTONDOWN    = 0x0201
	WM_LBUTTONUP      = 0x0202
	WM_SIZING         = 0x0214
	WM_CAPTURECHANGED = 0x0215
	WM_EXITSIZEMOVE   = 0x0232
	WM_MOUSELEAVE     = 0x02A3
	WM_DPICHANGED     = 0x02E0
	WM_APP_RUN        = 0x8000 + 42

	MA_NOACTIVATE = 3

	HTCLIENT      = 1
	HTCAPTION     = 2
	HTLEFT        = 10
	HTRIGHT       = 11
	HTTOP         = 12
	HTTOPLEFT     = 13
	HTTOPRIGHT    = 14
	HTBOTTOM      = 15
	HTBOTTOMLEFT  = 16
	HTBOTTOMRIGHT = 17

	SIZE_MINIMIZED = 1
	WA_INACTIVE    = 0

	MDT_EFFECTIVE_DPI = 0

	IMAGE_ICON      = 1
	LR_LOADFROMFILE = 0x0010
	LR_DEFAULTSIZE  = 0x0040
	IDC_ARROW       = 32512
	IDC_HAND        = 32649
	IDI_APPLICATION = 32512

	CF_UNICODETEXT = 13
	GMEM_MOVEABLE  = 0x0002

	ERROR_ALREADY_EXISTS = 183

	HKEY_CURRENT_USER  = uintptr(0x80000001)
	HKEY_LOCAL_MACHINE = uintptr(0x80000002)
	KEY_READ           = 0x20019
	KEY_WOW64_32KEY    = 0x0200
	REG_SZ             = 1
	REG_DWORD          = 4

	ULW_ALPHA      = 0x00000002
	AC_SRC_OVER    = 0x00
	AC_SRC_ALPHA   = 0x01
	TME_LEAVE      = 0x00000002
	DIB_RGB_COLORS = 0

	COINIT_APARTMENTTHREADED = 0x2
	S_OK                     = 0
	E_NOINTERFACE            = 0x80004002

	VK_LBUTTON = 0x01
	VK_TAB     = 0x09
	VK_SHIFT   = 0x10
	VK_CONTROL = 0x11
	VK_MENU    = 0x12
	VK_F11     = 0x7A
	VK_F12     = 0x7B
)

// hrOK checks a 32-bit Win32/COM HRESULT safely on 64-bit Windows (upper 32 bits of RAX are undefined).
func hrOK(hr uintptr) bool {
	return int32(hr) == S_OK
}

type w32Rect struct {
	Left, Top, Right, Bottom int32
}

type w32Point struct {
	X, Y int32
}

type w32Size struct {
	CX, CY int32
}

type w32Msg struct {
	Hwnd     uintptr
	Message  uint32
	WParam   uintptr
	LParam   uintptr
	Time     uint32
	Pt       w32Point
	LPrivate uint32
}

type w32WndClassExW struct {
	CbSize        uint32
	Style         uint32
	LpfnWndProc   uintptr
	CbClsExtra    int32
	CbWndExtra    int32
	HInstance     uintptr
	HIcon         uintptr
	HCursor       uintptr
	HbrBackground uintptr
	LpszMenuName  *uint16
	LpszClassName *uint16
	HIconSm       uintptr
}

type w32MinMaxInfo struct {
	PtReserved     w32Point
	PtMaxSize      w32Point
	PtMaxPosition  w32Point
	PtMinTrackSize w32Point
	PtMaxTrackSize w32Point
}

type w32MonitorInfo struct {
	CbSize    uint32
	RcMonitor w32Rect
	RcWork    w32Rect
	DwFlags   uint32
}

type w32CopyDataStruct struct {
	DwData uintptr
	CbData uint32
	LpData unsafe.Pointer
}

type w32TrackMouseEvent struct {
	CbSize      uint32
	DwFlags     uint32
	HwndTrack   uintptr
	DwHoverTime uint32
}

type w32BlendFunction struct {
	BlendOp             byte
	BlendFlags          byte
	SourceConstantAlpha byte
	AlphaFormat         byte
}

type w32BitmapInfoHeader struct {
	BiSize          uint32
	BiWidth         int32
	BiHeight        int32
	BiPlanes        uint16
	BiBitCount      uint16
	BiCompression   uint32
	BiSizeImage     uint32
	BiXPelsPerMeter int32
	BiYPelsPerMeter int32
	BiClrUsed       uint32
	BiClrImportant  uint32
}

type w32BitmapInfo struct {
	BmiHeader w32BitmapInfoHeader
	BmiColors [1]uint32
}

func utf16Ptr(s string) *uint16 {
	p, err := syscall.UTF16PtrFromString(s)
	if err != nil {
		p, _ = syscall.UTF16PtrFromString("")
	}
	return p
}

func utf16PtrToString(p *uint16) string {
	if p == nil {
		return ""
	}
	var buf []uint16
	for i := uintptr(0); i < 65536; i++ {
		v := *(*uint16)(unsafe.Add(unsafe.Pointer(p), i*2))
		if v == 0 {
			break
		}
		buf = append(buf, v)
	}
	return string(utf16.Decode(buf))
}

func initDPIAwareness() string {
	if procSetProcessDpiAwarenessContext.Find() == nil {
		if r, _, _ := procSetProcessDpiAwarenessContext.Call(^uintptr(3)); r != 0 {
			return "pmv2"
		}
		if r, _, _ := procSetProcessDpiAwarenessContext.Call(^uintptr(1)); r != 0 {
			return "system"
		}
	}
	if procSetProcessDPIAware.Find() == nil {
		procSetProcessDPIAware.Call()
		return "legacy"
	}
	return "none"
}

func getWindowDPI(hwnd uintptr) int {
	if hwnd != 0 && procGetDpiForWindow.Find() == nil {
		if dpi, _, _ := procGetDpiForWindow.Call(hwnd); dpi >= 72 && dpi <= 480 {
			return int(dpi)
		}
	}
	return 96
}

func getMonitorDPI(hmon uintptr) int {
	if hmon != 0 && procGetDpiForMonitor.Find() == nil {
		var dx, dy uint32
		if hr, _, _ := procGetDpiForMonitor.Call(hmon, MDT_EFFECTIVE_DPI, uintptr(unsafe.Pointer(&dx)), uintptr(unsafe.Pointer(&dy))); hrOK(hr) && dx >= 72 && dx <= 480 {
			return int(dx)
		}
	}
	return 96
}

func scaleDPI(dip, dpi int) int {
	return DIPToPhys(dip, dpi)
}

// Package-level single callback for EnumDisplayMonitors so we never exhaust Go's 2000 callback slot limit.
var (
	enumDisplaysMu  sync.Mutex
	enumDisplaysBuf []DisplayInfo
	enumDisplaysCB  = syscall.NewCallback(enumDisplayMonitorProc)
)

func enumDisplayMonitorProc(hmon, hdc uintptr, lprc *w32Rect, lparam uintptr) uintptr {
	var mi w32MonitorInfo
	mi.CbSize = uint32(unsafe.Sizeof(mi))
	if r, _, _ := procGetMonitorInfoW.Call(hmon, uintptr(unsafe.Pointer(&mi))); r != 0 {
		info := DisplayInfo{
			ID: len(enumDisplaysBuf),
			Bounds: Rect{
				X:      int(mi.RcMonitor.Left),
				Y:      int(mi.RcMonitor.Top),
				Width:  int(mi.RcMonitor.Right - mi.RcMonitor.Left),
				Height: int(mi.RcMonitor.Bottom - mi.RcMonitor.Top),
			},
			WorkArea: Rect{
				X:      int(mi.RcWork.Left),
				Y:      int(mi.RcWork.Top),
				Width:  int(mi.RcWork.Right - mi.RcWork.Left),
				Height: int(mi.RcWork.Bottom - mi.RcWork.Top),
			},
			DPI: getMonitorDPI(hmon),
		}
		if mi.DwFlags&1 != 0 {
			enumDisplaysBuf = append([]DisplayInfo{info}, enumDisplaysBuf...)
		} else {
			enumDisplaysBuf = append(enumDisplaysBuf, info)
		}
	}
	return 1
}

func getDisplays() []DisplayInfo {
	enumDisplaysMu.Lock()
	enumDisplaysBuf = enumDisplaysBuf[:0]
	procEnumDisplayMonitors.Call(0, 0, enumDisplaysCB, 0)
	list := make([]DisplayInfo, len(enumDisplaysBuf))
	copy(list, enumDisplaysBuf)
	enumDisplaysMu.Unlock()

	for i := range list {
		list[i].ID = i
	}
	if len(list) == 0 {
		list = append(list, DisplayInfo{
			ID: 0, Bounds: Rect{Width: 1920, Height: 1080}, WorkArea: Rect{Width: 1920, Height: 1040}, DPI: 96,
		})
	}
	return list
}

func getCursorDisplay() DisplayInfo {
	var pt w32Point
	procGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
	displays := getDisplays()
	for _, d := range displays {
		if int(pt.X) >= d.Bounds.X && int(pt.X) < d.Bounds.X+d.Bounds.Width &&
			int(pt.Y) >= d.Bounds.Y && int(pt.Y) < d.Bounds.Y+d.Bounds.Height {
			return d
		}
	}
	return displays[0]
}

func formatDisplaysDiag(displays []DisplayInfo) string {
	parts := make([]string, 0, len(displays))
	for i, d := range displays {
		parts = append(parts, fmt.Sprintf("#%d(%dx%d@%d,%d dpi=%d)", i, d.Bounds.Width, d.Bounds.Height, d.Bounds.X, d.Bounds.Y, d.DPI))
	}
	return strings.Join(parts, ",")
}

func adjustWindowSizeForClient(clientW, clientH int, style, exStyle uint32, dpi int) (int, int) {
	rc := w32Rect{0, 0, int32(clientW), int32(clientH)}
	if procAdjustWindowRectExForDpi.Find() == nil && dpi > 0 {
		procAdjustWindowRectExForDpi.Call(uintptr(unsafe.Pointer(&rc)), uintptr(style), 0, uintptr(exStyle), uintptr(dpi))
	} else {
		procAdjustWindowRectEx.Call(uintptr(unsafe.Pointer(&rc)), uintptr(style), 0, uintptr(exStyle))
	}
	return int(rc.Right - rc.Left), int(rc.Bottom - rc.Top)
}

func getWindowRect(hwnd uintptr) Rect {
	var rc w32Rect
	procGetWindowRect.Call(hwnd, uintptr(unsafe.Pointer(&rc)))
	return Rect{X: int(rc.Left), Y: int(rc.Top), Width: int(rc.Right - rc.Left), Height: int(rc.Bottom - rc.Top)}
}

func getClientRect(hwnd uintptr) Rect {
	var rc w32Rect
	procGetClientRect.Call(hwnd, uintptr(unsafe.Pointer(&rc)))
	return Rect{X: int(rc.Left), Y: int(rc.Top), Width: int(rc.Right - rc.Left), Height: int(rc.Bottom - rc.Top)}
}

func findIconPath() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}
	dir := filepath.Dir(exe)
	candidates := []string{
		filepath.Join(dir, "icon.ico"),
		filepath.Join(dir, "resources", "app", "icon.ico"),
		filepath.Join(dir, "..", "_internal", "stzb_warroom", "ui", "icon.ico"),
		filepath.Join(dir, "..", "stzb_warroom", "ui", "icon.ico"),
	}
	for _, c := range candidates {
		if st, err := os.Stat(c); err == nil && !st.IsDir() {
			return c
		}
	}
	return ""
}

func loadAppIcons() (bigIcon, smallIcon uintptr) {
	iconPath := findIconPath()
	if iconPath != "" {
		p := utf16Ptr(iconPath)
		bigIcon, _, _ = procLoadImageW.Call(0, uintptr(unsafe.Pointer(p)), IMAGE_ICON, 48, 48, LR_LOADFROMFILE)
		smallIcon, _, _ = procLoadImageW.Call(0, uintptr(unsafe.Pointer(p)), IMAGE_ICON, 16, 16, LR_LOADFROMFILE)
	}
	if bigIcon == 0 {
		hInst, _, _ := procGetModuleHandleW.Call(0)
		bigIcon, _, _ = procLoadImageW.Call(hInst, 1, IMAGE_ICON, 48, 48, LR_DEFAULTSIZE)
		smallIcon, _, _ = procLoadImageW.Call(hInst, 1, IMAGE_ICON, 16, 16, LR_DEFAULTSIZE)
	}
	if bigIcon == 0 {
		bigIcon, _, _ = procLoadIconW.Call(0, IDI_APPLICATION)
	}
	if smallIcon == 0 {
		smallIcon = bigIcon
	}
	return bigIcon, smallIcon
}

func openExternalURL(rawURL string) {
	if !IsExternalHTTP(rawURL) {
		return
	}
	procShellExecuteW.Call(0, uintptr(unsafe.Pointer(utf16Ptr("open"))), uintptr(unsafe.Pointer(utf16Ptr(rawURL))), 0, 0, SW_SHOWNORMAL)
}

func writeClipboardText(text string) bool {
	u16 := utf16.Encode([]rune(text + "\x00"))
	byteLen := uintptr(len(u16) * 2)
	hMem, _, _ := procGlobalAlloc.Call(GMEM_MOVEABLE, byteLen)
	if hMem == 0 {
		return false
	}
	ptr, _, _ := procGlobalLock.Call(hMem)
	if ptr == 0 {
		procGlobalFree.Call(hMem)
		return false
	}
	copy(unsafe.Slice((*uint16)(unsafe.Pointer(ptr)), len(u16)), u16)
	procGlobalUnlock.Call(hMem)

	if r, _, _ := procOpenClipboard.Call(0); r == 0 {
		procGlobalFree.Call(hMem)
		return false
	}
	defer procCloseClipboard.Call()
	procEmptyClipboard.Call()
	if r, _, _ := procSetClipboardData.Call(CF_UNICODETEXT, hMem); r == 0 {
		procGlobalFree.Call(hMem)
		return false
	}
	return true
}

func regReadString(root uintptr, subKey, valueName string, wow6432 bool) (string, bool) {
	var hKey uintptr
	access := uint32(KEY_READ)
	if wow6432 {
		access |= KEY_WOW64_32KEY
	}
	if r, _, _ := procRegOpenKeyExW.Call(root, uintptr(unsafe.Pointer(utf16Ptr(subKey))), 0, uintptr(access), uintptr(unsafe.Pointer(&hKey))); r != 0 {
		return "", false
	}
	defer procRegCloseKey.Call(hKey)
	var typ uint32
	var size uint32
	valPtr := utf16Ptr(valueName)
	if r, _, _ := procRegQueryValueExW.Call(hKey, uintptr(unsafe.Pointer(valPtr)), 0, uintptr(unsafe.Pointer(&typ)), 0, uintptr(unsafe.Pointer(&size))); r != 0 || size == 0 || typ != REG_SZ {
		return "", false
	}
	buf := make([]uint16, size/2+1)
	if r, _, _ := procRegQueryValueExW.Call(hKey, uintptr(unsafe.Pointer(valPtr)), 0, uintptr(unsafe.Pointer(&typ)), uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&size))); r != 0 {
		return "", false
	}
	return syscall.UTF16ToString(buf), true
}

func regReadDWORD(root uintptr, subKey, valueName string) (uint32, bool) {
	var hKey uintptr
	if r, _, _ := procRegOpenKeyExW.Call(root, uintptr(unsafe.Pointer(utf16Ptr(subKey))), 0, KEY_READ, uintptr(unsafe.Pointer(&hKey))); r != 0 {
		return 0, false
	}
	defer procRegCloseKey.Call(hKey)
	var typ uint32
	var val uint32
	size := uint32(4)
	if r, _, _ := procRegQueryValueExW.Call(hKey, uintptr(unsafe.Pointer(utf16Ptr(valueName))), 0, uintptr(unsafe.Pointer(&typ)), uintptr(unsafe.Pointer(&val)), uintptr(unsafe.Pointer(&size))); r != 0 || typ != REG_DWORD {
		return 0, false
	}
	return val, true
}

func isSystemDarkMode() bool {
	if v, ok := regReadDWORD(HKEY_CURRENT_USER, `Software\Microsoft\Windows\CurrentVersion\Themes\Personalize`, "AppsUseLightTheme"); ok {
		return v == 0
	}
	return false
}

func applyDarkTitleBar(hwnd uintptr, dark bool) {
	if hwnd == 0 || procDwmSetWindowAttr.Find() != nil {
		return
	}
	var v int32
	if dark {
		v = 1
	}
	if hr, _, _ := procDwmSetWindowAttr.Call(hwnd, 20, uintptr(unsafe.Pointer(&v)), 4); !hrOK(hr) {
		procDwmSetWindowAttr.Call(hwnd, 19, uintptr(unsafe.Pointer(&v)), 4)
	}
}

func isKeyDown(vk int) bool {
	r, _, _ := procGetKeyState.Call(uintptr(vk))
	return (uint16(r) & 0x8000) != 0
}

func isMouseLeftDown() bool {
	r, _, _ := procGetAsyncKeyState.Call(VK_LBUTTON)
	return (uint16(r) & 0x8000) != 0
}

func packCursorLParam() uintptr {
	var pt w32Point
	procGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
	return uintptr(uint16(int16(pt.X))) | (uintptr(uint16(int16(pt.Y))) << 16)
}

func windowsBuildDiag() string {
	const key = `SOFTWARE\Microsoft\Windows NT\CurrentVersion`
	build, _ := regReadString(HKEY_LOCAL_MACHINE, key, "CurrentBuildNumber", false)
	disp, _ := regReadString(HKEY_LOCAL_MACHINE, key, "DisplayVersion", false)
	if disp == "" {
		disp, _ = regReadString(HKEY_LOCAL_MACHINE, key, "ReleaseId", false)
	}
	if build == "" {
		return "unknown"
	}
	if disp != "" {
		return fmt.Sprintf("build=%s(%s)", build, disp)
	}
	return "build=" + build
}
