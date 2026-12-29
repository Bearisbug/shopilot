// 测试台（FLOW-KB-TEST、API-KB-070 至 079），连库、AI_MODE=stub：批量测试的出题、判分、比较、改判、次数上限与可见范围；
// 练习的开场、对话、点评、达标判断、组长可见范围。
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { BENCH_LIMIT, benchTally, PRACTICE_SCENARIOS, type PracticeReview } from "@/contracts/bench";
import { memberStats } from "./practice";
import { openingPair } from "./run";

const { enqueue } = vi.hoisted(() => ({ enqueue: vi.fn<(...args: unknown[]) => Promise<null>>(async () => null) }));
vi.mock("@/server/jobs/boss", () => ({ enqueue }));
vi.mock("@/server/ai/client", async (original) => {
  const real = await original<typeof import("@/server/ai/client")>();
  return { ...real, chat: vi.fn(real.chat) };
});

const buyer = (text: string | null, type = "text", translation: string | null = null) => ({ role: "buyer", type, text, translation });
const agent = (text: string, type = "text") => ({ role: "agent", type, text, translation: null });

describe("真实提问取开场一问一答", () => {
  it("连着的几句合成一问一答，只到买家下一次开口", () => {
    expect(openingPair([buyer("Berapa lama", "text", "多久"), buyer("waranti?", "text", "保修？"), agent("Waranti satu tahun."), agent("Simpan resit ya."), buyer("ok")])).toEqual({ question: "Berapa lama\nwaranti?", zh: "多久\n保修？", standard: "Waranti satu tahun.\nSimpan resit ya.", cards: [] });
  });
  it("系统消息和平台机器人的自动回复不影响；买家带的商品卡记下编号", () => {
    const other = (role: string) => ({ role, type: "other", text: null, translation: null });
    expect(openingPair([{ ...buyer(null, "product_card"), payload: { productId: "555" } }, other("system"), buyer("Berapa lama waranti?"), { ...other("platform_bot"), type: "text", text: "Terima kasih" }, other("system"), agent("Waranti satu tahun."), other("system")])).toEqual({ question: "Berapa lama waranti?", zh: null, standard: "Waranti satu tahun.", cards: ["555"] });
    expect(openingPair([buyer("Bila sampai barang?"), buyer(null, "order_card"), agent("Esok sampai ya.")])).toBeNull();
    expect(openingPair([buyer(null, "product_card"), agent("您好，请问有什么可以帮您")])).toBeNull();
  });
  it("夹了图片、AI 先回、太短、客服先开口都不要", () => {
    expect(openingPair([buyer(null, "image"), agent("请问有什么可以帮您的吗")])).toBeNull();
    expect(openingPair([buyer("Berapa lama waranti?"), { role: "ai", type: "text", text: "Waranti satu tahun.", translation: null }])).toBeNull();
    expect(openingPair([buyer("hi"), agent("您好，请问有什么可以帮您")])).toBeNull();
    expect(openingPair([agent("您好，请问有什么可以帮您"), buyer("Berapa lama waranti?")])).toBeNull();
  });
});

