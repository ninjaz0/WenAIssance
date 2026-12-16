// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { choose, prepare, serviceUrl } from "./api";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("没有 createImageBitmap 时用浏览器摆正后的尺寸重绘，预览和上传共用产物", async () => {
  const file = new File(["original"], "phone.jpg", { type: "image/jpeg" });
  const output = new Blob(["upright"], { type: "image/jpeg" });
  vi.stubGlobal("createImageBitmap", undefined);
  vi.stubGlobal("URL", {
    createObjectURL: () => "blob:photo",
    revokeObjectURL: vi.fn(),
  });
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 400;
      naturalHeight = 800;
      async decode() {}
    },
  );
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage,
    fillRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) =>
    cb(output),
  );
  expect(await prepare(file, 600)).toBe(output);
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 300, 600);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo");
});

it("画布不可用或导出失败时不回退到方向未知的原图", async () => {
  const close = vi.fn();
  vi.stubGlobal("createImageBitmap", async () => ({
    width: 400,
    height: 800,
    close,
  }));
  const file = new File(["original"], "phone.jpg");
  vi.spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValueOnce(null)
    .mockReturnValue({
      drawImage: vi.fn(),
      fillRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) =>
    cb(null),
  );
  await expect(prepare(file)).rejects.toThrow(/摆正/);
  await expect(prepare(file)).rejects.toThrow(/摆正/);
  expect(close).toHaveBeenCalledTimes(2);
});

it("服务地址：VITE_API_BASE 留空走同源，填了就加前缀；绝对地址和相对文件名不动", () => {
  expect(serviceUrl("/api/analyze")).toBe("/api/analyze");
  vi.stubEnv("VITE_API_BASE", " https://vision.example/base// ");
  expect(serviceUrl("/api/analyze")).toBe(
    "https://vision.example/base/api/analyze",
  );
  expect(serviceUrl("/files/work/an_1.png")).toBe(
    "https://vision.example/base/files/work/an_1.png",
  );
  expect(serviceUrl("https://cdn.example/x.png")).toBe(
    "https://cdn.example/x.png",
  );
  expect(serviceUrl("//cdn.example/x.png")).toBe("//cdn.example/x.png");
  expect(serviceUrl("cell.png")).toBe("cell.png");
});

it("切换候选时没有解纹编号就不发请求", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  await expect(choose("", 1)).rejects.toThrow(/先解纹/);
  expect(fetch).not.toHaveBeenCalled();
});
