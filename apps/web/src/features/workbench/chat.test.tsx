// @vitest-environment jsdom
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fireEvent, screen, within } from "@testing-library/dom";
import type { Design, Op } from "@wenaissance/contracts";
import { act } from "react";
import { expect, it, vi } from "vitest";
import { applyOps } from "../../../../../packages/wenpu/src/index";
import * as store from "../../app/design-store";
import {
  createDesign,
  exportDesign,
  updateWenpu,
} from "../../app/design-store";
import { background, change, click, field, open, stored } from "./test-helpers";

const instruction = "把主纹换成朱砂红，开启带心排列";
const recolor: Op = { op: "set_color", color: "ink", hex: "#A33824" };
const centered: Op = { op: "set_centered", layer: "main", centered: true };
const invalid: Op[] = [
  { op: "set_group", layer: "main", group: "pg" },
  centered,
];
const repaired: Op[] = [
  { op: "set_group", layer: "main", group: "p1" },
  centered,
  recolor,
];
function response(model: string, ops: Op[]) {
  return Response.json({
    model,
    choices: [{ message: { content: JSON.stringify({ ops }) } }],
  });
}

function deferredResponse() {
  let resolve!: (response: Response) => void;
  const pending = new Promise<Response>((done) => {
    resolve = done;
  });
  return { pending, resolve };
}

function deferredVoid() {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const pending = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { pending, resolve, reject };
}

function bitmap(motif: string, href: string): Op {
  return {
    op: "replace_motif",
    motif,
    def: { kind: "raster", href, px: [800, 800] },
  };
}
const missing = bitmap("flower", "/files/cells/missing.png");
async function png() {
  const data = await readFile(
    resolve(
      import.meta.dirname,
      "../../../../../contracts/fixtures/analysis/met-69767-cell.png",
    ),
  );
  return new Response(new Uint8Array(data), {
    headers: { "Content-Type": "image/png" },
  });
}

// 只替换 HTTP 边界，保留 runAgent 的解析、真实检查、重试和溯源。
function service(
  post: (options: RequestInit) => Response | Promise<Response>,
  kb: unknown = [],
) {
  const chat = vi.fn(post);
  const image = vi.fn(
    async (_url: URL, _options: RequestInit) =>
      new Response(null, { status: 404 }),
  );
  const fetcher = vi.fn<typeof fetch>(async (url, options = {}) => {
    if (String(url).endsWith("/api/kb")) return Response.json(kb);
    if (String(url).endsWith("/api/llm/chat") && options.method === "POST")
      return chat(options);
    if (url instanceof URL && url.pathname.startsWith("/files/"))
      return image(url, options);
    throw Error("意外请求");
  });
  vi.stubGlobal("fetch", fetcher);
  return { chat, fetcher, image };
}

async function openChat(
  slot = "main",
  main = exportDesign("demo").wenpus.main,
  attachments?: Record<string, string>,
) {
  let { id } = createDesign({ main });
  if (attachments) {
    const seed = exportDesign(id);
    id = `${id}_attached`;
    localStorage.clear();
    localStorage.setItem(
      `wenaissance:v0.1:design:${id}`,
      JSON.stringify({ ...seed, id, preview: { attachments } }),
    );
  }
  if (slot !== "main") updateWenpu(id, slot, { ...main, name: "裙边副纹" });
  await open(`${id}?slot=${slot}`);
  await act(() => {
    fireEvent.click(screen.getByRole("tab", { name: "AI 对话" }));
  });
  return stored();
}
async function send() {
  await change("改纹指令", instruction);
  await click("发送");
}
const conversation = () =>
  within(screen.getByRole("tabpanel", { name: "AI 对话" }));

const adopt = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "采用" });

