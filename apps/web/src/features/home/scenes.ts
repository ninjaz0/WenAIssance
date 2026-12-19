import { adapt, keyframes, smoothstep } from "../../app/field/field";
import type { Scenes } from "../../app/field/stage";

/** 只在排版变化时测量。单栏时把每一幕的图形放在导航与正文之间。 */
export function measureScenes(
  page: HTMLElement,
  width: number,
  height: number,
): Scenes {
  const stacked =
    getComputedStyle(page).getPropertyValue("--hm-stacked").trim() === "1";
  const markers = Array.from(
    page.querySelectorAll<HTMLElement>("[data-scene]"),
  );
  const anchors = markers.map((el) => {
    const box = el.getBoundingClientRect();
    return box.top + window.scrollY + box.height / 2;
  });
  const frames = markers.map((marker) => {
    const frame = keyframes[Number(marker.dataset.scene)];
    if (!stacked) return adapt(frame, width / height);
    const copy = marker
      .closest(".hm-scene")
      ?.querySelector<HTMLElement>(".hm-copy");
    const padding = copy?.parentElement
      ? Number.parseFloat(getComputedStyle(copy.parentElement).paddingBottom)
      : 0;
    return adapt(frame, width / height, {
      top: Math.max(64 / height, 0.1),
      bottom: 1 - ((copy?.offsetHeight ?? 0) + padding + 20) / height,
    });
  });
  const captions = Array.from(
    page.querySelectorAll<HTMLElement>(".hm-scene"),
    (el) => {
      const box = el.getBoundingClientRect();
      const top = window.scrollY + box.top;
      const start = top + Math.min(height, box.height) / 2;
      const end = Math.max(start, top + box.height - height / 2);
      const shortTravel = stacked || el.classList.contains("hm-final");
      return {
        copy: el.querySelector<HTMLElement>(".hm-copy"),
        start,
        end,
        shortTravel,
      };
    },
  );

  // 创纹段的文字在两个锚点之间吸顶，其他段落只有一个中心点。
  function updateCopy(scroll: number, target: number, motion: boolean) {
    for (const { copy, start, end, shortTravel } of captions) {
      if (!copy) continue;
      const offset = (y: number) =>
        Math.min(0, y - start) + Math.max(0, y - end);
      const distance = offset(scroll + height / 2);
      const fade = motion
        ? smoothstep(
            0.12,
            shortTravel ? 0.34 : 0.43,
            Math.abs(distance) / height,
          )
        : 0;
      // 上下构图只让文案短距离升降，避免文字和图形在过渡时相撞。
      const shift =
        offset(target + height / 2) - distance * (shortTravel ? 0.12 : 1);
      copy.style.transform =
        motion && fade < 1 && shift ? `translateY(${shift}px)` : "";
      copy.style.opacity = fade ? String(1 - fade) : "";
      copy.style.pointerEvents = fade > 0.98 ? "none" : "";
    }
  }
  return { anchors, frames, stacked, updateCopy };
}
