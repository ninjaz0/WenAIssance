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

## 自检和退出

- 给启动命令加 `--check` 会通过网页代理逐张请求识纹和解纹，检查契约、出处、缩略图、循环单元、证据图及缓存，完成后自动退出。完整模式还会用精选集外的 Met 70996 走普通上传，输出区分“本机推理”和“缓存”。离线模式核对普通上传的识纹受限和解纹成功。自检验证连通性，不能用来报告识别准确率。
- 平时按 Ctrl+C 关闭本次演示。两种模式共用端口，切换前先退出。网页、视觉服务和本机模型分别只监听 127.0.0.1 的 15173、18000、19381 端口。启动器不会关闭已有的开发服务。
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
- 如需实时推理，另行配置服务端模型地址、鉴权、访问码与预算。将 `WEN_DINOV2_DIR` 指向导入目录的 `models/dinov2-base` 并设置 `HF_HUB_OFFLINE=1`。使用已安装 embed 依赖的环境。公网验收和其他操作系统仍需在实际环境执行。
