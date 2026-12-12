# Windows 整合包的打包机制

Windows 整合包把程序、运行它要用的 Python 和显示窗口用的 Electron 放进一个文件夹，压成 zip。
解压后双击 `stzb-warroom.exe` 就能运行，电脑上不需要装 Python 或 Node。

本目录的文件：

| 文件 | 作用 |
|---|---|
| `build.ps1` | 构建脚本：打包 exe、放入 Electron、写配置、压成 zip |
| `launcher.py` | exe 的入口 |
| `使用说明.txt` | 原样复制进包里的使用说明 |

## 一、包里有什么

```
stzb-warroom/
├── stzb-warroom.exe        程序本体（PyInstaller 打包，自带 Python）
├── _internal/              PyInstaller 的运行文件，含窗口页面 stzb_warroom/ui
├── window/                 Electron（stzb-window.exe），程序自己启动它显示窗口
│   └── resources/app/      窗口的应用代码，来自仓库的 electron/
├── 使用说明.txt             来自 packaging/windows/使用说明.txt
├── config.json             构建时写入的服务器地址（和网站地址）
└── Wireshark-…-x64.exe     可选：构建时用 -Include 放进来的文件
```

用的是 PyInstaller 的文件夹模式（`--onedir`），不是单文件 exe：启动快，被杀毒软件误报的情况也少一些。

## 二、构建脚本做了什么

`build.ps1` 按顺序做这些事：

1. **写版本号**：取 `-Version`（默认是 GitHub Actions 的 `GITHUB_REF_NAME`，也就是正在构建的 tag），去掉开头的 `v`，
   写进 `stzb_warroom/_version.py`。不是 `数字.数字…` 形式的（比如手动构建、分支构建）一律记为 `0.0.0`。
   源码里不写版本号，`pyproject.toml` 也从这里读。
2. **打包 exe**：用 pip 装固定版本的 PyInstaller（6.22.3，只在构建时用），以 `launcher.py` 为入口打包，
   不带控制台（`--windowed`），带上图标，把 `stzb_warroom/ui` 作为数据文件放进去，去掉用不到的 tkinter。
