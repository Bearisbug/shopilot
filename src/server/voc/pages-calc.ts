// 市场、产品、售后三页的判断规则（FLOW-VOC、REQ-OPS-002）：场景推不推、功能算哪一档、问题是怎么来的、买家在哪一步来问、
// 7 天内有没有再来问、改动前后有没有用。纯函数，不碰数据库；门槛都在这里。
import { ISSUE_PAINS, ISSUE_RETURN_REASONS, type IssueFacets, type IssueReturnReason } from "@/contracts/issues";
import { VOC_SCENE_CODES, VOC_SCENE_MIN, type VocSceneCode } from "@/contracts/voc-insights";
import type { VocBuyerWord, VocDiagnosis, VocFeatureVerdict, VocPainRow, VocReleaseEffect, VocSceneVerdict, VocStageCode } from "@/contracts/voc-pages";

const DAY = 86_400_000;
const pct = (x: number) => `${Math.round(x * 100)}%`;
export const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// ---------- 市场 ----------

/** 问完下单的比例：低于售前平均的几成算先不推、先补内容；占比至少涨几个百分点才加推 */
export const SCENE_RULE = { avoid: 0.7, content: 0.9, risePp: 1 } as const;

/** 场景推不推：先看样本，再看问完下单，最后看占比涨没涨。没满 7 天的会话不进下单率，够数之前只说照常 */
export function sceneVerdict(s: { count: number; deltaPp: number | null; eligible: number; rate: number | null }, avg: number | null): { verdict: VocSceneVerdict; reason: string } {
  if (s.count < VOC_SCENE_MIN) return { verdict: "small", reason: `不到 ${VOC_SCENE_MIN} 段，先不下结论` };
  if (s.eligible < VOC_SCENE_MIN || s.rate === null || avg === null) return { verdict: "hold", reason: `满 7 天的售前会话不到 ${VOC_SCENE_MIN} 段，下单率还看不准` };
  if (s.rate < avg * SCENE_RULE.avoid) return { verdict: "avoid", reason: `问完下单 ${pct(s.rate)}，比售前平均 ${pct(avg)} 低三成以上` };
  if (s.rate < avg * SCENE_RULE.content) return { verdict: "content", reason: `问完下单 ${pct(s.rate)}，低于售前平均 ${pct(avg)}` };
  if (s.rate >= avg && s.deltaPp !== null && s.deltaPp >= SCENE_RULE.risePp) return { verdict: "push", reason: `占比涨了 ${s.deltaPp} 个百分点，问完下单 ${pct(s.rate)}，不低于售前平均 ${pct(avg)}` };
  return { verdict: "hold", reason: `问完下单 ${pct(s.rate)}，和售前平均 ${pct(avg)} 差不多，占比没有明显上涨` };
}

/** 一个场景的头号痛点至少几段才写出来 */
export const PAIN_MIN = 5;
/** 一个场景列几个痛点、几条买家说法 */
const SCENE_PAINS = 4;
const SCENE_WORDS = 6;
type DetailSeg = { market: string; scene: VocSceneCode | null; facets: IssueFacets | null };

/** 痛点 × 场景：每格是提到这个痛点的段数，同一段提几个就各算一次；没人提到的不列 */
export function painRows(segs: DetailSeg[]): Array<Omit<VocPainRow, "item">> {
  return ISSUE_PAINS.map(({ code, name }) => {
    const mine = segs.filter((s) => s.facets?.pains?.some((p) => p.code === code));
    const cells = VOC_SCENE_CODES.map((scene) => ({ scene, count: mine.filter((s) => s.scene === scene).length })).filter((c) => c.count > 0);
    return { code, name, total: mine.length, cells, other: mine.filter((s) => !s.scene).length };
  })
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total);
}
export const scenePains = (rows: Array<Omit<VocPainRow, "item">>, scene: VocSceneCode) =>
  rows
    .flatMap((r) => r.cells.filter((c) => c.scene === scene).map((c) => ({ code: r.code, name: r.name, count: c.count })))
    .sort((a, b) => b.count - a.count)
    .slice(0, SCENE_PAINS);

/** 买家自己的说法：大小写不同的算同一个，按会话数；中文意思取第一个有的，市场取说得最多的 */
export function buyerWords(segs: DetailSeg[]): VocBuyerWord[] {
  const by = new Map<string, { text: string; zh: string | null; markets: string[] }>();
  for (const s of segs) {
    for (const w of s.facets?.words ?? []) {
      const k = w.text.toLowerCase();
      const g = by.get(k) ?? { text: w.text, zh: null, markets: [] };
      g.zh ??= w.zh;
      g.markets.push(s.market);
      by.set(k, g);
    }
  }
  const most = (xs: string[]) => [...new Set(xs)].sort((a, b) => xs.filter((x) => x === b).length - xs.filter((x) => x === a).length || a.localeCompare(b))[0];
  return [...by.values()]
    .map((g) => ({ text: g.text, zh: g.zh, market: most(g.markets), count: g.markets.length }))
    .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text))
    .slice(0, SCENE_WORDS);
}

