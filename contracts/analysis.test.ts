import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateAnalysis } from "./index";

const read = (name: string) =>
  JSON.parse(
    readFileSync(
      join(import.meta.dirname, "fixtures", "analysis", name),
      "utf8",
    ),
  );
const lattice = read("met-69767.json");
const empty = read("no-lattice.json");

describe("analysis：晶格候选、选中索引和循环单元一致", () => {
  it("接受合法边界", () => {
    expect(validateAnalysis(empty)).toBe(true);
    for (const count of [1, 2, 3])
      for (let chosen = 0; chosen < count; chosen++)
        expect(
          validateAnalysis({
            ...lattice,
            lattices: lattice.lattices.slice(0, count),
            chosen,
          }),
          `${count} 个候选选第 ${chosen} 个`,
        ).toBe(true);
  });
  it.each([
    ["没有候选却选了第 0 个", { ...empty, chosen: 0 }],
    ["没有候选却给了单元", { ...empty, cell: lattice.cell }],
    [
      "1 个候选却选第 2 个",
      { ...lattice, lattices: lattice.lattices.slice(0, 1), chosen: 2 },
    ],
    [
      "2 个候选却选第 2 个",
      { ...lattice, lattices: lattice.lattices.slice(0, 2), chosen: 2 },
    ],
    ["有候选却未选", { ...lattice, chosen: null }],
    ["有候选却缺单元", { ...lattice, cell: null }],
  ])("拒绝：%s", (_, sample) => {
    expect(validateAnalysis(sample)).toBe(false);
  });
});

it("analysis：工作图长边不超过 1400 像素", () => {
  const image = (patch: object) => ({
    ...lattice,
    image: { ...lattice.image, ...patch },
  });
  expect(validateAnalysis(image({ width: 1400 }))).toBe(true);
  expect(validateAnalysis(image({ width: 1600 }))).toBe(false);
  expect(validateAnalysis(image({ height: 1401 }))).toBe(false);
});

it("analysis：文件引用只接受 /files/ 和相对路径，不含 .. 路径段", () => {
  const cell = (image: string) => ({
    ...lattice,
    cell: { ...lattice.cell, image },
  });
  for (const ok of ["/files/cells/an_x.png", "met-69767-cell.png"])
    expect(validateAnalysis(cell(ok)), ok).toBe(true);
  for (const bad of [
    "/files/../var/designs.sqlite3",
    "../secret.png",
    "cells/../../x.png",
    "https://example.com/x.png",
    "//example.com/x.png",
  ])
    expect(validateAnalysis(cell(bad)), bad).toBe(false);
});
