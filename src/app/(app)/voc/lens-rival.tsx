"use client";

// 分析·竞品（voc2 方案 §5.2，API-VOC-020）：买家说出竞品名、拿来和我们比的会话。和上一段比；
// 「买家觉得谁好」是一条细的三段条，旁边写三个百分比。点竞品名打开详情抽屉，点会话数看原话。
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { VOC_SCENE_MIN } from "@/contracts/voc-insights";
import type { VocCompetitorRow, VocFacets } from "@/contracts/voc-facets";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { DIVERGING } from "./diverging-bar";
import { COL, FacetQuote, LensEmpty, LensSummary, NumButton, ROW_LINK, WidenAction, lensPending, periodWord, rowClick } from "./lens-parts";
import { pct } from "./market-scenes";
import type { VocCtx } from "./voc-ctx";
import { useFacets } from "./voc-data";
import { DASH } from "./voc-fmt";
import { NameButton, TablePanel } from "./voc-parts";
import { LowTag } from "./voc-tags";

const SIDES = [
  { key: "us", label: "我们好", className: DIVERGING.praise },
  { key: "them", label: "对方好", className: DIVERGING.complain },
  { key: "none", label: "没结论", className: DIVERGING.ask },
] as const;

/** 买家倾向：三段合计 100%，段与段之间留 2px 底色缝 */
function LeanBar({ c }: { c: VocCompetitorRow }) {
  return (
    <span aria-hidden="true" className="flex h-1.5 w-full min-w-24 gap-0.5">
      {SIDES.map((s) => (c[s.key] > 0 ? <span key={s.key} className={cn("h-full rounded-[1px] first:rounded-l-full last:rounded-r-full", s.className)} style={{ width: `${c[s.key] * 100}%` }} /> : null))}
    </span>
  );
}

export function LensRival({ ctx }: { ctx: VocCtx }) {
  const { params } = ctx;
  const q = useFacets(params.query);
  const pending = lensPending(q, 4);
  if (pending) return pending;
  const f = q.data as VocFacets;
  if (f.segments > 0 && f.legacy >= f.segments) return <LensEmpty>这段时间的 {num(f.segments)} 段是旧版提取，没有功能、需求和竞品</LensEmpty>;
  if (f.competitors.length === 0) return <LensEmpty action={<WidenAction params={params} />}>这段时间没有买家说出竞品名</LensEmpty>;
  return (
    <>
      <LensSummary>
        <span>
          {periodWord(params)} {num(f.competitorSegments)} 段会话提到了竞品{f.segments > 0 && `（占全部会话 ${pct(f.competitorSegments / f.segments)}）`}，共 {num(f.competitors.length)} 个
        </span>
        {f.legacy > 0 && <span>{num(f.legacy)} 段是旧版提取，没算进来</span>}
      </LensSummary>
      <TablePanel>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>竞品</TableHead>
              <TableHead numeric>提到的会话</TableHead>
              <TableHead numeric className={COL[3]}>上一段</TableHead>
              <TableHead className={COL[5]}>比的方面</TableHead>
              <TableHead className="w-1/4 min-w-36">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  买家觉得谁好
                  {SIDES.map((s) => (
                    <span key={s.key} className="inline-flex items-center gap-1 text-xs">
                      <span aria-hidden className={cn("size-2.5 rounded-sm", s.className)} />
                      {s.label}
                    </span>
                  ))}
                </span>
              </TableHead>
              <TableHead className={COL[4]}>提到最多的类目</TableHead>
              <TableHead className={COL[6]}>一句原话</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {f.competitors.map((c) => {
              const small = c.now < VOC_SCENE_MIN;
              return (
                <TableRow key={c.competitorId} className={ROW_LINK} onClick={rowClick(() => params.openDetail(`rival:${c.competitorId}`))}>
                  <TableCell className="max-w-48 min-w-20 whitespace-normal">
                    <NameButton text={c.name} label={`看竞品「${c.name}」的详情`} onClick={() => params.openDetail(`rival:${c.competitorId}`)} />
                  </TableCell>
                  <TableCell numeric>
                    <NumButton value={c.now} label={`看提到「${c.name}」的 ${num(c.now)} 段原话`} onClick={() => params.openEvidence({ competitorId: c.competitorId })} />
                  </TableCell>
                  <TableCell numeric className={cn("text-muted-foreground", COL[3])}>
                    {num(c.prev)}
                  </TableCell>
                  <TableCell className={cn("max-w-48 whitespace-normal", COL[5])}>{c.aspects.length ? c.aspects.slice(0, 3).join("、") : <span className="text-muted-foreground">{DASH}</span>}</TableCell>
                  <TableCell>
                    <span className="grid gap-1.5">
                      <LeanBar c={c} />
                      <span className={cn("flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums", small && "text-muted-foreground")}>
                        {SIDES.map((s) => (
                          <span key={s.key}>
                            {s.label} {pct(c[s.key])}
                          </span>
                        ))}
                        {small && <LowTag why={`提到它的会话不到 ${VOC_SCENE_MIN} 段，比例只作参考`} />}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className={cn("whitespace-normal", COL[4])}>{c.category ?? <span className="text-muted-foreground">{DASH}</span>}</TableCell>
                  <TableCell className={COL[6]}>
                    <FacetQuote q={c.quote} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <p className="type-note mt-3 max-w-[84ch] px-3 pb-2 text-pretty">同一品牌型号的不同写法算一个。「买家觉得谁好」按买家原话判断，没说倾向的算没结论。来问客服的多是犹豫的和用出问题的买家，提得多不等于拿它比的人多。</p>
      </TablePanel>
    </>
  );
}
