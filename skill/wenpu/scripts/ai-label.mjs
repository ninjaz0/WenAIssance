import { crc32 as zlibCrc32 } from "node:zlib";

const PNG_SIGNATURE_HEX = "89504e470d0a1a0a";

function computeCrc32(bytes) {
  if (typeof zlibCrc32 === "function") {
    return zlibCrc32(bytes) >>> 0;
  }
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function escapeXmlText(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function hasAiProvenance(doc) {
  return Array.isArray(doc?.provenance?.ai) && doc.provenance.ai.length > 0;
}

export function buildAiMetadata(doc) {
  const aiSteps = Array.isArray(doc?.provenance?.ai) ? doc.provenance.ai : [];
  const models = [
    ...new Set(
      aiSteps
        .map((step) =>
          typeof step?.model === "string" ? step.model.trim() : "",
        )
        .filter(Boolean),
    ),
  ];
  const docId =
    typeof doc?.id === "string" && doc.id.trim() ? doc.id.trim() : "wenpu";
  const docName = typeof doc?.name === "string" ? doc.name.trim() : "";
  const titlePart = docName ? `「${docName}」（${docId}）` : docId;
  const modelPart = models.length > 0 ? `，模型：${models.join("、")}` : "";
  const description = `AI 生成 · AI 辅助设计 · WenAIssance 纹谱 ${titlePart}（provenance.ai ${aiSteps.length} 步${modelPart}）`;
  const aigc = JSON.stringify({
    Label: "1",
    ContentProducer: "WenAIssance",
    ProduceID: docId,
    ReservedCode1: models.join(","),
    ContentPropagator: "WenAIssance",
    PropagateID: docId,
    ReservedCode2: "",
  });
  return { description, aigc };
}

function extractAttribute(openTag, attrName) {
  const doublePrefix = `${attrName}="`;
  const doubleStart = openTag.indexOf(doublePrefix);
  if (doubleStart !== -1) {
    const valueStart = doubleStart + doublePrefix.length;
    const valueEnd = openTag.indexOf('"', valueStart);
    if (valueEnd !== -1) return openTag.slice(valueStart, valueEnd);
  }
  const singlePrefix = `${attrName}='`;
  const singleStart = openTag.indexOf(singlePrefix);
  if (singleStart !== -1) {
    const valueStart = singleStart + singlePrefix.length;
    const valueEnd = openTag.indexOf("'", valueStart);
    if (valueEnd !== -1) return openTag.slice(valueStart, valueEnd);
  }
  return null;
}

function parseSvgBounds(openTag) {
  const rawViewBox = extractAttribute(openTag, "viewBox");
  if (rawViewBox) {
    const parts = rawViewBox.trim().split(/[ ,]+/).map(Number);
    if (
      parts.length === 4 &&
      parts.every(Number.isFinite) &&
      parts[2] > 0 &&
      parts[3] > 0
    ) {
      return {
        minX: parts[0],
        minY: parts[1],
        width: parts[2],
        height: parts[3],
      };
    }
  }
  const rawWidth = Number.parseFloat(extractAttribute(openTag, "width") ?? "");
  const rawHeight = Number.parseFloat(
    extractAttribute(openTag, "height") ?? "",
  );
  if (
    Number.isFinite(rawWidth) &&
    Number.isFinite(rawHeight) &&
    rawWidth > 0 &&
    rawHeight > 0
  ) {
    return { minX: 0, minY: 0, width: rawWidth, height: rawHeight };
  }
  return { minX: 0, minY: 0, width: 100, height: 100 };
}

function buildCornerBadgeSvg(bounds) {
  const shortEdge = Math.min(bounds.width, bounds.height);
  let badgeHeight = shortEdge * 0.125;
  let badgeWidth = badgeHeight * (64 / 20);
  if (badgeWidth > bounds.width * 0.75) {
    badgeWidth = bounds.width * 0.75;
    badgeHeight = badgeWidth * (20 / 64);
  }
  const margin = Math.max(shortEdge * 0.03, badgeHeight * 0.2);
  const tx = Number(
    (bounds.minX + bounds.width - badgeWidth - margin).toFixed(4),
  );
  const ty = Number(
    (bounds.minY + bounds.height - badgeHeight - margin).toFixed(4),
  );
  const scale = Number((badgeHeight / 20).toFixed(4));

  return (
    `<g id="wenpu-ai-label" data-ai-label="AI 生成" aria-label="AI 生成" transform="translate(${tx} ${ty}) scale(${scale})">` +
    `<title>AI 生成</title>` +
    `<rect x="0" y="0" width="64" height="20" rx="4" fill="#1F2937" fill-opacity="0.88" stroke="#F7F5ED" stroke-width="0.9" stroke-opacity="0.92"/>` +
    `<text x="32" y="14" text-anchor="middle" font-size="11" font-family="sans-serif" fill="#F7F5ED" fill-opacity="0">AI 生成</text>` +
    `<g fill="none" stroke="#F7F5ED" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="M 6.8 15 L 10.5 5 L 14.2 15 M 8.1 11.6 H 12.9"/>` +
    `<path d="M 17.6 5 H 21.4 M 19.5 5 V 15 M 17.6 15 H 21.4"/>` +
    `<path d="M 29.2 5.2 C 28.6 7.0 27.6 8.6 26.4 9.8 M 28.4 7.6 H 36.8 M 28.6 11.2 H 36.4 M 32.5 4.6 V 15.0 M 26.2 15.0 H 38.4"/>` +
    `<path d="M 43.8 7.2 H 54.8 M 44.2 7.2 V 10.6 C 44.2 12.8 43.5 14.3 42.2 15.4 M 44.2 10.2 H 48.0 V 13.4 C 48.0 14.3 47.5 14.5 46.3 14.1 M 49.6 4.5 C 49.8 9.6 51.2 13.3 54.6 15.1 C 55.4 15.5 55.8 15.1 56.1 13.3 M 54.4 9.0 C 53.3 11.3 51.6 13.3 49.3 14.8 M 52.8 4.7 L 54.4 6.0"/>` +
    `</g></g>`
  );
}

export function addSvgAiLabel(rawSvg, doc) {
  const svgStart = rawSvg.indexOf("<svg");
  if (svgStart === -1) {
    throw new Error("导出的 SVG 缺少 <svg> 根元素");
  }
  const openEnd = rawSvg.indexOf(">", svgStart);
  const closeStart = rawSvg.lastIndexOf("</svg>");
  if (openEnd === -1 || closeStart === -1 || closeStart <= openEnd) {
    throw new Error("导出的 SVG 结构不完整，无法写入 AI 标识");
  }

  const openTag = rawSvg.slice(svgStart, openEnd + 1);
  const bounds = parseSvgBounds(openTag);
  const { description, aigc } = buildAiMetadata(doc);
  const metadataElement = `<metadata>${escapeXmlText(`${description} · AIGC=${aigc}`)}</metadata>`;
  const badgeElement = buildCornerBadgeSvg(bounds);

  return (
    rawSvg.slice(0, openEnd + 1) +
    metadataElement +
    rawSvg.slice(openEnd + 1, closeStart) +
    badgeElement +
    rawSvg.slice(closeStart)
  );
}

function makePngChunk(typeAscii, payloadBytes) {
  const typeBytes = Buffer.from(typeAscii, "ascii");
  if (typeBytes.length !== 4) {
    throw new Error(`无效的 PNG 数据块类型：${typeAscii}`);
  }
  const chunk = Buffer.alloc(12 + payloadBytes.length);
  chunk.writeUInt32BE(payloadBytes.length, 0);
  typeBytes.copy(chunk, 4);
  payloadBytes.copy(chunk, 8);
  const crc = computeCrc32(chunk.subarray(4, 8 + payloadBytes.length));
  chunk.writeUInt32BE(crc, 8 + payloadBytes.length);
  return chunk;
}

function makeItxtChunk(keyword, utf8Text) {
  const payload = Buffer.from(`${keyword}\0\0\0\0\0${utf8Text}`, "utf8");
  return makePngChunk("iTXt", payload);
}

function makeTextChunk(keyword, latin1Text) {
  const payload = Buffer.from(`${keyword}\0${latin1Text}`, "latin1");
  return makePngChunk("tEXt", payload);
}

function findPngIendOffset(pngBuffer) {
  if (
    pngBuffer.length < 20 ||
    pngBuffer.subarray(0, 8).toString("hex") !== PNG_SIGNATURE_HEX
  ) {
    throw new Error("无效的 PNG 文件头，无法写入 AI 元数据块");
  }
  let offset = 8;
  while (offset + 12 <= pngBuffer.length) {
    const length = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.toString("ascii", offset + 4, offset + 8);
    const nextOffset = offset + 12 + length;
    if (nextOffset > pngBuffer.length) {
      throw new Error("PNG 数据块长度越界，无法写入 AI 元数据块");
    }
    if (type === "IEND") {
      return offset;
    }
    offset = nextOffset;
  }
  throw new Error("PNG 缺少 IEND 结束块，无法写入 AI 元数据块");
}

export function addPngAiChunks(pngBytes, doc) {
  const pngBuffer = Buffer.isBuffer(pngBytes)
    ? pngBytes
    : Buffer.from(pngBytes);
  const iendOffset = findPngIendOffset(pngBuffer);
  const { description, aigc } = buildAiMetadata(doc);
  const descriptionChunk = makeItxtChunk("Description", description);
  const aigcChunk = makeItxtChunk("AIGC", aigc);
  const commentChunk = makeTextChunk(
    "Comment",
    "AI Generated - WenAIssance (GB 45438-2025)",
  );

  return Buffer.concat([
    pngBuffer.subarray(0, iendOffset),
    descriptionChunk,
    aigcChunk,
    commentChunk,
    pngBuffer.subarray(iendOffset),
  ]);
}
