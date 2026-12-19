# E1 合成基准

在仓库根目录完成 `pnpm setup` 后运行。默认只使用本机，不消耗模型额度。

```console
uv run --project services/vision python eval/e1/run.py
```

首次运行调用纹谱引擎生成正式集，随后按图和条件保存预测。中途中止可以用同一命令续跑。正式集使用种子 20261217，与 12 月 16 日的开发集分开。需要重新渲染时运行以下命令。

```console
uv run --project services/vision python eval/e1/synth.py --name benchmark --seed 20261217 --per-group 60 --per-frieze 10 --per-rosette 10
```

## 带饰草稿复核

运行 `uv run --project services/vision python eval/e1/frieze-drafts.py`。复用正式集原图和同一退化方法，逐张向本机解纹接口提交 70 张带饰的两档输入。只给判成带饰的结果运行 TypeScript 契约、纹谱检查器和 PNG 渲染，包含群名判错或留空的结果。以接口返回的循环单元为参照，要求无错误级诊断、尺寸相同、像素完全不透明，且 1 减去 RGB 平均绝对差除以 255 不低于 0.95。未检出的样本单独记录，群名和构成仍按完整分母计分。

逐图结果写入 `var/eval/e1/benchmark/frieze-drafts.json`。这项检查反映草稿能否还原提取出的单元，原图周期和群名是否正确须另查 E1 报告。

## 开发集筛选

对已有的 12 月 16 日开发集运行 `uv run --project services/vision python eval/e1/dev.py --name dev --only p4g`，只评测编号以 `p4g` 开头的样本。筛选结果写入开发集目录的 `results-filtered.json`，全量结果保留在 `results.json`。空前缀或没有匹配项时返回退出码 2，两个文件都不会改写。

## 本机双模型对照

在仓库根目录运行下列命令。本机模型请求只访问回环地址，忽略团队模型地址与密钥，日志单独写入 `VAR_DIR` 下的 `eval/e1/local/logs/llm-usage.jsonl`。本机推理不占用服务端的每日额度，远端评测仍受 `DAILY_BUDGET` 限制。服务关闭时可以用完整的本机预测重建报告。首次运行或缓存不全时需先启动模型，连接失败会停止并保留进度。

```console
uv run --project services/vision python eval/e1/run.py --local
```

`--local` 按顺序使用下表的别名和端口。需要自定义时用两组 `--model 名称 --local-port 端口` 替换 `--local`。服务须支持 OpenAI 兼容的视觉输入与 JSON Schema 输出，响应中的模型名须与别名一致。若启用鉴权，只在评测进程中把本机服务的临时密钥传给 `E1_LOCAL_KEY`。

| 模型与权重版本 | 别名 | 端口 | 视觉投影文件 | 上下文 |
|---|---|---:|---|---:|
| [Qwen3.5-0.8B Q4_K_M](https://huggingface.co/unsloth/Qwen3.5-0.8B-GGUF/tree/6ab461498e2023f6e3c1baea90a8f0fe38ab64d0) | qwen35-08b | 19382 | mmproj-F16.gguf | 8192 |
| [Qwen3-VL-2B-Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct-GGUF/tree/52d6c8ffea26cc873ac5ad116f8631268d7eb503) | qwen3-vl-2b | 19381 | mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf | 16384 |

本次使用 [llama.cpp b13065](https://github.com/ggml-org/llama.cpp/releases/tag/b13065) 的 CUDA 12.4 版。可将权重放在 `var/models/<别名>/` 下，准备仅本机可读的临时密钥文件，分别启动两个进程。显存不足时可以分次运行，第一组预测完成后切到第二个模型，重跑同一条评测命令即可。权重、密钥和运行时文件不入库。

```console
llama-server --host 127.0.0.1 --port 19382 --no-webui --alias qwen35-08b -m var/models/qwen35-08b/Qwen3.5-0.8B-Q4_K_M.gguf --mmproj var/models/qwen35-08b/mmproj-F16.gguf --api-key-file var/m2-local/key -ngl 99 -t 4 --parallel 4 --ctx-size 8192 --image-max-tokens 256 --image-min-tokens 64 --cache-ram 384 --reasoning off --temp 0 --seed 20261217
llama-server --host 127.0.0.1 --port 19381 --no-webui --alias qwen3-vl-2b -m var/models/qwen3-vl-2b/Qwen3VL-2B-Instruct-Q4_K_M.gguf --mmproj var/models/qwen3-vl-2b/mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf --api-key-file var/m2-local/key -ngl 99 -t 4 --parallel 4 --ctx-size 16384 --image-max-tokens 256 --image-min-tokens 64 --cache-ram 384 --reasoning off --temp 0 --seed 20261217
```

- 两个模型收到相同的合成图字节、选项表、文字定义和结构化输出约束。请求不包含文件名或标签。温度为 0，输出上限为 64 个 token。预测指纹包含模型地址、别名、提示词和本机请求参数（温度、输出上限、输出格式）。更换权重或服务端推理配置时仍需切换别名。续跑时会校验预测结构，只重算缺失或损坏的记录。两个字段均为 `null` 表示弃答，计入错例，不计入错误响应。
- `--quick` 每个群取一张，两档共 76 张次。正式运行每个模型 2320 张次，双模型合计 4640 次。两种模式共用逐图预测。
- `--jobs` 控制解纹进程数，`--model-jobs` 控制单个本机模型的请求并发。默认分别为 4 和 1，实测使用 6 和 4。只给出多个 `--model` 而不指定端口会调用服务端配置的供应商，可能产生费用，本次未使用。
- 单独测试评测逻辑可运行 `uv run --project services/vision python -m pytest eval/e1/test_benchmark.py`。与 E2 一起验证时运行 `uv run --project services/vision python -m pytest eval/e1 eval/e2`，两个目录的顺序可以互换。

## 统计方法

17 个壁纸群各 60 张，7 个带饰群各 10 张，团花 C2 至 C8、D2 至 D8 各 5 张，共 1,160 张。带饰只沿水平方向重复，截取一个花回高度。每张图保留原始 PNG，再按样本编号固定随机种子产生一张退化图。顺序为水平或垂直方向 3 至 9 度的透视变化、四边各裁去 5% 至 12%、高斯模糊、叠加标准差 5 的高斯噪声、JPEG 质量 65 压缩。

构成和群名分别计数。群名正确要求构成也正确，避免把壁纸和带饰中同名的 p1、p2 混为一类。空值、未知构成及错误均计入分母。

双模型结果在 `var/eval/e1/benchmark/full/` 下，快速模式在同级 `quick/` 下。只跑解纹时写入各自的 `algorithm/` 子目录，保留上次完整对照。结果表见 `results.md`，逐例错误见 `failures.json`。每个系统每档分别生成构成和群名两个 CSV 混淆矩阵，行是真值，列是预测。逐图预测在 `predictions/` 下按图集和系统分开保存。实测结果与局限见[评测汇总](../RESULTS.md)。