it("候选等齐所有配图才能采用，重试只补失败的图片，连点也只写一次", async () => {
  const { image } = service(() =>
    response("art", [missing, bitmap("fret", "/files/cells/ok.png")]),
  );
  const decode = vi.fn(async () => {});
  vi.stubGlobal(
    "Image",
    class {
      decode = decode;
    },
  );
  const first = deferredResponse();
  const retry = deferredResponse();
  const ok = await png();
  let attempts = 0;
  image.mockImplementation(async (url) => {
    if (url.pathname.endsWith("ok.png")) return ok.clone();
    if (++attempts === 1) return first.pending;
    return attempts === 2 ? retry.pending : ok.clone();
  });
  const original = await openChat();
  await send();
  expect(image).toHaveBeenCalledTimes(2);
  expect(adopt().disabled).toBe(true);
  await click("采用");
  expect(stored()).toEqual(original);
  await act(() => first.resolve(new Response(null, { status: 404 })));
  expect(screen.getByRole("alert").textContent).toContain("missing.png");
  expect(adopt().disabled).toBe(true);
  await click("采用");
  expect(stored()).toEqual(original);
  await click("重试配图");
  expect(adopt().disabled).toBe(true);
  expect(image).toHaveBeenCalledTimes(3);
  await act(async () => {
    retry.resolve(await png());
    await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(2));
  });
  expect(adopt().disabled).toBe(false);
  expect(decodeURIComponent(background())).toContain("data:image/png;base64,");
  const button = adopt();
  await act(() => {
    fireEvent.click(button);
    fireEvent.click(button);
  });
  expect(stored().steps).toHaveLength(1);
  expect(stored().wenpus.main.provenance.ai).toHaveLength(1);
  expect(stored().wenpus.main.motifs.flower).toMatchObject({
    href: "/files/cells/missing.png",
  });
});

it("404 后成功加载原稿也不能采用失败的候选，切回仍能重试", async () => {
  const { image } = service(() => response("art", [missing]));
  const originalImage = await png();
  image.mockImplementation(async (url) =>
    url.pathname.endsWith("original.png")
      ? originalImage.clone()
      : new Response(null, { status: 404 }),
  );
  const original = await openChat(
    "main",
    applyOps(
      exportDesign("demo").wenpus.main,
      [bitmap("flower", "/files/cells/original.png")],
      { actor: "human" },
    ),
  );
  await send();
  expect(screen.getByRole("alert").textContent).toContain("missing.png");
  await click("对照原稿");
  expect(decodeURIComponent(background())).toContain("data:image/png;base64,");
  expect(adopt().disabled).toBe(true);
  await click("采用");
  expect(stored()).toEqual(original);
  await click("查看候选");
  expect(adopt().disabled).toBe(true);
  expect(screen.getByRole("button", { name: "重试配图" })).toBeTruthy();
});

it("放弃后同一地址的新候选不受旧配图迟到成功的影响", async () => {
  const { image } = service(() => response("art", [missing]));
  const old = deferredResponse();
  image.mockImplementationOnce(() => old.pending);
  const original = await openChat();
  await send();
  await click("放弃");
  await send();
  expect(screen.getByRole("alert").textContent).toContain("missing.png");
  await act(async () => old.resolve(await png()));
  expect(image.mock.calls[0][1].signal?.aborted).toBe(true);
  expect(adopt().disabled).toBe(true);
  expect(stored()).toEqual(original);
});

const brokenInline = "data:image/png;base64,AAAA";
it.each([
  {
    label: "内嵌 data 位图",
    href: brokenInline,
    attachments: undefined,
    expectedAlert: "内嵌图片",
  },
  {
    label: "设计附件位图",
    href: "/files/cells/attached.png",
    attachments: { "/files/cells/attached.png": brokenInline },
    expectedAlert: "/files/cells/attached.png",
  },
])(
  "候选含$label时解码中与解码失败均禁用采用，解码成功后方可采用",
  async ({ href, attachments, expectedAlert }) => {
    const { image } = service(() => response("art", [bitmap("flower", href)]));
    const first = deferredVoid();
    const second = deferredVoid();
    const sources: string[] = [];
    let calls = 0;
    const decode = vi.fn(function (this: { src: string }) {
      sources.push(this.src);
      return ++calls === 1 ? first.pending : second.pending;
    });
    vi.stubGlobal(
      "Image",
      class {
        src = "";
        decode = decode;
      },
    );
    const original = await openChat("main", undefined, attachments);
    await send();
    expect(image).not.toHaveBeenCalled();
    expect(decode).toHaveBeenCalledTimes(1);
    expect(sources).toEqual([brokenInline]);
    expect(adopt().disabled).toBe(true);
    await click("采用");
    expect(stored()).toEqual(original);

    await act(async () => {
      first.reject(new Error("decode failed"));
    });
    const alert = screen.getByRole("alert").textContent ?? "";
    expect(alert).toContain("无法解码");
    expect(alert).toContain(expectedAlert);
    expect(alert).not.toContain("AAAA");
    expect(adopt().disabled).toBe(true);
    await click("采用");
    expect(stored()).toEqual(original);
    expect(stored().wenpus.main.provenance).toEqual(
      original.wenpus.main.provenance,
    );
    expect(stored().steps).toHaveLength(0);

    await click("对照原稿");
    expect(adopt().disabled).toBe(true);
    await click("采用");
    expect(stored()).toEqual(original);
    await click("查看候选");

    await click("重试配图");
    expect(adopt().disabled).toBe(true);
    expect(decode).toHaveBeenCalledTimes(2);
    await act(async () => {
      second.resolve();
    });
    expect(adopt().disabled).toBe(false);
    expect(decodeURIComponent(background())).toContain(brokenInline);
    await click("采用");
    expect(stored().steps).toHaveLength(1);
    expect(stored().wenpus.main.provenance.ai).toHaveLength(1);
    expect(stored().wenpus.main.motifs.flower).toMatchObject({
      kind: "raster",
      href,
    });
  },
);

