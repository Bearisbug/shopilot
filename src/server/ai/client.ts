// DeepSeek chat/completions（ADR-011、ADR-014，§17）：JSON 输出、关闭思考、按用途给超时，每次调用记一行日志（§21）。AI_MODE=stub 时由 dev_ai_stub 决定替身回复，并记录最近一次出稿请求。
import { eq } from "drizzle-orm";
import { db, schema } from "@/server/db/client";
import { env } from "@/server/env";
import { stubBench } from "@/server/bench/stub";
import { stubAskIntent } from "@/server/voc/ask-prompt";
import { ruleFromPayload } from "@/server/voc/brief-rule";

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
export type AiKind = "draft" | "simulate" | "translate" | "extract" | "rewrite" | "summary" | "issue" | "compare" | "qa_extract" | "judge" | "voc_brief" | "voc_ask" | "voc_say" | "assistant" | "kb_pair" | "kb_variant" | "bench_ask" | "bench_judge" | "practice_buyer" | "practice_review";

export class AiError extends Error {
  constructor(public kind: "timeout" | "model_error" | "invalid_json", message: string) {
    super(message);
  }
}

/** 这次调用的 token：输入（含命中缓存的部分）、其中命中缓存的、输出；替身与接口没返回时为 null */
export type AiUsage = { inputTokens: number; cacheHitTokens: number; outputTokens: number };
export type AiResult = { content: string; model: string; latencyMs: number; usage?: AiUsage | null };

const TIMEOUT_MS: Record<AiKind, number> = { draft: 25_000, simulate: 25_000, translate: 10_000, extract: 15_000, rewrite: 6_000, summary: 6_000, issue: 15_000, compare: 15_000, qa_extract: 90_000, judge: 15_000, voc_brief: 20_000, voc_ask: 12_000, voc_say: 15_000, assistant: 45_000, kb_pair: 60_000, kb_variant: 45_000, bench_ask: 60_000, bench_judge: 15_000, practice_buyer: 20_000, practice_review: 45_000 };

/** 替身返回的模型名 */
export const STUB_MODEL = "stub";

/** 看得懂图片的模型（DeepSeek 官方文档 2026-12-21 核对：只有 deepseek-flash 收图片）；替身当作看得懂 */
const VISION_MODELS = new Set(["deepseek-flash"]);
export const modelSeesImages = () => env().AI_MODE === "stub" || VISION_MODELS.has(env().DEEPSEEK_MODEL);

/** think：先思考再答（低强度），思考也占 maxTokens；不急着要结果的后台判断才用。images：随最后一条用户消息一起交给模型看的图片（data URL 或 http 地址）；调用方先用 modelSeesImages 确认模型收图片 */
export async function chat(kind: AiKind, messages: ChatMessage[], opts: { json?: boolean; maxTokens?: number; stubHint?: string; images?: string[]; think?: boolean } = {}): Promise<AiResult> {
  const e = env();
  const started = Date.now();
  if (e.AI_MODE === "stub") return stubChat(kind, messages, opts.stubHint, started, opts.images?.length ?? 0);
  if (!e.DEEPSEEK_API_KEY) throw new AiError("model_error", "DEEPSEEK_API_KEY 未配置");
  const lastUser = messages.findLastIndex((m) => m.role === "user");
  const body = {
    model: e.DEEPSEEK_MODEL,
    messages: opts.images?.length
      ? messages.map((m, i) => (i === lastUser ? { role: m.role, content: [{ type: "text", text: m.content }, ...opts.images!.map((url): UserContentPart => ({ type: "image_url", image_url: { url } }))] satisfies UserContentPart[] } : m))
      : messages,
    stream: false,
    max_tokens: opts.maxTokens ?? 1200,
    ...(opts.think ? { thinking: { type: "enabled" }, reasoning_effort: "low" } : { thinking: { type: "disabled" } }),
    ...(opts.json ? { response_format: { type: "json_object" } } : {}),
  };
  const attempt = async () => {
    const t0 = Date.now();
    let res: Response;
    try {
      res = await fetch("https://api.deepseek.com/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${e.DEEPSEEK_API_KEY}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS[kind]),
      });
    } catch (err) {
      const timeout = isTimeout(err);
      logCall(kind, body.model, t0, undefined, timeout ? "timeout" : "network");
      throw new AiError(timeout ? "timeout" : "model_error", timeout ? "DeepSeek 超时" : String(err));
    }
    if (!res.ok) {
      logCall(kind, body.model, t0, undefined, `http_${res.status}`);
      throw new AiError("model_error", `DeepSeek HTTP ${res.status}`);
    }
    let json: { choices?: Array<{ message?: { content?: string } }>; model?: string; usage?: Usage };
    try {
      json = (await res.json()) as typeof json;
    } catch (err) {
      const timeout = isTimeout(err);
      logCall(kind, body.model, t0, undefined, timeout ? "timeout" : "bad_body");
      throw new AiError(timeout ? "timeout" : "model_error", timeout ? "DeepSeek 超时" : "DeepSeek 返回的不是 JSON");
    }
    const model = json.model ?? e.DEEPSEEK_MODEL;
    const content = json.choices?.[0]?.message?.content ?? "";
    if (!content.trim()) {
      logCall(kind, model, t0, json.usage, "empty");
      throw new AiError("model_error", "DeepSeek 返回空内容");
    }
    logCall(kind, model, t0, json.usage, null);
    return { content, model, latencyMs: Date.now() - started, usage: usageOf(json.usage) };
  };
  try {
    return await attempt();
  } catch (err) {
    // 只有翻译在 5xx 时重试一次（§17）
    if (kind === "translate" && err instanceof AiError && err.kind === "model_error" && /HTTP 5\d\d/.test(err.message)) {
      await new Promise((r) => setTimeout(r, 1000));
      return attempt();
    }
    throw err;
  }
}

