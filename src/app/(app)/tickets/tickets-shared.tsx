"use client";

// 工单列表与看板共用：页头（统计摘要、列表 / 看板切换）、关键数字条与新建工单入口、改状态。
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { toast } from "sonner";
import { STATUS_LABEL, WAITING_LABEL, statusText, type TicketItem, type TicketStats, type WaitingOn } from "@/contracts/tickets";
import { useOrderDetail } from "@/components/orders/order-ui";
import { NewTicketDialog } from "@/components/tickets/new-ticket-dialog";
import { dueDuration } from "@/components/tickets/ticket-ui";
import { useDialogParam } from "@/components/shell/global-dialogs";
import { PageHeader } from "@/components/shell/page";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, api, errorText } from "@/lib/api";
import { duration } from "@/lib/format";
import { cn } from "@/lib/utils";

/** 列表与看板最近一次的地址（含筛选），工单详情的「返回列表」用 */
export const LIST_URL_KEY = "shopilot:tickets-list-url";

/** 列表与看板轮询 10 秒，标签页不可见时暂停（DESIGN §15） */
export const ticketsPoll = () => (typeof document !== "undefined" && document.visibilityState === "hidden" ? false : 10_000);

/** 页内筛选写进 URL（INT-020）；回到默认值时删掉参数 */
export function useQueryParam(name: string, fallback: string) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const value = params.get(name) ?? fallback;
  const set = (v: string) => {
    const next = new URLSearchParams(params.toString());
    if (v === fallback) next.delete(name);
    else next.set(name, v);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  return [value, set] as const;
}

function dueBreakdown(s: TicketStats): string[] {
  const parts = [`平台截止 ${s.openPlatformDue}`, `商户时限 ${s.openMerchantDue}`];
  const withoutDue = s.open - s.openPlatformDue - s.openMerchantDue;
  if (withoutDue > 0) parts.push(`无时限 ${withoutDue}`);
  return parts;
}

export function statsFacts(s: TicketStats | undefined): string {
  if (!s) return " ";
  return `未结 ${s.open} · 6 小时内到期 ${s.due6h} · 已超时 ${s.overdue} · ${dueBreakdown(s).join(" 张 / ")} 张`;
}

const VIEWS = [
  { href: "/tickets", label: "列表" },
  { href: "/tickets/board", label: "看板" },
] as const;

