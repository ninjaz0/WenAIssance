import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import diagnostic from "./diagnostic.schema.json" with { type: "json" };
import source from "./source.schema.json" with { type: "json" };
import wenpu from "./wenpu.schema.json" with { type: "json" };
import type { Diagnostic, Source, Wenpu } from "./generated/index.ts";
export type * from "./generated/index.ts";
export type {
  Item,
  Layer,
  Motif,
  Op,
  PaletteColor,
} from "./generated/wenpu.ts";
export const schemas = { diagnostic, source, wenpu };
export function createValidator() {
  const ajv = new Ajv2020({ allErrors: true });
  addFormats(ajv);
  return ajv;
}
const validator = createValidator().addSchema(Object.values(schemas));
export const validateWenpu = validator.compile<Wenpu>(wenpu);
export const validateDiagnostic = validator.compile<Diagnostic>(diagnostic);
export const validateSource = validator.compile<Source>(source);
