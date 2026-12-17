// E1 对称判别评测：pnpm eval:e1 [--name dev] [--only p4g] [--regen]
// 合成集还没生成（或给了 --regen）时先跑 eval/e1/synth.py，再跑 eval/e1/dev.py 出结果表和混淆矩阵。
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { hasVision, root, vision } from "./paths.mjs";

let values;
try {
  ({ values } = parseArgs({
    args: process.argv.slice(2).filter((arg) => arg !== "--"),
    options: {
      name: { type: "string", default: "dev" },
      only: { type: "string" },
      regen: { type: "boolean", default: false },
    },
  }));
} catch (error) {
  console.error(error.message);
  console.error("用法：pnpm eval:e1 [--name 集名] [--only 编号前缀] [--regen]");
  process.exit(2);
}
if (!hasVision) {
  console.error(
    "E1 需要视觉服务，请先确认 services/vision 存在并运行 pnpm setup。",
  );
  process.exit(1);
}

function python(script, args) {
  const result = spawnSync(
    "uv",
    [
      "run",
      "--project",
      vision,
      "python",
      join(root, "eval", "e1", script),
      ...args,
    ],
    { cwd: root, stdio: "inherit" },
  );
  if (result.error) {
    console.error(`无法运行 uv：${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const labels = join(root, "var", "eval", "e1", values.name, "labels.json");
if (values.regen || !existsSync(labels)) {
  console.log(`生成合成集 var/eval/e1/${values.name}/ …`);
  python("synth.py", ["--name", values.name]);
}
python("dev.py", [
  "--name",
  values.name,
  ...(values.only ? ["--only", values.only] : []),
]);
