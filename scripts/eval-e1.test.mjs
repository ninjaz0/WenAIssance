import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEV_SET, plan } from "./eval-e1.mjs";

const missing = () => false;
const present = () => true;
const script = join(import.meta.dirname, "eval-e1.mjs");

describe("pnpm eval:e1", () => {
  it("默认跑正式基准，参数原样转给 run.py", () => {
    expect(plan([], missing)).toEqual({ steps: [["run.py"]] });
    expect(plan(["--", "--local", "--jobs", "6"], missing)).toEqual({
      steps: [["run.py", "--local", "--jobs", "6"]],
    });
  });

  it("正式模式不自己生成合成集，正式集只由 run.py 按它的参数生成", () => {
    for (const args of [[], ["--quick"], ["--name", "benchmark", "--regen"]]) {
      const { steps } = plan(args, missing);
      expect(steps.map(([name]) => name)).toEqual(["run.py"]);
    }
  });

  it("--dev 只读写开发集，缺标签时先生成", () => {
    expect(DEV_SET).not.toBe("benchmark");
    expect(plan(["--dev"], missing)).toEqual({
      steps: [
        ["synth.py", "--name", DEV_SET],
        ["dev.py", "--name", DEV_SET],
      ],
    });
    expect(plan(["--dev"], present)).toEqual({
      steps: [["dev.py", "--name", DEV_SET]],
    });
  });

  it("--dev 拒绝改集名、重建和筛选，避免覆盖其他结果", () => {
    for (const extra of [
      ["--name", "benchmark"],
      ["--regen"],
      ["--only", "p4g"],
    ]) {
      expect(plan(["--dev", ...extra], present).error).toMatch(/--dev/);
    }
    const result = spawnSync(
      process.execPath,
      [script, "--dev", "--only", "nonexistent"],
      { encoding: "utf8" },
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/--dev 不接受其他参数/);
  });
});
