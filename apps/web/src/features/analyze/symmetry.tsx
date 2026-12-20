// 对称判别明细：逐项列出服务返回的对称操作、操作得分和中心或轴；可人工纠正群名。
// 纠正只记在页面状态里，生成纹谱时写成设计的人工步骤，解纹结果里的算法推测保持原样。

import type { Analysis, Step } from "@wenaissance/contracts";
import { Button, Panel, Select } from "@wenaissance/ui";
import { useId } from "react";

type Symmetry = NonNullable<Analysis["symmetry"]>;
type Op = Symmetry["ops"][number];

const OP_NAME: Record<Op["type"], string> = {
  rot2: "2 次旋转",
  rot3: "3 次旋转",
  rot4: "4 次旋转",
  rot6: "6 次旋转",
  mirror: "镜像",
  glide: "滑移",
};
const ORDER: Op["type"][] = ["rot6", "rot4", "rot3", "rot2", "mirror", "glide"];

const point = ([x, y]: number[]) =>
  `(${Math.round(x ?? 0)}, ${Math.round(y ?? 0)})`;

/** 轴方向与水平线的夹角，0 到 180 度，顺时针为正（y 向下）。 */
export function axisAngle([dx, dy]: number[]): number {
  const deg = (Math.atan2(dy ?? 0, dx ?? 0) * 180) / Math.PI;
  const folded = ((Math.round(deg) % 180) + 180) % 180;
  return folded;
}

export function opPosition(op: Op): string {
  switch (op.type) {
    case "mirror":
    case "glide": {
      const angle = axisAngle(op.axis.dir);
      const name =
        angle === 0
          ? "，水平"
          : angle === 90
            ? "，竖直"
            : `，与水平成 ${angle}°`;
      return `轴过 ${point(op.axis.point)}${name}`;
    }
    default:
      return `中心 ${point(op.center)}`;
  }
}

/** 先按操作类型（高次旋转在前），同类按得分从高到低。不改原数组。 */
export function sortOps(ops: Op[]): Op[] {
  return [...ops].sort(
    (p, q) =>
      ORDER.indexOf(p.type) - ORDER.indexOf(q.type) || q.score - p.score,
  );
}

const RECT = ["p1", "p2", "pm", "pg", "pmm", "pmg", "pgg"];
const SQUARE = ["p4", "p4m", "p4g"];
const CENTERED = ["p1", "p2", "cm", "cmm"];
const HEX = ["p3", "p3m1", "p31m", "p6", "p6m"];
const FRIEZE = ["p1", "p11g", "p1m1", "p11m", "p2", "p2mg", "p2mm"];
const ROSETTE = [1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => [`C${n}`, `D${n}`]);
/** 单元高宽比与正方、六角花回的允许偏差（相对值）。 */
const RATIO_TOL = 0.05;

/**
 * 当前结果下可以人工指定的群，按纹谱引擎对单元的要求过滤：
 * 斜格只有 p1、p2；矩形格不带心，近正方时才可选 4 次群；
 * 菱形格（带心）可选 cm、cmm，高宽比近 √3 的六角格再加 3、6 次群；团花为 Cn、Dn；二方连续为 7 个带饰群。
 * 没有晶格也不是团花时返回空数组，不提供纠正。
 */
export function correctionOptions(analysis: Analysis): string[] {
  if (analysis.composition === "rosette") return ROSETTE;
  if (analysis.composition === "frieze") return FRIEZE;
  const lattice =
    analysis.chosen === null ? undefined : analysis.lattices[analysis.chosen];
  if (!lattice) return [];
  const { cell } = analysis;
  const ratio = cell
    ? cell.height / cell.width
    : Math.hypot(...lattice.b) / Math.hypot(...lattice.a);
  const near = (target: number) =>
    Number.isFinite(ratio) && Math.abs(ratio - target) <= target * RATIO_TOL;
  switch (lattice.kind) {
    case "oblique":
      return ["p1", "p2"];
    case "rect":
      return near(1) ? [...RECT, ...SQUARE] : RECT;
    default:
      return near(Math.sqrt(3)) ? [...CENTERED, ...HEX] : CENTERED;
  }
}

/** 纠正有效：与算法推测不同，且属于当前结果允许的群。 */
export function validCorrection(
  analysis: Analysis,
  group: string | null,
): group is string {
  return (
    !!group &&
    group !== analysis.symmetry?.group &&
    correctionOptions(analysis).includes(group)
  );
}

