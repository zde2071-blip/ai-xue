# AI 学桌面客户端

主窗口只加载随包启动的本机服务。学校窗口独立于学习窗口，使用单独的浏览器存储。学校页面无权调用主窗口的本机桥。校内数据按站点白名单读取，预览并确认后再合入。退出时关闭后端和窗口，后端还监视父进程管道。

`desktop/resources.py` 列出可分发文件。构建只复制运行必需的模块、前端入口引用的文件、阅读预览、第三方许可与公共学校目录。`desktop/build/` 存放中间产物、缓存、安装包与本机验收文件，已从 Git 忽略。测试窗口单独编译，正式包不包含测试站点。`verify_packages.py` 会对照当前源码检查两端网页、公共学校目录、许可文件和校方采集脚本。要随包提供 Mermaid 图表，可在构建前运行 `python3 tools/install_markdown_diagrams.py`。打包会核对脚本摘要，拒绝本机未经验证的副本。

## 阅读版与精简版

下面的命令构建阅读版。`--reading` 会核对两份 Argos 模型、ECDICT 词典源文件和许可的 SHA-256，从公开原件生成独立的只读资源。构建缓存位于 `desktop/build/deps/reading/`，只放 `translate-en_zh-1_9.argosmodel`、`translate-zh_en-1_9.argosmodel`、`ecdict.csv` 和 `LICENSE`。用户目录中的翻译数据库不参与打包。去掉 `--reading` 可构建精简版。Mac 打包后使用系统中英文语音。Windows 只调用浏览器明确标记为本机可用的语音。

## macOS

在 macOS 14 或更新版本上安装 Xcode 命令行工具，使用原生架构 CPython 3.14 和一个全新虚拟环境。在仓库根目录执行以下命令。

```sh
python3.14 -m venv desktop/build/venv
source desktop/build/venv/bin/activate
python -m pip install -r desktop/requirements.txt -r desktop/reading-requirements.txt pyinstaller==6.22.3
python -m pip check
python desktop/macos/build.py --reading
python desktop/macos/build.py --test --reuse-service
python desktop/tests/test_macos.py
python desktop/tests/verify_packages.py --mac
```

- Swift + WKWebView 使用当前构建机的 CPU 架构。`AI 学.app` 内置 Python 服务。打包脚本生成只读磁盘映像、校验架构、签名与映像完整性。默认本机 ad hoc 开发包没有同团队签名，加载 Sparkle 的主程序使用开发签名，未启用强化运行时。公开分发需要通过 `--identity` 指定 Developer ID Application 身份并启用强化运行时，再完成 Apple 公证。
- `--test` 只建立不抢焦点的测试客户端。`--reuse-service` 复用上一次冻结的服务与网页，改动 Python 或网页后需先重新冻结。
- 原生用例在三个临时回环站点模拟学校流程，包括一次模拟认证、考试子菜单、课程手册日期冲突、分页题录、跳过、取消、清除、课件归档、重开答卷、复盘定位与整卷二刷。单独的离线 CLI 测试进程负责验证流式追问、选页、拖入附件、主动确认与笔记归档，不访问个人账号。映像验证会只读挂载，直接从包内运行两次服务，核对互斥锁、HTTP、静态文件、备考 MCP、PDF、草稿恢复、交卷和退出。

Mac 默认复用学校会话。会话过期后，在西浦登录窗口上方输入一次账号和密码，点「填入并记住」，再到学校页面完成登录。直接填在学校网页里的密码不会被回读。看到已登录的个人入口后才写入本机钥匙串。下次打开同一登录页会自动填入，可用「更新密码」更换。临时会话和后台下载不访问已存密码。「清除登录」同时清除学校会话和本机已存密码。

原生测试用随机独立的测试配置启动两次，检查取消、登录成功后保存、重启自动填充、第二个站点再次验证、改密和清除。测试账号只访问回环站点。

在测试命令前加 `AI_XUE_TEST_CAPTURE=1` 会把 5 张主窗口截图存入 `desktop/build/qa/`，覆盖记住登录态、启动超时、手动关窗、网络错误和差异预览。截图仅来自本机临时资料，拍摄时学校子窗口已关闭。测试检查独立子窗口是否显示，在后台运行时禁用抢焦点和鼠标交互。验证脚本还逐项比对本地应用和映像内的文件与符号链接。

