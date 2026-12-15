import { pickUV, stride } from "../../../../../packages/garment/src/picking";
import {
  materials,
  type Material,
} from "../../../../../packages/garment/src/materials";
import type { Style } from "../../../../../packages/garment/src/styles";
import {
  drape,
  accordionSection,
  shawlSection,
  scarfSection,
  silk,
  section,
  type Skirt,
} from "../../../../../packages/garment/src/pleat";

// 面料在 CPU 端折叠，深度测试处理折板遮挡。切换视角不重新生成纹理。
export function preview(
  canvas: HTMLCanvasElement,
  cloth: HTMLCanvasElement,
  frame?: HTMLElement | null,
) {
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
 out vec2 coord; out float depth;
 out float light; out float ridge;
 void main(){gl_Position=vec4(position,1.);coord=uv;depth=-position.z*1200.;light=shade.x; ridge=shade.y;}`,
  );
  shader(
    gl,
    gl.FRAGMENT_SHADER,
    `#version 300 es
 precision highp float;
 in vec2 coord;
 in float light; in float ridge;
 uniform sampler2D fabric;
 uniform vec4 weave;
 uniform float viewScale;
 in float depth;
 out vec4 color;
 // 面料坐标以毫米计，纱线随布面运动。视距较远时滤掉无法分辨的纱线。
 float hash(vec2 p){
   vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
   p3+=dot(p3,p3.yzx+33.33);
   return fract((p3.x+p3.y)*p3.z);
 }
 float noise(vec2 p){
   vec2 i=floor(p),f=fract(p);
   f=f*f*(3.-2.*f);
   return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
     mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y)-.5;
 }
 void main(){
   vec3 dye=texture(fabric,coord).rgb;
   vec2 mm=coord*vec2(textureSize(fabric,0))*.5;
   vec2 footprint=fwidth(mm);
   vec2 visible=1.-smoothstep(vec2(.46),vec2(1.25),footprint*weave.x);
   float warp=noise(mm*vec2(.83,.065))*visible.x;
   float weft=noise(mm*vec2(.075,.89))*visible.y;
   vec2 phase=mm*vec2(2.95,3.12)*weave.x+vec2(weft,warp)*.28;
   vec2 yarn=cos(phase)*visible;
   float over=.5+.5*cos(phase.x*.5)*cos(phase.y*.5);
   float thread=mix(yarn.x,yarn.y,over);
   float slub=noise(mm*vec2(.29,.024))+.65*noise(mm*vec2(.02,.25));
   float crease=abs(ridge);
   float occlusion=1.-.24*pow(crease,3.);
   float ripple=sin(mm.x*.057+sin(mm.y*.009))+.36*sin(mm.x*.13+mm.y*.012);
   float highlight=pow(max(0.,1.-abs(ridge+.24)),3.)*smoothstep(.0,.18,crease);
   // 正交相机，深度梯度随视角改变。沿经纱的反光比横跨纱线的反光更宽。
   vec2 slope=vec2(dFdx(depth),dFdy(depth))*viewScale;
   vec3 n=normalize(vec3(-slope,1.));
   vec3 halfLight=normalize(vec3(-.27,.31,1.));
   vec2 across=vec2(dFdx(coord.x),dFdy(coord.x));
   across/=max(length(across),.000001);
   vec2 glint=n.xy-halfLight.xy+across*(.13*ripple+.04*thread);
   float width=.085+.34*weave.y;
   float anisotropic=exp(-(pow(abs(dot(glint,across)),2.)+.15*dot(glint,glint))/(width*width));
   float fiber=(.085*(warp+weft)+.074*thread+.11*slub)*weave.y*1.7;
   float sheen=weave.z*(anisotropic+.36*highlight+.22*pow(1.-n.z,2.));
   float embroidery=weave.w*smoothstep(.07,.38,dye.r-dye.b)*smoothstep(.36,.86,dye.r);
   vec3 gold=vec3(.83,.54,.2)*embroidery*(.12+.66*anisotropic+.25*thread);
   vec3 base=dye*(light*occlusion+.026*ripple+fiber);
   color=vec4(base+(gold+sheen*(.6+.4*dye))*light*occlusion,1.);
 }`,
  );
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error("着色器链接失败");
  // biome-ignore lint/correctness/useHookAtTopLevel: WebGL API，不是 React Hook。
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  const weave = gl.getUniformLocation(program, "weave");
  const viewScale = gl.getUniformLocation(program, "viewScale");
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  for (const [i, size, offset] of [
    [0, 3, 0],
    [1, 2, 12],
    [2, 2, 20],
  ]) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(
      i,
      size,
      gl.FLOAT,
      false,
      stride * Float32Array.BYTES_PER_ELEMENT,
      offset,
    );
  }
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cloth);
  for (const param of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
    gl.texParameteri(gl.TEXTURE_2D, param, gl.CLAMP_TO_EDGE);
  gl.texParameteri(
    gl.TEXTURE_2D,
    gl.TEXTURE_MIN_FILTER,
    gl.LINEAR_MIPMAP_LINEAR,
  );
  const filter = gl.getExtension("EXT_texture_filter_anisotropic");
  if (filter)
    gl.texParameterf(
      gl.TEXTURE_2D,
      filter.TEXTURE_MAX_ANISOTROPY_EXT,
      Math.min(4, gl.getParameter(filter.MAX_TEXTURE_MAX_ANISOTROPY_EXT)),
    );
  gl.generateMipmap(gl.TEXTURE_2D);
  let mesh: Float32Array = new Float32Array();
  return {
    canvas,
    pick(clientX: number, clientY: number) {
      const box = canvas.getBoundingClientRect();
      const uv = pickUV(
        mesh,
        (2 * (clientX - box.left)) / box.width - 1,
        1 - (2 * (clientY - box.top)) / box.height,
      );
      return (
        uv && { x: (uv.u * cloth.width) / 2, y: (uv.v * cloth.height) / 2 }
      );
    },
    snapshot(
      params: Skirt,
      open: number,
      style: Style,
      material: Material = "silk",
    ) {
      canvas.width = 840;
      canvas.height = 1000;
      this.draw(
        params,
        open,
        style === "shawl" ? -0.14 : -0.48,
        1,
        0.18,
        style,
        null,
        undefined,
        material,
      );
      return canvas;
    },
    draw(
      params: Skirt,
      open: number,
      angle: number,
      zoom: number,
      tilt: number,
      style: Style,
      phase: number | null = null,
      pan = { x: 0, y: 0 },
      material: Material = "silk",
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
      const length = cloth.height / 2;
      const soft = style === "scarf" || style === "shawl";
      const mamian = style === "mamian";
      const width =
        style === "shawl"
          ? 650
          : style === "scarf"
            ? silk.side
            : mamian
              ? Math.max(
                  590,
                  params.door +
                    (2 * params.count * (params.p + 2 * params.d)) / Math.PI,
                )
              : 735;
      const height =
        style === "shawl" ? 995 : style === "pleated" ? length * 1.06 : length;
      // 以悬浮控件之间的净空取景，但让 WebGL 在整张画布上绘制。
      const fw = frame ? frame.clientWidth * ratio : w;
      const fh = frame ? frame.clientHeight * ratio : h;
      const cx = frame ? (2 * frame.offsetLeft * ratio + fw) / w - 1 : 0;
      const cy = frame ? 1 - (2 * frame.offsetTop * ratio + fh) / h : 0;
      const scale =
        zoom *
        Math.min(
          ((frame ? 1.92 : 1.79) * fh) / h / height,
          (1.86 * fw) / h / width,
        );
      gl.uniform4fv(weave, materials[material].values);
      gl.uniform1f(viewScale, scale * h * 0.5);
      const vertices: number[] = [];
      const levels = style === "shawl" ? 84 : 22;
      function row(t: number) {
        const points =
          style === "scarf"
            ? scarfSection(t)
            : style === "shawl"
              ? shawlSection(t)
              : mamian
                ? section(params, t, open)
                : accordionSection(t, open);
        return points.map(
          (point: { x: number; z: number; u: number; y?: number }) => {
            const { u } = point;
            const { x, z, lift } = soft
              ? { ...point, lift: 0 }
              : drape(point.x, point.z, t, phase);
            const a = x * cos + z * sin,
              b = z * cos - x * sin,
              y = point.y ?? (0.5 - t) * length + lift;
            return {
              a,
              b,
              vertex: [
                cx + (pan.x * fw) / w + (a * scale * h) / w,
                cy - (pan.y * fh) / h + (y * ct - b * st) * scale,
                -(b * ct + y * st) / 1200,
                (u * 2) / cloth.width,
                t,
              ],
            };
          },
        );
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
          const dy = right.vertex[1] - left.vertex[1];
          const facing =
            style === "shawl"
              ? (Math.hypot(dx, dy / scale) * 0.86 + dz * 0.5) /
                (Math.hypot(norm, dy / scale) || 1)
              : (dx * 0.86 + dz * 0.5) / norm;
          const light =
            0.53 + 0.65 * (soft ? Math.abs(facing) : Math.max(0, facing));
          const local = i % (1 + params.count * 3);
          const inner = mamian && local > 0 && local % 3 !== 1;
          const tint = inner ? 0.64 + (0.4 * open * j) / levels : 1;
          const l = light * tint;
          const edge = soft ? 0 : mamian && local === 0 ? 0.5 : 1;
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
      mesh = new Float32Array(vertices);
      gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.length / stride);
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
