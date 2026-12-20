import type { Analysis } from "@wenaissance/contracts";
import { Button, Panel, Select, TextInput } from "@wenaissance/ui";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { ApiError, isAbort, workImage } from "./api";
import type { Point, Size } from "./geometry";
import {
  downloadCounts,
  encodeDamage,
  type Restoration,
  restoreFragment,
} from "./restore-api";
import "./restore.css";

/** 工作图、证据图都以实际显示边界换算，不能直接用 CSS 像素或设备像素。 */
function pixel(
  event: PointerEvent<HTMLElement>,
  { width, height }: Size,
): Point | null {
  const box = event.currentTarget.getBoundingClientRect();
  if (!box.width || !box.height) return null;
  const x = Math.floor(((event.clientX - box.left) * width) / box.width);
  const y = Math.floor(((event.clientY - box.top) * height) / box.height);
  return x >= 0 && x < width && y >= 0 && y < height ? [x, y] : null;
}

function Downloads({ result }: { result: Restoration }) {
  const [point, setPoint] = useState<Point | null>(null);
  const inspect = (event: PointerEvent<HTMLImageElement>) =>
    setPoint(pixel(event, result));
  return (
    <>
      <p role="status">
        {result.max
          ? `花回 ${result.width} × ${result.height} 像素，单像素最多有 ${result.max} 处实物支持，${result.missing} 个像素没有观测。`
          : "没有可用的实物证据。请擦除部分标记或改选候选。"}
        斜线表示无观测，证据图越亮，支持该像素的实物位置越多。
      </p>
      <div className="az-restore-grid">
        {result.assets.map(({ href, label, file }) => {
          const evidence = file === "evidence.png";
          return (
            <figure key={file}>
              <img
                src={href}
                alt={label}
                onPointerMove={evidence ? inspect : undefined}
                onPointerDown={evidence ? inspect : undefined}
              />
              <figcaption>
                {label} ·{" "}
                <a
                  href={href}
                  download={`restore-${file}`}
                  aria-label={`下载${label}`}
                >
                  下载 {file.endsWith(".svg") ? "SVG" : "PNG"}
                </a>
              </figcaption>
              {evidence && (
                <span className="az-hint">
                  {point
                    ? `（${point[0]}, ${point[1]}）有 ${result.counts[point[1] * result.width + point[0]]} 处实物支持`
                    : "移动指针或轻点查证据数"}
                </span>
              )}
            </figure>
          );
        })}
      </div>
      <div>
        <Button variant="outline" onClick={() => downloadCounts(result)}>
          下载逐像素证据数 CSV
        </Button>
      </div>
    </>
  );
}

