import type { Point } from "../types.ts";

// 与 SVG matrix(a b c d e f) 一致，使用列向量。
export type Matrix = [number, number, number, number, number, number];
export const identity: Matrix = [1, 0, 0, 1, 0, 0];
export const translate = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export const scale = (x: number, y = x): Matrix => [x, 0, 0, y, 0, 0];
export function rotate(angle: number): Matrix {
  const c = Math.cos(angle),
    s = Math.sin(angle);
  return [c, s, -s, c, 0, 0];
}
export function apply([a, b, c, d, e, f]: Matrix, [x, y]: Point): Point {
  return [a * x + c * y + e, b * x + d * y + f];
}
export function multiply(
  [a, b, c, d, e, f]: Matrix,
  [g, h, i, j, k, l]: Matrix,
): Matrix {
  return [
    a * g + c * h,
    b * g + d * h,
    a * i + c * j,
    b * i + d * j,
    a * k + c * l + e,
    b * k + d * l + f,
  ];
}
export function compose(...matrices: Matrix[]) {
  return matrices.reduce(multiply, identity);
}