3. **放入 Electron**：从 GitHub 下载固定版本的 Electron 和 rcedit，逐个核对 SHA-256，不对就失败。
   下载的文件留在 `build\downloads`，下次构建核对通过就不再下载。然后：
   - 解压到 `window\`，删掉 Electron 自带的默认应用，语言包只留中文和英文；
   - `electron.exe` 改名为 `stzb-window.exe`，用 rcedit 换上程序图标、名称和版本号；
   - 把 `electron/main.js`、`electron/banner-preload.js`、`electron/window-preload.js`、`electron/package.json` 和图标复制到 `window\resources\app`。
4. **写配置**：把 `-Server`（默认取环境变量 `ST_SERVER`，必填）和 `-Site`（默认取 `ST_SITE`，可选）写进 exe 旁边的
   `config.json`（UTF-8，无 BOM）。地址不进源码，换服务器时也可以直接改这个文件。
5. **复制附带文件**：`使用说明.txt`，以及 `-Include` 指定的文件。
6. **发布文件**（`release.py`）：算出这个包的“运行环境”（runtime，见下文），和版本号一起写进 `config.json`；
   用 Python 的 `zipfile` 压出完整包 `build\stzb-warroom-windows.zip`（中文文件名带 UTF-8 标记，各种解压工具都能正确识别）、
   只含程序代码的 `build\stzb-warroom-app.zip`（`stzb_warroom` 的源码和页面，不到 1 MB），以及记着两者大小和 SHA-256 的
   `build\release.json`。

Electron 的版本和 SHA-256 写在 `build.ps1` 的 `$electronVersion` 和 `$downloads` 里，升级时改这两处。

### exe 入口

`launcher.py` 决定 exe 怎么启动：

- 不带参数，或只带 `--background`：打开窗口（`--background` 是开机启动用的，先不显示窗口）；
- 带其他参数：等同于 `python -m stzb_warroom …`，比如 `stzb-warroom.exe --help`。exe 没有控制台，看不到输出，
  命令行排查建议在装了 Python 的电脑上直接用 `python -m stzb_warroom`。

### 只下载程序代码的更新

完整包约 150 MB，绝大部分是 Python 运行时和 Electron，它们很少变。`release.py` 把“只更新代码改变不了的东西”算成一个
runtime 指纹：构建用的 Python 和 PyInstaller 版本、PyInstaller 打进 exe 的模块列表（`stzb_warroom` 以外）、`_internal` 和
`window` 里的文件名、Electron 版本、`launcher.py` 和 `window\resources\app` 里各文件的内容。代码改了而这些都没变的两个
版本 runtime 相同。

- 窗口每 1 小时（加 0～10 分钟随机错峰，以及“关于”里的“检查更新”）读网站的 `<site>/download/latest.json`（网站从 GitHub Releases 同步来，
  国内下载快）；没有网站或读不到时退回 GitHub。
  请求带 `User-Agent: stzb-warroom/<版本> (<系统>; runtime <指纹>)`，网站据此统计各版本的客户端。
- 新版本与本机 exe 的 runtime 相同：后台下载 `stzb-warroom-app.zip`，核对大小和 SHA-256，解压到
  `%LOCALAPPDATA%\stzb-warroom\app\<版本>`，写 `app\current.json`；下载完成后自动重启生效（在托盘挂机时立即静默重启并保持在托盘；窗口打开时倒计时 60 秒后自动重启，可点“立即重启”或“稍后”）。若当前以普通权限使用 Windows 内置 PktMon 抓包，为避免无人值守时卡在系统 UAC 权限弹窗，不自动重启，仅保留“立即重启”横幅。
  下次启动时 `launcher.py` 先从这里加载 `stzb_warroom`，代码连导入都失败就退回 exe 自带的代码，并把那个版本记进
  `app\failed.json`，以后不再自动下载它（改为提示下载完整包）。退回后启动时读 `failed.json`：窗口横幅、日志和诊断信息
  写明“新版本 X 没能启动，用的是自带的 Y”，请玩家下载完整包（`launcher.py` 不用改，所以只发代码包）。
- 玩家只点 × 关窗口时（开机自启或“关掉窗口也不停”），程序还在托盘里，再双击 exe 通常只是把它的窗口调出来。
  如果这次启动的是更新下载来的新版本，比正在运行的版本新，就让旧的退出（`quit`，所有版本都有这个操作），
  等它放开 `window.lock` 后自己接着跑，关窗口后也照旧留在托盘（2026-11-11 用户：网友更新重启后还是原来版本）。
  版本相同或更旧的启动仍只调出窗口。
- runtime 不同（升级了 Python、Electron、`main.js`、`launcher.py`，或新代码用到了 exe 里没有的模块）：提示下载完整包，
  链接也指向网站。

所以改 `electron/main.js` 或 `launcher.py` 的版本，玩家要下载完整包；只改 `stzb_warroom` 的版本只下载代码。

### 窗口怎么跑起来

程序在本机 `127.0.0.1` 的随机端口开一个只给自己用的网页服务（`stzb_warroom/webui.py`），再启动
`window\stzb-window.exe` 打开它：没有地址栏和菜单，外部链接交给系统默认浏览器，窗口数据放在
`%LOCALAPPDATA%\stzb-warroom\window`。找不到 `window\` 时退回用默认浏览器打开，功能一样。
页面只认启动时随机生成的密钥 Cookie，且只接受以 `127.0.0.1:端口` 访问，别的网站和别的电脑用不了。

### 抓包方式：Windows 内置 PktMon 与 Wireshark（可选）

Windows 10（2004 及以后）和 Windows 11 无需安装 Wireshark 即可抓包：

- 如果电脑已装好 Wireshark 和 Npcap，程序仍**优先**使用 `dumpcap.exe`（免每次确认权限，老用户无感）。
- 否则程序自动使用系统自带的 `PktMon`（`%SystemRoot%\System32\pktmon.exe` + `Microsoft-Windows-PktMon` ETW 实时流，`stzb_warroom/winpktmon.py`），在内核态只过滤 TCP 8001，零第三方驱动、无需重启电脑。主窗口（Electron）继续以普通用户运行，只按需弹一次系统 UAC 提权一个极简子进程（`pktmon-helper`），通过本机随机端口和一次性密钥回传数据包。
- 若玩家手动指定了 `ST_DUMPCAP` 或在“设置”里选了 `dumpcap.exe`，按指定路径优先使用。
- 查找 `dumpcap.exe` 的顺序：

1. 环境变量 `ST_DUMPCAP`；
2. 用户在“设置”里手动选过的路径（记在 `%LOCALAPPDATA%\stzb-warroom\dumpcap.txt`）；
3. 注册表里 Wireshark 安装程序登记的位置（`App Paths\Wireshark.exe`，以及“卸载”列表里名字以 Wireshark 开头的那一项）；
4. PATH；
5. `%ProgramFiles%`、`%ProgramFiles(x86)%` 下的 `Wireshark` 文件夹。

老版本系统既没有 `pktmon.exe` 又没有 Wireshark 时，窗口会提供“安装 Wireshark”（包里有安装程序就运行它，没有就打开网站 `/download/wireshark.json` 给的链接，取不到时用 `/download/Wireshark-x64.exe`，构建时没配置网站才打开官网下载页）和“手动选择 dumpcap”。

### 哪些能放进包里

- **Npcap 不能放。** 它的免费版不允许再分发（“The free version of Npcap may be used (but not externally redistributed)”），
  分发要买 OEM 授权。
- **Wireshark 安装程序可以选择放。** Wireshark 是 GPL，但它的安装程序里也带着 Npcap，属于灰色地带。默认不放，
  由窗口引导去下载；要放的话用 `-Include` 放官方原版安装程序，不要改动它。
- Npcap 免费版只经由 Wireshark 使用时不限装机数量，本程序就是通过 Wireshark 的 dumpcap 用它。

## 三、构建方法 A：GitHub Actions（推荐，不需要 Windows 电脑）

`.github/workflows/windows.yml` 在 GitHub 的 Windows 机器上依次：跑测试 → 运行 `build.ps1` → 检查包里关键文件
（exe、窗口页面、`config.json`、`stzb-window.exe`、`main.js`）都在 → 上传程序文件夹。

**先设置一次：** 仓库 Settings → Secrets and variables → Actions → New repository secret，添加
`ST_SERVER`（如 `https://api.example.com`），可选 `ST_SITE`。它们以 secret 形式传给构建脚本，不进源码，日志里也会被遮住。
没设 `ST_SERVER` 构建会失败。

