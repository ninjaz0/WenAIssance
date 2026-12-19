// 粒子场的图形和镜头。同一批粒子随滚动在几个三维图形之间变形，
// 镜头同时平移、推拉和转动。这里只有纯计算，逐帧合成在 stage.ts。
// 坐标：x 向右，y 向下，z 朝向观众。图形半径约为 1。

import { particlePalette } from "@wenaissance/ui";
import { mulberry32, onFret, type Rng, ROSETTE_UNIT, rosette } from "./shapes";

export type ShapeName =
  | "medallion"
  | "scatter"
  | "lattice"
  | "rosette12"
  | "rosette6"
  | "skirt"
  | "fan";

export interface Cloud {
  /** 每个粒子 3 个分量。 */
  pos: Float32Array;
  /** 每个粒子 4 个分量：r、g、b、a，取值 0 到 1。 */
  color: Float32Array;
}
/** 不参与变形的粒子层：背景微尘和前景大三角。位置在视空间。 */
export interface Layer extends Cloud {
  size: Float32Array;
  turn: Float32Array;
}
export interface Field {
  count: number;
  clouds: Record<ShapeName, Cloud>;
  /** 变形途中向外散开的方向和距离，每个粒子 3 个分量。 */
  drift: Float32Array;
  /** 到达的先后，0 到 1。 */
  delay: Float32Array;
  phase: Float32Array;
  size: Float32Array;
  /** 三角形朝向。π 是尖朝上。 */
  turn: Float32Array;
  dust: Layer;
  shards: Layer;
}

const rgb = particlePalette.map((hex) =>
  [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255),
);
const [violet, lavender, blue, teal, gold, vermilion, magenta, white] = [
  0, 1, 2, 3, 4, 5, 6, 7,
];
/** [颜色下标, 权重] */
type Tones = readonly (readonly [number, number])[];
function tone(rng: Rng, tones: Tones) {
  let total = 0;
  for (const [, w] of tones) total += w;
  let roll = rng() * total;
  for (const [c, w] of tones) {
    roll -= w;
    if (roll <= 0) return c;
  }
  return tones[tones.length - 1][0];
}

/** x、y、z、颜色下标、透明度 */
type Sample = [number, number, number, number, number];
/** 参数域 [0, 1)² 上的一点映射成粒子，落在图形外返回 null。 */
type Sampler = (u: number, v: number) => Sample | null;

function shuffle<T>(list: T[], rng: Rng) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
}

/**
 * 在参数域上按抖动网格撒点，粒子间距均匀，不会一团一团地扎堆。
 * aspect 是参数域在图形上的宽高比，用来让横竖间距一致。
 * 撒完按绕中心的角度排序：相邻图形之间同一角度的粒子互相对应，
 * 变形时粒子沿弧线挪动，不会满屏乱飞。
 */