export function Restore({
  analysis,
  busy,
  code,
  onCode,
}: {
  analysis: Analysis;
  busy: boolean;
  code: string;
  onCode: (value: string) => void;
}) {
  const { image, chosen } = analysis;
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: number; last: Point | null } | null>(null);
  const controller = useRef<AbortController | null>(null);
  const [marked, setMarked] = useState(false);
  const [erasing, setErasing] = useState(false);
  const [size, setSize] = useState(5);
  const [loading, setLoading] = useState(false);
  const [work, setWork] = useState<"waiting" | "ready" | "failed">("waiting");
  const [error, setError] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [result, setResult] = useState<Restoration | null>(null);
  const disabled = busy || loading || work !== "ready";
  const brush = (percent: number) =>
    Math.max(
      2,
      Math.round((Math.min(image.width, image.height) * percent) / 100),
    );
  const diameter = brush(size);

  useEffect(() => () => controller.current?.abort(), []);

  function invalidate() {
    setError("");
    setResult(null);
    setNeedsCode(false);
  }

  function clear() {
    canvas.current
      ?.getContext("2d")
      ?.clearRect(0, 0, image.width, image.height);
    drag.current = null;
    setMarked(false);
    invalidate();
  }

  function paint(event: PointerEvent<HTMLCanvasElement>) {
    const stroke = drag.current;
    if (!stroke || stroke.id !== event.pointerId || disabled) return;
    const next = pixel(event, image);
    if (!next) {
      stroke.last = null;
      return;
    }
    const ctx = event.currentTarget.getContext("2d");
    if (!ctx) {
      setError("此浏览器无法涂抹，请换一个支持画布的浏览器");
      return;
    }
    const [x, y] = next;
    ctx.globalCompositeOperation = erasing ? "destination-out" : "source-over";
    ctx.fillStyle = ctx.strokeStyle = getComputedStyle(
      event.currentTarget,
    ).color;
    ctx.beginPath();
    if (stroke.last) {
      ctx.lineWidth = diameter;
      ctx.lineCap = "round";
      ctx.moveTo(stroke.last[0] + 0.5, stroke.last[1] + 0.5);
      ctx.lineTo(x + 0.5, y + 0.5);
      ctx.stroke();
    } else {
      ctx.arc(x + 0.5, y + 0.5, diameter / 2, 0, 2 * Math.PI);
      ctx.fill();
    }
    stroke.last = next;
    if (!erasing) setMarked(true);
  }

  function end(event: PointerEvent<HTMLCanvasElement>) {
    if (drag.current?.id === event.pointerId) drag.current = null;
  }

  async function submit(accessCode: string) {
    if (disabled || controller.current || !canvas.current || drag.current)
      return;
    const request = new AbortController();
    controller.current = request;
    invalidate();
    setLoading(true);
    try {
      const restored = await restoreFragment(
        analysis,
        encodeDamage(canvas.current),
        accessCode,
        request.signal,
      );
      if (!request.signal.aborted) {
        setResult(restored);
        if (accessCode !== code) onCode(accessCode);
      }
    } catch (err) {
      if (request.signal.aborted || isAbort(err)) return;
      if (err instanceof ApiError && [401, 403].includes(err.status)) {
        setNeedsCode(true);
        setError("请检查访问码后重试，破损标记已保留");
      } else setError(err instanceof Error ? err.message : "复原失败，请重试");
    } finally {
      if (!request.signal.aborted) {
        controller.current = null;
        setLoading(false);
      }
    }
  }

  return (
    <Panel compact className="az-restore">
      <details>
        <summary>残片复原 · 可选</summary>
        <div className="az-restore-body">
          <p className="az-hint">
            候选 {(chosen ?? 0) + 1} · 请在工作图上涂抹破损处。仅按重复结构
            {analysis.symmetry?.group && analysis.symmetry.group !== "p1"
              ? `和推测的 ${analysis.symmetry.group} 对称关系`
              : ""}
            复原，不做 AI
            补绘或照片级修补。切换候选会清空标记和结果，下载的复原稿不会替换纹谱草稿。
          </p>
          <fieldset className="az-modes" disabled={disabled}>
            <legend>破损标记</legend>
            <Button
              variant={erasing ? "outline" : "primary"}
              aria-pressed={!erasing}
              onClick={() => setErasing(false)}
            >
              涂抹破损
            </Button>
            <Button
              variant={erasing ? "primary" : "outline"}
              aria-pressed={erasing}
              onClick={() => setErasing(true)}
            >
              擦除标记
            </Button>
            <Button variant="outline" disabled={!marked} onClick={clear}>
              清空标记
            </Button>
            <label htmlFor="az-restore-size">
              笔刷直径{" "}
              <Select
                id="az-restore-size"
                value={size}
                onChange={(e) => setSize(Number(e.currentTarget.value))}
              >
                {[1, 2, 5, 10, 20, 40].map((s) => (
                  <option key={s} value={s}>
                    {brush(s)} 像素
                  </option>
                ))}
              </Select>
            </label>
          </fieldset>
          <div className="az-stage">
            <img
              src={workImage(analysis)}
              alt="残片复原工作图"
              draggable={false}
              loading="lazy"
              onLoad={(e) =>
                setWork(
                  e.currentTarget.naturalWidth === image.width &&
                    e.currentTarget.naturalHeight === image.height
                    ? "ready"
                    : "failed",
                )
              }
              onError={() => setWork("failed")}
            />
            <canvas
              ref={canvas}
              width={image.width}
              height={image.height}
              className="az-overlay"
              aria-label="在工作图上标记破损"
              aria-disabled={disabled}
              onPointerDown={(event) => {
                if (disabled || drag.current || event.button !== 0) return;
                event.currentTarget.setPointerCapture?.(event.pointerId);
                drag.current = { id: event.pointerId, last: null };
                invalidate();
                paint(event);
              }}
              onPointerMove={paint}
              onPointerUp={end}
              onLostPointerCapture={end}
              onPointerCancel={end}
            />
          </div>
          {work === "waiting" && <p role="status">正在加载工作图…</p>}
          {work === "failed" && (
            <p role="alert" className="az-error">
              工作图不可用或尺寸有变，请重新解纹。
            </p>
          )}
          {error && (
            <p role="alert" className="az-error">
              {error}
            </p>
          )}
          {needsCode ? (
            <form
              className="az-code"
              onSubmit={(e) => {
                e.preventDefault();
                void submit(
                  String(
                    new FormData(e.currentTarget).get("code") ?? "",
                  ).trim(),
                );
              }}
            >
              <fieldset disabled={disabled}>
                <label htmlFor="az-restore-code">
                  复原访问码{" "}
                  <TextInput
                    id="az-restore-code"
                    name="code"
                    type="password"
                    autoComplete="off"
                    required
                  />
                </label>
                <Button type="submit" variant="primary">
                  重试复原
                </Button>
              </fieldset>
            </form>
          ) : (
            <div className="az-actions">
              <Button
                variant="primary"
                disabled={disabled || !marked}
                onClick={() => void submit(code)}
              >
                复原残片
              </Button>
              {loading ? (
                <span role="status">正在叠加实物证据…</span>
              ) : (
                !marked && <span>先涂抹破损处，再复原。</span>
              )}
            </div>
          )}
          {result && <Downloads result={result} />}
        </div>
      </details>
    </Panel>
  );
}
