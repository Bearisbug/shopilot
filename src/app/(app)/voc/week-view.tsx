"use client";

// 本周视图（voc2 方案 §5.1）：一句结论、最该处理的 3 件事、四个关键数，往下是变化最大的、买家想要的、新冒出来的、跟进进度、这页数字有多可靠。
// 数字都来自这一周的周简报事实包（API-VOC-036），和结论引用的是同一份；点任何一个数落到详情抽屉、原话列表或分析视图。
import type { UseQueryResult } from "@tanstack/react-query";
import { ArrowRightIcon, InboxIcon, SparklesIcon } from "lucide-react";
import { useState } from "react";
import { ErrorState, HintIcon, SkeletonFade } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { VOC_SPIKE } from "@/contracts/voc";
import type { VocBrief, VocBriefFacts, VocFactRef } from "@/contracts/voc-ai";
import type { VocMetricKey } from "@/contracts/voc-metrics";
import type { VocMeasure } from "@/contracts/voc-v2";
import { inTz } from "@/lib/format";
import { num } from "../dashboard/dashboard-lib";
import { ClusterDialog } from "./cluster-dialog";
import { ItemCard } from "./item-card";
import { MetricLabel } from "./metric-label";
import { Sparkline, type SparkPoint } from "./sparkline";
import type { VocCtx } from "./voc-ctx";
import { DASH, deltaText, moneyText, pctText, rateText, valueText } from "./voc-fmt";
import { weekRange } from "./voc-lib";
import { VocEmpty, VocPanel } from "./voc-parts";
import { LowTag } from "./voc-tags";
import { WeekBrief } from "./week-brief";
import { WeekMovers } from "./week-movers";
import { WeekQuality } from "./week-quality";

const go = (href: string) => href && window.history.pushState(null, "", href);

export function WeekView({ ctx, brief }: { ctx: VocCtx; brief: UseQueryResult<VocBrief> }) {
  const b = brief.data;
  if (brief.isError && !b)
    return (
      <VocPanel className="max-w-2xl">
        <ErrorState error={brief.error} onRetry={() => brief.refetch()} />
      </VocPanel>
    );
  if (!b)
    return (
      <SkeletonFade>
        <WeekSkeleton />
      </SkeletonFade>
    );
  const f = b.facts;
  if (f.totals.segments.count === 0)
    return (
      <div className="flex flex-col gap-group">
        <VocPanel className="max-w-2xl">
          <VocEmpty icon={InboxIcon} title="这周没有已提取问题的会话" description="换一周看看，或恢复默认筛选。买家来问、AI 提取出问题后，这里才有数字。">
            <Button variant="outline" size="sm" onClick={ctx.params.resetFilter}>
              恢复默认筛选
            </Button>
          </VocEmpty>
        </VocPanel>
        <FollowProgress follow={f.follow} ctx={ctx} />
      </div>
    );
  const refOf = (id: string) => f.refs.find((r) => r.id === id);
  return (
    <div className="flex min-w-0 flex-col gap-group">
      <WeekBrief brief={b} ctx={ctx} />
      <TopItems facts={f} ctx={ctx} />
      <KeyNumbers facts={f} ctx={ctx} />
      <div className="grid min-w-0 grid-cols-1 items-start gap-group xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <WeekMovers movers={f.movers} ctx={ctx} />
        <div className="flex min-w-0 flex-col gap-group">
          <Chances facts={f} refOf={refOf} />
          <Emerging facts={f} ctx={ctx} />
        </div>
      </div>
      <FollowProgress follow={f.follow} ctx={ctx} />
      <WeekQuality quality={f.quality} ctx={ctx} />
    </div>
  );
}

