"use client";

// PAGE-TICKET（/tickets/<id>）：进度、时间线与备注、时限、关联、操作（REQ-TKT-003、API-TKT-002、004…008）。
// 版面：一块白底面板用细分隔线切成格（进度 | 时限、关联 | 操作、整宽时间线），lg 以下单列。
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  BanIcon,
  CalendarClockIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClipboardPlusIcon,
  HandIcon,
  LockIcon,
  PlusIcon,
  RadioTowerIcon,
  SendIcon,
  StickyNoteIcon,
  TriangleAlertIcon,
  UserRoundPlusIcon,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import type { Me } from "@/contracts/auth";
import type { MemberOption } from "@/contracts/team";
import {
  OPEN_TICKET_STATUSES,
  TYPE_LABEL,
  WAITING_LABEL,
  statusText,
  type TicketDetail,
  type TicketEventItem,
  type TicketForwardResult,
  type TicketForwardTargets,
  type TicketItem,
  type TicketNextAction,
} from "@/contracts/tickets";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { CancelRequestDialog } from "@/components/orders/cancel-request-dialog";
import { ReturnReviewSheet } from "@/components/orders/return-review-sheet";
import { useDialogParam } from "@/components/shell/global-dialogs";
import { EmptyState, ErrorState, PageHeader, PageScroll, Panel, PanelHeader } from "@/components/shell/page";
import { DUE_SOURCE_LABEL, DueBar, SourceTag, dueLevel, fromLocalInput, remaining, toLocalInput } from "@/components/tickets/ticket-ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ApiError, api, errorText, newKey } from "@/lib/api";
import { inTz } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/permissions";
import { platformStatusText, ticketDescriptionText } from "@/lib/ticket-text";
import { cn } from "@/lib/utils";
import { LIST_URL_KEY, ticketsPoll, useChangeStatus } from "../tickets-shared";

const EVENT_ICON: Record<TicketEventItem["type"], LucideIcon> = {
  created: ClipboardPlusIcon,
  status: ArrowRightIcon,
  platform_event: RadioTowerIcon,
  assign: UserRoundPlusIcon,
  note: StickyNoteIcon,
  due_change: CalendarClockIcon,
  action: HandIcon,
  void: BanIcon,
  feishu: SendIcon,
};
const PLATFORM_NAME = { shopee: "Shopee", tiktok: "TikTok" } as const;
const HANDLING_LABEL = { bot: "AI 接待中", awaiting_human: "待认领", human: "处理中", closed: "已结束" } as const;
const PLATFORM_HINT = "平台类工单随平台事件推进，用旁边的「处理申请」处理";

const noopSubscribe = () => () => {};
/** 「返回列表」回到上次看的列表或看板（带筛选）；直接打开详情时回 /tickets */
function useListHref(): string {
  return useSyncExternalStore(
    noopSubscribe,
    () => sessionStorage.getItem(LIST_URL_KEY) ?? "/tickets",
    () => "/tickets",
  );
}

const NOT_FOUND_TEXT = {
  agent: "它可能不存在，或不在你的可见范围内（员工只能看指派给自己的工单）。",
  lead: "它可能不存在，或这张工单不在你负责的店铺里。",
  admin: "它可能不存在或已被删除。",
} as const;

const isNotFound = (e: unknown) => e instanceof ApiError && e.type === "not-found";

/** 面板网格：lg 起两列（进度 | 时限、关联 | 操作、整宽时间线），以下单列；格与格之间只用细分隔线 */
const GRID = "grid grid-cols-1 p-0 lg:grid-cols-2";
const CELL = "min-w-0 border-border p-5";
/** 各格的分隔线：单列时都是横线，两列时左列再加竖线 */
const CELL_EDGE = ["border-b lg:border-r", "border-b", "border-b lg:border-r", "border-b", "lg:col-span-2"] as const;

