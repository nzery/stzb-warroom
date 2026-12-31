//go:build windows

package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

// GDI+ Flat API bindings (gdiplus.dll is built into Windows Vista through Windows 11).
var (
	modGdiplus = syscall.NewLazyDLL("gdiplus.dll")

	procGdiplusStartup                  = modGdiplus.NewProc("GdiplusStartup")
	procGdipCreateFromHDC               = modGdiplus.NewProc("GdipCreateFromHDC")
	procGdipCreateBitmapFromScan0       = modGdiplus.NewProc("GdipCreateBitmapFromScan0")
	procGdipGetImageGraphicsContext     = modGdiplus.NewProc("GdipGetImageGraphicsContext")
	procGdipDeleteGraphics              = modGdiplus.NewProc("GdipDeleteGraphics")
	procGdipSetSmoothingMode            = modGdiplus.NewProc("GdipSetSmoothingMode")
	procGdipSetTextRenderingHint        = modGdiplus.NewProc("GdipSetTextRenderingHint")
	procGdipGraphicsClear               = modGdiplus.NewProc("GdipGraphicsClear")
	procGdipCreateSolidFill             = modGdiplus.NewProc("GdipCreateSolidFill")
	procGdipDeleteBrush                 = modGdiplus.NewProc("GdipDeleteBrush")
	procGdipCreatePen1                  = modGdiplus.NewProc("GdipCreatePen1")
	procGdipDeletePen                   = modGdiplus.NewProc("GdipDeletePen")
	procGdipCreatePath                  = modGdiplus.NewProc("GdipCreatePath")
	procGdipDeletePath                  = modGdiplus.NewProc("GdipDeletePath")
	procGdipAddPathArc                  = modGdiplus.NewProc("GdipAddPathArc")
	procGdipClosePathFigure             = modGdiplus.NewProc("GdipClosePathFigure")
	procGdipFillPath                    = modGdiplus.NewProc("GdipFillPath")
	procGdipDrawPath                    = modGdiplus.NewProc("GdipDrawPath")
	procGdipCreateFontFamilyFromName    = modGdiplus.NewProc("GdipCreateFontFamilyFromName")
	procGdipGetGenericFontFamilySans    = modGdiplus.NewProc("GdipGetGenericFontFamilySansSerif")
	procGdipDeleteFontFamily            = modGdiplus.NewProc("GdipDeleteFontFamily")
	procGdipCreateFont                  = modGdiplus.NewProc("GdipCreateFont")
	procGdipDeleteFont                  = modGdiplus.NewProc("GdipDeleteFont")
	procGdipCreateStringFormat          = modGdiplus.NewProc("GdipCreateStringFormat")
	procGdipDeleteStringFormat          = modGdiplus.NewProc("GdipDeleteStringFormat")
	procGdipSetStringFormatAlign        = modGdiplus.NewProc("GdipSetStringFormatAlign")
	procGdipDrawString                  = modGdiplus.NewProc("GdipDrawString")
	procGdipMeasureString               = modGdiplus.NewProc("GdipMeasureString")
	procGdipCreateBitmapFromHICON       = modGdiplus.NewProc("GdipCreateBitmapFromHICON")
	procGdipDrawImageRect               = modGdiplus.NewProc("GdipDrawImageRect")
	procGdipDisposeImage                = modGdiplus.NewProc("GdipDisposeImage")
)

const (
	// PixelFormat32bppPARGB = 10 | (32 << 8) | PixelFormatAlpha(0x40000) | PixelFormatPAlpha(0x80000) | PixelFormatGDI(0x20000) = 0xE200B
	pixelFormat32bppPARGB = 0x000E200B
)

type gdiplusStartupInput struct {
	GdiplusVersion           uint32
	DebugEventCallback       uintptr
	SuppressBackgroundThread int32
	SuppressExternalCodecs   int32
}

type gdipRectF struct {
	X, Y, Width, Height float32
}

func f32bits(v float32) uintptr {
	return uintptr(math.Float32bits(v))
}

var (
	gdipOnce  sync.Once
	gdipToken uintptr
	gdipReady bool
)

func ensureGdiplus() bool {
	gdipOnce.Do(func() {
		if procGdiplusStartup.Find() != nil {
			return
		}
		in := gdiplusStartupInput{GdiplusVersion: 1}
		if st, _, _ := procGdiplusStartup.Call(uintptr(unsafe.Pointer(&gdipToken)), uintptr(unsafe.Pointer(&in)), 0); int32(st) == 0 {
			gdipReady = true
		}
	})
	return gdipReady
}