// ── 流式与工具调用（悬浮助手，DESIGN §8「悬浮助手」）──

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
/** 用户消息可以是文字加图片（OpenAI 兼容的 content 数组；只有看得懂图片的模型能收图片） */
export type UserContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
export type StreamMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | UserContentPart[] }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
export type StreamTool = { name: string; description: string; parameters: Record<string, unknown> };
/** text 是回答的增量；end 收尾，带这一轮模型要调的工具（没有就是答完了）与 token */
export type StreamEvent = { type: "text"; delta: string } | { type: "end"; toolCalls: ToolCall[]; usage: AiUsage | null; model: string };

/**
 * 流式调 DeepSeek chat/completions，可带工具（OpenAI 兼容格式）。signal 中止时抛 AbortError，调用方据此记「已停止」。
 * AI_MODE=stub 时交给调用方给的替身，替身要给出确定性的增量与工具调用，测试才可跑。
 */
export async function* chatStream(
  kind: "assistant",
  messages: StreamMessage[],
  opts: { tools: StreamTool[]; maxTokens: number; signal: AbortSignal; stub: (messages: StreamMessage[], tools: StreamTool[]) => AsyncIterable<StreamEvent> },
): AsyncGenerator<StreamEvent> {
  const e = env();
  if (e.AI_MODE === "stub") {
    yield* opts.stub(messages, opts.tools);
    return;
  }
  if (!e.DEEPSEEK_API_KEY) throw new AiError("model_error", "DEEPSEEK_API_KEY 未配置");
  const body = {
    model: e.DEEPSEEK_MODEL,
    messages,
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: opts.maxTokens,
    thinking: { type: "disabled" },
    ...(opts.tools.length ? { tools: opts.tools.map((t) => ({ type: "function", function: t })) } : {}),
  };
  const t0 = Date.now();
  const signal = AbortSignal.any([opts.signal, AbortSignal.timeout(TIMEOUT_MS[kind])]);
  let res: Response;
  try {
    res = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${e.DEEPSEEK_API_KEY}` },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (opts.signal.aborted) throw err;
    const timeout = isTimeout(err);
    logCall(kind, body.model, t0, undefined, timeout ? "timeout" : "network");
    throw new AiError(timeout ? "timeout" : "model_error", timeout ? "DeepSeek 超时" : String(err));
  }
  if (!res.ok || !res.body) {
    logCall(kind, body.model, t0, undefined, `http_${res.status}`);
    throw new AiError("model_error", `DeepSeek HTTP ${res.status}`);
  }
  type Chunk = { model?: string; usage?: Usage; choices?: Array<{ delta?: { content?: string | null; tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }> } }> };
  const calls: ToolCall[] = [];
  let usage: Usage | undefined;
  let model = body.model;
  let buf = "";
  const decoder = new TextDecoder();
  try {
    for await (const bytes of res.body as unknown as AsyncIterable<Uint8Array>) {
      buf += decoder.decode(bytes, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") continue;
        const chunk = JSON.parse(data) as Chunk;
        if (chunk.model) model = chunk.model;
        if (chunk.usage) usage = chunk.usage;
        const delta = chunk.choices?.[0]?.delta;
        if (delta?.content) yield { type: "text", delta: delta.content };
        for (const c of delta?.tool_calls ?? []) {
          const cur = (calls[c.index] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
          if (c.id) cur.id = c.id;
          if (c.function?.name) cur.function.name += c.function.name;
          if (c.function?.arguments) cur.function.arguments += c.function.arguments;
        }
      }
    }
  } catch (err) {
    if (opts.signal.aborted) {
      logCall(kind, model, t0, usage, "aborted");
      throw err;
    }
    const timeout = isTimeout(err);
    logCall(kind, model, t0, usage, timeout ? "timeout" : "bad_body");
    throw new AiError(timeout ? "timeout" : "model_error", timeout ? "DeepSeek 超时" : "DeepSeek 流式返回中断");
  }
  logCall(kind, model, t0, usage, null);
  yield { type: "end", toolCalls: calls.filter(Boolean), usage: usageOf(usage), model };
}

type Usage = { prompt_tokens?: number; completion_tokens?: number; prompt_cache_hit_tokens?: number };

const usageOf = (u: Usage | undefined): AiUsage | null =>
  u ? { inputTokens: u.prompt_tokens ?? 0, cacheHitTokens: u.prompt_cache_hit_tokens ?? 0, outputTokens: u.completion_tokens ?? 0 } : null;

const isTimeout = (err: unknown) => err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");

/** 每次调用 DeepSeek 一行日志（§21）：用途、模型、耗时、token 数、成败与错误类别；不记提示词与买家内容 */
function logCall(kind: AiKind, model: string, t0: number, usage: Usage | undefined, error: string | null) {
  console.log(
    JSON.stringify({
      t: new Date().toISOString(),
      level: error ? "warn" : "info",
      msg: "deepseek call",
      kind,
      model,
      ms: Date.now() - t0,
      promptTokens: usage?.prompt_tokens ?? null,
      completionTokens: usage?.completion_tokens ?? null,
      ok: !error,
      error,
    }),
  );
}

/** 解析模型的 JSON 输出；不是对象时抛 invalid_json */
export function parseJson(content: string): Record<string, unknown> {
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
  try {
    const v = JSON.parse(trimmed) as unknown;
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // 落到下面
  }
  throw new AiError("invalid_json", "模型输出不是合法 JSON");
}

// ── 替身 ──

type StubReply = { reply: string; confidence: number; handoff: boolean; reason: string; insufficient: boolean; used_sources: number[] };

/**
 * 替身出稿回复（TEST.md §3「AI 替身」、API-MOCK-008）；timeout 不返回内容，invalid_json 返回非 JSON 文本。
 * 请求带资料片段时，normal 在 used_sources 里引用第 1 段；请求带图片时回复末尾加「（替身看了 N 张图片）」（见 stubChat）。
 */
export const STUB_REPLIES: Record<string, StubReply | string | null> = {
  normal: { reply: "您好！关于「{ask}」，我们已经收到，会尽快为您处理。", confidence: 0.85, handoff: false, reason: "none", insufficient: false, used_sources: [] },
  low_confidence: { reply: "关于「{ask}」，我需要再确认一下。", confidence: 0.4, handoff: false, reason: "low_confidence", insufficient: false, used_sources: [] },
  handoff: { reply: "好的，我请同事马上为您处理，请稍等。", confidence: 0.9, handoff: true, reason: "human_request", insufficient: false, used_sources: [] },
  invalid_json: "好的，这是一段不是 JSON 的文本。",
  timeout: null,
  insufficient: { reply: "关于「{ask}」，我请同事核实后回复您。", confidence: 0.9, handoff: false, reason: "none", insufficient: true, used_sources: [] },
};

/** 替身模式下飞书卡片的一句话总结（固定文案） */
export const STUB_SUMMARY = "AI 替身总结：买家发来新消息，正在等待客服认领。";

/** 替身问题提取：按关键词归到默认类别（类别表里没有就归「其他」），总结取买家第一句 */
const STUB_ISSUE_RULES: Array<[RegExp, string]> = [
  [/物流|快递|发货|到货|tracking|ship|deliver/i, "物流查询"],
  [/退款|退货|换货|refund|return/i, "退换货与退款"],
  [/发票|开票|invoice/i, "开票"],
  [/取消|改地址|修改订单|cancel/i, "订单修改与取消"],
  [/优惠|券|折扣|coupon|voucher|discount/i, "优惠与活动"],
  [/坏|故障|连不上|不能用|识别不到|broken|not working/i, "产品使用与故障"],
  [/库存|现货|有货|价格|规格|stock|price/i, "商品咨询（库存、规格、价格）"],
];
/** 替身诉求：按关键词认，都不像记 other */
const STUB_APPEAL_RULES: Array<[RegExp, string]> = [
  [/退款|refund/i, "refund"],
  [/换货|换一个|exchange/i, "exchange"],
  [/维修|保修|repair|warranty/i, "repair"],
  [/配件|少了|缺件|missing part/i, "parts"],
  [/怎么用|怎么设置|how to|setup/i, "howto"],
  [/到哪|进度|物流|快递|tracking|where is/i, "progress"],
  [/优惠|券|折扣|coupon|voucher|discount/i, "promo"],
];
const STUB_NEED = /能不能|可不可以|可以.{0,12}吗|支持.{0,12}吗|can it|does it support|is it possible/i;
const STUB_CANNOT = /不支持|做不到|不能|没有这个功能|not support|cannot|can't/i;
/** 替身的痛点、退换原因、出现条件与买家原词：原话取整行或匹配到的几个字 */
const STUB_PAINS: Array<[RegExp, string]> = [
  [/识别不到|认不到|连不上|not detected|tak detect/i, "compat"],
  [/不会装|怎么设置|how to (?:setup|install)/i, "setup"],
  [/卡顿|卡住|\blag/i, "lag"],
  [/黑屏|开不了机|black screen/i, "dead"],
  [/太暗|光线暗|too dark|gelap/i, "dark"],
  [/跟丢|loses? track/i, "lost"],
  [/杂音|听不清|noise|bising/i, "sound"],
  [/没电|battery/i, "battery"],
  [/竖屏|vertical/i, "frame"],
];
const STUB_REASONS: Array<[RegExp, string]> = [
  [/识别不到|认不到|连不上|用不了|not working|not detected/i, "broken"],
  [/少了|缺件|到货就坏|damaged/i, "damaged"],
  [/和描述|not as described/i, "mismatch"],
  [/太久|too long/i, "late"],
  [/买错|wrong model/i, "wrong"],
  [/不想要|changed? my mind/i, "regret"],
];
const STUB_CONDITIONS: Array<[RegExp, string]> = [
  [/windows ?\d*|macbook|mac\b|iphone|android|安卓/i, "system"],
  [/固件 ?\d[\d.]*|firmware v?\d[\d.]*/i, "firmware"],
  [/usb hub|扩展坞|转接头|bluetooth|蓝牙|wi-?fi|hdmi/i, "connection"],
];
const STUB_WORD = /拿来[^，。！？\s]{2,12}|for my [a-z]+(?: [a-z]+)?|no cameraman|live seorang diri/i;
const STUB_COMPETITOR = /(?:比|跟|和|vs\.?|than|compared (?:to|with))\s*([A-Z][A-Za-z0-9]*(?:\s+[A-Z0-9][A-Za-z0-9]*)?)/;

/**
 * 替身问题提取：按关键词归到默认类别（类别表里没有就归「其他」），总结取买家第一句；
 * 所选类别列了二级且对话里出现某个二级名时取它；功能取买家原话里出现的清单名（有抱怨词记抱怨、有夸奖词记夸、否则记问）；
 * 买家问「能不能 / 支持…吗」记一条需求（名字取那句话去掉标点后的前 20 字），客服说了做不到才记 cannot；
 * 买家说「比 / 跟 / than + 大写开头的名字」记一个竞品；痛点、退换原因、出现条件、买家原词按关键词认。清单都从系统提示词里按「类别：」「二级：」「功能清单：」各行读
 */
function stubIssue(system: string, transcript: string): string {
  const lines = transcript.split("\n");
  const buyerLines = lines.filter((l) => l.startsWith("买家：")).map((l) => l.slice(3).trim());
  const agentText = lines.filter((l) => l.startsWith("客服：") || l.startsWith("AI：")).join("\n");
  const buyer = buyerLines.join("\n");
  const firstBuyer = buyerLines[0] ?? "";
  const listed = new Set((system.match(/类别：(.*)/)?.[1] ?? "").split("、").map((x) => x.trim()));
  const hit = STUB_ISSUE_RULES.find(([re]) => re.test(transcript))?.[1];
  const category = hit && listed.has(hit) ? hit : "其他";
  const subs = system.split("\n").find((l) => l.startsWith(`二级：${category}：`))?.slice(`二级：${category}：`.length).split("、") ?? [];
  const featureNames = system
    .split("\n")
    .filter((l) => l.startsWith("功能清单："))
    .flatMap((l) => l.slice(l.indexOf("：", 5) + 1).split("、"));
  const attitude = /不好|太差|坏了|失望|bad|poor|terrible/i.test(buyer) ? "complain" : /很好|好用|喜欢|满意|great|love|awesome/i.test(buyer) ? "praise" : "ask";
  const features = [...new Set(featureNames)].filter((n) => n && buyer.toLowerCase().includes(n.toLowerCase())).slice(0, 6).map((name) => ({ name, attitude }));
  const zh = (x: string) => (/[\u4e00-\u9fff]/.test(x) ? null : `[译文] ${x}`);
  const ask = buyerLines.find((l) => STUB_NEED.test(l));
  const cannot = STUB_CANNOT.test(agentText);
  const needs = ask ? [{ name: [...ask.replace(/[\s\p{P}]/gu, "")].slice(0, 20).join(""), verdict: cannot ? "cannot" : "unknown", basis: cannot ? "agent" : "none", quote: ask, quote_zh: zh(ask) }] : [];
  const rival = buyerLines.map((l) => ({ l, m: l.match(STUB_COMPETITOR) })).find((x) => x.m);
  const competitors = rival
    ? [
        {
          name: rival.m![1],
          aspects: [/价格|便宜|贵|price|cheap/i.test(rival.l) ? "价格" : null, /画质|清晰|quality/i.test(rival.l) ? "画质" : null].filter(Boolean),
          lean: /你们(的)?更好|还是你们|yours is better/i.test(buyer) ? "us" : /它更好|他们更好|theirs is better/i.test(buyer) ? "them" : "none",
          quote: rival.l,
          quote_zh: zh(rival.l),
        },
      ]
    : [];
  const originals = buyerLines.map((l) => l.replace(/（译文：.*$/, "").trim());
  const lineOf = (re: RegExp) => originals.find((l) => re.test(l));
  const pains = STUB_PAINS.flatMap(([re, code]) => (lineOf(re) ? [{ code, quote: lineOf(re) }] : []));
  const conditions = STUB_CONDITIONS.flatMap(([re, kind]) => originals.flatMap((l) => l.match(re)?.[0] ?? []).slice(0, 1).map((quote) => ({ kind, quote })));
  const word = originals.map((l) => l.match(STUB_WORD)?.[0]).find(Boolean);
  const wantsBack = /退款|退货|换货|refund|return|exchange/i.test(buyer);
  const reason = wantsBack ? STUB_REASONS.find(([re]) => lineOf(re)) : undefined;
  return JSON.stringify({
    summary: `买家咨询：${firstBuyer.slice(0, 30) || "（无文字）"}`,
    category,
    subcategory: subs.find((x) => x && transcript.includes(x)) ?? null,
    appeal: STUB_APPEAL_RULES.find(([re]) => re.test(buyer))?.[1] ?? "other",
    features,
    needs,
    competitors,
    pains,
    words: word ? [{ text: word, zh: zh(word) }] : [],
    conditions,
    return_reason: reason ? { code: reason[1], quote: lineOf(reason[0]) } : null,
  });
}

/**
 * 替身草稿对比：两段文字去空白后相同记语义一致；人工回复包含草稿记补充信息；长度相近记仅语言润色；其余记弃用重写。
 * 载荷是 draft.compare 发出的 JSON（draft、human）。
 */
function stubCompare(rest: Array<{ role: string; content: string }>): string {
  let p: { draft?: string; human?: string } = {};
  try {
    p = JSON.parse(rest.find((m) => m.role === "user")?.content ?? "{}") as typeof p;
  } catch {
    // 落到下面按空串比
  }
  const squash = (x: string | undefined) => (x ?? "").replace(/\s+/g, "");
  const [draft, human] = [squash(p.draft), squash(p.human)];
  const ratio = draft ? human.length / draft.length : 0;
  const [cls, consistency] =
    draft === human ? ["same", "same"] : human.includes(draft) ? ["supplement", "partial"] : ratio >= 0.7 && ratio <= 1.3 ? ["polish", "same"] : ["rewrite", "different"];
  return JSON.stringify({ edit_class: cls, consistency, reason: "替身：按字面比较", evidence: (p.human ?? "").slice(0, 40) });
}

/**
 * 替身整理问答：资料片段按句切开，取前 3 句（每句 ≥ 8 个字）各出一条候选；问法是「关于「句子前 30 字」？」，回复是整句；
 * 句子里出现了产品清单里的物料编码或名称就带上那个编码；阶段一律「全部阶段」。
 */
function stubQaExtract(rest: Array<{ role: string; content: string }>): string {
  let payload: { text?: string; products?: Array<{ code: string; name: string; aliases?: string[] }> } = {};
  try {
    payload = JSON.parse(rest.find((m) => m.role === "user")?.content ?? "{}");
  } catch {
    // 落到空载荷
  }
  const sentences = (payload.text ?? "")
    .split(/[。！？!?\n]+/)
    .map((x) => x.trim())
    .filter((x) => [...x].length >= 8)
    .slice(0, 3);
  const items = sentences.map((x) => ({
    questions: [`关于「${[...x].slice(0, 30).join("")}」？`],
    answer: x,
    stage: "any",
    product_codes: (payload.products ?? []).filter((pr) => [pr.code, pr.name, ...(pr.aliases ?? [])].some((w) => w && x.toLowerCase().includes(w.toLowerCase()))).map((pr) => pr.code),
    excerpt: x,
  }));
  return JSON.stringify({ items });
}

/** 替身复测判定：一律不比改前差；载荷里出现「变差」时判变差 */
function stubJudge(rest: Array<{ role: string; content: string }>): string {
  const content = rest.find((m) => m.role === "user")?.content ?? "";
  const worse = content.includes("变差");
  return JSON.stringify({ not_worse: !worse, reason: worse ? "替身：改后变差" : "替身：改后不比改前差" });
}

/** 替身周简报：读 user 里的载荷，用规则版的句式写，总结论前加「（替身）」；同一载荷每次相同 */
function stubVocBrief(rest: Array<{ role: string; content: string }>): string {
  return JSON.stringify(ruleFromPayload(JSON.parse(rest.find((m) => m.role === "user")?.content ?? "{}"), "（替身）"));
}

/** 场景说法替身：按规则拼，标题带「（替身）」 */
function stubVocSay(rest: Array<{ role: string; content: string }>): string {
  const f = JSON.parse(rest.find((m) => m.role === "user")?.content ?? "{}") as { scene: string; asks: string[]; products: Array<{ name: string }> };
  return JSON.stringify({ title: `（替身）${f.scene}，用 ${f.products[0]?.name ?? "这款产品"}`, image: `${f.scene}的真实使用画面`, video: f.asks[0] ? `开头回答「${f.asks[0]}」，再演示一遍` : "从开箱拍到用起来" });
}

/** 出稿请求 user 载荷里有没有资料片段 */
function stubHasKnowledge(rest: Array<{ role: string; content: string }>): boolean {
  try {
    const payload = JSON.parse(rest.find((m) => m.role === "user")?.content ?? "{}") as { knowledge?: unknown[] };
    return Array.isArray(payload.knowledge) && payload.knowledge.length > 0;
  } catch {
    return false;
  }
}

async function stubChat(kind: AiKind, messages: ChatMessage[], hint: string | undefined, started: number, images: number): Promise<AiResult> {
  const system = messages.find((m) => m.role === "system")?.content ?? "";
  const rest = messages.filter((m) => m.role !== "system").map((m) => ({ role: m.role, content: m.content }));
  const [row] = await db().select().from(schema.devAiStub).where(eq(schema.devAiStub.id, 1)).limit(1);
  const next = kind === "draft" ? (row?.next ?? "normal") : "normal";
  // 只记出稿请求（模拟器「最近一次请求」看的是出稿）；单次设定用过即回到 normal
  if (kind === "draft") {
    const lastRequest = { kind, at: new Date().toISOString(), model: "stub", system, messages: rest, ...(images ? { images } : {}) };
    const consume = !!row && !row.sticky && row.next !== "normal";
    await db()
      .insert(schema.devAiStub)
      .values({ id: 1, lastRequest, next: "normal" })
      .onConflictDoUpdate({ target: schema.devAiStub.id, set: { lastRequest, ...(consume ? { next: "normal" } : {}), updatedAt: new Date() } });
  }
  const done = (content: string) => ({ content, model: STUB_MODEL, latencyMs: Date.now() - started });
  // 改写一律返回买家原话，不受 next 影响，也不记入 lastRequest（API-MOCK-008）
  if (kind === "rewrite") return done(JSON.stringify({ query: hint ?? "" }));
  if (kind === "translate") return done(`[译文] ${hint ?? ""}`.trim());
  if (kind === "summary") return done(STUB_SUMMARY);
  if (kind === "issue") return done(stubIssue(system, hint ?? ""));
  if (kind === "compare") return done(stubCompare(rest));
  if (kind === "qa_extract") return done(stubQaExtract(rest));
  if (kind === "judge") return done(stubJudge(rest));
  if (kind === "voc_brief") return done(stubVocBrief(rest));
  if (kind === "voc_say") return done(stubVocSay(rest));
  if (kind === "voc_ask") return done(JSON.stringify(stubAskIntent(rest.find((m) => m.role === "user")?.content ?? "{}")));
  // 重复内容的建议按规则给，由调用方算好传进来
  if (kind === "kb_pair") return done(hint ?? "{}");
  if (kind === "bench_ask" || kind === "bench_judge" || kind === "practice_buyer" || kind === "practice_review") return done(stubBench(kind, rest.find((m) => m.role === "user")?.content ?? "{}"));
  if (kind === "extract") return done(JSON.stringify({ buyerName: "PT Contoh Sdn Bhd", address: "12 Jalan Contoh, 50000 Kuala Lumpur", email: "finance@contoh.example", taxId: "C1234567890" }));
  const reply = STUB_REPLIES[next];
  if (!reply) throw new AiError("timeout", "替身：超时");
  if (typeof reply === "string") return done(reply);
  const ask = (hint ?? "").slice(0, 40);
  const used = next === "normal" && stubHasKnowledge(rest) ? [1] : reply.used_sources;
  const card = stubCard(rest);
  const byCard = card?.action === "handoff" ? { handoff: true, reason: "card" } : {};
  // 请求带图片时在回复末尾写明看了几张，测试据此确认图片交到了模型
  const seen = images ? `（替身看了 ${images} 张图片）` : "";
  return done(JSON.stringify({ ...reply, reply: reply.reply.replace("{ask}", ask) + seen, used_sources: used, card, ...byCard }));
}

type StubCardPayload = {
  cards?: Array<{ id: string; steps: Array<{ n: number; branches?: Array<{ when: string; then: string }> }> }>;
  active_card?: { id: string; step: number } | null;
  latest_buyer_message?: string;
};

/**
 * 替身用卡：有 active_card 就接着用它、步骤加 1（不超过最后一步），否则用第一张候选卡的第 1 步；
 * 这一步有分支、且买家最新消息包含分支条件原文时按分支走（转人工、建工单、跳到第 n 步）。没有候选卡时为 null。
 */
function stubCard(rest: Array<{ role: string; content: string }>) {
  let p: StubCardPayload = {};
  try {
    p = JSON.parse(rest.find((m) => m.role === "user")?.content ?? "{}") as StubCardPayload;
  } catch {
    return null;
  }
  const cards = p.cards ?? [];
  if (cards.length === 0) return null;
  const active = p.active_card ? cards.find((c) => c.id === p.active_card!.id) : undefined;
  const card = active ?? cards[0];
  let step = active ? Math.min(p.active_card!.step + 1, card.steps.length) : 1;
  const msg = (p.latest_buyer_message ?? "").toLowerCase();
  const branch = card.steps[step - 1]?.branches?.find((b) => b.when.trim() && msg.includes(b.when.trim().toLowerCase()));
  let action: "continue" | "handoff" | "ticket" = "continue";
  if (branch?.then === "转人工") action = "handoff";
  else if (branch?.then === "建工单") action = "ticket";
  else if (branch && branch.then !== "结束") step = Number(branch.then.match(/\d+/)?.[0] ?? step);
  return { id: card.id, step, reason: "替身：调用条件成立", action, ticket_summary: action === "ticket" ? `替身：${branch!.when}` : null };
}
