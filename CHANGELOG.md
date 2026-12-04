# 更新日志

## 0.1.0

首个版本。

- `/improve-codebase-architecture` 命令：整个仓库、一个子树、`--no-report`，或者 `off`。
- `render_architecture_report` 工具：把一份自包含的 HTML 报告写到 `docs/architecture-reviews/`，无脚本、无 CDN、无外部字体、无远程图片；支持浅色与深色主题；可直接打印。
- `begin_architecture_deepening` 工具：把会话切进 plan mode，进入追问阶段。
- 会话级 system prompt 段落：只读探索、删除测试，以及模块术语表。
- 报告、提问与叙述一律用中文；`<html lang>` 固定为 `zh-CN`。
- 英文与中文两套插件元数据，详情页共用一张特性图。
