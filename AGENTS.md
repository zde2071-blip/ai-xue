# AI 学

- 核心目标见 [产品定义](docs/product-definition.md)，不可违背的数据与业务底线见 [核心底线规则](docs/decisions.md)。**界面细节不锁死，按公共开发库 `interface.md` 保持简洁直观。**
- 运维/打包/MCP 仅在涉及时查阅 [开发与验收](docs/development.md)、[运行与恢复](docs/deployment.md)、[桌面端](desktop/README.md)。
- `知识库/` 是用户数据，绝不删除、重置或覆盖；`.local/` 是本机配置，API Key 只存内存。
- 结构：入口 `server.py`，后端模块 `backend/`，无构建前端 `web/`，桌面壳 `desktop/`，测试 `tests/`。
- 运行：`python3 server.py`；默认运行 `python3 tools/verify.py`。按当前任务核对实际结果，专项用例按需运行。仅安全、数据完整性和基本可用性风险加入默认检查。
- 修改存储/编辑逻辑时保留外部文件更新检测与内容版本检查（409）。

## 本机并行任务和预览

- 在 dovekie 主工作区运行 `python3 ~/.codex/skills/software-development/scripts/task.py start study`，在输出的任务树中修改。已在本任务树时沿用。其他机器可直接用 git worktree。
- 改界面先运行同一脚本的 `preview`，核对后把真实预览图和模拟数据范围发给用户，再继续验收。也可以 `python3 -I -B desktop/tests/preview.py --live` 启动本机交互预览。试界面无需重装客户端。
- 只在涉及原生桥接、学校登录、桌面打包等行为时另做相应原生验证。正式更新本机应用时按桌面文档打包、验签并复核实际安装版本。仅改网页时勿复用包含旧网页的冻结服务进行正式交付。
- 完成并提交任务后运行上述脚本的 `finish`，若基线变化先 `sync` 并复验。不要把未授权发布的在先提交推送到远端。
