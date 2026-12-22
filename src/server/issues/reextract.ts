// 历史重提取：提示词升级（ISSUE_EXTRACT_VERSION）后，按商户、时间段把旧版提取的会话段用新提示词重提。
// 一次运行一行 issue_reextract_run；Worker 任务 issue.reextract 或脚本的 --inline 每次处理一批、推进游标、记数和用量，没处理完就排下一批。
// 只挑提取过、版本不是当前版本的段（没有版本号的最早一版也算）：停了接着跑、重跑、和定时补扫同时跑，都不会重复调 AI。失败的段版本不变，重置游标再跑一次会再试。
// 从没提取过的段默认不跑（includeNew 才带上）；历史回补的段任何时候都不跑。
import { and, asc, eq, gte, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { ISSUE_EXTRACT_VERSION } from "@/contracts/issues";
import type { AiUsage, ChatMessage } from "@/server/ai/client";
import { db, schema } from "@/server/db/client";
import { enqueue } from "@/server/jobs/boss";
import { extractIssue, lastBuyerAt } from "./extract";

const G = schema.segment;
const R = schema.issueReextractRun;
/** 每批段数、默认每秒处理的段数（DeepSeek 并发与费用都按它控） */
export const REEXTRACT_BATCH = 50;
const DEFAULT_PER_SECOND = 2;

export type ReextractRun = typeof R.$inferSelect;
type Budget = NonNullable<ReextractRun["budget"]>;
type Tokens = Pick<ReextractRun, "inputTokens" | "cacheHitTokens" | "outputTokens">;

const HAN = /[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/u;
/** DeepSeek 文档给的折算：1 个中文字符约 0.6 token，1 个英文字符约 0.3 token */
export function tokensOf(text: string): number {
  let n = 0;
  for (const ch of text) n += HAN.test(ch) ? 0.6 : 0.3;
  return n;
}

/** 用量折成元：输入里命中缓存的和没命中的单价不同 */
export const costOf = (t: Tokens, b: Budget) => ((t.inputTokens - t.cacheHitTokens) * b.miss + t.cacheHitTokens * b.hit + t.outputTokens * b.out) / 1_000_000;
/** 下一段最多可能花多少：按这么多 token 预留，保证停下时不超过上限 */
const RESERVE: Tokens = { inputTokens: 6000, cacheHitTokens: 0, outputTokens: 1100 };
/** 超时、出错时接口不返回用量，但可能已经计费：输入按字数估、不算命中缓存，输出按上限估 */
const guess = (messages: ChatMessage[]): AiUsage => ({ inputTokens: Math.ceil(messages.reduce((n, m) => n + tokensOf(m.content), 0)), cacheHitTokens: 0, outputTokens: RESERVE.outputTokens });

/** 该停了没有：limit 是跑满了这一小批，budget 是再跑一段可能超过费用上限 */
export function haltOf(run: Tokens & Pick<ReextractRun, "done" | "failed" | "noBuyer" | "stopAfter" | "budget">): "limit" | "budget" | null {
  if (run.stopAfter !== null && run.done + run.failed + run.noBuyer >= run.stopAfter) return "limit";
  if (run.budget && costOf(run, run.budget) + costOf(RESERVE, run.budget) > run.budget.maxCost) return "budget";
  return null;
}

/** 这次运行范围里还没用当前版本提取的段（不含回补段、达人会话、没有买家消息的段；没提取过的看 includeNew）；after 是游标 */
export function pendingWhere(run: Pick<ReextractRun, "merchantId" | "fromAt" | "toAt"> & { includeNew?: boolean }, after?: { startedAt: Date; id: string } | null) {
  return and(
    eq(G.merchantId, run.merchantId),
    eq(schema.conversation.buyerKind, "buyer"),
    eq(G.backfilled, false),
    gte(G.startedAt, run.fromAt),
    lt(G.startedAt, run.toAt),
    sql`${lastBuyerAt} is not null`,
    run.includeNew ? undefined : isNotNull(G.issueExtractedAt),
    or(isNull(G.issueExtractVersion), ne(G.issueExtractVersion, ISSUE_EXTRACT_VERSION)),
    after ? sql`(${G.startedAt}, ${G.id}) > (${after.startedAt}, ${after.id})` : undefined,
  );
}

/** 范围里还要重提的段数 */
export async function countPending(run: Parameters<typeof pendingWhere>[0]): Promise<number> {
  const [r] = await db().select({ n: sql<number>`count(*)::int` }).from(G).innerJoin(schema.conversation, eq(schema.conversation.id, G.conversationId)).where(pendingWhere(run));
  return r.n;
}

/** 建一次运行；queue = false 时只建不排任务（脚本在本进程里跑） */
export async function createReextractRun(input: { merchantId: string; from: Date; to: Date; queue?: boolean; limit?: number; budget?: Budget; includeNew?: boolean }): Promise<ReextractRun> {
  const [run] = await db().insert(R).values({ merchantId: input.merchantId, fromAt: input.from, toAt: input.to, stopAfter: input.limit ?? null, budget: input.budget ?? null, includeNew: input.includeNew ?? false }).returning();
  if (input.queue !== false) await enqueue("issue.reextract", { runId: run.id }, { singletonKey: run.id });
  return run;
}

/** 停：当前这一批做完后不再排下一批 */
export async function stopReextractRun(runId: string): Promise<void> {
  await db().update(R).set({ status: "stopped", updatedAt: new Date() }).where(and(eq(R.id, runId), ne(R.status, "done")));
}

/**
 * 接着跑：从游标继续；restart 时游标清零，把之前失败的段再试一遍（已是新版的段不会再挑出来）。
 * limit 是这一次再跑几段，不给就跑到底；budget 不给沿用原来的，已花的一直累计
 */
export async function resumeReextractRun(runId: string, opts: { restart?: boolean; queue?: boolean; limit?: number; budget?: Budget } = {}): Promise<void> {
  await db()
    .update(R)
    .set({ status: "queued", updatedAt: new Date(), finishedAt: null, stopAfter: opts.limit === undefined ? null : sql`${R.done} + ${R.failed} + ${R.noBuyer} + ${opts.limit}`, ...(opts.budget ? { budget: opts.budget } : {}), ...(opts.restart ? { cursorStartedAt: null, cursorId: null } : {}) })
    .where(eq(R.id, runId));
  if (opts.queue !== false) await enqueue("issue.reextract", { runId }, { singletonKey: runId });
}

/**
 * 处理一批：按开始时间、id 从游标往后取 REEXTRACT_BATCH 段，逐段提取（按 perSecond 限速），每段做完就推进游标并记数，
 * 中途进程退出下次从最后做完的那段之后接着做。跑满 stopAfter 或快到费用上限时停下、状态记 stopped。返回这一批后的状态；还有剩的返回 running
 */
export async function reextractBatch(runId: string, opts: { perSecond?: number; extract?: typeof extractIssue } = {}): Promise<ReextractRun["status"] | "missing"> {
  const [run] = await db().select().from(R).where(eq(R.id, runId)).limit(1);
  if (!run) return "missing";
  if (run.status === "stopped" || run.status === "done") return run.status;
  await db().update(R).set({ status: "running", updatedAt: new Date() }).where(eq(R.id, runId));
  const after = run.cursorStartedAt && run.cursorId ? { startedAt: run.cursorStartedAt, id: run.cursorId } : null;
  const rows = await db()
    .select({ id: G.id, startedAt: G.startedAt })
    .from(G)
    .innerJoin(schema.conversation, eq(schema.conversation.id, G.conversationId))
    .where(pendingWhere(run, after))
    .orderBy(asc(G.startedAt), asc(G.id))
    .limit(REEXTRACT_BATCH);
  const gap = 1000 / Math.max(0.1, opts.perSecond ?? DEFAULT_PER_SECOND);
  const extract = opts.extract ?? extractIssue;
  let at = run;
  for (const r of rows) {
    if (haltOf(at)) return halt(runId);
    const t0 = Date.now();
    const spent: AiUsage[] = [];
    const res = await extract(r.id, new Date(), (messages, usage) => spent.push(usage ?? guess(messages)));
    const add = (k: keyof AiUsage) => spent.reduce((n, u) => n + u[k], 0);
    const field = res === "done" ? R.done : res === "no_buyer" ? R.noBuyer : R.failed;
    const key = res === "done" ? "done" : res === "no_buyer" ? "noBuyer" : "failed";
    [at] = await db()
      .update(R)
      .set({
        cursorStartedAt: r.startedAt,
        cursorId: r.id,
        [key]: sql`${field} + 1`,
        inputTokens: sql`${R.inputTokens} + ${add("inputTokens")}`,
        cacheHitTokens: sql`${R.cacheHitTokens} + ${add("cacheHitTokens")}`,
        outputTokens: sql`${R.outputTokens} + ${add("outputTokens")}`,
        updatedAt: new Date(),
      })
      .where(eq(R.id, runId))
      .returning();
    const wait = gap - (Date.now() - t0);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  }
  if (rows.length < REEXTRACT_BATCH) {
    await db().update(R).set({ status: "done", finishedAt: new Date(), updatedAt: new Date() }).where(and(eq(R.id, runId), ne(R.status, "stopped")));
    return "done";
  }
  if (haltOf(at)) return halt(runId);
  const [after2] = await db().select({ status: R.status }).from(R).where(eq(R.id, runId)).limit(1);
  return after2.status;
}

async function halt(runId: string): Promise<"stopped"> {
  await db().update(R).set({ status: "stopped", updatedAt: new Date() }).where(eq(R.id, runId));
  return "stopped";
}

/** Worker 任务 issue.reextract：做一批，还没完且没被停就排下一批 */
export async function reextractJob(data: Record<string, unknown>): Promise<void> {
  const runId = typeof data.runId === "string" ? data.runId : "";
  if (!runId) return;
  const status = await reextractBatch(runId);
  console.log(JSON.stringify({ t: new Date().toISOString(), level: "info", msg: "issue reextract batch", runId, status }));
  if (status === "running") await enqueue("issue.reextract", { runId }, { singletonKey: runId });
}