**手动构建：** Actions → 左边选 “windows” → “Run workflow”。跑完后在这次运行页面底部 Artifacts 里下载
`stzb-warroom-windows`（GitHub 会自动压成 zip）和 `stzb-warroom-release`（代码包与 `release.json`）。手动构建的版本号是 `0.0.0`。

**发版本：**

```sh
git tag -a v1.0.2 -F notes.txt   # 必须是带说明的 tag
git push origin v1.0.2
```

`notes.txt` 第一行是 Release 的标题（`率土战局 v1.0.2`），空一行后是给玩家看的更新说明：写简单，一个更新一条，
每条一句话说清在哪里、能做什么（2026-11-12 维护者）；不写更新方法，只有必须下载完整包时才写一句。Release 页面原样显示这段说明；tag 没有说明时构建失败，
不会只发出一个 “Full Changelog” 链接。网站同步时把它一起放进 `latest.json`（`notes`），窗口在提示“发现新版本 / 新版本已下载”时可以展开“这次更新了什么”，
第一次以新版本启动时再显示一次“已更新到 x.y.z”和这段说明（关掉后不再出现），所以要写给玩家看。

推送 `v*` tag 会自动构建，版本号取自 tag，并在 Releases 创建同名版本，附上 `stzb-warroom-windows.zip`、
`stzb-warroom-app.zip` 和 `release.json`。网站约 10 分钟内同步过去，之后窗口才会提示更新。

GitHub 上构建的包里没有 Wireshark 安装程序。要放的话，解压后把安装程序放进 `stzb-warroom` 文件夹再重新压缩。

### 仅更新已发布版本的使用说明

只修改包内 `使用说明.txt`、版本号保持不变时，可以取回该版本的完整包，替换这一份文件后重新压缩，
不必重新构建 exe。包内说明使用 UTF-8 和 Windows 换行，中文文件名保留 UTF-8 标记。
逐文件核对重新压缩前后的内容，确认只有说明变化，版本号、runtime 和代码包保持原值，并检查 ZIP 的 CRC。

