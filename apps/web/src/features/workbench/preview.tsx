import type { Layer, Wenpu } from "@wenaissance/contracts";
import { Button, Panel } from "@wenaissance/ui";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { DragSurface, dragPattern, region, useBackground } from "./pattern";

export { region } from "./pattern";

import type { Edit, Location } from "./editor";
import {
  type Handle,
  Handles,
  handleCenter,
  type ItemDrag,
  nudge,
  type Transform,
  transform,
} from "./handles";
import { Icon } from "./icon";
import type { Images } from "./use-images";

function Marks({
  w,
  layer,
  x,
  y,
  frames,
  grid,
  focus,
}: {
  w: Wenpu;
  layer: Layer;
  x: number;
  y: number;
  frames: boolean;
  grid: boolean;
  focus: Location;
}) {
  const [nx, ny] = layer.type === "fill" ? [1, 1] : (layer.div ?? [1, 1]);
  const target = focus?.layer === undefined ? undefined : w.layers[focus.layer];
  const item =
    target && target.type !== "fill" && focus?.item !== undefined
      ? target.items[focus.item]
      : null;
  const [dx, dy] =
    target && target.type !== "fill" ? (target.div ?? [1, 1]) : [1, 1];
  const tile = {
    backgroundPosition: "center",
    backgroundSize: `${x}px ${y}px`,
  };
  // 一个图案单元放在视口正中，等分网格和花回线共用同一原点。
  return (
    <>
      {grid && (
        <div
          className="wb-grid"
          style={{
            backgroundSize: `${x / nx}px ${y / ny}px`,
            backgroundPosition: `calc(50% - ${(x - x / nx) / 2}px) calc(50% - ${(y - y / ny) / 2}px)`,
          }}
        />
      )}
      {frames && <div className="wb-frames" style={tile} />}
      {focus && (
        <div
          className="wb-focus"
          data-highlight={item ? "item" : "repeat"}
          style={{ width: x, height: y }}
        >
          {item && (
            <i
              style={{
                left: `${(100 * item.at[0]) / dx}%`,
                top: `${(100 * item.at[1]) / dy}%`,
                width: Math.max(18, (item.size * x) / w.repeat.w),
              }}
            />
          )}
        </div>
      )}
    </>
  );
}

