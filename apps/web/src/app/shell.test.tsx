import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import { navigation, routes, Shell } from "./shell";

it("路由不重复", () => {
  expect(new Set(routes.map((r) => r.path)).size).toBe(routes.length);
});
it("主导航只列四步", () => {
  expect(navigation.map((r) => r.nav.label)).toEqual([
    "解纹",
    "创纹",
    "着纹",
    "结果",
  ]);
});
it.each([
  ["/", "带走一套设计", "B", "", true],
  ["/analyze", "识纹与解纹", "A", "", true],
  ["/workbench/ds_42", "创纹工作台", "B", "ds_42", true],
  ["/garment/ds_42", "着纹", "C", "ds_42", true],
  ["/result/ds_42", "结果", "", "ds_42", true],
  ["/card/ds_42", "设计卡", "C", "ds_42", false],
  ["/s/share42", "只读分享页", "C", "share42", false],
  ["/about", "关于与合规", "C", "", false],
])("%s 渲染页面和参数", (url, title, owner, param, current) => {
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[url]}>
      <Shell />
    </MemoryRouter>,
  );
  // 不在主导航里的页面仍可直接访问，只是导航里没有高亮项。
  expect(html.includes('aria-current="page"')).toBe(current);
  const main = html.split("<main")[1];
  expect(main).toContain(`>${title}</h1>`);
  if (url.startsWith("/workbench/")) {
    expect(main).toContain("找不到这份设计");
    expect(main).toMatch(/href="\/"[^>]*>返回入口<\/a>/);
  } else if (url === "/") {
    expect(main).toContain("拍一张纹样，<br/>带走一套设计</h1>");
    for (const href of ["/analyze", "/workbench/demo", "/garment/demo"])
      expect(main).toContain(`href="${href}"`);
    expect(main).not.toContain("开发占位页");
    expect(main).not.toMatch(/CC0|核验|合规/);
  } else if (url === "/analyze") expect(main).toContain("选择图片");
  else if (url.startsWith("/result/")) expect(main).toContain("找不到这份设计");
  else expect(main).toContain(`docs/tasks/${owner}-`);
  if (param) expect(main).toContain(`>${param}</code>`);
});

it.each([
  [
    "/workbench/demo",
    "/workbench/demo",
    "/garment/ds_demo?from=workbench&amp;slot=main",
    "/result/ds_demo",
  ],
  ["/result/ds_42", "/workbench/ds_42", "/garment/ds_42", "/result/ds_42"],
  ["/card/ds_42", "/workbench/ds_42", "/garment/ds_42", "/result/ds_42"],
  ["/s/ds_42", "/workbench/demo", "/garment/demo", "/result/demo"],
  ["/garment/demo", "/workbench/demo", "/garment/demo", "/result/demo"],
  ["/card/demo", "/workbench/demo", "/garment/demo", "/result/demo"],
])("%s 主导航只传递当前本机设计的编号", (url, workbench, garment, result) => {
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[url]}>
      <Shell />
    </MemoryRouter>,
  );
  const nav = html.split("<nav")[1].split("</nav>")[0];
  for (const path of [workbench, garment, result])
    expect(nav).toContain(`href="${path}"`);
  expect(html).toContain('href="/about"');
});
