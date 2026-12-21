// 假数据后端：按接口地址分派，返回的形状严格按契约（contracts/voc、voc-v2、voc-ai、voc-facets、voc-insights）。
// 事项的认领、解决、备注等改动存在 sessionStorage 里，刷新后还在；关掉标签页恢复原样。
import { addDays, format, parseISO } from "date-fns";
import { ISSUE_APPEALS } from "@/contracts/issues";
import { VOC_NO_PRODUCT, VOC_SEGMENT_PAGE, VOC_SPIKE, VOC_TEAM_ACTION, VOC_TEAM_LABEL, type VocMessage, type VocOverview, type VocSegmentDetail, type VocSegmentItem, type VocSegmentList, type VocTeam } from "@/contracts/voc";
import { VOC_ASK_LIMIT, VOC_BRIEF, type VocAskAnswer, type VocAskHistory, type VocAskIntent, type VocBrief, type VocBriefFacts, type VocBriefText, type VocFactRef, type VocMover } from "@/contracts/voc-ai";
import type { VocFacets } from "@/contracts/voc-facets";
import { VOC_CONCERNS, type VocConcernCode, type VocInsights } from "@/contracts/voc-insights";
import { VOC_METRICS } from "@/contracts/voc-metrics";
import {
  VOC_DISMISS_LABEL,
  VOC_ITEM_STATUS,
  VOC_ITEM_STATUS_LABEL,
  VOC_MOVERS,
  VOC_TOP_ITEMS,
  type VocAnnotation,
  type VocIssueDetail,
  type VocIssueList,
  type VocIssueRow,
  type VocItem,
  type VocItemDetail,
  type VocItemEvent,
  type VocItemList,
  type VocItemStatus,
  type VocTeamContact,
} from "@/contracts/voc-v2";
import { ApiError } from "@/lib/api";
import {
  CATEGORIES,
  CONN,
  IMAGE,
  L,
  LAST,
  LOGI,
  MARKETS,
  NONE,
  PRODUCTS,
  PROMO,
  REFUND,
  SHOPS,
  SUBS,
  W,
  anyId,
  baseAvg,
  cellName,
  cid,
  impactFull,
  impactLite,
  isHigh,
  measure,
  money,
  pid,
  plainQuote,
  quoteAt,
  rangeCount,
  runOf,
  scenario,
  shareOf,
  shipped,
  spreadOf,
  stateOf,
  trend,
  weekCount,
  weekIndex,
  weekLabel,
  weekStart,
  type Pick,
} from "./world";

const fail = (status: number, title: string, detail?: string, code?: string): never => {
  throw new ApiError({ type: `/errors/${status === 404 ? "not-found" : status === 429 ? "rate-limited" : status === 409 ? "conflict" : "validation"}`, title, detail, status, instance: "fixture", requestId: "req_fixture", ...(code ? { extra: { code } } : {}) });
};
const nowIso = () => new Date().toISOString();
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const round1 = (x: number) => Math.round(x * 10) / 10;
const prodIdx = (id: string | null) => (id === VOC_NO_PRODUCT ? NONE : PRODUCTS.findIndex((p) => p.id === id));
const catIdx = (id: string | null) => CATEGORIES.findIndex((c) => c.id === id);

/* ---------- 筛选 ---------- */

type Scope = { a: number; b: number; weeks: number; pick: Pick; team: VocTeam | null; label: string };

function scopeOf(q: URLSearchParams): Scope {
  const from = q.get("from");
  const to = q.get("to");
  const n = Number(q.get("weeks") ?? 4) || 4;
  const [a, b] = from && to ? [weekIndex(from), weekIndex(to)] : [W - n, LAST];
  const pick: Pick = {};
  const shop = q.get("shopId");
  const market = q.get("market");
  if (shop) pick.shops = [SHOPS.findIndex((s) => s.id === shop)].filter((i) => i >= 0);
  else if (market) pick.shops = range(SHOPS.length).filter((i) => SHOPS[i].market === market);
  const product = q.get("productId");
  if (product) pick.prods = [prodIdx(product)].filter((i) => i >= 0);
  const team = q.get("team") as VocTeam | null;
  const category = q.get("categoryId");
  if (category) pick.cats = [catIdx(category)].filter((i) => i >= 0);
  else if (team) pick.cats = range(CATEGORIES.length).filter((i) => CATEGORIES[i].team === team);
  return { a, b, weeks: b - a + 1, pick, team, label: shop ? (SHOPS.find((s) => s.id === shop)?.name ?? "1 家店") : market ? `${MARKETS.find((m) => m.code === market)?.label ?? market}的店铺` : "全部店铺" };
}
const withPick = (s: Scope, extra: Pick): Pick => ({ ...s.pick, ...extra });
const periodOf = (s: Scope) => ({ from: weekStart(s.a), to: format(addDays(parseISO(weekStart(s.b)), 6), "yyyy-MM-dd"), weeks: s.weeks, baseFrom: baseAvg({}, s.a) === null ? null : weekStart(s.a - VOC_SPIKE.baseline), baseTo: baseAvg({}, s.a) === null ? null : format(addDays(parseISO(weekStart(s.a)), -1), "yyyy-MM-dd") });

/* ---------- 事项（可改，存 sessionStorage） ---------- */

type Store = { items: VocItem[]; events: Record<string, VocItemEvent[]>; contacts: VocTeamContact[]; annotations: VocAnnotation[]; asks: VocAskAnswer[]; regenerated: number; n: number };
let store: { key: string; data: Store } | null = null;
const ME = { id: anyId("fe000000", 1), name: "我" };

function spikeKey(c: number, p: number | null) {
  return `${CATEGORIES[c].id}:${p === null ? "*" : PRODUCTS[p].id}`;
}

function seedStore(): Store {
  const sc = scenario();
  const items: VocItem[] = [];
  const events: Record<string, VocItemEvent[]> = {};
  const contacts: VocTeamContact[] = [
    { team: "product", name: L("张工"), note: "固件与硬件问题" },
    { team: "market", name: null, note: null },
    { team: "ops", name: "陈经理", note: null },
    { team: "cs", name: null, note: null },
  ];
  let n = 0;
  const ev = (id: string, type: VocItemEvent["type"], daysAgo: number, text: string, by: string | null = null) => {
    (events[id] ??= []).push({ id: anyId("e7000000", ++n), type, by, at: new Date(Date.now() - daysAgo * 86_400_000).toISOString(), text });
  };
  const add = (c: number, p: number | null, over: Partial<VocItem> & { status: VocItemStatus; state: VocItem["state"]; kind: VocItem["kind"] }, first = LAST) => {
    const pick: Pick = { cats: [c], ...(p === null ? {} : { prods: [p] }) };
    const id = anyId("17e00000", items.length + 1);
    const team = CATEGORIES[c].team;
    const q = quoteAt(pick, items.length, LAST);
    const item: VocItem = {
      id,
      key: spikeKey(c, p),
      title: cellName(c, p),
      categoryId: CATEGORIES[c].id,
      productId: p === null ? null : PRODUCTS[p].id,
      team,
      contact: contacts.find((x) => x.team === team)?.name ?? null,
      assignee: null,
      firstWeek: weekStart(first),
      lastWeek: weekStart(LAST),
      hitWeeks: Math.max(1, LAST - first + 1),
      found: measure(pick, first, first),
      latest: measure(pick, LAST, LAST),
      impact: impactLite(pick, LAST, LAST),
      trend: trend(pick, LAST),
      quote: plainQuote(q),
      reportId: null,
      relapsed: false,
      previousId: null,
      resolution: null,
      resolvedAt: null,
      review: null,
      dismiss: null,
      createdAt: new Date(Date.now() - (LAST - first + 1) * 7 * 86_400_000).toISOString(),
      updatedAt: nowIso(),
      can: { claim: over.status === "new", edit: true },
      href: `/voc?view=follow&item=${id}`,
      ...over,
    };
    items.push(item);
    ev(id, "detected", (LAST - first) * 7 + 0.4, `${weekLabel(first)} 那周${over.state === "high" ? "持续偏高" : "达到突增线"}，自动建了这件事`);
    return item;
  };
  if (sc === "empty") return { items, events, contacts, annotations: [], asks: [], regenerated: 0, n };
  if (sc === "low") {
    const it = add(CONN, 0, { kind: "manual", status: "doing", state: null, assignee: { id: anyId("fe000000", 2), name: "李组长" } });
    ev(it.id, "claimed", 1, "认领了这件事", "李组长");
    return { items, events, contacts, annotations: [], asks: [], regenerated: 0, n };
  }
  const i1 = add(CONN, 0, { kind: "spike", status: "new", state: "confirm" }, LAST - 1);
  ev(i1.id, "upgraded", 0.4, "连续两周达到，从「观察中」升为「确认突增」");
  const i2 = add(PROMO, null, { kind: "spike", status: "doing", state: "confirm", assignee: { id: anyId("fe000000", 2), name: "李组长" } }, LAST - 1);
  ev(i2.id, "claimed", 5, "认领了这件事", "李组长");
  ev(i2.id, "note", 3, "市场部确认 12.12 大促的优惠券门槛写错了，已让他们改商品页", "李组长");
  add(LOGI, null, { kind: "spike", status: "new", state: "observe" });
  add(IMAGE, 4, { kind: "high", status: "new", state: "high" }, LAST - 7);
  const i5 = add(IMAGE, 1, {
    kind: "spike",
    status: "reviewed",
    state: "confirm",
    assignee: { id: anyId("fe000000", 3), name: "王组长" },
    resolution: `${weekLabel(LAST - 3)} 产品推了固件 1.2.3`,
    resolvedAt: new Date(Date.now() - 24 * 86_400_000).toISOString(),
    lastWeek: weekStart(LAST - 4),
    hitWeeks: 2,
    found: measure({ cats: [IMAGE], prods: [1] }, LAST - 5, LAST - 5),
    review: { result: "effective", before: measure({ cats: [IMAGE], prods: [1] }, LAST - 5, LAST - 5).value, after: round1((measure({ cats: [IMAGE], prods: [1] }, LAST - 2, LAST - 2).value! + measure({ cats: [IMAGE], prods: [1] }, LAST - 1, LAST - 1).value!) / 2), base: measure({ cats: [IMAGE], prods: [1] }, LAST - 5, LAST - 5).base, at: new Date(Date.now() - 7 * 86_400_000).toISOString() },
  }, LAST - 5);
  ev(i5.id, "claimed", 33, "认领了这件事", "王组长");
  ev(i5.id, "report", 31, "出了专题分析", "王组长");
  ev(i5.id, "resolved", 24, `标为已解决：${weekLabel(LAST - 3)} 产品推了固件 1.2.3`, "王组长");
  ev(i5.id, "reviewed", 7, "处理后回到了平时水平");
  const need = add(5, null, { kind: "need", status: "doing", state: "chance", key: `need:${anyId("4eed0000", 1)}`, title: L("买家想要：当 Mac 虚拟摄像头用"), team: "product", assignee: { id: anyId("fe000000", 2), name: "李组长" }, impact: null }, LAST - 2);
  // 需求按段数、近 4 周算，和上一段比；不挂在哪个问题类别上
  const needCount = (count: number, prev: number): VocItem["latest"] => ({ basis: "count", value: count, base: prev, ratio: prev ? Math.round((count / prev) * 10) / 10 : null, count, n: null, interval: null, reliability: "ok", note: null });
  Object.assign(need, { categoryId: null, found: needCount(14, 8), latest: needCount(21, 8), trend: [] });
  ev(need.id, "claimed", 9, "手动加入跟进", "李组长");
  const i7 = add(REFUND, 3, { kind: "spike", status: "dismissed", state: "observe", dismiss: { reason: "campaign", note: null } }, LAST - 3);
  ev(i7.id, "dismissed", 18, `不处理：${VOC_DISMISS_LABEL.campaign}`, "李组长");
  const i8 = add(LOGI, 2, { kind: "spike", status: "resolved", state: "confirm", assignee: ME, resolution: "换了马来西亚的物流商", resolvedAt: new Date(Date.now() - 6 * 86_400_000).toISOString() }, LAST - 3);
  ev(i8.id, "claimed", 15, "认领了这件事", ME.name);
  ev(i8.id, "resolved", 6, "标为已解决：换了马来西亚的物流商", ME.name);
  if (sc === "long") {
    i1.relapsed = true;
    i1.previousId = i5.id;
  }
  const annotations: VocAnnotation[] = [
    { id: anyId("a7700000", 1), day: weekStart(LAST - 3), label: "固件 1.2.3", productId: pid(2), market: null, createdBy: "王组长" },
    { id: anyId("a7700000", 2), day: format(addDays(parseISO(weekStart(LAST - 1)), 5), "yyyy-MM-dd"), label: "12.12 大促", productId: null, market: null, createdBy: "李组长" },
  ];
  return { items, events, contacts, annotations, asks: [], regenerated: 0, n };
}

