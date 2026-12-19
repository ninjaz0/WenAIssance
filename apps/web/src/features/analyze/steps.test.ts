import { type Recognition, validateRecognition } from "@wenaissance/contracts";
import { expect, it } from "vitest";
import fixture from "../../../../../contracts/fixtures/recognition/met-69767.json";
import outside from "../../../../../contracts/fixtures/recognition/out-of-taxonomy.json";
import { recognitionCached, recognitionStep } from "./steps";

if (!validateRecognition(fixture) || !validateRecognition(outside))
  throw new Error("示例识纹结果不合契约");
const sample: Recognition = fixture;
const out: Recognition = outside;
const none: Recognition["motifs"] = [];

it("实时识纹写一条 AI 步骤，时间和模型取实际调用", () => {
  const live = { ...sample, warnings: [] };
  expect(recognitionCached(live)).toBe(false);
  const step = recognitionStep(live);
  expect(step).toMatchObject({
    at: sample.model.at,
    actor: "ai",
    action: "识纹",
    model: sample.model.name,
  });
  expect(step.note).toMatch(/^母题候选 /);
  expect(step.note).toMatch(/AI 生成；本次实时调用模型$/);
});

it("命中缓存时注明沿用哪次调用，不冒充新的调用", () => {
  const hit = {
    ...sample,
    warnings: ["同一张图和框选此前分析过，本次直接使用缓存结果"],
  };
  expect(recognitionCached(hit)).toBe(true);
  expect(recognitionStep(hit).note).toContain(
    `本次命中缓存，沿用 ${sample.model.at} 调用模型的结果，未重新调用`,
  );
  expect(recognitionStep(hit).at).toBe(sample.model.at);
});

it("表外识纹注明相近参考不算命中，没有参考时不列名称", () => {
  const step = recognitionStep(out);
  expect(step.note).toMatch(/^模型判断不在 24 类母题内/);
  const empty = { ...out, motifs: none };
  expect(recognitionStep(empty).note).toMatch(
    /^模型判断不在 24 类母题内；母题/,
  );
  const near: Recognition = {
    ...out,
    motifs: [{ kb: "meander", name: "回纹", confidence: 0.2 }],
  };
  expect(recognitionStep(near).note).toMatch(
    /^模型判断不在 24 类母题内，表内相近参考 回纹 不算命中/,
  );
});
