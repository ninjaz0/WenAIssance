// 自动生成，请运行 pnpm contracts:generate 更新。

/**
 * 解纹结果，由 POST /api/analyze 产出。坐标除 roi 外都是工作图像素（框选、拉正、缩放后的图，长边不超过 1400）。
 */
export type Analysis = {
  version: "0.1";
  id: string;
  image: {
    id: string;
    /**
     * 工作图宽，像素。长边不超过 1400。
     */
    width: number;
    /**
     * 工作图高，像素。长边不超过 1400。
     */
    height: number;
    /**
     * 工作图相对原图的缩放比例，工作图像素 = 原图像素 × scale。
     */
    scale: number;
    [k: string]: unknown;
  };
  /**
   * 图片出处。用户自拍的图为 null。设计卡读这里。
   */
  source?: Source | null;
  roi: {
    type: "rect" | "quad";
    /**
     * 原图像素，左上、右上、右下、左下顺序。
     *
     * @minItems 4
     * @maxItems 4
     */
    points: [Point, Point, Point, Point];
    [k: string]: unknown;
  };
  composition: Composition;
  /**
   * 晶格候选，最优的排第一。二方连续只有 a 有意义；单独纹样和团花为空数组。
   *
   * @maxItems 3
   */
  lattices: [] | [Lattice] | [Lattice, Lattice] | [Lattice, Lattice, Lattice];
  /**
   * 当前采用 lattices 的第几个候选，必须落在数组内；没有候选时为 null。
   */
  chosen: number | null;
  /**
   * 按 chosen 叠出的循环单元；有候选时必填，没有候选时为 null。
   */
  cell: Cell | null;
  /**
   * 对称判别结果，12/16 起提供；之前为 null。
   */
  symmetry: Symmetry | null;
  /**
   * @maxItems 8
   */
  palette: Swatch[];
  /**
   * 用户点选出的母题，可为空数组。
   */
  motifs: AnalysisMotif[];
  /**
   * 工作图每毫米多少像素，知道实物尺寸时才有。
   */
  px_per_mm: number | null;
  wenpu_draft: Wenpu;
  warnings: string[];
  timing_ms: number;
  [k: string]: unknown;
};
/**
 * [x, y]，像素。
 *
 * @minItems 2
 * @maxItems 2
 */
export type Point = [number, number];
export type Composition = "wallpaper" | "frieze" | "rosette" | "single" | "unknown";
/**
 * [x, y]，像素。
 *
 * @minItems 2
 * @maxItems 2
 */
export type Point1 = [number, number];
/**
 * [x, y]，像素。
 *
 * @minItems 2
 * @maxItems 2
 */
export type Point2 = [number, number];
/**
 * 循环单元图，已归一到矩形花回。
 */
export type FileRef = string;
/**
 * 证据图：每个像素由几个重复块支持，灰度，与 image 同尺寸。
 */
export type FileRef1 = string;
export type WallpaperGroup =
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
export type FriezeGroup = "p1" | "p11g" | "p1m1" | "p11m" | "p2" | "p2mg" | "p2mm";
export type RosetteGroup = string;
export type SymmetryOp =
  | {
      type: "rot2" | "rot3" | "rot4" | "rot6";
      score: number;
      center: Point;
      [k: string]: unknown;
    }
  | {
      type: "mirror" | "glide";
      score: number;
      axis: {
        point: Point;
        dir: Point3;
        [k: string]: unknown;
      };
      [k: string]: unknown;
    };
/**
 * [x, y]，像素。
 *
 * @minItems 2
 * @maxItems 2
 */
export type Point3 = [number, number];
/**
 * 视觉服务的 /files/ 地址；示例文件里用相对示例文件的路径。路径段只含字母、数字、下划线、点和连字符，不能是 . 或 ..，不带查询串和片段。
 */
export type FileRef2 = string;
/**
 * 色卡，最多 12 色。
 *
 * @maxItems 12
 */
