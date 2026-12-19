/**
 * 导航高亮块的弹簧动画。
 * 高亮块按弹簧滑向目标项，跑得越快拉得越长、压得越扁，停下时轻轻回弹。
 * 透镜层是一份高亮文字，按高亮块的形状裁出来，文字颜色随高亮块经过逐渐变亮。
 */

interface Box {
  x: number;
  w: number;
}

/** 刚度和阻尼比。阻尼比小于 1 才会回弹，0.68 约有 4% 的过冲。 */
const STIFFNESS = 380;
const DAMPING = 2 * Math.sqrt(STIFFNESS) * 0.68;
/** 按下时高亮块鼓起来的比例，用更软的弹簧。 */
const PRESS = 1.07;
const PRESS_STIFFNESS = 520;
const PRESS_DAMPING = 2 * Math.sqrt(PRESS_STIFFNESS) * 0.5;
/** 速度换算成拉伸量的系数，以及最多拉长到原宽的几成。 */
const STRETCH = 0.05;
const STRETCH_MAX = 0.6;

export interface Glide {
  /** 滑到新位置。首次调用或 instant 为真时直接落位。 */
  to(box: Box | null, instant?: boolean): void;
  press(on: boolean): void;
  /** 导航尺寸变化后更新透镜裁切用的总宽。 */
  resize(width: number, height: number, inset: number): void;
  stop(): void;
}

export function createGlide(pill: HTMLElement, lens: HTMLElement): Glide {
  let x = 0;
  let w = 0;
  let vx = 0;
  let vw = 0;
  let target: Box | null = null;
  let scale = 1;
  let vs = 0;
  let pressTarget = 1;
  let frame = 0;
  let last = 0;
  let placed = false;
  let navWidth = 0;
  let navHeight = 0;
  let inset = 0;

  function paint() {
    if (!target) {
      pill.removeAttribute("data-on");
      lens.style.clipPath = "inset(50%)";
      return;
    }
    pill.setAttribute("data-on", "");
    const stretch = Math.min(Math.abs(vx) * STRETCH, w * STRETCH_MAX);
    const width = w + stretch;
    // 往哪边跑，前缘就往哪边多伸出一点，像被拽着走。
    const lead = Math.sign(vx) * stretch * 0.18;
    const left = x - stretch / 2 + lead;
    const squash = 1 - (stretch / Math.max(w, 1)) * 0.16;
    const sx = scale;
    const sy = scale * squash;
    pill.style.width = `${width}px`;
    pill.style.transform = `translateX(${left}px) scale(${sx}, ${sy})`;
    // 透镜按高亮块缩放后的实际外框裁切。
    const h = navHeight - inset * 2;
    const cx = left + width / 2;
    const half = (width * sx) / 2;
    const top = inset + (h - h * sy) / 2;
    const l = cx - half;
    const r = navWidth - (cx + half);
    lens.style.clipPath = `inset(${top}px ${r}px ${top}px ${l}px round 999px)`;
  }

  function step(now: number) {
    const dt = Math.min((now - last) / 1000, 1 / 30);
    last = now;
    if (target) {
      // 小步长积分，掉帧时也稳定。
      const n = Math.ceil(dt / (1 / 240));
      const h = dt / n;
      for (let i = 0; i < n; i++) {
        vx += (STIFFNESS * (target.x - x) - DAMPING * vx) * h;
        x += vx * h;
        vw += (STIFFNESS * (target.w - w) - DAMPING * vw) * h;
        w += vw * h;
        vs +=
          (PRESS_STIFFNESS * (pressTarget - scale) - PRESS_DAMPING * vs) * h;
        scale += vs * h;
      }
    }
    paint();
    const settled =
      !target ||
      (Math.abs(target.x - x) < 0.05 &&
        Math.abs(vx) < 0.5 &&
        Math.abs(target.w - w) < 0.05 &&
        Math.abs(vw) < 0.5 &&
        Math.abs(pressTarget - scale) < 0.0005 &&
        Math.abs(vs) < 0.005);
    if (settled) {
      if (target) {
        x = target.x;
        w = target.w;
        scale = pressTarget;
      }
      vx = vw = vs = 0;
      paint();
      frame = 0;
      return;
    }
    frame = requestAnimationFrame(step);
  }

  function kick() {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(step);
  }

  return {
    to(box, instant = false) {
      target = box;
      if (!box) {
        placed = false;
        paint();
        return;
      }
      if (!placed || instant) {
        x = box.x;
        w = box.w;
        vx = vw = 0;
        placed = true;
        paint();
        return;
      }
      kick();
    },
    press(on) {
      pressTarget = on ? PRESS : 1;
      if (target) kick();
    },
    resize(width, height, padding) {
      navWidth = width;
      navHeight = height;
      inset = padding;
      paint();
    },
    stop() {
      cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}
