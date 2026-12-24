/* 金属轮廓着色器：给一张图，把不透明的部分当成形状，做成一枚镀铬徽章。不依赖 React，形状可以来自 SVG、图片、div 画出来的 canvas。
   做法：先算出每个像素离轮廓多远（距离场），从外到里分三层：一圈亮边、一道暗槽、鼓起来的弧面。
   弧面不打光，按法线反射一个上白下黑的环境，分界很硬，镀铬的样子就是这么来的。最后把形状往背光方向拖出一段灰色侧壁。 */

import { createStage, fit, present } from "../gl";
import { METAL_DEFAULTS, type MetalOptions } from "./defaults";

/** 一个形状的距离场：每个像素离轮廓多远，里面为正、外面为负，单位是画布像素 */
export type MetalShape = { width: number; height: number; distance: Float32Array; unit: number };

const FAR = 1e20;

/** 精确欧氏距离变换（Felzenszwalb），对每一行、每一列各走一遍，耗时和像素数成正比 */
function transform(grid: Float64Array, width: number, height: number) {
  const n = Math.max(width, height);
  const f = new Float64Array(n);
  const z = new Float64Array(n + 1);
  const v = new Int32Array(n);
  const line = (offset: number, stride: number, length: number) => {
    for (let q = 0; q < length; q++) f[q] = grid[offset + q * stride];
    v[0] = 0;
    z[0] = -FAR;
    z[1] = FAR;
    for (let q = 1, k = 0; q < length; q++) {
      let s: number;
      do {
        const r = v[k];
        s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2;
      } while (s <= z[k] && --k > -1);
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = FAR;
    }
    for (let q = 0, k = 0; q < length; q++) {
      while (z[k + 1] < q) k++;
      grid[offset + q * stride] = f[v[k]] + (q - v[k]) ** 2;
    }
  };
  for (let x = 0; x < width; x++) line(x, width, height);
  for (let y = 0; y < height; y++) line(y * width, 1, width);
}

/** 从画布的透明度读出形状；整张都透明时返回 null。画布里有不允许跨域读取的图片会抛错 */
export function readShape(ctx: CanvasRenderingContext2D): MetalShape | null {
  const { width, height } = ctx.canvas;
  const { data } = ctx.getImageData(0, 0, width, height);
  const outer = new Float64Array(width * height);
  const inner = new Float64Array(width * height);
  let [left, right, top, bottom] = [width, -1, height, -1];
  const alpha = (x: number, y: number) => data[(Math.min(Math.max(y, 0), height - 1) * width + Math.min(Math.max(x, 0), width - 1)) * 4 + 3] / 255;
  for (let i = 0; i < outer.length; i++) {
    const x = i % width;
    const y = (i - x) / width;
    const a = alpha(x, y);
    const [l, r, t, b] = [alpha(x - 1, y), alpha(x + 1, y), alpha(x, y - 1), alpha(x, y + 1)];
    const inside = a >= 0.5;
    outer[i] = inside ? 0 : FAR;
    inner[i] = inside ? FAR : 0;
    // 轮廓是透明度过半的那条线。紧挨着它的像素按坡度算出不到一像素的距离，没有锯齿，低清图放大后的宽边也不会出台阶
    if ([l, r, t, b].some((v) => v >= 0.5 !== inside)) (inside ? inner : outer)[i] = Math.min(Math.abs(a - 0.5) / Math.max(Math.hypot(r - l, b - t) / 2, 1e-3), 1) ** 2;
    if (a < 0.5) continue;
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = y;
  }
  if (right < 0) return null;
  transform(outer, width, height);
  transform(inner, width, height);
  const distance = new Float32Array(outer.length);
  let reach = 0;
  for (let i = 0; i < distance.length; i++) {
    distance[i] = Math.sqrt(inner[i]) - Math.sqrt(outer[i]);
    reach = Math.max(reach, distance[i]);
  }
  // 参数的比例尺：形状的短边；细长的笔画按笔画粗细收，亮边不会把细字吃光
  return { width, height, distance, unit: Math.min(right - left + 1, bottom - top + 1, reach * 7) };
}

/** 三遍方框模糊，近似高斯。边缘外按最近的像素算 */
function blur(from: Float32Array, width: number, height: number, sigma: number) {
  const r = Math.round(sigma * 0.95);
  if (r < 1) return from;
  let a = from.slice();
  let b = new Float32Array(a.length);
  const pass = (stride: number, length: number, step: number, count: number) => {
    for (let c = 0; c < count; c++) {
      const at = (i: number) => a[c * step + Math.min(Math.max(i, 0), length - 1) * stride];
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += at(i);
      for (let i = 0; i < length; i++) {
        b[c * step + i * stride] = sum / (2 * r + 1);
        sum += at(i + r + 1) - at(i - r);
      }
    }
    [a, b] = [b, a];
  };
  for (let i = 0; i < 3; i++) {
    pass(1, width, width, height);
    pass(width, height, 1, width);
  }
  return a;
}

/** 着色器要的贴图：离轮廓的距离，加上弧面的朝向（模糊后的距离场的斜率，所以尖角和中线都是圆滑的） */
function fieldOf({ width, height, distance, unit }: MetalShape, outline: number, smooth: number) {
  const line = outline * unit;
  const d = line > 0 ? distance.map((v) => line / 2 - Math.abs(v - line / 2)) : distance;
  const s = blur(d, width, height, smooth * (line > 0 ? Math.min(unit, line * 3.5) : unit));
  const out = new Float32Array(width * height * 4);
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i++) {
      out[i * 4] = d[i];
      out[i * 4 + 1] = (s[x < width - 1 ? i + 1 : i] - s[x ? i - 1 : i]) / 2;
      out[i * 4 + 2] = (s[y < height - 1 ? i + width : i] - s[y ? i - width : i]) / 2;
    }
  return out;
}

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uField;
uniform vec2 uSize, uLight;
uniform float uRim, uGroove, uBevel, uHorizon, uSoft, uBounce, uDepth;
out vec4 color;

