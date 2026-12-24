/* 金属轮廓着色器：给一张图，把不透明的部分当成形状，做成抛光的液态金属。不依赖 React，形状可以来自 SVG、图片、div 画出来的 canvas。
   做法：先算出每个像素离轮廓多远（距离场），边缘往里起一圈圆滑的斜面，像一根弯好的钢管。
   三层疏密不同的明暗带（主暗带、细暗线、银灰过渡）顺着轮廓弯着流过去，斜面上按朝向错开，背光的面再暗一档；表面不加噪点和纹理，所以是光滑的。最后往背光方向拖出一段渐淡的投影。 */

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

/** 着色器要的贴图：离轮廓的距离、弧面的朝向（模糊后的距离场的斜率，所以尖角和中线都是圆滑的）、光带弯曲的依据 */
function fieldOf({ width, height, distance, unit }: MetalShape, outline: number, smooth: number) {
  const line = outline * unit;
  const d = line > 0 ? distance.map((v) => line / 2 - Math.abs(v - line / 2)) : distance;
  const s = blur(d, width, height, Math.max(smooth * (line > 0 ? Math.min(unit, line * 3.5) : unit), 1.6));
  // 光带顺着它弯：糊得很开的距离场，中线上没有折痕，光带就不会拐出尖角
  const wide = blur(distance, width, height, unit * 0.1);
  const out = new Float32Array(width * height * 4);
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i++) {
      out[i * 4] = d[i];
      out[i * 4 + 1] = (s[x < width - 1 ? i + 1 : i] - s[x ? i - 1 : i]) / 2;
      out[i * 4 + 2] = (s[y < height - 1 ? i + width : i] - s[y ? i - width : i]) / 2;
      out[i * 4 + 3] = wide[i] / unit;
    }
  return out;
}

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uField;
uniform vec2 uSize, uLight, uCenter, uAlong;
uniform vec4 uShadow; // 长度、弥散、不透明度、渐淡
uniform vec3 uTone;   // 光带、光带之外、背光面再暗多少
uniform float uBevel, uEdge, uSoft, uSpan, uWrap, uSpread, uDark, uDetail, uBend, uTime;
out vec4 color;

vec4 field(vec2 p) { return texture(uField, p / uSize); }
float cover(float d) { return clamp(d + 0.5, 0.0, 1.0); }

