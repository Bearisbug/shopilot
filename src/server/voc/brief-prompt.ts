// 买家之声周简报的提示词（voc2 §7.1）：把事实包压成给模型看的短 JSON，每个数字都先由程序写成页面上的样子（「3.2‰」「16 段」「约 ¥12,400」），
// 模型只能照抄这些写法；校验（brief-check.ts）与规则版（brief-rule.ts）读的也是同一份载荷，三处的数字写法只此一份。
// system 固定、全商户相同，放在最前面好命中缓存。原话在进事实包之前已经遮蔽（brief-facts.ts）。
import { VOC_TEAM_ACTION, VOC_TEAM_LABEL, ofName } from "@/contracts/voc";
import type { VocBriefFacts } from "@/contracts/voc-ai";
import { VOC_ITEM_STATUS_LABEL, type VocItem, type VocMeasure, type VocMoney } from "@/contracts/voc-v2";
import type { ChatMessage } from "@/server/ai/client";

/** 载荷里的一条事实：figures 的值就是页面上的写法，模型写数字只能从这里抄 */
export type PromptFact = {
  id: string;
  kind: "total" | "item" | "mover" | "emerging" | "need" | "feature" | "concern";
  name: string;
  figures: Record<string, string>;
  /** 判定标签、升降、做不到等 */
  state?: string;
  team?: string;
  status?: string;
  reason?: string;
  hints?: string[];
  /** 默认的下一步（团队的固定动作） */
  action?: string;
  quotes?: Array<{ id: string; text: string }>;
};
export type BriefPayload = {
  /** 那周的起止日（YYYY-MM-DD） */
  days: [string, string];
  week: string;
  scope: string;
  team: string | null;
  /** 那周没有已提取问题的会话 */
  empty: boolean;
  facts: PromptFact[];
};

const round1 = (n: number) => Math.round(n * 10) / 10;
/** 千分位、最多一位小数：12400 → 12,400，3.25 → 3.3 */
export const fmt = (n: number) => round1(n).toLocaleString("en-US", { maximumFractionDigits: 1 });
export const permille = (v: number) => `${fmt(v)}‰`;
export const pct = (x: number) => `${Math.round(x * 100)}%`;
export const segText = (n: number) => `${fmt(n)} 段`;
export const orderText = (n: number) => `${fmt(n)} 单`;
export const timesText = (r: number) => `${fmt(r)} 倍`;
/** 折成人民币的估算；没折进去的币种列原币 */
export function moneyText(m: VocMoney): string {
  const parts = m.cny > 0 ? [`约 ¥${fmt(Math.round(m.cny))}`] : [];
  for (const c of m.unconverted) if (m.byCurrency[c]) parts.push(`${c} ${fmt(Math.round(m.byCurrency[c]))}`);
  return parts.join("、");
}
/** 和平时比：多 18% / 少 5% / 持平；平时为 0 或没有时为 null */
export function changeText(now: number, base: number | null): string | null {
  if (base === null || base <= 0) return null;
  const d = Math.round((now / base - 1) * 100);
  return d > 0 ? `多 ${d}%` : d < 0 ? `少 ${-d}%` : "持平";
}
const measureNow = (m: VocMeasure) => (m.value === null ? segText(m.count) : m.basis === "rate" ? permille(m.value) : m.basis === "pct" ? `${m.value}%` : segText(m.value));
const measureBase = (m: VocMeasure) => (m.base === null ? null : m.basis === "rate" ? permille(m.base) : m.basis === "pct" ? `${m.base}%` : segText(m.base));

export const STATE_LABEL: Record<NonNullable<VocItem["state"]>, string> = { confirm: "确认突增", observe: "观察中", high: "持续偏高", chance: "机会" };
const short = (s: string) => `${s.slice(5, 7)}-${s.slice(8, 10)}`;

/** 只留有值的项 */
const figures = (pairs: Array<[string, string | null | undefined]>): Record<string, string> => Object.fromEntries(pairs.filter((p): p is [string, string] => !!p[1]));

