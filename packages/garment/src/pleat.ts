import { styles } from "./styles";
import mamian from "../../../data/garments/mamian.json";
import scarf from "../../../data/garments/scarf.json";
export const skirt = mamian.defaults;
export const silk = scarf.defaults;
export type Skirt = typeof skirt;

export function dimensions({ count, p, d, door }: Skirt) {
  const pitch = p + 2 * d;
  const half = door + count * pitch;
  return { pitch, half, used: 2 * half, waist: 2 * (door + count * p) };
}
export function checkSkirt(params: Skirt) {
  const {
    count,
    p,
    d,
    width,
    waist,
    door,
    length,
    knee,
    kneeHeight,
    hem,
    hemHeight,
  } = params;
  const size = dimensions(params);
  const errors: string[] = [];
  if (
    !Number.isInteger(count) ||
    ![
      count,
      p,
      d,
      width,
      waist,
      door,
      length,
      knee,
      kneeHeight,
      hem,
      hemHeight,
    ].every((v) => Number.isFinite(v) && v > 0)
  )
    errors.push("尺寸必须为正数，每侧褶数须为整数");
  if (Math.abs(size.waist - waist) > 0.001)
    errors.push(`腰围应为 ${size.waist} mm`);
  if (size.used > width) errors.push(`面料幅宽至少需 ${size.used} mm`);
  if (knee + kneeHeight > hem || hem + hemHeight > length)
    errors.push("横襕重叠或超出裙长");
  if (d >= (count * p) / Math.PI) errors.push("褶深超出侧褶区半径");
  return errors.map((message) => ({
    rule: "G003",
    level: "error" as const,
    message,
    path: "/params",
  }));
}

// 每个条带保留面料坐标 u 和独立的面纹/里纹坐标 x。
export function strips(params: Skirt) {
  const { count, p, d, door } = params;
  const { pitch, half } = dimensions(params);
  const result: {
    u: number;
    x: number;
    w: number;
    region: "door" | "face" | "inner";
    side: number;
  }[] = [];
  for (const side of [0, 1]) {
    const base = side * half;
    result.push({ u: base, x: 0, w: door, region: "door", side });
    for (let k = 0; k < count; k++) {
      const u = base + door + k * pitch;
      result.push({ u, x: k * p, w: p, region: "face", side });
      for (const j of [0, 1])
        result.push({
          u: u + p + j * d,
          x: (2 * k + j) * d,
          w: d,
          region: "inner",
          side,
        });
    }
  }
  return result;
}

export function pleatSample(u: number, params: Skirt) {
  const { pitch } = dimensions(params);
  const k = Math.floor(u / pitch),
    r = u - k * pitch;
  return r < params.p
    ? { region: "face", x: k * params.p + r }
    : { region: "inner", x: k * 2 * params.d + r - params.p };
}

// 沿裙门和两段半圆构造横截面，横截面之间按面料坐标连接。
export function section(params: Skirt, t: number, open: number) {
  const { p, d, count, door } = params;
  const reveal = open * t * (1.18 - 0.18 * t);
  const span = p + 2 * d * reveal;
  const radius = (count * span) / Math.PI;
  const halfDoor = door / 2;
  const depth = d * Math.sqrt(Math.max(0, 1 - reveal * reveal));
  const points: { x: number; z: number; u: number }[] = [];
  for (const side of [0, 1]) {
    const sign = side === 0 ? 1 : -1;
    const { half, pitch } = dimensions(params);
    const base = side * half;
    points.push({ x: -sign * halfDoor, z: sign * radius, u: base });
    function arc(s: number, inset: number, u: number) {
      const angle = s / radius;
      points.push({
        x: sign * (halfDoor + (radius - inset) * Math.sin(angle)),
        z: sign * (radius - inset) * Math.cos(angle),
        u: base + door + u,
      });
    }
    for (let k = 0; k < count; k++) {
      arc(k * span, 0, k * pitch);
      arc(k * span + p, 0, k * pitch + p);
      arc(k * span + p + d * reveal, depth, k * pitch + p + d);
    }
  }
  points.push({ ...points[0], u: dimensions(params).used });
  return points;
}

// 在不拉伸花回的前提下，按面料弧长将方巾折成柔和的波面。
export function scarfSection(t: number) {
  const cells = 80;
  const step = silk.side / cells;
  let x = 0,
    z = 0;
  const row = [{ x, z, u: 0 }];
  for (let i = 1; i <= cells; i++) {
    const u = (i - 0.5) / cells;
    const angle =
      0.58 * Math.sin(6 * Math.PI * u + 0.55 * t) +
      0.22 * Math.sin(2 * Math.PI * u);
    x += Math.cos(angle) * step;
    z += Math.sin(angle) * step;
    row.push({ x, z, u: i * step });
  }
  return row.map((point) => ({
    ...point,
    x: point.x - x / 2,
    z: point.z - 30,
  }));
}

// 摆动的相位沿裙长延迟。所有相邻折板共用一条棱，保持腰部与闭合接缝不动。
export function drape(x: number, z: number, t: number, phase: number | null) {
  const bend = phase === null ? 0 : t * t * Math.sin(phase - 1.4 * t);
  const twist = 0.095 * bend;
  const dx = Math.cos(twist) * x + Math.sin(twist) * z + 28 * bend;
  const dz = Math.cos(twist) * z - Math.sin(twist) * x;
  return {
    x: dx,
    z: dz,
    lift: t * t * (0.00029 * x * x + 0.00012 * z * z) + 0.047 * x * bend,
  };
}

// 一圈等宽风琴褶。沿折板量取每半褶的宽度，展开时用径向褶深补足弦长。
export function accordionSection(t: number, open: number) {
  const { width, waist, folds } = styles.pleated.defaults;
  const step = width / (2 * folds),
    angle = Math.PI / folds;
  const span =
    (waist + (width * 0.94 - waist) * t * (0.37 + 0.63 * open)) / (2 * folds);
  const radius = span / (2 * Math.sin(angle / 2));
  const inset = Math.sqrt(step * step - span * span) / Math.cos(angle / 2);
  return Array.from({ length: 2 * folds + 1 }, (_, i) => {
    const a = i * angle,
      r = radius + ((i % 2 === 0 ? 1 : -1) * inset) / 2;
    return { x: Math.sin(a) * r, z: Math.cos(a) * r, u: step * i };
  });
}

// 以长边弧长从一端走到另一端，中间绕肩，横向收拢成柔软的波纹。
export function shawlSection(t: number) {
  const { width, length } = styles.shawl.defaults;
  const radius = 158,
    s = (t - 0.536) * length;
  const a = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, s / radius));
  const drop = Math.max(0, Math.abs(s) - (Math.PI * radius) / 2);
  const f = drop / ((length - Math.PI * radius) / 2);
  return Array.from({ length: 65 }, (_, i) => {
    const u = i / 64;
    const fold = Math.sin(
      u * Math.PI * 9 + 1.3 * Math.sin(t * 8) + 0.68 * Math.sin(13 * u + 4 * t),
    );
    const r = radius + (u - 0.5) * (155 + 115 * f) + 18 * f * f + 4 * fold;
    return {
      x: Math.sin(a) * r + 24 * Math.sin(f * 5) * Math.sign(s),
      y: 263 + Math.cos(a) * r - drop + f * f * (9 * fold + 18 * (u - 0.5)),
      z:
        22 * fold -
        96 * Math.cos(a) +
        30 * Math.sin(4 * f) +
        f * 22 * Math.sign(s),
      u: u * width,
    };
  });
}
