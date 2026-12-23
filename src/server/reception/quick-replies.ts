// 快捷回复（API-CONV-014、API-RCP-008 至 API-RCP-010、API-KB-050，RULE-KB-012）：三级范围——自己用、全组（组长的负责店铺）、全商户；
// 可以从问答或经验卡某一步的话术加来，内容读取时跟着来源走；工作台每插入一次记一次使用，列表给本周次数和闲置标记。
import { and, asc, eq, gte, inArray, sql, type SQL } from "drizzle-orm";
import { QUICK_REPLY_IDLE_WEEKS } from "@/contracts/kb-policy";
import { liveVariant } from "@/contracts/knowledge";
import type { QuickReply, QuickReplyBody, QuickReplyList, QuickReplyScope, QuickReplyStage, QuickReplyVariant } from "@/contracts/reception";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { receptionContext } from "@/server/conversations/hours";
import { db, schema } from "@/server/db/client";
import { forbidden, notFound, validation } from "@/server/http/problem";
import { TZDate } from "@date-fns/tz";

const qr = schema.quickReply;
const use = schema.quickReplyUse;
type Row = typeof qr.$inferSelect;
const UUID = /^[0-9a-f-]{36}$/i;

const isAdmin = (ctx: MemberContext) => ctx.can("reception.manage");
/** 不传范围时按角色取默认：员工自己用、组长全组、管理员全商户 */
const defaultScope = (ctx: MemberContext): QuickReplyScope => (isAdmin(ctx) ? "merchant" : ctx.can("wb.team") ? "team" : "personal");
function checkScope(ctx: MemberContext, scope: QuickReplyScope) {
  if (scope === "merchant" && !isAdmin(ctx)) throw forbidden("只有管理员能加给全商户用的快捷回复。");
  if (scope === "team" && !ctx.can("wb.team")) throw forbidden("你只能加自己用的快捷回复。");
  // 「组」按加的人的负责店铺划分，管理员没有负责店铺，加了谁都用不上
  if (scope === "team" && isAdmin(ctx)) throw forbidden("管理员请加给全商户或只自己用；全组的由组长按负责店铺加。");
}

/** 本人能用的：全商户的、负责店铺与组有交集的全组的、自己加的；管理员能看到全部（含别人自己用的，便于清理） */
function visibleWhere(ctx: MemberContext): SQL {
  if (isAdmin(ctx)) return sql`true`;
  const mine = eq(qr.ownerId, ctx.membership.id);
  const team = ctx.shopIds?.length ? sql`(${qr.scope} = 'team' and ${qr.shopIds} && ${sql`array[${sql.join(ctx.shopIds.map((id) => sql`${id}::uuid`), sql`, `)}]`})` : sql`false`;
  return sql`(${qr.scope} = 'merchant' or ${team} or ${mine})`;
}
/** 自己加的才能改；给全组、全商户用的，还要现在仍有对应权限 */
const canEdit = (ctx: MemberContext, r: Row) => isAdmin(ctx) || (r.ownerId === ctx.membership.id && (r.scope === "personal" || (r.scope === "team" && ctx.can("wb.team"))));

/** 本周一 00:00（商户时区）起 */
async function weekStart(merchantId: string): Promise<Date> {
  const { timezone } = await receptionContext(merchantId);
  const now = new TZDate(Date.now(), timezone);
  const back = (now.getDay() + 6) % 7;
  return new Date(new TZDate(now.getFullYear(), now.getMonth(), now.getDate() - back, 0, 0, 0, timezone).getTime());
}

/** 来源的内容：问答取当前回复与已生效的语言版本；经验卡第 n 步取话术（第一条做默认、其余做语言版本）。来源已下架、步骤或话术没了返回 null */
async function sourceContent(rows: Row[]) {
  const qaIds = [...new Set(rows.map((r) => r.sourceQaId).filter((x): x is string => !!x))];
  const cardIds = [...new Set(rows.map((r) => r.sourceCardId).filter((x): x is string => !!x))];
  const [qas, cards] = await Promise.all([
    qaIds.length ? db().select({ id: schema.knowledgeQa.id, questions: schema.knowledgeQa.questions, answer: schema.knowledgeQa.answer, variants: schema.knowledgeQa.answerVariants, status: schema.knowledgeQa.status }).from(schema.knowledgeQa).where(inArray(schema.knowledgeQa.id, qaIds)) : [],
    cardIds.length ? db().select({ id: schema.experienceCard.id, title: schema.experienceCard.title, steps: schema.experienceCard.steps, status: schema.experienceCard.status }).from(schema.experienceCard).where(inArray(schema.experienceCard.id, cardIds)) : [],
  ]);
  const qaOf = new Map(qas.map((x) => [x.id, x]));
  const cardOf = new Map(cards.map((x) => [x.id, x]));
  return (r: Row): { text: string; variants: QuickReplyVariant[]; label: string | null; live: boolean } => {
    if (r.source === "qa" && r.sourceQaId) {
      const x = qaOf.get(r.sourceQaId);
      if (!x) return { text: r.text, variants: r.variants, label: null, live: false };
      return { text: x.answer, variants: x.variants.filter(liveVariant).map((v) => ({ lang: v.lang, text: v.text })), label: `问答：${x.questions[0] ?? ""}`, live: x.status === "published" };
    }
    if (r.source === "card" && r.sourceCardId) {
      const x = cardOf.get(r.sourceCardId);
      const scripts = x?.steps[(r.sourceStep ?? 1) - 1]?.scripts ?? [];
      if (!x || !scripts.length) return { text: r.text, variants: r.variants, label: x ? `经验卡《${x.title}》第 ${r.sourceStep} 步` : null, live: false };
      const [first, ...rest] = scripts;
      return { text: first.text, variants: rest.map((v) => ({ lang: v.lang, text: v.text })), label: `经验卡《${x.title}》第 ${r.sourceStep} 步`, live: x.status === "published" };
    }
    return { text: r.text, variants: r.variants, label: null, live: true };
  };
}

