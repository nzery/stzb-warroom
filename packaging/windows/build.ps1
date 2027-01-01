# Build the Windows package: build\stzb-warroom-windows.zip (a folder with stzb-warroom.exe), and for
# updates build\stzb-warroom-app.zip (only the program's code) and build\release.json (release.py).
#
#   powershell -ExecutionPolicy Bypass -File packaging\windows\build.ps1 -Server https://api.example.com
#   powershell -ExecutionPolicy Bypass -File packaging\windows\build.ps1 -Server ... -Include D:\Wireshark-4.6.9-x64.exe
#
# -Version (default: the tag being built, GITHUB_REF_NAME, without its "v") is the version the
# program reports and compares with the newest release. Any other build (a test build, run by hand)
# is the latest tag plus the run number, e.g. 1.7.2.38: newer than that release, so it does not
# update itself back to it, and older than the next one, which replaces it as usual (0.0.0 did
# the former: a test build ran the release's code from its second start).
# -Server (default: ST_SERVER) is the server the package reports to and -Site (default: ST_SITE) the
# website its window links to; both go into config.json beside the exe, not into the source.
#
# Needs Python 3.11+ (python.org, with tcl/tk); installs PyInstaller with pip (build only).
# Downloads the window, Electron (a fixed version, checked against its SHA-256), and rcedit, which
# gives its exe our icon and name; both are kept in build\downloads for the next build.
# -Include copies files into the package folder (e.g. the Wireshark installer, which the
# window offers to run when Wireshark is missing).
param([string]$Server = $env:ST_SERVER, [string]$Site = $env:ST_SITE, [string[]]$Include = @(),
      [string]$Version = $env:GITHUB_REF_NAME, [string]$Transport = $env:ST_TRANSPORT_BIN,
      [ValidateSet("electron", "webview2")][string]$WindowEngine = $(if ($env:ST_WINDOW_ENGINE) { $env:ST_WINDOW_ENGINE } else { "webview2" }))