/** 页头吸顶（滚动时关键数字条从它下面滑过）；loading 为真时数字条显示骨架 */
export function TicketsFrame({ stats, loading, children }: { stats: TicketStats | undefined; loading?: boolean; children: React.ReactNode }) {
  const pathname = usePathname();
  const params = useSearchParams();

  // 工单详情的「返回列表」回到带筛选的这一页
  useEffect(() => {
    const next = new URLSearchParams(params.toString());
    next.delete("dialog");
    next.delete("order");
    const qs = next.toString();
    sessionStorage.setItem(LIST_URL_KEY, qs ? `${pathname}?${qs}` : pathname);
  }, [pathname, params]);
  return (
    <>
      <PageHeader title="工单" facts={statsFacts(stats)} className="sticky top-0 z-10 bg-background pb-3">
        <nav aria-label="工单视图">
          <ul className="flex rounded-full border border-border p-0.5">
            {VIEWS.map((v) => {
              const active = pathname === v.href;
              return (
                <li key={v.href}>
                  <Link
                    href={v.href}
                    aria-current={active ? "page" : undefined}
                    className={cn("state-layer focus-ring inline-flex h-8 items-center rounded-full px-4 text-sm", active ? "bg-accent font-semibold text-(--semantic-color-text-link)" : "text-muted-foreground")}
                  >
                    {v.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </PageHeader>
      <KeyFigures stats={stats} loading={loading} />
      {children}
      <NewTicketEntry />
    </>
  );
}

const FIGURE_TONE = { warn: "text-(--semantic-color-feedback-warning)", error: "text-destructive" } as const;

/** 关键数字一格：大数字在上，名称与补充说明在底行；DOM 里名称在前，读屏先读名称 */
function Figure({ label, value, note, tone, badge }: { label: string; value: number; note?: React.ReactNode; tone?: "warn" | "error"; badge?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col justify-between gap-4 bg-background px-4 py-4 lg:min-h-28">
      <div className="order-2 flex flex-wrap items-end justify-between gap-x-3 gap-y-0.5 text-xs">
        <p className="font-medium">{label}</p>
        {note && <p className={cn("min-w-0 text-pretty [overflow-wrap:anywhere]", tone ? FIGURE_TONE[tone] : "text-muted-foreground")}>{note}</p>}
      </div>
      <div className="order-1 flex flex-wrap items-start justify-between gap-2">
        <p className={cn("flex items-baseline gap-1 tabular-nums", value > 0 && tone && FIGURE_TONE[tone])}>
          <span className="text-(length:--semantic-typography-figure-font-size) leading-none font-semibold tracking-tight">{value}</span>
          <span className="text-xs text-muted-foreground">张</span>
        </p>
        {badge}
      </div>
    </div>
  );
}

/** 横向关键数字条 + 新建工单入口（PAGE-TICKETS、PAGE-TICKETS-BOARD 共用，数字全部来自接口 stats） */
function KeyFigures({ stats: s, loading }: { stats: TicketStats | undefined; loading?: boolean }) {
  const dialog = useDialogParam("ticket");
  const grid = "grid grid-cols-2 gap-px border-y border-border bg-border lg:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,0.8fr)]";
  if (!s) {
    if (!loading) return null;
    return (
      <div className={grid} aria-busy="true" aria-label="正在加载工单统计">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className={cn("flex flex-col justify-between gap-4 bg-background px-4 py-4 lg:min-h-28", i === 4 && "col-span-2 lg:col-span-1")}>
            <Skeleton className="h-10 w-16 animate-none bg-muted motion-safe:animate-pulse" />
            <Skeleton className="h-4 w-24 animate-none bg-muted motion-safe:animate-pulse" />
          </div>
        ))}
      </div>
    );
  }
  return (
    <section aria-label="工单关键数字" className={grid}>
      <Figure
        label="未结"
        value={s.open}
        note={
          <span className="flex flex-wrap gap-x-3 gap-y-0.5">
            {dueBreakdown(s).map((part) => <span key={part} className="whitespace-nowrap">{part}</span>)}
          </span>
        }
      />
      <Figure
        label="6 小时内到期"
        value={s.due6h}
        tone={s.due6h ? "warn" : undefined}
        note={
          s.due6h ? (
            <span className="inline-flex items-center gap-1">
              <TriangleAlertIcon className="size-3.5 shrink-0" aria-hidden="true" />
              {s.due6hNumbers.join(" · ")}
            </span>
          ) : (
            "没有临近到期的工单"
          )
        }
      />
      <Figure
        label="已超时"
        value={s.overdue}
        tone={s.overdue ? "error" : undefined}
        note={s.overdueOldest ? undefined : "没有超时工单"}
        badge={
          s.overdueOldest && (
            <span className="inline-flex h-6 items-center gap-1.5 rounded-sm border border-destructive px-2 text-xs whitespace-nowrap text-destructive tabular-nums">
              <span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
              {s.overdueOldest.number} · 已超时 {dueDuration(s.overdueOldest.overdueSec)}
            </span>
          )
        }
      />
      <Figure label="本周已解决" value={s.resolvedThisWeek} note={s.resolveMedianSec === null ? "本周还没有解决的工单" : `解决时长中位 ${duration(s.resolveMedianSec)}`} />
      <button type="button" onClick={dialog.openIt} className="state-layer focus-ring col-span-2 flex items-center justify-center gap-3 bg-background px-4 py-4 lg:col-span-1 lg:flex-col lg:gap-2">
        <span className="flex size-11 items-center justify-center rounded-full bg-primary text-primary-foreground" aria-hidden="true">
          <PlusIcon className="size-5" />
        </span>
        <span className="text-sm font-semibold text-(--semantic-color-text-link)">新建工单</span>
      </button>
    </section>
  );
}

/** 建工单弹层；从订单抽屉进来时带 ?order=，读到订单后预填店铺与关联订单 */
function NewTicketEntry() {
  const { open } = useDialogParam("ticket");
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const orderParam = params.get("order");
  const order = useOrderDetail(open ? orderParam : null);

  // 弹层关掉后去掉它带来的 order，下次「新建工单」不再预填
  useEffect(() => {
    if (open || !orderParam) return;
    const next = new URLSearchParams(params.toString());
    next.delete("order");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [open, orderParam, params, pathname, router]);

  if (!open || !orderParam || order.isError) return <NewTicketDialog />;
  if (!order.data) return null;
  const o = order.data.order;
  return (
    <NewTicketDialog
      shopId={o.shop.id}
      buyerName={o.buyerName ?? undefined}
      orderId={o.id}
      orders={[
        {
          id: o.id,
          externalOrderId: o.externalOrderId,
          status: o.platformStatus,
          total: o.total,
          currency: o.currency,
          items: o.items,
          afterSales: order.data.afterSales.map((a) => ({ id: a.id, kind: a.kind, externalId: a.externalId, platformStatus: a.platformStatus, open: a.open })),
        },
      ]}
    />
  );
}

export const STATUS_OPTIONS: Array<{ status: "in_progress" | "waiting" | "resolved"; waitingOn?: WaitingOn; label: string }> = [
  { status: "in_progress", label: STATUS_LABEL.in_progress },
  { status: "waiting", waitingOn: "buyer", label: `等待中 · ${WAITING_LABEL.buyer}` },
  { status: "waiting", waitingOn: "platform", label: `等待中 · ${WAITING_LABEL.platform}` },
  { status: "waiting", waitingOn: "internal", label: `等待中 · ${WAITING_LABEL.internal}` },
  { status: "resolved", label: STATUS_LABEL.resolved },
];

/** 手动类改状态（API-TKT-004）：409 冲突时提示并刷新 */
export function useChangeStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { ticket: Pick<TicketItem, "id" | "number" | "version">; status: "in_progress" | "waiting" | "resolved"; waitingOn?: WaitingOn }) =>
      api.post<TicketItem>(`/api/v1/tickets/${v.ticket.id}/status`, { status: v.status, waitingOn: v.waitingOn, version: v.ticket.version }),
    onSuccess: (t) => toast.success(`${t.number} 已改为 ${t.status === "waiting" && t.waitingOn ? `等待中 · ${WAITING_LABEL[t.waitingOn]}` : STATUS_LABEL[t.status]}`),
    onError: (e) => {
      if (e instanceof ApiError && e.type === "conflict") {
        const cur = (e.problem.extra as { current?: { status: TicketItem["status"]; waitingOn: WaitingOn | null } } | undefined)?.current;
        toast.error("工单刚被别人改过，已刷新", { description: cur ? `现在是「${statusText(cur)}」` : undefined });
      } else toast.error("没有改成", { description: errorText(e) });
    },
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: ["tickets"] });
      qc.invalidateQueries({ queryKey: ["ticket", v.ticket.id] });
      qc.invalidateQueries({ queryKey: ["nav-summary"] });
    },
  });
}
