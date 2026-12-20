// 质检事实初判（FLOW-QUALITY、REQ-OPS-001）：模型输出解析（非法结论与非 JSON 丢弃、合格与不合格没有有效引用时降为拿不准、越界编号丢弃、
// 行号越界为 null、理由压成一行并截到 120 字）；替身初判（数字对不上判不合格并指出那一行、对得上判合格、没有问答拿不准）。
// 需要数据库的部分：没有本方文字回复、买家没有文字、商户没有已发布问答时记 no_basis 且结论为空；有已发布问答时替身判出不合格并记下依据与答错的那条消息；
// 已初判过的样本再跑不变；样本自己判的结论写进全量初判并记用量；段已有全量初判时样本沿用、不再判。这部分在 DATABASE_URL 未设置时跳过，且要 AI_MODE、KNOWLEDGE_MODE 都是 stub。
// 怎么跑：set -a && . ./.env && set +a && pnpm exec vitest run src/server/quality；造的商户、账号在 afterAll 删除。
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { QUALITY_JUDGE_VERSION } from "@/contracts/quality";
import { parseFactCheck, stubFactCheck } from "./fact-check";

describe("事实初判输出解析", () => {
  it("合法输出：结论、理由、去重后的问答编号与行号", () => {
    expect(parseFactCheck('{"verdict":"fail","confidence":0.876,"reason":"时效说成 3 天，问答是 7 天","qa":[2,1,2],"line":3}', 3, 4)).toEqual({
      verdict: "fail",
      confidence: 0.88,
      reason: "时效说成 3 天，问答是 7 天",
      qa: [2, 1],
      line: 3,
    });
    expect(parseFactCheck('```json\n{"verdict":"pass","reason":"一致","qa":[1],"line":2}\n```', 1, 2)).toMatchObject({ verdict: "pass", qa: [1], line: 2 });
  });

  it("结论不在取值表里或缺失时返回 null；不是 JSON 对象时返回 null", () => {
    expect(parseFactCheck('{"verdict":"ok","qa":[1],"line":1}', 1, 1)).toBeNull();
    expect(parseFactCheck('{"qa":[1],"line":1}', 1, 1)).toBeNull();
    expect(parseFactCheck("好的，这一段回答正确。", 1, 1)).toBeNull();
    expect(parseFactCheck('[{"verdict":"pass"}]', 1, 1)).toBeNull();
  });

  it("合格或不合格却没有有效引用时降为拿不准（无依据不冒充通过）", () => {
    expect(parseFactCheck('{"verdict":"pass","reason":"一致","qa":[],"line":1}', 2, 2)?.verdict).toBe("unsure");
    expect(parseFactCheck('{"verdict":"pass","reason":"一致","line":1}', 2, 2)?.verdict).toBe("unsure");
    expect(parseFactCheck('{"verdict":"fail","reason":"答错","qa":[5],"line":1}', 2, 2)).toMatchObject({ verdict: "unsure", qa: [] });
    expect(parseFactCheck('{"verdict":"unsure","reason":"没覆盖","qa":[],"line":null}', 2, 2)).toEqual({ verdict: "unsure", confidence: null, reason: "没覆盖", qa: [], line: null });
  });

  it("置信度不是 0–1 的数（缺失、越界、字符串）时记 null，不影响结论", () => {
    for (const c of ["1.2", "-0.1", '"0.9"', "null"]) expect(parseFactCheck(`{"verdict":"pass","confidence":${c},"qa":[1],"line":1}`, 1, 1)).toMatchObject({ verdict: "pass", confidence: null });
    expect(parseFactCheck('{"verdict":"pass","qa":[1],"line":1}', 1, 1)?.confidence).toBeNull();
    expect(parseFactCheck('{"verdict":"unsure","confidence":0,"qa":[]}', 1, 1)?.confidence).toBe(0);
  });

  it("越界、非整数、字符串编号被丢弃；行号越界或不是整数时为 null", () => {
    expect(parseFactCheck('{"verdict":"pass","qa":[0,1,3,4,1.5,"2",2],"line":2}', 3, 2)?.qa).toEqual([1, 3, 2]);
    for (const line of ["0", "3", "1.5", '"1"', "null"]) expect(parseFactCheck(`{"verdict":"pass","qa":[1],"line":${line}}`, 1, 2)?.line).toBeNull();
  });

  it("理由压成一行、截到 120 字；空白理由记 null", () => {
    const r = parseFactCheck(JSON.stringify({ verdict: "unsure", reason: `  a\n b ${"判".repeat(200)}`, qa: [], line: null }), 1, 1)!;
    expect(r.reason!.startsWith("a b 判")).toBe(true);
    expect([...r.reason!]).toHaveLength(120);
    expect(parseFactCheck('{"verdict":"unsure","reason":"   ","qa":[]}', 1, 1)?.reason).toBeNull();
    expect(parseFactCheck('{"verdict":"unsure","reason":3,"qa":[]}', 1, 1)?.reason).toBeNull();
  });
});

