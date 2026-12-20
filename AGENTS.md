# AI 学

- 核心目标见 [产品定义](docs/product-definition.md)，不可违背的数据与业务底线见 [核心底线规则](docs/decisions.md)。**界面细节不锁死，按公共开发库 `interface.md` 保持简洁直观。**
- 运维/打包/MCP 仅在涉及时查阅 [开发与验收](docs/development.md)、[运行与恢复](docs/deployment.md)、[桌面端](desktop/README.md)。
- `知识库/` 是用户数据，绝不删除、重置或覆盖；`.local/` 是本机配置，API Key 只存内存。
- 结构：入口 `server.py`，后端模块 `backend/`，无构建前端 `web/`，桌面壳 `desktop/`，测试 `tests/`。
- 运行：`python3 server.py`；测试：`python3 -m unittest discover -s tests -q` 与 `for f in tests/test_*.cjs; do node "$f"; done`。
- 修改存储/编辑逻辑时保留外部文件更新检测与内容版本检查（409）。
