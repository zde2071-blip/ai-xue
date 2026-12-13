# 学记一体 · 开发与验收

从[页面分工](product.md)、[决定记录](decisions.md)选出涉及的路径。前端入口在 `web/app.js`，服务入口在 `server.py`，完整安装见 [README](../README.md)。

本机可双击外层「2 自动验收」中的「1 运行学记一体验收.command」。它会在临时目录测试当前源码，并在 375 和 1280 像素下检查首页加载、可见控件、页面宽度与资源错误。最近一次结果在同目录的「验收记录」。本机 Git 推送前另测待推送版本的依赖、后端和前端，不打开浏览器。更换电脑或重新克隆后需单独安装本机检查。

| 改动位置 | 先检查 |
| --- | --- |
| Agent 连接与输出格式 | `ai_services.py`、`learning_templates.py` 与 `tests/test_workspace_ai.py` |
| 导航与窄屏布局 | `web/workspace.css`、`web/classified-navigation.js` 与 `tests/test_classified_navigation.cjs` |
| 连接西浦 | `campus.py`、`extensions/ai-xue-campus/` 与 `tests/test_campus.py`、`tests/test_campus.cjs` |
| 学习单元、学习入口 | `web/unit-workspace.js`、`web/learning-home.js` 与 `tests/test_unit_frontend.cjs` |
| 复习、标记和编辑 | `web/review-focus.js`、`web/reading-marks.js` 与 `tests/test_review_focus.cjs` |
| 校历与课表 | `web/academic-workspace.js`、`academic_import.py` 与 `tests/test_academic_import.py` |
| 备考与外部接口 | `web/exam-preparation.js`、`tools/preparation_mcp.py` 与 `tests/test_preparation_mcp.py` |

在项目根目录激活符合依赖要求的 Python 环境后运行以下命令。HTTP 集成测试使用临时资料、随机端口和模拟响应。

```sh
python -m pip check
python -m unittest discover -s tests -q
node --check web/app.js
node --test tests/*.cjs
```

回归时重点检查一次导入、学习、追问、生成笔记、修改、重开，再验证旧版本写入被拒绝。界面变更另验电脑与手机布局。测试数据与个人学习资料分开。工作流定义见 [ci.yml](../.github/workflows/ci.yml)，远端是否执行按实际提交查询。
