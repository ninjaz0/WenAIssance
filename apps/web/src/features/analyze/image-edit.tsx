import type { Analysis } from "@wenaissance/contracts";
import { Button, Panel, TextInput } from "@wenaissance/ui";
import { useEffect, useRef, useState } from "react";
import { ApiError, request, serviceUrl } from "./api";
import "./image-edit.css";

const labels = { cleanup: "清稿", fabric: "面料质感" };
type Mode = keyof typeof labels;
type Props = { analysis: Analysis; code: string; busy: boolean };

export function ImageEdit({ analysis, code, busy }: Props) {
  const { cell, symmetry } = analysis;
  const [open, setOpen] = useState(false);
  const [model, setModel] = useState("");
  const [mode, setMode] = useState<Mode>("cleanup");
  const [images, setImages] = useState<Partial<Record<Mode, string>>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retryCode, setRetryCode] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const result = images[mode];

  useEffect(() => () => controller.current?.abort(), []);

  function stop() {
    controller.current?.abort();
    controller.current = null;
    setLoading(false);
  }

  // 展开只做本地能力检查。同意按钮是唯一能提交编辑请求的入口。
  async function run(action: "options" | "edit") {
    if (
      controller.current ||
      busy ||
      !cell ||
      !symmetry?.group ||
      analysis.composition !== "wallpaper"
    )
      return;
    const current = new AbortController();
    controller.current = current;
    setLoading(true);
    setError("");
    try {
      const reply =
        action === "options"
          ? await request(
              `/api/image/options/${encodeURIComponent(analysis.id)}`,
              { method: "GET", cache: "no-store" },
              "",
              current.signal,
            )
          : await request(
              "/api/image/edit",
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  analysis_id: analysis.id,
                  consent: true,
                  mode,
                  model,
                }),
              },
              retryCode ?? code,
              current.signal,
            );
      if (current.signal.aborted) return;
      if (
        !reply ||
        typeof reply !== "object" ||
        !("model" in reply) ||
        typeof reply.model !== "string" ||
        !reply.model ||
        !("group" in reply) ||
        reply.group !== symmetry.group
      )
        throw new Error("无法核对模型或对称群，请重新解纹");
      if (action === "options") {
        setModel(reply.model);
        return;
      }
      if (
        reply.model !== model ||
        !("mode" in reply) ||
        reply.mode !== mode ||
        !("image" in reply) ||
        typeof reply.image !== "string" ||
        !/^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+={0,2}$/.test(reply.image)
      )
        throw new Error("未收到可用的 AI 效果图");
      setImages({ ...images, [mode]: reply.image });
    } catch (err) {
      if (current.signal.aborted) return;
      if (err instanceof ApiError && [401, 403].includes(err.status)) {
        setRetryCode("");
        setError("请重新输入访问码后再确认发送");
      } else {
        if (err instanceof ApiError && err.code === "model_changed") {
          setModel("");
          setImages({});
        }
        setError(err instanceof Error ? err.message : "图像编辑暂不可用");
      }
    } finally {
      if (controller.current === current) {
        controller.current = null;
        setLoading(false);
      }
    }
  }

  return (
    <Panel compact className="az-edit">
      <div className="az-actions">
        <Button
          variant="outline"
          aria-expanded={open}
          disabled={busy}
          onClick={() => {
            if (!open && !model) void run("options");
            if (open) stop();
            setOpen(!open);
          }}
        >
          {open ? "收起" : "可选功能"} · AI 清稿与面料质感
        </Button>
        <span>效果图仅供对比和下载，生成纹谱仍用原花回。</span>
      </div>
      {open &&
        (!cell || analysis.composition !== "wallpaper" || !symmetry?.group ? (
          <p className="az-hint">
            需要有明确对称群的四方连续花回，请切换候选或重新框选。
          </p>
        ) : (
          <>
            {model && (
              <>
                <fieldset className="az-modes" disabled={loading}>
                  <legend>效果</legend>
                  {(["cleanup", "fabric"] as const).map((value) => (
                    <Button
                      key={value}
                      variant={mode === value ? "primary" : "outline"}
                      aria-pressed={mode === value}
                      onClick={() => {
                        setMode(value);
                        setError("");
                      }}
                    >
                      {labels[value]}
                    </Button>
                  ))}
                </fieldset>
                <div className="az-edit-compare">
                  <figure>
                    <figcaption>
                      原花回 · {cell.width} × {cell.height} 像素
                    </figcaption>
                    <img
                      src={serviceUrl(cell.image)}
                      alt="本次编辑的循环单元"
                    />
                  </figure>
                  {result ? (
                    <figure>
                      <figcaption>
                        AI 生成 · {labels[mode]} · {model}
                      </figcaption>
                      <img
                        src={result}
                        alt={`AI 生成的${labels[mode]}效果图`}
                      />
                      <a
                        href={result}
                        download={`ai-${mode}-${analysis.id}.svg`}
                      >
                        下载{labels[mode]}效果图（SVG）
                      </a>
                    </figure>
                  ) : (
                    <div className="az-edit-description">
                      <strong>
                        {mode === "cleanup"
                          ? "整理线条与色块"
                          : "预览织纹与丝光"}
                      </strong>
                      <p>
                        {mode === "cleanup"
                          ? "淡化污渍和拍摄噪点，保留原配色。"
                          : "在原配色上模拟经纬纹理和丝织光泽。"}
                      </p>
                    </div>
                  )}
                </div>
                <p className="az-hint">
                  {symmetry.group === "p1"
                    ? "p1 只有整周期平移，不额外施加旋转或镜像。"
                    : `按 ${symmetry.group} 在像素网格上取对称平均，中心和轴吸附到可表示的位置。`}
                  请核对细节和平铺接缝。
                </p>
                <p id="az-edit-notice">
                  每次确认后，服务器只向第三方 OpenAI（{model}
                  ）发送上方原花回，不发送整张上传图。可能产生费用，请避开人脸和隐私信息。
                </p>
                <div className="az-actions">
                  {retryCode !== null && (
                    <label htmlFor="az-edit-code">
                      访问码{" "}
                      <TextInput
                        id="az-edit-code"
                        type="password"
                        autoComplete="off"
                        value={retryCode}
                        onChange={(e) => setRetryCode(e.currentTarget.value)}
                      />
                    </label>
                  )}
                  <Button
                    variant="primary"
                    disabled={busy || loading || retryCode === ""}
                    aria-describedby="az-edit-notice"
                    onClick={() => void run("edit")}
                  >
                    同意发送并生成{labels[mode]}图
                  </Button>
                  {loading && <Button onClick={stop}>停止等待</Button>}
                </div>
              </>
            )}
            {loading && (
              <p role="status">
                {model
                  ? "正在生成，停止等待后已提交的请求仍可能计费。"
                  : "正在检查图像编辑配置和花回…"}
              </p>
            )}
            {error && (
              <p role="alert" className="az-error">
                {error} 仍可直接生成纹谱。
              </p>
            )}
          </>
        ))}
    </Panel>
  );
}
