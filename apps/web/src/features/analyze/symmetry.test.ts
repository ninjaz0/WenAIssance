import { type Analysis, validateAnalysis } from "@wenaissance/contracts";
import { expect, it } from "vitest";
import fixture from "../../../../../contracts/fixtures/analysis/met-69767.json";
import {
  axisAngle,
  correctionOptions,
  correctionStep,
  sortOps,
  validCorrection,
} from "./symmetry";

if (!validateAnalysis(fixture)) throw new Error("示例解纹结果不合契约");
const base: Analysis = fixture;

function withLattice(
  kind: Analysis["lattices"][number]["kind"],
  width: number,
  height: number,
): Analysis {
  const cell = base.cell && { ...base.cell, width, height };
  return {
    ...base,
    lattices: [{ ...base.lattices[0], kind } as Analysis["lattices"][number]],
    chosen: 0,
    cell,
  };
}

it("纠正可选的群按晶格类型和单元高宽比过滤", () => {
  const rect = correctionOptions(withLattice("rect", 280, 200));
  expect(rect).toEqual(["p1", "p2", "pm", "pg", "pmm", "pmg", "pgg"]);
  expect(correctionOptions(withLattice("rect", 200, 204))).toContain("p4m");
  expect(correctionOptions(withLattice("oblique", 200, 300))).toEqual([
    "p1",
    "p2",
  ]);
  const centered = correctionOptions(withLattice("centered", 200, 300));
  expect(centered).toEqual(["p1", "p2", "cm", "cmm"]);
  const hex = correctionOptions(withLattice("hex", 200, 200 * Math.sqrt(3)));
  expect(hex).toEqual(expect.arrayContaining(["cmm", "p3", "p31m", "p6m"]));
  expect(hex).not.toContain("pm");
  // 六角格的单元若不是 √3 比例，3、6 次群放不进矩形花回，不提供。
  expect(correctionOptions(withLattice("hex", 200, 260))).not.toContain("p6");
  const rosette = correctionOptions({
    ...base,
    composition: "rosette",
    lattices: [],
    chosen: null,
    cell: null,
  });
  expect(rosette).toContain("D6");
  expect(rosette).not.toContain("p2");
  expect(
    correctionOptions({
      ...base,
      composition: "unknown",
      lattices: [],
      chosen: null,
      cell: null,
    }),
  ).toEqual([]);
});

it("与算法相同、不在可选范围或为空的纠正无效，不写步骤", () => {
  expect(validCorrection(base, "pmg")).toBe(true);
  expect(validCorrection(base, "p2")).toBe(false); // 与算法推测相同
  expect(validCorrection(base, "p4")).toBe(false); // 280×200 不是正方单元
  expect(validCorrection(base, "p6m")).toBe(false); // 矩形格不是六角格
  expect(validCorrection(base, "C4")).toBe(false); // 四方连续不能用团花群
  expect(validCorrection(base, null)).toBe(false);
  expect(correctionStep(base, "p4")).toBeNull();
  expect(correctionStep(base, null)).toBeNull();
});

it("纠正步骤写明算法原判和人工修订，不带模型名", () => {
  const at = "2026-12-19T08:00:00Z";
  expect(correctionStep(base, "pmg", at)).toEqual({
    at,
    actor: "human",
    action: "纠正对称群",
    model: null,
    note: "算法推测 p2（群置信度 0.70），人工改为 pmg。解纹结果保留算法原判。纹谱草稿仍以整块循环单元按 p1 平铺，图层群未改",
  });
  const unsure = {
    ...base,
    symmetry: { group: null, confidence: 0.4, ops: [] },
  };
  expect(correctionStep(unsure, "p2", at)?.note).toMatch(
    /^算法未给出群名，人工改为 p2/,
  );
});

it.each([
  ["p2mg", "unit", "基本区域按 p2mg 展开带饰"],
  ["p1", "cell", "完整单元沿带向平移"],
] as const)(
  "纠正 %s 带饰时按实际主图层说明草稿",
  (group, motif, explanation) => {
    const band = structuredClone(base);
    band.composition = "frieze";
    band.symmetry = { group, confidence: 0.7, ops: [] };
    band.wenpu_draft.layers = [
      { id: "ground", type: "fill", color: "c1" },
      {
        id: "main",
        type: "frieze",
        group,
        items: [{ motif, at: [0.25, 0.25], size: 35 }],
      },
    ];
    const note = correctionStep(band, "p2")?.note;
    expect(note).toContain("人工改为 p2");
    expect(note).toContain(explanation);
    expect(note).not.toContain("整块循环单元按 p1 平铺");
  },
);

it("轴角折到 0 到 180 度，操作按类型和得分排序", () => {
  expect(axisAngle([1, 0])).toBe(0);
  expect(axisAngle([-1, 0])).toBe(0);
  expect(axisAngle([0, -3])).toBe(90);
  expect(axisAngle([1, -1])).toBe(135);
  const ops: NonNullable<Analysis["symmetry"]>["ops"] = [
    { type: "glide", score: 0.9, axis: { point: [0, 0], dir: [1, 0] } },
    { type: "rot2", score: 0.7, center: [0, 0] },
    { type: "rot4", score: 0.66, center: [1, 1] },
    { type: "rot2", score: 0.8, center: [2, 2] },
  ];
  expect(sortOps(ops).map((o) => `${o.type}:${o.score}`)).toEqual([
    "rot4:0.66",
    "rot2:0.8",
    "rot2:0.7",
    "glide:0.9",
  ]);
  expect(ops[0]?.type).toBe("glide"); // 原数组不变
});
