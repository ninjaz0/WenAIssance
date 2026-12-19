import {
  type ComponentType,
  type RefObject,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  generatePath,
  Link,
  matchPath,
  matchRoutes,
  Route,
  Routes,
  useLocation,
  useMatch,
  useNavigate,
  useNavigationType,
} from "react-router";
import { canEditSlot, tryOnPath, workbenchUrl } from "./design-links";
import { goto } from "./field/stage";
import { createGlide, type Glide } from "./glide";
import { Stage } from "./stage";
import "./stage.css";
import "./skin.css";

export interface FeatureRoute {
  path: string;
  Component: ComponentType;
  /** 省略时只注册路由，不出现在主导航里。 */
  nav?: { label: string; order: number; href?: string };
}
type NavRoute = FeatureRoute & { nav: NonNullable<FeatureRoute["nav"]> };
const modules = import.meta.glob<FeatureRoute[]>("../features/*/route.tsx", {
  eager: true,
  import: "default",
});
export const routes = Object.values(modules).flat();
export const navigation = routes
  .filter((route): route is NavRoute => !!route.nav)
  .sort((a, b) => a.nav.order - b.nav.order);

/** 旧页面淡出的毫秒数。粒子在点击时就起飞，新页面在它们飞到一半时换上。 */
const LEAVE = 280;

// 只在同一份本机设计的页面间传递编号。只读分享页不能成为可编辑设计的来源。
function destinations(pathname: string, search: string) {
  const found = matchRoutes(routes, pathname)?.at(-1);
  const id = found?.params.designId;
  const source = found?.route.path;
  const workbench = source === "/workbench/:designId";
  // 着纹和设计卡的 /demo 是固定展品，和可编辑的 ds_demo 分开。
  const designId =
    id === "demo" && (workbench || source === "/result/:designId")
      ? "ds_demo"
      : id;
  const slot = new URLSearchParams(search).get("slot") || "main";
  return (route: NavRoute) => {
    if (
      !designId ||
      !/^ds_[A-Za-z0-9_-]+$/.test(designId) ||
      !route.path.includes(":designId")
    ) {
      return route.nav.href ?? route.path;
    }
    const path = generatePath(route.path, { designId });
    if (workbench && route.path === "/garment/:designId" && canEditSlot(slot)) {
      return tryOnPath(designId, slot);
    }
    if (
      source === "/garment/:designId" &&
      route.path === "/workbench/:designId" &&
      slot !== "main" &&
      canEditSlot(slot)
    ) {
      return workbenchUrl(designId, slot);
    }
    if (source === route.path && canEditSlot(slot)) return pathname + search;
    return path;
  };
}

function NavigationLink({
  path,
  nav,
  here,
  to,
}: NavRoute & { here: string; to: string }) {
  const active = matchPath(path, here);
  return (
    <Link to={to} aria-current={active ? "page" : undefined}>
      {nav.label}
    </Link>
  );
}

/**
 * 主导航固定在顶栏正中，各页位置一致。
 * 高亮块在点下去的那一刻就按弹簧滑向新项，不等换页；滑动时拉长，停下时回弹。
 * 上层的透镜是同一排文字的高亮版，按高亮块裁出，经过哪个字哪个字就亮。
 */
function Navigation({ heading }: { heading: string | null }) {
  const ref = useRef<HTMLElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const lens = useRef<HTMLSpanElement>(null);
  const glide = useRef<Glide | null>(null);
  const { pathname, search } = useLocation();
  const here = heading ?? pathname;
  const destination = destinations(pathname, search);
  useLayoutEffect(() => {
    const nav = ref.current;
    if (!nav || !pill.current || !lens.current) return;
    const instance = createGlide(pill.current, lens.current);
    glide.current = instance;
    const press = (event: PointerEvent) => {
      if (event.button === 0) instance.press(true);
    };
    const release = () => instance.press(false);
    nav.addEventListener("pointerdown", press);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      nav.removeEventListener("pointerdown", press);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      instance.stop();
      glide.current = null;
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 目标项变了，要重新量。
  useLayoutEffect(() => {
    const nav = ref.current;
    if (!nav) return;
    const reduce =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const measure = (instant: boolean) => {
      const current = glide.current;
      if (!current) return;
      const style = getComputedStyle(nav);
      current.resize(
        nav.clientWidth,
        nav.clientHeight,
        Number.parseFloat(style.paddingTop) || 0,
      );
      const active = nav.querySelector<HTMLElement>('a[aria-current="page"]');
      current.to(
        active ? { x: active.offsetLeft, w: active.offsetWidth } : null,
        instant || reduce,
      );
    };
    measure(false);
    if (typeof ResizeObserver === "undefined") return;
    // observe 时会先回调一次，尺寸没变就别打断正在滑的高亮块。
    let size = `${nav.clientWidth}x${nav.clientHeight}`;
    const observer = new ResizeObserver(() => {
      const next = `${nav.clientWidth}x${nav.clientHeight}`;
      if (next === size) return;
      size = next;
      measure(true);
    });
    observer.observe(nav);
    return () => observer.disconnect();
  }, [here]);
  return (
    <nav aria-label="主导航" className="st-nav" ref={ref}>
      <span className="st-nav-pill" aria-hidden="true" ref={pill} />
      {navigation.map((route) => (
        <NavigationLink
          key={route.path}
          {...route}
          here={here}
          to={destination(route)}
        />
      ))}
      <span className="st-nav-lens" aria-hidden="true" ref={lens}>
        {navigation.map((route) => (
          <span key={route.path}>{route.nav.label}</span>
        ))}
      </span>
    </nav>
  );
}

/**
 * 站内链接先让旧页面淡出、粒子起飞，再换路由。
 * 只接管普通左键点击；新窗口、下载、站外和同页锚点照常交给浏览器。
 */
function useDepartures(main: RefObject<HTMLElement | null>) {
  const navigate = useNavigate();
  const [leaving, setLeaving] = useState(false);
  // 正在前往的路径。导航高亮先过去，页面晚一点再换。
  const [heading, setHeading] = useState<string | null>(null);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer = 0;
    function onClick(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        reduce.matches
      )
        return;
      const anchor = (event.target as Element | null)?.closest?.("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if ((anchor.target && anchor.target !== "_self") || anchor.download)
        return;
      const url = new URL(anchor.href, window.location.href);
      if (
        url.origin !== window.location.origin ||
        url.pathname === window.location.pathname ||
        !routes.some((route) => matchPath(route.path, url.pathname))
      )
        return;
      event.preventDefault();
      // 以视口中心为原点推远旧页面，长页面滚到半途也不会歪向一边。
      const page = main.current?.firstElementChild;
      if (page instanceof HTMLElement) {
        const top = page.getBoundingClientRect().top;
        page.style.transformOrigin = `50% ${window.innerHeight / 2 - top}px`;
      }
      goto(url.pathname);
      setLeaving(true);
      setHeading(url.pathname);
      window.clearTimeout(timer);
      timer = window.setTimeout(
        () => navigate(url.pathname + url.search + url.hash),
        LEAVE,
      );
    }
    // 捕获阶段先于 React 的 Link 处理，阻止默认后 Link 不再立即跳转。
    window.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("click", onClick, true);
      window.clearTimeout(timer);
    };
  }, [main, navigate]);
  const arrive = useCallback(() => {
    setLeaving(false);
    setHeading(null);
  }, []);
  return { leaving, heading, arrive };
}

