// 识纹写进设计的 AI 步骤。只在识纹成功、结果已通过契约校验并随设计保存时生成。

import type { Recognition, Step } from "@wenaissance/contracts";

/** 服务命中缓存时在 warnings 里写的提示（services/vision/app/core/cache.py 的 HIT_WARNING）。 */
const CACHE_HINT = "使用缓存结果";

export function recognitionCached(r: Recognition): boolean {
  return r.warnings?.some((w) => w.includes(CACHE_HINT)) ?? false;
}

/**
 * 一次识纹对应一条 AI 步骤。`at` 和 `model` 取识纹结果里实际调用模型的时间和模型名；
 * 命中缓存时模型并未重新调用，备注写明沿用的是哪次调用的结果。
 */
export function recognitionStep(r: Recognition): Step {
  const names = r.motifs.map((m) => m.name).join("、");
  const verdict = r.out_of_taxonomy
    ? `模型判断不在 24 类母题内${names ? `，表内相近参考 ${names} 不算命中` : ""}`
    : `母题候选 ${names}`;
  const origin = recognitionCached(r)
    ? `本次命中缓存，沿用 ${r.model.at} 调用模型的结果，未重新调用`
    : "本次实时调用模型";
  return {
    at: r.model.at,
    actor: "ai",
    action: "识纹",
    model: r.model.name,
    note: `${verdict}；母题、是否在表内和判断依据为 AI 生成；${origin}`,
  };
}
