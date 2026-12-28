// 起草说法的每日上限按实际调模型的次数算（FLOW-VOC、REQ-OPS-002）：不合格重写的那次也算，到上限不再调。
// 模型换成每次都写出资料里没有的数字，逼它重写。需要 DATABASE_URL。
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { VOC_SAY_PER_DAY } from "@/contracts/voc-pages";

const calls = vi.hoisted(() => ({ n: 0 }));
vi.mock("@/server/ai/client", async (original) => ({
  ...(await original<typeof import("@/server/ai/client")>()),
  chat: async () => {
    calls.n += 1;
    return { content: JSON.stringify({ title: "续航 98765 小时", image: "图", video: "视频" }), model: "stub", latencyMs: 1, usage: { inputTokens: 100, cacheHitTokens: 40, outputTokens: 10 } };
  },
}));

describe.skipIf(!process.env.DATABASE_URL)("起草说法的每日上限（需要数据库）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { seedVocAi } = await import("./ai-test-seed");
  const { draftSay } = await import("./says");
  const U = schema.vocAiUsage;
  let s: Awaited<ReturnType<typeof seedVocAi>>;
  beforeAll(async () => {
    s = await seedVocAi("说法上限测试商户");
  });
  afterAll(async () => {
    await s?.cleanup();
    await pool().end();
  });
  const mine = () => and(eq(U.merchantId, s.admin.merchant.id), eq(U.kind, "say"));
  const usage = async () => (await db().select().from(U).where(mine()))[0];

  it("重写那次也算一次，token 按两次累计", async () => {
    expect(await draftSay(s.admin, "live")).toMatchObject({ source: "rule" });
    expect(calls.n).toBe(2);
    expect(await usage()).toMatchObject({ calls: 2, inputTokens: 200, cacheHitTokens: 80, outputTokens: 20 });
  });
  it("只剩一次时不重写，按规则起草；用完后 429，不再调模型", async () => {
    await db().update(U).set({ calls: VOC_SAY_PER_DAY - 1 }).where(mine());
    calls.n = 0;
    expect(await draftSay(s.admin, "live")).toMatchObject({ source: "rule" });
    expect(calls.n).toBe(1);
    await expect(draftSay(s.admin, "live")).rejects.toMatchObject({ status: 429 });
    expect(calls.n).toBe(1);
    expect((await usage()).calls).toBe(VOC_SAY_PER_DAY);
  });
});
