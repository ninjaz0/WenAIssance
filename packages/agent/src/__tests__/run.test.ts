import {
  type KbEntry,
  type Op,
  schemas,
  validateWenpu,
} from "@wenaissance/contracts";
import * as engine from "@wenaissance/wenpu";
import { parse, toText } from "@wenaissance/wenpu";
import { expect, it, vi } from "vitest";
import derived from "../../../../contracts/fixtures/wenpu/derived.json" with {
  type: "json",
};
import generators from "../../../../contracts/fixtures/wenpu/generators.json" with {
  type: "json",
};
import raster from "../../../../contracts/fixtures/wenpu/minimal-raster.json" with {
  type: "json",
};
import { type ChatRequest, type ChatResponse, runAgent } from "../index.ts";
import { editFormat } from "../layer-format.ts";
import { describeCraft, systemPrompt } from "../prompt.ts";

const wenpu = parse(generators);
const instruction = "把墨色改为 #364A50";
const color: Op = { op: "set_color", color: "ink", hex: "#364A50" };

function scripted(...outputs: (string | Op[])[]) {
  return vi.fn(async (_request: ChatRequest): Promise<ChatResponse> => {
    const next = outputs.shift();
    if (next === undefined) throw new Error("额外的模型调用");
    const content =
      typeof next === "string" ? next : JSON.stringify({ ops: next });
    return { choices: [{ message: { content } }] };
  });
}

it("首轮通过，保留历史和模型用量，并用真实模型名登记本批每条操作", async () => {
  const original = parse(derived);
  const before = structuredClone(original);
  const ops = [
    color,
    { op: "set_gen_param", motif: "flower", params: { n: 12 } },
  ];
  const raw = JSON.stringify({ ops, note: "换色并增加花瓣" });
  const llm = scripted().mockResolvedValueOnce({
    model: "demo-1",
    choices: [{ message: { role: "assistant", content: raw } }],
    usage: { total_tokens: 120 },
  });
  const result = await runAgent({
    wenpu: original,
    instruction: "换色并改成十二瓣",
    llm,
  });
  expect(result).toMatchObject({
    rounds: 1,
    passedFirstTry: true,
    ops,
    log: { status: "passed" },
  });
  expect(result.wenpu.palette[1].hex).toBe("#364A50");
  expect(result.wenpu.motifs.flower.params).toMatchObject({ n: 12 });
  expect(validateWenpu(result.wenpu)).toBe(true);
  expect(result.wenpu.provenance.ops).toEqual([
    ...before.provenance.ops,
    ...ops,
  ]);
  expect(result.wenpu.provenance.ai).toEqual([
    ...before.provenance.ai,
    {
      ops: [18, 20],
      note: "换色并增加花瓣",
      model: "demo-1",
      at: expect.stringMatching(/Z$/),
    },
  ]);
  expect(original).toEqual(before);
  expect(result.log.rounds).toHaveLength(1);
  expect(result.log.rounds[0]).toMatchObject({
    request: { model: "text", wenpuId: original.id },
    raw,
    ops,
    model: "demo-1",
    diagnostics: result.diagnostics,
    usage: { total_tokens: 120 },
  });
  expect(result.log.rounds[0].elapsedMs).toBeGreaterThanOrEqual(0);
});

it("S001 原样回传，第二轮从原谱重放，删除只生效一次，缺省模型取 text", async () => {
  const group: Op = { op: "set_group", layer: "main", group: "p4m" };
  const remove: Op = { op: "remove_item", layer: "main", index: 1 };
  const invalid: Op[] = [
    remove,
    group,
    { op: "set_centered", layer: "main", centered: true },
  ];
  const llm = scripted(invalid, [remove, group]);
  const result = await runAgent({
    wenpu,
    instruction: "去掉回纹，换成 p4m",
    llm,
  });
  const [failure, success] = result.log.rounds;
  const error = failure.diagnostics.find((d) => d.rule === "S001");
  expect(error).toMatchObject({ level: "error", suggest: false });
  const messages = llm.mock.calls[1][0].messages;
  expect(messages).toContainEqual({ role: "assistant", content: failure.raw });
  expect(messages.every((m) => !("name" in m))).toBe(true);
  expect(
    messages.find((m) => m.content.startsWith("【检查器诊断】"))?.content,
  ).toContain(JSON.stringify(error));
  expect(success.request.rules).toContain("S001");
  expect(result).toMatchObject({
    rounds: 2,
    passedFirstTry: false,
    ops: [remove, group],
  });
  expect(result.wenpu.layers[0].items).toHaveLength(1);
  expect(result.wenpu.provenance.ai).toMatchObject([
    { model: "text", ops: [0, 2] },
  ]);
  expect(result.wenpu.provenance.ops).toEqual([remove, group]);
  expect(wenpu.provenance.ops).toEqual([]);
});

