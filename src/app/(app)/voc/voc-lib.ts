// 买家之声页面（PAGE-VOC、FLOW-VOC、REQ-OPS-002）的共用小件：URL 上的视图、筛选与下钻层，请求地址、名称查找、时段文案。
import { TZDate } from "@date-fns/tz";
import { addDays, addWeeks, format, getDay, parseISO, startOfWeek } from "date-fns";
import { usePathname, useSearchParams } from "next/navigation";
import { ISSUE_APPEAL_CODES, type IssueAppeal } from "@/contracts/issues";
import { VOC_CONCERN_CODES, VOC_SCENE_CODES } from "@/contracts/voc-insights";
import {
  VOC_DEFAULT_WEEKS,
  VOC_HANDOFF_UP_PP,
  VOC_NO_PRODUCT,
  VOC_PRODUCTS_MAX,
  VOC_TEAMS,
  VOC_TEAM_ACTION,
  VOC_WEEK_OPTIONS,
  ofName,
  type VocOverview,
  type VocQuery,
  type VocSpike,
  type VocStage,
  type VocTeam,
  type VocWeek,
} from "@/contracts/voc";
import { VOC_ITEM_STATUS, VOC_LENSES, VOC_VIEWS, type VocLens, type VocView } from "@/contracts/voc-v2";
import { dateText, isYmd, lastWeeks, readRange, todayIn, weekEnd as rangeWeekEnd, weekSpan, type DateRangeYmd } from "./voc-range";

export const VIEW_LABEL: Record<VocView, string> = { week: "本周", explore: "分析", follow: "跟进" };
export const LENS_LABEL: Record<VocLens, string> = { issue: "问题", product: "产品", feature: "功能与需求", presale: "售前与场景", rival: "竞品" };
/** 「分析·问题」的拆法；按产品拆是单独的「产品」看法，不在这里 */
export const ISSUE_DIMS = ["category", "cell", "appeal", "market", "shop"] as const;
export type IssueDim = (typeof ISSUE_DIMS)[number];
export const DIM_LABEL: Record<IssueDim, string> = { category: "按类别", cell: "矩阵", appeal: "按诉求", market: "按市场", shop: "按店铺" };
/** 团队筛选里的叫法（客服组长在筛选里简称客服） */
export const TEAM_FILTER_LABEL: Record<VocTeam, string> = { product: "产品", market: "市场", ops: "运营", cs: "客服" };
export const STAGE_LABEL: Record<VocStage, string> = { presale: "售前", insale: "售中", aftersale: "售后", unknown: "阶段未判断" };
export const NO_PRODUCT_LABEL = "未识别产品";
/** 右侧面板：报告与分享、全部口径 */
export const VOC_PANELS = ["reports", "metrics"] as const;
export type VocPanelKey = (typeof VOC_PANELS)[number];
/** 跟进视图的状态筛选（URL 参数 st）：open 是未关闭，即待认领、处理中、已解决待回看三种 */
export const FOLLOW_STATUS = ["open", ...VOC_ITEM_STATUS] as const;
export type FollowStatus = (typeof FOLLOW_STATUS)[number];

/**
 * 原话列表的范围：在页面筛选之上再限定类别、二级、产品、诉求、需求、功能与态度、竞品、市场、店铺、统计时段里的第几周（0 起）、使用场景、产品类目、售前顾虑。
 * sort 不给时按代表性排
 */
export type Evidence = {
  /** 问题表、详情的行键：给了就按它查（服务端换成筛选），下面的字段只用来写列表标题 */
  key?: string;
  categoryId?: string;
  subcategoryId?: string;
  productId?: string;
  appeal?: IssueAppeal;
  needId?: string;
  featureId?: string;
  attitude?: "ask" | "praise" | "complain";
  competitorId?: string;
  market?: string;
  shopId?: string;
  week?: number;
  scene?: string;
  productCategory?: string;
  concern?: string;
  sort?: "time";
};

