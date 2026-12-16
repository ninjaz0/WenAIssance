// 仅供 pnpm dev 下从示例页的控制台显式调用，不进入应用入口。
import demo from "../../../../../contracts/fixtures/design/demo.json";
import { createDesign, exportDesign } from "../../app/design-store";
import { complexity } from "./complexity";

function frame() {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}
function navigate(path) {
  window.history.replaceState(window.history.state, "", path);
  window.dispatchEvent(
    new PopStateEvent("popstate", { state: window.history.state }),
  );
}
function report(times) {
  const sorted = times.toSorted((a, b) => a - b);
  const quantile = (p) =>
    Number(sorted[Math.ceil(sorted.length * p) - 1].toFixed(1));
  return {
    samples: times.length,
    p50: quantile(0.5),
    p95: quantile(0.95),
    max: quantile(1),
    under100: sorted.filter((t) => t < 100).length,
  };
}

async function sample(count, group, run) {
  if (
    location.pathname !== "/workbench/demo" ||
    document.visibilityState !== "visible"
  )
    throw Error("请在前台打开 /workbench/demo 后运行");
  const original = location.href;
  const main = demo.wenpus.main;
  const items = Array.from({ length: count }, (_, i) => ({
    motif: i % 2 ? "flower" : "fret",
    at: [
      ((i % 25) + 0.5) / 25,
      (Math.floor(i / 25) + 0.5) / Math.ceil(count / 25),
    ],
    size: 2,
  }));
  const { id } = createDesign({
    name: "工作台测量",
    main: {
      ...main,
      repeat: { w: 80, h: 80 },
      layers: [
        {
          type: /^[CD]\d+$/.test(group) ? "rosette" : "wallpaper",
          group,
          id: "main",
          items,
        },
      ],
    },
  });

  try {
    navigate(`/workbench/${id}`);
    for (
      let j = 0;
      j < 90 && document.querySelector("h1")?.textContent !== "工作台测量";
      j++
    )
      await frame();
    if (document.querySelector("h1")?.textContent !== "工作台测量")
      throw Error("测试设计未载入");
    await frame();
    const sheet = document.querySelector(".wb-sheet");
    return await run(sheet, id);
  } finally {
    navigate(original);
    localStorage.removeItem(`wenaissance:v0.1:design:${id}`);
    await frame();
    await frame();
  }
}

function surfaces(sheet) {
  return [sheet, ...sheet.querySelectorAll(".wb-static,.wb-live")]
    .map((el) => el.style.backgroundImage)
    .filter(Boolean);
}
async function decode(sheet) {
  const urls = surfaces(sheet);
  if (!urls.length) throw Error("没有可测量的预览");
  await Promise.all(
    urls.map(async (url) => {
      const image = new Image();
      image.src = url.slice(5, -2);
      await image.decode();
    }),
  );
}
export async function measure(count = 500, group = "p2") {
  return sample(count, "p1", async (sheet) => {
    const times = { color: [], group: [] };
    // 交替使用两个值。覆盖控件事件、落盘、React 提交、SVG 解码和后续绘制机会。
    for (let i = 0; i < 24; i++) {
      for (const key of ["color", "group"]) {
        const field = document.querySelector(
          key === "group"
            ? 'select[aria-label="对称群"]'
            : 'input[aria-label="选取墨"]',
        );
        const previous = surfaces(sheet).join();
        await frame();
        const start = performance.now();
        field.value =
          key === "group"
            ? i % 2
              ? "p1"
              : group
            : i % 2
              ? "#233d39"
              : "#a33824";
        field.dispatchEvent(new Event("change", { bubbles: true }));
        while (previous === surfaces(sheet).join()) {
          const error = document.querySelector(".wb [role=alert]");
          if (error) throw Error(error.textContent);
          if (performance.now() - start > 2000)
            throw Error(`${key} 预览未更新`);
          await frame();
        }
        await decode(sheet);
        await frame();
        if (i >= 4) times[key].push(performance.now() - start);
      }
    }
    return {
      count,
      targetGroup: group,
      color: report(times.color),
      group: report(times.group),
    };
  });
}

