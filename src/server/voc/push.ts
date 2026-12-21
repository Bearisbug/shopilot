// 买家之声每周一推送（FLOW-VOC、REQ-OPS-002）：任务 voc.weekly 每小时跑一次，只在商户当地周一 VOC_PUSH_HOUR 点那一轮推上一周确认的突增；
// voc_push 一商户一周一行，保证只推一次（手动触发 pnpm job voc.weekly 不看时间窗，但同一周仍只推一次）。
// 站内通知一条突增一条，发给范围内有这条突增的组长与管理员；接了飞书、且管理员打开了「每周一买家之声突增推送」（默认关）时往默认群发一张汇总卡；
// 确认突增那一格的段交给质检加抽；同一轮先生成全部店铺上一周的周简报（brief.ts），飞书卡第一行用它的总结论。
// 每月 1 日同一钟点那一轮顺带出上个月的月报（monthly.ts）。
import { TZDate } from "@date-fns/tz";
import { and, eq } from "drizzle-orm";
import { admins, notify } from "@/server/core/notify";
import { db, schema } from "@/server/db/client";
import { env } from "@/server/env";
import { vocBriefCard, vocSpikeCard } from "@/server/feishu/card";
import { resolveTarget, sendCard } from "@/server/feishu/deliver";
import { addFocusSamples } from "@/server/quality/sampling";
import { weeklyBrief } from "./brief";
import { briefPayload } from "./brief-prompt";
import { plusDays } from "./date-period";
import { vocDigest, type VocDigest } from "./digest";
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

const figure = (s: VocDigest["spikes"][number]) =>
  s.rate !== null && s.baseRate !== null ? `${s.rate}‰，前 4 周 ${s.baseRate}‰` : `${s.count} 段，前 4 周平均 ${s.base} 段`;

/** 启用的组长与他们负责的店铺 */
async function leads(merchantId: string): Promise<Map<string, string[]>> {
  const rows = await db()
    .select({ id: schema.membership.id, shopId: schema.membershipShop.shopId })
    .from(schema.membership)
    .innerJoin(schema.membershipShop, eq(schema.membershipShop.membershipId, schema.membership.id))
    .where(and(eq(schema.membership.merchantId, merchantId), eq(schema.membership.role, "lead"), eq(schema.membership.status, "active")));
  const out = new Map<string, string[]>();
  for (const r of rows) out.set(r.id, [...(out.get(r.id) ?? []), r.shopId]);
  return out;
}

/** 一个商户的这一周：已推过返回 null */
export async function pushMerchant(merchant: { id: string; timezone: string }, now = new Date()): Promise<{ spikes: number; notified: number; feishu: boolean } | null> {
  const all = await vocDigest({ merchantId: merchant.id, tz: merchant.timezone, shopIds: null }, now, true);
  const confirmed = all.spikes.filter((s) => s.state === "confirm");
  const [row] = await db()
    .insert(schema.vocPush)
    .values({ merchantId: merchant.id, week: all.week.start, spikes: confirmed.map((s) => s.key) })
    .onConflictDoNothing()
    .returning({ week: schema.vocPush.week });
  if (!row) return null;
  // 同一轮先生成全部店铺的周简报（AI 写不出就是规则版）；出错不拖累推送
  const brief = await weeklyBrief(merchant, now).catch((e) => {
    console.error(JSON.stringify({ t: new Date().toISOString(), level: "error", msg: "voc weekly brief failed", merchantId: merchant.id, err: e instanceof Error ? e.message : String(e) }));
    return null;
  });
  if (!confirmed.length) return { spikes: 0, notified: 0, feishu: false };

  // 收件人：管理员看全部；组长按自己负责的店铺重算，只收自己范围里也确认的那几条
  const recipients = new Map<string, string[]>(confirmed.map((s) => [s.key, []]));
  for (const id of await admins(merchant.id)) for (const s of confirmed) recipients.get(s.key)!.push(id);
  for (const [id, shopIds] of await leads(merchant.id)) {
    const mine = await vocDigest({ merchantId: merchant.id, tz: merchant.timezone, shopIds }, now, true);
    for (const s of mine.spikes) if (s.state === "confirm" && recipients.has(s.key)) recipients.get(s.key)!.push(id);
  }
  let notified = 0;
  for (const s of confirmed) {
    const ids = recipients.get(s.key)!;
    notified += ids.length;
    await notify({
      merchantId: merchant.id,
      membershipIds: ids,
      event: "voc_spike",
      title: `确认突增：${s.name}`,
      body: `${all.week.start} 这周 ${figure(s)}，交给${s.team}`,
      link: s.href,
      dedupeKey: `voc_spike:${all.week.start}:${s.key}`,
    });
  }

  // 质检加抽：只用来找问题、不算合格率；每商户每周的上限由质检那边控制，超出的段跳过
  for (const s of all.confirmed) await addFocusSamples(merchant.id, all.segmentIds.get(s.key) ?? [], `买家之声确认突增 ${all.week.start}`);

  const feishu = await pushFeishu(merchant.id, all, confirmed, brief);
  return { spikes: confirmed.length, notified, feishu };
}

/** 接了飞书、打开了每周一突增推送且有默认群时发一张汇总卡；飞书是旁路，出错只记日志 */
async function pushFeishu(merchantId: string, all: VocDigest, confirmed: VocDigest["spikes"], brief: Awaited<ReturnType<typeof weeklyBrief>> | null): Promise<boolean> {
  try {
    const [integration] = await db().select().from(schema.feishuIntegration).where(eq(schema.feishuIntegration.merchantId, merchantId)).limit(1);
    if (!integration || integration.status !== "verified" || !integration.notifyVocWeekly) return false;
    const target = await resolveTarget(merchantId, null, integration.method);
    if (!target) return false;
    const base = env().APP_BASE_URL.replace(/\/$/, "");
    const url = (href: string) => `${base}${href}${href.includes("?") ? "&" : "?"}m=${merchantId}`;
    const weekText = `${all.week.start} 至 ${plusDays(all.week.start, 6)} 这周`;
    const items = brief ? briefPayload(brief.facts).facts.filter((f) => f.kind === "item") : [];
    await sendCard(
      integration,
      target,
      brief
        ? vocBriefCard({
            weekText,
            headline: brief.text.headline,
            items: items.map((f) => ({ name: f.name, figure: [f.figures["本周"], f.figures["平时"] && `平时 ${f.figures["平时"]}`, f.figures["去重会话"]].filter(Boolean).join("，"), team: f.team ?? "", status: f.status ?? "" })),
            weekUrl: url(`/voc?week=${all.week.start}`),
            followUrl: url("/voc?view=follow"),
          })
        : vocSpikeCard({ weekText, spikes: confirmed.map((s) => ({ name: s.name, team: s.team, figure: figure(s), url: url(s.href) })), vocUrl: url(all.href) }),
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
