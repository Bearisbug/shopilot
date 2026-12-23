// 会话学习与按卡体检的后台任务（§12.17、§12.18、§17）：分析环节交给 Agent 服务（runAgent，ADR-019），名额、复测与写卡留在这里。
// - learning.analyze（会话学习）：先算相似卡前 5（带产品、阶段是否对得上与近 30 天调用次数）、相关问答前 5，交给 Agent；Agent 读会话、查知识、
//   用拟发布的卡自测后提交诊断与卡。已有内容覆盖 / 证据不足 / 知识缺失 → 结束；冲突 → 待审核（不带拟发布内容）；新卡 → 内部测试后待审核；
//   改已有卡 → 复测，通过后按 RULE-KB-007 直接写 Agent 版本（标还没人看过）或进待审核，不通过结束并记原因；Agent 或 AI 出错 → 分析失败，可重新分析。
// - learning.analyze（按卡体检）：Agent 看卡、近 7 天处置统计与最多 12 个用例，在用例上自测后提交改不改；改就复测（加原样发送的用例），后面同上。
// - learning.pick：每天挑最近 7 天已结束、有人工回复、还没有学习任务的会话段，按信号打分，每商户最多 LEARNING_PICK_PER_MERCHANT 段，同一问题的多段合成一个任务。
// 分析、内部测试与复测都不计商户的出稿用量。
import { and, count, desc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  BRANCH_ACTIONS,
  CARD_BENEFIT_DETAIL_MAX,
  CARD_BENEFIT_TITLE_MAX,
  CARD_BENEFITS_MAX,
  CARD_BRANCHES_MAX,
  CARD_CONDITION_MAX,
  CARD_CONDITIONS_MAX,
  CARD_STEP_MAX,
  CARD_STEPS_MAX,
  CARD_TIPS_MAX,
  CARD_TITLE_MAX,
  DIAGNOSES,
  DIAGNOSIS_LABEL,
  normalizeCardContent,
  zCardContent,
  type CardBenefit,
  type CardContent,
  type CardScript,
  type Diagnosis,
  type LearningRetest,
  type LearningSimilar,
} from "@/contracts/cards";
import type { KnowledgeMarket } from "@/contracts/knowledge";
import { AgentError, failStaleAgentRuns, runAgent, type AgentErrorKind } from "@/server/agent/runtime";
import { BAD_CARD, cardForModel, learnTools, reviewTools, searchPublished, zModelCard, type CardKeys } from "@/server/agent/tools/knowledge";
import { AiError } from "@/server/ai/client";
import { LEARN_AGENT_PROMPT, REVIEW_AGENT_PROMPT } from "@/server/ai/prompts";
import { simulateDraft } from "@/server/ai/simulate";
import { audit, systemActor } from "@/server/core/audit";
import { db, schema } from "@/server/db/client";
import { enqueue } from "@/server/jobs/boss";
import { identifyProductsWithBasis } from "@/server/products/dictionary";
import { productRoots, rootOf } from "@/server/products/family";
import { agentApplyAllowed, recordAgentUpdate } from "./agent-apply";
import { loadReviewCases, sentCases } from "./card-review";
import { CARD_MAX_DISTANCE } from "./card-retrieve";
import { cardContentOf, sameCardContent, needsEmbed, tryEmbedCard, writeCardVersion, type CardRow } from "./card-store";
import { basisText, buyerTextsOf, productCardIdsOf, productStatusOf, SNAPSHOT_MAX } from "./learning";
import { LEARNING_CLUSTER_MAX_DISTANCE, LEARNING_PICK_PER_MERCHANT } from "@/contracts/kb-policy";
import { pendingCardsLike } from "./duplicates";
import { embedTexts } from "./embed";
import { assignNewCard, notifyAssignee } from "./learning-confirm";
import { snapshotOf } from "./snapshot";
import { retestProposal, simInputOf, type TaskRow } from "./retest";
import type { RetrievalMemo } from "./retrieve";

const T = schema.learningTask;
const C = schema.experienceCard;
/** Agent 每天挑会话：每商户最多几段（待定 5，见 kb-policy）、看最近几天、至少几分 */
export const PICK_PER_MERCHANT = LEARNING_PICK_PER_MERCHANT;
export const PICK_DAYS = 7;
export const PICK_MIN_SCORE = 2;

const clipText = (s: unknown, max: number) => (typeof s === "string" ? [...s.trim()].slice(0, max).join("") : "");

type SimilarCard = { key: string; row: CardRow; distance: number; productMatch: boolean; stageMatch: boolean; calls30: number };