/** 一个市场该先做什么 */
export function marketAdvice(m: { count: number; low: boolean; concern: string | null; concernAction: string | null; scene: string | null }): string {
  if (m.count < 10) return "会话太少，先看着";
  if (m.low) return m.concernAction ? `问完下单偏低，先解决「${m.concern}」：${m.concernAction}` : "问完下单偏低，先看这个市场的售前原话，找没放心的地方";
  if (m.scene) return `内容先按「${m.scene}」来做`;
  return "照常";
}

// ---------- 产品 ----------

/** 在涨：不少于 5 段，且比上一段多四成以上 */
export const risingNow = (now: number, prev: number | null) => prev !== null && now >= 5 && now >= prev * 1.4 && now > prev;

/** 一个功能归哪一档：先看样本，再看抱怨、问得多不多、夸得多不多 */
export function featureVerdict(f: { ask: number; praise: number; complain: number }, min: number): VocFeatureVerdict {
  const total = f.ask + f.praise + f.complain;
  if (total < min) return "small";
  if (f.complain >= 4 && f.complain / total >= 0.3) return "fix";
  if (f.ask / total >= 0.65) return "tell";
  if (f.praise / total >= 0.3) return "sell";
  return "watch";
}

/** 发货后第几天来问（0 起）→ 哪一段 */
export const SHIP_DAYS = [
  { label: "0–3 天", max: 3 },
  { label: "4–7 天", max: 7 },
  { label: "8–14 天", max: 14 },
  { label: "15–30 天", max: 30 },
  { label: "30 天以上", max: Infinity },
] as const;
export const daysSince = (from: Date, at: Date) => Math.floor((at.getTime() - from.getTime()) / DAY);
export const shipBucket = (days: number) => SHIP_DAYS.findIndex((b) => days <= b.max);
/** 分布判断至少要几段对得上发货时间的会话 */
export const DIAG_MIN = 10;
/** 一批货数发货后几天内来问的 */
export const COHORT_DAYS = 14;

export function shareOf(counts: number[]): number[] {
  const total = counts.reduce((a, b) => a + b, 0);
  return counts.map((c) => (total ? c / total : 0));
}

/** 问题是怎么来的：某一批货特别高 → 批次；多在到手前后 → 开箱；多在 30 天后 → 用久了；都不明显就直说 */
export function diagVerdict(known: number, days: VocDiagnosis["days"], cohorts: VocDiagnosis["cohorts"]): VocDiagnosis["verdict"] {
  if (known < DIAG_MIN) return { code: "small", title: "样本少，还看不出来", text: `对得上发货时间的只有 ${known} 段，满 ${DIAG_MIN} 段再判断。` };
  const ripe = cohorts.filter((c) => !c.pending && c.rate !== null);
  const mid = median(ripe.map((c) => c.rate!));
  const worst = [...ripe].sort((a, b) => b.rate! - a.rate!)[0];
  if (worst && mid !== null && ripe.length >= 4 && worst.count >= 5 && worst.rate! >= 2 * Math.max(mid, 0.1))
    return { code: "batch", title: "像是某一批货的问题", text: `${worst.week.slice(5)} 那周发出的货，每千单有 ${worst.rate!.toFixed(1)} 段来问，其他几批的中间值是 ${mid.toFixed(1)}。先查这一批的生产和包装记录。` };
  const early = days[0].share + days[1].share;
  const earlyUsual = days[0].usual === null || days[1].usual === null ? null : days[0].usual + days[1].usual;
  if (early >= 0.6 || (early >= 0.4 && earlyUsual !== null && early - earlyUsual >= 0.1))
    return { code: "unbox", title: "多半是一到手就遇到", text: `${pct(early)} 在发货 7 天内来问。先查出厂设置、说明书第一页和安装步骤。` };
  if (days[4].share >= 0.5) return { code: "wear", title: "多半是用了一阵才出现", text: `${pct(days[4].share)} 在发货 30 天后来问。先查耐用性和固件更新后的变化。` };
  return { code: "none", title: "没有明显集中在哪一段", text: "各批货、各个时间都有人问，看原话找共同点。" };
}

