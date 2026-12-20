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
          想先看效果，可以直接打开
          <Link to="/garment/demo" className="underline underline-offset-4">
            着纹示例
          </Link>
          ，拖动开合度，观察褶里纹样。使用内置试样无需上传图片。
        </p>
        <section>
          <h2 className="font-semibold text-xl">上传前请先裁图</h2>
          <p>
            点击识纹或解纹时，浏览器会把整张处理后的图片和选区发送给视觉服务。框选只决定分析范围。请在设备上先裁掉人脸、姓名和其他隐私信息，只使用有权处理的素材。
          </p>
          <p>
            解纹服务不另存上传原图，但会保存工作图、花回、证据图、母题和分析缓存。工作图可能包含整幅画面，知道文件地址的人可直接查看这些图片。服务目前没有自动清理期限。
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-xl">哪些步骤使用 AI</h2>
          <p>
            单独解纹无需调用大模型。识纹命中缓存时复用已有结果，否则可能将选区或缩放后的整图交给独立识纹服务或第三方视觉模型。AI
            生成的候选仅供参考，检索到的馆藏可供比对。对话改纹和以意生纹会将指令、纹谱摘要或相关条目等发给配置的文字模型，请勿输入隐私信息。
          </p>
          <p>
            AI 参与了程序、示意纹样与说明文字的起草。设计卡 PNG 和排布图
            PNG、SVG 的画面与文件元数据均标注“AI 辅助设计”。
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-xl">谁能看到设计</h2>
          <p>
            可编辑设计保存在当前浏览器。访问码只用于当前标签页的会话，不保护已生成的分享链接。点击“保存并生成只读链接”后，服务才会保存一份分享快照。任何获得链接的人都能读取整份快照，包括纹谱、配图及其元数据、来源、操作记录和已有的
            AI 识纹摘要。
          </p>
          <p>
            修改或清除浏览器里的设计不会更新或删除分享快照。分享链接目前不会自动失效，也没有自助撤回入口。分享前请确认内容和使用许可。
          </p>
        </section>
        <section>
          <h2 className="font-semibold text-xl">来源与许可</h2>
          <p>
            五张精选图来自大都会艺术博物馆，馆藏清单标注为
            CC0。知识条目保留出处，草稿不展示文化寓意。可参阅
            <a
              className="underline"
              href="https://www.dpm.org.cn/lemmas/245233.html"
              rel="noreferrer"
            >
              故宫博物院《回纹》
            </a>
            。引用资料不代表获得原图使用许可。发布作品前请另行核对所用素材的许可与署名要求。
          </p>
          <p>
            方巾和马面裙是团队自建的数字模板。颜色、尺寸与褶皱仅作示意，实物印花、打褶和缝制前需另行打样。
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
export default [{ path: "/about", Component: About }] satisfies FeatureRoute[];
