"use client";

// PAGE-VOC（/voc）：买家之声（FLOW-VOC、REQ-OPS-002）。页头 → 筛选（时段、产品、市场）→ 产品、市场、售后、专题与分享四个页签；
// 点类别、突增、格子打开原文抽屉，原文里能标不符合；右上「分享汇总」把当前筛选下的脱敏汇总生成分享网页。
// 组长只看负责店铺、管理员看本商户，员工进不来（页面按 dashboard.view 拦，服务端按角色再拦）。
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageSquareTextIcon, RotateCcwIcon, Share2Icon, StoreIcon } from "lucide-react";
import { useMemo, useState } from "react";
import type { Me } from "@/contracts/auth";
import { ErrorState, PageHeader, PageScroll } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { KbTabList } from "@/components/knowledge/kb-tab-list";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { VOC_DEFAULT_WEEKS, VOC_NO_PRODUCT, VOC_WEEK_OPTIONS, type VocOverview, type VocTopic } from "@/contracts/voc";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { AftersaleTab } from "./aftersale-tab";
import { EvidenceSheet } from "./evidence-sheet";
import { MarketTab } from "./market-tab";
import { ProductTab } from "./product-tab";
import { ShareDialog, type ShareTarget } from "./share-dialog";
import { sharesQuery } from "./shares-panel";
import { TopicsPanel, topicsQuery } from "./topics-panel";
import { ScopeTags, VocEmpty, VocPanel, VocSkeleton } from "./voc-parts";
import { NO_PRODUCT_LABEL, TAB_LABEL, VOC_TABS, namesOf, overviewQs, periodLabel, useVocParams, type VocNames, type VocParams, type VocTab } from "./voc-lib";

const ALL = "all";

/** 页头说明里的日期范围、周数、生成时间各算一组，整组留在同一行；店铺范围长短不定，照常换行 */
const group = (text: string) => <span className="whitespace-nowrap">{text}</span>;

