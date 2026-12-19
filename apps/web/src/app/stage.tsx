import { type RefObject, useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { attachScenes, goto, mountStage, type Scenes } from "./field/stage";

/** 固定在所有页面背后的粒子画布。换页时不卸载，粒子从旧构图飞到新构图。 */
export function Stage() {
  const ref = useRef<HTMLCanvasElement>(null);
  const { pathname } = useLocation();
  const initial = useRef(pathname);
  useEffect(() => {
    const canvas = ref.current;
    // 测试环境没有 matchMedia 和画布，跳过即可。
    if (!canvas || typeof window.matchMedia !== "function") return;
    try {
      return mountStage(canvas, initial.current);
    } catch (error) {
      console.warn("粒子背景初始化失败", error);
    }
  }, []);
  // 点击链接时外壳已提前切换；浏览器前进后退和程序跳转在这里补上。
  useEffect(() => goto(pathname), [pathname]);
  return (
    <div className="st-field" aria-hidden="true">
      <canvas ref={ref} />
    </div>
  );
}

/** 入口页把滚动分段交给粒子舞台。observe 选出尺寸变化时需要重新测量的元素。 */
export function useStageScenes(
  page: RefObject<HTMLElement | null>,
  measure: (page: HTMLElement, width: number, height: number) => Scenes,
  observe: string,
) {
  useEffect(() => {
    const root = page.current;
    if (!root) return;
    return attachScenes({
      measure: (width, height) => measure(root, width, height),
      observe: [root, ...root.querySelectorAll(observe)],
    });
  }, [page, measure, observe]);
}
