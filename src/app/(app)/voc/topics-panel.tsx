"use client";

// 「专题与分享」页签（PAGE-VOC，FLOW-VOC）：左边是跟踪专题列表与新建入口，右边是选中专题的逐周报告；下面是已分享的网页。
// 选中的专题写进 URL（?topic=），没选时默认看第一个；链接里的专题不存在时回到第一个并说明。
import { useQuery } from "@tanstack/react-query";
import { PlusIcon, TelescopeIcon } from "lucide-react";
import { useState } from "react";
import { EmptyState, ErrorState, LoadingRows, Panel } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Me } from "@/contracts/auth";
import type { VocOverview, VocTopic, VocTopicList } from "@/contracts/voc";
import { api } from "@/lib/api";
import { SharesPanel } from "./shares-panel";
import { NewTopicDialog } from "./topic-dialog";
import { TARGET_KIND_LABEL, TopicReportPanel } from "./topic-report";

export function TopicsPanel({ me, d, selected, onSelect, onShare }: { me: Me; d: VocOverview; selected: string | null; onSelect: (id: string) => void; onShare: (t: VocTopic) => void }) {
  const tz = me.active.timezone;
  const isAdmin = me.active.role === "admin";
  const list = useQuery({ queryKey: ["voc", "topics"], queryFn: () => api.get<VocTopicList>("/api/v1/voc/topics") });
  const [creating, setCreating] = useState(false);
  const items = list.data?.items ?? [];
  const found = items.find((t) => t.id === selected);
  const current = found ?? items[0];

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <Panel className="flex min-w-0 flex-col gap-3 p-3">
          <div className="flex items-center justify-between gap-2 px-2 pt-1">
            <h2 className="text-lg font-semibold">跟踪专题</h2>
            <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
              <PlusIcon />
              新建
            </Button>
          </div>
          {list.isError && !list.data ? (
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          ) : !list.data ? (
            <LoadingRows rows={3} />
          ) : items.length === 0 ? (
            <p className="px-2 pb-2 text-sm text-muted-foreground">还没有跟踪专题。新品上市、某类问题或某个市场要持续看时，建一个专题，每周一自动加上上一周。</p>
          ) : (
            <ul className="flex flex-col gap-1" aria-label="跟踪专题">
              {items.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(t.id)}
                    aria-current={t.id === current?.id || undefined}
                    className="state-layer focus-ring flex w-full flex-col gap-1 rounded-md px-2 py-2.5 text-left aria-current:bg-(--semantic-color-surface-selected)"
                  >
                    <span className="flex min-w-0 items-start gap-2">
                      <span className="line-clamp-2 min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]">{t.title}</span>
                      {t.stoppedAt && (
                        <Badge variant="secondary" className="shrink-0">
                          已结束
                        </Badge>
                      )}
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
                      {TARGET_KIND_LABEL[t.target.kind]}：{t.target.label} · {t.fromWeek} 起
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <div className="flex min-w-0 flex-col gap-3">
          {selected && list.data && !found && current && <p className="text-sm text-muted-foreground">链接里的专题不存在或已删除，显示的是「{current.title}」。</p>}
          {current ? (
            <TopicReportPanel key={current.id} id={current.id} tz={tz} onShare={onShare} />
          ) : (
            list.data && (
              <Panel>
                <EmptyState
                  icon={TelescopeIcon}
                  title="建一个专题开始跟踪"
                  description="选一个产品、问题类别或市场，从某一周起逐周看问题段数和构成；要发给产品、市场团队时生成分享链接。"
                  action={
                    <Button variant="outline" onClick={() => setCreating(true)}>
                      <PlusIcon />
                      新建跟踪专题
                    </Button>
                  }
                />
              </Panel>
            )
          )}
        </div>
      </div>
      <SharesPanel tz={tz} isAdmin={isAdmin} />
      <NewTopicDialog open={creating} onOpenChange={setCreating} d={d} tz={tz} onCreated={(t) => onSelect(t.id)} />
    </div>
  );
}