function fill(
  n: number,
  rng: Rng,
  sample: Sampler,
  aspect = 1,
  radial = false,
): Cloud {
  let hits = 0;
  const probes = 4000;
  for (let i = 0; i < probes; i++) if (sample(rng(), rng())) hits++;
  const cells = (n * 1.06) / Math.max(hits / probes, 0.01);
  const gx = Math.max(1, Math.round(Math.sqrt(cells * aspect)));
  const gy = Math.max(1, Math.ceil(cells / gx));
  const items: Sample[] = [];
  for (let j = 0; j < gy; j++)
    for (let i = 0; i < gx; i++) {
      const s = sample(
        (i + 0.5 + (rng() - 0.5) * 0.7) / gx,
        (j + 0.5 + (rng() - 0.5) * 0.7) / gy,
      );
      if (s) items.push(s);
    }
  shuffle(items, rng);
  items.length = Math.min(items.length, n);
  for (let tries = 0; items.length < n && tries < n * 50; tries++) {
    const s = sample(rng(), rng());
    if (s) items.push(s);
  }
  for (let i = 0; items.length < n; i++) items.push(items[i]);
  const keyed = items.map((s) => ({
    s,
    key: Math.atan2(s[1], s[0]) + (rng() - 0.5) * (radial ? 0.03 : 0.35),
  }));
  keyed.sort((a, b) => a.key - b.key);
  // 团花换折数时，让花心对应花心、联珠对应联珠，避免整朵花过渡成一团散点。
  if (radial) {
    const chunk = Math.ceil(n / 48);
    const radius2 = ([x, y]: Sample) => x * x + y * y;
    for (let i = 0; i < n; i += chunk) {
      const sector = keyed.slice(i, i + chunk);
      sector.sort((a, b) => radius2(a.s) - radius2(b.s));
      keyed.splice(i, sector.length, ...sector);
    }
  }
  const pos = new Float32Array(n * 3);
  const color = new Float32Array(n * 4);
  keyed.forEach(({ s: [x, y, z, c, a] }, i) => {
    pos[i * 3] = x;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = z;
    color.set([...rgb[c], a], i * 4);
  });
  return { pos, color };
}

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const fold = (w: number) => (w < 0.5 ? w * 2 : 2 - w * 2);

/** 团花浮雕：花瓣中段鼓起，花心最高。区域编号同 rosette。 */
function relief(region: number, r: number) {
  if (region === 0)
    return 0.17 * Math.sin(Math.PI * clamp01((r - 0.38) / 0.62));
  if (region === 1) return 0.1 * Math.sin(Math.PI * clamp01((r - 0.36) / 0.36));
  if (region === 2) return 0.22 * (1 - (r / 0.3) ** 2) + 0.04;
  return 0.05;
}

function rosetteCloud(
  n: number,
  seed: number,
  folds: number,
  depth: number,
  colors: (region: number, r: number) => Tones,
): Cloud {
  const rng = mulberry32(seed);
  const region = rosette(folds);
  return fill(
    n,
    rng,
    (u, v) => {
      const x = u * 2 - 1;
      const y = v * 2 - 1;
      const g = region(x, y);
      if (g < 0) return null;
      const r = Math.hypot(x, y) * ROSETTE_UNIT;
      let z = relief(g, r) * depth;
      // 一部分粒子铺在背面，转动时看得出厚度。
      if (rng() < 0.2) z = -z * 0.5 - 0.07 * depth;
      z += (rng() - 0.5) * 0.02;
      return [x, y, z, tone(rng, colors(g, r)), 0.6 + rng() * 0.4];
    },
    1,
    true,
  );
}

/** 首屏的八折联珠团花：外瓣金，内瓣紫，间瓣青，花心金白。 */
const medallion = (n: number) =>
  rosetteCloud(n, 1105, 8, 1, (g, r) => {
    if (g === 0)
      return r > 0.74
        ? [
            [gold, 6],
            [white, 2],
            [vermilion, 1],
            [magenta, 1],
          ]
        : [
            [violet, 4],
            [lavender, 2],
            [white, 3],
            [gold, 1],
          ];
    if (g === 1)
      return [
        [teal, 5],
        [white, 2],
        [blue, 2],
      ];
    if (g === 2)
      return [
        [gold, 5],
        [white, 3],
        [vermilion, 1],
      ];
    return [
      [gold, 3],
      [white, 2],
    ];
  });

/** 创纹：十二折暖色。 */
const rosette12 = (n: number) =>
  rosetteCloud(n, 2209, 12, 0.7, (g) =>
    g === 0
      ? [
          [gold, 5],
          [vermilion, 3],
          [white, 2],
        ]
      : g === 1
        ? [
            [magenta, 3],
            [vermilion, 2],
          ]
        : [
            [white, 3],
            [gold, 3],
          ],
  );

/** 创纹：换成六折冷色。 */
const rosette6 = (n: number) =>
  rosetteCloud(n, 3307, 6, 0.8, (g) =>
    g === 0
      ? [
          [teal, 5],
          [blue, 3],
          [white, 2],
        ]
      : g === 1
        ? [
            [lavender, 3],
            [violet, 3],
          ]
        : [
            [white, 4],
            [teal, 2],
          ],
  );

