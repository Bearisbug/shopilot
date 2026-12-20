"use client";

// PAGE-VOC（/voc）：买家之声（FLOW-VOC、REQ-OPS-002）。页头 → 筛选（时间、产品、市场）→ 产品、市场、售后、专题与分享四个页签；
// 点类别、突增、格子打开原文抽屉，原文里能标不符合；右上「分享汇总」把当前筛选下的脱敏汇总生成分享网页。
// 没手选时间时按页签取默认（售后最近整周，产品、市场近 4 周）；手选了的时间四个页签共用，加载中、出错、没数据时也能改；专题只在手选了时间（近几周或起止日）时按日期看，没选时看整个跟踪期。
// 换时间后新数据到之前，数据页签显示加载占位，不拿上一段时间的数字凑数；只换产品、市场时压暗上一组数据，期间不能看原文、不能分享。
// 组长只看负责店铺、管理员看本商户，员工进不来（页面按 dashboard.view 拦，服务端按角色再拦）。
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarXIcon, MessageSquareTextIcon, RotateCcwIcon, Share2Icon, StoreIcon } from "lucide-react";
import { useMemo, useState } from "react";
import type { Me } from "@/contracts/auth";
import { ErrorState, PageHeader, PageScroll } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { KbTabList } from "@/components/knowledge/kb-tab-list";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { VOC_NO_PRODUCT, type VocOverview, type VocTopic } from "@/contracts/voc";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { AftersaleTab } from "./aftersale-tab";
import { EvidenceSheet } from "./evidence-sheet";
import { MarketTab } from "./market-tab";
import { productInsights, useVocFacets } from "./facets-lib";
import { ProductFacets } from "./product-facets";
import { ProductTab } from "./product-tab";
import { ShareDialog, type ShareTarget } from "./share-dialog";
import { sharesQuery } from "./shares-panel";
import { TopicsPanel, topicsQuery } from "./topics-panel";
import { PanelSkeleton, ScopeTags, VocEmpty, VocPanel, VocSkeleton } from "./voc-parts";
import { NO_PRODUCT_LABEL, TAB_LABEL, VOC_TABS, defaultRangeName, namesOf, overviewQs, periodLabel, samePeriod, useVocParams, withoutInsights, type VocNames, type VocParams, type VocTab } from "./voc-lib";
import { dateText, dayCount, rangeName, rangeOf, tzOffset } from "./voc-range";
import { VocRangePicker } from "./voc-range-picker";

const ALL = "all";
/** 店铺范围不超过这么多字时整组不断行（如「全部店铺」），更长的照常换行 */
const SCOPE_NOWRAP = 12;

/** 页头说明里的天数、店铺范围、生成时间各算一组，整组留在同一行 */
const group = (text: string) => <span className="whitespace-nowrap">{text}</span>;

/** 概览数据连同它的查询串：屏上数据可能是上一次查询的，要知道它是哪段时间、带没带洞察 */
type Loaded = { qs: string; v: VocOverview };

