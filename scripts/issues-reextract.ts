// pnpm issues:reextract start --merchant <商户 ID> --from 2026-10-01 --to 2026-12-20 [--inline] [--rate 2]
// pnpm issues:reextract status [--merchant <商户 ID>] | stop <运行 ID> | resume <运行 ID> [--restart] [--inline]
// 历史重提取：把范围里旧版提取的会话段按当前提示词重提（会调 DeepSeek、产生费用，先用 issues:estimate 估算）。起止日按 UTC 切日、含首尾。
// 默认建运行后交给 Worker 的 issue.reextract 分批跑；--inline 在本进程里跑完（Ctrl-C 后用 resume 接着跑）。
// 生产上在 worker 容器里跑：npx tsx scripts/issues-reextract.ts …（环境变量由容器提供）。
import { desc, eq } from "drizzle-orm";
import { parseArgs } from "node:util";
import { db, pool, schema } from "@/server/db/client";
import { countPending, createReextractRun, reextractBatch, resumeReextractRun, stopReextractRun } from "@/server/issues/reextract";

const USAGE = "用法：pnpm issues:reextract start --merchant <商户 ID> --from YYYY-MM-DD --to YYYY-MM-DD [--inline] [--rate 2] | status [--merchant <商户 ID>] | stop <运行 ID> | resume <运行 ID> [--restart] [--inline] [--rate 2]";

async function inline(runId: string, perSecond: number) {
  for (;;) {
    const status = await reextractBatch(runId, { perSecond });
    const [run] = await db().select().from(schema.issueReextractRun).where(eq(schema.issueReextractRun.id, runId));
    console.log(`${new Date().toISOString()} ${status}：成功 ${run.done}，无买家消息 ${run.noBuyer}，失败 ${run.failed}`);
    if (status !== "running") return;
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { merchant: { type: "string" }, from: { type: "string" }, to: { type: "string" }, rate: { type: "string" }, inline: { type: "boolean" }, restart: { type: "boolean" } },
  });
  const [cmd, runId] = positionals;
  const perSecond = values.rate ? Number(values.rate) : 2;
  if (!Number.isFinite(perSecond) || perSecond <= 0) throw new Error("--rate 要是正数");
  const R = schema.issueReextractRun;
  if (cmd === "start") {
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if (!values.merchant || !values.from || !values.to || !day.test(values.from) || !day.test(values.to) || values.from > values.to) {
      console.error(USAGE);
      process.exit(2);
    }
    const from = new Date(`${values.from}T00:00:00Z`);
    const to = new Date(new Date(`${values.to}T00:00:00Z`).getTime() + 86_400_000);
    const pending = await countPending({ merchantId: values.merchant, fromAt: from, toAt: to });
    const run = await createReextractRun({ merchantId: values.merchant, from, to, queue: !values.inline });
    console.log(`运行 ${run.id}：${values.from} 至 ${values.to}（UTC），待重提 ${pending} 段${values.inline ? "，本进程里跑" : "，已交给 Worker"}`);
    if (values.inline) await inline(run.id, perSecond);
  } else if (cmd === "resume" && runId) {
    await resumeReextractRun(runId, { restart: values.restart, queue: !values.inline });
    console.log(`运行 ${runId} 接着跑${values.restart ? "（游标清零，失败的段会再试）" : ""}`);
    if (values.inline) await inline(runId, perSecond);
  } else if (cmd === "stop" && runId) {
    await stopReextractRun(runId);
    console.log(`运行 ${runId} 已标记停止，正在跑的这一批做完后停`);
  } else if (cmd === "status") {
    const rows = await db()
      .select()
      .from(R)
      .where(values.merchant ? eq(R.merchantId, values.merchant) : undefined)
      .orderBy(desc(R.createdAt))
      .limit(20);
    for (const r of rows) {
      const left = r.status === "done" ? 0 : await countPending(r);
      console.log(`${r.id} ${r.status} 商户 ${r.merchantId} ${r.fromAt.toISOString().slice(0, 10)}–${r.toAt.toISOString().slice(0, 10)}：成功 ${r.done}，无买家消息 ${r.noBuyer}，失败 ${r.failed}，还剩 ${left}`);
    }
  } else {
    console.error(USAGE);
    process.exit(2);
  }
}

main().finally(() => pool().end());
