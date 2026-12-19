// @vitest-environment jsdom
import { screen } from "@testing-library/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { applyOps } from "../../../../../packages/wenpu/src/index";
import {
  createDesign,
  exportDesign,
  updateWenpu,
} from "../../app/design-store";
import { saveSample, startSample } from "../garment/design";
import Result from "./result";

let root: Root | undefined;
afterEach(async () => {
  await act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function show(id: string) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(() =>
    root?.render(
      <MemoryRouter initialEntries={[`/result/${id}`]}>
        <Routes>
          <Route path="/result/:designId" element={<Result />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
}

it("从尚未着纹到制卡始终保留本机设计编号，改稿后要重新着纹", async () => {
  const main = exportDesign("demo").wenpus.main;
  const design = createDesign({ main });
  await show(design.id);
  const link = (name: string) =>
    screen.getByRole("link", { name }).getAttribute("href");
  expect(link("先着纹，再生成设计卡")).toBe(`/garment/${design.id}`);
  const sample = await startSample(
    design,
    "main",
    new AbortController().signal,
  );
  await act(() => saveSample(design.id, sample));
  expect(link("查看设计卡")).toBe(`/card/${design.id}`);
  const changed = applyOps(
    main,
    [{ op: "set_color", color: "ink", hex: "#A33824" }],
    { actor: "human" },
  );
  await act(() => updateWenpu(design.id, "main", changed));
  expect(screen.getByRole("status").textContent).toContain("重新着纹");
  expect(screen.queryByRole("link", { name: "查看设计卡" })).toBeNull();
  expect(link("用当前纹谱重新着纹")).toBe(
    `/garment/${design.id}?from=workbench&slot=main`,
  );
  const updated = await startSample(
    exportDesign(design.id),
    "main",
    new AbortController().signal,
  );
  await act(() => saveSample(design.id, updated));
  expect(link("查看设计卡")).toBe(`/card/${design.id}`);
});

it("未知设计提示找不到，不自动进入示例或制卡", async () => {
  await show("ds_missing");
  expect(screen.getByText(/找不到这份设计/)).toBeTruthy();
  expect(screen.queryByRole("link", { name: "查看设计卡" })).toBeNull();
});
