// 悬浮助手的确认卡（DESIGN §8「悬浮助手」、API-ASSIST-010、API-ASSIST-011）：助手把建工单、转交会话、存成待审核问答、开始练习或测试的内容填好，提问人在卡上点确认才执行。
// 准备工具只核对和填卡，不改任何业务数据；确认时按提问人当时的权限走页面上同一套服务，校验、去重、通知和审计都是那套服务自己的。
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { TZDate } from "@date-fns/tz";
import { ASSISTANT_ACTION_LABEL, ASSISTANT_LIMIT, type AssistantActionField, type AssistantActionPayload, type AssistantActionResult, type AssistantActionView } from "@/contracts/assistant";
import { BENCH_SET_INFO, BENCH_SETS, PRACTICE_GROUP_LABEL, PRACTICE_SCENARIOS, practiceStartBody, scenarioOf, type BenchSet } from "@/contracts/bench";
import { KNOWLEDGE_MARKETS, QA_STAGE_LABEL, QA_STAGES, qaBody, type KnowledgeMarket } from "@/contracts/knowledge";
import { createTicketBody, TICKET_TYPES, TYPE_LABEL } from "@/contracts/tickets";
import type { MemberOption } from "@/contracts/team";
import { inTz } from "@/lib/format";
import type { Permission } from "@/lib/permissions";
import { defineTool, type AgentTool } from "@/server/agent/tools/registry";
import type { MemberContext } from "@/server/auth/context";
import { checkPractice, startPractice } from "@/server/bench/practice";
import { benchHome, benchShops, startBench } from "@/server/bench/run";
import { assign } from "@/server/conversations/actions";
import { loadVisible } from "@/server/conversations/queries";
import { db, schema } from "@/server/db/client";
import { conflict, forbidden, notFound, Problem } from "@/server/http/problem";
import { createQa } from "@/server/knowledge/qa";
import { assertWrite, writeScope } from "@/server/knowledge/scope";
import { loadOrder } from "@/server/orders/service";
import { memberOptions } from "@/server/team/service";
import { ticketDefaults, ticketTypeConfig } from "@/server/tickets/engine";
import { createManualTicket, openDuplicate, planManualTicket } from "@/server/tickets/service";

const A = schema.assistantAction;

/** 填好的一张卡，等回答存下来再一起入库 */
export type Proposal = { payload: AssistantActionPayload; card: AssistantActionField[] };

/** 每种操作要的权限，和页面上那个接口要的一样 */
const PERM: Record<AssistantActionPayload["kind"], Permission | null> = { create_ticket: "tickets.own", transfer_conversation: "wb.transfer", draft_qa: "knowledge.manage", start_practice: null, run_bench: "knowledge.manage" };

/** 准备不了的原因：原样交给模型，让它转告或改参数 */
export class ProposalRefusal extends Error {}
const refuse = (msg: string): never => {
  throw new ProposalRefusal(msg);
};

const READY = "确认卡已填好，显示在回答下面；还没有执行，要用户点「确认」";

/** 按名字找人：全名（不分大小写）对上一个就用它，否则名字里包含的唯一一个 */
function pickMember(options: MemberOption[], name: string): MemberOption {
  const key = name.trim().toLowerCase();
  const exact = options.filter((o) => o.name.trim().toLowerCase() === key);
  const hit = exact.length ? exact : options.filter((o) => o.name.toLowerCase().includes(key));
  if (hit.length === 1) return hit[0];
  const names = (hit.length ? hit : options).slice(0, 20).map((o) => o.name).join("、");
  return refuse(hit.length ? `叫「${name}」的不止一位：${names}。请用户说清是哪一位。` : `负责这家店的成员里没有「${name}」。能选的有：${names || "没有人"}。请用户选一位。`);
}

