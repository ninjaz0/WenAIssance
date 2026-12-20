import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { skirt } from "../../../../../packages/garment/src/pleat";
import {
  type Restored,
  restore,
} from "../../../../../packages/garment/src/sample";
import { tryOnPath } from "../../app/design-links";
import { useDesign } from "../../app/design-store";
import { readSample } from "../garment/design";
import { reapplyUrl } from "../garment/sample-source";
import { loadEngine } from "../garment/engine";
import { DesignCard, Steps } from "./design-card";
import { credit } from "./poster";
import { Share } from "./share";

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
  const local = useDesign(viewer ? "" : id);
  const reapply = local && reapplyUrl(local);
  const [loaded, setLoaded] = useState<{
    design: typeof local;
    result: Restored | null;
  }>();
  useEffect(() => {
    if (reapply) return;
    function setResult(result: Restored | null) {
      setLoaded({ design: local, result });
    }
    if (!/^ds_[A-Za-z0-9_-]+$/.test(id)) {
      setResult(null);
      return;
    }
    const controller = new AbortController();
    const load = local
      ? readSample(local)
      : fetch(`/api/designs/${id}`, { signal: controller.signal }).then(
          async (response) => {
            if (!response.ok) throw Error();
            return restore(loadEngine, await response.json());
          },
        );
    load
      .then((value) => {
        if (!controller.signal.aborted) setResult(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult(null);
      });
    return () => controller.abort();
  }, [id, local, reapply]);
  if (reapply)
    return (
      <p role="alert">
        上次保存的试样与工作台原稿不一致。请重新着纹后再生成设计卡。
        <Link to={reapply}>用当前纹谱重新着纹</Link>
      </p>
    );
  const result = loaded && loaded.design === local ? loaded.result : undefined;
  if (!result)
    return (
      <p role="status">
        {result === null
          ? "设计不存在或无法读取，请核对链接。"
          : "正在加载设计…"}
      </p>
    );
  if (!result.ok)
    return (
      <>
        <Unsupported {...result} />
        {local && <Link to={tryOnPath(id, "main")}>去着纹</Link>}
      </>
    );
  return (
    <>
      <DesignCard {...result.sample} issues={result.issues} />
      {local && (
        <>
          <Link to={`/garment/${id}`}>继续着纹</Link>
          <Share sample={result.sample} />
        </>
      )}
    </>
  );
}

export default function CardRoute() {
  const { designId, shareId } = useParams();
  const id = designId ?? shareId;
  return (
    <>
      <h1 className="text-3xl font-semibold mb-6">
        {shareId ? "只读分享页" : "设计卡"}
      </h1>
      {id === "demo" ? (
        <>
          <DesignCard
            params={skirt}
            scarf={false}
            open={74}
            color={0}
            repeat={80}
          />
          <p className="my-5 text-sm">
            固定示例 ·{" "}
            {shareId ? (
              "此预览仅展示示例内容。"
            ) : (
              <>
                要查看自己的试样，请在
                <Link className="underline" to="/garment/demo">
                  着纹
                </Link>
                中选择「生成设计卡」。
              </>
            )}
          </p>
        </>
      ) : (
        <Saved
          viewer={!!shareId}
          key={JSON.stringify([id, shareId])}
          id={id ?? ""}
        />
      )}
      <details className="text-xs mt-4">
        <summary>开发信息</summary>
        <code>{id}</code> · C · @llllllgc · docs/tasks/C-garment-card.md
      </details>
    </>
  );
}
