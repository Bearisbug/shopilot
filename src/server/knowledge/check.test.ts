// 知识库检查页（REQ-KB-020 至 REQ-KB-023，RULE-KB-013 至 RULE-KB-015）：三档写权限（含已有写接口）、合并与下架与撤销不丢内容、并发不互相覆盖、
// 提交修改的通过与退回、每周比对重跑不重复问模型、AI 补外语版、另存一份只给本国用、保存前查重。档位用 mock 指定，和真实的 access.ts 无关。
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { zCardContent, type CardContent } from "@/contracts/cards";
import { kbReviewBody, type KbChange } from "@/contracts/kb-check";
import type { QaBody, QaVariant } from "@/contracts/knowledge";
import { can, permissionsFor, type Role } from "@/lib/permissions";
import type { MemberContext } from "@/server/auth/context";
import type { KbLevel } from "./access";

const { enqueue, levels, ai } = vi.hoisted(() => ({
  enqueue: vi.fn<(...args: unknown[]) => Promise<string | null>>(async () => "job"),
  levels: new Map<string, string>(),
  ai: { calls: [] as string[], fail: 0 },
}));
vi.mock("@/server/jobs/boss", () => ({ enqueue }));
vi.mock("./access", () => ({ kbLevel: (ctx: MemberContext) => (levels.get(ctx.membership.id) ?? "suggest") as KbLevel }));
vi.mock("@/server/ai/client", async (original) => {
  const real = await original<typeof import("@/server/ai/client")>();
  return {
    ...real,
    chat: async (...args: Parameters<typeof real.chat>) => {
      ai.calls.push(args[0]);
      if (args[0] === "kb_pair" && ai.fail > 0) {
        ai.fail -= 1;
        throw new real.AiError("timeout", "超时");
      }
      return real.chat(...args);
    },
  };
});

