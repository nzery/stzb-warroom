# Windows 整合包：构建、更新与发布

玩家上手见 [README](../../README.md)，贡献者测试见 [CONTRIBUTING](../../CONTRIBUTING.md)。以下操作从仓库根目录执行。Windows 整合包自带 Python 和窗口壳（默认纯 Go 原生 WebView2 轻壳，约 15 MB；支持 `-WindowEngine electron` 切回 Electron），解压整个文件夹后双击 `stzb-warroom.exe`，无需另外安装 Python 或 Node.js。

## 一、选对流程

| 目的 | 入口 | 结果 |
|---|---|---|
| 验证改动 | PR 或推送到 `main` | [test](../../.github/workflows/test.yml) 在 Linux 和 Windows 分别跑 Python 和页面测试，不打包 |
| 试用构建 | Actions → windows → Run workflow，选择分支 | [windows](../../.github/workflows/windows.yml) 在 Windows 测试、构建、检查并上传 Artifacts，不创建 Release |
| 正式发版 | 推送带说明的 `vX.Y.Z` 注释标签 | 同一个 windows 工作流，另外创建 GitHub Release 并附上发布文件 |
| 本机验证整合包 | Windows PowerShell 运行 [build.ps1](build.ps1) | 本地 `build` 目录生成程序文件夹、压缩包及清单，不自动发布 |

手动试包要选**分支**。工作流按 Git 引用决定是否进入 Release 步骤，不能把在标签上运行当成只构建。

## 二、构建与产物

### GitHub Actions

维护者在 Settings → Secrets and variables → Actions 配置 `ST_SERVER`（必填）和 `ST_SITE`（可选）。这两个地址会写入分发给玩家的 `config.json`，只使用可公开的地址，不能包含凭据。未配置可选网络组件时工作流跳过它；如需加入，使用工作流提供的可选下载配置并核对来源与摘要。不要在源码、日志或说明里粘贴实际配置。

工作流使用 Python 3.12，分别运行 `python -m unittest discover -s tests -v` 和 `node tests/test_ui.js`，再构建并检查 exe、页面、配置、窗口入口和 runtime 是否齐全、一致。配置了可选组件时还检查对应的 exe、压缩包和清单项。

运行页面的 Artifacts 中，`stzb-warroom-windows` 是 GitHub 打包的程序目录，`stzb-warroom-release` 是代码包、清单和可选组件包。**不要用 Artifacts 的外层压缩包替换 Release 附件**，两者目录结构和摘要可能不同。

### Windows 本机构建

PyInstaller 不能从 Linux 直接构建 Windows 包。使用 Windows x64、Python 3.12（脚本支持 3.11+）、Node.js 和带标签的仓库检出。先按 [贡献指南](../../CONTRIBUTING.md) 跑完两组测试。构建会通过 pip 安装固定版本的 PyInstaller，还会下载 Electron 和 rcedit。以下示例地址仅占位，实际使用时换成可公开的配置。

```powershell
powershell -ExecutionPolicy Bypass -File packaging\windows\build.ps1 -Server https://api.example.com
# 需要指定网站和测试版本时：
powershell -ExecutionPolicy Bypass -File packaging\windows\build.ps1 -Server https://api.example.com `
    -Site https://example.com -Version 1.0.2
