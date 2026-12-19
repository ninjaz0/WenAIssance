# 完整站点部署与隔离自检

`full.yaml` 启动生产前端、完整视觉服务和 Caddy。只有 Caddy 发布端口。站点入口用 `app.main.create_app` 加载原服务，`/api` 与 `/files` 保持原路由和错误码，`/assets` 只取构建产物，其他前端路径刷新返回需重新验证的入口 HTML。原 `compose.yaml` 仍供[独立预览](README.md)使用。

## 无需 Docker 的隔离自检

在仓库根目录准备好 `pnpm setup` 的依赖，确认构建环境的 `VITE_API_BASE` 为空。只用公开样例。五图包和可信 SHA-256 由[离线演示流程](../eval/e3/demo.md)提供。两条自检命令任选一条，替换尖括号中的摘要。

```text
pnpm --filter @wenaissance/web exec vite build
uv run --offline --project services/vision python deploy/check-full.py
uv run --offline --project services/vision python deploy/check-full.py --bundle var/demo/vision-offline.zip --sha256 <sha256>
```

脚本按镜像的文件白名单在 `var/` 下建临时目录，使用随机测试码、零额度、临时数据库和回环随机端口，退出清理。覆盖测试包括生产静态资源及深链接、健康和知识库、历史上传目录隔离、访问码 401、过大设计 413、分享与二维码解码、限流 429、零预算 429、未配模型 503、备份恢复及重启回读。传包时另在临时目录导入并用 HTTP 复查五组识纹、缩略图、解纹和缓存。脚本不验证 Docker 镜像、反代或公网证书。

## 在回环地址预演

使用 Docker Compose 2.24.4 或更新版本。先完成前端构建。在受控的 `var/local.env` 中设置随机 `ACCESS_CODE`，只用无空格的可打印 ASCII，另设 `DAILY_BUDGET=0`。不要在仓库、截图、命令行参数或日志中写入密钥。检查当前进程环境，已有同名变量优先于 `--env-file`。使用 `config --quiet` 避免输出展开后的配置。

```text
docker compose --env-file var/local.env -f deploy/full.yaml config --quiet
docker compose --env-file var/local.env -f deploy/full.yaml build api
docker compose --env-file var/local.env -f deploy/full.yaml run --rm --no-deps gateway caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
```

如需五图离线识纹，在启动前将受信任的离线包以只读方式挂入镜像，用当前镜像的代码和索引清单重建缓存。下例须替换绝对文件路径和 SHA-256，确保容器用户 65534 可读。导入成功后再在同一环境文件写入 `DEMO_NAME=exhibit`。普通部署可跳过并留空该变量。

```text
docker compose --env-file var/local.env -f deploy/full.yaml run --rm --no-deps -v "<absolute-path-to-zip>:/bundle.zip:ro" api python eval/e3/bundle.py import /bundle.zip --name exhibit --sha256 <sha256>
docker compose --env-file var/local.env -f deploy/full.yaml up -d --wait
uv run --offline --project services/vision python deploy/check-full.py --gateway
```

最后一条只用于刚启动、没有其他写入的回环测试站点 `http://127.0.0.1:8183`。它检查页面和健康状态，再用变化的转发头发起 61 次无访问码请求，前 60 次应为 401，最后一次为 429 且带 `Retry-After`。等待窗口结束后再联排。用 `docker compose --env-file var/local.env -f deploy/full.yaml down` 停止，保留所有卷。

## 数据、限额与模型

