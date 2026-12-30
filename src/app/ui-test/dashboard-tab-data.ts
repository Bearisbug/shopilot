/* 「数据」页签的演示数据：先造出每一个会话段、草稿和已解决的工单，页面上的数全部从里面数出来，换店铺、换日期都对得上。
   每天的总数取自「看板（旧）」，今天各店的数取自「全局」；没有随机数，每次打开都一样 */
import { DRAFT_EDIT_LABEL, type DraftEditClass } from "@/contracts/dashboard";
import type { DateSpan } from "@/lib/date-range";
import { shiftDay } from "@/lib/date-range";
import { allot, daily, handed, replied, solved, TOPICS } from "./dashboard-data";
import { HANDOFF, SHOPS } from "./dashboard-global-data";
import { TICKET_TYPES } from "./mock";

export const TODAY = "2026-12-07";
/** 从这一天起有会话 */
const FIRST = "2026-11-01";
const LAST = daily.length - 1;
/** 本月 1 日是第几天，这之后的数和「全局」对齐 */
const MONTH = daily.length - 7;
export const MIN_SAMPLE = 10;

export const OUTCOMES = ["AI 独立解决", "转人工", "Shopilot 回复", "平台后台回复", "未回复或进行中"] as const;
/** 问题类别，id 是演示数据里 TOPICS 的下标；新增的往后编号 */
export type Category = { id: number; name: string };
/** 内置的「其他」：不能改名、删除，删掉的类别归到这里 */
export const OTHER = TOPICS.findIndex((t) => t.label === "其他");
export const CATEGORIES: readonly Category[] = [3, 7, 0, 1, 5, 4, 6, OTHER].map((id) => ({ id, name: TOPICS[id].label }));
const homeOf = (categories: readonly Category[]) => {
  const ids = new Set(categories.map((c) => c.id));
  return (topic: number) => (ids.has(topic) ? topic : OTHER);
};
export const PEOPLE = [
  { name: "Jc", role: "组长", known: 46, right: "/", share: 9 },
  { name: "JACKCRING", role: "组长", known: 38, right: "6 / 6", share: 22 },
  { name: "lsh", role: "客服", known: 21, right: "8 / 9", share: 31 },
  { name: "Mei", role: "客服", known: 12, right: "6 / 6", share: 24 },
  { name: "Ploy", role: "客服", known: 5, right: "3 / 4", share: 14 },
] as const;

type Segment = {
  day: string;
  shop: number;
  outcome: (typeof OUTCOMES)[number];
  /** AI 接待过 */
  ai: boolean;
  /** 12 小时内有没有回复；还没到 12 小时的不算 */
  prompt?: boolean;
  /** 人工首响用了几秒 */
  wait?: number;
  person?: number;
  /** 买家没有发言就没有问题；发言了还没提取是 null */
  topic?: number | null;
  reason?: string;
  /** 客服回复后 7 天内成交的金额，单位 RM */
  sale?: number;
};
type Draft = { day: string; shop: number; state: "原样发送" | "改后发送" | "忽略" | "过期未处理" | "其他"; edit?: DraftEditClass };
export const VERDICTS = ["按时", "超商户时限", "超平台截止", "无时限"] as const;
type Solved = { day: string; shop: number; type: number; verdict: (typeof VERDICTS)[number]; hours: number; auto: boolean };

const sum = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** 按份数发给每一项，同一种隔开发，不会连成一片 */
function deal<T, V>(list: readonly T[], values: readonly V[], weights: readonly number[], set: (item: T, value: V) => void) {
  const n = list.length;
  if (!n) return;
  const slots = allot(n, [...weights]).flatMap((count, i) => Array<V>(count).fill(values[i]));
  let step = Math.max(1, Math.round(n * 0.618));
  while (gcd(step, n) > 1) step++;
  list.forEach((item, i) => set(item, slots[(i * step) % n]));
}

