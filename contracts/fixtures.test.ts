import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { expect, it } from "vitest";
import { parse } from "yaml";
import analysis from "./fixtures/analysis/met-69767.json";
import design from "./fixtures/design/demo.json";
import recognition from "./fixtures/recognition/met-69767.json";
import wenpu from "./fixtures/wenpu/derived.json";
import {
  createValidator,
  validateDesign,
  validateKbEntry,
  validateRecognition,
  validateWenpu,
} from "./index";
import cases from "./validation-cases.json";

const root = import.meta.dirname;
const fixtures = join(root, "fixtures");
const ajv = createValidator();
const ids = new Map<string, string>();
for (const file of readdirSync(root).filter((f) =>
  f.endsWith(".schema.json"),
)) {
  const schema = JSON.parse(readFileSync(join(root, file), "utf8"));
  const id = schema.$id ?? file;
  ajv.addSchema(schema, id);
  ids.set(file.replace(".schema.json", ""), id);
}
for (const [name, id] of ids) {
  it(`${name} 可编译`, () => expect(ajv.getSchema(id)).toBeDefined());
}
for (const file of readdirSync(fixtures, {
  encoding: "utf8",
  recursive: true,
}).filter((f) => /\.(json|ya?ml)$/.test(f))) {
  it(file, () => {
    const name = file.split(sep)[0];
    const id = ids.get(name);
    if (!id) throw new Error(`缺少对应的 schema：${name}`);
    const validate = ajv.getSchema(id);
    if (!validate) throw new Error(`未注册：${id}`);
    const text = readFileSync(join(fixtures, file), "utf8");
    const data = file.endsWith(".json") ? JSON.parse(text) : parse(text);
    const samples = Array.isArray(data) ? data : [data];
    expect(samples.length).toBeGreaterThan(0);
    for (const [i, sample] of samples.entries()) {
      const ok = validate(sample);
      expect(ok, `${i} ${ajv.errorsText(validate.errors)}`).toBe(true);
    }
  });
}
it("接受未知字段，拒绝越界坐标", () => {
  const sample = JSON.parse(
    readFileSync(join(fixtures, "wenpu", "minimal-raster.json"), "utf8"),
  );
  expect(validateWenpu({ ...sample, extra: true })).toBe(true);
  sample.layers[0].items[0].at = [0, 1];
  expect(validateWenpu(sample)).toBe(false);
});

it("设计接受空快照和完整快照，拒绝占位对象和不合契约的嵌套字段", () => {
  const source = { ...design.source, analysis };
  const snapshot = { ...design, source, recognition };
  expect(validateDesign(design)).toBe(true);
  expect(validateDesign(snapshot)).toBe(true);
  for (const invalid of [{ id: analysis.id }, { ...analysis, chosen: 3 }]) {
    expect(
      validateDesign({ ...snapshot, source: { ...source, analysis: invalid } }),
    ).toBe(false);
  }
  for (const invalid of [
    { motifs: [], out_of_taxonomy: true },
    { ...recognition, out_of_taxonomy: true, kb_cards: ["dragon"] },
  ]) {
    expect(validateDesign({ ...snapshot, recognition: invalid })).toBe(false);
  }
});

// 与 test_fixtures.py 共用样本，每次只改一处，避免别处的错误掩盖漏检。
const entry = parse(
  readFileSync(join(fixtures, "kb-entry", "meander.yaml"), "utf8"),
);
it.each(Object.entries(cases.kbId))(
  "知识库和识纹共用编号规则 %j",
  (id, valid) => {
    expect(validateKbEntry({ ...entry, id })).toBe(valid);
    const motifs = [{ ...recognition.motifs[0], kb: id }];
    expect(validateRecognition({ ...recognition, motifs })).toBe(valid);
    expect(validateRecognition({ ...recognition, kb_cards: [id] })).toBe(valid);
  },
);

it.each(Object.entries(cases.utcDateTime))(
  "设计、识纹和纹谱使用同一 UTC 格式 %j",
  (at, valid) => {
    expect(validateDesign({ ...design, created: at })).toBe(valid);
    expect(validateDesign({ ...design, updated: at })).toBe(valid);
    const steps = [{ ...design.steps[0], at }];
    expect(validateDesign({ ...design, steps })).toBe(valid);
    const model = { ...recognition.model, at };
    expect(validateRecognition({ ...recognition, model })).toBe(valid);
    for (const actor of ["ai", "human"] as const) {
      const step = { ...wenpu.provenance[actor][0], at };
      const provenance = { ...wenpu.provenance, [actor]: [step] };
      expect(validateWenpu({ ...wenpu, provenance }), actor).toBe(valid);
    }
  },
);