/** 按名称、编码或别名找产品：规格行归到产品本身；对不上唯一一个就列出候选 */
async function pickProducts(ctx: MemberContext, names: string[]): Promise<Array<{ id: string; name: string }>> {
  if (!names.length) return [];
  const p = schema.product;
  const rows = await db().select({ id: p.id, name: p.name, code: p.code, aliases: p.aliases }).from(p).where(and(eq(p.merchantId, ctx.merchant.id), isNull(p.parentId)));
  const out = new Map<string, { id: string; name: string }>();
  for (const n of names) {
    const key = n.trim().toLowerCase();
    const exact = rows.filter((r) => [r.name, r.code, ...r.aliases].some((x) => x.trim().toLowerCase() === key));
    const hit = exact.length ? exact : rows.filter((r) => r.name.toLowerCase().includes(key));
    if (hit.length !== 1) return refuse(hit.length ? `「${n}」对得上好几个产品：${hit.slice(0, 10).map((r) => r.name).join("、")}。请用户说清是哪个。` : `产品库里没有「${n}」。可以不填产品（适用全部产品），或请用户说出产品库里的名称。`);
    out.set(hit[0].id, { id: hit[0].id, name: hit[0].name });
  }
  return [...out.values()];
}

const nameOfMember = async (id: string | null): Promise<string | null> => {
  if (!id) return null;
  const [r] = await db().select({ name: schema.user.name }).from(schema.membership).innerJoin(schema.user, eq(schema.user.id, schema.membership.userId)).where(eq(schema.membership.id, id)).limit(1);
  return r?.name ?? null;
};

/** 商户时区的「YYYY-MM-DD HH:mm」→ UTC */
function localTime(v: string, tz: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(v.trim());
  if (!m) return refuse("时限要写成 YYYY-MM-DD HH:mm（商户时区）。");
  return new Date(new TZDate(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0, tz).getTime()).toISOString();
}

type TicketArgs = { type: (typeof TICKET_TYPES)[number]; conversation_id?: string; order_id?: string; assignee?: string; due_at?: string; note: string };

async function ticketProposal(ctx: MemberContext, a: TicketArgs): Promise<Proposal> {
  const conv = a.conversation_id ? await loadVisible(ctx, a.conversation_id) : null;
  const order = a.order_id ? (await loadOrder(ctx, a.order_id)).order : null;
  const shopId = conv?.shopId ?? order?.shopId ?? refuse("要先知道是哪个会话或哪张订单，才能建工单。请用户说出买家名或订单号。");
  const assignee = a.assignee ? pickMember(await memberOptions(ctx, shopId), a.assignee) : null;
  const body = createTicketBody.parse({
    type: a.type,
    shopId,
    conversationId: conv?.id,
    orderId: order?.id,
    assigneeId: assignee?.membershipId,
    dueAt: a.due_at ? localTime(a.due_at, ctx.merchant.timezone) : undefined,
    note: a.note,
  });
  const plan = await planManualTicket(ctx, body);
  const dup = await openDuplicate(plan.input);
  if (dup) refuse(`已经有同一件事的工单 ${dup.number}，还没结束，不能重复建。链接：/tickets/${dup.id}`);
  const d = await ticketDefaults(db(), plan.input, await ticketTypeConfig(db(), ctx.merchant.id, a.type));
  const who = await nameOfMember(d.assignee);
  const card: AssistantActionField[] = [
    { label: "类型", value: TYPE_LABEL[a.type] },
    { label: "店铺", value: plan.shop.name },
    ...(conv ? [{ label: "买家", value: conv.buyerName, link: `/wb/${conv.id}` }] : []),
    ...(plan.order ? [{ label: "订单", value: plan.order.externalOrderId, link: `/orders?order=${plan.order.id}` }] : []),
    { label: "负责人", value: who ? `${who}${body.assigneeId || !ctx.can("tickets.manage") ? "" : "（按接待设置）"}` : "没有指定" },
    { label: "时限", value: d.dueAt ? `${inTz(d.dueAt, ctx.merchant.timezone)}${body.dueAt ? "" : d.dueSource === "platform" ? "（平台截止）" : "（这类工单的默认时限，从确认时算起）"}` : "没有时限" },
    { label: "说明", value: a.note, long: true },
  ];
  return { payload: { kind: "create_ticket", body }, card };
}

