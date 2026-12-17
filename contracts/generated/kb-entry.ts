// 自动生成，请运行 pnpm contracts:generate 更新。

/**
 * 知识库条目编号，即 kb-entry 的 id，如 dragon、scroll-lotus。
 */
export type KbId = string;

export interface KbEntry {
  version: "0.1";
  id: KbId;
  name: string;
  aliases: string[];
  category: string;
  definition: string;
  meaning: string;
  combos: string[];
  periods: string[];
  carriers: string[];
  structures: string[];
  usage_hint: string | null;
  /**
   * @minItems 1
   */
  citations: [string, ...string[]];
  examples: string[];
  verified: {
    by: string | null;
    date: string | null;
    status: "draft" | "verified";
    [k: string]: unknown;
  };
  [k: string]: unknown;
}