/** 满屏碎片：一张还没读懂的照片。 */
function scatter(n: number): Cloud {
  const rng = mulberry32(4409);
  return fill(
    n,
    rng,
    (u, v) => [
      (u * 2 - 1) * 2.6,
      (v * 2 - 1) * 1.6,
      -2.6 + rng() * 3.9,
      tone(rng, [
        [gold, 4],
        [white, 3],
        [violet, 2],
        [teal, 1],
        [magenta, 1],
      ]),
      0.3 + rng() * 0.6,
    ],
    2.6 / 1.6,
  );
}

/**
 * 解纹：5×5 回纹铺成的平面，叠着虚线晶格，正中一格是金框的循环单元。
 * 平面在 x-y 上，由镜头的俯仰角放倒成透视。
 */
function lattice(n: number): Cloud {
  const rng = mulberry32(5501);
  const tile = 0.5;
  const span = tile * 2.5;
  const half = tile / 2;
  return fill(n, rng, (pu, pv) => {
    const u = (pu * 2 - 1) * span;
    const v = (pv * 2 - 1) * span;
    const fade =
      1 - smoothstep(0.8, span + 0.02, Math.max(Math.abs(u), Math.abs(v)));
    const ring = Math.max(Math.abs(u), Math.abs(v));
    if (Math.abs(ring - half) < 0.016) return [u, v, 0.01, gold, 1];
    // 晶格虚线：落在格线上，沿线隔段留空
    const du = Math.abs((((u + span) / tile + 0.5) % 1) - 0.5) * tile;
    const dv = Math.abs((((v + span) / tile + 0.5) % 1) - 0.5) * tile;
    if (du < 0.01 || dv < 0.01) {
      const along = du < 0.01 ? v : u;
      if (((along + 10) * 6) % 1 > 0.5) return null;
      return [u, v, 0, white, 0.4 * fade];
    }
    const i = Math.floor((u + span) / tile);
    const j = Math.floor((v + span) / tile);
    if (!onFret((u + span) / tile - i, (v + span) / tile - j, 0.075))
      return null;
    const unit = i === 2 && j === 2;
    const c = unit
      ? tone(rng, [
          [gold, 5],
          [white, 2],
          [vermilion, 2],
        ])
      : tone(rng, [
          [violet, 4],
          [lavender, 2],
          [teal, 2],
          [white, 2],
          [blue, 1],
        ]);
    const a = (unit ? 1 : 0.5 + rng() * 0.45) * fade;
    return [u, v, (rng() - 0.5) * 0.02, c, a];
  });
}

/**
 * 着纹：马面裙。前后两片马面，两侧打褶，褶的两个面颜色不同，
 * 拉开才看得到“褶里的第二套纹样”。θ = 0 朝向观众。
 */
