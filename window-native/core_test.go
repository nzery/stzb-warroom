package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestParseArgsAndBrowserArgs(t *testing.T) {
	cfg := ParseArgs([]string{
		"--no-proxy-server",
		"--diag-log=C:\\Users\\alice\\AppData\\Local\\stzb-warroom\\window-boot.log",
		"--enable-logging",
		"--log-level=3",
		"--disable-gpu",
		"--disable-gpu-compositing",
		"http://127.0.0.1:54321/?k=secret123",
		"--profile=C:\\Users\\alice\\AppData\\Local\\stzb-warroom\\window",
		"--banner-only",
	})
	if cfg.PageURL != "http://127.0.0.1:54321/?k=secret123" {
		t.Fatalf("unexpected PageURL: %q", cfg.PageURL)
	}
	if cfg.Origin != "http://127.0.0.1:54321" {
		t.Fatalf("unexpected Origin: %q", cfg.Origin)
	}
	if !cfg.BannerOnly || !cfg.SafeMode {
		t.Fatalf("expected BannerOnly and SafeMode true")
	}
	args := cfg.AdditionalBrowserArguments()
	for _, want := range []string{"--no-proxy-server", "--disable-gpu", "--disable-gpu-compositing"} {
		if !strings.Contains(args, want) {
			t.Fatalf("browser args %q missing %q", args, want)
		}
	}
	if ExtractPageKey(cfg.PageURL) != "secret123" {
		t.Fatalf("ExtractPageKey failed")
	}
	if got := BuildBannerAPIURL(cfg.PageURL, 7); got != "http://127.0.0.1:54321/api/banners?after=7" {
		t.Fatalf("BuildBannerAPIURL got %q", got)
	}
	if got := BuildMiniURL(cfg.PageURL); !strings.Contains(got, "mini=1") || !strings.Contains(got, "k=secret123") {
		t.Fatalf("BuildMiniURL got %q", got)
	}
}

func TestSanitizeDiagRedactsSecretsAndUserPaths(t *testing.T) {
	raw := "open http://127.0.0.1:1234/?k=mysecretkey&o=other tok=sta_abcdefgh1234 live=lck_abcdefgh1234 path=C:\\Users\\Bob\\AppData\\Local\\x\nline2"
	got := SanitizeDiag(raw)
	for _, forbidden := range []string{"mysecretkey", "other", "sta_abcdefgh1234", "lck_abcdefgh1234", "Bob", "\n"} {
		if strings.Contains(got, forbidden) {
			t.Fatalf("SanitizeDiag leaked %q in %q", forbidden, got)
		}
	}
	if !strings.Contains(got, "C:\\Users\\<user>\\") {
		t.Fatalf("expected redacted user path in %q", got)
	}
}

func TestValidateToolURLAndSameOrigin(t *testing.T) {
	if _, ok := ValidateToolURL("https://stzb.nzery.dev/live?code=1"); !ok {
		t.Fatalf("expected default tool URL valid")
	}
	if _, ok := ValidateToolURL("http://stzb.nzery.dev/live"); ok {
		t.Fatalf("http must be rejected")
	}
	if _, ok := ValidateToolURL("https://evil.example/live"); ok {
		t.Fatalf("foreign host must be rejected")
	}
	if _, ok := ValidateToolURL("https://stzb.nzery.dev/other"); ok {
		t.Fatalf("non-/live path must be rejected")
	}
	if !SameOrigin("http://127.0.0.1:9000/ui/app.js", "http://127.0.0.1:9000") {
		t.Fatalf("expected same origin")
	}
	if SameOrigin("https://example.com/", "http://127.0.0.1:9000") {
		t.Fatalf("expected different origin")
	}
}