func gdipAddRoundRect(path uintptr, x, y, w, h, r float32) {
	d := r * 2
	if d > w {
		d = w
	}
	if d > h {
		d = h
	}
	procGdipAddPathArc.Call(path, f32bits(x), f32bits(y), f32bits(d), f32bits(d), f32bits(180), f32bits(90))
	procGdipAddPathArc.Call(path, f32bits(x+w-d), f32bits(y), f32bits(d), f32bits(d), f32bits(270), f32bits(90))
	procGdipAddPathArc.Call(path, f32bits(x+w-d), f32bits(y+h-d), f32bits(d), f32bits(d), f32bits(0), f32bits(90))
	procGdipAddPathArc.Call(path, f32bits(x), f32bits(y+h-d), f32bits(d), f32bits(d), f32bits(90), f32bits(90))
	procGdipClosePathFigure.Call(path)
}

func gdipMeasureHeight(gfx, font, fmtHandle uintptr, text string, maxWidth float32) float32 {
	if text == "" {
		return 0
	}
	u16 := syscall.StringToUTF16(text)
	n := len(u16) - 1
	if n <= 0 {
		return 0
	}
	layout := gdipRectF{X: 0, Y: 0, Width: maxWidth, Height: 2000}
	var bound gdipRectF
	procGdipMeasureString.Call(
		gfx,
		uintptr(unsafe.Pointer(&u16[0])),
		uintptr(n),
		font,
		uintptr(unsafe.Pointer(&layout)),
		fmtHandle,
		uintptr(unsafe.Pointer(&bound)),
		0, 0,
	)
	return bound.Height
}

func gdipDrawText(gfx, font, fmtHandle, brush uintptr, text string, rc gdipRectF) {
	if text == "" {
		return
	}
	u16 := syscall.StringToUTF16(text)
	n := len(u16) - 1
	if n <= 0 {
		return
	}
	procGdipDrawString.Call(
		gfx,
		uintptr(unsafe.Pointer(&u16[0])),
		uintptr(n),
		font,
		uintptr(unsafe.Pointer(&rc)),
		fmtHandle,
		brush,
	)
}

// Native Win32 layered banner overlay — zero Chromium memory, zero focus steal, explicit PARGB alpha.

const (
	bannerWidthDIP      = 640
	bannerMaxVisible    = 3
	bannerShowDuration  = 5 * time.Second
	bannerEnterDuration = 340 * time.Millisecond
	bannerLeaveDuration = 240 * time.Millisecond
	bannerTimerID       = 901
	bannerTickMS        = 16
	bannerPollMaxFail   = 10
)

type bannerCard struct {
	id       int
	item     BannerItem
	state    string // "in" | "shown" | "out"
	stateAt  time.Time
	remain   time.Duration
	lastTick time.Time
	hovered  bool
	dragging bool
	dragY    int
	rect     Rect // card bounds inside layered surface (physical px)
}

type nativeBanner struct {
	app      *AppHost
	hwnd     uintptr
	running  bool
	cancel   context.CancelFunc
	pollGen  int
	mu       sync.Mutex
	pageURL  string
	clockOff float64

	nextID     int
	queue      []BannerItem
	cards      []*bannerCard
	hoverCard  int
	dragCardID int
	dragStartY int
	tracking   bool
	visible    bool
	iconBmp    uintptr
	dpi        int
	darkMode   bool
	activeDisp DisplayInfo
	hasDisp    bool
	surfW      int
	surfH      int
	posX       int
	posY       int
}

func newNativeBanner(app *AppHost) *nativeBanner {
	return &nativeBanner{app: app, dpi: 96}
}

func (b *nativeBanner) isActive() bool {
	return b.running
}

func (b *nativeBanner) start(pageURL string) {
	if !ensureGdiplus() {
		b.app.diag.Error("banner: gdiplus init failed")
		b.stop()
		b.app.maybeQuitIfIdle()
		return
	}
	b.mu.Lock()
	b.pageURL = pageURL
	wasRunning := b.running
	if b.cancel != nil {
		b.cancel()
		b.cancel = nil
	}
	ctx, cancel := context.WithCancel(context.Background())
	b.cancel = cancel
	b.pollGen++
	gen := b.pollGen
	b.running = true
	b.mu.Unlock()

	if !wasRunning {
		b.ensureWindow()
		if b.hwnd == 0 {
			b.stop()
			b.app.maybeQuitIfIdle()
			return
		}
		b.app.diag.Trace("banner-native-start hwnd=0x%X", b.hwnd)
	} else {
		b.app.diag.Trace("banner-native-reload origin-updated")
	}
	go b.pollLoop(ctx, gen)
}