/** 还在待审核的新卡：别的会话刚学到、还没发布的 */
type PendingCard = { taskId: string; title: string; conditions: string[]; distance: number; productMatch: boolean; stageMatch: boolean };

/** 用最后一条买家文字（没有就用备注）检索已发布卡与问答；向量化失败时都为空，不影响分析 */
async function neighbors(task: TaskRow, market: string | null): Promise<{ cards: SimilarCard[]; pending: PendingCard[]; qa: Array<{ questions: string[]; answer: string }> }> {
  const text = simInputOf(task).question || task.note || "";
  if (!text.trim()) return { cards: [], pending: [], qa: [] };
  let found: Awaited<ReturnType<typeof searchPublished>>;
  let waiting: Awaited<ReturnType<typeof pendingCardsLike>>;
  try {
    const [vec] = await embedTexts([text]);
    [found, waiting] = await Promise.all([searchPublished(task.merchantId, text, { market }), pendingCardsLike(task.merchantId, vec, { excludeTaskId: task.id })]);
  } catch {
    return { cards: [], pending: [], qa: [] };
  }
  const ids = found.cards.map((c) => c.row.id);
  const calls = ids.length
    ? await db()
        .select({ id: schema.draft.cardId, n: count() })
        .from(schema.draft)
        .where(and(inArray(schema.draft.cardId, ids), gte(schema.draft.createdAt, new Date(Date.now() - 30 * 86400_000))))
        .groupBy(schema.draft.cardId)
    : [];
  const callsOf = new Map(calls.map((c) => [c.id, c.n]));
  const roots = await productRoots(task.merchantId);
  const mine = new Set(task.productIds.map((id) => rootOf(roots, id)));
  return {
    cards: found.cards.map((c, i) => ({
      key: `S${i + 1}`,
      row: c.row,
      distance: c.distance,
      productMatch: c.row.productIds.length === 0 || task.productIds.length === 0 || c.row.productIds.some((id) => mine.has(rootOf(roots, id))),
      stageMatch: c.row.stage === "any" || task.stage === "unknown" || c.row.stage === task.stage,
      calls30: callsOf.get(c.row.id) ?? 0,
    })),
    pending: waiting
      .filter((p) => 1 - p.similarity < CARD_MAX_DISTANCE && (!market || p.markets.includes("ALL") || p.markets.includes(market as KnowledgeMarket)))
      .slice(0, 3)
      .map((p) => ({
        taskId: p.taskId,
        title: p.title,
        conditions: p.conditions,
        distance: 1 - p.similarity,
        productMatch: p.productIds.length === 0 || task.productIds.length === 0 || p.productIds.some((id) => mine.has(rootOf(roots, id))),
        stageMatch: p.stage === "any" || task.stage === "unknown" || p.stage === task.stage,
      })),
    qa: found.qa.map((q) => ({ questions: q.questions, answer: q.answer })),
  };
}

/** 原卡里正文相同的那一步的话术 */
function scriptsOf(base: CardContent | null, text: string): { scripts?: CardScript[] } {
  const hit = base?.steps.find((st) => st.text.trim() === text.trim() && st.scripts?.length);
  return hit ? { scripts: hit.scripts } : {};
}

/**
 * 模型写的卡转成卡内容：超长的截断、多出的条目丢掉、跳转不合法的分支丢掉。
 * 改已有卡（base）时适用范围不由模型改：产品、阶段、站点、标签、关联问答都沿用原卡——Agent 改卡复测通过即生效，
 * 范围被改窄或改成通用会悄悄影响别的产品。问答按步号沿用：第 n 步挂原卡第 n 步的问答，原卡多出来的步骤上的问答挂到最后一步。
 * 新卡的产品按物料编码对到产品，站点用全部站点。仍不合规时返回 null。
 */
