"use client";

// 本周视图：一句结论、三个团队各先做哪一件、这周哪里突增、跟进到哪了，往下是四个关键数、变化最大的、新冒出来的、这页数字有多可靠。
// 三张卡来自市场、产品、售后页的第一条结论（API-VOC-042），其余数字来自这一周的周简报事实包（API-VOC-036），和结论引用的是同一份。
import type { UseQueryResult } from "@tanstack/react-query";
import { ArrowRightIcon, InboxIcon } from "lucide-react";
import { useState } from "react";
import { ErrorState, HintIcon, SkeletonFade } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { VOC_SPIKE } from "@/contracts/voc";
import type { VocBrief, VocBriefFacts } from "@/contracts/voc-ai";
import type { VocMetricKey } from "@/contracts/voc-metrics";
import { VOC_BLOCKS, VOC_PAGES, VOC_PAGE_LABEL, VOC_PAGE_TITLE, type VocBlock } from "@/contracts/voc-pages";
import { VOC_TOP_ITEMS, type VocMeasure } from "@/contracts/voc-v2";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { ClusterDialog } from "./cluster-dialog";
import { ClaimButton } from "./item-actions";
import { MetricLabel } from "./metric-label";
import { FindingCard } from "./page-parts";
import { Sparkline, type SparkPoint } from "./sparkline";
import type { VocCtx } from "./voc-ctx";
import { useWeekPages } from "./voc-data";
import { TOUCH, DASH, baseText, deltaText, pctText, rateText, ratioText, teamText, valueText } from "./voc-fmt";
import { weekRange } from "./voc-lib";
import { PanelSkeleton, VocEmpty, VocPanel } from "./voc-parts";
import { ExtraTag, LowTag, StateTag, StatusTag } from "./voc-tags";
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
  return (
    <div className="flex min-w-0 flex-col gap-group">
      <WeekBrief brief={b} ctx={ctx} />
      <PageCards ctx={ctx} />
      <div className="grid min-w-0 grid-cols-1 items-start gap-group lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <TopItems facts={f} ctx={ctx} />
        <FollowProgress follow={f.follow} ctx={ctx} />
      </div>
      <KeyNumbers facts={f} ctx={ctx} />
      <div className="grid min-w-0 grid-cols-1 items-start gap-group xl:grid-cols-2">
        <WeekMovers movers={f.movers} ctx={ctx} />
        <Emerging facts={f} ctx={ctx} />
      </div>
      <WeekQuality quality={f.quality} ctx={ctx} />
    </div>
  );
}

/** 三个团队各先做哪一件：各页的第一条结论（API-VOC-042） */
function PageCards({ ctx }: { ctx: VocCtx }) {
  const { params } = ctx;
  const q = useWeekPages(params.week, params.weekQuery);
  return (
    <section aria-labelledby="voc-first-title" className="mt-2 min-w-0">
      <h2 id="voc-first-title" className="type-section-title">
        三个团队各先做这一件
      </h2>
      <p className="type-note mt-tight mb-3">市场、产品看近 4 周，售后看这一周。每页还有别的结论和依据。</p>
      {q.isError && !q.data ? (
        <VocPanel>
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        </VocPanel>
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-group lg:grid-cols-3">
          {!q.data
            ? VOC_PAGES.map((p) => <PanelSkeleton key={p} rows={2} />)
            : q.data.cards.map((c) => {
                const range = { from: c.from, to: c.to };
                const f = c.finding;
                const go = () => params.goTo({ at: (f?.to ?? VOC_BLOCKS[c.page][0]) as VocBlock, pick: f?.pick ?? undefined, range });
                return f ? (
                  <FindingCard key={c.page} f={f} label={VOC_PAGE_TITLE[c.page]} go={go} goLabel={`去${VOC_PAGE_LABEL[c.page]}页看`} ctx={ctx} />
                ) : (
                  <VocPanel key={c.page} className="flex flex-col items-start gap-3">
                    <p className="text-sm font-medium text-(--semantic-color-text-secondary)">{VOC_PAGE_TITLE[c.page]}</p>
                    <p className="text-sm text-pretty text-muted-foreground">这段时间的会话还不够下结论。</p>
                    <Button size="sm" variant="outline" className="mt-auto pointer-coarse:min-h-11" onClick={go}>
                      去{VOC_PAGE_LABEL[c.page]}页看
                      <ArrowRightIcon aria-hidden />
                    </Button>
                  </VocPanel>
                );
              })}
        </div>
      )}
    </section>
  );
}

