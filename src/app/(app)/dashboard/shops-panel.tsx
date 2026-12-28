"use client";

// 按店铺对比（API-DASH-010）：点店名整页只看这一家
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { PlatformBadge } from "@/components/common/platform-badge";
import { ErrorState } from "@/components/shell/page";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MIN_SAMPLE, type DashboardShops } from "@/contracts/dashboard";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Block, STACK_BELOW_LG, stackLabels } from "./board-parts";
import { RateCell } from "./dashboard-panels";
import { num, replyTime } from "./dashboard-lib";

const COLS = ["会话段", "人工首响平均", "12 小时回复率", "AI 独立解决率", "转人工率", "工单按时解决率"];

export function ShopsPanel({ qs, onPick }: { qs: string; onPick: (id: string) => void }) {
  const q = useQuery({ queryKey: ["dashboard-shops", qs], queryFn: () => api.get<DashboardShops>(`/api/v1/dashboard/shops${qs ? `?${qs}` : ""}`), placeholderData: keepPreviousData });
  return (
    <Block level={3} title="按店铺对比" description="点店名，整页只看这一家" hint={`算法与上方指标相同，只是按店铺拆开。比率的样本满 ${MIN_SAMPLE} 才计算。`}>
      {q.isError && !q.data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Skeleton className="h-56 w-full" />
      ) : (
        <div className={cn("@container -mx-2", q.isPlaceholderData && "opacity-70")}>
          <Table className={STACK_BELOW_LG} style={stackLabels(COLS)}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">店铺</TableHead>
                {COLS.map((c) => (
                  <TableHead key={c} scope="col" numeric>
                    {c}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.shops.map((s) => (
                <TableRow key={s.shopId} className="h-12">
                  <TableCell className="whitespace-normal">
                    <span className="flex items-center gap-2">
                      <PlatformBadge platform={s.platform} />
                      <button type="button" onClick={() => onPick(s.shopId)} className="focus-ring min-w-0 rounded-sm text-left [overflow-wrap:anywhere] text-(--semantic-color-text-link)">
                        {s.name}
                      </button>
                    </span>
                  </TableCell>
                  <TableCell numeric>{num(s.segments)}</TableCell>
                  <TableCell numeric>{replyTime(s.firstReplyAvgSec)}</TableCell>
                  <TableCell numeric>
                    <RateCell r={s.replied12h} />
                  </TableCell>
                  <TableCell numeric>
                    <RateCell r={s.aiResolved} />
                  </TableCell>
                  <TableCell numeric>
                    <RateCell r={s.handoffRate} />
                  </TableCell>
                  <TableCell numeric>
                    <RateCell r={s.ticketsOnTimeRate} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Block>
  );
}
