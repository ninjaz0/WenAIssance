import { Button } from "@wenaissance/ui";
import { useEffect, useState } from "react";
import { type Curated, getSamples, serviceUrl } from "./api";

export function Samples({ onSelect }: { onSelect: (sample: Curated) => void }) {
  const [open, setOpen] = useState(false);
  const [samples, setSamples] = useState<Curated[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open || samples.length) return;
    const controller = new AbortController();
    getSamples(controller.signal)
      .then((entries) => {
        if (!controller.signal.aborted) setSamples(entries);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [open, samples.length]);
  return (
    <div>
      <Button
        aria-expanded={open}
        onClick={() => {
          setFailed(false);
          setOpen(!open);
        }}
      >
        {open ? "收起精选图" : "试用精选图"}
      </Button>
      {open &&
        (failed ? (
          <p role="status" className="az-hint">
            本机暂时没有可用的精选图，仍可选择图片或拍照。
          </p>
        ) : samples.length === 0 ? (
          <p role="status">正在读取精选图…</p>
        ) : (
          <>
            <p className="az-hint">
              大都会艺术博物馆开放馆藏 ·
              CC0。选择一张可载入推荐选区，排除原件后再检索相似馆藏。
            </p>
            <ul className="az-samples">
              {samples.map((sample, i) => (
                <li key={sample.source.id}>
                  <Button
                    className="az-sample"
                    onClick={() => {
                      setOpen(false);
                      onSelect(sample);
                    }}
                    aria-label={`载入精选图 ${i + 1} · ${sample.source.title}`}
                  >
                    <img src={serviceUrl(sample.image)} alt="" />
                    <span>Met {sample.source.id.slice(4)}</span>
                  </Button>
                </li>
              ))}
            </ul>
          </>
        ))}
    </div>
  );
}
