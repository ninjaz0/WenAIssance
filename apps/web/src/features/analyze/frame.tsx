// 框选编辑器：整图、矩形拖框、四点拖角。坐标一律是上传图的像素。

import { type PointerEvent, useRef, useState } from "react";
import {
  insetQuad,
  type Point,
  type Quad,
  type Roi,
  rectFrom,
  type Size,
  toImage,
} from "./geometry";

export type FrameMode = "full" | "rect" | "quad";

const CORNERS = ["左上", "右上", "右下", "左下"];

export function Frame({
  src,
  size,
  mode,
  roi,
  onSize,
  onChange,
}: {
  src: string;
  size: Size | null;
  mode: FrameMode;
  roi: Roi | null;
  onSize: (size: Size) => void;
  onChange: (roi: Roi) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<
    { kind: "rect"; start: Point } | { kind: "corner"; index: number } | null
  >(null);
  const [unit, setUnit] = useState(1);

  const at = (event: PointerEvent) => {
    const box = svg.current?.getBoundingClientRect();
    if (!box || !size) return null;
    if (box.width > 0) setUnit(size.width / box.width);
    return toImage(box, size, event.clientX, event.clientY);
  };

  const down = (event: PointerEvent<SVGSVGElement>) => {
    const p = at(event);
    if (!p) return;
    const corner = (event.target as Element).getAttribute("data-corner");
    if (mode === "quad" && corner !== null) {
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
    if (!d) return;
    const p = at(event);
    if (!p) return;
    if (d.kind === "rect")
      onChange({ type: "rect", points: rectFrom(d.start, p) });
    else if (roi?.type === "quad") {
      const points = roi.points.map((q, i) => (i === d.index ? p : q)) as Quad;
      onChange({ type: "quad", points });
    }
  };

  const up = () => {
    drag.current = null;
  };

  const shown = mode === "full" ? null : roi;
  const r = 12 * unit;

  return (
    <div className="az-stage">
      <img
        src={src}
        alt="待解纹的图片"
        draggable={false}
        onLoad={(event) => {
          const img = event.currentTarget;
          // 角点半径按屏幕像素算，图一载入就换算，不等第一次触碰。
          if (img.clientWidth > 0) setUnit(img.naturalWidth / img.clientWidth);
          onSize({ width: img.naturalWidth, height: img.naturalHeight });
        }}
      />
      {size && (
        <svg
          ref={svg}
          className="az-overlay"
          data-mode={mode}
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
            </>
          )}
          {mode === "quad" &&
            roi?.type === "quad" &&
            roi.points.map((p, i) => (
              <circle
                // biome-ignore lint/suspicious/noArrayIndexKey: 四个角点顺序固定
                key={i}
                className="az-corner"
                data-corner={i}
                cx={p[0]}
                cy={p[1]}
                r={r}
              >
                <title>{CORNERS[i]}</title>
              </circle>
            ))}
        </svg>
      )}
    </div>
  );
}

/** 切换框选方式时给出初始框。 */
export function initialRoi(mode: FrameMode, size: Size | null): Roi | null {
  if (!size || mode === "full") return null;
  return { type: mode, points: insetQuad(size) };
}