func (b *nativeBanner) updateURL(pageURL string) {
	if !b.running {
		return
	}
	b.start(pageURL)
}

func (b *nativeBanner) stop() {
	b.mu.Lock()
	if b.cancel != nil {
		b.cancel()
		b.cancel = nil
	}
	b.running = false
	b.mu.Unlock()

	if b.hwnd != 0 {
		h := b.hwnd
		b.hwnd = 0
		procKillTimer.Call(h, bannerTimerID)
		procDestroyWindow.Call(h)
	}
	if b.iconBmp != 0 {
		procGdipDisposeImage.Call(b.iconBmp)
		b.iconBmp = 0
	}
	b.cards = nil
	b.queue = nil
	b.visible = false
	b.hasDisp = false
	b.dragCardID = 0
	b.hoverCard = 0
	b.tracking = false
	b.app.diag.Trace("banner-native-stop")
}

func (b *nativeBanner) ensureWindow() {
	if b.hwnd != 0 {
		return
	}
	hInst, _, _ := procGetModuleHandleW.Call(0)
	exStyle := uint32(WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW)
	style := uint32(WS_POPUP)
	hwnd, _, err := procCreateWindowExW.Call(
		uintptr(exStyle),
		uintptr(unsafe.Pointer(utf16Ptr(windowClassBanner))),
		uintptr(unsafe.Pointer(utf16Ptr("工作台通知"))),
		uintptr(style),
		0, 0, 1, 1,
		0, 0, hInst, 0,
	)
	if hwnd == 0 {
		b.app.diag.Error("banner CreateWindowExW failed: %v", err)
		return
	}
	b.hwnd = hwnd
	if b.app.bigIcon != 0 {
		procGdipCreateBitmapFromHICON.Call(b.app.bigIcon, uintptr(unsafe.Pointer(&b.iconBmp)))
	}
}

// loopbackHTTPGet performs a minimal HTTP/1.1 GET to 127.0.0.1 without pulling net/http + crypto/tls
// into the GUI binary (saves ~4 MB of executable size and never touches system proxy settings).
func loopbackHTTPGet(ctx context.Context, rawURL, cookieHeader string) (int, []byte, error) {
	u, err := url.Parse(rawURL)
	if err != nil {
		return 0, nil, err
	}
	var dialer net.Dialer
	dialer.Timeout = 5 * time.Second
	conn, err := dialer.DialContext(ctx, "tcp", u.Host)
	if err != nil {
		return 0, nil, err
	}
	defer conn.Close()

	// Set request timeout BEFORE starting ctx cancellation watcher to avoid racing deadline overwrites.
	_ = conn.SetDeadline(time.Now().Add(35 * time.Second))
	done := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			_ = conn.SetDeadline(time.Now())
		case <-done:
		}
	}()
	defer close(done)

	reqURI := u.RequestURI()
	req := fmt.Sprintf("GET %s HTTP/1.1\r\nHost: %s\r\nCookie: %s\r\nConnection: close\r\n\r\n", reqURI, u.Host, cookieHeader)
	if _, err := io.WriteString(conn, req); err != nil {
		return 0, nil, err
	}

	br := bufio.NewReader(conn)
	statusLine, err := br.ReadString('\n')
	if err != nil {
		return 0, nil, err
	}
	parts := strings.Fields(statusLine)
	if len(parts) < 2 {
		return 0, nil, fmt.Errorf("bad status line")
	}
	status, err := strconv.Atoi(parts[1])
	if err != nil {
		return 0, nil, err
	}

	contentLen := -1
	for {
		line, err := br.ReadString('\n')
		if err != nil {
			return 0, nil, err
		}
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			break
		}
		if k, v, ok := strings.Cut(trimmed, ":"); ok && strings.EqualFold(strings.TrimSpace(k), "Content-Length") {
			if n, err := strconv.Atoi(strings.TrimSpace(v)); err == nil && n >= 0 {
				contentLen = n
			}
		}
	}

	const maxBody = 1 << 20
	if contentLen >= 0 {
		if contentLen > maxBody {
			return status, nil, fmt.Errorf("body too large")
		}
		body := make([]byte, contentLen)
		if _, err := io.ReadFull(br, body); err != nil {
			return status, nil, err
		}
		return status, body, nil
	}
	body, err := io.ReadAll(io.LimitReader(br, maxBody))
	return status, body, err
}

func (b *nativeBanner) quitFromPoll(gen int, reason string) {
	b.app.postUI(func() {
		b.mu.Lock()
		same := b.pollGen == gen
		b.mu.Unlock()
		if same {
			b.app.diag.Trace("banner-poll-quit %s", reason)
			b.stop()
			b.app.maybeQuitIfIdle()
		}
	})
}

