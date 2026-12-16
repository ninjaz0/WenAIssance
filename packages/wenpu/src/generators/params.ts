export const wanStyles = {
  linked: {
    name: "错行直连",
    arm: { label: "折后主笔长", min: 14, max: 25, defaultValue: 25 },
  },
  framed: {
    name: "细框方格",
    arm: { label: "第一折长度", min: 14, max: 26, defaultValue: 25 },
  },
  legacy: {
    name: "旧版回折",
    arm: { label: "第一折长度", min: 14, max: 26, defaultValue: 20 },
  },
} as const;

export const wanStroke = {
  label: "笔画宽度",
  min: 3,
  max: 10,
  defaultValue: 8,
} as const;

// 旧谱没有形制字段，读取时保持原排法。显式传入未知形制仍按直连绘制。
export function wanStyle(value: unknown) {
  if (value === undefined || value === "legacy") return "legacy";
  return value === "framed" ? "framed" : "linked";
}

export const newWanParams = {
  style: "linked",
  arm: wanStyles.linked.arm.defaultValue,
  stroke: wanStroke.defaultValue,
} as const;

export const ruyiParams = {
  peak: { label: "中瓣高度", min: 16, max: 28, defaultValue: 22 },
  stroke: { label: "肩部笔宽", min: 6, max: 10, defaultValue: 9 },
} as const;

export function paramValue(
  value: unknown,
  {
    min,
    max,
    defaultValue,
  }: { min: number; max: number; defaultValue: number },
) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : defaultValue;
}
