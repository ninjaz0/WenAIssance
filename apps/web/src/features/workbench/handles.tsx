import type { Item, Wenpu } from "@wenaissance/contracts";
import { Button } from "@wenaissance/ui";
import type { Ref } from "react";
import type { Pattern } from "./editor";
import { Icon } from "./icon";

export type Handle = "move" | "scale" | "rotate";
export type Transform = Partial<Pick<Item, "at" | "size" | "rotate">>;
export type ItemDrag = {
  id: number;
  x: number;
  y: number;
  kind: Handle;
  w: Wenpu;
  layer: Pattern;
  index: number;
  scale: number;
  centerX: number;
  centerY: number;
};
const round = (n: number) => Math.round(n * 1e6) / 1e6;
function move(
  layer: Pattern,
  [x, y]: Item["at"],
  dx: number,
  dy: number,
): Item["at"] {
  // 带心带饰每跨一行平移 (半格, 一行)。先算跨行数，向上越界也要向下取整。
  const nextY = dy ? round(y + dy) : y;
  const rows = Math.floor(nextY);
  const offset =
    layer.type === "frieze" && layer.centered && rows % 2 !== 0 ? 0.5 : 0;
  const nextX = round(x + dx - offset);
  return [
    dx || offset ? round(nextX - Math.floor(nextX)) : x,
    dy ? round(nextY - rows) : y,
  ];
}

export function nudge(
  layer: Pattern,
  index: number,
  kind: Handle,
  delta: number,
  vertical: boolean,
): Transform {
  const item = layer.items[index];
  if (kind === "rotate") return { rotate: (item.rotate ?? 0) + delta };
  if (kind === "scale")
    return { size: Math.max(0.01, round(item.size + delta * 0.1)) };
  const step = delta * 0.01;
  return { at: move(layer, item.at, vertical ? 0 : step, vertical ? step : 0) };
}

export function transform(
  drag: ItemDrag,
  x: number,
  y: number,
): Transform | undefined {
  const { w, layer, index, scale, centerX, centerY } = drag;
  const item = layer.items[index];
  const dx = x - drag.x,
    dy = y - drag.y;
  if (dx === 0 && dy === 0) return;
  if (drag.kind === "move") {
    const [nx, ny] = layer.div ?? [1, 1];
    const at = move(
      layer,
      item.at,
      (dx * nx) / (w.repeat.w * scale),
      (dy * ny) / (w.repeat.h * scale),
    );
    if (at[0] !== item.at[0] || at[1] !== item.at[1]) return { at };
    return;
  }
  const a = drag.x - centerX,
    b = drag.y - centerY;
  const radius = Math.hypot(a, b);
  if (!radius) return;
  if (drag.kind === "scale") {
    const size = Math.max(
      0.01,
      round((item.size * Math.hypot(a + dx, b + dy)) / radius),
    );
    if (size !== item.size) return { size };
    return;
  }
  const angle = Math.atan2(a * dy - b * dx, a * (a + dx) + b * (b + dy));
  const rotate = round((item.rotate ?? 0) + (angle * 180) / Math.PI);
  if (rotate !== (item.rotate ?? 0)) return { rotate };
}

export function handleCenter(layer: Pattern, item: Item, x: number, y: number) {
  const [nx, ny] = layer.div ?? [1, 1];
  return { cx: (item.at[0] / nx - 0.5) * x, cy: (item.at[1] / ny - 0.5) * y };
}

export function Handles({
  anchor,
  item,
  layer,
  x,
  y,
  scale,
  step,
}: {
  anchor: Ref<HTMLDivElement>;
  item: Item;
  layer: Pattern;
  x: number;
  y: number;
  scale: number;
  step: (kind: Handle, delta: number, vertical: boolean) => void;
}) {
  const { cx, cy } = handleCenter(layer, item, x, y);
  const radius = Math.max(37, Math.min(136, (item.size * scale) / 2 + 8));
  return (
    <div
      className="wb-handles"
      ref={anchor}
      style={{ left: `calc(50% + ${cx}px)`, top: `calc(50% + ${cy}px)` }}
    >
      <div
        className="wb-ring"
        data-handle="move"
        style={{
          width: 2 * radius,
          height: 2 * radius,
          transform: `translate(-50%,-50%) rotate(${item.rotate ?? 0}deg)`,
        }}
      >
        {(
          [
            ["scale", "缩放实例"],
            ["rotate", "旋转实例"],
            ["move", "移动实例"],
          ] as const
        ).map(([kind, title]) => (
          <Button
            key={kind}
            data-handle={kind}
            aria-label={title}
            title={`${title}（可用方向键微调）`}
            onKeyDown={(e) => {
              if (
                !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(
                  e.key,
                )
              )
                return;
              e.preventDefault();
              e.stopPropagation();
              const vertical = e.key === "ArrowUp" || e.key === "ArrowDown";
              const positive =
                e.key === "ArrowRight" ||
                (kind === "move" ? e.key === "ArrowDown" : e.key === "ArrowUp");
              step(kind, positive ? 1 : -1, vertical);
            }}
          >
            <Icon name={kind} size={15} />
          </Button>
        ))}
      </div>
    </div>
  );
}
