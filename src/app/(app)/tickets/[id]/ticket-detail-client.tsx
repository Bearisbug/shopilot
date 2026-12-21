"use client";

// PAGE-TICKET（/tickets/<id>）：进度、时间线与备注、时限、关联、操作（REQ-TKT-003、API-TKT-002、004…008）。
// 版面：lg 起两栏，左栏是进度卡和时间线卡，右栏一张卡用细线分成操作、时限、关联三段；lg 以下单列，顺序为进度、右栏、时间线。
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
import { Fragment, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import type { Me } from "@/contracts/auth";
import type { MemberOption } from "@/contracts/team";
import {
  OPEN_TICKET_STATUSES,
  TYPE_LABEL,
  WAITING_LABEL,
  type TicketDetail,
  type TicketEventItem,
  type TicketForwardResult,
  type TicketForwardTargets,
  type TicketItem,
  type TicketNextAction,
} from "@/contracts/tickets";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Facts } from "@/components/common/facts";
import { Prop, PropGrid } from "@/components/common/prop-grid";
import { CancelRequestDialog } from "@/components/orders/cancel-request-dialog";
import { ReturnReviewSheet } from "@/components/orders/return-review-sheet";
import { useDialogParam } from "@/components/shell/global-dialogs";
import { EmptyState, ErrorState, HintIcon, PageHeader, PageScroll, PanelHeader } from "@/components/shell/page";
import { DUE_SOURCE_LABEL, DueBar, SourceTag, StatusTag, dueLevel, fromLocalInput, remaining, toLocalInput } from "@/components/tickets/ticket-ui";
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

/** 两栏：第一行高度只跟进度卡走，右栏跨两行，比左栏高出的部分落在第二行 */
const LAYOUT = "grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)] lg:grid-rows-[auto_1fr]";
const CARD = "min-w-0 rounded-(--semantic-radius-lg) bg-card shadow-(--aui-shadow-card)";
const SECTION = "min-w-0 p-4 md:p-5";
const ASIDE = "lg:col-start-2 lg:row-span-2 lg:row-start-1";
/** 手机上按钮和链接的点按高度 */
const TOUCH = "max-md:min-h-11";
/** 操作区的动作按钮：同一行里等分宽度，放不下就整个换行独占一行，右栏与单列下都不留半行空白 */
const ACTION_BTN = cn(TOUCH, "grow basis-0");
/** 字段名与进度卡属性块的标签（Prop）共用说明文字一档，两张卡的标签对得上 */
const FIELD_LABEL = "type-note";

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
  const facts = <Facts items={[t.buyerName, `${PLATFORM_NAME[t.shop.platform]} ${t.shop.market}`, t.shop.name, t.externalOrderId && `订单 ${t.externalOrderId}`]} />;
  return (
    <PageScroll>
      <PageHeader title={`${t.number} · ${TYPE_LABEL[t.type]}`} facts={facts}>
        <ForwardButton d={d} />
        <Button asChild variant="ghost" size="sm" className={TOUCH}>
          <Link href={listHref}>返回列表</Link>
        </Button>
      </PageHeader>
      <div className={LAYOUT}>
        <ProgressPanel d={d} />
        <aside aria-label="操作、时限与关联" className={cn(CARD, ASIDE)}>
          <ActionsPanel d={d} me={me} tz={tz} />
          <DuePanel d={d} tz={tz} now={q.dataUpdatedAt} />
          <RelatedPanel d={d} tz={tz} />
        </aside>
        <TimelinePanel d={d} tz={tz} onLost={setLostNote} />
      </div>
      <DueDialog d={d} tz={tz} />
      <ForwardDialog d={d} />
    </PageScroll>
  );
}