async function transferProposal(ctx: MemberContext, a: { conversation_id: string; to: string; with_tickets?: boolean }): Promise<Proposal> {
  const conv = await loadVisible(ctx, a.conversation_id);
  if (conv.handlingState !== "human" || !conv.claimedBy) return refuse("只能转交处理中的会话；这个会话还没有人认领或已经结束，请用户先在工作台认领。");
  if (conv.claimedBy !== ctx.membership.id && !ctx.can("wb.team")) return refuse("这个会话在同事手上，提问人只能转交自己处理中的会话，可以找组长改派。");
  const to = pickMember(await memberOptions(ctx, conv.shopId), a.to);
  if (to.membershipId === conv.claimedBy) return refuse(`这个会话现在就由 ${to.name} 处理，不用转交。`);
  const withTickets = a.with_tickets ?? false;
  const t = schema.ticket;
  const open = await db().select({ number: t.number }).from(t).where(and(eq(t.conversationId, conv.id), inArray(t.status, ["open", "in_progress", "waiting"])));
  const [shop] = await db().select({ name: schema.shop.name }).from(schema.shop).where(eq(schema.shop.id, conv.shopId)).limit(1);
  const card: AssistantActionField[] = [
    { label: "会话", value: `${conv.buyerName}（${shop.name}）`, link: `/wb/${conv.id}` },
    { label: "现在处理", value: (await nameOfMember(conv.claimedBy)) ?? "—" },
    { label: "转交给", value: to.name },
    ...(open.length ? [{ label: "未结工单", value: `${open.map((x) => x.number).join("、")}，${withTickets ? "一起转过去" : "不跟着转"}` }] : []),
  ];
  return { payload: { kind: "transfer_conversation", conversationId: conv.id, from: conv.claimedBy, to: to.membershipId, withTickets }, card };
}

type QaArgs = { questions: string[]; answer: string; stage: (typeof QA_STAGES)[number]; markets?: KnowledgeMarket[]; products?: string[] };

async function qaProposal(ctx: MemberContext, a: QaArgs): Promise<Proposal> {
  const products = await pickProducts(ctx, a.products ?? []);
  // 只管本国内容的人没写国家时，填他负责的国家；能改共用内容的填全部站点
  const markets = a.markets?.length ? a.markets : ((await writeScope(ctx)).markets ?? ["ALL"]);
  const body = qaBody.parse({ questions: a.questions, answer: a.answer, stage: a.stage, markets, productIds: products.map((p) => p.id) });
  await assertWrite(ctx, body.markets);
  const card: AssistantActionField[] = [
    { label: "买家问法", value: body.questions.join("\n"), long: true },
    { label: "标准回复", value: body.answer, long: true },
    { label: "阶段", value: QA_STAGE_LABEL[body.stage] },
    { label: "适用站点", value: body.markets.includes("ALL") ? "全部站点" : body.markets.join("、") },
    { label: "适用产品", value: products.length ? products.map((p) => p.name).join("、") : "全部产品" },
  ];
  return { payload: { kind: "draft_qa", body }, card };
}

/** 按店铺名或国家代码找本人负责的店；没说就用第一家 */
async function pickShop(ctx: MemberContext, name?: string) {
  const shops = await benchShops(ctx);
  if (!shops.length) return refuse("提问人还没有负责的店铺，不能练习。");
  if (!name) return shops[0];
  const key = name.trim().toLowerCase();
  const exact = shops.filter((s) => s.name.toLowerCase() === key);
  const hit = exact.length ? exact : shops.filter((s) => s.market.toLowerCase() === key || s.name.toLowerCase().includes(key));
  return hit[0] ?? refuse(`提问人负责的店铺里没有「${name}」。能选的有：${shops.slice(0, 20).map((s) => `${s.name}（${s.market}）`).join("、")}。`);
}

async function practiceProposal(ctx: MemberContext, a: { scenario?: string; buyer?: string; shop?: string; product?: string }): Promise<Proposal> {
  const scenario = a.buyer ? null : scenarioOf(a.scenario ?? null);
  const shop = await pickShop(ctx, a.shop);
  const [product] = await pickProducts(ctx, a.product ? [a.product] : []);
  if (scenario?.needProduct && !product) return refuse(`「${scenario.title}」要先选一个产品，请用户说出产品名。`);
  const body = practiceStartBody.parse({ scenarioId: scenario?.id, prompt: a.buyer ?? scenario?.prompt ?? refuse("要写清买家是谁、遇到什么事，或选一个场景。"), shopId: shop.id, productId: product?.id });
  await checkPractice(ctx, body);
  const card: AssistantActionField[] = [
    { label: "场景", value: scenario?.title ?? "自己写的买家" },
    { label: "店铺", value: `${shop.name}（${shop.market}）` },
    ...(product ? [{ label: "产品", value: product.name }] : []),
    { label: "买家", value: body.prompt, long: true },
  ];
  return { payload: { kind: "start_practice", body }, card };
}

