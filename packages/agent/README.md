# 纹谱 Agent

在仓库根目录运行 `pnpm setup`，再运行 `pnpm exec vitest run packages/agent`。单元测试只使用脚本化模型和模拟请求。根目录的 `pnpm check` 也会检查这个包。

调用方在工作区声明 `@wenaissance/agent` 依赖，传入已经过 `parse` 校验的纹谱和模型函数。以下示例可接已有的 `wenpu`、`kb` 和 `llm`。

```ts
import { runAgent } from "@wenaissance/agent";

const result = await runAgent({ wenpu, instruction: "把主层换为 p4m", kb, llm });
if (result.log.status === "rolled_back") console.warn(result.log.reason);
console.log(result.wenpu, result.log.rounds);
```

## 每轮如何处理

1. [中文提示词](src/prompt.ts) 从纹谱契约的 `$defs.op.oneOf` 提取操作名、参数及必选关系。它附上 `toText` 的原谱摘要和 `verified.status === "verified"` 的条目。检查器也只收到这些条目。原谱或候选的诊断用单独的 `user` 消息传递，以 `【检查器诊断】` 开头，保留规则号、位置、级别、原文和建议值。消息不带 `name` 字段，兼容拒绝该字段的代理。E4 对照组用 `isCheckerMessage` 按角色和前缀移除诊断。
2. 要求模型只返回 JSON 对象 `{ ops: Op[], note?: string }`。遇到代码围栏或前后说明时，解析首个完整的顶层对象，日志保留原文。对象不完整、JSON 无效或包含多余的顶层字段时仍会重试。逐条用契约校验操作，调用 `applyOps`、`renderTile` 和 `check`。编译只生成内存中的 SVG，不读取图片或请求网络。
3. 每轮都提交**完整的新操作序列**，从最初的输入重放。这样删除、插入和下标移动只会执行一次，后续方案也能撤掉失败的改动。重试时附上一轮原文和错误信息。出现 error 才需要修复业务规则，warning 和 hint 随结果返回。JSON、契约、执行或编译错误单独记在 `round.error`，不编造规则编号。
4. 默认最多 4 轮，`maxRounds` 可传正整数。成功时只提交通过的整批操作，`applyOps` 用 `actor: "ai"` 追加一步及完整操作区间，保留原有历史。模型名优先取返回的 `model`，缺失时取请求的 `text`。步骤还记录 UTC 时间和可选说明。失败候选只保留在日志里。
5. 耗尽轮数时返回原纹谱、空 `ops` 和末轮候选的诊断。若末轮无法形成候选，诊断为空，原因见 `log.reason`。请用 `log.status` 判断是否回滚。模型服务抛错时直接向调用方传播，避免重复请求消耗配额，输入纹谱保持不变。

`log.rounds` 按时间记录请求摘要、模型名、原始输出、解析后的操作、诊断、错误、耗时（毫秒）和服务提供的用量。展示原文及说明时需标明 AI 生成。日志可能含用户输入和模型文本，包本身不落盘。通过检查只表示候选可执行且无 error，指令是否满足由 E4 另做断言。

可传入 `onRound(round)`。每次收到模型回复并处理完毕后，回调都会拿到该轮的独立日志快照，包括未通过的轮次。如果后续请求抛错，调用方仍可展示已收到的记录。未收到回复的请求不会生成一条空记录。

可用 `beforeRender(candidate)` 在应用操作后、展开和检查候选前预估绘制量。返回非空的拒绝原因会立即回滚，不再请求模型。该轮的操作和原因保存在 `round.ops` 和 `round.error` 中，并通过 `onRound` 和返回日志交给调用方。

## TODO

- 生成器参数表应从 wenpu 导出元数据生成，目前手写，wan 合入 style 后需同步。

## HTTP 适配器

每次运行可新建一个 `AbortController`，通过 `createHttpLlm({ baseUrl, accessCode, signal: controller.signal })` 绑定该次运行的全部请求，调用 `controller.abort()` 后由调用方捕获 `runAgent` 传出的 `AbortError`。

浏览器同源时用 `createHttpLlm({ accessCode })`，Node 调用方传入带协议的服务地址，例如 `createHttpLlm({ baseUrl: "http://127.0.0.1:8000", accessCode })`。只向 A 的 `POST /api/llm/chat` 发送请求，有访问码时加 `X-Access-Code`。请勿把模型供应商的密钥交给前端。

请求携带模型位 `text`、消息数组和 `response_format: { type: "json_object" }`。服务需返回 `choices[0].message.content`，有实际模型名和用量时由 `model` 与 `usage` 透传。适配器也可单独发送模型位 `vision` 的文本请求。BASE 错误对象的 `error.code`、`error.message` 映射为 `LlmHttpError.code` 和 `.message`，`.status` 是 HTTP 状态。网关错误缺少标准对象时使用 `HTTP_状态码`，成功状态但响应结构错误时使用 `INVALID_RESPONSE`。网络异常原样抛出。
