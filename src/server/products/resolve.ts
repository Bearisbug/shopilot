// 卖家 SKU 认产品（FLOW-PRODUCT-DICT）：纯计算，不碰数据库。知识库、出稿识别、买家之声都用这一套。
// 顺序：本店人工关联（调用方先查）→ 套装表 → 整串就是一个编码 → 按「编码*数量」用 ; + 空白或 * 连起来拆开，每一段都是已有编码才算。
// 编码是商户自己填的任意文字，可能本身带 ; + *，所以先认整串，拆的时候也先试更长的一段。
import type { BundleItem } from "@/contracts/products";

export const normCode = (s: string) => s.trim().toUpperCase();

export type CatalogRow = { id: string; code: string; parentId?: string | null; kind?: "main" | "accessory"; accessoryInBundle?: boolean };
export type BundleRow = { sku: string; items: BundleItem[] };
export type Resolved = { type: "single"; id: string } | { type: "bundle"; items: BundleItem[]; stored: boolean };
/** 拆不完整时：认得的几样和不认得的几段 */
export type PartialSku = { items: BundleItem[]; unknown: string[] };

/** 后面跟着一到三位数、再到分隔或结尾的 * 是数量；其余的 *（如「编码 * 编码」）也算分隔 */
const QTY_MARK = /\s*\*\s*(?=\d{1,3}(?:[;；+\s]|$))/g;
const SEPARATOR = /([;；+\s]+|\*(?!\d{1,3}(?:[;；+\s]|$)))/;
/** 偶数位是一段，奇数位是分隔 */
const tokens = (sku: string) => sku.replace(QTY_MARK, "*").split(SEPARATOR);
const QTY = /^(.+)\*(\d{1,3})$/;
const QTY_MAX = 999;
/** 一个卖家 SKU 最多拆几段；再长的不是套装编码 */
const PARTS_MAX = 40;

export type Resolver = ReturnType<typeof buildResolver>;

export function buildResolver(rows: CatalogRow[], bundles: BundleRow[] = []) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  /** 编码 → 行；去空白、转大写后有两行相同的为 null，不猜 */
  const byCode = new Map<string, string | null>();
  for (const r of rows) byCode.set(normCode(r.code), byCode.has(normCode(r.code)) ? null : r.id);
  const stored = new Map(bundles.map((b) => [normCode(b.sku), b.items.filter((i) => byId.has(i.productId))]));

  const root = (id: string) => {
    const parent = byId.get(id)?.parentId;
    return parent && byId.has(parent) ? parent : id;
  };

  /** 自动识别的套装里各样东西算什么：配件算配件，「装在一起时算配件」的有别的主产品才算；一样主产品都没有时第一样算主产品 */
  function withRoles(parts: Array<{ id: string; qty: number }>): BundleItem[] {
    const qty = new Map<string, number>();
    for (const x of parts) qty.set(x.id, (qty.get(x.id) ?? 0) + x.qty);
    const ids = [...qty.keys()];
    const at = (id: string) => byId.get(root(id))!;
    const isMain = (id: string) => (at(id).kind ?? "main") === "main";
    const lead = ids.some((id) => isMain(id) && !at(id).accessoryInBundle);
    const main = new Set(ids.filter((id) => isMain(id) && !(lead && at(id).accessoryInBundle)));
    if (!main.size && ids.length) main.add(ids[0]);
    return ids.map((id) => ({ productId: id, qty: qty.get(id)!, role: main.has(id) ? "main" : "accessory" }));
  }

  /** 一段文字是一个编码，或「编码*数量」 */
  function part(text: string): { id: string; qty: number } | null {
    const exact = byCode.get(text);
    if (exact) return { id: exact, qty: 1 };
    const m = QTY.exec(text);
    const id = m && byCode.get(m[1].trim());
    const qty = m ? Number(m[2]) : 0;
    return id && qty >= 1 && qty <= QTY_MAX ? { id, qty } : null;
  }

  function split(sku: string): Array<{ id: string; qty: number }> | null {
    const xs = tokens(sku);
    if (xs.length > PARTS_MAX * 2) return null;
    const dead = new Set<number>();
    const from = (i: number): Array<{ id: string; qty: number }> | null => {
      while (i < xs.length && !xs[i]) i += 2;
      if (i >= xs.length) return [];
      if (dead.has(i)) return null;
      for (let j = xs.length - 1 - ((xs.length - 1) % 2); j >= i; j -= 2) {
        const hit = part(xs.slice(i, j + 1).join(""));
        const rest = hit && from(j + 2);
        if (rest) return [hit, ...rest];
      }
      dead.add(i);
      return null;
    };
    return from(0);
  }

  const cache = new Map<string, Resolved | null>();
  /** 一个卖家 SKU 是哪一样或哪几样；认不出为 null */
  function resolve(raw: string): Resolved | null {
    const sku = normCode(raw);
    if (!sku) return null;
    const known = cache.get(sku);
    if (known !== undefined) return known;
    let out: Resolved | null = null;
    const saved = stored.get(sku);
    if (saved?.length) out = { type: "bundle", items: saved, stored: true };
    else if (byCode.has(sku)) {
      const id = byCode.get(sku);
      out = id ? { type: "single", id } : null;
    } else {
      const parts = split(sku);
      if (parts?.length === 1 && parts[0].qty === 1) out = { type: "single", id: parts[0].id };
      else if (parts?.length) out = { type: "bundle", items: withRoles(parts), stored: false };
    }
    cache.set(sku, out);
    return out;
  }

  return {
    root,
    resolve,
    /** 产品编码和套装表里的卖家 SKU */
    known: () => [...new Set([...byCode.keys(), ...stored.keys()])],
    /** 两行编码相同，不猜 */
    ambiguous: (raw: string) => byCode.get(normCode(raw)) === null,
    /** 这个卖家 SKU 算到哪些产品：单品是它自己，套装是其中的主产品 */
    products(raw: string): string[] {
      const r = resolve(raw);
      if (!r) return [];
      return r.type === "single" ? [root(r.id)] : [...new Set(r.items.filter((i) => i.role === "main").map((i) => root(i.productId)))];
    },
    /** 只认出一部分：给人补组成时先填上认得的 */
    partial(raw: string): PartialSku {
      const xs = tokens(normCode(raw)).filter((x, i) => i % 2 === 0 && x);
      const hits = xs.length > 1 ? xs.map((x) => ({ x, hit: part(x) })) : [];
      const items = withRoles(hits.flatMap((h) => (h.hit ? [h.hit] : [])));
      return { items, unknown: items.length ? hits.filter((h) => !h.hit).map((h) => h.x) : [] };
    },
  };
}
