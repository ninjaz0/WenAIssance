import {
  materials,
  materialIds,
  type Material,
} from "../../../../../packages/garment/src/materials";
import {
  styles,
  styleIds,
  type Style,
} from "../../../../../packages/garment/src/styles";
import { useEffect, useMemo, useRef, useState, useEffectEvent } from "react";
import { useParams } from "react-router";
import {
  checkSkirt,
  dimensions,
  silk,
  skirt,
  strips,
  type Skirt,
} from "../../../../../packages/garment/src/pleat";
import type { FeatureRoute } from "../../app/shell";
import { useRecord } from "../card/records";
import { Creator } from "../card/creator";
import { exportSheet } from "./export";
import { slots, type Slot } from "../../../../../packages/garment/src/derive";
import {
  aligned,
  bands,
  matching,
  regionAt,
} from "../../../../../packages/garment/src/layout";
import { checkBands } from "../../../../../packages/garment/src/fit";
import type { Sample } from "../../../../../packages/garment/src/sample";
import { useFabric, palettes, samples } from "./fabric";
import { Guide } from "./guide";
import {
  PatternLibrary,
  loadPattern,
  original,
  type PatternName,
} from "./pattern-library";
import { loadedEngine, makeCollection } from "./engine";
import {
  readFiles,
  type Attachments,
} from "../../../../../packages/garment/src/images";
import type { Collection } from "../../../../../packages/garment/src/collection";
import { preview } from "./preview";
import "./style.css";

