import type { ComponentType } from "react";
import { Link, Route, Routes, useMatch } from "react-router";
export interface FeatureRoute {
  path: string;
  Component: ComponentType;
  nav: { label: string; order: number; href?: string };
}
const modules = import.meta.glob<FeatureRoute[]>("../features/*/route.tsx", {
  eager: true,
  import: "default",
});
export const routes = Object.values(modules)
  .flat()
  .sort((a, b) => a.nav.order - b.nav.order);
function NavigationLink({ path, nav }: FeatureRoute) {
  const active = useMatch(path);
  return (
    <Link to={nav.href ?? path} aria-current={active ? "page" : undefined}>
      {nav.label}
    </Link>
  );
}
export function Shell() {
  return (
    <>
      <header>
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-6 px-6 py-5">
          <strong className="text-2xl tracking-widest">纹艺复兴</strong>
          <nav aria-label="主导航" className="flex flex-wrap">
            {routes.map((route) => (
              <NavigationLink key={route.path} {...route} />
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-12">
        <Routes>
          {routes.map(({ path, Component }) => (
            <Route key={path} path={path} Component={Component} />
          ))}
          <Route path="*" element={<Link to="/">页面不存在，返回入口</Link>} />
        </Routes>
      </main>
    </>
  );
}
