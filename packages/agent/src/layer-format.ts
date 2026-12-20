import type { Wenpu } from "@wenaissance/contracts";
import { isCheckerMessage } from "./prompt.ts";

// 只提示字段格式。图层和目标值仍由模型根据原谱与用户指令填写。
const formats = [
  {
    matches:
      /^(?:(?:开启|打开|启用|关闭|关掉|取消|开|关)带心(?:排列)?|带心(?:设为|改为)?(?:开启|关闭)|set_centered(?:true|false))$/i,
    text: '设置带心用 set_centered，centered 为布尔值。{"ops":[{"op":"set_centered","layer":"图层id","centered":false}]}',
  },
  {
    matches:
      /^(?:(?:调高|调低|提高|降低|调整)不透明度|(?:不透明度|opacity)(?:调整|提高|降低|调低|调高|设置|调|改|设)?[为成到]?\d+(?:\.\d+)?[%％]?)$/i,
    text: '调不透明度用 set_layer，opacity 是 0 到 1 的数值，百分数除以 100。{"ops":[{"op":"set_layer","layer":"图层id","opacity":0.75}]}',
  },
  {
    matches:
      /^(?:(?:修改|更改|切换)(?:对称群|群名)|(?:(?:对称群|群名)?(?:设置|切换|改|换|设)[成为到]|set_group)(?:[pcd][\dmg]+|[二三四六]重旋转(?:对称)?))$/i,
    text: '修改对称群用 set_group，填写实际群名。{"ops":[{"op":"set_group","layer":"图层id","group":"群名"}]}',
  },
];

function layerFormat(
  instruction: string,
  layers: Wenpu["layers"],
): string | undefined {
  // 仅去掉礼貌用语、图层称呼与常见结尾。剩余文本须完整匹配一个肯定动作，
  // 否则沿用通用格式，避免把“别动带心”等约束当成操作。
  const action = instruction
    .replace(/\s+/g, "")
    .replace(/[。！？!?]+$/, "")
    .replace(/[，,](?:其余|其他|其它)(?:都)?(?:保持)?(?:不变|原样)$/, "")
    .replace(/^请?(?:帮我)?[把将让给]?/, "")
    .replace(
      /^(?:(?:主纹?|母题|带饰|地纹|边饰|[a-z][\w-]*)图?层|main|motifs)的?/i,
      "",
    );
  const selected = formats.find(({ matches }) => matches.test(action));
  if (!selected) return;
  // 解纹页点选母题后，剪影和母题是两层。仅对原谱已有的图层提供名称对应关系。
  let hint = selected.text;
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
