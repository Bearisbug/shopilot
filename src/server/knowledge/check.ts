// 检查页的三项数（REQ-KB-020、REQ-KB-021）：我的范围、语种覆盖、经验卡使用。页面与悬浮助手读同一份。
import { and, count, eq, inArray, sql } from "drizzle-orm";
import { cardSuccessRate } from "@/contracts/cards";
import { KB_CHECK_DAYS, type KbCardUsage, type KbCoverage, type KbCoverageQuery, type KbScope, type KbWaiting } from "@/contracts/kb-check";
import { liveVariant, type KnowledgeMarket, type QaVariant } from "@/contracts/knowledge";
import { MARKET_LOCAL_LANG, type QuickReplyLang } from "@/contracts/reception";
import type { MemberContext } from "@/server/auth/context";
import { db, schema } from "@/server/db/client";
import { labelsOf, productLabels } from "@/server/products/family";
import { kbLevel } from "./access";
import { cardContentOf } from "./card-store";
import { statsFor } from "./cards";
import { answerHash, waitingChanges } from "./changes";
import { serviceScope } from "./library";
import { assertChecker, canWrite, checkLangs, inView, shopCounts, writeScope } from "./scope";

const Q = schema.knowledgeQa;
const C = schema.experienceCard;
const HITS_TTL_MS = 5 * 60_000;

/** API-KB-054：三档都能读，页面按它决定给「直接改」还是「提交修改」 */
export async function scopeView(ctx: MemberContext): Promise<KbScope> {
  const { hasShops, markets } = await serviceScope(ctx);
  const [langs, shops, waiting] = await Promise.all([checkLangs(ctx), shopCounts(ctx.merchant.id), waitingChanges(ctx)]);
  return { level: kbLevel(ctx), markets, langs, shops, hasShops, waiting };
}

const hitsCache = new Map<string, { at: number; value: Promise<Map<string, number>> }>();
/** 近 30 天每条问答被带进几份 AI 出稿（草稿存的检索结果里的合并名单）；要逐份读，5 分钟内用同一次结果 */
export function qaHits(merchantId: string): Promise<Map<string, number>> {
  const hit = hitsCache.get(merchantId);
  if (hit && Date.now() - hit.at < HITS_TTL_MS) return hit.value;
  const value = db()
    .execute<{ id: string; n: number }>(
      sql`select m->>'qaId' as id, count(*)::int as n from draft d cross join lateral jsonb_array_elements(case when jsonb_typeof(d.retrieval->'qa'->'merged') = 'array' then d.retrieval->'qa'->'merged' else '[]'::jsonb end) m
        where d.merchant_id = ${merchantId} and d.created_at >= now() - make_interval(days => ${KB_CHECK_DAYS}) group by 1`,
    )
    .then((r) => new Map(r.rows.map((x) => [x.id, Number(x.n)])));
  value.catch(() => hitsCache.delete(merchantId));
  hitsCache.set(merchantId, { at: Date.now(), value });
  return value;
}
/** 测试用：写了新草稿后重新数 */
export const clearHits = () => hitsCache.clear();

const versionOf = (list: QaVariant[], lang: string) => list.find((v) => v.lang === lang && v.status !== "returned");