const UUID = /^[0-9a-f-]{36}$/i;
const SPIKE_KEY = /^[0-9a-f-]{36}:([0-9a-f-]{36}|\*)$/i;
const DETAIL_KEY = /^(cat|sub|cell|product|feature|need|rival):[0-9a-z:_*-]{1,120}$/i;
const uuidOr = (v: string | null) => (v && UUID.test(v) ? v : undefined);
const productOr = (v: string | null) => (v === VOC_NO_PRODUCT ? v : uuidOr(v));
/** 地址里的产品：逗号分隔，认不出的跳过；只有一个时和原来的单选地址一样 */
const productsOr = (v: string | null): string[] | undefined => {
  const ids = [...new Set((v ?? "").split(",").flatMap((x) => productOr(x) ?? []))].slice(0, VOC_PRODUCTS_MAX);
  return ids.length ? ids : undefined;
};
const marketOr = (v: string | null) => (v && /^[A-Z]{2}$/.test(v) ? v : undefined);
const knownCode = <T extends string>(options: readonly T[], v: string | null): T | undefined => (v && (options as readonly string[]).includes(v) ? (v as T) : undefined);

const ROW_KEY = /^(cat|sub|cell|mcell|product|appeal|market|shop|need|feature):[0-9a-z:_-]{1,120}$/i;
const EV_KEYS = ["ev", "evk", "evc", "evsc", "evp", "eva", "evn", "evf", "evat", "evr", "evm", "evsh", "evw", "evs", "evpc", "evcn", "evo"] as const;
/** 关掉原话列表与单段 */
const EV_CLOSED: Record<string, null> = { ...Object.fromEntries(EV_KEYS.map((k) => [k, null])), seg: null };
/** 关掉全部下钻层：详情抽屉、原话列表、单段 */
const DRILL_CLOSED: Record<string, null> = { d: null, item: null, ...EV_CLOSED };
const PANEL_CLOSED: Record<string, null> = { panel: null, topic: null, report: null, month: null };

/** 地址里的突增键（类别:产品，全部产品写 *）；格式不对时为 null */
export const parseSpike = (v: string | null): string | null => (v && SPIKE_KEY.test(v) ? v : null);

/** 突增键（类别:产品或 *）对应的详情键：整类是 cat:<类别>，一格是 cell:<类别>:<产品> */
export function spikeDetailKey(spikeKey: string): string {
  const [categoryId, productId] = spikeKey.split(":");
  return productId === "*" ? `cat:${categoryId}` : `cell:${categoryId}:${productId}`;
}

/** 事项的键对应的详情键：自动建的事项用突增键，手动加的本身就是详情键；需求、功能、顾虑没有问题详情 */
export function itemDetailKey(itemKey: string): string | null {
  if (SPIKE_KEY.test(itemKey)) return spikeDetailKey(itemKey);
  return /^(cat|sub|cell):/.test(itemKey) ? itemKey : null;
}

/**
 * 一件事点下去看什么：detail 是问题详情的键，evidence 是原话列表的限定；
 * 需求、功能、顾虑这三种机会按近 4 周算，在分析里看（explore）
 */
export function itemTarget(item: { key: string; categoryId: string | null; productId: string | null }): { detail: string | null; evidence: Evidence | null; explore: { lens: VocLens; detail?: string } | null } {
  const [kind, a] = item.key.split(":");
  if (kind === "need") return { detail: null, evidence: null, explore: { lens: "feature", detail: item.key } };
  if (kind === "feature") return { detail: null, evidence: null, explore: { lens: "feature", detail: item.key } };
  if (kind === "concern") return { detail: null, evidence: null, explore: { lens: "presale" } };
  if (kind === "sub") return { detail: item.key, evidence: { key: item.key, categoryId: item.categoryId ?? undefined, subcategoryId: a }, explore: null };
  return { detail: itemDetailKey(item.key), evidence: item.categoryId ? { key: item.key, categoryId: item.categoryId, productId: item.productId ?? undefined } : null, explore: null };
}

