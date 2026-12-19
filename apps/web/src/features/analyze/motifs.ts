// 点选母题：把服务抠出的母题放进纹谱草稿。只用原子操作改草稿（AGENTS.md 第 3 条）。
//
// 草稿默认把整个循环单元当作位图母题 cell。每抠出一个母题，就在它上面加两层：
// - motif-cover：母题剪影，填底色，盖住位图里原来的母题；
// - motifs：母题本身，矢量化成功时是 path 母题，失败时用服务给的透明底位图。
// 位图剪影只遮挡抠出的像素，不能还原原图底纹的明暗。

import type { Analysis, Op, Wenpu } from "@wenaissance/contracts";
import { applyOps } from "../../../../../packages/wenpu/src/index";

export type Motif = Analysis["motifs"][number];
type NonEmpty<T> = [T, ...T[]];
export type Vector = {
  viewBox: [number, number, number, number];
  paths: NonEmpty<{ d: string; hex: string }>;
};

/** 解析服务返回的 SVG。格式不对时返回 null，调用方改用位图。 */
export function parseSvg(svg: string | null): Vector | null {
  if (!svg || typeof DOMParser === "undefined") return null;
  const root = new DOMParser().parseFromString(
    svg,
    "image/svg+xml",
  ).documentElement;
  if (root.nodeName !== "svg") return null;
  const box = (root.getAttribute("viewBox") ?? "")
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (
    box.length !== 4 ||
    !box.every(Number.isFinite) ||
    box[2] <= 0 ||
    box[3] <= 0
  )
    return null;
  const paths = Array.from(root.querySelectorAll("path"), (p) => ({
    d: p.getAttribute("d")?.trim() ?? "",
    hex: (p.getAttribute("fill") ?? "").toUpperCase(),
  }));
  if (!paths.length || paths.some((p) => !p.d || !/^#[0-9A-F]{6}$/.test(p.hex)))
    return null;
  return {
    viewBox: box as Vector["viewBox"],
    paths: paths as Vector["paths"],
  };
}

const COVER_GROW_PX = 3;

/** 落到 [0, 1)：母题可以跨过花回边界。 */
function wrap(v: number): number {
  const f = v - Math.floor(v);
  return f >= 1 ? 0 : f;
}

export type Placed = { wenpu: Wenpu; vector: number; raster: number };

/** 把点选的母题换进草稿。草稿里没有位图花回 cell 时原样返回。 */
export function withMotifs(
  draft: Wenpu,
  motifs: Motif[],
  at = new Date().toISOString(),
): Placed {
  const base = draft.motifs.cell;
  if (!motifs.length || base?.kind !== "raster")
    return { wenpu: draft, vector: 0, raster: 0 };
  const [width, height] = base.px;
  const pxPerMm = width / draft.repeat.w;
  const ground = draft.palette[0]?.id;
  const colorOf = new Map(
    draft.palette.map((c) => [c.hex.toUpperCase(), c.id]),
  );
  const source = base.source ? { source: base.source } : {};
  const ops: Op[] = [];
  const items: { motif: string; at: [number, number]; size: number }[] = [];
  const covers: typeof items = [];
  let vector = 0;

  for (const motif of motifs) {
    const [x, y, w, h] = motif.bbox;
    const key = `motif_${motif.id}`;
    const place = {
      at: [wrap((x + w / 2) / width), wrap((y + h / 2) / height)] as [
        number,
        number,
      ],
      size: w / pxPerMm,
    };
    const parsed = parseSvg(motif.svg);
    const fills = parsed?.paths.map((p) => colorOf.get(p.hex));
    if (parsed && fills?.every((f): f is string => !!f)) {
      vector++;
      ops.push({
        op: "replace_motif",
        motif: key,
        def: {
          kind: "path",
          viewBox: parsed.viewBox,
          paths: parsed.paths.map((p, i) => ({
            d: p.d,
            fill: fills[i],
          })) as NonEmpty<{ d: string; fill: string }>,
          ...source,
        },
      });
      if (ground) {
        // 第一条路径是整块剪影
        ops.push({
          op: "replace_motif",
          motif: `${key}_cover`,
          def: {
            kind: "path",
            viewBox: parsed.viewBox,
            paths: [{ d: parsed.paths[0].d, fill: ground }],
          },
        });
        // 剪影比母题每边宽约 1.5 像素，盖住原图母题边缘的过渡色
        covers.push({
          motif: `${key}_cover`,
          at: place.at,
          size: (w + COVER_GROW_PX) / pxPerMm,
        });
      }
    } else {
      ops.push({
        op: "replace_motif",
        motif: key,
        def: { kind: "raster", href: motif.mask, px: [w, h], ...source },
      });
      // 新版服务成对保存原色位图和底色剪影。旧版没有配套文件，不能引用不存在的图片。
      if (motif.mask.endsWith("-mask.png")) {
        const cover = `${key}_cover`;
        ops.push({
          op: "replace_motif",
          motif: cover,
          def: {
            kind: "raster",
            href: motif.mask.replace(/-mask\.png$/, "-cover.png"),
            px: [w, h],
          },
        });
        covers.push({ motif: cover, ...place });
      }
    }
    items.push({ motif: key, ...place });
  }
  // 点选位置基于完整花回，母题和剪影只放一次，避免被主层的群操作再次展开。
  const type = draft.layers.some((layer) => layer.type === "frieze")
    ? "frieze"
    : "wallpaper";
  if (covers.length)
    ops.push({
      op: "add_layer",
      def: { id: "motif-cover", type, group: "p1", items: covers },
    });
  ops.push({
    op: "add_layer",
    def: { id: "motifs", type, group: "p1", items },
  });
  const wenpu = applyOps(draft, ops, { actor: "human", note: "点选母题", at });
  return { wenpu, vector, raster: motifs.length - vector };
}