async function views(ctx: MemberContext, rows: Row[], onlyLive: boolean): Promise<QuickReply[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const since = await weekStart(ctx.merchant.id);
  const idleSince = new Date(Date.now() - QUICK_REPLY_IDLE_WEEKS * 7 * 86400_000);
  const owners = [...new Set(rows.map((r) => r.ownerId).filter((x): x is string => !!x))];
  const [uses, names, content] = await Promise.all([
    db()
      .select({ id: use.quickReplyId, week: sql<number>`count(*) filter (where ${use.usedAt} >= ${since})::int`, recent: sql<number>`count(*) filter (where ${use.usedAt} >= ${idleSince})::int` })
      .from(use)
      .where(and(inArray(use.quickReplyId, ids), gte(use.usedAt, idleSince < since ? idleSince : since)))
      .groupBy(use.quickReplyId),
    owners.length ? db().select({ id: schema.membership.id, name: schema.user.name }).from(schema.membership).innerJoin(schema.user, eq(schema.user.id, schema.membership.userId)).where(inArray(schema.membership.id, owners)) : [],
    sourceContent(rows),
  ]);
  const useOf = new Map(uses.map((u) => [u.id, u]));
  const nameOf = new Map(names.map((n) => [n.id, n.name]));
  return rows.flatMap((r) => {
    const c = content(r);
    if (onlyLive && !c.live) return [];
    const u = useOf.get(r.id);
    return [
      {
        id: r.id,
        title: r.title,
        stage: r.stage,
        text: c.text,
        variants: c.variants,
        scope: r.scope,
        ownerName: r.ownerId ? (nameOf.get(r.ownerId) ?? null) : null,
        mine: r.ownerId === ctx.membership.id,
        canEdit: canEdit(ctx, r),
        source: { kind: r.source, qaId: r.sourceQaId, cardId: r.sourceCardId, step: r.sourceStep, label: c.label },
        weekUses: u?.week ?? 0,
        idle: r.createdAt < idleSince && (u?.recent ?? 0) === 0,
        createdAt: r.createdAt.toISOString(),
      },
    ];
  });
}

const SCOPE_ORDER = sql`case ${qr.scope} when 'merchant' then 0 when 'team' then 1 else 2 end`;

/**
 * API-CONV-014：按阶段筛选时连同「通用」一起返回。先全商户、再全组、最后自己的（工作台「/」按这个顺序列）。
 * usable=1（工作台）时来源已下架、步骤没有话术的不列
 */
export async function listQuickReplies(ctx: MemberContext, stage?: QuickReplyStage, usable = false): Promise<QuickReplyList> {
  const where: SQL[] = [eq(qr.merchantId, ctx.merchant.id), visibleWhere(ctx)];
  if (stage) where.push(inArray(qr.stage, stage === "any" ? ["any"] : [stage, "any"]));
  // 管理员在工作台只看自己能用的：别人自己用的不列
  if (usable && isAdmin(ctx)) where.push(sql`(${qr.scope} <> 'personal' or ${qr.ownerId} = ${ctx.membership.id})`);
  const rows = await db().select().from(qr).where(and(...where)).orderBy(SCOPE_ORDER, asc(qr.createdAt));
  return { items: await views(ctx, rows, usable) };
}

async function quickReplyOf(ctx: MemberContext, id: string) {
  if (!UUID.test(id)) throw notFound();
  const [row] = await db().select().from(qr).where(and(eq(qr.id, id), eq(qr.merchantId, ctx.merchant.id), visibleWhere(ctx)));
  if (!row) throw notFound("这条快捷回复不存在或已删除。");
  return row;
}

