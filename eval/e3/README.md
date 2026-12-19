# E3 识纹评测

## 独立标注页

收到压缩包后请完整解压，用桌面浏览器打开 `index.html`。右上角填写团队账号。每张完成后点“保存并下一张”，也可按 Ctrl / ⌘ + Enter。拿不准时可点“稍后再标”，之后用“下一张未完成”找回。填写署名后修改会自动保存草稿，只有明确保存的记录才导出为结果。

- **E3 识纹**　两人各自在独立的副本中复核同一批图。选主体类别，点图填写位置或手工描述。核对题名支持该类别后可直接引用，也可写馆方说明。存疑或排除时写理由。先做 150 张，各自导出 CSV，核对一致数和类别后再决定是否补看 40 张备用图。
- **E2 晶格、F2 精选**　点一个细节 O，再沿两个不同方向点相同细节 A、B。错行可斜点，检查网格是否对齐，跨多格时填写实际格数。颜色自动分配。无法确认时如实标记待复核。两个任务分别导出 JSONL。

进度保存在当前设备的浏览器里。请勿在同一浏览器中同时编辑同一份文件。换设备、移动目录或清理浏览器数据前，先用“备份”下载当前任务的 JSON，之后选择相同任务和署名恢复。“导出结果”用于交付，E3 表中的空行请保留。

### 收齐标注后检查与计分

把统一标注页导出的 `e2-*.jsonl`、`f2-*.jsonl` 各一份和 `e3-*.csv` 两份按原文件名放入 `var/eval/inbox/`，或用 `--folder` 指定其他目录。每人每组只保留一份最新导出，旧版移到别处。程序不读取浏览器进度和 JSON 备份。

```console
uv run --project services/vision python eval/e3/inbox.py
```

默认逐组只读预检，不调用模型。缺件、多份同组导出、标注不完整或核验失败时报告原因并返回非零状态。E2、F2 依赖 #45 的固定样本和计分器，缺少该改动时只统计收到的张数。E3 单独可查，不依赖 #45。程序无法代替人工确认署名、选区或依据。

按需单独运行已通过预检的一组。E2、F2 重新解纹并核对工作图尺寸，更新 `var/eval/e2/score/<组名>/` 的报告，历史结果如需保留请先另存。E3 按输入指纹续跑。命令不改写标注文件和正式评测汇总。

```console
uv run --project services/vision python eval/e3/inbox.py --run e2
uv run --project services/vision python eval/e3/inbox.py --run f2
node eval/e3/demo.mjs --e3 inbox
```

E3 启动器使用默认 `var/` 中的完整参考库、向量、DINOv2、Qwen3-VL-2B 及 [llama.cpp 和 embed 环境](demo.md)。首次运行先执行 `node eval/e3/demo.mjs --setup`。用 `node eval/e3/demo.mjs --e3 smoke` 可在五张开发图上试跑两组模型，全程不接触正式候选图。启动器仅在本机 19383 端口启动模型，临时密钥由进程传递，退出时关闭模型。正式模式经收件检查后才推理，补采表须另加 `--supplement`。若已按下文另行在 19381 启动模型，也可用 `uv run --project services/vision --group embed python eval/e3/inbox.py --run e3`。

#### 保存失败时

1. 先保留当前页面，点“下载备份”，确认 JSON 文件已经下载。如果已经关掉页面，用原浏览器打开原路径，选择同一任务和批次，填写原署名，检查已完成数和草稿。旧版成功写入的记录可以继续使用。
2. 页面会在普通存储写入失败时改用 IndexedDB。看到“已保存到浏览器备用存储”即可继续。如果显示“进度仅在本页”，请在关闭前备份。
3. 支持本地文件选择的窗口可通过“备份 → 启用文件保存”新建进度文件。每次修改都会写入，等页面出现“已写入”再关闭。文件按任务和署名分别保存，换任务需另选文件。下次打开时，若浏览器进度不完整，可通过“恢复备份”导入这个文件，再新建文件继续保存。

### 生成分发包

队友使用压缩包时无需安装项目、启动服务或配置模型。打包者可先单独生成 `var/eval/guide/label-e3.zip`，无需 #45 的文件，也不会替换已有的整套标注页。

```console
uv run --project services/vision python eval/e3/samples.py --download
uv run --project services/vision python eval/e3/guide.py --e3-only
```

生成全套分发包还需准备 #45 的 `eval/e2/label.py` 和原图，见 E2 说明。已有 E3 原图后执行以下命令。

```console
uv run --project services/vision python eval/e2/label.py --set e2
uv run --project services/vision python eval/e2/label.py --set f2
uv run --project services/vision python eval/e3/guide.py
```

输出到 `var/eval/guide/`。直接打开 `index.html`，或分发全套 `label-guide.zip`、仅识纹 `label-e3.zip`、仅晶格 `label-e2-f2.zip`。压缩包只包含页面、图片和馆方资料，不含初筛标签、模型预测、草稿或标注人记录。标注和导出可离线完成，访问馆方原页需要联网。

