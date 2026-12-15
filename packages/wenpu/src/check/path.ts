import type { Point } from "../types.ts";

// SVG 椭圆弧的端点参数转中心参数，先在单位圆坐标求圆心。
function arc(
  from: Point,
  to: Point,
  rx: number,
  ry: number,
  degrees: number,
  large: number,
  sweep: number,
): Point[] {
  if (!rx || !ry || (from[0] === to[0] && from[1] === to[1])) return [to];
  const angle = (degrees * Math.PI) / 180,
    c = Math.cos(angle),
    s = Math.sin(angle);
  const dx = (from[0] - to[0]) / 2,
    dy = (from[1] - to[1]) / 2;
  const a = c * dx + s * dy,
    b = -s * dx + c * dy;
  const factor = Math.max(1, Math.hypot(a / rx, b / ry));
  rx = Math.abs(rx) * factor;
  ry = Math.abs(ry) * factor;
  const x = a / rx,
    y = b / ry;
  const k =
    (large === sweep ? -1 : 1) *
    Math.sqrt(Math.max(0, 1 / (x * x + y * y) - 1));
  const cx = k * y,
    cy = -k * x;
  const start = Math.atan2(y - cy, x - cx);
  let delta = Math.atan2(-y - cy, -x - cx) - start;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  const count = Math.max(1, Math.ceil(Math.abs(delta) * 16));
  return Array.from({ length: count }, (_, i) => {
    const t = start + (delta * (i + 1)) / count;
    const u = rx * (cx + Math.cos(t)),
      v = ry * (cy + Math.sin(t));
    return [
      c * u - s * v + (from[0] + to[0]) / 2,
      s * u + c * v + (from[1] + to[1]) / 2,
    ];
  });
}

// 路径按母题缓存，展开实例仅变换折线顶点。填充时开放子路径也闭合。
export function flatten(d: string): Point[][] {
  const tokens =
    d.match(/[a-z]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/gi) ?? [];
  const paths: Point[][] = [];
  let path: Point[] = [],
    i = 0,
    cmd = "",
    last = "";
  let current: Point = [0, 0],
    control: Point = current;
  function number() {
    return Number(tokens[i++]);
  }
  function point(relative: boolean): Point {
    return [
      number() + (relative ? current[0] : 0),
      number() + (relative ? current[1] : 0),
    ];
  }
  while (i < tokens.length) {
    if (/^[a-z]$/i.test(tokens[i])) cmd = tokens[i++];
    const kind = cmd.toUpperCase(),
      relative = cmd !== kind;
    const [x, y] = current;
    let end: Point;
    switch (kind) {
      case "Z":
        current = path[0] ?? current;
        cmd = "";
        last = kind;
        continue;
      case "M":
        end = point(relative);
        path = [];
        paths.push(path);
        cmd = relative ? "l" : "L";
        break;
      case "L":
        end = point(relative);
        break;
      case "H":
        end = [number() + (relative ? x : 0), y];
        break;
      case "V":
        end = [x, number() + (relative ? y : 0)];
        break;
      case "Q":
      case "T":
      case "C":
      case "S": {
        const cubic = kind === "C" || kind === "S";
        const reflect = cubic
          ? last === "C" || last === "S"
          : last === "T" || last === "Q";
        const p: Point =
          kind === "C" || kind === "Q"
            ? point(relative)
            : reflect
              ? [2 * x - control[0], 2 * y - control[1]]
              : current;
        control = cubic ? point(relative) : p;
        end = point(relative);
        for (let k = 1; k < 16; k++) {
          const t = k / 16,
            u = 1 - t;
          const coord = (axis: number) =>
            cubic
              ? u ** 3 * current[axis] +
                3 * u * u * t * p[axis] +
                3 * u * t * t * control[axis] +
                t ** 3 * end[axis]
              : u * u * current[axis] + 2 * u * t * p[axis] + t * t * end[axis];
          path.push([coord(0), coord(1)]);
        }
        break;
      }
      case "A": {
        const rx = number(),
          ry = number(),
          rot = number(),
          large = number(),
          sweep = number();
        end = point(relative);
        path.push(...arc(current, end, rx, ry, rot, large, sweep).slice(0, -1));
        break;
      }
      default:
        return [];
    }
    if (!end.every(Number.isFinite)) return [];
    path.push(end);
    current = end;
    last = kind;
  }
  return paths;
}