/** 按权重分，每一格不超过 room */
function pour(total: number, weights: readonly number[], room: readonly number[]) {
  const out = room.map(() => 0);
  let left = Math.min(total, sum(room));
  while (left > 0) {
    const open = weights.map((w, i) => (out[i] < room[i] ? w + 0.01 : 0));
    allot(left, open).forEach((n, i) => (out[i] += Math.min(n, room[i] - out[i])));
    left = Math.min(total, sum(room)) - sum(out);
  }
  return out;
}

const SHOP_WEIGHT = [2, 6, 4, 2, 1, 1, 5, 2, 1, 3, 2];
/** 各店人工首响的快慢，单位秒 */
const PACE = [2100, 2240, 2550, 1500, 2700, 1900, 1150, 1740, 730, 410, 2000];
const seconds = (text?: string) => {
  const [, m, s] = text?.match(/(\d+)分(\d+)秒/) ?? [];
  return m ? Number(m) * 60 + Number(s) : undefined;
};

function build() {
  const segments: Segment[] = [];
  daily.forEach((total, d) => {
    const day = shiftDay(FIRST, d);
    const today = d === LAST;
    const weights = today ? SHOPS.map((s) => s.segments) : SHOP_WEIGHT.map((w, i) => w * (1 + 0.4 * Math.sin(d * 1.3 + i * 2.1)));
    const all = today ? weights : allot(total, weights);
    const toHuman = today ? SHOPS.map((s) => s.handed) : pour(handed[d], weights, all);
    // 独立解决的都在 TikTok Shop
    const bySelf = pour(solved[d], weights, all.map((n, i) => (SHOPS[i].platform === "tiktok" ? n - toHuman[i] : 0)));
    const byUs = pour(replied[d], weights, all.map((n, i) => n - toHuman[i] - bySelf[i]));
    const rest = all.map((n, i) => n - toHuman[i] - bySelf[i] - byUs[i]);
    const waiting = pour(today ? 3 : d % 3 === 0 ? 1 : 0, weights, rest);
    [bySelf, toHuman, byUs, rest.map((n, i) => n - waiting[i]), waiting].forEach((counts, o) =>
      counts.forEach((n, shop) => {
        for (let k = 0; k < n; k++) segments.push({ day, shop, outcome: OUTCOMES[o], ai: o < 2 });
      }),
    );
  });
  const month = shiftDay(FIRST, MONTH);
  const early = (s: Segment) => s.day < month;
  const now = (s: Segment) => s.day === TODAY;

  // 一共 1,643 段由 AI 接待，本月 325 段
  const plain = segments.filter((s) => !s.ai);
  for (const [list, all, whole] of [
    [plain.filter(early), segments.filter(early), 1318],
    [plain.filter((s) => !early(s)), segments.filter((s) => !early(s)), 325],
  ] as const) {
    const more = whole - all.filter((s) => s.ai).length;
    deal(list, [true, false], [more, list.length - more], (s, v) => (s.ai = v));
  }

  // 12 小时回复率 1,304 / 1,325，今天的都回了
  const past = segments.filter((s) => !now(s));
  const today = segments.filter(now);
  today.forEach((s) => (s.prompt = true));
  const counted = 1325 - today.length;
  deal(past, [true, false, undefined], [counted - 21, 21, past.length - counted], (s, v) => (s.prompt = v));

  // 人工首响 713 段，平均 32 分 50 秒；今天每店的平均数和「全局」一样
  const human = segments.filter((s) => s.outcome === "转人工" || s.outcome === "Shopilot 回复");
  const timed = human.filter((s) => now(s) && s.outcome === "转人工" && SHOPS[s.shop].reply);
  timed.forEach((s) => (s.wait = seconds(SHOPS[s.shop].reply)));
  const before = human.filter((s) => !now(s));
  const need = 713 - timed.length;
  const drawn: Segment[] = [];
  deal(before, [true, false], [need, before.length - need], (s, v) => v && drawn.push(s));
  const raw = drawn.map((s, i) => PACE[s.shop] * (0.5 + ((i * 0.618) % 1)));
  const scale = (713 * 1970 - sum(timed.map((s) => s.wait!))) / sum(raw);
  drawn.forEach((s, i) => (s.wait = raw[i] * scale));
  deal(human, PEOPLE.map((_, i) => i), PEOPLE.map((p) => p.share), (s, v) => (s.person = v));
  deal(human.filter((s) => SHOPS[s.shop].platform === "tiktok"), [0, 189, 318, 459, 899], [92, 3, 2, 2, 1], (s, v) => (s.sale = v));

  // 问题：转人工的和其他的，构成不一样；今天最后几段还没提取
  const spoke: Segment[] = [];
  deal(segments, [true, false], [97, 3], (s, v) => v && spoke.push(s));
  const topics = TOPICS.map((_, i) => i);
  deal(spoke.filter((s) => s.outcome === "转人工"), topics, TOPICS.map((t) => t.count), (s, v) => (s.topic = v));
  deal(spoke.filter((s) => s.outcome !== "转人工"), topics, [22, 34, 9, 18, 4, 11, 6, 5], (s, v) => (s.topic = v));
  spoke.filter(now).forEach((s, i) => i % 11 === 5 && (s.topic = null));

  // 转人工原因：本月前五个和「全局」一样，整段时间里非文本消息 443 段
  const reasons = [...HANDOFF.map((h) => h.label), "回复没过发送前检查"];
  const moved = segments.filter((s) => s.outcome === "转人工");
  const top = HANDOFF.map((h) => h.count);
  const thisMonth = moved.filter((s) => !early(s));
  deal(thisMonth, reasons, [...top, thisMonth.length - sum(top)], (s, v) => (s.reason = v));
  deal(moved.filter(early), reasons, [364, 201, 109, 74, 52, 48], (s, v) => (s.reason = v));

  const drafts: Draft[] = allot(228, daily).flatMap((n, d) => Array.from({ length: n }, (_, k) => ({ day: shiftDay(FIRST, d), shop: 0, state: "其他" as const, k })));
  deal(drafts, SHOPS.map((_, i) => i), SHOP_WEIGHT, (x, v) => (x.shop = v));
  deal(drafts, ["原样发送", "忽略", "过期未处理", "改后发送", "其他"] as const, [43, 26, 17, 12, 130], (x, v) => (x.state = v));
  const at = (state: Draft["state"]) => drafts.filter((x) => x.state === state);
  at("原样发送").forEach((x) => (x.edit = "same"));
  deal(at("改后发送"), ["polish", "supplement", "correction", "process"] as const, [5, 4, 2, 1], (x, v) => (x.edit = v));
  deal(at("忽略"), ["rewrite", "supplement", "correction", "process"] as const, [13, 7, 4, 2], (x, v) => (x.edit = v));

  const closed: Solved[] = allot(132, daily).flatMap((n, d) => Array.from({ length: n }, () => ({ day: shiftDay(FIRST, d), shop: 0, type: 0, verdict: "按时" as const, hours: 0, auto: false })));
  deal(closed, SHOPS.map((_, i) => i), SHOP_WEIGHT, (x, v) => (x.shop = v));
  deal(closed, TICKET_TYPES.map((_, i) => i), [46, 38, 21, 17, 10], (x, v) => (x.type = v));
  closed.forEach((x, i) => (x.hours = 20.5 * Math.exp(1.5 * (((i * 0.618) % 1) - 0.5))));
  // 前三类由平台事件建单，按平台截止算；后两类手动建，按商户时限算
  deal(closed.filter((x) => x.type < 3), ["按时", "超平台截止"] as const, [94, 11], (x, v) => (x.verdict = v));
  deal(closed.filter((x) => x.type >= 3), ["按时", "超商户时限", "无时限"] as const, [18, 4, 5], (x, v) => (x.verdict = v));
  closed.filter((x) => x.verdict === "超平台截止").forEach((x, i) => (x.auto = i % 3 === 0));
  return { segments, drafts, closed };
}
const DATA = build();