/** 出现条件列几样 */
const CONDITIONS = 8;
/** 什么条件下出现：分母是说了任一条件的会话，买家没说的不猜；base 是平时 4 周的同一类，说了条件的不够 DIAG_MIN 段时不比 */
export function conditionRows(now: Array<IssueFacets | null>, base: Array<IssueFacets | null> | null): VocDiagnosis["conditions"] {
  const said = now.filter((f) => f?.conditions?.length);
  const old = base?.filter((f) => f?.conditions?.length) ?? [];
  const has = (xs: Array<IssueFacets | null>, name: string) => xs.filter((f) => f!.conditions!.some((c) => c.name === name)).length;
  const kinds = new Map(said.flatMap((f) => f!.conditions!.map((c) => [c.name, c.kind] as const)));
  return {
    detailed: now.filter((f) => f?.conditions).length,
    known: said.length,
    rows: [...kinds]
      .map(([name, kind]) => ({ kind, name, now: has(said, name), share: has(said, name) / said.length, usual: old.length >= DIAG_MIN ? has(old, name) / old.length : null }))
      .sort((a, b) => b.now - a.now || a.name.localeCompare(b.name))
      .slice(0, CONDITIONS),
  };
}

/** 改动前后：满 2 个整周才判；降到八成以下算有用，升到 1.2 倍以上算更多了 */
export function releaseResult(before: number | null, after: number | null, weeksAfter: number, countBefore: number): VocReleaseEffect["result"] {
  if (weeksAfter < 2) return "wait";
  if (before === null || after === null || countBefore < 10) return "small";
  if (after <= before * 0.8) return "better";
  if (after >= before * 1.2) return "worse";
  return "same";
}

// ---------- 售后 ----------

/** 占比至少要几段说了退换原因 */
export const REASON_MIN = 10;
/** 退换原因：分母是说了原因的会话；now 带上对没对上订单、有没有售后单 */
export function reasonRows(now: Array<{ facets: IssueFacets | null; matched: boolean; kept: boolean }>, base: Array<IssueFacets | null> | null): { detailed: number; known: number; rows: Array<{ code: IssueReturnReason; name: string; count: number; share: number | null; usual: number | null; matched: number; kept: number }> } {
  const said = now.filter((s) => s.facets?.returnReason);
  const old = base?.filter((f) => f?.returnReason) ?? [];
  const rows = ISSUE_RETURN_REASONS.map(({ code, name }) => {
    const mine = said.filter((s) => s.facets!.returnReason!.code === code);
    return {
      code, name, count: mine.length,
      share: said.length >= REASON_MIN ? mine.length / said.length : null,
      usual: old.length >= REASON_MIN ? old.filter((f) => f!.returnReason!.code === code).length / old.length : null,
      matched: mine.filter((s) => s.matched).length,
      kept: mine.filter((s) => s.matched && s.kept).length,
    };
  });
  return { detailed: now.filter((s) => s.facets?.returnReason !== undefined).length, known: said.length, rows: rows.filter((r) => r.count > 0).sort((a, b) => b.count - a.count) };
}

type StageSeg = { stage: "presale" | "insale" | "aftersale" | "unknown"; startedAt: Date; appeal?: string | null };
/** 刚收到：没有签收时间，按发货后 14 天内算 */
export const ARRIVED_DAYS = 14;

/** 买家在哪一步来问：要退换、要修的单列；售中按发没发货分；售后按发货多久分；看不出来为 null */
export function stageOf(s: StageSeg, shippedAt: Date | null): VocStageCode | null {
  if (s.stage === "presale") return "presale";
  if (s.stage === "unknown") return null;
  if (s.appeal === "refund" || s.appeal === "exchange" || s.appeal === "repair") return "return";
  const shipped = shippedAt !== null && shippedAt.getTime() <= s.startedAt.getTime();
  if (s.stage === "insale") return shipped ? "transit" : "waiting";
  return shipped && daysSince(shippedAt, s.startedAt) <= ARRIVED_DAYS ? "arrived" : "using";
}

/** 同一买家几天内再来问同一类算没一次解决 */
export const REPEAT_DAYS = 7;
type RepeatSeg = { id: string; shopId: string; buyerKey?: string; categoryId: string; startedAt: Date };

/**
 * 同一买家（同店）同一类问题的先后：again 是 7 天内又来问过的那段（没一次解决），back 是 7 天内来问过、这是又来的那段（能少来的）
 */
export function repeatsOf(segs: RepeatSeg[]): { again: Set<string>; back: Set<string> } {
  const again = new Set<string>();
  const back = new Set<string>();
  const last = new Map<string, RepeatSeg>();
  for (const s of [...segs].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())) {
    if (!s.buyerKey) continue;
    const k = `${s.shopId}:${s.buyerKey}:${s.categoryId}`;
    const p = last.get(k);
    if (p && s.startedAt.getTime() - p.startedAt.getTime() <= REPEAT_DAYS * DAY) {
      again.add(p.id);
      back.add(s.id);
    }
    last.set(k, s);
  }
  return { again, back };
}
