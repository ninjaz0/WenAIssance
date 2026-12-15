// 与 WebGL 的正交顶点一致，每顶点依次为裁剪坐标、布面 UV、亮度和褶边。
export const stride = 7;
export function pickUV(mesh: Float32Array, x: number, y: number) {
  let closest = 1;
  let hit: { u: number; v: number } | undefined;
  for (let a = 0; a < mesh.length; a += stride * 3) {
    const b = a + stride,
      c = b + stride;
    const bx = mesh[b] - mesh[a],
      by = mesh[b + 1] - mesh[a + 1];
    const cx = mesh[c] - mesh[a],
      cy = mesh[c + 1] - mesh[a + 1];
    const det = bx * cy - by * cx;
    if (Math.abs(det) < 1e-12) continue;
    const dx = x - mesh[a],
      dy = y - mesh[a + 1];
    const wb = (dx * cy - dy * cx) / det;
    const wc = (bx * dy - by * dx) / det;
    const wa = 1 - wb - wc;
    if (wa < 0 || wb < 0 || wc < 0) continue;
    const at = (i: number) =>
      wa * mesh[a + i] + wb * mesh[b + i] + wc * mesh[c + i];
    const z = at(2);
    if (z < -1 || z >= closest) continue;
    closest = z;
    hit = { u: at(3), v: at(4) };
  }
  return hit;
}
