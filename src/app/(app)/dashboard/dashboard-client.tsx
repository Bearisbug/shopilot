"use client";

// PAGE-DASHBOARD（/dashboard）数据看板：「看板」只看今天与本月（REQ-DASH-004）；「数据」按时间和店铺回看，一页排完（REQ-DASH-001、REQ-DASH-005）。
// 页签、时间、店铺都写进地址。平台自己给的指标只放在「看板 › 店铺表现」。
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { DownloadIcon } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import type { Me } from "@/contracts/auth";
import { DASH_PRESETS, DEFAULT_PRESET, rangeSearch, type DashboardResponse, type DashPreset, type DashRangeSpec } from "@/contracts/dashboard";
import { Facts } from "@/components/common/facts";
import { KbTabList } from "@/components/knowledge/kb-tab-list";
import { ErrorState, PageHeader, PageScroll, Panel } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { TargetsButton, TodayBoard, TodayFacts } from "../today/today-client";
import { AiQualityPanel } from "./ai-quality-panel";
import { SectionHeading } from "./board-parts";
import { DRAFTS_COLS, DraftsPanel, KpiSummary, KpiSummarySkeleton, TicketStats, TicketTypesPanel, TrendPanel } from "./dashboard-panels";
import { DraftReviewPanel } from "./draft-review-panel";
import { IssuesPanel } from "./issues-panel";
import { PeoplePanel } from "./people-panel";
import { DashRangePicker } from "./range-picker";
import { ShopsPanel } from "./shops-panel";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TABS = [
  { value: "board", label: "看板" },
  { value: "data", label: "数据" },
] as const;
type Tab = (typeof TABS)[number]["value"];

/**
 * 页签、时间、店铺写进 URL（INT-020）：时间预设写 ?range=，自定义写 ?from=&to=，非法值回默认「本月」；只带时间或店铺、没带 tab 的旧链接打开「数据」。
 * 用原生 history 改地址：useSearchParams 当场跟着变，不向服务端要页面，选完立刻取数。
 */
function useView(canData: boolean, shopIds: string[]) {
  const params = useSearchParams();
  const pathname = usePathname();
  const from = params.get("from");
  const to = params.get("to");
  const raw = params.get("range");
  const range: DashRangeSpec =
    from && to && DAY.test(from) && DAY.test(to) && from <= to ? { from, to } : { preset: (DASH_PRESETS as readonly string[]).includes(raw ?? "") ? (raw as DashPreset) : DEFAULT_PRESET };
  const shopParam = params.get("shopId");
  const shopId = shopParam && shopIds.includes(shopParam) ? shopParam : null;
  const wantsData = params.get("tab") === "data" || (!params.has("tab") && ["range", "from", "shopId"].some((k) => params.has(k)));
  const tab: Tab = canData && wantsData ? "data" : "board";
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    window.history.replaceState(null, "", `${pathname}?${next.toString()}`);
  };
  return {
    tab,
    range,
    shopId,
    setTab: (v: string) => set({ tab: v }),
    setRange: (v: DashRangeSpec) => set({ tab: "data", range: null, from: null, to: null, ...Object.fromEntries(new URLSearchParams(rangeSearch(v))) }),
    setShop: (v: string | null) => set({ tab: "data", shopId: v }),
  };
}