const float TURN = 6.28318;
/** 一条暗线：每轮出现一次，width 是占一轮的几成；再细也保证正中间是全暗的。返回 0（暗）到 1（亮） */
float line(float at, float width) {
  float reach = 0.5 * TURN * clamp(width, 0.0, 1.0);
  float soft = max(min(uSoft * sin(reach), 1.0 - abs(cos(reach))), 0.0001);
  return smoothstep(-soft, soft, sin(at) + cos(reach));
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  vec4 f = field(p);
  float d = f.x;

  // 朝向：斜面上长度接近 1，过了斜面就是平的。细的地方到不了平面，棱线两边始终是干净的两个面
  float flatness = smoothstep(uBevel * 0.6, uBevel, d);
  vec2 tilt = -f.yz * (1.0 - flatness);

  // 光带走到哪：按位置排开，顺着轮廓弯；斜面上再按朝向错开
  vec2 q = (p - uCenter) / uSpan;
  float across = dot(q, vec2(-uAlong.y, uAlong.x));
  float place = dot(q, uAlong) + uBend * (0.22 * sin(TURN * (0.8 * across + 0.2 * uTime)) + 0.24 * exp(-f.w * 5.0));
  float along = TURN * uSpread * place;
  float turn = uWrap * dot(tilt, uAlong);

  // 三层疏密和快慢都不同：主暗带、细暗线、银灰过渡。错着走，所以每一刻的花样都不一样，也不会同时全亮
  float at = TURN * uTime - turn - along;
  float band = line(at, uDark * (1.0 - 0.3 * sin(at * 0.38 + 1.0)));
  band *= 1.0 - 0.8 * uDetail * (1.0 - line(TURN * 1.18 * uTime - turn - 1.7 * along + 2.1, uDark * 0.7));
  float silver = 0.5 + 0.5 * sin(TURN * 0.7 * uTime - turn - 1.3 * along + 0.8);
  band *= 1.0 - 0.55 * uDetail * silver * silver;
  float tone = mix(uTone.y, uTone.x, band);

  // 背光的面再暗一档，边上收一条细暗边
  tone -= uTone.z * smoothstep(0.0, 0.75, -dot(tilt, uLight));
  tone *= mix(0.66, 1.0, smoothstep(0.0, uEdge, d));

  // 投影：往光的方向找，碰得到形状就在影子里；越远越淡、边缘越散
  float face = cover(d), fall = 0.0;
  if (face < 1.0 && uShadow.z > 0.0) {
    for (int i = 0; i <= 24; i++) {
      float s = float(i) / 24.0;
      float blur = max(uShadow.y * s, 0.5);
      fall = max(fall, smoothstep(-blur, blur * 0.6, field(p + uLight * uShadow.x * s).x) * (1.0 - uShadow.w * s));
    }
  }
  color = vec4(vec3(clamp(tone, 0.0, 1.0)) * face, face + fall * uShadow.z * (1.0 - face));
}`;

const stage = createStage(FRAGMENT, ["uSize", "uLight", "uCenter", "uAlong", "uShadow", "uTone", "uBevel", "uEdge", "uSoft", "uSpan", "uWrap", "uSpread", "uDark", "uDetail", "uBend", "uTime"] as const);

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

/** 把形状画成金属，铺满 target；target 要和读形状时的画布一样大。options 只写要改的项；seconds 是动画走到第几秒，不传就是静止的一帧。设备画不了时返回 false */
export function drawMetal(target: CanvasRenderingContext2D, shape: MetalShape, options?: Partial<MetalOptions>, seconds?: number) {
  const s = stage();
  if (!s) return false;
  const { gl, at } = s;
  const o = { ...METAL_DEFAULTS, ...options };
  const { width, height, unit, box } = shape;
  // 只留轮廓时按线的粗细折算
  const face = o.outline > 0 ? Math.min(unit, (o.outline * unit * 7) / 2) : unit;
  const along = toward(o.direction);
  const short = Math.min(box.width, box.height);
  fit(target.canvas, s.canvas);
  bindField(gl, shape, o.outline, o.smooth);
  gl.uniform2f(at.uSize, width, height);
  gl.uniform2f(at.uLight, ...toward(o.angle));
  gl.uniform2f(at.uCenter, box.x + box.width / 2, box.y + box.height / 2);
  gl.uniform2f(at.uAlong, ...along);
  gl.uniform4f(at.uShadow, o.shadowLength * short, o.shadowBlur * short, o.shadowOpacity, o.shadowFade);
  gl.uniform3f(at.uTone, o.bright, o.base, o.shade);
  gl.uniform1f(at.uBevel, Math.max(o.bevel * face, 0.01));
  gl.uniform1f(at.uEdge, Math.max(o.edge * face, 0.01));
  gl.uniform1f(at.uSoft, Math.max(o.soft, 0.001));
  gl.uniform1f(at.uSpan, Math.abs(along[0]) * box.width + Math.abs(along[1]) * box.height);
  gl.uniform1f(at.uWrap, o.wrap);
  gl.uniform1f(at.uSpread, o.spread);
  gl.uniform1f(at.uDark, o.dark);
  gl.uniform1f(at.uDetail, o.detail);
  gl.uniform1f(at.uBend, o.bend);
  // 时间太大会丢精度，50 轮正好回到原样（每一层都走完整数圈），绕回来看不出接缝
  gl.uniform1f(at.uTime, seconds === undefined || o.period <= 0 ? 0.05 : (seconds / o.period) % 50);
  present(s, target);
  return true;
}
