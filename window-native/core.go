package main

import (
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"math"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	shellVersion       = "1.0.0-webview2"
	windowClassMain    = "StzbWarroomWindow"
	windowClassMini    = "StzbWarroomMini"
	windowClassTool    = "StzbWarroomTool"
	windowClassBanner  = "StzbWarroomBanner"
	windowClassIPC     = "StzbWarroomIPC"
	exitCodeMissingArg = 2
	exitCodeLoadFail   = 3
	exitCodeRenderGone = 4
	exitCodePanic      = 5
	exitCodeNoWebView2 = 10
	maxDiagLogBytes    = 512 * 1024
)

var (
	rePageURL       = regexp.MustCompile(`^http://127\.0\.0\.1:\d+/`)
	reQueryKey      = regexp.MustCompile(`([#?&][kos]=)[^&\s"']+`)
	reToken         = regexp.MustCompile(`sta_[A-Za-z0-9_-]{8,}`)
	rePrefixedToken = regexp.MustCompile(`\b[a-z]{2,4}_[A-Za-z0-9_-]{12,}`)
	reUserPath      = regexp.MustCompile(`(?i)([A-Za-z]:[\\/]Users[\\/]|/home/)([^\\/]+)`)
)

// Config holds parsed CLI arguments compatible with electron/main.js and winsys.py.
type Config struct {
	PageURL       string
	Origin        string
	BannerOnly    bool
	ToolOnly      bool
	Profile       string
	ToolProfile   string
	ToolStorePath string
	DiagLog       string
	BrowserArgs   []string
	SafeMode      bool
}

func ParseArgs(args []string) Config {
	var cfg Config
	for _, arg := range args {
		switch {
		case arg == "--banner-only":
			cfg.BannerOnly = true
		case arg == "--tool-only":
			cfg.ToolOnly = true
		case strings.HasPrefix(arg, "--profile="):
			cfg.Profile = strings.TrimPrefix(arg, "--profile=")
		case strings.HasPrefix(arg, "--tool-profile="):
			cfg.ToolProfile = strings.TrimPrefix(arg, "--tool-profile=")
		case strings.HasPrefix(arg, "--tool-store="):
			cfg.ToolStorePath = strings.TrimPrefix(arg, "--tool-store=")
		case strings.HasPrefix(arg, "--diag-log="):
			cfg.DiagLog = strings.TrimPrefix(arg, "--diag-log=")
		case strings.HasPrefix(arg, "--log-file=") || strings.HasPrefix(arg, "--enable-logging") || strings.HasPrefix(arg, "--log-level=") || strings.HasPrefix(arg, "--v="):
			// Handled via our own diag log; skip Chromium-specific log flags that can conflict.
		case arg == "--disable-gpu" || arg == "--disable-gpu-compositing" || arg == "--disable-http-cache":
			cfg.SafeMode = true
			cfg.BrowserArgs = append(cfg.BrowserArgs, arg)
		case arg == "--no-sandbox" || arg == "--disable-gpu-sandbox":
			// Never disable the Chromium renderer/GPU sandbox.
		case arg == "--no-proxy-server":
			cfg.BrowserArgs = append(cfg.BrowserArgs, arg)
		case cfg.PageURL == "" && rePageURL.MatchString(arg):
			cfg.PageURL = arg
			if u, err := url.Parse(arg); err == nil {
				cfg.Origin = u.Scheme + "://" + u.Host
			}
		}
	}
	if cfg.DiagLog == "" && cfg.Profile != "" {
		cfg.DiagLog = filepath.Join(filepath.Dir(filepath.Clean(cfg.Profile)), "window-boot.log")
	}
	return cfg
}

func (c Config) AdditionalBrowserArguments() string {
	seen := make(map[string]bool, len(c.BrowserArgs)+1)
	out := make([]string, 0, len(c.BrowserArgs)+1)
	for _, arg := range c.BrowserArgs {
		if arg == "--no-sandbox" || arg == "--disable-gpu-sandbox" {
			continue
		}
		if !seen[arg] {
			seen[arg] = true
			out = append(out, arg)
		}
	}
	if !seen["--no-proxy-server"] {
		out = append(out, "--no-proxy-server")
	}
	return strings.Join(out, " ")
}

