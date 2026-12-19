// 全站共用的粒子舞台。画布挂在外壳上，换页时不卸载：
// 入口页由滚动驱动，功能页停在 frames.ts 给的构图上。
// 换页时从上一帧的屏幕位置出发，沿旋涡飞到新构图，背景微尘同时向镜头涌来。

import {
  buildField,
  cameraProgress,
  FAN_PIVOT,
  follow,
  type Keyframe,
  locate,
  morphProgress,
  particleProgress,
  smoothstep,
  spread,
} from "./field";
import { backdropKey, backdropOrder, pageFrame } from "./frames";
import { createRenderer, STRIDE } from "./renderer";

/** 入口页按滚动位置测出的各段关键帧。 */
export interface Scenes {
  anchors: number[];
  frames: Keyframe[];
  stacked: boolean;
  updateCopy(scroll: number, target: number, motion: boolean): void;
}
export interface SceneSource {
  measure(width: number, height: number): Scenes;
  /** 尺寸变化时需要重新测量的元素。 */
  observe: Element[];
}

/** 镜头到原点的距离，半个视口高为 1。 */
const DEPTH = 3.4;
/** 首次打开入口页时从碎片聚成首屏图形用的秒数。 */
const INTRO = 1.9;
/** 换页转场的秒数。 */
export const TRAVEL = 1.55;
/** 背景微尘所在的深度区间。 */
const NEAR = 0.6;
const FAR = -3.2;

function particleCount() {
  const area = window.innerWidth * window.innerHeight;
  return area < 450_000 ? 1750 : area < 1_100_000 ? 3400 : 4400;
}

const wrap = (v: number, half: number) =>
  ((((v + half) % (half * 2)) + half * 2) % (half * 2)) - half;
const wrapRange = (v: number, low: number, high: number) =>
  low + wrap(v - (low + high) / 2, (high - low) / 2) + (high - low) / 2;
const easeInOut = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;

interface Engine {
  retarget(): void;
  dispose(): void;
}

// 外壳和入口页各自在不同时机登记，先到的先记下，画布就绪后再生效。
let engine: Engine | null = null;
let path = "/";
let source: SceneSource | null = null;

/** 切到某个路径的背景。点击链接时就调用，粒子先动，页面随后再换。 */
export function goto(next: string) {
  if (next === path) return;
  path = next;
  engine?.retarget();
}

/** 入口页登记滚动分段，返回注销函数。 */
export function attachScenes(next: SceneSource) {
  source = next;
  engine?.retarget();
  return () => {
    if (source !== next) return;
    source = null;
    engine?.retarget();
  };
}

export function mountStage(canvas: HTMLCanvasElement, initial: string) {
  path = initial;
  engine?.dispose();
  const current = start(canvas);
  engine = current;
  return () => {
    current.dispose();
    if (engine === current) engine = null;
  };
}

type Director =
  | { kind: "scenes"; key: string; source: SceneSource; scenes: Scenes }
  | { kind: "frame"; key: string; frame: Keyframe; dim: number };

