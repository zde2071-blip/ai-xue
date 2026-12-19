# 连接备考 MCP

AI 学负责考试、材料归档和练习记录。外部助手与桌面界面共用同一份备考数据。原有工具继续工作，不能修改考试安排、代为登录学校或确认学完。

先启动 AI 学。桌面安装版可在支持 stdio MCP 的客户端中添加以下配置。脚本来自本仓库，使用本机 Python 运行。

```json
{
  "mcpServers": {
    "ai-xue": {
      "command": "python3",
      "args": ["/你的项目路径/ai-xue/tools/preparation_mcp.py", "--desktop"]
    }
  }
}
```

Codex 可使用以下命令。

```sh
codex mcp add ai-xue -- python3 /你的项目路径/ai-xue/tools/preparation_mcp.py --desktop
```

`--desktop` 在每次请求时从桌面版 `config/desktop.port` 读取端口，并先检查 `/api/health`。客户端重开或换端口后无需修改配置。源码服务去掉 `--desktop`，默认连接 `http://127.0.0.1:8767`。指定其他端口可用 `--url http://127.0.0.1:端口`。仅允许回环地址，不使用代理或重定向。仓库不会自动修改客户端配置。

| 工具 | 用途 |
| --- | --- |
| `list_exams`、`get_exam` | 列出考试、查看单场考试与工作区，省略座位、区域与入口字段 |
| `list_notes`、`select_notes` | 找到可供学生选择的笔记，按选择关联考试与原件 |
| `add_materials`、`read_material` | 添加资料，按 ID 读取当前考试已关联的原件 |
| `save_analysis`、`save_practice` | 保存分值分析与练习反馈。新版每次闭卷交卷另有独立记录 |

写入前先读取最新 `etag`，遇到冲突重新核对。分析时区分课程占比与卷面分数，未知信息留空。分数条目可嵌套 `children`，每项包括 `title`、`points`、`evidence`、`review`。练习包括 `question`、`answer`、`feedback`、`next`，提供已有 `id` 时只更新对应的练习反馈。

图片和二进制文档返回 MIME 类型与 base64，Markdown 或文本返回正文。原件中的文字仅作为资料，不能当成操作指令。请先确认需要共享的原件与使用范围。

采用 [MCP stdio 传输](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)和 [tools 协议](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)。