/** API-KB-055 */
export async function coverage(ctx: MemberContext, query: KbCoverageQuery): Promise<KbCoverage> {
  assertChecker(ctx);
  const [langs, { markets }, hits, rows, jobs] = await Promise.all([
    checkLangs(ctx),
    serviceScope(ctx),
    qaHits(ctx.merchant.id),
    db().select({ id: Q.id, version: Q.version, questions: Q.questions, answer: Q.answer, variants: Q.answerVariants, stage: Q.stage, markets: Q.markets, productIds: Q.productIds }).from(Q).where(and(eq(Q.merchantId, ctx.merchant.id), eq(Q.status, "published"))),
    db().select().from(schema.knowledgeVariantJob).where(and(eq(schema.knowledgeVariantJob.merchantId, ctx.merchant.id), eq(schema.knowledgeVariantJob.kind, "draft"))),
  ]);
  const seen = rows.filter((r) => inView(r.markets, markets));
  const hitOf = (id: string) => hits.get(id) ?? 0;
  /** 只给别国用的问答不算缺这种语言 */
  const forLang = (lang: QuickReplyLang) => seen.filter((r) => r.markets.includes("ALL") || r.markets.some((m) => MARKET_LOCAL_LANG[m] === lang));
  const lang = query.lang && langs.includes(query.lang) ? query.lang : (langs[0] ?? null);
  const products = await productLabels([...new Set(seen.flatMap((r) => r.productIds))]);
  const jobOf = new Map(jobs.map((j) => [`${j.qaId}:${j.lang}`, j]));
  const gaps = lang ? forLang(lang).filter((r) => !versionOf(r.variants, lang)).sort((a, b) => hitOf(b.id) - hitOf(a.id) || a.id.localeCompare(b.id)) : [];
  const at = query.item ? gaps.findIndex((r) => r.id === query.item) : -1;
  const waiting: KbWaiting[] = seen
    .flatMap((r) =>
      r.variants
        .filter((v) => v.status === "review" && langs.includes(v.lang))
        .map((v) => ({
          id: r.id,
          version: r.version,
          lang: v.lang,
          question: r.questions[0] ?? "",
          answer: r.answer,
          text: v.text,
          back: v.back ?? null,
          diffs: v.diffs ?? [],
          from: v.from ?? ("member" as const),
          byName: v.byName ?? null,
          note: v.note ?? null,
          outdated: v.from === "ai" && !!v.of && v.of !== answerHash(r.answer),
          hits: hitOf(r.id),
        })),
    )
    .sort((a, b) => b.hits - a.hits || a.id.localeCompare(b.id));
  const isBare = (r: (typeof seen)[number]) => !r.variants.some((v) => v.lang !== "zh" && liveVariant(v));
  const bare = seen.filter(isBare);
  const sum = (list: typeof seen) => list.reduce((n, r) => n + hitOf(r.id), 0);
  return {
    lang,
    langs: langs.map((l) => {
      const all = forLang(l);
      const live = all.filter((r) => r.variants.some((v) => v.lang === l && liveVariant(v))).length;
      const review = all.filter((r) => r.variants.some((v) => v.lang === l && v.status === "review")).length;
      return { lang: l, live, review, missing: all.length - live - review, total: all.length, pct: all.length ? Math.round((live / all.length) * 100) : 100 };
    }),
    items: gaps.slice(0, Math.max(query.limit, at + 1)).map((r) => {
      const j = jobOf.get(`${r.id}:${lang}`);
      return {
        id: r.id,
        version: r.version,
        question: r.questions[0] ?? "",
        answer: r.answer,
        stage: r.stage,
        products: labelsOf(r.productIds, products).map((p) => p.name),
        langs: r.variants.filter((v) => v.lang !== "zh" && liveVariant(v)).map((v) => v.lang),
        hits: hitOf(r.id),
        job: j ? { status: j.status, error: j.error } : null,
      };
    }),
    missing: gaps.length,
    missingHits: sum(gaps),
    bare: { count: bare.length, hits: sum(bare) },
    totalHits: sum(seen),
    waiting,
  };
}

/** API-KB-057：口径同经验卡页签（RULE-KB-008） */
export async function cardUsage(ctx: MemberContext): Promise<KbCardUsage> {
  assertChecker(ctx);
  const [scope, { markets }, all] = await Promise.all([writeScope(ctx), serviceScope(ctx), db().select().from(C).where(and(eq(C.merchantId, ctx.merchant.id), eq(C.status, "published")))]);
  const rows = all.filter((r) => inView(r.markets, markets));
  const [stats, products] = await Promise.all([statsFor(ctx.merchant.id, rows.map((r) => r.id)), productLabels([...new Set(rows.flatMap((r) => r.productIds))])]);
  const forks = new Map<string, Array<{ id: string; markets: KnowledgeMarket[] }>>();
  for (const r of all) if (r.forkedFrom) forks.set(r.forkedFrom, [...(forks.get(r.forkedFrom) ?? []), { id: r.id, markets: r.markets }]);
  const now = Date.now();
  const items = rows.map((r) => {
    const content = cardContentOf(r);
    const s = stats.get(r.id);
    const from = r.publishedAt ?? r.createdAt;
    return {
      id: r.id,
      version: r.version,
      title: r.title,
      stage: r.stage,
      markets: r.markets,
      conditions: content.conditions,
      conditionMode: content.conditionMode,
      steps: content.steps.length,
      products: labelsOf(r.productIds, products).map((p) => p.name),
      publishedAt: from.toISOString(),
      calls: s?.calls ?? 0,
      successRate: s ? cardSuccessRate(s) : null,
      fresh: now - from.getTime() < KB_CHECK_DAYS * 86_400_000,
      forks: forks.get(r.id) ?? [],
      forkedFrom: r.forkedFrom,
      direct: canWrite(scope, [r.markets]),
    };
  });
  const zero = items.filter((x) => x.calls === 0);
  return { items, zero: zero.length, zeroFresh: zero.filter((x) => x.fresh).length, calls: items.reduce((n, x) => n + x.calls, 0) };
}

/** 每条问答挂在几张已发布的卡上 */
export async function cardsUsingQa(merchantId: string, ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const id = sql<string>`unnest(${C.qaIds})::text`;
  const sub = db().select({ id: id.as("qid") }).from(C).where(and(eq(C.merchantId, merchantId), eq(C.status, "published"))).as("u");
  const rows = await db().select({ id: sub.id, n: count() }).from(sub).where(inArray(sub.id, ids)).groupBy(sub.id);
  return new Map(rows.map((r) => [r.id, r.n]));
}
