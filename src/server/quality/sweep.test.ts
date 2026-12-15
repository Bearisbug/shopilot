// 质检定时入口 runQualitySweep（FLOW-QUALITY、REQ-OPS-001）：逐个正常商户抽样、一个商户出错不影响其他商户、初判按限量跑、限量为 0 时不初判。
// 抽样与初判本身的行为在 sampling.test.ts、fact-check.test.ts；这里把它们和数据库都换成替身，不碰任何商户的数据。
// 跑法：pnpm exec vitest run src/server/quality/sweep.test.ts
import type { SQL } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { merchants, where } = vi.hoisted(() => {
  const merchants = [
    { id: "m1", timezone: "Asia/Kuala_Lumpur" },
    { id: "m2", timezone: "Asia/Bangkok" },
    { id: "m3", timezone: "Asia/Jakarta" },
  ];
  return { merchants, where: vi.fn(async (cond: unknown) => (cond ? merchants : [])) };
});

vi.mock("@/server/db/client", async () => {
  const { pgTable, text, uuid } = await import("drizzle-orm/pg-core");
  const merchant = pgTable("merchant", { id: uuid("id"), timezone: text("timezone"), status: text("status") });
  return { db: () => ({ select: () => ({ from: () => ({ where }) }) }), schema: { merchant } };
});
vi.mock("./sampling", () => ({ ensureQualityDays: vi.fn() }));
vi.mock("./fact-check", () => ({ sweepQualityFacts: vi.fn() }));

const { ensureQualityDays } = await import("./sampling");
const { sweepQualityFacts } = await import("./fact-check");
const { QUALITY_FACT_SWEEP_LIMIT, runQualitySweep } = await import("./sweep");

describe("质检定时入口 runQualitySweep", () => {
  beforeEach(() => {
    vi.mocked(ensureQualityDays).mockReset();
    vi.mocked(sweepQualityFacts).mockReset();
    where.mockClear();
  });

  it("只查正常商户，逐个按商户时区抽样；一个商户抽样出错不影响其他商户；初判默认每轮最多 20 条", async () => {
    vi.mocked(ensureQualityDays).mockImplementation(async (m) => {
      if (m.id === "m2") throw new Error("boom");
      return m.id === "m1" ? ["2026-12-13", "2026-12-14"] : [];
    });
    vi.mocked(sweepQualityFacts).mockResolvedValue({ picked: 3, checked: 2, noBasis: 1, failed: 0 });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const now = new Date("2026-12-15T06:00:00Z");

    const r = await runQualitySweep(now);

    const { PgDialect } = await import("drizzle-orm/pg-core");
    const q = new PgDialect().sqlToQuery(where.mock.calls[0][0] as SQL);
    expect(q.sql).toContain('"status" = $1');
    expect(q.params).toEqual(["active"]);
    expect(vi.mocked(ensureQualityDays).mock.calls).toEqual(merchants.map((m) => [m, now]));
    expect(QUALITY_FACT_SWEEP_LIMIT).toBe(20);
    expect(vi.mocked(sweepQualityFacts)).toHaveBeenCalledExactlyOnceWith(20);
    expect(r).toEqual({ merchants: 3, sampledDays: 2, failedMerchants: 1, facts: { picked: 3, checked: 2, noBasis: 1, failed: 0 } });
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("限量为 0 时只抽样，不发起初判（不产生检索与模型费用）", async () => {
    vi.mocked(ensureQualityDays).mockResolvedValue([]);
    const r = await runQualitySweep(new Date("2026-12-15T06:00:00Z"), 0);
    expect(vi.mocked(sweepQualityFacts)).not.toHaveBeenCalled();
    expect(r.facts).toEqual({ picked: 0, checked: 0, noBasis: 0, failed: 0 });
  });
});