const pct = (part: number, all: number) => Math.round((part / all) * 100);
/** 一个比率：样本不到 10 不算 */
export type Rate = { part: number; all: number; text?: string };
const rate = (part: number, all: number): Rate => ({ part, all, text: all < MIN_SAMPLE ? undefined : `${pct(part, all)}%` });
const duration = (s: number) => `${Math.floor(s / 60)}分${String(Math.floor(s % 60)).padStart(2, "0")}秒`;
const mean = (list: readonly Segment[]) => {
  const waits = list.flatMap((s) => (s.wait === undefined ? [] : [s.wait]));
  return { samples: waits.length, text: waits.length ? duration(Math.round(sum(waits) / waits.length)) : undefined };
};
const promptRate = (list: readonly Segment[]) => rate(list.filter((s) => s.prompt).length, list.filter((s) => s.prompt !== undefined).length);
const ofOutcome = (list: readonly Segment[], o: Segment["outcome"]) => list.filter((s) => s.outcome === o).length;
const onTime = (list: readonly Solved[]) => {
  const due = list.filter((x) => x.verdict !== "无时限");
  return rate(due.filter((x) => x.verdict === "按时").length, due.length);
};
const count = <T extends string | number>(list: readonly T[]) => {
  const n = new Map<T, number>();
  for (const x of list) n.set(x, (n.get(x) ?? 0) + 1);
  return n;
};
const ranked = <T extends { count: number }>(list: T[]) => list.filter((x) => x.count).sort((a, b) => b.count - a.count);