func (c Config) ActiveProfile() string {
	if c.ToolOnly && c.ToolProfile != "" {
		return c.ToolProfile
	}
	return c.Profile
}

// TruncateRunes truncates s to at most maxRunes Unicode code points without splitting multi-byte UTF-8.
func TruncateRunes(s string, maxRunes int) string {
	if maxRunes <= 0 {
		return ""
	}
	if len(s) <= maxRunes {
		return s
	}
	r := []rune(s)
	if len(r) <= maxRunes {
		return s
	}
	return string(r[:maxRunes])
}

func SanitizeDiag(text string) string {
	s := reQueryKey.ReplaceAllString(text, "${1}***")
	s = reToken.ReplaceAllString(s, "sta_***")
	s = rePrefixedToken.ReplaceAllString(s, "***")
	s = reUserPath.ReplaceAllString(s, "${1}<user>")
	s = strings.ReplaceAll(s, "\r\n", " | ")
	s = strings.ReplaceAll(s, "\n", " | ")
	s = strings.ReplaceAll(s, "\r", " | ")
	return TruncateRunes(s, 360)
}

type DiagLogger struct {
	mu   sync.Mutex
	path string
}

func NewDiagLogger(path string) *DiagLogger {
	return &DiagLogger{path: path}
}

func (d *DiagLogger) Trace(format string, args ...any) {
	if d == nil {
		return
	}
	msg := SanitizeDiag(fmt.Sprintf(format, args...))
	stamp := time.Now().UTC().Format("15:04:05.000")
	line := stamp + " " + msg + "\n"
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.path != "" {
		if dir := filepath.Dir(d.path); dir != "" {
			_ = os.MkdirAll(dir, 0o755)
		}
		flags := os.O_CREATE | os.O_APPEND | os.O_WRONLY
		if st, err := os.Stat(d.path); err == nil && st.Size() > maxDiagLogBytes {
			flags = os.O_CREATE | os.O_TRUNC | os.O_WRONLY
		}
		if f, err := os.OpenFile(d.path, flags, 0o644); err == nil {
			_, _ = f.WriteString(line)
			_ = f.Close()
		}
	}
}

func (d *DiagLogger) Error(format string, args ...any) {
	msg := SanitizeDiag(fmt.Sprintf(format, args...))
	d.Trace("ERR %s", msg)
	_, _ = fmt.Fprintln(os.Stderr, msg)
}

func ExtractPageKey(pageURL string) string {
	u, err := url.Parse(pageURL)
	if err != nil {
		return ""
	}
	return u.Query().Get("k")
}

func BuildMiniURL(pageURL string) string {
	u, err := url.Parse(pageURL)
	if err != nil {
		return pageURL
	}
	u.Path = "/"
	u.Fragment = ""
	q := u.Query()
	q.Set("mini", "1")
	u.RawQuery = q.Encode()
	return u.String()
}

func BuildBannerAPIURL(pageURL string, after int) string {
	u, err := url.Parse(pageURL)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return ""
	}
	return fmt.Sprintf("%s://%s/api/banners?after=%d", u.Scheme, u.Host, after)
}

func BuildHashURL(pageURL, hash string) string {
	u, err := url.Parse(pageURL)
	if err != nil {
		return pageURL
	}
	u.Fragment = strings.TrimPrefix(hash, "#")
	return u.String()
}

func AllowedToolHost() string {
	if v := strings.TrimSpace(strings.ToLower(os.Getenv("ST_TOOL_HOST"))); v != "" {
		return v
	}
	return "stzb.nzery.dev"
}

func ValidateToolURL(rawURL string) (*url.URL, bool) {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return nil, false
	}
	if u.Scheme != "https" || u.Port() != "" || u.Path != "/live" {
		return nil, false
	}
	if strings.ToLower(u.Hostname()) != AllowedToolHost() {
		return nil, false
	}
	return u, true
}