/** W3 最该处理的 3 件事：有几件放几件，不凑 */
function TopItems({ facts, ctx }: { facts: VocBriefFacts; ctx: VocCtx }) {
  return (
    <section aria-labelledby="voc-top-title" className="min-w-0">
      <h2 id="voc-top-title" className="type-section-title mb-3 flex items-center gap-1.5">
        {facts.top.length > 0 ? `最该处理的 ${facts.top.length} 件事` : "最该处理的事"}
        <HintIcon label="排序怎么定的">先看是不是确认突增，再看涉及金额。样本少的不进这里。</HintIcon>
      </h2>
      {facts.top.length === 0 ? (
        <VocPanel className="flex flex-wrap items-center justify-between gap-x-group gap-y-2">
          <p className="max-w-prose text-sm text-pretty text-muted-foreground">
            上周没有需要处理的突增，也没有持续偏高的问题。进这里要是平时的 {VOC_SPIKE.multiple} 倍并且至少 {VOC_SPIKE.minCount} 段，或者连着几周偏高；可比的 {VOC_SPIKE.baseline} 周还没攒够时不判。
          </p>
          <Button variant="outline" size="sm" onClick={() => ctx.params.goExplore({ lens: "issue" })}>
            在分析里看全部问题
          </Button>
        </VocPanel>
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-group lg:grid-cols-3">
          {facts.top.map((t) => (
            <ItemCard key={t.item.id} top={t} ctx={ctx} />
          ))}
        </div>
      )}
    </section>
  );
}

type Cell = { metric: VocMetricKey; measure?: VocMeasure; value: string; note: React.ReactNode; low?: string | null; spark?: { points: SparkPoint[]; format: (v: number) => string } };

/** W4 四个关键数：数字点了去分析·问题（同一周），指标名点开口径 */
function KeyNumbers({ facts, ctx }: { facts: VocBriefFacts; ctx: VocCtx }) {
  const t = facts.totals;
  const weekly = t.weekly ?? [];
  const noBase = "还没有可比的 4 周";
  const spark = (pick: (w: NonNullable<typeof t.weekly>[number]) => number | null, format: (v: number) => string) => (weekly.length > 1 ? { points: weekly.map((w) => ({ label: w.label, value: pick(w) })), format } : undefined);
  const cells: Cell[] = [
    { metric: "segments", measure: t.segments, value: `${num(t.segments.count)} 段`, note: deltaText(t.segments) ?? noBase, spark: spark((w) => w.segments, (v) => `${num(v)} 段`) },
    {
      metric: "rate",
      measure: t.rate,
      value: t.rate.basis === "rate" ? valueText(t.rate) : DASH,
      note: t.rate.basis !== "rate" ? "发货不够，没有算问题率" : t.rate.base === null ? noBase : `平时 ${rateText(t.rate.base)}`,
      low: t.rate.reliability === "low" ? t.rate.note : null,
      spark: spark((w) => w.rate, rateText),
    },
    { metric: "intent", value: `${num(t.refundIntent.count)} 段`, note: `占 ${pctText(t.refundIntent.share)}${t.refundIntent.baseShare === null ? `，${noBase}` : `，平时 ${pctText(t.refundIntent.baseShare)}`}` },
    { metric: "handoff", value: pctText(t.handoff.now), note: t.handoff.base === null ? noBase : `平时 ${pctText(t.handoff.base)}`, spark: spark((w) => w.handoff, pctText) },
  ];
  const explore = () => ctx.params.goExplore({ lens: "issue", range: weekRange(ctx.params.week) });
  return (
    <section aria-label="这周的四个关键数" className="overflow-clip rounded-(--semantic-radius-lg) bg-card shadow-(--aui-shadow-card)">
      <dl className="grid grid-cols-1 gap-px bg-border sm:grid-cols-2 xl:grid-cols-4">
        {cells.map((c) => (
          <div key={c.metric} className="flex items-end justify-between gap-3 bg-card px-4 py-3.5 md:px-5">
            <div className="min-w-0">
              <dt className="text-[13px] leading-5 text-muted-foreground">
                <MetricLabel metric={c.metric} measure={c.measure} />
              </dt>
              <dd className="flex items-baseline gap-2">
                <button type="button" className="focus-ring rounded-sm text-2xl leading-8 font-semibold tracking-tight tabular-nums hover:underline" aria-label={`${c.value}，去分析里按问题看这一周`} onClick={explore}>
                  {c.value}
                </button>
                {c.low && <LowTag why={c.low} />}
              </dd>
              <dd className="type-note tabular-nums">{c.note}</dd>
            </div>
            {c.spark && <Sparkline points={c.spark.points} format={c.spark.format} name={`近 ${c.spark.points.length} 周`} />}
          </div>
        ))}
      </dl>
    </section>
  );
}

