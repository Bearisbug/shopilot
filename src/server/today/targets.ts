// 考核目标线（DESIGN API-DASH-009、§9.8 ENT-AssessmentTarget、REQ-DASH-006）：两平台六项、全商户一套，管理员全部能改、组长只能改 12 小时回复率，最后保存生效；
// 每项变化写审计，审计即埋点 EVT:assessment_target_updated（ADR-012，属性 platform、metric、before、after）。
import { and, eq, ne } from "drizzle-orm";
import { ASSESSMENT_METRIC_LABEL, ASSESSMENT_METRICS, ASSESSMENT_PLATFORMS, canEditTarget, type AssessmentMetric, type AssessmentTarget, type AssessmentTargetsBody, type AssessmentTargetsResponse } from "@/contracts/today";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { db, schema } from "@/server/db/client";
import { forbidden, validation } from "@/server/http/problem";
import type { StoredMetrics } from "@/server/shops/jobs";
import { PLATFORM_NAME } from "@/server/shops/shared";

const AT = schema.assessmentTarget;

/**
 * Q-TODAY-1 预填：Shopee 12 小时回复率下限取各店平台表现目标的最高值。
 * 店铺指标里的 target 是 Shopee 账户健康「聊天回复率」的目标百分数（shop.metrics，未断开的店），换成 0 到 1；没有店铺或没拉到指标时为 null。
 */
async function shopeeRateSuggestion(merchantId: string): Promise<number | null> {
  const shops = await db()
    .select({ metrics: schema.shop.metrics })
    .from(schema.shop)
    .where(and(eq(schema.shop.merchantId, merchantId), eq(schema.shop.platform, "shopee"), ne(schema.shop.status, "disconnected")));
  const targets = shops.flatMap((s) => Object.values((s.metrics as StoredMetrics | null) ?? {}).map((m) => m?.target)).filter((t): t is number => typeof t === "number" && t > 0 && t <= 100);
  return targets.length ? Math.round(Math.max(...targets) * 100) / 10_000 : null;
}

/** 两平台六项，顺序按 ASSESSMENT_PLATFORMS × ASSESSMENT_METRICS；没保存过的项 targetValue 为 null，只有 Shopee 回复率带预填建议 */
export async function assessmentTargets(merchantId: string): Promise<AssessmentTarget[]> {
  const rows = await db()
    .select({ platform: AT.platform, metric: AT.metric, targetValue: AT.targetValue, updatedAt: AT.updatedAt, updatedByName: schema.user.name })
    .from(AT)
    .leftJoin(schema.membership, eq(schema.membership.id, AT.updatedBy))
    .leftJoin(schema.user, eq(schema.user.id, schema.membership.userId))
    .where(eq(AT.merchantId, merchantId));
  const saved = (platform: string, metric: string) => rows.find((r) => r.platform === platform && r.metric === metric);
  const suggestion = saved("shopee", "replied_12h_rate") ? null : await shopeeRateSuggestion(merchantId);
  return ASSESSMENT_PLATFORMS.flatMap((platform) =>
    ASSESSMENT_METRICS.map((metric) => {
      const r = saved(platform, metric);
      return {
        platform,
        metric,
        targetValue: r?.targetValue ?? null,
        suggestedValue: !r && platform === "shopee" && metric === "replied_12h_rate" ? suggestion : null,
        updatedByName: r?.updatedByName ?? null,
        updatedAt: r?.updatedAt.toISOString() ?? null,
      };
    }),
  );
}

const valueText = (metric: AssessmentMetric, v: number | null) => (v === null ? "未设" : metric === "first_reply_avg_sec" ? `${v} 秒` : `${Number((v * 100).toFixed(2))}%`);

/** PUT：按行 upsert，提交到的项都记本次保存人与时间；值有变化的项各写一条审计 */
export async function saveAssessmentTargets(ctx: MemberContext, body: AssessmentTargetsBody): Promise<AssessmentTargetsResponse> {
  const keys = body.targets.map((t) => `${t.platform}:${t.metric}`);
  if (new Set(keys).size !== keys.length) throw validation("同一平台的同一项只能提交一次。");
  if (body.targets.some((t) => !canEditTarget(ctx.membership.role, t.metric))) throw forbidden("组长只能改 12 小时回复率的目标线，其他项由管理员改。");
  await db().transaction(async (tx) => {
    const before = await tx.select({ platform: AT.platform, metric: AT.metric, targetValue: AT.targetValue }).from(AT).where(eq(AT.merchantId, ctx.merchant.id));
    const now = new Date();
    for (const t of body.targets) {
      const prev = before.find((r) => r.platform === t.platform && r.metric === t.metric)?.targetValue ?? null;
      const set = { targetValue: t.targetValue, updatedBy: ctx.membership.id, updatedAt: now };
      const [row] = await tx
        .insert(AT)
        .values({ merchantId: ctx.merchant.id, platform: t.platform, metric: t.metric, ...set })
        .onConflictDoUpdate({ target: [AT.merchantId, AT.platform, AT.metric], set })
        .returning({ id: AT.id });
      if (prev === t.targetValue) continue;
      await audit(
        ctx.actor,
        {
          module: "team",
          action: "assessment_target_updated",
          summary: `考核目标线：${PLATFORM_NAME[t.platform]} ${ASSESSMENT_METRIC_LABEL[t.metric]} ${valueText(t.metric, prev)} → ${valueText(t.metric, t.targetValue)}`,
          targetType: "assessment_target",
          targetId: row.id,
          data: { platform: t.platform, metric: t.metric, before: prev, after: t.targetValue },
        },
        tx,
      );
    }
  });
  return { targets: await assessmentTargets(ctx.merchant.id) };
}
