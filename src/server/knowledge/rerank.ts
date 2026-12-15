// SAG2 出稿候选判分（§12.8「判分与回退」）：资料、问答、经验卡各自扩大候选后，分别交给 TypeSafe Jev 单轮判断与买家问题的相关性，
// 按概率从高到低取原定数量，同分保留原顺序。只传问题与候选内容，问题与候选里的邮箱、链接、电话与订单号这类长串先换成占位。
// 没配 JEV_API_KEY、AI_MODE 或 KNOWLEDGE_MODE 为 stub 时不判分；超时、拒绝、返回不完整时该类沿用基础检索（调用方拿到 null）。
import { env, type Env } from "@/server/env";

export const JEV_URL = "https://api.typesafe.ai/v1/systemone";
export const JEV_MODEL = "jev-latest";
export const JEV_TIMEOUT_MS = 3_000;
/** 交给 Jev 的问题与每条候选最多多少字 */
const QUESTION_MAX = 500;
const CANDIDATE_MAX = 2_000;

export type RankKind = "docs" | "qa" | "cards";
/** 每条候选与问题相关的概率（0–1），顺序与候选一致；失败为 null */
export type Scorer = (kind: RankKind, question: string, candidates: string[]) => Promise<number[] | null>;
/** 按概率重排候选取前 keep 个；没有候选或判分失败为 null */
export type Ranker = <T>(kind: RankKind, items: T[], text: (item: T) => string, keep: number) => Promise<T[] | null>;

const LABEL: Record<RankKind, string> = { docs: "资料片段", qa: "问答", cards: "经验卡" };

/** 邮箱与链接只认 ASCII，免得把紧挨着的中文一起换掉 */
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const LINK = /(?:https?:\/\/|www\.)[!-~]+|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}(?:[/?#][!-~]*)?/gi;
/** 订单号这类字母数字混排的长串：10 位以上且含 6 位以上数字 */
const LONG_CODE = /(?<![A-Z0-9])(?=[A-Z0-9]*\d(?:[A-Z]*\d){5})[A-Z0-9]{10,}(?![A-Z0-9])/gi;
/** 电话、纯数字订单号：8 位以上数字，兼容越南常见的点分与带空格的横线分组。 */
const LONG_NUMBER = /\+?\d(?:[\s.()-]{0,4}\d){7,}/g;
const DATE = /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4})(?: \d{1,2})?$/;

/** 去掉可识别的联系方式与订单号：邮箱、链接、长串号码换成占位 */
export function scrubContacts(text: string): string {
  return text
    .replace(EMAIL, "[邮箱]")
    .replace(LINK, "[链接]")
    .replace(LONG_CODE, "[号码]")
    .replace(LONG_NUMBER, (m) => (DATE.test(m) ? m : "[号码]"));
}

/** 两路按名次交替取，前一路在前，按 key 去重，最多 keep 个 */
export function interleave<T>(a: T[], b: T[], key: (item: T) => string, keep: number): T[] {
  const out: T[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < Math.max(a.length, b.length) && out.length < keep; i++) {
    for (const item of [a[i], b[i]]) {
      if (item === undefined || out.length >= keep || seen.has(key(item))) continue;
      seen.add(key(item));
      out.push(item);
    }
  }
  return out;
}

/** 按概率从高到低取前 keep 个，同分保留原顺序 */
export function pickTop<T>(items: T[], scores: number[], keep: number): T[] {
  return items
    .map((item, i) => ({ item, p: scores[i], i }))
    .sort((x, y) => y.p - x.p || x.i - y.i)
    .slice(0, keep)
    .map((x) => x.item);
}

/** 请求体：state 放买家问题，每条候选一个 noul 问题（c0、c1…），instructions 写候选内容与判分问题 */
export function jevRequest(kind: RankKind, question: string, candidates: string[]) {
  const label = LABEL[kind];
  return {
    model: JEV_MODEL,
    state: { question },
    questions: Object.fromEntries(
      candidates.map((text, i) => [
        `c${i}`,
        {
          type: "noul",
          instructions: `买家的问题见 state.question。候选${label}：\n${text}\n\n判分问题：这条${label}与买家的问题相关吗，能用来回答或处理这个问题吗？`,
          criteria: { true: `这条${label}与买家的问题相关，能用来回答或处理它`, false: `这条${label}与买家的问题无关，或只是字面相近、不能用来回答` },
        },
      ]),
    ),
  };
}