/** 来源要属于本商户；经验卡那一步要有话术 */
async function checkSource(ctx: MemberContext, body: QuickReplyBody) {
  if (body.sourceQaId) {
    const [x] = await db().select({ id: schema.knowledgeQa.id }).from(schema.knowledgeQa).where(and(eq(schema.knowledgeQa.id, body.sourceQaId), eq(schema.knowledgeQa.merchantId, ctx.merchant.id), eq(schema.knowledgeQa.status, "published")));
    if (!x) throw validation("问答不存在或没有发布。", { sourceQaId: "问答不存在" });
  }
  if (body.sourceCardId) {
    const [x] = await db().select({ steps: schema.experienceCard.steps }).from(schema.experienceCard).where(and(eq(schema.experienceCard.id, body.sourceCardId), eq(schema.experienceCard.merchantId, ctx.merchant.id)));
    if (!x) throw validation("经验卡不存在或已删除。", { sourceCardId: "经验卡不存在" });
    if (!x.steps[(body.sourceStep ?? 1) - 1]?.scripts?.length) throw validation("这一步还没有话术，不能加成快捷回复。", { sourceStep: "这一步没有话术" });
  }
}

/** API-RCP-008：全部成员可加，范围按角色校验 */
export async function createQuickReply(ctx: MemberContext, body: QuickReplyBody): Promise<QuickReply> {
  const scope = body.scope ?? defaultScope(ctx);
  checkScope(ctx, scope);
  await checkSource(ctx, body);
  const source = body.sourceQaId ? "qa" : body.sourceCardId ? "card" : "own";
  if (source !== "own") {
    // 同一来源同一范围、同一个人只加一次
    const [dup] = await db()
      .select({ id: qr.id })
      .from(qr)
      .where(and(eq(qr.merchantId, ctx.merchant.id), eq(qr.ownerId, ctx.membership.id), eq(qr.scope, scope), body.sourceQaId ? eq(qr.sourceQaId, body.sourceQaId) : and(eq(qr.sourceCardId, body.sourceCardId!), eq(qr.sourceStep, body.sourceStep!))))
      .limit(1);
    if (dup) throw validation("已经加过这条快捷回复了。", { source: "已经加过" });
  }
  return db().transaction(async (tx) => {
    const [row] = await tx
      .insert(qr)
      .values({
        merchantId: ctx.merchant.id,
        title: body.title,
        stage: body.stage,
        text: source === "own" ? body.text! : "",
        variants: source === "own" ? (body.variants ?? []) : [],
        scope,
        ownerId: ctx.membership.id,
        shopIds: scope === "team" ? (ctx.shopIds ?? []) : [],
        source,
        sourceQaId: body.sourceQaId ?? null,
        sourceCardId: body.sourceCardId ?? null,
        sourceStep: body.sourceCardId ? body.sourceStep! : null,
      })
      .returning();
    await audit(
      ctx.actor,
      { module: "reception", action: "quick_reply_created", summary: `新增快捷回复「${body.title}」`, targetType: "quick_reply", targetId: row.id, data: { stage: body.stage, scope, source, langs: row.variants.map((v) => v.lang) } },
      tx,
    );
    return row;
  }).then(async (row) => (await views(ctx, [row], false))[0]);
}

/** API-RCP-009：自己加的才能改（管理员能改全部）；来源不是手写的只能改标题、阶段与范围 */
export async function updateQuickReply(ctx: MemberContext, id: string, body: Partial<Pick<QuickReplyBody, "title" | "stage" | "text" | "variants" | "scope">>): Promise<QuickReply> {
  const cur = await quickReplyOf(ctx, id);
  if (!canEdit(ctx, cur)) throw forbidden("只能改自己加的快捷回复。");
  if (body.scope) checkScope(ctx, body.scope);
  if (cur.source !== "own" && (body.text !== undefined || body.variants !== undefined)) throw validation("这条快捷回复的内容跟着来源走，要改请改来源。", { text: "内容跟着来源走" });
  const row = await db().transaction(async (tx) => {
    const [row] = await tx
      .update(qr)
      .set({ ...body, ...(body.scope === "team" && cur.scope !== "team" ? { shopIds: ctx.shopIds ?? [] } : {}), updatedAt: new Date() })
      .where(eq(qr.id, cur.id))
      .returning();
    await audit(ctx.actor, { module: "reception", action: "quick_reply_updated", summary: `修改快捷回复「${row.title}」`, targetType: "quick_reply", targetId: row.id, data: { fields: Object.keys(body) } }, tx);
    return row;
  });
  return (await views(ctx, [row], false))[0];
}

/** API-RCP-010 */
export async function deleteQuickReply(ctx: MemberContext, id: string) {
  const cur = await quickReplyOf(ctx, id);
  if (!canEdit(ctx, cur)) throw forbidden("只能删自己加的快捷回复。");
  await db().transaction(async (tx) => {
    await tx.delete(qr).where(eq(qr.id, cur.id));
    await audit(ctx.actor, { module: "reception", action: "quick_reply_deleted", summary: `删除快捷回复「${cur.title}」`, targetType: "quick_reply", targetId: cur.id }, tx);
  });
}

/** API-KB-050：工作台插入一次记一次使用 */
export async function recordQuickReplyUse(ctx: MemberContext, id: string): Promise<void> {
  const cur = await quickReplyOf(ctx, id);
  await db().insert(use).values({ merchantId: ctx.merchant.id, quickReplyId: cur.id, memberId: ctx.membership.id });
}