/** 把滑块已走过的比例写进 --fill，深色主题据此画出轨道的填充段。 */
function fill(input: HTMLInputElement) {
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const value = Number(input.value);
  const ratio = max > min ? (value - min) / (max - min) : 0;
  input.style.setProperty(
    "--fill",
    `${Math.min(Math.max(ratio, 0), 1) * 100}%`,
  );
}
function useRangeFill(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const node = root.current;
    if (!node || typeof MutationObserver === "undefined") return;
    let frame = 0;
    // 拖动画布时 DOM 变动频繁，合并到下一帧再量。
    const all = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        for (const input of node.querySelectorAll<HTMLInputElement>(
          'input[type="range"]',
        ))
          fill(input);
      });
    };
    const onInput = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLInputElement && target.type === "range")
        fill(target);
    };
    // 拖动走 input 事件；重置、撤销等程序改值时 React 会同步 value 属性。
    const observer = new MutationObserver(all);
    observer.observe(node, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["value", "min", "max"],
    });
    node.addEventListener("input", onInput, true);
    all();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      node.removeEventListener("input", onInput, true);
    };
  }, [root]);
}

export function Shell() {
  const workbench = useMatch("/workbench/:designId");
  const home = useMatch("/");
  const location = useLocation();
  const action = useNavigationType();
  const previous = useRef(location.pathname);
  const main = useRef<HTMLElement>(null);
  const { leaving, heading, arrive } = useDepartures(main);
  useRangeFill(main);
  // 从长首页进入功能页、点品牌回首页时从头看。前进和后退交给浏览器恢复位置。
  useLayoutEffect(() => {
    if (
      action !== "POP" &&
      !location.hash &&
      (previous.current === "/" || location.pathname === "/") &&
      window.scrollY
    ) {
      window.scrollTo(0, 0);
    }
    if (previous.current !== location.pathname) {
      const page = main.current?.firstElementChild;
      if (page instanceof HTMLElement) page.style.transformOrigin = "";
    }
    previous.current = location.pathname;
    arrive();
  }, [action, location, arrive]);
  return (
    <div className="theme-void st-root">
      <Stage />
      <header className="st-header" data-home={home ? "" : undefined}>
        <div className="st-bar">
          <strong>
            <Link
              to="/"
              className="shell-brand"
              aria-current={home ? "page" : undefined}
            >
              纹艺复兴
            </Link>
          </strong>
          <Navigation heading={heading} />
          <Link to="/about" className="st-about" aria-label="关于与合规">
            关于
          </Link>
        </div>
      </header>
      <main
        ref={main}
        data-leaving={leaving ? "" : undefined}
        className={
          workbench
            ? "wb-shell st-main"
            : home
              ? "st-home"
              : "st-main mx-auto max-w-6xl px-6 py-12"
        }
      >
        <Routes>
          {routes.map(({ path, Component }) => (
            <Route
              key={path}
              path={path}
              element={
                <Suspense
                  fallback={
                    <p role="status">
                      正在载入{Component.displayName ?? "页面"}…
                    </p>
                  }
                >
                  <Component />
                </Suspense>
              }
            />
          ))}
          <Route path="*" element={<Link to="/">页面不存在，返回入口</Link>} />
        </Routes>
      </main>
    </div>
  );
}
