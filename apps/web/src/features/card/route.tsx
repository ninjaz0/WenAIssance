import { Creator } from "./creator";
import { Library, demo } from "./library";
import { useRecord } from "./records";
import type { Restored } from "../../../../../packages/garment/src/sample";
import { useParams, Link } from "react-router";
import type { FeatureRoute } from "../../app/shell";
import { DesignCard, Steps } from "./design-card";
import { credit } from "./poster";

// 本页排布不了的设计仍列出原因、来源与许可和设计步骤。
function Unsupported({
  reason,
  name,
  refs,
  scope,
  steps,
}: Extract<Restored, { ok: false }>) {
  return (
    <article className="dc-text">
      {name && <h2>{name}</h2>}
      <p role="alert" className="dc-issues">
        本页暂不能排布此设计：{reason}
      </p>
      <h3>{scope === "used" ? "来源与许可" : "记录内登记的来源与许可"}</h3>
      {refs.length ? (
        refs.map((source) => (
          <p key={JSON.stringify(source)}>{credit(source)}</p>
        ))
      ) : (
        <p>设计和所用纹谱都没有登记来源与许可。</p>
      )}
      <Steps steps={steps} />
    </article>
  );
}

function Saved({ id, viewer }: { id: string; viewer: boolean }) {
  const result = useRecord(id, viewer);
  if (result === undefined)
    return (
      <>
        <p role="status">正在加载设计…</p>
        <details hidden>
          <summary>开发信息</summary>
          <code>{id}</code> · docs/tasks/C-garment-card.md
        </details>
      </>
    );
  if (result === null)
    return <p role="alert">设计不存在或无法读取，请核对链接。</p>;
  if (!result.ok) return <Unsupported {...result} />;
  return viewer ? (
    <DesignCard {...result.sample} viewer issues={result.issues} />
  ) : (
    <Creator sample={result.sample} id={id} issues={result.issues} />
  );
}
function CardRoute() {
  const { designId = "demo" } = useParams();
  return (
    <div className="dc-workspace">
      <div className="dc-heading">
        <h1>设计卡</h1>
        {designId !== "demo" && <Link to="/card/demo">← 返回作品夹</Link>}
      </div>
      {designId === "demo" ? (
        <Library />
      ) : (
        <Saved key={designId} id={designId} viewer={false} />
      )}
    </div>
  );
}
function ShareRoute() {
  const { shareId = "demo" } = useParams();
  return (
    <div className="dc-exhibit">
      <h1 className="sr-only">只读分享页</h1>
      {shareId === "demo" ? (
        <DesignCard {...demo} viewer />
      ) : (
        <Saved key={shareId} id={shareId} viewer />
      )}
    </div>
  );
}
export default [
  {
    path: "/card/:designId",
    Component: CardRoute,
    nav: { label: "设计卡", order: 50, href: "/card/demo" },
  },
  {
    path: "/s/:shareId",
    Component: ShareRoute,
    nav: { label: "只读分享页", order: 60, href: "/s/demo" },
  },
] satisfies FeatureRoute[];