/** 首屏加载：页头、两栏与各卡对位，换成真实页面时不跳动 */
function DetailSkeleton() {
  const bar = "animate-none bg-muted motion-safe:animate-pulse";
  return (
    <div aria-busy="true">
      <span className="sr-only">加载中</span>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pb-3 md:pb-4" aria-hidden="true">
        <div className="min-w-0">
          <Skeleton className={cn(bar, "h-7 w-56 max-w-full md:h-8")} />
          <Skeleton className={cn(bar, "mt-1 h-4 w-80 max-w-full md:h-5")} />
        </div>
        <Skeleton className={cn(bar, "h-11 w-44 md:h-8")} />
      </div>
      <div className={LAYOUT} aria-hidden="true">
        <div className={cn(CARD, SECTION, "flex flex-col gap-3")}>
          <Skeleton className={cn(bar, "h-6 w-16")} />
          <Skeleton className={cn(bar, "h-7 w-full max-w-md")} />
          <Skeleton className={cn(bar, "h-10 w-full")} />
        </div>
        <div className={cn(CARD, SECTION, ASIDE, "flex flex-col gap-3")}>
          <Skeleton className={cn(bar, "h-6 w-16")} />
          <Skeleton className={cn(bar, "h-9 w-full")} />
          <Skeleton className={cn(bar, "h-9 w-full")} />
          <Skeleton className={cn(bar, "h-9 w-32")} />
          <Skeleton className={cn(bar, "mt-4 h-6 w-16")} />
          <Skeleton className={cn(bar, "h-14 w-full")} />
        </div>
        <div className={cn(CARD, SECTION, "flex flex-col gap-3 lg:col-start-1 lg:row-start-2")}>
          <Skeleton className={cn(bar, "h-6 w-20")} />
          <Skeleton className={cn(bar, "h-10 w-full")} />
          <Skeleton className={cn(bar, "h-10 w-full")} />
          <Skeleton className={cn(bar, "h-10 w-full")} />
        </div>
      </div>
    </div>
  );
}

/** 阶段药丸：已完成绿底带勾，当前蓝底加粗，未到浅灰底；颜色之外靠勾和字重辨认。药丸只是进度的一格，不能单独操作，所以只用底色、不画描边 */
const PHASE_TONE = {
  done: "bg-(--semantic-color-dashboard-green-soft) text-(--semantic-color-dashboard-green-text)",
  current: "bg-(--semantic-color-dashboard-blue-soft) font-semibold text-(--semantic-color-dashboard-blue-text) forced-colors:outline forced-colors:outline-2",
  todo: "bg-well text-muted-foreground",
} as const;

/** 平台状态码这类英文常量：原值一字不改，只在下划线后给断行机会，窄屏不会只掉一个字母到下一行 */
/** 售后单「卖家下一步」的叫法：Shopee 的由服务端按状态归成四种，TikTok 的是平台常量 */
const NEXT_ACTION_LABEL: Record<string, string> = {
  respond_cancel: "处理取消申请",
  respond: "处理退货退款申请",
  await_buyer_return: "等买家寄回",
  upload_evidence: "上传凭证",
  SELLER_RESPOND_CANCEL: "处理取消申请",
  SELLER_RESPOND_REFUND: "处理退款申请",
  SELLER_RESPOND_RETURN: "处理退货申请",
  SELLER_RESPOND_RECEIVE_PACKAGE: "确认收到退货",
};

function CodeValue({ value }: { value: string }) {
  return (
    <span className="tracking-tight">
      {value.split("_").map((part, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <>
              _<wbr />
            </>
          )}
          {part}
        </Fragment>
      ))}
    </span>
  );
}

