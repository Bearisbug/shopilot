"use client";

// PAGE-DASHBOARD（/dashboard）：会话段去向、草稿处置、平台口径、转人工原因、AI 草稿与人工回复、按人统计、工单（REQ-DASH-001、API-DASH-001）。
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { DownloadIcon } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import type { Me } from "@/contracts/auth";
import { DASH_PRESETS, DEFAULT_PRESET, rangeSearch, type DashboardResponse, type DashPreset, type DashRangeSpec } from "@/contracts/dashboard";
import { ErrorState, PageHeader, PageScroll, Panel } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DashRangePicker } from "./range-picker";
import { Facts } from "@/components/common/facts";
import { SectionHeading } from "./board-parts";
import { DRAFTS_COLS, DraftsPanel, KpiSummary, KpiSummarySkeleton, PeoplePanel, PlatformPanel, TicketStats, TicketTypesPanel, TrendPanel } from "./dashboard-panels";
import { AiQualityPanel } from "./ai-quality-panel";
import { DraftReviewPanel } from "./draft-review-panel";
import { IssuesPanel } from "./issues-panel";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PERIOD_LABEL = { "7d": "近 7 天", "30d": "近 30 天", this_month: "本月", last_month: "上月" } as const;

/**
 * 首行栅格，真实版面与等待骨架共用。源码顺序固定为会话指标、去向图（读屏与手机按这个顺序）：
 * xl 以下各占一行；xl 起去向图在左约占六成，会话指标在右成 2×2，两块同一行、同顶同底。
 * 类名不随数据变化，有没有店铺、会话段都是这一种排法。
 */
const LEAD = {
  grid: "grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]",
  kpis: "xl:col-start-2 xl:row-start-1",
  trend: "xl:col-start-1 xl:row-start-1",
};

/**
 * 范围写进 URL（INT-020）：预设写 ?range=，自定义写 ?from=&to=；非法值回默认「本月」。
 * 用原生 history 改地址：useSearchParams 当场跟着变，不向服务端要页面，选完立刻按新范围取数。
 */
function useRange(): [DashRangeSpec, (v: DashRangeSpec) => void] {
  const params = useSearchParams();
  const pathname = usePathname();
  const raw = params.get("range");
  const from = params.get("from");
  const to = params.get("to");
  const value: DashRangeSpec =
    from && to && DAY.test(from) && DAY.test(to) && from <= to ? { from, to } : { preset: (DASH_PRESETS as readonly string[]).includes(raw ?? "") ? (raw as DashPreset) : DEFAULT_PRESET };
  const set = (v: DashRangeSpec) => {
    const next = new URLSearchParams(params.toString());
    for (const k of ["range", "from", "to"]) next.delete(k);
    for (const [k, val] of new URLSearchParams(rangeSearch(v))) next.set(k, val);
    const qs = next.toString();
    window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
  };
  return [value, set];
}

