import { readFile, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, parse as parsePath, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  check,
  parse,
  renderRegion,
  renderTile,
  inlineImages,
  toText,
} from "./index.ts";
import { rasterizePng } from "./node-raster.ts";

const usage =
  "用法：pnpm wenpu render|check|text <文件> [--png] [--out 路径] [--dpi 数值] [--region 宽x高] [--json]";
function positive(value: string) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new Error("尺寸和分辨率须为正数");
  return n;
}
async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      png: { type: "boolean" },
      json: { type: "boolean" },
      dpi: { type: "string" },
      out: { type: "string" },
      region: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  const [command, file] = positionals;
  if (
    positionals.length !== 2 ||
    !["check", "render", "text"].includes(command)
  )
    throw new Error(usage);
  const input = resolve(file);
  const w = parse(JSON.parse(await readFile(input, "utf8")));
  if (command === "text") {
    console.log(toText(w));
    return;
  }
  if (command === "check") {
    const diagnostics = check(w);
    if (values.json) console.log(JSON.stringify(diagnostics, null, 2));
    else if (!diagnostics.length) console.log("检查通过，未发现问题");
    else
      for (const d of diagnostics) {
        const level = { error: "错误", warning: "警告", hint: "提示" }[d.level];
        console.log(
          `${level} ${d.rule} ${d.path}  ${d.message}${d.suggest != null ? `，建议值 ${JSON.stringify(d.suggest)}` : ""}`,
        );
      }
    if (diagnostics.some((d) => d.level === "error")) process.exitCode = 1;
    return;
  }
  let svg: string;
  if (values.region !== undefined) {
    const parts = values.region.split(/[xX×]/);
    if (parts.length !== 2) throw new Error("区域应写作 宽x高，单位为毫米");
    svg = renderRegion(w, {
      widthMm: positive(parts[0]),
      heightMm: positive(parts[1]),
    });
  } else svg = renderTile(w).svg;
  const load = async (url: string) => {
    if (url.startsWith("/files/"))
      throw new Error("服务图片请先下载并改为相对纹谱文件的路径");
    const mime: Record<string, string> = {
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".webp": "image/webp",
      ".gif": "image/gif",
      ".svg": "image/svg+xml",
    };
    const type = mime[extname(url).toLowerCase()];
    if (!type) throw new Error(`无法识别图片格式 ${url}`);
    return new Blob([await readFile(resolve(dirname(input), url))], { type });
  };
  const name = `${parsePath(input).name}.${values.png ? "png" : "svg"}`;
  let out = resolve(values.out ?? name);
  if ((await stat(out).catch(() => undefined))?.isDirectory())
    out = join(out, name);
  if (out === input) throw new Error("输出路径不能覆盖输入纹谱");
  const dpi =
    values.dpi === undefined ? (w.craft?.dpi ?? 300) : positive(values.dpi);
  const data = values.png
    ? await rasterizePng(svg, dpi, load)
    : await inlineImages(svg, load);
  await writeFile(out, data);
  console.log(`已导出 ${out}`);
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
