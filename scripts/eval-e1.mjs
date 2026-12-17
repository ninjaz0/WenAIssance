// E1 对称判别评测，都在仓库根目录运行。
//   pnpm eval:e1 [参数]  正式基准：参数原样转给 eval/e1/run.py，例如 --local、--quick
//   pnpm eval:e1 --dev   12/16 开发集：还没生成就先跑 synth.py，再跑 dev.py
// 这里只转发。正式集的生成参数和结果目录由 run.py 管理，不会改动 var/eval/e1/benchmark。
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hasVision, root, vision } from "./paths.mjs";

export const DEV_SET = "dev";

export function plan(argv, exists = existsSync) {
  const args = argv.filter((arg) => arg !== "--");
  if (!args.includes("--dev")) return { steps: [["run.py", ...args]] };
  if (args.length > 1)
    return {
      error:
        "--dev 不接受其他参数。只跑部分图请运行 uv run --project services/vision python eval/e1/dev.py --name dev --only <编号前缀>。",
    };
  const labels = join(root, "var", "eval", "e1", DEV_SET, "labels.json");
  return {
    steps: [
      ...(exists(labels) ? [] : [["synth.py", "--name", DEV_SET]]),
      ["dev.py", "--name", DEV_SET],
    ],
  };
}

function main() {
  const { steps, error } = plan(process.argv.slice(2));
  if (error) {
    console.error(error);
    return 2;
  }
  if (!hasVision) {
    console.error(
      "E1 需要视觉服务，请先确认 services/vision 存在并运行 pnpm setup。",
    );
    return 1;
  }
  for (const [script, ...args] of steps) {
    const file = join(root, "eval", "e1", script);
    if (!existsSync(file)) {
      console.error(`缺少 eval/e1/${script}。`);
      return 1;
    }
    const result = spawnSync(
      "uv",
      ["run", "--project", vision, "python", file, ...args],
      { cwd: root, stdio: "inherit" },
    );
    if (result.error) {
      console.error(`无法运行 uv：${result.error.message}`);
      return 1;
    }
    if (result.status !== 0) return result.status ?? 1;
  }
  return 0;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  process.exitCode = main();