export function TicketDetailClient({ me, id }: { me: Me; id: string }) {
  const q = useQuery({ queryKey: ["ticket", id], queryFn: () => api.get<TicketDetail>(`/api/v1/tickets/${id}`), refetchInterval: ticketsPoll });
  const d = q.data;
  const tz = me.active.timezone;
  const listHref = useListHref();
  // 提交备注时失去访问权（被改派走等）：页面进入说明态，没提交的备注留在说明下方
  const [lostNote, setLostNote] = useState<string | null>(null);

  // 404 是确定结果：即使还有旧数据也不再显示工单（轮询或提交时发现已无权查看）
  if (isNotFound(q.error)) {
    return (
      <PageScroll>
        <EmptyState
          icon={LockIcon}
          title="找不到这张工单"
          description={NOT_FOUND_TEXT[me.active.role]}
          action={
            <Button asChild variant="outline">
              <Link href={listHref}>返回工单列表</Link>
            </Button>
          }
        />
        {lostNote && (
          <Field className="mx-auto max-w-lg">
            <FieldLabel htmlFor="lost-note">没有提交的备注</FieldLabel>
            <Textarea id="lost-note" readOnly value={lostNote} className="max-h-50" />
            <FieldDescription>这张工单已看不到，备注没有加上；需要时复制保存。</FieldDescription>
          </Field>
        )}
      </PageScroll>
    );
  }
  if (q.isError && !d) {
    return (
      <PageScroll>
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      </PageScroll>
    );
  }
  if (!d) {
    return (
      <PageScroll>
        <DetailSkeleton />
      </PageScroll>
    );
  }
  const t = d.ticket;
  const facts = [t.buyerName, `${PLATFORM_NAME[t.shop.platform]} ${t.shop.market}`, t.shop.name, t.externalOrderId ? `订单 ${t.externalOrderId}` : null].filter(Boolean).join(" · ");
  return (
    <PageScroll>
      <PageHeader title={`${t.number} · ${TYPE_LABEL[t.type]}`} facts={facts}>
        <ForwardButton d={d} />
        <Button asChild variant="ghost" size="sm">
          <Link href={listHref}>返回列表</Link>
        </Button>
      </PageHeader>
      <Panel as="div" className={GRID}>
        <ProgressPanel d={d} className={CELL_EDGE[0]} />
        <DuePanel d={d} tz={tz} now={q.dataUpdatedAt} className={CELL_EDGE[1]} />
        <RelatedPanel d={d} tz={tz} className={CELL_EDGE[2]} />
        <ActionsPanel d={d} me={me} tz={tz} className={CELL_EDGE[3]} />
        <TimelinePanel d={d} tz={tz} onLost={setLostNote} className={CELL_EDGE[4]} />
      </Panel>
      <DueDialog d={d} tz={tz} />
      <ForwardDialog d={d} />
    </PageScroll>
  );
}

/** 首屏加载：页头与面板网格对位，换成真实页面时不跳动 */
function DetailSkeleton() {
  const bar = "animate-none bg-muted motion-safe:animate-pulse";
  return (
    <div aria-busy="true">
      <span className="sr-only">加载中</span>
      <div className="pt-2 pb-5" aria-hidden="true">
        <Skeleton className={cn(bar, "h-8 w-56 max-w-full")} />
        <Skeleton className={cn(bar, "mt-1 h-5 w-80 max-w-full")} />
      </div>
      <Panel as="div" className={GRID} aria-hidden="true">
        {CELL_EDGE.map((edge, i) => (
          <div key={i} className={cn(CELL, edge, "flex flex-col gap-3")}>
            <Skeleton className={cn(bar, "h-6 w-24")} />
            <Skeleton className={cn(bar, "h-14 w-full")} />
          </div>
        ))}
      </Panel>
    </div>
  );
}

function ProgressPanel({ d, className }: { d: TicketDetail; className?: string }) {
  const t = d.ticket;
  const desc = t.platformDriven
    ? `${PLATFORM_NAME[t.shop.platform]} ${TYPE_LABEL[t.type]}由平台事件驱动，事件到达后自动推进`
    : t.origin === "platform"
      ? "由平台事件建单，之后由负责人手动推进"
      : "由负责人手动改状态";
  const footer = [t.platformStatus ? `平台状态 ${platformStatusText(t.shop.platform, t.platformStatus)}` : null, d.related.afterSale?.nextAction ? `卖家下一步 ${d.related.afterSale.nextAction}` : null].filter(Boolean).join(" · ");
  return (
    <section className={cn(CELL, className)}>
      <PanelHeader title="进度" description={desc}>
        <span className={cn("text-sm font-medium", t.status === "void" && "text-muted-foreground")}>{statusText(t)}</span>
      </PanelHeader>
      <p className="sr-only">进度：{t.phases.map((p) => `${p.label}${p.state === "done" ? "（已完成）" : p.state === "current" ? "（当前）" : ""}`).join("，")}</p>
      {/* 阶段药丸：已完成可可实心、当前芒果实心、未到描边；走过的连线实线，没走到的虚线 */}
      <div className="flex flex-wrap items-center gap-y-2" aria-hidden="true">
        {t.phases.map((p, i) => (
          <span key={`${p.label}-${i}`} className="flex items-center">
            {i > 0 && <span className={cn("w-6 border-t", p.state === "todo" ? "border-dashed border-input" : "border-foreground")} />}
            <span
              className={cn(
                "inline-flex h-7 items-center rounded-full px-3 text-sm whitespace-nowrap",
                p.state === "done" && "bg-(--semantic-color-surface-inverse) font-semibold text-(--semantic-color-text-on-inverse)",
                p.state === "current" && "bg-primary font-semibold text-primary-foreground",
                p.state === "todo" && "border border-input text-muted-foreground",
              )}
            >
              {p.label}
            </span>
          </span>
        ))}
      </div>
      {(footer || t.voidReason || t.description) && (
        <div className="mt-4 flex flex-col gap-1 text-xs text-muted-foreground">
          {footer && <p className="break-all">{footer}</p>}
          {t.platformStatus && (
            <details className="break-all">
              <summary className="focus-ring w-fit cursor-pointer rounded-sm max-md:py-3.5">查看平台状态码</summary>
              {t.platformStatus}
            </details>
          )}
          {t.description && <p>说明：{ticketDescriptionText(t.description)}</p>}
          {t.voidReason && <p>作废原因：{t.voidReason}</p>}
        </div>
      )}
    </section>
  );
}

