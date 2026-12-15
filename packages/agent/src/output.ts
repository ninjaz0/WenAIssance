import { createValidator, schemas, type Op } from "@wenaissance/contracts";

const validator = createValidator().addSchema(Object.values(schemas));
const envelope = validator.compile<{ ops: unknown[]; note?: string }>({
  type: "object",
  required: ["ops"],
  additionalProperties: false,
  properties: {
    ops: { type: "array" },
    note: { type: "string" },
  },
});
const opRef = `${schemas.wenpu.$id}#/$defs/op`;
const validOp = validator.compile<Op>({ $ref: opRef });

function parseOp(value: unknown, index: number): Op {
  if (validOp(value)) return value;
  // 只回传匹配操作名的参数错误，避免 oneOf 的其余分支淹没真正的错误。
  const name =
    value && typeof value === "object" && "op" in value ? value.op : null;
  const branch = schemas.wenpu.$defs.op.oneOf.findIndex(
    (schema) => schema.properties.op.const === name,
  );
  const path = `/ops/${index}`;
  if (branch < 0) throw new Error(`${path}/op 缺少操作名或操作名不在清单中。`);
  const schema = validator.getSchema(`${opRef}/oneOf/${branch}`);
  if (schema) schema(value);
  const detail = schema?.errors?.[0];
  throw new Error(
    `${path}${detail?.instancePath ?? ""} 的 ${name} 参数不符合契约，${detail?.message ?? "请核对参数"}。`,
  );
}

// 围栏和说明文字留在日志中。只截取首个顶层对象，避免把数组内的元素当成提案。
function proposalText(raw: string) {
  let start = -1;
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < raw.length; i++) {
    const char = raw[i];
    if (quoted) {
      if (char === "\\") i++;
      else if (char === '"') quoted = false;
    } else if (char === '"') {
      quoted = true;
    } else if (char === "{" || char === "[") {
      if (depth === 0 && char === "{") start = i;
      depth++;
    } else if (depth > 0 && (char === "}" || char === "]")) {
      depth--;
      if (depth === 0 && start >= 0) return raw.slice(start, i + 1);
    }
  }
  // 交给 JSON.parse 和契约校验报告原始错误。
  return raw;
}

export function parseProposal(raw: string) {
  const output: unknown = JSON.parse(proposalText(raw));
  if (!envelope(output)) {
    const detail = validator.errorsText(envelope.errors);
    throw new Error(
      `输出不符合契约，只允许 ops 数组和可选的 note 字符串。\n${detail}`,
    );
  }
  return { ops: output.ops.map(parseOp), note: output.note };
}
