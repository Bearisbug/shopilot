// 买家之声中文提问的名称表（voc2 §7.4）：给模型看的产品、类目、问题类别、二级、市场、店铺、功能、最近 40 个需求与竞品。
// 每项换成短编号（p1、c1、s1、h1、f1、n1、r1）再给模型，模型只回编号，服务端换回真实编号；短编号省 token，也让模型没法编出一个像样的编号。
// 店铺只列提问人范围内的；同一商户一天内名称表基本不变，提示词里放在问题前面好命中缓存。
import { recentCompetitors, recentNeeds, featuresOf, subcategoriesOf } from "@/server/issues/catalog";
import { categoriesOf } from "@/server/issues/categories";
import { db, schema } from "@/server/db/client";
import { and, asc, eq, inArray } from "drizzle-orm";
import { marketLabel, productRefs, type VocScope } from "./service";

/** 名称表里最近的需求、竞品各取几个 */
export const ASK_RECENT = 40;

type Named = { code: string; id: string; name: string };
export type AskCatalog = {
  products: Array<Named & { category: string | null }>;
  categories: Named[];
  subcategories: Array<Named & { categoryId: string }>;
  markets: Array<{ code: string; name: string }>;
  shops: Array<Named & { market: string }>;
  features: Array<Named & { category: string }>;
  needs: Named[];
  competitors: Named[];
};

export async function askCatalog(scope: VocScope): Promise<AskCatalog> {
  const S = schema.shop;
  const [products, categories, subs, features, needs, competitors, shops] = await Promise.all([
    productRefs(scope.merchantId),
    categoriesOf(scope.merchantId),
    subcategoriesOf(scope.merchantId),
    featuresOf(scope.merchantId),
    recentNeeds(scope.merchantId, ASK_RECENT),
    recentCompetitors(scope.merchantId, ASK_RECENT),
    db()
      .select({ id: S.id, name: S.name, market: S.market })
      .from(S)
      .where(and(eq(S.merchantId, scope.merchantId), scope.shopIds === null ? undefined : inArray(S.id, scope.shopIds.length ? scope.shopIds : ["00000000-0000-0000-0000-000000000000"])))
      .orderBy(asc(S.market), asc(S.name)),
  ]);
  const code = <T extends { id: string; name: string }>(p: string, xs: T[]) => xs.map((x, i) => ({ ...x, code: `${p}${i + 1}` }));
  return {
    products: code("p", products.map((p) => ({ id: p.id, name: p.name, category: p.category?.trim() || null }))),
    categories: code("c", categories.map((c) => ({ id: c.id, name: c.name }))),
    subcategories: code("s", subs.map((s) => ({ id: s.id, name: s.name, categoryId: s.categoryId }))),
    markets: [...new Set(shops.map((s) => s.market))].map((m) => ({ code: m, name: marketLabel(m) })),
    shops: code("h", shops),
    features: code("f", features.map((f) => ({ id: f.id, name: f.name, category: f.category }))),
    needs: code("n", needs),
    competitors: code("r", competitors.map((c) => ({ id: c.id, name: c.name }))),
  };
}
