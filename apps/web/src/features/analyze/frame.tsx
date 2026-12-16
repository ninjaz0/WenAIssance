// 框选编辑器：整图、矩形拖框、四点拖角。坐标一律是上传图的像素。
// 角点可以用 Tab 聚焦、方向键移动（按住 Shift 走得更快），矩形和四点都适用。

import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  insetQuad,
  moveCorner,
  type Point,
  type Roi,
  rectFrom,
  type Size,
  toImage,
} from "./geometry";

export type FrameMode = "full" | "rect" | "quad";

const CORNERS = ["左上", "右上", "右下", "左下"];

const STEPS: Record<string, Point> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export function Frame({
  src,
  size,
  mode,
  roi,
  disabled = false,
  onSize,
  onChange,
  onError,
}: {
  src: string;
  size: Size | null;
  mode: FrameMode;
  roi: Roi | null;
  /** 解纹进行中时锁住框选，避免返回的结果和图上的框对不上。 */
  disabled?: boolean;
  onSize: (size: Size) => void;
  onChange: (roi: Roi) => void;
  onError: () => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const drag = useRef<
    { kind: "rect"; start: Point } | { kind: "corner"; index: number } | null
  >(null);
  const [unit, setUnit] = useState(1);

  // 角点半径按屏幕像素算：图片显示尺寸变了（窗口缩放、转屏）就重新换算。
  useEffect(() => {
    const el = img.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth > 0 && el.naturalWidth > 0)
        setUnit(el.naturalWidth / el.clientWidth);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (disabled) drag.current = null;
  }, [disabled]);

  const at = (event: PointerEvent) => {
    const box = svg.current?.getBoundingClientRect();
    if (!box || !size) return null;
    if (box.width > 0) setUnit(size.width / box.width);
    return toImage(box, size, event.clientX, event.clientY);
  };

  const down = (event: PointerEvent<SVGSVGElement>) => {
    if (disabled) return;
    const p = at(event);
    if (!p) return;
    const corner = (event.target as Element).getAttribute("data-corner");
    if (mode !== "full" && corner !== null) {
      drag.current = { kind: "corner", index: Number(corner) };
    } else if (mode === "rect") {
      drag.current = { kind: "rect", start: p };
      onChange({ type: "rect", points: rectFrom(p, p) });
    } else return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  };

  const move = (event: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || disabled || !size) return;
    const p = at(event);
    if (!p) return;
    if (d.kind === "rect")
      onChange({ type: "rect", points: rectFrom(d.start, p) });
    else if (roi) onChange(moveCorner(roi, d.index, p, size));
  };

  const up = () => {
    drag.current = null;
  };

  const key = (index: number) => (event: KeyboardEvent<SVGCircleElement>) => {
    const dir = STEPS[event.key];
    if (!dir || disabled || !roi || !size) return;
    event.preventDefault();
    const step =
      Math.max(1, Math.round(Math.max(size.width, size.height) / 200)) *
      (event.shiftKey ? 10 : 1);
    const [x, y] = roi.points[index] as Point;
    onChange(
      moveCorner(roi, index, [x + dir[0] * step, y + dir[1] * step], size),
    );
  };

  const shown = mode === "full" ? null : roi;
  const r = 12 * unit;

  return (
    <>
      <div className="az-stage">
        <img
          ref={img}
          src={src}
          alt="待解纹的图片"
          draggable={false}
          onLoad={(event) => {
            const el = event.currentTarget;
            // 角点半径按屏幕像素算，图一载入就换算，不等第一次触碰。
            if (el.clientWidth > 0) setUnit(el.naturalWidth / el.clientWidth);
            if (el.naturalWidth > 0 && el.naturalHeight > 0)
              onSize({ width: el.naturalWidth, height: el.naturalHeight });
            else onError();
          }}
          onError={onError}
        />
        {size && (
          <svg
            ref={svg}
            className="az-overlay"
            data-mode={mode}
            data-disabled={disabled || undefined}
            viewBox={`0 0 ${size.width} ${size.height}`}
            preserveAspectRatio="none"
            aria-label="框选区域"
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
          >
            {shown && (
              <>
                <path
                  className="az-shade"
                  fillRule="evenodd"
                  d={`M0 0H${size.width}V${size.height}H0Z M${shown.points.map((p) => p.join(" ")).join(" L")}Z`}
                />
                <polygon
                  className="az-roi"
                  points={shown.points.map((p) => p.join(",")).join(" ")}
                />
                {shown.points.map(([x, y], i) => (
                  // biome-ignore lint/a11y/useSemanticElements: SVG 里的角点没有对应的原生控件
                  <circle
                    // biome-ignore lint/suspicious/noArrayIndexKey: 四个角点顺序固定
                    key={i}
                    className="az-corner"
                    data-corner={i}
                    cx={x}
                    cy={y}
                    r={r}
                    role="button"
                    tabIndex={disabled ? -1 : 0}
                    aria-disabled={disabled || undefined}
                    aria-label={`${CORNERS[i]}角点，x ${x}，y ${y}。用方向键移动，按住 Shift 走得更快`}
                    onKeyDown={key(i)}
                  >
                    <title>{CORNERS[i]}</title>
                  </circle>
                ))}
              </>
            )}
          </svg>
        )}
      </div>
      {shown && (
        <output className="az-coords" aria-live="polite">
          {shown.points
            .map(([x, y], i) => `${CORNERS[i]} (${x}, ${y})`)
            .join(" · ")}
        </output>
      )}
    </>
  );
}

/** 切换框选方式时给出初始框。 */
export function initialRoi(mode: FrameMode, size: Size | null): Roi | null {
  if (!size || mode === "full") return null;
  return { type: mode, points: insetQuad(size) };
}
