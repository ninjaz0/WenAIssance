import { expect, it } from "vitest";
import { loadInstructions } from "./cases.ts";
import { parseOptions } from "./options.ts";

const tasks = loadInstructions();

it("省略筛选时使用全部指令和原文件名", () => {
  expect(parseOptions([], tasks)).toEqual({
    llm: "mock",
    tasks,
    trial: false,
    stem: "mock",
    resume: false,
  });
  expect(parseOptions(["--llm", "http"], tasks).stem).toBe("http");
});

it("--out 覆盖默认前缀，--resume 不影响筛选", () => {
  expect(
    parseOptions(["--out", "trial-2", "--resume", "--limit", "1"], tasks),
  ).toMatchObject({
    stem: "trial-2",
    resume: true,
    tasks: [tasks[0]],
    trial: true,
  });
});

it.each(["", "..", "../full", "a/b", "a\\b", "C:full"])(
  "拒绝把 --out 当作路径 %s",
  (value) => {
    expect(() => parseOptions([`--out=${value}`], tasks)).toThrow("--out");
  },
);

it("--only 按给定顺序选择，--limit 随后截取，兼容 pnpm 的参数分隔符", () => {
  const result = parseOptions(
    [
      "--",
      "--llm",
      "http",
      "--limit",
      "2",
      "--only",
      "invalid-02, craft-04,structure-06",
    ],
    tasks,
  );
  expect(result.tasks.map((t) => t.id)).toEqual(["invalid-02", "craft-04"]);
  expect(result).toMatchObject({
    llm: "http",
    trial: true,
    stem: "http-trial",
  });
});

it("单独使用任一参数即隔离文件名，即使上限超过指令总数", () => {
  expect(parseOptions(["--only=craft-04"], tasks)).toMatchObject({
    tasks: [{ id: "craft-04" }],
    stem: "mock-trial",
  });
  expect(parseOptions(["--limit", "3"], tasks).tasks).toEqual(
    tasks.slice(0, 3),
  );
  expect(parseOptions(["--limit", "100"], tasks)).toMatchObject({
    stem: "mock-trial",
    tasks,
  });
});

it.each(["", "0", "-2", "1.5", "NaN", "1e2", "9007199254740992"])(
  "拒绝无效上限 %s",
  (value) => {
    expect(() => parseOptions([`--limit=${value}`], tasks)).toThrow("--limit");
  },
);

it.each([
  "",
  " ",
  "invalid-02,",
  "unknown",
  "craft-04,craft-04",
  "craft-04,unknown",
])("在调用模型前拒绝无效列表 %s", (value) => {
  expect(() => parseOptions(["--only", value, "--limit", "1"], tasks)).toThrow(
    "--only",
  );
});
