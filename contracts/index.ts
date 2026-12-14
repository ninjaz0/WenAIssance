import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import analysis from "./analysis.schema.json" with { type: "json" };
import diagnostic from "./diagnostic.schema.json" with { type: "json" };
import source from "./source.schema.json" with { type: "json" };
import wenpu from "./wenpu.schema.json" with { type: "json" };
import type { Analysis, Diagnostic, Source, Wenpu } from "./generated/index.ts";
export type * from "./generated/index.ts";
export type {
  Item,
  Layer,
  Motif,
  Op,
  PaletteColor,
} from "./generated/wenpu.ts";
export const schemas = { analysis, diagnostic, source, wenpu };
export function createValidator() {
  const ajv = new Ajv2020({ allErrors: true });
  addFormats(ajv);
  return ajv;
}
const validator = createValidator().addSchema(Object.values(schemas));
export const validateAnalysis = validator.compile<Analysis>(analysis);
export const validateWenpu = validator.compile<Wenpu>(wenpu);
export const validateDiagnostic = validator.compile<Diagnostic>(diagnostic);
export const validateSource = validator.compile<Source>(source);
