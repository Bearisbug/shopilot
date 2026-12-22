// 产品档案进出稿（REQ-KB-018）：识别出的产品带上卖点、参数和不能说的话，最多 3 个产品；都没填档案时不带
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/server/db/client";
import { labelsOf, productLabels } from "./family";

export const PROFILE_PRODUCTS_MAX = 3;

export type ProductsPayload = { products?: Array<{ name: string; points: string[]; params: Array<{ name: string; value: string }>; dont_say: Array<{ bad: string; say_instead: string }> }> };

export async function productsPayload(merchantId: string, productIds: string[]): Promise<ProductsPayload> {
  if (productIds.length === 0) return {};
  const P = schema.product;
  const ids = labelsOf(productIds, await productLabels(productIds)).map((x) => x.id);
  const rows = await db()
    .select({ id: P.id, name: P.name, points: P.points, params: P.params, dontSay: P.dontSay })
    .from(P)
    .where(and(eq(P.merchantId, merchantId), inArray(P.id, ids.slice(0, PROFILE_PRODUCTS_MAX))));
  const products = rows
    .filter((r) => r.points.length || r.params.length || r.dontSay.length)
    .map((r) => ({
      name: r.name,
      points: r.points.map((p) => p.text),
      params: r.params.map((p) => ({ name: p.k, value: p.v })),
      dont_say: r.dontSay.map((d) => ({ bad: d.bad, say_instead: d.fix })),
    }));
  return products.length ? { products } : {};
}
