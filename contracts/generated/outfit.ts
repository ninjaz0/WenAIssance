// 自动生成，请运行 pnpm contracts:generate 更新。

export type Outfit = {
  version: "0.1";
  id: string;
  template: string;
  params: {
    [k: string]: unknown;
  };
  patterns: {
    [k: string]: string;
  };
  assign: {
    [k: string]: {
      slot: string;
      scale?: number;
      /**
       * @minItems 2
       * @maxItems 2
       */
      offset?: [number, number];
      rotate?: number;
      [k: string]: unknown;
    };
  };
  placement: {
    /**
     * @minItems 2
     * @maxItems 2
     */
    [k: string]: [number, number];
  } | null;
  /**
   * 只收服装类 G 诊断。S005 等纹谱检查结果在页面上展示，不写入方案。
   */
  diagnostics:
    | (Diagnostic & {
        rule?: string;
        [k: string]: unknown;
      })[]
    | null;
  [k: string]: unknown;
};

export interface Diagnostic {
  rule: string;
  level: "error" | "warning" | "hint";
  message: string;
  path?: string | null;
  suggest?: unknown;
  [k: string]: unknown;
}