function Slider({
  name,
  value,
  min,
  max,
  step = 1,
  unit = "",
  change,
}: {
  name: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  change: (n: number) => void;
}) {
  return (
    <label className="g-slider">
      <span>
        {name}
        <b>
          {value}
          {unit}
        </b>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => change(e.target.valueAsNumber)}
      />
    </label>
  );
}
function Sheet({
  cloth,
  params,
  style,
  guides,
}: {
  cloth: HTMLCanvasElement;
  params: Skirt;
  style: Style;
  guides: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(cloth, 0, 0);
    if (guides && style === "mamian") {
      ctx.setLineDash([9, 6]);
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1.8;
      for (const { u } of strips(params)) {
        ctx.beginPath();
        ctx.moveTo(u * 2, 0);
        ctx.lineTo(u * 2, cloth.height);
        ctx.stroke();
      }
    }
  }, [params, cloth, style, guides]);
  return (
    <figure className="g-sheet">
      <canvas ref={ref} width={cloth.width} height={cloth.height} />
      <figcaption>
        {cloth.width / 2} × {cloth.height / 2} mm　
        {styles[style].zones}
      </figcaption>
    </figure>
  );
}
const initial = {
  source: original as PatternName | "custom",
  material: "silk" as Material,
  collection: undefined as Collection | undefined,
  params: skirt,
  style: "mamian" as Style,
  color: 0,
  repeat: 80,
  map: matching,
  placement: aligned,
};
const outlines: Record<Style, string> = {
  mamian:
    "M20 5H40L51 50Q30 56 9 50Z M19 10H41 M12 40Q30 45 48 40 M11 45Q30 51 49 45 M24 10L21 52M36 10L39 52 M22 10L15 51M38 10L45 51",
  pleated:
    "M19 6H41L54 46Q30 56 6 46Z M18 11H42 M22 11L12 48 M26 11L21 50 M30 11V51 M34 11L39 50 M38 11L48 48 M8 41Q30 50 52 41",
  scarf:
    "M8 7H52V51H8Z M13 12H47V46H13Z M30 16L43 29L30 42L17 29Z M30 21L38 29L30 37L22 29Z",
  shawl:
    "M30 7C10 7 18 21 8 47L23 51L27 21Q30 13 33 21L37 51L52 47C42 21 50 7 30 7Z M10 41L24 45 M50 41L36 45 M16 49Q24 28 21 21 M44 49Q36 28 39 21",
};
const initialAngle = {
  mamian: -0.48,
  pleated: -0.22,
  scarf: -0.2,
  shawl: -0.14,
};
function StudioRoute() {
  const { designId = "demo" } = useParams();
  if (designId === "demo") return <Studio key="demo" designId={designId} />;
  return <Resume key={designId} id={designId} />;
}
function Resume({ id }: { id: string }) {
  const result = useRecord(id);
  if (result?.ok) return <Studio designId={id} saved={result.sample} />;
  return (
    <>
      <h1>着纹</h1>
      <p role="status">
        {result === undefined
          ? "正在读取试样…"
          : result === null
            ? "无法读取这份试样，请检查链接或本机记录。"
            : result.reason}
      </p>
      <a href="/card/demo">返回设计卡</a>
      <details hidden>
        <summary>开发信息</summary>
        <code>{id}</code> · docs/tasks/C-garment-card.md
      </details>
    </>
  );
}
function Studio({ designId, saved }: { designId: string; saved?: Sample }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [card, setCard] = useState<Sample>();
  const [text, setText] = useState({
    name: saved?.name ?? "",
    description: saved?.description ?? "",
  });
  const [history, setHistory] = useState<(typeof initial)[]>(() => [
    saved
      ? {
          source: saved.collection ? "custom" : original,
          params: saved.params,
          style: saved.style,
          color: saved.color,
          repeat: saved.repeat,
          map: saved.mapping ?? matching,
          placement: saved.placement ?? aligned,
          collection: saved.collection,
          material: saved.material ?? "silk",
        }
      : initial,
  ]);
  const current = history[history.length - 1];
  const { params, style, color, repeat, map, placement, collection } = current;
  const material = current.material;
  const mamian = style === "mamian";
  const pleats = mamian || style === "pleated";
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const activeTiles = collection?.tiles ?? samples[color];
  // 先分配请求序号再读取，重置或新的选择会让进行中的读取失效。
  async function select(
    load: () => Promise<{ input: unknown; files?: Attachments } | undefined>,
    nextColor: number,
    sourceName?: PatternName | "custom",
  ) {
    const seq = ++request.current;
    setFailure("");
    setBusy(true);
    try {
      const source = await load();
      if (request.current !== seq) return;
      const next =
        source === undefined
          ? undefined
          : await makeCollection(source.input, nextColor, source.files);
      if (request.current !== seq) return;
      const width = next?.tiles.ground.widthMm ?? 80;
      edit({
        collection: next,
        color: nextColor,
        ...(sourceName
          ? {
              source: sourceName,
              map: matching,
              repeat: Math.max(40, Math.min(120, Math.round(width / 5) * 5)),
              placement: aligned,
            }
          : {}),
      });
    } catch (e) {
      if (request.current === seq)
        setFailure(e instanceof Error ? e.message : "无法载入纹谱");
    } finally {
      if (request.current === seq) setBusy(false);
    }
  }
  const lastGesture = useRef<string | null>(null);
  function edit(patch: Partial<typeof initial>, gesture?: string) {
    const replace = gesture !== undefined && gesture === lastGesture.current;
    lastGesture.current = gesture ?? null;
    setHistory((prev) => {
      const latest = prev[prev.length - 1];
      if (
        Object.entries(patch).every(
          ([key, value]) => latest[key as keyof typeof initial] === value,
        )
      )
        return prev;
      return [
        ...(replace && prev.length > 1 ? prev.slice(0, -1) : prev.slice(-30)),
        { ...latest, ...patch },
      ];
    });
  }
  const [picked, setPicked] = useState<{
    slot: Slot;
    left: number;
    top: number;
    above: boolean;
  }>();
  const picker = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLElement>(null);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const update = () =>
      setExpanded(document.fullscreenElement === stage.current);
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPicked(undefined);
        setExpanded(false);
      }
    };
    const outside = (event: Event) => {
      if (
        !(event.target instanceof Node) ||
        !picker.current?.contains(event.target)
      )
        setPicked(undefined);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    window.addEventListener("resize", outside);
    document.addEventListener("keydown", close);
    document.addEventListener("fullscreenchange", update);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      window.removeEventListener("resize", outside);
      document.removeEventListener("keydown", close);
      document.removeEventListener("fullscreenchange", update);
    };
  }, []);

  const [flat, setFlat] = useState(false);
  const [guides, setGuides] = useState(true);
  const [open, setOpen] = useState(saved?.open ?? 74);
  const [play, setPlay] = useState<number | false>(false);
  const [angle, setAngle] = useState(initialAngle[style]);
  const [zoom, setZoom] = useState(100);
  const [move, setMove] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const limit = Math.max(0, (zoom - 100) / 100);
  const pan = {
    x: Math.max(-limit, Math.min(limit, offset.x)),
    y: Math.max(-limit, Math.min(limit, offset.y)),
  };
  const [tilt, setTilt] = useState(0.18);
  const { sheet, cloth, error } = useFabric(
    params,
    style,
    color,
    repeat,
    map,
    placement,
    collection?.tiles,
  );
  const labels = {
    main: "主纹",
    ground: "地纹",
    border: "边饰",
    inner: "里纹",
  };
  const [exportError, setExportError] = useState(false);
  const [failed, setFailed] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{
    x: number;
    y: number;
    moved: boolean;
    id: number;
  } | null>(null);
  const scene = useRef<ReturnType<typeof preview>>(null);
  const two = flat || failed;
  const [swing, setSwing] = useState(false);
  const phase = useRef<number | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (two || !canvas) return;
    function zoomWheel(e: WheelEvent) {
      if (e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      setPicked(undefined);
      setZoom((n) => Math.max(60, Math.min(260, n - Math.sign(e.deltaY) * 5)));
    }
    canvas.addEventListener("wheel", zoomWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", zoomWheel);
  }, [two]);
  const dims = dimensions(params);
  // 内置示例没有带饰图层；导入或选择的纹谱按当前边饰分区和尺寸检查 S005。
  const bandIssues = useMemo(
    () =>
      collection
        ? checkBands(
            loadedEngine(),
            collection.records[map.border],
            collection.tiles[map.border],
            bands(params, style),
          )
        : [],
    [collection, map.border, params, style],
  );
  const issues = [...(mamian ? checkSkirt(params) : []), ...bandIssues];
  const fitted = bandIssues.flatMap(({ band, fit }) =>
    band.param && fit !== undefined ? [[band.param, fit] as const] : [],
  );

  useEffect(() => {
    if (!ref.current || !cloth || two) return;
    try {
      scene.current = preview(ref.current, cloth, frameRef.current);
      if (!scene.current) setFailed(true);
    } catch (error) {
      console.warn(error);
      setFailed(true);
    }
    return () => {
      scene.current?.dispose();
      scene.current = null;
    };
  }, [cloth, two]);
  const redraw = useEffectEvent(() => {
    scene.current?.draw(
      params,
      open / 100,
      angle,
      zoom / 100,
      tilt,
      style,
      phase.current,
      pan,
      material,
    );
  });
  useEffect(() => {
    if (two || !ref.current) return;
    const observer = new ResizeObserver(() => redraw());
    observer.observe(ref.current);
    if (frameRef.current) observer.observe(frameRef.current);
    return () => observer.disconnect();
  }, [two]);
  useEffect(() => {
    if (!two && cloth)
      scene.current?.draw(
        params,
        open / 100,
        angle,
        zoom / 100,
        tilt,
        style,
        phase.current,
        { x: pan.x, y: pan.y },
        material,
      );
  }, [
    cloth,
    two,
    params,
    angle,
    open,
    zoom,
    tilt,
    style,
    pan.x,
    pan.y,
    material,
  ]);
  useEffect(() => {
    if (!swing || !pleats || two) {
      phase.current = null;
      redraw();
      return;
    }
    let frame = 0;
    const tick = (time: number) => {
      phase.current = time * 0.0025;
      redraw();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [two, swing, pleats]);
  useEffect(() => {
    if (play === false || two || !pleats) return;
    let frame = 0;
    const start = performance.now(),
      phase = Math.acos(1 - play / 50);
    const tick = (time: number) => {
      setOpen(Math.round(50 - 50 * Math.cos(phase + (time - start) * 0.0013)));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [play, two, pleats]);
  function centerView() {
    setOffset({ x: 0, y: 0 });
    setMove(false);
    setZoom(100);
  }
  function camera(a: number) {
    setAngle(a);
    setTilt(0.18);
    centerView();
  }
  function reset() {
    request.current++;
    setBusy(false);
    setFailure("");
    edit({ ...initial, style });
    setSwing(false);
    setPlay(false);
    setOpen(74);
    camera(initialAngle[style]);
    setGuides(true);
  }
  function adjust(key: keyof Skirt, value: number) {
    const next = { ...params, [key]: value };
    edit({ params: { ...next, waist: dimensions(next).waist } }, key);
  }
  return (
    <div className="garment">
      <div className="g-head">
        <h1>着纹</h1>
        <span>AI 辅助设计 · 数字试样</span>
        <button
          className="g-undo"
          type="button"
          disabled={history.length < 2}
          onClick={() => {
            // 撤销也让进行中的读取失效，避免读完后又覆盖撤销结果。
            request.current++;
            setBusy(false);
            lastGesture.current = null;
            setHistory((prev) => prev.slice(0, -1));
          }}
        >
          撤销
        </button>
        <button type="button" onClick={reset}>
          重置参数
        </button>
        <button
          type="button"
          disabled={busy || !cloth || issues.length > 0}
          onClick={() => {
            setPlay(false);
            setCard({
              ...text,
              refs: saved?.refs,
              steps: saved?.steps,
              material,
              params,
              style,
              open,
              color,
              repeat,
              placement,
              collection,
              mapping: map,
            });
            dialog.current?.showModal();
          }}
        >
          生成设计卡
        </button>
      </div>
      <dialog
        ref={dialog}
        aria-label="设计卡"
        className="g-dialog"
        onClose={() => setCard(undefined)}
      >
        <form method="dialog">
          <span>设计卡 · 当前试样</span>
          <button type="submit">关闭</button>
        </form>
        {card && <Creator sample={card} onText={setText} />}
      </dialog>
      <div
        className="g-work"
        onPointerDownCapture={() => {
          lastGesture.current = null;
        }}
        onKeyDownCapture={() => {
          lastGesture.current = null;
        }}
      >
        <aside className="g-styles">
          <h2>款式</h2>
          <div className="g-options">
            {styleIds.map((id) => (
              <button
                type="button"
                key={id}
                aria-pressed={style === id}
                onClick={() => {
                  edit({ style: id });
                  setSwing(false);
                  camera(initialAngle[id]);
                  setPlay(false);
                  setFlat(false);
                }}
              >
                <svg
                  viewBox="0 0 60 58"
                  width="44"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.45"
                  aria-hidden="true"
                >
                  <path d={outlines[id]} />
                </svg>
                {styles[id].name}
              </button>
            ))}
          </div>
        </aside>
        <aside className="g-settings">
          <div className="g-top">
            <h2>{styles[style].name}</h2>
            <Guide two={two} />
          </div>
          <p className="g-intro">
            {two
              ? "展开分区配套，调整每处纹样。"
              : "点布面换局部纹样，拖动旋转。"}
          </p>
          <div className="g-source">
            <PatternLibrary
              color={color}
              selected={current.source}
              imported={collection?.origin.name}
              busy={busy}
              choose={(name) =>
                void select(() => loadPattern(name), color, name)
              }
            />
            <label className="g-load">
              导入纹谱 JSON 和配图
              <input
                type="file"
                multiple
                accept="application/json,.json,image/png,.png"
                disabled={busy}
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  if (!files.length) return;
                  void select(
                    async () => {
                      try {
                        const { input, attachments } = await readFiles(files);
                        return { input, files: attachments };
                      } catch (error) {
                        throw Error(
                          error instanceof Error &&
                            !(error instanceof SyntaxError)
                            ? error.message
                            : "无法读取纹谱 JSON",
                        );
                      }
                    },
                    color,
                    "custom",
                  );
                }}
              />
            </label>
            {collection?.raster && (
              <p>位图保留原色，配色仅影响底布、装饰线与矢量图层。</p>
            )}
            {busy && <span role="status">正在检查纹谱…</span>}
            {failure && (
              <p className="g-warning" role="alert">
                {failure}
              </p>
            )}
            {collection?.warnings.map((msg) => (
              <p className="g-warning" key={msg}>
                {msg}
              </p>
            ))}
          </div>
          <h2>配色</h2>
          {palettes.map((p, i) => (
            <button
              className="g-palette"
              type="button"
              key={p.name}
              aria-pressed={i === color}
              onClick={() =>
                void select(
                  async () =>
                    collection && {
                      input: collection.origin,
                      files: collection.attachments,
                    },
                  i,
                )
              }
            >
              {p.name}
              <span>
                {[p.base, p.light, p.gold, p.inner].map((c) => (
                  <i key={c} style={{ background: c }} />
                ))}
              </span>
            </button>
          ))}
          <div className="g-material">
            <h2>
              面料 <small>{materials[material].description}</small>
            </h2>
            <div>
              {materialIds.map((id) => (
                <button
                  key={id}
                  type="button"
                  className={id}
                  aria-pressed={material === id}
                  onClick={() => {
                    edit({ material: id });
                    setFlat(false);
                  }}
                >
                  {materials[id].name}
                </button>
              ))}
            </div>
          </div>
          <details className="g-pattern">
            <summary>分区配套与花回</summary>
            <div className="g-mapping">
              {slots
                .filter((k) => mamian || k !== "inner")
                .map((k) => (
                  <label key={k}>
                    <span>{labels[k]}</span>
                    <img
                      alt=""
                      width="28"
                      height="28"
                      src={`data:image/svg+xml,${encodeURIComponent(activeTiles[map[k]].svg)}`}
                    />
                    <select
                      value={map[k]}
                      onChange={(e) =>
                        edit({ map: { ...map, [k]: e.target.value as Slot } })
                      }
                    >
                      {slots.map((v) => (
                        <option key={v} value={v}>
                          {labels[v]}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              <button type="button" onClick={() => edit({ map: matching })}>
                一键配套
              </button>
            </div>
            <Slider
              name="花回宽度"
              min={40}
              max={120}
              step={5}
              value={repeat}
              unit=" mm"
              change={(repeat) => edit({ repeat }, "repeat")}
            />
            {collection && (
              <p className="text-xs">
                花回尺寸 {repeat} × {Number(sheet.repeatHeight.toFixed(2))} mm
              </p>
            )}
          </details>
          <details className="g-size">
            <summary>
              尺寸设置 <small>毫米</small>
            </summary>{" "}
            {style === "pleated" || style === "shawl" ? (
              <dl>
                {Object.entries(styles[style].defaults).map(([key, value]) => (
                  <div key={key}>
                    <dt>
                      {
                        {
                          width: "展开宽度",
                          length: "长度",
                          waist: "腰围",
                          folds: "褶数",
                          border: "边饰宽度",
                        }[key]
                      }
                    </dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            ) : style === "scarf" ? (
              <dl>
                {Object.entries({
                  边长: silk.side,
                  边饰: silk.border,
                  中心直径: silk.center,
                }).map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <>
                <Slider
                  name="每侧褶数"
                  value={params.count}
                  min={5}
                  max={9}
                  change={(v) => adjust("count", v)}
                />
                <Slider
                  name="褶面宽"
                  value={params.p}
                  min={24}
                  max={40}
                  change={(v) => adjust("p", v)}
                />
                <Slider
                  name="褶深"
                  value={params.d}
                  min={12}
                  max={36}
                  change={(v) => adjust("d", v)}
                />
                <Slider
                  name="面料幅宽"
                  value={params.width}
                  min={1200}
                  max={2400}
                  step={50}
                  change={(v) => adjust("width", v)}
                />
                <dl>
                  {Object.entries({
                    推算腰围: params.waist,
                    裙长: params.length,
                    展开用幅: dims.used,
                    膝襕高: params.kneeHeight,
                    底襕高: params.hemHeight,
                  }).map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
                <p role="status" className="g-measure-status">
                  {!issues.length && "✓ 尺寸检查通过"}
                </p>
              </>
            )}
          </details>{" "}
          <details className="g-placement">
            <summary>{mamian ? "褶面与褶里位置" : "底纹位置"}</summary>
            <Slider
              name="旋转"
              value={placement.rotate}
              min={-180}
              max={180}
              step={5}
              unit="°"
              change={(rotate) =>
                edit({ placement: { ...placement, rotate } }, "rotate")
              }
            />
            <Slider
              name="水平偏移"
              value={placement.x}
              min={-80}
              max={80}
              unit=" mm"
              change={(x) => edit({ placement: { ...placement, x } }, "x")}
            />
            <Slider
              name="垂直偏移"
              value={placement.y}
              min={-80}
              max={80}
              unit=" mm"
              change={(y) => edit({ placement: { ...placement, y } }, "y")}
            />
          </details>
          {issues.length > 0 && (
            <p role="alert" className="g-warning">
              {issues.map((d) => `${d.rule} · ${d.message}`).join("，")}
            </p>
          )}{" "}
          {fitted.length > 0 && (
            <button
              type="button"
              onClick={() =>
                edit({
                  params: { ...params, ...Object.fromEntries(fitted) },
                })
              }
            >
              按建议调整带高
            </button>
          )}
        </aside>
        <section
          ref={stage}
          className={`g-stage ${expanded ? "g-expanded" : ""} ${!two && pleats ? "g-folds" : ""}`}
        >
          <div ref={frameRef} className="g-frame" aria-hidden="true" />
          <div className="g-bar">
            <button
              type="button"
              aria-pressed={!two}
              disabled={failed}
              onClick={() => setFlat(false)}
            >
              3D 预览
            </button>
            <button
              type="button"
              aria-pressed={two}
              onClick={() => {
                setFlat(true);
                setPlay(false);
              }}
            >
              2D 排布
            </button>
            <button
              type="button"
              onClick={() => {
                if (document.fullscreenElement) void document.exitFullscreen();
                else if (expanded) setExpanded(false);
                else if (stage.current?.requestFullscreen)
                  void stage.current
                    .requestFullscreen()
                    .catch(() => setExpanded(true));
                else setExpanded(!expanded);
              }}
            >
              {expanded ? "退出全屏" : "全屏"}
            </button>
          </div>
          {error && <p role="alert">纹样加载失败，请重置参数。</p>}
          {exportError && <p role="alert">导出失败，请重试。</p>}
          {failed && <p>此设备无法启动 WebGL 2，已切换为平面排布。</p>}
          {two ? (
            cloth && (
              <Sheet
                cloth={cloth}
                params={params}
                style={style}
                guides={guides}
              />
            )
          ) : (
            <canvas
              className={move && zoom > 100 ? "g-model g-pan" : "g-model"}
              aria-label={`${styles[style].name}模型，点选布面换纹，拖动旋转`}
              ref={ref}
              onDoubleClick={() => {
                setPicked(undefined);
                camera(initialAngle[style]);
              }}
              onPointerDown={(e) => {
                if (!e.isPrimary || e.button !== 0) return;
                drag.current = {
                  x: e.clientX,
                  y: e.clientY,
                  moved: false,
                  id: e.pointerId,
                };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerUp={(e) => {
                const start = drag.current;
                if (!start || start.id !== e.pointerId) return;
                drag.current = null;
                if (
                  start.moved ||
                  Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5 ||
                  (zoom > 100 && (move || e.shiftKey))
                )
                  return;
                const hit = scene.current?.pick(e.clientX, e.clientY);
                const slot = hit && regionAt(params, style, hit.x, hit.y);
                if (!slot) return;
                setPlay(false);
                setSwing(false);
                const rect = e.currentTarget.getBoundingClientRect();
                const top = e.clientY - rect.top;
                setPicked({
                  slot,
                  left: e.clientX - rect.left,
                  top,
                  above: top > rect.height / 2,
                });
              }}
              onLostPointerCapture={(e) => {
                if (drag.current?.id === e.pointerId) drag.current = null;
              }}
              onPointerMove={(e) => {
                const old = drag.current;
                if (!old || old.id !== e.pointerId) return;
                if (
                  !old.moved &&
                  Math.hypot(e.clientX - old.x, e.clientY - old.y) <= 5
                )
                  return;
                drag.current = {
                  x: e.clientX,
                  y: e.clientY,
                  moved: true,
                  id: old.id,
                };
                const frame = frameRef.current;
                if (zoom > 100 && frame && (e.shiftKey || move)) {
                  const clamp = (v: number) =>
                    Math.min(limit, Math.max(-limit, v));
                  setOffset({
                    x: clamp(
                      pan.x + (2 * (e.clientX - old.x)) / frame.clientWidth,
                    ),
                    y: clamp(
                      pan.y + (2 * (e.clientY - old.y)) / frame.clientHeight,
                    ),
                  });
                  return;
                }
                setAngle((v) => v + (e.clientX - old.x) * 0.012);
                setTilt((v) =>
                  Math.min(
                    1.52,
                    Math.max(-0.7, v + (e.clientY - old.y) * 0.008),
                  ),
                );
              }}
            />
          )}
          {!two && picked && (
            <>
              <i
                className="g-pin"
                aria-hidden="true"
                style={{ left: picked.left, top: picked.top }}
              />
              <div
                className="g-picker"
                ref={picker}
                style={{
                  left: `clamp(var(--left), ${picked.left - 121}px, 100% - var(--right) - 242px)`,
                  ...(picked.above
                    ? { bottom: `calc(100% - ${picked.top}px + 16px)` }
                    : { top: picked.top + 16 }),
                }}
              >
                <div>
                  替换{labels[picked.slot]}区纹样
                  <button
                    type="button"
                    aria-label="关闭分区选纹"
                    onClick={() => setPicked(undefined)}
                  >
                    ×
                  </button>
                </div>
                {slots.map((slot) => (
                  <button
                    type="button"
                    key={slot}
                    aria-pressed={map[picked.slot] === slot}
                    onClick={() => {
                      if (slot !== map[picked.slot])
                        edit({ map: { ...map, [picked.slot]: slot } });
                      setPicked(undefined);
                    }}
                  >
                    <img
                      alt=""
                      width="40"
                      height="40"
                      src={`data:image/svg+xml,${encodeURIComponent(activeTiles[slot].svg)}`}
                    />
                    {labels[slot]}
                  </button>
                ))}
              </div>
            </>
          )}
          {!two && (
            <div className="g-camera">
              {zoom > 100 && (
                <button
                  type="button"
                  aria-pressed={move}
                  onClick={() => setMove(!move)}
                >
                  平移
                </button>
              )}
              <button
                type="button"
                aria-label="缩小"
                onClick={() => setZoom((v) => Math.max(60, v - 10))}
              >
                −
              </button>
              <button
                type="button"
                aria-label="恢复原始大小"
                onClick={centerView}
              >
                {zoom}%
              </button>
              <button
                type="button"
                aria-label="放大"
                onClick={() => setZoom((v) => Math.min(260, v + 10))}
              >
                ＋
              </button>
            </div>
          )}
          <div className="g-controls">
            {two ? (
              mamian && (
                <label>
                  <input
                    type="checkbox"
                    checked={guides}
                    onChange={(e) => setGuides(e.target.checked)}
                  />{" "}
                  折线标注
                </label>
              )
            ) : (
              <>
                <button type="button" onClick={() => camera(0)}>
                  正面
                </button>
                <button type="button" onClick={() => camera(-Math.PI / 2)}>
                  侧面
                </button>
                <button type="button" onClick={() => camera(Math.PI)}>
                  背面
                </button>
                <button
                  type="button"
                  onClick={() => {
                    camera(0);
                    setTilt(1.5);
                  }}
                >
                  俯视
                </button>
                <button
                  type="button"
                  onClick={() => camera(initialAngle[style])}
                >
                  复位
                </button>
              </>
            )}
          </div>
          {!two && pleats && (
            <div className="g-motion">
              <Slider
                name={mamian ? "褶间藏纹 · 开合度" : "裙摆展开"}
                min={0}
                max={100}
                value={open}
                unit="%"
                change={(v) => {
                  setPlay(false);
                  setOpen(v);
                }}
              />
              <button
                type="button"
                aria-pressed={swing}
                onClick={() => setSwing(!swing)}
              >
                {swing ? "停止摆动" : "摆动"}
              </button>
              <button
                type="button"
                onClick={() => setPlay(play === false ? open : false)}
              >
                {play !== false ? "暂停" : "演示开合"}
              </button>
            </div>
          )}
          {two && cloth && (
            <div className="g-export">
              <span>导出示意图</span>
              {(["png", "svg"] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  disabled={busy || !cloth || issues.length > 0}
                  onClick={() => {
                    setExportError(false);
                    exportSheet(
                      cloth,
                      repeat,
                      style,
                      fmt,
                      sheet.content,
                      sheet.repeatHeight,
                    ).catch(() => setExportError(true));
                  }}
                >
                  {fmt === "svg"
                    ? collection?.raster
                      ? "SVG（含位图）"
                      : "矢量 SVG"
                    : "PNG"}
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
      <footer>
        数字样衣 · {two ? "平面示意" : "拖动样衣旋转视角"} · 不代表实物打褶效果
        <details>
          <summary>开发信息</summary>
          <code>{designId}</code> · C · @llllllgc · docs/tasks/C-garment-card.md
        </details>
      </footer>
    </div>
  );
}
export default [
  {
    path: "/garment/:designId",
    Component: StudioRoute,
    nav: { label: "着纹", order: 40, href: "/garment/demo" },
  },
] satisfies FeatureRoute[];