function ProgressPanel({ d }: { d: TicketDetail }) {
  const t = d.ticket;
  const desc = t.platformDriven
    ? `${PLATFORM_NAME[t.shop.platform]} ${TYPE_LABEL[t.type]}由平台事件驱动，事件到达后自动推进`
    : t.origin === "platform"
      ? "由平台事件建单，之后由负责人手动推进"
      : "由负责人手动改状态";
  // wide：长度不可控的自由文本，宽屏独占一行；其余是短值，宽屏并排成一条事实带
  const rows: Array<{ label: string; value: ReactNode; wide?: boolean }> = [];
  if (t.platformStatus) {
    rows.push({
      label: "平台状态",
      value: (
        <>
          {platformStatusText(t.shop.platform, t.platformStatus)}
          {/* 原生折叠：状态码在开关下方展开，开关不动；手机上用内边距凑够点按高度，负外边距收回行距 */}
          <details className="text-xs text-muted-foreground">
            <summary className="focus-ring w-fit cursor-pointer rounded-sm max-md:-my-2 max-md:py-3.5">查看平台状态码</summary>
            <CodeValue value={t.platformStatus} />
          </details>
        </>
      ),
    });
  }
  // 认得的常量写成中文，平台新出的原样显示
  if (d.related.afterSale?.nextAction) rows.push({ label: "卖家下一步", value: NEXT_ACTION_LABEL[d.related.afterSale.nextAction] ?? <CodeValue value={d.related.afterSale.nextAction} /> });
  if (t.description) rows.push({ label: "说明", value: ticketDescriptionText(t.description), wide: true });
  if (t.voidReason) rows.push({ label: "作废原因", value: t.voidReason, wide: true });
  return (
    <section className={cn(CARD, SECTION, "@container")}>
      <PanelHeader title="进度" description={desc} />
      <p className="sr-only">进度：{t.phases.map((p) => `${p.label}${p.state === "done" ? "（已完成）" : p.state === "current" ? "（当前）" : ""}`).join("，")}</p>
      {/* 窄容器里竖排，放得下就横排。连线归它指向的那张药丸所有，和药丸同属一个不换行的单元：
          横排折行后行尾不会悬着半截线。走过的实线，没走到的虚线 */}
      <div className="flex flex-wrap items-center gap-y-2 @max-sm:flex-col @max-sm:flex-nowrap @max-sm:items-start @max-sm:gap-y-0" aria-hidden="true">
        {t.phases.map((p, i) => (
          <span key={`${p.label}-${i}`} className="flex items-center @max-sm:flex-col @max-sm:items-start">
            {i > 0 && (
              <span
                className={cn(
                  "w-4 border-t @sm:w-6 @max-sm:ms-3.5 @max-sm:h-3 @max-sm:w-0 @max-sm:border-t-0 @max-sm:border-l",
                  p.state === "todo" ? "border-dashed border-input" : "border-muted-foreground",
                )}
              />
            )}
            <span className={cn("inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-sm whitespace-nowrap", PHASE_TONE[p.state])}>
              {p.state === "done" && <CheckIcon className="size-3.5 shrink-0" />}
              {p.label}
            </span>
          </span>
        ))}
      </div>
      {rows.length > 0 && (
        // 标签在上、值在下的属性块：短值并排成两三列，作废原因这类长文本独占一行
        <PropGrid cols={3} className="mt-group border-t border-line pt-group">
          {rows.map((r) => (
            <Prop key={r.label} label={r.label} wide={r.wide}>
              {r.value}
            </Prop>
          ))}
        </PropGrid>
      )}
    </section>
  );
}

const noteSchema = z.object({ text: z.string().trim().min(1, "备注不能为空").max(2000, "备注最多 2000 字，请删减后再加") });

const NOTE_MAX = 2000;

/** 时间线标题里的工单编号整个留在一行，不在连字符后折开；编号前后的文字照常换行 */
function eventTitle(title: string, number: string): ReactNode {
  const at = number ? title.indexOf(number) : -1;
  if (at < 0) return title;
  return (
    <>
      {title.slice(0, at)}
      <span className="whitespace-nowrap">{number}</span>
      {title.slice(at + number.length)}
    </>
  );
}

