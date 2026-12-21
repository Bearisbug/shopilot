// 新冒出来的（voc2 §5.1 W6、§7.7）：前 4 周为 0、这一周不少于 VOC_EMERGING_MIN 段的二级与买家需求，
// 加上这一周「其他」里不少于 VOC_EMERGING_MIN 段的聚类建议。突增规则要平时有量才判得出，新问题平时是 0，靠这里看见。
import { VOC_SPIKE } from "@/contracts/voc";
import { VOC_EMERGING_MIN } from "@/contracts/voc-v2";
import { clusterSummaries } from "./clusters";
import { plusDays } from "./date-period";
import { buildEngine, weekRange } from "./issues";
import { PRIOR_WEEKS } from "./measure";
import type { VocScope } from "./service";

export type VocEmerging = { kind: "sub" | "need" | "cluster"; id: string; name: string; count: number; href: string };

export async function vocEmerging(scope: VocScope, monday: string, now = new Date()): Promise<VocEmerging[]> {
  const e = await buildEngine(scope, weekRange(scope.tz, monday, now), {}, now);
  const [facets] = await Promise.all([e.loadFacets(), e.loadFacetNames()]);
  const cur = e.counted(e.period).map((x) => x.s);
  const base = e.counted(e.prior).filter((x) => x.g >= PRIOR_WEEKS - VOC_SPIKE.baseline).map((x) => x.s);
  const span = `from=${monday}&to=${plusDays(monday, 6)}`;
  const out: VocEmerging[] = [];
  const tally = <K,>(list: typeof cur, keys: (s: (typeof cur)[number]) => K[]) => {
    const m = new Map<K, number>();
    for (const s of list) for (const k of keys(s)) m.set(k, (m.get(k) ?? 0) + 1);
    return m;
  };
  const subNow = tally(cur, (s) => (s.subcategoryId ? [s.subcategoryId] : []));
  const subBase = tally(base, (s) => (s.subcategoryId ? [s.subcategoryId] : []));
  for (const [id, count] of subNow) {
    const sub = e.subs.find((x) => x.id === id);
    if (!sub || count < VOC_EMERGING_MIN || (subBase.get(id) ?? 0) > 0) continue;
    out.push({ kind: "sub", id, name: sub.name, count, href: `/voc?view=explore&lens=issue&${span}&d=sub:${id}` });
  }
  const needs = (s: (typeof cur)[number]) => [...new Set(facets.get(s.id)?.facets?.needs.map((n) => n.id) ?? [])];
  const needNow = tally(cur, needs);
  const needBase = tally(base, needs);
  for (const [id, count] of needNow) {
    if (count < VOC_EMERGING_MIN || (needBase.get(id) ?? 0) > 0) continue;
    const def = e.defOf(`need:${id}`);
    out.push({ kind: "need", id, name: def?.name ?? "买家想要的功能", count, href: `/voc?view=explore&lens=feature&${span}&d=need:${id}` });
  }
  if (e.other) {
    const others = cur.filter((s) => s.categoryId === e.other && s.summary?.trim()).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime() || a.id.localeCompare(b.id));
    for (const g of clusterSummaries(others.map((s) => ({ id: s.id, summary: s.summary!.trim() })))) {
      if (g.count < VOC_EMERGING_MIN) continue;
      out.push({ kind: "cluster", id: g.segmentIds[0], name: g.name, count: g.count, href: `/voc?view=explore&lens=issue&${span}&d=cat:${e.other}` });
    }
  }
  return out.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