describe.skipIf(!process.env.DATABASE_URL)("知识库检查（需要数据库）", async () => {
  process.env.KNOWLEDGE_MODE = "stub";
  process.env.AI_MODE = "stub";
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const { Problem } = await import("@/server/http/problem");
  const qaSvc = await import("./qa");
  const cards = await import("./cards");
  const docs = await import("./documents");
  const cats = await import("./categories");
  const extract = await import("./qa-extract");
  const variants = await import("./qa-variants");
  const ch = await import("./changes");
  const dup = await import("./duplicates");
  const drafts = await import("./variant-drafts");
  const chk = await import("./check");
  const { knowledgeBadge } = await import("./badge");
  const { retrieveCards } = await import("./card-retrieve");
  const { searchPublished } = await import("@/server/agent/tools/knowledge");
  type Merchant = typeof schema.merchant.$inferSelect;
  const { knowledgeQa: Q, experienceCard: C, knowledgePair: P, knowledgeVariantJob: J, knowledgeChange: S } = schema;

  const userIds: string[] = [];
  const merchantIds: string[] = [];
  let shared: MemberContext;
  let my: MemberContext;
  let th: MemberContext;
  let staff: MemberContext;
  let product = "";
  let product2 = "";

  function ctxFor(merchant: Merchant, membershipId: string, userId: string, role: Role, shopIds: string[] | null): MemberContext {
    return {
      requestId: "req_test", ip: "127.0.0.1", userAgent: null,
      user: { id: userId, name: `测试${userId.slice(-4)}`, email: `${userId}@test.invalid`, twoFactorEnabled: false },
      session: { id: "s", createdAt: new Date() },
      merchant, membership: { id: membershipId, role, status: "active" }, isOwner: false, shopIds, twoFactorRequired: false,
      actor: { kind: "member", merchantId: merchant.id, membershipId, userId, name: "测试", requestId: "req_test" },
      can: (p) => can(role, false, p), permissions: permissionsFor(role, false),
    };
  }
  const user = async () => {
    const id = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id, name: `测试${id.slice(-4)}`, email: `${id}@test.invalid` });
    userIds.push(id);
    return id;
  };
  const problem = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      if (e instanceof Problem) return e;
      throw e;
    }
    throw new Error("没有抛出 Problem");
  };
  const body = (over: Partial<QaBody>): QaBody => ({ questions: ["问"], answer: "答", answerVariants: [], productIds: [], stage: "any", markets: ["ALL"], tags: [], ...over });
  const addQa = async (over: Partial<QaBody>) => (await qaSvc.createQa(shared, body(over))).qa.id;
  const content = (over: Record<string, unknown>): CardContent => zCardContent.parse({ title: "卡", stage: "any", markets: ["ALL"], conditions: ["条件"], conditionMode: "any", steps: [{ text: "步骤" }], ...over });
  const addCard = async (over: Record<string, unknown>) => (await cards.createCard(shared, content(over))).card.id;
  const qaRow = async (id: string) => (await db().select().from(Q).where(eq(Q.id, id)))[0];
  const cardRow = async (id: string) => (await db().select().from(C).where(eq(C.id, id)))[0];
  const versions = async (...ids: string[]) => Object.fromEntries([...(await db().select({ id: Q.id, v: Q.version }).from(Q).where(inArray(Q.id, ids))), ...(await db().select({ id: C.id, v: C.version }).from(C).where(inArray(C.id, ids)))].map((x) => [x.id, x.v]));
  const act = async (ctx: MemberContext, change: KbChange, ...ids: string[]) => (await ch.applyChange(ctx, { change, versions: await versions(...ids) })).op;
  /** 参与还原对比的字段 */
  const qaKept = async (id: string) => {
    const { questions, answer, answerVariants, productIds, stage, markets, tags, status } = await qaRow(id);
    return { questions, answer, answerVariants, productIds, stage, markets, tags, status };
  };

  const addConversation = async (shopId: string) => {
    const [conv] = await db().insert(schema.conversation).values({ merchantId: shared.merchant.id, shopId, platform: "tiktok", externalConversationId: `c-${randomUUID()}`, buyerExternalId: `b-${randomUUID()}`, buyerName: "b", handlingState: "human" }).returning();
    const [seg] = await db().insert(schema.segment).values({ merchantId: shared.merchant.id, conversationId: conv.id, stage: "aftersale", startedAt: new Date() }).returning();
    return { conversationId: conv.id, segmentId: seg.id };
  };

  beforeAll(async () => {
    const owner = await user();
    const m = await db().transaction((tx) => provisionMerchant(tx, { name: "检查页测试", timezone: "Asia/Kuala_Lumpur", ownerUserId: owner }));
    merchantIds.push(m.merchant.id);
    shared = ctxFor(m.merchant, m.membership.id, owner, "admin", null);
    const [app] = await db().insert(schema.platformApp).values({ merchantId: m.merchant.id, platform: "tiktok", appKey: `app-${randomUUID()}`, secretEnc: encrypt("s"), region: "sg", status: "verified" }).returning();
    const shop = async (market: string) =>
      (await db().insert(schema.shop).values({ merchantId: m.merchant.id, platformAppId: app.id, platform: "tiktok", externalShopId: `s-${randomUUID()}`, shopCipher: "c", name: market, market, status: "connected", accessTokenEnc: encrypt("t"), refreshTokenEnc: encrypt("r"), accessExpiresAt: new Date(Date.now() + 86_400_000), capabilities: { chat: true, orders: true, piiMasked: false, productScope: true, cards: [], coupons: false, endSession: false, maxTextLength: 500 } }).returning())[0].id;
    const [sMy, sTh] = [await shop("MY"), await shop("TH")];
    const member = async (role: Role, shopIds: string[], level: KbLevel) => {
      const u = await user();
      const [row] = await db().insert(schema.membership).values({ merchantId: m.merchant.id, userId: u, role }).returning();
      levels.set(row.id, level);
      return ctxFor(m.merchant, row.id, u, role, shopIds);
    };
    levels.set(shared.membership.id, "shared");
    my = await member("lead", [sMy], "local");
    th = await member("lead", [sTh], "local");
    staff = await member("agent", [sMy], "suggest");
    product = (await db().insert(schema.product).values({ merchantId: m.merchant.id, code: "TN2", name: "OBSBOT Tiny 2" }).returning())[0].id;
    product2 = (await db().insert(schema.product).values({ merchantId: m.merchant.id, code: "TL2", name: "OBSBOT Tail 2" }).returning())[0].id;
  });

  afterEach(async () => {
    ai.calls = [];
    ai.fail = 0;
    enqueue.mockClear();
    chk.clearHits();
    const mid = shared.merchant.id;
    for (const t of [P, S, schema.knowledgeScan, schema.knowledgeOp, C, Q]) await db().delete(t).where(eq(t.merchantId, mid));
  });
  afterAll(async () => {
    if (merchantIds.length) await db().delete(schema.merchant).where(inArray(schema.merchant.id, merchantIds));
    if (userIds.length) await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    await pool().end();
  });

  describe("档位写权限（RULE-KB-013）", () => {
    it("只能提建议的人：问答、经验卡、资料、分类的写接口全部 403，内容不变", async () => {
      const id = await addQa({ markets: ["MY"] });
      const card = await addCard({ markets: ["MY"] });
      const [file] = await db().insert(schema.file).values({ merchantId: shared.merchant.id, kind: "knowledge_source", mime: "text/plain", size: 1, path: `test/${randomUUID()}` }).returning();
      const [{ id: doc }] = await db().insert(schema.knowledgeDocument).values({ merchantId: shared.merchant.id, name: "资料", categoryId: await cats.builtinCategoryId(shared.merchant.id), fileId: file.id, markets: ["MY"], mime: "text/plain", size: 1, sha256: randomUUID(), status: "ready" }).returning();
      const calls: Array<[string, () => Promise<unknown>]> = [
        ["建问答", () => qaSvc.createQa(staff, body({ markets: ["MY"] }))],
        ["改问答", () => qaSvc.updateQa(staff, id, { version: 1, answer: "改" })],
        ["下架问答", () => qaSvc.archiveQa(staff, id, 1)],
        ["删问答", () => qaSvc.deleteQa(staff, id)],
        ["建卡", () => cards.createCard(staff, content({ markets: ["MY"] }))],
        ["改卡", () => cards.updateCard(staff, card, { version: 1, card: content({ title: "改", markets: ["MY"] }) } as never)],
        ["下架卡", () => cards.archiveCard(staff, card, 1)],
        ["删卡", () => cards.deleteCard(staff, card)],
        ["改资料", () => docs.updateDocument(staff, doc, { name: "改" } as never)],
        ["重新处理资料", () => docs.reparseDocument(staff, doc)],
        ["删资料", () => docs.deleteDocument(staff, doc)],
        ["抽问答", () => extract.startQaExtract(staff, doc)],
        ["建分类", () => cats.createCategory(staff, "新分类")],
        ["合并等直接改", () => ch.applyChange(staff, { change: { t: "archive", kind: "qa", id }, versions: { [id]: 1 } })],
        ["另存", () => ch.forkCard(staff, card, { version: 1, markets: ["MY"] })],
        ["检查页数据", () => chk.coverage(staff, { limit: 20 })],
        ["重复列表", () => dup.listDuplicates(staff)],
        ["重新比对", () => dup.requestScan(staff)],
        ["AI 补一版", () => drafts.requestDrafts(staff, { lang: "ms", ids: [id] })],
      ];
      for (const [name, p] of calls) expect((await problem(p())).status, name).toBe(403);
      expect((await qaRow(id)).version).toBe(1);
      expect((await cardRow(card)).version).toBe(1);
      expect(await db().$count(schema.knowledgeDocument, eq(schema.knowledgeDocument.id, doc))).toBe(1);
      await db().delete(schema.knowledgeDocument).where(eq(schema.knowledgeDocument.id, doc));
    });

    it("管本国内容的人：本国的能改；共用的、别国的、改成共用的都拒绝", async () => {
      const mine = await addQa({ markets: ["MY"] });
      const all = await addQa({ markets: ["ALL"] });
      const both = await addQa({ markets: ["MY", "TH"] });
      expect((await qaSvc.updateQa(my, mine, { version: 1, answer: "本国改" })).qa.answer).toBe("本国改");
      for (const id of [all, both]) expect((await problem(qaSvc.updateQa(my, id, { version: 1, answer: "改" }))).code).toBe("kb_shared_content");
      expect((await problem(qaSvc.updateQa(my, mine, { version: 2, markets: ["ALL"] }))).code).toBe("kb_shared_content");
      expect((await problem(qaSvc.createQa(my, body({ markets: ["TH"] })))).status).toBe(403);
      const card = await addCard({ markets: ["ALL"] });
      expect((await problem(cards.updateCard(my, card, { version: 1, card: content({ markets: ["MY"] }) } as never))).status).toBe(403);
      expect((await problem(ch.applyChange(my, { change: { t: "archive", kind: "card", id: card }, versions: { [card]: 1 } }))).status).toBe(403);
      expect((await cardRow(card)).status).toBe("published");
      expect((await problem(cats.createCategory(my, "新分类"))).status).toBe(403);
    });
  });

  describe("合并、下架、撤销不丢内容（RULE-KB-015）", () => {
    it("合并问答：问法并起来、回复用保留的、只有另一条有的语言先待审；关联的经验卡和快捷回复改挂；撤销后全部还原", async () => {
      const a = await addQa({ questions: ["Tiny 2 保修多久", "保修期"], answer: "保修 12 个月。", answerVariants: [{ lang: "en", text: "12 months.", questions: ["warranty?"] }], productIds: [product], tags: ["保修"], markets: ["MY"] });
      const b = await addQa({ questions: ["保修期？", "坏了能修吗"], answer: "保修一年。", answerVariants: [{ lang: "en", text: "One year.", questions: ["how long is warranty"] }, { lang: "th", text: "หนึ่งปี", questions: ["ประกัน"] }], productIds: [product2], tags: ["售后"], markets: ["TH"] });
      const card = await addCard({ steps: [{ text: "说明保修", qaIds: [b, a] }, { text: "登记", qaIds: [b] }] });
      const [quick] = await db().insert(schema.quickReply).values({ merchantId: shared.merchant.id, title: "保修", stage: "any", text: "", source: "qa", sourceQaId: b } as never).returning();
      const before = [await qaKept(a), await qaKept(b)];
      const op = await act(shared, { t: "merge", kind: "qa", a, b, keep: "a" }, a, b);

      const m = await qaRow(a);
      expect(m.questions).toEqual(["Tiny 2 保修多久", "保修期", "坏了能修吗"]);
      expect(m.answer).toBe("保修 12 个月。");
      expect(m.productIds.sort()).toEqual([product, product2].sort());
      expect(m.markets).toEqual(["MY", "TH"]);
      expect(m.tags).toEqual(["保修", "售后"]);
      expect(m.answerVariants.find((v) => v.lang === "en")).toMatchObject({ text: "12 months.", questions: ["warranty?", "how long is warranty"] });
      expect(m.answerVariants.find((v) => v.lang === "th")).toMatchObject({ text: "หนึ่งปี", questions: ["ประกัน"], status: "review", from: "merge" });
      expect((await qaRow(b)).status).toBe("archived");
      expect((await cardRow(card)).steps.map((s) => s.qaIds)).toEqual([[a], [a]]);
      expect((await db().select().from(schema.quickReply).where(eq(schema.quickReply.id, quick.id)))[0].sourceQaId).toBe(a);

      // 补回译不动版本号，仍能撤销
      const v = m.version;
      await drafts.draftVariantJob({ qaId: a, lang: "th" });
      expect((await qaRow(a)).version).toBe(v);
      await ch.undoOp(shared, op.id);
      expect([await qaKept(a), await qaKept(b)]).toEqual(before);
      expect((await cardRow(card)).steps.map((s) => s.qaIds)).toEqual([[b, a], [b]]);
      expect((await db().select().from(schema.quickReply).where(eq(schema.quickReply.id, quick.id)))[0].sourceQaId).toBe(b);
      expect((await problem(ch.undoOp(shared, op.id))).code).toBe("already_undone");
    });

    it("管本国内容的人通过本国语言的一版；不再负责这个国家后不能撤销，待办数只算自己能审的语言", async () => {
      const id = await addQa({ questions: ["怎么退货"], answer: "联系我们" });
      const waiting: QaVariant = { lang: "th", text: "ติดต่อเรา", by: staff.membership.id, byName: "x", at: new Date().toISOString(), status: "review", seen: false, diffs: [], back: null, note: null, returnReason: null };
      await db().update(Q).set({ answerVariants: [waiting] }).where(eq(Q.id, id));
      expect([await knowledgeBadge(th), await knowledgeBadge(my)]).toEqual([1, 0]);
      await variants.reviewQaVariant(th, id, "th", { action: "approve" });
      const [op] = await db().select().from(schema.knowledgeOp).where(eq(schema.knowledgeOp.memberId, th.membership.id));
      const moved = { ...th, shopIds: my.shopIds };
      expect((await problem(ch.undoOp(moved, op.id))).status).toBe(403);
      expect((await qaRow(id)).answerVariants[0].status).toBe("live");
      await ch.undoOp(th, op.id);
      expect((await qaRow(id)).answerVariants[0].status).toBe("review");
    });

    it("合并经验卡：条件并成「满足任一」，步骤用保留的；撤销还原", async () => {
      const a = await addCard({ title: "买家催发货", conditions: ["已付款", "超过 2 天没发"], conditionMode: "all", steps: [{ text: "查订单" }], markets: ["MY"] });
      const b = await addCard({ title: "催发货", conditions: ["买家问什么时候发货"], steps: [{ text: "安抚" }], markets: ["TH"] });
      const op = await act(shared, { t: "merge", kind: "card", a, b, keep: "a" }, a, b);
      const m = await cardRow(a);
      expect(m.conditions).toEqual(["已付款；并且超过 2 天没发", "买家问什么时候发货"]);
      expect(m.conditionMode).toBe("any");
      expect(m.steps.map((s) => s.text)).toEqual(["查订单"]);
      expect(m.markets).toEqual(["MY", "TH"]);
      expect((await cardRow(b)).status).toBe("archived");
      await ch.undoOp(shared, op.id);
      expect(await cardRow(a)).toMatchObject({ conditions: ["已付款", "超过 2 天没发"], conditionMode: "all", markets: ["MY"], status: "published" });
      expect((await cardRow(b)).status).toBe("published");
    });

    it("下架可恢复；之后又被改过的不能撤销，不盖掉后来的改动", async () => {
      const a = await addQa({ questions: ["下架我"] });
      const op = await act(shared, { t: "archive", kind: "qa", id: a }, a);
      expect((await qaRow(a)).status).toBe("archived");
      await ch.undoOp(shared, op.id);
      expect((await qaRow(a)).status).toBe("published");

      const [x, y] = [await addQa({ questions: ["甲"], answer: "甲答" }), await addQa({ questions: ["乙"], answer: "乙答" })];
      const merged = await act(shared, { t: "merge", kind: "qa", a: x, b: y, keep: "a" }, x, y);
      await qaSvc.updateQa(shared, x, { version: (await qaRow(x)).version, answer: "后来改的" });
      expect((await problem(ch.undoOp(shared, merged.id))).code).toBe("undo_blocked");
      expect((await qaRow(x)).answer).toBe("后来改的");
      expect((await qaRow(y)).status).toBe("archived");
    });

    it("合并后放不下时不动任何一条", async () => {
      const a = await addQa({ questions: Array.from({ length: 15 }, (_, i) => `甲问法${i}`) });
      const b = await addQa({ questions: Array.from({ length: 15 }, (_, i) => `乙问法${i}`) });
      expect((await problem(act(shared, { t: "merge", kind: "qa", a, b, keep: "a" }, a, b))).status).toBe(422);
      expect([(await qaRow(a)).version, (await qaRow(b)).status]).toEqual([1, "published"]);
    });
  });

  describe("并发", () => {
    it("两个人同时合并同一对，只成功一次；看到的版本旧了 409", async () => {
      const [a, b] = [await addQa({ questions: ["甲"] }), await addQa({ questions: ["乙"] })];
      const seen = await versions(a, b);
      const run = (keep: "a" | "b") => ch.applyChange(shared, { change: { t: "merge", kind: "qa", a, b, keep }, versions: seen });
      const res = await Promise.allSettled([run("a"), run("b"), run("a")]);
      expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(await db().$count(schema.knowledgeOp, eq(schema.knowledgeOp.merchantId, shared.merchant.id))).toBe(1);
      const rows = [await qaRow(a), await qaRow(b)];
      expect(rows.filter((r) => r.status === "published")).toHaveLength(1);

      const c = await addQa({ questions: ["丙"] });
      const old = await versions(c);
      await qaSvc.updateQa(shared, c, { version: 1, answer: "别人先改了" });
      expect((await problem(ch.applyChange(shared, { change: { t: "archive", kind: "qa", id: c }, versions: old }))).code).toBe("version_conflict");
      expect(await qaRow(c)).toMatchObject({ status: "published", answer: "别人先改了" });
    });

    it("同时撤销两次只还原一次", async () => {
      const a = await addQa({});
      const op = await act(shared, { t: "archive", kind: "qa", id: a }, a);
      const res = await Promise.allSettled([ch.undoOp(shared, op.id), ch.undoOp(shared, op.id)]);
      expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect((await qaRow(a)).version).toBe(3);
    });
  });

  describe("提交修改（REQ-KB-022）", () => {
    it("员工只能补一句；通过后生效、提交人收到通知；重复提交与自己审都拒绝", async () => {
      const id = await addQa({ answer: "第一句。" });
      expect((await problem(ch.submitChange(staff, { change: { t: "archive", kind: "qa", id }, versions: { [id]: 1 } }))).status).toBe(403);
      const change: KbChange = { t: "append", id, text: "第二句。" };
      const { id: sid } = await ch.submitChange(staff, { change, versions: { [id]: 1 }, note: "买家常问" });
      expect((await problem(ch.submitChange(staff, { change, versions: { [id]: 1 } }))).code).toBe("already_submitted");
      expect((await qaRow(id)).answer).toBe("第一句。");
      const [v] = (await ch.listChanges(shared, "review")).items;
      expect(v).toMatchObject({ id: sid, note: "买家常问", stale: false, canReview: true, lines: [{ label: "回复", before: "第一句。", after: "第一句。\n第二句。" }] });
      expect(await ch.waitingChanges(shared)).toBe(1);
      expect((await problem(ch.reviewChange(my, sid, { action: "pass", version: 1, versions: v.versions }))).status).toBe(403);
      const { change: done } = await ch.reviewChange(shared, sid, { action: "pass", version: 1, versions: v.versions });
      expect(done.status).toBe("passed");
      expect((await qaRow(id)).answer).toBe("第一句。\n第二句。");
      const notes = await db().select().from(schema.notification).where(eq(schema.notification.membershipId, staff.membership.id));
      expect(notes.some((n) => n.link === `/knowledge?mine=${sid}`)).toBe(true);
    });

    it("提交后原内容又变了：要重新确认，通过时只写提交人改的那几项", async () => {
      const id = await addQa({ questions: ["原问法"], answer: "原回复", tags: ["旧"] });
      const { id: sid } = await ch.submitChange(my, { change: { t: "qa_edit", id, qa: body({ questions: ["原问法"], answer: "提交的回复", tags: ["旧"] }) }, versions: { [id]: 1 } });
      await qaSvc.updateQa(shared, id, { version: 1, questions: ["原问法", "后来加的"] });
      const [v] = (await ch.listChanges(shared, "review")).items;
      expect(v.stale).toBe(true);
      expect((await problem(ch.reviewChange(shared, sid, { action: "pass", version: 1, versions: v.versions }))).code).toBe("content_changed");
      // 确认之后、通过之前又变了：按看到的版本拒绝
      await qaSvc.updateQa(shared, id, { version: 2, tags: ["新"] });
      expect((await problem(ch.reviewChange(shared, sid, { action: "pass", version: 1, versions: v.versions, confirmed: true }))).code).toBe("version_conflict");
      const [w] = (await ch.listChanges(shared, "review")).items;
      const { op } = await ch.reviewChange(shared, sid, { action: "pass", version: 1, versions: w.versions, confirmed: true });
      expect(await qaRow(id)).toMatchObject({ questions: ["原问法", "后来加的"], answer: "提交的回复", tags: ["新"] });
      await ch.undoOp(shared, op!.id);
      expect((await qaRow(id)).answer).toBe("原回复");
      expect((await db().select().from(S).where(eq(S.id, sid)))[0].status).toBe("open");
    });

    it("退回必须写原因，提交人看得到；撤回只有本人能用；原内容下架后不能通过", async () => {
      expect(kbReviewBody.safeParse({ action: "return", version: 1 }).success).toBe(false);
      expect(kbReviewBody.safeParse({ action: "return", version: 1, reason: "  " }).success).toBe(false);
      const id = await addCard({ title: "共用卡" });
      const submit = (title: string) => ch.submitChange(my, { change: { t: "card_edit", id, card: content({ title }) }, versions: { [id]: 1 } });
      const one = await submit("改一");
      await ch.reviewChange(shared, one.id, { action: "return", version: 1, reason: "和现在的流程不一致" });
      expect((await ch.listChanges(my, "mine")).items.find((x) => x.id === one.id)).toMatchObject({ status: "returned", reason: "和现在的流程不一致" });
      const two = await submit("改二");
      expect((await problem(ch.reviewChange(shared, two.id, { action: "withdraw", version: 1 }))).status).toBe(403);
      await ch.reviewChange(my, two.id, { action: "withdraw", version: 1 });
      const three = await submit("改三");
      await act(shared, { t: "archive", kind: "card", id }, id);
      const v = (await ch.listChanges(shared, "review")).items.find((x) => x.id === three.id)!;
      expect(v.gone).toContain("已下架");
      expect((await problem(ch.reviewChange(shared, three.id, { action: "pass", version: 1, versions: v.versions }))).code).toBe("content_gone");
    });
  });

  describe("重复内容（REQ-KB-021）", () => {
    const same = async () => [await addQa({ questions: ["Tiny 2 摄像头保修期是多久"], answer: "保修 12 个月，从签收日算起。" }), await addQa({ questions: ["Tiny 2 摄像头保修期是多久呢"], answer: "保修 12 个月，从签收日算起，凭订单号。" })];
    const pairs = () => db().select().from(P).where(eq(P.merchantId, shared.merchant.id));

    it("找出相近的并给建议；内容没变不再问模型；标「不是重复」后不再列，内容改了才重新比", async () => {
      const [a, b] = await same();
      await addQa({ questions: ["能不能开发票"], answer: "可以。" });
      expect(await dup.scanMerchant(shared.merchant.id)).toMatchObject({ candidates: 1, advised: 1, reused: 0 });
      expect(ai.calls).toEqual(["kb_pair"]);
      expect((await dup.listDuplicates(shared)).items[0]).toMatchObject({ adviceState: "ready", advice: { do: "merge" }, direct: true });
      expect((await dup.listDuplicates(my)).items[0].direct).toBe(false);
      expect(await dup.scanMerchant(shared.merchant.id)).toMatchObject({ advised: 0, reused: 1 });
      expect(ai.calls).toHaveLength(1);

      const op = await act(shared, { t: "distinct", kind: "qa", a: b, b: a }, a, b);
      expect((await dup.listDuplicates(shared)).items).toEqual([]);
      await dup.scanMerchant(shared.merchant.id);
      expect((await dup.listDuplicates(shared)).items).toEqual([]);
      await ch.undoOp(shared, op.id);
      expect((await dup.listDuplicates(shared)).items).toHaveLength(1);
      await act(shared, { t: "distinct", kind: "qa", a, b }, a, b);
      expect(ai.calls).toHaveLength(1);

      await qaSvc.updateQa(shared, a, { version: 1, answer: "保修 24 个月。" });
      await dup.scanMerchant(shared.merchant.id);
      expect(ai.calls).toHaveLength(2);
      expect((await dup.listDuplicates(shared)).items).toHaveLength(1);
      // 比对之后又改：旧建议不给
      await qaSvc.updateQa(shared, a, { version: 2, answer: "保修 36 个月。" });
      expect((await dup.listDuplicates(shared)).items[0]).toMatchObject({ advice: null, adviceState: "changed" });
      // 不相像了就去掉
      await qaSvc.updateQa(shared, a, { version: 3, questions: ["快递到哪了"] });
      await dup.scanMerchant(shared.merchant.id);
      expect(await pairs()).toHaveLength(0);
    });

    it("一半失败：抛错重试，只问还没建议的；同时跑两个任务每对也只问一次", async () => {
      for (const t of ["保修期是多久", "怎么连接蓝牙麦克风", "可以货到付款吗请问"]) {
        await addQa({ questions: [`Tiny 2 ${t}`], answer: t });
        await addQa({ questions: [`Tiny 2 ${t}呢`], answer: t });
      }
      ai.fail = 1;
      await expect(dup.scanMerchant(shared.merchant.id)).rejects.toThrow("1 对没给出建议");
      expect((await dup.listDuplicates(shared)).scan?.status).toBe("failed");
      expect(ai.calls).toHaveLength(3);
      expect(await dup.scanMerchant(shared.merchant.id)).toMatchObject({ advised: 1, reused: 2, failed: 0 });
      expect(ai.calls).toHaveLength(4);
      await db().update(P).set({ advice: null }).where(eq(P.merchantId, shared.merchant.id));
      ai.calls = [];
      await Promise.all([dup.scanMerchant(shared.merchant.id), dup.scanMerchant(shared.merchant.id)]);
      expect(ai.calls).toHaveLength(3);
    });

    it("只在不同国家用的、原卡与另存的不算重复；型号不同不建议合并", async () => {
      await addQa({ questions: ["发什么快递呢请问"], markets: ["MY"] });
      await addQa({ questions: ["发什么快递呢请问"], markets: ["TH"] });
      const card = await addCard({ title: "买家催发货怎么处理" });
      await ch.forkCard(my, card, { version: 1, markets: ["MY"] });
      expect((await dup.scanMerchant(shared.merchant.id)).candidates).toBe(0);
      const { parseAdvice, ruleAdvice } = await import("./dup-advice");
      const facts = { models: [["Tiny 2"], ["Tail 2"]] as [string[], string[]], numbers: [[], []] as [string[], string[]], buttons: null, far: false };
      expect(parseAdvice('{"do":"merge","keep":"a","why":"一样"}', facts, "a")).toMatchObject({ do: "check" });
      const s = { questions: [], name: "", answer: "", conditions: [], steps: [], products: [], stage: "any", markets: ["ALL"], hits: 0 };
      expect(ruleAdvice(s, s, facts).do).toBe("distinct");
      expect(() => parseAdvice('{"do":"删掉"}', facts, "a")).toThrow();
    });

    it("手动比对：正在跑时 409；管本国内容的人标「不是重复」要走提交", async () => {
      const [a, b] = await same();
      await dup.scanMerchant(shared.merchant.id);
      const v = await versions(a, b);
      expect((await problem(ch.applyChange(my, { change: { t: "distinct", kind: "qa", a, b }, versions: v }))).status).toBe(403);
      const { id } = await ch.submitChange(my, { change: { t: "distinct", kind: "qa", a, b }, versions: v });
      await ch.reviewChange(shared, id, { action: "pass", version: 1, versions: v });
      expect((await dup.listDuplicates(shared)).items).toEqual([]);
      await dup.requestScan(my);
      expect(enqueue).toHaveBeenCalledWith("knowledge.dup_scan", expect.objectContaining({ trigger: "manual" }), { singletonKey: shared.merchant.id });
      await db().insert(schema.knowledgeScan).values({ merchantId: shared.merchant.id, trigger: "weekly" });
      expect((await problem(dup.requestScan(my))).code).toBe("scan_running");
    });

    it("保存前查重：列已发布和待审核的，也列还没发布的新卡；别国的不列", async () => {
      const a = await addQa({ questions: ["Tiny 2 摄像头保修期是多久"] });
      await addQa({ questions: ["Tiny 2 摄像头保修期是多久啊"], markets: ["TH"] });
      const r = await dup.similarTo(my, { kind: "qa", questions: ["Tiny 2 摄像头保修期多久"] });
      expect(r).toMatchObject({ checked: true, items: [{ id: a, status: "published" }] });
      const [shop] = await db().select().from(schema.shop).where(and(eq(schema.shop.merchantId, shared.merchant.id), eq(schema.shop.market, "MY")));
      const [task] = await db().insert(schema.learningTask).values({ merchantId: shared.merchant.id, shopId: shop.id, ...(await addConversation(shop.id)), productStatus: "none", status: "pending_review", source: "manual", messages: [], stage: "any", proposal: content({ title: "买家催发货怎么处理", conditions: ["买家问什么时候发货"] }) } as never).returning();
      const c = await dup.similarTo(my, { kind: "card", title: "买家催发货怎么处理", conditions: ["买家问什么时候发货"] });
      expect(c.items).toMatchObject([{ id: task.id, status: "learning" }]);
      expect((await dup.similarTo(th, { kind: "card", title: "买家催发货怎么处理", conditions: ["买家问什么时候发货"] })).items).toEqual([]);
      await db().delete(schema.learningTask).where(eq(schema.learningTask.id, task.id));
    });
  });

  describe("语种覆盖与 AI 补外语版（REQ-KB-020）", () => {
    it("按被用次数排；只列本人站点的语言；生成后待人看，看过才生效；连点不重复生成", async () => {
      const [cold, hot] = [await addQa({ questions: ["冷门"], answer: "冷门回复" }), await addQa({ questions: ["热门"], answer: "热门回复" })];
      await addQa({ questions: ["只给泰国"], markets: ["TH"] });
      const [shop] = await db().select().from(schema.shop).where(and(eq(schema.shop.merchantId, shared.merchant.id), eq(schema.shop.market, "MY")));
      const conv = await addConversation(shop.id);
      await db().insert(schema.draft).values({ merchantId: shared.merchant.id, ...conv, mode: "assist", status: "sent", confidence: 0.9, model: "stub", latencyMs: 1, text: "好", retrieval: { qa: { merged: [{ qaId: hot }] } } } as never);
      const c = await chk.coverage(my, { limit: 20 });
      expect(c.langs.map((l) => l.lang)).toEqual(["ms"]);
      expect(c.langs[0]).toMatchObject({ total: 2, live: 0, missing: 2 });
      expect(c.items.map((x) => x.id).sort()).toEqual([cold, hot].sort());
      expect(c.items[0]).toMatchObject({ id: hot, hits: 1 });
      expect((await problem(drafts.requestDrafts(my, { lang: "th", ids: [hot] }))).status).toBe(422);

      expect(await drafts.requestDrafts(my, { lang: "ms", ids: [hot, cold] })).toMatchObject({ queued: 2, skipped: 0 });
      expect(await drafts.requestDrafts(my, { lang: "ms", ids: [hot, cold] })).toMatchObject({ op: null, queued: 0, skipped: 2 });
      expect((await chk.coverage(my, { limit: 20 })).items[0].job?.status).toBe("queued");
      await Promise.all([drafts.draftVariantJob({ qaId: hot, lang: "ms" }), drafts.draftVariantJob({ qaId: hot, lang: "ms" })]);
      const w = (await chk.coverage(my, { limit: 20 })).waiting;
      expect(w).toMatchObject([{ id: hot, lang: "ms", from: "ai", outdated: false }]);
      expect((await problem(variants.reviewQaVariant(th, hot, "ms", { action: "approve" }))).status).toBe(403);
      await variants.reviewQaVariant(my, hot, "ms", { action: "approve", version: w[0].version, text: "改过的译文" });
      expect((await qaRow(hot)).answerVariants[0]).toMatchObject({ text: "改过的译文", status: "live" });
      const op = (await ch.listOps(my)).items[0];
      await ch.undoOp(my, op.id);
      expect((await qaRow(hot)).answerVariants[0]).toMatchObject({ status: "review" });
    });

    it("撤销补外语版：没生成的不再写，生成了没人看的拿掉；卡住的任务标失败可重试", async () => {
      const [a, b] = [await addQa({ questions: ["甲"] }), await addQa({ questions: ["乙"] })];
      const { op } = await drafts.requestDrafts(my, { lang: "ms", ids: [a, b] });
      await drafts.draftVariantJob({ qaId: a, lang: "ms" });
      await ch.undoOp(my, op!.id);
      await drafts.draftVariantJob({ qaId: b, lang: "ms" });
      expect([(await qaRow(a)).answerVariants, (await qaRow(b)).answerVariants]).toEqual([[], []]);

      await drafts.requestDrafts(my, { lang: "ms", ids: [a] });
      await db().update(J).set({ status: "running", updatedAt: new Date(Date.now() - 3600_000) }).where(eq(J.qaId, a));
      expect(await drafts.failStaleVariantJobs()).toBeGreaterThanOrEqual(1);
      expect((await chk.coverage(my, { limit: 20 })).items.find((x) => x.id === a)?.job?.status).toBe("failed");
      expect(await drafts.requestDrafts(my, { lang: "ms", ids: [a] })).toMatchObject({ queued: 1 });
    });
  });

  describe("另存一份只给本国用（RULE-KB-014）", () => {
    it("本国改用另存的那份、别国照旧用原卡；重复另存拒绝；撤销后恢复", async () => {
      const id = await addCard({ title: "买家催发货怎么处理", conditions: ["买家问什么时候发货"] });
      const { cardId, op } = await ch.forkCard(my, id, { version: 1, markets: ["MY"], conditions: ["马来西亚买家问什么时候发货"] });
      expect(await cardRow(cardId)).toMatchObject({ markets: ["MY"], forkedFrom: id, conditions: ["马来西亚买家问什么时候发货"], status: "published" });
      expect(await cardRow(id)).toMatchObject({ version: 1, markets: ["ALL"] });
      const found = async (market: string) => (await searchPublished(shared.merchant.id, "买家催发货怎么处理 买家问什么时候发货", { market })).cards.map((c) => c.row.id);
      expect(await found("MY")).toEqual([cardId]);
      expect(await found("TH")).toEqual([id]);
      expect(typeof retrieveCards).toBe("function");
      expect((await problem(ch.forkCard(my, id, { version: 1, markets: ["MY"] }))).code).toBe("already_forked");
      expect((await problem(ch.forkCard(my, id, { version: 1, markets: ["TH"] }))).status).toBe(403);
      await ch.undoOp(my, op.id);
      expect(await found("MY")).toEqual([id]);
    });
  });
});
