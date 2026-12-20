// 突增交给哪个团队（FLOW-VOC、REQ-OPS-002）：按问题类别归属。管理员改过的存在 voc_category_team，没改过的按类别名给默认值：
// 故障、使用、质量、保修 → 产品；咨询、优惠、活动、促销 → 市场；投诉、纠纷与内置「其他」→ 客服组长；其余（物流、退换、订单、开票……）→ 运营。
import { eq } from "drizzle-orm";
import { VOC_TEAM_LABEL, type VocCategoryRef, type VocTeam, type VocTeamBody } from "@/contracts/voc";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { db, schema } from "@/server/db/client";
import { forbidden, notFound } from "@/server/http/problem";
import { categoriesOf } from "@/server/issues/categories";

const T = schema.vocCategoryTeam;

const RULES: Array<[RegExp, VocTeam]> = [
  [/投诉|纠纷|投訴|糾紛/u, "cs"],
  [/故障|使用|质量|質量|保修|技术|技術|售后维修|维修|維修/u, "product"],
  [/咨询|諮詢|优惠|優惠|活动|活動|促销|促銷/u, "market"],
];

/** 没改过时的默认团队 */
export function defaultTeam(name: string, builtin: boolean): VocTeam {
  if (builtin) return "cs";
  return RULES.find(([re]) => re.test(name))?.[1] ?? "ops";
}

/** 管理员改过的：类别编号 → 团队 */
export async function categoryTeams(merchantId: string): Promise<Map<string, VocTeam>> {
  const rows = await db().select({ categoryId: T.categoryId, team: T.team }).from(T).where(eq(T.merchantId, merchantId));
  return new Map(rows.map((r) => [r.categoryId, r.team]));
}

/** 类别编号 → 团队：改过的优先，否则按名称；不认识的编号（已删除的类别）归运营 */
export function teamOf(categories: Array<{ id: string; name: string; builtin: boolean }>, set: Map<string, VocTeam>): (categoryId: string) => VocTeam {
  const byId = new Map(categories.map((c) => [c.id, c]));
  return (id) => {
    const hit = set.get(id);
    if (hit) return hit;
    const c = byId.get(id);
    return c ? defaultTeam(c.name, c.builtin) : "ops";
  };
}

/** 管理员改归属团队；改回默认值也存一行（之后改类别名不再跟着变） */
export async function setCategoryTeam(ctx: MemberContext, body: VocTeamBody): Promise<VocCategoryRef> {
  if (ctx.membership.role !== "admin") throw forbidden("只有管理员能改问题类别交给哪个团队。", "voc_team_forbidden");
  const merchantId = ctx.merchant.id;
  const category = (await categoriesOf(merchantId)).find((c) => c.id === body.categoryId);
  if (!category) throw notFound("问题类别不存在，请刷新后重选。");
  await db().transaction(async (tx) => {
    const set = { team: body.team, updatedBy: ctx.membership.id, updatedAt: new Date() };
    await tx
      .insert(T)
      .values({ categoryId: body.categoryId, merchantId, ...set })
      .onConflictDoUpdate({ target: T.categoryId, set });
    await audit(ctx.actor, { module: "reception", action: "voc_team_set", summary: `买家之声：「${category.name}」的突增改为交给${VOC_TEAM_LABEL[body.team]}`, targetType: "issue_category", targetId: body.categoryId, data: { team: body.team } }, tx);
  });
  return { ...category, team: body.team };
}
