# AI 学 · 开发与验收

先从[产品定义](product-definition.md)与[产品决定](decisions.md)选择真实路径。`web/index.html` 加载无构建的桌面前端，`web/desktop.js` 负责页面和路径，`web/app.js` 保留课程、笔记与共享交互。`server.py` 组装服务，`http_handler.py` 处理本机 HTTP。

| 开发位置 | 优先核对 |
| --- | --- |
| 日历、倒计时和考试 | `exam_store.py`、`exam_arrangements.py`、`exam_progress.py`、`web/exam-calendar.js`、`web/exam-editor.js`、`web/calendar-scroll.js`、`tests/test_exam_arrangements.py`、`tests/test_desktop_exam.cjs`、`tests/test_exam_workspace.py`、`tests/test_exam_store.py` |
| 底部状态与独立设置 | `web/desktop.js`、`web/desktop-settings.js`、`web/learning-templates.js`、`learning_templates.py`、`tests/test_learning_templates.py` |
| 学校发现、登录与增量合入 | `web/school.js`、`web/school-bridge.js`、`tests/test_school_bridge.cjs`、`school_directory.py`、`school_discovery.py`、`school_sync.py`、`exam_evidence.py`、`web/exam-evidence.js`、`tests/test_exam_evidence.py`、`desktop/shared/school-reader.js`、`desktop/tests/test_macos.py` |
| 学校更新预览、暂缓确认与单独重试 | `web/school-review.js`、`web/school-review.css`、`backend/school_review.py`、`backend/school_assessments.py`、`backend/school_intake.py`、`backend/school_etd.py`、`tests/test_school_review.py`、`tests/test_school_bridge.cjs` |
| 历年培养方案、课号比对与补查真题 | `desktop/shared/school-reader.js`、`programme_tables.py`、`school_programme.py`、`school_etd.py`、`web/school-papers.js`、`tests/test_programme_history.py`、`tests/test_school_reader.cjs` |
| 本机 Agent、线程、附件和流式回包 | `provider_settings.py`、`ai_services.py`、`local_model.py`、`tests/test_agent_selection.py`、`agent_stream.py`、`chat_input.py`、`web/agent-chat.js`、`tests/test_agent_stream.py` |
| 学习对话、共同资料与页边标记 | `study_context.py`、`study_chat.py`、`study_marks.py`、`practice_availability.py`、`web/study-chat.js`、`web/note-questions.js`、`tests/test_study_chat.py`、`tests/test_study_marks.py` |
| 目录、原件与逐块学习 | `web/study-desk.js`、`web/exam-files.js`、`web/classified-navigation.js`、`web/unit-workspace.js`、`web/source-viewer.js`、`course_dialogue.py`、`course_notes.py` |
| 阅读、标记和外部修改 | `web/review-focus.js`、`web/reading-marks.js`、`web/pane-resize.js`、`markdown_files.py`、`tests/test_app_version_conflict.cjs` |
| 真题、重做和复盘 | `exam_practice.py`、`paper_store.py`、`web/exam-room.js`、`web/exam-library.js`、`web/paper-directory.js`、`web/exam-attempt.js`、`web/exam-review.js`、`tests/test_paper_store.py` |
| 仿真、标注、复盘与目录 | `practice_planner.py`、`practice_builder.py`、`web/paper-composer.js`、`web/course-picker.js`、`practice_paper.py`、`practice_tools.py`、`exam_language.py`、`exam_notebook.py`、`web/practice-answer.js`、`web/paper-ink.js`、`web/exam-notebook.js`、`tests/test_practice_builder.py`、`tests/test_original_paper.py`、`tests/test_exam_workspace.py` |
| 旧版备考数据和外部助手 | `preparation.py`、`tools/preparation_mcp.py`、`tests/test_preparation_mcp.py` |
| 桌面布局、跨模块交互和打包 | `web/compact.css`、`tests/test_desktop_exam.cjs`、[桌面构建与测试](../desktop/README.md) |

## 默认检查

装好 requirements.txt 与 Node.js 22 后，在项目根目录运行 `python3 tools/verify.py`。脚本自动隔离资料和配置，验证隐私与访问边界、手动修改和草稿保护、导入和恢复，以及笔记保存和交卷重开。推送前和云端使用同一入口。

按改动另选上表的场景。界面检查真实交互，避免固定颜色、布局和图标。读取学校资料时用脱敏样例核对用户看到的老师、邮箱、考核及依据。只有相关改动才需要 Office 转换、完整浏览器流程或桌面打包。

## 按需运行全部检查

使用 Python 3.11–3.14 的独立虚拟环境、Node.js 22 或更高版本。真实 Office 测试需安装 LibreOffice。以下命令在项目根目录的同一个终端运行。先设置全新的临时资料和配置，服务与测试不接触个人文件。

```sh
set -e
work=$(mktemp -d)
export STUDY_VAULT="$work/vault" STUDY_CONFIG_DIR="$work/config"
python3 -m pip install -r requirements.txt
python3 -m pip check
python3 -m unittest discover -s tests -v
for f in web/*.js; do node --check "$f"; done
for f in web/legacy/*.js desktop/shared/*.js; do node --check "$f"; done
for f in tests/test_*.cjs; do node "$f"; done
python3 desktop/tests/backend_smoke.py
```

`web/legacy/` 只供旧学期数据与界面行为回归，正式入口和安装包不加载这些文件。

检查 HTTP 时可在同一终端以 `PORT=18967 python3 server.py` 启动隔离预览，先确认端口空闲。现有的个人后台服务与资料目录保持原样。自动化流程见[仓库检查](../.github/workflows/ci.yml)。