function skirt(n: number): Cloud {
  const rng = mulberry32(6607);
  const panel = 0.46;
  const pleats = 11;
  return fill(
    n,
    rng,
    (u, v) => {
      const theta = (u * 2 - 1) * Math.PI;
      if (v < 0.07) {
        // 腰头
        return [
          0.35 * Math.sin(theta),
          -0.96 + (v / 0.07) * 0.13,
          0.35 * Math.cos(theta),
          tone(rng, [
            [white, 4],
            [lavender, 1],
          ]),
          0.6 + rng() * 0.4,
        ];
      }
      const y = -0.79 + ((v - 0.07) / 0.93) * 1.74;
      const t = (y + 0.79) / 1.74;
      const base = 0.37 + 0.5 * t ** 0.9;
      // 越往下裙摆越宽，按周长补足密度。
      if (rng() > base / 0.87) return null;
      const off = Math.min(Math.abs(theta), Math.PI - Math.abs(theta));
      let radius = base;
      let c: number;
      if (y > 0.6 && y < 0.84) {
        // 底襕
        c = tone(rng, [
          [teal, 4],
          [white, 2],
          [blue, 1],
        ]);
      } else if (off < panel) {
        // 马面，膝襕处换色
        c =
          y > 0.1 && y < 0.26
            ? tone(rng, [
                [vermilion, 3],
                [gold, 2],
              ])
            : tone(rng, [
                [gold, 5],
                [white, 2],
              ]);
      } else {
        const w = (((off - panel) / (Math.PI / 2 - panel)) * pleats) % 1;
        radius = base * (1 + 0.08 * (fold(w) - 0.5));
        c =
          w < 0.5
            ? tone(rng, [
                [violet, 4],
                [lavender, 2],
              ])
            : tone(rng, [
                [magenta, 3],
                [gold, 2],
              ]);
      }
      return [
        radius * Math.sin(theta),
        y,
        radius * Math.cos(theta),
        c,
        0.6 + rng() * 0.4,
      ];
    },
    (Math.PI * 2 * 0.6) / 1.9,
  );
}

/** 扇骨汇聚处的 y 坐标。 */
export const FAN_PIVOT = 0.54;

/** 收尾：折扇。扇面有起伏的褶，扇骨收在下方，颜色从青过渡到金。 */
function fan(n: number): Cloud {
  const rng = mulberry32(7703);
  const open = 1.15;
  return fill(
    n,
    rng,
    (u, v) => {
      const phi = (u * 2 - 1) * open;
      const w = (u * 18) % 1;
      if (v < 0.14) {
        // 扇骨：只留骨线上的点
        if (Math.abs(w - 0.5) < 0.42) return null;
        const rib = (Math.round(u * 18) / 18) * open * 2 - open;
        const rho = 0.06 + (v / 0.14) * 0.36;
        return [
          rho * Math.sin(rib),
          FAN_PIVOT - rho * Math.cos(rib),
          0,
          tone(rng, [
            [white, 2],
            [gold, 1],
          ]),
          0.45,
        ];
      }
      const rho = 0.42 + ((v - 0.14) / 0.86) * 0.66;
      if (rng() > rho / 1.08) return null;
      // 色带之间加一点随机，过渡不留硬边。
      const band = u + (rng() - 0.5) * 0.22;
      const c =
        rho > 1.0
          ? tone(rng, [
              [gold, 2],
              [white, 2],
            ])
          : band < 0.3
            ? tone(rng, [
                [teal, 4],
                [blue, 2],
              ])
            : band < 0.55
              ? tone(rng, [
                  [violet, 4],
                  [lavender, 2],
                ])
              : band < 0.8
                ? tone(rng, [
                    [magenta, 3],
                    [vermilion, 3],
                  ])
                : tone(rng, [
                    [gold, 5],
                    [vermilion, 1],
                  ]);
      return [
        rho * Math.sin(phi),
        FAN_PIVOT - rho * Math.cos(phi),
        0.08 * (fold(w) - 0.5) * rho,
        c,
        0.6 + rng() * 0.4,
      ];
    },
    (open * 2 * 0.75) / 0.66,
  );
}

function layer(
  n: number,
  seed: number,
  depth: [number, number],
  sizes: [number, number],
  alpha: [number, number],
): Layer {
  const rng = mulberry32(seed);
  const pos = new Float32Array(n * 3);
  const color = new Float32Array(n * 4);
  const size = new Float32Array(n);
  const turn = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    pos.set(
      [rng() * 2 - 1, rng() * 2 - 1, depth[0] + rng() * (depth[1] - depth[0])],
      i * 3,
    );
    const c = tone(rng, [
      [gold, 4],
      [white, 3],
      [violet, 3],
      [teal, 2],
      [magenta, 1],
    ]);
    color.set([...rgb[c], alpha[0] + rng() * (alpha[1] - alpha[0])], i * 4);
    size[i] = sizes[0] + rng() * (sizes[1] - sizes[0]);
    turn[i] = rng() * Math.PI * 2;
  }
  return { pos, color, size, turn };
}