it("从 json 代码围栏读取操作并保留原始输出", async () => {
  const raw = [
    "```json",
    JSON.stringify({ ops: [color] }, null, 2),
    "```",
  ].join("\n");
  const result = await runAgent({ wenpu, instruction, llm: scripted(raw) });
  expect(result).toMatchObject({ passedFirstTry: true, ops: [color] });
  expect(result.log.rounds[0].raw).toBe(raw);
});

it("忽略前后说明，只读取第一个完整对象，字符串里的引号和花括号不影响边界", async () => {
  const note = '墨色改为 "深蓝"，保留 } 和 \\';
  const raw = `根据要求做了修改。\n${JSON.stringify({ ops: [color], note })}\n已完成。示例 {"ops":[]}`;
  const result = await runAgent({ wenpu, instruction, llm: scripted(raw) });
  expect(result).toMatchObject({ passedFirstTry: true, ops: [color] });
  expect(result.wenpu.provenance.ai[0].note).toBe(note);
});

it.each([
  ["{ops:", "JSON"],
  ['输出如下 {"ops":[{"op":"set_group"}]', "JSON"],
  ['[{"ops":[]}]', "契约"],
  ['{"ops":[{"op":"set_color","color":"ink","hex":"#123"}]}', "/ops/0/hex"],
  ['{"ops":[{"op":"set_group","group":"p4m"}]}', "layer"],
  ['{"ops":[{"op":"change_all"}]}', "/ops/0"],
  ['{"ops":[],"wenpu":{}}', "契约"],
  ['{"ops":[],"note":1}', "/note"],
  ['{"ops":{}}', "/ops"],
])("解析错误带回模型，拒绝 %s", async (raw, reason) => {
  const llm = scripted(raw, [color]);
  const result = await runAgent({ wenpu, instruction, llm });
  expect(result).toMatchObject({
    ops: [color],
    rounds: 2,
    passedFirstTry: false,
  });
  expect(result.log.rounds[0]).toMatchObject({
    raw,
    ops: [],
    error: expect.stringContaining(reason),
  });
  expect(llm.mock.calls[1][0].messages.at(-1)?.content).toContain(reason);
});

it("applyOps 报错后回传操作位置和原因，丢弃同批先前的改动", async () => {
  const invalid: Op[] = [
    { op: "set_repeat", w: 160, h: 160 },
    { op: "remove_item", layer: "main", index: 9 },
  ];
  const llm = scripted(invalid, [color]);
  const result = await runAgent({ wenpu, instruction, llm });
  expect(result.wenpu.repeat).toEqual(wenpu.repeat);
  expect(result.log.rounds[0].ops).toEqual(invalid);
  expect(llm.mock.calls[1][0].messages.at(-1)?.content).toMatch(
    /ops\[1\].*remove_item.*越界/,
  );
  expect(result.ops).toEqual([color]);
});

it("连续四轮违反 C002 时回滚，候选诊断和建议值只留在结果与日志中", async () => {
  const invalid: Op[] = [
    { op: "set_craft", craft: { process: "rotary", screen_mm: 640 } },
    { op: "set_repeat", w: 80, h: 79 },
  ];
  const llm = scripted(invalid, invalid, invalid, invalid);
  const result = await runAgent({
    wenpu,
    instruction: "圆网周长 640，花回高度 79",
    llm,
  });
  expect(llm).toHaveBeenCalledTimes(4);
  expect(result.wenpu).toBe(wenpu);
  expect(result).toMatchObject({
    rounds: 4,
    ops: [],
    passedFirstTry: false,
    log: { status: "rolled_back", reason: expect.stringMatching(/回滚.*C002/) },
  });
  expect(result.log.rounds).toHaveLength(4);
  for (const round of result.log.rounds) {
    expect(round.diagnostics).toContainEqual(
      expect.objectContaining({ rule: "C002", suggest: 80 }),
    );
    expect(round.ops).toEqual(invalid);
  }
  expect(result.diagnostics).toEqual(result.log.rounds[3].diagnostics);
});

