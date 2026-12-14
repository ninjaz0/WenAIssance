# 纹艺复兴 WenAIssance

给服装与纺织品设计学生用的 AI 纹样设计工作台：拍一张纹样照片，产出一套讲得清出处、接得上版、放得上衣服的设计方案。

浙理 AI 校园黑客大赛参赛作品，赛题四（服装设计与时尚创意）。开发中。

## 协作规则

- `main` 只能通过合并请求进入，任何人都不能直接推送。
- 每个合并请求至少要有另一个人批准才能合并。
- 仓库不接 CI。合并前由作者在本地跑 `pnpm check`，并把结果写进合并请求。

## 文档

- [项目规划](docs/PLAN.md)
- [基座约定](docs/BASE.md)：目录归属、契约、公共接口、统一命令、协作流程
- 任务书：
  - [A 识纹与解纹](docs/tasks/A-recognize-analyze.md)：`@llzchff`
  - [B 纹谱与创纹](docs/tasks/B-wenpu-create.md)：`@ninjaz0`
  - [C 着纹与成册](docs/tasks/C-garment-card.md)：`@llllllgc`

## 本地开发

使用 Node.js 24 或 26（工具链最低支持 22.22）、pnpm 12.29.0、uv 0.13.7。uv 会按需安装 Python 3.12。还没装 pnpm 的话运行 `npm install -g pnpm@12.29.0`（Node 25 起不再自带 corepack）；uv 的安装方法见 <https://docs.astral.sh/uv/getting-started/installation/>。在仓库根目录依次运行：

1. `pnpm setup` 安装工作区依赖并同步 Python 环境。
2. `pnpm dev` 启动 [本地工作台](http://localhost:5173)，按 Ctrl+C 停止。
3. `pnpm check` 检查格式、lint、类型和契约，运行全部测试。只跑测试可用 `pnpm test`。

空壳无需密钥。接入服务时，将根目录的 `.env.example` 复制为 `.env` 并在本地填写。检测到 `services/vision/pyproject.toml` 后，以上命令会同步、启动（8000 端口）和测试视觉服务。开发时 `VITE_API_BASE` 留空走同源，Vite 把 `/api` 和 `/files` 转给 8000 端口。