function TimelinePanel({ d, tz, onLost }: { d: TicketDetail; tz: string; onLost: (text: string) => void }) {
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
    <section className={cn(CARD, SECTION, "lg:col-start-1 lg:row-start-2")}>
      <PanelHeader title="时间线" hint="平台事件与人工操作按时间排列，右侧标来源，与审计日志「来源」一致" />
      {/* 图标之间用一条竖线连起来；备注正文是人写的内容，用正文字号单独成块 */}
      <ol className="flex flex-col">
        {d.events.map((e, i) => {
          const Icon = EVENT_ICON[e.type];
          const isNote = e.type === "note";
          return (
            <li key={e.id} className="relative flex items-start gap-3 pb-4 last:pb-0">
              {i < d.events.length - 1 && <span className="absolute top-9 bottom-1 left-4 w-px -translate-x-1/2 bg-border" aria-hidden="true" />}
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted">
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1 pt-1.5">
                <p className="text-sm text-balance [overflow-wrap:anywhere]">{eventTitle(e.title, d.ticket.number)}</p>
                {isNote && e.detail && <p className="mt-1.5 rounded-(--semantic-radius-md) bg-muted px-3 py-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{e.detail}</p>}
                <p className="mt-1 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                  <time dateTime={e.at} className="tabular-nums">
                    {inTz(e.at, tz)}
                  </time>
                  {!isNote && e.detail && <span className="[overflow-wrap:anywhere]">{e.detail}</span>}
                </p>
              </div>
              <span className="flex pt-1.5">
                <SourceTag source={e.source} />
              </span>
            </li>
          );
        })}
      </ol>
      {d.permissions.canNote && (
        <form noValidate onSubmit={form.handleSubmit((v) => add.mutate(v))} className="mt-5 border-t border-border pt-4">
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
                {/* 报错在左，字数和提交在右，同一行：出现报错时按钮不下移 */}
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1 basis-40">{fieldState.error && <FieldError>{fieldState.error.message}</FieldError>}</div>
                  <div className="ml-auto flex items-center gap-3">
                    <p id="ticket-note-count" className={cn("shrink-0 text-xs tabular-nums", noteLength > NOTE_MAX ? "text-destructive" : "text-muted-foreground")}>
                      {noteLength} / {NOTE_MAX}
                    </p>
                    <Button type="submit" variant="outline" className={TOUCH} disabled={add.isPending}>
                      {add.isPending ? <Spinner /> : <PlusIcon />}
                      加备注
                    </Button>
                  </div>
                </div>
              </Field>
            )}
          />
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

function DuePanel({ d, tz, now }: { d: TicketDetail; tz: string; now: number }) {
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
    <section className={cn(SECTION, "border-t border-border")}>
      {/* 有截止时间时，来源写在截止时间那一行，口径与提醒规则收进「i」；没有截止时间时那句话就是当前状态，照常显示 */}
      <PanelHeader title="时限" description={!t.dueAt && t.dueSource ? DUE_SOURCE_LABEL[t.dueSource] : undefined} hint={t.dueAt ? explain : undefined}>
        {d.permissions.canChangeDue ? (
          <Button variant="outline" size="sm" className={TOUCH} onClick={openIt}>
            <CalendarClockIcon />
            改时限
          </Button>
        ) : (
          open &&
          t.dueSource === "platform" &&
          d.permissions.canAssign && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="sm" className={TOUCH} aria-disabled="true" aria-label="改时限（不可用：平台截止不能改）">
                  <CalendarClockIcon />
                  改时限
                </Button>
              </TooltipTrigger>
              <TooltipContent>时限来自平台截止字段，不能改</TooltipContent>
            </Tooltip>
          )
        )}
      </PanelHeader>
      {r && (
        <>
          <p className={cn("flex items-center gap-1.5 text-xl leading-7 font-semibold tabular-nums", level === "overdue" && "text-destructive", level === "soon" && "text-(--semantic-color-feedback-warning)")}>
            {level === "soon" && <TriangleAlertIcon className="size-5 shrink-0" aria-hidden="true" />}
            {r.text}
          </p>
          <DueBar ticket={t} now={now} className="mt-2 mb-3 max-w-none" />
        </>
      )}
      {t.dueAt && (
        <p className="text-sm tabular-nums">
          {t.dueSource ? DUE_SOURCE_LABEL[t.dueSource] : "截止"} {inTz(t.dueAt, tz, "yyyy-MM-dd HH:mm")}
        </p>
      )}
      {!t.dueAt && <p className="text-xs text-pretty text-muted-foreground [overflow-wrap:anywhere]">{explain}</p>}
    </section>
  );
}