### 从旧版恢复

如同时保留了两个版本，可先用旧版服务生成一份带附件、已交答卷和第二轮草稿的临时资料，再由新版读取。下面的例子使用并排保存的 2.1.0 和 2.2.0。请将路径指向各自服务的实际位置。不要将个人知识库作为测试目录。

```sh
python desktop/tests/backend_smoke.py \
  --upgrade-from "$PWD/desktop/build/2.1.0/AI 学.app/Contents/Resources/service/ai-xue-service" \
  "$PWD/desktop/build/2.2.0/AI 学.app/Contents/Resources/service/ai-xue-service"
```

程序核对打开前后的文件摘要、题号、答案和存疑标记，交卷后逐项核对旧答卷，并验证两轮复盘归入同一篇笔记。两次服务只在临时目录内读写学习资料。

### 可选的独立体验版

运行 `python desktop/macos/build.py --sample --reuse-service` 生成 `AI 学体验.app`。只复用刚刚构建的正式版服务，另由 `desktop/tests/preview.py --make-sample` 在全新目录中生成合成资料。体验版使用独立的应用标识和资料目录，不注册学校桥，不预选任何 AI。第二次打开保留首次操作。正式版和 DMG 不含示例。

以下命令在临时目录中连续两次运行无窗口体验测试，验证首次生成、课程笔记复习、混合题组、重启保留进度和复盘原题跳转。阅读版还会实测选词翻译、恢复带译文的答题草稿和笔记短句翻译。

```sh
python desktop/macos/build.py --test --sample --reuse-service
sample_test=$(mktemp -d)
AI_XUE_DATA_HOME="$sample_test/example" desktop/build/SampleTest.app/Contents/MacOS/Study
AI_XUE_DATA_HOME="$sample_test/example" AIXUE_RESUME_SAMPLE=1 desktop/build/SampleTest.app/Contents/MacOS/Study
```

## Windows x64

构建需 Python、pip、curl、.NET SDK（Roslyn）、NSIS 3 和可选的 7-Zip。运行需 .NET Framework 4.8 和 WebView2 Runtime。启动器使用 WinForms 与 WebView2，学校会话默认使用独立持久 Profile，由 WebView2 提示是否保存密码。关闭「保持登录」后清除该配置中的登录数据，改用 InPrivate。Job Object 和父进程管道负责清理服务。

```sh
python -m pip install -r desktop/requirements.txt
python desktop/windows/build.py --reading
python desktop/tests/verify_packages.py --windows 7z
```

- 支持在 macOS 上交叉编译。脚本调用 `dotnet` 和 `makensis`，校验 .NET 引用程序集、WebView2、嵌入式 Python 和 Windows wheel 的哈希。`--shell-only` 只编译宿主。`--offline` 限制 pip 使用 `desktop/build/deps/win-wheels`，阅读包使用 `desktop/build/deps/reading`。其余归档仍须预先缓存到 `desktop/build/deps` 才能完全离线。
- 生成 `AI-Xue-版本-Windows-x64.exe` 和 `windows-x64/`。验证脚本会测试并解包 NSIS，逐文件比较解包内容与暂存目录，排除个人数据和测试程序。交叉构建不验证 Windows 上的实际窗口、安装和卸载行为。
- 在 Windows 源码目录可用下列 PowerShell 命令隔离验证内置 Python，再运行安装程序验证界面与卸载。检查已有用户资料安全时使用专门的本地测试用户。

```powershell
$bundle = (Resolve-Path 'desktop/build/windows-x64').Path
python desktop/tests/backend_smoke.py "$bundle/runtime/python.exe" -B "$bundle/app/desktop/backend.py"
```

## 发布桌面更新

从 2.2.1 起，主窗口内容区至少为 1160 × 720 个逻辑像素，屏幕可用区域不足时以可用区域为限。软件启动后检查新版，持续运行时每 12 小时检查一次。普通网页、体验版和学校登录窗口没有安装权限。左下角卡片支持下载、收起、稍后提醒和重启安装。收起后从状态栏再次打开。手动检查入口在设置页右上角，Mac 也可用应用菜单。

