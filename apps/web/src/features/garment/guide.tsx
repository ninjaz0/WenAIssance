import { useState } from "react";

const key = "wenai.garment.guide.v1";
const steps = [
  "选款式，再到纹样栏点小图试穿。",
  "轻点布面换纹样，拖动看背面。",
  "选配色和面料，点「生成设计卡」。",
];
function firstStep() {
  try {
    return localStorage.getItem(key) ? -1 : 0;
  } catch {
    return 0;
  }
}
export function Guide({ two }: { two: boolean }) {
  const [step, setStep] = useState(firstStep);
  function dismiss() {
    setStep(-1);
    try {
      localStorage.setItem(key, "done");
    } catch {
      /* 私密浏览下只在本次页面收起。 */
    }
  }
  return (
    <aside className="g-guide" aria-label="上手引导">
      {step < 0 ? (
        <button type="button" onClick={() => setStep(0)}>
          上手指南
        </button>
      ) : (
        <div>
          <b>
            上手指南　{step + 1} / {steps.length}
          </b>
          <button
            type="button"
            onClick={() =>
              step === steps.length - 1 ? dismiss() : setStep(step + 1)
            }
          >
            {step === steps.length - 1 ? "知道了" : "下一步"}
          </button>
          <button type="button" aria-label="收起引导" onClick={dismiss}>
            ×
          </button>
          <span aria-live="polite">
            {two && step === 1 ? "展开分区配套，更换各处纹样。" : steps[step]}
          </span>
        </div>
      )}
    </aside>
  );
}
