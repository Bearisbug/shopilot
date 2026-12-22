/**
 * 官网画面的公共底座：一支画笔管一块画布和它的 WebGL2 上下文，片元着色器先画进高动态缓冲，
 * 加泛光、压高光、撒颗粒，再直接落到这块画布上。画布留在文档流里，滚动时不会和文字错位。
 * 不能画好了再拷到别的画布：内核较旧的手机浏览器和 Firefox 每帧拷一次，帧率掉一半。
 */

const VERT = `#version 300 es
layout(location=0) in vec2 p;
void main(){gl_Position=vec4(p,0.,1.);}`;
/** 盖满画面的一个大三角形 */
const COVER = new Float32Array([-1, -1, 3, -1, -1, 3]);
/** 各章着色器取坐标用。uRes 是一屏，画布上下可能各多画了 uOver 像素，pixel() 以这一屏的左下角为原点 */
export const SCREEN = `uniform vec2 uRes;uniform float uOver;
vec2 pixel(){return gl_FragCoord.xy-vec2(0.,uOver);}`;

const DOWN = `#version 300 es
precision highp float;
uniform sampler2D uT;uniform vec2 uPx;uniform vec2 uCut;out vec4 o;
vec3 s(vec2 p){vec3 c=min(texture(uT,p).rgb,vec3(24.));float m=max(c.r,max(c.g,c.b));return uCut.y>0.?c*smoothstep(uCut.x,uCut.x+uCut.y,m):c;}
void main(){vec2 u=gl_FragCoord.xy*uPx*2.;
vec3 c=s(u)*4.+s(u-uPx)+s(u+uPx)+s(u+vec2(uPx.x,-uPx.y))+s(u-vec2(uPx.x,-uPx.y));
o=vec4(c/8.,1.);}`;

const UP = `#version 300 es
precision highp float;
uniform sampler2D uT;uniform vec2 uPx;uniform float uK;out vec4 o;
void main(){vec2 u=gl_FragCoord.xy*uPx,h=uPx;
vec3 c=texture(uT,u+vec2(-h.x*2.,0.)).rgb+texture(uT,u+vec2(h.x*2.,0.)).rgb+texture(uT,u+vec2(0.,h.y*2.)).rgb+texture(uT,u+vec2(0.,-h.y*2.)).rgb;
c+=2.*(texture(uT,u+vec2(-h.x,h.y)).rgb+texture(uT,u+h).rgb+texture(uT,u+vec2(h.x,-h.y)).rgb+texture(uT,u-h).rgb);
o=vec4(c/12.*uK,1.);}`;

const FINISH = `#version 300 es
precision highp float;
uniform sampler2D uT,uB;uniform vec2 uSize;uniform float uOver,uBloom,uKnee,uGrain,uSeed;uniform vec4 uHead,uFoot;out vec4 o;
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
void main(){vec2 u=gl_FragCoord.xy/uSize;
vec3 c=texture(uT,u).rgb+texture(uB,u).rgb*uBloom;
if(uKnee<1.){vec3 k=max(c-uKnee,0.);c=min(c,uKnee)+k/(1.+k/(1.-uKnee));}
float g=hash(gl_FragCoord.xy+uSeed)+hash(gl_FragCoord.xy+uSeed+17.3)-1.;
float y=(gl_FragCoord.y-uOver)/(uSize.y-2.*uOver);
float edge=smoothstep(0.,.06,y)*smoothstep(1.,.94,y);
c+=g*mix(.003,uGrain,edge);
c=mix(c,uHead.rgb,uHead.a*smoothstep(.62,.99,y));
c=mix(c,uFoot.rgb,uFoot.a*smoothstep(.30,.02,y));
o=vec4(c,1.);}`;

export type Uniform = number | readonly number[] | Float32Array | Uint32Array;

