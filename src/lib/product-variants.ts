// 规格的显示：几个属性的取值用「 · 」连起来；颜色属性带一个色点
import type { ProductAttr } from "@/contracts/products";

export const variantText = (attrs: ProductAttr[]) => attrs.map((a) => a.value).join(" · ");
/** 产品名加规格：「基础款 T 恤 黑色 · XL」 */
export const itemName = (x: { name: string; attrs: ProductAttr[] }) => (x.attrs.length ? `${x.name} ${variantText(x.attrs)}` : x.name);

const COLOR_ATTR = /^(颜色|色号|colou?r)$/i;
/** 颜色名里的字 → 色点；写了几种颜色时取第一个认得的 */
const COLORS: Array<[RegExp, string]> = [
  [/灰|gr[ae]y/i, "#7d8087"],
  [/白|white/i, "#ffffff"],
  [/绿|green/i, "#a9cdb9"],
  [/黑|black/i, "#26272b"],
  [/粉|pink/i, "#f0b9c6"],
  [/红|red/i, "#c8453b"],
  [/蓝|藏青|blue|navy/i, "#5b84b8"],
  [/黄|yellow/i, "#ecc94b"],
  [/紫|purple/i, "#9a86c4"],
  [/橙|橘|orange/i, "#e08a3c"],
  [/银|silver/i, "#c9ccd1"],
  [/金|gold/i, "#d6bd86"],
  [/棕|咖|brown/i, "#8a6248"],
  [/米|杏|卡其|beige|khaki/i, "#e6dac3"],
];
/** 这个规格的色点；没有颜色属性、或颜色名认不出来为 null */
export function swatchOf(attrs: ProductAttr[]): string | null {
  const color = attrs.find((a) => COLOR_ATTR.test(a.name))?.value;
  return (color && COLORS.find(([re]) => re.test(color))?.[1]) || null;
}

/** 规格那一列的表头：这些产品的规格都只有同一个属性时写属性名，否则写「规格」；一个规格都没有为 null */
export function attrHead(all: ProductAttr[][]): string | null {
  const names = new Set(all.filter((a) => a.length).map((a) => a.map((x) => x.name).join("/")));
  if (!names.size) return null;
  const [only] = names;
  return names.size === 1 && !only.includes("/") ? only : "规格";
}

/** 「Shopee 5 · TikTok 6」；没有为空串 */
export const linkSummary = (n: { shopee: number; tiktok: number }) => [n.shopee && `Shopee ${n.shopee}`, n.tiktok && `TikTok ${n.tiktok}`].filter(Boolean).join(" · ");
