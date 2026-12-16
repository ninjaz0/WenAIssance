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

it("analysis：循环单元的 quad 可省略，给了就必须是 4 个点", () => {
  const quad = (value: unknown) => ({
    ...lattice,
    cell: { ...lattice.cell, quad: value },
  });
  const { quad: _, ...noQuad } = lattice.cell;
  expect(validateAnalysis({ ...lattice, cell: noQuad })).toBe(true);
  expect(validateAnalysis(quad(lattice.cell.quad))).toBe(true);
  expect(validateAnalysis(quad(lattice.cell.quad.slice(0, 3)))).toBe(false);
  expect(validateAnalysis(quad([...lattice.cell.quad, [1, 1]]))).toBe(false);
  expect(validateAnalysis(quad([[0, 0], [1, 0], [1, 1], [0]]))).toBe(false);
  expect(
    validateAnalysis(
      quad([
        [0, 0],
        [1, 0],
        [1, 1],
        [0, "1"],
      ]),
    ),
  ).toBe(false);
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

it("analysis：文件引用只接受 /files/ 和相对路径，路径段不能是 . 或 ..", () => {
  const cell = (image: string) => ({
    ...lattice,
    cell: { ...lattice.cell, image },
  });
  for (const ok of [
    "/files/cells/an_x.png",
    "met-69767-cell.png",
    "cells/a..b.png",
  ])
    expect(validateAnalysis(cell(ok)), ok).toBe(true);
  for (const bad of [
    "/files/../var/designs.sqlite3",
    "../secret.png",
    "cells/../../x.png",
    "./cells/a.png",
    "/files/..?v=1",
    "cells/..#v1",
    "/files/%2e%2e/a.png",
    "cells/part\n/../b.png",
    "cells/a.png\n",
    "/files/cells/a.png\n",
    "cells/a b.png",
    "/var/a.png",
    "https://example.com/x.png",
    "//example.com/x.png",
  ])
    expect(validateAnalysis(cell(bad)), bad).toBe(false);
});

it("analysis：色值不带末尾换行", () => {
  const [first, ...rest] = lattice.palette;
  const palette = [{ ...first, hex: `${first.hex}\n` }, ...rest];
  expect(validateAnalysis({ ...lattice, palette })).toBe(false);
  expect(validateAnalysis({ ...lattice, palette: [first, ...rest] })).toBe(
    true,
  );
});