func (b *nativeBanner) pollLoop(ctx context.Context, gen int) {
	after := -1
	failures := 0

	for {
		select {
		case <-ctx.Done():
			return
		default:
		}

		b.mu.Lock()
		curURL := b.pageURL
		b.mu.Unlock()
		apiURL := BuildBannerAPIURL(curURL, after)
		key := ExtractPageKey(curURL)
		if apiURL == "" || key == "" {
			b.quitFromPoll(gen, "invalid-url-or-key")
			return
		}

		status, body, err := loopbackHTTPGet(ctx, apiURL, "stzb_key="+key)
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			failures++
			if failures >= bannerPollMaxFail {
				b.quitFromPoll(gen, fmt.Sprintf("failures=%d", failures))
				return
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(3 * time.Second):
			}
			continue
		}

		var payload BannerPollResponse
		decErr := json.Unmarshal(body, &payload)
		if status != 200 || decErr != nil {
			failures++
			if failures >= bannerPollMaxFail {
				b.quitFromPoll(gen, fmt.Sprintf("status=%d", status))
				return
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(3 * time.Second):
			}
			continue
		}

		failures = 0
		if !payload.On {
			b.quitFromPoll(gen, "disabled-by-server")
			return
		}
		after = payload.After
		clockOff := payload.Clock
		items := payload.Items
		if len(items) > 0 {
			b.app.postUI(func() {
				b.mu.Lock()
				same := b.pollGen == gen && b.running
				b.mu.Unlock()
				if !same {
					return
				}
				b.clockOff = clockOff
				b.enqueue(items)
			})
		}
	}
}

func (b *nativeBanner) enqueue(items []BannerItem) {
	b.queue = append(b.queue, items...)
	b.pump()
}

func (b *nativeBanner) pump() {
	now := time.Now()
	nowSec := float64(now.UnixNano())/1e9 + b.clockOff
	added := false
	for len(b.queue) > 0 && len(b.cards) < bannerMaxVisible {
		item := b.queue[0]
		b.queue = b.queue[1:]
		if item.Expires != nil && *item.Expires <= nowSec {
			continue
		}
		b.nextID++
		b.cards = append(b.cards, &bannerCard{
			id:       b.nextID,
			item:     item,
			state:    "in",
			stateAt:  now,
			remain:   bannerShowDuration,
			lastTick: now,
		})
		added = true
	}
	if added || len(b.cards) > 0 {
		// Lock display & theme when cards enter (not mid-drag / mid-animation) so banners stay anchored.
		if (!b.hasDisp || (added && b.dragCardID == 0)) {
			b.activeDisp = getCursorDisplay()
			b.hasDisp = true
			b.darkMode = isSystemDarkMode()
		}
		if b.hwnd != 0 {
			procSetTimer.Call(b.hwnd, bannerTimerID, bannerTickMS, 0)
		}
		b.render()
	} else if b.visible {
		b.hideSurface()
	}
}

func (b *nativeBanner) hideSurface() {
	if b.hwnd != 0 {
		procKillTimer.Call(b.hwnd, bannerTimerID)
		procShowWindow.Call(b.hwnd, SW_HIDE)
	}
	b.visible = false
	b.hasDisp = false
	b.dragCardID = 0
	b.hoverCard = 0
}

func (b *nativeBanner) startLeave(c *bannerCard) {
	if c.state == "out" {
		return
	}
	c.state = "out"
	c.stateAt = time.Now()
}

func (b *nativeBanner) onTick() {
	if len(b.cards) == 0 {
		b.hideSurface()
		return
	}
	now := time.Now()
	kept := b.cards[:0]
	needRender := false
	for _, c := range b.cards {
		dt := now.Sub(c.lastTick)
		c.lastTick = now
		switch c.state {
		case "in":
			needRender = true
			if now.Sub(c.stateAt) >= bannerEnterDuration {
				c.state = "shown"
				c.stateAt = now
			}
			kept = append(kept, c)
		case "shown":
			if c.dragging {
				needRender = true
			}
			if !c.hovered && !c.dragging {
				c.remain -= dt
				if c.remain <= 0 {
					c.state = "out"
					c.stateAt = now
					needRender = true
				}
			}
			kept = append(kept, c)
		case "out":
			needRender = true
			if now.Sub(c.stateAt) < bannerLeaveDuration {
				kept = append(kept, c)
			}
		}
	}
	if len(kept) != len(b.cards) {
		needRender = true
	}
	b.cards = kept
	if len(b.cards) < bannerMaxVisible && len(b.queue) > 0 {
		b.pump()
		return
	}
	if len(b.cards) == 0 {
		b.hideSurface()
		return
	}
	if needRender {
		b.render()
	}
}