function db(): Store {
  const key = `voc-fx:${scenario()}:${weekStart(LAST)}`;
  if (store?.key === key) return store.data;
  let data: Store | null = null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (raw) data = JSON.parse(raw) as Store;
  } catch {}
  store = { key, data: data ?? seedStore() };
  return store.data;
}
function save() {
  if (!store) return;
  try {
    window.sessionStorage.setItem(store.key, JSON.stringify(store.data));
  } catch {}
}
function logEvent(id: string, type: VocItemEvent["type"], text: string): VocItemEvent {
  const d = db();
  const e: VocItemEvent = { id: anyId("e7000000", ++d.n), type, by: ME.name, at: nowIso(), text };
  (d.events[id] ??= []).push(e);
  return e;
}
const OPEN: VocItemStatus[] = ["new", "doing"];
const openItemOf = (key: string) => db().items.find((i) => i.key === key && OPEN.includes(i.status)) ?? null;
const itemRef = (key: string) => {
  const it = openItemOf(key) ?? db().items.find((i) => i.key === key && i.status === "resolved");
  return it ? { id: it.id, status: it.status } : null;
};

/* ---------- 问题行 ---------- */

function row(s: Scope, key: string, name: string, extra: Pick, o: { c?: number; p?: number | null; share?: boolean; top?: boolean; team?: VocTeam | null; itemKey?: string } = {}): VocIssueRow {
  const pick = withPick(s, extra);
  const c = o.c;
  const p = o.p;
  const peers = c !== undefined && p !== undefined && p !== null && p < NONE ? { cats: [c], prods: range(NONE).filter((i) => i !== p && PRODUCTS[i].category === PRODUCTS[p].category), shops: s.pick.shops } : undefined;
  const atEnd = s.b === LAST;
  const spike = atEnd && c !== undefined ? stateOf(pick, s.b) : null;
  const cats = range(CATEGORIES.length);
  return {
    key,
    name,
    categoryId: c === undefined ? null : CATEGORIES[c].id,
    productId: p === undefined || p === null || p === NONE ? null : PRODUCTS[p].id,
    team: o.team === undefined ? (c === undefined ? null : CATEGORIES[c].team) : o.team,
    measure: measure(pick, s.a, s.b),
    share: o.share ? shareOf(pick, s.pick, s.a, s.b) : null,
    trend: trend(pick, s.b, peers?.prods.length ? peers : undefined),
    state: spike ?? (c !== undefined && p !== undefined && p !== null && isHigh(c, p) ? "high" : null),
    spread: c !== undefined && (p === undefined || p === null) && spike ? spreadOf(c, s.b) : null,
    top: o.top
      ? cats
          .map((i) => ({ categoryId: CATEGORIES[i].id, count: rangeCount({ ...pick, cats: [i] }, s.a, s.b) }))
          .filter((x) => x.count > 0)
          .sort((x, y) => y.count - x.count)
          .slice(0, 3)
      : null,
    impact: rangeCount(pick, s.a, s.b) ? impactLite(pick, s.a, s.b) : null,
    item: o.itemKey ? itemRef(o.itemKey) : null,
  };
}

/** 二级的段数：按一级的份额拆；「充电口松动」只在最后一周冒出来（S6） */
function subCount(s: Scope, i: number, a: number, b: number): number {
  const sub = SUBS[i];
  const c = catIdx(sub.categoryId);
  const fresh = b === LAST && scenario() !== "low" && rangeCount(withPick(s, { cats: [c] }), LAST, LAST) > 0 ? 7 : 0;
  if (sub.share === 0) return fresh;
  return Math.round((rangeCount(withPick(s, { cats: [c] }), a, b) - fresh) * sub.share);
}

function subRow(s: Scope, i: number): VocIssueRow {
  const sub = SUBS[i];
  const c = catIdx(sub.categoryId);
  const base = row(s, `sub:${sub.id}`, L(sub.name), { cats: [c] }, { c });
  const count = subCount(s, i, s.a, s.b);
  const whole = base.measure.count || 1;
  const k = count / whole;
  const m = base.measure;
  const priorCount = baseAvg({}, s.a) === null ? null : subCount(s, i, s.a - VOC_SPIKE.baseline, s.a - 1) / VOC_SPIKE.baseline;
  const baseValue = priorCount === null || m.n === null ? null : round1((priorCount / (m.n / s.weeks)) * 1000);
  const value = m.value === null ? null : round1(m.value * k);
  return {
    ...base,
    measure: { ...m, count, value, base: baseValue, ratio: value !== null && baseValue ? round1(value / baseValue) : null, interval: null, reliability: m.reliability === "none" ? "none" : count < VOC_SPIKE.minCount ? "low" : "ok", note: m.reliability === "none" ? m.note : count < VOC_SPIKE.minCount ? `不到 ${VOC_SPIKE.minCount} 段` : null },
    trend: base.trend.map((t, j, arr) => ({ ...t, count: sub.share === 0 ? (j === arr.length - 1 ? count : 0) : Math.round(t.count * sub.share), rate: t.rate === null ? null : round1(t.rate * (sub.share === 0 ? (j === arr.length - 1 ? k : 0) : sub.share)), line: null, peers: null })),
    state: null,
    spread: null,
    impact: base.impact && count ? { ...base.impact, orders: Math.round(base.impact.orders * k), amount: money(base.impact.amount.cny * k, s.pick.shops), afterSales: Math.round(base.impact.afterSales * k), afterSalesAmount: money(base.impact.afterSalesAmount.cny * k, s.pick.shops) } : null,
    item: null,
  };
}

const APPEAL_SHARE: Record<string, number> = { progress: 0.26, howto: 0.3, refund: 0.13, exchange: 0.05, repair: 0.07, parts: 0.03, promo: 0.1, other: 0.06 };

function issueRows(s: Scope, dim: string): VocIssueRow[] {
  const cats = s.pick.cats ?? range(CATEGORIES.length);
  const prods = s.pick.prods ?? range(NONE + 1);
  if (dim === "category")
    return cats.map((c) => ({
      ...row(s, `cat:${CATEGORIES[c].id}`, L(CATEGORIES[c].name), { cats: [c] }, { c, p: s.pick.prods ? s.pick.prods[0] : null, share: true, itemKey: spikeKey(c, null) }),
      children: SUBS.filter((x) => x.categoryId === CATEGORIES[c].id).map((_, i) => subRow(s, i)).filter((r) => r.measure.count > 0),
    }));
  if (dim === "cell")
    return prods.flatMap((p) =>
      cats.map((c) => row(s, `cell:${CATEGORIES[c].id}:${p === NONE ? VOC_NO_PRODUCT : PRODUCTS[p].id}`, cellName(c, p), { cats: [c], prods: [p] }, { c, p, itemKey: p === NONE ? undefined : spikeKey(c, p) })),
    );
  if (dim === "product") return prods.map((p) => row(s, `product:${p === NONE ? VOC_NO_PRODUCT : PRODUCTS[p].id}`, p === NONE ? "未识别产品" : L(PRODUCTS[p].name), { prods: [p] }, { p, top: true, team: null }));
  if (dim === "market")
    return MARKETS.filter((m) => !s.pick.shops || s.pick.shops.some((i) => SHOPS[i].market === m.code)).map((m) =>
      row(s, `market:${m.code}`, m.label, { shops: (s.pick.shops ?? range(SHOPS.length)).filter((i) => SHOPS[i].market === m.code) }, { top: true, team: null }),
    );
  if (dim === "shop") return (s.pick.shops ?? range(SHOPS.length)).map((i) => row(s, `shop:${SHOPS[i].id}`, L(SHOPS[i].name), { shops: [i] }, { top: true, team: null }));
  // 诉求：按固定份额从合计里拆，物流那周的突增都算在「查进度」上
  const total = measure(s.pick, s.a, s.b);
  const base = baseAvg(s.pick, s.a);
  return ISSUE_APPEALS.map((ap) => {
    const k = APPEAL_SHARE[ap.code];
    const count = Math.round(total.count * k);
    const baseCount = base === null ? null : round1(base * k);
    return {
      key: `appeal:${ap.code}`,
      name: ap.name,
      categoryId: null,
      productId: null,
      team: null,
      measure: { basis: "count" as const, value: count, base: baseCount, ratio: baseCount ? round1(count / s.weeks / baseCount) : null, count, n: null, interval: null, reliability: base === null ? ("none" as const) : count < VOC_SPIKE.minCount ? ("low" as const) : ("ok" as const), note: base === null ? "还没有可比的 4 周" : count < VOC_SPIKE.minCount ? `不到 ${VOC_SPIKE.minCount} 段` : null },
      share: { now: total.count ? count / total.count : 0, base: base === null ? null : k, deltaPp: base === null ? null : 0, changed: false },
      trend: trend(s.pick, s.b).map((t) => ({ ...t, count: Math.round(t.count * k), rate: null, line: null, peers: null })),
      state: null,
      spread: null,
      top: null,
      impact: null,
      item: null,
    };
  });
}