// ValidateLanViewURL allows only an explicit RFC1918 private or loopback IPv4 HTTP /view stream player URL.
func ValidateLanViewURL(rawURL string) (*url.URL, bool) {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return nil, false
	}
	if u.Scheme != "http" || u.User != nil || u.Path != "/view" || u.RawQuery != "" || u.Fragment != "" {
		return nil, false
	}
	portStr := u.Port()
	if portStr == "" {
		return nil, false
	}
	port, err := strconv.Atoi(portStr)
	if err != nil || port < 1 || port > 65535 {
		return nil, false
	}
	ip := net.ParseIP(u.Hostname())
	if ip == nil {
		return nil, false
	}
	ip4 := ip.To4()
	if ip4 == nil {
		return nil, false
	}
	if !ip4.IsPrivate() && !ip4.IsLoopback() {
		return nil, false
	}
	return u, true
}

// ValidateAnyToolURL returns (parsed, kind, ok) where kind is "official" or "lan_view".
func ValidateAnyToolURL(rawURL string) (*url.URL, string, bool) {
	if u, ok := ValidateToolURL(rawURL); ok {
		return u, "official", true
	}
	if u, ok := ValidateLanViewURL(rawURL); ok {
		return u, "lan_view", true
	}
	return nil, "", false
}

// FitExactPhysSize returns exact physical pixel dimensions when the display bounds can hold them,
// otherwise scales down proportionally to fit inside bounds while preserving aspect ratio.
func FitExactPhysSize(reqW, reqH int, bounds Rect) (int, int) {
	if reqW < 320 || reqH < 240 || reqW > 7680 || reqH > 4320 {
		return 0, 0
	}
	maxW := maxInt(320, bounds.Width)
	maxH := maxInt(240, bounds.Height)
	if reqW <= maxW && reqH <= maxH {
		return reqW, reqH
	}
	ratio := float64(reqW) / float64(reqH)
	w := minInt(reqW, maxW)
	h := int(math.Round(float64(w) / ratio))
	if h > maxH {
		h = maxH
		w = int(math.Round(float64(h) * ratio))
	}
	return maxInt(320, minInt(maxW, w)), maxInt(240, minInt(maxH, h))
}

// ResolveExactPhysToolBounds centers a window with exact physical pixel dimensions on the target display,
// ignoring Windows DPI scaling so window capture receives 1:1 native stream resolution without F11 fullscreen.
func ResolveExactPhysToolBounds(reqW, reqH int, physDisplays []DisplayInfo, preferred *DisplayInfo) (Rect, DisplayInfo, bool) {
	if reqW < 320 || reqH < 240 || reqW > 7680 || reqH > 4320 {
		return Rect{}, DisplayInfo{}, false
	}
	if len(physDisplays) == 0 {
		physDisplays = []DisplayInfo{{ID: 0, Bounds: Rect{Width: 1920, Height: 1080}, WorkArea: Rect{Width: 1920, Height: 1040}, DPI: 96}}
	}
	target := physDisplays[0]
	if preferred != nil {
		target = *preferred
	}
	// Prefer workArea when the exact size fits inside it (keeps taskbar visible),
	// otherwise allow full display Bounds so 1920x1080 stays 1:1 on a 1920x1080 monitor.
	ref := target.WorkArea
	if reqW > ref.Width || reqH > ref.Height {
		ref = target.Bounds
	}
	w, h := FitExactPhysSize(reqW, reqH, ref)
	if w <= 0 || h <= 0 {
		return Rect{}, target, false
	}
	x := ref.X + maxInt(0, (ref.Width-w)/2)
	y := ref.Y + maxInt(0, (ref.Height-h)/2)
	return Rect{X: x, Y: y, Width: w, Height: h}, target, true
}

func SameOrigin(rawURL, expectedOrigin string) bool {
	if expectedOrigin == "" {
		return false
	}
	u, err := url.Parse(rawURL)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return false
	}
	return strings.EqualFold(u.Scheme+"://"+u.Host, expectedOrigin)
}

func IsExternalHTTP(rawURL string) bool {
	if rawURL == "" || len(rawURL) > 2048 {
		return false
	}
	for _, r := range rawURL {
		if r <= 0x20 || r == 0x7f {
			return false
		}
	}
	u, err := url.Parse(rawURL)
	if err != nil || u.Host == "" {
		return false
	}
	return u.Scheme == "http" || u.Scheme == "https"
}