export function buildField(count: number): Field {
  const rng = mulberry32(9901);
  const drift = new Float32Array(count * 3);
  const delay = new Float32Array(count);
  const phase = new Float32Array(count);
  const size = new Float32Array(count);
  const turn = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    // 随机方向，长度 0.25 到 1.15
    const a = rng() * Math.PI * 2;
    const b = Math.acos(rng() * 2 - 1);
    const len = 0.25 + rng() * 0.9;
    drift.set(
      [
        len * Math.sin(b) * Math.cos(a),
        len * Math.sin(b) * Math.sin(a),
        len * Math.cos(b),
      ],
      i * 3,
    );
    // 粒子按角度排过序，下标越大角度越大；先后顺序因此带一点旋涡感。
    delay[i] = 0.6 * rng() + 0.4 * (i / count);
    phase[i] = rng() * Math.PI * 2;
    size[i] = 0.8 + rng() ** 2 * 0.5;
    // 大多尖朝上，略有偏斜。
    turn[i] = Math.PI + (rng() - 0.5) * 0.6;
  }
  return {
    count,
    clouds: {
      medallion: medallion(count),
      scatter: scatter(count),
      lattice: lattice(count),
      rosette12: rosette12(count),
      rosette6: rosette6(count),
      skirt: skirt(count),
      fan: fan(count),
    },
    drift,
    delay,
    phase,
    size,
    turn,
    dust: layer(
      Math.round(count / 10),
      8803,
      [-3.2, 0.6],
      [0.45, 0.9],
      [0.2, 0.55],
    ),
    shards: layer(12, 9907, [0.6, 2.1], [2.6, 5.8], [0.18, 0.55]),
  };
}

export interface Keyframe {
  shape: ShapeName;
  /** 水平位置，半个视口宽为 1。 */
  x: number;
  /** 垂直位置，半个视口高为 1，向下为正。 */
  y: number;
  /** 图形半径，半个视口高为 1。 */
  scale: number;
  /** 俯仰：正值让上沿向后倒。 */
  pitch: number;
  yaw: number;
  /** 绕视线方向的转角。 */
  roll?: number;
  /** 绕竖轴持续转动，弧度每秒。 */
  spin: number;
  /** 左右摆动的幅度，弧度。 */
  sway: number;
}

/** 依次对应页面上 data-scene 为 0 到 7 的段落。 */
export const keyframes: Keyframe[] = [
  // 首屏：团花在右侧
  {
    shape: "medallion",
    x: 0.49,
    y: 0.04,
    scale: 0.84,
    pitch: 0.2,
    yaw: -0.2,
    spin: 0,
    sway: 0.28,
  },
  // 宣言：推近，移到左侧，被屏幕裁掉一半
  {
    shape: "medallion",
    x: -0.82,
    y: 0.08,
    scale: 1.54,
    pitch: 0.4,
    yaw: 0.52,
    roll: 0.43,
    spin: 0,
    sway: 0.12,
  },
  // 碎片：散满全屏
  {
    shape: "scatter",
    x: 0,
    y: 0,
    scale: 1,
    pitch: 0,
    yaw: 0,
    spin: 0.025,
    sway: 0,
  },
  // 解纹：回纹平面放倒成透视
  {
    shape: "lattice",
    x: -0.54,
    y: -0.04,
    scale: 0.74,
    pitch: 0.79,
    yaw: 0.26,
    spin: 0,
    sway: 0.12,
  },
  // 创纹：十二折
  {
    shape: "rosette12",
    x: 0.46,
    y: 0,
    scale: 0.8,
    pitch: 0.15,
    yaw: 0.25,
    roll: -0.22,
    spin: 0,
    sway: 0.22,
  },
  // 创纹：换成六折
  {
    shape: "rosette6",
    x: 0.46,
    y: 0,
    scale: 0.8,
    pitch: 0.3,
    yaw: -0.3,
    roll: 0.32,
    spin: 0,
    sway: 0.22,
  },
  // 着纹：马面裙转起来
  {
    shape: "skirt",
    x: -0.48,
    y: -0.02,
    scale: 0.76,
    pitch: 0.2,
    yaw: 0,
    spin: 0.24,
    sway: 0,
  },
  // 收尾：折扇在文字下方
  {
    shape: "fan",
    x: 0,
    y: 0.46,
    scale: 0.74,
    pitch: 0.55,
    yaw: 0,
    spin: 0,
    sway: 0.16,
  },
];

