# AI 学

以考试为起点的本地桌面自学助手。首页日历可以上下滚动，每场显示一条复习进度。倒计时只标考前 1、3、7 天。无须导入课表，可以从任意一份课件或一道题开始。

![AI 学考试日历、倒计时和单场进度，使用临时示例数据](docs/ai-xue-2.2-calendar.png)

## 从一场考试开始

1. **选考试。** 添加课程代码和考试名称即可，日期可以稍后补。同一门课的随堂测验、期中和期末分别展示。复习完成度首版按课程复习与练习复盘各半，算法和例子见[产品说明](产品说明.md)。
2. **打开考试。** 直接进入学习。点左上角考试名，在详情弹窗顶部切换「安排」「考核」「通知」，关闭后继续当前操作。
3. **学习。** 课件和笔记的目录可分层或平铺，按周次、课堂类型或状态筛选课件。逐块确认，全份学完后生成一篇笔记。学过的资料优先打开笔记，原件随时可查。完整追问可继续、压缩或编辑。学过状态跨考共享，已复习只计入本场。
4. **练习。** 加号里可跨来源勾选多套卷，也能从课件组卷或按真题仿题。每套独立保存，可以整套做、按题做或只重做错题。支持混合题型答题卡、手写附图与原卷圈画。先做完再复盘，答卷保留当轮痕迹，复盘笔记持续汇总要点。
5. **笔记。** 按当前考试范围自动收纳课程与复盘笔记。可自行整理，也可以用自然语言让 AI 改名、移动或汇编，先预览再确认。

## 启动

原生客户端的构建和验证步骤见[桌面说明](desktop/README.md)。Mac 使用 WKWebView，Windows x64 使用 WebView2。桌面包内置本机服务，无需另装 Python。应用只监听本机，不适合直接公开到互联网。

也可以从源码启动。完整安装使用 Git 和 64 位 Python 3.11–3.14。以下命令在仓库根目录执行。

```sh
python3 setup.py
python3 start.py
```

安装器会创建独立环境，安装依赖并下载阅读资源和 Mermaid。已有依赖的开发环境可直接运行 `python3 server.py`，打开 `http://127.0.0.1:8767/`。Windows 可将 `python3` 替换成 `python`。网页无需构建，Office 预览需要 LibreOffice，Word 和 PDF 导出需要 Pandoc，PDF 还需 LibreOffice。

## 连接本机 Agent

点底部 AI 状态进入设置。支持检测本机已登录的 Codex CLI、Claude Code、GitHub Copilot CLI 和已运行的 Ollama。检测不发送测试提示词。已能确认登录的服务可以直接选择，Copilot CLI 需先主动验证。验证会发出一次简短请求，可能消耗账号额度。Ollama 只列出本机服务可用的模型，不自动下载。应用只保存服务和模型选择，断开不会注销原客户端。

- Codex 优先通过 [app-server](https://learn.chatgpt.com/docs/app-server) 流式回答。线程按知识库、课程、学习会话或笔记讨论隔离。旧版 CLI 缺少对应协议时回退到 `codex exec`，前端使用相同的流式接口。
- 可以引用当前课件页或拖入本次提问的附件。文字、图片和文档按所选 Agent 支持的能力处理。CLI 可能向模型服务发送所选材料并消耗账号额度。学校限制使用的资料需先确认有权交给所选服务。
- 管理考试、读取原件和已有笔记、手动建卷、作答、复盘与错因旁注均可在不连接模型的情况下使用。

## 连接学校

点底部状态栏的学校入口搜索学校或官方域名。已有学校配置时可直接点首页的「检查更新」。西浦桌面连接器共用同一次校方会话，沿站内可用入口访问 e-Bridge、Learning Mall Core 与图书馆 ETD。需要验证时在校方窗口完成。学校仍可能要求补充验证。默认临时会话，私人电脑可选择记住或清除学校登录态。

检查更新时按匹配课程核对可读的 Module Handbook。日期有冲突时对照原文，勾选差异后合入。老师邮件可自行粘贴，应用不会读取私人邮箱。手动改过的考试字段和笔记受到保护。可一并保存选中的 Learning Mall 课件原件。ETD 只获取题录与访问入口，真题由学生按学校要求手动导入。其他学校先匹配本地高校目录并尝试发现官网公开入口，尚无专用连接器的站点可手动添加。

## 数据与开发

桌面版使用独立的用户数据目录。源码版使用 `知识库/` 和 `.local/`。旧日历中的考试可继续读取，已有课程、笔记和备考 MCP 接口保留。迁移、恢复或测试前请核实实际使用的目录。

- [产品说明](产品说明.md) · [页面分工](docs/product.md) · [产品决定](docs/decisions.md)
- [开发与回归](docs/development.md) · [运行与恢复](docs/deployment.md) · [备考 MCP](docs/preparation-mcp.md)
- [反馈问题](https://github.com/zde2071-blip/ai-xue/issues)时请提供系统与复现步骤，移除私人材料、登录信息和考试个人信息。

课程与笔记支持表格、脚注、公式、代码、Obsidian 双链和提示框。引用本地附件时请保留相对路径。Mermaid 可用 `python3 tools/install_markdown_diagrams.py` 安装。

## 发音与划词翻译

2.2.0 桌面阅读版内置英汉词典与中英双向短句翻译，不用连接 AI。在 Mac 上选中文字后可用系统语音朗读，Windows 使用 WebView2 提供的本机语音，缺少本机声音时不展示该操作。开发时仍可构建精简版。

完整源码安装的发音使用 [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) 中英文模型和 [sherpa-onnx 2.0.1](https://github.com/k2-fsa/sherpa-onnx)，在 CPU 上生成音频。浏览器只负责播放。英文声音 af_heart，中文 zf_xiaobei。

单词及已收录短语查询 [ECDICT](https://github.com/skywind3000/ECDICT)。其余中英短句使用 Argos 发布的 OPUS-MT 模型，通过 CTranslate2 和 SentencePiece 推理。阅读工具的翻译在本机完成。做题时优先用本地词典和模型。文字翻译不可用且已连接 AI 时会用所选服务翻译引文。原卷无文字时，需额外确认才发送框选的小图。

源码版的 `python setup.py` 自动安装这两类资源。已有 Python 环境也可单独运行 `python tools/install_reading_tools.py`。模型首次下载约 500 MB，安装后阅读工具不向第三方发送选中文字。

桌面阅读版从应用的只读资源目录加载翻译模型。源码版的阅读资源与知识库分开保存。macOS 为 `~/Library/Application Support/AI Xue`，Windows 为 `%LOCALAPPDATA%/AI Xue`，Linux 为 `$XDG_DATA_HOME/ai-xue`（默认 `~/.local/share/ai-xue`）。可统一设置 `AI_XUE_DATA_HOME`，或分别设置 `AI_XUE_TRANSLATION_MODELS` / `AI_XUE_SPEECH_MODELS`。安装器和服务必须使用同一组路径。模型下载进行 SHA-256 校验，保留模型许可证，不提交到 Git。

第三方项目、作者和许可证见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。机器翻译和语音对专业词、数字及混合文本仍有准确性限制。