// VerifySecondInstanceURL checks that a second-instance handoff URL matches the
// window.json written by the local backend beside the window profile directory.
func VerifySecondInstanceURL(profileDir, pageURL string) bool {
	if profileDir == "" || pageURL == "" || !rePageURL.MatchString(pageURL) {
		return false
	}
	markerPath := filepath.Join(filepath.Dir(filepath.Clean(profileDir)), "window.json")
	raw, err := os.ReadFile(markerPath)
	if err != nil || len(raw) > 16*1024 {
		return false
	}
	var meta struct {
		URL string `json:"url"`
	}
	if json.Unmarshal(raw, &meta) != nil || meta.URL == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(meta.URL), []byte(pageURL)) == 1
}

func SanitizeASCIIUA(ua string) string {
	if ua == "" {
		return ""
	}
	var b strings.Builder
	b.Grow(len(ua))
	inNonASCII := false
	for _, r := range ua {
		if r >= 0x20 && r <= 0x7E {
			inNonASCII = false
			b.WriteRune(r)
		} else if !inNonASCII {
			inNonASCII = true
			b.WriteString("stzb-warroom")
		}
	}
	return b.String()
}

// Geometry & layout calculations in logical DIP (compatible with Electron's screen API and saved JSON).

type Rect struct {
	X      int `json:"x"`
	Y      int `json:"y"`
	Width  int `json:"width"`
	Height int `json:"height"`
}

type DisplayInfo struct {
	ID       int
	Bounds   Rect // Physical pixels from Win32 GetMonitorInfoW
	WorkArea Rect // Physical pixels from Win32 GetMonitorInfoW
	DPI      int
}

func NormalizeDPI(dpi int) int {
	if dpi < 72 || dpi > 480 {
		return 96
	}
	return dpi
}

func DIPToPhys(dip, dpi int) int {
	d := NormalizeDPI(dpi)
	return int(math.Round(float64(dip) * float64(d) / 96.0))
}

func PhysToDIP(px, dpi int) int {
	d := NormalizeDPI(dpi)
	return int(math.Round(float64(px) * 96.0 / float64(d)))
}

// DisplayBoundsDIP converts a display's bounds/workArea into logical DIP relative to its origin.
func DisplayToDIP(d DisplayInfo) DisplayInfo {
	dpi := NormalizeDPI(d.DPI)
	return DisplayInfo{
		ID: d.ID,
		Bounds: Rect{
			X:      PhysToDIP(d.Bounds.X, dpi),
			Y:      PhysToDIP(d.Bounds.Y, dpi),
			Width:  PhysToDIP(d.Bounds.Width, dpi),
			Height: PhysToDIP(d.Bounds.Height, dpi),
		},
		WorkArea: Rect{
			X:      PhysToDIP(d.WorkArea.X, dpi),
			Y:      PhysToDIP(d.WorkArea.Y, dpi),
			Width:  PhysToDIP(d.WorkArea.Width, dpi),
			Height: PhysToDIP(d.WorkArea.Height, dpi),
		},
		DPI: dpi,
	}
}

// DIPRectToPhys converts a DIP rectangle anchored on display `d` to physical Win32 pixels.
func DIPRectToPhys(dip Rect, d DisplayInfo) Rect {
	dpi := NormalizeDPI(d.DPI)
	dipBase := DisplayToDIP(d)
	offX := dip.X - dipBase.Bounds.X
	offY := dip.Y - dipBase.Bounds.Y
	return Rect{
		X:      d.Bounds.X + DIPToPhys(offX, dpi),
		Y:      d.Bounds.Y + DIPToPhys(offY, dpi),
		Width:  DIPToPhys(dip.Width, dpi),
		Height: DIPToPhys(dip.Height, dpi),
	}
}