function RelatedPanel({ d, tz }: { d: TicketDetail; tz: string }) {
  const { conversation: c, order: o, afterSale: a } = d.related;
  const platform = d.ticket.shop.platform;
  return (
    <section className={cn(SECTION, "border-t border-border")}>
      <PanelHeader title="关联" />
      {!c && !o && !a ? (
        <p className="text-sm text-muted-foreground">这张工单没有关联会话或订单。</p>
      ) : (
        <ul className="flex flex-col">
          {c && (
            <RelatedRow
              kind="会话"
              title={c.buyerName}
              facts={[HANDLING_LABEL[c.handlingState], c.claimedByName ? `处理人 ${c.claimedByName}` : null, c.lastMessageAt ? `最近消息 ${inTz(c.lastMessageAt, tz)}` : null]}
              href={`/wb/${c.id}`}
              action="打开会话"
            />
          )}
          {o && <RelatedRow kind="订单" title={o.externalOrderId} facts={[o.itemsText, `${o.currency} ${o.total}`, platformStatusText(platform, o.platformStatus)]} href={`/orders?order=${o.id}`} action="订单" />}
          {a && <RelatedRow kind={a.kind === "return" ? "退货单" : "取消申请"} title={a.externalId} facts={[platformStatusText(platform, a.platformStatus), a.reason ? `原因「${a.reason}」` : null]} />}
        </ul>
      )}
    </section>
  );
}

function RelatedRow({ kind, title, facts, href, action }: { kind: string; title: string; facts: Array<string | null>; href?: string; action?: string }) {
  const shown = facts.filter(Boolean);
  return (
    <li className="flex items-start justify-between gap-3 border-t border-border py-3 first:border-0 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <p className="text-sm [overflow-wrap:anywhere]">
          <span className="text-muted-foreground">{kind}</span> <span className="font-medium tabular-nums">{title}</span>
        </p>
        {shown.length > 0 && (
          <p className="mt-0.5 text-xs text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
            <Facts items={shown} />
          </p>
        )}
      </div>
      {href && action && (
        // 手机上点按高度 44px，负外边距让它仍和第一行文字对齐
        <Link href={href} className="focus-ring inline-flex shrink-0 items-center gap-0.5 rounded-sm text-xs leading-5 font-semibold text-(--semantic-color-text-link) underline-offset-4 hover:underline max-md:-my-3 max-md:min-h-11">
          {action}
          <ChevronRightIcon className="size-4" aria-hidden="true" />
        </Link>
      )}
    </li>
  );
}

type StatusAction = Extract<TicketNextAction, { kind: "status" }>;