export function DashboardClient({ me }: { me: Me }) {
  const can = (p: string) => me.active.permissions.includes(p);
  const canData = can("dashboard.view");
  const { shops, timezone: tz } = me.active;
  const { tab, range, shopId, setTab, setRange, setShop } = useView(canData, shops.map((s) => s.id));
  const onData = tab === "data";
  const qs = [rangeSearch(range), shopId && `shopId=${shopId}`].filter(Boolean).join("&");
  const data = useQuery({ queryKey: ["dashboard", qs], queryFn: () => api.get<DashboardResponse>(`/api/v1/dashboard${qs ? `?${qs}` : ""}`), placeholderData: keepPreviousData, enabled: onData });
  const d = data.data;
  const mine = me.active.shopIds !== null;
  const facts = !onData ? (
    <TodayFacts me={me} />
  ) : d ? (
    <Facts
      items={[
        `${inTz(d.period.start, tz, "MM-dd")} 至 ${inTz(new Date(new Date(d.period.end).getTime() - 1), tz, "MM-dd")}`,
        shopId ? shops.find((s) => s.id === shopId)!.name : `${mine ? "负责的" : "全部"} ${d.shopCount} 家店`,
      ]}
    />
  ) : (
    " "
  );
  const panel = "mt-0 flex flex-col gap-4 focus-visible:outline-none";

  return (
    <PageScroll>
      <PageHeader title="数据看板" facts={facts}>
        {onData ? (
          <>
            <Button asChild variant="outline">
              <a href={`/api/v1/dashboard?${qs ? `${qs}&` : ""}format=csv`} download>
                <DownloadIcon />
                导出报表
              </a>
            </Button>
            {shops.length > 1 && (
              <Select value={shopId ?? "all"} onValueChange={(v) => setShop(v === "all" ? null : v)}>
                <SelectTrigger aria-label="店铺" className="max-w-64 min-w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end">
                  <SelectItem value="all">{mine ? "负责的全部店铺" : "全部店铺"}</SelectItem>
                  {shops.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <DashRangePicker value={range} onChange={setRange} tz={tz} resolved={d?.range} />
          </>
        ) : (
          <TargetsButton me={me} />
        )}
      </PageHeader>
      <Tabs value={tab} onValueChange={setTab} className="gap-4">
        {canData && <KbTabList tabs={TABS} value={tab} label="看板与数据" />}
        <TabsContent value="board" className={panel}>
          <TodayBoard me={me} />
        </TabsContent>
        <TabsContent value="data" className={panel}>
          {data.isError && !d ? (
            <Panel>
              <ErrorState error={data.error} onRetry={() => data.refetch()} />
            </Panel>
          ) : !d ? (
            <DashboardSkeleton />
          ) : (
            // 只在换了时间或店铺、还显示着上一份数时变淡；同一条件的后台刷新不动画面
            <div className={cn("flex flex-col gap-4", data.isPlaceholderData && "opacity-70")} aria-busy={data.isFetching}>
              <KpiSummary d={d} />
              {!shopId && shops.length > 1 && <ShopsPanel qs={qs} onPick={setShop} />}
              <TrendPanel d={d} canConnect={can("shops.manage")} />
              <IssuesPanel d={d} tz={tz} rangeQs={qs} canManage={can("reception.manage")} />
              <div className="grid grid-cols-1 items-start gap-4 has-[>:nth-child(2)]:xl:grid-cols-2">
                <DraftsPanel d={d} />
                {can("knowledge.manage") && !shopId && <AiQualityPanel tz={tz} />}
              </div>
              <DraftReviewPanel d={d} tz={tz} rangeQs={qs} />
              <PeoplePanel qs={qs} all={!mine} canSeeTeam={can("team.manage")} />
              <SectionHeading title="工单" hint="时限来源分平台截止与商户时限，超时是标记、不是状态。" />
              <TicketStats d={d} />
              <TicketTypesPanel d={d} />
            </div>
          )}
        </TabsContent>
      </Tabs>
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
      <KpiSummarySkeleton />
      <div className={card}>
        {heading}
        {/* 段数与图例一行，放不下时图例那一条整条换到下一行，与真实版面同一种换行 */}
        <div className="mb-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <Skeleton className={cn(bar, "h-8 w-36")} />
          <Skeleton className={cn(bar, "h-5 w-[min(100%,30rem)]")} />
        </div>
        <Skeleton className={cn(bar, "h-75 w-full")} />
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
      <div className={card}>
        {heading}
        <Skeleton className={cn(bar, "h-24 w-full")} />
      </div>
    </div>
  );
}
