// 市场、产品、售后三页（PAGE-VOC、FLOW-VOC、REQ-OPS-002，API-VOC-040 至 042）：和问题表、周简报同一个引擎（issues.ts buildEngine），
// 场景与顾虑沿用 insights.ts，功能、需求、竞品沿用 facets-calc.ts，金额沿用 impact.ts；这里只把它们排成「先做哪几件」并写出结论。
// 结论的每个数字都来自本页同一次计算；样本不够的不写结论，不凑数。
// 点得开的数和原话列表同一口径：场景、顾虑、功能、需求、竞品按会话原数，问题类别、购买环节按去重后的会话。
import { inArray } from "drizzle-orm";
import type { IssueReturnReason } from "@/contracts/issues";
import { VOC_SPIKE, ofName, productsOf, type VocQuery, type VocTeam } from "@/contracts/voc";
import { VOC_FEATURE_SMALL } from "@/contracts/voc-facets";
import { VOC_CONCERNS, VOC_SCENES, VOC_SCENE_CODES, VOC_SCENE_MIN, type VocConcernCode } from "@/contracts/voc-insights";
import {
  VOC_PAGES,
  VOC_STAGES,
  VOC_STAGE_NAME,
  type VocAfterPage,
  type VocAvoidRow,
  type VocDiagnosis,
  type VocFeatureScore,
  type VocFinding,
  type VocItemRef,
  type VocMarketPage,
  type VocPage,
  type VocPageData,
  type VocPagePeriod,
  type VocProductPage,
  type VocReleaseEffect,
  type VocReturnRow,
  type VocRivalCompare,
  type VocSceneRowV5,
  type VocSolveRow,
  type VocWeekPages,
  type VocWorkRow,
} from "@/contracts/voc-pages";
import type { VocMoney } from "@/contracts/voc-v2";
import { toCny } from "@/lib/fx-reference";
import type { MemberContext } from "@/server/auth/context";
import { AI_RECEIVED } from "@/server/dashboard/service";
import { db, schema } from "@/server/db/client";
import { notFound } from "@/server/http/problem";
import { catalog, facetSegments } from "@/server/issues/facets";
import { competitorRows, featureRows, needRows, type FacetSeg } from "@/server/issues/facets-calc";
import { briefWeek } from "./brief";
import { datesRange, dayIn, plusDays, resolveRange, type VocRange } from "./date-period";
import { aovOf, lostOf } from "./impact";
import { buildInsights, segmentSignals, topNeeds } from "./insights";
import { STAGE_TEAM, annotationsIn, buildEngine, openItemsByKey, type Engine, type VocFilters } from "./issues";
import { PRIOR_WEEKS } from "./measure";
import { COHORT_DAYS, REPEAT_DAYS, SHIP_DAYS, PAIN_MIN, buyerWords, conditionRows, daysSince, diagVerdict, featureVerdict, marketAdvice, median, painRows, reasonRows, releaseResult, risingNow, scenePains, sceneVerdict, shareOf, shipBucket } from "./pages-calc";
import { dayCount, rateOf, sumDays } from "./rates";
import { saysOf } from "./says";
import { marketLabel, scopeFor, scopeLabel, type Labeled, type VocScope } from "./service";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const round1 = (n: number) => Math.round(n * 10) / 10;
const ratio = (a: number, b: number) => (b > 0 ? a / b : null);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
/** 售后、修东西的金额与订单看最多几件；工作清单最多列几件 */
const WORK_MAX = 15;
const WORK_MIN = 3;
const FINDINGS = 3;

const moneyText = (m: VocMoney | null): string | null => {
  if (!m) return null;
  const rest = m.unconverted.map((c) => `${c} ${fmt(m.byCurrency[c] ?? 0)}`);
  const parts = [m.cny > 0 ? `约 ¥${fmt(m.cny)}` : null, ...rest].filter(Boolean);
  return parts.length ? parts.join(" + ") : null;
};
/** 段数从多到少的前 n 个 */
function top<K>(keys: K[], n: number): Array<[K, number]> {
  const m = new Map<K, number>();
  for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]).slice(0, n);
}

type Items = Map<string, VocItemRef>;
type Built = { e: Engine; range: VocRange; items: Items; period: VocPagePeriod; /** 本期、上一段的段（不去重）；上一段不全时为 null */ cur: Labeled[]; prev: Labeled[] | null; dedup: Labeled[]; dedupPrev: Labeled[] | null };

async function build(scope: VocScope, range: VocRange, f: VocFilters, now: Date): Promise<Built> {
  const [e, items] = await Promise.all([buildEngine(scope, range, f, now), openItemsByKey(scope)]);
  // 引擎往前加载 PRIOR_WEEKS 周：本期不长于这么多、而且商户那时已经有数据才能比
  const comparable = range.days <= PRIOR_WEEKS * 7 && e.firstDay !== null && e.firstDay <= range.prev.from;
  const before = e.prior.filter((x) => x.s.day >= range.prev.from);
  return {
    e,
    range,
    items,
    period: { from: range.from, to: range.to, prevFrom: range.prev.from, prevTo: range.prev.to, comparable },
    cur: e.period.map((x) => x.s),
    prev: comparable ? before.map((x) => x.s) : null,
    dedup: e.counted(e.period).map((x) => x.s),
    dedupPrev: comparable ? e.counted(before).map((x) => x.s) : null,
  };
}

const finding = (items: Items, f: Omit<VocFinding, "item">): VocFinding => ({ ...f, item: items.get(f.key) ?? null });