// PhysRectToDIP converts a physical Win32 rectangle on display `d` to logical DIP.
func PhysRectToDIP(phys Rect, d DisplayInfo) Rect {
	dpi := NormalizeDPI(d.DPI)
	dipBase := DisplayToDIP(d)
	offX := phys.X - d.Bounds.X
	offY := phys.Y - d.Bounds.Y
	return Rect{
		X:      dipBase.Bounds.X + PhysToDIP(offX, dpi),
		Y:      dipBase.Bounds.Y + PhysToDIP(offY, dpi),
		Width:  PhysToDIP(phys.Width, dpi),
		Height: PhysToDIP(phys.Height, dpi),
	}
}

type ToolLayoutSpec struct {
	DefaultW int
	DefaultH int
	MinW     int
	MinH     int
	Ratio    float64
}

var (
	MiniDefaultSize = Rect{Width: 480, Height: 600}
	MiniMinSize     = Rect{Width: 360, Height: 200}

	ToolSpecs = map[string]ToolLayoutSpec{
		"landscape": {DefaultW: 1280, DefaultH: 720, MinW: 960, MinH: 540, Ratio: 16.0 / 9.0},
		"classic43": {DefaultW: 1080, DefaultH: 810, MinW: 720, MinH: 540, Ratio: 4.0 / 3.0},
		"portrait":  {DefaultW: 540, DefaultH: 960, MinW: 360, MinH: 640, Ratio: 9.0 / 16.0},
	}
)

func NormalizeToolLayout(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "portrait", "9:16", "916":
		return "portrait"
	case "classic43", "43", "4:3":
		return "classic43"
	default:
		return "landscape"
	}
}

// FitToolSize computes fitted DIP dimensions clamped to workArea (in DIP).
func FitToolSize(reqW, reqH int, layout string, workArea Rect) (int, int) {
	mode := NormalizeToolLayout(layout)
	spec := ToolSpecs[mode]
	// Clamp minimum size to workArea so high-DPI laptops (e.g. 1920x1080 @ 150% -> 1280x680 DIP) never overflow.
	effMinW := minInt(spec.MinW, maxInt(320, workArea.Width))
	effMinH := minInt(spec.MinH, maxInt(240, workArea.Height))
	maxW := maxInt(effMinW, workArea.Width)
	maxH := maxInt(effMinH, workArea.Height)
	if mode == "portrait" {
		capH := minInt(maxH, int(math.Floor(float64(maxW)/spec.Ratio)))
		hVal := reqH
		if hVal <= 0 {
			hVal = spec.DefaultH
		}
		h := maxInt(effMinH, minInt(capH, hVal))
		w := maxInt(effMinW, minInt(maxW, int(math.Round(float64(h)*spec.Ratio))))
		return w, h
	}
	capW := minInt(maxW, int(math.Floor(float64(maxH)*spec.Ratio)))
	wVal := reqW
	if wVal <= 0 {
		wVal = spec.DefaultW
	}
	w := maxInt(effMinW, minInt(capW, wVal))
	h := maxInt(effMinH, minInt(maxH, int(math.Round(float64(w)/spec.Ratio))))
	return w, h
}

// ToolFullscreenBounds computes centered aspect-locked fullscreen bounds in the same units as display.Bounds.
func ToolFullscreenBounds(layout string, display DisplayInfo) Rect {
	mode := NormalizeToolLayout(layout)
	spec := ToolSpecs[mode]
	b := display.Bounds
	if mode == "portrait" || mode == "classic43" {
		h := b.Height
		w := int(math.Round(float64(h) * spec.Ratio))
		if w > b.Width {
			w = b.Width
			h = int(math.Round(float64(w) / spec.Ratio))
		}
		return Rect{
			X:      b.X + (b.Width-w)/2,
			Y:      b.Y + (b.Height-h)/2,
			Width:  w,
			Height: h,
		}
	}
	w := b.Width
	h := int(math.Round(float64(w) / spec.Ratio))
	if h > b.Height {
		h = b.Height
		w = int(math.Round(float64(h) * spec.Ratio))
	}
	return Rect{
		X:      b.X + (b.Width-w)/2,
		Y:      b.Y + (b.Height-h)/2,
		Width:  w,
		Height: h,
	}
}