export function VocClient({ me }: { me: Me }) {
  const tz = me.active.timezone;
  const params = useVocParams(tz);
  const { query, rangeError, weeksPinned } = params;
  const { tab, setTab: pickTab } = params;
  // 市场页签要带场景洞察，另三个页签不带
  const qs = overviewQs(query, tab === "market");
  const noShops = me.active.role === "lead" && me.active.shopIds?.length === 0;
  // 管理员能改类别交给哪个团队、把「其他」的聚类建议建成新类别；组长只看
  const canManage = me.active.role === "admin";
  const qc = useQueryClient();
  const data = useQuery({
    queryKey: ["voc", "overview", qs],
    queryFn: async (): Promise<Loaded> => ({ qs, v: await api.get<VocOverview>(`/api/v1/voc?${qs}`) }),
    // 别的页签已取过同一筛选带洞察的那份时直接用它（洞察多出来的部分不影响这几个页签），否则先留着上一次的
    placeholderData: (prev) => (tab === "market" ? undefined : qc.getQueryData<Loaded>(["voc", "overview", overviewQs(query, true)])) ?? keepPreviousData(prev),
    enabled: !noShops && !rangeError,
  });
  const loaded = rangeError ? undefined : data.data;
  // 产品页后三张统计卡的数字，和产品页三块面板共用同一份 API-VOC-020
  const facets = useVocFacets(query, tab === "product" && !noShops && !rangeError);
  // 屏上任意一份数据：页签条、产品与市场清单、专题页签用它，换筛选时不跟着闪
  const shown = loaded?.v;
  const names = useMemo(() => (shown ? namesOf(shown) : null), [shown]);
  // 同一段时间的数据：页头、分享、数据页签、原文只用它；换了时间还没到新数据时为空，显示加载占位
  const d = loaded && samePeriod(loaded.qs, qs) ? loaded.v : undefined;
  // 屏上是别的产品、市场的数据（新数据在路上）：压暗、不能点，也不能分享
  const switching = Boolean(loaded) && withoutInsights(loaded?.qs ?? "") !== withoutInsights(qs);
  // 市场页签要洞察：屏上那份没带洞察时显示占位，不能当成「没有洞察」
  const marketWaiting = tab === "market" && !new URLSearchParams(loaded?.qs ?? "").has("insights");
  // 指针或键盘焦点到页签条时先取专题与分享列表，切到「专题与分享」时多数情况已有内容
  const warmTopics = () => {
    void qc.prefetchQuery({ ...topicsQuery, staleTime: 30_000 });
    void qc.prefetchQuery({ ...sharesQuery, staleTime: 30_000 });
  };
  const [share, setShare] = useState<{ open: boolean; target: ShareTarget; key: number } | null>(null);
  const openShare = (target: ShareTarget) => setShare((s) => ({ open: true, target, key: (s?.key ?? 0) + 1 }));
  const range = query.from && query.to ? { from: query.from, to: query.to } : null;
  // 手选了时间（含点了和页签默认相同的周数）也算筛选过：给「恢复默认」；链接里的日期用不了时同样给
  const timeChosen = weeksPinned || Boolean(range) || Boolean(rangeError);
  const filtered = timeChosen || Boolean(query.productId) || Boolean(query.market);
  // 专题：手选了时间时只看和它重叠的部分，近几周按商户时区换成起止日；没选时看整个跟踪期
  const topicRange = weeksPinned || range ? rangeOf(query, tz) : null;
  // 时段：选了起止日按所选写，近几周按数据里的首尾日写（d 和筛选是同一段时间）
  const period = (v: VocOverview) => (range ? dateText(range) : periodLabel(v.weeks));
  const scopeText = (v: VocOverview, n: VocNames) => [period(v), query.productId && n.product(query.productId), query.market && n.market(query.market)].filter(Boolean).join(" · ");
  // 页头不重复筛选按钮上的日期：自选起止日写天数，再写店铺范围和生成时间（带商户时区）
  const facts = d ? (
    <>
      {range && <>{group(`共 ${dayCount(range)} 天 ·`)} </>}
      {d.scopeLabel.length <= SCOPE_NOWRAP ? group(`${d.scopeLabel} ·`) : `${d.scopeLabel}\u00a0·`}{" "}
      {group(`${inTz(d.generatedAt, tz, "MM-dd HH:mm")} 生成（商户时区 ${tzOffset(tz)}）`)}
    </>
  ) : (
    " "
  );
  const dataTab = tab !== "topics";
  const empty = d && d.totals.segments === 0 && d.totals.corrected === 0 && !(tab === "market" && d.insights?.totals.prevSceneSegments);
  // 只换产品、市场时新数据到之前仍显示上一组，压暗且不能点；后台定时刷新不动画面
  const stale = switching && dataTab;
  const hasFilters = !noShops;
  const reset = (
    <Button variant="outline" size="sm" onClick={params.resetFilter}>
      <RotateCcwIcon />
      恢复默认筛选
    </Button>
  );

  return (
    // 滚动容器向左多让 4px：贴左边的卡片投影不被它裁掉（VIS-022）
    <PageScroll className="-ml-1 pl-1">
      {/* 有筛选条时，手机上筛选与分享另起一块、两列等宽：时间占满一行，产品与市场一行，恢复默认与分享一行（没有恢复默认时分享占满）；桌面并入页头一行 */}
      <PageHeader title="买家之声" facts={noShops ? "组长只看负责店铺的买家之声" : facts} className={hasFilters ? "max-sm:*:last:w-full" : undefined}>
        <div className={hasFilters ? "grid w-full grid-cols-2 items-center gap-2 sm:contents" : "contents"}>
          {hasFilters && <Filters d={dataTab ? shown : undefined} names={names} params={params} tz={tz} filtered={filtered} timeChosen={timeChosen} topics={!dataTab} />}
          <Button variant="outline" className={cn(!filtered && "max-sm:col-span-2")} disabled={!d || !names || switching} onClick={() => d && names && !switching && openShare({ kind: "summary", query, period: period(d), scope: scopeText(d, names) })}>
            <Share2Icon />
            分享汇总
          </Button>
        </div>
      </PageHeader>
      {noShops ? (
        <VocPanel className="max-w-2xl">
          <VocEmpty icon={StoreIcon} title="你还没有负责的店铺" description="买家之声只统计你负责的店铺。请管理员在「团队」里给你分配店铺，分配后刷新这一页。" />
        </VocPanel>
      ) : rangeError ? (
        <VocPanel className="max-w-2xl">
          <VocEmpty icon={CalendarXIcon} title="链接里的日期用不了" description={`${rangeError}请在上方重新选时间，或恢复默认的${defaultRangeName(tab)}。`}>
            {reset}
          </VocEmpty>
        </VocPanel>
      ) : data.isError && !d ? (
        <VocPanel className="max-w-2xl">
          <ErrorState error={data.error} onRetry={() => data.refetch()} />
          {filtered && <div className="mt-3">{reset}</div>}
        </VocPanel>
      ) : !shown || !names ? (
        <VocSkeleton />
      ) : (
        <Tabs value={tab} onValueChange={(v) => pickTab(v as VocTab)} activationMode="manual" className="min-w-0 gap-4">
          <div className="min-w-0" onPointerEnter={warmTopics} onFocus={warmTopics}>
            <KbTabList label="买家之声" value={tab} tabs={VOC_TABS.map((value) => ({ value, label: TAB_LABEL[value] }))} />
          </div>
          <div className={cn("min-w-0 transition-opacity duration-(--semantic-motion-duration-fast) motion-reduce:transition-none", stale && "opacity-70")} aria-busy={stale || (dataTab && !d)} inert={stale}>
            {!dataTab ? null : !d ? (
              <PanelSkeleton rows={5} />
            ) : empty ? (
              <VocPanel className="max-w-2xl">
                <VocEmpty
                  icon={MessageSquareTextIcon}
                  title="这段时间没有已提取问题的会话段"
                  description={
                    d.totals.unextracted > 0
                      ? `${num(d.totals.unextracted)} 段还没提取问题：买家停止发言 30 分钟后由 AI 提取，约 10 分钟一轮。`
                      : "只统计买家发来消息、AI 已提取问题的会话段，不含达人会话和回补的历史会话。可以换一段更长的时间，或去掉产品、市场筛选。"
                  }
                >
                  <ScopeTags items={[rangeName(query, tz), query.productId ? names.product(query.productId) : "全部产品", query.market ? names.market(query.market) : "全部市场"]} />
                  {filtered && reset}
                </VocEmpty>
              </VocPanel>
            ) : (
              <>
                <TabsContent value="product">
                  <ProductTab d={d} names={names} query={query} onProduct={(id) => params.setFilter({ product: id })} onEvidence={params.openEvidence} canManageProducts={me.active.permissions.includes("products.manage")} canManage={canManage} insights={productInsights(facets.data)} insightPanels={<ProductFacets query={query} names={names} />} />
                </TabsContent>
                <TabsContent value="market">
                  {marketWaiting ? <PanelSkeleton rows={5} /> : <MarketTab d={d} names={names} query={query} onMarket={(code) => params.setFilter({ market: code })} onEvidence={params.openEvidence} />}
                </TabsContent>
                <TabsContent value="aftersale">
                  <AftersaleTab d={d} names={names} query={query} canManage={canManage} onEvidence={params.openEvidence} />
                </TabsContent>
              </>
            )}
            <TabsContent value="topics">
              <TopicsPanel
                me={me}
                d={shown}
                selected={params.topic}
                onSelect={params.setTopic}
                range={topicRange}
                onClearRange={() => params.setFilter({ weeks: null })}
                onShare={(t: VocTopic) => openShare({ kind: "topic", topic: t, scope: `${t.target.label}，${t.fromWeek} 起`, dated: Boolean(topicRange) })}
              />
            </TabsContent>
          </div>
        </Tabs>
      )}
      {d && names && <EvidenceSheet params={params} d={d} names={names} tz={tz} />}
      {share && <ShareDialog key={share.key} target={share.target} open={share.open} onOpenChange={(open) => setShare((s) => s && { ...s, open })} />}
    </PageScroll>
  );
}

