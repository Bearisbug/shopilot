"use client";

// 「专题与分享」里的月报（FLOW-VOC、REQ-OPS-002）：每月 1 日出上个月的一份，左边列出已出的月份，右边看选中的那份，内容和分享网页一样
// （按查看人负责的店铺现算）；「分享」把它按分享人的范围定格成分享网页，默认发给产品、市场团队。
// 选中的月份写进 URL（?month=YYYY-MM），和 ?topic=、?report= 互斥；站内通知的「去看」直达也用它。
import { useQuery } from "@tanstack/react-query";
import { CalendarRangeIcon, CheckIcon, Share2Icon } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ErrorState, HintIcon, LoadingRows } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { ShareView } from "@/components/voc/share-view";
import type { VocMonthlyList, VocShareView } from "@/contracts/voc";
import { api } from "@/lib/api";
import { ShareDialog } from "./share-dialog";
import { PanelHead, PanelSkeleton, STACKED_GROUP, VocPanel } from "./voc-parts";

/** 已出的月报列表的查询 */
export const monthlyQuery = { queryKey: ["voc", "monthly"], queryFn: () => api.get<VocMonthlyList>("/api/v1/voc/monthly") };

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** URL 上选中的月份：选一份进历史（push），清掉用 replace；做法同 useReportParam */
export function useMonthParam() {
  const params = useSearchParams();
  const pathname = usePathname();
  const raw = params.get("month");
  const write = (month: string | null, mode: "push" | "replace") => {
    const next = new URLSearchParams(window.location.search);
    if (month) next.set("month", month);
    else next.delete("month");
    const qs = next.toString();
    window.history[`${mode}State`](null, "", qs ? `${pathname}?${qs}` : pathname);
  };
  return { month: raw && MONTH.test(raw) ? raw : null, select: (m: string) => write(m, "push"), clear: () => write(null, "replace") };
}

/** 选中的一项：和跟踪专题、突增专题列表同一种模块色浅底加细线 */
const ITEM =
  "group state-layer focus-ring flex w-full items-center gap-2.5 rounded-md px-2 py-2.5 text-left aria-current:bg-(--semantic-color-dashboard-pink-soft) aria-current:inset-ring aria-current:inset-ring-(--semantic-color-dashboard-pink-strong) forced-colors:aria-current:not-focus-visible:outline-2 forced-colors:aria-current:not-focus-visible:-outline-offset-2 forced-colors:aria-current:not-focus-visible:outline-[Highlight]";

export function MonthlyListPanel({ selected, onSelect }: { selected: string | null; onSelect: (month: string) => void }) {
  const list = useQuery(monthlyQuery);
  const items = list.data?.items ?? [];
  return (
    <section aria-label="月报" className={STACKED_GROUP}>
      <PanelHead icon={CalendarRangeIcon} title="月报" />
      {list.isError && !list.data ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data ? (
        <LoadingRows rows={2} />
      ) : items.length === 0 ? (
        <p className="flex items-center gap-1 text-sm text-pretty text-muted-foreground">
          还没有月报
          <HintIcon label="月报什么时候出">每月 1 日出上个月的月报，出了会通知你，可以分享给产品、市场团队。</HintIcon>
        </p>
      ) : (
        <ul className="-mx-2 flex flex-col gap-1" aria-label="月报">
          {items.map((m) => (
            <li key={m.month}>
              <button type="button" onClick={() => onSelect(m.month)} aria-current={m.month === selected || undefined} className={ITEM}>
                <span className="min-w-0 flex-1 text-sm font-medium tabular-nums">{m.month} 月报</span>
                <CheckIcon aria-hidden className="hidden size-4 shrink-0 text-(--semantic-color-dashboard-pink-text) group-aria-current:block" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function MonthlyReportPanel({ month }: { month: string }) {
  const q = useQuery({ queryKey: ["voc", "monthly", month], queryFn: () => api.get<VocShareView>(`/api/v1/voc/monthly/${month}`) });
  const [share, setShare] = useState<{ open: boolean; key: number } | null>(null);
  if (q.isError && !q.data)
    return (
      <VocPanel>
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      </VocPanel>
    );
  if (!q.data) return <PanelSkeleton rows={6} />;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <PanelHead icon={CalendarRangeIcon} title={`${month} 月报`} description="按你负责的店铺算，下面就是分享出去后对方看到的内容。">
        <Button variant="outline" size="sm" onClick={() => setShare((x) => ({ open: true, key: (x?.key ?? 0) + 1 }))}>
          <Share2Icon />
          分享
        </Button>
      </PanelHead>
      <ShareView view={q.data} />
      {share && <ShareDialog key={share.key} target={{ kind: "monthly", month }} open={share.open} onOpenChange={(open) => setShare((x) => x && { ...x, open })} />}
    </div>
  );
}