// DefaultToolBounds computes default centered DIP bounds for a DIP DisplayInfo.
func DefaultToolBounds(layout string, displayDIP DisplayInfo) Rect {
	mode := NormalizeToolLayout(layout)
	spec := ToolSpecs[mode]
	wa := displayDIP.WorkArea
	wantW, wantH := spec.DefaultW, spec.DefaultH
	switch mode {
	case "portrait":
		wantH = maxInt(minInt(spec.MinH, wa.Height), wa.Height)
		wantW = int(math.Round(float64(wantH) * spec.Ratio))
	case "classic43":
		wantH = minInt(1080, maxInt(spec.DefaultH, int(math.Round(float64(wa.Height)*0.92))))
		wantW = int(math.Round(float64(wantH) * spec.Ratio))
	}
	w, h := FitToolSize(wantW, wantH, mode, wa)
	return Rect{
		X:      wa.X + maxInt(0, (wa.Width-w)/2),
		Y:      wa.Y + maxInt(0, (wa.Height-h)/2),
		Width:  w,
		Height: h,
	}
}

func ConstrainAspectRect(proposed Rect, edge int, ratio float64, minW, minH int) Rect {
	if ratio <= 0 {
		return proposed
	}
	const (
		wmszLeft        = 1
		wmszRight       = 2
		wmszTop         = 3
		wmszTopLeft     = 4
		wmszTopRight    = 5
		wmszBottom      = 6
		wmszBottomLeft  = 7
		wmszBottomRight = 8
	)
	left, top, right, bottom := proposed.X, proposed.Y, proposed.X+proposed.Width, proposed.Y+proposed.Height
	w := maxInt(minW, right-left)
	h := maxInt(minH, bottom-top)

	switch edge {
	case wmszLeft, wmszRight:
		h = maxInt(minH, int(math.Round(float64(w)/ratio)))
		w = maxInt(minW, int(math.Round(float64(h)*ratio)))
		if edge == wmszLeft {
			left = right - w
		} else {
			right = left + w
		}
		bottom = top + h
	case wmszTop, wmszBottom:
		w = maxInt(minW, int(math.Round(float64(h)*ratio)))
		h = maxInt(minH, int(math.Round(float64(w)/ratio)))
		if edge == wmszTop {
			top = bottom - h
		} else {
			bottom = top + h
		}
		right = left + w
	default:
		h = maxInt(minH, int(math.Round(float64(w)/ratio)))
		w = maxInt(minW, int(math.Round(float64(h)*ratio)))
		if edge == wmszTopLeft || edge == wmszBottomLeft {
			left = right - w
		} else {
			right = left + w
		}
		if edge == wmszTopLeft || edge == wmszTopRight {
			top = bottom - h
		} else {
			bottom = top + h
		}
	}
	return Rect{X: left, Y: top, Width: right - left, Height: bottom - top}
}

func MiniBoundsVisible(bounds Rect, workArea Rect) bool {
	overlapX := minInt(bounds.X+bounds.Width, workArea.X+workArea.Width) - maxInt(bounds.X, workArea.X)
	return overlapX >= 80 && bounds.Y >= workArea.Y-8 && bounds.Y < workArea.Y+workArea.Height-40
}

type StoredToolRect struct {
	X      int `json:"x"`
	Y      int `json:"y"`
	Width  int `json:"width"`
	Height int `json:"height"`
	V      int `json:"v,omitempty"`
}

func ReadToolStore(path string) map[string]StoredToolRect {
	out := map[string]StoredToolRect{}
	if path == "" {
		return out
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return out
	}
	var legacy StoredToolRect
	if err := json.Unmarshal(raw, &legacy); err == nil && legacy.Width > 0 && legacy.Height > 0 {
		out["landscape"] = legacy
		return out
	}
	var store map[string]StoredToolRect
	if err := json.Unmarshal(raw, &store); err == nil && store != nil {
		return store
	}
	return out
}

func WriteToolBounds(path, layout string, b Rect) {
	if path == "" {
		return
	}
	store := ReadToolStore(path)
	store[NormalizeToolLayout(layout)] = StoredToolRect{
		X: b.X, Y: b.Y, Width: b.Width, Height: b.Height, V: 2,
	}
	if data, err := json.Marshal(store); err == nil {
		_ = os.MkdirAll(filepath.Dir(path), 0o755)
		_ = os.WriteFile(path, data, 0o644)
	}
}

