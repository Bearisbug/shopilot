// 经验卡地基：卡内容校验、载荷与用卡解析（不需要数据库）；写卡与版本、候选卡检索、模拟出稿与测试问答带卡、候选卡判分与回退（需要数据库）。
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { zCardContent, type CardContent } from "@/contracts/cards";
import { can, permissionsFor, type Role } from "@/lib/permissions";
import { parseModelOutput } from "@/server/ai/draft";
import { cardUsed, type CardOutcome } from "./card-retrieve";

const { enqueue } = vi.hoisted(() => ({ enqueue: vi.fn<(...args: unknown[]) => Promise<null>>(async () => null) }));
vi.mock("@/server/jobs/boss", () => ({ enqueue }));
// Jev 判分（SAG2）：jevCtl.fetch 设了才开启并用这个假 fetch，不出网；没设时同模拟环境，不判分
const { jevCtl } = vi.hoisted(() => ({ jevCtl: { fetch: null as null | typeof fetch } }));
vi.mock("./rerank", async (importOriginal) => {
  const m = await importOriginal<typeof import("./rerank")>();
  return { ...m, jevScorer: () => (jevCtl.fetch ? m.createJevScorer({ apiKey: "test-jev-key", fetchImpl: jevCtl.fetch, timeoutMs: 200 }) : m.jevScorer()) };
});

const card = (over: Partial<CardContent> = {}): CardContent => ({
  title: "摄像头接上电脑后软件识别不到：帮买家恢复使用",
  productIds: [],
  stage: "aftersale",
  markets: ["ALL"],
  tags: [],
  conditions: ["买家说设备已接上电脑", "电脑或配套软件找不到设备"],
  conditionMode: "all",
  steps: [
    { text: "问清电脑系统和连接方式", branches: [{ when: "急用", action: "handoff" }], qaIds: [] },
    { text: "换线、换接口", branches: [], qaIds: [] },
    { text: "安装或更新配套软件", branches: [{ when: "保修", action: "ticket" }], qaIds: [] },
  ],
  tips: "每次只让买家做一步",
  qaIds: [],
  ...over,
});

describe("卡内容校验", () => {
  it("至少一条调用条件、一个步骤；跳转要指向本卡的另一步", () => {
    expect(zCardContent.safeParse(card()).success).toBe(true);
    expect(zCardContent.safeParse(card({ conditions: [] })).success).toBe(false);
    expect(zCardContent.safeParse(card({ steps: [] })).success).toBe(false);
    const selfJump = card({ steps: [{ text: "一", branches: [{ when: "x", action: "goto", goto: 1 }], qaIds: [] }, { text: "二", branches: [], qaIds: [] }] });
    expect(zCardContent.safeParse(selfJump).error?.issues[0].path).toEqual(["steps", 0, "branches", 0, "goto"]);
    expect(zCardContent.safeParse(card({ steps: [{ text: "一", branches: [{ when: "x", action: "goto", goto: 2 }], qaIds: [] }, { text: "二", branches: [], qaIds: [] }] })).success).toBe(true);
    expect(zCardContent.parse({ ...card(), tips: "  " }).tips).toBeNull();
  });
  it("问答挂在每一步：整卡 qaIds 改成各步问答的并集；旧写法只挂整卡时全挂到第 1 步；合起来超过 10 个报在超出的那一步", () => {
    const ids = Array.from({ length: 11 }, (_, i) => `44444444-4444-4444-8444-${String(i).padStart(12, "0")}`);
    const two = (a: string[], b: string[]) => card({ steps: [{ text: "一", branches: [], qaIds: a }, { text: "二", branches: [], qaIds: b }] });
    expect(zCardContent.parse(two([ids[0]], [ids[1], ids[0]])).qaIds).toEqual([ids[0], ids[1]]);
    const legacy = zCardContent.parse({ ...card(), qaIds: [ids[2]] });
    expect(legacy.steps.map((x) => x.qaIds)).toEqual([[ids[2]], [], []]);
    expect(legacy.qaIds).toEqual([ids[2]]);
    // 步骤上已经挂了问答时，整卡 qaIds 不再往第 1 步挂
    expect(zCardContent.parse({ ...two([], [ids[3]]), qaIds: [ids[4]] }).steps.map((x) => x.qaIds)).toEqual([[], [ids[3]]]);
    const over = zCardContent.safeParse(two(ids.slice(0, 6), ids.slice(6, 11)));
    expect(over.error?.issues.map((x) => x.path)).toEqual([["steps", 1, "qaIds"]]);
  });
});