func (b *nativeBanner) cardAt(x, y int) *bannerCard {
	for i := len(b.cards) - 1; i >= 0; i-- {
		c := b.cards[i]
		if c.state == "out" || c.rect.Width <= 0 || c.rect.Height <= 0 {
			continue
		}
		r := c.rect
		if x >= r.X && x < r.X+r.Width && y >= r.Y && y < r.Y+r.Height {
			return c
		}
	}
	return nil
}

func (b *nativeBanner) refreshHover(x, y int) {
	hit := b.cardAt(x, y)
	hitID := 0
	if hit != nil {
		hitID = hit.id
	}
	for _, c := range b.cards {
		c.hovered = (c.id == hitID)
	}
	b.hoverCard = hitID
}

func (b *nativeBanner) handleWndProc(hwnd uintptr, msg uint32, wparam, lparam uintptr) (uintptr, bool) {
	switch msg {
	case WM_MOUSEACTIVATE:
		return MA_NOACTIVATE, true
	case WM_DESTROY:
		procKillTimer.Call(hwnd, bannerTimerID)
		b.hwnd = 0
		b.visible = false
		return 0, true
	case WM_TIMER:
		if wparam == bannerTimerID {
			b.onTick()
			return 0, true
		}
	case WM_MOUSEMOVE:
		x := int(int16(lparam & 0xFFFF))
		y := int(int16((lparam >> 16) & 0xFFFF))
		if !b.tracking {
			tme := w32TrackMouseEvent{
				CbSize:    uint32(unsafe.Sizeof(w32TrackMouseEvent{})),
				DwFlags:   TME_LEAVE,
				HwndTrack: hwnd,
			}
			procTrackMouseEvent.Call(uintptr(unsafe.Pointer(&tme)))
			b.tracking = true
		}
		if b.dragCardID != 0 {
			for _, c := range b.cards {
				if c.id == b.dragCardID {
					dy := y - b.dragStartY
					if dy > 0 {
						dy = 0
					}
					c.dragY = dy
					b.render()
					break
				}
			}
			return 0, true
		}
		b.refreshHover(x, y)
		return 0, true
	case WM_MOUSELEAVE:
		b.tracking = false
		for _, c := range b.cards {
			c.hovered = false
		}
		b.hoverCard = 0
		return 0, true
	case WM_LBUTTONDOWN:
		x := int(int16(lparam & 0xFFFF))
		y := int(int16((lparam >> 16) & 0xFFFF))
		if c := b.cardAt(x, y); c != nil {
			b.dragCardID = c.id
			b.dragStartY = y
			c.dragging = true
			c.dragY = 0
			procSetCapture.Call(hwnd)
		}
		return 0, true
	case WM_LBUTTONUP:
		x := int(int16(lparam & 0xFFFF))
		y := int(int16((lparam >> 16) & 0xFFFF))
		procReleaseCapture.Call()
		if b.dragCardID != 0 {
			id := b.dragCardID
			b.dragCardID = 0
			moved := y - b.dragStartY
			threshold := scaleDPI(24, b.dpi)
			clickTol := scaleDPI(5, b.dpi)
			for _, c := range b.cards {
				if c.id == id {
					c.dragging = false
					c.dragY = 0
					if moved > -clickTol && moved < clickTol {
						b.app.showMainWindowFromBanner()
						b.startLeave(c)
					} else if moved < -threshold {
						b.startLeave(c)
					}
					break
				}
			}
			// Recompute hover after release so dragging outside the card never pins it forever.
			b.refreshHover(x, y)
			b.render()
		}
		return 0, true
	case WM_CAPTURECHANGED:
		if b.dragCardID != 0 {
			for _, c := range b.cards {
				c.dragging = false
				c.dragY = 0
				c.hovered = false
			}
			b.dragCardID = 0
			b.hoverCard = 0
			b.render()
		}
		return 0, true
	}
	return 0, false
}

func easeOutCubic(t float64) float64 {
	if t <= 0 {
		return 0
	}
	if t >= 1 {
		return 1
	}
	u := 1 - t
	return 1 - u*u*u
}

func easeInQuad(t float64) float64 {
	if t <= 0 {
		return 0
	}
	if t >= 1 {
		return 1
	}
	return t * t
}

func argb(a, r, g, b byte) uintptr {
	return uintptr((uint32(a) << 24) | (uint32(r) << 16) | (uint32(g) << 8) | uint32(b))
}

