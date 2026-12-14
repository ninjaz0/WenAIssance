// 自动生成，请运行 pnpm contracts:generate 更新。

export interface Diagnostic {
  rule: string;
  level: "error" | "warning" | "hint";
  message: string;
  path?: string | null;
  suggest?: unknown;
  [k: string]: unknown;
}
