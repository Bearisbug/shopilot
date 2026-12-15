"use client";

// PAGE-TICKETS-BOARD（/tickets/board）：四列看板；平台驱动卡片带锁、没有改状态菜单（REQ-TKT-003、API-TKT-001 view=board、API-TKT-004）。
// 版面：列直接排在页面底色上，只有工单卡是白底；没有工单的列只剩列头和一句说明，不画空框。
import { useQuery } from "@tanstack/react-query";
import { AlertTriangleIcon, CircleCheckIcon, LockIcon, MoreHorizontalIcon } from "lucide-react";
import Link from "next/link";
import type { Me } from "@/contracts/auth";
import { TYPE_LABEL, WAITING_LABEL, type BoardColumn, type TicketBoard, type TicketItem, type TicketStatus } from "@/contracts/tickets";
import { PlatformBadge } from "@/components/common/platform-badge";
import { ErrorState, LoadingRows, PageScroll } from "@/components/shell/page";
import { AssigneeCell, DUE_SOURCE_LABEL, DueBar, DueStatus, STATUS_ICON, STATUS_TONE, TYPE_ICON, isPendingCancel, remaining } from "@/components/tickets/ticket-ui";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { ticketDescriptionText } from "@/lib/ticket-text";
import { cn } from "@/lib/utils";
import { STATUS_OPTIONS, TicketsFrame, ticketsPoll, useChangeStatus } from "../tickets-shared";

type ColKey = keyof TicketBoard["columns"];

export function BoardClient({ me }: { me: Me }) {
  const board = useQuery({ queryKey: ["tickets", "board"], queryFn: () => api.get<TicketBoard>("/api/v1/tickets?view=board"), refetchInterval: ticketsPoll });
  const d = board.data;
  const now = board.dataUpdatedAt;
  const cols: Array<{ key: ColKey; title: string; desc: string; status: TicketStatus }> = [
    { key: "open", title: "待处理", desc: "已建单，还没人动", status: "open" },
    { key: "in_progress", title: "处理中", desc: "负责人正在处理", status: "in_progress" },
    { key: "waiting", title: "等待中", desc: "角标写明在等谁", status: "waiting" },
    { key: "resolved_today", title: "今日已解决", desc: d?.autoCloseDays ? `${d.autoCloseDays} 天后自动转已关闭` : "不自动关闭", status: "resolved" },
  ];
  return (
    <PageScroll>
      <TicketsFrame stats={d?.stats} loading={!d && !board.isError}>
        {board.isError && !d ? (
          <ErrorState error={board.error} onRetry={() => board.refetch()} />
        ) : !d ? (
          <div className="mt-4">
            <LoadingRows />
          </div>
        ) : (
          <>
            <p className="mt-3 mb-4 flex items-start gap-1.5 text-xs text-balance text-muted-foreground">
              <LockIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              带锁的卡片由平台事件推进，不能手动改状态；其余卡片用右上角菜单改状态
            </p>
            <div className="grid grid-cols-1 items-start gap-x-4 gap-y-6 md:grid-cols-2 xl:grid-cols-4">
              {cols.map((c) => (
                <Column key={c.key} col={d.columns[c.key]} title={c.title} desc={c.desc} status={c.status} resolved={c.key === "resolved_today"} now={now} tz={me.active.timezone} />
              ))}
            </div>
          </>
        )}
      </TicketsFrame>
    </PageScroll>
  );
}

function Column({ col, title, desc, status, resolved, now, tz }: { col: BoardColumn; title: string; desc: string; status: TicketStatus; resolved: boolean; now: number; tz: string }) {
  const rest = col.count - col.items.length;
  const Icon = STATUS_ICON[status];
  return (
    <div className="flex min-w-0 flex-col gap-3" role="group" aria-label={`${title}，${col.count} 张`}>
      <div className="flex items-start gap-2.5 border-b border-border pb-3">
        <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-sm", STATUS_TONE[status])} aria-hidden="true">
          <Icon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <h2 className="text-base leading-6 font-semibold">{title}</h2>
            <span className="text-sm text-muted-foreground tabular-nums">{col.count}</span>
          </div>
          <p className="text-xs text-balance text-muted-foreground">{desc}</p>
        </div>
      </div>
      {col.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{resolved ? "今天还没有解决的工单" : "没有工单"}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {col.items.map((t) => (
            <li key={t.id}>
              <Card t={t} resolved={resolved} now={now} tz={tz} />
            </li>
          ))}
        </ul>
      )}
      {rest > 0 && (
        <Link href={`/tickets?status=${status}`} className="focus-ring self-start rounded-sm text-xs font-semibold text-(--semantic-color-text-link) underline-offset-4 hover:underline max-md:py-3">
          还有 {rest} 张，在列表查看
        </Link>
      )}
    </div>
  );
}

