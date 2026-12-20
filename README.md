# AI 学

本地优先的大学备考桌面助手，围绕三个核心痛点构建：**备考信息自动抓取（西浦标杆）**、**AI 自学掌控感**、**学—记—练—复盘一体化**。详见 [产品定义](docs/product-definition.md)。

## 目录结构

- `backend/`：后端业务模块（入口为根目录 `server.py`）
- `web/`：无构建前端（HTML / CSS / JS）
- `desktop/`：macOS / Windows 原生桌面壳与打包脚本（见 [desktop/README.md](desktop/README.md)）
- `docs/`：精简文档（`product-definition.md`、`decisions.md`、`development.md`、`deployment.md`）
- `tests/`：后端与前端回归测试

## 启动与测试

```sh
python3 server.py
python3 -m unittest discover -s tests -q
for f in tests/test_*.cjs; do node "$f"; done
```
