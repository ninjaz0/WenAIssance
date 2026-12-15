// 仅供 pnpm dev 下从示例页的控制台显式调用，不进入应用入口。
import demo from "../../../../../contracts/fixtures/design/demo.json";
import { createDesign } from "../../app/design-store";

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

export async function measure(count = 500, group = "p2") {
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
      layers: [{ type: "wallpaper", group: "p1", id: "main", items }],
    },
  });
  const times = { color: [], group: [] };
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
    // 交替使用两个值。覆盖控件事件、落盘、React 提交、SVG 解码和后续绘制机会。
    for (let i = 0; i < 24; i++) {
      for (const key of ["color", "group"]) {
        const field = document.querySelector(
          key === "group"
            ? 'select[aria-label="对称群"]'
            : 'input[aria-label="选取墨"]',
        );
        const previous = sheet.style.backgroundImage;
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
        while (previous === sheet.style.backgroundImage) {
          if (performance.now() - start > 2000)
            throw Error(`${key} 预览未更新`);
          await frame();
        }
        const image = new Image();
        image.src = sheet.style.backgroundImage.slice(5, -2);
        await image.decode();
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
  } finally {
    navigate(original);
    localStorage.removeItem(`wenaissance:v0.1:design:${id}`);
    await frame();
    await frame();
  }
}