it("原稿含内嵌与附件位图时同样先解码校验再渲染预览", async () => {
  const attachedHref = "/files/cells/original-attached.png";
  const main = applyOps(
    exportDesign("demo").wenpus.main,
    [bitmap("flower", brokenInline), bitmap("fret", attachedHref)],
    { actor: "human" },
  );
  const first = deferredVoid();
  const second = deferredVoid();
  let calls = 0;
  const decode = vi.fn(() => (++calls === 1 ? first.pending : second.pending));
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      decode = decode;
    },
  );
  await openChat("main", main, { [attachedHref]: brokenInline });
  expect(decode).toHaveBeenCalledTimes(2);
  expect(background()).toBe("");
  await act(async () => {
    first.resolve();
  });
  expect(background()).toBe("");
  await act(async () => {
    second.reject(new Error("corrupt attachment"));
  });
  const alert = screen.getByRole("alert").textContent ?? "";
  expect(alert).toContain(attachedHref);
  expect(alert).toContain("无法解码");
  expect(alert).not.toContain("AAAA");
  expect(background()).toBe("");
});

it("逐轮展示 S001、修复操作和差异，采用才保存最终模型的一次 AI 溯源，可撤销、重做", async () => {
  const { chat, fetcher } = service(({ body }) =>
    String(body).includes("上轮候选") && String(body).includes("S001")
      ? response("model-repair", repaired)
      : response("model-first", invalid),
  );
  const original = await openChat();
  const image = background();
  await send();
  expect(String(fetcher.mock.calls[0][0])).toMatch(/\/api\/kb$/);
  expect(chat).toHaveBeenCalledTimes(2);
  expect(String(chat.mock.calls[0][0].body)).toContain(instruction);
  const panel = conversation();
  for (const text of [
    "第 1 轮",
    "第 2 轮",
    "model-first",
    "model-repair",
    "S001",
    "图层「main」改用 p1 群",
    "通过 · 等待采用",
  ])
    expect(panel.getByText(text)).toBeTruthy();
  expect(panel.getAllByText(/毫秒$/)).toHaveLength(2);
  expect(panel.queryByText(/知识库不可用/)).toBeNull();
  const json = panel.getAllByText("操作 JSON")[1];
  fireEvent.click(json);
  expect(JSON.parse(json.nextElementSibling?.textContent ?? "")).toEqual(
    repaired,
  );
  expect(screen.getByLabelText("候选对比").textContent).toContain("#A33824");
  expect(screen.getByLabelText("候选对比").textContent).toContain(
    "图层「main」开启带心",
  );
  expect(background()).not.toBe(image);
  expect(stored()).toEqual(original);
  await click("对照原稿");
  expect(background()).toBe(image);
  await click("查看候选");
  await click("采用");
  const saved = stored();
  expect(saved.steps).toMatchObject([
    {
      actor: "ai",
      model: "model-repair",
      action: `对话改纹谱：${instruction}`,
    },
  ]);
  expect(saved.wenpus.main.palette[1].hex).toBe("#A33824");
  expect(saved.wenpus.main.provenance).toMatchObject({
    ops: repaired,
    ai: [{ model: "model-repair", ops: [0, 3] }],
    human: [],
  });
  expect(panel.getByText("已采用")).toBeTruthy();
  expect(panel.getByText(/对话改纹谱/).textContent).toContain("AI");
  await click("撤销");
  expect(stored().wenpus).toEqual(original.wenpus);
  expect(background()).toBe(image);
  await click("重做");
  expect(stored().wenpus).toEqual(saved.wenpus);
  expect(stored().steps).toEqual(saved.steps);
});

