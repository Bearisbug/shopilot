// 「卖家 SKU 关联」一行未保存的选择（API-KB-047）：换产品、解除人工关联、填写颜色，以及保存时交给服务端的原值。
// 规则：换产品不沿用原来的颜色；解除关联连颜色一起移除；颜色跟随人工关联，给自动对应的行填颜色等于把它确认成人工关联。
// 建议的产品和颜色都只供核对，只有管理员选了、填了才进入选择
import { SKU_COLOR_MAX, type SkuBindingBody, type SkuBindingItem } from "@/contracts/products";
import { charCount } from "@/contracts/reception";

/** 颜色最多 40 字 */
export const COLOR_MAX = SKU_COLOR_MAX;

/**
 * productId 是保存后这一行的产品，null 是解除人工关联；expected、expectedColor 是选择时读到的人工关联和颜色，
 * 保存时交给服务端判断有没有被别人改过。color 是输入框里的原文，没有这个键表示没动颜色
 */
export type Choice = { productId: string | null; expected: string | null; color?: string; expectedColor: string | null };

export type Row = Pick<SkuBindingItem, "productId" | "manualProductId" | "color">;

const savedColor = (row: Row) => row.color ?? null;
/** 去首尾空白，空的算没填 */
export const normColor = (s: string) => s.trim() || null;

const base = (row: Row, productId: string | null): Choice => ({ productId, expected: row.manualProductId, expectedColor: savedColor(row) });

/** 选择改的是不是产品本身（换了产品或解除），而不只是颜色 */
export const rebinds = (row: Row, c: Choice) => c.productId !== row.productId;

/** 选择后这一行要保存的产品：有选择看选择，没有看现在生效的 */
export const targetOf = (row: Row, c: Choice | undefined) => (c ? c.productId : row.productId);

/** 颜色输入框显示的值：解除时为空；换产品且没填时为空（不沿用原色）；否则是填的或已保存的颜色 */
export function shownColor(row: Row, c: Choice | undefined): string {
  if (!c) return savedColor(row) ?? "";
  if (c.productId === null) return "";
  if (c.color !== undefined) return c.color;
  return rebinds(row, c) ? "" : (savedColor(row) ?? "");
}

/** 保存后颜色会不会变：用来标「未保存」 */
export const colorChanged = (row: Row, c: Choice | undefined) => Boolean(c) && normColor(shownColor(row, c)) !== savedColor(row);

/** 只改颜色、改回原样的选择等于没改，返回 undefined */
function tidy(row: Row, c: Choice): Choice | undefined {
  if (rebinds(row, c)) return c;
  if (c.color === undefined || normColor(c.color) === savedColor(row)) return undefined;
  return c;
}

/** 选产品（null 是解除人工关联）。这次已经填的颜色留着；解除时去掉颜色 */
export function pickProduct(row: Row, prev: Choice | undefined, productId: string | null): Choice | undefined {
  const next = base(row, productId);
  if (productId !== null && prev?.color !== undefined) next.color = prev.color;
  return tidy(row, next);
}

/** 填颜色。这一行还没有要保存的产品时不能填（返回原选择） */
export function setColor(row: Row, prev: Choice | undefined, color: string): Choice | undefined {
  const productId = targetOf(row, prev);
  if (productId === null) return prev;
  return tidy(row, { ...base(row, productId), color });
}

/** 颜色按字计数（一个表情算一个字），超过上限时给出错误，保存前拦下 */
export const colorError = (c: Choice | undefined) => (c && c.productId !== null && c.color !== undefined && charCount(c.color.trim()) > COLOR_MAX ? `颜色最多 ${COLOR_MAX} 个字` : undefined);

/** 列表刷新后，选择时读到的人工关联和颜色还和最新的一致，选择才算数 */
export const isCurrent = (row: Row, c: Choice) => row.manualProductId === c.expected && savedColor(row) === c.expectedColor;

/** 一行选择转成保存请求。始终带上读到的原色，只有显式改色才带 color */
export function toBodyItem(it: Pick<SkuBindingItem, "shopId" | "sku">, c: Choice): SkuBindingBody["items"][number] {
  const item = { shopId: it.shopId, sku: it.sku, productId: c.productId, expectedManualProductId: c.expected, expectedColor: c.expectedColor };
  if (c.productId === null || c.color === undefined) return item;
  return { ...item, color: normColor(c.color) };
}