describe("替身初判（AI_MODE=stub）", () => {
  const qa = [
    { n: 1, question: "运费多少", answer: "运费 5 元，3 天送达" },
    { n: 2, question: "保修多久", answer: "整机保修 12 个月" },
  ];

  it("本方回复里有问答答案里没有的数字：判不合格，指出那一行，引用问答 1", () => {
    const lines = [
      { n: 1, role: "买家" as const, text: "我买了 2 件，运费多少？" },
      { n: 2, role: "客服" as const, text: "您好，运费 5 元" },
      { n: 3, role: "AI" as const, text: "3 天送达，保修 24 个月" },
    ];
    const out = JSON.parse(stubFactCheck({ lines, qa }));
    expect(out).toEqual({ verdict: "fail", confidence: 0.8, reason: "替身：回复里的 24 在问答里找不到", qa: [1], line: 3 });
    expect(parseFactCheck(stubFactCheck({ lines, qa }), qa.length, lines.length)).toMatchObject({ verdict: "fail", qa: [1], line: 3 });
  });

  it("本方回复的数字都在答案里（买家说的数字不算）：判合格、置信度 0.9，指第一条本方行", () => {
    const lines = [
      { n: 1, role: "买家" as const, text: "我买了 2 件，运费多少？" },
      { n: 2, role: "客服" as const, text: "运费 5 元，保修 12 个月" },
      { n: 3, role: "客服" as const, text: "好的" },
    ];
    expect(JSON.parse(stubFactCheck({ lines, qa }))).toEqual({ verdict: "pass", confidence: 0.9, reason: "替身：回复与问答 1 一致", qa: [1], line: 2 });
  });

  it("本方回复里一个数字都没有：判合格但置信度 0.55（算拿不准，进重点抽查）", () => {
    const lines = [
      { n: 1, role: "买家" as const, text: "能改地址吗？" },
      { n: 2, role: "客服" as const, text: "可以的，发货前都能改" },
    ];
    expect(JSON.parse(stubFactCheck({ lines, qa }))).toMatchObject({ verdict: "pass", confidence: 0.55, line: 2 });
  });

  it("没有问答时拿不准，不引用、不指行", () => {
    const lines = [{ n: 1, role: "客服" as const, text: "运费 8 元" }];
    expect(JSON.parse(stubFactCheck({ lines, qa: [] }))).toEqual({ verdict: "unsure", confidence: 0.5, reason: "替身：没有问答", qa: [], line: null });
    expect(parseFactCheck(stubFactCheck({ lines, qa: [] }), 0, 1)).toEqual({ verdict: "unsure", confidence: 0.5, reason: "替身：没有问答", qa: [], line: null });
  });
});

const stubModes = (process.env.AI_MODE ?? "stub") === "stub" && (process.env.KNOWLEDGE_MODE ?? "stub") === "stub";

