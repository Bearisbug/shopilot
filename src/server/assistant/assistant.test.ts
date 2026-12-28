// 悬浮助手（DESIGN §8「悬浮助手」、API-ASSIST-001…005），连库、AI_MODE=stub：
// 工具按角色挑；只看页面的回答、要工具的回答都按行流出；历史、评价、删除只认本人；每人每天、每商户每月上限；没答上来不算次数；停止生成存已写出的部分。
// DATABASE_URL 未设置时跳过（set -a && . ./.env && set +a && pnpm exec vitest run src/server/assistant/assistant.test.ts）；造的商户、账号在 afterAll 删除。
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ASSISTANT_LIMIT, type AssistantEvent } from "@/contracts/assistant";

describe.skipIf(!process.env.DATABASE_URL)("悬浮助手（需要数据库）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { Problem } = await import("@/server/http/problem");
  const { seedVocAi } = await import("@/server/voc/ai-test-seed");
  const { dayIn } = await import("@/server/voc/date-period");
  const { askAssistant, assistantRequest, listChats, getChat, deleteChat, deleteAllChats, setFeedback, quotaOf, stopAnswer } = await import("./chat");
  const { assistantTools, toolsForPage } = await import("./tools");
  type Seed = Awaited<ReturnType<typeof seedVocAi>>;
  type Ctx = Seed["admin"];
  let s: Seed;
  let convId: string;

  const page = (text = "待发货 3 张 · 订单 T2-1 已完成", path = "/orders", name = "订单与开票") => ({ path, name, text, params: {} });
  async function ask(ctx: Ctx, question: string, opts: { chatId?: string; page?: ReturnType<typeof page>; stopAfterText?: boolean; stopVia?: Ctx } = {}) {
    const ac = new AbortController();
    const res = await askAssistant(ctx, { question, chatId: opts.chatId, page: opts.page ?? page(), attachments: [] }, ac.signal);
    const events: AssistantEvent[] = [];
    let stopped = false;
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      for (let nl = buf.indexOf("\n"); nl >= 0; nl = buf.indexOf("\n")) {
        const e = JSON.parse(buf.slice(0, nl)) as AssistantEvent;
        buf = buf.slice(nl + 1);
        events.push(e);
        if (opts.stopAfterText && e.type === "text") ac.abort();
        if (opts.stopVia && e.type === "text" && !stopped) stopped = stopAnswer(opts.stopVia, events.find((x) => x.type === "start")!.answerId).stopped;
      }
    }
    const start = events.find((e) => e.type === "start") as Extract<AssistantEvent, { type: "start" }> | undefined;
    const text = events.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join("");
    return { res, events, start, text, end: events.at(-1)!, stopped };
  }
  async function problemOf(p: Promise<unknown>): Promise<InstanceType<typeof Problem>> {
    try {
      await p;
    } catch (e) {
      if (e instanceof Problem) return e;
      throw e;
    }
    throw new Error("没有抛出 Problem");
  }
  const setUsed = async (ctx: Ctx, questions: number) => {
    const day = dayIn(ctx.merchant.timezone, new Date());
    await db()
      .insert(schema.assistantUsage)
      .values({ merchantId: ctx.merchant.id, day, membershipId: ctx.membership.id, questions })
      .onConflictDoUpdate({ target: [schema.assistantUsage.merchantId, schema.assistantUsage.day, schema.assistantUsage.membershipId], set: { questions } });
  };

  beforeAll(async () => {
    s = await seedVocAi("助手测试商户");
    const [c] = await db()
      .select({ id: schema.conversation.id })
      .from(schema.conversation)
      .where(and(eq(schema.conversation.merchantId, s.merchant.id), eq(schema.conversation.shopId, s.shopA)))
      .limit(1);
    convId = c.id;
  });
  afterAll(async () => {
    await s?.cleanup();
    await pool().end();
  });

  it("工具按角色挑：员工能查知识库问答、没有买家之声、不能存问答；组长和管理员都有", () => {
    const names = (ctx: Ctx) => assistantTools(ctx, { params: {} }).map((t) => t.name);
    expect(names(s.agent)).toEqual(["search", "read_conversation", "find_orders", "search_knowledge", "read_data", "prepare_ticket", "prepare_transfer", "prepare_practice"]);
    expect(names(s.lead)).toEqual(["search", "read_conversation", "find_orders", "search_knowledge", "ask_voc", "read_data", "prepare_ticket", "prepare_transfer", "prepare_qa", "prepare_bench", "prepare_practice"]);
    expect(names(s.admin)).toEqual(["search", "read_conversation", "find_orders", "search_knowledge", "ask_voc", "read_data", "prepare_ticket", "prepare_transfer", "prepare_qa", "prepare_bench", "prepare_practice"]);
  });

  it("当前页面优先用的工具（写进位置行）：通用的搜索加当前页面相关的，顺序固定", () => {
    const names = (ctx: Ctx, path: string) => toolsForPage(assistantTools(ctx, { params: {} }), path).map((t) => t.name);
    expect(names(s.lead, "/voc?weeks=4")).toEqual(["search", "find_orders", "ask_voc"]);
    expect(names(s.lead, `/wb/${convId}`)).toEqual(["search", "read_conversation", "find_orders", "search_knowledge"]);
    expect(names(s.agent, "/wb")).toEqual(["search", "read_conversation", "find_orders", "search_knowledge"]);
    expect(names(s.agent, "/voc")).toEqual(["search", "find_orders"]);
    expect(names(s.admin, "/settings")).toEqual(["search", "read_conversation", "find_orders"]);
  });

  it("交给模型的工具是成员能用的全部，换页面不变；看板页的位置行带上这页的数据项", async () => {
    const at = (ctx: Ctx, path: string, name: string) => assistantRequest(ctx, { path, name, text: "", params: {} }, [], "问", new Date("2026-12-21T03:00:00Z"));
    const dash = await at(s.admin, "/dashboard", "看板");
    const team = await at(s.admin, "/team", "团队与权限");
    expect(dash.specs.map((t) => t.name)).toEqual(["search", "read_conversation", "find_orders", "search_knowledge", "ask_voc", "read_data", "prepare_ticket", "prepare_transfer", "prepare_qa", "prepare_bench", "prepare_practice"]);
    expect(JSON.stringify(dash.specs)).toBe(JSON.stringify(team.specs));
    const last = dash.messages.at(-1)!.content as string;
    expect(last).toContain("；这页的数据项：dashboard、dashboard_platform、dashboard_trend、dashboard_shops、dashboard_people、dashboard_issues、today");
    expect(last).toContain("（这次没有带上页面文字）");
    expect(team.messages.at(-1)!.content as string).toContain("；这页的数据项：members");
    // 员工在数据看板页：只有本人的看板，工具说明里不列「数据」页签的各项
    const agent = await at(s.agent, "/dashboard", "看板");
    expect(agent.messages.at(-1)!.content as string).toContain("；这页的数据项：today");
    expect(agent.specs.find((t) => t.name === "read_data")!.description).not.toContain("- dashboard：");
  });

  it("同一角色两次请求：系统提示逐字相同，工具清单也相同；位置行在最后一条，对象名按权限查", async () => {
    const wb = (id: string) => ({ path: `/wb/${id}`, name: "工作台", tab: "我的", text: "买家：在吗", params: { wb: id, shop: "x" } });
    const a = await assistantRequest(s.lead, wb(convId), [], "这位买家要什么", new Date("2026-12-21T03:00:00Z"));
    const b = await assistantRequest(s.lead, { ...page(), path: "/wb" }, [{ question: "前一个问题", pageName: "订单", answer: "前一个回答" }], "另一个问题", new Date("2026-12-22T03:00:00Z"));
    expect(a.messages[0]).toEqual(b.messages[0]);
    expect(JSON.stringify(a.specs)).toBe(JSON.stringify(b.specs));
    expect(a.messages[0].content).not.toContain("2026-12-2");
    const last = a.messages.at(-1)!.content as string;
    expect(last).toMatch(/^<context>\n今天：2026-12-21/);
    expect(last).toMatch(/用户现在在：工作台 · 我的 · 会话：.+（.+）（筛选：shop=x）；优先用这些工具：搜会话和订单、读会话、查订单、查知识库问答/);
    expect(a.location.object).toMatch(/^会话：/);
    const [other] = await db()
      .select({ id: schema.conversation.id })
      .from(schema.conversation)
      .where(and(eq(schema.conversation.merchantId, s.merchant.id), eq(schema.conversation.shopId, s.shopB)))
      .limit(1);
    expect((await assistantRequest(s.agent, wb(other.id), [], "问")).location.object).toBeNull();
  });

  it("只看页面的问题：按行流出，带追问，存下问答与页面名、不存页面文字", async () => {
    const r = await ask(s.agent, "这页讲了什么");
    expect(r.res.headers.get("content-type")).toContain("application/x-ndjson");
    expect(r.events[0]).toMatchObject({ type: "start", title: "这页讲了什么" });
    expect(r.text).toContain("你在看「订单与开票」");
    expect(r.text).toContain("待发货 3 张");
    expect(r.text).not.toContain("<<追问>>");
    expect(r.end).toMatchObject({ type: "done", status: "done", suggestions: ["这页还有什么要注意的", "帮我总结一下"], quota: { member: { used: 1, limit: ASSISTANT_LIMIT.perMemberDay } } });
    const chat = await getChat(s.agent, r.start!.chatId);
    expect(chat.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(chat.messages[0].page).toEqual({ name: "订单与开票", path: "/orders", chars: [..."待发货 3 张 · 订单 T2-1 已完成"].length });
    expect(chat.messages[1]).toMatchObject({ status: "done", text: r.text.trim(), suggestions: ["这页还有什么要注意的", "帮我总结一下"] });
  });

  it("要工具的问题：先发工具的两行，再把结果写进回答；同一段对话接着问", async () => {
    const first = await ask(s.lead, "订单 T2-1 现在什么状态");
    const tool = first.events.filter((e) => e.type === "tool");
    expect(tool.map((e) => (e as { status: string }).status)).toEqual(["running", "done"]);
    expect(tool[1]).toMatchObject({ name: "find_orders", label: "查订单", note: expect.stringMatching(/张订单$/) });
    expect(first.text).toContain("T2-1");
    const second = await ask(s.lead, `看看会话 ${convId} 买家说了什么`, { chatId: first.start!.chatId });
    expect(second.events.find((e) => e.type === "tool" && e.status === "done")).toMatchObject({ name: "read_conversation", note: expect.stringContaining("条消息") });
    const chat = await getChat(s.lead, first.start!.chatId);
    expect(chat.messages).toHaveLength(4);
    expect(chat.messages[3].tools).toEqual([{ name: "read_conversation", label: "读会话", note: expect.any(String), ok: true }]);
  });

  it("看不到的会话：工具回「没找到」，不泄露内容", async () => {
    const [other] = await db()
      .select({ id: schema.conversation.id })
      .from(schema.conversation)
      .where(and(eq(schema.conversation.merchantId, s.merchant.id), eq(schema.conversation.shopId, s.shopB)))
      .limit(1);
    const r = await ask(s.agent, `看看会话 ${other.id} 买家说了什么`);
    expect(r.events.find((e) => e.type === "tool" && e.status !== "running")).toMatchObject({ status: "error", note: "没找到" });
    expect(r.text).toContain("没找到，或者你看不到这条");
  });

  it("组长问买家之声：调提问服务，数由程序算", async () => {
    const r = await ask(s.lead, "近 4 周买家之声里抱怨最多的功能", { page: page("买家之声", "/voc?weeks=4", "买家之声") });
    expect(r.events.find((e) => e.type === "tool" && e.status === "done")).toMatchObject({ name: "ask_voc" });
    expect(r.text).toContain("查买家之声");
  });

  it("员工问买家之声：没有这个工具，只按页面回答", async () => {
    const r = await ask(s.agent, "买家之声里抱怨最多的功能");
    expect(r.events.some((e) => e.type === "tool")).toBe(false);
    expect(r.end).toMatchObject({ type: "done" });
  });

  it("读数据：管理员在看板页问平台口径，读到各店的回复率；页面没带上时照样读得到", async () => {
    const r = await ask(s.admin, "四个店铺的平台口径怎么样", { page: page("", "/dashboard", "看板") });
    expect(r.events.find((e) => e.type === "tool" && e.status === "done")).toMatchObject({ name: "read_data", label: "读数据", note: "数据 · 平台口径" });
    expect(r.text).toContain("店铺甲 MY");
    expect(r.text).toContain("回复率");
    // 没点名哪项数据：读这页的第一个数据项
    const page2 = await ask(s.admin, "这页的数据怎么样", { page: page("", "/team", "团队与权限") });
    expect(page2.events.find((e) => e.type === "tool" && e.status === "done")).toMatchObject({ name: "read_data", note: "团队成员" });
  });

  it("读数据：员工问店铺连接状态，被拒绝，步骤记成没成功，回答里没有店铺数据", async () => {
    const r = await ask(s.agent, "店铺的连接状态怎么样");
    expect(r.events.find((e) => e.type === "tool" && e.status !== "running")).toMatchObject({ name: "read_data", status: "error", note: "没有权限" });
    expect(r.text).toContain("看不到「店铺与连接」");
    expect(r.text).not.toContain("店铺乙 TH");
    const chat = await getChat(s.agent, r.start!.chatId);
    expect(chat.messages[1].tools).toEqual([{ name: "read_data", label: "读数据", note: "没有权限", ok: false }]);
  });

  it("模型出错：给友好提示，不算次数", async () => {
    const before = (await quotaOf(s.admin)).member.used;
    const r = await ask(s.admin, "替身出错");
    expect(r.end).toEqual({ type: "error", message: "这次没答上来，再问一次试试。" });
    expect((await quotaOf(s.admin)).member.used).toBe(before);
    const chat = await getChat(s.admin, r.start!.chatId);
    expect(chat.messages[1]).toMatchObject({ status: "failed" });
  });

  it("停止生成：存已写出的部分，记已停止", async () => {
    const r = await ask(s.admin, "慢慢说这页", { stopAfterText: true });
    const chat = await getChat(s.admin, r.start!.chatId);
    expect(chat.messages[1].status).toBe("stopped");
    expect(chat.messages[1].text.length).toBeGreaterThan(0);
    expect(chat.messages[1].text.length).toBeLessThan(200);
  });

  it("停止生成接口：别人停不了；本人停下后流里回「已停止」", async () => {
    const other = await ask(s.admin, "慢慢说这页", { stopVia: s.lead });
    expect(other.stopped).toBe(false);
    expect(other.end).toMatchObject({ type: "done", status: "done" });
    const t0 = Date.now();
    const r = await ask(s.admin, "慢慢说这页", { stopVia: s.admin });
    expect(r.stopped).toBe(true);
    expect(r.end).toMatchObject({ type: "done", status: "stopped", suggestions: [] });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(stopAnswer(s.admin, r.start!.answerId)).toEqual({ stopped: false });
  }, 20_000);

  it("上限：每人每天、每商户每月，超了给友好提示", async () => {
    await setUsed(s.lead, ASSISTANT_LIMIT.perMemberDay);
    expect(await problemOf(ask(s.lead, "再问一个"))).toMatchObject({ status: 429, code: "assistant_member_limit" });
    await setUsed(s.lead, ASSISTANT_LIMIT.perMerchantMonth);
    expect(await problemOf(ask(s.admin, "再问一个"))).toMatchObject({ status: 429, code: "assistant_merchant_limit" });
    await setUsed(s.lead, 0);
  });

  it("历史、评价、删除只认本人", async () => {
    const mine = await listChats(s.agent);
        const id = mine.items[0].id;
    expect(await problemOf(getChat(s.lead, id))).toMatchObject({ status: 404 });
    expect(await problemOf(deleteChat(s.lead, id))).toMatchObject({ status: 404 });
    const answer = (await getChat(s.agent, id)).messages.find((m) => m.role === "assistant")!;
    expect(await problemOf(setFeedback(s.lead, answer.id, "up"))).toMatchObject({ status: 404 });
    await setFeedback(s.agent, answer.id, "down");
    expect((await getChat(s.agent, id)).messages.find((m) => m.id === answer.id)?.feedback).toBe("down");
    await deleteChat(s.agent, id);
    expect(await problemOf(getChat(s.agent, id))).toMatchObject({ status: 404 });
    const { deleted } = await deleteAllChats(s.agent);
    expect(deleted).toBe(mine.items.length - 1);
    expect(mine.items).toHaveLength(4);
    expect((await listChats(s.agent)).items).toEqual([]);
    // 用量记录不随对话删除
    expect((await quotaOf(s.agent)).member.used).toBeGreaterThan(0);
  });
});
