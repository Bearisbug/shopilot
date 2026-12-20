"use client";

// 「专题与分享」里的突增专题列表（FLOW-VOC）：组长在产品、市场、售后页从一条确认的突增生成，按生成时的数字定稿。
// 选中的专题写进 URL（?report=），和跟踪专题的 ?topic= 互斥：选了突增专题右边看它，再点跟踪专题时去掉 report。
import { useQuery } from "@tanstack/react-query";
import { CheckIcon, FileTextIcon } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { ErrorState, HintIcon, LoadingRows } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { VOC_TEAM_LABEL, type VocSpikeReportList } from "@/contracts/voc";
import { api } from "@/lib/api";
import { num } from "../dashboard/dashboard-lib";
import { DraftTag, PanelHead, STACKED_GROUP } from "./voc-parts";

/** 突增专题列表的查询 */
export const reportsQuery = { queryKey: ["voc", "reports"], queryFn: () => api.get<VocSpikeReportList>("/api/v1/voc/reports") };

const UUID = /^[0-9a-f-]{36}$/i;

/** URL 上选中的突增专题：选一份进历史（push），清掉用 replace；从当前地址改，前后两次改地址不会互相覆盖 */
export function useReportParam() {
  const params = useSearchParams();
  const pathname = usePathname();
  const raw = params.get("report");
  const write = (id: string | null, mode: "push" | "replace") => {
    const next = new URLSearchParams(window.location.search);
    if (id) next.set("report", id);
    else next.delete("report");
    const qs = next.toString();
    window.history[`${mode}State`](null, "", qs ? `${pathname}?${qs}` : pathname);
  };
  return { report: raw && UUID.test(raw) ? raw : null, select: (id: string) => write(id, "push"), clear: () => write(null, "replace") };
}

/** 选中的一项：和跟踪专题列表同一种模块色浅底加细线 */
const ITEM =
  "group state-layer focus-ring flex w-full items-start gap-2.5 rounded-md px-2 py-2.5 text-left aria-current:bg-(--semantic-color-dashboard-pink-soft) aria-current:inset-ring aria-current:inset-ring-(--semantic-color-dashboard-pink-strong) forced-colors:aria-current:not-focus-visible:outline-2 forced-colors:aria-current:not-focus-visible:-outline-offset-2 forced-colors:aria-current:not-focus-visible:outline-[Highlight]";

export function SpikeReportsPanel({ selected, onSelect }: { selected: string | null; onSelect: (id: string) => void }) {
  const list = useQuery(reportsQuery);
  const items = list.data?.items ?? [];
  return (
    <section aria-label="突增专题" className={STACKED_GROUP}>
      <PanelHead icon={FileTextIcon} title="突增专题" />
      {list.isError && !list.data ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data ? (
        <LoadingRows rows={2} />
      ) : items.length === 0 ? (
        <p className="flex items-center gap-1 text-sm text-pretty text-muted-foreground">
          还没有专题分析
          <HintIcon label="怎么生成专题分析">组长在产品、市场、售后页选一条确认的突增，点「出专题分析」生成。</HintIcon>
        </p>
      ) : (
        <ul className="-mx-2 flex flex-col gap-1" aria-label="突增专题">
          {items.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => onSelect(r.id)} aria-current={r.id === selected || undefined} className={ITEM}>
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex min-w-0 items-start gap-2">
                    <span className="line-clamp-2 min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]">{r.title}</span>
                    {r.status === "final" ? (
                      <Badge variant="secondary" className="shrink-0">
                        已定稿
                      </Badge>
                    ) : (
                      <DraftTag className="shrink-0" />
                    )}
                    <CheckIcon aria-hidden className="mt-0.5 hidden size-4 shrink-0 text-(--semantic-color-dashboard-pink-text) group-aria-current:block" />
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
                    <span className="whitespace-nowrap">{r.week} 那周</span> · {r.state === "confirm" ? "确认" : "观察"}
                    {r.ratio !== null && <> · {r.ratio.toFixed(1)} 倍</>} · {num(r.count)} 段 · 交给{VOC_TEAM_LABEL[r.team]}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
