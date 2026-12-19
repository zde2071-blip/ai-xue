# AI 学

改动前查[产品定义](docs/product-definition.md)、[页面分工](docs/product.md)与[已确认的决定](docs/decisions.md)。按[开发与验收](docs/development.md)选择真实用例。涉及安装、迁移、个人资料或服务时查[本机运行与恢复](docs/deployment.md)。用户明确改变了产品规则时，同步更新对应条目和回归测试。

本地自学助手，默认流程为：导入课件 → 总览分块 → 逐块讲解与追问 → 用户确认进度 → 结束本次学习 → 生成笔记和旁注。

- `知识库/` 是用户数据，改代码时不要删除、重置或覆盖它。
- `.local/` 是本机配置。API Key 只在服务内存中保存，不写入代码、配置、日志或测试快照。
- 笔记和讲解使用 Markdown；旁注单独保存，保留原始对话。
- 已讲过不等于学完，进度由用户确认。
- 界面优先简洁、留白、明确的操作入口。分隔线用于不同逻辑区域。
- 前端为 `web/` 下无构建步骤的 HTML/CSS/JavaScript，后端入口为 `server.py`（业务模块位于 `backend/`）。
- 运行：`python3 server.py`。测试：`python3 -m unittest discover -s tests -v`；脚本语法：`node --check web/app.js`。
- 修改存储和编辑逻辑时，保留外部文件更新检测与保存前的内容版本检查。
