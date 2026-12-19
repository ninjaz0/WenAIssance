import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import { routes, Shell } from "./shell";

it("路由不重复", () => {
  expect(new Set(routes.map((r) => r.path)).size).toBe(routes.length);
});
it.each([
  ["/", "拍一张纹样，带走一套设计", "B", ""],
  ["/analyze", "识纹与解纹", "A", ""],
  ["/workbench/ds_42", "创纹工作台", "B", "ds_42"],
  ["/garment/ds_42", "着纹", "C", "ds_42"],
  ["/card/ds_42", "设计卡", "C", "ds_42"],
  ["/s/share42", "只读分享页", "C", "share42"],
  ["/about", "关于与合规", "C", ""],
])("%s 渲染页面和参数", (url, title, owner, param) => {
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[url]}>
      <Shell />
    </MemoryRouter>,
  );
  expect(html).toContain('aria-current="page"');
  const main = html.split("<main")[1];
  expect(main).toContain(`>${title}</h1>`);
  if (url.startsWith("/workbench/")) {
    expect(main).toContain("找不到这份设计");
    expect(main).toMatch(/href="\/"[^>]*>返回入口<\/a>/);
  } else if (url === "/") {
    for (const href of ["/analyze", "/workbench/demo", "/garment/demo"])
      expect(main).toContain(`href="${href}"`);
    expect(main).not.toContain("开发占位页");
  } else if (url === "/analyze") expect(main).toContain("选择图片");
  else expect(main).toContain(`docs/tasks/${owner}-`);
  if (param) expect(main).toContain(`>${param}</code>`);
});
