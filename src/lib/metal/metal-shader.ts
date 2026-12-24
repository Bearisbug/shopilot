/* 金属轮廓着色器：给一张图，把不透明的部分当成形状，做成一枚镀铬徽章。不依赖 React，形状可以来自 SVG、图片、div 画出来的 canvas。
   做法：先算出每个像素离轮廓多远（距离场），从外到里分三层：一圈亮边、一道暗槽、鼓起来的弧面。
   弧面不打光，按法线反射一个上白下黑的环境，分界很硬，镀铬的样子就是这么来的。
   传进时间，环境就沿一个方向像液体一样流动，并且每隔一个周期扫过一道光。最后往背光方向拖出一段渐淡的投影。 */

import { createStage, fit, present } from "../gl";
import { METAL_DEFAULTS, type MetalOptions } from "./defaults";

/** 一个形状的距离场：每个像素离轮廓多远，里面为正、外面为负，单位是画布像素 */
export type MetalShape = { width: number; height: number; distance: Float32Array; unit: number; box: { x: number; y: number; width: number; height: number } };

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
  const box = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  return { width, height, distance, box, unit: Math.min(box.width, box.height, reach * 7) };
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
uniform vec2 uSize, uLight, uCenter, uAlong;
uniform vec4 uShadow; // 长度、弥散、不透明度、渐淡
uniform float uRim, uGroove, uBevel, uHorizon, uSoft, uBounce, uScale, uSpan, uFlow, uSweep, uSweepWidth, uTime;
out vec4 color;

vec3 field(vec2 p) { return texture(uField, p / uSize).xyz; }
float cover(float d) { return clamp(d + 0.5, 0.0, 1.0); }
// 从 0 到 1 的过渡，至少 1 像素宽，图形很小时也不出锯齿
float ramp(float at, float d) { return smoothstep(-0.8, 0.8, d - at); }

