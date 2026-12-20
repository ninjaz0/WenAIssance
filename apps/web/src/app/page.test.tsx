// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/dom";
import { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDesign, exportDesign, updateWenpu } from "./design-store";
import { page } from "./page";
import { Shell } from "./shell";

let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(() => root.unmount());
  document.body.replaceChildren();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("首次打开才加载页面，旧分块失效时保留刷新重试入口", async () => {
  const load = vi.fn(async () => {
    throw Error("Failed to fetch dynamically imported module");
  });
  const Page = await page(load, "工作台");
  expect(load).not.toHaveBeenCalled();
  await act(() =>
    root.render(
      <Suspense>
        <Page />
      </Suspense>,
    ),
  );
  expect(load).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("alert").textContent).toContain("无法载入页面");
  expect(screen.getByRole("button", { name: "刷新重试" })).toBeTruthy();
});

it.each(["工具栏", "主导航"])(
  "%s 从副纹进入着纹再返回，保留同一设计和槽位",
  async (source) => {
    // jsdom 无图片解码和尺寸监听，走无画布的降级路径，只断言路由与设计状态。
    vi.stubGlobal(
      "Image",
      class {
        async decode() {}
      },
    );
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const main = exportDesign("demo").wenpus.main;
    const { id } = createDesign({ main });
    updateWenpu(id, "border", main);
    const path = `/workbench/${id}?slot=border`;
    const router = createMemoryRouter([{ path: "*", element: <Shell /> }], {
      initialEntries: [path],
    });
    const link = (name: string) => screen.getByRole("link", { name });
    const click = (target: HTMLElement) =>
      act(() => {
        fireEvent.click(target);
      });
    try {
      await act(() => root.render(<RouterProvider router={router} />));
      await act(() => vi.dynamicImportSettled());
      await click(link("创纹"));
      expect(link("创纹").getAttribute("href")).toBe(path);
      expect(link("结果").getAttribute("href")).toBe(`/result/${id}`);
      await click(
        source === "工具栏"
          ? screen.getByRole("button", { name: "去着纹" })
          : link("着纹"),
      );
      expect(router.state.location).toMatchObject({
        pathname: `/garment/${id}`,
        search: "?from=workbench&slot=border",
      });
      expect(link("创纹").getAttribute("href")).toBe(path);
      await click(link("创纹"));
      expect(screen.getByLabelText<HTMLSelectElement>("纹谱槽位").value).toBe(
        "border",
      );
      expect(router.state.location.pathname).toBe(`/workbench/${id}`);
    } finally {
      router.dispose();
    }
  },
);