export function cardFromModel(raw: unknown, original: CardContent | null, codeToId: Map<string, string>, fallbackStage: string): CardContent | null {
  if (!raw || typeof raw !== "object") return null;
  const base = original ? normalizeCardContent(original) : null;
  const r = raw as Record<string, unknown>;
  const steps = (Array.isArray(r.steps) ? r.steps : []).slice(0, CARD_STEPS_MAX).map((st) => {
    const s = (st ?? {}) as Record<string, unknown>;
    return { text: clipText(s.text, CARD_STEP_MAX), rawBranches: Array.isArray(s.branches) ? s.branches : [] };
  });
  const stepCount = steps.length;
  const codes = Array.isArray(r.product_codes) ? r.product_codes.map((x) => String(x).trim().toUpperCase()) : null;
  const stage = ["presale", "insale", "aftersale", "any"].includes(String(r.stage)) ? String(r.stage) : (base?.stage ?? (fallbackStage === "unknown" ? "any" : fallbackStage));
  const content = {
    title: clipText(r.title, CARD_TITLE_MAX),
    productIds: base ? base.productIds : codes ? [...new Set(codes.map((c) => codeToId.get(c)).filter((v): v is string => !!v))] : [],
    stage: base ? base.stage : stage,
    markets: base?.markets ?? ["ALL"],
    tags: base?.tags ?? [],
    conditions: (Array.isArray(r.conditions) ? r.conditions : []).map((x) => clipText(x, CARD_CONDITION_MAX)).filter(Boolean).slice(0, CARD_CONDITIONS_MAX),
    conditionMode: r.condition_mode === "any" ? "any" : "all",
    steps: steps.map((s, i) => ({
      text: s.text,
      qaIds: base ? stepQaFrom(base, i, stepCount) : [],
      // 模型不写话术：步骤正文和原卡某一步一样才沿用那一步的话术，插入、改写过的步骤不带，免得话术挂错步
      ...scriptsOf(base, s.text),
      branches: s.rawBranches
        .map((b) => (b ?? {}) as Record<string, unknown>)
        .filter((b) => (BRANCH_ACTIONS as readonly string[]).includes(String(b.action)))
        .map((b) => ({ when: clipText(b.when, CARD_CONDITION_MAX), action: String(b.action), ...(b.action === "goto" ? { goto: Number(b.goto) } : {}) }))
        .filter((b) => b.when && (b.action !== "goto" || (Number.isInteger(b.goto) && b.goto! >= 1 && b.goto! <= stepCount && b.goto !== i + 1)))
        .slice(0, CARD_BRANCHES_MAX),
    })),
    tips: typeof r.tips === "string" && r.tips.trim() ? clipText(r.tips, CARD_TIPS_MAX) : null,
    qaIds: [],
  };
  const parsed = zCardContent.safeParse(content);
  return parsed.success ? parsed.data : null;
}

/** 改卡后第 i 步（共 count 步）沿用原卡哪些问答 */
function stepQaFrom(base: CardContent, i: number, count: number): string[] {
  const own = base.steps[i]?.qaIds ?? [];
  if (i < count - 1) return own;
  return [...new Set([...own, ...base.steps.slice(count).flatMap((s) => s.qaIds)])];
}

/** 模型写的改卡好处：最多 CARD_BENEFITS_MAX 条，标题或说明为空的丢掉 */
export function benefitsFromModel(raw: unknown): CardBenefit[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((b) => (b ?? {}) as Record<string, unknown>)
    .map((b) => ({ title: clipText(b.title, CARD_BENEFIT_TITLE_MAX), detail: clipText(b.detail, CARD_BENEFIT_DETAIL_MAX) }))
    .filter((b) => b.title && b.detail)
    .slice(0, CARD_BENEFITS_MAX);
}

const ACTION_TEXT = { none: "不改卡", new_card: "新建卡", edit_card: "改已有卡" } as const;
/** 这几种诊断不出卡，提交的卡不校验 */
const NO_CARD: Diagnosis[] = ["covered", "insufficient", "missing_knowledge", "conflict"];

type LearnVerdict = {
  diagnosis: Diagnosis;
  reason: string;
  suggestion: string;
  action: keyof typeof ACTION_TEXT;
  target: CardRow | null;
  content: CardContent | null;
  benefits: CardBenefit[];
  testQuestion: string;
};

/** 模型交回的改卡好处（submit 的 benefits） */
const zModelBenefits = z.array(z.object({ title: z.string(), detail: z.string() })).optional();

const learnSubmit = (task: TaskRow, keys: CardKeys, codeToId: Map<string, string>) => ({
  description: "提交诊断与建议（只调一次）：action 为 new_card 或 edit_card 时 card 写完整的一张卡，edit_card 的 target_card 写要改的卡编号",
  input: {
    diagnosis: z.enum(DIAGNOSES),
    reason: z.string(),
    suggestion: z.string().optional(),
    action: z.enum(["none", "new_card", "edit_card"]),
    target_card: z.string().nullish(),
    card: zModelCard.nullish(),
    benefits: zModelBenefits,
    test_question: z.string().optional(),
  },
  accept: (a: Record<string, unknown>) => {
    const diagnosis = a.diagnosis as Diagnosis;
    const action = a.action as LearnVerdict["action"];
    const target = typeof a.target_card === "string" ? (keys.get(a.target_card.trim()) ?? null) : null;
    const needsCard = !NO_CARD.includes(diagnosis) && action !== "none";
    if (needsCard && action === "edit_card" && !target) return { ok: false as const, error: "改已有卡时 target_card 要写 get_conversation 或 search_knowledge 里出现过的卡编号。" };
    const content = needsCard ? cardFromModel(a.card, action === "edit_card" && target ? cardContentOf(target) : null, codeToId, task.stage) : null;
    if (needsCard && !content) return { ok: false as const, error: BAD_CARD };
    const output: LearnVerdict = {
      diagnosis,
      reason: clipText(a.reason, 300),
      suggestion: clipText(a.suggestion, 300),
      action,
      target: action === "edit_card" || diagnosis === "conflict" ? target : null,
      content,
      benefits: benefitsFromModel(a.benefits),
      testQuestion: clipText(a.test_question, 500),
    };
    return { ok: true as const, output, note: `${DIAGNOSIS_LABEL[diagnosis]} · ${ACTION_TEXT[action]}` };
  },
});

