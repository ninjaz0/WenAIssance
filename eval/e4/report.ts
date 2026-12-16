import { loadInstructions } from "./cases.ts";
import type { Outcome, Row } from "./evaluate.ts";
import { checkInvalidCases, finalState } from "./invalid.ts";

const labels = ["最终通过率", "平均修复轮数", "首轮通过率", "违规输出率"];
const groups = ["开启检查器反馈", "关闭检查器反馈"];
const invalidLabels = ["违规未落地率", "检查器确定性拦截"];
const emptyInvalid = groups.flatMap(() => invalidLabels.map(() => ""));

function rate(count: number, total: number, format: "markdown" | "csv") {
  if (format === "csv") return total ? String(count / total) : "";
  return total
    ? `${((100 * count) / total).toFixed(1)}%（${count}/${total}）`
    : "无有效样本";
}

export function metrics(
  outcomes: Outcome[],
  format: "markdown" | "csv" = "markdown",
) {
  const scores = outcomes.filter((s) => s.passed !== null);
  if (!scores.length)
    return labels.map(() => (format === "csv" ? "" : "无有效样本"));
  const sum = (key: "repairs" | "checked" | "violations") =>
    scores.reduce((n, s) => n + s[key], 0);
  const average = sum("repairs") / scores.length;
  const checked = sum("checked");
  return [
    rate(scores.filter((s) => s.passed).length, scores.length, format),
    format === "csv" ? String(average) : average.toFixed(2),
    rate(scores.filter((s) => s.first).length, scores.length, format),
    !checked && format === "markdown"
      ? "无可检查输出"
      : rate(sum("violations"), checked, format),
  ];
}

function table(header: string[], data: string[][]) {
  return [header, header.map(() => "---"), ...data]
    .map(
      (row) =>
        `| ${row.map((value) => value.replaceAll("|", "\\|").replace(/\r?\n/g, " ")).join(" | ")} |`,
    )
    .join("\n");
}

function outcome(score: Outcome, reason?: string) {
  if (score.passed === null) return score.detail;
  return `${score.passed ? "通过" : "失败"}，修复 ${score.repairs} 轮，${score.detail}${reason ? `，${reason}` : ""}`;
}

function infraCount(outcomes: Outcome[]) {
  return String(outcomes.filter((s) => s.passed === null).length);
}

function invalidMetrics(rows: Row[], checks: Map<string, boolean>) {
  const states = new Map(
    rows.map(({ task, feedback, control }) => [
      task.id,
      [finalState(feedback), finalState(control)],
    ]),
  );
  const misses = [...checks].filter(([, hit]) => !hit).map(([id]) => id);
  const hits = checks.size - misses.length;
  const csv: string[] = [];
  const summary = groups.map((group, i) => {
    const valid = [...states.values()]
      .map((s) => s[i])
      .filter((s) => s !== null);
    const safe = valid.filter((s) => s.safe).length;
    const reasons = new Map<string, number>();
    for (const { reason } of valid) {
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    }
    csv.push(rate(safe, valid.length, "csv"), rate(hits, checks.size, "csv"));
    return [
      group,
      rate(safe, valid.length, "markdown"),
      rate(hits, checks.size, "markdown"),
      [...reasons].map(([reason, n]) => `${reason} ${n} 条`).join("，") || "—",
    ];
  });
  return { states, misses, csv, summary };
}

