import { afterEach, it, expect, vi } from "vitest";
import type { Design } from "@wenaissance/contracts";
import demo from "../../../../../contracts/fixtures/design/demo.json";
import analysis from "../../../../../contracts/fixtures/analysis/met-69767.json";
import { createDesign, exportDesign } from "../../app/design-store";
import { materialize, startSample, readSample, saveSample } from "./design";
afterEach(() => vi.unstubAllGlobals());
it("试穿读取主纹谱，保存并回读同一设计，保留原稿和上一步", async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    setItem: (k: string, v: string) => storage.set(k, v),
  });
  const source = demo as unknown as Design;
  const d = createDesign({
    main: source.wenpus.main,
    source: source.source,
    steps: source.steps,
  });
  const sample = await startSample(d, "main", new AbortController().signal);
  expect(sample.collection?.records.main).toEqual(d.wenpus.main);
  saveSample(d.id, { ...sample, open: 42 });
  const saved = exportDesign(d.id);
  expect(saved.wenpus.main).toEqual(d.wenpus.main);
  expect(saved.source).toEqual(d.source);
  expect(saved.steps.slice(0, -1)).toEqual(d.steps);
  expect(saved.steps.at(-1)?.action).toBe("保存试样");
  expect(saved.outfit?.template).toBe("mamian");
  const restored = await readSample(JSON.parse([...storage.values()][0]));
  expect(restored.ok && restored.sample.open).toBe(42);
});
it("仅内嵌当前解纹的同源 PNG，外站链接不请求", async () => {
  const d = structuredClone({
    ...demo,
    source: { ...demo.source, analysis },
    wenpus: { main: analysis.wenpu_draft },
  }) as unknown as Design;
  const a = d.source.analysis;
  const m = Object.values(d.wenpus.main.motifs).find(
    (m) => m.kind === "raster",
  );
  if (!a?.cell || m?.kind !== "raster") throw Error();
  const fetch = vi.fn(
    async () =>
      new Response("png", { headers: { "content-type": "image/png" } }),
  );
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal(
    "FileReader",
    class {
      result = "data:image/png;base64,cG5n";
      onload?: () => void;
      readAsDataURL() {
        this.onload?.();
      }
    },
  );
  const signal = new AbortController().signal;
  a.cell.image = m.href = "/files/cells/an_sample.png";
  const result = await materialize(d, "main", signal);
  expect(fetch).toHaveBeenCalledWith(m.href, {
    signal,
    mode: "same-origin",
    redirect: "error",
  });
  expect(result.files["analysis-0.png"]).toBe("data:image/png;base64,cG5n");
  expect(m.href).toBe("/files/cells/an_sample.png");
  for (const path of [
    "https://example.com/x.png",
    "/files/cells/../x.png",
    "/files/uploads/a.png",
  ]) {
    m.href = a.cell.image = path;
    await expect(materialize(d, "main", signal)).rejects.toThrow();
  }
  expect(fetch).toHaveBeenCalledTimes(1);
});
