/* 把一层界面画成图，给玻璃当底下的画面（着色器读不到网页本身的像素）。
   画底色、圆角、描边、文字、图标、图片、视频和 canvas；不画阴影、渐变和伪元素，这些层改用自己的图当画面。 */

type Region = { left: number; top: number; width: number; height: number };
const icons = new Map<string, HTMLImageElement>();

function iconOf(svg: SVGSVGElement, color: string, size: DOMRect, ready: () => void) {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.removeAttribute("class");
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", String(size.width));
  copy.setAttribute("height", String(size.height));
  copy.style.color = color;
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(copy.outerHTML)}`;
  let img = icons.get(src);
  if (!img) {
    img = new Image();
    img.src = src;
    icons.set(src, img);
  }
  if (img.complete) return img;
  img.addEventListener("load", ready, { once: true });
  return null;
}

/** 能不能画上去：空画布、没加载好的图会报错；跨域又没开 CORS 的图和视频画上去，整张画布就不能再交给着色器 */
function readable(el: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement) {
  if (el instanceof HTMLCanvasElement) return el.width > 0 && el.height > 0;
  if (el instanceof HTMLImageElement ? !el.complete || !el.naturalWidth : !el.currentSrc) return false;
  return el.crossOrigin !== null || /^(data|blob):/.test(el.currentSrc) || new URL(el.currentSrc, location.href).origin === location.origin;
}

let small: CanvasRenderingContext2D | null = null;
/** 把 ctx 里已经画好的一块糊掉：缩小再放大。坐标和 radius 是画布像素 */
function soften(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  small ??= document.createElement("canvas").getContext("2d");
  const [l, t] = [Math.max(0, x), Math.max(0, y)];
  const [w, h] = [Math.min(ctx.canvas.width, x + width) - l, Math.min(ctx.canvas.height, y + height) - t];
  if (!small || w < 1 || h < 1) return;
  const [sw, sh] = [Math.ceil(w / radius), Math.ceil(h / radius)];
  Object.assign(small.canvas, { width: sw, height: sh });
  small.imageSmoothingQuality = "high";
  small.drawImage(ctx.canvas, l, t, w, h, 0, 0, sw, sh);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(small.canvas, 0, 0, sw, sh, l, t, w, h);
  ctx.restore();
}

/**
 * 把 root 里落在 region（视口坐标）内的内容画到 ctx。
 * page 用来画整页：认得滚动区的裁切、不透明度、背景模糊，渐变按第一个颜色画。skip 命中的元素连同子元素不画；textColor 可以改某段文字的颜色；图标第一次要等加载，加载完调 ready，再画一次即可。
 */
export function paintLayer(ctx: CanvasRenderingContext2D, root: Element, region: Region, scale: number, options: { page?: boolean; skip?: string; textColor?: (el: Element) => string | undefined; ready?: () => void } = {}) {
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, region.width, region.height);
  const inside = (r: DOMRect) => r.right >= region.left && r.left <= region.left + region.width && r.bottom >= region.top && r.top <= region.top + region.height;
  const walk = (el: Element) => {
    if (!options.page) return paint(el);
    const style = getComputedStyle(el);
    const opacity = Number(style.opacity);
    if (opacity === 0) return;
    const before = ctx.globalAlpha;
    ctx.globalAlpha = before * opacity;
    paint(el);
    ctx.globalAlpha = before;
  };
  const paint = (el: Element) => {
    if (options.skip && el.matches(options.skip)) return;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return;
    const r = el.getBoundingClientRect();
    const empty = options.page && !r.width && !r.height;
    if (!empty && !inside(r)) return;
    const x = r.left - region.left;
    const y = r.top - region.top;
    const border = parseFloat(style.borderTopWidth);
    const radius = style.borderTopLeftRadius.endsWith("%") ? (r.width * parseFloat(style.borderTopLeftRadius)) / 100 : parseFloat(style.borderTopLeftRadius);
    if (el instanceof SVGSVGElement) {
      const img = iconOf(el, style.color, r, () => options.ready?.());
      if (img) ctx.drawImage(img, x, y, r.width, r.height);
      return;
    }
    ctx.beginPath();
    ctx.roundRect(x, y, r.width, r.height, radius);
    const blur = options.page && /blur\(([\d.]+)/.exec(style.backdropFilter);
    // 弹窗开合时模糊从 0 渐变，不到 1 像素就不用糊
    if (blur && Number(blur[1]) >= 1) {
      ctx.save();
      ctx.clip();
      soften(ctx, x * scale, y * scale, r.width * scale, r.height * scale, Number(blur[1]) * scale);
      ctx.restore();
    }
    ctx.fillStyle = style.backgroundColor;
    ctx.fill();
    const gradient = options.page && style.backgroundClip !== "text" && /gradient\(.*?((?:rgba?|color|oklch|oklab|lab)\([^)]*\))/.exec(style.backgroundImage);
    if (gradient) {
      ctx.fillStyle = gradient[1];
      ctx.fill();
    }
    if (el instanceof HTMLImageElement || el instanceof HTMLCanvasElement || el instanceof HTMLVideoElement) {
      ctx.save();
      ctx.clip();
      if (!options.page || readable(el)) ctx.drawImage(el, x, y, r.width, r.height);
      ctx.restore();
      return;
    }
    if (border > 0) {
      ctx.beginPath();
      ctx.roundRect(x + border / 2, y + border / 2, r.width - border, r.height - border, Math.max(0, radius - border / 2));
      ctx.lineWidth = border;
      ctx.strokeStyle = style.borderTopColor;
      ctx.stroke();
    }
    const clips = options.page && !empty && style.overflow !== "visible";
    if (clips) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x, y, r.width, r.height, radius);
      ctx.clip();
    }
    for (const node of el.childNodes) {
      if (node instanceof Element) walk(node);
      else if (node instanceof Text && node.data.trim()) paintText(node, style, options.textColor?.(el) ?? style.color);
    }
    if (clips) ctx.restore();
  };
  const paintText = (node: Text, style: CSSStyleDeclaration, color: string) => {
    ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    ctx.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
    ctx.fillStyle = color;
    // 一行一行画：折行的位置以浏览器排好的为准
    const range = document.createRange();
    if (options.page) {
      range.selectNodeContents(node);
      if (!inside(range.getBoundingClientRect())) return;
    }
    let line = "";
    let box: DOMRect | null = null;
    const flush = () => {
      if (!box || !line.trim()) return;
      const m = ctx.measureText(line);
      ctx.fillText(line, box.left - region.left, box.top - region.top + (box.height + m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2);
    };
    for (let i = 0; i < node.length; i++) {
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const c = range.getBoundingClientRect();
      if (!c.width) continue;
      if (!box || Math.abs(c.top - box.top) > 1) {
        flush();
        box = c;
        line = "";
      }
      line += node.data[i];
    }
    flush();
  };
  walk(root);
}
