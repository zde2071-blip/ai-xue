# AI 学 · 核心底线规则

> 本表只记录**不可违背的数据安全、业务逻辑与核心体验底线**，不再锁死具体的页面排版或按钮位置（界面细节按公共开发库 `interface.md` 自由迭代）。核心产品方向见 [产品定义](product-definition.md)。

| 领域 | 不可违背的底线规则 | 核心回归 |
| --- | --- | --- |
| 用户数据与外部修改 | `知识库/` 绝不删除、重置或覆盖；原件不被改写；保留未保存草稿，检测外部更新，保存前核对内容版本（冲突返回 409） | `tests/test_app_version_conflict.cjs`、`tests/test_file_operations_recovery.py`、`tests/test_http_e2e.py` |
| 凭证与隐私边界 | API Key 只存内存，不写入代码、配置、日志或测试快照；未授权不读私人邮箱、不自动向 AI 发送原卷或扫描件 | `tests/test_agent_selection.py`、`tests/test_workflow.py` |
| 考核项目、任务与安排 | 独立交付的各次作业或测验分别记录，不把项目总占比复制或均摊到每次。同一任务的多个步骤各自排期，沿用同一个任务 ID、复习进度和答卷。改期只核对相应安排，单次漏读不删除其他步骤 | `tests/test_exam_arrangements.py`、`tests/test_desktop_exam.cjs` |
| 考试信息 | 固定时段与截止提交各有需要的信息，线上与线下地点独立选择。考试大纲依次显示题型与题量、考试范围、考试规则。没有依据的字段留空。老师提醒仅展示本课程相关的 Learning Mall 公告，保留中文全文和原文 | `tests/test_desktop_exam.cjs`、`tests/test_school_pipeline.py` |
| 提取与校验 | 先分清值变化和结构变化。值变化时保留原意，不能用关键词清单决定什么规则有效。证据、时间合法性、归属、版本与覆盖授权由程序核验。资料冲突或缺失时保留原值、提示核对，不猜测 | `tests/test_exam_arrangements.py`、`tests/test_school_pipeline.py` |
| 场次与补考 | 同一场考试跨来源只显示一次，保留手动核对的信息、老师提醒和学习记录。不同轮次、不同场次分开。首页的「显示补考」默认关闭，在本机记住选择。日历、列表和计数同步筛选，学校同步仍保留全部轮次。 | `tests/test_exam_identity.py`、`tests/test_school_pipeline.py`、`tests/test_desktop_exam.cjs` |
| 学校登录 | 优先复用学校会话，过期后允许用户选择在本机保存并自动填充。登录确认和验证码留给本人。登录成功与后续资料读取分开判断。密码不进入主界面、后端、日志或 AI。临时会话不读写密码，清除登录保留已导入的学习资料。 | `desktop/tests/test_macos.py`、`tests/test_school_reader.cjs`、`tests/test_school_bridge.cjs` |
| 学校同步（西浦标杆） | 桌面端共用一次 SSO 会话贯通 e-Bridge、Learning Mall、ETD 与课程手册。字段变更先预览再合入，保护手动修改。同一次安排的时间冲突列出各来源且不预选。公告可关联多项考核。按学校目录同步课件供学生自选 | `tests/test_school_bridge.cjs`、`tests/test_school_materials.py`、`tests/test_exam_evidence.py` |
| 学校试卷 | ETD 仅对本人授权的相同协议自动确认。补充代码限该课检索，查询失败和零结果分开。Learning Mall 按整门课目录识别卷与答案，保留手动纠正，平台 Quiz 仅提供校方入口。分类不上传试卷原件，不推断正式考核 | `tests/test_school_reader.cjs`、`tests/test_school_papers.py`、`tests/test_school_pipeline.py` |
| 培养方案与旧课号 | 按学校标记的当前学年向前取三个学年，下载和比对前都按学年筛选，缺年不补更早版本。只从专业课程表的课程代码列取证，排除先修课与当前并列开课。AI 只接收结构化课程条目，必须引用真实历史行。候选须由学生确认才可补充本课的 ETD 检索，不改选课、考核或学分归属。专业、方案或 AI 读取失败时保留已有检索代码，其他同步继续 | `tests/test_programme_history.py`、`tests/test_school_reader.cjs`、`desktop/tests/MacTest.swift` |
| AI 服务设置 | 仅检测云端 AI 服务，首次添加或用户主动重新检测时探测。重开设置沿用已配置的选择。添加服务不改变现有默认和分配，API Key 只在进程内存中使用 | `tests/test_desktop_exam.cjs`、`tests/test_agent_selection.py` |
| 学习掌控感 | 默认进入学习对话，按学生明确要求生成阶段笔记。单份课件先总览再逐块讲解与追问；打开讲解、追问或查看解析不自动推进进度，进度由学生逐块确认；学完整份再生成一篇 Markdown 笔记，原始问答作为旁注单独保存；讲法与笔记模板入口归属「学习」页就地管理，学习目录不堆多余筛选漏斗 | `tests/test_units.py`、`tests/test_conversation.py`、`tests/test_learning_templates.py` |
| 课件预览与自建试卷 | 保留学校目录和活动标题。预览不推进学习，也不发原件给 AI。学校试卷随同步出现，只有自建卷需要组卷。拟方案可参考本场考试信息、老师提醒、目录和个人标记，不发送原件正文，生成前核对来源与考试范围。原题可追溯，错题和存疑题原样重组可在本机完成 | `tests/test_school_pipeline.py`、`tests/test_practice_builder.py`、`desktop/tests/frontend_regression.py` |
| 学习资料与个人疑问 | 各入口在本场范围内按语义选材，学校来源转换留在导入层。真题反映考法，不能替代本次明确规定。按学生要求记录重点，区分疑问和普通追问。标记不写入 Markdown，可更正和消除。重做中的试卷、关联复盘、引用它们的汇编与学习记录暂不提供给模型或阅读页 | `tests/test_study_chat.py`、`tests/test_study_marks.py`、`tests/test_practice_builder.py` |
| 闭卷练习与错题复盘 | 作答时隐藏解析与解题 AI，仅开放本地语境翻译与圈选存疑；计时由服务端持久化、超时自动结算；交卷后逐题核对，区分看懂/提示做对/独立做对；复盘笔记围绕同份练习持续更新且保留人工修改，重做不覆盖已交答卷 | `tests/test_paper_store.py`、`tests/test_original_paper.py`、`tests/test_practice_builder.py` |
| 完成度记账 | 课程复习与练习复盘各占 50%（可调整为无需练习）；已学过跨考试共享，本场复习与复盘单独记账；空交卷不计入进度，重复做同一题不重复增加分子 | `tests/test_exam_workspace.py` |
| 外部助手（MCP） | 保留原有本机备考 MCP 工具名和版本约束；桌面模式先核对服务身份，考试信息中省略座位、区域、入口 | `tests/test_preparation_mcp.py`、`desktop/tests/backend_smoke.py` |