```

- `-Server`、`-Site` 默认取 `ST_SERVER`、`ST_SITE`。可选的 `-Transport` 默认取 `ST_TRANSPORT_BIN`，指向已准备好的组件文件。`-WindowEngine` 支持 `webview2`（默认，需 Go 1.24 编译 `window-native/`，不含 Electron 运行时，完整包约 15 MB）和 `electron`（`workflow_dispatch` 同步提供 `window_engine` 与可选 `version` 覆盖输入）。`-Include` 只用于有权分发的附带文件。
- `-Version` 默认取 `GITHUB_REF_NAME`，去掉前缀 `v` 后使用点分数字版本（最多 4 段，显式传入非法版本会直接报错）。不是数字版本时，以 `git describe --tags --abbrev=0 --match "v*"` 找到的最近可达标签为基础，追加 `GITHUB_RUN_NUMBER`（本机默认 `0`）。例如 `v1.7.2` 加第 38 次运行得到 `1.7.2.38`。找不到可用数字标签才退回 `0.0.0`，手动构建不再固定为 `0.0.0`。
- 脚本写入 `stzb_warroom/_version.py`，不手改源码版本。PyInstaller 以 [launcher.py](launcher.py) 为入口，采用 `--onedir --windowed` 模式，带图标和页面，不带 tkinter。
- Electron 和 rcedit 按脚本中固定的版本与 SHA-256 下载，缓存到 `build\downloads`。升级 Electron 要一起更新 `$electronVersion` 和 `$downloads` 中的摘要。脚本只保留中英文语言包，用 rcedit 设置程序名称、图标和版本。

### 程序目录与发布文件

```text
build\dist\stzb-warroom\
├── stzb-warroom.exe       程序入口
├── _internal\             Python 运行文件和 stzb_warroom\ui 页面
├── window\                窗口壳（stzb-window.exe）
│   ├── resources\app\     Electron 模式：bootstrap.js、main.js、两个 preload、package.json 和图标
│   └── window.json        WebView2 模式：{"engine":"webview2"} 与 icon.ico（不打包 Electron）
├── transport\             可选：stzb-transport.exe
├── 使用说明.txt            从 packaging\windows\ 原样复制
└── config.json            地址、版本和 runtime
```

`build.ps1` 会复制本目录下的所有 `*.txt` 到完整包，当前只有 [使用说明.txt](使用说明.txt)。**发版说明草稿不要放在这里。** 仓库根目录和本目录的 Markdown 不随 Windows 包分发。

[release.py](release.py) 在 `build\` 下生成以下附件：

| 文件 | 内容 |
|---|---|
| `stzb-warroom-windows.zip` | 整个 `stzb-warroom` 文件夹，包括使用说明 |
| `stzb-warroom-app.zip` | `stzb_warroom/` 源码和页面，以及 `electron/` 下的 `main.js`、`window-preload.js`、`banner-preload.js`，不含使用说明 |
| `stzb-warroom-transport.zip` | 可选，只有 `stzb-transport.exe`；没提供组件时不生成 |
| `release.json` | 版本、runtime、各包的文件名、字节数和 SHA-256；有组件时还列出组件 exe 的 SHA-256 |

**不要打包 Npcap 安装程序**，免费版不允许再分发。默认构建也不附带 Wireshark 安装程序；需要时由窗口引导下载。`-Include` 能复制文件，不代表取得了再分发许可。发布后不要自行往压缩包里加文件。

## 三、什么时候需要完整包

判断依据是 [release.py](release.py) 生成的 runtime 和 [update.py](../../stzb_warroom/update.py) 读取到的更新信息。不要只看改动的目录。

- **完整包**：`launcher.py`、[window-bootstrap.js](window-bootstrap.js)、Python、PyInstaller、Electron 版本或 WebView2 原生壳二进制（`window-native/`）变更，以及打入程序的外部 Python 模块清单、运行文件名、窗口中不可增量更新的文件内容等改变，都会影响 runtime。`webview2` 模式下 `window.json` 与 `stzb-window.exe` PE 版本固定，仅修改 Python/UI 代码不改变 runtime，仍走 `app.zip` 增量更新。即使只改 Python 业务代码，新增模块依赖也可能导致 runtime 变化。
- **代码包**：支持增量更新且 runtime 相同的整合包，可以更新 Python 代码、页面和上表中的三个 Electron 脚本。自 `v1.39.1` 起，打包时将窗口入口改为 `bootstrap.js`，这三个脚本的内容不再计入 runtime。早期没有该入口的包不能靠代码包切换到新入口。
- **可选网络组件**：独立打包，不改变 runtime。客户端按组件 exe 摘要判断是否已有相同文件，不必随每次客户端发版重复下载。在“关于”页点“检查更新”也可检查组件。

**发布前提醒**：改动 `electron/main.js` 或 `launcher.py` 时，先告知维护者完整包下载要求。`launcher.py` 变更需要完整包；`main.js` 变更要核对旧包是否已有 `bootstrap.js` 和相同 runtime，不能承诺所有旧版都能增量更新。

### 检查、重启与回退

1. 窗口约每小时检查一次更新（另加 0～10 分钟错峰），也可在“关于”手动检查。优先读取网站的 `download/latest.json`（瞬时网络错误会短间隔重试一次）；未配置网站或读取失败时回退到 GitHub Release，并尝试读取其中的 `release.json` 以继续支持同 runtime 代码包增量更新。
2. 有新版本、runtime 匹配、更新源提供代码包且该版本没有启动失败记录时，窗口后台下载并核对代码包，解压到 `%LOCALAPPDATA%\stzb-warroom\app\<版本>`，更新 `app\current.json`。若已核实 runtime 不匹配或启动失败则提示下载完整包；若因网络波动未能核实新版本 runtime，则提示稍后重新检查，避免误导下载完整包。
3. 下载完成后，通常在托盘静默重启，窗口打开时倒计时 60 秒，可选“立即重启”或“稍后”。预计重启时需要重新确认 Windows 内置抓包权限的，不自动重启。关窗口不等于退出；再次启动同版或旧版只唤起已有窗口，新版会请求旧程序退出后接手。
4. 启动时 `launcher.py` 和 `bootstrap.js` 分别加载同 runtime 的较新 Python 和窗口代码。Python 导入失败会退回自带代码并尝试记录 `app\failed.json`，窗口提示改用完整包；窗口脚本加载失败则回退到自带 `main.js`。两种回退不是同一件事。
5. 必须换完整包时，从托盘退出旧程序，在新文件夹完整解压后启动。账号与设置保存在 `%LOCALAPPDATA%\stzb-warroom`，不需要复制旧程序文件夹里的文件。

## 四、正式发布

1. 确认要发布的提交、版本号、测试结果和完整包要求。审阅公开说明，不要直接拿提交记录当更新文案。
2. 用仓库外的 `notes.txt` 写说明：第一行是标题（如 `率土战局 vX.Y.Z`），空一行后是非空正文。一个更新一条短句，说清在哪里、能做什么。只写玩家能看到的变化，不写内部实现。涉及玩家隐私保护时说明保护了什么；只有内部改进时写“内部改进，日常使用没有变化”。不写更新方法，必须下载完整包时才补一句。
3. 将示例版本替换为实际新版本，创建带说明的标签。检查标签指向和正文，确认公开内容检查通过后再推送。

   ```sh
   git tag -a vX.Y.Z -F ../notes.txt
   git show --no-patch vX.Y.Z
   PYTHONIOENCODING=cp1252 python3 -m unittest discover -s tests -p test_public.py
   git push origin vX.Y.Z
   ```

4. 确认 windows 工作流完成并检查 GitHub Release 的标题、正文和全部附件。轻量标签或没有正文的标签会在 Release 步骤失败；存在构建产物并不代表发布成功。
5. 手动同步下载站，核对 `download/latest.json` 的版本、runtime、更新说明和各包大小、摘要与本次 Release 一致。窗口在更新提示中可展开说明，首次运行新版本时还会展示一次。修改已发布说明后也要重新同步、核对，不能只看 GitHub 页面。

### 特例：只替换已发布完整包里的使用说明

正常文档改动随下次构建分发。确需在**版本号不变**时只修正 `使用说明.txt`，可取回原完整包，仅替换该文件后重新压缩，无需重建 exe。保留原目录结构，说明用 UTF-8 和 Windows 换行，中文文件名保留 UTF-8 标记。逐文件比较，确认仅使用说明有变化，检查 ZIP 的 CRC。

同步更新 `release.json` 中完整包的大小和 SHA-256，只替换原 Release 的完整包和清单，版本号、runtime、代码包和可选组件均保持不变。重新同步并核对网站下载包与 `latest.json`。源码里的使用说明也必须提交。同版本替换不会向已安装的客户端推送新版本。

## 五、运行与验收

### 窗口和网络组件

- `launcher.py` 不带参数启动窗口，`--background` 用于登录后先在后台运行；其他参数传给命令行入口。整合包没有控制台，命令行排查请用源码 `python -m stzb_warroom`。
- 本机窗口由 [webui.py](../../stzb_warroom/webui.py) 和窗口壳（Electron 或 WebView2 原生壳）显示。窗口数据在 `%LOCALAPPDATA%\stzb-warroom\window`，外部链接交给默认浏览器。内置窗口无法使用或系统未安装 Microsoft Edge WebView2 运行时（退出码 10）时自动回退到浏览器；原生 WebView2 壳的顶部悬浮横幅由 Win32 GDI+ 绘制，主窗因缺 WebView2 回退浏览器时仍可弹窗提醒。
- Windows 10（2004 及以后）和 Windows 11 可用内置 PktMon，启动时可能要确认权限。“设置 → 网络组件”默认选“自动（推荐）”：通常优先用可用的 Wireshark 和 Npcap，必要时尝试内置抓包。“仅 Wireshark”不会自动切换。手动指定 `dumpcap.exe` 后，自动模式优先用指定方式；选择“Windows 内置抓包”时，保存路径不会切换当前方式。
- `dumpcap.exe` 的查找顺序见 [capture.py](../../stzb_warroom/capture.py)：`ST_DUMPCAP`、手动选择的路径、注册表、PATH、标准安装目录和本地固定磁盘常用目录。没有可用组件时，可从窗口安装 Wireshark 或手动选择 `dumpcap.exe`。

### 验收清单

已有 Chrome 和 Playwright 时，可选跑 `ST_UI_BROWSER=浏览器可执行文件路径 node tests/ui_browser.cjs`（POSIX shell）。它用虚构数据拦截请求，检查两种配色、两种窗口尺寸、置顶小窗和桌面弹窗。需要截图时可将 `ST_UI_SHOTS` 指向本机临时目录。页面测试不能代替 Windows 整合包实测。

1. 完整解压后启动，检查“工作台”标题、图标、无黑色控制台、“关于”版本和外部链接。程序未签名，可能出现 SmartScreen 或杀毒软件提示，先核实下载来源和文件完整性。
2. 首次使用按“一键加入”引导操作。“概览”显示上报启动，没玩游戏时连接数可以为 0。未装 Wireshark 时检查内置抓包；取消权限后能重试，缺组件时能进入设置。
3. 登录后检查连接数、角色和“正常”状态。点开有敌军的地块检查通知。打开新战报后看“最近上传战报”，再在“概览”切换角色并刷新“同盟最新战报”。
4. 验证失效账号可删除，临时断网提示重试。检查“诊断 → 复制诊断信息”不含完整 Token、推送密钥、个人链接或手机配置码。
5. 检查 iPhone、安卓的绑定、测试推送和解绑；检查网页群聊地址复制与替换。仅使用自己的测试账号，不公开诊断或截图。
6. 检查托盘打开、退出、默认关闭窗口后继续上报、重开后保留账号并自动上报。再次双击不重复启动。关闭后台运行时，普通启动后关窗口应退出；开机自动启动时，登录后先在后台运行。
7. 检查内置窗口、置顶小窗和桌面弹窗，模拟缺少 `window` 目录时确认回退到浏览器。更新相关改动还应分别检查同 runtime 增量更新、需完整包的提示和启动失败回退。
