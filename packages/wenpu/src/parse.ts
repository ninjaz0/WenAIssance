import { validateWenpu } from "@wenaissance/contracts";
import type { Wenpu } from "./types.ts";

export function pointerKey(key: string) {
  return key.replaceAll("~", "~0").replaceAll("/", "~1");
}

export function parse(json: unknown): Wenpu {
  if (validateWenpu(json)) return json;
  // oneOf 会为不匹配的分支产生额外错误，优先显示定位最深的字段。
  const errors = validateWenpu.errors ?? [];
  const rejected = new Set(
    errors
      .filter((e) => e.keyword === "const" && e.schemaPath.includes("/oneOf/"))
      .map(
        (e) =>
          e.instancePath.slice(0, e.instancePath.lastIndexOf("/")) +
          e.schemaPath.split("/properties/")[0],
      ),
  );
  const detail =
    errors
      .filter(
        (e) =>
          !["oneOf", "anyOf", "const"].includes(e.keyword) &&
          !rejected.has(e.instancePath + e.schemaPath.split("/required")[0]),
      )
      .sort(
        (a, b) =>
          b.instancePath.split("/").length - a.instancePath.split("/").length,
      )[0] ?? errors[0];
  const path =
    (detail?.instancePath ?? "") +
    (detail?.keyword === "required"
      ? `/${pointerKey(detail.params.missingProperty)}`
      : "");
  const reason: Record<string, string> = {
    required: "缺少必填字段",
    type: "类型不正确",
    exclusiveMinimum: "数值必须大于下限",
    exclusiveMaximum: "数值必须小于上限",
    format: "格式错误",
    pattern: "格式错误",
    maxItems: "条目过多",
    minItems: "条目不足",
  };
  throw new Error(
    `纹谱校验失败，位置 ${path || '""'}，${reason[detail?.keyword] ?? "字段值不符合契约"}`,
  );
}