同时更新 `release.json` 中完整包的大小与 SHA-256，再替换原 Release 的完整包和 `release.json` 附件，
触发网站同步并核对网站下载包与 `latest.json` 的大小、SHA-256。源码中的 `使用说明.txt` 也必须提交，
避免下次构建又带上旧说明。同版本替换不会让已安装的客户端收到版本更新提示。

## 四、构建方法 B：在 Windows 电脑上本地构建

PyInstaller 只能打包当前系统的程序，所以不能在 Linux 上构建 Windows 包。

1. 安装 Python 3.12：勾选 “Add python.exe to PATH”。
2. 获取代码：`git clone https://github.com/nzery/stzb-warroom.git`，或在 GitHub 上 Code → Download ZIP 后解压。
3. 在 PowerShell 里进入代码目录，先跑测试：

   ```powershell
   cd D:\stzb-warroom
   python -m unittest discover -s tests
   ```

4. 构建：

   ```powershell
   powershell -ExecutionPolicy Bypass -File packaging\windows\build.ps1 -Server https://api.example.com
   # 指定版本号、网站地址，并把 Wireshark 安装程序一起放进去：
   powershell -ExecutionPolicy Bypass -File packaging\windows\build.ps1 -Server https://api.example.com `
       -Site https://example.com -Version 1.0.2 -Include D:\下载\Wireshark-4.6.9-x64.exe
   ```

5. 产物：
   - `build\dist\stzb-warroom\`：程序文件夹，可以直接运行里面的 exe；
   - `build\stzb-warroom-windows.zip`：整合包。

## 五、打包后的检查

本地已有 Chrome 和 Playwright 时，可以用 `ST_UI_BROWSER=浏览器可执行文件路径 node tests/ui_browser.cjs` 检查两种配色、两种窗口尺寸下的全部页面、置顶小窗和桌面弹窗。测试使用虚构数据并拦截所有请求。需要检查截图时，可将 `ST_UI_SHOTS` 指向本机临时目录。

在 Windows 整合包里再检查以下行为。

1. 解压 zip，双击 `stzb-warroom.exe` 后打开标题为“工作台”的窗口，没有地址栏，没有黑色命令行窗口。
   任务栏和标题栏的图标一出现就是清晰的，“关于”页显示的版本号对、链接在默认浏览器里打开。
2. 首次运行只显示一个“一键加入”。在“账号”页确认失效的 Token 有删除入口，临时断网时提示自动重试。
3. 登录前在“诊断”确认上报启动，游戏连接为 0 时仍可进入游戏。
4. 登录游戏后“游戏连接”大于 0，“账号”页出现对应角色和“正常”。点开有敌军的地块检查通知。打开有新战报的列表后，再看“最近上传战报”。
5. Bark 绑定、测试推送、解绑都正常。
6. 右下角有托盘图标，单击能打开窗口。默认关掉窗口后程序和托盘仍在，继续上报；
   托盘右键菜单可以打开窗口或退出。退出后窗口和上报程序一起关闭。
7. 重新打开：Token 还在，自动开始上报。再双击一次 exe：不会开第二个程序，只是再打开一个窗口。
8. 打开“开机自动启动”，注销再登录：有 `stzb-warroom.exe`、没有窗口；双击 exe 能打开窗口。
9. 关闭“关闭窗口后继续在后台运行”，正常启动时关窗口后程序退出；重新打开后该设置仍为关闭。
10. 未装 Wireshark 时测试 Windows 内置抓包。取消权限后能点“重试”。系统没有可用组件时，能从提示直达“设置”里的网络组件。
11. “诊断 → 复制诊断信息”：没有完整 Token，没有 Bark key。
12. 把 `window` 文件夹改名后打开：退回用默认浏览器显示页面。

## 六、签名与更新

- 包没有代码签名，第一次运行会出现 SmartScreen 的“Windows 已保护你的电脑”，要点“更多信息 → 仍要运行”。
  个别杀毒软件可能误报（PyInstaller 打包的程序常见），被隔离时表现为双击没反应或 `window` 文件夹不见了。
  要彻底解决只能买代码签名证书。
- 更新就是用新文件夹替换旧文件夹。数据和 Token 在 `%LOCALAPPDATA%\stzb-warroom`，不在程序文件夹里，替换不受影响。