function ChanceList({ title, metric, rows, empty }: { title: string; metric: VocMetricKey; rows: Array<{ key: string; name: string; value: string; note: React.ReactNode; tag?: string; ref?: VocFactRef }>; empty: string }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-1.5 text-sm font-semibold">
        <MetricLabel metric={metric}>{title}</MetricLabel>
      </h3>
      {rows.length === 0 ? (
        <p className="type-note">{empty}</p>
      ) : (
        <ul className="flex flex-col">
          {rows.map((r) => (
            <li key={r.key}>
              <button type="button" disabled={!r.ref?.href} className="state-layer focus-ring -mx-2 block w-[calc(100%+1rem)] rounded-md px-2 py-1.5 text-left" onClick={() => r.ref && go(r.ref.href)}>
                <span className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {r.name}
                    {r.tag && (
                      <Badge variant="secondary" className="ms-1.5 align-middle">
                        {r.tag}
                      </Badge>
                    )}
                  </span>
                  <span className="shrink-0 font-medium tabular-nums">{r.value}</span>
                </span>
                <span className="type-note block tabular-nums">{r.note}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** W7 买家想要的、抱怨在涨的、售前卡在哪：一周的量太小，这三项固定按近 4 周算 */
function Chances({ facts: f, refOf }: { facts: VocBriefFacts; refOf: (id: string) => VocFactRef | undefined }) {
  if (f.wants.length + f.complaints.length + f.concerns.length === 0 && f.quality.legacy === 0) return null;
  return (
    <VocPanel aria-labelledby="voc-chances-title">
      <h2 id="voc-chances-title" className="type-section-title">
        买家想要的、抱怨在涨的、售前卡在哪
      </h2>
      <p className="type-note mt-tight mb-3">这三项按近 4 周算，和上一段（再往前 4 周）比。</p>
      <div className="grid grid-cols-1 gap-group md:grid-cols-3">
        <ChanceList
          title="买家想要的"
          metric="need"
          empty="近 4 周没有在涨的需求。"
          rows={f.wants.map((w) => ({ key: w.ref, name: w.name, value: `${num(w.now)} 段`, note: `上一段 ${num(w.prev)} 段`, tag: w.cannot ? "做不到" : undefined, ref: refOf(w.ref) }))}
        />
        <ChanceList
          title="抱怨在涨的"
          metric="feature"
          empty="近 4 周没有抱怨在涨的功能。"
          rows={f.complaints.map((c) => ({ key: c.ref, name: `${c.product} 的${c.name}`, value: `${num(c.now)} 次`, note: `上一段 ${num(c.prev)} 次`, ref: refOf(c.ref) }))}
        />
        <ChanceList
          title="售前卡在哪"
          metric="presaleRate"
          empty="近 4 周没有下单明显偏少的顾虑。"
          rows={f.concerns.map((c) => ({
            key: c.ref,
            name: c.name,
            value: `下单率 ${pctText(c.rate)}`,
            note: `售前平均 ${pctText(c.avg)}${c.lost ? `，少成交约 ${num(c.lost.orders)} 单（${moneyText(c.lost.amount)}，估算）` : ""}`,
            ref: refOf(c.ref),
          }))}
        />
      </div>
      {f.quality.legacy > 0 && <p className="type-note mt-3 tabular-nums">{num(f.quality.legacy)} 段是旧版提取，没算进来。</p>}
    </VocPanel>
  );
}

/** W6 新冒出来的：前 4 周没有、这周冒出来的二级类别和需求，加「其他」里够量的聚类建议；没有时整块不显示 */
function Emerging({ facts: f, ctx }: { facts: VocBriefFacts; ctx: VocCtx }) {
  const [clusters, setClusters] = useState(false);
  if (f.emerging.length === 0) return null;
  const KIND = { sub: "二级类别", need: "买家需求", cluster: "「其他」里的一组" } as const;
  return (
    <VocPanel aria-labelledby="voc-emerging-title">
      <h2 id="voc-emerging-title" className="type-section-title flex items-center gap-1.5">
        <SparklesIcon aria-hidden className="size-4 text-muted-foreground" />
        新冒出来的
      </h2>
      <p className="type-note mt-tight mb-2">前 4 周没有、这周冒出来的。平时是 0，突增规则判不出，单列在这里。</p>
      <ul className="flex flex-col">
        {f.emerging.map((e) => (
          <li key={e.ref}>
            <button type="button" className="state-layer focus-ring -mx-2 flex w-[calc(100%+1rem)] items-baseline justify-between gap-3 rounded-md px-2 py-1.5 text-left text-sm" onClick={() => (e.kind === "cluster" || !e.href ? setClusters(true) : go(e.href))}>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                「{e.name}」<span className="type-note ms-1.5">{KIND[e.kind]}</span>
              </span>
              <span className="shrink-0 font-medium tabular-nums">{num(e.count)} 段</span>
            </button>
          </li>
        ))}
      </ul>
      <ClusterDialog open={clusters} onOpenChange={setClusters} query={ctx.params.weekQuery} canManage={ctx.isAdmin} />
    </VocPanel>
  );
}

/** W8 跟进进度：没有事项时不显示 */
function FollowProgress({ follow, ctx }: { follow: VocBriefFacts["follow"]; ctx: VocCtx }) {
  if (follow.unclaimed + follow.doing + follow.awaitingReview === 0 && follow.recent.length === 0) return null;
  const counts = [
    ["待认领", follow.unclaimed],
    ["处理中", follow.doing],
    ["解决后待回看", follow.awaitingReview],
  ] as const;
  return (
    <VocPanel aria-labelledby="voc-follow-title">
      <div className="flex flex-wrap items-center justify-between gap-x-group gap-y-2">
        <div className="flex flex-wrap items-baseline gap-x-group gap-y-1">
          <h2 id="voc-follow-title" className="type-section-title">
            跟进进度
          </h2>
          <dl className="flex flex-wrap gap-x-group gap-y-1 text-sm">
            {counts.map(([label, n]) => (
              <div key={label} className="flex items-baseline gap-1.5">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-semibold tabular-nums">{num(n)}</dd>
              </div>
            ))}
          </dl>
        </div>
        <Button size="sm" variant="outline" onClick={() => ctx.params.setView("follow")}>
          去跟进
          <ArrowRightIcon aria-hidden />
        </Button>
      </div>
      {follow.recent.length > 0 && (
        <ul aria-label="最近的状态变化" className="mt-3 flex flex-col gap-1 border-t border-line pt-3">
          {follow.recent.map((r) => (
            <li key={`${r.at}${r.title}`} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 text-sm">
              <time dateTime={r.at} className="text-muted-foreground tabular-nums">
                {inTz(r.at, ctx.tz, "MM-dd HH:mm")}
              </time>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="font-medium">{r.title}</span>
                <span className="ms-2 text-(--semantic-color-text-secondary)">{r.text}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </VocPanel>
  );
}

const bar = "animate-none bg-muted motion-safe:animate-pulse";

/** 加载占位：结论一块、三张卡、四个数，和成品同一副骨架 */
function WeekSkeleton() {
  return (
    <div className="flex flex-col gap-group" aria-busy="true" aria-label="这周的买家之声加载中">
      <VocPanel as="div" className="flex flex-col gap-3">
        <Skeleton className={`${bar} h-4 w-20`} />
        <Skeleton className={`${bar} h-7 w-3/4`} />
        <Skeleton className={`${bar} h-4 w-2/3`} />
        <Skeleton className={`${bar} h-4 w-1/2`} />
      </VocPanel>
      <Skeleton className={`${bar} h-6 w-40`} />
      <div className="grid grid-cols-1 gap-group lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <VocPanel key={i} as="div" className="flex flex-col gap-3">
            <Skeleton className={`${bar} h-5 w-1/2`} />
            <Skeleton className={`${bar} h-6 w-3/4`} />
            <Skeleton className={`${bar} h-14 w-full`} />
            <Skeleton className={`${bar} h-12 w-full`} />
            <Skeleton className={`${bar} h-8 w-2/3`} />
          </VocPanel>
        ))}
      </div>
      <Skeleton className={`${bar} h-24 w-full`} />
    </div>
  );
}
