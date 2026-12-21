// 买家之声周简报的规则版（voc2 §7.1）：用固定句式把载荷拼成和 AI 版同样结构的话。AI 版还没到、调用失败或校验两次不过时显示它；
// 替身（AI_MODE=stub）也用这套句式，只在总结论前加「（替身）」。数字全部照抄载荷里的写法，所以规则版自己也过得了校验。
import { VOC_BRIEF, type VocBriefFacts } from "@/contracts/voc-ai";
import { charCount } from "@/contracts/reception";
import { briefPayload, type BriefPayload, type PromptFact } from "./brief-prompt";

export type BriefWords = { headline: string; points: Array<{ text: string; refs: string[] }>; actions: Array<{ item: string; text: string }> };

/** 按字数截断，超出时末尾换成省略号 */
function clip(s: string, max: number): string {
  const chars = [...s];
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join("")}…`;
}

/** 依次去掉末尾的分句，直到不超过 max 个字 */
function fit(parts: string[], max: number, sep = "，"): string {
  for (let n = parts.length; n > 1; n--) {
    const s = parts.slice(0, n).join(sep);
    if (charCount(s) <= max) return s;
  }
  return clip(parts[0], max);
}

/** 转人工比平时高这么多个百分点才写进要点 */
const HANDOFF_NOTE_PP = 10;

function totalPoint(t: PromptFact): string {
  const f = t.figures;
  const parts = [`问题会话 ${f["本周"]}`, f["比平时"] ? `比平时${f["比平时"]}` : "还没有可比的 4 周"];
  const now = Number.parseInt(f["转人工"] ?? "", 10);
  const base = Number.parseInt(f["平时转人工"] ?? "", 10);
  if (Number.isFinite(now) && Number.isFinite(base) && now - base >= HANDOFF_NOTE_PP) parts.push(`转人工 ${f["转人工"]}，平时 ${f["平时转人工"]}`);
  return fit(parts, VOC_BRIEF.pointMax);
}

function itemPoint(i: PromptFact): string {
  const f = i.figures;
  const head = `${i.name}${i.state}：${f["本周"]}`;
  const parts = [head, f["平时"] ? `平时 ${f["平时"]}` : null, f["倍数"] ?? null, f["涉及订单"] ? `涉及 ${f["涉及订单"]}` : null].filter((x): x is string => !!x);
  return fit(parts, VOC_BRIEF.pointMax);
}

/** 事项之外还有位置时补的一条：升得最多的、新冒出来的、买家想要的、抱怨在涨的、下单少的顾虑 */
function extraPoint(x: PromptFact): string {
  const f = x.figures;
  if (x.kind === "mover") return fit([`${x.name}${x.state === "升" ? "升了" : "降了"}：平时 ${f["平时"]}，本周 ${f["本周"]}`, f["倍数"] ?? ""].filter(Boolean), VOC_BRIEF.pointMax);
  if (x.kind === "emerging") return fit([`新冒出来的：${x.name}`, `本周 ${f["本周"]}`], VOC_BRIEF.pointMax);
  if (x.kind === "need") return fit([`买家想要「${x.name}」：近 4 周 ${f["近4周"]}`, `前 4 周 ${f["前4周"]}`, x.state === "做不到" ? "现在做不到" : ""].filter(Boolean), VOC_BRIEF.pointMax);
  if (x.kind === "feature") return fit([`${x.name}抱怨在涨：近 4 周 ${f["近4周抱怨"]}`, `前 4 周 ${f["前4周抱怨"]}`], VOC_BRIEF.pointMax);
  return fit([`售前顾虑「${x.name}」下单少：${f["满7天下单率"]}`, `售前平均 ${f["售前平均"]}`, f["少成交"] ? `少成交${f["少成交"]}` : ""].filter(Boolean), VOC_BRIEF.pointMax);
}

/** prefix 加在总结论最前面（替身用「（替身）」），连同前缀不超过 40 个字 */
export function ruleFromPayload(p: BriefPayload, prefix = ""): BriefWords {
  const room = VOC_BRIEF.headlineMax - charCount(prefix);
  const total = p.facts.find((x) => x.kind === "total");
  const items = p.facts.filter((x) => x.kind === "item");
  if (p.empty || !total) return { headline: prefix + clip("这周没有已提取问题的会话", room), points: [], actions: [] };

  const first = items[0];
  const headline = first
    ? (() => {
        const tail = `${first.state}，交给${first.team}`;
        return `${clip(first.name, Math.max(4, room - charCount(tail)))}${tail}`;
      })()
    : // 没有事项时页面的三件事位置已经写了「没有需要处理的突增…」，总结论改报合计，不重复那句
      `没有要专门处理的事；问题会话 ${total.figures["本周"]}${total.figures["比平时"] ? `，比平时${total.figures["比平时"]}` : ""}`;

  // 合计已经写进总结论时，要点里只在凑不够 2 条时才再放
  const points: BriefWords["points"] = first ? [{ text: totalPoint(total), refs: [total.id] }] : [];
  for (const i of items) if (points.length < VOC_BRIEF.pointsMax) points.push({ text: itemPoint(i), refs: [i.id] });
  const used = new Set(items.map((i) => i.name));
  // 团队版先补这个团队自己的近 4 周三项（产品看需求和功能，市场看顾虑），再补升榜和新冒出来的
  const order = p.team ? (["need", "feature", "concern", "mover", "emerging"] as const) : (["mover", "emerging", "need", "feature", "concern"] as const);
  const extras = order.flatMap((k) => p.facts.filter((x) => x.kind === k && !(k === "mover" && x.state === "降")).slice(0, 1));
  for (const x of extras) {
    if (points.length >= VOC_BRIEF.pointsMax) break;
    if (used.has(x.name)) continue;
    points.push({ text: extraPoint(x), refs: [x.id] });
  }
  // 数据少的周凑不够 2 条时，从合计里再拿一条：想退款或换货，其次问题率
  const f = total.figures;
  const more = [
    f["想退款或换货"] && f["想退款或换货"] !== "0 段" && f["想退款或换货占比"] ? `想退款或换货 ${f["想退款或换货"]}，占 ${f["想退款或换货占比"]}` : null,
    f["问题率"] ? `问题率 ${f["问题率"]}${f["平时问题率"] ? `，平时 ${f["平时问题率"]}` : ""}` : null,
  ].filter((x): x is string => !!x);
  for (const text of more) if (points.length < VOC_BRIEF.pointsMin) points.push({ text: clip(text, VOC_BRIEF.pointMax), refs: [total.id] });
  if (points.length < VOC_BRIEF.pointsMin) points.unshift({ text: totalPoint(total), refs: [total.id] });
  const actions = items.filter((i) => i.action).map((i) => ({ item: i.id, text: clip(i.action!, 40) }));
  return { headline: prefix + clip(headline, room), points, actions };
}

export const briefByRule = (facts: VocBriefFacts): BriefWords => ruleFromPayload(briefPayload(facts));
