// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/dom";
import type { Wenpu } from "@wenaissance/contracts";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { renderTile } from "../../../../../packages/wenpu/src/index";
import { renderPixels } from "../../../../../packages/wenpu/src/node-raster";
import { createDesign, exportDesign } from "../../app/design-store";
import { background, change, click, field, open, stored } from "./test-helpers";

afterEach(() => vi.restoreAllMocks());

async function editor(main = exportDesign("demo").wenpus.main) {
  // jsdom 26 没有 PointerEvent。保留浏览器的鼠标坐标和独立的指针编号。
  vi.stubGlobal(
    "PointerEvent",
    class extends MouseEvent {
      readonly pointerId: number;
      constructor(type: string, init: PointerEventInit) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
      }
    },
  );
  const design = createDesign({ main });
  await open(design.id);
  return screen.getByRole("application");
}

function point(clientX: number, clientY: number, pointerId = 1) {
  return { clientX, clientY, pointerId, button: 0 };
}

function frieze(y: number, centered: boolean): Wenpu {
  return {
    ...exportDesign("demo").wenpus.main,
    repeat: { w: 80, h: 80 },
    motifs: {
      square: {
        kind: "path",
        viewBox: [0, 0, 4, 4],
        paths: [{ d: "M0 0H4V4H0Z", fill: "ink" }],
      },
    },
    layers: [
      {
        type: "frieze",
        id: "band",
        group: "p1",
        centered,
        div: [1, 2],
        items: [{ motif: "square", at: [0.25, y], size: 4 }],
      },
    ],
  };
}

it.each([
  {
    name: "带心向下跨行",
    centered: true,
    start: 0.95,
    mm: 4,
    at: [0.75, 0.05],
    y: 42,
  },
  {
    name: "带心向上跨行",
    centered: true,
    start: 0.05,
    mm: -4,
    at: [0.75, 0.95],
    y: 78,
  },
  {
    name: "带心跨两行",
    centered: true,
    start: 0.95,
    mm: 44,
    at: [0.25, 0.05],
    y: 2,
  },
  {
    name: "关闭带心",
    centered: false,
    start: 0.95,
    mm: 4,
    at: [0.25, 0.05],
    y: 42,
  },
])(
  "带饰拖动 $name 后图案保持在横坐标 20 毫米",
  async ({ centered, start, mm, at, y }) => {
    const view = await editor(frieze(start, centered));
    await act(() => {
      fireEvent.pointerDown(field("移动实例"), point(100, 100));
      fireEvent.pointerMove(view, point(100, 100 + mm * 2.5));
      fireEvent.pointerUp(view, point(100, 100 + mm * 2.5));
    });
    const main = stored().wenpus.main;
    // 每毫米一个像素，直接读取渲染后的不透明方块，避免只验证折回坐标。
    const { width, pixels } = await renderPixels(renderTile(main).svg, 25.4);
    const occupied = [20, 60].filter(
      (x) => pixels[(y * width + x) * 4 + 3] === 255,
    );
    expect(occupied).toEqual([20]);
    expect(main.provenance.ops).toMatchObject([{ op: "transform_item", at }]);
  },
);

it.each([
  { centered: true, y: 0.99, key: "ArrowDown", at: [0.75, 0] },
  { centered: true, y: 0, key: "ArrowUp", at: [0.75, 0.99] },
  { centered: false, y: 0, key: "ArrowUp", at: [0.25, 0.99] },
])(
  "带饰方向键 $key 跨行按带心状态 $centered 换算",
  async ({ centered, y, key, at }) => {
    await editor(frieze(y, centered));
    await act(() => {
      fireEvent.keyDown(field("移动实例"), { key });
    });
    expect(stored().wenpus.main.provenance.ops).toMatchObject([
      { op: "transform_item", at },
    ]);
  },
);

it("连续拖动只改变本地预览，松手按最后坐标提交一个操作并可撤销", async () => {
  const view = await editor();
  const start = stored();
  const write = vi.spyOn(Storage.prototype, "setItem");
  await act(() => {
    fireEvent.pointerDown(field("移动实例"), point(100, 100));
  });
  const live = view.querySelector<HTMLElement>(".wb-live");
  const before = live?.style.backgroundImage;
  const rest = view.querySelector<HTMLElement>(".wb-static");
  const cached = rest?.style.backgroundImage;
  expect(before).toBeTruthy();
  expect(cached).toBeTruthy();
  await act(() => {
    for (let i = 1; i <= 30; i++)
      fireEvent.pointerMove(view, point(100 + i, 100 - i));
  });
  await new Promise(requestAnimationFrame);
  expect(live?.style.backgroundImage).not.toBe(before);
  expect(rest?.style.backgroundImage).toBe(cached);
  expect(stored()).toEqual(start);
  expect(write).not.toHaveBeenCalled();
  await act(() => {
    fireEvent.pointerUp(view, point(140, 80));
  });
  expect(write).toHaveBeenCalledTimes(1);
  expect(stored().wenpus.main.provenance).toMatchObject({
    ops: [{ op: "transform_item", index: 0, layer: "main", at: [0.7, 0.4] }],
    human: [{ ops: [0, 1] }],
  });
  await click("撤销");
  expect(stored().wenpus).toEqual(start.wenpus);
  await click("重做");
  expect(stored().wenpus.main.provenance.ops).toHaveLength(1);
});

it("选中非首个实例后按等分和缩放换算成单元坐标，越界处循环", async () => {
  const view = await editor();
  await change("当前实例", "1");
  await act(() => {
    field("横向等分").focus();
  });
  await change("横向等分", "2");
  await act(() => {
    field("横向等分").blur();
  });
  await click("放大");
  await act(() => {
    fireEvent.pointerDown(field("移动实例"), point(100, 100));
    fireEvent.pointerMove(view, point(78, 144));
    fireEvent.pointerUp(view, point(78, 144));
  });
  expect(stored().wenpus.main.provenance.ops.at(-1)).toMatchObject({
    op: "transform_item",
    index: 1,
    at: [0.9, 0.3],
  });
});

it.each(["Esc", "pointercancel", "lostpointercapture"])(
  "%s 中断拖动不写入设计，其他指针不能提交",
  async (reason) => {
    const view = await editor();
    const start = stored(),
      image = background();
    await act(() => {
      fireEvent.pointerDown(field("移动实例"), point(50, 50));
      fireEvent.pointerMove(view, point(62, 68));
      fireEvent.pointerUp(view, point(10, 10, 2));
    });
    await act(() => {
      if (reason === "Esc") fireEvent.keyDown(view, { key: "Escape" });
      else
        fireEvent(
          view,
          new PointerEvent(reason, { bubbles: true, pointerId: 1 }),
        );
      fireEvent.pointerUp(view, point(62, 68));
    });
    expect(stored()).toEqual(start);
    expect(background()).toBe(image);
  },
);

it("缩放和旋转手柄分别提交一次实例变换，空白平移不写入", async () => {
  const view = await editor();
  for (const [target, x, y] of [
    [view, 80, 0],
    [field("缩放实例"), 75, 0],
    [field("旋转实例"), 0, 50],
  ] as const) {
    await act(() => {
      fireEvent.pointerDown(target, point(50, 0));
      fireEvent.pointerMove(view, point(x, y));
      fireEvent.pointerUp(view, point(x, y));
    });
  }
  expect(stored().wenpus.main.provenance.ops).toMatchObject([
    { op: "transform_item", size: 60 },
    { op: "transform_item", rotate: 90 },
  ]);
});