async function benchProposal(ctx: MemberContext, a: { set: BenchSet; product?: string }): Promise<Proposal> {
  const [product] = a.set === "product" ? await pickProducts(ctx, a.product ? [a.product] : []) : [];
  if (a.set === "product" && !product) return refuse("按产品资料出题要先选一个产品，请用户说出产品名。");
  const { left } = await benchHome(ctx);
  const card: AssistantActionField[] = [
    { label: "题目", value: BENCH_SET_INFO[a.set].name },
    ...(product ? [{ label: "产品", value: product.name }] : []),
    { label: "说明", value: `${BENCH_SET_INFO[a.set].note}。只是测试，不发给买家；今天还能让 AI 答 ${left} 次` },
  ];
  return { payload: { kind: "run_bench", body: { set: a.set, productId: product?.id } }, card };
}

/** 准备工具：成员有对应权限的才给；每个只填卡交给 onProposal */
export function actionTools(ctx: MemberContext, onProposal: (p: Proposal) => void): AgentTool[] {
  let made = 0;
  const prepare = async (kind: AssistantActionPayload["kind"], build: () => Promise<Proposal>) => {
    if (made >= ASSISTANT_LIMIT.actions) return refuse(`一次最多准备 ${ASSISTANT_LIMIT.actions} 张确认卡，其余的请用户确认完这几张再说。`);
    let p: Proposal;
    try {
      p = await build();
    } catch (e) {
      if (e instanceof Problem) return refuse(`${ASSISTANT_ACTION_LABEL[kind]}准备不了：${e.detail ?? e.title}`);
      if (e instanceof z.ZodError) return refuse(`${ASSISTANT_ACTION_LABEL[kind]}的内容不合要求：${e.issues.map((i) => i.message).join("；")}`);
      throw e;
    }
    made += 1;
    onProposal(p);
    return { result: { 状态: READY, 卡上的内容: Object.fromEntries(p.card.map((f) => [f.label, f.value])) }, note: "等你确认" };
  };
  const tools: AgentTool[] = [];
  if (ctx.can("tickets.own"))
    tools.push(
      defineTool({
        name: "prepare_ticket",
        description: "填一张建工单的确认卡，用户点确认后才建。只在用户明确要建工单时用。要有会话或订单其中一样（编号从页面地址、search 或 find_orders 的结果里取）",
        tier: "read",
        input: {
          type: z.enum(TICKET_TYPES).describe(`工单类型：${TICKET_TYPES.map((t) => `${t}=${TYPE_LABEL[t]}`).join("，")}`),
          conversation_id: z.string().uuid().optional().describe("会话编号"),
          order_id: z.string().uuid().optional().describe("订单编号（地址里的 order=… 或查订单结果里的 id，不是平台订单号）"),
          assignee: z.string().min(1).max(60).optional().describe("负责人的名字；用户没说就不填，按接待设置分"),
          due_at: z.string().max(20).optional().describe("时限，商户时区的 YYYY-MM-DD HH:mm；用户没说就不填，按这类工单的默认时限。退货退款、取消申请的时限跟平台走，不要填"),
          note: z.string().trim().min(1).max(500).describe("说明：中文，写清出了什么事、要跟进什么，只写查到的或用户说的事实"),
        },
        run: (a) => prepare("create_ticket", () => ticketProposal(ctx, a)),
      }),
    );
  if (ctx.can("wb.transfer"))
    tools.push(
      defineTool({
        name: "prepare_transfer",
        description: "填一张转交（改派）会话的确认卡，用户点确认后才转。只在用户明确要转交、改派时用；没说转给谁就先问",
        tier: "read",
        input: {
          conversation_id: z.string().uuid().describe("会话编号，从页面地址（/wb/编号）或 search 结果里取"),
          to: z.string().min(1).max(60).describe("接手人的名字"),
          with_tickets: z.boolean().optional().describe("会话下没结束的工单要不要一起转；用户没说就不填"),
        },
        run: (a) => prepare("transfer_conversation", () => transferProposal(ctx, a)),
      }),
    );
  if (ctx.can("knowledge.manage"))
    tools.push(
      defineTool({
        name: "prepare_qa",
        description: "填一张把问答存进知识库的确认卡，用户点确认后存成「待审核」，在知识库审核通过才发布给 AI 用。只在用户明确要存、要加进知识库时用；先用 search_knowledge 看有没有同样的已发布问答",
        tier: "read",
        input: {
          questions: z.array(z.string()).min(1).max(10).describe("买家的几种问法，中文，每条一句"),
          answer: z.string().min(1).max(2000).describe("标准回复，中文（外语版在知识库里另补）；查不到的事实不写"),
          stage: z.enum(QA_STAGES).describe(`阶段：${QA_STAGES.map((s) => `${s}=${QA_STAGE_LABEL[s]}`).join("，")}`),
          markets: z.array(z.enum(KNOWLEDGE_MARKETS)).optional().describe("适用站点；用户没说就不填"),
          products: z.array(z.string().min(1).max(100)).max(10).optional().describe("适用产品在产品库里的名称；适用全部产品就不填"),
        },
        run: (a) => prepare("draft_qa", () => qaProposal(ctx, a)),
      }),
      defineTool({
        name: "prepare_bench",
        description: "填一张「测 AI 准不准」的确认卡，用户点了才开始：抽一套题让 AI 作答、判对错，几分钟出结果。用户要测 AI 准确率、看新产品资料够不够时用",
        tier: "read",
        input: {
          set: z.enum(BENCH_SETS).describe(BENCH_SETS.map((k) => `${k}=${BENCH_SET_INFO[k].name}`).join("，")),
          product: z.string().min(1).max(100).optional().describe("set 是 product 时必填：产品库里的名称"),
        },
        run: (a) => prepare("run_bench", () => benchProposal(ctx, a)),
      }),
    );
  tools.push(
    defineTool({
      name: "prepare_practice",
      description: "填一张「练习接待买家」的确认卡，用户点了就打开练习页：AI 扮演买家和用户对话，练完打分、逐句点评。用户说想练、想模拟买家、新人培训时用；不要自己在这里扮演买家",
      tier: "read",
      input: {
        scenario: z
          .enum(PRACTICE_SCENARIOS.map((x) => x.id) as [string, ...string[]])
          .optional()
          .describe(`内置场景，用户说的情况对得上就用：${PRACTICE_SCENARIOS.map((x) => `${x.id}=${x.title}（${PRACTICE_GROUP_LABEL[x.group]}）`).join("，")}`),
        buyer: z.string().min(1).max(1000).optional().describe("内置场景对不上，或用户另有要求时写：买家遇到什么事、想要什么、脾气怎样，中文两三句。写了就不用 scenario"),
        shop: z.string().min(1).max(100).optional().describe("店铺名，或国家代码如 TH、MY；买家用这个站点的语言。用户没说就不填"),
        product: z.string().min(1).max(100).optional().describe("产品库里的名称；新品培训的场景必填"),
      },
      run: (a) => prepare("start_practice", () => practiceProposal(ctx, a)),
    }),
  );
  return tools;
}

