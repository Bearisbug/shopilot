// 买家之声每周一推送（FLOW-VOC、REQ-OPS-002、voc2 §7.5）：任务 voc.weekly 每小时跑一次，只在商户当地周一 VOC_PUSH_HOUR 点那一轮判定上一周；
// voc_push 一商户一周一行，保证只推一次（手动触发 pnpm job voc.weekly 不看时间窗，但同一周仍只推一次）。
// 判定后按突增、持续偏高、机会建或刷新事项（items.ts）；确认突增的事项新建或由观察升为确认时发站内通知，收件人是管理员和负责店铺与事项有交集的组长，
// 链接到事项；同一轮建完事项后生成全部店铺上一周的周简报（brief.ts）；接了飞书、且管理员打开了「每周一买家之声突增推送」（默认关）时
// 往默认群发一张周简报卡（第一行是它的总结论，周简报生成失败时退回突增汇总卡）；确认突增那一格的段交给质检加抽；
// 同一轮回看解决满 2 个整周的事项。每一轮（每小时）都检查确认突增的事项有没有 3 天没人认领。
// 每月 1 日同一钟点那一轮顺带出上个月的月报（monthly.ts）。
import { TZDate } from "@date-fns/tz";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/server/db/client";
import { env } from "@/server/env";
import { VOC_TEAM_LABEL } from "@/contracts/voc";
import { vocBriefCard, vocSpikeCard } from "@/server/feishu/card";
import { resolveTarget, sendCard } from "@/server/feishu/deliver";
import { addFocusSamples } from "@/server/quality/sampling";
import { weeklyBrief } from "./brief";
import { briefPayload } from "./brief-prompt";
import { completeWeeks } from "./calc";
import { plusDays } from "./date-period";
import { openItemsByKey } from "./issues";
import { figure, notifyConfirmed, remindStale, reviewDue, syncItems, weekCandidates, type Candidate } from "./items";
import { monthlyMerchant } from "./monthly";

/** 商户当地周一几点推 */
export const VOC_PUSH_HOUR = 9;

/** 现在是不是商户当地周一 VOC_PUSH_HOUR 点那一小时 */
export function isPushHour(tz: string, now: Date): boolean {
  const local = new TZDate(now.getTime(), tz);
  return local.getDay() === 1 && local.getHours() === VOC_PUSH_HOUR;
}

/** 现在是不是商户当地每月 1 日 VOC_PUSH_HOUR 点那一小时（出上个月的月报） */
export function isMonthlyHour(tz: string, now: Date): boolean {
  const local = new TZDate(now.getTime(), tz);
  return local.getDate() === 1 && local.getHours() === VOC_PUSH_HOUR;
}

/**
 * 一个商户的这一周：已推过返回 null。顺序：判定 → 建或刷新事项 → 周简报 → 站内通知 → 质检加抽 → 飞书卡 → 回看到期的事项。
 * 同一周只推一次（voc_push）；事项按键去重、同一周重跑不追加
 */
export async function pushMerchant(merchant: { id: string; timezone: string }, now = new Date()): Promise<{ spikes: number; notified: number; feishu: boolean; items: number; reviewed: number } | null> {
  const scope = { merchantId: merchant.id, tz: merchant.timezone, shopIds: null };
  const monday = completeWeeks(merchant.timezone, 1, now)[0].start;
  const [row] = await db().insert(schema.vocPush).values({ merchantId: merchant.id, week: monday, spikes: [] }).onConflictDoNothing().returning({ week: schema.vocPush.week });
  if (!row) return null;
  const candidates = await weekCandidates(scope, monday, now);
  const confirmed = candidates.filter((c) => c.kind === "spike" && c.state === "confirm");
  await db()
    .update(schema.vocPush)
    .set({ spikes: confirmed.map((c) => c.key) })
    .where(and(eq(schema.vocPush.merchantId, merchant.id), eq(schema.vocPush.week, monday)));
  const fresh = await syncItems(merchant.id, monday, candidates, now);
  // 周简报排在建事项之后（事实包的三件事读事项）；AI 写不出就是规则版，出错不拖累推送
  const brief = await weeklyBrief(merchant, now).catch((e) => {
    console.error(JSON.stringify({ t: new Date().toISOString(), level: "error", msg: "voc weekly brief failed", merchantId: merchant.id, err: e instanceof Error ? e.message : String(e) }));
    return null;
  });
  const notified = await notifyConfirmed(merchant.id, monday, fresh);
  // 质检加抽：只用来找问题、不算合格率；每商户每周的上限由质检那边控制，超出的段跳过
  for (const c of confirmed) await addFocusSamples(merchant.id, c.segments.map((s) => s.id), `买家之声确认突增 ${monday}`);
  const feishu = await pushFeishu(merchant.id, monday, confirmed, brief);
  const reviewed = await reviewDue(merchant, now);
  return { spikes: confirmed.length, notified, feishu, items: candidates.length, reviewed };
}

