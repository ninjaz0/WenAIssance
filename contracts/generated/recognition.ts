// 自动生成，请运行 pnpm contracts:generate 更新。

/**
 * 知识库条目编号，即 kb-entry 的 id，如 dragon、scroll-lotus。
 */
export type KbId = string;
export type Composition = "wallpaper" | "frieze" | "rosette" | "single" | "unknown";
/**
 * https 地址。只允许 RFC 3986 的 ASCII 字符（非 ASCII 先百分号编码），不用 \s 或 . 这类在 Ajv 和 Python 两端含义不同的写法；空白、控制字符、U+0085、U+FEFF 等一律拒绝。
 */
export type HttpsUrl = string;
/**
 * 视觉服务的 /files/ 地址；示例文件里用相对示例文件的路径。路径段只含字母、数字、下划线、点和连字符，不能是 . 或 ..，不带查询串和片段。
 */
export type FileRef = string;
/**
 * UTC 时间，年份 0001 到 9999，用大写 T 和 Z。秒后可带 1 到 9 位小数，不接受闰秒。
 */
export type UtcDateTime = string;

/**
 * 识纹结果，由 POST /api/recognize 产出。motifs、out_of_taxonomy、rationale 来自多模态模型，界面和导出文件上须标“AI 生成”；similar 和 period_distribution 来自参考图库检索。
 */
export interface Recognition {
  version: "0.1";
  id: string;
  image?: {
    /**
     * 被识别的图。与同一张图的 analysis.image.id 相同。
     */
    id: string;
    [k: string]: unknown;
  };
  /**
   * 按 confidence 从高到低排列。out_of_taxonomy 为 false 时给出 1 到 3 个候选，为 true 时可给出 0 到 3 个低置信度的表内相近参考，不算命中。
   *
   * @maxItems 3
   */
  motifs:
    [] | [RecognizedMotif] | [RecognizedMotif, RecognizedMotif] | [RecognizedMotif, RecognizedMotif, RecognizedMotif];
  /**
   * 模型判断纹样是否在 24 类母题之外。为 true 时，kb_cards 必须为空数组，motifs 仅供参考。界面和设计卡须标明“不在 24 类母题内（以下为表内相近参考，AI 生成）”。
   */
  out_of_taxonomy: boolean;
  composition: Composition;
  /**
   * 模型给出的判断依据。属于 AI 生成内容，界面上标“AI 生成”。
   */
  rationale: string;
  /**
   * 参考图库里的相似文物，按 score 从高到低。
   *
   * @maxItems 5
   */
  similar: SimilarArtifact[];
  /**
   * similar 里文物的年代分布。界面只展示分布并注明“仅供参考”，不据此给出单一断代。
   */
  period_distribution: PeriodCount[];
  /**
   * out_of_taxonomy 为 true 时必须是 []。为 false 时，编号必须来自 motifs[].kb，且对应知识库条目的 verified.status 必须为 verified。这条子集规则要跨文档核对，由 /api/recognize 负责，schema 不检查。未核验的母题只显示“待核验”。
   */
  kb_cards: KbId[];
  model: {
    /**
     * 实际调用的模型名。
     */
    name: string;
    at: UtcDateTime;
    [k: string]: unknown;
  };
  warnings?: string[];
  /**
   * 识纹总耗时，含模型调用和检索。
   */
  timing_ms?: number;
  [k: string]: unknown;
}
export interface RecognizedMotif {
  kb: KbId;
  /**
   * 母题中文名，与知识库条目的 name 一致。
   */
  name: string;
  confidence: number;
  [k: string]: unknown;
}
export interface SimilarArtifact {
  /**
   * 相似文物的出处，必须带馆藏页链接和许可。
   */
  source: Source & {
    url: HttpsUrl;
    license: string;
    [k: string]: unknown;
  };
  /**
   * 缩略图。本地缓存用 /files/ 地址，否则用馆藏的 https 图片地址。
   */
  image: FileRef | HttpsUrl;
  /**
   * 相似度。
   */
  score: number;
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
export interface PeriodCount {
  /**
   * 年代标签，取自相似文物的 period，如“明”“清”。
   */
  label: string;
  count: number;
  [k: string]: unknown;
}
