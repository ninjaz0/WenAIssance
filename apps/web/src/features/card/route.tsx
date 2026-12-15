import { useState, useEffect } from "react";
import {
  restore,
  type Sample,
} from "../../../../../packages/garment/src/sample";
import { useParams, Link } from "react-router";
import { skirt } from "../../../../../packages/garment/src/pleat";
import type { FeatureRoute } from "../../app/shell";
import { makeCollection } from "../garment/engine";
import { DesignCard } from "./design-card";

function Saved({ id }: { id: string }) {
  const [sample, setSample] = useState<Sample | null>();
  useEffect(() => {
    if (!/^ds_[A-Za-z0-9_-]+$/.test(id)) {
      setSample(null);
      return;
    }
    const controller = new AbortController();
    fetch(`/api/designs/${id}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw Error();
        const data = await response.json();
        const value = restore(
          data,
          data?.preview?.kind === "garment-palette-v1"
            ? await makeCollection(
                data.wenpus.original,
                data.preview.color,
                data.preview.attachments,
              )
            : undefined,
        );
        if (!controller.signal.aborted) setSample(value ?? null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSample(null);
      });
    return () => controller.abort();
  }, [id]);
  if (!sample)
    return (
      <p role="status">
        {sample === null
          ? "设计不存在或版本不兼容，请核对链接。"
          : "正在加载设计…"}
      </p>
    );
  return <DesignCard {...sample} />;
}

function CardRoute() {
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
            style="mamian"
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
        <Saved key={id} id={id ?? ""} />
      )}
      <details className="text-xs mt-4">
        <summary>开发信息</summary>
        <code>{id}</code> · C · @llllllgc · docs/tasks/C-garment-card.md
      </details>
    </>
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
    Component: CardRoute,
    nav: { label: "只读分享页", order: 60, href: "/s/demo" },
  },
] satisfies FeatureRoute[];