it("提示词把字符串 id 和数字下标分开，按当前原谱列出引用范围", () => {
  const prompt = systemPrompt(parse(derived), []);
  expect(prompt).toContain("layer、motif、color 都填字符串 id");
  expect(prompt).toContain(
    '{"op":"set_group","layer":"demo-layer","group":"p2"}',
  );
  expect(prompt).toContain("实际 id 以当前原谱为准");
  expect(prompt).toContain("index 是从 0 开始的整数下标");
  expect(prompt).toContain(
    JSON.stringify({
      layer: ["ground", "main"],
      motif: ["fret", "flower"],
      color: ["paper", "ink"],
    }),
  );
  expect(systemPrompt(parse(raster), [])).toContain('"motif":["diamond"]');
});

it("工艺字段沿用契约说明，process 的示例值和显式枚举都能传给模型", () => {
  const fields = schemas.wenpu.$defs.craft.properties;
  const prompt = systemPrompt(wenpu, []);
  for (const [name, field] of Object.entries(fields)) {
    expect(prompt).toContain(`${name}（${field.type}`);
    expect(prompt).toContain(field.description);
  }
  expect(prompt).toContain("rotary、flat、digital");
  const process = {
    ...fields.process,
    description: "工艺",
    enum: ["test-a", "test-b"],
  };
  expect(describeCraft({ process })).toContain(JSON.stringify(process.enum));
});

it("卍字提示词区分旧谱和新建，给出各形制的臂长及连续铺排条件", async () => {
  const llm = scripted([color]);
  await runAgent({ wenpu, instruction, llm });
  const prompt = llm.mock.calls[0][0].messages[0].content;
  for (const text of [
    "wan(style,arm,stroke,direction)",
    "省略 style 时沿用 legacy",
    '新建用 {"style":"linked","arm":25,"stroke":8}',
    "linked 折后主笔长 14–25（默认 25）",
    "framed 第一折长度 14–26（默认 25）",
    "legacy 第一折长度 14–26（默认 20）",
    "linked 用 p1 开带心",
    "framed 用 p1 关带心",
    "legacy 用 p4 关带心",
  ])
    expect(prompt).toContain(text);
});

it("四合如意提示词给出适用于整个中瓣高度范围的尺寸", async () => {
  const llm = scripted([
    {
      op: "replace_motif",
      motif: "flower",
      def: {
        kind: "gen",
        gen: "ruyi_cloud",
        params: { style: "head", peak: 28, stroke: 9 },
        fills: ["ink"],
      },
    },
  ]);
  const result = await runAgent({
    wenpu,
    instruction: "把团花换成如意云头",
    llm,
  });
  expect(result.passedFirstTry).toBe(true);
  const prompt = llm.mock.calls[0][0].messages[0].content;
  expect(prompt).toContain("ruyi_cloud(style,peak,stroke)");
  expect(prompt).toContain("peak 为中瓣高度 16–28");
  expect(prompt).toContain("size 为单元宽的 17/40");
  expect(prompt).not.toContain("7/16");
});

it("提示词带契约操作清单、原谱摘要、当前诊断和已核验条目，警告不阻塞", async () => {
  const entry: KbEntry = {
    version: "0.1",
    id: "test",
    name: "测试已核验",
    aliases: [],
    category: "测试",
    definition: "已核验定义",
    meaning: "",
    combos: [],
    periods: [],
    carriers: [],
    structures: [],
    usage_hint: null,
    citations: ["测试引文"],
    examples: [],
    verified: { status: "verified", by: "test", date: "2026-12-15" },
  };
  const draft: KbEntry = {
    ...entry,
    id: "hidden",
    name: "草稿名称",
    verified: { by: null, date: null, status: "draft" },
  };
  const original = parse(raster);
  const llm = scripted([color]);
  const result = await runAgent({
    wenpu: original,
    instruction,
    kb: [draft, entry],
    llm,
  });
  const request = llm.mock.calls[0][0];
  const system = request.messages[0];
  expect(system.role).toBe("system");
  for (const { properties } of schemas.wenpu.$defs.op.oneOf) {
    expect(system.content).toContain(`${properties.op.const}(`);
  }
  expect(system.content).toContain(toText(original));
  expect(system.content).toContain("已核验定义");
  expect(JSON.stringify(request)).not.toContain("草稿名称");
  expect(request.messages.every((m) => !("name" in m))).toBe(true);
  expect(
    request.messages.find((m) => m.content.startsWith("【检查器诊断】"))
      ?.content,
  ).toContain("C004");
  expect(result.log.rounds[0].request.kbIds).toEqual(["test"]);
  expect(result.passedFirstTry).toBe(true);
  expect(result.diagnostics.some((d) => d.rule === "C004")).toBe(true);
});

