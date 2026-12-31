# 参与贡献

欢迎提 Issue 和 Pull Request。使用问题先看 [上手与排查](README.md)。公开讨论请用虚构示例，不要贴账号信息、个人链接、二维码、诊断日志、真实游戏数据或未经处理的截图。

## 流程

1. 先开 Issue 说明想改什么，小的修正（错别字、明显的 bug）可以直接提 PR。涉及上传、通知、账号等请求或数据格式的改动，先讨论再动手。
2. Fork 本仓库，从 `main` 开一个分支修改。改了行为的地方补上测试，涉及玩家操作时同步核对 README 和 [包内使用说明](packaging/windows/使用说明.txt)。
3. 在仓库根目录跑完下面两组测试。推到自己的 fork，向本仓库的 `main` 提 PR，说明改了什么、为什么改、怎么验证的。无法实测的系统或功能请注明。
4. [test 工作流](.github/workflows/test.yml) 在 PR 和推送到 `main` 时分别跑 Linux、Windows 测试。审核通过后由维护者合并。合并不会发版，贡献者无需打标签或配置构建凭据。

## 本地验证

Python 3.11+（CI 用 3.12）和 Node.js 即可。下面的 Python 命令按 Windows 英文控制台编码检查输出；两组测试都要通过。

```sh
PYTHONIOENCODING=cp1252 python3 -m unittest discover -s tests
node tests/test_ui.js
```

Windows PowerShell 下先设置 `$env:PYTHONIOENCODING = 'cp1252'`，再分别运行 `python -m unittest discover -s tests` 和 `node tests/test_ui.js`。日常测试用普通用户即可；以管理员运行且系统提供 PktMon 时，[Windows 实测](tests/test_pktmon.py) 会使用真实网卡并发起外部连接。

保留 Git 历史便于 [公开内容检查](tests/test_public.py) 核对提交和标签。浏览器页面检查和整合包验收见 [Windows 构建与发布](packaging/windows/README.md)。

## 规矩

- **只读**：不接受任何自动操作游戏的代码（截图识别、模拟输入、发包、改包）。
- **保持薄**：客户端负责本机读取、隐私处理、去重、上传、手机连接转发和界面交互；分流、绑定、业务过滤、通知内容、识别与推荐逻辑不放在客户端。游戏版本和字段对照不进入公开仓库。
- **不加依赖**：Python 只用标准库；窗口默认用固定版本的 Electron，另提供零外部依赖的纯 Go WebView2 原生壳（`window-native/`，改动后需跑 `cd window-native && go test ./...`），均只负责显示页面。确实需要新依赖的，先开 Issue 讨论。不要把 Npcap 安装程序放进包里。
- **不泄露信息**：不提交 Token、录下的数据、日志、队列数据库，也不写个人环境信息（主机名、内网地址、私有服务配置）、内部地址或服务商信息。这些要求同样适用于注释、测试、提交说明和 PR。具体约定见 [AGENTS.md](AGENTS.md)。

## 许可证

本项目以 [GPL-3.0](LICENSE) 发布，提交的代码同样以 GPL-3.0 授权。
