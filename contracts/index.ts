import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import analysis from "./analysis.schema.json" with { type: "json" };
import design from "./design.schema.json" with { type: "json" };
import diagnostic from "./diagnostic.schema.json" with { type: "json" };
import kbEntry from "./kb-entry.schema.json" with { type: "json" };
import outfit from "./outfit.schema.json" with { type: "json" };
import recognition from "./recognition.schema.json" with { type: "json" };
import source from "./source.schema.json" with { type: "json" };
import utcDateTime from "./utc-date-time.schema.json" with { type: "json" };
import wenpu from "./wenpu.schema.json" with { type: "json" };
import type {
  Analysis,
  Design,
  Diagnostic,
  KbEntry,
  Outfit,
  Recognition,
  Source,
  Wenpu,
} from "./generated/index.ts";
export type * from "./generated/index.ts";
export type { Step } from "./generated/design.ts";
export type {
  Item,
  Layer,
  Motif,
  Op,
  PaletteColor,
} from "./generated/wenpu.ts";
export const schemas = {
  analysis,
  design,
  diagnostic,
  kbEntry,
  outfit,
  recognition,
  source,
  utcDateTime,
  wenpu,
};
export function createValidator() {
  const ajv = new Ajv2020({ allErrors: true });
  addFormats(ajv);
  return ajv;
}
const validator = createValidator().addSchema(Object.values(schemas));
export const validateAnalysis = validator.compile<Analysis>(analysis);
export const validateDesign = validator.compile<Design>(design);
export const validateKbEntry = validator.compile<KbEntry>(kbEntry);
export const validateOutfit = validator.compile<Outfit>(outfit);
export const validateRecognition = validator.compile<Recognition>(recognition);
export const validateWenpu = validator.compile<Wenpu>(wenpu);
export const validateDiagnostic = validator.compile<Diagnostic>(diagnostic);
export const validateSource = validator.compile<Source>(source);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * 读取 12/17 契约收口前保存的设计。当时 `source.analysis` 和 `recognition`
 * 接受任意对象，现在必须符合解纹、识纹契约。读取旧记录时把不合规的这两项置为
 * `null`，其余内容原样保留；只有整份设计因此变得合规时才采用，否则返回原值，
 * 由调用方按不合规处理。只用于读取，新写入的设计仍须完全合规。
 */
export function upgradeLegacyDesign(value: unknown): unknown {
  if (!isRecord(value) || validateDesign(value)) return value;
  const next = { ...value };
  const { source } = next;
  if (
    isRecord(source) &&
    source.analysis != null &&
    !validateAnalysis(source.analysis)
  )
    next.source = { ...source, analysis: null };
  if (next.recognition != null && !validateRecognition(next.recognition))
    next.recognition = null;
  return validateDesign(next) ? next : value;
}