$ErrorActionPreference = "Stop"
if (-not $Server) { throw "no server: pass -Server or set ST_SERVER" }
$root = Resolve-Path "$PSScriptRoot\..\.."
Set-Location $root
$rawVersion = if ($Version) { $Version.Trim() } else { "" }
$Version = $rawVersion -replace '^v', ''
if ($Version -and $Version -notmatch '^\d+(\.\d+){0,3}$') {
    if ($rawVersion -ne $env:GITHUB_REF_NAME) {
        throw "invalid -Version '$rawVersion': expected up to 4 dot-separated numbers (e.g. 1.40.56)"
    }
    $Version = ""
}
if (-not $Version) {
    try { $tag = (git describe --tags --abbrev=0 --match "v*" 2>$null) -replace '^v', '' } catch { $tag = "" }
    $run = if ($env:GITHUB_RUN_NUMBER) { $env:GITHUB_RUN_NUMBER } else { "0" }
    $Version = if ($tag -match '^\d+(\.\d+){0,2}$') { "$tag.$run" } else { "0.0.0" }
}
[IO.File]::WriteAllText("$root\stzb_warroom\_version.py", "__version__ = `"$Version`"`n")
Write-Host "version $Version"

python -m pip install --upgrade "pyinstaller==6.22.3"
if ($LASTEXITCODE) { throw "pip failed" }
# The window's page (stzb_warroom\ui) goes along as data; tkinter is not used.
python -m PyInstaller --noconfirm --clean --onedir --windowed --name stzb-warroom `
    --distpath build\dist --workpath build\work --specpath build `
    --icon "$root\stzb_warroom\ui\icon.ico" --exclude-module tkinter `
    --add-data "$root\stzb_warroom\ui;stzb_warroom\ui" `
    --paths $root "$root\packaging\windows\launcher.py"
if ($LASTEXITCODE) { throw "PyInstaller failed" }

$package = "build\dist\stzb-warroom"

# The window: lightweight native WebView2 shell (Go, default) or bundled Electron.
$electronVersion = "44.5.1"
$downloads = @(
    @{ Name = "rcedit-x64.exe"; Sha256 = "3e7801db1a5edbec91b49a24a094aad776cb4515488ea5a4ca2289c400eade2a"
       Url = "https://github.com/electron/rcedit/releases/download/v2.0.0/rcedit-x64.exe" })
if ($WindowEngine -eq "electron") {
    $downloads = @(
        @{ Name = "electron-v$electronVersion-win32-x64.zip"; Sha256 = "9b382492dcfee91f8f9e92c91f7972550a1b95d2299cac72279dab33a600d7db"
           Url = "https://github.com/electron/electron/releases/download/v$electronVersion/electron-v$electronVersion-win32-x64.zip" }) + $downloads
}
New-Item -ItemType Directory -Force build\downloads | Out-Null
$ProgressPreference = "SilentlyContinue"  # Windows PowerShell 5 downloads slowly while drawing progress
foreach ($file in $downloads) {
    $path = "build\downloads\$($file.Name)"
    if (-not (Test-Path $path) -or (Get-FileHash $path -Algorithm SHA256).Hash -ne $file.Sha256) {
        Invoke-WebRequest -UseBasicParsing -Uri $file.Url -OutFile $path
        if ((Get-FileHash $path -Algorithm SHA256).Hash -ne $file.Sha256) { throw "$($file.Name): wrong SHA-256" }
    }
}
$window = "$package\window"
if ($WindowEngine -eq "webview2") {
    New-Item -ItemType Directory -Force $window | Out-Null
    Push-Location "$root\window-native"
    try {
        $env:GOOS = "windows"
        $env:GOARCH = "amd64"
        $env:CGO_ENABLED = "0"
        go build -buildvcs=false -trimpath -ldflags="-s -w -H=windowsgui -buildid=" -o "$root\$window\stzb-window.exe" .
        if ($LASTEXITCODE) { throw "go build window-native failed" }
    } finally {
        Pop-Location
    }
    Copy-Item stzb_warroom\ui\icon.ico "$window\icon.ico"
    # Keep window.json & stzb-window.exe PE version fixed across code-only releases so unchanged
    # native shells keep the same runtime fingerprint and support incremental app.zip updates.
    $winMeta = @{ engine = "webview2" }
    [IO.File]::WriteAllText("$root\$window\window.json", (ConvertTo-Json $winMeta), (New-Object Text.UTF8Encoding $false))
} else {
    Expand-Archive "build\downloads\electron-v$electronVersion-win32-x64.zip" $window
    Remove-Item "$window\resources\default_app.asar"
    Get-ChildItem "$window\locales" -Exclude zh-CN.pak, en-US.pak | Remove-Item  # its own menus and dialogs: Chinese, else English
    Rename-Item "$window\electron.exe" stzb-window.exe
    $app = New-Item -ItemType Directory "$window\resources\app"
    Copy-Item electron\main.js, electron\banner-preload.js, electron\window-preload.js, stzb_warroom\ui\icon.ico $app
    Copy-Item packaging\windows\window-bootstrap.js "$app\bootstrap.js"
    $electronPkg = Get-Content electron\package.json -Raw | ConvertFrom-Json
    $electronPkg.main = "bootstrap.js"
    [IO.File]::WriteAllText((Join-Path $app.FullName "package.json"), ($electronPkg | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
}
$name = -join ([char[]](0x5DE5, 0x4F5C, 0x53F0))  # the window's plain name (工作台); Windows PowerShell 5 misreads a BOM-less script's Chinese
$winPeVersion = if ($WindowEngine -eq "webview2") { "1.0.0" } else { $Version }
& build\downloads\rcedit-x64.exe "$window\stzb-window.exe" --set-icon stzb_warroom\ui\icon.ico `
    --set-version-string ProductName $name --set-version-string FileDescription $name `
    --set-version-string OriginalFilename stzb-window.exe --set-version-string InternalName stzb-window `
    --set-file-version $winPeVersion --set-product-version $winPeVersion
if ($LASTEXITCODE) { throw "rcedit failed" }

Copy-Item "packaging\windows\*.txt" $package  # the players' guide
if ($Transport) {
    if (-not (Test-Path $Transport)) { throw "transport binary not found: $Transport" }
    $transportDir = New-Item -ItemType Directory -Force "$package\transport"
    $transportExe = "$transportDir\stzb-transport.exe"
    Copy-Item $Transport $transportExe
    $trDesc = -join ([char[]](0x7387, 0x571F, 0x6218, 0x5C40, 0x7F51, 0x7EDC, 0x7EC4, 0x4EF6))
    $trProd = -join ([char[]](0x7387, 0x571F, 0x6218, 0x5C40))
    # Keep the transport helper's PE version fixed across client releases so an unchanged
    # transport binary keeps the same exe_sha256 and clients skip re-downloading transport.zip.
    $trVersion = "1.0.0"
    & build\downloads\rcedit-x64.exe $transportExe --set-icon stzb_warroom\ui\icon.ico `
        --set-version-string ProductName $trProd --set-version-string FileDescription $trDesc `
        --set-version-string CompanyName "nzery" --set-version-string OriginalFilename stzb-transport.exe `
        --set-version-string InternalName stzb-transport `
        --set-file-version $trVersion --set-product-version $trVersion
    if ($LASTEXITCODE) { throw "rcedit transport failed" }
}
$config = @{ server = $Server }
if ($Site) { $config.site = $Site }
# Without a BOM: Windows PowerShell 5's UTF8 encoding would write one.
[IO.File]::WriteAllText("$root\$package\config.json", (ConvertTo-Json $config), (New-Object Text.UTF8Encoding $false))
foreach ($file in $Include) { Copy-Item $file $package }
# The runtime (what an update of the code alone cannot change) into config.json, then the zips.
if ($WindowEngine -eq "webview2") {
    python packaging\windows\release.py --version $Version --window-engine webview2
} else {
    python packaging\windows\release.py --version $Version --electron $electronVersion
}
if ($LASTEXITCODE) { throw "release files failed" }
Write-Host "built build\stzb-warroom-windows.zip, build\stzb-warroom-app.zip, build\release.json"