it("遵守自定义轮数，解析失败也回滚，不伪造规则号", async () => {
  const llm = scripted("bad");
  const result = await runAgent({ wenpu, instruction, llm, maxRounds: 1 });
  expect(result.log).toMatchObject({
    status: "rolled_back",
    reason: expect.stringContaining("JSON"),
  });
  expect(result.wenpu).toBe(wenpu);
  expect(result.rounds).toBe(1);
  await expect(
    runAgent({ wenpu, instruction, llm, maxRounds: 0 }),
  ).rejects.toThrow("正整数");
  expect(llm).toHaveBeenCalledTimes(1);
});

it("服务中断前已逐轮回传独立的操作和诊断快照，保留原异常", async () => {
  const invalid: Op[] = [
    { op: "set_group", layer: "main", group: "pg" },
    { op: "set_centered", layer: "main", centered: true },
  ];
  const unavailable = new Error("503");
  const onRound = vi.fn();
  const llm = scripted()
    .mockResolvedValueOnce({
      model: "first",
      choices: [{ message: { content: JSON.stringify({ ops: invalid }) } }],
    })
    .mockRejectedValueOnce(unavailable);
  await expect(runAgent({ wenpu, instruction, llm, onRound })).rejects.toBe(
    unavailable,
  );
  expect(onRound).toHaveBeenCalledTimes(1);
  expect(onRound.mock.invocationCallOrder[0]).toBeLessThan(
    llm.mock.invocationCallOrder[1],
  );
  expect(onRound.mock.calls[0][0]).toMatchObject({
    ops: invalid,
    model: "first",
    diagnostics: expect.arrayContaining([
      expect.objectContaining({ rule: "S001" }),
    ]),
    elapsedMs: expect.any(Number),
  });
  expect(wenpu.provenance.ai).toEqual([]);
});

it("展开前拒绝候选，回传本轮操作和原因，不展开、不检查候选或追加调用", async () => {
  const ops: Op[] = [{ op: "set_div", layer: "main", div: [32, 40] }];
  const llm = scripted(ops);
  const onRound = vi.fn();
  const render = vi.spyOn(engine, "renderTile");
  const check = vi.spyOn(engine, "check");
  try {
    const result = await runAgent({
      wenpu,
      instruction,
      llm,
      onRound,
      beforeRender(candidate) {
        const layer = candidate.layers[0];
        if (layer.type !== "fill" && layer.div?.[0] === 32)
          return "超过预览上限";
      },
    });
    expect(result.wenpu).toBe(wenpu);
    expect(result.ops).toEqual([]);
    expect(result.log).toMatchObject({
      status: "rolled_back",
      rounds: [{ ops, error: "超过预览上限", diagnostics: [] }],
    });
    expect(onRound).toHaveBeenCalledExactlyOnceWith(result.log.rounds[0]);
    expect(render).not.toHaveBeenCalled();
    expect(check).toHaveBeenCalledTimes(1);
    expect(check.mock.calls[0][0]).toBe(wenpu);
    expect(llm).toHaveBeenCalledTimes(1);
  } finally {
    render.mockRestore();
    check.mockRestore();
  }
});