vec3 field(vec2 p) { return texture(uField, p / uSize).xyz; }
float cover(float d) { return clamp(d + 0.5, 0.0, 1.0); }
// 从 0 到 1 的过渡，至少 1 像素宽，图形很小时也不出锯齿
float ramp(float at, float d) { return smoothstep(-0.8, 0.8, d - at); }

void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  vec3 f = field(p);
  float d = f.x;
  vec2 out2 = -f.yz;

  // 弧面：边缘竖直，往里慢慢放平；up 是朝光的程度，1 正对着光，-1 背光
  float t = clamp((d - uRim - uGroove) / uBevel, 0.0, 1.0);
  float up = dot(out2 * (1.0 - t), uLight);
  float sky = 1.0 - 0.05 * smoothstep(0.5, 1.0, up);
  float ground = 0.05 + uBounce * smoothstep(-0.62, -0.95, up);
  // 朝侧面的地方分界放宽，出现银灰的渐变；正上正下的分界是硬的
  float aside = length(out2 * (1.0 - t)) - abs(up);
  float soft = uSoft * (1.0 + 2.5 * aside);
  float tone = mix(ground, sky, smoothstep(-uHorizon - soft, -uHorizon + soft, up));

  // 暗槽，再外面一圈亮边：亮边像一根细圆条，中间最亮
  float slot = 0.1 + 0.28 * max(dot(out2, uLight), 0.0);
  tone = mix(slot, tone, ramp(uRim + uGroove, d));
  float across = clamp(d / uRim, 0.0, 1.0) * 2.0 - 1.0;
  float ring = mix(0.6, 1.0, 1.0 - across * across) * (0.9 + 0.1 * abs(dot(out2, uLight)));
  tone = mix(ring, tone, ramp(uRim, d));

  // 侧壁：往光的方向找，厚度以内碰得到形状，就是被拖出来的那一段
  float wall = 0.0, dark = 0.1, face = cover(d);
  if (face < 1.0 && uDepth > 0.0) {
    int steps = int(clamp(ceil(uDepth), 1.0, 64.0));
    for (int i = 1; i <= steps; i++) {
      vec3 g = field(p + uLight * uDepth * float(i) / float(steps));
      float c = cover(g.x);
      if (c > wall) {
        wall = c;
        vec2 n = normalize(-g.yz + 1e-5);
        // 侧壁也是镜面，朝向一变就扫过一道光
        float stripe = pow(0.5 + 0.5 * cos(5.0 * atan(n.y, n.x) + 0.8), 5.0);
        dark = 0.13 + 0.42 * stripe * (1.0 - abs(dot(n, uLight))) + 0.08 * float(i) / float(steps);
      }
      if (wall >= 1.0) break;
    }
  }
  float alpha = max(face, wall);
  color = vec4(vec3(mix(dark, tone, face)) * alpha, alpha);
}`;

const stage = createStage(FRAGMENT, ["uSize", "uLight", "uRim", "uGroove", "uBevel", "uHorizon", "uSoft", "uBounce", "uDepth"] as const, (gl) => {
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [key, value] of [
    [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
    [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
  ])
    gl.texParameteri(gl.TEXTURE_2D, key, value);
});

const fields = new WeakMap<MetalShape, { key: string; data: Float32Array }>();

/** 把形状画成金属，铺满 target；target 要和读形状时的画布一样大。options 只写要改的项。设备画不了时返回 false */
export function drawMetal(target: CanvasRenderingContext2D, shape: MetalShape, options?: Partial<MetalOptions>) {
  const s = stage();
  if (!s) return false;
  const { gl, at } = s;
  const o = { ...METAL_DEFAULTS, ...options };
  const { width, height, unit } = shape;
  // 只留轮廓时按线的粗细折算，细线上也分得出亮边、暗槽和弧面
  const face = o.outline > 0 ? Math.min(unit, (o.outline * unit * 7) / 2) : unit;
  // 只有轮廓粗细和圆滑程度要重算贴图，其余参数只重画
  const key = `${o.outline} ${o.smooth}`;
  let field = fields.get(shape);
  if (field?.key !== key) fields.set(shape, (field = { key, data: fieldOf(shape, o.outline, o.smooth) }));
  fit(target.canvas, s.canvas);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.FLOAT, field.data);
  const a = (o.angle * Math.PI) / 180;
  gl.uniform2f(at.uSize, width, height);
  gl.uniform2f(at.uLight, Math.sin(a), -Math.cos(a));
  gl.uniform1f(at.uRim, Math.max(o.rim * face, 0.01));
  gl.uniform1f(at.uGroove, o.groove * face);
  gl.uniform1f(at.uBevel, Math.max(o.bevel * face, 0.01));
  gl.uniform1f(at.uHorizon, o.horizon);
  gl.uniform1f(at.uSoft, Math.max(o.soft, 0.001));
  gl.uniform1f(at.uBounce, o.bounce);
  gl.uniform1f(at.uDepth, o.depth * unit);
  present(s, target);
  return true;
}