function issues(q: URLSearchParams): VocIssueList {
  const s = scopeOf(q);
  const dim = (q.get("dim") ?? "category") as VocIssueList["dim"];
  const rows = issueRows(s, dim);
  return {
    generatedAt: nowIso(),
    scopeLabel: s.label,
    period: periodOf(s),
    dim,
    totals: { segments: measure(s.pick, s.a, s.b), changed: dim === "category" ? rows.filter((r) => r.share?.changed).length : 0, openItems: db().items.filter((i) => OPEN.includes(i.status)).length },
    rows,
    ...(dim === "cell" ? { columns: (s.pick.cats ?? range(CATEGORIES.length)).map((c) => CATEGORIES[c].id) } : {}),
  };
}

/** 详情键指的是哪一组 */
function pickOfKey(key: string): { extra: Pick; c?: number; p?: number | null; sub?: number; name: string } | null {
  const [kind, x, y] = key.split(":");
  if (kind === "cat") {
    const c = catIdx(x);
    return c < 0 ? null : { extra: { cats: [c] }, c, p: null, name: cellName(c, null) };
  }
  if (kind === "cell") {
    const c = catIdx(x);
    const p = prodIdx(y);
    return c < 0 || p < 0 ? null : { extra: { cats: [c], prods: [p] }, c, p, name: cellName(c, p) };
  }
  if (kind === "sub") {
    const i = SUBS.findIndex((u) => u.id === x);
    return i < 0 ? null : { extra: { cats: [catIdx(SUBS[i].categoryId)] }, c: catIdx(SUBS[i].categoryId), sub: i, name: L(SUBS[i].name) };
  }
  if (kind === "product") {
    const p = prodIdx(x);
    return p < 0 ? null : { extra: { prods: [p] }, p, name: p === NONE ? "未识别产品" : L(PRODUCTS[p].name) };
  }
  return null;
}

function detail(q: URLSearchParams): VocIssueDetail {
  const s = scopeOf(q);
  const key = q.get("key") ?? "";
  const k = pickOfKey(key) ?? fail(404, "没有这一项", "这个类别或产品可能已被删除，或不在你的店铺范围里。");
  const pick = withPick(s, k.extra);
  const r = k.sub !== undefined ? subRow(s, k.sub) : row(s, key, k.name, k.extra, { c: k.c, p: k.p, share: k.c !== undefined && (k.p === null || k.p === undefined), top: k.c === undefined, itemKey: k.c !== undefined ? spikeKey(k.c, k.p === undefined || k.p === NONE ? null : k.p) : undefined });
  const count = r.measure.count;
  const split = <T,>(list: T[], f: (x: T) => { key: string; name: string; pick: Pick }) =>
    list
      .map((x) => {
        const g = f(x);
        const base = baseAvg(g.pick, s.a);
        return { key: g.key, name: g.name, now: rangeCount(g.pick, s.a, s.b), base: base === null ? null : round1(base * s.weeks) };
      })
      .filter((x) => x.now > 0 || (x.base ?? 0) > 0)
      .sort((x, y) => y.now - x.now);
  const shops = pick.shops ?? range(SHOPS.length);
  const base4 = baseAvg(pick, s.a);
  const item = k.c !== undefined && k.sub === undefined ? (db().items.find((i) => i.key === spikeKey(k.c!, k.p === undefined || k.p === NONE ? null : k.p) && i.status !== "dismissed") ?? null) : null;
  const ship = shipped(pick);
  return {
    row: r,
    why:
      r.state === "confirm" || r.state === "observe"
        ? {
            baseWeeks: range(VOC_SPIKE.baseline).map((i) => {
              const w = s.b - VOC_SPIKE.baseline + i;
              return { start: weekStart(w), value: ship >= 20 ? round1((weekCount(pick, w) / ship) * 1000) : weekCount(pick, w), excluded: false };
            }),
            run: runOf(pick, s.b),
          }
        : null,
    peers: r.trend.at(-1)?.peers != null && r.measure.base !== null ? { rate: r.trend.at(-1)!.peers!, base: round1(r.trend.slice(0, -1).reduce((x, t) => x + (t.peers ?? 0), 0) / Math.max(1, r.trend.length - 1)), up: false } : null,
    handoff: count ? { now: k.c === CONN ? 0.41 : 0.24, base: base4 === null ? null : k.c === CONN ? 0.22 : 0.21 } : null,
    breakdowns: {
      ...(k.c !== undefined && k.sub === undefined && SUBS.some((u) => u.categoryId === CATEGORIES[k.c!].id)
        ? { sub: SUBS.map((u, i) => ({ key: `sub:${u.id}`, name: L(u.name), now: Math.round(subCount(s, i, s.a, s.b) * (k.p === 0 ? 0.6 : k.p === null || k.p === undefined ? 1 : 0.15)), base: base4 === null ? null : round1(subCount(s, i, s.a - VOC_SPIKE.baseline, s.a - 1) * (k.p === 0 ? 0.3 : 1) * (s.weeks / VOC_SPIKE.baseline)) })).filter((x) => x.now > 0 || (x.base ?? 0) > 0) }
        : {}),
      ...(k.p === null || k.p === undefined ? { product: split(range(NONE + 1), (p) => ({ key: `product:${p === NONE ? VOC_NO_PRODUCT : PRODUCTS[p].id}`, name: p === NONE ? "未识别产品" : L(PRODUCTS[p].name), pick: { ...pick, prods: [p] } })) } : {}),
      market: split(MARKETS.filter((m) => shops.some((i) => SHOPS[i].market === m.code)), (m) => ({ key: `market:${m.code}`, name: m.label, pick: { ...pick, shops: shops.filter((i) => SHOPS[i].market === m.code) } })),
      shop: split(shops, (i) => ({ key: `shop:${SHOPS[i].id}`, name: L(SHOPS[i].name), pick: { ...pick, shops: [i] } })),
      appeal: ISSUE_APPEALS.map((ap) => {
        const main = k.c !== undefined && CATEGORIES[k.c].appeal === ap.code;
        const share = main ? 0.58 : (0.42 * APPEAL_SHARE[ap.code]) / (1 - APPEAL_SHARE[CATEGORIES[k.c ?? 0].appeal]);
        return { key: `appeal:${ap.code}`, name: ap.name, now: Math.round(count * share), base: base4 === null ? null : round1(base4 * s.weeks * share) };
      })
        .filter((x) => x.now > 0)
        .sort((x, y) => y.now - x.now),
    },
    impact: count ? impactFull(pick, s.a, s.b) : null,
    quotes: range(Math.min(6, count)).map((i) => plainQuote(quoteAt(pick, i, s.b))),
    annotations: db().annotations.filter((an) => !an.productId || k.p === undefined || k.p === null || an.productId === PRODUCTS[k.p]?.id),
    item,
    reportId: null,
  };
}

/* ---------- 事项接口 ---------- */

function itemList(q: URLSearchParams): VocItemList {
  const all = db().items;
  const status = q.getAll("status").flatMap((x) => x.split(","));
  const team = q.get("team");
  const assignee = q.get("assignee");
  const counts = Object.fromEntries(VOC_ITEM_STATUS.map((s) => [s, all.filter((i) => i.status === s).length])) as Record<VocItemStatus, number>;
  const order: VocItemStatus[] = ["new", "doing", "resolved", "reviewed", "dismissed"];
  const items = all
    .filter((i) => (!status.length || status.includes(i.status)) && (!team || i.team === team) && (!assignee || (assignee === "me" ? i.assignee?.id === ME.id : i.assignee?.id === assignee)))
    .sort((x, y) => order.indexOf(x.status) - order.indexOf(y.status) || y.lastWeek.localeCompare(x.lastWeek));
  return { items, counts };
}
function itemDetail(id: string): VocItemDetail {
  const it = db().items.find((i) => i.id === id) ?? fail(404, "没有这件事", "它可能不在你的店铺范围里。");
  return { ...it, events: [...(db().events[id] ?? [])].sort((a, b) => a.at.localeCompare(b.at)) };
}
type Patch = { action: string; assigneeId?: string; team?: VocTeam; contact?: string | null; resolution?: string; annotate?: { day: string; label: string }; reason?: keyof typeof VOC_DISMISS_LABEL; note?: string };
function patchItem(id: string, body: Patch): VocItemDetail {
  const it = db().items.find((i) => i.id === id) ?? fail(404, "没有这件事");
  const need = (ok: boolean) => ok || fail(409, "现在不能这样操作", `这件事现在是「${VOC_ITEM_STATUS_LABEL[it.status]}」。`, "voc_item_state");
  if (body.action === "claim") {
    need(it.status === "new");
    Object.assign(it, { status: "doing", assignee: ME });
    logEvent(id, "claimed", "认领了这件事");
  } else if (body.action === "assign") {
    need(OPEN.includes(it.status));
    const name = body.assigneeId === ME.id ? ME.name : body.assigneeId === anyId("fe000000", 2) ? "李组长" : "王组长";
    Object.assign(it, { status: "doing", assignee: { id: body.assigneeId, name } });
    logEvent(id, "assigned", `转给了 ${name}`);
  } else if (body.action === "edit") {
    if (body.team) it.team = body.team;
    if (body.contact !== undefined) it.contact = body.contact;
    logEvent(id, "team", `改成交给${VOC_TEAM_LABEL[it.team]}${it.contact ? `（${it.contact}）` : ""}`);
  } else if (body.action === "resolve") {
    need(it.status === "doing");
    if (!body.resolution) fail(422, "请填写做了什么");
    const direct = it.kind !== "spike" && it.kind !== "high";
    Object.assign(it, { status: direct ? "reviewed" : "resolved", resolution: body.resolution, resolvedAt: nowIso(), relapsed: false });
    logEvent(id, "resolved", `标为已解决：${body.resolution}`);
    if (body.annotate) db().annotations.push({ id: anyId("a7700000", ++db().n), day: body.annotate.day, label: body.annotate.label, productId: it.productId, market: null, createdBy: ME.name });
  } else if (body.action === "dismiss") {
    need(OPEN.includes(it.status));
    if (!body.reason) fail(422, "请选择为什么不处理");
    Object.assign(it, { status: "dismissed", dismiss: { reason: body.reason, note: body.note ?? null } });
    logEvent(id, "dismissed", `不处理：${VOC_DISMISS_LABEL[body.reason!]}${body.note ? `，${body.note}` : ""}`);
  } else if (body.action === "reopen") {
    need(!OPEN.includes(it.status));
    Object.assign(it, { status: "doing", assignee: it.assignee ?? ME, dismiss: null, review: null });
    logEvent(id, "reopened", "重新打开");
  }
  it.updatedAt = nowIso();
  it.can = { claim: it.status === "new", edit: true };
  save();
  return itemDetail(id);
}
function createItem(body: { key: string; note?: string }): VocItemDetail {
  const exist = openItemOf(body.key) ?? db().items.find((i) => i.status !== "dismissed" && (i.key === body.key || (body.key.startsWith("cat:") && i.key === `${body.key.slice(4)}:*`) || (body.key.startsWith("cell:") && i.key === body.key.slice(5))) && OPEN.includes(i.status));
  if (exist) return itemDetail(exist.id);
  const k = pickOfKey(body.key);
  const [kind] = body.key.split(":");
  const d = db();
  const id = anyId("17e00000", d.items.length + 1);
  const pick: Pick = k?.extra ?? {};
  const facets = facetsOf(new URLSearchParams());
  const title = k?.name ?? (kind === "need" ? `买家想要：${facets.needs.find((n) => body.key.endsWith(n.needId))?.name ?? "一个功能"}` : kind === "feature" ? `功能抱怨：${facets.features.flatMap((f) => f.rows).find((r) => r.featureId && body.key.includes(r.featureId))?.name ?? "一个功能"}` : `售前顾虑：${VOC_CONCERNS[body.key.split(":")[1] as VocConcernCode]?.name ?? "一个顾虑"}`);
  const item: VocItem = {
    id,
    key: body.key,
    kind: kind === "need" ? "need" : kind === "feature" ? "feature" : kind === "concern" ? "concern" : "manual",
    title,
    categoryId: k?.c !== undefined ? CATEGORIES[k.c].id : null,
    productId: k?.p !== undefined && k.p !== null && k.p < NONE ? PRODUCTS[k.p].id : null,
    team: k?.c !== undefined ? CATEGORIES[k.c].team : kind === "concern" ? "market" : "product",
    contact: null,
    assignee: ME,
    status: "doing",
    state: k ? null : "chance",
    firstWeek: weekStart(LAST),
    lastWeek: weekStart(LAST),
    hitWeeks: 1,
    found: measure(pick, LAST, LAST),
    latest: measure(pick, LAST, LAST),
    impact: k ? impactLite(pick, LAST, LAST) : null,
    trend: trend(pick, LAST),
    quote: k ? plainQuote(quoteAt(pick, 0)) : null,
    reportId: null,
    relapsed: false,
    previousId: null,
    resolution: null,
    resolvedAt: null,
    review: null,
    dismiss: null,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    can: { claim: false, edit: true },
    href: `/voc?view=follow&item=${id}`,
  };
  d.items.push(item);
  logEvent(id, "claimed", `手动加入跟进${body.note ? `：${body.note}` : ""}`);
  save();
  return itemDetail(id);
}

