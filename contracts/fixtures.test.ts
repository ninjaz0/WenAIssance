import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { expect, it } from "vitest";
import { parse } from "yaml";
import { createValidator, validateWenpu } from "./index";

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