export function DashboardClient({ me }: { me: Me }) {
  const [range, setRange] = useRange();
  const qs = rangeSearch(range);
  const data = useQuery({ queryKey: ["dashboard", qs], queryFn: () => api.get<DashboardResponse>(`/api/v1/dashboard${qs ? `?${qs}` : ""}`), placeholderData: keepPreviousData });
  const d = data.data;
  const tz = me.active.timezone;
  const scope = me.active.shopIds === null ? "全部" : "负责的";
  const facts = d ? (
    <Facts
      items={[`${inTz(d.period.start, tz, "MM-dd")} 至 ${inTz(new Date(new Date(d.period.end).getTime() - 1), tz, "MM-dd")}`, `${scope} ${d.shopCount} 家店`, "平台口径与 Shopilot 口径分开显示"]}
    />
  ) : (
    " "
  );

  return (
    // 滚动容器向左多让 4px：贴左边的卡片投影不被它裁掉（VIS-022）
    <PageScroll className="-ml-1 pl-1">
      <PageHeader title="看板" facts={facts}>
        <Button asChild variant="outline">
          <a href={`/api/v1/dashboard?${qs ? `${qs}&` : ""}format=csv`} download>
            <DownloadIcon />
            导出报表
          </a>
        </Button>
        <DashRangePicker value={range} onChange={setRange} tz={tz} resolved={d?.range} />
      </PageHeader>
      {data.isError && !d ? (
        <Panel>
          <ErrorState error={data.error} onRetry={() => data.refetch()} />
        </Panel>
      ) : !d ? (
        <DashboardSkeleton />
      ) : (
        // 只在换了范围、还显示着上一个范围的数时变淡；同一范围的后台刷新不动画面
        <div className={cn("flex flex-col gap-4", data.isPlaceholderData && "opacity-70")} aria-busy={data.isFetching}>
          <div className={LEAD.grid}>
            <KpiSummary d={d} className={LEAD.kpis} />
            <TrendPanel d={d} canConnect={me.active.permissions.includes("shops.manage")} className={LEAD.trend} />
          </div>
          <DraftsPanel d={d} />
          {d.range.preset !== d.platformPeriod && (
            <p className="px-1 text-xs leading-5 text-pretty text-muted-foreground">平台只提供近 7 天、近 30 天、本月、上月四个窗口，当前范围下平台口径按{PERIOD_LABEL[d.platformPeriod]}显示。</p>
          )}
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <PlatformPanel d={d} platform="shopee" tz={tz} />
            <PlatformPanel d={d} platform="tiktok" tz={tz} />
          </div>
          <SectionHeading title="处理质量" description="只统计经 Shopilot 处理的会话段；回补的历史会话与达人会话不计。" />
          <IssuesPanel d={d} tz={tz} rangeQs={qs} canManage={me.active.permissions.includes("reception.manage")} />
          <DraftReviewPanel d={d} tz={tz} rangeQs={qs} />
          {me.active.permissions.includes("knowledge.manage") && <AiQualityPanel tz={tz} />}
          <PeoplePanel d={d} canSeeTeam={me.active.permissions.includes("team.manage")} />
          <SectionHeading title="工单" description="时限来源分平台截止与商户时限，超时是标记、不是状态。" />
          <TicketStats d={d} />
          <TicketTypesPanel d={d} />
        </div>
      )}
    </PageScroll>
  );
}

/**
 * 加载态按真实版面占位（IA-006）：首行与真实版面同一套栅格（xl 起去向图在左、2×2 指标在右同高，xl 以下指标条在上），
 * 随后草稿处置一行、两张平台表；各块按真实内容的盒子给尺寸，数据到了在原位换成内容。减少动态效果时脉冲静止。
 */
function DashboardSkeleton() {
  // 与 Block 面板同一组外框
  const card = "min-w-0 rounded-(--semantic-radius-lg) bg-card p-4 shadow-field md:p-5";
  const bar = "animate-none motion-safe:animate-pulse";
  // 面板标题行：图标签 24，标题 24 加口径说明 20，与 Block 的标题行同高
  const heading = (
    <div className="mb-4 flex items-start gap-2.5">
      <Skeleton className={cn(bar, "size-6 shrink-0 rounded-sm")} />
      <div className="min-w-0 flex-1">
        <Skeleton className={cn(bar, "h-6 w-36")} />
        <Skeleton className={cn(bar, "mt-0.5 h-5 w-72 max-w-full")} />
      </div>
    </div>
  );
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="数据加载中">
      <div className={LEAD.grid}>
        <KpiSummarySkeleton className={LEAD.kpis} />
        <div className={cn(card, LEAD.trend)}>
          {heading}
          {/* 段数与图例一行，放不下时图例那一条整条换到下一行，与真实版面同一种换行 */}
          <div className="mb-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
            <Skeleton className={cn(bar, "h-8 w-36")} />
            <Skeleton className={cn(bar, "h-5 w-[min(100%,30rem)]")} />
          </div>
          <Skeleton className={cn(bar, "h-75 w-full")} />
        </div>
      </div>
      <div className={cn(card, "@container")}>
        {heading}
        <div className={DRAFTS_COLS}>
          <Skeleton className={cn(bar, "size-36 justify-self-center rounded-full")} />
          <div className="flex flex-col gap-2 @sm:max-w-64">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className={cn(bar, "h-5 w-full")} />
            ))}
          </div>
          <Skeleton className={cn(bar, "h-20 w-full @sm:col-span-2 @3xl:col-span-1")} />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i} className={card}>
            {heading}
            <div className="flex flex-col gap-3">
              {[0, 1, 2].map((j) => (
                <Skeleton key={j} className={cn(bar, "h-10 w-full")} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