/* ---------- 功能、需求、竞品、诉求（API-VOC-020） ---------- */

function facetsOf(q: URLSearchParams): VocFacets {
  const s = scopeOf(q);
  const sc = scenario();
  const k = sc === "empty" ? 0 : (s.weeks / 4) * (sc === "low" ? 0.2 : 1) * (s.pick.shops ? s.pick.shops.reduce((x, i) => x + SHOPS[i].share, 0) : 1);
  const n = (x: number) => Math.round(x * k);
  const segments = rangeCount(s.pick, s.a, s.b);
  const feat = (i: number, name: string, ask: number, praise: number, complain: number, prev: number, listed = true) => {
    const r = { ask: n(ask), praise: n(praise), complain: n(complain), complainPrev: n(prev) };
    const total = r.ask + r.praise + r.complain;
    return { featureId: listed ? anyId("fea70000", i) : null, name: L(name), listed, ...r, total, small: total < 15, complainRising: r.complain >= Math.max(3, Math.round(1.5 * s.weeks)) && r.complain >= r.complainPrev * 1.5 };
  };
  const features = [
    { productId: pid(1), category: "摄像头", rows: [feat(1, "自动追踪", 9, 6, 12, 5), feat(2, "画质", 7, 11, 4, 5), feat(3, "手势控制", 8, 3, 2, 2), feat(4, "麦克风收音", 3, 2, 5, 4), feat(0, "虚拟背景", 4, 0, 1, 0, false)] },
    { productId: pid(2), category: "摄像头", rows: [feat(2, "画质", 6, 14, 3, 9), feat(5, "自动对焦", 5, 4, 6, 5), feat(6, "低光表现", 4, 2, 4, 3)] },
    { productId: pid(5), category: "麦克风", rows: [feat(7, "降噪", 6, 5, 7, 6), feat(8, "续航", 5, 3, 1, 1)] },
  ]
    .filter((f) => !s.pick.prods || s.pick.prods.includes(prodIdx(f.productId)))
    .map((f) => ({ ...f, rows: f.rows.filter((r) => r.total > 0) }))
    .filter((f) => f.rows.length > 0);
  const quote = (c: number, i: number) => {
    const x = quoteAt({ cats: [c] }, i, s.b);
    return { text: x.text, zh: x.translation, platform: x.platform, market: x.market, day: x.day };
  };
  const need = (i: number, name: string, now: number, prev: number, verdict: "cannot" | "unknown", products: number[]) => ({ needId: anyId("4eed0000", i), name: L(name), verdict, productIds: products.map(pid), now: n(now), prev: n(prev), rising: n(now) >= Math.max(3, 2 * s.weeks) && n(now) >= n(prev) * 1.4, small: n(now) < 5, quote: quote(5, i - 1) });
  const needs = [need(1, "当 Mac 虚拟摄像头用", 21, 8, "cannot", [1, 2]), need(2, "竖屏直播", 11, 9, "unknown", [1, 4]), need(3, "同时连两台手机", 6, 5, "unknown", [5]), need(4, "发票抬头改不了", 5, 0, "cannot", [])].filter((x) => x.now > 0);
  const rival = (i: number, name: string, now: number, prev: number, aspects: string[], us: number, them: number) => ({ competitorId: anyId("c0de0000", i), name: L(name), category: "摄像头", now: n(now), prev: n(prev), aspects, us, them, none: Math.round((1 - us - them) * 100) / 100, quote: quote(5, i + 3) });
  const competitors = [rival(1, "Lumio Pro", 18, 11, ["画质", "价格", "自动追踪"], 0.25, 0.55), rival(2, "Vexa Cam", 9, 10, ["价格", "安装与支架"], 0.45, 0.22)].filter((x) => x.now > 0);
  const base = baseAvg(s.pick, s.a);
  return {
    generatedAt: nowIso(),
    weeks: s.weeks,
    legacy: sc === "low" ? Math.round(segments * 0.6) : 0,
    segments,
    features,
    featureMentions: features.flatMap((f) => f.rows).reduce((x, r) => x + r.total, 0),
    needs,
    needSegments: needs.reduce((x, r) => x + r.now, 0),
    competitors,
    competitorSegments: competitors.reduce((x, r) => x + r.now, 0),
    appeals: ISSUE_APPEALS.map((ap) => ({ code: ap.code, name: ap.name, now: Math.round(segments * APPEAL_SHARE[ap.code]), avg: round1((segments * APPEAL_SHARE[ap.code]) / s.weeks), base: base === null ? 0 : round1(base * APPEAL_SHARE[ap.code]) })),
    subcategories: [{ categoryId: cid(1), now: rangeCount(withPick(s, { cats: [CONN] }), s.a, s.b), rows: SUBS.map((u, i) => ({ subcategoryId: u.id, name: u.name, now: subCount(s, i, s.a, s.b), avg: round1(subCount(s, i, s.a, s.b) / s.weeks), base: 0 })) }],
    catalog: { productCategories: ["摄像头", "云台", "麦克风"], features: [1, 2, 3, 4, 5, 6].map((i) => ({ id: anyId("fea70000", i), category: "摄像头", name: ["自动追踪", "画质", "手势控制", "麦克风收音", "自动对焦", "低光表现"][i - 1] })), subcategories: SUBS.map(({ id, categoryId, name }) => ({ id, categoryId, name })) },
    canManage: true,
  };
}

function insightsOf(s: Scope): VocInsights {
  const sc = scenario();
  const k = sc === "empty" ? 0 : (s.weeks / 4) * (sc === "low" ? 0.2 : 1);
  const n = (x: number) => Math.round(x * k);
  const scene = (code: VocInsights["groups"][number]["rows"][number]["scene"], count: number, prev: number, total: number, prevTotal: number) => ({ scene: code, count: n(count), prevCount: n(prev), share: n(total) ? n(count) / n(total) : null, prevShare: n(prevTotal) ? n(prev) / n(prevTotal) : null, small: n(count) < 15, rising: n(count) >= 15 && count / total - prev / prevTotal >= 0.04, needs: [{ summary: "想在视频会议里自动跟着人走", count: n(6), prevCount: n(4), rising: false, productIds: [pid(1)], quote: { text: "Can it follow me when I walk around during Zoom calls?", translation: "开 Zoom 会议时我走动它能跟着我吗", date: weekStart(s.b) } }] });
  const concern = (code: VocConcernCode, count: number, eligible: number, converted: number, prevRate: number, low = false) => ({
    concern: code,
    count: n(count),
    share: count / 160,
    eligible: n(eligible),
    converted: n(converted),
    rate: n(eligible) ? n(converted) / n(eligible) : null,
    prevEligible: n(eligible * 0.9),
    prevRate,
    low: low && n(eligible) >= 15,
    lost: low && n(eligible) >= 15 ? { orders: Math.round(n(eligible) * (0.31 - converted / eligible)), amount: money(Math.round(n(eligible) * (0.31 - converted / eligible)) * 905) } : null,
  });
  return {
    totals: { segments: rangeCount(s.pick, s.a, s.b), sceneSegments: n(150), prevSceneSegments: n(138), presale: n(160), eligible: n(136), converted: n(42), observing: n(24), prevEligible: n(130), prevConverted: n(41), risingScenes: sc === "normal" ? 1 : 0 },
    groups: k
      ? [
          { kind: "category", category: "摄像头", total: n(96), prevTotal: n(90), prevState: "ok", rows: [scene("meeting", 38, 37, 96, 90), scene("live", 29, 20, 96, 90), scene("class", 17, 19, 96, 90), scene("game", 12, 14, 96, 90)] },
          { kind: "category", category: "云台", total: n(32), prevTotal: n(28), prevState: "ok", rows: [scene("vlog", 18, 15, 32, 28), scene("short", 14, 13, 32, 28)] },
          { kind: "category", category: "麦克风", total: n(22), prevTotal: n(20), prevState: "ok", rows: [scene("podcast", 12, 11, 22, 20), scene("live", 10, 9, 22, 20)] },
        ]
      : [],
    concerns: {
      rows: k ? [concern("compat", 46, 40, 7, 0.22, true), concern("spec", 38, 33, 11, 0.3), concern("compare", 27, 22, 8, 0.33), concern("price", 24, 20, 8, 0.36), concern("stock", 14, 12, 5, 0.4), concern("warranty", 8, 6, 2, 0.3)] : [],
      unclassified: n(3),
      avg: k ? 0.31 : null,
      prevAvg: k ? 0.32 : null,
    },
  };
}

/* ---------- 概览（API-VOC-001） ---------- */