const AGENT_FAIL_TEXT: Record<AgentErrorKind, string> = {
  timeout: "Agent 超时，可以重新分析。",
  budget: "Agent 用量超过上限，可以重新分析。",
  no_submit: "Agent 没有交回结论，可以重新分析。",
  model_error: "AI 出错，可以重新分析。",
};

/** learning.analyze */
export async function analyzeLearning(data: Record<string, unknown>): Promise<void> {
  const taskId = String(data.taskId ?? "");
  const [task] = await db().select().from(T).where(eq(T.id, taskId)).limit(1);
  if (!task || task.status !== "analyzing") return;
  // 开始执行时记一下：超时补扫按最后更新时间算，排队等的时间不算进去
  const [started] = await db()
    .update(T)
    .set({ updatedAt: new Date() })
    .where(and(eq(T.id, task.id), eq(T.version, task.version), eq(T.status, "analyzing")))
    .returning({ id: T.id });
  if (!started) return;
  const finish = async (set: Partial<typeof T.$inferInsert>) => {
    await db()
      .update(T)
      .set({ ...set, version: task.version + 1, updatedAt: new Date() })
      .where(and(eq(T.id, task.id), eq(T.version, task.version), eq(T.status, "analyzing")));
  };
  try {
    await analyze(task, finish);
  } catch (e) {
    const message =
      e instanceof AgentError ? AGENT_FAIL_TEXT[e.kind] : e instanceof AiError ? (e.kind === "timeout" ? "AI 超时，可以重新分析。" : "AI 出错，可以重新分析。") : `分析出错：${e instanceof Error ? e.message : String(e)}`;
    await finish({ status: "failed", error: message });
    if (!(e instanceof AiError) && !(e instanceof AgentError)) console.error(JSON.stringify({ t: new Date().toISOString(), level: "error", job: "learning.analyze", taskId: task.id, err: e instanceof Error ? e.stack : String(e) }));
  }
}

type Finish = (set: Partial<typeof T.$inferInsert>) => Promise<void>;
type Common = Partial<typeof T.$inferInsert>;

