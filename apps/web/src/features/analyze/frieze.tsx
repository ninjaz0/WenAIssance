import type { Analysis } from "@wenaissance/contracts";
import { Panel } from "@wenaissance/ui";
import { serviceUrl } from "./api";

/** 预览和纹谱一样将带饰转正。镜像轴的方向相对工作图中的带向判读。 */
export function FriezeInfo({ analysis }: { analysis: Analysis }) {
  const { chosen, lattices, cell, symmetry } = analysis;
  if (analysis.composition !== "frieze" || !cell || chosen === null)
    return null;
  const [x, y] = lattices[chosen].a;
  const length = Math.hypot(x, y);
  const angle = (((Math.atan2(y, x) * 180) / Math.PI + 270) % 180) - 90;
  const direction =
    Math.abs(angle) < 1
      ? "水平"
      : Math.abs(Math.abs(angle) - 90) < 1
        ? "竖直"
        : `向${angle > 0 ? "下" : "上"}倾斜 ${Math.abs(angle).toFixed(1)}°`;
  const scores = symmetry?.ops.map((op) => {
    let label = "半转";
    if (op.type === "glide") label = "沿带滑移半周期";
    if (op.type === "mirror") {
      const [dx, dy] = op.axis.dir;
      label =
        Math.abs(dx * x + dy * y) > (length * Math.hypot(dx, dy)) / 2
          ? "平行镜像"
          : "垂直镜像";
    }
    return `${label} ${op.score.toFixed(2)}`;
  });
  return (
    <Panel compact>
      <strong>
        带饰预览 · {direction}重复，每周期 {length.toFixed(1)} 像素
      </strong>
      <div
        role="img"
        aria-label="带饰转正后连续三个周期"
        style={{
          aspectRatio: `${3 * cell.width} / ${cell.height}`,
          maxWidth: `${(3 * cell.width * 150) / cell.height}px`,
          margin: "12px auto",
          backgroundImage: `url("${serviceUrl(cell.image)}")`,
          backgroundRepeat: "repeat-x",
          backgroundSize: "33.3333% 100%",
        }}
      />
      <p className="az-meta">
        {scores?.length ? `对称操作得分 · ${scores.join(" · ")}。` : ""}
        {symmetry?.group && symmetry.group !== "p1"
          ? `工作台将用基本区域按 ${symmetry.group} 展开带饰。`
          : "工作台将完整单元沿带向平移。"}
      </p>
    </Panel>
  );
}
