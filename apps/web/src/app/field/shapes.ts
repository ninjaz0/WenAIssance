// 入口页图形的平面几何：判断一个点落在团花或回纹的哪个区域。
// 三维粒子云在 field.ts 里用这些函数撒点。坐标 y 轴向下，和屏幕一致。

export type Rng = () => number;
/** 返回区域编号，-1 表示空白。 */
export type Region = (x: number, y: number) => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const bump = (t: number, power: number) =>
  t <= 0 || t >= 1 ? 0 : Math.sin(Math.PI * t ** power);

/** 团花里的半径，单位和 rosette 内部一致，外圈联珠在 1.1。 */
export const ROSETTE_UNIT = 1.16;

/**
 * 联珠团花，folds 折对称。坐标的外沿是半径 1。
 * 区域：0 主瓣，1 间瓣，2 花心，3 联珠。
 */
export function rosette(folds: number): Region {
  const step = (Math.PI * 2) / folds;
  const pearls = folds * 4;
  return (nx, ny) => {
    const x = nx * ROSETTE_UNIT;
    const y = ny * ROSETTE_UNIT;
    const r = Math.hypot(x, y);
    const theta = Math.atan2(y, x);
    const local = ((theta % step) + step) % step;
    const main = Math.min(local, step - local);
    const side = Math.abs(local - step / 2);

    // 外圈联珠
    const k = Math.round(theta / ((Math.PI * 2) / pearls));
    const a = (k * Math.PI * 2) / pearls;
    if (Math.hypot(x - 1.1 * Math.cos(a), y - 1.1 * Math.sin(a)) < 0.036)
      return 3;

    // 花心：小花轮廓和中心圈留空
    if (r < 0.3) {
      const petal = 0.2 * (0.78 + 0.22 * Math.cos(folds * theta));
      if (Math.abs(r - petal) < 0.02 || Math.abs(r - 0.08) < 0.018) return -1;
      return 2;
    }

    // 主瓣：尖端朝外，中间有叶脉和内轮廓
    const t = (r - 0.38) / 0.62;
    const width = (step / 2) * 0.86 * bump(t, 1.25);
    if (main < width) {
      if (r > 0.46 && r < 0.9 && main * r < 0.016) return -1;
      const inner = (step / 2) * 0.5 * bump((r - 0.5) / 0.38, 1.2);
      if (inner > 0 && Math.abs(main - inner) * r < 0.014) return -1;
      return 0;
    }

    // 间瓣：夹在两片主瓣之间
    const sideT = (r - 0.36) / 0.36;
    if (side < (step / 2) * 0.42 * bump(sideT, 1.1)) {
      if (side * r < 0.012 && r > 0.42) return -1;
      return 1;
    }
    return -1;
  };
}

/** 回纹单元，单元坐标 [0, 1]，和旧版入口页的回纹同一笔画。 */
const fret: [number, number][] = [
  [0.15, 0.85],
  [0.15, 0.15],
  [0.85, 0.15],
  [0.85, 0.75],
  [0.35, 0.75],
  [0.35, 0.35],
  [0.65, 0.35],
  [0.65, 0.55],
  [0.5, 0.55],
];

/** 单元坐标 (u, v) 是否落在回纹笔画上，half 是笔画半宽。 */
export function onFret(u: number, v: number, half: number) {
  for (let i = 1; i < fret.length; i++) {
    const [x1, y1] = fret[i - 1];
    const [x2, y2] = fret[i];
    // 笔画都是横平竖直的线段
    const inX = u >= Math.min(x1, x2) - half && u <= Math.max(x1, x2) + half;
    const inY = v >= Math.min(y1, y2) - half && v <= Math.max(y1, y2) + half;
    if (inX && inY) return true;
  }
  return false;
}
