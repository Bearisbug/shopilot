// 买家之声这周的变化（FLOW-VOC、REQ-OPS-002）：最后一个完整周的突增、问题结构变了的类别、「其他」占比，和事项的件数与前几件。
// 今日看板用；按商户 + 店铺范围 + 当天缓存 DIGEST_TTL_MS。
import { VOC_SPIKE, VOC_TEAM_LABEL, ofName, type VocSpike } from "@/contracts/voc";
import { lensQs } from "@/contracts/voc-pages";
import type { TodayVoc } from "@/contracts/today";
import { dayIn, plusDays } from "./date-period";
import { structureRows } from "./rates";
import { openItemsByKey, rowKeyOfSpike } from "./issues";
import { itemsSummary } from "./items";
import { currentSpikes, type VocScope } from "./service";

const DIGEST_TTL_MS = 15 * 60_000;

/** 突增的直达链接：有未关闭的事项去跟进里那一件，否则打开售后页里这一格的详情（那一周） */
export function spikeHref(s: Pick<VocSpike, "key">, week: string, items: Map<string, { id: string }>): string {
  const key = rowKeyOfSpike(s.key);
  const item = items.get(key);
  return item ? `/voc?view=follow&item=${item.id}` : `/voc?${lensQs("issue")}&from=${week}&to=${plusDays(week, 6)}&d=${encodeURIComponent(key)}`;
}

export type VocDigest = TodayVoc & { confirmed: VocSpike[]; segmentIds: Map<string, string[]> };

/** 由一次突增计算拼出这周的变化 */
async function build(scope: VocScope, now: Date): Promise<VocDigest> {
  const [c, items, summary] = await Promise.all([currentSpikes(scope, now), openItemsByKey(scope), itemsSummary(scope)]);
  const w = c.weeks.length - 1;
  const week = c.weeks[w];
  const end = plusDays(week.start, 6);
  const products = new Map(c.products.map((p) => [p.id, p.name]));
  const categories = new Map(c.categories.map((x) => [x.id, x.name]));
  const name = (s: VocSpike) => ofName(s.productId === null ? "全部产品" : (products.get(s.productId) ?? "产品"), (s.categoryId && categories.get(s.categoryId)) || "已删除的类别");
  const at = (k: number) => new Map([...c.agg.categories].map(([id, xs]) => [id, xs[k] ?? 0]));
  const structure = structureRows(
    at(w),
    Array.from({ length: VOC_SPIKE.baseline }, (_, i) => at(w - VOC_SPIKE.baseline + i)).filter((_, i) => w - VOC_SPIKE.baseline + i >= 0),
  );
  const other = c.categories.find((x) => x.builtin);
  const otherRow = other && structure.find((r) => r.categoryId === other.id);
  // 确认突增里这一格在判定那周的段（推送给质检加抽用）
  const segmentIds = new Map<string, string[]>();
  for (const s of c.spikes.filter((x) => x.state === "confirm")) {
    const ids = c.segs.filter((x) => !x.excluded && x.day >= week.start && x.day <= end && x.categoryId === s.categoryId && (s.productId === null || x.productId === s.productId)).map((x) => x.id);
    segmentIds.set(s.key, ids);
  }
  return {
    week: { start: week.start, end },
    judgedToday: dayIn(scope.tz, now) === plusDays(week.start, 7),
    spikes: c.spikes.map((s) => ({ key: s.key, name: name(s), team: VOC_TEAM_LABEL[s.team], state: s.state, rate: s.rate, baseRate: s.baseRate, ratio: s.ratio, count: s.count, base: s.base, href: spikeHref(s, week.start, items) })),
    structure: structure.filter((r) => r.changed && r.categoryId !== other?.id && r.baseShare !== null).map((r) => ({ name: categories.get(r.categoryId) ?? "已删除的类别", from: r.baseShare!, to: r.share })),
    other: otherRow ? { share: otherRow.share, baseShare: otherRow.baseShare } : null,
    href: "/voc",
    items: { open: summary.open, unclaimed: summary.unclaimed },
    top: summary.top,
    confirmed: c.spikes.filter((s) => s.state === "confirm"),
    segmentIds,
  };
}

const cache = new Map<string, { at: number; value: Promise<VocDigest>; done?: VocDigest }>();
const keyOf = (scope: VocScope, now: Date) => `${scope.merchantId}|${scope.shopIds ? [...scope.shopIds].sort().join(",") : "*"}|${dayIn(scope.tz, now)}`;

/** 这周的变化；fresh = true 时不用缓存（每周推送用） */
export function vocDigest(scope: VocScope, now = new Date(), fresh = false): Promise<VocDigest> {
  const key = keyOf(scope, now);
  const hit = cache.get(key);
  if (!fresh && hit && now.getTime() - hit.at < DIGEST_TTL_MS) return hit.value;
  const value = build(scope, now);
  const entry: { at: number; value: Promise<VocDigest>; done?: VocDigest } = { at: now.getTime(), value };
  cache.set(key, entry);
  value.then(
    (d) => (entry.done = d),
    () => cache.delete(key),
  );
  for (const [k, v] of cache) if (now.getTime() - v.at >= DIGEST_TTL_MS) cache.delete(k);
  return value;
}
