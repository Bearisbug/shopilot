// 出稿检索（REQ-AI-002、REQ-KB-006、REQ-KB-012、§12.8「出稿检索规则」）：有可用资料、已发布问答或已发布经验卡时改写问题，
// 改写后的问题与买家原话一次向量化，资料、问答（见 qa-retrieve.ts）与经验卡（见 card-retrieve.ts）共用这两个向量。
// 资料在 Postgres 里两路检索：每路向量与关键词各取 20 条按名次融合留 10 条，只取可用资料的分块；两路交替合并去重取前 8 段。
// 问答编号在前，资料分块接着编号；卡另编 K1…。出稿任务、测试问答（API-KB-012）与模拟出稿共用。
// 开启判分（SAG2，见 rerank.ts）时三类各自扩大候选（资料 50 段、问答 50 条、经验卡 30 张）并行交给 Jev 重排，取原定数量；
// 判分失败的那一类沿用上面的基础结果，命中明细也用基础结果。
import { and, eq, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import type { KnowledgeQaRetrieval, KnowledgeRetrieval } from "@/contracts/knowledge";
import { AiError, chat, parseJson } from "@/server/ai/client";
import type { ReplyLang } from "@/server/ai/language";
import { REWRITE_PROMPT } from "@/server/ai/prompts";
import { db, schema } from "@/server/db/client";
import type { DraftCitation, DraftRetrieval } from "@/server/db/schema";
import { hasPublishedCards, retrieveCards, type CardOutcome, type CardOverride } from "./card-retrieve";
import { EMBED_TIMEOUT_MS, embedTexts } from "./embed";
import { hasPublishedQa, retrieveQa, type QaHitRow, type QaOutcome, type RouteVector } from "./qa-retrieve";
import { interleave, jevScorer, ranker, type Ranker, type Scorer } from "./rerank";

/** 每路向量、关键词各取 20 条，融合后留 10 条，两路合并取前 8 段 */
export const ROUTE_FETCH = 20;
export const ROUTE_KEEP = 10;
export const MERGED_KEEP = 8;
/** 名次融合（RRF）的常数：一条在某一半排第 r 名得 1 / (60 + r) */
export const RRF_K = 60;
/** 一次查询最多用多少个关键词 */
export const KEYWORD_TERMS_MAX = 64;
/** 开启判分时：每路向量、关键词各取 50 条，融合后留 50 条，两路合并后最多 50 段交给 Jev */
export const WIDE_KEEP = 50;

const d = schema.knowledgeDocument;
const ch = schema.knowledgeChunk;

export type RetrievedChunk = {
  chunkId: string;
  documentId: string;
  name: string;
  fileId: string;
  chunkNo: number;
  text: string;
  /** 融合分：向量、关键词都排第一为 1，只在一半里排第一为 0.5 */
  score: number;
  /** 余弦相似度；这一路没有向量或分块还没有向量时为 null */
  vectorScore: number | null;
  /** 命中的关键词按稀少程度加权之和；没命中关键词为 null */
  keywordScore: number | null;
};
/** 一路检索；向量化失败时只用关键词（keyword_only），查询出错时 error 记原因、这一路记失败 */
export type RouteAttempt = { kind: "rewritten" | "original"; mode: "hybrid" | "keyword_only"; latencyMs: number; error: string | null; chunks: RetrievedChunk[] };
export type RetrievalOutcome = {
  rewrittenQuery: string | null;
  routes: RouteAttempt[];
  /** 资料分块；编号接在问答后面 */
  merged: Array<{ n: number; chunk: RetrievedChunk }>;
  /** 资料检索两路都失败（问答检索的失败记在 qa.error，不算降级） */
  degraded: boolean;
  degradedReason: string | null;
  latencyMs: number;
  /** 问答检索；没有已发布问答时为 null */
  qa: QaOutcome | null;
  /** 候选经验卡；没有已发布卡、也没有拟发布内容时为 null */
  cards: CardOutcome | null;
};

/** RULE-KB-001：解析完成、AI 可用开着、站点含「全部」或该店站点；market 为 null（测试问答没选店铺）时不看站点 */
function usableWhere(merchantId: string, market: string | null): SQL[] {
  const where: SQL[] = [eq(d.merchantId, merchantId), eq(d.status, "ready"), eq(d.aiEnabled, true)];
  if (market) where.push(sql`(${d.markets} @> '["ALL"]'::jsonb or ${d.markets} @> ${JSON.stringify([market])}::jsonb)`);
  return where;
}

export async function hasUsableDocuments(merchantId: string, market: string | null): Promise<boolean> {
  const [row] = await db().select({ id: d.id }).from(d).where(and(...usableWhere(merchantId, market))).limit(1);
  return !!row;
}

/** 改写：一个中文完整问题；出错、超过 6 秒或输出不合法时返回 null（只用原话检索一路） */
export async function rewriteQuestion(input: { conversation: unknown[]; orderFacts: unknown[]; original: string }): Promise<string | null> {
  try {
    const res = await chat(
      "rewrite",
      [
        { role: "system", content: REWRITE_PROMPT },
        { role: "user", content: JSON.stringify({ conversation: input.conversation, order_facts: input.orderFacts }) },
      ],
      { json: true, maxTokens: 200, stubHint: input.original },
    );
    const q = String(parseJson(res.content).query ?? "").trim();
    return q ? q.slice(0, 500) : null;
  } catch (e) {
    if (!(e instanceof AiError)) throw e;
    return null;
  }
}

/** 不用空格分词的文字：中文、日文、泰文、老挝文、高棉文、缅甸文 */
const UNSPACED = String.raw`\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}`;
const SEGMENT = new RegExp(`[${UNSPACED}]+|[^${UNSPACED}]+`, "gu");
const IS_UNSPACED = new RegExp(`[${UNSPACED}]`, "u");

/** 关键词：小写后，用空格分词的文字取两个字以上的词（含数字的不限长短），不用空格分词的文字取相邻两字；去重后最多 64 个 */
export function keywordTerms(query: string): string[] {
  const out = new Set<string>();
  for (const run of query.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? []) {
    for (const seg of run.match(SEGMENT) ?? []) {
      const chars = [...seg];
      if (IS_UNSPACED.test(seg)) {
        if (chars.length === 1) out.add(seg);
        for (let i = 0; i + 1 < chars.length; i++) out.add(chars[i] + chars[i + 1]);
      } else if (chars.length >= 2 || /\p{N}/u.test(seg)) out.add(seg);
    }
  }
  return [...out].slice(0, KEYWORD_TERMS_MAX);
}

/** 向量一半：可用资料里有向量的分块按余弦距离取前 limit 条（单商户分块少，精确计算不走向量索引） */
async function nearestChunks(merchantId: string, market: string | null, vec: number[], limit: number): Promise<Array<{ id: string }>> {
  const distance = sql<number>`(${ch.embedding} <=> ${`[${vec.join(",")}]`}::vector)`;
  return db()
    .select({ id: ch.id })
    .from(ch)
    .innerJoin(d, eq(d.id, ch.documentId))
    .where(and(eq(ch.merchantId, merchantId), isNotNull(ch.embedding), ...usableWhere(merchantId, market)))
    .orderBy(distance)
    .limit(limit);
}

/**
 * 关键词一半：分块正文（小写）包含该词即命中，不看词的边界；每个词按 BM25 的稀少程度加权
 * ln(1 + (N − n + 0.5) / (n + 0.5))（N 为可用分块数，n 为含这个词的分块数），分块的分是命中词的权重之和，取前 limit 条
 */
async function keywordChunks(merchantId: string, market: string | null, query: string, limit: number): Promise<Array<{ id: string; score: number }>> {
  const terms = keywordTerms(query);
  if (terms.length === 0) return [];
  const list = sql.join(
    terms.map((t) => sql`${t}`),
    sql`, `,
  );
  const res = await db().execute<{ id: string; score: number }>(sql`
    with cand as materialized (
      select ${ch.id} as id, lower(${ch.text}) as t from ${ch} inner join ${d} on ${d.id} = ${ch.documentId}
      where ${and(eq(ch.merchantId, merchantId), ...usableWhere(merchantId, market))}
    ),
    hit as materialized (select cand.id, q.term from cand join unnest(array[${list}]::text[]) as q(term) on strpos(cand.t, q.term) > 0),
    w as (select term, ln(1 + ((select count(*) from cand) - count(*) + 0.5) / (count(*) + 0.5)) as w from hit group by term)
    select hit.id, sum(w.w)::float8 as score from hit join w using (term) group by hit.id order by score desc, hit.id limit ${limit}
  `);
  return res.rows.map((r) => ({ id: r.id, score: Number(r.score) }));
}

/** 名次融合（RRF）：一条在某一半排第 r 名得 1 / (60 + r)，两半相加，留前 keep 条；同分时向量那一半先出现的在前（Map 保留插入顺序，排序稳定） */
function fuse(byVector: Array<{ id: string }>, byKeyword: Array<{ id: string }>, keep: number): Array<[string, number]> {
  const fused = new Map<string, number>();
  for (const list of [byVector, byKeyword]) list.forEach((c, i) => fused.set(c.id, (fused.get(c.id) ?? 0) + 1 / (RRF_K + i + 1)));
  return [...fused].sort((a, b) => b[1] - a[1]).slice(0, keep);
}

/**
 * 一路资料检索：向量与关键词按名次融合（RRF）留前 10 条；没有向量（向量化失败）时只用关键词。
 * wide（开启判分）时两半各取 50 条，另按 50 条融合留前 50 条作判分候选；基础结果只用两半的前 20 条，与不判分时相同。
 */
async function searchChunks(merchantId: string, market: string | null, query: string, vec: number[] | null, wide: boolean): Promise<{ base: RetrievedChunk[]; wide: RetrievedChunk[] | null }> {
  const limit = wide ? WIDE_KEEP : ROUTE_FETCH;
  const [byVector, byKeyword] = await Promise.all([vec ? nearestChunks(merchantId, market, vec, limit) : Promise.resolve([]), keywordChunks(merchantId, market, query, limit)]);
  const base = fuse(byVector.slice(0, ROUTE_FETCH), byKeyword.slice(0, ROUTE_FETCH), ROUTE_KEEP);
  const wideTop = wide ? fuse(byVector, byKeyword, WIDE_KEEP) : null;
  const ids = [...new Set([...base, ...(wideTop ?? [])].map(([id]) => id))];
  if (ids.length === 0) return { base: [], wide: wideTop ? [] : null };
  const similarity = vec ? sql<number | null>`1 - (${ch.embedding} <=> ${`[${vec.join(",")}]`}::vector)` : sql<null>`null`;
  const rows = await db()
    .select({ chunkId: ch.id, documentId: d.id, name: d.name, fileId: d.fileId, chunkNo: ch.no, text: ch.text, similarity })
    .from(ch)
    .innerJoin(d, eq(d.id, ch.documentId))
    .where(inArray(ch.id, ids));
  const byId = new Map(rows.map((r) => [r.chunkId, r]));
  const keyword = new Map(byKeyword.map((k) => [k.id, k.score]));
  const best = 2 / (RRF_K + 1);
  const toChunks = (top: Array<[string, number]>): RetrievedChunk[] =>
    top.flatMap(([id, rrf]) => {
      const r = byId.get(id);
      if (!r) return [];
      const sim = r.similarity === null ? null : Number(r.similarity);
      return [{ chunkId: r.chunkId, documentId: r.documentId, name: r.name, fileId: r.fileId, chunkNo: r.chunkNo, text: r.text, score: rrf / best, vectorScore: sim, keywordScore: keyword.get(id) ?? null }];
    });
  return { base: toChunks(base), wide: wideTop ? toChunks(wideTop) : null };
}

/** 一路检索的结果：chunks 是基础结果（查询出错时为 null，这一路记失败），wide 是开启判分时的扩大候选 */
export type RouteResult = { attempt: RouteAttempt; chunks: RetrievedChunk[] | null; wide: RetrievedChunk[] | null };

async function runRoute(merchantId: string, market: string | null, kind: RouteAttempt["kind"], query: string, vec: number[] | null, wide: boolean): Promise<RouteResult> {
  const t0 = Date.now();
  const mode = vec ? "hybrid" : "keyword_only";
  try {
    const found = await searchChunks(merchantId, market, query, vec, wide);
    return { attempt: { kind, mode, latencyMs: Date.now() - t0, error: null, chunks: found.base }, chunks: found.base, wide: found.wide };
  } catch (e) {
    return { attempt: { kind, mode, latencyMs: Date.now() - t0, error: e instanceof Error ? e.message : String(e), chunks: [] }, chunks: null, wide: null };
  }
}

/** 两路按名次交替取，改写路在前，按分块去重，取前 8 段，编号 1–8 */
export function mergeRoutes(rewritten: RetrievedChunk[] | null, original: RetrievedChunk[] | null): Array<{ n: number; chunk: RetrievedChunk }> {
  const merged: Array<{ n: number; chunk: RetrievedChunk }> = [];
  const seen = new Set<string>();
  const a = rewritten ?? [];
  const b = original ?? [];
  for (let i = 0; i < Math.max(a.length, b.length) && merged.length < MERGED_KEEP; i++) {
    for (const c of [a[i], b[i]]) {
      if (!c || seen.has(c.chunkId) || merged.length >= MERGED_KEEP) continue;
      seen.add(c.chunkId);
      merged.push({ n: merged.length + 1, chunk: c });
    }
  }
  return merged;
}

/**
 * 资料最终入选的分块：判分成功时取判分结果，命中明细换成两路的扩大候选（入选的分块都在明细里）；
 * 判分没开或失败时同不判分：命中明细是两路基础结果，两路交替合并取前 8 段。编号从 1 起，调用方再接到问答后面。
 */
export function pickDocs(rw: RouteResult | null, og: RouteResult | null, ranked: RetrievedChunk[] | null): { routes: RouteAttempt[]; merged: Array<{ n: number; chunk: RetrievedChunk }> } {
  const routes = [rw, og].flatMap((r) => (r ? [ranked && r.wide ? { ...r.attempt, chunks: r.wide } : r.attempt] : []));
  const merged = ranked ? ranked.map((chunk, i) => ({ n: i + 1, chunk })) : mergeRoutes(rw?.chunks ?? null, og?.chunks ?? null);
  return { routes, merged };
}

/** 交给 Jev 的资料候选内容：资料名与分块正文 */
const docText = (c: RetrievedChunk) => `${c.name}\n${c.text}`;

/**
 * 出稿、测试问答与模拟出稿共用的检索链路。对该店站点可用的资料、已发布问答、已发布经验卡都没有、也没有拟发布的卡时返回 null（不改写、不检索）。
 * stage（当前会话段阶段，unknown 或空不过滤）与 productIds（识别出的产品）用于问答与卡的过滤；
 * active 是本段上一份草稿正在用的卡，cardOverride 是只在这次生效的拟发布卡内容。
 */
export async function retrieveForDraft(input: {
  merchantId: string;
  market: string | null;
  original: string;
  conversation: unknown[];
  orderFacts: unknown[];
  stage?: string | null;
  productIds?: string[];
  active?: { cardId: string; step: number } | null;
  cardOverride?: CardOverride | null;
  /** 同一学习任务共用一份：同样的站点、原话与对话只改写、检索资料、向量化一次 */
  memo?: RetrievalMemo;
}): Promise<RetrievalOutcome | null> {
  const [docsUsable, qaUsable, cardsPublished] = await Promise.all([hasUsableDocuments(input.merchantId, input.market), hasPublishedQa(input.merchantId, input.market), hasPublishedCards(input.merchantId, input.market)]);
  const cardsUsable = cardsPublished || !!input.cardOverride;
  if (!docsUsable && !qaUsable && !cardsUsable) return null;
  const started = Date.now();
  const scorer = jevScorer();
  const original = input.original.trim();
  const key = JSON.stringify([input.merchantId, input.market, input.original, input.conversation, input.orderFacts]);
  let side = input.memo?.get(key);
  if (!side) {
    side = querySide(input, original, docsUsable, docsUsable || qaUsable || cardsPublished, scorer);
    input.memo?.set(key, side);
  }
  const { rewrittenQuery, docs, docsRanked, embedded, rank } = await side;
  const filter = { merchantId: input.merchantId, market: input.market, stage: input.stage ?? null, productIds: input.productIds ?? [] };
  // 问答与卡每次照挑：拟发布的卡每次可能不同；三类的判分并行
  const [[rw, og], ranked, qa, cards] = await Promise.all([
    docs,
    docsRanked,
    qaUsable ? embedded.then((e) => retrieveQa({ ...filter, rewritten: rewrittenQuery, original, vectors: e.vectors, embedError: e.error, rank })) : Promise.resolve(null),
    cardsUsable ? embedded.then((e) => retrieveCards({ ...filter, vectors: cardsPublished ? e.vectors : [], embedError: e.error, active: input.active, override: input.cardOverride, rank })) : Promise.resolve(null),
  ]);
  const { routes: attempts, merged } = pickDocs(rw, og, ranked);
  const failed = [rw, og].filter((r) => r && r.chunks === null).length;
  const ran = attempts.length;
  const degraded = ran > 0 && failed === ran;
  const errors = attempts.filter((a) => a.error).map((a) => `${a.kind === "rewritten" ? "改写路" : "原话路"}：${a.error}`);
  const offset = qa?.merged.length ?? 0;
  return {
    rewrittenQuery,
    routes: attempts,
    merged: degraded ? [] : merged.map((m) => ({ n: m.n + offset, chunk: m.chunk })),
    degraded,
    degradedReason: degraded ? `检索失败（${errors.join("；")}）` : null,
    latencyMs: Date.now() - started,
    qa,
    cards,
  };
}

type QuerySide = {
  rewrittenQuery: string | null;
  docs: Promise<[RouteResult | null, RouteResult | null]>;
  /** 资料判分结果（前 8 段）；没开判分、没有候选或判分失败为 null */
  docsRanked: Promise<RetrievedChunk[] | null>;
  embedded: ReturnType<typeof embedRoutes>;
  /** 绑定了这次问题的重排；没开判分时为 null */
  rank: Ranker | null;
};
/** 一个学习任务里多次模拟出稿共用的检索结果（§12.17），键是站点、原话、对话与订单事实 */
export type RetrievalMemo = Map<string, Promise<QuerySide>>;

/** 改写后向量化一次，资料两路检索等向量（向量化失败时只用关键词）；开启判分时资料判分也在这里做，同一学习任务共用 */
async function querySide(input: { merchantId: string; market: string | null; original: string; conversation: unknown[]; orderFacts: unknown[] }, original: string, docsUsable: boolean, embed: boolean, scorer: Scorer | null): Promise<QuerySide> {
  const rewrittenQuery = await rewriteQuestion({ conversation: input.conversation, orderFacts: input.orderFacts, original: input.original });
  // 改写可能吸收订单事实，供站内检索用。第三方判分只看脱敏后的买家原话。
  const rank = scorer && original ? ranker(original, scorer) : null;
  const embedded = embed ? embedRoutes(rewrittenQuery, original) : Promise.resolve({ vectors: [], error: null });
  const vecOf = (e: Awaited<typeof embedded>, route: RouteVector["route"]) => e.vectors.find((v) => v.route === route)?.vec ?? null;
  // 买家只发图片、商品卡时原话为空，这一路不跑；改写也为空时两路都不跑，按没检索到资料处理
  const docs: QuerySide["docs"] = docsUsable
    ? embedded.then((e) =>
        Promise.all([
          rewrittenQuery ? runRoute(input.merchantId, input.market, "rewritten", rewrittenQuery, vecOf(e, "rewritten"), !!rank) : null,
          original ? runRoute(input.merchantId, input.market, "original", original, vecOf(e, "original"), !!rank) : null,
        ]),
      )
    : Promise.resolve([null, null]);
  // 两路扩大候选交替合并、按分块去重，最多 50 段，按概率取前 8 段
  const docsRanked: QuerySide["docsRanked"] = rank ? docs.then(([rw, og]) => rank("docs", interleave(rw?.wide ?? [], og?.wide ?? [], (c) => c.chunkId, WIDE_KEEP), docText, MERGED_KEEP)) : Promise.resolve(null);
  return { rewrittenQuery, docs, docsRanked, embedded, rank };
}

/** 改写问题与买家原话一次向量化（资料、问答与卡共用）；失败只记原因：资料只用关键词，问答与卡降级 */
async function embedRoutes(rewritten: string | null, original: string): Promise<{ vectors: RouteVector[]; error: string | null }> {
  const routes = [...(rewritten?.trim() ? [{ route: "rewritten" as const, text: rewritten.trim() }] : []), ...(original ? [{ route: "original" as const, text: original }] : [])];
  if (routes.length === 0) return { vectors: [], error: null };
  const embed = () =>
    embedTexts(
      routes.map((r) => r.text),
      EMBED_TIMEOUT_MS,
    );
  try {
    // 偶发超时会让问答一条都取不到，再试一次
    const vecs = await embed().catch(embed);
    return { vectors: routes.map((r, i) => ({ route: r.route, vec: vecs[i] })), error: null };
  } catch (e) {
    return { vectors: [], error: e instanceof Error ? e.message : String(e) };
  }
}

/** 旧语言版只有回复时，沿用默认问法。 */
export function qaQuestionsFor(hit: QaHitRow, lang: ReplyLang) {
  const questions = hit.variants.find((v) => v.lang === lang)?.questions;
  return questions?.length ? questions : hit.questions;
}

/** 问答的回复：有本次回复语言的版本就用它，没有用主回复 */
export const qaAnswerFor = (hit: QaHitRow, lang: ReplyLang): string => hit.variants.find((v) => v.lang === lang)?.text ?? hit.answer;

/**
 * 出稿请求 user 载荷里的资料段 `knowledge: [{ n, title, text }]`：问答在前（标题「问答：第一个问法」，正文「问：…答：…」，答按回复语言取版本），
 * 资料分块在后；资料检索降级时只带问答，两样都没有时不带。
 */
export function knowledgePayload(r: RetrievalOutcome | null, lang: ReplyLang): Array<{ n: number; title: string; text: string }> | undefined {
  if (!r) return undefined;
  const qa = (r.qa?.merged ?? []).map(({ n, hit }) => {
    const questions = qaQuestionsFor(hit, lang);
    return { n, title: `问答：${questions[0]}`, text: `问：${questions.join(" / ")}\n答：${qaAnswerFor(hit, lang)}` };
  });
  const docs = r.degraded ? [] : r.merged.map((m) => ({ n: m.n, title: m.chunk.name, text: m.chunk.text }));
  const all = [...qa, ...docs];
  return all.length ? all : undefined;
}

/** 依据：used_sources 里在合并结果中的编号，问答按问答去重、资料按资料去重（不在结果里的编号忽略） */
export function citationsFrom(r: RetrievalOutcome | null, usedSources: number[]): DraftCitation[] {
  if (!r) return [];
  const out: DraftCitation[] = [];
  for (const n of usedSources) {
    const qa = r.qa?.merged.find((x) => x.n === n);
    if (qa) {
      if (!out.some((c) => c.kind === "qa" && c.qaId === qa.hit.qaId)) out.push({ n, kind: "qa", qaId: qa.hit.qaId, name: qa.hit.questions[0] });
      continue;
    }
    const m = r.merged.find((x) => x.n === n);
    if (m && !out.some((c) => c.kind !== "qa" && c.documentId === m.chunk.documentId)) out.push({ n, kind: "document", documentId: m.chunk.documentId, name: m.chunk.name });
  }
  return out;
}

/** 草稿里存的检索快照：只存分块 ID 与分数，不存正文（§9.3 draft.retrieval） */
export function retrievalSnapshot(r: RetrievalOutcome): DraftRetrieval {
  return {
    rewrittenQuery: r.rewrittenQuery,
    routes: r.routes.map((a) => ({ kind: a.kind, mode: a.mode, latencyMs: a.latencyMs, ...(a.error ? { error: a.error } : {}), hits: a.chunks.map((c) => ({ chunkId: c.chunkId, documentId: c.documentId, score: c.score })) })),
    merged: r.merged.map((m) => ({ n: m.n, chunkId: m.chunk.chunkId, documentId: m.chunk.documentId })),
    degraded: r.degraded,
    ...(r.degradedReason ? { degradedReason: r.degradedReason } : {}),
    latencyMs: r.latencyMs,
    ...(r.cards
      ? {
          cards: {
            latencyMs: r.cards.latencyMs,
            ...(r.cards.error ? { error: r.cards.error } : {}),
            hits: r.cards.hits.map((h) => ({ ...h, distance: Number(h.distance.toFixed(4)) })),
            candidates: r.cards.candidates.map((x) => ({ key: x.key, cardId: x.cardId, version: x.version, distance: x.distance === null ? null : Number(x.distance.toFixed(4)), active: x.active })),
          },
        }
      : {}),
    ...(r.qa
      ? {
          qa: {
            latencyMs: r.qa.latencyMs,
            ...(r.qa.error ? { error: r.qa.error } : {}),
            productIds: r.qa.productIds,
            hits: r.qa.hits.map((h) => ({ route: h.route, qaId: h.qaId, distance: Number(h.distance.toFixed(4)) })),
            merged: r.qa.merged.map((m) => ({ n: m.n, qaId: m.hit.qaId })),
          },
        }
      : {}),
  };
}

/** 测试问答返回的问答检索明细（API-KB-012） */
export function qaDetail(qa: QaOutcome): KnowledgeQaRetrieval {
  return {
    latencyMs: qa.latencyMs,
    error: qa.error,
    stage: qa.stage,
    productIds: qa.productIds,
    hits: qa.hits.map((h) => ({ route: h.route, qaId: h.qaId, question: h.questions[0], answer: h.answer, distance: Number(h.distance.toFixed(4)) })),
    merged: qa.merged.map((m) => ({ n: m.n, qaId: m.hit.qaId })),
  };
}

/** 测试问答返回的检索明细（API-KB-012） */
export function retrievalDetail(r: RetrievalOutcome): KnowledgeRetrieval {
  return {
    rewrittenQuery: r.rewrittenQuery,
    routes: r.routes.map((a) => ({
      kind: a.kind,
      mode: a.mode,
      latencyMs: a.latencyMs,
      error: a.error,
      chunks: a.chunks.map((c) => ({ documentId: c.documentId, name: c.name, chunkNo: c.chunkNo, text: c.text, score: c.score, scoreDetails: { vectorScore: c.vectorScore, keywordScore: c.keywordScore } })),
    })),
    merged: r.merged.map((m) => ({ n: m.n, documentId: m.chunk.documentId, chunkNo: m.chunk.chunkNo })),
    degraded: r.degraded,
    degradedReason: r.degradedReason,
  };
}
