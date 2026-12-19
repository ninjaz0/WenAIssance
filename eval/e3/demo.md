# 识纹与解纹演示交接

AI 辅助编写。以下命令从仓库根目录运行。先在演示机准备好与打包机匹配的代码、Node、pnpm 和 uv。两种模式共享同一个启动器，无需另开 `pnpm dev`。首次安装依赖可能需要联网。

## 只演示精选图

推荐给无显卡或现场断网的电脑。将团队提供的 `vision-offline.zip` 放到 `var/demo/`。对外部拷贝，建议在导入命令末尾追加 `--sha256` 和打包者单独给出的整包摘要。只导入可信来源的包。

```console
pnpm setup
uv run --project services/vision python eval/e3/bundle.py import var/demo/vision-offline.zip --name exhibit
node eval/e3/demo.mjs --name exhibit --offline
```

打开 <http://127.0.0.1:15173/analyze>，选择“试用精选图”里的 Met 69767，保留推荐选区。依次点“开始识纹”“开始解纹”，确认有缓存提示和相似馆藏缩略图，播放七步 X 光，再点“生成纹谱”进入工作台。排练可参考[第一段演示稿](../../docs/demo-script.md)和[点选位置](../../apps/web/src/features/analyze/README.md)。

离线识纹只覆盖五张精选图的推荐选区。重新上传同一图片、改框或上传其他图仍能解纹、生成纹谱，识纹会提示模型未启用。缩略图在本机，点击馆藏原页需要联网。识纹依据为 AI 生成，知识库草稿不展示为已核验的知识卡。

## 还要识别新图

