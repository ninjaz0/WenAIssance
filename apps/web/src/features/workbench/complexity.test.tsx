// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/dom";
import type { Layer, Wenpu } from "@wenaissance/contracts";
import { act } from "react";
import { expect, it, vi } from "vitest";
import { createDesign, exportDesign } from "../../app/design-store";
import { complexity } from "./complexity";
import { background, change, field, open, stored } from "./test-helpers";

const source = exportDesign("demo").wenpus.main;
function items(count: number) {
  return Array.from({ length: count }, () => ({
    motif: "fret",
    at: [0.3, 0.4] as [number, number],
    size: 0.2,
  }));
}
const main = (layer: Layer): Wenpu => ({ ...source, layers: [layer] });
async function enter(name: string, value: string) {
  await act(() => field(name).focus());
  await change(name, value);
  await act(() => {
    fireEvent.keyDown(field(name), { key: "Enter" });
  });
}
it("S006 单元计数包括显式与隐含带心，错行带饰只按群阶计数，花回另计等分", () => {
  const base = { id: "a", items: items(250) };
  const size = (layer: Layer) => complexity(main(layer));
  expect(size({ ...base, type: "wallpaper", group: "cmm" })).toEqual({
    cell: 2000,
    total: 2000,
    cost: 2000,
    warning: undefined,
  });
  expect(
    size({ ...base, type: "wallpaper", group: "p2", centered: true }),
  ).toMatchObject({ cell: 1000, total: 1000 });
  expect(
    size({
      ...base,
      type: "frieze",
      group: "p2mm",
      centered: true,
      div: [2, 2],
    }),
  ).toMatchObject({ cell: 1000, total: 4000 });
  expect(
    size({ ...base, type: "rosette", group: "D2", centered: true }),
  ).toMatchObject({ cell: 2000, total: 2000 });
  expect(
    size({ ...base, type: "rosette", group: "D3", centered: true }).warning,
  ).toContain("S006");
});
it("等分造成花回超限时保留原稿，还能继续编辑，不误报单元规则", async () => {
  const { id } = createDesign({
    main: main({
      type: "wallpaper",
      id: "main",
      group: "p4m",
      items: items(20),
    }),
  });
  await open(id);
  const initial = stored();
  await enter("横向等分", "16");
  const message = screen.getByRole("alert").textContent;
  expect(message).toContain("单花回实例过多（2560 个");
  expect(message).not.toContain("S006");
  expect(stored()).toEqual(initial);
  await enter("横向等分", "2");
  expect(stored().wenpus.main.layers[0]).toHaveProperty("div", [2, 1]);
  expect(screen.queryByRole("alert")).toBeNull();
});
it("增加团花阶数前预估单元规模，恰好 2000 个通过，超出时不提交", async () => {
  const { id } = createDesign({
    main: main({ type: "rosette", id: "main", group: "D2", items: items(40) }),
  });
  await open(id);
  await enter("旋转阶数", "25");
  expect(stored().wenpus.main.layers[0]).toHaveProperty("group", "D25");
  const previous = stored();
  await enter("旋转阶数", "26");
  expect(screen.getByRole("alert").textContent).toMatch(
    /S006.*2080.*2000.*未应用/,
  );
  expect(stored()).toEqual(previous);
});
it("载入高阶团花时不展开原稿、不投递检查，降低阶数后恢复正常预览", async () => {
  const worker = vi.fn();
  vi.stubGlobal("Worker", worker);
  const { id } = createDesign({
    main: main({
      type: "rosette",
      id: "main",
      group: "D2000",
      items: items(1),
    }),
  });
  await open(id);
  expect(screen.getByRole("alert").textContent).toMatch(
    /S006.*4000.*预览已降级/,
  );
  expect(screen.getByText("源实例预览")).toBeTruthy();
  expect(background()).toContain("image/svg+xml");
  expect(screen.queryByLabelText("移动实例")).toBeNull();
  expect(worker).not.toHaveBeenCalled();
  expect(stored().wenpus.main.layers[0]).toHaveProperty("group", "D2000");
  await enter("旋转阶数", "4");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(field("移动实例")).toBeTruthy();
  expect(stored().wenpus.main.layers[0]).toHaveProperty("group", "D4");
});
it("拦截跨界副本会暴增的尺寸，避免先渲染或扫描", async () => {
  const { id } = createDesign({ main: source });
  await open(id);
  const initial = stored();
  await enter("宽度", "2800");
  expect(screen.getByRole("alert").textContent).toContain("裁切副本过多");
  expect(stored()).toEqual(initial);
});
it("超限的模型提案在 Agent 渲染前拦截，不产生候选或修改原稿", async () => {
  const { id } = createDesign({ main: source });
  await open(id);
  const initial = stored();
  const fetch = vi.fn(async (url: string) =>
    String(url).endsWith("/api/kb")
      ? Response.json([])
      : Response.json({
          model: "test",
          choices: [
            {
              message: {
                content: JSON.stringify({
                  ops: [{ op: "set_div", layer: "main", div: [32, 40] }],
                }),
              },
            },
          ],
        }),
  );
  vi.stubGlobal("fetch", fetch);
  await act(() => {
    fireEvent.click(screen.getByRole("tab", { name: "AI 对话" }));
  });
  await change("改纹指令", "增加等分");
  await act(() => {
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
  });
  expect(screen.getByRole("alert").textContent).toMatch(/单花回实例过多.*2560/);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("button", { name: "采用" })).toBeNull();
  expect(stored()).toEqual(initial);
});