function Card({ t, resolved, now, tz }: { t: TicketItem; resolved: boolean; now: number; tz: string }) {
  const change = useChangeStatus();
  const r = remaining(t.dueAt, now);
  const options = STATUS_OPTIONS.filter((o) => !(o.status === t.status && (o.waitingOn ?? null) === t.waitingOn));
  const TypeIcon = TYPE_ICON[t.type];
  return (
    // 整张卡可点：工单号链接的 ::before 铺满卡片，锁和菜单是定位元素，叠在它上面照常操作
    <article className="state-layer flex flex-col gap-2 rounded-(--semantic-radius-lg) bg-card p-3 shadow-(--aui-shadow-card)" aria-busy={change.isPending || undefined}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Link href={`/tickets/${t.id}`} className="focus-ring rounded-sm text-sm font-semibold tabular-nums before:absolute before:inset-0 before:rounded-(--semantic-radius-lg)">
            {t.number}
          </Link>
          {isPendingCancel(t) ? (
            <p className="flex items-center gap-1 text-xs font-semibold text-(--semantic-color-feedback-warning)" title={t.platformStatus ?? undefined}>
              <AlertTriangleIcon className="size-3.5 shrink-0" aria-hidden />
              取消申请待处理
            </p>
          ) : (
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <TypeIcon className="size-3.5 shrink-0" aria-hidden />
              {TYPE_LABEL[t.type]}
            </p>
          )}
        </div>
        {resolved ? null : t.platformDriven ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span role="img" tabIndex={0} className="focus-ring relative flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground" aria-label="平台驱动，不能手动改状态">
                <LockIcon className="size-4" aria-hidden />
              </span>
            </TooltipTrigger>
            <TooltipContent>由平台事件推进，不能手动改状态</TooltipContent>
          </Tooltip>
        ) : (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" className="max-md:-mt-2 max-md:-mr-2 max-md:size-11" aria-label={`${t.number} 改状态`} disabled={change.isPending}>
                <MoreHorizontalIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel className="text-xs text-muted-foreground">改状态</DropdownMenuLabel>
              {options.map((o) => (
                <DropdownMenuItem key={`${o.status}-${o.waitingOn ?? ""}`} onSelect={() => change.mutate({ ticket: t, status: o.status, waitingOn: o.waitingOn })}>
                  {o.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{t.buyerName ?? ticketDescriptionText(t.description) ?? TYPE_LABEL[t.type]}</p>
        <p className="mt-1 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <PlatformBadge platform={t.shop.platform} market={t.shop.market} />
          <span className="truncate">{t.shop.name}</span>
        </p>
      </div>
      {resolved ? (
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-(--semantic-color-feedback-success) tabular-nums">
          <span className="inline-flex items-center gap-1">
            <CircleCheckIcon className="size-3.5 shrink-0" aria-hidden />
            {t.platformDriven && t.phase ? t.phase : "已解决"}
          </span>
          {inTz(t.resolvedAt, tz, "HH:mm")}
        </p>
      ) : r ? (
        <div className="flex flex-col gap-1.5">
          <DueBar ticket={t} now={now} className="max-w-none" />
          <p className="flex flex-wrap items-center gap-x-2 text-xs">
            <DueStatus dueAt={t.dueAt} now={now} className="font-medium" />
            {t.dueSource && <span className="text-muted-foreground">{DUE_SOURCE_LABEL[t.dueSource]}</span>}
          </p>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{t.status === "waiting" ? "等待中不计时" : "没有时限"}</p>
      )}
      <div className="flex items-center justify-between gap-2">
        <AssigneeCell assignee={t.assignee} small />
        {t.status === "waiting" && t.waitingOn && <span className={cn("inline-flex h-5 shrink-0 items-center rounded-sm px-1.5 text-xs font-medium", STATUS_TONE.waiting)}>{WAITING_LABEL[t.waitingOn]}</span>}
      </div>
    </article>
  );
}
