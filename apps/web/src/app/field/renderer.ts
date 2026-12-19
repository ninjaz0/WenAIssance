/** 物理像素坐标 x、y，粒径，转角，r、g、b、a。 */
export const STRIDE = 8;

interface Renderer {
  draw(data: Float32Array, dpr: number): void;
  dispose(): void;
}

// 点精灵在三角形外留出少量空间，用来画边缘的柔光。
const VERTEX = `
attribute vec4 aPoint;
attribute vec4 aColor;
uniform vec2 uView;
uniform float uMaxPoint;
varying vec4 vColor;
varying float vSize;
varying vec2 vTurn;
void main() {
  vec2 clip = aPoint.xy / uView * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  gl_PointSize = clamp(aPoint.z * 2.2, 1.0, uMaxPoint);
  vSize = gl_PointSize;
  vTurn = vec2(cos(aPoint.w), sin(aPoint.w));
  vColor = aColor;
}`;

const FRAGMENT = `
precision mediump float;
uniform float uDpr;
varying vec4 vColor;
varying float vSize;
varying vec2 vTurn;
void main() {
  vec2 p = (gl_PointCoord - 0.5) * vSize;
  p = vec2(vTurn.x * p.x - vTurn.y * p.y, vTurn.y * p.x + vTurn.x * p.y);
  // 到三条边的有向距离取最大值，零等值线就是三角形。
  float r = vSize * 0.101;
  float d = abs(max(-p.y, dot(vec2(abs(p.x), p.y), vec2(0.8660254, 0.5))) - r);
  float width = mix(0.52, 0.95, smoothstep(20.0, 90.0, vSize / uDpr)) * uDpr;
  float edge = min(width, r * 0.40);
  float line = 1.0 - smoothstep(edge - 0.55, edge + 0.55, d);
  float glow = 0.085 * (1.0 - smoothstep(0.0, 4.4 * r, length(p)));
  float alpha = min(1.0, line + glow) * vColor.a;
  gl_FragColor = vec4(vColor.rgb * alpha, alpha);
}`;

function webgl(gl: WebGLRenderingContext): Renderer | null {
  const program = gl.createProgram();
  const buffer = gl.createBuffer();
  function dispose() {
    // biome-ignore lint/correctness/useHookAtTopLevel: WebGL 的着色程序切换。
    gl.useProgram(null);
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
  }
  if (!program || !buffer) {
    dispose();
    return null;
  }
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) {
      dispose();
      return null;
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    // 已挂接的着色器随程序一起释放，链接失败也能清理。
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    dispose();
    return null;
  }
  // biome-ignore lint/correctness/useHookAtTopLevel: WebGL 的着色程序切换。
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  for (const [offset, name] of ["aPoint", "aColor"].entries()) {
    const at = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 4, gl.FLOAT, false, STRIDE * 4, offset * 16);
  }
  const view = gl.getUniformLocation(program, "uView");
  const ratio = gl.getUniformLocation(program, "uDpr");
  const maxPoint = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)?.[1] ?? 64;
  gl.uniform1f(gl.getUniformLocation(program, "uMaxPoint"), maxPoint);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  let bytes = 0;
  return {
    draw(data, dpr) {
      const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
      gl.viewport(0, 0, w, h);
      if (data.byteLength !== bytes) {
        bytes = data.byteLength;
        gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.DYNAMIC_DRAW);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
      gl.uniform2f(view, w, h);
      gl.uniform1f(ratio, dpr);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.POINTS, 0, data.length / STRIDE);
    },
    dispose,
  };
}

function draw2d(
  ctx: CanvasRenderingContext2D,
  data: Float32Array,
  dpr: number,
) {
  const { width, height } = ctx.canvas;
  ctx.resetTransform();
  ctx.clearRect(0, 0, width, height);
  ctx.lineJoin = "round";
  // 按固定下标抽样，降低每帧描边次数，滚动时同一批粒子始终可见。
  const step = STRIDE * Math.ceil(data.length / (STRIDE * 3000));
  for (let i = 0; i < data.length; i += step) {
    const x = data[i];
    const y = data[i + 1];
    const size = data[i + 2];
    if (x < -size || x > width + size || y < -size || y > height + size)
      continue;
    const c = Math.cos(data[i + 3]);
    const s = Math.sin(data[i + 3]);
    ctx.setTransform(c, -s, s, c, x, y);
    const r = size * 0.223;
    ctx.lineWidth = Math.min(r, dpr + size * 0.018);
    ctx.strokeStyle = `rgb(${Math.round(data[i + 4] * 255)} ${Math.round(data[i + 5] * 255)} ${Math.round(data[i + 6] * 255)})`;
    ctx.globalAlpha = data[i + 7];
    ctx.beginPath();
    ctx.moveTo(0, 2 * r);
    ctx.lineTo(-Math.sqrt(3) * r, -r);
    ctx.lineTo(Math.sqrt(3) * r, -r);
    ctx.closePath();
    ctx.stroke();
  }
}

export function createRenderer(
  canvas: HTMLCanvasElement,
  redraw: () => void,
): Renderer {
  let gl: WebGLRenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl", { antialias: false });
  } catch {
    // 浏览器可能禁用硬件加速。
  }
  let gpu = gl && !gl.isContextLost() ? webgl(gl) : null;
  let fallback: HTMLCanvasElement | undefined;
  const display = canvas.style.display;
  function lost(event: Event) {
    event.preventDefault();
    // 上下文丢失后旧资源全部失效，恢复时要重新链接着色器。
    gpu = null;
    redraw();
  }
  function restored() {
    gpu = gl && webgl(gl);
    if (gpu) {
      fallback?.remove();
      fallback = undefined;
      canvas.style.display = display;
    }
    redraw();
  }
  canvas.addEventListener("webglcontextlost", lost);
  canvas.addEventListener("webglcontextrestored", restored);
  return {
    draw(data, dpr) {
      if (gpu) return gpu.draw(data, dpr);
      // 同一画布不能从 WebGL 改成 2D，恢复前临时用相邻的画布。
      if (gl && !fallback) {
        fallback = document.createElement("canvas");
        canvas.after(fallback);
        canvas.style.display = "none";
      }
      const target = fallback ?? canvas;
      if (target.width !== canvas.width) target.width = canvas.width;
      if (target.height !== canvas.height) target.height = canvas.height;
      const ctx = target.getContext("2d");
      if (ctx) draw2d(ctx, data, dpr);
    },
    dispose() {
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
      fallback?.remove();
      canvas.style.display = display;
      gpu?.dispose();
    },
  };
}