it("四轮均不相容时回滚，明确指出 S001，不修改原稿或历史", async () => {
  const { chat } = service(() => response("always-invalid", invalid));
  const original = await openChat();
  const image = background();
  await send();
  expect(chat).toHaveBeenCalledTimes(4);
  expect(conversation().getByText("已回滚")).toBeTruthy();
  expect(conversation().getByText(/第 4 轮未通过.*S001/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "采用" })).toBeNull();
  expect(stored()).toEqual(original);
  expect(background()).toBe(image);
});

it("取消传至在途请求，重试绑定新信号，放弃候选后原稿不变", async () => {
  const { chat } = service(() => response("retry", [recolor]));
  chat.mockImplementationOnce(
    ({ signal }) =>
      new Promise<Response>((_, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      }),
  );
  const original = await openChat();
  const image = background();
  await send();
  const first = chat.mock.calls[0][0].signal;
  expect(first?.aborted).toBe(false);
  await click("取消");
  expect(first?.aborted).toBe(true);
  expect(conversation().getByText("已取消")).toBeTruthy();
  expect(chat).toHaveBeenCalledTimes(1);
  expect(stored()).toEqual(original);
  await click("发送");
  expect(chat.mock.calls[1][0].signal).not.toBe(first);
  expect(background()).not.toBe(image);
  await click("放弃");
  expect(conversation().getByText("已放弃")).toBeTruthy();
  expect(background()).toBe(image);
  expect(stored()).toEqual(original);
});

it.each(["空操作", "重复设置"])(
  "%s 时保留诊断，不允许只采用溯源变化",
  async (mode) => {
    const original = await openChat();
    const color = original.wenpus.main.palette[0];
    const { chat } = service(() =>
      response(
        "local",
        mode === "空操作"
          ? []
          : [{ op: "set_color", color: color.id, hex: color.hex }],
      ),
    );
    await send();
    expect(conversation().getByText(/纹谱没有变化/)).toBeTruthy();
    expect(conversation().getByText("第 1 轮")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "采用" })).toBeNull();
    expect(stored()).toEqual(original);
    expect(chat).toHaveBeenCalledTimes(1);
    chat.mockImplementationOnce(() => response("local", [recolor]));
    await send();
    expect(adopt().disabled).toBe(false);
  },
);

it("将未设置的带心和等分改成默认值不产生候选", async () => {
  const main = structuredClone(exportDesign("demo").wenpus.main);
  const layer = main.layers.find((l) => l.id === "main");
  if (!layer || layer.type === "fill") throw Error("示例缺少主纹");
  delete layer.centered;
  delete layer.div;
  service(() =>
    response("local", [
      { op: "set_centered", layer: layer.id, centered: false },
      { op: "set_div", layer: layer.id, div: [1, 1] },
    ]),
  );
  const original = await openChat("main", main);
  await send();
  expect(conversation().getByText(/纹谱没有变化/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "采用" })).toBeNull();
  expect(stored()).toEqual(original);
});

it.each([
  { rotate: 30, mirror: false },
  { rotate: 0, mirror: true },
])(
  "补齐图元默认变换不新增步骤，仍可采用后续变换 $rotate / $mirror",
  async (change) => {
    const main = structuredClone(exportDesign("demo").wenpus.main);
    const layer = main.layers.find((l) => l.id === "main");
    if (!layer || layer.type === "fill") throw Error("示例缺少主纹");
    delete layer.items[0].rotate;
    delete layer.items[0].mirror;
    const defaults = {
      op: "transform_item",
      layer: layer.id,
      index: 0,
      rotate: 0,
      mirror: false,
    } as const;
    const { chat } = service(() => response("local", [defaults]));
    const original = await openChat("main", main);
    await send();
    expect(conversation().getByText(/纹谱没有变化/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "采用" })).toBeNull();
    expect(stored()).toEqual(original);
    chat.mockImplementationOnce(() =>
      response("local", [{ ...defaults, ...change }]),
    );
    await send();
    expect(adopt().disabled).toBe(false);
    await click("采用");
    expect(stored().steps).toHaveLength(original.steps.length + 1);
  },
);

