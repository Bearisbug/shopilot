// 质检定时入口（FLOW-QUALITY、REQ-OPS-001）：Worker 按时调用 runQualitySweep，主控负责注册队列、计划与处理器。
// 一轮做三件事：① 逐个正常商户按商户时区抽已结算的周（那周结束满 12 小时，最近 2 周），同一周只抽一次，可重复跑；
// ② 同一商户接着对结束满 12 小时的会话段全量检查平台规则（每轮至多 300 段，见 hits.ts）；
// ③ 给还没初判的样本做事实初判，每轮最多 QUALITY_FACT_SWEEP_LIMIT 条、最早抽的先判。
// 初判要做向量检索并调用模型，会产生费用：只在这里按限量跑，读页面时不发起；每条样本自动只判一次，失败的不自动重试，留给组长在页面上手动重判。
import { eq } from "drizzle-orm";
import { db, schema } from "@/server/db/client";
import { sweepQualityFacts } from "./fact-check";
import { scanRuleHits } from "./hits";
import { ensureQualityWeeks } from "./sampling";

/** 每轮最多初判几条样本（全部商户合计） */
export const QUALITY_FACT_SWEEP_LIMIT = 20;

export type QualitySweepResult = {
  merchants: number;
  /** 本轮新抽的商户周数 */
  sampledWeeks: number;
  /** 本轮查了平台规则的会话段与新记的命中 */
  ruleSegments: number;
  ruleHits: number;
  /** 抽样或规则检查出错的商户数（出错的商户下一轮再做，不影响其他商户） */
  failedMerchants: number;
  facts: { picked: number; checked: number; noBasis: number; failed: number };
};

export async function runQualitySweep(now = new Date(), factLimit = QUALITY_FACT_SWEEP_LIMIT): Promise<QualitySweepResult> {
  const merchants = await db()
    .select({ id: schema.merchant.id, timezone: schema.merchant.timezone })
    .from(schema.merchant)
    .where(eq(schema.merchant.status, "active"));
  let sampledWeeks = 0;
  let ruleSegments = 0;
  let ruleHits = 0;
  let failedMerchants = 0;
  for (const m of merchants) {
    try {
      sampledWeeks += (await ensureQualityWeeks(m, now)).length;
      const scan = await scanRuleHits(m, now);
      ruleSegments += scan.segments;
      ruleHits += scan.hits;
    } catch (err) {
      failedMerchants += 1;
      console.warn(JSON.stringify({ t: new Date().toISOString(), level: "warn", msg: "quality sampling or rule scan failed", merchantId: m.id, err: err instanceof Error ? err.message : String(err) }));
    }
  }
  const facts = factLimit > 0 ? await sweepQualityFacts(factLimit) : { picked: 0, checked: 0, noBasis: 0, failed: 0 };
  return { merchants: merchants.length, sampledWeeks, ruleSegments, ruleHits, failedMerchants, facts };
}