func (b *nativeBanner) render() {
	if b.hwnd == 0 || len(b.cards) == 0 {
		return
	}
	if !b.hasDisp {
		b.activeDisp = getCursorDisplay()
		b.hasDisp = true
		b.darkMode = isSystemDarkMode()
	}
	disp := b.activeDisp
	dpi := NormalizeDPI(disp.DPI)
	b.dpi = dpi
	scale := float32(dpi) / 96.0
	sc := func(v float32) float32 { return v * scale }

	surfW := int(math.Round(float64(sc(bannerWidthDIP))))
	padX := sc(16)
	padTop := sc(8)
	padBottom := sc(24)
	gap := sc(8)
	cardW := float32(surfW) - padX*2
	cardPadX := sc(14)
	cardPadY := sc(11)
	iconSize := sc(36)
	iconGap := sc(11)
	textXOffset := cardPadX + iconSize + iconGap
	textW := cardW - textXOffset - cardPadX
	if textW < sc(120) {
		textW = sc(120)
	}

	screenDC, _, _ := procGetDC.Call(0)
	if screenDC == 0 {
		return
	}
	defer procReleaseDC.Call(0, screenDC)
	memDC, _, _ := procCreateCompatibleDC.Call(screenDC)
	if memDC == 0 {
		return
	}
	defer procDeleteDC.Call(memDC)

	var measureGfx uintptr
	procGdipCreateFromHDC.Call(memDC, uintptr(unsafe.Pointer(&measureGfx)))
	if measureGfx == 0 {
		return
	}
	var fam uintptr
	if st, _, _ := procGdipCreateFontFamilyFromName.Call(uintptr(unsafe.Pointer(utf16Ptr("Microsoft YaHei UI"))), 0, uintptr(unsafe.Pointer(&fam))); int32(st) != 0 || fam == 0 {
		procGdipCreateFontFamilyFromName.Call(uintptr(unsafe.Pointer(utf16Ptr("Microsoft YaHei"))), 0, uintptr(unsafe.Pointer(&fam)))
	}
	if fam == 0 {
		procGdipCreateFontFamilyFromName.Call(uintptr(unsafe.Pointer(utf16Ptr("Segoe UI"))), 0, uintptr(unsafe.Pointer(&fam)))
	}
	if fam == 0 {
		procGdipGetGenericFontFamilySans.Call(uintptr(unsafe.Pointer(&fam)))
	}
	defer func() {
		if fam != 0 {
			procGdipDeleteFontFamily.Call(fam)
		}
	}()

	var fontTitle, fontTime, fontBody uintptr
	// UnitPixel = 2; FontStyleBold = 1, FontStyleRegular = 0
	procGdipCreateFont.Call(fam, f32bits(sc(13.5)), 1, 2, uintptr(unsafe.Pointer(&fontTitle)))
	procGdipCreateFont.Call(fam, f32bits(sc(11.5)), 0, 2, uintptr(unsafe.Pointer(&fontTime)))
	procGdipCreateFont.Call(fam, f32bits(sc(13.5)), 0, 2, uintptr(unsafe.Pointer(&fontBody)))
	defer func() {
		if fontTitle != 0 {
			procGdipDeleteFont.Call(fontTitle)
		}
		if fontTime != 0 {
			procGdipDeleteFont.Call(fontTime)
		}
		if fontBody != 0 {
			procGdipDeleteFont.Call(fontBody)
		}
	}()

	var fmtLeft, fmtRight uintptr
	procGdipCreateStringFormat.Call(0, 0, uintptr(unsafe.Pointer(&fmtLeft)))
	procGdipCreateStringFormat.Call(0, 0, uintptr(unsafe.Pointer(&fmtRight)))
	procGdipSetStringFormatAlign.Call(fmtRight, 2) // StringAlignmentFar
	defer func() {
		if fmtLeft != 0 {
			procGdipDeleteStringFormat.Call(fmtLeft)
		}
		if fmtRight != 0 {
			procGdipDeleteStringFormat.Call(fmtRight)
		}
	}()

	timeColW := sc(42)
	titleW := textW - timeColW - sc(6)
	cardHeights := make([]float32, len(b.cards))
	titleHeights := make([]float32, len(b.cards))
	bodyHeights := make([]float32, len(b.cards))
	totalH := padTop + padBottom
	for i, c := range b.cards {
		th := gdipMeasureHeight(measureGfx, fontTitle, fmtLeft, strings.TrimSpace(c.item.Title), titleW)
		if th < sc(18) {
			th = sc(18)
		}
		var bh float32
		body := strings.TrimSpace(c.item.Body)
		if body != "" {
			bh = gdipMeasureHeight(measureGfx, fontBody, fmtLeft, body, textW)
		}
		contentH := th
		if bh > 0 {
			contentH += sc(3) + bh
		}
		if contentH < iconSize {
			contentH = iconSize
		}
		ch := cardPadY*2 + contentH
		titleHeights[i] = th
		bodyHeights[i] = bh
		cardHeights[i] = ch
		totalH += ch
		if i > 0 {
			totalH += gap
		}
	}
	procGdipDeleteGraphics.Call(measureGfx)

	surfH := int(math.Ceil(float64(totalH)))
	if surfH > disp.WorkArea.Height {
		surfH = disp.WorkArea.Height
	}
	if surfH < 1 {
		surfH = 1
	}

	var bi w32BitmapInfo
	bi.BmiHeader.BiSize = uint32(unsafe.Sizeof(bi.BmiHeader))
	bi.BmiHeader.BiWidth = int32(surfW)
	bi.BmiHeader.BiHeight = -int32(surfH) // top-down
	bi.BmiHeader.BiPlanes = 1
	bi.BmiHeader.BiBitCount = 32
	var bits unsafe.Pointer
	hBmp, _, _ := procCreateDIBSection.Call(memDC, uintptr(unsafe.Pointer(&bi)), DIB_RGB_COLORS, uintptr(unsafe.Pointer(&bits)), 0, 0)
	if hBmp == 0 || bits == nil {
		return
	}
	defer procDeleteObject.Call(hBmp)
	oldBmp, _, _ := procSelectObject.Call(memDC, hBmp)
	defer procSelectObject.Call(memDC, oldBmp)

	// Explicitly wrap the DIB buffer as 32bpp premultiplied ARGB so UpdateLayeredWindow(AC_SRC_ALPHA)
	// renders crisp anti-aliased text and shadows with zero dark fringe.
	var gdipBmp, gfx uintptr
	if st, _, _ := procGdipCreateBitmapFromScan0.Call(
		uintptr(surfW), uintptr(surfH), uintptr(surfW*4), pixelFormat32bppPARGB, uintptr(bits), uintptr(unsafe.Pointer(&gdipBmp)),
	); int32(st) == 0 && gdipBmp != 0 {
		defer procGdipDisposeImage.Call(gdipBmp)
		procGdipGetImageGraphicsContext.Call(gdipBmp, uintptr(unsafe.Pointer(&gfx)))
	}
	if gfx == 0 {
		procGdipCreateFromHDC.Call(memDC, uintptr(unsafe.Pointer(&gfx)))
	}
	if gfx == 0 {
		return
	}
	defer procGdipDeleteGraphics.Call(gfx)
	procGdipSetSmoothingMode.Call(gfx, 4)     // SmoothingModeAntiAlias
	procGdipSetTextRenderingHint.Call(gfx, 4) // TextRenderingHintAntiAlias
	procGdipGraphicsClear.Call(gfx, 0)

	dark := b.darkMode
	now := time.Now()
	curY := padTop
	radius := sc(14)

	for i, c := range b.cards {
		ch := cardHeights[i]
		var offsetY float32
		alphaMul := 1.0
		switch c.state {
		case "in":
			p := float64(now.Sub(c.stateAt)) / float64(bannerEnterDuration)
			e := easeOutCubic(p)
			offsetY = -float32(1.0-e) * (ch + padTop)
			alphaMul = math.Min(1.0, p*2.0)
		case "out":
			p := float64(now.Sub(c.stateAt)) / float64(bannerLeaveDuration)
			e := easeInQuad(p)
			offsetY = -float32(e) * (ch + padTop)
			alphaMul = math.Max(0.0, 1.0-p)
		}
		if c.dragging {
			offsetY += float32(c.dragY)
		}
		if alphaMul <= 0.01 {
			c.rect = Rect{}
			curY += ch + gap
			continue
		}

		x := padX
		y := curY + offsetY
		c.rect = Rect{X: int(x), Y: int(y), Width: int(cardW), Height: int(ch)}

		for s := 3; s >= 1; s-- {
			spread := sc(float32(s) * 2.4)
			sy := y + sc(float32(s)*1.8)
			sa := byte(math.Round(float64(14-s*3) * alphaMul))
			if dark {
				sa = byte(math.Round(float64(30-s*6) * alphaMul))
			}
			var spath, sbrush uintptr
			procGdipCreatePath.Call(0, uintptr(unsafe.Pointer(&spath)))
			gdipAddRoundRect(spath, x-spread/2, sy, cardW+spread, ch+spread/2, radius+spread/4)
			procGdipCreateSolidFill.Call(argb(sa, 10, 16, 30), uintptr(unsafe.Pointer(&sbrush)))
			procGdipFillPath.Call(gfx, sbrush, spath)
			procGdipDeleteBrush.Call(sbrush)
			procGdipDeletePath.Call(spath)
		}

		var bgCol, borderCol, titleCol, bodyCol, timeCol uintptr
		aCard := byte(math.Round(247 * alphaMul))
		aText := byte(math.Round(255 * alphaMul))
		if dark {
			bgCol = argb(aCard, 21, 26, 36)
			borderCol = argb(byte(math.Round(26*alphaMul)), 255, 255, 255)
			titleCol = argb(aText, 238, 242, 248)
			bodyCol = argb(aText, 159, 176, 200)
			timeCol = argb(aText, 100, 115, 140)
		} else {
			bgCol = argb(aCard, 255, 255, 255)
			borderCol = argb(byte(math.Round(22*alphaMul)), 15, 23, 42)
			titleCol = argb(aText, 15, 23, 42)
			bodyCol = argb(aText, 71, 85, 105)
			timeCol = argb(aText, 129, 144, 165)
		}

		var path, brush, pen uintptr
		procGdipCreatePath.Call(0, uintptr(unsafe.Pointer(&path)))
		gdipAddRoundRect(path, x, y, cardW, ch, radius)
		procGdipCreateSolidFill.Call(bgCol, uintptr(unsafe.Pointer(&brush)))
		procGdipFillPath.Call(gfx, brush, path)
		procGdipCreatePen1.Call(borderCol, f32bits(sc(1)), 2, uintptr(unsafe.Pointer(&pen)))
		procGdipDrawPath.Call(gfx, pen, path)
		procGdipDeletePen.Call(pen)
		procGdipDeleteBrush.Call(brush)
		procGdipDeletePath.Call(path)

		if b.iconBmp != 0 {
			procGdipDrawImageRect.Call(gfx, b.iconBmp, f32bits(x+cardPadX), f32bits(y+cardPadY+sc(1)), f32bits(iconSize), f32bits(iconSize))
		}

		var bTitle, bTime, bBody uintptr
		procGdipCreateSolidFill.Call(titleCol, uintptr(unsafe.Pointer(&bTitle)))
		procGdipCreateSolidFill.Call(timeCol, uintptr(unsafe.Pointer(&bTime)))
		procGdipCreateSolidFill.Call(bodyCol, uintptr(unsafe.Pointer(&bBody)))

		tx := x + textXOffset
		ty := y + cardPadY
		gdipDrawText(gfx, fontTitle, fmtLeft, bTitle, strings.TrimSpace(c.item.Title), gdipRectF{X: tx, Y: ty, Width: titleW, Height: titleHeights[i] + sc(4)})
		gdipDrawText(gfx, fontTime, fmtRight, bTime, "现在", gdipRectF{X: tx + titleW + sc(4), Y: ty + sc(1), Width: timeColW, Height: sc(18)})
		if bodyHeights[i] > 0 {
			gdipDrawText(gfx, fontBody, fmtLeft, bBody, strings.TrimSpace(c.item.Body), gdipRectF{X: tx, Y: ty + titleHeights[i] + sc(3), Width: textW, Height: bodyHeights[i] + sc(4)})
		}

		procGdipDeleteBrush.Call(bTitle)
		procGdipDeleteBrush.Call(bTime)
		procGdipDeleteBrush.Call(bBody)

		curY += ch + gap
	}

	posX := disp.WorkArea.X + (disp.WorkArea.Width-surfW)/2
	posY := disp.WorkArea.Y
	b.posX, b.posY, b.surfW, b.surfH = posX, posY, surfW, surfH

	ptDst := w32Point{X: int32(posX), Y: int32(posY)}
	sz := w32Size{CX: int32(surfW), CY: int32(surfH)}
	ptSrc := w32Point{X: 0, Y: 0}
	blend := w32BlendFunction{
		BlendOp:             AC_SRC_OVER,
		BlendFlags:          0,
		SourceConstantAlpha: 255,
		AlphaFormat:         AC_SRC_ALPHA,
	}
	procUpdateLayeredWindow.Call(
		b.hwnd, screenDC,
		uintptr(unsafe.Pointer(&ptDst)),
		uintptr(unsafe.Pointer(&sz)),
		memDC,
		uintptr(unsafe.Pointer(&ptSrc)),
		0,
		uintptr(unsafe.Pointer(&blend)),
		ULW_ALPHA,
	)
	procSetWindowPos.Call(
		b.hwnd, HWND_TOPMOST,
		uintptr(posX), uintptr(posY), uintptr(surfW), uintptr(surfH),
		SWP_NOACTIVATE|SWP_SHOWWINDOW,
	)
	b.visible = true
}