/** 单栏的可用区间由排版实测，单位为视口高度的比例。 */
export function adapt(
  frame: Keyframe,
  aspect: number,
  space?: { top: number; bottom: number },
): Keyframe {
  if (frame.shape === "scatter") return frame;
  if (frame.shape === "fan") {
    return { ...frame, scale: Math.min(frame.scale, 0.9 * aspect) };
  }
  if (!space) {
    // 双栏时以半屏宽为限；极宽屏上主体仍靠近页面版心。
    const x = frame.x * Math.min(1, 2.1 / aspect);
    const scale = frame.scale * Math.min(1, aspect / 1.8);
    return { ...frame, x, scale };
  }
  const zoom = frame.scale > 1;
  const height = Math.max(0.08, space.bottom - space.top);
  // 近景只裁左右，保留文字上方的空隙。回纹平面比团花宽。
  const width = aspect * (zoom ? 1.35 : frame.shape === "lattice" ? 0.6 : 0.88);
  const scale = Math.min(
    width,
    height * (frame.shape === "skirt" ? 0.8 : 0.93),
  );
  return {
    ...frame,
    x: zoom ? -0.3 : 0,
    y: 2 * space.top + height - 1,
    scale,
  };
}

/**
 * 根据各段落中心的文档坐标和当前视口中心，找到所在的两个关键帧和进度。
 * anchors 需按顺序排列。
 */
export function locate(anchors: readonly number[], focus: number) {
  const last = anchors.length - 1;
  if (last < 1 || focus <= anchors[0]) return { a: 0, b: 0, t: 0 };
  for (let i = 0; i < last; i++) {
    if (focus < anchors[i + 1]) {
      const span = anchors[i + 1] - anchors[i];
      return { a: i, b: i + 1, t: span > 0 ? (focus - anchors[i]) / span : 1 };
    }
  }
  return { a: last, b: last, t: 0 };
}

/** 每段保留阅读时间。只在粒子内部缓动，避免叠加缓动使中段突然加速。 */
export const morphProgress = (t: number) => clamp01((t - 0.09) / 0.82);
export const cameraProgress = (t: number) => smoothstep(0.1, 0.9, t);
export const particleProgress = (m: number, delay: number) =>
  smoothstep(0, 1, (m - delay * 0.32) / 0.68);

/** 小步滚动用阻尼，翻一页时限制速度，拖动滚动条跨越多屏则加速追上。 */
export function follow(
  scroll: number,
  target: number,
  height: number,
  dt: number,
) {
  const delta = target - scroll;
  if (Math.abs(delta) < 0.1) return target;
  const limit = Math.max(height * 1.6, Math.abs(delta) * 1.6) * dt;
  return (
    scroll +
    Math.sign(delta) *
      Math.min(limit, Math.abs(delta) * (1 - Math.exp(-10 * dt)))
  );
}

const rosettes: ShapeName[] = ["medallion", "rosette12", "rosette6"];
/** 变形途中散开的幅度：团花换团花只是花瓣重组，和碎片互变时不必再散。 */
export function spread(a: ShapeName, b: ShapeName) {
  if (a === b) return 0;
  if (a === "scatter" || b === "scatter") return 0.12;
  if (rosettes.includes(a) && rosettes.includes(b)) return 0.08;
  return 0.5;
}
