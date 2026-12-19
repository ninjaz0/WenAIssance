// @vitest-environment jsdom
import {
  type Analysis,
  validateAnalysis,
  validateWenpu,
} from "@wenaissance/contracts";
import { expect, it } from "vitest";
import fixture from "../../../../../contracts/fixtures/analysis/met-69767.json";
import {
  applyOps,
  check,
  renderTile,
} from "../../../../../packages/wenpu/src/index";
import { type Motif, parseSvg, withMotifs } from "./motifs";

if (!validateAnalysis(fixture)) throw new Error("示例解纹结果不合契约");
const analysis: Analysis = fixture;
const draft = analysis.wenpu_draft;

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 30" width="40" height="30">' +
  '<path d="M0 15Q0 0 20 0Q40 0 40 15Q40 30 20 30Q0 30 0 15Z" fill="#c9a45c"/>' +
  '<path d="M15 15Q15 10 20 10Q25 10 25 15Q25 20 20 20Q15 20 15 15Z" fill="#8C2F2F"/>' +
  "</svg>";

const vector: Motif = {
  id: "m1",
  bbox: [260, 180, 40, 30],
  mask: "/files/motifs/an_x/m1.png",
  svg: SVG,
};
const raster: Motif = {
  id: "m2",
  bbox: [10, 20, 50, 60],
  mask: "/files/motifs/an_x/m2-mask.png",
  svg: null,
};

it("带饰母题和剪影按完整花回定位，只沿带向平移一次", () => {
  const { wenpu } = withMotifs(
    {
      ...draft,
      layers: [
        { id: "ground", type: "fill", color: "c1" },
        {
          id: "main",
          type: "frieze",
          group: "p2mg",
          items: [{ motif: "cell", at: [0.25, 0.25], size: 35 }],
        },
      ],
    },
    [raster],
    "2026-12-20T00:00:00.000Z",
  );
  expect(validateWenpu(wenpu)).toBe(true);
  expect(check(wenpu).filter((d) => d.level === "error")).toEqual([]);
  expect(wenpu.layers).toMatchObject([
    { type: "fill", color: "c1" },
    { type: "frieze", group: "p2mg" },
    ...["motif-cover", "motifs"].map((id) => ({
      id,
      type: "frieze",
      group: "p1",
      items: [{ at: [35 / 280, 50 / 200], size: 12.5 }],
    })),
  ]);
});

it("解析服务返回的 SVG，颜色统一成大写", () => {
  expect(parseSvg(SVG)).toEqual({
    viewBox: [0, 0, 40, 30],
    paths: [
      { d: "M0 15Q0 0 20 0Q40 0 40 15Q40 30 20 30Q0 30 0 15Z", hex: "#C9A45C" },
      {
        d: "M15 15Q15 10 20 10Q25 10 25 15Q25 20 20 20Q15 20 15 15Z",
        hex: "#8C2F2F",
      },
    ],
  });
  expect(parseSvg(null)).toBeNull();
  expect(parseSvg("<svg")).toBeNull();
  expect(
    parseSvg('<svg viewBox="0 0 0 10"><path d="M0 0" fill="#000000"/></svg>'),
  ).toBeNull();
  expect(
    parseSvg('<svg viewBox="0 0 4 4"><path d="M0 0" fill="red"/></svg>'),
  ).toBeNull();
});

it("矢量母题换成 path 母题，按色卡编号填色，并加一层底色剪影盖住原位", () => {
  const {
    wenpu,
    vector: v,
    raster: r,
  } = withMotifs(draft, [vector, raster], "2026-12-18T00:00:00.000Z");
  expect([v, r]).toEqual([1, 1]);
  expect(validateWenpu(wenpu)).toBe(true);
  expect(check(wenpu).filter((d) => d.level === "error")).toEqual([]);

  expect(wenpu.motifs.motif_m1).toEqual({
    kind: "path",
    viewBox: [0, 0, 40, 30],
    paths: [
      { d: expect.any(String), fill: "c2" },
      { d: expect.any(String), fill: "c3" },
    ],
    source: "met:69767",
  });
  expect(wenpu.motifs.motif_m1_cover).toMatchObject({
    kind: "path",
    paths: [{ fill: "c1" }],
  });
  const cover = wenpu.layers[1];
  if (cover.type === "fill") throw new Error("剪影层不该是底色层");
  // 剪影与母题同位，宽出 3 像素（0.75 毫米）
  expect(cover.items).toEqual([
    { motif: "motif_m1_cover", at: [0, 0.975], size: 10.75 },
    { motif: "motif_m2_cover", at: [35 / 280, 50 / 200], size: 12.5 },
  ]);
  // 矢量化失败的母题保留透明底位图
  expect(wenpu.motifs.motif_m2).toEqual({
    kind: "raster",
    href: raster.mask,
    px: [50, 60],
    source: "met:69767",
  });
  expect(wenpu.motifs.cell).toEqual(draft.motifs.cell);

  expect(wenpu.layers.map((l) => l.id)).toEqual([
    "main",
    "motif-cover",
    "motifs",
  ]);
  const top = wenpu.layers[2];
  if (top.type === "fill") throw new Error("母题层不该是底色层");
  // 草稿 280×200 像素对应 70×50 毫米。m1 跨过右下角，中心 (280, 195) 落回单元内
  expect(top.items).toEqual([
    { motif: "motif_m1", at: [0, 0.975], size: 10 },
    { motif: "motif_m2", at: [35 / 280, 50 / 200], size: 12.5 },
  ]);
  // 原子操作写进了出处
  expect(wenpu.provenance.ops.map((op) => op.op)).toEqual([
    "replace_motif",
    "replace_motif",
    "replace_motif",
    "replace_motif",
    "add_layer",
    "add_layer",
  ]);
  const { svg } = renderTile(wenpu);
  expect(svg).toContain("M0 15Q0 0 20 0");
  expect(svg).toContain(raster.mask);
  expect(svg).toContain("/files/motifs/an_x/m2-cover.png");
});

it("只选位图时移动母题，剪影仍留在原位", () => {
  const { wenpu } = withMotifs(draft, [raster]);
  const moved = applyOps(
    wenpu,
    [{ op: "transform_item", layer: "motifs", index: 0, at: [0.6, 0.7] }],
    { actor: "human", note: "移动母题", at: "2026-12-18T00:00:00.000Z" },
  );
  expect(moved.motifs.motif_m2_cover).toMatchObject({
    kind: "raster",
    href: "/files/motifs/an_x/m2-cover.png",
    px: [50, 60],
  });
  expect(moved.layers[1]).toMatchObject({
    id: "motif-cover",
    items: [{ at: [35 / 280, 50 / 200] }],
  });
  expect(moved.layers[2]).toMatchObject({
    id: "motifs",
    items: [{ at: [0.6, 0.7] }],
  });
  expect(validateWenpu(moved)).toBe(true);
  expect(check(moved).filter((d) => d.level === "error")).toEqual([]);
});

it("色卡里没有的颜色退回位图，没有母题时草稿原样返回", () => {
  const odd = { ...vector, svg: SVG.replace("#8C2F2F", "#123456") };
  const { wenpu, vector: v } = withMotifs(draft, [odd]);
  expect(v).toBe(0);
  expect(wenpu.motifs.motif_m1.kind).toBe("raster");
  expect(wenpu.layers.map((l) => l.id)).toEqual(["main", "motifs"]);
  expect(withMotifs(draft, []).wenpu).toBe(draft);
});