// 修订只改变人工判读。预览与设计记录都按草稿主层描述实际排布。
export function draftLayout({ wenpu_draft }: Analysis): string {
  const main = wenpu_draft.layers.find((layer) => layer.id === "main");
  if (!main || main.type === "fill") return "保留现有图层排布";
  if (main.type === "frieze") {
    if (main.items.some((item) => item.motif === "unit"))
      return `用基本区域按 ${main.group} 展开带饰`;
    if (main.group === "p1") return "将完整单元沿带向平移（p1）";
  }
  if (main.type === "wallpaper" && main.group === "p1")
    return "以整块循环单元按 p1 平铺";
  return `按主图层的 ${main.group} 群排布`;
}

/** 生成纹谱时写进设计的人工步骤。纠正无效时返回 null。 */
export function correctionStep(
  analysis: Analysis,
  group: string | null,
  at = new Date().toISOString(),
): Step | null {
  if (!validCorrection(analysis, group)) return null;
  const sym = analysis.symmetry;
  const guess = sym?.group
    ? `算法推测 ${sym.group}（群置信度 ${sym.confidence.toFixed(2)}）`
    : "算法未给出群名";
  return {
    at,
    actor: "human",
    action: "纠正对称群",
    model: null,
    note: `${guess}，人工改为 ${group}。解纹结果保留算法原判。纹谱草稿仍${draftLayout(analysis)}，图层群未改`,
  };
}

export function SymmetryPanel({
  analysis,
  correction = null,
  onCorrect,
  disabled = false,
}: {
  analysis: Analysis;
  correction?: string | null;
  onCorrect?: (group: string | null) => void;
  disabled?: boolean;
}) {
  const sym = analysis.symmetry;
  const options = correctionOptions(analysis).filter((g) => g !== sym?.group);
  const fixed = validCorrection(analysis, correction) ? correction : null;
  const selectId = useId();
  return (
    <Panel compact className="az-symmetry">
      <h2>对称判别</h2>
      {!sym ? (
        <p>
          {analysis.composition === "rosette" || analysis.lattices.length
            ? "没有检出可靠的对称，未给出推测。"
            : "没有晶格或团花结构，未做对称判别。"}
        </p>
      ) : (
        <>
          <p className="az-group">
            {sym.group ? (
              <>
                {fixed ? "算法推测" : "推测对称群"} <strong>{sym.group}</strong>
              </>
            ) : (
              "对称群判别不出来，不硬猜群名"
            )}
            {` · 群置信度 ${sym.confidence.toFixed(2)}`}
          </p>
          {sym.ops.length === 0 ? (
            <p>没有通过检验的旋转、镜像或滑移操作。</p>
          ) : (
            <div className="az-ops">
              <table>
                <caption>
                  算法检出的 {sym.ops.length} 项操作，坐标为工作图像素
                </caption>
                <thead>
                  <tr>
                    <th scope="col">操作</th>
                    <th scope="col">操作得分</th>
                    <th scope="col">位置</th>
                  </tr>
                </thead>
                <tbody>
                  {sortOps(sym.ops).map((op) => (
                    <tr key={JSON.stringify(op)}>
                      <th scope="row">{OP_NAME[op.type]}</th>
                      <td>{op.score.toFixed(2)}</td>
                      <td>{opPosition(op)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="az-hint">
            操作得分是图案经该操作变换后与自身的相关程度；群置信度表示整体判别离阈值有多远；二者都与晶格候选的得分无关。群名为推测，X
            光第 4 步会在工作图上画出这些中心和轴。
          </p>
        </>
      )}
      {onCorrect && options.length > 0 && (
        <div className="az-correct">
          <label htmlFor={selectId}>纠正对称群</label>
          <Select
            id={selectId}
            value={fixed ?? ""}
            disabled={disabled}
            onChange={(e) => onCorrect(e.currentTarget.value || null)}
          >
            <option value="">沿用算法推测（{sym?.group ?? "未判别"}）</option>
            {options.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </Select>
          {fixed && (
            <>
              <p className="az-revised" role="status" aria-label="对称群修订">
                人工修订：<strong>{fixed}</strong>
                {`。算法推测${sym?.group ? ` ${sym.group} ` : "未给出群名，"}保留在解纹结果中，生成纹谱时把这次修订记入设计步骤。草稿仍${draftLayout(analysis)}，不改图层的群。`}
              </p>
              <Button disabled={disabled} onClick={() => onCorrect(null)}>
                恢复算法推测
              </Button>
            </>
          )}
        </div>
      )}
    </Panel>
  );
}