export type DetailRef =
  | { kind: "cat"; categoryId: string }
  | { kind: "sub"; subcategoryId: string }
  | { kind: "cell"; categoryId: string; productId: string }
  | { kind: "product"; productId: string }
  | { kind: "feature"; featureId: string; productId: string | null }
  | { kind: "need"; needId: string }
  | { kind: "rival"; competitorId: string };

/** 详情抽屉的键（URL 参数 d）：格式不对时为 null */
export function parseDetail(v: string | null): DetailRef | null {
  if (!v || !DETAIL_KEY.test(v)) return null;
  const [kind, a, b] = v.split(":");
  if (kind === "cat") return { kind, categoryId: a };
  if (kind === "sub") return { kind, subcategoryId: a };
  if (kind === "cell") return b ? { kind, categoryId: a, productId: b } : null;
  if (kind === "product") return { kind, productId: a };
  if (kind === "feature") return { kind, featureId: a, productId: b ?? null };
  if (kind === "need") return { kind, needId: a };
  return { kind: "rival", competitorId: a };
}

/** 一个整周：周一到周日 */
export const weekRange = (monday: string): DateRangeYmd => ({ from: monday, to: format(addDays(parseISO(monday), 6), "yyyy-MM-dd") });
/** 「12-14 那周」 */
export const weekName = (monday: string) => `${monday.slice(5)} 那周`;
/** 最近一个完整周的周一（商户时区） */
export const lastFullWeekStart = (tz: string, now = new Date()) => lastWeeks(tz, 1, 0, now).from;

/** 地址里的 week：必须是周一，且那一周已经过完；否则为 null（按最近一个完整周） */
export function readWeek(v: string | null, tz: string, now = new Date()): string | null {
  if (!v || !isYmd(v) || getDay(parseISO(v)) !== 1) return null;
  return v <= lastFullWeekStart(tz, now) ? v : null;
}

/**
 * 旧地址换成新地址（页签改成了三个视图）；不是旧地址时返回 null。
 * tab=product → 分析·产品，market → 分析·售前与场景，aftersale → 分析·问题，topics → 跟进；topic、report 打开「报告与分享」面板；
 * 带 spike 的先落到跟进并留着 spike，由页面按事项清单换成 item，找不到事项时用 spikeFallback
 */
export function legacyParams(p: URLSearchParams): URLSearchParams | null {
  const tab = p.get("tab");
  const spike = parseSpike(p.get("spike"));
  const report = p.has("topic") || p.has("report") || p.has("month");
  if (tab === null && !p.has("spike") && !(report && !p.has("panel"))) return null;
  const next = new URLSearchParams(p);
  next.delete("tab");
  if (tab === "product" || tab === "market" || tab === "aftersale") {
    next.set("view", "explore");
    next.set("lens", tab === "product" ? "product" : tab === "market" ? "presale" : "issue");
  } else if (tab === "topics") next.set("view", "follow");
  if (report) next.set("panel", "reports");
  if (p.has("spike")) {
    if (spike) next.set("view", "follow");
    else next.delete("spike");
  }
  return next;
}

/** 旧地址里的突增没有对应事项时：落到分析·问题并打开那一格的详情 */
export function spikeFallback(p: URLSearchParams, spikeKey: string): URLSearchParams {
  const next = new URLSearchParams(p);
  next.delete("spike");
  next.set("view", "explore");
  next.set("lens", "issue");
  next.set("d", spikeDetailKey(spikeKey));
  return next;
}

/** 在当前地址上改几个参数：null 是删掉 */
export function patchParams(base: URLSearchParams, patch: Record<string, string | null | undefined>): URLSearchParams {
  const next = new URLSearchParams(base.toString());
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (v === null) next.delete(k);
    else next.set(k, v);
  }
  return next;
}

