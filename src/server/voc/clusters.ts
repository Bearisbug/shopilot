// 「其他」的聚类建议（FLOW-VOC、REQ-OPS-002）：把本期计入「其他」的会话段按 AI 问题总结的字面相似分组，给管理员挑哪组新建问题类别。
// 不调模型：去掉「买家」开头和虚字后，两句总结的字与相邻两字合起来比 Jaccard，≥ CLUSTER_SIMILAR 算同一组；按段的先后贪心归组，结果确定。
import { productsOf, type VocClusterList, type VocQuery } from "@/contracts/voc";
import type { MemberContext } from "@/server/auth/context";
import { categoriesOf } from "@/server/issues/categories";
import { resolveRange } from "./date-period";
import { counted, loadSegments, vocScope } from "./service";

/** 两句总结算同一组的相似度下限 */
const CLUSTER_SIMILAR = 0.3;
/** 至少几段才给建议 */
const CLUSTER_MIN = 3;
/** 最多给几组、每组几句样例 */
const CLUSTER_MAX = 8;
const SAMPLE_MAX = 3;
/** 建议的类别名不超过问题类别名的上限 */
const NAME_MAX = 20;

/** 总结开头的主语与问句里的虚字：几乎每句都有，留着会把不相干的总结凑到一起 */
const SUBJECT = /^(买家|顾客|客户)/u;
const FILLER = /[问询想要能不可以否吗呢的了是有没什么怎样如何请一下个]/gu;
const norm = (s: string) => s.toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, "").replace(SUBJECT, "").replace(FILLER, "");

/** 比较用的记号：每个字和相邻两字 */
export function tokens(s: string): Set<string> {
  const t = [...norm(s)];
  const out = new Set<string>(t);
  for (let i = 0; i < t.length - 1; i++) out.add(t[i] + t[i + 1]);
  return out;
}

export function similarity(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/** 按输入顺序贪心归组：和某组第一句足够像就进那组，否则自成一组；只留够 CLUSTER_MIN 段的组，段多的在前 */
export function clusterSummaries(items: Array<{ id: string; summary: string }>): Array<{ name: string; count: number; samples: string[]; segmentIds: string[] }> {
  const groups: Array<{ seed: Set<string>; summaries: string[]; ids: string[] }> = [];
  for (const it of items) {
    const g = tokens(it.summary);
    if (!g.size) continue;
    const hit = groups.find((x) => similarity(x.seed, g) >= CLUSTER_SIMILAR);
    if (hit) {
      hit.summaries.push(it.summary);
      hit.ids.push(it.id);
    } else groups.push({ seed: g, summaries: [it.summary], ids: [it.id] });
  }
  return groups
    .filter((g) => g.ids.length >= CLUSTER_MIN)
    .sort((a, b) => b.ids.length - a.ids.length)
    .slice(0, CLUSTER_MAX)
    .map((g) => {
      const tally = new Map<string, number>();
      for (const s of g.summaries) tally.set(s, (tally.get(s) ?? 0) + 1);
      // 建议名：出现最多的那句，一样多取短的
      const [top] = [...tally].sort(([a, x], [b, y]) => y - x || [...a].length - [...b].length || a.localeCompare(b));
      return { name: [...top[0]].slice(0, NAME_MAX).join(""), count: g.ids.length, samples: [...tally.keys()].slice(0, SAMPLE_MAX), segmentIds: g.ids };
    });
}

/** 统计页同一套时段与筛选下，计入「其他」的段的聚类建议 */
export async function vocClusters(ctx: MemberContext, q: VocQuery): Promise<VocClusterList> {
  const scope = vocScope(ctx);
  const range = resolveRange(scope.tz, q);
  const other = (await categoriesOf(scope.merchantId)).find((c) => c.builtin);
  if (!other) return { otherCount: 0, items: [] };
  const { segs } = await loadSegments(scope, range.span);
  const kept = segs
    .filter((s) => s.day >= range.from && s.day <= range.to && counted(s, { productIds: productsOf(q), market: q.market, categoryId: other.id }))
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime() || a.id.localeCompare(b.id));
  return { otherCount: kept.length, items: clusterSummaries(kept.flatMap((s) => (s.summary?.trim() ? [{ id: s.id, summary: s.summary.trim() }] : []))) };
}
