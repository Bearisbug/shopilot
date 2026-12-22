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

/**
 * 把 root 里落在 region（视口坐标）内的内容画到 ctx。
 * skip 命中的元素连同子元素不画；textColor 可以改某段文字的颜色；图标第一次要等加载，加载完调 ready，再画一次即可。
 */
export function paintLayer(ctx: CanvasRenderingContext2D, root: Element, region: Region, scale: number, options: { skip?: string; textColor?: (el: Element) => string | undefined; ready?: () => void } = {}) {
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, region.width, region.height);
  const walk = (el: Element) => {
    if (options.skip && el.matches(options.skip)) return;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return;
    const r = el.getBoundingClientRect();
    if (r.right < region.left || r.left > region.left + region.width || r.bottom < region.top || r.top > region.top + region.height) return;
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
    ctx.fillStyle = style.backgroundColor;
    ctx.fill();
    if (el instanceof HTMLImageElement || el instanceof HTMLCanvasElement || el instanceof HTMLVideoElement) {
      ctx.save();
      ctx.clip();
      ctx.drawImage(el, x, y, r.width, r.height);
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
    for (const node of el.childNodes) {
      if (node instanceof Element) walk(node);
      else if (node instanceof Text && node.data.trim()) paintText(node, style, options.textColor?.(el) ?? style.color);
    }
  };
  const paintText = (node: Text, style: CSSStyleDeclaration, color: string) => {
    ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    ctx.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
    ctx.fillStyle = color;
    // 一行一行画：折行的位置以浏览器排好的为准
    const range = document.createRange();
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
