package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestParseArgsAndBrowserArgs(t *testing.T) {
	cfg := ParseArgs([]string{
		"--no-proxy-server",
		"--diag-log=C:\\Users\\alice\\AppData\\Local\\stzb-warroom\\window-boot.log",
		"--enable-logging",
		"--log-level=3",
		"--disable-gpu",
		"--disable-gpu-compositing",
		"--no-sandbox",
		"--disable-gpu-sandbox",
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
	for _, forbidden := range []string{"--no-sandbox", "--disable-gpu-sandbox"} {
		if strings.Contains(args, forbidden) {
			t.Fatalf("browser args %q must not contain %q", args, forbidden)
		}
	}
	if ExtractPageKey(cfg.PageURL) != "secret123" {
		t.Fatalf("ExtractPageKey failed")
	}
	if got := BuildBannerAPIURL(cfg.PageURL, 7); got != "http://127.0.0.1:54321/api/banners?after=7" {
		t.Fatalf("BuildBannerAPIURL got %q", got)
	}
	if got := BuildBannerAPIURL("not-a-url", 1); got != "" {
		t.Fatalf("invalid url should return empty banner api url, got %q", got)
	}
	if got := BuildMiniURL(cfg.PageURL); !strings.Contains(got, "mini=1") || !strings.Contains(got, "k=secret123") {
		t.Fatalf("BuildMiniURL got %q", got)
	}
	if got := BuildHashURL(cfg.PageURL, "notices"); !strings.HasSuffix(got, "#notices") {
		t.Fatalf("BuildHashURL got %q", got)
	}
	// Default diag log path inferred from --profile when --diag-log omitted.
	cfg2 := ParseArgs([]string{"http://127.0.0.1:9999/?k=abc", "--profile=/tmp/stzb/window"})
	if !strings.HasSuffix(filepath.ToSlash(cfg2.DiagLog), "/tmp/stzb/window-boot.log") {
		t.Fatalf("expected inferred diag log path, got %q", cfg2.DiagLog)
	}
}

func TestSanitizeDiagRedactsSecretsPathsAndValidUTF8(t *testing.T) {
	raw := "open http://127.0.0.1:1234/?k=mysecretkey&o=other#s=sess99 tok=sta_abcdefgh1234 pref=tok_abcdefgh1234 win1=C:\\Users\\Bob\\AppData win2=C:/Users/Carol/Local\nline2"
	got := SanitizeDiag(raw)
	for _, forbidden := range []string{"mysecretkey", "other", "sess99", "sta_abcdefgh1234", "tok_abcdefgh1234", "Bob", "Carol", "\n"} {
		if strings.Contains(got, forbidden) {
			t.Fatalf("SanitizeDiag leaked %q in %q", forbidden, got)
		}
	}
	if !strings.Contains(got, "C:\\Users\\<user>\\") || !strings.Contains(got, "C:/Users/<user>/") {
		t.Fatalf("expected both backslash and slash user paths redacted in %q", got)
	}
	// Multi-byte Chinese truncation must count runes and remain valid UTF-8.
	longCN := strings.Repeat("率土战局测试", 100) // 600 runes, 1800 bytes
	cut := TruncateRunes(longCN, 160)
	if len([]rune(cut)) != 160 || !utf8.ValidString(cut) {
		t.Fatalf("TruncateRunes failed: runes=%d valid=%v", len([]rune(cut)), utf8.ValidString(cut))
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
	if IsExternalHTTP("http:///no-host") || !IsExternalHTTP("https://example.com/a") ||
		IsExternalHTTP("https://example.com/a b") || IsExternalHTTP("https://example.com/\n") ||
		IsExternalHTTP("https://example.com/"+strings.Repeat("a", 2100)) {
		t.Fatalf("IsExternalHTTP validation failed")
	}

	// Second-instance handoff URL must match window.json beside the window profile.
	stateDir := t.TempDir()
	profileDir := filepath.Join(stateDir, "window")
	validURL := "http://127.0.0.1:54321/?k=realkey"
	if err := os.WriteFile(filepath.Join(stateDir, "window.json"), []byte(`{"url":"`+validURL+`","key":"realkey"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if !VerifySecondInstanceURL(profileDir, validURL) {
		t.Fatalf("expected matching window.json URL to pass")
	}
	if VerifySecondInstanceURL(profileDir, "http://127.0.0.1:9999/?k=evil") {
		t.Fatalf("expected mismatched URL to be rejected")
	}

	// Private LAN /view stream player validation.
	for _, valid := range []string{
		"http://10.0.0.2:18080/view",
		"http://192.168.0.2:18080/view",
		"http://172.16.0.5:8080/view",
		"http://127.0.0.1:18080/view",
	} {
		if _, kind, ok := ValidateAnyToolURL(valid); !ok || kind != "lan_view" {
			t.Fatalf("expected valid lan_view URL %q, got kind=%q ok=%v", valid, kind, ok)
		}
	}
	for _, invalid := range []string{
		"https://10.0.0.2:18080/view",
		"http://10.0.0.2/view",
		"http://10.0.0.2:18080/other",
		"http://10.0.0.2:18080/view?a=1",
		"http://10.0.0.2:18080/view#x",
		"http://user:pass@10.0.0.2:18080/view",
		"http://example.com:18080/view",
		"http://1.2.3.4:18080/view",
	} {
		if _, _, ok := ValidateAnyToolURL(invalid); ok {
			t.Fatalf("expected invalid LAN URL %q to be rejected", invalid)
		}
	}
}

func TestResolveExactPhysToolBounds(t *testing.T) {
	// 4K monitor @ 200% DPI: exact 1920x1080 and 1440x1080 stay 1:1 physical pixels without DPI inflation.
	uhd := DisplayInfo{
		ID:       0,
		Bounds:   Rect{X: 0, Y: 0, Width: 3840, Height: 2160},
		WorkArea: Rect{X: 0, Y: 0, Width: 3840, Height: 2080},
		DPI:      192,
	}
	r1, _, ok := ResolveExactPhysToolBounds(1920, 1080, []DisplayInfo{uhd}, &uhd)
	if !ok || r1.Width != 1920 || r1.Height != 1080 {
		t.Fatalf("expected exact 1920x1080 on 4K@200%%, got %+v ok=%v", r1, ok)
	}
	r2, _, ok := ResolveExactPhysToolBounds(1440, 1080, []DisplayInfo{uhd}, &uhd)
	if !ok || r2.Width != 1440 || r2.Height != 1080 {
		t.Fatalf("expected exact 1440x1080 on 4K@200%%, got %+v ok=%v", r2, ok)
	}

	// 1080p monitor @ 150% DPI: 1920x1080 uses full Bounds (1920x1080) instead of shrinking for taskbar;
	// 9:16 portrait 1080x1920 scales proportionally inside 1920x1080 without overflowing.
	fhd := DisplayInfo{
		ID:       1,
		Bounds:   Rect{X: 0, Y: 0, Width: 1920, Height: 1080},
		WorkArea: Rect{X: 0, Y: 0, Width: 1920, Height: 1020},
		DPI:      144,
	}
	r3, _, ok := ResolveExactPhysToolBounds(1920, 1080, []DisplayInfo{fhd}, &fhd)
	if !ok || r3.Width != 1920 || r3.Height != 1080 {
		t.Fatalf("expected exact 1920x1080 on 1080p@150%%, got %+v ok=%v", r3, ok)
	}
	r4, _, ok := ResolveExactPhysToolBounds(1080, 1920, []DisplayInfo{fhd}, &fhd)
	if !ok || r4.Height != 1080 || r4.Width != 608 {
		t.Fatalf("expected proportional 608x1080 fit for portrait on 1080p, got %+v ok=%v", r4, ok)
	}
}

func TestHighDPIAndNegativeCoordSecondaryDisplayGeometry(t *testing.T) {
	// Laptop 1920x1080 @ 150% DPI (1280x720 DIP, workArea 1280x680 DIP) + left secondary display at negative X.
	primary := DisplayInfo{
		ID:       0,
		Bounds:   Rect{X: 0, Y: 0, Width: 1920, Height: 1080},
		WorkArea: Rect{X: 0, Y: 0, Width: 1920, Height: 1020},
		DPI:      144, // 150%
	}
	leftSec := DisplayInfo{
		ID:       1,
		Bounds:   Rect{X: -1920, Y: 0, Width: 1920, Height: 1080},
		WorkArea: Rect{X: -1920, Y: 0, Width: 1920, Height: 1040},
		DPI:      96, // 100%
	}

	// Default bounds on 150% DPI laptop must stay strictly within physical workArea for all 3 layouts.
	for _, layout := range []string{"landscape", "classic43", "portrait"} {
		phys, disp := ResolveToolBounds("", layout, []DisplayInfo{primary, leftSec}, &primary)
		if disp.ID != 0 {
			t.Fatalf("expected primary display")
		}
		if phys.Width <= 0 || phys.Height <= 0 || phys.Width > primary.WorkArea.Width || phys.Height > primary.WorkArea.Height {
			t.Fatalf("layout %s at 150%% DPI overflowed workArea: phys=%+v workArea=%+v", layout, phys, primary.WorkArea)
		}
		// Round-trip physical -> DIP -> physical preserves dimensions within 1px.
		dip := PhysRectToDIP(phys, primary)
		phys2 := DIPRectToPhys(dip, primary)
		if absInt(phys2.Width-phys.Width) > 2 || absInt(phys2.Height-phys.Height) > 2 {
			t.Fatalf("DPI round-trip drifted: %+v -> %+v -> %+v", phys, dip, phys2)
		}
	}

	// Saved DIP bounds on negative-X secondary display resolve onto leftSec.
	dir := t.TempDir()
	store := filepath.Join(dir, "tool-window.json")
	WriteToolBounds(store, "landscape", Rect{X: -1600, Y: 100, Width: 1280, Height: 720})
	phys, disp := ResolveToolBounds(store, "landscape", []DisplayInfo{primary, leftSec}, nil)
	if disp.ID != 1 || phys.X >= 0 || phys.Width != 1280 || phys.Height != 720 {
		t.Fatalf("negative-X display restore failed: phys=%+v disp=%+v", phys, disp)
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

func TestBridgeJSContainsExpectedAPIsAndGuards(t *testing.T) {
	jsMain := BridgeJS("http://127.0.0.1:54321", "main")
	for _, needle := range []string{
		"window.top !== window",
		"http://127.0.0.1:54321",
		`bridgeRole = "main"`,
		"warroomWindow",
		"openMini",
		"openTool",
		"physW",
		"physH",
		"toolControl",
		"toolCmd",
	} {
		if !strings.Contains(jsMain, needle) {
			t.Fatalf("BridgeJS(main) missing %q", needle)
		}
	}
	jsLan := BridgeJS("http://127.0.0.1:18080", "lan_view")
	for _, needle := range []string{
		`bridgeRole = "lan_view"`,
		"http://127.0.0.1:18080",
		"bridgeRole === 'main'",
		"isOfficialTool = (bridgeRole === 'official')",
		"tool-drag",
		"tool-resize",
	} {
		if !strings.Contains(jsLan, needle) {
			t.Fatalf("BridgeJS(lan_view) missing %q", needle)
		}
	}
}

func absInt(v int) int {
	if v < 0 {
		return -v
	}
	return v
}