function overview(q: URLSearchParams): VocOverview {
  const s = scopeOf(q);
  const weeks = range(s.weeks).map((i) => ({ start: weekStart(s.a + i), label: weekLabel(s.a + i) }));
  const cats = s.pick.cats ?? range(CATEGORIES.length);
  const prods = s.pick.prods ?? range(NONE + 1);
  const prev = (pick: Pick) => (s.a - s.weeks >= 0 && baseAvg({}, s.a) !== null ? rangeCount(pick, s.a - s.weeks, s.a - 1) : null);
  const weekly = (pick: Pick) => range(s.weeks).map((i) => weekCount(pick, s.a + i));
  const by = (pick: Pick) => Object.fromEntries(cats.map((c) => [CATEGORIES[c].id, rangeCount({ ...pick, cats: [c] }, s.a, s.b)]));
  const segments = rangeCount(s.pick, s.a, s.b);
  const unmatched = rangeCount(withPick(s, { prods: [NONE] }), s.a, s.b);
  const shops = s.pick.shops ?? range(SHOPS.length);
  return {
    ...(q.get("insights") === "1" ? { insights: insightsOf(s) } : {}),
    spikeWeekIndex: s.b === LAST ? s.weeks - 1 : -1,
    generatedAt: nowIso(),
    scopeLabel: s.label,
    weeks,
    filters: {
      products: PRODUCTS.map((p) => ({ id: p.id, name: L(p.name), code: p.code, category: p.category, series: null })),
      markets: MARKETS,
      categories: CATEGORIES.map((c) => ({ id: c.id, name: L(c.name), builtin: c.builtin, team: c.team })),
      shops: SHOPS.map((x) => ({ id: x.id, name: L(x.name), market: x.market, platform: x.platform })),
    },
    totals: { segments, prevSegments: prev(s.pick), unextracted: segments ? 2 : scenario() === "empty" ? 0 : 1, corrected: segments ? 4 : 0, excluded: segments ? 1 : 0, unmatchedProduct: unmatched, unmatchedReasons: { unlinked: Math.ceil(unmatched * 0.4), noOrder: Math.floor(unmatched * 0.3), insufficient: unmatched - Math.ceil(unmatched * 0.4) - Math.floor(unmatched * 0.3) - Math.min(1, unmatched), manual: Math.min(1, unmatched) }, duplicates: segments ? 6 : 0 },
    categories: cats.map((c) => ({ categoryId: CATEGORIES[c].id, weekly: weekly(withPick(s, { cats: [c] })), total: rangeCount(withPick(s, { cats: [c] }), s.a, s.b), prevTotal: prev(withPick(s, { cats: [c] })) })),
    products: prods.map((p) => ({ productId: p === NONE ? null : PRODUCTS[p].id, weekly: weekly(withPick(s, { prods: [p] })), total: rangeCount(withPick(s, { prods: [p] }), s.a, s.b), prevTotal: prev(withPick(s, { prods: [p] })), orders: p === NONE ? 0 : Math.round(PRODUCTS[p].shipped * s.weeks), perThousand: null, byCategory: by(withPick(s, { prods: [p] })) })),
    markets: MARKETS.filter((m) => shops.some((i) => SHOPS[i].market === m.code)).map((m) => {
      const pick = withPick(s, { shops: shops.filter((i) => SHOPS[i].market === m.code) });
      const presale = rangeCount({ ...pick, cats: [5] }, s.a, s.b);
      return { market: m.code, label: m.label, weekly: weekly(pick), total: rangeCount(pick, s.a, s.b), prevTotal: prev(pick), presale, presaleOrdered: Math.round(presale * 0.3), eligible: Math.round(presale * 0.85), converted: Math.round(presale * 0.26), byCategory: by(pick) };
    }),
    spikes: [],
    spikeWeek: weekStart(LAST),
    coverage: { shipped: Math.round(shipped(s.pick) * 4), mapped: Math.round(shipped(s.pick) * 4 * 0.94), approx: Math.round(shipped(s.pick) * 4 * 0.03) },
  };
}

/* ---------- 原话（API-VOC-001 原文查询） ---------- */

const seen = new Map<string, VocSegmentItem & { quoteMessageId: string | null }>();

function segments(q: URLSearchParams): VocSegmentList {
  const s = scopeOf(q);
  const f = facetsOf(q);
  const week = q.get("week");
  const [a, b] = week === null ? [s.a, s.b] : [s.a + Number(week), s.a + Number(week)];
  let counted = rangeCount(s.pick, a, b);
  const sub = q.get("subcategoryId");
  const subI = SUBS.findIndex((u) => u.id === sub);
  const feature = f.features.flatMap((x) => x.rows).filter((r) => r.featureId === q.get("featureId"));
  const attitude = q.get("attitude") as "ask" | "praise" | "complain" | null;
  if (subI >= 0) counted = subCount(s, subI, a, b);
  else if (q.get("needId")) counted = f.needs.find((x) => x.needId === q.get("needId"))?.now ?? 0;
  else if (q.get("featureId")) counted = feature.reduce((x, r) => x + (attitude ? r[attitude] : r.total), 0);
  else if (q.get("competitorId")) counted = f.competitors.find((x) => x.competitorId === q.get("competitorId"))?.now ?? 0;
  else if (q.get("appeal")) counted = Math.round(counted * APPEAL_SHARE[q.get("appeal")!]);
  else if (q.get("concern")) counted = insightsOf(s).concerns.rows.find((r) => r.concern === q.get("concern"))?.count ?? 0;
  else if (q.get("scene")) counted = insightsOf(s).groups.flatMap((g) => g.rows).find((r) => r.scene === q.get("scene"))?.count ?? 0;
  const drill = Boolean(q.get("categoryId")) && counted >= VOC_SPIKE.minCount;
  const duplicates = drill ? 2 : 0;
  const moved = drill ? 1 : 0;
  const total = counted + duplicates + moved;
  const cursor = Number(q.get("cursor") ?? 0);
  const c = s.pick.cats?.[0];
  const items = range(Math.min(VOC_SEGMENT_PAGE, total - cursor)).map((j) => {
    const i = q.get("sort") === "time" ? cursor + j : (cursor + j) * 3 + ((cursor + j) % 2);
    const flag = cursor + j >= counted + duplicates ? ("moved" as const) : cursor + j >= counted ? ("duplicate" as const) : undefined;
    const x = quoteAt(s.pick, i, b);
    const cat = flag === "moved" ? (c === 7 ? 6 : 7) : (c ?? i % CATEGORIES.length);
    const p = s.pick.prods?.[0] ?? i % (NONE + 1);
    const productId = p === NONE ? null : PRODUCTS[p].id;
    const segmentId = anyId("5e000000", (c ?? 9) * 100_000 + (s.pick.prods?.[0] ?? 9) * 10_000 + b * 100 + cursor + j);
    const item: VocSegmentItem & { quoteMessageId: string | null } = {
      buyerQuote: { text: x.text, translation: x.translation, messageId: x.messageId },
      flag,
      segmentId,
      conversationId: anyId("c0000000", i),
      startedAt: new Date(parseISO(x.day).getTime() + ((i * 37) % 24) * 3_600_000).toISOString(),
      shopName: x.shopName,
      market: x.market,
      platform: x.platform,
      buyerName: x.buyerName,
      stage: cat === 5 ? "presale" : cat === LOGI ? "insale" : "aftersale",
      summary: L(`买家反馈${CATEGORIES[cat].name}：${x.translation ?? x.text}`),
      categoryId: CATEGORIES[cat].id,
      subcategoryId: subI >= 0 ? SUBS[subI].id : null,
      productId,
      auto: { categoryId: flag === "moved" ? CATEGORIES[c ?? 0].id : CATEGORIES[cat].id, productId, subcategoryId: null },
      correction: flag === "moved" ? { categoryId: CATEGORIES[cat].id, productSet: false, productId: null, notBuyer: false, by: "李组长", at: nowIso() } : null,
      quoteMessageId: x.messageId,
    };
    seen.set(segmentId, item);
    return item;
  });
  return { items: items.map(bare), nextCursor: cursor + items.length < total ? cursor + items.length : null, total, counted, duplicates, moved };
}

/** 去掉只在假数据内部用的字段 */
function bare<T extends { quoteMessageId: string | null }>(x: T): Omit<T, "quoteMessageId"> {
  const copy: Partial<T> = { ...x };
  delete copy.quoteMessageId;
  return copy as Omit<T, "quoteMessageId">;
}

function segment(id: string): VocSegmentDetail {
  const base = seen.get(id) ?? { ...segments(new URLSearchParams({ weeks: "1" })).items[0], segmentId: id, quoteMessageId: null as string | null };
  const t = (min: number) => new Date(new Date(base.startedAt).getTime() + min * 60_000).toISOString();
  const quoted = base.buyerQuote!;
  const messages: VocMessage[] = [
    { id: anyId("3e100000", 1), role: "buyer", type: "text", text: "Hi", translation: "你好", at: t(0) },
    { id: anyId("3e100000", 2), role: "ai", type: "text", text: "您好，请问有什么可以帮您？", translation: null, at: t(1) },
    { id: quoted.messageId ?? anyId("3e100000", 3), role: "buyer", type: "text", text: quoted.text, translation: quoted.translation, at: t(2), quoted: true },
    { id: anyId("3e100000", 4), role: "buyer", type: "image", text: null, translation: null, at: t(3) },
    { id: anyId("3e100000", 5), role: "ai", type: "text", text: "收到，我先帮您记录，稍后由人工客服跟进。", translation: null, at: t(4) },
    { id: anyId("3e100000", 6), role: "agent", type: "text", text: "您好，我是人工客服，麻烦提供一下订单号和固件版本。", translation: null, at: t(26) },
    { id: anyId("3e100000", 7), role: "buyer", type: "text", text: "OK", translation: "好的", at: t(31) },
  ];
  return { ...bare(base), messages };
}

/* ---------- 周简报（API-VOC-036） ---------- */

const STATE_RANK = { confirm: 0, observe: 1, high: 2, chance: 3 } as const;
const rateText = (v: number | null, basis: "rate" | "count") => (v === null ? "—" : basis === "rate" ? `${v.toFixed(1)}‰` : `${v} 段`);

