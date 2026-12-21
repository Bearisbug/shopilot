// 发到店外的买家原话（FLOW-VOC、REQ-OPS-002）：突增专题、汇总分享、跟踪专题报告里放几句代表性原话。
// 挑法：不同买家优先，其次不同平台、不同市场，同等条件取较新的；只取买家自己发的文字消息。
// 遮蔽：买家名、收件人姓名、订单号、电话、邮箱、地址换成「[买家名]」等占位，店铺名不遮；原文与译文都遮。
import { and, asc, eq, inArray } from "drizzle-orm";
import type { VocQuote } from "@/contracts/voc";
import type { VocQuoteRef } from "@/contracts/voc-v2";
import { db, schema } from "@/server/db/client";
import { tokens } from "./clusters";
import type { Labeled, VocScope } from "./service";

const M = schema.message;
const O = schema.order;
/** 太短的消息（「hi」「?」）不当原话 */
const MIN_CHARS = 8;
/** 原话最多多少字，超出截断加省略号 */
const MAX_CHARS = 280;

/** 能确定的敏感信息：这些原样出现时整串换掉 */
export type MaskKnown = { names: string[]; orders: string[]; phones: string[]; addresses: string[] };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;
/** 电话：8 位以上数字，可带 + 和空格、横线、括号 */
const PHONE = /(?<![\p{L}\p{N}])\+?\d[\d\s()-]{6,}\d(?![\p{L}\p{N}])/gu;
const DATE = /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/;
/** 订单号：10 位以上的数字或数字字母混排（Shopee 订单号如 2412180ABCDEF1，TikTok 是 18 位数字） */
const ORDER_NO = /(?<![\p{L}\p{N}])(?=[A-Z0-9]*\d)[A-Z0-9]{10,}(?![\p{L}\p{N}])/gu;
/** 地址：拉丁文路名关键词起头的一段，或中文「…路 / 街 …号」 */
const ADDRESS = /(?<![\p{L}])(?:no\.?\s*\d+[a-z]?,?\s*)?(?:jalan|jln\.?|lorong|taman|persiaran|street|st\.|road|rd\.|avenue|ave\.|soi|thanon|đường|phố)\s[^\n,.;!?]{2,60}|[\p{Script=Han}\d]{0,20}(?:路|街|巷|弄|大道)[\p{Script=Han}\d-]{0,10}号/giu;

/** 把原话里的敏感信息换成占位；已知的先换（更准），再按格式兜底 */
export function maskText(text: string, known: MaskKnown): string {
  let out = text;
  const swap = (values: string[], label: string) => {
    for (const v of [...new Set(values.map((x) => x.trim()).filter((x) => x.length >= 2))].sort((a, b) => b.length - a.length)) {
      out = out.replace(new RegExp(escape(v), "giu"), label);
    }
  };
  swap(known.addresses, "[地址]");
  swap(known.orders, "[订单号]");
  swap(known.phones, "[电话]");
  swap(known.names, "[买家名]");
  return out
    .replace(EMAIL, "[邮箱]")
    .replace(ADDRESS, "[地址]")
    .replace(ORDER_NO, "[订单号]")
    .replace(PHONE, (m) => ((m.match(/\d/g)?.length ?? 0) >= 8 && !DATE.test(m.trim()) ? "[电话]" : m));
}

/** 挑 n 段：每次选和已选的买家、平台、市场重合最少的，同分取较新的 */
export function pickRepresentative<T extends Pick<Labeled, "id" | "buyerName" | "platform" | "market" | "startedAt"> & { buyerKey?: string }>(segs: T[], n: number): T[] {
  const left = [...segs].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime() || a.id.localeCompare(b.id));
  const out: T[] = [];
  const buyers = new Set<string>();
  const platforms = new Set<string>();
  const markets = new Set<string>();
  while (out.length < n && left.length) {
    let best = 0;
    let bestScore = -1;
    left.forEach((s, i) => {
      const score = (buyers.has(s.buyerKey ?? s.buyerName) ? 0 : 4) + (platforms.has(s.platform) ? 0 : 2) + (markets.has(s.market) ? 0 : 1);
      if (score > bestScore) {
        best = i;
        bestScore = score;
      }
    });
    const [s] = left.splice(best, 1);
    out.push(s);
    buyers.add(s.buyerKey ?? s.buyerName);
    platforms.add(s.platform);
    markets.add(s.market);
  }
  return out;
}

export const clip = (s: string) => (s.length > MAX_CHARS ? `${s.slice(0, MAX_CHARS)}…` : s);

/**
 * 从这些段里挑 n 句遮蔽后的原话：先按买家、平台、市场分散挑段，每段取第一条够长的买家文字消息；
 * 段里没有够长的买家消息就换下一段
 */
export async function maskedQuotes(scope: VocScope, segs: Labeled[], n: number): Promise<VocQuote[]> {
  return (await maskedQuoteRefs(scope, segs, n)).map((q) => ({ text: q.text, translation: q.translation, platform: q.platform, market: q.market, date: q.day }));
}

/** 同 maskedQuotes，另带段与消息编号、店铺名：周简报的事实包要按编号换回原话、链接到那一段 */
export const maskedQuoteRefs = (scope: VocScope, segs: Labeled[], n: number) => quoteRefs(scope, segs, n, true);
/** 登录后页面（提问的回答）用：同样的挑法，不遮蔽 */
export const plainQuoteRefs = (scope: VocScope, segs: Labeled[], n: number) => quoteRefs(scope, segs, n, false);