const constrain = (zoom: number) => Math.min(3, Math.max(0.3, zoom));
export function Preview({
  w,
  layer,
  index,
  expanded,
  edit,
  focus,
  assets,
}: {
  w: Wenpu;
  layer: Layer;
  index: number;
  expanded?: number;
  edit?: Edit;
  focus: Location;
  assets: Images;
}) {
  const [dragging, setDragging] = useState(false);
  const live = useRef<HTMLDivElement>(null);
  const original = useRef("");
  const animation = useRef<number>(0);
  const [showHandles, setShowHandles] = useState(true);
  const anchor = useRef<HTMLDivElement>(null);
  const active =
    edit && layer.type !== "fill" && layer.opacity !== 0 && layer.items[index]
      ? layer
      : undefined;

  const { images, ready, error } = assets;
  const svg = useMemo(
    () => (ready ? region(w, images) : undefined),
    [w, images, ready],
  );
  const background = useBackground(svg);
  // 大图打开手柄时就分层，按下和松手沿用已解码的静止背景。
  const split =
    showHandles &&
    !!background &&
    (dragging || (active?.items.length ?? 0) > 50);
  const pattern = useMemo(
    () => (split && active ? dragPattern(w, active, index, images) : null),
    [split, active, w, index, images],
  );
  const [zoom, setZoom] = useState(1);
  const [frames, setFrames] = useState(false);
  const [grid, setGrid] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const drag = useRef<
    { kind: "pan"; id: number; x: number; y: number } | ItemDrag
  >(null);
  const shift = useRef({ x: 0, y: 0 });
  const scale = zoom * 2.5;
  const x = w.repeat.w * scale,
    y = w.repeat.h * scale;
  useEffect(() => () => cancelAnimationFrame(animation.current), []);
  const cancel = useCallback(() => {
    if (drag.current?.kind !== "pan" && live.current && original.current)
      live.current.style.backgroundImage = original.current;
    original.current = "";
    drag.current = null;
    cancelAnimationFrame(animation.current);
    setDragging(false);
    if (anchor.current) anchor.current.style.transform = "";
  }, []);
  useEffect(() => {
    const current = drag.current;
    if (
      current &&
      current.kind !== "pan" &&
      (current.w !== w || current.index !== index || current.layer !== active)
    ) {
      original.current = "";
      cancel();
    }
  }, [w, index, active, cancel]);
  function commit(change?: Transform) {
    if (active && change)
      edit?.({ op: "transform_item", layer: active.id, index, ...change });
  }
  function step(kind: Handle, delta: number, vertical: boolean) {
    if (!active || drag.current) return;
    commit(nudge(active.items[index], kind, delta, vertical));
  }
  const { cx, cy } =
    active && showHandles
      ? handleCenter(active, active.items[index], x, y)
      : { cx: 0, cy: 0 };
  // 同一源实例跨花回重复。让手柄随离视口中心最近的副本移动。
  const pan = useCallback(
    (left: number, top: number) => {
      const dx = left - Math.round((left + cx) / x) * x,
        dy = top - Math.round((top + cy) / y) * y;
      shift.current = { x: dx, y: dy };
      if (sheet.current)
        sheet.current.style.transform = `translate3d(${dx}px,${dy}px,0)`;
    },
    [x, y, cx, cy],
  );
  function reset() {
    setZoom(1);
    pan(0, 0);
  }
  useEffect(() => {
    const view = viewport.current;
    if (!view) return;
    function wheel(e: WheelEvent) {
      if (e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      if (drag.current) return;
      setZoom((level) =>
        constrain(level * Math.exp(-Math.sign(e.deltaY) * 0.1)),
      );
    }
    view.addEventListener("wheel", wheel, { passive: false });
    return () => view.removeEventListener("wheel", wheel);
  }, []);
  // 缩放时保持视口中心所指的位置。
  const lastScale = useRef(scale);
  useEffect(() => {
    const factor = scale / lastScale.current;
    lastScale.current = scale;
    pan(shift.current.x * factor, shift.current.y * factor);
  }, [scale, pan]);
  useEffect(() => {
    if (focus) {
      pan(0, 0);
      viewport.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [focus, pan]);
  const texture: CSSProperties = {
    inset: `${-y}px ${-x}px`,
    backgroundImage: pattern ? undefined : background,
    backgroundSize: `${2 * x}px ${2 * y}px`,
    backgroundPosition: `calc(50% + ${x / 2}px) calc(50% + ${y / 2}px)`,
  };
  return (
    <Panel compact className="wb-preview" aria-label="无缝预览">
      <div className="wb-line wb-view-tools">
        <h2>
          <Icon name="repeat" />
          {expanded === undefined ? "源实例预览" : "无缝预览"}
          {expanded !== undefined && expanded >= 500 && (
            <span className="wb-count">每花回 {expanded} 个</span>
          )}
        </h2>
        <div className="wb-tools">
          <Button aria-pressed={frames} onClick={() => setFrames(!frames)}>
            <Icon name="frame" />
            花回边框
          </Button>
          <Button aria-pressed={grid} onClick={() => setGrid(!grid)}>
            <Icon name="grid" />
            单元网格
          </Button>
        </div>
      </div>
      <div
        className="wb-viewport"
        ref={viewport}
        role="application"
        aria-label="纹样画布，方向键平移，加减号缩放，Home 复位"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: 画布必须能单独获得焦点，供键盘平移和缩放。
        tabIndex={0}
        onPointerDown={(e) => {
          if (e.button !== 0 || drag.current) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          const start = { id: e.pointerId, x: e.clientX, y: e.clientY };
          const handle = (e.target as Element).closest<HTMLElement>(
            "[data-handle]",
          )?.dataset.handle;
          if (
            active &&
            anchor.current &&
            (handle === "move" || handle === "scale" || handle === "rotate")
          ) {
            e.preventDefault();
            e.currentTarget.focus({ preventScroll: true });
            const { left, top } = anchor.current.getBoundingClientRect();
            original.current = live.current?.style.backgroundImage ?? "";
            setDragging(true);
            drag.current = {
              ...start,
              kind: handle,
              centerX: left,
              centerY: top,
              w,
              layer: active,
              index,
              scale,
            };
          } else drag.current = { ...start, kind: "pan" };
        }}
        onPointerMove={(e) => {
          const last = drag.current;
          if (!last || last.id !== e.pointerId) return;
          if (last.kind !== "pan") {
            const { clientX, clientY } = e;
            cancelAnimationFrame(animation.current);
            animation.current = requestAnimationFrame(() => {
              if (
                drag.current !== last ||
                !pattern ||
                !live.current ||
                !anchor.current
              )
                return;
              const change = transform(last, clientX, clientY);
              const item = last.layer.items[last.index];
              const frame = pattern.selected(
                {
                  ...item,
                  ...change,
                },
                true,
              );
              if (!frame) return;
              live.current.style.backgroundImage = frame;
              anchor.current.style.transform =
                last.kind === "move"
                  ? `translate3d(${clientX - last.x}px,${clientY - last.y}px,0)`
                  : last.kind === "rotate"
                    ? `rotate(${(change?.rotate ?? item.rotate ?? 0) - (item.rotate ?? 0)}deg)`
                    : `scale(${Math.min(2, Math.max(0.7, (change?.size ?? item.size) / item.size))})`;
            });
            return;
          }
          pan(
            shift.current.x + e.clientX - last.x,
            shift.current.y + e.clientY - last.y,
          );
          last.x = e.clientX;
          last.y = e.clientY;
        }}
        onPointerUp={(e) => {
          const last = drag.current;
          if (!last || last.id !== e.pointerId) return;
          cancel();
          if (
            last.kind !== "pan" &&
            last.w === w &&
            last.layer === active &&
            last.index === index
          )
            commit(transform(last, e.clientX, e.clientY));
        }}
        onPointerCancel={(e) => {
          if (e.pointerId === drag.current?.id) cancel();
        }}
        onLostPointerCapture={(e) => {
          if (e.pointerId === drag.current?.id) cancel();
        }}
        onKeyDown={(event) => {
          if (drag.current) {
            if (event.key === "Escape") cancel();
            return;
          }
          const { x, y } = shift.current;
          switch (event.key) {
            case "ArrowLeft":
              pan(x - 20, y);
              break;
            case "ArrowRight":
              pan(x + 20, y);
              break;
            case "ArrowUp":
              pan(x, y - 20);
              break;
            case "ArrowDown":
              pan(x, y + 20);
              break;
            case "=":
            case "+":
              setZoom(constrain(zoom + 0.1));
              break;
            case "-":
              setZoom(constrain(zoom - 0.1));
              break;
            case "Home":
              reset();
              break;
            default:
              return;
          }
          event.preventDefault();
        }}
      >
        <div ref={sheet} className="wb-sheet" style={texture}>
          {pattern && active && (
            <DragSurface
              live={live}
              pattern={pattern}
              item={active.items[index]}
            />
          )}
          <Marks
            w={w}
            layer={layer}
            x={x}
            y={y}
            frames={frames}
            grid={grid}
            focus={focus}
          />
          {active && showHandles && !!background && (
            <Handles
              anchor={anchor}
              item={active.items[index]}
              layer={active}
              x={x}
              y={y}
              scale={scale}
              step={step}
            />
          )}
        </div>
        {!background && (
          <p role={error ? "alert" : "status"}>{error ?? "正在载入配图…"}</p>
        )}
      </div>
      <div className="wb-line wb-view-footer">
        <span className="wb-tools wb-muted">
          {active ? (
            <Button
              aria-pressed={showHandles}
              onClick={() => setShowHandles(!showHandles)}
            >
              <Icon name="move" size={15} />
              实例手柄
            </Button>
          ) : (
            "拖动平移"
          )}
          <span>
            {dragging && pattern?.simplify
              ? "松手后恢复全部对称像"
              : active
                ? "拖空白平移"
                : "滚轮缩放"}
          </span>
        </span>
        <div className="wb-tools">
          <Button
            aria-label="缩小"
            disabled={zoom <= 0.3}
            onClick={() => setZoom(constrain(zoom - 0.1))}
          >
            <Icon name="minus" />
          </Button>
          <output aria-label="缩放比例">{Math.round(zoom * 100)}%</output>
          <Button
            aria-label="放大"
            disabled={zoom >= 3}
            onClick={() => setZoom(constrain(zoom + 0.1))}
          >
            <Icon name="plus" />
          </Button>
          <Button aria-label="复位画布" title="复位画布" onClick={reset}>
            <Icon name="center" />
          </Button>
        </div>
      </div>
    </Panel>
  );
}
