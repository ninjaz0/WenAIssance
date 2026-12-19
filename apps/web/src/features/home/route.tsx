import { useId } from "react";
import { Link } from "react-router";
import type { FeatureRoute } from "../../app/shell";
import "./style.css";

const steps = [
  {
    name: "识纹",
    text: "认出母题和构成类型，列出相似馆藏，知识条目附出处。",
    to: "/analyze",
    action: "上传图片",
  },
  {
    name: "解纹",
    text: "纹样 X 光：找出重复网格和对称，复原循环单元，提取色卡。",
    to: "/analyze",
    action: "试用精选图",
  },
  {
    name: "创纹",
    text: "拖动换骨式、换色、换密度，或用一句话让 AI 改，检查器把关。",
    to: "/workbench/demo",
    action: "示例工作台",
  },
  {
    name: "着纹",
    text: "落到方巾和马面裙上，拉开褶，露出褶里的第二套纹样。",
    to: "/garment/demo",
    action: "着纹示例",
  },
  {
    name: "成册",
    text: "生成设计卡，带纹样来源与 AI 使用说明，可下载分享。",
    to: "/card/demo",
    action: "设计卡示例",
  },
];

// 回纹铺满画面，右半叠上晶格和一个循环单元，示意“解纹”。
function Hero() {
  // useId 可能含有不能直接写进 url(#…) 的字符。
  const id = `hm${useId().replace(/[^\w-]/g, "")}`;
  const tile = `${id}-tile`;
  const grid = `${id}-grid`;
  return (
    <figure className="hm-figure">
      <svg viewBox="0 0 320 320" aria-hidden="true">
        <defs>
          <pattern
            id={tile}
            width="40"
            height="40"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M6 34V6H34V30H14V14H26V22H20"
              fill="none"
              stroke="var(--ink)"
              strokeWidth="3"
            />
          </pattern>
          <pattern
            id={grid}
            width="40"
            height="40"
            patternUnits="userSpaceOnUse"
          >
            <path d="M0 0H40M0 0V40" fill="none" className="hm-lattice" />
          </pattern>
        </defs>
        <rect width="320" height="320" fill="var(--surface)" />
        <rect width="320" height="320" fill={`url(#${tile})`} opacity="0.85" />
        <rect x="160" width="160" height="320" className="hm-xray" />
        <rect x="160" width="160" height="320" fill={`url(#${grid})`} />
        <rect x="200" y="120" width="40" height="40" className="hm-cell" />
        <line x1="160" y1="0" x2="160" y2="320" className="hm-split" />
      </svg>
      <figcaption>
        解纹示意：左边是纹样，右边叠上重复网格，红框是一个循环单元。
      </figcaption>
    </figure>
  );
}

function Home() {
  return (
    <div className="hm-page">
      <section className="hm-hero">
        <div>
          <p className="hm-kicker">纹艺复兴　WenAIssance</p>
          <h1>拍一张纹样，带走一套设计</h1>
          <p className="hm-lead">
            复兴，不是复刻。从一张纹样照片里算出重复网格和对称结构，提取成可编辑的“纹谱”，再改出新设计，落到方巾和马面裙上。
          </p>
          <div className="hm-actions">
            <Link to="/analyze" className="ui-button" data-variant="primary">
              上传或拍照
            </Link>
            <Link
              to="/workbench/demo"
              className="ui-button"
              data-variant="outline"
            >
              打开示例工作台
            </Link>
          </div>
          <p className="hm-note">
            没有手边的布样？识纹页备有大都会艺术博物馆开放馆藏（CC0）的精选图，点“试用精选图”即可。
          </p>
        </div>
        <Hero />
      </section>
      <section aria-labelledby="hm-steps">
        <h2 id="hm-steps">五步主流程</h2>
        <ol className="hm-steps">
          {steps.map((step) => (
            <li key={step.name}>
              <h3>{step.name}</h3>
              <p>{step.text}</p>
              <Link to={step.to}>{step.action} →</Link>
            </li>
          ))}
        </ol>
      </section>
      <p className="hm-foot">
        演示图片来自开放授权馆藏，知识条目经人工核验前不展示寓意。数据来源、许可和
        AI 使用情况见
        <Link to="/about">关于与合规</Link>。
      </p>
    </div>
  );
}

export default [
  { path: "/", Component: Home, nav: { label: "入口", order: 10 } },
] satisfies FeatureRoute[];
