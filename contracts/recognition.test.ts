import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateRecognition } from "./index";

const read = (name: string) =>
  JSON.parse(
    readFileSync(
      join(import.meta.dirname, "fixtures", "recognition", name),
      "utf8",
    ),
  );
const hit = read("met-69767.json");
const none = read("out-of-taxonomy.json");
const similar = hit.similar[0];
const withSource = (source: object) => ({
  ...hit,
  similar: [{ ...similar, source }],
});
const { url: _url, ...noUrl } = similar.source;
const { license: _license, ...noLicense } = similar.source;

describe("recognition：母题、相似文物和知识卡", () => {
  it("接受示例与合法边界", () => {
    expect(validateRecognition(hit)).toBe(true);
    expect(validateRecognition(none)).toBe(true);
    expect(validateRecognition({ ...hit, extra: 1 })).toBe(true);
    expect(validateRecognition({ ...hit, kb_cards: ["dragon"] })).toBe(true);
    expect(
      validateRecognition({
        ...hit,
        similar: [{ ...similar, image: "/files/refs/met-67953.jpg" }],
      }),
    ).toBe(true);
    expect(
      validateRecognition({ ...none, out_of_taxonomy: true, motifs: [] }),
    ).toBe(true);
  });
  it.each([
    ["母题超过 3 个", { ...hit, motifs: [...hit.motifs, ...hit.motifs] }],
    [
      "置信度大于 1",
      { ...hit, motifs: [{ ...hit.motifs[0], confidence: 1.2 }] },
    ],
    ["在 24 类之内却没有母题", { ...hit, motifs: [] }],
    ["知识库编号带大写", { ...hit, kb_cards: ["Dragon"] }],
    ["知识库编号末尾换行", { ...hit, kb_cards: ["dragon\n"] }],
    ["知识卡重复", { ...hit, kb_cards: ["dragon", "dragon"] }],
    ["相似文物超过 5 个", { ...hit, similar: Array(6).fill(similar) }],
    ["相似文物缺馆藏链接", withSource(noUrl)],
    ["相似文物缺许可", withSource(noLicense)],
    [
      "相似文物链接不是 https",
      withSource({ ...similar.source, url: "http://example.com/1" }),
    ],
    [
      "缩略图路径跳出目录",
      { ...hit, similar: [{ ...similar, image: "/files/../x.jpg" }] },
    ],
    ["相似度小于 0", { ...hit, similar: [{ ...similar, score: -0.1 }] }],
    [
      "年代计数为 0",
      { ...hit, period_distribution: [{ label: "明", count: 0 }] },
    ],
    ["构图类型未知", { ...hit, composition: "spiral" }],
    ["编号前缀不对", { ...hit, id: "an_123" }],
    ["缺模型信息", { ...hit, model: undefined }],
    ["调用时间格式不对", { ...hit, model: { name: "m", at: "昨天" } }],
  ])("拒绝：%s", (_, sample) => {
    expect(validateRecognition(JSON.parse(JSON.stringify(sample)))).toBe(false);
  });
});
