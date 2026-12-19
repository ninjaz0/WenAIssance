import { describe, expect, it } from "vitest";
import {
  adapt,
  buildField,
  cameraProgress,
  follow,
  keyframes,
  locate,
  morphProgress,
  particleProgress,
  type ShapeName,
  spread,
} from "./field";

describe("buildField", () => {
  const count = 900;
  const field = buildField(count);

  it.each(Object.keys(field.clouds) as ShapeName[])(
    "%s 撒满指定数量的粒子，坐标和颜色都有效",
    (shape) => {
      const { pos, color } = field.clouds[shape];
      expect(pos).toHaveLength(count * 3);
      expect(color).toHaveLength(count * 4);
      for (const v of pos) {
        expect(Number.isFinite(v)).toBe(true);
        expect(Math.abs(v)).toBeLessThan(3);
      }
      for (const v of color) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    },
  );

  it("每个关键帧的图形都备好了", () => {
    for (const frame of keyframes)
      expect(field.clouds[frame.shape]).toBeDefined();
  });

  it("逐粒子参数长度一致，先后顺序在 0 到 1 之间", () => {
    expect(field.drift).toHaveLength(count * 3);
    for (const list of [field.delay, field.phase, field.size, field.turn])
      expect(list).toHaveLength(count);
    for (const d of field.delay) {
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThanOrEqual(1);
    }
    expect(field.dust.size).toHaveLength(field.dust.pos.length / 3);
    expect(field.shards.size).toHaveLength(12);
  });

  it("同样的数量得到同样的粒子场", () => {
    expect(buildField(count)).toEqual(field);
  });
});

describe("locate", () => {
  const anchors = [0, 100, 300];

  it("在两个段落之间按距离给出进度", () => {
    expect(locate(anchors, 50)).toEqual({ a: 0, b: 1, t: 0.5 });
    expect(locate(anchors, 200)).toEqual({ a: 1, b: 2, t: 0.5 });
  });

  it("超出首尾时停在首尾", () => {
    expect(locate(anchors, -20)).toEqual({ a: 0, b: 0, t: 0 });
    expect(locate(anchors, 400)).toEqual({ a: 2, b: 2, t: 0 });
    expect(locate([5], 10)).toEqual({ a: 0, b: 0, t: 0 });
  });
});

describe("adapt", () => {
  it("双栏构图下团花在右半屏，随版心收窄", () => {
    for (const aspect of [1.12, 1.6, 16 / 9, 2.5]) {
      const { x, scale } = adapt(keyframes[0], aspect);
      expect(x - scale / aspect).toBeGreaterThan(0);
      expect(x + scale / aspect).toBeLessThan(1);
    }
  });

  it.each([
    [375, 667, 331],
    [390, 844, 490],
    [820, 900, 433],
    [1024, 1366, 862],
  ])("%d×%d 单栏图形位于导航和文案之间", (w, h, textTop) => {
    const space = { top: Math.max(64 / h, 0.1), bottom: (textTop - 20) / h };
    for (const frame of keyframes) {
      if (frame.shape === "scatter" || frame.shape === "fan") continue;
      const { x, y, scale } = adapt(frame, w / h, space);
      expect((1 + y - scale) / 2).toBeGreaterThanOrEqual(space.top);
      expect((1 + y + scale) / 2).toBeLessThanOrEqual(space.bottom);
      if (frame.scale <= 1)
        expect(Math.abs(x) + (scale * h) / w).toBeLessThan(1);
    }
  });
});

describe("滚动运镜", () => {
  it.each([30, 60, 120])("%d Hz 下翻一屏无跳帧式位移，反向滚动对称", (hz) => {
    let pos = 0;
    for (let i = 0; i < hz * 2; i++) {
      const next = follow(pos, 1, 1, 1 / hz);
      expect(next).toBeCloseTo(1 - follow(1 - pos, 0, 1, 1 / hz));
      expect(next).toBeGreaterThanOrEqual(pos);
      expect(next).toBeLessThanOrEqual(1);
      expect(cameraProgress(next) - cameraProgress(pos)).toBeLessThanOrEqual(
        3 / hz,
      );
      for (const delay of [0, 0.5, 1]) {
        const progress = (t: number) =>
          particleProgress(morphProgress(t), delay);
        expect(progress(next) - progress(pos)).toBeLessThan(4.4 / hz);
      }
      pos = next;
    }
    expect(pos).toBe(1);
  });
});

it("单个粒子从 0 走到 1，越晚出发的越落后", () => {
  for (const delay of [0, 0.5, 1]) {
    expect(particleProgress(0, delay)).toBe(0);
    expect(particleProgress(1, delay)).toBe(1);
  }
  expect(particleProgress(0.5, 0.1)).toBeGreaterThan(
    particleProgress(0.5, 0.9),
  );
});

it("散开幅度对称，同一图形之间不散开", () => {
  const shapes = [...new Set(keyframes.map((frame) => frame.shape))];
  for (const a of shapes)
    for (const b of shapes) {
      expect(spread(a, b)).toBe(spread(b, a));
      if (a === b) expect(spread(a, b)).toBe(0);
    }
});
