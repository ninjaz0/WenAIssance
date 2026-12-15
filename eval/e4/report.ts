import type { Outcome, Row } from "./evaluate.ts";

const labels = ["最终通过率", "平均修复轮数", "首轮通过率", "违规输出率"];
const groups = ["开启检查器反馈", "关闭检查器反馈"];

export function metrics(
  outcomes: Outcome[],
  format: "markdown" | "csv" = "markdown",
) {
  const scores = outcomes.filter((s) => s.passed !== null);
  if (!scores.length)
    return labels.map(() => (format === "csv" ? "" : "无有效样本"));
  function rate(count: number, total: number) {
    if (format === "csv") return total ? String(count / total) : "";
    return total
      ? `${((100 * count) / total).toFixed(1)}%（${count}/${total}）`
      : "无可检查输出";
  }
  const sum = (key: "repairs" | "checked" | "violations") =>
    scores.reduce((n, s) => n + s[key], 0);
  const average = sum("repairs") / scores.length;
  return [
    rate(scores.filter((s) => s.passed).length, scores.length),
    format === "csv" ? String(average) : average.toFixed(2),
    rate(scores.filter((s) => s.first).length, scores.length),
    rate(sum("violations"), sum("checked")),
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

function outcome(score: Outcome) {
  if (score.passed === null) return score.detail;
  return `${score.passed ? "通过" : "失败"}，修复 ${score.repairs} 轮，${score.detail}`;
}

function infraCount(outcomes: Outcome[]) {
  return String(outcomes.filter((s) => s.passed === null).length);
}

export function report(rows: Row[], mode: "mock" | "http", trial = false) {
  const models = [...new Set(rows.flatMap((row) => row.models))].join("、");
  const source =
    mode === "mock"
      ? "mock 仅验证流水线，数字不代表真实模型表现。测试指令由 AI 辅助编写。"
      : `http 模型代理（${models || "未返回模型名"}）。测试指令由 AI 辅助编写，候选操作由 AI 生成。`;
  const condition = trial ? `子集试跑（${rows.length} 条）。${source}` : source;
  const summary: string[][] = [];
  const detail: string[][] = [];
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
    ],
  ];

  const samples: [string, Row[]][] = [
    ["全部", rows],
    ["普通指令", rows.filter((row) => row.task.category !== "故意违规")],
    ["故意违规", rows.filter((row) => row.task.category === "故意违规")],
  ];
  for (const [name, sample] of samples) {
    if (!sample.length) continue;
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
    ]);
  }
  for (const { task, feedback, control } of rows) {
    const { id, category, fixture, instruction } = task;
    detail.push([
      id,
      category,
      instruction,
      outcome(feedback),
      outcome(control),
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
    ]);
  }

  const summaryText = [
    "# E4 纹谱 Agent 闭环",
    condition,
    "普通指令按最终纹谱断言计分。故意违规按检查器命中指定错误、位置和建议值计分，首轮命中也计入首轮通过。修复轮数含回滚前的重试。违规输出率以实际完成检查的候选为分母。",
    "网络或代理故障最多整组重试 2 次，不增加修复轮数。仍失败的组单列为 infra_error，不参与各项指标计算。",
    table(["样本", "指标", ...groups], summary),
  ].join("\n\n");
  return {
    summary: summaryText,
    markdown: `${summaryText}\n\n## 逐条结果\n\n${table(["编号", "类别", "指令", ...groups], detail)}\n`,
    csv: `${csv
      .map((row) =>
        row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(","),
      )
      .join("\n")}\n`,
  };
}