完整包 `vision-full.zip` 另含全部 1,082 张参考图和模型权重。它不包含程序和 Python 环境。执行过 `pnpm setup` 后，准备与演示机平台匹配的 [llama.cpp b13065](https://github.com/ggml-org/llama.cpp/releases/tag/b13065) 及其运行库。将 `llama-server`（Windows 为 `llama-server.exe`）放到 `var/m2-local/b13065/` 或 PATH 内，或用环境变量 `WEN_LLAMA_SERVER` 指定可执行文件的绝对路径。

```console
node eval/e3/demo.mjs --setup
uv run --project services/vision python eval/e3/bundle.py import var/demo/vision-full.zip --name exhibit-full
node eval/e3/demo.mjs --name exhibit-full
```

`--setup` 按锁文件将含 torch 的可选依赖安装到独立的 `var/m2-embed-env/`。正式启动时使用离线依赖和本地权重。默认把视觉和文本请求都交给本机 Qwen3-VL-2B，DINOv2 查询相似馆藏。启动器在进程内生成临时模型密钥，不改根目录的 `.env`，沿用已有的访问码与每日预算。模型中途退出时会切回五图模式。若启动时就缺少依赖、显存或模型，可给同一命令加 `--offline`。

## 小主机接独立识纹服务

小主机保留原来的网页和视觉服务。仅把识纹计算放到装有完整包的算力机上。两台机器用同一版本的代码、分类和参考清单，各用独立的 `VAR_DIR`。按上文准备完整包和依赖后，在算力机上自检。

```console
node eval/e3/demo.mjs --name exhibit-full --worker --check
```

自检生成临时令牌，分别连通本机模型的视觉、文本入口，并从一个没有模型和索引的临时主服务上传 Met 70996。它检查五件相似馆藏、重复上传命中缓存、错误令牌被拒以及识纹失败后可解纹。两种入口共用 Qwen3-VL-2B。自检不访问公网，结束后关闭本次启动的进程。

实际运行时，在两个服务端设置同一个独立的 `RECOGNIZE_TOKEN`，使用高强度随机值，只含无空格的可打印 ASCII。不要复用访问码或模型密钥，也不要放进前端、URL 或命令行。算力机执行以下命令。

```console
node eval/e3/demo.mjs --name exhibit-full --worker
```

算力机只在回环地址的 18000 端口提供带令牌的 `POST /api/recognize`，不启动网页。已有模型服务和本地 DINOv2 权重的环境也可自行配置模型与索引，用 `uv run --directory services/vision --group embed uvicorn app.routers.recognize:create_worker --factory --host 127.0.0.1 --port 18000` 启动。服务间使用受控的 HTTPS 入口或加密隧道，勿公开模型端口。网页也应通过 HTTPS 接收上传。

小主机按上文导入轻量包，使用 `app.main:app` 和导入目录。旧版已导入的目录请保留，另取新名称重新导入，以生成当前版本的缓存键。主服务无需安装 torch。以下配置仅供服务端使用。

| 设置 | 主服务行为 |
| --- | --- |
| `RECOGNIZE_UPSTREAM` | 填 HTTPS 基址，可带路径前缀。若本机隧道监听 18000，可填 `http://127.0.0.1:18000`。程序追加 `/api/recognize`，不跟随重定向。留空沿用本机模式 |
| `RECOGNIZE_TOKEN` | 与算力机一致。未配置或错误时，未命中缓存的实时识纹不可用 |
| `RECOGNIZE_TIMEOUT` | 连接、读写等操作的超时秒数，默认 15，须为有限正数 |
| `RECOGNIZE_REVISION` | 更换算力机权重或索引时更新此值，让新请求与之前的远程结果分开缓存 |

浏览器照常将图片交给主服务。命中缓存时不转发，不占模型额度。未命中时只转发重编码的工作图和可选的 Met 排除编号。选框时发送选区，未选框时发送缩放后的整图。馆藏出处、核验状态和引文由主服务校验。服务不可用或超时返回 503，限额返回 429，用户仍可解纹。上线前用真实入口分别检查普通上传、重复请求、断开算力服务后五张推荐选区回放和普通解纹。

## 自检和退出

- 给启动命令加 `--check` 会通过网页代理逐张请求识纹和解纹，检查契约、出处、缩略图、循环单元、证据图及缓存，完成后自动退出。完整模式还会用精选集外的 Met 70996 走普通上传，输出区分“本机推理”和“缓存”。离线模式核对普通上传的识纹受限和解纹成功。自检验证连通性，不能用来报告识别准确率。
- 平时按 Ctrl+C 关闭本次演示。各模式共用端口，切换前先退出。网页、视觉服务和演示模型分别只监听 127.0.0.1 的 15173、18000、19383 端口，19381 留给独立评测。启动器不会关闭已有的开发服务。普通演示和离线模式均忽略远程识纹配置。
- 导入时重建索引对应的缓存键，在临时目录复测五图后才发布到 `var/demo/<名称>/`。重复导入请换新名称。重新启动已有目录只需最后一条启动命令。目录名仅用小写字母、数字和连字符，首位不能为连字符，最长 48 字符。
- 省略 `--name` 使用仓库原有的 `var/` 数据。导入目录用于隔离视觉资源与缓存，不迁移个人设计和标注进度。

## A 重新打包

在已有完整参考图、索引和权重的电脑上运行。保持 `VAR_DIR` 为默认的 `var/`。权重版本见[本机 Qwen 配置](../e1/README.md)和 [DINOv2 编码器](../../services/vision/app/vision/embed.py)。首次准备实时环境还需要上面的 `--setup`。

```console
uv run --project services/vision python eval/e3/curated.py --prepare
node eval/e3/demo.mjs --check
uv run --project services/vision python eval/e3/bundle.py pack
uv run --project services/vision python eval/e3/bundle.py pack --full
```

脚本输出 ZIP 路径和整包 SHA-256，文件放在 `var/demo/`，重打包会替换同名 ZIP。只收录清单中的 CC0 资源、必要的向量、五张识纹快照和所选模式的权重。馆藏出处及授权记录在 `sources.jsonl`，文件摘要和 AI 声明在 `manifest.json`。不要复制整个 `var/`，不要将包提交到 Git。完整包仅供团队本地联调，对外分发前须按[合规清单](../../docs/compliance.md)核对权重许可及随附声明。

## C 部署时核对

- 建议先用轻量包。用最终部署的代码在目标机导入，设置服务端 `VAR_DIR` 为导入后目录的绝对路径。离线模式将 `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_TEXT_MODEL`、`LLM_VISION_MODEL` 置空。换识纹代码、知识库选项或参考清单后若校验失败，由 A 重新预热打包。
- 使用完整视觉服务 `app.main:app`，同源代理 `/api` 和 `/files`，检查 `/api/health` 返回的路由含 `recognize` 和 `analyze`，再用精选图走一遍页面。仅提供知识库与设计接口的预览服务无法承担识纹。不要把开发服务器或模型端口直接暴露到公网。
- 将实时识纹放到独立算力机时按上节配置。直接在主机推理时，另行配置服务端模型地址、鉴权、访问码与预算。将 `WEN_DINOV2_DIR` 指向完整包导入目录的 `models/dinov2-base` 并设置 `HF_HUB_OFFLINE=1`。使用已安装 embed 依赖的环境。公网验收和其他操作系统仍需在实际环境执行。