/**
 * 筛选条：改筛选用 replace 写进 URL，刷新后保持。时间总在；产品、市场要等清单到了才出现，专题页签不用它们。
 * 链接里的产品、市场已不在清单时说明并给「恢复默认」
 */
function Filters({ d, names, params, tz, filtered, timeChosen, topics }: { d?: VocOverview; names: VocNames | null; params: VocParams; tz: string; filtered: boolean; timeChosen: boolean; topics: boolean }) {
  const { query } = params;
  const unknownProduct = d && query.productId && query.productId !== VOC_NO_PRODUCT && !d.filters.products.some((p) => p.id === query.productId) ? query.productId : null;
  const unknownMarket = d && query.market && !d.filters.markets.some((m) => m.code === query.market) ? query.market : null;
  return (
    <>
      <VocRangePicker query={query} tz={tz} invalid={Boolean(params.rangeError)} chosen={timeChosen} topics={topics} onChange={params.setFilter} />
      {d && names && (
        <>
          <Select value={query.productId ?? ALL} onValueChange={(v) => params.setFilter({ product: v === ALL ? null : v })}>
            <SelectTrigger aria-label="产品" className="max-sm:w-full sm:max-w-56 sm:min-w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>全部产品</SelectItem>
              {d.filters.products.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
              <SelectItem value={VOC_NO_PRODUCT}>{NO_PRODUCT_LABEL}</SelectItem>
              {unknownProduct && <SelectItem value={unknownProduct}>{names.product(unknownProduct)}（不在产品清单里）</SelectItem>}
            </SelectContent>
          </Select>
          <Select value={query.market ?? ALL} onValueChange={(v) => params.setFilter({ market: v === ALL ? null : v })}>
            <SelectTrigger aria-label="市场" className="max-sm:w-full sm:max-w-48 sm:min-w-28">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>全部市场</SelectItem>
              {d.filters.markets.map((m) => (
                <SelectItem key={m.code} value={m.code}>
                  {m.label}
                </SelectItem>
              ))}
              {unknownMarket && <SelectItem value={unknownMarket}>{unknownMarket}（范围里没有这个市场的店）</SelectItem>}
            </SelectContent>
          </Select>
        </>
      )}
      {filtered && (
        <Button variant="ghost" onClick={params.resetFilter}>
          <RotateCcwIcon />
          恢复默认
        </Button>
      )}
    </>
  );
}