- `runtime` 卷挂载到 `/app/var`。设计库 `designs.sqlite3`、UTC 额度库 `llm-budget.sqlite3` 和调用日志始终在该卷根目录下。图片、参考索引及缓存默认也在此处，启用五图后改用 `demo/<DEMO_NAME>/` 子目录。导入不会覆盖同名目录。换镜像后验证全部推荐选区，若需重建，请用新名称导入，核对既有分享引用的衍生图后再切换。切换前保留旧目录。
- 访问码通过 `X-Access-Code` 保护写请求。持有地址即可读取分享、工作图和衍生图。原始上传目录继续由视觉服务拦截。不要将私密原件或未获授权的内容用作演示，按[合规清单](../docs/compliance.md)约定留存及删除。不要开放 Docker API、模型端口、后台端口或让其他服务接入该内部网络。
- 仅使用一个 API 实例和一个进程。Caddy 覆盖 `X-Wen-Peer`，使用直连客户端的 IP。应用按最近 60 秒限制全部写请求，每个 IP 60 次，全站 240 次，错误访问码也计数。进程重启清空短期限流，持久化每日预算继续生效。如需多副本或再加一层代理，应在可信入口统一限流。网关请求体上限 26 MiB，识纹和解纹文件上限 25 MiB，保存设计上限 2 MiB。网关在收到超限的请求头时即可拒绝，使用 `Expect: 100-continue` 预检可见 413。直接发送过大请求体的客户端也可能先收到连接中断。
- 可选的 F12 图像编辑默认关闭。仅在获得授权后由服务端设置 `IMAGE_API_PROVIDER=openai`、`IMAGE_API_KEY` 和可用的 `IMAGE_API_MODEL`，勿复用访问码。用户确认后会向图像服务发送当前花回，可能产生单独费用。离线联排清空这些变量。
- `DAILY_BUDGET` 默认 0，禁用新增上游调用。设为正整数后，文本、独立识纹和图像编辑按 UTC 自然日共用次数额度，缓存命中不消耗。次数并非金额上限。付费前另设供应商费用上限。文本按需填写 `LLM_BASE_URL`、`LLM_TEXT_MODEL`、`LLM_API_KEY`、`LLM_TIMEOUT`。
- 镜像不带本地推理权重。按[独立识纹说明](../eval/e3/demo.md)设置 `RECOGNIZE_UPSTREAM`、`RECOGNIZE_TOKEN`、`RECOGNIZE_REVISION`、`RECOGNIZE_TIMEOUT`。使用从容器可达的 HTTPS 基址，容器回环仅指向容器自身。访问码和算力令牌分开管理。开启前确认允许向对应服务发送工作图或文本。未配算力时，只有命中已导入快照的推荐选区支持离线识纹，普通识纹返回 503，解纹仍可使用。

## 正式入口与回退

在已授权的主机上另用受控的 `var/public.env`，设置正式访问码、额度及 `PUBLIC_ORIGIN=https://<domain>`，使用小写域名和标准端口，不含路径或末尾斜杠。叠加配置使用独立的 `wen-public` 项目，Caddy 发布 80 和 443 并管理证书，`certificates` 和 `config` 卷须保留。确认 DNS、入站端口和证书签发条件后，按预演顺序执行构建、配置检查、导入及启动。每次使用同一组参数，避免误操作本机预演的卷。

```text
docker compose --env-file var/public.env -f deploy/full.yaml -f deploy/public.yaml config --quiet
```

升级前记录原提交、镜像 ID 或已保留的镜像标签、环境配置和演示目录，暂停写入并对运行卷做受控快照。下列命令以回环项目为例，实际使用时换成对应项目的参数。备份名必须未被使用。首次部署没有设计库时跳过。

```text
docker compose --env-file var/local.env -f deploy/full.yaml stop gateway api
docker compose --env-file var/local.env -f deploy/full.yaml run --rm --no-deps api python deploy/snapshots.py var/designs.sqlite3 var/pre-upgrade.sqlite3
docker compose --env-file var/local.env -f deploy/full.yaml cp api:/app/var/pre-upgrade.sqlite3 var/pre-upgrade.sqlite3
uv run --offline --project services/vision python deploy/snapshots.py var/pre-upgrade.sqlite3 var/restore-test.sqlite3
```

核对两次完整性检查和快照数，把副本另存于受控的非公开位置。此工具只复制设计库，工作图、缓存、配置和额度由运行卷与配置备份保护。

若升级失败，隔离新流量，保留失败版本和最新数据，切回已保存的镜像、配置及演示目录。兼容时继续使用最新设计库。确需恢复时先完成新增写入对账，再在隔离的恢复卷内用 `python deploy/snapshots.py var/pre-upgrade.sqlite3 var/designs.sqlite3` 还原到不存在的文件。保留当日最新额度库，防止重复消费。核对旧链接、二维码、健康接口、五图缓存和预算后再恢复流量。公网发布仍需[实际环境核对](README.md#完整应用发布前检查)。
