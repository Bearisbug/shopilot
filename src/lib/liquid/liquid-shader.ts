/* 液态融合着色器：几块圆角矩形像水珠一样粘成一块。不依赖 React。
   做法：每块算出距离场，用平滑的最小值合到一起，靠近的地方自动长出一段弧；轮廓由公式直接算出，放大也不糊。 */

import { createStage, fit, present } from "../gl";
import { LIQUID_DEFAULTS, type LiquidOptions } from "./defaults";

export type Box = { x: number; y: number; width: number; height: number; radius: number };
export const MAX_BOXES = 8;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uSize;
uniform vec4 uBox[${MAX_BOXES}];
uniform float uRadius[${MAX_BOXES}];
uniform int uCount;
uniform float uBlend, uShadow, uPx;
uniform vec4 uFill;
out vec4 color;

float box(vec2 p, vec4 b, float r) {
  vec2 q = abs(p - b.xy) - b.zw + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float shape(vec2 p) {
  float d = box(p, uBox[0], uRadius[0]);
  for (int i = 1; i < uCount; i++) {
    float e = box(p, uBox[i], uRadius[i]);
    float h = max(uBlend - abs(d - e), 0.0) / uBlend;
    d = min(d, e) - h * h * uBlend * 0.25;
  }
  return d;
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  float d = shape(p);
  float a = clamp(0.5 - d, 0.0, 1.0) * uFill.a;
  float s = uShadow > 0.0 ? uShadow * (1.0 - smoothstep(-12.0 * uPx, 28.0 * uPx, shape(p - vec2(0.0, 8.0 * uPx)))) : 0.0;
  color = vec4(uFill.rgb * a, a + s * (1.0 - a));
}`;

const stage = createStage(FRAGMENT, ["uSize", "uBox", "uRadius", "uCount", "uBlend", "uShadow", "uPx", "uFill"] as const);

/** 这台设备能不能画 */
export const canDrawLiquid = () => stage() !== null;

/** 把几块圆角矩形融成一块画到 target。坐标用 CSS 像素，scale 是每个 CSS 像素对应几个画布像素，fill 是 0–1 的 RGBA。最多 8 块 */
export function drawLiquid(target: CanvasRenderingContext2D, boxes: readonly Box[], fill: readonly [number, number, number, number], scale: number, options?: Partial<LiquidOptions>) {
  const s = stage();
  if (!s) return false;
  const { gl, at } = s;
  const o = { ...LIQUID_DEFAULTS, ...options };
  const shown = boxes.slice(0, MAX_BOXES);
  if (!shown.length) {
    target.clearRect(0, 0, target.canvas.width, target.canvas.height);
    return true;
  }
  fit(target.canvas, s.canvas);
  gl.uniform2f(at.uSize, target.canvas.width, target.canvas.height);
  gl.uniform4fv(at.uBox, shown.flatMap((b) => [b.x + b.width / 2, b.y + b.height / 2, b.width / 2, b.height / 2].map((v) => v * scale)));
  gl.uniform1fv(at.uRadius, shown.map((b) => Math.max(Math.min(b.radius, b.width / 2, b.height / 2), 0) * scale));
  gl.uniform1i(at.uCount, shown.length);
  gl.uniform1f(at.uBlend, Math.max(o.blend * scale, 0.01));
  gl.uniform1f(at.uShadow, o.shadow);
  gl.uniform1f(at.uPx, scale);
  gl.uniform4f(at.uFill, ...fill);
  present(s, target);
  return true;
}