vec2 hash(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453) * 2.0 - 1.0;
}
// 梯度噪声：平滑、不重复的起伏，大约在 -0.7 到 0.7 之间
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(dot(hash(i), f), dot(hash(i + vec2(1, 0)), f - vec2(1, 0)), u.x),
             mix(dot(hash(i + vec2(0, 1)), f - vec2(0, 1)), dot(hash(i + vec2(1, 1)), f - vec2(1, 1)), u.x), u.y);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  vec3 f = field(p);
  float d = f.x;
  vec2 out2 = -f.yz;

  // 弧面：边缘竖直，往里慢慢放平；up 是朝光的程度，1 正对着光，-1 背光
  float t = clamp((d - uRim - uGroove) / uBevel, 0.0, 1.0);
  vec2 tilt = out2 * (1.0 - t);
  float up = dot(tilt, uLight);

  // 流动：花纹整体沿 uAlong 往前走，自己再慢慢变形，像水银在表面上淌
  vec2 q = vec2(dot(p - uCenter, uAlong), dot(p - uCenter, vec2(-uAlong.y, uAlong.x)));
  vec2 w = q / uScale * 1.6 - vec2(uTime * 1.5, 0.0);
  float wave = uFlow > 0.0 || uSweep > 0.0 ? noise(w + 0.7 * vec2(noise(w * 1.3 + uTime * 0.35), noise(w * 1.3 + 7.0 - uTime * 0.3))) : 0.0;
  // 平的地方只微微起伏，否则会冒出零散的灰斑，像没擦干净
  up += wave * uFlow * mix(0.4, 1.8, smoothstep(0.0, 0.5, length(tilt)));
  float sky = 1.0 - 0.05 * smoothstep(0.5, 1.0, up);
  float ground = 0.05 + uBounce * smoothstep(-0.62, -0.95, up);
  // 朝侧面的地方分界放宽，出现银灰的渐变；正上正下的分界是硬的
  float aside = max(length(tilt) - abs(dot(tilt, uLight)), 0.0);
  float soft = uSoft * (1.0 + 2.5 * aside);
  float tone = mix(ground, sky, smoothstep(-uHorizon - soft, -uHorizon + soft, up));

  // 暗槽，再外面一圈亮边：亮边像一根细圆条，中间最亮
  float slot = 0.1 + 0.28 * max(dot(out2, uLight), 0.0);
  tone = mix(slot, tone, ramp(uRim + uGroove, d));
  float across = clamp(d / uRim, 0.0, 1.0) * 2.0 - 1.0;
  float ring = mix(0.6, 1.0, 1.0 - across * across) * (0.9 + 0.1 * abs(dot(out2, uLight)));
  tone = mix(ring, tone, ramp(uRim, d));

  // 扫光：一条亮带两侧压暗，白的地方看得见暗边，黑的地方看得见亮芯；带子跟着弧面和起伏弯曲
  if (uSweep > 0.0) {
    float at = q.x / uSpan + 0.5 + wave * 0.22 - dot(tilt, uAlong) * 0.12;
    float reach = uSweepWidth * 3.0 + 0.25;
    float x = (at - mix(-reach, 1.0 + reach, fract(uTime))) / uSweepWidth;
    float side = abs(x) - 1.15;
    tone = mix(tone, 0.42, exp(-side * side * 5.0) * uSweep * 0.75);
    tone = mix(tone, 1.0, exp(-x * x * 2.5) * uSweep);
  }

  // 投影：往光的方向找，碰得到形状就在影子里；越远越淡、边缘越散
  float face = cover(d), dark = 0.0;
  if (face < 1.0 && uShadow.z > 0.0) {
    for (int i = 0; i <= 24; i++) {
      float s = float(i) / 24.0;
      float blur = max(uShadow.y * mix(0.25, 1.0, s), 0.5);
      dark = max(dark, smoothstep(-blur, blur * 0.6, field(p + uLight * uShadow.x * s).x) * (1.0 - uShadow.w * s));
    }
  }
  color = vec4(vec3(tone) * face, face + dark * uShadow.z * (1.0 - face));
}`;

const stage = createStage(FRAGMENT, ["uSize", "uLight", "uCenter", "uAlong", "uShadow", "uRim", "uGroove", "uBevel", "uHorizon", "uSoft", "uBounce", "uScale", "uSpan", "uFlow", "uSweep", "uSweepWidth", "uTime"] as const);

const textures = new WeakMap<MetalShape, { key: string; gl: WebGL2RenderingContext; texture: WebGLTexture }>();

/** 形状的贴图存在显存里，动画时不用每帧传；只有轮廓粗细和圆滑程度变了才重算 */
function bindField(gl: WebGL2RenderingContext, shape: MetalShape, outline: number, smooth: number) {
  const key = `${outline} ${smooth}`;
  const saved = textures.get(shape);
  const texture = saved?.gl === gl ? saved.texture : gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  if (saved?.gl === gl && saved.key === key) return;
  textures.set(shape, { key, gl, texture });
  for (const name of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, name, gl.LINEAR);
  for (const name of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, name, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, shape.width, shape.height, 0, gl.RGBA, gl.FLOAT, fieldOf(shape, outline, smooth));
}

/** 形状不再用了，释放它在显存里的贴图 */
export function releaseShape(shape: MetalShape | null) {
  const saved = shape && textures.get(shape);
  if (!saved) return;
  saved.gl.deleteTexture(saved.texture);
  textures.delete(shape);
}

const toward = (degrees: number) => [Math.sin((degrees * Math.PI) / 180), -Math.cos((degrees * Math.PI) / 180)] as const;

/** 把形状画成金属，铺满 target；target 要和读形状时的画布一样大。options 只写要改的项；seconds 是动画走到第几秒，不传就是静止的一帧，没有扫光。设备画不了时返回 false */
export function drawMetal(target: CanvasRenderingContext2D, shape: MetalShape, options?: Partial<MetalOptions>, seconds?: number) {
  const s = stage();
  if (!s) return false;
  const { gl, at } = s;
  const o = { ...METAL_DEFAULTS, ...options };
  const { width, height, unit, box } = shape;
  // 只留轮廓时按线的粗细折算，细线上也分得出亮边、暗槽和弧面
  const face = o.outline > 0 ? Math.min(unit, (o.outline * unit * 7) / 2) : unit;
  const along = toward(o.direction);
  fit(target.canvas, s.canvas);
  bindField(gl, shape, o.outline, o.smooth);
  gl.uniform2f(at.uSize, width, height);
  gl.uniform2f(at.uLight, ...toward(o.angle));
  gl.uniform2f(at.uCenter, box.x + box.width / 2, box.y + box.height / 2);
  gl.uniform2f(at.uAlong, ...along);
  gl.uniform4f(at.uShadow, o.shadowLength * unit, o.shadowBlur * unit, o.shadowOpacity, o.shadowFade);
  gl.uniform1f(at.uRim, Math.max(o.rim * face, 0.01));
  gl.uniform1f(at.uGroove, o.groove * face);
  gl.uniform1f(at.uBevel, Math.max(o.bevel * face, 0.01));
  gl.uniform1f(at.uHorizon, o.horizon);
  gl.uniform1f(at.uSoft, Math.max(o.soft, 0.001));
  gl.uniform1f(at.uBounce, o.bounce);
  gl.uniform1f(at.uScale, Math.min(box.width, box.height));
  gl.uniform1f(at.uSpan, Math.abs(along[0]) * box.width + Math.abs(along[1]) * box.height);
  gl.uniform1f(at.uFlow, o.flow);
  gl.uniform1f(at.uSweep, seconds === undefined ? 0 : o.sweep);
  gl.uniform1f(at.uSweepWidth, Math.max(o.sweepWidth, 0.01));
  // 噪声的坐标太大会丢精度，走一千个周期绕回来一次
  gl.uniform1f(at.uTime, ((seconds ?? 0) / o.period) % 1000);
  present(s, target);
  return true;
}