describe("模型用卡的解析", () => {
  const outcome = { candidates: [{ key: "K1", cardId: "c1", version: 3, content: card(), distance: 0.2, active: false }] } as unknown as CardOutcome;

  it("编号不在候选里当没用卡；步号夹在 1 到最后一步；动作不认识按继续；只有建工单带说明", () => {
    const p = parseModelOutput({ reply: "好", confidence: 0.9, card: { id: "K1", step: 9, reason: "条件都成立", action: "ticket", ticket_summary: "换货" } });
    expect(cardUsed(outcome, p.card)).toEqual({ cardId: "c1", version: 3, title: card().title, step: 3, action: "ticket", reason: "条件都成立", ticketSummary: "换货" });
    expect(cardUsed(outcome, parseModelOutput({ card: { id: "K9", step: 1 } }).card)).toBeNull();
    expect(parseModelOutput({ card: { id: "K1", step: 1, action: "jump", ticket_summary: "x" } }).card).toEqual({ key: "K1", step: 1, reason: "", action: "continue", ticketSummary: null });
    expect(parseModelOutput({ card: null }).card).toBeNull();
    expect(parseModelOutput({ card: { id: "K1", step: 0 } }).card).toBeNull();
  });
});

describe.skipIf(!process.env.DATABASE_URL)("经验卡地基（需要数据库）", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "shopilot-card-test-"));
  process.env.DATA_DIR = dataDir;
  process.env.KNOWLEDGE_MODE = "stub";
  process.env.AI_MODE = "stub";
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const store = await import("./card-store");
  const { retrieveCards, cardsPayload, PROPOSAL_CARD_ID, CARD_MAX_DISTANCE } = await import("./card-retrieve");
  const { stubVector } = await import("./embed");
  const { createJevScorer, ranker, JEV_URL } = await import("./rerank");
  const { retrieveForDraft } = await import("./retrieve");
  const { simulateDraft } = await import("@/server/ai/simulate");
  const { askKnowledge } = await import("./ask");
  type MemberContext = import("@/server/auth/context").MemberContext;
  type CardRow = import("./card-store").CardRow;

  const userIds: string[] = [];
  const merchantIds: string[] = [];
  let ctx: MemberContext;
  let shopId = "";
  let savedAiStub: typeof schema.devAiStub.$inferSelect | undefined;

  beforeAll(async () => {
    [savedAiStub] = await db().select().from(schema.devAiStub).where(eq(schema.devAiStub.id, 1));
    await db().insert(schema.devAiStub).values({ id: 1, next: "normal", sticky: false }).onConflictDoUpdate({ target: schema.devAiStub.id, set: { next: "normal", sticky: false } });
    const userId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: userId, name: "卡测试", email: `${userId}@test.invalid` });
    userIds.push(userId);
    const res = await db().transaction((tx) => provisionMerchant(tx, { name: "卡测试", timezone: "Asia/Kuala_Lumpur", ownerUserId: userId }));
    merchantIds.push(res.merchant.id);
    const role: Role = "admin";
    ctx = {
      requestId: "req_test",
      ip: "127.0.0.1",
      userAgent: null,
      user: { id: userId, name: "卡测试", email: `${userId}@test.invalid`, twoFactorEnabled: false },
      session: { id: "s", createdAt: new Date() },
      merchant: res.merchant,
      membership: { id: res.membership.id, role, status: "active" },
      isOwner: true,
      shopIds: null,
      twoFactorRequired: false,
      actor: { kind: "member", merchantId: res.merchant.id, membershipId: res.membership.id, userId, name: "卡测试", requestId: "req_test" },
      can: (p) => can(role, true, p),
      permissions: permissionsFor(role, true),
    };
    const [app] = await db()
      .insert(schema.platformApp)
      .values({ merchantId: ctx.merchant.id, platform: "tiktok", appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), region: "sg", status: "verified" })
      .returning();
    const caps = { chat: true, orders: true, piiMasked: false, productScope: true, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
    const [shop] = await db()
      .insert(schema.shop)
      .values({ merchantId: ctx.merchant.id, platformAppId: app.id, platform: "tiktok", externalShopId: `s-${randomUUID()}`, shopCipher: "c", name: "TikTok MY", market: "MY", accessTokenEnc: encrypt("t"), refreshTokenEnc: encrypt("r"), accessExpiresAt: new Date(Date.now() + 86_400_000), capabilities: caps })
      .returning();
    shopId = shop.id;
  });

  afterAll(async () => {
    const restoreAi = savedAiStub ? { next: savedAiStub.next, sticky: savedAiStub.sticky, lastRequest: savedAiStub.lastRequest } : { next: "normal" as const, sticky: false, lastRequest: null };
    await db().insert(schema.devAiStub).values({ id: 1, ...restoreAi }).onConflictDoUpdate({ target: schema.devAiStub.id, set: restoreAi });
    if (merchantIds.length) await db().delete(schema.merchant).where(inArray(schema.merchant.id, merchantIds));
    if (userIds.length) await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    await pool().end();
    await rm(dataDir, { recursive: true, force: true });
  });

  const writeCard = async (content: CardContent) => db().transaction(async (tx) => store.insertCard(tx, { merchantId: ctx.merchant.id, content, author: { kind: "member", memberId: ctx.membership.id }, vec: await store.tryEmbedCard(content) }));

  // 判分（SAG2）的合成数据：7 张同站点、同阶段的已发布卡，与问题的替身向量距离依次约 0.08、0.11、0.15、0.18、0.20、0.26、0.41（互不相等、都在阈值内）。
  // 「判分卡 N」的标记写在沟通提示里（不参与向量），假 Jev 按它给概率
  const JUDGE_Q = "镜头起雾看不清怎么办";
  const JUDGE_TITLES = ["镜头起雾看不清怎么办", "镜头起雾看不清怎么办呢", "镜头起雾看不清楚怎么办", "镜头起雾看不清怎么处理", "镜头起雾看不见怎么办", "镜头起雾后看不清，怎么擦干净", "镜头起雾看不清：买家在潮湿环境使用"];
  /** 判分卡 5、6 同为 0.9，4 为 0.7，3 为 0.5，0–2 依次 0.3、0.2、0.1：判分取 5、6、4，都不在最近的 3 张里 */
  const JUDGE_P = [0.3, 0.2, 0.1, 0.5, 0.7, 0.9, 0.9];
  /** 判分问题带电话、邮箱与订单号（检验去敏）；两路向量用不带号码的问法，号码会把卡推出阈值 */
  const JUDGE_ASK = `${JUDGE_Q}？我的电话 0123 456 789，邮箱 buyer@example.com，订单 SG24A7654321`;
  const judgeVectors = (["rewritten", "original"] as const).map((route) => ({ route, vec: stubVector(JUDGE_Q) }));
  type JevSent = { url: string; auth: string | null; body: string };
  type CardsPayload = { cards?: Array<{ id: string; title: string }>; active_card?: { id: string; step: number } };

  async function newMerchantId(name: string) {
    const userId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: userId, name, email: `${userId}@test.invalid` });
    userIds.push(userId);
    const res = await db().transaction((tx) => provisionMerchant(tx, { name, timezone: "Asia/Kuala_Lumpur", ownerUserId: userId }));
    merchantIds.push(res.merchant.id);
    return res.merchant.id;
  }
  const writeCardFor = async (merchantId: string, content: CardContent) => db().transaction(async (tx) => store.insertCard(tx, { merchantId, content, author: { kind: "agent" }, vec: await store.tryEmbedCard(content) }));

  /** 新商户下 7 张相近的可用卡（判分卡 3 的提示里有电话、邮箱、订单号）；另有同主题但只适用泰国站、售前、产品对不上、已下架的卡，和另一个商户的卡 */
  async function seedJudgeCards() {
    const merchantId = await newMerchantId("卡判分测试");
    const otherId = await newMerchantId("卡判分隔离");
    const productId = randomUUID();
    const rel: CardRow[] = [];
    for (const [i, title] of JUDGE_TITLES.entries()) {
      const tips = i === 3 ? "判分卡3：客服电话 +60 12-345 6789，邮箱 help@lens.test，订单号 SG24A1234567" : `判分卡${i}`;
      rel.push(await writeCardFor(merchantId, card({ title, conditions: ["镜头起雾"], stage: i === 2 ? "any" : "aftersale", markets: i === 3 ? ["MY"] : ["ALL"], productIds: i === 4 ? [productId] : [], tips })));
    }
    // 与最近那张同文（距离同样在阈值内），只靠过滤挡在外面；提示都以「隔离卡」开头
    const near = { title: JUDGE_TITLES[0], conditions: ["镜头起雾"] };
    const excluded = [
      await writeCardFor(merchantId, card({ ...near, markets: ["TH"], tips: "隔离卡：只适用泰国站" })),
      await writeCardFor(merchantId, card({ ...near, stage: "presale", tips: "隔离卡：售前阶段" })),
      await writeCardFor(merchantId, card({ ...near, productIds: [randomUUID()], tips: "隔离卡：别的产品" })),
      await writeCardFor(merchantId, card({ ...near, tips: "隔离卡：已下架" })),
      await writeCardFor(otherId, card({ ...near, tips: "隔离卡：别的商户" })),
    ];
    await db().update(schema.experienceCard).set({ status: "archived" }).where(eq(schema.experienceCard.id, excluded[3].id));
    return { merchantId, productId, rel, excludedIds: excluded.map((x) => x.id) };
  }

  /** 假 Jev：记下请求，按候选里「判分卡 N」的标记给 JUDGE_P[N]，answers 倒序返回 */
  const fakeJev = (sent: JevSent[]) =>
    (async (url: string | URL | Request, init?: RequestInit) => {
      const body = String(init?.body);
      sent.push({ url: String(url), auth: new Headers(init?.headers).get("authorization"), body });
      const req = JSON.parse(body) as { questions: Record<string, { instructions: string }> };
      const answers = Object.fromEntries(
        Object.entries(req.questions)
          .reverse()
          .map(([k, v]) => [k, { noul: JUDGE_P[Number(/判分卡(\d)/.exec(v.instructions)?.[1])] ?? 0 }]),
      );
      return new Response(JSON.stringify({ answers }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
  const rankWith = (fetchImpl: typeof fetch) => ranker(JUDGE_ASK, createJevScorer({ apiKey: "test-jev-key", fetchImpl, timeoutMs: 100 }));

  it("建卡写第 1 版并向量化；写新版本递增、Agent 写的标还没人看过、旧版本号 409；标题条件不变不重算向量", async () => {
    const row = await writeCard(card());
    expect(row).toMatchObject({ version: 1, status: "published", source: "member", agentUnseen: false });
    const expected = stubVector(store.cardEmbedText(card()));
    expect(row.embedding?.every((x, i) => Math.abs(x - expected[i]) < 1e-6)).toBe(true);
    const changed = card({ tips: "先安抚" });
    expect(store.needsEmbed(row, changed)).toBe(false);
    expect(store.needsEmbed(row, card({ conditions: ["买家说连不上"] }))).toBe(true);
    const v2 = await db().transaction((tx) => store.writeCardVersion(tx, { row, content: changed, author: { kind: "agent" }, note: "补沟通提示" }));
    expect(v2).toMatchObject({ version: 2, agentUnseen: true, tips: "先安抚", updatedBy: null });
    await expect(db().transaction((tx) => store.writeCardVersion(tx, { row, content: changed, author: { kind: "member", memberId: ctx.membership.id } }))).rejects.toMatchObject({ code: "version_conflict" });
    const v3 = await db().transaction((tx) => store.writeCardVersion(tx, { row: v2, content: card(), author: { kind: "member", memberId: ctx.membership.id }, note: "回退到第 1 版" }));
    expect(v3.agentUnseen).toBe(false);
    const versions = await db().select().from(schema.experienceCardVersion).where(eq(schema.experienceCardVersion.cardId, row.id));
    expect(versions.map((v) => [v.version, v.author, v.note]).sort()).toEqual([
      [1, "member", null],
      [2, "agent", "补沟通提示"],
      [3, "member", "回退到第 1 版"],
    ]);
  });

  it("候选卡：按站点与阶段过滤、取最近的 3 张；正在用的卡一定带上；拟发布的新卡排第一、编号 K1", async () => {
    const th = await writeCard(card({ title: "泰国站专用：摄像头识别不到", markets: ["TH"] }));
    const presale = await writeCard(card({ title: "售前：问摄像头兼容哪些电脑", stage: "presale" }));
    const q = "摄像头接上电脑后软件识别不到";
    const vectors = [{ route: "original" as const, vec: stubVector(q) }];
    const base = { merchantId: ctx.merchant.id, market: "MY", stage: "aftersale", productIds: [], vectors };
    const r = await retrieveCards(base);
    expect(r.candidates.length).toBeGreaterThan(0);
    expect(r.candidates.map((x) => x.cardId)).not.toContain(th.id);
    expect(r.candidates.map((x) => x.cardId)).not.toContain(presale.id);
    expect(r.candidates.map((x) => x.key)).toEqual(r.candidates.map((_, i) => `K${i + 1}`));

    const withActive = await retrieveCards({ ...base, market: "TH", vectors: [], active: { cardId: th.id, step: 2 } });
    expect(withActive.candidates).toMatchObject([{ cardId: th.id, active: true }]);
    expect(withActive.activeStep).toBe(2);

    const proposal = await retrieveCards({ ...base, override: { content: card({ title: "拟发布：换货流程" }) } });
    expect(proposal.candidates[0]).toMatchObject({ key: "K1", cardId: PROPOSAL_CARD_ID, version: 0 });
    expect(proposal.candidates[0].content.title).toBe("拟发布：换货流程");
  });

  it("模拟出稿：拟发布的新卡被用到；买家说「急用」时按第 1 步的分支转人工；不写草稿", async () => {
    const conversation = [{ from: "buyer", type: "text", text: "摄像头接上电脑后识别不到，我急用", at: "2026-10-21 10:00" }];
    const before = await db().select().from(schema.draft).where(eq(schema.draft.merchantId, ctx.merchant.id));
    const r = await simulateDraft({ merchantId: ctx.merchant.id, shopId, stage: "aftersale", productIds: [], conversation, question: conversation[0].text, override: { content: card({ title: "拟发布：识别不到" }) } });
    expect(r.card).toMatchObject({ cardId: PROPOSAL_CARD_ID, title: "拟发布：识别不到", step: 1, action: "handoff" });
    expect(r).toMatchObject({ handoff: true, handoffReason: "card" });
    expect(await db().select().from(schema.draft).where(eq(schema.draft.merchantId, ctx.merchant.id))).toHaveLength(before.length);
  });

  it("测试问答带未保存的卡：结果里有用到的卡；改已有卡时用卡的 ID", async () => {
    const r = await askKnowledge(ctx, { question: "摄像头接上电脑后软件识别不到", stage: "aftersale", card: card({ title: "写卡时测试" }) });
    expect(r.card).toMatchObject({ cardId: PROPOSAL_CARD_ID, title: "写卡时测试", step: 1, action: "continue" });
    const existing = await writeCard(card({ title: "已有卡" }));
    const r2 = await askKnowledge(ctx, { question: "摄像头接上电脑后软件识别不到", stage: "aftersale", card: card({ title: "已有卡（改）" }), cardId: existing.id });
    expect(r2.card).toMatchObject({ cardId: existing.id, title: "已有卡（改）" });
  });

  it("判分（SAG2）：经验卡两路扩大候选后按 Jev 概率取前 3 张、同分保留原顺序；被挤出的正在用的卡仍带上，拟发布卡仍排第一；只发本商户本站点可用的卡，联系方式与订单号换成占位", async () => {
    const { merchantId, productId, rel, excludedIds } = await seedJudgeCards();
    const base = { merchantId, market: "MY", stage: "aftersale", productIds: [productId], vectors: judgeVectors };
    // 不判分：两路前 3 张交替去重，就是最近的 3 张
    const plain = await retrieveCards(base);
    expect(plain.candidates.map((x) => x.cardId)).toEqual(rel.slice(0, 3).map((r) => r.id));

    const sent: JevSent[] = [];
    const ranked = await retrieveCards({ ...base, rank: rankWith(fakeJev(sent)) });
    // 扩大候选：两路各 7 张，由近到远、都在阈值内；隔离的卡一张都不在
    const wide = ranked.hits.filter((h) => h.route === "rewritten");
    expect(wide.map((h) => h.cardId)).toEqual(rel.map((r) => r.id));
    expect(wide.every((h, i) => h.distance < CARD_MAX_DISTANCE && (i === 0 || h.distance > wide[i - 1].distance))).toBe(true);
    expect(ranked.hits).toHaveLength(14);
    expect(ranked.hits.filter((h) => excludedIds.includes(h.cardId))).toEqual([]);
    // 取 3 张：5、6 同分按候选顺序，再到 4，都是不判分时选不到的卡；编号 K1–K3，距离同命中明细
    expect(ranked.candidates.map((x) => [x.key, x.cardId, x.active])).toEqual([
      ["K1", rel[5].id, false],
      ["K2", rel[6].id, false],
      ["K3", rel[4].id, false],
    ]);
    expect(ranked.candidates.map((x) => x.distance)).toEqual([wide[5].distance, wide[6].distance, wide[4].distance]);
    expect(ranked.activeStep).toBeNull();
    // 引用：出稿载荷里的卡编号与模型用卡都对到入选的卡
    const payload: CardsPayload = await cardsPayload(ranked, merchantId);
    expect(payload.cards?.map((x) => [x.id, x.title])).toEqual([
      ["K1", rel[5].title],
      ["K2", rel[6].title],
      ["K3", rel[4].title],
    ]);
    expect(cardUsed(ranked, { key: "K2", step: 1, reason: "", action: "continue", ticketSummary: null })).toMatchObject({ cardId: rel[6].id, title: rel[6].title });

    // 请求：只判卡一类、一次；地址与鉴权对、请求体不带 key；候选只有本商户本站点可用的 7 张，顺序同扩大候选
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ url: JEV_URL, auth: "Bearer test-jev-key" });
    const req = JSON.parse(sent[0].body) as { state: { question: string }; questions: Record<string, { instructions: string }> };
    expect(Object.entries(req.questions).map(([k, v]) => [k, /判分卡(\d)/.exec(v.instructions)?.[1]])).toEqual(rel.map((_, i) => [`c${i}`, String(i)]));
    expect(sent[0].body).not.toContain("隔离卡");
    expect(sent[0].body).not.toContain("test-jev-key");
    // 去敏：问题与卡里的电话、邮箱、订单号只剩占位
    expect(req.state.question).toBe(`${JUDGE_Q}？我的电话 [号码]，邮箱 [邮箱]，订单 [号码]`);
    expect(req.questions.c3.instructions).toContain("判分卡3：客服电话 [号码]，邮箱 [邮箱]，订单号 [号码]");
    for (const raw of ["0123 456 789", "buyer@example.com", "SG24A7654321", "+60 12-345 6789", "help@lens.test", "SG24A1234567"]) expect(sent[0].body).not.toContain(raw);

    // 正在用的卡（判分卡 1）被判分挤出前 3，仍带上并标 active；拟发布的新卡排第一；判的还是同样 7 张
    const withActive = await retrieveCards({ ...base, rank: rankWith(fakeJev(sent)), active: { cardId: rel[1].id, step: 2 }, override: { content: card({ title: "拟发布：镜头起雾先擦干" }) } });
    expect(withActive.candidates.map((x) => [x.key, x.cardId, x.active, x.distance === null])).toEqual([
      ["K1", PROPOSAL_CARD_ID, false, true],
      ["K2", rel[1].id, true, true],
      ["K3", rel[5].id, false, false],
      ["K4", rel[6].id, false, false],
      ["K5", rel[4].id, false, false],
    ]);
    expect(withActive.activeStep).toBe(2);
    const activePayload: CardsPayload = await cardsPayload(withActive, merchantId);
    expect(activePayload.active_card).toEqual({ id: "K2", step: 2 });
    expect(sent).toHaveLength(2);
    expect(sent[1].body).toBe(sent[0].body);
  });

  it("判分（SAG2）：Jev 拒绝、返回不完整、超时、网络出错时，经验卡的命中明细、候选与正在用的步骤逐项同不判分", async () => {
    const { merchantId, productId, rel } = await seedJudgeCards();
    const input = { merchantId, market: "MY", stage: "aftersale", productIds: [productId], vectors: judgeVectors, active: { cardId: rel[5].id, step: 3 }, override: { content: card({ title: "拟发布：镜头起雾先擦干" }) } };
    // 比较时去掉耗时
    const view = (r: CardOutcome) => ({
      error: r.error,
      activeStep: r.activeStep,
      hits: r.hits.map(({ route, cardId, distance }) => ({ route, cardId, distance })),
      candidates: r.candidates.map(({ key, cardId, version, distance, active, content }) => ({ key, cardId, version, distance, active, content })),
    });
    const plain = await retrieveCards(input);
    // 不判分：拟发布卡、正在用的卡（第 6 近，不在前 3 里）、最近的 3 张；命中明细两路各 3 张
    expect(plain.candidates.map((x) => [x.key, x.cardId, x.active])).toEqual([
      ["K1", PROPOSAL_CARD_ID, false],
      ["K2", rel[5].id, true],
      ["K3", rel[0].id, false],
      ["K4", rel[1].id, false],
      ["K5", rel[2].id, false],
    ]);
    expect(plain.hits.map((h) => h.cardId)).toEqual([...rel.slice(0, 3), ...rel.slice(0, 3)].map((r) => r.id));
    expect(plain.activeStep).toBe(3);

    // 返回不完整：answers 缺最后一条 c<i>
    const incomplete = (async (_url: string | URL | Request, init?: RequestInit) => {
      const keys = Object.keys((JSON.parse(String(init?.body)) as { questions: object }).questions);
      const answers = Object.fromEntries(keys.slice(0, -1).map((k) => [k, { noul: 0.9 }]));
      return new Response(JSON.stringify({ answers }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    // 超时：只在请求被中止时失败（判分超时设为 100 ms）
    const hang = ((_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        const signal = init?.signal;
        if (signal) signal.addEventListener("abort", () => reject(signal.reason));
      })) as typeof fetch;
    const cases: Array<[string, typeof fetch]> = [
      ["拒绝", (async () => new Response(JSON.stringify({ error: "forbidden" }), { status: 403 })) as typeof fetch],
      ["返回不完整", incomplete],
      ["超时", hang],
      [
        "网络出错",
        (async () => {
          throw new TypeError("fetch failed");
        }) as typeof fetch,
      ],
    ];
    for (const [name, impl] of cases) {
      let calls = 0;
      const counted = ((url: string | URL | Request, init?: RequestInit) => {
        calls++;
        return impl(url, init);
      }) as typeof fetch;
      const r = await retrieveCards({ ...input, rank: rankWith(counted) });
      expect({ name, calls, ...view(r) }).toEqual({ name, calls: 1, ...view(plain) });
    }
  });

  it("判分（SAG2）：出稿检索开启判分时经验卡用判分结果；Jev 拒绝、网络出错或没开时同基础检索", async () => {
    const { merchantId, productId, rel } = await seedJudgeCards();
    const draft = () => retrieveForDraft({ merchantId, market: "MY", original: JUDGE_Q, conversation: [], orderFacts: [], stage: "aftersale", productIds: [productId] });
    // 比较卡的结果时去掉耗时
    const cardsView = (r: Awaited<ReturnType<typeof draft>>) => {
      const c = r?.cards;
      return c ? { error: c.error, activeStep: c.activeStep, hits: c.hits, candidates: c.candidates } : null;
    };
    const plain = await draft();
    expect(plain?.cards?.candidates.map((x) => x.cardId)).toEqual(rel.slice(0, 3).map((r) => r.id));
    expect(plain?.cards?.hits).toHaveLength(6);
    const sent: JevSent[] = [];
    jevCtl.fetch = fakeJev(sent);
    try {
      const ranked = await draft();
      expect(ranked?.cards?.candidates.map((x) => [x.key, x.cardId])).toEqual([
        ["K1", rel[5].id],
        ["K2", rel[6].id],
        ["K3", rel[4].id],
      ]);
      // 命中明细换成两路扩大候选，各 7 张
      expect(ranked?.cards?.hits).toHaveLength(14);
      // 这个商户没有资料与问答：只判卡一类、一次，7 张；判分问题是改写后的问法（替身返回原话）；不带隔离卡与 key
      expect(sent).toHaveLength(1);
      const req = JSON.parse(sent[0].body) as { state: { question: string }; questions: object };
      expect(Object.keys(req.questions)).toHaveLength(7);
      expect(req.state.question).toBe(JUDGE_Q);
      expect(sent[0].body).not.toContain("隔离卡");
      expect(sent[0].body).not.toContain("test-jev-key");

      // 经出稿检索的接线：拒绝、网络出错时卡的命中明细、候选逐项同没开判分，各只请求一次
      const failing: Array<typeof fetch> = [
        (async () => new Response(JSON.stringify({ error: "forbidden" }), { status: 403 })) as typeof fetch,
        (async () => {
          throw new TypeError("fetch failed");
        }) as typeof fetch,
      ];
      for (const impl of failing) {
        let calls = 0;
        jevCtl.fetch = ((url: string | URL | Request, init?: RequestInit) => {
          calls++;
          return impl(url, init);
        }) as typeof fetch;
        const got = cardsView(await draft());
        expect({ calls, got }).toEqual({ calls: 1, got: cardsView(plain) });
      }
    } finally {
      jevCtl.fetch = null;
    }
  });
});