const noteSchema = z.object({ text: z.string().trim().min(1, "备注不能为空").max(2000, "备注最多 2000 字，请删减后再加") });

const NOTE_MAX = 2000;

function TimelinePanel({ d, tz, onLost, className }: { d: TicketDetail; tz: string; onLost: (text: string) => void; className?: string }) {
  const qc = useQueryClient();
  const [key, setKey] = useState(newKey);
  const form = useForm<{ text: string }>({ resolver: zodResolver(noteSchema), defaultValues: { text: "" } });
  const noteLength = useWatch({ control: form.control, name: "text" }).trim().length;
  const add = useMutation({
    mutationFn: (v: { text: string }) => api.post<TicketEventItem>(`/api/v1/tickets/${d.ticket.id}/notes`, v, key),
    onSuccess: () => {
      form.reset({ text: "" });
      setKey(newKey());
      toast.success("备注已加到时间线");
      qc.invalidateQueries({ queryKey: ["ticket", d.ticket.id] });
    },
    onError: (e, v) => {
      if (isNotFound(e)) {
        onLost(v.text);
        qc.invalidateQueries({ queryKey: ["ticket", d.ticket.id] });
        return;
      }
      toast.error("备注没有加上", { description: errorText(e) });
    },
  });
  return (
    <section className={cn(CELL, className)}>
      <PanelHeader title="时间线" description="平台事件与人工操作按时间排列，右侧标来源，与审计日志「来源」一致" />
      <ol className="flex flex-col">
        {d.events.map((e) => {
          const Icon = EVENT_ICON[e.type];
          return (
            <li key={e.id} className="flex items-start gap-3 border-b border-border py-3 first:pt-0 last:border-0">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted">
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm break-words">{e.title}</p>
                <p className="text-xs break-words text-muted-foreground">
                  <span className="tabular-nums">{inTz(e.at, tz)}</span>
                  {e.detail ? ` · ${e.detail}` : ""}
                </p>
              </div>
              <SourceTag source={e.source} />
            </li>
          );
        })}
      </ol>
      {d.permissions.canNote && (
        <form noValidate onSubmit={form.handleSubmit((v) => add.mutate(v))} className="mt-4 flex flex-col gap-3 border-t border-border pt-4">
          <Controller
            name="text"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field>
                <FieldLabel htmlFor="ticket-note">内部备注</FieldLabel>
                <Textarea
                  {...field}
                  id="ticket-note"
                  rows={3}
                  className="max-h-50"
                  placeholder="只在 Shopilot 内可见，不会发给买家"
                  aria-invalid={fieldState.invalid || noteLength > NOTE_MAX}
                  aria-describedby="ticket-note-count"
                />
                <div className="flex items-start justify-between gap-3">
                  {fieldState.error ? <FieldError>{fieldState.error.message}</FieldError> : <span />}
                  <p id="ticket-note-count" className={cn("shrink-0 text-xs tabular-nums", noteLength > NOTE_MAX ? "text-destructive" : "text-muted-foreground")}>
                    {noteLength} / {NOTE_MAX}
                  </p>
                </div>
              </Field>
            )}
          />
          <Button type="submit" variant="outline" className="self-end" disabled={add.isPending}>
            {add.isPending ? <Spinner /> : <PlusIcon />}
            加备注
          </Button>
        </form>
      )}
    </section>
  );
}

function remindText(t: TicketDetail["ticket"]): string | null {
  if (t.remind.hoursBefore) return `截止前 ${t.remind.hoursBefore} 小时提醒负责人`;
  if (t.remind.remainingPercent) return `剩 ${t.remind.remainingPercent}% 时提醒负责人`;
  return null;
}

