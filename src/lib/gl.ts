/* 几个着色器共用的 WebGL 底子：编译、铺满画布的三角形、只有一个着色器时的整套画布 */

const VERTEX = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0.0, 1.0); }`;

export type Program<K extends string> = { program: WebGLProgram; at: Record<K, WebGLUniformLocation | null> };

export function compile<K extends string>(gl: WebGL2RenderingContext, fragment: string, uniforms: readonly K[]): Program<K> | null {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, "a");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error("着色器编译失败", gl.getProgramInfoLog(program), ...(gl.getAttachedShaders(program) ?? []).map((x) => gl.getShaderInfoLog(x)));
    return null;
  }
  return { program, at: Object.fromEntries(uniforms.map((n) => [n, gl.getUniformLocation(program, n)])) as Record<K, WebGLUniformLocation | null> };
}

/** 顶点只有一个盖住整块画布的三角形，画面全在片元着色器里算 */
export function fullScreen(gl: WebGL2RenderingContext) {
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
}

export type Stage<K extends string> = Program<K> & { canvas: HTMLCanvasElement; gl: WebGL2RenderingContext };

/** 一个着色器一块画布，全页共用：每次画完拷到各自的 2D 画布上（浏览器限制同时存在的 WebGL 环境数量）。环境被系统回收后下次重新建；设备不支持时返回 null */
export function createStage<K extends string>(fragment: string, uniforms: readonly K[], setup?: (gl: WebGL2RenderingContext) => void) {
  let stage: Stage<K> | null | undefined;
  return () => {
    if (stage !== undefined) return stage;
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false });
    const program = gl && compile(gl, fragment, uniforms);
    if (!gl || !program) return (stage = null);
    fullScreen(gl);
    gl.useProgram(program.program);
    gl.clearColor(0, 0, 0, 0);
    setup?.(gl);
    canvas.addEventListener("webglcontextlost", () => (stage = undefined), { once: true });
    return (stage = { canvas, gl, ...program });
  };
}

/** 设好 uniform 之后画一帧，拷到 target；target 原来的内容清掉 */
export function present<K extends string>({ canvas, gl }: Stage<K>, target: CanvasRenderingContext2D) {
  const { width, height } = target.canvas;
  gl.viewport(0, 0, width, height);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  target.clearRect(0, 0, width, height);
  target.drawImage(canvas, 0, canvas.height - height, width, height, 0, 0, width, height);
}

/** 画布不够大就放大，只增不减 */
export function fit({ width, height }: { width: number; height: number }, canvas: HTMLCanvasElement) {
  if (canvas.width < width) canvas.width = width;
  if (canvas.height < height) canvas.height = height;
}

/** 任意 CSS 颜色转成 0–1 的 RGBA */
export function rgba(css: string): [number, number, number, number] {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!ctx) return [1, 1, 1, 0];
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return [r / 255, g / 255, b / 255, a / 255];
}