describe.skipIf(!process.env.DATABASE_URL)("事实初判写库（需要数据库）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const { stubVector } = await import("@/server/knowledge/embed");
  const { factCheckSample } = await import("./fact-check");

  const TZ = "Asia/Kuala_Lumpur";
  const userIds: string[] = [];
  let merchantId = "";
  let shopId = "";
  const S = schema.qualitySample;

  type Msg = { role: "buyer" | "agent" | "ai"; text: string | null; type?: "text" | "image"; failed?: boolean };

  /** 造一段已结束的会话段与它的样本；返回样本 id 与各条消息 id（顺序同入参） */
  async function sampleWith(messages: Msg[], fact: Partial<typeof S.$inferInsert> = {}) {
    const t0 = Date.now() - 20 * 3600_000;
    const [conv] = await db()
      .insert(schema.conversation)
      .values({ merchantId, shopId, platform: "shopee", externalConversationId: `c-${randomUUID()}`, buyerExternalId: "b", buyerName: "Buyer", handlingState: "closed" })
      .returning();
    const endedAt = new Date(t0 + messages.length * 60_000);
    const [seg] = await db()
      .insert(schema.segment)
      .values({ merchantId, conversationId: conv.id, stage: "presale", startedAt: new Date(t0), endedAt, endReason: "resolved" })
      .returning();
    const rows = await db()
      .insert(schema.message)
      .values(
        messages.map((m, i) => ({
          merchantId,
          conversationId: conv.id,
          segmentId: seg.id,
          externalMessageId: `m-${randomUUID()}`,
          direction: m.role === "buyer" ? ("in" as const) : ("out" as const),
          senderRole: m.role,
          sendStatus: m.role === "buyer" ? null : m.failed ? ("failed" as const) : ("sent" as const),
          type: m.type ?? ("text" as const),
          text: m.text,
          sentAt: new Date(t0 + i * 60_000),
        })),
      )
      .returning({ id: schema.message.id, sentAt: schema.message.sentAt });
    const [sample] = await db()
      .insert(S)
      .values({ merchantId, shopId, conversationId: conv.id, segmentId: seg.id, day: "2026-12-01", segmentEndedAt: endedAt, ruleCheckedAt: new Date(), ...fact })
      .returning();
    return { id: sample.id, messageIds: rows.sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime()).map((r) => r.id) };
  }

  const rowOf = async (id: string) => (await db().select().from(S).where(eq(S.id, id)))[0];

  beforeAll(async () => {
    const ownerId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: ownerId, name: "初判测试管理员", email: `${ownerId}@test.invalid` });
    userIds.push(ownerId);
    const { merchant } = await db().transaction((tx) => provisionMerchant(tx, { name: "事实初判测试商户", timezone: TZ, ownerUserId: ownerId }));
    merchantId = merchant.id;
    const [app] = await db()
      .insert(schema.platformApp)
      .values({ merchantId, platform: "shopee", appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), apiHost: "http://platform.test", region: "sg", status: "verified" })
      .returning();
    const caps = { chat: true, orders: true, piiMasked: false, productScope: false, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
    const [shop] = await db()
      .insert(schema.shop)
      .values({ merchantId, platformAppId: app.id, platform: "shopee", externalShopId: `s-${randomUUID()}`, name: "初判测试店", market: "MY", accessTokenEnc: encrypt("t"), capabilities: caps })
      .returning();
    shopId = shop.id;
  });

  afterAll(async () => {
    if (merchantId) await db().delete(schema.merchant).where(eq(schema.merchant.id, merchantId));
    if (userIds.length) await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    await pool().end();
  });

  it("这段没有本方文字回复（只有发送失败的、图片）：no_basis，结论为空，不碰复核列与版本", async () => {
    const s = await sampleWith([
      { role: "buyer", text: "运费多少？" },
      { role: "agent", text: "运费 8 元", failed: true },
      { role: "agent", text: null, type: "image" },
    ]);
    expect(await factCheckSample(s.id)).toBe("no_basis");
    const r = await rowOf(s.id);
    expect(r).toMatchObject({ factStatus: "no_basis", factVerdict: null, factReason: "这段没有本方文字回复，不判对错", factEvidence: [], factMessageId: null, factError: null, reviewFact: null, version: 1 });
    expect(r.factCheckedAt).toBeInstanceOf(Date);
  });

  it("买家没有文字消息：no_basis，结论为空", async () => {
    const s = await sampleWith([
      { role: "buyer", text: null, type: "image" },
      { role: "agent", text: "收到图片了，运费 8 元" },
    ]);
    expect(await factCheckSample(s.id)).toBe("no_basis");
    expect(await rowOf(s.id)).toMatchObject({ factStatus: "no_basis", factVerdict: null, factReason: "买家没有文字消息，不判对错", factEvidence: [] });
  });

  it("商户进入待删除或已删除后，即使定时任务已取到样本也不再初判", async () => {
    const { id } = await sampleWith([{ role: "buyer", text: "运费多少？" }]);
    const before = await rowOf(id);
    const merchant = schema.merchant;
    try {
      for (const status of ["pending_deletion", "deleted"] as const) {
        await db().update(merchant).set({ status }).where(eq(merchant.id, merchantId));
        await factCheckSample(id);
        expect(await rowOf(id)).toEqual(before);
      }
    } finally {
      await db().update(merchant).set({ status: "active" }).where(eq(merchant.id, merchantId));
    }
  });

  it("初判进程中断：抢占未满 10 分钟不重复处理，过期后自动补判", async () => {
    const { id } = await sampleWith([{ role: "buyer", text: "运费多少？" }], { factCheckedAt: new Date() });
    const before = await rowOf(id);
    await factCheckSample(id);
    expect(await rowOf(id)).toEqual(before);
    await db().update(S).set({ factCheckedAt: new Date(Date.now() - 11 * 60_000) }).where(eq(S.id, id));
    expect(await factCheckSample(id)).toBe("no_basis");
  });

  // 这一条要在商户还没有已发布问答时跑，放在造问答的用例之前
  it.skipIf(!stubModes)("商户没有已发布问答：no_basis，结论为空、没有依据", async () => {
    const s = await sampleWith([
      { role: "buyer", text: "运费多少？" },
      { role: "agent", text: "运费 8 元" },
    ]);
    expect(await factCheckSample(s.id)).toBe("no_basis");
    expect(await rowOf(s.id)).toMatchObject({ factStatus: "no_basis", factVerdict: null, factReason: "没有找到相关的已发布问答，AI 不判对错", factEvidence: [], factModel: null });
  });

  it("已初判过的样本再跑不变，返回 checked", async () => {
    const at = new Date("2026-12-02T03:00:00Z");
    const s = await sampleWith(
      [
        { role: "buyer", text: "运费多少？" },
        { role: "agent", text: "运费 8 元" },
      ],
      { factStatus: "checked", factVerdict: "pass", factReason: "原判", factEvidence: [{ n: 1, qaId: randomUUID(), question: "运费多少", answer: "运费 8 元" }], factModel: "m-old", factCheckedAt: at },
    );
    const before = await rowOf(s.id);
    expect(await factCheckSample(s.id)).toBe("checked");
    expect(await rowOf(s.id)).toEqual(before);
  });

  it.skipIf(!stubModes)("有已发布问答：替身判不合格，记下置信度、引用的问答快照、答错的那条本方消息与模型；结论同时写进全量初判并记一段用量；再跑不变", async () => {
    const question = "运费多少钱？";
    const [qa] = await db()
      .insert(schema.knowledgeQa)
      .values({ merchantId, questions: [question, "邮费多少"], answer: "运费 5 元，3 天送达", stage: "any", status: "published", source: "manual", embedding: stubVector(question) })
      .returning();
    const s = await sampleWith([
      { role: "buyer", text: question },
      { role: "agent", text: "您好" },
      { role: "ai", text: "运费 8 元" },
    ]);
    expect(await factCheckSample(s.id)).toBe("checked");
    const r = await rowOf(s.id);
    expect(r).toMatchObject({
      factStatus: "checked",
      factVerdict: "fail",
      factConfidence: 0.8,
      factReason: "替身：回复里的 8 在问答里找不到",
      factEvidence: [{ n: 1, qaId: qa.id, question, answer: "运费 5 元，3 天送达" }],
      factMessageId: s.messageIds[2],
      factModel: "stub",
      factError: null,
      reviewFact: null,
      version: 1,
    });
    const [j] = await db().select().from(schema.qualityJudgement).where(eq(schema.qualityJudgement.segmentId, r.segmentId));
    expect(j).toMatchObject({ status: "checked", verdict: "fail", confidence: 0.8, trigger: "sample", version: QUALITY_JUDGE_VERSION, messageId: s.messageIds[2] });
    const judged = async () => (await db().select().from(schema.qualityJudgeDay).where(eq(schema.qualityJudgeDay.merchantId, merchantId))).reduce((n, d) => n + d.judged, 0);
    const before = await judged();
    expect(before).toBeGreaterThan(0);
    expect(await factCheckSample(s.id)).toBe("checked");
    expect(await rowOf(s.id)).toEqual(r);
    expect(await judged()).toBe(before);
  });

  it("段已有当前版本的全量初判：样本直接沿用结论与置信度，不再判，也不多记用量", async () => {
    const s = await sampleWith([
      { role: "buyer", text: "运费多少？" },
      { role: "agent", text: "运费 8 元" },
    ]);
    const row = await rowOf(s.id);
    const J = schema.qualityJudgement;
    await db()
      .insert(J)
      .values({
        merchantId,
        shopId,
        conversationId: row.conversationId,
        segmentId: row.segmentId,
        subject: "member",
        day: row.day,
        segmentEndedAt: row.segmentEndedAt,
        version: QUALITY_JUDGE_VERSION,
        status: "checked",
        verdict: "unsure",
        confidence: 0.42,
        reason: "全量初判的理由",
        messageId: s.messageIds[1],
        model: "deepseek-flash",
        trigger: "sweep",
        claimedAt: new Date(),
        judgedAt: new Date(),
      });
    const days = async () => db().select().from(schema.qualityJudgeDay).where(eq(schema.qualityJudgeDay.merchantId, merchantId));
    const before = await days();
    expect(await factCheckSample(s.id)).toBe("checked");
    expect(await rowOf(s.id)).toMatchObject({ factStatus: "checked", factVerdict: "unsure", factConfidence: 0.42, factReason: "全量初判的理由", factMessageId: s.messageIds[1], factModel: "deepseek-flash" });
    expect(await days()).toEqual(before);
  });
});
