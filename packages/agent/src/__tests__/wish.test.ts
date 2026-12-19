import { type KbEntry, validateWenpu } from "@wenaissance/contracts";
import * as engine from "@wenaissance/wenpu";
import { applyOps, check, renderTile } from "@wenaissance/wenpu";
import { expect, it, vi } from "vitest";
import {
  type ChatRequest,
  isCheckerMessage,
  runWish,
  wishSuggestions,
} from "../index.ts";
import { blank } from "../wish-recipe.ts";
import {
  business,
  choice,
  draft,
  fixture,
  longevity,
  wedding,
} from "./wish-fixtures.ts";

const colors = ["#F6E6CB", "#A33824", "#263F3C", "#C49F60"];
const wish = "祝外婆长寿安康";
const success = { motifs: [choice(longevity)] };

it("只推荐能通过核验、检索和绘图检查的示例，寓意为空时仍可按名称选纹", () => {
  const meander = fixture("meander", "回纹", "");
  const entries = [
    draft,
    wedding,
    meander,
    fixture("other", "未绑定", "长寿安康"),
    { ...business, citations: [" "] },
  ];
  expect(wishSuggestions(entries, [wish, "新婚", "开业大吉", "回纹"])).toEqual([
    "新婚",
    "回纹",
    wedding.name,
  ]);
  expect(wishSuggestions([meander], [wish])).toEqual(["回纹"]);
  expect(wishSuggestions([draft], [wish])).toContain("暂无已核验");
  expect(wishSuggestions([wedding, wedding], [wish])).toContain("未通过校验");
  expect(
    wishSuggestions([{ ...longevity, citations: [" "] }], [wish]),
  ).toContain("暂无可绘制");
});

function scripted(...responses: unknown[]) {
  return vi.fn(async (_request: ChatRequest) => {
    if (!responses.length) throw Error("额外的模型调用");
    const response = responses.shift();
    const content =
      typeof response === "string" ? response : JSON.stringify(response);
    return { model: "test-model", choices: [{ message: { content } }] };
  });
}

it.each([
  ["空库", [], "暂无已核验"],
  ["仅有草稿", [draft], "暂无已核验"],
  ["已核验但无匹配", [wedding, draft], "没有找到"],
  ["没有可用图形", [fixture("other", "未绑定", "长寿")], "暂无可用图形"],
  ["空白引文", [{ ...longevity, citations: [" "] }], "没有找到"],
  [
    "无效核验",
    [{ ...longevity, verified: { status: "verified", by: null, date: null } }],
    "未通过校验",
  ],
  ["重号", [longevity, longevity], "未通过校验"],
  ["接口返回异常", { entries: [] }, "未通过校验"],
])("%s 时在请求模型前停止，说明原因", async (_, kb, match) => {
  const llm = scripted();
  expect(await runWish({ wish, kb, colors, llm })).toEqual({
    status: "blocked",
    message: expect.stringContaining(match),
  });
  expect(llm).not.toHaveBeenCalled();
});

it("候选只给已核验的匹配项，别名优先且不凭空补写寓意", async () => {
  const alias = { ...fixture("meander", "回纹", ""), aliases: ["安康"] };
  const llm = scripted({
    motifs: [{ ...choice(alias), quote: alias.definition }],
  });
  const result = await runWish({
    wish,
    kb: [wedding, longevity, draft, alias],
    colors,
    llm,
  });
  expect(result).toMatchObject({
    status: "passed",
    choices: [
      {
        reason: expect.stringContaining("别名「安康」"),
        quote: alias.definition,
      },
    ],
    rounds: [{ request: { kbIds: ["meander", "longevity"] } }],
  });
  const request = JSON.stringify(llm.mock.calls[0][0]);
  for (const text of [
    draft.id,
    draft.name,
    draft.citations[0],
    wedding.id,
    wedding.meaning,
  ])
    expect(request).not.toContain(text);
});

