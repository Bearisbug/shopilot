// pnpm issues:reextract start --merchant <商户 ID> --from 2026-10-01 --to 2026-12-20 --max-cost 10 --price-miss <元> --price-hit <元> --price-out <元> [--limit 50] [--inline] [--rate 2] [--include-new]
// pnpm issues:reextract resume <运行 ID> [--limit <再跑几段>] [--restart] [--inline] [--rate 2] [--max-cost … 连同三个单价]
// pnpm issues:reextract status [--merchant <商户 ID>] | stop <运行 ID> | sample <运行 ID> [--limit 20]
// 历史重提取：把范围里提取过、版本比当前旧的会话段（没有版本号的也算）按当前提示词重提，会调 DeepSeek、产生费用，先用 issues:estimate 估算。起止日按 UTC 切日、含首尾。
// 费用上限必填，单价单位是元 / 百万 token；按接口返回的用量累计（没返回的按字数估），再跑一段可能超过上限时就停，接着跑时已花的继续算在内。
// --limit 只跑这么多段就停，用 sample 看完提取结果再 resume 跑剩下的。从没提取过的段默认不跑，--include-new 才带上；历史回补的段不跑。
// 默认建运行后交给 Worker 的 issue.reextract 分批跑；--inline 在本进程里跑完（Ctrl-C 后用 resume 接着跑）。
// 生产上在 worker 容器里跑：docker compose exec worker node --import tsx scripts/issues-reextract.ts …（环境变量由容器提供）。
import { and, desc, eq, gte, lt } from "drizzle-orm";
import { parseArgs } from "node:util";
import { ISSUE_EXTRACT_VERSION, ISSUE_PAINS, ISSUE_RETURN_REASONS } from "@/contracts/issues";
import { db, pool, schema } from "@/server/db/client";
import { costOf, countPending, createReextractRun, haltOf, reextractBatch, resumeReextractRun, stopReextractRun, type ReextractRun } from "@/server/issues/reextract";

const USAGE = [
  "用法：pnpm issues:reextract start --merchant <商户 ID> --from YYYY-MM-DD --to YYYY-MM-DD --max-cost <元> --price-miss <元> --price-hit <元> --price-out <元> [--limit <段数>] [--inline] [--rate 2] [--include-new]",
  "  resume <运行 ID> [--limit <再跑几段>] [--restart] [--inline] [--rate 2] | status [--merchant <商户 ID>] | stop <运行 ID> | sample <运行 ID> [--limit 20]",
].join("\n");
const R = schema.issueReextractRun;
const G = schema.segment;

const tokens = (n: number) => n.toLocaleString("en-US");
const spentText = (r: ReextractRun) =>
  `输入 ${tokens(r.inputTokens)}（命中缓存 ${tokens(r.cacheHitTokens)}）、输出 ${tokens(r.outputTokens)} token${r.budget ? `，已花 ${costOf(r, r.budget).toFixed(4)} 元，上限 ${r.budget.maxCost} 元` : ""}`;
const countText = (r: ReextractRun) => `成功 ${r.done}，无买家消息 ${r.noBuyer}，失败 ${r.failed}`;
const HALT = { limit: "这一小批跑满了，看过结果后用 resume 接着跑", budget: "快到费用上限，已停" } as const;

async function runOf(id: string): Promise<ReextractRun> {
  const [run] = await db().select().from(R).where(eq(R.id, id));
  if (!run) throw new Error(`没有运行 ${id}`);
  return run;
}

async function inline(runId: string, perSecond: number) {
  for (;;) {
    const status = await reextractBatch(runId, { perSecond });
    const run = await runOf(runId);
    const halt = status === "stopped" ? haltOf(run) : null;
    console.log(`${new Date().toISOString()} ${status}：${countText(run)}；${spentText(run)}${halt ? `。${HALT[halt]}` : ""}`);
    if (status !== "running") return;
  }
}

