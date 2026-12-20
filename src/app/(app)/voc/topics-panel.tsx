"use client";

// 「专题与分享」页签（PAGE-VOC，FLOW-VOC）：左边是跟踪专题（列表与新建入口）、突增专题和月报三组，右边是选中的那一份；下面是已分享的网页。
// 选中的跟踪专题写进 URL（?topic=），突增专题写 ?report=，月报写 ?month=；有 month 时右边看月报，其次 report；都没选时默认看第一个跟踪专题；链接里的专题不存在时回到第一个并说明。
// range 是顶上选的时间换成的起止日：有就只看专题和它重叠的部分，为空看整个跟踪期。
import { useQuery } from "@tanstack/react-query";
import { CheckIcon, GlobeIcon, ListChecksIcon, PackageIcon, PlusIcon, TelescopeIcon, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { ErrorState, HintIcon, LoadingRows, SkeletonFade } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Me } from "@/contracts/auth";
import type { VocOverview, VocTopic, VocTopicList, VocTopicTarget } from "@/contracts/voc";
import { api } from "@/lib/api";
import { MonthlyListPanel, MonthlyReportPanel, useMonthParam } from "./monthly-panel";
import { SharesPanel } from "./shares-panel";
import { SpikeReportPanel } from "./spike-report";
import { SpikeReportsPanel, reportsQuery, useReportParam } from "./spike-reports-panel";
import type { DateRangeYmd } from "./voc-range";
import { NewTopicDialog } from "./topic-dialog";
import { TARGET_KIND_LABEL, TopicReportPanel } from "./topic-report";
import { PanelHead, PanelSkeleton, STACKED_GROUP, VocEmpty, VocPanel } from "./voc-parts";

/** 跟踪专题列表的查询；页签条上预取时用同一份 */
export const topicsQuery = { queryKey: ["voc", "topics"], queryFn: () => api.get<VocTopicList>("/api/v1/voc/topics") };

/** 专题按跟踪对象配图标，和产品、售后、市场页签里对应面板的图标一致 */
const KIND_ICON: Record<VocTopicTarget["kind"], LucideIcon> = { product: PackageIcon, category: ListChecksIcon, market: GlobeIcon };
/** 选中的专题：模块色浅底加一圈同色细线，细线画在行内；强制配色下底色和细线都没了，改用系统高亮色描边 */
const TOPIC =
  "group state-layer focus-ring flex w-full items-start gap-2.5 rounded-md px-2 py-2.5 text-left aria-current:bg-(--semantic-color-dashboard-pink-soft) aria-current:inset-ring aria-current:inset-ring-(--semantic-color-dashboard-pink-strong) forced-colors:aria-current:not-focus-visible:outline-2 forced-colors:aria-current:not-focus-visible:-outline-offset-2 forced-colors:aria-current:not-focus-visible:outline-[Highlight]";

type Props = { me: Me; d: VocOverview; selected: string | null; onSelect: (id: string) => void; range: DateRangeYmd | null; onClearRange: () => void; onShare: (t: VocTopic) => void };

