/**
 * 订单一章的等距拆层图（PAGE-SITE）。在服务端算好写进 HTML，浏览器里没有这段代码。
 * 坐标：x 往右下、y 往左下、z 往上，一律从 (1,1,1) 看过去。
 * 类名管颜色（site-chapters.css 的 .fig）：o 是描边的面，s 是侧面，e 是侧面的棱，t 是细线，h 是虚线。
 */
type V2 = [number, number];
type V3 = [number, number, number];

const COS = Math.cos(Math.PI / 6);
const DEG = Math.PI / 180;

const num = (n: number) => String(Math.round(n * 10) / 10 || 0);
const pt = ([x, y, z]: V3) => `${num((x - y) * COS)} ${num((x + y) / 2 - z)}`;
const path = (vs: V3[], close = false) => `M${vs.map(pt).join("L")}${close ? "Z" : ""}`;
const el = (cls: string, d: string) => `<path class="${cls}" d="${d}"/>`;
const flat = (poly: V2[], z: number, close = false) => path(poly.map(([x, y]): V3 => [x, y, z]), close);
/** 平放的圆 */
const circle = ([x, y, z]: V3, r: number) => {
  const cx = (x - y) * COS;
  const cy = (x + y) / 2 - z;
  const a = r * Math.SQRT2 * COS;
  const b = r * Math.SQRT1_2;
  return `M${num(cx - a)} ${num(cy)}a${num(a)} ${num(b)} 0 1 0 ${num(2 * a)} 0a${num(a)} ${num(b)} 0 1 0 ${num(-2 * a)} 0Z`;
};
const arc = (cx: number, cy: number, r: number, from: number, to: number, k: number) =>
  Array.from({ length: k + 1 }, (_, i): V2 => {
    const t = (from + ((to - from) * i) / k) * DEG;
    return [cx + r * Math.cos(t), cy + r * Math.sin(t)];
  });
/** 圆角矩形，从右上角起顺着画 */
const corners = (x: number, y: number, w: number, d: number, r: number) =>
  [[x + w - r, y + r, -90], [x + w - r, y + d - r, 0], [x + r, y + d - r, 90], [x + r, y + r, 180]].map(([cx, cy, a]) => arc(cx, cy, r, a, a + 90, 6));
const rect = (x: number, y: number, w: number, d: number, r: number) => corners(x, y, w, d, r).flat();

/** 平面图形往上拉出厚度：先画看得见的侧面和它的棱，再盖上顶面。图形按顺时针给（同 rect） */
function solid(poly: V2[], z: number, h: number) {
  const n = poly.length;
  const shown = poly.map(([x, y], i) => {
    const [u, v] = poly[(i + 1) % n];
    return v - y - (u - x) > 1e-6;
  });
  let side = "";
  let edge = "";
  for (let i = 0; i < n; i++) {
    if (!shown[i] || shown[(i + n - 1) % n]) continue;
    const run = [i];
    for (let j = i; shown[j % n]; j++) run.push((j + 1) % n);
    const at = (k: number, up: number): V3 => [poly[k][0], poly[k][1], z + up];
    side += path([...run.map((k) => at(k, h)), ...[...run].reverse().map((k) => at(k, 0))], true);
    edge += path([at(run[0], h), ...run.map((k) => at(k, 0)), at(run.at(-1)!, h)]);
  }
  return el("os", side) + el("oe", edge) + el("o", flat(poly, z + h, true));
}

/** 板的半边长、层与层的间距、板厚。画布高 760，第 k 层（从上往下数）的右角在 250 + 124k，标签照着排（site-chapters.css 的 .layers） */
const HALF = 116;
const STEP = 124;
const THICK = 7;

/** 每层顶面上的图：包裹、退回的箭头、一张票据、一张工单。都放在靠前的一角，上一层盖不住 */
const TOPS: ((z: number) => string)[] = [
  (z) =>
    el("t", flat([[-88, 62], [36, 62]], z) + [-88, -50, -12].map((x, i) => circle([x, 62, z], i ? 3 : 6)).join("")) +
    solid(rect(36, 36, 52, 52, 3), z, 32) +
    el("t", path([[62, 36, z + 32], [62, 88, z + 32], [62, 88, z + 18]])),
  (z) => {
    const on = (r: number, a: number) => arc(50, 50, r, a, a, 1)[0];
    return solid([...arc(50, 50, 46, -70, 190, 32), on(57, 190), on(38, 232), on(19, 190), ...arc(50, 50, 30, 190, -70, 28)], z, 4);
  },
  (z) => {
    const teeth = Array.from({ length: 11 }, (_, i): V2 => [i % 2 ? 90 : 96, 16 + i * 8]);
    return solid([[-24, 8], [90, 8], ...teeth, [90, 104], [-24, 104]], z, 3) + el("t", [[-8, 26, 30], [-8, 44, 78], [-8, 62, 78], [40, 84, 30]].map(([x, y, w]) => flat([[x, y], [x + w, y]], z + 3)).join(""));
  },
  (z) => {
    const [tr, br, bl, tl] = corners(-20, 14, 112, 78, 7);
    const ticket = [...tr, ...br, ...arc(26, 92, 8, 0, -180, 8), ...bl, ...tl, ...arc(26, 14, 8, 180, 0, 8)];
    return solid(ticket, z, 4) + el("h", flat([[26, 28], [26, 80]], z + 4)) + el("t", [[42, 36, 34], [42, 53, 34], [42, 70, 20]].map(([x, y, w]) => flat([[x, y], [x + w, y]], z + 4)).join(""));
  },
];

/** 对话在最上面，订单的四层资料压在它下面 */
export function ordersFigure() {
  const plate = rect(-HALF, -HALF, 2 * HALF, 2 * HALF, 20);
  const posts: V2[] = [[8 - HALF, HALF - 8], [HALF - 8, 8 - HALF]];
  // 气泡最左、最右的两点，从这里落到第一层上
  const feet: V2[] = [[-87, 103], [77, -55]];
  let svg = "";
  for (let k = TOPS.length - 1; k >= 0; k--) {
    const z = -k * STEP;
    const legs = k ? posts : feet;
    svg += `<g class="layer" style="--k:${k}">${solid(plate, z - THICK, THICK)}${TOPS[k](z)}${el("h", legs.map(([x, y]) => path([[x, y, z], [x, y, z + (k ? STEP - THICK : STEP + 16)]])).join(""))}</g>`;
  }
  // 标志气泡是渲染好的图，按同一套坐标取景，位置和大小照这四个数放
  svg += '<g class="layer" style="--k:-1"><image href="/site/order.webp" x="-214" y="-256" width="348" height="204"/></g>';
  return `<svg class="fig" viewBox="-240 -250 480 760" aria-hidden="true">${svg}</svg>`;
}
