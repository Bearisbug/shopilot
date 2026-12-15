// 质检平台规则（FLOW-QUALITY、REQ-OPS-001）：对抽中的一段会话跑四条平台规则——站外引导、索要好评、辱骂与不当用语、12 小时未回复，
// 返回命中的消息、摘录与时间；另给事实初判用的 maskContacts，把电话、邮箱、站外链接换成「[联系方式]」再交给 AI。
// 纯函数，不碰数据库；消息由 sampling.ts 按会话段取好传进来。规则只提示组长复核，不自动扣分。
import { QUALITY_RULES, type QualityRuleHit, type QualityRuleId } from "@/contracts/quality";

export type RuleMessage = {
  id: string;
  segmentId: string | null;
  role: "buyer" | "agent" | "ai" | "platform_human" | "platform_bot" | "system";
  type: string;
  text: string | null;
  sentAt: Date;
  failed: boolean;
};

/** 买家消息之后这么久还没有本方回复就算「12 小时未回复」 */
export const NO_REPLY_MS = 12 * 3600_000;

const EXCERPT_MAX = 100;
const MASK = "[联系方式]";

type Span = { start: number; end: number };
type OurRole = "agent" | "ai" | "platform_human";
const OUR_ROLES = new Set<string>(["agent", "ai", "platform_human"]);

/** 本方消息：客服、AI、平台后台发出，且没有发送失败 */
function isOurs(m: RuleMessage): m is RuleMessage & { role: OurRole } {
  return OUR_ROLES.has(m.role) && !m.failed;
}

// —— 站外联系方式 ——

