// 买家之声周简报（voc2 §7.1、API-VOC-036/037），连库、AI_MODE=stub：每周一生成全部店铺版；组长首次打开先给规则版并入队，处理后变成 AI 版；
// 同一周第 11 个范围只给规则版；重新生成每周 3 次；替身同输入同输出；模型超时、或写了事实包外的数字时退回规则版；分享定格且不带编号和链接。
// DATABASE_URL 未设置时跳过（set -a && . ./.env && set +a && pnpm exec vitest run src/server/voc/brief.test.ts）；造的商户、账号在 afterAll 删除。
import { randomUUID } from "node:crypto";
import { and, eq, sum } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { vocShareBody } from "@/contracts/voc";
import { VOC_BRIEF } from "@/contracts/voc-ai";

const h = vi.hoisted(() => ({ mode: null as null | "timeout" | "bad-number", enqueue: vi.fn<(queue: string, data: Record<string, unknown>, opts?: unknown) => Promise<null>>(async () => null) }));
vi.mock("@/server/jobs/boss", () => ({ enqueue: h.enqueue }));
vi.mock("@/server/ai/client", async (orig) => {
  const m = await orig<typeof import("@/server/ai/client")>();
  return {
    ...m,
    chat: async (...a: Parameters<typeof m.chat>) => {
      if (a[0] === "voc_brief" && h.mode === "timeout") throw new m.AiError("timeout", "超时");
      const r = await m.chat(...a);
      if (a[0] !== "voc_brief" || h.mode !== "bad-number") return r;
      // 模型把总数写成了事实包里没有的数
      const j = JSON.parse(r.content);
      j.points[0].text = "问题会话 999 段";
      return { ...r, content: JSON.stringify(j) };
    },
  };
});

