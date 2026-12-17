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
const near = read("near-references.json");
const similar = hit.similar[0];
const withSource = (source: object) => ({
  ...hit,
  similar: [{ ...similar, source }],
});
const withImage = (image: string) => ({
  ...hit,
  similar: [{ ...similar, image }],
});
const withAt = (at: string) => ({ ...hit, model: { ...hit.model, at } });
const withUrl = (url: string) => withSource({ ...similar.source, url });
const { url: _url, ...noUrl } = similar.source;
const { license: _license, ...noLicense } = similar.source;

describe("recognition：母题、相似文物和知识卡", () => {
  it("接受示例与合法边界", () => {
    expect(validateRecognition(hit)).toBe(true);
    expect(validateRecognition({ ...hit, extra: 1 })).toBe(true);
    expect(validateRecognition({ ...hit, kb_cards: ["dragon"] })).toBe(true);
    expect(
      validateRecognition({
        ...hit,
        similar: [{ ...similar, image: "/files/refs/met-67953.jpg" }],
      }),
    ).toBe(true);
    expect(
      validateRecognition(
        withImage(
          "https://a.example/p_1-2~3/x.jpg?q=%E9%BE%99&b=[1]@!$'()*+,;=:#f",
        ),
      ),
    ).toBe(true);
  });
  it("不在 24 类内时，可列 0 到 3 个表内相近参考，知识卡始终为空", () => {
    expect(validateRecognition(none)).toBe(true);
    expect(validateRecognition(near)).toBe(true);
    const third = { ...hit.motifs[0], confidence: 0.05 };
    expect(
      validateRecognition({ ...near, motifs: [...near.motifs, third] }),
    ).toBe(true);
  });
  it.each([
    ["母题超过 3 个", { ...hit, motifs: [...hit.motifs, ...hit.motifs] }],
    [
      "置信度大于 1",
      { ...hit, motifs: [{ ...hit.motifs[0], confidence: 1.2 }] },
    ],
    ["在 24 类之内却没有母题", { ...hit, motifs: [] }],
    ["表外结果带知识卡", { ...none, kb_cards: ["dragon"] }],
    ["相近参考当作知识卡", { ...near, kb_cards: [near.motifs[0].kb] }],
    [
      "表内相近参考超过 3 个",
      { ...near, motifs: [...near.motifs, ...near.motifs] },
    ],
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
    // 以下边界在 Ajv 和 Python 两端须一致，对照 test_recognition.py
    ["缩略图地址含 U+0005", withImage("https://a\u0005b.jpg")],
    ["缩略图地址含退格", withImage("https://a\bb.jpg")],
    ["缩略图地址含 U+0085", withImage("https://a\u0085b.jpg")],
    ["缩略图地址含 U+FEFF", withImage("https://a\ufeffb.jpg")],
    ["缩略图地址含 U+00A0", withImage("https://a\u00a0b.jpg")],
    ["缩略图地址含全角空格", withImage("https://a\u3000b.jpg")],
    ["缩略图地址含空格", withImage("https://a b.jpg")],
    ["缩略图地址含反斜杠", withImage("https://a\\b.jpg")],
    ["缩略图地址含未编码中文", withImage("https://a.example/龙.jpg")],
    ["缩略图地址末尾换行", withImage("https://a.example/b.jpg\n")],
    ["缩略图地址只有协议头", withImage("https://")],
    ["馆藏链接末尾换行", withUrl("https://x.org/1\n")],
    ["馆藏链接末尾空格", withUrl("https://x.org/1 ")],
    ["馆藏链接含 U+FEFF", withUrl("https://x.org/\ufeff1")],
    ["调用时间带时区偏移", withAt("2026-12-15T08:00:00+08:00")],
    ["调用时间末尾换行", withAt("2026-12-15T08:00:00Z\n")],
    ["调用时间小写 z", withAt("2026-12-15T08:00:00z")],
  ])("拒绝：%s", (_, sample) => {
    expect(validateRecognition(JSON.parse(JSON.stringify(sample)))).toBe(false);
  });
});
