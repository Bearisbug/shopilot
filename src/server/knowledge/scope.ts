// 知识库按档位校验写权限（RULE-KB-013）：shared 什么都能改；local 只能改只适用自己负责国家的内容；suggest 不能直接改。
// 档位由 access.ts 的 kbLevel 给；这里只管「这条内容适用哪些国家、本人改不改得了」。所有写问答、经验卡、资料的服务都先过 assertWrite。
import { and, count, eq, ne } from "drizzle-orm";
import { KNOWLEDGE_MARKETS, type KnowledgeMarket } from "@/contracts/knowledge";
import { ownLangs, type QuickReplyLang } from "@/contracts/reception";
import type { MemberContext } from "@/server/auth/context";
import { db, schema } from "@/server/db/client";
import { forbidden } from "@/server/http/problem";
import { kbLevel, type KbLevel } from "./access";
import { serviceScope } from "./library";

export type WriteScope = { level: KbLevel; /** 本人负责店铺的国家；null = 不限 */ markets: KnowledgeMarket[] | null };

export async function writeScope(ctx: MemberContext): Promise<WriteScope> {
  const level = kbLevel(ctx);
  // 能改共用内容的不看国家，省一次查询
  if (level === "shared") return { level, markets: null };
  return { level, markets: (await serviceScope(ctx)).markets };
}

const CONCRETE = KNOWLEDGE_MARKETS.filter((m) => m !== "ALL");

/** lists：这一步动到的每条内容改前、改后各适用哪些国家 */
export function canWrite(s: WriteScope, lists: KnowledgeMarket[][]): boolean {
  if (s.level === "shared") return true;
  if (s.level === "suggest") return false;
  const own = s.markets ?? CONCRETE;
  return lists.every((m) => m.length > 0 && m.every((x) => own.includes(x)));
}

export function denyWrite(level: KbLevel) {
  return level === "local"
    ? forbidden("这条内容别的国家也在用，你能直接改的只有只给自己负责国家用的内容。可以提交修改，或另存一份只给本国用。", "kb_shared_content")
    : forbidden("你的知识库权限只能提建议，不能直接改。", "kb_suggest_only");
}

export async function assertWrite(ctx: MemberContext, ...lists: KnowledgeMarket[][]): Promise<void> {
  const s = await writeScope(ctx);
  if (!canWrite(s, lists)) throw denyWrite(s.level);
}

/** 商户级的设置（资料分类）：只有能改共用内容的人能动 */
export const assertShared = async (ctx: MemberContext) => assertWrite(ctx, ["ALL"]);

/** 检查页：管本国内容以上才能进 */
export function assertChecker(ctx: MemberContext): KbLevel {
  const level = kbLevel(ctx);
  if (level === "suggest") throw forbidden("检查页要有「管本国内容」以上的知识库权限。", "kb_suggest_only");
  return level;
}

/** 适用全部站点，或适用本人任一国家 */
export const inView = (markets: KnowledgeMarket[], own: KnowledgeMarket[] | null) => own === null || markets.includes("ALL") || markets.some((m) => own.includes(m));

/** 商户没断开的店铺按国家数 */
export async function shopCounts(merchantId: string): Promise<Array<{ market: string; count: number }>> {
  const s = schema.shop;
  const rows = await db().select({ market: s.market, count: count() }).from(s).where(and(eq(s.merchantId, merchantId), ne(s.status, "disconnected"))).groupBy(s.market);
  const by = new Map<string, number>();
  for (const r of rows) by.set(r.market.toUpperCase(), (by.get(r.market.toUpperCase()) ?? 0) + r.count);
  return [...by].map(([market, count]) => ({ market, count })).sort((a, b) => a.market.localeCompare(b.market));
}

/** 本人负责国家的当地语言；不限时按商户已接入的国家 */
export async function checkLangs(ctx: MemberContext): Promise<QuickReplyLang[]> {
  const { hasShops, markets } = await serviceScope(ctx);
  if (!hasShops) return [];
  return ownLangs(markets ?? (await shopCounts(ctx.merchant.id)).map((x) => x.market));
}
