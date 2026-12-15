import type { KbEntry } from "@wenaissance/contracts";

// 合成数据只测试检索、逐字核对和绘制。与 data/kb 无关，不作知识解读。
export function fixture(id: string, name: string, meaning: string): KbEntry {
  return {
    version: "0.1",
    id,
    name,
    meaning,
    aliases: [],
    category: "测试",
    definition: `测试定义 · ${name}`,
    combos: [],
    periods: [],
    carriers: [],
    structures: [],
    examples: [],
    usage_hint: null,
    citations: [`https://example.test/${id}`, `测试用书 · ${name} · 第 2 页`],
    verified: { status: "verified", by: "test", date: "2026-12-15" },
  };
}

export const longevity = fixture("longevity", "寿字纹", "测试寓意 · 长寿安康");
export const wedding = fixture("pomegranate", "石榴纹", "测试寓意 · 婚庆");
export const business = fixture("peony", "牡丹纹", "测试寓意 · 开张大吉");
export const draft: KbEntry = {
  ...fixture("baoxiang", "待核验母题", "长寿安康"),
  usage_hint: "未核验提示",
  verified: { status: "draft", by: null, date: null },
};
export function choice(entry: KbEntry) {
  return { id: entry.id, quote: entry.meaning, citation: entry.citations[0] };
}
