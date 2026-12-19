# 本机预览与发布核对

部署五步完整应用请看[完整站点部署与隔离自检](full.md)。对应 `full.yaml` 默认只监听回环 8183，可叠加 `public.yaml` 启用 HTTPS。下文的 `compose.yaml` 保留给 C 组独立预览。

完整应用以 `services/vision` 的 `app.main:app` 为接口入口。用[五图离线联排](../docs/c-preview.md)检查生产构建及已导入的精选图，命令为 `pnpm e2e --offline exhibit`。先安装 Playwright 1.62.1 并构建前端。以下独立预览和 `compose.yaml` 仅提供着纹、成册、知识库与快照，不能用于验证完整识纹流程。

## 仅预览着纹与成册

先在有网络时执行 `pnpm setup` 和 `uv run scripts/e2e-preview.py`，准备 Node 依赖和独立演示服务的 Python 环境。下列命令在仓库根目录执行。

```text
pnpm --filter @wenaissance/web exec vite build
uv run --offline scripts/e2e-preview.py --serve --built --port 8182
```

打开 http://127.0.0.1:8182/garment/demo 。前端和 API 共用一个端口，不依赖外部字体、纹样 CDN 或模型服务。访问 /s/ 开头的链接可查看保存在 var/designs.sqlite3 的只读示例。127.0.0.1 始终指向当前设备，手机扫码无法连接电脑上的回环地址。

可选的 ACCESS_CODE 由启动进程的环境变量提供。独立演示不读取仓库根目录 .env。默认按北京时间自然分钟最多接受 60 次保存请求，按自然日最多 500 次。使用 SAVES_PER_MINUTE、SAVES_PER_DAY 配置。此限额仅控制试样写入，不能替代真实模型调用的费用预算。

## Docker Compose 预演

先完成前端构建，确认 `apps/web/dist/index.html` 存在，给进程设置非空测试用 `ACCESS_CODE`。在仓库根目录运行以下命令。

```text
docker compose -f deploy/compose.yaml config --quiet
docker compose -f deploy/compose.yaml up --build -d
```

打开 http://127.0.0.1:8181/garment/demo 。Caddy 提供前端并转发 /api 和 /files 到容器内服务。前端只在本机监听，容器内的服务端口不单独发布。C 组服务没有图片接口，/files 应返回 404。容器的数据库使用 snapshots 卷，与单机预览分开。

```text
docker compose -f deploy/compose.yaml down
```

停机保留数据卷。请勿将真实上传内容或私密素材用于本机演示。

## 完整应用发布前检查

本页未确认任何公网版本。发布负责人获授权后逐项核对实际主机、构建提交和回退办法，勿直接暴露上述本机容器。

1. 确认域名、DNS、证书、HTTPS 跳转和持久卷。前端构建时留空 `VITE_API_BASE`。同源代理把 `/api/` 与 `/files/` 交给完整视觉服务，其他页面支持深链接刷新。入口 HTML 应及时更新。服务端进程的 `PUBLIC_ORIGIN` 必须等于浏览器 HTTPS 源地址，含非默认端口，不含路径。
2. 在服务器设置独立的 `ACCESS_CODE`、`DAILY_BUDGET` 与模型配置，勿写入前端或提交记录。按[独立识纹说明](../eval/e3/demo.md)配置专用令牌，禁止复用访问码。主服务的模型调用与远程识纹转发按 UTC 自然日共用次数上限，未填预算时不限次数，填 0 可阻止新的模型调用和识纹转发。命中缓存不占额度。超时或上游报错仍可能计数。
3. 上述 `SAVES_PER_MINUTE` 与 `SAVES_PER_DAY` 仅适用于独立预览。完整站点已配写请求限流，上线前在测试网关实际触发 429。验证 `/api/health`、错误访问码写请求返回 401、授权写入、额度耗尽和模型不可用时的降级，以及超大文件拒绝。解纹和识纹上限为 25 MiB，分享请求上限为 2 MiB。代理接收表单时另计封装开销。
4. 核对 `VAR_DIR` 下的图片、分析、缓存和额度库。设计库固定在仓库根目录的 `var/designs.sqlite3`，单设 `VAR_DIR` 不会隔离它。对历史上传目录核实外部不可读，工作图和衍生图仍可凭地址访问。按[合规清单](../docs/compliance.md)确认旧文件清理、备份保留、删除流程与负责人后再开放上传。
5. 用获授权样例从手机流量和校园网打开 HTTPS 分享链接，验证二维码、只读权限、图片、出处、AI 标识和导出。记录提交号、验证时间、网络与失败位置，不在证据中保留访问码和真实分享编号。

## 备份和回滚

以下示例针对完整应用的文件式部署，不适用于上述 Compose 命名卷。切换前暂停写入，在旧版仓库根目录核对当前提交和工作区，保留旧版静态构建、服务环境、视觉持久目录及网关配置。确认旧设计库已存在且备份名未占用，再创建独立副本。若首次部署无库，记录为空，跳过快照备份。

```console
git status --short --branch
git rev-parse HEAD
uv run --project services/vision python -m sqlite3 var/designs.sqlite3 "SELECT count(*) FROM snapshots"
uv run --project services/vision python -m sqlite3 var/designs.sqlite3 "VACUUM INTO 'var/designs-before.sqlite3'"
uv run --project services/vision python -m sqlite3 var/designs-before.sqlite3 "PRAGMA integrity_check"
uv run --project services/vision python -m sqlite3 var/designs-before.sqlite3 "SELECT count(*) FROM snapshots"
```

完整性结果应为 `ok`，快照数应一致。把备份另存到受控的非公开位置。切换后先在写入受限状态下检查健康接口、已有分享、二维码和静态资源。

若首轮失败，停止新版本写入，保存失败记录和当前库，切回保留的旧版静态构建、服务配置和对应持久目录。数据库兼容时沿用最新库。只有确认无新增写入或已完成数据对账，且确需还原时，才在隔离的旧版副本中恢复。确保 `var/designs.sqlite3` 尚不存在，将备份放入该副本的 `var/` 后执行以下命令。

```console
uv run --project services/vision python -m sqlite3 var/designs-before.sqlite3 "VACUUM INTO 'var/designs.sqlite3'"
uv run --project services/vision python -m sqlite3 var/designs.sqlite3 "PRAGMA integrity_check"
uv run --project services/vision python -m sqlite3 var/designs.sqlite3 "SELECT count(*) FROM snapshots"
```

核对快照数和旧链接，再恢复流量与写入。不得用历史额度库覆盖当日已发生的调用。把实际部署版本、回退结果和备份位置记录在内部交接单中。
