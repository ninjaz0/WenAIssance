// 解纹结果：工作图叠晶格线、候选切换、循环单元与证据图、配色。

import type { Analysis } from "@wenaissance/contracts";
import { Button, Panel } from "@wenaissance/ui";
import { serviceUrl, workImage } from "./api";
import { isQuad, latticeLines } from "./geometry";
import { SymmetryPanel } from "./symmetry";

const COMPOSITION: Record<Analysis["composition"], string> = {
  wallpaper: "四方连续",
  frieze: "二方连续",
  rosette: "团花",
  single: "单独纹样",
  unknown: "未判别",
};

const KIND: Record<Analysis["lattices"][number]["kind"], string> = {
  rect: "矩形",
  centered: "菱形",
  hex: "六角",
  oblique: "斜",
};

const vec = ([x, y]: [number, number]) =>
  `(${Math.round(x)}, ${Math.round(y)})`;

export function Result({
  analysis,
  busy,
  onChoose,
  correction = null,
  onCorrect,
}: {
  analysis: Analysis;
  busy: boolean;
  onChoose: (index: number) => void;
  correction?: string | null;
  onCorrect?: (group: string | null) => void;
}) {
  const { image, lattices, chosen, cell } = analysis;
  const lattice = chosen === null ? null : lattices[chosen];
  const origin = isQuad(cell?.quad) ? cell.quad[0] : undefined;
  const lines = lattice
    ? latticeLines(image, lattice.a, lattice.b, origin)
    : [];

  return (
    <div className="az-result">
      <Panel compact className="az-work">
        <h2>工作图</h2>
        <div className="az-stage">
          <img src={workImage(analysis)} alt="框选拉正后的工作图" />
          <svg
            className="az-overlay az-lattice"
            viewBox={`0 0 ${image.width} ${image.height}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {lines.map(([x1, y1, x2, y2], i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 线段随候选整体重画
              <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} />
            ))}
          </svg>
        </div>
        <p className="az-meta">
          {COMPOSITION[analysis.composition]}
          {analysis.symmetry?.group &&
            ` · 推测对称群 ${analysis.symmetry.group}（群置信度 ${analysis.symmetry.confidence.toFixed(2)}）`}
          {` · 用时 ${(analysis.timing_ms / 1000).toFixed(1)} 秒`}
        </p>
      </Panel>

      <Panel compact>
        <h2>晶格候选</h2>
        {lattices.length === 0 ? (
          <p>没有找到重复的晶格，可能是单独纹样或团花。</p>
        ) : (
          <ol className="az-candidates">
            {lattices.map((lat, i) => (
              <li key={`${vec(lat.a)}${vec(lat.b)}`}>
                <Button
                  variant={i === chosen ? "primary" : "outline"}
                  aria-pressed={i === chosen}
                  disabled={busy}
                  onClick={() => i !== chosen && onChoose(i)}
                >
                  候选 {i + 1}
                </Button>
                <span>
                  {KIND[lat.kind]}晶格 a {vec(lat.a)}
                  {analysis.composition !== "frieze" && ` b ${vec(lat.b)}`} ·
                  候选得分 {lat.score.toFixed(2)} ·{" "}
                  {i === chosen
                    ? `${lat.copies} 块参与叠加`
                    : `预计约 ${lat.copies} 块`}
                </span>
              </li>
            ))}
          </ol>
        )}
        {lattices.length > 0 && (
          <p className="az-hint">
            工作图上的网格显示当前晶格。若网格与重复的花纹没有对齐，
            {lattices.length > 1 ? "可切换候选或重新框选。" : "可重新框选。"}
          </p>
        )}
      </Panel>

      <SymmetryPanel
        analysis={analysis}
        correction={correction}
        onCorrect={onCorrect}
        disabled={busy}
      />

      {cell && (
        <Panel compact>
          <h2>循环单元</h2>
          <div className="az-cells">
            <figure>
              <img src={serviceUrl(cell.image)} alt="循环单元" />
              <figcaption>
                {cell.width} × {cell.height} 像素
              </figcaption>
            </figure>
            <figure>
              <img
                src={serviceUrl(cell.evidence)}
                alt="证据图"
                className="az-evidence"
              />
              <figcaption>
                证据图：越亮越多重复块支持，最多 {cell.evidence_max} 块
              </figcaption>
            </figure>
          </div>
        </Panel>
      )}

      <Panel compact>
        <h2>配色</h2>
        {analysis.palette.length === 0 && <p>未提取到配色</p>}
        <ul className="az-palette" aria-label="配色色卡">
          {analysis.palette.map((s) => (
            <li key={s.hex}>
              <i style={{ background: s.hex }} />
              {s.name && (
                <span>{s.approx ? `近似色名：${s.name}` : s.name}</span>
              )}
              <small>
                {s.hex} · {Math.round(s.share * 100)}%
              </small>
            </li>
          ))}
        </ul>
      </Panel>

      {analysis.warnings.length > 0 && (
        <Panel compact className="az-warnings">
          <h2>提示</h2>
          <ul>
            {analysis.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