export type Palette = PaletteColor[];
export type Motif =
  | {
      kind: "raster";
      /**
       * 视觉服务 /files/ 地址、相对纹谱的路径或 data URI。
       */
      href: string;
      kb?: string;
      source?: string;
      /**
       * 原图实际像素尺寸，依次为宽、高。
       *
       * @minItems 2
       * @maxItems 2
       */
      px: [number, number];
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
       * 矢量外框 [左, 上, 宽, 高]，宽高决定比例。
       *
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
      group: WallpaperGroup;
      div?: Div;
      /**
       * 是否带心，隐含带心的群忽略此值。
       */
      centered?: boolean;
      items: Item[];
      opacity?: number;
      [k: string]: unknown;
    }
  | {
      id: string;
      type: "frieze";
      group: FriezeGroup;
      div?: Div;
      /**
       * 是否带心，隐含带心的群忽略此值。
       */
      centered?: boolean;
      items: Item[];
      opacity?: number;
      [k: string]: unknown;
    }
  | {
      id: string;
      type: "rosette";
      group: RosetteGroup;
      div?: Div;
      /**
       * 是否带心，隐含带心的群忽略此值。
       */
      centered?: boolean;
      items: Item[];
      opacity?: number;
      [k: string]: unknown;
    };
/**
 * 花回沿 x、y 的等分数。
 *
 * @minItems 2
 * @maxItems 2
 */
export type Div = [number, number];
export type Op =
  | {
      op: "set_group";
      /**
       * 图层编号。
       */
      layer: string;
      group: WallpaperGroup | FriezeGroup | RosetteGroup;
      [k: string]: unknown;
    }
  | {
      op: "set_repeat";
      w: number;
      h: number;
      [k: string]: unknown;
    }
  | {
      op: "set_div";
      /**
       * 图层编号。
       */
      layer: string;
      div: Div;
      [k: string]: unknown;
    }
  | {
      op: "set_centered";
      /**
       * 图层编号。
       */
      layer: string;
      centered: boolean;
      [k: string]: unknown;
    }
  | {
      op: "add_item";
      /**
       * 图层编号。
       */
      layer: string;
      item: Item;
      /**
       * 从 0 开始的数组下标。
       */
      index?: number;
      [k: string]: unknown;
    }
  | {
      op: "remove_item";
      /**
       * 图层编号。
       */
      layer: string;
      /**
       * 从 0 开始的数组下标。
       */
      index: number;
      [k: string]: unknown;
    }
  | ({
      [k: string]: unknown;
    } & {
      op: "transform_item";
      /**
       * 图层编号。
       */
      layer: string;
      /**
       * 从 0 开始的数组下标。
       */
      index: number;
      /**
       * 外框中心在单元内的比例坐标，分量均在 [0, 1)。
       *
       * @minItems 2
       * @maxItems 2
       */
      at?: [number, number];
      /**
       * 母题宽度（毫米），高度按原比例计算。
       */
      size?: number;
      /**
       * 绕中心顺时针旋转的角度。
       */
      rotate?: number;
      /**
       * 旋转前左右翻转。
       */
      mirror?: boolean;
      [k: string]: unknown;
    })
  | {
      op: "replace_motif";
      motif: string;
      def: Motif;
      [k: string]: unknown;
    }
  | {
      op: "set_gen_param";
      motif: string;
      params: {
        [k: string]: unknown;
      };
      [k: string]: unknown;
    }
  | {
      op: "set_color";
      color: string;
      hex: string;
      name?: string | null;
      approx?: boolean;
      [k: string]: unknown;
    }
  | {
      op: "swap_palette";
      palette: Palette;
      [k: string]: unknown;
    }
  | {
      op: "add_layer";
      def: Layer;
      /**
       * 从 0 开始的数组下标。
       */
      index?: number;
      [k: string]: unknown;
    }
  | {
      op: "remove_layer";
      /**
       * 图层编号。
       */
      layer: string;
      [k: string]: unknown;
    }
  | {
      op: "reorder_layer";
      /**
       * 图层编号。
       */
      layer: string;
      /**
       * 从 0 开始的数组下标。
       */
      index: number;
      [k: string]: unknown;
    }
  | ({
      [k: string]: unknown;
    } & {
      op: "set_layer";
      /**
       * 图层编号。
       */
      layer: string;
      opacity?: number;
      color?: string;
      [k: string]: unknown;
    })
  | {
      op: "set_craft";
      craft: Craft;
      [k: string]: unknown;
    }
  | {
      op: "add_source";
      source: Source;
      [k: string]: unknown;
    };
/**
 * 操作日志区间 [from, to)，无对应操作时省略。
 *
 * @minItems 2
 * @maxItems 2
 */
export type OpRange = [number, number];
/**
 * UTC 时间，年份 0001 到 9999，用大写 T 和 Z。秒后可带 1 到 9 位小数，不接受闰秒。
 */
