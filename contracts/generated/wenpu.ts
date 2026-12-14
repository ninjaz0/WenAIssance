// 自动生成，请运行 pnpm contracts:generate 更新。

export type Motif =
  | {
      kind: "raster";
      href: string;
      kb?: string;
      source?: string;
      [k: string]: unknown;
    }
  | {
      kind: "gen";
      gen: string;
      params: {
        [k: string]: unknown;
      };
      fills: string[];
      kb?: string;
      source?: string;
      [k: string]: unknown;
    }
  | {
      kind: "path";
      /**
       * @minItems 4
       * @maxItems 4
       */
      viewBox: [number, number, number, number];
      /**
       * @minItems 1
       */
      paths: [
        {
          d: string;
          fill: string;
          [k: string]: unknown;
        },
        ...{
          d: string;
          fill: string;
          [k: string]: unknown;
        }[]
      ];
      kb?: string;
      source?: string;
      [k: string]: unknown;
    };
export type Layer =
  | {
      id: string;
      type: "fill";
      color: string;
      opacity?: number;
      [k: string]: unknown;
    }
  | {
      id: string;
      type: "wallpaper";
      group:
        | "p1"
        | "p2"
        | "pm"
        | "pg"
        | "cm"
        | "pmm"
        | "pmg"
        | "pgg"
        | "cmm"
        | "p4"
        | "p4m"
        | "p4g"
        | "p3"
        | "p3m1"
        | "p31m"
        | "p6"
        | "p6m";
      /**
       * @minItems 2
       * @maxItems 2
       */
      div?: [number, number];
      centered?: boolean;
      items: Item[];
      opacity?: number;
      [k: string]: unknown;
    }
  | {
      id: string;
      type: "frieze";
      group: "p1" | "p11g" | "p1m1" | "p11m" | "p2" | "p2mg" | "p2mm";
      /**
       * @minItems 2
       * @maxItems 2
       */
      div?: [number, number];
      centered?: boolean;
      items: Item[];
      opacity?: number;
      [k: string]: unknown;
    }
  | {
      id: string;
      type: "rosette";
      group: string;
      /**
       * @minItems 2
       * @maxItems 2
       */
      div?: [number, number];
      centered?: boolean;
      items: Item[];
      opacity?: number;
      [k: string]: unknown;
    };

export interface Wenpu {
  version: "0.1";
  id: string;
  name: string;
  unit: "mm";
  sources: Source[];
  /**
   * @maxItems 12
   */
  palette: PaletteColor[];
  motifs: {
    [k: string]: Motif;
  };
  repeat: {
    w: number;
    h: number;
    [k: string]: unknown;
  };
  /**
   * @minItems 1
   */
  layers: [Layer, ...Layer[]];
  craft?: {
    process?: string;
    screen_mm?: number;
    max_colors?: number;
    min_line_mm?: number;
    [k: string]: unknown;
  };
  provenance: {
    parent: string | null;
    ops: Op[];
    ai: unknown[];
    human: unknown[];
    [k: string]: unknown;
  };
  [k: string]: unknown;
}
export interface Source {
  id: string;
  title: string;
  period?: string;
  holder?: string;
  license?: string;
  url?: string;
  used_for?: ("motif" | "structure" | "palette")[];
  [k: string]: unknown;
}
export interface PaletteColor {
  id: string;
  hex: string;
  name?: string | null;
  approx?: boolean;
  [k: string]: unknown;
}
export interface Item {
  motif: string;
  /**
   * @minItems 2
   * @maxItems 2
   */
  at: [number, number];
  size: number;
  rotate?: number;
  mirror?: boolean;
  fills?: string[];
  [k: string]: unknown;
}
export interface Op {
  op:
    | "set_group"
    | "set_repeat"
    | "set_div"
    | "set_centered"
    | "add_item"
    | "remove_item"
    | "transform_item"
    | "replace_motif"
    | "set_gen_param"
    | "set_color"
    | "swap_palette"
    | "add_layer"
    | "remove_layer"
    | "reorder_layer"
    | "set_craft"
    | "add_source";
  [k: string]: unknown;
}
