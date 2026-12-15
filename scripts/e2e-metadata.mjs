import { readFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import assert from "node:assert/strict";

function description(file) {
  const bytes = readFileSync(file);
  if (file.endsWith(".svg"))
    return bytes.toString("utf8").match(/<metadata>([^<]+)<\/metadata>/)?.[1];
  assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  let found;
  for (let i = 8; i < bytes.length; ) {
    const length = bytes.readUInt32BE(i);
    const end = i + 8 + length;
    const type = bytes.toString("ascii", i + 4, i + 8);
    assert.equal(
      crc32(bytes.subarray(i + 4, end)),
      bytes.readUInt32BE(end),
      type,
    );
    if (type === "iTXt") {
      const content = bytes.toString("utf8", i + 8, end);
      const prefix = "Description\0\0\0\0\0";
      if (content.startsWith(prefix)) found = content.slice(prefix.length);
    }
    if (type === "IEND") return found;
    i = end + 4;
  }
  throw Error("PNG 缺少 IEND");
}
assert(process.argv.length > 2, "请提供 PNG 或 SVG 文件路径");
for (const file of process.argv.slice(2)) {
  const info = description(file);
  assert(info?.includes("AI 辅助设计"), `${file} 缺少 AI 标识`);
  console.log(file, info);
}