/** 功能、需求、竞品：和 API-VOC-020 同一套，段用引擎已加载的 */
async function facetsOf(b: Built, scope: VocScope, f: VocFilters) {
  const { range, e } = b;
  const span = { from: range.from, to: range.to };
  const prev = { from: range.prev.from, to: range.prev.to };
  const [segs, cat] = await Promise.all([facetSegments(scope, { cur: span, prev, base: prev }, { productIds: f.productIds, market: f.market, categoryId: f.categoryId }, e.segs), catalog(scope.merchantId, scope)]);
  const before = b.prev ? segs.prev : [];
  const weeks = range.days / 7;
  return { cur: segs.cur, features: featureRows(segs.cur, before, cat, weeks).products, needs: needRows(segs.cur, before, cat, weeks), rivals: rivalsOf(b, segs.cur, competitorRows(segs.cur, before, cat)) };
}

function rivalsOf(b: Built, cur: FacetSeg[], rows: ReturnType<typeof competitorRows>): VocRivalCompare[] {
  return rows.map((c) => {
    const aspects = new Map<string, { count: number; us: number; them: number }>();
    for (const s of cur) {
      for (const x of s.facets?.competitors ?? []) {
        if (x.id !== c.competitorId) continue;
        for (const a of new Set(x.aspects)) {
          const t = aspects.get(a) ?? { count: 0, us: 0, them: 0 };
          t.count += 1;
          if (x.lean === "us") t.us += 1;
          if (x.lean === "them") t.them += 1;
          aspects.set(a, t);
        }
      }
    }
    return {
      id: c.competitorId,
      name: c.name,
      now: c.now,
      prev: b.prev ? c.prev : null,
      us: c.us,
      them: c.them,
      none: c.none,
      small: c.now < VOC_SCENE_MIN,
      aspects: [...aspects].map(([name, a]) => ({ name, ...a })).sort((x, y) => y.count - x.count || x.name.localeCompare(y.name)).slice(0, 5),
      quote: c.quote && { text: c.quote.text, zh: c.quote.zh },
      item: b.items.get(`rival:${c.competitorId}`) ?? null,
    };
  });
}

// ---------- 市场 ----------

