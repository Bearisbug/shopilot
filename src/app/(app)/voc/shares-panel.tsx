"use client";

// 「报告与分享」面板里已分享的链接（FLOW-VOC、REQ-OPS-002）：管理员看全商户的分享，组长只看自己建的；每条有类型、发给谁、打开次数，能复制链接、打开、停止分享。
// 停止分享走 POST /api/v1/voc/shares/{id}/revoke，停止后链接打不开，不能恢复。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CopyIcon, ExternalLinkIcon, LinkIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { MoreMenu } from "@/components/common/more-menu";
import { ErrorState, LoadingRows } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { VOC_SHARE_TO_LABEL, type VocShare, type VocShareList } from "@/contracts/voc";
import { api, errorText, newKey } from "@/lib/api";
import { inTz, relative } from "@/lib/format";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { copyLink } from "./share-dialog";
import { CellLabel, Clip, PanelHead, STACK, STACKED_GROUP } from "./voc-parts";

const KIND_LABEL = { summary: "汇总", topic: "跟踪专题", spike: "突增专题", monthly: "月报", brief: "周简报" } as const;
/** 已分享列表的查询 */
export const sharesQuery = { queryKey: ["voc", "shares"], queryFn: () => api.get<VocShareList>("/api/v1/voc/shares") };

export function SharesPanel({ tz, isAdmin }: { tz: string; isAdmin: boolean }) {
  const qc = useQueryClient();
  const list = useQuery(sharesQuery);
  const [revoking, setRevoking] = useState<VocShare | null>(null);
  const revoke = useMutation({
    mutationFn: (s: VocShare) => api.post<VocShare>(`/api/v1/voc/shares/${s.id}/revoke`, undefined, newKey()),
    onSuccess: (s) => {
      toast.success(`已停止分享「${s.title}」`, { description: "这个链接已经打不开了。" });
      setRevoking(null);
      qc.invalidateQueries({ queryKey: ["voc", "shares"] });
    },
    onError: (e) => {
      toast.error(errorText(e));
      setRevoking(null);
      qc.invalidateQueries({ queryKey: ["voc", "shares"] });
    },
  });

  return (
    <section aria-label="已分享的链接" className={cn(STACKED_GROUP, "@container")}>
      <PanelHead icon={LinkIcon} title="已分享的链接" description={`${isAdmin ? "本商户所有人生成的分享网页" : "你生成的分享网页"}。`} hint="周简报、汇总和月报在生成时定格；跟踪专题每次打开按最新数据重算；突增专题的数字停在专题生成时。" />
      {list.isError && !list.data ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data ? (
        <LoadingRows rows={3} />
      ) : list.data.items.length === 0 ? (
        <p className="text-sm text-pretty text-muted-foreground">还没有分享过。在页面右上角点「分享」，或在月报、专题里点分享，生成一个免登录的分享网页。</p>
      ) : (
        <Table className={STACK.table}>
          <TableHeader className={STACK.head}>
            <TableRow>
              <TableHead className="pl-0">标题</TableHead>
              <TableHead>类型</TableHead>
              <TableHead>发给谁</TableHead>
              <TableHead>创建</TableHead>
              <TableHead numeric>打开次数</TableHead>
              <TableHead className="pl-6">状态</TableHead>
              <TableHead className="pr-0 text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className={STACK.body}>
            {list.data.items.map((s) => (
              <TableRow key={s.id} className={cn(STACK.row, "@max-3xl:grid-cols-2 @sm:@max-3xl:grid-cols-3")}>
                <TableCell className="col-span-full pl-0 whitespace-normal @3xl:max-w-64 @3xl:min-w-40">
                  <Clip text={s.title} className="font-medium" />
                </TableCell>
                <TableCell>
                  <CellLabel>类型</CellLabel>
                  {KIND_LABEL[s.kind]}
                </TableCell>
                <TableCell className="text-sm whitespace-normal">
                  <CellLabel>发给谁</CellLabel>
                  {s.recipients?.length ? s.recipients.map((x) => VOC_SHARE_TO_LABEL[x]).join("、") : <span className="text-muted-foreground">没记</span>}
                </TableCell>
                <TableCell className="text-sm tabular-nums">
                  <CellLabel>创建</CellLabel>
                  {inTz(s.createdAt, tz, "yyyy-MM-dd HH:mm")}
                  {isAdmin && <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{s.createdBy ?? "已移除的成员"}</span>}
                </TableCell>
                <TableCell numeric>
                  <CellLabel>打开次数</CellLabel>
                  {num(s.views)}
                  {s.lastViewedAt && <span className="block text-xs text-muted-foreground">最近 {relative(s.lastViewedAt)}</span>}
                </TableCell>
                <TableCell className="@3xl:pl-6">
                  <CellLabel>状态</CellLabel>
                  {s.revokedAt ? (
                    <span className="text-sm text-muted-foreground tabular-nums">已停止 · {inTz(s.revokedAt, tz, "MM-dd")}</span>
                  ) : (
                    <Badge className="bg-(--semantic-color-feedback-success-soft) text-(--console-text-success)">有效</Badge>
                  )}
                </TableCell>
                <TableCell className="col-span-full pr-0 @max-3xl:empty:hidden">
                  {!s.revokedAt && (
                    <div className="flex flex-wrap justify-end gap-1 @max-3xl:-ml-2 @max-3xl:justify-start">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label={`复制「${s.title}」的链接`} onClick={() => copyLink(s.url)}>
                            <CopyIcon />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>复制链接</TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button asChild variant="ghost" size="icon-sm">
                            <a href={s.url} target="_blank" rel="noopener noreferrer" aria-label={`打开「${s.title}」的分享网页`}>
                              <ExternalLinkIcon />
                            </a>
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>打开分享网页</TooltipContent>
                      </Tooltip>
                      <MoreMenu label={`「${s.title}」更多操作`} actions={[{ label: "停止分享", destructive: true, run: () => setRevoking(s) }]} />
                    </div>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(o) => !o && !revoke.isPending && setRevoking(null)}
        title={`停止分享「${revoking?.title ?? ""}」？`}
        desc="停止后这个链接打不开，对方会看到「分享已停止」。停止后不能恢复，要再给人看就重新分享一次。"
        confirmText="停止分享"
        destructive
        pending={revoke.isPending}
        onConfirm={() => revoking && revoke.mutate(revoking)}
      />
    </section>
  );
}
