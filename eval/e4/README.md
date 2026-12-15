# E4 纹谱 Agent 评测

在仓库根目录执行 `pnpm setup`，然后运行 `pnpm eval:e4 --llm mock`（默认）或 `pnpm eval:e4 --llm http`。终端打印每组进度和汇总。单元测试用 `pnpm exec vitest run eval/e4`。全仓 `pnpm check` 不启动评测命令。

## 复现 2026-12-15 全量评测

[gpt-6.3-astra 结果与复核](results/2026-12-15-gpt-6.3-astra.md) · [逐条 CSV](results/2026-12-15-gpt-6.3-astra.csv)

当日全量使用 [#23](https://github.com/ninjaz0/WenAIssance/pull/23) 的超时设置和 [#24](https://github.com/ninjaz0/WenAIssance/pull/24) 的新提示词。评测程序可单独运行。要重建当日的运行代码，可在单独的干净克隆中取出以下三个版本。两条 `git restore` 只替换本次使用的代理和提示词文件。

```sh
git fetch origin b6740a2278e3c3d11702fe0e0effed6b58c6f54e f578d0aec2524d6330ccbcd76d4d83d24d862a03 19234191736c80314f2e27ca2fd987e04a909f6f
git switch --detach b6740a2278e3c3d11702fe0e0effed6b58c6f54e
git restore --source=f578d0aec2524d6330ccbcd76d4d83d24d862a03 -- services/vision/app/core/llm.py services/vision/app/core/settings.py
git restore --source=19234191736c80314f2e27ca2fd987e04a909f6f -- packages/agent/src/prompt.ts
pnpm setup
```

1. 按根目录 `.env.example` 在本机配置模型服务地址与密钥。设置 `LLM_TEXT_MODEL=gpt-6.3-astra`、`LLM_TIMEOUT=180`、`DAILY_BUDGET=600`，本地同机运行时留空 `VITE_API_BASE` 和 `ACCESS_CODE`。不要提交 `.env`。
2. 在仓库根目录启动服务，执行 `uv run --directory services/vision uvicorn app.main:app --host 127.0.0.1 --port 8000`。可在另一终端执行 `uv run --directory services/vision python -m app.ping` 检查 text 通道。连通检查还会调用 vision，单独计费。
3. 在另一终端从同一仓库根目录执行下方试跑或全量命令。真实模型结果会波动。全量用单独的空前缀开始，勿混入子集或旧提示词结果。长任务可交给后台进程运行，保存标准输出和错误到 `var/e4/` 下的日志。
4. 复现新增的两项指标时，使用本 README 对应的 E4 代码。原始运行版本 `b6740a2` 还没有这两列。若按上面步骤重建了原始版本，可在该独立克隆中执行以下命令更新评测程序并离线汇总。已有当前版本和完整 `var/e4/full.jsonl` 时只需执行最后一行，无需启动服务。若有缺组，会请求模型补齐。只有仓库内的结果 CSV 时可核对逐条得分，无法还原原始响应。

```sh
git fetch origin refs/pull/25/head
git restore --source=FETCH_HEAD -- eval/e4
pnpm eval:e4 --llm http --out full --resume
```

## 子集试跑

```sh
pnpm eval:e4 --llm mock --limit 3
pnpm eval:e4 --llm http --only structure-08,color-06,motif-06,craft-04,invalid-02 --out trial2 --resume
```

`--only` 按逗号分隔的编号顺序选择指令。编号为空、重复或不存在时，在请求模型前报错。`--limit N` 取前 N 条，N 必须为正整数。两者同时使用时先选编号再截取，超出可用条数时取全部已选指令。每条仍跑开启和关闭反馈两组，选 5 条需 10 至 40 次请求，故障重试和连通性检查另计。

## 结果与断点续跑

```sh
pnpm eval:e4 --llm http --out full --resume
```

- `--out` 指定 `var/e4/` 下的文件名前缀，使用字母或数字开头，可含连字符和下划线，不带路径和扩展名。省略时全量用 `<模式>`，指定任一筛选参数时用 `<模式>-trial`。**不带 `--resume` 会清空同名前缀的 JSONL，重新评测。** 同一前缀只供一个进程写入，换模型、提示词或指令集请换前缀。
- 每条指令先开反馈（`feedback`）再关反馈（`control`），每完成一组立即向 `<前缀>.jsonl` 追加一行。首次运行即可带 `--resume`，中断后重跑同一命令。按编号和组别跳过已有结果（包括 `infra_error`），只重做未完成的组。末尾写到一半的 JSON 行会丢弃并提示，发现重复分组、模式不符或中间行损坏则停止。
- 结束时从 JSONL 读取本次所选指令的两组结果，生成同名前缀的 `.md` 与 `.csv`。全部已完成时用同一命令加 `--resume` 可离线重新汇总。
- 每行包含模式、编号、组别、计分字段、提交或回滚状态、重试次数 `retries`。每轮记录轮号、模型、耗时（毫秒）、操作数 `opCount`、用量和错误。仅保留出错轮或未达预期组的 AI 原文，不保存请求体和请求头。文件供本地排查。
- HTTP 5xx、请求超时或网络中断时从原谱重跑当前组，最多重试 2 次。中断尝试的原因和各轮请求单列在 `failedAttempts`，统计请求和用量时也要计入，缺失用量记为未知。只对最后完成的尝试计分。三次尝试都失败时标为 `infra_error`，接着跑下一组。鉴权、配额等不可重试的服务错误会停止评测，修复后可续跑。

## 运行条件

- **mock 只验证流程，数字没有模型评测意义。** [脚本](mock.ts) 按编号返回预写操作，`structure-06`、`structure-08`、`craft-04` 必须看到相应诊断才补齐操作。六条故意违规的脚本始终重复原请求，检查器实际拦截，Agent 用尽轮次回滚。
- **http 会调用 A 的模型代理。** 读取环境变量或根目录未提交的 `.env`，`VITE_API_BASE` 应为服务的绝对地址，默认 `http://127.0.0.1:8000`。可设 `ACCESS_CODE`。仅使用 `/api/llm/chat`，模型位为 `text`。不含故障重试时全量需要 80 至 320 次请求，请先核对服务预算。
- [指令集](instructions.yaml) 由 AI 辅助编写。每条引用 `contracts/fixtures/wenpu/` 中一份起始纹谱。两组按相同顺序使用相同原谱、中文指令和 4 轮上限。模型看不到期望断言。对照组发送前用 `isCheckerMessage` 移除以 `【检查器诊断】` 开头的 `user` 消息，包括原谱和候选的诊断。模拟模型也按同一前缀识别反馈，消息不带 `name` 字段。仍执行同样的检查并保留上轮模型原文、重试要求、解析和执行错误。两组独立请求，真实模型输出可能有随机性。

## 计分口径

开、关反馈分别统计 `infra_error` 数，故障组不进入模型指标的分母，不影响另一组计分。全部故障时 Markdown 的模型指标显示“无有效样本”，CSV 对应项留空。网络重试不算修复轮数。独立的检查器测试每次都运行。

| 指标 | 算法 |
| --- | --- |
| 最终通过率 | 达成期望的指令数除以本组指令数。34 条普通指令要求成功提交且所有 JSON 指针的值与期望相等。6 条故意违规要求至少一轮实际命中指定的 error 规则、位置和建议值，包括布尔值 false。 |
| 首轮通过率 | 第一轮就达成上述期望的指令占比。负例首轮被正确拦截可得分，即使后来修正或回滚。 |
| 平均修复轮数 | 每条实际调用轮数减一，再按本组全部指令求平均。失败和回滚的重试也算入。 |
| 违规输出率 | 含 error 的候选数除以实际完成检查的候选数。一个候选触发多条规则只计一次。解析或应用失败没有可检查候选，不计入分母。 |
| 违规未落地率 | 仅统计故意违规指令。从 JSONL 读取最终状态，回滚或提交轮检查无 error 的有效组数除以该条件下的有效组数。中间轮的违规仍计入违规输出率。 |
| 检查器确定性拦截 | 对全部 6 条预写违规操作，逐条在原谱上执行 `applyOps` 和 `check`，计算实际命中指定 error 规则、路径和建议值的比例。无需模型，开关反馈共用这一次检查。 |

报告同时列出整体、普通指令和故意违规三组，以便单独查看编辑成功率和拦截效果。负例需实际命中预期诊断。模型用 `ops: []` 保留原谱时，候选仍计入检查数量，仅在说明里指出冲突不得分。普通指令只判定列明的字段，不评判未列出的副作用或美观程度。

判断违规是否落地时，先看有没有回滚，再看提交轮的检查结果。先前已出现 error 的，区分拦截后修正与回滚。未触发拦截、末轮操作数为 0 的，记为模型保留原谱。旧 JSONL 缺少操作数时，仅在保存的原文明确给出空操作数组时如此归类。其余合规提交和其他回滚单列。两项新增指标均不改变严格得分。

CSV 先按整体、普通指令和故意违规汇总，接着是每条指令的结果。末尾按开启、关闭反馈各追加两列。故意违规的明细以 1 或 0 表示该条是否满足相应指标，其他类别留空。比例列使用 0 到 1 的数值，无可检查候选时违规输出率留空。Markdown 显示百分比和分子、分母。

`--only` 和 `--limit` 只筛选模型指令。即使未选择负例，仍保留“故意违规（0）”汇总行，模型指标留空，检查器确定性拦截汇总始终覆盖全部 6 条。可用 `pnpm exec vitest run eval/e4/invalid.test.ts` 离线验证这两项指标。