/** 打开原话列表要写进地址的参数（先清掉上一次的限定） */
export const evidencePatch = (e: Evidence): Record<string, string | null> => ({
  ...EV_CLOSED,
  ev: "1",
  evk: e.key ?? null,
  evc: e.categoryId ?? null,
  evsc: e.subcategoryId ?? null,
  evp: e.productId ?? null,
  eva: e.appeal ?? null,
  evn: e.needId ?? null,
  evf: e.featureId ?? null,
  evat: e.attitude ?? null,
  evr: e.competitorId ?? null,
  evm: e.market ?? null,
  evsh: e.shopId ?? null,
  evw: e.week === undefined ? null : String(e.week),
  evs: e.scene ?? null,
  evpc: e.productCategory ?? null,
  evcn: e.concern ?? null,
  evo: e.sort ?? null,
});

/**
 * 下钻链接（详情抽屉、原话列表）要带着数字来源的时段走：本周视图写明 week，分析视图写明 weeks 或起止日。
 * 这样复制出去的地址不随「最近一个完整周」「默认近 4 周」变化，抽屉里的数字等于点的那个数字
 */
export function drillPatch(view: VocView, period: { week: string; query: VocQuery }): Record<string, string | null> {
  if (view !== "explore") return { week: period.week };
  return period.query.from && period.query.to ? { from: period.query.from, to: period.query.to } : { weeks: String(period.query.weeks) };
}

/** 用原生 history 改地址：useSearchParams 当场跟着变，不向服务端要页面 */
function useUrl() {
  const params = useSearchParams();
  const pathname = usePathname();
  const write = (next: URLSearchParams, mode: "push" | "replace") => {
    const qs = next.toString();
    window.history[`${mode}State`](null, "", qs ? `${pathname}?${qs}` : pathname);
  };
  return { params, write, go: (patch: Record<string, string | null | undefined>, mode: "push" | "replace") => write(patchParams(params, patch), mode) };
}

/** 改筛选：weeks 和 range 二选一，选了哪个就清掉另一个；weeks 为 null 是清掉所选时间、回到默认 */
export type FilterPatch = { weeks?: number | null; range?: DateRangeYmd; product?: string[] | null; market?: string | null; shopId?: string | null; category?: string | null; team?: VocTeam | null };

/**
 * 视图、筛选、下钻层都写进 URL（INT-020），地址是唯一状态来源：复制给同事打开是同一屏，刷新、后退按历史记录还原。
 * 换视图、换看法、开抽屉进历史（push），后退先关最上面一层；改筛选、关抽屉回原地址（replace）。
 * 时间：「本周」视图固定看一个整周（week，那周周一，缺省最近一个完整周）；「分析」五种看法默认都是近 4 周，手选的近几周或起止日在视图之间不丢。
 * 下钻层自下而上三层：详情抽屉（d 或 item）、原话列表（ev=1 加限定）、单段（seg）
 */
