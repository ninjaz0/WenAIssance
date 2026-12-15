// 解纹页：上传或拍照 → 框选 → 解纹 → 切换候选 → 生成纹谱进工作台。

import type { Analysis } from "@wenaissance/contracts";
import { Button, Panel } from "@wenaissance/ui";
import { type FormEvent, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { createDesign } from "../../app/design-store";
import { ApiError, analyze, choose, prepare } from "./api";
import { Frame, type FrameMode, initialRoi } from "./frame";
import { type Roi, roiProblem, type Size } from "./geometry";
import { Result } from "./result";

const MODES: [FrameMode, string][] = [
  ["full", "整图"],
  ["rect", "矩形"],
  ["quad", "四点"],
];

type Pending = { kind: "analyze" } | { kind: "choose"; index: number };

export default function AnalyzePage() {
  const navigate = useNavigate();
  const [image, setImage] = useState<{ blob: Blob; url: string } | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [mode, setMode] = useState<FrameMode>("full");
  const [roi, setRoi] = useState<Roi | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);

  useEffect(
    () => () => {
      if (image) URL.revokeObjectURL(image.url);
    },
    [image],
  );

  async function pick(file: File | undefined) {
    if (!file) return;
    setError("");
    setBusy(true);
    const blob = await prepare(file);
    setBusy(false);
    setImage({ blob, url: URL.createObjectURL(blob) });
    setSize(null);
    setMode("full");
    setRoi(null);
    setAnalysis(null);
  }

  function switchMode(next: FrameMode) {
    setMode(next);
    setRoi(initialRoi(next, size));
  }

  async function run(job: Pending, accessCode = code) {
    if (!image) return;
    const frame = mode === "full" ? null : roi;
    if (job.kind === "analyze" && frame) {
      const problem = roiProblem(frame);
      if (problem) return setError(problem);
    }
    setError("");
    setBusy(true);
    try {
      const next =
        job.kind === "analyze"
          ? await analyze(image.blob, frame, accessCode)
          : await choose(analysis?.id ?? "", job.index, accessCode);
      setAnalysis(next);
      setPending(null);
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.status === 401 || err.status === 403)
      ) {
        setPending(job);
        setError(
          accessCode
            ? "访问码不对，请重新输入"
            : "服务需要访问码，请输入后继续",
        );
      } else setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(
      new FormData(event.currentTarget).get("code") ?? "",
    ).trim();
    setCode(value);
    if (pending) void run(pending, value);
  }

  function generate() {
    if (!analysis) return;
    try {
      const main = analysis.wenpu_draft;
      const design = createDesign({
        main,
        source: { image: null, analysis, refs: main.sources },
      });
      navigate(`/workbench/${design.id}`);
    } catch (err) {
      setError(
        `生成纹谱失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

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
              onChange={(e) => void pick(e.currentTarget.files?.[0])}
            />
          </label>
          <label className="ui-button" data-variant="outline">
            拍照
            <input
              type="file"
              accept="image/*"
              capture="environment"
              aria-label="拍照"
              onChange={(e) => void pick(e.currentTarget.files?.[0])}
            />
          </label>
        </div>

        {image && (
          <>
            <fieldset className="az-modes" disabled={busy || !size}>
              <legend>框选方式</legend>
              {MODES.map(([value, label]) => (
                <Button
                  key={value}
                  variant={mode === value ? "primary" : "outline"}
                  aria-pressed={mode === value}
                  onClick={() => switchMode(value)}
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
              src={image.url}
              size={size}
              mode={mode}
              roi={roi}
              onSize={(s) => {
                setSize(s);
                setRoi(initialRoi(mode, s));
              }}
              onChange={setRoi}
            />
            <Button
              variant="primary"
              className="az-go"
              disabled={busy || !size}
              onClick={() => void run({ kind: "analyze" })}
            >
              {analysis ? "重新解纹" : "开始解纹"}
            </Button>
          </>
        )}
      </Panel>

      {busy && <p role="status">正在处理，请稍候…</p>}
      {error && (
        <p role="alert" className="az-error">
          {error}
        </p>
      )}
      {pending && (
        <form className="az-code" onSubmit={submitCode}>
          <label>
            访问码 <input name="code" type="password" autoComplete="off" />
          </label>
          <Button type="submit" variant="primary">
            继续
          </Button>
        </form>
      )}

      {analysis && (
        <>
          <Result
            analysis={analysis}
            busy={busy}
            onChoose={(index) => void run({ kind: "choose", index })}
          />
          <div className="az-actions">
            <Button variant="primary" disabled={busy} onClick={generate}>
              生成纹谱
            </Button>
            <span>用当前候选生成纹谱草稿，进入创纹工作台继续修改。</span>
          </div>
        </>
      )}
    </div>
  );
}
