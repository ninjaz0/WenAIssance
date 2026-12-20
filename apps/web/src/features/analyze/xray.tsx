import type { Analysis } from "@wenaissance/contracts";
import { Button, Panel } from "@wenaissance/ui";
import { useEffect, useState } from "react";
import { toText } from "../../../../../packages/wenpu/src/index";
import { serviceUrl, workImage } from "./api";
import { isQuad, latticeLines } from "./geometry";
import "./xray.css";

const steps = [
  "织物轮廓",
  "晶格扫描",
  "循环单元",
  "对称标记",
  "花回平铺",
  "纹样配色",
  "纹谱草稿",
];
const last = steps.length - 1;

function Symmetry({ analysis }: { analysis: Analysis }) {
  const { width, height } = analysis.image;
  const length = Math.hypot(width, height);
  const radius = Math.max(width, height) / 62;
  return (
    <g className="az-marks">
      {analysis.symmetry?.ops.map((op) => {
        const key = JSON.stringify(op);
        switch (op.type) {
          case "mirror":
          case "glide": {
            const {
              point: [x, y],
              dir: [dx, dy],
            } = op.axis;
            const scale = length / (Math.hypot(dx, dy) || 1);
            return (
              <line
                key={key}
                x1={x - dx * scale}
                y1={y - dy * scale}
                x2={x + dx * scale}
                y2={y + dy * scale}
                strokeDasharray={op.type === "glide" ? "8 5" : undefined}
              />
            );
          }
          default: {
            const [x, y] = op.center;
            return (
              <g key={key}>
                <circle cx={x} cy={y} r={radius} />
                <text
                  x={x}
                  y={y}
                  fontSize={radius * 1.4}
                  textAnchor="middle"
                  dominantBaseline="central"
                >
                  {op.type.slice(3)}
                </text>
              </g>
            );
          }
        }
      })}
    </g>
  );
}

function Scene({ analysis, step }: { analysis: Analysis; step: number }) {
  const { cell, chosen, lattices, image, palette, wenpu_draft } = analysis;
  const candidate = chosen === null ? null : lattices[chosen];
  const quad = isQuad(cell?.quad) ? cell.quad : undefined;
  const lines = candidate
    ? latticeLines(image, candidate.a, candidate.b, quad?.[0])
    : [];
  const points = quad?.map((p) => p.join(",")).join(" ");
  const unit = cell && serviceUrl(cell.image);
  const band = analysis.composition === "frieze";
  const descriptions = [
    "从框选拉正后的工作图开始。",
    lines.length ? "沿重复方向观察晶格间距。" : "未找到可用晶格，保留原图。",
    points
      ? "高亮区域是一个循环单元。"
      : unit
        ? "工作图没有单元坐标，单独展示提取结果。"
        : "未提取到循环单元。",
    analysis.symmetry?.ops.length
      ? "数字为旋转次数，实线为镜像轴，虚线为滑移轴。"
      : "未检出可靠的旋转中心或对称轴。",
    !unit
      ? "缺少循环单元，跳过平铺。"
      : band
        ? "把带饰转正，只沿水平方向重复。"
        : "将提取的单元沿边缘重复铺开。",
    palette.length ? "色名为最接近的传统色名。" : "未提取到配色。",
    "生成纹谱后可以进入工作台编辑。",
  ];
  return (
    <>
      <div className="az-scene" data-step={step + 1}>
        <div className="az-stage">
          <img src={workImage(analysis)} alt="X 光工作图" />
          <svg
            className="az-overlay"
            viewBox={`0 0 ${image.width} ${image.height}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {step === 0 && (
              <rect
                className="az-outline"
                width="100%"
                height="100%"
                pathLength="1"
              />
            )}
            {step >= 1 && step <= 2 && (
              <g className="az-scan">
                {lines.map(([x1, y1, x2, y2]) => (
                  <line
                    key={`${x1},${y1},${x2},${y2}`}
                    x1={x1}
                    x2={x2}
                    y1={y1}
                    y2={y2}
                  />
                ))}
              </g>
            )}
            {step === 2 && points && (
              <polygon className="az-highlight" points={points} />
            )}
            {step === 3 && <Symmetry analysis={analysis} />}
          </svg>
          {unit && step === 2 && !points && (
            <img className="az-unit" alt="提取的单元" src={unit} />
          )}
          {unit && cell && step >= 4 && (
            <div
              className="az-tiles"
              role="img"
              aria-label="循环单元平铺预览"
              style={{
                backgroundImage: `url("${unit}")`,
                ...(band
                  ? {
                      backgroundRepeat: "repeat-x",
                      backgroundColor: "var(--soft)",
                      backgroundSize:
                        image.width / image.height >
                        (3 * cell.width) / cell.height
                          ? "auto 100%"
                          : "33.3333% auto",
                    }
                  : {
                      backgroundSize:
                        cell.width >= cell.height
                          ? "33.3333% auto"
                          : "auto 33.3333%",
                    }),
              }}
            >
              {step === 4 && (
                <img className="az-unit" src={unit} alt="浮起的单元" />
              )}
            </div>
          )}
        </div>
        {step === 5 && (
          <ul className="az-fan">
            {palette.map((s, i) => (
              <li key={s.hex} style={{ animationDelay: `${i * 55}ms` }}>
                <i style={{ backgroundColor: s.hex }} />
                {s.name ? (s.approx ? "近似 · " : "") + s.name : s.hex}
              </li>
            ))}
          </ul>
        )}
        {step === last && (
          <section aria-label="纹谱草稿文本">
            <pre>{toText(wenpu_draft)}</pre>
          </section>
        )}
      </div>
      <p className="az-meta" aria-live="polite">
        {step + 1} / {steps.length}　{steps[step]} · {descriptions[step]}
      </p>
    </>
  );
}

export function Xray({ analysis }: { analysis: Analysis }) {
  const [step, setStep] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!playing || paused || step === last) return;
    const id = window.setTimeout(() => setStep(step + 1), 1550);
    return () => window.clearTimeout(id);
  }, [step, playing, paused]);

  function go(next: number, auto = false) {
    setPlaying(auto);
    setPaused(false);
    setStep(next);
  }
  function start() {
    go(0, !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  }
  const running = playing && step !== last;
  if (step < 0)
    return (
      <div className="az-actions">
        <Button onClick={start}>播放 X 光</Button>
        <span>用七步看懂纹样的重复结构、对称和配色。</span>
      </div>
    );
  return (
    <Panel compact className="az-xray">
      <div className="az-actions">
        <h2>纹样 X 光</h2>
        <Button disabled={step === 0} onClick={() => go(step - 1)}>
          上一步
        </Button>
        {step !== last && (
          <Button
            variant="primary"
            onClick={() => {
              if (!running) go(step, true);
              else setPaused(!paused);
            }}
          >
            {running && !paused ? "暂停" : "继续播放"}
          </Button>
        )}
        <Button disabled={step === last} onClick={() => go(step + 1)}>
          下一步
        </Button>
        {step !== last && <Button onClick={() => go(last)}>跳到纹谱</Button>}
        <Button onClick={start}>重播</Button>
        <Button onClick={() => go(-1)}>收起 X 光</Button>
      </div>
      <div className="az-playback" data-paused={paused}>
        <Scene analysis={analysis} step={step} />
      </div>
    </Panel>
  );
}
