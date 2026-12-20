import { useEffect, useRef, useState } from "react";
import { matching } from "../../../../../packages/garment/src/layout";
import type { Sample, Step } from "../../../../../packages/garment/src/sample";
import { credit, describe, savePoster } from "./poster";
import { useFabric } from "../garment/fabric";
import { preview } from "../garment/preview";
import "./style.css";

export function Steps({ steps }: { steps: Step[] }) {
  return (
    steps.length > 0 && (
      <details>
        <summary>设计步骤</summary>
        {steps.map((step) => (
          <p key={JSON.stringify(step)}>
            {step.actor === "ai"
              ? `AI · ${step.model ?? "未登记模型"}`
              : "人工"}{" "}
            · {step.action}
            {step.note ? ` · ${step.note}` : ""}
          </p>
        ))}
      </details>
    )
  );
}

// issues 是回读时纹谱检查发现的错误，有错误时说明原因并禁用下载。
export function DesignCard({
  params,
  scarf,
  color,
  repeat,
  open,
  mapping,
  placement,
  collection,
  refs,
  steps,
  recognition,
  issues = [],
}: Sample & { issues?: string[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { cloth, error } = useFabric(
    params,
    scarf,
    color,
    repeat,
    mapping,
    placement,
    collection?.tiles,
  );
  const sample = {
    params,
    scarf,
    color,
    repeat,
    open,
    mapping,
    placement,
    collection,
    refs,
    steps,
    recognition,
  };
  const { title, colors, slots, measure, details, sources, identification } =
    describe(sample);
  const [failure, setFailure] = useState(false);
  useEffect(() => {
    const target = ref.current;
    const c = target?.getContext("2d");
    if (!target || !c) return;
    if (!cloth) return;
    let model: ReturnType<typeof preview> = null;
    if (!scarf) {
      try {
        model = preview(target.ownerDocument.createElement("canvas"), cloth);
        if (model) {
          const scene = model.snapshot(params, open / 100);
          c.clearRect(0, 0, target.width, target.height);
          c.drawImage(scene, 0, 0);
          return;
        }
      } catch (error) {
        console.warn(error);
      } finally {
        model?.dispose();
      }
    }
    const scale =
      Math.min(target.width / cloth.width, target.height / cloth.height) * 0.9;
    const w = scale * cloth.width,
      h = scale * cloth.height;
    c.clearRect(0, 0, target.width, target.height);
    c.drawImage(cloth, (target.width - w) / 2, (target.height - h) / 2, w, h);
  }, [params, scarf, open, cloth]);
  return (
    <article className="design-card">
      <div className="dc-hero">
        {error && <p>无法显示样衣</p>}
        <canvas ref={ref} aria-label="样衣设计示意" width="840" height="1000" />
      </div>
      <div className="dc-text">
        <small>纹艺复兴　/　试样</small>
        <h2>{title}</h2>
        {issues.length > 0 && (
          <p role="alert" className="dc-issues">
            此设计未通过纹谱检查，暂不能下载：{issues.join("；")}
          </p>
        )}
        <div className="dc-colors">
          {colors.map((hex) => (
            <span key={hex}>
              <i style={{ background: hex }} />
              {hex.toUpperCase()}
            </span>
          ))}
        </div>
        <h3>纹样与结构</h3>
        <p>{details}</p>
        <p>{measure}</p>
        <ul className="dc-slots">
          {slots.map((slot) => (
            <li key={slot}>{slot}</li>
          ))}
        </ul>
        <h3>来源与制作</h3>
        {identification && (
          <>
            <p>{identification.model}</p>
            <p>{identification.label}</p>
            <p>{identification.names}</p>
          </>
        )}
        {collection ? (
          <>
            {collection.derived ? (
              <p>
                沿用「{collection.origin.name}
                」的母题与排列方式，使用纹谱引擎派生配色。
                {collection.raster && "位图保留原色。"}AI
                辅助编写配方与说明，未经实物打样。
              </p>
            ) : (
              <p>
                按「{collection.origin.name}
                」等纹谱的原有配色排布。AI
                辅助编写排布代码与说明，未经实物打样。
              </p>
            )}
            {sources.length ? (
              sources.map((source) => (
                <p key={JSON.stringify(source)}>{credit(source)}</p>
              ))
            ) : (
              <p>所用纹谱和设计都没有登记来源与许可。</p>
            )}
            <details>
              <summary>
                {collection.derived ? "配色与操作记录" : "纹谱操作记录"}
              </summary>
              {collection.changes[(mapping ?? matching).main].map((change) => (
                <p key={change}>{change}</p>
              ))}
              {collection.origin.provenance.ai.map((step) => (
                <p key={JSON.stringify(step)}>
                  AI · {step.model} · {step.note}
                </p>
              ))}
              {collection.origin.provenance.human.map((step) => (
                <p key={JSON.stringify(step)}>
                  人工 · {step.note ?? "已登记编辑"}
                </p>
              ))}
            </details>
          </>
        ) : (
          <>
            <p>
              基于「回纹与团花」示例纹谱，调整花瓣数量、花形大小和配色，未引用馆藏图像。AI
              辅助编写示例代码与说明，浏览器按参数计算排布。当前为数字试样，未经实物打样。
            </p>
            {sources.map((source) => (
              <p key={JSON.stringify(source)}>{credit(source)}</p>
            ))}
          </>
        )}
        <Steps steps={steps ?? []} />
        <div className="dc-card-actions">
          <small>AI 辅助设计　·　示意稿</small>
          <button
            type="button"
            disabled={!cloth || issues.length > 0}
            onClick={() => {
              if (!ref.current) return;
              setFailure(false);
              savePoster(ref.current, sample).catch(() => setFailure(true));
            }}
          >
            下载设计卡 PNG
          </button>
        </div>
        {failure && <p role="alert">导出失败，请重新打开设计卡。</p>}
      </div>
    </article>
  );
}