async function analyze(task: TaskRow, finish: Finish) {
  if (task.kind === "card_review") return analyzeCardReview(task, finish);
  const [shop] = await db().select({ market: schema.shop.market }).from(schema.shop).where(eq(schema.shop.id, task.shopId)).limit(1);
  const products = await db().select({ id: schema.product.id, code: schema.product.code, name: schema.product.name, parentId: schema.product.parentId }).from(schema.product).where(eq(schema.product.merchantId, task.merchantId));
  const near = await neighbors(task, shop?.market ?? null);
  const taskIds = new Set(products.filter((p) => task.productIds.includes(p.id)).map((p) => p.parentId ?? p.id));
  const taskProducts = products.filter((p) => taskIds.has(p.id));
  const conversation = {
    source: task.source,
    note: task.note,
    stage: task.stage,
    products: taskProducts.map((p) => ({ code: p.code, name: p.name })),
    conversation: task.messages.map((m, i) => ({ n: i + 1, from: m.from, type: m.type, text: m.text, at: m.at, selected: m.selected })),
    similar_cards: near.cards.map((c) => ({ id: c.key, ...cardForModel(cardContentOf(c.row)), product_match: c.productMatch, stage_match: c.stageMatch, calls_30d: c.calls30 })),
    ...(near.pending.length ? { pending_cards: near.pending.map((p) => ({ title: p.title, conditions: p.conditions, product_match: p.productMatch, stage_match: p.stageMatch })) } : {}),
    related_qa: near.qa.map((q) => ({ questions: q.questions, answer: q.answer })),
  };
  const keys: CardKeys = new Map(near.cards.map((c) => [c.key, c.row]));
  const codeToId = new Map(products.map((p) => [p.code.trim().toUpperCase(), p.parentId ?? p.id]));
  const memo: RetrievalMemo = new Map();
  const { output: out } = await runAgent({
    purpose: "learn",
    merchantId: task.merchantId,
    learningTaskId: task.id,
    system: LEARN_AGENT_PROMPT,
    prompt: "分析这次的学习任务：先读会话，最后调用 submit 提交诊断与建议。",
    tools: learnTools({ task, market: shop?.market ?? null, conversation, keys, toCard: (raw, target) => cardFromModel(raw, target ? cardContentOf(target) : null, codeToId, task.stage), memo }),
    submit: learnSubmit(task, keys, codeToId),
  });
  const similar: LearningSimilar[] = near.cards.map((c) => ({ cardId: c.row.id, title: c.row.title, distance: Number(c.distance.toFixed(4)), productMatch: c.productMatch, stageMatch: c.stageMatch }));
  similar.push(...near.pending.map((p) => ({ cardId: null, taskId: p.taskId, title: p.title, distance: Number(p.distance.toFixed(4)), productMatch: p.productMatch, stageMatch: p.stageMatch })));
  const common = { diagnosis: out.diagnosis, reason: out.reason || null, suggestion: out.suggestion || null, similar, testQuestion: out.testQuestion || task.testQuestion };
  const t = { ...task, testQuestion: common.testQuestion };

  if (out.diagnosis === "covered") return finish({ ...common, status: "closed", result: "none_needed" });
  if (out.diagnosis === "insufficient") return finish({ ...common, status: "closed", result: "insufficient_evidence" });
  if (out.diagnosis === "missing_knowledge") return finish({ ...common, status: "closed", result: "need_qa" });
  if (out.diagnosis === "conflict") return finish({ ...common, status: "pending_review", targetCardId: out.target?.id ?? null, leadReason: "和现有的卡或问答说法冲突，要组长定" });
  if (out.action === "none" || !out.content) return finish({ ...common, status: "closed", result: "none_needed" });
  const content = out.content;
  const target = out.action === "edit_card" ? out.target : null;

  if (!target) {
    // 新卡：内部测试——改前按现有知识、改后加上这张卡，各模拟一次，进待审核
    const input = simInputOf(t);
    const base = { merchantId: task.merchantId, shopId: task.shopId, stage: task.stage, productIds: task.productIds, ...input, memo };
    const [before, after] = await Promise.all([simulateDraft(base), simulateDraft({ ...base, override: { content } })]);
    // 新卡先交会话处理人确认（RULE-KB-010）
    const who = await assignNewCard(task);
    await finish({ ...common, status: "pending_review", proposal: content, targetCardId: null, test: { question: input.question, before, after }, ...who });
    return notifyAssignee(task, who.assigneeId);
  }

  // 改已有卡：内容和原卡一样就不写新版本；否则直接复测，通过即生效（Agent 版本，标还没人看过）
  if (sameCardContent(cardContentOf(target), content)) return finish({ ...common, status: "closed", result: "none_needed", targetCardId: target.id });
  const retest = await retestProposal(t, content, { id: target.id, version: target.version }, [], memo);
  if (!retest.passed) return finish({ ...common, status: "closed", result: "retest_failed", proposal: content, targetCardId: target.id, retest, error: retest.failReason });
  await applyAgentEdit(task, common, content, target, retest, out.reason || out.suggestion || null, out.benefits);
}

/**
 * Agent 改已有卡、复测已通过：在同一事务里锁卡再判断——卡被下架或删除、分析期间被改过、RULE-KB-007 不允许直接生效时
 * 分别落待审核（体检的结束）、分析失败、待审核（建议栏写原因）；都满足才写 Agent 版本、标还没人看过。
 */
