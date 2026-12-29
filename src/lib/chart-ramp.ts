/** 图表配色：从模块主色算出一组同色系、深浅分得开的颜色。色相不变，只改明度，浅的一半顺带变柔和；在 OKLCH 里算，明度差就是眼睛看到的深浅差 */

/* 明度范围：浅色页再浅、暗色页再深，就和页面底色分不开 */
const RANGE = { light: [0.3, 0.8], dark: [0.42, 0.75] } as const;
const MAX_STEP = 0.25;

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

function hexToOklch(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, C: Math.hypot(A, B), h: Math.atan2(B, A) };
}

function oklchToLinear(L: number, C: number, h: number) {
  const A = C * Math.cos(h);
  const B = C * Math.sin(h);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

/** 从深到浅 count 个颜色：明度以主色为中心等距铺开，相邻最多差 0.25，两头不超出 RANGE；暗色页顺序反过来从亮到暗，排第一的始终和底色反差最大；那个明度下屏幕显示不出的鲜艳度往下收 */
export function chartRamp(base: string, count: number, dark = false): string[] {
  if (count <= 1) return [base];
  const { L, C, h } = hexToOklch(base);
  const [darkest, lightest] = RANGE[dark ? "dark" : "light"];
  const span = Math.min(lightest - darkest, MAX_STEP * (count - 1));
  const start = Math.min(Math.max(L - span / 2, darkest), lightest - span);
  const ramp = Array.from({ length: count }, (_, i) => {
    const l = start + (span * i) / (count - 1);
    // 比主色浅的逐级变柔和，最浅处减半：褐色变浅是驼色，不会变成粉橙
    let c = l > L ? C * (1 - (0.5 * (l - L)) / (lightest - L)) : C;
    let rgb = oklchToLinear(l, c, h);
    while (c > 0 && rgb.some((v) => v < -0.0005 || v > 1.0005)) rgb = oklchToLinear(l, (c = Math.max(c - 0.002, 0)), h);
    return `#${rgb.map((v) => Math.round(toGamma(Math.min(Math.max(v, 0), 1)) * 255).toString(16).padStart(2, "0")).join("")}`;
  });
  return dark ? ramp.reverse() : ramp;
}

/** 模块自己指定了图表色时，从那一组里取 count 个；超出就从头循环。1 到 3 类单独挑，免得黑和深绿这种相近的颜色画成两条线 */
export function chartPick(palette: readonly string[], count: number): string[] {
  const few = [[], [3], [0, 1], [0, 3, 5]][count];
  return Array.from({ length: count }, (_, i) => palette[(few?.[i] ?? i) % palette.length]);
}

/** 构建时 CSS 里的 #000000 会缩成 #000，两种写法都要认 */
const rgb = (hex: string) => (hex.length === 4 ? [1, 2, 3].map((i) => parseInt(hex[i] + hex[i], 16)) : [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));

/** 往 to 的方向混一点，amount 从 0 到 1 */
export function mix(from: string, to: string, amount: number): string {
  const b = rgb(to);
  return `#${rgb(from).map((v, i) => Math.round(v + (b[i] - v) * amount).toString(16).padStart(2, "0")).join("")}`;
}

/** 色块上的字用黑还是白：取对比度高的 */
export function inkOn(color: string): string {
  const [r, g, b] = rgb(color).map((v) => toLinear(v / 255));
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? "#ffffff" : "#000000";
}