async function marketPage(b: Built, scope: VocScope, range: VocRange, f: VocFilters, now: Date): Promise<VocMarketPage> {
  const { e, items, cur, prev } = b;
  const [signals, prevSignals, aov, facets, says] = await Promise.all([segmentSignals(scope, cur, true), segmentSignals(scope, prev ?? []), aovOf(scope, range.span), facetsOf(b, scope, f), saysOf(scope.merchantId)]);
  for (const [id, s] of prevSignals) signals.set(id, s);
  const ins = buildInsights({ current: cur, previous: prev, products: e.products, signals, now });
  const avg = ins.concerns.avg;
  const sceneOf = (s: Labeled) => signals.get(s.id)?.scene ?? null;
  const concernOf = (s: Labeled) => (s.stage === "presale" ? (signals.get(s.id)?.concern ?? null) : null);
  const facetById = new Map(facets.cur.map((s) => [s.id, s]));
  const detailOf = (s: Labeled) => ({ market: s.market, scene: sceneOf(s), facets: facetById.get(s.id)?.facets ?? null });
  const pains = painRows(cur.map(detailOf));
  const total = cur.filter(sceneOf).length;
  const prevTotal = prev?.filter(sceneOf).length ?? 0;

  const scenes: VocSceneRowV5[] = VOC_SCENE_CODES.flatMap((scene) => {
    const now_ = cur.filter((s) => sceneOf(s) === scene);
    if (!now_.length) return [];
    const old = prev?.filter((s) => sceneOf(s) === scene) ?? null;
    const eligible = now_.filter((s) => s.eligible);
    const converted = eligible.filter((s) => s.converted).length;
    const deltaPp = prevTotal >= VOC_SCENE_MIN ? round1((now_.length / total - old!.length / prevTotal) * 100) : null;
    const rate = ratio(converted, eligible.length);
    const key = `scene:${scene}`;
    return [
      {
        scene,
        name: VOC_SCENES[scene],
        count: now_.length,
        prev: old?.length ?? null,
        share: now_.length / total,
        deltaPp,
        eligible: eligible.length,
        converted,
        rate,
        ...sceneVerdict({ count: now_.length, deltaPp, eligible: eligible.length, rate }, avg),
        markets: top(now_.map((s) => s.market), 3).map(([code, count]) => ({ code, name: marketLabel(code), count })),
        products: top(now_.flatMap((s) => (s.productId ? [s.productId] : [])), 3).map(([id, count]) => ({ id, name: e.productName.get(id) ?? "已删除的产品", count })),
        asks: topNeeds(now_, old, signals).slice(0, 3),
        concerns: top(now_.flatMap((s) => concernOf(s) ?? []), 4).map(([code, count]) => ({ code, name: VOC_CONCERNS[code].name, count })),
        pains: scenePains(pains, scene),
        words: buyerWords(now_.map(detailOf)).map((w) => ({ ...w, market: marketLabel(w.market) })),
        say: says.get(scene) ?? null,
        item: items.get(key) ?? null,
      },
    ];
  }).sort((a, b) => b.count - a.count);

  const concerns = ins.concerns.rows
    .map((r) => ({ ...r, lost: lostOf(r, avg, aov), name: VOC_CONCERNS[r.concern].name, action: VOC_CONCERNS[r.concern].action, item: items.get(`concern:${r.concern}`) ?? null }))
    .sort((a, b) => (b.lost?.orders ?? 0) - (a.lost?.orders ?? 0) || b.count - a.count);

  const markets = top(cur.map((s) => s.market), 50).map(([code, count]) => {
    const mine = cur.filter((s) => s.market === code);
    const eligible = mine.filter((s) => s.eligible);
    const rate = ratio(eligible.filter((s) => s.converted).length, eligible.length);
    const low = eligible.length >= VOC_SCENE_MIN && rate !== null && avg !== null && rate <= avg - 0.1 + 1e-9;
    const sceneNames = top(mine.flatMap((s) => sceneOf(s) ?? []), 2).map(([c]) => VOC_SCENES[c]);
    const [c] = top(mine.flatMap((s) => concernOf(s) ?? []), 1);
    const concern = c && c[1] >= 5 ? { code: c[0] as string, name: VOC_CONCERNS[c[0]].name, count: c[1] } : null;
    return {
      code, name: marketLabel(code), count, prev: prev ? prev.filter((s) => s.market === code).length : null, scenes: sceneNames, eligible: eligible.length, rate, low, concern,
      advice: marketAdvice({ count, low, concern: concern?.name ?? null, concernAction: concern ? VOC_CONCERNS[concern.code as VocConcernCode].action : null, scene: sceneNames[0] ?? null }),
    };
  });

  const findings: VocFinding[] = [];
  const push = scenes.filter((s) => s.verdict === "push").sort((a, b) => b.deltaPp! - a.deltaPp!)[0];
  const weak = scenes.filter((s) => s.verdict === "content" || s.verdict === "avoid").sort((a, b) => b.count - a.count)[0];
  if (push)
    findings.push(finding(items, { id: "scene", tag: "机会", tone: "good", title: `「${push.name}」在涨，来问的人也愿意下单`, proof: `${fmt(push.count)} 段，占说出用途的 ${pct(push.share)}，比上一段多 ${push.deltaPp} 个百分点；问完下单 ${pct(push.rate!)}，售前平均 ${pct(avg!)}。`, act: "按这个场景做一版首图和短视频，说法在场景画像里。", to: "m-profile", pick: push.scene, key: `scene:${push.scene}` }));
  else if (weak)
    findings.push(finding(items, { id: "scene", tag: "先补内容", tone: "warn", title: `「${weak.name}」问的人不少，下单偏低`, proof: `${fmt(weak.count)} 段；问完下单 ${pct(weak.rate!)}，售前平均 ${pct(avg!)}。`, act: weak.concerns[0] ? `先把他们最常问的「${weak.concerns[0].name}」讲清楚，再加投放。` : "先看原话找没讲清楚的地方，再加投放。", to: "m-profile", pick: weak.scene, key: `scene:${weak.scene}` }));
  const worst = concerns.find((c) => c.low && (c.lost?.orders ?? 0) > 0);
  if (worst) {
    const amount = moneyText(worst.lost!.amount);
    findings.push(finding(items, { id: "concern", tag: "流失", tone: "bad", title: `问「${worst.name}」的买家，下单明显少`, proof: `${fmt(worst.count)} 段，问完下单 ${pct(worst.rate!)}，售前平均 ${pct(avg!)}；约少成交 ${fmt(worst.lost!.orders)} 单${amount ? `、${amount}` : ""}（估算）。`, act: worst.action, to: "m-presale", pick: null, key: `concern:${worst.concern}` }));
  }
  const pain = pains[0];
  if (pain && pain.total >= VOC_SCENE_MIN) {
    // 场景自己不够 VOC_SCENE_MIN 段时不点名
    const most = pain.cells.filter((c) => c.count >= PAIN_MIN && scenes.some((s) => s.scene === c.scene && s.count >= VOC_SCENE_MIN)).sort((a, b) => b.count - a.count)[0];
    const where = most ? { name: VOC_SCENES[most.scene], count: most.count } : null;
    findings.push(finding(items, { id: "pain", tag: "痛点", tone: "warn", title: `最多人碰到的麻烦是「${pain.name}」`, proof: `${fmt(pain.total)} 段提到${where ? `；用在「${where.name}」的最多，有 ${fmt(where.count)} 段` : ""}。`, act: where ? `在「${where.name}」的内容里先把这件事讲清楚，再讲画质和参数。` : "在商品页前面先把这件事讲清楚，再讲画质和参数。", to: "m-pain", pick: null, key: `pain:${pain.code}` }));
  }
  const rival = facets.rivals.find((r) => r.now >= 5);
  if (rival) {
    const lost = rival.them > rival.us;
    findings.push(finding(items, { id: "rival", tag: "竞品", tone: "warn", title: `买家最常拿「${rival.name}」来比`, proof: `${fmt(rival.now)} 段${rival.prev === null ? "" : `，上一段 ${fmt(rival.prev)} 段`}；觉得我们好的 ${pct(rival.us)}，觉得对方好的 ${pct(rival.them)}${rival.aspects[0] ? `；比得最多的是${rival.aspects[0].name}` : ""}。`, act: lost ? "对方占上风的地方不硬比，交给产品；商品页讲我们赢的几项。" : "把买家认可的几项放到商品页前面讲。", to: "m-rival", pick: null, key: `rival:${rival.id}` }));
  }

  return { page: "market", generatedAt: now.toISOString(), scopeLabel: scopeLabel(scope), period: b.period, segments: b.dedup.length, findings: findings.slice(0, FINDINGS), sceneSegments: total, presale: ins.totals.presale, avg, scenes, pains: { total: facets.cur.length, covered: facets.cur.filter((s) => s.detailed).length, rows: pains.map((r) => ({ ...r, item: items.get(`pain:${r.code}`) ?? null })) }, concerns, markets, rivals: facets.rivals };
}

// ---------- 产品 ----------