async function applyAgentEdit(
  task: TaskRow,
  common: Common,
  content: CardContent,
  targetRow: CardRow,
  retest: LearningRetest,
  note: string | null,
  benefits: CardBenefit[],
): Promise<"applied" | "held" | "changed" | "gone"> {
  const vec = needsEmbed(targetRow, content) ? await tryEmbedCard(content) : undefined;
  return db().transaction(async (tx) => {
    const [fresh] = await tx.select().from(C).where(eq(C.id, targetRow.id)).for("update");
    // 任务已不在分析中（超时补扫标了失败、或被别处改过）就整笔回滚，不留下改了卡却显示失败的任务
    const settle = async (set: Common) => {
      const rows = await tx
        .update(T)
        .set({ ...common, ...set, version: task.version + 1, updatedAt: new Date() })
        .where(and(eq(T.id, task.id), eq(T.version, task.version), eq(T.status, "analyzing")))
        .returning({ id: T.id });
      if (rows.length === 0) throw new Error("学习任务已不在分析中，这次改动没有写入");
    };
    // 原卡在分析期间被下架或删除：会话学习的内容当作新卡交给审核人（§11.19），审核人要重新复测；体检就此结束
    if (!fresh || fresh.status !== "published") {
      if (task.kind === "card_review") await settle({ status: "closed", result: "none_needed", proposal: content, retest, reason: "卡在体检期间被下架或删除，不再改。" });
      else await settle({ status: "pending_review", proposal: content, targetCardId: null, retest, suggestion: ["原卡在分析期间被下架或删除，改为新卡待审核。", common.suggestion].filter(Boolean).join(""), leadReason: "要改的卡在分析期间被下架或删除" });
      return "gone";
    }
    // 分析与复测期间卡被人或另一个 Agent 任务改过：不覆盖那次改动，这次作废，可以重新分析
    if (fresh.version !== targetRow.version) {
      await settle({ status: "failed", proposal: content, targetCardId: fresh.id, retest, error: `分析期间这张卡被改成了第 ${fresh.version} 版，这次改动没有写入，可以重新分析。` });
      return "changed";
    }
    const gate = await agentApplyAllowed(tx, task.merchantId, fresh.id);
    if (!gate.ok) {
      await settle({ status: "pending_review", proposal: content, targetCardId: fresh.id, retest, suggestion: [gate.reason, common.suggestion].filter(Boolean).join(""), leadReason: `AI 改卡没能自动生效：${gate.reason}` });
      return "held";
    }
    const card = await writeCardVersion(tx, {
      row: fresh,
      content,
      author: { kind: "agent" },
      vec,
      learningTaskId: task.id,
      note,
      benefits,
      retest: { passed: true, regressions: retest.regressions.length, failReason: null },
    });
    await settle({ status: "published", result: "card_updated", proposal: content, targetCardId: card.id, retest, publishedCardId: card.id, publishedVersion: card.version });
    await recordAgentUpdate(tx, card, { learningTaskId: task.id, regressions: retest.regressions.length });
    return "applied";
  });
}

const REVIEW_OUTCOME_TEXT = { keep: "无需更新", applied: "改了经验卡", held: "改动进待审核", retest_failed: "复测没通过", changed: "卡在体检期间被改过", gone: "卡已下架或删除" } as const;

/** 按卡体检：Agent 看卡与近 7 天的用例、自测后提交，keep 结束；revise 复测（加原样发送的用例）后按 RULE-KB-007 生效或进待审核 */
async function analyzeCardReview(task: TaskRow, finish: Finish) {
  const [card] = task.targetCardId
    ? await db()
        .select()
        .from(C)
        .where(and(eq(C.id, task.targetCardId), eq(C.merchantId, task.merchantId)))
        .limit(1)
    : [];
  if (!card || card.status !== "published") return finish({ status: "closed", result: "none_needed", reason: "卡已下架或删除，不再体检。" });
  const draftIds = task.evidence?.draftIds ?? [];
  const cases = await loadReviewCases(draftIds);
  const base = cardContentOf(card);
  const toCard = (raw: unknown) => cardFromModel(raw, base, new Map(), task.stage);
  const memo: RetrievalMemo = new Map();
  const { output: v } = await runAgent({
    purpose: "card_review",
    merchantId: task.merchantId,
    learningTaskId: task.id,
    system: REVIEW_AGENT_PROMPT,
    prompt: "给这张经验卡做体检：先看卡和用例，最后调用 submit 提交结论。",
    tools: reviewTools({ task, card, cases, toCard, memo }),
    submit: {
      description: "提交体检结论（只调一次）：keep 不改；revise 时 card 写改后的完整卡",
      input: { verdict: z.enum(["keep", "revise"]), reason: z.string(), suggestion: z.string().optional(), card: zModelCard.nullish(), benefits: zModelBenefits },
      accept: (a: Record<string, unknown>) => {
        const verdict = a.verdict === "revise" ? ("revise" as const) : ("keep" as const);
        const content = verdict === "revise" ? toCard(a.card) : null;
        if (verdict === "revise" && !content) return { ok: false as const, error: BAD_CARD };
        const output = { verdict, reason: clipText(a.reason, 300), suggestion: clipText(a.suggestion, 300), content, benefits: benefitsFromModel(a.benefits) };
        return { ok: true as const, output, note: verdict === "keep" ? "不改" : "改卡" };
      },
    },
  });
  const verdict = v.verdict;
  const common: Common = { diagnosis: verdict === "keep" ? "covered" : "process", reason: v.reason || null, suggestion: v.suggestion || null, similar: [] };
  // §20 EVT:card_reviewed
  const reviewed = (outcome: keyof typeof REVIEW_OUTCOME_TEXT) =>
    audit(systemActor(task.merchantId), {
      module: "reception",
      action: "card_reviewed",
      summary: `按卡体检「${card.title}」：${REVIEW_OUTCOME_TEXT[outcome]}`,
      targetType: "experience_card",
      targetId: card.id,
      data: { card_id: card.id, verdict, result: outcome, cases: cases.length, learningTaskId: task.id },
    });
  const content = v.content;
  if (verdict === "keep" || !content) {
    await finish({ ...common, status: "closed", result: "none_needed" });
    return reviewed("keep");
  }
  if (sameCardContent(base, content)) {
    await finish({ ...common, status: "closed", result: "none_needed" });
    return reviewed("keep");
  }
  const retest = await retestProposal(task, content, { id: card.id, version: card.version }, await sentCases(draftIds), memo);
  if (!retest.passed) {
    await finish({ ...common, status: "closed", result: "retest_failed", proposal: content, targetCardId: card.id, retest, error: retest.failReason });
    return reviewed("retest_failed");
  }
  return reviewed(await applyAgentEdit(task, common, content, card, retest, common.reason ?? common.suggestion ?? null, v.benefits));
}

