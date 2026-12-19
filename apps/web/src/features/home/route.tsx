import { type ReactNode, useRef } from "react";
import { Link } from "react-router";
import type { FeatureRoute } from "../../app/shell";
import { useStageScenes } from "../../app/stage";
import { measureScenes } from "./scenes";
import "./style.css";

function Arrow() {
  return (
    <span className="hm-arrow" aria-hidden="true">
      →
    </span>
  );
}

// 一屏一段。scene 对应 field.ts 里的关键帧，side 是文字所在的一侧，图形在另一侧。
function Scene({
  scene,
  side,
  className = "",
  children,
}: {
  scene: number;
  side: "left" | "right" | "center";
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={`hm-scene ${className}`}
      data-scene={scene}
      data-side={side}
    >
      <div className="hm-copy">{children}</div>
    </section>
  );
}

function Step({
  index,
  name,
  title,
  to,
  action,
  children,
}: {
  index: string;
  name: string;
  title: string;
  to: string;
  action: string;
  children: ReactNode;
}) {
  return (
    <>
      <p className="hm-label">
        {index} · {name}
      </p>
      <h2>{title}</h2>
      <p className="hm-body">{children}</p>
      <Link to={to} className="hm-ghost">
        {action}
        <Arrow />
      </Link>
    </>
  );
}

function Home() {
  const page = useRef<HTMLDivElement>(null);
  // 粒子画布由外壳持有，入口页只交出各段的位置。
  useStageScenes(page, measureScenes, ".hm-copy");
  return (
    <div className="hm-page" ref={page}>
      <Scene scene={0} side="left" className="hm-hero">
        <p className="hm-label hm-rise">纹艺复兴 · WenAIssance</p>
        <h1 className="hm-rise">
          拍一张纹样，
          <br />
          带走一套设计
        </h1>
        <p className="hm-body hm-rise">
          把照片里的纹样变成可编辑的<span>「纹谱」。</span>
          换一组颜色，转一片花瓣，再把新花样铺到方巾或马面裙上。
        </p>
        <div className="hm-actions hm-rise">
          <Link to="/analyze" className="hm-pill">
            上传或拍照
          </Link>
          <Link to="/workbench/demo" className="hm-ghost">
            打开示例工作台
            <Arrow />
          </Link>
        </div>
      </Scene>

      <Scene scene={1} side="right">
        <h2>
          每一张纹样，
          <br />
          都是一份可以改的谱
        </h2>
        <p className="hm-label">纹谱</p>
        <p className="hm-body">
          纹谱记下母题、骨式、配色和花回，像乐谱记下旋律。读懂了谱，就能在原来的规矩里写出新的变奏。
        </p>
      </Scene>

      <Scene scene={2} side="center" className="hm-fragments">
        <p>照片拍斜了，颜色褪了，折痕把一朵花分成了两半。</p>
        <p>解纹，就是从碎片里把规律找回来。</p>
      </Scene>

      <Scene scene={3} side="right">
        <Step
          index="01"
          name="解纹"
          title="给纹样拍一张 X 光"
          to="/analyze"
          action="去解纹"
        >
          认出母题和构成类型，找出重复网格和对称，复原一个循环单元，再把颜色归成色卡。
        </Step>
      </Scene>

      {/* 创纹占两屏：文字停在原处，背后的团花从十二折换成六折。 */}
      <section className="hm-scene hm-tall" data-side="left">
        <span className="hm-mark" data-scene={4} />
        <span className="hm-mark" data-scene={5} />
        <div className="hm-stick">
          <div className="hm-copy">
            <Step
              index="02"
              name="创纹"
              title="在骨架上改出新花样"
              to="/workbench/demo"
              action="打开示例工作台"
            >
              拖动换骨式、换颜色、换密度，或者用一句话让 AI
              改。每一步改动都由检查器把关。
            </Step>
          </div>
        </div>
      </section>

      <Scene scene={6} side="right">
        <Step
          index="03"
          name="着纹"
          title="穿上身看看"
          to="/garment/demo"
          action="看着纹示例"
        >
          把纹样落到方巾和马面裙上。拉开褶，露出藏在褶里的第二套纹样。
        </Step>
      </Scene>

      <Scene scene={7} side="center" className="hm-final">
        <h2>从一张照片开始</h2>
        <Link to="/analyze" className="hm-pill">
          上传或拍照
        </Link>
      </Scene>

      <footer className="hm-foot">
        <span>纹艺复兴 · WenAIssance</span>
      </footer>
    </div>
  );
}

export default [{ path: "/", Component: Home }] satisfies FeatureRoute[];
