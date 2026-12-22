/* 液态玻璃着色器：给一张画面和一块圆角矩形的位置，画出这块玻璃。不依赖 React 和 DOM，画面可以是 canvas、图片或视频。
   做法：用圆角矩形的距离场算出边缘弧面，边缘按弧面把画面往里折、中间略放大，红绿蓝错开一点，再叠高光、内阴影和投影。
   光学参数参考 https://github.com/bilalgursen/liquid-glass（MIT）。 */

import { getGlass, type GlassOptions } from "./defaults";

export type GlassLens = {
  /** 中心和宽高，单位是目标画布的 CSS 像素 */
  x: number;
  y: number;
  width: number;
  height: number;
  /** 圆角，超过半高按胶囊算 */
  radius: number;
  /** 0 = 只剩一块平的 tint，1 = 完全的玻璃；中间值用来过渡 */
  clear: number;
  /** 平的时候盖在画面上的颜色，0–1 的 RGBA */
  tint: readonly [number, number, number, number];
};

const VERTEX = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0.0, 1.0); }`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uPage;
uniform vec2 uSize, uCenter, uHalf;
uniform float uRadius, uClear, uPx;
uniform float uBevel, uRefract, uMagnify, uDispersion, uFrost, uRim, uShadow;
uniform vec4 uTint;
out vec4 color;

float box(vec2 p) {
  vec2 q = abs(p) - uHalf + uRadius;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uRadius;
}
// 弧面高度：边缘 0，往里 uBevel 处升到 1
float height(float d) {
  float t = pow(clamp(-d / uBevel, 0.0, 1.0), 1.0 / 1.4);
  return sqrt(1.0 - (1.0 - t) * (1.0 - t));
}
// 读下层画面，红绿蓝沿 split 错开一点
vec3 page(vec2 at, vec2 split) {
  return vec3(texture(uPage, (at + split) / uSize).r, texture(uPage, at / uSize).g, texture(uPage, (at - split) / uSize).b);
}
// 磨砂：按黄金角螺旋取 32 个点做高斯平均，每个点读和点距差不多粗的缩略层，所以不出噪点
vec3 frosted(vec2 at, vec2 split, float sigma) {
  float lod = max(log2(sigma * 0.8) - 0.5, 0.0);
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int i = 0; i < 32; i++) {
    float f = float(i) + 0.5;
    float r = sqrt(f / 32.0) * 2.5;
    vec2 p = at + r * sigma * vec2(cos(f * 2.39996323), sin(f * 2.39996323));
    float w = exp(-0.5 * r * r);
    sum += w * vec3(textureLod(uPage, (p + split) / uSize, lod).r, textureLod(uPage, p / uSize, lod).g, textureLod(uPage, (p - split) / uSize, lod).b);
    total += w;
  }
  return sum / total;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) - uCenter;
  float d = box(p);
  float mask = 1.0 - smoothstep(-0.7, 0.7, d);
  float unit = uHalf.y / 40.0;

  // 投影：往下偏，离开玻璃就淡掉
  float drop = 1.0 - smoothstep(-6.0 * unit, 22.0 * unit, box(p - vec2(0.0, 10.0 * unit)));
  float shade = drop * uShadow * uClear;

  float e = 1.0;
  vec2 dir = normalize(vec2(box(p + vec2(e, 0.0)) - box(p - vec2(e, 0.0)), box(p + vec2(0.0, e)) - box(p - vec2(0.0, e))) + 1e-6);
  float edge = 1.0 - smoothstep(0.0, uBevel * 0.35, -d);

  // 折射：中间放大，边缘往里拉，三个颜色各拉一点不同的距离
  vec2 at = uCenter + p / (1.0 + uMagnify * uClear * height(d));
  vec2 bend = -dir * uRefract * uClear * pow(edge, 1.6);
  vec2 split = bend * uDispersion;
  float sigma = uFrost * uClear;
  vec3 glass = sigma > 0.05 ? frosted(at + bend, split, sigma) : page(at + bend, split);

  // 平的底色
  glass = mix(glass, uTint.rgb, uTint.a);

  // 光：顶部略压暗，边缘内侧一圈阴影，再加一条左右亮、底部弱的高光线
  float up = max(-dir.y, 0.0), down = max(dir.y, 0.0), side = abs(dir.x);
  float inner = smoothstep(uBevel * -0.19, 0.0, d) * (up + side * 0.5 + down * 0.15);
  glass *= 1.0 - inner * 0.1 * uClear;
  float line = 1.0 - smoothstep(0.0, 1.5 * uPx, abs(d + 1.1 * uPx));
  float fall = exp(-pow(p.y / (uHalf.y * 0.75), 2.0));
  glass += line * uRim * uClear * (side * side * (0.35 + 0.55 * fall) + down * down * 0.35 + up * up * 0.25);

  color = vec4(clamp(glass, 0.0, 1.0) * mask, mask + shade * (1.0 - mask));
}`;