export function TopicsPanel({ me, d, selected, onSelect, range, onClearRange, onShare }: Props) {
  const tz = me.active.timezone;
  const isAdmin = me.active.role === "admin";
  const list = useQuery(topicsQuery);
  const reports = useQuery(reportsQuery);
  const { report: reportParam, select: selectReportParam, clear: clearReport } = useReportParam();
  const { month, select: selectMonthParam, clear: clearMonth } = useMonthParam();
  const [creating, setCreating] = useState(false);
  const items = list.data?.items ?? [];
  const found = items.find((t) => t.id === selected);
  const current = found ?? items[0];
  // 链接里的突增专题不在列表里时不显示它，回到跟踪专题并说明；列表还没到时先按链接显示
  const reportMissing = Boolean(reportParam && reports.data && !reports.data.items.some((r) => r.id === reportParam));
  const report = reportMissing ? null : reportParam;
  // 选跟踪专题：写 topic，同时去掉 report、month；选突增专题、月报时去掉另一个
  const pickTopic = (id: string) => {
    onSelect(id);
    if (reportParam) clearReport();
    if (month) clearMonth();
  };
  const selectReport = (id: string) => {
    if (month) clearMonth();
    selectReportParam(id);
  };
  const selectMonth = (m: string) => {
    if (reportParam) clearReport();
    selectMonthParam(m);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <VocPanel>
          <section aria-label="跟踪专题" className={STACKED_GROUP}>
            <PanelHead icon={TelescopeIcon} title="跟踪专题">
              <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
                <PlusIcon />
                新建
              </Button>
            </PanelHead>
            {list.isError && !list.data ? (
              <ErrorState error={list.error} onRetry={() => list.refetch()} />
            ) : !list.data ? (
              <LoadingRows rows={3} />
            ) : items.length === 0 ? (
              <p className="flex items-center gap-1 text-sm text-pretty text-muted-foreground">
                还没有跟踪专题
                <HintIcon label="什么时候建跟踪专题">新品上市、某类问题或某个市场要持续看时，建一个专题，每周一自动加上上一周。</HintIcon>
              </p>
            ) : (
              <ul className="-mx-2 flex flex-col gap-1" aria-label="跟踪专题">
                {items.map((t) => {
                  const KindIcon = KIND_ICON[t.target.kind];
                  return (
                    <li key={t.id}>
                      <button type="button" onClick={() => pickTopic(t.id)} aria-current={(!report && !month && t.id === current?.id) || undefined} className={TOPIC}>
                        <KindIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-(--semantic-color-text-secondary) group-aria-current:text-(--semantic-color-dashboard-pink-text)" />
                        <span className="flex min-w-0 flex-1 flex-col gap-1">
                          <span className="flex min-w-0 items-start gap-2">
                            <span className="line-clamp-2 min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]">{t.title}</span>
                            {t.stoppedAt && (
                              <Badge variant="secondary" className="shrink-0">
                                已结束
                              </Badge>
                            )}
                            <CheckIcon aria-hidden className="mt-0.5 hidden size-4 shrink-0 text-(--semantic-color-dashboard-pink-text) group-aria-current:block" />
                          </span>
                          <span className="text-xs text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
                            {TARGET_KIND_LABEL[t.target.kind]}：{t.target.label} · <span className="whitespace-nowrap">{t.fromWeek} 起</span>
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <SpikeReportsPanel selected={month ? null : report} onSelect={selectReport} />
          <MonthlyListPanel selected={month} onSelect={selectMonth} />
        </VocPanel>
        <div className="flex min-w-0 flex-col gap-3">
          {!month && reportMissing && <p className="text-sm text-muted-foreground">链接里的专题分析不存在或已删除{current ? `，显示的是「${current.title}」` : ""}。</p>}
          {!month && !report && selected && list.data && !found && current && <p className="text-sm text-muted-foreground">链接里的专题不存在或已删除，显示的是「{current.title}」。</p>}
          {month ? (
            <MonthlyReportPanel key={month} month={month} />
          ) : report ? (
            <SpikeReportPanel key={report} id={report} tz={tz} />
          ) : current ? (
            <TopicReportPanel key={current.id} id={current.id} tz={tz} range={range} onClearRange={onClearRange} onShare={onShare} />
          ) : list.data ? (
            <VocPanel>
              <VocEmpty icon={TelescopeIcon} title="建一个专题开始跟踪" description="选一个产品、问题类别或市场，从某一周起逐周看问题段数和构成；要发给产品、市场团队时生成分享链接。">
                <Button variant="outline" onClick={() => setCreating(true)}>
                  <PlusIcon />
                  新建跟踪专题
                </Button>
              </VocEmpty>
            </VocPanel>
          ) : (
            !list.isError && (
              <SkeletonFade>
                <PanelSkeleton rows={5} />
              </SkeletonFade>
            )
          )}
        </div>
      </div>
      <SharesPanel tz={tz} isAdmin={isAdmin} />
      <NewTopicDialog open={creating} onOpenChange={setCreating} d={d} tz={tz} onCreated={(t) => pickTopic(t.id)} />
    </div>
  );
}