describe.skipIf(!process.env.DATABASE_URL)("买家之声周简报（需要数据库）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { Problem } = await import("@/server/http/problem");
  const { seedVocAi } = await import("./ai-test-seed");
  const { composeBrief, getBrief, regenerateBrief, runBrief, weeklyBrief } = await import("./brief");
  const { weekFacts, briefNames } = await import("./brief-facts");
  const { createVocShare, publicVocShare } = await import("./shares");
  const { plusDays } = await import("./date-period");
  const { vocScope } = await import("./service");
  const { syncItems, weekCandidates } = await import("./items");
  type Seed = Awaited<ReturnType<typeof seedVocAi>>;
  let s: Seed;
  const B = schema.vocBrief;

  async function problemOf(p: Promise<unknown>): Promise<InstanceType<typeof Problem>> {
    try {
      await p;
    } catch (e) {
      if (e instanceof Problem) return e;
      throw e;
    }
    throw new Error("没有抛出 Problem");
  }
  const briefCalls = async () => {
    const [r] = await db()
      .select({ n: sum(schema.vocAiUsage.calls) })
      .from(schema.vocAiUsage)
      .where(and(eq(schema.vocAiUsage.merchantId, s.merchant.id), eq(schema.vocAiUsage.kind, "brief")));
    return Number(r.n ?? 0);
  };
  const rows = (week: string) => db().select().from(B).where(and(eq(B.merchantId, s.merchant.id), eq(B.week, week)));

  beforeAll(async () => {
    s = await seedVocAi("周简报测试商户");
    // 事实包的三件事读事项：先按周一任务的做法把这周的突增建成事项
    const scope = { merchantId: s.merchant.id, tz: s.merchant.timezone, shopIds: null };
    await syncItems(s.merchant.id, s.week, await weekCandidates(scope, s.week));
  });
  beforeEach(() => {
    h.mode = null;
    h.enqueue.mockClear();
  });
  afterAll(async () => {
    await s?.cleanup();
    await pool().end();
  });

  it("每周一：为全部店铺生成上一周的周简报并存表；替身是 AI 版，总结论以「（替身）」开头；最要紧的一件是那条突增", async () => {
    const r = await weeklyBrief({ id: s.merchant.id, timezone: s.merchant.timezone });
    expect(r.text.source).toBe("ai");
    expect(r.text.headline.startsWith("（替身）")).toBe(true);
    expect(r.facts.top[0].item.title).toContain(s.catA.name);
    expect(r.facts.week.start).toBe(s.week);
    const [row] = await rows(s.week);
    expect(row).toMatchObject({ scopeKey: "*", team: "", source: "ai", pendingAt: null });
    const b = await getBrief(s.admin, { week: s.week });
    expect(b).toMatchObject({ generating: false, regenerateLeft: VOC_BRIEF.regeneratePerWeek, canRegenerate: true, text: { source: "ai" } });
    expect(b.weeks[0]).toBe(s.week);
    expect(h.enqueue).not.toHaveBeenCalled();
  });

  it("组长第一次打开自己范围的那一周：先给规则版并入队；任务处理后变成 AI 版", async () => {
    const first = await getBrief(s.lead, { week: s.week });
    expect(first).toMatchObject({ generating: true, canRegenerate: false, text: { source: "rule" } });
    expect(h.enqueue).toHaveBeenCalledTimes(1);
    const [queue, data] = h.enqueue.mock.calls[0];
    expect(queue).toBe("voc.brief");
    expect(await runBrief(data)).toEqual({ source: "ai" });
    const again = await getBrief(s.lead, { week: s.week });
    expect(again).toMatchObject({ generating: false, text: { source: "ai" } });
    // 组长只算负责的店铺：总数比全部店铺少
    const all = await getBrief(s.admin, { week: s.week });
    expect(again.facts.totals.segments.count).toBeLessThan(all.facts.totals.segments.count);
  });

  it("带筛选时现算规则版，不存不入队；同一周已有 10 个范围时第 11 个只给规则版", async () => {
    const f = await getBrief(s.admin, { week: s.week, market: "TH" });
    expect(f.text.source).toBe("rule");
    expect(h.enqueue).not.toHaveBeenCalled();
    const week = plusDays(s.week, -7);
    await db()
      .insert(B)
      .values(Array.from({ length: VOC_BRIEF.scopesPerWeek }, () => ({ merchantId: s.merchant.id, week, scopeKey: randomUUID().slice(0, 16), facts: f.facts, text: f.text, source: "rule" as const })));
    const b = await getBrief(s.lead, { week });
    expect(b).toMatchObject({ generating: false, text: { source: "rule" } });
    expect(h.enqueue).not.toHaveBeenCalled();
  });

  it("不是周一、那周没过完：422；员工 403", async () => {
    expect(await problemOf(getBrief(s.admin, { week: plusDays(s.week, 1) }))).toMatchObject({ status: 422 });
    expect(await problemOf(getBrief(s.admin, { week: plusDays(s.week, 7) }))).toMatchObject({ status: 422 });
    expect(await problemOf(getBrief(s.agent, { week: s.week }))).toMatchObject({ status: 403 });
  });

  it("重新生成：只有管理员；每周 3 次，第 4 次 429", async () => {
    expect(await problemOf(regenerateBrief(s.lead, { week: s.week }))).toMatchObject({ status: 403, code: "voc_brief_admin" });
    for (let i = 1; i <= VOC_BRIEF.regeneratePerWeek; i++) expect(await regenerateBrief(s.admin, { week: s.week })).toEqual({ generating: true, regenerateLeft: VOC_BRIEF.regeneratePerWeek - i });
    expect(h.enqueue).toHaveBeenCalledTimes(VOC_BRIEF.regeneratePerWeek);
    expect(await problemOf(regenerateBrief(s.admin, { week: s.week }))).toMatchObject({ status: 429, code: "voc_brief_limit" });
  });

  it("替身同一份事实包两次输出相同；模型超时、或写了事实包外的数字：重试一次后退回规则版，两次调用都记用量", async () => {
    const scope = vocScope(s.admin);
    const facts = await weekFacts(scope, s.week, null, new Date(), {});
    const names = await briefNames(s.merchant.id);
    const m = { id: s.merchant.id, tz: s.merchant.timezone };
    const words = (t: Awaited<ReturnType<typeof composeBrief>>["text"]) => ({ headline: t.headline, points: t.points, actions: t.actions });
    const a = await composeBrief(facts, names, m);
    const b = await composeBrief(facts, names, m);
    expect(a.text.source).toBe("ai");
    expect(words(a.text)).toEqual(words(b.text));

    for (const mode of ["timeout", "bad-number"] as const) {
      h.mode = mode;
      const before = await briefCalls();
      const r = await composeBrief(facts, names, m);
      expect(r, mode).toMatchObject({ attempts: 2, text: { source: "rule", model: null } });
      expect(r.text.headline.startsWith("（替身）"), mode).toBe(false);
      expect(JSON.stringify(r.text), mode).not.toContain("999");
      expect((await briefCalls()) - before, mode).toBe(2);
    }
  });

  it("分享：定格存好的那份；不带段、消息编号与链接，原话遮蔽；那周还没有周简报时 404", async () => {
    const share = await createVocShare(s.admin, vocShareBody.parse({ kind: "brief", title: "周简报", week: s.week }));
    const r = await publicVocShare(share.url.slice(share.url.lastIndexOf("/") + 1));
    if (r.state !== "ok") throw new Error(r.state);
    const brief = r.view.brief!;
    expect(brief.facts.week.start).toBe(s.week);
    const json = JSON.stringify(r.view);
    for (const banned of ["segmentId\":\"0", "/voc?", s.shopA, s.merchant.id]) expect(json).not.toContain(banned);
    for (const t of brief.facts.top) expect(t.item.href).toBe("");
    expect(await problemOf(createVocShare(s.admin, vocShareBody.parse({ kind: "brief", title: "周简报", week: plusDays(s.week, -14) })))).toMatchObject({ status: 404 });
  });
});