// 每次 rAF 发送一个输入事件，直到下次回调才能记入该帧耗时。
// 先完成图像解码和检查，单独记录按下、松手，不将加载算进连续拖动。
async function gesture(kind, n, view, id) {
  document.querySelector('[aria-label="复位画布"]').click();
  await frame();
  await frame();
  const target =
    kind === "move" ? view.querySelector('[data-handle="move"]') : view;
  if (!target) throw Error("没有可拖动的实例");
  const rect = target.getBoundingClientRect();
  function pointer(type, i) {
    const angle = (i * Math.PI) / 24;
    (type === "pointerdown" ? target : view).dispatchEvent(
      new PointerEvent(type, {
        pointerId: 1,
        pointerType: "mouse",
        bubbles: true,
        cancelable: true,
        buttons: type === "pointerup" ? 0 : 1,
        clientX: rect.x + rect.width / 2 + 40 * Math.sin(angle),
        clientY: rect.y + rect.height / 2 + 18 * (1 - Math.cos(angle)),
      }),
    );
  }
  const start = performance.now();
  if (kind !== "zoom") pointer("pointerdown", 0);
  await frame();
  const down = performance.now() - start;
  const samples = [];
  const warmup = 12;
  const zoom = document.querySelector('[aria-label="缩放比例"]');
  const sheet = view.querySelector(".wb-sheet");
  const live = view.querySelector(".wb-live");
  const visual = () =>
    kind === "zoom"
      ? zoom.textContent
      : kind === "move"
        ? (live ?? sheet).style.backgroundImage
        : sheet.style.transform;
  let previous = visual();
  let changes = 0;
  let last = performance.now();
  for (let i = 1; i <= warmup + n; i++) {
    if (kind === "zoom") {
      view.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          deltaY: Math.floor((i + 3) / 8) % 2 ? 80 : -80,
        }),
      );
    } else pointer("pointermove", i);
    await frame();
    const now = performance.now();
    if (i > warmup) samples.push(now - last);
    last = now;
    const next = visual();
    if (i > warmup && next !== previous) changes++;
    previous = next;
  }
  if (kind !== "zoom") {
    pointer("pointerup", warmup + n);
    pointer("lostpointercapture", warmup + n);
  }
  await frame();
  await frame();
  const release = performance.now() - last;
  if (kind === "move") {
    const ops = exportDesign(id).wenpus.main.provenance.ops;
    if (ops.length !== 1 || ops[0].op !== "transform_item")
      throw Error("未提交一次实例变换");
  }
  if (!changes) throw Error("画布未响应输入");
  const { p50, p95, max } = report(samples);
  return {
    fps: Number(
      ((1000 * n) / samples.reduce((sum, x) => sum + x, 0)).toFixed(1),
    ),
    p50,
    p95,
    max,
    changes,
    down: Math.round(down),
    release: Math.round(release),
  };
}

export function measureFrames(
  count = 250,
  group = "p4m",
  frames = 90,
  actions = ["pan", "zoom", "move"],
) {
  return sample(count, group, async (sheet, id) => {
    const view = sheet.parentElement;
    const { cell: expanded, warning } = complexity(
      exportDesign(id).wenpus.main,
    );
    if (warning) throw Error(warning);
    await decode(sheet);
    const start = performance.now();
    while (
      document
        .querySelector(".wb-inspector")
        ?.textContent.includes("正在检查") &&
      performance.now() - start < 5000
    )
      await frame();
    for (let i = 0; i < 8; i++) await frame();
    const result = { count, group, expanded, frames };
    for (const kind of actions)
      result[kind] = await gesture(kind, frames, view, id);
    return result;
  });
}