function ActionsPanel({ d, me, tz }: { d: TicketDetail; me: Me; tz: string }) {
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

  // 状态：手动类工单且有可改的状态时是下拉；否则只显示当前状态，已结束的写结束时间或作废原因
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

  // 动作按钮：主操作在最前（每屏一个实底按钮），其余描边；作废单独一行
  const actions: ReactNode[] = [];
  const platformOpen = open && t.platformDriven;
  if (platformOpen) {
    if (as) {
      actions.push(
        <Button key="handle" className={ACTION_BTN} onClick={() => setHandling(true)}>
          <HandIcon />
          处理申请
        </Button>,
      );
      if (t.orderId) {
        actions.push(
          <Button key="order" asChild variant="outline" className={ACTION_BTN}>
            <Link href={`/orders?order=${t.orderId}`}>
              <ArrowUpRightIcon />
              在订单页查看
            </Link>
          </Button>,
        );
      }
    } else if (t.orderId) {
      actions.push(
        <Button key="order" asChild className={ACTION_BTN}>
          <Link href={`/orders?order=${t.orderId}`}>
            <HandIcon />
            去订单处理申请
          </Link>
        </Button>,
      );
    }
    actions.push(
      <Tooltip key="platform-close">
        <TooltipTrigger asChild>
          <Button variant="outline" className={ACTION_BTN} aria-disabled="true" aria-label={`由平台事件关闭（不可用：${PLATFORM_HINT}）`}>
            <LockIcon />
            由平台事件关闭
          </Button>
        </TooltipTrigger>
        <TooltipContent className="max-w-64">{PLATFORM_HINT}</TooltipContent>
      </Tooltip>,
    );
  } else if (open && d.permissions.canChangeStatus) {
    if (primary) {
      actions.push(
        <Button key="primary" className={ACTION_BTN} onClick={() => run(primary)} disabled={change.isPending}>
          {change.isPending ? <Spinner /> : primary.status === "resolved" ? <CheckIcon /> : <ArrowRightIcon />}
          {primary.label}
        </Button>,
      );
    }
    if (resolve && primary !== resolve) {
      actions.push(
        <Button key="resolve" variant="outline" className={ACTION_BTN} onClick={() => run(resolve)} disabled={change.isPending}>
          <CheckIcon />
          {resolve.label}
        </Button>,
      );
    }
  }
  const showVoid = open && d.permissions.canVoid;

  return (
    <section className={SECTION}>
      <PanelHeader title="操作" />
      <div className="flex flex-col gap-4">
        <div className="flex flex-col items-start gap-1.5">
          <span id="ticket-status-label" className={FIELD_LABEL}>
            状态
          </span>
          {canPickStatus ? (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className={cn("w-full justify-between px-2", TOUCH)} aria-labelledby="ticket-status-label ticket-status-value" disabled={change.isPending}>
                  <span id="ticket-status-value" className="flex min-w-0">
                    <StatusTag ticket={t} />
                  </span>
                  <ChevronDownIcon className="text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-(--radix-dropdown-menu-trigger-width)">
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
            <>
              <StatusTag ticket={t} />
              {statusSub && <p className="text-xs text-pretty text-muted-foreground tabular-nums [overflow-wrap:anywhere]">{statusSub}</p>}
            </>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="flex items-center gap-1">
            <span id="ticket-assignee-label" className={FIELD_LABEL}>
              负责人
            </span>
            {d.permissions.canAssign && <HintIcon label="负责人说明">只列负责这家店的成员；改派后通知新负责人</HintIcon>}
          </span>
          {d.permissions.canAssign ? (
            <>
              <Select value={t.assignee?.id ?? ""} onValueChange={(v) => assign.mutate(v)} disabled={assign.isPending}>
                <SelectTrigger id="ticket-assignee" aria-labelledby="ticket-assignee-label" aria-describedby="ticket-assignee-desc" className={cn("w-full", TOUCH)}>
                  <span className="flex min-w-0 flex-1 items-baseline gap-2">
                    <span className="truncate">
                      <SelectValue placeholder="未指派">{t.assignee?.name}</SelectValue>
                    </span>
                    {assigneeRole && <span className="shrink-0 text-xs text-muted-foreground">{ROLE_LABEL[assigneeRole]}</span>}
                  </span>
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
              <p id="ticket-assignee-desc" className="sr-only">
                只列负责这家店的成员；改派后通知新负责人
              </p>
            </>
          ) : (
            <p className="text-sm font-medium [overflow-wrap:anywhere]">{`${t.assignee?.name ?? "未指派"}${t.assignee?.id === me.active.membershipId ? "（本人）" : ""}`}</p>
          )}
        </div>
        {(actions.length > 0 || showVoid) && (
          <div className="flex flex-col gap-3 border-t border-border pt-4">
            {actions.length > 0 && <div className="flex flex-wrap gap-2">{actions}</div>}
            {/* 置灰按钮的原因在触屏上悬停不出来，这里写成一行常驻说明 */}
            {platformOpen && (as || t.orderId) && <p className="text-xs text-balance text-muted-foreground">{PLATFORM_HINT}</p>}
            {showVoid && (
              <Button variant="destructive" size="sm" className={cn("self-start", TOUCH)} onClick={voidDlg.openIt}>
                <BanIcon />
                作废
              </Button>
            )}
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
      <Button variant="outline" size="sm" className={TOUCH} onClick={openIt}>
        <SendIcon />
        转发到飞书
      </Button>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="outline" size="sm" className={TOUCH} aria-disabled="true" aria-label={`转发到飞书（不可用：${d.feishu.reason ?? "现在不能转发"}）`}>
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