func ReadMiniBounds(path string) (Rect, bool) {
	if path == "" {
		return Rect{}, false
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return Rect{}, false
	}
	var saved Rect
	if err := json.Unmarshal(raw, &saved); err != nil {
		return Rect{}, false
	}
	if saved.Width <= 0 || saved.Height <= 0 {
		return Rect{}, false
	}
	saved.Width = maxInt(MiniMinSize.Width, saved.Width)
	saved.Height = maxInt(MiniMinSize.Height, saved.Height)
	return saved, true
}

func WriteMiniBounds(path string, b Rect) {
	if path == "" {
		return
	}
	if data, err := json.Marshal(b); err == nil {
		_ = os.MkdirAll(filepath.Dir(path), 0o755)
		_ = os.WriteFile(path, data, 0o644)
	}
}

func PickDisplayForRect(displays []DisplayInfo, r Rect) DisplayInfo {
	if len(displays) == 0 {
		return DisplayInfo{ID: 0, Bounds: Rect{Width: 1920, Height: 1080}, WorkArea: Rect{Width: 1920, Height: 1040}, DPI: 96}
	}
	best := displays[0]
	bestArea := -1
	for _, d := range displays {
		ox := maxInt(0, minInt(r.X+r.Width, d.Bounds.X+d.Bounds.Width)-maxInt(r.X, d.Bounds.X))
		oy := maxInt(0, minInt(r.Y+r.Height, d.Bounds.Y+d.Bounds.Height)-maxInt(r.Y, d.Bounds.Y))
		area := ox * oy
		if area > bestArea {
			bestArea = area
			best = d
		}
	}
	return best
}

// ResolveToolBounds resolves saved or default DIP bounds and returns both the physical Win32 rect
// and the matched physical display.
func ResolveToolBounds(storePath, layout string, physDisplays []DisplayInfo, preferred *DisplayInfo) (Rect, DisplayInfo) {
	mode := NormalizeToolLayout(layout)
	if len(physDisplays) == 0 {
		physDisplays = []DisplayInfo{{ID: 0, Bounds: Rect{Width: 1920, Height: 1080}, WorkArea: Rect{Width: 1920, Height: 1040}, DPI: 96}}
	}
	dipDisplays := make([]DisplayInfo, len(physDisplays))
	for i, d := range physDisplays {
		dipDisplays[i] = DisplayToDIP(d)
	}
	basePhys := physDisplays[0]
	baseDIP := dipDisplays[0]
	if preferred != nil {
		basePhys = *preferred
		baseDIP = DisplayToDIP(*preferred)
	}

	saved, ok := ReadToolStore(storePath)[mode]
	if !ok || saved.Width <= 0 || saved.Height <= 0 {
		dipRect := DefaultToolBounds(mode, baseDIP)
		return DIPRectToPhys(dipRect, basePhys), basePhys
	}

	targetPhys := basePhys
	targetDIP := baseDIP
	if preferred == nil {
		matchedDIP := PickDisplayForRect(dipDisplays, Rect{X: saved.X, Y: saved.Y, Width: maxInt(100, saved.Width), Height: maxInt(100, saved.Height)})
		targetDIP = matchedDIP
		for i, dd := range dipDisplays {
			if dd.ID == matchedDIP.ID {
				targetPhys = physDisplays[i]
				break
			}
		}
	}
	if mode == "portrait" && saved.V != 2 {
		dipRect := DefaultToolBounds(mode, targetDIP)
		return DIPRectToPhys(dipRect, targetPhys), targetPhys
	}
	wa := targetDIP.WorkArea
	w, h := FitToolSize(saved.Width, saved.Height, mode, wa)
	x := minInt(maxInt(wa.X, saved.X), wa.X+maxInt(0, wa.Width-w))
	y := minInt(maxInt(wa.Y, saved.Y), wa.Y+maxInt(0, wa.Height-h))
	return DIPRectToPhys(Rect{X: x, Y: y, Width: w, Height: h}, targetPhys), targetPhys
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