export type UtcDateTime = string;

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
export interface Lattice {
  a: Point1;
  b: Point2;
  kind: "rect" | "centered" | "hex" | "oblique";
  score: number;
  /**
   * 工作图里参与叠加的重复块数。
   */
  copies: number;
  [k: string]: unknown;
}
export interface Cell {
  image: FileRef;
  width: number;
  height: number;
  evidence: FileRef1;
  /**
   * 证据图里的最大证据数，灰度 255 对应它。
   */
  evidence_max: number;
  /**
   * X 光高亮的那个花回在工作图上的四个角，工作图像素，依次对应 image 的左上、右上、右下、左下。取工作图中央附近的一个花回，symmetry 里的中心和轴也落在这个花回里。12/16 起提供，旧记录可以没有。
   *
   * @minItems 4
   * @maxItems 4
   */
  quad?: [Point, Point, Point, Point];
  [k: string]: unknown;
}
export interface Symmetry {
  /**
   * 判别不出来时为 null，不硬猜。
   */
  group: WallpaperGroup | FriezeGroup | RosetteGroup | null;
  confidence: number;
  /**
   * 通过检验的对称操作，供 X 光画中心和轴。
   */
  ops: SymmetryOp[];
  [k: string]: unknown;
}
export interface Swatch {
  hex: string;
  /**
   * 最近的传统色名。
   */
  name: string | null;
  /**
   * 色名是否为近似，界面据此标“近似”。
   */
  approx: boolean;
  /**
   * 面积占比。
   */
  share: number;
  [k: string]: unknown;
}
export interface AnalysisMotif {
  id: string;
  /**
   * [x, y, 宽, 高]，循环单元图像素。
   *
   * @minItems 4
   * @maxItems 4
   */
  bbox: [number, number, number, number];
  mask: FileRef2;
  /**
   * 矢量化结果；失败时为 null，保留位图。
   */
  svg: string | null;
  [k: string]: unknown;
}
/**
 * 纹谱草稿，必须能通过检查器且没有错误级诊断。
 */
export interface Wenpu {
  version: "0.1";
  id: string;
  name: string;
  unit: "mm";
  /**
   * 参考来源及用途。
   */
  sources: Source[];
  palette: Palette;
  /**
   * 母题编号到定义的映射。
   */
  motifs: {
    [k: string]: Motif;
  };
  /**
   * 矩形花回的宽、高，单位毫米。
   */
  repeat: {
    w: number;
    h: number;
    [k: string]: unknown;
  };
  /**
   * 从底层到顶层排列。
   *
   * @minItems 1
   */
  layers: [Layer, ...Layer[]];
  craft?: Craft;
  /**
   * 父纹谱、操作日志和步骤记录。
   */
  provenance: {
    /**
     * 父纹谱编号，初稿为 null。
     */
    parent: string | null;
    /**
     * 按执行顺序追加的操作。
     */
    ops: Op[];
    /**
     * AI 步骤，必须登记模型。
     */
    ai: AiStep[];
    /**
     * 人工步骤。
     */
    human: HumanStep[];
    [k: string]: unknown;
  };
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
   * 外框中心在单元内的比例坐标，分量均在 [0, 1)。
   *
   * @minItems 2
   * @maxItems 2
   */
  at: [number, number];
  /**
   * 母题宽度（毫米），高度按原比例计算。
   */
  size: number;
  /**
   * 绕中心顺时针旋转的角度。
   */
  rotate?: number;
  /**
   * 旋转前左右翻转。
   */
  mirror?: boolean;
  /**
   * 按顺序覆盖母题的用色。
   */
  fills?: string[];
  [k: string]: unknown;
}
export interface Craft {
  /**
   * 工艺，如 rotary、flat、digital。
   */
  process?: string;
  /**
   * 圆网周长（毫米），缺省 640。
   */
  screen_mm?: number;
  /**
   * 实际用色上限。
   */
  max_colors?: number;
  /**
   * 最小线宽和间隙（毫米）。
   */
  min_line_mm?: number;
  /**
   * 目标输出分辨率，供 C003、C004 使用。
   */
  dpi?: number;
  [k: string]: unknown;
}
export interface AiStep {
  ops?: OpRange;
  model: string;
  note?: string;
  at?: UtcDateTime;
  [k: string]: unknown;
}
export interface HumanStep {
  ops?: OpRange;
  note?: string;
  at?: UtcDateTime;
  [k: string]: unknown;
}
