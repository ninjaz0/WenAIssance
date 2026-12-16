import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

it("12 月 15 日报告披露提示词与 structure-01 重合，剔除前后得分与逐条 CSV 一致", () => {
  const stem = join(import.meta.dirname, "results", "2026-12-15-gpt-6.3-astra");
  const summary = readFileSync(`${stem}.md`, "utf8").split("## 全量结果")[0];
  // 这份归档每条记录占一行，所有字段都用双引号包裹，断言内的引号已成对转义。
  const [header, ...records] = readFileSync(`${stem}.csv`, "utf8")
    .trimEnd()
    .split(/\r?\n/)
    .map((line) =>
      Array.from(line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g), (m) => m[1]),
    );
  const rows = records
    .map((record) => {
      expect(record).toHaveLength(header.length);
      return Object.fromEntries(header.map((name, i) => [name, record[i]]));
    })
    .filter((row) => row.编号 !== "汇总");
  const kept = rows.filter((row) => row.编号 !== "structure-01");
  const normal = kept.filter((row) => row.类别 !== "故意违规");
  for (const group of ["开启", "关闭"]) {
    for (const metric of ["首轮通过率", "最终通过率"]) {
      const column = `${group}检查器反馈·${metric}`;
      const rates = [rows, kept, normal].map(
        (sample) =>
          `${sample.filter((row) => row[column] === "1").length}/${sample.length}`,
      );
      expect(rates, column).toEqual(["37/40", "36/39", "33/33"]);
      for (const rate of rates) expect(summary).toContain(rate);
    }
  }
  expect(summary).toContain("1923419");
  expect(summary).toContain("structure-01");
  expect(summary).toContain("不能把这道题视为独立样本");
  expect(summary).toContain("未用新提示词重跑");
});