function briefFacts(q: URLSearchParams): VocBriefFacts {
  const week = q.get("week") ?? weekStart(LAST);
  const w = weekIndex(week);
  const wq = new URLSearchParams(q);
  wq.set("from", week);
  wq.set("to", week);
  const s = scopeOf(wq);
  const team = s.team;
  const refs: VocFactRef[] = [];
  const ref = (kind: VocFactRef["kind"], prefix: string, label: string, href: string) => {
    const id = `${prefix}${refs.filter((r) => r.kind === kind).length + 1}`;
    refs.push({ id, kind, label, href });
    return id;
  };
  const here = (extra: string) => `/voc?week=${week}&${extra}`;
  const total = measure(s.pick, w, w);
  const tRef = ref("total", "t", "这周的合计", here("view=explore&lens=issue"));
  const filtered = Boolean(s.pick.shops || s.pick.prods || (s.pick.cats && !team));
  const candidates = db()
    .items.filter((i) => (w === LAST ? OPEN.includes(i.status) : i.firstWeek <= week && week <= i.lastWeek) && i.state && (!team || i.team === team) && (i.latest.reliability === "ok" || i.state === "chance") && (!s.pick.prods || !i.productId || s.pick.prods.includes(prodIdx(i.productId))) && (!s.pick.cats || team || !i.categoryId || s.pick.cats.includes(catIdx(i.categoryId))))
    .sort((x, y) => STATE_RANK[x.state!] - STATE_RANK[y.state!] || (y.impact?.amount.cny ?? -1) - (x.impact?.amount.cny ?? -1) || y.latest.count - x.latest.count);
  const top = candidates.slice(0, VOC_TOP_ITEMS).map((item, i) => {
    const c = catIdx(item.categoryId);
    const p = item.productId ? prodIdx(item.productId) : null;
    const pick: Pick = c >= 0 ? { cats: [c], ...(p !== null ? { prods: [p] } : {}), shops: s.pick.shops } : {};
    const sameRank = candidates.filter((x) => x.state === item.state);
    const label = item.state === "confirm" ? "确认突增" : item.state === "observe" ? "观察中" : item.state === "high" ? "持续偏高" : "机会";
    const spread = c >= 0 && p === null ? spreadOf(c, w) : null;
    return {
      ref: ref("item", "i", item.title, item.href),
      rank: i + 1,
      item,
      reason: sameRank.length > 1 ? (sameRank[0] === item ? `${label}里涉及金额最高` : `${label}里涉及金额排第 ${sameRank.indexOf(item) + 1}`) : `唯一一件${label}`,
      hints: [spread?.column ? `整列偏高：${spread.of} 个产品里 ${spread.up} 个一起升` : null, p !== null && item.state === "confirm" ? "同类目其他型号没有一起升" : null, c === CONN ? "转人工比例明显升了" : null, item.state === "observe" ? "只有一周" : null].filter((x): x is string => x !== null),
      quotes: c >= 0 ? range(2).map((j) => ({ ref: ref("quote", "q", "买家原话", ""), ...plainQuote(quoteAt(pick, j + i, w)) })) : [],
    };
  });
  const moverPool: VocMover[] = [];
  const cats = s.pick.cats ?? range(CATEGORIES.length);
  for (const c of cats) {
    // 整列偏高的类别只列整列那一行，不把每个产品再列一遍
    const column = spreadOf(c, w)?.column;
    for (const p of [null, ...(column ? [] : (s.pick.prods ?? range(NONE)))]) {
      const pick = withPick(s, { cats: [c], ...(p === null ? {} : { prods: [p] }) });
      const m = measure(pick, w, w);
      if (m.count < VOC_SPIKE.minCount || m.value === null || m.base === null || m.base === 0) continue;
      moverPool.push({ ref: "", key: p === null ? `cat:${CATEGORIES[c].id}` : `cell:${CATEGORIES[c].id}:${PRODUCTS[p].id}`, name: p === null ? L(CATEGORIES[c].name) : cellName(c, p), basis: m.basis, now: m.value, base: m.base, ratio: m.ratio, count: m.count });
    }
  }
  const named = (list: VocMover[]) => list.map((m) => ({ ...m, ref: ref("mover", "m", m.name, here(`d=${m.key}`)) }));
  const up = named(moverPool.filter((m) => (m.ratio ?? 0) >= 1.15).sort((x, y) => (y.ratio ?? 0) - (x.ratio ?? 0)).slice(0, VOC_MOVERS));
  const down = named(moverPool.filter((m) => (m.ratio ?? 9) <= 0.9).sort((x, y) => (x.ratio ?? 9) - (y.ratio ?? 9)).slice(0, VOC_MOVERS));
  const f4 = new URLSearchParams(q);
  f4.delete("week");
  f4.set("weeks", "4");
  const facets = facetsOf(f4);
  const insights = insightsOf(scopeOf(f4));
  const showProduct = !team || team === "product";
  const emerging: VocBriefFacts["emerging"] =
    w === LAST && scenario() !== "low" && total.count > 0 && !filtered
      ? [
          ...(showProduct ? [{ ref: "", kind: "sub" as const, name: L("充电口松动"), count: 7, href: here(`ev=1&evc=${cid(1)}&evsc=${SUBS[2].id}`) }] : []),
          ...(!team || team === "cs" ? [{ ref: "", kind: "need" as const, name: L("发票抬头改不了"), count: 5, href: here(`ev=1&evn=${anyId("4eed0000", 4)}`) }] : []),
          ...(!team || team === "cs" ? [{ ref: "", kind: "cluster" as const, name: L("固件升级失败"), count: 6, href: "" }] : []),
        ].map((e) => ({ ...e, ref: ref("emerging", "e", e.name, e.href) }))
      : [];
  const store = db();
  const share = (pick: Pick, a: number, b: number) => (rangeCount(s.pick, a, b) ? rangeCount(withPick(s, pick), a, b) / rangeCount(s.pick, a, b) : 0);
  const hasBase = total.base !== null;
  return {
    week: { start: week, end: format(addDays(parseISO(week), 6), "yyyy-MM-dd") },
    scopeLabel: s.label,
    team,
    totals: {
      ref: tRef,
      segments: { ...total, basis: "count", value: total.count, base: hasBase ? round1(baseAvg(s.pick, w)!) : null, ratio: hasBase && baseAvg(s.pick, w) ? round1(total.count / baseAvg(s.pick, w)!) : null, n: null, interval: null },
      rate: total,
      refundIntent: { count: Math.round(total.count * 0.13), share: total.count ? 0.13 : 0, baseShare: hasBase ? 0.09 : null },
      handoff: { now: total.count ? 0.27 : 0, base: hasBase ? 0.19 : null },
      weekly: range(8)
        .map((i) => w - 7 + i)
        .filter((x) => x >= 0)
        .map((x) => {
          const m = measure(s.pick, x, x);
          return { start: weekStart(x), label: weekLabel(x), segments: m.count, rate: m.basis === "rate" ? m.value : null, handoff: m.count ? (x === w ? 0.27 : 0.17 + ((x * 7) % 5) / 100) : null };
        }),
    },
    top,
    movers: { up, down },
    emerging,
    wants: showProduct ? facets.needs.filter((n) => n.rising || n.verdict === "cannot").slice(0, 3).map((n) => ({ ref: ref("need", "n", n.name, `/voc?view=explore&lens=feature&weeks=4&d=need:${n.needId}`), needId: n.needId, name: n.name, now: n.now, prev: n.prev, cannot: n.verdict === "cannot" })) : [],
    complaints: showProduct
      ? facets.features
          .flatMap((g) => g.rows.filter((r) => r.complainRising).map((r) => ({ ref: ref("feature", "f", r.name, `/voc?view=explore&lens=feature&weeks=4&d=feature:${r.featureId}:${g.productId}`), featureId: r.featureId, name: r.name, product: L(PRODUCTS[prodIdx(g.productId)].name), now: r.complain, prev: r.complainPrev })))
          .slice(0, 3)
      : [],
    concerns: !team || team === "market" ? insights.concerns.rows.filter((r) => r.low && r.rate !== null).slice(0, 3).map((r) => ({ ref: ref("concern", "c", VOC_CONCERNS[r.concern].name, `/voc?view=explore&lens=presale&weeks=4`), code: r.concern, name: VOC_CONCERNS[r.concern].name, rate: r.rate!, avg: insights.concerns.avg ?? 0, lost: r.lost ?? null })) : [],
    follow: {
      unclaimed: store.items.filter((i) => i.status === "new").length,
      doing: store.items.filter((i) => i.status === "doing").length,
      awaitingReview: store.items.filter((i) => i.status === "resolved").length,
      recent: Object.entries(store.events)
        .flatMap(([id, evs]) => evs.map((e) => ({ title: store.items.find((i) => i.id === id)?.title ?? "", text: `${e.by ? `${e.by} ` : ""}${e.text}`, at: e.at })))
        .sort((x, y) => y.at.localeCompare(x.at))
        .slice(0, 3),
    },
    quality: {
      unextracted: total.count ? 2 : 0,
      unmatchedShare: scenario() === "low" ? 0.42 : share({ prods: [NONE] }, w, w),
      unmatchedReasons: { unlinked: 7, noOrder: 5, insufficient: 5, manual: 1 },
      otherShare: share({ cats: [7] }, w, w),
      otherBaseShare: hasBase ? share({ cats: [7] }, w - 4, w - 1) : null,
      legacy: facets.legacy,
      approxShippedShare: 0.03,
      duplicates: total.count ? 6 : 0,
      corrected: total.count ? 4 : 0,
    },
    refs,
  };
}

function briefText(f: VocBriefFacts, rule: boolean): VocBriefText {
  const t = f.totals;
  const first = f.top[0];
  const pct = t.segments.ratio === null ? null : Math.round((t.segments.ratio - 1) * 100);
  const line = (x: VocBriefFacts["top"][number]) => {
    const m = x.item.latest;
    const label = x.item.state === "confirm" ? "确认突增" : x.item.state === "observe" ? "观察中" : x.item.state === "high" ? "持续偏高" : "机会";
    return `${x.item.title}${label}：${rateText(m.value, m.basis)}，平时 ${rateText(m.base, m.basis)}${m.ratio === null ? "" : `，${m.ratio} 倍`}${x.item.impact ? `，涉及 ${x.item.impact.orders} 单` : ""}。`;
  };
  const points = [
    ...(t.segments.count ? [{ text: `问题会话 ${t.segments.count} 段${pct === null ? "" : pct === 0 ? "，和平时持平" : `，比平时${pct > 0 ? "多" : "少"} ${Math.abs(pct)}%`}。`, refs: [t.ref] }] : []),
    ...f.top.slice(1).map((x) => ({ text: line(x), refs: [x.ref] })),
    ...f.wants.slice(0, 1).map((n) => ({ text: `买家问「${n.name}」近 4 周 ${n.now} 段${n.cannot ? "，客服都答做不到" : ""}。`, refs: [n.ref] })),
  ].slice(0, VOC_BRIEF.pointsMax);
  const headline = !t.segments.count ? "这周没有已提取问题的会话。" : first ? line(first).replace(/。$/, `，先交${VOC_TEAM_LABEL[first.item.team]}处理。`) : "上周没有需要处理的突增，也没有持续偏高的问题。";
  return {
    headline: rule ? headline : `（替身）${headline}`,
    points,
    actions: f.top.map((x) => ({ item: x.ref, text: VOC_TEAM_ACTION[x.item.team].replace(/^交给[^：]+：/, "先") })),
    source: rule ? "rule" : "ai",
    model: rule ? null : "stub",
    generatedAt: nowIso(),
  };
}

