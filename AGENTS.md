# 纹艺复兴协作规则

开工先读本文件、`docs/BASE.md`、`docs/tasks/` 下自己的任务书和 `docs/PLAN.md` 对应章节。目录归属见基座第 3 节和 `.github/CODEOWNERS`。契约与公共接口以基座第 4、5 节为准，日期和验收以任务书为准。文档和界面用中文，标识符和文件名用英文。

1. 只改任务书列出的目录。需要跨目录时停下，把需求写给负责人。
2. 不自行改 `contracts/`。先提出契约变更，按基座第 11 节达成一致后再动手。JSON Schema 是唯一字段定义，维护者用 `pnpm contracts:generate` 更新类型。
3. 走公共接口。修改纹谱只用原子操作，页面只用设计存储传递设计，基础组件与颜色取自 `packages/ui`。
4. 加依赖前先检查现有工具。确需新增时选发布满 7 天的版本，并在 `docs/compliance.md` 登记名称、版本、许可和用途。
5. 遵守基座 2.2 的跨平台规则。脚本用 Node 或 Python，不写 bash 和平台专用命令。路径用 path 或 pathlib，文件名小写连字符，文本用 UTF-8 无 BOM 和 LF。Python 用 `uv run`。
6. 密钥只放服务端，不提交密钥、根目录的 `.env` 或用户上传图片。运行时数据放 `var/`。
7. 不编造知识内容。知识库只写有引文的内容，拿不准就留空并标 `draft`。
8. 每完成一个验收项就运行一次 `pnpm check`。里程碑前在 Windows 和 macOS 上都跑通。
9. 所有 AI 生成的图片和文字在界面和导出文件上均须标识。当天的 AI 使用情况记入 `docs/ai-usage-log.md`。

## 根目录命令

- `pnpm setup` 安装锁定的工作区依赖，同步契约 Python 环境。
- `pnpm dev` 启动前端（5173），并把 `/api`、`/files` 转给 8000。功能目录下的 `route.tsx` 默认导出 `FeatureRoute[]`，每项提供 path、Component 和 nav（label、order，动态路径另给 href）。同一文件可注册多个页面。
- `pnpm test` 仅跑测试。`pnpm check` 还检查格式、lint、类型及生成文件同步。
- 基座 2.3 规划的 `pnpm wenpu`、`pnpm e2e`、`pnpm ping:llm` 和 `pnpm eval:*` 随对应任务交付。

A 在 `services/vision/` 提供 `pyproject.toml` 后，上述命令自动在该目录接入服务。setup 运行 `uv sync`，dev 运行 `uv run uvicorn app.main:app --reload --port 8000`，test 和 check 运行 `uv run pytest`。缺少项目文件时打印提示并跳过。

## 合并

使用 `a/<主题>`、`b/<主题>`、`c/<主题>` 分支。提交前缀用 feat、fix、contract、chore 或 docs，括号标范围，如 `feat(analyze): 切换候选晶格`。只通过合并请求进 main，至少一位其他成员批准，跨目录需负责人批准。写清验收项、改动目录和验证方法。仓库不接 CI，合并前在本地跑 `pnpm check`，并把结果写进合并请求。契约变更的标题以 `contract:` 开头并在群里通知。