it.each([
  [wish, longevity, "长寿安康"],
  ["新婚", wedding, "婚庆"],
  ["开业大吉", business, "大吉"],
  ["贺寿", fixture("tortoise", "龟背纹", "测试寓意 · 延年"), "延年"],
  ["回纹", fixture("meander", "回纹", "测试原文"), "名称"],
  ["安康", fixture("wan", "卍字纹", "测试寓意 · 安康"), "安康"],
  ["开业", fixture("baoxiang", "宝相花", "测试寓意 · 开业"), "开业"],
] as const)(
  "祝愿 %s 生成可重放的三层版式并逐字保留已核验引文",
  async (text, entry, word) => {
    const llm = scripted({ motifs: [choice(entry)] });
    const result = await runWish({ wish: text, kb: [entry], colors, llm });
    if (result.status !== "passed") throw Error(result.message);
    const { wenpu: w, choices, rounds } = result;
    expect(choices).toEqual([
      {
        ...choice(entry),
        name: entry.name,
        reason: expect.stringContaining(word),
        placement: "中心团花、边饰、地纹",
      },
    ]);
    expect(validateWenpu(w)).toBe(true);
    expect(check(w, { kb: [entry] })).toEqual([]);
    expect(w.layers.map((l) => l.type)).toEqual([
      "fill",
      "wallpaper",
      "frieze",
      "rosette",
    ]);
    expect(w.motifs[entry.id].kb).toBe(entry.id);
    for (const layer of w.layers) {
      if (layer.type === "fill") continue;
      expect(layer.items.some((item) => item.motif === entry.id)).toBe(true);
      expect(renderTile(w, { layers: [layer.id] }).svg).toContain("<use ");
    }
    const { ops, ai, human } = w.provenance;
    expect(rounds).toHaveLength(1);
    expect(rounds[0].ops).toEqual(ops);
    expect(ai).toEqual([
      {
        model: "test-model",
        at: expect.any(String),
        ops: [0, ops.length],
        note: expect.stringContaining(entry.id),
      },
    ]);
    expect(ai[0].note).toContain(entry.citations[0]);
    expect(human).toEqual([]);
    const replay = applyOps(blank(text, colors), ops, {
      actor: "ai",
      model: "test-model",
    });
    expect(renderTile(replay)).toEqual(renderTile(w));
  },
);

it("只重合泛指的祝愿二字时不推荐母题", async () => {
  const llm = scripted();
  const kb = [{ ...longevity, meaning: "祝愿长寿" }];
  expect(
    await runWish({ wish: "祝愿新婚美满", kb, colors, llm }),
  ).toMatchObject({ status: "blocked" });
  expect(llm).not.toHaveBeenCalled();
});

it("二选时地纹复用主纹，出处可选同一条目的第二条，异步请求中不重读外部数组", async () => {
  const entry = structuredClone(longevity);
  const border = fixture("meander", "回纹", "测试寓意 · 安康");
  const llm = scripted({
    motifs: [
      { ...choice(entry), citation: entry.citations[1] },
      choice(border),
    ],
  });
  const pending = runWish({ wish, kb: [entry, border], colors, llm });
  entry.citations.pop();
  const result = await pending;
  if (result.status !== "passed") throw Error(result.message);
  expect(result.choices[0]).toMatchObject({
    placement: "中心团花、地纹",
    citation: longevity.citations[1],
  });
  expect(result.choices[1].placement).toBe("边饰");
  expect(result.wenpu.layers[1]).toMatchObject({
    items: expect.arrayContaining([
      expect.objectContaining({ motif: entry.id }),
    ]),
  });
});

it("多项选纹按顺序落位，K003 只提示入选的已核验条目", async () => {
  const border = fixture("meander", "回纹", "测试寓意 · 长寿");
  const ground = fixture("tortoise", "龟背纹", "测试寓意 · 安康");
  const unused = fixture("wan", "卍字纹", "测试寓意 · 长寿");
  const kb: KbEntry[] = [
    draft,
    { ...unused, usage_hint: "未入选提示" },
    longevity,
    border,
    { ...ground, usage_hint: "测试提示" },
  ];
  const llm = scripted({
    motifs: [choice(longevity), choice(border), choice(ground)],
  });
  const result = await runWish({ wish, kb, colors, llm });
  if (result.status !== "passed") throw Error(result.message);
  const { wenpu: w, choices, rounds } = result;
  expect(choices.map((choice) => choice.placement)).toEqual([
    "中心团花",
    "边饰",
    "地纹",
  ]);
  expect(
    w.layers.slice(1).map((l) => l.type !== "fill" && l.items.at(-1)?.motif),
  ).toEqual([ground.id, border.id, longevity.id]);
  for (const { id } of choices) expect(w.provenance.ai[0].note).toContain(id);
  expect(rounds[0].diagnostics).toEqual([
    expect.objectContaining({
      rule: "K003",
      level: "hint",
      path: "/motifs/tortoise/kb",
      suggest: { usage_hint: "测试提示", citations: ground.citations },
    }),
  ]);
  expect(JSON.stringify(w)).not.toContain(draft.name);
});