### 单独复核补采图

原 190 张的顺序和进度不变。需要补看时，在仓库根目录执行以下命令。首次加 `--download` 只下载本批缺图，之后可省略并离线校验。

```console
uv run --project services/vision python eval/e3/guide.py --supplement --download
```

把 `var/eval/guide/label-e3-supplement.zip` 分给两位复核人。包内只有 4 张大都会 CC0 原图和离线标注页。补采结果、进度文件和备份均以 `supplement-e3-` 开头，单独保存。请勿拿补采 CSV 覆盖原表。

两人独立完成后，再对照[补采来源与疑点](supplement.md)核查分歧。所有初筛记录都是草稿。确认清单、复核记录及数据隔离后，另将两份 `supplement-e3-*.csv` 放入收件目录，在预检和 E3 运行命令中均加 `--supplement`。直接使用 `agree.py` 或 `evaluate.py` 时则加 `--supplement 补采甲.csv 补采乙.csv`。两批分别核对编号、署名和结论，合并查重且只采纳双方一致保留的标签。默认仍仅使用原批 190 张。若本地有 #45 的 E2 清单，还会比对编号、图片地址和摘要。

## 独立测试图候选

12 月 17 日收集了 190 张 CC0 馆藏图。清单 [candidates.jsonl](candidates.jsonl) 的 `suggested_label` 和 `note` 是 AI 辅助初筛建议，全部为 `draft`。尚未经过两人独立复核，不能据此计算 Top-1 或 Top-3。下方的五张 M2 精选图只用于联调。

在仓库根目录运行。首次加 `--download` 下载缺图，已有图片只读校验。单独运行脚本可以离线检查。图片和复核材料放在 `var/eval/e3/`，不进 Git。

```console
uv run --project services/vision python eval/e3/samples.py --download --review
uv run --project services/vision python eval/e3/samples.py
uv run --project services/vision python -m pytest -q eval/e3
```

每张记录保留馆藏编号、题名、馆方文化归属、年代、材质、来源链接、图片地址、许可、下载时间、尺寸和 SHA-256。题名保留原文。首次采集与补下载均限制在每秒 5 次请求以内。若馆方更换图片导致校验失败，先核对原件及许可再更新清单。

