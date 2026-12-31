# Repository Instructions

本仓库是《率土之滨》第三方游戏助手“率土战局”的电脑端（公开仓库 github.com/nzery/stzb-warroom）。

- **保持薄**：客户端负责读取本机游戏连接、切帧、判断是否游戏连接、本地隐私处理、战报去重和上传。手机连接只按用户配置转发，不修改游戏内容。
  窗口负责展示通知、提示、账号状态和查询结果，传递用户操作（含提醒设置、群聊等）。分流、绑定、业务过滤、通知内容、队伍识别和推荐逻辑都不放在客户端。
- Python 只用标准库。窗口默认使用固定版本的 Electron（`electron/`），同时提供零外部依赖的纯 Go 原生 WebView2 轻量壳（`window-native/`，仅负责显示页面与原生分层横幅，不放业务逻辑）。安装或下载其他依赖前先征得用户许可。
- 不引入任何自动操作游戏的代码（截图、模拟输入、发包）。只读，不改动任何流量。
- Token 只从 `ST_CLIENT_TOKEN` 读取，或者由用户在 Windows 窗口里添加，用 DPAPI 加密保存（`vault.py`）。
  绝不打印、不明文保存、不提交；窗口页面和诊断信息里只出现 `sta_…末四位`。不提交录下的数据、队列数据库或日志。
- Windows 窗口是本机网页（`webui.py` + `stzb_warroom/ui/`，用窗口壳打开），只监听 127.0.0.1 并校验密钥 Cookie、Host 和 Origin；
  页面只用自己的文件（CSP 禁止外部脚本和内联脚本）。
- **最小权限默认展示（Fail-Closed）**：客户端刚打开、未加入账号、未完成联网核验或联网失败时，一律默认展示最小权限界面——所有受权限控制的标签与入口（通知页、提醒设置、手机连接、概览通知卡、置顶小窗、直播配将等）在 HTML 初始态与前后端默认逻辑中均保持隐藏，仅在服务端明确返回对应权限为 `true` 后才展示。
- Windows 整合包用 PyInstaller 构建（`packaging/windows/`，只在构建时用，不是运行依赖），窗口壳支持 Electron（按固定版本和 SHA-256 下载）或 `-WindowEngine webview2`（Go 1.24 编译 `window-native/`）。不要把 Npcap 安装程序放进包里，它的免费版不允许再分发。
- 不写个人环境信息（主机名、内网地址、私有服务配置）。也不写任何服务器的地址、节点和主机商：只出现玩家要用的 `stzb.nzery.dev`、`api.nzery.dev`，
  其余地址由服务器下发；注释、测试、提交说明和 tag 说明同样适用。`tests/test_public.py` 检查文件和全部历史，提交前必须通过。
- 本仓库是公开的：[README](README.md) 只写用户能做什么、怎么用，不写原理、协议和服务器相关内容。Windows 包内的 [使用说明](packaging/windows/使用说明.txt) 只保留上手步骤，改入口时一起核对。贡献流程见 [CONTRIBUTING](CONTRIBUTING.md)。
- 游戏版本与字段的解析对照由服务端维护。公开客户端的代码、测试和提交记录只使用通用逻辑与虚构样例。标签和 Release 说明只写玩家能看到的变化，省略解析方式。
- 玩家提示、桌面弹窗、终端、日志和诊断中不显示内部服务的 IP 或域名。新增显示入口要覆盖异常回复和历史内容，测试只用虚构地址。手机配置仅在用户明确复制时返回原链接。

## 测试、提交与发布

- 在仓库根目录跑 `PYTHONIOENCODING=cp1252 python3 -m unittest discover -s tests` 与 `node tests/test_ui.js`；改动 `window-native/` 时同步跑 `cd window-native && go test ./...` 与 Windows 交叉编译校验。凡改动窗口界面或准备打 `v*` tag 发版前，还必须用本机真实浏览器跑通 `ST_UI_BROWSER=<浏览器路径> node tests/ui_browser.cjs` 并在本机确认界面加载与核心交互正常，确认无控制台错误后再发版。`capture.py`/`runner.py` 等模块的 `print()` 保持纯 ASCII，避免在 Windows 英文控制台报 `UnicodeEncodeError`，面向玩家的中文日志走 `app.log()`。
- 维护者自己的改动测试通过后提交并推送，不必等维护者要求。外部 PR 先审查、测试并向维护者汇报，未经同意不对外评论或合并。重点核对工作流、打包、下载与网络请求、Electron 和页面变更。
- 推送 `main` 只跑测试，不发版。发版另推带标题和正文的 `v*` 注释标签，先审阅公开说明，构建后核对 Release 与网站同步结果。涉及 `electron/main.js` 或 `packaging/windows/launcher.py` 时，发版前必须提醒维护者完整包下载要求，区分旧包和支持增量更新的包。详见 [Windows 构建与发布](packaging/windows/README.md)。
