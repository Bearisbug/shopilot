"use client";

// PAGE-VOC（/voc）：买家之声（FLOW-VOC、REQ-OPS-002）。三个视图：本周（一句结论加三件事）、分析（五种看法，一张表一个详情抽屉）、跟进（事项的认领、处理、复盘）。
// 页头固定四样：提问框、筛选条、分享、报告与分享。视图、筛选、下钻层（详情抽屉 → 原话列表 → 单段）都在 URL 里。
// 「本周」固定看一个整周，「分析」默认近 4 周；手选的时间在视图之间不丢。指标名都能点开口径。
// 组长只看负责店铺、管理员看本商户，员工进不来（页面按 dashboard.view 拦，服务端按角色再拦）。
import { CalendarXIcon, FolderOpenIcon, RotateCcwIcon, Share2Icon, StoreIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Me } from "@/contracts/auth";
import { ErrorState, PageHeader, PageScroll, SkeletonFade } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { KbTabList } from "@/components/knowledge/kb-tab-list";
import { Tabs } from "@/components/ui/tabs";
import { VOC_VIEWS, type VocView } from "@/contracts/voc-v2";
import { inTz } from "@/lib/format";
import { num } from "../dashboard/dashboard-lib";
import { AskAnswer } from "./ask-answer";
import { AskBox } from "./ask-box";
import { DetailSheet } from "./detail-sheet";
import { EvidenceSheet } from "./evidence-sheet";
import { ExploreView } from "./explore-view";
import { FollowView } from "./follow-view";
import { MetricsPanelContext } from "./metric-label";
import { MetricsSheet } from "./metrics-sheet";
import { ReportsSheet } from "./reports-sheet";
import { ShareDialog, type ShareTarget } from "./share-dialog";
import type { VocCtx } from "./voc-ctx";
import { useBrief, useItems, useOverview } from "./voc-data";
import { TeamFilter, VocFilters, VocFiltersButton } from "./voc-filters";
import { VIEW_LABEL, itemDetailKey, legacyParams, namesOf, periodLabel, recentMondays, spikeFallback, useVocParams, weekRange } from "./voc-lib";
import { VocEmpty, VocPanel, VocSkeleton } from "./voc-parts";
import { dateText, tzOffset } from "./voc-range";
import { WeekView } from "./week-view";

