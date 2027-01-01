"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { type ExternalToast, toast as base, Toaster as Sonner, useSonner } from "sonner";
import { isDark } from "@/lib/ds-theme";
import { rgba } from "@/lib/gl";
import { getGlass } from "@/lib/glass/defaults";
import { canDrawGlass, drawGlass } from "@/lib/glass/glass-shader";
import { paintLayer } from "@/lib/glass/paint-layer";
import { cn } from "@/lib/utils";
import { Ms } from "./icons";

/* 提示条：页面顶部弹出，几秒后自己收走。底是一块玻璃，折射身后的页面 */

/** 和正式版页面的提示条分开：带这个编号的只进下面的 Toaster */
const ID = "ds";
const RADIUS = 24;
/** 画布比提示条四周各大一圈，放得下玻璃的投影 */
const PAD = 56;
/** 玻璃取样时往外多带的一圈，磨砂要用到 */
const EDGE = 12;
/** 玻璃上盖的底色：几乎是实的，只在边缘透一点身后的颜色 */
const TINT = 0.9;
/** 叠在后面的，每往后一层底色加深这么多 */
const DEEPER = 0.055;
/** 投影：一圈细边、近的一层收边、远的一层散开。[往下, 模糊, 浓度]，暗色下加倍 */
const SHADOW = [[0, 1, 0.22], [3, 8, 0.05], [14, 36, 0.13]] as const;
/** 身后的页面最多每秒画 30 次，叠着几条也不吃力 */
const PAGE_GAP = 33;

const mine = (data?: ExternalToast): ExternalToast => ({ ...data, toasterId: ID });
type Message = Parameters<typeof base>[0];

/** 弹一条提示；做成了用 success，没做成用 error，只是告知直接调用 */
export const toast = Object.assign((message: Message, data?: ExternalToast) => base(message, mine(data)), {
  success: (message: Message, data?: ExternalToast) => base.success(message, mine(data)),
  error: (message: Message, data?: ExternalToast) => base.error(message, mine(data)),
});

const still = () => () => {};
const supported = () => canDrawGlass() && !window.matchMedia("(prefers-reduced-transparency: reduce)").matches;

/** 在 ctx 上只画一块圆角矩形的投影：图形本身画到画布外面，影子用偏移挪回来 */
function castShadow(ctx: CanvasRenderingContext2D, { x, y, width, height, radius }: { x: number; y: number; width: number; height: number; radius: number }, scale: number, alpha: number) {
  const away = ctx.canvas.width * 2;
  ctx.save();
  ctx.fillStyle = "#000";
  for (const [down, blur, strength] of SHADOW) {
    ctx.shadowColor = `rgb(0 0 0 / ${Math.min(1, strength * alpha * (isDark() ? 2 : 1))})`;
    ctx.shadowBlur = blur * scale;
    ctx.shadowOffsetX = away;
    ctx.shadowOffsetY = down * scale;
    ctx.beginPath();
    ctx.roundRect((x - width / 2) * scale - away, (y - height / 2) * scale, width * scale, height * scale, radius * scale);
    ctx.fill();
  }
  ctx.restore();
}

