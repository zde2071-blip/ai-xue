# AI 学 · 核心底线规则

> 本表只记录**不可违背的数据安全、业务逻辑与核心体验底线**，不再锁死具体的页面排版或按钮位置（界面细节按公共开发库 `interface.md` 自由迭代）。核心产品方向见 [产品定义](product-definition.md)。

| 领域 | 不可违背的底线规则 | 核心回归 |
| --- | --- | --- |
| 用户数据与外部修改 | `知识库/` 绝不删除、重置或覆盖；原件不被改写；保留未保存草稿，检测外部更新，保存前核对内容版本（冲突返回 409） | `tests/test_app_version_conflict.cjs`、`tests/test_file_operations_recovery.py`、`tests/test_http_e2e.py` |
| 凭证与隐私边界 | API Key 只存内存，不写入代码、配置、日志或测试快照；未授权不读私人邮箱、不自动向 AI 发送原卷或扫描件 | `tests/test_agent_selection.py`、`tests/test_workflow.py` |
| 首页与考试信息 | 首页采用极简一行头 + 左右双栏（左日历、右常驻考试信息栏）；考试详情分「时间地点 / 考纲要求 / 老师提醒」，时间与地点分块展示，老师提醒置顶突出 | `tests/test_desktop_exam.cjs`、`tests/test_exam_store.py` |
| 学校同步（西浦标杆） | 桌面端共用一次 SSO 会话贯通 e-Bridge、Learning Mall、ETD 与课程手册；字段变更先预览再合入，手动修改受保护；日期冲突双源并排不预选；自动提炼老师提醒（`teacher_tips`）、全量拉取课件供用户自选、自动识别 Learning Mall 样卷归入「练习」 | `tests/test_school_bridge.cjs`、`tests/test_school_reader.cjs`、`tests/test_school_materials.py`、`tests/test_exam_evidence.py` |
| AI 服务设置 | 只检测云端 AI 服务（Codex / Claude Code / Copilot 等），不检测本地模型（Ollama）；连接一次即记住，打开设置不自动重检，仅首次未配置或用户主动点击「重新检测」时才探测 | `tests/test_desktop_exam.cjs`、`tests/test_agent_selection.py` |
| 学习掌控感 | 首次先总览再逐块讲解与追问；打开讲解、追问或查看解析不自动推进进度，进度由学生逐块确认；学完整份再生成一篇 Markdown 笔记，原始问答作为旁注单独保存；讲法与笔记模板入口归属「学习」页就地管理，学习目录不堆多余筛选漏斗 | `tests/test_units.py`、`tests/test_conversation.py`、`tests/test_learning_templates.py` |
| 闭卷练习与错题复盘 | 作答时隐藏解析与解题 AI，仅开放本地语境翻译与圈选存疑；计时由服务端持久化、超时自动结算；交卷后逐题核对，区分看懂/提示做对/独立做对；复盘笔记围绕同份练习持续更新且保留人工修改，重做不覆盖已交答卷 | `tests/test_paper_store.py`、`tests/test_original_paper.py`、`tests/test_practice_builder.py` |
| 完成度记账 | 课程复习与练习复盘各占 50%（可调整为无需练习）；已学过跨考试共享，本场复习与复盘单独记账；空交卷不计入进度，重复做同一题不重复增加分子 | `tests/test_exam_workspace.py` |
| 外部助手（MCP） | 保留原有本机备考 MCP 工具名和版本约束；桌面模式先核对服务身份，考试信息中省略座位、区域、入口 | `tests/test_preparation_mcp.py`、`desktop/tests/backend_smoke.py` |