1. 在 `desktop/resources.py` 提升三段数字版本号。按上文重新构建需要支持的平台。正式 Mac 包需使用开发者身份，完成公证与装订后再签更新。Windows 沿用每用户 NSIS 安装包，若使用 Authenticode，先签安装包。沿用相同的阅读版配置。
2. 运行两端包验收。Mac 另运行 `python desktop/tests/test_updates.py`，用临时密钥、独立 WebKit 和本地回环服务验证正常重启、取消后再重启、清单和安装包签名错误。不会读写学生资料。
3. 在持有更新密钥的 Mac 运行以下命令。把本次的各平台包放入同一个命令。脚本只在本机生成发布目录，若目录已存在则停止，避免替换已签名文件。

```sh
python3 desktop/updates.py --summary "老师提醒支持 AI 翻译和左右分栏。" \
  desktop/build/AI-Xue-2.2.1-macOS-arm64.dmg \
  desktop/build/AI-Xue-2.2.1-Windows-x64.exe
```

4. 核对 `desktop/build/releases/v2.2.1/` 内的文件。在 [GitHub Releases](https://github.com/zde2071-blip/ai-xue/releases) 用对应版本标签（例如 `v2.2.1`）建草稿，上传目录里的安装包和更新清单，保留原文件名。每个受支持平台都需有清单。若某个平台本次未升级，要一并带上它上一版已签名的清单，并保留对应旧版本的安装包链接。核对后发布为 Latest 正式版本。不要覆盖旧版本安装包。
5. 在上一版客户端手动检查，确认版本号和摘要，完成一次下载、重启并核对学习资料。2.2.0 及以前的安装包需要先手动升级一次。

Mac 使用 [Sparkle](https://sparkle-project.org/documentation/) 校验按架构区分的更新清单和归档。Windows 用 Bouncy Castle 校验清单的 Ed25519 签名，下载后和启动安装程序前分别核对文件长度及 SHA-256。公钥和发布地址集中在 `desktop/updates.py`。私钥由 Sparkle 存在 macOS 钥匙串的 `local.ai-xue.desktop` 账户中，须单独安全备份。密钥不可随包、随源码或随发布附件分发。首次准备更新前查看 [Sparkle 发布文档](https://sparkle-project.org/documentation/publishing/)。

## 复现桌面图册

先完成上面的 macOS 构建和测试程序编译，保持在项目根目录。将 `BROWSER_BIN` 设为本机独立的 `agent-browser` 启动器。浏览器检查使用两个独立的无窗口会话，分别以 1280×800 和 1440×900 运行，另可用 1060×650、768×1024、390×844 复核紧凑布局，退出时关闭。每轮启动独立的临时资料与本机服务。测试进程模拟 Codex CLI 协议，不调用个人账号。会检查断开后配置多套卷、返回表单、重连后确认生成、两份课堂资料各自成卷，以及草稿和答卷的恢复。

```sh
AI_XUE_TEST_CAPTURE=1 python desktop/tests/test_macos.py
export AI_XUE_TRANSLATION_MODELS="$PWD/desktop/build/mac-service/_internal/data/translation-models"
python desktop/tests/preview.py --width 1060
python desktop/tests/preview.py
python desktop/tests/preview.py --width 768
python desktop/tests/preview.py --width 390
python desktop/tests/gallery.py
```

`desktop/build/AI-Xue-preview.html` 内嵌所有 PNG，可以离线打开。点场景切换画面，点窗口尺寸在同一场景对比，左右方向键翻页，点原图查看全尺寸。Mac 原生测试截图保留原始窗口尺寸。校方页面、账号、真实考场和个人资料均不进入图册。

## 运行边界

- 正式应用使用操作系统中的个人数据目录，不继承源码服务的路径变量。运行位置、备份和恢复见[本机说明](../docs/deployment.md)。
- 桌面包不附带 CLI、模型账号、Office 转换器或 Kokoro 语音模型。阅读版的英汉词典与双向翻译可离线使用。校方 SSO 与访问权限由学校管理。不能把合成站点的结果当作当前账号已获授权或校方页面保持不变的证据。
- `python desktop/tests/backend_smoke.py` 可单独在源码下运行，使用临时目录、动态端口、合成 PDF 和两页 PPTX。Mac 电脑安装 LibreOffice 时还会核对转换后的第二页。
