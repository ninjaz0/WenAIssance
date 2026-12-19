// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createRenderer } from "./renderer";

const point = new Float32Array([45, 60, 8, 0, 1, 0.5, 0, 0.75]);

function setup(webgl: boolean) {
  const canvas = document.createElement("canvas");
  const host = document.createElement("div");
  host.append(canvas);
  const redraw = vi.fn();
  const clearRect = vi.fn();
  const stroke = vi.fn();
  const ctx = {
    resetTransform: vi.fn(),
    setTransform: vi.fn(),
    clearRect,
    stroke,
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
  };
  const gl = {
    isContextLost: () => false,
    createProgram: vi.fn(() => ({})),
    createBuffer: () => ({}),
    createShader: () => ({}),
    getProgramParameter: () => true,
    getParameter: () => [1, 64],
    drawArrays: vi.fn(),
    deleteBuffer: vi.fn(),
    deleteProgram: vi.fn(),
  };
  // 其余着色器和缓冲区调用无需真的提交给显卡。
  const gpu = new Proxy(gl, {
    get: (target, key) => Reflect.get(target, key) ?? (() => {}),
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    function (this: HTMLCanvasElement, kind: string) {
      if (kind === "webgl")
        return webgl ? (gpu as unknown as WebGLRenderingContext) : null;
      return { ...ctx, canvas: this } as unknown as CanvasRenderingContext2D;
    },
  );
  const renderer = createRenderer(canvas, redraw);
  return { canvas, host, redraw, gl, clearRect, stroke, renderer };
}

afterEach(() => vi.restoreAllMocks());

it("无 WebGL 时直接在原画布描粒子，窗口缩放后按新尺寸重绘", () => {
  const { canvas, host, clearRect, stroke, renderer } = setup(false);
  renderer.draw(point, 1);
  canvas.width = 820;
  renderer.draw(point, 2);
  expect(host.childElementCount).toBe(1);
  expect(stroke).toHaveBeenCalledTimes(2);
  expect(clearRect).toHaveBeenLastCalledWith(0, 0, 820, canvas.height);
  renderer.dispose();
});

it("上下文丢失时切到 2D，恢复后重建程序，卸载后不再响应事件", () => {
  const { canvas, host, gl, redraw, stroke, renderer } = setup(true);
  renderer.draw(point, 1);
  const lost = new Event("webglcontextlost", { cancelable: true });
  canvas.dispatchEvent(lost);
  expect(lost.defaultPrevented).toBe(true);
  renderer.draw(point, 1);
  expect(host.childElementCount).toBe(2);
  expect(stroke).toHaveBeenCalledOnce();
  canvas.dispatchEvent(new Event("webglcontextrestored"));
  renderer.draw(point, 1);
  expect(gl.createProgram).toHaveBeenCalledTimes(2);
  expect(gl.drawArrays).toHaveBeenCalledTimes(2);
  expect(host.childElementCount).toBe(1);
  expect(canvas.style.display).toBe("");
  renderer.dispose();
  expect(gl.deleteBuffer).toHaveBeenCalledOnce();
  expect(gl.deleteProgram).toHaveBeenCalledOnce();
  canvas.dispatchEvent(new Event("webglcontextlost"));
  expect(redraw).toHaveBeenCalledTimes(2);
});