/** 这周哪里突增、哪里一直偏高：周简报里排在前面的几件，有几件放几件；认领就在这里点 */
function TopItems({ facts, ctx }: { facts: VocBriefFacts; ctx: VocCtx }) {
  const { params } = ctx;
  return (
    <VocPanel aria-labelledby="voc-top-title">
      <h2 id="voc-top-title" className="type-section-title flex items-center gap-1.5">
        这周哪里突增
        <HintIcon label="怎么排的">先看是不是确认突增，再看涉及金额，最多列 {VOC_TOP_ITEMS} 件，样本少的不进这里。</HintIcon>
      </h2>
      {facts.top.length === 0 ? (
        <div className="mt-2 grid justify-items-start gap-3">
          <p className="max-w-prose text-sm text-pretty text-muted-foreground">
            这周没有需要处理的突增，也没有持续偏高的问题。进这里要是平时的 {VOC_SPIKE.multiple} 倍并且至少 {VOC_SPIKE.minCount} 段，或者连着几周偏高；可比的 {VOC_SPIKE.baseline} 周还没攒够时不判。
          </p>
          <Button variant="outline" size="sm" onClick={() => params.goTo({ at: "a-change", range: weekRange(params.week) })}>
            去售后页看全部问题
          </Button>
        </div>
      ) : (
        <ul className="mt-1 divide-y divide-line-faint">
          {facts.top.map(({ item, reason }) => {
            const m = item.latest;
            return (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 last:pb-0">
                <div className="grid min-w-0 flex-1 basis-60 gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {item.state && <StateTag state={item.state} />}
                    {item.relapsed && <ExtraTag kind="relapsed" />}
                    <button type="button" className={cn(TOUCH, "focus-ring rounded-sm text-left text-sm font-medium [overflow-wrap:anywhere] hover:underline")} onClick={() => params.openItem(item.id)}>
                      {item.title}
                    </button>
                  </div>
                  <p className="text-xs text-pretty text-(--semantic-color-text-secondary) tabular-nums" title={reason}>
                    {m.basis === "rate" ? `每千单 ${m.value?.toFixed(1)} 段` : valueText(m)}
                    {m.base !== null && `，平时 ${m.basis === "rate" ? `${m.base.toFixed(1)} 段` : baseText(m)}`}
                    {m.ratio !== null && `，${ratioText(m.ratio)}`}；交给{teamText(item.team, item.contact)}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <StatusTag plain status={item.status} className="me-1" />
                  <ClaimButton item={item} size="sm" variant="secondary" />
                  <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11" aria-label={`看「${item.title}」的原因`} onClick={() => params.openItem(item.id)}>
                    看原因
                    <ArrowRightIcon aria-hidden />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </VocPanel>
  );
}

type Cell = { metric: VocMetricKey; measure?: VocMeasure; value: string; note: React.ReactNode; low?: string | null; spark?: { points: SparkPoint[]; format: (v: number) => string } };

/** W4 四个关键数：数字点了去售后页「哪里变了」（同一周），指标名点开口径 */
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
  const explore = () => ctx.params.goTo({ at: "a-change", range: weekRange(ctx.params.week) });
  return (
    <section aria-label="这周的四个关键数" className="overflow-clip rounded-(--semantic-radius-lg) bg-card shadow-(--aui-shadow-card)">
      <dl className="grid grid-cols-1 gap-px bg-line-faint sm:grid-cols-2 xl:grid-cols-4">
        {cells.map((c) => (
          <div key={c.metric} className="flex items-end justify-between gap-3 bg-card px-4 py-3.5 md:px-5">
            <div className="min-w-0">
              <dt className="text-[13px] leading-5 text-muted-foreground">
                <MetricLabel metric={c.metric} measure={c.measure} />
              </dt>
              <dd className="flex items-baseline gap-2">
                <button type="button" className="focus-ring rounded-sm text-2xl leading-8 pointer-coarse:min-h-11 font-semibold tracking-tight tabular-nums hover:underline" aria-label={`${c.value}，去售后页按问题看这一周`} onClick={explore}>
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

/** W6 新冒出来的：前 4 周没有、这周冒出来的二级类别和需求，加「其他」里够量的聚类建议；没有时整块不显示 */
function Emerging({ facts: f, ctx }: { facts: VocBriefFacts; ctx: VocCtx }) {
  const [clusters, setClusters] = useState(false);
  if (f.emerging.length === 0) return null;
  const KIND = { sub: "二级类别", need: "买家需求", cluster: "「其他」里的一组" } as const;
  return (
    <VocPanel aria-labelledby="voc-emerging-title">
      <h2 id="voc-emerging-title" className="type-section-title">
        新冒出来的
      </h2>
      <p className="type-note mt-tight mb-2">前 4 周没有、这周冒出来的。平时是 0，突增规则判不出，单列在这里。</p>
      <ul className="flex flex-col">
        {f.emerging.map((e) => (
          <li key={e.ref}>
            <button type="button" className="state-layer focus-ring -mx-2 flex w-[calc(100%+1rem)] items-baseline justify-between gap-3 rounded-md px-2 py-1.5 text-left text-sm pointer-coarse:min-h-11" onClick={() => (e.kind === "cluster" || !e.href ? setClusters(true) : go(e.href))}>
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
            跟进到哪了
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
        <Button size="sm" variant="outline" className="pointer-coarse:min-h-11" onClick={() => ctx.params.setView("follow")}>
          去跟进
          <ArrowRightIcon aria-hidden />
        </Button>
      </div>
      {follow.recent.length > 0 && (
        <ul aria-label="最近的状态变化" className="mt-3 flex flex-col gap-1">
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
