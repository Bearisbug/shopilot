"use client";

import { ClipboardPlusIcon, EllipsisIcon, ExternalLinkIcon, FileTextIcon, MessageSquareIcon, PackageXIcon, ReceiptIcon, XIcon } from "lucide-react";
import Link from "next/link";
import type { OrderDetail } from "@/contracts/orders";
import { PlatformBadge } from "@/components/common/platform-badge";
import { DueText, KV, progressText, SendStatus, StatusGroupText, TICKET_TYPE_LABEL, useOrderDetail } from "@/components/orders/order-ui";
import { EmptyState, ErrorState, LoadingRows } from "@/components/shell/page";
import { OrderItems } from "@/components/orders/order-items";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useCan } from "@/hooks/use-me";
import { ApiError } from "@/lib/api";
import { inTz, money } from "@/lib/format";
import { platformStatusText } from "@/lib/ticket-text";
import { useUrlParams } from "./orders-frame";
import { PropGrid } from "@/components/common/prop-grid";

const TICKET_STATUS: Record<string, string> = { open: "待处理", in_progress: "处理中", waiting: "等待中", resolved: "已解决", closed: "已关闭", void: "已作废" };

/** 订单详情抽屉（REQ-ORD-003）：?order=<订单 ID> */
export function OrderDrawer({ tz }: { tz: string }) {
  const { params, update } = useUrlParams();
  return (
    <OrderSheet
      orderId={params.get("order")}
      tz={tz}
      open={(dialog, extra = {}) => update({ dialog, ...extra }, "push")}
      close={() => update({ order: null, dialog: null, afterSale: null, invoice: null })}
    />
  );
}

type SheetProps = {
  orderId: string | null;
  tz: string;
  /** 打开订单相关弹层：cancel、invoice、ticket、cancel-request、return-review、invoice-detail，由宿主页按 dialog 参数挂载 */
  open: (dialog: string, extra?: Record<string, string>) => void;
  close: () => void;
  /** 工作台里打开：底部「打开会话」换成「在订单页打开」，建工单走工作台的建工单弹层（关联当前会话） */
  workbench?: boolean;
};

/** 订单详情侧栏：订单页由 OrderDrawer 按 ?order= 打开，工作台按 ?orderDetail= 打开 */
export function OrderSheet({ orderId, tz, open, close, workbench = false }: SheetProps) {
  return (
    <Sheet open={!!orderId} onOpenChange={(o) => !o && close()}>
      <SheetContent className="w-full overscroll-contain data-[side=right]:sm:max-w-lg" aria-describedby={undefined}>
        {orderId && <DrawerBody key={orderId} orderId={orderId} tz={tz} open={open} close={close} workbench={workbench} />}
      </SheetContent>
    </Sheet>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    // 分组之间靠留白隔开（加上外层 16px 间距共 32px），不再画分割线；线只留给组内的条目之间
    <section aria-labelledby={id} className="pt-group">
      <h3 id={id} className="mb-2 text-sm font-semibold">
        {title}
      </h3>
      {children}
    </section>
  );
}

