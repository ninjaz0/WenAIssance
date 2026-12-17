# 精选图识纹验收

这里做 12 月 17 日 M2 的五图连通性、来源及缓存检查。E3 母题准确率另需人工真值。

使用 `eval/e2/curated.json` 前五张 Met CC0 图片的原始字节和记录的选区（四张矩形、一张四点），按藏品编号排除查询图自身。准备好参考图库、向量索引和本地 DINOv2 权重后，在仓库根目录运行。预热编码器的时间单独处理。

```console
uv run --project services/vision --group embed python eval/e3/curated.py
```

默认只运行本机检索。每张检查五个不同的编号、许可、馆藏链接及图片地址，结果在 `var/eval/e3/retrieval.json`。12 月 17 日实测五张用时 225、255、274、277、265 毫秒，包含读取后解码、框选、向量提取和查询。以上时间不含多模态模型。

五张共返回 25 条记录，去重后涉及 23 件藏品，全部与 CC0 清单编号、图片和来源一致。22 个馆藏页面的标题可以直接核对。[69954 的馆藏页](https://www.metmuseum.org/art/collection/search/69954) 本次返回 HTTP 429。通过[博物馆公开接口](https://collectionapi.metmuseum.org/public/collection/v1/objects/69954)核对了编号、标题、链接和公有领域标记，展前仍需复查页面访问。

## 预热与交接

只准备页面上的五张 CC0 图片、馆藏出处和推荐选区时运行下列命令。图片来自本机的参考图清单，缺少原图时须先下载。这一步不调用模型。

```console
uv run --project services/vision --group embed python eval/e3/curated.py --prepare
```

在演示机上启动[本机 Qwen3-VL-2B](../e1/README.md)，仅在预热进程中设置 `LLM_BASE_URL=http://127.0.0.1:19381/v1`、`LLM_VISION_MODEL=qwen3-vl-2b` 和与本机服务匹配的 `LLM_API_KEY`。使用本机已有的编码器权重时可设 `HF_HUB_OFFLINE=1`。确认模型地址后运行下列命令。它包含上面的准备工作，允许把五张图的选区发给该地址。

```console
uv run --project services/vision --group embed python eval/e3/curated.py --live
```

脚本逐张请求解纹与识纹各两次，校验契约、命中提示、结果编号、耗时、相似馆藏出处和本机缩略图，并为无模型配置的演示保留经过校验的识纹结果。计时在服务启动和检索编码器预热后开始。首轮已命中识纹缓存时脚本会提示无法确认首次延迟。明细在 `var/eval/e3/recognition.json`，独立记录首轮命中状态。重新测首轮性能时请保留上次明细并使用干净的识纹缓存。

预热后关闭模型，在不设置视觉模型的终端中用 `pnpm dev` 启动，按[页面步骤](../../apps/web/src/features/analyze/README.md)回放。演示机须保留本机索引、`var/cache/` 和 `var/files/`。换机器、变更索引或算法后需重新预热。普通上传会重新编码且缺少原件编号，不能代替“试用精选图”。离线时可看缩略图，打开博物馆网站仍需联网。

## X 光播放复核

Windows Edge 无头模式加载生产构建，连接无视觉模型配置的实际服务，在阻止外部请求的条件下从精选图入口走到工作台。前四张视口为 1280 × 900，最后一张为 390 × 844。用 `requestAnimationFrame` 逐步记录时间戳，每步平均帧率按帧间隔数除以首末时间差计算。逐一核对缓存提示、七步顺序、图片加载、横向溢出及设计存储中的识纹和解纹编号。

五张图都提供花回四角。没有检出可靠对称操作时显示提示，旋转中心、镜像和滑移轴另用带坐标的页面用例验证。实测数据、环境限制和误判见[评测汇总](../RESULTS.md)。