/** 每个类别的会话段数，全部时间、全部店铺 */
export const topicCounts = (categories: readonly Category[]) => count(DATA.segments.flatMap((s) => (typeof s.topic === "number" ? [homeOf(categories)(s.topic)] : [])));

/** 一段时间、一家店（不写是全部）的全部数字 */
export function board(span: DateSpan, shop?: number) {
  const inside = (x: { day: string }) => x.day >= span.from && x.day <= span.to;
  const here = (x: { day: string; shop: number }) => inside(x) && (shop === undefined || x.shop === shop);
  const whole = DATA.segments.filter(inside);
  const list = DATA.segments.filter(here);
  const ai = list.filter((s) => s.ai);
  const days: string[] = [];
  for (let d = span.from; d <= span.to; d = shiftDay(d, 1)) days.push(d);
  const reasons = ranked([...count(list.flatMap((s) => s.reason ?? []))].map(([label, n]) => ({ label, count: n })));
  const perDay = (rows: readonly Segment[], pick: (s: Segment) => boolean) => {
    const n = count(rows.filter(pick).map((s) => s.day));
    return days.map((d) => n.get(d) ?? 0);
  };

  const issues = (view: "all" | "handoff", categories: readonly Category[]) => {
    const home = homeOf(categories);
    const rows = list.filter((s) => s.topic !== undefined && (view === "all" || s.outcome === "转人工"));
    const done = rows.filter((s) => s.topic !== null);
    const topics = ranked(categories.map((c) => ({ id: c.id, label: c.name, count: done.filter((s) => home(s.topic!) === c.id).length }))).map((t) => ({ ...t, values: perDay(done, (s) => home(s.topic!) === t.id) }));
    return { total: rows.length, done: done.length, topics };
  };

  const drafts = DATA.drafts.filter(here);
  const of = (state: Draft["state"]) => drafts.filter((x) => x.state === state).length;
  const [asIs, edited, ignored, expired, other] = [of("原样发送"), of("改后发送"), of("忽略"), of("过期未处理"), of("其他")];
  const compared = drafts.filter((x) => x.edit);

  const closed = DATA.closed.filter(here);
  const hours = closed.map((x) => x.hours).sort((a, b) => a - b);
  const mid = hours.length ? (hours[Math.floor((hours.length - 1) / 2)] + hours[Math.ceil((hours.length - 1) / 2)]) / 2 : 0;

  return {
    days,
    segments: list.length,
    ai: ai.length,
    solved: rate(ofOutcome(ai, "AI 独立解决"), ai.length),
    handed: ofOutcome(list, "转人工"),
    wait: mean(list),
    prompt: promptRate(list),
    reasons,
    /** 各店并排比，不随选中的店变 */
    shops: SHOPS.map((s, i) => {
      const own = whole.filter((x) => x.shop === i);
      const served = own.filter((x) => x.ai);
      return { ...s, segments: own.length, wait: mean(own), prompt: promptRate(own), solved: rate(ofOutcome(served, "AI 独立解决"), served.length), handed: rate(ofOutcome(served, "转人工"), served.length), tickets: onTime(DATA.closed.filter((x) => inside(x) && x.shop === i)) };
    }),
    outcomes: OUTCOMES.map((label) => ({ label, values: perDay(list, (s) => s.outcome === label) })),
    issues,
    drafts: { total: drafts.length, asIs, edited, ignored, expired, other, adopted: rate(asIs + edited, asIs + edited + ignored), rewritten: rate(edited, asIs + edited) },
    compared: { total: compared.length, classes: (Object.keys(DRAFT_EDIT_LABEL) as DraftEditClass[]).map((k) => ({ label: DRAFT_EDIT_LABEL[k], count: compared.filter((x) => x.edit === k).length })) },
    people: PEOPLE.map((p, i) => {
      const own = list.filter((s) => s.person === i);
      const buyers = own.filter((s) => s.sale !== undefined);
      return { ...p, segments: own.length, wait: mean(own), prompt: promptRate(own), deals: rate(buyers.filter((s) => s.sale).length, buyers.length), sales: sum(buyers.map((s) => s.sale!)), used: Math.round((ai.length * p.known) / 260) };
    }).sort((a, b) => b.segments - a.segments),
    tickets: {
      closed: closed.length,
      onTime: onTime(closed),
      median: hours.length ? mid >= 24 ? `${Math.floor(mid / 24)}天${Math.floor(mid % 24)}时` : `${Math.floor(mid)}时${Math.floor((mid % 1) * 60)}分` : undefined,
      auto: closed.filter((x) => x.auto).length,
      types: VERDICTS.map((label) => ({ label, values: TICKET_TYPES.map((_, t) => closed.filter((x) => x.type === t && x.verdict === label).length) })),
    },
  };
}
export type Board = ReturnType<typeof board>;

