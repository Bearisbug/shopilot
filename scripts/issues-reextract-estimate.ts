// pnpm issues:estimate --from 2026-10-01 --to 2026-12-20 [--merchant <商户 ID>] [--sample 200] [--out-tokens 150]
//   [--price-miss 1] [--price-hit 0.02] [--price-out <元/百万 token>] [--segments <段数>]
// 历史重提取的 token 与费用估算，不调 AI：在范围里抽样若干段，按当前提示词把要发给 DeepSeek 的系统提示词与对话稿原样拼出来量字数，
// 按 DeepSeek 文档的折算（中文约 0.6 token / 字，英文等其他字符约 0.3 token / 字符）换成 token，再乘待重提的段数。
// 输出 token 量不出来（替身不调模型），按 --out-tokens 估。--segments 给定时不数库，直接按这个段数外推（如按生产规模估）。
// 单价单位：元 / 百万 token。默认值取自设计文档 ADR-020（未命中缓存输入 1 元、命中 0.02 元）；输出单价代码与文档里都没有，不给就只出 token 量。
import { eq, sql } from "drizzle-orm";
import { parseArgs } from "node:util";
import { db, pool, schema } from "@/server/db/client";
import { buildExtraction } from "@/server/issues/extract";
import { countPending, pendingWhere } from "@/server/issues/reextract";

const HAN = /[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/u;
/** DeepSeek 文档给的折算：1 个中文字符约 0.6 token，1 个英文字符约 0.3 token */
export function tokensOf(text: string): number {
  let n = 0;
  for (const ch of text) n += HAN.test(ch) ? 0.6 : 0.3;
  return n;
}

/** 系统提示词里每段都一样、能命中 DeepSeek 前缀缓存的部分：到第一行随段或随时间变的清单（已有需求、已有竞品、问答参考、纠错例子）为止 */
function stablePrefix(system: string): string {
  const cut = system.split("\n").findIndex((l) => /^(已有需求|已有竞品|问答参考|人工改过的例子)/.test(l));
  return cut < 0 ? system : system.split("\n").slice(0, cut).join("\n");
}

async function main() {
  const { values } = parseArgs({
    options: {
      merchant: { type: "string" },
      from: { type: "string" },
      to: { type: "string" },
      sample: { type: "string" },
      "out-tokens": { type: "string" },
      "price-miss": { type: "string" },
      "price-hit": { type: "string" },
      "price-out": { type: "string" },
      segments: { type: "string" },
    },
  });
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (!values.from || !values.to || !day.test(values.from) || !day.test(values.to) || values.from > values.to) {
    console.error("用法：pnpm issues:estimate --from YYYY-MM-DD --to YYYY-MM-DD [--merchant <商户 ID>] [--sample 200] [--out-tokens 150] [--price-miss 1] [--price-hit 0.02] [--price-out <元>] [--segments <段数>]");
    process.exit(2);
  }
  const fromAt = new Date(`${values.from}T00:00:00Z`);
  const toAt = new Date(new Date(`${values.to}T00:00:00Z`).getTime() + 86_400_000);
  const sampleN = Number(values.sample ?? 200);
  const outTokens = Number(values["out-tokens"] ?? 150);
  const priceMiss = Number(values["price-miss"] ?? 1);
  const priceHit = Number(values["price-hit"] ?? 0.02);
  const priceOut = values["price-out"] === undefined ? null : Number(values["price-out"]);

  const merchants = values.merchant
    ? [values.merchant]
    : (await db().select({ id: schema.merchant.id }).from(schema.merchant).where(eq(schema.merchant.status, "active"))).map((m) => m.id);
  const counts = await Promise.all(merchants.map(async (merchantId) => ({ run: { merchantId, fromAt, toAt }, n: await countPending({ merchantId, fromAt, toAt }) })));
  const pending = counts.reduce((s, c) => s + c.n, 0);
  const samples: Array<{ system: number; stable: number; user: number }> = [];
  for (const { run, n } of counts) {
    if (n === 0) continue;
    // 每家按待重提段数的比例分抽样名额，至少 1 段；按 id 的哈希取，结果可复现
    const quota = Math.max(1, Math.round((sampleN * n) / pending));
    const ids = await db()
      .select({ id: schema.segment.id })
      .from(schema.segment)
      .innerJoin(schema.conversation, eq(schema.conversation.id, schema.segment.conversationId))
      .where(pendingWhere(run))
      .orderBy(sql`md5(${schema.segment.id}::text)`)
      .limit(quota);
    for (const { id } of ids) {
      const b = await buildExtraction(id);
      if (b.kind !== "ok") continue;
      const system = b.messages[0].content;
      samples.push({ system: tokensOf(system), stable: tokensOf(stablePrefix(system)), user: tokensOf(b.messages[1].content) });
    }
  }
  const segments = values.segments ? Number(values.segments) : pending;
  if (samples.length === 0) {
    console.log(`范围里待重提 ${pending} 段，没有能抽样的段（没有买家消息或库里没数据），估不出每段 token。`);
    return;
  }
  const avg = (k: keyof (typeof samples)[number]) => samples.reduce((s, x) => s + x[k], 0) / samples.length;
  const inPer = avg("system") + avg("user");
  const stablePer = avg("stable");
  const M = 1_000_000;
  const inTotal = inPer * segments;
  const outTotal = outTokens * segments;
  const noCache = (inTotal / M) * priceMiss;
  const withCache = ((stablePer * segments) / M) * priceHit + (((inPer - stablePer) * segments) / M) * priceMiss;
  const out = priceOut === null ? null : (outTotal / M) * priceOut;
  const fmt = (x: number) => Math.round(x).toLocaleString("en-US");
  console.log(`抽样 ${samples.length} 段（${merchants.length} 个商户），待重提 ${fmt(pending)} 段${values.segments ? `，按 --segments ${fmt(segments)} 段外推` : ""}`);
  console.log(`每段输入约 ${fmt(inPer)} token：系统提示词 ${fmt(avg("system"))}（其中每段相同、可命中缓存的前缀 ${fmt(stablePer)}），对话稿 ${fmt(avg("user"))}；输出按 ${outTokens} token 估`);
  console.log(`合计输入 ${fmt(inTotal)} token，输出 ${fmt(outTotal)} token`);
  console.log(`输入费用：不计缓存 ${noCache.toFixed(2)} 元；前缀全部命中缓存 ${withCache.toFixed(2)} 元（未命中 ${priceMiss} 元 / 百万，命中 ${priceHit} 元 / 百万）`);
  console.log(out === null ? "输出费用：缺输出单价（--price-out，元 / 百万 token），未计" : `输出费用 ${out.toFixed(2)} 元（${priceOut} 元 / 百万）；合计 ${(noCache + out).toFixed(2)} 至 ${(withCache + out).toFixed(2)} 元`);
}

main().finally(() => pool().end());
