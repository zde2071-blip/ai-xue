# 学记一体 · 已确认的决定

| 场景 | 应有结果 | 回归依据 |
| --- | --- | --- |
| 连接 AI | 统一选本机 Agent CLI，先测试再保存。资料按当前学习范围传入，不自动切换服务 | [Agent](../tests/test_workspace_ai.py) |
| 登录西浦 | 校历使用公开数据。扩展只传结构化课表。课程从课表生成，核对后保存。重复导入仅替换同学期同一来源 | [学校导入](../tests/test_campus.py)、[课表解析](../tests/test_campus.cjs)、[引导](../tests/test_onboarding_flow.cjs) |
| 学习首页 | 日期选课与继续学习并列。手机缩短日程，允许展开整周。课件、讲解、进度分开切换 | [学习首页](../tests/test_learning_home.cjs)、[小屏切换](../tests/test_learning_flow.cjs) |
| 从学习转到复习 | 保存后打开正文并同步目录，再次进入可恢复上次阅读位置。学习块标题只显示一次 | [目录](../tests/test_classified_navigation.cjs)、[笔记](../tests/test_conversation.py) |
| 选择考试 | 按月分组显示日期、科目和倒计时，保留周表。设置页统一管理考试信息 | [备考首页](../tests/test_exam_preparation.cjs)、[备考流程](../tests/test_exam_preparation_full.cjs) |
| 读完一段再追问 | 追问关联原块。只有学生明确继续才推进掌握进度，不能因模型解释过就自动完成 | [学习流程](../tests/test_learning_flow.cjs)、[课堂对话](../tests/test_conversation.py) |
| 结束学习后再次打开 | 正文与旁注分开，保留原始材料和历史对话。阅读默认以正文为中心 | [笔记读写](../tests/test_markdown_files.py)、[复习布局](../tests/test_review_focus.cjs) |
| 更换荧光笔或下划线颜色 | 颜色属于当前工具，避免平铺到页面导航。选区工具不重复放已有的提问入口 | [阅读标记](../tests/test_reading_marks.cjs)、[复习工具](../tests/test_review_focus.cjs) |
| 编辑时有外部写入 | 提醒冲突并保留当前草稿，用户确认处理方式前不覆盖外部版本 | [冲突前端](../tests/test_app_version_conflict.cjs)、[真实 HTTP 路径](../tests/test_http_e2e.py) |
| 导入失败或中断 | 原件和已成功的资料保留。打开单元可辨别实际导入结果 | [导入边界](../tests/test_import_boundaries.py)、[文件恢复](../tests/test_file_operations_recovery.py) |
| 查找与导出 | 保留正文查找和课程学习包。已撤去的全库搜索不要随导出或工具栏修改重新带回 | [学习包接口](../tests/test_http_e2e.py)、本地提交 `85feb3d` |

相关测试只覆盖能观察到的部分。调整工具栏还要用长标题、选区和窄屏检查真实画面。新决定替换对应行并同步测试，保留项目特有的例外。
