"use client";

// 「其他」的聚类建议（PAGE-VOC，FLOW-VOC）：「其他」占比比前 4 周高时，按「其他」里会话段的 AI 问题总结分组，列出建议名、段数和几条总结样例。
// 管理员可以把一组新建为问题类别（之后的提取才会用上，已提取的段不改）；组长只看。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, PlusIcon, SparklesIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorState, LoadingRows } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import type { IssueCategory } from "@/contracts/issues";
import type { VocClusterList, VocQuery } from "@/contracts/voc";
import { api, errorText } from "@/lib/api";
import { num } from "../dashboard/dashboard-lib";
import { VocEmpty } from "./voc-parts";
import { overviewQs } from "./voc-lib";

/** 每组最多列几条总结样例 */
const SAMPLES = 3;

export function ClusterDialog({ open, onOpenChange, query, canManage }: { open: boolean; onOpenChange: (open: boolean) => void; query: VocQuery; canManage: boolean }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[min(40rem,calc(100dvh-2rem))] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>「其他」的聚类建议</DialogTitle>
          <DialogDescription>
            按「其他」里会话的问题总结分组，同一组说的多半是同一类事。{canManage ? "哪组该单独成类，就新建为问题类别；之后提取问题时会用上，已提取的会话不改。" : "要新建问题类别请找管理员。"}
          </DialogDescription>
        </DialogHeader>
        {open && <Clusters qs={overviewQs(query)} canManage={canManage} />}
      </DialogContent>
    </Dialog>
  );
}

function Clusters({ qs, canManage }: { qs: string; canManage: boolean }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["voc", "clusters", qs], queryFn: () => api.get<VocClusterList>(`/api/v1/voc/clusters?${qs}`) });
  // 本次新建过的组：按钮换成「已新建」，不重复建
  const [created, setCreated] = useState<string[]>([]);
  const create = useMutation({
    mutationFn: (name: string) => api.post<IssueCategory>("/api/v1/issue-categories", { name }),
    onSuccess: (c, name) => {
      setCreated((xs) => [...xs, name]);
      toast.success(`已新建问题类别「${c.name}」`, { description: "之后提取问题时会用上，已提取的会话不改。" });
      qc.invalidateQueries({ queryKey: ["voc"] });
    },
    onError: (e) => toast.error(errorText(e)),
  });

  if (list.isError) return <ErrorState error={list.error} onRetry={() => list.refetch()} />;
  if (!list.data) return <LoadingRows rows={3} />;
  const { otherCount, items } = list.data;
  if (items.length === 0)
    return <VocEmpty icon={SparklesIcon} title="没有能归成一组的问题" description={`「其他」这段时间 ${num(otherCount)} 段，问题总结各说各的，暂时不用补类别。`} />;
  return (
    <div className="-mx-6 min-h-0 overflow-y-auto px-6">
      <p className="mb-2 text-xs text-muted-foreground tabular-nums">「其他」这段时间 {num(otherCount)} 段，分出 {items.length} 组</p>
      <ul className="grid divide-y divide-border">
        {items.map((it) => {
          const done = created.includes(it.name);
          const pending = create.isPending && create.variables === it.name;
          return (
            <li key={it.name} className="grid gap-2 py-3">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <p className="min-w-0 font-medium [overflow-wrap:anywhere]">
                  {it.name}
                  <span className="ms-2 text-xs font-normal text-muted-foreground tabular-nums">{num(it.count)} 段</span>
                </p>
                {canManage && (
                  <Button size="sm" variant="outline" disabled={done || create.isPending} onClick={() => create.mutate(it.name)}>
                    {pending ? <Spinner /> : done ? <CheckIcon aria-hidden /> : <PlusIcon aria-hidden />}
                    {done ? "已新建" : "新建为问题类别"}
                  </Button>
                )}
              </div>
              <ul className="grid gap-1 text-sm text-(--semantic-color-text-secondary)">
                {it.samples.slice(0, SAMPLES).map((s, i) => (
                  <li key={i} className="border-l-2 border-border pl-2 [overflow-wrap:anywhere]">
                    {s}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