function DuePanel({ d, tz, now, className }: { d: TicketDetail; tz: string; now: number; className?: string }) {
  const t = d.ticket;
  const { openIt } = useDialogParam("due");
  const open = t.status === "open" || t.status === "in_progress" || t.status === "waiting";
  const r = open ? remaining(t.dueAt, now) : null;
  const level = dueLevel(r);
  const as = d.related.afterSale;
  const explain =
    t.dueSource === "platform"
      ? [as?.dueField ? `取自平台字段 ${as.dueField}` : "取自平台截止字段", remindText(t)].filter(Boolean).join("；")
      : t.dueSource === "merchant"
        ? ["按接待设置里该类型的商户时限，组长与管理员可改单张", remindText(t)].filter(Boolean).join("；")
        : t.status === "waiting"
          ? "等待中不计时"
          : "这张工单没有时限";
  return (
    <section className={cn(CELL, className)}>
      <PanelHeader title="时限" description={`来源：${t.dueSource ? DUE_SOURCE_LABEL[t.dueSource] : "无"}`}>
        {d.permissions.canChangeDue ? (
          <Button variant="outline" size="sm" onClick={openIt}>
            <CalendarClockIcon />
            改时限
          </Button>
        ) : (
          open &&
          t.dueSource === "platform" &&
          d.permissions.canAssign && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="sm" aria-disabled="true" aria-label="改时限（不可用：平台截止不能改）">
                  <CalendarClockIcon />
                  改时限
                </Button>
              </TooltipTrigger>
              <TooltipContent>时限来自平台截止字段，不能改</TooltipContent>
            </Tooltip>
          )
        )}
      </PanelHeader>
      <p
        className={cn(
          "flex items-center gap-2 text-(length:--semantic-typography-figure-font-size) leading-tight font-semibold tabular-nums",
          level === "overdue" && "text-destructive",
          level === "soon" && "text-(--semantic-color-feedback-warning)",
        )}
      >
        {level === "soon" && <TriangleAlertIcon className="size-5 shrink-0" aria-hidden="true" />}
        {r ? r.text : "—"}
      </p>
      {r && <DueBar ticket={t} now={now} className="mt-3 max-w-none" />}
      <div className="mt-3 flex flex-col gap-0.5 text-xs">
        {t.dueAt && (
          <p className="tabular-nums">
            {t.dueSource ? DUE_SOURCE_LABEL[t.dueSource] : "截止"} {inTz(t.dueAt, tz, "yyyy-MM-dd HH:mm")}
          </p>
        )}
        <p className="break-words text-muted-foreground">{explain}</p>
      </div>
    </section>
  );
}

function RelatedPanel({ d, tz, className }: { d: TicketDetail; tz: string; className?: string }) {
  const { conversation: c, order: o, afterSale: a } = d.related;
  if (!c && !o && !a) {
    return (
      <section className={cn(CELL, className)}>
        <PanelHeader title="关联" />
        <p className="text-sm text-muted-foreground">这张工单没有关联会话或订单。</p>
      </section>
    );
  }
  return (
    <section className={cn(CELL, className)}>
      <PanelHeader title="关联" />
      <ul className="flex flex-col gap-4">
        {c && (
          <RelatedRow
            title={`会话 · ${c.buyerName}`}
            sub={[HANDLING_LABEL[c.handlingState], c.claimedByName ? `处理人 ${c.claimedByName}` : null, c.lastMessageAt ? `最近消息 ${inTz(c.lastMessageAt, tz)}` : null].filter(Boolean).join(" · ")}
            href={`/wb/${c.id}`}
            action="打开会话"
          />
        )}
        {o && <RelatedRow title={`订单 ${o.externalOrderId}`} sub={[o.itemsText, `${o.currency} ${o.total}`, platformStatusText(d.ticket.shop.platform, o.platformStatus)].filter(Boolean).join(" · ")} href={`/orders?order=${o.id}`} action="订单" />}
        {a && (
          <RelatedRow
            title={`${a.kind === "return" ? "退货单" : "取消申请"} ${a.externalId}`}
            sub={[platformStatusText(d.ticket.shop.platform, a.platformStatus), a.reason ? `原因「${a.reason}」` : null].filter(Boolean).join(" · ")}
          />
        )}
      </ul>
    </section>
  );
}

function RelatedRow({ title, sub, href, action }: { title: string; sub: string; href?: string; action?: string }) {
  return (
    <li className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-lg leading-snug font-medium break-all tabular-nums">{title}</p>
        {sub && <p className="mt-1 text-xs break-words text-muted-foreground">{sub}</p>}
      </div>
      {href && action && (
        <Link href={href} className="focus-ring mt-1 inline-flex shrink-0 items-center gap-1 rounded-sm text-xs font-semibold text-(--semantic-color-text-link) underline-offset-4 hover:underline">
          {action}
          <ChevronRightIcon className="size-4" aria-hidden="true" />
        </Link>
      )}
    </li>
  );
}

type StatusAction = Extract<TicketNextAction, { kind: "status" }>;

/** 操作格的瓷砖：去掉按钮自带的圆角与描边，格与格之间用细线分隔 */
const VALUE_TILE = "h-auto w-full items-start justify-between gap-3 rounded-none border-0 px-5 py-3 text-left whitespace-normal";
const ICON_TILE = "h-auto min-h-24 w-full flex-col justify-center gap-2 rounded-none border-0 px-2 py-4 text-center text-xs whitespace-normal [&_svg:not([class*='size-'])]:size-6";

/** 瓷砖内容：小标签 + 大字当前值 + 可选的一行小字 */
function TileValue({ label, labelId, value, sub }: { label: string; labelId?: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col items-start gap-0.5">
      <span id={labelId} className="text-xs font-normal text-muted-foreground">
        {label}
      </span>
      <span className="text-2xl leading-tight font-semibold break-words">{value}</span>
      {sub && <span className="text-xs font-normal break-words text-muted-foreground">{sub}</span>}
    </span>
  );
}

