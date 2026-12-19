import type { Wenpu } from "@wenaissance/contracts";
import { isCheckerMessage } from "./prompt.ts";

// 只提示字段格式。图层和目标值仍由模型根据原谱与用户指令填写。
const formats = [
  {
    matches: /带心|\bset_centered\b/i,
    text: '设置带心用 set_centered，centered 为布尔值。{"ops":[{"op":"set_centered","layer":"图层id","centered":false}]}',
  },
  {
    matches: /不透明度|\bopacity\b/i,
    text: '调不透明度用 set_layer，opacity 是 0 到 1 的数值，百分数除以 100。{"ops":[{"op":"set_layer","layer":"图层id","opacity":0.75}]}',
  },
  {
    matches: /对称群|[二三四六]重旋转|群名|\bset_group\b/i,
    text: '修改对称群用 set_group，填写实际群名。{"ops":[{"op":"set_group","layer":"图层id","group":"群名"}]}',
  },
];

function layerFormat(
  instruction: string,
  layers: Wenpu["layers"],
): string | undefined {
  // 多步或否定指令沿用通用格式，避免只强调其中一步。
  const action = instruction
    .trim()
    .replace(/[。！？!?]+$/, "")
    .replace(/[，,]\s*(?:其余|其他|其它)(?:都)?(?:保持)?(?:不变|原样)$/, "");
  if (
    /[，,、。！？!?；;]/.test(action) ||
    /不要|不改|不变|别改|保持|禁止|无需|然后|同时|并|再把|顺便|以及|等分|错行/.test(
      action,
    )
  )
    return;
  const selected = formats.filter(({ matches }) => matches.test(instruction));
  if (selected.length !== 1) return;
  // 解纹页点选母题后，剪影和母题是两层。仅对原谱已有的图层提供名称对应关系。
  let hint = selected[0].text;
  const motifs = layers.find((l) => l.id === "motifs");
  if (
    motifs &&
    motifs.type !== "fill" &&
    /母题(?:图)?层/.test(instruction) &&
    !layers.some((l) => l.id === "母题层" || l.id === "母题图层")
  ) {
    hint += "当前母题层的图层 id 为 motifs。";
    if (motifs.type === "wallpaper" && /[二三四六]重旋转/.test(instruction)) {
      hint +=
        "四方连续的纯旋转群 p2、p3、p4、p6 分别表示二、三、四、六重旋转。";
    }
  }
  return `改纹要求：${instruction}\n请执行改纹要求，只输出包含 ops 的 JSON，不要 note，不要解释，不要复述。按原谱的真实图层 id 和目标值填写。${hint}`;
}

export function editFormat(instruction: string, layers: Wenpu["layers"]) {
  // 较长的说明、已有操作和多行输入保留原样，不复制到首轮末尾。
  if (
    !instruction.trim() ||
    instruction.length > 160 ||
    /[\r\n{}[\]]|```/.test(instruction) ||
    isCheckerMessage({ role: "user", content: instruction })
  )
    return;
  return (
    layerFormat(instruction, layers) ??
    `改纹要求：${instruction}\n请执行改纹要求，按原谱的真实 id 和目标值填写，只输出 JSON，不要 note，不要解释，不要复述。操作格式示意 {"ops":[{"op":"操作名","参数名":"参数值"}]}。若要求整份保持不变则返回空操作。`
  );
}
