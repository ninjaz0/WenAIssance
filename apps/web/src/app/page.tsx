import { type ComponentType, lazy, Suspense } from "react";

// 路由表立即注册，浏览器进入功能页时才下载实现。静态渲染须先等组件就绪。
export async function page(
  load: () => Promise<{ default: ComponentType }>,
  title: string,
) {
  if (import.meta.env.SSR) return (await load()).default;
  const Component = lazy(load);
  return function Page() {
    return (
      <Suspense fallback={<p role="status">正在载入{title}…</p>}>
        <Component />
      </Suspense>
    );
  };
}