| 馆方 | 张数 | 取图和核对依据 |
| --- | ---: | --- |
| [大都会艺术博物馆](https://www.metmuseum.org/hubs/open-access) | 119 | [公开目录](https://github.com/metmuseum/openaccess)的多语种题名，逐件核对接口的藏品号、登录号和 `isPublicDomain`，使用 `primaryImageSmall` |
| [克利夫兰艺术博物馆](https://openaccess-api.clevelandart.org/) | 56 | `share_license_status` 为 `CC0`，使用 `images.web.url`，必要时摘录说明关键词 |
| [芝加哥艺术博物馆](https://api.artic.edu/docs/) | 15 | `is_public_domain` 为真且藏品页标明 CC0，使用馆方 IIIF 图片和题名 |

清单按编号、图片地址和摘要查重，按编号排除检索库和 E2 精选图。E1 开发图为合成图。脚本会打印实际参与字节比对的检索原图数。本次本机核对了全部 1,082 张检索原图和 10 个 E2 编号，未发现交集。不能仅靠文件摘要排除同一物件的不同角度或同套织品，复核时仍需检查。

### 双人复核

两人各自解压离线包，在自己的浏览器打开 `review.html`。本机生成的页面在 `var/eval/e3/review.html`。输入姓名或团队账号后即可逐张复核。选择“保留”时填写类别、图中位置和馆方依据，选择“存疑”或“排除”时填写理由。页面和空表均不预填建议标签。

进度按批次和署名在当前浏览器内保存。用同一文件、浏览器和署名继续时，会定位到第一张未完成的图片。若浏览器禁止本地存储，关闭页面前请先导出 CSV。换设备可用表格软件继续填写导出的 CSV，注意保留 UTF-8 编码、原表头和全部编号。也可手工填写 `review-1.csv` 和 `review-2.csv`，重新生成页面不会覆盖已有表格。请勿把个人复核表放入分发包。

将收齐的两份表保存在 `var/eval/e3/`。下例假设文件名分别是 `e3-a.csv` 和 `e3-b.csv`。第一条命令列出未完成、分歧、双方保留的数量及缺失类别。第二条会额外核对图片摘要、尺寸和检索库重复情况，达标后新建计分文件，不会覆盖原文件。

```console
uv run --project services/vision python eval/e3/agree.py var/eval/e3/e3-a.csv var/eval/e3/e3-b.csv
uv run --project services/vision python eval/e3/agree.py var/eval/e3/e3-a.csv var/eval/e3/e3-b.csv --out var/eval/e3/labels.jsonl
```

每份表由一位复核人填写。程序核对署名、编号和填写完整性，复核人身份及判断依据仍需人工确认。输出只含 `id` 和 `label_id`，仅供推理结束后计分。

- 154 张以馆藏题名为线索，6 张以说明为线索，30 张还需要判断图形对应关系。原始文化归属含日本作品 13 张、韩国作品 5 张，须单独核对是否符合评测范围。龟背纹的 4 张候选都来自这两组。
- 方胜纹 3 张、球路纹 6 张、海水江崖 5 张均需要重点复核。例如[钱纹鼻烟壶](https://www.artic.edu/artworks/17979)和七宝繋图案只能作为连圈结构线索。不能直接把它们归为球路纹。云雷纹、联珠纹、冰裂纹各只有 2 张，若剔除后缺类须补采。
- 两人都填 `keep` 且类别一致后才可纳入。分歧、`unsure`、看不清主体或资料不支持的样本先搁置。最终再检查 150 至 200 张、覆盖全部 24 类和数据集隔离，固定标签后再运行模型。模型输入不得包含馆藏信息或建议标签。

### 先复核 150 张

在两人开始前生成同一份分批页面，连同 `images/` 一起分发。两人分别打开 `priority.html`，独立完成首批 150 张后各自导出 CSV。保留全部编号，备用图的行可以留空。先用上面的 `agree.py` 看一致数量和缺类，再按相同顺序补看备用的 40 张。若全部复核后仍缺图或缺类，需要补采。

```console
uv run --project services/vision python eval/e3/samples.py --priority
```

分批时按初筛建议类别轮流取样，再按编号摘要打散各批。首批覆盖所有候选类别，最终类别以人工复核为准。页面不显示建议，不预填答案。两种页面使用相同的图片编号，复核表可交叉核对。

## 本机双组评测

准备参考图库、索引和本地 DINOv2 权重。按[本机模型说明](../e1/README.md)启动端口 19381 的 `qwen3-vl-2b`。若服务启用了鉴权，仅在评测进程中把对应的临时密钥传给 `E3_LOCAL_KEY`。脚本只访问本机回环地址，不读取团队模型配置。第一条命令只在五张精选图上试跑两组，不计算准确率。第二条命令核对两位复核人的表和图片，至少有 150 张一致保留且覆盖 24 类才运行。

```console
uv run --project services/vision --group embed python eval/e3/evaluate.py --smoke
uv run --project services/vision --group embed python eval/e3/evaluate.py --reviews var/eval/e3/e3-a.csv var/eval/e3/e3-b.csv
```

正式评测对同一批整图使用相同的像素处理和 JPEG 编码。完整组按识纹服务检索相似馆藏、提供分类表并识别。纯视觉组只看图片和通用指令，最多输出三个中文名称，推理后按标准名称精确匹配。近义词可能因此判错，未匹配的名称保留原名次。两组均不向模型传入待测图的馆藏资料、初筛建议或人工答案。

结果保存在 `var/eval/e3/runs/` 下，预演和正式评测分别放入 `smoke/` 和 `formal/`。每图每组完成后保存进度，服务中断后可用相同命令续跑。更换服务端推理参数时请先另存原结果目录。正式报告 `results.json` 包含各组的 Top-1、Top-3 命中数、比例、逐图预测和前三均未命中的样本。表外、空结果和格式错误计入分母。纯视觉组的 `model_names` 为模型生成的原始名称。完整组 Top-3 的目标是 85%。

## 精选图识纹验收

演示机启动、跨机器导入和断网回放见[本机演示与资源交接](demo.md)。如果已拿到演示包，直接导入即可。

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

预热后关闭模型，在不设置视觉模型的终端中用 `pnpm dev` 启动，按[页面步骤](../../apps/web/src/features/analyze/README.md)回放。演示机须保留本机索引、`var/cache/` 和 `var/files/`。换机器时用[导入命令](demo.md)重建缓存，识纹算法或索引变更后需重新预热。普通上传会重新编码且缺少原件编号，不能代替“试用精选图”。离线时可看缩略图，打开博物馆网站仍需联网。

## X 光播放复核

Windows Edge 无头模式加载生产构建，连接无视觉模型配置的实际服务，在阻止外部请求的条件下从精选图入口走到工作台。前四张视口为 1280 × 900，最后一张为 390 × 844。用 `requestAnimationFrame` 逐步记录时间戳，每步平均帧率按帧间隔数除以首末时间差计算。逐一核对缓存提示、七步顺序、图片加载、横向溢出及设计存储中的识纹和解纹编号。

五张图都提供花回四角。没有检出可靠对称操作时显示提示，旋转中心、镜像和滑移轴另用带坐标的页面用例验证。实测数据、环境限制和误判见[评测汇总](../RESULTS.md)。