/** 最近提取的几段：核对质量用，买家原话会打在终端里 */
async function sample(run: ReextractRun, n: number) {
  const rows = await db()
    .select({ id: G.id, summary: G.issueSummary, facets: G.issueFacets })
    .from(G)
    .where(and(eq(G.merchantId, run.merchantId), gte(G.startedAt, run.fromAt), lt(G.startedAt, run.toAt), eq(G.issueExtractVersion, ISSUE_EXTRACT_VERSION), gte(G.issueExtractedAt, run.createdAt)))
    .orderBy(desc(G.issueExtractedAt))
    .limit(n);
  for (const { id, summary, facets: f } of rows) {
    const parts = [
      ...(f?.pains ?? []).map((p) => `痛点 ${ISSUE_PAINS.find((x) => x.code === p.code)?.name}「${p.quote}」`),
      ...(f?.words ?? []).map((w) => `原词「${w.text}」${w.zh ? `（${w.zh}）` : ""}`),
      ...(f?.conditions ?? []).map((c) => `条件 ${c.name}「${c.quote}」`),
      ...(f?.returnReason ? [`退换原因 ${ISSUE_RETURN_REASONS.find((x) => x.code === f.returnReason!.code)?.name}「${f.returnReason.quote}」`] : []),
    ];
    console.log(`${id} ${summary ?? "（无总结）"}\n  ${parts.length ? parts.join("\n  ") : "四项都没有"}`);
  }
}

async function main() {
  const text = { type: "string" } as const;
  const flag = { type: "boolean" } as const;
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { merchant: text, from: text, to: text, rate: text, limit: text, "max-cost": text, "price-miss": text, "price-hit": text, "price-out": text, inline: flag, restart: flag, "include-new": flag },
  });
  const [cmd, runId] = positionals;
  const positive = (k: "rate" | "limit" | "max-cost" | "price-miss" | "price-hit" | "price-out") => {
    if (values[k] === undefined) return undefined;
    const n = Number(values[k]);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`--${k} 要是正数`);
    return n;
  };
  const perSecond = positive("rate") ?? 2;
  const limit = positive("limit");
  if (limit !== undefined && !Number.isInteger(limit)) throw new Error("--limit 要是整数");
  const [maxCost, miss, hit, out] = [positive("max-cost"), positive("price-miss"), positive("price-hit"), positive("price-out")];
  const budget = maxCost !== undefined && miss !== undefined && hit !== undefined && out !== undefined ? { maxCost, miss, hit, out } : undefined;
  if (!budget && [maxCost, miss, hit, out].some((x) => x !== undefined)) throw new Error("--max-cost、--price-miss、--price-hit、--price-out 要一起给");
  if (cmd === "start") {
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if (!budget || !values.merchant || !values.from || !values.to || !day.test(values.from) || !day.test(values.to) || values.from > values.to) {
      console.error(USAGE);
      process.exit(2);
    }
    const from = new Date(`${values.from}T00:00:00Z`);
    const to = new Date(new Date(`${values.to}T00:00:00Z`).getTime() + 86_400_000);
    const includeNew = values["include-new"] ?? false;
    const pending = await countPending({ merchantId: values.merchant, fromAt: from, toAt: to, includeNew });
    const run = await createReextractRun({ merchantId: values.merchant, from, to, queue: !values.inline, limit, budget, includeNew });
    console.log(`运行 ${run.id}：${values.from} 至 ${values.to}（UTC），待重提 ${pending} 段${limit ? `，先跑 ${limit} 段` : ""}，费用上限 ${budget.maxCost} 元${values.inline ? "，本进程里跑" : "，已交给 Worker"}`);
    if (values.inline) await inline(run.id, perSecond);
  } else if (cmd === "resume" && runId) {
    if (!budget && !(await runOf(runId)).budget) throw new Error("这次运行没有费用上限，接着跑要给 --max-cost 和三个单价");
    await resumeReextractRun(runId, { restart: values.restart, queue: !values.inline, limit, budget });
    console.log(`运行 ${runId} 接着跑${values.restart ? "（游标清零，失败的段会再试）" : ""}`);
    if (values.inline) await inline(runId, perSecond);
  } else if (cmd === "stop" && runId) {
    await stopReextractRun(runId);
    console.log(`运行 ${runId} 已标记停止，正在跑的这一批做完后停`);
  } else if (cmd === "sample" && runId) {
    await sample(await runOf(runId), limit ?? 20);
  } else if (cmd === "status") {
    const rows = await db()
      .select()
      .from(R)
      .where(values.merchant ? eq(R.merchantId, values.merchant) : undefined)
      .orderBy(desc(R.createdAt))
      .limit(20);
    for (const r of rows) {
      const left = r.status === "done" ? 0 : await countPending(r);
      const halt = r.status === "stopped" ? haltOf(r) : null;
      console.log(`${r.id} ${r.status} 商户 ${r.merchantId} ${r.fromAt.toISOString().slice(0, 10)}–${r.toAt.toISOString().slice(0, 10)}：${countText(r)}，还剩 ${left}；${spentText(r)}${halt ? `。${HALT[halt]}` : ""}`);
    }
  } else {
    console.error(USAGE);
    process.exit(2);
  }
}

main().finally(() => pool().end());
