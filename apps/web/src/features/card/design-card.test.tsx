import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import near from "../../../../../contracts/fixtures/recognition/near-references.json";
import { skirt } from "../../../../../packages/garment/src/pleat";
import { restore, snapshot } from "../../../../../packages/garment/src/sample";
import { markedPng } from "../garment/export";
import { DesignCard } from "./design-card";
import { savePoster } from "./poster";

vi.mock("../garment/export", () => ({
  download: vi.fn(),
  markedPng: vi.fn(async () => new Blob()),
}));

afterEach(() => vi.unstubAllGlobals());

it("设计卡、分享页和导出 PNG 同步标识识纹模型与表外候选", async () => {
  const at = near.model.at;
  const data = snapshot(
    { params: skirt, scarf: false, color: 0, repeat: 80, open: 74 },
    at,
    "ds_card",
  );
  const load = async (): Promise<never> => {
    throw Error("内置方案无需加载引擎");
  };
  const local = await restore(load, { ...data, recognition: near });
  if (!local.ok) throw Error(local.reason);
  const shared = await restore(load, snapshot(local.sample, at, "ds_public"));
  if (!shared.ok) throw Error(shared.reason);
  const lines = [
    "识纹 · AI 生成 · example-vision-model",
    "不在 24 类母题内（以下为表内相近参考，AI 生成）",
    "缠枝莲、卷草纹",
  ];
  for (const card of [local, shared]) {
    const html = renderToStaticMarkup(<DesignCard {...card.sample} />);
    for (const line of lines) expect(html).toContain(line);
    expect(html).not.toContain(near.rationale);
  }
  const drawn: string[] = [];
  const ctx = {
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    fillText: (value: string) => drawn.push(value),
  };
  vi.stubGlobal("document", {
    createElement: () => ({ getContext: () => ctx }),
  });
  await savePoster(document.createElement("canvas"), shared.sample);
  const metadata = vi.mocked(markedPng).mock.calls[0][1];
  for (const line of lines) {
    expect(drawn.join("\n")).toContain(line);
    expect(metadata).toContain(line);
  }
  expect(metadata).not.toContain(near.rationale);
});