export function useVocParams(tz: string) {
  const { params, write, go } = useUrl();
  const f = params;
  const view = knownCode(VOC_VIEWS, f.get("view")) ?? "week";
  const lens = knownCode(VOC_LENSES, f.get("lens")) ?? "issue";
  const dim = knownCode(ISSUE_DIMS, f.get("dim")) ?? "category";
  const rawWeeks = Number(f.get("weeks"));
  const dates = readRange(f.get("from"), f.get("to"), todayIn(tz));
  const weeksOk = f.has("weeks") && (VOC_WEEK_OPTIONS as readonly number[]).includes(rawWeeks);
  const filters = {
    productIds: productsOr(f.get("product")),
    market: marketOr(f.get("market")),
    shopId: uuidOr(f.get("shopId")),
    categoryId: uuidOr(f.get("category")),
    team: knownCode(VOC_TEAMS, f.get("team")),
  };
  /** 分析视图的时段与筛选 */
  const query: VocQuery = { weeks: weeksOk ? rawWeeks : VOC_DEFAULT_WEEKS, ...filters, ...(dates.range ?? {}) };
  const week = readWeek(f.get("week"), tz) ?? lastFullWeekStart(tz);
  /** 本周、跟进视图的时段：一个整周 */
  const weekQuery: VocQuery = { weeks: 1, ...filters, ...weekRange(week) };
  /** 当前视图下数字用的时段（下钻层跟着它） */
  const period = view === "explore" ? query : weekQuery;
  const weekCount = view === "explore" ? (dates.range ? weekSpan(dates.range) : query.weeks) : 1;
  const evw = Number(f.get("evw"));
  const evidence: Evidence | null =
    f.get("ev") === "1"
      ? {
          key: f.get("evk") && ROW_KEY.test(f.get("evk")!) ? f.get("evk")! : undefined,
          categoryId: uuidOr(f.get("evc")),
          subcategoryId: f.get("evsc") === "none" ? "none" : uuidOr(f.get("evsc")),
          productId: productOr(f.get("evp")),
          appeal: knownCode(ISSUE_APPEAL_CODES, f.get("eva")),
          needId: uuidOr(f.get("evn")),
          featureId: uuidOr(f.get("evf")),
          attitude: knownCode(["ask", "praise", "complain"] as const, f.get("evat")),
          competitorId: uuidOr(f.get("evr")),
          market: marketOr(f.get("evm")),
          shopId: uuidOr(f.get("evsh")),
          week: Number.isInteger(evw) && evw >= 0 && evw < weekCount && f.get("evw") !== null ? evw : undefined,
          scene: knownCode(VOC_SCENE_CODES, f.get("evs")),
          productCategory: f.get("evpc")?.trim(),
          concern: knownCode(VOC_CONCERN_CODES, f.get("evcn")),
          sort: f.get("evo") === "time" ? "time" : undefined,
        }
      : null;
  const drill = drillPatch(view, { week, query });
  /** 改筛选一律顺带关掉下钻层：抽屉里的键和周序号只对原来的筛选有效 */
  const filter = (patch: Record<string, string | null | undefined>) => write(patchParams(params, { ...DRILL_CLOSED, ...patch }), "replace");
  return {
    view,
    lens,
    dim,
    query,
    week,
    weekQuery,
    period,
    filters,
    /** 地址里的起止日用不了的原因；为空表示没问题或没选起止日 */
    rangeError: dates.error,
    /** 手选了时间（近几周或起止日） */
    timeChosen: (weeksOk && !dates.range) || Boolean(dates.range) || Boolean(dates.error),
    detail: f.get("d") && parseDetail(f.get("d")) ? (f.get("d") as string) : null,
    item: uuidOr(f.get("item")) ?? null,
    evidence,
    segment: evidence ? (uuidOr(f.get("seg")) ?? null) : null,
    ask: uuidOr(f.get("ask")) ?? null,
    panel: knownCode(VOC_PANELS, f.get("panel")) ?? null,
    topic: uuidOr(f.get("topic")) ?? null,
    spike: parseSpike(f.get("spike")),
    /** 跟进视图的筛选：状态（缺省看未关闭的）、负责人（me 是我，none 是没人认领，其余是成员 id） */
    followStatus: knownCode(FOLLOW_STATUS, f.get("st")) ?? "open",
    followWho: f.get("who") === "me" || f.get("who") === "none" ? (f.get("who") as "me" | "none") : (uuidOr(f.get("who")) ?? null),
    setFollow: (patch: { status?: FollowStatus; who?: string | null }) => go({ st: patch.status === undefined ? undefined : patch.status === "open" ? null : patch.status, who: patch.who }, "replace"),
    setView: (v: VocView) => go({ ...DRILL_CLOSED, view: v === "week" ? null : v }, "push"),
    setLens: (l: VocLens) => go({ ...DRILL_CLOSED, lens: l === "issue" ? null : l }, "push"),
    setDim: (d: IssueDim) => go({ ...DRILL_CLOSED, dim: d === "category" ? null : d }, "replace"),
    /** 手选的近几周照写进 URL（含默认的 4 周），清掉所选时间时 weeks、from、to 都不留 */
    setFilter: (patch: FilterPatch) =>
      filter({
        ...(patch.weeks !== undefined ? { weeks: patch.weeks === null ? null : String(patch.weeks), from: null, to: null } : {}),
        ...(patch.range ? { weeks: null, from: patch.range.from, to: patch.range.to } : {}),
        product: patch.product === undefined ? undefined : patch.product?.length ? patch.product.join(",") : null,
        market: patch.market,
        // 换了市场，原来选的店可能不在这个市场里
        shopId: patch.shopId !== undefined ? patch.shopId : patch.market !== undefined ? null : undefined,
        category: patch.category,
        team: patch.team,
      }),
    resetFilter: () => filter({ weeks: null, from: null, to: null, week: null, product: null, market: null, shopId: null, category: null, team: null }),
    setWeek: (monday: string | null) => filter({ week: monday }),
    /** 跳到分析的某种看法：写明时段（近几周或起止日），可同时打开详情。本周视图里按近 4 周算的几块、四个关键数用 */
    goExplore: (to: { lens: VocLens; dim?: IssueDim; weeks?: number; range?: DateRangeYmd; detail?: string }) =>
      go(
        {
          ...DRILL_CLOSED,
          view: "explore",
          lens: to.lens === "issue" ? null : to.lens,
          dim: to.dim && to.dim !== "category" ? to.dim : null,
          ...(to.range ? { weeks: null, from: to.range.from, to: to.range.to } : to.weeks ? { weeks: String(to.weeks), from: null, to: null } : {}),
          d: to.detail ?? null,
        },
        "push",
      ),
    openDetail: (key: string) => go({ ...DRILL_CLOSED, ...drill, d: key }, "push"),
    /** 打开一件事的详情，留在当前视图；itemWeek 给了，数字按那一周算（这件事最近达到的那周）；follow 为真时同时换到跟进视图 */
    openItem: (id: string, itemWeek?: string, follow?: boolean) => go({ ...DRILL_CLOSED, ...(view === "explore" && !follow ? {} : { week }), ...(follow ? { view: "follow" } : {}), item: id, ...(itemWeek ? { week: itemWeek } : {}) }, "push"),
    closeDetail: () => go(DRILL_CLOSED, "replace"),
    /** 打开原话列表；at 给了时把时段换成那一周（事项详情里按事项那一周看） */
    openEvidence: (e: Evidence, at?: { week: string }) => go({ ...drill, ...(at ? { week: at.week } : {}), ...evidencePatch(e) }, "push"),
    closeEvidence: () => go(EV_CLOSED, "replace"),
    /** 原话列表换排序：不给是按代表性，time 是按时间从新到旧 */
    sortEvidence: (sort?: "time") => go({ evo: sort ?? null, seg: null }, "replace"),
    openSegment: (id: string) => go({ seg: id }, "push"),
    /** 从一句引用的原话直接看那一段：同时打开它所在的原话列表，Esc 先回列表 */
    openSegmentIn: (e: Evidence, id: string) => go({ ...drill, ...evidencePatch(e), seg: id }, "push"),
    closeSegment: () => go({ seg: null }, "replace"),
    openAsk: (id: string) => go({ ask: id }, "push"),
    closeAsk: () => go({ ask: null }, "replace"),
    openPanel: (panel: VocPanelKey, extra?: { topic?: string; report?: string; month?: string }) => go({ ...PANEL_CLOSED, panel, ...extra }, "push"),
    closePanel: () => go(PANEL_CLOSED, "replace"),
    /** 报告面板里从某一份回到清单 */
    showPanelList: () => go({ topic: null, report: null, month: null }, "replace"),
    /** 从报告面板去别处：关掉面板和下钻层，换到某个视图，可带看法和周（看某一周的周简报用） */
    leavePanel: (to: { view: VocView; lens?: VocLens; week?: string }) => go({ ...DRILL_CLOSED, ...PANEL_CLOSED, view: to.view === "week" ? null : to.view, lens: to.lens && to.lens !== "issue" ? to.lens : null, week: to.week }, "push"),
    setTopic: (id: string) => go({ panel: "reports", topic: id }, "push"),
    /** 旧地址跳转用：整个查询串换掉 */
    replaceAll: (next: URLSearchParams) => write(next, "replace"),
    raw: params,
  };
}