it.each([
  ["把主图层的对称群改成 pm", "set_group"],
  ["请开启带心。", "set_centered"],
  ["让 motifs 图层开启带心，其余保持原样。", "set_centered"],
  ["把 main 图层的不透明度调整到 35%", "set_layer"],
  ["把母题层的不透明度提高到 60%", "set_layer"],
  ["请把 motifs 图层的不透明度调成 60%，其他都保持原样。", "set_layer"],
  ["请把母题层改成二重旋转对称，其余不变。", "set_group"],
  ["关闭带心", "set_centered"],
])(
  "单项改纹只在首轮附带对应字段格式，保留原指令和反馈：%s",
  async (instruction, op) => {
    const llm = scripted("not-json", []);
    await runAgent({ wenpu, instruction, llm, maxRounds: 2 });
    const [first, retry] = llm.mock.calls.map(([req]) => req.messages);
    for (const messages of [first, retry]) {
      expect(messages[1]).toEqual({ role: "user", content: instruction });
      expect(messages.some((m) => m.content.startsWith("【检查器诊断】"))).toBe(
        true,
      );
    }
    const reminder = first.at(-1)?.content;
    expect(reminder).toContain(`改纹要求：${instruction}\n`);
    expect(reminder).toContain(`"op":"${op}"`);
    expect(reminder).toContain('"layer":"图层id"');
    expect(retry.some((m) => m.content.startsWith("改纹要求："))).toBe(false);
    expect(retry).toContainEqual({ role: "assistant", content: "not-json" });
  },
);

it.each([
  "把墨色改为 #364A50",
  "关闭带心并把对称群改成 pm",
  "不要开带心，改颜色就好",
  "带心不变，改成蓝色",
  "把主色改成红色但别动带心",
  "不修改带心只把主色换成蓝色",
  "请将主色换成红色且关闭带心",
  "别动带心",
  "请勿调整不透明度",
  "先关闭带心再把主色调成蓝色",
  "只改颜色而不修改对称群",
  "主层换成 pm，关闭带心。",
  "带饰层横向四等分，纵向改为三行，强制保持错行带心。",
  "先提高不透明度。再把主色改成红色。",
  "调整不透明度，然后换色",
])("其他短指令只给通用格式，保留原文与首轮诊断：%s", async (instruction) => {
  const llm = scripted("not-json", []);
  const result = await runAgent({ wenpu, instruction, llm, maxRounds: 2 });
  const [first, retry] = llm.mock.calls.map(([req]) => req.messages);
  expect(first).toHaveLength(4);
  expect(first[1]).toEqual({ role: "user", content: instruction });
  expect(first[2].content).toMatch(/^【检查器诊断】原谱/);
  const hint = first[3].content;
  expect(hint).toContain(`改纹要求：${instruction}\n`);
  expect(hint).toContain('{"ops":[{"op":"操作名","参数名":"参数值"}]}');
  expect(hint).not.toContain('"layer":"图层id"');
  expect(retry.some((m) => m.content.startsWith("改纹要求："))).toBe(false);
  expect(retry).toContainEqual({ role: "assistant", content: "not-json" });
  expect(result.ops).toEqual([]);
  expect(result.log.status).toBe("passed");
});

it.each([
  '只执行 {"ops":[{"op":"set_group","layer":"main","group":"pm"}]}',
  "按数组 [0.5,0.5] 设中心",
  "   ",
  "【检查器诊断】原谱",
  "请先阅读 ```json```",
  "打开带心\n替换主色",
  `请改对称群${"一".repeat(160)}`,
])("已有结构、长文本、空白或系统标记不追加格式：%s", async (instruction) => {
  const llm = scripted([]);
  await runAgent({ wenpu, instruction, llm });
  expect(llm.mock.calls[0][0].messages).toHaveLength(3);
});

it("只有原谱中的母题图层可以绑定中文称呼，旋转群说明仅给四方连续", () => {
  const text = "请把母题层改成二重旋转对称";
  const item = wenpu.layers.find((l) => l.type === "wallpaper");
  if (!item) throw Error("示例缺少四方连续层");
  const motifs = { ...item, id: "motifs" };
  const label = "当前母题层的图层 id 为 motifs";
  expect(editFormat(text, [motifs])).toContain(label);
  expect(editFormat(text, [motifs])).toContain("p2、p3、p4、p6");
  expect(
    editFormat(text, [{ ...motifs, type: "frieze", group: "p1" }]),
  ).not.toContain("纯旋转群");
  expect(editFormat(text, [{ ...motifs, id: "motif-cover" }])).not.toContain(
    label,
  );
  expect(editFormat(text, [motifs, { ...item, id: "母题层" }])).not.toContain(
    label,
  );
  expect(editFormat("修改 main 的对称群", [motifs])).not.toContain(label);
});