type Row = typeof A.$inferSelect;
export const actionView = (r: Row): AssistantActionView => ({ id: r.id, kind: r.kind, fields: r.card, status: r.status, result: r.result ?? null, error: r.error });

/** 回答存下后把填好的卡一起存 */
export async function saveActions(ctx: MemberContext, messageId: string, list: Proposal[]): Promise<AssistantActionView[]> {
  if (!list.length) return [];
  const rows = await db()
    .insert(A)
    .values(list.map((p, seq) => ({ merchantId: ctx.merchant.id, membershipId: ctx.membership.id, messageId, seq, kind: p.payload.kind, payload: p.payload, card: p.card })))
    .returning();
  return rows.sort((a, b) => a.seq - b.seq).map(actionView);
}

export async function actionsOf(messageIds: string[]): Promise<Map<string, AssistantActionView[]>> {
  const out = new Map<string, AssistantActionView[]>();
  if (!messageIds.length) return out;
  for (const r of await db().select().from(A).where(inArray(A.messageId, messageIds)).orderBy(asc(A.seq))) out.set(r.messageId, [...(out.get(r.messageId) ?? []), actionView(r)]);
  return out;
}

const STATUS_TEXT: Record<AssistantActionView["status"], string> = { pending: "还没确认，没有执行", running: "点了确认，结果不明", done: "用户已确认，执行完了", cancelled: "用户取消了，没有执行" };