export type VocParams = ReturnType<typeof useVocParams>;

/** 概览的查询串：时段总是带上周数，选了起止日再带 from、to（接口以起止日为准）；产品、市场、店铺、类别、团队有才带；要场景与售前洞察时带 insights=1 */
export function overviewQs(q: VocQuery, insights = false): string {
  const s = new URLSearchParams({ weeks: String(q.weeks) });
  if (q.from && q.to) {
    s.set("from", q.from);
    s.set("to", q.to);
  }
  if (q.productId) s.set("productId", q.productId);
  else if (q.productIds?.length) s.set("productIds", q.productIds.join(","));
  if (q.market) s.set("market", q.market);
  if (q.shopId) s.set("shopId", q.shopId);
  if (q.categoryId) s.set("categoryId", q.categoryId);
  if (q.team) s.set("team", q.team);
  if (insights) s.set("insights", "1");
  return s.toString();
}

/** 原话列表的查询串：抽屉限定的产品、市场、店铺、类别优先于页面筛选；其余限定原样转给接口 */
export function segmentsQs(q: VocQuery, e: Evidence): string {
  const s = new URLSearchParams(overviewQs({ ...q, productId: e.productId ?? q.productId, market: e.market ?? q.market, shopId: e.shopId ?? q.shopId, categoryId: e.categoryId ?? q.categoryId }));
  if (e.key) s.set("key", e.key);
  if (e.subcategoryId) s.set("subcategoryId", e.subcategoryId);
  if (e.appeal) s.set("appeal", e.appeal);
  if (e.needId) s.set("needId", e.needId);
  if (e.featureId) s.set("featureId", e.featureId);
  if (e.attitude) s.set("attitude", e.attitude);
  if (e.competitorId) s.set("competitorId", e.competitorId);
  if (e.week !== undefined) s.set("week", String(e.week));
  if (e.scene) s.set("scene", e.scene);
  if (e.productCategory !== undefined) s.set("productCategory", e.productCategory);
  if (e.concern) s.set("concern", e.concern);
  if (e.sort) s.set("sort", e.sort);
  return s.toString();
}

