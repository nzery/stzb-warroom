# Repository Instructions

本仓库是《率土之滨》第三方游戏助手“率土战局”的电脑端（公开仓库 github.com/nzery/stzb-warroom）。

- **保持薄**：客户端只读取本机游戏连接、切帧、判断是否游戏连接、战报去重、上传，以及原样显示收到的通知、提示和账号状态。
  分流、绑定、过滤、通知内容等业务逻辑都不放在客户端。
- Python 只用标准库。窗口用固定版本的 Electron（`electron/`，只负责显示页面，不放业务逻辑）。安装或下载其他依赖前先征得用户许可。
- 不引入任何自动操作游戏的代码（截图、模拟输入、发包）。只读，不改动任何流量。
- Token 只从 `ST_CLIENT_TOKEN` 读取，或者由用户在 Windows 窗口里添加，用 DPAPI 加密保存（`vault.py`）。
  绝不打印、不明文保存、不提交；窗口页面和诊断信息里只出现 `sta_…末四位`。不提交录下的数据、队列数据库或日志。
- Windows 窗口是本机网页（`webui.py` + `stzb_warroom/ui/`，用 Electron 窗口打开），只监听 127.0.0.1 并校验密钥 Cookie、Host 和 Origin；
  页面只用自己的文件（CSP 禁止外部脚本和内联脚本）。
- Windows 整合包用 PyInstaller 构建（`packaging/windows/`，只在构建时用，不是运行依赖），Electron 由构建脚本按固定版本和 SHA-256 下载放进包里。不要把 Npcap 安装程序放进包里，它的免费版不允许再分发。
- 不写个人环境信息（主机名、内网地址、私有服务配置）。也不写任何服务器的地址、节点和主机商：只出现玩家要用的 `stzb.nzery.dev`、`api.nzery.dev`，
  其余地址由服务器下发；注释、测试、提交说明和 tag 说明同样适用。`tests/test_public.py` 检查文件和全部历史，提交前必须通过。
- 本仓库是公开的：README 只写用户能做什么、怎么用，不写原理、协议和服务器相关内容。
- 游戏版本与字段的解析对照由服务端维护。公开客户端的代码、测试和提交记录只使用通用逻辑与虚构样例。标签和 Release 说明只写玩家能看到的变化，省略解析方式。
- 玩家提示、桌面弹窗、终端、日志和诊断中不显示内部服务的 IP 或域名。新增显示入口要覆盖异常回复和历史内容，测试只用虚构地址。手机配置仅在用户明确复制时返回原链接。
- 测试：`PYTHONIOENCODING=cp1252 python3 -m unittest discover -s tests` 与 `node tests/test_ui.js`（`capture.py`/`runner.py` 等模块的 `print()` 保持纯 ASCII，避免在 Windows 英文控制台报 `UnicodeEncodeError`，面向玩家的中文日志走 `app.log()`）。测试通过后提交并推送，不必等维护者要求；发版是推带说明的 `v*` tag（见 `packaging/windows/README.md`）。
