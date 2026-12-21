// 买家之声周简报的防编造校验（voc2 §7.1）：模型的输出逐条查三件事，任一条不过就整份退回。
// 1. refs、item 里的编号都在载荷里（item 必须是事项）；2. 文中每个数字都能在它引用的事实里找到完全相同的写法（总结论没有 refs，按整份载荷查）；
// 3. 长度、条数在范围内，不出现载荷里没有的产品名、类别名。
// 数字的写法从载荷 figures 的值里按同一个正则取出来比，所以「3.2‰」写成「3‰」、「约 ¥12,400」写成「¥1.2 万」都过不了。
import { z } from "zod";
import { VOC_BRIEF } from "@/contracts/voc-ai";
import { charCount } from "@/contracts/reception";
import type { BriefPayload } from "./brief-prompt";
import type { BriefWords } from "./brief-rule";

/** 规则里的固定说法，写进话里不算编造：前 4 周、2 倍、10 段、近 8 周等 */
const CONSTANTS = ["1周", "2周", "4周", "8周", "12周", "2倍", "10段"];
const DATE = /\d{4}-\d{1,2}-\d{1,2}|\d{1,2}-\d{1,2}/g;
/** 紧跟在拉丁字母后的数字是型号（X2、C2）的一部分，不当数字 */
const NUMBER = /(?<![A-Za-z\d.])[¥￥]?\s?\d[\d,]*(?:\.\d+)?\s?(?:‰|%|倍|段|单|次|件|周|天|元|个)?/g;

const norm = (s: string) => s.replace(/\s+/g, "").replace(/￥/g, "¥").replace(/,+$/, "");

/** 名称先换成空白，再取日期和数字：「Tiny 2」里的 2、「12-14」里的 12 都不当数字 */
function scan(text: string, names: string[]): { numbers: string[]; dates: string[] } {
  let s = text;
  for (const n of names) s = s.split(n).join(" ");
  const dates = (s.match(DATE) ?? []).map(norm);
  s = s.replace(DATE, " ");
  return { numbers: (s.match(NUMBER) ?? []).map(norm).filter((x) => /\d/.test(x)), dates };
}

const shape = z.object({
  headline: z.string(),
  points: z.array(z.object({ text: z.string(), refs: z.array(z.string()) })),
  actions: z.array(z.object({ item: z.string(), text: z.string() })),
});

export type BriefCheck = { ok: true; value: BriefWords } | { ok: false; errors: string[] };

/**
 * names 是商户全部产品名与问题类别名（不含内置的「其他」：它在中文里太常见）。
 * 载荷里出现过的名称可以写，没出现过的一律算编造
 */
export function checkBrief(raw: unknown, p: BriefPayload, names: string[]): BriefCheck {
  const parsed = shape.safeParse(raw);
  if (!parsed.success) return { ok: false, errors: ["输出结构不对"] };
  const out = parsed.data;
  const errors: string[] = [];

  // 编号 → 这条事实里允许出现的数字写法
  const allowed = new Map<string, Set<string>>();
  const known = [...new Set(names.filter((n) => charCount(n.trim()) >= 2))].sort((a, b) => b.length - a.length);
  const factNames = [...p.facts.map((f) => f.name), ...p.facts.flatMap((f) => f.quotes?.map((q) => q.text) ?? [])];
  const forms = (texts: string[]) => new Set(texts.flatMap((t) => scan(t, factNames).numbers));
  for (const f of p.facts) {
    allowed.set(f.id, forms([...Object.values(f.figures), ...(f.hints ?? []), f.reason ?? ""]));
    for (const q of f.quotes ?? []) allowed.set(q.id, forms([q.text]));
  }
  const itemIds = new Set(p.facts.filter((f) => f.kind === "item").map((f) => f.id));
  const everything = new Set([...allowed.values()].flatMap((s) => [...s]));
  const dates = new Set(p.days.flatMap((d) => [d, d.slice(5)]).map(norm));
  const payloadText = JSON.stringify(p);
  const inPayload = new Set(known.filter((n) => payloadText.includes(n)));

  const check = (where: string, text: string, max: number, ok: Set<string>) => {
    const n = charCount(text.trim());
    if (n < 1 || n > max) errors.push(`${where}字数 ${n}，应在 1 到 ${max} 之间`);
    const { numbers, dates: ds } = scan(text, [...factNames, ...known].sort((a, b) => b.length - a.length));
    for (const x of numbers) if (!ok.has(x) && !CONSTANTS.includes(x)) errors.push(`${where}的数字「${x}」不在引用的事实里`);
    for (const d of ds) if (!dates.has(d)) errors.push(`${where}的日期「${d}」不是这一周`);
    let rest = text;
    for (const name of known) {
      if (!rest.includes(name)) continue;
      if (!inPayload.has(name)) errors.push(`${where}写了事实包里没有的「${name}」`);
      rest = rest.split(name).join(" ");
    }
  };
  const union = (ids: string[]) => new Set(ids.flatMap((id) => [...(allowed.get(id) ?? [])]));

  check("总结论", out.headline, VOC_BRIEF.headlineMax, everything);
  if (out.points.length < VOC_BRIEF.pointsMin || out.points.length > VOC_BRIEF.pointsMax) errors.push(`要点 ${out.points.length} 条，应在 ${VOC_BRIEF.pointsMin} 到 ${VOC_BRIEF.pointsMax} 条之间`);
  out.points.forEach((pt, i) => {
    if (!pt.refs.length) errors.push(`第 ${i + 1} 条要点没有引用`);
    for (const r of pt.refs) if (!allowed.has(r)) errors.push(`第 ${i + 1} 条要点引用的编号 ${r} 不存在`);
    check(`第 ${i + 1} 条要点`, pt.text, VOC_BRIEF.pointMax, union(pt.refs));
  });
  const seen = new Set<string>();
  out.actions.forEach((a, i) => {
    if (!itemIds.has(a.item)) errors.push(`第 ${i + 1} 条动作的事项编号 ${a.item} 不存在`);
    if (seen.has(a.item)) errors.push(`事项 ${a.item} 写了两条动作`);
    seen.add(a.item);
    const quoteIds = p.facts.find((f) => f.id === a.item)?.quotes?.map((q) => q.id) ?? [];
    check(`第 ${i + 1} 条动作`, a.text, 40, union([a.item, ...quoteIds]));
  });
  return errors.length ? { ok: false, errors } : { ok: true, value: { headline: out.headline.trim(), points: out.points.map((x) => ({ text: x.text.trim(), refs: x.refs })), actions: out.actions.map((x) => ({ item: x.item, text: x.text.trim() })) } };
}