const isProductTeam = (e: Engine, s: Pick<Labeled, "categoryId">) => e.team(s.categoryId) === "product";

async function productPage(b: Built, scope: VocScope, range: VocRange, f: VocFilters, now: Date): Promise<VocProductPage> {
  const { e, items, dedup, dedupPrev, cur } = b;
  const [impact, facets, aov] = await Promise.all([e.loadImpact(), facetsOf(b, scope, f), aovOf(scope, range.span)]);
  const presale = cur.filter((s) => s.eligible);
  const avg = ratio(presale.filter((s) => s.converted).length, presale.length);
  const productsIn = (segs: Labeled[]) => top(segs.flatMap((s) => (s.productId ? [s.productId] : [])), 3).map(([id]) => id);

  // 要修的：交给产品团队的类别，设了二级的按二级列，没归进二级的单列一行
  const work: VocWorkRow[] = [];
  const catIds = [...new Set([...dedup, ...(dedupPrev ?? [])].map((s) => s.categoryId))].filter((c) => e.team(c) === "product");
  for (const c of catIds) {
    const subs = e.subs.filter((s) => s.categoryId === c);
    for (const key of subs.length ? [...subs.map((s) => `sub:${s.id}`), `sub:${c}:none`] : [`cat:${c}`]) {
      const def = e.defOf(key);
      if (!def) continue;
      const mine = dedup.filter(def.test);
      if (mine.length < WORK_MIN) continue;
      const row = e.rowOf(def, impact, new Map(), false);
      const before = dedupPrev?.filter(def.test).length ?? null;
      const im = row.impact;
      const rate = row.measure.basis === "rate" && row.measure.value !== null ? `每千单 ${row.measure.value.toFixed(1)} 段${row.measure.base === null ? "" : `，平时 ${row.measure.base.toFixed(1)}`}` : "发货不够，没有算问题率";
      work.push({ key, type: "fix", name: subs.length ? (key.endsWith(":none") ? def.name : `${e.nameOfCat(c)} · ${def.name}`) : def.name, productIds: productsIn(mine), count: mine.length, prev: before, rising: risingNow(mine.length, before), small: mine.length < VOC_SPIKE.minCount, orders: im?.orders ?? null, afterSales: im?.afterSales ?? null, amount: im && im.orders > 0 ? im.afterSalesAmount : null, team: "product", note: rate, item: items.get(key) ?? null });
    }
  }
  // 说清楚、新功能：问了没买的售前会话，按售前平均下单率和平均每单成交额估算
  const byId = new Map(cur.map((s) => [s.id, s]));
  const potential = (ids: string[]): VocMoney | null => {
    const n = ids.filter((id) => byId.get(id)?.eligible && !byId.get(id)!.converted).length;
    return n > 0 && avg !== null && aov !== null ? toCny({ CNY: n * avg * aov }) : null;
  };
  for (const n of facets.needs) {
    if (n.now < WORK_MIN) continue;
    const key = `need:${n.needId}`;
    const cannot = n.verdict === "cannot";
    work.push({ key, type: cannot ? "build" : "tell", name: n.name, productIds: n.productIds.slice(0, 3), count: n.now, prev: b.prev ? n.prev : null, rising: b.prev !== null && n.rising, small: n.small, orders: null, afterSales: null, amount: potential(facets.cur.filter((s) => s.facets?.needs.some((x) => x.id === n.needId)).map((s) => s.id)), team: "product", note: cannot ? "现在做不到" : "买家在问有没有，先确认能不能做到，再写进商品页", item: items.get(key) ?? null });
  }
  const scores = facets.features.flatMap((p) =>
    p.rows.map((r): { total: number; score: VocFeatureScore } => {
      const key = r.featureId ? `feature:${r.featureId}:${p.productId}` : null;
      return { total: r.total, score: { key, featureId: r.featureId, productId: p.productId, name: r.name, productName: e.productName.get(p.productId) ?? "已删除的产品", ask: r.ask, praise: r.praise, complain: r.complain, complainPrev: b.prev ? r.complainPrev : null, verdict: featureVerdict(r, VOC_FEATURE_SMALL), item: key ? (items.get(key) ?? null) : null } };
    }),
  );
  for (const { total, score: s } of scores) {
    if (s.verdict !== "tell" || !s.key) continue;
    work.push({ key: s.key, type: "tell", name: ofName(s.productName, s.name), productIds: [s.productId], count: total, prev: null, rising: false, small: false, orders: null, afterSales: null, amount: potential(facets.cur.filter((x) => x.productId === s.productId && x.facets?.features.some((y) => y.id === s.featureId)).map((x) => x.id)), team: "product", note: `${fmt(s.ask)} 次是来问的，说明书和商品页没讲明白`, item: s.item });
  }
  work.sort((a, b) => Number(a.small) - Number(b.small) || (b.amount?.cny ?? -1) - (a.amount?.cny ?? -1) || b.count - a.count);

  const productText = (ids: string[]) => (ids.length ? ids.map((id) => e.productName.get(id) ?? "已删除的产品").join("、") : "没认出产品");
  const change = (w: VocWorkRow) => (w.prev === null ? "" : `，上一段 ${fmt(w.prev)} 段`);
  const findings: VocFinding[] = [];
  const first = (t: VocWorkRow["type"]) => work.find((w) => w.type === t && !w.small);
  const fix = work.find((w) => w.type === "fix" && !w.small && w.rising) ?? first("fix");
  if (fix) {
    const amount = moneyText(fix.amount);
    findings.push(finding(items, { id: "fix", tag: "要修", tone: "bad", title: `先修「${fix.name}」`, proof: `${fmt(fix.count)} 段${change(fix)}；${fix.note}${fix.orders ? `；涉及 ${fmt(fix.orders)} 单，${fmt(fix.afterSales ?? 0)} 单有售后${amount ? `，售后金额${amount}` : ""}` : ""}。主要在${productText(fix.productIds)}。`, act: "先看它是哪一批货、发货后多久出现，再决定修硬件、改固件还是改说明书。", to: "p-diag", pick: fix.key, key: fix.key }));
  }
  const tell = first("tell");
  if (tell) findings.push(finding(items, { id: "tell", tag: "说清楚", tone: "warn", title: `「${tell.name}」很多人在问`, proof: `${fmt(tell.count)} ${tell.key.startsWith("feature:") ? "次提到" : "段"}${change(tell)}；${tell.note}。`, act: "把答案写进商品页、说明书和问答库，下一段看问的人少没少。", to: "p-work", pick: tell.key, key: tell.key }));
  const make = first("build");
  if (make) {
    const amount = moneyText(make.amount);
    findings.push(finding(items, { id: "build", tag: "新功能", tone: "good", title: `买家想要「${make.name}」`, proof: `${fmt(make.count)} 段${change(make)}，现在做不到${amount ? `；问了没买的按售前平均下单率估算，${amount}` : ""}。`, act: "评估能不能做；定了不做，就把不支持写进商品页，免得买错。", to: "p-need", pick: make.key, key: make.key }));
  }

  return {
    page: "product", generatedAt: now.toISOString(), scopeLabel: scopeLabel(scope), period: b.period, segments: dedup.length, findings, work: work.slice(0, WORK_MAX),
    features: scores.sort((a, b) => b.total - a.total).map((x) => x.score),
    rivals: facets.rivals,
    releases: await releasesOf(scope, b, f),
  };
}

