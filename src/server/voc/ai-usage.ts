// 买家之声的 AI 用量（voc2 §7.6）：周简报、提问、场景说法每调一次模型记一行累计（商户 × 商户时区的日子 × 用途），token 由接口返回，替身记次数不记 token。
import { sql } from "drizzle-orm";
import type { AiUsage } from "@/server/ai/client";
import { db, schema } from "@/server/db/client";
import { dayIn } from "./date-period";

const U = schema.vocAiUsage;

export async function recordAiUsage(merchantId: string, tz: string, kind: "brief" | "ask" | "say", usage: AiUsage | null | undefined, now = new Date()): Promise<void> {
  const add = { calls: 1, inputTokens: usage?.inputTokens ?? 0, cacheHitTokens: usage?.cacheHitTokens ?? 0, outputTokens: usage?.outputTokens ?? 0 };
  await db()
    .insert(U)
    .values({ merchantId, day: dayIn(tz, now), kind, ...add })
    .onConflictDoUpdate({
      target: [U.merchantId, U.day, U.kind],
      set: {
        calls: sql`${U.calls} + 1`,
        inputTokens: sql`${U.inputTokens} + ${add.inputTokens}`,
        cacheHitTokens: sql`${U.cacheHitTokens} + ${add.cacheHitTokens}`,
        outputTokens: sql`${U.outputTokens} + ${add.outputTokens}`,
        updatedAt: sql`now()`,
      },
    });
}