function brief(q: URLSearchParams): VocBrief {
  const facts = briefFacts(q);
  const filtered = ["market", "shopId", "productId", "categoryId"].some((k) => q.get(k));
  const left = VOC_BRIEF.regeneratePerWeek - db().regenerated;
  return {
    week: facts.week,
    weeks: scenario() === "empty" ? [weekStart(LAST)] : range(scenario() === "low" ? 3 : 12).map((i) => weekStart(LAST - i)),
    facts,
    text: briefText(facts, filtered || scenario() === "low"),
    generating: false,
    regenerateLeft: Math.max(0, left),
    canRegenerate: !filtered,
  };
}

/* ---------- 提问（API-VOC-038） ---------- */

const EXAMPLES = ["上周泰国退款最多的是哪个产品", "Tiny 2 近 8 周的问题率", "近 4 周买家抱怨最多的功能", "连接故障涉及多少订单和金额", "买家都拿我们和谁比"];
const emptyFilters = () => ({ productIds: [] as string[], categoryIds: [] as string[], subcategoryIds: [] as string[], markets: [] as string[], shopIds: [] as string[], appeal: null, attitude: null, stage: null });

/** 替身：按关键词把问题转成意图 */
function intentOf(question: string, context: Record<string, string | undefined>): VocAskIntent {
  const base: VocAskIntent = { supported: true, reason: null, metric: null, group: null, period: null, filters: emptyFilters(), sort: "value", limit: 10, wantQuotes: false, ambiguous: [], suggestions: [] };
  const market = MARKETS.find((m) => question.includes(m.label.slice(0, 2)));
  if (market) base.filters.markets = [market.code];
  else if (context.market) base.filters.markets = [context.market];
  const product = PRODUCTS.find((p) => question.toLowerCase().includes(p.name.toLowerCase()));
  if (product) base.filters.productIds = [product.id];
  const category = CATEGORIES.find((c) => question.includes(c.name));
  if (category) base.filters.categoryIds = [category.id];
  const m = /近\s*(\d+)\s*周/.exec(question);
  base.period = question.includes("上周") ? { weeks: 1 } : m ? { weeks: Math.min(26, Number(m[1])) } : context.from && context.to ? { from: context.from, to: context.to } : { weeks: Number(context.weeks ?? 4) };
  if (/退款|换货/.test(question)) return { ...base, metric: "intent", group: /哪个产品/.test(question) ? "product" : /哪个市场/.test(question) ? "market" : "none", filters: { ...base.filters, appeal: "refund" }, wantQuotes: true };
  if (/问题率/.test(question)) return { ...base, metric: "rate", group: /哪个产品/.test(question) ? "product" : "week", sort: "time" };
  if (/抱怨/.test(question)) return { ...base, metric: "feature", group: "feature", filters: { ...base.filters, attitude: "complain" } };
  if (/订单|金额/.test(question)) return { ...base, metric: "amount", group: "none" };
  if (/和谁比|竞品/.test(question)) return { ...base, metric: "rival", group: "rival" };
  return { ...base, supported: false, reason: /下个月|预测|会涨|会不会/.test(question) ? "这里只有已发生的会话和订单，做不了预测" : "没看懂要查哪个数", metric: null, group: null, period: null, suggestions: EXAMPLES.slice(0, 3) };
}

function answer(id: string, question: string, intent: VocAskIntent): VocAskAnswer {
  const createdAt = nowIso();
  if (!intent.supported || !intent.metric)
    return { id, question, status: "unsupported", sentence: `这个问题查不了：${intent.reason ?? "没看懂要查哪个数"}。`, intent, chips: [], dropped: [], view: null, table: null, quotes: [], sample: { segments: 0, reliability: "none", note: null }, metrics: [], links: { explore: null, evidence: null }, suggestions: intent.suggestions.length ? intent.suggestions : EXAMPLES.slice(0, 3), createdAt };
  const q = new URLSearchParams();
  const period = intent.period ?? { weeks: 4 };
  if ("weeks" in period) q.set("weeks", String(period.weeks));
  else if ("from" in period) {
    q.set("from", period.from);
    q.set("to", period.to);
  }
  if (intent.filters.markets[0]) q.set("market", intent.filters.markets[0]);
  if (intent.filters.productIds[0]) q.set("productId", intent.filters.productIds[0]);
  if (intent.filters.categoryIds[0]) q.set("categoryId", intent.filters.categoryIds[0]);
  const s = scopeOf(q);
  const weeksN = "weeks" in period ? period.weeks : s.weeks;
  const periodLabel = weeksN === 1 ? "上周" : `近 ${weeksN} 周`;
  const scopeLabel = intent.filters.markets[0] ? (MARKETS.find((m) => m.code === intent.filters.markets[0])?.label ?? "") : "全部店铺";
  const productLabel = intent.filters.productIds[0] ? L(PRODUCTS[prodIdx(intent.filters.productIds[0])].name) : null;
  const categoryLabel = intent.filters.categoryIds[0] ? L(CATEGORIES[catIdx(intent.filters.categoryIds[0])].name) : null;
  const metricName: Record<string, string> = { intent: "想退款或换货", rate: "问题率", feature: "功能口碑（抱怨）", amount: "涉及金额", rival: "竞品" };
  const groupName: Record<string, string> = { product: "按产品", week: "按周", feature: "按功能", rival: "按竞品", market: "按市场", none: "不分组" };
  const chips: VocAskAnswer["chips"] = [
    { field: "period", label: "时间", value: periodLabel },
    { field: "scope", label: "范围", value: scopeLabel },
    ...(productLabel ? [{ field: "product" as const, label: "产品", value: productLabel }] : []),
    ...(categoryLabel ? [{ field: "category" as const, label: "类别", value: categoryLabel }] : []),
    { field: "metric", label: "指标", value: metricName[intent.metric] ?? intent.metric },
    { field: "group", label: "分组", value: groupName[intent.group ?? "none"] ?? "不分组" },
  ];
  const total = rangeCount(s.pick, s.a, s.b);
  const explore = `/voc?view=explore&${q.toString().replace("productId=", "product=").replace("categoryId=", "category=")}`;
  const common = { id, question, intent, chips, dropped: [], suggestions: [], createdAt, sample: { segments: total, reliability: total === 0 ? ("none" as const) : total < VOC_SPIKE.minCount ? ("low" as const) : ("ok" as const), note: total < VOC_SPIKE.minCount && total > 0 ? `不到 ${VOC_SPIKE.minCount} 段` : null } };
  const scopeText = scopeLabel === "全部店铺" ? "" : scopeLabel;
  if (total === 0) return { ...common, status: "empty", sentence: `${periodLabel}${scopeText}没有已提取问题的会话。`, view: null, table: null, quotes: [], metrics: [], links: { explore, evidence: null } };
  if (intent.metric === "intent") {
    const rows = range(NONE)
      .map((p) => ({ name: L(PRODUCTS[p].name), value: Math.round(rangeCount(withPick(s, { cats: [REFUND], prods: [p] }), s.a, s.b) * 0.8), href: `${explore}&lens=product&d=product:${PRODUCTS[p].id}` }))
      .filter((r) => r.value > 0)
      .sort((x, y) => y.value - x.value);
    const sum = rows.reduce((x, r) => x + r.value, 0);
    const [a, b] = rows;
    return {
      ...common,
      status: rows.length ? "ok" : "empty",
      sentence: a ? `${periodLabel}${scopeText}想退款的会话最多的是 ${a.name}：${a.value} 段，占 ${Math.round((a.value / sum) * 100)}%${b ? `；其次是 ${b.name}（${b.value} 段）` : ""}。` : `${periodLabel}${scopeText}没有想退款的会话。`,
      view: { type: "bar", unit: "段" },
      table: { columns: [{ key: "name", label: "产品", unit: null, metric: null, numeric: false }, { key: "value", label: "想退款或换货", unit: "段", metric: "intent", numeric: true }], rows },
      quotes: range(Math.min(3, sum)).map((i) => plainQuote(quoteAt(withPick(s, { cats: [REFUND] }), i, s.b))),
      metrics: ["intent"],
      links: { explore: `${explore}&lens=issue&dim=appeal`, evidence: null },
    };
  }
  if (intent.metric === "rate") {
    const points = trend(s.pick, s.b).slice(-weeksN);
    const m = measure(s.pick, s.a, s.b);
    return {
      ...common,
      status: "ok",
      sentence: `${productLabel ?? "全部产品"}${periodLabel}的问题率是 ${rateText(m.value, m.basis)}${m.base === null ? "" : `，平时 ${rateText(m.base, m.basis)}`}；最近一周 ${rateText(points.at(-1)?.rate ?? null, "rate")}。`,
      view: { type: "line", unit: "‰", series: [{ name: productLabel ?? "全部产品", points: points.map((p) => ({ x: p.label, y: p.rate })) }] },
      table: { columns: [{ key: "week", label: "周", unit: null, metric: null, numeric: false }, { key: "rate", label: "问题率", unit: "‰", metric: "rate", numeric: true }, { key: "count", label: "问题会话", unit: "段", metric: "segments", numeric: true }], rows: points.map((p) => ({ week: `${p.label} 那周`, rate: p.rate, count: p.count })) },
      quotes: [],
      metrics: ["rate", "segments"],
      links: { explore: `${explore}&lens=product`, evidence: null },
    };
  }
  if (intent.metric === "feature") {
    const f = facetsOf(q);
    const rows = f.features.flatMap((g) => g.rows.map((r) => ({ name: `${L(PRODUCTS[prodIdx(g.productId)].name)} · ${r.name}`, value: r.complain, prev: r.complainPrev }))).sort((x, y) => y.value - x.value).slice(0, 10);
    const [a, b] = rows;
    return {
      ...common,
      status: rows.length ? "ok" : "empty",
      sentence: a ? `${periodLabel}买家抱怨最多的功能是 ${a.name}：${a.value} 次，上一段 ${a.prev} 次${b ? `；其次是 ${b.name}（${b.value} 次）` : ""}。` : `${periodLabel}没有买家抱怨具体功能。`,
      view: { type: "bar", unit: "次" },
      table: { columns: [{ key: "name", label: "功能", unit: null, metric: null, numeric: false }, { key: "value", label: "抱怨", unit: "次", metric: "feature", numeric: true }, { key: "prev", label: "上一段", unit: "次", metric: null, numeric: true }], rows },
      quotes: [],
      metrics: ["feature"],
      links: { explore: `${explore}&lens=feature`, evidence: null },
    };
  }
  if (intent.metric === "amount") {
    const im = impactFull(s.pick, s.a, s.b);
    return {
      ...common,
      status: "ok",
      sentence: `${periodLabel}${categoryLabel ?? "全部问题"}涉及 ${im.orders} 单，约 ¥${im.amount.cny.toLocaleString("en-US")}；其中 ${im.afterSales} 单已发起售后。`,
      view: { type: "stat", unit: "元" },
      table: { columns: [{ key: "name", label: "项", unit: null, metric: null, numeric: false }, { key: "value", label: "数", unit: null, metric: null, numeric: true }], rows: [{ name: "涉及订单（单）", value: im.orders }, { name: "涉及金额（约，元）", value: im.amount.cny }, { name: "售后单（单）", value: im.afterSales }, { name: "对上订单的会话", value: `${Math.round(im.matchRate * 100)}%` }] },
      quotes: range(3).map((i) => plainQuote(quoteAt(s.pick, i, s.b))),
      metrics: ["orders", "amount", "afterSales", "match"],
      links: { explore: `${explore}&lens=issue`, evidence: null },
    };
  }
  if (intent.metric === "segments") {
    const g = intent.group ?? "none";
    const where = `${periodLabel}${scopeText}${productLabel ?? ""}${categoryLabel ? `「${categoryLabel}」` : ""}`;
    const links = { explore: `${explore}&lens=issue`, evidence: null };
    if (g === "week") {
      const points = trend(s.pick, s.b).slice(-weeksN);
      return {
        ...common,
        status: "ok",
        sentence: `${where}共 ${total} 段问题会话，最近一周 ${points.at(-1)?.count ?? 0} 段。`,
        view: { type: "line", unit: "段", series: [{ name: "问题会话", points: points.map((p) => ({ x: p.label, y: p.count })) }] },
        table: { columns: [{ key: "week", label: "周", unit: null, metric: null, numeric: false }, { key: "count", label: "问题会话", unit: "段", metric: "segments", numeric: true }], rows: points.map((p) => ({ week: `${p.label} 那周`, count: p.count })) },
        quotes: [],
        metrics: ["segments"],
        links,
      };
    }
    const kept = (list: number[] | undefined, i: number) => !list || list.includes(i);
    const by =
      g === "category"
        ? { label: "类别", rows: CATEGORIES.flatMap((c, i) => (kept(s.pick.cats, i) ? [{ name: L(c.name), value: rangeCount(withPick(s, { cats: [i] }), s.a, s.b), href: `${explore}&lens=issue&d=cat:${c.id}` }] : [])) }
        : g === "product"
          ? { label: "产品", rows: range(NONE).flatMap((p) => (kept(s.pick.prods, p) ? [{ name: L(PRODUCTS[p].name), value: rangeCount(withPick(s, { prods: [p] }), s.a, s.b), href: `${explore}&lens=product&d=product:${PRODUCTS[p].id}` }] : [])) }
          : g === "market"
            ? { label: "市场", rows: MARKETS.map((m) => ({ name: m.label, value: rangeCount(withPick(s, { shops: range(SHOPS.length).filter((i) => SHOPS[i].market === m.code && kept(s.pick.shops, i)) }), s.a, s.b) })) }
            : null;
    if (g === "none" || !by)
      return {
        ...common,
        status: "ok",
        sentence: `${where}共 ${total} 段问题会话。`,
        view: { type: "stat", unit: "段" },
        table: { columns: [{ key: "name", label: "项", unit: null, metric: null, numeric: false }, { key: "value", label: "问题会话", unit: "段", metric: "segments", numeric: true }], rows: [{ name: "问题会话", value: total }] },
        quotes: range(Math.min(3, total)).map((i) => plainQuote(quoteAt(s.pick, i, s.b))),
        metrics: ["segments"],
        links,
      };
    const rows = by.rows.filter((r) => r.value > 0).sort((x, y) => y.value - x.value);
    const [a, b] = rows;
    return {
      ...common,
      status: rows.length ? "ok" : "empty",
      sentence: a ? `${where}问题会话最多的是 ${a.name}：${a.value} 段，占 ${Math.round((a.value / total) * 100)}%${b ? `；其次是 ${b.name}（${b.value} 段）` : ""}。` : `${where}没有已提取问题的会话。`,
      view: { type: "bar", unit: "段" },
      table: { columns: [{ key: "name", label: by.label, unit: null, metric: null, numeric: false }, { key: "value", label: "问题会话", unit: "段", metric: "segments", numeric: true }], rows },
      quotes: [],
      metrics: ["segments"],
      links,
    };
  }
  // 假数据只做了上面几个指标和竞品，其余的照「查不了」回
  if (intent.metric !== "rival") return { ...common, status: "unsupported", sentence: "这个问题查不了：演示数据里没有这个指标。", view: null, table: null, quotes: [], metrics: [], links: { explore: null, evidence: null }, suggestions: EXAMPLES.slice(0, 3) };
  const f = facetsOf(q);
  const rows = f.competitors.map((c) => ({ name: c.name, value: c.now, prev: c.prev, aspects: c.aspects.join("、") }));
  const [a, b] = rows;
  return {
    ...common,
    status: rows.length ? "ok" : "empty",
    sentence: a ? `${periodLabel}买家提到最多的竞品是 ${a.name}：${a.value} 段，主要比${a.aspects}${b ? `；其次是 ${b.name}（${b.value} 段）` : ""}。` : `${periodLabel}没有买家说出竞品名。`,
    view: { type: "bar", unit: "段" },
    table: { columns: [{ key: "name", label: "竞品", unit: null, metric: null, numeric: false }, { key: "value", label: "提到的会话", unit: "段", metric: null, numeric: true }, { key: "prev", label: "上一段", unit: "段", metric: null, numeric: true }, { key: "aspects", label: "比的方面", unit: null, metric: null, numeric: false }], rows },
    quotes: [],
    metrics: [],
    links: { explore: `${explore}&lens=rival`, evidence: null },
  };
}

