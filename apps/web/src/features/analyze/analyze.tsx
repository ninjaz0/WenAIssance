// 解纹页：上传或拍照 → 框选 → 解纹 → 切换候选 → 点选母题 → 生成纹谱进工作台。

import type { Analysis, Source } from "@wenaissance/contracts";
import { Button, Panel } from "@wenaissance/ui";
import {
  type ChangeEvent,
  type FormEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router";
import { accessCodeProblem, useAccessCode } from "../../app/access-code";
import { createDesign, setRecognition } from "../../app/design-store";
import {
  ApiError,
  analyze,
  type Curated,
  choose,
  getSampleImage,
  type Identification,
  isAbort,
  type PickedMotif,
  pickMotif,
  prepare,
  recognize,
} from "./api";
import { Frame, type FrameMode, initialRoi } from "./frame";
import { FriezeInfo } from "./frieze";
import { type Roi, roiProblem, type Size } from "./geometry";
import { ImageEdit } from "./image-edit";
import { Knowledge } from "./knowledge";
import { withMotifs } from "./motifs";
import { MotifPicker } from "./picker";
import { Restore } from "./restore";
import { Result } from "./result";
import { Samples } from "./samples";
import { recognitionStep } from "./steps";
import { correctionStep } from "./symmetry";
import { Xray } from "./xray";

const MODES: [FrameMode, string][] = [
  ["full", "整图"],
  ["rect", "矩形"],
  ["quad", "四点"],
];

type Job =
  | { kind: "analyze" }
  | { kind: "recognize" }
  | { kind: "choose"; index: number; id: string }
  | { kind: "motif"; id: string; x: number; y: number };
type Selection = { mode: FrameMode; roi: Roi | null };
type Outcome = {
  analysis: Analysis;
  selection: Selection;
  motifs: PickedMotif[];
  /** 人工纠正的对称群，null 为沿用算法推测。换候选或重新解纹后清空。 */
  symmetryFix: string | null;
};

const message = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

export default function AnalyzePage() {
  const navigate = useNavigate();
  const [image, setImage] = useState<{
    blob: Blob;
    url: string;
    source?: Source;
  } | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [selection, setSelection] = useState<Selection>({
    mode: "full",
    roi: null,
  });
  const { mode, roi } = selection;
  const [result, setResult] = useState<Outcome | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [identification, setIdentification] = useState<Identification | null>(
    null,
  );
  const [active, setActive] = useState<Job["kind"] | null>(null);
  const busy = active !== null;
  const [error, setError] = useState("");
  const { code, setCode, rejectCode } = useAccessCode();
  const [pending, setPending] = useState<Job | null>(null);

  // 图片版本：每次选图、读图失败、离开页面都加一，旧的准备和请求一律作废。
  const epoch = useRef(0);
  // 同步阻止重复提交。只有当前控制器对应的请求能写回结果。
  const controller = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      if (image) URL.revokeObjectURL(image.url);
    },
    [image],
  );

  useEffect(
    () => () => {
      epoch.current++;
      controller.current?.abort();
    },
    [],
  );

  /** 丢掉当前图片和与它相关的一切：进行中的请求、等访问码的请求、结果和框选。 */
  function reset() {
    epoch.current++;
    controller.current?.abort();
    controller.current = null;
    setActive(null);
    setIdentification(null);
    setPending(null);
    setResult(null);
    setError("");
    setImage(null);
    setSize(null);
    setSelection({ mode: "full", roi: null });
    return epoch.current;
  }

  async function chooseSample(sample: Curated) {
    const mine = reset();
    const request = new AbortController();
    controller.current = request;
    setPreparing(true);
    try {
      // 精选图已按原图像素标注框选。重编码会令页面无法命中服务端预热的缓存。
      const blob = await getSampleImage(sample, request.signal);
      if (mine !== epoch.current) return;
      setImage({ blob, url: URL.createObjectURL(blob), source: sample.source });
      setSelection({ mode: sample.roi.type, roi: sample.roi });
    } catch (err) {
      if (mine === epoch.current) setError(message(err));
    } finally {
      if (mine === epoch.current) {
        controller.current = null;
        setPreparing(false);
      }
    }
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    const mine = reset();
    setPreparing(true);
    let blob: Blob;
    try {
      blob = await prepare(file);
    } catch (err) {
      if (mine !== epoch.current) return;
      setPreparing(false);
      setError(message(err));
      return;
    }
    if (mine !== epoch.current) return;
    setPreparing(false);
    setImage({ blob, url: URL.createObjectURL(blob) });
  }

  function unreadable(url: string) {
    if (image?.url !== url) return;
    reset();
    setError("这张图片无法读取，请换一张");
  }

  function changeSelection(next: Selection) {
    if (controller.current) return;
    setSelection(next);
    setIdentification(null);
    setPending(null);
    setError("");
  }

  function stopWaiting() {
    if (active !== "recognize") return;
    controller.current?.abort();
    controller.current = null;
    setActive(null);
  }

  // 框选每次修改都会换一个对象，连改回原位置也不能误用此前的候选。
  const stale = result !== null && result.selection !== selection;

  async function run(job: Job, accessCode = code.trim()) {
    if (!image || controller.current) return;
    const invalid = accessCodeProblem(accessCode);
    if (invalid) {
      rejectCode(accessCode);
      setPending(job);
      setError(invalid);
      return;
    }
    const box = mode === "full" ? null : roi;
    if (job.kind !== "choose" && box) {
      const problem = roiProblem(box);
      if (problem) return setError(problem);
    }
    if (
      (job.kind === "choose" || job.kind === "motif") &&
      (!result || stale || !job.id || result.analysis.id !== job.id)
    )
      return setError(
        job.kind === "choose"
          ? "解纹结果已过期，请重新解纹后再切换候选"
          : "解纹结果已过期，请重新解纹后再点选母题",
      );
    const request = new AbortController();
    controller.current = request;
    setActive(job.kind);
    setError("");
    setPending(null);
    try {
      if (job.kind === "recognize") {
        setIdentification(null);
        const next = await recognize(
          image.blob,
          box,
          accessCode,
          request.signal,
          image.source,
        );
        if (!request.signal.aborted) setIdentification(next);
        return;
      }
      if (job.kind === "motif") {
        const motif = await pickMotif(
          job.id,
          job.x,
          job.y,
          accessCode,
          request.signal,
        );
        if (!request.signal.aborted)
          setResult((prev) =>
            prev && prev.analysis.id === job.id
              ? { ...prev, motifs: [...prev.motifs, motif] }
              : prev,
          );
        return;
      }
      const next =
        job.kind === "analyze"
          ? await analyze(
              image.blob,
              box,
              accessCode,
              request.signal,
              image.source,
            )
          : await choose(job.id, job.index, accessCode, request.signal);
      if (!request.signal.aborted)
        setResult({ analysis: next, selection, motifs: [], symmetryFix: null });
    } catch (err) {
      if (request.signal.aborted || isAbort(err)) return;
      if (
        err instanceof ApiError &&
        (err.status === 401 || err.status === 403)
      ) {
        rejectCode(accessCode);
        setPending(job);
        setError(
          accessCode
            ? "访问码不对，请重新输入"
            : "服务需要访问码，请输入后继续",
        );
      } else if (
        job.kind === "recognize" &&
        err instanceof ApiError &&
        (err.status >= 500 || err.status === 429)
      ) {
        const reason =
          err.code === "llm_not_configured"
            ? "当前未启用实时识纹。可从“试用精选图”选择图片，保留推荐选区后再识纹。"
            : `${message(err)}。可稍后重试。`;
        setError(`${reason} 仍可直接解纹、生成纹谱。`);
      } else setError(message(err));
    } finally {
      if (controller.current === request && !request.signal.aborted) {
        controller.current = null;
        setActive(null);
      }
    }
  }

  function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // 提交即消费 pending，表单随之收起；只有这次请求再要访问码时才重新打开。
    if (!pending || controller.current) return;
    const value = String(
      new FormData(event.currentTarget).get("code") ?? "",
    ).trim();
    if (!value) {
      setError("请输入访问码后继续");
      return;
    }
    setCode(value);
    setPending(null);
    void run(pending, value);
  }

  function generate() {
    if (!result || stale || controller.current) return;
    const { analysis, motifs, symmetryFix } = result;
    try {
      let main = analysis.wenpu_draft;
      try {
        main = withMotifs(main, motifs).wenpu;
      } catch {
        // 母题放不进草稿时保留整块位图的草稿，流程不中断
      }
      const fix = correctionStep(analysis, symmetryFix);
      const steps = [
        ...(identification ? [recognitionStep(identification.result)] : []),
        ...(fix ? [fix] : []),
      ];
      const design = createDesign({
        main,
        source: {
          image: null,
          analysis: { ...analysis, motifs },
          refs: main.sources,
        },
        steps,
      });
      if (identification)
        setRecognition(design.id, {
          ...identification.result,
          image: { id: analysis.image.id },
        });
      navigate(`/workbench/${design.id}`);
    } catch (err) {
      setError(`生成纹谱失败：${message(err)}`);
    }
  }

  const analysis = result?.analysis ?? null;
  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    // 清空后同一个文件也能再选一次
    event.currentTarget.value = "";
    void pick(file);
  };

  return (
    <div className="az-page">
      <header className="az-head">
        <h1>识纹与解纹</h1>
        <p>
          上传或拍一张纹样照片，框出重复的部分，找出循环单元和配色，再生成纹谱进工作台修改。
        </p>
      </header>

      <Panel compact className="az-input">
        <div className="az-pickers">
          <label className="ui-button" data-variant="primary">
            选择图片
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              aria-label="选择图片"
              onChange={onFile}
            />
          </label>
          <label className="ui-button" data-variant="outline">
            拍照
            <input
              type="file"
              accept="image/*"
              capture="environment"
              aria-label="拍照"
              onChange={onFile}
            />
          </label>
        </div>

        <p className="az-hint">
          识纹和解纹会上传整张处理后的图片。解纹会缓存工作图和提取的图案，知道文件地址的人可以查看。请先裁掉隐私信息。
        </p>
        <Samples onSelect={chooseSample} />
        {image && (
          <>
            {image.source && (
              <p className="az-hint">
                已载入推荐选区 ·{" "}
                <a href={image.source.url} target="_blank" rel="noreferrer">
                  {image.source.title}
                </a>{" "}
                · Met CC0
              </p>
            )}
            <fieldset className="az-modes" disabled={busy || !size}>
              <legend>框选方式</legend>
              {MODES.map(([value, label]) => (
                <Button
                  key={value}
                  variant={mode === value ? "primary" : "outline"}
                  aria-pressed={mode === value}
                  onClick={() => {
                    if (value !== mode)
                      changeSelection({
                        mode: value,
                        roi: initialRoi(value, size),
                      });
                  }}
                >
                  {label}
                </Button>
              ))}
            </fieldset>
            <p className="az-hint">
              {mode === "full" &&
                "整张图参与解纹。背景杂乱时改用矩形或四点框选。"}
              {mode === "rect" && "在图上拖出矩形，只保留纹样部分。"}
              {mode === "quad" &&
                "拖动四个角点贴住纹样的四角，斜拍的照片会被拉正。"}
            </p>
            <Frame
              key={image.url}
              src={image.url}
              size={size}
              mode={mode}
              roi={roi}
              disabled={busy}
              onSize={setSize}
              onChange={(next) => changeSelection({ mode, roi: next })}
              onError={() => unreadable(image.url)}
            />
            <Button
              variant="primary"
              className="az-go"
              disabled={busy || !size}
              onClick={() => void run({ kind: "analyze" })}
            >
              {analysis ? "重新解纹" : "开始解纹"}
            </Button>
            <div className="az-actions">
              <Button
                disabled={busy || !size}
                aria-describedby="az-recognition-notice"
                onClick={() => void run({ kind: "recognize" })}
              >
                {identification ? "重新识纹" : "开始识纹"}
              </Button>
              {active === "recognize" && (
                <Button variant="outline" onClick={stopWaiting}>
                  停止等待
                </Button>
              )}
              <span id="az-recognition-notice">
                识纹时，服务器可能将{mode === "full" ? "整张图片" : "框选区域"}
                发送给第三方模型。请避开人脸和隐私信息。只做解纹不会调用模型。
              </span>
            </div>
          </>
        )}
      </Panel>

      {(preparing || busy) && (
        <p role="status">
          {preparing
            ? "正在读取图片…"
            : active === "recognize"
              ? "正在识纹，请稍候…"
              : active === "motif"
                ? "正在抠取母题…"
                : "正在解纹，请稍候…"}
        </p>
      )}
      {error && (
        <p role="alert" className="az-error">
          {error}
        </p>
      )}
      {pending && (
        <form className="az-code" onSubmit={submitCode}>
          <fieldset disabled={busy}>
            <label>
              访问码{" "}
              <input name="code" type="password" autoComplete="off" required />
            </label>
            <Button type="submit" variant="primary">
              继续
            </Button>
          </fieldset>
        </form>
      )}

      {identification && <Knowledge {...identification} />}
      {analysis && (
        <>
          {!stale && <FriezeInfo analysis={analysis} />}
          {!stale && (
            <Xray
              key={`${analysis.id}-${analysis.chosen}`}
              analysis={analysis}
            />
          )}
          <Result
            analysis={analysis}
            busy={busy || stale}
            onChoose={(index) =>
              void run({ kind: "choose", index, id: analysis.id })
            }
            correction={stale ? null : (result?.symmetryFix ?? null)}
            onCorrect={
              stale
                ? undefined
                : (group) =>
                    setResult((prev) =>
                      prev ? { ...prev, symmetryFix: group } : prev,
                    )
            }
          />
          {!stale && result && (
            <MotifPicker
              analysis={analysis}
              motifs={result.motifs}
              busy={busy}
              onPick={(x, y) =>
                void run({ kind: "motif", id: analysis.id, x, y })
              }
              onRemove={(id) =>
                setResult((prev) =>
                  prev
                    ? {
                        ...prev,
                        motifs: prev.motifs.filter((m) => m.id !== id),
                      }
                    : prev,
                )
              }
            />
          )}
          {!stale && analysis.composition === "wallpaper" && analysis.cell && (
            <Restore
              key={`restore-${analysis.id}-${analysis.chosen}`}
              analysis={analysis}
              busy={busy}
              code={code}
              onCode={setCode}
            />
          )}
          <div className="az-actions">
            <Button
              variant="primary"
              disabled={busy || stale}
              onClick={generate}
            >
              生成纹谱
            </Button>
            <span>
              {stale
                ? "框选已改动，当前显示的是上一次框选的结果。请重新解纹后再切换候选或生成纹谱。"
                : result?.motifs.length
                  ? `用当前候选生成纹谱草稿，已点选的 ${result.motifs.length} 个母题单独成层，进入创纹工作台继续修改。`
                  : "用当前候选生成纹谱草稿，进入创纹工作台继续修改。"}
            </span>
          </div>
          {!stale && (
            <ImageEdit
              key={`edit-${analysis.id}-${analysis.chosen}`}
              analysis={analysis}
              code={code}
              busy={busy}
            />
          )}
        </>
      )}
    </div>
  );
}
