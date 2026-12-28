// 买家之声的 AI 用量（voc2 §7.6）：周简报、提问、场景说法每调一次模型记一行累计（商户 × 商户时区的日子 × 用途），token 由接口返回，替身记次数不记 token。
import { lt, sql } from "drizzle-orm";
import type { AiUsage } from "@/server/ai/client";
import { db, schema } from "@/server/db/client";
import { dayIn } from "./date-period";

const U = schema.vocAiUsage;

/**
 * 有每日上限的用途：调模型之前先占一次，占不到（今天已满 max 次）返回 false、不许调。
 * 一条语句里判断并加 1，几个人同时点也不会超；调完用 addAiTokens 补 token
 */
export async function reserveAiCall(merchantId: string, tz: string, kind: "say", max: number, now = new Date()): Promise<boolean> {
  const rows = await db()
    .insert(U)
    .values({ merchantId, day: dayIn(tz, now), kind, calls: 1 })
    .onConflictDoUpdate({ target: [U.merchantId, U.day, U.kind], set: { calls: sql`${U.calls} + 1`, updatedAt: sql`now()` }, setWhere: lt(U.calls, max) })
    .returning({ calls: U.calls });
  return rows.length > 0;
}

export const addAiTokens = (merchantId: string, tz: string, kind: "say", usage: AiUsage | null | undefined, now = new Date()) => (usage ? record(merchantId, tz, kind, usage, 0, now) : Promise.resolve());

export const recordAiUsage = (merchantId: string, tz: string, kind: "brief" | "ask", usage: AiUsage | null | undefined, now = new Date()) => record(merchantId, tz, kind, usage, 1, now);

async function record(merchantId: string, tz: string, kind: "brief" | "ask" | "say", usage: AiUsage | null | undefined, calls: number, now: Date): Promise<void> {
  const add = { calls, inputTokens: usage?.inputTokens ?? 0, cacheHitTokens: usage?.cacheHitTokens ?? 0, outputTokens: usage?.outputTokens ?? 0 };
  await db()
    .insert(U)
    .values({ merchantId, day: dayIn(tz, now), kind, ...add })
    .onConflictDoUpdate({
      target: [U.merchantId, U.day, U.kind],
      set: {
        calls: sql`${U.calls} + ${calls}`,
        inputTokens: sql`${U.inputTokens} + ${add.inputTokens}`,
        cacheHitTokens: sql`${U.cacheHitTokens} + ${add.cacheHitTokens}`,
        outputTokens: sql`${U.outputTokens} + ${add.outputTokens}`,
        updatedAt: sql`now()`,
      },
    });
}
