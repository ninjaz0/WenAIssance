import { Panel } from "@wenaissance/ui";
import { Link } from "react-router";
import type { FeatureRoute } from "../../app/shell";

function About() {
  return (
    <Panel>
      <p className="text-sm">纹艺复兴　/　开发预览</p>
      <h1 className="my-5 text-4xl font-semibold">关于与合规</h1>
      <div className="max-w-3xl space-y-6 leading-8">
        <p>
          从纹样到面料，观察同一块布在平铺和折叠时的变化。前往
          <Link to="/garment/demo" className="underline underline-offset-4">
            着纹示例
          </Link>
          ，拖动开合度，看看褶里藏着什么。
        </p>
        <section>
          <h2 className="font-semibold text-xl">示例与使用范围</h2>
          <p>
            方巾和马面裙是团队自建的数字模板。当前花纹由程序绘制，未复制馆藏图片。尺寸、色彩和褶皱用于设计演示，实物印花、打褶和缝制前需另行打样。示例导出包含说明栏，SVG
            保留矢量路径。
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-xl">来源与许可</h2>
          <p>
            知识条目保留出处，草稿不展示文化寓意。可参阅
            <a
              className="underline"
              href="https://www.dpm.org.cn/lemmas/245233.html"
            >
              故宫博物院《回纹》
            </a>
            。引用资料不代表获得原图使用许可。发布作品前请另行核对所用素材的许可与署名要求。
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-xl">AI 辅助设计</h2>
          <p>
            AI
            参与了程序、示意纹样代码及说明文字的起草。当前着纹示例在浏览器内完成排布和预览，无需上传图片。下载的排布图同时带有可见标注和文件内的
            AI 使用说明。
          </p>
        </section>
        <details className="text-sm">
          <summary>开发信息</summary>C · @llllllgc ·
          docs/tasks/C-garment-card.md
        </details>
      </div>
    </Panel>
  );
}
export default [
  { path: "/about", Component: About, nav: { label: "关于与合规", order: 70 } },
] satisfies FeatureRoute[];