it.each([
  ["未知编号", { motifs: [{ ...choice(longevity), id: "fake" }] }],
  ["草稿", { motifs: [choice(draft)] }],
  ["候选外的已核验条目", { motifs: [choice(wedding)] }],
  ["重复编号", { motifs: [choice(longevity), choice(longevity)] }],
  ["缺出处", { motifs: [{ id: longevity.id, quote: longevity.meaning }] }],
  [
    "错引其他条目",
    { motifs: [{ ...choice(longevity), citation: wedding.citations[0] }] },
  ],
  ["伪造引文", { motifs: [{ ...choice(longevity), quote: "伪造原文" }] }],
  [
    "尾部换行",
    {
      motifs: [
        { ...choice(longevity), citation: `${longevity.citations[0]}\n` },
      ],
    },
  ],
  ["编造理由", { motifs: [{ ...choice(longevity), reason: "伪造理由" }] }],
  ["插入操作", { ...success, ops: [{ op: "remove_layer", layer: "main" }] }],
  ["夹带说明", `${JSON.stringify(success)}伪造原文`],
])("拒绝%s，下一轮反馈校验原因且仅登记成功方案", async (_, bad) => {
  const llm = scripted(bad, success);
  const result = await runWish({
    wish,
    kb: [longevity, wedding, draft],
    colors,
    llm,
  });
  if (result.status !== "passed") throw Error(result.message);
  expect(result.rounds).toHaveLength(2);
  expect(result.rounds[0].ops).toEqual([]);
  expect(result.rounds[0].error).toBeTruthy();
  expect(llm.mock.calls[1][0].messages.at(-1)?.content).toContain(
    result.rounds[0].error,
  );
  expect(result.wenpu.provenance.ai).toHaveLength(1);
  expect(result.wenpu.provenance.ops).toEqual(result.rounds[1].ops);
});

it("把 C002 和建议值回传模型，从空白底稿重建，失败配方不落入溯源", async () => {
  const llm = scripted(
    { ...success, repeatMm: 150 },
    { ...success, repeatMm: 160 },
  );
  const result = await runWish({ wish, kb: [longevity], colors, llm });
  if (result.status !== "passed") throw Error(result.message);
  const [first, second] = result.rounds;
  const error = first.diagnostics.find((d) => d.rule === "C002");
  expect(error).toMatchObject({ level: "error", suggest: 160 });
  expect(
    llm.mock.calls[1][0].messages.find(isCheckerMessage)?.content,
  ).toContain(JSON.stringify(error));
  expect(second.request.rules).toContain("C002");
  expect(result.wenpu.provenance.ops).toEqual(second.ops);
  expect(result.wenpu.repeat).toEqual({ w: 160, h: 160 });
});

it("修复轮在展开前被拦截，保留前轮诊断、本轮操作和原因，立即回滚", async () => {
  const llm = scripted({ ...success, repeatMm: 150 }, success);
  const onRound = vi.fn();
  const render = vi.spyOn(engine, "renderTile");
  const inspect = vi.spyOn(engine, "check");
  try {
    const result = await runWish({
      wish,
      kb: [longevity],
      colors,
      llm,
      onRound,
      beforeRender: (candidate) =>
        candidate.repeat.w === 160 ? "超过预览上限" : undefined,
    });
    if (result.status !== "rolled_back") throw Error("未回滚");
    expect(result.message).toContain("超过预览上限");
    expect(result).not.toHaveProperty("wenpu");
    expect(result).not.toHaveProperty("choices");
    expect(result.rounds[0].diagnostics).toContainEqual(
      expect.objectContaining({ rule: "C002" }),
    );
    expect(result.rounds[1]).toMatchObject({
      error: "超过预览上限",
      diagnostics: [],
      ops: expect.arrayContaining([{ op: "set_repeat", w: 160, h: 160 }]),
    });
    expect(onRound.mock.calls.map(([round]) => round)).toEqual(result.rounds);
    expect(llm).toHaveBeenCalledTimes(2);
    expect(render).toHaveBeenCalledTimes(1);
    expect(inspect).toHaveBeenCalledTimes(2);
  } finally {
    render.mockRestore();
    inspect.mockRestore();
  }
});

it("四轮失败回滚，不向调用者交付候选谱或引文", async () => {
  const llm = scripted(...Array(4).fill({ ...success, repeatMm: 150 }));
  const result = await runWish({ wish, kb: [longevity], colors, llm });
  if (result.status !== "rolled_back") throw Error("未回滚");
  expect(llm).toHaveBeenCalledTimes(4);
  expect(result.message).toContain("第 4 轮");
  expect(result.message).toContain("C002");
  expect(result).not.toHaveProperty("wenpu");
  expect(result).not.toHaveProperty("choices");
});