function ActionsPanel({ d, me, tz, className }: { d: TicketDetail; me: Me; tz: string; className?: string }) {
  const t = d.ticket;
  const qc = useQueryClient();
  const change = useChangeStatus();
  const voidDlg = useDialogParam("void");
  const [reason, setReason] = useState("");
  const [handling, setHandling] = useState(false);
  const as = d.related.afterSale;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["ticket", t.id] });
    qc.invalidateQueries({ queryKey: ["tickets"] });
  };
  const statusActions = t.nextActions.filter((a): a is StatusAction => a.kind === "status");
  const waiting = statusActions.filter((a) => a.status === "waiting");
  const others = statusActions.filter((a) => a.status !== "waiting");
  const primary = statusActions.find((a) => (t.status === "in_progress" ? a.status === "resolved" : a.status === "in_progress"));
  const resolve = statusActions.find((a) => a.status === "resolved");

  const options = useQuery({
    queryKey: ["member-options", t.shop.id],
    queryFn: () => api.get<{ items: MemberOption[] }>(`/api/v1/members/options?shopId=${t.shop.id}`),
    enabled: d.permissions.canAssign,
  });
  const assign = useMutation({
    mutationFn: (assigneeId: string) => api.post<TicketItem>(`/api/v1/tickets/${t.id}/assign`, { assigneeId }),
    onSuccess: (x) => toast.success(`已改派给 ${x.assignee?.name ?? "—"}`),
    onError: (e) => toast.error("没有改派成功", { description: errorText(e) }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["ticket", t.id] });
      qc.invalidateQueries({ queryKey: ["tickets"] });
    },
  });
  const voidIt = useMutation({
    mutationFn: () => api.post<TicketItem>(`/api/v1/tickets/${t.id}/void`, { reason: reason.trim() }),
    onSuccess: () => {
      toast.success(`${t.number} 已作废`);
      setReason("");
      voidDlg.close();
    },
    onError: (e) => toast.error("没有作废", { description: errorText(e) }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["ticket", t.id] });
      qc.invalidateQueries({ queryKey: ["tickets"] });
      qc.invalidateQueries({ queryKey: ["nav-summary"] });
    },
  });
  const run = (a: { status: "in_progress" | "waiting" | "resolved"; waitingOn?: "buyer" | "platform" | "internal" }) => change.mutate({ ticket: t, status: a.status, waitingOn: a.waitingOn });
  const open = t.status === "open" || t.status === "in_progress" || t.status === "waiting";
  const reasonTooLong = reason.trim().length > 200;
  // 地址里带 ?dialog=void 也只在能作废时打开；无权或工单已结束时清掉参数
  const canVoidNow = d.permissions.canVoid && open;
  const { open: voidOpen, close: closeVoid } = voidDlg;
  useEffect(() => {
    if (voidOpen && !canVoidNow) closeVoid();
  }, [voidOpen, canVoidNow, closeVoid]);

  // 状态瓷砖：手动类工单且有可改的状态时是下拉；否则只显示当前状态，已结束的写结束时间或作废原因
  const canPickStatus = open && !t.platformDriven && d.permissions.canChangeStatus && statusActions.length > 0;
  const statusSub = !open
    ? t.status === "void"
      ? t.voidReason
      : t.status === "closed"
        ? inTz(t.closedAt, tz)
        : inTz(t.resolvedAt, tz)
    : t.platformDriven && !as && !t.orderId
      ? "这张售后单没有关联订单，到平台卖家中心处理。"
      : null;
  const assigneeRole = options.data?.items.find((m) => m.membershipId === t.assignee?.id)?.role;

  // 右侧图标瓷砖：主操作（芒果填充，每屏一个）在前，作废在最后
  const tiles: ReactNode[] = [];
  if (open && t.platformDriven) {
    if (as) {
      tiles.push(
        <Button key="handle" className={ICON_TILE} onClick={() => setHandling(true)}>
          <HandIcon />
          处理申请
        </Button>,
      );
      if (t.orderId) {
        tiles.push(
          <Button key="order" asChild variant="ghost" className={cn(ICON_TILE, "bg-card")}>
            <Link href={`/orders?order=${t.orderId}`}>
              <ArrowUpRightIcon />
              在订单页查看
            </Link>
          </Button>,
        );
      }
    } else if (t.orderId) {
      tiles.push(
        <Button key="order" asChild className={ICON_TILE}>
          <Link href={`/orders?order=${t.orderId}`}>
            <HandIcon />
            去订单处理申请
          </Link>
        </Button>,
      );
    }
    tiles.push(
      <Tooltip key="platform-close">
        <TooltipTrigger asChild>
          <Button variant="ghost" className={cn(ICON_TILE, "bg-card")} aria-disabled="true" aria-label={`由平台事件关闭（不可用：${PLATFORM_HINT}）`}>
            <LockIcon />
            由平台事件关闭
          </Button>
        </TooltipTrigger>
        <TooltipContent className="max-w-64">{PLATFORM_HINT}</TooltipContent>
      </Tooltip>,
    );
  } else if (open && d.permissions.canChangeStatus) {
    if (primary) {
      tiles.push(
        <Button key="primary" className={ICON_TILE} onClick={() => run(primary)} disabled={change.isPending}>
          {change.isPending ? <Spinner className="size-6" /> : primary.status === "resolved" ? <CheckIcon /> : <ArrowRightIcon />}
          {primary.label}
        </Button>,
      );
    }
    if (resolve && primary !== resolve) {
      tiles.push(
        <Button key="resolve" variant="ghost" className={cn(ICON_TILE, "bg-card")} onClick={() => run(resolve)} disabled={change.isPending}>
          <CheckIcon />
          {resolve.label}
        </Button>,
      );
    }
  }
  if (open && d.permissions.canVoid) {
    tiles.push(
      <Button key="void" variant="ghost" className={cn(ICON_TILE, "bg-card text-destructive")} onClick={voidDlg.openIt}>
        <BanIcon />
        作废
      </Button>,
    );
  }

  return (
    <section className={cn("flex min-w-0 flex-col border-border", className)}>
      <div className="px-5 pt-5">
        <PanelHeader title="操作" description={`当前阶段：${statusText(t)}`} />
      </div>
      <div className={cn("grid flex-1 border-t border-border", tiles.length > 0 && "sm:grid-cols-2")}>
        <div className="flex min-w-0 flex-col">
          {canPickStatus ? (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className={VALUE_TILE} disabled={change.isPending}>
                  <TileValue label="状态" value={statusText(t)} />
                  <ChevronDownIcon className="mt-0.5 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {others.map((a) => (
                  <DropdownMenuItem key={a.label} onSelect={() => run(a)}>
                    {a.label}
                  </DropdownMenuItem>
                ))}
                {others.length > 0 && waiting.length > 0 && <DropdownMenuSeparator />}
                {waiting.length > 0 && <DropdownMenuLabel>{t.status === "waiting" ? "改等待对象" : "等待中"}</DropdownMenuLabel>}
                {waiting.map((a) => (
                  <DropdownMenuItem key={a.label} onSelect={() => run(a)}>
                    {a.waitingOn ? WAITING_LABEL[a.waitingOn] : a.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <div className="px-5 py-3">
              <TileValue label="状态" value={statusText(t)} sub={statusSub} />
            </div>
          )}
          <div className="border-t border-border">
            {d.permissions.canAssign ? (
              <>
                <Select value={t.assignee?.id ?? ""} onValueChange={(v) => assign.mutate(v)} disabled={assign.isPending}>
                  <SelectTrigger
                    id="ticket-assignee"
                    aria-labelledby="ticket-assignee-label"
                    aria-describedby="ticket-assignee-desc"
                    className={cn(VALUE_TILE, "bg-transparent data-[size=default]:h-auto")}
                  >
                    <TileValue
                      label="负责人"
                      labelId="ticket-assignee-label"
                      value={<SelectValue placeholder="未指派">{t.assignee?.name}</SelectValue>}
                      sub={assigneeRole ? ROLE_LABEL[assigneeRole] : undefined}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {t.assignee && !(options.data?.items ?? []).some((m) => m.membershipId === t.assignee!.id) && <SelectItem value={t.assignee.id}>{t.assignee.name}</SelectItem>}
                    {(options.data?.items ?? []).map((m) => (
                      <SelectItem key={m.membershipId} value={m.membershipId}>
                        {m.name}
                        <span className="text-muted-foreground"> · {ROLE_LABEL[m.role]}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p id="ticket-assignee-desc" className="px-5 pb-3 text-xs text-muted-foreground">
                  只列负责这家店的成员；改派后通知新负责人
                </p>
              </>
            ) : (
              <div className="px-5 py-3">
                <TileValue label="负责人" value={`${t.assignee?.name ?? "未指派"}${t.assignee?.id === me.active.membershipId ? "（本人）" : ""}`} />
              </div>
            )}
          </div>
        </div>
        {tiles.length > 0 && (
          <div className={cn("grid gap-px border-t border-border bg-border sm:border-t-0 sm:border-l", tiles.length > 1 && "grid-cols-2 [&>:last-child:nth-child(odd)]:col-span-2")}>
            {tiles}
          </div>
        )}
      </div>
      <ConfirmDialog
        open={voidDlg.open && canVoidNow}
        onOpenChange={(o) => {
          if (!o) {
            setReason("");
            voidDlg.close();
          }
        }}
        title={`作废 ${t.number}？`}
        desc={t.platformDriven ? "工单改为已作废，平台上的售后单不受影响，仍需在订单页或平台处理。作废后不能恢复。" : "工单改为已作废，不再提醒和计入超时。作废后不能恢复。"}
        confirmText="作废"
        destructive
        pending={voidIt.isPending}
        confirmDisabled={!reason.trim() || reasonTooLong}
        onConfirm={() => voidIt.mutate()}
      >
        <Field data-invalid={reasonTooLong}>
          <FieldLabel htmlFor="void-reason">作废原因</FieldLabel>
          <Textarea id="void-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例如：重复建单" aria-invalid={reasonTooLong} />
          {reasonTooLong ? <FieldError>原因最多 200 字</FieldError> : <FieldDescription>写进时间线与审计日志</FieldDescription>}
        </Field>
      </ConfirmDialog>
      <ReturnReviewSheet open={handling && as?.kind === "return"} onOpenChange={setHandling} afterSaleId={as?.id ?? null} onDone={refresh} />
      <CancelRequestDialog open={handling && as?.kind === "cancel"} onOpenChange={setHandling} afterSaleId={as?.id ?? null} onDone={refresh} />
    </section>
  );
}

const dueSchema = z.object({ due: z.string().min(1, "请选择新的时限") });

function DueDialog({ d, tz }: { d: TicketDetail; tz: string }) {
  const t = d.ticket;
  const { open, close } = useDialogParam("due");
  // 地址里带 ?dialog=due 也只在能改时打开；无权或工单已结束时清掉参数
  const allowed = d.permissions.canChangeDue && OPEN_TICKET_STATUSES.includes(t.status);
  useEffect(() => {
    if (open && !allowed) close();
  }, [open, allowed, close]);
  return (
    <Dialog open={open && allowed} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>改 {t.number} 的时限</DialogTitle>
          <DialogDescription>只改这一张；按商户时区 {tz} 填写。改后到期提醒重新计算。</DialogDescription>
        </DialogHeader>
        <DueForm t={t} tz={tz} close={close} />
      </DialogContent>
    </Dialog>
  );
}

function DueForm({ t, tz, close }: { t: TicketDetail["ticket"]; tz: string; close: () => void }) {
  const qc = useQueryClient();
  const form = useForm<{ due: string }>({ resolver: zodResolver(dueSchema), defaultValues: { due: toLocalInput(t.dueAt, tz) } });
  const save = useMutation({
    mutationFn: (iso: string) => api.patch<TicketItem>(`/api/v1/tickets/${t.id}/due`, { dueAt: iso }),
    onSuccess: (x) => {
      toast.success(`时限已改为 ${inTz(x.dueAt, tz, "MM-dd HH:mm")}`);
      qc.invalidateQueries({ queryKey: ["ticket", t.id] });
      qc.invalidateQueries({ queryKey: ["tickets"] });
      qc.invalidateQueries({ queryKey: ["nav-summary"] });
      close();
    },
    onError: (e) => {
      if (isNotFound(e)) {
        qc.invalidateQueries({ queryKey: ["ticket", t.id] });
        close();
        return;
      }
      const msg = e instanceof ApiError ? (e.problem.extra?.fields as Record<string, string> | undefined)?.dueAt : undefined;
      if (msg) form.setError("due", { message: msg });
      else toast.error("没有改成", { description: errorText(e) });
    },
  });
  return (
    <form
      noValidate
      onSubmit={form.handleSubmit((v) => {
        const iso = fromLocalInput(v.due, tz);
        if (!iso) form.setError("due", { message: "时间格式不对" });
        else save.mutate(iso);
      })}
      className="flex flex-col gap-4"
    >
      <Controller
        name="due"
        control={form.control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor="due-input">新的时限</FieldLabel>
            <Input {...field} id="due-input" type="datetime-local" aria-invalid={fieldState.invalid} />
            {fieldState.error ? <FieldError>{fieldState.error.message}</FieldError> : <FieldDescription>当前 {t.dueAt ? inTz(t.dueAt, tz, "yyyy-MM-dd HH:mm") : "没有时限"}</FieldDescription>}
          </Field>
        )}
      />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>
          取消
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending && <Spinner />}
          保存
        </Button>
      </DialogFooter>
    </form>
  );
}


/** 页头「转发到飞书」：没连飞书等不能用时置灰，悬停说明原因 */
function ForwardButton({ d }: { d: TicketDetail }) {
  const { openIt } = useDialogParam("feishu");
  if (d.feishu.available) {
    return (
      <Button variant="outline" size="sm" onClick={openIt}>
        <SendIcon />
        转发到飞书
      </Button>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="outline" size="sm" aria-disabled="true" aria-label={`转发到飞书（不可用：${d.feishu.reason ?? "现在不能转发"}）`}>
          <SendIcon />
          转发到飞书
        </Button>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{d.feishu.reason}</TooltipContent>
    </Tooltip>
  );
}

const FORWARD_NOTE_MAX = 200;

function ForwardDialog({ d }: { d: TicketDetail }) {
  const t = d.ticket;
  const { open, close } = useDialogParam("feishu");
  // 地址里带 ?dialog=feishu 也只在能转发时打开
  useEffect(() => {
    if (open && !d.feishu.available) close();
  }, [open, d.feishu.available, close]);
  return (
    <Dialog open={open && d.feishu.available} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>转发 {t.number} 到飞书</DialogTitle>
          <DialogDescription>发成一张飞书卡片：订单号、异常与说明、订单内容、截止时间，附「在 Shopilot 打开」与卖家后台订单链接。</DialogDescription>
        </DialogHeader>
        <ForwardForm ticketId={t.id} number={t.number} close={close} />
      </DialogContent>
    </Dialog>
  );
}

function ForwardForm({ ticketId, number, close }: { ticketId: string; number: string; close: () => void }) {
  const qc = useQueryClient();
  const [key] = useState(newKey);
  const [picked, setPicked] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const options = useQuery({ queryKey: ["ticket-feishu-targets", ticketId], queryFn: () => api.get<TicketForwardTargets>(`/api/v1/tickets/${ticketId}/feishu`), staleTime: 0, gcTime: 0 });
  const targets = options.data?.targets ?? [];
  // 没手动选过时用接口给的预选（这家店的群，否则默认群）
  const value = picked ?? options.data?.defaultKey ?? "";
  const noteLength = note.trim().length;
  const send = useMutation({
    mutationFn: () => {
      const body = options.data?.method === "webhook" ? { targetId: value } : { chatId: value };
      return api.post<TicketForwardResult>(`/api/v1/tickets/${ticketId}/feishu`, { ...body, ...(note.trim() ? { note: note.trim() } : {}) }, key);
    },
    onSuccess: (r) => {
      toast.success(`${number} 已转发到「${r.targetName}」`, { description: "卡片排队发出，发送结果显示在时间线" });
      qc.invalidateQueries({ queryKey: ["ticket", ticketId] });
      close();
    },
    onError: (e) => {
      if (isNotFound(e)) {
        qc.invalidateQueries({ queryKey: ["ticket", ticketId] });
        close();
        return;
      }
      toast.error("没有转发出去", { description: errorText(e) });
      if (e instanceof ApiError && e.problem.extra?.fields) options.refetch();
    },
  });
  const loading = options.isPending;
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (value && noteLength <= FORWARD_NOTE_MAX) send.mutate();
      }}
      className="flex flex-col gap-4"
    >
      <Field data-invalid={options.isError}>
        <FieldLabel htmlFor="forward-target">发到哪个群</FieldLabel>
        {/* 列表到达前 Radix 会回调一次空值，忽略它，否则预选被空值顶掉 */}
        <Select value={value} onValueChange={(v) => v && setPicked(v)} disabled={loading || options.isError || !targets.length}>
          <SelectTrigger id="forward-target" className="w-full" aria-invalid={options.isError}>
            <SelectValue placeholder={loading ? "正在读取群列表" : "选择群"} />
          </SelectTrigger>
          <SelectContent>
            {targets.map((x) => (
              <SelectItem key={x.key} value={x.key}>
                {x.name}
                {x.scope && <span className="text-muted-foreground"> · {x.scope}</span>}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {options.isError ? (
          <FieldError>
            {errorText(options.error)}{" "}
            <button type="button" className="focus-ring rounded-sm font-semibold underline underline-offset-4" onClick={() => options.refetch()}>
              重试
            </button>
          </FieldError>
        ) : !loading && !targets.length ? (
          <FieldDescription>{options.data?.method === "webhook" ? "还没有设置群机器人，请管理员在「商户设置 → 通知」添加。" : "机器人还没有加入任何群，把飞书应用机器人拉进群后再试。"}</FieldDescription>
        ) : (
          <FieldDescription>{options.data?.method === "webhook" ? "列出通知设置里设过的群机器人" : "列出飞书应用机器人所在的群；预选这家店的推送群"}</FieldDescription>
        )}
      </Field>
      <Field data-invalid={noteLength > FORWARD_NOTE_MAX}>
        <FieldLabel htmlFor="forward-note">备注（选填）</FieldLabel>
        <Textarea id="forward-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如：请仓库今天内联系物流商" aria-invalid={noteLength > FORWARD_NOTE_MAX} aria-describedby="forward-note-count" />
        <div className="flex items-start justify-between gap-3">
          {noteLength > FORWARD_NOTE_MAX ? <FieldError>备注最多 {FORWARD_NOTE_MAX} 字</FieldError> : <FieldDescription>显示在卡片里</FieldDescription>}
          <p id="forward-note-count" className={cn("shrink-0 text-xs tabular-nums", noteLength > FORWARD_NOTE_MAX ? "text-destructive" : "text-muted-foreground")}>
            {noteLength} / {FORWARD_NOTE_MAX}
          </p>
        </div>
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>
          取消
        </Button>
        <Button type="submit" disabled={!value || send.isPending || noteLength > FORWARD_NOTE_MAX}>
          {send.isPending ? <Spinner /> : <SendIcon />}
          发送
        </Button>
      </DialogFooter>
    </form>
  );
}
