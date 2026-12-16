import type { Layer, Source } from "@wenaissance/contracts";
import type { OpRange } from "../../../contracts/generated/wenpu.ts";

export type {
  Wenpu,
  Diagnostic,
  Source,
  PaletteColor,
  Motif,
  Item,
  Layer,
  Op,
} from "@wenaissance/contracts";
export type {
  WallpaperGroup,
  FriezeGroup,
  RosetteGroup,
  Craft,
  AiStep,
  HumanStep,
} from "../../../contracts/generated/wenpu.ts";

export type PatternLayer = Exclude<Layer, { type: "fill" }>;
export type Point = [number, number];
export type CellSpec = { w: number; h: number; centered?: boolean };
export type KbEntry = {
  id: string;
  usage_hint?: string | null;
  citations?: string[];
  verified?: { status?: string };
};
export type CheckContext = {
  boundEdges?: Record<string, number>;
  kb?: KbEntry[];
};
export type RenderOptions = {
  layers?: string[];
  resolveHref?: (href: string) => string;
};
export type ApplyMeta = {
  actor: "ai" | "human";
  model?: string;
  note?: string;
  at?: string;
};
export type Change = {
  kind: "add" | "remove" | "change";
  path: string;
  before?: unknown;
  after?: unknown;
  text: string;
};

export type LineageGene = {
  category: "group" | "cell" | "motif" | "palette" | "source";
  ids: string[];
  text: string;
};
export type LineageChange = {
  category:
    | LineageGene["category"]
    | "repeat"
    | "params"
    | "layer"
    | "item"
    | "craft";
  count: number;
  text: string;
  changes: Change[];
};
export type LineageStep = (
  | { actor: "ai"; model: string }
  | { actor: "human"; model: null }
) & {
  at: string | null;
  ops: OpRange | null;
  action: string;
  note: string | null;
  count: number;
};
export type Lineage = {
  inherited: LineageGene[];
  changed: LineageChange[];
  steps: LineageStep[];
  sources: Source[];
  summaryText: string;
};