/** 趋势图上带产品的标注：标注那天前 4 周和之后最多 4 周，交给产品团队的问题每千单多少段（发货不够按每周段数） */
async function releasesOf(scope: VocScope, b: Built, f: VocFilters): Promise<VocReleaseEffect[]> {
  const { e, range } = b;
  const yesterday = plusDays(e.today, -1);
  const until = range.to < yesterday ? range.to : yesterday;
  const list = await annotationsIn(scope.merchantId, plusDays(until, -55), until, null, f.market ?? null);
  return list
    .filter((a) => a.productId !== null && (!f.productIds?.length || f.productIds.includes(a.productId)))
    .map((a): VocReleaseEffect => {
      const weeksAfter = Math.min(4, Math.floor(dayCount(a.day, until) / 7));
      const before = { from: plusDays(a.day, -28), to: plusDays(a.day, -1) };
      const after = { from: a.day, to: plusDays(a.day, 7 * weeksAfter - 1) };
      const n = (r: { from: string; to: string }) => e.segs.filter((s) => e.pass(s) && !s.excluded && s.productId === a.productId && isProductTeam(e, s) && s.day >= r.from && s.day <= r.to).length;
      const whole = e.firstDay !== null && e.firstDay <= before.from;
      const [cb, ca] = [n(before), weeksAfter ? n(after) : 0];
      const shipped = e.shippedFor({ productId: a.productId, ...(a.market ? { market: a.market } : {}) });
      const [rb, ra] = [rateOf(cb, before.from, before.to, shipped), weeksAfter ? rateOf(ca, after.from, after.to, shipped) : null];
      const byRate = rb !== null && ra !== null;
      const vb = whole ? (byRate ? rb : cb / 4) : null;
      const va = weeksAfter ? (byRate ? ra : ca / weeksAfter) : null;
      return { id: a.id, day: a.day, label: a.label, productId: a.productId!, productName: e.productName.get(a.productId!) ?? "已删除的产品", weeksAfter, basis: byRate ? "rate" : "count", before: vb === null ? null : round1(vb), after: va === null ? null : round1(va), result: releaseResult(vb, va, weeksAfter, cb) };
    })
    .reverse();
}

/** 发货后第几天来问、哪一批货特别多 */
export async function diagnosisOf(scope: VocScope, range: VocRange, f: VocFilters, key: string, now: Date): Promise<VocDiagnosis> {
  const e = await buildEngine(scope, range, f, now);
  const def = e.defOf(key);
  if (!def) throw notFound("这一项不存在，或不在你的范围里。");
  const impact = await e.loadImpact();
  const shippedAt = (s: Labeled) => {
    const at = s.orderKey ? impact.orders.get(s.orderKey)?.shippedAt : null;
    return at && at.getTime() <= s.startedAt.getTime() ? at : null;
  };
  const spread = (segs: Labeled[]) => {
    const counts = SHIP_DAYS.map(() => 0);
    for (const s of segs) {
      const at = shippedAt(s);
      if (at) counts[shipBucket(daysSince(at, s.startedAt))] += 1;
    }
    return counts;
  };
  const mine = e.periodSegs(def);
  const nowCounts = spread(mine);
  const base = e.hasHistory ? e.counted(e.prior).filter((x) => x.g >= PRIOR_WEEKS - VOC_SPIKE.baseline && def.test(x.s)).map((x) => x.s) : null;
  const baseCounts = base && spread(base);
  const facets = await e.loadFacets();
  const facetsOfSegs = (segs: Labeled[]) => segs.map((s) => facets.get(s.id)?.facets ?? null);
  const shares = shareOf(nowCounts);
  const usual = baseCounts && sum(baseCounts) >= 10 ? shareOf(baseCounts) : null;
  const known = sum(nowCounts);

  // 批次：近 8 个整周各周发出的货。同一单问几次只算一次；发货没满 14 天的批次还会涨，不参加比较
  const yesterday = plusDays(e.today, -1);
  const until = range.to < yesterday ? range.to : yesterday;
  const shipped = e.shippedFor(def.ship);
  const seen = new Set<string>();
  const byDay = new Map<string, number>();
  const cohortLoad = await cohortOrders(e, def.test);
  for (const { key: order, at, asked } of cohortLoad) {
    if (seen.has(order) || daysSince(at, asked) >= COHORT_DAYS || asked < at) continue;
    seen.add(order);
    const day = dayIn(scope.tz, at);
    byDay.set(day, (byDay.get(day) ?? 0) + 1);
  }
  const cohorts = e.spikeWeeks.slice(-8).map((w) => {
    const end = plusDays(w.start, 6);
    const count = sumDays(byDay, w.start, end);
    const n = sumDays(shipped, w.start, end);
    return { week: w.start, label: w.label, shipped: n, count, rate: n >= 20 ? round1((count / n) * 1000) : null, pending: plusDays(end, COHORT_DAYS) > until };
  });
  const days = SHIP_DAYS.map((d, i) => ({ label: d.label, now: nowCounts[i], share: shares[i], usual: usual?.[i] ?? null }));
  return { key, name: def.name, count: mine.length, known, days, cohorts, conditions: conditionRows(facetsOfSegs(mine), base && facetsOfSegs(base)), verdict: diagVerdict(known, days, cohorts) };
}