async function quoteRefs(scope: VocScope, segs: Labeled[], n: number, mask: boolean): Promise<VocQuoteRef[]> {
  if (n <= 0 || segs.length === 0) return [];
  const order = pickRepresentative(segs, segs.length);
  const candidates = order.slice(0, Math.max(n * 4, 12));
  const ids = candidates.map((s) => s.id);
  const msgs = await db()
    .select({ id: M.id, segmentId: M.segmentId, text: M.text, translation: M.translation })
    .from(M)
    .where(and(eq(M.merchantId, scope.merchantId), inArray(M.segmentId, ids), eq(M.senderRole, "buyer"), eq(M.type, "text")))
    .orderBy(asc(M.sentAt));
  const first = new Map<string, { id: string; text: string; translation: string | null }>();
  for (const m of msgs) {
    const text = m.text?.trim();
    if (!m.segmentId || !text || text.length < MIN_CHARS || first.has(m.segmentId)) continue;
    first.set(m.segmentId, { id: m.id, text, translation: m.translation?.trim() || null });
  }
  const picked = candidates.filter((s) => first.has(s.id)).slice(0, n);
  const orderRefs = picked.flatMap((s) => (s.orderKey ? [s.orderKey] : []));
  const recipients = new Map<string, { name?: string; phone?: string; address?: string }>();
  if (mask && orderRefs.length) {
    const rows = await db()
      .select({ shopId: O.shopId, ext: O.externalOrderId, recipient: O.recipient, buyerName: O.buyerName })
      .from(O)
      .where(and(eq(O.merchantId, scope.merchantId), inArray(O.externalOrderId, orderRefs.map((k) => k.slice(k.indexOf(":") + 1)))));
    for (const r of rows) recipients.set(`${r.shopId}:${r.ext}`, { ...(r.recipient ?? {}), name: r.recipient?.name ?? r.buyerName ?? undefined });
  }
  return picked.map((s) => {
    const q = first.get(s.id)!;
    if (!mask) return { segmentId: s.id, messageId: q.id, text: clip(q.text), translation: q.translation && q.translation !== q.text ? clip(q.translation) : null, platform: s.platform, market: s.market, shopName: s.shopName, day: s.day };
    const r = s.orderKey ? recipients.get(s.orderKey) : undefined;
    const known: MaskKnown = {
      names: [s.buyerName, r?.name ?? ""],
      orders: s.orderKey ? [s.orderKey.slice(s.orderKey.indexOf(":") + 1)] : [],
      phones: r?.phone ? [r.phone] : [],
      addresses: r?.address ? [r.address] : [],
    };
    const translation = q.translation && q.translation !== q.text ? clip(maskText(q.translation, known)) : null;
    return { segmentId: s.id, messageId: q.id, text: clip(maskText(q.text, known)), translation, platform: s.platform, market: s.market, shopName: s.shopName, day: s.day };
  });
}

export type BuyerQuote = { messageId: string | null; text: string; translation: string | null };

/**
 * 列表与详情里每段显示的那句买家原话（voc2 §7.3，确定性，不调模型）：
 * 段里有需求或竞品的原话（preferred）时用它，并标到包含它的那条买家消息；否则取和 AI 问题总结重合字最多的买家文字消息（原文或译文任一）；
 * 都不重合时取第一条不少于 MIN_CHARS 个字的买家消息。登录后的页面用，不遮蔽
 */
export async function buyerQuotes(scope: VocScope, segs: Array<Pick<Labeled, "id" | "summary">>, preferred: Map<string, string> = new Map()): Promise<Map<string, BuyerQuote>> {
  const out = new Map<string, BuyerQuote>();
  if (!segs.length) return out;
  const msgs = await db()
    .select({ id: M.id, segmentId: M.segmentId, text: M.text, translation: M.translation })
    .from(M)
    .where(and(eq(M.merchantId, scope.merchantId), inArray(M.segmentId, segs.map((s) => s.id)), eq(M.senderRole, "buyer"), eq(M.type, "text")))
    .orderBy(asc(M.sentAt), asc(M.id));
  const bySeg = new Map<string, Array<{ id: string; text: string; translation: string | null }>>();
  for (const m of msgs) {
    const text = m.text?.trim();
    if (!m.segmentId || !text) continue;
    bySeg.set(m.segmentId, [...(bySeg.get(m.segmentId) ?? []), { id: m.id, text, translation: m.translation?.trim() || null }]);
  }
  for (const s of segs) {
    const list = bySeg.get(s.id) ?? [];
    const want = preferred.get(s.id)?.trim();
    if (want) {
      const hit = list.find((m) => m.text.includes(want) || want.includes(m.text));
      out.set(s.id, hit ? { messageId: hit.id, text: clip(hit.text), translation: hit.translation } : { messageId: null, text: clip(want), translation: null });
      continue;
    }
    const goal = tokens(s.summary ?? "");
    let best: (typeof list)[number] | undefined;
    let bestScore = 0;
    for (const m of list) {
      const score = Math.max(overlap(goal, tokens(m.text)), m.translation ? overlap(goal, tokens(m.translation)) : 0);
      if (score > bestScore) {
        best = m;
        bestScore = score;
      }
    }
    best ??= list.find((m) => [...m.text].length >= MIN_CHARS);
    if (best) out.set(s.id, { messageId: best.id, text: clip(best.text), translation: best.translation });
  }
  return out;
}

/** 两组记号的重合个数 */
function overlap(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n;
}
