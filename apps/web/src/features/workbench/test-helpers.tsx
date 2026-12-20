import { fireEvent, screen } from "@testing-library/dom";
import { validateDesign } from "@wenaissance/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, vi } from "vitest";
import { Shell } from "../../app/shell";

let root: Root;
let router: ReturnType<typeof createMemoryRouter> | undefined;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(() => root.unmount());
  router?.dispose();
  router = undefined;
  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

export async function open(id: string) {
  const path = `/workbench/${id}`;
  if (router) {
    // 保持同一外壳，实际改变路由参数，验证编辑器切换时的清理。
    const current = router;
    await act(() => current.navigate(path));
  } else {
    const current = createMemoryRouter([{ path: "*", element: <Shell /> }], {
      initialEntries: [path],
    });
    router = current;
    await act(() => root.render(<RouterProvider router={current} />));
  }
  // jsdom 走浏览器路由，工作台组件按需加载。
  await act(() => vi.dynamicImportSettled());
}
export const field = (name: string) => screen.getByLabelText(name);
export const click = (name: string | RegExp) =>
  act(() => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
export const change = (name: string, value: string) =>
  act(() => {
    fireEvent.change(field(name), { target: { value } });
  });
export function background() {
  const sheet = document.querySelector<HTMLElement>(".wb-sheet");
  if (!sheet) throw Error("找不到纹样画布");
  return sheet.style.backgroundImage;
}

export function stored(id?: string) {
  const key = id ? `wenaissance:v0.1:design:${id}` : localStorage.key(0);
  const json = key && localStorage.getItem(key);
  const design: unknown = json && JSON.parse(json);
  if (!validateDesign(design)) throw Error("本机设计不符合契约");
  return design;
}