/** 应用名与短链：拉丁字母按词边界、不区分大小写；中文按子串 */
const APP_RE = /\b(?:whats\s?app|wasap|wsap|telegram|wechat|weixin|line\s*id)\b|\b(?:wa|t)\.me\/|微信|加我/gi;
/** 链接到空白、引号、中文字或全角标点为止 */
const LINK_RE = /(?:https?:\/\/|www\.)[^\s<>"'\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]+/gi;
const SHORT_LINK_RE = /\b(?:wa|t)\.me\/[^\s<>"'\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]*/gi;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
/** 可带前导 +、数字之间可隔一个空格或连字符 */
const PHONE_RE = /\+?\d(?:[ -]?\d)*/g;
/** 链接末尾常跟着的标点不算进链接 */
const LINK_TAIL = /[.,;:!?'"\])}]+$/;
/** 链接前紧挨这些字符时不当链接开头（如邮箱里的 www.） */
const LINK_GLUE = /[A-Za-z0-9@._/-]/;
const ALNUM = /[A-Za-z0-9]/;
/** Shopee、TikTok 自家的主机名：shopee.com.my、shp.ee、vt.tiktok.com、seller.tiktokshop.com */
const PLATFORM_HOST = /(^|\.)(shopee|shp|tiktok|tiktokshop)\./i;

function hostOf(url: string): string {
  return url.replace(/^https?:\/\//i, "").split(/[/?#:]/)[0].toLowerCase();
}

/** 9 到 13 位数字，且是 + 开头、0 开头（9–11 位）或东南亚与中国区号开头（10–13 位）；更长的订单号、日期、价格不算 */
function isPhone(raw: string): boolean {
  const digits = raw.replace(/\D/g, "");
  const n = digits.length;
  if (n < 9 || n > 13) return false;
  if (raw.startsWith("+")) return true;
  if (digits.startsWith("0")) return n <= 11;
  return n >= 10 && /^(?:60|62|63|65|66|84|86)/.test(digits);
}

/** 找出文字里的链接、邮箱、电话：hits 是站外联系方式（遮住、算违规），platform 是平台自家链接（保留）。链接里的数字和 @ 不再当电话、邮箱 */
function scanContacts(text: string): { hits: Span[]; platform: Span[] } {
  const hits: Span[] = [];
  const platform: Span[] = [];
  const taken = (s: Span) => hits.some((x) => s.start < x.end && s.end > x.start) || platform.some((x) => s.start < x.end && s.end > x.start);

  for (const m of text.matchAll(LINK_RE)) {
    if (LINK_GLUE.test(text.charAt(m.index - 1))) continue;
    const url = m[0].replace(LINK_TAIL, "");
    const host = hostOf(url);
    if (!host) continue;
    (PLATFORM_HOST.test(host) ? platform : hits).push({ start: m.index, end: m.index + url.length });
  }
  for (const m of text.matchAll(SHORT_LINK_RE)) {
    const span = { start: m.index, end: m.index + m[0].replace(LINK_TAIL, "").length };
    if (!taken(span)) hits.push(span);
  }
  for (const m of text.matchAll(EMAIL_RE)) {
    const span = { start: m.index, end: m.index + m[0].length };
    if (!taken(span)) hits.push(span);
  }
  for (const m of text.matchAll(PHONE_RE)) {
    const span = { start: m.index, end: m.index + m[0].length };
    // 前后紧挨字母或数字的是运单号、订单号的一部分（SPXMY0123456789）
    if (ALNUM.test(text.charAt(span.start - 1)) || ALNUM.test(text.charAt(span.end))) continue;
    if (isPhone(m[0]) && !taken(span)) hits.push(span);
  }
  hits.sort((a, b) => a.start - b.start);
  return { hits, platform };
}

function findOffPlatform(text: string): Span | null {
  const { hits, platform } = scanContacts(text);
  let best: Span | null = hits.length ? hits[0] : null;
  for (const m of text.matchAll(APP_RE)) {
    const span = { start: m.index, end: m.index + m[0].length };
    // 平台自家链接路径里的商品名（…/telegram-case-i.1.2）不算
    if (platform.some((p) => span.start >= p.start && span.end <= p.end)) continue;
    if (!best || span.start < best.start) best = span;
    break;
  }
  return best;
}

/** 把电话、邮箱、站外链接、wa.me / t.me 换成「[联系方式]」，平台自家链接与其余文字不变 */
export function maskContacts(text: string): string {
  let out = "";
  let at = 0;
  for (const s of scanContacts(text).hits) {
    out += text.slice(at, s.start) + MASK;
    at = s.end;
  }
  return out + text.slice(at);
}

// —— 索要好评 ——

const SENTENCE_END = /[.!?。！？\n]+/g;
const REVIEW_WORD_RE = /好评|五星|5\s*星|评价|\b(?:reviews?|ratings?|5[\s-]*stars?|five[\s-]*stars?|ulasan|penilaian|bintang\s*5|5\s*bintang)\b/i;
const INCENTIVE_RE = /返现|返款|优惠券|红包|赠品|礼品|\b(?:cash\s?back|vouchers?|coupons?|free\s+gifts?|rebates?|baucar|hadiah|duit\s+balik)\b/i;
const CHANGE_REVIEW_RE = /改差评|删除?差评|撤回差评|\b(?:(?:change|remove|delete)\s+(?:the|your)\s+(?:reviews?|ratings?)|tukar\s+(?:ulasan|penilaian))\b/i;

function sentences(text: string): Span[] {
  const out: Span[] = [];
  let at = 0;
  for (const m of text.matchAll(SENTENCE_END)) {
    if (m.index > at) out.push({ start: at, end: m.index });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ start: at, end: text.length });
  return out;
}

/** 同一句里既有好评类词又有优惠类词，或要求改差评、删差评 */
function findReviewIncentive(text: string): Span | null {
  const change = CHANGE_REVIEW_RE.exec(text);
  let best: Span | null = change ? { start: change.index, end: change.index + change[0].length } : null;
  for (const s of sentences(text)) {
    const sentence = text.slice(s.start, s.end);
    const review = REVIEW_WORD_RE.exec(sentence);
    const gift = INCENTIVE_RE.exec(sentence);
    if (!review || !gift) continue;
    const start = s.start + Math.min(review.index, gift.index);
    if (!best || start < best.start) best = { start, end: s.start + Math.max(review.index + review[0].length, gift.index + gift[0].length) };
    break;
  }
  return best;
}

// —— 辱骂与不当用语 ——

/** babi、anjing 不收：猪肉、宠物商品里是正常词 */
const ABUSIVE_RE =
  /傻逼|傻B|煞笔|白痴|弱智|脑残|神经病|去死|滚开|给我滚|他妈的|贱人|混蛋|王八蛋|\b(?:idiots?|stupid|morons?|dumbass(?:es)?|fuck\w*|shit|bitch(?:es)?|bastards?|assholes?|retard(?:ed|s)?|bodoh|bangang|sial|celaka|bangsat|pukimak|puki|lancau)\b/i;

function findAbusive(text: string): Span | null {
  const m = ABUSIVE_RE.exec(text);
  return m ? { start: m.index, end: m.index + m[0].length } : null;
}

// —— 12 小时未回复 ——

/** 本段第一条超过 12 小时没有本方回复的买家消息。回复可以在任何段、任何类型，失败的不算；客服点了结束的段，最后一条本方回复之后买家说的话不算 */
function findNoReply(input: { segmentId: string; endReason: string | null; messages: RuleMessage[] }): RuleMessage | null {
  const bySentAt = (a: RuleMessage, b: RuleMessage) => a.sentAt.getTime() - b.sentAt.getTime();
  const ours = input.messages.filter(isOurs).sort(bySentAt);
  let buyers = input.messages.filter((m) => m.role === "buyer" && m.segmentId === input.segmentId).sort(bySentAt);
  if (input.endReason === "resolved") {
    const last = ours.filter((m) => m.segmentId === input.segmentId).pop();
    if (last) buyers = buyers.filter((b) => b.sentAt.getTime() <= last.sentAt.getTime());
  }
  for (const b of buyers) {
    const t = b.sentAt.getTime();
    const reply = ours.find((m) => m.sentAt.getTime() >= t);
    if (!reply || reply.sentAt.getTime() - t > NO_REPLY_MS) return b;
  }
  return null;
}

// —— 摘录 ——

const PLACEHOLDER: Record<string, string> = { image: "[图片]", video: "[视频]", product_card: "[商品卡片]", order_card: "[订单卡片]" };

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** 命中位置（UTF-16 下标）前后各取一些，总长按字素计不超过 100 个字符，截断处加「…」；不切开表情和组合字 */
function excerptAround(text: string, start: number, end: number): string {
  const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
  const offsets = Array.from(GRAPHEMES.segment(text), (g) => g.index);
  const n = offsets.length;
  if (n <= EXCERPT_MAX) return tidy(text);
  const graphemeAt = (offset: number) => {
    let i = 0;
    while (i + 1 < n && offsets[i + 1] <= offset) i += 1;
    return i;
  };
  const gs = graphemeAt(start);
  const ge = end > start ? graphemeAt(end - 1) + 1 : gs;
  const room = EXCERPT_MAX - 2;
  const span = Math.min(ge - gs, room);
  let from = Math.max(0, gs - Math.floor((room - span) / 2));
  let to = from + room;
  if (to >= n) {
    to = n;
    from = n - (EXCERPT_MAX - 1);
  } else if (from === 0) {
    to = EXCERPT_MAX - 1;
  }
  const offsetOf = (g: number) => (g >= n ? text.length : offsets[g]);
  return (from > 0 ? "…" : "") + tidy(text.slice(offsetOf(from), offsetOf(to))) + (to < n ? "…" : "");
}

function buyerExcerpt(m: RuleMessage): string {
  const text = m.text;
  if (m.type === "text" && text && text.trim()) return excerptAround(text, 0, 0);
  return PLACEHOLDER[m.type] ?? "[其他消息]";
}

// —— 入口 ——

const TEXT_RULES: Array<[QualityRuleId, (text: string) => Span | null]> = [
  ["off_platform", findOffPlatform],
  ["review_incentive", findReviewIncentive],
  ["abusive", findAbusive],
];

/**
 * 对一段会话跑四条平台规则。文字类规则只查本段的本方文字消息（客服、AI、平台后台发出，未失败），每条消息每条规则最多一个命中；
 * 12 小时未回复每段最多一个，报买家消息。结果按时间升序，同一时刻按 QUALITY_RULES 的顺序。
 */
export function checkRules(input: { segmentId: string; endReason: string | null; messages: RuleMessage[] }): QualityRuleHit[] {
  const found: Array<{ t: number; hit: QualityRuleHit }> = [];
  for (const m of input.messages) {
    const text = m.text;
    if (!isOurs(m) || m.type !== "text" || m.segmentId !== input.segmentId || !text || !text.trim()) continue;
    for (const [rule, find] of TEXT_RULES) {
      const span = find(text);
      if (!span) continue;
      found.push({ t: m.sentAt.getTime(), hit: { rule, messageId: m.id, senderRole: m.role, excerpt: excerptAround(text, span.start, span.end), at: m.sentAt.toISOString() } });
    }
  }
  const late = findNoReply(input);
  if (late) {
    found.push({ t: late.sentAt.getTime(), hit: { rule: "no_reply_12h", messageId: late.id, senderRole: "buyer", excerpt: buyerExcerpt(late), at: late.sentAt.toISOString() } });
  }
  return found.sort((a, b) => a.t - b.t || QUALITY_RULES.indexOf(a.hit.rule) - QUALITY_RULES.indexOf(b.hit.rule)).map((f) => f.hit);
}