/** 取 answers.c<i>.noul；任何一条缺失、不是 0–1 的数时整类算返回不完整（null） */
export function jevScores(body: unknown, n: number): number[] | null {
  const answers = (body as { answers?: unknown } | null)?.answers;
  if (!answers || typeof answers !== "object") return null;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = ((answers as Record<string, unknown>)[`c${i}`] as { noul?: unknown } | null | undefined)?.noul;
    if (typeof p !== "number" || !Number.isFinite(p) || p < 0 || p > 1) return null;
    out.push(p);
  }
  return out;
}

/** 中止原因是 DOMException，按 name 判断 */
const isAbort = (e: unknown) => {
  const name = (e as { name?: unknown } | null)?.name;
  return name === "TimeoutError" || name === "AbortError";
};

/** Jev 判分：一类一次请求，超时 3 秒；HTTP 非 2xx（拒绝）、超时、网络错误、返回不完整都返回 null。日志不记问题与候选内容 */
export function createJevScorer(opts: { apiKey: string; timeoutMs?: number; fetchImpl?: typeof fetch }): Scorer {
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? JEV_TIMEOUT_MS;
  return async (kind, question, candidates) => {
    const t0 = Date.now();
    let error: string | null = null;
    try {
      const res = await doFetch(JEV_URL, {
        method: "POST",
        headers: { authorization: `Bearer ${opts.apiKey}`, "content-type": "application/json" },
        body: JSON.stringify(jevRequest(kind, question, candidates)),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        error = `http_${res.status}`;
        return null;
      }
      let body: unknown = null;
      try {
        body = await res.json();
      } catch (e) {
        if (isAbort(e)) throw e;
      }
      const scores = jevScores(body, candidates.length);
      if (!scores) error = "incomplete";
      return scores;
    } catch (e) {
      error = isAbort(e) ? "timeout" : "network";
      return null;
    } finally {
      console.log(JSON.stringify({ t: new Date().toISOString(), level: error ? "warn" : "info", msg: "jev rerank", kind, n: candidates.length, ms: Date.now() - t0, ok: !error, error }));
    }
  };
}

/** 没配 key 或在模拟环境（AI_MODE、KNOWLEDGE_MODE 任一为 stub）时不判分 */
export function scorerFor(e: Pick<Env, "JEV_API_KEY" | "AI_MODE" | "KNOWLEDGE_MODE">): Scorer | null {
  if (!e.JEV_API_KEY || e.AI_MODE === "stub" || e.KNOWLEDGE_MODE === "stub") return null;
  return createJevScorer({ apiKey: e.JEV_API_KEY });
}

export const jevScorer = (): Scorer | null => scorerFor(env());

/** 绑定一个买家问题的重排：问题与候选先去掉联系方式再截断；只有一条候选时不用判分，原样返回 */
export function ranker(question: string, scorer: Scorer): Ranker {
  const q = scrubContacts(question).slice(0, QUESTION_MAX);
  // 仅在同一问题的生命周期内共享结果。模拟改卡后内容变化就重新判，仍用本轮 items 的对象。
  const pending = new Map<string, ReturnType<Scorer>>();
  return async <T>(kind: RankKind, items: T[], text: (item: T) => string, keep: number): Promise<T[] | null> => {
    if (items.length === 0) return null;
    if (items.length === 1) return items.slice(0, keep);
    const candidates = items.map((item) => scrubContacts(text(item)).slice(0, CANDIDATE_MAX));
    const key = JSON.stringify([kind, candidates]);
    let result = pending.get(key);
    if (!result) {
      result = scorer(kind, q, candidates);
      pending.set(key, result);
    }
    const scores = await result;
    return scores ? pickTop(items, scores, keep) : null;
  };
}
