import {
  drape,
  scarfSection,
  silk,
  section,
  type Skirt,
} from "../../../../../packages/garment/src/pleat";

// 面料在 CPU 端折叠，深度测试处理折板遮挡。切换视角不重新生成纹理。
export function preview(canvas: HTMLCanvasElement, cloth: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: true,
  });
  if (!gl) return null;
  const program = gl.createProgram();
  function shader(ctx: WebGL2RenderingContext, type: number, source: string) {
    const s = ctx.createShader(type);
    if (!s) throw Error("无法创建着色器");
    ctx.shaderSource(s, source);
    ctx.compileShader(s);
    if (!ctx.getShaderParameter(s, ctx.COMPILE_STATUS))
      throw Error(ctx.getShaderInfoLog(s) ?? "编译失败");
    ctx.attachShader(program, s);
    ctx.deleteShader(s);
  }
  shader(
    gl,
    gl.VERTEX_SHADER,
    `#version 300 es
 layout(location=0) in vec3 position;
 layout(location=1) in vec2 uv;
 layout(location=2) in vec2 shade;
 out vec2 coord;
 out float light; out float ridge;
 void main(){gl_Position=vec4(position,1.);coord=uv;light=shade.x; ridge=shade.y;}`,
  );
  shader(
    gl,
    gl.FRAGMENT_SHADER,
    `#version 300 es
 precision highp float;
 in vec2 coord;
 in float light; in float ridge;
 uniform sampler2D fabric;
 out vec4 color;
 void main(){
 vec3 dye=texture(fabric,coord).rgb;
 float grain=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.545);
 float crease=abs(ridge);
 float highlight=pow(max(0.,1.-abs(ridge+.24)),3.);
 float woven=.018*sin(coord.y*3050.)+.016*cos(coord.x*3730.);
 float occlusion=1.-.24*pow(crease,3.);
 float sheen=.058*highlight*step(.01,crease);
 color=vec4(dye*(light*occlusion+woven+.061*(grain-.5))+sheen*light,1.);
 }`,
  );
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error("着色器链接失败");
  // biome-ignore lint/correctness/useHookAtTopLevel: WebGL API，不是 React Hook。
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  for (const [i, size, offset] of [
    [0, 3, 0],
    [1, 2, 12],
    [2, 2, 20],
  ]) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, size, gl.FLOAT, false, 28, offset);
  }
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cloth);
  for (const param of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
    gl.texParameteri(gl.TEXTURE_2D, param, gl.CLAMP_TO_EDGE);
  gl.generateMipmap(gl.TEXTURE_2D);
  return {
    snapshot(params: Skirt, open: number) {
      canvas.width = 840;
      canvas.height = 1000;
      this.draw(params, open, -0.48, 1, 0.18);
      return canvas;
    },
    draw(
      params: Skirt,
      open: number,
      angle: number,
      zoom: number,
      tilt: number,
      scarf = false,
      phase: number | null = null,
    ) {
      const ratio = Math.min(2, window.devicePixelRatio);
      const w = canvas.isConnected
          ? Math.round(canvas.clientWidth * ratio)
          : canvas.width,
        h = canvas.isConnected
          ? Math.round(canvas.clientHeight * ratio)
          : canvas.height;
      if (!w || !h) return;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const cos = Math.cos(angle),
        sin = Math.sin(angle),
        ct = Math.cos(tilt),
        st = Math.sin(tilt);
      const length = scarf ? silk.side : params.length;
      const width = scarf
        ? silk.side
        : Math.max(
            590,
            params.door +
              (2 * params.count * (params.p + 2 * params.d)) / Math.PI,
          );
      const scale = zoom * Math.min(1.79 / length, (1.86 * w) / h / width);
      const vertices: number[] = [];
      const levels = 22;
      function row(t: number) {
        const points = scarf ? scarfSection(t) : section(params, t, open);
        return points.map((point) => {
          const { u } = point;
          const { x, z, lift } = scarf
            ? { ...point, lift: 0 }
            : drape(point.x, point.z, t, phase);
          const a = x * cos + z * sin,
            b = z * cos - x * sin,
            y = (0.5 - t) * length + lift;
          return {
            a,
            b,
            vertex: [
              (a * scale * h) / w,
              (y * ct - b * st) * scale,
              -(b * ct + y * st) / 1200,
              (u * 2) / cloth.width,
              t,
            ],
          };
        });
      }
      let top = row(0);
      for (let j = 1; j <= levels; j++) {
        const bottom = row(j / levels);
        for (let i = 0; i < bottom.length - 1; i++) {
          const left = bottom[i],
            right = bottom[i + 1];
          const dx = right.a - left.a,
            dz = right.b - left.b;
          const norm = Math.hypot(dx, dz) || 1;
          const facing = (dx * 0.86 + dz * 0.5) / norm;
          const light =
            0.53 + 0.65 * (scarf ? Math.abs(facing) : Math.max(0, facing));
          const local = i % (1 + params.count * 3);
          const inner = !scarf && local > 0 && local % 3 !== 1;
          const tint = inner ? 0.64 + (0.4 * open * j) / levels : 1;
          const l = light * tint;
          const edge = scarf ? 0 : local === 0 ? 0.5 : 1;
          vertices.push(
            ...top[i].vertex,
            l,
            -edge,
            ...left.vertex,
            l,
            -edge,
            ...right.vertex,
            l,
            edge,
            ...right.vertex,
            l,
            edge,
            ...top[i + 1].vertex,
            l,
            edge,
            ...top[i].vertex,
            l,
            -edge,
          );
        }
        top = bottom;
      }
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array(vertices),
        gl.DYNAMIC_DRAW,
      );
      gl.drawArrays(gl.TRIANGLES, 0, vertices.length / 7);
    },
    dispose() {
      gl.deleteTexture(texture);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      if (!canvas.isConnected)
        gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