/** 分析中超过 15 分钟没有动静（任务被杀、排队失败）就标分析失败，可以重新分析；learning.analyze 本身 10 分钟过期、不重试 */
export const STALE_ANALYZING_MS = 15 * 60_000;

export async function failStaleLearning(): Promise<number> {
  const rows = await db()
    .update(T)
    .set({ status: "failed", error: "分析任务中断，可以重新分析。", version: sql`${T.version} + 1`, updatedAt: new Date() })
    .where(and(eq(T.status, "analyzing"), sql`coalesce(${T.updatedAt}, ${T.createdAt}) < ${new Date(Date.now() - STALE_ANALYZING_MS)}`))
    .returning({ id: T.id });
  await failStaleAgentRuns(STALE_ANALYZING_MS);
  return rows.length;
}

// ── Agent 挑会话 ──

const S = schema.segment;
const CONV = schema.conversation;

/**
 * 一个商户这一轮挑出的会话段：最近 7 天已结束、非回补、买家会话、有人工回复、还没有学习任务；按信号打分。
 * 按段查消息一律带上会话条件：message 只有（会话、时间）索引，只按 segment_id 查会整表扫描。
 */
export async function pickCandidates(merchantId: string, limit = PICK_PER_MERCHANT) {
  const since = new Date(Date.now() - PICK_DAYS * 86400_000);
  const score = sql<number>`(
    case when exists (select 1 from draft d where d.segment_id = ${S.id} and d.card_id is not null and d.status in ('edited_sent', 'ignored')) then 3 else 0 end
    + case when exists (select 1 from draft_review r where r.segment_id = ${S.id} and r.edit_class in ('process', 'correction', 'supplement')) then 3 else 0 end
    + case when ${S.handedOff} then 2 else 0 end
    + case when exists (select 1 from ticket k where k.conversation_id = ${S.conversationId} and k.created_at >= ${S.startedAt} and k.created_at <= coalesce(${S.endedAt}, now())) then 2 else 0 end
    + case when (select count(*) from message m where m.conversation_id = ${S.conversationId} and m.segment_id = ${S.id}) >= 6 then 1 else 0 end
  )::int`;
  return db()
    .select({ segmentId: S.id, conversationId: S.conversationId, stage: S.stage, score })
    .from(S)
    .innerJoin(CONV, eq(CONV.id, S.conversationId))
    .where(
      and(
        eq(S.merchantId, merchantId),
        isNotNull(S.endedAt),
        gte(S.endedAt, since),
        eq(S.backfilled, false),
        eq(S.humanReplied, true),
        eq(CONV.buyerKind, "buyer"),
        // 按卡体检的任务也挂在会话段上，不挡会话学习挑这一段
        sql`not exists (select 1 from learning_task t where t.segment_id = ${S.id} and t.kind = 'conversation')`,
        // 合进别的任务的段也不再挑
        sql`not exists (select 1 from learning_task t where ${S.id} = any(t.merged_segment_ids))`,
        sql`${score} >= ${PICK_MIN_SCORE}`,
      ),
    )
    .orderBy(desc(score), desc(S.endedAt))
    .limit(limit);
}

/** 两个已归一化向量的余弦距离 */
const cosineDistance = (a: number[], b: number[]) => 1 - a.reduce((sum, x, i) => sum + x * (b[i] ?? 0), 0);