/** 接了飞书、打开了每周一突增推送且有默认群时发一张汇总卡；飞书是旁路，出错只记日志 */
async function pushFeishu(merchantId: string, monday: string, confirmed: Candidate[], brief: Awaited<ReturnType<typeof weeklyBrief>> | null): Promise<boolean> {
  if (!confirmed.length) return false;
  try {
    const [integration] = await db().select().from(schema.feishuIntegration).where(eq(schema.feishuIntegration.merchantId, merchantId)).limit(1);
    if (!integration || integration.status !== "verified" || !integration.notifyVocWeekly) return false;
    const target = await resolveTarget(merchantId, null, integration.method);
    if (!target) return false;
    const base = env().APP_BASE_URL.replace(/\/$/, "");
    const url = (href: string) => `${base}${href}${href.includes("?") ? "&" : "?"}m=${merchantId}`;
    const weekText = `${monday} 至 ${plusDays(monday, 6)} 这周`;
    if (brief) {
      const facts = briefPayload(brief.facts).facts.filter((f) => f.kind === "item");
      await sendCard(
        integration,
        target,
        vocBriefCard({
          weekText,
          headline: brief.text.headline,
          items: facts.map((f) => ({ name: f.name, figure: [f.figures["本周"], f.figures["平时"] && `平时 ${f.figures["平时"]}`, f.figures["去重会话"]].filter(Boolean).join("，"), team: f.team ?? "", status: f.status ?? "" })),
          weekUrl: url(`/voc?week=${monday}`),
          followUrl: url("/voc?view=follow"),
        }),
      );
      return true;
    }
    const items = await openItemsByKey({ merchantId, tz: "UTC", shopIds: null });
    await sendCard(
      integration,
      target,
      vocSpikeCard({
        weekText,
        spikes: confirmed.map((c) => {
          const item = items.get(c.key);
          return { name: c.title, team: VOC_TEAM_LABEL[c.team], figure: figure(c.measure), url: url(item ? `/voc?view=follow&item=${item.id}` : "/voc") };
        }),
        vocUrl: url("/voc"),
      }),
    );
    return true;
  } catch (e) {
    console.error(JSON.stringify({ t: new Date().toISOString(), level: "error", msg: "voc feishu push failed", merchantId, err: e instanceof Error ? e.message : String(e) }));
    return false;
  }
}

/** 任务 voc.weekly：data.force 不看时间窗（周推送和上个月的月报都跑），data.merchantId 只跑一个商户 */
export async function vocWeekly(data: Record<string, unknown> = {}, now = new Date()): Promise<{ merchants: number; pushed: number; monthly: number }> {
  const only = typeof data.merchantId === "string" ? data.merchantId : null;
  const merchants = await db()
    .select({ id: schema.merchant.id, timezone: schema.merchant.timezone })
    .from(schema.merchant)
    .where(and(eq(schema.merchant.status, "active"), only ? eq(schema.merchant.id, only) : undefined));
  let pushed = 0;
  let monthly = 0;
  for (const m of merchants) {
    const fail = (msg: string, e: unknown) => console.error(JSON.stringify({ t: new Date().toISOString(), level: "error", msg, merchantId: m.id, err: e instanceof Error ? e.stack : String(e) }));
    if (data.force || isPushHour(m.timezone, now)) {
      try {
        if (await pushMerchant(m, now)) pushed += 1;
      } catch (e) {
        fail("voc weekly failed", e);
      }
    }
    try {
      await remindStale(m.id, now);
    } catch (e) {
      fail("voc stale reminder failed", e);
    }
    if (data.force || isMonthlyHour(m.timezone, now)) {
      try {
        if (await monthlyMerchant(m, now)) monthly += 1;
      } catch (e) {
        fail("voc monthly failed", e);
      }
    }
  }
  return { merchants: merchants.length, pushed, monthly };
}