/** 引擎加载的全部段里这一类、对得上发货时间的：订单、发货时间、来问的时间 */
async function cohortOrders(e: Engine, test: (s: Labeled) => boolean): Promise<Array<{ key: string; at: Date; asked: Date }>> {
  const { loadImpactData } = await import("./impact");
  const segs = e.segs.filter((s) => !s.excluded && s.orderKey && e.pass(s) && test(s));
  const { orders } = await loadImpactData(e.scope.merchantId, segs.map((s) => s.orderKey!), e.idx);
  return segs.flatMap((s) => {
    const at = orders.get(s.orderKey!)?.shippedAt;
    return at ? [{ key: s.orderKey!, at, asked: s.startedAt }] : [];
  });
}

// ---------- 售后 ----------

const AVOID_ACT: Record<VocTeam, string> = {
  product: "把排查步骤写进说明书和问答库，买家照着就能弄好",
  ops: "发货、清关、派送有变化时先通知买家，问答库补上时效",
  market: "活动规则、赠品和退差价写进商品页，活动前更新问答库",
  cs: "补问答，让 AI 一次讲全，不用买家再来追问",
};
/** 自带类别里和团队的常规做法对不上的几类，单独写 */
const AVOID_ACT_BY_NAME: Record<string, string> = {
  退换货与退款: "退换条件、寄回方式和到账时间写进问答库，退款有进展时先告诉买家",
  开票: "怎么开、多久开好写进问答库，开好了主动发给买家",
  订单修改与取消: "哪些能改、什么时候前能改写进商品页和问答库",
};
const RETURN_ACT: Record<VocTeam, string> = {
  product: "先远程排查、发配件或换新，修得好就不用退",
  ops: "先查物流节点，能补发、催派的先办",
  market: "说清楚优惠怎么算，能补差价的补差价",
  cs: "先问清原因，给替代办法再谈退款",
};
/** 按买家说的退换原因先怎么办 */
const REASON_ACT: Record<IssueReturnReason, string> = {
  broken: "先远程排查连接和设置，修得好就不用退",
  damaged: "当场补发配件或换新，照片转给仓库核对",
  mismatch: "问清哪里不一样，能教会的教会用，商品页跟着改",
  late: "先查物流节点，能催派、补发的先办",
  wrong: "帮他换成合适的型号，再谈退款",
  regret: "按店铺规则直接办，不和买家耗",
};
const avoidAct = (name: string, team: VocTeam) => AVOID_ACT_BY_NAME[name] ?? AVOID_ACT[team];
const returnAct = (name: string, team: VocTeam) => (name === "退换货与退款" ? RETURN_ACT.cs : RETURN_ACT[team]);

type SegFact = { ai: boolean; aiDone: boolean; minutes: number | null };
async function segFacts(ids: string[]): Promise<Map<string, SegFact>> {
  const G = schema.segment;
  const out = new Map<string, SegFact>();
  for (let i = 0; i < ids.length; i += 1000) {
    const rows = await db().select({ id: G.id, start: G.startedAt, end: G.endedAt, reason: G.endReason, ai: AI_RECEIVED, done: G.aiResolved }).from(G).where(inArray(G.id, ids.slice(i, i + 1000)));
    // 用时只看点了「结束」的：没人说话自动关掉的那种，时长里大半是等待
    for (const r of rows) out.set(r.id, { ai: Boolean(r.ai), aiDone: r.done, minutes: r.end && r.reason === "resolved" ? Math.round((r.end.getTime() - r.start.getTime()) / 60_000) : null });
  }
  return out;
}
/** 又来问的占到这个比例才写成结论 */
const AVOID_SHARE_MIN = 0.03;
/** 用时的中位数至少要几段 */
const MINUTES_MIN = 5;
const minutesOf = (segs: Labeled[], facts: Map<string, SegFact>) => {
  const xs = segs.flatMap((s) => facts.get(s.id)?.minutes ?? []);
  return xs.length >= MINUTES_MIN ? Math.round(median(xs)!) : null;
};

