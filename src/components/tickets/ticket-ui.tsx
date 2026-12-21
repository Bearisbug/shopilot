"use client";

// 工单页面共用的小块：时限条与剩余时间、负责人、来源标签、类型图标。
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { ArrowLeftRightIcon, BanIcon, CircleCheckIcon, CircleDashedIcon, CircleDotIcon, ClipboardCheckIcon, HourglassIcon, PackageSearchIcon, ReceiptTextIcon, TriangleAlertIcon, TruckIcon, Undo2Icon, UserRoundIcon, XCircleIcon, type LucideIcon } from "lucide-react";
import { OPEN_TICKET_STATUSES, statusText, type TicketItem, type TicketStatus, type TicketType } from "@/contracts/tickets";
import { cn } from "@/lib/utils";

export const TYPE_ICON: Record<TicketType, LucideIcon> = {
  return_refund: Undo2Icon,
  cancel_request: XCircleIcon,
  logistics: TruckIcon,
  invoice: ReceiptTextIcon,
  stock: PackageSearchIcon,
  handover: ArrowLeftRightIcon,
  internal: ClipboardCheckIcon,
};

export const STATUS_ICON: Record<TicketStatus, LucideIcon> = {
  open: CircleDashedIcon,
  in_progress: CircleDotIcon,
  waiting: HourglassIcon,
  resolved: CircleCheckIcon,
  closed: CircleCheckIcon,
  void: BanIcon,
};

/** 状态的柔色：待处理蓝、处理中青、等待中琥珀、已解决绿；已关闭与已作废不再要人动，用中性色 */
export const STATUS_TONE: Record<TicketStatus, string> = {
  open: "bg-(--semantic-color-dashboard-blue-soft) text-(--semantic-color-dashboard-blue-text)",
  in_progress: "bg-(--semantic-color-dashboard-teal-soft) text-(--semantic-color-dashboard-teal-text)",
  waiting: "bg-(--semantic-color-dashboard-amber-soft) text-(--semantic-color-dashboard-amber-text)",
  resolved: "bg-(--semantic-color-dashboard-green-soft) text-(--semantic-color-dashboard-green-text)",
  closed: "bg-muted text-muted-foreground",
  void: "bg-muted text-muted-foreground",
};
/** 状态标签的字色：标签不带底色，排在行首或表格列里时字和左边线对齐 */
export const STATUS_INK: Record<TicketStatus, string> = {
  open: "text-(--semantic-color-dashboard-blue-text)",
  in_progress: "text-(--semantic-color-dashboard-teal-text)",
  waiting: "text-(--semantic-color-dashboard-amber-text)",
  resolved: "text-(--semantic-color-dashboard-green-text)",
  closed: "text-muted-foreground",
  void: "text-muted-foreground",
};
const PENDING_CANCEL_INK = "font-semibold text-(--semantic-color-dashboard-orange-text)";

/** 买家申请取消、还没人处理：列表、看板、详情都按紧急项显示 */
export function isPendingCancel(t: Pick<TicketItem, "type" | "status">): boolean {
  return t.type === "cancel_request" && t.status === "open";
}

/** 状态标签：图标 + 带色的文字，颜色之外靠图标和文字辨认 */
export function StatusTag({ ticket, className }: { ticket: Pick<TicketItem, "type" | "status" | "waitingOn" | "phase" | "platformStatus">; className?: string }) {
  const urgent = isPendingCancel(ticket);
  const Icon = urgent ? TriangleAlertIcon : STATUS_ICON[ticket.status];
  return (
    <span
      title={ticket.platformStatus ?? undefined}
      className={cn("inline-flex min-h-5 max-w-full items-center gap-1 text-xs font-medium [overflow-wrap:anywhere]", urgent ? PENDING_CANCEL_INK : STATUS_INK[ticket.status], className)}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      {statusText(ticket)}
    </span>
  );
}

/** 时限时长的唯一写法：48 小时及以上「N 天」，以下「N 小时 M 分」，1 小时内「M 分」 */
export function dueDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const totalMin = Math.max(1, Math.floor(s / 60));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h >= 48) return `${Math.floor(h / 24)} 天`;
  if (h === 0) return `${m} 分`;
  return `${h} 小时${m ? ` ${m} 分` : ""}`;
}

/** 剩余时间：now 由调用方传入（取数时刻），渲染保持纯函数 */
export function remaining(dueAt: string | null, now: number): { sec: number; overdue: boolean; text: string } | null {
  if (!dueAt) return null;
  const sec = Math.round((new Date(dueAt).getTime() - now) / 1000);
  return sec < 0 ? { sec, overdue: true, text: `已超时 ${dueDuration(-sec)}` } : { sec, overdue: false, text: `剩 ${dueDuration(sec)}` };
}

export const DUE_SOURCE_LABEL = { platform: "平台截止", merchant: "商户时限" } as const;
const SOON_SEC = 6 * 3600;

/** overdue：已超时；soon：6 小时内到期（与统计「6 小时内到期」同一阈值） */
export function dueLevel(r: { sec: number; overdue: boolean } | null): "overdue" | "soon" | "normal" {
  if (!r) return "normal";
  if (r.overdue) return "overdue";
  return r.sec <= SOON_SEC ? "soon" : "normal";
}

const DUE_TONE = { overdue: "text-destructive", soon: "text-(--console-text-warning)", normal: "text-muted-foreground" } as const;