function ask(body: { question: string; context?: Record<string, string | undefined> }): VocAskAnswer {
  const d = db();
  if (d.asks.length >= VOC_ASK_LIMIT.perMemberDay) fail(429, "今天的提问次数用完了", "明天再来，或直接用分析页的筛选。", "voc_ask_limit");
  const a = answer(anyId("a5c00000", ++d.n), body.question, intentOf(body.question, body.context ?? {}));
  d.asks.unshift(a);
  save();
  return a;
}
function askHistory(): VocAskHistory {
  const d = db();
  const spike = d.items.find((i) => i.status !== "dismissed" && i.state === "confirm" && OPEN.includes(i.status));
  return {
    items: d.asks.slice(0, 5).map(({ id, question, status, createdAt }) => ({ id, question, status, createdAt })),
    suggested: [...(spike ? [`${spike.title}为什么升了，买家都说什么`] : []), ...EXAMPLES].slice(0, 5),
    left: { member: VOC_ASK_LIMIT.perMemberDay - d.asks.length, merchant: VOC_ASK_LIMIT.perMerchantDay - d.asks.length },
  };
}

/* ---------- 分派 ---------- */

const wait = () => new Promise((r) => setTimeout(r, 120));
const PREFIX = "/api/v1/voc";

async function handle(method: string, url: string, body?: unknown): Promise<unknown> {
  await wait();
  const [path, qs = ""] = url.split("?");
  // 转交事项时选人（API-TEAM-012）
  if (method === "GET" && path === "/api/v1/members/options")
    return {
      items: [
        { membershipId: ME.id, name: ME.name, role: "admin" },
        { membershipId: anyId("fe000000", 2), name: "李组长", role: "lead" },
        { membershipId: anyId("fe000000", 3), name: "王组长", role: "lead" },
        { membershipId: anyId("fe000000", 4), name: "陈客服", role: "agent" },
      ],
    };
  const q = new URLSearchParams(qs);
  const rest = path.slice(PREFIX.length).split("/").filter(Boolean);
  const [a, b, c] = rest;
  const d = db();
  if (method === "GET") {
    if (!a) return overview(q);
    if (a === "issues") return b === "detail" ? detail(q) : issues(q);
    if (a === "impact") return detail(q).impact;
    if (a === "items") return b ? itemDetail(b) : itemList(q);
    if (a === "brief") return brief(q);
    if (a === "facets") return facetsOf(q);
    if (a === "segments") return b ? segment(b) : segments(q);
    if (a === "ask") return b === "history" ? askHistory() : (d.asks.find((x) => x.id === b) ?? fail(404, "没有这个提问"));
    if (a === "team-contacts") return { items: d.contacts };
    if (a === "annotations") return { items: d.annotations };
  }
  if (method === "POST") {
    if (a === "items" && !b) return createItem(body as { key: string; note?: string });
    if (a === "items" && c === "notes") {
      itemDetail(b);
      const e = logEvent(b, "note", (body as { text: string }).text);
      save();
      return e;
    }
    if (a === "brief" && b === "regenerate") {
      if (d.regenerated >= VOC_BRIEF.regeneratePerWeek) fail(429, "这周的重新生成次数用完了", `每周最多 ${VOC_BRIEF.regeneratePerWeek} 次。`, "voc_brief_limit");
      d.regenerated++;
      save();
      return { generating: true, regenerateLeft: VOC_BRIEF.regeneratePerWeek - d.regenerated };
    }
    if (a === "ask" && !b) return ask(body as { question: string });
    if (a === "ask" && c === "rerun") {
      const old = d.asks.find((x) => x.id === b) ?? fail(404, "没有这个提问");
      const next = answer(old.id, old.question, (body as { intent: VocAskIntent }).intent);
      d.asks = d.asks.map((x) => (x.id === b ? next : x));
      save();
      return next;
    }
    if (a === "ask" && c === "feedback") return undefined;
    if (a === "annotations") {
      const an: VocAnnotation = { id: anyId("a7700000", ++d.n), productId: null, market: null, createdBy: ME.name, ...(body as { day: string; label: string }) };
      d.annotations.push(an);
      save();
      return an;
    }
  }
  if (method === "PATCH" && a === "items" && b) return patchItem(b, body as Patch);
  // 类别交给哪个团队（API-VOC-019）：只改内存里的清单，刷新后回到默认
  if (method === "PUT" && a === "teams") {
    const { categoryId, team } = body as { categoryId: string; team: VocTeam };
    const cat = CATEGORIES.find((x) => x.id === categoryId) ?? fail(404, "没有这个类别");
    cat.team = team;
    return { id: cat.id, name: L(cat.name), builtin: cat.builtin, team };
  }
  if (method === "PUT" && a === "team-contacts") {
    d.contacts = (body as { items: VocTeamContact[] }).items;
    save();
    return { items: d.contacts };
  }
  if (method === "DELETE" && a === "annotations" && b) {
    d.annotations = d.annotations.filter((x) => x.id !== b);
    save();
    return undefined;
  }
  return fail(404, "假数据里没有这个接口", `${method} ${url}`);
}

/** 和 @/lib/api 的 api 同一套调用方式 */
export const fixtureApi = {
  get: <T,>(url: string) => handle("GET", url) as Promise<T>,
  post: <T,>(url: string, body?: unknown) => handle("POST", url, body) as Promise<T>,
  put: <T,>(url: string, body: unknown) => handle("PUT", url, body) as Promise<T>,
  patch: <T,>(url: string, body: unknown) => handle("PATCH", url, body) as Promise<T>,
  delete: <T,>(url: string) => handle("DELETE", url) as Promise<T>,
};

/** 口径表在假数据里也用得上：提问回答的脚注按它取名 */
export const metricName = (key: string) => (VOC_METRICS as Record<string, { name: string } | undefined>)[key]?.name ?? key;
