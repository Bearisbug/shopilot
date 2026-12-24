"use client";

import { useEffect, useRef } from "react";
import { FRAG, VERT } from "./glow-shader";

type Vec3 = [number, number, number];
type Vec4 = [number, number, number, number];
/** 一帧光怎么摆，各项含义见 glow-shader.ts 的 uniform */
type Look = { pane: Vec4; stack: Vec4; beam: Vec3; tail: Vec3 };

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

const AIM = {
  /** 首屏：气泡把标题那一块包在正中 */
  hero(canvas: HTMLCanvasElement, w: number, h: number): Look {
    const lead = canvas.parentElement!.querySelector<HTMLElement>("[data-lead]")!;
    const middle = lead.offsetTop + lead.offsetHeight / 2;
    const wide = clamp((w / h - 0.6) / 0.9);
    // 窗口矮时收紧一些，上沿不藏到顶栏后面
    const high = Math.min(lead.offsetHeight / 2 + 48 + 58 * wide, middle - 96);
    const half = Math.min(w / 2 - 22, Math.max(lead.offsetWidth / 2 + 24 + 72 * wide, high * (1.02 + 0.56 * wide)));
    return {
      pane: [-0.02 * wide, 0.5 - middle / h, half / h, high / h],
      stack: [0.034 + 0.036 * wide, 0.05 + 0.016 * wide, 6, 0.7 + 0.08 * wide],
      beam: [Math.PI / 4, 0.13, 1.02],
      tail: [0.62, 0, 0.05],
    };
  },
  /** 页尾：同样几片放得很大，只在页脚那条线后面露出上沿 */
  end(canvas: HTMLCanvasElement, w: number, h: number): Look {
    const line = canvas.parentElement!.clientHeight / h;
    const half = clamp((w / h) * 0.4, 0.3, 0.72);
    return { pane: [-0.05, line - 1, half, 0.5], stack: [0.05, 0.062, 5, 0.44], beam: [Math.PI / 2 - 0.42, 0.07, 1.1], tail: [0, line, line + 0.002] };
  },
};

function start(canvas: HTMLCanvasElement, aim: (typeof AIM)["hero"]) {
  const root = canvas.closest<HTMLElement>(".site-root")!;
  const host = canvas.parentElement!;
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "low-power" });
  const stop = new AbortController();
  const at: Record<string, WebGLUniformLocation | null> = {};

  /** 编译并交代不变的颜色；显卡资源被收回再还来时要重做一遍 */
  function setup() {
    if (!gl) return false;
    const program = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
      const shader = gl.createShader(type);
      if (!shader) return false;
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
    gl.useProgram(program);
    for (const name of ["uRes", "uTail", "uLean", "uPane", "uStack", "uBeam", "uIn"]) at[name] = gl.getUniformLocation(program, name);
    const style = getComputedStyle(root);
    for (const [name, token] of [["uBase", "--site-bg"], ["uWarm", "--site-accent"], ["uHot", "--site-hot"]] as const) {
      const hex = style.getPropertyValue(token).trim();
      gl.uniform3fv(gl.getUniformLocation(program, name), [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255));
    }
    return true;
  }

  let shown = false;
  let from = 0;
  let frame = 0;
  let want = [0, 0];
  let lean = [0, 0];
  const wake = () => {
    if (shown && gl) frame ||= requestAnimationFrame(paint);
  };
  function paint(now: number) {
    frame = 0;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const k = Math.min(devicePixelRatio, 2);
    const size = [Math.round(w * k), Math.round(h * k)];
    if (canvas.width !== size[0] || canvas.height !== size[1]) {
      [canvas.width, canvas.height] = size;
      gl!.viewport(0, 0, size[0], size[1]);
    }
    from ||= now;
    const t = calm.matches ? 1 : clamp((now - from) / 1800);
    lean = lean.map((v, i) => v + (want[i] - v) * 0.08);
    const scroll = calm.matches ? 0 : clamp(-canvas.getBoundingClientRect().top / h, -1, 1);
    const look = aim(canvas, w, h);
    gl!.uniform2f(at.uRes, size[0], size[1]);
    gl!.uniform4fv(at.uPane, look.pane);
    gl!.uniform4fv(at.uStack, look.stack);
    gl!.uniform3fv(at.uBeam, look.beam);
    gl!.uniform3fv(at.uTail, look.tail);
    gl!.uniform2f(at.uLean, lean[0], lean[1] + scroll * 0.03);
    host.style.setProperty("--lean-x", (lean[0] * 1000).toFixed(2));
    host.style.setProperty("--lean-y", (lean[1] * -1000 - scroll * 24).toFixed(2));
    gl!.uniform1f(at.uIn, 1 - (1 - t) ** 3);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    if (t < 1 || lean.some((v, i) => Math.abs(want[i] - v) > 0.0002)) wake();
  }
  const revive = () => {
    root.toggleAttribute("data-flat", !setup());
    wake();
  };

  const seen = new IntersectionObserver(([e]) => {
    shown = e.isIntersecting;
    wake();
  });
  const sized = new ResizeObserver(wake);
  seen.observe(canvas);
  sized.observe(canvas);
  const on = { signal: stop.signal, passive: true };
  addEventListener("scroll", wake, on);
  if (matchMedia("(hover: hover)").matches && !calm.matches) {
    addEventListener("pointermove", (e) => {
      want = [(e.clientX / innerWidth - 0.5) * 0.014, (0.5 - e.clientY / innerHeight) * 0.014];
      wake();
    }, on);
  }
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    root.toggleAttribute("data-flat", true);
  }, { signal: stop.signal });
  canvas.addEventListener("webglcontextrestored", revive, { signal: stop.signal });
  revive();

  return () => {
    cancelAnimationFrame(frame);
    stop.abort();
    seen.disconnect();
    sized.disconnect();
  };
}

/**
 * 首屏和页尾的光（PAGE-SITE）。出场播一次，约 2 秒，之后只在指针移动、滚动和改窗口大小时重画。
 * 浏览器画不了 WebGL2，或系统收回显卡资源时，给页面根标 data-flat，换成样式画的静态气泡（site.css）。
 */
export function SiteGlow({ at }: { at: keyof typeof AIM }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => start(ref.current!, AIM[at]), [at]);
  return <canvas ref={ref} aria-hidden="true" className="site-glow" />;
}