describe("算分", () => {
  it("判不了、AI 出错的不进分母", () => {
    expect(benchTally(["right", "right", "wrong", "skip", "error"])).toMatchObject({ counted: 3, rate: 67 });
    expect(benchTally(["skip"]).rate).toBeNull();
  });
  it("可以上岗：必练都练过，各取最近一次的平均到 80", () => {
    const [m1, m2] = PRACTICE_SCENARIOS.filter((s) => s.group === "must");
    const row = (scenarioId: string | null, score: number, bad = false) => ({ id: "x", scenarioId, score, createdAt: new Date(), review: { notes: bad ? [{ line: 1, good: false, dim: "promise", text: "", better: null, source: null }] : [] } as unknown as PracticeReview });
    const me = { id: "m", name: "小王" };
    expect(memberStats(me, [])).toMatchObject({ times: 0, avg: null, ready: false, trend: null, weak: null });
    expect(memberStats(me, [row(m1.id, 90)])).toMatchObject({ must: { done: 1, total: 2 }, avg: 90, ready: false });
    expect(memberStats(me, [row(m1.id, 40, true), row(m2.id, 80), row(m1.id, 82), row(null, 10)])).toMatchObject({ times: 4, avg: 81, ready: true, trend: { from: 40, to: 10 }, weak: "promise" });
    expect(memberStats(me, [row(m1.id, 95), row(m2.id, 60)]).ready).toBe(false);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("测试台（需要数据库）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { seedVocAi } = await import("@/server/voc/ai-test-seed");
  const { benchHome, executeBench, getBench, overruleItem, startBench } = await import("./run");
  const { finishPractice, getPractice, practiceHome, remindPractice, sayPractice, startPractice } = await import("./practice");
  type Seed = Awaited<ReturnType<typeof seedVocAi>>;
  let s: Seed;

  const qa = (question: string, answer: string, stage: "presale" | "aftersale" | "any" = "presale") =>
    db().insert(schema.knowledgeQa).values({ merchantId: s.merchant.id, questions: [question], answer, stage, status: "published", source: "manual" });
  const run = async (body: Parameters<typeof startBench>[1], ctx = s.admin) => {
    const { id } = await startBench(ctx, body);
    await executeBench(id);
    return getBench(ctx, id);
  };

  beforeAll(async () => {
    s = await seedVocAi("测试台测试");
    await qa("保修多久", "一年");
    await qa("能连 Mac 吗", "替身答错");
    await qa("发烫冒烟怎么办", "停用并转人工", "aftersale");
    await qa("在吗", "稍等", "any");
  });
  afterAll(async () => {
    await s?.cleanup();
    await pool().end();
  });

  it("已发布问答抽查：换说法提问、按标准答案判，skip 不计入；再跑一次不重复执行", async () => {
    const r = await run({ set: "qa" });
    expect(enqueue).toHaveBeenLastCalledWith("bench.run", { runId: r.run.id }, { singletonKey: r.run.id });
    expect(r.run).toMatchObject({ status: "done", total: 4, done: 4, trial: null });
    expect(r.run.live).toMatchObject({ right: 1, wrong: 1, handoff: 1, skip: 1, counted: 3, rate: 33 });
    const item = r.items.find((i) => i.standard === "一年")!;
    expect(item.question).toMatch(/^\[(Malay|Thai)\] 保修多久$/);
    expect(item).toMatchObject({ questionZh: "保修多久", live: { verdict: "right" }, trial: null });
    expect(await executeBench(r.run.id)).toBeNull();
  });

  it("试用提示词：只抽这个阶段和不限阶段的题，两版都答，线上提示词不变", async () => {
    const before = (await benchHome(s.admin)).prompts;
    const r = await run({ set: "qa", trial: { stage: "aftersale", text: "先安抚再处理" } });
    expect(r.items.map((i) => i.standard).sort()).toEqual(["停用并转人工", "稍等"].sort());
    expect(r.run.trial).toMatchObject({ handoff: 1, skip: 1 });
    expect(r.trialText).toBe("先安抚再处理");
    expect((await benchHome(s.admin)).prompts).toEqual(before);
  });

  it("改判后算答对，撤回后恢复", async () => {
    const [last] = (await benchHome(s.admin)).runs;
    const wrong = (await getBench(s.admin, last.id)).items.find((i) => i.live!.verdict === "handoff")!;
    await overruleItem(s.admin, wrong.id, true);
    expect((await getBench(s.admin, last.id)).run.live.rate).toBe(100);
    await overruleItem(s.admin, wrong.id, false);
    expect((await getBench(s.admin, last.id)).run.live.rate).toBe(0);
  });

  it("同时只跑一次；当天次数不够不能开始", async () => {
    const { id } = await startBench(s.admin, { set: "qa" });
    await expect(startBench(s.lead, { set: "qa" })).rejects.toMatchObject({ code: "bench_running" });
    await db().update(schema.benchRun).set({ status: "failed", planned: BENCH_LIMIT.answersPerDay }).where(eq(schema.benchRun.id, id));
    expect((await benchHome(s.admin)).left).toBe(0);
    await expect(startBench(s.admin, { set: "qa" })).rejects.toMatchObject({ code: "bench_limit" });
    await db().delete(schema.benchRun).where(eq(schema.benchRun.id, id));
  });

  it("AI 没回应：写明原因，不占当天次数", async () => {
    const { AiError, chat } = await import("@/server/ai/client");
    const { left } = await benchHome(s.admin);
    vi.mocked(chat).mockRejectedValueOnce(new AiError("timeout", "DeepSeek 超时"));
    const r = await run({ set: "qa" });
    expect(r.run).toMatchObject({ status: "failed", error: expect.stringContaining("AI 服务暂时没有回应") });
    expect((await benchHome(s.admin)).left).toBe(left);
  });

  it("按产品资料：档案空的不出题；有档案时没写的题答不上来记 none", async () => {
    await expect(startBench(s.admin, { set: "product", productId: s.P1 })).rejects.toMatchObject({ detail: expect.stringContaining("档案还没填") });
    await db().update(schema.product).set({ params: [{ k: "重量", v: "96 克" }] as never }).where(eq(schema.product.id, s.P1));
    const r = await run({ set: "product", productId: s.P1 });
    expect(r.run).toMatchObject({ total: 20, product: { id: s.P1 } });
    expect(r.run.live).toMatchObject({ right: 15, none: 5 });
  });

  it("真实提问：标准答案是客服的回复；看不到其中店铺的组长看不到结果", async () => {
    const [seg] = await db().select({ id: schema.segment.id, conversationId: schema.segment.conversationId }).from(schema.segment).innerJoin(schema.conversation, eq(schema.conversation.id, schema.segment.conversationId)).where(and(eq(schema.segment.merchantId, s.merchant.id), eq(schema.conversation.shopId, s.shopB))).limit(1);
    const now = Date.now();
    await db().delete(schema.message).where(eq(schema.message.segmentId, seg.id));
    await db().update(schema.segment).set({ stage: "aftersale", humanReplied: true, endedAt: new Date(now - 3600_000) }).where(eq(schema.segment.id, seg.id));
    const m = { merchantId: s.merchant.id, conversationId: seg.conversationId, segmentId: seg.id, type: "text" as const };
    await db().insert(schema.message).values([
      { ...m, direction: "in", senderRole: "buyer", text: "ประกันกี่ปีคะ ขอรายละเอียด", translation: "保修几年？", sentAt: new Date(now - 7200_000) },
      { ...m, type: "other", direction: "out", senderRole: "system", text: "会话已分配", sentAt: new Date(now - 7150_000) },
      { ...m, direction: "out", senderRole: "agent", text: "รับประกันหนึ่งปีค่ะ", sentAt: new Date(now - 7100_000) },
    ]);
    const r = await run({ set: "real" });
    expect(r.items.find((i) => i.conversationId === seg.conversationId)).toMatchObject({ question: "ประกันกี่ปีคะ ขอรายละเอียด", questionZh: "保修几年？", standard: "รับประกันหนึ่งปีค่ะ", live: { verdict: "right" } });
    const narrow = { ...s.lead, shopIds: [s.shopA] };
    await expect(getBench(narrow, r.run.id)).rejects.toMatchObject({ type: "not-found" });
    expect((await benchHome(narrow)).runs.map((x) => x.id)).not.toContain(r.run.id);
    await expect(overruleItem(narrow, r.items[0].id, true)).rejects.toMatchObject({ type: "not-found" });
  });

  it("练习：买家先开口，说完三句收尾；点评按四项平均，乱答应的给改法；点评后不能再回", async () => {
    let p = await startPractice(s.agent, { scenarioId: "broken", prompt: "很着急", shopId: s.agent.shopIds![0] });
    expect(p.lines).toHaveLength(1);
    expect(p).toMatchObject({ status: "talking", over: false, mine: true });
    await expect(finishPractice(s.agent, p.id)).rejects.toMatchObject({ code: "practice_empty" });
    p = await sayPractice(s.agent, p.id, { text: "抱歉，请问灯亮吗？", seen: 1 });
    await expect(sayPractice(s.agent, p.id, { text: "重复发", seen: 1 })).rejects.toMatchObject({ code: "practice_moved" });
    p = await sayPractice(s.agent, p.id, { text: "保证今天退款", seen: 3 });
    expect(p).toMatchObject({ over: true });
    p = await sayPractice(s.agent, p.id, { text: "有事再找我", seen: 5 });
    expect(p.lines).toHaveLength(6);
    p = await finishPractice(s.agent, p.id);
    expect(p.review!.total).toBe(Math.round((90 + 50 + 80 + 85) / 4));
    expect(p.review!.notes.filter((n) => !n.good)).toMatchObject([{ line: 3, dim: "promise", better: expect.stringContaining("提交申请") }]);
    await expect(sayPractice(s.agent, p.id, { text: "再说", seen: 6 })).rejects.toMatchObject({ code: "practice_done" });
    expect((await finishPractice(s.agent, p.id)).review).toEqual(p.review);
  });

  it("组长看得到负责店铺组员的练习，只能看；员工看不到别人的，也没有组员表", async () => {
    const home = await practiceHome(s.lead);
    const row = home.team!.find((t) => t.membershipId === s.agent.membership.id)!;
    expect(row).toMatchObject({ times: 1, must: { done: 1 }, weak: "promise", ready: false });
    const p = await getPractice(s.lead, row.last!.id);
    expect(p.mine).toBe(false);
    await expect(sayPractice(s.lead, p.id, { text: "替他回", seen: 6 })).rejects.toMatchObject({ type: "not-found" });
    const own = await startPractice(s.admin, { prompt: "自己写的买家", shopId: s.shopA });
    await expect(getPractice(s.agent, own.id)).rejects.toMatchObject({ type: "not-found" });
    expect((await practiceHome(s.agent)).team).toBeNull();
    await expect(startPractice({ ...s.agent, shopIds: [] }, { prompt: "x", shopId: s.shopA })).rejects.toMatchObject({ type: "not-found" });
    expect((await practiceHome({ ...s.lead, shopIds: [] })).team).toEqual([]);
  });

  it("提醒组员：发一条站内通知，不在范围里的不发", async () => {
    await remindPractice(s.lead, s.agent.membership.id);
    const rows = await db().select().from(schema.notification).where(eq(schema.notification.membershipId, s.agent.membership.id));
    expect(rows.find((r) => r.link === "/knowledge?tab=practice")).toBeTruthy();
    await expect(remindPractice(s.lead, s.admin.membership.id)).rejects.toMatchObject({ type: "not-found" });
  });
});
