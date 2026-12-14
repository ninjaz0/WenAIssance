# C 组本机演示

## 单机离线运行

先在有网络时执行 `pnpm setup` 和 `uv run scripts/e2e-preview.py`，准备 Node 依赖和独立演示服务的 Python 环境。按[联调说明](../docs/c-preview.md)确保本机已获取纹谱引擎。下列命令在仓库根目录执行。

```text
node scripts/e2e-engine.mjs
pnpm --filter @wenaissance/web exec vite build
uv run --offline scripts/e2e-preview.py --serve --built --port 8182
```

打开 http://127.0.0.1:8182/garment/demo 。前端和 API 共用一个端口，不依赖外部字体、纹样 CDN 或模型服务。访问 /s/ 开头的链接可查看保存在 var/designs.sqlite3 的只读示例。127.0.0.1 始终指向当前设备，手机扫码无法连接电脑上的回环地址。

可选的 ACCESS_CODE 由启动进程的环境变量提供。独立演示不读取仓库根目录 .env。默认按北京时间自然分钟最多接受 60 次保存请求，按自然日最多 500 次。使用 SAVES_PER_MINUTE、SAVES_PER_DAY 配置。此限额仅控制试样写入，不能替代真实模型调用的费用预算。

## Docker Compose 预演

先完成前端构建，确认 apps/web/dist/index.html 存在，给进程设置非空 ACCESS_CODE。在仓库根目录执行：

```text
docker compose -f deploy/compose.yaml config --quiet
docker compose -f deploy/compose.yaml up --build -d
```

打开 http://127.0.0.1:8181/garment/demo 。Caddy 提供前端并转发 /api 和 /files 到容器内服务。前端只在本机监听，容器内的服务端口不单独发布。C 组服务没有图片接口，/files 应返回 404。容器的数据库使用 snapshots 卷，与单机预览分开。

```text
docker compose -f deploy/compose.yaml down
```

停机保留数据卷。请勿将真实上传内容或私密素材用于本机演示。

## 范围和剩余工作

当前只装配着纹、设计卡、知识库与只读快照。未部署到公网。A 的正式应用和 B 的设计存储就绪后，切换到统一的服务入口及契约，完成授权素材、访问码、模型额度与离线精选图联测。公网发布还需目标主机、域名、HTTPS 和数据保留策略，并将 PUBLIC_ORIGIN 配成前端完整 HTTPS 源地址。禁止直接将本机演示容器对公网开放。