function DrawerBody({ orderId, tz, open, close, workbench }: Omit<SheetProps, "orderId"> & { orderId: string }) {
  const q = useOrderDetail(orderId);
  const canHandle = useCan()("orders.use");
  // 404（含地址里的订单 ID 不合法）是确定结果，只给关闭；其他错误才给重试
  const notFound = q.error instanceof ApiError && (q.error.type === "not-found" || q.error.type === "validation");
  if (q.isPending || q.isError)
    return (
      <>
        <SheetHeader>
          <SheetTitle>订单详情</SheetTitle>
        </SheetHeader>
        <div className="px-4">
          {q.isPending ? (
            <LoadingRows rows={6} />
          ) : notFound ? (
            <EmptyState
              icon={PackageXIcon}
              title="找不到这张订单"
              description="它可能不存在，或不在你负责的店铺里。"
              action={
                <Button variant="outline" onClick={close}>
                  关闭
                </Button>
              }
            />
          ) : (
            <ErrorState error={q.error} onRetry={() => q.refetch()} />
          )}
        </div>
      </>
    );
  const d: OrderDetail = q.data;
  const o = d.order;
  const r = o.recipient;
  const progress = o.statusGroup === "to_ship" ? "" : progressText(o, tz);
  return (
    <>
      <SheetHeader className="border-b border-border pr-12">
        <SheetTitle className="text-lg tabular-nums">{o.externalOrderId}</SheetTitle>
        <SheetDescription className="flex flex-wrap items-center gap-2">
          <PlatformBadge platform={o.shop.platform} market={o.shop.market} />
          {o.shop.name}
          {o.sellerUrl && (
            <a href={o.sellerUrl} target="_blank" rel="noopener noreferrer" className="focus-ring inline-flex items-center gap-1 rounded-sm text-(--semantic-color-text-link) underline-offset-4 hover:underline">
              在卖家后台打开
              <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
            </a>
          )}
        </SheetDescription>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
          <p className="inline-flex flex-wrap items-center gap-x-2 text-sm">
            <span className="sr-only">状态</span>
            <StatusGroupText order={o} className="font-semibold" />
          </p>
          <p className="text-xl leading-none font-semibold tracking-tight tabular-nums">
            <span className="sr-only">金额 </span>
            {money(o.total, o.currency)}
          </p>
        </div>
      </SheetHeader>
      <div className="scroll-y flex min-h-0 flex-1 flex-col gap-4 px-4 py-4">
        <PropGrid>
          <KV label="买家">{o.buyerName ?? "—"}</KV>
          <KV label="下单">{inTz(o.createdAt, tz, "yyyy-MM-dd HH:mm")}</KV>
          {o.shipByAt && (o.statusGroup === "to_ship" || o.statusGroup === "unpaid" || o.statusGroup === "in_cancel") && <KV label="最晚发货">{inTz(o.shipByAt, tz, "yyyy-MM-dd HH:mm")}</KV>}
          <KV label="商品" wide>
            <OrderItems items={o.items} currency={o.currency} clamp={false} />
          </KV>
          {progress && <KV label="进展" wide>{progress}</KV>}
          <KV label="更新" wide>{`${inTz(o.updatedAt, tz, "yyyy-MM-dd HH:mm")} · 镜像同步于 ${inTz(d.order.syncedAt, tz)}`}</KV>
          <KV label="平台状态码" wide>
            <details className="text-xs text-muted-foreground">
              <summary className="focus-ring w-fit cursor-pointer rounded-sm max-md:py-3.5">查看原码</summary>
              <p>订单 · {o.platformStatus}</p>
              {d.afterSales.map((a) => <p key={a.id}>售后 {a.externalId} · {a.platformStatus}</p>)}
            </details>
          </KV>
          <KV label="关联工单" wide>
            {d.tickets.length === 0 ? (
              "没有"
            ) : (
              <ul className="flex flex-col gap-0.5">
                {d.tickets.map((t) => (
                  <li key={t.id}>
                    <Link href={`/tickets/${t.id}`} className="focus-ring rounded-sm text-(--semantic-color-text-link) underline-offset-4 hover:underline">
                      {t.number}
                    </Link>{" "}
                    {TICKET_TYPE_LABEL[t.type] ?? t.type} · {TICKET_STATUS[t.status] ?? t.status}
                    {t.phase && t.phase !== TICKET_STATUS[t.status] ? ` · ${t.phase}` : ""}
                  </li>
                ))}
              </ul>
            )}
          </KV>
        </PropGrid>

        {d.afterSales.length > 0 && (
          <Section id="od-aftersale" title="售后单">
            <ul className="flex flex-col divide-y divide-border">
              {d.afterSales.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block [overflow-wrap:anywhere]" title={a.platformStatus}>
                      {platformStatusText(a.platform, a.platformStatus)}
                    </span>
                    <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                      <span className="tabular-nums [overflow-wrap:anywhere]">
                        {a.kind === "cancel" ? "取消单" : "退货退款单"} {a.externalId}
                      </span>
                      {a.open && a.sellerDueAt && <DueText dueAt={a.sellerDueAt} />}
                    </span>
                  </span>
                  <Button variant="outline" size="sm" className="shrink-0 max-sm:min-h-11" onClick={() => open(a.kind === "cancel" ? "cancel-request" : "return-review", { afterSale: a.id })}>
                    {a.actionable && canHandle ? "处理" : "查看"}
                  </Button>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {d.order.trackingEvents.length > 0 && (
          <Section id="od-track" title="物流轨迹">
            {(o.tracking?.carrier || o.tracking?.trackingNo) && (
              <p className="mb-2 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                {o.tracking?.carrier && <span>{o.tracking.carrier}</span>}
                {o.tracking?.trackingNo && <span className="tabular-nums [overflow-wrap:anywhere]">{o.tracking.trackingNo}</span>}
              </p>
            )}
            <ol className="flex flex-col gap-2.5 border-l border-border pl-3">
              {d.order.trackingEvents.map((e, i) => (
                <li key={i} className="text-sm leading-snug [overflow-wrap:anywhere]">
                  <span className="mb-0.5 block text-xs text-muted-foreground tabular-nums">{inTz(e.at, tz)}</span>
                  {e.text}
                </li>
              ))}
            </ol>
          </Section>
        )}

        {d.invoices.length > 0 && (
          <Section id="od-invoices" title="发票">
            <ul className="flex flex-col divide-y divide-border">
              {d.invoices.map((inv) => (
                <li key={inv.id}>
                  <button type="button" onClick={() => open("invoice-detail", { invoice: inv.id })} className="state-layer focus-ring flex w-full items-start justify-between gap-3 rounded-md px-1 py-2 text-left text-sm">
                    <span className="min-w-0">
                      <span className="block font-medium tabular-nums">{inv.number}</span>
                      <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground tabular-nums">
                        <span>{inv.kind === "invoice" ? "Invoice" : "Receipt"}</span>
                        <span className="font-medium text-foreground">{money(inv.amount, inv.currency)}</span>
                        <span>{inTz(inv.createdAt, tz)}</span>
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col gap-0.5">
                      <SendStatus channel="聊天" status={inv.chatStatus} />
                      <SendStatus channel="邮件" status={inv.emailStatus} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        )}

        <Section id="od-recipient" title="收件人">
          {r ? (
            <div className="text-sm [overflow-wrap:anywhere]">
              <p className="flex flex-wrap gap-x-3">
                {r.name && <span>{r.name}</span>}
                {r.phone && <span className="tabular-nums">{r.phone}</span>}
              </p>
              {r.address && <p className="mt-0.5">{r.address}</p>}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">平台没有返回收件人</p>
          )}
          <p className="mt-1 text-xs text-muted-foreground">{r?.masked ? "平台已打码（未开通敏感数据），按平台返回展示。" : "按平台返回展示。"}</p>
        </Section>
      </div>
      {/* 一个主操作（开票）在最右，打开会话、建工单常用直接露出；取消订单少用且不可逆，收进左侧「更多」，点了仍走确认框 */}
      <SheetFooter className="flex flex-row flex-wrap items-center justify-end gap-2 border-t border-border max-sm:[&_[data-slot=button]]:min-h-11">
        {/* 不能取消时菜单项置灰，原因写在项里第二行（同会话右栏订单的「更多」） */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon-sm" className="me-auto text-muted-foreground max-sm:min-w-11" aria-label={`订单 ${o.externalOrderId} 更多操作`}>
              <EllipsisIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            <DropdownMenuItem variant="destructive" disabled={!d.cancel.allowed} onSelect={() => open("cancel")} className="items-start">
              <XIcon className="mt-0.5" />
              <span className="flex flex-col">
                取消订单
                {!d.cancel.allowed && <span className="text-xs text-muted-foreground">{d.cancel.reason ?? "当前状态不能取消"}</span>}
              </span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {workbench ? (
          <Button asChild variant="outline" size="sm">
            <Link href={`/orders?order=${o.id}`}>
              <ReceiptIcon />
              在订单页打开
            </Link>
          </Button>
        ) : d.conversation ? (
          <Button asChild variant="outline" size="sm">
            <Link href={`/wb/${d.conversation.id}`}>
              <MessageSquareIcon />
              打开会话
            </Link>
          </Button>
        ) : (
          <DisabledButton icon={MessageSquareIcon} label="打开会话" reason="这位买家在本店没有你能看到的会话" />
        )}
        {canHandle && (
          <Button size="sm" className="order-last" onClick={() => open("invoice")}>
            <FileTextIcon />
            开票
          </Button>
        )}
        {workbench ? (
          <Button variant="outline" size="sm" onClick={() => open("ticket")}>
            <ClipboardPlusIcon />
            建工单
          </Button>
        ) : (
          <Button asChild variant="outline" size="sm">
            <Link href={`/tickets?dialog=ticket&order=${o.id}`}>
              <ClipboardPlusIcon />
              建工单
            </Link>
          </Button>
        )}
      </SheetFooter>
    </>
  );
}

function DisabledButton({ icon: Icon, label, reason }: { icon: React.ComponentType; label: string; reason: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="outline" size="sm" aria-disabled="true" aria-label={`${label}（不可用：${reason}）`} onClick={(e) => e.preventDefault()}>
          <Icon />
          {label}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{reason}</TooltipContent>
    </Tooltip>
  );
}
