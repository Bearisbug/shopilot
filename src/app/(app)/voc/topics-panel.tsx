"use client";

// 跟进视图里的「持续关注」（原跟踪专题，PAGE-VOC、FLOW-VOC）：盯着一个产品、一类问题或一个市场，从某一周起每周一自动加上上一周。
// 这里只列专题和新建入口；点一个专题，在「报告与分享」面板里看它的报告（地址带 ?panel=reports&topic=）。
import { useQuery } from "@tanstack/react-query";
import { ChevronRightIcon, GlobeIcon, ListChecksIcon, PackageIcon, PlusIcon, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { EmptyState, ErrorState, LoadingRows, Section } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { VocOverview, VocTopicList, VocTopicTarget } from "@/contracts/voc";
import { api } from "@/lib/api";
import { NewTopicDialog } from "./topic-dialog";
import { TARGET_KIND_LABEL } from "./topic-report";

/** 跟踪专题列表的查询 */
export const topicsQuery = { queryKey: ["voc", "topics"], queryFn: () => api.get<VocTopicList>("/api/v1/voc/topics") };

/** 专题按跟踪对象配图标 */
const KIND_ICON: Record<VocTopicTarget["kind"], LucideIcon> = { product: PackageIcon, category: ListChecksIcon, market: GlobeIcon };

export function TopicsPanel({ d, tz, onSelect }: { d: VocOverview; tz: string; /** 打开一个专题的报告 */ onSelect: (id: string) => void }) {
  const list = useQuery(topicsQuery);
  const [creating, setCreating] = useState(false);
  const items = list.data?.items ?? [];
  const add = (
    <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
      <PlusIcon />
      关注
    </Button>
  );
  return (
    <Section id="voc-watch" title="持续关注" description="原来的跟踪专题：盯着一个产品、一类问题或一个市场，从某一周起每周一自动加上上一周。" actions={items.length > 0 ? add : undefined}>
      {list.isError && !list.data ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data ? (
        <LoadingRows rows={2} />
      ) : items.length === 0 ? (
        <EmptyState size="row" icon={PackageIcon} title="还没有持续关注的对象。新品上市、某类问题或某个市场要一直盯着时加一个。" action={add} />
      ) : (
        <ul className="-mx-2 grid grid-cols-1 gap-x-group gap-y-1 sm:grid-cols-2 xl:grid-cols-3" aria-label="持续关注">
          {items.map((t) => {
            const KindIcon = KIND_ICON[t.target.kind];
            return (
              <li key={t.id} className="min-w-0">
                <button type="button" onClick={() => onSelect(t.id)} aria-label={`看「${t.title}」的报告`} className="state-layer focus-ring flex w-full items-center gap-2.5 rounded-md px-2 py-2.5 text-left">
                  <KindIcon aria-hidden className="size-4 shrink-0 text-(--semantic-color-text-secondary)" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 truncate text-sm font-medium">{t.title}</span>
                      {t.stoppedAt && (
                        <Badge variant="secondary" className="shrink-0">
                          已结束
                        </Badge>
                      )}
                    </span>
                    <span className="truncate text-xs text-muted-foreground tabular-nums">
                      {TARGET_KIND_LABEL[t.target.kind]}：{t.target.label} · {t.fromWeek.slice(5)} 起
                    </span>
                  </span>
                  <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-(--semantic-color-text-secondary)" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <NewTopicDialog open={creating} onOpenChange={setCreating} d={d} tz={tz} onCreated={(t) => onSelect(t.id)} />
    </Section>
  );
}