/**
 * 同一问题聚类（REQ-KB-013）：同店铺、同阶段（不跨店合并，任务按店铺给组长和确认人看）、买家最后一句的向量余弦距离不超过 LEARNING_CLUSTER_MAX_DISTANCE 的归为一类，按分数从高到低贪心归类，
 * 每类第一个（分最高的）做代表。向量化失败时不聚类，一段一类。stub 下用确定性替身向量。
 */
export async function clusterCandidates<T extends { stage: string; shopId: string; text: string }>(items: T[]): Promise<T[][]> {
  let vecs: number[][] | null = null;
  try {
    vecs = await embedTexts(items.map((x) => x.text || "（空）"));
  } catch {
    vecs = null;
  }
  const clusters: Array<{ head: number; members: T[] }> = [];
  items.forEach((item, i) => {
    const hit = vecs && item.text ? clusters.find((c) => items[c.head].stage === item.stage && items[c.head].shopId === item.shopId && items[c.head].text && cosineDistance(vecs![c.head], vecs![i]) <= LEARNING_CLUSTER_MAX_DISTANCE) : undefined;
    if (hit) hit.members.push(item);
    else clusters.push({ head: i, members: [item] });
  });
  return clusters.map((c) => c.members);
}

type MessageRowT = typeof schema.message.$inferSelect;

/** learning.pick：每个正常商户挑一轮（给了 merchantId 只挑这一家，手动补跑用），同一问题的多段合成一个学习任务，排分析 */
export async function pickLearning(data: Record<string, unknown> = {}): Promise<{ merchants: number; picked: number }> {
  const only = typeof data.merchantId === "string" ? data.merchantId : null;
  const merchants = await db()
    .select({ id: schema.merchant.id })
    .from(schema.merchant)
    .where(and(eq(schema.merchant.status, "active"), only ? eq(schema.merchant.id, only) : undefined));
  let picked = 0;
  for (const m of merchants) {
    const loaded: Array<{ segmentId: string; stage: string; shopId: string; conv: typeof CONV.$inferSelect; rows: MessageRowT[]; text: string }> = [];
    for (const cand of await pickCandidates(m.id)) {
      const [conv] = await db().select().from(CONV).where(eq(CONV.id, cand.conversationId)).limit(1);
      if (!conv) continue;
      const rows = (await db().select().from(schema.message).where(and(eq(schema.message.conversationId, cand.conversationId), eq(schema.message.segmentId, cand.segmentId))).orderBy(desc(schema.message.sentAt), desc(schema.message.createdAt)).limit(SNAPSHOT_MAX)).reverse();
      if (!rows.some((r) => r.senderRole === "buyer")) continue;
      loaded.push({ segmentId: cand.segmentId, stage: cand.stage, shopId: conv.shopId, conv, rows, text: buyerTextsOf(rows).at(-1) ?? "" });
    }
    for (const group of await clusterCandidates(loaded)) {
      const [head, ...rest] = group;
      const { conv, rows } = head;
      const products = await identifyProductsWithBasis({ merchantId: m.id, shopId: conv.shopId, buyerExternalId: conv.buyerExternalId, productCardIds: productCardIdsOf(rows), buyerTexts: buyerTextsOf(rows).slice(-5) });
      // 合进来的段：各带买家最后 3 句，前面插一行标出是第几段
      const extra = rest.flatMap((x, i) => [
        { id: `merged-${x.segmentId}`, from: "system" as const, type: "text", text: `（同一问题的第 ${i + 2} 段会话，${x.conv.buyerName}）`, at: x.rows.at(-1)!.sentAt.toISOString(), selected: false },
        ...x.rows.filter((r) => r.senderRole === "buyer").slice(-3).map((r) => snapshotOf(r, false)),
      ]);
      const [task] = await db()
        .insert(T)
        .values({
          merchantId: m.id,
          shopId: conv.shopId,
          conversationId: conv.id,
          segmentId: head.segmentId,
          source: "agent",
          messages: [...rows.map((r) => snapshotOf(r, false)), ...extra],
          productIds: products.ids,
          productBasis: basisText(products.basis),
          productStatus: productStatusOf(products.ids),
          stage: head.stage,
          testQuestion: buyerTextsOf(rows).at(-1) ?? null,
          mergedSegmentIds: rest.map((x) => x.segmentId),
          mergedCount: group.length,
        })
        .onConflictDoNothing()
        .returning();
      if (!task) continue;
      picked += 1;
      await enqueue("learning.analyze", { taskId: task.id }, { singletonKey: task.id });
    }
  }
  return { merchants: merchants.length, picked };
}
