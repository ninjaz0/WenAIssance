// 点选母题：在循环单元上点花纹，抠出单个母题。没有循环单元时在工作图上点。

import type { Analysis } from "@wenaissance/contracts";
import { Button, Panel } from "@wenaissance/ui";
import type { MouseEvent } from "react";
import { type PickedMotif, serviceUrl, workImage } from "./api";
import { parseSvg } from "./motifs";

/** 点选用的图和它的像素尺寸，与服务端 /motif 的坐标系一致。 */
export function pickSurface(analysis: Analysis) {
  const { cell, image } = analysis;
  return cell
    ? { src: serviceUrl(cell.image), width: cell.width, height: cell.height }
    : { src: workImage(analysis), width: image.width, height: image.height };
}

const svgUrl = (svg: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

export function MotifPicker({
  analysis,
  motifs,
  busy,
  onPick,
  onRemove,
}: {
  analysis: Analysis;
  motifs: PickedMotif[];
  busy: boolean;
  onPick: (x: number, y: number) => void;
  onRemove: (id: string) => void;
}) {
  const surface = pickSurface(analysis);

  function click(event: MouseEvent<HTMLButtonElement>) {
    // 按实际图片换算，按钮的边框不属于循环单元。与服务端一致，取落点所在像素。
    const box = event.currentTarget
      .querySelector("img")
      ?.getBoundingClientRect();
    if (!box?.width || !box.height) return;
    const x = Math.floor(
      ((event.clientX - box.left) * surface.width) / box.width,
    );
    const y = Math.floor(
      ((event.clientY - box.top) * surface.height) / box.height,
    );
    if (x < 0 || y < 0 || x >= surface.width || y >= surface.height) return;
    onPick(x, y);
  }

  return (
    <Panel compact className="az-motifs">
      <h2>点选母题</h2>
      <p className="az-hint">
        在{analysis.cell ? "循环单元" : "工作图"}
        上点一处花纹，抠出单个母题。生成纹谱时会换成可在工作台里改色、移动的矢量母题；矢量化效果不好时保留位图。
      </p>
      <div className="az-motif-stage">
        <button
          type="button"
          className="az-motif-surface"
          aria-label="在图上点选母题"
          disabled={busy}
          onClick={click}
        >
          <img src={surface.src} alt="" draggable={false} />
          <svg
            className="az-overlay"
            viewBox={`0 0 ${surface.width} ${surface.height}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {motifs.map((m) => (
              <rect
                key={m.id}
                x={m.bbox[0]}
                y={m.bbox[1]}
                width={m.bbox[2]}
                height={m.bbox[3]}
              />
            ))}
          </svg>
        </button>
      </div>
      {motifs.length > 0 && (
        <ul className="az-motif-list" aria-label="已抠出的母题">
          {motifs.map((m) => {
            const vector = parseSvg(m.svg);
            return (
              <li key={m.id}>
                <img
                  src={vector && m.svg ? svgUrl(m.svg) : serviceUrl(m.mask)}
                  alt={`母题 ${m.id}`}
                />
                <span>
                  {vector
                    ? `矢量 · ${new Set(vector.paths.map((p) => p.hex)).size} 色`
                    : "位图 · 矢量化效果不好，保留位图"}
                </span>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => onRemove(m.id)}
                >
                  移除
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
