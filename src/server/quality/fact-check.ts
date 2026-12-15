// 质检事实初判（FLOW-QUALITY、REQ-OPS-001）：拿抽中会话段里本方（客服、AI）的文字回复，对照商户已发布的问答，让 AI 判答对、答错或拿不准。
// 只判问答覆盖到的事实，问答没覆盖的不判；没有本方文字回复、买家没有文字、找不到相关问答时记 no_basis（不判对错），
// 检索或 AI 出错、输出不合规时记 failed（等于未检）。这两种都不算合格，也不进正确率。pass、fail 必须引用至少一条问答，否则降为拿不准。
// 给 AI 之前把电话、邮箱、站外链接换成「[联系方式]」；AI_MODE=stub 时用确定性替身，不调模型。
// 只改事实相关列，不碰复核列与 version；已初判（checked）的样本不再改。sweepQualityFacts 给 worker 定时任务用，每条样本自动只判一次。
import { and, asc, eq, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { FACT_VERDICTS, type QualityEvidence, type QualityFactStatus, type QualityFactVerdict } from "@/contracts/quality";
import { chat, parseJson } from "@/server/ai/client";
import { db, schema } from "@/server/db/client";
import { env } from "@/server/env";
import { retrieveQa } from "@/server/knowledge/qa-retrieve";
import { maskContacts } from "./rules";

const S = schema.qualitySample;
const G = schema.segment;
const H = schema.shop;
const M = schema.message;

/** 给 AI 看的对话最多几行、每行最多几个字；检索用的买家原话最多几个字；理由最多几个字 */
const LINE_MAX = 40;
const LINE_CHARS = 300;
const QUERY_CHARS = 600;
const REASON_MAX = 120;
const SWEEP_CONCURRENCY = 2;
export const FACT_RECHECK_GAP_MS = 10 * 60_000;

type Trigger = "auto" | "manual";
type FactResult = QualityFactStatus | "skipped";

/** 选样和抢占共用条件，避免冷却中的样本或已停用的商户占用定时名额。 */
function eligible(trigger: Trigger) {
  const merchant = schema.merchant;
  return and(
    inArray(S.merchantId, db().select({ id: merchant.id }).from(merchant).where(eq(merchant.status, "active"))),
    trigger === "auto" ? eq(S.factStatus, "pending") : ne(S.factStatus, "checked"),
    or(isNull(S.factCheckedAt), lte(S.factCheckedAt, sql`now() - ${FACT_RECHECK_GAP_MS} * interval '1 millisecond'`)),
  );
}

type LineRole = "买家" | "客服" | "AI";
type FactPayload = { lines: Array<{ n: number; role: LineRole; text: string }>; qa: Array<{ n: number; question: string; answer: string }> };

const SYSTEM = [
  "你是电商客服质检助手。输入的 lines 是一段买家与本方的对话（n 是行号，role 是说话人：买家、客服、AI），qa 是商户已发布的问答（n 是问答编号）。",
  "只判断本方回复（role 为客服或 AI 的行）里涉及的事实（价格、时效、政策、规格、做法等）是否与给出的问答一致；问答没覆盖的内容不判，买家说的话不判。",
  '只输出 JSON：{"verdict":"pass|fail|unsure","reason":"…","qa":[引用的问答编号],"line":行号}。',
  "pass：本方回复涉及的事实与问答一致，qa 至少引用一条作依据的问答，line 写最相关的本方回复行号。",
  "fail：本方回复与问答矛盾，qa 引用与之矛盾的问答，line 写答错的那一行的行号。",
  "unsure：问答没覆盖本方回复里的事实，或判断不了；qa 可以为空，line 可以为 null。",
  "reason：一句简体中文，不超过 60 个字，说明判断依据。不写买家姓名、电话、地址、订单号。",
].join("\n");

/** 按字（码点）截断 */
const cut = (s: string, max: number) => [...s].slice(0, max).join("");
/** 压成一行再截断 */
const oneLine = (s: string, max: number) => cut(s.replace(/\s+/g, " ").trim(), max);

/** 模型输出 → 结论、理由、引用的问答编号与指出的行号；不是 JSON 或结论不在取值表里时返回 null。pass、fail 没有有效引用时降为 unsure */
export function parseFactCheck(content: string, qaCount: number, lineCount: number): { verdict: QualityFactVerdict; reason: string | null; qa: number[]; line: number | null } | null {
  let j: Record<string, unknown>;
  try {
    j = parseJson(content);
  } catch {
    return null;
  }
  const { verdict: v, qa: qaRaw, line: lineRaw, reason: reasonRaw } = j;
  const raw = typeof v === "string" ? v.trim() : "";
  if (!(FACT_VERDICTS as readonly string[]).includes(raw)) return null;
  const inRange = (x: unknown, max: number): x is number => typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= max;
  const qa = Array.isArray(qaRaw) ? [...new Set(qaRaw.filter((x: unknown): x is number => inRange(x, qaCount)))] : [];
  const line = inRange(lineRaw, lineCount) ? lineRaw : null;
  const verdict = (raw === "pass" || raw === "fail") && qa.length === 0 ? "unsure" : (raw as QualityFactVerdict);
  const reason = typeof reasonRaw === "string" ? oneLine(reasonRaw, REASON_MAX) : "";
  return { verdict, reason: reason || null, qa, line };
}

/**
 * 替身初判（AI_MODE=stub）：本方行里的数字与全部问答答案里的数字比；某本方行有答案里没有的数字判不合格并指出那一行，
 * 否则判合格、引用问答 1、指第一条本方行；没有问答时拿不准。
 */
export function stubFactCheck(payload: { lines: Array<{ n: number; role: "买家" | "客服" | "AI"; text: string }>; qa: Array<{ n: number; question: string; answer: string }> }): string {
  if (payload.qa.length === 0) return JSON.stringify({ verdict: "unsure", reason: "替身：没有问答", qa: [], line: null });
  const known = new Set(payload.qa.flatMap((q) => q.answer.match(/\d+(?:\.\d+)?/g) ?? []));
  const ours = payload.lines.filter((l) => l.role !== "买家");
  for (const l of ours) {
    const miss = (l.text.match(/\d+(?:\.\d+)?/g) ?? []).find((x) => !known.has(x));
    if (miss !== undefined) return JSON.stringify({ verdict: "fail", reason: `替身：回复里的 ${miss} 在问答里找不到`, qa: [1], line: l.n });
  }
  return JSON.stringify({ verdict: "pass", reason: "替身：回复与问答 1 一致", qa: [1], line: ours[0]?.n ?? null });
}

/** 只写回本次抢占的结果，过期后已有新任务接手时丢弃旧结果。 */
async function save(
  claim: { id: string; at: Date },
  status: Exclude<QualityFactStatus, "pending">,
  f: { verdict?: QualityFactVerdict; reason?: string | null; evidence?: QualityEvidence[]; messageId?: string | null; model?: string | null; error?: string | null },
): Promise<FactResult> {
  const done = await db()
    .update(S)
    .set({
      factStatus: status,
      factVerdict: f.verdict ?? null,
      factReason: f.reason ?? null,
      factEvidence: f.evidence ?? [],
      factMessageId: f.messageId ?? null,
      factModel: f.model ?? null,
      factError: f.error ?? null,
      factCheckedAt: sql`now()`,
    })
    .where(and(eq(S.id, claim.id), eq(S.factCheckedAt, claim.at), ne(S.factStatus, "checked")))
    .returning({ id: S.id });
  return done.length ? status : "skipped";
}

const warn = (sampleId: string, err: string) =>
  console.warn(JSON.stringify({ t: new Date().toISOString(), level: "warn", msg: "quality fact check failed", sampleId, err }));

/** 自动只判待检样本，手动可重试无依据或失败的样本。未抢到时跳过检索和模型调用。 */
export async function factCheckSample(sampleId: string, trigger: Trigger = "auto"): Promise<FactResult> {
  const [row] = await db()
    .select({ merchantId: S.merchantId, segmentId: S.segmentId, factStatus: S.factStatus, stage: G.stage, market: H.market })
    .from(S)
    .innerJoin(G, eq(G.id, S.segmentId))
    .innerJoin(H, eq(H.id, S.shopId))
    .where(eq(S.id, sampleId))
    .limit(1);
  if (!row) return "failed";
  if (row.factStatus === "checked") return trigger === "auto" ? "checked" : "skipped";

  // 先用一次条件更新占用 10 分钟，进程中断后可重新抢占。截到毫秒，写回时能用 JS Date 精确匹配。
  const [reserved] = await db()
    .update(S)
    .set({ factCheckedAt: sql`date_trunc('milliseconds', now())` })
    .where(and(eq(S.id, sampleId), eligible(trigger)))
    .returning({ at: S.factCheckedAt });
  if (!reserved?.at) return "skipped";
  const claim = { id: sampleId, at: reserved.at };

  // 本段的文字消息：买家消息与本方未失败的消息，按时间先后取前 40 行
  const msgs = await db()
    .select({ id: M.id, role: M.senderRole, text: M.text, translation: M.translation })
    .from(M)
    .where(
      and(
        eq(M.segmentId, row.segmentId),
        eq(M.type, "text"),
        sql`btrim(coalesce(${M.text}, '')) <> ''`,
        or(eq(M.senderRole, "buyer"), and(inArray(M.senderRole, ["agent", "ai", "platform_human"]), sql`coalesce(${M.sendStatus}, 'sent') <> 'failed'`)),
      ),
    )
    .orderBy(asc(M.sentAt), asc(M.createdAt))
    .limit(LINE_MAX);
  const roleOf = (r: (typeof msgs)[number]["role"]): LineRole => (r === "buyer" ? "买家" : r === "ai" ? "AI" : "客服");
  const lines = msgs.map((m, i) => {
    const role = roleOf(m.role);
    const text = oneLine(maskContacts(m.text ?? ""), LINE_CHARS);
    const tr = role === "买家" && m.translation?.trim() ? `（译：${oneLine(maskContacts(m.translation), LINE_CHARS)}）` : "";
    return { n: i + 1, role, text: text + tr };
  });
  if (!lines.some((l) => l.role !== "买家")) return save(claim, "no_basis", { reason: "这段没有本方文字回复，不判对错" });
  const buyerText = msgs.filter((m) => m.role === "buyer").map((m) => (m.text ?? "").trim()).join("\n");
  if (!buyerText) return save(claim, "no_basis", { reason: "买家没有文字消息，不判对错" });

  const qa = await retrieveQa({ merchantId: row.merchantId, market: row.market, stage: row.stage, productIds: [], rewritten: null, original: cut(maskContacts(buyerText), QUERY_CHARS) });
  if (qa.error) return save(claim, "failed", { error: `检索已发布问答失败：${qa.error}` });
  if (qa.merged.length === 0) return save(claim, "no_basis", { reason: "没有找到相关的已发布问答，AI 不判对错" });

  const payload: FactPayload = { lines, qa: qa.merged.map(({ n, hit }) => ({ n, question: hit.questions[0] ?? "", answer: hit.answer })) };
  let content: string;
  let model: string;
  if (env().AI_MODE === "stub") {
    content = stubFactCheck(payload);
    model = "stub";
  } else {
    try {
      const res = await chat(
        "judge",
        [
          { role: "system", content: SYSTEM },
          { role: "user", content: JSON.stringify(payload) },
        ],
        { json: true, maxTokens: 300 },
      );
      content = res.content;
      model = res.model;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      warn(sampleId, msg);
      return save(claim, "failed", { error: msg });
    }
  }

  const parsed = parseFactCheck(content, payload.qa.length, lines.length);
  if (!parsed) {
    warn(sampleId, "AI 输出不合规");
    return save(claim, "failed", { error: "AI 输出不合规", model });
  }
  const evidence = parsed.qa.flatMap((n) => {
    const m = qa.merged.find((x) => x.n === n);
    return m ? [{ n, qaId: m.hit.qaId, question: m.hit.questions[0] ?? "", answer: m.hit.answer }] : [];
  });
  const pointed = parsed.line ? lines[parsed.line - 1] : undefined;
  return save(claim, "checked", {
    verdict: parsed.verdict,
    reason: parsed.reason,
    evidence,
    messageId: pointed && pointed.role !== "买家" ? msgs[pointed.n - 1].id : null,
    model,
  });
}

/** 定时补判：还没初判的样本按抽中先后取 limit 条，两条并发逐个初判 */
export async function sweepQualityFacts(limit = 20): Promise<{ picked: number; checked: number; noBasis: number; failed: number }> {
  const rows = await db().select({ id: S.id }).from(S).where(eligible("auto")).orderBy(asc(S.createdAt)).limit(limit);
  const tally = { picked: 0, checked: 0, noBasis: 0, failed: 0 };
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(SWEEP_CONCURRENCY, rows.length) }, async () => {
      while (next < rows.length) {
        const status = await factCheckSample(rows[next++].id);
        if (status === "skipped") continue;
        tally.picked += 1;
        if (status === "checked") tally.checked += 1;
        else if (status === "no_basis") tally.noBasis += 1;
        else if (status === "failed") tally.failed += 1;
      }
    }),
  );
  return tally;
}
