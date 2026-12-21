"use client";

// 「最该处理的 3 件事」里的一张卡（voc2 方案 §5.1 W3）：排第几、判定、交给谁、状态，本周的数和平时，近 8 周的起伏，涉及的订单与售后，一句原话。
// 标题和「详情」打开这件事的详情抽屉，状态标签去跟进视图，「认领」当场改状态。
import { QuoteIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { VocBriefFacts } from "@/contracts/voc-ai";
import type { VocMetricKey } from "@/contracts/voc-metrics";
import type { VocItem, VocMeasure } from "@/contracts/voc-v2";
import type { VocTrendPoint } from "@/contracts/voc";
import { num } from "../dashboard/dashboard-lib";
import { ClaimButton } from "./item-actions";
import { MetricLabel } from "./metric-label";
import { Sparkline, type SparkPoint } from "./sparkline";
import type { VocCtx } from "./voc-ctx";
import { DASH, baseText, basisText, ratioText, teamText, valueText } from "./voc-fmt";
import { itemTarget } from "./voc-lib";
import { VocPanel } from "./voc-parts";
import { QuoteBlock } from "./voc-quote";
import { ExtraTag, LowTag, Money, StateTag, StatusTag } from "./voc-tags";

/** 迷你线的点：按问题率判的画 ‰，按段数判的画段数 */
export const sparkPoints = (trend: VocTrendPoint[], basis: VocMeasure["basis"]): SparkPoint[] => trend.map((p) => ({ label: p.label, value: basis === "rate" ? p.rate : p.count }));

/** 这件事的主数字是哪个指标：机会类（需求、功能、顾虑）各有各的口径，其余是问题率，发货不够时是段数 */
export const itemMetric = (item: Pick<VocItem, "kind" | "latest">): VocMetricKey =>
  item.kind === "need" ? "need" : item.kind === "feature" ? "feature" : item.kind === "concern" ? "presaleRate" : item.latest.basis === "rate" ? "rate" : "segments";

export function ItemCard({ top, ctx }: { top: VocBriefFacts["top"][number]; ctx: VocCtx }) {
  const { item, rank, reason, hints } = top;
  const { params, names } = ctx;
  const m = item.latest;
  const target = itemTarget(item);
  const f = params.filters;
  // 卡上的段数是这件事在全部店铺、最近达到那一周的数；页面筛了范围或看的是别的周时，原话列表按页面的条件数，按钮就不带数
  const exact = item.lastWeek === params.week && !f.market && !f.shopId && !f.productId && !f.categoryId;
  const chance = item.state === "chance";
  const low = m.reliability !== "ok";
  const open = () => params.openItem(item.id);
  return (
    <VocPanel aria-label={`第 ${rank} 件：${item.title}`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Tooltip>
          <TooltipTrigger asChild>
            <span tabIndex={0} aria-label={`排第 ${rank}：${reason}`} className="focus-ring flex size-5 shrink-0 items-center justify-center rounded-full bg-foreground text-xs font-semibold text-background tabular-nums">
              {rank}
            </span>
          </TooltipTrigger>
          <TooltipContent>{reason}</TooltipContent>
        </Tooltip>
        {item.state && <StateTag state={item.state} />}
        {item.relapsed && <ExtraTag kind="relapsed" />}
        {item.previousId && !item.relapsed && <ExtraTag kind="handled" />}
        <span className="type-note ms-auto min-w-0 [overflow-wrap:anywhere]">交给 {teamText(item.team, item.contact)}</span>
      </div>
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 text-base leading-6 font-semibold">
          <button type="button" className="focus-ring line-clamp-2 rounded-sm text-left [overflow-wrap:anywhere] hover:underline" onClick={open}>
            {item.title}
          </button>
        </h3>
        <button type="button" className="focus-ring shrink-0 rounded-full" aria-label={`${item.title}在跟进里的状态`} onClick={() => params.openItem(item.id, undefined, true)}>
          <StatusTag status={item.status} />
        </button>
      </div>
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] leading-5 text-muted-foreground">
            <MetricLabel metric={itemMetric(item)} measure={m} />
            {chance && "（近 4 周）"}
          </p>
          <p className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
            <span className={low ? "text-2xl leading-8 font-semibold text-muted-foreground" : "text-2xl leading-8 font-semibold"}>{valueText(m)}</span>
            {m.ratio !== null && !low && <span className="text-sm font-medium">{chance ? "上一段" : "平时"}的 {ratioText(m.ratio)}</span>}
            {low && <LowTag why={m.note} />}
          </p>
          <p className="type-note tabular-nums">
            <span className="me-3">
              {chance ? "上一段" : <MetricLabel metric="base" measure={m} />} {m.base === null ? DASH : baseText(m)}
            </span>
            {m.basis === "rate" && <span className="me-3">{num(m.count)} 段</span>}
            {m.basis === "count" && m.note === "发货不够" && <span>发货不够，按段数</span>}
          </p>
        </div>
        {item.trend.length > 1 && <Sparkline points={sparkPoints(item.trend, m.basis)} line={item.trend.at(-1)?.line} format={(v) => basisText(v, m.basis)} name={`${item.title}近 ${item.trend.length} 周`} />}
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-t border-line pt-3 text-sm">
        <dt className="text-muted-foreground">
          <MetricLabel metric="orders">涉及订单</MetricLabel>
        </dt>
        <dd className="text-end tabular-nums">
          {item.impact ? (
            <span className={item.impact.reliability === "ok" ? undefined : "text-muted-foreground"}>
              {item.impact.reliability !== "ok" && <LowTag why="对上订单的会话不到 60%，或涉及订单不到 5 单" className="me-2" />}
              {num(item.impact.orders)} 单<Money value={item.impact.amount} className="ms-2" />
            </span>
          ) : (
            <span className="text-muted-foreground">{DASH} 没对上订单</span>
          )}
        </dd>
        <dt className="text-muted-foreground">
          <MetricLabel metric="afterSales" />
        </dt>
        <dd className="text-end tabular-nums">
          {item.impact ? (
            <>
              {num(item.impact.afterSales)} 单{item.impact.afterSales > 0 && <Money value={item.impact.afterSalesAmount} className="ms-2" />}
              {item.impact.excessAfterSales != null && item.impact.excessAfterSales > 0 && <span className="ms-2 text-muted-foreground">比平时多 {num(item.impact.excessAfterSales)} 单</span>}
            </>
          ) : (
            <span className="text-muted-foreground">{DASH}</span>
          )}
        </dd>
      </dl>
      {item.quote && <QuoteBlock quote={item.quote} names={names} compact />}
      {hints.length > 0 && (
        <ul className="type-note flex flex-wrap gap-x-3 gap-y-0.5">
          {hints.map((h) => (
            <li key={h}>{h}</li>
          ))}
        </ul>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-item pt-1">
        <ClaimButton item={item} size="sm" />
        {target.evidence ? (
          <Button size="sm" variant="outline" onClick={() => params.openEvidence(target.evidence ?? {})}>
            <QuoteIcon aria-hidden />
            {exact ? `看 ${num(m.count)} 段原话` : "看原话"}
          </Button>
        ) : (
          target.explore && (
            <Button size="sm" variant="outline" onClick={() => target.explore && params.goExplore({ ...target.explore, weeks: 4 })}>
              在分析里看
            </Button>
          )
        )}
        <Button size="sm" variant="ghost" onClick={open}>
          详情
        </Button>
      </div>
    </VocPanel>
  );
}