/** 之前的确认卡现在怎样了，写进 <context>，模型不用猜 */
export const actionNote = (a: AssistantActionView) => `${ASSISTANT_ACTION_LABEL[a.kind]}（${a.fields.slice(0, 3).map((f) => f.value).join("，")}）：${STATUS_TEXT[a.status]}${a.result ? `，${a.result.text}` : ""}`;

async function execute(ctx: MemberContext, p: AssistantActionPayload): Promise<AssistantActionResult> {
  const perm = PERM[p.kind];
  if (perm && !ctx.can(perm)) throw forbidden("当前角色没有这个操作的权限。", perm);
  if (p.kind === "create_ticket") {
    const t = await createManualTicket(ctx, p.body);
    return { text: `已建工单 ${t.number}`, link: `/tickets/${t.id}` };
  }
  if (p.kind === "transfer_conversation") {
    const conv = await loadVisible(ctx, p.conversationId);
    if (conv.claimedBy !== p.from) throw conflict("这个会话的处理人已经变了，没有转交。要转的话重新跟助手说一次。");
    await assign(ctx, conv.id, { toMembershipId: p.to, withTickets: p.withTickets, version: conv.version });
    return { text: `已转交给 ${(await nameOfMember(p.to)) ?? "接手人"}`, link: `/wb/${conv.id}` };
  }
  if (p.kind === "start_practice") return { text: "练习开始了", link: `/knowledge?tab=practice&practice=${(await startPractice(ctx, p.body)).id}` };
  if (p.kind === "run_bench") return { text: "开始测了，几分钟出结果", link: `/knowledge?tab=test&run=${(await startBench(ctx, p.body)).id}` };
  const { qa } = await createQa(ctx, p.body, { pending: true });
  return { text: "已存成待审核，审核通过后才发布", link: `/knowledge?tab=qa&qa=${qa.id}` };
}

async function ownAction(ctx: MemberContext, id: string): Promise<Row> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("没有这张确认卡。");
  const [row] = await db().select().from(A).where(and(eq(A.id, id), eq(A.membershipId, ctx.membership.id))).limit(1);
  if (!row) throw notFound("没有这张确认卡。");
  return row;
}

/** 从待确认改到下一状态，只有一次能成；已经处理过的返回 null */
async function take(id: string, status: "running" | "cancelled"): Promise<Row | null> {
  const [row] = await db().update(A).set({ status, error: null, decidedAt: new Date() }).where(and(eq(A.id, id), eq(A.status, "pending"))).returning();
  return row ?? null;
}

/** API-ASSIST-010：确认并执行。已经执行过、取消过的原样返回，不重复执行 */
export async function confirmAction(ctx: MemberContext, id: string): Promise<AssistantActionView> {
  const own = await ownAction(ctx, id);
  const row = await take(own.id, "running");
  if (!row) return actionView(await ownAction(ctx, id));
  try {
    const result = await execute(ctx, row.payload);
    const [done] = await db().update(A).set({ status: "done", result }).where(eq(A.id, id)).returning();
    return actionView(done);
  } catch (e) {
    // 业务上不让做的退回待确认，改好能再点；程序出错时说不准做到哪一步，停在 running，免得重复执行
    const known = e instanceof Problem;
    if (!known) console.error(JSON.stringify({ t: new Date().toISOString(), level: "error", msg: "assistant action failed", merchantId: ctx.merchant.id, action: id, kind: row.kind, err: e instanceof Error ? e.stack : String(e) }));
    const [back] = await db()
      .update(A)
      .set(known ? { status: "pending", error: e.detail ?? e.title } : { error: "执行时出错了，请到对应页面看看有没有成功。" })
      .where(eq(A.id, id))
      .returning();
    return actionView(back);
  }
}

/** API-ASSIST-011：取消，这张卡不再能执行 */
export async function cancelAction(ctx: MemberContext, id: string): Promise<AssistantActionView> {
  const own = await ownAction(ctx, id);
  return actionView((await take(own.id, "cancelled")) ?? (await ownAction(ctx, id)));
}