/** 正好选了一个认得出的产品时是它的 id：只能按单个产品做的事（加事项、标注、专题）用它预填 */
export const onlyProduct = (ids: string[] | undefined): string | undefined => (ids?.length === 1 && ids[0] !== VOC_NO_PRODUCT ? ids[0] : undefined);
/** 所选产品的叫法：两个以内写全名，多了写「前两个等 N 个产品」 */
export const productsText = (ids: string[] | undefined, names: VocNames): string | undefined =>
  !ids?.length ? undefined : ids.length <= 2 ? ids.map((id) => names.product(id)).join("、") : `${ids.slice(0, 2).map((id) => names.product(id)).join("、")} 等 ${ids.length} 个产品`;

export type VocNames = { category: (id: string) => string; product: (id: string | null) => string; market: (code: string) => string };

/** 名称查找：类别、产品已被删除时给一句说明，不显示编号 */
export function namesOf(d: VocOverview): VocNames {
  const categories = new Map(d.filters.categories.map((c) => [c.id, c.name]));
  const products = new Map(d.filters.products.map((p) => [p.id, p.name]));
  const markets = new Map(d.filters.markets.map((m) => [m.code, m.label]));
  return {
    category: (id) => categories.get(id) ?? "已删除的类别",
    product: (id) => (id === null || id === VOC_NO_PRODUCT ? NO_PRODUCT_LABEL : (products.get(id) ?? "已删除的产品")),
    market: (code) => markets.get(code) ?? code,
  };
}

