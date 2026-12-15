import { useEffect, useRef, useState } from "react";
import { preview } from "../garment/preview";
import type { Sample } from "../../../../../packages/garment/src/sample";

export function Viewer({
  cloth,
  sample,
}: {
  cloth: HTMLCanvasElement;
  sample: Sample;
}) {
  const { params, open, style, material } = sample;
  const canvas = useRef<HTMLCanvasElement>(null);
  const model = useRef<ReturnType<typeof preview>>(null);
  const initial = {
    angle: style === "shawl" ? -0.14 : -0.48,
    tilt: 0.18,
    zoom: 1,
    x: 0,
    y: 0,
  };
  const [view, setView] = useState(initial);
  const [fallback, setFallback] = useState(false);
  const [sheet, setSheet] = useState(false);
  const flat = fallback || sheet;
  const drag = useRef<{ id: number; x: number; y: number }>(null);

  useEffect(() => {
    const surface = document.createElement("canvas");
    surface.width = 840;
    surface.height = 1000;
    try {
      model.current = preview(surface, cloth);
      setFallback(!model.current);
    } catch {
      setFallback(true);
    }
    return () => {
      model.current?.dispose();
      model.current = null;
    };
  }, [cloth]);
  useEffect(() => {
    const target = canvas.current;
    const ctx = target?.getContext("2d");
    if (!target || !ctx) return;
    const { angle, tilt, zoom, x, y } = view;
    ctx.clearRect(0, 0, target.width, target.height);
    if (!flat && model.current) {
      model.current.draw(
        params,
        open / 100,
        angle,
        zoom,
        tilt,
        style,
        null,
        { x, y },
        material,
      );
      ctx.drawImage(model.current.canvas, 0, 0);
    } else {
      const scale =
        zoom *
        Math.min(target.width / cloth.width, target.height / cloth.height) *
        0.9;
      const w = cloth.width * scale,
        h = cloth.height * scale;
      ctx.drawImage(
        cloth,
        (target.width * (1 + x) - w) / 2,
        (target.height * (1 + y) - h) / 2,
        w,
        h,
      );
    }
  }, [params, open, style, view, cloth, material, flat]);
  function zoom(delta: number) {
    setView((v) => ({
      ...v,
      zoom: Math.min(3, Math.max(1, v.zoom + delta)),
      x: 0,
      y: 0,
    }));
  }
  return (
    <>
      <canvas
        ref={canvas}
        width={840}
        height={1000}
        aria-label="作品预览"
        style={{
          touchAction: view.zoom > 1 ? "none" : "pan-y",
          cursor: view.zoom > 1 ? "move" : "grab",
        }}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onPointerMove={(e) => {
          const last = drag.current;
          if (last?.id !== e.pointerId) return;
          const dx = e.clientX - last.x,
            dy = e.clientY - last.y;
          last.x = e.clientX;
          last.y = e.clientY;
          const { width, height } = e.currentTarget.getBoundingClientRect();
          setView((v) => {
            if (v.zoom > 1) {
              const limit = v.zoom - 1;
              const clamp = (n: number) => Math.max(-limit, Math.min(limit, n));
              return {
                ...v,
                x: clamp(v.x + (2 * dx) / width),
                y: clamp(v.y + (2 * dy) / height),
              };
            }
            return flat
              ? v
              : {
                  ...v,
                  angle: v.angle + dx * 0.012,
                  tilt: Math.min(1.3, Math.max(-0.7, v.tilt + dy * 0.007)),
                };
          });
        }}
        onDoubleClick={() => setView(initial)}
      />
      <div className="dc-look">
        <span>
          {view.zoom > 1 ? "拖动查看细节" : flat ? "平面预览" : "拖动旋转"}
        </span>
        {!fallback && style === "scarf" && (
          <button
            type="button"
            onClick={() => {
              setSheet(!sheet);
              setView(initial);
            }}
          >
            {sheet ? "3D" : "平面"}
          </button>
        )}
        {!flat && (
          <button
            type="button"
            aria-label="旋转作品"
            onClick={() =>
              setView((v) => ({ ...v, angle: v.angle + Math.PI / 4 }))
            }
          >
            旋转
          </button>
        )}
        <button
          type="button"
          disabled={view.zoom <= 1}
          onClick={() => zoom(-0.25)}
          aria-label="缩小"
        >
          −
        </button>
        <button
          type="button"
          aria-label="复位"
          onClick={() => setView(initial)}
        >
          {Math.round(view.zoom * 100)}%
        </button>
        <button
          type="button"
          disabled={view.zoom >= 3}
          onClick={() => zoom(0.25)}
          aria-label="放大"
        >
          ＋
        </button>
      </div>
    </>
  );
}