export function VocClient({ me }: { me: Me }) {
  const tz = me.active.timezone;
  const params = useVocParams(tz);
  const { view, period } = params;
  const noShops = me.active.role === "lead" && me.active.shopIds?.length === 0;
  const rangeError = view === "explore" ? params.rangeError : null;
  const overview = useOverview(period, { insights: view === "explore" && params.lens === "presale", enabled: !noShops && !rangeError });
  const d = rangeError ? undefined : overview.data;
  const names = useMemo(() => (d ? namesOf(d) : null), [d]);
  const items = useItems({}, !noShops);
  const brief = useBrief(params.week, params.weekQuery, !noShops && view === "week");
  const [share, setShare] = useState<{ open: boolean; target: ShareTarget; key: number } | null>(null);
  const openShare = (target: ShareTarget) => setShare((s) => ({ open: true, target, key: (s?.key ?? 0) + 1 }));

  // 旧地址（四个页签时的 tab、spike、topic、report）换成新地址
  useEffect(() => {
    const next = legacyParams(new URLSearchParams(window.location.search));
    if (next) params.replaceAll(next);
    // 只在进页面时看一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 旧地址里的突增：有对应的事项就打开它，没有就落到分析里那一格的详情
  const legacySpike = params.spike;
  const itemList = items.data?.items;
  useEffect(() => {
    if (!legacySpike || !itemList) return;
    const item = itemList.find((i) => i.key === legacySpike || itemDetailKey(i.key) === itemDetailKey(legacySpike));
    const base = new URLSearchParams(window.location.search);
    if (!item) return params.replaceAll(spikeFallback(base, legacySpike));
    base.delete("spike");
    base.set("view", "follow");
    base.set("item", item.id);
    params.replaceAll(base);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [legacySpike, itemList]);

  const ctx: VocCtx | null = d && names ? { me, tz, params, d, names, isAdmin: me.active.role === "admin", openShare } : null;
  const weeks = brief.data?.weeks ?? recentMondays(tz, 12).slice(1);
  const unclaimed = items.data?.counts.new ?? 0;
  const range = view === "explore" ? (period.from && period.to ? { from: period.from, to: period.to } : null) : weekRange(params.week);
  const periodText = d ? (range ? dateText(range) : periodLabel(d.weeks)) : "";
  const facts = !d ? (
    " "
  ) : (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5">
      <span>
        {periodText}
        {view === "week" && " 这周"}
      </span>
      <span>{d.scopeLabel}</span>
      {view !== "follow" && (
        <button type="button" className="focus-ring rounded-sm underline decoration-(--aui-border-strong) decoration-1 underline-offset-4 hover:text-foreground" aria-label={`看这段时间全部 ${num(d.totals.segments)} 段问题会话的原话`} onClick={() => params.openEvidence({})}>
          {num(d.totals.segments)} 段问题会话
        </button>
      )}
      <span>
        {inTz(d.generatedAt, tz, "MM-dd HH:mm")} 生成（{tzOffset(tz)}）
      </span>
    </span>
  );
  const reset = (
    <Button variant="outline" size="sm" onClick={params.resetFilter}>
      <RotateCcwIcon />
      恢复默认筛选
    </Button>
  );
  const shareNow = () => {
    if (!d || !names) return;
    if (view === "week") openShare({ kind: "brief", week: params.week, team: params.filters.team ?? null });
    else openShare({ kind: "summary", query: params.query, period: periodText, scope: [periodText, params.filters.productId && names.product(params.filters.productId), params.filters.market && names.market(params.filters.market)].filter(Boolean).join(" · ") });
  };

  return (
    <MetricsPanelContext value={() => params.openPanel("metrics")}>
      {/* 滚动容器向左多让 4px：贴左边的卡片投影不被它裁掉（VIS-022） */}
      <PageScroll className="-ml-1 pl-1">
        <PageHeader title="买家之声" facts={noShops ? "组长只看负责店铺的买家之声" : facts} className="max-sm:*:last:w-full">
          {ctx && <AskBox ctx={ctx} />}
        </PageHeader>
        {noShops ? (
          <VocPanel className="max-w-2xl">
            <VocEmpty icon={StoreIcon} title="你还没有负责的店铺" description="买家之声只统计你负责的店铺。请管理员在「团队」里给你分配店铺，分配后刷新这一页。" />
          </VocPanel>
        ) : (
          <Tabs value={view} onValueChange={(v) => params.setView(v as VocView)} activationMode="manual" className="min-w-0 gap-group">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-group shadow-[inset_0_calc(var(--semantic-layout-hairline)_*_-1)_0_var(--border)]">
              <div className="min-w-0 max-sm:w-full">
                <KbTabList
                  label="买家之声"
                  value={view}
                  tabs={VOC_VIEWS.map((value) => ({
                    value,
                    label:
                      value === "follow" && unclaimed > 0 ? (
                        <>
                          {VIEW_LABEL[value]}
                          <span className="ms-1.5 rounded-full bg-(--semantic-color-feedback-warning-soft) px-1.5 text-xs leading-5 font-medium text-(--console-text-warning) tabular-nums" aria-label={`${unclaimed} 件待认领`}>
                            {unclaimed}
                          </span>
                        </>
                      ) : (
                        VIEW_LABEL[value]
                      ),
                  }))}
                />
              </div>
              <div className="grid w-full auto-cols-fr grid-flow-col items-center gap-2 py-2 sm:flex sm:w-auto sm:flex-wrap">
                <div className="contents max-sm:hidden">
                  <VocFilters d={d} names={names} params={params} tz={tz} weeks={weeks} />
                </div>
                <VocFiltersButton d={d} names={names} params={params} tz={tz} weeks={weeks} className="sm:hidden" />
                {view !== "follow" && (
                  <Button variant="outline" disabled={!ctx} onClick={shareNow}>
                    <Share2Icon />
                    分享
                  </Button>
                )}
                <Button variant="outline" onClick={() => params.openPanel("reports")}>
                  <FolderOpenIcon />
                  报告与分享
                </Button>
              </div>
            </div>
            {(view !== "explore" || params.lens === "issue") && <TeamFilter params={params} />}
            {ctx && params.ask && <AskAnswer ctx={ctx} id={params.ask} />}
            {rangeError ? (
              <VocPanel className="max-w-2xl">
                <VocEmpty icon={CalendarXIcon} title="链接里的日期用不了" description={`${rangeError}请在上方重新选时间，或恢复默认的近 4 周。`}>
                  {reset}
                </VocEmpty>
              </VocPanel>
            ) : overview.isError && !d ? (
              <VocPanel className="max-w-2xl">
                <ErrorState error={overview.error} onRetry={() => overview.refetch()} />
                <div className="mt-3">{reset}</div>
              </VocPanel>
            ) : !ctx ? (
              <SkeletonFade>
                <VocSkeleton />
              </SkeletonFade>
            ) : view === "week" ? (
              <WeekView ctx={ctx} brief={brief} />
            ) : view === "explore" ? (
              <ExploreView ctx={ctx} />
            ) : (
              <FollowView ctx={ctx} />
            )}
          </Tabs>
        )}
        {ctx && <DetailSheet ctx={ctx} />}
        {ctx && <EvidenceSheet params={params} d={ctx.d} names={ctx.names} tz={tz} />}
        {ctx && <ReportsSheet ctx={ctx} />}
        <MetricsSheet open={params.panel === "metrics"} onClose={params.closePanel} />
        {share && <ShareDialog key={share.key} target={share.target} open={share.open} onOpenChange={(open) => setShare((s) => s && { ...s, open })} />}
      </PageScroll>
    </MetricsPanelContext>
  );
}
