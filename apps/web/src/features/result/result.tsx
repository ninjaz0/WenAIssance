import type { Design, Wenpu } from "@wenaissance/contracts";
import { Panel } from "@wenaissance/ui";
import { useMemo } from "react";
import { Link, useParams } from "react-router";
import { exportDesign, useDesign } from "../../app/design-store";
import { reapplyUrl } from "../garment/sample-source";
import { region, useBackground } from "../workbench/pattern";
import { useImages } from "../workbench/use-images";

const templates: Record<string, string> = { mamian: "马面裙", scarf: "方巾" };
const time = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function hasAi(design: Design) {
  return (
    !!design.recognition ||
    design.steps.some((step) => step.actor === "ai") ||
    Object.values(design.wenpus).some((w) => w.provenance.ai.length > 0)
  );
}

function download(design: Design) {
  const json = JSON.stringify(exportDesign(design.id), null, 2);
  const url = URL.createObjectURL(
    new Blob([json], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `${design.id}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function Tile({
  wenpu,
  preview,
}: {
  wenpu: Wenpu;
  preview: Design["preview"];
}) {
  const attachments =
    preview && typeof preview === "object" && "attachments" in preview
      ? preview.attachments
      : undefined;
  const { ready, images, error, retry } = useImages(wenpu, attachments);
  const svg = useMemo(
    () => (ready ? region(wenpu, images) : undefined),
    [ready, wenpu, images],
  );
  const background = useBackground(svg);
  if (error)
    return (
      <p role="alert">
        {error}{" "}
        <button type="button" className="rs-ghost" onClick={retry}>
          重试加载配图
        </button>
      </p>
    );
  if (!ready) return <p role="status">正在载入配图…</p>;
  return (
    <div
      className="rs-tile"
      role="img"
      aria-label={`纹谱「${wenpu.name}」的平铺预览`}
      style={{ backgroundImage: background }}
    />
  );
}

function Missing({ id }: { id: string }) {
  return (
    <div className="rs">
      <header className="rs-head">
        <p className="rs-label">04 · 结果</p>
        <h1>结果</h1>
        <p className="rs-lead">
          找不到这份设计 <code>{id}</code>
          。它可能保存在另一台设备上，或者链接已经失效。
        </p>
      </header>
      <div className="rs-actions">
        <Link to="/analyze" className="rs-pill">
          从解纹开始
        </Link>
        <Link to="/result/demo" className="rs-ghost">
          看示例结果 <span aria-hidden="true">→</span>
        </Link>
      </div>
    </div>
  );
}

export default function Result() {
  const { designId = "" } = useParams();
  const design = useDesign(designId);
  if (!design) return <Missing id={designId} />;
  const id = design.id;
  const wenpu = design.wenpus.main ?? Object.values(design.wenpus)[0];
  const outfit = design.outfit;
  const reapply = outfit && reapplyUrl(design);
  const ai = hasAi(design);
  return (
    <div className="rs">
      <header className="rs-head">
        <p className="rs-label">04 · 结果</p>
        <h1>{design.name}</h1>
        <p className="rs-lead">
          {time.format(new Date(design.created))} 创建 · 最近修改{" "}
          {time.format(new Date(design.updated))} · 共 {design.steps.length} 步
          {ai && <span className="rs-ai">含 AI 生成内容</span>}
        </p>
      </header>

      <div className="rs-grid">
        <Panel compact className="rs-pattern">
          <h2>
            纹谱 <small>{wenpu?.name}</small>
          </h2>
          {wenpu ? (
            <div className="rs-stage">
              <Tile wenpu={wenpu} preview={design.preview} />
              <ul className="rs-palette" aria-label="配色">
                {wenpu.palette.map((color) => (
                  <li key={color.id} title={color.id}>
                    <i style={{ background: color.hex }} />
                    <small>{color.hex}</small>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p>这份设计还没有纹谱。</p>
          )}
        </Panel>

        <div className="rs-side">
          <Panel compact className="rs-outfit">
            <h2>着纹</h2>
            {outfit ? (
              <>
                <p className="rs-big">
                  {templates[outfit.template] ?? outfit.template}
                </p>
                <p className="rs-muted">
                  {Object.keys(outfit.assign).length} 个分区 ·{" "}
                  {new Set(Object.values(outfit.patterns)).size} 份纹谱
                </p>
                {reapply ? (
                  <p role="status" className="rs-muted">
                    工作台纹谱与上次保存的试样可能不同。请重新着纹，再生成设计卡。
                  </p>
                ) : (
                  <Link to={`/garment/${id}`} className="rs-ghost">
                    回到着纹 <span aria-hidden="true">→</span>
                  </Link>
                )}
              </>
            ) : (
              <>
                <p className="rs-muted">还没有穿到衣服上。</p>
                <Link to={`/garment/${id}`} className="rs-ghost">
                  去着纹 <span aria-hidden="true">→</span>
                </Link>
              </>
            )}
          </Panel>

          <Panel compact className="rs-steps">
            <h2>过程</h2>
            {design.steps.length ? (
              <ol>
                {design.steps.map((step) => (
                  <li key={`${step.at}-${step.action}`} data-actor={step.actor}>
                    <span>
                      {step.actor === "ai" ? `AI 生成 · ${step.model}` : "人工"}
                    </span>
                    <strong>{step.action}</strong>
                    {step.note && <small>{step.note}</small>}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="rs-muted">还没有记录任何步骤。</p>
            )}
          </Panel>
        </div>
      </div>

      <div className="rs-actions">
        {reapply ? (
          <Link to={reapply} className="rs-pill">
            用当前纹谱重新着纹
          </Link>
        ) : outfit ? (
          <Link to={`/card/${id}`} className="rs-pill">
            查看设计卡
          </Link>
        ) : (
          <Link to={`/garment/${id}`} className="rs-pill">
            先着纹，再生成设计卡
          </Link>
        )}
        <Link to={`/workbench/${id}`} className="rs-ghost">
          继续创纹 <span aria-hidden="true">→</span>
        </Link>
        <button
          type="button"
          className="rs-ghost"
          onClick={() => download(design)}
        >
          导出设计文件
        </button>
      </div>
    </div>
  );
}
