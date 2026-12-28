// 悬浮助手的确认卡（DESIGN §8「悬浮助手」、API-ASSIST-010、API-ASSIST-011），连库、AI_MODE=stub：
// 准备时只填卡、不改业务数据；确认后走页面同一套服务，只执行一次；只有提问人能确认；权限、处理人变了就不执行；取消后不能再执行。
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AssistantActionView } from "@/contracts/assistant";

describe.skipIf(!process.env.DATABASE_URL)("助手确认卡（需要数据库）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { Problem } = await import("@/server/http/problem");
  const { seedVocAi } = await import("@/server/voc/ai-test-seed");
  const { askAssistant, getChat } = await import("./chat");
  const { assistantTools, runTool } = await import("./tools");
  const { confirmAction, cancelAction } = await import("./actions");
  type Seed = Awaited<ReturnType<typeof seedVocAi>>;
  type Ctx = Seed["admin"];
  let s: Seed;
  let convId: string;

  const tickets = () => db().select().from(schema.ticket).where(eq(schema.ticket.merchantId, s.merchant.id));
  const conv = async () => (await db().select().from(schema.conversation).where(eq(schema.conversation.id, convId)))[0];
  const qas = () => db().select().from(schema.knowledgeQa).where(eq(schema.knowledgeQa.merchantId, s.merchant.id));
  const NAMES = { admin: "陈管理", lead: "林组长", agent: "小王客服" };
  const nameOf = (ctx: Ctx) => NAMES[ctx.membership.role];

  /** 问一句，取回答带的卡 */
  async function ask(ctx: Ctx, question: string): Promise<{ chatId: string; cards: AssistantActionView[]; tools: string[] }> {
    const path = `/wb/${convId}`;
    const res = await askAssistant(ctx, { question, page: { path, name: "工作台", text: "买家：在吗", params: {} }, attachments: [] }, new AbortController().signal);
    const events = (await res.text()).trim().split("\n").map((l) => JSON.parse(l));
    const done = events.find((e) => e.type === "done");
    return { chatId: events[0].chatId, cards: done?.actions ?? [], tools: events.filter((e) => e.type === "tool" && e.status !== "running").map((e) => `${e.name}:${e.note}`) };
  }
  const tool = (ctx: Ctx, name: string, args: object) => runTool(assistantTools(ctx, { params: {} }).find((t) => t.name === name)!, JSON.stringify(args));

  beforeAll(async () => {
    s = await seedVocAi("助手确认卡测试");
    for (const ctx of [s.admin, s.lead, s.agent]) await db().update(schema.user).set({ name: nameOf(ctx) }).where(eq(schema.user.id, ctx.user.id));
    const [c] = await db()
      .select({ id: schema.conversation.id })
      .from(schema.conversation)
      .where(and(eq(schema.conversation.merchantId, s.merchant.id), eq(schema.conversation.shopId, s.shopA)))
      .limit(1);
    convId = c.id;
  });
  beforeEach(async () => {
    await db().update(schema.conversation).set({ handlingState: "human", claimedBy: s.agent.membership.id }).where(eq(schema.conversation.id, convId));
  });
  afterAll(async () => {
    await s?.cleanup();
    await pool().end();
  });

  it("建工单：确认前不建，确认后建一张；重复确认不会再建，历史里看得到结果", async () => {
    const before = (await tickets()).length;
    const r = await ask(s.agent, "给这个会话建个工单，跟进换货");
    expect(r.tools).toEqual(["prepare_ticket:等你确认"]);
    expect(r.cards).toHaveLength(1);
    expect(r.cards[0]).toMatchObject({ kind: "create_ticket", status: "pending" });
    expect(r.cards[0].fields.find((f) => f.label === "负责人")!.value).toBe(nameOf(s.agent));
    expect((await tickets()).length).toBe(before);

    const [a, b] = await Promise.all([confirmAction(s.agent, r.cards[0].id), confirmAction(s.agent, r.cards[0].id)]);
    expect([a.status, b.status]).toContain("done");
    const again = await confirmAction(s.agent, r.cards[0].id);
    expect(again.status).toBe("done");
    expect(again.result!.text).toMatch(/^已建工单 T-\d+$/);
    const rows = await tickets();
    expect(rows.length).toBe(before + 1);
    expect(rows.find((t) => again.result!.link === `/tickets/${t.id}`)).toMatchObject({ conversationId: convId, createdBy: s.agent.membership.id, description: "给这个会话建个工单，跟进换货" });
    const saved = (await getChat(s.agent, r.chatId)).messages.at(-1)!.actions;
    expect(saved).toEqual([again]);
  });

  it("转交会话：确认后换处理人；填卡后处理人变了就不转，写明原因", async () => {
    const r = await ask(s.agent, `把会话转交给「${nameOf(s.lead)}」`);
    expect(r.cards[0]).toMatchObject({ kind: "transfer_conversation" });
    expect((await conv()).claimedBy).toBe(s.agent.membership.id);
    await db().update(schema.conversation).set({ claimedBy: s.admin.membership.id }).where(eq(schema.conversation.id, convId));
    const blocked = await confirmAction(s.admin, r.cards[0].id).catch((e) => e);
    expect(blocked).toBeInstanceOf(Problem);
    const fresh = await ask(s.admin, `把会话转交给「${nameOf(s.agent)}」`);
    await db().update(schema.conversation).set({ claimedBy: s.lead.membership.id }).where(eq(schema.conversation.id, convId));
    const moved = await confirmAction(s.admin, fresh.cards[0].id);
    expect(moved.status).toBe("pending");
    expect(moved.error).toContain("处理人已经变了");
    await db().update(schema.conversation).set({ claimedBy: s.admin.membership.id }).where(eq(schema.conversation.id, convId));
    expect((await confirmAction(s.admin, fresh.cards[0].id)).result!.text).toBe(`已转交给 ${nameOf(s.agent)}`);
    expect((await conv()).claimedBy).toBe(s.agent.membership.id);
  });

  it("存问答：确认后是待审核、没有发布时间；确认前权限被收走就不执行", async () => {
    const r = await ask(s.admin, "把「包裹丢了怎么办」存成问答");
    expect(await qas()).toHaveLength(0);
    const denied = { ...s.admin, can: (p: string) => p !== "knowledge.manage" } as Ctx;
    expect((await confirmAction(denied, r.cards[0].id)).error).toContain("没有这个操作的权限");
    expect((await confirmAction(s.admin, r.cards[0].id)).status).toBe("done");
    const [qa] = await qas();
    expect(qa).toMatchObject({ status: "pending", source: "manual", questions: ["包裹丢了怎么办"], publishedAt: null, reviewedBy: null });
  });

  it("取消后不能再执行；别人的卡看不到也动不了", async () => {
    const before = (await tickets()).length;
    const r = await ask(s.agent, "给这个会话建个工单");
    await expect(confirmAction(s.admin, r.cards[0].id)).rejects.toMatchObject({ status: 404 });
    expect((await cancelAction(s.agent, r.cards[0].id)).status).toBe("cancelled");
    expect((await confirmAction(s.agent, r.cards[0].id)).status).toBe("cancelled");
    expect((await tickets()).length).toBe(before);
  });

  it("准备不了时把原因交给模型：没这个人、会话没人认领、同事手上的会话、时限写错", async () => {
    expect((await tool(s.agent, "prepare_transfer", { conversation_id: convId, to: "查无此人" })).text).toContain("负责这家店的成员里没有「查无此人」");
    expect((await tool(s.agent, "prepare_ticket", { type: "internal", conversation_id: convId, note: "跟进", due_at: "明天" })).text).toContain("YYYY-MM-DD HH:mm");
    expect((await tool(s.agent, "prepare_ticket", { type: "internal", conversation_id: convId, note: "跟进", due_at: "2020-01-01 10:00" })).text).toContain("时限要晚于现在");
    expect((await tool(s.agent, "prepare_ticket", { type: "internal", note: "跟进" })).text).toContain("哪个会话或哪张订单");
    await db().update(schema.conversation).set({ handlingState: "awaiting_human", claimedBy: null }).where(eq(schema.conversation.id, convId));
    expect((await tool(s.agent, "prepare_transfer", { conversation_id: convId, to: nameOf(s.lead) })).text).toContain("还没有人认领");
  });

  it("练习与测 AI：确认后开始并给出结果页地址；员工没有测 AI", async () => {
    const r = await ask(s.agent, "我想练习「买家要退款，很着急」");
    expect(r.cards[0]).toMatchObject({ kind: "start_practice", status: "pending" });
    expect(await db().select().from(schema.practiceSession).where(eq(schema.practiceSession.membershipId, s.agent.membership.id))).toHaveLength(0);
    const done = await confirmAction(s.agent, r.cards[0].id);
    const [p] = await db().select().from(schema.practiceSession).where(eq(schema.practiceSession.membershipId, s.agent.membership.id));
    expect(p).toMatchObject({ prompt: "买家要退款，很着急", scenarioId: null });
    expect(done.result!.link).toBe(`/knowledge?tab=practice&practice=${p.id}`);
    expect((await ask(s.agent, "测一下 AI 准不准")).cards).toHaveLength(0);
    const b = await ask(s.lead, "测一下 AI 准不准");
    expect(b.cards[0]).toMatchObject({ kind: "run_bench" });
    expect((await confirmAction(s.lead, b.cards[0].id)).result!.link).toMatch(/^\/knowledge\?tab=test&run=/);
  });
});