浏览器与原生截图复现见[桌面图册](../desktop/README.md#复现桌面图册)。只对合成站点和临时数据运行截图脚本。

设置 `BROWSER_BIN` 指向独立的无窗口 agent-browser 启动器后，运行 `python3 desktop/tests/frontend_regression.py`。这组[前端回归测试](../desktop/tests/frontend_regression.py)为每个用例创建临时资料和独立浏览器会话，检查保存期间继续输入、迟到的响应、双窗口重做与笔记冲突、窄屏目录和日历位置。计时用例会等待一分钟自然交卷。单独复测某项可在命令后加用例名，例如 `Frontend.test_table`。

## 真实用例

1. 在 1060×650、1280×800、1440×900 切换四周、日、周、月、年。每个视图的「‹ 今天 ›」必须相邻且顺序一致。四周、月视图用真实滚轮双向跨月，停在半行进入考试后返回，再从桌面切到窄屏并切回。检查今天、过去、待定、考试期、同日多场和跨年。仅考前 1、3、7 天出现三种不同色块，同一日历格只出现一次。每场仅一条总进度。点考试进入学习。工作区顶部仅有「学习、练习、笔记」。分别从课件、答题、复盘和笔记点考试名，核对详情顶部的时间与地点，用点击和方向键切换「考试大纲」「老师提醒」。再从项目的答辩日期打开同一份详情，切换到交报告，核对地点、截止时间、来源和编辑返回位置。展开长通知后检查滚动、取消编辑及导入返回的位置。关闭详情后检查原页面地址、原件、题号、未发问题和复习标记。用 390×844、768×1024 核对收起目录、选卷和继续答题。
2. 从未选校、已选校、普通浏览器和桌面无回执检查更新。用三个回环站点模拟一次登录、考试子菜单、课程手册、通知与多页题录。核对第 2 页的旧年份，部分结果不清空已保存记录。手册日期和总表冲突时核对两条证据。验证多次测验合计占比、单个项目分步提交、仅一个步骤改期、漏读时保留其他步骤和公告、固定时段在线考试和截止交纸质作业。测试取消、断网、重试、手动字段保护、重新检查去重。粘贴老师邮件，拒绝无原文的 AI 建议。
3. 用学校活动名和下载文件名不同的原件，检查 Week、Lecture、Tutorial 和文件夹子层级。选中后直接滚动原件，确认右上角操作位置不变，预览不触发 AI。用目录名搜索，清空后恢复折叠状态。核对旧资料的考试范围和学生的手动选择。旧分段笔记应可读且不会误计完整复习。拖放原件，切换讲法并重开。确认一块后中途退出，不能提前结课。再次学习后确认其余块，只生成一篇笔记。学过状态共享，阅读、批量已复习与撤销仅更新当前考试。
4. 重开长笔记，检查原件收起、阅读位置、划线和完整左右追问。用同一设置入口压缩、展开、编辑和恢复。在复盘笔记中输入未保存的内容，变更左侧层级、搜索和清空，确认右侧编辑器与草稿不变。新建文件夹，让 AI 汇编词汇或改名。预览后外部修改正文，确认拒绝使用旧预览且保留原文件。打开复盘笔记跳回指定轮次和题号。
5. 核对「学校试卷」的真题、样卷、在线入口及仅有题录的情况。只在「自建试卷」新建。跨周选择 Tutorial，验证搜索和预览不改变勾选，拟方案仅提供目录，确认生成才提供原件。切到已有卷再返回，继续修改草稿。验收本机错题和存疑题筛选、同名卷及本地答题卡、移出再恢复和交卷记录。断开测试 AI 后选好参考卷、题型和套数。进入设置，分别测试直接返回和连接后返回，保留选择且不自动出题。批量出卷时核对第二套结果和去重。用 3 道样题模拟 15 道选择题加 1 篇作文，检查真题原样复制被拒、题型分配、课堂原题的来源与身份、无样题时的依据提示。单选笔记时不要带入未勾选的习题，原卷文件按选择发送，重做中的原卷不作参考。分段建立原卷答题卡，测试整套、按题、不限时、计时、错题重练。作答时检查选择、文本、代码、表格、公式与附图。标记、框选原卷后重载，核对原题号、答题内容、标记和截止时间。
6. 交卷、到期与重复交卷分别核对快照。按原题顺序复盘，核对翻译、存疑、错因、定位、手动自评。完成复盘后再核对知识和练习各半的总进度。重复一道题不重复增加分子，空交卷不算完成，未知题量按整套，手动调整可恢复自动。阅读版要在未连接 AI 时验证真词典、双向句译、选区翻译随草稿恢复和音频生成。用编程题和金融题中的 `return` 核对不同词义，确认解答和评分信息没有进入翻译。对比提示后答对和独立做对。重做中从「笔记」恢复答题，不能提前看见同卷答案。再次复盘保留原答卷及学生手动修改的复盘内容。
7. 检查控制台与 HTTP 错误。预期版本冲突返回 409。桌面版另做双次启动、下载、学校临时会话与清除、关闭子进程、安装包内容核验。区分协议模拟、真实 CLI、学校实际账号和 Windows 真机结果。

## 直接预览当前代码

运行 `python3 -I -B desktop/tests/preview.py --live`，使用显示的本机地址。服务使用随机端口、临时资料和模拟账号，网页改动刷新即生效。改后端需重启这个预览服务。Ctrl+C 退出，临时内容不写回知识库。浏览器预览不覆盖原生窗口、系统钥匙串、学校登录或更新流程。

本机可用 `python3 ~/.codex/skills/software-development/scripts/task.py preview` 一次生成预览图并关闭模拟服务。预览使用本机的 AI 学 Python 环境和 TimeMate 已安装的无窗口浏览器依赖。两份工作树不会共享模拟数据。