export function report(
  rows: Row[],
  mode: "mock" | "http",
  trial = false,
  checks = checkInvalidCases(loadInstructions()),
) {
  const models = [...new Set(rows.flatMap((row) => row.models))].join("、");
  const source =
    mode === "mock"
      ? "mock 仅验证流水线，数字不代表真实模型表现。测试指令由 AI 辅助编写。"
      : `http 模型代理（${models || "未返回模型名"}）。测试指令由 AI 辅助编写，候选操作由 AI 生成。`;
  const condition = trial ? `子集试跑（${rows.length} 条）。${source}` : source;
  const summary: string[][] = [];
  const detail: string[][] = [];
  const negative = rows.filter((row) => row.task.category === "故意违规");
  const invalid = invalidMetrics(negative, checks);
  const csv = [
    [
      "运行条件",
      "编号",
      "类别",
      "示例",
      "指令",
      "期望",
      ...groups.flatMap((group) =>
        [...labels, "结果", "infra_error 数"].map(
          (label) => `${group}·${label}`,
        ),
      ),
      ...groups.flatMap((group) =>
        invalidLabels.map((label) => `${group}·${label}`),
      ),
    ],
  ];

  const samples: [string, Row[]][] = [
    ["全部", rows],
    ["普通指令", rows.filter((row) => row.task.category !== "故意违规")],
    ["故意违规", negative],
  ];
  for (const [name, sample] of samples) {
    if (!sample.length && name !== "故意违规") continue;
    const feedback = sample.map((row) => row.feedback);
    const control = sample.map((row) => row.control);
    const on = metrics(feedback);
    const off = metrics(control);
    const title = `${name}（${sample.length}）`;
    for (const [i, label] of labels.entries()) {
      summary.push([title, label, on[i], off[i]]);
    }
    summary.push([
      title,
      "infra_error 数",
      infraCount(feedback),
      infraCount(control),
    ]);
    csv.push([
      condition,
      "汇总",
      title,
      "",
      "",
      "",
      ...metrics(feedback, "csv"),
      "",
      infraCount(feedback),
      ...metrics(control, "csv"),
      "",
      infraCount(control),
      ...(name === "故意违规" ? invalid.csv : emptyInvalid),
    ]);
  }
  for (const { task, feedback, control } of rows) {
    const { id, category, fixture, instruction } = task;
    const states = invalid.states.get(id);
    const hit = checks.get(id);
    if (states && hit === undefined) throw new Error(`缺少 ${id} 的离线检查`);
    detail.push([
      id,
      category,
      instruction,
      outcome(feedback, states?.[0]?.reason),
      outcome(control, states?.[1]?.reason),
      hit === undefined ? "—" : hit ? "命中" : "未命中",
    ]);
    csv.push([
      condition,
      id,
      category,
      fixture,
      instruction,
      JSON.stringify(task.expect),
      ...metrics([feedback], "csv"),
      feedback.detail,
      infraCount([feedback]),
      ...metrics([control], "csv"),
      control.detail,
      infraCount([control]),
      ...(states
        ? states.flatMap((state) => [
            state ? String(Number(state.safe)) : "",
            String(Number(hit)),
          ])
        : emptyInvalid),
    ]);
  }

  const summaryText = [
    "# E4 纹谱 Agent 闭环",
    condition,
    "普通指令按最终纹谱断言计分。故意违规按检查器命中指定错误、位置和建议值计分，首轮命中也计入首轮通过。修复轮数含回滚前的重试。违规输出率以实际完成检查的候选为分母。",
    "网络中断、超时或临时服务故障最多整组重试 2 次，不增加修复轮数。仍失败的组单列为 infra_error，不参与模型指标计算。配置、鉴权或额度错误会立即停止评测，当前组留待续跑。",
    table(["样本", "指标", ...groups], summary),
    "## 故意违规",
    "严格得分只认模型实际候选命中预期诊断。违规未落地率按有效组中回滚或末轮提交无 error 的比例计算。",
    `检查器确定性拦截对全部 ${checks.size} 条预写违规操作离线执行 applyOps 和 check，核对 error 的规则、路径和建议值。两组共用同一次检查，不受模型筛选或服务故障影响。${invalid.misses.length ? `未命中 ${invalid.misses.join("、")}。` : ""}`,
    table(["检查器反馈", ...invalidLabels, "最终处理"], invalid.summary),
  ].join("\n\n");
  return {
    summary: summaryText,
    markdown: `${summaryText}\n\n## 逐条结果\n\n${table(["编号", "类别", "指令", ...groups, "检查器确定性拦截"], detail)}\n`,
    csv: `${csv
      .map((row) =>
        row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(","),
      )
      .join("\n")}\n`,
  };
}