it("网关限流后保留原稿，提示稍后重试", async () => {
  service(() =>
    Response.json(
      { error: { code: "rate_limited", message: "test" } },
      { status: 429 },
    ),
  );
  const original = await openChat();
  await send();
  expect(conversation().getByRole("alert").textContent).toContain(
    "请求过于频繁",
  );
  expect(stored()).toEqual(original);
});

it.each([401, 403, 429, 503])(
  "服务返回 %i 时提示原因，修正访问码后可重试",
  async (status) => {
    const { chat } = service(() => new Response(null, { status }));
    const original = await openChat();
    await send();
    const message = screen.getByRole("alert").textContent;
    expect(message).toContain(
      status === 429
        ? "额度已用完"
        : status === 503
          ? "模型服务暂不可用"
          : "访问码",
    );
    expect(stored()).toEqual(original);
    expect(chat).toHaveBeenCalledTimes(1);
    if (status === 401 || status === 403) {
      await change("访问码", "session-code");
      expect(sessionStorage.getItem("wenaissance:workbench:access-code")).toBe(
        "session-code",
      );
      chat.mockImplementationOnce(() => response("retry", [recolor]));
      await click("发送");
      expect(
        new Headers(chat.mock.calls[1][0].headers).get("X-Access-Code"),
      ).toBe("session-code");
      await click("采用");
      expect(JSON.stringify(localStorage)).not.toContain("session-code");
    }
  },
);

it("知识库不可用仍能修改当前副槽位，不覆盖主纹谱", async () => {
  const { chat } = service(() => response("slot", [recolor]), {
    error: "unavailable",
  });
  const original = await openChat("border");
  await send();
  expect(
    conversation().getByText("知识库不可用，K 类规则仅按空库检查"),
  ).toBeTruthy();
  expect(String(chat.mock.calls[0][0].body)).toContain("裙边副纹");
  await click("采用");
  expect(stored().wenpus.main).toEqual(original.wenpus.main);
  expect(stored().wenpus.border.palette[1].hex).toBe("#A33824");
});

it("border 在请求和待采用时都允许 main 改动，采用不会覆盖最新主纹", async () => {
  const request = deferredResponse();
  const { chat } = service(() => request.pending);
  const original = await openChat("border");
  await send();
  const main = { ...original.wenpus.main, name: "新的主纹" };
  await act(() => updateWenpu(original.id, "main", main));
  expect(chat.mock.calls[0][0].signal?.aborted).toBe(false);
  await act(() => request.resolve(response("border", [recolor])));
  const latest = applyOps(main, [centered], { actor: "human" });
  await act(() => updateWenpu(original.id, "main", latest));
  expect(adopt().disabled).toBe(false);
  await click("采用");
  expect(stored().wenpus.main).toEqual(latest);
  expect(stored().wenpus.border.palette[1].hex).toBe("#A33824");
  expect(stored().steps).toHaveLength(1);
});

it("只改主纹名称也不会使待采用的 border 失效", async () => {
  service(() => response("border", [recolor]));
  const original = await openChat("border");
  await send();
  const main = { ...original.wenpus.main, name: "改名后的主纹" };
  await act(() => updateWenpu(original.id, "main", main));
  expect(screen.queryByText(/原稿已经变化/)).toBeNull();
  await click("采用");
  expect(stored().wenpus.main).toEqual(main);
  expect(stored().wenpus.border.provenance.ai).toHaveLength(1);
});

it("设计改名并重新解析快照后，仍能采用 border 的候选", async () => {
  service(() => response("border", [recolor]));
  const original = await openChat("border");
  await send();
  // 存储尚无改名入口，模拟同一设计仅名称变化的新快照。
  const read = store.useDesign;
  const renamed = vi.spyOn(store, "useDesign").mockImplementation((id) => {
    const design = read(id);
    return design && { ...structuredClone(design), name: "改名后的设计" };
  });
  try {
    await open(`${original.id}?slot=border`);
    expect(screen.getByRole("heading", { name: "改名后的设计" })).toBeTruthy();
    expect(adopt().disabled).toBe(false);
    await click("采用");
    expect(stored().wenpus.border.provenance.ai).toHaveLength(1);
    expect(stored().wenpus.main).toEqual(original.wenpus.main);
  } finally {
    renamed.mockRestore();
  }
});

