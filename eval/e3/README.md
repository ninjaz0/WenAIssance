# 精选图识纹验收

这里做 12 月 17 日 M2 的五图连通性、来源及缓存检查。E3 母题准确率另需人工真值。

使用 `eval/e2/curated.json` 前五张 Met CC0 图片的原始字节和记录的矩形选区，按藏品编号排除查询图自身。准备好参考图库、向量索引和本地 DINOv2 权重后，在仓库根目录运行。预热编码器的时间单独处理。

```console
uv run --project services/vision --group embed python eval/e3/curated.py
```

默认只运行本机检索。每张检查五个不同的编号、许可、馆藏链接及图片地址，结果在 `var/eval/e3/retrieval.json`。12 月 17 日实测五张用时 225、255、274、277、265 毫秒，包含读取后解码、框选、向量提取和查询。以上时间不含多模态模型。

五张共返回 25 条记录，去重后涉及 23 件藏品，全部与 CC0 清单编号、图片和来源一致。22 个馆藏页面的标题可以直接核对。[69954 的馆藏页](https://www.metmuseum.org/art/collection/search/69954) 本次返回 HTTP 429。通过[博物馆公开接口](https://collectionapi.metmuseum.org/public/collection/v1/objects/69954)核对了编号、标题、链接和公有领域标记，展前仍需复查页面访问。

服务端配置好真实视觉模型后，可以用下列命令验证识纹并为同样的输入准备本机缓存。命令允许将五张选区交给模型，正常首次运行消耗五次请求。第二次调用每张图时检查缓存标记及结果编号。首次已命中缓存时不能据此判定首次识纹耗时达标。记录见 `var/eval/e3/recognition.json`。

```console
uv run --project services/vision --group embed python eval/e3/curated.py --live
```

本机启动视觉服务做页面联调时使用 `uv run --directory services/vision --group embed uvicorn app.main:app --port 8000`。精选图脚本传入了馆藏编号，浏览器上传经重新编码，且默认不带馆藏编号。两条路径的缓存键不同，离线演示前须按实际演示路径预热并确认出现缓存提示。

## X 光播放复核

Windows Edge 159 无头模式加载生产构建，回放上述五张选区经过真实解纹接口生成的响应和图片。前四张视口为 1280 × 900，最后一张为 390 × 844。用 requestAnimationFrame 逐步记录时间戳，每步帧率按帧间隔数除以首末时间差计算。

- 分别用本分支和 #30 的 `64c4a88` 生成一套数据。两套各五张都按顺序显示七步和最终纹谱，逐步平均帧率最低 217 fps，未发现破图或横向溢出。数据只适用于本机无头浏览器。
- #30 的五张都提供了花回四角。本分支的旧格式没有四角，单独展示循环单元，未检出单元时跳过平铺。两套图均无可靠对称操作，显示未检出提示。旋转中心、镜像与滑移轴由页面测试中的带坐标样本覆盖。