/** 一次解决要等 7 天才知道：本期最近 7 天还没满时，整段往前挪几周，日期写在页面上 */
export function solveWindow(range: { from: string; to: string }, today: string): { from: string; to: string } {
  const last = plusDays(today, -(REPEAT_DAYS + 1));
  const shift = range.to <= last ? 0 : Math.ceil((dayCount(last, range.to) - 1) / 7);
  return { from: plusDays(range.from, -7 * shift), to: plusDays(range.to, -7 * shift) };
}

async function afterPage(b: Built, scope: VocScope, range: VocRange, f: VocFilters, now: Date): Promise<VocAfterPage> {
  const { e, items, dedup, cur } = b;
  const impact = await e.loadImpact();
  const { again, back } = e.repeats();
  const baseWeeks = VOC_SPIKE.baseline;

  // 买家在哪一步来问：平时 = 前 4 个整周平均每周 × 本期周数
  const now_ = new Map<string, Labeled[]>();
  let unknownStage = 0;
  for (const s of dedup) {
    const st = e.stageOfSeg(s);
    if (!st) unknownStage += 1;
    else now_.set(st, [...(now_.get(st) ?? []), s]);
  }
  const baseSegs = e.hasHistory ? e.counted(e.prior).filter((x) => x.g >= PRIOR_WEEKS - baseWeeks).map((x) => x.s) : null;
  const stages = VOC_STAGES.map((stage) => {
    const mine = now_.get(stage) ?? [];
    const usual = baseSegs ? round1((baseSegs.filter((s) => e.stageOfSeg(s) === stage).length / baseWeeks) * e.weeksN) : null;
    const deltaPct = usual ? Math.round((mine.length / usual - 1) * 100) : null;
    return {
      stage, name: VOC_STAGE_NAME[stage], count: mine.length, usual, deltaPct, hot: mine.length >= VOC_SPIKE.minCount && deltaPct !== null && deltaPct >= 30,
      top: top(mine.map((s) => s.categoryId), 3).map(([categoryId, count]) => ({ categoryId, name: e.nameOfCat(categoryId), count })),
      item: items.get(`stage:${stage}`) ?? null,
    };
  });

  // 一次解决的统计时段、平时（再往前 4 周）
  const win = solveWindow(range, e.today);
  const baseFrom = plusDays(win.from, -7 * baseWeeks);
  const live = e.segs.filter((s) => !s.excluded && e.pass(s));
  const solved = live.filter((s) => s.day >= win.from && s.day <= win.to);
  const solvedBase = e.firstDay !== null && e.firstDay <= baseFrom ? live.filter((s) => s.day >= baseFrom && s.day < win.from) : null;
  const facts = await segFacts([...new Set([...cur, ...solved].map((s) => s.id))]);

  const byCat = new Map<string, Labeled[]>();
  for (const s of cur) byCat.set(s.categoryId, [...(byCat.get(s.categoryId) ?? []), s]);
  const dedupCount = new Map(top(dedup.map((s) => s.categoryId), Infinity));
  const avoid: VocAvoidRow[] = [...byCat]
    .map(([categoryId, segs]): VocAvoidRow => {
      const team = e.team(categoryId);
      const key = `cat:${categoryId}`;
      return { key, categoryId, name: e.nameOfCat(categoryId), count: dedupCount.get(categoryId) ?? 0, total: segs.length, repeat: segs.filter((s) => back.has(s.id)).length, minutes: minutesOf(segs, facts), team, act: avoidAct(e.nameOfCat(categoryId), team), item: items.get(key) ?? null };
    })
    .filter((r) => r.repeat > 0)
    .sort((a, b) => b.repeat - a.repeat || b.count - a.count)
    .slice(0, 8);
  const repeats = cur.filter((s) => back.has(s.id)).length;

  const solveOf = (segs: Labeled[], base: Labeled[] | null) => {
    const n = segs.length;
    const ai = segs.filter((s) => facts.get(s.id)?.ai);
    const once = n ? segs.filter((s) => !again.has(s.id)).length / n : 0;
    const onceBase = base && base.length >= VOC_SPIKE.minCount ? base.filter((s) => !again.has(s.id)).length / base.length : null;
    const small = n < VOC_SPIKE.minCount;
    return { n, ai: ratio(ai.filter((s) => facts.get(s.id)!.aiDone).length, ai.length), aiN: ai.length, handoff: n ? segs.filter((s) => s.handedOff).length / n : 0, once, onceBase, minutes: minutesOf(segs, facts), low: !small && onceBase !== null && once <= onceBase - 0.1 + 1e-9, small };
  };
  const rows: VocSolveRow[] = top(solved.map((s) => s.categoryId), 12)
    .filter(([, n]) => n >= WORK_MIN)
    .map(([categoryId]) => ({ key: `once:${categoryId}`, categoryId, name: e.nameOfCat(categoryId), ...solveOf(solved.filter((s) => s.categoryId === categoryId), solvedBase?.filter((s) => s.categoryId === categoryId) ?? null), item: items.get(`once:${categoryId}`) ?? null }));

  const wantsBack = (s: Labeled) => s.stage !== "presale" && (s.appeal === "refund" || s.appeal === "exchange");
  const wants = dedup.filter(wantsBack);
  const noCase = (s: Labeled) => !impact.afterSales.get(s.orderKey!)?.length;
  const details = await e.loadFacets();
  const facetsOfSeg = (s: Labeled) => details.get(s.id)?.facets ?? null;
  const reasons = reasonRows(
    wants.map((s) => ({ facets: facetsOfSeg(s), matched: Boolean(s.orderKey && impact.orders.has(s.orderKey)), kept: noCase(s) })),
    baseSegs && baseSegs.filter(wantsBack).map(facetsOfSeg),
  );
  const returns: VocReturnRow[] = top(wants.map((s) => s.categoryId), 10).map(([categoryId]) => {
    const mine = wants.filter((s) => s.categoryId === categoryId);
    const matched = mine.filter((s) => s.orderKey && impact.orders.has(s.orderKey));
    return { categoryId, name: e.nameOfCat(categoryId), refund: mine.filter((s) => s.appeal === "refund").length, exchange: mine.filter((s) => s.appeal === "exchange").length, matched: matched.length, kept: matched.filter(noCase).length, act: returnAct(e.nameOfCat(categoryId), e.team(categoryId)) };
  });

  const findings: VocFinding[] = [];
  const hot = stages.filter((s) => s.hot).sort((a, b) => b.count - b.usual! - (a.count - a.usual!))[0];
  if (hot) findings.push(finding(items, { id: "stage", tag: "变多了", tone: "bad", title: `「${hot.name}」来问的比平时多 ${hot.deltaPct}%`, proof: `${fmt(hot.count)} 段，平时同样长的时间约 ${hot.usual} 段；问得最多的是${hot.top.map((t) => `${t.name}（${fmt(t.count)}）`).join("、")}。`, act: `先看「${hot.top[0].name}」的原话，再定是${STAGE_TEAM[hot.stage] === "ops" ? "催物流还是提前通知买家" : "改说明还是补问答"}。`, to: "a-stage", pick: hot.stage, key: `stage:${hot.stage}` }));
  // 占比太低时少来不了多少，不当结论
  if (repeats >= 5 && repeats / cur.length >= AVOID_SHARE_MIN && avoid[0]) findings.push(finding(items, { id: "avoid", tag: "能少来", tone: "warn", title: `${fmt(repeats)} 段是同一个人 7 天内又来问同一类事`, proof: `占 ${fmt(cur.length)} 段的 ${pct(repeats / cur.length)}；最多的是「${avoid[0].name}」，${fmt(avoid[0].repeat)} 段。`, act: `${avoid[0].act}。`, to: "a-avoid", pick: null, key: avoid[0].key }));
  const drop = rows.filter((r) => r.low).sort((a, b) => a.once - a.onceBase! - (b.once - b.onceBase!))[0];
  if (drop) findings.push(finding(items, { id: "solve", tag: "没解决好", tone: "bad", title: `「${drop.name}」一次解决的比例掉了`, proof: `${win.from.slice(5)} 至 ${win.to.slice(5)} 的 ${fmt(drop.n)} 段里 ${pct(drop.once)} 一次解决，平时 ${pct(drop.onceBase!)}。`, act: "看又来问的那几段，把 AI 和客服没讲清楚的地方补进问答库。", to: "a-solve", pick: null, key: drop.key }));

  return { page: "after", generatedAt: now.toISOString(), scopeLabel: scopeLabel(scope), period: b.period, segments: dedup.length, findings, stages, unknownStage, avoid, solve: { ...win, total: solved.length ? solveOf(solved, solvedBase) : null, rows }, returns: { rows: returns, total: wants.length, reasons: { ...reasons, rows: reasons.rows.map((r) => ({ ...r, act: REASON_ACT[r.code] })) } } };
}