async function switchDesign(original: Design) {
  // 两份设计的槽位、纹谱都相同，确保只因设计编号改变就会清空原来的请求及候选。
  const other = createDesign({
    main: original.wenpus.main,
    name: "另一份设计",
  });
  updateWenpu(other.id, "border", original.wenpus.border);
  await open(`${other.id}?slot=border`);
  expect(screen.getByRole("heading", { name: other.name })).toBeTruthy();
}

it.each(["编辑 border", "切换槽位", "切换设计"])(
  "%s 后在途的 border 请求不能写回",
  async (action) => {
    const request = deferredResponse();
    const { chat } = service(() => request.pending);
    const original = await openChat("border");
    await send();
    if (action === "编辑 border") {
      const latest = { ...original.wenpus.border, name: "新裙边" };
      await act(() => updateWenpu(original.id, "border", latest));
      expect(screen.getByRole("alert").textContent).toContain("原稿已经变化");
      expect(stored().wenpus.border).toEqual(latest);
    } else if (action === "切换槽位") {
      await change("纹谱槽位", "main");
    } else {
      await switchDesign(original);
    }
    const latest = stored(original.id);
    expect(chat.mock.calls[0][0].signal?.aborted).toBe(true);
    await act(() => request.resolve(response("late", [recolor])));
    expect(screen.queryByRole("button", { name: "采用" })).toBeNull();
    expect(stored(original.id)).toEqual(latest);
  },
);

it.each(["切换槽位", "切换设计"])(
  "%s 后不能采用上一个槽位的候选",
  async (action) => {
    service(() => response("old", [recolor]));
    const original = await openChat("border");
    await send();
    expect(adopt().disabled).toBe(false);
    if (action === "切换槽位") await change("纹谱槽位", "main");
    else await switchDesign(original);
    expect(screen.queryByRole("button", { name: "采用" })).toBeNull();
    expect(stored(original.id)).toEqual(original);
  },
);

it("采用与同槽位外部编辑发生在同一批事件时，写入前重新读取最新原稿", async () => {
  service(() => response("stale", [recolor]));
  const original = await openChat("border");
  await send();
  const latest = { ...original.wenpus.border, name: "另一个组件刚保存的裙边" };
  const button = adopt();
  await act(() => {
    updateWenpu(original.id, "border", latest);
    fireEvent.click(button);
  });
  expect(stored().wenpus.border).toEqual(latest);
  expect(stored().steps).toEqual(original.steps);
});

it("外部编辑使未采用的候选失效，不能覆盖其他组件刚写入的纹谱", async () => {
  service(() => response("stale", [recolor]));
  const original = await openChat();
  await send();
  const latest = { ...original.wenpus.main, name: "更新后的主纹" };
  await act(() => updateWenpu(original.id, "main", latest));
  expect(screen.getByRole("alert").textContent).toContain("原稿已经变化");
  expect(screen.queryByRole("button", { name: "采用" })).toBeNull();
  expect(stored().wenpus.main).toEqual(latest);
});

it("开发开关只访问知识库，两轮脚本回复由真实检查器触发修复", async () => {
  const { chat } = service(() => new Response(null, { status: 503 }));
  const original = await openChat();
  await act(() => {
    fireEvent.click(field("脚本化模型"));
  });
  await click("发送");
  await act(() => vi.dynamicImportSettled());
  expect(conversation().getByText("S001")).toBeTruthy();
  expect(conversation().getAllByText("demo-repair")).toHaveLength(2);
  expect(conversation().getByText("通过 · 等待采用")).toBeTruthy();
  expect(chat).not.toHaveBeenCalled();
  expect(stored()).toEqual(original);
});