const DUE_FILL = { overdue: "bg-(--semantic-color-feedback-error)", soon: "bg-(--semantic-color-feedback-warning)", normal: "bg-primary" } as const;

export function dueTone(r: { sec: number; overdue: boolean } | null): string {
  return DUE_TONE[dueLevel(r)];
}

/** 时限状态文字：「剩 N 小时 M 分」「已超时 N 天」；临近到期带三角图标与 warning 色，超时用 error 色 */
export function DueStatus({ dueAt, now, className }: { dueAt: string | null; now: number; className?: string }) {
  const r = remaining(dueAt, now);
  if (!r) return null;
  const level = dueLevel(r);
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap tabular-nums", dueTone(r), className)}>
      {level === "soon" && <TriangleAlertIcon className="size-4 shrink-0" aria-hidden="true" />}
      {level === "overdue" && <span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />}
      {r.text}
    </span>
  );
}

/** 时限条：已用掉的比例（建单到截止），数值写在旁边；6 小时内到期用 warning 色，超时用 error 色 */
export function DueBar({ ticket, now, className }: { ticket: Pick<TicketItem, "dueAt" | "createdAt" | "status">; now: number; className?: string }) {
  if (!ticket.dueAt || !OPEN_TICKET_STATUSES.includes(ticket.status)) return null;
  const start = new Date(ticket.createdAt).getTime();
  const end = new Date(ticket.dueAt).getTime();
  const level = dueLevel(remaining(ticket.dueAt, now));
  const pct = end <= start ? 100 : Math.min(100, Math.max(0, ((now - start) / (end - start)) * 100));
  return (
    <div className={cn("flex h-1.5 w-full max-w-32 gap-0.5", className)} aria-hidden="true">
      {pct > 0 && <div className={cn("rounded-full", DUE_FILL[level])} style={{ width: `${Math.max(pct, 4)}%` }} />}
      {pct < 100 && <div className="flex-1 rounded-full bg-border" />}
    </div>
  );
}

/** 列表的时限单元：首行「剩 3 小时 20 分」+ 来源，下面是时限条。首行行高 20px，和同一行其他列的首行落在同一条基线上 */
export function DueCell({ ticket, now, inline }: { ticket: TicketItem; now: number; inline?: boolean }) {
  const open = OPEN_TICKET_STATUSES.includes(ticket.status);
  const r = open ? remaining(ticket.dueAt, now) : null;
  if (!r) return <span className="text-xs leading-5 text-muted-foreground">{open && ticket.status === "waiting" ? "等待中不计时" : "—"}</span>;
  const source = ticket.dueSource ? DUE_SOURCE_LABEL[ticket.dueSource] : "";
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="flex flex-wrap items-center gap-x-2 text-xs leading-5">
        <DueStatus dueAt={ticket.dueAt} now={now} className="font-medium" />
        {inline && source ? <span className="text-muted-foreground">{source}</span> : null}
      </p>
      <DueBar ticket={ticket} now={now} />
      {!inline && <p className="text-xs text-muted-foreground">{source}</p>}
    </div>
  );
}

export function Initial({ name, className }: { name: string; className?: string }) {
  const ch = Array.from(name.trim())[0]?.toUpperCase() ?? "?";
  return (
    <span aria-hidden="true" className={cn("flex size-7 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground", className)}>
      {ch}
    </span>
  );
}

/** 列表里的头像位：直径 24px，上下各让出 2px，只占一行文字的 20px 高，名字和同一行其他列的首行落在同一条基线上 */
const ROW_AVATAR = "-my-0.5 size-6";

export function AssigneeCell({ assignee, small }: { assignee: TicketItem["assignee"]; small?: boolean }) {
  if (!assignee) {
    if (small) return <span className="text-sm text-muted-foreground">未指派</span>;
    // 留出和头像等宽的空位，「未指派」与有负责人的名字左缘对齐
    return (
      <span className="flex items-center gap-2 text-sm text-muted-foreground">
        <span aria-hidden="true" className={cn("flex shrink-0 items-center justify-center rounded-full bg-secondary text-(--aui-muted)", ROW_AVATAR)}>
          <UserRoundIcon className="size-3.5" />
        </span>
        未指派
      </span>
    );
  }
  return (
    <span className="flex max-w-full min-w-0 items-center gap-2">
      <Initial name={assignee.name} className={small ? "size-6" : ROW_AVATAR} />
      <span className={cn("truncate", small ? "text-xs" : "text-sm")} title={assignee.name}>{assignee.name}</span>
    </span>
  );
}

/** 时间线来源：page = 页面、system = 系统、webhook = 平台（与审计日志「来源」一致） */
export const SOURCE_LABEL = { page: "页面", system: "系统", webhook: "平台" } as const;

export function SourceTag({ source }: { source: keyof typeof SOURCE_LABEL }) {
  return <span className="inline-flex h-5 shrink-0 items-center rounded-sm bg-well px-1.5 text-xs text-muted-foreground">{SOURCE_LABEL[source]}</span>;
}

/** 本地时间输入（datetime-local）与 ISO 互转，按商户时区解释 */
export function toLocalInput(iso: string | null, tz: string): string {
  if (!iso) return "";
  return format(new TZDate(new Date(iso), tz), "yyyy-MM-dd'T'HH:mm");
}

export function fromLocalInput(value: string, tz: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const d = new TZDate(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, tz);
  return new Date(d.getTime()).toISOString();
}
