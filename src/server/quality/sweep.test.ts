// 质检定时入口 runQualitySweep（FLOW-QUALITY、REQ-OPS-001）：逐个正常商户按周抽样、接着全量检查平台规则，一个商户出错不影响其他商户；
// 全量初判与样本初判按限量跑，限量为 0 时不初判。
// 抽样、规则检查与初判本身的行为在 sampling.test.ts、hits.test.ts、fact-check.test.ts；这里把它们和数据库都换成替身，不碰任何商户的数据。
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
vi.mock("./sampling", () => ({ ensureQualityWeeks: vi.fn() }));
vi.mock("./hits", () => ({ scanRuleHits: vi.fn() }));
vi.mock("./fact-check", () => ({ sweepQualityFacts: vi.fn() }));
vi.mock("./judge", () => ({ sweepJudgements: vi.fn() }));

const { ensureQualityWeeks } = await import("./sampling");
const { scanRuleHits } = await import("./hits");
const { sweepQualityFacts } = await import("./fact-check");
const { sweepJudgements } = await import("./judge");
const judged = { merchants: 3, picked: 5, checked: 4, noBasis: 1, failed: 0, capped: 0 };
const { QUALITY_FACT_SWEEP_LIMIT, runQualitySweep } = await import("./sweep");

describe("质检定时入口 runQualitySweep", () => {
  beforeEach(() => {
    vi.mocked(ensureQualityWeeks).mockReset();
    vi.mocked(sweepQualityFacts).mockReset();
    vi.mocked(sweepJudgements).mockReset();
    vi.mocked(sweepJudgements).mockResolvedValue(judged);
    vi.mocked(scanRuleHits).mockReset();
    vi.mocked(scanRuleHits).mockResolvedValue({ segments: 4, hits: 1 });
    where.mockClear();
  });

  it("只查正常商户，逐个按商户时区抽样再查规则；一个商户抽样出错不影响其他商户（也不查它的规则）；全量初判每轮合计最多 200 段，样本初判最多 20 条", async () => {
    vi.mocked(ensureQualityWeeks).mockImplementation(async (m) => {
      if (m.id === "m2") throw new Error("boom");
      return m.id === "m1" ? ["2026-12-01", "2026-12-08"] : [];
    });
    vi.mocked(sweepQualityFacts).mockResolvedValue({ picked: 3, checked: 2, noBasis: 1, failed: 0 });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const now = new Date("2026-12-15T06:00:00Z");

    const r = await runQualitySweep(now);

    const { PgDialect } = await import("drizzle-orm/pg-core");
    const q = new PgDialect().sqlToQuery(where.mock.calls[0][0] as SQL);
    expect(q.sql).toContain('"status" = $1');
    expect(q.params).toEqual(["active"]);
    expect(vi.mocked(ensureQualityWeeks).mock.calls).toEqual(merchants.map((m) => [m, now]));
    expect(QUALITY_FACT_SWEEP_LIMIT).toBe(20);
    expect(vi.mocked(sweepQualityFacts)).toHaveBeenCalledExactlyOnceWith(20);
    expect(vi.mocked(sweepJudgements)).toHaveBeenCalledExactlyOnceWith(now, 200);
    expect(vi.mocked(scanRuleHits).mock.calls).toEqual([[merchants[0], now], [merchants[2], now]]);
    expect(r).toEqual({ merchants: 3, sampledWeeks: 2, ruleSegments: 8, ruleHits: 2, failedMerchants: 1, judgements: judged, facts: { picked: 3, checked: 2, noBasis: 1, failed: 0 } });
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("限量为 0 时只抽样，不发起初判（不产生检索与模型费用）", async () => {
    vi.mocked(ensureQualityWeeks).mockResolvedValue([]);
    const r = await runQualitySweep(new Date("2026-12-15T06:00:00Z"), 0, 0);
    expect(vi.mocked(sweepQualityFacts)).not.toHaveBeenCalled();
    expect(vi.mocked(sweepJudgements)).not.toHaveBeenCalled();
    expect(r.judgements.picked).toBe(0);
    expect(r.facts).toEqual({ picked: 0, checked: 0, noBasis: 0, failed: 0 });
  });
});