// ---------- 入口 ----------

const BUILD = { market: marketPage, product: productPage, after: afterPage } as const;
type PageOf<P extends VocPage> = Extract<VocPageData, { page: P }>;
export const pageOf = async <P extends VocPage>(scope: VocScope, page: P, range: VocRange, f: VocFilters, now = new Date()): Promise<PageOf<P>> => (await BUILD[page](await build(scope, range, f, now), scope, range, f, now)) as unknown as PageOf<P>;

const pageFilters = (q: Partial<VocQuery>): VocFilters => ({ market: q.market, productIds: productsOf(q), categoryId: q.categoryId });

/** API-VOC-040：市场、产品、售后页的一整页；店铺筛选收窄范围（同总览） */
export async function vocPage(ctx: MemberContext, page: string, q: VocQuery, now = new Date()): Promise<VocPageData> {
  const name = VOC_PAGES.find((p) => p === page);
  if (!name) throw notFound();
  const scope = scopeFor(ctx, q.shopId);
  return pageOf(scope, name, resolveRange(scope.tz, q, now), pageFilters(q), now);
}

/** API-VOC-041：产品页「问题是怎么来的」 */
export async function vocDiagnosis(ctx: MemberContext, q: VocQuery & { key: string }, now = new Date()): Promise<VocDiagnosis> {
  const scope = scopeFor(ctx, q.shopId);
  return diagnosisOf(scope, resolveRange(scope.tz, q, now), pageFilters(q), q.key, now);
}

/** API-VOC-042：本周页最上面三张卡。市场、产品看到这周为止的 4 周，售后看这一周 */
export async function vocWeekPages(ctx: MemberContext, q: Partial<VocQuery> & { week?: string }, now = new Date()): Promise<VocWeekPages> {
  const scope = scopeFor(ctx, q.shopId);
  const monday = briefWeek(scope.tz, q.week, now);
  const f = pageFilters(q);
  const to = plusDays(monday, 6);
  // 市场、产品看的是同一段日期，会话和订单只加载一次
  const loaded = new Map<string, Promise<Built>>();
  const cards = await Promise.all(
    VOC_PAGES.map(async (page) => {
      const from = page === "after" ? monday : plusDays(monday, -21);
      const range = datesRange(scope.tz, from, to, now);
      if (!loaded.has(from)) loaded.set(from, build(scope, range, f, now));
      const p = await BUILD[page](await loaded.get(from)!, scope, range, f, now);
      return { page, from, to, finding: p.findings[0] ?? null };
    }),
  );
  return { cards };
}