export function briefPayload(f: VocBriefFacts): BriefPayload {
  const t = f.totals;
  const facts: PromptFact[] = [];
  facts.push({
    id: t.ref,
    kind: "total",
    name: "问题会话",
    figures: figures([
      ["本周", segText(t.segments.count)],
      ["平时", t.segments.base === null ? null : segText(t.segments.base)],
      ["比平时", changeText(t.segments.count, t.segments.base)],
      ["问题率", t.rate.value === null ? null : permille(t.rate.value)],
      ["平时问题率", t.rate.base === null ? null : permille(t.rate.base)],
      ["想退款或换货", segText(t.refundIntent.count)],
      ["想退款或换货占比", t.segments.count > 0 ? pct(t.refundIntent.share) : null],
      ["平时想退款或换货占比", t.refundIntent.baseShare === null ? null : pct(t.refundIntent.baseShare)],
      ["转人工", t.segments.count > 0 ? pct(t.handoff.now) : null],
      ["平时转人工", t.handoff.base === null ? null : pct(t.handoff.base)],
    ]),
  });
  for (const x of f.top) {
    const it = x.item;
    facts.push({
      id: x.ref,
      kind: "item",
      name: it.title,
      state: it.state ? STATE_LABEL[it.state] : "手动加入",
      team: `${VOC_TEAM_LABEL[it.team]}${it.contact ? `（${it.contact}）` : ""}`,
      status: VOC_ITEM_STATUS_LABEL[it.status],
      reason: x.reason,
      hints: x.hints,
      action: VOC_TEAM_ACTION[it.team],
      figures: figures([
        ["本周", measureNow(it.latest)],
        ["平时", measureBase(it.latest)],
        ["倍数", it.latest.ratio === null ? null : timesText(it.latest.ratio)],
        ["去重会话", segText(it.latest.count)],
        ["涉及订单", it.impact && it.impact.orders > 0 ? orderText(it.impact.orders) : null],
        ["涉及金额", it.impact ? moneyText(it.impact.amount) || null : null],
        ["售后单", it.impact ? orderText(it.impact.afterSales) : null],
      ]),
      quotes: x.quotes.map((q) => ({ id: q.ref, text: q.translation ?? q.text })),
    });
  }
  for (const [list, dir] of [
    [f.movers.up, "升"],
    [f.movers.down, "降"],
  ] as const) {
    for (const m of list) {
      const unit = m.basis === "rate" ? permille : segText;
      facts.push({ id: m.ref, kind: "mover", name: m.name, state: dir, figures: figures([["平时", unit(m.base)], ["本周", unit(m.now)], ["倍数", m.ratio === null ? null : timesText(m.ratio)], ["去重会话", segText(m.count)]]) });
    }
  }
  for (const e of f.emerging) facts.push({ id: e.ref, kind: "emerging", name: e.name, state: "新冒出来的", figures: { 本周: segText(e.count) } });
  for (const n of f.wants) facts.push({ id: n.ref, kind: "need", name: n.name, state: n.cannot ? "做不到" : "买家问有没有", figures: { 近4周: segText(n.now), 前4周: segText(n.prev) } });
  for (const c of f.complaints) facts.push({ id: c.ref, kind: "feature", name: ofName(c.product, c.name), state: "抱怨在涨", figures: { 近4周抱怨: `${fmt(c.now)} 次`, 前4周抱怨: `${fmt(c.prev)} 次` } });
  for (const c of f.concerns)
    facts.push({
      id: c.ref,
      kind: "concern",
      name: c.name,
      state: "下单少",
      figures: figures([["满7天下单率", pct(c.rate)], ["售前平均", pct(c.avg)], ["少成交", c.lost ? `约 ${orderText(c.lost.orders)}` : null], ["少成交金额", c.lost ? moneyText(c.lost.amount) || null : null]]),
    });
  return {
    days: [f.week.start, f.week.end],
    week: `${short(f.week.start)} 至 ${short(f.week.end)}`,
    scope: f.scopeLabel,
    team: f.team ? VOC_TEAM_LABEL[f.team] : null,
    empty: t.segments.count === 0,
    facts,
  };
}

export const BRIEF_SYSTEM = [
  "你是电商客服数据分析助手。只根据用户给出的 JSON 写这一周的中文结论，给品牌方的产品、市场、运营负责人看。",
  "JSON 的 facts 每一条有编号 id、名称 name、数字 figures。figures 的值就是页面上的写法。",
  "规则：",
  "1. 只能用 figures 里出现过的数字，原样照抄，包括单位和「约」「¥」；不许换算、不许四舍五入、不许自己算差值或百分比。",
  "2. 每条要点在 refs 里给出它用到的事实编号；要点里的数字必须出自它引用的那几条。",
  "3. 只写「同时出现」的事实，不推断原因；hints 里写了的才能当提示用（例如「同类目其他型号没有一起升」）。",
  "4. 口语、短句，不用形容词和感叹号。state 是「样本少」的不写。",
  "5. 名称照抄 name，不要写 JSON 里没有的产品名、类别名。",
  "输出 JSON：{\"headline\": 一句总结论（不超过 40 个字）, \"points\": [{\"text\": 发生了什么、和平时比（写到 50 个字以内，超过 60 个字整份作废）, \"refs\": [编号]}]（2 到 4 条）, \"actions\": [{\"item\": 事项编号 i1 等, \"text\": 先做什么（不超过 40 个字）}]（每个事项一条）}。",
  "headline 先说最该处理的那件事和交给谁；没有事项时说这周没有需要处理的突增。",
].join("\n");

export function briefMessages(p: BriefPayload): ChatMessage[] {
  return [
    { role: "system", content: BRIEF_SYSTEM },
    { role: "user", content: JSON.stringify(p) },
  ];
}
