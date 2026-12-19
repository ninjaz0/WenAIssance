import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import type { Collection } from "../../../../../packages/garment/src/collection";
import { type Slot, slots } from "../../../../../packages/garment/src/derive";
import { checkBands } from "../../../../../packages/garment/src/fit";
import {
  type Attachments,
  readFiles,
} from "../../../../../packages/garment/src/images";
import {
  aligned,
  bands,
  matching,
} from "../../../../../packages/garment/src/layout";
import {
  checkSkirt,
  dimensions,
  type Skirt,
  silk,
  skirt,
  strips,
} from "../../../../../packages/garment/src/pleat";
import type { Sample } from "../../../../../packages/garment/src/sample";
import { canEditSlot, workbenchUrl } from "../../app/design-links";
import { useDesign } from "../../app/design-store";
import type { FeatureRoute } from "../../app/shell";
import { DesignCard } from "../card/design-card";
import { Share } from "../card/share";
import {
  type LocalSample,
  readSample,
  saveSample,
  startSample,
} from "./design";
import { reapplyUrl } from "./sample-source";
import { examples, loadedEngine, makeCollection } from "./engine";
import { exportSheet } from "./export";
import { palettes, samples, useFabric } from "./fabric";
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
  scarf,
  guides,
}: {
  cloth: HTMLCanvasElement;
  params: Skirt;
  scarf: boolean;
  guides: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(cloth, 0, 0);
    if (guides && !scarf) {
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
  }, [params, cloth, scarf, guides]);
  return (
    <figure className="g-sheet">
      <canvas ref={ref} width={cloth.width} height={cloth.height} />
      <figcaption>
        {cloth.width / 2} × {cloth.height / 2} mm　
        {scarf ? "中心 · 地 · 边饰 · 角隅" : "裙门 · 侧褶 · 后裙门 · 侧褶"}
      </figcaption>
    </figure>
  );
}
const initial = {
  collection: undefined as Collection | undefined,
  workbench: undefined as LocalSample["workbench"],
  params: skirt,
  scarf: false,
  color: 0,
  repeat: 80,
  map: matching,
  placement: aligned,
};
function Entry() {
  const { designId = "demo" } = useParams();
  const [query] = useSearchParams();
  const design = useDesign(designId);
  const slot = query.get("slot") || "main";
  const fresh = query.get("from") === "workbench";
  const reapply = !fresh && design && reapplyUrl(design);
  const [result, set] = useState<{
    key: string;
    value: LocalSample | string;
  }>();
  const key = JSON.stringify([designId, slot, fresh]);
  useEffect(() => {
    if (!design || designId === "demo" || reapply) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      if (!design) throw Error("找不到设计");
      if (fresh || !design.outfit) return startSample(design, slot, signal);
      const saved = await readSample(design);
      if (!saved.ok) throw Error(saved.reason);
      return saved.sample;
    }
    load().then(
      (value) => {
        if (!signal.aborted) set({ key, value });
      },
      (error) => {
        if (!signal.aborted)
          set({
            key,
            value: error instanceof Error ? error.message : "无法读取设计",
          });
      },
    );
    return () => controller.abort();
  }, [design, designId, slot, key, fresh, reapply]);
  if (designId === "demo") return <Studio key="demo" designId={designId} />;
  if (!design)
    return (
      <section>
        <h1>着纹</h1>
        <p role="alert">
          未找到本机设计 <code>{designId}</code>，请在保存作品的浏览器中打开。
        </p>
        <Link to="/garment/demo">查看示例</Link>
        <details>
          <summary>开发信息</summary>docs/tasks/C-garment-card.md
        </details>
      </section>
    );
  if (reapply)
    return (
      <p role="alert">
        上次保存的试样与工作台原稿不一致。
        <Link to={reapply}>用当前纹谱重新着纹</Link>
      </p>
    );
  if (result?.key !== key) return <p role="status">正在载入工作台设计…</p>;
  if (typeof result.value === "string")
    return (
      <p role="alert">
        {result.value}{" "}
        <Link
          to={workbenchUrl(
            designId,
            canEditSlot(slot) && Object.hasOwn(design.wenpus, slot)
              ? slot
              : "main",
          )}
        >
          返回工作台
        </Link>
      </p>
    );
  return <Studio key={key} designId={designId} saved={result.value} />;
}
function Studio({
  designId,
  saved,
}: {
  designId: string;
  saved?: LocalSample;
}) {
  const navigate = useNavigate();
  const seed = saved
    ? {
        ...initial,
        collection: saved.collection,
        workbench: saved.workbench,
        params: saved.params,
        color: saved.color,
        scarf: saved.scarf,
        repeat: saved.repeat,
        map: saved.mapping ?? matching,
        placement: saved.placement ?? aligned,
      }
    : initial;
  const dialog = useRef<HTMLDialogElement>(null);
  const [card, setCard] = useState<Sample>();
  const [history, setHistory] = useState([seed]);
  const current = history[history.length - 1];
  const { params, scarf, color, repeat, map, placement, collection } = current;
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const activeTiles = collection?.tiles ?? samples[color];
  // 先分配请求序号再读取，重置或新的选择会让进行中的读取失效。
  async function select(
    load: () => Promise<{ input: unknown; files?: Attachments } | undefined>,
    nextColor: number,
    resetSize = false,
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
        ...(resetSize
          ? {
              map: matching,
              workbench: undefined,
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
  const stage = useRef<HTMLElement>(null);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const update = () =>
      setExpanded(document.fullscreenElement === stage.current);
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    document.addEventListener("keydown", close);
    document.addEventListener("fullscreenchange", update);
    return () => {
      document.removeEventListener("keydown", close);
      document.removeEventListener("fullscreenchange", update);
    };
  }, []);

  const [flat, setFlat] = useState(false);
  const [guides, setGuides] = useState(true);
  const [open, setOpen] = useState(saved?.open ?? 74);
  const [play, setPlay] = useState<number | false>(false);
  const [angle, setAngle] = useState(-0.48);
  const [zoom, setZoom] = useState(100);
  const [tilt, setTilt] = useState(0.18);
  const { sheet, cloth, error } = useFabric(
    params,
    scarf,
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
  const ref = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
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
      setZoom((n) => Math.max(60, Math.min(180, n - Math.sign(e.deltaY) * 5)));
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
            bands(params, scarf),
          )
        : [],
    [collection, map.border, params, scarf],
  );
  const issues = [...(scarf ? [] : checkSkirt(params)), ...bandIssues];
  const fitted = bandIssues.flatMap(({ band, fit }) =>
    band.param && fit !== undefined ? [[band.param, fit] as const] : [],
  );

  useEffect(() => {
    if (!ref.current || !cloth || two) return;
    try {
      scene.current = preview(ref.current, cloth);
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
      scarf,
      phase.current,
    );
  });
  useEffect(() => {
    if (two || !ref.current) return;
    const observer = new ResizeObserver(() => redraw());
    observer.observe(ref.current);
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
        scarf,
        phase.current,
      );
  }, [cloth, two, params, angle, open, zoom, tilt, scarf]);
  useEffect(() => {
    if (!swing || scarf || two) {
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
  }, [two, swing, scarf]);
  useEffect(() => {
    if (play === false || two) return;
    let frame = 0;
    const start = performance.now(),
      phase = Math.acos(1 - play / 50);
    const tick = (time: number) => {
      setOpen(Math.round(50 - 50 * Math.cos(phase + (time - start) * 0.0013)));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [play, two]);
  function camera(a: number) {
    setAngle(a);
    setTilt(0.18);
    setZoom(100);
  }
  function reset() {
    request.current++;
    setBusy(false);
    setFailure("");
    edit({ ...seed, scarf });
    setSwing(false);
    setPlay(false);
    setOpen(74);
    camera(-0.48);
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
        <span>AI 辅助设计 · 示意纹样</span>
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
            const sample = {
              workbench: current.workbench,
              params,
              scarf,
              open,
              color,
              repeat,
              placement,
              collection,
              mapping: map,
            };
            if (saved) {
              try {
                saveSample(designId, sample);
                navigate(`/card/${designId}`, { replace: true });
              } catch (e) {
                setFailure(e instanceof Error ? e.message : "保存失败");
              }
              return;
            }
            setCard(sample);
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
        {card && <DesignCard {...card} />}
        {card && <Share sample={card} />}
      </dialog>
      {designId !== "demo" && (
        <p role="status">
          生成设计卡时将保存当前试样。
          <Link to={workbenchUrl(designId, saved?.workbench?.slot)}>
            返回工作台
          </Link>
        </p>
      )}
      <div
        className="g-work"
        onPointerDownCapture={() => {
          lastGesture.current = null;
        }}
        onKeyDownCapture={() => {
          lastGesture.current = null;
        }}
      >
        <aside>
          <h2>服装模板</h2>
          <div className="g-options">
            {["马面裙", "方巾"].map((name, i) => (
              <button
                key={name}
                type="button"
                aria-pressed={scarf === !!i}
                onClick={() => {
                  edit({ scarf: !!i });
                  setSwing(false);
                  camera(i === 1 ? -0.2 : -0.48);
                  setPlay(false);
                  setFlat(false);
                }}
              >
                <svg
                  viewBox="0 0 60 58"
                  width="54"
                  fill="none"
                  stroke="currentColor"
                  aria-hidden="true"
                >
                  {i === 0 ? (
                    <path d="M20 5H40L51 50Q30 56 9 50Z M19 10H41 M12 40Q30 45 48 40 M11 45Q30 51 49 45 M24 10L21 52M36 10L39 52 M22 10L15 51M38 10L45 51" />
                  ) : (
                    <path d="M8 7H52V51H8Z M13 12H47V46H13Z M30 16L43 29L30 42L17 29Z M30 21L38 29L30 37L22 29Z" />
                  )}
                </svg>
                {name}
              </button>
            ))}
          </div>
          <div className="g-source">
            <label>
              纹谱来源
              <select
                aria-label="纹谱来源"
                value={
                  collection && Object.hasOwn(examples, collection.origin.name)
                    ? collection.origin.name
                    : collection
                      ? "custom"
                      : ""
                }
                disabled={busy}
                onChange={(e) => {
                  const key = e.target.value as keyof typeof examples;
                  void select(
                    async () => {
                      if (!key) return;
                      const example = await examples[key]().catch(() => {
                        throw Error("无法载入示例");
                      });
                      return {
                        input: example.default,
                        files:
                          "attachments" in example
                            ? example.attachments
                            : undefined,
                      };
                    },
                    color,
                    true,
                  );
                }}
              >
                <option value="">回纹与团花</option>
                {Object.keys(examples).map((name) => (
                  <option key={name}>{name}</option>
                ))}
                {collection &&
                  !Object.hasOwn(examples, collection.origin.name) && (
                    <option value="custom">{collection.origin.name}</option>
                  )}
              </select>
            </label>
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
                    true,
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
          <h2>分区配套</h2>
          <div className="g-mapping">
            {slots
              .filter((k) => !scarf || k !== "inner")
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
        </aside>
        <section
          ref={stage}
          className={expanded ? "g-stage g-expanded" : "g-stage"}
        >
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
                scarf={scarf}
                guides={guides}
              />
            )
          ) : (
            <canvas
              className="g-model"
              aria-label={
                scarf ? "方巾模型，拖动可旋转" : "马面裙模型，拖动可旋转"
              }
              ref={ref}
              onPointerDown={(e) => {
                drag.current = { x: e.clientX, y: e.clientY };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onLostPointerCapture={() => {
                drag.current = null;
              }}
              onPointerMove={(e) => {
                const old = drag.current;
                if (!old) return;
                setAngle((v) => v + (e.clientX - old.x) * 0.012);
                setTilt((v) =>
                  Math.min(
                    1.52,
                    Math.max(-0.7, v + (e.clientY - old.y) * 0.008),
                  ),
                );
                drag.current = { x: e.clientX, y: e.clientY };
              }}
            />
          )}
          <div className="g-controls">
            {two ? (
              !scarf && (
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
                <button type="button" onClick={() => camera(-0.48)}>
                  复位
                </button>
              </>
            )}
          </div>
          {!two && !scarf && (
            <div className="g-motion">
              <Slider
                name="褶间藏纹 · 开合度"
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
                      scarf,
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
        <aside>
          <h2>
            尺寸 <small>毫米</small>
          </h2>
          {scarf ? (
            <>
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
              {issues.length > 0 && (
                <p role="status" className="g-warning">
                  {issues.map((d) => `${d.rule} · ${d.message}`).join("，")}
                </p>
              )}
            </>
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
              <p role="status" className={issues.length ? "g-warning" : ""}>
                {issues.length
                  ? issues.map((d) => `${d.rule} · ${d.message}`).join("，")
                  : "✓ 尺寸检查通过"}
              </p>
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
              {!two && (
                <Slider
                  name="视图缩放"
                  min={60}
                  max={180}
                  step={5}
                  unit="%"
                  value={zoom}
                  change={setZoom}
                />
              )}
            </>
          )}
          <details className="g-placement">
            <summary>{scarf ? "底纹位置" : "褶面与褶里位置"}</summary>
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
        </aside>
      </div>
      <footer>
        数字样衣 · {two ? "平面示意" : "拖动样衣旋转视角"}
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
    Component: Entry,
    nav: { label: "着纹", order: 40, href: "/garment/demo" },
  },
] satisfies FeatureRoute[];