it.each([429, 503])(
  "次轮 %i 与首轮模型、操作及 S001 同时显示，不写入设计",
  async (status) => {
    const { chat } = service(() =>
      Response.json(
        {
          error: {
            code: status === 429 ? "budget_exhausted" : "unavailable",
            message: "测试服务错误",
          },
        },
        { status },
      ),
    );
    chat.mockImplementationOnce(() => response("first-invalid", invalid));
    const original = await openChat();
    await send();
    expect(chat).toHaveBeenCalledTimes(2);
    expect(String(chat.mock.calls[1][0].body)).toContain("S001");
    const panel = conversation();
    expect(panel.getByRole("alert").textContent).toContain(
      status === 429 ? "额度已用完" : "模型服务暂不可用",
    );
    expect(stored()).toEqual(original);
    expect(screen.queryByRole("button", { name: "采用" })).toBeNull();
    expect(panel.getByText("第 1 轮")).toBeTruthy();
    expect(panel.getByText("first-invalid")).toBeTruthy();
    expect(panel.getByText("S001")).toBeTruthy();
    expect(panel.getByText("图层「main」改用 pg 群")).toBeTruthy();
    expect(panel.getByText("图层「main」开启带心")).toBeTruthy();
    expect(panel.queryByText("通过 · 等待采用")).toBeNull();
  },
);

it("取消后重发，旧请求的迟到回复和历史都不会混入新对话", async () => {
  const old = deferredResponse();
  const { chat } = service(() => response("new", [recolor]));
  chat
    .mockImplementationOnce(() => response("old", invalid))
    .mockImplementationOnce(() => old.pending);
  const original = await openChat();
  await send();
  await click("取消");
  await click("发送");
  await act(() => old.resolve(response("late", invalid)));
  expect(chat).toHaveBeenCalledTimes(3);
  expect(conversation().getByText("new")).toBeTruthy();
  expect(conversation().queryByText(/^(old|late|S001)$/)).toBeNull();
  expect(stored()).toEqual(original);
});

it("首轮 S001、次轮单花回超限，在展开前停止并保留两轮操作和原因", async () => {
  const oversized: Op[] = [{ op: "set_div", layer: "main", div: [32, 40] }];
  const { chat } = service(() => response("too-many", oversized));
  chat.mockImplementationOnce(() => response("first-invalid", invalid));
  const original = await openChat();
  const image = background();
  await send();
  expect(chat).toHaveBeenCalledTimes(2);
  expect(String(chat.mock.calls[1][0].body)).toContain("S001");
  expect(stored()).toEqual(original);
  expect(background()).toBe(image);
  expect(screen.queryByRole("button", { name: "采用" })).toBeNull();
  const panel = conversation();
  expect(panel.getByRole("alert").textContent).toMatch(/单花回实例过多.*2560/);
  expect(panel.queryAllByText(/^第 \d+ 轮$/)).toHaveLength(2);
  expect(panel.getByText("first-invalid")).toBeTruthy();
  expect(panel.getByText("S001")).toBeTruthy();
  expect(panel.getByText("图层「main」改用 pg 群")).toBeTruthy();
  expect(panel.getByText("too-many")).toBeTruthy();
  expect(panel.getByText("图层「main」改为 32 × 40 等分")).toBeTruthy();
  const last = panel.getByText("第 2 轮").closest("details");
  expect(last?.textContent).toMatch(/单花回实例过多.*2560/);
  expect(JSON.parse(last?.querySelector("pre")?.textContent ?? "")).toEqual(
    oversized,
  );
});

it("示例另存时只复制仍在当前纹谱里的 AI 步骤，保留指令摘要、模型和采用时间", async () => {
  const { chat } = service(() => response("copy", [recolor]));
  await open("demo");
  await act(() => {
    fireEvent.click(screen.getByRole("tab", { name: "AI 对话" }));
  });
  await send();
  await click("采用");
  const adopted = exportDesign("demo");
  // 第二轮需有实际变化，重复同一颜色不会生成可采用的候选。
  chat.mockImplementationOnce(() => response("second", [centered]));
  await send();
  await click("采用");
  expect(exportDesign("demo").steps.at(-1)?.model).toBe("second");
  await click("撤销");
  await click("存为新设计");
  expect(stored().wenpus.main).toEqual(adopted.wenpus.main);
  expect(stored().steps).toEqual([adopted.steps.at(-1)]);
  expect(stored().steps[0]).toMatchObject({
    actor: "ai",
    model: "copy",
    action: `对话改纹谱：${instruction}`,
  });
});
