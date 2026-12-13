# AI 学

AI 学是面向大学课程的本地自学助手。对照原始课件和 AI 逐块学习，自己确认进度，最后把本次学过的内容整理成 Markdown 笔记。

![AI 学工作区示意。左侧查看原始课件，中间和 AI 对话，右侧确认学习进度。](docs/ai-xue-preview.png)

## 从这周的课开始

- **学习**　在本周日程或周表选课，导入时自动带入课程和教学周。在「继续学习」里可以找到上次停下的位置。也可以直接导入 PDF、PPTX、DOCX、Markdown 或 TXT，让 AI 辅助识别资料信息。
- **讲解与追问**　左边看原件，中间读总览和分块讲解、随时提问，右边看进度。点击「学会了，下一节」或「确认学会」才记录掌握。手机顶部可切换课件、讲解和进度。
- **复习**　结束学习后直接打开笔记。从最近笔记或课程目录找回原文，阅读时按需打开批注和 AI 对话，也可导出 Markdown、PDF 或 Word。PDF 导出需要 LibreOffice。旧版可运行 `python tools/install_note_export.py` 补装导出组件。
- **课程学习包**　在学习页标题旁点击下载图标，或在笔记的「更多工具」中选择「导出课程学习包」。Markdown 包含当前学习单元的大纲、已确认进度、完整笔记及课程标签匹配的备考内容，最大 8 MiB。
- **备考**　在分月列表或周表里选择一场考试，选择考试覆盖的笔记与原课件，补充通知、邮件、例题及试卷。集中展示基本信息、带来源的分数层级和复习重点，保存作答、反馈与针对练习。AI 整理结果核对后保存；考试信息修改统一在学习设置。支持 [备考 MCP](docs/preparation-mcp.md) 接入外部助手，共用材料和备考记录。
- **学习设置**　校历、课表、课程和考试信息分别展示。西浦学生可通过[连接西浦](#连接西浦)导入课表和课程。「添加」统一为「手动添加」「AI 导入」，AI 导入支持最多 10 份图片或文档，Module Handbook 使用同一入口；按上传顺序识别连续截图，核对后保存。「课堂分类」可为不同课堂类型选择模板，「讲解与笔记」分别编辑学习讲解和笔记整理的提示词。

## 在本机启动

准备 Git 和 Python 3.11–3.14（64 位）。Windows、macOS、Linux 使用相同的安装入口：

```sh
git clone https://github.com/zde2071-blip/ai-xue.git
cd ai-xue
python setup.py
python start.py
```

macOS/Linux 若命令为 `python3`，将上面的 `python` 替换为 `python3`。安装器创建独立环境、安装依赖并下载阅读资源和 Mermaid；下载需要联网，失败后可以重新运行。浏览器打开 `http://127.0.0.1:8767/`。安装和运行无需 Node.js。Office 原件预览需要另外安装 LibreOffice。

## 连接本机 Agent

先在终端安装并登录 Codex CLI 或 Claude Code，确保能运行 `codex` 或 `claude`。首次引导或「个人设置 → AI 服务」中点「验证并使用」。AI 学发送一条测试消息，成功后只保存 Agent 名称。断开连接不会退出 CLI 账号。

- 学习、追问、整理笔记、AI 导入和备考共用所选 CLI。每次请求使用独立临时目录，由 AI 学提供相关的对话上下文。AI 学不调用模型 HTTP 接口，也不读取旧版 API Key。CLI 仍可能通过网络调用模型并消耗账户额度。
- Codex CLI 支持文字与图片。学习时 Markdown/TXT 传原文，PDF 按页渲染为图片，Office 先用 LibreOffice 转换。按页关联时只渲染选定页面。单份文件最多 100 页，较大的课件建议拆分。Claude Code 当前仅支持文字，不会自动切换账户。
- 没有安装 CLI 时仍可浏览笔记、管理课表和体验离线示例。

## 连接西浦

「学习设置 → 校历 → 西浦校历」可以单独查看并导入 2026/27 两学期公开校历，无需登录。其他学年或学校仍可手动添加或导入文件。

1. 在电脑 Chrome 或 Edge 打开「学习设置 → 课表 → 连接西浦」，也可以从首次引导直接进入。首次使用下载校园助手并解压。在浏览器扩展管理页打开开发者模式，加载已解压的文件夹，刷新 AI 学。也可直接加载仓库中的 `extensions/ai-xue-campus`。
2. 选择学期，点「登录 e-Bridge」，在学校页面完成登录。若没有自动进入课表，请打开 My Timetable。扩展仅在此次连接的标签页中识别可见课表，十分钟后失效。AI 学不接收学校密码、Cookie 或整页内容。支持 localhost 和 127.0.0.1 的 8767、18767 端口。
3. 核对课程、时间和周次后确认导入。系统自动补齐缺少的西浦校历，从课表生成「课程」列表。再次导入会更新同一学期的 e-Bridge 来源，包含对该来源所做的编辑。手动添加和其他来源保留。未显示在课表中的课程不会自动出现。
4. 如果学校页面布局变化、周次不完整或识别有遗漏，可取消并使用「添加」导入文件。

## 数据保存在哪里

课件原件、笔记、旁注和学习日历保存在本机知识库中。已归档的校历、课表或考试文件可以从日历来源设置打开。建议一起备份 `知识库/`和 `.local/`。调用 AI 时，相关资料和问题会交给所选 Agent 处理。

课程解析和复习支持 Markdown 表格、任务列表、脚注、代码高亮、LaTeX 公式、图片、Obsidian 双链和提示框，以及 Mermaid 图。复制 Obsidian 笔记时，把引用的本地附件也放进 AI 学的知识库并保留相对路径。外链图片可点开查看。如果旧版本尚未安装 Mermaid，可运行 `python tools/install_markdown_diagrams.py` 补装。

## 开发与反馈

前端位于 `web/`，直接提供 HTML、CSS 和 JavaScript。后端从 `server.py` 启动，负责组装服务、初始化知识库和监听本机 HTTP 端口。主要模块按职责划分。

| 模块 | 职责 |
| --- | --- |
| `http_handler.py` | HTTP 路由、请求校验、文件和 JSON 响应 |
| `course_workflow.py` | 学习命令、进度确认、版本检查及兼容入口 |
| `course_import.py`、`course_dialogue.py`、`course_notes.py`、`course_demo.py` | 导入与大纲、讲解与追问、笔记、离线示例 |
| `study_discovery.py` | 课程学习包与有界文件读取 |
| `library_service.py` | 资料索引、上传、识别和归档元数据 |
| `material_extract.py`、`original_inputs.py` | 提取文本以及按模型能力发送原件或指定页 |
| `provider_settings.py`、`ai_services.py` | 本机 Agent 选择、测试及命令行调用 |
| `campus.py`、`xjtlu_calendar.py`、`extensions/ai-xue-campus` | 西浦公开校历、课表识别和确认导入 |
| `academic_import.py`、`academic_rows.py`、`academic_attachments.py`、`calendar_store.py` | 校历、课表和考核资料的识别、确认与保存 |
| `preparation.py`、`exam_practice.py` | 备考工作区、试卷、作答与评分 |
| `storage_core.py` | 原子写入、摘要、标识符校验和通用错误 |

仅开发和测试时可创建虚拟环境并安装 `requirements.txt`，无需下载语音和翻译模型。下面的命令在仓库根目录执行，前端测试使用 Node.js 22，真实 Office 转换测试需要 LibreOffice。

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m unittest discover -s tests -v
node --check web/app.js
node --test tests/*.cjs
```

在 Windows PowerShell 中用 `.venv\Scripts\Activate.ps1` 激活环境。单独运行 HTTP 端到端测试可用 `python -m unittest discover -s tests -p test_http_e2e.py -v`。测试在临时知识库和随机本机端口上启动真实处理器，以固定响应替代外部模型，无需 API Key。

遇到问题可以在 [Issues](https://github.com/zde2071-blip/ai-xue/issues) 说明复现步骤、操作系统和浏览器。提交截图或样例前请移除私人课件、日历订阅链接和凭据。


## 发音与划词翻译

发音使用 [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) 中英文模型和 [sherpa-onnx 2.0.1](https://github.com/k2-fsa/sherpa-onnx)，在 CPU 上生成音频；浏览器只负责播放。英文声音 af_heart，中文 zf_xiaobei。没有调用 macOS `say`，也不依赖用户电脑上的系统声音。

单词及已收录短语查询 [ECDICT](https://github.com/skywind3000/ECDICT)；其余中英短句使用 Argos 发布的 OPUS-MT 模型，通过 CTranslate2 和 SentencePiece 推理。翻译结果下方显示实际来源。不调用通用 LLM，不需要 AI Key。

`python setup.py` 自动安装这两类资源。已有 Python 环境也可单独运行 `python tools/install_reading_tools.py`。模型首次下载约 500 MB，安装后阅读工具不向第三方发送选中文字。若部署到服务器，选中文字由浏览器发送到自己的服务器进行处理。

资源与用户知识库分开保存：macOS 为 `~/Library/Application Support/AI Xue`，Windows 为 `%LOCALAPPDATA%/AI Xue`，Linux 为 `$XDG_DATA_HOME/ai-xue`（默认 `~/.local/share/ai-xue`）。可统一设置 `AI_XUE_DATA_HOME`，或分别设置 `AI_XUE_TRANSLATION_MODELS` / `AI_XUE_SPEECH_MODELS`。安装器和服务必须使用同一组路径。模型下载进行 SHA-256 校验，保留模型许可证，不提交到 Git。

第三方项目、作者和许可证见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。机器翻译和语音对专业词、数字及混合文本仍有准确性限制。

## 部署范围

阅读服务在后端运行，接口不依赖 macOS，可用于后续网站部署。当前应用仍是单用户版本，默认只监听本机；尚未实现公共网站所需的用户数据隔离和访问控制，不能把现有知识库直接公开为多人网站。本次未发布公网服务。跨平台安装入口已加入，Windows/Linux 整机运行仍需对应系统验证。