/** 一帧画面：用哪支着色器、参数、泛光（强度、起点）、高光从哪开始压（1 不压）和颗粒 */
export interface Shot {
  frag: string;
  uniforms: Record<string, Uniform>;
  textures?: Record<string, TexImageSource & { width: number; height: number; version?: number }>;
  bloom: number;
  cut: number;
  knee: number;
  grain: number;
  seed: number;
}
/** 画面一条边化进的底色和程度 */
export type Edge = [number, number, number, number];
const NONE: Edge = [0, 0, 0, 0];

interface Program {
  id: WebGLProgram;
  vars: Map<string, { at: WebGLUniformLocation; type: number }> | null;
}
interface Buffer2D {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}
interface Buffers {
  key: string;
  scene: Buffer2D;
  chain: Buffer2D[];
}

const LEVELS = 6;

export class Painter {
  readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private parallel: { COMPLETION_STATUS_KHR: number } | null = null;
  private programs = new Map<string, Program>();
  private pool: Buffers[] = [];
  private textures = new WeakMap<object, { tex: WebGLTexture; version: number }>();
  private hdr = false;
  lost = false;

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
    this.canvas = canvas;
    this.gl = gl;
    this.setup();
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.lost = true;
    });
    canvas.addEventListener("webglcontextrestored", () => {
      this.programs.clear();
      this.pool = [];
      this.textures = new WeakMap();
      this.setup();
      this.lost = false;
    });
  }

  static create(): Painter | null {
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "high-performance" });
    return gl ? new Painter(canvas, gl) : null;
  }

  /** 上下文新建或恢复后都要走一遍：扩展会跟着上下文一起丢，不重新申请就问不到着色器编好没有 */
  private setup() {
    const gl = this.gl;
    this.parallel = gl.getExtension("KHR_parallel_shader_compile");
    this.hdr = !!(gl.getExtension("EXT_color_buffer_float") ?? gl.getExtension("EXT_color_buffer_half_float"));
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, COVER, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    for (const src of [DOWN, UP, FINISH]) this.program(src);
  }

  private program(frag: string): Program {
    const known = this.programs.get(frag);
    if (known) return known;
    const gl = this.gl;
    const id = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]] as const) {
      const shader = gl.createShader(type);
      if (!shader) continue;
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      gl.attachShader(id, shader);
    }
    gl.linkProgram(id);
    const made: Program = { id, vars: null };
    this.programs.set(frag, made);
    return made;
  }

  /** 着色器编好了没有；没编好就继续后台编，不卡主线程 */
  ready(frag: string): boolean {
    if (this.lost) return false;
    return [frag, DOWN, UP, FINISH].map((src) => this.linked(this.program(src))).every(Boolean);
  }

  private linked(p: Program): boolean {
    if (p.vars) return true;
    const gl = this.gl;
    if (this.parallel && !gl.getProgramParameter(p.id, this.parallel.COMPLETION_STATUS_KHR)) return false;
    if (!gl.getProgramParameter(p.id, gl.LINK_STATUS)) {
      const log = gl.getAttachedShaders(p.id)?.map((s) => gl.getShaderInfoLog(s)).join("\n");
      throw new Error(`官网着色器没有编过：${log || gl.getProgramInfoLog(p.id)}`);
    }
    p.vars = new Map();
    const count = gl.getProgramParameter(p.id, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(p.id, i);
      const at = info && gl.getUniformLocation(p.id, info.name);
      if (info && at) p.vars.set(info.name.replace("[0]", ""), { at, type: info.type });
    }
    return true;
  }

  private buffer(w: number, h: number): Buffer2D {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, this.hdr ? gl.RGBA16F : gl.RGBA8, w, h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fbo, w, h };
  }

  private buffers(w: number, h: number): Buffers {
    const key = `${w}x${h}`;
    const at = this.pool.findIndex((b) => b.key === key);
    if (at >= 0) {
      const [hit] = this.pool.splice(at, 1);
      this.pool.push(hit);
      return hit;
    }
    while (this.pool.length > 1) {
      const old = this.pool.shift();
      for (const b of old ? [old.scene, ...old.chain] : []) {
        this.gl.deleteFramebuffer(b.fbo);
        this.gl.deleteTexture(b.tex);
      }
    }
    const chain: Buffer2D[] = [];
    for (let i = 1, cw = w, ch = h; i <= LEVELS; i++) {
      cw = Math.max(2, Math.ceil(cw / 2));
      ch = Math.max(2, Math.ceil(ch / 2));
      chain.push(this.buffer(cw, ch));
    }
    const made = { key, scene: this.buffer(w, h), chain };
    this.pool.push(made);
    return made;
  }

  private texture(source: TexImageSource & { version?: number }): WebGLTexture {
    const gl = this.gl;
    const version = source.version ?? 0;
    const known = this.textures.get(source);
    if (known && known.version === version) return known.tex;
    const tex = known?.tex ?? gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    this.textures.set(source, { tex, version });
    return tex;
  }

  private pass(frag: string, into: Buffer2D | null, w: number, h: number, uniforms: Record<string, Uniform>, textures: [string, WebGLTexture][]) {
    const gl = this.gl;
    const p = this.program(frag);
    if (!this.linked(p) || !p.vars) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, into?.fbo ?? null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(p.id);
    textures.forEach(([name, tex], unit) => {
      const v = p.vars?.get(name);
      if (!v) return;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(v.at, unit);
    });
    for (const name in uniforms) {
      const v = p.vars.get(name);
      if (!v) continue;
      const x = uniforms[name];
      const list = typeof x === "number" ? [x] : x;
      switch (v.type) {
        case gl.FLOAT: gl.uniform1fv(v.at, list); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(v.at, list); break;
        case gl.FLOAT_VEC3: gl.uniform3fv(v.at, list); break;
        case gl.FLOAT_VEC4: gl.uniform4fv(v.at, list); break;
        case gl.FLOAT_MAT3: gl.uniformMatrix3fv(v.at, false, list); break;
        case gl.UNSIGNED_INT_VEC4: gl.uniform4uiv(v.at, list); break;
      }
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** 画一帧，上沿、下沿化进 head、foot，over 是画布比一屏上下各多出的像素；着色器还没编好时返回 false，画布保持原样 */
  paint(shot: Shot, head = NONE, foot = NONE, over = 0): boolean {
    if (!this.ready(shot.frag)) return false;
    const gl = this.gl;
    const { width: w, height: h } = this.canvas;
    const textures = Object.entries(shot.textures ?? {}).map(([name, src]): [string, WebGLTexture] => [name, this.texture(src)]);
    const b = this.buffers(w, h);
    gl.disable(gl.BLEND);
    this.pass(shot.frag, b.scene, w, h, { ...shot.uniforms, uRes: [w, h - 2 * over], uOver: over }, textures);

    // 泛光：逐级缩小，再逐级放大叠回去；第一级按亮度取高光
    let from = b.scene;
    b.chain.forEach((to_, i) => {
      this.pass(DOWN, to_, to_.w, to_.h, { uPx: [1 / from.w, 1 / from.h], uCut: i ? [0, 0] : [shot.cut, 0.5] }, [["uT", from.tex]]);
      from = to_;
    });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = LEVELS - 1; i > 0; i--) {
      const small = b.chain[i];
      const big = b.chain[i - 1];
      this.pass(UP, big, big.w, big.h, { uPx: [0.5 / small.w, 0.5 / small.h], uK: 0.86 }, [["uT", small.tex]]);
    }
    gl.disable(gl.BLEND);
    this.pass(FINISH, null, w, h, { uSize: [w, h], uOver: over, uBloom: shot.bloom, uKnee: shot.knee, uGrain: shot.grain, uSeed: shot.seed, uHead: head, uFoot: foot }, [["uT", b.scene.tex], ["uB", b.chain[0].tex]]);
    return true;
  }
}
