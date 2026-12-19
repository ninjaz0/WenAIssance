// 功能页背后的粒子构图。入口页随滚动在 keyframes 之间变形，
// 进入功能页后同一批粒子飞到这里列出的位置，停成一幅安静的背景。

import { adapt, type Keyframe, keyframes } from "./field";

export interface PageFrame extends Keyframe {
  /** 整体亮度，入口页为 1。功能页压暗，免得和面板里的内容抢眼。 */
  dim: number;
}

interface Backdrop {
  /** 横屏构图。 */
  wide: PageFrame;
  /** 竖屏构图：主体移到页面上方，更暗。 */
  tall: Partial<PageFrame>;
}

const backdrops: Record<string, Backdrop> = {
  // 解纹：回纹平面躺在右下方，像放在灯箱上的一张底片。
  analyze: {
    wide: {
      shape: "lattice",
      x: 0.62,
      y: 0.4,
      scale: 0.86,
      pitch: 0.95,
      yaw: -0.34,
      roll: 0.12,
      spin: 0,
      sway: 0.08,
      dim: 0.72,
    },
    tall: { x: 0, y: 0.42, scale: 0.7, dim: 0.61 },
  },
  // 创纹：六折团花放大后退到画面深处，从面板缝隙里透出来。
  workbench: {
    wide: {
      shape: "rosette6",
      x: 0.08,
      y: 0.12,
      scale: 1.22,
      pitch: 0.42,
      yaw: -0.18,
      roll: 0.18,
      spin: 0.035,
      sway: 0.1,
      dim: 0.49,
    },
    tall: { x: 0, y: -0.25, scale: 0.85, dim: 0.43 },
  },
  // 着纹：马面裙退到右侧慢慢转，正中留给样衣。
  garment: {
    wide: {
      shape: "skirt",
      x: 0.92,
      y: 0.18,
      scale: 0.78,
      pitch: 0.2,
      yaw: 0,
      spin: 0.18,
      sway: 0,
      dim: 0.43,
    },
    tall: { x: 0.55, y: -0.3, scale: 0.6, dim: 0.43 },
  },
  // 结果：折扇在标题下方展开，和入口页的收尾呼应。
  result: {
    wide: {
      shape: "fan",
      x: 0,
      y: 0.62,
      scale: 0.86,
      pitch: 0.62,
      yaw: 0,
      spin: 0,
      sway: 0.12,
      dim: 0.87,
    },
    tall: { y: 0.62, scale: 0.6, dim: 0.72 },
  },
};

// 设计卡、分享页和说明页沿用首屏的团花，退到右上角。
const fallback: Backdrop = {
  wide: { ...keyframes[0], x: 0.78, y: -0.2, scale: 0.9, dim: 0.52 },
  tall: { x: 0.5, y: -0.55, scale: 0.6, dim: 0.43 },
};

/** 路径的第一段决定背景。 */
export function backdropKey(path: string) {
  const head = path.split("/")[1] ?? "";
  if (head === "") return "home";
  return head in backdrops ? head : "other";
}

/** 用于决定转场的旋转方向：主流程往后走顺时针，往回走逆时针。 */
export function backdropOrder(key: string) {
  const order = ["home", "analyze", "workbench", "garment", "result"];
  const index = order.indexOf(key);
  return index < 0 ? order.length : index;
}

export function pageFrame(key: string, aspect: number): PageFrame {
  // 入口页挂载前先对准首屏，挂载后改由滚动接管，落点一致。
  if (key === "home") return { ...adapt(keyframes[0], aspect), dim: 1 };
  const { wide, tall } = backdrops[key] ?? fallback;
  if (aspect < 1.1) {
    const frame = { ...wide, ...tall };
    return {
      ...frame,
      scale: Math.min(frame.scale, 0.95 * aspect),
    };
  }
  return { ...adapt(wide, aspect), dim: wide.dim };
}