export function VocClient({ me }: { me: Me }) {
  const params = useVocParams();
  const { query } = params;
  const { tab, setTab: pickTab } = params;
  const qs = overviewQs(query);
  const noShops = me.active.role === "lead" && me.active.shopIds?.length === 0;
  const data = useQuery({ queryKey: ["voc", "overview", qs], queryFn: () => api.get<VocOverview>(`/api/v1/voc?${qs}`), placeholderData: keepPreviousData, enabled: !noShops });
  const d = data.data;
  const names = useMemo(() => (d ? namesOf(d) : null), [d]);
  const tz = me.active.timezone;
  const qc = useQueryClient();
  // 指针或键盘焦点到页签条时先取专题与分享列表，切到「专题与分享」时多数情况已有内容
  const warmTopics = () => {
    void qc.prefetchQuery({ ...topicsQuery, staleTime: 30_000 });
    void qc.prefetchQuery({ ...sharesQuery, staleTime: 30_000 });
  };
  const [share, setShare] = useState<{ open: boolean; target: ShareTarget; key: number } | null>(null);
  const openShare = (target: ShareTarget) => setShare((s) => ({ open: true, target, key: (s?.key ?? 0) + 1 }));
  const filtered = query.weeks !== VOC_DEFAULT_WEEKS || Boolean(query.productId) || Boolean(query.market);
  const scopeText = (v: VocOverview, n: VocNames) => [periodLabel(v.weeks), query.productId && n.product(query.productId), query.market && n.market(query.market)].filter(Boolean).join(" · ");
  const facts = d ? (
    <>
      {group(periodLabel(d.weeks))}
      {group(`（最近 ${d.weeks.length} 个完整周）·`)}
      {` ${d.scopeLabel} · `}
      {group(`${inTz(d.generatedAt, tz, "MM-dd HH:mm")} 生成`)}
    </>
  ) : (
    " "
  );
  const dataTab = tab !== "topics";
  const empty = d && d.totals.segments === 0 && d.totals.corrected === 0;
  // 换筛选后新数据到达前仍显示上一组数据，此时压暗；后台定时刷新不动画面
  const stale = data.isPlaceholderData && dataTab;
  const hasFilters = Boolean(d && names && dataTab);
  const reset = (
    <Button variant="outline" size="sm" onClick={params.resetFilter}>
      <RotateCcwIcon />
      恢复默认筛选
    </Button>
  );

  return (
    // 滚动容器向左多让 4px：贴左边的卡片投影不被它裁掉（VIS-022）
    <PageScroll className="-ml-1 pl-1">
      {/* 有筛选条时，手机上筛选与分享另起一行、排成两列等宽的格子；桌面并入页头一行 */}
      <PageHeader title="买家之声" facts={noShops ? "组长只看负责店铺的买家之声" : facts} className={hasFilters ? "max-sm:*:last:w-full" : undefined}>
        <div className={hasFilters ? "grid w-full grid-cols-2 items-center gap-2 sm:contents" : "contents"}>
          {d && names && dataTab && <Filters d={d} names={names} params={params} filtered={filtered} />}
          <Button variant="outline" className="max-sm:last:odd:col-span-2" disabled={!d || !names} onClick={() => d && names && openShare({ kind: "summary", query, period: periodLabel(d.weeks), scope: scopeText(d, names) })}>
            <Share2Icon />
            分享汇总
          </Button>
        </div>
      </PageHeader>
      {noShops ? (
        <VocPanel className="max-w-2xl">
          <VocEmpty icon={StoreIcon} title="你还没有负责的店铺" description="买家之声只统计你负责的店铺。请管理员在「团队」里给你分配店铺，分配后刷新这一页。" />
        </VocPanel>
      ) : data.isError && !d ? (
        <VocPanel className="max-w-2xl">
          <ErrorState error={data.error} onRetry={() => data.refetch()} />
        </VocPanel>
      ) : !d || !names ? (
        <VocSkeleton />
      ) : (
        <Tabs value={tab} onValueChange={(v) => pickTab(v as VocTab)} activationMode="manual" className="min-w-0 gap-4">
          <div className="min-w-0" onPointerEnter={warmTopics} onFocus={warmTopics}>
            <KbTabList label="买家之声" value={tab} tabs={VOC_TABS.map((value) => ({ value, label: TAB_LABEL[value] }))} />
          </div>
          <div className={cn("min-w-0 transition-opacity duration-(--semantic-motion-duration-fast) motion-reduce:transition-none", stale && "opacity-70")} aria-busy={stale}>
            {dataTab && empty ? (
              <VocPanel className="max-w-2xl">
                <VocEmpty
                  icon={MessageSquareTextIcon}
                  title="这段时间没有已提取问题的会话段"
                  description={
                    d.totals.unextracted > 0
                      ? `${num(d.totals.unextracted)} 段还没提取问题：买家停止发言 30 分钟后由 AI 提取，约 10 分钟一轮。`
                      : "只统计买家发来消息、AI 已提取问题的会话段，不含达人会话和回补的历史会话。可以把统计时段换成 12 周，或去掉产品、市场筛选。"
                  }
                >
                  <ScopeTags items={[`最近 ${query.weeks} 周`, query.productId ? names.product(query.productId) : "全部产品", query.market ? names.market(query.market) : "全部市场"]} />
                  {filtered && reset}
                </VocEmpty>
              </VocPanel>
            ) : (
              <>
                <TabsContent value="product">
                  <ProductTab d={d} names={names} query={query} onProduct={(id) => params.setFilter({ product: id })} onEvidence={params.openEvidence} canManageProducts={me.active.permissions.includes("products.manage")} />
                </TabsContent>
                <TabsContent value="market">
                  <MarketTab d={d} names={names} query={query} onMarket={(code) => params.setFilter({ market: code })} />
                </TabsContent>
                <TabsContent value="aftersale">
                  <AftersaleTab d={d} names={names} onEvidence={params.openEvidence} />
                </TabsContent>
              </>
            )}
            <TabsContent value="topics">
              <TopicsPanel me={me} d={d} selected={params.topic} onSelect={params.setTopic} onShare={(t: VocTopic) => openShare({ kind: "topic", topic: t, scope: `${t.target.label}，${t.fromWeek} 起` })} />
            </TabsContent>
          </div>
        </Tabs>
      )}
      {d && names && <EvidenceSheet params={params} d={d} names={names} tz={tz} />}
      {share && <ShareDialog key={share.key} target={share.target} open={share.open} onOpenChange={(open) => setShare((s) => s && { ...s, open })} />}
    </PageScroll>
  );
}

/** 筛选条：改筛选用 replace 写进 URL，刷新后保持；链接里的产品、市场已不在清单时说明并给「恢复默认」 */
function Filters({ d, names, params, filtered }: { d: VocOverview; names: VocNames; params: VocParams; filtered: boolean }) {
  const { query } = params;
  const unknownProduct = query.productId && query.productId !== VOC_NO_PRODUCT && !d.filters.products.some((p) => p.id === query.productId) ? query.productId : null;
  const unknownMarket = query.market && !d.filters.markets.some((m) => m.code === query.market) ? query.market : null;
  return (
    <>
      <Select value={String(query.weeks)} onValueChange={(v) => params.setFilter({ weeks: Number(v) })}>
        <SelectTrigger aria-label="统计时段" className="tabular-nums max-sm:w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {VOC_WEEK_OPTIONS.map((n) => (
            <SelectItem key={n} value={String(n)}>
              最近 {n} 周
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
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
      {filtered && (
        <Button variant="ghost" onClick={params.resetFilter}>
          <RotateCcwIcon />
          恢复默认
        </Button>
      )}
    </>
  );
}
