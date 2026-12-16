"use client";

// 市场页签的「活动与咨询的突增」（PAGE-VOC，FLOW-VOC、REQ-OPS-002）：沿用概览里按完整周算的突增，只列名称含「商品咨询」「活动」「优惠」的问题类别
// （默认类别「商品咨询（库存、规格、价格）」「优惠与活动」；按名称认，改名后不含这些词的类别不列）。点「看原文」进最近一周这一格的原文。
import { MegaphoneIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { VOC_SPIKE, type VocOverview, type VocSpike } from "@/contracts/voc";
import { num } from "../dashboard/dashboard-lib";
import { Clip, PanelHead, SpikeTag, VocPanel } from "./voc-parts";
import type { Evidence, VocNames } from "./voc-lib";
import { weekEnd, lastFullWeek } from "./voc-range";

const MARKET_CATEGORY = /商品咨询|商品諮詢|活动|活動|优惠|優惠/u;

export function ActivitySpikes({ d, names, onEvidence }: { d: VocOverview; names: VocNames; onEvidence: (e: Evidence) => void }) {
  const lastIndex = d.spikeWeekIndex ?? lastFullWeek(d.weeks);
  const last = d.weeks[lastIndex];
  const label = (s: VocSpike) => `${names.category(s.categoryId)}（${s.productId ? names.product(s.productId) : "全部产品"}）`;
  const list = d.spikes.filter((s) => MARKET_CATEGORY.test(names.category(s.categoryId))).sort((a, b) => (a.state === b.state ? b.count - a.count : a.state === "confirm" ? -1 : 1));
  return (
    <VocPanel className="@container">
      <PanelHead
        icon={MegaphoneIcon}
        title="活动与咨询的突增"
        description={
          last
            ? `${last.start} 至 ${weekEnd(last)}，至少 ${VOC_SPIKE.minCount} 段且达到此前 ${VOC_SPIKE.baseline} 周平均的 ${VOC_SPIKE.multiple} 倍。`
            : "仅比较周一至周日已经结束的完整周。"
        }
      />
      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground">{last ? "该周商品咨询和优惠活动没有突增。" : "选一段包含完整周的时间再看。"}</p>
      ) : (
        <ul className="-my-3 grid grid-cols-1 gap-x-8 @4xl:grid-cols-2" aria-label="活动与咨询的突增">
          {list.map((s) => (
            <li key={`${s.categoryId}:${s.productId ?? "*"}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border py-3 first:border-t-0 @4xl:[&:nth-child(2)]:border-t-0">
              <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
                <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                  <SpikeTag state={s.state} />
                  <Clip text={label(s)} />
                </span>
                <span className="text-xs text-pretty text-muted-foreground tabular-nums">
                  最近一周 <span className="font-medium text-foreground">{num(s.count)}</span> 段，前 {VOC_SPIKE.baseline} 周平均 {s.base} 段
                </span>
              </div>
              <Button variant="outline" size="sm" aria-label={`看「${label(s)}」最近一周的原文`} onClick={() => onEvidence({ categoryId: s.categoryId, productId: s.productId ?? undefined, week: lastIndex })}>
                看原文
              </Button>
            </li>
          ))}
        </ul>
      )}
    </VocPanel>
  );
}
