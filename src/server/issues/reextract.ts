// 历史重提取：提示词升级（ISSUE_EXTRACT_VERSION）后，按商户、时间段把旧版提取的会话段用新提示词重提。
// 一次运行一行 issue_reextract_run；Worker 任务 issue.reextract 每次处理一批、推进游标、记数，没处理完就排下一批。
// 只挑 issue_extract_version 不是当前版本的段：停了接着跑、重跑、和定时补扫同时跑，都不会重复调 AI。失败的段版本不变，重置游标再跑一次会再试。
import { and, asc, eq, gte, isNull, lt, ne, or, sql } from "drizzle-orm";
import { ISSUE_EXTRACT_VERSION } from "@/contracts/issues";
import { db, schema } from "@/server/db/client";
import { enqueue } from "@/server/jobs/boss";
import { extractIssue, lastBuyerAt } from "./extract";

const G = schema.segment;
const R = schema.issueReextractRun;
/** 每批段数、默认每秒处理的段数（DeepSeek 并发与费用都按它控） */
export const REEXTRACT_BATCH = 50;
const DEFAULT_PER_SECOND = 2;

export type ReextractRun = typeof R.$inferSelect;

/** 这次运行范围里还没用当前版本提取的段（不含回补段、达人会话、没有买家消息的段）；after 是游标 */
export function pendingWhere(run: Pick<ReextractRun, "merchantId" | "fromAt" | "toAt">, after?: { startedAt: Date; id: string } | null) {
  return and(
    eq(G.merchantId, run.merchantId),
    eq(schema.conversation.buyerKind, "buyer"),
    eq(G.backfilled, false),
    gte(G.startedAt, run.fromAt),
    lt(G.startedAt, run.toAt),
    sql`${lastBuyerAt} is not null`,
    or(isNull(G.issueExtractVersion), ne(G.issueExtractVersion, ISSUE_EXTRACT_VERSION)),
    after ? sql`(${G.startedAt}, ${G.id}) > (${after.startedAt}, ${after.id})` : undefined,
  );
}

/** 范围里还要重提的段数 */
export async function countPending(run: Pick<ReextractRun, "merchantId" | "fromAt" | "toAt">): Promise<number> {
  const [r] = await db().select({ n: sql<number>`count(*)::int` }).from(G).innerJoin(schema.conversation, eq(schema.conversation.id, G.conversationId)).where(pendingWhere(run));
  return r.n;
}

/** 建一次运行；queue = false 时只建不排任务（脚本在本进程里跑） */
export async function createReextractRun(input: { merchantId: string; from: Date; to: Date; queue?: boolean }): Promise<ReextractRun> {
  const [run] = await db().insert(R).values({ merchantId: input.merchantId, fromAt: input.from, toAt: input.to }).returning();
  if (input.queue !== false) await enqueue("issue.reextract", { runId: run.id }, { singletonKey: run.id });
  return run;
}

/** 停：当前这一批做完后不再排下一批 */
export async function stopReextractRun(runId: string): Promise<void> {
  await db().update(R).set({ status: "stopped", updatedAt: new Date() }).where(and(eq(R.id, runId), ne(R.status, "done")));
}

/** 接着跑：从游标继续；restart 时游标清零，把之前失败的段再试一遍（已是新版的段不会再挑出来） */
export async function resumeReextractRun(runId: string, opts: { restart?: boolean; queue?: boolean } = {}): Promise<void> {
  await db()
    .update(R)
    .set({ status: "queued", updatedAt: new Date(), finishedAt: null, ...(opts.restart ? { cursorStartedAt: null, cursorId: null } : {}) })
    .where(eq(R.id, runId));
  if (opts.queue !== false) await enqueue("issue.reextract", { runId }, { singletonKey: runId });
}

/**
 * 处理一批：按开始时间、id 从游标往后取 REEXTRACT_BATCH 段，逐段提取（按 perSecond 限速），每段做完就推进游标并记数，
 * 中途进程退出下次从最后做完的那段之后接着做。返回这一批后的状态；还有剩的返回 running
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
  for (const r of rows) {
    const t0 = Date.now();
    const res = await extract(r.id);
    const field = res === "done" ? R.done : res === "no_buyer" ? R.noBuyer : R.failed;
    const key = res === "done" ? "done" : res === "no_buyer" ? "noBuyer" : "failed";
    await db()
      .update(R)
      .set({ cursorStartedAt: r.startedAt, cursorId: r.id, [key]: sql`${field} + 1`, updatedAt: new Date() })
      .where(eq(R.id, runId));
    const wait = gap - (Date.now() - t0);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  }
  if (rows.length < REEXTRACT_BATCH) {
    await db().update(R).set({ status: "done", finishedAt: new Date(), updatedAt: new Date() }).where(and(eq(R.id, runId), ne(R.status, "stopped")));
    return "done";
  }
  const [after2] = await db().select({ status: R.status }).from(R).where(eq(R.id, runId)).limit(1);
  return after2.status;
}

/** Worker 任务 issue.reextract：做一批，还没完且没被停就排下一批 */
export async function reextractJob(data: Record<string, unknown>): Promise<void> {
  const runId = typeof data.runId === "string" ? data.runId : "";
  if (!runId) return;
  const status = await reextractBatch(runId);
  console.log(JSON.stringify({ t: new Date().toISOString(), level: "info", msg: "issue reextract batch", runId, status }));
  if (status === "running") await enqueue("issue.reextract", { runId }, { singletonKey: runId });
}
