import { it, expect } from "vitest";
import { pickUV } from "./picking";
import { regionAt } from "./layout";
import { skirt, silk, dimensions } from "./pleat";

it("重叠褶片按插值深度取最前面一层，忽略空白和退化面", () => {
  const face = (z: number, u: number) => [
    0,
    0,
    z,
    u,
    0,
    1,
    0,
    1,
    0,
    z,
    u + 0.5,
    0,
    1,
    0,
    0,
    1,
    -z,
    u,
    1,
    1,
    0,
  ];
  const mesh = new Float32Array([
    ...new Array(21).fill(0),
    ...face(-0.5, 0),
    ...face(0.5, 0.5),
  ]);
  expect(pickUV(mesh, 0.25, 0.25)).toEqual({ u: 0.125, v: 0.25 });
  expect(pickUV(mesh, 0.125, 0.75)).toEqual({ u: 0.5625, v: 0.75 });
  expect(pickUV(mesh, 0.8, 0.8)).toBeUndefined();
});
it("马面裙按当前尺寸定位横襕、前后裙门及褶里，固定腰头不换纹", () => {
  const p = { ...skirt, door: 198, knee: 500 };
  const hit = (x: number, y: number) => regionAt(p, "mamian", x, y);
  expect(hit(50, 12)).toBeUndefined();
  expect(hit(dimensions(p).half + 30, 100)).toBe("main");
  expect(hit(p.door + 2, 300)).toBe("ground");
  expect(hit(50, 503)).toBe("border");
  expect(hit(p.door + p.p + 2, 503)).toBe("inner");
});
it("方巾圆章与角花、百褶裙下摆花、披肩两端均与排布对应", () => {
  const c = silk.side / 2;
  expect(regionAt(skirt, "scarf", c, c)).toBe("main");
  expect(regionAt(skirt, "scarf", c + 160, c + 160)).toBe("ground");
  expect(regionAt(skirt, "scarf", 20, 30)).toBe("main");
  expect(regionAt(skirt, "scarf", c, 30)).toBe("border");
  expect(regionAt(skirt, "pleated", 540, 585)).toBe("main");
  expect(regionAt(skirt, "pleated", 360, 585)).toBe("ground");
  expect(regionAt(skirt, "pleated", 540, 720)).toBe("border");
  for (const y of [260, 1540])
    expect(regionAt(skirt, "shawl", 280, y)).toBe("main");
  expect(regionAt(skirt, "shawl", 280, 1750)).toBe("border");
});