func TestToolLayoutGeometryAndAspectLock(t *testing.T) {
	disp := DisplayInfo{
		ID:       0,
		Bounds:   Rect{X: 0, Y: 0, Width: 1920, Height: 1080},
		WorkArea: Rect{X: 0, Y: 0, Width: 1920, Height: 1040},
		DPI:      96,
	}
	for _, layout := range []string{"landscape", "classic43", "portrait"} {
		b := DefaultToolBounds(layout, disp)
		if b.Width <= 0 || b.Height <= 0 || b.Width > disp.WorkArea.Width || b.Height > disp.WorkArea.Height {
			t.Fatalf("layout %s out of workArea: %+v", layout, b)
		}
		fs := ToolFullscreenBounds(layout, disp)
		if fs.Width > disp.Bounds.Width || fs.Height > disp.Bounds.Height {
			t.Fatalf("layout %s fs out of bounds: %+v", layout, fs)
		}
		spec := ToolSpecs[layout]
		gotRatio := float64(fs.Width) / float64(fs.Height)
		if gotRatio-spec.Ratio > 0.02 || spec.Ratio-gotRatio > 0.02 {
			t.Fatalf("layout %s fs ratio %.3f != %.3f", layout, gotRatio, spec.Ratio)
		}
	}

	// Aspect ratio lock on right-edge drag (edge=2).
	locked := ConstrainAspectRect(Rect{X: 100, Y: 100, Width: 1600, Height: 500}, 2, 16.0/9.0, 960, 540)
	if locked.Width != 1600 || locked.Height != 900 {
		t.Fatalf("expected 1600x900 locked rect, got %+v", locked)
	}
}

func TestStorePersistenceCompatibility(t *testing.T) {
	dir := t.TempDir()
	toolFile := filepath.Join(dir, "tool-window.json")
	// Legacy v1 flat format must decode into landscape.
	if err := os.WriteFile(toolFile, []byte(`{"x":10,"y":20,"width":1280,"height":720}`), 0o644); err != nil {
		t.Fatal(err)
	}
	st := ReadToolStore(toolFile)
	if st["landscape"].Width != 1280 {
		t.Fatalf("legacy tool store read failed: %+v", st)
	}
	WriteToolBounds(toolFile, "classic43", Rect{X: 50, Y: 60, Width: 1080, Height: 810})
	st2 := ReadToolStore(toolFile)
	if st2["classic43"].V != 2 || st2["classic43"].Height != 810 {
		t.Fatalf("v2 tool store write/read failed: %+v", st2)
	}

	miniFile := filepath.Join(dir, "notices-window.json")
	WriteMiniBounds(miniFile, Rect{X: 120, Y: 80, Width: 480, Height: 600})
	mb, ok := ReadMiniBounds(miniFile)
	if !ok || mb.X != 120 || mb.Width != 480 {
		t.Fatalf("mini bounds read failed: %+v ok=%v", mb, ok)
	}
	if !MiniBoundsVisible(mb, Rect{X: 0, Y: 0, Width: 1920, Height: 1040}) {
		t.Fatalf("expected mini bounds visible")
	}
	if MiniBoundsVisible(Rect{X: 5000, Y: 80, Width: 480, Height: 600}, Rect{X: 0, Y: 0, Width: 1920, Height: 1040}) {
		t.Fatalf("expected off-screen mini bounds invisible")
	}
}

func TestSanitizeASCIIUA(t *testing.T) {
	ua := "Mozilla/5.0 率土战局/1.0 Chrome/130"
	got := SanitizeASCIIUA(ua)
	if got != "Mozilla/5.0 stzb-warroom/1.0 Chrome/130" {
		t.Fatalf("unexpected ascii ua: %q", got)
	}
}

func TestBridgeJSContainsExpectedAPIs(t *testing.T) {
	js := BridgeJS()
	for _, needle := range []string{"warroomWindow", "warroomBridge", "openMini", "openTool", "toolControl", "toolCmd", "emitState", "copyText", "tool-drag"} {
		if !strings.Contains(js, needle) {
			t.Fatalf("BridgeJS missing %q", needle)
		}
	}
}