/** AI 质量：最近 12 个完整的自然周，不随范围和店铺变。11 月之前的周没有会话段，写固定的数 */
const WEEKS = Array.from({ length: 12 }, (_, i) => shiftDay("2026-11-30", (i - 11) * 7));
export const WEEK_LABELS = WEEKS.map((d) => d.slice(5));
const lastWeek = `${WEEKS[11].slice(5)} 至 ${shiftDay(WEEKS[11], 6).slice(5)}`;
const EARLY = {
  adopted: [null, null, 58, 61, 55, 64, 60],
  shadow: [null, 41, 48, 52, 57, 63, null, null, null, null, null, null],
  handed: [null, 82, 79, 80, 74, 71, 73],
};
const weekly = (of: (span: DateSpan) => Rate, early: readonly (number | null)[]) => {
  const rates = WEEKS.slice(early.length).map((from) => of({ from, to: shiftDay(from, 6) }));
  const last = rates.at(-1);
  return { values: [...early, ...rates.map((r) => (r.text ? pct(r.part, r.all) : null))], latest: last?.text, note: `${lastWeek}，样本 ${last?.all ?? 0}` };
};
export const QUALITY_TREND = [
  { label: "辅助草稿采纳率", ...weekly((span) => board(span).drafts.adopted, EARLY.adopted) },
  { label: "影子回复一致率", ...weekly(() => rate(0, 0), EARLY.shadow) },
  { label: "转人工率", ...weekly((span) => { const b = board(span); return rate(b.handed, b.ai); }, EARLY.handed) },
];
