import { Button, Panel } from "@wenaissance/ui";
import { type ComponentType, lazy } from "react";

function LoadFailure() {
  return (
    <Panel role="alert">
      <p>暂时无法载入页面。请检查网络后重试，刷新会重置未另存的示例。</p>
      <Button onClick={() => window.location.reload()}>刷新重试</Button>
    </Panel>
  );
}

// 路由表立即注册，浏览器进入功能页时才下载实现。静态渲染须先等组件就绪。
export async function page(
  load: () => Promise<{ default: ComponentType }>,
  title: string,
) {
  if (import.meta.env.SSR) return (await load()).default;
  // 只拦截模块加载失败。部署换版后旧分块地址失效，刷新才能拿到新版入口。
  const Page = lazy(() => load().catch(() => ({ default: LoadFailure })));
  return Object.assign(Page, { displayName: title });
}