const UNIFORMS = ["uSize", "uCenter", "uHalf", "uRadius", "uClear", "uPx", "uBevel", "uRefract", "uMagnify", "uDispersion", "uFrost", "uRim", "uShadow", "uTint"] as const;
type Renderer = { canvas: HTMLCanvasElement; gl: WebGL2RenderingContext; at: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null> };

// 整页共用一个 WebGL 环境（浏览器限制同时存在的数量），画完拷到各自的 2D 画布上
let shared: Renderer | null | undefined;

function create(): Renderer | null {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error("玻璃着色器编译失败", gl.getProgramInfoLog(program), ...(gl.getAttachedShaders(program) ?? []).map((x) => gl.getShaderInfoLog(x)));
    return null;
  }
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(program, "a");
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  // 环境被系统回收后，下次调用重新建
  canvas.addEventListener("webglcontextlost", () => (shared = undefined), { once: true });
  return { canvas, gl, at: Object.fromEntries(UNIFORMS.map((n) => [n, gl.getUniformLocation(program, n)])) as Renderer["at"] };
}

/** 这台设备能不能画玻璃；不能时调用方保留原来的平面样式 */
export function canDrawGlass() {
  if (shared === undefined) shared = create();
  return shared !== null;
}

/**
 * 在 target 上画一块玻璃。source 是玻璃下面的画面，铺满 target 的范围；scale 是 target 每个 CSS 像素对应几个画布像素。
 * options 只写要改的项，其余用全局默认（defaults.ts）。每次先清空 target，玻璃以外的地方透明。
 */
export function drawGlass(target: CanvasRenderingContext2D, source: TexImageSource, lens: GlassLens, scale: number, options?: Partial<GlassOptions>) {
  if (!canDrawGlass() || !shared) return false;
  const { canvas, gl, at } = shared;
  const { width, height } = target.canvas;
  if (canvas.width < width || canvas.height < height) {
    canvas.width = Math.max(canvas.width, width);
    canvas.height = Math.max(canvas.height, height);
  }
  gl.viewport(0, 0, width, height);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.generateMipmap(gl.TEXTURE_2D);
  const o = { ...getGlass(), ...options };
  const h = lens.height * scale;
  gl.uniform2f(at.uSize, width, height);
  gl.uniform2f(at.uCenter, lens.x * scale, lens.y * scale);
  gl.uniform2f(at.uHalf, (lens.width * scale) / 2, h / 2);
  gl.uniform1f(at.uRadius, Math.min(lens.radius * scale, h / 2, (lens.width * scale) / 2));
  gl.uniform1f(at.uClear, lens.clear);
  gl.uniform1f(at.uPx, scale);
  gl.uniform1f(at.uBevel, o.bevel * h);
  gl.uniform1f(at.uRefract, o.refract * h);
  gl.uniform1f(at.uMagnify, o.magnify);
  gl.uniform1f(at.uDispersion, o.dispersion);
  gl.uniform1f(at.uFrost, o.frost * h);
  gl.uniform1f(at.uRim, o.rim);
  gl.uniform1f(at.uShadow, o.shadow);
  gl.uniform4f(at.uTint, ...lens.tint);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  target.clearRect(0, 0, width, height);
  target.drawImage(canvas, 0, canvas.height - height, width, height, 0, 0, width, height);
  return true;
}