/** 这一周在统计范围里的最后一天：接口给了 end 用 end，否则周一加 6 天 */
export const weekEnd = (w: VocWeek) => rangeWeekEnd(w);

/** 第一周的首日到最后一周的末日（残周按实际日期）；同一年时结束日省掉年份，同一天只写一个日期 */
export function periodLabel(weeks: VocWeek[]): string {
  if (!weeks.length) return "";
  return dateText({ from: weeks[0].start, to: weekEnd(weeks[weeks.length - 1]) });
}

/** 段数最多的几类问题，按段数从多到少 */
export function topCategories(byCategory: Record<string, number>, n = 3): Array<[string, number]> {
  return Object.entries(byCategory)
    .filter(([, c]) => c > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n);
}

/** 商户时区里本周周一往前 back 周的各个周一，新的在前（跟踪专题的起始周） */
export function recentMondays(tz: string, back: number, now = new Date()): string[] {
  const local = new TZDate(now.getTime(), tz);
  const monday = startOfWeek(new TZDate(local.getFullYear(), local.getMonth(), local.getDate(), 0, 0, 0, tz), { weekStartsOn: 1 });
  return Array.from({ length: back + 1 }, (_, i) => format(addWeeks(monday, -i), "yyyy-MM-dd"));
}

export { ofName };

/** 突增、格子的名称：「产品 的 类别」，全部产品那条写「全部产品 的 类别」 */
export const cellName = (names: VocNames, categoryId: string, productId: string | null) => ofName(productId === null ? "全部产品" : names.product(productId), names.category(categoryId));

/** ‰ 与倍数保留一位小数 */
export const fmtRate = (n: number) => n.toFixed(1);

/** 比例（0–1）写成百分数 */
export const pct = (n: number) => `${Math.round(n * 100)}%`;

/** 缺发货时间的占比：不到 1% 写「不到 1%」，避免有缺口却显示 0% */
export const approxShare = (approx: number, shipped: number) => (approx / shipped < 0.01 ? "不到 1%" : pct(approx / shipped));

/** 转人工比例比前几周高出 VOC_HANDOFF_UP_PP 个百分点以上：AI 答不上来 */
// 百分点先按 0.0001 取整再比，免得 0.35 − 0.25 这类浮点误差（9.999…）落在门槛下面
export const handoffUp = (h: VocSpike["handoff"]) => Boolean(h && h.base !== null && Math.round((h.now - h.base) * 1e6) / 1e4 >= VOC_HANDOFF_UP_PP);

/**
 * 详情抽屉的「先确认 / 动作」（voc2 方案 §8）：按突增状态、是否整列偏高、交给哪个团队、转人工是否升，写拿到这件事的人第一步做什么。
 * 只说照现行规则会发生的事：观察中不推送、不交质检加抽；确认的交给负责团队并附专题分析
 */
export function actionText(o: { state: "confirm" | "observe"; column: boolean; product: boolean; team: VocTeam | null; handoffUp: boolean }): { check: string; act: string } {
  const check = o.column ? "是不是活动、物流商或平台规则变了" : o.product ? "同类目其他型号有没有一起升；读 3 条代表性原话" : "是哪几个产品、店铺在升；读 3 条代表性原话";
  if (o.state === "observe") return { check: o.column ? check : "样本量够不够；读几段代表性原话", act: "观察中：不推送、不交质检加抽，下周再达到就转为「确认」" };
  const hand = o.team ? `${VOC_TEAM_ACTION[o.team]}，附一份专题分析` : "出一份专题分析，交给负责的团队";
  const extra = (o.column ? "；组长核对问答库里的相关规则，必要时更新问答" : "") + (o.handoffUp ? "；转人工也升了，组长从原话里挑消息提交会话学习，让 AI 学会怎么答" : "");
  return { check, act: hand + extra };
}