function start(canvas: HTMLCanvasElement): Engine {
  const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
  let motion = !preference.matches;
  let frame = 0;
  const renderer = createRenderer(canvas, schedule);
  const field = buildField(particleCount());
  const { count: n, dust, shards } = field;
  const nd = dust.size.length;
  const ns = shards.size.length;
  const total = nd + n + ns;
  const data = new Float32Array(total * STRIDE);
  const morphStart = nd * STRIDE;
  const morphEnd = (nd + n) * STRIDE;
  // 指针把粒子推开后，粒子沿弹簧回到原位。
  const offX = new Float32Array(n);
  const offY = new Float32Array(n);
  const velX = new Float32Array(n);
  const velY = new Float32Array(n);
  let width = 1;
  let height = 1;
  let dpr = 1;
  let copyDirty = true;
  let scroll = window.scrollY;
  /** 微尘视差累计的滚动量。换页时滚动位置跳变，不计入。 */
  let parallax = scroll;
  let drawn = false;

  // 转场：from 是出发时各粒子的屏幕数据，clock 从 0 走到 TRAVEL。
  let from: Float32Array | null = null;
  let clock = 0;
  let turn = 1;
  /** 镜头沿视线累计前进的距离，用来让微尘一层层迎面飞过。 */
  let travel = 0;
  let travelFrom = 0;
  let travelTo = 0;

  let director = direct();
  let entering = motion && director.key === "home" && scroll < 1;

  function direct(): Director {
    const key = backdropKey(path);
    if (key === "home" && source)
      return {
        kind: "scenes",
        key,
        source,
        scenes: source.measure(width, height),
      };
    const frame = pageFrame(key, width / height);
    return { kind: "frame", key, frame, dim: frame.dim };
  }

  let watched: ResizeObserver | null = null;
  function observe() {
    watched?.disconnect();
    watched =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    if (director.kind !== "scenes") return;
    for (const el of director.source.observe) watched?.observe(el);
  }

  function retarget() {
    const next = direct();
    const same = next.key === director.key;
    const previous = director.key;
    director = next;
    observe();
    copyDirty = true;
    // 同一张背景只换驱动方式（入口页挂载前后），不重放转场。
    if (same || !motion || !drawn) {
      if (!motion) from = null;
      schedule();
      return;
    }
    entering = false;
    from = data.slice(morphStart, morphEnd);
    clock = 0;
    turn = backdropOrder(next.key) >= backdropOrder(previous) ? 1 : -1;
    travelFrom = travel;
    travelTo = travel + 1.5 * turn;
    schedule();
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.parentElement?.clientWidth || window.innerWidth;
    height = canvas.parentElement?.clientHeight || window.innerHeight;
    const w = Math.round(width * dpr);
    const h = Math.round(height * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    if (director.kind === "scenes")
      director.scenes = director.source.measure(width, height);
    else {
      const frame = pageFrame(director.key, width / height);
      director.frame = frame;
      director.dim = frame.dim;
    }
    copyDirty = true;
    schedule();
  }

  let pointer: { x: number; y: number } | null = null;
  const onMove = (event: PointerEvent) => {
    if (event.pointerType === "mouse" && motion)
      pointer = { x: event.clientX, y: event.clientY };
  };
  const onLeave = () => {
    pointer = null;
  };

  let last = performance.now();
  let elapsed = 0;
  const onPreference = () => {
    motion = !preference.matches;
    entering = false;
    from = null;
    pointer = null;
    for (const state of [offX, offY, velX, velY]) state.fill(0);
    copyDirty = true;
    schedule();
  };

  function render(now: number) {
    frame = 0;
    // 功能页的背景静止时降到约 30 帧，把算力留给页面本身。
    if (
      motion &&
      director.kind === "frame" &&
      !from &&
      !pointer &&
      now - last < 30
    ) {
      schedule();
      return;
    }
    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
    last = now;
    if (motion) elapsed += dt;
    const time = motion ? elapsed : 0;
    const target = window.scrollY;
    if (copyDirty || scroll !== target) {
      const before = scroll;
      // 换页时滚动位置会整段跳回顶部，直接跟上，不让入口页倒放一遍。
      const jump =
        (director.kind === "frame" || from !== null) &&
        Math.abs(target - scroll) > height / 2;
      scroll = motion && !jump ? follow(scroll, target, height, dt) : target;
      if (!jump) parallax += scroll - before;
      if (director.kind === "scenes")
        director.scenes.updateCopy(scroll, target, motion);
      copyDirty = false;
    }

    let ka: Keyframe;
    let kb: Keyframe;
    let t = 0;
    let stacked = false;
    let shine = 1;
    if (director.kind === "scenes") {
      const { scenes } = director;
      const at = locate(scenes.anchors, scroll + height / 2);
      ka = scenes.frames[at.a] ?? pageFrame("home", width / height);
      kb = scenes.frames[at.b] ?? ka;
      t = at.t;
      stacked = scenes.stacked;
    } else {
      ka = director.frame;
      kb = director.frame;
      shine = director.dim;
    }

    // 转场进度。w 是途中的隆起，出发和到达时为 0。
    if (from) clock += dt;
    const progress = from ? Math.min(1, clock / TRAVEL) : 1;
    const flight = from ? Math.sin(Math.PI * easeInOut(progress)) : 0;
    if (from)
      travel = travelFrom + (travelTo - travelFrom) * easeInOut(progress);

    const m = motion ? morphProgress(t) : t < 0.5 ? 0 : 1;
    const c = motion ? cameraProgress(t) : m;
    const mix = (p: number, q: number) => p + (q - p) * c;
    const sway = Math.sin(time * 0.32);
    const yaw = mix(ka.yaw, kb.yaw) + mix(ka.sway, kb.sway) * sway;
    // 自转先作用于各自的模型坐标，避免停留后转场重放累积的整圈角度。
    const ca = Math.cos(time * ka.spin);
    const sa = Math.sin(time * ka.spin);
    const cb = Math.cos(time * kb.spin);
    const sb = Math.sin(time * kb.spin);
    const pitch = mix(ka.pitch, kb.pitch);
    const unit = height / 2;
    const cx = width / 2;
    const cy = height / 2;
    const intro = entering ? Math.min(1, time / INTRO + scroll / height) : 1;
    if (intro >= 1) entering = false;
    const arrive = smoothstep(0, 1, intro);
    const scale = 1 + (mix(ka.scale, kb.scale) - 1) * arrive;
    const ox = mix(ka.x, kb.x) * cx * arrive;
    // 手机上，两幕之间的无字瞬间让主体向屏幕中心舒展。
    const changingFolds = ka.shape === "rosette12" && kb.shape === "rosette6";
    const center =
      stacked && !changingFolds ? 0.68 * Math.sin(c * Math.PI) ** 2 : 0;
    const oy = mix(ka.y, kb.y) * cy * arrive * (1 - center);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    const roll = mix(ka.roll ?? 0, kb.roll ?? 0);
    const cosR = Math.cos(roll);
    const sinR = Math.sin(roll);
    const opening =
      kb.shape === "fan" && ka.shape !== "fan" && motion
        ? 0.18 + 0.82 * smoothstep(0.41, 0.96, t)
        : 1;
    const base = Math.max(
      3.7,
      Math.min(10, height / 108) * Math.sqrt(scale / 0.84),
    );
    const step = dt * 60;
    const dim =
      motion || changingFolds
        ? 1
        : 1 - 0.9 * smoothstep(0.1, 0.34, Math.min(t, 1 - t));
    const friction = 0.88 ** step;
    const A = field.clouds[ka.shape];
    const B = field.clouds[kb.shape];
    const S = field.clouds.scatter;
    const amp = spread(ka.shape, kb.shape);
    const scatter = mix(
      ka.shape === "scatter" ? 1 : 0,
      kb.shape === "scatter" ? 1 : 0,
    );
    const peel = ka.shape === "medallion" && kb.shape === "scatter";
    let o = 0;

    // 背景微尘：铺满屏幕，越远越小越淡，滚动时视差慢。
    // 镜头前进时每颗按深度放大、向四周散开，穿过近处后从远处重新出现。
    for (let i = 0; i < nd; i++) {
      const z0 = dust.pos[i * 3 + 2];
      const z = wrapRange(z0 + travel, FAR, NEAR);
      const near = (z + 3.2) / 3.8;
      const k = DEPTH / (DEPTH - z);
      const spreadOut = (DEPTH - z0) / (DEPTH - z);
      const y = wrap(
        dust.pos[i * 3 + 1] * 1.15 -
          (parallax / height) * (0.3 + 0.7 * near) -
          time * 0.008,
        1.15,
      );
      const edge =
        smoothstep(FAR, FAR + 0.35, z) * (1 - smoothstep(NEAR - 0.2, NEAR, z));
      data[o] = (cx + dust.pos[i * 3] * cx * 1.08 * spreadOut) * dpr;
      data[o + 1] = (cy + y * unit * spreadOut) * dpr;
      data[o + 2] = base * dust.size[i] * k * dpr;
      data[o + 3] = dust.turn[i] + time * 0.15;
      for (let j = 0; j < 3; j++) data[o + 4 + j] = dust.color[i * 4 + j];
      data[o + 7] = dust.color[i * 4 + 3] * edge * (1 + 0.6 * flight);
      o += STRIDE;
    }

    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const i4 = i * 4;
      // 从下沿开始剥离，波前有少许错落；向上滚动时再沿原路织回去。
      const delay = peel
        ? (0.8 * (1 - A.pos[i3 + 1])) / 2 + 0.2 * field.delay[i]
        : field.delay[i];
      const k = particleProgress(m, delay);
      const lift = Math.sin(Math.PI * k) * amp;
      const ax = A.pos[i3] * ca + A.pos[i3 + 2] * sa;
      const az = A.pos[i3 + 2] * ca - A.pos[i3] * sa;
      let bx = B.pos[i3] * cb + B.pos[i3 + 2] * sb;
      let by = B.pos[i3 + 1];
      const bz = B.pos[i3 + 2] * cb - B.pos[i3] * sb;
      // 裙褶先聚成扇骨，再从扇钉向两侧展开；扇骨长度保持不变。
      if (opening < 1 && k > 0) {
        const radius = Math.hypot(bx, FAN_PIVOT - by);
        const angle = Math.atan2(bx, FAN_PIVOT - by) * opening;
        bx = radius * Math.sin(angle);
        by = FAN_PIVOT - radius * Math.cos(angle);
      }
      let x = ax + (bx - ax) * k + field.drift[i3] * lift;
      let y =
        A.pos[i3 + 1] + (by - A.pos[i3 + 1]) * k + field.drift[i3 + 1] * lift;
      let z = az + (bz - az) * k + field.drift[i3 + 2] * lift;
      let r = A.color[i4] + (B.color[i4] - A.color[i4]) * k;
      let g = A.color[i4 + 1] + (B.color[i4 + 1] - A.color[i4 + 1]) * k;
      let bl = A.color[i4 + 2] + (B.color[i4 + 2] - A.color[i4 + 2]) * k;
      let al = A.color[i4 + 3] + (B.color[i4 + 3] - A.color[i4 + 3]) * k;
      if (motion) {
        const ph = field.phase[i];
        x += 0.007 * Math.sin(time * 0.9 + ph);
        y += 0.007 * Math.cos(time * 0.7 + ph * 1.3);
        z += 0.01 * Math.sin(time * 0.5 + ph * 0.7);
      }
      if (intro < 1) {
        // 打开页面时先是满屏碎片，再聚成首屏图形。
        const e = particleProgress(intro, field.delay[i]);
        x = S.pos[i3] + (x - S.pos[i3]) * e;
        y = S.pos[i3 + 1] + (y - S.pos[i3 + 1]) * e;
        z = S.pos[i3 + 2] + (z - S.pos[i3 + 2]) * e;
        r = S.color[i4] + (r - S.color[i4]) * e;
        g = S.color[i4 + 1] + (g - S.color[i4 + 1]) * e;
        bl = S.color[i4 + 2] + (bl - S.color[i4 + 2]) * e;
        al = S.color[i4 + 3] + (al - S.color[i4 + 3]) * e;
      }
      // 镜头：先绕竖轴转，再俯仰和透视。平移留到最后，避免偏离画心时近端被拉长。
      const x1 = x * cosY + z * sinY;
      const z1 = -x * sinY + z * cosY;
      const y2 = y * cosP - z1 * sinP;
      const z2 = y * sinP + z1 * cosP;
      const gap = DEPTH - z2 * scale;
      const kz = DEPTH / Math.max(gap, 0.35);
      let sx = cx + ox + (cosR * x1 - sinR * y2) * scale * kz * unit;
      let sy = cy + oy + (sinR * x1 + cosR * y2) * scale * kz * unit;
      if (motion) {
        if (pointer) {
          const dx = sx + offX[i] - pointer.x;
          const dy = sy + offY[i] - pointer.y;
          const reach = 120;
          if (dx > -reach && dx < reach && dy > -reach && dy < reach) {
            const d = Math.hypot(dx, dy);
            if (d > 0.5 && d < reach) {
              const f = (1 - d / reach) ** 2 * 3 * step;
              velX[i] += (dx / d) * f;
              velY[i] += (dy / d) * f;
            }
          }
        }
        velX[i] = (velX[i] - offX[i] * 0.045 * step) * friction;
        velY[i] = (velY[i] - offY[i] * 0.045 * step) * friction;
        offX[i] += velX[i] * step;
        offY[i] += velY[i] * step;
        sx += offX[i];
        sy += offY[i];
      }
      // 远处的粒子暗一些；贴到镜头前的淡出，免得糊成一大片。
      const fade =
        gap < 0.35
          ? 0
          : Math.min(1, 0.3 + 0.7 * kz) * (1 - smoothstep(2.3, 3.6, kz));
      data[o] = sx * dpr;
      data[o + 1] = sy * dpr;
      data[o + 2] = base * field.size[i] * kz * dpr;
      data[o + 3] =
        field.turn[i] +
        (motion ? 0.12 * Math.sin(time * 0.7 + field.phase[i]) : 0);
      data[o + 4] = r;
      data[o + 5] = g;
      data[o + 6] = bl;
      // 碎片散开的一幕给居中的文字留一片较暗的空间。
      const shade =
        scatter * (1 - smoothstep(0.08, 0.48, Math.abs(sy - cy) / height));
      data[o + 7] = al * fade * dim * shine * (1 - 0.79 * shade);
      o += STRIDE;
    }

    if (from) blend(from, progress, cx * dpr, cy * dpr, unit * dpr);

    // 前景大三角：离镜头近，滚动时视差最大；转场时被镜头甩向画面四角。
    for (let i = 0; i < ns; i++) {
      const z = shards.pos[i * 3 + 2];
      const k = DEPTH / (DEPTH - z);
      const y = wrap(
        shards.pos[i * 3 + 1] * 1.25 - (parallax / height) * (1.1 + 0.4 * z),
        1.25,
      );
      const push = 1 + 1.3 * flight;
      data[o] = (cx + shards.pos[i * 3] * cx * 1.05 * push) * dpr;
      data[o + 1] = (cy + y * unit * push) * dpr;
      data[o + 2] = Math.min(
        68 * dpr * push,
        base * shards.size[i] * k * dpr * push,
      );
      data[o + 3] = shards.turn[i] + time * (i & 1 ? 0.18 : -0.14);
      for (let j = 0; j < 3; j++) data[o + 4 + j] = shards.color[i * 4 + j];
      data[o + 7] =
        shards.color[i * 4 + 3] * (director.kind === "frame" ? 0.6 : 1);
      o += STRIDE;
    }

    if (from && progress >= 1) from = null;
    renderer.draw(data, dpr);
    drawn = true;
    if (motion) schedule();
  }

  /**
   * 把刚算好的目标位置和出发位置按极坐标混合：粒子绕画心旋转着飞过去，
   * 途中半径鼓起、粒径变大，像镜头从粒子中间穿过。
   */
  function blend(
    start: Float32Array,
    progress: number,
    px: number,
    py: number,
    span: number,
  ) {
    for (let i = 0; i < n; i++) {
      const o = morphStart + i * STRIDE;
      const s = i * STRIDE;
      const e = particleProgress(progress, field.delay[i]);
      if (e >= 1) continue;
      const w = Math.sin(Math.PI * e);
      const fx = start[s] - px;
      const fy = start[s + 1] - py;
      const tx = data[o] - px;
      const ty = data[o + 1] - py;
      const r0 = Math.hypot(fx, fy);
      const r1 = Math.hypot(tx, ty);
      const a0 = Math.atan2(fy, fx);
      let da = Math.atan2(ty, tx) - a0;
      if (da > Math.PI) da -= Math.PI * 2;
      if (da < -Math.PI) da += Math.PI * 2;
      // 大角度时统一绕同一方向转，整团粒子不会从中间撕成两股。
      if (da * turn < -2.2) da += Math.PI * 2 * turn;
      const angle = a0 + da * e + 0.42 * turn * w;
      const lift = Math.hypot(field.drift[i * 3], field.drift[i * 3 + 1]);
      const radius =
        (r0 + (r1 - r0) * e) * (1 + 0.28 * w) + lift * w * span * 0.22;
      data[o] = px + Math.cos(angle) * radius;
      data[o + 1] = py + Math.sin(angle) * radius;
      data[o + 2] =
        (start[s + 2] + (data[o + 2] - start[s + 2]) * e) * (1 + 0.9 * w);
      data[o + 3] =
        start[s + 3] + (data[o + 3] - start[s + 3]) * e + 1.2 * w * turn;
      for (let j = 4; j < 8; j++)
        data[o + j] = start[s + j] + (data[o + j] - start[s + j]) * e;
      data[o + 7] *= 1 - 0.2 * w;
    }
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(render);
  }

  window.addEventListener("resize", resize);
  window.addEventListener("pointermove", onMove, { passive: true });
  window.addEventListener("blur", onLeave);
  document.addEventListener("pointerleave", onLeave);
  window.addEventListener("scroll", schedule, { passive: true });
  preference.addEventListener("change", onPreference);
  observe();
  resize();
  return {
    retarget,
    dispose() {
      cancelAnimationFrame(frame);
      frame = -1;
      watched?.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("blur", onLeave);
      document.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("scroll", schedule);
      preference.removeEventListener("change", onPreference);
      renderer.dispose();
    },
  };
}