/** 有提示条时，每帧把它们身后的页面画下来，再从后往前一块一块画玻璃；active 变成 false 后，等最后一条收完才停 */
function createDrive(canvas: HTMLCanvasElement) {
  const make = () => document.createElement("canvas").getContext("2d");
  const [out, page, under, behind, pane] = [canvas.getContext("2d"), make(), make(), make(), make()];
  let frame = 0;
  let active = false;
  let nextPaint = 0;
  let drawn = "";
  let key = "";
  let css = "";
  let tint = rgba("transparent");

  const draw = (now: number) => {
    const list = [...document.querySelectorAll<HTMLElement>(`[data-ds-toaster] [data-sonner-toast]`)];
    if (!list.length || !out || !page || !under || !behind || !pane) {
      out?.clearRect(0, 0, canvas.width, canvas.height);
      return active;
    }
    const host = list[0].parentElement!.getBoundingClientRect();
    const items = list
      .map((el) => ({ rect: el.getBoundingClientRect(), width: el.offsetWidth, style: getComputedStyle(el) }))
      .sort((a, b) => Number(a.style.zIndex) - Number(b.style.zIndex));
    const left = Math.max(0, host.left - PAD);
    const width = Math.min(window.innerWidth, host.right + PAD) - left;
    // 高按 64 一档取整，叠放展开时不用每帧重建画布
    const height = Math.ceil((Math.max(...items.map((i) => i.rect.bottom)) + PAD) / 64) * 64;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const [w, h] = [Math.round(width * scale), Math.round(height * scale)];
    const size = `${left} ${w} ${h}`;
    if (size !== key) {
      key = size;
      for (const c of [canvas, page.canvas, under.canvas]) Object.assign(c, { width: w, height: h });
      Object.assign(canvas.style, { left: `${left}px`, width: `${width}px`, height: `${height}px` });
      nextPaint = 0;
    }
    // 画页面最费时间：只让它占四分之一，页面复杂时隔几帧画一次
    if (now >= nextPaint) {
      const start = performance.now();
      paintLayer(page, document.body, { left, top: 0, width, height }, scale, { page: true, skip: "[data-sonner-toaster], [data-glass-canvas]" });
      nextPaint = now + Math.max(PAGE_GAP - 4, (performance.now() - start) * 4);
      drawn = "";
    }
    // 页面没重画、提示条也没动，上一帧的还能用
    const pose = items.map(({ rect, style }) => [rect.left, rect.top, rect.width, rect.height, style.opacity].join()).join(";");
    if (pose === drawn) return true;
    drawn = pose;
    under.setTransform(1, 0, 0, 1, 0, 0);
    under.drawImage(page.canvas, 0, 0);
    out.clearRect(0, 0, w, h);
    const popover = items[0].style.getPropertyValue("--popover");
    if (popover !== css) {
      css = popover;
      tint = rgba(css);
    }
    for (const { rect, width: full, style } of items) {
      const alpha = Number(style.opacity);
      if (alpha < 0.01 || rect.height < 1) continue;
      const lens = { x: rect.left - left + rect.width / 2, y: rect.top + rect.height / 2, width: rect.width, height: rect.height, radius: (RADIUS * rect.width) / full };
      // sonner 每往后一层缩小 5%，摊开时放回原大：按缩了多少算深浅，摊开途中跟着渐变
      const shade = 1 - ((1 - rect.width / full) / 0.05) * DEEPER;
      // 投影自己画，不用玻璃的；高光线只在暗色下留，那里靠它看出边
      // 着色器只处理这一块和它四周的一点，不带上整片画布；大小按 32 取整，高度变化途中不用每帧重建
      const [px, py] = [Math.floor((lens.x - lens.width / 2 - EDGE) * scale), Math.floor((lens.y - lens.height / 2 - EDGE) * scale)];
      const [pw, ph] = [lens.width, lens.height].map((n) => Math.ceil(((n + 2 * EDGE) * scale) / 32) * 32);
      for (const c of [behind.canvas, pane.canvas]) if (c.width !== pw || c.height !== ph) Object.assign(c, { width: pw, height: ph });
      // 伸出屏幕的地方没有画面，先垫底色
      behind.fillStyle = popover;
      behind.fillRect(0, 0, pw, ph);
      behind.drawImage(under.canvas, -px, -py);
      drawGlass(pane, behind.canvas, { ...lens, x: lens.x - px / scale, y: lens.y - py / scale, clear: 1, tint: [tint[0] * shade, tint[1] * shade, tint[2] * shade, TINT] }, scale, { ...getGlass(), rim: isDark() ? 0.25 : 0, shadow: 0 });
      // 前面那块也要折射到后面这块，所以两边都画
      for (const ctx of [under, out]) {
        castShadow(ctx, lens, scale, alpha);
        ctx.globalAlpha = alpha;
        ctx.drawImage(pane.canvas, px, py);
        ctx.globalAlpha = 1;
      }
    }
    return true;
  };
  const tick = (now: number) => {
    frame = draw(now) ? requestAnimationFrame(tick) : 0;
  };
  return {
    run(on: boolean) {
      active = on;
      if (on && !frame) frame = requestAnimationFrame(tick);
    },
    stop() {
      cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}

/** 放提示条的地方，一个页面放一个。设备画不了玻璃、或者系统开了「降低透明度」时，底是实色 */
export function Toaster() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drive = useRef<ReturnType<typeof createDrive>>(null);
  const glass = useSyncExternalStore(still, supported, () => false);
  const active = useSonner().toasts.some((t) => t.toasterId === ID);
  useEffect(() => {
    if (!glass || !canvas.current) return;
    const d = createDrive(canvas.current);
    drive.current = d;
    return d.stop;
  }, [glass]);
  useEffect(() => drive.current?.run(active), [active, glass]);

  return (
    <div data-ds-toaster data-module="global" className="ds-layer">
      <canvas ref={canvas} data-glass-canvas aria-hidden="true" className="pointer-events-none fixed top-0 z-[999999998]" />
      <Sonner
        id={ID}
        position="top-center"
        gap={12}
        offset={{ top: 16 }}
        mobileOffset={{ top: 16 }}
        icons={{
          success: <Ms name="check_circle" className="size-5 text-(--aui-success)" />,
          // Material Symbols 的 error 就是倒过来的 info
          error: <Ms name="info-fill" className="size-5 rotate-180 text-(--ui-danger-text)" />,
        }}
        toastOptions={{
          classNames: {
            // 弹窗开着时 body 不接点击，提示条上的按钮要自己接
            toast: cn("pointer-events-auto gap-3! rounded-3xl! py-3.5! pr-3.5! pl-4.5! font-sans! text-popover-foreground!", glass ? "border-0! bg-transparent! shadow-none!" : "border-0! bg-popover! shadow-(--ui-shadow-md)!"),
            icon: "m-0! size-5! [&_svg]:m-0!",
            title: "text-sm! leading-5! font-semibold!",
            description: "text-sm! leading-5! text-muted-foreground!",
            actionButton: "focus-ring state-layer h-8! rounded-full! bg-foreground/10! px-3.5! text-sm! font-semibold! text-popover-foreground!",
          },
        }}
      />
    </div>
  );
}
